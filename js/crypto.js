// Pure JS BigInt secp256k1 + BIP-340 Schnorr + ECDH + WebCrypto AES-256-GCM + PBKDF2
// Zero external dependencies — works offline/behind cafe firewalls with <5ms per op.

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
  let res = 1n;
  let b = mod(base, m);
  let e = exp;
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
    [t, nt] = [nt, t - q * nt];
    [r, nr] = [nr, r - q * nr];
  }
  return mod(t, m);
}

function ptAdd(A, B) {
  if (!A) return B;
  if (!B) return A;
  const [x1, y1] = A;
  const [x2, y2] = B;
  if (x1 === x2) {
    if (y1 !== y2) return null;
    const lam = mod(3n * x1 * x1 * inv(2n * y1));
    const x3 = mod(lam * lam - 2n * x1);
    return [x3, mod(lam * (x1 - x3) - y1)];
  }
  const lam = mod((y2 - y1) * inv(x2 - x1));
  const x3 = mod(lam * lam - x1 - x2);
  return [x3, mod(lam * (x1 - x3) - y1)];
}

function ptMul(Pt, scalar) {
  let R = null;
  let Q = Pt;
  let k = mod(scalar, N);
  while (k > 0n) {
    if (k & 1n) R = ptAdd(R, Q);
    Q = ptAdd(Q, Q);
    k >>= 1n;
  }
  return R;
}

function liftX(x) {
  if (x < 0n || x >= P) throw new Error("Invalid x-coordinate");
  const y2 = mod(mod(x * x) * x + 7n);
  let y = powMod(y2, SQRT_EXP, P);
  if (mod(y * y) !== y2) throw new Error("Point not on secp256k1");
  if ((y & 1n) === 1n) y = P - y;
  return [x, y];
}

export function bytesToHex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

export function hexToBytes(hex) {
  if (hex.length % 2 !== 0) throw new Error("Invalid hex length");
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bigintToBytes32(n) {
  return hexToBytes(n.toString(16).padStart(64, "0"));
}

export function bytesToBigint(bytes) {
  return BigInt("0x" + bytesToHex(bytes));
}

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
  for (const arr of arrays) {
    out.set(arr, offset);
    offset += arr.length;
  }
  return out;
}

async function sha256(bytes) {
  const buf = await crypto.subtle.digest("SHA-256", bytes);
  return new Uint8Array(buf);
}

const tagHashCache = new Map();
async function taggedHash(tag, msgBytes) {
  let th = tagHashCache.get(tag);
  if (!th) {
    th = await sha256(enc.encode(tag));
    tagHashCache.set(tag, th);
  }
  return sha256(concatBytes(th, th, msgBytes));
}

export function generateKeypair() {
  const raw = new Uint8Array(32);
  crypto.getRandomValues(raw);
  const skBig = (bytesToBigint(raw) % (N - 1n)) + 1n;
  const skHex = skBig.toString(16).padStart(64, "0");
  const pubPt = ptMul([Gx, Gy], skBig);
  const pkHex = pubPt[0].toString(16).padStart(64, "0");
  return { sk: skHex, pk: pkHex };
}

export function pubkeyFromSecret(skHex) {
  const skBig = BigInt("0x" + skHex);
  if (skBig <= 0n || skBig >= N) throw new Error("Invalid secret key");
  const pt = ptMul([Gx, Gy], skBig);
  return pt[0].toString(16).padStart(64, "0");
}

// Deterministic keypair from a short guest resume code (optional convenience for cafe switches)
export async function keypairFromResumeCode(code) {
  const hash = await sha256(enc.encode("5msg-guest-resume-v1:" + code.trim()));
  const skBig = (bytesToBigint(hash) % (N - 1n)) + 1n;
  const sk = skBig.toString(16).padStart(64, "0");
  return { sk, pk: pubkeyFromSecret(sk) };
}

