// LINE-Inspired Amidakuji (Ladder Shuffle / Ghost Leg) Deterministic Game & Smooth 60fps Canvas Animator

const PALETTE = ["#6d8dff", "#22c58b", "#f59e0b", "#ec4899", "#a78bfa", "#38bdf8", "#f97316", "#84cc16"];

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateLadder({ title = "Ladder Shuffle", players = [], prizes = [] }) {
  const cleanPlayers = players.map((s) => String(s || "").trim()).filter(Boolean).slice(0, 8);
  const n = Math.max(2, cleanPlayers.length);
  const cleanPrizes = [];
  for (let i = 0; i < n; i++) {
    cleanPrizes.push((prizes[i] || "").trim() || (i === 0 ? "Winner" : `Spot ${i + 1}`));
  }

  const seed = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
  const rng = mulberry32(seed);
  // Generate horizontal rungs: { col: 0..n-2, y: 0.08..0.92 } with guaranteed vertical separation so no T-junctions occur
  const rungs = [];
  const levels = Math.max(8, n * 3 + 2);
  for (let lvl = 0; lvl < levels; lvl++) {
    const baseY = 0.09 + (lvl / (levels - 1)) * 0.82;
    let prevUsed = false;
    for (let col = 0; col < n - 1; col++) {
      if (prevUsed) { prevUsed = false; continue; }
      if (rng() < 0.46) {
        const jitter = (rng() - 0.5) * (0.35 / levels);
        rungs.push({ col, y: Number(Math.max(0.06, Math.min(0.94, baseY + jitter)).toFixed(4)) });
        prevUsed = true;
      }
    }
  }
  // Ensure every adjacent gap has at least 1 rung so shuffle is truly mixed
  for (let col = 0; col < n - 1; col++) {
    if (!rungs.some((r) => r.col === col)) {
      rungs.push({ col, y: Number((0.15 + rng() * 0.7).toFixed(4)) });
    }
  }
  rungs.sort((a, b) => a.y - b.y);
  return { title: String(title || "Ladder Shuffle").slice(0, 48), players: cleanPlayers, prizes: cleanPrizes, rungs, seed };
}

export function traceLadderPath(ladder, startCol) {
  let col = startCol;
  const pts = [{ col, y: 0 }];
  for (const r of ladder.rungs) {
    if (r.col === col) {
      pts.push({ col, y: r.y });
      col = col + 1;
      pts.push({ col, y: r.y });
    } else if (r.col === col - 1) {
      pts.push({ col, y: r.y });
      col = col - 1;
      pts.push({ col, y: r.y });
    }
  }
  pts.push({ col, y: 1 });
  return { startCol, endCol: col, pts, color: PALETTE[startCol % PALETTE.length] };
}

export function renderLadderCardHtml(ladder, msgId) {
  const safe = (s) => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const players = ladder.players || [];
  const prizes = ladder.prizes || [];
  return `
    <div class="ladder-card" data-ladder-msg="${safe(msgId)}">
      <div class="ladder-head">
        <span class="ladder-title">${safe(ladder.title || "Ladder Shuffle")}</span>
        <div class="ladder-actions">
          <button class="ladder-btn primary" type="button" data-ladder-trace-all>Trace All</button>
          <button class="ladder-btn" type="button" data-ladder-reset>Reset</button>
        </div>
      </div>
      <div class="ladder-players" style="grid-template-columns:repeat(${players.length},1fr)">
        ${players.map((p, i) => `<button class="ladder-pill" type="button" data-ladder-pick="${i}" style="--lcol:${PALETTE[i % PALETTE.length]}">${safe(p)}</button>`).join("")}
      </div>
      <div class="ladder-canvas-wrap">
        <canvas class="ladder-canvas" width="320" height="170"></canvas>
      </div>
      <div class="ladder-prizes" style="grid-template-columns:repeat(${prizes.length},1fr)">
        ${prizes.map((pr, i) => `<div class="ladder-prize" data-ladder-prize="${i}">${safe(pr)}</div>`).join("")}
      </div>
      <div class="ladder-results" hidden></div>
    </div>`;
}

