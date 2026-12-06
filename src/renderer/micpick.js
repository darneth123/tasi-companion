// Какой микрофон слушать (настройка «Микрофон» на странице «Голос»).
// Храним id устройства и его название: id может смениться, когда микрофон переподключили,
// тогда ищем по названию. Не нашли ни так, ни так — пусто, то есть микрофон Windows по умолчанию.
// Служебные «Default - …» и «Communications - …» — не устройства, а ссылки на текущий микрофон Windows.
const MIC_ALIASES = ['default', 'communications'];

function micChoices(devices) {
  return (devices || []).filter((d) => d && d.kind === 'audioinput' && d.deviceId && !MIC_ALIASES.includes(d.deviceId));
}

function pickMic(devices, id, label) {
  if (!id && !label) return '';
  const list = micChoices(devices);
  const dev = (id && list.find((d) => d.deviceId === id)) || (label && list.find((d) => d.label === label));
  return dev ? dev.deviceId : '';
}

if (typeof module !== 'undefined') module.exports = { micChoices, pickMic };
