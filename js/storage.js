// Local session persistence, portable accounts, friends, saved messages, themes, and image compression

import { generateKeypair, randomId } from "./crypto.js?v=3009";

const KEYS = {
  guest: "5msg_guest_v2",
  legacyGuest: "5msg_guest_v1",
  adminRemember: "5msg_admin_session_v1",
  prefs: "5msg_prefs_v2",
  legacyPrefs: "5msg_prefs_v1",
  threadMeta: "5msg_thread_meta_v2",
  cache: "5msg_cache_v2",
  orderSeq: "5msg_order_v3",
  customStickers: "5msg_stickers_v1",
  trash: "5msg_trash_v1"
};

function readUiCookie() {
  try {
    const match = document.cookie.match(/(?:^|;\s*)5msg_ui=([^;]+)/);
    return match ? JSON.parse(decodeURIComponent(match[1])) : null;
  } catch { return null; }
}

function writeUiCookie(prefs) {
  try {
    const slim = {
      theme: prefs.theme || "obsidian",
      density: prefs.density || "bubbles",
      sound: prefs.sound || "chime",
      soundPack: prefs.soundPack || "auto",
      privacyBlur: !!prefs.privacyBlur,
      stealthTitle: !!prefs.stealthTitle,
      enterToSend: prefs.enterToSend !== false,
      notifyDiscord: prefs.notifyDiscord !== false,
      silentDefault: !!prefs.silentDefault,
      minimalMode: !!prefs.minimalMode,
      invisible: !!prefs.invisible,
      sidebarCollapsed: !!prefs.sidebarCollapsed,
      prefsUpdatedAt: prefs.prefsUpdatedAt || Date.now()
    };
    document.cookie = `5msg_ui=${encodeURIComponent(JSON.stringify(slim))}; max-age=31536000; path=/; SameSite=Lax`;
  } catch {}
}

