'use strict';
// Поза «лежит на окне» (src/character/lie.js): на животе, подбородок на ладонях, голени болтаются; во сне — голова на руке.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '../src/character/lie.js')).href);

// Записывает, какие кости и как поворачивает поза.
function recorder() {
  const calls = [];
  const h = {
    add: (bone, x, y, z, k) => calls.push({ fn: 'add', bone, x, y, z, k }),
    both: (bone, x, y, z, k) => calls.push({ fn: 'both', bone, x, y, z, k }),
    bothHands: (shape, k) => calls.push({ fn: 'hands', shape, k }),
  };
  const get = (bone) => calls.find((c) => c.bone === bone);
  return { calls, h, get };
}

test('нулевой вес — поза ничего не трогает', async () => {
  const { liePose } = await load();
  const r = recorder();
  liePose(0, 1, 0, r.h);
  liePose(0.0005, 1, 0, r.h);
  assert.strictEqual(r.calls.length, 0);
});

test('вес позы передаётся каждой кости', async () => {
  const { liePose } = await load();
  const r = recorder();
  liePose(0.4, 1.3, 0.2, r.h);
  assert.ok(r.calls.length > 10);
  for (const c of r.calls) assert.strictEqual(c.k, 0.4, c.bone || c.shape);
});

test('не спит: грудь на локтях, предплечья вверх, голени подняты', async () => {
  const { liePose } = await load();
  const r = recorder();
  liePose(1, 0, 0, r.h);
  assert.ok(r.get('spine').x < 0 && r.get('head').x < 0); // приподнялась и смотрит вперёд
  assert.ok(r.get('LowerArm').y > 1.5); // локти согнуты, ладони под подбородком
  assert.ok(r.get('leftLowerLeg').x > 1 && r.get('rightLowerLeg').x > 1);
  assert.strictEqual(r.calls.find((c) => c.fn === 'hands').shape, 'relaxed');
  assert.strictEqual(r.get('head').z, 0); // голова прямо
});

test('не спит — голени болтаются; спит — замирают', async () => {
  const { liePose } = await load();
  const legAt = (t, sleep) => {
    const r = recorder();
    liePose(1, t, sleep, r.h);
    return r.get('leftLowerLeg').x;
  };
  assert.ok(Math.abs(legAt(0.68, 0) - legAt(0, 0)) > 0.2);
  assert.strictEqual(legAt(0.68, 1), legAt(0, 1));
});

test('спит: голова склонилась набок на ладонь, ладони мягкие, ноги опущены', async () => {
  const { liePose } = await load();
  const r = recorder();
  liePose(1, 0, 1, r.h);
  assert.ok(r.get('head').z > 0.3);
  assert.strictEqual(r.calls.find((c) => c.fn === 'hands').shape, 'soft');
  assert.ok(r.get('leftLowerLeg').x < 0.5 && r.get('rightLowerLeg').x < 0.5);
});

test('поворот тела и сдвиг вглубь', async () => {
  const { lieOffset, LIE_PITCH, ELBOW_PAD } = await load();
  assert.strictEqual(LIE_PITCH, Math.PI / 2);
  const o = lieOffset(0.9);
  assert.strictEqual(o.y, 0.1);
  assert.ok(Math.abs(o.z + 0.855) < 1e-9); // таз уходит за край на высоту бёдер
  assert.ok(ELBOW_PAD > 0 && ELBOW_PAD < 0.1);
});
