const MAX_PARTICLES = { rain: 145, snow: 100, fog: 12, embers: 70 };
const wrap = (value) => (((value + 0.08) % 1.16) + 1.16) % 1.16 - 0.08;

export class WeatherFX {
  #canvas;
  #context;
  #host;
  #observer = null;
  #frame = null;
  #lastTime = null;
  #width = 0;
  #height = 0;
  #layers = [];

  constructor(canvas) {
    this.#canvas = canvas;
    this.#context = canvas.getContext("2d");
    this.#host = canvas.ownerDocument.defaultView;
  }

  set(config) {
    if (!this.#context) return;
    const previous = new Map(this.#layers.map((layer) => [layer.type, layer.particles]));
    const layers = Array.isArray(config.layers) ? config.layers : [config];
    this.#layers = layers.filter(({ type, intensity }) => Object.hasOwn(MAX_PARTICLES, type) && intensity > 0)
      .map((layer) => ({ ...layer, particles: previous.get(layer.type) ?? [] }));
    if (!this.#layers.length) {
      this.destroy();
      return;
    }
    if (this.#observer) return;
    this.#observer = new this.#host.ResizeObserver(this.#resize);
    this.#observer.observe(this.#canvas);
    this.#canvas.ownerDocument.addEventListener("visibilitychange", this.#refresh);
    this.#resize();
  }

  destroy() {
    this.#observer?.disconnect();
    this.#observer = null;
    this.#canvas.ownerDocument.removeEventListener("visibilitychange", this.#refresh);
    this.#stop();
    if (!this.#canvas.hidden) {
      this.#context?.clearRect(0, 0, this.#width, this.#height);
      this.#canvas.hidden = true;
      this.#canvas.width = 0;
      this.#canvas.height = 0;
    }
    this.#width = this.#height = 0;
    this.#layers = [];
  }

  #stop() {
    if (this.#frame !== null) this.#host.cancelAnimationFrame(this.#frame);
    this.#frame = null;
    this.#lastTime = null;
  }

  #refresh = () => {
    if (!this.#observer || !this.#width || !this.#height || this.#canvas.ownerDocument.hidden) {
      this.#stop();
    } else if (this.#frame === null) {
      this.#frame = this.#host.requestAnimationFrame(this.#draw);
    }
  };

  #resize = () => {
    if (!this.#observer) return;
    this.#canvas.hidden = false;
    const { width, height } = this.#canvas.getBoundingClientRect();
    this.#width = width;
    this.#height = height;
    if (width && height) {
      const ratio = Math.min(this.#host.devicePixelRatio || 1, 2, Math.sqrt(2_500_000 / (width * height)));
      this.#canvas.width = Math.max(1, Math.round(width * ratio));
      this.#canvas.height = Math.max(1, Math.round(height * ratio));
      this.#context.setTransform(this.#canvas.width / width, 0, 0, this.#canvas.height / height, 0, 0);
    }
    this.#refresh();
  };

  #draw = (now) => {
    this.#frame = null;
    if (!this.#observer || this.#canvas.ownerDocument.hidden || !this.#width || !this.#height) return;
    const elapsed = this.#lastTime === null ? 0 : Math.min((now - this.#lastTime) / 1000, 0.05);
    this.#lastTime = now;
    this.#context.clearRect(0, 0, this.#width, this.#height);
    for (const layer of this.#layers) this.#drawLayer(layer, now, elapsed);
    this.#refresh();
  };

  #drawLayer({ type, intensity, wind, particles }, now, elapsed) {
    const count = Math.ceil(MAX_PARTICLES[type] * intensity);
    while (particles.length < count) {
      particles.push({ x: Math.random(), y: Math.random(), size: Math.random(), phase: Math.random() * 6.28 });
    }
    const ctx = this.#context;
    if (type === "rain") {
      ctx.beginPath();
      ctx.lineWidth = 1;
      ctx.strokeStyle = `rgba(195, 222, 255, ${0.3 + intensity * 0.3})`;
    }
    for (let i = 0; i < count; i++) {
      const p = particles[i];
      const drift = Math.sin(now / 1100 + p.phase);
      p.x = wrap(p.x + elapsed * (wind * (type === "rain" ? 0.25 : 0.1) + drift * 0.013));
      if (type === "rain") p.y = wrap(p.y + elapsed * (0.65 + p.size * 0.75));
      else if (type === "snow") p.y = wrap(p.y + elapsed * (0.035 + p.size * 0.12));
      else if (type === "embers") p.y = wrap(p.y - elapsed * (0.06 + p.size * 0.2));

      const x = p.x * this.#width;
      const y = p.y * this.#height;
      if (type === "rain") {
        const length = 9 + p.size * 17;
        ctx.moveTo(x, y);
        ctx.lineTo(x - wind * length * 0.6, y - length);
      } else if (type === "fog") {
        const radius = Math.max(this.#width, this.#height) * (0.12 + p.size * 0.26);
        const cloud = ctx.createRadialGradient(x, y, 0, x, y, radius);
        cloud.addColorStop(0, `rgba(198, 212, 227, ${0.06 + intensity * 0.13})`);
        cloud.addColorStop(1, "rgba(198, 212, 227, 0)");
        ctx.fillStyle = cloud;
        ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
      } else {
        ctx.beginPath();
        ctx.fillStyle = type === "snow" ? "rgba(239, 246, 255, 0.78)"
          : `rgba(255, ${115 + Math.round(p.size * 100)}, 52, ${0.45 + drift * 0.25})`;
        ctx.arc(x, y, 0.8 + p.size * 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (type === "rain") ctx.stroke();
  }
}