export function loadCustomStickers() {
  try {
    const raw = localStorage.getItem(KEYS.customStickers);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

export function saveCustomStickers(list) {
  try {
    localStorage.setItem(KEYS.customStickers, JSON.stringify((list || []).slice(0, 24)));
  } catch {}
}

export function loadTrashLog() {
  try {
    const raw = localStorage.getItem(KEYS.trash);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

export function saveTrashLog(list) {
  try {
    localStorage.setItem(KEYS.trash, JSON.stringify((list || []).slice(0, 250)));
  } catch {}
}

export function appendTrashSnapshot(msgObj) {
  if (!msgObj || !msgObj.id || msgObj.unsent) return;
  const list = loadTrashLog().filter((x) => x.id !== msgObj.id);
  list.unshift({
    id: msgObj.id,
    threadKey: msgObj.threadKey,
    fromPk: msgObj.fromPk,
    senderName: msgObj.senderName || "",
    text: msgObj.text || "",
    gif: msgObj.gif || null,
    sticker: msgObj.sticker || null,
    game: msgObj.game || null,
    media: msgObj.media && !msgObj.media.inlineData ? msgObj.media : null,
    replyTo: msgObj.replyTo || null,
    ts: msgObj.ts || Date.now(),
    deletedAt: Date.now()
  });
  saveTrashLog(list);
}

export const THEMES = [
  { id: "obsidian", name: "Tokyo Night", sub: "Official folke/tokyonight", swatch: "#7aa2f7" },
  { id: "claude", name: "Claude Warm", sub: "Charcoal & terracotta", swatch: "#da7756" },
  { id: "catppuccin", name: "Catppuccin Mocha", sub: "Official catppuccin/palette", swatch: "#89b4fa" },
  { id: "nord", name: "Nord", sub: "Official nordtheme/nord", swatch: "#88c0d0" },
  { id: "gruvbox", name: "Gruvbox Dark", sub: "Official morhetz/gruvbox", swatch: "#fe8019" },
  { id: "sketch", name: "Sketch Ink", sub: "Minimal · Oreo Doodle icons", swatch: "#e5e7eb" },
  { id: "paper", name: "Paper Sketch", sub: "Warm paper · Doodle icons", swatch: "#27272a" },
  { id: "pitch", name: "OLED Pitch", sub: "True #000000 black", swatch: "#f4f4f6" },
  { id: "daylight", name: "Catppuccin Latte", sub: "Soft eye-friendly light", swatch: "#1e66f5" }
];

export const AVATAR_COLORS = [
  "#6d8dff", "#d97757", "#10b981", "#9b8afb", "#38bdf8",
  "#e0a458", "#ec6f9e", "#5aa6b8", "#e06c75", "#7f8c9f"
];

export const AVATAR_EMOJIS = [
  "🦊", "⚡", "🌙", "☕", "🎧", "🔥", "🎮", "🐈",
  "🛸", "🌿", "🎲", "💎", "👻", "🦉", "🌊", "⭐"
];

const ADJ = ["quiet", "swift", "slate", "amber", "lunar", "mist", "velvet", "cobalt", "drift", "ember", "frost", "echo"];
const NOUN = ["fox", "owl", "spark", "ghost", "wolf", "comet", "raven", "lynx", "pulse", "kestrel", "ridge", "harbor"];

export function randomGuestAlias() {
  const a = ADJ[Math.floor(Math.random() * ADJ.length)];
  const n = NOUN[Math.floor(Math.random() * NOUN.length)];
  const num = Math.floor(10 + Math.random() * 89);
  return `${a}-${n}-${num}`;
}

export function loadGuestSession() {
  try {
    const raw = localStorage.getItem(KEYS.guest) || localStorage.getItem(KEYS.legacyGuest);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.sk && parsed?.pk) {
        const upgraded = {
          accountType: "anon", // "anon" | "account"
          accountUsername: "",
          bio: "",
          bannerColor: "",
          bannerData: "",
          friends: {},         // pk -> { pk, name, addedAt }
          groups: {},          // groupId -> { id, name, key, createdBy, members, createdAt }
          savedMessages: [],   // [{ id, threadKey, author, text, ts, savedAt }]
          dmPeers: [],         // [pk, ...]
          ...parsed
        };
        if (!Array.isArray(upgraded.threads) || !upgraded.threads.length) {
          upgraded.threads = [{ id: "t-" + randomId(8), title: "Direct with 5ivesaw", createdAt: Date.now() }];
        }
        if (!upgraded.activeThreadId) upgraded.activeThreadId = upgraded.threads[0].id;
        return upgraded;
      }
    }
  } catch {}

  const kp = generateKeypair();
  const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
  const session = {
    sk: kp.sk,
    pk: kp.pk,
    accountType: "anon",
    accountUsername: "",
    name: "",
    bio: "",
    bannerColor: "",
    bannerData: "",
    groups: {},
    defaultAlias: randomGuestAlias(),
    avatarType: "monogram",
    avatarColor: color,
    avatarEmoji: "",
    avatarUrl: "",
    avatarData: "",
    customized: false,
    resumeCode: "",
    friends: {},
    savedMessages: [],
    dmPeers: [],
    threads: [
      { id: "t-" + randomId(8), title: "New conversation", createdAt: Date.now() }
    ],
    activeThreadId: null
  };
  session.activeThreadId = session.threads[0].id;
  saveGuestSession(session);
  return session;
}

export function saveGuestSession(session) {
  try { localStorage.setItem(KEYS.guest, JSON.stringify(session)); } catch {}
}

export function wipeGuestSession() {
  try {
    localStorage.removeItem(KEYS.guest);
    localStorage.removeItem(KEYS.legacyGuest);
    localStorage.removeItem(KEYS.cache);
    sessionStorage.clear();
  } catch {}
}

export function getEffectiveAvatar(profile) {
  if (!profile) return { kind: "monogram", value: "A", color: "#6d8dff" };
  if (profile.avatarType === "upload" && profile.avatarData) {
    return { kind: "img", value: profile.avatarData };
  }
  if (profile.avatarType === "url" && profile.avatarUrl && /^https?:\/\//i.test(profile.avatarUrl)) {
    return { kind: "img", value: profile.avatarUrl };
  }
  if (profile.avatarType === "emoji" && profile.avatarEmoji) {
    return { kind: "emoji", value: profile.avatarEmoji, color: profile.avatarColor || "#1f2430" };
  }
  const label = (profile.name || profile.defaultAlias || "A").trim();
  return {
    kind: "monogram",
    value: (label[0] || "A").toUpperCase(),
    color: profile.avatarColor || "#6d8dff"
  };
}

export function serializeAvatarForNetwork(profile) {
  if (!profile) return null;
  if (profile.avatarType === "upload" && profile.avatarData) return profile.avatarData;
  if (profile.avatarType === "url" && profile.avatarUrl && /^https?:\/\//i.test(profile.avatarUrl)) return profile.avatarUrl;
  if (profile.avatarType === "emoji" && profile.avatarEmoji) return `emoji:${profile.avatarEmoji}|${profile.avatarColor || "#1f2430"}`;
  return `mono:${profile.avatarColor || "#6d8dff"}`;
}

export function parseNetworkAvatar(avatarStr, name = "A") {
  if (!avatarStr) {
    return { kind: "monogram", value: (name[0] || "A").toUpperCase(), color: colorFromString(name) };
  }
  if (avatarStr.startsWith("data:image/") || /^https?:\/\//i.test(avatarStr)) {
    return { kind: "img", value: avatarStr };
  }
  if (avatarStr.startsWith("emoji:")) {
    const [emo, color] = avatarStr.slice(6).split("|");
    return { kind: "emoji", value: emo || "A", color: color || "#1f2430" };
  }
  if (avatarStr.startsWith("mono:")) {
    return { kind: "monogram", value: (name[0] || "A").toUpperCase(), color: avatarStr.slice(5) || "#6d8dff" };
  }
  return { kind: "monogram", value: (name[0] || "A").toUpperCase(), color: colorFromString(name) };
}

export function colorFromString(str) {
  let h = 0;
  const s = String(str || "anon");
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

export function loadPrefs() {
  const defaults = {
    theme: "obsidian",
    density: "bubbles",   // "bubbles" | "compact"
    sound: "chime",
    soundPack: "auto",    // "auto" | "studio" | "element" | "christmas" | "minimal"
    notifyDiscord: true,
    enterToSend: true,
    silentDefault: false, // LINE Labs: default to silent messages
    minimalMode: false,   // Ultra-minimal distraction-free mode
    stealthTitle: false,
    privacyBlur: false,
    invisible: false,
    sidebarCollapsed: false,
    railCollapsed: false,
    prefsUpdatedAt: 0,
    adminName: "5ivesaw",
    adminBio: "Owner · Direct E2EE",
    adminBannerColor: "",
    adminBannerData: "",
    adminAvatarType: "monogram",
    adminAvatarColor: "#6d8dff",
    adminAvatarEmoji: "",
    adminAvatarUrl: "",
    adminAvatarData: "",
    adminFriends: {},
    adminGroups: {}
  };
  let lsParsed = null;
  try {
    const raw = localStorage.getItem(KEYS.prefs) || localStorage.getItem(KEYS.legacyPrefs);
    if (raw) lsParsed = JSON.parse(raw);
  } catch {}
  const ckParsed = readUiCookie();
  // Merge cookie backup + localStorage (newest timestamp wins if both exist!)
  let merged = { ...defaults };
  if (ckParsed && lsParsed) {
    const useCookie = (ckParsed.prefsUpdatedAt || 0) > (lsParsed.prefsUpdatedAt || 0);
    merged = useCookie ? { ...defaults, ...lsParsed, ...ckParsed } : { ...defaults, ...ckParsed, ...lsParsed };
  } else if (lsParsed) {
    merged = { ...defaults, ...lsParsed };
  } else if (ckParsed) {
    merged = { ...defaults, ...ckParsed };
  }
  if (!THEMES.some((t) => t.id === merged.theme)) merged.theme = "obsidian";
  return merged;
}

export function savePrefs(prefs) {
  prefs.prefsUpdatedAt = Date.now();
  writeUiCookie(prefs);
  const str = JSON.stringify(prefs);
  try {
    localStorage.setItem(KEYS.prefs, str);
  } catch {
    // QuotaExceededError recovery: evict heavy message cache first so user settings NEVER fail to save!
    try {
      localStorage.removeItem(KEYS.cache);
      localStorage.setItem(KEYS.prefs, str);
    } catch {}
  }
}

export function loadThreadMeta() {
  const empty = { pinned: {}, pinnedMsgs: {}, titles: {}, muted: {}, hidden: {}, deletedForMe: {}, lastRead: {} };
  try {
    const raw = localStorage.getItem(KEYS.threadMeta);
    return raw ? { ...empty, ...JSON.parse(raw) } : empty;
  } catch {
    return empty;
  }
}

export function saveThreadMeta(meta) {
  const str = JSON.stringify(meta);
  try {
    localStorage.setItem(KEYS.threadMeta, str);
  } catch {
    try {
      localStorage.removeItem(KEYS.cache);
      localStorage.setItem(KEYS.threadMeta, str);
    } catch {}
  }
}

export function loadRememberedAdmin() {
  try {
    const raw = localStorage.getItem(KEYS.adminRemember);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.sk && parsed?.pk ? parsed : null;
  } catch {
    return null;
  }
}

export function saveRememberedAdmin(kp) {
  try {
    if (!kp) localStorage.removeItem(KEYS.adminRemember);
    else localStorage.setItem(KEYS.adminRemember, JSON.stringify(kp));
  } catch {}
}

export function loadMessageCache() {
  try {
    const raw = localStorage.getItem(KEYS.cache);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function saveMessageCache(obj) {
  try {
    // Smart storage-friendly compaction: strip heavy inline base64 blobs & redundant fields!
    const light = {};
    for (const [k, list] of Object.entries(obj || {})) {
      light[k] = list.slice(-90).map((m) => {
        const slim = {
          id: m.id, threadKey: m.threadKey, fromPk: m.fromPk,
          isAdmin: m.isAdmin || undefined, senderName: m.senderName,
          text: m.text || "", ts: m.ts, seq: m.seq,
          unsent: m.unsent || undefined, unsentBy: m.unsentBy || undefined,
          silent: m.silent || undefined, editedAt: m.editedAt || undefined,
          replyTo: m.replyTo || undefined, gif: m.gif || undefined,
          sticker: m.sticker || undefined, game: m.game || undefined,
          status: m.status === "failed" ? "failed" : "delivered"
        };
        if (m.media) {
          slim.media = (m.media.inlineData && m.media.inlineData.length > 10000)
            ? { ...m.media, inlineData: undefined }
            : m.media;
        }
        return slim;
      });
    }
    const str = JSON.stringify(light);
    if (str.length < 1_200_000) localStorage.setItem(KEYS.cache, str);
  } catch {}
}

export function getLocalStorageUsageKb() {
  try {
    let bytes = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith("5msg_")) bytes += (k.length + (localStorage.getItem(k) || "").length) * 2;
    }
    return Math.round(bytes / 1024);
  } catch { return 0; }
}

export function loadOrderSeqMap() {
  try {
    const raw = localStorage.getItem(KEYS.orderSeq);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function saveOrderSeqMap(mapObj) {
  try {
    const str = JSON.stringify(mapObj);
    if (str.length < 800_000) localStorage.setItem(KEYS.orderSeq, str);
  } catch {}
}

// Adaptive image compression using offscreen canvas (preserves GIFs by bypassing canvas!)
export async function compressImageFile(file, { maxDim = 1100, maxBytes = 42000, square = false } = {}) {
  const bitmap = await createImageBitmap(file);
  const w = bitmap.width;
  const h = bitmap.height;

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");

  const encode = (dim, quality, mime) => {
    if (square) {
      const size = Math.min(dim, Math.min(w, h));
      canvas.width = size;
      canvas.height = size;
      const side = Math.min(w, h);
      ctx.clearRect(0, 0, size, size);
      ctx.drawImage(bitmap, (w - side) / 2, (h - side) / 2, side, side, 0, 0, size, size);
    } else {
      const scale = Math.min(1, dim / Math.max(w, h));
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    }
    return canvas.toDataURL(mime, quality);
  };

  const tries = [
    [maxDim, 0.8, "image/webp"],
    [maxDim, 0.65, "image/webp"],
    [Math.round(maxDim * 0.78), 0.58, "image/webp"],
    [Math.round(maxDim * 0.58), 0.54, "image/webp"],
    [Math.round(maxDim * 0.42), 0.5, "image/jpeg"]
  ];

  let out = "";
  for (const [dim, q, mime] of tries) {
    out = encode(dim, q, mime);
    if (out.length <= maxBytes) break;
  }
  bitmap.close?.();
  return out;
}
