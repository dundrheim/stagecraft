import { MODULE_ID, SOCKET_NAME, SETTING_STATE, SETTING_PLAYER_PORTRAITS, SETTING_ASSETS, SETTING_FOLDERS, SETTING_PRESETS, DEFAULT_STAGE_STATE, StageManager } from "./stage-manager.mjs";
import { StageWindow } from "./stage-window.mjs";
import { SETTING_SOUNDBOARD, SETTING_SOUND_MASTER, SETTING_SOUND_VIEW, Soundboard } from "./soundboard.mjs";
import { SETTING_WEBP } from "./media-uploads.mjs";
import { SceneSync } from "./scene-sync.mjs";

let manager = null;
let stageWindow = null;
let soundboard = null;

function tokenTools(controls) {
  return (controls?.tokens ?? controls?.token)?.tools;
}

function syncSceneControls(visible) {
  const controls = ui.controls;
  if (!controls) return;
  const toggle = tokenTools(controls.controls)?.stagecraftVisible;
  if (!toggle) controls.render({ force: true, reset: true });
  else if (toggle.active !== visible) {
    toggle.active = visible;
    controls.render({ force: true });
  }
}

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, SETTING_STATE, {
    scope: "world", config: false, type: Object, default: DEFAULT_STAGE_STATE,
    onChange: (value, options, userId) => manager?.handleSettingStateChange(value, options, userId)
  });
  game.settings.register(MODULE_ID, SETTING_PLAYER_PORTRAITS, {
    scope: "world", config: true, type: Boolean, default: false,
    name: "STAGECRAFT.PlayerPortraitControl",
    hint: "STAGECRAFT.PlayerPortraitControlHint",
    onChange: () => stageWindow?.syncPlayerPortraitControls()
  });
  game.settings.register(MODULE_ID, SETTING_ASSETS, {
    scope: "world", config: false, type: Array, default: [],
    onChange: (value, options, userId) => manager?.handleSettingAssetsChange(value, options, userId)
  });
  game.settings.register(MODULE_ID, SETTING_FOLDERS, {
    scope: "world", config: false, type: Array, default: [],
    onChange: (value, options, userId) => manager?.handleSettingFoldersChange(value, options, userId)
  });
  game.settings.register(MODULE_ID, SETTING_PRESETS, {
    scope: "world", config: false, type: Array, default: [],
    onChange: (value, options, userId) => manager?.handleSettingPresetsChange(value, options, userId)
  });
  game.settings.register(MODULE_ID, SETTING_SOUND_MASTER, {
    scope: "client", config: false, type: Number, default: 1,
    onChange: (value) => { soundboard?.setMaster(value); stageWindow?.syncSoundMaster(); }
  });
  game.settings.register(MODULE_ID, SETTING_SOUND_VIEW, {
    scope: "client", config: false, type: String, default: "icons"
  });
  game.settings.register(MODULE_ID, SETTING_WEBP, {
    scope: "world", config: true, type: Boolean, default: true,
    name: "STAGECRAFT.WebPSetting",
    hint: "STAGECRAFT.WebPHint"
  });
  game.settings.register(MODULE_ID, SETTING_SOUNDBOARD, {
    scope: "world", config: false, type: Array, default: [],
    onChange: (value, options, userId) => soundboard?.load(value, options, userId)
  });
});

Hooks.on("getSceneControlButtons", (controls) => {
  const tools = tokenTools(controls);
  if (!game.user?.isGM || !tools) return;
  tools.stagecraftOpen = {
    name: "stagecraftOpen", title: "STAGECRAFT.OpenStageTool", icon: "fa-solid fa-masks-theater",
    button: true, visible: true, order: Object.keys(tools).length,
    onChange: () => stageWindow?.render({ force: true })
  };
  tools.stagecraftVisible = {
    name: "stagecraftVisible", title: "STAGECRAFT.ShowHideTool", icon: "fa-solid fa-eye",
    toggle: true, active: Boolean(manager?.state.visible), visible: true, order: Object.keys(tools).length,
    onChange: (_event, toggled) => {
      if (typeof toggled === "boolean" && manager?.state.visible !== toggled) manager?.setVisible(toggled);
    }
  };
});

Hooks.once("ready", () => {
  manager = new StageManager();
  manager.loadFromSettings();
  stageWindow = new StageWindow(manager);
  game.modules.get(MODULE_ID).api = { manager, window: stageWindow };
  soundboard = new Soundboard((kind) => {
    if (kind !== "playback") stageWindow.syncSoundboard();
    stageWindow.syncNowPlaying();
    if (kind !== "playback") stageWindow.syncQuickAccess();
  });
  soundboard.setMaster(game.settings.get(MODULE_ID, SETTING_SOUND_MASTER));
  const sceneSync = new SceneSync(() => stageWindow.syncLoadingStatus());
  stageWindow.sceneSync = sceneSync;
  stageWindow.soundboard = soundboard;
  soundboard.load();
  game.socket.on(SOCKET_NAME, (payload, senderId) => {
    manager.handleSocketMessage(payload, senderId);
    soundboard.handleSocket(payload, senderId);
    sceneSync.handleSocket(payload, senderId);
  });

  sceneSync.watch(manager.publishedState);
  sceneSync.ask();
  Hooks.on("userConnected", (user) => {
    sceneSync.connectionChanged(user);
    stageWindow.syncPlayerPortraitControls();
  });
  Hooks.on("updateActor", () => stageWindow.syncPlayerPortraitControls());
  Hooks.on("deleteActor", () => stageWindow.syncPlayerPortraitControls());

  let lastVisible = manager.state.visible;
  manager.subscribe((type, payload) => {
    if (type === "state") {
      sceneSync.watch(manager.publishedState);
      const visible = payload.visible;
      if (!game.user.isGM) {
        if (visible !== lastVisible) {
          if (visible) stageWindow.render({ force: true });
          else stageWindow.close({ force: true, animate: false });
        } else if (visible && stageWindow.rendered) stageWindow.syncAll();
        else if (visible && payload.window.lockPlayers) stageWindow.render({ force: true });
      } else {
        if (stageWindow.rendered) stageWindow.syncAll();
        if (visible !== lastVisible) syncSceneControls(visible);
      }
      lastVisible = visible;
    } else if (type === "presetAudio") {
      for (const id of payload) void soundboard.playPad(id);
    } else if (!stageWindow.rendered) return;
    else if (type === "preview") stageWindow.applyPreview(payload.id, payload.patch);
    else if (type === "previewBackground") stageWindow.applyBackgroundPreview(payload);
    else if (type === "previewAtmosphere") stageWindow.applyAtmosphere(payload);
    else if (type === "previewWindow") stageWindow.applyWindowPreview(payload);
    else if (type === "shake") stageWindow.triggerShake(payload.id);
    else if (type === "impact") stageWindow.applyImpact(payload);
    else if (type === "assets") { stageWindow.syncLibraries(); stageWindow.syncQuickAccess(); }
    else if (type === "presets") { stageWindow.syncPresets(); stageWindow.syncQuickAccess(); }
  });

  if (!game.user.isGM && manager.state.visible) stageWindow.render({ force: true });
  if (game.user.isGM) syncSceneControls(manager.state.visible);
});
