'use strict';
// Перерывы для здоровья (src/core/breaks.js): два часа без перерыва — напомнить встать.
const test = require('node:test');
const assert = require('node:assert');
const { createBreaks } = require('../src/core/breaks');

const MIN = 60000;
function setup() {
  let t = 1_000_000;
  const b = createBreaks({ now: () => t });
  // Сидит за компьютером minutes минут, проверка раз в 5 с (как в main.js). Возвращает, сколько раз напомнила.
  const work = (minutes, { idleSec = 3, blocked = false, speak = true } = {}) => {
    let n = 0;
    for (let i = 0; i < (minutes * MIN) / 5000; i++) {
      t += 5000;
      if (b.tick({ idleSec, blocked })) {
        n++;
        b.said(speak);
      }
    }
    return n;
  };
  return { b, work, go: (ms) => (t += ms) };
}

test('меньше двух часов — молчит, ровно после двух — напоминает один раз', () => {
  const { work, b } = setup();
  assert.strictEqual(work(119), 0);
  assert.strictEqual(work(2), 1);
  assert.ok(b.minutes() >= 120);
});

test('сидит дальше после напоминания — снова через полчаса, а не каждую минуту', () => {
  const { work } = setup();
  work(121);
  assert.strictEqual(work(29), 0);
  assert.strictEqual(work(2), 1);
});

test('5 минут без мыши и клавиатуры — это перерыв, счёт заново', () => {
  const { work, b } = setup();
  work(100);
  assert.strictEqual(work(6, { idleSec: 400 }), 0);
  assert.strictEqual(b.minutes(), 0);
  assert.strictEqual(work(100), 0); // снова меньше двух часов
  assert.strictEqual(work(25), 1);
});

test('короткие паузы (2 минуты без мыши) перерывом не считаются', () => {
  const { work } = setup();
  work(60);
  work(2, { idleSec: 120 });
  assert.strictEqual(work(60), 1);
});

test('компьютер спал (долго не было проверок) — тоже перерыв', () => {
  const { work, go } = setup();
  work(110);
  go(30 * MIN);
  assert.strictEqual(work(100), 0);
});

test('сейчас нельзя (игра, звонок) — ждёт, а как станет можно, напоминает', () => {
  const { work } = setup();
  assert.strictEqual(work(130, { blocked: true }), 0);
  assert.strictEqual(work(1), 1);
});

test('не получилось сказать (окно чата занято) — повтор через пару минут', () => {
  const { work } = setup();
  assert.strictEqual(work(121, { speak: false }), 1);
  assert.strictEqual(work(2.1, { speak: true }), 1);
});
