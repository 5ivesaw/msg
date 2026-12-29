// Curated Discord/chat emoji catalog + :shortcode: autocomplete engine

export const EMOJI_DATA = [
  // Smileys & Emotion
  ["😭", "sob", "cry tears sad", "Faces"],
  ["😂", "joy", "laugh lol lmao", "Faces"],
  ["🤣", "rofl", "laughing floor lol", "Faces"],
  ["💀", "skull", "dead bruh rip", "Faces"],
  ["🔥", "fire", "lit hot flame", "Faces"],
  ["❤️", "heart", "love red", "Faces"],
  ["💔", "broken_heart", "sad heartbreak", "Faces"],
  ["😊", "blush", "smile happy", "Faces"],
  ["😁", "grin", "smile teeth happy", "Faces"],
  ["😄", "smile", "happy laugh", "Faces"],
  ["😅", "sweat_smile", "awkward relief", "Faces"],
  ["😉", "wink", "flirt", "Faces"],
  ["😍", "heart_eyes", "love", "Faces"],
  ["🥰", "smiling_face_with_hearts", "love adore", "Faces"],
  ["😎", "sunglasses", "cool shades", "Faces"],
  ["🤔", "thinking", "hmm wonder", "Faces"],
  ["🤨", "raised_eyebrow", "sus rock", "Faces"],
  ["😐", "neutral_face", "bruh", "Faces"],
  ["😑", "expressionless", "done", "Faces"],
  ["😶", "no_mouth", "silent", "Faces"],
  ["🙄", "eye_roll", "whatever", "Faces"],
  ["😏", "smirk", "sly", "Faces"],
  ["😮", "open_mouth", "wow shocked", "Faces"],
  ["😱", "scream", "omg shocked", "Faces"],
  ["🤯", "exploding_head", "mindblown", "Faces"],
  ["😳", "flushed", "embarrassed", "Faces"],
  ["🥺", "pleading", "please puppy", "Faces"],
  ["😢", "cry", "tear sad", "Faces"],
  ["😤", "triumph", "huff mad", "Faces"],
  ["😡", "rage", "angry mad", "Faces"],
  ["🤬", "cursing", "swear mad", "Faces"],
  ["😴", "sleeping", "sleep tired zzz", "Faces"],
  ["🥱", "yawn", "bored tired", "Faces"],
  ["🤢", "nauseated", "gross sick", "Faces"],
  ["🤮", "vomiting", "gross sick", "Faces"],
  ["🥵", "hot_face", "sweat heat", "Faces"],
  ["🥶", "cold_face", "freezing", "Faces"],
  ["🤡", "clown", "fool", "Faces"],
  ["👻", "ghost", "spooky", "Faces"],
  ["👾", "alien_monster", "game pixel", "Faces"],
  ["🤖", "robot", "ai bot", "Faces"],
  ["🗿", "moai", "moyai stone", "Faces"],
  ["😈", "smiling_imp", "devil evil", "Faces"],
  ["🫠", "melting_face", "melt awkward", "Faces"],
  ["🫡", "salute", "respect sir", "Faces"],
  ["🫣", "peeking", "shy peek", "Faces"],
  ["🤫", "shushing", "quiet secret", "Faces"],
  ["🤭", "hand_over_mouth", "oops giggle", "Faces"],
  ["🤓", "nerd", "glasses geek", "Faces"],
  ["😇", "innocent", "angel halo", "Faces"],

  // Gestures & People
  ["👍", "thumbsup", "+1 yes ok good", "Gestures"],
  ["👎", "thumbsdown", "-1 no bad", "Gestures"],
  ["👋", "wave", "hi hello bye", "Gestures"],
  ["🙏", "pray", "please thanks", "Gestures"],
  ["👏", "clap", "applause bravo", "Gestures"],
  ["🤝", "handshake", "deal agree", "Gestures"],
  ["✌️", "v", "peace victory", "Gestures"],
  ["👌", "ok_hand", "nice perfect", "Gestures"],
  ["🤞", "crossed_fingers", "luck hope", "Gestures"],
  ["🤙", "call_me", "shaka chill", "Gestures"],
  ["💪", "muscle", "strong flex", "Gestures"],
  ["👀", "eyes", "look watch sus", "Gestures"],
  ["🫶", "heart_hands", "love thanks", "Gestures"],
  ["🖕", "middle_finger", "fu", "Gestures"],
  ["🤷", "shrug", "idk", "Gestures"],
  ["🤦", "facepalm", "smh", "Gestures"],
  ["💅", "nail_care", "sassy", "Gestures"],
  ["🫂", "hug", "people hugging", "Gestures"],

  // Objects, Gaming & Tech
  ["🎮", "video_game", "gaming controller", "Things"],
  ["🎧", "headphones", "music audio", "Things"],
  ["💻", "laptop", "pc computer code", "Things"],
  ["📱", "iphone", "phone mobile", "Things"],
  ["☕", "coffee", "cafe drink", "Things"],
  ["🍕", "pizza", "food", "Things"],
  ["🍔", "burger", "food", "Things"],
  ["🎉", "tada", "party celebrate", "Things"],
  ["🎊", "confetti", "celebrate", "Things"],
  ["🏆", "trophy", "win champion", "Things"],
  ["👑", "crown", "king queen goat", "Things"],
  ["💎", "gem", "diamond", "Things"],
  ["🚀", "rocket", "launch fast moon", "Things"],
  ["⚡", "zap", "fast lightning bolt", "Things"],
  ["✨", "sparkles", "magic shiny", "Things"],
  ["💥", "boom", "explosion", "Things"],
  ["💯", "100", "facts real perfect", "Things"],
  ["💢", "anger", "mad", "Things"],
  ["💤", "zzz", "sleep bored", "Things"],
  ["🎵", "musical_note", "music song", "Things"],
  ["📸", "camera", "photo pic", "Things"],
  ["🔒", "lock", "secure private", "Things"],
  ["🔑", "key", "password", "Things"],
  ["📌", "pushpin", "pin", "Things"],
  ["🧠", "brain", "smart iq", "Things"],
  ["💣", "bomb", "boom", "Things"],

  // Nature & Animals
  ["🐐", "goat", "greatest", "Nature"],
  ["🦊", "fox", "animal", "Nature"],
  ["🐱", "cat", "kitty meow", "Nature"],
  ["🐶", "dog", "puppy", "Nature"],
  ["🐺", "wolf", "animal", "Nature"],
  ["🐸", "frog", "pepe", "Nature"],
  ["🦉", "owl", "night", "Nature"],
  ["🌙", "moon", "night crescent", "Nature"],
  ["⭐", "star", "favorite", "Nature"],
  ["🌈", "rainbow", "color", "Nature"],
  ["🌊", "ocean", "wave water", "Nature"],
  ["🌹", "rose", "flower", "Nature"],

  // Symbols
  ["✅", "check", "yes done ok", "Symbols"],
  ["❌", "x", "no wrong cancel", "Symbols"],
  ["⚠️", "warning", "alert caution", "Symbols"],
  ["❓", "question", "what huh", "Symbols"],
  ["❗", "exclamation", "important", "Symbols"],
  ["💬", "speech_balloon", "chat msg", "Symbols"],
  ["🔴", "red_circle", "red dot", "Symbols"],
  ["🟢", "green_circle", "green dot", "Symbols"],
  ["🔵", "blue_circle", "blue dot", "Symbols"],
  ["💜", "purple_heart", "love purple", "Symbols"],
  ["🖤", "black_heart", "love black", "Symbols"],
  ["🤍", "white_heart", "love white", "Symbols"]
];

