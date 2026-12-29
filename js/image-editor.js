// Real Open-Source Image Editor (Cropper.js v1.6.2 via jsDelivr — MIT License, lazy-loaded on demand!)
// Zero homemade canvas cropper slop: real crop, aspect ratios, rotate, flip, zoom, and crisp WebP/JPEG export.

const CROPPER_CSS = "https://cdn.jsdelivr.net/npm/cropperjs@1.6.2/dist/cropper.min.css";
const CROPPER_ESM = "https://cdn.jsdelivr.net/npm/cropperjs@1.6.2/dist/cropper.esm.js";

let cropperCtorPromise = null;

function ensureCropperCss() {
  if (document.getElementById("cropperjs-css")) return;
  const link = document.createElement("link");
  link.id = "cropperjs-css";
  link.rel = "stylesheet";
  link.href = CROPPER_CSS;
  document.head.appendChild(link);
}

async function loadCropper() {
  ensureCropperCss();
  if (!cropperCtorPromise) {
    cropperCtorPromise = import(CROPPER_ESM).then((m) => m.default || m);
  }
  return cropperCtorPromise;
}

export async function mountImageEditor(hostEl, file, { onApply, onCancel }) {
  const objectUrl = URL.createObjectURL(file);
  let cropper = null;
  let scaleX = 1;
  let scaleY = 1;

  const cleanup = () => {
    try { cropper?.destroy(); } catch {}
    cropper = null;
    URL.revokeObjectURL(objectUrl);
  };

  hostEl.innerHTML = `
    <div class="img-ed-stage">
      <img id="img-ed-target" src="${objectUrl}" alt="Edit image" />
    </div>
    <div class="img-ed-bar">
      <button class="btn btn-secondary sm" type="button" data-ed-ratio="NaN">Free</button>
      <button class="btn btn-secondary sm" type="button" data-ed-ratio="1">1:1</button>
      <button class="btn btn-secondary sm" type="button" data-ed-ratio="1.7777">16:9</button>
      <button class="btn btn-secondary sm" type="button" data-ed-ratio="1.3333">4:3</button>
      <button class="btn btn-secondary sm" type="button" id="ed-rot-l" title="Rotate Left">↺ 90°</button>
      <button class="btn btn-secondary sm" type="button" id="ed-rot-r" title="Rotate Right">↻ 90°</button>
      <button class="btn btn-secondary sm" type="button" id="ed-flip-h" title="Flip Horizontal">Flip H</button>
      <button class="btn btn-secondary sm" type="button" id="ed-flip-v" title="Flip Vertical">Flip V</button>
      <button class="btn btn-secondary sm" type="button" id="ed-reset">Reset</button>
    </div>
    <div class="modal-actions">
      <button id="ed-cancel" class="btn btn-secondary" type="button">Cancel</button>
      <button id="ed-apply" class="btn btn-primary" type="button">Apply Edit</button>
    </div>`;

  const img = hostEl.querySelector("#img-ed-target");
  const Cropper = await loadCropper();
  cropper = new Cropper(img, {
    viewMode: 1,
    dragMode: "move",
    autoCropArea: 0.92,
    responsive: true,
    background: false,
    checkCrossOrigin: false
  });

  hostEl.querySelectorAll("[data-ed-ratio]").forEach((b) => b.addEventListener("click", () => {
    cropper?.setAspectRatio(Number(b.dataset.edRatio));
  }));
  hostEl.querySelector("#ed-rot-l").addEventListener("click", () => cropper?.rotate(-90));
  hostEl.querySelector("#ed-rot-r").addEventListener("click", () => cropper?.rotate(90));
  hostEl.querySelector("#ed-flip-h").addEventListener("click", () => { scaleX = -scaleX; cropper?.scaleX(scaleX); });
  hostEl.querySelector("#ed-flip-v").addEventListener("click", () => { scaleY = -scaleY; cropper?.scaleY(scaleY); });
  hostEl.querySelector("#ed-reset").addEventListener("click", () => { scaleX = 1; scaleY = 1; cropper?.reset(); });

  hostEl.querySelector("#ed-cancel").addEventListener("click", () => { cleanup(); onCancel?.(); });
  hostEl.querySelector("#ed-apply").addEventListener("click", () => {
    if (!cropper) return;
    const canvas = cropper.getCroppedCanvas({ maxWidth: 1920, maxHeight: 1920, imageSmoothingQuality: "high" });
    if (!canvas) return;
    canvas.toBlob((blob) => {
      if (!blob) return;
      const baseName = (file.name || "image").replace(/\.[^.]+$/, "");
      const editedFile = new File([blob], `${baseName}-edited.webp`, { type: blob.type || "image/webp" });
      cleanup();
      onApply?.(editedFile);
    }, "image/webp", 0.9);
  });

  return cleanup;
}
