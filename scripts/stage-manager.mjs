import { t } from "./i18n.mjs";
import { LIGHT_PRESETS, SCENE_TRANSITIONS, mergeWeather, normalizeAtmosphere } from "./atmosphere.mjs";

export const MODULE_ID = "stagecraft";
export const SOCKET_NAME = "module.stagecraft";
export const SETTING_STATE = "stageState";
export const SETTING_PLAYER_PORTRAITS = "playerPortraitControl";
export const SETTING_ASSETS = "assetLibrary";
export const SETTING_FOLDERS = "assetFolders";
export const SETTING_PRESETS = "stagePresets";
export const DEFAULT_FOLDER = "Geral";
export const TAB_ICONS = Object.freeze(["image", "masks-theater", "moon", "sun", "tree", "fire", "castle", "flag"]);
const FIRST_TAB = "stagecraft-initial";
const DEFAULT_TAB_COLOR = "#60a5fa";

function tabAppearance(value, fallbackName) {
  return {
    name: typeof value?.name === "string" && value.name.trim() ? value.name.trim().slice(0, 60) : fallbackName,
    color: typeof value?.color === "string" && /^#[\da-f]{6}$/i.test(value.color) ? value.color : DEFAULT_TAB_COLOR,
    icon: TAB_ICONS.includes(value?.icon) ? value.icon : TAB_ICONS[0]
  };
}

export function normalizeFolder(value) {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 80) : DEFAULT_FOLDER;
}

function normalizeFolders(value) {
  return Array.isArray(value) ? [...new Set(value.map(normalizeFolder))] : [];
}
export const EFFECTS = Object.freeze(["grayscale", "sepia", "blur", "glow", "hurt", "ghost", "poison"]);
export const ANIMS = Object.freeze(["breathe", "float", "bounce"]);

export const DEFAULT_STAGE_STATE = {
  visible: false, blackout: false, transition: "crossfade",
  background: { src: "", type: "image", fit: "cover", blur: 0, brightness: 1.0, zoom: 1.0, panX: 50, panY: 50, panVersion: 1, flipX: false },
  portraits: [],
  ...normalizeAtmosphere(),
  window: { width: 960, height: 560, lockPlayers: false, fullscreen: false }
};

const clamp = (v, min, max) => Math.min(max, Math.max(min, Number(v) || 0));
const clone = (o) => foundry.utils.deepClone(o);
const PORTRAIT_PREVIEW_LIMITS = { x: [-Infinity, Infinity], y: [-Infinity, Infinity], scale: [0.2, 3], opacity: [0, 1] };
const PORTRAIT_POSITION_LIMITS = { x: [0, 100], y: [0, 120] };
const BACKGROUND_LIMITS = { blur: [0, 24], brightness: [0.2, 2], zoom: [1, 2.5], panX: [0, 100], panY: [0, 100] };
const WINDOW_SIZE_LIMITS = { width: [1, 8192], height: [1, 8192] };

function boundedNumbers(value, limits) {
  const patch = {};
  for (const [key, [min, max]] of Object.entries(limits)) {
    if (Number.isFinite(value?.[key])) patch[key] = clamp(value[key], min, max);
  }
  return patch;
}

function normalizeBackground(value) {
  const defaults = DEFAULT_STAGE_STATE.background;
  const legacy = value?.panVersion !== 1 && (value?.panX !== undefined || value?.panY !== undefined);
  const limits = legacy ? { ...BACKGROUND_LIMITS, panX: [-100, 100], panY: [-100, 100] } : BACKGROUND_LIMITS;
  const src = typeof value?.src === "string" ? value.src : "";
  return {
    ...defaults,
    panX: legacy ? 0 : 50,
    panY: legacy ? 0 : 50,
    ...boundedNumbers(value, limits),
    src,
    type: src && (value?.type === "video" || detectMediaType(src) === "video") ? "video" : "image",
    fit: value?.fit === "contain" ? "contain" : "cover",
    panVersion: legacy ? 0 : 1, flipX: value?.flipX === true
  };
}

function normalizeAssets(value) {
  if (!Array.isArray(value)) return [];
  return clone(value.filter((asset) => asset && typeof asset.img === "string"))
    .map((asset) => ({ ...asset, folder: normalizeFolder(asset.folder), cropBottom: clamp(asset.cropBottom, 0, 95), pinned: asset.pinned === true }));
}

