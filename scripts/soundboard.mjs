import { t } from "./i18n.mjs";
import { DEFAULT_FOLDER, MODULE_ID, SOCKET_NAME, inferName, normalizeFolder } from "./stage-manager.mjs";

import { soundAppearance } from "./sound-icons.mjs";

export const SETTING_SOUNDBOARD = "soundboard";
export const SETTING_SOUND_MASTER = "soundMaster";
export const SETTING_SOUND_VIEW = "soundView";

export function validSource(src) {
  if (typeof src !== "string" || !src || src.length > 8192 || /^(?!https?:)[a-z][a-z\d+.-]*:/i.test(src)) return false;
  const extension = src.split(/[?#]/)[0].split(".").pop().toLowerCase();
  return Object.hasOwn(CONST.AUDIO_FILE_EXTENSIONS, extension);
}

function soundOptions(value) {
  const volume = Number.isFinite(value?.volume) ? Math.min(1, Math.max(0, value.volume)) : 0.8;
  return { volume, loop: value?.loop === true };
}

export class Soundboard {
  pads = [];
  #active = new Map();
  #writes = Promise.resolve();
  #clientId = foundry.utils.randomID();
  #master = 1;

  get master() { return this.#master; }

  get playing() {
    return [...this.#active].map(([id, entry]) => ({
      id, name: this.pads.find((pad) => pad.id === entry.padId)?.name ?? inferName(entry.sound.src ?? ""),
      loop: entry.options.loop, loading: !entry.sound.playing, local: entry.local
    }));
  }

  setMaster(value) {
    this.#master = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
    for (const [id, entry] of this.#active) this.#configure(id, entry.options);
  }

  constructor(onChange) {
    this.onChange = onChange;
  }

  load(value = game.settings.get(MODULE_ID, SETTING_SOUNDBOARD), options, userId) {
    if (userId === game.user?.id && options?.stagecraftSoundboard === this.#clientId) return;
    const seen = new Set();
    this.pads = [];
    for (const pad of Array.isArray(value) ? value : []) {
      if (typeof pad?.id !== "string" || !pad.id || seen.has(pad.id) || !validSource(pad.src)) continue;
      seen.add(pad.id);
      this.pads.push({
        id: pad.id, src: pad.src, name: typeof pad.name === "string" && pad.name.trim() ? pad.name : inferName(pad.src),
        folder: normalizeFolder(pad.folder), ...soundOptions(pad), ...soundAppearance(pad)
      });
    }
    this.onChange();
  }

  addPad(src, { name, volume, loop } = {}) {
    if (!game.user?.isGM || !validSource(src)) return null;
    const pad = { id: foundry.utils.randomID(), name: typeof name === "string" && name.trim() ? name.trim().slice(0, 80) : inferName(src),
      src, folder: DEFAULT_FOLDER, ...soundOptions({ volume, loop }), ...soundAppearance() };
    this.pads.push(pad);
    return this.#save();
  }

  updatePad(id, patch) {
    if (!game.user?.isGM) return null;
    const pad = this.pads.find((entry) => entry.id === id);
    if (!pad) return null;
    const options = soundOptions({ ...pad, ...patch });
    const folder = "folder" in patch ? normalizeFolder(patch.folder) : pad.folder;
    const appearance = soundAppearance({ ...pad, ...patch });
    const name = typeof patch.name === "string" && patch.name.trim() ? patch.name.trim().slice(0, 80) : pad.name;
    const metadata = { ...appearance, folder, name };
    const changed = Object.entries(metadata).some(([key, value]) => pad[key] !== value);
    const playbackChanged = pad.volume !== options.volume || pad.loop !== options.loop;
    if (!playbackChanged && !changed) return null;
    Object.assign(pad, options, metadata);
    if (playbackChanged) {
      this.#configure(id, options);
      game.socket.emit(SOCKET_NAME, { action: "configureSound", id, ...options });
    }
    if (playbackChanged) this.onChange("playback");
    return this.#save({ redraw: changed });
  }

  removePad(id) {
    if (!game.user?.isGM || !this.pads.some((pad) => pad.id === id)) return null;
    this.pads = this.pads.filter((pad) => pad.id !== id);
    this.#stop(id);
    this.#stop(`local:${id}`);
    game.socket.emit(SOCKET_NAME, { action: "stopStagecraftSound", id });
    return this.#save();
  }

  #save({ redraw = true } = {}) {
    const snapshot = foundry.utils.deepClone(this.pads);
    this.#writes = this.#writes.then(async () => {
      try {
        await game.settings.set(MODULE_ID, SETTING_SOUNDBOARD, snapshot, { stagecraftSoundboard: this.#clientId });
      } catch (error) {
        console.error("Stagecraft | Could not save soundboard", error);
        ui.notifications.error(t("SaveSoundFailed"));
      }
    });
    if (redraw) this.onChange();
    return this.#writes;
  }

  togglePad(id) { return this.#active.has(id) ? this.stopPad(id) : this.playPad(id); }

  stopPad(id) {
    const entry = this.#active.get(id);
    if (!game.user?.isGM || !entry) return;
    this.#stop(id);
    if (!entry.local) game.socket.emit(SOCKET_NAME, { action: "stopStagecraftSound", id });
  }

  playPad(id, { local = false } = {}) {
    if (!game.user?.isGM) return;
    const pad = this.pads.find((entry) => entry.id === id);
    if (!pad) return;
    const options = soundOptions(pad);
    if (!local) game.socket.emit(SOCKET_NAME, { action: "playStagecraftSound", id, src: pad.src, ...options });
    return this.#play(local ? `local:${id}` : id, pad.src, options, { local, padId: id });
  }

  stopAll() {
    if (!game.user?.isGM) return;
    game.socket.emit(SOCKET_NAME, { action: "stopSounds" });
    this.#stopLocal();
  }

  handleSocket(payload, senderId) {
    if (!payload || typeof payload !== "object" || typeof senderId !== "string"
      || !game.users.get(senderId)?.isGM) return;
    const { action, id, src, loop, volume } = payload;
    if (action === "stopSounds") return this.#stopLocal();
    if (typeof id !== "string" || !id || id.length > 100) return;
    if (action === "stopStagecraftSound") return this.#stop(id);
    if (typeof loop !== "boolean" || !Number.isFinite(volume)) return;
    if (action === "configureSound") {
      this.#configure(id, soundOptions(payload));
      this.onChange("playback");
      return;
    }
    if (action === "playStagecraftSound" && validSource(src)) return this.#play(id, src, soundOptions(payload));
  }

  #configure(id, options) {
    const entry = this.#active.get(id);
    if (!entry) return;
    entry.options = options;
    if (entry.sound.playing) {
      entry.sound.volume = options.volume * this.#master;
      entry.sound.loop = options.loop;
    }
  }

  async #play(id, src, options, { local = false, padId = id } = {}) {
    this.#stop(id);
    let entry;
    try {
      const sound = game.audio.create({ src, context: game.audio.interface, singleton: false });
      const ended = () => {
        if (this.#active.get(id) === entry) {
          this.#active.delete(id);
          this.onChange("playback");
        }
      };
      entry = { sound, options, ended, local, padId };
      this.#active.set(id, entry);
      this.onChange("playback");
      sound.addEventListener("end", ended, { once: true });
      await sound.load();
      if (this.#active.get(id) !== entry) return;
      if (sound.failed) throw new Error(t("SoundLoadFailed"));
      await sound.play({ ...entry.options, volume: entry.options.volume * this.#master });
      if (this.#active.get(id) === entry) {
        this.#configure(id, entry.options);
        this.onChange("playback");
      }
    } catch (error) {
      if (entry && this.#active.get(id) !== entry) return;
      this.#stop(id);
      console.error("Stagecraft | Audio pad could not play", error);
      if (game.user?.isGM) ui.notifications.warn(t("PlayFailed"));
    }
  }

  #stop(id) {
    const entry = this.#active.get(id);
    if (!entry) return;
    this.#active.delete(id);
    entry.sound.removeEventListener("end", entry.ended);
    entry.sound.stop().catch((error) => console.error("Stagecraft | Audio pad could not stop", error));
    this.onChange("playback");
  }

  #stopLocal() {
    for (const id of this.#active.keys()) this.#stop(id);
  }
}
