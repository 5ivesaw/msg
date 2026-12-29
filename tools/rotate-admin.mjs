#!/usr/bin/env node
// Helper script to rotate your Admin passphrase or Discord webhook URL anytime.
// Usage: node tools/rotate-admin.mjs --passphrase "your-new-passphrase" [--webhook "https://discord.com/api/webhooks/..."]

import { webcrypto } from "crypto";
const subtle = webcrypto.subtle;

const P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2Fn;
const N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141n;
const Gx = 0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798n;
const Gy = 0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8n;
const mod = (a, m = P) => ((a % m) + m) % m;
function inv(a, m = P) {
  let t = 0n, nt = 1n, r = m, nr = mod(a, m);
  while (nr !== 0n) { const q = r / nr; [t, nt] = [nt, t - q * nt]; [r, nr] = [nr, r - q * nr]; }
  return mod(t, m);
}
function ptAdd(A, B) {
  if (!A) return B; if (!B) return A;
  const [x1, y1] = A, [x2, y2] = B;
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
function ptMul(Pt, k) {
  let R = null, Q = Pt, n = k;
  while (n > 0n) { if (n & 1n) R = ptAdd(R, Q); Q = ptAdd(Q, Q); n >>= 1n; }
  return R;
}

const args = process.argv.slice(2);
const getArg = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : null;
};

const passphrase = getArg("--passphrase");
const webhook = getArg("--webhook");
const existingSk = getArg("--keep-sk");

if (!passphrase && !webhook) {
  console.log("Usage:\n  node tools/rotate-admin.mjs --passphrase \"new-strong-passphrase\" [--keep-sk <64hex>] [--webhook \"https://...\"]");
  process.exit(1);
}

const out = {};

if (passphrase) {
  let skHex = existingSk;
  if (!skHex) {
    const raw = new Uint8Array(32);
    webcrypto.getRandomValues(raw);
    const skBig = (BigInt("0x" + Buffer.from(raw).toString("hex")) % (N - 1n)) + 1n;
    skHex = skBig.toString(16).padStart(64, "0");
  }
  const pubPt = ptMul([Gx, Gy], BigInt("0x" + skHex));
  out.adminPubkey = pubPt[0].toString(16).padStart(64, "0");
  const salt = new Uint8Array(16), iv = new Uint8Array(12);
  webcrypto.getRandomValues(salt); webcrypto.getRandomValues(iv);
  const mat = await subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  const key = await subtle.deriveKey({ name: "PBKDF2", salt, iterations: 310000, hash: "SHA-256" }, mat, { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
  const ct = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(skHex)));
  out.adminVault = { v: 1, iter: 310000, salt: Buffer.from(salt).toString("base64"), iv: Buffer.from(iv).toString("base64"), ct: Buffer.from(ct).toString("base64") };
}

if (webhook) {
  const k = new Uint8Array(16);
  webcrypto.getRandomValues(k);
  const raw = new TextEncoder().encode(webhook);
  const d = raw.map((b, i) => b ^ k[i % k.length]);
  out.hook = { k: Buffer.from(k).toString("base64"), d: Buffer.from(d).toString("base64") };
}

console.log("Paste into js/config.js:\n");
console.log(JSON.stringify(out, null, 2));
