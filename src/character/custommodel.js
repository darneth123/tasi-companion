// Своя модель персонажа: пользователь выбирает файл .vrm (например, сделанный в VRoid Studio).
// Файл проверяется (это GLB с расширением VRM) и копируется в папку настроек: character/custom.vrm.
// Окно персонажа получает его байты через IPC (char:customModel), а не по пути на диске.
const fs = require('fs');
const path = require('path');

const MAX_BYTES = 150 * 1024 * 1024; // больше — обычно не модель, а сцена целиком
const GLB_MAGIC = 0x46546c67; // «glTF»
const JSON_CHUNK = 0x4e4f534a; // «JSON»

let dir = null; // папка настроек: задаётся из main.js (app.getPath('userData'))
function init(userData) {
  dir = path.join(userData, 'character'); // не models: там модели распознавания речи
}
const modelFile = () => (dir ? path.join(dir, 'custom.vrm') : null);

// Проверка байтов файла. Возвращает { ok, title } или { ok: false, error } с понятной причиной.
function checkVrm(buf) {
  if (!buf || buf.length < 20) return { ok: false, error: 'файл пустой или повреждён' };
  if (buf.length > MAX_BYTES) return { ok: false, error: 'файл больше 150 МБ' };
  if (buf.readUInt32LE(0) !== GLB_MAGIC) return { ok: false, error: 'это не файл VRM (нужен .vrm из VRoid Studio или похожей программы)' };
  if (buf.readUInt32LE(4) !== 2) return { ok: false, error: 'неподдерживаемая версия glTF' };
  const len = buf.readUInt32LE(12);
  if (buf.readUInt32LE(16) !== JSON_CHUNK || 20 + len > buf.length) return { ok: false, error: 'файл повреждён' };
  let json;
  try {
    json = JSON.parse(buf.subarray(20, 20 + len).toString('utf8'));
  } catch {
    return { ok: false, error: 'файл повреждён' };
  }
  const ext = json.extensions || {};
  const vrm1 = ext.VRMC_vrm;
  const vrm0 = ext.VRM;
  if (!vrm1 && !vrm0) return { ok: false, error: 'в файле нет данных VRM (это обычная 3D-модель, а не аватар VRM)' };
  const raw = (vrm1 ? vrm1.meta?.name : vrm0.meta?.title) || '';
  const title = String(raw).replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60);
  return { ok: true, title };
}

// Копирует проверенный файл к себе. Сначала во временный файл, потом переименование:
// если копирование оборвётся, прежняя своя модель останется целой.
async function importModel(src) {
  const file = modelFile();
  if (!file) return { ok: false, error: 'папка настроек не готова' };
  let stat;
  try {
    stat = await fs.promises.stat(src);
  } catch {
    return { ok: false, error: 'файл не найден' };
  }
  if (!stat.isFile()) return { ok: false, error: 'это не файл' };
  if (stat.size > MAX_BYTES) return { ok: false, error: 'файл больше 150 МБ' };
  const buf = await fs.promises.readFile(src);
  const check = checkVrm(buf);
  if (!check.ok) return check;
  await fs.promises.mkdir(dir, { recursive: true });
  const tmp = file + '.tmp';
  await fs.promises.writeFile(tmp, buf);
  await fs.promises.rename(tmp, file);
  const name = check.title || path.basename(src, path.extname(src)).slice(0, 60);
  return { ok: true, name, at: Date.now() };
}

// Байты своей модели для окна персонажа; null — файла нет или он испорчен.
async function readModel() {
  const file = modelFile();
  if (!file) return null;
  try {
    const buf = await fs.promises.readFile(file);
    return checkVrm(buf).ok ? buf : null;
  } catch {
    return null;
  }
}

module.exports = { init, checkVrm, importModel, readModel, modelFile, MAX_BYTES };
