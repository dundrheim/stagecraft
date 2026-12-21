import { t } from "./i18n.mjs";
import { MODULE_ID, DEFAULT_FOLDER, inferName, detectMediaType, EFFECTS, ANIMS, TAB_ICONS } from "./stage-manager.mjs";

import { FILTERS, LIGHT_BLENDS, LIGHT_PRESETS, SCENE_TRANSITIONS, WEATHER_TYPES } from "./atmosphere.mjs";
import { WeatherFX } from "./weather-fx.mjs";
import { CutoutStudio } from "./cutout-studio.mjs";
import { SceneEffects } from "./scene-effects.mjs";
import { SOUND_ICONS } from "./sound-icons.mjs";
import { SETTING_SOUND_MASTER, SETTING_SOUND_VIEW, validSource } from "./soundboard.mjs";
import { SETTING_WEBP, optimizeDroppedImage, uploadLocalMedia } from "./media-uploads.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const FP = () => foundry.applications.apps.FilePicker.implementation;

function el(tag, cls, text, attrs = {}) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

function pick(type, current, callback) {
  return new (FP())({ type, current, callback }).render({ force: true });
}

const PORTRAIT_CONTROLS = "input[data-portrait-opacity], [data-portrait-field]";
const STYLE_FIELDS = ["scale", "opacity", "effect", "anim", "cropBottom"];
const PORTRAIT_NUDGES = new Map([
  ["ArrowLeft", [-1, 0]], ["ArrowRight", [1, 0]], ["ArrowUp", [0, -1]], ["ArrowDown", [0, 1]]
]);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const MIN_VISIBLE_PX = 48;

function validViewport({ width, height }) {
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0;
}

// The portrait anchor is its bottom center.
function portraitBounds({ width, height }, pw, ph) {
  pw = Number.isFinite(pw) ? Math.max(0, pw) : 0;
  ph = Number.isFinite(ph) ? Math.max(0, ph) : 0;
  const keepX = Math.min(MIN_VISIBLE_PX, pw, width);
  const keepY = Math.min(MIN_VISIBLE_PX, ph, height);
  return {
    minX: (keepX - pw / 2) * 100 / width,
    maxX: (width - keepX + pw / 2) * 100 / width,
    minY: keepY * 100 / height,
    maxY: (height - keepY + ph) * 100 / height
  };
}

function clampPortraitPosition(x, y, viewport, pw, ph) {
  if (!validViewport(viewport)) return { x, y };
  const { minX, maxX, minY, maxY } = portraitBounds(viewport, pw, ph);
  return { x: +clamp(x, minX, maxX).toFixed(2), y: +clamp(y, minY, maxY).toFixed(2) };
}

function bloodSpatter(portraitId) {
  // The shared portrait ID keeps the pattern stable across clients and redraws.
  let seed = 2166136261;
  for (const character of portraitId) seed = Math.imul(seed ^ character.codePointAt(0), 16777619);
  const between = (min, max) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return min + (max - min) * seed / 4294967296;
  };
  const stain = (x, y, width, height, color) =>
    `radial-gradient(ellipse ${width.toFixed(2)}% ${height.toFixed(2)}% at ${x.toFixed(2)}% ${y.toFixed(2)}%, ${color} 78%, transparent)`;

  const stains = [];
  for (let cluster = 0; cluster < 4; cluster++) {
    const x = between(31, 69);
    const y = 22 + cluster * 14 + between(-5, 5);
    stains.push(
      stain(x + between(-9, 9), y + between(-6, 6), between(0.8, 2.4), between(0.4, 1.2), "#811821cf"),
      stain(x + between(-5, 5), y + between(-3, 3), between(2.2, 4.7), between(1, 2.3), "#a42129d9"),
      stain(x, y, between(3.5, 7.5), between(1.8, 3.3), "#651219dc")
    );
  }
  return stains.join(", ");
}

const UI_PREFS_KEY = "stagecraft.ui.v1";
const VALID_MODES = ["director", "live", "cinema"];
const VALID_TABS = ["cast", "scene", "library", "atmosphere"];
const DOCK_MIN_HEIGHT = 112;
const DOCK_MAX_HEIGHT = 320;
const DOCK_DEFAULT_HEIGHT = 156;

const DEFAULT_UI_PREFS = {
  mode: "director",
  lastMode: "director",
  tab: "cast",
  dockHeight: DOCK_DEFAULT_HEIGHT
};

function clampDockHeight(v, min = DOCK_MIN_HEIGHT, max = DOCK_MAX_HEIGHT, fallback = DOCK_DEFAULT_HEIGHT) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function loadUiPrefs() {
  try {
    const raw = globalThis.localStorage?.getItem(UI_PREFS_KEY);
    if (!raw) return { ...DEFAULT_UI_PREFS };
    const parsed = JSON.parse(raw) || {};
    const mode = VALID_MODES.includes(parsed.mode) ? parsed.mode : DEFAULT_UI_PREFS.mode;
    const lastMode = parsed.lastMode === "live" || parsed.lastMode === "director"
      ? parsed.lastMode
      : (mode === "live" ? "live" : "director");
    const tab = VALID_TABS.includes(parsed.tab) ? parsed.tab : DEFAULT_UI_PREFS.tab;
    return {
      mode,
      lastMode,
      tab,
      dockHeight: clampDockHeight(parsed.dockHeight)
    };
  } catch {
    return { ...DEFAULT_UI_PREFS };
  }
}

