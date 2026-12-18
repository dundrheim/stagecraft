import { t } from "./i18n.mjs";
export const SETTING_WEBP = "convertDroppedImages";

export async function uploadLocalMedia(file, subdir) {
  const picker = foundry.applications.apps.FilePicker.implementation;
  const dir = `worlds/${game.world.id}/${subdir}`;
  try { await picker.createDirectory("data", dir); }
  catch { await picker.browse("data", dir); }
  const result = await picker.upload("data", dir, file, {}, { notify: false });
  if (!result?.path) throw new Error(t("InvalidUpload"));
  return result.path;
}

export async function optimizeDroppedImage(file, document) {
  if (!/\.(png|jpe?g)$/i.test(file.name)) return file;
  const host = document.defaultView;
  const url = host.URL.createObjectURL(file);
  try {
    const image = new host.Image();
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 16_000_000) return file;
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext("2d").drawImage(image, 0, 0);
    const blob = await new Promise((done) => canvas.toBlob(done, "image/webp", 0.86));
    if (blob?.type !== "image/webp" || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, ".webp"), { type: blob.type });
  } catch {
    return file;
  } finally {
    host.URL.revokeObjectURL(url);
  }
}
