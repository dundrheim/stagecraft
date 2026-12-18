export const SOUND_ICONS = Object.freeze({
  Combat: ["burst", "shield-halved", "bolt", "fire", "skull", "crosshairs"],
  Nature: ["cloud-rain", "wind", "water", "tree", "snowflake", "sun", "moon"],
  Magic: ["wand-magic-sparkles", "star", "hat-wizard", "ghost", "eye", "flask"],
  Places: ["dungeon", "door-open", "campground", "mountain", "house", "church"],
  Audio: ["music", "bell", "drum", "volume-high", "headphones", "bullhorn"]
});
const icons = new Set(Object.values(SOUND_ICONS).flat());

export function soundAppearance(value) {
  return {
    icon: icons.has(value?.icon) ? value.icon : "music",
    color: typeof value?.color === "string" && /^#[\da-f]{6}$/i.test(value.color) ? value.color : "#60a5fa",
    pinned: value?.pinned === true
  };
}
