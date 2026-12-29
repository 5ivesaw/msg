// Real External GIF & Sticker Provider Engine (ZERO handmade SVGs!)
// Powered by live GIPHY GIFs API, GIPHY Stickers & Animated Text API,
// Google Noto Animated Emoji Stickers (881 real animated WebPs), Custom Uploads, and 6-Layer Collage!

const GIPHY_API = "https://api.giphy.com/v1";
const GIPHY_KEY = "GlVGYHkr3WSBnllca54iNt0yFbjz7L65";
const NOTO_API_URL = "https://googlefonts.github.io/noto-emoji-animation/data/api.json";

export const GIF_CATEGORIES = [
  { id: "trending", label: "Trending", query: "" },
  { id: "reactions", label: "Reactions", query: "reaction" },
  { id: "memes", label: "Memes", query: "meme" },
  { id: "anime", label: "Anime", query: "anime" },
  { id: "gaming", label: "Gaming", query: "gaming" },
  { id: "cats", label: "Cats", query: "cat" },
  { id: "laugh", label: "LOL", query: "laughing" },
  { id: "cry", label: "Sad", query: "crying" },
  { id: "hype", label: "Hype", query: "hype dance" }
];

export const STICKER_CATEGORIES = [
  { id: "trending", label: "Trending", source: "giphy", query: "" },
  { id: "reactions", label: "Reactions", source: "giphy", query: "reaction" },
  { id: "memes", label: "Memes", source: "giphy", query: "meme" },
  { id: "anime", label: "Anime", source: "giphy", query: "anime" },
  { id: "gaming", label: "Gaming", source: "giphy", query: "gaming" },
  { id: "text", label: "Text", source: "giphy_text", query: "" },
  { id: "noto", label: "Animated", source: "noto", query: "" },
  { id: "custom", label: "Custom", source: "custom", query: "" }
];

// Curated instant-access Google Noto Animated WebP stickers (real official Google animated WebPs,
// zero rate limits) used for 0ms Sticker Autosuggest & instant fallback!
const NOTO_INSTANT = [
  { cp: "1f62d", name: "Crying", kw: ["sob", "cry", "sad", "pain", "crying", "tear"] },
  { cp: "1f602", name: "Laughing", kw: ["lol", "lmao", "haha", "funny", "rofl", "dead"] },
  { cp: "1f525", name: "Fire", kw: ["fire", "lit", "hot", "goated", "peak", "insane"] },
  { cp: "1f480", name: "Skull", kw: ["skull", "dead", "ded", "rip", "bruh", "cooked"] },
  { cp: "1f44d", name: "Thumbs Up", kw: ["ok", "okay", "bet", "yes", "nice", "good", "sure"] },
  { cp: "2764_fe0f", name: "Heart", kw: ["love", "heart", "ily", "ty", "thanks", "thx"] },
  { cp: "1f92f", name: "Mind Blown", kw: ["wtf", "omg", "wow", "crazy", "what", "whoa"] },
  { cp: "1f60e", name: "Cool", kw: ["cool", "chill", "ez", "gg", "win", "boss"] },
  { cp: "1f440", name: "Eyes", kw: ["sus", "wait", "fr", "really", "hmm", "look", "yo"] },
  { cp: "1f64f", name: "Please", kw: ["pls", "please", "pray", "sorry", "ty", "thanks"] },
  { cp: "1f389", name: "Party", kw: ["hype", "gg", "win", "party", "lessgo", "yay"] },
  { cp: "1f4af", name: "100", kw: ["fr", "real", "facts", "100", "true", "goat"] },
  { cp: "1f631", name: "Shocked", kw: ["bro", "bruh", "wtf", "no", "nope", "scared"] },
  { cp: "1f97a", name: "Pleading", kw: ["pls", "please", "sad", "cute", "sorry"] },
  { cp: "1f608", name: "Evil Smile", kw: ["hehe", "evil", "sneak", "troll", "sus"] },
  { cp: "1f4a9", name: "Poop", kw: ["shit", "poop", "crap", "trash", "bad"] }
].map((n) => ({
  id: `noto:${n.cp}`,
  title: n.name,
  keywords: n.kw,
  thumb: `https://fonts.gstatic.com/s/e/notoemoji/latest/${n.cp}/512.webp`,
  url: `https://fonts.gstatic.com/s/e/notoemoji/latest/${n.cp}/512.webp`,
  w: 200,
  h: 200,
  provider: "noto"
}));

const apiCache = new Map();
let notoCatalogPromise = null;
let notoCatalogItems = null;

