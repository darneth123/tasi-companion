'use strict';
// Строки фонового PowerShell с кликами и колесом мыши (src/senses/clicks.js).
const test = require('node:test');
const assert = require('node:assert');
const { parseLine } = require('../src/senses/clicks');

test('клик главной кнопкой', () => {
  assert.deepStrictEqual(parseLine('c'), { kind: 'click' });
  assert.deepStrictEqual(parseLine('c\r'), { kind: 'click' }); // Windows-перевод строки
});

test('колесо: сумма щелчков со знаком', () => {
  assert.deepStrictEqual(parseLine('w 120'), { kind: 'wheel', delta: 120 });
  assert.deepStrictEqual(parseLine('w -240'), { kind: 'wheel', delta: -240 });
  assert.deepStrictEqual(parseLine('  w 360\r'), { kind: 'wheel', delta: 360 });
});

test('сырой ввод включился', () => {
  assert.deepStrictEqual(parseLine('raw'), { kind: 'raw' });
});

test('мусор и нули не считаются событиями', () => {
  for (const s of ['', '   ', 'cc', 'w', 'w 0', 'w -0', 'w abc', 'w 1.5', 'w 12345678', 'w 120 7', 'x 120', 'click']) {
    assert.strictEqual(parseLine(s), null, JSON.stringify(s));
  }
  assert.strictEqual(parseLine(null), null);
  assert.strictEqual(parseLine(undefined), null);
});
