// Custom Crisp Vector Sticker Engine + Sticker Autosuggest + 6-Layer Collage Renderer
// Zero raster blur, zero ugly unicode UI hacks, ~300 bytes over E2EE wire per collage!

export const STICKER_PACKS = ["Reactions", "Gaming", "Vibes", "Cafe"];

function badgeSvg(bg1, bg2, stroke, inner) {
  return `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" class="stk-svg"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bg1}"/><stop offset="100%" stop-color="${bg2}"/></linearGradient></defs><rect x="6" y="6" width="108" height="108" rx="28" fill="url(#g)" stroke="${stroke}" stroke-width="3"/>${inner}</svg>`;
}

// Unique gradient IDs so multiple stickers in the same chat NEVER collide in SVG defs!
function makeSvg(id, bg1, bg2, stroke, inner, shape = "rect") {
  const gid = `sg_${id}`;
  const base = shape === "pill"
    ? `<rect x="4" y="24" width="112" height="72" rx="36" fill="url(#${gid})" stroke="${stroke}" stroke-width="3"/>`
    : shape === "circle"
      ? `<circle cx="60" cy="60" r="52" fill="url(#${gid})" stroke="${stroke}" stroke-width="3"/>`
      : shape === "burst"
        ? `<path d="M60 6 L73 20 L93 15 L96 35 L114 45 L106 64 L114 83 L95 90 L90 110 L71 103 L56 115 L44 100 L24 105 L22 85 L6 75 L15 57 L8 38 L27 32 L32 13 L50 20 Z" fill="url(#${gid})" stroke="${stroke}" stroke-width="3" stroke-linejoin="round"/>`
        : `<rect x="8" y="8" width="104" height="104" rx="28" fill="url(#${gid})" stroke="${stroke}" stroke-width="3"/>`;
  return `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" class="stk-svg"><defs><linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bg1}"/><stop offset="100%" stop-color="${bg2}"/></linearGradient></defs>${base}${inner}</svg>`;
}

const TXT = 'font-family="Inter,system-ui,sans-serif" font-weight="800" text-anchor="middle"';

