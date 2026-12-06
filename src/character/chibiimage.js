// Своя картинка для значка (вариант чиби «Своя картинка», как у PNGTuber-аватаров): «молчит» (idle) и,
// по желанию, «говорит» (talk). Берётся из файла или скачивается по прямой ссылке из интернета.
// Проверяем по байтам, что это картинка (PNG, GIF, JPEG, WebP; SVG не берём — в нём бывает код), и кладём
// в папку настроек: character/chibi-idle.img и chibi-talk.img. Окно персонажа получает байты через IPC.
const fs = require('fs');
const path = require('path');

const MAX_BYTES = 10 * 1024 * 1024;
const FETCH_MS = 20000;
const KINDS = ['idle', 'talk'];

let dir = null; // папка настроек: задаётся из main.js (app.getPath('userData'))
function init(userData) {
  dir = path.join(userData, 'character');
}
const fileOf = (kind) => (dir && KINDS.includes(kind) ? path.join(dir, `chibi-${kind}.img`) : null);

// Тип картинки по первым байтам; '' — не картинка, которую мы берём.
function sniff(buf) {
  if (!buf || buf.length < 12) return '';
  if (buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') return 'image/png';
  if (buf.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return '';
}

function check(buf) {
  if (!buf || !buf.length) return { ok: false, error: 'файл пустой' };
  if (buf.length > MAX_BYTES) return { ok: false, error: 'картинка больше 10 МБ' };
  if (!sniff(buf)) return { ok: false, error: 'это не картинка PNG, GIF, JPG или WebP' };
  return { ok: true };
}

// Сначала во временный файл, потом переименование: оборвётся запись — прежняя картинка останется целой.
async function save(kind, buf) {
  const file = fileOf(kind);
  if (!file) return { ok: false, error: 'папка настроек не готова' };
  const c = check(buf);
  if (!c.ok) return c;
  await fs.promises.mkdir(dir, { recursive: true });
  const tmp = file + '.tmp';
  await fs.promises.writeFile(tmp, buf);
  await fs.promises.rename(tmp, file);
  return { ok: true, at: Date.now() };
}

async function importFile(kind, src) {
  let stat;
  try {
    stat = await fs.promises.stat(src);
  } catch {
    return { ok: false, error: 'файл не найден' };
  }
  if (!stat.isFile()) return { ok: false, error: 'это не файл' };
  if (stat.size > MAX_BYTES) return { ok: false, error: 'картинка больше 10 МБ' };
  return save(kind, await fs.promises.readFile(src));
}

// Ссылка, которую можно скачать: только http(s), без логина и пароля в адресе. null — нельзя.
function parseUrl(raw) {
  let u;
  try {
    u = new URL(String(raw || '').trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password) return null;
  return u;
}

const tooBig = () => Object.assign(new Error('big'), { userText: 'картинка больше 10 МБ' });

// Тело ответа, но не больше MAX_BYTES: огромный файл обрываем, а не держим целиком в памяти.
async function readLimited(res) {
  const len = Number(res.headers?.get?.('content-length'));
  if (len > MAX_BYTES) throw tooBig();
  if (!res.body?.getReader) {
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) throw tooBig();
    return buf;
  }
  const reader = res.body.getReader();
  const parts = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_BYTES) {
      reader.cancel().catch(() => {});
      throw tooBig();
    }
    parts.push(Buffer.from(value));
  }
  return Buffer.concat(parts);
}

// Скачать картинку по ссылке. fetchImpl — net.fetch Electron (системный прокси) или обычный fetch.
async function download(kind, raw, fetchImpl = globalThis.fetch) {
  if (!KINDS.includes(kind)) return { ok: false, error: 'неизвестная картинка' };
  const u = parseUrl(raw);
  if (!u) return { ok: false, error: 'нужна ссылка, начинающаяся с https://' };
  let buf;
  try {
    const res = await fetchImpl(u.href, { redirect: 'follow', signal: AbortSignal.timeout(FETCH_MS) });
    if (!res.ok) return { ok: false, error: `сайт ответил ошибкой ${res.status}` };
    buf = await readLimited(res);
  } catch (err) {
    if (err?.userText) return { ok: false, error: err.userText };
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return { ok: false, error: 'сайт не ответил за 20 секунд' };
    return { ok: false, error: 'не удалось скачать: нет связи или сайт недоступен' };
  }
  if (buf.length && !sniff(buf)) {
    return { ok: false, error: 'по ссылке не картинка, а страница. Нужна прямая ссылка: правый клик по картинке → «Копировать адрес изображения»' };
  }
  return save(kind, buf);
}

async function remove(kind) {
  const file = fileOf(kind);
  if (file) await fs.promises.rm(file, { force: true });
}

// Байты и тип картинок для окна персонажа; null — картинки нет или она испорчена.
async function readAll() {
  const out = {};
  for (const kind of KINDS) {
    out[kind] = null;
    const file = fileOf(kind);
    if (!file) continue;
    try {
      const bytes = await fs.promises.readFile(file);
      const type = sniff(bytes);
      if (type && bytes.length <= MAX_BYTES) out[kind] = { type, bytes };
    } catch {
      // картинки нет
    }
  }
  return out;
}

async function status() {
  const all = await readAll();
  return { idle: Boolean(all.idle), talk: Boolean(all.talk) };
}

module.exports = { init, sniff, check, save, importFile, parseUrl, download, remove, readAll, status, MAX_BYTES, KINDS };
