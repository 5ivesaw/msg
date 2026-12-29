import { APP_CONFIG } from "./config.js";
import {
  createSignedEvent,
  decryptPayload,
  encryptPayload,
  keypairFromResumeCode,
  randomId,
  unlockAdminVault,
  verifyEventId
} from "./crypto.js";
import { RelayPool } from "./relay.js";
import { collectVisitorMeta, sendDiscordNotification } from "./discord.js";
import { ICONS } from "./icons.js";
import { escapeHtml, renderMarkdown } from "./markdown.js";
import { playTone } from "./sound.js";
import {
  AVATAR_COLORS,
  AVATAR_EMOJIS,
  THEMES,
  colorFromString,
  compressImageFile,
  getEffectiveAvatar,
  loadGuestSession,
  loadMessageCache,
  loadPrefs,
  loadRememberedAdmin,
  loadThreadMeta,
  parseNetworkAvatar,
  randomGuestAlias,
  saveGuestSession,
  saveMessageCache,
  savePrefs,
  saveRememberedAdmin,
  saveThreadMeta,
  serializeAvatarForNetwork,
  wipeGuestSession
} from "./storage.js";

const $ = (id) => document.getElementById(id);

const QUICK_REACTIONS = ["👍", "❤️", "😂", "🔥", "👀", "🫡"];

// ===================== Application State =====================

const state = {
  mode: "guest",
  guest: loadGuestSession(),
  admin: null,
  prefs: loadPrefs(),
  threadMeta: loadThreadMeta(),
  visitorMeta: null,

  messagesByThread: new Map(),
  profiles: new Map(),
  presence: new Map(),
  typing: new Map(),
  readReceipts: new Map(),
  reactions: new Map(),
  knownThreads: new Map(),

  activeThreadKey: null,
  threadFilter: "all",
  replyTarget: null,
  pendingImage: null,
  relayStatus: { connected: 0, total: APP_CONFIG.relays.length, relays: [] },

  pillDismissed: false,
  inspectorOpen: false,
  unreadWhileScrolled: 0,
  totalUnread: 0,
  pendingDeepLink: null,
  hubOpen: false,
  hubTab: "quick",
  hubIndex: 0,
  hubItems: [],
  lastTypingSentAt: 0,
  profileSyncedFor: null,
  historyLoaded: false
};

const pool = new RelayPool(APP_CONFIG.relays);

// ===================== Helpers =====================

function makeThreadKey(guestPk, threadId) {
  return `${guestPk}:${threadId}`;
}

function parseThreadKey(key) {
  const idx = key.indexOf(":");
  if (idx < 0) return { guestPk: key, threadId: "main" };
  return { guestPk: key.slice(0, idx), threadId: key.slice(idx + 1) };
}

function activeIdentity() {
  if (state.mode === "admin" && state.admin) {
    return {
      sk: state.admin.sk,
      pk: state.admin.pk,
      name: state.prefs.adminName || APP_CONFIG.defaultAdminName,
      profileObj: {
        name: state.prefs.adminName || APP_CONFIG.defaultAdminName,
        avatarType: state.prefs.adminAvatarType,
        avatarColor: state.prefs.adminAvatarColor,
        avatarEmoji: state.prefs.adminAvatarEmoji,
        avatarUrl: state.prefs.adminAvatarUrl,
        avatarData: state.prefs.adminAvatarData
      }
    };
  }
  return {
    sk: state.guest.sk,
    pk: state.guest.pk,
    name: state.guest.name || state.guest.defaultAlias || "Anonymous",
    profileObj: state.guest
  };
}

function guestDisplayName(guestPk) {
  const prof = state.profiles.get(guestPk);
  if (prof?.name) return prof.name;
  if (guestPk === state.guest.pk) return state.guest.name || state.guest.defaultAlias || "Anonymous";
  return `Anon-${guestPk.slice(0, 5)}`;
}

function adminDisplayName() {
  const prof = state.profiles.get(APP_CONFIG.adminPubkey);
  return prof?.name || state.prefs.adminName || APP_CONFIG.defaultAdminName;
}

function isPeerOnline(pk) {
  const ts = state.presence.get(pk);
  return !!ts && Date.now() - ts < 45000;
}

function formatTime(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatRelTime(ms) {
  if (!ms) return "";
  const diff = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diff < 45) return "now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return new Date(ms).toLocaleDateString([], { month: "short", day: "numeric" });
}

function formatDateLabel(ms) {
  const d = new Date(ms);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return "Today";
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}

function renderAvatarHtml(av, sizeClass = "sm") {
  if (!av) av = { kind: "monogram", value: "A", color: "#6d8dff" };
  if (av.kind === "img") {
    return `<span class="avatar ${sizeClass}"><img src="${escapeHtml(av.value)}" alt="" loading="lazy" /></span>`;
  }
  if (av.kind === "emoji") {
    return `<span class="avatar ${sizeClass} emoji-av" style="background:${escapeHtml(av.color || "#1f2534")}">${escapeHtml(av.value)}</span>`;
  }
  return `<span class="avatar ${sizeClass}" style="background:${escapeHtml(av.color || "#6d8dff")}">${escapeHtml(av.value)}</span>`;
}

function getAvatarForPubkey(pk) {
  if (state.mode === "guest" && pk === state.guest.pk) return getEffectiveAvatar(state.guest);
  if (state.mode === "admin" && pk === APP_CONFIG.adminPubkey) return getEffectiveAvatar(activeIdentity().profileObj);
  const prof = state.profiles.get(pk);
  if (prof?.avatar) return parseNetworkAvatar(prof.avatar, prof.name || "A");
  const name = pk === APP_CONFIG.adminPubkey ? adminDisplayName() : guestDisplayName(pk);
  return {
    kind: "monogram",
    value: (name[0] || "A").toUpperCase(),
    color: pk === APP_CONFIG.adminPubkey ? "#6d8dff" : colorFromString(pk)
  };
}

function toast(text, duration = 2500) {
  const stack = $("toast-stack");
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = text;
  stack.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transform = "translateY(6px)";
    el.style.transition = "all 180ms ease";
    setTimeout(() => el.remove(), 200);
  }, duration);
}

function copyText(str, label = "Copied to clipboard") {
  navigator.clipboard?.writeText(str).then(() => toast(label)).catch(() => {
    const ta = document.createElement("textarea");
    ta.value = str;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
    toast(label);
  });
}

function getThreadMessages(threadKey) {
  const m = state.messagesByThread.get(threadKey);
  if (!m) return [];
  return Array.from(m.values()).sort((a, b) => a.ts - b.ts);
}

function getThreadTitle(threadKey) {
  const custom = state.threadMeta.titles[threadKey];
  if (custom) return custom;
  const info = state.knownThreads.get(threadKey);
  if (info?.title && info.title !== "New conversation") return info.title;
  if (state.mode === "guest") {
    const { threadId } = parseThreadKey(threadKey);
    const local = state.guest.threads.find((t) => t.id === threadId);
    if (local?.title) return local.title;
  }
  const msgs = getThreadMessages(threadKey);
  if (msgs.length) {
    const first = msgs.find((x) => x.text)?.text || "Image";
    return first.replace(/\s+/g, " ").trim().slice(0, 40);
  }
  return state.mode === "admin" ? guestDisplayName(parseThreadKey(threadKey).guestPk) : "New conversation";
}

function countThreadUnread(threadKey) {
  const myPk = activeIdentity().pk;
  const lastRead = state.threadMeta.lastRead[threadKey] || 0;
  let n = 0;
  for (const m of getThreadMessages(threadKey)) {
    if (m.fromPk !== myPk && m.ts > lastRead) n++;
  }
  return n;
}

function markThreadRead(threadKey, sendReceipt = true) {
  if (!threadKey) return;
  const msgs = getThreadMessages(threadKey);
  const latest = msgs.length ? msgs[msgs.length - 1].ts : Date.now();
  const prev = state.threadMeta.lastRead[threadKey] || 0;
  if (latest > prev) {
    state.threadMeta.lastRead[threadKey] = latest;
    saveThreadMeta(state.threadMeta);
    updateUnreadTotals();
    if (sendReceipt) sendEphemeralSignal(threadKey, { type: "read", upToTs: latest });
  }
}

function updateUnreadTotals() {
  let total = 0;
  for (const key of getVisibleThreadKeys()) {
    if (!state.threadMeta.muted[key]) total += countThreadUnread(key);
  }
  state.totalUnread = total;
  updateDocumentTitle();
}

function updateDocumentTitle() {
  const base = state.prefs.stealthTitle ? "Notes — Untitled" : "Msg";
  document.title = state.totalUnread > 0 ? `(${state.totalUnread}) ${base}` : base;
}

function getVisibleThreadKeys() {
  if (state.mode === "guest") {
    const set = new Set();
    for (const t of state.guest.threads) set.add(makeThreadKey(state.guest.pk, t.id));
    for (const k of state.knownThreads.keys()) {
      if (parseThreadKey(k).guestPk === state.guest.pk) set.add(k);
    }
    return Array.from(set).filter((k) => !state.threadMeta.hidden[k]);
  }
  return Array.from(state.knownThreads.keys()).filter((k) => !state.threadMeta.hidden[k]);
}

function ensureKnownThread(guestPk, threadId, title, ts) {
  const key = makeThreadKey(guestPk, threadId);
  const existing = state.knownThreads.get(key);
  if (!existing) {
    state.knownThreads.set(key, {
      key, guestPk, threadId,
      title: title || "New conversation",
      updatedAt: ts || Date.now()
    });
  } else {
    if (ts && ts > existing.updatedAt) existing.updatedAt = ts;
    if (title && title !== "New conversation" && existing.title === "New conversation") existing.title = title;
  }
  if (state.mode === "guest" && guestPk === state.guest.pk) {
    if (!state.guest.threads.some((t) => t.id === threadId)) {
      state.guest.threads.unshift({ id: threadId, title: title || "New conversation", createdAt: ts || Date.now() });
      saveGuestSession(state.guest);
    }
  }
  return key;
}

function persistLocalCache() {
  if (state.mode !== "guest") return;
  const out = {};
  for (const [key, map] of state.messagesByThread.entries()) {
    if (parseThreadKey(key).guestPk === state.guest.pk) {
      out[key] = Array.from(map.values()).slice(-120);
    }
  }
  saveMessageCache(out);
}

function hydrateGuestCache() {
  const cached = loadMessageCache();
  for (const [key, arr] of Object.entries(cached)) {
    const { guestPk, threadId } = parseThreadKey(key);
    if (guestPk !== state.guest.pk) continue;
    ensureKnownThread(guestPk, threadId, null, arr[arr.length - 1]?.ts);
    const map = new Map();
    for (const m of arr) map.set(m.id, m);
    state.messagesByThread.set(key, map);
  }
}

// ===================== E2EE Relay Protocol =====================

function getTag(ev, name) {
  const t = ev.tags?.find((x) => Array.isArray(x) && x[0] === name);
  return t ? t[1] : null;
}

function setupSubscriptions() {
  pool.clearSubscriptions();
  state.historyLoaded = false;

  const id = activeIdentity();
  const ns = APP_CONFIG.tagNamespace;

  if (state.mode === "guest") {
    pool.subscribe("msg-main", [
      { kinds: [APP_CONFIG.kindMessage], authors: [APP_CONFIG.adminPubkey], "#p": [id.pk], "#t": [ns], limit: 250 },
      { kinds: [APP_CONFIG.kindMessage], authors: [id.pk], "#p": [APP_CONFIG.adminPubkey], "#t": [ns], limit: 250 }
    ], {
      onEvent: (ev) => handleIncomingEvent(ev),
      onEose: () => { state.historyLoaded = true; renderAll(); }
    });
    pool.subscribe("msg-ephem", [
      { kinds: [APP_CONFIG.kindEphemeral], authors: [APP_CONFIG.adminPubkey], "#p": [id.pk] }
    ], { onEvent: (ev) => handleIncomingEphemeral(ev) });
  } else if (state.mode === "admin" && state.admin) {
    pool.subscribe("msg-main", [
      { kinds: [APP_CONFIG.kindMessage], "#p": [id.pk], "#t": [ns], limit: 500 },
      { kinds: [APP_CONFIG.kindMessage], authors: [id.pk], "#t": [ns], limit: 500 }
    ], {
      onEvent: (ev) => handleIncomingEvent(ev),
      onEose: () => {
        state.historyLoaded = true;
        applyPendingDeepLink();
        renderAll();
      }
    });
    pool.subscribe("msg-ephem", [
      { kinds: [APP_CONFIG.kindEphemeral], "#p": [id.pk] }
    ], { onEvent: (ev) => handleIncomingEphemeral(ev) });
  }
}

