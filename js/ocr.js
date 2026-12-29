// On-Demand Private In-Browser Photo OCR (Tesseract.js WASM lazy-loaded ONLY on click) + Instant Translation

export const TRANSLATE_LANGS = [
  { code: "en", label: "English" },
  { code: "es", label: "Spanish" },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
  { code: "ja", label: "Japanese" },
  { code: "ko", label: "Korean" },
  { code: "zh-CN", label: "Chinese" },
  { code: "si", label: "Sinhala" },
  { code: "ta", label: "Tamil" },
  { code: "hi", label: "Hindi" },
  { code: "ar", label: "Arabic" },
  { code: "ru", label: "Russian" },
  { code: "pt", label: "Portuguese" }
];

let tesseractMod = null;
let ocrWorker = null;

async function ensureWorker(onProgress) {
  if (ocrWorker) return ocrWorker;
  onProgress?.("Loading OCR engine…");
  if (!tesseractMod) {
    const mod = await import("https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.esm.min.js");
    tesseractMod = mod.default || mod;
  }
  ocrWorker = await tesseractMod.createWorker("eng", 1, {
    logger: (m) => {
      if (m.status === "recognizing text" && typeof m.progress === "number") {
        onProgress?.(`Scanning text ${Math.round(m.progress * 100)}%…`);
      } else if (m.status) {
        onProgress?.(`${m.status}…`);
      }
    }
  });
  return ocrWorker;
}

export async function recognizeImageText(imageSrc, onProgress) {
  const worker = await ensureWorker(onProgress);
  onProgress?.("Scanning image…");
  const { data } = await worker.recognize(imageSrc);
  const text = String(data?.text || "").trim();
  const words = (data?.words || [])
    .filter((w) => w.text && w.text.trim() && w.bbox)
    .map((w) => ({ text: w.text.trim(), bbox: w.bbox }));
  return { text, words };
}

export async function translateText(text, targetLang = "en") {
  const clean = String(text || "").trim();
  if (!clean) return "";
  // Split into <=450 char chunks cleanly along sentence/line boundaries for MyMemory API
  const chunks = [];
  let rest = clean;
  while (rest.length > 450) {
    let cut = rest.lastIndexOf("\n", 450);
    if (cut < 180) cut = rest.lastIndexOf(" ", 450);
    if (cut < 180) cut = 450;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);

  const out = [];
  for (const part of chunks) {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(part)}&langpair=autodetect|${encodeURIComponent(targetLang)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error("Translation request failed");
    const json = await res.json();
    const tr = json?.responseData?.translatedText;
    out.push(tr ? String(tr) : part);
  }
  return out.join("\n");
}
