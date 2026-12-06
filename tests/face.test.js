// Мимика персонажа (src/character/face.js): взгляды, ударные слоги, подмигивание, позы рук в разговоре.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '../src/character/face.js')).href);

// Повторяемая «случайность».
function seq(...values) {
  let i = 0;
  return () => values[i++ % values.length];
}

test('every look uses only known VRoid morphs with weights in 0..1', async () => {
  const { LOOKS, FACE_MORPHS } = await load();
  assert.ok(Object.keys(LOOKS).length >= 15);
  for (const [name, look] of Object.entries(LOOKS)) {
    for (const [m, v] of Object.entries(look.m)) {
      assert.ok(FACE_MORPHS.includes(m), `${name}: ${m}`);
      assert.ok(v > 0 && v <= 1, `${name}: ${m}=${v}`);
    }
  }
});

test('while talking the face takes a look and changes it over time', async () => {
  const { createFace, LOOKS } = await load();
  const face = createFace(seq(0.9, 0.3, 0.7, 0.1, 0.5));
  const seen = new Set();
  let out;
  for (let i = 0; i < 600; i++) {
    out = face.update(1 / 60, { state: 'talk', emotion: '', mouth: 0.3 * (i % 20 < 10), phrase: i % 120 === 0 });
    if (out.look) seen.add(out.look);
  }
  assert.ok(seen.size >= 3, [...seen].join(','));
  for (const l of seen) assert.ok(LOOKS[l]);
  const total = Object.values(out.morphs).reduce((a, b) => a + b, 0);
  assert.ok(total > 0);
  for (const v of Object.values(out.morphs)) assert.ok(v >= 0 && v <= 1);
});

test('mouth shapes of a look give way to speech', async () => {
  const { createFace } = await load();
  const a = createFace(() => 0.95);
  const b = createFace(() => 0.95);
  let quiet;
  let loud;
  for (let i = 0; i < 120; i++) {
    quiet = a.update(1 / 60, { state: 'talk', emotion: 'happy', mouth: 0 });
    loud = b.update(1 / 60, { state: 'talk', emotion: 'happy', mouth: 0.8 });
  }
  assert.strictEqual(quiet.look, loud.look);
  const mouthSum = (o) => Object.entries(o.morphs).filter(([n]) => n.startsWith('MTH_')).reduce((s, [, v]) => s + v, 0);
  assert.ok(mouthSum(loud) < mouthSum(quiet) * 0.5);
});

test('sad phrase picks a sad look; sleep clears the face', async () => {
  const { createFace } = await load();
  const face = createFace(() => 0.5);
  let out = face.update(1 / 60, { state: 'talk', emotion: 'sad', mouth: 0 });
  assert.ok(['sympathy', 'pout', 'dreamy'].includes(out.look), out.look);
  for (let i = 0; i < 180; i++) out = face.update(1 / 60, { state: 'sleep' });
  assert.strictEqual(out.look, '');
  assert.ok(Object.values(out.morphs).every((v) => v < 0.01));
});

test('syllable onset raises the brows (beat)', async () => {
  const { createFace } = await load();
  const face = createFace(() => 0.1);
  face.update(1 / 60, { state: 'talk', mouth: 0 });
  const out = face.update(1 / 60, { state: 'talk', mouth: 0.7 });
  assert.ok(out.beat > 0.5);
});

test('brows rise when the mouth opens smoothly over several frames after a pause', async () => {
  const { createFace } = await load();
  const face = createFace(() => 0.1);
  let best = 0;
  // Как настоящая речь: пауза, потом рот открывается за ~0,1 с (сглаживание в character.js).
  for (let i = 0; i < 12; i++) {
    const out = face.update(1 / 60, { state: 'talk', mouth: i < 4 ? 0 : Math.min(0.8, (i - 4) * 0.12) });
    best = Math.max(best, out.beat, out.morphs.BRW_Surprised);
  }
  assert.ok(best > 0.3, String(best));
});

test('angry phrase frowns on the beat instead of raising the brows', async () => {
  const { createFace } = await load();
  const face = createFace(() => 0.1);
  let out;
  for (let i = 0; i < 20; i++) out = face.update(1 / 60, { state: 'talk', emotion: 'angry', mouth: i < 4 ? 0 : 0.7 });
  assert.ok(out.morphs.BRW_Angry > out.morphs.BRW_Surprised);
});

test('talk styles: five own poses plus the recording, never the same twice in a row', async () => {
  const { TALK_STYLES, nextTalkStyle } = await load();
  assert.strictEqual(TALK_STYLES.length, 6);
  let cur = 'clip';
  for (let i = 0; i < 50; i++) {
    const next = nextTalkStyle(cur);
    assert.ok(TALK_STYLES.includes(next));
    assert.notStrictEqual(next, cur);
    cur = next;
  }
});
