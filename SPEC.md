# Stagecraft — Technical Specification (Foundry VTT v14)

**Module ID:** `stagecraft`  
**Target Platform:** Foundry VTT v14 (strictly v14+)  
**Stack:** Vanilla JavaScript (ES Modules `.mjs`), HTML/Handlebars (`.hbs`), Pure CSS (`.stagecraft-*` prefix). **Zero build steps, zero TypeScript, zero jQuery.**

---

## 1. Core Concept & Scope

**Stagecraft** is a dedicated Theater-of-the-Mind & Visual Novel stage module for Foundry VTT v14.
- Opens a synchronized, resizable `ApplicationV2` stage window (GM controls everything; Players view-only without blocking character sheets, dice rolls, or chat).
- Decouples stage portraits from Foundry `Actor` documents: any image from the server (`FilePicker`), local drag-and-drop, or clipboard can be displayed.
- Separates **Assets** (reusable image definitions) from **Instances** (portraits on stage), enabling instant duplication of minions/NPCs.
- Includes layered Theater-of-the-Mind atmosphere (backgrounds, blend-mode lighting, CSS filters, 2D canvas weather particles, Stage Presets) and an integrated client-side background remover (**Cutout Studio**).

---

## 2. Hard Constraints (Foundry VTT v14 Rules)

The implementing agent MUST obey these constraints:
1. **UI Framework:** Use `foundry.applications.api.HandlebarsApplicationMixin(foundry.applications.api.ApplicationV2)` with static `DEFAULT_OPTIONS`, `PARTS`, and `actions` (`data-action` attributes). Never use legacy `Application`.
2. **APIs:** Use `foundry.applications.apps.FilePicker.implementation` and `foundry.utils.*`.
3. **DOM Only:** Never render portraits or weather on Foundry's PIXI canvas. Use pure HTML/CSS + an isolated 2D `<canvas>` inside the Stagecraft window.
4. **No jQuery:** Use standard DOM APIs (`querySelector`, `addEventListener`, `classList`).
5. **Responsive Coordinates:** Store all portrait positions in percentages (`x: 0..100`, `y: 0..120`) and scales relative to viewport/window height (`vh` or container `%`). Never store absolute pixels.
6. **Hybrid Sync (Performance):**
   - During drag or `Alt + Scroll` resize: broadcast throttled (~50ms) preview updates via `game.socket.emit("module.stagecraft", ...)`.
   - On `pointerup` or debounced wheel end (~300ms): persist the final state to a hidden `world` setting (`stagecraft.stageState`) so reconnecting players restore the exact scene.
7. **File Modularity:** Keep each `.mjs` file focused and compact (~150–250 lines).

---

## 3. Directory Structure

```text
stagecraft/
├── module.json
├── styles/
│   └── stagecraft.css
├── templates/
│   ├── stage-window.hbs
│   └── cutout-studio.hbs
└── scripts/
    ├── main.mjs             # Init/ready hooks, settings, socket listener, scene control button
    ├── stage-manager.mjs    # State store, CRUD, duplication, auto-layouts, hybrid sync, presets
    ├── stage-window.mjs     # ApplicationV2 stage window, GM Director bar, drag/wheel/context menu
    ├── weather-fx.mjs       # Phase 2: Lightweight 2D canvas particle system (rain, snow, fog, embers)
    └── cutout-studio.mjs    # Phase 3: ApplicationV2 mask editor, flood fill, auto-trim, lazy AI worker
```

### `module.json` Manifest Requirements
```json
{
  "id": "stagecraft",
  "title": "Stagecraft",
  "version": "0.1.0",
  "compatibility": {
    "minimum": "14",
    "verified": "14"
  },
  "esmodules": ["scripts/main.mjs"],
  "styles": ["styles/stagecraft.css"],
  "socket": true
}
```

---

## 4. Data Models (Single Source of Truth)

### 4.1. World Settings
- `stagecraft.stageState` (`Object`, `scope: "world"`, `config: false`): Current active stage state.
- `stagecraft.assetLibrary` (`Array<Asset>`, `scope: "world"`, `config: false`): Saved reusable character/background assets.
- `stagecraft.stagePresets` (`Array<StagePreset>`, `scope: "world"`, `config: false`): Saved full scenes (Phase 2).

