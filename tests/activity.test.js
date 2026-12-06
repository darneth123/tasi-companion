'use strict';
// Что человек делает за компьютером (src/character/activity.js): листает колесом или печатает.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '../src/character/activity.js')).href);

test('колесо: только что крутили — листает, через 0,6 с уже нет', async () => {
  const { createActivity } = await load();
  const a = createActivity();
  assert.strictEqual(a.scrolling(1000), false);
  a.wheel(-120, 500, 400, 1000);
  assert.strictEqual(a.scrolling(1500), true);
  assert.strictEqual(a.scrolling(1700), false);
});

test('колесо: нулевые и испорченные значения не считаются', async () => {
  const { createActivity } = await load();
  const a = createActivity();
  a.wheel(0, 1, 1, 1000);
  a.wheel(NaN, 1, 1, 1000);
  a.wheel(undefined, 1, 1, 1000);
  assert.strictEqual(a.scrolling(1000), false);
  assert.strictEqual(a.speed(1000), 0);
  assert.strictEqual(a.where(), null);
});

test('scrollFor: сколько листает без перерыва; пауза больше 1,2 с начинает заново', async () => {
  const { createActivity } = await load();
  const a = createActivity();
  for (const t of [1000, 1500, 2000, 2600]) a.wheel(-120, 0, 0, t);
  assert.ok(Math.abs(a.scrollFor(2600) - 1.6) < 1e-9);
  assert.strictEqual(a.scrollFor(3900), 0); // перестал листать
  a.wheel(-120, 0, 0, 4000);
  assert.strictEqual(a.scrollFor(4000), 0); // новая прокрутка, а не продолжение старой
  a.wheel(-120, 0, 0, 4500);
  assert.ok(Math.abs(a.scrollFor(4500) - 0.5) < 1e-9);
});

test('speed: щелчков колеса за последнюю секунду', async () => {
  const { createActivity } = await load();
  const a = createActivity();
  a.wheel(240, 0, 0, 1000);
  a.wheel(-360, 0, 0, 1500);
  assert.strictEqual(a.speed(1500), 5);
  assert.strictEqual(a.speed(2100), 3); // первая пара щелчков уже старше секунды
  assert.strictEqual(a.speed(2600), 0);
});

test('dir и where: куда и где листали в последний раз', async () => {
  const { createActivity } = await load();
  const a = createActivity();
  a.wheel(-120, 300, 200, 1000);
  assert.strictEqual(a.dir(), -1);
  assert.deepStrictEqual(a.where(), { x: 300, y: 200 });
  a.wheel(120, undefined, undefined, 1100); // место неизвестно — помним прежнее
  assert.strictEqual(a.dir(), 1);
  assert.deepStrictEqual(a.where(), { x: 300, y: 200 });
});

// Печать: ввод есть (простой Windows меньше секунды), а мышь и колесо не трогали больше 1,5 с.
function typeFor(a, from, to, { idle = 0, movedAt = 0, step = 100 } = {}) {
  for (let t = from; t <= to; t += step) a.tick(t, idle, movedAt);
}

test('печать: ввод без мыши и колеса — печатает', async () => {
  const { createActivity } = await load();
  const a = createActivity();
  typeFor(a, 2000, 6000);
  assert.ok(Math.abs(a.typingFor(6000) - 4) < 1e-9);
});

test('печать: мышь двигали недавно или ввода нет — не печатает', async () => {
  const { createActivity } = await load();
  const moving = createActivity();
  for (let t = 2000; t <= 6000; t += 100) moving.tick(t, 0, t - 200); // водят мышкой
  assert.strictEqual(moving.typingFor(6000), 0);
  const away = createActivity();
  typeFor(away, 2000, 6000, { idle: 5 }); // человек отошёл
  assert.strictEqual(away.typingFor(6000), 0);
});

test('печать: колесо крутили только что — это не печать', async () => {
  const { createActivity } = await load();
  const a = createActivity();
  a.wheel(-120, 0, 0, 5000);
  typeFor(a, 5000, 6000);
  assert.strictEqual(a.typingFor(6000), 0);
});

test('печать: перерыв больше 2,5 с — закончил, потом начинает заново', async () => {
  const { createActivity } = await load();
  const a = createActivity();
  typeFor(a, 2000, 4000);
  assert.strictEqual(a.typingFor(7000), 0);
  typeFor(a, 8000, 9000);
  assert.ok(Math.abs(a.typingFor(9000) - 1) < 1e-9);
});

test('inside: точка внутри окна, края включительно', async () => {
  const { inside } = await load();
  const r = { x: 100, y: 50, w: 800, h: 600 };
  assert.strictEqual(inside({ x: 500, y: 300 }, r), true);
  assert.strictEqual(inside({ x: 100, y: 50 }, r), true);
  assert.strictEqual(inside({ x: 900, y: 650 }, r), true);
  assert.strictEqual(inside({ x: 901, y: 300 }, r), false);
  assert.strictEqual(inside({ x: 500, y: 49 }, r), false);
  assert.strictEqual(inside(null, r), false);
  assert.strictEqual(inside({ x: 1, y: 1 }, null), false);
});
