// Внешность персонажа (src/character/looks.js): что она знает о себе для разговора и для зрения.
const test = require('node:test');
const assert = require('node:assert');
const { LOOKS, selfLook, shortLook, cleanLook } = require('../src/character/looks');

test('built-in models have their own look; unknown falls back to Shino', () => {
  for (const m of ['shino', 'vita', 'neko', 'neko2', 'classic']) assert.strictEqual(selfLook({ characterModel: m }), LOOKS[m]);
  assert.strictEqual(selfLook({ characterModel: 'whatever' }), LOOKS.shino);
});

test('custom model never pretends to be Shino', () => {
  assert.strictEqual(selfLook({ characterModel: 'custom', customModelAt: 5 }), '');
  assert.strictEqual(selfLook({ characterModel: 'custom', customModelAt: 5, customModelLook: 'рыжая коса', customModelLookAt: 4 }), ''); // описание старой модели
  assert.strictEqual(selfLook({ characterModel: 'custom', customModelAt: 5, customModelLook: 'рыжая коса', customModelLookAt: 5 }), 'рыжая коса');
});

test('short look keeps the first features for the vision prompt', () => {
  assert.strictEqual(shortLook({ characterModel: 'vita' }), 'короткие белые волосы, разные глаза (один зелёный');
  assert.strictEqual(shortLook({ characterModel: 'custom' }), '');
});

test('vision answers: refusals and empty text are not saved as a look', () => {
  assert.strictEqual(cleanLook(''), '');
  assert.strictEqual(cleanLook('Не могу рассмотреть картинку.'), '');
  assert.strictEqual(cleanLook('«Длинные рыжие волосы, золотые глаза, белая блузка»'), 'Длинные рыжие волосы, золотые глаза, белая блузка');
  assert.ok(cleanLook('а'.repeat(1000)).length <= 400);
});