export const EMOJI_CATEGORIES = ["Faces", "Gestures", "Things", "Nature", "Symbols"];

const SHORTCODE_MAP = new Map();
for (const [char, code] of EMOJI_DATA) {
  SHORTCODE_MAP.set(code, char);
}
// Extra popular Discord aliases
SHORTCODE_MAP.set("thumbs_up", "👍");
SHORTCODE_MAP.set("+1", "👍");
SHORTCODE_MAP.set("-1", "👎");
SHORTCODE_MAP.set("lol", "😂");
SHORTCODE_MAP.set("lmao", "🤣");
SHORTCODE_MAP.set("dead", "💀");
SHORTCODE_MAP.set("rip", "💀");
SHORTCODE_MAP.set("lit", "🔥");
SHORTCODE_MAP.set("idk", "🤷");
SHORTCODE_MAP.set("smh", "🤦");
SHORTCODE_MAP.set("sus", "🤨");
SHORTCODE_MAP.set("moyai", "🗿");
SHORTCODE_MAP.set("crying", "😭");
SHORTCODE_MAP.set("sad", "😢");
SHORTCODE_MAP.set("mad", "😡");
SHORTCODE_MAP.set("happy", "😄");
SHORTCODE_MAP.set("cool", "😎");
SHORTCODE_MAP.set("hi", "👋");
SHORTCODE_MAP.set("hey", "👋");
SHORTCODE_MAP.set("love", "❤️");
SHORTCODE_MAP.set("ok", "👌");

