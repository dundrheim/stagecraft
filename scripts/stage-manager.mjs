/**
 * Stage Manager for Stagecraft Module
 * Foundry VTT v14 Implementation
 */

export class StageManager {
  constructor() {
    this.stageState = null;
    this.defaultState = {
      background: {
        src: "",
        blur: 0,
        brightness: 1.0,
        zoom: 1.0
      },
      filter: "none",
      portraits: []
    };
  }

  /**
   * Load stage state from world settings
   */
  loadStageState() {
    const worldSettings = game.settings.get("stagecraft", "stageState");
    this.stageState = worldSettings || this.defaultState;
    
    // Ensure portraits array exists
    if (!this.stageState.portraits) {
      this.stageState.portraits = [];
    }
    
    return this.stageState;
  }

  /**
   * Save stage state to world settings
   */
  saveStageState() {
    game.settings.set("stagecraft", "stageState", this.stageState);
  }

  /**
   * Get current stage state
   */
  getStageState() {
    return this.stageState;
  }

  /**
   * Update stage state with new data
   */
  updateStageState(newState) {
    if (newState) {
      this.stageState = { ...this.stageState, ...newState };
    }
  }

  /**
   * Add a new portrait to the stage
   */
  addPortrait(portraitData) {
    const id = foundry.utils.randomID(16);
    
    const newPortrait = {
      id,
      img: portraitData.img,
      name: portraitData.name || `Portrait ${this.stageState.portraits.length + 1}`,
      x: 50, // Centered by default
      y: 100, // Bottom of stage
      scale: 1.0,
      flipX: false,
      zIndex: this.stageState.portraits.length,
      dimmed: false,
      silhouette: false
    };
    
    this.stageState.portraits.push(newPortrait);
    this.saveStageState();
    
    return id;
  }

  /**
   * Remove a portrait from the stage
   */
  removePortrait(id) {
    this.stageState.portraits = this.stageState.portraits.filter(p => p.id !== id);
    this.saveStageState();
  }

  /**
   * Duplicate a portrait
   */
  duplicatePortrait(id) {
    const portrait = this.stageState.portraits.find(p => p.id === id);
    if (!portrait) return;
    
    const newPortrait = foundry.utils.deepClone(portrait);
    newPortrait.id = foundry.utils.randomID(16);
    newPortrait.x += 5; // Slight offset
    newPortrait.y += 5;
    
    this.stageState.portraits.push(newPortrait);
    this.saveStageState();
  }

  /**
   * Apply a layout to portraits
   */
  applyLayout(layout) {
    const portraits = this.stageState.portraits;
    if (!portraits || portraits.length === 0) return;
    
    switch (layout) {
      case "1v1":
        // Center two portraits
        if (portraits.length >= 2) {
          portraits[0].x = 30;
          portraits[0].y = 80;
          portraits[1].x = 70;
          portraits[1].y = 80;
        }
        break;
        
      case "line":
        // Arrange in a line
        const spacing = 100 / (portraits.length + 1);
        portraits.forEach((portrait, index) => {
          portrait.x = spacing * (index + 1);
          portrait.y = 80;
        });
        break;
        
      case "leader":
        // Leader in center, others around
        if (portraits.length > 0) {
          portraits[0].x = 50;
          portraits[0].y = 80;
          
          for (let i = 1; i < portraits.length; i++) {
            const angle = (i / (portraits.length - 1)) * Math.PI * 2;
            portraits[i].x = 50 + Math.cos(angle) * 30;
            portraits[i].y = 80 + Math.sin(angle) * 30;
          }
        }
        break;
    }
    
    this.saveStageState();
  }

  /**
   * Shake a portrait
   */
  shakePortrait(id) {
    // Send to all clients via socket
    if (game.user.isGM) {
      game.socket.emit("module.stagecraft", {
        action: "shakePortrait",
        id
      });
    }
}
  /**
   * Preview a portrait (placeholder)
   */
  previewPortrait(id, patch) {
    // This is a placeholder method
    // In a full implementation, this would update the preview state
    console.log('Preview portrait:', id, patch);
  }
}
