const UNDO_LIMIT = 10;

export function fitCutoutSize(width, height) {
  const scale = Math.min(1, 1500 / height, 3000 / width, Math.sqrt(3_000_000 / (width * height)));
  return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}

export class CutoutMask {
  #pixels;
  #undo = [];
  #stroke = null;
  #bounds;
  #revision = 0;

  constructor({ data, width, height }) {
    this.width = width;
    this.height = height;
    this.#pixels = data;
    this.alpha = new Uint8ClampedArray(width * height).fill(255);
    this.#bounds = { x: 0, y: 0, width, height };
  }

  get crop() { return { ...this.#bounds }; }
  get canUndo() { return this.#undo.length > 0; }
  get revision() { return this.#revision; }

  #snapshot() {
    return { alpha: this.alpha.slice(), crop: this.crop };
  }

  #record(snapshot) {
    this.#undo.push(snapshot);
    if (this.#undo.length > UNDO_LIMIT) this.#undo.shift();
    this.#revision++;
  }

  beginStroke() {
    if (!this.#stroke) this.#stroke = { before: this.#snapshot(), changed: false };
  }

  paint(from, to, radius, restore) {
    if (!this.#stroke) return false;
    const { x, y, width, height } = this.#bounds;
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / Math.max(1, radius / 2)));
    const value = restore ? 255 : 0;
    const squared = radius * radius;
    let changed = false;
    for (let step = 1; step <= steps; step++) {
      const cx = from.x + (to.x - from.x) * step / steps;
      const cy = from.y + (to.y - from.y) * step / steps;
      const left = Math.max(x, Math.floor(cx - radius));
      const right = Math.min(x + width - 1, Math.ceil(cx + radius));
      const top = Math.max(y, Math.floor(cy - radius));
      const bottom = Math.min(y + height - 1, Math.ceil(cy + radius));
      for (let row = top; row <= bottom; row++) {
        for (let col = left; col <= right; col++) {
          const index = row * this.width + col;
          if ((row - cy) ** 2 + (col - cx) ** 2 <= squared && this.alpha[index] !== value) {
            this.alpha[index] = value;
            changed = true;
          }
        }
      }
    }
    this.#stroke.changed ||= changed;
    return changed;
  }

  endStroke() {
    if (this.#stroke?.changed) this.#record(this.#stroke.before);
    this.#stroke = null;
  }

  eraseConnected(x, y, tolerance) {
    const crop = this.#bounds;
    x = Math.floor(x);
    y = Math.floor(y);
    if (x < crop.x || x >= crop.x + crop.width || y < crop.y || y >= crop.y + crop.height) return false;
    const start = y * this.width + x;
    const sample = start * 4;
    const limit = 4 * (255 * tolerance / 100) ** 2;
    const queue = new Uint32Array(crop.width * crop.height);
    const visited = new Uint8Array(this.alpha.length);
    let head = 0;
    let tail = 0;
    let before;
    const enqueue = (index) => {
      if (visited[index]) return;
      visited[index] = 1;
      const offset = index * 4;
      let distance = 0;
      for (let component = 0; component < 4; component++) {
        distance += (this.#pixels[offset + component] - this.#pixels[sample + component]) ** 2;
      }
      if (distance <= limit) queue[tail++] = index;
    };

    enqueue(start);
    while (head < tail) {
      const index = queue[head++];
      const col = index % this.width;
      const row = Math.floor(index / this.width);
      if (this.alpha[index]) {
        before ??= this.#snapshot();
        this.alpha[index] = 0;
      }
      if (col > crop.x) enqueue(index - 1);
      if (col < crop.x + crop.width - 1) enqueue(index + 1);
      if (row > crop.y) enqueue(index - this.width);
      if (row < crop.y + crop.height - 1) enqueue(index + this.width);
    }
    if (before) this.#record(before);
    return Boolean(before);
  }

  visibleBounds() {
    const { x, y, width, height } = this.#bounds;
    let left = x + width;
    let right = x - 1;
    let top = y + height;
    let bottom = y - 1;
    for (let row = y; row < y + height; row++) {
      for (let col = x; col < x + width; col++) {
        const i = row * this.width + col;
        if (this.#pixels[i * 4 + 3] * this.alpha[i] < 128) continue;
        left = Math.min(left, col);
        right = Math.max(right, col);
        top = Math.min(top, row);
        bottom = Math.max(bottom, row);
      }
    }
    return right >= left ? { x: left, y: top, width: right - left + 1, height: bottom - top + 1 } : null;
  }

  trim() {
    const bounds = this.visibleBounds();
    if (!bounds || (bounds.width === this.#bounds.width && bounds.height === this.#bounds.height)) return false;
    const before = this.#snapshot();
    this.#bounds = bounds;
    this.#record(before);
    return true;
  }

  undo() {
    const previous = this.#undo.pop();
    if (!previous) return false;
    this.alpha = previous.alpha;
    this.#bounds = previous.crop;
    this.#revision++;
    return true;
  }
}