export function initLadderCard(cardEl, ladder) {
  if (!cardEl || !ladder || cardEl.dataset.ladderBound === "1") return;
  cardEl.dataset.ladderBound = "1";
  const canvas = cardEl.querySelector(".ladder-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const n = ladder.players.length;
  let animRaf = null;
  const completedPaths = new Map(); // playerIdx -> trace

  const colX = (col, w) => {
    const pad = w / (n * 2);
    return pad + (col / Math.max(1, n - 1)) * (w - pad * 2);
  };

  const drawBase = () => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(240, Math.round(rect.width || 320));
    const h = 170;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // Base legs + horizontal rungs
    ctx.strokeStyle = "rgba(180, 198, 232, 0.28)";
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    for (let i = 0; i < n; i++) {
      const x = colX(i, w);
      ctx.beginPath();
      ctx.moveTo(x, 6);
      ctx.lineTo(x, h - 6);
      ctx.stroke();
    }
    for (const r of ladder.rungs) {
      const y = 6 + r.y * (h - 12);
      ctx.beginPath();
      ctx.moveTo(colX(r.col, w), y);
      ctx.lineTo(colX(r.col + 1, w), y);
      ctx.stroke();
    }
    return { w, h };
  };

  const drawTrace = (trace, progress, w, h) => {
    const xy = trace.pts.map((p) => [colX(p.col, w), 6 + p.y * (h - 12)]);
    let totalLen = 0;
    const segLens = [];
    for (let i = 1; i < xy.length; i++) {
      const len = Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]);
      segLens.push(len);
      totalLen += len;
    }
    let rem = totalLen * progress;
    ctx.save();
    ctx.strokeStyle = trace.color;
    ctx.lineWidth = 3.4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.shadowColor = trace.color;
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.moveTo(xy[0][0], xy[0][1]);
    let headX = xy[0][0], headY = xy[0][1];
    for (let i = 1; i < xy.length; i++) {
      const len = segLens[i - 1];
      if (rem >= len) {
        ctx.lineTo(xy[i][0], xy[i][1]);
        headX = xy[i][0]; headY = xy[i][1];
        rem -= len;
      } else {
        const f = len > 0 ? rem / len : 0;
        headX = xy[i - 1][0] + (xy[i][0] - xy[i - 1][0]) * f;
        headY = xy[i - 1][1] + (xy[i][1] - xy[i - 1][1]) * f;
        ctx.lineTo(headX, headY);
        break;
      }
    }
    ctx.stroke();
    // Glowing animated tracer dot
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(headX, headY, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  const renderResultChips = () => {
    const resEl = cardEl.querySelector(".ladder-results");
    if (!completedPaths.size) { resEl.hidden = true; return; }
    resEl.hidden = false;
    resEl.innerHTML = Array.from(completedPaths.values())
      .sort((a, b) => a.startCol - b.startCol)
      .map((tr) => `<span class="ladder-res-chip" style="--lcol:${tr.color}"><strong>${ladder.players[tr.startCol]}</strong> → ${ladder.prizes[tr.endCol]}</span>`)
      .join("");
    cardEl.querySelectorAll(".ladder-prize").forEach((el) => {
      const idx = Number(el.dataset.ladderPrize);
      const hit = Array.from(completedPaths.values()).find((tr) => tr.endCol === idx);
      el.classList.toggle("revealed", !!hit);
      el.style.setProperty("--lcol", hit ? hit.color : "transparent");
    });
  };

  const animatePlayers = (indices) => {
    if (animRaf) cancelAnimationFrame(animRaf);
    const traces = indices.map((i) => traceLadderPath(ladder, i));
    const start = performance.now();
    const duration = 950;
    const step = (now) => {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 2.2);
      const { w, h } = drawBase();
      for (const done of completedPaths.values()) drawTrace(done, 1, w, h);
      for (const tr of traces) drawTrace(tr, eased, w, h);
      if (p < 1) {
        animRaf = requestAnimationFrame(step);
      } else {
        animRaf = null;
        for (const tr of traces) completedPaths.set(tr.startCol, tr);
        const { w: w2, h: h2 } = drawBase();
        for (const done of completedPaths.values()) drawTrace(done, 1, w2, h2);
        renderResultChips();
      }
    };
    animRaf = requestAnimationFrame(step);
  };

  requestAnimationFrame(() => drawBase());

  cardEl.addEventListener("click", (e) => {
    const pick = e.target.closest("[data-ladder-pick]");
    if (pick) {
      e.stopPropagation();
      const idx = Number(pick.dataset.ladderPick);
      animatePlayers([idx]);
      return;
    }
    if (e.target.closest("[data-ladder-trace-all]")) {
      e.stopPropagation();
      animatePlayers(Array.from({ length: n }, (_, i) => i));
      return;
    }
    if (e.target.closest("[data-ladder-reset]")) {
      e.stopPropagation();
      if (animRaf) cancelAnimationFrame(animRaf);
      completedPaths.clear();
      drawBase();
      renderResultChips();
    }
  });
}