async function handleIncomingEvent(ev) {
  if (!(await verifyEventId(ev))) return;
  const id = activeIdentity();
  const pTag = getTag(ev, "p");

  let peerPk = null;
  if (ev.pubkey === id.pk) peerPk = pTag;
  else if (pTag === id.pk) peerPk = ev.pubkey;
  else return;

  if (!peerPk || !/^[0-9a-f]{64}$/i.test(peerPk)) return;
  if (state.mode === "guest" && ev.pubkey !== id.pk && ev.pubkey !== APP_CONFIG.adminPubkey) return;

  let data;
  try { data = await decryptPayload(id.sk, peerPk, ev.content); } catch { return; }
  if (!data || typeof data !== "object") return;

  const isFromMe = ev.pubkey === id.pk;

  if (data.type === "profile") {
    const prev = state.profiles.get(ev.pubkey);
    const updatedAt = data.ts || ev.created_at * 1000;
    if (!prev || updatedAt >= (prev.updatedAt || 0)) {
      state.profiles.set(ev.pubkey, {
        name: data.name || prev?.name || "",
        avatar: data.avatar ?? prev?.avatar ?? null,
        meta: data.meta || prev?.meta || null,
        updatedAt
      });
      renderSidebar();
      renderContextStrip();
      if (state.inspectorOpen) renderInspector();
      if (state.activeThreadKey) renderMessages();
    }
    return;
  }

  if (data.type === "react" && data.msgId) {
    let rmap = state.reactions.get(data.msgId);
    if (!rmap) { rmap = new Map(); state.reactions.set(data.msgId, rmap); }
    if (data.emoji) rmap.set(ev.pubkey, data.emoji);
    else rmap.delete(ev.pubkey);
    renderMessages();
    return;
  }

  if (data.type === "deleted" && data.id) {
    const guestPk = ev.pubkey === APP_CONFIG.adminPubkey ? pTag : ev.pubkey;
    const key = makeThreadKey(guestPk, data.threadId || "main");
    const map = state.messagesByThread.get(key);
    if (map && map.has(data.id)) {
      map.delete(data.id);
      if (state.mode === "guest") persistLocalCache();
      renderSidebar();
      if (key === state.activeThreadKey) renderMessages();
    }
    return;
  }

  if (data.type === "msg") {
    const guestPk = ev.pubkey === APP_CONFIG.adminPubkey ? pTag : ev.pubkey;
    const threadId = data.threadId || "main";
    const ts = data.ts || ev.created_at * 1000;
    const key = ensureKnownThread(guestPk, threadId, data.threadTitle, ts);

    if (data.meta || data.senderName || data.senderAvatar) {
      const prev = state.profiles.get(ev.pubkey) || {};
      if (!prev.updatedAt || ts >= prev.updatedAt) {
        state.profiles.set(ev.pubkey, {
          name: data.senderName || prev.name || "",
          avatar: data.senderAvatar ?? prev.avatar ?? null,
          meta: data.meta || prev.meta || null,
          updatedAt: prev.updatedAt || ts
        });
      }
    }

    let map = state.messagesByThread.get(key);
    if (!map) { map = new Map(); state.messagesByThread.set(key, map); }

    const msgId = data.id || ev.id;
    const alreadyExisted = map.has(msgId);
    map.set(msgId, {
      id: msgId,
      eventId: ev.id,
      threadKey: key,
      fromPk: ev.pubkey,
      isAdmin: ev.pubkey === APP_CONFIG.adminPubkey,
      senderName: data.senderName || (ev.pubkey === APP_CONFIG.adminPubkey ? adminDisplayName() : guestDisplayName(guestPk)),
      text: data.text || "",
      image: data.image || null,
      replyTo: data.replyTo || null,
      ts,
      status: "delivered"
    });

    if (state.mode === "guest") persistLocalCache();
    if (state.mode === "admin" && !state.activeThreadKey) {
      if (!applyPendingDeepLink()) state.activeThreadKey = key;
    }

    const isFreshLive = !alreadyExisted && !isFromMe && Date.now() - ts < 120000;
    if (isFreshLive) {
      state.presence.set(ev.pubkey, Date.now());
      if (!state.threadMeta.muted[key]) playTone("receive", state.prefs.sound);
      if (key === state.activeThreadKey && document.visibilityState === "visible") {
        if (isNearBottom()) markThreadRead(key, true);
        else state.unreadWhileScrolled++;
      }
    }

    updateUnreadTotals();
    renderSidebar();
    if (key === state.activeThreadKey) {
      renderTopbar();
      renderContextStrip();
      renderMessages({ scrollIfNearBottom: isFreshLive || isFromMe });
      if (state.inspectorOpen) renderInspector();
    }
  }
}

async function handleIncomingEphemeral(ev) {
  const id = activeIdentity();
  if (ev.pubkey === id.pk) return;
  if (state.mode === "guest" && ev.pubkey !== APP_CONFIG.adminPubkey) return;

  let data;
  try { data = await decryptPayload(id.sk, ev.pubkey, ev.content); } catch { return; }
  if (!data) return;

  state.presence.set(ev.pubkey, Date.now());

  if (data.type === "typing" && data.threadId) {
    const guestPk = ev.pubkey === APP_CONFIG.adminPubkey ? id.pk : ev.pubkey;
    const key = makeThreadKey(guestPk, data.threadId);
    state.typing.set(key, {
      name: data.name || (ev.pubkey === APP_CONFIG.adminPubkey ? adminDisplayName() : guestDisplayName(guestPk)),
      untilMs: Date.now() + 4200
    });
    renderTyping();
    setTimeout(renderTyping, 4400);
  } else if (data.type === "read" && data.threadId) {
    const guestPk = ev.pubkey === APP_CONFIG.adminPubkey ? id.pk : ev.pubkey;
    const key = makeThreadKey(guestPk, data.threadId);
    const prev = state.readReceipts.get(key) || 0;
    if ((data.upToTs || 0) > prev) {
      state.readReceipts.set(key, data.upToTs);
      if (key === state.activeThreadKey) renderMessages();
    }
  } else if (data.type === "ping") {
    renderSidebar();
    renderContextStrip();
  }
}

async function publishProfileTo(targetPk) {
  const id = activeIdentity();
  const payload = {
    v: 1,
    type: "profile",
    name: id.name,
    avatar: serializeAvatarForNetwork(id.profileObj),
    meta: state.mode === "guest" ? (state.visitorMeta || await collectVisitorMeta()) : null,
    ts: Date.now()
  };
  const ct = await encryptPayload(id.sk, targetPk, payload);
  const ev = await createSignedEvent(id.sk, id.pk, APP_CONFIG.kindMessage, ct, [
    ["d", "5p:profile"],
    ["p", targetPk],
    ["t", APP_CONFIG.tagNamespace]
  ]);
  await pool.publish(ev, { waitAck: false });
}

async function sendEphemeralSignal(threadKey, body) {
  if (!threadKey) return;
  const id = activeIdentity();
  const { guestPk, threadId } = parseThreadKey(threadKey);
  const targetPk = state.mode === "admin" ? guestPk : APP_CONFIG.adminPubkey;
  if (!targetPk || targetPk === id.pk) return;
  try {
    const ct = await encryptPayload(id.sk, targetPk, { ...body, threadId, name: id.name, ts: Date.now() });
    const ev = await createSignedEvent(id.sk, id.pk, APP_CONFIG.kindEphemeral, ct, [["p", targetPk]]);
    await pool.publish(ev, { waitAck: false });
  } catch {}
}

async function sendMessage(rawText) {
  const text = (rawText ?? $("composer-input").value).trim();
  const image = state.pendingImage;
  if (!text && !image) return;

  if (!state.activeThreadKey) {
    if (state.mode === "guest") createNewGuestThread();
    else { toast("Select a visitor conversation to reply"); return; }
  }

  const key = state.activeThreadKey;
  const { guestPk, threadId } = parseThreadKey(key);
  const targetPk = state.mode === "admin" ? guestPk : APP_CONFIG.adminPubkey;
  const id = activeIdentity();
  const msgId = randomId(16);
  const ts = Date.now();

  let threadTitle = getThreadTitle(key);
  if (state.mode === "guest" && threadTitle === "New conversation") {
    const auto = (text || "Shared an image").replace(/\s+/g, " ").trim().slice(0, 42);
    threadTitle = auto;
    const localT = state.guest.threads.find((t) => t.id === threadId);
    if (localT) { localT.title = auto; saveGuestSession(state.guest); }
    const kt = state.knownThreads.get(key);
    if (kt) kt.title = auto;
  }

  const replyTo = state.replyTarget ? { ...state.replyTarget } : null;

  $("composer-input").value = "";
  autoResizeComposer();
  state.replyTarget = null;
  state.pendingImage = null;
  renderStaging();
  updateSendButton();

  ensureKnownThread(guestPk, threadId, threadTitle, ts);
  let map = state.messagesByThread.get(key);
  if (!map) { map = new Map(); state.messagesByThread.set(key, map); }
  const msgObj = {
    id: msgId,
    threadKey: key,
    fromPk: id.pk,
    isAdmin: state.mode === "admin",
    senderName: id.name,
    text,
    image,
    replyTo,
    ts,
    status: "sending"
  };
  map.set(msgId, msgObj);
  state.threadMeta.lastRead[key] = ts;
  saveThreadMeta(state.threadMeta);
  if (state.mode === "guest") persistLocalCache();

  playTone("send", state.prefs.sound);
  renderTopbar();
  renderSidebar();
  renderMessages({ forceScroll: true });

  let meta = null;
  if (state.mode === "guest") {
    meta = state.visitorMeta || await collectVisitorMeta();
    state.visitorMeta = meta;
  }

  const syncSig = `${id.pk}:${id.name}:${serializeAvatarForNetwork(id.profileObj)}:${targetPk}`;
  if (state.profileSyncedFor !== syncSig) {
    state.profileSyncedFor = syncSig;
    publishProfileTo(targetPk).catch(() => {});
  }

  const payload = {
    v: 1,
    type: "msg",
    id: msgId,
    threadId,
    threadTitle,
    senderName: id.name,
    text,
    image: image || null,
    replyTo,
    meta: state.mode === "guest" ? meta : null,
    ts
  };

  try {
    const ct = await encryptPayload(id.sk, targetPk, payload);
    const ev = await createSignedEvent(id.sk, id.pk, APP_CONFIG.kindMessage, ct, [
      ["d", "5m:" + msgId],
      ["p", targetPk],
      ["t", APP_CONFIG.tagNamespace]
    ]);

    const publishPromise = pool.publish(ev, { waitAck: true, timeoutMs: 5000 });
    let discordPromise = Promise.resolve(false);
    if (state.mode === "guest" && state.prefs.notifyDiscord) {
      discordPromise = sendDiscordNotification({
        guestPubkey: id.pk,
        threadId,
        threadTitle,
        senderName: id.name,
        avatar: serializeAvatarForNetwork(state.guest),
        text,
        image,
        replyTo,
        meta
      });
    }

    const [pubRes, notified] = await Promise.all([publishPromise, discordPromise]);
    msgObj.status = pubRes.ok ? (notified ? "notified" : "delivered") : (notified ? "notified" : "failed");
    if (state.mode === "guest") persistLocalCache();
    renderMessages();
  } catch (err) {
    console.error("Send failed:", err);
    msgObj.status = "failed";
    renderMessages();
    toast("Failed to send — check connection");
  }
}

async function unsendMessage(msgId) {
  if (!state.activeThreadKey) return;
  const key = state.activeThreadKey;
  const { guestPk, threadId } = parseThreadKey(key);
  const targetPk = state.mode === "admin" ? guestPk : APP_CONFIG.adminPubkey;
  const id = activeIdentity();
  const map = state.messagesByThread.get(key);
  if (map) map.delete(msgId);
  if (state.mode === "guest") persistLocalCache();
  renderSidebar();
  renderMessages();
  toast("Message unsent");
  try {
    const ct = await encryptPayload(id.sk, targetPk, { v: 1, type: "deleted", id: msgId, threadId, ts: Date.now() });
    const ev = await createSignedEvent(id.sk, id.pk, APP_CONFIG.kindMessage, ct, [
      ["d", "5m:" + msgId],
      ["p", targetPk],
      ["t", APP_CONFIG.tagNamespace]
    ]);
    await pool.publish(ev, { waitAck: false });
  } catch {}
}