export async function schnorrSign(skHex, msgHex) {
  const skBig = BigInt("0x" + skHex);
  const msgBytes = hexToBytes(msgHex);
  const Pt = ptMul([Gx, Gy], skBig);
  const d = (Pt[1] & 1n) === 0n ? skBig : N - skBig;
  const pubBytes = bigintToBytes32(Pt[0]);

  const aux = new Uint8Array(32);
  crypto.getRandomValues(aux);
  const auxHash = await taggedHash("BIP0340/aux", aux);
  const tBig = d ^ bytesToBigint(auxHash);
  const tBytes = bigintToBytes32(tBig);

  const rand = await taggedHash("BIP0340/nonce", concatBytes(tBytes, pubBytes, msgBytes));
  const k0 = bytesToBigint(rand) % N;
  if (k0 === 0n) throw new Error("Invalid nonce");
  const R = ptMul([Gx, Gy], k0);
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
  const idBytes = await sha256(enc.encode(payload));
  const id = bytesToHex(idBytes);
  const sig = await schnorrSign(skHex, id);
  return { id, pubkey: pkHex, created_at, kind, tags, content, sig };
}

export async function verifyEventId(ev) {
  try {
    const payload = JSON.stringify([0, ev.pubkey, ev.created_at, ev.kind, ev.tags, ev.content]);
    const idBytes = await sha256(enc.encode(payload));
    return bytesToHex(idBytes) === ev.id;
  } catch {
    return false;
  }
}

// Symmetric ECDH shared key cache: (mySk + ":" + peerPk) -> CryptoKey
const sharedKeyCache = new Map();

async function getSharedAesKey(mySkHex, peerPkHex) {
  const cacheKey = mySkHex.slice(0, 12) + ":" + peerPkHex;
  if (sharedKeyCache.has(cacheKey)) return sharedKeyCache.get(cacheKey);

  const skBig = BigInt("0x" + mySkHex);
  const peerPt = liftX(BigInt("0x" + peerPkHex));
  const sharedPt = ptMul(peerPt, skBig);
  if (!sharedPt) throw new Error("Invalid ECDH shared point");

  const sharedX = bigintToBytes32(sharedPt[0]);
  const keyBytes = await sha256(concatBytes(enc.encode("5msg-e2ee-v1:"), sharedX));
  const aesKey = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"]
  );
  sharedKeyCache.set(cacheKey, aesKey);
  return aesKey;
}

export async function encryptPayload(mySkHex, peerPkHex, obj) {
  const key = await getSharedAesKey(mySkHex, peerPkHex);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const plaintext = enc.encode(JSON.stringify(obj));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext));
  return "v1." + toBase64(iv) + "." + toBase64(ct);
}

export async function decryptPayload(mySkHex, peerPkHex, cipherText) {
  if (!cipherText || !cipherText.startsWith("v1.")) return null;
  const parts = cipherText.split(".");
  if (parts.length !== 3) return null;
  const key = await getSharedAesKey(mySkHex, peerPkHex);
  const iv = fromBase64(parts[1]);
  const ct = fromBase64(parts[2]);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
  return JSON.parse(dec.decode(pt));
}

export async function unlockAdminVault(vault, passphrase) {
  const salt = fromBase64(vault.salt);
  const iv = fromBase64(vault.iv);
  const ct = fromBase64(vault.ct);
  const mat = await crypto.subtle.importKey("raw", enc.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  const aesKey = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: vault.iter, hash: "SHA-256" },
    mat,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"]
  );
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, aesKey, ct);
  const skHex = dec.decode(pt).trim();
  if (!/^[0-9a-f]{64}$/i.test(skHex)) throw new Error("Corrupted admin key");
  return { sk: skHex, pk: pubkeyFromSecret(skHex) };
}

export function decodeHook(hook) {
  const k = fromBase64(hook.k);
  const d = fromBase64(hook.d);
  const out = new Uint8Array(d.length);
  for (let i = 0; i < d.length; i++) out[i] = d[i] ^ k[i % k.length];
  return dec.decode(out);
}

export function randomId(len = 12) {
  const arr = new Uint8Array(Math.ceil(len / 2));
  crypto.getRandomValues(arr);
  return bytesToHex(arr).slice(0, len);
}
