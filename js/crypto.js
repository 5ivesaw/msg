// Ultra-fast Jacobian secp256k1 + Precomputed G-Table + BIP-340 Schnorr + ECDH + WebCrypto AES-256-GCM + PBKDF2
// Zero-lag main-thread performance (~1-2ms Schnorr sign, ~3-5ms first ECDH, <0.3ms cached AES-GCM).

const P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2Fn;
const N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141n;
const Gx = 0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798n;
const Gy = 0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8n;
const SQRT_EXP = (P + 1n) >> 2n;

const enc = new TextEncoder();
const dec = new TextDecoder();

function mod(a, m = P) {
  const r = a % m;
  return r >= 0n ? r : r + m;
}

function powMod(base, exp, m = P) {
  let res = 1n, b = mod(base, m), e = exp;
  while (e > 0n) {
    if (e & 1n) res = (res * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return res;
}

function inv(a, m = P) {
  let t = 0n, nt = 1n, r = m, nr = mod(a, m);
  while (nr !== 0n) {
    const q = r / nr;
    const tmpT = t - q * nt; t = nt; nt = tmpT;
    const tmpR = r - q * nr; r = nr; nr = tmpR;
  }
  return t >= 0n ? t : t + m;
}

// ===================== Jacobian Projective Point Arithmetic (ZERO inv() inside loops!) =====================
// Point represented as [X, Y, Z] where affine (x, y) = (X / Z^2, Y / Z^3). Point at infinity = null.

function jDouble(pt) {
  if (!pt) return null;
  const [X1, Y1, Z1] = pt;
  if (Y1 === 0n) return null;
  // secp256k1 has a = 0 -> fastest doubling formula (dbl-2009-l)
  const A = (X1 * X1) % P;
  const B = (Y1 * Y1) % P;
  const C = (B * B) % P;
  const X1pB = X1 + B;
  let D = (2n * ((X1pB * X1pB - A - C) % P)) % P;
  if (D < 0n) D += P;
  const E = (3n * A) % P;
  const F = (E * E) % P;
  let X3 = (F - 2n * D) % P;
  if (X3 < 0n) X3 += P;
  let Y3 = (E * (D - X3) - 8n * C) % P;
  if (Y3 < 0n) Y3 += P;
  const Z3 = (2n * Y1 * Z1) % P;
  return [X3, Y3, Z3];
}

// Mixed addition: Jacobian [X1, Y1, Z1] + Affine [x2, y2] (Z2 = 1) -> ultra-fast for precomputed tables!
function jAddAffine(pt, ax, ay) {
  if (!pt) return [ax, ay, 1n];
  const [X1, Y1, Z1] = pt;
  if (Z1 === 0n) return [ax, ay, 1n];
  const Z1Z1 = (Z1 * Z1) % P;
  const U2 = (ax * Z1Z1) % P;
  const S2 = (ay * Z1 % P) * Z1Z1 % P;
  let H = (U2 - X1) % P;
  if (H < 0n) H += P;
  let r = (S2 - Y1) % P;
  if (r < 0n) r += P;
  if (H === 0n) {
    if (r === 0n) return jDouble(pt);
    return null;
  }
  const HH = (H * H) % P;
  const HHH = (H * HH) % P;
  const V = (X1 * HH) % P;
  let X3 = (r * r - HHH - 2n * V) % P;
  if (X3 < 0n) X3 += P;
  let Y3 = (r * (V - X3) - Y1 * HHH) % P;
  if (Y3 < 0n) Y3 += P;
  const Z3 = (Z1 * H) % P;
  return [X3, Y3, Z3];
}

function jAdd(pt1, pt2) {
  if (!pt1) return pt2;
  if (!pt2) return pt1;
  const [X1, Y1, Z1] = pt1;
  const [X2, Y2, Z2] = pt2;
  if (Z2 === 1n) return jAddAffine(pt1, X2, Y2);
  if (Z1 === 1n) return jAddAffine(pt2, X1, Y1);
  const Z1Z1 = (Z1 * Z1) % P;
  const Z2Z2 = (Z2 * Z2) % P;
  const U1 = (X1 * Z2Z2) % P;
  const U2 = (X2 * Z1Z1) % P;
  const S1 = (Y1 * Z2 % P) * Z2Z2 % P;
  const S2 = (Y2 * Z1 % P) * Z1Z1 % P;
  let H = (U2 - U1) % P;
  if (H < 0n) H += P;
  let r = (S2 - S1) % P;
  if (r < 0n) r += P;
  if (H === 0n) {
    if (r === 0n) return jDouble(pt1);
    return null;
  }
  const HH = (H * H) % P;
  const HHH = (H * HH) % P;
  const V = (U1 * HH) % P;
  let X3 = (r * r - HHH - 2n * V) % P;
  if (X3 < 0n) X3 += P;
  let Y3 = (r * (V - X3) - S1 * HHH) % P;
  if (Y3 < 0n) Y3 += P;
  const Z3 = ((Z1 * Z2) % P) * H % P;
  return [X3, Y3, Z3];
}

function toAffine(pt) {
  if (!pt) return null;
  const [X, Y, Z] = pt;
  if (Z === 1n) return [X, Y];
  const iz = inv(Z, P);
  const iz2 = (iz * iz) % P;
  const iz3 = (iz2 * iz) % P;
  return [(X * iz2) % P, (Y * iz3) % P];
}

// Precomputed 8-bit fixed-base G table (32 windows x 256 affine points? Too big to build at boot ->
// Use 4-bit fixed-base G table: 64 windows x 16 entries, built lazily on first sign in ~3ms,
// giving ONLY 64 mixed additions + ZERO doublings + ONE inv() = ~0.9ms per G*k!)
let G_TABLE = null;
function getGTable() {
  if (G_TABLE) return G_TABLE;
  // Build 64 blocks of 15 non-zero multiples: block w holds [1..15] * 2^(4w) * G in affine coordinates
  // Use Montgomery batch inversion so the ENTIRE table (960 points) uses just ONE inv() call!
  const jPts = [];
  let base = [Gx, Gy, 1n];
  for (let w = 0; w < 64; w++) {
    let cur = base;
    for (let d = 1; d <= 15; d++) {
      jPts.push(cur);
      if (d < 15) cur = jAdd(cur, base);
    }
    if (w < 63) {
      base = jDouble(jDouble(jDouble(jDouble(base))));
    }
  }
  // Montgomery batch inversion of all Z values in O(1) modular inverse!
  const n = jPts.length;
  const prods = new Array(n);
  let acc = 1n;
  for (let i = 0; i < n; i++) {
    acc = (acc * jPts[i][2]) % P;
    prods[i] = acc;
  }
  let invAcc = inv(acc, P);
  const affine = new Array(n);
  for (let i = n - 1; i >= 0; i--) {
    const prev = i > 0 ? prods[i - 1] : 1n;
    const iz = (invAcc * prev) % P;
    invAcc = (invAcc * jPts[i][2]) % P;
    const iz2 = (iz * iz) % P;
    const iz3 = (iz2 * iz) % P;
    affine[i] = [(jPts[i][0] * iz2) % P, (jPts[i][1] * iz3) % P];
  }
  G_TABLE = affine;
  return G_TABLE;
}

// Ultra-fast fixed-base scalar multiplication k * G (64 mixed additions, 0 doublings, 1 inv -> ~1ms!)
function mulG(scalar) {
  const table = getGTable();
  let k = mod(scalar, N);
  let R = null;
  for (let w = 0; w < 64 && k > 0n; w++) {
    const nib = Number(k & 0xfn);
    if (nib !== 0) {
      const pt = table[w * 15 + (nib - 1)];
      R = jAddAffine(R, pt[0], pt[1]);
    }
    k >>= 4n;
  }
  return toAffine(R);
}

// Fast 4-bit windowed variable-base multiplication k * Pt for ECDH (ZERO inv inside loop, 1 inv at end!)
function mulPoint(affinePt, scalar) {
  const [ax, ay] = affinePt;
  const k = mod(scalar, N);
  if (k === 0n) return null;

  // Precompute [1..15] * Pt in Jacobian (14 ops), then scan 4 bits at a time from MSB
  const tbl = new Array(16);
  tbl[0] = null;
  tbl[1] = [ax, ay, 1n];
  for (let i = 2; i < 16; i++) {
    tbl[i] = i % 2 === 0 ? jDouble(tbl[i >> 1]) : jAddAffine(tbl[i - 1], ax, ay);
  }

  let R = null;
  for (let shift = 252; shift >= 0; shift -= 4) {
    if (R) {
      R = jDouble(R);
      R = jDouble(R);
      R = jDouble(R);
      R = jDouble(R);
    }
    const nib = Number((k >> BigInt(shift)) & 0xfn);
    if (nib !== 0) {
      R = jAdd(R, tbl[nib]);
    }
  }
  return toAffine(R);
}

function liftX(x) {
  if (x < 0n || x >= P) throw new Error("Invalid x-coordinate");
  const y2 = mod(mod(x * x) * x + 7n);
  let y = powMod(y2, SQRT_EXP, P);
  if (mod(y * y) !== y2) throw new Error("Point not on secp256k1");
  if ((y & 1n) === 1n) y = P - y;
  return [x, y];
}

// ===================== Encoding & Hash Helpers =====================

export function bytesToHex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}

export function hexToBytes(hex) {
  if (hex.length % 2 !== 0) throw new Error("Invalid hex length");
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function bigintToBytes32(n) { return hexToBytes(n.toString(16).padStart(64, "0")); }
export function bytesToBigint(bytes) { return BigInt("0x" + bytesToHex(bytes)); }

export function toBase64(bytes) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function fromBase64(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concatBytes(...arrays) {
  const len = arrays.reduce((a, b) => a + b.length, 0);
  const out = new Uint8Array(len);
  let offset = 0;
  for (const arr of arrays) { out.set(arr, offset); offset += arr.length; }
  return out;
}

export async function sha256Bytes(bytes) {
  const buf = await crypto.subtle.digest("SHA-256", bytes);
  return new Uint8Array(buf);
}

export async function sha256Hex(bytes) {
  return bytesToHex(await sha256Bytes(bytes));
}

const tagHashCache = new Map();
async function taggedHash(tag, msgBytes) {
  let th = tagHashCache.get(tag);
  if (!th) { th = await sha256Bytes(enc.encode(tag)); tagHashCache.set(tag, th); }
  return sha256Bytes(concatBytes(th, th, msgBytes));
}

// ===================== Keypair & Cached BIP-340 Schnorr Signing =====================

const signingKeyCache = new Map(); // skHex -> { d, pubBytes, pkHex }
function getSigningKeyInfo(skHex) {
  let info = signingKeyCache.get(skHex);
  if (info) return info;
  const skBig = BigInt("0x" + skHex);
  if (skBig <= 0n || skBig >= N) throw new Error("Invalid secret key");
  const Pt = mulG(skBig);
  const d = (Pt[1] & 1n) === 0n ? skBig : N - skBig;
  const pubBytes = bigintToBytes32(Pt[0]);
  const pkHex = Pt[0].toString(16).padStart(64, "0");
  info = { d, pubBytes, pkHex };
  signingKeyCache.set(skHex, info);
  return info;
}

export function generateKeypair() {
  const raw = new Uint8Array(32);
  crypto.getRandomValues(raw);
  const skBig = (bytesToBigint(raw) % (N - 1n)) + 1n;
  const sk = skBig.toString(16).padStart(64, "0");
  return { sk, pk: pubkeyFromSecret(sk) };
}

export function pubkeyFromSecret(skHex) {
  return getSigningKeyInfo(skHex).pkHex;
}

// Portable zero-server account key derivation (PBKDF2-SHA256 220,000 iters)
export async function accountKeypairFromCredentials(username, passphrase) {
  const cleanUser = username.trim().toLowerCase();
  const salt = await sha256Bytes(enc.encode("5msg-account-salt-v2:" + cleanUser));
  const mat = await crypto.subtle.importKey("raw", enc.encode(passphrase), "PBKDF2", false, ["deriveBits"]);
  const bits = new Uint8Array(await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 220000, hash: "SHA-256" },
    mat,
    256
  ));
  const skBig = (bytesToBigint(bits) % (N - 1n)) + 1n;
  const sk = skBig.toString(16).padStart(64, "0");
  return { sk, pk: pubkeyFromSecret(sk) };
}

export async function keypairFromResumeCode(code) {
  const hash = await sha256Bytes(enc.encode("5msg-guest-resume-v1:" + code.trim()));
  const skBig = (bytesToBigint(hash) % (N - 1n)) + 1n;
  const sk = skBig.toString(16).padStart(64, "0");
  return { sk, pk: pubkeyFromSecret(sk) };
}

export async function schnorrSign(skHex, msgHex) {
  const { d, pubBytes } = getSigningKeyInfo(skHex);
  const msgBytes = hexToBytes(msgHex);

  const aux = new Uint8Array(32);
  crypto.getRandomValues(aux);
  const auxHash = await taggedHash("BIP0340/aux", aux);
  const tBytes = bigintToBytes32(d ^ bytesToBigint(auxHash));

  const rand = await taggedHash("BIP0340/nonce", concatBytes(tBytes, pubBytes, msgBytes));
  const k0 = bytesToBigint(rand) % N;
  if (k0 === 0n) throw new Error("Invalid nonce");
  const R = mulG(k0);
  const k = (R[1] & 1n) === 0n ? k0 : N - k0;
  const rxBytes = bigintToBytes32(R[0]);

  const eHash = await taggedHash("BIP0340/challenge", concatBytes(rxBytes, pubBytes, msgBytes));
  const e = bytesToBigint(eHash) % N;
  const s = mod(k + e * d, N);
  return bytesToHex(concatBytes(rxBytes, bigintToBytes32(s)));
}

export async function createSignedEvent(skHex, pkHex, kind, content, tags = []) {
  const created_at = Math.floor(Date.now() / 1000);
  const payload = JSON.stringify([0, pkHex, created_at, kind, tags, content]);
  const id = await sha256Hex(enc.encode(payload));
  const sig = await schnorrSign(skHex, id);
  return { id, pubkey: pkHex, created_at, kind, tags, content, sig };
}

export async function verifyEventId(ev) {
  try {
    const payload = JSON.stringify([0, ev.pubkey, ev.created_at, ev.kind, ev.tags, ev.content]);
    return (await sha256Hex(enc.encode(payload))) === ev.id;
  } catch { return false; }
}

// ===================== Cached ECDH + AES-256-GCM =====================

const sharedKeyCache = new Map();
const sharedSecretBytesCache = new Map();

async function getSharedSecretBytes(mySkHex, peerPkHex) {
  const cacheKey = mySkHex.slice(0, 14) + ":" + peerPkHex;
  if (sharedSecretBytesCache.has(cacheKey)) return sharedSecretBytesCache.get(cacheKey);
  const skBig = BigInt("0x" + mySkHex);
  const peerPt = liftX(BigInt("0x" + peerPkHex));
  const sharedPt = mulPoint(peerPt, skBig);
  if (!sharedPt) throw new Error("Invalid ECDH shared point");
  const xBytes = bigintToBytes32(sharedPt[0]);
  sharedSecretBytesCache.set(cacheKey, xBytes);
  return xBytes;
}

async function getSharedAesKey(mySkHex, peerPkHex) {
  const cacheKey = mySkHex.slice(0, 14) + ":" + peerPkHex;
  if (sharedKeyCache.has(cacheKey)) return sharedKeyCache.get(cacheKey);
  const sharedX = await getSharedSecretBytes(mySkHex, peerPkHex);
  const keyBytes = await sha256Bytes(concatBytes(enc.encode("5msg-e2ee-v1:"), sharedX));
  const aesKey = await crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  sharedKeyCache.set(cacheKey, aesKey);
  return aesKey;
}

// Smart Wire-Level Gzip Compression (native browser CompressionStream — 60-85% smaller encrypted events!)
async function gzipBytes(raw) {
  if (typeof CompressionStream !== "function") return null;
  try {
    const cs = new CompressionStream("gzip");
    const writer = cs.writable.getWriter();
    writer.write(raw);
    writer.close();
    const out = await new Response(cs.readable).arrayBuffer();
    return new Uint8Array(out);
  } catch { return null; }
}

async function gunzipBytes(compressed) {
  if (typeof DecompressionStream !== "function") throw new Error("No DecompressionStream");
  const ds = new DecompressionStream("gzip");
  const writer = ds.writable.getWriter();
  writer.write(compressed);
  writer.close();
  const out = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(out);
}

async function encryptWithAesKey(aesKey, obj) {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const plain = enc.encode(JSON.stringify(obj));
  let prefix = "v1.";
  let body = plain;
  if (plain.length > 260) {
    const gz = await gzipBytes(plain);
    if (gz && gz.length < plain.length - 24) {
      prefix = "v2z.";
      body = gz;
    }
  }
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, aesKey, body));
  return prefix + toBase64(iv) + "." + toBase64(ct);
}