async function sendReaction(msgId, emoji) {
  if (!state.activeThreadKey) return;
  const id = activeIdentity();
  const { guestPk } = parseThreadKey(state.activeThreadKey);
  const targetPk = state.mode === "admin" ? guestPk : APP_CONFIG.adminPubkey;

  let rmap = state.reactions.get(msgId);
  if (!rmap) { rmap = new Map(); state.reactions.set(msgId, rmap); }
  const nextEmoji = rmap.get(id.pk) === emoji ? "" : emoji;
  if (nextEmoji) rmap.set(id.pk, nextEmoji);
  else rmap.delete(id.pk);
  renderMessages();

  try {
    const ct = await encryptPayload(id.sk, targetPk, { v: 1, type: "react", msgId, emoji: nextEmoji, ts: Date.now() });
    const ev = await createSignedEvent(id.sk, id.pk, APP_CONFIG.kindMessage, ct, [
      ["d", `5r:${msgId}:${id.pk.slice(0, 10)}`],
      ["p", targetPk],
      ["t", APP_CONFIG.tagNamespace]
    ]);
    await pool.publish(ev, { waitAck: false });
  } catch {}
}

// ===================== Theme Switching =====================

function setTheme(themeId) {
  if (!THEMES.some((t) => t.id === themeId)) return;
  state.prefs.theme = themeId;
  savePrefs(state.prefs);
  applyPrefsToDom();
  renderFooter();
  if (state.hubOpen && state.hubTab === "themes") renderHubItems();
}

function applyPrefsToDom() {
  document.documentElement.dataset.theme = state.prefs.theme || "obsidian";
  $("app").classList.toggle("sidebar-collapsed", !!state.prefs.sidebarCollapsed);
  $("edge-pill").classList.toggle("collapsed", !!state.prefs.railCollapsed);
  document.querySelectorAll("[data-theme-pick]").forEach((b) => {
    b.classList.toggle("active", b.dataset.themePick === state.prefs.theme);
  });
  updateDocumentTitle();
}

// ===================== Rendering =====================

function renderAll() {
  applyPrefsToDom();
  renderSidebar();
  renderTopbar();
  renderContextStrip();
  renderMessages();
  renderStaging();
  renderTyping();
  renderFooter();
  if (state.inspectorOpen) renderInspector();
  updateUnreadTotals();
}

