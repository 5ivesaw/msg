// Multi-relay WebSocket pool (WSS port 443) with automatic reconnect,
// event deduplication, latency tracking, and live + historical sync.

export class RelayPool {
  constructor(urls) {
    this.urls = urls;
    this.sockets = new Map();       // url -> { ws, state, latencyMs, retries, timer }
    this.subscriptions = new Map(); // subId -> { filters, onEvent, onEose, eoseRelays: Set }
    this.seenEvents = new Set();
    this.pendingOk = new Map();     // eventId -> { resolve, timer, okCount }
    this.statusListeners = new Set();
    this.closed = false;
  }

  onStatus(cb) {
    this.statusListeners.add(cb);
    cb(this.getStatus());
    return () => this.statusListeners.delete(cb);
  }

  emitStatus() {
    const snap = this.getStatus();
    for (const cb of this.statusListeners) {
      try { cb(snap); } catch {}
    }
  }

  getStatus() {
    const list = this.urls.map((url) => {
      const entry = this.sockets.get(url);
      return {
        url,
        host: url.replace(/^wss?:\/\//, ""),
        state: entry ? entry.state : "disconnected",
        latencyMs: entry ? entry.latencyMs : null
      };
    });
    const connected = list.filter((r) => r.state === "connected").length;
    return { connected, total: list.length, relays: list };
  }

  connect() {
    this.closed = false;
    for (const url of this.urls) {
      this._connectOne(url);
    }
  }

  _connectOne(url) {
    if (this.closed) return;
    let entry = this.sockets.get(url);
    if (!entry) {
      entry = { ws: null, state: "connecting", latencyMs: null, retries: 0, timer: null };
      this.sockets.set(url, entry);
    }
    if (entry.ws && (entry.ws.readyState === WebSocket.OPEN || entry.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    entry.state = "connecting";
    this.emitStatus();
    const t0 = performance.now();

    let ws;
    try {
      ws = new WebSocket(url);
    } catch {
      this._scheduleReconnect(url, entry);
      return;
    }
    entry.ws = ws;

    const connectGuard = setTimeout(() => {
      if (ws.readyState === WebSocket.CONNECTING) {
        try { ws.close(); } catch {}
      }
    }, 7500);

    ws.onopen = () => {
      clearTimeout(connectGuard);
      entry.state = "connected";
      entry.latencyMs = Math.round(performance.now() - t0);
      entry.retries = 0;
      this.emitStatus();

      // Re-send active subscriptions on reconnect
      for (const [subId, sub] of this.subscriptions.entries()) {
        this._sendReq(ws, subId, sub.filters);
      }
    };

    ws.onmessage = (evt) => {
      let msg;
      try { msg = JSON.parse(evt.data); } catch { return; }
      if (!Array.isArray(msg) || msg.length < 2) return;

      const [type] = msg;
      if (type === "EVENT" && msg.length >= 3) {
        const subId = msg[1];
        const ev = msg[2];
        if (!ev || !ev.id) return;
        const sub = this.subscriptions.get(subId);
        if (!sub) return;
        const dedupKey = subId + ":" + ev.id;
        if (this.seenEvents.has(dedupKey)) return;
        this.seenEvents.add(dedupKey);
        if (this.seenEvents.size > 15000) {
          // Prune oldest quarter
          const it = this.seenEvents.values();
          for (let i = 0; i < 3500; i++) this.seenEvents.delete(it.next().value);
        }
        try { sub.onEvent(ev, url); } catch (err) { console.error("sub onEvent error:", err); }
      } else if (type === "EOSE") {
        const subId = msg[1];
        const sub = this.subscriptions.get(subId);
        if (sub) {
          sub.eoseRelays.add(url);
          if (sub.onEose) sub.onEose(url, sub.eoseRelays.size);
        }
      } else if (type === "OK" && msg.length >= 3) {
        const [, evId, accepted] = msg;
        const pending = this.pendingOk.get(evId);
        if (pending && accepted) {
          pending.okCount++;
          if (pending.okCount === 1) {
            clearTimeout(pending.timer);
            pending.resolve({ ok: true, relay: url });
            this.pendingOk.delete(evId);
          }
        }
      }
    };

    ws.onerror = () => {
      clearTimeout(connectGuard);
    };

    ws.onclose = () => {
      clearTimeout(connectGuard);
      entry.ws = null;
      entry.state = "disconnected";
      this.emitStatus();
      this._scheduleReconnect(url, entry);
    };
  }

  _scheduleReconnect(url, entry) {
    if (this.closed) return;
    if (entry.timer) clearTimeout(entry.timer);
    entry.retries = Math.min(entry.retries + 1, 6);
    const delay = Math.min(18000, 1200 * Math.pow(1.7, entry.retries - 1)) + Math.random() * 500;
    entry.timer = setTimeout(() => this._connectOne(url), delay);
  }

  _sendReq(ws, subId, filters) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(["REQ", subId, ...filters]));
    }
  }

  subscribe(subId, filters, { onEvent, onEose } = {}) {
    this.unsubscribe(subId);
    const sub = { filters, onEvent, onEose, eoseRelays: new Set() };
    this.subscriptions.set(subId, sub);
    for (const entry of this.sockets.values()) {
      if (entry.ws && entry.ws.readyState === WebSocket.OPEN) {
        this._sendReq(entry.ws, subId, filters);
      }
    }
    return () => this.unsubscribe(subId);
  }

  unsubscribe(subId) {
    if (!this.subscriptions.has(subId)) return;
    this.subscriptions.delete(subId);
    for (const entry of this.sockets.values()) {
      if (entry.ws && entry.ws.readyState === WebSocket.OPEN) {
        try { entry.ws.send(JSON.stringify(["CLOSE", subId])); } catch {}
      }
    }
  }

  clearSubscriptions() {
    for (const subId of Array.from(this.subscriptions.keys())) {
      this.unsubscribe(subId);
    }
    this.seenEvents.clear();
  }

  async waitForAnyConnection(timeoutMs = 5000) {
    if (this.getStatus().connected > 0) return true;
    return new Promise((resolve) => {
      const off = this.onStatus((s) => {
        if (s.connected > 0) {
          clearTimeout(t);
          off();
          resolve(true);
        }
      });
      const t = setTimeout(() => {
        off();
        resolve(this.getStatus().connected > 0);
      }, timeoutMs);
    });
  }

  async publish(event, { waitAck = true, timeoutMs = 4500 } = {}) {
    await this.waitForAnyConnection(3500);
    const frame = JSON.stringify(["EVENT", event]);
    let sentCount = 0;

    for (const entry of this.sockets.values()) {
      if (entry.ws && entry.ws.readyState === WebSocket.OPEN) {
        try {
          entry.ws.send(frame);
          sentCount++;
        } catch {}
      }
    }

    if (!waitAck) return { ok: sentCount > 0, sentCount };
    if (sentCount === 0) return { ok: false, sentCount: 0 };

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingOk.delete(event.id);
        resolve({ ok: sentCount > 0, sentCount, timedOut: true });
      }, timeoutMs);
      this.pendingOk.set(event.id, { resolve, timer, okCount: 0 });
    });
  }

  reconnectNow() {
    for (const [url, entry] of this.sockets.entries()) {
      if (entry.state !== "connected") {
        if (entry.timer) clearTimeout(entry.timer);
        this._connectOne(url);
      }
    }
  }

  close() {
    this.closed = true;
    for (const entry of this.sockets.values()) {
      if (entry.timer) clearTimeout(entry.timer);
      if (entry.ws) try { entry.ws.close(); } catch {}
    }
    this.sockets.clear();
  }
}
