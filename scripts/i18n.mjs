export function t(key, data) {
  const namespace = "STAGECRAFT." + key;
  return data === undefined ? game.i18n.localize(namespace) : game.i18n.format(namespace, data);
}
