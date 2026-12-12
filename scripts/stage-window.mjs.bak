/**
 * Stage Window Application for Stagecraft Module
 * Foundry VTT v14 Implementation
 */

import { StageManager } from "./stage-manager.mjs";

export class StageWindow extends foundry.applications.api.HandlebarsApplicationMixin(foundry.applications.api.ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "stagecraft-window",
    title: "Stagecraft",
    width: 1000,
    height: 600,
    resizable: true,
    minimizable: false,
    maximizable: false,
    dragDrop: [{ dragSelector: ".stagecraft-viewport" }],
    actions: {
      // Director tab switching
      "click .tab-button": "onTabChange",
      
      // Portrait controls
      "click #addPortraitBtn": "onAddPortraitClick",
      "click #layout1v1Btn": "onLayout1v1Click",
      "click #layoutLineBtn": "onLayoutLineClick",
      "click #layoutLeaderBtn": "onLayoutLeaderClick",
      
      // Background controls
      "click #bgFilePickerBtn": "onBgFilePickerClick",
      "input #bgBlur": "onBgBlurChange",
      "input #bgBrightness": "onBgBrightnessChange",
      "input #bgZoom": "onBgZoomChange",
      
      // Filter controls
      "click .filter-btn": "onFilterClick",
    }
  };

  constructor() {
    super();
    this.stageManager = new StageManager();
    this.isGM = game.user.isGM;
    this.activeTab = "cast";
    this.contextMenu = null;
    this.draggedPortrait = null;
    this.resizeStartScale = 1.0;
    this.resizeStartX = 0;
    this.resizeStartY = 0;
    
    // Throttle preview updates
    this.throttledPreview = this.throttle(this.previewUpdate.bind(this), 50);
    this.debouncePersist = this.debounce(this.persistState.bind(this), 300);
  }

  /**
   * Render the application
   */
  async render(force = false, options = {}) {
    await super.render(force, options);
    
    // Initialize stage state if needed
    if (!this.stageManager.getStageState()) {
      this.stageManager.loadStageState();
    }
    
    // Update UI with current state
    this.updateUI();
    
    return this;
  }

  /**
   * Get template data for rendering
   */
  getData() {
    const state = this.stageManager.getStageState();
    return {
      isGM: this.isGM,
      stageState: state,
      portraits: state.portraits || [],
      background: state.background || {},
    };
  }