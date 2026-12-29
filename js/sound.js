// Real Studio & Seasonal Audio Engine — ZERO synthesized oscillator beeps!
// Powered by real downloaded open-source audio: Signal Desktop, KDE Plasma Ocean, Element/Matrix VoIP, and CC0 Wikimedia Handbells.

export const SOUND_PACKS = [
  { id: "auto", name: "Seasonal Auto", sub: "Christmas Bells in Dec · Studio otherwise" },
  { id: "studio", name: "Studio", sub: "Signal + KDE Ocean acoustics" },
  { id: "element", name: "Element VoIP", sub: "Classic Matrix / Element tones" },
  { id: "christmas", name: "Christmas Bells", sub: "Festive handbells & holiday ringtone" },
  { id: "minimal", name: "Minimal Pop", sub: "Subtle pop & soft ringtone" }
];

export function getActiveSeasonInfo() {
  const now = new Date();
  const m = now.getMonth() + 1; // 1..12
  const d = now.getDate();
  if (m === 12 || (m === 1 && d <= 5)) {
    return { id: "christmas", label: m === 1 ? "New Year Festive" : "Christmas Season" };
  }
  return { id: "studio", label: "Standard" };
}

const PACK_FILES = {
  studio: {
    receive: "./assets/sounds/receive.mp3",
    "soft-receive": "./assets/sounds/soft-receive.mp3",
    send: "./assets/sounds/send.mp3",
    "soft-send": "./assets/sounds/pop.mp3",
    unlock: "./assets/sounds/unlock.mp3",
    "call-connect": "./assets/sounds/call-connect.mp3",
    "call-end": "./assets/sounds/call-end.mp3",
    busy: "./assets/sounds/busy.mp3",
    ringtone: "./assets/sounds/ringtone.mp3",
    "ringtone-soft": "./assets/sounds/ringtone-min.mp3",
    ringback: "./assets/sounds/ringback.mp3"
  },
  element: {
    receive: "./assets/sounds/el-receive.mp3",
    "soft-receive": "./assets/sounds/el-receive.mp3",
    send: "./assets/sounds/pop.mp3",
    "soft-send": "./assets/sounds/pop.mp3",
    unlock: "./assets/sounds/unlock.mp3",
    "call-connect": "./assets/sounds/call-connect.mp3",
    "call-end": "./assets/sounds/el-callend.mp3",
    busy: "./assets/sounds/busy.mp3",
    ringtone: "./assets/sounds/el-ring.mp3",
    "ringtone-soft": "./assets/sounds/el-ring.mp3",
    ringback: "./assets/sounds/ringback.mp3"
  },
  christmas: {
    receive: "./assets/sounds/xmas-receive.mp3",
    "soft-receive": "./assets/sounds/xmas-receive.mp3",
    send: "./assets/sounds/xmas-send.mp3",
    "soft-send": "./assets/sounds/xmas-send.mp3",
    unlock: "./assets/sounds/xmas-receive.mp3",
    "call-connect": "./assets/sounds/call-connect.mp3",
    "call-end": "./assets/sounds/call-end.mp3",
    busy: "./assets/sounds/busy.mp3",
    ringtone: "./assets/sounds/xmas-ringtone.mp3",
    "ringtone-soft": "./assets/sounds/xmas-ringtone.mp3",
    ringback: "./assets/sounds/ringback.mp3"
  },
  minimal: {
    receive: "./assets/sounds/soft-receive.mp3",
    "soft-receive": "./assets/sounds/soft-receive.mp3",
    send: "./assets/sounds/pop.mp3",
    "soft-send": "./assets/sounds/pop.mp3",
    unlock: "./assets/sounds/pop.mp3",
    "call-connect": "./assets/sounds/call-connect.mp3",
    "call-end": "./assets/sounds/call-end.mp3",
    busy: "./assets/sounds/busy.mp3",
    ringtone: "./assets/sounds/ringtone-min.mp3",
    "ringtone-soft": "./assets/sounds/ringtone-min.mp3",
    ringback: "./assets/sounds/ringback.mp3"
  }
};

const VOLUMES = { off: 0, soft: 0.28, chime: 0.62, loud: 0.95 };
const audioCache = new Map();
let activeRingAudio = null;
let activeRingbackAudio = null;
let ringbackInterval = null;

function resolvePack(packId = "auto") {
  if (packId === "auto") {
    const season = getActiveSeasonInfo();
    return PACK_FILES[season.id] || PACK_FILES.studio;
  }
  return PACK_FILES[packId] || PACK_FILES.studio;
}

function getTemplate(src) {
  if (!src) return null;
  let el = audioCache.get(src);
  if (!el) {
    el = new Audio(src);
    el.preload = "auto";
    audioCache.set(src, el);
  }
  return el;
}

export function playTone(kind = "receive", level = "chime", packId = "auto") {
  const vol = VOLUMES[level] ?? VOLUMES.chime;
  if (!vol) return;
  const pack = resolvePack(packId);

  let key = kind;
  if (kind === "receive" && level === "soft") key = "soft-receive";
  if (kind === "send" && level === "soft") key = "soft-send";
  const src = pack[key] || pack.receive;

  try {
    const tpl = getTemplate(src);
    if (!tpl) return;
    const player = tpl.cloneNode(true);
    player.volume = kind === "send" ? Math.min(1, vol * 0.72) : vol;
    player.play().catch(() => {});
  } catch {}
}

// Receiver Incoming Call Ringtone (loops until accepted/declined)
export function startRingtone(level = "chime", packId = "auto") {
  stopRingtone();
  stopRingback();
  const vol = VOLUMES[level] ?? VOLUMES.chime;
  if (!vol) return;
  const pack = resolvePack(packId);
  try {
    const src = level === "soft" ? pack["ringtone-soft"] : pack.ringtone;
    const a = new Audio(src);
    a.loop = true;
    a.volume = Math.min(1, vol * 0.9);
    a.play().catch(() => {});
    activeRingAudio = a;
  } catch {}
}

export function stopRingtone() {
  if (activeRingAudio) {
    try { activeRingAudio.pause(); activeRingAudio.currentTime = 0; } catch {}
    activeRingAudio = null;
  }
}

// Caller Outgoing Call Ringback Tone ("tuuut… tuuut…" while waiting for peer to pick up!)
export function startRingback(level = "chime", packId = "auto") {
  stopRingback();
  stopRingtone();
  const vol = VOLUMES[level] ?? VOLUMES.chime;
  if (!vol) return;
  const pack = resolvePack(packId);
  const playOnce = () => {
    try {
      const a = new Audio(pack.ringback);
      a.volume = Math.min(1, vol * 0.75);
      a.play().catch(() => {});
      activeRingbackAudio = a;
    } catch {}
  };
  playOnce();
  ringbackInterval = setInterval(playOnce, 3600);
}

export function stopRingback() {
  if (ringbackInterval) { clearInterval(ringbackInterval); ringbackInterval = null; }
  if (activeRingbackAudio) {
    try { activeRingbackAudio.pause(); activeRingbackAudio.currentTime = 0; } catch {}
    activeRingbackAudio = null;
  }
}
