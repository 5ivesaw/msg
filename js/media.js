// Client-side AES-256-GCM Encrypted Media (Images, GIFs, Videos, Voice Notes, Files)
// + Blossom BUD-02 Uploader + Real Voice Recorder + Rich Link Embeds

import { APP_CONFIG } from "./config.js?v=3009";
import { createSignedEvent, decryptMediaBytes, encryptMediaBytes, toBase64 } from "./crypto.js?v=3009";
import { compressImageFile } from "./storage.js?v=3009";

// Cache decrypted blob URLs by encrypted URL or media ID so media never re-downloads
const decryptedUrlCache = new Map();
const pendingDecrypts = new Map();

export function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function classifyFile(file) {
  const mime = (file.type || "").toLowerCase();
  const name = (file.name || "").toLowerCase();
  if (mime === "image/gif" || name.endsWith(".gif")) return "gif";
  if (mime.startsWith("image/")) return "image";
  // Check audio BEFORE .webm video extension so audio/webm voice notes NEVER classify as video!
  if (mime.startsWith("audio/") || /\.(ogg|opus|mp3|wav|m4a|aac|flac)$/.test(name)) return "audio";
  if (mime.startsWith("video/") || /\.(mp4|webm|mov|m4v)$/.test(name)) return "video";
  return "file";
}

function readAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ""));
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