export function detectMediaType(src = "") {
  return /\.(webm|mp4|m4v|ogv)$/i.test(String(src).split(/[?#]/)[0]) ? "video" : "image";
}

export function inferName(src = "") {
  let file = String(src).split("?")[0].split("/").pop() || "";
  try { file = decodeURIComponent(file); } catch { /* keep names containing a literal percent sign */ }
  return file.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || "Portrait";
}

function normalizePortrait(p = {}) {
  return {
    ...p,
    id: typeof p.id === "string" && p.id ? p.id : foundry.utils.randomID(),
    name: typeof p.name === "string" ? p.name : "Portrait",
    img: typeof p.img === "string" ? p.img : "",
    actorId: p.actorId ?? null, x: Number(p.x ?? 50), y: Number(p.y ?? 100),
    scale: Number(p.scale ?? 1), flipX: !!p.flipX, zIndex: Number(p.zIndex ?? 10),
    dimmed: !!p.dimmed, silhouette: !!p.silhouette,
    opacity: Math.min(1, Math.max(0, Number(p.opacity ?? 1) || 0)),
    hidden: !!p.hidden, locked: p.locked === true, layer: p.layer === "foreground" ? "foreground" : "cast",
    cropBottom: clamp(p.cropBottom, 0, 95), displayName: typeof p.displayName === "string" ? p.displayName.trim().slice(0, 80) : "",
    effect: EFFECTS.includes(p.effect) ? p.effect : "none",
    anim: ANIMS.includes(p.anim) ? p.anim : "none"
  };
}

function normalizeScene(raw) {
  const s = foundry.utils.mergeObject(clone(DEFAULT_STAGE_STATE), clone(raw || {}), { inplace: false });
  s.visible = s.visible === true;
  s.blackout = s.blackout === true;
  s.transition = SCENE_TRANSITIONS.includes(s.transition) ? s.transition : "crossfade";
  s.background = normalizeBackground(raw?.background);
  Object.assign(s, normalizeAtmosphere(raw));
  s.portraits = (Array.isArray(raw?.portraits) ? raw.portraits : []).filter(Boolean).map(normalizePortrait);
  s.window = {
    ...DEFAULT_STAGE_STATE.window,
    ...boundedNumbers(raw?.window, WINDOW_SIZE_LIMITS),
    lockPlayers: raw?.window?.lockPlayers === true,
    fullscreen: raw?.window?.fullscreen === true
  };
  return s;
}

function stageSnapshot(value) {
  const { tabs, activeTabId, liveTabId, draftMode, liveRevision, visible, window, transition, ...scene } = value ?? {};
  const snapshot = normalizeScene(scene);
  delete snapshot.visible;
  delete snapshot.window;
  delete snapshot.transition;
  return snapshot;
}

export function normalizeState(raw) {
  const { tabs: rawTabs, ...fields } = raw ?? {};
  const root = normalizeScene(fields);
  const seen = new Set();
  const tabs = [];
  for (const tab of Array.isArray(rawTabs) ? rawTabs : []) {
    if (typeof tab?.id !== "string" || !tab.id || seen.has(tab.id)) continue;
    seen.add(tab.id);
    tabs.push({ id: tab.id, ...tabAppearance(tab, t("Scene")), state: stageSnapshot(tab.state) });
  }
  if (!tabs.length) tabs.push({ id: FIRST_TAB, ...tabAppearance(null, t("SceneName", { number: 1 })), state: stageSnapshot(root) });
  const live = tabs.find((tab) => tab.id === raw?.liveTabId) ?? tabs[0];
  return {
    ...root, ...clone(live.state), tabs, activeTabId: live.id, liveTabId: live.id,
    draftMode: false, liveRevision: typeof raw?.liveRevision === "string" ? raw.liveRevision : FIRST_TAB
  };
}

function padIds(values) {
  return [...new Set(Array.isArray(values) ? values.filter((id) => typeof id === "string" && id.length && id.length <= 100) : [])].slice(0, 40);
}

function normalizePresets(raw) {
  const seen = new Set();
  const presets = [];
  for (const preset of Array.isArray(raw) ? raw : []) {
    const { id, name, folder, snapshot } = preset ?? {};
    if (typeof id !== "string" || !id || seen.has(id) || typeof name !== "string" || !name.trim()
      || !snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) continue;
    seen.add(id);
    presets.push({ id, name: name.trim().slice(0, 80), folder: normalizeFolder(folder),
      pinned: preset.pinned === true, audioPads: padIds(preset.audioPads), snapshot: stageSnapshot(snapshot) });
  }
  return presets;
}

export class StageManager {
  state = normalizeState(DEFAULT_STAGE_STATE);
  #published = clone(this.state);
  #draft = null;
  #draftRevision = "";
  #draftAudio = new Map();
  #undo = new Map();
  #undoKey = null;
  assets = [];
  presets = [];
  assetFolders = [];
  #listeners = new Set();
  #persistTimer = null;
  #publishedMoveTimer = null;
  #windowPersistTimer = null;
  #previewTimer = null;
  #lastPreview = 0;
  #pendingPreviews = new Map();
  #stateWrites = Promise.resolve();
  #assetWrites = Promise.resolve();
  #presetWrites = Promise.resolve();
  #clientId = foundry.utils.randomID();

  subscribe(fn) {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  #notify(type, payload) {
    for (const fn of this.#listeners) fn(type, payload);
  }

  getState() { return clone(this.state); }

  loadFromSettings() {
    this.state = normalizeState(game.settings.get(MODULE_ID, SETTING_STATE));
    this.#published = clone(this.state);
    this.assets = normalizeAssets(game.settings.get(MODULE_ID, SETTING_ASSETS));
    this.assetFolders = normalizeFolders(game.settings.get(MODULE_ID, SETTING_FOLDERS));
    if (game.user.isGM) this.presets = normalizePresets(game.settings.get(MODULE_ID, SETTING_PRESETS));
  }

  #emit(payload) { game.socket.emit(SOCKET_NAME, payload); }
  #portrait(id) { return this.state.portraits.find((p) => p.id === id); }
  #maxZ() { return Math.max(9, ...this.state.portraits.map((p) => p.zIndex)); }

  /* ---------- Scene tabs ---------- */
  #captureTab() {
    const tab = this.state.tabs.find((entry) => entry.id === this.state.activeTabId);
    if (tab) tab.state = stageSnapshot(this.state);
    return tab;
  }

  #rememberDraft() {
    this.#captureTab();
    this.#draft = { tabs: clone(this.state.tabs), activeTabId: this.state.activeTabId };
  }

  #switchTab(tab) {
    const { visible, window, tabs, liveTabId, draftMode, liveRevision, transition } = this.state;
    this.state = { ...clone(tab.state), visible, window, tabs, liveTabId, draftMode, liveRevision, transition, activeTabId: tab.id };
    if (draftMode) this.#draftRevision = foundry.utils.randomID();
    else {
      this.state.liveTabId = tab.id;
      this.state.liveRevision = foundry.utils.randomID();
    }
  }

  setDraftMode(enabled) {
    if (!game.user?.isGM || this.state.draftMode === enabled) return;
    if (enabled) {
      this.persistState();
      const workspace = this.#draft ?? { tabs: clone(this.state.tabs), activeTabId: this.state.activeTabId };
      this.state.draftMode = true;
      this.state.tabs = workspace.tabs;
      this.#switchTab(workspace.tabs.find((tab) => tab.id === workspace.activeTabId) ?? workspace.tabs[0]);
    } else {
      this.#rememberDraft();
      this.state = clone(this.#published);
    }
    this.#undoKey = null;
    this.#notify("state", this.state);
  }

  publishScene() {
    if (!game.user?.isGM || !this.state.draftMode) return;
    const active = this.#captureTab();
    const published = clone(this.#published);
    const index = published.tabs.findIndex((tab) => tab.id === active.id);
    if (index === -1) published.tabs.push(clone(active));
    else published.tabs[index] = clone(active);
    published.transition = this.state.transition;
    published.liveTabId = active.id;
    published.liveRevision = foundry.utils.randomID();
    this.#published = normalizeState(published);
    this.state.liveTabId = active.id;
    this.state.liveRevision = published.liveRevision;
    const audio = this.#draftAudio.get(active.id);
    this.#draftAudio.delete(active.id);
    return this.persistState({ global: true, audio });
  }

  get publishedState() { return this.#published; }

  get presentationKey() { return this.state.draftMode ? `draft:${this.#draftRevision}` : this.state.liveRevision; }

  setTransition(value) {
    if (!game.user?.isGM || !SCENE_TRANSITIONS.includes(value)) return;
    this.state.transition = value;
    return this.persistState();
  }

  impact(kind, id) {
    if (!game.user?.isGM || !["blackout", "flash", "screen-shake", "reveal"].includes(kind)) return;
    const portrait = kind === "reveal" ? this.#portrait(id) : null;
    if (kind === "reveal" && !portrait?.silhouette) return;
    const payload = { action: "stageImpact", kind, id, blackout: !this.state.blackout,
      tabId: this.state.liveTabId, revision: this.state.liveRevision };
    this.#notify("impact", payload);
    if (!this.state.draftMode && !portrait?.hidden) this.#emit(payload);
    if (kind === "reveal") return this.updatePortrait(id, { silhouette: false });
    if (kind === "blackout") {
      this.recordUndo();
      this.state.blackout = payload.blackout;
      return this.persistState();
    }
  }

  selectTab(id) {
    if (!game.user?.isGM || id === this.state.activeTabId) return;
    const tab = this.state.tabs.find((entry) => entry.id === id);
    if (!tab) return;
    this.#captureTab();
    this.#switchTab(tab);
    return this.persistState();
  }

  createTab(duplicateId = null) {
    if (!game.user?.isGM) return;
    this.#captureTab();
    const source = this.state.tabs.find((tab) => tab.id === duplicateId);
    const look = source ? { ...source, name: t("CopiedScene", { name: source.name }).slice(0, 60) } : null;
    const tab = {
      id: foundry.utils.randomID(), ...tabAppearance(look, t("SceneName", { number: this.state.tabs.length + 1 })),
      state: source ? clone(source.state) : stageSnapshot(DEFAULT_STAGE_STATE)
    };
    this.state.tabs.push(tab);
    this.#switchTab(tab);
    return this.persistState();
  }

  editTab(id, patch) {
    if (!game.user?.isGM) return;
    const tab = this.state.tabs.find((entry) => entry.id === id);
    if (!tab) return;
    Object.assign(tab, tabAppearance({ ...tab, ...patch }, tab.name));
    return this.persistState();
  }

  closeTab(id) {
    if (!game.user?.isGM || this.state.tabs.length < 2) return;
    const index = this.state.tabs.findIndex((tab) => tab.id === id);
    if (index === -1) return;
    this.state.tabs.splice(index, 1);
    if (this.state.draftMode) this.#draftAudio.delete(id);
    if (this.state.activeTabId === id) this.#switchTab(this.state.tabs[Math.min(index, this.state.tabs.length - 1)]);
    this.#undo.delete(this.#historyKey(id));
    return this.persistState();
  }

  #historyKey(id = this.state.activeTabId) {
    return `${this.state.draftMode ? "draft" : "live"}:${id}`;
  }

  get canUndo() { return Boolean(this.#undo.get(this.#historyKey())?.length); }

  recordUndo(key = null) {
    if (!game.user?.isGM || (key && key === this.#undoKey)) return;
    const id = this.#historyKey();
    const stack = this.#undo.get(id) ?? [];
    const current = stageSnapshot(this.state);
    if (JSON.stringify(current) !== JSON.stringify(stack.at(-1))) {
      stack.push(current);
      const otherMode = this.state.draftMode ? "live" : "draft";
      const other = this.#undo.get(`${otherMode}:${this.state.activeTabId}`);
      if (stack.length + (other?.length ?? 0) > 20) {
        if (other?.length) other.shift();
        else stack.shift();
      }
    }
    this.#undo.set(id, stack);
    this.#undoKey = key;
  }

  undoScene() {
    if (!game.user?.isGM) return;
    const stack = this.#undo.get(this.#historyKey());
    if (!stack?.length) return;
    let snapshot = stack.pop();
    if (JSON.stringify(snapshot) === JSON.stringify(stageSnapshot(this.state))) snapshot = stack.pop();
    if (snapshot) Object.assign(this.state, snapshot);
    return this.persistState();
  }

  /* ---------- Hybrid sync ---------- */
  #queuePreview(action, patch, id) {
    if (this.state.draftMode && action !== "previewWindow") return;
    const key = id ? `${action}:${id}` : action;
    const pending = this.#pendingPreviews.get(key);
    this.#pendingPreviews.set(key, { action, id, tabId: this.state.liveTabId, revision: this.state.liveRevision, patch: { ...pending?.patch, ...patch } });
    if (this.#previewTimer !== null) return;
    const flush = () => {
      this.#previewTimer = null;
      this.#lastPreview = Date.now();
      for (const payload of this.#pendingPreviews.values()) this.#emit(payload);
      this.#pendingPreviews.clear();
    };
    const wait = 50 - (Date.now() - this.#lastPreview);
    if (wait <= 0) flush();
    else this.#previewTimer = setTimeout(flush, wait);
  }

  emitPreview(id, patch) {
    if (!game.user?.isGM) return null;
    const portrait = this.#portrait(id);
    if (!portrait) return null;
    if (portrait.locked) {
      const { x, y, scale, ...allowed } = patch;
      patch = allowed;
    }
    const preview = boundedNumbers(patch, PORTRAIT_PREVIEW_LIMITS);
    if (!Object.keys(preview).length) return null;
    this.recordUndo(`portrait-preview:${Object.keys(preview).sort().join(",")}`);
    Object.assign(portrait, preview);
    this.#notify("preview", { id, patch: preview });
    this.#queuePreview("previewPortrait", preview, id);
    return portrait;
  }

  emitBackgroundPreview(patch) {
    if (!game.user?.isGM) return null;
    const preview = boundedNumbers(patch, BACKGROUND_LIMITS);
    if (!Object.keys(preview).length) return null;
    if (preview.panX !== undefined || preview.panY !== undefined) {
      preview.panVersion = 1;
      preview.panX ??= this.state.background.panVersion === 1 ? this.state.background.panX : 50;
      preview.panY ??= this.state.background.panVersion === 1 ? this.state.background.panY : 50;
    }
    this.recordUndo(`background-preview:${Object.keys(preview).sort().join(",")}`);
    Object.assign(this.state.background, preview);
    this.#notify("previewBackground", preview);
    this.#queuePreview("previewBackground", preview);
    return preview;
  }

  schedulePersist(delay = 300) {
    if (!game.user?.isGM) return;
    clearTimeout(this.#persistTimer);
    this.#persistTimer = setTimeout(() => this.persistState(), delay);
  }

  persistState({ global = false, audio = [] } = {}) {
    if (!game.user?.isGM) return null;
    clearTimeout(this.#persistTimer);
    this.#persistTimer = null;
    clearTimeout(this.#previewTimer);
    this.#previewTimer = null;
    this.#pendingPreviews.clear();
    this.#undoKey = null;
    this.#captureTab();
    if (this.state.draftMode && !global) {
      this.#notify("state", this.state);
      return Promise.resolve(this.state);
    }
    clearTimeout(this.#publishedMoveTimer);
    this.#publishedMoveTimer = null;
    const snapshot = this.state.draftMode
      ? { ...clone(this.#published), visible: this.state.visible, window: clone(this.state.window) }
      : this.getState();
    this.#published = clone(snapshot);
    this.#stateWrites = this.#stateWrites.then(() => this.#saveSetting(SETTING_STATE, snapshot));
    this.#notify("state", this.state);
    return this.#stateWrites.then((saved) => {
      if (saved && audio.length && this.#published.liveRevision === snapshot.liveRevision) this.#notify("presetAudio", audio);
      return this.state;
    });
  }

  async #saveSetting(key, snapshot) {
    try {
      await game.settings.set(MODULE_ID, key, snapshot, { stagecraftClient: this.#clientId });
      return true;
    } catch (error) {
      console.error(`Stagecraft | Could not save ${key}`, error);
      ui.notifications?.error(t("SaveFailed"));
      return false;
    }
  }

  emitShake(id) {
    if (!game.user?.isGM || !this.#portrait(id)) return;
    this.#notify("shake", { id });
    if (!this.state.draftMode) this.#emit({
      action: "shakePortrait", id, tabId: this.state.liveTabId, revision: this.state.liveRevision
    });
  }

  /* ---------- Actor-owner portrait control ---------- */

  #canUserMovePortrait(user, portrait) {
    return Boolean(user && typeof portrait?.actorId === "string" && !portrait.hidden && !portrait.locked
      && game.actors?.get(portrait.actorId)?.testUserPermission(user, "OWNER"));
  }

  canMovePlayerPortrait(portrait) {
    return !game.user?.isGM && this.state.visible && Boolean(game.users?.activeGM)
      && game.settings.get(MODULE_ID, SETTING_PLAYER_PORTRAITS) === true
      && this.#canUserMovePortrait(game.user, portrait);
  }

  requestPlayerPortraitMove(id, position, revision) {
    if (revision !== this.state.liveRevision || !this.canMovePlayerPortrait(this.#portrait(id))) return;
    this.#emit({ action: "moveOwnedPortrait", id, tabId: this.state.liveTabId, revision, position });
  }

  #receivePlayerPortraitMove({ id, position, tabId, revision }, senderId) {
    if (!game.user?.isGM || game.user.id !== game.users?.activeGM?.id
      || game.settings.get(MODULE_ID, SETTING_PLAYER_PORTRAITS) !== true) return;
    const sender = typeof senderId === "string" ? game.users.get(senderId) : null;
    if (!sender?.active || sender.isGM || typeof id !== "string") return;

    // In Draft the GM edits a different snapshot. Validate and update only the scene the players see.
    const scene = this.state.draftMode ? this.#published : this.state;
    if (!scene.visible || tabId !== scene.liveTabId || revision !== scene.liveRevision) return;
    const portrait = scene.portraits.find((p) => p.id === id);
    if (!this.#canUserMovePortrait(sender, portrait)) return;
    const patch = boundedNumbers(position, PORTRAIT_POSITION_LIMITS);
    if (patch.x === undefined || patch.y === undefined || (patch.x === portrait.x && patch.y === portrait.y)) return;

    if (!this.state.draftMode) {
      this.emitPreview(id, patch);
      this.schedulePersist();
      return;
    }
    Object.assign(portrait, patch);
    const tab = scene.tabs.find((entry) => entry.id === scene.liveTabId);
    tab.state = stageSnapshot(scene);
    this.#publishedMoveTimer ??= setTimeout(() => {
      this.#publishedMoveTimer = null;
      if (game.user?.isGM && game.user.id === game.users?.activeGM?.id) this.persistState({ global: true });
    }, 100);
  }

  handleSocketMessage(payload, senderId) {
    if (!payload || typeof payload !== "object") return;
    // The v14 server appends the authenticated user ID after the relayed payload.
    if (payload.action === "moveOwnedPortrait") return this.#receivePlayerPortraitMove(payload, senderId);
    if (game.user?.isGM || !this.state.visible) return;
    if (typeof senderId !== "string" || !game.users.get(senderId)?.isGM) return;
    const { action, id, patch, tabId, revision } = payload;
    const legacy = this.state.liveRevision === FIRST_TAB && tabId === undefined && revision === undefined;
    if (action !== "previewWindow" && !legacy && (tabId !== this.state.liveTabId || revision !== this.state.liveRevision)) return;
    if (action === "stageImpact") {
      const { kind, blackout } = payload;
      const usable = kind === "flash" || kind === "screen-shake"
        || (kind === "blackout" && typeof blackout === "boolean")
        || (kind === "reveal" && typeof id === "string" && this.#portrait(id)?.hidden === false);
      if (usable) {
        this.#notify("impact", { kind, id, blackout });
      }
    } else if (action === "previewPortrait" || action === "shakePortrait") {
      if (typeof id !== "string") return;
      const portrait = this.#portrait(id);
      if (!portrait || portrait.hidden) return;
      if (action === "shakePortrait") {
        this.#notify("shake", { id });
        return;
      }
      const preview = boundedNumbers(patch, PORTRAIT_PREVIEW_LIMITS);
      if (Object.keys(preview).length) this.#notify("preview", { id, patch: preview });
    } else if (action === "previewBackground") {
      const preview = boundedNumbers(patch, BACKGROUND_LIMITS);
      if (preview.panX !== undefined && preview.panY !== undefined && patch.panVersion === 1) preview.panVersion = 1;
      else {
        delete preview.panX;
        delete preview.panY;
      }
      if (Object.keys(preview).length) this.#notify("previewBackground", preview);
    } else if (action === "previewAtmosphere") {
      if (["lighting", "filter", "weather"].every((key) =>
        patch?.[key] && typeof patch[key] === "object" && !Array.isArray(patch[key]))) {
        this.#notify("previewAtmosphere", normalizeAtmosphere(patch));
      }
    } else if (action === "previewWindow") {
      const preview = boundedNumbers(patch, WINDOW_SIZE_LIMITS);
      if (preview.width !== undefined && preview.height !== undefined) this.#notify("previewWindow", preview);
    }
  }

  handleSettingStateChange(value, options, userId) {
    if (userId === game.user?.id && options?.stagecraftClient === this.#clientId) return;
    this.#published = normalizeState(value);
    if (this.state.draftMode && game.user.isGM) {
      const { visible, window, liveTabId, liveRevision } = this.#published;
      Object.assign(this.state, { visible, window: clone(window), liveTabId, liveRevision });
    } else this.state = clone(this.#published);
    this.#notify("state", this.state);
  }

  handleSettingAssetsChange(value, options, userId) {
    if (userId === game.user?.id && options?.stagecraftClient === this.#clientId) return;
    this.assets = normalizeAssets(value);
    this.#notify("assets", this.assets);
  }

  /* ---------- Window state ---------- */

  get windowState() { return this.state.window; }

  canLockClose() { return !game.user?.isGM && Boolean(this.state.window.lockPlayers); }

  updateWindow(patch, { debounce = false } = {}) {
    if (!game.user?.isGM) return null;
    const dimensions = boundedNumbers(patch, WINDOW_SIZE_LIMITS);
    Object.assign(this.state.window, dimensions);
    for (const key of ["lockPlayers", "fullscreen"]) {
      if (typeof patch[key] === "boolean") this.state.window[key] = patch[key];
    }
    clearTimeout(this.#windowPersistTimer);
    this.#windowPersistTimer = null;
    if (!debounce) return this.persistState({ global: true });
    const { width, height } = this.state.window;
    this.#queuePreview("previewWindow", { width, height });
    this.#windowPersistTimer = setTimeout(() => {
      this.#windowPersistTimer = null;
      this.persistState({ global: true });
    }, 300);
  }

  /* ---------- Scene ---------- */
  setVisible(visible) {
    if (!game.user?.isGM) return null;
    this.state.visible = Boolean(visible);
    return this.persistState({ global: true });
  }

  updateBackground(patch, { debounce = false } = {}) {
    if (!game.user?.isGM) return null;
    if (debounce) {
      this.emitBackgroundPreview(patch);
      this.schedulePersist();
      return;
    }
    if (!this.#undoKey) this.recordUndo();
    const background = { ...this.state.background, ...patch };
    if (typeof patch.src === "string") background.type = detectMediaType(patch.src);
    this.state.background = normalizeBackground(background);
    return this.persistState();
  }

  updateAtmosphere(patch, { preview = false } = {}) {
    if (!game.user?.isGM || !patch) return null;
    const { lighting, filter, weather } = this.state;
    const preset = patch.lighting?.preset;
    const lightPreset = typeof preset === "string" && Object.hasOwn(LIGHT_PRESETS, preset) ? LIGHT_PRESETS[preset] : {};
    const atmosphere = normalizeAtmosphere({
      lighting: { ...lighting, ...lightPreset, ...patch.lighting },
      filter: { ...filter, ...patch.filter },
      weather: mergeWeather(weather, patch.weather)
    });
    if (preview) this.recordUndo("atmosphere-preview");
    else if (!this.#undoKey) this.recordUndo();
    Object.assign(this.state, atmosphere);
    if (!preview) return this.persistState();
    this.#notify("previewAtmosphere", atmosphere);
    this.#queuePreview("previewAtmosphere", atmosphere);
    this.schedulePersist();
  }

  /* ---------- Portraits ---------- */
  addPortrait({ img, name, actorId = null, x = 50, y = 100, scale = 1, cropBottom = 0 }) {
    if (!game.user?.isGM || !img) return null;
    this.recordUndo();
    const p = normalizePortrait({ img, name: name ?? inferName(img), actorId, x, y, scale, cropBottom, zIndex: this.#maxZ() + 1 });
    this.state.portraits.push(p);
    this.persistState();
    return p;
  }

  duplicatePortrait(id) {
    const src = this.#portrait(id);
    if (!game.user?.isGM || !src) return null;
    this.recordUndo();
    const p = { ...clone(src), id: foundry.utils.randomID(), x: Math.min(95, src.x + 8), zIndex: Math.max(1, src.zIndex - 1) };
    this.state.portraits.push(p);
    this.persistState();
    return p;
  }

  updatePortrait(id, patch, { persist = true } = {}) {
    const p = this.#portrait(id);
    if (!game.user?.isGM || !p) return null;
    if (!this.#undoKey) this.recordUndo();
    if (p.locked) {
      const { x, y, scale, ...allowed } = patch;
      patch = allowed;
    }
    Object.assign(p, normalizePortrait({ ...p, ...patch, id }));
    if (persist) this.persistState(); else this.#notify("state", this.state);
    return p;
  }

  updatePortraitGroup(ids, change) {
    if (!game.user?.isGM) return;
    const targets = this.state.portraits.filter((p) => ids.includes(p.id));
    if (!targets.length) return;
    this.recordUndo();
    for (const p of targets) {
      const patch = change(p);
      if (p.locked) delete patch.scale;
      Object.assign(p, normalizePortrait({ ...p, ...patch, id: p.id }));
    }
    return this.persistState();
  }

  toggleFlip(id) { return this.updatePortrait(id, { flipX: !this.#portrait(id)?.flipX }); }
  toggleSilhouette(id) { return this.updatePortrait(id, { silhouette: !this.#portrait(id)?.silhouette }); }
  bringToFront(id) { return this.updatePortrait(id, { zIndex: this.#maxZ() + 1 }); }

  sendToBack(id) {
    const p = this.#portrait(id);
    if (!game.user?.isGM || !p) return null;
    this.recordUndo();
    const others = this.state.portraits.filter((o) => o.id !== id && o.layer === p.layer);
    const minZ = Math.min(Infinity, ...others.map((o) => o.zIndex));
    if (minZ <= 1) others.forEach((o) => o.zIndex++);
    p.zIndex = !isFinite(minZ) || minZ <= 1 ? 1 : minZ - 1;
    this.persistState();
    return p;
  }

  focusPortrait(id) {
    const p = this.#portrait(id);
    if (!game.user?.isGM || !p) return null;
    this.recordUndo();
    const undimmed = this.state.portraits.filter((o) => !o.dimmed);
    if (undimmed.length === 1 && undimmed[0].id === id && this.state.portraits.length > 1) {
      this.state.portraits.forEach((o) => { o.dimmed = false; });
    } else {
      const z = this.#maxZ() + 1;
      this.state.portraits.forEach((o) => { o.dimmed = o.id !== id; });
      p.zIndex = z;
    }
    this.persistState();
    return p;
  }

  removePortrait(id) { return this.removePortraits([id]); }

  removePortraits(ids) {
    if (!game.user?.isGM) return null;
    this.recordUndo();
    this.state.portraits = this.state.portraits.filter((p) => !ids.includes(p.id));
    return this.persistState();
  }

  clearPortraits() {
    if (!game.user?.isGM) return null;
    this.recordUndo();
    this.state.portraits = [];
    return this.persistState();
  }

  applyLayout(type) {
    if (!game.user?.isGM) return null;
    const list = this.state.portraits.filter((p) => p.layer === "cast" && !p.locked);
    const n = list.length;
    if (!n || !["1v1", "line", "leader"].includes(type)) return null;
    this.recordUndo();
    if (type === "1v1") {
      list.forEach((p, i) => {
        p.y = 100;
        if (i === 0) Object.assign(p, { x: 28, flipX: false });
        else if (i === 1) Object.assign(p, { x: 72, flipX: true });
        else { p.x = n > 3 ? 40 + (20 * (i - 2)) / (n - 3) : 50; p.zIndex = Math.max(1, 9 - i); }
      });
    } else if (type === "line") {
      list.forEach((p, i) => { p.x = n === 1 ? 50 : 15 + (70 * i) / (n - 1); p.y = 100; });
    } else if (type === "leader") {
      const un = list.filter((p) => !p.dimmed);
      const lead = un.length === 1 && n > 1 ? un[0] : list[0];
      Object.assign(lead, { x: 50, y: 100, scale: 1.1, zIndex: 20 });
      const rest = list.filter((p) => p !== lead);
      const half = Math.ceil(rest.length / 2);
      rest.forEach((p, i) => {
        const left = i < half;
        const group = left ? half : rest.length - half;
        const idx = left ? i : i - half;
        const t = group > 1 ? idx / (group - 1) : 0.5;
        Object.assign(p, { x: left ? 15 + 19 * t : 66 + 19 * t, y: 100, scale: 0.85, zIndex: 10 });
      });
    } else return null;
    return this.persistState();
  }

  /* ---------- Presets ---------- */
  handleSettingPresetsChange(value, options, userId) {
    if (!game.user?.isGM || (userId === game.user.id && options?.stagecraftClient === this.#clientId)) return;
    this.presets = normalizePresets(value);
    this.#notify("presets", this.presets);
  }

  savePreset({ name, folder, audioPads } = {}) {
    if (!game.user?.isGM || this.state.draftMode || typeof name !== "string" || !name.trim()) return null;
    this.presets.push({
      id: foundry.utils.randomID(), name: name.trim().slice(0, 80),
      folder: normalizeFolder(folder), pinned: false, audioPads: padIds(audioPads), snapshot: stageSnapshot(this.state)
    });
    return this.#persistPresets();
  }

  loadPreset(id) {
    if (!game.user?.isGM) return null;
    const preset = this.presets.find((entry) => entry.id === id);
    if (!preset) return null;
    this.recordUndo();
    Object.assign(this.state, clone(preset.snapshot));
    if (this.state.draftMode) {
      this.#draftRevision = foundry.utils.randomID();
      this.#draftAudio.set(this.state.activeTabId, preset.audioPads);
      return this.persistState();
    }
    this.state.liveRevision = foundry.utils.randomID();
    return this.persistState({ audio: preset.audioPads });
  }

  overwritePreset(id, { audioPads } = {}) {
    if (!game.user?.isGM || this.state.draftMode) return null;
    const preset = this.presets.find((entry) => entry.id === id);
    if (!preset) return null;
    preset.snapshot = stageSnapshot(this.state);
    if (audioPads !== undefined) preset.audioPads = padIds(audioPads);
    return this.#persistPresets();
  }

  deletePreset(id) {
    if (!game.user?.isGM || !this.presets.some((entry) => entry.id === id)) return null;
    this.presets = this.presets.filter((entry) => entry.id !== id);
    return this.#persistPresets();
  }

  #persistPresets() {
    const snapshot = clone(this.presets);
    this.#presetWrites = this.#presetWrites.then(() => this.#saveSetting(SETTING_PRESETS, snapshot));
    this.#notify("presets", this.presets);
    return this.#presetWrites;
  }

  togglePresetPin(id) {
    if (!game.user?.isGM) return;
    const preset = this.presets.find((entry) => entry.id === id);
    if (!preset) return;
    preset.pinned = !preset.pinned;
    return this.#persistPresets();
  }

  /* ---------- Assets ---------- */
  getAssets(category) {
    return clone(this.assets.filter((a) => !category || a.category === category));
  }

  getAssetFolders(category) {
    return [...new Set([DEFAULT_FOLDER, ...this.assetFolders, ...this.getAssets(category).map((asset) => asset.folder)])]
      .sort((a, b) => a.localeCompare(b));
  }

  handleSettingFoldersChange(value, options, userId) {
    if (userId === game.user?.id && options?.stagecraftClient === this.#clientId) return;
    this.assetFolders = normalizeFolders(value);
    this.#notify("assets", this.assets);
  }

  async createAssetFolder(value) {
    if (!game.user?.isGM || typeof value !== "string" || !value.trim()) return null;
    const folder = normalizeFolder(value);
    if (folder === DEFAULT_FOLDER || this.assetFolders.includes(folder)) return folder;
    this.assetFolders.push(folder);
    const snapshot = [...this.assetFolders];
    this.#assetWrites = this.#assetWrites.then(() => this.#saveSetting(SETTING_FOLDERS, snapshot));
    this.#notify("assets", this.assets);
    await this.#assetWrites;
    return folder;
  }

  async moveAsset(id, folder) {
    if (!game.user?.isGM) return null;
    const asset = this.assets.find((entry) => entry.id === id);
    if (!asset || !this.getAssetFolders(asset.category).includes(folder) || asset.folder === folder) return null;
    asset.folder = folder;
    return this.#persistAssets();
  }

  async addAsset({ name, img, category = "portrait", folder = DEFAULT_FOLDER, cropBottom = 0 }) {
    const [asset] = await this.addAssets([{ name, img, cropBottom }], { category, folder });
    return asset ?? null;
  }

  async addAssets(entries, { category, folder }) {
    if (!game.user?.isGM || !["portrait", "background"].includes(category)) return [];
    const paths = new Set(this.assets.filter((asset) => asset.category === category).map((asset) => asset.img));
    const added = [];
    for (const { img, name, cropBottom } of entries) {
      if (typeof img !== "string" || !img || paths.has(img)) continue;
      paths.add(img);
      added.push({ id: foundry.utils.randomID(), name: name || inferName(img), img, category, folder: normalizeFolder(folder), cropBottom: clamp(cropBottom, 0, 95) });
    }
    if (added.length) {
      this.assets.push(...added);
      await this.#persistAssets();
    }
    return added;
  }

  async setAssetCrop(id, value) {
    if (!game.user?.isGM) return;
    const asset = this.assets.find((entry) => entry.id === id && entry.category === "portrait");
    if (!asset) return;
    asset.cropBottom = clamp(value, 0, 95);
    return this.#persistAssets();
  }

  toggleAssetPin(id) {
    if (!game.user?.isGM) return;
    const asset = this.assets.find((entry) => entry.id === id);
    if (!asset) return;
    asset.pinned = !asset.pinned;
    return this.#persistAssets();
  }

  async removeAsset(id) {
    if (!game.user?.isGM) return null;
    this.assets = this.assets.filter((a) => a.id !== id);
    return this.#persistAssets();
  }

  #persistAssets() {
    const snapshot = clone(this.assets);
    this.#assetWrites = this.#assetWrites.then(() => this.#saveSetting(SETTING_ASSETS, snapshot));
    this.#notify("assets", this.assets);
    return this.#assetWrites;
  }
}