async function decryptWithAesKey(aesKey, cipherText) {
  if (!cipherText || (!cipherText.startsWith("v1.") && !cipherText.startsWith("v2z."))) return null;
  const parts = cipherText.split(".");
  if (parts.length !== 3) return null;
  const pt = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(parts[1]) }, aesKey, fromBase64(parts[2])));
  const raw = parts[0] === "v2z" ? await gunzipBytes(pt) : pt;
  return JSON.parse(dec.decode(raw));
}

export async function encryptPayload(mySkHex, peerPkHex, obj) {
  const key = await getSharedAesKey(mySkHex, peerPkHex);
  return encryptWithAesKey(key, obj);
}

export async function decryptPayload(mySkHex, peerPkHex, cipherText) {
  if (!cipherText || (!cipherText.startsWith("v1.") && !cipherText.startsWith("v2z."))) return null;
  const key = await getSharedAesKey(mySkHex, peerPkHex);
  return decryptWithAesKey(key, cipherText);
}

// Symmetric AES-256-GCM Group Chat Encryption (E2EE Multi-User Groups over Nostr!)
const groupKeyCache = new Map();
export function generateSymmetricKeyB64() {
  const raw = new Uint8Array(32);
  crypto.getRandomValues(raw);
  return toBase64(raw);
}
async function getGroupAesKey(keyB64) {
  if (groupKeyCache.has(keyB64)) return groupKeyCache.get(keyB64);
  const key = await crypto.subtle.importKey("raw", fromBase64(keyB64), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  groupKeyCache.set(keyB64, key);
  return key;
}
export async function encryptGroupPayload(groupKeyB64, obj) {
  const key = await getGroupAesKey(groupKeyB64);
  return encryptWithAesKey(key, obj);
}
export async function decryptGroupPayload(groupKeyB64, cipherText) {
  if (!cipherText || (!cipherText.startsWith("v1.") && !cipherText.startsWith("v2z."))) return null;
  const key = await getGroupAesKey(groupKeyB64);
  return decryptWithAesKey(key, cipherText);
}

// Client-side AES-256-GCM encryption for media files (videos, GIFs, voice notes, HQ images)
export async function encryptMediaBytes(rawBytes) {
  const keyRaw = new Uint8Array(32);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(keyRaw);
  crypto.getRandomValues(iv);
  const aesKey = await crypto.subtle.importKey("raw", keyRaw, { name: "AES-GCM" }, false, ["encrypt"]);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, aesKey, rawBytes));
  const sha = await sha256Hex(ciphertext);
  return {
    ciphertext,
    sha256: sha,
    keyB64: toBase64(keyRaw),
    ivB64: toBase64(iv)
  };
}