// Prepare & encrypt any media attachment (image, GIF, video, voice note, file)
// Small files (< 40 KB) go inline E2EE directly inside the Nostr event;
// Larger files (up to 15 MB) are AES-256-GCM encrypted in browser and uploaded as opaque ciphertext via BUD-02.
export async function prepareEncryptedMedia(fileOrBlob, skHex, pkHex, { name, durationSec, forceKind } = {}) {
  const fileName = name || fileOrBlob.name || "attachment";
  const mime = fileOrBlob.type || "application/octet-stream";
  const kind = forceKind || classifyFile({ type: mime, name: fileName });

  if (fileOrBlob.size > APP_CONFIG.maxMediaBytes) {
    throw new Error(`File exceeds ${Math.round(APP_CONFIG.maxMediaBytes / 1048576)} MB limit`);
  }

  // Fast-path inline E2EE for standard static images under 120 KB (compress to crisp <= 40 KB WebP)
  if (kind === "image" && fileOrBlob.size < 450_000) {
    try {
      const compact = await compressImageFile(fileOrBlob, { maxDim: 1100, maxBytes: 40000, square: false });
      if (compact && compact.length <= 42000) {
        return {
          kind: "image",
          mime: "image/webp",
          name: fileName,
          size: Math.round(compact.length * 0.75),
          inlineData: compact,
          encrypted: true
        };
      }
    } catch {}
  }

  // Fast-path inline E2EE for tiny GIFs / short voice notes (< 32 KB raw -> ~42 KB base64)
  if (fileOrBlob.size <= 31_000) {
    const dataUrl = await readAsDataUrl(fileOrBlob);
    return {
      kind,
      mime,
      name: fileName,
      size: fileOrBlob.size,
      duration: durationSec || null,
      inlineData: dataUrl,
      encrypted: true
    };
  }

  // Encrypt raw bytes locally with AES-256-GCM and upload ciphertext to Blossom (BUD-02)
  const rawBytes = new Uint8Array(await fileOrBlob.arrayBuffer());
  const enc = await encryptMediaBytes(rawBytes);

  const exp = Math.floor(Date.now() / 1000) + 300;
  const authEv = await createSignedEvent(skHex, pkHex, 24242, "Upload encrypted media", [
    ["t", "upload"],
    ["x", enc.sha256],
    ["expiration", String(exp)]
  ]);
  const authHeader = "Nostr " + toBase64(new TextEncoder().encode(JSON.stringify(authEv)));

  let uploadedUrl = null;
  let lastErr = null;
  for (const endpoint of APP_CONFIG.encryptedBlossomServers) {
    try {
      const res = await fetch(endpoint, {
        method: "PUT",
        headers: {
          "Authorization": authHeader,
          "Content-Type": "application/octet-stream"
        },
        body: enc.ciphertext
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json?.url) {
        uploadedUrl = json.url;
        break;
      }
    } catch (err) {
      lastErr = err;
    }
  }

  if (!uploadedUrl) {
    // Last-resort compressed inline fallback for images if blob relay temporarily fails
    if (kind === "image") {
      const fallback = await compressImageFile(fileOrBlob, { maxDim: 760, maxBytes: 42000, square: false });
      return {
        kind: "image",
        mime: "image/webp",
        name: fileName,
        size: Math.round(fallback.length * 0.75),
        inlineData: fallback,
        encrypted: true
      };
    }
    throw new Error(`Encrypted media upload failed (${lastErr?.message || "network"})`);
  }

  // Pre-warm local blob URL cache so sender sees it instantly without re-downloading
  const localUrl = URL.createObjectURL(new Blob([rawBytes], { type: mime }));
  decryptedUrlCache.set(uploadedUrl, localUrl);

  return {
    kind,
    mime,
    name: fileName,
    size: fileOrBlob.size,
    duration: durationSec || null,
    url: uploadedUrl,
    key: enc.keyB64,
    iv: enc.ivB64,
    sha256: enc.sha256,
    encrypted: true
  };
}

// Fetch encrypted blob from Blossom & decrypt locally in browser -> object URL
export async function resolveMediaObjectUrl(media) {
  if (!media) return null;
  if (media.inlineData) return media.inlineData;
  if (!media.url) return null;
  if (decryptedUrlCache.has(media.url)) return decryptedUrlCache.get(media.url);
  if (pendingDecrypts.has(media.url)) return pendingDecrypts.get(media.url);

  const task = (async () => {
    const res = await fetch(media.url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const ct = new Uint8Array(await res.arrayBuffer());
    const raw = media.key && media.iv ? await decryptMediaBytes(ct, media.key, media.iv) : ct;
    const objUrl = URL.createObjectURL(new Blob([raw], { type: media.mime || "application/octet-stream" }));
    decryptedUrlCache.set(media.url, objUrl);
    pendingDecrypts.delete(media.url);
    return objUrl;
  })().catch((err) => {
    pendingDecrypts.delete(media.url);
    throw err;
  });

  pendingDecrypts.set(media.url, task);
  return task;
}

export function getCachedMediaUrl(media) {
  if (!media) return null;
  if (media.inlineData) return media.inlineData;
  if (media.url && decryptedUrlCache.has(media.url)) return decryptedUrlCache.get(media.url);
  return null;
}

// ===================== Rich Link Embeds (YouTube, GIFs, Images, Videos) =====================

export function extractEmbeds(text) {
  if (!text) return [];
  const urls = text.match(/https?:\/\/[^\s<>()]+/gi);
  if (!urls) return [];

  const embeds = [];
  const seen = new Set();

  for (const rawUrl of urls.slice(0, 3)) {
    const clean = rawUrl.replace(/[.,!?;:]+$/, "");
    if (seen.has(clean)) continue;
    seen.add(clean);

    // YouTube
    const yt = clean.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
    if (yt) {
      embeds.push({
        type: "youtube",
        id: yt[1],
        url: clean,
        thumb: `https://i.ytimg.com/vi/${yt[1]}/hqdefault.jpg`
      });
      continue;
    }

    // Direct GIF / Image URLs (including Giphy/Tenor direct media CDN links)
    if (/\.(gif|webp|png|jpe?g|avif)(\?.*)?$/i.test(clean) || /media\.tenor\.com\/|media\d?\.giphy\.com\/media\//i.test(clean)) {
      embeds.push({
        type: /\.gif(\?.*)?$/i.test(clean) ? "gif" : "image",
        url: clean
      });
      continue;
    }

    // Direct Video URLs
    if (/\.(mp4|webm)(\?.*)?$/i.test(clean)) {
      embeds.push({
        type: "video",
        url: clean
      });
    }
  }
  return embeds;
}

// Fetch rich oEmbed metadata (YouTube title + channel) with CORS & in-memory cache
const oembedCache = new Map();
export async function fetchOEmbedMeta(url) {
  if (!url) return null;
  if (oembedCache.has(url)) return oembedCache.get(url);
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 4500);
    const res = await fetch(`https://noembed.com/embed?url=${encodeURIComponent(url)}`, { signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || data.error || !data.title) return null;
    const meta = {
      title: String(data.title).slice(0, 120),
      author: String(data.author_name || data.provider_name || "YouTube").slice(0, 60),
      provider: String(data.provider_name || "YouTube")
    };
    oembedCache.set(url, meta);
    return meta;
  } catch {
    return null;
  }
}

export function getCachedOEmbed(url) {
  return oembedCache.get(url) || null;
}

// ===================== Real Voice Note Recorder (MediaRecorder + Live Meter) =====================

export class VoiceRecorder {
  constructor() {
    this.mediaRecorder = null;
    this.stream = null;
    this.chunks = [];
    this.startedAt = 0;
    this.raf = null;
    this.audioCtx = null;
    this.analyser = null;
  }

  get recording() {
    return !!this.mediaRecorder && this.mediaRecorder.state === "recording";
  }

  async start({ onLevel, onTick }) {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    });
    this.stream = stream;
    this.chunks = [];
    this.startedAt = Date.now();

    const mimeCandidates = [
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/ogg;codecs=opus",
      "audio/mp4"
    ];
    const mimeType = mimeCandidates.find((m) => window.MediaRecorder?.isTypeSupported?.(m)) || "";

    this.mediaRecorder = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 32000 } : undefined);
    this.mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.chunks.push(e.data);
    };
    this.mediaRecorder.start(200);

    // Live amplitude meter
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      this.audioCtx = new Ctx();
      const src = this.audioCtx.createMediaStreamSource(stream);
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 64;
      src.connect(this.analyser);
      const data = new Uint8Array(this.analyser.frequencyBinCount);
      const loop = () => {
        if (!this.recording) return;
        this.analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        const norm = Math.min(1, sum / (data.length * 140));
        onLevel?.(norm);
        onTick?.((Date.now() - this.startedAt) / 1000);
        this.raf = requestAnimationFrame(loop);
      };
      this.raf = requestAnimationFrame(loop);
    } catch {}
  }

  async stop(cancel = false) {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = null;
    const durationSec = Math.max(1, Math.round((Date.now() - this.startedAt) / 1000));

    if (!this.mediaRecorder) return null;
    const mr = this.mediaRecorder;
    const mime = mr.mimeType || "audio/webm";

    const blob = await new Promise((resolve) => {
      mr.onstop = () => {
        resolve(cancel ? null : new Blob(this.chunks, { type: mime }));
      };
      if (mr.state !== "inactive") mr.stop();
      else resolve(null);
    });

    this.stream?.getTracks().forEach((t) => t.stop());
    this.audioCtx?.close?.().catch(() => {});
    this.mediaRecorder = null;
    this.stream = null;
    this.audioCtx = null;
    this.chunks = [];

    if (cancel || !blob || blob.size < 200) return null;
    return { blob, durationSec, mime };
  }
}
