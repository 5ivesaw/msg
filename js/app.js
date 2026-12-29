import { APP_CONFIG } from "./config.js";
import {
  accountKeypairFromCredentials,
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
import { CallManager } from "./call.js";
import { ICONS } from "./icons.js";
import { escapeHtml, renderMarkdown } from "./markdown.js";
import {
  VoiceRecorder,
  classifyFile,
  extractEmbeds,
  formatBytes,
  getCachedMediaUrl,
  prepareEncryptedMedia,
  resolveMediaObjectUrl
} from "./media.js";
import { playTone, startRingtone, stopRingtone } from "./sound.js";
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
  mode: "guest", // "guest" | "admin"
  guest: loadGuestSession(),
  admin: null,
  prefs: loadPrefs(),
  threadMeta: loadThreadMeta(),
  visitorMeta: null,

  // Data maps — threadKey is ALWAYS `${peerPk}:${threadId}`!
  messagesByThread: new Map(), // threadKey -> Map(msgId -> msgObj)
  profiles: new Map(),         // pubkey -> { name, bio, avatar, meta?, updatedAt }
  onlineLobby: new Map(),      // pubkey -> { pk, name, bio, avatar, lastSeen }
  presence: new Map(),         // pubkey -> lastSeenMs
  typing: new Map(),           // threadKey -> { name, untilMs }
  readReceipts: new Map(),     // threadKey -> upToTs
  reactions: new Map(),        // msgId -> Map(actorPk -> emoji)
  knownThreads: new Map(),     // threadKey -> { key, peerPk, threadId, title, updatedAt }

  activeThreadKey: null,
  sidebarTab: "chats",         // chats | online | friends
  threadFilter: "all",
  replyTarget: null,           // { id, author, snippet }
  editingMsg: null,            // { id, threadKey, text }
  pendingFile: null,           // { file, previewUrl, kind, name, size }
  uploadingMedia: false,

  // Search in chat
  inchatOpen: false,
  inchatMatches: [],
  inchatIdx: 0,

  // UI
  relayStatus: { connected: 0, total: APP_CONFIG.relays.length, relays: [] },
  inspectorOpen: false,
  unreadWhileScrolled: 0,
  totalUnread: 0,
  pendingDeepLink: null,
  hubOpen: false,
  hubTab: "quick",
  hubIndex: 0,
  hubItems: [],
  lastTypingSentAt: 0,
  syncedProfilesTo: new Set(),
  historyLoaded: false,
  callState: { status: "idle" }
};

const pool = new RelayPool(APP_CONFIG.relays);
const voiceRec = new VoiceRecorder();

// WebRTC E2EE Call Manager
const callMgr = new CallManager({
  sendSignal: (peerPk, payload) => sendDirectEphemeral(peerPk, payload),
  getIdentity: () => activeIdentity(),
  onStateChange: (cs) => handleCallStateChange(cs)
});

// ===================== Identity & Helpers =====================

function makeThreadKey(peerPk, threadId = "main") {
  return `${peerPk}:${threadId}`;
}

function parseThreadKey(key) {
  if (!key) return { peerPk: "", threadId: "main" };
  const idx = key.indexOf(":");
  if (idx < 0) return { peerPk: key, threadId: "main" };
  return { peerPk: key.slice(0, idx), threadId: key.slice(idx + 1) };
}