function renderSidebar() {
  const id = activeIdentity();
  const av = getEffectiveAvatar(id.profileObj);
  $("sidebar-avatar").outerHTML = renderAvatarHtml(av, "sm").replace('class="avatar', 'id="sidebar-avatar" class="avatar');
  $("sidebar-username").textContent = id.name;
  $("sidebar-role").textContent = state.mode === "admin" ? "Admin" : "Guest";

  const navAdmin = $("nav-admin");
  navAdmin.classList.toggle("active-mode", state.mode === "admin");
  $("nav-admin-label").textContent = state.mode === "admin" ? "Admin Inbox" : "Admin";
  $("nav-admin-badge").textContent = state.mode === "admin" ? "Active" : "Key";
  $("chats-section-title").textContent = state.mode === "admin" ? "Conversations" : "Chats";

  $("btn-footer-action").title = state.mode === "admin"
    ? "Lock Admin & return to Guest mode"
    : "Wipe session from this browser";

  const keys = getVisibleThreadKeys()
    .map((key) => {
      const msgs = getThreadMessages(key);
      const lastMsg = msgs[msgs.length - 1];
      const info = state.knownThreads.get(key);
      const { guestPk } = parseThreadKey(key);
      const unread = countThreadUnread(key);
      const online = state.mode === "admin" ? isPeerOnline(guestPk) : isPeerOnline(APP_CONFIG.adminPubkey);
      const updatedAt = lastMsg?.ts || info?.updatedAt || 0;
      return { key, guestPk, unread, online, updatedAt, lastMsg, pinned: !!state.threadMeta.pinned[key] };
    })
    .filter((item) => {
      if (state.threadFilter === "unread") return item.unread > 0;
      if (state.threadFilter === "online") return item.online;
      return true;
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);

  const pinned = keys.filter((k) => k.pinned);
  const regular = keys.filter((k) => !k.pinned);

  $("pinned-section").hidden = pinned.length === 0;
  $("pinned-list").innerHTML = pinned.map(renderThreadRow).join("");

  if (regular.length === 0 && pinned.length === 0) {
    $("thread-list").innerHTML = `<div class="thread-empty-hint">${
      state.mode === "admin"
        ? (state.historyLoaded ? "No visitor chats yet. Share 5ivesaw.github.io/msg to start receiving messages." : "Syncing encrypted chats…")
        : "No conversations match filter."
    }</div>`;
  } else {
    $("thread-list").innerHTML = regular.map(renderThreadRow).join("");
  }
}

function renderThreadRow(item) {
  const isActive = item.key === state.activeThreadKey;
  const title = getThreadTitle(item.key);
  const prof = state.profiles.get(item.guestPk);
  const cc = prof?.meta?.countryCode ? `<span class="cc-pill">${escapeHtml(prof.meta.countryCode)}</span>` : "";
  const gName = guestDisplayName(item.guestPk);

  const primaryHtml = state.mode === "admin"
    ? `${cc}<span style="overflow:hidden;text-overflow:ellipsis">${escapeHtml(gName)}</span>`
    : `<span style="overflow:hidden;text-overflow:ellipsis">${escapeHtml(title)}</span>`;

  const secondary = state.mode === "admin"
    ? `${title}${item.updatedAt ? " · " + formatRelTime(item.updatedAt) : ""}`
    : (item.lastMsg?.text ? item.lastMsg.text.slice(0, 36) : "");

  const dotCls = item.online ? "online" : (item.unread > 0 ? "unread" : "");

  return `
    <div class="thread-item ${isActive ? "active" : ""}" data-thread-key="${escapeHtml(item.key)}">
      <span class="thread-indicator ${dotCls}"></span>
      <div class="thread-item-main">
        <div class="thread-item-title">${primaryHtml}</div>
        ${secondary ? `<div class="thread-item-sub">${escapeHtml(secondary)}</div>` : ""}
      </div>
      ${item.unread > 0 ? `<span class="thread-unread-pill">${item.unread > 9 ? "9+" : item.unread}</span>` : ""}
      <button class="thread-more-btn" type="button" data-thread-menu="${escapeHtml(item.key)}" title="More actions">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg>
      </button>
    </div>`;
}

function renderTopbar() {
  const title = state.activeThreadKey ? getThreadTitle(state.activeThreadKey) : (state.mode === "admin" ? "Admin Inbox" : "New conversation");
  $("active-thread-title").textContent = title;

  const pill = $("topbar-pill");
  pill.hidden = state.pillDismissed;
  const dot = $("pill-dot");
  const connected = state.relayStatus.connected;

  if (state.mode === "admin") {
    dot.className = "status-dot admin";
    const onlineCount = Array.from(state.knownThreads.values()).reduce((acc, t) => acc + (isPeerOnline(t.guestPk) ? 1 : 0), 0);
    $("pill-text").textContent = connected > 0
      ? `Admin · ${onlineCount > 0 ? `${onlineCount} online` : "Live"}`
      : "Admin · Reconnecting";
    $("pill-action").textContent = "Lock";
  } else {
    dot.className = `status-dot ${connected > 0 ? "live" : "connecting"}`;
    $("pill-text").textContent = connected > 0
      ? (isPeerOnline(APP_CONFIG.adminPubkey) ? `${adminDisplayName()} online` : "Encrypted live")
      : "Connecting relays";
    $("pill-action").textContent = state.guest.customized ? "Admin" : "Set profile";
  }
}

function renderContextStrip() {
  const strip = $("context-strip");
  const textEl = $("context-strip-text");
  const btn = $("context-strip-btn");

  if (state.mode === "admin") {
    if (!state.activeThreadKey) { strip.hidden = true; return; }
    strip.hidden = false;
    const { guestPk } = parseThreadKey(state.activeThreadKey);
    const prof = state.profiles.get(guestPk);
    const meta = prof?.meta;
    const online = isPeerOnline(guestPk);
    if (meta) {
      const loc = [meta.city, meta.country].filter(Boolean).join(", ") || "Unknown";
      const cc = meta.countryCode ? `<span class="cc-pill">${escapeHtml(meta.countryCode)}</span>` : "";
      textEl.innerHTML =
        `<span class="status-dot ${online ? "live" : ""}" style="width:6px;height:6px"></span>` +
        `${cc}<span>${escapeHtml(loc)}</span>` +
        `<span class="ip-tag">${escapeHtml(meta.ip || "—")}</span>` +
        `<span>${escapeHtml(meta.isp || "")} · ${escapeHtml(meta.device || "")}</span>`;
    } else {
      textEl.innerHTML =
        `<span class="status-dot ${online ? "live" : ""}" style="width:6px;height:6px"></span>` +
        `<span>Visitor <span class="ip-tag">${escapeHtml(guestPk.slice(0, 10))}</span> · ${online ? "Online now" : "Offline"}</span>`;
    }
    btn.textContent = "Inspect";
    return;
  }

  if (state.guest.customized) { strip.hidden = true; return; }
  strip.hidden = false;
  const alias = state.guest.name || state.guest.defaultAlias;
  textEl.innerHTML = `<span>Chatting as <strong style="color:var(--text-primary);font-weight:550">${escapeHtml(alias)}</strong> — set any username or avatar anytime</span>`;
  btn.textContent = "Customize";
}

function renderMessages({ forceScroll = false, scrollIfNearBottom = false } = {}) {
  const stream = $("message-stream");
  const wasNear = isNearBottom();

  if (!state.activeThreadKey) {
    stream.innerHTML = renderEmptyState();
    return;
  }

  const msgs = getThreadMessages(state.activeThreadKey);
  if (msgs.length === 0) {
    stream.innerHTML = renderEmptyState();
    return;
  }

  const myPk = activeIdentity().pk;
  const seenUpTo = state.readReceipts.get(state.activeThreadKey) || 0;
  let lastDate = "";
  const parts = [];

  for (const m of msgs) {
    const dLabel = formatDateLabel(m.ts);
    if (dLabel !== lastDate) {
      parts.push(`<div class="date-divider">${escapeHtml(dLabel)}</div>`);
      lastDate = dLabel;
    }

    const isOut = m.fromPk === myPk;
    const av = getAvatarForPubkey(m.fromPk);
    const prof = state.profiles.get(m.fromPk);
    const author = isOut
      ? activeIdentity().name
      : (m.isAdmin ? adminDisplayName() : (prof?.name || m.senderName || guestDisplayName(m.fromPk)));
    const ccBadge = !isOut && !m.isAdmin && prof?.meta?.countryCode
      ? `<span class="cc-pill">${escapeHtml(prof.meta.countryCode)}</span>`
      : "";
    const roleTag = m.isAdmin && !isOut ? `<span class="msg-role-tag">Admin</span>` : "";

    let statusHtml = "";
    if (isOut) {
      if (m.status === "sending") statusHtml = `<span class="msg-status">Sending…</span>`;
      else if (m.status === "failed") statusHtml = `<span class="msg-status" style="color:var(--danger)">Failed</span>`;
      else if (m.ts <= seenUpTo) statusHtml = `<span class="msg-status seen" title="Seen">${ICONS.checks(13)} Seen</span>`;
      else if (m.status === "notified") statusHtml = `<span class="msg-status" title="Delivered & Discord notified">${ICONS.check(13)} Delivered</span>`;
      else statusHtml = `<span class="msg-status">${ICONS.check(13)} Sent</span>`;
    }

    const replyHtml = m.replyTo
      ? `<div class="msg-reply-ref" data-jump-msg="${escapeHtml(m.replyTo.id || "")}">
           <strong>${escapeHtml(m.replyTo.author || "Message")}</strong>
           <span>${escapeHtml((m.replyTo.snippet || "").slice(0, 90))}</span>
         </div>`
      : "";

    const bodyHtml = m.text ? `<div class="msg-prose">${renderMarkdown(m.text)}</div>` : "";
    const imgHtml = m.image ? `<img class="msg-image" src="${escapeHtml(m.image)}" alt="Attachment" data-lightbox-src="${escapeHtml(m.image)}" />` : "";

    const rmap = state.reactions.get(m.id);
    let reactHtml = "";
    if (rmap && rmap.size > 0) {
      const grouped = new Map();
      for (const [actor, emo] of rmap.entries()) {
        const entry = grouped.get(emo) || { count: 0, mine: false };
        entry.count++;
        if (actor === myPk) entry.mine = true;
        grouped.set(emo, entry);
      }
      reactHtml = `<div class="msg-reactions">${Array.from(grouped.entries()).map(([emo, info]) =>
        `<button class="react-chip ${info.mine ? "mine" : ""}" type="button" data-react-msg="${escapeHtml(m.id)}" data-react-emoji="${escapeHtml(emo)}">${escapeHtml(emo)}<span>${info.count}</span></button>`
      ).join("")}</div>`;
    }

    const actionsHtml = `
      <div class="msg-actions">
        <button class="msg-act-btn" type="button" data-act-reply="${escapeHtml(m.id)}">${ICONS.reply(13)}<span>Reply</span></button>
        <button class="msg-act-btn" type="button" data-act-react="${escapeHtml(m.id)}">${ICONS.smile(13)}<span>React</span></button>
        ${m.text ? `<button class="msg-act-btn" type="button" data-act-copy="${escapeHtml(m.id)}">${ICONS.copy(13)}<span>Copy</span></button>` : ""}
        ${isOut ? `<button class="msg-act-btn danger" type="button" data-act-unsend="${escapeHtml(m.id)}">${ICONS.trash(13)}<span>Unsend</span></button>` : ""}
      </div>`;

    if (isOut) {
      parts.push(`
        <article class="msg-row outgoing" data-msg-id="${escapeHtml(m.id)}">
          <div class="msg-card-out">
            <div class="msg-head">
              ${renderAvatarHtml(av, "xs")}
              <span class="msg-author">${escapeHtml(author)}</span>
              <span class="msg-time">${formatTime(m.ts)}</span>
              ${statusHtml}
            </div>
            ${replyHtml}${bodyHtml}${imgHtml}${reactHtml}
          </div>
          ${actionsHtml}
        </article>`);
    } else {
      parts.push(`
        <article class="msg-row incoming" data-msg-id="${escapeHtml(m.id)}">
          <div class="msg-card-in">
            <div class="msg-head">
              ${renderAvatarHtml(av, "xs")}
              <span class="msg-author">${escapeHtml(author)}</span>
              ${roleTag}${ccBadge}
              <span class="msg-time">${formatTime(m.ts)}</span>
            </div>
            ${replyHtml}${bodyHtml}${imgHtml}${reactHtml}
            ${actionsHtml}
          </div>
        </article>`);
    }
  }

  stream.innerHTML = parts.join("");
  if (forceScroll || (scrollIfNearBottom && wasNear)) scrollToBottom(true);
  updateScrollButton();
}

function renderEmptyState() {
  if (state.mode === "admin") {
    return `
      <div class="welcome-state">
        <div class="welcome-emblem">${ICONS.lock(22)}</div>
        <h1 class="welcome-title">Admin Inbox Ready</h1>
        <p class="welcome-sub">All anonymous visitor conversations stream live into your sidebar with IP, location, ISP, and device verification. Select any chat to reply in real time.</p>
        <div class="welcome-chips">
          <button class="welcome-chip" data-empty-act="copy-site" type="button">${ICONS.link(14)}<span>Copy 5ivesaw.github.io/msg</span></button>
          <button class="welcome-chip" data-empty-act="profile" type="button">${ICONS.user(14)}<span>Customize Admin profile</span></button>
          <button class="welcome-chip" data-empty-act="themes" type="button">${ICONS.palette(14)}<span>Switch theme</span></button>
        </div>
      </div>`;
  }

  const name = state.guest.name || "";
  return `
    <div class="welcome-state">
      <div class="welcome-emblem">${ICONS.sparkle(22)}</div>
      <h1 class="welcome-title">${name ? `Hey, ${escapeHtml(name)}.` : "Send a message."}</h1>
      <p class="welcome-sub">No account or sign-in needed. Messages notify ${escapeHtml(adminDisplayName())} immediately on Discord, and replies appear right here live.</p>
      <div class="welcome-chips">
        <button class="welcome-chip" data-empty-act="profile" type="button">${ICONS.user(14)}<span>Set username & avatar</span></button>
        <button class="welcome-chip" data-empty-act="themes" type="button">${ICONS.palette(14)}<span>Choose theme</span></button>
        <button class="welcome-chip" data-empty-act="hub" type="button">${ICONS.sliders(14)}<span>Command Hub</span></button>
      </div>
    </div>`;
}

function renderStaging() {
  const wrap = $("composer-staging");
  const rep = $("reply-preview");
  const img = $("image-preview");

  if (state.replyTarget) {
    rep.hidden = false;
    $("reply-preview-author").textContent = `Replying to ${state.replyTarget.author}`;
    $("reply-preview-text").textContent = state.replyTarget.snippet || "Image";
  } else {
    rep.hidden = true;
  }

  if (state.pendingImage) {
    img.hidden = false;
    $("image-preview-thumb").src = state.pendingImage;
    const kb = Math.max(1, Math.round((state.pendingImage.length * 0.75) / 1024));
    $("image-preview-meta").textContent = `Compressed image ready (${kb} KB)`;
  } else {
    img.hidden = true;
  }

  wrap.hidden = !state.replyTarget && !state.pendingImage;
}

function renderTyping() {
  const el = $("typing-indicator");
  if (!state.activeThreadKey) { el.hidden = true; return; }
  const t = state.typing.get(state.activeThreadKey);
  if (t && t.untilMs > Date.now()) {
    $("typing-label").textContent = `${t.name} is typing…`;
    el.hidden = false;
  } else {
    el.hidden = true;
  }
}

function renderFooter() {
  const { connected, total } = state.relayStatus;
  $("hub-trigger-dot").className = `hub-dot ${connected > 0 ? "live" : ""}`;
  $("hub-trigger-label").textContent = state.mode === "admin"
    ? `Admin · ${connected}/${total}`
    : `Live ${connected}/${total}`;
  const theme = THEMES.find((t) => t.id === state.prefs.theme) || THEMES[0];
  $("hub-trigger-sub").textContent = theme.name.split(" ")[0];
  $("footer-note").textContent = state.mode === "admin"
    ? "Admin E2EE Session · Replies sync live · Press Ctrl+K for Hub"
    : "End-to-end encrypted · Replies appear live · Paste images with Ctrl+V";
}

function renderInspector() {
  const drawer = $("inspector-drawer");
  drawer.hidden = !state.inspectorOpen;
  if (!state.inspectorOpen) return;

  const content = $("inspector-content");
  if (state.mode === "admin" && state.activeThreadKey) {
    const { guestPk, threadId } = parseThreadKey(state.activeThreadKey);
    const prof = state.profiles.get(guestPk);
    const meta = prof?.meta || {};
    const name = guestDisplayName(guestPk);
    const av = getAvatarForPubkey(guestPk);
    const online = isPeerOnline(guestPk);
    const msgs = getThreadMessages(state.activeThreadKey);
    $("inspector-title").textContent = "Visitor Verification";

    content.innerHTML = `
      <div class="profile-preview-row">
        ${renderAvatarHtml(av, "md")}
        <div style="min-width:0">
          <div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(name)}</div>
          <div style="font-size:12px;color:${online ? "var(--green)" : "var(--text-muted)"}">${online ? "Online now" : "Offline"}</div>
        </div>
      </div>

      <div class="info-card">
        <div class="info-kv"><span class="k">IP Address</span><span class="v mono">${escapeHtml(meta.ip || "Unknown")}</span></div>
        <div class="info-kv"><span class="k">Country</span><span class="v">${escapeHtml(meta.country ? `${meta.country}${meta.countryCode ? ` (${meta.countryCode})` : ""}` : "Unknown")}</span></div>
        <div class="info-kv"><span class="k">City / Region</span><span class="v">${escapeHtml([meta.city, meta.region].filter(Boolean).join(", ") || "—")}</span></div>
        <div class="info-kv"><span class="k">ISP / Org</span><span class="v">${escapeHtml(meta.isp || "—")}</span></div>
        <div class="info-kv"><span class="k">Device</span><span class="v">${escapeHtml(meta.device || "—")}</span></div>
        <div class="info-kv"><span class="k">Screen</span><span class="v mono">${escapeHtml(meta.screen || "—")}</span></div>
        <div class="info-kv"><span class="k">Timezone</span><span class="v">${escapeHtml(meta.tz || "—")}</span></div>
        <div class="info-kv"><span class="k">Language</span><span class="v">${escapeHtml(meta.lang || "—")}</span></div>
      </div>

      <div class="info-card">
        <div class="info-kv"><span class="k">Visitor Key</span><span class="v mono">${escapeHtml(guestPk.slice(0, 16))}…</span></div>
        <div class="info-kv"><span class="k">Thread ID</span><span class="v mono">${escapeHtml(threadId)}</span></div>
        <div class="info-kv"><span class="k">Messages</span><span class="v">${msgs.length}</span></div>
      </div>

      <div style="display:flex;flex-direction:column;gap:8px">
        ${meta.ip ? `<button class="btn btn-secondary" id="insp-copy-ip" type="button">${ICONS.copy(14)}<span>Copy IP Address</span></button>` : ""}
        <button class="btn btn-secondary" id="insp-rename" type="button">${ICONS.edit(14)}<span>Rename Thread</span></button>
        <button class="btn btn-secondary" id="insp-pin" type="button">${ICONS.pin(14)}<span>${state.threadMeta.pinned[state.activeThreadKey] ? "Unpin Chat" : "Pin Chat"}</span></button>
        <button class="btn btn-danger" id="insp-hide" type="button">${ICONS.trash(14)}<span>Hide Thread Locally</span></button>
      </div>`;

    $("insp-copy-ip")?.addEventListener("click", () => copyText(meta.ip, "IP copied"));
    $("insp-rename")?.addEventListener("click", () => openRenameModal(state.activeThreadKey));
    $("insp-pin")?.addEventListener("click", () => togglePinThread(state.activeThreadKey));
    $("insp-hide")?.addEventListener("click", () => hideThread(state.activeThreadKey));
  } else {
    $("inspector-title").textContent = "Session Details";
    const meta = state.visitorMeta || {};
    const id = activeIdentity();
    content.innerHTML = `
      <div class="profile-preview-row">
        ${renderAvatarHtml(getEffectiveAvatar(id.profileObj), "md")}
        <div style="min-width:0">
          <div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(id.name)}</div>
          <div style="font-size:12px;color:var(--text-muted)">Anonymous E2EE Session</div>
        </div>
      </div>
      <div class="info-card">
        <div class="info-kv"><span class="k">Encryption</span><span class="v" style="color:var(--green)">AES-256-GCM</span></div>
        <div class="info-kv"><span class="k">Relays Live</span><span class="v">${state.relayStatus.connected} / ${state.relayStatus.total}</span></div>
        <div class="info-kv"><span class="k">Your IP</span><span class="v mono">${escapeHtml(meta.ip || "Detecting…")}</span></div>
        <div class="info-kv"><span class="k">Location</span><span class="v">${escapeHtml([meta.city, meta.country].filter(Boolean).join(", ") || "Detecting…")}</span></div>
        <div class="info-kv"><span class="k">Session Key</span><span class="v mono">${escapeHtml(id.pk.slice(0, 14))}…</span></div>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px">
        <button class="btn btn-primary" id="insp-edit-prof" type="button">${ICONS.user(14)}<span>Edit Identity</span></button>
        <button class="btn btn-secondary" id="insp-resume" type="button">${ICONS.link(14)}<span>Resume Code</span></button>
        <button class="btn btn-danger" id="insp-wipe" type="button">${ICONS.logout(14)}<span>Wipe Browser Session</span></button>
      </div>`;
    $("insp-edit-prof")?.addEventListener("click", () => openProfileModal());
    $("insp-resume")?.addEventListener("click", () => openShareModal());
    $("insp-wipe")?.addEventListener("click", () => confirmWipeGuest());
  }
}

// ===================== Scroll Management =====================

function isNearBottom() {
  const el = $("message-scroll");
  return el.scrollHeight - el.scrollTop - el.clientHeight < 110;
}

function scrollToBottom(instant = false) {
  const el = $("message-scroll");
  el.scrollTo({ top: el.scrollHeight, behavior: instant ? "auto" : "smooth" });
  state.unreadWhileScrolled = 0;
  updateScrollButton();
}

function updateScrollButton() {
  const btn = $("btn-scroll-bottom");
  const near = isNearBottom();
  const hasOverflow = $("message-scroll").scrollHeight > $("message-scroll").clientHeight + 80;
  btn.hidden = near || !hasOverflow;
  const badge = $("scroll-unread-badge");
  badge.hidden = state.unreadWhileScrolled <= 0;
  badge.textContent = String(state.unreadWhileScrolled);
}

// ===================== Thread Actions =====================

function selectThread(key) {
  state.activeThreadKey = key;
  state.replyTarget = null;
  state.unreadWhileScrolled = 0;
  if (state.mode === "guest") {
    state.guest.activeThreadId = parseThreadKey(key).threadId;
    saveGuestSession(state.guest);
  }
  closeMobileSidebar();
  markThreadRead(key, true);
  renderAll();
  scrollToBottom(true);
  $("composer-input").focus();
}

function createNewGuestThread() {
  if (state.mode === "admin") { openShareModal(); return; }
  const threadId = "t-" + randomId(8);
  const t = { id: threadId, title: "New conversation", createdAt: Date.now() };
  state.guest.threads.unshift(t);
  state.guest.activeThreadId = threadId;
  saveGuestSession(state.guest);
  const key = ensureKnownThread(state.guest.pk, threadId, t.title, t.createdAt);
  selectThread(key);
  toast("Started a new chat");
}

function togglePinThread(key) {
  if (state.threadMeta.pinned[key]) delete state.threadMeta.pinned[key];
  else state.threadMeta.pinned[key] = true;
  saveThreadMeta(state.threadMeta);
  renderSidebar();
  if (state.inspectorOpen) renderInspector();
}

function hideThread(key) {
  state.threadMeta.hidden[key] = true;
  saveThreadMeta(state.threadMeta);
  if (state.activeThreadKey === key) {
    const remaining = getVisibleThreadKeys();
    state.activeThreadKey = remaining[0] || null;
  }
  renderAll();
  toast("Conversation hidden");
}

function exportThreadText(key) {
  const msgs = getThreadMessages(key);
  if (!msgs.length) { toast("Nothing to copy yet"); return; }
  const out = msgs.map((m) => `[${new Date(m.ts).toLocaleString()}] ${m.senderName}: ${m.text || "(image)"}`).join("\n");
  copyText(out, "Conversation copied");
}

// ===================== 3-Pane Frosted Command Hub =====================

function openHub(initialTab = "quick") {
  state.hubOpen = true;
  state.hubTab = initialTab;
  state.hubIndex = 0;
  $("hub-overlay").hidden = false;
  $("hub-search-input").value = "";
  $("hub-search-clear").hidden = true;
  updateHubRightPane();
  renderHubItems();
  setTimeout(() => $("hub-search-input").focus(), 20);
}

function closeHub() {
  state.hubOpen = false;
  $("hub-overlay").hidden = true;
}

function updateHubRightPane() {
  document.querySelectorAll(".hub-rail-btn[data-hub-tab]").forEach((b) => {
    b.classList.toggle("active", b.dataset.hubTab === state.hubTab);
  });
  const sLabel = state.prefs.sound.charAt(0).toUpperCase() + state.prefs.sound.slice(1);
  $("hub-right-sub").textContent = sLabel;
  document.querySelectorAll("#hub-sound-group .hub-opt").forEach((b) => {
    const active = b.dataset.sound === state.prefs.sound;
    b.classList.toggle("active", active);
    b.querySelector(".opt-check").innerHTML = active ? ICONS.check(14) : "";
  });
  $("hub-toggle-stealth").classList.toggle("active", !!state.prefs.stealthTitle);
  $("hub-toggle-enter").classList.toggle("active", !!state.prefs.enterToSend);
  $("hub-toggle-discord").classList.toggle("active", !!state.prefs.notifyDiscord);
  $("hub-footer-text").textContent = state.mode === "admin" ? "Admin Active" : "E2EE Active";
}

function buildHubItems() {
  const q = $("hub-search-input").value.trim().toLowerCase();
  let items = [];

  if (state.hubTab === "quick") {
    items = [
      { iconHtml: ICONS.user(15), title: "Edit Username & Profile Pic", meta: activeIdentity().name, kbd: "Ctrl+P", star: true, run: () => { closeHub(); openProfileModal(); } },
      { iconHtml: ICONS.palette(15), title: "Switch Theme", meta: (THEMES.find((t) => t.id === state.prefs.theme) || THEMES[0]).name, kbd: "Ctrl+T", star: true, run: () => { state.hubTab = "themes"; state.hubIndex = 0; updateHubRightPane(); renderHubItems(); } },
      { iconHtml: state.mode === "admin" ? ICONS.lock(15) : ICONS.key(15), title: state.mode === "admin" ? "Lock Admin Mode" : "Unlock Admin Inbox", meta: state.mode === "admin" ? "Active" : "Passphrase", kbd: "Ctrl+Shift+A", run: () => { closeHub(); state.mode === "admin" ? lockAdminMode() : openAdminModal(); } },
      { iconHtml: ICONS.plus(15), title: "New Conversation", meta: "Fresh thread", kbd: "Ctrl+N", run: () => { closeHub(); createNewGuestThread(); } },
      { iconHtml: ICONS.copy(15), title: "Copy Site Link", meta: "5ivesaw.github.io/msg", run: () => { closeHub(); copyText(APP_CONFIG.siteUrl, "Link copied"); } },
      { iconHtml: ICONS.link(15), title: "Session Resume Code", meta: "Switch cafe PC", run: () => { closeHub(); openShareModal(); } },
      { iconHtml: ICONS.image(15), title: "Shared Media", meta: "Images in thread", run: () => { closeHub(); openMediaModal(); } },
      { iconHtml: ICONS.refresh(15), title: "Reconnect All Relays", meta: `${state.relayStatus.connected}/${state.relayStatus.total} connected`, run: () => { pool.reconnectNow(); toast("Reconnecting relays…"); renderHubItems(); } },
      { iconHtml: ICONS.logout(15), title: "Wipe Browser Session", meta: "Cafe safe reset", run: () => { closeHub(); confirmWipeGuest(); } }
    ];
  } else if (state.hubTab === "chats") {
    const keys = getVisibleThreadKeys().sort((a, b) => {
      const am = getThreadMessages(a), bm = getThreadMessages(b);
      return (bm[bm.length - 1]?.ts || 0) - (am[am.length - 1]?.ts || 0);
    });
    items = keys.map((key, idx) => {
      const { guestPk } = parseThreadKey(key);
      const unread = countThreadUnread(key);
      const online = state.mode === "admin" ? isPeerOnline(guestPk) : isPeerOnline(APP_CONFIG.adminPubkey);
      return {
        iconHtml: ICONS.chat(15),
        title: state.mode === "admin" ? `${guestDisplayName(guestPk)} — ${getThreadTitle(key)}` : getThreadTitle(key),
        meta: unread > 0 ? `${unread} unread` : (online ? "Online" : formatRelTime(state.knownThreads.get(key)?.updatedAt)),
        star: !!state.threadMeta.pinned[key],
        kbd: idx < 9 ? `Ctrl+${idx + 1}` : "",
        run: () => { closeHub(); selectThread(key); }
      };
    });
  } else if (state.hubTab === "themes") {
    items = THEMES.map((t, idx) => ({
      iconHtml: `<span class="hub-swatch-dot" style="background:${t.swatch}"></span>`,
      title: t.name,
      meta: t.sub,
      star: t.id === state.prefs.theme,
      kbd: idx < 6 ? `${idx + 1}` : "",
      run: () => { setTheme(t.id); toast(`Theme: ${t.name}`); }
    }));
  } else if (state.hubTab === "relays") {
    items = state.relayStatus.relays.map((r) => {
      const dotColor = r.state === "connected" ? "var(--green)" : (r.state === "connecting" ? "var(--amber)" : "var(--danger)");
      return {
        iconHtml: `<span class="hub-swatch-dot" style="width:9px;height:9px;border:none;background:${dotColor}"></span>`,
        title: r.host,
        meta: r.state === "connected" ? `${r.latencyMs ?? "—"}ms` : r.state,
        star: r.state === "connected",
        run: () => { pool.reconnectNow(); toast(`Reconnecting ${r.host}…`); }
      };
    });
  } else if (state.hubTab === "identity") {
    items = [
      { iconHtml: ICONS.user(15), title: "Open Identity Studio", meta: "Username, upload, URL, initial", star: true, run: () => { closeHub(); openProfileModal(); } },
      { iconHtml: ICONS.shuffle(15), title: "Roll Random Alias", meta: activeIdentity().name, run: () => {
        if (state.mode === "guest") {
          state.guest.name = randomGuestAlias();
          state.guest.customized = true;
          saveGuestSession(state.guest);
          publishProfileTo(APP_CONFIG.adminPubkey).catch(() => {});
          renderAll();
          toast(`Now chatting as ${state.guest.name}`);
          closeHub();
        } else {
          closeHub();
          openProfileModal();
        }
      }},
      { iconHtml: ICONS.link(15), title: "Session Resume Phrase", meta: "Transfer across PCs", run: () => { closeHub(); openShareModal(); } },
      { iconHtml: ICONS.logout(15), title: "Wipe Cafe Session", meta: "Clear local browser data", run: () => { closeHub(); confirmWipeGuest(); } }
    ];
  }

  if (q) items = items.filter((it) => `${it.title} ${it.meta || ""}`.toLowerCase().includes(q));
  state.hubItems = items;
  if (state.hubIndex >= items.length) state.hubIndex = Math.max(0, items.length - 1);
  return items;
}

function renderHubItems() {
  const items = buildHubItems();
  const list = $("hub-list");
  if (!items.length) {
    list.innerHTML = `<div class="thread-empty-hint" style="padding:24px;text-align:center">No matches found</div>`;
    return;
  }
  list.innerHTML = items.map((it, idx) => `
    <button class="hub-row ${idx === state.hubIndex ? "selected" : ""}" data-hub-idx="${idx}" type="button">
      <span class="hub-row-icon">${it.iconHtml}</span>
      <span class="hub-row-title">${escapeHtml(it.title)}</span>
      ${it.meta ? `<span class="hub-row-meta">${escapeHtml(it.meta)}</span>` : ""}
      <span class="hub-row-right">
        ${it.star ? `<span class="hub-row-star">${ICONS.star(12)}</span>` : ""}
        ${it.kbd ? `<kbd class="hub-row-kbd">${escapeHtml(it.kbd)}</kbd>` : ""}
      </span>
    </button>`).join("");
}

// ===================== Modals =====================

function openModal(title, html, onMount) {
  $("modal-title").textContent = title;
  $("modal-body").innerHTML = html;
  $("modal-overlay").hidden = false;
  if (onMount) onMount($("modal-body"));
}

function closeModal() {
  $("modal-overlay").hidden = true;
}

function openThemesModal() {
  const html = `
    <div style="font-size:13px;color:var(--text-secondary)">Choose your look. Changes apply immediately and save locally.</div>
    <div class="theme-grid">
      ${THEMES.map((t) => `
        <button class="theme-card ${t.id === state.prefs.theme ? "active" : ""}" data-pick-theme="${t.id}" type="button">
          <span class="theme-swatch-ring" style="background:${t.swatch}"></span>
          <div>
            <div class="theme-card-name">${escapeHtml(t.name)}</div>
            <div class="theme-card-sub">${escapeHtml(t.sub)}</div>
          </div>
        </button>`).join("")}
    </div>
    <div class="modal-actions">
      <button id="thm-done" class="btn btn-primary" type="button">Done</button>
    </div>`;
  openModal("Themes", html, (body) => {
    body.querySelectorAll("[data-pick-theme]").forEach((btn) => {
      btn.addEventListener("click", () => {
        setTheme(btn.dataset.pickTheme);
        body.querySelectorAll("[data-pick-theme]").forEach((b) => b.classList.toggle("active", b === btn));
      });
    });
    body.querySelector("#thm-done").addEventListener("click", closeModal);
  });
}

function openProfileModal() {
  const isAdmin = state.mode === "admin";
  const src = isAdmin
    ? {
        name: state.prefs.adminName || APP_CONFIG.defaultAdminName,
        avatarType: state.prefs.adminAvatarType || "monogram",
        avatarColor: state.prefs.adminAvatarColor || "#6d8dff",
        avatarEmoji: state.prefs.adminAvatarEmoji || "",
        avatarUrl: state.prefs.adminAvatarUrl || "",
        avatarData: state.prefs.adminAvatarData || ""
      }
    : { ...state.guest };

  const draft = { ...src };

  const html = `
    <div class="profile-preview-row">
      <div id="prof-preview-av"></div>
      <div style="min-width:0;flex:1">
        <div id="prof-preview-name" style="font-weight:600;font-size:15px"></div>
        <div style="font-size:12px;color:var(--text-muted)">${isAdmin ? "Shown to visitors on your replies" : "No account saved — edit or wipe anytime"}</div>
      </div>
    </div>

    <div>
      <label class="field-label">Display Name</label>
      <div class="input-row">
        <input id="prof-name" class="text-input" type="text" maxlength="36" placeholder="${escapeHtml(isAdmin ? "5ivesaw" : "Anything you want (e.g. Alex)")}" value="${escapeHtml(draft.name || "")}" />
        ${!isAdmin ? `<button id="prof-roll" class="btn btn-secondary" type="button" title="Random alias">${ICONS.shuffle(15)}</button>` : ""}
      </div>
    </div>

    <div>
      <label class="field-label">Profile Picture</label>
      <div class="tab-strip" id="prof-tabs">
        <button class="tab-btn ${draft.avatarType === "monogram" ? "active" : ""}" data-ptab="monogram" type="button">Initial</button>
        <button class="tab-btn ${draft.avatarType === "upload" ? "active" : ""}" data-ptab="upload" type="button">Upload</button>
        <button class="tab-btn ${draft.avatarType === "url" ? "active" : ""}" data-ptab="url" type="button">Image URL</button>
        <button class="tab-btn ${draft.avatarType === "emoji" ? "active" : ""}" data-ptab="emoji" type="button">Symbol</button>
      </div>
    </div>

    <div id="prof-tab-panel"></div>

    <div class="modal-actions">
      <button id="prof-cancel" class="btn btn-secondary" type="button">Cancel</button>
      <button id="prof-save" class="btn btn-primary" type="button">Save Profile</button>
    </div>`;

  openModal(isAdmin ? "Admin Identity" : "Your Identity", html, (body) => {
    const updatePreview = () => {
      const av = getEffectiveAvatar(draft);
      body.querySelector("#prof-preview-av").innerHTML = renderAvatarHtml(av, "lg");
      body.querySelector("#prof-preview-name").textContent = draft.name || draft.defaultAlias || "Anonymous";
    };

    const renderTab = () => {
      body.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.ptab === draft.avatarType));
      const panel = body.querySelector("#prof-tab-panel");
      if (draft.avatarType === "monogram") {
        panel.innerHTML = `<div class="swatch-grid">${AVATAR_COLORS.map((c) =>
          `<button class="swatch ${draft.avatarColor === c ? "active" : ""}" data-color="${c}" style="background:${c}" type="button"></button>`
        ).join("")}</div>`;
        panel.querySelectorAll(".swatch").forEach((b) => b.addEventListener("click", () => {
          draft.avatarColor = b.dataset.color;
          renderTab();
          updatePreview();
        }));
      } else if (draft.avatarType === "emoji") {
        panel.innerHTML = `<div class="emoji-grid">${AVATAR_EMOJIS.map((e) =>
          `<button class="emoji-btn ${draft.avatarEmoji === e ? "active" : ""}" data-emo="${e}" type="button">${e}</button>`
        ).join("")}</div>`;
        panel.querySelectorAll(".emoji-btn").forEach((b) => b.addEventListener("click", () => {
          draft.avatarEmoji = b.dataset.emo;
          renderTab();
          updatePreview();
        }));
      } else if (draft.avatarType === "upload") {
        panel.innerHTML = `
          <label class="upload-zone" for="prof-file-up">
            ${ICONS.image(20)}
            <div>Click to choose any image (auto-cropped & compressed)</div>
            <input id="prof-file-up" type="file" accept="image/*" hidden />
          </label>`;
        panel.querySelector("#prof-file-up").addEventListener("change", async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          try {
            draft.avatarData = await compressImageFile(f, { maxDim: 128, maxBytes: 12000, square: true });
            updatePreview();
            toast("Avatar image ready");
          } catch {
            toast("Could not read image");
          }
        });
      } else if (draft.avatarType === "url") {
        panel.innerHTML = `
          <input id="prof-url" class="text-input" type="url" placeholder="https://example.com/avatar.png" value="${escapeHtml(draft.avatarUrl || "")}" />
          <div style="font-size:11.5px;color:var(--text-muted);margin-top:6px">Direct https:// image links also show natively in Discord notifications.</div>`;
        panel.querySelector("#prof-url").addEventListener("input", (e) => {
          draft.avatarUrl = e.target.value.trim();
          updatePreview();
        });
      }
    };

    body.querySelector("#prof-name").addEventListener("input", (e) => {
      draft.name = e.target.value.trim();
      updatePreview();
    });
    body.querySelector("#prof-roll")?.addEventListener("click", () => {
      const a = randomGuestAlias();
      draft.name = a;
      body.querySelector("#prof-name").value = a;
      updatePreview();
    });
    body.querySelectorAll(".tab-btn").forEach((b) => b.addEventListener("click", () => {
      draft.avatarType = b.dataset.ptab;
      renderTab();
      updatePreview();
    }));
    body.querySelector("#prof-cancel").addEventListener("click", closeModal);
    body.querySelector("#prof-save").addEventListener("click", () => {
      if (isAdmin) {
        state.prefs.adminName = draft.name || APP_CONFIG.defaultAdminName;
        state.prefs.adminAvatarType = draft.avatarType;
        state.prefs.adminAvatarColor = draft.avatarColor;
        state.prefs.adminAvatarEmoji = draft.avatarEmoji;
        state.prefs.adminAvatarUrl = draft.avatarUrl;
        state.prefs.adminAvatarData = draft.avatarData;
        savePrefs(state.prefs);
        if (state.activeThreadKey) publishProfileTo(parseThreadKey(state.activeThreadKey).guestPk).catch(() => {});
      } else {
        Object.assign(state.guest, {
          name: draft.name,
          avatarType: draft.avatarType,
          avatarColor: draft.avatarColor,
          avatarEmoji: draft.avatarEmoji,
          avatarUrl: draft.avatarUrl,
          avatarData: draft.avatarData,
          customized: true
        });
        saveGuestSession(state.guest);
        state.profileSyncedFor = null;
        publishProfileTo(APP_CONFIG.adminPubkey).catch(() => {});
      }
      renderAll();
      closeModal();
      toast("Profile saved");
    });

    renderTab();
    updatePreview();
    body.querySelector("#prof-name").focus();
  });
}

