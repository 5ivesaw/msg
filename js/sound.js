// Crisp WebAudio notification tones — zero external files

let audioCtx = null;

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

const LEVELS = {
  off: 0,
  soft: 0.045,
  chime: 0.09,
  loud: 0.16
};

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
    note(587.33, 0, 0.16, "sine", 0.9);      // D5
    note(880.0, 0.085, 0.24, "sine", 1.0);   // A5
  } else if (kind === "send") {
    note(440.0, 0, 0.09, "triangle", 0.45);
  } else if (kind === "unlock") {
    note(523.25, 0, 0.12, "sine", 0.7);
    note(659.25, 0.07, 0.14, "sine", 0.8);
    note(783.99, 0.14, 0.22, "sine", 0.9);
  }
}
