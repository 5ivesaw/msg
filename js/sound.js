// Real Studio Audio Engine — ZERO synthesized oscillator beeps!
// Uses real open-source studio audio files from Signal Desktop & KDE Plasma Ocean Sound Theme (assets/sounds/*.mp3).

const SOUND_FILES = {
  receive: "./assets/sounds/receive.mp3",
  "soft-receive": "./assets/sounds/soft-receive.mp3",
  send: "./assets/sounds/send.mp3",
  pop: "./assets/sounds/pop.mp3",
  unlock: "./assets/sounds/unlock.mp3",
  "call-connect": "./assets/sounds/call-connect.mp3",
  "call-end": "./assets/sounds/call-end.mp3",
  ringtone: "./assets/sounds/ringtone.mp3",
  "ringtone-min": "./assets/sounds/ringtone-min.mp3"
};

const VOLUMES = { off: 0, soft: 0.28, chime: 0.58, loud: 0.92 };
const audioCache = new Map();
let activeRingAudio = null;

function getTemplate(key) {
  const src = SOUND_FILES[key];
  if (!src) return null;
  let el = audioCache.get(key);
  if (!el) {
    el = new Audio(src);
    el.preload = "auto";
    audioCache.set(key, el);
  }
  return el;
}

export function playTone(kind = "receive", level = "chime") {
  const vol = VOLUMES[level] ?? VOLUMES.chime;
  if (!vol) return;

  let key = kind;
  if (kind === "receive" && level === "soft") key = "soft-receive";
  if (kind === "send" && level === "soft") key = "pop";
  if (!SOUND_FILES[key]) key = "receive";

  try {
    const tpl = getTemplate(key);
    if (!tpl) return;
    const player = tpl.cloneNode(true);
    player.volume = kind === "send" ? Math.min(1, vol * 0.72) : vol;
    player.play().catch(() => {});
  } catch {}
}

export function startRingtone(level = "chime") {
  stopRingtone();
  const vol = VOLUMES[level] ?? VOLUMES.chime;
  if (!vol) return;
  try {
    const src = level === "soft" ? SOUND_FILES["ringtone-min"] : SOUND_FILES.ringtone;
    const a = new Audio(src);
    a.loop = true;
    a.volume = Math.min(1, vol * 0.85);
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
