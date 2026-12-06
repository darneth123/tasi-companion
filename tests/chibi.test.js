'use strict';
// Вид значка (чиби): варианты рисунка (src/character/corner.js CHIBI_STYLES), своя картинка из файла или
// по ссылке из интернета (src/character/chibiimage.js), настройки и выбор в окне настроек.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tasi-chibi-'));
const load = Module._load;
Module._load = function (req, ...rest) {
  if (req === 'electron') return { app: { isPackaged: false, getPath: () => dataDir, on() {} }, safeStorage: { isEncryptionAvailable: () => false } };
  return load.call(this, req, ...rest);
};
const corner = require('../src/character/corner');
const chibi = require('../src/character/chibiimage');
const settings = require('../src/core/settings');

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
const GIF = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(40, 2)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 3)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(40, 4)]);
const HTML = Buffer.from('<!doctype html><html><body>картинка</body></html>');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

// Ответ сайта для download: тело кусками (как поток), заголовки, код ответа.
function reply(body, { status = 200, length } = {}) {
  const chunks = [];
  for (let i = 0; i < body.length; i += 65536) chunks.push(new Uint8Array(body.subarray(i, i + 65536)));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => (k === 'content-length' && length !== undefined ? String(length) : null) },
    body: {
      getReader: () => ({ read: async () => (chunks.length ? { done: false, value: chunks.shift() } : { done: true }), cancel: async () => {} }),
    },
  };
}

test('chibiFor: «как внешность», своя картинка без файла и мусор — понятный вариант', () => {
  assert.strictEqual(corner.chibiFor('auto', 'neko'), 'neko');
  assert.strictEqual(corner.chibiFor('auto', 'neko2'), 'neko');
  assert.strictEqual(corner.chibiFor('auto', 'shino'), 'shino');
  assert.strictEqual(corner.chibiFor('auto', 'vita'), 'snow');
  assert.strictEqual(corner.chibiFor('auto', 'custom'), 'lilac');
  assert.strictEqual(corner.chibiFor('custom', 'shino', false), 'lilac');
  assert.strictEqual(corner.chibiFor('custom', 'shino', true), 'custom');
  assert.strictEqual(corner.chibiFor('snow', 'shino'), 'snow');
  assert.strictEqual(corner.chibiFor('xx', 'shino'), 'lilac');
});