function activeIdentity() {
  if (state.mode === "admin" && state.admin) {
    return {
      sk: state.admin.sk,
      pk: state.admin.pk,
      name: state.prefs.adminName || APP_CONFIG.defaultAdminName,
      bio: state.prefs.adminBio || "",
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
    bio: state.guest.bio || "",
    profileObj: state.guest
  };
}

function getFriendsMap() {
  return state.mode === "admin" ? (state.prefs.adminFriends || {}) : (state.guest.friends || {});
}

function isFriend(pk) {
  return !!getFriendsMap()[pk];
}

function peerDisplayName(pk) {
  if (!pk) return "Chat";
  if (pk === APP_CONFIG.adminPubkey && state.mode !== "admin") {
    return state.profiles.get(pk)?.name || state.onlineLobby.get(pk)?.name || APP_CONFIG.defaultAdminName;
  }
  const prof = state.profiles.get(pk);
  if (prof?.name) return prof.name;
  const lob = state.onlineLobby.get(pk);
  if (lob?.name) return lob.name;
  const fr = getFriendsMap()[pk];
  if (fr?.name) return fr.name;
  return `User-${pk.slice(0, 5)}`;
}

function peerBio(pk) {
  return state.profiles.get(pk)?.bio || state.onlineLobby.get(pk)?.bio || "";
}

function isPeerOnline(pk) {
  if (!pk) return false;
  const t1 = state.presence.get(pk) || 0;
  const t2 = state.onlineLobby.get(pk)?.lastSeen || 0;
  return Math.max(t1, t2) > Date.now() - 48000;
}

function formatTime(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatDuration(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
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
  const id = activeIdentity();
  if (pk === id.pk) return getEffectiveAvatar(id.profileObj);
  const prof = state.profiles.get(pk);
  if (prof?.avatar) return parseNetworkAvatar(prof.avatar, prof.name || "A");
  const lob = state.onlineLobby.get(pk);
  if (lob?.avatar) return parseNetworkAvatar(lob.avatar, lob.name || "A");
  const name = peerDisplayName(pk);
  return {
    kind: "monogram",
    value: (name[0] || "A").toUpperCase(),
    color: pk === APP_CONFIG.adminPubkey ? "#6d8dff" : colorFromString(pk)
  };
}

function toast(text, duration = 2400) {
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

function copyText(str, label = "Copied") {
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
  if (!threadKey) return "Msg";
  const custom = state.threadMeta.titles[threadKey];
  if (custom) return custom;
  const { peerPk, threadId } = parseThreadKey(threadKey);
  if (state.mode === "admin") {
    const info = state.knownThreads.get(threadKey);
    if (info?.title && info.title !== "New conversation") return info.title;
    return peerDisplayName(peerPk);
  }
  if (peerPk !== APP_CONFIG.adminPubkey) return peerDisplayName(peerPk);
  const local = state.guest.threads.find((t) => t.id === threadId);
  if (local?.title && local.title !== "New conversation") return local.title;
  const info = state.knownThreads.get(threadKey);
  if (info?.title && info.title !== "New conversation") return info.title;
  return `Direct with ${peerDisplayName(APP_CONFIG.adminPubkey)}`;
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
    if (sendReceipt) sendThreadEphemeral(threadKey, { type: "read", upToTs: latest });
  }
}

function updateUnreadTotals() {
  let total = 0;
  for (const key of getVisibleThreadKeys()) {
    if (!state.threadMeta.muted[key]) total += countThreadUnread(key);
  }
  state.totalUnread = total;
  const badge = $("stab-chats-badge");
  badge.hidden = total <= 0;
  badge.textContent = total > 99 ? "99+" : String(total);
  updateDocumentTitle();
}

function updateDocumentTitle() {
  const base = state.prefs.stealthTitle ? "Notes — Untitled" : "Msg";
  document.title = state.totalUnread > 0 ? `(${state.totalUnread}) ${base}` : base;
}

function getVisibleThreadKeys() {
  const set = new Set(state.knownThreads.keys());
  if (state.mode === "guest") {
    for (const t of state.guest.threads) set.add(makeThreadKey(APP_CONFIG.adminPubkey, t.id));
  }
  return Array.from(set).filter((k) => !state.threadMeta.hidden[k]);
}

function ensureKnownThread(peerPk, threadId, title, ts) {
  const key = makeThreadKey(peerPk, threadId || "main");
  const existing = state.knownThreads.get(key);
  if (!existing) {
    state.knownThreads.set(key, {
      key,
      peerPk,
      threadId: threadId || "main",
      title: title || (peerPk === APP_CONFIG.adminPubkey ? "New conversation" : peerDisplayName(peerPk)),
      updatedAt: ts || Date.now()
    });
  } else {
    if (ts && ts > existing.updatedAt) existing.updatedAt = ts;
    if (title && title !== "New conversation" && existing.title === "New conversation") existing.title = title;
  }
  if (state.mode === "guest" && peerPk === APP_CONFIG.adminPubkey) {
    if (!state.guest.threads.some((t) => t.id === (threadId || "main"))) {
      state.guest.threads.unshift({ id: threadId || "main", title: title || "New conversation", createdAt: ts || Date.now() });
      saveGuestSession(state.guest);
    }
  }
  return key;
}

function persistLocalCache() {
  if (state.mode !== "guest") return;
  const out = {};
  for (const [key, map] of state.messagesByThread.entries()) {
    out[key] = Array.from(map.values()).slice(-100);
  }
  saveMessageCache(out);
}

function hydrateGuestCache() {
  const cached = loadMessageCache();
  for (const [key, arr] of Object.entries(cached)) {
    const { peerPk, threadId } = parseThreadKey(key);
    if (!peerPk || !Array.isArray(arr)) continue;
    ensureKnownThread(peerPk, threadId, null, arr[arr.length - 1]?.ts);
    const map = new Map();
    for (const m of arr) map.set(m.id, m);
    state.messagesByThread.set(key, map);
  }
}

// ===================== Relay Subscriptions & Messaging =====================

function getTag(ev, name) {
  const t = ev.tags?.find((x) => Array.isArray(x) && x[0] === name);
  return t ? t[1] : null;
}

function setupSubscriptions() {
  pool.clearSubscriptions();
  state.historyLoaded = false;

  const id = activeIdentity();
  const ns = APP_CONFIG.tagNamespace;

  // 1. All encrypted DMs to & from me (works identically for Guest<->Admin, Peer<->Peer, Admin<->All!)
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

  // 2. Self-encrypted portable account sync vault (restores profile, bio, friends, saved msgs, pins!)
  pool.subscribe("msg-acct", [
    { kinds: [APP_CONFIG.kindMessage], authors: [id.pk], "#p": [id.pk], "#t": [APP_CONFIG.accountTag], limit: 5 }
  ], {
    onEvent: (ev) => handleAccountVaultEvent(ev)
  });

  // 3. Direct E2EE ephemeral signals (typing, read receipts, presence, WebRTC call signaling!)
  pool.subscribe("msg-ephem", [
    { kinds: [APP_CONFIG.kindEphemeral], "#p": [id.pk] }
  ], {
    onEvent: (ev) => handleIncomingEphemeral(ev)
  });

  // 4. Public Online Users Lobby (ONLY public username, avatar, bio — NEVER IP or private data!)
  pool.subscribe("msg-lobby", [
    { kinds: [APP_CONFIG.kindEphemeral], "#t": [APP_CONFIG.lobbyTag] }
  ], {
    onEvent: (ev) => handleLobbyEvent(ev)
  });
}

async function handleLobbyEvent(ev) {
  if (!ev?.pubkey || ev.pubkey === activeIdentity().pk) return;
  let data;
  try { data = JSON.parse(ev.content); } catch { return; }
  if (!data || data.type !== "lobby") return;

  const entry = {
    pk: ev.pubkey,
    name: String(data.name || `User-${ev.pubkey.slice(0, 5)}`).slice(0, 36),
    bio: String(data.bio || "").slice(0, 120),
    avatar: data.avatar || null,
    lastSeen: Date.now()
  };
  state.onlineLobby.set(ev.pubkey, entry);
  state.presence.set(ev.pubkey, Date.now());

  // Update public display fields only (never overwrite admin's private visitor meta)
  const prev = state.profiles.get(ev.pubkey) || {};
  state.profiles.set(ev.pubkey, {
    ...prev,
    name: entry.name || prev.name,
    bio: entry.bio ?? prev.bio,
    avatar: entry.avatar ?? prev.avatar,
    updatedAt: Math.max(prev.updatedAt || 0, Date.now())
  });

  renderOnlineAndFriends();
  renderSidebar();
  renderTopbar();
  if (state.hubOpen && state.hubTab === "online") renderHubItems();
}

async function broadcastLobbyPresence() {
  if (state.prefs.invisible) return;
  const id = activeIdentity();
  // STRICT PRIVACY: Only username, short bio, and avatar are ever placed in public lobby heartbeat!
  const body = JSON.stringify({
    v: 2,
    type: "lobby",
    name: id.name.slice(0, 36),
    bio: (id.bio || "").slice(0, 120),
    avatar: serializeAvatarForNetwork(id.profileObj),
    ts: Date.now()
  });
  try {
    const ev = await createSignedEvent(id.sk, id.pk, APP_CONFIG.kindEphemeral, body, [
      ["t", APP_CONFIG.lobbyTag]
    ]);
    await pool.publish(ev, { waitAck: false });
  } catch {}
}

async function syncAccountVault() {
  const id = activeIdentity();
  const snapshot = {
    v: 2,
    name: id.name,
    bio: id.bio,
    avatarType: id.profileObj.avatarType,
    avatarColor: id.profileObj.avatarColor,
    avatarEmoji: id.profileObj.avatarEmoji,
    avatarUrl: id.profileObj.avatarUrl,
    avatarData: id.profileObj.avatarData,
    friends: getFriendsMap(),
    savedMessages: state.guest.savedMessages || [],
    pinned: state.threadMeta.pinned,
    titles: state.threadMeta.titles,
    ts: Date.now()
  };
  try {
    const ct = await encryptPayload(id.sk, id.pk, snapshot);
    const ev = await createSignedEvent(id.sk, id.pk, APP_CONFIG.kindMessage, ct, [
      ["d", "5m:acct-v2"],
      ["p", id.pk],
      ["t", APP_CONFIG.accountTag]
    ]);
    await pool.publish(ev, { waitAck: false });
  } catch {}
}

async function handleAccountVaultEvent(ev) {
  const id = activeIdentity();
  if (ev.pubkey !== id.pk) return;
  let snap;
  try { snap = await decryptPayload(id.sk, id.pk, ev.content); } catch { return; }
  if (!snap || snap.v !== 2) return;

  if (state.mode === "guest") {
    if (snap.name && !state.guest.name) state.guest.name = snap.name;
    if (snap.bio && !state.guest.bio) state.guest.bio = snap.bio;
    if (snap.avatarType && !state.guest.customized) {
      state.guest.avatarType = snap.avatarType;
      state.guest.avatarColor = snap.avatarColor || state.guest.avatarColor;
      state.guest.avatarEmoji = snap.avatarEmoji || "";
      state.guest.avatarUrl = snap.avatarUrl || "";
      state.guest.avatarData = snap.avatarData || "";
      state.guest.customized = true;
    }
    state.guest.friends = { ...(snap.friends || {}), ...(state.guest.friends || {}) };
    if (Array.isArray(snap.savedMessages) && snap.savedMessages.length) {
      const merged = new Map();
      for (const m of [...snap.savedMessages, ...(state.guest.savedMessages || [])]) merged.set(m.id, m);
      state.guest.savedMessages = Array.from(merged.values()).sort((a, b) => b.savedAt - a.savedAt);
    }
    saveGuestSession(state.guest);
  } else {
    state.prefs.adminFriends = { ...(snap.friends || {}), ...(state.prefs.adminFriends || {}) };
    savePrefs(state.prefs);
  }

  state.threadMeta.pinned = { ...(snap.pinned || {}), ...state.threadMeta.pinned };
  state.threadMeta.titles = { ...(snap.titles || {}), ...state.threadMeta.titles };
  saveThreadMeta(state.threadMeta);
  renderAll();
}

async function handleIncomingEvent(ev) {
  if (!(await verifyEventId(ev))) return;
  const id = activeIdentity();
  const pTag = getTag(ev, "p");

  let peerPk = null;
  if (ev.pubkey === id.pk) peerPk = pTag;
  else if (pTag === id.pk) peerPk = ev.pubkey;
  else return;

  if (!peerPk || peerPk === id.pk || !/^[0-9a-f]{64}$/i.test(peerPk)) return;

  let data;
  try { data = await decryptPayload(id.sk, peerPk, ev.content); } catch { return; }
  if (!data || typeof data !== "object") return;

  const isFromMe = ev.pubkey === id.pk;

  if (data.type === "profile") {
    const prev = state.profiles.get(ev.pubkey) || {};
    const updatedAt = data.ts || ev.created_at * 1000;
    if (!prev.updatedAt || updatedAt >= prev.updatedAt) {
      state.profiles.set(ev.pubkey, {
        name: data.name || prev.name || "",
        bio: data.bio ?? prev.bio ?? "",
        avatar: data.avatar ?? prev.avatar ?? null,
        meta: state.mode === "admin" ? (data.meta || prev.meta || null) : null,
        updatedAt
      });
      renderSidebar();
      renderTopbar();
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
    const key = makeThreadKey(peerPk, data.threadId || "main");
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
    const threadId = data.threadId || "main";
    const ts = data.ts || ev.created_at * 1000;
    const key = ensureKnownThread(peerPk, threadId, data.threadTitle, ts);

    if (data.meta || data.senderName || data.senderAvatar) {
      const prev = state.profiles.get(ev.pubkey) || {};
      if (!prev.updatedAt || ts >= prev.updatedAt) {
        state.profiles.set(ev.pubkey, {
          name: data.senderName || prev.name || "",
          bio: data.senderBio ?? prev.bio ?? "",
          avatar: data.senderAvatar ?? prev.avatar ?? null,
          meta: state.mode === "admin" ? (data.meta || prev.meta || null) : null,
          updatedAt: prev.updatedAt || ts
        });
      }
    }

    let map = state.messagesByThread.get(key);
    if (!map) { map = new Map(); state.messagesByThread.set(key, map); }

    const msgId = data.id || ev.id;
    const prevMsg = map.get(msgId);
    const isEditUpdate = !!prevMsg && !!data.editedAt;

    // Normalize legacy `image` field into `media`
    let media = data.media || null;
    if (!media && data.image) {
      media = { kind: "image", mime: "image/webp", inlineData: data.image, encrypted: true };
    }

    map.set(msgId, {
      id: msgId,
      eventId: ev.id,
      threadKey: key,
      fromPk: ev.pubkey,
      isAdmin: ev.pubkey === APP_CONFIG.adminPubkey,
      senderName: data.senderName || peerDisplayName(ev.pubkey),
      text: data.text || "",
      media,
      replyTo: data.replyTo || null,
      ts: prevMsg ? Math.min(prevMsg.ts, ts) : ts,
      editedAt: data.editedAt || prevMsg?.editedAt || null,
      status: "delivered"
    });

    if (state.mode === "guest") persistLocalCache();
    if (state.mode === "admin" && !state.activeThreadKey) {
      if (!applyPendingDeepLink()) state.activeThreadKey = key;
    }

    const isFreshLive = !prevMsg && !isFromMe && Date.now() - ts < 120000;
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
      renderMessages({ scrollIfNearBottom: isFreshLive || isFromMe || isEditUpdate });
      if (state.inspectorOpen) renderInspector();
    }
  }
}

async function handleIncomingEphemeral(ev) {
  const id = activeIdentity();
  if (ev.pubkey === id.pk) return;
  if (getTag(ev, "t") === APP_CONFIG.lobbyTag) return;

  let data;
  try { data = await decryptPayload(id.sk, ev.pubkey, ev.content); } catch { return; }
  if (!data) return;

  state.presence.set(ev.pubkey, Date.now());

  // Route WebRTC call signaling
  if (data.type && data.type.startsWith("call-")) {
    await callMgr.handleSignal(ev.pubkey, data.name || peerDisplayName(ev.pubkey), data);
    return;
  }

  if (data.type === "typing" && data.threadId) {
    const key = makeThreadKey(ev.pubkey, data.threadId);
    state.typing.set(key, { name: data.name || peerDisplayName(ev.pubkey), untilMs: Date.now() + 4200 });
    renderTyping();
    renderSidebar();
    setTimeout(() => { renderTyping(); renderSidebar(); }, 4400);
  } else if (data.type === "read" && data.threadId) {
    const key = makeThreadKey(ev.pubkey, data.threadId);
    const prev = state.readReceipts.get(key) || 0;
    if ((data.upToTs || 0) > prev) {
      state.readReceipts.set(key, data.upToTs);
      if (key === state.activeThreadKey) renderMessages();
    }
  } else if (data.type === "ping") {
    renderSidebar();
    renderTopbar();
    renderContextStrip();
  }
}

async function publishProfileTo(targetPk) {
  const id = activeIdentity();
  const isTargetAdmin = targetPk === APP_CONFIG.adminPubkey && state.mode === "guest";
  const payload = {
    v: 2,
    type: "profile",
    name: id.name,
    bio: id.bio || "",
    avatar: serializeAvatarForNetwork(id.profileObj),
    // STRICT: IP/Geo/Device metadata is ONLY ever included when encrypting to Admin!
    meta: isTargetAdmin ? (state.visitorMeta || await collectVisitorMeta()) : null,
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

async function sendDirectEphemeral(targetPk, body) {
  const id = activeIdentity();
  if (!targetPk || targetPk === id.pk) return;
  try {
    const ct = await encryptPayload(id.sk, targetPk, { ...body, name: id.name, ts: Date.now() });
    const ev = await createSignedEvent(id.sk, id.pk, APP_CONFIG.kindEphemeral, ct, [["p", targetPk]]);
    await pool.publish(ev, { waitAck: false });
  } catch {}
}

async function sendThreadEphemeral(threadKey, body) {
  if (!threadKey) return;
  const { peerPk, threadId } = parseThreadKey(threadKey);
  await sendDirectEphemeral(peerPk, { ...body, threadId });
}

// ===================== Sending, Editing, Unsending, Reactions =====================

async function sendMessage(rawText, overrideMedia = null) {
  const text = (rawText ?? $("composer-input").value).trim();

  // Handle Inline Message Edit Mode
  if (state.editingMsg && !overrideMedia) {
    const edit = state.editingMsg;
    if (!text) { cancelEdit(); return; }
    await commitEditMessage(edit.threadKey, edit.id, text);
    return;
  }

  const pendingFile = state.pendingFile;
  if (!text && !pendingFile && !overrideMedia) return;
  if (state.uploadingMedia) return;

  if (!state.activeThreadKey) {
    if (state.mode === "guest") createNewAdminThread();
    else { toast("Select a conversation first"); return; }
  }

  const key = state.activeThreadKey;
  const { peerPk, threadId } = parseThreadKey(key);
  const id = activeIdentity();
  const msgId = randomId(16);
  const ts = Date.now();

  let threadTitle = getThreadTitle(key);
  if (state.mode === "guest" && peerPk === APP_CONFIG.adminPubkey && threadTitle.startsWith("Direct with ")) {
    const auto = (text || pendingFile?.name || "Media").replace(/\s+/g, " ").trim().slice(0, 42);
    threadTitle = auto;
    const localT = state.guest.threads.find((t) => t.id === threadId);
    if (localT) { localT.title = auto; saveGuestSession(state.guest); }
    const kt = state.knownThreads.get(key);
    if (kt) kt.title = auto;
  }

  const replyTo = state.replyTarget ? { ...state.replyTarget } : null;

  // Encrypt & upload media if attached
  let preparedMedia = overrideMedia;
  if (pendingFile && !preparedMedia) {
    state.uploadingMedia = true;
    $("btn-send").disabled = true;
    toast(`Encrypting ${pendingFile.kind}…`, 1800);
    try {
      preparedMedia = await prepareEncryptedMedia(pendingFile.file, id.sk, id.pk, {
        name: pendingFile.name,
        durationSec: pendingFile.durationSec
      });
    } catch (err) {
      state.uploadingMedia = false;
      updateSendButton();
      toast(err.message || "Media encryption failed");
      return;
    }
    state.uploadingMedia = false;
  }

  // Clear composer immediately
  $("composer-input").value = "";
  autoResizeComposer();
  state.replyTarget = null;
  clearPendingFile();
  renderStaging();
  updateSendButton();

  ensureKnownThread(peerPk, threadId, threadTitle, ts);
  let map = state.messagesByThread.get(key);
  if (!map) { map = new Map(); state.messagesByThread.set(key, map); }

  const msgObj = {
    id: msgId,
    threadKey: key,
    fromPk: id.pk,
    isAdmin: state.mode === "admin",
    senderName: id.name,
    text,
    media: preparedMedia,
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

  const isToAdmin = state.mode === "guest" && peerPk === APP_CONFIG.adminPubkey;
  let meta = null;
  if (isToAdmin) {
    meta = state.visitorMeta || await collectVisitorMeta();
    state.visitorMeta = meta;
  }

  const syncSig = `${id.pk}:${id.name}:${id.bio}:${serializeAvatarForNetwork(id.profileObj)}:${peerPk}`;
  if (!state.syncedProfilesTo.has(syncSig)) {
    state.syncedProfilesTo.add(syncSig);
    publishProfileTo(peerPk).catch(() => {});
  }

  const payload = {
    v: 2,
    type: "msg",
    id: msgId,
    threadId,
    threadTitle,
    senderName: id.name,
    senderBio: id.bio || "",
    text,
    media: preparedMedia,
    replyTo,
    meta: isToAdmin ? meta : null,
    ts
  };

  try {
    const ct = await encryptPayload(id.sk, peerPk, payload);
    const ev = await createSignedEvent(id.sk, id.pk, APP_CONFIG.kindMessage, ct, [
      ["d", "5m:" + msgId],
      ["p", peerPk],
      ["t", APP_CONFIG.tagNamespace]
    ]);

    const publishPromise = pool.publish(ev, { waitAck: true, timeoutMs: 5000 });
    let discordPromise = Promise.resolve(false);
    if (isToAdmin && state.prefs.notifyDiscord) {
      discordPromise = sendDiscordNotification({
        guestPubkey: id.pk,
        threadId,
        threadTitle,
        senderName: id.name,
        avatar: serializeAvatarForNetwork(state.guest),
        text,
        media: preparedMedia,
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

async function commitEditMessage(threadKey, msgId, newText) {
  const map = state.messagesByThread.get(threadKey);
  const m = map?.get(msgId);
  if (!m) { cancelEdit(); return; }

  const { peerPk, threadId } = parseThreadKey(threadKey);
  const id = activeIdentity();
  const editedAt = Date.now();
  m.text = newText;
  m.editedAt = editedAt;
  cancelEdit();
  if (state.mode === "guest") persistLocalCache();
  renderMessages();
  toast("Message edited");

  try {
    const payload = {
      v: 2,
      type: "msg",
      id: msgId,
      threadId,
      threadTitle: getThreadTitle(threadKey),
      senderName: id.name,
      text: newText,
      media: m.media || null,
      replyTo: m.replyTo || null,
      ts: m.ts,
      editedAt
    };
    const ct = await encryptPayload(id.sk, peerPk, payload);
    const ev = await createSignedEvent(id.sk, id.pk, APP_CONFIG.kindMessage, ct, [
      ["d", "5m:" + msgId],
      ["p", peerPk],
      ["t", APP_CONFIG.tagNamespace]
    ]);
    await pool.publish(ev, { waitAck: false });
  } catch {}
}

function startEditMessage(msg) {
  state.editingMsg = { id: msg.id, threadKey: msg.threadKey, text: msg.text };
  state.replyTarget = null;
  $("composer-input").value = msg.text;
  autoResizeComposer();
  updateSendButton();
  renderStaging();
  $("composer-input").focus();
}

function cancelEdit() {
  state.editingMsg = null;
  $("composer-input").value = "";
  autoResizeComposer();
  updateSendButton();
  renderStaging();
}

async function unsendMessage(msgId) {
  if (!state.activeThreadKey) return;
  const key = state.activeThreadKey;
  const { peerPk, threadId } = parseThreadKey(key);
  const id = activeIdentity();
  state.messagesByThread.get(key)?.delete(msgId);
  if (state.mode === "guest") persistLocalCache();
  renderSidebar();
  renderMessages();
  toast("Message unsent");
  try {
    const ct = await encryptPayload(id.sk, peerPk, { v: 2, type: "deleted", id: msgId, threadId, ts: Date.now() });
    const ev = await createSignedEvent(id.sk, id.pk, APP_CONFIG.kindMessage, ct, [
      ["d", "5m:" + msgId],
      ["p", peerPk],
      ["t", APP_CONFIG.tagNamespace]
    ]);
    await pool.publish(ev, { waitAck: false });
  } catch {}
}

async function sendReaction(msgId, emoji) {
  if (!state.activeThreadKey) return;
  const id = activeIdentity();
  const { peerPk } = parseThreadKey(state.activeThreadKey);
  let rmap = state.reactions.get(msgId);
  if (!rmap) { rmap = new Map(); state.reactions.set(msgId, rmap); }
  const nextEmoji = rmap.get(id.pk) === emoji ? "" : emoji;
  if (nextEmoji) rmap.set(id.pk, nextEmoji);
  else rmap.delete(id.pk);
  renderMessages();
  try {
    const ct = await encryptPayload(id.sk, peerPk, { v: 2, type: "react", msgId, emoji: nextEmoji, ts: Date.now() });
    const ev = await createSignedEvent(id.sk, id.pk, APP_CONFIG.kindMessage, ct, [
      ["d", `5r:${msgId}:${id.pk.slice(0, 10)}`],
      ["p", peerPk],
      ["t", APP_CONFIG.tagNamespace]
    ]);
    await pool.publish(ev, { waitAck: false });
  } catch {}
}

function toggleSaveMessage(msg) {
  const list = state.guest.savedMessages || [];
  const idx = list.findIndex((x) => x.id === msg.id);
  if (idx >= 0) {
    list.splice(idx, 1);
    toast("Removed from Saved Messages");
  } else {
    list.unshift({
      id: msg.id,
      threadKey: msg.threadKey,
      author: msg.senderName,
      text: msg.text || (msg.media ? `[${msg.media.kind}]` : ""),
      ts: msg.ts,
      savedAt: Date.now()
    });
    toast("Saved to bookmarks");
  }
  state.guest.savedMessages = list;
  saveGuestSession(state.guest);
  syncAccountVault();
  renderOnlineAndFriends();
}

function pinMessageInThread(threadKey, msg) {
  state.threadMeta.pinnedMsgs[threadKey] = {
    id: msg.id,
    author: msg.senderName,
    snippet: (msg.text || `[${msg.media?.kind || "media"}]`).slice(0, 100)
  };
  saveThreadMeta(state.threadMeta);
  renderPinnedMsgBar();
  toast("Pinned message");
}

function toggleFriend(pk) {
  const map = getFriendsMap();
  if (map[pk]) {
    delete map[pk];
    toast(`Removed ${peerDisplayName(pk)} from friends`);
  } else {
    map[pk] = { pk, name: peerDisplayName(pk), addedAt: Date.now() };
    toast(`Added ${peerDisplayName(pk)} as friend`);
  }
  if (state.mode === "admin") {
    state.prefs.adminFriends = map;
    savePrefs(state.prefs);
  } else {
    state.guest.friends = map;
    saveGuestSession(state.guest);
  }
  syncAccountVault();
  renderOnlineAndFriends();
  if (state.inspectorOpen) renderInspector();
}

function openDmWithPeer(pk) {
  if (!pk || pk === activeIdentity().pk) return;
  const existing = Array.from(state.knownThreads.keys()).find((k) => parseThreadKey(k).peerPk === pk);
  const key = existing || ensureKnownThread(pk, pk === APP_CONFIG.adminPubkey ? (state.guest.threads[0]?.id || "main") : "dm", peerDisplayName(pk), Date.now());
  switchSidebarTab("chats");
  selectThread(key);
}

// ===================== WebRTC Call UI Integration =====================

function handleCallStateChange(cs) {
  const prevStatus = state.callState.status;
  state.callState = cs;

  if (cs.status === "incoming" && prevStatus !== "incoming") {
    startRingtone(state.prefs.sound);
  } else if (cs.status !== "incoming") {
    stopRingtone();
  }
  if (cs.status === "connected" && prevStatus !== "connected") {
    playTone("call-connect", state.prefs.sound);
  }
  if (cs.status === "idle" && prevStatus !== "idle") {
    playTone("call-end", state.prefs.sound);
    if (cs.lastReason) toast(cs.lastReason);
  }

  renderCallUI();
}

function renderCallUI() {
  const cs = state.callState;
  const overlay = $("call-overlay");
  const miniBar = $("call-mini-bar");

  if (cs.status === "idle") {
    overlay.hidden = true;
    miniBar.hidden = true;
    $("call-remote-video").srcObject = null;
    $("call-remote-audio").srcObject = null;
    $("call-local-video").srcObject = null;
    return;
  }

  const av = getAvatarForPubkey(cs.peerPk);
  const statusLabel =
    cs.status === "incoming" ? `Incoming ${cs.video ? "video" : "voice"} call…` :
    cs.status === "outgoing" ? `Calling ${cs.peerName}…` :
    cs.status === "connecting" ? "Securing P2P DTLS-SRTP…" :
    `${cs.receiveOnly ? "Listen-only · " : ""}${formatDuration(cs.durationSec)}`;

  // Attach streams cleanly
  const rVid = $("call-remote-video");
  const rAud = $("call-remote-audio");
  const lVid = $("call-local-video");
  if (cs.remoteStream && rVid.srcObject !== cs.remoteStream) rVid.srcObject = cs.remoteStream;
  if (cs.remoteStream && rAud.srcObject !== cs.remoteStream) rAud.srcObject = cs.remoteStream;
  if (cs.localStream && lVid.srcObject !== cs.localStream) lVid.srcObject = cs.localStream;

  const hasRemoteVideo = cs.remoteStream?.getVideoTracks().some((t) => t.readyState === "live" && t.enabled) && !cs.peerCamOff;
  const hasLocalVideo = cs.localStream?.getVideoTracks().some((t) => t.readyState === "live" && t.enabled) || cs.sharingScreen;

  // Minimized Docked Pill vs Full Overlay
  if (cs.minimized && cs.status !== "incoming") {
    overlay.hidden = true;
    miniBar.hidden = false;
    $("call-mini-label").textContent = `${cs.peerName} · ${statusLabel}`;
    $("call-mini-sas").hidden = !cs.sas;
    $("call-mini-sas").innerHTML = cs.sas ? `${ICONS.shieldCheck(12)}<span>${cs.sas}</span>` : "";
    $("call-mini-mute").innerHTML = cs.muted ? ICONS.micOff(14) : ICONS.mic(14);
    $("call-mini-expand").innerHTML = ICONS.maximize(14);
    return;
  }

  miniBar.hidden = true;
  overlay.hidden = false;
  $("call-peer-avatar").outerHTML = renderAvatarHtml(av, "sm").replace('class="avatar', 'id="call-peer-avatar" class="avatar');
  $("call-peer-name").textContent = cs.peerName || peerDisplayName(cs.peerPk);
  $("call-status-line").textContent = statusLabel;

  const sasBadge = $("call-sas-badge");
  sasBadge.hidden = !cs.sas;
  if (cs.sas) sasBadge.innerHTML = `${ICONS.shieldCheck(13)}<span>${cs.sas}</span>`;

  $("btn-call-minimize").innerHTML = ICONS.minimize(15);
  $("btn-call-minimize").hidden = cs.status === "incoming";

  $("call-audio-stage").hidden = !!hasRemoteVideo;
  $("call-big-avatar").innerHTML = renderAvatarHtml(av, "xl");
  $("call-stage-note").textContent = cs.status === "connected"
    ? (cs.sas ? `DTLS-SRTP Verified · Code ${cs.sas}` : "Encrypted P2P Voice Active")
    : (cs.receiveOnly ? "No mic detected — listen-only mode ready" : "Peer-to-peer encrypted · Zero recording");

  lVid.hidden = !hasLocalVideo;
  $("call-incoming-controls").hidden = cs.status !== "incoming";
  $("call-active-controls").hidden = cs.status === "incoming";

  const muteBtn = $("btn-call-mute");
  muteBtn.innerHTML = cs.muted ? ICONS.micOff(18) : ICONS.mic(18);
  muteBtn.classList.toggle("muted", !!cs.muted);

  const camBtn = $("btn-call-cam");
  camBtn.innerHTML = cs.camOff ? ICONS.videoOff(18) : ICONS.video(18);
  camBtn.classList.toggle("active", !cs.camOff && hasLocalVideo);

  const scrBtn = $("btn-call-screen");
  scrBtn.innerHTML = ICONS.monitor(18);
  scrBtn.classList.toggle("active", !!cs.sharingScreen);

  $("btn-call-hangup").innerHTML = ICONS.phoneOff(18);
}

// ===================== Theme & Prefs =====================

function setTheme(themeId) {
  if (!THEMES.some((t) => t.id === themeId)) return;
  state.prefs.theme = themeId;
  savePrefs(state.prefs);
  applyPrefsToDom();
  renderFooter();
  if (state.hubOpen && state.hubTab === "themes") renderHubItems();
}

function setDensity(density) {
  state.prefs.density = density === "compact" ? "compact" : "bubbles";
  savePrefs(state.prefs);
  applyPrefsToDom();
  updateHubRightPane();
}

function applyPrefsToDom() {
  document.documentElement.dataset.theme = state.prefs.theme || "obsidian";
  document.documentElement.dataset.density = state.prefs.density || "bubbles";
  $("app").classList.toggle("sidebar-collapsed", !!state.prefs.sidebarCollapsed);
  updateDocumentTitle();
}

// ===================== Rendering =====================

function renderAll() {
  applyPrefsToDom();
  renderSidebar();
  renderOnlineAndFriends();
  renderTopbar();
  renderPinnedMsgBar();
  renderContextStrip();
  renderMessages();
  renderStaging();
  renderTyping();
  renderFooter();
  renderCallUI();
  if (state.inspectorOpen) renderInspector();
  updateUnreadTotals();
}

function switchSidebarTab(tab) {
  state.sidebarTab = tab;
  document.querySelectorAll(".stab").forEach((b) => b.classList.toggle("active", b.dataset.stab === tab));
  $("stab-panel-chats").hidden = tab !== "chats";
  $("stab-panel-online").hidden = tab !== "online";
  $("stab-panel-friends").hidden = tab !== "friends";
  renderOnlineAndFriends();
}

function renderSidebar() {
  const id = activeIdentity();
  const av = getEffectiveAvatar(id.profileObj);
  $("sidebar-avatar").outerHTML = renderAvatarHtml(av, "sm").replace('class="avatar', 'id="sidebar-avatar" class="avatar');
  $("sidebar-username").textContent = id.name;
  $("sidebar-role").textContent = state.mode === "admin"
    ? "Admin"
    : (state.guest.accountType === "account" ? "Saved Account" : "Anonymous");
  $("nav-account-label").textContent = state.guest.accountType === "account" ? "Synced" : "Account";

  const navAdmin = $("nav-admin");
  navAdmin.classList.toggle("active-mode", state.mode === "admin");
  $("nav-admin-badge").textContent = state.mode === "admin" ? "Admin ✓" : "Admin";
  $("btn-footer-action").title = state.mode === "admin" ? "Lock Admin" : "Wipe local session";

  const keys = getVisibleThreadKeys()
    .map((key) => {
      const msgs = getThreadMessages(key);
      const lastMsg = msgs[msgs.length - 1];
      const info = state.knownThreads.get(key);
      const { peerPk } = parseThreadKey(key);
      const unread = countThreadUnread(key);
      const online = isPeerOnline(peerPk);
      const updatedAt = lastMsg?.ts || info?.updatedAt || 0;
      return { key, peerPk, unread, online, updatedAt, lastMsg, pinned: !!state.threadMeta.pinned[key] };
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
        ? (state.historyLoaded ? "No conversations yet. Share 5ivesaw.github.io/msg." : "Syncing encrypted inbox…")
        : "No conversations match filter."
    }</div>`;
  } else {
    $("thread-list").innerHTML = regular.map(renderThreadRow).join("");
  }
}

function renderThreadRow(item) {
  const isActive = item.key === state.activeThreadKey;
  const prof = state.profiles.get(item.peerPk);
  const av = getAvatarForPubkey(item.peerPk);
  const cc = state.mode === "admin" && prof?.meta?.countryCode
    ? `<span class="cc-pill">${escapeHtml(prof.meta.countryCode)}</span>`
    : "";
  const title = state.mode === "admin" ? peerDisplayName(item.peerPk) : getThreadTitle(item.key);
  const typ = state.typing.get(item.key);
  const isTyp = typ && typ.untilMs > Date.now();

  let sub = "";
  if (isTyp) sub = "typing…";
  else if (item.lastMsg?.text) sub = item.lastMsg.text.slice(0, 42);
  else if (item.lastMsg?.media) sub = `[${item.lastMsg.media.kind}]`;
  else sub = state.mode === "admin" ? getThreadTitle(item.key) : "Start chatting";

  return `
    <div class="thread-item ${isActive ? "active" : ""}" data-thread-key="${escapeHtml(item.key)}">
      <div class="av-wrap">
        ${renderAvatarHtml(av, "sm")}
        ${item.online ? `<span class="av-online-ring"></span>` : ""}
      </div>
      <div class="thread-item-main">
        <div class="thread-item-top">
          ${cc}
          <span class="thread-item-title">${escapeHtml(title)}</span>
          ${item.updatedAt ? `<span class="thread-item-time">${formatRelTime(item.updatedAt)}</span>` : ""}
        </div>
        <div class="thread-item-sub ${isTyp ? "typing" : ""}">${escapeHtml(sub)}</div>
      </div>
      ${item.unread > 0 ? `<span class="thread-unread-pill">${item.unread > 9 ? "9+" : item.unread}</span>` : ""}
    </div>`;
}

function renderOnlineAndFriends() {
  const now = Date.now();
  const activePeers = [];
  for (const [pk, entry] of state.onlineLobby.entries()) {
    if (now - entry.lastSeen < 55000 && pk !== activeIdentity().pk) {
      activePeers.push(entry);
    }
  }
  activePeers.sort((a, b) => b.lastSeen - a.lastSeen);
  $("stab-online-count").textContent = String(activePeers.length);

  if (!activePeers.length) {
    $("online-list").innerHTML = `<div class="thread-empty-hint">No other users visible online right now. Anyone who opens 5ivesaw.github.io/msg appears here live.</div>`;
  } else {
    $("online-list").innerHTML = activePeers.map((u) => {
      const av = getAvatarForPubkey(u.pk);
      return `
        <div class="dir-user-row" data-user-pk="${escapeHtml(u.pk)}">
          <div class="av-wrap">
            ${renderAvatarHtml(av, "sm")}
            <span class="av-online-ring"></span>
          </div>
          <div class="thread-item-main">
            <div class="thread-item-title">${escapeHtml(u.name)}</div>
            <div class="dir-user-bio">${escapeHtml(u.bio || "Online now")}</div>
          </div>
          <button class="dir-user-btn" type="button" data-quick-dm="${escapeHtml(u.pk)}" title="Message">${ICONS.chat(14)}</button>
        </div>`;
    }).join("");
  }

  // Friends & Saved
  const friends = Object.values(getFriendsMap());
  $("stab-friends-count").textContent = String(friends.length);
  $("saved-count-badge").textContent = String((state.guest.savedMessages || []).length);

  if (!friends.length) {
    $("friends-list").innerHTML = `<div class="thread-empty-hint">No friends added yet. Click any online user or chat header to add them to your friends list.</div>`;
  } else {
    $("friends-list").innerHTML = friends.map((f) => {
      const av = getAvatarForPubkey(f.pk);
      const online = isPeerOnline(f.pk);
      const bio = peerBio(f.pk);
      return `
        <div class="dir-user-row" data-user-pk="${escapeHtml(f.pk)}">
          <div class="av-wrap">
            ${renderAvatarHtml(av, "sm")}
            ${online ? `<span class="av-online-ring"></span>` : ""}
          </div>
          <div class="thread-item-main">
            <div class="thread-item-title">${escapeHtml(peerDisplayName(f.pk))}</div>
            <div class="dir-user-bio">${escapeHtml(online ? (bio || "Online") : "Offline")}</div>
          </div>
          <button class="dir-user-btn" type="button" data-quick-dm="${escapeHtml(f.pk)}" title="Message">${ICONS.chat(14)}</button>
        </div>`;
    }).join("");
  }
}

function renderTopbar() {
  const { peerPk } = parseThreadKey(state.activeThreadKey);
  const hasPeer = !!peerPk;
  const av = hasPeer ? getAvatarForPubkey(peerPk) : { kind: "monogram", value: "M", color: "#6d8dff" };
  $("topbar-avatar").outerHTML = renderAvatarHtml(av, "xs").replace('class="avatar', 'id="topbar-avatar" class="avatar');

  const title = state.activeThreadKey
    ? (state.mode === "admin" ? peerDisplayName(peerPk) : getThreadTitle(state.activeThreadKey))
    : (state.mode === "admin" ? "Admin Inbox" : "Msg");
  $("active-thread-title").textContent = title;

  const online = isPeerOnline(peerPk);
  const subEl = $("active-thread-sub");
  subEl.className = `peer-header-sub ${online ? "online" : ""}`;
  subEl.textContent = hasPeer
    ? (online ? "Online · E2EE" : (peerBio(peerPk) || "End-to-end encrypted"))
    : "Select a chat";

  $("btn-voice-call").disabled = !hasPeer;
  $("btn-video-call").disabled = !hasPeer;

  // Top-center Command Tablet status
  const connected = state.relayStatus.connected;
  const dot = $("tablet-dot");
  if (state.mode === "admin") {
    dot.className = "status-dot admin";
    $("tablet-label").textContent = connected > 0 ? `Admin · ${state.onlineLobby.size} online` : "Reconnecting…";
  } else {
    dot.className = `status-dot ${connected > 0 ? "live" : "connecting"}`;
    $("tablet-label").textContent = connected > 0 ? "Search, people, themes…" : "Connecting relays…";
  }
}

function renderPinnedMsgBar() {
  const bar = $("pinned-msg-bar");
  const pin = state.activeThreadKey ? state.threadMeta.pinnedMsgs?.[state.activeThreadKey] : null;
  if (!pin) { bar.hidden = true; return; }
  bar.hidden = false;
  $("pinned-msg-jump").textContent = `Pinned · ${pin.author}: ${pin.snippet}`;
}

function renderContextStrip() {
  const strip = $("context-strip");
  const textEl = $("context-strip-text");
  const btn = $("context-strip-btn");

  if (state.mode === "admin" && state.activeThreadKey) {
    const { peerPk } = parseThreadKey(state.activeThreadKey);
    const meta = state.profiles.get(peerPk)?.meta;
    const online = isPeerOnline(peerPk);
    strip.hidden = false;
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
        `<span>Peer <span class="ip-tag">${escapeHtml(peerPk.slice(0, 10))}</span> · ${online ? "Online" : "Offline"}</span>`;
    }
    btn.textContent = "Inspect";
    return;
  }
  strip.hidden = true;
}

// ===================== Message Stream Rendering (Grouped, Compact, Rich Media!) =====================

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
  const toResolveMedia = [];

  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    const prev = msgs[i - 1];
    const next = msgs[i + 1];

    const dLabel = formatDateLabel(m.ts);
    const newDay = dLabel !== lastDate;
    if (newDay) {
      parts.push(`<div class="date-divider">${escapeHtml(dLabel)}</div>`);
      lastDate = dLabel;
    }

    const isOut = m.fromPk === myPk;
    const isGrouped = !newDay && !!prev && prev.fromPk === m.fromPk && (m.ts - prev.ts) < 240000 && !m.replyTo;
    const hasNext = !!next && next.fromPk === m.fromPk && (next.ts - m.ts) < 240000 && formatDateLabel(next.ts) === dLabel && !next.replyTo;

    const av = getAvatarForPubkey(m.fromPk);
    const prof = state.profiles.get(m.fromPk);
    const author = isOut ? activeIdentity().name : (prof?.name || m.senderName || peerDisplayName(m.fromPk));
    const ccBadge = state.mode === "admin" && !isOut && prof?.meta?.countryCode
      ? `<span class="cc-pill">${escapeHtml(prof.meta.countryCode)}</span>`
      : "";
    const roleTag = m.isAdmin && !isOut ? `<span class="msg-role-tag">Admin</span>` : "";

    let tickHtml = "";
    if (isOut) {
      if (m.status === "sending") tickHtml = `<span>…</span>`;
      else if (m.status === "failed") tickHtml = `<span class="failed">!</span>`;
      else if (m.ts <= seenUpTo) tickHtml = `<span class="seen" title="Seen">${ICONS.checks(12)}</span>`;
      else tickHtml = `<span title="Delivered">${ICONS.check(12)}</span>`;
    }

    const replyHtml = m.replyTo
      ? `<div class="msg-reply-ref" data-jump-msg="${escapeHtml(m.replyTo.id || "")}">
           <strong>${escapeHtml(m.replyTo.author || "Message")}</strong>
           <span>${escapeHtml((m.replyTo.snippet || "").slice(0, 90))}</span>
         </div>`
      : "";

    const bodyHtml = m.text ? `<div class="msg-prose">${renderMarkdown(m.text)}</div>` : "";

    // Media Attachment Rendering (Encrypted Blossom / Inline)
    let mediaHtml = "";
    if (m.media) {
      const cached = getCachedMediaUrl(m.media);
      if (cached) {
        mediaHtml = renderMediaHtml(m.media, cached, m.id);
      } else {
        mediaHtml = `<div class="media-slot" data-media-slot="${escapeHtml(m.id)}"><div class="media-placeholder">${ICONS.lock(18)}<span>Decrypting ${escapeHtml(m.media.kind)}…</span></div></div>`;
        toResolveMedia.push({ msgId: m.id, media: m.media });
      }
    }

    // Link Embeds (YouTube, GIFs, Images, Videos)
    let embedHtml = "";
    const embeds = extractEmbeds(m.text);
    for (const em of embeds) {
      if (em.type === "youtube") {
        embedHtml += `
          <div class="yt-embed" data-yt-id="${escapeHtml(em.id)}">
            <img src="${escapeHtml(em.thumb)}" alt="YouTube preview" loading="lazy" />
            <div class="yt-play-badge"><span class="yt-play-circle">${ICONS.play(18)}</span></div>
          </div>`;
      } else if (em.type === "gif" || em.type === "image") {
        embedHtml += `<div class="media-slot ${em.type === "gif" ? "gif-badge" : ""}"><img class="msg-image" src="${escapeHtml(em.url)}" data-lightbox-src="${escapeHtml(em.url)}" data-lightbox-type="image" loading="lazy" alt="" /></div>`;
      } else if (em.type === "video") {
        embedHtml += `<div class="media-slot"><video class="msg-video" src="${escapeHtml(em.url)}" controls playsinline preload="metadata"></video></div>`;
      }
    }

    // Reactions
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

    // Zero-height Floating Hover Actions
    const floatActions = `
      <div class="msg-float-actions">
        <button class="mact-btn" type="button" data-act-react="${escapeHtml(m.id)}" title="React">${ICONS.smile(13)}</button>
        <button class="mact-btn" type="button" data-act-reply="${escapeHtml(m.id)}" title="Reply">${ICONS.reply(13)}</button>
        ${isOut && m.text ? `<button class="mact-btn" type="button" data-act-edit="${escapeHtml(m.id)}" title="Edit">${ICONS.edit(13)}</button>` : ""}
        <button class="mact-btn" type="button" data-act-pin="${escapeHtml(m.id)}" title="Pin">${ICONS.pin(13)}</button>
        <button class="mact-btn" type="button" data-act-save="${escapeHtml(m.id)}" title="Save">${ICONS.bookmark(13)}</button>
        ${m.text ? `<button class="mact-btn" type="button" data-act-copy="${escapeHtml(m.id)}" title="Copy">${ICONS.copy(13)}</button>` : ""}
        ${isOut ? `<button class="mact-btn danger" type="button" data-act-unsend="${escapeHtml(m.id)}" title="Unsend">${ICONS.trash(13)}</button>` : ""}
      </div>`;

    const showGroupHead = (!isOut || state.prefs.density === "compact") && !isGrouped;
    const headHtml = showGroupHead
      ? `<div class="msg-group-head">
           ${renderAvatarHtml(av, "xs")}
           <span class="msg-author" data-user-pk="${escapeHtml(m.fromPk)}">${escapeHtml(author)}</span>
           ${roleTag}${ccBadge}
         </div>`
      : "";

    const inlineMeta = `<span class="msg-inline-meta">${m.editedAt ? "<span>edited</span>" : ""}<span>${formatTime(m.ts)}</span>${tickHtml}</span>`;
    const isHit = state.inchatOpen && state.inchatMatches[state.inchatIdx] === m.id;

    parts.push(`
      <article class="msg-row ${isOut ? "outgoing" : "incoming"} ${isGrouped ? "grouped" : ""} ${hasNext ? "has-next" : ""} ${isHit ? "search-hit" : ""}" data-msg-id="${escapeHtml(m.id)}">
        ${headHtml}
        <div class="msg-bubble">
          ${floatActions}
          ${replyHtml}
          <div class="msg-body-wrap">
            ${bodyHtml}
            ${!mediaHtml && !embedHtml ? inlineMeta : ""}
          </div>
          ${mediaHtml}
          ${embedHtml}
          ${(mediaHtml || embedHtml) ? `<div style="display:flex;justify-content:flex-end;margin-top:4px">${inlineMeta}</div>` : ""}
        </div>
        ${reactHtml}
      </article>`);
  }

  stream.innerHTML = parts.join("");

  // Async decrypt & hydrate any encrypted Blossom media blobs
  for (const item of toResolveMedia) {
    resolveMediaObjectUrl(item.media).then((objUrl) => {
      const slot = stream.querySelector(`[data-media-slot="${CSS.escape(item.msgId)}"]`);
      if (slot && objUrl) slot.outerHTML = renderMediaHtml(item.media, objUrl, item.msgId);
    }).catch(() => {
      const slot = stream.querySelector(`[data-media-slot="${CSS.escape(item.msgId)}"]`);
      if (slot) slot.innerHTML = `<div class="media-placeholder"><span>Media expired or unavailable</span></div>`;
    });
  }

  if (forceScroll || (scrollIfNearBottom && wasNear)) scrollToBottom(true);
  updateScrollButton();
}

function renderMediaHtml(media, srcUrl, msgId) {
  if (media.kind === "image" || media.kind === "gif") {
    return `<div class="media-slot ${media.kind === "gif" ? "gif-badge" : ""}">
      <img class="msg-image" src="${escapeHtml(srcUrl)}" alt="${escapeHtml(media.name || "Image")}" data-lightbox-src="${escapeHtml(srcUrl)}" data-lightbox-type="image" />
    </div>`;
  }
  if (media.kind === "video") {
    return `<div class="media-slot">
      <video class="msg-video" src="${escapeHtml(srcUrl)}" controls playsinline preload="metadata"></video>
    </div>`;
  }
  if (media.kind === "audio") {
    const dur = media.duration ? formatDuration(media.duration) : "0:00";
    return `<div class="media-slot">
      <div class="voice-player" data-voice-src="${escapeHtml(srcUrl)}">
        <button class="voice-play-btn" type="button" data-voice-toggle="${escapeHtml(msgId)}">${ICONS.play(13)}</button>
        <div class="voice-wave-wrap">
          <input class="voice-range" type="range" min="0" max="100" value="0" data-voice-seek="${escapeHtml(msgId)}" />
          <div class="voice-meta-row">
            <span data-voice-time="${escapeHtml(msgId)}">${dur}</span>
            <button class="voice-speed-btn" type="button" data-voice-speed="${escapeHtml(msgId)}">1x</button>
          </div>
        </div>
      </div>
    </div>`;
  }
  return `<div class="media-slot">
    <a class="file-card" href="${escapeHtml(srcUrl)}" download="${escapeHtml(media.name || "file")}">
      <span class="file-card-icon">${ICONS.file(16)}</span>
      <div class="file-card-meta">
        <div class="file-card-name">${escapeHtml(media.name || "Attachment")}</div>
        <div class="file-card-size">${escapeHtml(formatBytes(media.size))} · E2EE</div>
      </div>
      ${ICONS.download(15)}
    </a>
  </div>`;
}

// Active voice note playback controller
let activeVoice = { audio: null, msgId: null, speed: 1 };
function handleVoiceToggle(msgId, playerEl) {
  const src = playerEl.dataset.voiceSrc;
  const btn = playerEl.querySelector("[data-voice-toggle]");
  const range = playerEl.querySelector("[data-voice-seek]");
  const timeEl = playerEl.querySelector("[data-voice-time]");

  if (activeVoice.msgId === msgId && activeVoice.audio) {
    if (activeVoice.audio.paused) {
      activeVoice.audio.play();
      btn.innerHTML = ICONS.pause(13);
    } else {
      activeVoice.audio.pause();
      btn.innerHTML = ICONS.play(13);
    }
    return;
  }

  if (activeVoice.audio) {
    activeVoice.audio.pause();
    document.querySelectorAll("[data-voice-toggle]").forEach((b) => { b.innerHTML = ICONS.play(13); });
  }

  const audio = new Audio(src);
  audio.playbackRate = activeVoice.speed;
  activeVoice = { audio, msgId, speed: activeVoice.speed };
  btn.innerHTML = ICONS.pause(13);

  audio.ontimeupdate = () => {
    if (audio.duration && isFinite(audio.duration)) {
      range.value = String(Math.round((audio.currentTime / audio.duration) * 100));
      timeEl.textContent = `${formatDuration(audio.currentTime)} / ${formatDuration(audio.duration)}`;
    }
  };
  audio.onended = () => {
    btn.innerHTML = ICONS.play(13);
    range.value = "0";
  };
  audio.play().catch(() => toast("Could not play audio"));
}

function renderEmptyState() {
  if (state.mode === "admin") {
    return `
      <div class="welcome-state">
        <div class="welcome-emblem">${ICONS.lock(22)}</div>
        <h1 class="welcome-title">Admin Inbox Ready</h1>
        <p class="welcome-sub">All visitor threads stream live with IP, country, ISP &amp; device verification. Supports E2EE media, voice notes, and P2P calls.</p>
        <div class="welcome-chips">
          <button class="welcome-chip" data-empty-act="copy-site" type="button">${ICONS.link(14)}<span>Copy 5ivesaw.github.io/msg</span></button>
          <button class="welcome-chip" data-empty-act="online" type="button">${ICONS.users(14)}<span>View online people</span></button>
          <button class="welcome-chip" data-empty-act="themes" type="button">${ICONS.palette(14)}<span>Switch theme</span></button>
        </div>
      </div>`;
  }

  const name = state.guest.name || "";
  return `
    <div class="welcome-state">
      <div class="welcome-emblem">${ICONS.sparkle(22)}</div>
      <h1 class="welcome-title">${name ? `Hey, ${escapeHtml(name)}.` : "Ready to chat."}</h1>
      <p class="welcome-sub">Fast end-to-end encrypted chat, voice/video calls, GIFs &amp; videos. Messages to ${escapeHtml(peerDisplayName(APP_CONFIG.adminPubkey))} alert Discord instantly.</p>
      <div class="welcome-chips">
        <button class="welcome-chip" data-empty-act="profile" type="button">${ICONS.user(14)}<span>Set name, bio &amp; pic</span></button>
        <button class="welcome-chip" data-empty-act="account" type="button">${ICONS.shieldCheck(14)}<span>Save account</span></button>
        <button class="welcome-chip" data-empty-act="online" type="button">${ICONS.users(14)}<span>See who’s online</span></button>
        <button class="welcome-chip" data-empty-act="themes" type="button">${ICONS.palette(14)}<span>Themes</span></button>
      </div>
    </div>`;
}

function renderStaging() {
  const wrap = $("composer-staging");
  const editEl = $("edit-banner");
  const rep = $("reply-preview");
  const med = $("media-preview");

  if (state.editingMsg) {
    editEl.hidden = false;
    $("edit-banner-text").textContent = state.editingMsg.text;
  } else editEl.hidden = true;

  if (state.replyTarget) {
    rep.hidden = false;
    $("reply-preview-author").textContent = `Replying to ${state.replyTarget.author}`;
    $("reply-preview-text").textContent = state.replyTarget.snippet || "Media";
  } else rep.hidden = true;

  if (state.pendingFile) {
    med.hidden = false;
    const tw = $("media-preview-thumb-wrap");
    if (state.pendingFile.kind === "image" || state.pendingFile.kind === "gif") {
      tw.innerHTML = `<img src="${escapeHtml(state.pendingFile.previewUrl)}" alt="" />`;
    } else if (state.pendingFile.kind === "video") {
      tw.innerHTML = `<video src="${escapeHtml(state.pendingFile.previewUrl)}" muted></video>`;
    } else {
      tw.innerHTML = ICONS.file(18);
    }
    $("media-preview-name").textContent = state.pendingFile.name;
    $("media-preview-meta").textContent = `${state.pendingFile.kind.toUpperCase()} · ${formatBytes(state.pendingFile.size)} · Will send E2EE`;
  } else med.hidden = true;

  wrap.hidden = !state.editingMsg && !state.replyTarget && !state.pendingFile;
}

function renderTyping() {
  const el = $("typing-indicator");
  if (!state.activeThreadKey) { el.hidden = true; return; }
  const t = state.typing.get(state.activeThreadKey);
  if (t && t.untilMs > Date.now()) {
    $("typing-label").textContent = `${t.name} is typing…`;
    el.hidden = false;
  } else el.hidden = true;
}

function renderFooter() {
  const { connected, total } = state.relayStatus;
  $("hub-trigger-dot").className = `hub-dot ${connected > 0 ? "live" : ""}`;
  $("hub-trigger-label").textContent = state.mode === "admin" ? `Admin · ${connected}/${total}` : `Live ${connected}/${total}`;
  const theme = THEMES.find((t) => t.id === state.prefs.theme) || THEMES[0];
  $("hub-trigger-sub").textContent = theme.name.split(" ")[0];
}

function renderInspector() {
  const drawer = $("inspector-drawer");
  drawer.hidden = !state.inspectorOpen;
  if (!state.inspectorOpen) return;

  const content = $("inspector-content");
  const { peerPk, threadId } = parseThreadKey(state.activeThreadKey);

  if (state.mode === "admin" && peerPk) {
    const prof = state.profiles.get(peerPk);
    const meta = prof?.meta || {};
    const name = peerDisplayName(peerPk);
    const av = getAvatarForPubkey(peerPk);
    const online = isPeerOnline(peerPk);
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
      ${prof?.bio ? `<div class="info-card"><div style="font-size:12px;color:var(--text-secondary)">${escapeHtml(prof.bio)}</div></div>` : ""}
      <div class="info-card">
        <div class="info-kv"><span class="k">IP Address</span><span class="v mono">${escapeHtml(meta.ip || "Unknown")}</span></div>
        <div class="info-kv"><span class="k">Country</span><span class="v">${escapeHtml(meta.country ? `${meta.country}${meta.countryCode ? ` (${meta.countryCode})` : ""}` : "Unknown")}</span></div>
        <div class="info-kv"><span class="k">City / Region</span><span class="v">${escapeHtml([meta.city, meta.region].filter(Boolean).join(", ") || "—")}</span></div>
        <div class="info-kv"><span class="k">ISP / Org</span><span class="v">${escapeHtml(meta.isp || "—")}</span></div>
        <div class="info-kv"><span class="k">Device</span><span class="v">${escapeHtml(meta.device || "—")}</span></div>
        <div class="info-kv"><span class="k">Screen</span><span class="v mono">${escapeHtml(meta.screen || "—")}</span></div>
        <div class="info-kv"><span class="k">Timezone</span><span class="v">${escapeHtml(meta.tz || "—")}</span></div>
        <div class="info-kv"><span class="k">Messages</span><span class="v">${msgs.length}</span></div>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px">
        <div class="input-row">
          <button class="btn btn-primary" style="flex:1" id="insp-vcall" type="button">${ICONS.phone(14)}<span>Voice</span></button>
          <button class="btn btn-secondary" style="flex:1" id="insp-vidcall" type="button">${ICONS.video(14)}<span>Video</span></button>
        </div>
        <button class="btn btn-secondary" id="insp-friend" type="button">${isFriend(peerPk) ? ICONS.userCheck(14) : ICONS.userPlus(14)}<span>${isFriend(peerPk) ? "Friends" : "Add Friend"}</span></button>
        ${meta.ip ? `<button class="btn btn-secondary" id="insp-copy-ip" type="button">${ICONS.copy(14)}<span>Copy IP Address</span></button>` : ""}
        <button class="btn btn-secondary" id="insp-rename" type="button">${ICONS.edit(14)}<span>Rename Thread</span></button>
        <button class="btn btn-danger" id="insp-hide" type="button">${ICONS.trash(14)}<span>Hide Locally</span></button>
      </div>`;

    $("insp-vcall")?.addEventListener("click", () => startCallWith(peerPk, false));
    $("insp-vidcall")?.addEventListener("click", () => startCallWith(peerPk, true));
    $("insp-friend")?.addEventListener("click", () => toggleFriend(peerPk));
    $("insp-copy-ip")?.addEventListener("click", () => copyText(meta.ip, "IP copied"));
    $("insp-rename")?.addEventListener("click", () => openRenameModal(state.activeThreadKey));
    $("insp-hide")?.addEventListener("click", () => hideThread(state.activeThreadKey));
  } else if (peerPk) {
    // Public peer details — NEVER displays IP or private admin info!
    const av = getAvatarForPubkey(peerPk);
    const name = peerDisplayName(peerPk);
    const bio = peerBio(peerPk);
    const online = isPeerOnline(peerPk);
    $("inspector-title").textContent = "Chat Details";

    content.innerHTML = `
      <div class="profile-preview-row">
        ${renderAvatarHtml(av, "md")}
        <div style="min-width:0">
          <div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(name)}</div>
          <div style="font-size:12px;color:${online ? "var(--green)" : "var(--text-muted)"}">${online ? "Online now" : "Offline"}</div>
        </div>
      </div>
      <div class="info-card">
        <div style="font-size:11.5px;color:var(--text-muted)">About Me</div>
        <div style="font-size:13px;color:var(--text-body)">${escapeHtml(bio || "No bio set yet.")}</div>
      </div>
      <div class="info-card">
        <div class="info-kv"><span class="k">Security</span><span class="v" style="color:var(--green)">AES-256-GCM E2EE</span></div>
        <div class="info-kv"><span class="k">Calls</span><span class="v">P2P DTLS-SRTP</span></div>
        <div class="info-kv"><span class="k">Public Key</span><span class="v mono">${escapeHtml(peerPk.slice(0, 14))}…</span></div>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px">
        <div class="input-row">
          <button class="btn btn-primary" style="flex:1" id="insp-vcall" type="button">${ICONS.phone(14)}<span>Voice</span></button>
          <button class="btn btn-secondary" style="flex:1" id="insp-vidcall" type="button">${ICONS.video(14)}<span>Video</span></button>
        </div>
        <button class="btn btn-secondary" id="insp-friend" type="button">${isFriend(peerPk) ? ICONS.userCheck(14) : ICONS.userPlus(14)}<span>${isFriend(peerPk) ? "Remove Friend" : "Add Friend"}</span></button>
        <button class="btn btn-secondary" id="insp-copy-chat" type="button">${ICONS.copy(14)}<span>Copy Transcript</span></button>
      </div>`;

    $("insp-vcall")?.addEventListener("click", () => startCallWith(peerPk, false));
    $("insp-vidcall")?.addEventListener("click", () => startCallWith(peerPk, true));
    $("insp-friend")?.addEventListener("click", () => toggleFriend(peerPk));
    $("insp-copy-chat")?.addEventListener("click", () => exportThreadText(state.activeThreadKey));
  }
}

// ===================== Command Hub (Bigger, Autofill-Proof!) =====================

function openHub(initialTab = "quick") {
  state.hubOpen = true;
  state.hubTab = initialTab;
  state.hubIndex = 0;
  $("hub-overlay").hidden = false;
  const inp = $("hub-search-input");
  inp.value = "";
  $("hub-search-clear").hidden = true;
  updateHubRightPane();
  renderHubItems();
  setTimeout(() => {
    inp.removeAttribute("readonly");
    inp.focus();
  }, 25);
}

function closeHub() {
  state.hubOpen = false;
  $("hub-overlay").hidden = true;
  $("hub-search-input").setAttribute("readonly", "");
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
  document.querySelectorAll("#hub-density-seg .hub-seg-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.density === state.prefs.density);
  });
  $("hub-toggle-stealth").classList.toggle("active", !!state.prefs.stealthTitle);
  $("hub-toggle-invisible").classList.toggle("active", !!state.prefs.invisible);
  $("hub-toggle-enter").classList.toggle("active", !!state.prefs.enterToSend);
  $("hub-toggle-discord").classList.toggle("active", !!state.prefs.notifyDiscord);
  $("hub-footer-text").textContent = state.mode === "admin" ? "Admin Active" : "E2EE Active";
}

function buildHubItems() {
  const q = $("hub-search-input").value.trim().toLowerCase();
  let items = [];

  if (state.hubTab === "quick") {
    items = [
      { iconHtml: ICONS.user(15), title: "Edit Username, Bio & Avatar", meta: activeIdentity().name, kbd: "Ctrl+P", star: true, run: () => { closeHub(); openProfileModal(); } },
      { iconHtml: ICONS.shieldCheck(15), title: "Saved Account & Sync", meta: state.guest.accountType === "account" ? "Synced" : "Anonymous", star: true, run: () => { closeHub(); openAccountModal(); } },
      { iconHtml: ICONS.palette(15), title: "Switch Theme", meta: (THEMES.find((t) => t.id === state.prefs.theme) || THEMES[0]).name, kbd: "Ctrl+T", run: () => { state.hubTab = "themes"; state.hubIndex = 0; updateHubRightPane(); renderHubItems(); } },
      { iconHtml: ICONS.users(15), title: "Online People Directory", meta: `${state.onlineLobby.size} active`, run: () => { state.hubTab = "online"; state.hubIndex = 0; updateHubRightPane(); renderHubItems(); } },
      { iconHtml: ICONS.bookmark(15), title: "Saved Messages", meta: `${(state.guest.savedMessages || []).length} saved`, run: () => { closeHub(); openSavedModal(); } },
      { iconHtml: state.mode === "admin" ? ICONS.lock(15) : ICONS.key(15), title: state.mode === "admin" ? "Lock Admin Mode" : "Unlock Admin Inbox", meta: state.mode === "admin" ? "Active" : "Passphrase", kbd: "Ctrl+Shift+A", run: () => { closeHub(); state.mode === "admin" ? lockAdminMode() : openAdminModal(); } },
      { iconHtml: ICONS.plus(15), title: "New Chat with 5ivesaw", meta: "Fresh thread", kbd: "Ctrl+N", run: () => { closeHub(); createNewAdminThread(); } },
      { iconHtml: ICONS.image(15), title: "Shared Media Gallery", meta: "Photos, GIFs, videos", run: () => { closeHub(); openMediaModal(); } },
      { iconHtml: ICONS.logout(15), title: "Wipe Browser Session", meta: "Cafe safe clear", run: () => { closeHub(); confirmWipeGuest(); } }
    ];
  } else if (state.hubTab === "chats") {
    const keys = getVisibleThreadKeys().sort((a, b) => {
      const am = getThreadMessages(a), bm = getThreadMessages(b);
      return (bm[bm.length - 1]?.ts || 0) - (am[am.length - 1]?.ts || 0);
    });
    items = keys.map((key, idx) => {
      const { peerPk } = parseThreadKey(key);
      const unread = countThreadUnread(key);
      return {
        iconHtml: ICONS.chat(15),
        title: state.mode === "admin" ? `${peerDisplayName(peerPk)} — ${getThreadTitle(key)}` : getThreadTitle(key),
        meta: unread > 0 ? `${unread} unread` : (isPeerOnline(peerPk) ? "Online" : formatRelTime(state.knownThreads.get(key)?.updatedAt)),
        star: !!state.threadMeta.pinned[key],
        kbd: idx < 9 ? `Ctrl+${idx + 1}` : "",
        run: () => { closeHub(); selectThread(key); }
      };
    });
  } else if (state.hubTab === "online") {
    const now = Date.now();
    const list = Array.from(state.onlineLobby.values()).filter((u) => now - u.lastSeen < 55000 && u.pk !== activeIdentity().pk);
    items = list.map((u) => ({
      iconHtml: `<span class="hub-swatch-dot" style="width:9px;height:9px;border:none;background:var(--green)"></span>`,
      title: u.name,
      meta: u.bio || "Online now",
      star: isFriend(u.pk),
      run: () => { closeHub(); openUserProfileModal(u.pk); }
    }));
  } else if (state.hubTab === "themes") {
    items = THEMES.map((t, idx) => ({
      iconHtml: `<span class="hub-swatch-dot" style="background:${t.swatch}"></span>`,
      title: t.name,
      meta: t.sub,
      star: t.id === state.prefs.theme,
      kbd: `${idx + 1}`,
      run: () => { setTheme(t.id); toast(`Theme: ${t.name}`); }
    }));
  } else if (state.hubTab === "relays") {
    items = state.relayStatus.relays.map((r) => {
      const c = r.state === "connected" ? "var(--green)" : (r.state === "connecting" ? "var(--amber)" : "var(--danger)");
      return {
        iconHtml: `<span class="hub-swatch-dot" style="width:9px;height:9px;border:none;background:${c}"></span>`,
        title: r.host,
        meta: r.state === "connected" ? `${r.latencyMs ?? "—"}ms` : r.state,
        star: r.state === "connected",
        run: () => { pool.reconnectNow(); toast(`Reconnecting ${r.host}…`); }
      };
    });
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
    list.innerHTML = `<div class="thread-empty-hint" style="padding:26px;text-align:center">No results</div>`;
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
function closeModal() { $("modal-overlay").hidden = true; }

function openUserProfileModal(pk) {
  const av = getAvatarForPubkey(pk);
  const name = peerDisplayName(pk);
  const bio = peerBio(pk);
  const online = isPeerOnline(pk);
  const fr = isFriend(pk);

  const html = `
    <div class="profile-preview-row">
      ${renderAvatarHtml(av, "lg")}
      <div style="min-width:0;flex:1">
        <div style="font-weight:600;font-size:16px">${escapeHtml(name)}</div>
        <div style="font-size:12px;color:${online ? "var(--green)" : "var(--text-muted)"}">${online ? "Online now" : "Offline"}</div>
      </div>
    </div>
    <div class="info-card">
      <div style="font-size:11.5px;color:var(--text-muted)">About Me</div>
      <div style="font-size:13.5px;color:var(--text-body)">${escapeHtml(bio || "Just hanging out on Msg.")}</div>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
      <button id="up-msg" class="btn btn-primary" type="button">${ICONS.chat(14)}<span>Message</span></button>
      <button id="up-friend" class="btn btn-secondary" type="button">${fr ? ICONS.userCheck(14) : ICONS.userPlus(14)}<span>${fr ? "Friends" : "Add Friend"}</span></button>
      <button id="up-vcall" class="btn btn-secondary" type="button">${ICONS.phone(14)}<span>Voice Call</span></button>
      <button id="up-vidcall" class="btn btn-secondary" type="button">${ICONS.video(14)}<span>Video Call</span></button>
    </div>`;

  openModal("Profile", html, (body) => {
    body.querySelector("#up-msg").addEventListener("click", () => { closeModal(); openDmWithPeer(pk); });
    body.querySelector("#up-friend").addEventListener("click", () => { toggleFriend(pk); closeModal(); });
    body.querySelector("#up-vcall").addEventListener("click", () => { closeModal(); startCallWith(pk, false); });
    body.querySelector("#up-vidcall").addEventListener("click", () => { closeModal(); startCallWith(pk, true); });
  });
}

function openAccountModal() {
  const isAcct = state.guest.accountType === "account";
  const html = `
    <div style="font-size:13px;color:var(--text-secondary);line-height:1.55">
      Zero servers or emails needed. Pick any <strong>Username + Secret Passphrase</strong> to derive a persistent encrypted account — log in from any device to restore your friends, bio, saved chats &amp; DMs.
    </div>
    ${isAcct ? `<div class="info-card">
      <div class="info-kv"><span class="k">Signed in as</span><span class="v">${escapeHtml(state.guest.accountUsername || state.guest.name)}</span></div>
      <div class="info-kv"><span class="k">Account Key</span><span class="v mono">${escapeHtml(state.guest.pk.slice(0, 16))}…</span></div>
    </div>` : ""}
    <form id="acct-form" autocomplete="off" style="display:flex;flex-direction:column;gap:12px">
      <div>
        <label class="field-label">Account Handle</label>
        <input id="acct-user" class="text-input" type="text" autocomplete="off" placeholder="e.g. alex99" value="${escapeHtml(state.guest.accountUsername || state.guest.name || "")}" />
      </div>
      <div>
        <label class="field-label">Secret Passphrase (min 6 chars)</label>
        <input id="acct-pass" class="text-input" type="password" autocomplete="new-password" placeholder="Keep this private — never leaves your device" />
      </div>
      <div id="acct-err" style="font-size:12px;color:var(--danger)" hidden></div>
      <div class="modal-actions">
        <button id="acct-cancel" class="btn btn-secondary" type="button">Cancel</button>
        <button id="acct-go" class="btn btn-primary" type="submit">${isAcct ? "Switch Account" : "Sign In / Create"}</button>
      </div>
    </form>`;

  openModal("Saved Account & Sync", html, (body) => {
    body.querySelector("#acct-cancel").addEventListener("click", closeModal);
    body.querySelector("#acct-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const u = body.querySelector("#acct-user").value.trim();
      const p = body.querySelector("#acct-pass").value;
      const err = body.querySelector("#acct-err");
      if (u.length < 2 || p.length < 6) {
        err.textContent = "Enter a handle (2+ chars) and passphrase (6+ chars).";
        err.hidden = false;
        return;
      }
      const btn = body.querySelector("#acct-go");
      btn.disabled = true;
      btn.textContent = "Deriving key…";
      const kp = await accountKeypairFromCredentials(u, p);
      state.guest.sk = kp.sk;
      state.guest.pk = kp.pk;
      state.guest.accountType = "account";
      state.guest.accountUsername = u;
      if (!state.guest.name) state.guest.name = u;
      state.guest.customized = true;
      const tid = "main";
      state.guest.threads = [{ id: tid, title: `Direct with ${APP_CONFIG.defaultAdminName}`, createdAt: Date.now() }];
      state.guest.activeThreadId = tid;
      saveGuestSession(state.guest);
      state.messagesByThread.clear();
      state.knownThreads.clear();
      state.activeThreadKey = ensureKnownThread(APP_CONFIG.adminPubkey, tid, null, Date.now());
      setupSubscriptions();
      syncAccountVault();
      broadcastLobbyPresence();
      renderAll();
      closeModal();
      toast(`Signed into encrypted account "${u}"`);
    });
  });
}

function openSavedModal() {
  const list = state.guest.savedMessages || [];
  const html = list.length
    ? `<div style="display:flex;flex-direction:column;gap:8px">${list.map((m) => `
        <div class="saved-msg-item">
          <div class="saved-msg-head"><span>${escapeHtml(m.author)}</span><span>${new Date(m.ts).toLocaleString()}</span></div>
          <div class="saved-msg-body">${escapeHtml(m.text)}</div>
          <div style="display:flex;gap:8px;margin-top:4px">
            <button class="btn btn-secondary sm" data-saved-copy="${escapeHtml(m.text)}" type="button">Copy</button>
            <button class="btn btn-danger sm" data-saved-del="${escapeHtml(m.id)}" type="button">Remove</button>
          </div>
        </div>`).join("")}</div>`
    : `<div style="text-align:center;color:var(--text-muted);padding:24px 8px">No saved messages yet. Hover or right-click any message and click Save to bookmark it here.</div>`;

  openModal("Saved Messages", html, (body) => {
    body.querySelectorAll("[data-saved-copy]").forEach((b) => b.addEventListener("click", () => copyText(b.dataset.savedCopy, "Copied")));
    body.querySelectorAll("[data-saved-del]").forEach((b) => b.addEventListener("click", () => {
      state.guest.savedMessages = (state.guest.savedMessages || []).filter((x) => x.id !== b.dataset.savedDel);
      saveGuestSession(state.guest);
      syncAccountVault();
      renderOnlineAndFriends();
      openSavedModal();
    }));
  });
}

function openThemesModal() {
  const html = `
    <div style="font-size:13px;color:var(--text-secondary)">Choose your theme. Obsidian Mist is default; switch anytime.</div>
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
    <div class="modal-actions"><button id="thm-done" class="btn btn-primary" type="button">Done</button></div>`;
  openModal("Themes", html, (body) => {
    body.querySelectorAll("[data-pick-theme]").forEach((btn) => btn.addEventListener("click", () => {
      setTheme(btn.dataset.pickTheme);
      body.querySelectorAll("[data-pick-theme]").forEach((b) => b.classList.toggle("active", b === btn));
    }));
    body.querySelector("#thm-done").addEventListener("click", closeModal);
  });
}

function openProfileModal() {
  const isAdmin = state.mode === "admin";
  const src = isAdmin
    ? {
        name: state.prefs.adminName || APP_CONFIG.defaultAdminName,
        bio: state.prefs.adminBio || "",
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
        <div id="prof-preview-bio" style="font-size:12px;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis"></div>
      </div>
    </div>
    <div>
      <label class="field-label">Username</label>
      <div class="input-row">
        <input id="prof-name" class="text-input" type="text" autocomplete="off" maxlength="36" placeholder="Any display name" value="${escapeHtml(draft.name || "")}" />
        ${!isAdmin ? `<button id="prof-roll" class="btn btn-secondary" type="button" title="Random alias">${ICONS.shuffle(15)}</button>` : ""}
      </div>
    </div>
    <div>
      <label class="field-label">About Me (visible to online users)</label>
      <input id="prof-bio" class="text-input" type="text" autocomplete="off" maxlength="100" placeholder="Short status or bio…" value="${escapeHtml(draft.bio || "")}" />
    </div>
    <div>
      <label class="field-label">Profile Picture</label>
      <div class="tab-strip">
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
      body.querySelector("#prof-preview-av").innerHTML = renderAvatarHtml(getEffectiveAvatar(draft), "lg");
      body.querySelector("#prof-preview-name").textContent = draft.name || draft.defaultAlias || "Anonymous";
      body.querySelector("#prof-preview-bio").textContent = draft.bio || "Public bio shown to online users";
    };
    const renderTab = () => {
      body.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.ptab === draft.avatarType));
      const panel = body.querySelector("#prof-tab-panel");
      if (draft.avatarType === "monogram") {
        panel.innerHTML = `<div class="swatch-grid">${AVATAR_COLORS.map((c) => `<button class="swatch ${draft.avatarColor === c ? "active" : ""}" data-color="${c}" style="background:${c}" type="button"></button>`).join("")}</div>`;
        panel.querySelectorAll(".swatch").forEach((b) => b.addEventListener("click", () => { draft.avatarColor = b.dataset.color; renderTab(); updatePreview(); }));
      } else if (draft.avatarType === "emoji") {
        panel.innerHTML = `<div class="emoji-grid">${AVATAR_EMOJIS.map((e) => `<button class="emoji-btn ${draft.avatarEmoji === e ? "active" : ""}" data-emo="${e}" type="button">${e}</button>`).join("")}</div>`;
        panel.querySelectorAll(".emoji-btn").forEach((b) => b.addEventListener("click", () => { draft.avatarEmoji = b.dataset.emo; renderTab(); updatePreview(); }));
      } else if (draft.avatarType === "upload") {
        panel.innerHTML = `<label class="upload-zone" for="prof-file-up">${ICONS.image(20)}<div>Click to choose image (auto-cropped)</div><input id="prof-file-up" type="file" accept="image/*" hidden /></label>`;
        panel.querySelector("#prof-file-up").addEventListener("change", async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          draft.avatarData = await compressImageFile(f, { maxDim: 128, maxBytes: 12000, square: true });
          updatePreview();
        });
      } else {
        panel.innerHTML = `<input id="prof-url" class="text-input" type="url" placeholder="https://example.com/avatar.png" value="${escapeHtml(draft.avatarUrl || "")}" />`;
        panel.querySelector("#prof-url").addEventListener("input", (e) => { draft.avatarUrl = e.target.value.trim(); updatePreview(); });
      }
    };

    body.querySelector("#prof-name").addEventListener("input", (e) => { draft.name = e.target.value.trim(); updatePreview(); });
    body.querySelector("#prof-bio").addEventListener("input", (e) => { draft.bio = e.target.value.trim(); updatePreview(); });
    body.querySelector("#prof-roll")?.addEventListener("click", () => { const a = randomGuestAlias(); draft.name = a; body.querySelector("#prof-name").value = a; updatePreview(); });
    body.querySelectorAll(".tab-btn").forEach((b) => b.addEventListener("click", () => { draft.avatarType = b.dataset.ptab; renderTab(); updatePreview(); }));
    body.querySelector("#prof-cancel").addEventListener("click", closeModal);
    body.querySelector("#prof-save").addEventListener("click", () => {
      if (isAdmin) {
        Object.assign(state.prefs, {
          adminName: draft.name || APP_CONFIG.defaultAdminName,
          adminBio: draft.bio || "",
          adminAvatarType: draft.avatarType,
          adminAvatarColor: draft.avatarColor,
          adminAvatarEmoji: draft.avatarEmoji,
          adminAvatarUrl: draft.avatarUrl,
          adminAvatarData: draft.avatarData
        });
        savePrefs(state.prefs);
      } else {
        Object.assign(state.guest, {
          name: draft.name, bio: draft.bio || "",
          avatarType: draft.avatarType, avatarColor: draft.avatarColor,
          avatarEmoji: draft.avatarEmoji, avatarUrl: draft.avatarUrl,
          avatarData: draft.avatarData, customized: true
        });
        saveGuestSession(state.guest);
      }
      state.syncedProfilesTo.clear();
      if (state.activeThreadKey) publishProfileTo(parseThreadKey(state.activeThreadKey).peerPk).catch(() => {});
      broadcastLobbyPresence();
      syncAccountVault();
      renderAll();
      closeModal();
      toast("Profile saved");
    });

    renderTab();
    updatePreview();
  });
}

function openAdminModal() {
  const html = `
    <div style="font-size:13px;color:var(--text-secondary)">Decrypt your Admin key locally to view all visitor chats, IP verification info, and reply live.</div>
    <form id="admin-form" autocomplete="off" style="display:flex;flex-direction:column;gap:12px">
      <div>
        <label class="field-label">Admin Passphrase</label>
        <input id="admin-pass" class="text-input" type="password" autocomplete="new-password" placeholder="Enter passphrase…" />
      </div>
      <label class="checkbox-row"><input id="admin-remember" type="checkbox" checked /><span>Remember Admin on this device</span></label>
      <div id="admin-err" style="font-size:12px;color:var(--danger)" hidden></div>
      <div class="modal-actions">
        <button id="admin-cancel" class="btn btn-secondary" type="button">Cancel</button>
        <button id="admin-unlock" class="btn btn-primary" type="submit">Unlock Inbox</button>
      </div>
    </form>`;

  openModal("Unlock Admin Mode", html, (body) => {
    const inp = body.querySelector("#admin-pass");
    const err = body.querySelector("#admin-err");
    const btn = body.querySelector("#admin-unlock");
    body.querySelector("#admin-cancel").addEventListener("click", closeModal);
    body.querySelector("#admin-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const pass = inp.value.trim();
      if (!pass) return;
      btn.disabled = true; btn.textContent = "Decrypting…"; err.hidden = true;
      try {
        const kp = await unlockAdminVault(APP_CONFIG.adminVault, pass);
        if (kp.pk !== APP_CONFIG.adminPubkey) throw new Error("Mismatch");
        state.admin = kp;
        if (body.querySelector("#admin-remember").checked) saveRememberedAdmin(kp);
        enterAdminMode();
        closeModal();
        playTone("unlock", state.prefs.sound);
        toast("Admin unlocked");
      } catch {
        err.textContent = "Incorrect passphrase.";
        err.hidden = false;
        btn.disabled = false; btn.textContent = "Unlock Inbox";
        inp.select();
      }
    });
    setTimeout(() => inp.focus(), 30);
  });
}

function enterAdminMode() {
  state.mode = "admin";
  state.activeThreadKey = null;
  state.replyTarget = null;
  state.editingMsg = null;
  clearPendingFile();
  state.syncedProfilesTo.clear();
  state.messagesByThread.clear();
  state.knownThreads.clear();
  setupSubscriptions();
  applyPendingDeepLink();
  broadcastLobbyPresence();
  renderAll();
}

function lockAdminMode() {
  state.mode = "guest";
  state.admin = null;
  saveRememberedAdmin(null);
  state.replyTarget = null;
  state.editingMsg = null;
  clearPendingFile();
  state.syncedProfilesTo.clear();
  state.messagesByThread.clear();
  state.knownThreads.clear();
  hydrateGuestCache();
  const tid = state.guest.activeThreadId || state.guest.threads[0].id;
  state.activeThreadKey = ensureKnownThread(APP_CONFIG.adminPubkey, tid, null, Date.now());
  if (location.hash.startsWith("#admin")) history.replaceState(null, "", location.pathname);
  setupSubscriptions();
  renderAll();
  toast("Admin locked");
}

function openMediaModal() {
  const msgs = state.activeThreadKey ? getThreadMessages(state.activeThreadKey) : [];
  const items = msgs.filter((m) => m.media && (m.media.kind === "image" || m.media.kind === "gif" || m.media.kind === "video"));
  const html = items.length
    ? `<div class="media-grid">${items.map((m) => {
        const u = getCachedMediaUrl(m.media);
        if (!u) return `<div class="media-thumb" style="display:grid;place-items:center;font-size:11px;color:var(--text-muted)">Encrypted</div>`;
        return m.media.kind === "video"
          ? `<div class="media-thumb"><video src="${escapeHtml(u)}" muted data-lightbox-src="${escapeHtml(u)}" data-lightbox-type="video"></video></div>`
          : `<div class="media-thumb"><img src="${escapeHtml(u)}" data-lightbox-src="${escapeHtml(u)}" data-lightbox-type="image" alt="" /></div>`;
      }).join("")}</div>`
    : `<div style="text-align:center;color:var(--text-muted);padding:24px 8px">No images, GIFs, or videos in this chat yet. Paste (Ctrl+V) or drag &amp; drop any media!</div>`;

  openModal("Shared Media", html, (body) => {
    body.querySelectorAll("[data-lightbox-src]").forEach((el) => {
      el.addEventListener("click", () => openLightbox(el.dataset.lightboxSrc, el.dataset.lightboxType));
    });
  });
}

function openRenameModal(key) {
  const html = `
    <div><label class="field-label">Conversation Title</label><input id="ren-input" class="text-input" type="text" maxlength="60" value="${escapeHtml(getThreadTitle(key))}" /></div>
    <div class="modal-actions"><button id="ren-cancel" class="btn btn-secondary" type="button">Cancel</button><button id="ren-save" class="btn btn-primary" type="button">Save</button></div>`;
  openModal("Rename Conversation", html, (body) => {
    const inp = body.querySelector("#ren-input");
    const save = () => {
      const v = inp.value.trim();
      if (!v) return;
      state.threadMeta.titles[key] = v;
      saveThreadMeta(state.threadMeta);
      syncAccountVault();
      renderSidebar(); renderTopbar(); closeModal();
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
      Clears your local keys, username, bio, avatar, and cache from this browser immediately and starts a fresh blank anonymous identity.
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
      state.syncedProfilesTo.clear();
      const t = state.guest.threads[0];
      state.activeThreadKey = ensureKnownThread(APP_CONFIG.adminPubkey, t.id, t.title, t.createdAt);
      setupSubscriptions();
      renderAll();
      closeModal();
      toast("Session wiped cleanly");
    });
  });
}

// ===================== Custom Right-Click Context Menu Everywhere! =====================

function showContextMenu(x, y, html, onBind) {
  const pop = $("popover-menu");
  pop.innerHTML = html;
  pop.hidden = false;
  const pw = pop.offsetWidth || 204;
  const ph = pop.offsetHeight || 180;
  pop.style.left = `${Math.min(window.innerWidth - pw - 10, Math.max(10, x))}px`;
  pop.style.top = `${Math.min(window.innerHeight - ph - 10, Math.max(10, y))}px`;
  if (onBind) onBind(pop);
}

function hidePopover() { $("popover-menu").hidden = true; }

function handleCustomContextMenu(e) {
  e.preventDefault();
  const x = e.clientX, y = e.clientY;

  // 1. Right-click inside an input/textarea -> Custom Cut/Copy/Paste/Select All
  const editable = e.target.closest("input, textarea");
  if (editable) {
    const sel = editable.value.slice(editable.selectionStart || 0, editable.selectionEnd || 0);
    const html = `
      ${sel ? `<button class="pop-item" data-c="cut" type="button">${ICONS.copy(14)}<span>Cut</span><span class="pop-kbd">Ctrl+X</span></button>` : ""}
      ${sel ? `<button class="pop-item" data-c="copy" type="button">${ICONS.copy(14)}<span>Copy</span><span class="pop-kbd">Ctrl+C</span></button>` : ""}
      <button class="pop-item" data-c="paste" type="button">${ICONS.clipboard(14)}<span>Paste</span><span class="pop-kbd">Ctrl+V</span></button>
      <div class="pop-sep"></div>
      <button class="pop-item" data-c="selall" type="button">${ICONS.edit(14)}<span>Select All</span><span class="pop-kbd">Ctrl+A</span></button>`;
    showContextMenu(x, y, html, (pop) => {
      pop.querySelector('[data-c="cut"]')?.addEventListener("click", () => {
        hidePopover(); copyText(sel, "Cut");
        const s = editable.selectionStart, end = editable.selectionEnd;
        editable.value = editable.value.slice(0, s) + editable.value.slice(end);
        editable.dispatchEvent(new Event("input"));
      });
      pop.querySelector('[data-c="copy"]')?.addEventListener("click", () => { hidePopover(); copyText(sel, "Copied"); });
      pop.querySelector('[data-c="paste"]')?.addEventListener("click", async () => {
        hidePopover();
        try {
          const txt = await navigator.clipboard.readText();
          const s = editable.selectionStart ?? editable.value.length;
          const end = editable.selectionEnd ?? editable.value.length;
          editable.value = editable.value.slice(0, s) + txt + editable.value.slice(end);
          editable.dispatchEvent(new Event("input"));
          editable.focus();
        } catch { toast("Use Ctrl+V to paste"); }
      });
      pop.querySelector('[data-c="selall"]')?.addEventListener("click", () => { hidePopover(); editable.focus(); editable.select(); });
    });
    return;
  }

  // 2. Right-click an Image or Video
  const mediaEl = e.target.closest(".msg-image, .msg-video");
  if (mediaEl) {
    const src = mediaEl.src || mediaEl.dataset.lightboxSrc;
    const isVid = mediaEl.tagName === "VIDEO";
    const html = `
      <button class="pop-item" data-c="zoom" type="button">${ICONS.maximize(14)}<span>Open Fullscreen</span></button>
      <a class="pop-item" href="${escapeHtml(src)}" download="msg-media" style="text-decoration:none">${ICONS.download(14)}<span>Save Media</span></a>`;
    showContextMenu(x, y, html, (pop) => {
      pop.querySelector('[data-c="zoom"]').addEventListener("click", () => { hidePopover(); openLightbox(src, isVid ? "video" : "image"); });
    });
    return;
  }

  // 3. Right-click a Message Bubble
  const msgEl = e.target.closest("[data-msg-id]");
  if (msgEl && state.activeThreadKey) {
    const msgId = msgEl.dataset.msgId;
    const m = state.messagesByThread.get(state.activeThreadKey)?.get(msgId);
    if (m) {
      const isOut = m.fromPk === activeIdentity().pk;
      const html = `
        <div class="pop-emoji-bar">${QUICK_REACTIONS.map((em) => `<button type="button" data-pick-em="${em}">${em}</button>`).join("")}</div>
        <div class="pop-sep"></div>
        <button class="pop-item" data-c="reply" type="button">${ICONS.reply(14)}<span>Reply</span></button>
        ${isOut && m.text ? `<button class="pop-item" data-c="edit" type="button">${ICONS.edit(14)}<span>Edit Message</span></button>` : ""}
        <button class="pop-item" data-c="pin" type="button">${ICONS.pin(14)}<span>Pin in Chat</span></button>
        <button class="pop-item" data-c="save" type="button">${ICONS.bookmark(14)}<span>Save Bookmark</span></button>
        ${m.text ? `<button class="pop-item" data-c="copy" type="button">${ICONS.copy(14)}<span>Copy Text</span></button>` : ""}
        ${isOut ? `<div class="pop-sep"></div><button class="pop-item danger" data-c="unsend" type="button">${ICONS.trash(14)}<span>Unsend</span></button>` : ""}`;
      showContextMenu(x, y, html, (pop) => {
        pop.querySelectorAll("[data-pick-em]").forEach((b) => b.addEventListener("click", () => { hidePopover(); sendReaction(msgId, b.dataset.pickEm); }));
        pop.querySelector('[data-c="reply"]').addEventListener("click", () => {
          hidePopover();
          state.replyTarget = { id: m.id, author: m.senderName, snippet: (m.text || "Media").slice(0, 120) };
          renderStaging(); $("composer-input").focus();
        });
        pop.querySelector('[data-c="edit"]')?.addEventListener("click", () => { hidePopover(); startEditMessage(m); });
        pop.querySelector('[data-c="pin"]').addEventListener("click", () => { hidePopover(); pinMessageInThread(state.activeThreadKey, m); });
        pop.querySelector('[data-c="save"]').addEventListener("click", () => { hidePopover(); toggleSaveMessage(m); });
        pop.querySelector('[data-c="copy"]')?.addEventListener("click", () => { hidePopover(); copyText(m.text, "Message copied"); });
        pop.querySelector('[data-c="unsend"]')?.addEventListener("click", () => { hidePopover(); unsendMessage(msgId); });
      });
      return;
    }
  }

  // 4. Right-click a Sidebar Thread
  const threadEl = e.target.closest("[data-thread-key]");
  if (threadEl) {
    const key = threadEl.dataset.threadKey;
    const { peerPk } = parseThreadKey(key);
    const isPinned = !!state.threadMeta.pinned[key];
    const isMuted = !!state.threadMeta.muted[key];
    const html = `
      <button class="pop-item" data-c="vcall" type="button">${ICONS.phone(14)}<span>Voice Call</span></button>
      <button class="pop-item" data-c="vidcall" type="button">${ICONS.video(14)}<span>Video Call</span></button>
      <div class="pop-sep"></div>
      <button class="pop-item" data-c="pin" type="button">${ICONS.pin(14)}<span>${isPinned ? "Unpin Chat" : "Pin Chat"}</span></button>
      <button class="pop-item" data-c="rename" type="button">${ICONS.edit(14)}<span>Rename</span></button>
      <button class="pop-item" data-c="mute" type="button">${ICONS.bellOff(14)}<span>${isMuted ? "Unmute" : "Mute Alerts"}</span></button>
      <button class="pop-item" data-c="copy" type="button">${ICONS.copy(14)}<span>Copy Transcript</span></button>
      <div class="pop-sep"></div>
      <button class="pop-item danger" data-c="hide" type="button">${ICONS.trash(14)}<span>Hide Chat</span></button>`;
    showContextMenu(x, y, html, (pop) => {
      pop.querySelector('[data-c="vcall"]').addEventListener("click", () => { hidePopover(); startCallWith(peerPk, false); });
      pop.querySelector('[data-c="vidcall"]').addEventListener("click", () => { hidePopover(); startCallWith(peerPk, true); });
      pop.querySelector('[data-c="pin"]').addEventListener("click", () => { hidePopover(); togglePinThread(key); });
      pop.querySelector('[data-c="rename"]').addEventListener("click", () => { hidePopover(); openRenameModal(key); });
      pop.querySelector('[data-c="mute"]').addEventListener("click", () => {
        hidePopover();
        if (state.threadMeta.muted[key]) delete state.threadMeta.muted[key];
        else state.threadMeta.muted[key] = true;
        saveThreadMeta(state.threadMeta);
        toast(state.threadMeta.muted[key] ? "Muted" : "Unmuted");
      });
      pop.querySelector('[data-c="copy"]').addEventListener("click", () => { hidePopover(); exportThreadText(key); });
      pop.querySelector('[data-c="hide"]').addEventListener("click", () => { hidePopover(); hideThread(key); });
    });
    return;
  }

  // 5. Right-click an Online User or Friend
  const userEl = e.target.closest("[data-user-pk]");
  if (userEl) {
    const pk = userEl.dataset.userPk;
    const html = `
      <button class="pop-item" data-c="dm" type="button">${ICONS.chat(14)}<span>Send Message</span></button>
      <button class="pop-item" data-c="vcall" type="button">${ICONS.phone(14)}<span>Voice Call</span></button>
      <button class="pop-item" data-c="vidcall" type="button">${ICONS.video(14)}<span>Video Call</span></button>
      <div class="pop-sep"></div>
      <button class="pop-item" data-c="friend" type="button">${isFriend(pk) ? ICONS.userCheck(14) : ICONS.userPlus(14)}<span>${isFriend(pk) ? "Remove Friend" : "Add Friend"}</span></button>
      <button class="pop-item" data-c="prof" type="button">${ICONS.user(14)}<span>View Profile</span></button>`;
    showContextMenu(x, y, html, (pop) => {
      pop.querySelector('[data-c="dm"]').addEventListener("click", () => { hidePopover(); openDmWithPeer(pk); });
      pop.querySelector('[data-c="vcall"]').addEventListener("click", () => { hidePopover(); startCallWith(pk, false); });
      pop.querySelector('[data-c="vidcall"]').addEventListener("click", () => { hidePopover(); startCallWith(pk, true); });
      pop.querySelector('[data-c="friend"]').addEventListener("click", () => { hidePopover(); toggleFriend(pk); });
      pop.querySelector('[data-c="prof"]').addEventListener("click", () => { hidePopover(); openUserProfileModal(pk); });
    });
    return;
  }

  // 6. Right-click anywhere else on workspace
  const selText = window.getSelection?.()?.toString?.() || "";
  const html = `
    ${selText ? `<button class="pop-item" data-c="copysel" type="button">${ICONS.copy(14)}<span>Copy Selection</span></button><div class="pop-sep"></div>` : ""}
    <button class="pop-item" data-c="hub" type="button">${ICONS.search(14)}<span>Command Hub</span><span class="pop-kbd">Ctrl+K</span></button>
    <button class="pop-item" data-c="new" type="button">${ICONS.plus(14)}<span>New Chat</span><span class="pop-kbd">Ctrl+N</span></button>
    <button class="pop-item" data-c="themes" type="button">${ICONS.palette(14)}<span>Switch Theme</span><span class="pop-kbd">Ctrl+T</span></button>
    <button class="pop-item" data-c="find" type="button">${ICONS.search(14)}<span>Find in Chat</span><span class="pop-kbd">Ctrl+F</span></button>
    <div class="pop-sep"></div>
    <button class="pop-item" data-c="relays" type="button">${ICONS.refresh(14)}<span>Reconnect Relays</span></button>`;
  showContextMenu(x, y, html, (pop) => {
    pop.querySelector('[data-c="copysel"]')?.addEventListener("click", () => { hidePopover(); copyText(selText, "Copied"); });
    pop.querySelector('[data-c="hub"]').addEventListener("click", () => { hidePopover(); openHub("quick"); });
    pop.querySelector('[data-c="new"]').addEventListener("click", () => { hidePopover(); createNewAdminThread(); });
    pop.querySelector('[data-c="themes"]').addEventListener("click", () => { hidePopover(); openThemesModal(); });
    pop.querySelector('[data-c="find"]').addEventListener("click", () => { hidePopover(); openInchatSearch(); });
    pop.querySelector('[data-c="relays"]').addEventListener("click", () => { hidePopover(); pool.reconnectNow(); toast("Reconnecting relays…"); });
  });
}

// ===================== Helpers: Calls, Scroll, Search, Files =====================

async function startCallWith(peerPk, video) {
  if (!peerPk) return;
  try {
    await callMgr.startCall(peerPk, peerDisplayName(peerPk), video);
  } catch (err) {
    toast(err.message || "Could not start call");
  }
}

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

function selectThread(key) {
  state.activeThreadKey = key;
  state.replyTarget = null;
  state.editingMsg = null;
  state.unreadWhileScrolled = 0;
  closeInchatSearch();
  if (state.mode === "guest") {
    const { peerPk, threadId } = parseThreadKey(key);
    if (peerPk === APP_CONFIG.adminPubkey) {
      state.guest.activeThreadId = threadId;
      saveGuestSession(state.guest);
    }
  }
  closeMobileSidebar();
  markThreadRead(key, true);
  renderAll();
  scrollToBottom(true);
  $("composer-input").focus();
}

function createNewAdminThread() {
  if (state.mode === "admin") { copyText(APP_CONFIG.siteUrl, "Site link copied"); return; }
  const threadId = "t-" + randomId(8);
  state.guest.threads.unshift({ id: threadId, title: "New conversation", createdAt: Date.now() });
  state.guest.activeThreadId = threadId;
  saveGuestSession(state.guest);
  const key = ensureKnownThread(APP_CONFIG.adminPubkey, threadId, "New conversation", Date.now());
  switchSidebarTab("chats");
  selectThread(key);
}

function togglePinThread(key) {
  if (state.threadMeta.pinned[key]) delete state.threadMeta.pinned[key];
  else state.threadMeta.pinned[key] = true;
  saveThreadMeta(state.threadMeta);
  syncAccountVault();
  renderSidebar();
}

function hideThread(key) {
  state.threadMeta.hidden[key] = true;
  saveThreadMeta(state.threadMeta);
  if (state.activeThreadKey === key) state.activeThreadKey = getVisibleThreadKeys()[0] || null;
  renderAll();
  toast("Conversation hidden");
}

function exportThreadText(key) {
  const msgs = getThreadMessages(key);
  if (!msgs.length) { toast("Nothing to copy yet"); return; }
  copyText(msgs.map((m) => `[${new Date(m.ts).toLocaleString()}] ${m.senderName}: ${m.text || `[${m.media?.kind || "media"}]`}`).join("\n"), "Transcript copied");
}

function openInchatSearch() {
  state.inchatOpen = true;
  $("inchat-search-bar").hidden = false;
  $("inchat-search-input").focus();
  updateInchatMatches();
}

function closeInchatSearch() {
  state.inchatOpen = false;
  state.inchatMatches = [];
  $("inchat-search-bar").hidden = true;
  $("inchat-search-input").value = "";
  renderMessages();
}

function updateInchatMatches() {
  const q = $("inchat-search-input").value.trim().toLowerCase();
  const msgs = state.activeThreadKey ? getThreadMessages(state.activeThreadKey) : [];
  state.inchatMatches = q ? msgs.filter((m) => (m.text || "").toLowerCase().includes(q)).map((m) => m.id) : [];
  state.inchatIdx = Math.max(0, state.inchatMatches.length - 1);
  $("inchat-search-count").textContent = state.inchatMatches.length ? `${state.inchatIdx + 1}/${state.inchatMatches.length}` : "0";
  renderMessages();
  jumpToMessage(state.inchatMatches[state.inchatIdx]);
}

function jumpToMessage(msgId) {
  if (!msgId) return;
  const el = document.querySelector(`[data-msg-id="${CSS.escape(msgId)}"]`);
  if (el) {
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.add("search-hit");
    setTimeout(() => { if (!state.inchatOpen) el.classList.remove("search-hit"); }, 1400);
  }
}

function stageFile(file) {
  if (!file) return;
  if (file.size > APP_CONFIG.maxMediaBytes) {
    toast(`Max file size is ${Math.round(APP_CONFIG.maxMediaBytes / 1048576)} MB`);
    return;
  }
  clearPendingFile();
  const kind = classifyFile(file);
  const previewUrl = (kind === "image" || kind === "gif" || kind === "video") ? URL.createObjectURL(file) : null;
  state.pendingFile = { file, previewUrl, kind, name: file.name || `${kind}.${(file.type.split("/")[1] || "bin")}`, size: file.size };
  renderStaging();
  updateSendButton();
  $("composer-input").focus();
}

function clearPendingFile() {
  if (state.pendingFile?.previewUrl) URL.revokeObjectURL(state.pendingFile.previewUrl);
  state.pendingFile = null;
}

function openLightbox(src, type = "image") {
  const stage = $("lightbox-stage");
  stage.innerHTML = type === "video"
    ? `<video src="${escapeHtml(src)}" controls autoplay playsinline></video>`
    : `<img src="${escapeHtml(src)}" alt="Preview" />`;
  $("lightbox").hidden = false;
}

function closeLightbox() {
  $("lightbox").hidden = true;
  $("lightbox-stage").innerHTML = "";
}

function parseInitialHash() {
  const hash = location.hash || "";
  if (hash.startsWith("#admin")) {
    const parts = hash.replace(/^#admin\/?/, "").split("/").filter(Boolean);
    if (parts.length >= 1) {
      state.pendingDeepLink = { peerPk: decodeURIComponent(parts[0]), threadId: parts[1] ? decodeURIComponent(parts[1]) : null };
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
  const { peerPk, threadId } = state.pendingDeepLink;
  if (peerPk && threadId) {
    const key = ensureKnownThread(peerPk, threadId, null, Date.now());
    state.activeThreadKey = key;
    state.pendingDeepLink = null;
    markThreadRead(key, true);
    return true;
  }
  if (peerPk) {
    const match = Array.from(state.knownThreads.keys()).find((k) => parseThreadKey(k).peerPk === peerPk);
    if (match) {
      state.activeThreadKey = match;
      state.pendingDeepLink = null;
      markThreadRead(match, true);
      return true;
    }
  }
  return false;
}

function openMobileSidebar() { $("app").classList.add("mobile-sidebar-open"); $("sidebar-backdrop").hidden = false; }
function closeMobileSidebar() { $("app").classList.remove("mobile-sidebar-open"); $("sidebar-backdrop").hidden = true; }

function autoResizeComposer() {
  const ta = $("composer-input");
  ta.style.height = "auto";
  ta.style.height = Math.min(160, Math.max(34, ta.scrollHeight)) + "px";
}

function updateSendButton() {
  const hasText = $("composer-input").value.trim().length > 0;
  $("btn-send").disabled = state.uploadingMedia || (!hasText && !state.pendingFile);
}

// ===================== Event Wiring =====================

function wireEvents() {
  // Custom right-click menu everywhere!
  document.addEventListener("contextmenu", handleCustomContextMenu);

  // Sidebar & tabs
  $("btn-sidebar-toggle").addEventListener("click", () => {
    if (window.innerWidth <= 820) { closeMobileSidebar(); return; }
    state.prefs.sidebarCollapsed = !state.prefs.sidebarCollapsed;
    savePrefs(state.prefs); applyPrefsToDom();
  });
  $("btn-open-sidebar").addEventListener("click", () => {
    if (window.innerWidth <= 820) openMobileSidebar();
    else { state.prefs.sidebarCollapsed = false; savePrefs(state.prefs); applyPrefsToDom(); }
  });
  $("sidebar-backdrop").addEventListener("click", closeMobileSidebar);

  document.querySelectorAll(".stab").forEach((b) => b.addEventListener("click", () => switchSidebarTab(b.dataset.stab)));
  $("nav-new").addEventListener("click", () => { closeMobileSidebar(); createNewAdminThread(); });
  $("nav-admin").addEventListener("click", () => { closeMobileSidebar(); state.mode === "admin" ? lockAdminMode() : openAdminModal(); });
  $("nav-themes").addEventListener("click", () => { closeMobileSidebar(); openThemesModal(); });
  $("nav-media").addEventListener("click", () => { closeMobileSidebar(); openMediaModal(); });
  $("nav-account").addEventListener("click", () => { closeMobileSidebar(); openAccountModal(); });
  $("btn-open-saved").addEventListener("click", () => { closeMobileSidebar(); openSavedModal(); });

  $("toggle-pinned").addEventListener("click", () => $("pinned-section").classList.toggle("collapsed"));
  $("toggle-chats").addEventListener("click", () => $("toggle-chats").closest(".sidebar-section").classList.toggle("collapsed"));
  $("btn-thread-filter").addEventListener("click", () => { $("filter-chips").hidden = !$("filter-chips").hidden; });
  $("filter-chips").addEventListener("click", (e) => {
    const b = e.target.closest(".fchip");
    if (!b) return;
    state.threadFilter = b.dataset.filter;
    $("filter-chips").querySelectorAll(".fchip").forEach((x) => x.classList.toggle("active", x === b));
    renderSidebar();
  });

  const onThreadClick = (e) => {
    const row = e.target.closest("[data-thread-key]");
    if (row) selectThread(row.dataset.threadKey);
  };
  $("thread-list").addEventListener("click", onThreadClick);
  $("pinned-list").addEventListener("click", onThreadClick);

  const onDirClick = (e) => {
    const dm = e.target.closest("[data-quick-dm]");
    if (dm) { e.stopPropagation(); openDmWithPeer(dm.dataset.quickDm); return; }
    const row = e.target.closest("[data-user-pk]");
    if (row) openUserProfileModal(row.dataset.userPk);
  };
  $("online-list").addEventListener("click", onDirClick);
  $("friends-list").addEventListener("click", onDirClick);

  $("btn-user-card").addEventListener("click", () => openProfileModal());
  $("btn-footer-action").addEventListener("click", () => confirmWipeGuest());

  // Topbar & Command Tablet
  $("btn-command-tablet").addEventListener("click", () => openHub("quick"));
  $("btn-peer-header").addEventListener("click", () => {
    state.inspectorOpen = !state.inspectorOpen;
    renderInspector();
  });
  $("btn-voice-call").addEventListener("click", () => {
    const { peerPk } = parseThreadKey(state.activeThreadKey);
    if (peerPk) startCallWith(peerPk, false);
  });
  $("btn-video-call").addEventListener("click", () => {
    const { peerPk } = parseThreadKey(state.activeThreadKey);
    if (peerPk) startCallWith(peerPk, true);
  });
  $("btn-chat-search").addEventListener("click", () => state.inchatOpen ? closeInchatSearch() : openInchatSearch());
  $("btn-inspector-toggle").addEventListener("click", () => { state.inspectorOpen = !state.inspectorOpen; renderInspector(); });
  $("btn-close-inspector").addEventListener("click", () => { state.inspectorOpen = false; renderInspector(); });
  $("context-strip-btn").addEventListener("click", () => { state.inspectorOpen = !state.inspectorOpen; renderInspector(); });

  // In-chat search
  $("inchat-search-input").addEventListener("input", updateInchatMatches);
  $("inchat-prev").addEventListener("click", () => {
    if (!state.inchatMatches.length) return;
    state.inchatIdx = (state.inchatIdx - 1 + state.inchatMatches.length) % state.inchatMatches.length;
    $("inchat-search-count").textContent = `${state.inchatIdx + 1}/${state.inchatMatches.length}`;
    renderMessages(); jumpToMessage(state.inchatMatches[state.inchatIdx]);
  });
  $("inchat-next").addEventListener("click", () => {
    if (!state.inchatMatches.length) return;
    state.inchatIdx = (state.inchatIdx + 1) % state.inchatMatches.length;
    $("inchat-search-count").textContent = `${state.inchatIdx + 1}/${state.inchatMatches.length}`;
    renderMessages(); jumpToMessage(state.inchatMatches[state.inchatIdx]);
  });
  $("inchat-close").addEventListener("click", closeInchatSearch);

  // Pinned message bar
  $("pinned-msg-jump").addEventListener("click", () => {
    const pin = state.threadMeta.pinnedMsgs?.[state.activeThreadKey];
    if (pin?.id) jumpToMessage(pin.id);
  });
  $("pinned-msg-clear").addEventListener("click", () => {
    if (!state.activeThreadKey) return;
    delete state.threadMeta.pinnedMsgs[state.activeThreadKey];
    saveThreadMeta(state.threadMeta);
    renderPinnedMsgBar();
  });

  // Call overlay & mini-bar controls
  $("btn-call-accept").addEventListener("click", () => callMgr.acceptIncoming());
  $("btn-call-decline").addEventListener("click", () => callMgr.rejectIncoming());
  $("btn-call-hangup").addEventListener("click", () => callMgr.endCall(true, "Call ended"));
  $("call-mini-end").addEventListener("click", () => callMgr.endCall(true, "Call ended"));
  $("btn-call-mute").addEventListener("click", () => callMgr.toggleMute());
  $("call-mini-mute").addEventListener("click", () => callMgr.toggleMute());
  $("btn-call-cam").addEventListener("click", async () => {
    const ok = await callMgr.toggleCamera();
    if (ok === false) toast("No camera available");
  });
  $("btn-call-screen").addEventListener("click", async () => {
    const ok = await callMgr.toggleScreenShare();
    if (ok === false) toast("Screen share cancelled");
  });
  $("btn-call-minimize").addEventListener("click", () => callMgr.toggleMinimize());
  $("call-mini-expand").addEventListener("click", () => callMgr.toggleMinimize());

  // Message Stream delegated clicks
  $("message-stream").addEventListener("click", (e) => {
    const copyCode = e.target.closest("[data-copy-code]");
    if (copyCode) { copyText(copyCode.dataset.copyCode, "Code copied"); copyCode.textContent = "Copied"; setTimeout(() => { copyCode.textContent = "Copy"; }, 1200); return; }

    const yt = e.target.closest("[data-yt-id]");
    if (yt) {
      const id = yt.dataset.ytId;
      yt.innerHTML = `<iframe class="yt-iframe" src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>`;
      return;
    }

    const vToggle = e.target.closest("[data-voice-toggle]");
    if (vToggle) { handleVoiceToggle(vToggle.dataset.voiceToggle, vToggle.closest(".voice-player")); return; }

    const vSpeed = e.target.closest("[data-voice-speed]");
    if (vSpeed) {
      const next = activeVoice.speed === 1 ? 1.5 : (activeVoice.speed === 1.5 ? 2 : 1);
      activeVoice.speed = next;
      if (activeVoice.audio) activeVoice.audio.playbackRate = next;
      vSpeed.textContent = `${next}x`;
      return;
    }

    const lb = e.target.closest("[data-lightbox-src]");
    if (lb) { openLightbox(lb.dataset.lightboxSrc, lb.dataset.lightboxType || "image"); return; }

    const jump = e.target.closest("[data-jump-msg]");
    if (jump) { jumpToMessage(jump.dataset.jumpMsg); return; }

    const userSpan = e.target.closest(".msg-author[data-user-pk]");
    if (userSpan && userSpan.dataset.userPk !== activeIdentity().pk) { openUserProfileModal(userSpan.dataset.userPk); return; }

    const rChip = e.target.closest("[data-react-msg]");
    if (rChip) { sendReaction(rChip.dataset.reactMsg, rChip.dataset.reactEmoji); return; }

    const actReply = e.target.closest("[data-act-reply]");
    if (actReply && state.activeThreadKey) {
      const m = state.messagesByThread.get(state.activeThreadKey)?.get(actReply.dataset.actReply);
      if (m) { state.replyTarget = { id: m.id, author: m.senderName, snippet: (m.text || "Media").slice(0, 120) }; renderStaging(); $("composer-input").focus(); }
      return;
    }
    const actEdit = e.target.closest("[data-act-edit]");
    if (actEdit && state.activeThreadKey) {
      const m = state.messagesByThread.get(state.activeThreadKey)?.get(actEdit.dataset.actEdit);
      if (m) startEditMessage(m);
      return;
    }
    const actPin = e.target.closest("[data-act-pin]");
    if (actPin && state.activeThreadKey) {
      const m = state.messagesByThread.get(state.activeThreadKey)?.get(actPin.dataset.actPin);
      if (m) pinMessageInThread(state.activeThreadKey, m);
      return;
    }
    const actSave = e.target.closest("[data-act-save]");
    if (actSave && state.activeThreadKey) {
      const m = state.messagesByThread.get(state.activeThreadKey)?.get(actSave.dataset.actSave);
      if (m) toggleSaveMessage(m);
      return;
    }
    const actReact = e.target.closest("[data-act-react]");
    if (actReact) {
      const mid = actReact.dataset.actReact;
      const r = actReact.getBoundingClientRect();
      showContextMenu(r.left, r.bottom + 6, `<div class="pop-emoji-bar">${QUICK_REACTIONS.map((em) => `<button type="button" data-pick-em="${em}">${em}</button>`).join("")}</div>`, (pop) => {
        pop.querySelectorAll("[data-pick-em]").forEach((b) => b.addEventListener("click", () => { hidePopover(); sendReaction(mid, b.dataset.pickEm); }));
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
      const a = emptyAct.dataset.emptyAct;
      if (a === "profile") openProfileModal();
      else if (a === "account") openAccountModal();
      else if (a === "themes") openThemesModal();
      else if (a === "online") { openMobileSidebar(); switchSidebarTab("online"); }
      else if (a === "copy-site") copyText(APP_CONFIG.siteUrl, "Link copied");
    }
  });

  $("message-stream").addEventListener("input", (e) => {
    const seek = e.target.closest("[data-voice-seek]");
    if (seek && activeVoice.audio && activeVoice.msgId === seek.dataset.voiceSeek && isFinite(activeVoice.audio.duration)) {
      activeVoice.audio.currentTime = (Number(seek.value) / 100) * activeVoice.audio.duration;
    }
  });

  $("message-scroll").addEventListener("scroll", () => {
    if (isNearBottom()) { state.unreadWhileScrolled = 0; if (state.activeThreadKey) markThreadRead(state.activeThreadKey, true); }
    updateScrollButton();
  });
  $("btn-scroll-bottom").addEventListener("click", () => scrollToBottom(false));

  // Composer + Rich Paste (Images, GIFs, Small Videos, Files!)
  const input = $("composer-input");
  input.addEventListener("input", () => {
    autoResizeComposer();
    updateSendButton();
    if (input.value.trim() && Date.now() - state.lastTypingSentAt > 2200 && state.activeThreadKey) {
      state.lastTypingSentAt = Date.now();
      sendThreadEphemeral(state.activeThreadKey, { type: "typing" });
    }
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && state.prefs.enterToSend) {
      e.preventDefault();
      sendMessage();
    } else if (e.key === "ArrowUp" && !input.value && !state.editingMsg && state.activeThreadKey) {
      // Quick-edit last own message with Up arrow like Discord!
      const msgs = getThreadMessages(state.activeThreadKey);
      const myPk = activeIdentity().pk;
      for (let i = msgs.length - 1; i >= 0; i--) {
        if (msgs[i].fromPk === myPk && msgs[i].text) {
          e.preventDefault();
          startEditMessage(msgs[i]);
          break;
        }
      }
    }
  });
  input.addEventListener("paste", (e) => {
    const files = e.clipboardData?.files;
    if (files && files.length > 0) {
      e.preventDefault();
      stageFile(files[0]);
      return;
    }
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.kind === "file") {
        e.preventDefault();
        stageFile(item.getAsFile());
        break;
      }
    }
  });

  $("btn-send").addEventListener("click", () => sendMessage());
  $("btn-attach").addEventListener("click", () => $("file-attach-input").click());
  $("file-attach-input").addEventListener("change", (e) => { if (e.target.files?.[0]) stageFile(e.target.files[0]); e.target.value = ""; });
  $("btn-cancel-edit").addEventListener("click", cancelEdit);
  $("btn-clear-reply").addEventListener("click", () => { state.replyTarget = null; renderStaging(); });
  $("btn-clear-media").addEventListener("click", () => { clearPendingFile(); renderStaging(); updateSendButton(); });

  // Voice Note Recording
  $("btn-voice-rec").addEventListener("click", async () => {
    if (voiceRec.recording) return;
    try {
      $("voice-rec-bar").hidden = false;
      $("btn-voice-rec").classList.add("recording");
      const bars = Array.from($("voice-rec-bars").children);
      await voiceRec.start({
        onLevel: (lv) => {
          bars.forEach((b) => {
            const h = Math.max(4, Math.round(4 + lv * 18 * (0.4 + Math.random() * 0.8)));
            b.style.height = `${h}px`;
          });
        },
        onTick: (sec) => { $("voice-rec-timer").textContent = formatDuration(sec); }
      });
    } catch {
      $("voice-rec-bar").hidden = true;
      $("btn-voice-rec").classList.remove("recording");
      toast("Microphone permission denied or unavailable");
    }
  });
  $("btn-voice-cancel").addEventListener("click", async () => {
    await voiceRec.stop(true);
    $("voice-rec-bar").hidden = true;
    $("btn-voice-rec").classList.remove("recording");
  });
  $("btn-voice-send").addEventListener("click", async () => {
    const rec = await voiceRec.stop(false);
    $("voice-rec-bar").hidden = true;
    $("btn-voice-rec").classList.remove("recording");
    if (!rec) return;
    const id = activeIdentity();
    toast("Encrypting voice note…", 1600);
    try {
      const prepared = await prepareEncryptedMedia(rec.blob, id.sk, id.pk, {
        name: `voice-${Date.now()}.webm`,
        durationSec: rec.durationSec
      });
      await sendMessage("", prepared);
    } catch (err) {
      toast(err.message || "Voice send failed");
    }
  });

  // Drag & Drop any image, GIF, video, or file
  let dragDepth = 0;
  const stage = document.querySelector(".chat-column-wrap");
  stage.addEventListener("dragenter", (e) => { if (e.dataTransfer?.types?.includes("Files")) { dragDepth++; $("drop-overlay").hidden = false; } });
  stage.addEventListener("dragover", (e) => e.preventDefault());
  stage.addEventListener("dragleave", () => { dragDepth = Math.max(0, dragDepth - 1); if (dragDepth === 0) $("drop-overlay").hidden = true; });
  stage.addEventListener("drop", (e) => { e.preventDefault(); dragDepth = 0; $("drop-overlay").hidden = true; if (e.dataTransfer?.files?.[0]) stageFile(e.dataTransfer.files[0]); });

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
  $("hub-new-btn").addEventListener("click", () => { closeHub(); createNewAdminThread(); });

  const hubInp = $("hub-search-input");
  hubInp.addEventListener("focus", () => hubInp.removeAttribute("readonly"));
  hubInp.addEventListener("blur", () => { if (!state.hubOpen) hubInp.setAttribute("readonly", ""); });
  hubInp.addEventListener("input", () => {
    $("hub-search-clear").hidden = !hubInp.value;
    state.hubIndex = 0;
    renderHubItems();
  });
  $("hub-search-clear").addEventListener("click", () => {
    hubInp.value = ""; $("hub-search-clear").hidden = true;
    state.hubIndex = 0; renderHubItems(); hubInp.focus();
  });
  $("hub-list").addEventListener("click", (e) => {
    const row = e.target.closest("[data-hub-idx]");
    if (row) state.hubItems[Number(row.dataset.hubIdx)]?.run?.();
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
  document.querySelectorAll("#hub-sound-group .hub-opt").forEach((b) => b.addEventListener("click", () => {
    state.prefs.sound = b.dataset.sound; savePrefs(state.prefs); updateHubRightPane();
    if (state.prefs.sound !== "off") playTone("receive", state.prefs.sound);
  }));
  document.querySelectorAll("#hub-density-seg .hub-seg-btn").forEach((b) => b.addEventListener("click", () => setDensity(b.dataset.density)));
  $("hub-toggle-stealth").addEventListener("click", () => { state.prefs.stealthTitle = !state.prefs.stealthTitle; savePrefs(state.prefs); updateHubRightPane(); updateDocumentTitle(); });
  $("hub-toggle-invisible").addEventListener("click", () => { state.prefs.invisible = !state.prefs.invisible; savePrefs(state.prefs); updateHubRightPane(); toast(state.prefs.invisible ? "Hidden from Online list" : "Visible in Online list"); });
  $("hub-toggle-enter").addEventListener("click", () => { state.prefs.enterToSend = !state.prefs.enterToSend; savePrefs(state.prefs); updateHubRightPane(); });
  $("hub-toggle-discord").addEventListener("click", () => { state.prefs.notifyDiscord = !state.prefs.notifyDiscord; savePrefs(state.prefs); updateHubRightPane(); });
  $("hub-footer-status").addEventListener("click", () => { closeHub(); state.mode === "admin" ? lockAdminMode() : openAdminModal(); });

  // Modals / Lightbox / Popover dismiss
  $("modal-close").addEventListener("click", closeModal);
  $("modal-overlay").addEventListener("click", (e) => { if (e.target === $("modal-overlay")) closeModal(); });
  $("lightbox").addEventListener("click", (e) => { if (e.target === $("lightbox") || e.target === $("lightbox-close")) closeLightbox(); });
  document.addEventListener("click", (e) => {
    if (!$("popover-menu").hidden && !e.target.closest("#popover-menu") && !e.target.closest("[data-act-react]")) hidePopover();
  });

  // Global hotkeys
  document.addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === "Escape") {
      if (!$("lightbox").hidden) { closeLightbox(); return; }
      if (!$("popover-menu").hidden) { hidePopover(); return; }
      if (state.hubOpen) { closeHub(); return; }
      if (!$("modal-overlay").hidden) { closeModal(); return; }
      if (state.inchatOpen) { closeInchatSearch(); return; }
      if (state.editingMsg) { cancelEdit(); return; }
    }
    if (state.hubOpen) {
      if (e.key === "ArrowDown") { e.preventDefault(); state.hubIndex = (state.hubIndex + 1) % Math.max(1, state.hubItems.length); renderHubItems(); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); state.hubIndex = (state.hubIndex - 1 + Math.max(1, state.hubItems.length)) % Math.max(1, state.hubItems.length); renderHubItems(); return; }
      if (e.key === "Enter") { e.preventDefault(); state.hubItems[state.hubIndex]?.run?.(); return; }
    }
    if (mod && e.key.toLowerCase() === "k") { e.preventDefault(); state.hubOpen ? closeHub() : openHub("quick"); return; }
    if (mod && e.key.toLowerCase() === "f") { e.preventDefault(); openInchatSearch(); return; }
    if (mod && e.shiftKey && e.key.toLowerCase() === "a") { e.preventDefault(); state.mode === "admin" ? lockAdminMode() : openAdminModal(); return; }
    if (mod && !e.shiftKey && e.key.toLowerCase() === "b") { e.preventDefault(); state.prefs.sidebarCollapsed = !state.prefs.sidebarCollapsed; savePrefs(state.prefs); applyPrefsToDom(); return; }
    if (mod && !e.shiftKey && e.key.toLowerCase() === "n") { e.preventDefault(); createNewAdminThread(); return; }
    if (mod && !e.shiftKey && e.key.toLowerCase() === "p") { e.preventDefault(); openProfileModal(); return; }
    if (mod && !e.shiftKey && e.key.toLowerCase() === "t") { e.preventDefault(); openHub("themes"); return; }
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
  window.addEventListener("beforeunload", () => { if (state.callState.status !== "idle") callMgr.endCall(true); });
  window.addEventListener("hashchange", () => {
    parseInitialHash();
    if (state.mode === "admin" && state.admin) { applyPendingDeepLink(); renderAll(); }
  });
}

// ===================== Boot =====================

async function init() {
  applyPrefsToDom();
  wireEvents();

  hydrateGuestCache();
  for (const t of state.guest.threads) {
    ensureKnownThread(APP_CONFIG.adminPubkey, t.id, t.title, t.createdAt);
  }
  const activeTid = state.guest.activeThreadId || state.guest.threads[0].id;
  state.activeThreadKey = makeThreadKey(APP_CONFIG.adminPubkey, activeTid);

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

  collectVisitorMeta().then((meta) => { state.visitorMeta = meta; });

  // Initial public lobby broadcast once connected + periodic heartbeat every 18s
  pool.waitForAnyConnection(4000).then(() => broadcastLobbyPresence());
  setInterval(() => {
    if (document.visibilityState !== "visible") return;
    broadcastLobbyPresence();
    if (state.activeThreadKey) sendThreadEphemeral(state.activeThreadKey, { type: "ping" });
  }, 18000);

  // Refresh online presence & relative timestamps smoothly
  setInterval(() => {
    renderSidebar();
    renderOnlineAndFriends();
    renderTopbar();
    renderContextStrip();
  }, 12000);
}

init();