function openAdminModal() {
  const html = `
    <div style="font-size:13px;color:var(--text-secondary);line-height:1.55">
      Enter your Admin passphrase to decrypt the private key locally and open the live multi-visitor inbox.
    </div>
    <div>
      <label class="field-label">Admin Passphrase</label>
      <input id="admin-pass" class="text-input" type="password" placeholder="Enter passphrase…" autocomplete="current-password" />
    </div>
    <label class="checkbox-row">
      <input id="admin-remember" type="checkbox" checked />
      <span>Remember Admin session on this device</span>
    </label>
    <div id="admin-err" style="font-size:12px;color:var(--danger)" hidden></div>
    <div class="modal-actions">
      <button id="admin-cancel" class="btn btn-secondary" type="button">Cancel</button>
      <button id="admin-unlock" class="btn btn-primary" type="button">Unlock Inbox</button>
    </div>`;

  openModal("Unlock Admin Mode", html, (body) => {
    const input = body.querySelector("#admin-pass");
    const err = body.querySelector("#admin-err");
    const unlockBtn = body.querySelector("#admin-unlock");

    const submit = async () => {
      const pass = input.value.trim();
      if (!pass) return;
      unlockBtn.disabled = true;
      unlockBtn.textContent = "Decrypting…";
      err.hidden = true;
      try {
        const kp = await unlockAdminVault(APP_CONFIG.adminVault, pass);
        if (kp.pk !== APP_CONFIG.adminPubkey) throw new Error("Key mismatch");
        state.admin = kp;
        if (body.querySelector("#admin-remember").checked) saveRememberedAdmin(kp);
        enterAdminMode();
        closeModal();
        playTone("unlock", state.prefs.sound);
        toast("Admin inbox unlocked");
      } catch {
        err.textContent = "Incorrect passphrase. Please try again.";
        err.hidden = false;
        unlockBtn.disabled = false;
        unlockBtn.textContent = "Unlock Inbox";
        input.select();
      }
    };

    unlockBtn.addEventListener("click", submit);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
    body.querySelector("#admin-cancel").addEventListener("click", closeModal);
    setTimeout(() => input.focus(), 30);
  });
}