test('каждый нарисованный вариант есть в стилях значка, а в настройках — те же варианты, что в меню', () => {
  const css = fs.readFileSync(path.join(__dirname, '../src/character/character.css'), 'utf8');
  for (const id of corner.CHIBI_IDS.filter((id) => !['auto', 'lilac', 'custom'].includes(id))) assert.ok(css.includes(`[data-style='${id}']`), id);
  const html = fs.readFileSync(path.join(__dirname, '../src/renderer/index.html'), 'utf8');
  const at = html.indexOf('name="chibiStyle"');
  const select = html.slice(at, html.indexOf('</select>', at));
  const options = [...select.matchAll(/value="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(options, corner.CHIBI_IDS);
});

test('sniff: PNG, GIF, JPG, WebP — картинки; страница и SVG (в нём бывает код) — нет', () => {
  assert.strictEqual(chibi.sniff(PNG), 'image/png');
  assert.strictEqual(chibi.sniff(GIF), 'image/gif');
  assert.strictEqual(chibi.sniff(JPG), 'image/jpeg');
  assert.strictEqual(chibi.sniff(WEBP), 'image/webp');
  assert.strictEqual(chibi.sniff(HTML), '');
  assert.strictEqual(chibi.sniff(SVG), '');
  assert.strictEqual(chibi.sniff(Buffer.alloc(3)), '');
  assert.strictEqual(chibi.sniff(null), '');
});

test('parseUrl: только http(s) и без пароля в адресе', () => {
  assert.ok(chibi.parseUrl(' https://example.com/a.png '));
  assert.ok(chibi.parseUrl('http://example.com/a.gif'));
  for (const bad of ['file:///C:/a.png', 'javascript:alert(1)', 'data:image/png;base64,AAA', 'example.com/a.png', '', null, 'https://user:pass@example.com/a.png']) {
    assert.strictEqual(chibi.parseUrl(bad), null, String(bad));
  }
});

test('скачивание: картинка сохраняется, и окно персонажа получает её байты и тип', async () => {
  chibi.init(dataDir);
  const r = await chibi.download('idle', 'https://example.com/chibi.png', async () => reply(PNG));
  assert.strictEqual(r.ok, true);
  const all = await chibi.readAll();
  assert.strictEqual(all.idle.type, 'image/png');
  assert.ok(Buffer.from(all.idle.bytes).equals(PNG));
  assert.strictEqual(all.talk, null);
  assert.deepStrictEqual(await chibi.status(), { idle: true, talk: false });
});

test('скачивание: страница вместо картинки, ошибка сайта, большой файл, обрыв связи — понятная причина, прежняя картинка цела', async () => {
  chibi.init(dataDir);
  await chibi.download('idle', 'https://example.com/ok.png', async () => reply(PNG));
  const page = await chibi.download('idle', 'https://example.com/page', async () => reply(HTML));
  assert.match(page.error, /прямая ссылка/);
  const missing = await chibi.download('idle', 'https://example.com/404.png', async () => reply(PNG, { status: 404 }));
  assert.match(missing.error, /404/);
  const huge = await chibi.download('idle', 'https://example.com/big.png', async () => reply(PNG, { length: chibi.MAX_BYTES + 1 }));
  assert.match(huge.error, /10 МБ/);
  // Сайт не сказал размер, а тело больше предела — обрываем на ходу.
  const stream = await chibi.download('idle', 'https://example.com/big2.png', async () => reply(Buffer.concat([PNG, Buffer.alloc(chibi.MAX_BYTES)])));
  assert.match(stream.error, /10 МБ/);
  const offline = await chibi.download('idle', 'https://example.com/a.png', async () => {
    throw new TypeError('fetch failed');
  });
  assert.match(offline.error, /нет связи/);
  const slow = await chibi.download('idle', 'https://example.com/a.png', async () => {
    throw Object.assign(new Error('t'), { name: 'TimeoutError' });
  });
  assert.match(slow.error, /20 секунд/);
  const badUrl = await chibi.download('idle', 'ftp://example.com/a.png', async () => assert.fail('не должен качать'));
  assert.match(badUrl.error, /https/);
  assert.ok(Buffer.from((await chibi.readAll()).idle.bytes).equals(PNG)); // прежняя картинка цела
});

test('своя картинка из файла: картинка — да, другой файл — нет; «говорит» можно убрать', async () => {
  chibi.init(dataDir);
  const gif = path.join(dataDir, 'talk.gif');
  fs.writeFileSync(gif, GIF);
  assert.strictEqual((await chibi.importFile('talk', gif)).ok, true);
  assert.deepStrictEqual(await chibi.status(), { idle: true, talk: true });
  const txt = path.join(dataDir, 'notes.png');
  fs.writeFileSync(txt, 'просто текст, переименованный в png');
  assert.match((await chibi.importFile('talk', txt)).error, /не картинка/);
  assert.match((await chibi.importFile('talk', path.join(dataDir, 'нет.png'))).error, /не найден/);
  assert.match((await chibi.importFile('other', gif)).error, /не готова/);
  await chibi.remove('talk');
  assert.deepStrictEqual(await chibi.status(), { idle: true, talk: false });
});

const writeSettings = (obj) => fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify(obj));

test('настройки: вид значка и время своей картинки проверяются при загрузке', () => {
  writeSettings({});
  assert.strictEqual(settings.load().chibiStyle, 'lilac');
  assert.strictEqual(settings.load().chibiCustomAt, 0);
  for (const id of corner.CHIBI_IDS) {
    writeSettings({ chibiStyle: id });
    assert.strictEqual(settings.load().chibiStyle, id);
  }
  writeSettings({ chibiStyle: 'evil', chibiCustomAt: -5 });
  assert.strictEqual(settings.load().chibiStyle, 'lilac');
  assert.strictEqual(settings.load().chibiCustomAt, 0);
  writeSettings({ chibiCustomAt: 'x' });
  assert.strictEqual(settings.load().chibiCustomAt, 0);
});

test.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
