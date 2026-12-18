import { SOCKET_NAME } from "./stage-manager.mjs";

const TIMEOUT = 9000;

export class SceneSync {
  #revision = null;
  #status = null;
  #attempt = null;
  #players = new Map();

  constructor(onChange) { this.onChange = onChange; }

  get players() {
    return [...game.users.values()].filter((user) => !user.isGM && user.active)
      .map(({ id, name }) => ({ name, status: this.#players.get(id) ?? "loading" }));
  }

  watch(state) {
    const urls = new Set(state.portraits.filter((p) => !p.hidden && p.img).map((p) => p.img));
    if (state.background.src && state.background.type !== "video") urls.add(state.background.src);
    let hash = 2166136261;
    for (const char of JSON.stringify([...urls].sort())) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
    const revision = `${state.liveRevision}:${(hash >>> 0).toString(36)}`;
    if (revision === this.#revision) return;
    this.#attempt?.abort();
    this.#revision = revision;
    this.#status = null;
    this.#players.clear();
    if (game.user.isGM) {
      this.onChange();
      return;
    }
    const attempt = new AbortController();
    this.#attempt = attempt;
    void this.#load([...urls], attempt.signal).then((ready) => {
      if (attempt.signal.aborted) return;
      this.#status = ready ? "ready" : "failed";
      this.#ack();
    });
  }

  connectionChanged(user) {
    if (!game.user.isGM || !user?.id) return;
    this.#players.delete(user.id);
    this.onChange();
    this.ask();
  }

  ask() {
    if (game.user.isGM && this.#revision) game.socket.emit(SOCKET_NAME, { action: "sceneReadyRequest", revision: this.#revision });
  }

  handleSocket(payload, senderId) {
    if (!payload || payload.revision !== this.#revision) return;
    const user = game.users.get(senderId);
    if (game.user.isGM && user?.active && !user.isGM && payload.action === "sceneReady"
      && ["ready", "failed"].includes(payload.status)) {
      this.#players.set(user.id, payload.status);
      this.onChange();
    } else if (!game.user.isGM && user?.isGM && payload.action === "sceneReadyRequest") this.#ack();
  }

  #ack() {
    if (this.#status) game.socket.emit(SOCKET_NAME, { action: "sceneReady", revision: this.#revision, status: this.#status });
  }

  async #load(urls, signal) {
    if (!urls.length) return true;
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener("abort", abort, { once: true });
    const deadline = setTimeout(abort, TIMEOUT);
    const results = await Promise.all(urls.map((src) => new Promise((resolve) => {
      const image = new Image();
      const finish = (ok) => {
        controller.signal.removeEventListener("abort", cancel);
        image.onload = image.onerror = null;
        resolve(ok);
      };
      const cancel = () => finish(false);
      controller.signal.addEventListener("abort", cancel, { once: true });
      image.onload = () => {
        if (typeof image.decode === "function") image.decode().then(() => finish(true), cancel);
        else finish(true);
      };
      image.onerror = cancel;
      image.src = src;
    })));
    clearTimeout(deadline);
    signal.removeEventListener("abort", abort);
    return results.every(Boolean);
  }
}
