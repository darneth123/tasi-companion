'use strict';
// Ревность к другим ИИ (src/senses/rivals.js).
const test = require('node:test');
const assert = require('node:assert');
const { rivalOf, createJealousy } = require('../src/senses/rivals');

const chatgpt = { proc: 'chrome', title: 'ChatGPT - Google Chrome' };
const gemini = { proc: 'msedge', title: 'Gemini - Microsoft Edge' };
const code = { proc: 'Code', title: 'main.js - tasi - Visual Studio Code' };

test('rivalOf: узнаёт соперников по заголовку и программе', () => {
  assert.strictEqual(rivalOf(chatgpt), 'ChatGPT');
  assert.strictEqual(rivalOf({ proc: 'ChatGPT', title: 'ChatGPT' }), 'ChatGPT');
  assert.strictEqual(rivalOf(gemini), 'Gemini');
  assert.strictEqual(rivalOf({ proc: 'chrome', title: 'DeepSeek - Into the Unknown' }), 'DeepSeek');
  assert.strictEqual(rivalOf({ proc: 'chrome', title: 'Алиса — Яндекс' }), 'Алиса');
  assert.strictEqual(rivalOf({ proc: 'msedge', title: 'Microsoft Copilot: ваш помощник' }), 'Copilot');
});

test('rivalOf: обычные окна, Claude и похожие слова — не соперники', () => {
  assert.strictEqual(rivalOf(code), '');
  assert.strictEqual(rivalOf({ proc: 'claude', title: 'Claude' }), '');
  assert.strictEqual(rivalOf({ proc: 'chrome', title: 'Edgar Allan Poetry - Chrome' }), ''); // не «Poe»
  assert.strictEqual(rivalOf({ proc: 'chrome', title: 'Алисага подарок' }), '');
  assert.strictEqual(rivalOf(null), '');
});

function setup() {
  let t = Date.UTC(2026, 11, 6, 10);
  const j = createJealousy({ now: () => t });
  const stay = (fg, sec, allowed = true) => {
    const got = [];
    for (let i = 0; i < sec; i++) {
      t += 1000;
      const r = j.tick({ fg, allowed });
      if (r) got.push(r);
    }
    return got;
  };
  return { j, stay, go: (ms) => (t += ms) };
}

test('мимолётное переключение не считается, 20 с впереди — ревнует один раз', () => {
  const { j, stay } = setup();
  assert.deepStrictEqual(stay(chatgpt, 10), []);
  assert.deepStrictEqual(stay(code, 5), []);
  assert.deepStrictEqual(stay(chatgpt, 25), ['ChatGPT']);
  j.said(true);
  assert.deepStrictEqual(stay(chatgpt, 120), []); // всё ещё там — второй раз не пристаёт
});

test('не чаще раза в 45 минут, про одного и того же — раз в 3 часа', () => {
  const { j, stay, go } = setup();
  stay(chatgpt, 25);
  j.said(true);
  stay(code, 5);
  assert.deepStrictEqual(stay(gemini, 25), []); // меньше 45 минут
  go(46 * 60000);
  stay(code, 5);
  assert.deepStrictEqual(stay(gemini, 25), ['Gemini']);
  j.said(true);
  go(50 * 60000);
  stay(code, 5);
  assert.deepStrictEqual(stay(chatgpt, 25), []); // ChatGPT был меньше 3 часов назад
  go(3 * 60 * 60000);
  stay(code, 5);
  assert.deepStrictEqual(stay(chatgpt, 25), ['ChatGPT']);
});

test('не больше трёх раз за день', () => {
  const { j, stay, go } = setup();
  const fgs = [chatgpt, gemini, { proc: 'chrome', title: 'Perplexity' }, { proc: 'chrome', title: 'Grok' }];
  let n = 0;
  for (const fg of fgs) {
    stay(code, 5);
    n += stay(fg, 25).length;
    j.said(true);
    go(50 * 60000);
  }
  assert.strictEqual(n, 3);
});

test('не разрешено (тихий режим, выключено) — молчит; не вышло сказать — повтор', () => {
  const { j, stay } = setup();
  assert.deepStrictEqual(stay(chatgpt, 40, false), []);
  assert.deepStrictEqual(stay(chatgpt, 2), ['ChatGPT']);
  j.said(false);
  assert.deepStrictEqual(stay(chatgpt, 60), []); // пару минут ждёт
  assert.deepStrictEqual(stay(chatgpt, 70), ['ChatGPT']);
});
