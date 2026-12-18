import { t } from "./i18n.mjs";
import { MODULE_ID, inferName } from "./stage-manager.mjs";
import { CutoutMask, fitCutoutSize } from "./cutout-mask.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const filePicker = () => foundry.applications.apps.FilePicker.implementation;
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

function canvasFor(document, width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function composite(target, original, mask, { x, y, width, height }) {
  if (target.width !== width) target.width = width;
  if (target.height !== height) target.height = height;
  const ctx = target.getContext("2d");
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(original, x, y, width, height, 0, 0, width, height);
  ctx.globalCompositeOperation = "destination-in";
  ctx.drawImage(mask, x, y, width, height, 0, 0, width, height);
  ctx.globalCompositeOperation = "source-over";
}

async function encode(canvas, format) {
  const type = format === "png" ? "image/png" : "image/webp";
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, 0.92));
  if (!blob || blob.type !== type) throw new Error(t("CutoutEncode", { format: format.toUpperCase() }));
  return blob;
}

export class CutoutStudio extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "stagecraft-cutout-studio",
    tag: "dialog",
    classes: ["stagecraft-cutout-studio"],
    position: { width: 920, height: 675 },
    window: { title: "STAGECRAFT.Cutout", icon: "fa-solid fa-scissors", resizable: true, minimizable: false },
    actions: {
      pickSource() { void this.#openPicker(); },
      openLocal() { this.element.querySelector("[data-cutout-file]").click(); },
      undo() { this.#undo(); },
      fit() { this.#fit(); },
      trim() { this.#trim(); },
      save() { void this.#save(false); },
      sendToStage() { void this.#save(true); }
    }
  };

  static PARTS = { main: { template: `modules/${MODULE_ID}/templates/cutout-studio.hbs` } };

  #events = null;
  #loader = null;
  #observer = null;
  #frame = null;
  #picker = null;
  #gesture = null;
  #original = null;
  #maskCanvas = null;
  #maskImage = null;
  #mask = null;
  #maskDirty = true;
  #saving = false;
  #exported = null;
  #camera = { zoom: 1, x: 0, y: 0 };

  constructor(manager) {
    super();
    this.manager = manager;
  }

  get #viewport() { return this.element?.querySelector(".stagecraft-cutout-viewport"); }
  get #preview() { return this.#viewport?.querySelector("canvas"); }

  _canRender(options) {
    return game.user?.isGM ? super._canRender(options) : false;
  }

  _onRender(context, options) {
    super._onRender(context, options);
    this.#finishGesture();
    this.#events?.abort();
    this.#observer?.disconnect();
    this.#events = new AbortController();
    const { signal } = this.#events;
    const viewport = this.#viewport;
    const root = this.element;
    const dismiss = (event) => {
      event.preventDefault();
      event.stopPropagation();
      void this.close();
    };
    root.addEventListener("cancel", dismiss, { signal });
    root.addEventListener("keydown", (event) => {
      if (event.key === "Escape") return dismiss(event);
      if (event.key.toLowerCase() !== "z" || !(event.ctrlKey || event.metaKey) || event.shiftKey
        || event.target.closest("input[type='text'], textarea, [contenteditable='true']")) return;
      event.preventDefault();
      event.stopPropagation();
      this.#undo();
    }, { signal });
    root.addEventListener("paste", (event) => {
      const { files, items } = event.clipboardData ?? {};
      const file = [...(files ?? [])].find((item) => item.type.startsWith("image/"))
        ?? [...(items ?? [])].find((item) => item.kind === "file" && item.type.startsWith("image/"))?.getAsFile();
      if (!file) return;
      event.preventDefault();
      void this.#load(file);
    }, { signal });
    root.querySelector("[data-cutout-file]").addEventListener("change", (event) => {
      const [file] = event.target.files;
      if (file) void this.#load(file);
      event.target.value = "";
    }, { signal });
    viewport.addEventListener("dragover", (event) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      viewport.classList.add("is-drop-target");
    }, { signal });
    viewport.addEventListener("dragleave", (event) => {
      if (!viewport.contains(event.relatedTarget)) viewport.classList.remove("is-drop-target");
    }, { signal });
    viewport.addEventListener("drop", (event) => {
      event.preventDefault();
      viewport.classList.remove("is-drop-target");
      const file = [...(event.dataTransfer?.files ?? [])].find((item) => !item.type || item.type.startsWith("image/"));
      if (file) void this.#load(file);
      else this.#status(t("CutoutDropLocal"));
    }, { signal });
    viewport.addEventListener("pointerdown", (event) => this.#startGesture(event), { signal });
    viewport.addEventListener("pointermove", (event) => this.#moveGesture(event), { signal });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
      viewport.addEventListener(type, (event) => {
        if (this.#gesture?.id === event.pointerId) this.#finishGesture();
      }, { signal });
    }
    viewport.addEventListener("wheel", (event) => {
      if (!this.#mask) return;
      event.preventDefault();
      this.#camera.zoom = clamp(this.#camera.zoom * (event.deltaY > 0 ? 0.9 : 1.1), 0.25, 6);
      root.querySelector("[data-cutout-zoom]").value = this.#camera.zoom;
      this.#syncZoomValue();
      this.#positionPreview();
    }, { passive: false, signal });
    root.addEventListener("input", ({ target }) => {
      if (target.matches("[data-cutout-zoom]")) {
        this.#camera.zoom = Number(target.value);
        this.#syncZoomValue();
        this.#positionPreview();
      }
      if (target.matches("[data-cutout-dark]")) viewport.classList.toggle("is-dark", target.checked);
      if (target.matches("[name='cutout-tool']")) viewport.dataset.tool = target.value;
      if (target.matches("[data-cutout-value]")) target.nextElementSibling.value = target.value;
    }, { signal });
    this.#observer = new ResizeObserver(() => this.#positionPreview());
    this.#observer.observe(viewport);
    if (!root.open && !this.#picker) root.showModal();
    this.#draw();
    this.#syncControls();
    viewport.focus();
  }

  close(options = {}) {
    if (options.closeKey && this.#picker) return Promise.resolve(this);
    return super.close(options);
  }

  _preClose(options) {
    this.#finishGesture();
    this.#events?.abort();
    this.#loader?.abort();
    this.#loader = null;
    this.#observer?.disconnect();
    this.#observer = null;
    if (this.#frame !== null) this.element.ownerDocument.defaultView.cancelAnimationFrame(this.#frame);
    this.#frame = null;
    const picker = this.#picker;
    this.#picker = null;
    if (picker) void picker.close({ animate: false });
    this.#original = this.#maskCanvas = this.#maskImage = this.#mask = this.#exported = null;
    super._preClose(options);
  }

  async #openPicker() {
    if (this.#picker || this.#saving || !game.user?.isGM) return;
    const picker = new (filePicker())({ type: "image", callback: (path) => void this.#load(path) });
    this.#picker = picker;
    const resume = () => {
      if (this.#picker !== picker) return;
      this.#picker = null;
      if (!this.rendered || this.element.open) return;
      this.element.showModal();
      this.#viewport.focus();
    };
    picker.addEventListener("close", resume, { once: true });
    this.element.close();
    try {
      await this.renderChild(picker);
    } catch (error) {
      resume();
      this.#status(error.message);
    }
  }

  async #load(source) {
    if (!this.#events || this.#events.signal.aborted || this.#saving || !game.user?.isGM) return;
    this.#finishGesture();
    this.#loader?.abort();
    const request = new AbortController();
    this.#loader = request;
    this.#syncControls();
    this.#status(t("CutoutLoading"));
    const document = this.element.ownerDocument;
    const host = document.defaultView;
    let localURL;
    try {
      let blob = source;
      if (typeof source === "string") {
        const url = new URL(source, document.baseURI);
        if (!["http:", "https:"].includes(url.protocol)) throw new Error(t("CutoutProtocol"));
        const response = await host.fetch(url, { mode: "cors", credentials: "same-origin", signal: request.signal });
        if (!response.ok) throw new Error(t("CutoutDownload", { status: response.status }));
        blob = await response.blob();
      }
      if (request.signal.aborted) return;
      localURL = host.URL.createObjectURL(blob);
      const image = new host.Image();
      image.src = localURL;
      await image.decode();
      if (request.signal.aborted) return;
      if (!image.naturalWidth || !image.naturalHeight) throw new Error(t("CutoutNoSize"));
      const { width, height } = fitCutoutSize(image.naturalWidth, image.naturalHeight);
      const original = canvasFor(document, width, height);
      const ctx = original.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(image, 0, 0, width, height);
      const mask = new CutoutMask(ctx.getImageData(0, 0, width, height));
      const maskCanvas = canvasFor(document, width, height);
      const maskImage = maskCanvas.getContext("2d").createImageData(width, height);
      this.#original = original;
      this.#mask = mask;
      this.#maskCanvas = maskCanvas;
      this.#maskImage = maskImage;
      this.#maskDirty = true;
      this.#exported = null;
      this.element.querySelector("[data-cutout-name]").value = inferName(typeof source === "string" ? source : source.name || t("CutoutName"));
      this.#fit();
      this.#status(t("CutoutReady", { width, height }));
    } catch (error) {
      if (!request.signal.aborted) {
        this.#status(t("CutoutOpenFailed", { reason: error instanceof TypeError ? t("CutoutCORS") : error.message }));
      }
    } finally {
      if (localURL) host.URL.revokeObjectURL(localURL);
      if (this.#loader === request) {
        this.#loader = null;
        this.#syncControls();
      }
    }
  }

  #status(message) {
    const target = this.element?.querySelector("[data-cutout-status]");
    if (target) target.textContent = message;
  }

  #syncControls() {
    if (!this.element) return;
    const busy = Boolean(this.#loader || this.#saving);
    const loaded = Boolean(this.#mask);
    for (const button of this.element.querySelectorAll("[data-cutout-edit]")) button.disabled = !loaded || busy;
    this.element.querySelector("[data-action='undo']").disabled = !this.#mask?.canUndo || busy;
    this.element.querySelector("[data-cutout-empty]").hidden = loaded;
    this.#preview.hidden = !loaded;
    if (loaded) {
      const { width, height } = this.#mask.crop;
      this.element.querySelector("[data-cutout-dimensions]").textContent = `${width} × ${height} px`;
    }
  }

  #fit() {
    this.#camera = { zoom: 1, x: 0, y: 0 };
    this.element.querySelector("[data-cutout-zoom]").value = 1;
    this.#syncZoomValue();
    this.#draw();
  }

  #syncZoomValue() {
    const output = this.element?.querySelector("[data-cutout-zoom-value]");
    if (output) output.value = `${Math.round(this.#camera.zoom * 100)}%`;
  }

  #positionPreview() {
    if (!this.#mask || !this.#preview) return;
    const { width, height } = this.#mask.crop;
    const viewport = this.#viewport;
    const scale = Math.max(0.01, Math.min(1, (viewport.clientWidth - 20) / width, (viewport.clientHeight - 20) / height))
      * this.#camera.zoom;
    const maxX = Math.max(0, (viewport.clientWidth + width * scale) / 2 - 28);
    const maxY = Math.max(0, (viewport.clientHeight + height * scale) / 2 - 28);
    this.#camera.x = clamp(this.#camera.x, -maxX, maxX);
    this.#camera.y = clamp(this.#camera.y, -maxY, maxY);
    this.#preview.style.transform = `translate(-50%, -50%) translate(${this.#camera.x}px, ${this.#camera.y}px) scale(${scale})`;
  }

  #flushMask() {
    if (!this.#maskDirty) return;
    const { data } = this.#maskImage;
    const { alpha } = this.#mask;
    for (let i = 0; i < alpha.length; i++) data[4 * i + 3] = alpha[i];
    this.#maskCanvas.getContext("2d").putImageData(this.#maskImage, 0, 0);
    this.#maskDirty = false;
  }

  #draw() {
    if (!this.#mask) return;
    this.#flushMask();
    composite(this.#preview, this.#original, this.#maskCanvas, this.#mask.crop);
    this.#positionPreview();
  }

  #queueDraw() {
    this.#maskDirty = true;
    if (this.#frame !== null) return;
    this.#frame = this.element.ownerDocument.defaultView.requestAnimationFrame(() => {
      this.#frame = null;
      this.#draw();
    });
  }

  #sourcePoint(event, bounded = false) {
    const rect = this.#preview.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const fx = (event.clientX - rect.left) / rect.width;
    const fy = (event.clientY - rect.top) / rect.height;
    if (!bounded && (fx < 0 || fy < 0 || fx >= 1 || fy >= 1)) return null;
    const { x, y, width, height } = this.#mask.crop;
    return { x: x + clamp(fx * width, 0, width - 1), y: y + clamp(fy * height, 0, height - 1) };
  }

  #startGesture(event) {
    if (!this.#mask || this.#loader || this.#saving || this.#gesture || ![0, 1].includes(event.button)) return;
    const viewport = this.#viewport;
    const tool = event.button === 1 ? "pan" : viewport.dataset.tool;
    const point = this.#sourcePoint(event);
    if (!point && tool !== "pan") return;
    event.preventDefault();
    viewport.focus();
    if (tool === "wand") {
      const tolerance = Number(this.element.querySelector("[data-cutout-tolerance]").value);
      if (this.#mask.eraseConnected(point.x, point.y, tolerance)) this.#queueDraw();
      this.#syncControls();
      return;
    }
    viewport.setPointerCapture(event.pointerId);
    viewport.classList.add("is-editing");
    this.#gesture = { id: event.pointerId, viewport, tool, point, clientX: event.clientX, clientY: event.clientY };
    if (tool === "pan") return;
    this.#gesture.radius = Number(this.element.querySelector("[data-cutout-radius]").value);
    this.#mask.beginStroke();
    if (this.#mask.paint(point, point, this.#gesture.radius, tool === "restore")) this.#queueDraw();
  }

  #moveGesture(event) {
    const active = this.#gesture;
    if (active?.id !== event.pointerId) return;
    if (active.tool === "pan") {
      this.#camera.x += event.clientX - active.clientX;
      this.#camera.y += event.clientY - active.clientY;
      active.clientX = event.clientX;
      active.clientY = event.clientY;
      this.#positionPreview();
      return;
    }
    const next = this.#sourcePoint(event, true);
    if (!next) return;
    if (this.#mask.paint(active.point, next, active.radius, active.tool === "restore")) this.#queueDraw();
    active.point = next;
  }

  #finishGesture() {
    if (!this.#gesture) return;
    const { id, viewport, tool } = this.#gesture;
    this.#gesture = null;
    if (viewport.hasPointerCapture(id)) viewport.releasePointerCapture(id);
    viewport.classList.remove("is-editing");
    if (tool !== "pan") this.#mask.endStroke();
    this.#syncControls();
  }

  #undo() {
    if (!this.#mask || this.#saving || this.#loader) return;
    this.#finishGesture();
    if (!this.#mask.undo()) return;
    this.#queueDraw();
    this.#syncControls();
  }

  #trim() {
    if (!this.#mask || this.#saving || this.#loader) return;
    this.#finishGesture();
    if (this.#mask.trim()) {
      this.#fit();
      this.#syncControls();
      this.#status(t("CutoutTrimmed"));
    } else {
      this.#status(t("CutoutNoTrim"));
    }
  }

  async #save(send) {
    if (!game.user?.isGM || !this.#mask || this.#saving || this.#loader) return;
    this.#finishGesture();
    if (!this.#mask.visibleBounds()) {
      this.#status(t("CutoutRestoreFirst"));
      return;
    }
    this.#saving = true;
    this.#syncControls();
    this.#status(t("CutoutSaving"));
    const name = this.element.querySelector("[data-cutout-name]").value.trim() || t("CutoutName");
    const format = this.element.querySelector("[data-cutout-format]").value === "png" ? "png" : "webp";
    try {
      const { revision } = this.#mask;
      if (this.#exported?.revision !== revision || this.#exported.format !== format || this.#exported.name !== name) {
        this.#flushMask();
        const document = this.element.ownerDocument;
        const crop = this.#mask.crop;
        const output = canvasFor(document, crop.width, crop.height);
        composite(output, this.#original, this.#maskCanvas, crop);
        const blob = await encode(output, format);
        const prefix = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
          .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 64) || "cutout";
        const filename = `${prefix}-${foundry.utils.randomID(10)}.${format}`;
        const file = new File([blob], filename, { type: blob.type });
        const fp = filePicker();
        const dir = `worlds/${game.world.id}/stagecraft-cutouts`;
        try { await fp.createDirectory("data", dir); }
        catch { await fp.browse("data", dir); }
        const uploaded = await fp.upload("data", dir, file, {}, { notify: false });
        if (!uploaded?.path) throw new Error(t("InvalidUpload"));
        this.#exported = { revision, format, name, path: uploaded.path };
      }
      const img = this.#exported.path;
      await this.manager.addAsset({ name, img, folder: "Cutouts" });
      if (send) this.manager.addPortrait({ name, img });
      this.#status(send ? t("CutoutSent") : t("CutoutSaved"));
    } catch (error) {
      this.#status(t("CutoutSaveFailed", { reason: error.message }));
    } finally {
      this.#saving = false;
      this.#syncControls();
    }
  }
}