export const BUILTIN_STICKERS = [
  // ---- Reactions ----
  { id: "yo", pack: "Reactions", name: "YO!", keywords: ["yo", "hey", "hi", "sup", "hello"], svg: makeSvg("yo", "#3b82f6", "#1d4ed8", "#93c5fd", `<text x="60" y="72" font-size="38" fill="#fff" ${TXT}>YO!</text><circle cx="96" cy="24" r="6" fill="#fde047"/>`, "pill") },
  { id: "lol", pack: "Reactions", name: "LOL", keywords: ["lol", "lmao", "haha", "funny", "rofl"], svg: makeSvg("lol", "#f59e0b", "#d97706", "#fde68a", `<circle cx="42" cy="48" r="5" fill="#1c1917"/><circle cx="78" cy="48" r="5" fill="#1c1917"/><path d="M34 62 Q60 88 86 62 Z" fill="#1c1917"/><path d="M46 72 Q60 80 74 72" stroke="#f87171" stroke-width="5" stroke-linecap="round" fill="none"/><text x="60" y="28" font-size="14" fill="#fff" ${TXT}>LMAO</text>`, "circle") },
  { id: "bruh", pack: "Reactions", name: "BRUH", keywords: ["bruh", "bro", "seriously", "wtf", "dead"], svg: makeSvg("bruh", "#334155", "#1e293b", "#94a3b8", `<line x1="34" y1="48" x2="50" y2="48" stroke="#e2e8f0" stroke-width="5" stroke-linecap="round"/><line x1="70" y1="48" x2="86" y2="48" stroke="#e2e8f0" stroke-width="5" stroke-linecap="round"/><line x1="40" y1="74" x2="80" y2="74" stroke="#94a3b8" stroke-width="5" stroke-linecap="round"/><text x="60" y="99" font-size="15" fill="#cbd5e1" ${TXT}>BRUH</text>`) },
  { id: "ok", pack: "Reactions", name: "BET", keywords: ["ok", "okay", "bet", "deal", "sure", "alright"], svg: makeSvg("ok", "#10b981", "#047857", "#6ee7b7", `<polyline points="32,62 52,80 88,40" fill="none" stroke="#fff" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/><text x="60" y="102" font-size="15" fill="#d1fae5" ${TXT}>BET</text>`, "circle") },
  { id: "nope", pack: "Reactions", name: "NOPE", keywords: ["no", "nope", "nah", "never", "stop"], svg: makeSvg("nope", "#ef4444", "#b91c1c", "#fca5a5", `<line x1="38" y1="36" x2="82" y2="80" stroke="#fff" stroke-width="9" stroke-linecap="round"/><line x1="82" y1="36" x2="38" y2="80" stroke="#fff" stroke-width="9" stroke-linecap="round"/><text x="60" y="104" font-size="14" fill="#fee2e2" ${TXT}>NOPE</text>`) },
  { id: "fr", pack: "Reactions", name: "FR?", keywords: ["fr", "really", "wait", "what", "huh", "sus"], svg: makeSvg("fr", "#8b5cf6", "#5b21b6", "#c4b5fd", `<text x="60" y="72" font-size="38" fill="#fff" ${TXT}>FR?</text><circle cx="24" cy="30" r="4" fill="#e9d5ff"/><circle cx="96" cy="90" r="5" fill="#e9d5ff"/>`, "burst") },
  { id: "cry", pack: "Reactions", name: "SOB", keywords: ["cry", "sob", "sad", "pain", "rip"], svg: makeSvg("cry", "#0ea5e9", "#0369a1", "#7dd3fc", `<path d="M34 46 Q42 38 50 46" stroke="#fff" stroke-width="4.5" fill="none" stroke-linecap="round"/><path d="M70 46 Q78 38 86 46" stroke="#fff" stroke-width="4.5" fill="none" stroke-linecap="round"/><rect x="37" y="50" width="9" height="44" rx="4.5" fill="#bae6fd"/><rect x="74" y="50" width="9" height="44" rx="4.5" fill="#bae6fd"/><path d="M48 76 Q60 66 72 76" stroke="#fff" stroke-width="4.5" fill="none" stroke-linecap="round"/>`, "circle") },
  { id: "love", pack: "Reactions", name: "LOVE", keywords: ["love", "heart", "ty", "thanks", "thx", "ily"], svg: makeSvg("love", "#ec4899", "#be185d", "#f9a8d4", `<path d="M60 88 C60 88 26 66 26 44 C26 32 36 24 47 24 C54 24 58 29 60 33 C62 29 66 24 73 24 C84 24 94 32 94 44 C94 66 60 88 60 88 Z" fill="#fff"/>`, "circle") },

  // ---- Gaming ----
  { id: "gg", pack: "Gaming", name: "GG", keywords: ["gg", "win", "ez", "clutch", "dub", "w"], svg: makeSvg("gg", "#6366f1", "#3730a3", "#a5b4fc", `<text x="60" y="75" font-size="44" fill="#fff" ${TXT}>GG</text><path d="M24 26 L30 32 L38 22" stroke="#34d399" stroke-width="4" fill="none" stroke-linecap="round"/>`, "burst") },
  { id: "goat", pack: "Gaming", name: "GOATED", keywords: ["goat", "goated", "peak", "fire", "lit", "insane"], svg: makeSvg("goat", "#f97316", "#c2410c", "#fdba74", `<path d="M36 52 L48 30 L60 44 L72 30 L84 52 Z" fill="#fde047"/><rect x="36" y="54" width="48" height="8" rx="4" fill="#fde047"/><text x="60" y="88" font-size="20" fill="#fff" ${TXT}>GOATED</text>`) },
  { id: "rip", pack: "Gaming", name: "RIP", keywords: ["rip", "ded", "dead", "oof", "f", "cooked"], svg: makeSvg("rip", "#475569", "#0f172a", "#94a3b8", `<path d="M34 94 V48 A26 26 0 0 1 86 48 V94 Z" fill="#1e293b" stroke="#cbd5e1" stroke-width="3.5"/><text x="60" y="68" font-size="24" fill="#f8fafc" ${TXT}>R.I.P</text><line x1="26" y1="94" x2="94" y2="94" stroke="#cbd5e1" stroke-width="4" stroke-linecap="round"/>`) },
  { id: "ez", pack: "Gaming", name: "EZ", keywords: ["ez", "easy", "free", "diff"], svg: makeSvg("ez", "#14b8a6", "#0f766e", "#5eead4", `<text x="60" y="75" font-size="44" fill="#fff" ${TXT}>EZ</text><circle cx="92" cy="30" r="5" fill="#fde047"/>`, "pill") },
  { id: "sus", pack: "Gaming", name: "SUS", keywords: ["sus", "cap", "lie", "hmm", "doubt"], svg: makeSvg("sus", "#dc2626", "#7f1d1d", "#fca5a5", `<rect x="44" y="34" width="42" height="22" rx="11" fill="#bae6fd" stroke="#0f172a" stroke-width="3"/><text x="60" y="88" font-size="26" fill="#fff" ${TXT}>SUS</text>`) },
  { id: "clutch", pack: "Gaming", name: "1v5", keywords: ["clutch", "carry", "pro", "diff", "sweat"], svg: makeSvg("clutch", "#eab308", "#a16207", "#fef08a", `<polygon points="64,18 36,64 58,64 52,102 86,52 64,52" fill="#fff"/>`, "circle") },
  { id: "afk", pack: "Gaming", name: "AFK", keywords: ["afk", "brb", "back", "wait", "sec"], svg: makeSvg("afk", "#64748b", "#334155", "#cbd5e1", `<circle cx="60" cy="48" r="20" fill="none" stroke="#fff" stroke-width="4.5"/><polyline points="60,36 60,48 69,53" fill="none" stroke="#fde047" stroke-width="4" stroke-linecap="round"/><text x="60" y="92" font-size="20" fill="#fff" ${TXT}>AFK</text>`) },
  { id: "skill", pack: "Gaming", name: "BIG W", keywords: ["w", "win", "nice", "yes", "yeah", "lessgo"], svg: makeSvg("skill", "#22c55e", "#15803d", "#86efac", `<text x="60" y="76" font-size="48" fill="#fff" ${TXT}>W</text><text x="60" y="98" font-size="12" fill="#dcfce7" ${TXT}>MASSIVE</text>`, "burst") },

  // ---- Vibes ----
  { id: "hype", pack: "Vibes", name: "HYPE", keywords: ["hype", "letsgo", "go", "fire", "boom"], svg: makeSvg("hype", "#f43f5e", "#9f1239", "#fda4af", `<text x="60" y="69" font-size="27" fill="#fff" ${TXT}>HYPE!</text><polygon points="24,24 27,32 35,32 29,37 31,45 24,40 17,45 19,37 13,32 21,32" fill="#fde047"/>`, "burst") },
  { id: "chill", pack: "Vibes", name: "CHILL", keywords: ["chill", "vibing", "cool", "relax", "good"], svg: makeSvg("chill", "#06b6d4", "#0e7490", "#67e8f9", `<rect x="24" y="42" width="30" height="18" rx="6" fill="#0f172a"/><rect x="66" y="42" width="30" height="18" rx="6" fill="#0f172a"/><line x1="54" y1="49" x2="66" y2="49" stroke="#0f172a" stroke-width="4"/><path d="M44 76 Q60 88 76 76" stroke="#fff" stroke-width="5" fill="none" stroke-linecap="round"/>`, "circle") },
  { id: "sleep", pack: "Vibes", name: "ZZZ", keywords: ["sleep", "tired", "gn", "night", "bed"], svg: makeSvg("sleep", "#312e81", "#1e1b4b", "#818cf8", `<path d="M68 28 A26 26 0 1 0 92 70 A20 20 0 1 1 68 28 Z" fill="#fde047"/><text x="78" y="46" font-size="18" fill="#c7d2fe" ${TXT}>Z</text><text x="90" y="34" font-size="13" fill="#a5b4fc" ${TXT}>z</text>`) },
  { id: "fire", pack: "Vibes", name: "FIRE", keywords: ["fire", "hot", "lit", "crazy", "insane"], svg: makeSvg("fire", "#ea580c", "#9a3412", "#fdba74", `<path d="M60 18 C78 38 90 54 88 74 C86 92 74 102 60 102 C46 102 34 92 32 74 C30 58 40 44 48 36 C46 46 52 52 54 44 C56 34 56 26 60 18 Z" fill="#fde047"/><path d="M60 56 C70 68 74 78 70 88 C67 94 64 98 60 98 C56 98 52 94 50 88 C47 78 52 68 60 56 Z" fill="#fff"/>`, "circle") },
  { id: "spark", pack: "Vibes", name: "CLEAN", keywords: ["clean", "sleek", "wow", "omg", "damn"], svg: makeSvg("spark", "#6d8dff", "#4338ca", "#bfdbfe", `<path d="M60 18 L69 47 L98 56 L69 65 L60 94 L51 65 L22 56 L51 47 Z" fill="#fff"/><circle cx="90" cy="28" r="5" fill="#fde047"/>`) },
  { id: "ghost", pack: "Vibes", name: "GHOST", keywords: ["ghost", "bye", "gone", "sneak", "anon"], svg: makeSvg("ghost", "#1e293b", "#0f172a", "#64748b", `<path d="M34 92 V50 A26 26 0 0 1 86 50 V92 L76 84 L66 92 L60 84 L54 92 L44 84 Z" fill="#f1f5f9"/><circle cx="50" cy="52" r="4.5" fill="#0f172a"/><circle cx="70" cy="52" r="4.5" fill="#0f172a"/>`) },

  // ---- Cafe ----
  { id: "coffee", pack: "Cafe", name: "CAFE", keywords: ["coffee", "cafe", "tea", "drink", "morning"], svg: makeSvg("coffee", "#92400e", "#451a03", "#fcd34d", `<rect x="30" y="48" width="46" height="40" rx="10" fill="#fff"/><path d="M76 56 H86 A10 10 0 0 1 86 76 H76" fill="none" stroke="#fff" stroke-width="5"/><path d="M44 38 Q48 30 44 24" stroke="#fde68a" stroke-width="3.5" fill="none" stroke-linecap="round"/><path d="M58 38 Q62 30 58 24" stroke="#fde68a" stroke-width="3.5" fill="none" stroke-linecap="round"/>`) },
  { id: "omw", pack: "Cafe", name: "OMW", keywords: ["omw", "coming", "here", "soon", "go"], svg: makeSvg("omw", "#2563eb", "#1e40af", "#93c5fd", `<text x="60" y="70" font-size="31" fill="#fff" ${TXT}>OMW</text><line x1="22" y1="82" x2="98" y2="82" stroke="#60a5fa" stroke-width="4" stroke-linecap="round" stroke-dasharray="10 6"/>`, "pill") },
  { id: "ping", pack: "Cafe", name: "PING!", keywords: ["ping", "wake", "hello", "answer", "call"], svg: makeSvg("ping", "#d97757", "#9a3412", "#fed7aa", `<path d="M60 24 A22 22 0 0 1 82 46 V66 L90 76 H30 L38 66 V46 A22 22 0 0 1 60 24 Z" fill="#fff"/><circle cx="60" cy="86" r="6" fill="#fde047"/>`, "circle") },
  { id: "thanks", pack: "Cafe", name: "TYSM", keywords: ["ty", "tysm", "thanks", "thx", "appreciate"], svg: makeSvg("thanks", "#059669", "#065f46", "#6ee7b7", `<text x="60" y="68" font-size="29" fill="#fff" ${TXT}>TYSM</text><text x="60" y="88" font-size="11" fill="#a7f3d0" ${TXT}>LEGEND</text>`, "pill") },
  { id: "wait", pack: "Cafe", name: "HOLD ON", keywords: ["wait", "hold", "sec", "min", "slow"], svg: makeSvg("wait", "#7c3aed", "#4c1d95", "#ddd6fe", `<text x="60" y="57" font-size="22" fill="#fff" ${TXT}>HOLD</text><text x="60" y="82" font-size="22" fill="#fde047" ${TXT}>ON</text>`) },
  { id: "bye", pack: "Cafe", name: "C YA", keywords: ["bye", "cya", "later", "peace", "gtg"], svg: makeSvg("bye", "#0284c7", "#075985", "#7dd3fc", `<text x="60" y="70" font-size="31" fill="#fff" ${TXT}>C YA!</text>`, "pill") }
];