function enterAdminMode() {
  state.mode = "admin";
  state.activeThreadKey = null;
  state.replyTarget = null;
  state.pendingImage = null;
  state.profileSyncedFor = null;
  setupSubscriptions();
  applyPendingDeepLink();
  renderAll();
}

function lockAdminMode() {
  state.mode = "guest";
  state.admin = null;
  saveRememberedAdmin(null);
  state.replyTarget = null;
  state.pendingImage = null;
  state.profileSyncedFor = null;
  state.activeThreadKey = makeThreadKey(state.guest.pk, state.guest.activeThreadId || state.guest.threads[0].id);
  if (location.hash.startsWith("#admin")) history.replaceState(null, "", location.pathname);
  setupSubscriptions();
  renderAll();
  toast("Admin locked");
}

function openShareModal() {
  if (state.mode === "admin") {
    const html = `
      <div style="font-size:13px;color:var(--text-secondary)">Share this short link anywhere — anyone can open it without logging in:</div>
      <div class="input-row">
        <input class="text-input" readonly value="${escapeHtml(APP_CONFIG.siteUrl)}" />
        <button id="sh-copy-site" class="btn btn-primary" type="button">Copy</button>
      </div>
      ${state.activeThreadKey ? `
        <div style="font-size:12.5px;color:var(--text-secondary)">Direct Admin link to this thread:</div>
        <div class="input-row">
          <input class="text-input" readonly value="${escapeHtml(`${APP_CONFIG.siteUrl}/#admin/${parseThreadKey(state.activeThreadKey).guestPk}/${parseThreadKey(state.activeThreadKey).threadId}`)}" />
          <button id="sh-copy-thread" class="btn btn-secondary" type="button">Copy</button>
        </div>` : ""}`;
    openModal("Share Link", html, (body) => {
      body.querySelector("#sh-copy-site").addEventListener("click", () => copyText(APP_CONFIG.siteUrl, "Site link copied"));
      body.querySelector("#sh-copy-thread")?.addEventListener("click", () => {
        const { guestPk, threadId } = parseThreadKey(state.activeThreadKey);
        copyText(`${APP_CONFIG.siteUrl}/#admin/${guestPk}/${threadId}`, "Admin thread link copied");
      });
    });
    return;
  }

  const code = state.guest.resumeCode || "";
  const html = `
    <div style="font-size:13px;color:var(--text-secondary);line-height:1.5">
      Switching PCs? Pick any secret phrase to resume this exact anonymous chat on another browser — or leave it blank for one-time chat.
    </div>
    <div>
      <label class="field-label">Optional Resume Phrase</label>
      <div class="input-row">
        <input id="res-code" class="text-input" type="text" placeholder="e.g. cafe-pc4-secret" value="${escapeHtml(code)}" />
        <button id="res-apply" class="btn btn-primary" type="button">Load</button>
      </div>
    </div>
    <div style="font-size:12px;color:var(--text-muted)">
      Anyone who enters the same phrase derives the same encrypted session key.
    </div>
    <div class="modal-actions">
      <button id="res-copy-url" class="btn btn-secondary" type="button">Copy Site Link</button>
      <button id="res-close" class="btn btn-secondary" type="button">Done</button>
    </div>`;

  openModal("Share & Resume", html, (body) => {
    body.querySelector("#res-copy-url").addEventListener("click", () => copyText(APP_CONFIG.siteUrl, "Link copied"));
    body.querySelector("#res-close").addEventListener("click", closeModal);
    body.querySelector("#res-apply").addEventListener("click", async () => {
      const val = body.querySelector("#res-code").value.trim();
      if (val.length < 4) { toast("Use at least 4 characters"); return; }
      const kp = await keypairFromResumeCode(val);
      state.guest.sk = kp.sk;
      state.guest.pk = kp.pk;
      state.guest.resumeCode = val;
      const tid = "main";
      state.guest.threads = [{ id: tid, title: "Resumed chat", createdAt: Date.now() }];
      state.guest.activeThreadId = tid;
      saveGuestSession(state.guest);
      state.messagesByThread.clear();
      state.knownThreads.clear();
      state.activeThreadKey = ensureKnownThread(kp.pk, tid, "Resumed chat", Date.now());
      setupSubscriptions();
      renderAll();
      closeModal();
      toast("Loaded resumed session");
    });
  });
}

function openMediaModal() {
  const msgs = state.activeThreadKey ? getThreadMessages(state.activeThreadKey) : [];
  const imgs = msgs.filter((m) => m.image);
  const html = imgs.length
    ? `<div class="media-grid">${imgs.map((m) => `<div class="media-thumb"><img src="${escapeHtml(m.image)}" data-lightbox-src="${escapeHtml(m.image)}" alt="" /></div>`).join("")}</div>`
    : `<div style="text-align:center;color:var(--text-muted);padding:24px 8px">No images shared in this conversation yet. Drag & drop or paste (Ctrl+V) an image in the composer.</div>`;
  openModal("Shared Media", html, (body) => {
    body.querySelectorAll("[data-lightbox-src]").forEach((el) => {
      el.addEventListener("click", () => openLightbox(el.dataset.lightboxSrc));
    });
  });
}

