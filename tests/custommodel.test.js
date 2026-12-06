// Своя модель персонажа (src/character/custommodel.js): проверка файла .vrm и копирование к себе.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cm = require('../src/character/custommodel');

// Минимальный GLB: заголовок и JSON-кусок с нужными расширениями.
function glb(json) {
  let body = Buffer.from(JSON.stringify(json), 'utf8');
  const pad = (4 - (body.length % 4)) % 4;
  body = Buffer.concat([body, Buffer.alloc(pad, 0x20)]);
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + body.length, 8);
  head.writeUInt32LE(body.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  return Buffer.concat([head, body]);
}

test('accepts VRM 0 and VRM 1 files and reads the model title', () => {
  assert.deepStrictEqual(cm.checkVrm(glb({ extensions: { VRM: { meta: { title: 'Рин' } } } })), { ok: true, title: 'Рин' });
  assert.deepStrictEqual(cm.checkVrm(glb({ extensions: { VRMC_vrm: { meta: { name: 'Aoi' } } } })), { ok: true, title: 'Aoi' });
});

test('rejects files that are not VRM avatars', () => {
  assert.strictEqual(cm.checkVrm(Buffer.from('not a model at all, just text')).ok, false);
  assert.match(cm.checkVrm(glb({ asset: { version: '2.0' } })).error, /нет данных VRM/);
  const broken = glb({ extensions: { VRM: {} } });
  broken.writeUInt32LE(9999, 12); // длина JSON больше файла
  assert.strictEqual(cm.checkVrm(broken).ok, false);
  assert.strictEqual(cm.checkVrm(null).ok, false);
});

test('bundled models pass the check', () => {
  for (const f of ['shino', 'vita', 'neko', 'neko2']) {
    const r = cm.checkVrm(fs.readFileSync(path.join(__dirname, `../src/character/models/${f}.vrm`)));
    assert.ok(r.ok, f);
  }
});

test('import copies a valid file, keeps the old one when the new file is bad', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tasi-model-'));
  try {
    cm.init(dir);
    const good = path.join(dir, 'girl.vrm');
    fs.writeFileSync(good, glb({ extensions: { VRM: { meta: { title: '' } } } }));
    const r = await cm.importModel(good);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.name, 'girl'); // без названия внутри — по имени файла
    const saved = await cm.readModel();
    assert.ok(saved && saved.length === fs.statSync(good).size);

    const bad = path.join(dir, 'bad.vrm');
    fs.writeFileSync(bad, 'png pretending to be vrm');
    const r2 = await cm.importModel(bad);
    assert.strictEqual(r2.ok, false);
    assert.ok(await cm.readModel(), 'previous model is still there');
    assert.strictEqual((await cm.importModel(path.join(dir, 'missing.vrm'))).ok, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