function cacheGet(key) {
  const hit = apiCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > 5 * 60_000) { apiCache.delete(key); return null; }
  return hit.items;
}
function cacheSet(key, items) {
  if (apiCache.size > 60) {
    const first = apiCache.keys().next().value;
    if (first) apiCache.delete(first);
  }
  apiCache.set(key, { at: Date.now(), items });
}

export function isSafeStickerUrl(url) {
  if (typeof url !== "string" || !url) return false;
  if (url.startsWith("data:image/")) return true;
  try {
    const u = new URL(url);
    return u.protocol === "https:";
  } catch {
    return false;
  }
}

function mapGiphyItem(raw, kind) {
  const im = raw?.images || {};
  const fw = im.fixed_width || {};
  const fws = im.fixed_width_small || {};
  const fh = im.fixed_height || {};
  const orig = im.original || {};
  const dm = im.downsized_medium || {};

  // Fast animated WebP preferred (small, crisp, native alpha for stickers!)
  const thumb = kind === "sticker"
    ? (fws.webp || fw.webp || fws.url || fw.url || orig.url || "")
    : (fw.webp || fh.webp || fw.url || dm.url || orig.url || "");
  const url = kind === "sticker"
    ? (fw.webp || orig.webp || fw.url || orig.url || thumb)
    : (orig.webp && Number(orig.webp_size || 0) < 1_600_000 ? orig.webp : (fh.webp || fw.webp || dm.url || orig.url || thumb));

  if (!url) return null;
  const w = Number(fw.width || orig.width || 200) || 200;
  const h = Number(fw.height || orig.height || 200) || 200;
  return {
    id: `giphy:${raw.id}`,
    title: String(raw.title || (kind === "gif" ? "GIF" : "Sticker")).replace(/\s+(GIF|Sticker)$/i, "").trim() || (kind === "gif" ? "GIF" : "Sticker"),
    thumb,
    url,
    w,
    h,
    provider: "giphy"
  };
}

export async function fetchGifs(query = "", limit = 24) {
  const q = String(query || "").trim();
  const key = `gif:${q.toLowerCase()}`;
  const cached = cacheGet(key);
  if (cached) return cached;

  const endpoint = q
    ? `${GIPHY_API}/gifs/search?api_key=${GIPHY_KEY}&q=${encodeURIComponent(q)}&limit=${limit}&rating=pg-13&lang=en`
    : `${GIPHY_API}/gifs/trending?api_key=${GIPHY_KEY}&limit=${limit}&rating=pg-13`;

  const res = await fetch(endpoint);
  if (!res.ok) throw new Error(`GIPHY HTTP ${res.status}`);
  const json = await res.json();
  const items = (json?.data || []).map((r) => mapGiphyItem(r, "gif")).filter(Boolean);
  cacheSet(key, items);
  return items;
}

export async function fetchGiphyStickers(query = "", { textOnly = false, limit = 24 } = {}) {
  const q = String(query || "").trim();
  const kind = textOnly ? "text" : "stickers";
  const key = `stk:${kind}:${q.toLowerCase()}`;
  const cached = cacheGet(key);
  if (cached) return cached;

  const endpoint = q
    ? `${GIPHY_API}/${kind}/search?api_key=${GIPHY_KEY}&q=${encodeURIComponent(q)}&limit=${limit}&rating=pg-13&lang=en`
    : `${GIPHY_API}/${kind}/trending?api_key=${GIPHY_KEY}&limit=${limit}&rating=pg-13`;

  const res = await fetch(endpoint);
  if (!res.ok) throw new Error(`GIPHY HTTP ${res.status}`);
  const json = await res.json();
  const items = (json?.data || []).map((r) => mapGiphyItem(r, "sticker")).filter(Boolean);
  cacheSet(key, items);
  return items;
}

export async function fetchNotoAnimatedStickers(query = "", limit = 48) {
  if (!notoCatalogItems) {
    if (!notoCatalogPromise) {
      notoCatalogPromise = fetch(NOTO_API_URL)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          const icons = Array.isArray(d?.icons) ? d.icons : [];
          notoCatalogItems = icons
            .sort((a, b) => (b.popularity || 0) - (a.popularity || 0))
            .map((ic) => {
              const tags = (ic.tags || []).map((t) => String(t).replace(/:/g, "").replace(/[-_]/g, " "));
              const label = tags[0] || ic.codepoint;
              const url = `https://fonts.gstatic.com/s/e/notoemoji/latest/${ic.codepoint}/512.webp`;
              return {
                id: `noto:${ic.codepoint}`,
                title: label,
                searchStr: `${label} ${tags.join(" ")} ${(ic.categories || []).join(" ")}`.toLowerCase(),
                thumb: url,
                url,
                w: 200,
                h: 200,
                provider: "noto"
              };
            });
          return notoCatalogItems;
        })
        .catch(() => NOTO_INSTANT);
    }
    await notoCatalogPromise;
  }

  const list = notoCatalogItems || NOTO_INSTANT;
  const q = String(query || "").trim().toLowerCase();
  if (!q) return list.slice(0, limit);
  return list.filter((it) => (it.searchStr || it.title.toLowerCase()).includes(q)).slice(0, limit);
}