export function searchEmojis(query, limit = 8) {
  const q = query.trim().toLowerCase();
  if (!q) return EMOJI_DATA.slice(0, limit);
  const scored = [];
  for (const item of EMOJI_DATA) {
    const [char, code, tags] = item;
    if (code === q) scored.push([0, item]);
    else if (code.startsWith(q)) scored.push([1, item]);
    else if (code.includes(q)) scored.push([2, item]);
    else if (tags.includes(q)) scored.push([3, item]);
    else if (char === q) scored.push([0, item]);
  }
  scored.sort((a, b) => a[0] - b[0]);
  return scored.slice(0, limit).map((x) => x[1]);
}

// Convert completed :shortcode: tokens into unicode emoji (e.g. ":sob:" -> "😭")
export function replaceCompletedShortcodes(text) {
  return text.replace(/:([a-z0-9_+-]{2,26}):/gi, (full, code) => {
    const found = SHORTCODE_MAP.get(code.toLowerCase());
    return found || full;
  });
}

// Detect active incomplete ":sob" token right before cursor for autocomplete popup
export function detectShortcodeAtCursor(text, cursorPos) {
  const before = text.slice(0, cursorPos);
  const m = before.match(/(?:^|\s):([a-z0-9_+-]{1,20})$/i);
  if (!m) return null;
  const query = m[1];
  const start = cursorPos - query.length - 1; // index of ':'
  return { query, start, end: cursorPos };
}

// Detect emoji-only messages for WhatsApp/Telegram-style Jumbo Emoji scaling
const graphemeSeg = typeof Intl !== "undefined" && Intl.Segmenter
  ? new Intl.Segmenter("en", { granularity: "grapheme" })
  : null;

const EMOJI_GRAPHEME_RE = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2})(?:\uFE0F|\uFE0E|\p{Emoji_Modifier}|\u200D(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2}))*$/u;

export function analyzeEmojiOnly(text) {
  const trimmed = String(text || "").trim();
  if (!trimmed || trimmed.length > 48) return { count: 0, tier: null };

  const compact = trimmed.replace(/\s+/g, "");
  if (!compact) return { count: 0, tier: null };

  let clusters;
  if (graphemeSeg) {
    clusters = Array.from(graphemeSeg.segment(compact), (s) => s.segment);
  } else {
    clusters = Array.from(compact);
  }
  if (!clusters.length || clusters.length > 6) return { count: 0, tier: null };

  for (const g of clusters) {
    if (!EMOJI_GRAPHEME_RE.test(g)) return { count: 0, tier: null };
  }

  if (clusters.length === 1) return { count: 1, tier: "jumbo" };
  if (clusters.length <= 3) return { count: clusters.length, tier: "large" };
  return { count: clusters.length, tier: "medium" };
}