function openFormattingModal() {
  const html = `
    <div class="info-card">
      <div class="info-kv"><span class="k">Bold</span><span class="v mono">**text**</span></div>
      <div class="info-kv"><span class="k">Italic</span><span class="v mono">*text*</span></div>
      <div class="info-kv"><span class="k">Inline code</span><span class="v mono">\`code\`</span></div>
      <div class="info-kv"><span class="k">Code block</span><span class="v mono">\`\`\`js ... \`\`\`</span></div>
      <div class="info-kv"><span class="k">Bullet list</span><span class="v mono">- item</span></div>
      <div class="info-kv"><span class="k">Quote</span><span class="v mono">&gt; quoted line</span></div>
    </div>
    <div class="info-card">
      <div class="info-kv"><span class="k">Command Hub</span><span class="v mono">Ctrl + K</span></div>
      <div class="info-kv"><span class="k">Themes</span><span class="v mono">Ctrl + T</span></div>
      <div class="info-kv"><span class="k">Toggle Sidebar</span><span class="v mono">Ctrl + B</span></div>
      <div class="info-kv"><span class="k">New Chat</span><span class="v mono">Ctrl + N</span></div>
      <div class="info-kv"><span class="k">Unlock Admin</span><span class="v mono">Ctrl + Shift + A</span></div>
      <div class="info-kv"><span class="k">Attach Image</span><span class="v mono">Paste (Ctrl+V) or Drop</span></div>
    </div>`;
  openModal("Formatting & Shortcuts", html);
}

function openRenameModal(key) {
  const cur = getThreadTitle(key);
  const html = `
    <div>
      <label class="field-label">Conversation Title</label>
      <input id="ren-input" class="text-input" type="text" maxlength="60" value="${escapeHtml(cur)}" />
    </div>
    <div class="modal-actions">
      <button id="ren-cancel" class="btn btn-secondary" type="button">Cancel</button>
      <button id="ren-save" class="btn btn-primary" type="button">Rename</button>
    </div>`;
  openModal("Rename Conversation", html, (body) => {
    const inp = body.querySelector("#ren-input");
    const save = () => {
      const val = inp.value.trim();
      if (!val) return;
      state.threadMeta.titles[key] = val;
      saveThreadMeta(state.threadMeta);
      renderSidebar();
      renderTopbar();
      closeModal();
      toast("Renamed");
    };
    body.querySelector("#ren-save").addEventListener("click", save);
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") save(); });
    body.querySelector("#ren-cancel").addEventListener("click", closeModal);
    setTimeout(() => { inp.focus(); inp.select(); }, 20);
  });
}

function confirmWipeGuest() {
  if (state.mode === "admin") { lockAdminMode(); return; }
  const html = `
    <div style="font-size:13.5px;color:var(--text-secondary);line-height:1.55">
      Leaving the internet cafe? This immediately clears your local keys, username, avatar, and chat cache from this browser and creates a blank anonymous session.
    </div>
    <div class="modal-actions">
      <button id="wipe-cancel" class="btn btn-secondary" type="button">Cancel</button>
      <button id="wipe-go" class="btn btn-danger" type="button">Wipe Browser Session</button>
    </div>`;
  openModal("Wipe Cafe Session", html, (body) => {
    body.querySelector("#wipe-cancel").addEventListener("click", closeModal);
    body.querySelector("#wipe-go").addEventListener("click", () => {
      wipeGuestSession();
      state.guest = loadGuestSession();
      state.messagesByThread.clear();
      state.knownThreads.clear();
      state.reactions.clear();
      state.profileSyncedFor = null;
      const t = state.guest.threads[0];
      state.activeThreadKey = ensureKnownThread(state.guest.pk, t.id, t.title, t.createdAt);
      setupSubscriptions();
      renderAll();
      closeModal();
      toast("Session wiped cleanly");
    });
  });
}

// ===================== Popovers & Lightbox =====================

function showPopover(anchorEl, html, onBind) {
  const pop = $("popover-menu");
  pop.innerHTML = html;
  pop.hidden = false;
  const r = anchorEl.getBoundingClientRect();
  const pw = pop.offsetWidth || 184;
  const ph = pop.offsetHeight || 140;
  const left = Math.min(window.innerWidth - pw - 10, Math.max(10, r.left));
  let top = r.bottom + 6;
  if (top + ph > window.innerHeight - 10) top = Math.max(10, r.top - ph - 6);
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
  if (onBind) onBind(pop);
}

function hidePopover() { $("popover-menu").hidden = true; }

function openThreadContextMenu(anchorEl, key) {
  const isPinned = !!state.threadMeta.pinned[key];
  const isMuted = !!state.threadMeta.muted[key];
  const html = `
    <button class="pop-item" data-act="pin" type="button">${ICONS.pin(14)}<span>${isPinned ? "Unpin chat" : "Pin chat"}</span></button>
    <button class="pop-item" data-act="rename" type="button">${ICONS.edit(14)}<span>Rename</span></button>
    <button class="pop-item" data-act="mute" type="button">${ICONS.bellOff(14)}<span>${isMuted ? "Unmute alerts" : "Mute alerts"}</span></button>
    <button class="pop-item" data-act="copy" type="button">${ICONS.copy(14)}<span>Copy transcript</span></button>
    <button class="pop-item danger" data-act="hide" type="button">${ICONS.trash(14)}<span>Hide conversation</span></button>`;
  showPopover(anchorEl, html, (pop) => {
    pop.querySelector('[data-act="pin"]').addEventListener("click", () => { hidePopover(); togglePinThread(key); });
    pop.querySelector('[data-act="rename"]').addEventListener("click", () => { hidePopover(); openRenameModal(key); });
    pop.querySelector('[data-act="mute"]').addEventListener("click", () => {
      hidePopover();
      if (state.threadMeta.muted[key]) delete state.threadMeta.muted[key];
      else state.threadMeta.muted[key] = true;
      saveThreadMeta(state.threadMeta);
      toast(state.threadMeta.muted[key] ? "Alerts muted" : "Alerts enabled");
    });
    pop.querySelector('[data-act="copy"]').addEventListener("click", () => { hidePopover(); exportThreadText(key); });
    pop.querySelector('[data-act="hide"]').addEventListener("click", () => { hidePopover(); hideThread(key); });
  });
}

function openLightbox(src) {
  $("lightbox-img").src = src;
  $("lightbox").hidden = false;
}

function closeLightbox() {
  $("lightbox").hidden = true;
  $("lightbox-img").src = "";
}

// ===================== Deep Links & Mobile =====================