const BY_ID = new Map(BUILTIN_STICKERS.map((s) => [s.id, s]));

export function getStickerById(id, customStickers = []) {
  if (BY_ID.has(id)) return BY_ID.get(id);
  const c = customStickers.find((x) => x.id === id);
  return c || null;
}

export function suggestStickersForText(text, customStickers = [], limit = 6) {
  const clean = String(text || "").trim().toLowerCase();
  if (!clean || clean.length > 28) return [];
  const words = clean.split(/\s+/);
  const last = words[words.length - 1];
  if (!last || last.length < 2) return [];
  const hits = [];
  for (const s of BUILTIN_STICKERS) {
    if (s.keywords.some((k) => k === last || (last.length >= 2 && k.startsWith(last))) || s.name.toLowerCase().startsWith(last)) {
      hits.push(s);
    }
  }
  for (const c of customStickers) {
    if ((c.name || "").toLowerCase().includes(last)) hits.push(c);
  }
  return hits.slice(0, limit);
}

export function renderStickerMarkup(stickerId, customStickers = [], fallbackDataUrl = "") {
  const s = getStickerById(stickerId, customStickers);
  if (s?.svg) return s.svg;
  const imgSrc = s?.dataUrl || fallbackDataUrl;
  if (imgSrc && imgSrc.startsWith("data:image/")) {
    return `<img class="stk-img" src="${imgSrc.replace(/"/g, "&quot;")}" alt="Sticker" />`;
  }
  return `<div class="stk-fallback">Sticker</div>`;
}

// Render either a single sticker OR a 2–6 layer LINE-style Sticker Collage cleanly in chat!
export function renderStickerPayloadHtml(stickerPayload, customStickers = []) {
  if (!stickerPayload) return "";
  if (stickerPayload.mode === "collage" && Array.isArray(stickerPayload.layers) && stickerPayload.layers.length) {
    const layersHtml = stickerPayload.layers.slice(0, 6).map((l) => {
      const x = Math.max(0, Math.min(100, Number(l.x) || 50));
      const y = Math.max(0, Math.min(100, Number(l.y) || 50));
      const sc = Math.max(0.45, Math.min(1.9, Number(l.scale) || 1));
      const rot = Math.max(-60, Math.min(60, Number(l.rot) || 0));
      return `<div class="stk-layer-item" style="left:${x}%;top:${y}%;transform:translate(-50%,-50%) scale(${sc}) rotate(${rot}deg)">${renderStickerMarkup(l.id, customStickers, l.dataUrl)}</div>`;
    }).join("");
    return `<div class="stk-collage-render">${layersHtml}</div>`;
  }
  return `<div class="stk-single-render">${renderStickerMarkup(stickerPayload.id, customStickers, stickerPayload.dataUrl)}</div>`;
}
