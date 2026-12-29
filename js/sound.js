// Crisp WebAudio notification tones & melodic call ringtone — zero external audio files

let audioCtx = null;
let ringTimer = null;

function getCtx() {
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) audioCtx = new Ctx();
  }
  if (audioCtx && audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

const LEVELS = { off: 0, soft: 0.045, chime: 0.09, loud: 0.16 };

export function playTone(kind = "receive", level = "chime") {
  const gainPeak = LEVELS[level] ?? LEVELS.chime;
  if (!gainPeak) return;
  const ctx = getCtx();
  if (!ctx) return;

  const now = ctx.currentTime;
  const note = (freq, start, dur, type = "sine", mult = 1) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now + start);
    g.gain.setValueAtTime(0.0001, now + start);
    g.gain.exponentialRampToValueAtTime(gainPeak * mult, now + start + 0.014);
    g.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now + start);
    osc.stop(now + start + dur + 0.02);
  };

  if (kind === "receive") {
    note(587.33, 0, 0.15, "sine", 0.9);
    note(880.0, 0.08, 0.22, "sine", 1.0);
  } else if (kind === "send") {
    note(466.16, 0, 0.075, "triangle", 0.42);
  } else if (kind === "unlock" || kind === "call-connect") {
    note(523.25, 0, 0.11, "sine", 0.75);
    note(659.25, 0.065, 0.13, "sine", 0.85);
    note(783.99, 0.13, 0.2, "sine", 0.9);
  } else if (kind === "call-end") {
    note(440.0, 0, 0.12, "sine", 0.75);
    note(329.63, 0.09, 0.18, "sine", 0.7);
  } else if (kind === "ring-pulse") {
    note(659.25, 0, 0.18, "sine", 0.95);
    note(783.99, 0.16, 0.22, "sine", 0.95);
    note(987.77, 0.34, 0.3, "sine", 0.8);
  }
}

export function startRingtone(level = "chime") {
  stopRingtone();
  if (level === "off") return;
  playTone("ring-pulse", level);
  ringTimer = setInterval(() => playTone("ring-pulse", level), 2100);
}

export function stopRingtone() {
  if (ringTimer) {
    clearInterval(ringTimer);
    ringTimer = null;
  }
}
