// Pure-JS Standards-Compliant QR Code Byte-Mode Encoder (Zero external APIs — private local SVG!)
// Supports Version 1..10 (up to 271 UTF-8 bytes at ECC-L) — ideal for Msg #u/<pubkey> invite links!

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  return (a === 0 || b === 0) ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(deg) {
  let poly = [1];
  for (let i = 0; i < deg; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEcc(data, eccLen) {
  const gen = rsGeneratorPoly(eccLen);
  const res = new Uint8Array(eccLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[eccLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < eccLen; j++) res[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return res;
}

// Version 1..10 ECC-L specs: [dataCodewords, eccPerBlock, blocksG1, dataG1, blocksG2, dataG2, alignCoords]
const VER_L = [
  null,
  [19, 7, 1, 19, 0, 0, []],
  [34, 10, 1, 34, 0, 0, [6, 18]],
  [55, 15, 1, 55, 0, 0, [6, 22]],
  [80, 20, 1, 80, 0, 0, [6, 26]],
  [108, 26, 1, 108, 0, 0, [6, 30]],
  [136, 18, 2, 68, 0, 0, [6, 34]],
  [156, 20, 2, 78, 0, 0, [6, 22, 38]],
  [194, 24, 2, 97, 0, 0, [6, 24, 42]],
  [232, 30, 2, 116, 0, 0, [6, 26, 46]],
  [274, 18, 2, 68, 2, 69, [6, 28, 50]]
];

function bchFormatBits(mask) {
  // ECC-L = 01
  const data = (0b01 << 3) | mask;
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function bchVersionBits(ver) {
  let rem = ver << 12;
  for (let i = 17; i >= 12; i--) {
    if ((rem >> i) & 1) rem ^= 0x1f25 << (i - 12);
  }
  return (ver << 12) | rem;
}

export function encodeQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text));
  let ver = 0;
  for (let v = 1; v <= 10; v++) {
    const countBits = v < 10 ? 8 : 16;
    const capBits = VER_L[v][0] * 8;
    if (4 + countBits + bytes.length * 8 <= capBits) { ver = v; break; }
  }
  if (!ver) throw new Error("QR payload too long");

  const [totalData, eccPerBlock, b1, d1, b2, d2, align] = VER_L[ver];
  const bits = [];
  const pushBits = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1); };
  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, ver < 10 ? 8 : 16);
  for (const b of bytes) pushBits(b, 8);
  const capBits = totalData * 8;
  for (let i = 0; i < 4 && bits.length < capBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const padBytes = [0xec, 0x11];
  let pi = 0;
  while (bits.length < capBits) { pushBits(padBytes[pi++ & 1], 8); }

  const dataBytes = new Uint8Array(totalData);
  for (let i = 0; i < totalData; i++) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i * 8 + j];
    dataBytes[i] = v;
  }

  // Split into blocks + interleave data & ECC
  const dataBlocks = [];
  const eccBlocks = [];
  let off = 0;
  for (let i = 0; i < b1; i++) {
    const blk = dataBytes.subarray(off, off + d1);
    off += d1;
    dataBlocks.push(blk);
    eccBlocks.push(rsComputeEcc(blk, eccPerBlock));
  }
  for (let i = 0; i < b2; i++) {
    const blk = dataBytes.subarray(off, off + d2);
    off += d2;
    dataBlocks.push(blk);
    eccBlocks.push(rsComputeEcc(blk, eccPerBlock));
  }

  const finalCodewords = [];
  const maxDataLen = Math.max(d1, d2);
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) if (i < blk.length) finalCodewords.push(blk[i]);
  }
  for (let i = 0; i < eccPerBlock; i++) {
    for (const blk of eccBlocks) finalCodewords.push(blk[i]);
  }

  const size = ver * 4 + 17;
  const mod = Array.from({ length: size }, () => new Uint8Array(size));
  const isFn = Array.from({ length: size }, () => new Uint8Array(size));
  const setFn = (r, c, v) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    mod[r][c] = v ? 1 : 0;
    isFn[r][c] = 1;
  };

  // Finder patterns + separators
  const drawFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const dark = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6 &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFn(r0 + dr, c0 + dc, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFn(6, i, i % 2 === 0);
    setFn(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  for (const r of align) {
    for (const c of align) {
      if (isFn[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFn(r + dr, c + dc, dark);
        }
      }
    }
  }

  // Reserve format info & dark module
  for (let i = 0; i <= 8; i++) {
    if (!isFn[8][i]) setFn(8, i, 0);
    if (!isFn[i][8]) setFn(i, 8, 0);
  }
  for (let i = size - 8; i < size; i++) {
    setFn(8, i, 0);
    setFn(i, 8, 0);
  }
  setFn(size - 8, 8, 1);

  // Version info (v >= 7)
  if (ver >= 7) {
    const vb = bchVersionBits(ver);
    for (let i = 0; i < 18; i++) {
      const bit = (vb >> i) & 1;
      const r = Math.floor(i / 3), c = size - 11 + (i % 3);
      setFn(r, c, bit);
      setFn(c, r, bit);
    }
  }

  // Place data bits in zigzag
  let bitIdx = 0;
  const totalBits = finalCodewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      const up = ((right + 1) & 2) === 0;
      const r = up ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (isFn[r][c]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (finalCodewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        mod[r][c] = bit;
      }
    }
  }

  // Pick mask 0..7 minimizing run penalty
  const maskFn = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (_, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2 + (r * c) % 3) === 0,
    (r, c) => (((r * c) % 2 + (r * c) % 3) % 2) === 0,
    (r, c) => (((r + c) % 2 + (r * c) % 3) % 2) === 0
  ];

  let bestMask = 0, bestScore = Infinity;
  for (let m = 0; m < 8; m++) {
    let score = 0;
    for (let r = 0; r < size; r++) {
      let run = 1, prev = mod[r][0] ^ (isFn[r][0] ? 0 : (maskFn[m](r, 0) ? 1 : 0));
      for (let c = 1; c < size; c++) {
        const cur = mod[r][c] ^ (isFn[r][c] ? 0 : (maskFn[m](r, c) ? 1 : 0));
        if (cur === prev) { run++; if (run === 5) score += 3; else if (run > 5) score += 1; }
        else { run = 1; prev = cur; }
      }
    }
    if (score < bestScore) { bestScore = score; bestMask = m; }
  }

  // Apply best mask
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!isFn[r][c] && maskFn[bestMask](r, c)) mod[r][c] ^= 1;
    }
  }

  // Write format bits
  const fb = bchFormatBits(bestMask);
  for (let i = 0; i <= 5; i++) setFn(8, i, (fb >> i) & 1);
  setFn(8, 7, (fb >> 6) & 1);
  setFn(8, 8, (fb >> 7) & 1);
  setFn(7, 8, (fb >> 8) & 1);
  for (let i = 9; i < 15; i++) setFn(14 - i, 8, (fb >> i) & 1);
  for (let i = 0; i < 8; i++) setFn(size - 1 - i, 8, (fb >> i) & 1);
  for (let i = 8; i < 15; i++) setFn(8, size - 15 + i, (fb >> i) & 1);
  setFn(size - 8, 8, 1);

  return mod;
}

export function renderQrSvg(text, pixelSize = 188) {
  const mat = encodeQrMatrix(text);
  const n = mat.length;
  const q = 3; // quiet zone
  const dim = n + q * 2;
  let d = "";
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (mat[r][c]) d += `M${c + q},${r + q}h1v1h-1z`;
    }
  }
  return `<svg width="${pixelSize}" height="${pixelSize}" viewBox="0 0 ${dim} ${dim}" xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges"><rect width="${dim}" height="${dim}" rx="1.5" fill="#ffffff"/><path d="${d}" fill="#0b0f18"/></svg>`;
}
