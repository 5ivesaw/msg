// Local session persistence, portable accounts, friends, saved messages, themes, and image compression

import { generateKeypair, randomId } from "./crypto.js?v=3004";

const KEYS = {
  guest: "5msg_guest_v2",
  legacyGuest: "5msg_guest_v1",
  adminRemember: "5msg_admin_session_v1",
  prefs: "5msg_prefs_v2",
  threadMeta: "5msg_thread_meta_v2",
  cache: "5msg_cache_v2",
  orderSeq: "5msg_order_v3"
};

export const THEMES = [
  { id: "obsidian", name: "Obsidian Mist", sub: "Default · Slate glass", swatch: "#6d8dff" },
  { id: "claude", name: "Claude Warm", sub: "Charcoal & terracotta", swatch: "#d97757" },
  { id: "emerald", name: "Emerald Noir", sub: "Deep pine & mint", swatch: "#10b981" },
  { id: "amethyst", name: "Amethyst Dusk", sub: "Midnight violet glow", swatch: "#9b8afb" },
  { id: "pitch", name: "Pure Pitch", sub: "OLED monochrome", swatch: "#e5e7eb" },
  { id: "daylight", name: "Daylight Frost", sub: "Clean light slate", swatch: "#3b82f6" }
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
          friends: {},         // pk -> { pk, name, addedAt }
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
    notifyDiscord: true,
    enterToSend: true,
    stealthTitle: false,
    privacyBlur: false,
    invisible: false,
    sidebarCollapsed: false,
    railCollapsed: false,
    adminName: "5ivesaw",
    adminBio: "Owner · Direct E2EE",
    adminAvatarType: "monogram",
    adminAvatarColor: "#6d8dff",
    adminAvatarEmoji: "",
    adminAvatarUrl: "",
    adminAvatarData: "",
    adminFriends: {}
  };
  try {
    const raw = localStorage.getItem(KEYS.prefs);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    if (!THEMES.some((t) => t.id === parsed.theme)) parsed.theme = "obsidian";
    return { ...defaults, ...parsed };
  } catch {
    return defaults;
  }
}

export function savePrefs(prefs) {
  try { localStorage.setItem(KEYS.prefs, JSON.stringify(prefs)); } catch {}
}

export function loadThreadMeta() {
  try {
    const raw = localStorage.getItem(KEYS.threadMeta);
    return raw
      ? { pinned: {}, pinnedMsgs: {}, titles: {}, muted: {}, hidden: {}, lastRead: {}, ...JSON.parse(raw) }
      : { pinned: {}, pinnedMsgs: {}, titles: {}, muted: {}, hidden: {}, lastRead: {} };
  } catch {
    return { pinned: {}, pinnedMsgs: {}, titles: {}, muted: {}, hidden: {}, lastRead: {} };
  }
}

export function saveThreadMeta(meta) {
  try { localStorage.setItem(KEYS.threadMeta, JSON.stringify(meta)); } catch {}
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
    const str = JSON.stringify(obj);
    if (str.length < 2_500_000) localStorage.setItem(KEYS.cache, str);
  } catch {}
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