function saveUiPrefs(prefs) {
  try {
    globalThis.localStorage?.setItem(UI_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore disabled storage or quota errors */
  }
}

export class StageWindow extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "stagecraft-window",
    tag: "section",
    classes: ["stagecraft-window"],
    position: { width: 1080, height: 680 },
    window: { title: "STAGECRAFT.Brand", icon: "fa-solid fa-masks-theater", resizable: true, minimizable: true },
    actions: {
      toggleDirector() {
        const next = this.#mode === "director" ? "live" : "director";
        this.#setMode(next);
      },
      switchTab(ev, t) {
        const tab = t.dataset.tab;
        if (!VALID_TABS.includes(tab)) return;
        if (this.#mode !== "director") {
          this.#tab = tab;
          this.#setMode("director");
        } else if (this.#tab === tab) {
          this.#setMode("live");
        } else {
          this.#tab = tab;
          this.#savePrefs();
          this.syncDirector();
        }
      },
      setViewMode(ev, t) {
        const next = t.dataset.mode;
        if (!VALID_MODES.includes(next)) return;
        this.#setMode(next);
      },
      exitCinema() {
        this.#setMode(this.#lastMode === "live" ? "live" : "director");
      },
      createSceneTab() { return this.manager.createTab(); },
      selectSceneTab(ev, t) { return this.#selectSceneTab(ev, t.dataset.id); },
      closeSceneTab(ev, t) { return this.#closeSceneTab(t.dataset.id); },
      toggleDraft() { return this.manager.setDraftMode(!this.manager.state.draftMode); },
      publishScene() { return this.manager.publishScene(); },
      undoScene() { return this.manager.undoScene(); },
      blackout() { return this.manager.impact("blackout"); },
      flash() { return this.manager.impact("flash"); },
      screenShake() { return this.manager.impact("screen-shake"); },
      toggleZen() { this.#toggleZen(); },
      toggleMini() { this.#toggleMini(); },
      flipScene() { return this.manager.updateBackground({ flipX: !this.manager.state.background.flipX }); },
      setBgFit(ev, t) { return this.manager.updateBackground({ fit: t.dataset.fit === "contain" ? "contain" : "cover" }); },
      editSceneTab(ev, t) { return this.#editSceneTab(t.dataset.id); },
      duplicateSceneTab(ev, t) { return this.manager.createTab(t.dataset.id); },
      toggleVisible() { this.manager.setVisible(!this.manager.state.visible); },
      addPortraitFile() {
        this.#pickForScene("image", "", (img) => this.#addPortraitArt({ img }));
      },
      clearPortraits() { this.manager.clearPortraits(); },
      openCutoutStudio() {
        if (!game.user?.isGM) return;
        if (!this.#cutoutStudio) this.#cutoutStudio = new CutoutStudio(this.manager);
        if (!this.#cutoutStudio.rendered) return this.renderChild(this.#cutoutStudio);
      },
      applyLayout(ev, t) { this.manager.applyLayout(t.dataset.layout); },
      portraitFocus(ev, t) { this.manager.focusPortrait(t.dataset.id); },
      portraitDuplicate(ev, t) { this.#duplicatePortrait(t.dataset.id); },
      portraitFlip(ev, t) { this.manager.toggleFlip(t.dataset.id); },
      portraitShake(ev, t) { this.manager.emitShake(t.dataset.id); },
      portraitToggleHidden(ev, t) {
        const p = this.manager.state.portraits.find((o) => o.id === t.dataset.id);
        if (p) this.manager.updatePortraitGroup(this.#targetIds(p.id), () => ({ hidden: !p.hidden }));
      },
      portraitSaveAsset(ev, t) {
        const p = this.manager.state.portraits.find((o) => o.id === t.dataset.id);
        if (p) this.manager.addAsset({ name: p.name, img: p.img, cropBottom: p.cropBottom, folder: this.#assetFolder.portrait ?? DEFAULT_FOLDER });
      },
      portraitRemove(ev, t) { this.manager.removePortrait(t.dataset.id); },
      addAssetFile() {
        const folder = this.#assetFolder.portrait ?? DEFAULT_FOLDER;
        pick("image", "", (img) => this.manager.addAsset({ img, folder }));
      },
      filterAssetFolder(ev, t) {
        this.#assetFolder[t.dataset.category] = t.dataset.folder ?? null;
        this.syncLibraries();
      },
      createAssetFolder(ev, t) { this.#createAssetFolder(t.dataset.category); },
      importAssetFolder(ev, t) { this.#importAssetFolder(t.dataset.category); },
      spawnAsset(ev, t) {
        this.#addPortraitArt({ img: t.dataset.img, name: t.dataset.name, cropBottom: Number(t.dataset.crop) });
      },
      pinAsset(ev, t) { return this.manager.toggleAssetPin(t.dataset.id); },
      openActorPicker() { this.#openActorPicker(); },
      closeActorPicker() { this.viewport.querySelector(".stagecraft-actor-picker").close(); },
      actorSpawn(ev, t) { this.#spawnActor(t.dataset.id); },
      deleteAsset(ev, t) { this.manager.removeAsset(t.dataset.id); },
      pickBackground() {
        this.#pickForScene("imagevideo", this.manager.state.background.src, (src) => this.#applyBackgroundArt(src));
      },
      clearBackground() { this.manager.updateBackground({ src: "" }); },
      saveBgAsset() {
        const src = this.manager.state.background.src;
        if (src) this.manager.addAsset({
          img: src, category: "background", folder: this.#assetFolder.background ?? DEFAULT_FOLDER
        });
      },
      importBackgroundFiles() {
        const input = this.element?.querySelector(".stagecraft-local-import-input");
        if (!input) return;
        input.value = "";
        input.click();
      },
      applyBgAsset(ev, t) { this.#applyBackgroundArt(t.dataset.img, t.dataset.name); },
      addSound() { pick("audio", "", (src) => this.soundboard?.addPad(src)); },
      playSound(ev, t) { this.soundboard?.togglePad(t.dataset.id); },
      stopSound(ev, t) { this.soundboard?.stopPad(t.dataset.id); },
      pinSound(ev, t) {
        const pad = this.soundboard?.pads.find((entry) => entry.id === t.dataset.id);
        if (pad) this.soundboard.updatePad(pad.id, { pinned: !pad.pinned });
      },
      configureSound(ev, t) { this.#openSoundConfig(t.dataset.id); },
      closeSoundConfig() { const cfg = this.element?.querySelector(".stagecraft-sound-config"); if (cfg) cfg.hidden = true; },
      chooseSoundIcon(ev, t) {
        this.soundboard?.updatePad(t.dataset.id, { icon: t.dataset.icon });
        this.#openSoundConfig(t.dataset.id, false);
      },
      toggleSoundView() { return this.#toggleSoundView(); },
      stopSounds() { this.soundboard?.stopAll(); },
      removeSound(ev, t) { this.soundboard?.removePad(t.dataset.id); },
      saveStagePreset() { this.#saveStagePreset(); },
      loadStagePreset(ev, t) { this.manager.loadPreset(t.dataset.id); },
      pinPreset(ev, t) { return this.manager.togglePresetPin(t.dataset.id); },
      overwriteStagePreset(ev, t) { this.#confirmPresetChange(t.dataset.id, "overwrite"); },
      deleteStagePreset(ev, t) { this.#confirmPresetChange(t.dataset.id, "delete"); },
      ctxAction(ev, t) { this.#runContext(t.dataset.cmd); },
      toggleFullscreen() { this.#toggleFullscreen(); },
      toggleBackgroundPan() { this.#toggleBackgroundPan(); },
      toggleWindowLock() { this.manager.updateWindow({ lockPlayers: !this.manager.state.window.lockPlayers }); }
    }
  };

  static PARTS = { main: { template: `modules/${MODULE_ID}/templates/stage-window.hbs` } };

  #abort = null;
  #tab = "cast";
  #collapsed = false;
  #mode = "director";
  #lastMode = "director";
  #dockHeight = DOCK_DEFAULT_HEIGHT;
  #slot = "a";
  #bgSrc = "";
  #ctxId = null;
  #selectedIds = new Set();
  #selectionScene = null;
  #portraitStyle = null;
  #clearHover = null;
  #tabClickTimer = null;
  #windowedBounds = null;
  #playerWindowKey = null;
  #ownWindowSize = null;
  #sizeObserver = null;
  #previewTimers = new Map();
  #bgPanMode = false;
  #weatherFX = null;
  #cutoutStudio = null;
  #effects = null;
  #presentation = null;
  #zen = false;
  #mini = false;
  #soundView = "icons";
  #recents = { portrait: [], background: [] };
  #assetFolder = { portrait: null, background: null };

  constructor(manager, options = {}) {
    super(options);
    this.manager = manager;
    const prefs = loadUiPrefs();
    this.#mode = prefs.mode;
    this.#lastMode = prefs.lastMode;
    this.#tab = prefs.tab;
    this.#dockHeight = prefs.dockHeight;
    this.#collapsed = this.#mode !== "director";
    this.#zen = this.#mode === "cinema";
  }

  #savePrefs() {
    saveUiPrefs({
      mode: this.#mode,
      lastMode: this.#lastMode,
      tab: this.#tab,
      dockHeight: this.#dockHeight
    });
  }

  #setMode(next) {
    if (!VALID_MODES.includes(next)) return;
    if (next === "cinema" && this.#mode !== "cinema") {
      this.#lastMode = this.#mode === "live" ? "live" : "director";
    } else if (next !== "cinema") {
      this.#lastMode = next;
    }
    this.#mode = next;
    this.#collapsed = next !== "director";
    this.#zen = next === "cinema";
    this.#savePrefs();
    this.syncDirector();
    if (next === "cinema") this.viewport?.focus({ preventScroll: true });
  }

  get viewport() { return this.element?.querySelector(".stagecraft-viewport"); }

  _prepareContext(options) {
    const optionsFor = (values) => values.map((id) => ({ id, label: t(`Option.${id}`) }));
    return {
      isGM: game.user.isGM, window: this.manager?.state.window ?? {},
      lightPresets: optionsFor(Object.keys(LIGHT_PRESETS)), lightBlends: optionsFor(LIGHT_BLENDS),
      filters: optionsFor(FILTERS),
      weatherLayers: optionsFor(WEATHER_TYPES.filter((type) => type !== "none")),
      transitions: optionsFor(SCENE_TRANSITIONS)
    };
  }

  _preRender(context, options) {
    for (const video of this.viewport?.querySelectorAll(".stagecraft-bg-media:is(video)") ?? []) video.pause();
    return super._preRender(context, options);
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    this.#weatherFX?.destroy();
    this.#weatherFX = null;
    this.#effects?.destroy();
    this.#effects = new SceneEffects(this.element, this.viewport);
    this.#presentation = null;
    this.#soundView = game.settings.get(MODULE_ID, SETTING_SOUND_VIEW) === "list" ? "list" : "icons";
    const previous = this.#abort;
    const initial = !previous;
    this.#abort = new AbortController();
    previous?.abort();
    const { signal } = this.#abort;
    this.#slot = "a";
    this.#bgSrc = "";
    this.#bgPanMode = false;
    if (game.user.isGM) {
      const header = this.element.querySelector(".window-header");
      const topbar = this.element.querySelector(".stagecraft-shell > .stagecraft-topbar");
      if (header && topbar) {
        header.querySelector(".stagecraft-topbar[data-mounted='header']")?.remove();
        topbar.dataset.mounted = "header";
        const anchor = header.querySelector(".header-control, [data-action='close']");
        if (anchor) header.insertBefore(topbar, anchor);
        else header.append(topbar);
      }
    }
    this.syncAll({ initial });
    this.syncLibraries();
    this.syncSoundboard();
    this.syncPresets();
    this.syncNowPlaying();
    this.syncQuickAccess();
    this.syncSoundMaster();
    this.syncLoadingStatus();
    this.element.classList.toggle("stagecraft-zen", this.#zen);
    this.element.classList.toggle("stagecraft-mini-stage", this.#mini);
    const master = this.viewport.querySelector("[data-sound-master]");
    if (master) {
      master.addEventListener("input", () => this.soundboard?.setMaster(Number(master.value)), { signal });
      master.addEventListener("change", () => game.settings.set(MODULE_ID, SETTING_SOUND_MASTER, Number(master.value)), { signal });
    }
    this.#syncResponsiveBackground();
    const bgResizeObserver = typeof ResizeObserver === "function"
      ? new ResizeObserver(() => this.#syncResponsiveBackground())
      : null;
    if (bgResizeObserver && this.viewport) {
      bgResizeObserver.observe(this.viewport);
      signal.addEventListener("abort", () => bgResizeObserver.disconnect(), { once: true });
    }

    const host = this.element.ownerDocument.defaultView;
    host.addEventListener("resize", () => {
      if (this.minimized || this.element.classList.contains("stagecraft-fullscreen")) return;
      const locked = !game.user.isGM && this.manager.state.window.lockPlayers;
      this.#fitWindow(locked ? this.manager.state.window : this.position);
    }, { signal });
    this.element.addEventListener("pointerdown", (ev) => {
      if (!this.element.classList.contains("stagecraft-fullscreen")) return;
      if (ev.target.closest?.(".window-header") && !ev.target.closest("button, a")) ev.stopPropagation();
    }, { capture: true, signal });

    this.#bindHover(signal);
    if (game.user.isGM) {
      this.#bindGM(signal);
      if (!this.#sizeObserver) {
        this.#sizeObserver = new ResizeObserver(() => this.#captureWindowSize());
        this.#sizeObserver.observe(this.element);
      }
    } else this.#bindPlayerPortraits(signal);
  }

  async _preClose(options) {
    if (this.#cutoutStudio?.rendered) await this.#cutoutStudio.close({ animate: false });
    if (game.user.isGM) this.#captureWindowSize();
    this.#sizeObserver?.disconnect();
    this.#sizeObserver = null;
    this.#clearPreviewTimers();
    this.#effects?.destroy();
    this.#effects = null;
    clearTimeout(this.#tabClickTimer);
    this.#abort?.abort();
    for (const video of this.viewport?.querySelectorAll("video") ?? []) video.pause();
    super._preClose(options);
  }

  _onClose(options) {
    this.#weatherFX?.destroy();
    this.#weatherFX = null;
    this.#abort = null;
    this.#playerWindowKey = null;
    this.#windowedBounds = null;
    this.#ownWindowSize = null;
    this.#selectedIds.clear();
    this.#selectionScene = null;
    this.#mini = false;
    this.#zen = false;
    super._onClose(options);
  }

  async close(options = {}) {
    if (options.closeKey && this.#cutoutStudio?.rendered) return this;
    if (this.manager?.canLockClose() && !options.force) return this;
    return super.close(options);
  }

  #captureWindowSize() {
    if (!this.element || this.minimized || this.element.classList.contains("stagecraft-fullscreen")) return;
    const { width, height } = this.element.getBoundingClientRect();
    const measured = { width: Math.round(width), height: Math.round(height) };
    if (!measured.width || !measured.height) return;
    const key = `${measured.width}:${measured.height}`;
    if (key === this.#ownWindowSize) return;
    this.#ownWindowSize = key;
    const state = this.manager.state.window;
    if (measured.width !== state.width || measured.height !== state.height) {
      this.manager.updateWindow(measured, { debounce: true });
    }
  }

  #fitWindow({ width, height, left, top }) {
    if (this.minimized) return;
    const { clientWidth, clientHeight } = this.element.ownerDocument.documentElement;
    const margin = game.user.isGM ? 0 : 40;
    const bounds = {
      width: Math.max(1, Math.min(width, clientWidth - margin)),
      height: Math.max(1, Math.min(height, clientHeight - margin))
    };
    if (left !== undefined) bounds.left = left;
    if (top !== undefined) bounds.top = top;
    this.setPosition(bounds);
    const size = this.element.getBoundingClientRect();
    this.#ownWindowSize = `${Math.round(size.width)}:${Math.round(size.height)}`;
  }

  applyWindowPreview({ width, height, lockPlayers = this.manager.state.window.lockPlayers }, { temporary = true } = {}) {
    if (this.minimized || this.element.classList.contains("stagecraft-fullscreen")) return;
    if (temporary) this.#expirePreview("window", () => this.#syncWindow(this.manager.state.window, false));
    const key = `${width}:${height}:${lockPlayers}`;
    if (key === this.#playerWindowKey) return;
    this.#playerWindowKey = key;
    this.#fitWindow({ width, height });
  }

  #syncWindow(state, initial) {
    if (initial) this.#fitWindow(state);
    const wasFullscreen = this.element.classList.contains("stagecraft-fullscreen");
    if (state.fullscreen && !wasFullscreen) {
      if (this.minimized) this.maximize().then(() => {
        if (this.rendered) this.#syncWindow(this.manager.state.window, false);
      });
      else this.#windowedBounds = { ...this.position };
    }
    if (!this.minimized) this.#applyFullscreen(state.fullscreen);
    if (state.fullscreen) return;
    if (wasFullscreen && this.#windowedBounds) {
      this.#fitWindow(this.#windowedBounds);
      this.#windowedBounds = null;
    }
    if (!game.user.isGM) this.applyWindowPreview(state, { temporary: false });
  }

  /* ---------- Actor-owner interaction ---------- */
  #bindPlayerPortraits(signal) {
    const vp = this.viewport;
    const manager = this.manager;
    const portraitNode = (event) => event.target.closest?.(".stagecraft-portrait");
    const controllable = (node) => {
      const portrait = manager.state.portraits.find((p) => p.id === node?.dataset.portraitId);
      return manager.canMovePlayerPortrait(portrait) ? portrait : null;
    };
    const positionOf = (node) => ({
      x: Number(node.style.getPropertyValue("--x")),
      y: Number(node.style.getPropertyValue("--y"))
    });
    let drag = null;
    let nudge = null;
    let nudgeTimer;
    const submitNudge = () => {
      clearTimeout(nudgeTimer);
      if (nudge) manager.requestPlayerPortraitMove(nudge.id, nudge.position, nudge.revision);
      nudge = null;
    };
    const releaseDrag = () => {
      if (!drag) return;
      const completed = drag;
      drag = null;
      const { node, pointerId } = completed;
      node.classList.remove("is-dragging");
      if (node.hasPointerCapture(pointerId)) node.releasePointerCapture(pointerId);
      return completed;
    };
    const activeDrag = () => {
      if (drag && (!drag.node.isConnected || drag.revision !== manager.state.liveRevision || !controllable(drag.node))) {
        releaseDrag();
      }
      return drag;
    };
    signal.addEventListener("abort", () => {
      releaseDrag();
      submitNudge();
    }, { once: true });

    vp.addEventListener("focusin", (event) => {
      const portrait = controllable(portraitNode(event));
      if (portrait) this.#selectPortrait(portrait.id);
    }, { signal });
    vp.addEventListener("pointerdown", (event) => {
      if (activeDrag() || event.button !== 0) return;
      const node = portraitNode(event);
      const portrait = controllable(node);
      if (!portrait) return;
      const bounds = vp.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      submitNudge();
      event.preventDefault();
      node.focus({ preventScroll: true });
      this.#selectPortrait(portrait.id);
      node.setPointerCapture(event.pointerId);
      drag = { node, id: portrait.id, revision: manager.state.liveRevision, pointerId: event.pointerId,
        bounds, clientX: event.clientX, clientY: event.clientY, start: positionOf(node), position: null };
    }, { signal });
    vp.addEventListener("pointermove", (event) => {
      const current = activeDrag();
      if (!current || current.pointerId !== event.pointerId) return;
      const dx = event.clientX - current.clientX;
      const dy = event.clientY - current.clientY;
      if (!current.position && Math.hypot(dx, dy) < 4) return;
      current.position = {
        x: clamp(current.start.x + dx * 100 / current.bounds.width, 0, 100),
        y: clamp(current.start.y + dy * 100 / current.bounds.height, 0, 120)
      };
      current.node.classList.add("is-dragging");
      this.applyPreview(current.id, current.position);
    }, { signal });
    const finishDrag = (event) => {
      const current = activeDrag();
      if (!current || current.pointerId !== event.pointerId) return;
      const { id, position, revision } = releaseDrag();
      if (event.type === "pointerup" && position) manager.requestPlayerPortraitMove(id, position, revision);
    };
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
      vp.addEventListener(type, finishDrag, { signal });
    }

    vp.addEventListener("keydown", (event) => {
      const direction = PORTRAIT_NUDGES.get(event.key);
      if (!direction || activeDrag() || event.defaultPrevented || event.isComposing
        || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const node = event.target.matches?.(".stagecraft-portrait") ? event.target : null;
      const portrait = controllable(node);
      if (!portrait) return;
      event.preventDefault();
      event.stopPropagation();
      const revision = manager.state.liveRevision;
      if (nudge?.id !== portrait.id || nudge.revision !== revision) {
        submitNudge();
        nudge = { id: portrait.id, revision, position: positionOf(node) };
      }
      nudge.position.x = clamp(nudge.position.x + direction[0], 0, 100);
      nudge.position.y = clamp(nudge.position.y + direction[1], 0, 120);
      this.applyPreview(portrait.id, nudge.position);
      clearTimeout(nudgeTimer);
      nudgeTimer = setTimeout(submitNudge, 160);
    }, { capture: true, signal });
  }

  /* ---------- GM interaction ---------- */
  #bindGM(signal) {
    const vp = this.viewport;
    const cast = vp.querySelector(".stagecraft-cast");
    const menu = vp.querySelector(".stagecraft-context-menu");
    const portraitOf = (ev) => ev.target.closest?.(".stagecraft-portrait");
    const mgr = this.manager;

    const selectedPositions = (bounds) => {
      if (!validViewport(bounds)) return [];
      const positions = [];
      for (const portrait of mgr.state.portraits) {
        if (!this.#selectedIds.has(portrait.id) || portrait.locked) continue;
        const target = this.#portraitNode(portrait.id);
        if (!target) continue;
        const rect = target.getBoundingClientRect();
        // A drag can start before the previous wheel transition finishes.
        const resizing = target.getAnimations().some(animation => animation.transitionProperty === "transform");
        const width = resizing ? target.offsetWidth * portrait.scale : rect.width;
        const height = resizing ? target.offsetHeight * portrait.scale : rect.height;
        positions.push({ portrait, target, x: portrait.x, y: portrait.y, ...portraitBounds(bounds, width, height) });
      }
      return positions;
    };

    const movePortraits = (positions, deltaX, deltaY) => {
      if (!positions.length) return false;
      // Intersect allowed translations to keep the selection together.
      const dx = clamp(deltaX, Math.max(...positions.map(p => p.minX - p.x)), Math.min(...positions.map(p => p.maxX - p.x)));
      const dy = clamp(deltaY, Math.max(...positions.map(p => p.minY - p.y)), Math.min(...positions.map(p => p.maxY - p.y)));
      let changed = false;
      for (const { portrait, x, y } of positions) {
        const patch = { x: +(x + dx).toFixed(2), y: +(y + dy).toFixed(2) };
        if (portrait.x === patch.x && portrait.y === patch.y) continue;
        mgr.emitPreview(portrait.id, patch);
        changed = true;
      }
      return changed;
    };

    let activePointer = null;
    const observeDrag = (target, start, onMove, className, onEnd) => {
      const id = start.pointerId;
      activePointer = id;
      const listeners = new AbortController();
      const options = { signal: listeners.signal };
      target.setPointerCapture(id);
      target.classList.add(className);
      let moved = false;
      const finish = (ev) => {
        if (ev.type !== "abort" && ev.pointerId !== id) return;
        listeners.abort();
        signal.removeEventListener("abort", finish);
        activePointer = null;
        target.classList.remove(className);
        if (target.hasPointerCapture(id)) target.releasePointerCapture(id);
        if (moved) mgr.persistState();
        onEnd?.(moved, ev.type === "pointerup");
      };
      target.addEventListener("pointermove", (ev) => {
        if (ev.pointerId === id) moved = onMove(ev) || moved;
      }, options);
      for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) {
        target.addEventListener(event, finish, options);
      }
      signal.addEventListener("abort", finish, { once: true });
    };

    vp.addEventListener("pointerdown", (ev) => {
      if (!game.user.isGM || ev.button !== 0 || activePointer !== null) return;
      const node = portraitOf(ev);
      if (!node && !ev.target.closest?.(".stagecraft-bg") && ev.target !== vp) return;
      const bounds = vp.getBoundingClientRect();
      if (!validViewport(bounds)) return;
      ev.preventDefault();
      vp.focus({ preventScroll: true });
      const id = node?.dataset.portraitId;
      if (ev.shiftKey || this.#bgPanMode) {
        const start = this.#backgroundPanStart(bounds);
        let dragged = false;
        let lastX = start?.x;
        let lastY = start?.y;
        observeDrag(vp, ev, (move) => {
          const dx = move.clientX - ev.clientX;
          const dy = move.clientY - ev.clientY;
          if (!dragged && Math.hypot(dx, dy) < 4) return false;
          dragged = true;
          if (!start) return false;
          const direction = mgr.state.background.flipX ? -1 : 1;
          const x = start.overflowX > 0 ? start.x - dx * 100 * direction / start.overflowX : start.x;
          const y = start.overflowY > 0 ? start.y - dy * 100 / start.overflowY : start.y;
          const panX = clamp(+x.toFixed(2), 0, 100);
          const panY = clamp(+y.toFixed(2), 0, 100);
          if (panX === lastX && panY === lastY) return false;
          lastX = panX;
          lastY = panY;
          mgr.emitBackgroundPreview({ panX, panY });
          return true;
        }, "is-bg-panning", (_moved, complete) => {
          if (complete && !dragged && id && ev.shiftKey && !this.#bgPanMode) this.#selectPortrait(id, true);
        });
        return;
      }
      if (!node) {
        const box = vp.querySelector(".stagecraft-marquee");
        let selection = [];
        observeDrag(vp, ev, (move) => {
          if (Math.hypot(move.clientX - ev.clientX, move.clientY - ev.clientY) < 4 && box.hidden) return false;
          const left = Math.min(ev.clientX, move.clientX);
          const top = Math.min(ev.clientY, move.clientY);
          const right = Math.max(ev.clientX, move.clientX);
          const bottom = Math.max(ev.clientY, move.clientY);
          box.hidden = false;
          Object.assign(box.style, {
            left: `${left - bounds.left}px`, top: `${top - bounds.top}px`,
            width: `${right - left}px`, height: `${bottom - top}px`
          });
          selection = [...cast.querySelectorAll(".stagecraft-portrait")].filter((target) => {
            if (target.classList.contains("is-transparent")) return false;
            const rect = target.getBoundingClientRect();
            return rect.right > left && rect.left < right && rect.bottom > top && rect.top < bottom;
          }).map((target) => target.dataset.portraitId);
          return false;
        }, "is-selecting", (_moved, complete) => {
          box.hidden = true;
          if (complete) this.#setSelection(selection);
        });
        return;
      }
      if (!this.#selectedIds.has(id)) this.#selectPortrait(id);
      const positions = selectedPositions(bounds);
      const targets = positions.map(({ target }) => target);
      const anchor = mgr.state.portraits.find((p) => p.id === id);
      if (anchor?.locked || !positions.length) {
        this.#selectPortrait(id);
        return;
      }
      observeDrag(node, ev, (move) => {
        if (Math.hypot(move.clientX - ev.clientX, move.clientY - ev.clientY) < 4
          && !targets.some((target) => target.classList.contains("is-group-dragging"))) return false;
        const changed = movePortraits(positions,
          (move.clientX - ev.clientX) * 100 / bounds.width,
          (move.clientY - ev.clientY) * 100 / bounds.height);
        if (changed) targets.forEach((target) => target.classList.add("is-group-dragging"));
        return changed;
      }, "is-dragging", (moved, complete) => {
        targets.forEach((target) => target.classList.remove("is-group-dragging"));
        if (!moved && complete) this.#selectPortrait(id);
      });
    }, { signal });

    vp.addEventListener("wheel", (ev) => {
      if (activePointer !== null || ev.target.closest?.(".stagecraft-director, .stagecraft-local-controls, .stagecraft-context-menu, .stagecraft-transform-menu, dialog")) return;
      if (!ev.altKey && !this.#selectedIds.size) return;
      ev.preventDefault();
      ev.stopPropagation();
      const step = ev.deltaY < 0 ? 0.05 : -0.05;
      if (ev.altKey) {
        mgr.updateBackground({ zoom: clamp(+(mgr.state.background.zoom + step).toFixed(2), 1, 2.5) }, { debounce: true });
        const zoom = this.element.querySelector("input[data-bg='zoom']");
        if (zoom) zoom.value = mgr.state.background.zoom;
      } else {
        const bounds = vp.getBoundingClientRect();
        if (!validViewport(bounds)) return;
        for (const p of mgr.state.portraits) {
          if (!this.#selectedIds.has(p.id) || p.locked) continue;
          const target = this.#portraitNode(p.id);
          if (!target) continue;
          const scale = clamp(+(p.scale + step).toFixed(2), 0.2, 3);
          // Layout dimensions ignore in-flight transform transitions.
          const pos = clampPortraitPosition(p.x, p.y, bounds, target.offsetWidth * scale, target.offsetHeight * scale);
          mgr.emitPreview(p.id, { scale, ...pos });
        }
        mgr.schedulePersist(300);
      }
    }, { passive: false, signal });

    cast.addEventListener("contextmenu", (ev) => {
      const node = portraitOf(ev);
      if (!node || activePointer !== null) return;
      ev.preventDefault();
      vp.focus({ preventScroll: true });
      this.#hideTransformMenu();
      this.#ctxId = node.dataset.portraitId;
      const p = mgr.state.portraits.find((portrait) => portrait.id === this.#ctxId);
      if (!p) return;
      const lock = menu.querySelector("[data-cmd='lock'] span");
      if (lock) lock.textContent = p.locked ? t("UnlockPortrait") : t("LockPortrait");
      const paste = menu.querySelector("[data-cmd='pasteStyle']");
      if (paste) paste.hidden = !this.#portraitStyle;
      const reveal = menu.querySelector("[data-cmd='reveal']");
      if (reveal) reveal.hidden = !p.silhouette;
      const controls = menu.querySelector(".stagecraft-context-controls");
      if (controls.childElementCount) this.#syncPortraitControls(controls, p);
      else this.#createPortraitControls(controls, p);
      controls.querySelector("[data-portrait-opacity]").value = p.opacity;
      const r = vp.getBoundingClientRect();
      menu.hidden = false;
      menu.style.left = `${Math.max(0, Math.min(ev.clientX - r.left, r.width - menu.offsetWidth))}px`;
      menu.style.top = `${Math.max(0, Math.min(ev.clientY - r.top, r.height - menu.offsetHeight))}px`;
      menu.querySelector("li:not([hidden]) > button")?.focus({ preventScroll: true });
    }, { signal });
    const transform = vp.querySelector(".stagecraft-transform-menu");
    const actorPicker = vp.querySelector(".stagecraft-actor-picker");
    const sceneMenu = vp.querySelector(".stagecraft-scene-tab-menu");
    const sceneTabs = this.element.querySelector(".stagecraft-scene-tabs");
    sceneTabs.addEventListener("dblclick", (ev) => {
      clearTimeout(this.#tabClickTimer);
      const button = ev.target.closest("[data-scene-tab]");
      if (button) void this.#editSceneTab(button.dataset.id);
    }, { signal });
    sceneTabs.addEventListener("contextmenu", (ev) => {
      const button = ev.target.closest("[data-scene-tab]");
      if (!button) return;
      clearTimeout(this.#tabClickTimer);
      ev.preventDefault();
      const rect = vp.getBoundingClientRect();
      sceneMenu.hidden = false;
      for (const action of sceneMenu.querySelectorAll("[data-action]")) action.dataset.id = button.dataset.id;
      sceneMenu.style.left = `${clamp(ev.clientX - rect.left, 0, Math.max(0, rect.width - sceneMenu.offsetWidth))}px`;
      sceneMenu.style.top = `${clamp(ev.clientY - rect.top, 0, Math.max(0, rect.height - sceneMenu.offsetHeight))}px`;
    }, { signal });
    sceneMenu.addEventListener("click", () => { sceneMenu.hidden = true; }, { signal });
    document.addEventListener("pointerdown", (ev) => {
      if (!sceneMenu.contains(ev.target)) sceneMenu.hidden = true;
      if (!menu.contains(ev.target)) menu.hidden = true;
      if (!transform.contains(ev.target)) this.#hideTransformMenu();
    }, { signal });
    this.element.addEventListener("keydown", (ev) => {
      if (!game.user.isGM || ev.defaultPrevented || ev.isComposing || actorPicker.open) return;
      if (ev.target.closest?.("input, textarea, select, [role='textbox']") || ev.target.isContentEditable) return;
      const soundConfig = this.element.querySelector(".stagecraft-sound-config");
      const stageFocused = ev.target === vp || ev.target.matches?.(".stagecraft-portrait");
      const plainKey = !ev.ctrlKey && !ev.metaKey && !ev.altKey;
      const nudge = PORTRAIT_NUDGES.get(ev.key);
      if (ev.key === "Escape" && soundConfig && !soundConfig.hidden && this.#tab === "sounds") {
        soundConfig.hidden = true;
      } else if (nudge && stageFocused && plainKey && !ev.shiftKey && activePointer === null && this.#selectedIds.size) {
        const positions = selectedPositions(vp.getBoundingClientRect());
        if (movePortraits(positions, ...nudge)) mgr.schedulePersist();
      } else if (ev.key === "Tab" && stageFocused && plainKey) {
        if (ev.shiftKey) {
          if (!ev.repeat) this.#toggleFullscreen();
        } else this.#toggleZen();
      } else if (ev.key === "Escape" && (!menu.hidden || !transform.hidden || !sceneMenu.hidden)) {
        sceneMenu.hidden = true;
        menu.hidden = true;
        this.#hideTransformMenu();
        vp.focus({ preventScroll: true });
      } else if (ev.key === "Escape" && this.#selectedIds.size) {
        this.#setSelection([]);
      } else if (ev.key === "Escape" && this.#mode === "cinema") {
        this.#setMode(this.#lastMode === "live" ? "live" : "director");
      } else if (ev.key.toLowerCase() === "z" && ev.altKey && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey) {
        if (!ev.repeat) mgr.undoScene();
      } else if (ev.key === "Delete" && this.#selectedIds.size && !ev.altKey && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey) {
        if (!ev.repeat) mgr.removePortraits([...this.#selectedIds]);
      } else return;
      ev.preventDefault();
      ev.stopPropagation();
    }, { capture: true, signal });

    const shell = this.element.querySelector(".stagecraft-shell");
    const dock = shell?.querySelector(".stagecraft-director");
    const resizeHandle = dock?.querySelector(".stagecraft-dock-resize");

    resizeHandle?.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0 || this.#mode !== "director") return;
      ev.preventDefault();
      ev.stopPropagation();
      const startY = ev.clientY;
      const startHeight = this.#dockHeight;
      resizeHandle.setPointerCapture?.(ev.pointerId);
      dock.classList.add("is-resizing");
      const move = (e) => {
        const shellH = shell.getBoundingClientRect().height || 0;
        const maxH = shellH ? Math.max(180, Math.min(DOCK_MAX_HEIGHT, Math.floor(shellH * 0.65))) : DOCK_MAX_HEIGHT;
        this.#dockHeight = clampDockHeight(startHeight + (startY - e.clientY), DOCK_MIN_HEIGHT, maxH, DOCK_DEFAULT_HEIGHT);
        shell.style.setProperty("--dock-height", `${this.#dockHeight}px`);
      };
      const up = () => {
        resizeHandle.removeEventListener("pointermove", move);
        resizeHandle.removeEventListener("pointerup", up);
        resizeHandle.removeEventListener("pointercancel", up);
        dock.classList.remove("is-resizing");
        if (resizeHandle.hasPointerCapture?.(ev.pointerId)) resizeHandle.releasePointerCapture(ev.pointerId);
        this.#savePrefs();
      };
      resizeHandle.addEventListener("pointermove", move);
      resizeHandle.addEventListener("pointerup", up);
      resizeHandle.addEventListener("pointercancel", up);
    }, { signal });

    vp.addEventListener("dragover", (ev) => { ev.preventDefault(); vp.classList.add("is-drop-target"); }, { signal });
    vp.addEventListener("dragleave", (ev) => { if (!vp.contains(ev.relatedTarget)) vp.classList.remove("is-drop-target"); }, { signal });
    vp.addEventListener("drop", (ev) => {
      ev.preventDefault();
      vp.classList.remove("is-drop-target");
      void this.#onDrop(ev);
    }, { signal });

    dock?.addEventListener("dragover", (ev) => {
      if (ev.target.closest?.("[data-panel='sounds']")) ev.preventDefault();
    }, { signal });
    dock?.addEventListener("drop", (ev) => {
      if (!ev.target.closest?.("[data-panel='sounds']")) return;
      ev.preventDefault();
      ev.stopPropagation();
      void this.#dropSound(ev.dataTransfer);
    }, { signal });
    dock?.addEventListener("contextmenu", (ev) => {
      const pad = ev.target.closest?.("[data-action='playSound']");
      if (!pad) return;
      ev.preventDefault();
      this.#openSoundConfig(pad.dataset.id);
    }, { signal });
    dock?.addEventListener("wheel", (ev) => ev.stopPropagation(), { signal });

    const localImport = shell?.querySelector(".stagecraft-local-import-input");
    localImport?.addEventListener("change", async () => {
      const files = [...(localImport.files || [])].filter((f) =>
        f.type?.startsWith("image/") ||
        f.type?.startsWith("video/") ||
        /\.(png|jpe?g|webp|gif|avif|svg|webm|mp4|m4v|ogv)$/i.test(f.name || "")
      );
      localImport.value = "";
      if (!files.length) return;
      const folder = this.#assetFolder.background ?? DEFAULT_FOLDER;
      try {
        for (const file of files) {
          const path = await uploadLocalMedia(file, "stagecraft-uploads");
          await mgr.addAsset({ img: path, name: inferName(file.name), category: "background", folder });
        }
        this.syncLibraries("background");
      } catch (err) {
        ui.notifications?.error(err?.message || "Failed to import background file.");
      }
    }, { signal });

    shell?.querySelectorAll("input[data-bg]").forEach((input) => {
      input.addEventListener("input", () => mgr.updateBackground({ [input.dataset.bg]: Number(input.value) }, { debounce: true }), { signal });
      input.addEventListener("change", () => mgr.updateBackground({ [input.dataset.bg]: Number(input.value) }), { signal });
    });

    actorPicker.querySelector("input").addEventListener("input", () => this.#renderActorList(actorPicker), { signal });
    actorPicker.addEventListener("keydown", (ev) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      actorPicker.close();
    }, { signal });
    signal.addEventListener("abort", () => actorPicker.close(), { once: true });

    shell?.addEventListener("input", (ev) => {
      const input = ev.target;
      if (input.matches?.("input[data-asset-search]")) this.syncLibraries(input.dataset.assetSearch);
      if (input.matches?.("input[data-sound-search]")) this.syncSoundboard();
      if (input.matches?.("[data-sound-icon-search]")) this.#syncIconCatalog(input.closest(".stagecraft-sound-config"));
      if (input.matches?.('input[type="range"][data-weather-layer]')) this.#updateWeatherLayer(input, true);
      if (input.matches?.('input[type="range"][data-atmosphere]')) this.#updateAtmosphereControl(input, true);
      if (input.matches?.("input[data-portrait-opacity]")) {
        mgr.emitPreview(input.dataset.portraitOpacity, { opacity: Number(input.value) });
        mgr.schedulePersist();
      }
    }, { signal });
    this.element.addEventListener("change", (ev) => {
      if (ev.target.matches?.("[data-scene-transition]")) this.manager.setTransition(ev.target.value);
    }, { signal });
    shell?.addEventListener("change", (ev) => {
      const input = ev.target;
      if (input.matches?.("[data-atmosphere]")) this.#updateAtmosphereControl(input);
      if (input.matches?.("[data-weather-layer]")) this.#updateWeatherLayer(input);
      if (input.matches?.("select[data-move-asset]")) mgr.moveAsset(input.dataset.moveAsset, input.value);
      if (input.matches?.("[data-asset-crop]")) mgr.setAssetCrop(input.dataset.assetCrop, Number(input.value));
      if (input.matches?.("input[data-sound-field]")) {
        const field = input.dataset.soundField;
        const value = field === "volume" ? Number(input.value) : field === "loop" ? input.checked : input.value;
        this.soundboard?.updatePad(input.dataset.id, { [field]: value });
      }
      if (input.matches?.("input[data-portrait-opacity]")) {
        const id = input.dataset.portraitOpacity;
        this.#selectPortrait(id);
        mgr.updatePortrait(id, { opacity: Number(input.value) });
      } else if (input.matches?.("[data-portrait-field]")) {
        const field = input.dataset.portraitField;
        const value = field === "cropBottom" ? Number(input.value) : input.value;
        mgr.updatePortrait(input.dataset.id, { [field]: value });
      }
    }, { signal });
  }

  async #saveStagePreset() {
    if (!game.user.isGM || this.manager.state.draftMode) return;
    const pads = [...(this.soundboard?.pads ?? [])];
    const result = await foundry.applications.api.DialogV2.input({
      window: { title: t("SavePreset") }, rejectClose: false,
      content: this.#dialogField("Name", "name", { required: "", autofocus: "" })
        + this.#dialogField("Folder", "folder", { placeholder: t("General") }) + this.#presetAudioFields(pads)
    });
    if (result) this.manager.savePreset({ ...result, audioPads: this.#presetAudioValues(pads, result) });
  }

  #dialogField(key, name, attrs = {}) {
    const label = el("label", null, t(key));
    label.append(el("input", null, null, { name, type: "text", maxlength: "80", ...attrs }));
    return label.outerHTML;
  }

  #presetAudioFields(pads, selected = []) {
    if (!pads.length) return "";
    const group = el("fieldset");
    group.append(el("legend", null, t("StartSoundsOnPublish")));
    pads.forEach((pad, index) => {
      const label = el("label", null, pad.name);
      const input = el("input", null, null, { type: "checkbox", name: `audio${index}` });
      if (selected.includes(pad.id)) input.setAttribute("checked", "");
      label.prepend(input);
      group.append(label);
    });
    return group.outerHTML;
  }

  #presetAudioValues(pads, result) {
    return pads.filter((_, index) => result[`audio${index}`]).map((pad) => pad.id);
  }

  async #confirmPresetChange(id, action) {
    if (!game.user.isGM) return;
    const preset = this.manager.presets.find((entry) => entry.id === id);
    if (!preset) return;
    if (action === "overwrite") {
      const pads = [...(this.soundboard?.pads ?? [])];
      const result = await foundry.applications.api.DialogV2.input({
        window: { title: t("OverwritePreset") }, rejectClose: false,
        content: el("p", null, t("AskOverwritePreset")).outerHTML + this.#presetAudioFields(pads, preset.audioPads)
      });
      if (result) this.manager.overwritePreset(id, { audioPads: this.#presetAudioValues(pads, result) });
      return;
    }
    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: t("DeletePreset") }, rejectClose: false, content: el("p", null, t("AskDeletePreset")).outerHTML
    });
    if (confirmed) this.manager.deletePreset(id);
  }

  #updateAtmosphereControl(input, preview = false) {
    const [group, field] = input.dataset.atmosphere.split(".");
    const type = input.getAttribute("type");
    const value = type === "range" ? Number(input.value) : type === "checkbox" ? input.checked : input.value;
    this.manager.updateAtmosphere({ [group]: { [field]: value } }, { preview });
  }

  #syncPortraitControls(root, p) {
    for (const input of root.querySelectorAll(PORTRAIT_CONTROLS)) {
      if (input.dataset.portraitOpacity !== undefined) {
        input.dataset.portraitOpacity = p.id;
        if (input !== input.ownerDocument.activeElement) input.value = p.opacity;
      } else {
        input.dataset.id = p.id;
        if (input !== input.ownerDocument.activeElement) input.value = p[input.dataset.portraitField];
      }
    }
    const hidden = root.querySelector("[data-action='portraitToggleHidden']");
    hidden.dataset.id = p.id;
    hidden.classList.toggle("is-on", p.hidden);
    hidden.setAttribute("aria-pressed", String(p.hidden));
    hidden.title = p.hidden ? t("ShowPortrait") : t("HidePortrait");
    hidden.setAttribute("aria-label", hidden.title);
    hidden.firstElementChild.className = p.hidden ? "fa-solid fa-eye-slash" : "fa-solid fa-eye";
  }

  #createPortraitControls(root, p) {
    root.append(el("input", "stagecraft-portrait-opacity", null, {
      type: "range", min: "0", max: "1", step: "0.05", "data-portrait-opacity": "",
      title: t("Opacity"), "aria-label": t("Opacity")
    }));
    const hidden = el("button", "stagecraft-icon-btn", null, {
      type: "button", "data-action": "portraitToggleHidden", "aria-label": t("HidePortrait")
    });
    hidden.append(el("i"));
    root.append(hidden);
    for (const [field, label, values] of [["effect", t("Effect"), EFFECTS], ["anim", t("Animation"), ANIMS]]) {
      const select = el("select", "stagecraft-portrait-select", null, {
        "data-portrait-field": field, title: label, "aria-label": label
      });
      select.append(el("option", null, `${label}: ${t("Option.none")}`, { value: "none" }));
      for (const value of values) select.append(el("option", null, t(`Option.${value}`), { value }));
      root.append(select);
    }
    const layer = el("select", "stagecraft-portrait-select", null, { "data-portrait-field": "layer", title: t("Layer"), "aria-label": t("Layer") });
    layer.append(el("option", null, t("Cast"), { value: "cast" }), el("option", null, t("Foreground"), { value: "foreground" }));
    root.append(layer, el("input", "stagecraft-portrait-opacity", null, {
      type: "range", min: "0", max: "95", step: "1", "data-portrait-field": "cropBottom",
      title: t("CropBottom"), "aria-label": t("CropBottom")
    }));
    this.#syncPortraitControls(root, p);
  }

  #runContext(cmd) {
    const id = this.#ctxId;
    const m = this.manager;
    const p = m.state.portraits.find((portrait) => portrait.id === id);
    if (!p) return;
    const targets = this.#targetIds(id);
    const map = {
      duplicate: () => this.#duplicatePortrait(id),
      flip: () => m.updatePortraitGroup(targets, (portrait) => ({ flipX: !portrait.flipX })),
      lock: () => m.updatePortraitGroup(targets, () => ({ locked: !p.locked })),
      foreground: () => m.updatePortraitGroup(targets, () => ({ layer: p.layer === "cast" ? "foreground" : "cast" })),
      copyStyle: () => { this.#portraitStyle = Object.fromEntries(STYLE_FIELDS.map((key) => [key, p[key]])); },
      pasteStyle: () => this.#portraitStyle && m.updatePortraitGroup(targets, () => ({ ...this.#portraitStyle })),
      displayName: () => this.#editDisplayName(id, p.displayName),
      focus: () => m.focusPortrait(id),
      silhouette: () => m.toggleSilhouette(id), reveal: () => this.#reveal(id), shake: () => m.emitShake(id), front: () => m.bringToFront(id),
      back: () => m.sendToBack(id), remove: () => m.removePortrait(id),
      transform: () => this.#openTransformMenu(id)
    };
    this.viewport.querySelector(".stagecraft-context-menu").hidden = true;
    map[cmd]?.();
  }

  async #reveal(id) {
    const scene = this.#selectionScene;
    const pads = this.soundboard?.pads ?? [];
    let sound;
    if (pads.length) {
      const label = el("label", null, t("OptionalSound"));
      const select = el("select", null, null, { name: "sound" });
      select.append(el("option", null, t("NoSound"), { value: "" }));
      for (const pad of pads) select.append(el("option", null, pad.name, { value: pad.id }));
      label.append(select);
      const result = await foundry.applications.api.DialogV2.input({
        window: { title: t("RevealDialog") }, content: label.outerHTML, rejectClose: false
      });
      if (!result || scene !== this.#selectionScene) return;
      sound = result.sound;
    }
    const p = this.manager.state.portraits.find((portrait) => portrait.id === id);
    if (!p?.silhouette) return;
    this.manager.impact("reveal", id);
    if (sound) void this.soundboard.playPad(sound, { local: this.manager.state.draftMode || p.hidden });
  }

  #openActorPicker() {
    if (!game.user.isGM) return;
    const picker = this.viewport.querySelector(".stagecraft-actor-picker");
    const search = picker.querySelector("input");
    search.value = "";
    this.#renderActorList(picker);
    picker.showModal();
    search.focus();
  }

  #spawnActor(id) {
    if (!game.user.isGM) return;
    const actor = game.actors.get(id);
    if (!actor?.img) return;
    this.#addPortraitArt({ img: actor.img, name: actor.name, actorId: actor.id });
    this.viewport.querySelector(".stagecraft-actor-picker").close();
  }

  #renderActorList(picker) {
    const query = picker.querySelector("input").value.trim().toLocaleLowerCase();
    const actors = game.actors.filter((actor) => actor.img && actor.name.toLocaleLowerCase().includes(query))
      .sort((a, b) => a.name.localeCompare(b.name));
    const limit = 60;
    const list = picker.querySelector(".stagecraft-actor-list");
    list.replaceChildren(...actors.slice(0, limit).map((actor) => {
      const button = el("button", "stagecraft-actor-btn", null, {
        type: "button", "data-action": "actorSpawn", "data-id": actor.id, title: actor.name
      });
      button.append(el("img", "stagecraft-thumb", null, { src: actor.img, alt: "", loading: "lazy" }),
        el("span", "stagecraft-cast-name", actor.name));
      return button;
    }));
    const status = picker.querySelector(".stagecraft-actor-status");
    status.textContent = !actors.length ? t("NoActors")
      : actors.length > limit ? t("PartialActors", { limit, total: actors.length }) : "";
    status.hidden = !status.textContent;
  }

  #openTransformMenu(id) {
    const menu = this.viewport.querySelector(".stagecraft-transform-menu");
    if (!menu) return;
    menu.replaceChildren();
    const browse = el("button", "stagecraft-transform-item", null, { type: "button" });
    browse.append(el("i", "fa-solid fa-folder-open"), el("span", "stagecraft-transform-label", t("BrowseFiles")));
    browse.addEventListener("click", () => {
      this.#hideTransformMenu();
      this.#pickForScene("image", "", (img) => {
        if (img) {
          this.manager.updatePortrait(id, { img, name: inferName(img) });
          this.#rememberArt("portrait", { img });
        }
      });
    });
    menu.append(browse);

    for (const [label, targets] of [
      [t("CastLibrary"), this.manager.getAssets("portrait")],
      [t("Actors"), game.actors.filter((actor) => actor.img)]
    ]) {
      if (!targets.length) continue;
      menu.append(el("h4", "stagecraft-transform-heading", label));
      for (const { img, name } of targets) {
        const button = el("button", "stagecraft-transform-item", null, { type: "button", title: name });
        button.append(el("img", "stagecraft-thumb", null, { src: img, alt: "", loading: "lazy" }),
          el("span", "stagecraft-transform-label", name));
        button.addEventListener("click", () => {
          this.manager.updatePortrait(id, { img, name });
          this.#rememberArt("portrait", { img, name });
          this.#hideTransformMenu();
          this.viewport?.focus({ preventScroll: true });
        });
        menu.append(button);
      }
    }
    menu.hidden = false;
    const node = this.#portraitNode(id);
    const r = this.viewport.getBoundingClientRect();
    if (node) {
      const pr = node.getBoundingClientRect();
      menu.style.left = `${Math.max(0, Math.min(pr.left - r.left, r.width - menu.offsetWidth))}px`;
      menu.style.top = `${Math.max(0, Math.min(pr.bottom - r.top, r.height - menu.offsetHeight))}px`;
    } else {
      menu.style.left = "8px"; menu.style.top = "8px";
    }
    browse.focus({ preventScroll: true });
  }

  #pickForScene(type, current, callback) {
    const scene = this.#selectionScene;
    return pick(type, current, (src) => {
      if (scene === this.#selectionScene) callback(src);
    });
  }

  #hideTransformMenu() {
    this.viewport.querySelector(".stagecraft-transform-menu")?.toggleAttribute("hidden", true);
  }

  /* ---------- Portrait selection (Delete shortcut target) ---------- */
  #selectPortrait(id, toggle = false) {
    if (!toggle) return this.#setSelection(id ? [id] : []);
    const ids = new Set(this.#selectedIds);
    if (ids.has(id)) ids.delete(id);
    else ids.add(id);
    this.#setSelection(ids);
  }

  #setSelection(ids) {
    this.#selectedIds = new Set(ids);
    this.viewport?.querySelector(".stagecraft-cast")?.querySelectorAll(".stagecraft-portrait").forEach((node) => {
      node.classList.toggle("is-selected", this.#selectedIds.has(node.dataset.portraitId));
    });
    this.#syncCastSelection();
  }

  #targetIds(id) { return this.#selectedIds.has(id) ? [...this.#selectedIds] : [id]; }

  #duplicatePortrait(id) {
    const copy = this.manager.duplicatePortrait(id);
    if (!copy) return;
    this.#selectPortrait(copy.id);
    this.viewport.focus({ preventScroll: true });
  }

  async #editDisplayName(id, name) {
    const scene = this.#selectionScene;
    const form = el("label", null, t("DisplayNameHint"));
    form.append(el("input", null, null, { type: "text", name: "name", value: name, maxlength: "80", autofocus: "" }));
    const result = await foundry.applications.api.DialogV2.input({
      window: { title: t("PortraitDisplayName") }, rejectClose: false, content: form.outerHTML
    });
    if (result && scene === this.#selectionScene) this.manager.updatePortrait(id, { displayName: result.name });
  }

  #selectSceneTab(event, id) {
    clearTimeout(this.#tabClickTimer);
    if (!event.detail) return this.manager.selectTab(id);
    if (event.detail === 1) this.#tabClickTimer = setTimeout(() => this.manager.selectTab(id), 300);
  }

  async #closeSceneTab(id) {
    if (this.manager.state.tabs.length < 2) return;
    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: t("CloseSceneTab") }, content: el("p", null, t("AskCloseSceneTab")).outerHTML, rejectClose: false
    });
    if (confirmed) return this.manager.closeTab(id);
  }

  async #editSceneTab(id) {
    const tab = this.manager.state.tabs.find((entry) => entry.id === id);
    if (!tab) return;
    const form = el("div");
    const name = el("label", null, t("Name"));
    name.append(el("input", null, null, { type: "text", name: "name", value: tab.name, maxlength: "60", required: "", autofocus: "" }));
    const color = el("label", null, t("Color"));
    color.append(el("input", null, null, { type: "color", name: "color", value: tab.color }));
    const icon = el("label", null, t("Icon"));
    const select = el("select", null, null, { name: "icon" });
    for (const value of TAB_ICONS) {
      const option = el("option", null, t(`TabIcon.${value}`), { value });
      if (value === tab.icon) option.setAttribute("selected", "");
      select.append(option);
    }
    icon.append(select);
    form.append(name, color, icon);
    const result = await foundry.applications.api.DialogV2.input({
      window: { title: t("EditSceneTab") }, rejectClose: false, content: form.outerHTML
    });
    if (result) this.manager.editTab(id, result);
  }

  #bindHover(signal) {
    const viewport = this.viewport;
    const popup = viewport.querySelector(".stagecraft-portrait-hover");
    let timer;
    let target;
    let x;
    let y;
    const clear = () => {
      clearTimeout(timer);
      target = null;
      popup.hidden = true;
    };
    this.#clearHover = clear;
    viewport.addEventListener("pointermove", (ev) => {
      const node = ev.target.closest?.(".stagecraft-portrait");
      if (!node || ev.buttons || ev.pointerType === "touch") return clear();
      if (node === target && x === ev.clientX && y === ev.clientY) return;
      clear();
      target = node;
      x = ev.clientX;
      y = ev.clientY;
      timer = setTimeout(() => {
        if (!node.isConnected || node !== target) return;
        popup.textContent = node.dataset.hoverName;
        popup.hidden = false;
        const r = viewport.getBoundingClientRect();
        popup.style.left = `${clamp(x - r.left + 8, 0, Math.max(0, r.width - popup.offsetWidth))}px`;
        popup.style.top = `${clamp(y - r.top + 12, 0, Math.max(0, r.height - popup.offsetHeight))}px`;
      }, 4000);
    }, { signal });
    for (const type of ["pointerdown", "pointerleave", "pointercancel", "wheel"]) viewport.addEventListener(type, clear, { signal });
    signal.addEventListener("abort", clear, { once: true });
  }

  async #onDrop(ev) {
    const scene = this.#selectionScene;
    const presentation = this.manager.presentationKey;
    const asBackground = this.#tab === "scene";
    const r = this.viewport.getBoundingClientRect();
    const x = Math.min(95, Math.max(5, ((ev.clientX - r.left) / r.width) * 100));
    const isCurrentScene = () => scene === this.#selectionScene && presentation === this.manager.presentationKey;
    const placeImage = (img, name) => {
      if (!isCurrentScene()) return;
      if (asBackground) this.#applyBackgroundArt(img, name);
      else this.#addPortraitArt({ img, name, x, y: 100 });
    };
    const dt = ev.dataTransfer;
    const file = [...(dt.files || [])].find((f) => f.type.startsWith("image/") || (!f.type && /\.(png|jpe?g)$/i.test(f.name)));
    if (file) {
      try {
        const upload = game.settings.get(MODULE_ID, SETTING_WEBP) === false
          ? file : await optimizeDroppedImage(file, this.element.ownerDocument);
        const img = await uploadLocalMedia(upload, "stagecraft-uploads");
        placeImage(img, inferName(file.name));
      } catch (error) {
        console.error("Stagecraft | Could not upload image", error);
        ui.notifications.error(t("UploadFailed"));
      }
      return;
    }
    const text = (dt.getData("text/uri-list") || dt.getData("text/plain") || "").trim();
    try {
      const data = JSON.parse(text);
      if (data.type === "Actor" && data.uuid) {
        const actor = await fromUuid(data.uuid);
        if (actor && isCurrentScene()) this.#addPortraitArt({ img: actor.img, name: actor.name, actorId: actor.id, x, y: 100 });
      }
    } catch {
      if (/^(https?:\/\/|\/|[\w-]+\/).+\.(png|jpe?g|webp|gif|avif|svg)(\?.*)?$/i.test(text)) placeImage(text);
    }
  }

  #addPortraitArt(art) {
    if (this.manager.addPortrait(art)) this.#rememberArt("portrait", art);
  }

  #applyBackgroundArt(img, name) {
    this.manager.updateBackground({ src: img });
    this.#rememberArt("background", { img, name });
  }

  #rememberArt(category, { img, name, cropBottom = 0 }) {
    if (!game.user?.isGM || !img) return;
    this.#recents[category] = [{ img, name: name ?? inferName(img), cropBottom },
      ...this.#recents[category].filter((art) => art.img !== img)].slice(0, 8);
    this.#syncRecent(category);
  }

  #toggleZen() {
    if (!game.user?.isGM) return;
    const next = this.#mode === "cinema" ? (this.#lastMode === "live" ? "live" : "director") : "cinema";
    this.#setMode(next);
    this.viewport?.querySelector("[data-action='toggleZen']")?.setAttribute("aria-pressed", String(this.#zen));
    this.viewport?.focus({ preventScroll: true });
  }

  #toggleMini() {
    if (game.user?.isGM) return;
    this.#mini = !this.#mini;
    this.element.classList.toggle("stagecraft-mini-stage", this.#mini);
    this.viewport.querySelector("[data-action='toggleMini']").setAttribute("aria-pressed", String(this.#mini));
  }

  #toggleFullscreen() {
    if (!game.user.isGM) return;
    const { fullscreen } = this.manager.state.window;
    if (!fullscreen) this.#captureWindowSize();
    this.manager.updateWindow({ fullscreen: !fullscreen });
  }

  #syncResponsiveBackground() {
    const vp = this.viewport;
    const root = vp?.querySelector(".stagecraft-bg");
    if (!vp || !root) return;
    const width = vp.clientWidth || vp.getBoundingClientRect?.().width || 0;
    const height = vp.clientHeight || vp.getBoundingClientRect?.().height || 0;
    if (!width || !height) return;
    // Reference 16:9 viewport baseline (1280x720) — adjusts zoom responsively without mutating saved scene state
    const refScale = Math.min(width / 1280, height / 720);
    const responsiveFactor = Math.min(1.15, Math.max(0.85, Number.isFinite(refScale) ? +(0.9 + refScale * 0.1).toFixed(3) : 1));
    root.style.setProperty("--bg-zoom-responsive", String(responsiveFactor));
  }

  #backgroundPanStart({ width, height }) {
    const bg = this.manager.state.background;
    if (!bg.src) return null;
    const media = this.viewport.querySelector(".stagecraft-bg-slot.is-active > .stagecraft-bg-media");
    const mediaWidth = media?.naturalWidth ?? media?.videoWidth;
    const mediaHeight = media?.naturalHeight ?? media?.videoHeight;
    if (!mediaWidth || !mediaHeight) return null;
    const baseScale = bg.fit === "contain"
      ? Math.min(width / mediaWidth, height / mediaHeight)
      : Math.max(width / mediaWidth, height / mediaHeight);
    const cover = baseScale * bg.zoom;
    const overflowX = Math.max(0, mediaWidth * cover - width);
    const overflowY = Math.max(0, mediaHeight * cover - height);
    if (overflowX < 1 && overflowY < 1) return null;

    // Keep the old visual offset until the first drag switches to bounded alignment.
    const legacy = (pan, size, overflow) => overflow > 0
      ? Math.min(100, Math.max(0, 50 - pan * size * bg.zoom / overflow)) : 50;
    const x = bg.panVersion === 1 ? bg.panX : legacy(bg.panX, width, overflowX);
    const y = bg.panVersion === 1 ? bg.panY : legacy(bg.panY, height, overflowY);
    return { x, y, overflowX, overflowY };
  }

  #toggleBackgroundPan() {
    if (!game.user.isGM) return;
    this.#bgPanMode = !this.#bgPanMode;
    this.viewport?.classList.toggle("is-bg-pan-mode", this.#bgPanMode);
    const btn = this.element?.querySelector("[data-action='toggleBackgroundPan']");
    if (btn) {
      btn.classList.toggle("is-on", this.#bgPanMode);
      btn.setAttribute("aria-pressed", String(this.#bgPanMode));
    }
  }

  applyBackgroundPreview(patch, { temporary = true } = {}) {
    const root = this.viewport?.querySelector(".stagecraft-bg");
    if (!root || !patch) return;
    if ("fit" in patch) root.style.setProperty("--bg-fit", patch.fit === "contain" ? "contain" : "cover");
    if ("blur" in patch) root.style.setProperty("--bg-blur", `${patch.blur}px`);
    if ("brightness" in patch) root.style.setProperty("--bg-brightness", patch.brightness);
    if ("zoom" in patch) root.style.setProperty("--bg-zoom", patch.zoom);
    if ("panX" in patch) root.style.setProperty("--bg-pan-x", patch.panX);
    if ("panY" in patch) root.style.setProperty("--bg-pan-y", patch.panY);
    if ("flipX" in patch) root.classList.toggle("is-flipped", patch.flipX);
    if ("panVersion" in patch) root.classList.toggle("stagecraft-bg-legacy-pan", patch.panVersion === 0);
    if (temporary) this.#expirePreview("background", () => this.syncBackground(this.manager.state.background));
  }

  #applyFullscreen(fs) {
    if (!this.element) return;
    this.element.classList.toggle("stagecraft-fullscreen", Boolean(fs));
    const btn = this.element.querySelector("[data-action='toggleFullscreen']");
    if (btn) {
      btn.classList.toggle("is-on", fs);
      btn.setAttribute("aria-pressed", String(fs));
      btn.title = fs ? t("ExitFullscreen") : t("EnterFullscreen");
      const i = btn.querySelector("i");
      if (i) i.className = `fa-solid ${fs ? "fa-compress" : "fa-expand"}`;
    }
  }

  /* ---------- DOM sync ---------- */
  syncAll({ initial = false } = {}) {
    if (!this.viewport) return;
    this.#clearPreviewTimers();
    const s = this.manager.state;
    const presentation = this.manager.presentationKey;
    if (this.#presentation !== null && this.#presentation !== presentation) this.#effects?.transition(s.transition);
    this.#presentation = presentation;
    this.applyImpact({ kind: "blackout", blackout: s.blackout });
    const selectionScene = game.user.isGM ? `${s.draftMode}:${s.activeTabId}` : `${s.liveRevision}:${s.activeTabId}`;
    if (this.#selectionScene !== selectionScene) {
      this.#selectionScene = selectionScene;
      this.#setSelection([]);
      this.#clearHover?.();
      this.#hideTransformMenu();
      this.viewport.querySelector(".stagecraft-context-menu")?.toggleAttribute("hidden", true);
    }
    this.syncBackground(s.background);
    this.syncPortraits(s.portraits);
    this.applyAtmosphere(s, { temporary: false });
    this.#syncCloseLock();
    this.#syncWindow(s.window, initial);
    this.syncDirector();
  }

  applyImpact(payload) {
    this.#effects?.apply(payload, payload.id ? this.#portraitNode(payload.id) : null);
  }

  #updateWeatherLayer(input, preview = false) {
    const [type, field] = input.dataset.weatherLayer.split(".");
    const layers = this.manager.state.weather.layers.map((layer) => ({ ...layer }));
    const index = layers.findIndex((layer) => layer.type === type);
    if (field === "enabled") {
      if (input.checked && index < 0) layers.push({ type, intensity: 0.5, wind: 0.2 });
      if (!input.checked && index >= 0) layers.splice(index, 1);
    } else if (index >= 0) layers[index][field] = Number(input.value);
    this.manager.updateAtmosphere({ weather: { layers } }, { preview });
  }

  applyAtmosphere({ lighting, filter, weather }, { temporary = true } = {}) {
    const viewport = this.viewport;
    if (!viewport) return;
    viewport.style.setProperty("--stage-light-color", lighting.color);
    viewport.style.setProperty("--stage-light-opacity", lighting.opacity);
    viewport.style.setProperty("--stage-light-blend", lighting.blend);
    viewport.classList.toggle("stagecraft-tint-portraits", lighting.tintPortraits);
    for (const preset of FILTERS) {
      if (preset !== "none") viewport.classList.toggle(`stagecraft-filter-${preset}`, filter.preset === preset);
    }
    if (!this.#weatherFX && (weather.layers ?? [weather]).some((layer) => layer.type !== "none" && layer.intensity > 0)) {
      this.#weatherFX = new WeatherFX(viewport.querySelector(".stagecraft-weather"));
    }
    this.#weatherFX?.set(weather);
    if (temporary) this.#expirePreview("atmosphere", () => this.applyAtmosphere(this.manager.state, { temporary: false }));
  }

  #syncCloseLock() {
    if (!this.element) return;
    const locked = Boolean(this.manager.state.window.lockPlayers) && !game.user.isGM;
    this.element.dataset.stagecraftPlayerLocked = String(locked);
    const btn = this.element.querySelector("[data-action='toggleWindowLock']");
    if (btn) {
      const lockPlayers = this.manager.state.window.lockPlayers;
      btn.classList.toggle("is-on", lockPlayers);
      btn.setAttribute("aria-pressed", String(lockPlayers));
      btn.title = lockPlayers ? t("UnlockPlayers") : t("LockPlayers");
      const i = btn.querySelector("i");
      if (i) i.className = `fa-solid ${this.manager.state.window.lockPlayers ? "fa-lock" : "fa-lock-open"}`;
    }
  }

  syncBackground(bg) {
    const root = this.viewport?.querySelector(".stagecraft-bg");
    if (!root) return;
    this.applyBackgroundPreview(bg, { temporary: false });
    if (bg.src === this.#bgSrc) return;
    this.#bgSrc = bg.src;
    const prev = root.querySelector(`[data-slot="${this.#slot}"]`);
    this.#slot = this.#slot === "a" ? "b" : "a";
    const next = root.querySelector(`[data-slot="${this.#slot}"]`);
    next.querySelector("video")?.pause();
    next.replaceChildren();
    if (bg.src) {
      const media = bg.type === "video" ? el("video", "stagecraft-bg-media", null, { autoplay: "", loop: "", muted: "", playsinline: "" }) : el("img", "stagecraft-bg-media");
      if (bg.type === "video") media.muted = true;
      media.src = bg.src;
      next.append(media);
    }
    next.classList.toggle("is-active", !!bg.src);
    prev.classList.remove("is-active");
    const outgoing = prev.firstElementChild;
    if (outgoing) {
      const transitions = prev.getAnimations().map((animation) => animation.finished);
      Promise.allSettled(transitions).then(() => {
        if (prev.firstElementChild !== outgoing || prev.classList.contains("is-active")) return;
        if (outgoing instanceof HTMLVideoElement) outgoing.pause();
        outgoing.remove();
      });
    }
  }

  #setPortraitOpacity(node, opacity) {
    node.style.setProperty("--portrait-opacity", opacity);
    node.classList.toggle("is-transparent", opacity === 0);
  }

  #applyPortraitProps(node, p) {
    node.style.setProperty("--x", p.x);
    node.style.setProperty("--y", p.y);
    node.style.setProperty("--scale", p.scale);
    this.#setPortraitOpacity(node, p.opacity ?? 1);
    node.style.setProperty("--portrait-crop", `${p.cropBottom}%`);
    node.dataset.hoverName = p.displayName || p.name;
    node.classList.toggle("is-cropped", p.cropBottom > 0);
    node.classList.toggle("is-locked", p.locked);
    node.style.zIndex = p.zIndex;
    node.classList.toggle("is-flipped", p.flipX);
    node.classList.toggle("is-dimmed", p.dimmed);
    node.classList.toggle("is-silhouette", p.silhouette);
    node.classList.toggle("is-hidden-for-players", p.hidden);
    const fx = EFFECTS.includes(p.effect) ? p.effect : "none";
    for (const e of EFFECTS) node.classList.toggle(`is-fx-${e}`, e === fx);
    if (fx === "hurt" && !node.style.getPropertyValue("--portrait-blood-spatter")) {
      node.style.setProperty("--portrait-blood-spatter", bloodSpatter(p.id));
    }
    const inner = node.querySelector(".stagecraft-portrait-inner");
    if (inner) {
      const anim = ANIMS.includes(p.anim) ? p.anim : "none";
      for (const a of ANIMS) inner.classList.toggle(`is-anim-${a}`, a === anim);
    }
  }

  syncPortraits(portraits) {
    const cast = this.viewport?.querySelector(".stagecraft-cast");
    if (!cast) return;
    const existing = new Map([...cast.querySelectorAll(".stagecraft-portrait")].map((n) => [n.dataset.portraitId, n]));
    this.#selectedIds = new Set([...this.#selectedIds].filter((id) => portraits.some((p) => p.id === id)));
    for (const p of portraits) {
      if (p.hidden && !game.user.isGM) continue;
      let node = existing.get(p.id);
      if (!node) {
        node = el("div", "stagecraft-portrait", null, { "data-portrait-id": p.id });
        const inner = el("div", "stagecraft-portrait-inner");
        const shake = el("div", "stagecraft-portrait-shake");
        const media = el("div", "stagecraft-portrait-media", null, { "data-src": p.img });
        const image = el("img", "stagecraft-portrait-img", null, { src: p.img, alt: p.displayName || p.name, draggable: "false" });
        media.append(image);
        inner.append(media);
        shake.append(inner);
        node.append(shake);
        this.#setPortraitMask(node, image.src);
      } else this.#syncPortraitImage(node, p);
      const layer = cast.querySelector(`[data-portrait-layer="${p.layer}"]`);
      if (node.parentElement !== layer) layer.append(node);
      existing.delete(p.id);
      node.classList.toggle("is-selected", game.user.isGM && this.#selectedIds.has(p.id));
      node.classList.remove("is-previewing");
      this.#applyPortraitProps(node, p);
    }
    existing.forEach((n) => n.remove());
    if (existing.size) this.#clearHover?.();
    this.syncPlayerPortraitControls();
    this.#syncCastSelection();
    this.viewport.querySelector(".stagecraft-empty-hint")?.toggleAttribute("hidden", !!portraits.length || !!this.manager.state.background.src);
  }

  syncPlayerPortraitControls() {
    if (game.user.isGM || !this.viewport) return;
    const nodes = this.viewport.querySelectorAll(".stagecraft-portrait");
    if (!nodes.length) return;
    const allowed = new Set(this.manager.state.portraits
      .filter((p) => this.manager.canMovePlayerPortrait(p)).map(({ id }) => id));
    for (const node of nodes) {
      const id = node.dataset.portraitId;
      const controllable = allowed.has(id);
      node.classList.toggle("is-player-controllable", controllable);
      if (controllable) {
        node.setAttribute("tabindex", "0");
        node.setAttribute("aria-label", node.dataset.hoverName);
      } else {
        node.removeAttribute("tabindex");
        node.removeAttribute("aria-label");
        this.#selectedIds.delete(id);
      }
      node.classList.toggle("is-selected", controllable && this.#selectedIds.has(id));
    }
  }

  #setPortraitMask(node, src) {
    // Use the resolved image URL so CSS does not resolve relative paths against the stylesheet.
    node.style.setProperty("--portrait-mask", `url(${JSON.stringify(String(src).replace(/[\u0000-\u001f]/g, ""))})`);
  }

  #syncPortraitImage(node, portrait) {
    const media = node.querySelector(".stagecraft-portrait-media");
    const current = media.querySelector(".stagecraft-portrait-img");
    current.alt = portrait.displayName || portrait.name;
    media.dataset.name = current.alt;
    if (media.dataset.src === portrait.img) return;
    media.dataset.src = portrait.img;
    media.querySelector(".stagecraft-portrait-next")?.remove();
    if (current.getAttribute("src") === portrait.img) return;

    const next = el("img", "stagecraft-portrait-next", null, { alt: "", draggable: "false" });
    const signal = this.#abort.signal;
    next.addEventListener("load", () => {
      if (!next.isConnected) return;
      media.querySelector(".stagecraft-portrait-fading")?.remove();
      for (const animation of current.getAnimations()) animation.cancel();
      current.className = "stagecraft-portrait-fading";
      current.alt = "";
      next.className = "stagecraft-portrait-img";
      next.alt = media.dataset.name;
      this.#setPortraitMask(node, next.src);
      const outgoing = current.animate({ opacity: [1, 0] }, { duration: 450, fill: "forwards" });
      const incoming = next.animate({ opacity: [0, 1] }, { duration: 450 });
      const cancel = () => {
        outgoing.cancel();
        incoming.cancel();
      };
      const cleanup = () => {
        current.remove();
        signal.removeEventListener("abort", cancel);
      };
      signal.addEventListener("abort", cancel, { once: true });
      outgoing.finished.then(cleanup, cleanup);
    }, { once: true, signal });
    next.addEventListener("error", () => {
      if (next.parentElement !== media) return;
      media.dataset.src = current.getAttribute("src");
      next.remove();
    }, { once: true, signal });
    media.append(next);
    next.src = portrait.img;
  }

  #portraitNode(id) {
    return this.viewport?.querySelector(".stagecraft-cast")?.querySelector(`.stagecraft-portrait[data-portrait-id="${CSS.escape(id)}"]`);
  }

  #expirePreview(key, restore) {
    if (game.user.isGM) return;
    clearTimeout(this.#previewTimers.get(key));
    this.#previewTimers.set(key, setTimeout(() => {
      this.#previewTimers.delete(key);
      restore();
    }, 1200));
  }

  #clearPreviewTimers() {
    for (const timer of this.#previewTimers.values()) clearTimeout(timer);
    this.#previewTimers.clear();
  }

  applyPreview(id, patch) {
    const node = this.#portraitNode(id);
    if (!node) return;
    if (!game.user.isGM && ("x" in patch || "y" in patch)) node.classList.add("is-previewing");
    for (const k of ["x", "y", "scale"]) if (k in patch) node.style.setProperty(`--${k}`, patch[k]);
    if ("opacity" in patch) this.#setPortraitOpacity(node, patch.opacity);
    this.#expirePreview(`portrait:${id}`, () => {
      const portrait = this.manager.state.portraits.find((p) => p.id === id);
      if (!portrait || !node.isConnected) return;
      node.classList.remove("is-previewing");
      this.#applyPortraitProps(node, portrait);
    });
  }

  triggerShake(id) {
    const inner = this.#portraitNode(id)?.querySelector(".stagecraft-portrait-shake");
    inner?.animate([
      { transform: "translateX(0)" }, { transform: "translateX(-10px)" },
      { transform: "translateX(10px)" }, { transform: "translateX(-6px)" },
      { transform: "translateX(6px)" }, { transform: "translateX(0)" }
    ], { duration: 450, easing: "ease-in-out" });
  }

  syncDirector() {
    const root = this.element;
    const shell = root?.querySelector(".stagecraft-shell");
    const vp = this.viewport;
    const dir = root?.querySelector(".stagecraft-director");
    if (!shell || !vp || !dir) return;
    const { state } = this.manager;

    // Pure local UI view mode / overlay dock state (never mutates scene state or emits sockets)
    shell.classList.toggle("is-mode-director", this.#mode === "director");
    shell.classList.toggle("is-mode-live", this.#mode === "live");
    shell.classList.toggle("is-mode-cinema", this.#mode === "cinema");
    shell.style.setProperty("--dock-height", `${this.#dockHeight}px`);

    this.#zen = this.#mode === "cinema";
    this.#collapsed = this.#mode !== "director";
    root.classList.toggle("stagecraft-zen", this.#zen);
    const zenBtn = vp.querySelector("[data-action='toggleZen']");
    if (zenBtn) zenBtn.setAttribute("aria-pressed", String(this.#zen));

    const restoreBtn = shell.querySelector(".stagecraft-cinema-restore");
    if (restoreBtn) restoreBtn.hidden = !this.#zen;

    shell.querySelectorAll(".stagecraft-mode-btn").forEach((b) => {
      b.classList.toggle("is-active", b.dataset.mode === this.#mode);
    });

    this.#syncSceneTabs(root);
    root.querySelector("[data-scene-transition]").value = state.transition;
    const blackout = root.querySelector("[data-action='blackout']");
    blackout.setAttribute("aria-pressed", String(state.blackout));
    blackout.classList.toggle("is-on", state.blackout);
    for (const input of dir.querySelectorAll("[data-weather-layer]")) {
      const [type, field] = input.dataset.weatherLayer.split(".");
      const layer = state.weather.layers.find((entry) => entry.type === type);
      if (field === "enabled") input.checked = Boolean(layer);
      else {
        input.disabled = !layer;
        if (input !== input.ownerDocument.activeElement) input.value = layer?.[field] ?? (field === "wind" ? 0.2 : 0.5);
      }
    }
    this.syncLoadingStatus();
    const fit = state.background.fit === "contain" ? "contain" : "cover";
    dir.querySelectorAll("[data-action='setBgFit']").forEach((b) => {
      const active = b.dataset.fit === fit;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-pressed", String(active));
    });
    const flipScene = dir.querySelector("[data-action='flipScene']");
    flipScene.setAttribute("aria-pressed", String(state.background.flipX));
    flipScene.classList.toggle("is-on", state.background.flipX);
    dir.classList.toggle("is-collapsed", this.#collapsed);
    const dockBody = dir.querySelector(".stagecraft-dock-body");
    if (dockBody) dockBody.inert = this.#collapsed;
    const directorToggle = dir.querySelector(".stagecraft-director-toggle");
    if (directorToggle) {
      directorToggle.classList.toggle("is-collapsed", this.#collapsed);
      directorToggle.setAttribute("aria-expanded", String(!this.#collapsed));
      const icon = directorToggle.querySelector("i");
      if (icon) icon.className = this.#collapsed ? "fa-solid fa-chevron-up" : "fa-solid fa-chevron-down";
    }
    dir.querySelectorAll("[data-tab]").forEach((b) => {
      const active = b.dataset.tab === this.#tab;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-pressed", String(active && !this.#collapsed));
    });
    dir.querySelectorAll("[data-panel]").forEach((p) => { p.hidden = p.dataset.panel !== this.#tab; });
    for (const control of dir.querySelectorAll("[data-atmosphere]")) {
      const [group, field] = control.dataset.atmosphere.split(".");
      if (control.getAttribute("type") === "checkbox") control.checked = state[group][field];
      else control.value = state[group][field];
    }
    const vis = root.querySelector(".stagecraft-visible-btn");
    vis.textContent = state.visible ? t("HideStage") : t("ShowStage");
    vis.classList.toggle("is-on", state.visible);
    for (const input of dir.querySelectorAll("input[data-bg]")) {
      if (document.activeElement !== input) input.value = state.background[input.dataset.bg];
    }
    const list = dir.querySelector(".stagecraft-cast-list");
    const rows = new Map([...list.children].map((row) => [row.dataset.id, row]));
    for (const p of state.portraits) {
      let row = rows.get(p.id);
      if (!row) {
        row = el("div", "stagecraft-cast-row", null, { "data-id": p.id });
        row.append(el("img", "stagecraft-thumb", null, { alt: "" }), el("span", "stagecraft-cast-name"));
        const tools = el("div", "stagecraft-cast-actions");
        for (const [action, icon, title] of [["portraitFocus", "bullseye", t("Focus")], ["portraitDuplicate", "clone", t("Duplicate")], ["portraitFlip", "left-right", t("FlipHorizontal")], ["portraitShake", "bolt", t("Shake")], ["portraitRemove", "trash", t("Remove")]]) {
          const b = el("button", "stagecraft-icon-btn", null, { type: "button", "data-action": action, "data-id": p.id, title });
          b.append(el("i", `fa-solid fa-${icon}`));
          b.setAttribute("aria-label", title);
          tools.append(b);
        }
        const properties = el("div", "stagecraft-cast-properties");
        this.#createPortraitControls(properties, p);
        row.append(tools, properties);
        list.append(row);
      } else this.#syncPortraitControls(row, p);
      rows.delete(p.id);
      const img = row.firstElementChild;
      if (img.getAttribute("src") !== p.img) img.src = p.img;
      img.nextElementSibling.textContent = p.name;
    }
    rows.forEach((row) => row.remove());
    this.#syncCastSelection();
    const context = vp.querySelector(".stagecraft-context-controls");
    if (!context.parentElement.hidden) {
      const portrait = state.portraits.find((p) => p.id === this.#ctxId);
      if (portrait) this.#syncPortraitControls(context, portrait);
      else context.parentElement.hidden = true;
    }
  }

  #syncCastSelection() {
    const indicator = this.element?.querySelector(".stagecraft-cast-selection");
    if (!indicator) return;
    const count = this.#selectedIds.size;
    indicator.hidden = count === 0;
    indicator.textContent = count ? t("SelectionCount", { count }) : "";
    for (const row of this.element.querySelectorAll(".stagecraft-cast-row")) {
      row.classList.toggle("is-selected", this.#selectedIds.has(row.dataset.id));
    }
  }

  #syncSceneTabs(dir) {
    const { tabs, activeTabId, liveTabId, draftMode } = this.manager.state;
    const list = this.element.querySelector(".stagecraft-scene-tabs");
    const existing = new Map([...list.children].map((item) => [item.dataset.id, item]));
    for (const tab of tabs) {
      let item = existing.get(tab.id);
      if (!item) {
        item = el("div", "stagecraft-scene-tab", null, { "data-id": tab.id });
        const choose = el("button", "stagecraft-scene-tab-label", null, {
          type: "button", "data-action": "selectSceneTab", "data-id": tab.id, "data-scene-tab": ""
        });
        choose.append(el("i"), el("span"), el("small", "stagecraft-live-label", t("Live")));
        const close = el("button", "stagecraft-icon-btn", "×", { type: "button", "data-action": "closeSceneTab", "data-id": tab.id });
        item.append(choose, close);
        list.append(item);
      }
      existing.delete(tab.id);
      item.style.setProperty("--stagecraft-tab-color", tab.color);
      const [choose, close] = item.children;
      choose.firstElementChild.className = `fa-solid fa-${tab.icon}`;
      choose.firstElementChild.nextElementSibling.textContent = tab.name;
      choose.querySelector("small").hidden = tab.id !== liveTabId;
      choose.classList.toggle("is-active", tab.id === activeTabId);
      choose.setAttribute("aria-pressed", String(tab.id === activeTabId));
      close.setAttribute("aria-label", t("CloseNamed", { name: tab.name }));
      close.disabled = tabs.length < 2;
    }
    existing.forEach((item) => item.remove());
    const toggle = dir.querySelector("[data-action='toggleDraft']");
    toggle.textContent = draftMode ? t("Draft") : t("Live");
    toggle.setAttribute("aria-pressed", String(draftMode));
    dir.querySelector("[data-action='publishScene']").disabled = !draftMode;
    dir.querySelector("[data-action='undoScene']").disabled = !this.manager.canUndo;
    for (const button of dir.querySelectorAll("[data-action='saveStagePreset'], [data-action='overwriteStagePreset']")) {
      button.disabled = draftMode;
    }
  }

  async #createAssetFolder(category) {
    if (!game.user.isGM) return;
    const result = await foundry.applications.api.DialogV2.input({
      window: { title: t("NewFolder") }, rejectClose: false,
      content: this.#dialogField("FolderName", "folder", { autofocus: "", required: "" })
    });
    const folder = await this.manager.createAssetFolder(result?.folder);
    if (!folder) return;
    this.#assetFolder[category] = folder;
    this.syncLibraries(category);
  }

  #importAssetFolder(category) {
    if (!game.user.isGM) return;
    const folder = this.#assetFolder[category] ?? DEFAULT_FOLDER;
    pick("folder", "", async (path, picker) => {
      const imageExtensions = Object.keys(CONST.IMAGE_FILE_EXTENSIONS);
      const supported = new Set(category === "portrait" ? imageExtensions
        : [...imageExtensions, ...Object.keys(CONST.VIDEO_FILE_EXTENSIONS)]);
      const extensions = [...supported].map((extension) => `.${extension}`);
      try {
        const source = picker?.activeSource || "data";
        const { files = [] } = await FP().browse(source, path, { extensions, bucket: picker?.source?.bucket });
        const entries = files.filter((file) => typeof file === "string"
          && supported.has(file.split(/[?#]/)[0].split(".").pop().toLowerCase())).map((img) => ({ img }));
        const added = await this.manager.addAssets(entries, { category, folder });
        ui.notifications.info(t("Imported", { count: added.length, folder: this.#folderLabel(folder) }));
      } catch (error) {
        console.error("Stagecraft | Asset folder import failed", error);
        ui.notifications.error(t("BrowseFolderFailed"));
      }
    });
  }

  #folderLabel(folder) { return folder === DEFAULT_FOLDER ? t("General") : folder; }

  syncLibraries(category) {
    for (const library of this.element?.querySelectorAll("[data-asset-library]") ?? []) {
      const cat = library.dataset.assetLibrary;
      if (category && cat !== category) continue;
      const selected = this.#assetFolder[cat];
      const folders = this.manager.getAssetFolders(cat);
      const query = library.querySelector("[data-asset-search]").value.trim().toLocaleLowerCase();
      const filter = library.querySelector(".stagecraft-folder-filter");
      const selectedFolder = folders.includes(selected) ? selected : null;
      this.#assetFolder[cat] = selectedFolder;
      filter.replaceChildren(...[null, ...folders].map((folder) => {
        const btn = el("button", folder === selectedFolder ? "is-on" : "", folder ? this.#folderLabel(folder) : t("All"), {
          type: "button", "data-action": "filterAssetFolder", "data-category": cat,
          "aria-pressed": String(folder === selectedFolder)
        });
        if (folder !== null) btn.dataset.folder = folder;
        return btn;
      }));
      this.#syncRecent(cat);
      const grid = library.querySelector(".stagecraft-library-grid");
      const collection = this.manager.getAssets(cat);
      const assets = collection.filter((asset) =>
        (!selectedFolder || asset.folder === selectedFolder) && String(asset.name ?? "").toLocaleLowerCase().includes(query));
      const spawn = cat === "portrait" ? "spawnAsset" : "applyBgAsset";
      grid.replaceChildren(...assets.map((asset) => {
        const { id, img, name, folder } = asset;
        const cell = el("div", "stagecraft-library-item");
        const thumb = el("div", "stagecraft-asset");
        const open = el("button", "stagecraft-asset-open", null, {
          type: "button", "data-action": spawn, "data-img": img, "data-name": name, "data-crop": asset.cropBottom, title: name
        });
        open.append(detectMediaType(img) === "video"
          ? el("video", null, null, { src: img, muted: "", preload: "metadata" })
          : el("img", null, null, { src: img, alt: name, loading: "lazy" }));
        const del = el("button", "stagecraft-asset-del", null, {
          type: "button", "data-action": "deleteAsset", "data-id": id, title: t("Delete"), "aria-label": t("DeleteNamed", { name })
        });
        del.append(el("i", "fa-solid fa-xmark"));
        thumb.append(open, del, this.#pinButton("pinAsset", asset));
        const move = el("select", "stagecraft-asset-folder", null, { "data-move-asset": id, "aria-label": t("FolderFor", { name }) });
        for (const target of folders) move.append(el("option", null, this.#folderLabel(target), { value: target }));
        move.value = folder;
        cell.append(thumb, move);
        if (cat === "portrait") cell.append(el("input", "stagecraft-asset-crop", null, {
          type: "range", min: "0", max: "95", step: "1", value: asset.cropBottom,
          "data-asset-crop": id, title: t("DefaultCrop"), "aria-label": t("DefaultCropFor", { name })
        }));
        return cell;
      }));
      const empty = library.querySelector(".stagecraft-library-empty");
      empty.hidden = Boolean(assets.length);
      if (!empty.hidden) empty.textContent = t(collection.length ? "NoAssets" : "NoRegisteredAssets");
    }
  }

  syncPresets() {
    const panel = this.element?.querySelector("[data-panel='presets']");
    if (!panel) return;
    const groups = new Map();
    for (const preset of this.manager.presets) {
      if (!groups.has(preset.folder)) groups.set(preset.folder, []);
      groups.get(preset.folder).push(preset);
    }
    const sections = [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([folder, presets]) => {
      const section = el("section", "stagecraft-preset-group");
      section.append(el("h4", null, this.#folderLabel(folder)));
      for (const { id, name, pinned } of presets) {
        const row = el("div", "stagecraft-preset-row");
        const load = el("button", "stagecraft-preset-load", name, {
          type: "button", "data-action": "loadStagePreset", "data-id": id, title: t("LoadNamed", { name })
        });
        row.append(load);
        for (const [action, icon, label] of [
          ["overwriteStagePreset", "floppy-disk", "Overwrite"],
          ["deleteStagePreset", "trash", "Delete"]
        ]) {
          const button = el("button", "stagecraft-icon-btn", null, {
            type: "button", "data-action": action, "data-id": id, "aria-label": t(`${label}Named`, { name }), title: t(label)
          });
          button.append(el("i", `fa-solid fa-${icon}`));
          if (action === "overwriteStagePreset") button.disabled = this.manager.state.draftMode;
          row.append(button);
        }
        row.append(this.#pinButton("pinPreset", { id, name, pinned }));
        section.append(row);
      }
      return section;
    });
    panel.querySelector(".stagecraft-preset-groups").replaceChildren(...sections);
    panel.querySelector(".stagecraft-preset-empty").hidden = Boolean(sections.length);
  }

  #pinButton(action, entry) {
    const pin = el("button", "stagecraft-icon-btn stagecraft-pin", null, { type: "button",
      "data-action": action, "data-id": entry.id, "aria-pressed": String(Boolean(entry.pinned)),
      title: entry.pinned ? t("Unpin") : t("Pin"),
      "aria-label": t(entry.pinned ? "UnpinNamed" : "PinNamed", { name: entry.name })
    });
    pin.append(el("i", "fa-solid fa-thumbtack"));
    return pin;
  }

  #artShortcut(category, art) {
    return el("button", "stagecraft-quick-item", art.name, {
      type: "button", "data-action": category === "portrait" ? "spawnAsset" : "applyBgAsset",
      "data-img": art.img, "data-name": art.name, "data-crop": art.cropBottom ?? 0, title: art.name
    });
  }

  #syncRecent(category) {
    const list = this.element?.querySelector(`[data-recent-art="${category}"]`);
    if (!list) return;
    const recent = this.#recents[category];
    list.replaceChildren(...recent.map((art) => this.#artShortcut(category, art)));
    list.parentElement.hidden = !recent.length;
  }

  syncQuickAccess() {
    const list = this.element?.querySelector(".stagecraft-quick-items");
    if (!list) return;
    const entries = [];
    for (const asset of this.manager.getAssets()) {
      if (asset.pinned) entries.push(this.#artShortcut(asset.category, asset));
    }
    for (const preset of this.manager.presets) {
      if (preset.pinned) entries.push(el("button", "stagecraft-quick-item", preset.name, {
        type: "button", "data-action": "loadStagePreset", "data-id": preset.id, title: t("PresetTooltip", { name: preset.name })
      }));
    }
    for (const pad of this.soundboard?.pads ?? []) {
      if (pad.pinned) entries.push(this.#soundButton(pad, false));
    }
    list.replaceChildren(...entries);
    list.parentElement.hidden = !entries.length;
    this.syncNowPlaying();
  }

  syncLoadingStatus() {
    const dot = this.element?.querySelector(".stagecraft-load-status");
    if (!dot || !this.sceneSync) return;
    const players = this.sceneSync.players;
    const state = players.some(({ status }) => status === "failed") ? "failed"
      : players.some(({ status }) => status === "loading") ? "loading" : players.length ? "ready" : "idle";
    dot.dataset.status = state;
    const labels = { ready: t("SyncReady"), loading: t("SyncLoading"), failed: t("SyncFailed") };
    dot.title = players.map(({ name, status }) => `${name}: ${labels[status]}`).join("\n") || t("SyncNone");
    dot.setAttribute("aria-label", dot.title);
    this.element.querySelector("[data-action='publishScene']").title = dot.title;
  }

  syncSoundMaster() {
    const slider = this.viewport?.querySelector("[data-sound-master]");
    if (slider && slider !== slider.ownerDocument.activeElement) slider.value = this.soundboard?.master ?? 1;
  }

  syncNowPlaying() {
    const root = this.element;
    const list = root?.querySelector(".stagecraft-playing-items");
    if (!list) return;
    const playing = this.soundboard?.playing ?? [];
    const active = new Set(playing.map(({ id }) => id));
    for (const button of root.querySelectorAll("[data-action='playSound']")) {
      const on = active.has(button.dataset.id);
      button.classList.toggle("is-playing", on);
      button.setAttribute("aria-pressed", String(on));
    }
    list.replaceChildren(...playing.map(({ id, name, loop, loading, local }) => {
      const row = el("span", "stagecraft-playing-chip");
      row.append(el("span", null, local ? t("LocalPreview", { name }) : name, {
        title: loading ? t("SyncLoading") : loop ? t("Loop") : t("Playing")
      }));
      const stop = el("button", "stagecraft-icon-btn", null, {
        type: "button", "data-action": "stopSound", "data-id": id, title: t("Stop"), "aria-label": t("StopNamed", { name })
      });
      stop.append(el("i", "fa-solid fa-stop"));
      row.append(stop);
      return row;
    }));
    list.parentElement.hidden = !playing.length;
  }

  async #toggleSoundView() {
    this.#soundView = this.#soundView === "icons" ? "list" : "icons";
    this.syncSoundboard();
    await game.settings.set(MODULE_ID, SETTING_SOUND_VIEW, this.#soundView);
  }

  async #dropSound(transfer) {
    if (!game.user?.isGM || !this.soundboard || !transfer) return;
    try {
      const files = [...(transfer.files ?? [])].filter((file) => validSource(file.name));
      if (files.length) {
        for (const file of files) {
          const src = await uploadLocalMedia(file, "stagecraft-audio");
          await this.soundboard.addPad(src, { name: inferName(file.name) });
        }
        return;
      }
      const source = transfer.getData("text/plain") || transfer.getData("text/uri-list");
      if (!source) return;
      const data = JSON.parse(source);
      if (data.type !== "PlaylistSound" || typeof data.uuid !== "string") return;
      const document = await fromUuid(data.uuid);
      if (document?.documentName === "PlaylistSound") {
        await this.soundboard.addPad(document.path, { name: document.name, volume: document.volume, loop: document.repeat });
      }
    } catch (error) {
      console.error("Stagecraft | Could not import sound", error);
      ui.notifications.error(t("ImportAudioFailed"));
    }
  }

  #soundButton(pad, iconOnly) {
    const play = el("button", "stagecraft-sound-play", null, {
      type: "button", "data-action": "playSound", "data-id": pad.id, title: pad.name, "aria-label": pad.name
    });
    const icon = el("i", `fa-solid fa-${pad.icon}`, null, { "aria-hidden": "true" });
    icon.style.color = pad.color;
    play.append(icon, el("span", iconOnly ? "stagecraft-sound-label" : null, pad.name));
    if (pad.loop) {
      play.append(el("i", "fa-solid fa-repeat stagecraft-sound-loop-indicator", null, { "aria-hidden": "true" }));
      play.setAttribute("aria-label", t("LoopSoundName", { name: pad.name }));
      play.title = t("LoopSoundName", { name: pad.name });
    }
    return play;
  }

  syncSoundboard() {
    const panel = this.element?.querySelector("[data-panel='sounds']");
    if (!panel) return;
    const query = panel.querySelector("[data-sound-search]").value.trim().toLocaleLowerCase();
    const icons = this.#soundView === "icons";
    const toggle = panel.querySelector("[data-action='toggleSoundView']");
    toggle.setAttribute("aria-pressed", String(icons));
    toggle.title = icons ? t("ShowList") : t("ShowIcons");
    panel.classList.toggle("stagecraft-sounds-list", !icons);
    const groups = new Map();
    for (const pad of this.soundboard?.pads ?? []) {
      if (!pad.name.toLocaleLowerCase().includes(query)) continue;
      if (!groups.has(pad.folder)) groups.set(pad.folder, []);
      groups.get(pad.folder).push(pad);
    }
    const sections = [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([folder, pads]) => {
      const group = el("section", "stagecraft-sound-group");
      group.append(el("h4", null, this.#folderLabel(folder)));
      const grid = el("div", "stagecraft-sound-grid");
      for (const pad of pads) {
        const tile = el("div", "stagecraft-sound-pad");
        const configure = el("button", "stagecraft-icon-btn stagecraft-sound-configure", null, {
          type: "button", "data-action": "configureSound", "data-id": pad.id,
          title: t("Configure"), "aria-label": t("ConfigureNamed", { name: pad.name })
        });
        configure.append(el("i", "fa-solid fa-gear"));
        tile.append(this.#soundButton(pad, icons), configure, this.#pinButton("pinSound", pad));
        grid.append(tile);
      }
      group.append(grid);
      return group;
    });
    panel.querySelector(".stagecraft-sound-groups").replaceChildren(...sections);
    panel.querySelector(".stagecraft-sound-empty").hidden = Boolean(sections.length);
    const config = panel.querySelector(".stagecraft-sound-config");
    if (!config.hidden && !this.soundboard?.pads.some(({ id }) => id === config.dataset.id)) config.hidden = true;
    this.syncNowPlaying();
  }

  #openSoundConfig(id, moveTab = true) {
    const pad = this.soundboard?.pads.find((entry) => entry.id === id);
    if (!pad || !game.user?.isGM) return;
    if (moveTab && this.#tab !== "sounds") {
      this.#tab = "sounds";
      this.syncDirector();
    }
    const config = this.element.querySelector(".stagecraft-sound-config");
    if (config.dataset.id !== id) config.querySelector("[data-sound-icon-search]").value = "";
    config.dataset.id = id;
    config.hidden = false;
    if (moveTab) config.scrollIntoView?.({ block: "nearest" });
    const fields = config.querySelector(".stagecraft-sound-config-fields");
    const controls = [
      ["name", t("Name"), "text", { maxlength: "80" }], ["color", t("Color"), "color", {}],
      ["volume", t("Volume"), "range", { min: "0", max: "1", step: "0.05" }],
      ["loop", t("Loop"), "checkbox", {}], ["folder", t("Folder"), "text", { maxlength: "80" }]
    ];
    fields.replaceChildren(...controls.map(([key, label, type, attrs]) => {
      const wrap = el("label", null, label);
      const input = el("input", null, null, { ...attrs, type, value: pad[key], "data-sound-field": key, "data-id": id });
      if (type === "checkbox") input.checked = pad[key];
      wrap.append(input);
      return wrap;
    }));
    config.querySelector("[data-action='removeSound']").dataset.id = id;
    this.#syncIconCatalog(config);
  }

  #syncIconCatalog(config) {
    const query = config.querySelector("[data-sound-icon-search]").value.trim().toLocaleLowerCase();
    const id = config.dataset.id;
    const pad = this.soundboard?.pads.find((entry) => entry.id === id);
    const groups = [];
    for (const [category, values] of Object.entries(SOUND_ICONS)) {
      const label = t(`SoundCategory.${category}`);
      const icons = values.filter((icon) => `${label} ${t(`SoundIcon.${icon}`)} ${icon}`.toLocaleLowerCase().includes(query));
      if (!icons.length) continue;
      const group = el("section");
      group.append(el("h4", null, label));
      for (const icon of icons) {
        const btn = el("button", "stagecraft-icon-btn", null, { type: "button", "data-action": "chooseSoundIcon",
          "data-id": id, "data-icon": icon, "aria-label": t(`SoundIcon.${icon}`),
          "aria-pressed": String(icon === pad?.icon), title: t(`SoundIcon.${icon}`) });
        btn.append(el("i", `fa-solid fa-${icon}`));
        group.append(btn);
      }
      groups.push(group);
    }
    config.querySelector(".stagecraft-icon-catalog").replaceChildren(...groups);
  }
}