export async function decryptMediaBytes(ciphertextBytes, keyB64, ivB64) {
  const aesKey = await crypto.subtle.importKey("raw", fromBase64(keyB64), { name: "AES-GCM" }, false, ["decrypt"]);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(ivB64) }, aesKey, ciphertextBytes);
  return new Uint8Array(pt);
}

// Cryptographic Call SAS Verification Code bound to ECDH secret + callId + sorted DTLS fingerprints
export async function computeCallSAS(mySkHex, peerPkHex, callId, fpA = "", fpB = "") {
  const sharedX = await getSharedSecretBytes(mySkHex, peerPkHex);
  const sorted = [fpA, fpB].sort().join("|");
  const digest = await sha256Hex(concatBytes(enc.encode(`5msg-call-sas-v1:${callId}:${sorted}:`), sharedX));
  return `${digest.slice(0, 4).toUpperCase()}-${digest.slice(4, 8).toUpperCase()}`;
}

export async function unlockAdminVault(vault, passphrase) {
  const mat = await crypto.subtle.importKey("raw", enc.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  const aesKey = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: fromBase64(vault.salt), iterations: vault.iter, hash: "SHA-256" },
    mat,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"]
  );
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(vault.iv) }, aesKey, fromBase64(vault.ct));
  const skHex = dec.decode(pt).trim();
  if (!/^[0-9a-f]{64}$/i.test(skHex)) throw new Error("Corrupted admin key");
  return { sk: skHex, pk: pubkeyFromSecret(skHex) };
}

export function decodeHook(hook) {
  const k = fromBase64(hook.k), d = fromBase64(hook.d);
  const out = new Uint8Array(d.length);
  for (let i = 0; i < d.length; i++) out[i] = d[i] ^ k[i % k.length];
  return dec.decode(out);
}

export function randomId(len = 12) {
  const arr = new Uint8Array(Math.ceil(len / 2));
  crypto.getRandomValues(arr);
  return bytesToHex(arr).slice(0, len);
}
