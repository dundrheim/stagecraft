export class SceneEffects {
  #transition = [];
  #effects = new Map();
  #reveals = new Map();

  constructor(frame, viewport) {
    this.frame = frame;
    this.viewport = viewport;
  }

  transition(kind) {
    this.#clearTransition();
    if (kind === "cut" || this.frame.ownerDocument.defaultView.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const scene = this.viewport.querySelector(".stagecraft-scene");
    if (!scene?.cloneNode || !scene.animate) return;
    const overlay = scene.cloneNode(true);
    overlay.classList.add("stagecraft-transition-view");
    overlay.setAttribute("aria-hidden", "true");
    overlay.inert = true;

    const oldSurfaces = scene.querySelectorAll("canvas, video");
    [...overlay.querySelectorAll("canvas, video")].forEach((element, i) => {
      const old = oldSurfaces[i];
      if (element.tagName === "CANVAS") {
        if (old?.width && old.height) element.getContext("2d")?.drawImage(old, 0, 0);
      } else {
        const still = scene.ownerDocument.createElement("canvas");
        still.className = element.className;
        if (old?.readyState >= 2 && old.videoWidth && old.videoHeight) {
          still.width = old.videoWidth;
          still.height = old.videoHeight;
          try { still.getContext("2d")?.drawImage(old, 0, 0); }
          catch { /* a video can lose its decoded frame during a scene change */ }
        }
        element.replaceWith(still);
      }
    });
    this.viewport.append(overlay);
    let frames = [{ opacity: 1 }, { opacity: 0 }];
    let ms = 450;
    if (kind === "fade-black") {
      frames = [{ opacity: 1 }, { opacity: 1, filter: "brightness(0)", offset: 0.48 },
        { opacity: 1, filter: "brightness(0)", offset: 0.52 }, { opacity: 0, filter: "brightness(0)" }];
      ms = 720;
    } else if (kind === "blur-out") {
      frames = [{ opacity: 1 }, { opacity: 0, filter: "blur(18px)" }];
      ms = 620;
    }
    const animation = overlay.animate(frames, { duration: ms, easing: "ease-in-out" });
    this.#transition.push({ animation, overlay });
    animation.finished.then(() => this.#removeOverlay(overlay), () => this.#removeOverlay(overlay));
  }

  #removeOverlay(overlay) {
    overlay.remove();
    this.#transition = this.#transition.filter((entry) => entry.overlay !== overlay);
  }

  #clearTransition() {
    for (const { animation, overlay } of this.#transition) {
      animation.cancel();
      overlay.remove();
    }
    this.#transition = [];
  }

  apply({ kind, blackout }, portrait) {
    if (kind === "blackout") {
      this.viewport.classList.toggle("stagecraft-blackout-on", blackout);
      return;
    }
    if (kind === "reveal") {
      if (!portrait) return;
      clearTimeout(this.#reveals.get(portrait));
      portrait.classList.add("is-revealing");
      this.#reveals.set(portrait, setTimeout(() => {
        portrait.classList.remove("is-revealing");
        this.#reveals.delete(portrait);
      }, 1600));
      return;
    }
    const reduced = this.frame.ownerDocument.defaultView.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;
    let target;
    let frames;
    let duration;
    if (kind === "flash") {
      target = this.viewport.querySelector(".stagecraft-flash");
      frames = [{ opacity: 0 }, { opacity: 0.56, offset: 0.18 }, { opacity: 0 }];
      duration = 330;
    } else if (kind === "screen-shake") {
      target = this.frame;
      frames = [0, -7, 7, -5, 4, -2, 0].map((x) => ({ translate: `${x}px 0px` }));
      duration = 400;
    }
    if (!target?.animate) return;
    this.#effects.get(kind)?.cancel();
    const animation = target.animate(frames, { duration, easing: "linear" });
    this.#effects.set(kind, animation);
    const finish = () => { if (this.#effects.get(kind) === animation) this.#effects.delete(kind); };
    animation.finished.then(finish, finish);
  }

  destroy() {
    this.#clearTransition();
    for (const animation of this.#effects.values()) animation.cancel();
    this.#effects.clear();
    for (const [portrait, timeout] of this.#reveals) {
      clearTimeout(timeout);
      portrait.classList.remove("is-revealing");
    }
    this.#reveals.clear();
  }
}