### 4.2. Stage State Schema (`stageState`)
```json
{
  "visible": false,
  "background": {
    "src": "",
    "type": "image",
    "blur": 0,
    "brightness": 1.0,
    "zoom": 1.0
  },
  "lighting": {
    "preset": "none",
    "color": "#000000",
    "opacity": 0,
    "blendMode": "multiply",
    "tintPortraits": false
  },
  "weather": {
    "type": "none",
    "intensity": 0.5,
    "wind": 0
  },
  "filter": "none",
  "portraits": [
    {
      "id": "rand16charId",
      "name": "Minion 1",
      "img": "worlds/my-world/stagecraft-cutouts/bandit.webp",
      "actorId": null,
      "x": 50,
      "y": 100,
      "scale": 1.0,
      "flipX": false,
      "zIndex": 10,
      "dimmed": false,
      "silhouette": false
    }
  ]
}
```

### 4.3. Socket Protocol (`module.stagecraft`)
Only `game.user.isGM` may emit state-mutating events. Non-GM clients only listen and update their local DOM.
```js
// Event payloads
{ action: "syncState", state: stageState }             // Full state update / open-close sync
{ action: "previewPortrait", id, patch: { x, y, scale } } // Throttled (~50ms) live drag/resize
{ action: "shakePortrait", id }                        // Trigger CSS shake animation
```

---

## 5. Stage Layer Stack (DOM Architecture)

Inside `.stagecraft-viewport` (position: `relative`, overflow: `hidden`, 100% width/height of window content):

| Layer | Selector | `z-index` | Purpose |
| :--- | :--- | :--- | :--- |
| **1. Background** | `.stagecraft-bg` | `1` | `<img>` or looping `<video>` (`.webm`) with CSS crossfade, `filter: blur() brightness()`, and `transform: scale()`. |
| **2. Lighting** | `.stagecraft-lighting` | `2` | Color overlay using `mix-blend-mode` (`multiply`, `overlay`, `screen`, `soft-light`). `pointer-events: none`. |
| **3. Cast (VN)** | `.stagecraft-cast` | `3` | Container for `.stagecraft-portrait` elements anchored at bottom (`transform-origin: bottom center`). |
| **4. Weather FX** | `canvas.stagecraft-weather` | `4` | 2D `<canvas>` particle layer. `pointer-events: none`. |
| **5. UI / Director** | `.stagecraft-director` | `10` | Collapsible GM-only toolbar/drawer. Not rendered for Players. |

*CSS Filter presets* (`noir`, `flashback`, `tension`, `dream`, `crt`) are applied via modifier classes on `.stagecraft-viewport`.

---

## 6. Interaction & UX Specifications

### 6.1. Portrait Manipulation (GM Only)
- **Free Drag:** `pointerdown` (left click) + `setPointerCapture` -> updates `x` and `y` in `%` of `.stagecraft-viewport` dimensions -> emits throttled `previewPortrait` -> `pointerup` calls `persistState()`.
- **Resize (`Alt + Wheel`):** Listen to `wheel` with `{ passive: false }`. If `ev.altKey`, call `ev.preventDefault()` and `ev.stopPropagation()` (prevents Foundry canvas zoom). Adjust `scale` by `±0.05` clamped to `[0.2, 3.0]`. Emit throttled preview and debounced persist.
- **Quick Context Menu (`contextmenu`):** Right-clicking a portrait opens a compact floating menu with:
  - **Duplicate** (clones object with new `id`, `x: Math.min(95, x + 8)`, `zIndex: zIndex - 1`)
  - **Flip Horizontal** (`flipX: !flipX`)
  - **Focus / Dim Others** (sets target `dimmed: false`, all others `dimmed: true`, bumps `zIndex`)
  - **Toggle Silhouette** (`brightness(0)`)
  - **Shake** (triggers CSS keyframe shake via socket)
  - **Bring to Front / Send to Back**
  - **Remove**