function parseInitialHash() {
  const hash = location.hash || "";
  if (hash.startsWith("#admin")) {
    const parts = hash.replace(/^#admin\/?/, "").split("/").filter(Boolean);
    if (parts.length >= 1) {
      state.pendingDeepLink = { guestPk: decodeURIComponent(parts[0]), threadId: parts[1] ? decodeURIComponent(parts[1]) : null };
    }
    const remembered = loadRememberedAdmin();
    if (remembered && remembered.pk === APP_CONFIG.adminPubkey) {
      state.admin = remembered;
      state.mode = "admin";
    } else {
      setTimeout(() => openAdminModal(), 120);
    }
  }
}

function applyPendingDeepLink() {
  if (state.mode !== "admin" || !state.pendingDeepLink) return false;
  const { guestPk, threadId } = state.pendingDeepLink;
  if (guestPk && threadId) {
    const key = ensureKnownThread(guestPk, threadId, null, Date.now());
    state.activeThreadKey = key;
    state.pendingDeepLink = null;
    markThreadRead(key, true);
    return true;
  }
  if (guestPk) {
    const match = Array.from(state.knownThreads.keys()).find((k) => parseThreadKey(k).guestPk === guestPk);
    if (match) {
      state.activeThreadKey = match;
      state.pendingDeepLink = null;
      markThreadRead(match, true);
      return true;
    }
  }
  return false;
}

function openMobileSidebar() {
  $("app").classList.add("mobile-sidebar-open");
  $("sidebar-backdrop").hidden = false;
}

function closeMobileSidebar() {
  $("app").classList.remove("mobile-sidebar-open");
  $("sidebar-backdrop").hidden = true;
}

function autoResizeComposer() {
  const ta = $("composer-input");
  ta.style.height = "auto";
  ta.style.height = Math.min(170, Math.max(34, ta.scrollHeight)) + "px";
}

function updateSendButton() {
  const hasText = $("composer-input").value.trim().length > 0;
  $("btn-send").disabled = !hasText && !state.pendingImage;
}

async function handleImageFile(file) {
  if (!file || !file.type.startsWith("image/")) return;
  try {
    state.pendingImage = await compressImageFile(file, { maxDim: 960, maxBytes: 44000, square: false });
    renderStaging();
    updateSendButton();
    $("composer-input").focus();
  } catch {
    toast("Could not attach image");
  }
}

// ===================== Event Wiring =====================

function wireEvents() {
  $("btn-sidebar-toggle").addEventListener("click", () => {
    if (window.innerWidth <= 820) { closeMobileSidebar(); return; }
    state.prefs.sidebarCollapsed = !state.prefs.sidebarCollapsed;
    savePrefs(state.prefs);
    applyPrefsToDom();
  });
  $("btn-open-sidebar").addEventListener("click", () => {
    if (window.innerWidth <= 820) openMobileSidebar();
    else { state.prefs.sidebarCollapsed = false; savePrefs(state.prefs); applyPrefsToDom(); }
  });
  $("sidebar-backdrop").addEventListener("click", closeMobileSidebar);

  $("nav-new").addEventListener("click", () => { closeMobileSidebar(); createNewGuestThread(); });
  $("nav-search").addEventListener("click", () => { closeMobileSidebar(); openHub("chats"); });
  $("nav-profile").addEventListener("click", () => { closeMobileSidebar(); openProfileModal(); });
  $("nav-themes").addEventListener("click", () => { closeMobileSidebar(); openThemesModal(); });
  $("nav-media").addEventListener("click", () => { closeMobileSidebar(); openMediaModal(); });
  $("nav-shortcuts").addEventListener("click", () => { closeMobileSidebar(); openFormattingModal(); });
  $("nav-admin").addEventListener("click", () => {
    closeMobileSidebar();
    if (state.mode === "admin") lockAdminMode();
    else openAdminModal();
  });

  $("toggle-pinned").addEventListener("click", () => $("pinned-section").classList.toggle("collapsed"));
  $("toggle-chats").addEventListener("click", () => $("toggle-chats").closest(".sidebar-section").classList.toggle("collapsed"));
  $("btn-thread-filter").addEventListener("click", () => { $("filter-chips").hidden = !$("filter-chips").hidden; });
  $("filter-chips").addEventListener("click", (e) => {
    const btn = e.target.closest(".fchip");
    if (!btn) return;
    state.threadFilter = btn.dataset.filter;
    $("filter-chips").querySelectorAll(".fchip").forEach((b) => b.classList.toggle("active", b === btn));
    renderSidebar();
  });

  const handleThreadListClick = (e) => {
    const more = e.target.closest("[data-thread-menu]");
    if (more) { e.stopPropagation(); openThreadContextMenu(more, more.dataset.threadMenu); return; }
    const row = e.target.closest("[data-thread-key]");
    if (row) selectThread(row.dataset.threadKey);
  };
  $("thread-list").addEventListener("click", handleThreadListClick);
  $("pinned-list").addEventListener("click", handleThreadListClick);

  $("btn-user-card").addEventListener("click", () => openProfileModal());
  $("btn-footer-action").addEventListener("click", () => confirmWipeGuest());

  $("btn-thread-title").addEventListener("click", () => { if (state.activeThreadKey) openRenameModal(state.activeThreadKey); });
  $("btn-thread-menu").addEventListener("click", (e) => { if (state.activeThreadKey) openThreadContextMenu(e.currentTarget, state.activeThreadKey); });
  $("pill-action").addEventListener("click", () => {
    if (state.mode === "admin") lockAdminMode();
    else if (state.guest.customized) openAdminModal();
    else openProfileModal();
  });
  $("pill-dismiss").addEventListener("click", () => { state.pillDismissed = true; renderTopbar(); });
  $("btn-copy-chat").addEventListener("click", () => { if (state.activeThreadKey) exportThreadText(state.activeThreadKey); });
  $("btn-share-resume").addEventListener("click", () => openShareModal());
  $("btn-inspector-toggle").addEventListener("click", () => { state.inspectorOpen = !state.inspectorOpen; renderInspector(); });
  $("btn-close-inspector").addEventListener("click", () => { state.inspectorOpen = false; renderInspector(); });

  $("context-strip-btn").addEventListener("click", () => {
    if (state.mode === "admin") { state.inspectorOpen = !state.inspectorOpen; renderInspector(); }
    else openProfileModal();
  });

  // Message stream actions
  $("message-stream").addEventListener("click", (e) => {
    const copyCode = e.target.closest("[data-copy-code]");
    if (copyCode) {
      copyText(copyCode.dataset.copyCode, "Code copied");
      copyCode.textContent = "Copied";
      setTimeout(() => { copyCode.textContent = "Copy"; }, 1200);
      return;
    }
    const lb = e.target.closest("[data-lightbox-src]");
    if (lb) { openLightbox(lb.dataset.lightboxSrc); return; }

    const jump = e.target.closest("[data-jump-msg]");
    if (jump && jump.dataset.jumpMsg) {
      const target = document.querySelector(`[data-msg-id="${CSS.escape(jump.dataset.jumpMsg)}"]`);
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        target.style.outline = "1px solid var(--accent)";
        target.style.borderRadius = "12px";
        setTimeout(() => { target.style.outline = ""; }, 1300);
      }
      return;
    }

    const rChip = e.target.closest("[data-react-msg]");
    if (rChip) { sendReaction(rChip.dataset.reactMsg, rChip.dataset.reactEmoji); return; }

    const actReply = e.target.closest("[data-act-reply]");
    if (actReply && state.activeThreadKey) {
      const m = state.messagesByThread.get(state.activeThreadKey)?.get(actReply.dataset.actReply);
      if (m) {
        state.replyTarget = { id: m.id, author: m.senderName, snippet: (m.text || "Image").slice(0, 120) };
        renderStaging();
        $("composer-input").focus();
      }
      return;
    }

    const actReact = e.target.closest("[data-act-react]");
    if (actReact) {
      const mid = actReact.dataset.actReact;
      showPopover(actReact, `<div class="pop-emoji-bar">${QUICK_REACTIONS.map((em) => `<button type="button" data-pick-em="${em}">${em}</button>`).join("")}</div>`, (pop) => {
        pop.querySelectorAll("[data-pick-em]").forEach((b) => b.addEventListener("click", () => {
          hidePopover();
          sendReaction(mid, b.dataset.pickEm);
        }));
      });
      return;
    }

    const actCopy = e.target.closest("[data-act-copy]");
    if (actCopy && state.activeThreadKey) {
      const m = state.messagesByThread.get(state.activeThreadKey)?.get(actCopy.dataset.actCopy);
      if (m?.text) copyText(m.text, "Message copied");
      return;
    }

    const actUnsend = e.target.closest("[data-act-unsend]");
    if (actUnsend) { unsendMessage(actUnsend.dataset.actUnsend); return; }

    const emptyAct = e.target.closest("[data-empty-act]");
    if (emptyAct) {
      const act = emptyAct.dataset.emptyAct;
      if (act === "profile") openProfileModal();
      else if (act === "themes") openThemesModal();
      else if (act === "copy-site") copyText(APP_CONFIG.siteUrl, "Link copied");
      else if (act === "hub") openHub("quick");
    }
  });

  $("message-scroll").addEventListener("scroll", () => {
    if (isNearBottom()) {
      state.unreadWhileScrolled = 0;
      if (state.activeThreadKey) markThreadRead(state.activeThreadKey, true);
    }
    updateScrollButton();
  });
  $("btn-scroll-bottom").addEventListener("click", () => scrollToBottom(false));

  // Composer
  const input = $("composer-input");
  input.addEventListener("input", () => {
    autoResizeComposer();
    updateSendButton();
    if (input.value.trim() && Date.now() - state.lastTypingSentAt > 2300 && state.activeThreadKey) {
      state.lastTypingSentAt = Date.now();
      sendEphemeralSignal(state.activeThreadKey, { type: "typing" });
    }
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && state.prefs.enterToSend) {
      e.preventDefault();
      sendMessage();
    }
  });
  input.addEventListener("paste", (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith("image/")) {
        e.preventDefault();
        handleImageFile(item.getAsFile());
        break;
      }
    }
  });

  $("btn-send").addEventListener("click", () => sendMessage());
  $("btn-attach").addEventListener("click", () => $("file-attach-input").click());
  $("file-attach-input").addEventListener("change", (e) => {
    const f = e.target.files?.[0];
    if (f) handleImageFile(f);
    e.target.value = "";
  });
  $("btn-clear-reply").addEventListener("click", () => { state.replyTarget = null; renderStaging(); });
  $("btn-clear-image").addEventListener("click", () => { state.pendingImage = null; renderStaging(); updateSendButton(); });

  // Drag & drop images
  let dragDepth = 0;
  const stage = document.querySelector(".chat-column-wrap");
  stage.addEventListener("dragenter", (e) => {
    if (e.dataTransfer?.types?.includes("Files")) { dragDepth++; $("drop-overlay").hidden = false; }
  });
  stage.addEventListener("dragover", (e) => e.preventDefault());
  stage.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) $("drop-overlay").hidden = true;
  });
  stage.addEventListener("drop", (e) => {
    e.preventDefault();
    dragDepth = 0;
    $("drop-overlay").hidden = true;
    const f = e.dataTransfer?.files?.[0];
    if (f) handleImageFile(f);
  });

  // Edge pill
  $("btn-edge-collapse").addEventListener("click", () => {
    state.prefs.railCollapsed = !state.prefs.railCollapsed;
    savePrefs(state.prefs);
    applyPrefsToDom();
  });
  document.querySelectorAll("[data-theme-pick]").forEach((b) => {
    b.addEventListener("click", () => {
      setTheme(b.dataset.themePick);
      const t = THEMES.find((x) => x.id === b.dataset.themePick);
      if (t) toast(`Theme: ${t.name}`);
    });
  });
  $("btn-edge-hub").addEventListener("click", () => openHub("quick"));

  // Command Hub
  $("btn-control-hub").addEventListener("click", () => openHub("quick"));
  $("hub-overlay").addEventListener("click", (e) => { if (e.target === $("hub-overlay")) closeHub(); });
  document.querySelectorAll(".hub-rail-btn[data-hub-tab]").forEach((b) => {
    b.addEventListener("click", () => {
      state.hubTab = b.dataset.hubTab;
      state.hubIndex = 0;
      updateHubRightPane();
      renderHubItems();
      $("hub-search-input").focus();
    });
  });
  $("hub-new-btn").addEventListener("click", () => { closeHub(); createNewGuestThread(); });
  $("hub-search-input").addEventListener("input", () => {
    $("hub-search-clear").hidden = !$("hub-search-input").value;
    state.hubIndex = 0;
    renderHubItems();
  });
  $("hub-search-clear").addEventListener("click", () => {
    $("hub-search-input").value = "";
    $("hub-search-clear").hidden = true;
    state.hubIndex = 0;
    renderHubItems();
    $("hub-search-input").focus();
  });
  $("hub-list").addEventListener("click", (e) => {
    const row = e.target.closest("[data-hub-idx]");
    if (!row) return;
    state.hubItems[Number(row.dataset.hubIdx)]?.run?.();
  });
  $("hub-list").addEventListener("mousemove", (e) => {
    const row = e.target.closest("[data-hub-idx]");
    if (!row) return;
    const idx = Number(row.dataset.hubIdx);
    if (idx !== state.hubIndex) {
      state.hubIndex = idx;
      $("hub-list").querySelectorAll(".hub-row").forEach((el, i) => el.classList.toggle("selected", i === idx));
    }
  });
  document.querySelectorAll("#hub-sound-group .hub-opt").forEach((b) => {
    b.addEventListener("click", () => {
      state.prefs.sound = b.dataset.sound;
      savePrefs(state.prefs);
      updateHubRightPane();
      if (state.prefs.sound !== "off") playTone("receive", state.prefs.sound);
    });
  });
  $("hub-toggle-stealth").addEventListener("click", () => {
    state.prefs.stealthTitle = !state.prefs.stealthTitle;
    savePrefs(state.prefs);
    updateHubRightPane();
    updateDocumentTitle();
  });
  $("hub-toggle-enter").addEventListener("click", () => {
    state.prefs.enterToSend = !state.prefs.enterToSend;
    savePrefs(state.prefs);
    updateHubRightPane();
  });
  $("hub-toggle-discord").addEventListener("click", () => {
    state.prefs.notifyDiscord = !state.prefs.notifyDiscord;
    savePrefs(state.prefs);
    updateHubRightPane();
  });
  $("hub-footer-status").addEventListener("click", () => {
    closeHub();
    if (state.mode === "admin") lockAdminMode();
    else openAdminModal();
  });

  // Modals & Popovers
  $("modal-close").addEventListener("click", closeModal);
  $("modal-overlay").addEventListener("click", (e) => { if (e.target === $("modal-overlay")) closeModal(); });
  $("lightbox").addEventListener("click", (e) => { if (e.target === $("lightbox") || e.target === $("lightbox-close")) closeLightbox(); });
  document.addEventListener("click", (e) => {
    if (!$("popover-menu").hidden && !e.target.closest("#popover-menu") && !e.target.closest("[data-thread-menu]") && !e.target.closest("#btn-thread-menu") && !e.target.closest("[data-act-react]")) {
      hidePopover();
    }
  });

  // Keyboard shortcuts
  document.addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey;

    if (e.key === "Escape") {
      if (!$("lightbox").hidden) { closeLightbox(); return; }
      if (!$("popover-menu").hidden) { hidePopover(); return; }
      if (state.hubOpen) { closeHub(); return; }
      if (!$("modal-overlay").hidden) { closeModal(); return; }
    }

    if (state.hubOpen) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        state.hubIndex = (state.hubIndex + 1) % Math.max(1, state.hubItems.length);
        renderHubItems();
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        state.hubIndex = (state.hubIndex - 1 + Math.max(1, state.hubItems.length)) % Math.max(1, state.hubItems.length);
        renderHubItems();
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        state.hubItems[state.hubIndex]?.run?.();
        return;
      }
    }

    if (mod && e.key.toLowerCase() === "k") {
      e.preventDefault();
      state.hubOpen ? closeHub() : openHub("quick");
      return;
    }
    if (mod && e.shiftKey && e.key.toLowerCase() === "a") {
      e.preventDefault();
      state.mode === "admin" ? lockAdminMode() : openAdminModal();
      return;
    }
    if (mod && !e.shiftKey && e.key.toLowerCase() === "b") {
      e.preventDefault();
      state.prefs.sidebarCollapsed = !state.prefs.sidebarCollapsed;
      savePrefs(state.prefs);
      applyPrefsToDom();
      return;
    }
    if (mod && !e.shiftKey && e.key.toLowerCase() === "n") {
      e.preventDefault();
      createNewGuestThread();
      return;
    }
    if (mod && !e.shiftKey && e.key.toLowerCase() === "p") {
      e.preventDefault();
      openProfileModal();
      return;
    }
    if (mod && !e.shiftKey && e.key.toLowerCase() === "t") {
      e.preventDefault();
      openHub("themes");
      return;
    }
    if (mod && /^[1-9]$/.test(e.key)) {
      const keys = getVisibleThreadKeys().sort((a, b) => {
        const am = getThreadMessages(a), bm = getThreadMessages(b);
        return (bm[bm.length - 1]?.ts || 0) - (am[am.length - 1]?.ts || 0);
      });
      const target = keys[Number(e.key) - 1];
      if (target) { e.preventDefault(); selectThread(target); }
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.activeThreadKey && isNearBottom()) {
      markThreadRead(state.activeThreadKey, true);
    }
  });
  window.addEventListener("hashchange", () => {
    parseInitialHash();
    if (state.mode === "admin" && state.admin) {
      applyPendingDeepLink();
      renderAll();
    }
  });
}

// ===================== Boot =====================

async function init() {
  applyPrefsToDom();
  wireEvents();

  hydrateGuestCache();
  for (const t of state.guest.threads) {
    ensureKnownThread(state.guest.pk, t.id, t.title, t.createdAt);
  }
  const activeTid = state.guest.activeThreadId || state.guest.threads[0].id;
  state.activeThreadKey = makeThreadKey(state.guest.pk, activeTid);

  parseInitialHash();

  pool.onStatus((s) => {
    state.relayStatus = s;
    renderTopbar();
    renderFooter();
    if (state.hubOpen && state.hubTab === "relays") renderHubItems();
  });

  pool.connect();
  setupSubscriptions();
  renderAll();

  collectVisitorMeta().then((meta) => {
    state.visitorMeta = meta;
    if (state.inspectorOpen) renderInspector();
  });

  setInterval(() => {
    if (document.visibilityState !== "visible") return;
    if (state.activeThreadKey) sendEphemeralSignal(state.activeThreadKey, { type: "ping" });
  }, 22000);

  setInterval(() => {
    renderSidebar();
    renderTopbar();
    renderContextStrip();
  }, 15000);
}

init();
