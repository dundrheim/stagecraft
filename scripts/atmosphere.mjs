export const LIGHT_PRESETS = Object.freeze({
  day: { color: "#000000", opacity: 0, blend: "multiply" },
  sunset: { color: "#ff9c54", opacity: 0.35, blend: "soft-light" },
  night: { color: "#304582", opacity: 0.62, blend: "multiply" },
  candlelight: { color: "#ffb55e", opacity: 0.42, blend: "soft-light" },
  emergency: { color: "#ff233e", opacity: 0.48, blend: "overlay" }
});
export const FILTERS = Object.freeze(["none", "noir", "flashback", "tension", "dream", "crt"]);
export const WEATHER_TYPES = Object.freeze(["none", "rain", "snow", "fog", "embers"]);
export const SCENE_TRANSITIONS = Object.freeze(["crossfade", "fade-black", "cut", "blur-out"]);
export const LIGHT_BLENDS = Object.freeze(["multiply", "screen", "overlay", "soft-light", "normal"]);

const number = (value, min, max, fallback) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

function weatherLayer(value) {
  return {
    type: WEATHER_TYPES.includes(value?.type) ? value.type : "none",
    intensity: number(value?.intensity, 0, 1, 0.5),
    wind: number(value?.wind, -1, 1, 0.2)
  };
}

export function normalizeWeather(value) {
  const legacy = weatherLayer(value);
  const layers = [];
  for (const layer of Array.isArray(value?.layers) ? value.layers : [legacy]) {
    const ready = weatherLayer(layer);
    if (ready.type !== "none" && !layers.some((entry) => entry.type === ready.type)) layers.push(ready);
  }
  return { ...(layers[0] ?? { ...legacy, type: "none" }), layers };
}

export function mergeWeather(current, patch) {
  if (!patch) return current;
  if (Array.isArray(patch.layers)) return { ...current, ...patch };
  const primary = weatherLayer({ ...current, ...patch });
  const layers = current.layers.slice(1).filter(({ type }) => type !== primary.type);
  if (primary.type !== "none") layers.unshift(primary);
  return { ...primary, layers };
}

export function normalizeAtmosphere(value) {
  const { lighting, filter, weather } = value ?? {};
  const preset = typeof lighting?.preset === "string" && Object.hasOwn(LIGHT_PRESETS, lighting.preset) ? lighting.preset : "day";
  const defaults = LIGHT_PRESETS[preset];
  return {
    lighting: {
      preset,
      color: typeof lighting?.color === "string" && /^#[\da-f]{6}$/i.test(lighting.color) ? lighting.color : defaults.color,
      opacity: number(lighting?.opacity, 0, 1, defaults.opacity),
      blend: LIGHT_BLENDS.includes(lighting?.blend) ? lighting.blend : defaults.blend,
      tintPortraits: lighting?.tintPortraits === true
    },
    filter: { preset: FILTERS.includes(filter?.preset) ? filter.preset : "none" },
    weather: normalizeWeather(weather)
  };
}