### 6.2. Auto-Layouts (`StageManager.applyLayout(type)`)
- `1v1`: 2 portraits at `x: 28` (`flipX: false`) and `x: 72` (`flipX: true`), `y: 100`.
- `line`: Distributes `N` portraits evenly between `x: 15` and `x: 85`, `y: 100`.
- `leader`: First/focused portrait at `x: 50, y: 100, scale: 1.1, zIndex: 20`; remaining portraits flanked left/right at `scale: 0.85, zIndex: 10`.

---

## 7. Phased Implementation Plan

Implement strictly one phase at a time. Do not scaffold Phase 2/3 code during Phase 1.

### Phase 1 — MVP (Core Stage & Cast)
- **Deliverables:** `module.json`, `scripts/main.mjs`, `scripts/stage-manager.mjs`, `scripts/stage-window.mjs`, `templates/stage-window.hbs`, `styles/stagecraft.css`.
- **Features:**
  - GM button in Scene Controls to open Stagecraft and toggle "Show/Hide for Players".
  - Background layer (FilePicker image/webm, crossfade, blur/brightness sliders).
  - Cast layer: add portrait via FilePicker or drag-and-drop (no Actor required), duplicate, free drag (`%`), `Alt + Scroll` resize, right-click quick menu, auto-layouts (`1v1`, `line`, `leader`).
  - Collapsible GM Director bar with **Cast** and **Scene** tabs.
  - Hybrid socket + world setting synchronization.

### Phase 2 — Atmosphere, Weather & Stage Presets
- **Deliverables:** `scripts/weather-fx.mjs`, updates to `stage-manager.mjs`, `stage-window.mjs`, `stage-window.hbs`, `stagecraft.css`.
- **Features:**
  - Lighting presets: `day`, `sunset`, `night`, `candlelight`, `emergency` + optional portrait tint.
  - CSS Filter presets: `noir`, `flashback`, `tension`, `dream`, `crt`.
  - `WeatherFX` class: 2D canvas loop (`requestAnimationFrame`) supporting `rain`, `snow`, `fog`, `embers` with intensity slider. **Mandatory:** cancel animation frame on window `close()` and when `type === "none"`.
  - **Stage Presets:** Save, load, and delete complete `stageState` snapshots in `stagecraft.stagePresets`.
  - Add **Atmosphere** and **Presets** tabs to GM Director bar.

### Phase 3 — Cutout Studio (Integrated Background Remover)
- **Deliverables:** `scripts/cutout-studio.mjs`, `templates/cutout-studio.hbs`, CSS additions.
- **Features:**
  - `ApplicationV2` modal opened from the Director's **Cast** tab.
  - Input: FilePicker, local file drag-and-drop, or clipboard paste (`Ctrl+V`) to bypass external CORS canvas tainting. Auto-downscale images taller than `1500px`.
  - Non-destructive 2-layer HTML5 `<canvas>` mask editor (original image + alpha mask):
    - **Magic Wand (Flood Fill)** with color tolerance slider.
    - **Erase / Restore Brush** with adjustable radius.
    - Checkerboard preview with dark-background toggle.
    - **Auto-Trim** button to crop empty transparent borders.
  - **Optional AI Removal:** Lazy-load `@imgly/background-removal` inside a Web Worker on first click (never bundle model weights in the module) and write the resulting alpha channel into the editable mask.
  - **Export:** Convert to `.webp` (default, quality `0.92`) or `.png`, upload to `worlds/${game.world.id}/stagecraft-cutouts` via `FilePicker.implementation.upload`, and offer "Send directly to Stage".

---

## 8. Verification Checklist (Per Phase)

- [ ] No console errors on Foundry v14 load for both GM and Player clients.
- [ ] `Alt + Scroll` over a portrait resizes it without zooming Foundry's map canvas.
- [ ] Duplicating a portrait creates an independent instance (moving/flipping one does not affect the original).
- [ ] Reloading (`F5`) on a Player client restores the exact stage visibility, background, and portrait positions.
- [ ] Closing the Stagecraft window cleanly stops `requestAnimationFrame` (Phase 2).
- [ ] Exported `.webp` cutouts save cleanly to the world folder and load on Player clients (Phase 3).