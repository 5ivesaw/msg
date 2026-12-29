import { APP_CONFIG } from "./config.js?v=3009";
import {
  accountKeypairFromCredentials,
  createSignedEvent,
  decryptGroupPayload,
  decryptPayload,
  encryptGroupPayload,
  encryptPayload,
  generateSymmetricKeyB64,
  randomId,
  unlockAdminVault,
  verifyEventId
} from "./crypto.js?v=3009";
import { RelayPool } from "./relay.js?v=3009";
import { collectVisitorMeta, sendDiscordNotification } from "./discord.js?v=3009";
import { CallManager } from "./call.js?v=3009";
import {
  EMOJI_CATEGORIES,
  EMOJI_DATA,
  analyzeEmojiOnly,
  detectShortcodeAtCursor,
  replaceCompletedShortcodes,
  searchEmojis
} from "./emoji.js?v=3009";
import { ICONS, refreshDomIcons } from "./icons.js?v=3009";
import { escapeHtml, renderMarkdown } from "./markdown.js?v=3009";
import {
  VoiceRecorder,
  classifyFile,
  extractEmbeds,
  fetchOEmbedMeta,
  formatBytes,
  getCachedMediaUrl,
  getCachedOEmbed,
  prepareEncryptedMedia,
  resolveMediaObjectUrl
} from "./media.js?v=3009";
import { SOUND_PACKS, getActiveSeasonInfo, playTone, startRingback, startRingtone, stopRingback, stopRingtone } from "./sound.js?v=3009";
import {
  AVATAR_COLORS,
  AVATAR_EMOJIS,
  THEMES,
  appendTrashSnapshot,
  colorFromString,
  compressImageFile,
  getEffectiveAvatar,
  getLocalStorageUsageKb,
  loadCustomStickers,
  loadGuestSession,
  loadMessageCache,
  loadOrderSeqMap,
  loadPrefs,
  loadRememberedAdmin,
  loadThreadMeta,
  loadTrashLog,
  parseNetworkAvatar,
  randomGuestAlias,
  saveCustomStickers,
  saveGuestSession,
  saveMessageCache,
  saveOrderSeqMap,
  savePrefs,
  saveRememberedAdmin,
  saveThreadMeta,
  saveTrashLog,
  serializeAvatarForNetwork,
  wipeGuestSession
} from "./storage.js?v=3009";
import { mountImageEditor } from "./image-editor.js?v=3009";
import {
  GIF_CATEGORIES,
  STICKER_CATEGORIES,
  fetchGifs,
  fetchGiphyStickers,
  fetchNotoAnimatedStickers,
  isSafeStickerUrl,
  renderStickerImgHtml,
  renderStickerPayloadHtml,
  suggestStickersForText
} from "./stickers.js?v=3009";
import {
  MOBILE_CODE_KEYS,
  buildExportBundleHtml,
  buildPreviewSrcDoc,
  computeLineNumbers,
  createStarterProject,
  renderCodePadShell
} from "./codepad.js?v=3009";
import { renderQrSvg } from "./qr.js?v=3009";
import { REAL_GAMES, createLichessMatch, isSafeGameUrl, renderGameInviteHtml } from "./games.js?v=3009";
import { TRANSLATE_LANGS, recognizeImageText, translateText } from "./ocr.js?v=3009";

const $ = (id) => document.getElementById(id);
const QUICK_REACTIONS = ["👍", "❤️", "😂", "🔥", "👀", "🫡"];

// ===================== Application State =====================

const state = {
  mode: "guest",
  guest: loadGuestSession(),
  admin: null,
  prefs: loadPrefs(),
  threadMeta: loadThreadMeta(),
  orderSeq: loadOrderSeqMap(),
  visitorMeta: null,

  messagesByThread: new Map(), // threadKey -> Map(msgId -> msgObj)
  albumsByThread: new Map(),   // threadKey -> Map(albumId -> { id, name, byPk, byName, ts, deleted, photos: Map })
  notesByThread: new Map(),    // threadKey -> Map(noteId -> { id, title, body, media, byPk, byName, ts, deleted, comments: Map, reactions: Map })
  codeProjects: new Map(),     // threadKey -> { files, commits, activeFile, peerCursor }
  codeMobilePane: "editor",
  codeConsoleLines: [],
  profiles: new Map(),
  onlineLobby: new Map(),
  presence: new Map(),
  typing: new Map(),
  readReceipts: new Map(),     // threadKey -> Map(readerPk -> upToTs)
  reactions: new Map(),
  knownThreads: new Map(),

  activeThreadKey: null,
  chatView: "chat",            // "chat" | "albums" | "notes"
  activeAlbumId: null,
  sidebarTab: "chats",
  threadFilter: "all",
  replyTarget: null,
  editingMsg: null,
  pendingFile: null,
  uploadingMedia: false,

  inchatOpen: false,
  inchatMatches: [],
  inchatIdx: 0,

  // Unified Emoji / GIFs / Stickers / 6-Layer Collage state
  emojiOpen: false,
  pickerMode: "emoji",         // "emoji" | "gifs" | "stickers" | "collage"
  emojiCat: "Faces",
  emojiCatsRendered: false,
  gifCat: "trending",
  gifReqSeq: 0,
  gifItemsMap: new Map(),      // id -> gif item
  stickerCat: "trending",
  stickerReqSeq: 0,
  stickerItemsMap: new Map(),  // id -> sticker item
  stickerSuggestMap: new Map(),
  customStickers: loadCustomStickers(),
  collageLayers: [],           // up to 6: [{ uid, id, url, dataUrl, title, x, y, scale, rot }]
  selectedCollageUid: null,
  shortcodeActive: null,       // { query, start, end, matches, idx }

  // Bulk Shift+Drag selection, drafts, unread divider, keyboard focus & Baileys retry outbox
  selectedMsgIds: new Set(),
  drafts: new Map(),           // threadKey -> unsent draft text
  retryOutbox: new Map(),      // msgId -> { event, msgObj, retries }
  unreadDividerBeforeId: null,
  kbFocusedMsgId: null,
  preEditDraft: "",
  mobileSheetOpen: false,
  lightboxSrc: "",
  lightboxWords: [],
  lightboxZoom: 1,
  lightboxPanX: 0,
  lightboxPanY: 0,
  lightboxRot: 0,
  activeModalCleanup: null,

  // Message safety: passive rescued snapshots + sound spam cooldown
  rescuedSnapshots: new Map(), // msgId -> snapshot before any delete overwrite
  lastReceiveToneAt: 0,

  // Auto-update state
  pendingUpdateBuild: null,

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

// Zero-flicker DOM reconciliation cache
const dom = {
  threadKey: null,
  nodes: new Map(), // msgId -> HTMLElement
  lastDate: "",
  lastMsg: null,
  sidebarAvSig: "",
  topbarAvSig: "",
  sidebarListSig: "",
  onlineSig: "",
  friendsSig: ""
};

const pool = new RelayPool(APP_CONFIG.relays);
const voiceRec = new VoiceRecorder();

const callMgr = new CallManager({
  sendSignal: (peerPk, payload) => sendDirectEphemeral(peerPk, payload),
  getIdentity: () => activeIdentity(),
  onStateChange: (cs) => handleCallStateChange(cs),
  onLevels: (lv) => handleCallLevels(lv)
});

// ===================== Monotonic WhatsApp-Style Message Ordering =====================

let orderSaveTimer = null;
function scheduleSaveOrderSeq() {
  if (orderSaveTimer) return;
  orderSaveTimer = setTimeout(() => {
    orderSaveTimer = null;
    saveOrderSeqMap(state.orderSeq);
  }, 500);
}

function sfx(kind) {
  playTone(kind, state.prefs.sound, state.prefs.soundPack || "auto");
}

function primeCallAudioElement() {
  try {
    const el = $("call-remote-audio");
    if (!el) return;
    el.muted = false;
    el.volume = 1;
    // Touch audio sink synchronously inside user click gesture so Chromium/Safari never blocks WebRTC output!
    const p = el.play();
    if (p && typeof p.catch === "function") p.catch(() => {});
  } catch {}
}

function assignMessageSeq(threadKey, msgId, ts, isLiveArrival) {
  let bucket = state.orderSeq[threadKey];
  if (!bucket) {
    bucket = { max: 0, ids: {} };
    state.orderSeq[threadKey] = bucket;
  }
  const realTs = ts || Date.now();
  if (typeof bucket.ids[msgId] === "number") {
    // Self-heal any previously inverted sequence stamps (e.g., 04:04 PM stuck above 03:55 PM!)
    if (ts && Math.abs(bucket.ids[msgId] - ts) > 30_000) {
      bucket.ids[msgId] = ts;
      scheduleSaveOrderSeq();
    }
    if (bucket.ids[msgId] > bucket.max) bucket.max = bucket.ids[msgId];
    return bucket.ids[msgId];
  }

  // ONLY clamp strictly at the bottom for genuinely real-time live arrivals (within 20s of now).
  // Historical, slow-relay, or recovered messages ALWAYS sit in their true chronological timestamp slot!
  const isTrueRealTime = isLiveArrival && Math.abs(Date.now() - realTs) < 20_000;
  const seq = isTrueRealTime ? Math.max(bucket.max + 1, realTs) : realTs;
  bucket.ids[msgId] = seq;
  if (seq > bucket.max) bucket.max = seq;

  // Keep saved index trimmed cleanly per thread
  const keys = Object.keys(bucket.ids);
  if (keys.length > 400) {
    const sorted = keys.sort((a, b) => bucket.ids[a] - bucket.ids[b]);
    for (let i = 0; i < sorted.length - 300; i++) delete bucket.ids[sorted[i]];
  }
  scheduleSaveOrderSeq();
  return seq;
}

// Dirty-flagged sorted thread message cache (eliminates redundant O(N log N) re-sorts!)
const sortedMsgsCache = new Map();
function invalidateThreadSort(threadKey) {
  if (threadKey) sortedMsgsCache.delete(threadKey);
  else sortedMsgsCache.clear();
}

function getThreadMessages(threadKey) {
  const cached = sortedMsgsCache.get(threadKey);
  if (cached) return cached;
  const m = state.messagesByThread.get(threadKey);
  if (!m) return [];
  const sorted = Array.from(m.values()).sort((a, b) => (a.seq - b.seq) || (a.ts - b.ts) || a.id.localeCompare(b.id));
  sortedMsgsCache.set(threadKey, sorted);
  return sorted;
}

// Coalesced rAF UI sync (prevents 100s of redundant DOM updates during history/lobby bursts!)
let uiSyncRaf = null;
const uiSyncFlags = { sidebar: false, online: false, topbar: false, unread: false, context: false };
function scheduleUiSync(flags = { sidebar: true, topbar: true, unread: true }) {
  for (const k of Object.keys(flags)) {
    if (flags[k]) uiSyncFlags[k] = true;
  }
  if (uiSyncRaf !== null) return;
  uiSyncRaf = requestAnimationFrame(() => {
    uiSyncRaf = null;
    const f = { ...uiSyncFlags };
    uiSyncFlags.sidebar = uiSyncFlags.online = uiSyncFlags.topbar = uiSyncFlags.unread = uiSyncFlags.context = false;
    if (f.unread) updateUnreadTotals();
    if (f.sidebar) renderSidebar();
    if (f.online) renderOnlineAndFriends();
    if (f.topbar) renderTopbar();
    if (f.context) renderContextStrip();
  });
}

// ===================== Helpers =====================

function makeThreadKey(peerPk, threadId = "main") { return `${peerPk}:${threadId}`; }
function makeGroupThreadKey(groupId) { return `group:${groupId}`; }
function isGroupThread(key) { return typeof key === "string" && key.startsWith("group:"); }
function getGroupsMap() {
  if (state.mode === "admin") {
    if (!state.prefs.adminGroups) state.prefs.adminGroups = {};
    return state.prefs.adminGroups;
  }
  if (!state.guest.groups) state.guest.groups = {};
  return state.guest.groups;
}
function getGroupByThreadKey(key) {
  if (!isGroupThread(key)) return null;
  return getGroupsMap()[key.slice(6)] || null;
}
function ensureGroupThread(grp) {
  if (!grp?.id) return null;
  const key = makeGroupThreadKey(grp.id);
  const existing = state.knownThreads.get(key);
  if (!existing) {
    state.knownThreads.set(key, {
      key, peerPk: "group", threadId: grp.id, isGroup: true,
      title: grp.name || "Group Chat", updatedAt: grp.createdAt || Date.now()
    });
  } else if (grp.name) {
    existing.title = grp.name;
  }
  return key;
}
function saveGroup(grp, { resubscribe = true } = {}) {
  if (!grp?.id || !grp?.key) return null;
  const map = getGroupsMap();
  const prev = map[grp.id];
  const mergedMembers = Array.from(new Set([...(prev?.members || []), ...(grp.members || []), activeIdentity().pk])).filter(Boolean);
  const clean = {
    id: grp.id,
    name: String(grp.name || prev?.name || "Group Chat").slice(0, 48),
    key: grp.key,
    createdBy: grp.createdBy || prev?.createdBy || activeIdentity().pk,
    members: mergedMembers,
    createdAt: prev?.createdAt || grp.createdAt || Date.now()
  };
  map[clean.id] = clean;
  if (state.mode === "admin") savePrefs(state.prefs);
  else saveGuestSession(state.guest);
  const key = ensureGroupThread(clean);
  scheduleVaultSync();
  if (resubscribe) setupGroupSubscriptions();
  scheduleUiSync({ sidebar: true, topbar: state.activeThreadKey === key });
  return key;
}
function encodeGroupInvite(grp) {
  const payload = JSON.stringify({ i: grp.id, n: grp.name, k: grp.key, c: grp.createdBy, m: (grp.members || []).slice(0, 32) });
  const bytes = new TextEncoder().encode(payload);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function decodeGroupInvite(rawStr) {
  try {
    const clean = String(rawStr || "").replace(/^.*#g\//, "").trim();
    const b64 = clean.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((clean.length + 3) % 4);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const obj = JSON.parse(new TextDecoder().decode(bytes));
    if (!obj?.i || !obj?.k) return null;
    return { id: String(obj.i).slice(0, 24), name: String(obj.n || "Group Chat").slice(0, 48), key: String(obj.k), createdBy: obj.c || "", members: Array.isArray(obj.m) ? obj.m : [], createdAt: Date.now() };
  } catch { return null; }
}
function getKeepThreadKey() { return makeThreadKey(activeIdentity().pk, "keep"); }
function isKeepThread(key) {
  if (!key || isGroupThread(key)) return false;
  const { peerPk, threadId } = parseThreadKey(key);
  return threadId === "keep" && peerPk === activeIdentity().pk;
}
function openKeepMemo() {
  const key = getKeepThreadKey();
  ensureKnownThread(activeIdentity().pk, "keep", "Keep Memo", Date.now());
  selectThread(key);
}
function parseThreadKey(key) {
  if (!key) return { peerPk: "", threadId: "main", isGroup: false, groupId: null };
  if (isGroupThread(key)) return { peerPk: "group", threadId: key.slice(6), isGroup: true, groupId: key.slice(6) };
  const idx = key.indexOf(":");
  return idx < 0
    ? { peerPk: key, threadId: "main", isGroup: false, groupId: null }
    : { peerPk: key.slice(0, idx), threadId: key.slice(idx + 1), isGroup: false, groupId: null };
}

function activeIdentity() {
  if (state.mode === "admin" && state.admin) {
    return {
      sk: state.admin.sk,
      pk: state.admin.pk,
      name: state.prefs.adminName || APP_CONFIG.defaultAdminName,
      bio: state.prefs.adminBio || "",
      bannerColor: state.prefs.adminBannerColor || "",
      bannerData: state.prefs.adminBannerData || "",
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
    bannerColor: state.guest.bannerColor || "",
    bannerData: state.guest.bannerData || "",
    profileObj: state.guest
  };
}

function getFriendsMap() {
  return state.mode === "admin" ? (state.prefs.adminFriends || {}) : (state.guest.friends || {});
}
function isFriend(pk) { return !!getFriendsMap()[pk]; }

function peerDisplayName(pk) {
  if (!pk) return "Msg";
  if (pk === APP_CONFIG.adminPubkey && state.mode !== "admin") {
    return state.profiles.get(pk)?.name || state.onlineLobby.get(pk)?.name || APP_CONFIG.defaultAdminName;
  }
  return state.profiles.get(pk)?.name || state.onlineLobby.get(pk)?.name || getFriendsMap()[pk]?.name || `User-${pk.slice(0, 5)}`;
}

function peerBio(pk) {
  return state.profiles.get(pk)?.bio || state.onlineLobby.get(pk)?.bio || "";
}

function isPeerOnline(pk) {
  if (!pk) return false;
  return Math.max(state.presence.get(pk) || 0, state.onlineLobby.get(pk)?.lastSeen || 0) > Date.now() - 48000;
}

function formatTime(ms) { return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); }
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
  const d = new Date(ms), now = new Date();
  if (d.toDateString() === now.toDateString()) return "Today";
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}

function renderAvatarHtml(av, sizeClass = "sm") {
  if (!av) av = { kind: "monogram", value: "A", color: "#6d8dff" };
  if (av.kind === "img") return `<span class="avatar ${sizeClass}"><img src="${escapeHtml(av.value)}" alt="" loading="lazy" /></span>`;
  if (av.kind === "emoji") return `<span class="avatar ${sizeClass} emoji-av" style="background:${escapeHtml(av.color || "#1f2534")}">${escapeHtml(av.value)}</span>`;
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
  return { kind: "monogram", value: (name[0] || "A").toUpperCase(), color: pk === APP_CONFIG.adminPubkey ? "#6d8dff" : colorFromString(pk) };
}

function toast(text, duration = 2300, opts = null) {
  const stack = $("toast-stack");
  const el = document.createElement("div");
  el.className = `toast${opts?.actionLabel ? " interactive" : ""}`;
  const span = document.createElement("span");
  span.textContent = text;
  el.appendChild(span);

  let dismissed = false;
  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    el.style.opacity = "0";
    el.style.transform = "translateY(6px)";
    el.style.transition = "all 180ms ease";
    setTimeout(() => el.remove(), 200);
  };

  if (opts?.actionLabel && typeof opts.onAction === "function") {
    const btn = document.createElement("button");
    btn.className = "toast-action";
    btn.type = "button";
    btn.textContent = opts.actionLabel;
    btn.addEventListener("click", () => {
      dismiss();
      opts.onAction();
    });
    el.appendChild(btn);
  }
  stack.appendChild(el);
  setTimeout(dismiss, duration);
}

function copyText(str, label = "Copied") {
  navigator.clipboard?.writeText(str).then(() => toast(label)).catch(() => {
    const ta = document.createElement("textarea");
    ta.value = str; document.body.appendChild(ta); ta.select();
    document.execCommand("copy"); ta.remove(); toast(label);
  });
}

function getThreadTitle(threadKey) {
  if (!threadKey) return "Msg";
  if (isKeepThread(threadKey)) return "Keep Memo";
  if (isGroupThread(threadKey)) {
    const grp = getGroupByThreadKey(threadKey);
    return state.threadMeta.titles[threadKey] || grp?.name || "Group Chat";
  }
  if (state.threadMeta.titles[threadKey]) return state.threadMeta.titles[threadKey];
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
  const latest = msgs.length ? Math.max(...msgs.map((m) => m.ts)) : Date.now();
  const prev = state.threadMeta.lastRead[threadKey] || 0;
  if (latest > prev) {
    state.threadMeta.lastRead[threadKey] = latest;
    saveThreadMeta(state.threadMeta);
    updateUnreadTotals();
    renderSidebar();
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
  const keepKey = getKeepThreadKey();
  const set = new Set(state.knownThreads.keys());
  if (state.mode === "guest") {
    for (const t of state.guest.threads) set.add(makeThreadKey(APP_CONFIG.adminPubkey, t.id));
  }
  for (const grp of Object.values(getGroupsMap())) {
    if (grp?.id) set.add(ensureGroupThread(grp));
  }
  return Array.from(set).filter((k) => k && k !== keepKey && !state.threadMeta.hidden[k]);
}

function ensureKnownThread(peerPk, threadId, title, ts) {
  const key = makeThreadKey(peerPk, threadId || "main");
  const existing = state.knownThreads.get(key);
  if (!existing) {
    state.knownThreads.set(key, {
      key, peerPk, threadId: threadId || "main",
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

// Debounced local cache persistence (NEVER blocks main thread on every event or during 500-event sync!)
let persistCacheTimer = null;
function flushLocalCacheNow() {
  if (persistCacheTimer) { clearTimeout(persistCacheTimer); persistCacheTimer = null; }
  if (state.mode !== "guest") return;
  const out = {};
  for (const [key] of state.messagesByThread.entries()) {
    out[key] = getThreadMessages(key).slice(-100);
  }
  saveMessageCache(out);
}
function persistLocalCache() {
  if (state.mode !== "guest") return;
  if (persistCacheTimer) return;
  persistCacheTimer = setTimeout(flushLocalCacheNow, 1200);
}

function hydrateGuestCache() {
  const cached = loadMessageCache();
  for (const [key, arr] of Object.entries(cached)) {
    if (!Array.isArray(arr)) continue;
    if (isGroupThread(key)) {
      const grp = getGroupByThreadKey(key);
      if (grp) ensureGroupThread(grp);
    } else {
      const { peerPk, threadId } = parseThreadKey(key);
      if (!peerPk) continue;
      ensureKnownThread(peerPk, threadId, null, arr[arr.length - 1]?.ts);
    }
    const map = new Map();
    for (const m of arr) {
      if (state.threadMeta.deletedForMe?.[m.id]) continue;
      m.seq = assignMessageSeq(key, m.id, m.ts, false);
      map.set(m.id, m);
    }
    state.messagesByThread.set(key, map);
    invalidateThreadSort(key);
  }
}

// ===================== Auto-Update Engine (Zero Hard Reloads!) =====================

function applyUpdateNow(build) {
  const url = new URL(location.href);
  url.searchParams.set("v", String(build));
  location.replace(url.toString());
}

function tryAutoApplyPendingUpdate() {
  if (!state.pendingUpdateBuild) return;
  const isBusy =
    state.callState.status !== "idle" ||
    voiceRec.recording ||
    $("composer-input").value.trim().length > 0 ||
    !$("modal-overlay").hidden;

  if (!isBusy) {
    toast("Updating Msg to latest version…", 1200);
    const targetBuild = state.pendingUpdateBuild;
    state.pendingUpdateBuild = null;
    setTimeout(() => applyUpdateNow(targetBuild), 900);
  } else {
    $("update-banner").hidden = false;
  }
}

async function checkForAppUpdate() {
  if (location.protocol === "file:") return;
  try {
    const res = await fetch(`./version.json?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    if (data?.build && Number(data.build) > APP_CONFIG.build) {
      state.pendingUpdateBuild = Number(data.build);
      tryAutoApplyPendingUpdate();
    }
  } catch {}
}

// ===================== Relay Subscriptions & Event Handling =====================

function getTag(ev, name) {
  const t = ev.tags?.find((x) => Array.isArray(x) && x[0] === name);
  return t ? t[1] : null;
}

function setupSubscriptions() {
  pool.clearSubscriptions();
  state.historyLoaded = false;

  const id = activeIdentity();
  const ns = APP_CONFIG.tagNamespace;

  pool.subscribe("msg-main", [
    { kinds: [APP_CONFIG.kindMessage], "#p": [id.pk], "#t": [ns], limit: 500 },
    { kinds: [APP_CONFIG.kindMessage], authors: [id.pk], "#t": [ns], limit: 500 }
  ], {
    onEvent: (ev) => handleIncomingEvent(ev),
    onEose: () => {
      if (!state.historyLoaded) {
        state.historyLoaded = true;
        applyPendingDeepLink();
        renderSidebar();
        renderTopbar();
        renderContextStrip();
        rebuildMessageStream(true);
      }
    }
  });

  pool.subscribe("msg-acct", [
    { kinds: [APP_CONFIG.kindMessage], authors: [id.pk], "#p": [id.pk], "#t": [APP_CONFIG.accountTag], limit: 5 }
  ], { onEvent: (ev) => handleAccountVaultEvent(ev) });

  pool.subscribe("msg-ephem", [
    { kinds: [APP_CONFIG.kindEphemeral], "#p": [id.pk] }
  ], { onEvent: (ev) => handleIncomingEphemeral(ev) });

  pool.subscribe("msg-lobby", [
    { kinds: [APP_CONFIG.kindEphemeral], "#t": [APP_CONFIG.lobbyTag] }
  ], { onEvent: (ev) => handleLobbyEvent(ev) });

  setupGroupSubscriptions();

  // Safety fallback so historyLoaded flips true even if slow relays delay EOSE
  setTimeout(() => {
    if (!state.historyLoaded) state.historyLoaded = true;
  }, 3500);
}

function setupGroupSubscriptions() {
  pool.unsubscribe("msg-groups");
  pool.unsubscribe("msg-groups-ephem");
  const groups = Object.values(getGroupsMap()).filter((g) => g?.id && g?.key);
  if (!groups.length) return;
  const tags = groups.map((g) => "5msg-g:" + g.id);
  pool.subscribe("msg-groups", [
    { kinds: [APP_CONFIG.kindMessage], "#t": tags, limit: 500 }
  ], { onEvent: (ev) => handleGroupEvent(ev) });
  pool.subscribe("msg-groups-ephem", [
    { kinds: [APP_CONFIG.kindEphemeral], "#t": tags }
  ], { onEvent: (ev) => handleGroupEphemeral(ev) });
}

async function publishGroupInviteToPeer(peerPk, grp) {
  const id = activeIdentity();
  if (!peerPk || peerPk === id.pk || !grp?.id || !grp?.key) return;
  try {
    const ct = await encryptPayload(id.sk, peerPk, {
      v: 2, type: "group_invite",
      group: { id: grp.id, name: grp.name, key: grp.key, createdBy: grp.createdBy, members: grp.members, createdAt: grp.createdAt },
      byName: id.name, ts: Date.now()
    });
    const ev = await createSignedEvent(id.sk, id.pk, APP_CONFIG.kindMessage, ct, [
      ["d", `5gi:${grp.id}:${peerPk.slice(0, 10)}`], ["p", peerPk], ["t", APP_CONFIG.tagNamespace]
    ]);
    await pool.publish(ev, { waitAck: false });
  } catch {}
}

async function handleGroupEvent(ev) {
  if (!(await verifyEventId(ev))) return;
  const gTag = ev.tags?.find((t) => Array.isArray(t) && t[0] === "t" && typeof t[1] === "string" && t[1].startsWith("5msg-g:"))?.[1];
  if (!gTag) return;
  const groupId = gTag.slice(7);
  const grp = getGroupsMap()[groupId];
  if (!grp?.key) return;

  let data;
  try { data = await decryptGroupPayload(grp.key, ev.content); } catch { return; }
  if (!data || typeof data !== "object") return;

  const id = activeIdentity();
  const isFromMe = ev.pubkey === id.pk;
  const key = ensureGroupThread(grp);

  if (ev.pubkey && !grp.members.includes(ev.pubkey)) {
    grp.members.push(ev.pubkey);
    if (state.mode === "admin") savePrefs(state.prefs); else saveGuestSession(state.guest);
  }
  if (data.senderName || data.senderAvatar) {
    const prev = state.profiles.get(ev.pubkey) || {};
    state.profiles.set(ev.pubkey, {
      ...prev,
      name: data.senderName || prev.name || "",
      bio: data.senderBio ?? prev.bio ?? "",
      avatar: data.senderAvatar ?? prev.avatar ?? null,
      updatedAt: Math.max(prev.updatedAt || 0, data.ts || ev.created_at * 1000)
    });
  }

  // Group Albums / Notes / Code / Reactions / Unsend / Messages
  if (data.type === "album" && data.albumId) {
    const amap = getOrCreateThreadAlbums(key);
    const alb = amap.get(data.albumId) || { id: data.albumId, name: data.name || "Album", byPk: ev.pubkey, byName: data.byName || peerDisplayName(ev.pubkey), ts: data.ts || ev.created_at * 1000, deleted: false, photos: new Map() };
    if (data.name) alb.name = data.name;
    if (data.deleted) alb.deleted = true;
    amap.set(data.albumId, alb);
    if (key === state.activeThreadKey) { updateChatViewCounts(); if (state.chatView === "albums") renderAlbumsView(); }
    return;
  }
  if (data.type === "album_photo" && data.albumId && data.photoId) {
    const amap = getOrCreateThreadAlbums(key);
    let alb = amap.get(data.albumId);
    if (!alb) { alb = { id: data.albumId, name: data.albumName || "Shared Album", byPk: ev.pubkey, byName: data.byName || peerDisplayName(ev.pubkey), ts: data.ts || ev.created_at * 1000, deleted: false, photos: new Map() }; amap.set(data.albumId, alb); }
    if (data.deleted) alb.photos.delete(data.photoId);
    else alb.photos.set(data.photoId, { id: data.photoId, media: data.media, caption: data.caption || "", byPk: ev.pubkey, byName: data.byName || peerDisplayName(ev.pubkey), ts: data.ts || ev.created_at * 1000 });
    if (key === state.activeThreadKey) { updateChatViewCounts(); if (state.chatView === "albums") renderAlbumsView(); }
    return;
  }
  if (data.type === "note" && data.noteId) {
    const nmap = getOrCreateThreadNotes(key);
    const note = nmap.get(data.noteId) || { id: data.noteId, title: "", body: "", media: null, byPk: ev.pubkey, byName: data.byName || peerDisplayName(ev.pubkey), ts: data.ts || ev.created_at * 1000, deleted: false, comments: new Map(), reactions: new Map() };
    if (data.deleted) note.deleted = true;
    else { note.title = data.title || ""; note.body = data.body || ""; if (data.media !== undefined) note.media = data.media; }
    nmap.set(data.noteId, note);
    if (key === state.activeThreadKey) { updateChatViewCounts(); if (state.chatView === "notes") renderNotesView(); }
    return;
  }
  if (data.type === "note_comment" && data.noteId && data.commentId) {
    const nmap = getOrCreateThreadNotes(key);
    let note = nmap.get(data.noteId);
    if (!note) { note = { id: data.noteId, title: "", body: "", media: null, byPk: ev.pubkey, byName: peerDisplayName(ev.pubkey), ts: data.ts || ev.created_at * 1000, deleted: false, comments: new Map(), reactions: new Map() }; nmap.set(data.noteId, note); }
    note.comments.set(data.commentId, { id: data.commentId, byPk: ev.pubkey, byName: data.byName || peerDisplayName(ev.pubkey), text: data.text || "", ts: data.ts || ev.created_at * 1000 });
    if (key === state.activeThreadKey && state.chatView === "notes") renderNotesView();
    return;
  }
  if (data.type === "note_react" && data.noteId) {
    const note = getOrCreateThreadNotes(key).get(data.noteId);
    if (note) {
      if (data.emoji) note.reactions.set(ev.pubkey, data.emoji);
      else note.reactions.delete(ev.pubkey);
      if (key === state.activeThreadKey && state.chatView === "notes") renderNotesView();
    }
    return;
  }
  if (data.type === "code_file" && data.fileId) {
    const proj = getOrCreateCodeProject(key);
    const prev = proj.files.get(data.fileId);
    const ts = data.ts || ev.created_at * 1000;
    if (!prev || ts >= (prev.updatedAt || 0)) {
      proj.files.set(data.fileId, { id: data.fileId, name: data.name || prev?.name || data.fileId, content: typeof data.content === "string" ? data.content : (prev?.content || ""), deleted: !!data.deleted, updatedAt: ts, byName: data.byName || peerDisplayName(ev.pubkey) });
      if (key === state.activeThreadKey) { if (!isFromMe) flashCodeLiveDot(); if (state.chatView === "code") syncRemoteCodeIntoEditor(proj, data.fileId, isFromMe); }
    }
    return;
  }
  if (data.type === "code_commit" && data.commitId) {
    const proj = getOrCreateCodeProject(key);
    proj.commits.set(data.commitId, { id: data.commitId, msg: data.msg || "Snapshot", byName: data.byName || peerDisplayName(ev.pubkey), ts: data.ts || ev.created_at * 1000, files: Array.isArray(data.files) ? data.files : [] });
    if (key === state.activeThreadKey && state.chatView === "code") renderCodeView();
    return;
  }
  if (data.type === "react" && data.msgId) {
    let rmap = state.reactions.get(data.msgId);
    if (!rmap) { rmap = new Map(); state.reactions.set(data.msgId, rmap); }
    if (data.emoji) rmap.set(ev.pubkey, data.emoji);
    else rmap.delete(ev.pubkey);
    patchMessageReactions(data.msgId);
    return;
  }
  if (data.type === "deleted" && data.id) {
    const existing = state.messagesByThread.get(key)?.get(data.id);
    if (existing) {
      if (!existing.unsent && (existing.text || existing.gif || existing.sticker || existing.game || existing.media)) {
        state.rescuedSnapshots.set(existing.id, { ...existing });
      }
      existing.unsent = true;
      existing.unsentBy = data.unsentBy || existing.senderName || peerDisplayName(ev.pubkey);
      existing.text = ""; existing.media = null; existing.gif = null; existing.sticker = null; existing.game = null;
      invalidateThreadSort(key);
      if (state.mode === "guest") persistLocalCache();
      scheduleUiSync({ sidebar: true, unread: true });
      if (key === state.activeThreadKey) {
        const el = dom.nodes.get(data.id);
        if (el) {
          const fresh = buildMessageElement(existing, { isGrouped: el.classList.contains("grouped"), hasNext: el.classList.contains("has-next"), animate: false });
          el.replaceWith(fresh);
          dom.nodes.set(data.id, fresh);
        }
      }
    }
    return;
  }
  if (data.type === "msg") {
    const ts = data.ts || ev.created_at * 1000;
    const msgId = data.id || ev.id;
    const kt = state.knownThreads.get(key);
    if (kt && ts > kt.updatedAt) kt.updatedAt = ts;
    let map = state.messagesByThread.get(key);
    if (!map) { map = new Map(); state.messagesByThread.set(key, map); }
    if (state.threadMeta.deletedForMe?.[msgId]) return;

    const prevMsg = map.get(msgId);
    const isFreshLive = !prevMsg && state.historyLoaded;
    const seq = prevMsg ? prevMsg.seq : assignMessageSeq(key, msgId, ts, isFreshLive);
    const msgObj = {
      id: msgId, eventId: ev.id, threadKey: key, fromPk: ev.pubkey,
      isAdmin: ev.pubkey === APP_CONFIG.adminPubkey,
      senderName: data.senderName || peerDisplayName(ev.pubkey),
      text: data.text || "", media: data.media || null, gif: data.gif || null,
      sticker: data.sticker || null, game: data.game || null,
      silent: !!data.silent, unsent: false, replyTo: data.replyTo || null,
      ts: prevMsg ? prevMsg.ts : ts, seq, editedAt: data.editedAt || prevMsg?.editedAt || null, status: "delivered"
    };
    map.set(msgId, msgObj);
    invalidateThreadSort(key);
    if (state.mode === "guest") persistLocalCache();

    if (isFreshLive && !isFromMe) {
      state.presence.set(ev.pubkey, Date.now());
      state.typing.delete(key);
      const nowMs = Date.now();
      if (Math.abs(nowMs - msgObj.ts) < 60_000 && !msgObj.silent && !state.threadMeta.muted[key] && (nowMs - state.lastReceiveToneAt > 500)) {
        state.lastReceiveToneAt = nowMs;
        sfx("receive");
      }
      if (key === state.activeThreadKey && document.visibilityState === "visible") {
        if (isNearBottom()) markThreadRead(key, true);
        else state.unreadWhileScrolled++;
      }
    }
    scheduleUiSync({ unread: true, sidebar: true, topbar: key === state.activeThreadKey });
    if (key === state.activeThreadKey) {
      renderTyping();
      if (prevMsg) patchMessageNode(msgObj);
      else if (state.historyLoaded && dom.threadKey === key) appendMessageSmooth(msgObj, { scrollIfNearBottom: true });
      else if (!state.historyLoaded) scheduleInitialStreamRender();
      if (state.inspectorOpen) renderInspector();
    }
  }
}

async function handleGroupEphemeral(ev) {
  const id = activeIdentity();
  if (!ev?.pubkey || ev.pubkey === id.pk) return;
  const gTag = ev.tags?.find((t) => Array.isArray(t) && t[0] === "t" && typeof t[1] === "string" && t[1].startsWith("5msg-g:"))?.[1];
  if (!gTag) return;
  const grp = getGroupsMap()[gTag.slice(7)];
  if (!grp?.key) return;
  let data;
  try { data = await decryptGroupPayload(grp.key, ev.content); } catch { return; }
  if (!data) return;
  const key = makeGroupThreadKey(grp.id);
  state.presence.set(ev.pubkey, Date.now());
  if (data.type === "typing") {
    if (data.state === "paused") state.typing.delete(key);
    else {
      state.typing.set(key, { name: data.name || peerDisplayName(ev.pubkey), kind: data.state === "recording" ? "recording" : "composing", untilMs: Date.now() + 4500 });
      setTimeout(() => { renderTyping(); scheduleUiSync({ topbar: true, sidebar: true }); }, 4650);
    }
    renderTyping();
    scheduleUiSync({ topbar: true, sidebar: true });
  } else if (data.type === "read") {
    let rmap = state.readReceipts.get(key);
    if (!rmap) { rmap = new Map(); state.readReceipts.set(key, rmap); }
    const prev = rmap.get(ev.pubkey) || 0;
    if ((data.upToTs || 0) > prev) {
      rmap.set(ev.pubkey, data.upToTs);
      if (key === state.activeThreadKey) patchAllSeenTicks(key);
    }
  } else if (data.type === "code_sync" && data.fileId) {
    const proj = getOrCreateCodeProject(key);
    const prev = proj.files.get(data.fileId);
    proj.files.set(data.fileId, { id: data.fileId, name: data.name || prev?.name || data.fileId, content: typeof data.content === "string" ? data.content : (prev?.content || ""), deleted: false, updatedAt: data.ts || Date.now(), byName: data.byName || peerDisplayName(ev.pubkey) });
    proj.peerCursor = { name: data.byName || data.name || peerDisplayName(ev.pubkey), file: data.fileName || data.fileId, line: Number(data.line) || 1, untilMs: Date.now() + 5000 };
    if (key === state.activeThreadKey) {
      flashCodeLiveDot();
      if (state.chatView === "code") { syncRemoteCodeIntoEditor(proj, data.fileId, false); updateCodeCollabPill(proj); }
    }
  }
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
    bannerColor: data.bannerColor || "",
    bannerData: data.bannerData || "",
    lastSeen: Date.now()
  };
  state.onlineLobby.set(ev.pubkey, entry);
  state.presence.set(ev.pubkey, Date.now());

  const prev = state.profiles.get(ev.pubkey) || {};
  state.profiles.set(ev.pubkey, {
    ...prev,
    name: entry.name || prev.name,
    bio: entry.bio ?? prev.bio,
    avatar: entry.avatar ?? prev.avatar,
    bannerColor: entry.bannerColor || prev.bannerColor || "",
    bannerData: entry.bannerData || prev.bannerData || "",
    updatedAt: Math.max(prev.updatedAt || 0, Date.now())
  });

  scheduleUiSync({ online: true, sidebar: true, topbar: true });
  if (state.hubOpen && state.hubTab === "online") renderHubItems();
}

async function broadcastLobbyPresence() {
  if (state.prefs.invisible) return;
  const id = activeIdentity();
  const body = JSON.stringify({
    v: 2, type: "lobby",
    name: id.name.slice(0, 36),
    bio: (id.bio || "").slice(0, 120),
    avatar: serializeAvatarForNetwork(id.profileObj),
    bannerColor: id.bannerColor || "",
    bannerData: (id.bannerData && id.bannerData.length < 18000) ? id.bannerData : "",
    ts: Date.now()
  });
  try {
    const ev = await createSignedEvent(id.sk, id.pk, APP_CONFIG.kindEphemeral, body, [["t", APP_CONFIG.lobbyTag]]);
    await pool.publish(ev, { waitAck: false });
  } catch {}
}

let vaultSyncTimer = null;
function scheduleVaultSync() {
  if (vaultSyncTimer) clearTimeout(vaultSyncTimer);
  vaultSyncTimer = setTimeout(() => { vaultSyncTimer = null; syncAccountVault(); }, 600);
}

async function syncAccountVault() {
  const id = activeIdentity();
  const snapshot = {
    v: 2,
    name: id.name, bio: id.bio,
    bannerColor: id.bannerColor || "", bannerData: id.bannerData || "",
    avatarType: id.profileObj.avatarType, avatarColor: id.profileObj.avatarColor,
    avatarEmoji: id.profileObj.avatarEmoji, avatarUrl: id.profileObj.avatarUrl, avatarData: id.profileObj.avatarData,
    friends: getFriendsMap(),
    groups: getGroupsMap(),
    savedMessages: state.guest.savedMessages || [],
    pinned: state.threadMeta.pinned,
    titles: state.threadMeta.titles,
    deletedForMe: state.threadMeta.deletedForMe || {},
    deletedForMeClearedAt: state.threadMeta.deletedForMeClearedAt || 0,
    prefs: {
      theme: state.prefs.theme,
      density: state.prefs.density,
      sound: state.prefs.sound,
      soundPack: state.prefs.soundPack || "auto",
      privacyBlur: !!state.prefs.privacyBlur,
      stealthTitle: !!state.prefs.stealthTitle,
      enterToSend: state.prefs.enterToSend !== false,
      notifyDiscord: state.prefs.notifyDiscord !== false,
      silentDefault: !!state.prefs.silentDefault,
      minimalMode: !!state.prefs.minimalMode,
      invisible: !!state.prefs.invisible,
      prefsUpdatedAt: state.prefs.prefsUpdatedAt || Date.now()
    },
    ts: Date.now()
  };
  try {
    const ct = await encryptPayload(id.sk, id.pk, snapshot);
    const ev = await createSignedEvent(id.sk, id.pk, APP_CONFIG.kindMessage, ct, [
      ["d", "5m:acct-v2"], ["p", id.pk], ["t", APP_CONFIG.accountTag]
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

  // Restore synced customization prefs ONLY if vault copy is strictly newer than local!
  if (snap.prefs && (snap.prefs.prefsUpdatedAt || 0) > (state.prefs.prefsUpdatedAt || 0)) {
    const nextPrefs = { ...state.prefs, ...snap.prefs };
    if (!THEMES.some((t) => t.id === nextPrefs.theme)) nextPrefs.theme = state.prefs.theme || "obsidian";
    state.prefs = nextPrefs;
    savePrefs(state.prefs);
    applyPrefsToDom();
    renderFooter();
    updateHubRightPane();
  }

  let addedGroup = false;
  if (state.mode === "guest") {
    if (snap.name && !state.guest.name) state.guest.name = snap.name;
    if (snap.bio && !state.guest.bio) state.guest.bio = snap.bio;
    if (snap.bannerColor && !state.guest.bannerColor) state.guest.bannerColor = snap.bannerColor;
    if (snap.bannerData && !state.guest.bannerData) state.guest.bannerData = snap.bannerData;
    if (snap.avatarType && !state.guest.customized) {
      Object.assign(state.guest, {
        avatarType: snap.avatarType, avatarColor: snap.avatarColor || state.guest.avatarColor,
        avatarEmoji: snap.avatarEmoji || "", avatarUrl: snap.avatarUrl || "",
        avatarData: snap.avatarData || "", customized: true
      });
    }
    state.guest.friends = { ...(snap.friends || {}), ...(state.guest.friends || {}) };
    if (snap.groups) {
      for (const [gid, g] of Object.entries(snap.groups)) {
        if (!state.guest.groups?.[gid] && g?.id && g?.key) {
          state.guest.groups = state.guest.groups || {};
          state.guest.groups[gid] = g;
          ensureGroupThread(g);
          addedGroup = true;
        }
      }
    }
    if (Array.isArray(snap.savedMessages) && snap.savedMessages.length) {
      const merged = new Map();
      for (const m of [...snap.savedMessages, ...(state.guest.savedMessages || [])]) merged.set(m.id, m);
      state.guest.savedMessages = Array.from(merged.values()).sort((a, b) => b.savedAt - a.savedAt);
    }
    saveGuestSession(state.guest);
  } else {
    state.prefs.adminFriends = { ...(snap.friends || {}), ...(state.prefs.adminFriends || {}) };
    if (snap.bannerColor && !state.prefs.adminBannerColor) state.prefs.adminBannerColor = snap.bannerColor;
    if (snap.bannerData && !state.prefs.adminBannerData) state.prefs.adminBannerData = snap.bannerData;
    if (snap.groups) {
      state.prefs.adminGroups = state.prefs.adminGroups || {};
      for (const [gid, g] of Object.entries(snap.groups)) {
        if (!state.prefs.adminGroups[gid] && g?.id && g?.key) {
          state.prefs.adminGroups[gid] = g;
          ensureGroupThread(g);
          addedGroup = true;
        }
      }
    }
    savePrefs(state.prefs);
  }
  if (addedGroup) setupGroupSubscriptions();
  state.threadMeta.pinned = { ...(snap.pinned || {}), ...state.threadMeta.pinned };
  state.threadMeta.titles = { ...(snap.titles || {}), ...state.threadMeta.titles };
  const localClearAt = state.threadMeta.deletedForMeClearedAt || 0;
  const vaultClearAt = snap.deletedForMeClearedAt || 0;
  if (vaultClearAt > localClearAt) {
    state.threadMeta.deletedForMe = { ...(snap.deletedForMe || {}) };
    state.threadMeta.deletedForMeClearedAt = vaultClearAt;
  } else if (!localClearAt || (snap.ts || 0) > localClearAt) {
    state.threadMeta.deletedForMe = { ...(snap.deletedForMe || {}), ...(state.threadMeta.deletedForMe || {}) };
  }
  saveThreadMeta(state.threadMeta);
  scheduleUiSync({ sidebar: true, online: true, topbar: true });
}

function getOrCreateThreadAlbums(threadKey) {
  let map = state.albumsByThread.get(threadKey);
  if (!map) { map = new Map(); state.albumsByThread.set(threadKey, map); }
  return map;
}
function getOrCreateThreadNotes(threadKey) {
  let map = state.notesByThread.get(threadKey);
  if (!map) { map = new Map(); state.notesByThread.set(threadKey, map); }
  return map;
}
function getOrCreateCodeProject(threadKey) {
  let proj = state.codeProjects.get(threadKey);
  if (!proj) { proj = createStarterProject(); state.codeProjects.set(threadKey, proj); }
  return proj;
}
function describeMessagePreview(m) {
  if (!m) return "";
  if (m.unsent) return "Message unsent";
  if (m.text) return m.text;
  if (m.gif) return m.gif.title ? `[GIF: ${m.gif.title}]` : "[GIF]";
  if (m.sticker) {
    if (m.sticker.mode === "collage") return "[Sticker Collage]";
    return m.sticker.title ? `[Sticker: ${m.sticker.title}]` : "[Sticker]";
  }
  if (m.game) return `[Game: ${m.game.name || "Invite"}]`;
  if (m.media) return `[${m.media.kind || "media"}]`;
  return "";
}
function countReadByPeers(threadKey, msgTs) {
  const rmap = state.readReceipts.get(threadKey);
  if (!rmap) return 0;
  let n = 0;
  for (const upTo of rmap.values()) {
    if (upTo >= msgTs) n++;
  }
  return n;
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

  const isSelfKeep = (peerPk === id.pk && ev.pubkey === id.pk);

  let data;
  try { data = await decryptPayload(id.sk, peerPk, ev.content); } catch { return; }
  if (!data || typeof data !== "object") return;
  if (isSelfKeep && data.threadId !== "keep") return;

  // Peer-triggered instant auto-update if peer is already on a newer Msg build!
  if (data.vBuild && Number(data.vBuild) > APP_CONFIG.build && !state.pendingUpdateBuild) {
    checkForAppUpdate();
  }

  const isFromMe = ev.pubkey === id.pk;

  if (data.type === "group_invite" && data.group?.id && data.group?.key) {
    const existed = !!getGroupsMap()[data.group.id];
    saveGroup(data.group);
    if (!existed && state.historyLoaded && !isFromMe) {
      sfx("receive");
      toast(`Added to group "${data.group.name || "Group Chat"}"`);
    }
    return;
  }

  if (data.type === "profile") {
    const prev = state.profiles.get(ev.pubkey) || {};
    const updatedAt = data.ts || ev.created_at * 1000;
    if (!prev.updatedAt || updatedAt >= prev.updatedAt) {
      state.profiles.set(ev.pubkey, {
        name: data.name || prev.name || "",
        bio: data.bio ?? prev.bio ?? "",
        avatar: data.avatar ?? prev.avatar ?? null,
        bannerColor: data.bannerColor ?? prev.bannerColor ?? "",
        bannerData: data.bannerData ?? prev.bannerData ?? "",
        meta: state.mode === "admin" ? (data.meta || prev.meta || null) : null,
        updatedAt
      });
      scheduleUiSync({ sidebar: true, topbar: true, context: true });
      if (state.inspectorOpen) renderInspector();
    }
    return;
  }

  // ---- Per-Chat Albums Events ----
  if (data.type === "album" && data.albumId) {
    const key = makeThreadKey(peerPk, data.threadId || "main");
    const amap = getOrCreateThreadAlbums(key);
    const prev = amap.get(data.albumId);
    const alb = prev || { id: data.albumId, name: data.name || "Album", byPk: ev.pubkey, byName: data.byName || peerDisplayName(ev.pubkey), ts: data.ts || ev.created_at * 1000, deleted: false, photos: new Map() };
    if (data.name) alb.name = data.name;
    if (data.deleted) alb.deleted = true;
    amap.set(data.albumId, alb);
    if (key === state.activeThreadKey) { updateChatViewCounts(); if (state.chatView === "albums") renderAlbumsView(); }
    return;
  }
  if (data.type === "album_photo" && data.albumId && data.photoId) {
    const key = makeThreadKey(peerPk, data.threadId || "main");
    const amap = getOrCreateThreadAlbums(key);
    let alb = amap.get(data.albumId);
    if (!alb) {
      alb = { id: data.albumId, name: data.albumName || "Shared Album", byPk: ev.pubkey, byName: data.byName || peerDisplayName(ev.pubkey), ts: data.ts || ev.created_at * 1000, deleted: false, photos: new Map() };
      amap.set(data.albumId, alb);
    }
    if (data.deleted) alb.photos.delete(data.photoId);
    else alb.photos.set(data.photoId, { id: data.photoId, media: data.media, caption: data.caption || "", byPk: ev.pubkey, byName: data.byName || peerDisplayName(ev.pubkey), ts: data.ts || ev.created_at * 1000 });
    if (key === state.activeThreadKey) { updateChatViewCounts(); if (state.chatView === "albums") renderAlbumsView(); }
    return;
  }

  // ---- Per-Chat Bulletin Notes Events ----
  if (data.type === "note" && data.noteId) {
    const key = makeThreadKey(peerPk, data.threadId || "main");
    const nmap = getOrCreateThreadNotes(key);
    const prev = nmap.get(data.noteId);
    const note = prev || { id: data.noteId, title: "", body: "", media: null, byPk: ev.pubkey, byName: data.byName || peerDisplayName(ev.pubkey), ts: data.ts || ev.created_at * 1000, deleted: false, comments: new Map(), reactions: new Map() };
    if (data.deleted) note.deleted = true;
    else {
      note.title = data.title || "";
      note.body = data.body || "";
      if (data.media !== undefined) note.media = data.media;
    }
    nmap.set(data.noteId, note);
    if (key === state.activeThreadKey) { updateChatViewCounts(); if (state.chatView === "notes") renderNotesView(); }
    return;
  }
  if (data.type === "note_comment" && data.noteId && data.commentId) {
    const key = makeThreadKey(peerPk, data.threadId || "main");
    const nmap = getOrCreateThreadNotes(key);
    let note = nmap.get(data.noteId);
    if (!note) {
      note = { id: data.noteId, title: "", body: "", media: null, byPk: ev.pubkey, byName: peerDisplayName(ev.pubkey), ts: data.ts || ev.created_at * 1000, deleted: false, comments: new Map(), reactions: new Map() };
      nmap.set(data.noteId, note);
    }
    note.comments.set(data.commentId, { id: data.commentId, byPk: ev.pubkey, byName: data.byName || peerDisplayName(ev.pubkey), text: data.text || "", ts: data.ts || ev.created_at * 1000 });
    if (key === state.activeThreadKey && state.chatView === "notes") renderNotesView();
    return;
  }
  if (data.type === "note_react" && data.noteId) {
    const key = makeThreadKey(peerPk, data.threadId || "main");
    const note = getOrCreateThreadNotes(key).get(data.noteId);
    if (note) {
      if (data.emoji) note.reactions.set(ev.pubkey, data.emoji);
      else note.reactions.delete(ev.pubkey);
      if (key === state.activeThreadKey && state.chatView === "notes") renderNotesView();
    }
    return;
  }

  // ---- Multiplayer Collaborative Code Workspace Events ----
  if (data.type === "code_file" && data.fileId) {
    const key = isSelfKeep ? getKeepThreadKey() : makeThreadKey(peerPk, data.threadId || "main");
    const proj = getOrCreateCodeProject(key);
    const prev = proj.files.get(data.fileId);
    const ts = data.ts || ev.created_at * 1000;
    if (!prev || ts >= (prev.updatedAt || 0)) {
      proj.files.set(data.fileId, {
        id: data.fileId,
        name: data.name || prev?.name || data.fileId,
        content: typeof data.content === "string" ? data.content : (prev?.content || ""),
        deleted: !!data.deleted,
        updatedAt: ts,
        byName: data.byName || peerDisplayName(ev.pubkey)
      });
      if (key === state.activeThreadKey) {
        if (!isFromMe) flashCodeLiveDot();
        if (state.chatView === "code") syncRemoteCodeIntoEditor(proj, data.fileId, isFromMe);
      }
    }
    return;
  }
  if (data.type === "code_commit" && data.commitId) {
    const key = isSelfKeep ? getKeepThreadKey() : makeThreadKey(peerPk, data.threadId || "main");
    const proj = getOrCreateCodeProject(key);
    proj.commits.set(data.commitId, {
      id: data.commitId,
      msg: data.msg || "Snapshot",
      byName: data.byName || peerDisplayName(ev.pubkey),
      ts: data.ts || ev.created_at * 1000,
      files: Array.isArray(data.files) ? data.files : []
    });
    if (key === state.activeThreadKey && state.chatView === "code") renderCodeView();
    return;
  }

  if (data.type === "react" && data.msgId) {
    let rmap = state.reactions.get(data.msgId);
    if (!rmap) { rmap = new Map(); state.reactions.set(data.msgId, rmap); }
    if (data.emoji) rmap.set(ev.pubkey, data.emoji);
    else rmap.delete(ev.pubkey);
    patchMessageReactions(data.msgId);
    return;
  }

  // LINE-style True Unsend (wipes content for everyone, shows subtle unsent pill!)
  if (data.type === "deleted" && data.id) {
    const key = makeThreadKey(peerPk, data.threadId || "main");
    const map = state.messagesByThread.get(key);
    const existing = map?.get(data.id);
    if (existing) {
      if (!existing.unsent && (existing.text || existing.gif || existing.sticker || existing.game || existing.media)) {
        state.rescuedSnapshots.set(existing.id, { ...existing });
      }
      existing.unsent = true;
      existing.unsentBy = data.unsentBy || existing.senderName || peerDisplayName(ev.pubkey);
      existing.text = "";
      existing.media = null;
      existing.gif = null;
      existing.sticker = null;
      existing.game = null;
      invalidateThreadSort(key);
      if (state.mode === "guest") persistLocalCache();
      scheduleUiSync({ sidebar: true, unread: true });
      if (key === state.activeThreadKey) {
        const el = dom.nodes.get(data.id);
        if (el) {
          const fresh = buildMessageElement(existing, { isGrouped: el.classList.contains("grouped"), hasNext: el.classList.contains("has-next"), animate: false });
          el.replaceWith(fresh);
          dom.nodes.set(data.id, fresh);
        }
      }
    }
    return;
  }

  if (data.type === "msg") {
    const threadId = data.threadId || "main";
    const ts = data.ts || ev.created_at * 1000;
    const key = isSelfKeep ? getKeepThreadKey() : ensureKnownThread(peerPk, threadId, data.threadTitle, ts);

    if (!isSelfKeep && (data.meta || data.senderName || data.senderAvatar)) {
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
    // Keep passive snapshot even if another relay also sends a deleted event or message is hidden locally!
    if (data.text || data.gif || data.sticker || data.game || data.media) {
      state.rescuedSnapshots.set(msgId, {
        id: msgId, threadKey: key, fromPk: ev.pubkey,
        senderName: data.senderName || peerDisplayName(ev.pubkey),
        text: data.text || "", media: data.media || null,
        gif: data.gif || null, sticker: data.sticker || null, game: data.game || null,
        replyTo: data.replyTo || null, ts
      });
    }
    // Skip messages the user explicitly chose "Delete for Me" on
    if (state.threadMeta.deletedForMe?.[msgId]) return;

    const prevMsg = map.get(msgId);
    const isFreshLive = !prevMsg && state.historyLoaded;

    let media = data.media || null;
    if (!media && data.image) {
      media = { kind: "image", mime: "image/webp", inlineData: data.image, encrypted: true };
    }

    const seq = prevMsg ? prevMsg.seq : assignMessageSeq(key, msgId, ts, isFreshLive);

    const msgObj = {
      id: msgId,
      eventId: ev.id,
      threadKey: key,
      fromPk: ev.pubkey,
      isAdmin: ev.pubkey === APP_CONFIG.adminPubkey,
      senderName: data.senderName || peerDisplayName(ev.pubkey),
      text: data.text || "",
      media,
      gif: data.gif || null,
      sticker: data.sticker || null,
      game: data.game || null,
      silent: !!data.silent,
      unsent: false,
      replyTo: data.replyTo || null,
      ts: prevMsg ? prevMsg.ts : ts,
      seq,
      editedAt: data.editedAt || prevMsg?.editedAt || null,
      status: "delivered"
    };
    map.set(msgId, msgObj);
    invalidateThreadSort(key);

    if (state.mode === "guest") persistLocalCache();
    if (state.mode === "admin" && !state.activeThreadKey && state.pendingDeepLink) {
      applyPendingDeepLink();
    }

    if (isFreshLive && !isFromMe) {
      state.presence.set(ev.pubkey, Date.now());
      // Clear peer typing immediately when their message lands!
      state.typing.delete(key);
      // Anti-spam guard: ONLY play receive sound for genuinely recent live messages (<60s old) with 500ms cooldown!
      const nowMs = Date.now();
      const isTrulyRecent = Math.abs(nowMs - msgObj.ts) < 60_000;
      if (isTrulyRecent && !msgObj.silent && !state.threadMeta.muted[key] && (nowMs - state.lastReceiveToneAt > 500)) {
        state.lastReceiveToneAt = nowMs;
        sfx("receive");
      }
      if (key === state.activeThreadKey && document.visibilityState === "visible") {
        if (isNearBottom()) markThreadRead(key, true);
        else state.unreadWhileScrolled++;
      }
    }

    scheduleUiSync({ unread: true, sidebar: true, topbar: key === state.activeThreadKey, context: key === state.activeThreadKey });

    if (key === state.activeThreadKey) {
      renderTyping();
      if (prevMsg) {
        // Patch ONLY this single message in place — ZERO flicker!
        patchMessageNode(msgObj);
      } else if (state.historyLoaded && dom.threadKey === key) {
        // Append smoothly with GPU entrance + rAF glide — ZERO full-list re-render, ZERO flick!
        appendMessageSmooth(msgObj, { scrollIfNearBottom: true });
      } else if (!state.historyLoaded) {
        // Batch initial history cleanly until EOSE
        scheduleInitialStreamRender();
      }
      if (state.inspectorOpen) renderInspector();
    }
  }
}

let initialRenderTimer = null;
function scheduleInitialStreamRender() {
  if (initialRenderTimer) return;
  initialRenderTimer = setTimeout(() => {
    initialRenderTimer = null;
    rebuildMessageStream(true);
  }, 80);
}

async function handleIncomingEphemeral(ev) {
  const id = activeIdentity();
  if (ev.pubkey === id.pk) return;
  if (getTag(ev, "t") === APP_CONFIG.lobbyTag) return;

  let data;
  try { data = await decryptPayload(id.sk, ev.pubkey, ev.content); } catch { return; }
  if (!data) return;

  state.presence.set(ev.pubkey, Date.now());

  if (data.type && data.type.startsWith("call-")) {
    await callMgr.handleSignal(ev.pubkey, data.name || peerDisplayName(ev.pubkey), data);
    return;
  }

  if (data.type === "typing" && data.threadId) {
    const key = makeThreadKey(ev.pubkey, data.threadId);
    if (data.state === "paused") {
      state.typing.delete(key);
    } else {
      const kind = data.state === "recording" ? "recording" : "composing";
      state.typing.set(key, { name: data.name || peerDisplayName(ev.pubkey), kind, untilMs: Date.now() + 4500 });
      setTimeout(() => { renderTyping(); scheduleUiSync({ topbar: true, sidebar: true }); }, 4650);
    }
    renderTyping();
    scheduleUiSync({ topbar: true, sidebar: true });
  } else if (data.type === "read" && data.threadId) {
    const key = makeThreadKey(ev.pubkey, data.threadId);
    let rmap = state.readReceipts.get(key);
    if (!rmap) { rmap = new Map(); state.readReceipts.set(key, rmap); }
    const prev = rmap.get(ev.pubkey) || 0;
    if ((data.upToTs || 0) > prev) {
      rmap.set(ev.pubkey, data.upToTs);
      if (key === state.activeThreadKey) patchAllSeenTicks(key);
    }
  } else if (data.type === "code_sync" && data.threadId && data.fileId) {
    const key = makeThreadKey(ev.pubkey, data.threadId);
    const proj = getOrCreateCodeProject(key);
    const prev = proj.files.get(data.fileId);
    proj.files.set(data.fileId, {
      id: data.fileId,
      name: data.name || prev?.name || data.fileId,
      content: typeof data.content === "string" ? data.content : (prev?.content || ""),
      deleted: false,
      updatedAt: data.ts || Date.now(),
      byName: data.name ? (data.byName || peerDisplayName(ev.pubkey)) : peerDisplayName(ev.pubkey)
    });
    proj.peerCursor = {
      name: data.byName || data.name || peerDisplayName(ev.pubkey),
      file: data.fileName || data.fileId,
      line: Number(data.line) || 1,
      untilMs: Date.now() + 5000
    };
    if (key === state.activeThreadKey) {
      flashCodeLiveDot();
      if (state.chatView === "code") {
        syncRemoteCodeIntoEditor(proj, data.fileId, false);
        updateCodeCollabPill(proj);
      }
    }
  } else if (data.type === "ping") {
    scheduleUiSync({ sidebar: true, topbar: true, context: true });
  }
}

async function publishProfileTo(targetPk) {
  const id = activeIdentity();
  const isTargetAdmin = targetPk === APP_CONFIG.adminPubkey && state.mode === "guest";
  const payload = {
    v: 2, type: "profile",
    name: id.name, bio: id.bio || "",
    avatar: serializeAvatarForNetwork(id.profileObj),
    bannerColor: id.bannerColor || "",
    bannerData: (id.bannerData && id.bannerData.length < 24000) ? id.bannerData : "",
    meta: isTargetAdmin ? (state.visitorMeta || null) : null,
    ts: Date.now()
  };
  const ct = await encryptPayload(id.sk, targetPk, payload);
  const ev = await createSignedEvent(id.sk, id.pk, APP_CONFIG.kindMessage, ct, [
    ["d", "5p:profile"], ["p", targetPk], ["t", APP_CONFIG.tagNamespace]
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
  if (isGroupThread(threadKey)) {
    const grp = getGroupByThreadKey(threadKey);
    if (!grp?.key) return;
    const id = activeIdentity();
    try {
      const ct = await encryptGroupPayload(grp.key, { ...body, name: id.name, ts: Date.now() });
      const ev = await createSignedEvent(id.sk, id.pk, APP_CONFIG.kindEphemeral, ct, [["t", "5msg-g:" + grp.id]]);
      await pool.publish(ev, { waitAck: false });
    } catch {}
    return;
  }
  const { peerPk, threadId } = parseThreadKey(threadKey);
  await sendDirectEphemeral(peerPk, { ...body, threadId });
}

// ===================== Instant 0ms Sending, Editing, Unsending, Reactions =====================

async function buildEncryptedThreadEvent(threadKey, dTag, payloadObj) {
  const id = activeIdentity();
  if (isGroupThread(threadKey)) {
    const grp = getGroupByThreadKey(threadKey);
    if (!grp?.key) throw new Error("Missing group key");
    const ct = await encryptGroupPayload(grp.key, payloadObj);
    return createSignedEvent(id.sk, id.pk, APP_CONFIG.kindMessage, ct, [
      ["d", dTag], ["t", "5msg-g:" + grp.id]
    ]);
  }
  const { peerPk } = parseThreadKey(threadKey);
  const ct = await encryptPayload(id.sk, peerPk, payloadObj);
  return createSignedEvent(id.sk, id.pk, APP_CONFIG.kindMessage, ct, [
    ["d", dTag], ["p", peerPk], ["t", APP_CONFIG.tagNamespace]
  ]);
}

async function sendMessage(rawText, overrideMedia = null, opts = {}) {
  closeShortcodePopup();
  closeEmojiPicker();
  hideStickerSuggest();

  const text = replaceCompletedShortcodes((rawText ?? $("composer-input").value).trim());

  // Slash command: /games opens real multiplayer games & Lichess match launcher!
  if (!overrideMedia && !opts.gif && !opts.sticker && !opts.game && /^\/(games?|chess|play)\b/i.test(text)) {
    $("composer-input").value = "";
    autoResizeComposer(true);
    updateSendButton();
    openGamesModal();
    return;
  }

  if (state.editingMsg && !overrideMedia && !opts.gif && !opts.sticker && !opts.game) {
    const edit = state.editingMsg;
    if (!text) { cancelEdit(); return; }
    await commitEditMessage(edit.threadKey, edit.id, text);
    return;
  }

  const pendingFile = state.pendingFile;
  if (!text && !pendingFile && !overrideMedia && !opts.gif && !opts.sticker && !opts.game) return;
  if (state.uploadingMedia) return;

  if (!state.activeThreadKey) {
    if (state.mode === "guest") createNewAdminThread();
    else { toast("Select a conversation first"); return; }
  }

  const key = state.activeThreadKey;
  const { peerPk, threadId, isGroup } = parseThreadKey(key);
  const isKeep = isKeepThread(key);
  const id = activeIdentity();
  const msgId = randomId(16);
  const ts = Date.now();
  const isSilent = typeof opts.silent === "boolean" ? opts.silent : !!state.prefs.silentDefault;

  let threadTitle = getThreadTitle(key);
  if (!isKeep && !isGroup && state.mode === "guest" && peerPk === APP_CONFIG.adminPubkey && threadTitle.startsWith("Direct with ")) {
    const auto = (text || pendingFile?.name || (opts.game ? opts.game.name : (opts.gif ? (opts.gif.title || "GIF") : (opts.sticker ? (opts.sticker.title || "Sticker") : "Media")))).replace(/\s+/g, " ").trim().slice(0, 42);
    threadTitle = auto;
    const localT = state.guest.threads.find((t) => t.id === threadId);
    if (localT) { localT.title = auto; saveGuestSession(state.guest); }
    const kt = state.knownThreads.get(key);
    if (kt) kt.title = auto;
  }

  const replyTo = state.replyTarget ? { ...state.replyTarget } : null;

  let preparedMedia = overrideMedia;
  if (pendingFile && !preparedMedia && !opts.gif && !opts.sticker && !opts.game) {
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

  // Clear composer & thread draft immediately (optimistic UI — 0ms latency!)
  if (rawText === undefined || rawText === null) $("composer-input").value = "";
  else if (!opts.gif && !opts.sticker && !opts.game) $("composer-input").value = "";
  state.drafts.delete(key);
  state.unreadDividerBeforeId = null;
  $("message-stream").querySelector(".unread-divider")?.remove();
  autoResizeComposer(true);
  state.replyTarget = null;
  if (!opts.gif && !opts.sticker && !opts.game) clearPendingFile();
  renderStaging();
  updateSendButton();

  if (isGroup) {
    const kt = state.knownThreads.get(key);
    if (kt) kt.updatedAt = ts;
  } else {
    ensureKnownThread(peerPk, threadId, threadTitle, ts);
  }
  let map = state.messagesByThread.get(key);
  if (!map) { map = new Map(); state.messagesByThread.set(key, map); }

  const seq = assignMessageSeq(key, msgId, ts, true);

  const msgObj = {
    id: msgId,
    threadKey: key,
    fromPk: id.pk,
    isAdmin: state.mode === "admin",
    senderName: id.name,
    text,
    media: preparedMedia,
    gif: opts.gif || null,
    sticker: opts.sticker || null,
    game: opts.game || null,
    silent: isSilent,
    unsent: false,
    replyTo,
    ts,
    seq,
    status: "sending"
  };
  map.set(msgId, msgObj);
  invalidateThreadSort(key);
  state.threadMeta.lastRead[key] = ts;
  saveThreadMeta(state.threadMeta);
  if (state.mode === "guest") persistLocalCache();

  if (!isSilent) sfx("send");
  else toast("Sent silently (no alert)", 1600);
  scheduleUiSync({ sidebar: true });
  appendMessageSmooth(msgObj, { forceScroll: true });

  if (!isKeep && Date.now() - state.lastTypingSentAt < 4500) {
    state.lastTypingSentAt = 0;
    sendThreadEphemeral(key, { type: "typing", state: "paused" });
  }

  const isToAdmin = !isKeep && !isGroup && state.mode === "guest" && peerPk === APP_CONFIG.adminPubkey;
  const cachedMeta = isToAdmin ? state.visitorMeta : null;

  const payload = {
    v: 2, vBuild: APP_CONFIG.build, type: "msg", id: msgId, threadId, threadTitle,
    senderName: id.name, senderBio: id.bio || "",
    senderAvatar: isGroup ? serializeAvatarForNetwork(id.profileObj) : undefined,
    text, media: preparedMedia, gif: opts.gif || null, sticker: opts.sticker || null, game: opts.game || null,
    silent: isSilent, replyTo,
    meta: cachedMeta,
    ts
  };

  let signedEvent = null;
  try {
    signedEvent = await buildEncryptedThreadEvent(key, "5m:" + msgId, payload);

    const pubPromise = pool.publish(signedEvent, { waitAck: true, timeoutMs: 4500 });

    if (!isKeep && !isGroup) {
      const syncSig = `${id.pk}:${id.name}:${id.bio}:${id.bannerColor}:${id.bannerData?.length || 0}:${serializeAvatarForNetwork(id.profileObj)}:${peerPk}`;
      if (!state.syncedProfilesTo.has(syncSig)) {
        state.syncedProfilesTo.add(syncSig);
        publishProfileTo(peerPk).catch(() => {});
      }
    }

    if (isToAdmin && state.prefs.notifyDiscord && !isSilent) {
      (async () => {
        const meta = state.visitorMeta || await collectVisitorMeta();
        state.visitorMeta = meta;
        await sendDiscordNotification({
          guestPubkey: id.pk, threadId, threadTitle,
          senderName: id.name, avatar: serializeAvatarForNetwork(state.guest),
          text: describeMessagePreview(msgObj),
          media: preparedMedia, replyTo, meta
        });
      })().catch(() => {});
    }

    const pubRes = await pubPromise;
    if (pubRes.ok) {
      state.retryOutbox.delete(msgId);
      msgObj.status = "delivered";
    } else {
      msgObj.status = "failed";
      state.retryOutbox.set(msgId, { event: signedEvent, msgObj, retries: 0 });
    }
    if (state.mode === "guest") persistLocalCache();
    patchMessageNode(msgObj);
  } catch (err) {
    console.error("Send failed:", err);
    msgObj.status = "failed";
    if (signedEvent) state.retryOutbox.set(msgId, { event: signedEvent, msgObj, retries: 0 });
    patchMessageNode(msgObj);
    toast("Failed to send — will retry automatically");
  }
}

async function retryMessageSend(msgId, isAuto = false) {
  const entry = state.retryOutbox.get(msgId);
  if (!entry) return;
  if (isAuto && entry.retries >= 5) return;
  if (entry.inFlight) return;
  entry.inFlight = true;
  entry.retries++;
  entry.msgObj.status = "sending";
  patchMessageNode(entry.msgObj);
  try {
    const res = await pool.publish(entry.event, { waitAck: true, timeoutMs: 4500 });
    entry.inFlight = false;
    if (res.ok) {
      state.retryOutbox.delete(msgId);
      entry.msgObj.status = "delivered";
      if (state.mode === "guest") persistLocalCache();
      patchMessageNode(entry.msgObj);
      if (!isAuto) toast("Message delivered");
    } else {
      entry.msgObj.status = "failed";
      patchMessageNode(entry.msgObj);
    }
  } catch {
    entry.inFlight = false;
    entry.msgObj.status = "failed";
    patchMessageNode(entry.msgObj);
  }
}

function flushRetryOutbox() {
  if (!state.retryOutbox.size || state.relayStatus.connected <= 0) return;
  for (const msgId of Array.from(state.retryOutbox.keys())) {
    retryMessageSend(msgId, true);
  }
}

async function commitEditMessage(threadKey, msgId, newText) {
  const m = state.messagesByThread.get(threadKey)?.get(msgId);
  if (!m) { cancelEdit(); return; }
  const { peerPk, threadId } = parseThreadKey(threadKey);
  const id = activeIdentity();
  const editedAt = Date.now();
  m.text = newText;
  m.editedAt = editedAt;
  cancelEdit();
  if (state.mode === "guest") persistLocalCache();
  patchMessageNode(m);
  toast("Message edited");

  try {
    const ev = await buildEncryptedThreadEvent(threadKey, "5m:" + msgId, {
      v: 2, type: "msg", id: msgId, threadId, threadTitle: getThreadTitle(threadKey),
      senderName: id.name, text: newText, media: m.media || null, replyTo: m.replyTo || null,
      ts: m.ts, editedAt
    });
    await pool.publish(ev, { waitAck: false });
  } catch {}
}

function startEditMessage(msg) {
  if (!state.editingMsg) state.preEditDraft = $("composer-input").value;
  state.editingMsg = { id: msg.id, threadKey: msg.threadKey, text: msg.text };
  state.replyTarget = null;
  clearKbFocus();
  const inp = $("composer-input");
  inp.value = msg.text;
  autoResizeComposer(true); updateSendButton(); renderStaging();
  inp.focus();
  inp.selectionStart = inp.selectionEnd = inp.value.length;
  const el = dom.nodes.get(msg.id);
  if (el) {
    el.scrollIntoView({ behavior: "smooth", block: "nearest" });
    el.classList.remove("pulse-highlight");
    void el.offsetWidth;
    el.classList.add("pulse-highlight");
    setTimeout(() => el.classList.remove("pulse-highlight"), 800);
  }
}

function editPreviousOwnMessage() {
  if (!state.activeThreadKey) return false;
  const msgs = getThreadMessages(state.activeThreadKey);
  const myPk = activeIdentity().pk;
  let startIdx = msgs.length - 1;
  if (state.editingMsg) {
    const curIdx = msgs.findIndex((m) => m.id === state.editingMsg.id);
    if (curIdx > 0) startIdx = curIdx - 1;
    else return false;
  }
  for (let i = startIdx; i >= 0; i--) {
    if (msgs[i].fromPk === myPk && msgs[i].text) {
      startEditMessage(msgs[i]);
      return true;
    }
  }
  return false;
}

function cancelEdit() {
  const restore = state.preEditDraft || "";
  state.editingMsg = null;
  state.preEditDraft = "";
  $("composer-input").value = restore;
  autoResizeComposer(true); updateSendButton(); renderStaging();
}

async function restoreUnsentMessage(snapshot) {
  if (!snapshot) return;
  const key = snapshot.threadKey;
  const { peerPk, threadId } = parseThreadKey(key);
  const id = activeIdentity();
  let map = state.messagesByThread.get(key);
  if (!map) { map = new Map(); state.messagesByThread.set(key, map); }
  const restored = { ...snapshot, unsent: false, status: "sending" };
  map.set(restored.id, restored);
  invalidateThreadSort(key);
  if (state.mode === "guest") persistLocalCache();
  scheduleUiSync({ sidebar: true });
  if (key === state.activeThreadKey) rebuildMessageStream(false);
  toast("Message restored");
  try {
    const ev = await buildEncryptedThreadEvent(key, "5m:" + restored.id, {
      v: 2, vBuild: APP_CONFIG.build, type: "msg", id: restored.id, threadId, threadTitle: getThreadTitle(key),
      senderName: id.name, text: restored.text, media: restored.media || null,
      gif: restored.gif || null, sticker: restored.sticker || null, game: restored.game || null,
      replyTo: restored.replyTo || null, ts: restored.ts, editedAt: restored.editedAt || null
    });
    const res = await pool.publish(ev, { waitAck: true, timeoutMs: 4500 });
    restored.status = res.ok ? "delivered" : "failed";
    patchMessageNode(restored);
  } catch {}
}

function canUnsendMessage(m) {
  return !!m && !m.unsent && m.fromPk === activeIdentity().pk && (Date.now() - m.ts < 86_400_000);
}

// LINE-style "Delete (For Me)" — removes message ONLY from your screen (persists across reloads!)
function deleteMessageForMe(msgId, { silentToast = false, skipDomRebuild = false } = {}) {
  if (!state.activeThreadKey) return;
  const key = state.activeThreadKey;
  const map = state.messagesByThread.get(key);
  if (!map || !map.has(msgId)) return;
  const existing = map.get(msgId);
  if (existing) appendTrashSnapshot(existing);
  if (state.editingMsg?.id === msgId) cancelEdit();
  if (state.kbFocusedMsgId === msgId) clearKbFocus();
  state.selectedMsgIds.delete(msgId);
  if (!state.threadMeta.deletedForMe) state.threadMeta.deletedForMe = {};
  state.threadMeta.deletedForMe[msgId] = true;
  saveThreadMeta(state.threadMeta);
  scheduleVaultSync();
  map.delete(msgId);
  invalidateThreadSort(key);
  if (state.mode === "guest") persistLocalCache();
  scheduleUiSync({ sidebar: true, unread: true });
  if (!skipDomRebuild) removeMessageNodeSmooth(msgId);
  if (!silentToast) toast("Deleted for you only");
}

// LINE-style "Unsend (For Everyone within 24h)" — wipes content on BOTH screens with Undo!
async function unsendMessage(msgId, { offerUndo = true, silentToast = false, skipDomRebuild = false } = {}) {
  if (!state.activeThreadKey) return null;
  const key = state.activeThreadKey;
  const { threadId } = parseThreadKey(key);
  const id = activeIdentity();
  const map = state.messagesByThread.get(key);
  const existing = map?.get(msgId);
  if (!existing || existing.fromPk !== id.pk || existing.unsent) return null;
  if (Date.now() - existing.ts >= 86_400_000) {
    toast("Unsend window (24h) passed — use Delete for Me");
    return null;
  }
  const snapshot = { ...existing };
  appendTrashSnapshot(snapshot);
  state.rescuedSnapshots.set(msgId, snapshot);

  if (state.editingMsg?.id === msgId) cancelEdit();
  if (state.kbFocusedMsgId === msgId) clearKbFocus();
  state.selectedMsgIds.delete(msgId);

  existing.unsent = true;
  existing.unsentBy = id.name;
  existing.text = "";
  existing.media = null;
  existing.gif = null;
  existing.sticker = null;
  existing.game = null;
  invalidateThreadSort(key);
  if (state.mode === "guest") persistLocalCache();
  scheduleUiSync({ sidebar: true });
  if (!skipDomRebuild) {
    const el = dom.nodes.get(msgId);
    if (el) {
      const fresh = buildMessageElement(existing, { isGrouped: el.classList.contains("grouped"), hasNext: el.classList.contains("has-next"), animate: false });
      el.replaceWith(fresh);
      dom.nodes.set(msgId, fresh);
    }
  }

  if (!silentToast) {
    if (offerUndo) {
      toast("Message unsent for everyone", 4500, {
        actionLabel: "Undo",
        onAction: () => restoreUnsentMessage(snapshot)
      });
    } else {
      toast("Message unsent");
    }
  }

  try {
    const ev = await buildEncryptedThreadEvent(key, "5m:" + msgId, { v: 2, type: "deleted", id: msgId, threadId, unsentBy: id.name, ts: Date.now() });
    await pool.publish(ev, { waitAck: false });
  } catch {}
  return snapshot;
}

// Friend's request: Shift + Backspace pops your last sent message immediately!
async function deleteLastOwnMessage() {
  if (!state.activeThreadKey) return false;
  const msgs = getThreadMessages(state.activeThreadKey);
  const myPk = activeIdentity().pk;
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].fromPk === myPk && !msgs[i].unsent) {
      if (canUnsendMessage(msgs[i])) await unsendMessage(msgs[i].id, { offerUndo: true });
      else deleteMessageForMe(msgs[i].id);
      return true;
    }
  }
  return false;
}

// Friend's request: Shift + Drag bulk selection + Shift + Backspace batch delete!
function updateBulkBar() {
  const n = state.selectedMsgIds.size;
  const bar = $("bulk-bar");
  bar.hidden = n === 0;
  if (n > 0) $("bulk-count").textContent = `${n} message${n === 1 ? "" : "s"} selected`;
}

function clearBulkSelection() {
  if (!state.selectedMsgIds.size) return;
  for (const id of state.selectedMsgIds) {
    dom.nodes.get(id)?.classList.remove("bulk-selected");
  }
  state.selectedMsgIds.clear();
  updateBulkBar();
}

function setMsgBulkSelected(msgId, selected) {
  if (selected) {
    state.selectedMsgIds.add(msgId);
    dom.nodes.get(msgId)?.classList.add("bulk-selected");
  } else {
    state.selectedMsgIds.delete(msgId);
    dom.nodes.get(msgId)?.classList.remove("bulk-selected");
  }
}

async function executeBulkDelete(key, ids) {
  const map = state.messagesByThread.get(key);
  const scrollEl = $("message-scroll");
  const savedScrollTop = scrollEl ? scrollEl.scrollTop : 0;
  clearBulkSelection();

  const unsentSnapshots = [];
  let localCount = 0;
  for (const mid of ids) {
    const m = map?.get(mid);
    if (!m) continue;
    if (canUnsendMessage(m)) {
      const snap = await unsendMessage(mid, { offerUndo: false, silentToast: true, skipDomRebuild: true });
      if (snap) unsentSnapshots.push(snap);
    } else {
      deleteMessageForMe(mid, { silentToast: true, skipDomRebuild: true });
      localCount++;
    }
  }
  const total = unsentSnapshots.length + localCount;
  if (!total) return;
  // Single clean batched DOM rebuild preserving scroll position (ZERO violent scroll jump!)
  if (key === state.activeThreadKey) {
    rebuildMessageStream(false);
    if (scrollEl) scrollEl.scrollTop = Math.min(savedScrollTop, scrollEl.scrollHeight);
  }
  if (unsentSnapshots.length > 0) {
    toast(`Deleted ${total} message${total === 1 ? "" : "s"}`, 6000, {
      actionLabel: "Undo",
      onAction: async () => {
        for (const snap of unsentSnapshots) await restoreUnsentMessage(snap);
      }
    });
  } else {
    toast(`Hidden ${total} message${total === 1 ? "" : "s"} for you (recoverable in Recover Messages)`);
  }
}

async function bulkDeleteSelected() {
  if (!state.selectedMsgIds.size || !state.activeThreadKey) return;
  const key = state.activeThreadKey;
  const map = state.messagesByThread.get(key);
  const ids = Array.from(state.selectedMsgIds);
  let ownCount = 0, peerCount = 0;
  for (const mid of ids) {
    const m = map?.get(mid);
    if (!m) continue;
    if (canUnsendMessage(m)) ownCount++;
    else peerCount++;
  }
  // Safety guard: confirm before bulk-deleting > 2 messages or hiding peer messages!
  if (ids.length > 2 || peerCount > 0) {
    openModal("Confirm Bulk Delete", `
      <div class="info-card" style="font-size:13px;color:var(--text-body)">
        You selected <strong>${ids.length} message${ids.length === 1 ? "" : "s"}</strong>:
        ${ownCount ? `<div style="margin-top:6px">• <strong>${ownCount}</strong> of your messages will be <strong>unsent</strong> (backed up in Recover Messages)</div>` : ""}
        ${peerCount ? `<div style="margin-top:4px">• <strong>${peerCount}</strong> peer messages will be <strong>hidden for you only</strong> (can be unhidden anytime)</div>` : ""}
      </div>
      <div class="modal-actions">
        <button id="bd-cancel" class="btn btn-secondary" type="button">Cancel</button>
        <button id="bd-go" class="btn btn-danger" type="button">Delete ${ids.length} Messages</button>
      </div>`, (body) => {
      body.querySelector("#bd-cancel").addEventListener("click", () => { closeModal(); clearBulkSelection(); });
      body.querySelector("#bd-go").addEventListener("click", () => { closeModal(); executeBulkDelete(key, ids); });
    });
    return;
  }
  await executeBulkDelete(key, ids);
}

// ===================== 1-Click Message Recovery (Unhide Deleted-For-Me + Multi-Relay Rescue Scan + Local Trash) =====================

async function unhideAllDeletedForMe() {
  const count = Object.keys(state.threadMeta.deletedForMe || {}).length;
  state.threadMeta.deletedForMe = {};
  state.threadMeta.deletedForMeClearedAt = Date.now();
  saveThreadMeta(state.threadMeta);
  syncAccountVault();
  // Re-subscribe cleanly so relays stream back all unhidden peer messages immediately!
  setupSubscriptions();
  toast(count ? `Unhid ${count} hidden messages — restoring from relays…` : "Re-syncing all messages from relays…", 3200);
}

async function scanAllRelaysForRescuableMessages() {
  const id = activeIdentity();
  const ns = APP_CONFIG.tagNamespace;
  const subId = "msg-rescue-" + randomId(6);
  const found = new Map();

  // Seed with local persistent trash + in-memory passive snapshots
  for (const t of loadTrashLog()) found.set(t.id, { ...t, source: "local-trash" });
  for (const [mid, snap] of state.rescuedSnapshots.entries()) {
    if (!found.has(mid)) found.set(mid, { ...snap, source: "session-cache" });
  }

  return new Promise((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      pool.unsubscribe(subId);
      resolve(Array.from(found.values()).sort((a, b) => (a.ts || 0) - (b.ts || 0)));
    };
    const timer = setTimeout(finish, 3200);

    pool.subscribe(subId, [
      { kinds: [APP_CONFIG.kindMessage], "#p": [id.pk], "#t": [ns], limit: 500 },
      { kinds: [APP_CONFIG.kindMessage], authors: [id.pk], "#t": [ns], limit: 500 }
    ], {
      onEvent: async (ev) => {
        const pTag = getTag(ev, "p");
        const peerPk = ev.pubkey === id.pk ? pTag : (pTag === id.pk ? ev.pubkey : null);
        if (!peerPk) return;
        let data;
        try { data = await decryptPayload(id.sk, peerPk, ev.content); } catch { return; }
        if (!data || data.type !== "msg") return;
        const msgId = data.id || ev.id;
        const key = (peerPk === id.pk && ev.pubkey === id.pk) ? getKeepThreadKey() : makeThreadKey(peerPk, data.threadId || "main");
        const currentMap = state.messagesByThread.get(key);
        const cur = currentMap?.get(msgId);
        const isMissingOrUnsent = !cur || cur.unsent || !!state.threadMeta.deletedForMe?.[msgId];
        if (isMissingOrUnsent && (data.text || data.gif || data.sticker || data.game || data.media)) {
          found.set(msgId, {
            id: msgId,
            threadKey: key,
            fromPk: ev.pubkey,
            senderName: data.senderName || peerDisplayName(ev.pubkey),
            text: data.text || "",
            media: data.media || null,
            gif: data.gif || null,
            sticker: data.sticker || null,
            game: data.game || null,
            replyTo: data.replyTo || null,
            ts: data.ts || ev.created_at * 1000,
            source: state.threadMeta.deletedForMe?.[msgId] ? "hidden-on-relay" : "rescued-from-relay"
          });
        }
      },
      onEose: (_, count) => {
        if (count >= Math.max(1, state.relayStatus.connected)) {
          clearTimeout(timer);
          setTimeout(finish, 350);
        }
      }
    });
  });
}

async function openMessageRecoveryModal() {
  const hiddenCount = Object.keys(state.threadMeta.deletedForMe || {}).length;
  openModal("Recover Hidden & Unsent Messages", `
    <div class="info-card" style="font-size:12.5px;color:var(--text-secondary)">
      <div><strong>${hiddenCount}</strong> message${hiddenCount === 1 ? "" : "s"} currently hidden locally ("Delete for Me" — including peer messages from any bulk delete).</div>
      <div style="margin-top:6px">Scanning all ${APP_CONFIG.relays.length} relays &amp; local recovery backup…</div>
    </div>
    <div id="rec-results" style="display:flex;flex-direction:column;gap:8px;max-height:320px;overflow-y:auto">
      <div class="picker-status">Scanning relays for intact &amp; hidden messages…</div>
    </div>
    <div class="modal-actions" style="flex-wrap:wrap">
      <button id="rec-unhide" class="btn btn-primary sm" type="button">Restore All Hidden (${hiddenCount})</button>
      <button id="rec-copy-all" class="btn btn-secondary sm" type="button" disabled>Copy Rescued Text</button>
      <button id="rec-republish" class="btn btn-secondary sm" type="button" disabled>Restore Own to Chat</button>
    </div>`, async (body) => {
    body.querySelector("#rec-unhide").addEventListener("click", async () => {
      closeModal();
      await unhideAllDeletedForMe();
    });

    const items = await scanAllRelaysForRescuableMessages();
    const resEl = body.querySelector("#rec-results");
    if (!resEl) return;

    const myPk = activeIdentity().pk;
    const myRescuable = items.filter((m) => m.fromPk === myPk);
    body.querySelector("#rec-copy-all").disabled = items.length === 0;
    body.querySelector("#rec-republish").disabled = myRescuable.length === 0;

    if (!items.length) {
      resEl.innerHTML = `<div class="info-card" style="font-size:12.5px;color:var(--text-muted)">
        No hidden or rescued unsent messages found on relays or local backup.<br/><br/>
        <strong>Tip:</strong> Any messages sent to 5ivesaw were also copied to your private Discord server channel via webhook — check your Discord channel history too!
      </div>`;
    } else {
      resEl.innerHTML = items.map((m) => `
        <div class="saved-msg-item">
          <div class="saved-msg-head">
            <span><strong>${escapeHtml(m.senderName || peerDisplayName(m.fromPk))}</strong> · ${escapeHtml(m.source === "hidden-on-relay" ? "Hidden (intact on relay)" : (m.source === "rescued-from-relay" ? "Rescued from relay!" : "Local backup"))}</span>
            <span>${new Date(m.ts).toLocaleString()}</span>
          </div>
          <div class="saved-msg-body">${escapeHtml(describeMessagePreview(m))}</div>
        </div>`).join("");
    }

    body.querySelector("#rec-copy-all").addEventListener("click", () => {
      const txt = items.map((m) => `[${new Date(m.ts).toLocaleString()}] ${m.senderName || "?"}: ${describeMessagePreview(m)}`).join("\n");
      copyText(txt, `Copied ${items.length} recovered messages`);
    });

    body.querySelector("#rec-republish").addEventListener("click", async () => {
      closeModal();
      await unhideAllDeletedForMe();
      toast(`Restoring ${myRescuable.length} of your messages back to chat…`, 3000);
      for (const snap of myRescuable) {
        await restoreUnsentMessage(snap);
      }
    });
  });
}

async function saveToKeepMemo(msg) {
  if (!msg) return;
  const keepKey = getKeepThreadKey();
  const id = activeIdentity();
  const msgId = randomId(16);
  const ts = Date.now();
  const text = msg.text ? `Saved from ${msg.senderName}:\n${msg.text}` : `Saved ${describeMessagePreview(msg)} from ${msg.senderName}`;
  ensureKnownThread(id.pk, "keep", "Keep Memo", ts);
  let map = state.messagesByThread.get(keepKey);
  if (!map) { map = new Map(); state.messagesByThread.set(keepKey, map); }
  const seq = assignMessageSeq(keepKey, msgId, ts, true);
  const savedObj = {
    id: msgId, threadKey: keepKey, fromPk: id.pk, isAdmin: state.mode === "admin",
    senderName: id.name, text, media: msg.media ? { ...msg.media } : null,
    gif: msg.gif || null, sticker: msg.sticker || null, game: msg.game || null, silent: true, unsent: false,
    replyTo: null, ts, seq, status: "delivered"
  };
  map.set(msgId, savedObj);
  invalidateThreadSort(keepKey);
  if (state.mode === "guest") persistLocalCache();
  toast("Saved to Keep Memo");
  try {
    const ct = await encryptPayload(id.sk, id.pk, {
      v: 2, vBuild: APP_CONFIG.build, type: "msg", id: msgId, threadId: "keep", threadTitle: "Keep Memo",
      senderName: id.name, text, media: savedObj.media, gif: savedObj.gif, sticker: savedObj.sticker, silent: true, ts
    });
    const ev = await createSignedEvent(id.sk, id.pk, APP_CONFIG.kindMessage, ct, [
      ["d", "5m:" + msgId], ["p", id.pk], ["t", APP_CONFIG.tagNamespace]
    ]);
    await pool.publish(ev, { waitAck: false });
  } catch {}
}

function markUnreadFromMessage(threadKey, msg) {
  if (!threadKey || !msg) return;
  state.threadMeta.lastRead[threadKey] = Math.max(0, msg.ts - 1);
  saveThreadMeta(state.threadMeta);
  state.unreadDividerBeforeId = msg.id;
  updateUnreadTotals();
  renderSidebar(true);
  if (threadKey === state.activeThreadKey) {
    rebuildMessageStream(false);
    jumpToMessage(msg.id);
  }
  toast("Marked unread from here");
}

function toggleThreadUnread(threadKey) {
  const unread = countThreadUnread(threadKey);
  if (unread > 0) {
    markThreadRead(threadKey, true);
    toast("Marked as read");
  } else {
    const msgs = getThreadMessages(threadKey);
    const myPk = activeIdentity().pk;
    const lastIncoming = [...msgs].reverse().find((m) => m.fromPk !== myPk);
    if (!lastIncoming) { toast("No incoming messages to mark unread"); return; }
    markUnreadFromMessage(threadKey, lastIncoming);
  }
}

async function forwardMessageToThread(targetKey, msg) {
  if (!targetKey || !msg) return;
  const { peerPk, threadId } = parseThreadKey(targetKey);
  const id = activeIdentity();
  const msgId = randomId(16);
  const ts = Date.now();
  const fwdText = msg.text || "";
  const fwdMedia = msg.media ? { ...msg.media } : null;
  const fwdGif = msg.gif ? { ...msg.gif } : null;
  const fwdSticker = msg.sticker ? { ...msg.sticker } : null;
  if (!isGroupThread(targetKey)) ensureKnownThread(peerPk, threadId, getThreadTitle(targetKey), ts);
  let map = state.messagesByThread.get(targetKey);
  if (!map) { map = new Map(); state.messagesByThread.set(targetKey, map); }
  const seq = assignMessageSeq(targetKey, msgId, ts, true);
  const msgObj = {
    id: msgId, threadKey: targetKey, fromPk: id.pk, isAdmin: state.mode === "admin",
    senderName: id.name, text: fwdText, media: fwdMedia, gif: fwdGif, sticker: fwdSticker, replyTo: null, ts, seq, status: "sending"
  };
  map.set(msgId, msgObj);
  invalidateThreadSort(targetKey);
  if (state.mode === "guest") persistLocalCache();
  selectThread(targetKey);
  toast(`Forwarded to ${getThreadTitle(targetKey)}`);
  try {
    const ev = await buildEncryptedThreadEvent(targetKey, "5m:" + msgId, {
      v: 2, vBuild: APP_CONFIG.build, type: "msg", id: msgId, threadId, threadTitle: getThreadTitle(targetKey),
      senderName: id.name, senderBio: id.bio || "", text: fwdText, media: fwdMedia, gif: fwdGif, sticker: fwdSticker, replyTo: null, ts
    });
    const res = await pool.publish(ev, { waitAck: true, timeoutMs: 4500 });
    msgObj.status = res.ok ? "delivered" : "failed";
    if (!res.ok) state.retryOutbox.set(msgId, { event: ev, msgObj, retries: 0 });
    patchMessageNode(msgObj);
  } catch {
    msgObj.status = "failed";
    patchMessageNode(msgObj);
  }
}

async function sendReaction(msgId, emoji) {
  if (!state.activeThreadKey) return;
  const id = activeIdentity();
  let rmap = state.reactions.get(msgId);
  if (!rmap) { rmap = new Map(); state.reactions.set(msgId, rmap); }
  const nextEmoji = rmap.get(id.pk) === emoji ? "" : emoji;
  if (nextEmoji) rmap.set(id.pk, nextEmoji);
  else rmap.delete(id.pk);
  patchMessageReactions(msgId);
  try {
    const ev = await buildEncryptedThreadEvent(state.activeThreadKey, `5r:${msgId}:${id.pk.slice(0, 10)}`, { v: 2, type: "react", msgId, emoji: nextEmoji, ts: Date.now() });
    await pool.publish(ev, { waitAck: false });
  } catch {}
}

function toggleSaveMessage(msg) {
  const list = state.guest.savedMessages || [];
  const idx = list.findIndex((x) => x.id === msg.id);
  if (idx >= 0) { list.splice(idx, 1); toast("Removed from Saved"); }
  else {
    list.unshift({
      id: msg.id, threadKey: msg.threadKey, author: msg.senderName,
      text: msg.text || (msg.media ? `[${msg.media.kind}]` : ""), ts: msg.ts, savedAt: Date.now()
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
    id: msg.id, author: msg.senderName,
    snippet: describeMessagePreview(msg).slice(0, 100)
  };
  saveThreadMeta(state.threadMeta);
  renderPinnedMsgBar();
  toast("Pinned message");
}

function toggleFriend(pk) {
  const map = getFriendsMap();
  if (map[pk]) { delete map[pk]; toast(`Removed ${peerDisplayName(pk)}`); }
  else { map[pk] = { pk, name: peerDisplayName(pk), addedAt: Date.now() }; toast(`Added ${peerDisplayName(pk)} as friend`); }
  if (state.mode === "admin") { state.prefs.adminFriends = map; savePrefs(state.prefs); }
  else { state.guest.friends = map; saveGuestSession(state.guest); }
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

// ===================== Zero-Flicker High-FPS Incremental Message Engine =====================

function buildInlineMetaHtml(m, isOut, readCount) {
  let tick = "";
  if (isOut) {
    if (m.status === "sending") tick = `<span class="msg-tick">…</span>`;
    else if (m.status === "failed") tick = `<button class="msg-tick failed" type="button" data-retry-msg="${escapeHtml(m.id)}" title="Click to retry">! Retry</button>`;
    else if (readCount > 0) {
      const showCount = isGroupThread(m.threadKey) || readCount > 1;
      tick = `<span class="msg-tick seen" title="Seen${showCount ? ` by ${readCount}` : ""}">${ICONS.checks(14)}${showCount ? `<span class="msg-read-num">${readCount}</span>` : ""}</span>`;
    } else {
      tick = `<span class="msg-tick" title="Delivered">${ICONS.check(13)}</span>`;
    }
  }
  const silentIc = m.silent ? `<span class="msg-silent-ic" title="Sent silently">${ICONS.bellOff(11)}</span>` : "";
  return `${silentIc}${m.editedAt ? "<span>edited</span>" : ""}<span>${formatTime(m.ts)}</span>${tick}`;
}

function buildReactionsHtml(msgId) {
  const myPk = activeIdentity().pk;
  const rmap = state.reactions.get(msgId);
  if (!rmap || rmap.size === 0) return "";
  const grouped = new Map();
  for (const [actor, emo] of rmap.entries()) {
    const entry = grouped.get(emo) || { count: 0, mine: false };
    entry.count++;
    if (actor === myPk) entry.mine = true;
    grouped.set(emo, entry);
  }
  return Array.from(grouped.entries()).map(([emo, info]) =>
    `<button class="react-chip ${info.mine ? "mine" : ""}" type="button" data-react-msg="${escapeHtml(msgId)}" data-react-emoji="${escapeHtml(emo)}">${escapeHtml(emo)}<span>${info.count}</span></button>`
  ).join("");
}

function buildMessageElement(m, { isGrouped = false, hasNext = false, animate = false } = {}) {
  const myPk = activeIdentity().pk;
  const isOut = m.fromPk === myPk;
  const readCount = isOut && !isKeepThread(m.threadKey) ? countReadByPeers(m.threadKey, m.ts) : 0;
  const av = getAvatarForPubkey(m.fromPk);
  const prof = state.profiles.get(m.fromPk);
  const author = isOut ? activeIdentity().name : (prof?.name || m.senderName || peerDisplayName(m.fromPk));
  const ccBadge = state.mode === "admin" && !isOut && prof?.meta?.countryCode
    ? `<span class="cc-pill">${escapeHtml(prof.meta.countryCode)}</span>`
    : "";
  const roleTag = m.isAdmin && !isOut ? `<span class="msg-role-tag">Admin</span>` : "";

  const isSelected = state.selectedMsgIds.has(m.id);

  // LINE-style Unsent system pill (clearly distinguishes Unsend vs Delete for Me!)
  if (m.unsent) {
    const el = document.createElement("article");
    el.className = `msg-row ${isOut ? "outgoing" : "incoming"}${isGrouped ? " grouped" : ""}`;
    el.dataset.msgId = m.id;
    el.innerHTML = `<div class="msg-unsent-pill">${escapeHtml(isOut ? "You unsent a message" : `${m.unsentBy || author} unsent a message`)} · ${formatTime(m.ts)}</div>`;
    return el;
  }

  const replyHtml = m.replyTo
    ? `<div class="msg-reply-ref" data-jump-msg="${escapeHtml(m.replyTo.id || "")}">
         <span class="msg-reply-author">${escapeHtml(m.replyTo.author || "Message")}</span>
         <span class="msg-reply-snippet">${escapeHtml((m.replyTo.snippet || "").slice(0, 120))}</span>
       </div>`
    : "";

  const bodyHtml = m.text ? `<div class="msg-prose">${renderMarkdown(m.text)}</div>` : "";
  const gifHtml = (m.gif && isSafeStickerUrl(m.gif.url))
    ? `<div class="gif-msg-card" data-lightbox-src="${escapeHtml(m.gif.url)}" data-lightbox-type="image"><img src="${escapeHtml(m.gif.url)}" alt="${escapeHtml(m.gif.title || "GIF")}" loading="lazy" decoding="async" /><span class="gif-msg-badge">GIF</span></div>`
    : "";
  const stickerHtml = m.sticker ? renderStickerPayloadHtml(m.sticker, state.customStickers) : "";
  const gameHtml = m.game ? renderGameInviteHtml(m.game) : "";

  let mediaHtml = "";
  let needsMediaDecrypt = false;
  if (m.media) {
    const cached = getCachedMediaUrl(m.media);
    if (cached) mediaHtml = renderMediaHtml(m.media, cached, m.id);
    else {
      mediaHtml = `<div class="media-slot" data-media-slot="${escapeHtml(m.id)}"><div class="media-placeholder">${ICONS.lock(18)}<span>Decrypting ${escapeHtml(m.media.kind)}…</span></div></div>`;
      needsMediaDecrypt = true;
    }
  }

  let embedHtml = "";
  const embeds = (!m.gif && !m.sticker && !m.game) ? extractEmbeds(m.text) : [];
  const ytMetaToFetch = [];
  for (const em of embeds) {
    if (em.type === "youtube") {
      const cachedMeta = getCachedOEmbed(em.url);
      if (!cachedMeta) ytMetaToFetch.push(em);
      const ytTitle = cachedMeta ? cachedMeta.title : "YouTube Video";
      const ytSub = cachedMeta ? `${cachedMeta.author} · ${cachedMeta.provider || "YouTube"}` : "Click to play inline";
      embedHtml += `
        <div class="yt-embed" data-yt-id="${escapeHtml(em.id)}" data-yt-url="${escapeHtml(em.url)}">
          <div class="yt-thumb-wrap">
            <img src="${escapeHtml(em.thumb)}" alt="YouTube" loading="lazy" />
            <div class="yt-play-badge"><span class="yt-play-circle">${ICONS.play(18)}</span></div>
          </div>
          <div class="yt-meta">
            <div class="yt-meta-title">${escapeHtml(ytTitle)}</div>
            <div class="yt-meta-sub">${escapeHtml(ytSub)}</div>
          </div>
        </div>`;
    } else if (em.type === "gif" || em.type === "image") {
      embedHtml += `<div class="media-slot ${em.type === "gif" ? "gif-badge" : ""}"><img class="msg-image" src="${escapeHtml(em.url)}" data-lightbox-src="${escapeHtml(em.url)}" data-lightbox-type="image" loading="lazy" alt="" /></div>`;
    } else if (em.type === "video") {
      embedHtml += `<div class="media-slot"><video class="msg-video" src="${escapeHtml(em.url)}" controls playsinline preload="metadata"></video></div>`;
    }
  }

  const emoInfo = !m.media && !m.gif && !m.sticker && !m.game && embeds.length === 0 ? analyzeEmojiOnly(m.text) : { count: 0, tier: null };
  const hasYtEmbed = embeds.some((em) => em.type === "youtube");
  const hasMediaEmbed = !hasYtEmbed && embeds.length > 0;
  const bubbleClasses = ["msg-bubble"];
  if (m.sticker) bubbleClasses.push("is-sticker");
  else if (m.gif) bubbleClasses.push("is-gif");
  else if (m.game) bubbleClasses.push("has-game");
  else if (emoInfo.tier) bubbleClasses.push(`emoji-${emoInfo.tier}`);
  if (hasYtEmbed) bubbleClasses.push("has-embed");
  else if (hasMediaEmbed) bubbleClasses.push("has-media-embed");

  const inlineMeta = `<span class="msg-inline-meta">${buildInlineMetaHtml(m, isOut, readCount)}</span>`;
  const reactHtml = buildReactionsHtml(m.id);
  const isHit = state.inchatOpen && state.inchatMatches[state.inchatIdx] === m.id;
  const hasBlockContent = !!(mediaHtml || embedHtml || gifHtml || stickerHtml || gameHtml);

  const el = document.createElement("article");
  const isGrpMsg = isGroupThread(m.threadKey);
  el.className = `msg-row ${isOut ? "outgoing" : "incoming"}${isGrpMsg ? " is-group-msg" : ""}${isGrouped ? " grouped" : ""}${hasNext ? " has-next" : ""}${animate ? " is-entering" : ""}${isHit ? " search-hit" : ""}${isSelected ? " bulk-selected" : ""}`;
  el.dataset.msgId = m.id;
  el.innerHTML = `
    <div class="msg-swipe-ind" aria-hidden="true">${ICONS.reply(14)}</div>
    <div class="msg-compact-head">
      <span data-user-pk="${escapeHtml(m.fromPk)}">${renderAvatarHtml(av, "xs")}</span>
      <span class="msg-author" data-user-pk="${escapeHtml(m.fromPk)}">${escapeHtml(author)}</span>
      ${roleTag}${ccBadge}
    </div>
    <div class="msg-cluster">
      <div class="${bubbleClasses.join(" ")}">
        ${replyHtml}
        ${bodyHtml || !hasBlockContent ? `<div class="msg-body-wrap">${bodyHtml}${!hasBlockContent ? inlineMeta : ""}</div>` : ""}
        ${gifHtml}
        ${stickerHtml}
        ${gameHtml}
        ${mediaHtml}
        ${embedHtml}
        ${hasBlockContent ? `<div style="display:flex;justify-content:flex-end;margin-top:4px">${inlineMeta}</div>` : ""}
      </div>
      <div class="msg-side-actions">
        ${isOut ? `<button class="side-act-btn quick-del" type="button" data-act-quick-del="${escapeHtml(m.id)}" title="Unsend instantly (Shift+Click)">${ICONS.trash(14)}</button>` : ""}
        <button class="side-act-btn" type="button" data-act-react="${escapeHtml(m.id)}" title="React">${ICONS.smile(14)}</button>
        <button class="side-act-btn" type="button" data-act-menu="${escapeHtml(m.id)}" title="More options">${ICONS.more(14)}</button>
      </div>
    </div>
    <div class="msg-reactions"${reactHtml ? "" : " hidden"}>${reactHtml}</div>`;

  if (animate) {
    el.addEventListener("animationend", () => el.classList.remove("is-entering"), { once: true });
  }

  // Keep scroll pinned instantly when async images or YouTube thumbnails finish sizing (WhatsApp-style!)
  const trackImgLoad = (rootEl) => {
    rootEl.querySelectorAll("img").forEach((img) => {
      if (img.complete) return;
      img.addEventListener("load", () => {
        if (isNearBottom()) scrollToBottom(true);
      }, { once: true });
    });
  };
  trackImgLoad(el);

  for (const em of ytMetaToFetch) {
    fetchOEmbedMeta(em.url).then((meta) => {
      if (!meta) return;
      const card = el.querySelector(`.yt-embed[data-yt-id="${CSS.escape(em.id)}"]`);
      if (!card) return;
      const wasNear = isNearBottom();
      const tEl = card.querySelector(".yt-meta-title");
      const sEl = card.querySelector(".yt-meta-sub");
      if (tEl) tEl.textContent = meta.title;
      if (sEl) sEl.textContent = `${meta.author} · ${meta.provider || "YouTube"}`;
      if (wasNear) smoothScrollToBottom(260);
    });
  }

  if (needsMediaDecrypt && m.media) {
    resolveMediaObjectUrl(m.media).then((objUrl) => {
      const slot = el.querySelector(`[data-media-slot="${CSS.escape(m.id)}"]`);
      if (slot && objUrl) {
        const wasNear = isNearBottom();
        slot.outerHTML = renderMediaHtml(m.media, objUrl, m.id);
        trackImgLoad(el);
        if (wasNear) smoothScrollToBottom(260);
      }
    }).catch(() => {
      const slot = el.querySelector(`[data-media-slot="${CSS.escape(m.id)}"]`);
      if (slot) slot.innerHTML = `<div class="media-placeholder"><span>Media unavailable</span></div>`;
    });
  }

  return el;
}

function rebuildMessageStream(scrollBottom = false) {
  const stream = $("message-stream");
  dom.threadKey = state.activeThreadKey;
  dom.nodes.clear();
  dom.lastDate = "";
  dom.lastMsg = null;

  if (!state.activeThreadKey) {
    stream.innerHTML = renderEmptyState();
    return;
  }
  const msgs = getThreadMessages(state.activeThreadKey);
  if (!msgs.length) {
    stream.innerHTML = renderEmptyState();
    return;
  }

  const frag = document.createDocumentFragment();
  let lastDate = "";

  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    const prev = msgs[i - 1];
    const next = msgs[i + 1];
    const dLabel = formatDateLabel(m.ts);
    const newDay = dLabel !== lastDate;
    if (newDay) {
      const div = document.createElement("div");
      div.className = "date-divider";
      div.textContent = dLabel;
      frag.appendChild(div);
      lastDate = dLabel;
    }

    if (state.unreadDividerBeforeId && m.id === state.unreadDividerBeforeId) {
      const udiv = document.createElement("div");
      udiv.className = "unread-divider";
      udiv.textContent = "New messages";
      frag.appendChild(udiv);
    }

    const isGrouped = !newDay && !!prev && prev.fromPk === m.fromPk && Math.abs(m.ts - prev.ts) < 240000 && !m.replyTo && m.id !== state.unreadDividerBeforeId;
    const hasNext = !!next && next.fromPk === m.fromPk && Math.abs(next.ts - m.ts) < 240000 && formatDateLabel(next.ts) === dLabel && !next.replyTo && next.id !== state.unreadDividerBeforeId;

    const el = buildMessageElement(m, { isGrouped, hasNext, animate: false });
    dom.nodes.set(m.id, el);
    frag.appendChild(el);
    dom.lastMsg = m;
  }

  dom.lastDate = lastDate;
  stream.innerHTML = "";
  stream.appendChild(frag);
  if (scrollBottom) scrollToBottom(true);
  updateScrollButton();
}

function appendMessageSmooth(m, { forceScroll = false, scrollIfNearBottom = false } = {}) {
  const stream = $("message-stream");
  if (dom.threadKey !== state.activeThreadKey) {
    rebuildMessageStream(true);
    return;
  }
  if (dom.nodes.has(m.id)) {
    patchMessageNode(m);
    return;
  }

  const wasNear = isNearBottom();
  if (stream.querySelector(".welcome-state")) {
    stream.innerHTML = "";
    dom.lastDate = "";
    dom.lastMsg = null;
  }

  const dLabel = formatDateLabel(m.ts);
  const newDay = dLabel !== dom.lastDate;
  if (newDay) {
    const div = document.createElement("div");
    div.className = "date-divider";
    div.textContent = dLabel;
    stream.appendChild(div);
    dom.lastDate = dLabel;
  }

  const prev = dom.lastMsg;
  const isGrouped = !newDay && !!prev && prev.fromPk === m.fromPk && Math.abs(m.ts - prev.ts) < 240000 && !m.replyTo;
  if (isGrouped && prev) {
    dom.nodes.get(prev.id)?.classList.add("has-next");
  }

  const el = buildMessageElement(m, { isGrouped, hasNext: false, animate: true });
  dom.nodes.set(m.id, el);
  dom.lastMsg = m;
  stream.appendChild(el);

  // WhatsApp-style instant bottom pop-in: when already at the bottom (or sending), snap scrollTop synchronously
  // so the new message rises straight into view right at the bottom instead of appearing below and scrolling!
  if (forceScroll || (scrollIfNearBottom && wasNear)) {
    const scrollEl = $("message-scroll");
    cancelSmoothScroll();
    if (scrollEl) scrollEl.scrollTop = scrollEl.scrollHeight;
  }
  updateScrollButton();
}

function patchMessageNode(m) {
  const el = dom.nodes.get(m.id);
  if (!el) return;
  const isOut = m.fromPk === activeIdentity().pk;
  const readCount = isOut && !isKeepThread(m.threadKey) ? countReadByPeers(m.threadKey, m.ts) : 0;

  const metaEl = el.querySelector(".msg-inline-meta");
  if (metaEl) metaEl.innerHTML = buildInlineMetaHtml(m, isOut, readCount);

  const proseEl = el.querySelector(".msg-prose");
  if (proseEl && m.text) {
    const nextHtml = renderMarkdown(m.text);
    if (proseEl.innerHTML !== nextHtml) proseEl.innerHTML = nextHtml;
  }

  const bubble = el.querySelector(".msg-bubble");
  if (bubble && !m.sticker && !m.gif && !m.game) {
    bubble.classList.remove("emoji-jumbo", "emoji-large", "emoji-medium");
    const embeds = extractEmbeds(m.text);
    const emoInfo = !m.media && embeds.length === 0 ? analyzeEmojiOnly(m.text) : { tier: null };
    if (emoInfo.tier) bubble.classList.add(`emoji-${emoInfo.tier}`);
  }
}

function patchMessageReactions(msgId) {
  const el = dom.nodes.get(msgId);
  if (!el) return;
  const wrap = el.querySelector(".msg-reactions");
  if (!wrap) return;
  const html = buildReactionsHtml(msgId);
  wrap.innerHTML = html;
  wrap.hidden = !html;
}

function patchAllSeenTicks(threadKey) {
  const map = state.messagesByThread.get(threadKey);
  if (!map || isKeepThread(threadKey)) return;
  const myPk = activeIdentity().pk;
  for (const m of map.values()) {
    if (m.fromPk === myPk && !m.unsent) {
      const readCount = countReadByPeers(threadKey, m.ts);
      if (readCount > 0) {
        const el = dom.nodes.get(m.id);
        const metaEl = el?.querySelector(".msg-inline-meta");
        if (metaEl) metaEl.innerHTML = buildInlineMetaHtml(m, true, readCount);
      }
    }
  }
}

function removeMessageNodeSmooth(msgId) {
  const el = dom.nodes.get(msgId);
  if (!el) { rebuildMessageStream(false); return; }
  el.style.transition = "opacity 160ms ease, transform 160ms ease";
  el.style.opacity = "0";
  el.style.transform = "scale(0.95)";
  setTimeout(() => rebuildMessageStream(false), 165);
}

function renderMediaHtml(media, srcUrl, msgId) {
  // Always classify audio/* MIME as crisp voice player (fixes BOTH new AND legacy .webm voice notes!)
  const effKind = (media.mime || "").toLowerCase().startsWith("audio/") ? "audio" : media.kind;
  if (effKind === "image" || effKind === "gif") {
    return `<div class="media-slot ${effKind === "gif" ? "gif-badge" : ""}">
      <img class="msg-image" src="${escapeHtml(srcUrl)}" alt="${escapeHtml(media.name || "Image")}" data-lightbox-src="${escapeHtml(srcUrl)}" data-lightbox-type="image" />
    </div>`;
  }
  if (effKind === "video") {
    return `<div class="media-slot"><video class="msg-video" src="${escapeHtml(srcUrl)}" controls playsinline preload="metadata"></video></div>`;
  }
  if (effKind === "audio") {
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

let activeVoice = { audio: null, msgId: null, speed: 1 };
function handleVoiceToggle(msgId, playerEl) {
  const src = playerEl.dataset.voiceSrc;
  const btn = playerEl.querySelector("[data-voice-toggle]");
  const range = playerEl.querySelector("[data-voice-seek]");
  const timeEl = playerEl.querySelector("[data-voice-time]");

  if (activeVoice.msgId === msgId && activeVoice.audio) {
    if (activeVoice.audio.paused) { activeVoice.audio.play(); btn.innerHTML = ICONS.pause(13); }
    else { activeVoice.audio.pause(); btn.innerHTML = ICONS.play(13); }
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
  audio.onended = () => { btn.innerHTML = ICONS.play(13); range.value = "0"; };
  audio.play().catch(() => toast("Could not play audio"));
}

function renderEmptyState() {
  if (isGroupThread(state.activeThreadKey)) {
    const grp = getGroupByThreadKey(state.activeThreadKey);
    const title = getThreadTitle(state.activeThreadKey);
    return `
      <div class="welcome-state">
        <div class="welcome-emblem">${ICONS.users(22)}</div>
        <h1 class="welcome-title">${escapeHtml(title)}</h1>
        <p class="welcome-sub">End-to-end encrypted group chat (${grp?.members?.length || 1} member${(grp?.members?.length || 1) === 1 ? "" : "s"}). Share the invite link or add friends to start chatting together.</p>
        <div class="welcome-chips">
          <button class="welcome-chip" data-empty-act="copy-ginvite" type="button">${ICONS.link(14)}<span>Copy Group Invite Link</span></button>
          <button class="welcome-chip" data-empty-act="add-gmem" type="button">${ICONS.userPlus(14)}<span>Add Member</span></button>
          <button class="welcome-chip" data-empty-act="themes" type="button">${ICONS.palette(14)}<span>Themes</span></button>
        </div>
      </div>`;
  }
  if (state.mode === "admin") {
    return `
      <div class="welcome-state">
        <div class="welcome-emblem">${ICONS.lock(22)}</div>
        <h1 class="welcome-title">Admin Inbox Ready</h1>
        <p class="welcome-sub">All visitor threads stream live with IP, country, ISP &amp; device verification. Supports E2EE media, voice notes, and P2P calls.</p>
        <div class="welcome-chips">
          <button class="welcome-chip" data-empty-act="copy-site" type="button">${ICONS.link(14)}<span>Copy 5ivesaw.github.io/msg</span></button>
          <button class="welcome-chip" data-empty-act="online" type="button">${ICONS.users(14)}<span>Online people</span></button>
          <button class="welcome-chip" data-empty-act="themes" type="button">${ICONS.palette(14)}<span>Themes</span></button>
        </div>
      </div>`;
  }
  const name = state.guest.name || "";
  return `
    <div class="welcome-state">
      <div class="welcome-emblem">${ICONS.sparkle(22)}</div>
      <h1 class="welcome-title">${name ? `Hey, ${escapeHtml(name)}.` : "Ready to chat."}</h1>
      <p class="welcome-sub">Just start typing anywhere. Fast E2EE chat, voice/video calls, GIFs &amp; videos — messages to ${escapeHtml(peerDisplayName(APP_CONFIG.adminPubkey))} alert Discord instantly.</p>
      <div class="welcome-chips">
        <button class="welcome-chip" data-empty-act="profile" type="button">${ICONS.user(14)}<span>Set name, bio &amp; pic</span></button>
        <button class="welcome-chip" data-empty-act="account" type="button">${ICONS.shieldCheck(14)}<span>Save account</span></button>
        <button class="welcome-chip" data-empty-act="online" type="button">${ICONS.users(14)}<span>See who’s online</span></button>
        <button class="welcome-chip" data-empty-act="themes" type="button">${ICONS.palette(14)}<span>Themes</span></button>
      </div>
    </div>`;
}

// ===================== Zero-Flicker Sidebar, Topbar, Typing & Staging =====================

function setTheme(themeId) {
  if (!THEMES.some((t) => t.id === themeId)) return;
  const prevSketch = state.prefs.theme === "sketch" || state.prefs.theme === "paper";
  const nextSketch = themeId === "sketch" || themeId === "paper";
  state.prefs.theme = themeId; savePrefs(state.prefs);
  scheduleVaultSync();
  applyPrefsToDom(); renderFooter();
  if (prevSketch !== nextSketch) rebuildMessageStream(false);
  if (state.hubOpen && state.hubTab === "themes") renderHubItems();
}

function setDensity(density) {
  state.prefs.density = density === "compact" ? "compact" : "bubbles";
  savePrefs(state.prefs); scheduleVaultSync(); applyPrefsToDom(); updateHubRightPane();
}

function applyPrefsToDom() {
  document.documentElement.dataset.theme = state.prefs.theme || "obsidian";
  document.documentElement.dataset.density = state.prefs.density || "bubbles";
  document.documentElement.classList.toggle("privacy-blur", !!state.prefs.privacyBlur);
  document.documentElement.classList.toggle("minimal-mode", !!state.prefs.minimalMode);
  $("app").classList.toggle("sidebar-collapsed", !!state.prefs.sidebarCollapsed);
  refreshDomIcons();
  updateDocumentTitle();
}

function toggleMinimalMode() {
  state.prefs.minimalMode = !state.prefs.minimalMode;
  savePrefs(state.prefs);
  scheduleVaultSync();
  applyPrefsToDom();
  updateHubRightPane();
  toast(state.prefs.minimalMode ? "Minimalist mode on" : "Minimalist mode off");
}

function renderUnselectedView() {
  const host = $("chat-unselected-view");
  if (!host) return;
  const id = activeIdentity();
  const storageKb = getLocalStorageUsageKb();
  const season = getActiveSeasonInfo();
  host.innerHTML = `
    <div class="welcome-state">
      <div class="welcome-emblem">${ICONS.sparkle(24)}</div>
      <h1 class="welcome-title">${state.mode === "admin" ? "Admin Inbox" : `Hey, ${escapeHtml(id.name)}.`}</h1>
      <p class="welcome-sub">Select any conversation from the sidebar to start chatting, or create a direct chat or E2EE group chat. Messages, media, and voice calls stay end-to-end encrypted.</p>
      <div class="welcome-chips">
        <button class="welcome-chip" data-unselected-act="new-dm" type="button">${ICONS.plus(14)}<span>${state.mode === "admin" ? "Copy Invite Link" : `New Chat with ${escapeHtml(peerDisplayName(APP_CONFIG.adminPubkey))}`}</span></button>
        <button class="welcome-chip" data-unselected-act="new-group" type="button">${ICONS.users(14)}<span>Create Group Chat</span></button>
        <button class="welcome-chip" data-unselected-act="online" type="button">${ICONS.chat(14)}<span>Online People (${state.onlineLobby.size})</span></button>
        <button class="welcome-chip" data-unselected-act="themes" type="button">${ICONS.palette(14)}<span>Themes</span></button>
        <button class="welcome-chip" data-unselected-act="recover" type="button">${ICONS.refresh(14)}<span>Recover Messages</span></button>
      </div>
      <div style="margin-top:16px;font-size:11.5px;color:var(--text-muted);display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:center">
        <span>Gzip + AES-256-GCM</span>
        <span>·</span>
        <span>Storage: ${storageKb} KB</span>
        ${season.id === "christmas" ? `<span>·</span><span>${escapeHtml(season.label)} Audio Active</span>` : ""}
      </div>
    </div>`;
}

function syncSelectedChatVisibility() {
  const hasThread = !!state.activeThreadKey;
  $("chat-unselected-view").hidden = hasThread;
  $("chat-view-bar").hidden = !hasThread;
  if (!hasThread) {
    $("message-scroll").hidden = true;
    $("composer-dock").hidden = true;
    $("albums-view").hidden = true;
    $("notes-view").hidden = true;
    $("code-view").hidden = true;
    $("pinned-msg-bar").hidden = true;
    $("context-strip").hidden = true;
    $("inchat-search-bar").hidden = true;
    renderUnselectedView();
  } else {
    const isChat = state.chatView === "chat";
    $("message-scroll").hidden = !isChat;
    $("composer-dock").hidden = !isChat;
    $("albums-view").hidden = state.chatView !== "albums";
    $("notes-view").hidden = state.chatView !== "notes";
    $("code-view").hidden = state.chatView !== "code";
  }
}

function renderAll() {
  applyPrefsToDom();
  syncSelectedChatVisibility();
  renderSidebar(true);
  renderOnlineAndFriends(true);
  renderTopbar();
  renderPinnedMsgBar();
  renderContextStrip();
  if (state.activeThreadKey) rebuildMessageStream(true);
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

function renderSidebar(force = false) {
  const id = activeIdentity();
  const av = getEffectiveAvatar(id.profileObj);
  const avSig = JSON.stringify(av);
  if (force || dom.sidebarAvSig !== avSig) {
    dom.sidebarAvSig = avSig;
    $("sidebar-avatar-host").innerHTML = renderAvatarHtml(av, "sm");
  }
  $("sidebar-username").textContent = id.name;
  $("sidebar-role").textContent = state.mode === "admin" ? "Admin" : (state.guest.accountType === "account" ? "Saved Account" : "Anonymous");
  $("nav-account-label").textContent = state.guest.accountType === "account" ? "Synced" : "Account";
  $("nav-admin").classList.toggle("active-mode", state.mode === "admin");
  $("nav-admin-badge").textContent = state.mode === "admin" ? "Admin ✓" : "Admin";
  $("btn-footer-action").title = state.mode === "admin" ? "Lock Admin" : "Wipe local session";
  $("btn-keep-memo")?.classList.toggle("active", isKeepThread(state.activeThreadKey));

  const keys = getVisibleThreadKeys()
    .map((key) => {
      const msgs = getThreadMessages(key);
      const lastMsg = msgs[msgs.length - 1];
      const info = state.knownThreads.get(key);
      const { peerPk, isGroup } = parseThreadKey(key);
      const grp = isGroup ? getGroupByThreadKey(key) : null;
      const unread = countThreadUnread(key);
      const online = isGroup
        ? (grp?.members || []).some((mPk) => mPk !== id.pk && isPeerOnline(mPk))
        : isPeerOnline(peerPk);
      const typ = state.typing.get(key);
      const isTyp = !!typ && typ.untilMs > Date.now();
      const typKind = isTyp ? (typ.kind || "composing") : "";
      const updatedAt = lastMsg?.ts || info?.updatedAt || 0;
      return { key, peerPk, isGroup, grp, unread, online, isTyp, typKind, updatedAt, lastMsg, pinned: !!state.threadMeta.pinned[key] };
    })
    .filter((item) => {
      if (state.threadFilter === "unread") return item.unread > 0;
      if (state.threadFilter === "online") return item.online;
      return true;
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);

  // Signature diff: skip DOM write completely if nothing changed!
  const sig = `${state.mode}|${state.activeThreadKey}|${state.threadFilter}|` + keys.map((k) => {
    const d = k.key !== state.activeThreadKey ? (state.drafts.get(k.key) || "").trim().slice(0, 18) : "";
    const label = k.isGroup ? getThreadTitle(k.key) : peerDisplayName(k.peerPk);
    return `${k.key}:${k.unread}:${k.online ? 1 : 0}:${k.typKind}:${k.pinned ? 1 : 0}:${label}:${k.lastMsg?.id || ""}:${(k.lastMsg?.text || "").slice(0, 20)}:${d}:${formatRelTime(k.updatedAt)}`;
  }).join(";");
  if (!force && sig === dom.sidebarListSig) return;
  dom.sidebarListSig = sig;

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
  const isGroup = !!item.isGroup;
  const prof = !isGroup ? state.profiles.get(item.peerPk) : null;
  const title = isGroup ? getThreadTitle(item.key) : (state.mode === "admin" ? peerDisplayName(item.peerPk) : getThreadTitle(item.key));
  const av = isGroup
    ? { kind: "monogram", value: (title[0] || "G").toUpperCase(), color: colorFromString(item.key) }
    : getAvatarForPubkey(item.peerPk);
  const cc = !isGroup && state.mode === "admin" && prof?.meta?.countryCode ? `<span class="cc-pill">${escapeHtml(prof.meta.countryCode)}</span>` : "";
  const grpBadge = isGroup ? `<span class="group-badge-pill">GROUP</span>` : "";

  const draftText = !isActive ? (state.drafts.get(item.key) || "").trim() : "";
  let subHtml = "";
  if (item.isTyp) subHtml = item.typKind === "recording" ? "recording audio…" : "typing…";
  else if (draftText) subHtml = `<span class="draft-prefix">Draft:</span> ${escapeHtml(draftText.slice(0, 36))}`;
  else if (item.lastMsg) subHtml = escapeHtml((isGroup ? `${item.lastMsg.senderName || "Member"}: ` : "") + describeMessagePreview(item.lastMsg).slice(0, 44));
  else subHtml = escapeHtml(isGroup ? `${item.grp?.members?.length || 1} members · E2EE Group` : (state.mode === "admin" ? getThreadTitle(item.key) : "Start chatting"));

  return `
    <div class="thread-item ${isActive ? "active" : ""}" data-thread-key="${escapeHtml(item.key)}">
      <div class="av-wrap">${renderAvatarHtml(av, "sm")}${item.online ? `<span class="av-online-ring"></span>` : ""}</div>
      <div class="thread-item-main">
        <div class="thread-item-top">
          ${grpBadge}${cc}<span class="thread-item-title">${escapeHtml(title)}</span>
          ${item.updatedAt ? `<span class="thread-item-time">${formatRelTime(item.updatedAt)}</span>` : ""}
        </div>
        <div class="thread-item-sub ${item.isTyp ? "typing" : ""}">${subHtml}</div>
      </div>
      ${item.unread > 0 ? `<span class="thread-unread-pill">${item.unread > 9 ? "9+" : item.unread}</span>` : ""}
    </div>`;
}

function renderOnlineAndFriends(force = false) {
  const now = Date.now();
  const activePeers = Array.from(state.onlineLobby.values())
    .filter((u) => now - u.lastSeen < 55000 && u.pk !== activeIdentity().pk)
    .sort((a, b) => b.lastSeen - a.lastSeen);
  $("stab-online-count").textContent = String(activePeers.length);

  const onlineSig = activePeers.map((u) => `${u.pk}:${u.name}:${u.bio}`).join("|");
  if (force || onlineSig !== dom.onlineSig) {
    dom.onlineSig = onlineSig;
    $("online-list").innerHTML = activePeers.length
      ? activePeers.map((u) => `
          <div class="dir-user-row" data-user-pk="${escapeHtml(u.pk)}">
            <div class="av-wrap">${renderAvatarHtml(getAvatarForPubkey(u.pk), "sm")}<span class="av-online-ring"></span></div>
            <div class="thread-item-main">
              <div class="thread-item-title">${escapeHtml(u.name)}</div>
              <div class="dir-user-bio">${escapeHtml(u.bio || "Online now")}</div>
            </div>
            <button class="dir-user-btn" type="button" data-quick-dm="${escapeHtml(u.pk)}" title="Message">${ICONS.chat(14)}</button>
          </div>`).join("")
      : `<div class="thread-empty-hint">No other users visible online right now. Anyone who opens 5ivesaw.github.io/msg appears here live.</div>`;
  }

  const friends = Object.values(getFriendsMap());
  $("stab-friends-count").textContent = String(friends.length);
  $("saved-count-badge").textContent = String((state.guest.savedMessages || []).length);

  const friendsSig = friends.map((f) => `${f.pk}:${peerDisplayName(f.pk)}:${isPeerOnline(f.pk) ? 1 : 0}`).join("|");
  if (force || friendsSig !== dom.friendsSig) {
    dom.friendsSig = friendsSig;
    $("friends-list").innerHTML = friends.length
      ? friends.map((f) => `
          <div class="dir-user-row" data-user-pk="${escapeHtml(f.pk)}">
            <div class="av-wrap">${renderAvatarHtml(getAvatarForPubkey(f.pk), "sm")}${isPeerOnline(f.pk) ? `<span class="av-online-ring"></span>` : ""}</div>
            <div class="thread-item-main">
              <div class="thread-item-title">${escapeHtml(peerDisplayName(f.pk))}</div>
              <div class="dir-user-bio">${escapeHtml(isPeerOnline(f.pk) ? (peerBio(f.pk) || "Online") : "Offline")}</div>
            </div>
            <button class="dir-user-btn" type="button" data-quick-dm="${escapeHtml(f.pk)}" title="Message">${ICONS.chat(14)}</button>
          </div>`).join("")
      : `<div class="thread-empty-hint">No friends added yet. Click any online user or chat header to add them.</div>`;
  }
}

function renderTopbar() {
  const isKeep = isKeepThread(state.activeThreadKey);
  const isGroup = isGroupThread(state.activeThreadKey);
  const grp = isGroup ? getGroupByThreadKey(state.activeThreadKey) : null;
  const { peerPk } = parseThreadKey(state.activeThreadKey);
  const hasDirectPeer = !!peerPk && !isKeep && !isGroup;

  const title = isKeep
    ? "Keep Memo"
    : (isGroup
      ? getThreadTitle(state.activeThreadKey)
      : (state.activeThreadKey
        ? (state.mode === "admin" ? peerDisplayName(peerPk) : getThreadTitle(state.activeThreadKey))
        : (state.mode === "admin" ? "Admin Inbox" : "Msg")));

  const av = isKeep
    ? { kind: "monogram", value: "K", color: "#6d8dff" }
    : (isGroup
      ? { kind: "monogram", value: (title[0] || "G").toUpperCase(), color: colorFromString(state.activeThreadKey) }
      : (hasDirectPeer ? getAvatarForPubkey(peerPk) : { kind: "monogram", value: "M", color: "#6d8dff" }));
  const avSig = JSON.stringify(av);
  if (dom.topbarAvSig !== avSig) {
    dom.topbarAvSig = avSig;
    $("topbar-avatar-host").innerHTML = renderAvatarHtml(av, "topbar-av");
  }

  $("active-thread-title").textContent = title;

  const typ = state.activeThreadKey && !isKeep ? state.typing.get(state.activeThreadKey) : null;
  const isTyp = !!typ && typ.untilMs > Date.now();
  const online = hasDirectPeer && isPeerOnline(peerPk);
  const subEl = $("active-thread-sub");
  subEl.className = `peer-header-sub ${isTyp ? "typing" : (online ? "online" : "")}`;
  subEl.textContent = isKeep
    ? "Personal E2EE cloud locker · Syncs across devices"
    : (isGroup
      ? (isTyp ? `${typ.name} ${typ.kind === "recording" ? "is recording audio…" : "is typing…"}` : `${grp?.members?.length || 1} members · E2EE Group`)
      : (hasDirectPeer
        ? (isTyp ? (typ.kind === "recording" ? "recording audio…" : "typing…") : (online ? "Online · E2EE" : (peerBio(peerPk) || "End-to-end encrypted")))
        : "Pick a chat to start messaging"));

  $("btn-voice-call").disabled = !hasDirectPeer;
  $("btn-video-call").disabled = !hasDirectPeer;
  updateChatViewCounts();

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
  if (state.mode === "admin" && state.activeThreadKey && !isGroupThread(state.activeThreadKey) && !isKeepThread(state.activeThreadKey)) {
    const { peerPk } = parseThreadKey(state.activeThreadKey);
    const meta = state.profiles.get(peerPk)?.meta;
    const online = isPeerOnline(peerPk);
    strip.hidden = false;
    const textEl = $("context-strip-text");
    if (meta) {
      const loc = [meta.city, meta.country].filter(Boolean).join(", ") || "Unknown";
      const cc = meta.countryCode ? `<span class="cc-pill">${escapeHtml(meta.countryCode)}</span>` : "";
      textEl.innerHTML =
        `<span class="status-dot ${online ? "live" : ""}" style="width:6px;height:6px"></span>` +
        `${cc}<span>${escapeHtml(loc)}</span>` +
        `<span class="ip-tag">${escapeHtml(meta.ip || "—")}</span>` +
        `<span>${escapeHtml(meta.isp || "")} · ${escapeHtml(meta.device || "")}</span>`;
    } else {
      textEl.innerHTML = `<span class="status-dot ${online ? "live" : ""}" style="width:6px;height:6px"></span><span>Peer <span class="ip-tag">${escapeHtml(peerPk.slice(0, 10))}</span> · ${online ? "Online" : "Offline"}</span>`;
    }
    $("context-strip-btn").textContent = "Inspect";
    return;
  }
  strip.hidden = true;
}

function renderTyping() {
  const slot = $("typing-bubble-slot");
  if (!state.activeThreadKey) { slot.classList.remove("open"); return; }
  const t = state.typing.get(state.activeThreadKey);
  const active = !!t && t.untilMs > Date.now();
  if (active) {
    const isRec = t.kind === "recording";
    const recIc = $("typing-rec-ic");
    const dots = $("typing-dots");
    if (recIc) {
      recIc.hidden = !isRec;
      if (isRec && !recIc.innerHTML) recIc.innerHTML = ICONS.mic(13);
    }
    if (dots) dots.hidden = isRec;
    $("typing-label").textContent = isRec ? `${t.name} is recording audio…` : `${t.name} is typing`;
    slot.classList.add("open");
  } else {
    slot.classList.remove("open");
  }
}

function renderStaging() {
  const wrap = $("composer-staging");
  const editEl = $("edit-banner");
  const rep = $("reply-preview");
  const med = $("media-preview");
  const editMediaBtn = $("btn-edit-media");

  if (state.editingMsg) { editEl.hidden = false; $("edit-banner-text").textContent = state.editingMsg.text; }
  else editEl.hidden = true;

  if (state.replyTarget) {
    rep.hidden = false;
    $("reply-preview-author").textContent = `Replying to ${state.replyTarget.author}`;
    $("reply-preview-text").textContent = state.replyTarget.snippet || "Media";
  } else rep.hidden = true;

  if (state.pendingFile) {
    med.hidden = false;
    const tw = $("media-preview-thumb-wrap");
    if (state.pendingFile.kind === "image" || state.pendingFile.kind === "gif") tw.innerHTML = `<img src="${escapeHtml(state.pendingFile.previewUrl)}" alt="" />`;
    else if (state.pendingFile.kind === "video") tw.innerHTML = `<video src="${escapeHtml(state.pendingFile.previewUrl)}" muted></video>`;
    else tw.innerHTML = ICONS.file(18);
    $("media-preview-name").textContent = state.pendingFile.name;
    $("media-preview-meta").textContent = `${state.pendingFile.kind.toUpperCase()} · ${formatBytes(state.pendingFile.size)} · E2EE`;
    if (editMediaBtn) editMediaBtn.hidden = state.pendingFile.kind !== "image";
  } else {
    med.hidden = true;
    if (editMediaBtn) editMediaBtn.hidden = true;
  }

  wrap.hidden = !state.editingMsg && !state.replyTarget && !state.pendingFile;
}

function renderFooter() {
  const { connected, total } = state.relayStatus;
  $("hub-trigger-dot").className = `hub-dot ${connected > 0 ? "live" : ""}`;
  $("hub-trigger-label").textContent = state.mode === "admin" ? `Admin · ${connected}/${total}` : `Live ${connected}/${total}`;
  const theme = THEMES.find((t) => t.id === state.prefs.theme) || THEMES[0];
  $("hub-trigger-sub").textContent = theme.name.split(" ")[0];
}

// ===================== Per-Chat Permanent Shared Photo Albums & Bulletin Notes =====================

function updateChatViewCounts() {
  const key = state.activeThreadKey;
  const albums = key ? Array.from(getOrCreateThreadAlbums(key).values()).filter((a) => !a.deleted) : [];
  const notes = key ? Array.from(getOrCreateThreadNotes(key).values()).filter((n) => !n.deleted) : [];
  const ac = $("cv-albums-count"), nc = $("cv-notes-count");
  if (ac) { ac.hidden = albums.length === 0; ac.textContent = String(albums.length); }
  if (nc) { nc.hidden = notes.length === 0; nc.textContent = String(notes.length); }
}

function setChatView(view) {
  state.chatView = view;
  if (view !== "albums") state.activeAlbumId = null;
  document.querySelectorAll(".cv-tab").forEach((b) => b.classList.toggle("active", b.dataset.cview === view));
  if (!state.activeThreadKey) { syncSelectedChatVisibility(); return; }
  const isChat = view === "chat";
  $("chat-unselected-view").hidden = true;
  $("message-scroll").hidden = !isChat;
  $("composer-dock").hidden = !isChat;
  $("albums-view").hidden = view !== "albums";
  $("notes-view").hidden = view !== "notes";
  $("code-view").hidden = view !== "code";
  if (view === "albums") renderAlbumsView();
  if (view === "notes") renderNotesView();
  if (view === "code") {
    const dot = $("cv-code-live");
    if (dot) dot.hidden = true;
    renderCodeView();
  }
}

let codeLiveDotTimer = null;
function flashCodeLiveDot() {
  const dot = $("cv-code-live");
  if (!dot) return;
  dot.hidden = false;
  if (codeLiveDotTimer) clearTimeout(codeLiveDotTimer);
  codeLiveDotTimer = setTimeout(() => {
    if (state.chatView === "code") dot.hidden = true;
  }, 5500);
}

function updateCodeCollabPill(proj) {
  const pill = $("code-collab-pill");
  if (!pill) return;
  const active = proj?.peerCursor && proj.peerCursor.untilMs > Date.now();
  pill.hidden = !active;
  if (active) {
    pill.textContent = `${proj.peerCursor.name} · ${proj.peerCursor.file} Ln ${proj.peerCursor.line}`;
  }
}

function syncRemoteCodeIntoEditor(proj, fileId, isFromMe) {
  if (isFromMe) return;
  const ta = $("code-textarea");
  if (!ta) { renderCodeView(); return; }
  // If remote added/deleted a file or switched structure, re-render tabs smoothly
  if (!proj.files.has(proj.activeFile) || proj.files.get(proj.activeFile)?.deleted) {
    renderCodeView();
    return;
  }
  const hasTab = $("code-view").querySelector(`[data-code-file="${CSS.escape(fileId)}"]`);
  if (!hasTab && !proj.files.get(fileId)?.deleted) {
    renderCodeView();
    return;
  }
  if (proj.activeFile !== fileId) return;
  const nextContent = proj.files.get(fileId)?.content ?? "";
  if (ta.value === nextContent) return;
  const selStart = ta.selectionStart;
  const selEnd = ta.selectionEnd;
  const scrollTop = ta.scrollTop;
  ta.value = nextContent;
  const maxPos = nextContent.length;
  ta.selectionStart = Math.min(selStart, maxPos);
  ta.selectionEnd = Math.min(selEnd, maxPos);
  ta.scrollTop = scrollTop;
  const gut = $("code-gutter");
  if (gut) { gut.textContent = computeLineNumbers(nextContent); gut.scrollTop = scrollTop; }
}

let codeEphemTimer = null;
let codePersistTimer = null;
function scheduleCodeSync(threadKey, fileObj, cursorLine) {
  if (codeEphemTimer) clearTimeout(codeEphemTimer);
  codeEphemTimer = setTimeout(() => {
    codeEphemTimer = null;
    const id = activeIdentity();
    sendThreadEphemeral(threadKey, {
      type: "code_sync",
      fileId: fileObj.id,
      fileName: fileObj.name,
      byName: id.name,
      content: fileObj.content,
      line: cursorLine
    });
  }, 95);

  if (codePersistTimer) clearTimeout(codePersistTimer);
  codePersistTimer = setTimeout(() => {
    codePersistTimer = null;
    const { threadId } = parseThreadKey(threadKey);
    const id = activeIdentity();
    publishThreadObject(threadKey, `5cf:${threadId}:${fileObj.id}`, {
      v: 2, type: "code_file", threadId,
      fileId: fileObj.id, name: fileObj.name, content: fileObj.content,
      deleted: !!fileObj.deleted, byName: id.name, ts: Date.now()
    }).catch(() => {});
  }, 850);
}

function runCodePreview(proj) {
  const frame = $("code-preview-frame");
  if (!frame || !proj) return;
  state.codeConsoleLines = [];
  renderCodeConsole();
  frame.srcdoc = buildPreviewSrcDoc(proj.files);
}

function renderCodeConsole() {
  const box = $("code-console");
  if (!box) return;
  box.innerHTML = state.codeConsoleLines.length
    ? state.codeConsoleLines.map((l) => `<div class="cc-line ${escapeHtml(l.level || "log")}">${escapeHtml(l.text)}</div>`).join("")
    : `<div class="cc-line muted">Console ready — click Run to execute</div>`;
  box.scrollTop = box.scrollHeight;
}

function openNewCodeFileModal(threadKey, proj) {
  openModal("New Project File", `
    <div><label class="field-label">Filename (e.g. app.js, utils.css, page.html)</label>
      <input id="ncf-name" class="text-input" type="text" maxlength="40" placeholder="game.js" /></div>
    <div class="modal-actions">
      <button id="ncf-cancel" class="btn btn-secondary" type="button">Cancel</button>
      <button id="ncf-create" class="btn btn-primary" type="button">Create File</button>
    </div>`, (body) => {
    const inp = body.querySelector("#ncf-name");
    setTimeout(() => inp.focus(), 20);
    body.querySelector("#ncf-cancel").addEventListener("click", closeModal);
    const go = () => {
      const raw = inp.value.trim().replace(/[^a-zA-Z0-9._-]/g, "");
      if (!raw) { toast("Enter a valid filename"); return; }
      const fileObj = { id: raw, name: raw, content: "", deleted: false, updatedAt: Date.now(), byName: activeIdentity().name };
      proj.files.set(raw, fileObj);
      proj.activeFile = raw;
      const { threadId } = parseThreadKey(threadKey);
      publishThreadObject(threadKey, `5cf:${threadId}:${raw}`, {
        v: 2, type: "code_file", threadId, fileId: raw, name: raw, content: "", deleted: false, byName: activeIdentity().name, ts: fileObj.updatedAt
      }).catch(() => {});
      closeModal();
      renderCodeView();
      toast(`Created ${raw}`);
    };
    body.querySelector("#ncf-create").addEventListener("click", go);
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  });
}

function openCodeCommitModal(threadKey, proj) {
  const commits = Array.from(proj.commits.values()).sort((a, b) => b.ts - a.ts);
  openModal("Project Commits & Snapshots", `
    <div style="display:flex;gap:8px">
      <input id="cc-msg" class="text-input" type="text" maxlength="80" placeholder="Commit message (e.g. Added player controls)…" />
      <button id="cc-save" class="btn btn-primary sm" type="button">Commit</button>
    </div>
    <div class="code-commits-list" style="padding:0;max-height:280px">
      ${commits.length ? commits.map((c) => `
        <div class="code-commit-row">
          <div style="min-width:0;flex:1">
            <div class="code-commit-msg">${escapeHtml(c.msg)}</div>
            <div class="code-commit-meta">${escapeHtml(c.byName)} · ${new Date(c.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · ${c.files.length} files</div>
          </div>
          <button class="btn btn-secondary sm" type="button" data-modal-restore="${escapeHtml(c.id)}">Restore</button>
        </div>`).join("") : `<div class="cc-line muted" style="padding:10px 2px">No commits yet. Save your first snapshot above!</div>`}
    </div>`, (body) => {
    const inp = body.querySelector("#cc-msg");
    setTimeout(() => inp.focus(), 20);
    const saveSnap = async () => {
      const msg = inp.value.trim() || `Snapshot #${proj.commits.size + 1}`;
      const commitId = "c-" + randomId(8);
      const ts = Date.now();
      const snapFiles = Array.from(proj.files.values()).filter((f) => !f.deleted).map((f) => ({ id: f.id, name: f.name, content: f.content }));
      const commitObj = { id: commitId, msg, byName: activeIdentity().name, ts, files: snapFiles };
      proj.commits.set(commitId, commitObj);
      const { threadId } = parseThreadKey(threadKey);
      publishThreadObject(threadKey, `5cc:${threadId}:${commitId}`, {
        v: 2, type: "code_commit", threadId, commitId, msg, byName: commitObj.byName, ts, files: snapFiles
      }).catch(() => {});
      closeModal();
      renderCodeView();
      toast(`Committed: ${msg}`);
    };
    body.querySelector("#cc-save").addEventListener("click", saveSnap);
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") saveSnap(); });
    body.querySelectorAll("[data-modal-restore]").forEach((btn) => btn.addEventListener("click", () => {
      restoreCodeCommit(threadKey, proj, btn.dataset.modalRestore);
      closeModal();
    }));
  });
}

function restoreCodeCommit(threadKey, proj, commitId) {
  const c = proj.commits.get(commitId);
  if (!c) return;
  const { threadId } = parseThreadKey(threadKey);
  const ts = Date.now();
  const byName = activeIdentity().name;
  for (const sf of c.files) {
    const fid = sf.id || sf.name;
    proj.files.set(fid, { id: fid, name: sf.name, content: sf.content, deleted: false, updatedAt: ts, byName });
    publishThreadObject(threadKey, `5cf:${threadId}:${fid}`, {
      v: 2, type: "code_file", threadId, fileId: fid, name: sf.name, content: sf.content, deleted: false, byName, ts
    }).catch(() => {});
  }
  renderCodeView();
  toast(`Restored "${c.msg}"`);
}

function renderCodeView() {
  const host = $("code-view");
  const key = state.activeThreadKey;
  if (!key) { host.innerHTML = `<div class="sub-view-inner"><p class="sub-sub">Select a chat first to start coding together.</p></div>`; return; }
  const proj = getOrCreateCodeProject(key);
  host.innerHTML = renderCodePadShell(proj, { mobilePane: state.codeMobilePane, consoleLines: state.codeConsoleLines });

  const ta = $("code-textarea");
  const gut = $("code-gutter");

  // Run initial live preview right away on desktop or when preview pane is active
  if (window.innerWidth > 820 || state.codeMobilePane === "preview") {
    runCodePreview(proj);
  }

  // Switch files or delete file
  host.querySelectorAll("[data-code-file]").forEach((btn) => btn.addEventListener("click", (e) => {
    const delBtn = e.target.closest("[data-code-del]");
    if (delBtn) {
      e.stopPropagation();
      const fid = delBtn.dataset.codeDel;
      const f = proj.files.get(fid);
      if (f) {
        f.deleted = true;
        f.updatedAt = Date.now();
        const { threadId } = parseThreadKey(key);
        publishThreadObject(key, `5cf:${threadId}:${fid}`, {
          v: 2, type: "code_file", threadId, fileId: fid, name: f.name, content: "", deleted: true, byName: activeIdentity().name, ts: f.updatedAt
        }).catch(() => {});
        renderCodeView();
        toast(`Removed ${f.name}`);
      }
      return;
    }
    proj.activeFile = btn.dataset.codeFile;
    renderCodeView();
  }));

  $("code-add-file")?.addEventListener("click", () => openNewCodeFileModal(key, proj));
  $("code-run-btn")?.addEventListener("click", () => {
    if (window.innerWidth <= 820) {
      state.codeMobilePane = "preview";
      renderCodeView();
      return;
    }
    runCodePreview(proj);
  });
  $("code-commit-btn")?.addEventListener("click", () => openCodeCommitModal(key, proj));
  $("code-export-btn")?.addEventListener("click", () => {
    const html = buildExportBundleHtml(proj.files);
    const blob = new Blob([html], { type: "text/html" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "msg-collab-project.html"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("Exported combined HTML");
  });
  $("code-clear-console")?.addEventListener("click", () => { state.codeConsoleLines = []; renderCodeConsole(); });

  // Mobile pane tabs (Code / Live Preview / Commits)
  host.querySelectorAll("[data-cm-pane]").forEach((btn) => btn.addEventListener("click", () => {
    state.codeMobilePane = btn.dataset.cmPane;
    renderCodeView();
  }));
  host.querySelectorAll("[data-code-restore]").forEach((btn) => btn.addEventListener("click", () => {
    restoreCodeCommit(key, proj, btn.dataset.codeRestore);
  }));

  // Mobile quick-insert coding keys (Tab, {}, (), =>, ;, </>)
  host.querySelectorAll("[data-code-key]").forEach((btn) => btn.addEventListener("click", () => {
    const spec = MOBILE_CODE_KEYS[Number(btn.dataset.codeKey)];
    if (!spec || !ta) return;
    const s = ta.selectionStart ?? ta.value.length;
    const end = ta.selectionEnd ?? ta.value.length;
    ta.value = ta.value.slice(0, s) + spec.insert + ta.value.slice(end);
    const pos = s + spec.insert.length - (spec.back || 0);
    ta.focus();
    ta.selectionStart = ta.selectionEnd = pos;
    ta.dispatchEvent(new Event("input"));
  }));

  if (ta) {
    ta.addEventListener("scroll", () => { if (gut) gut.scrollTop = ta.scrollTop; }, { passive: true });
    ta.addEventListener("input", () => {
      const active = proj.files.get(proj.activeFile);
      if (!active) return;
      active.content = ta.value;
      active.updatedAt = Date.now();
      active.byName = activeIdentity().name;
      if (gut) gut.textContent = computeLineNumbers(ta.value);
      const line = ta.value.slice(0, ta.selectionStart || 0).split("\n").length;
      scheduleCodeSync(key, active, line);
    });
    ta.addEventListener("keydown", (e) => {
      if (e.key === "Tab") {
        e.preventDefault();
        const s = ta.selectionStart ?? 0;
        const end = ta.selectionEnd ?? 0;
        ta.value = ta.value.slice(0, s) + "  " + ta.value.slice(end);
        ta.selectionStart = ta.selectionEnd = s + 2;
        ta.dispatchEvent(new Event("input"));
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        runCodePreview(proj);
        toast("Preview updated", 1100);
      }
    });
  }
}

async function publishThreadObject(threadKey, dTag, payloadObj) {
  const ev = await buildEncryptedThreadEvent(threadKey, dTag, payloadObj);
  await pool.publish(ev, { waitAck: false });
}

function renderAlbumsView() {
  const host = $("albums-view");
  const key = state.activeThreadKey;
  if (!key) { host.innerHTML = `<div class="sub-view-inner"><p class="sub-sub">Select a chat first.</p></div>`; return; }
  const { threadId } = parseThreadKey(key);
  const amap = getOrCreateThreadAlbums(key);
  const albums = Array.from(amap.values()).filter((a) => !a.deleted).sort((a, b) => b.ts - a.ts);

  // Inside a specific Album folder
  if (state.activeAlbumId && amap.has(state.activeAlbumId) && !amap.get(state.activeAlbumId).deleted) {
    const alb = amap.get(state.activeAlbumId);
    const photos = Array.from(alb.photos.values()).sort((a, b) => b.ts - a.ts);
    host.innerHTML = `
      <div class="sub-view-inner">
        <div class="sub-head">
          <div style="display:flex;align-items:center;gap:10px">
            <button id="alb-back-btn" class="btn btn-secondary sm" type="button">← Albums</button>
            <div>
              <h2 class="sub-title">${escapeHtml(alb.name)}</h2>
              <div class="sub-sub">${photos.length} encrypted photo${photos.length === 1 ? "" : "s"} · Permanent</div>
            </div>
          </div>
          <div style="display:flex;gap:8px">
            <label class="btn btn-primary sm" for="alb-add-photos" style="cursor:pointer">+ Add Photos</label>
            <input id="alb-add-photos" type="file" accept="image/*" multiple hidden />
            ${alb.byPk === activeIdentity().pk ? `<button id="alb-del-btn" class="btn btn-danger sm" type="button">Delete Album</button>` : ""}
          </div>
        </div>
        ${photos.length
          ? `<div class="album-photo-grid" id="alb-photo-grid">${photos.map((p) => {
              const u = getCachedMediaUrl(p.media);
              return `<div class="album-photo-tile" data-alb-photo="${escapeHtml(p.id)}">
                ${u ? `<img src="${escapeHtml(u)}" data-lightbox-src="${escapeHtml(u)}" data-lightbox-type="image" alt="" />` : `<div class="media-placeholder" style="width:100%;height:100%;border:none">${ICONS.lock(16)}<span>Decrypting…</span></div>`}
                <div class="album-photo-cap">${escapeHtml(p.byName || "")} · ${formatRelTime(p.ts)}</div>
              </div>`;
            }).join("")}</div>`
          : `<div class="info-card" style="text-align:center;padding:28px"><div class="sub-sub">No photos in "${escapeHtml(alb.name)}" yet. Upload high-res photos that stay organized forever.</div></div>`}
      </div>`;

    host.querySelector("#alb-back-btn").addEventListener("click", () => { state.activeAlbumId = null; renderAlbumsView(); });
    host.querySelector("#alb-del-btn")?.addEventListener("click", async () => {
      alb.deleted = true;
      state.activeAlbumId = null;
      updateChatViewCounts(); renderAlbumsView();
      await publishThreadObject(key, `5alb:${alb.id}`, { v: 2, type: "album", threadId, albumId: alb.id, deleted: true, ts: Date.now() });
      toast("Album deleted");
    });
    host.querySelector("#alb-add-photos").addEventListener("change", async (e) => {
      const files = Array.from(e.target.files || []).filter((f) => f.type.startsWith("image/"));
      if (!files.length) return;
      const id = activeIdentity();
      toast(`Encrypting ${files.length} photo${files.length === 1 ? "" : "s"}…`, 2200);
      for (const f of files) {
        try {
          const media = await prepareEncryptedMedia(f, id.sk, id.pk, { name: f.name });
          const photoId = randomId(14);
          const photoObj = { id: photoId, media, caption: f.name || "", byPk: id.pk, byName: id.name, ts: Date.now() };
          alb.photos.set(photoId, photoObj);
          renderAlbumsView();
          await publishThreadObject(key, `5albimg:${alb.id}:${photoId}`, {
            v: 2, type: "album_photo", threadId, albumId: alb.id, albumName: alb.name, photoId, media, caption: photoObj.caption, byName: id.name, ts: photoObj.ts
          });
        } catch (err) { toast(err.message || "Photo upload failed"); }
      }
      toast(`Added to "${alb.name}"`);
    });
    host.querySelectorAll("[data-lightbox-src]").forEach((el) => el.addEventListener("click", () => openLightbox(el.dataset.lightboxSrc, "image")));
    // Decrypt any uncached album photos lazily
    for (const p of photos) {
      if (!getCachedMediaUrl(p.media)) {
        resolveMediaObjectUrl(p.media).then((objUrl) => {
          const tile = host.querySelector(`[data-alb-photo="${CSS.escape(p.id)}"]`);
          if (tile && objUrl) {
            const ph = tile.querySelector(".media-placeholder");
            if (ph) {
              const img = document.createElement("img");
              img.src = objUrl;
              img.addEventListener("click", () => openLightbox(objUrl, "image"));
              ph.replaceWith(img);
            }
          }
        }).catch(() => {});
      }
    }
    return;
  }

  // Album folders overview
  host.innerHTML = `
    <div class="sub-view-inner">
      <div class="sub-head">
        <div>
          <h2 class="sub-title">Shared Photo Albums</h2>
          <div class="sub-sub">Permanent E2EE folders for this chat — photos never get buried in scroll history.</div>
        </div>
        <button id="btn-new-album" class="btn btn-primary sm" type="button">+ New Album</button>
      </div>
      ${albums.length
        ? `<div class="album-grid">${albums.map((a) => {
            const photos = Array.from(a.photos.values()).sort((x, y) => y.ts - x.ts);
            const coverUrl = photos[0] ? getCachedMediaUrl(photos[0].media) : null;
            return `<button class="album-card" data-open-album="${escapeHtml(a.id)}" type="button">
              <div class="album-cover" data-alb-cover="${escapeHtml(a.id)}">${coverUrl ? `<img src="${escapeHtml(coverUrl)}" alt="" />` : ICONS.folder(28)}</div>
              <div class="album-info">
                <div class="album-name">${escapeHtml(a.name)}</div>
                <div class="album-meta">${photos.length} photo${photos.length === 1 ? "" : "s"} · by ${escapeHtml(a.byName || "")}</div>
              </div>
            </button>`;
          }).join("")}</div>`
        : `<div class="info-card" style="text-align:center;padding:30px 16px"><div style="margin-bottom:8px;color:var(--accent-text)">${ICONS.folder(24)}</div><div style="font-weight:600;margin-bottom:4px">No albums yet</div><div class="sub-sub">Create a folder like "Weekend Trip" or "Screenshots" to organize high-res photos forever.</div></div>`}
    </div>`;

  host.querySelector("#btn-new-album").addEventListener("click", () => {
    openModal("Create Photo Album", `
      <div><label class="field-label">Album Name</label><input id="new-alb-name" class="text-input" type="text" maxlength="48" placeholder="e.g. Weekend Trip, Setup Pics…" /></div>
      <div class="modal-actions"><button id="alb-c" class="btn btn-secondary" type="button">Cancel</button><button id="alb-ok" class="btn btn-primary" type="button">Create Album</button></div>`,
      (body) => {
        const inp = body.querySelector("#new-alb-name");
        const go = async () => {
          const name = inp.value.trim(); if (!name) return;
          const id = activeIdentity();
          const albumId = randomId(12);
          const alb = { id: albumId, name, byPk: id.pk, byName: id.name, ts: Date.now(), deleted: false, photos: new Map() };
          amap.set(albumId, alb);
          state.activeAlbumId = albumId;
          closeModal(); updateChatViewCounts(); renderAlbumsView();
          await publishThreadObject(key, `5alb:${albumId}`, { v: 2, type: "album", threadId, albumId, name, byName: id.name, ts: alb.ts });
        };
        body.querySelector("#alb-ok").addEventListener("click", go);
        inp.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
        body.querySelector("#alb-c").addEventListener("click", closeModal);
        setTimeout(() => inp.focus(), 20);
      });
  });

  host.querySelectorAll("[data-open-album]").forEach((btn) => btn.addEventListener("click", () => {
    state.activeAlbumId = btn.dataset.openAlbum;
    renderAlbumsView();
  }));
  for (const a of albums) {
    const first = Array.from(a.photos.values()).sort((x, y) => y.ts - x.ts)[0];
    if (first && !getCachedMediaUrl(first.media)) {
      resolveMediaObjectUrl(first.media).then((u) => {
        const cov = host.querySelector(`[data-alb-cover="${CSS.escape(a.id)}"]`);
        if (cov && u) cov.innerHTML = `<img src="${escapeHtml(u)}" alt="" />`;
      }).catch(() => {});
    }
  }
}

function renderNotesView() {
  const host = $("notes-view");
  const key = state.activeThreadKey;
  if (!key) { host.innerHTML = `<div class="sub-view-inner"><p class="sub-sub">Select a chat first.</p></div>`; return; }
  const { threadId } = parseThreadKey(key);
  const nmap = getOrCreateThreadNotes(key);
  const notes = Array.from(nmap.values()).filter((n) => !n.deleted).sort((a, b) => b.ts - a.ts);
  const myPk = activeIdentity().pk;

  host.innerHTML = `
    <div class="sub-view-inner">
      <div class="sub-head">
        <div>
          <h2 class="sub-title">Chat Bulletin Notes</h2>
          <div class="sub-sub">Post announcements, ideas &amp; plans with reactions and comments — zero chat clutter.</div>
        </div>
      </div>
      <div class="note-composer">
        <input id="note-title-in" class="text-input" type="text" maxlength="80" placeholder="Note headline (optional)…" />
        <textarea id="note-body-in" class="note-textarea" placeholder="Write a bulletin note, checklist, or link…"></textarea>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <label class="btn btn-secondary sm" for="note-photo-in" style="cursor:pointer">${ICONS.image(14)}<span id="note-photo-label">Attach Photo</span></label>
          <input id="note-photo-in" type="file" accept="image/*" hidden />
          <button id="btn-post-note" class="btn btn-primary sm" type="button">Post Note</button>
        </div>
      </div>
      ${notes.length
        ? notes.map((n) => {
            const comments = Array.from(n.comments.values()).sort((a, b) => a.ts - b.ts);
            const rGrouped = new Map();
            for (const [pk, emo] of n.reactions.entries()) {
              const info = rGrouped.get(emo) || { count: 0, mine: false };
              info.count++; if (pk === myPk) info.mine = true;
              rGrouped.set(emo, info);
            }
            const imgUrl = n.media ? getCachedMediaUrl(n.media) : null;
            return `
              <article class="note-card" data-note-id="${escapeHtml(n.id)}">
                <div class="note-card-head">
                  ${renderAvatarHtml(getAvatarForPubkey(n.byPk), "sm")}
                  <div class="note-card-meta">
                    <div class="note-card-author">${escapeHtml(n.byName || peerDisplayName(n.byPk))}</div>
                    <div class="note-card-time">${new Date(n.ts).toLocaleString()}</div>
                  </div>
                  ${n.byPk === myPk ? `<button class="icon-btn tiny" data-note-del="${escapeHtml(n.id)}" type="button" title="Delete note">${ICONS.trash(14)}</button>` : ""}
                </div>
                ${n.title ? `<div class="note-card-title">${escapeHtml(n.title)}</div>` : ""}
                ${n.body ? `<div class="note-card-body">${renderMarkdown(n.body)}</div>` : ""}
                ${n.media ? `<div data-note-media="${escapeHtml(n.id)}">${imgUrl ? `<img class="note-card-img" src="${escapeHtml(imgUrl)}" data-lightbox-src="${escapeHtml(imgUrl)}" alt="" />` : `<div class="sub-sub">Decrypting photo…</div>`}</div>` : ""}
                <div class="note-card-bar">
                  ${["👍", "❤️", "🔥", "👀"].map((em) => {
                    const info = rGrouped.get(em);
                    return `<button class="react-chip ${info?.mine ? "mine" : ""}" type="button" data-note-react="${escapeHtml(n.id)}" data-note-emo="${em}">${em}${info ? `<span>${info.count}</span>` : ""}</button>`;
                  }).join("")}
                  <span style="margin-left:auto;font-size:11.5px;color:var(--text-muted)">${comments.length} comment${comments.length === 1 ? "" : "s"}</span>
                </div>
                ${comments.length ? `<div class="note-comments">${comments.map((c) => `<div class="note-comment"><strong>${escapeHtml(c.byName)}</strong>${escapeHtml(c.text)}</div>`).join("")}</div>` : ""}
                <form class="note-comment-form" data-note-cform="${escapeHtml(n.id)}">
                  <input class="note-comment-input" type="text" placeholder="Write a comment…" maxlength="300" />
                  <button class="btn btn-secondary sm" type="submit">Post</button>
                </form>
              </article>`;
          }).join("")
        : `<div class="info-card" style="text-align:center;padding:24px"><div class="sub-sub">No bulletin notes in this chat yet. Post one above!</div></div>`}
    </div>`;

  let stagedNoteFile = null;
  host.querySelector("#note-photo-in").addEventListener("change", (e) => {
    stagedNoteFile = e.target.files?.[0] || null;
    host.querySelector("#note-photo-label").textContent = stagedNoteFile ? stagedNoteFile.name.slice(0, 20) : "Attach Photo";
  });
  host.querySelector("#btn-post-note").addEventListener("click", async () => {
    const title = host.querySelector("#note-title-in").value.trim();
    const bodyText = host.querySelector("#note-body-in").value.trim();
    if (!title && !bodyText && !stagedNoteFile) return;
    const id = activeIdentity();
    let media = null;
    if (stagedNoteFile) {
      toast("Encrypting note photo…", 1500);
      try { media = await prepareEncryptedMedia(stagedNoteFile, id.sk, id.pk, { name: stagedNoteFile.name }); }
      catch (err) { toast(err.message || "Photo upload failed"); return; }
    }
    const noteId = randomId(14);
    const note = { id: noteId, title, body: bodyText, media, byPk: id.pk, byName: id.name, ts: Date.now(), deleted: false, comments: new Map(), reactions: new Map() };
    nmap.set(noteId, note);
    updateChatViewCounts(); renderNotesView();
    await publishThreadObject(key, `5note:${noteId}`, { v: 2, type: "note", threadId, noteId, title, body: bodyText, media, byName: id.name, ts: note.ts });
    toast("Note posted");
  });

  host.querySelectorAll("[data-note-del]").forEach((b) => b.addEventListener("click", async () => {
    const nid = b.dataset.noteDel;
    const n = nmap.get(nid);
    if (!n) return;
    n.deleted = true;
    updateChatViewCounts(); renderNotesView();
    await publishThreadObject(key, `5note:${nid}`, { v: 2, type: "note", threadId, noteId: nid, deleted: true, ts: Date.now() });
    toast("Note deleted");
  }));

  host.querySelectorAll("[data-note-react]").forEach((b) => b.addEventListener("click", async () => {
    const nid = b.dataset.noteReact, emo = b.dataset.noteEmo;
    const n = nmap.get(nid); if (!n) return;
    const next = n.reactions.get(myPk) === emo ? "" : emo;
    if (next) n.reactions.set(myPk, next); else n.reactions.delete(myPk);
    renderNotesView();
    await publishThreadObject(key, `5nreact:${nid}:${myPk.slice(0, 10)}`, { v: 2, type: "note_react", threadId, noteId: nid, emoji: next, ts: Date.now() });
  }));

  host.querySelectorAll("[data-note-cform]").forEach((form) => form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const nid = form.dataset.noteCform;
    const inp = form.querySelector(".note-comment-input");
    const txt = inp.value.trim(); if (!txt) return;
    const n = nmap.get(nid); if (!n) return;
    const id = activeIdentity();
    const cid = randomId(12);
    const cObj = { id: cid, byPk: id.pk, byName: id.name, text: txt, ts: Date.now() };
    n.comments.set(cid, cObj);
    renderNotesView();
    await publishThreadObject(key, `5ncom:${nid}:${cid}`, { v: 2, type: "note_comment", threadId, noteId: nid, commentId: cid, text: txt, byName: id.name, ts: cObj.ts });
  }));

  host.querySelectorAll("[data-lightbox-src]").forEach((el) => el.addEventListener("click", () => openLightbox(el.dataset.lightboxSrc, "image")));
  for (const n of notes) {
    if (n.media && !getCachedMediaUrl(n.media)) {
      resolveMediaObjectUrl(n.media).then((u) => {
        const slot = host.querySelector(`[data-note-media="${CSS.escape(n.id)}"]`);
        if (slot && u) {
          slot.innerHTML = `<img class="note-card-img" src="${escapeHtml(u)}" alt="" />`;
          slot.querySelector("img").addEventListener("click", () => openLightbox(u, "image"));
        }
      }).catch(() => {});
    }
  }
}

// ===================== Unified Emoji / Live GIFs / Live Stickers / 6-Layer Collage Picker =====================

function hideGifHoverPreview() {
  const box = $("gif-hover-preview");
  if (box) box.hidden = true;
}

function setPickerMode(mode) {
  hideGifHoverPreview();
  state.pickerMode = mode;
  document.querySelectorAll(".ep-mode-btn").forEach((b) => b.classList.toggle("active", b.dataset.epMode === mode));
  $("ep-pane-emoji").hidden = mode !== "emoji";
  $("ep-pane-gifs").hidden = mode !== "gifs";
  $("ep-pane-stickers").hidden = mode !== "stickers";
  $("ep-pane-collage").hidden = mode !== "collage";
  if (mode === "emoji") renderEmojiPicker();
  else if (mode === "gifs") renderGifPane();
  else if (mode === "stickers") renderStickerPane();
  else renderCollagePane();
}

function toggleEmojiPicker(initialMode = null) {
  if (initialMode && !state.emojiOpen) state.pickerMode = initialMode;
  state.emojiOpen = !state.emojiOpen;
  $("emoji-picker").hidden = !state.emojiOpen;
  $("btn-emoji-picker").classList.toggle("active", state.emojiOpen && state.pickerMode !== "gifs");
  $("btn-gif-picker")?.classList.toggle("active", state.emojiOpen && state.pickerMode === "gifs");
  if (state.emojiOpen) {
    closeShortcodePopup();
    setPickerMode(state.pickerMode);
    const activeSearch = state.pickerMode === "emoji" ? $("ep-search") : (state.pickerMode === "gifs" ? $("gif-search") : (state.pickerMode === "stickers" ? $("stk-search") : null));
    if (activeSearch) {
      setTimeout(() => { activeSearch.removeAttribute("readonly"); activeSearch.focus(); }, 20);
    }
  } else {
    $("ep-search").setAttribute("readonly", "");
    $("gif-search").setAttribute("readonly", "");
    $("stk-search").setAttribute("readonly", "");
  }
}

function closeEmojiPicker() {
  hideGifHoverPreview();
  if (!state.emojiOpen) return;
  state.emojiOpen = false;
  $("emoji-picker").hidden = true;
  $("btn-emoji-picker").classList.remove("active");
  $("btn-gif-picker")?.classList.remove("active");
  $("ep-search").setAttribute("readonly", "");
  $("gif-search").setAttribute("readonly", "");
  $("stk-search").setAttribute("readonly", "");
}

function ensureEmojiCategories() {
  if (state.emojiCatsRendered) return;
  state.emojiCatsRendered = true;
  $("ep-cats").innerHTML = EMOJI_CATEGORIES.map((c) =>
    `<button class="ep-cat-btn" data-ep-cat="${c}" type="button">${c}</button>`
  ).join("");
}

function renderEmojiPicker() {
  ensureEmojiCategories();
  const q = $("ep-search").value.trim();
  $("ep-cats").querySelectorAll(".ep-cat-btn").forEach((btn) => {
    btn.classList.toggle("active", !q && state.emojiCat === btn.dataset.epCat);
  });
  const list = q
    ? searchEmojis(q, 48)
    : EMOJI_DATA.filter((item) => item[3] === state.emojiCat);
  $("ep-grid").innerHTML = list.map(([char, code]) =>
    `<button class="ep-cell" type="button" data-ep-pick="${char}" title=":${code}:">${char}</button>`
  ).join("") || `<div class="picker-status">No emoji found</div>`;
}

async function renderGifPane() {
  const catBar = $("gif-cats");
  if (!catBar.children.length) {
    catBar.innerHTML = GIF_CATEGORIES.map((c) => `<button class="ep-cat-btn" data-gif-cat="${c.id}" type="button">${c.label}</button>`).join("");
  }
  const typedQ = $("gif-search").value.trim();
  catBar.querySelectorAll(".ep-cat-btn").forEach((b) => b.classList.toggle("active", !typedQ && b.dataset.gifCat === state.gifCat));

  const activeCat = GIF_CATEGORIES.find((c) => c.id === state.gifCat) || GIF_CATEGORIES[0];
  const query = typedQ || activeCat.query;
  const seq = ++state.gifReqSeq;
  const grid = $("gif-grid");
  grid.innerHTML = Array.from({ length: 8 }, () => `<div class="picker-skel"></div>`).join("");

  try {
    const items = await fetchGifs(query, 24);
    if (seq !== state.gifReqSeq) return;
    if (!items.length) {
      grid.innerHTML = `<div class="picker-status">No GIFs found for "${escapeHtml(query)}"</div>`;
      return;
    }
    for (const it of items) state.gifItemsMap.set(it.id, it);
    grid.innerHTML = items.map((g) => `
      <button class="gif-cell" type="button" data-gif-send="${escapeHtml(g.id)}" title="${escapeHtml(g.title)}">
        <img src="${escapeHtml(g.thumb)}" alt="${escapeHtml(g.title)}" loading="lazy" decoding="async" />
        <span class="gif-cell-title">${escapeHtml(g.title)}</span>
      </button>`).join("");
  } catch {
    if (seq !== state.gifReqSeq) return;
    grid.innerHTML = `<div class="picker-status">Could not reach GIPHY right now.<br/><button class="btn btn-secondary sm" type="button" id="btn-retry-gifs" style="margin-top:8px">Retry</button></div>`;
    grid.querySelector("#btn-retry-gifs")?.addEventListener("click", () => renderGifPane());
  }
}

async function renderStickerPane() {
  const packBar = $("stk-packs");
  if (!packBar.children.length) {
    packBar.innerHTML = STICKER_CATEGORIES.map((c) => `<button class="ep-cat-btn" data-stk-cat="${c.id}" type="button">${c.label}</button>`).join("");
  }
  const typedQ = $("stk-search").value.trim();
  packBar.querySelectorAll(".ep-cat-btn").forEach((b) => b.classList.toggle("active", !typedQ && b.dataset.stkCat === state.stickerCat));

  const grid = $("stk-grid");
  const attr = $("stk-attr");

  if (!typedQ && state.stickerCat === "custom") {
    if (attr) attr.textContent = "Your saved custom stickers (local)";
    const items = state.customStickers.map((c) => {
      state.stickerItemsMap.set(c.id, { id: c.id, title: c.name || "Sticker", url: "", dataUrl: c.dataUrl, thumb: c.dataUrl, provider: "custom" });
      return `
        <div class="stk-cell" data-stk-send="${escapeHtml(c.id)}" title="${escapeHtml(c.name || "Sticker")}">
          ${renderStickerImgHtml(c, state.customStickers)}
          <button class="stk-layer-add" type="button" data-stk-layer="${escapeHtml(c.id)}" title="Add to 6-layer collage">+</button>
        </div>`;
    }).join("");
    grid.innerHTML = `<button class="stk-cell stk-upload-cell" id="btn-add-custom-stk" type="button">${ICONS.plus(18)}<span>Upload</span></button>${items}`;
    grid.querySelector("#btn-add-custom-stk")?.addEventListener("click", () => $("custom-sticker-input").click());
    return;
  }

  const activeCat = STICKER_CATEGORIES.find((c) => c.id === state.stickerCat) || STICKER_CATEGORIES[0];
  const seq = ++state.stickerReqSeq;
  grid.innerHTML = Array.from({ length: 9 }, () => `<div class="stk-skel"></div>`).join("");

  try {
    let items = [];
    if (!typedQ && activeCat.source === "noto") {
      if (attr) attr.textContent = "Google Noto Animated Stickers (881 real WebPs)";
      items = await fetchNotoAnimatedStickers("", 48);
    } else if (typedQ && activeCat.source === "noto") {
      if (attr) attr.textContent = "Google Noto Animated Stickers";
      items = await fetchNotoAnimatedStickers(typedQ, 48);
    } else {
      const textOnly = !typedQ && activeCat.source === "giphy_text";
      if (attr) attr.textContent = textOnly ? "GIPHY Animated Text Stickers" : "Powered by GIPHY Stickers";
      items = await fetchGiphyStickers(typedQ || activeCat.query, { textOnly, limit: 24 });
    }
    if (seq !== state.stickerReqSeq) return;
    if (!items.length) {
      grid.innerHTML = `<div class="picker-status">No stickers found for "${escapeHtml(typedQ || activeCat.label)}"</div>`;
      return;
    }
    for (const it of items) state.stickerItemsMap.set(it.id, it);
    grid.innerHTML = items.map((s) => `
      <div class="stk-cell" data-stk-send="${escapeHtml(s.id)}" title="${escapeHtml(s.title)}">
        <img class="stk-img" src="${escapeHtml(s.thumb)}" alt="${escapeHtml(s.title)}" loading="lazy" decoding="async" />
        <button class="stk-layer-add" type="button" data-stk-layer="${escapeHtml(s.id)}" title="Add to 6-layer collage">+</button>
      </div>`).join("");
  } catch {
    if (seq !== state.stickerReqSeq) return;
    // Automatic graceful fallback to Google Noto Animated WebP stickers if GIPHY is temporarily busy!
    const fallback = await fetchNotoAnimatedStickers(typedQ, 36).catch(() => []);
    if (seq !== state.stickerReqSeq) return;
    if (fallback.length) {
      if (attr) attr.textContent = "Google Noto Animated Stickers (fallback)";
      for (const it of fallback) state.stickerItemsMap.set(it.id, it);
      grid.innerHTML = fallback.map((s) => `
        <div class="stk-cell" data-stk-send="${escapeHtml(s.id)}" title="${escapeHtml(s.title)}">
          <img class="stk-img" src="${escapeHtml(s.thumb)}" alt="${escapeHtml(s.title)}" loading="lazy" decoding="async" />
          <button class="stk-layer-add" type="button" data-stk-layer="${escapeHtml(s.id)}" title="Add to 6-layer collage">+</button>
        </div>`).join("");
    } else {
      grid.innerHTML = `<div class="picker-status">Could not load stickers right now.<br/><button class="btn btn-secondary sm" type="button" id="btn-retry-stk" style="margin-top:8px">Retry</button></div>`;
      grid.querySelector("#btn-retry-stk")?.addEventListener("click", () => renderStickerPane());
    }
  }
}

function addLayerToCollage(stickerId) {
  if (state.collageLayers.length >= 6) { toast("Max 6 stickers per collage"); return; }
  const item = state.stickerItemsMap.get(stickerId);
  const custom = state.customStickers.find((c) => c.id === stickerId);
  const url = item?.url || "";
  const dataUrl = custom?.dataUrl || item?.dataUrl || "";
  if (!url && !dataUrl) return;
  const idx = state.collageLayers.length;
  const presets = [[30, 48], [68, 48], [50, 32], [50, 68], [26, 72], [74, 28]];
  const [x, y] = presets[idx % presets.length];
  const uid = randomId(8);
  state.collageLayers.push({ uid, id: stickerId, url, dataUrl, title: item?.title || custom?.name || "Sticker", x, y, scale: 1, rot: idx % 2 === 0 ? -6 : 6 });
  state.selectedCollageUid = uid;
  updateCollageBadge();
  setPickerMode("collage");
}

function updateCollageBadge() {
  $("collage-count-badge").textContent = `${state.collageLayers.length}/6`;
  $("col-send-btn").disabled = state.collageLayers.length === 0;
}

function renderCollagePane() {
  updateCollageBadge();
  const canvas = $("collage-canvas");
  canvas.querySelectorAll(".col-layer").forEach((el) => el.remove());
  $("collage-empty-hint").hidden = state.collageLayers.length > 0;

  for (const l of state.collageLayers) {
    const div = document.createElement("div");
    div.className = `col-layer ${l.uid === state.selectedCollageUid ? "selected" : ""}`;
    div.dataset.colUid = l.uid;
    div.style.left = `${l.x}%`;
    div.style.top = `${l.y}%`;
    div.style.transform = `translate(-50%,-50%) scale(${l.scale}) rotate(${l.rot}deg)`;
    div.innerHTML = renderStickerImgHtml(l, state.customStickers, l.dataUrl);
    canvas.appendChild(div);
  }

  const sel = state.collageLayers.find((l) => l.uid === state.selectedCollageUid);
  $("collage-controls").hidden = !sel;
  if (sel) {
    $("col-scale").value = String(sel.scale);
    $("col-rot").value = String(sel.rot);
  }
}

function updateStickerSuggest() {
  const val = $("composer-input").value;
  if (!val.trim() || state.editingMsg || state.emojiOpen || state.shortcodeActive) { hideStickerSuggest(); return; }
  const hits = suggestStickersForText(val, state.customStickers, 6);
  const bar = $("sticker-suggest");
  if (!hits.length) { bar.hidden = true; return; }
  state.stickerSuggestMap.clear();
  for (const h of hits) state.stickerSuggestMap.set(h.id, h);
  bar.hidden = false;
  bar.innerHTML = `<span class="stk-sug-label">Stickers</span>` + hits.map((s) =>
    `<button class="stk-sug-btn" type="button" data-sug-stk="${escapeHtml(s.id)}" title="Send ${escapeHtml(s.title || "Sticker")}">${renderStickerImgHtml(s, state.customStickers)}</button>`
  ).join("");
}

function hideStickerSuggest() {
  const bar = $("sticker-suggest");
  if (bar) bar.hidden = true;
}

function insertAtComposerCursor(str) {
  const ta = $("composer-input");
  const start = ta.selectionStart ?? ta.value.length;
  const end = ta.selectionEnd ?? ta.value.length;
  ta.value = ta.value.slice(0, start) + str + ta.value.slice(end);
  ta.focus();
  ta.selectionStart = ta.selectionEnd = start + str.length;
  autoResizeComposer();
  updateSendButton();
}

function updateShortcodeAutocomplete() {
  const ta = $("composer-input");
  const pos = ta.selectionStart ?? ta.value.length;

  // Auto-convert completed ":sob:" immediately when user types closing colon
  if (ta.value[pos - 1] === ":") {
    const converted = replaceCompletedShortcodes(ta.value);
    if (converted !== ta.value) {
      const diff = ta.value.length - converted.length;
      ta.value = converted;
      ta.selectionStart = ta.selectionEnd = Math.max(0, pos - diff);
      closeShortcodePopup();
      autoResizeComposer();
      updateSendButton();
      return;
    }
  }

  const det = detectShortcodeAtCursor(ta.value, pos);
  if (!det) { closeShortcodePopup(); return; }
  const matches = searchEmojis(det.query, 6);
  if (!matches.length) { closeShortcodePopup(); return; }

  state.shortcodeActive = { ...det, matches, idx: 0 };
  renderShortcodePopup();
}

function renderShortcodePopup() {
  const pop = $("shortcode-popup");
  const sc = state.shortcodeActive;
  if (!sc || !sc.matches.length) { pop.hidden = true; return; }
  pop.hidden = false;
  pop.innerHTML = sc.matches.map(([char, code], i) => `
    <button class="sc-row ${i === sc.idx ? "active" : ""}" data-sc-idx="${i}" type="button">
      <span class="sc-emoji">${char}</span>
      <span class="sc-code">:${escapeHtml(code)}:</span>
    </button>`).join("");
}

function applyShortcodeSelection(idx) {
  const sc = state.shortcodeActive;
  if (!sc || !sc.matches[idx]) return;
  const [char] = sc.matches[idx];
  const ta = $("composer-input");
  ta.value = ta.value.slice(0, sc.start) + char + " " + ta.value.slice(sc.end);
  const newPos = sc.start + char.length + 1;
  ta.focus();
  ta.selectionStart = ta.selectionEnd = newPos;
  closeShortcodePopup();
  autoResizeComposer();
  updateSendButton();
}

function closeShortcodePopup() {
  state.shortcodeActive = null;
  $("shortcode-popup").hidden = true;
}

// ===================== Call UI (Discord-Style 2-Tile Live Stage + Audio Unlock + Mic Picker) =====================

let lastBoundRemoteRev = -1;
let callMicsPopulatedForId = null;

function handleCallLevels({ localLevel, remoteLevel, localSpeaking, remoteSpeaking }) {
  const lt = $("call-tile-local"), rt = $("call-tile-remote");
  const lm = $("call-local-meter"), rm = $("call-remote-meter");
  if (lt) lt.classList.toggle("speaking", !!localSpeaking);
  if (rt) rt.classList.toggle("speaking", !!remoteSpeaking);
  if (lm) lm.style.width = `${Math.min(100, Math.round((localLevel || 0) * 100))}%`;
  if (rm) rm.style.width = `${Math.min(100, Math.round((remoteLevel || 0) * 100))}%`;
}

async function populateCallMicList(callId, activeDeviceId) {
  const sel = $("call-mic-select");
  if (!sel || !navigator.mediaDevices?.enumerateDevices) return;
  if (callMicsPopulatedForId === callId) {
    if (activeDeviceId) sel.value = activeDeviceId;
    return;
  }
  callMicsPopulatedForId = callId;
  try {
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput");
    if (devs.length <= 1) { sel.hidden = true; return; }
    sel.innerHTML = devs.map((d, i) => `<option value="${escapeHtml(d.deviceId)}">${escapeHtml(d.label || `Microphone ${i + 1}`)}</option>`).join("");
    if (activeDeviceId) sel.value = activeDeviceId;
    sel.hidden = false;
  } catch {
    sel.hidden = true;
  }
}

function attemptPlayRemoteAudio(audioEl) {
  if (!audioEl || !audioEl.srcObject) return;
  audioEl.muted = false;
  audioEl.volume = 1;
  const p = audioEl.play();
  if (p && typeof p.then === "function") {
    p.then(() => { $("call-audio-unlock").hidden = true; })
      .catch(() => { $("call-audio-unlock").hidden = false; });
  }
}

let callRingbackActive = false;

function handleCallStateChange(cs) {
  const prevStatus = state.callState.status;
  const pack = state.prefs.soundPack || "auto";
  state.callState = cs;

  // Receiver incoming ringtone
  if (cs.status === "incoming" && prevStatus !== "incoming") startRingtone(state.prefs.sound, pack);
  else if (cs.status !== "incoming") stopRingtone();

  // Caller outgoing ringback ("tuuut… tuuut…" while waiting for peer to pick up!)
  if (cs.status === "outgoing" && !cs.peerJoined) {
    if (!callRingbackActive) {
      callRingbackActive = true;
      startRingback(state.prefs.sound, pack);
    }
  } else if (callRingbackActive) {
    callRingbackActive = false;
    stopRingback();
  }

  if (cs.status === "connected" && prevStatus !== "connected") sfx("call-connect");
  if (cs.status === "idle" && prevStatus !== "idle") {
    lastBoundRemoteRev = -1;
    callMicsPopulatedForId = null;
    sfx(cs.endTone || "call-end");
    if (cs.lastReason) toast(cs.lastReason);
    tryAutoApplyPendingUpdate();
  }
  renderCallUI();
}

function renderCallUI() {
  const cs = state.callState;
  const overlay = $("call-overlay");
  const miniBar = $("call-mini-bar");

  if (cs.status === "idle") {
    overlay.hidden = true; miniBar.hidden = true;
    $("call-audio-unlock").hidden = true;
    $("call-mic-select").hidden = true;
    $("call-remote-video").srcObject = null;
    $("call-remote-audio").srcObject = null;
    $("call-local-video").srcObject = null;
    handleCallLevels({ localLevel: 0, remoteLevel: 0, localSpeaking: false, remoteSpeaking: false });
    return;
  }

  const id = activeIdentity();
  const myAv = getEffectiveAvatar(id.profileObj);
  const peerAv = getAvatarForPubkey(cs.peerPk);
  const peerName = cs.peerName || peerDisplayName(cs.peerPk);

  const statusLabel =
    cs.status === "incoming" ? `Incoming ${cs.video ? "video" : "voice"} call…` :
    cs.status === "outgoing" ? (cs.peerJoined ? `${peerName} joined — connecting audio…` : `Ringing ${peerName}…`) :
    cs.status === "connecting" ? (cs.peerJoined ? `${peerName} joined — securing P2P audio…` : "Connecting P2P audio…") :
    `Connected · ${formatDuration(cs.durationSec)}`;

  const rVid = $("call-remote-video"), rAud = $("call-remote-audio"), lVid = $("call-local-video");
  rVid.muted = true; // ALWAYS mute <video> so <audio> exclusively plays remote voice cleanly!
  const audioStream = cs.remoteAudioStream || cs.remoteStream;
  const videoStream = cs.remoteVideoStream || cs.remoteStream;
  if ((audioStream || videoStream) && (rAud.srcObject !== audioStream || rVid.srcObject !== videoStream || lastBoundRemoteRev !== cs.remoteTrackRev)) {
    lastBoundRemoteRev = cs.remoteTrackRev;
    if (videoStream) {
      rVid.srcObject = videoStream;
      rVid.play().catch(() => {});
    }
    if (audioStream) {
      rAud.srcObject = audioStream;
      attemptPlayRemoteAudio(rAud);
    }
  }
  if (cs.localStream && lVid.srcObject !== cs.localStream) {
    lVid.srcObject = cs.localStream;
    lVid.play().catch(() => {});
  }

  const hasRemoteVideo = (videoStream?.getVideoTracks().some((t) => t.readyState === "live" && t.enabled) || false) && !cs.peerCamOff;
  const hasLocalVideo = cs.localStream?.getVideoTracks().some((t) => t.readyState === "live" && t.enabled) || cs.sharingScreen;

  if (cs.minimized && cs.status !== "incoming") {
    overlay.hidden = true; miniBar.hidden = false;
    $("call-mini-label").textContent = `${peerName} · ${statusLabel}`;
    $("call-mini-sas").hidden = !cs.sas;
    $("call-mini-sas").innerHTML = cs.sas ? `${ICONS.shieldCheck(12)}<span>${cs.sas}</span>` : "";
    $("call-mini-mute").innerHTML = cs.muted ? ICONS.micOff(14) : ICONS.mic(14);
    $("call-mini-expand").innerHTML = ICONS.maximize(14);
    return;
  }

  miniBar.hidden = true; overlay.hidden = false;
  $("call-peer-avatar-host").innerHTML = renderAvatarHtml(peerAv, "sm");
  $("call-peer-name").textContent = peerName;
  $("call-status-line").textContent = statusLabel;
  $("call-sas-badge").hidden = !cs.sas;
  if (cs.sas) $("call-sas-badge").innerHTML = `${ICONS.shieldCheck(13)}<span>${cs.sas}</span>`;
  $("btn-call-minimize").innerHTML = ICONS.minimize(15);
  $("btn-call-minimize").hidden = cs.status === "incoming";

  // Two-Participant Live Stage (shows clearly if peer joined, muted, listen-only, or audio flowing!)
  $("call-audio-stage").hidden = !!hasRemoteVideo;
  $("call-local-av").innerHTML = renderAvatarHtml(myAv, "lg");
  $("call-local-name").textContent = `${id.name} (You)`;
  const localSt = $("call-local-state");
  if (cs.receiveOnly) { localSt.textContent = "No mic (Listen-only)"; localSt.className = "call-tile-state warn"; }
  else if (cs.muted) { localSt.textContent = "Mic Muted"; localSt.className = "call-tile-state warn"; }
  else { localSt.textContent = "Mic Live · Speak to test"; localSt.className = "call-tile-state live"; }
  $("call-tile-local").classList.add("joined");

  $("call-remote-av").innerHTML = renderAvatarHtml(peerAv, "lg");
  $("call-remote-name").textContent = peerName;
  const remoteSt = $("call-remote-state");
  $("call-tile-remote").classList.toggle("joined", !!cs.peerJoined || cs.status === "connected");
  if (cs.status === "incoming") { remoteSt.textContent = "Calling you…"; remoteSt.className = "call-tile-state live"; }
  else if (cs.status === "outgoing" && !cs.peerJoined) { remoteSt.textContent = "Ringing (not joined yet)"; remoteSt.className = "call-tile-state"; }
  else if (cs.status !== "connected") { remoteSt.textContent = "Joined · Linking audio…"; remoteSt.className = "call-tile-state warn"; }
  else if (cs.peerReceiveOnly) { remoteSt.textContent = "Joined · Listen-only (no mic)"; remoteSt.className = "call-tile-state warn"; }
  else if (cs.peerMuted) { remoteSt.textContent = "Joined · Muted"; remoteSt.className = "call-tile-state warn"; }
  else if (!cs.hasRemoteAudio) { remoteSt.textContent = "Joined · Waiting for audio…"; remoteSt.className = "call-tile-state warn"; }
  else { remoteSt.textContent = "Joined · Voice Connected"; remoteSt.className = "call-tile-state live"; }

  const st = cs.stats || {};
  const parts = [];
  if (st.candidateType) parts.push(st.candidateType);
  if (typeof st.rttMs === "number") parts.push(`${st.rttMs}ms`);
  if (cs.status === "connected") parts.push(`RX ${st.rxPackets || 0} / TX ${st.txPackets || 0} pkts`);
  else if (cs.iceState && cs.iceState !== "new") parts.push(`ICE: ${cs.iceState}`);
  if (cs.sas) parts.push(`DTLS ${cs.sas}`);
  $("call-telemetry").textContent = parts.length ? parts.join(" · ") : "End-to-end encrypted P2P audio (DTLS-SRTP)";

  lVid.hidden = !hasLocalVideo;
  $("call-incoming-controls").hidden = cs.status !== "incoming";
  $("call-active-controls").hidden = cs.status === "incoming";
  $("btn-call-mute").innerHTML = cs.muted ? ICONS.micOff(18) : ICONS.mic(18);
  $("btn-call-mute").classList.toggle("muted", !!cs.muted);
  $("btn-call-cam").innerHTML = cs.camOff ? ICONS.videoOff(18) : ICONS.video(18);
  $("btn-call-cam").classList.toggle("active", !cs.camOff && hasLocalVideo);
  $("btn-call-screen").innerHTML = ICONS.monitor(18);
  $("btn-call-screen").classList.toggle("active", !!cs.sharingScreen);
  $("btn-call-reconnect").innerHTML = ICONS.refresh(16);
  $("btn-call-hangup").innerHTML = ICONS.phoneOff(18);

  if (cs.status !== "incoming") populateCallMicList(cs.callId, cs.micDeviceId);
}

function getBannerStyleForPubkey(pk) {
  const id = activeIdentity();
  const prof = pk === id.pk ? { bannerColor: id.bannerColor, bannerData: id.bannerData } : (state.profiles.get(pk) || state.onlineLobby.get(pk) || {});
  if (prof.bannerData && prof.bannerData.startsWith("data:image/")) {
    return `background-image:url('${prof.bannerData.replace(/'/g, "%27")}')`;
  }
  const col = prof.bannerColor || colorFromString(pk || "msg");
  return `background:linear-gradient(135deg, ${escapeHtml(col)}, var(--bg-elevated-2))`;
}

function buildSharedMediaStripHtml(threadKey) {
  const msgs = threadKey ? getThreadMessages(threadKey) : [];
  const items = [];
  for (let i = msgs.length - 1; i >= 0 && items.length < 6; i--) {
    const m = msgs[i];
    if (m.unsent) continue;
    if (m.gif && isSafeStickerUrl(m.gif.url)) items.push(m.gif.url);
    else if (m.media && (m.media.kind === "image" || m.media.kind === "gif")) {
      const u = getCachedMediaUrl(m.media);
      if (u) items.push(u);
    }
  }
  if (!items.length) return "";
  return `
    <div class="info-card">
      <div style="display:flex;align-items:center;justify-content:space-between">
        <span style="font-size:11.5px;color:var(--text-muted)">Shared Media (${items.length})</span>
        <button id="insp-all-media" class="code-mini-btn" type="button">View all</button>
      </div>
      <div class="profile-media-strip">
        ${items.map((u) => `<img src="${escapeHtml(u)}" data-insp-lb="${escapeHtml(u)}" alt="" loading="lazy" />`).join("")}
      </div>
    </div>`;
}

function renderInspector() {
  const drawer = $("inspector-drawer");
  if (!state.activeThreadKey) { drawer.hidden = true; state.inspectorOpen = false; return; }
  drawer.hidden = !state.inspectorOpen;
  if (!state.inspectorOpen) return;

  const content = $("inspector-content");
  const { peerPk, isGroup } = parseThreadKey(state.activeThreadKey);

  // ---- Group Chat Inspector Drawer ----
  if (isGroup) {
    const grp = getGroupByThreadKey(state.activeThreadKey);
    const title = getThreadTitle(state.activeThreadKey);
    const members = grp?.members || [activeIdentity().pk];
    const inviteLink = grp ? `${APP_CONFIG.siteUrl.replace(/\/$/, "")}/#g/${encodeGroupInvite(grp)}` : "";
    const mediaStrip = buildSharedMediaStripHtml(state.activeThreadKey);
    $("inspector-title").textContent = "Group Info";

    content.innerHTML = `
      <div class="profile-banner-card">
        <div class="profile-banner-top" style="background:linear-gradient(135deg, ${escapeHtml(colorFromString(state.activeThreadKey))}, var(--bg-elevated-2))"></div>
        <div class="profile-banner-body">
          <div class="profile-banner-av">${renderAvatarHtml({ kind: "monogram", value: (title[0] || "G").toUpperCase(), color: colorFromString(state.activeThreadKey) }, "xl")}</div>
          <div style="font-weight:650;font-size:16px;color:var(--text-primary)">${escapeHtml(title)}</div>
          <div style="font-size:12px;color:var(--text-muted);margin-top:2px">${members.length} member${members.length === 1 ? "" : "s"} · AES-256-GCM E2EE Group</div>
        </div>
      </div>
      <div class="info-card">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px">
          <span style="font-size:11.5px;color:var(--text-muted)">Members (${members.length})</span>
          <button id="insp-add-member" class="code-mini-btn" type="button">+ Add</button>
        </div>
        <div class="group-member-list">
          ${members.map((mpk) => {
            const isMe = mpk === activeIdentity().pk;
            return `
              <div class="group-member-row" ${!isMe ? `data-grp-mem="${escapeHtml(mpk)}" style="cursor:pointer"` : ""}>
                ${renderAvatarHtml(getAvatarForPubkey(mpk), "xs")}
                <div style="min-width:0;flex:1">
                  <div style="font-size:12.5px;font-weight:550;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(isMe ? `${activeIdentity().name} (You)` : peerDisplayName(mpk))}</div>
                  <div style="font-size:11px;color:${isMe || isPeerOnline(mpk) ? "var(--green)" : "var(--text-muted)"}">${isMe ? "Online" : (isPeerOnline(mpk) ? "Online" : "Offline")}</div>
                </div>
              </div>`;
          }).join("")}
        </div>
      </div>
      ${mediaStrip}
      <div style="display:flex;flex-direction:column;gap:8px">
        ${inviteLink ? `<button class="btn btn-primary" id="insp-copy-ginvite" type="button">${ICONS.link(14)}<span>Copy Group Invite Link</span></button>` : ""}
        <button class="btn btn-secondary" id="insp-rename" type="button">${ICONS.edit(14)}<span>Rename Group</span></button>
        <button class="btn btn-secondary" id="insp-copy-chat" type="button">${ICONS.copy(14)}<span>Copy Transcript</span></button>
        <button class="btn btn-secondary" id="insp-recover" type="button">${ICONS.refresh(14)}<span>Recover Hidden / Unsent</span></button>
        <button class="btn btn-danger" id="insp-hide" type="button">${ICONS.trash(14)}<span>Hide Group Locally</span></button>
      </div>`;

    $("insp-copy-ginvite")?.addEventListener("click", () => copyText(inviteLink, "Group E2EE invite link copied"));
    $("insp-add-member")?.addEventListener("click", () => grp && openAddGroupMemberModal(grp));
    $("insp-rename")?.addEventListener("click", () => openRenameModal(state.activeThreadKey));
    $("insp-copy-chat")?.addEventListener("click", () => exportThreadText(state.activeThreadKey));
    $("insp-recover")?.addEventListener("click", openMessageRecoveryModal);
    $("insp-hide")?.addEventListener("click", () => hideThread(state.activeThreadKey));
    $("insp-all-media")?.addEventListener("click", openMediaModal);
    content.querySelectorAll("[data-insp-lb]").forEach((el) => el.addEventListener("click", () => openLightbox(el.dataset.inspLb, "image")));
    content.querySelectorAll("[data-grp-mem]").forEach((el) => el.addEventListener("click", () => openUserProfileModal(el.dataset.grpMem)));
    return;
  }

  // ---- WhatsApp-Style Direct Profile Banner Drawer (Guest + Admin Verification) ----
  if (peerPk) {
    const prof = state.profiles.get(peerPk);
    const meta = prof?.meta || {};
    const name = peerDisplayName(peerPk);
    const bio = peerBio(peerPk);
    const online = isPeerOnline(peerPk);
    const av = getAvatarForPubkey(peerPk);
    const msgs = getThreadMessages(state.activeThreadKey);
    const mediaStrip = buildSharedMediaStripHtml(state.activeThreadKey);
    const isAdminView = state.mode === "admin" && !isKeepThread(state.activeThreadKey);
    $("inspector-title").textContent = isAdminView ? "Visitor Profile & Verification" : "Contact Profile";

    content.innerHTML = `
      <div class="profile-banner-card">
        <div class="profile-banner-top" style="${getBannerStyleForPubkey(peerPk)}"></div>
        <div class="profile-banner-body">
          <div class="profile-banner-av" id="insp-av-zoom" title="View avatar">${renderAvatarHtml(av, "xl")}</div>
          <div style="font-weight:650;font-size:16.5px;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(name)}</div>
          <div style="font-size:12px;color:${online ? "var(--green)" : "var(--text-muted)"};margin-top:2px">${online ? "Online now · E2EE" : "Offline · E2EE"}</div>
          ${bio ? `<div style="font-size:12.5px;color:var(--text-secondary);margin-top:8px;line-height:1.45">${escapeHtml(bio)}</div>` : ""}
        </div>
      </div>
      ${isAdminView ? `
        <div class="info-card">
          <div class="info-kv"><span class="k">IP Address</span><span class="v mono">${escapeHtml(meta.ip || "Unknown")}</span></div>
          <div class="info-kv"><span class="k">Country</span><span class="v">${escapeHtml(meta.country ? `${meta.country}${meta.countryCode ? ` (${meta.countryCode})` : ""}` : "Unknown")}</span></div>
          <div class="info-kv"><span class="k">City / Region</span><span class="v">${escapeHtml([meta.city, meta.region].filter(Boolean).join(", ") || "—")}</span></div>
          <div class="info-kv"><span class="k">ISP / Org</span><span class="v">${escapeHtml(meta.isp || "—")}</span></div>
          <div class="info-kv"><span class="k">Device</span><span class="v">${escapeHtml(meta.device || "—")}</span></div>
          <div class="info-kv"><span class="k">Screen</span><span class="v mono">${escapeHtml(meta.screen || "—")}</span></div>
          <div class="info-kv"><span class="k">Timezone</span><span class="v">${escapeHtml(meta.tz || "—")}</span></div>
          <div class="info-kv"><span class="k">Messages</span><span class="v">${msgs.length}</span></div>
        </div>` : `
        <div class="info-card">
          <div class="info-kv"><span class="k">Encryption</span><span class="v" style="color:var(--green)">Gzip + AES-256-GCM</span></div>
          <div class="info-kv"><span class="k">Voice &amp; Video</span><span class="v">P2P DTLS-SRTP</span></div>
          <div class="info-kv"><span class="k">Messages</span><span class="v">${msgs.length}</span></div>
          <div class="info-kv"><span class="k">Public Key</span><span class="v mono">${escapeHtml(peerPk.slice(0, 14))}…</span></div>
        </div>`}
      ${mediaStrip}
      <div style="display:flex;flex-direction:column;gap:8px">
        ${!isKeepThread(state.activeThreadKey) ? `
          <div class="input-row">
            <button class="btn btn-primary" style="flex:1" id="insp-vcall" type="button">${ICONS.phone(14)}<span>Voice</span></button>
            <button class="btn btn-secondary" style="flex:1" id="insp-vidcall" type="button">${ICONS.video(14)}<span>Video</span></button>
          </div>
          <button class="btn btn-secondary" id="insp-friend" type="button">${isFriend(peerPk) ? ICONS.userCheck(14) : ICONS.userPlus(14)}<span>${isFriend(peerPk) ? "Remove Friend" : "Add Friend"}</span></button>` : ""}
        ${isAdminView && meta.ip ? `<button class="btn btn-secondary" id="insp-copy-ip" type="button">${ICONS.copy(14)}<span>Copy IP Address</span></button>` : ""}
        <button class="btn btn-secondary" id="insp-search-chat" type="button">${ICONS.search(14)}<span>Search in Chat</span></button>
        <button class="btn btn-secondary" id="insp-copy-chat" type="button">${ICONS.copy(14)}<span>Copy Transcript</span></button>
        ${isAdminView ? `<button class="btn btn-secondary" id="insp-rename" type="button">${ICONS.edit(14)}<span>Rename Thread</span></button>` : ""}
        <button class="btn btn-secondary" id="insp-recover" type="button">${ICONS.refresh(14)}<span>Recover Hidden / Unsent</span></button>
        ${isAdminView ? `<button class="btn btn-danger" id="insp-hide" type="button">${ICONS.trash(14)}<span>Hide Locally</span></button>` : ""}
      </div>`;

    if (av.kind === "img") {
      $("insp-av-zoom")?.addEventListener("click", () => openLightbox(av.value, "image"));
    }
    $("insp-vcall")?.addEventListener("click", () => { primeCallAudioElement(); startCallWith(peerPk, false); });
    $("insp-vidcall")?.addEventListener("click", () => { primeCallAudioElement(); startCallWith(peerPk, true); });
    $("insp-friend")?.addEventListener("click", () => toggleFriend(peerPk));
    $("insp-copy-ip")?.addEventListener("click", () => copyText(meta.ip, "IP copied"));
    $("insp-search-chat")?.addEventListener("click", () => openInchatSearch());
    $("insp-copy-chat")?.addEventListener("click", () => exportThreadText(state.activeThreadKey));
    $("insp-rename")?.addEventListener("click", () => openRenameModal(state.activeThreadKey));
    $("insp-recover")?.addEventListener("click", openMessageRecoveryModal);
    $("insp-hide")?.addEventListener("click", () => hideThread(state.activeThreadKey));
    $("insp-all-media")?.addEventListener("click", openMediaModal);
    content.querySelectorAll("[data-insp-lb]").forEach((el) => el.addEventListener("click", () => openLightbox(el.dataset.inspLb, "image")));
  }
}

// ===================== 3-Pane Command Hub =====================

function openHub(initialTab = "quick") {
  closeEmojiPicker();
  closeShortcodePopup();
  state.hubOpen = true;
  state.hubTab = initialTab;
  state.hubIndex = 0;
  $("hub-overlay").hidden = false;
  const inp = $("hub-search-input");
  inp.value = "";
  $("hub-search-clear").hidden = true;
  updateHubRightPane();
  renderHubItems();
  setTimeout(() => { inp.removeAttribute("readonly"); inp.focus(); }, 25);
}

function closeHub() {
  state.hubOpen = false;
  $("hub-overlay").hidden = true;
  $("hub-search-input").setAttribute("readonly", "");
}

function updateHubRightPane() {
  document.querySelectorAll(".hub-rail-btn[data-hub-tab]").forEach((b) => b.classList.toggle("active", b.dataset.hubTab === state.hubTab));
  $("hub-right-sub").textContent = state.prefs.sound.charAt(0).toUpperCase() + state.prefs.sound.slice(1);
  document.querySelectorAll("#hub-sound-group .hub-opt").forEach((b) => {
    const active = b.dataset.sound === state.prefs.sound;
    b.classList.toggle("active", active);
    b.querySelector(".opt-check").innerHTML = active ? ICONS.check(14) : "";
  });
  const packSel = $("hub-sound-pack");
  if (packSel) {
    if (!packSel.options.length) {
      const season = getActiveSeasonInfo();
      packSel.innerHTML = SOUND_PACKS.map((p) => {
        const label = p.id === "auto" ? `Seasonal Auto (${season.label})` : p.name;
        return `<option value="${escapeHtml(p.id)}">${escapeHtml(label)}</option>`;
      }).join("");
    }
    packSel.value = state.prefs.soundPack || "auto";
  }
  document.querySelectorAll("#hub-density-seg .hub-seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.density === state.prefs.density));
  $("hub-toggle-silent").classList.toggle("active", !!state.prefs.silentDefault);
  $("hub-toggle-minimal")?.classList.toggle("active", !!state.prefs.minimalMode);
  $("hub-toggle-blur").classList.toggle("active", !!state.prefs.privacyBlur);
  $("hub-toggle-stealth").classList.toggle("active", !!state.prefs.stealthTitle);
  $("hub-toggle-invisible").classList.toggle("active", !!state.prefs.invisible);
  $("hub-toggle-enter").classList.toggle("active", !!state.prefs.enterToSend);
  $("hub-toggle-discord").classList.toggle("active", !!state.prefs.notifyDiscord);
  $("hub-footer-text").textContent = state.mode === "admin" ? "Admin Active" : "E2EE Active";
}

function togglePrivacyBlur() {
  state.prefs.privacyBlur = !state.prefs.privacyBlur;
  savePrefs(state.prefs);
  scheduleVaultSync();
  applyPrefsToDom();
  updateHubRightPane();
  toast(state.prefs.privacyBlur ? "Privacy blur on (hover to reveal)" : "Privacy blur off");
}

function buildHubItems() {
  const q = $("hub-search-input").value.trim().toLowerCase();
  let items = [];
  if (state.hubTab === "quick") {
    items = [
      { iconHtml: ICONS.users(15), title: "Create E2EE Group Chat", meta: "Multi-user encrypted group", star: true, run: () => { closeHub(); openCreateGroupModal(); } },
      { iconHtml: ICONS.refresh(15), title: "Recover Hidden & Unsent Messages", meta: `${Object.keys(state.threadMeta.deletedForMe || {}).length} hidden · Scan relays`, star: true, run: () => { closeHub(); openMessageRecoveryModal(); } },
      { iconHtml: ICONS.code(15), title: "Multiplayer Code Workspace", meta: "Live HTML/CSS/JS + Commits", star: true, run: () => { closeHub(); setChatView("code"); } },
      { iconHtml: ICONS.keep(15), title: "Keep Memo (Personal Cloud Locker)", meta: "Notes, links & files", kbd: "Ctrl+0", star: true, run: () => { closeHub(); openKeepMemo(); } },
      { iconHtml: ICONS.qr(15), title: "My QR Code & Add Friend by ID", meta: "No phone number needed", star: true, run: () => { closeHub(); openQrConnectModal(); } },
      { iconHtml: ICONS.gamepad(15), title: "Play Multiplayer Games Together", meta: "Lichess, Gartic, Skribbl, Roblox…", kbd: "/games", run: () => { closeHub(); openGamesModal(); } },
      { iconHtml: ICONS.sparkles(15), title: state.prefs.minimalMode ? "Disable Minimalist Mode" : "Enable Minimalist Mode", meta: state.prefs.minimalMode ? "Active" : "Clean hand-drawn look", kbd: "Ctrl+Shift+L", run: () => { closeHub(); toggleMinimalMode(); } },
      { iconHtml: ICONS.user(15), title: "Edit Username, Bio & Avatar", meta: activeIdentity().name, kbd: "Ctrl+P", star: true, run: () => { closeHub(); openProfileModal(); } },
      { iconHtml: ICONS.shieldCheck(15), title: "Saved Account & Sync", meta: state.guest.accountType === "account" ? "Synced" : "Anonymous", run: () => { closeHub(); openAccountModal(); } },
      { iconHtml: ICONS.palette(15), title: "Switch Theme", meta: (THEMES.find((t) => t.id === state.prefs.theme) || THEMES[0]).name, kbd: "Ctrl+T", run: () => { state.hubTab = "themes"; state.hubIndex = 0; updateHubRightPane(); renderHubItems(); } },
      { iconHtml: ICONS.users(15), title: "Online People Directory", meta: `${state.onlineLobby.size} active`, run: () => { state.hubTab = "online"; state.hubIndex = 0; updateHubRightPane(); renderHubItems(); } },
      { iconHtml: ICONS.bookmark(15), title: "Saved Messages", meta: `${(state.guest.savedMessages || []).length} saved`, run: () => { closeHub(); openSavedModal(); } },
      { iconHtml: state.mode === "admin" ? ICONS.lock(15) : ICONS.key(15), title: state.mode === "admin" ? "Lock Admin Mode" : "Unlock Admin Inbox", meta: state.mode === "admin" ? "Active" : "Passphrase", kbd: "Ctrl+Shift+A", run: () => { closeHub(); state.mode === "admin" ? lockAdminMode() : openAdminModal(); } },
      { iconHtml: ICONS.plus(15), title: "New Chat with 5ivesaw", meta: "Fresh thread", kbd: "Ctrl+N", run: () => { closeHub(); createNewAdminThread(); } },
      { iconHtml: ICONS.keyboard(15), title: "Keyboard & Mobile Controls", meta: "All shortcuts & gestures", kbd: "Ctrl+/", run: () => { closeHub(); openShortcutsModal(); } },
      { iconHtml: ICONS.shieldCheck(15), title: state.prefs.privacyBlur ? "Disable Cafe Privacy Blur" : "Enable Cafe Privacy Blur", meta: state.prefs.privacyBlur ? "Blurred" : "Off", kbd: "Ctrl+Shift+P", run: () => { closeHub(); togglePrivacyBlur(); } },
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
    items = Array.from(state.onlineLobby.values())
      .filter((u) => now - u.lastSeen < 55000 && u.pk !== activeIdentity().pk)
      .map((u) => ({
        iconHtml: `<span class="hub-swatch-dot" style="width:9px;height:9px;border:none;background:var(--green)"></span>`,
        title: u.name, meta: u.bio || "Online now", star: isFriend(u.pk),
        run: () => { closeHub(); openUserProfileModal(u.pk); }
      }));
  } else if (state.hubTab === "themes") {
    items = THEMES.map((t, idx) => ({
      iconHtml: `<span class="hub-swatch-dot" style="background:${t.swatch}"></span>`,
      title: t.name, meta: t.sub, star: t.id === state.prefs.theme, kbd: `${idx + 1}`,
      run: () => { setTheme(t.id); toast(`Theme: ${t.name}`); }
    }));
  } else if (state.hubTab === "relays") {
    items = state.relayStatus.relays.map((r) => {
      const c = r.state === "connected" ? "var(--green)" : (r.state === "connecting" ? "var(--amber)" : "var(--danger)");
      return {
        iconHtml: `<span class="hub-swatch-dot" style="width:9px;height:9px;border:none;background:${c}"></span>`,
        title: r.host, meta: r.state === "connected" ? `${r.latencyMs ?? "—"}ms` : r.state, star: r.state === "connected",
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
  if (!items.length) { list.innerHTML = `<div class="thread-empty-hint" style="padding:26px;text-align:center">No results</div>`; return; }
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
  closeEmojiPicker(); closeShortcodePopup();
  $("modal-title").textContent = title;
  $("modal-body").innerHTML = html;
  $("modal-overlay").hidden = false;
  if (onMount) onMount($("modal-body"));
}
function closeModal() {
  if (typeof state.activeModalCleanup === "function") {
    try { state.activeModalCleanup(); } catch {}
    state.activeModalCleanup = null;
  }
  $("modal-overlay").hidden = true;
  tryAutoApplyPendingUpdate();
}

function openCreateGroupModal() {
  const myPk = activeIdentity().pk;
  const candidates = new Map();
  for (const f of Object.values(getFriendsMap())) {
    if (f?.pk && f.pk !== myPk) candidates.set(f.pk, { pk: f.pk, name: peerDisplayName(f.pk), sub: isPeerOnline(f.pk) ? "Friend · Online" : "Friend" });
  }
  const now = Date.now();
  for (const u of state.onlineLobby.values()) {
    if (u.pk !== myPk && now - u.lastSeen < 55000 && !candidates.has(u.pk)) {
      candidates.set(u.pk, { pk: u.pk, name: u.name, sub: "Online now" });
    }
  }
  const list = Array.from(candidates.values());

  const html = `
    <div style="font-size:12.5px;color:var(--text-secondary)">Create a real end-to-end encrypted group chat with a random 256-bit group key. Invite friends now or share the group link anytime!</div>
    <div>
      <label class="field-label">Group Name</label>
      <input id="cg-title" class="text-input" type="text" autocomplete="off" maxlength="48" placeholder="e.g. Squad Chat" />
    </div>
    <div>
      <label class="field-label">Select Members (${list.length} available)</label>
      ${list.length
        ? `<div class="group-pick-list">${list.map((c) => `
            <label class="group-pick-row">
              <input type="checkbox" value="${escapeHtml(c.pk)}" />
              ${renderAvatarHtml(getAvatarForPubkey(c.pk), "xs")}
              <div style="min-width:0;flex:1">
                <div style="font-size:13px;font-weight:550;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(c.name)}</div>
                <div style="font-size:11px;color:var(--text-muted)">${escapeHtml(c.sub)}</div>
              </div>
            </label>`).join("")}</div>`
        : `<div class="info-card" style="font-size:12px;color:var(--text-muted)">No friends/online users visible yet — you can still create the group and copy its E2EE invite link!</div>`}
    </div>
    <div>
      <label class="field-label">Or Join Existing Group via Invite Link</label>
      <div class="input-row">
        <input id="cg-join-link" class="text-input" type="text" autocomplete="off" placeholder="Paste #g/… group invite link" />
        <button id="cg-join-btn" class="btn btn-secondary sm" type="button">Join</button>
      </div>
    </div>
    <div class="modal-actions">
      <button id="cg-cancel" class="btn btn-secondary" type="button">Cancel</button>
      <button id="cg-create" class="btn btn-primary" type="button">Create Group</button>
    </div>`;

  openModal("Create E2EE Group Chat", html, (body) => {
    body.querySelector("#cg-cancel").addEventListener("click", closeModal);
    body.querySelector("#cg-join-btn").addEventListener("click", () => {
      const grp = decodeGroupInvite(body.querySelector("#cg-join-link").value);
      if (!grp) { toast("Invalid group invite link"); return; }
      const key = saveGroup(grp);
      closeModal();
      selectThread(key);
      toast(`Joined group "${grp.name}"!`);
    });
    body.querySelector("#cg-create").addEventListener("click", async () => {
      const name = body.querySelector("#cg-title").value.trim() || "Squad Chat";
      const picked = Array.from(body.querySelectorAll('input[type="checkbox"]:checked')).map((el) => el.value);
      const grp = {
        id: "g-" + randomId(10),
        name,
        key: generateSymmetricKeyB64(),
        createdBy: myPk,
        members: Array.from(new Set([myPk, ...picked])),
        createdAt: Date.now()
      };
      const key = saveGroup(grp);
      for (const pk of picked) publishGroupInviteToPeer(pk, grp);
      closeModal();
      selectThread(key);
      const link = `${APP_CONFIG.siteUrl.replace(/\/$/, "")}/#g/${encodeGroupInvite(grp)}`;
      toast(`Created group "${name}"`, 4500, { actionLabel: "Copy Link", onAction: () => copyText(link, "Group invite link copied") });
    });
    setTimeout(() => body.querySelector("#cg-title")?.focus(), 20);
  });
}

function openAddGroupMemberModal(grp) {
  const existing = new Set(grp.members || []);
  const candidates = [];
  for (const f of Object.values(getFriendsMap())) {
    if (f?.pk && !existing.has(f.pk)) candidates.push({ pk: f.pk, name: peerDisplayName(f.pk), sub: "Friend" });
  }
  const now = Date.now();
  for (const u of state.onlineLobby.values()) {
    if (!existing.has(u.pk) && now - u.lastSeen < 55000 && !candidates.some((c) => c.pk === u.pk)) {
      candidates.push({ pk: u.pk, name: u.name, sub: "Online now" });
    }
  }
  const inviteLink = `${APP_CONFIG.siteUrl.replace(/\/$/, "")}/#g/${encodeGroupInvite(grp)}`;
  const html = `
    ${candidates.length
      ? `<div class="group-pick-list">${candidates.map((c) => `
          <button class="fwd-row" data-add-gmem="${escapeHtml(c.pk)}" type="button">
            ${renderAvatarHtml(getAvatarForPubkey(c.pk), "xs")}
            <div style="min-width:0;flex:1">
              <div style="font-size:13px;font-weight:550">${escapeHtml(c.name)}</div>
              <div style="font-size:11px;color:var(--text-muted)">${escapeHtml(c.sub)}</div>
            </div>
            ${ICONS.userPlus(14)}
          </button>`).join("")}</div>`
      : `<div class="info-card" style="font-size:12.5px;color:var(--text-muted)">Everyone in your online/friends list is already in this group. Share the invite link below!</div>`}
    <div class="modal-actions">
      <button id="agm-copy" class="btn btn-primary" type="button">${ICONS.link(14)}<span>Copy Group Invite Link</span></button>
    </div>`;
  openModal(`Add Member to ${grp.name}`, html, (body) => {
    body.querySelector("#agm-copy").addEventListener("click", () => copyText(inviteLink, "Group invite link copied"));
    body.querySelectorAll("[data-add-gmem]").forEach((btn) => btn.addEventListener("click", async () => {
      const pk = btn.dataset.addGmem;
      grp.members = Array.from(new Set([...(grp.members || []), pk]));
      saveGroup(grp, { resubscribe: false });
      await publishGroupInviteToPeer(pk, grp);
      closeModal();
      renderInspector();
      toast(`Invited ${peerDisplayName(pk)} to ${grp.name}`);
    }));
  });
}

function openUserProfileModal(pk) {
  const av = getAvatarForPubkey(pk);
  const html = `
    <div class="profile-banner-card">
      <div class="profile-banner-top" style="${getBannerStyleForPubkey(pk)}"></div>
      <div class="profile-banner-body">
        <div class="profile-banner-av" id="up-av-zoom">${renderAvatarHtml(av, "xl")}</div>
        <div style="font-weight:650;font-size:17px">${escapeHtml(peerDisplayName(pk))}</div>
        <div style="font-size:12px;color:${isPeerOnline(pk) ? "var(--green)" : "var(--text-muted)"};margin-top:2px">${isPeerOnline(pk) ? "Online now" : "Offline"}</div>
        <div style="font-size:13px;color:var(--text-body);margin-top:8px">${escapeHtml(peerBio(pk) || "Just hanging out on Msg.")}</div>
      </div>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
      <button id="up-msg" class="btn btn-primary" type="button">${ICONS.chat(14)}<span>Message</span></button>
      <button id="up-friend" class="btn btn-secondary" type="button">${isFriend(pk) ? ICONS.userCheck(14) : ICONS.userPlus(14)}<span>${isFriend(pk) ? "Friends" : "Add Friend"}</span></button>
      <button id="up-vcall" class="btn btn-secondary" type="button">${ICONS.phone(14)}<span>Voice Call</span></button>
      <button id="up-vidcall" class="btn btn-secondary" type="button">${ICONS.video(14)}<span>Video Call</span></button>
    </div>`;
  openModal("Profile", html, (body) => {
    if (av.kind === "img") body.querySelector("#up-av-zoom")?.addEventListener("click", () => openLightbox(av.value, "image"));
    body.querySelector("#up-msg").addEventListener("click", () => { closeModal(); openDmWithPeer(pk); });
    body.querySelector("#up-friend").addEventListener("click", () => { toggleFriend(pk); closeModal(); });
    body.querySelector("#up-vcall").addEventListener("click", () => { primeCallAudioElement(); closeModal(); startCallWith(pk, false); });
    body.querySelector("#up-vidcall").addEventListener("click", () => { primeCallAudioElement(); closeModal(); startCallWith(pk, true); });
  });
}

function openAccountModal() {
  const isAcct = state.guest.accountType === "account";
  const html = `
    <div style="font-size:13px;color:var(--text-secondary);line-height:1.55">
      Zero servers or emails needed. Pick any <strong>Username + Secret Passphrase</strong> to derive a persistent encrypted account — sign in from any device to restore your friends, bio, saved chats &amp; DMs.
    </div>
    ${isAcct ? `<div class="info-card"><div class="info-kv"><span class="k">Signed in as</span><span class="v">${escapeHtml(state.guest.accountUsername || state.guest.name)}</span></div><div class="info-kv"><span class="k">Key</span><span class="v mono">${escapeHtml(state.guest.pk.slice(0, 16))}…</span></div></div>` : ""}
    <form id="acct-form" autocomplete="off" style="display:flex;flex-direction:column;gap:12px">
      <div><label class="field-label">Account Handle</label><input id="acct-user" class="text-input" type="text" autocomplete="off" placeholder="e.g. alex99" value="${escapeHtml(state.guest.accountUsername || state.guest.name || "")}" /></div>
      <div><label class="field-label">Secret Passphrase (min 6 chars)</label><input id="acct-pass" class="text-input" type="password" autocomplete="new-password" placeholder="Keep this private — never leaves your device" /></div>
      <div id="acct-err" style="font-size:12px;color:var(--danger)" hidden></div>
      <div class="modal-actions"><button id="acct-cancel" class="btn btn-secondary" type="button">Cancel</button><button id="acct-go" class="btn btn-primary" type="submit">${isAcct ? "Switch Account" : "Sign In / Create"}</button></div>
    </form>`;
  openModal("Saved Account & Sync", html, (body) => {
    body.querySelector("#acct-cancel").addEventListener("click", closeModal);
    body.querySelector("#acct-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const u = body.querySelector("#acct-user").value.trim(), p = body.querySelector("#acct-pass").value;
      const err = body.querySelector("#acct-err");
      if (u.length < 2 || p.length < 6) { err.textContent = "Enter a handle (2+ chars) and passphrase (6+ chars)."; err.hidden = false; return; }
      const btn = body.querySelector("#acct-go");
      btn.disabled = true; btn.textContent = "Deriving key…";
      const kp = await accountKeypairFromCredentials(u, p);
      Object.assign(state.guest, { sk: kp.sk, pk: kp.pk, accountType: "account", accountUsername: u, name: state.guest.name || u, customized: true });
      const tid = "main";
      state.guest.threads = [{ id: tid, title: `Direct with ${APP_CONFIG.defaultAdminName}`, createdAt: Date.now() }];
      state.guest.activeThreadId = tid;
      saveGuestSession(state.guest);
      state.messagesByThread.clear(); invalidateThreadSort(); state.knownThreads.clear();
      state.activeThreadKey = ensureKnownThread(APP_CONFIG.adminPubkey, tid, null, Date.now());
      setupSubscriptions(); syncAccountVault(); broadcastLobbyPresence(); renderAll(); closeModal();
      toast(`Signed into "${u}"`);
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
    : `<div style="text-align:center;color:var(--text-muted);padding:24px 8px">No saved messages yet. Right-click or click ⋯ on any message to save it.</div>`;
  openModal("Saved Messages", html, (body) => {
    body.querySelectorAll("[data-saved-copy]").forEach((b) => b.addEventListener("click", () => copyText(b.dataset.savedCopy, "Copied")));
    body.querySelectorAll("[data-saved-del]").forEach((b) => b.addEventListener("click", () => {
      state.guest.savedMessages = (state.guest.savedMessages || []).filter((x) => x.id !== b.dataset.savedDel);
      saveGuestSession(state.guest); syncAccountVault(); renderOnlineAndFriends(); openSavedModal();
    }));
  });
}

function openThemesModal() {
  const html = `
    <div style="font-size:13px;color:var(--text-secondary)">Choose your look. Obsidian Mist is default; switch anytime.</div>
    <div class="theme-grid">
      ${THEMES.map((t) => `<button class="theme-card ${t.id === state.prefs.theme ? "active" : ""}" data-pick-theme="${t.id}" type="button"><span class="theme-swatch-ring" style="background:${t.swatch}"></span><div><div class="theme-card-name">${escapeHtml(t.name)}</div><div class="theme-card-sub">${escapeHtml(t.sub)}</div></div></button>`).join("")}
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
  const draft = isAdmin
    ? { name: state.prefs.adminName || APP_CONFIG.defaultAdminName, bio: state.prefs.adminBio || "", bannerColor: state.prefs.adminBannerColor || "", bannerData: state.prefs.adminBannerData || "", avatarType: state.prefs.adminAvatarType || "monogram", avatarColor: state.prefs.adminAvatarColor || "#6d8dff", avatarEmoji: state.prefs.adminAvatarEmoji || "", avatarUrl: state.prefs.adminAvatarUrl || "", avatarData: state.prefs.adminAvatarData || "" }
    : { ...state.guest };

  const html = `
    <div class="profile-banner-card">
      <div id="prof-banner-top" class="banner-preview-bar">
        <label class="btn btn-secondary sm" for="prof-banner-up" style="cursor:pointer;background:rgba(15,18,26,0.78)">Banner Photo<input id="prof-banner-up" type="file" accept="image/*" hidden /></label>
        <button id="prof-banner-clear" class="btn btn-secondary sm" type="button" style="background:rgba(15,18,26,0.78)" hidden>Clear</button>
      </div>
      <div class="profile-banner-body" style="display:flex;align-items:flex-end;gap:12px">
        <div id="prof-preview-av" class="profile-banner-av" style="margin-bottom:0;cursor:default"></div>
        <div style="min-width:0;flex:1;padding-bottom:2px">
          <div id="prof-preview-name" style="font-weight:600;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis"></div>
          <div id="prof-preview-bio" style="font-size:12px;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis"></div>
        </div>
      </div>
    </div>
    <div><label class="field-label">Banner Color</label><div class="swatch-grid" id="prof-banner-colors">${AVATAR_COLORS.map((c) => `<button class="swatch ${draft.bannerColor === c ? "active" : ""}" data-bcolor="${c}" style="background:${c}" type="button"></button>`).join("")}</div></div>
    <div><label class="field-label">Username</label><div class="input-row"><input id="prof-name" class="text-input" type="text" autocomplete="off" maxlength="36" placeholder="Any display name" value="${escapeHtml(draft.name || "")}" />${!isAdmin ? `<button id="prof-roll" class="btn btn-secondary" type="button" title="Random alias">${ICONS.shuffle(15)}</button>` : ""}</div></div>
    <div><label class="field-label">About Me (visible to online users)</label><input id="prof-bio" class="text-input" type="text" autocomplete="off" maxlength="100" placeholder="Short status or bio…" value="${escapeHtml(draft.bio || "")}" /></div>
    <div><label class="field-label">Profile Picture</label><div class="tab-strip"><button class="tab-btn ${draft.avatarType === "monogram" ? "active" : ""}" data-ptab="monogram" type="button">Initial</button><button class="tab-btn ${draft.avatarType === "upload" ? "active" : ""}" data-ptab="upload" type="button">Upload</button><button class="tab-btn ${draft.avatarType === "url" ? "active" : ""}" data-ptab="url" type="button">Image URL</button><button class="tab-btn ${draft.avatarType === "emoji" ? "active" : ""}" data-ptab="emoji" type="button">Symbol</button></div></div>
    <div id="prof-tab-panel"></div>
    <div class="modal-actions"><button id="prof-cancel" class="btn btn-secondary" type="button">Cancel</button><button id="prof-save" class="btn btn-primary" type="button">Save Profile</button></div>`;

  openModal(isAdmin ? "Admin Identity" : "Your Identity", html, (body) => {
    const updatePreview = () => {
      body.querySelector("#prof-preview-av").innerHTML = renderAvatarHtml(getEffectiveAvatar(draft), "lg");
      body.querySelector("#prof-preview-name").textContent = draft.name || draft.defaultAlias || "Anonymous";
      body.querySelector("#prof-preview-bio").textContent = draft.bio || "Public bio shown to online users";
      const bTop = body.querySelector("#prof-banner-top");
      const bClear = body.querySelector("#prof-banner-clear");
      if (draft.bannerData) {
        bTop.style.background = "";
        bTop.style.backgroundImage = `url('${draft.bannerData}')`;
        bClear.hidden = false;
      } else {
        bTop.style.backgroundImage = "";
        bTop.style.background = `linear-gradient(135deg, ${draft.bannerColor || draft.avatarColor || "#6d8dff"}, var(--bg-elevated-2))`;
        bClear.hidden = !draft.bannerColor;
      }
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
          draft.avatarData = await compressImageFile(f, { maxDim: 160, maxBytes: 14000, square: true });
          updatePreview();
        });
      } else {
        panel.innerHTML = `<input id="prof-url" class="text-input" type="url" placeholder="https://example.com/avatar.png" value="${escapeHtml(draft.avatarUrl || "")}" />`;
        panel.querySelector("#prof-url").addEventListener("input", (e) => { draft.avatarUrl = e.target.value.trim(); updatePreview(); });
      }
    };
    body.querySelector("#prof-banner-up").addEventListener("change", async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      draft.bannerData = await compressImageFile(f, { maxDim: 480, maxBytes: 16000, square: false });
      updatePreview();
    });
    body.querySelector("#prof-banner-clear").addEventListener("click", () => { draft.bannerData = ""; draft.bannerColor = ""; updatePreview(); });
    body.querySelectorAll("[data-bcolor]").forEach((b) => b.addEventListener("click", () => {
      draft.bannerData = "";
      draft.bannerColor = b.dataset.bcolor;
      body.querySelectorAll("[data-bcolor]").forEach((x) => x.classList.toggle("active", x === b));
      updatePreview();
    }));
    body.querySelector("#prof-name").addEventListener("input", (e) => { draft.name = e.target.value.trim(); updatePreview(); });
    body.querySelector("#prof-bio").addEventListener("input", (e) => { draft.bio = e.target.value.trim(); updatePreview(); });
    body.querySelector("#prof-roll")?.addEventListener("click", () => { const a = randomGuestAlias(); draft.name = a; body.querySelector("#prof-name").value = a; updatePreview(); });
    body.querySelectorAll(".tab-btn").forEach((b) => b.addEventListener("click", () => { draft.avatarType = b.dataset.ptab; renderTab(); updatePreview(); }));
    body.querySelector("#prof-cancel").addEventListener("click", closeModal);
    body.querySelector("#prof-save").addEventListener("click", () => {
      if (isAdmin) {
        Object.assign(state.prefs, { adminName: draft.name || APP_CONFIG.defaultAdminName, adminBio: draft.bio || "", adminBannerColor: draft.bannerColor || "", adminBannerData: draft.bannerData || "", adminAvatarType: draft.avatarType, adminAvatarColor: draft.avatarColor, adminAvatarEmoji: draft.avatarEmoji, adminAvatarUrl: draft.avatarUrl, adminAvatarData: draft.avatarData });
        savePrefs(state.prefs);
      } else {
        Object.assign(state.guest, { name: draft.name, bio: draft.bio || "", bannerColor: draft.bannerColor || "", bannerData: draft.bannerData || "", avatarType: draft.avatarType, avatarColor: draft.avatarColor, avatarEmoji: draft.avatarEmoji, avatarUrl: draft.avatarUrl, avatarData: draft.avatarData, customized: true });
        saveGuestSession(state.guest);
      }
      state.syncedProfilesTo.clear();
      if (state.activeThreadKey && !isGroupThread(state.activeThreadKey)) publishProfileTo(parseThreadKey(state.activeThreadKey).peerPk).catch(() => {});
      broadcastLobbyPresence(); syncAccountVault(); renderSidebar(true); renderTopbar(); if (state.inspectorOpen) renderInspector(); closeModal(); toast("Profile saved");
    });
    renderTab(); updatePreview();
  });
}

function openAdminModal() {
  const html = `
    <div style="font-size:13px;color:var(--text-secondary)">Decrypt your Admin key locally to view all visitor chats, IP verification info, and reply live.</div>
    <form id="admin-form" autocomplete="off" style="display:flex;flex-direction:column;gap:12px">
      <div><label class="field-label">Admin Passphrase</label><input id="admin-pass" class="text-input" type="password" autocomplete="new-password" placeholder="Enter passphrase…" /></div>
      <label class="checkbox-row"><input id="admin-remember" type="checkbox" checked /><span>Remember Admin on this device</span></label>
      <div id="admin-err" style="font-size:12px;color:var(--danger)" hidden></div>
      <div class="modal-actions"><button id="admin-cancel" class="btn btn-secondary" type="button">Cancel</button><button id="admin-unlock" class="btn btn-primary" type="submit">Unlock Inbox</button></div>
    </form>`;
  openModal("Unlock Admin Mode", html, (body) => {
    const inp = body.querySelector("#admin-pass"), err = body.querySelector("#admin-err"), btn = body.querySelector("#admin-unlock");
    body.querySelector("#admin-cancel").addEventListener("click", closeModal);
    body.querySelector("#admin-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const pass = inp.value.trim(); if (!pass) return;
      btn.disabled = true; btn.textContent = "Decrypting…"; err.hidden = true;
      try {
        const kp = await unlockAdminVault(APP_CONFIG.adminVault, pass);
        if (kp.pk !== APP_CONFIG.adminPubkey) throw new Error("Mismatch");
        state.admin = kp;
        if (body.querySelector("#admin-remember").checked) saveRememberedAdmin(kp);
        enterAdminMode(); closeModal(); sfx("unlock"); toast("Admin unlocked");
      } catch {
        err.textContent = "Incorrect passphrase."; err.hidden = false;
        btn.disabled = false; btn.textContent = "Unlock Inbox"; inp.select();
      }
    });
    setTimeout(() => inp.focus(), 30);
  });
}

function enterAdminMode() {
  state.mode = "admin"; state.activeThreadKey = null; state.replyTarget = null; state.editingMsg = null;
  clearPendingFile(); state.syncedProfilesTo.clear();
  state.messagesByThread.clear(); invalidateThreadSort(); state.knownThreads.clear();
  setupSubscriptions(); applyPendingDeepLink(); broadcastLobbyPresence(); renderAll();
}

function lockAdminMode() {
  state.mode = "guest"; state.admin = null; saveRememberedAdmin(null);
  state.replyTarget = null; state.editingMsg = null; clearPendingFile(); state.syncedProfilesTo.clear();
  state.messagesByThread.clear(); invalidateThreadSort(); state.knownThreads.clear();
  hydrateGuestCache();
  state.activeThreadKey = null;
  if (location.hash.startsWith("#admin")) history.replaceState(null, "", location.pathname);
  setupSubscriptions(); renderAll(); toast("Admin locked");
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
    : `<div style="text-align:center;color:var(--text-muted);padding:24px 8px">No media in this chat yet. Paste (Ctrl+V) or drop images, GIFs, or videos!</div>`;
  openModal("Shared Media", html, (body) => {
    body.querySelectorAll("[data-lightbox-src]").forEach((el) => el.addEventListener("click", () => openLightbox(el.dataset.lightboxSrc, el.dataset.lightboxType)));
  });
}

function openRenameModal(key) {
  const html = `
    <div><label class="field-label">Conversation Title</label><input id="ren-input" class="text-input" type="text" maxlength="60" value="${escapeHtml(getThreadTitle(key))}" /></div>
    <div class="modal-actions"><button id="ren-cancel" class="btn btn-secondary" type="button">Cancel</button><button id="ren-save" class="btn btn-primary" type="button">Save</button></div>`;
  openModal("Rename Conversation", html, (body) => {
    const inp = body.querySelector("#ren-input");
    const save = () => { const v = inp.value.trim(); if (!v) return; state.threadMeta.titles[key] = v; saveThreadMeta(state.threadMeta); syncAccountVault(); renderSidebar(true); renderTopbar(); closeModal(); };
    body.querySelector("#ren-save").addEventListener("click", save);
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") save(); });
    body.querySelector("#ren-cancel").addEventListener("click", closeModal);
    setTimeout(() => { inp.focus(); inp.select(); }, 20);
  });
}

function confirmWipeGuest() {
  if (state.mode === "admin") { lockAdminMode(); return; }
  const html = `
    <div style="font-size:13.5px;color:var(--text-secondary);line-height:1.55">Clears your local keys, username, bio, avatar, and cache from this browser immediately and starts a fresh blank anonymous identity.</div>
    <div class="modal-actions"><button id="wipe-cancel" class="btn btn-secondary" type="button">Cancel</button><button id="wipe-go" class="btn btn-danger" type="button">Wipe Browser Session</button></div>`;
  openModal("Wipe Cafe Session", html, (body) => {
    body.querySelector("#wipe-cancel").addEventListener("click", closeModal);
    body.querySelector("#wipe-go").addEventListener("click", () => {
      wipeGuestSession();
      state.guest = loadGuestSession();
      state.messagesByThread.clear(); invalidateThreadSort(); state.knownThreads.clear(); state.reactions.clear(); state.syncedProfilesTo.clear();
      const t = state.guest.threads[0];
      ensureKnownThread(APP_CONFIG.adminPubkey, t.id, t.title, t.createdAt);
      state.activeThreadKey = null;
      setupSubscriptions(); renderAll(); closeModal(); toast("Session wiped cleanly");
    });
  });
}

function openForwardModal(msg) {
  const targets = [];
  const seenKeys = new Set();
  for (const key of getVisibleThreadKeys()) {
    if (key === msg.threadKey) continue;
    seenKeys.add(key);
    const { peerPk, isGroup } = parseThreadKey(key);
    const grp = isGroup ? getGroupByThreadKey(key) : null;
    targets.push({
      key, peerPk, isGroup,
      title: isGroup ? getThreadTitle(key) : (state.mode === "admin" ? peerDisplayName(peerPk) : getThreadTitle(key)),
      sub: isGroup ? `Group · ${grp?.members?.length || 1} members` : (isPeerOnline(peerPk) ? "Online" : "Conversation")
    });
  }
  const now = Date.now();
  for (const u of state.onlineLobby.values()) {
    if (now - u.lastSeen >= 55000 || u.pk === activeIdentity().pk) continue;
    const key = makeThreadKey(u.pk, u.pk === APP_CONFIG.adminPubkey ? "main" : "dm");
    if (key === msg.threadKey || seenKeys.has(key)) continue;
    seenKeys.add(key);
    targets.push({ key, peerPk: u.pk, isGroup: false, title: u.name, sub: "Online now" });
  }
  const snippet = describeMessagePreview(msg).slice(0, 90);
  const html = `
    <div class="info-card" style="font-size:12.5px;color:var(--text-secondary)">${escapeHtml(snippet)}</div>
    ${targets.length
      ? `<div class="fwd-list">${targets.map((t) => {
          const av = t.isGroup
            ? { kind: "monogram", value: (t.title[0] || "G").toUpperCase(), color: colorFromString(t.key) }
            : getAvatarForPubkey(t.peerPk);
          return `
          <button class="fwd-row" data-fwd-key="${escapeHtml(t.key)}" type="button">
            ${renderAvatarHtml(av, "sm")}
            <div style="min-width:0;flex:1">
              <div style="font-size:13.5px;font-weight:550;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(t.title)}</div>
              <div style="font-size:11.5px;color:var(--text-muted)">${escapeHtml(t.sub)}</div>
            </div>
            ${ICONS.forward(15)}
          </button>`;
        }).join("")}</div>`
      : `<div style="text-align:center;color:var(--text-muted);padding:18px 8px">No other conversations or online users yet.</div>`}`;
  openModal("Forward Message", html, (body) => {
    body.querySelectorAll("[data-fwd-key]").forEach((btn) => btn.addEventListener("click", () => {
      closeModal();
      forwardMessageToThread(btn.dataset.fwdKey, msg);
    }));
  });
}

function openGamesModal() {
  const html = `
    <div style="font-size:12.5px;color:var(--text-secondary)">Launch real online multiplayer games — creates instant room links or drops an invite card right into chat.</div>
    <div class="game-picker-list">
      ${REAL_GAMES.map((g) => `
        <button class="game-pick-row" type="button" data-pick-game="${escapeHtml(g.id)}">
          <div style="min-width:0;flex:1">
            <div style="font-size:13.5px;font-weight:600;color:var(--text-primary)">${escapeHtml(g.name)}</div>
            <div style="font-size:11.5px;color:var(--text-secondary);margin-top:2px">${escapeHtml(g.sub)}</div>
          </div>
          <span class="gi-badge">${escapeHtml(g.tag)}</span>
        </button>`).join("")}
    </div>
    <div style="border-top:1px solid var(--border-subtle);padding-top:12px;display:flex;flex-direction:column;gap:8px">
      <label class="field-label" style="margin:0">Or Send a Custom Room Invite (Roblox, Minecraft, Skribbl, Gartic…)</label>
      <input id="cg-name" class="text-input" type="text" maxlength="48" placeholder="Game title (e.g. Roblox Obby)" />
      <div class="input-row">
        <input id="cg-url" class="text-input" type="url" placeholder="https://..." />
        <button id="cg-send" class="btn btn-primary sm" type="button">Send Invite</button>
      </div>
    </div>`;
  openModal("Play Multiplayer Games", html, (body) => {
    body.querySelectorAll("[data-pick-game]").forEach((btn) => btn.addEventListener("click", async () => {
      const g = REAL_GAMES.find((x) => x.id === btn.dataset.pickGame);
      if (!g) return;
      if (g.instantApi && g.id === "lichess") {
        btn.disabled = true;
        toast("Creating live Lichess 1v1 match…", 1800);
        try {
          const match = await createLichessMatch(300, 3);
          closeModal();
          setChatView("chat");
          sendMessage("", null, { game: match });
        } catch {
          btn.disabled = false;
          toast("Could not reach Lichess right now");
        }
        return;
      }
      closeModal();
      setChatView("chat");
      sendMessage("", null, { game: { kind: "link", name: g.name, tag: g.tag, url: g.url, note: g.sub } });
    }));

    body.querySelector("#cg-send").addEventListener("click", () => {
      const name = body.querySelector("#cg-name").value.trim() || "Game Room Invite";
      const url = body.querySelector("#cg-url").value.trim();
      if (!isSafeGameUrl(url)) { toast("Paste a valid https:// game link"); return; }
      closeModal();
      setChatView("chat");
      sendMessage("", null, { game: { kind: "link", name, tag: "INVITE", url, note: "Join this multiplayer room together" } });
    });
  });
}

function openQrConnectModal() {
  const id = activeIdentity();
  const baseUrl = APP_CONFIG.siteUrl.replace(/\/$/, "");
  const inviteUrl = `${baseUrl}/#u/${id.pk}`;
  const qrSvg = renderQrSvg(inviteUrl, 188);
  const canScan = typeof window.BarcodeDetector === "function" && !!navigator.mediaDevices?.getUserMedia;

  const html = `
    <div style="font-size:12.5px;color:var(--text-secondary)">Connect without sharing any phone number. Anyone who scans your QR or opens your link starts an instant E2EE chat with you.</div>
    <div class="qr-stage">
      <div class="qr-box">${qrSvg}</div>
      <div style="font-weight:600;font-size:14.5px">${escapeHtml(id.name)}</div>
      <div style="font-family:var(--font-mono);font-size:11px;color:var(--text-muted);word-break:break-all;text-align:center">${escapeHtml(id.pk.slice(0, 22))}…</div>
      <div class="input-row" style="width:100%">
        <button id="qr-copy-link" class="btn btn-primary" style="flex:1" type="button">${ICONS.link(14)}<span>Copy Invite Link</span></button>
        <button id="qr-copy-id" class="btn btn-secondary" type="button">${ICONS.copy(14)}<span>Copy ID</span></button>
      </div>
    </div>
    <div>
      <label class="field-label">Connect by User ID, @Name, or Invite Link</label>
      <div class="input-row">
        <input id="qr-add-input" class="text-input" type="text" autocomplete="off" placeholder="Paste #u/… link, 64-char ID, or online name" />
        <button id="qr-add-go" class="btn btn-primary" type="button">Connect</button>
      </div>
    </div>
    ${canScan ? `<button id="qr-scan-btn" class="btn btn-secondary" type="button">${ICONS.scan(14)}<span>Scan Friend's QR Camera</span></button><video id="qr-scan-vid" playsinline muted style="width:100%;border-radius:10px;background:#000" hidden></video>` : ""}`;

  let scanStream = null;
  const stopScan = () => { if (scanStream) { scanStream.getTracks().forEach((t) => t.stop()); scanStream = null; } };

  openModal("My QR & User ID Connect", html, (body) => {
    const connectFromInput = (rawVal) => {
      const v = String(rawVal || "").trim();
      if (!v) return;
      let pk = null;
      const hashMatch = v.match(/#u\/([0-9a-f]{64})/i);
      if (hashMatch) pk = hashMatch[1].toLowerCase();
      else if (/^[0-9a-f]{64}$/i.test(v)) pk = v.toLowerCase();
      else {
        const clean = v.replace(/^@/, "").toLowerCase();
        for (const u of state.onlineLobby.values()) {
          if (u.name.toLowerCase() === clean) { pk = u.pk; break; }
        }
      }
      if (!pk) { toast("Paste a valid invite link, 64-char ID, or exact online username"); return; }
      if (pk === id.pk) { stopScan(); closeModal(); openKeepMemo(); return; }
      stopScan();
      if (!isFriend(pk)) toggleFriend(pk);
      closeModal();
      openDmWithPeer(pk);
      toast("Connected via E2EE ID!");
    };

    body.querySelector("#qr-copy-link").addEventListener("click", () => copyText(inviteUrl, "Invite link copied"));
    body.querySelector("#qr-copy-id").addEventListener("click", () => copyText(id.pk, "User ID copied"));
    body.querySelector("#qr-add-go").addEventListener("click", () => connectFromInput(body.querySelector("#qr-add-input").value));
    body.querySelector("#qr-add-input").addEventListener("keydown", (e) => { if (e.key === "Enter") connectFromInput(e.target.value); });

    const scanBtn = body.querySelector("#qr-scan-btn");
    if (scanBtn) {
      scanBtn.addEventListener("click", async () => {
        const vid = body.querySelector("#qr-scan-vid");
        try {
          scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
          vid.srcObject = scanStream;
          vid.hidden = false;
          await vid.play();
          const detector = new window.BarcodeDetector({ formats: ["qr_code"] });
          const tick = async () => {
            if (!scanStream || $("modal-overlay").hidden) { stopScan(); return; }
            try {
              const codes = await detector.detect(vid);
              if (codes.length && codes[0].rawValue) { connectFromInput(codes[0].rawValue); return; }
            } catch {}
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        } catch { toast("Camera unavailable"); }
      });
    }
    $("modal-close").addEventListener("click", stopScan, { once: true });
  });
}

function openShortcutsModal() {
  const html = `
    <div class="kbd-section">Messaging &amp; Rapid Deletion</div>
    <div class="kbd-list">
      <div class="kbd-row"><span>Edit last message (press again for earlier)</span><kbd class="kbd-chip">↑</kbd></div>
      <div class="kbd-row"><span>Rapid-unsend your last sent message (or bulk selection)</span><kbd class="kbd-chip">Shift + Backspace</kbd></div>
      <div class="kbd-row"><span>Drag-select multiple messages to bulk delete</span><kbd class="kbd-chip">Shift + Drag</kbd></div>
      <div class="kbd-row"><span>Instant unsend single message (with Undo)</span><kbd class="kbd-chip">Shift + Click</kbd></div>
      <div class="kbd-row"><span>Send Silent Message (no sound/alert)</span><kbd class="kbd-chip">Hold Send / Ctrl+⇧+Enter</kbd></div>
      <div class="kbd-row"><span>Reply to message / Mark unread from here</span><kbd class="kbd-chip">2×Click · Alt+Click</kbd></div>
      <div class="kbd-row"><span>Bold / Italic / Strike / Inline Code</span><kbd class="kbd-chip">Ctrl+B / I / ⇧X / E</kbd></div>
      <div class="kbd-row"><span>Message focus loop (E · R · Del · + · P · F)</span><kbd class="kbd-chip">Alt + ↑ / ↓</kbd></div>
    </div>
    <div class="kbd-section">LINE-Style Tools &amp; Navigation</div>
    <div class="kbd-list">
      <div class="kbd-row"><span>Open Keep Memo (personal E2EE cloud locker)</span><kbd class="kbd-chip">Ctrl + 0</kbd></div>
      <div class="kbd-row"><span>Toggle Minimalist Mode (clean distraction-free UI)</span><kbd class="kbd-chip">Ctrl + Shift + L</kbd></div>
      <div class="kbd-row"><span>Multiplayer Live Code Workspace (PC &amp; Mobile)</span><kbd class="kbd-chip">Code Tab</kbd></div>
      <div class="kbd-row"><span>Play real multiplayer games (Lichess, Gartic, Roblox…)</span><kbd class="kbd-chip">/games</kbd></div>
      <div class="kbd-row"><span>Command Hub (search, themes, QR, people)</span><kbd class="kbd-chip">Ctrl + K</kbd></div>
      <div class="kbd-row"><span>Cafe Privacy Blur (hover to reveal)</span><kbd class="kbd-chip">Ctrl + Shift + P</kbd></div>
      <div class="kbd-row"><span>Jump next / previous unread chat</span><kbd class="kbd-chip">Alt + Shift + ↑ / ↓</kbd></div>
      <div class="kbd-row"><span>Find in chat / Switch chats 1–9</span><kbd class="kbd-chip">Ctrl+F · Ctrl+1–9</kbd></div>
    </div>
    <div class="kbd-section">Mobile Touch Gestures</div>
    <div class="kbd-list">
      <div class="kbd-row"><span>Reply to message</span><kbd class="kbd-chip">Swipe Right / 2× Tap</kbd></div>
      <div class="kbd-row"><span>Reactions, Edit, Forward, Keep, Delete/Unsend</span><kbd class="kbd-chip">Long-Press Bubble</kbd></div>
      <div class="kbd-row"><span>Send Silent Message</span><kbd class="kbd-chip">Long-Press Send</kbd></div>
      <div class="kbd-row"><span>Open / close chats drawer</span><kbd class="kbd-chip">Swipe From Left Edge</kbd></div>
    </div>`;
  openModal("Keyboard & Mobile Controls", html);
}

// ===================== Mobile Long-Press Action Sheet & Keyboard Focus Loop =====================

function openMobileMessageSheet(m) {
  if (!m || m.unsent) return;
  const isOut = m.fromPk === activeIdentity().pk;
  const allowUnsend = canUnsendMessage(m);
  state.mobileSheetOpen = true;
  const body = $("mobile-sheet-body");
  body.innerHTML = `
    <div class="msheet-react-bar">${QUICK_REACTIONS.map((em) => `<button type="button" data-ms-react="${em}">${em}</button>`).join("")}</div>
    <div class="msheet-actions">
      <button class="msheet-item" data-ms="reply" type="button">${ICONS.reply(17)}<span>Reply</span></button>
      ${isOut && m.text ? `<button class="msheet-item" data-ms="edit" type="button">${ICONS.edit(17)}<span>Edit Message</span></button>` : ""}
      ${m.text ? `<button class="msheet-item" data-ms="copy" type="button">${ICONS.copy(17)}<span>Copy Text</span></button>` : ""}
      <button class="msheet-item" data-ms="forward" type="button">${ICONS.forward(17)}<span>Forward</span></button>
      <button class="msheet-item" data-ms="keep" type="button">${ICONS.keep(17)}<span>Save to Keep Memo</span></button>
      <button class="msheet-item" data-ms="pin" type="button">${ICONS.pin(17)}<span>Pin in Chat</span></button>
      <button class="msheet-item" data-ms="unread" type="button">${ICONS.mailUnread(17)}<span>Mark Unread Here</span></button>
      <button class="msheet-item" data-ms="delme" type="button">${ICONS.eyeOff(17)}<span>Delete for Me</span></button>
      ${allowUnsend ? `<button class="msheet-item danger" data-ms="unsend" type="button">${ICONS.trash(17)}<span>Unsend for Everyone (24h)</span></button>` : ""}
    </div>`;
  $("mobile-sheet-overlay").hidden = false;

  body.querySelectorAll("[data-ms-react]").forEach((b) => b.addEventListener("click", () => { closeMobileSheet(); sendReaction(m.id, b.dataset.msReact); }));
  body.querySelector('[data-ms="reply"]').addEventListener("click", () => { closeMobileSheet(); triggerReplyToMessage(m); });
  body.querySelector('[data-ms="edit"]')?.addEventListener("click", () => { closeMobileSheet(); startEditMessage(m); });
  body.querySelector('[data-ms="copy"]')?.addEventListener("click", () => { closeMobileSheet(); copyText(m.text, "Message copied"); });
  body.querySelector('[data-ms="forward"]').addEventListener("click", () => { closeMobileSheet(); openForwardModal(m); });
  body.querySelector('[data-ms="keep"]').addEventListener("click", () => { closeMobileSheet(); saveToKeepMemo(m); });
  body.querySelector('[data-ms="pin"]').addEventListener("click", () => { closeMobileSheet(); pinMessageInThread(state.activeThreadKey, m); });
  body.querySelector('[data-ms="unread"]').addEventListener("click", () => { closeMobileSheet(); markUnreadFromMessage(state.activeThreadKey, m); });
  body.querySelector('[data-ms="delme"]').addEventListener("click", () => { closeMobileSheet(); deleteMessageForMe(m.id); });
  body.querySelector('[data-ms="unsend"]')?.addEventListener("click", () => { closeMobileSheet(); unsendMessage(m.id, { offerUndo: true }); });
}

function closeMobileSheet() {
  state.mobileSheetOpen = false;
  $("mobile-sheet-overlay").hidden = true;
}

function clearKbFocus() {
  if (!state.kbFocusedMsgId) return;
  dom.nodes.get(state.kbFocusedMsgId)?.classList.remove("kb-focused");
  state.kbFocusedMsgId = null;
}

function focusKbMessage(dir) {
  if (!state.activeThreadKey) return;
  const msgs = getThreadMessages(state.activeThreadKey);
  if (!msgs.length) return;
  let idx = state.kbFocusedMsgId ? msgs.findIndex((m) => m.id === state.kbFocusedMsgId) : -1;
  if (idx < 0) idx = dir < 0 ? msgs.length - 1 : 0;
  else idx = Math.max(0, Math.min(msgs.length - 1, idx + dir));
  clearKbFocus();
  const target = msgs[idx];
  state.kbFocusedMsgId = target.id;
  const el = dom.nodes.get(target.id);
  if (el) {
    el.classList.add("kb-focused");
    el.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  if (document.activeElement === $("composer-input")) $("composer-input").blur();
}

function wrapComposerSelection(before, after = before) {
  const ta = $("composer-input");
  const s = ta.selectionStart ?? ta.value.length;
  const e = ta.selectionEnd ?? ta.value.length;
  const selected = ta.value.slice(s, e);
  ta.value = ta.value.slice(0, s) + before + selected + after + ta.value.slice(e);
  ta.focus();
  if (selected) {
    ta.selectionStart = s + before.length;
    ta.selectionEnd = s + before.length + selected.length;
  } else {
    ta.selectionStart = ta.selectionEnd = s + before.length;
  }
  autoResizeComposer();
  updateSendButton();
}

function jumpUnreadThread(dir) {
  const unreadKeys = getVisibleThreadKeys()
    .filter((k) => countThreadUnread(k) > 0)
    .sort((a, b) => {
      const am = getThreadMessages(a), bm = getThreadMessages(b);
      return (bm[bm.length - 1]?.ts || 0) - (am[am.length - 1]?.ts || 0);
    });
  if (!unreadKeys.length) { toast("All caught up — no unread chats"); return; }
  const curIdx = unreadKeys.indexOf(state.activeThreadKey);
  const nextIdx = curIdx < 0 ? 0 : (curIdx + dir + unreadKeys.length) % unreadKeys.length;
  selectThread(unreadKeys[nextIdx]);
}

function jumpToOldestUnread() {
  const divider = $("message-stream").querySelector(".unread-divider");
  if (divider) {
    divider.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  if (state.unreadDividerBeforeId) {
    jumpToMessage(state.unreadDividerBeforeId);
    return;
  }
  toast("No unread messages in this chat");
}

// ===================== Custom Right-Click & Three-Dots Message Menu =====================

function showContextMenu(x, y, html, onBind) {
  const pop = $("popover-menu");
  pop.innerHTML = html;
  pop.style.visibility = "hidden";
  pop.hidden = false;
  const pw = pop.offsetWidth || 208;
  const ph = pop.offsetHeight || 180;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const pad = 10;

  const openLeft = x + pw + pad > vw && x - pw >= pad;
  const openUp = y + ph + pad > vh && y - ph >= pad;

  const left = openLeft
    ? Math.max(pad, x - pw)
    : Math.min(vw - pw - pad, Math.max(pad, x));
  const top = openUp
    ? Math.max(pad, y - ph)
    : Math.min(vh - ph - pad, Math.max(pad, y));

  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
  pop.style.transformOrigin = `${openUp ? "bottom" : "top"} ${openLeft ? "right" : "left"}`;
  pop.style.visibility = "";
  if (onBind) onBind(pop);
}
function hidePopover() { $("popover-menu").hidden = true; }

function triggerReplyToMessage(m) {
  if (!m) return;
  const myPk = activeIdentity().pk;
  state.editingMsg = null;
  state.replyTarget = {
    id: m.id,
    author: m.fromPk === myPk ? activeIdentity().name : (state.profiles.get(m.fromPk)?.name || m.senderName || peerDisplayName(m.fromPk)),
    snippet: describeMessagePreview(m).slice(0, 120)
  };
  renderStaging();
  const el = dom.nodes.get(m.id);
  if (el) {
    el.classList.remove("pulse-highlight");
    void el.offsetWidth;
    el.classList.add("pulse-highlight");
    setTimeout(() => el.classList.remove("pulse-highlight"), 950);
  }
  $("composer-input").focus();
}

function openMessageMenu(x, y, m) {
  if (!m || m.unsent) return;
  const isOut = m.fromPk === activeIdentity().pk;
  const allowUnsend = canUnsendMessage(m);
  const html = `
    <div class="pop-emoji-bar">${QUICK_REACTIONS.map((em) => `<button type="button" data-pick-em="${em}">${em}</button>`).join("")}</div>
    <div class="pop-sep"></div>
    <button class="pop-item" data-c="reply" type="button">${ICONS.reply(14)}<span>Reply</span><span class="pop-kbd">2×Click</span></button>
    ${isOut && m.text ? `<button class="pop-item" data-c="edit" type="button">${ICONS.edit(14)}<span>Edit Message</span><span class="pop-kbd">↑</span></button>` : ""}
    <button class="pop-item" data-c="forward" type="button">${ICONS.forward(14)}<span>Forward</span></button>
    <button class="pop-item" data-c="keep" type="button">${ICONS.keep(14)}<span>Save to Keep</span></button>
    <button class="pop-item" data-c="pin" type="button">${ICONS.pin(14)}<span>Pin in Chat</span></button>
    <button class="pop-item" data-c="unread" type="button">${ICONS.mailUnread(14)}<span>Mark Unread</span><span class="pop-kbd">Alt+Click</span></button>
    ${m.text ? `<button class="pop-item" data-c="copy" type="button">${ICONS.copy(14)}<span>Copy Text</span></button>` : ""}
    <div class="pop-sep"></div>
    <button class="pop-item" data-c="delme" type="button">${ICONS.eyeOff(14)}<span>Delete for Me</span></button>
    ${allowUnsend ? `<button class="pop-item danger" data-c="unsend" type="button">${ICONS.trash(14)}<span>Unsend (24h)</span><span class="pop-kbd">Shift+Click</span></button>` : ""}`;
  showContextMenu(x, y, html, (pop) => {
    pop.querySelectorAll("[data-pick-em]").forEach((b) => b.addEventListener("click", () => { hidePopover(); sendReaction(m.id, b.dataset.pickEm); }));
    pop.querySelector('[data-c="reply"]').addEventListener("click", () => { hidePopover(); triggerReplyToMessage(m); });
    pop.querySelector('[data-c="edit"]')?.addEventListener("click", () => { hidePopover(); startEditMessage(m); });
    pop.querySelector('[data-c="forward"]').addEventListener("click", () => { hidePopover(); openForwardModal(m); });
    pop.querySelector('[data-c="keep"]').addEventListener("click", () => { hidePopover(); saveToKeepMemo(m); });
    pop.querySelector('[data-c="pin"]').addEventListener("click", () => { hidePopover(); pinMessageInThread(state.activeThreadKey, m); });
    pop.querySelector('[data-c="unread"]').addEventListener("click", () => { hidePopover(); markUnreadFromMessage(state.activeThreadKey, m); });
    pop.querySelector('[data-c="copy"]')?.addEventListener("click", () => { hidePopover(); copyText(m.text, "Message copied"); });
    pop.querySelector('[data-c="delme"]').addEventListener("click", () => { hidePopover(); deleteMessageForMe(m.id); });
    pop.querySelector('[data-c="unsend"]')?.addEventListener("click", () => { hidePopover(); unsendMessage(m.id, { offerUndo: true }); });
  });
}

function handleCustomContextMenu(e) {
  e.preventDefault();
  if (state.mobileSheetOpen) return;
  const x = e.clientX, y = e.clientY;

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
      pop.querySelector('[data-c="cut"]')?.addEventListener("click", () => { hidePopover(); copyText(sel, "Cut"); const s = editable.selectionStart, end = editable.selectionEnd; editable.value = editable.value.slice(0, s) + editable.value.slice(end); editable.dispatchEvent(new Event("input")); });
      pop.querySelector('[data-c="copy"]')?.addEventListener("click", () => { hidePopover(); copyText(sel, "Copied"); });
      pop.querySelector('[data-c="paste"]')?.addEventListener("click", async () => {
        hidePopover();
        try { const txt = await navigator.clipboard.readText(); const s = editable.selectionStart ?? editable.value.length, end = editable.selectionEnd ?? editable.value.length; editable.value = editable.value.slice(0, s) + txt + editable.value.slice(end); editable.dispatchEvent(new Event("input")); editable.focus(); }
        catch { toast("Use Ctrl+V to paste"); }
      });
      pop.querySelector('[data-c="selall"]')?.addEventListener("click", () => { hidePopover(); editable.focus(); editable.select(); });
    });
    return;
  }

  const mediaEl = e.target.closest(".msg-image, .msg-video");
  if (mediaEl) {
    const src = mediaEl.src || mediaEl.dataset.lightboxSrc;
    const isVid = mediaEl.tagName === "VIDEO";
    showContextMenu(x, y, `
      <button class="pop-item" data-c="zoom" type="button">${ICONS.maximize(14)}<span>Open Fullscreen</span></button>
      <a class="pop-item" href="${escapeHtml(src)}" download="msg-media" style="text-decoration:none">${ICONS.download(14)}<span>Save Media</span></a>`,
      (pop) => pop.querySelector('[data-c="zoom"]').addEventListener("click", () => { hidePopover(); openLightbox(src, isVid ? "video" : "image"); })
    );
    return;
  }

  const msgEl = e.target.closest("[data-msg-id]");
  if (msgEl && state.activeThreadKey) {
    const m = state.messagesByThread.get(state.activeThreadKey)?.get(msgEl.dataset.msgId);
    if (m) { openMessageMenu(x, y, m); return; }
  }

  const threadEl = e.target.closest("[data-thread-key]");
  if (threadEl) {
    const key = threadEl.dataset.threadKey;
    const { peerPk, isGroup } = parseThreadKey(key);
    const grp = isGroup ? getGroupByThreadKey(key) : null;
    const isPinned = !!state.threadMeta.pinned[key], isMuted = !!state.threadMeta.muted[key];
    const hasUnread = countThreadUnread(key) > 0;
    showContextMenu(x, y, `
      ${isGroup
        ? `<button class="pop-item" data-c="ginvite" type="button">${ICONS.link(14)}<span>Copy Group Invite</span></button>
           <button class="pop-item" data-c="gadd" type="button">${ICONS.userPlus(14)}<span>Add Member</span></button>`
        : `<button class="pop-item" data-c="vcall" type="button">${ICONS.phone(14)}<span>Voice Call</span></button>
           <button class="pop-item" data-c="vidcall" type="button">${ICONS.video(14)}<span>Video Call</span></button>`}
      <div class="pop-sep"></div>
      <button class="pop-item" data-c="unread" type="button">${ICONS.mailUnread(14)}<span>${hasUnread ? "Mark as Read" : "Mark as Unread"}</span></button>
      <button class="pop-item" data-c="pin" type="button">${ICONS.pin(14)}<span>${isPinned ? "Unpin Chat" : "Pin Chat"}</span></button>
      <button class="pop-item" data-c="rename" type="button">${ICONS.edit(14)}<span>Rename</span></button>
      <button class="pop-item" data-c="mute" type="button">${ICONS.bellOff(14)}<span>${isMuted ? "Unmute" : "Mute Alerts"}</span></button>
      <button class="pop-item" data-c="copy" type="button">${ICONS.copy(14)}<span>Copy Transcript</span></button>
      <div class="pop-sep"></div>
      <button class="pop-item danger" data-c="hide" type="button">${ICONS.trash(14)}<span>Hide Chat</span></button>`,
      (pop) => {
        pop.querySelector('[data-c="ginvite"]')?.addEventListener("click", () => { hidePopover(); if (grp) copyText(`${APP_CONFIG.siteUrl.replace(/\/$/, "")}/#g/${encodeGroupInvite(grp)}`, "Group invite link copied"); });
        pop.querySelector('[data-c="gadd"]')?.addEventListener("click", () => { hidePopover(); if (grp) openAddGroupMemberModal(grp); });
        pop.querySelector('[data-c="vcall"]')?.addEventListener("click", () => { hidePopover(); primeCallAudioElement(); startCallWith(peerPk, false); });
        pop.querySelector('[data-c="vidcall"]')?.addEventListener("click", () => { hidePopover(); primeCallAudioElement(); startCallWith(peerPk, true); });
        pop.querySelector('[data-c="unread"]').addEventListener("click", () => { hidePopover(); toggleThreadUnread(key); });
        pop.querySelector('[data-c="pin"]').addEventListener("click", () => { hidePopover(); togglePinThread(key); });
        pop.querySelector('[data-c="rename"]').addEventListener("click", () => { hidePopover(); openRenameModal(key); });
        pop.querySelector('[data-c="mute"]').addEventListener("click", () => { hidePopover(); if (state.threadMeta.muted[key]) delete state.threadMeta.muted[key]; else state.threadMeta.muted[key] = true; saveThreadMeta(state.threadMeta); toast(state.threadMeta.muted[key] ? "Muted" : "Unmuted"); });
        pop.querySelector('[data-c="copy"]').addEventListener("click", () => { hidePopover(); exportThreadText(key); });
        pop.querySelector('[data-c="hide"]').addEventListener("click", () => { hidePopover(); hideThread(key); });
      });
    return;
  }

  const userEl = e.target.closest("[data-user-pk]");
  if (userEl) {
    const pk = userEl.dataset.userPk;
    showContextMenu(x, y, `
      <button class="pop-item" data-c="dm" type="button">${ICONS.chat(14)}<span>Send Message</span></button>
      <button class="pop-item" data-c="vcall" type="button">${ICONS.phone(14)}<span>Voice Call</span></button>
      <button class="pop-item" data-c="vidcall" type="button">${ICONS.video(14)}<span>Video Call</span></button>
      <div class="pop-sep"></div>
      <button class="pop-item" data-c="friend" type="button">${isFriend(pk) ? ICONS.userCheck(14) : ICONS.userPlus(14)}<span>${isFriend(pk) ? "Remove Friend" : "Add Friend"}</span></button>
      <button class="pop-item" data-c="prof" type="button">${ICONS.user(14)}<span>View Profile</span></button>`,
      (pop) => {
        pop.querySelector('[data-c="dm"]').addEventListener("click", () => { hidePopover(); openDmWithPeer(pk); });
        pop.querySelector('[data-c="vcall"]').addEventListener("click", () => { hidePopover(); primeCallAudioElement(); startCallWith(pk, false); });
        pop.querySelector('[data-c="vidcall"]').addEventListener("click", () => { hidePopover(); primeCallAudioElement(); startCallWith(pk, true); });
        pop.querySelector('[data-c="friend"]').addEventListener("click", () => { hidePopover(); toggleFriend(pk); });
        pop.querySelector('[data-c="prof"]').addEventListener("click", () => { hidePopover(); openUserProfileModal(pk); });
      });
    return;
  }

  const selText = window.getSelection?.()?.toString?.() || "";
  showContextMenu(x, y, `
    ${selText ? `<button class="pop-item" data-c="copysel" type="button">${ICONS.copy(14)}<span>Copy Selection</span></button><div class="pop-sep"></div>` : ""}
    <button class="pop-item" data-c="hub" type="button">${ICONS.search(14)}<span>Command Hub</span><span class="pop-kbd">Ctrl+K</span></button>
    <button class="pop-item" data-c="new" type="button">${ICONS.plus(14)}<span>New Chat</span><span class="pop-kbd">Ctrl+N</span></button>
    <button class="pop-item" data-c="themes" type="button">${ICONS.palette(14)}<span>Switch Theme</span><span class="pop-kbd">Ctrl+T</span></button>
    <button class="pop-item" data-c="find" type="button">${ICONS.search(14)}<span>Find in Chat</span><span class="pop-kbd">Ctrl+F</span></button>
    <button class="pop-item" data-c="keys" type="button">${ICONS.keyboard(14)}<span>Controls &amp; Shortcuts</span><span class="pop-kbd">Ctrl+/</span></button>
    <div class="pop-sep"></div>
    <button class="pop-item" data-c="relays" type="button">${ICONS.refresh(14)}<span>Reconnect Relays</span></button>`,
    (pop) => {
      pop.querySelector('[data-c="copysel"]')?.addEventListener("click", () => { hidePopover(); copyText(selText, "Copied"); });
      pop.querySelector('[data-c="hub"]').addEventListener("click", () => { hidePopover(); openHub("quick"); });
      pop.querySelector('[data-c="new"]').addEventListener("click", () => { hidePopover(); createNewAdminThread(); });
      pop.querySelector('[data-c="themes"]').addEventListener("click", () => { hidePopover(); openThemesModal(); });
      pop.querySelector('[data-c="find"]').addEventListener("click", () => { hidePopover(); openInchatSearch(); });
      pop.querySelector('[data-c="keys"]').addEventListener("click", () => { hidePopover(); openShortcutsModal(); });
      pop.querySelector('[data-c="relays"]').addEventListener("click", () => { hidePopover(); pool.reconnectNow(); toast("Reconnecting relays…"); });
    });
}

// ===================== Navigation, Scroll, Search & Media Helpers =====================

async function startCallWith(peerPk, video) {
  if (!peerPk) return;
  try { await callMgr.startCall(peerPk, peerDisplayName(peerPk), video); }
  catch (err) { toast(err.message || "Could not start call"); }
}

let scrollAnimId = null;

function cancelSmoothScroll() {
  if (scrollAnimId !== null) {
    cancelAnimationFrame(scrollAnimId);
    scrollAnimId = null;
  }
}

function smoothScrollToBottom(duration = 320) {
  const el = $("message-scroll");
  if (!el) return;
  cancelSmoothScroll();
  const startTop = el.scrollTop;
  const endTop = Math.max(0, el.scrollHeight - el.clientHeight);
  const dist = endTop - startTop;
  if (Math.abs(dist) < 2) {
    el.scrollTop = endTop;
    return;
  }
  const dur = Math.min(460, Math.max(duration, Math.min(420, Math.abs(dist) * 0.45)));
  const startTime = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - startTime) / dur);
    const ease = 1 - Math.pow(1 - t, 3.2);
    const liveEnd = Math.max(0, el.scrollHeight - el.clientHeight);
    el.scrollTop = startTop + (liveEnd - startTop) * ease;
    if (t < 1) {
      scrollAnimId = requestAnimationFrame(step);
    } else {
      el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
      scrollAnimId = null;
    }
  };
  scrollAnimId = requestAnimationFrame(step);
}

function isNearBottom() {
  const el = $("message-scroll");
  return el.scrollHeight - el.scrollTop - el.clientHeight < 120;
}
function scrollToBottom(instant = false) {
  const el = $("message-scroll");
  cancelSmoothScroll();
  if (instant) el.scrollTop = el.scrollHeight;
  else smoothScrollToBottom(320);
  state.unreadWhileScrolled = 0;
  updateScrollButton();
}
function updateScrollButton() {
  const btn = $("btn-scroll-bottom");
  const near = isNearBottom();
  const hasOverflow = $("message-scroll").scrollHeight > $("message-scroll").clientHeight + 80;
  btn.hidden = near || !hasOverflow;
  $("scroll-unread-badge").hidden = state.unreadWhileScrolled <= 0;
  $("scroll-unread-badge").textContent = String(state.unreadWhileScrolled);
}

function selectThread(key) {
  const prevKey = state.activeThreadKey;
  if (prevKey && prevKey !== key && !state.editingMsg) {
    const curVal = $("composer-input").value;
    if (curVal.trim()) state.drafts.set(prevKey, curVal);
    else state.drafts.delete(prevKey);
  }

  // Capture first unread incoming message BEFORE marking thread read
  const myPk = activeIdentity().pk;
  const prevLastRead = state.threadMeta.lastRead[key] || 0;
  const firstUnread = prevKey !== key
    ? getThreadMessages(key).find((m) => m.fromPk !== myPk && m.ts > prevLastRead)
    : null;
  state.unreadDividerBeforeId = firstUnread ? firstUnread.id : null;

  state.activeThreadKey = key;
  state.replyTarget = null;
  state.editingMsg = null;
  state.unreadWhileScrolled = 0;
  clearBulkSelection();
  syncSelectedChatVisibility();
  setChatView("chat");
  closeInchatSearch();

  // Restore saved draft for this thread
  const restored = state.drafts.get(key) || "";
  $("composer-input").value = restored;
  autoResizeComposer();
  updateSendButton();
  renderStaging();

  if (state.mode === "guest") {
    const { peerPk, threadId } = parseThreadKey(key);
    if (peerPk === APP_CONFIG.adminPubkey) { state.guest.activeThreadId = threadId; saveGuestSession(state.guest); }
  }
  closeMobileSidebar();
  markThreadRead(key, true);
  renderSidebar(true);
  renderTopbar();
  renderPinnedMsgBar();
  renderContextStrip();
  rebuildMessageStream(true);
  renderTyping();
  if (state.inspectorOpen) renderInspector();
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
  saveThreadMeta(state.threadMeta); syncAccountVault(); renderSidebar(true);
}

function hideThread(key) {
  state.threadMeta.hidden[key] = true; saveThreadMeta(state.threadMeta);
  if (state.activeThreadKey === key) state.activeThreadKey = null;
  renderAll(); toast("Conversation hidden");
}

function exportThreadText(key) {
  const msgs = getThreadMessages(key);
  if (!msgs.length) { toast("Nothing to copy yet"); return; }
  copyText(msgs.map((m) => `[${new Date(m.ts).toLocaleString()}] ${m.senderName}: ${describeMessagePreview(m)}`).join("\n"), "Transcript copied");
}

function openInchatSearch() {
  state.inchatOpen = true;
  $("inchat-search-bar").hidden = false;
  const inp = $("inchat-search-input");
  inp.removeAttribute("readonly");
  inp.focus();
  updateInchatMatches();
}
function closeInchatSearch() {
  state.inchatOpen = false;
  state.inchatMatches = [];
  $("inchat-search-bar").hidden = true;
  const inp = $("inchat-search-input");
  inp.value = "";
  inp.setAttribute("readonly", "");
  document.querySelectorAll(".msg-row.search-hit").forEach((el) => el.classList.remove("search-hit"));
}
function updateInchatMatches() {
  const q = $("inchat-search-input").value.trim().toLowerCase();
  const msgs = state.activeThreadKey ? getThreadMessages(state.activeThreadKey) : [];
  state.inchatMatches = q ? msgs.filter((m) => (m.text || "").toLowerCase().includes(q)).map((m) => m.id) : [];
  state.inchatIdx = Math.max(0, state.inchatMatches.length - 1);
  $("inchat-search-count").textContent = state.inchatMatches.length ? `${state.inchatIdx + 1}/${state.inchatMatches.length}` : "0";
  document.querySelectorAll(".msg-row.search-hit").forEach((el) => el.classList.remove("search-hit"));
  const hitId = state.inchatMatches[state.inchatIdx];
  if (hitId) {
    dom.nodes.get(hitId)?.classList.add("search-hit");
    jumpToMessage(hitId);
  }
}

function jumpToMessage(msgId) {
  if (!msgId) return;
  const el = dom.nodes.get(msgId) || document.querySelector(`[data-msg-id="${CSS.escape(msgId)}"]`);
  if (el) {
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.remove("pulse-highlight");
    void el.offsetWidth;
    el.classList.add("pulse-highlight");
    setTimeout(() => el.classList.remove("pulse-highlight"), 1200);
  }
}

function stageFile(file) {
  if (!file) return;
  if (file.size > APP_CONFIG.maxMediaBytes) { toast(`Max file size is ${Math.round(APP_CONFIG.maxMediaBytes / 1048576)} MB`); return; }
  clearPendingFile();
  const kind = classifyFile(file);
  const previewUrl = (kind === "image" || kind === "gif" || kind === "video") ? URL.createObjectURL(file) : null;
  state.pendingFile = { file, previewUrl, kind, name: file.name || `${kind}.${(file.type.split("/")[1] || "bin")}`, size: file.size };
  renderStaging(); updateSendButton(); $("composer-input").focus();
}
function clearPendingFile() {
  if (state.pendingFile?.previewUrl) URL.revokeObjectURL(state.pendingFile.previewUrl);
  state.pendingFile = null;
}

function applyLightboxTransform() {
  const img = $("lb-active-img");
  const stage = $("lightbox-stage");
  const valEl = $("lb-zoom-val");
  const z = Math.max(1, Math.min(8, state.lightboxZoom || 1));
  state.lightboxZoom = z;
  if (z <= 1.001) {
    state.lightboxPanX = 0;
    state.lightboxPanY = 0;
  }
  if (img) {
    img.style.transform = `translate3d(${Math.round(state.lightboxPanX)}px, ${Math.round(state.lightboxPanY)}px, 0) scale(${z.toFixed(3)}) rotate(${state.lightboxRot}deg)`;
  }
  if (stage) stage.classList.toggle("zoomed", z > 1.01);
  if (valEl) valEl.textContent = `${Math.round(z * 100)}%`;
}

function resetLightboxZoom() {
  state.lightboxZoom = 1;
  state.lightboxPanX = 0;
  state.lightboxPanY = 0;
  state.lightboxRot = 0;
  applyLightboxTransform();
}

function openLightbox(src, type = "image") {
  state.lightboxSrc = src;
  state.lightboxWords = [];
  state.lightboxZoom = 1;
  state.lightboxPanX = 0;
  state.lightboxPanY = 0;
  state.lightboxRot = 0;
  const isImg = type !== "video";
  $("lb-image-tools").hidden = !isImg;
  $("lb-ocr-panel").hidden = true;
  $("lb-tr-wrap").hidden = true;
  $("btn-lb-translate").hidden = true;
  $("btn-lb-ocr").disabled = false;
  $("btn-lb-ocr").querySelector("span").textContent = "Scan Text";
  if (isImg) {
    $("btn-lb-download").href = src;
    const sel = $("lb-tr-lang");
    if (!sel.options.length) {
      sel.innerHTML = TRANSLATE_LANGS.map((l) => `<option value="${l.code}">${l.label}</option>`).join("");
    }
  }
  $("lightbox-stage").classList.remove("zoomed", "dragging");
  $("lightbox-stage").innerHTML = isImg
    ? `<img id="lb-active-img" src="${escapeHtml(src)}" alt="Preview" crossorigin="anonymous" /><div id="lb-ocr-overlay" class="lb-ocr-overlay"></div>`
    : `<video src="${escapeHtml(src)}" controls autoplay playsinline></video>`;
  $("lightbox").hidden = false;
  if (isImg) applyLightboxTransform();
}

async function runLightboxOcr() {
  if (!state.lightboxSrc) return;
  const btn = $("btn-lb-ocr");
  const panel = $("lb-ocr-panel");
  const statusEl = $("lb-ocr-status");
  const txtEl = $("lb-ocr-text");
  btn.disabled = true;
  panel.hidden = false;
  txtEl.value = "";
  statusEl.textContent = "Loading OCR engine…";
  try {
    const res = await recognizeImageText(state.lightboxSrc, (msg) => {
      statusEl.textContent = msg;
      btn.querySelector("span").textContent = msg.slice(0, 18);
    });
    state.lightboxWords = res.words || [];
    txtEl.value = res.text || "(No text detected in this image)";
    statusEl.textContent = res.text ? `Detected ${res.words.length} words` : "No text found";
    $("btn-lb-translate").hidden = !res.text;
    // Draw live word highlight boxes directly over the photo!
    const img = $("lb-active-img");
    const ov = $("lb-ocr-overlay");
    if (img && ov && img.naturalWidth > 0 && img.naturalHeight > 0) {
      const nw = img.naturalWidth, nh = img.naturalHeight;
      ov.innerHTML = state.lightboxWords.slice(0, 120).map((w) => {
        const l = (w.bbox.x0 / nw) * 100, t = (w.bbox.y0 / nh) * 100;
        const wd = ((w.bbox.x1 - w.bbox.x0) / nw) * 100, ht = ((w.bbox.y1 - w.bbox.y0) / nh) * 100;
        return `<span class="lb-ocr-word" style="left:${l.toFixed(2)}%;top:${t.toFixed(2)}%;width:${wd.toFixed(2)}%;height:${ht.toFixed(2)}%" title="${escapeHtml(w.text)}"></span>`;
      }).join("");
    }
  } catch (err) {
    console.error("OCR failed:", err);
    statusEl.textContent = "OCR failed — check connection";
    toast("Photo OCR failed");
  } finally {
    btn.disabled = false;
    btn.querySelector("span").textContent = "Scan Text";
  }
}

async function runLightboxTranslate() {
  const srcText = $("lb-ocr-text").value.trim();
  if (!srcText || srcText.startsWith("(No text")) return;
  const lang = $("lb-tr-lang").value || "en";
  const btn = $("btn-lb-translate");
  btn.disabled = true;
  btn.textContent = "Translating…";
  try {
    const tr = await translateText(srcText, lang);
    $("lb-tr-wrap").hidden = false;
    $("lb-tr-label").textContent = `Translated (${TRANSLATE_LANGS.find((l) => l.code === lang)?.label || lang})`;
    $("lb-tr-text").value = tr;
  } catch {
    toast("Translation failed");
  } finally {
    btn.disabled = false;
    btn.textContent = "Translate";
  }
}

function closeLightbox() { $("lightbox").hidden = true; $("lightbox-stage").innerHTML = ""; state.lightboxSrc = ""; }

function parseInitialHash() {
  const hash = location.hash || "";
  if (hash.startsWith("#admin")) {
    const parts = hash.replace(/^#admin\/?/, "").split("/").filter(Boolean);
    if (parts.length >= 1) state.pendingDeepLink = { peerPk: decodeURIComponent(parts[0]), threadId: parts[1] ? decodeURIComponent(parts[1]) : null };
    const remembered = loadRememberedAdmin();
    if (remembered && remembered.pk === APP_CONFIG.adminPubkey) { state.admin = remembered; state.mode = "admin"; }
    else setTimeout(() => openAdminModal(), 120);
  } else if (hash.startsWith("#g/")) {
    const grp = decodeGroupInvite(hash.slice(3));
    if (grp) {
      setTimeout(() => {
        const key = saveGroup(grp);
        selectThread(key);
        toast(`Joined E2EE group "${grp.name}"!`);
        history.replaceState(null, "", location.pathname);
      }, 160);
    }
  } else if (hash.startsWith("#u/")) {
    const pk = decodeURIComponent(hash.slice(3).split("/")[0] || "").trim().toLowerCase();
    if (/^[0-9a-f]{64}$/.test(pk)) {
      setTimeout(() => {
        if (pk === activeIdentity().pk) { openKeepMemo(); return; }
        if (!isFriend(pk)) toggleFriend(pk);
        openDmWithPeer(pk);
        toast("Connected via QR / User ID!");
        history.replaceState(null, "", location.pathname);
      }, 160);
    }
  }
}
function applyPendingDeepLink() {
  if (state.mode !== "admin" || !state.pendingDeepLink) return false;
  const { peerPk, threadId } = state.pendingDeepLink;
  if (peerPk && threadId) {
    const key = ensureKnownThread(peerPk, threadId, null, Date.now());
    state.activeThreadKey = key; state.pendingDeepLink = null; markThreadRead(key, true); return true;
  }
  if (peerPk) {
    const match = Array.from(state.knownThreads.keys()).find((k) => parseThreadKey(k).peerPk === peerPk);
    if (match) { state.activeThreadKey = match; state.pendingDeepLink = null; markThreadRead(match, true); return true; }
  }
  return false;
}

function openMobileSidebar() { $("app").classList.add("mobile-sidebar-open"); $("sidebar-backdrop").hidden = false; }
function closeMobileSidebar() { $("app").classList.remove("mobile-sidebar-open"); $("sidebar-backdrop").hidden = true; }

// Zero-reflow composer auto-resize (single-line fast path + rAF batched multi-line measure!)
let lastComposerHeight = 34;
let composerResizeRaf = null;
function autoResizeComposer(force = false) {
  const ta = $("composer-input");
  const val = ta.value;
  if (!force && lastComposerHeight === 34 && !val.includes("\n") && val.length < 44) return;
  if (composerResizeRaf !== null && !force) return;
  const run = () => {
    composerResizeRaf = null;
    ta.style.height = "34px";
    const nextH = Math.min(160, Math.max(34, ta.scrollHeight));
    if (nextH !== lastComposerHeight || force) {
      lastComposerHeight = nextH;
      ta.style.height = nextH + "px";
    } else {
      ta.style.height = lastComposerHeight + "px";
    }
  };
  if (force) run();
  else composerResizeRaf = requestAnimationFrame(run);
}
function updateSendButton() {
  $("btn-send").disabled = state.uploadingMedia || (!$("composer-input").value.trim() && !state.pendingFile);
}

// ===================== Event Wiring =====================

function wireEvents() {
  document.addEventListener("contextmenu", handleCustomContextMenu);

  // Auto-update button
  $("btn-apply-update").addEventListener("click", () => {
    if (state.pendingUpdateBuild) applyUpdateNow(state.pendingUpdateBuild);
  });

  // Sidebar & tabs
  $("btn-sidebar-toggle").addEventListener("click", () => {
    if (window.innerWidth <= 820) { closeMobileSidebar(); return; }
    state.prefs.sidebarCollapsed = !state.prefs.sidebarCollapsed; savePrefs(state.prefs); applyPrefsToDom();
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
  $("nav-qr").addEventListener("click", () => { closeMobileSidebar(); openQrConnectModal(); });
  $("nav-media").addEventListener("click", () => { closeMobileSidebar(); openMediaModal(); });
  $("nav-account").addEventListener("click", () => { closeMobileSidebar(); openAccountModal(); });
  $("btn-keep-memo").addEventListener("click", () => { closeMobileSidebar(); openKeepMemo(); });
  $("btn-open-saved").addEventListener("click", () => { closeMobileSidebar(); openSavedModal(); });
  $("btn-new-group")?.addEventListener("click", () => { closeMobileSidebar(); openCreateGroupModal(); });

  // WhatsApp-style No-Chat-Selected Landing View quick action chips
  $("chat-unselected-view")?.addEventListener("click", (e) => {
    const act = e.target.closest("[data-unselected-act]")?.dataset.unselectedAct;
    if (!act) return;
    if (act === "new-dm") createNewAdminThread();
    else if (act === "new-group") openCreateGroupModal();
    else if (act === "online") { openMobileSidebar(); switchSidebarTab("online"); }
    else if (act === "themes") openThemesModal();
    else if (act === "recover") openMessageRecoveryModal();
  });

  // Per-chat Chat / Albums / Notes / Code tabs + Real Games button
  document.querySelectorAll(".cv-tab").forEach((b) => b.addEventListener("click", () => setChatView(b.dataset.cview)));
  $("btn-open-games").addEventListener("click", openGamesModal);

  // Bulk Shift+Drag selection bar actions
  $("btn-bulk-copy").addEventListener("click", () => {
    if (!state.activeThreadKey || !state.selectedMsgIds.size) return;
    const msgs = getThreadMessages(state.activeThreadKey).filter((m) => state.selectedMsgIds.has(m.id));
    copyText(msgs.map((m) => `[${formatTime(m.ts)}] ${m.senderName}: ${describeMessagePreview(m)}`).join("\n"), `Copied ${msgs.length} messages`);
    clearBulkSelection();
  });
  $("btn-bulk-delete").addEventListener("click", bulkDeleteSelected);
  $("btn-bulk-cancel").addEventListener("click", clearBulkSelection);

  $("toggle-pinned").addEventListener("click", () => $("pinned-section").classList.toggle("collapsed"));
  $("toggle-chats").addEventListener("click", () => $("toggle-chats").closest(".sidebar-section").classList.toggle("collapsed"));
  $("btn-thread-filter").addEventListener("click", () => { $("filter-chips").hidden = !$("filter-chips").hidden; });
  $("filter-chips").addEventListener("click", (e) => {
    const b = e.target.closest(".fchip"); if (!b) return;
    state.threadFilter = b.dataset.filter;
    $("filter-chips").querySelectorAll(".fchip").forEach((x) => x.classList.toggle("active", x === b));
    renderSidebar(true);
  });

  const onThreadClick = (e) => { const r = e.target.closest("[data-thread-key]"); if (r) selectThread(r.dataset.threadKey); };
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

  // Topbar
  $("btn-command-tablet").addEventListener("click", () => openHub("quick"));
  $("btn-peer-header").addEventListener("click", () => { if (!state.activeThreadKey) return; state.inspectorOpen = !state.inspectorOpen; renderInspector(); });
  $("btn-voice-call").addEventListener("click", () => {
    if (!state.activeThreadKey || isGroupThread(state.activeThreadKey) || isKeepThread(state.activeThreadKey)) return;
    const { peerPk } = parseThreadKey(state.activeThreadKey);
    if (peerPk) { primeCallAudioElement(); startCallWith(peerPk, false); }
  });
  $("btn-video-call").addEventListener("click", () => {
    if (!state.activeThreadKey || isGroupThread(state.activeThreadKey) || isKeepThread(state.activeThreadKey)) return;
    const { peerPk } = parseThreadKey(state.activeThreadKey);
    if (peerPk) { primeCallAudioElement(); startCallWith(peerPk, true); }
  });
  $("btn-topbar-themes").addEventListener("click", openThemesModal);
  $("btn-chat-search").addEventListener("click", () => { if (state.activeThreadKey) state.inchatOpen ? closeInchatSearch() : openInchatSearch(); });
  $("btn-inspector-toggle").addEventListener("click", () => { if (!state.activeThreadKey) return; state.inspectorOpen = !state.inspectorOpen; renderInspector(); });
  $("btn-close-inspector").addEventListener("click", () => { state.inspectorOpen = false; renderInspector(); });
  $("context-strip-btn").addEventListener("click", () => { state.inspectorOpen = !state.inspectorOpen; renderInspector(); });

  // In-chat search
  $("inchat-search-input").addEventListener("input", updateInchatMatches);
  $("inchat-prev").addEventListener("click", () => {
    if (!state.inchatMatches.length) return;
    state.inchatIdx = (state.inchatIdx - 1 + state.inchatMatches.length) % state.inchatMatches.length;
    $("inchat-search-count").textContent = `${state.inchatIdx + 1}/${state.inchatMatches.length}`;
    document.querySelectorAll(".msg-row.search-hit").forEach((el) => el.classList.remove("search-hit"));
    dom.nodes.get(state.inchatMatches[state.inchatIdx])?.classList.add("search-hit");
    jumpToMessage(state.inchatMatches[state.inchatIdx]);
  });
  $("inchat-next").addEventListener("click", () => {
    if (!state.inchatMatches.length) return;
    state.inchatIdx = (state.inchatIdx + 1) % state.inchatMatches.length;
    $("inchat-search-count").textContent = `${state.inchatIdx + 1}/${state.inchatMatches.length}`;
    document.querySelectorAll(".msg-row.search-hit").forEach((el) => el.classList.remove("search-hit"));
    dom.nodes.get(state.inchatMatches[state.inchatIdx])?.classList.add("search-hit");
    jumpToMessage(state.inchatMatches[state.inchatIdx]);
  });
  $("inchat-close").addEventListener("click", closeInchatSearch);

  $("pinned-msg-jump").addEventListener("click", () => { const p = state.threadMeta.pinnedMsgs?.[state.activeThreadKey]; if (p?.id) jumpToMessage(p.id); });
  $("pinned-msg-clear").addEventListener("click", () => { if (!state.activeThreadKey) return; delete state.threadMeta.pinnedMsgs[state.activeThreadKey]; saveThreadMeta(state.threadMeta); renderPinnedMsgBar(); });

  // Call buttons + Synchronous Audio Unlock + Mic Switcher + ICE Reconnect
  $("btn-call-accept").addEventListener("click", () => { primeCallAudioElement(); callMgr.acceptIncoming(); });
  $("btn-call-decline").addEventListener("click", () => callMgr.rejectIncoming());
  $("btn-call-hangup").addEventListener("click", () => callMgr.endCall(true, "Call ended"));
  $("call-mini-end").addEventListener("click", () => callMgr.endCall(true, "Call ended"));
  $("btn-call-mute").addEventListener("click", () => callMgr.toggleMute());
  $("call-mini-mute").addEventListener("click", () => callMgr.toggleMute());
  $("btn-call-cam").addEventListener("click", async () => { if ((await callMgr.toggleCamera()) === false) toast("No camera available"); });
  $("btn-call-screen").addEventListener("click", async () => { if ((await callMgr.toggleScreenShare()) === false) toast("Screen share cancelled"); });
  $("btn-call-minimize").addEventListener("click", () => callMgr.toggleMinimize());
  $("call-mini-expand").addEventListener("click", () => callMgr.toggleMinimize());
  $("call-audio-unlock").addEventListener("click", () => attemptPlayRemoteAudio($("call-remote-audio")));
  $("btn-call-reconnect").addEventListener("click", async () => { toast("Reconnecting P2P audio…", 1500); await callMgr.restartIce(); });
  $("call-mic-select").addEventListener("change", async (e) => {
    const ok = await callMgr.switchMicrophone(e.target.value);
    toast(ok ? "Microphone switched" : "Could not switch microphone");
  });

  // Stable Scroll-Content-Anchored Shift + Drag across messages (ZERO viewport jump / runaway scroll bug!)
  let shiftDrag = null;
  let suppressNextShiftClick = false;
  $("message-stream").addEventListener("pointerdown", (e) => {
    if (!e.shiftKey || e.button !== 0 || e.pointerType === "touch") return;
    if (e.target.closest("a, button, input, video, iframe")) return;
    const scrollEl = $("message-scroll");
    const sr = scrollEl.getBoundingClientRect();
    shiftDrag = { startContentY: e.clientY - sr.top + scrollEl.scrollTop, active: false };
  });
  window.addEventListener("pointermove", (e) => {
    if (!shiftDrag) return;
    if (!e.shiftKey) { shiftDrag = null; return; }
    const scrollEl = $("message-scroll");
    const sr = scrollEl.getBoundingClientRect();
    const curContentY = e.clientY - sr.top + scrollEl.scrollTop;
    if (!shiftDrag.active && Math.abs(curContentY - shiftDrag.startContentY) > 14) {
      shiftDrag.active = true;
      window.getSelection?.()?.removeAllRanges?.();
    }
    if (!shiftDrag.active) return;
    e.preventDefault();
    const minY = Math.min(shiftDrag.startContentY, curContentY);
    const maxY = Math.max(shiftDrag.startContentY, curContentY);
    for (const [mid, el] of dom.nodes.entries()) {
      const top = el.offsetTop;
      const bottom = top + el.offsetHeight;
      setMsgBulkSelected(mid, bottom >= minY && top <= maxY);
    }
    updateBulkBar();
  });
  window.addEventListener("pointerup", () => {
    if (!shiftDrag) return;
    if (shiftDrag.active) {
      suppressNextShiftClick = true;
      setTimeout(() => { suppressNextShiftClick = false; }, 80);
    }
    shiftDrag = null;
  });

  // Message Stream delegated clicks (Safe Shift+Click toggle selection, Hover Trash instant unsend, Alt+Click mark unread!)
  $("message-stream").addEventListener("click", (e) => {
    const retryBtn = e.target.closest("[data-retry-msg]");
    if (retryBtn) { retryMessageSend(retryBtn.dataset.retryMsg, false); return; }

    const quickDel = e.target.closest("[data-act-quick-del]");
    if (quickDel) { unsendMessage(quickDel.dataset.actQuickDel, { offerUndo: true }); return; }

    if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (suppressNextShiftClick) { e.preventDefault(); return; }
      const row = e.target.closest(".msg-row[data-msg-id]");
      if (row && !e.target.closest("a, button, input")) {
        e.preventDefault();
        window.getSelection?.()?.removeAllRanges?.();
        const mid = row.dataset.msgId;
        setMsgBulkSelected(mid, !state.selectedMsgIds.has(mid));
        updateBulkBar();
        return;
      }
    }

    // Discord Alt+Click on any message -> mark unread from this message!
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      const row = e.target.closest(".msg-row[data-msg-id]");
      if (row && state.activeThreadKey) {
        const m = state.messagesByThread.get(state.activeThreadKey)?.get(row.dataset.msgId);
        if (m) { e.preventDefault(); markUnreadFromMessage(state.activeThreadKey, m); return; }
      }
    }

    if (state.kbFocusedMsgId) clearKbFocus();

    const copyCode = e.target.closest("[data-copy-code]");
    if (copyCode) { copyText(copyCode.dataset.copyCode, "Code copied"); copyCode.textContent = "Copied"; setTimeout(() => { copyCode.textContent = "Copy"; }, 1200); return; }

    const yt = e.target.closest("[data-yt-id]");
    if (yt && !yt.querySelector("iframe")) {
      const wrap = yt.querySelector(".yt-thumb-wrap");
      const iframeHtml = `<iframe class="yt-iframe" src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(yt.dataset.ytId)}?autoplay=1" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>`;
      if (wrap) wrap.outerHTML = iframeHtml;
      else yt.innerHTML = iframeHtml;
      return;
    }

    const vToggle = e.target.closest("[data-voice-toggle]");
    if (vToggle) { handleVoiceToggle(vToggle.dataset.voiceToggle, vToggle.closest(".voice-player")); return; }

    const vSpeed = e.target.closest("[data-voice-speed]");
    if (vSpeed) {
      activeVoice.speed = activeVoice.speed === 1 ? 1.5 : (activeVoice.speed === 1.5 ? 2 : 1);
      if (activeVoice.audio) activeVoice.audio.playbackRate = activeVoice.speed;
      vSpeed.textContent = `${activeVoice.speed}x`; return;
    }

    const lb = e.target.closest("[data-lightbox-src]");
    if (lb) { openLightbox(lb.dataset.lightboxSrc, lb.dataset.lightboxType || "image"); return; }

    const jump = e.target.closest("[data-jump-msg]");
    if (jump) { jumpToMessage(jump.dataset.jumpMsg); return; }

    const userSpan = e.target.closest("[data-user-pk]");
    if (userSpan && userSpan.dataset.userPk !== activeIdentity().pk) { openUserProfileModal(userSpan.dataset.userPk); return; }

    const rChip = e.target.closest("[data-react-msg]");
    if (rChip) { sendReaction(rChip.dataset.reactMsg, rChip.dataset.reactEmoji); return; }

    const actReact = e.target.closest("[data-act-react]");
    if (actReact) {
      const mid = actReact.dataset.actReact;
      const r = actReact.getBoundingClientRect();
      showContextMenu(r.left, r.bottom + 6, `<div class="pop-emoji-bar">${QUICK_REACTIONS.map((em) => `<button type="button" data-pick-em="${em}">${em}</button>`).join("")}</div>`, (pop) => {
        pop.querySelectorAll("[data-pick-em]").forEach((b) => b.addEventListener("click", () => { hidePopover(); sendReaction(mid, b.dataset.pickEm); }));
      });
      return;
    }

    const actMenu = e.target.closest("[data-act-menu]");
    if (actMenu && state.activeThreadKey) {
      const m = state.messagesByThread.get(state.activeThreadKey)?.get(actMenu.dataset.actMenu);
      if (m) {
        const r = actMenu.getBoundingClientRect();
        openMessageMenu(r.left, r.bottom + 6, m);
      }
      return;
    }

    const emptyAct = e.target.closest("[data-empty-act]");
    if (emptyAct) {
      const a = emptyAct.dataset.emptyAct;
      if (a === "profile") openProfileModal();
      else if (a === "account") openAccountModal();
      else if (a === "themes") openThemesModal();
      else if (a === "online") { openMobileSidebar(); switchSidebarTab("online"); }
      else if (a === "copy-site") copyText(APP_CONFIG.siteUrl, "Link copied");
      else if (a === "copy-ginvite") {
        const grp = getGroupByThreadKey(state.activeThreadKey);
        if (grp) copyText(`${APP_CONFIG.siteUrl.replace(/\/$/, "")}/#g/${encodeGroupInvite(grp)}`, "Group invite link copied");
      } else if (a === "add-gmem") {
        const grp = getGroupByThreadKey(state.activeThreadKey);
        if (grp) openAddGroupMemberModal(grp);
      }
    }
  });

  $("message-stream").addEventListener("input", (e) => {
    const seek = e.target.closest("[data-voice-seek]");
    if (seek && activeVoice.audio && activeVoice.msgId === seek.dataset.voiceSeek && isFinite(activeVoice.audio.duration)) {
      activeVoice.audio.currentTime = (Number(seek.value) / 100) * activeVoice.audio.duration;
    }
  });

  // Desktop double-click on message bubble -> instant Reply (ignores Shift/Alt modifier clicks!)
  $("message-stream").addEventListener("dblclick", (e) => {
    if (e.shiftKey || e.altKey) return;
    if (e.target.closest("a, button, input, video, iframe, .yt-embed, .msg-image, .md-codeblock, .game-invite-card")) return;
    const row = e.target.closest(".msg-row[data-msg-id]");
    if (!row || !state.activeThreadKey) return;
    const m = state.messagesByThread.get(state.activeThreadKey)?.get(row.dataset.msgId);
    if (m) {
      window.getSelection?.()?.removeAllRanges?.();
      triggerReplyToMessage(m);
    }
  });

  // Mobile Long-Press Action Sheet, Double-Tap & Swipe-Right-to-Reply (1:1 tracking + visual indicator + haptic)
  let touchGesture = null;
  let lastTap = { msgId: null, time: 0 };
  $("message-stream").addEventListener("touchstart", (e) => {
    if (e.touches.length !== 1) { touchGesture = null; return; }
    if (e.target.closest("a, button, input, video, iframe, .yt-embed, .md-codeblock")) { touchGesture = null; return; }
    const row = e.target.closest(".msg-row[data-msg-id]");
    if (!row) { touchGesture = null; return; }
    const t = e.touches[0];
    const g = {
      row,
      cluster: row.querySelector(".msg-cluster"),
      ind: row.querySelector(".msg-swipe-ind"),
      msgId: row.dataset.msgId,
      startX: t.clientX,
      startY: t.clientY,
      dx: 0,
      swiping: false,
      moved: false,
      hapticFired: false,
      longPressed: false,
      longTimer: null
    };
    g.longTimer = setTimeout(() => {
      if (!touchGesture || touchGesture !== g || g.moved || g.swiping) return;
      g.longPressed = true;
      navigator.vibrate?.(15);
      const m = state.activeThreadKey ? state.messagesByThread.get(state.activeThreadKey)?.get(g.msgId) : null;
      if (m) openMobileMessageSheet(m);
    }, 420);
    touchGesture = g;
  }, { passive: true });

  $("message-stream").addEventListener("touchmove", (e) => {
    if (!touchGesture || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - touchGesture.startX;
    const dy = t.clientY - touchGesture.startY;
    if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
      touchGesture.moved = true;
      if (touchGesture.longTimer) { clearTimeout(touchGesture.longTimer); touchGesture.longTimer = null; }
    }
    if (touchGesture.longPressed) return;
    if (!touchGesture.swiping) {
      if (dx > 12 && dx > Math.abs(dy) * 1.35) {
        touchGesture.swiping = true;
        touchGesture.row.classList.add("swiping");
      } else if (Math.abs(dy) > 12) {
        if (touchGesture.longTimer) clearTimeout(touchGesture.longTimer);
        touchGesture = null;
        return;
      }
    }
    if (touchGesture.swiping && touchGesture.cluster) {
      touchGesture.dx = Math.max(0, dx);
      const damped = Math.min(68, touchGesture.dx * 0.62);
      touchGesture.cluster.style.transform = `translateX(${damped}px)`;
      if (touchGesture.ind) {
        const prog = Math.min(1, touchGesture.dx / 52);
        touchGesture.ind.style.opacity = String(prog);
        touchGesture.ind.style.transform = `scale(${(0.6 + prog * 0.45).toFixed(2)})`;
      }
      if (touchGesture.dx >= 52 && !touchGesture.hapticFired) {
        touchGesture.hapticFired = true;
        navigator.vibrate?.(10);
      }
    }
  }, { passive: true });

  const finishTouchGesture = (cancelled) => {
    if (!touchGesture) return;
    const g = touchGesture;
    touchGesture = null;
    if (g.longTimer) { clearTimeout(g.longTimer); g.longTimer = null; }
    if (g.longPressed) return;
    if (g.swiping) {
      g.row.classList.remove("swiping");
      if (g.cluster) g.cluster.style.transform = "";
      if (g.ind) { g.ind.style.opacity = ""; g.ind.style.transform = ""; }
      if (!cancelled && g.dx >= 52 && state.activeThreadKey) {
        const m = state.messagesByThread.get(state.activeThreadKey)?.get(g.msgId);
        if (m) triggerReplyToMessage(m);
      }
      return;
    }
    if (!cancelled && !g.moved && state.activeThreadKey) {
      const now = Date.now();
      if (lastTap.msgId === g.msgId && now - lastTap.time < 320) {
        lastTap = { msgId: null, time: 0 };
        const m = state.messagesByThread.get(state.activeThreadKey)?.get(g.msgId);
        if (m) triggerReplyToMessage(m);
      } else {
        lastTap = { msgId: g.msgId, time: now };
      }
    }
  };
  $("message-stream").addEventListener("touchend", () => finishTouchGesture(false), { passive: true });
  $("message-stream").addEventListener("touchcancel", () => finishTouchGesture(true), { passive: true });

  // Mobile Edge-Swipe from Left to Open Sidebar & Swipe-Left to Close Sidebar
  let edgeSwipe = null;
  document.addEventListener("touchstart", (e) => {
    if (window.innerWidth > 820 || e.touches.length !== 1) return;
    const t = e.touches[0];
    const isOpen = $("app").classList.contains("mobile-sidebar-open");
    if (!isOpen && t.clientX < 26) {
      edgeSwipe = { mode: "open", x: t.clientX, y: t.clientY };
    } else if (isOpen) {
      edgeSwipe = { mode: "close", x: t.clientX, y: t.clientY };
    }
  }, { passive: true });
  document.addEventListener("touchend", (e) => {
    if (!edgeSwipe || !e.changedTouches.length) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - edgeSwipe.x;
    const dy = Math.abs(t.clientY - edgeSwipe.y);
    if (edgeSwipe.mode === "open" && dx > 48 && dy < 60) openMobileSidebar();
    else if (edgeSwipe.mode === "close" && dx < -48 && dy < 60) closeMobileSidebar();
    edgeSwipe = null;
  }, { passive: true });

  // Mobile Action Sheet backdrop dismiss
  $("mobile-sheet-overlay").addEventListener("click", (e) => {
    if (e.target === $("mobile-sheet-overlay")) closeMobileSheet();
  });

  // Mobile Virtual Keyboard visualViewport sync (keeps composer glued cleanly above iOS/Android keyboard!)
  if (window.visualViewport) {
    const syncVv = () => {
      document.documentElement.style.setProperty("--vvh", `${Math.round(window.visualViewport.height)}px`);
      if (isNearBottom()) scrollToBottom(true);
    };
    window.visualViewport.addEventListener("resize", syncVv, { passive: true });
  }

  // Cancel programmatic scroll glide immediately when the user scrolls manually
  $("message-scroll").addEventListener("wheel", cancelSmoothScroll, { passive: true });
  $("message-scroll").addEventListener("touchstart", cancelSmoothScroll, { passive: true });
  $("message-scroll").addEventListener("pointerdown", cancelSmoothScroll, { passive: true });

  // Passive rAF-gated scroll listener (zero per-pixel layout thrash!)
  let scrollTickPending = false;
  $("message-scroll").addEventListener("scroll", () => {
    if (scrollTickPending) return;
    scrollTickPending = true;
    requestAnimationFrame(() => {
      scrollTickPending = false;
      if (isNearBottom()) { state.unreadWhileScrolled = 0; if (state.activeThreadKey) markThreadRead(state.activeThreadKey, true); }
      updateScrollButton();
    });
  }, { passive: true });
  $("btn-scroll-bottom").addEventListener("click", () => scrollToBottom(false));

  // Composer + :shortcode: autocomplete + Sticker Autosuggest + Formatting Hotkeys + Up-Arrow Edit + Shift+Backspace Pop!
  const input = $("composer-input");
  input.addEventListener("input", () => {
    autoResizeComposer();
    updateSendButton();
    updateShortcodeAutocomplete();
    updateStickerSuggest();
    const hasText = input.value.trim().length > 0;
    if (hasText && Date.now() - state.lastTypingSentAt > 2500 && state.activeThreadKey && !isKeepThread(state.activeThreadKey)) {
      state.lastTypingSentAt = Date.now();
      sendThreadEphemeral(state.activeThreadKey, { type: "typing", state: "composing" });
    } else if (!hasText) {
      if (state.lastTypingSentAt && state.activeThreadKey) {
        state.lastTypingSentAt = 0;
        sendThreadEphemeral(state.activeThreadKey, { type: "typing", state: "paused" });
      }
      tryAutoApplyPendingUpdate();
    }
  });
  input.addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (state.shortcodeActive) {
      const sc = state.shortcodeActive;
      if (e.key === "ArrowDown") { e.preventDefault(); sc.idx = (sc.idx + 1) % sc.matches.length; renderShortcodePopup(); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); sc.idx = (sc.idx - 1 + sc.matches.length) % sc.matches.length; renderShortcodePopup(); return; }
      if (e.key === "Tab" || e.key === "Enter") { e.preventDefault(); applyShortcodeSelection(sc.idx); return; }
      if (e.key === "Escape") { e.preventDefault(); closeShortcodePopup(); return; }
    }
    // Friend's shortcut: Shift + Backspace on empty composer pops ONE last sent message (never key-repeat spam!)
    if (e.key === "Backspace" && e.shiftKey && !mod && !e.altKey) {
      if (e.repeat) { e.preventDefault(); return; }
      if (state.selectedMsgIds.size > 0) { e.preventDefault(); bulkDeleteSelected(); return; }
      if (!input.value.trim() && !state.editingMsg) { e.preventDefault(); deleteLastOwnMessage(); return; }
    }
    // Ctrl + Shift + Enter -> LINE Silent Send (no recipient sound/alert!)
    if (e.key === "Enter" && mod && e.shiftKey) {
      e.preventDefault();
      sendMessage(undefined, null, { silent: true });
      return;
    }
    // Discord & WhatsApp Composer Formatting Hotkeys
    if (mod && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === "b" && !e.shiftKey) { e.preventDefault(); wrapComposerSelection("**"); return; }
      if (k === "i" && !e.shiftKey) { e.preventDefault(); wrapComposerSelection("*"); return; }
      if (k === "x" && e.shiftKey) { e.preventDefault(); wrapComposerSelection("~~"); return; }
      if (k === "e" && !e.shiftKey) { e.preventDefault(); wrapComposerSelection("`"); return; }
    }
    if (e.key === "Enter" && !e.shiftKey && state.prefs.enterToSend) {
      e.preventDefault();
      sendMessage();
      return;
    }
    // Up-Arrow Edit: works on empty composer OR cycles earlier own messages while editing!
    if (e.key === "ArrowUp" && !mod && !e.altKey && state.activeThreadKey) {
      const isEmpty = !input.value.trim();
      const atStartWhileEditing = !!state.editingMsg && ((input.selectionStart === 0 && input.selectionEnd === 0) || e.shiftKey);
      if (isEmpty || atStartWhileEditing) {
        if (editPreviousOwnMessage()) { e.preventDefault(); return; }
      }
    }
    // Tab from empty composer enters Discord keyboard message focus mode!
    if (e.key === "Tab" && !e.shiftKey && !input.value.trim() && !state.editingMsg) {
      const msgs = state.activeThreadKey ? getThreadMessages(state.activeThreadKey) : [];
      if (msgs.length) {
        e.preventDefault();
        focusKbMessage(-1);
        return;
      }
    }
  });

  // Global paste anywhere (images, GIFs, videos, files, or text into composer!)
  window.addEventListener("paste", (e) => {
    if (!$("modal-overlay").hidden || state.hubOpen || state.chatView !== "chat") return;
    const files = e.clipboardData?.files;
    if (files && files.length > 0) {
      e.preventDefault();
      stageFile(files[0]);
      return;
    }
    const items = e.clipboardData?.items;
    if (items) {
      for (const item of items) {
        if (item.kind === "file") { e.preventDefault(); stageFile(item.getAsFile()); return; }
      }
    }
    const active = document.activeElement;
    if (active !== input && !active?.matches?.("input, textarea, [contenteditable]")) {
      const txt = e.clipboardData?.getData("text");
      if (txt) { e.preventDefault(); insertAtComposerCursor(txt); }
    }
  });

  $("shortcode-popup").addEventListener("click", (e) => {
    const r = e.target.closest("[data-sc-idx]");
    if (r) applyShortcodeSelection(Number(r.dataset.scIdx));
  });

  // Unified Emoji / Live GIPHY GIFs / Live Stickers / 6-Layer Collage Picker wiring
  $("btn-emoji-picker").addEventListener("click", () => {
    if (state.emojiOpen && state.pickerMode === "gifs") { setPickerMode("emoji"); $("btn-emoji-picker").classList.add("active"); $("btn-gif-picker")?.classList.remove("active"); return; }
    toggleEmojiPicker("emoji");
  });
  $("btn-gif-picker")?.addEventListener("click", () => {
    if (state.emojiOpen && state.pickerMode !== "gifs") { setPickerMode("gifs"); $("btn-gif-picker").classList.add("active"); $("btn-emoji-picker").classList.remove("active"); setTimeout(() => { $("gif-search").removeAttribute("readonly"); $("gif-search").focus(); }, 20); return; }
    toggleEmojiPicker("gifs");
  });
  document.querySelectorAll(".ep-mode-btn").forEach((b) => b.addEventListener("click", () => {
    setPickerMode(b.dataset.epMode);
    const s = b.dataset.epMode === "emoji" ? $("ep-search") : (b.dataset.epMode === "gifs" ? $("gif-search") : (b.dataset.epMode === "stickers" ? $("stk-search") : null));
    if (s) setTimeout(() => { s.removeAttribute("readonly"); s.focus(); }, 20);
  }));
  ["ep-search", "gif-search", "stk-search"].forEach((sid) => {
    const el = $(sid);
    el?.addEventListener("focus", () => el.removeAttribute("readonly"));
  });
  $("ep-search").addEventListener("input", renderEmojiPicker);
  $("ep-cats").addEventListener("click", (e) => {
    const b = e.target.closest("[data-ep-cat]");
    if (!b) return;
    state.emojiCat = b.dataset.epCat;
    $("ep-search").value = "";
    renderEmojiPicker();
  });
  $("ep-grid").addEventListener("click", (e) => {
    const c = e.target.closest("[data-ep-pick]");
    if (c) insertAtComposerCursor(c.dataset.epPick);
  });

  // Live GIPHY GIFs search & category wiring (240ms debounced!)
  let gifSearchTimer = null;
  $("gif-search").addEventListener("input", () => {
    if (gifSearchTimer) clearTimeout(gifSearchTimer);
    gifSearchTimer = setTimeout(() => { gifSearchTimer = null; renderGifPane(); }, 240);
  });
  $("gif-cats").addEventListener("click", (e) => {
    const b = e.target.closest("[data-gif-cat]");
    if (!b) return;
    state.gifCat = b.dataset.gifCat;
    $("gif-search").value = "";
    renderGifPane();
  });
  $("gif-grid").addEventListener("click", (e) => {
    const cell = e.target.closest("[data-gif-send]");
    if (!cell) return;
    hideGifHoverPreview();
    const item = state.gifItemsMap.get(cell.dataset.gifSend);
    if (!item) return;
    sendMessage("", null, { gif: { url: item.url, thumb: item.thumb, title: item.title, w: item.w, h: item.h, provider: item.provider } });
  });
  // Full-Size GIF Hover Pop-Out Preview (Discord / GIPHY style — see entire uncropped GIF on hover!)
  $("gif-grid").addEventListener("mouseover", (e) => {
    if (window.innerWidth <= 820) return;
    const cell = e.target.closest("[data-gif-send]");
    if (!cell) return;
    const item = state.gifItemsMap.get(cell.dataset.gifSend);
    if (!item?.url) return;
    const box = $("gif-hover-preview");
    const img = $("gif-hover-img");
    const cap = $("gif-hover-cap");
    if (img.src !== item.url) img.src = item.url;
    cap.textContent = item.title || "GIF Preview";
    box.hidden = false;
  });
  $("gif-grid").addEventListener("mouseleave", hideGifHoverPreview);

  // Live GIPHY Stickers + Google Noto Animated Stickers + Custom Upload wiring
  let stkSearchTimer = null;
  $("stk-search").addEventListener("input", () => {
    if (stkSearchTimer) clearTimeout(stkSearchTimer);
    stkSearchTimer = setTimeout(() => { stkSearchTimer = null; renderStickerPane(); }, 240);
  });
  $("stk-packs").addEventListener("click", (e) => {
    const b = e.target.closest("[data-stk-cat]");
    if (!b) return;
    state.stickerCat = b.dataset.stkCat;
    $("stk-search").value = "";
    renderStickerPane();
  });
  $("stk-grid").addEventListener("click", (e) => {
    const addL = e.target.closest("[data-stk-layer]");
    if (addL) { e.stopPropagation(); addLayerToCollage(addL.dataset.stkLayer); return; }
    const cell = e.target.closest("[data-stk-send]");
    if (cell) {
      const sid = cell.dataset.stkSend;
      const item = state.stickerItemsMap.get(sid);
      const custom = state.customStickers.find((c) => c.id === sid);
      if (!item && !custom) return;
      sendMessage("", null, {
        sticker: {
          mode: "single",
          id: sid,
          url: item?.url || "",
          dataUrl: custom?.dataUrl || item?.dataUrl || "",
          title: item?.title || custom?.name || "Sticker",
          provider: item?.provider || "custom"
        }
      });
    }
  });
  $("custom-sticker-input").addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    try {
      const dataUrl = await compressImageFile(f, { maxDim: 220, maxBytes: 18000, square: false });
      const entry = { id: "c-" + randomId(8), name: (f.name || "sticker").replace(/\.[^.]+$/, "").slice(0, 18), dataUrl };
      state.customStickers.unshift(entry);
      saveCustomStickers(state.customStickers);
      renderStickerPane();
      toast("Custom sticker saved!");
    } catch { toast("Could not load sticker image"); }
  });

  // Sticker Autosuggest click -> sends real animated WebP / custom sticker immediately!
  $("sticker-suggest").addEventListener("click", (e) => {
    const b = e.target.closest("[data-sug-stk]");
    if (!b) return;
    const sid = b.dataset.sugStk;
    const item = state.stickerSuggestMap.get(sid);
    const custom = state.customStickers.find((c) => c.id === sid);
    if (!item && !custom) return;
    $("composer-input").value = "";
    autoResizeComposer(true);
    updateSendButton();
    hideStickerSuggest();
    sendMessage("", null, {
      sticker: {
        mode: "single",
        id: sid,
        url: item?.url || "",
        dataUrl: custom?.dataUrl || item?.dataUrl || "",
        title: item?.title || custom?.name || "Sticker",
        provider: item?.provider || "noto"
      }
    });
  });

  // 6-Layer Sticker Collage Drag, Scale & Tilt Studio (mouse + touch!)
  let colDrag = null;
  $("collage-canvas").addEventListener("pointerdown", (e) => {
    const layerEl = e.target.closest(".col-layer");
    if (!layerEl) return;
    const uid = layerEl.dataset.colUid;
    state.selectedCollageUid = uid;
    // Bring selected layer to front
    const idx = state.collageLayers.findIndex((l) => l.uid === uid);
    if (idx >= 0 && idx !== state.collageLayers.length - 1) {
      const [item] = state.collageLayers.splice(idx, 1);
      state.collageLayers.push(item);
    }
    const rect = $("collage-canvas").getBoundingClientRect();
    const layer = state.collageLayers.find((l) => l.uid === uid);
    colDrag = { uid, rect, startX: e.clientX, startY: e.clientY, origX: layer.x, origY: layer.y, el: layerEl };
    layerEl.setPointerCapture?.(e.pointerId);
    renderCollagePane();
  });
  $("collage-canvas").addEventListener("pointermove", (e) => {
    if (!colDrag) return;
    const layer = state.collageLayers.find((l) => l.uid === colDrag.uid);
    if (!layer) return;
    const dxPct = ((e.clientX - colDrag.startX) / colDrag.rect.width) * 100;
    const dyPct = ((e.clientY - colDrag.startY) / colDrag.rect.height) * 100;
    layer.x = Math.max(8, Math.min(92, Math.round(colDrag.origX + dxPct)));
    layer.y = Math.max(10, Math.min(90, Math.round(colDrag.origY + dyPct)));
    const domEl = $("collage-canvas").querySelector(`[data-col-uid="${CSS.escape(colDrag.uid)}"]`);
    if (domEl) { domEl.style.left = `${layer.x}%`; domEl.style.top = `${layer.y}%`; }
  });
  window.addEventListener("pointerup", () => { colDrag = null; });
  $("col-scale").addEventListener("input", (e) => {
    const l = state.collageLayers.find((x) => x.uid === state.selectedCollageUid);
    if (!l) return;
    l.scale = Number(e.target.value);
    const domEl = $("collage-canvas").querySelector(`[data-col-uid="${CSS.escape(l.uid)}"]`);
    if (domEl) domEl.style.transform = `translate(-50%,-50%) scale(${l.scale}) rotate(${l.rot}deg)`;
  });
  $("col-rot").addEventListener("input", (e) => {
    const l = state.collageLayers.find((x) => x.uid === state.selectedCollageUid);
    if (!l) return;
    l.rot = Number(e.target.value);
    const domEl = $("collage-canvas").querySelector(`[data-col-uid="${CSS.escape(l.uid)}"]`);
    if (domEl) domEl.style.transform = `translate(-50%,-50%) scale(${l.scale}) rotate(${l.rot}deg)`;
  });
  $("col-remove").addEventListener("click", () => {
    state.collageLayers = state.collageLayers.filter((x) => x.uid !== state.selectedCollageUid);
    state.selectedCollageUid = state.collageLayers[state.collageLayers.length - 1]?.uid || null;
    renderCollagePane();
  });
  $("col-add-btn").addEventListener("click", () => setPickerMode("stickers"));
  $("col-clear-btn").addEventListener("click", () => { state.collageLayers = []; state.selectedCollageUid = null; renderCollagePane(); });
  $("col-send-btn").addEventListener("click", () => {
    if (!state.collageLayers.length) return;
    const layers = state.collageLayers.map(({ id, url, dataUrl, title, x, y, scale, rot }) => ({ id, url, dataUrl, title, x, y, scale, rot }));
    state.collageLayers = [];
    state.selectedCollageUid = null;
    updateCollageBadge();
    sendMessage("", null, { sticker: { mode: "collage", layers } });
  });

  // LINE Hold-to-Silent Send Button (Hold >=420ms OR Right-Click Send!)
  let sendHoldTimer = null;
  let sendHoldFired = false;
  const openSilentSendMenu = (btn) => {
    const r = btn.getBoundingClientRect();
    showContextMenu(r.left - 140, r.top - 86, `
      <button class="pop-item" data-sm="normal" type="button">${ICONS.check(14)}<span>Send Normally</span></button>
      <button class="pop-item" data-sm="silent" type="button">${ICONS.bellOff(14)}<span>Send Silently</span><span class="pop-kbd">No alert</span></button>`,
      (pop) => {
        pop.querySelector('[data-sm="normal"]').addEventListener("click", () => { hidePopover(); sendMessage(undefined, null, { silent: false }); });
        pop.querySelector('[data-sm="silent"]').addEventListener("click", () => { hidePopover(); sendMessage(undefined, null, { silent: true }); });
      });
  };
  $("btn-send").addEventListener("pointerdown", () => {
    if ($("btn-send").disabled) return;
    sendHoldFired = false;
    sendHoldTimer = setTimeout(() => {
      sendHoldFired = true;
      navigator.vibrate?.(12);
      openSilentSendMenu($("btn-send"));
    }, 420);
  });
  const cancelSendHold = () => { if (sendHoldTimer) { clearTimeout(sendHoldTimer); sendHoldTimer = null; } };
  $("btn-send").addEventListener("pointerup", cancelSendHold);
  $("btn-send").addEventListener("pointerleave", cancelSendHold);
  $("btn-send").addEventListener("contextmenu", (e) => {
    e.preventDefault(); e.stopPropagation();
    if (!$("btn-send").disabled) openSilentSendMenu($("btn-send"));
  });
  $("btn-send").addEventListener("click", () => {
    if (sendHoldFired) { sendHoldFired = false; return; }
    sendMessage();
  });
  $("btn-attach").addEventListener("click", () => $("file-attach-input").click());
  $("file-attach-input").addEventListener("change", (e) => { if (e.target.files?.[0]) stageFile(e.target.files[0]); e.target.value = ""; });
  $("btn-cancel-edit").addEventListener("click", cancelEdit);
  $("btn-clear-reply").addEventListener("click", () => { state.replyTarget = null; renderStaging(); });
  $("btn-clear-media").addEventListener("click", () => { clearPendingFile(); renderStaging(); updateSendButton(); });
  $("btn-edit-media")?.addEventListener("click", () => {
    if (!state.pendingFile || state.pendingFile.kind !== "image") return;
    const origFile = state.pendingFile.file;
    openModal("Edit Image (Crop, Rotate & Flip)", `<div class="picker-status">Loading image editor…</div>`, async (body) => {
      try {
        state.activeModalCleanup = await mountImageEditor(body, origFile, {
          onApply: (editedFile) => {
            state.activeModalCleanup = null;
            closeModal();
            stageFile(editedFile);
            toast("Image edited");
          },
          onCancel: () => {
            state.activeModalCleanup = null;
            closeModal();
          }
        });
      } catch {
        toast("Could not load image editor");
        closeModal();
      }
    });
  });

  // Voice Note Recorder (with Baileys-style live "recording audio…" presence!)
  let recPresenceTimer = null;
  const stopRecPresence = () => {
    if (recPresenceTimer) { clearInterval(recPresenceTimer); recPresenceTimer = null; }
    if (state.activeThreadKey) sendThreadEphemeral(state.activeThreadKey, { type: "typing", state: "paused" });
  };
  $("btn-voice-rec").addEventListener("click", async () => {
    if (voiceRec.recording) return;
    try {
      $("voice-rec-bar").hidden = false;
      $("btn-voice-rec").classList.add("recording");
      const bars = Array.from($("voice-rec-bars").children);
      await voiceRec.start({
        onLevel: (lv) => bars.forEach((b) => { b.style.height = `${Math.max(4, Math.round(4 + lv * 18 * (0.4 + Math.random() * 0.8)))}px`; }),
        onTick: (sec) => { $("voice-rec-timer").textContent = formatDuration(sec); }
      });
      if (state.activeThreadKey) {
        sendThreadEphemeral(state.activeThreadKey, { type: "typing", state: "recording" });
        recPresenceTimer = setInterval(() => {
          if (state.activeThreadKey && voiceRec.recording) sendThreadEphemeral(state.activeThreadKey, { type: "typing", state: "recording" });
        }, 3000);
      }
    } catch {
      $("voice-rec-bar").hidden = true;
      $("btn-voice-rec").classList.remove("recording");
      toast("Microphone unavailable");
    }
  });
  $("btn-voice-cancel").addEventListener("click", async () => {
    stopRecPresence();
    await voiceRec.stop(true);
    $("voice-rec-bar").hidden = true;
    $("btn-voice-rec").classList.remove("recording");
  });
  $("btn-voice-send").addEventListener("click", async () => {
    stopRecPresence();
    const rec = await voiceRec.stop(false);
    $("voice-rec-bar").hidden = true;
    $("btn-voice-rec").classList.remove("recording");
    if (!rec) return;
    const id = activeIdentity();
    toast("Encrypting voice note…", 1500);
    try {
      const ext = rec.mime?.includes("ogg") ? "ogg" : (rec.mime?.includes("mp4") ? "m4a" : "webm");
      const prepared = await prepareEncryptedMedia(rec.blob, id.sk, id.pk, {
        name: `voice-${Date.now()}.${ext}`,
        durationSec: rec.durationSec,
        forceKind: "audio"
      });
      await sendMessage("", prepared);
    } catch (err) { toast(err.message || "Voice send failed"); }
  });

  // Drag & Drop
  let dragDepth = 0;
  const stage = document.querySelector(".chat-column-wrap");
  stage.addEventListener("dragenter", (e) => { if (e.dataTransfer?.types?.includes("Files")) { dragDepth++; $("drop-overlay").hidden = false; } });
  stage.addEventListener("dragover", (e) => e.preventDefault());
  stage.addEventListener("dragleave", () => { dragDepth = Math.max(0, dragDepth - 1); if (dragDepth === 0) $("drop-overlay").hidden = true; });
  stage.addEventListener("drop", (e) => { e.preventDefault(); dragDepth = 0; $("drop-overlay").hidden = true; if (e.dataTransfer?.files?.[0]) stageFile(e.dataTransfer.files[0]); });

  // Command Hub
  $("btn-control-hub").addEventListener("click", () => openHub("quick"));
  $("hub-overlay").addEventListener("click", (e) => { if (e.target === $("hub-overlay")) closeHub(); });
  document.querySelectorAll(".hub-rail-btn[data-hub-tab]").forEach((b) => b.addEventListener("click", () => {
    state.hubTab = b.dataset.hubTab; state.hubIndex = 0; updateHubRightPane(); renderHubItems(); $("hub-search-input").focus();
  }));
  $("hub-new-btn").addEventListener("click", () => { closeHub(); createNewAdminThread(); });
  const hubInp = $("hub-search-input");
  hubInp.addEventListener("focus", () => hubInp.removeAttribute("readonly"));
  hubInp.addEventListener("blur", () => { if (!state.hubOpen) hubInp.setAttribute("readonly", ""); });
  hubInp.addEventListener("input", () => { $("hub-search-clear").hidden = !hubInp.value; state.hubIndex = 0; renderHubItems(); });
  $("hub-search-clear").addEventListener("click", () => { hubInp.value = ""; $("hub-search-clear").hidden = true; state.hubIndex = 0; renderHubItems(); hubInp.focus(); });
  $("hub-list").addEventListener("click", (e) => { const r = e.target.closest("[data-hub-idx]"); if (r) state.hubItems[Number(r.dataset.hubIdx)]?.run?.(); });
  $("hub-list").addEventListener("mousemove", (e) => {
    const r = e.target.closest("[data-hub-idx]"); if (!r) return;
    const idx = Number(r.dataset.hubIdx);
    if (idx !== state.hubIndex) { state.hubIndex = idx; $("hub-list").querySelectorAll(".hub-row").forEach((el, i) => el.classList.toggle("selected", i === idx)); }
  });
  document.querySelectorAll("#hub-sound-group .hub-opt").forEach((b) => b.addEventListener("click", () => {
    state.prefs.sound = b.dataset.sound; savePrefs(state.prefs); scheduleVaultSync(); updateHubRightPane();
    if (state.prefs.sound !== "off") sfx("receive");
  }));
  $("hub-sound-pack")?.addEventListener("change", (e) => {
    state.prefs.soundPack = e.target.value || "auto";
    savePrefs(state.prefs);
    scheduleVaultSync();
    if (state.prefs.sound !== "off") sfx("receive");
    const p = SOUND_PACKS.find((x) => x.id === state.prefs.soundPack);
    toast(`Sound pack: ${p?.name || state.prefs.soundPack}`);
  });
  document.querySelectorAll("#hub-density-seg .hub-seg-btn").forEach((b) => b.addEventListener("click", () => setDensity(b.dataset.density)));
  $("hub-toggle-silent").addEventListener("click", () => {
    state.prefs.silentDefault = !state.prefs.silentDefault; savePrefs(state.prefs); scheduleVaultSync(); updateHubRightPane();
    toast(state.prefs.silentDefault ? "Silent Send default ON" : "Silent Send default OFF");
  });
  $("hub-toggle-minimal")?.addEventListener("click", toggleMinimalMode);
  $("hub-toggle-blur").addEventListener("click", togglePrivacyBlur);
  $("hub-toggle-stealth").addEventListener("click", () => { state.prefs.stealthTitle = !state.prefs.stealthTitle; savePrefs(state.prefs); scheduleVaultSync(); updateHubRightPane(); updateDocumentTitle(); });
  $("hub-toggle-invisible").addEventListener("click", () => { state.prefs.invisible = !state.prefs.invisible; savePrefs(state.prefs); scheduleVaultSync(); updateHubRightPane(); toast(state.prefs.invisible ? "Hidden from Online list" : "Visible in Online list"); });
  $("hub-toggle-enter").addEventListener("click", () => { state.prefs.enterToSend = !state.prefs.enterToSend; savePrefs(state.prefs); scheduleVaultSync(); updateHubRightPane(); });
  $("hub-toggle-discord").addEventListener("click", () => { state.prefs.notifyDiscord = !state.prefs.notifyDiscord; savePrefs(state.prefs); scheduleVaultSync(); updateHubRightPane(); });
  $("hub-footer-status").addEventListener("click", () => { closeHub(); state.mode === "admin" ? lockAdminMode() : openAdminModal(); });

  // Lightbox Smooth Scroll-Wheel Zoom (1x-8x), Pan, Rotate + OCR & Instant Translate controls
  $("btn-lb-zin")?.addEventListener("click", () => { state.lightboxZoom = Math.min(8, state.lightboxZoom * 1.35); applyLightboxTransform(); });
  $("btn-lb-zout")?.addEventListener("click", () => { state.lightboxZoom = Math.max(1, state.lightboxZoom / 1.35); applyLightboxTransform(); });
  $("btn-lb-rot")?.addEventListener("click", () => { state.lightboxRot = (state.lightboxRot + 90) % 360; applyLightboxTransform(); });
  $("btn-lb-zreset")?.addEventListener("click", resetLightboxZoom);

  $("lightbox").addEventListener("wheel", (e) => {
    if ($("lightbox").hidden || !$("lb-active-img")) return;
    if (e.target.closest(".lb-ocr-panel")) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
    state.lightboxZoom = Math.max(1, Math.min(8, state.lightboxZoom * factor));
    applyLightboxTransform();
  }, { passive: false });

  let lbPan = null;
  $("lightbox-stage").addEventListener("pointerdown", (e) => {
    if (state.lightboxZoom <= 1.01 || !$("lb-active-img")) return;
    e.preventDefault();
    lbPan = { startX: e.clientX, startY: e.clientY, origX: state.lightboxPanX, origY: state.lightboxPanY };
    $("lightbox-stage").classList.add("dragging");
    $("lightbox-stage").setPointerCapture?.(e.pointerId);
  });
  $("lightbox-stage").addEventListener("pointermove", (e) => {
    if (!lbPan) return;
    state.lightboxPanX = lbPan.origX + (e.clientX - lbPan.startX);
    state.lightboxPanY = lbPan.origY + (e.clientY - lbPan.startY);
    applyLightboxTransform();
  });
  window.addEventListener("pointerup", () => {
    if (!lbPan) return;
    lbPan = null;
    $("lightbox-stage")?.classList.remove("dragging");
  });
  $("lightbox-stage").addEventListener("dblclick", () => {
    if (!$("lb-active-img")) return;
    if (state.lightboxZoom > 1.2) resetLightboxZoom();
    else { state.lightboxZoom = 2.6; applyLightboxTransform(); }
  });

  $("btn-lb-ocr").addEventListener("click", runLightboxOcr);
  $("btn-lb-translate").addEventListener("click", runLightboxTranslate);
  $("btn-lb-copy-ocr").addEventListener("click", () => copyText($("lb-ocr-text").value, "Extracted text copied"));
  $("btn-lb-copy-tr").addEventListener("click", () => copyText($("lb-tr-text").value, "Translation copied"));

  // Global Dismissals
  $("modal-close").addEventListener("click", closeModal);
  $("modal-overlay").addEventListener("click", (e) => { if (e.target === $("modal-overlay")) closeModal(); });
  $("lightbox").addEventListener("click", (e) => { if (e.target === $("lightbox") || e.target === $("lightbox-close") || e.target.classList.contains("lb-body")) closeLightbox(); });
  document.addEventListener("click", (e) => {
    const path = typeof e.composedPath === "function" ? e.composedPath() : [];
    const inEl = (id) => {
      const el = $(id);
      return !!el && (path.includes(el) || !!e.target?.closest?.(`#${id}`));
    };
    if (!$("popover-menu").hidden && !inEl("popover-menu") && !inEl("btn-send") && !e.target?.closest?.("[data-act-react]") && !e.target?.closest?.("[data-act-menu]")) hidePopover();
    if (state.emojiOpen && !inEl("emoji-picker") && !inEl("btn-emoji-picker") && !inEl("btn-gif-picker")) closeEmojiPicker();
    if (state.shortcodeActive && !inEl("shortcode-popup") && !inEl("composer-input")) closeShortcodePopup();
  });

  // Track Shift hold for Discord instant-delete visual cue
  document.addEventListener("keyup", (e) => {
    if (e.key === "Shift") document.documentElement.classList.remove("shift-held");
  });
  window.addEventListener("blur", () => {
    document.documentElement.classList.remove("shift-held");
  });

  // Global Hotkeys (Discord + WhatsApp + WhatRust) + Type-Anywhere Auto-Focus!
  document.addEventListener("keydown", (e) => {
    if (e.key === "Shift") document.documentElement.classList.add("shift-held");

    const mod = e.ctrlKey || e.metaKey;
    const el = document.activeElement;
    const inEditable = !!(el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable));
    const overlayOpen = !$("modal-overlay").hidden || !$("lightbox").hidden || state.hubOpen || state.mobileSheetOpen;

    if (e.key === "Escape") {
      if (!$("lightbox").hidden) { closeLightbox(); return; }
      if (state.mobileSheetOpen) { closeMobileSheet(); return; }
      if (!$("popover-menu").hidden) { hidePopover(); return; }
      if (state.emojiOpen) { closeEmojiPicker(); return; }
      if (state.shortcodeActive) { closeShortcodePopup(); return; }
      if (!$("lightbox").hidden && $("lb-active-img") && !inEditable) {
      if (e.key === "+" || e.key === "=") { e.preventDefault(); state.lightboxZoom = Math.min(8, state.lightboxZoom * 1.3); applyLightboxTransform(); return; }
      if (e.key === "-" || e.key === "_") { e.preventDefault(); state.lightboxZoom = Math.max(1, state.lightboxZoom / 1.3); applyLightboxTransform(); return; }
      if (e.key === "0") { e.preventDefault(); resetLightboxZoom(); return; }
      if (e.key.toLowerCase() === "r") { e.preventDefault(); state.lightboxRot = (state.lightboxRot + 90) % 360; applyLightboxTransform(); return; }
    }

    if (state.hubOpen) { closeHub(); return; }
      if (!$("modal-overlay").hidden) { closeModal(); return; }
      if (state.inchatOpen) { closeInchatSearch(); return; }
      if (state.editingMsg) { cancelEdit(); return; }
      if (state.selectedMsgIds.size > 0) { clearBulkSelection(); return; }
      if (state.replyTarget) { state.replyTarget = null; renderStaging(); return; }
      if (state.kbFocusedMsgId) { clearKbFocus(); return; }
      if (state.chatView !== "chat") { setChatView("chat"); return; }
      if (state.activeThreadKey) {
        markThreadRead(state.activeThreadKey, true);
        scrollToBottom(false);
      }
      return;
    }

    if (!$("lightbox").hidden && $("lb-active-img") && !inEditable) {
      if (e.key === "+" || e.key === "=") { e.preventDefault(); state.lightboxZoom = Math.min(8, state.lightboxZoom * 1.3); applyLightboxTransform(); return; }
      if (e.key === "-" || e.key === "_") { e.preventDefault(); state.lightboxZoom = Math.max(1, state.lightboxZoom / 1.3); applyLightboxTransform(); return; }
      if (e.key === "0") { e.preventDefault(); resetLightboxZoom(); return; }
      if (e.key.toLowerCase() === "r") { e.preventDefault(); state.lightboxRot = (state.lightboxRot + 90) % 360; applyLightboxTransform(); return; }
    }

    if (state.hubOpen) {
      if (e.key === "ArrowDown") { e.preventDefault(); state.hubIndex = (state.hubIndex + 1) % Math.max(1, state.hubItems.length); renderHubItems(); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); state.hubIndex = (state.hubIndex - 1 + Math.max(1, state.hubItems.length)) % Math.max(1, state.hubItems.length); renderHubItems(); return; }
      if (e.key === "Enter") { e.preventDefault(); state.hubItems[state.hubIndex]?.run?.(); return; }
      return;
    }

    if (mod && e.key === "/") { e.preventDefault(); openShortcutsModal(); return; }
    if (mod && e.key === "0") { e.preventDefault(); openKeepMemo(); return; }
    if (mod && e.key.toLowerCase() === "k") { e.preventDefault(); openHub("quick"); return; }
    if (mod && e.key.toLowerCase() === "f") { e.preventDefault(); openInchatSearch(); return; }
    if (mod && e.altKey && e.key.toLowerCase() === "e") { e.preventDefault(); toggleEmojiPicker(); return; }
    if (mod && e.shiftKey && e.key.toLowerCase() === "a") { e.preventDefault(); state.mode === "admin" ? lockAdminMode() : openAdminModal(); return; }
    if (mod && e.shiftKey && e.key.toLowerCase() === "l") { e.preventDefault(); toggleMinimalMode(); return; }
    if (mod && e.shiftKey && e.key.toLowerCase() === "p") { e.preventDefault(); togglePrivacyBlur(); return; }
    if (mod && e.shiftKey && e.key.toLowerCase() === "u" && state.activeThreadKey) { e.preventDefault(); toggleThreadUnread(state.activeThreadKey); return; }
    if (mod && e.shiftKey && e.key.toLowerCase() === "m" && state.activeThreadKey) {
      e.preventDefault();
      if (state.threadMeta.muted[state.activeThreadKey]) delete state.threadMeta.muted[state.activeThreadKey];
      else state.threadMeta.muted[state.activeThreadKey] = true;
      saveThreadMeta(state.threadMeta);
      toast(state.threadMeta.muted[state.activeThreadKey] ? "Chat muted" : "Chat unmuted");
      return;
    }
    if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "b" && !inEditable) { e.preventDefault(); state.prefs.sidebarCollapsed = !state.prefs.sidebarCollapsed; savePrefs(state.prefs); applyPrefsToDom(); return; }
    if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "n") { e.preventDefault(); createNewAdminThread(); return; }
    if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "p") { e.preventDefault(); openProfileModal(); return; }
    if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "t") { e.preventDefault(); openHub("themes"); return; }
    if (mod && /^[1-9]$/.test(e.key)) {
      const keys = getVisibleThreadKeys().sort((a, b) => {
        const am = getThreadMessages(a), bm = getThreadMessages(b);
        return (bm[bm.length - 1]?.ts || 0) - (am[am.length - 1]?.ts || 0);
      });
      const target = keys[Number(e.key) - 1];
      if (target) { e.preventDefault(); selectThread(target); return; }
    }

    // Discord Chat Navigation Hotkeys
    if (!overlayOpen && e.altKey && e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      jumpUnreadThread(e.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (!overlayOpen && e.shiftKey && e.key === "PageUp") {
      e.preventDefault();
      jumpToOldestUnread();
      return;
    }

    // Discord Message Focus Navigation (Alt + Up / Down)
    if (!overlayOpen && e.altKey && !e.shiftKey && !mod && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      focusKbMessage(e.key === "ArrowUp" ? -1 : 1);
      return;
    }

    // Keyboard Message Focus Single-Key Actions (E edit, R reply, Backspace/Delete unsend, + react, P pin, C copy, F forward, Alt+Enter unread)
    if (!overlayOpen && !inEditable && state.kbFocusedMsgId && state.activeThreadKey) {
      const m = state.messagesByThread.get(state.activeThreadKey)?.get(state.kbFocusedMsgId);
      if (m) {
        if (e.key === "ArrowUp") { e.preventDefault(); focusKbMessage(-1); return; }
        if (e.key === "ArrowDown") { e.preventDefault(); focusKbMessage(1); return; }
        if (e.key.toLowerCase() === "e" && !mod && m.fromPk === activeIdentity().pk && m.text) { e.preventDefault(); startEditMessage(m); return; }
        if (e.key.toLowerCase() === "r" && !mod) { e.preventDefault(); clearKbFocus(); triggerReplyToMessage(m); return; }
        if ((e.key === "Backspace" || e.key === "Delete") && m.fromPk === activeIdentity().pk) { e.preventDefault(); unsendMessage(m.id, { offerUndo: true }); return; }
        if (e.key.toLowerCase() === "p" && !mod) { e.preventDefault(); pinMessageInThread(state.activeThreadKey, m); return; }
        if (e.key.toLowerCase() === "c" && !mod && m.text) { e.preventDefault(); copyText(m.text, "Message copied"); return; }
        if (e.key.toLowerCase() === "f" && !mod) { e.preventDefault(); openForwardModal(m); return; }
        if (e.key === "+" || e.key === "=") {
          e.preventDefault();
          const rect = dom.nodes.get(m.id)?.getBoundingClientRect();
          if (rect) {
            showContextMenu(rect.left + 20, rect.top, `<div class="pop-emoji-bar">${QUICK_REACTIONS.map((em) => `<button type="button" data-pick-em="${em}">${em}</button>`).join("")}</div>`, (pop) => {
              pop.querySelectorAll("[data-pick-em]").forEach((b) => b.addEventListener("click", () => { hidePopover(); sendReaction(m.id, b.dataset.pickEm); }));
            });
          }
          return;
        }
        if (e.altKey && e.key === "Enter") { e.preventDefault(); markUnreadFromMessage(state.activeThreadKey, m); return; }
      }
    }

    // Friend's Power Shortcuts: Shift + Backspace deletes selected messages OR pops ONE last sent message (never key-repeat!)
    if (!overlayOpen && !inEditable && state.chatView === "chat" && e.key === "Backspace" && e.shiftKey && !mod && !e.altKey) {
      e.preventDefault();
      if (e.repeat) return;
      if (state.selectedMsgIds.size > 0) bulkDeleteSelected();
      else deleteLastOwnMessage();
      return;
    }
    if (!overlayOpen && !inEditable && state.chatView === "chat" && (e.key === "Backspace" || e.key === "Delete") && state.selectedMsgIds.size > 0) {
      e.preventDefault();
      if (e.repeat) return;
      bulkDeleteSelected();
      return;
    }

    // Global Up-Arrow to Edit Last Own Message (works EVEN IF composer isn't focused!)
    if (!overlayOpen && !inEditable && state.chatView === "chat" && e.key === "ArrowUp" && !mod && !e.altKey && !input.value.trim()) {
      if (editPreviousOwnMessage()) { e.preventDefault(); return; }
    }

    // Type-Anywhere Auto-Focus: press any printable key without clicking the chat box!
    if (
      !mod && !e.altKey && e.key.length === 1 && state.chatView === "chat" &&
      !overlayOpen && !state.inchatOpen && !state.emojiOpen && !inEditable
    ) {
      clearKbFocus();
      input.focus();
    }
  });

  // Sandboxed Collaborative Code Workspace console bridge
  window.addEventListener("message", (e) => {
    if (!e.data || !e.data.__msgCodeConsole) return;
    state.codeConsoleLines.push({ level: String(e.data.level || "log"), text: String(e.data.text || "").slice(0, 400) });
    if (state.codeConsoleLines.length > 60) state.codeConsoleLines.shift();
    if (state.chatView === "code") renderCodeConsole();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      if (state.activeThreadKey && isNearBottom()) markThreadRead(state.activeThreadKey, true);
      checkForAppUpdate();
    } else {
      flushLocalCacheNow();
    }
  });
  window.addEventListener("pagehide", flushLocalCacheNow);
  window.addEventListener("online", () => { pool.reconnectNow(); checkForAppUpdate(); });
  window.addEventListener("beforeunload", () => {
    flushLocalCacheNow();
    if (state.callState.status !== "idle") callMgr.endCall(true);
  });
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
  for (const grp of Object.values(getGroupsMap())) {
    if (grp?.id) ensureGroupThread(grp);
  }
  // WhatsApp Web style: NEVER auto-open a random chat on reload unless a deep link (#u/, #g/, #admin/) is opened!
  state.activeThreadKey = null;

  parseInitialHash();

  pool.onStatus((s) => {
    state.relayStatus = s;
    renderTopbar();
    renderFooter();
    if (state.hubOpen && state.hubTab === "relays") renderHubItems();
    if (s.connected > 0 && state.retryOutbox.size > 0) flushRetryOutbox();
  });

  pool.connect();
  setupSubscriptions();
  renderAll();

  collectVisitorMeta().then((meta) => { state.visitorMeta = meta; });

  pool.waitForAnyConnection(4000).then(() => broadcastLobbyPresence());
  setInterval(() => {
    if (document.visibilityState !== "visible") return;
    broadcastLobbyPresence();
    if (state.activeThreadKey) sendThreadEphemeral(state.activeThreadKey, { type: "ping" });
  }, 18000);

  // Periodic light refresh (signature-diffed, NEVER flickers!)
  setInterval(() => {
    renderSidebar();
    renderOnlineAndFriends();
    renderTopbar();
  }, 15000);

  // Auto-update version checker (fast peer-triggered & polling — zero hard reloads needed!)
  setTimeout(checkForAppUpdate, 4000);
  setInterval(checkForAppUpdate, 20000);

  // If user has >= 3 hidden ("Delete for Me") messages (e.g. after accidental bulk delete), offer 1-click recovery!
  const hiddenCount = Object.keys(state.threadMeta.deletedForMe || {}).length;
  if (hiddenCount >= 3) {
    setTimeout(() => {
      toast(`${hiddenCount} hidden messages found`, 9000, {
        actionLabel: "Recover",
        onAction: () => openMessageRecoveryModal()
      });
    }, 1800);
  }
}

init();
