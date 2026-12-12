/**
 * Stagecraft Module Main Entry Point
 * Foundry VTT v14 Implementation
 */

// Import required utilities from Foundry
import { StageManager } from "./stage-manager.mjs";

// Module ID
const MODULE_ID = "stagecraft";

// Global reference to the stage manager
let stageManager = null;

/**
 * Initialize the module
 */
Hooks.once("init", () => {
  // Register world settings
  game.settings.register(MODULE_ID, "stageState", {
    name: "Stage State",
    scope: "world",
    config: false,
    type: Object,
    default: {
      visible: false,
      background: {
        src: "",
        type: "image",
        blur: 0,
        brightness: 1.0,
        zoom: 1.0
      },
      lighting: {
        preset: "none",
        color: "#000000",
        opacity: 0,
        blendMode: "multiply",
        tintPortraits: false
      },
      weather: {
        type: "none",
        intensity: 0.5,
        wind: 0
      },
      filter: "none",
      portraits: []
    }
  });

  game.settings.register(MODULE_ID, "assetLibrary", {
    name: "Asset Library",
    scope: "world",
    config: false,
    type: Array,
    default: []
  });

  game.settings.register(MODULE_ID, "stagePresets", {
    name: "Stage Presets",
    scope: "world",
    config: false,
    type: Array,
    default: []
  });

  // Register the scene control button
  // SceneControls.registerControl("stagecraft", {
  //   name: "stagecraft",
  //   title: "Stagecraft",
  //   icon: "fas fa-theater-masks",
  //   layer: null,
  //   tool: "stagecraft",
  //   onClick: () => {
  //     if (!stageManager) {
  //       stageManager = new StageManager();
  //     }
  //     stageManager.toggleStage();
  //   },
  //   activeTool: "stagecraft",
  //   button: true
  // });
});

/**
 * Ready hook - setup socket listeners and other ready-time logic
 */
Hooks.once("ready", () => {
  // Initialize the stage manager if not already done
  if (!stageManager) {
    stageManager = new StageManager();
  }

  // Setup socket listeners for GM-only state updates
  if (game.user.isGM) {
    game.socket.on("module.stagecraft", (data) => {
      if (!data || !data.action) return;
      
      switch (data.action) {
        case "syncState":
          stageManager.updateStageState(data.state);
          break;
        case "previewPortrait":
          stageManager.previewPortrait(data.id, data.patch);
          break;
        case "shakePortrait":
          stageManager.shakePortrait(data.id);
          break;
      }
    });
  }
});