// Fast 0ms autosuggest while typing: real Google Noto animated WebP stickers + user custom stickers!
export function suggestStickersForText(text, customStickers = [], limit = 6) {
  const clean = String(text || "").trim().toLowerCase();
  if (!clean || clean.length > 26) return [];
  const words = clean.split(/\s+/);
  const last = words[words.length - 1];
  if (!last || last.length < 2) return [];

  const hits = [];
  for (const s of NOTO_INSTANT) {
    if (s.keywords.some((k) => k === last || (last.length >= 2 && k.startsWith(last))) || s.title.toLowerCase().startsWith(last)) {
      hits.push(s);
    }
  }
  for (const c of customStickers) {
    if ((c.name || "").toLowerCase().includes(last)) {
      hits.push({ id: c.id, title: c.name || "Sticker", url: c.dataUrl, thumb: c.dataUrl, dataUrl: c.dataUrl, provider: "custom" });
    }
  }
  return hits.slice(0, limit);
}

function escAttr(s) {
  return String(s || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function renderStickerImgHtml(itemOrUrl, customStickers = [], fallbackUrl = "") {
  let src = "";
  let title = "Sticker";
  if (typeof itemOrUrl === "string") {
    if (isSafeStickerUrl(itemOrUrl)) src = itemOrUrl;
    else {
      const custom = customStickers.find((c) => c.id === itemOrUrl);
      src = custom?.dataUrl || fallbackUrl || "";
      title = custom?.name || "Sticker";
    }
  } else if (itemOrUrl && typeof itemOrUrl === "object") {
    title = itemOrUrl.title || itemOrUrl.name || "Sticker";
    const candidate = itemOrUrl.url || itemOrUrl.dataUrl || itemOrUrl.thumb || fallbackUrl || "";
    if (isSafeStickerUrl(candidate)) src = candidate;
    else if (itemOrUrl.id) {
      const custom = customStickers.find((c) => c.id === itemOrUrl.id);
      if (custom?.dataUrl) src = custom.dataUrl;
    }
  }
  if (isSafeStickerUrl(src)) {
    return `<img class="stk-img" src="${escAttr(src)}" alt="${escAttr(title)}" loading="lazy" decoding="async" />`;
  }
  return `<div class="stk-fallback">${escAttr(title)}</div>`;
}

// Render either a single real animated/static sticker OR a 2–6 layer Sticker Collage cleanly in chat!
export function renderStickerPayloadHtml(stickerPayload, customStickers = []) {
  if (!stickerPayload) return "";
  if (stickerPayload.mode === "collage" && Array.isArray(stickerPayload.layers) && stickerPayload.layers.length) {
    const layersHtml = stickerPayload.layers.slice(0, 6).map((l) => {
      const x = Math.max(0, Math.min(100, Number(l.x) || 50));
      const y = Math.max(0, Math.min(100, Number(l.y) || 50));
      const sc = Math.max(0.45, Math.min(1.9, Number(l.scale) || 1));
      const rot = Math.max(-60, Math.min(60, Number(l.rot) || 0));
      return `<div class="stk-layer-item" style="left:${x}%;top:${y}%;transform:translate(-50%,-50%) scale(${sc}) rotate(${rot}deg)">${renderStickerImgHtml(l, customStickers, l.dataUrl)}</div>`;
    }).join("");
    return `<div class="stk-collage-render">${layersHtml}</div>`;
  }
  const src = stickerPayload.url || stickerPayload.dataUrl || "";
  const title = stickerPayload.title || "Sticker";
  const img = renderStickerImgHtml(stickerPayload, customStickers, src);
  return `<div class="stk-single-render"${isSafeStickerUrl(src) ? ` data-lightbox-src="${escAttr(src)}" data-lightbox-type="image"` : ""} title="${escAttr(title)}">${img}</div>`;
}
