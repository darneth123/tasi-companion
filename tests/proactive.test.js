'use strict';
// Реплики «первой» (src/talk/chat.js, proactivePrompt): замечает, чем ты занят; песня; кино; обычная инициатива.
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const load = Module._load;
Module._load = function (req, ...rest) {
  if (req === 'electron') return { app: { isPackaged: false, getPath: () => require('os').tmpdir(), on() {} }, ipcMain: { on() {}, handle() {} } };
  return load.call(this, req, ...rest);
};
const { proactivePrompt } = require('../src/talk/chat');

test('музыка: в заметке есть песня и слово ПРОПУСК, нет «давно молчит»', () => {
  const p = proactivePrompt('chatty', 0, 'Сейчас у пользователя играет музыка: «Band — Song A» (Spotify).', '', 'music');
  assert.match(p, /Band — Song A/);
  assert.match(p, /заиграла песня/);
  assert.match(p, /ПРОПУСК/);
  assert.doesNotMatch(p, /давно молчит/);
});

test('замечает: говорит о том, что видит сейчас, личное не читает вслух', () => {
  const p = proactivePrompt('chatty', 0, 'На экране: редактор кода, файл main.js', '', 'notice');
  assert.match(p, /видишь, чем он сейчас занят/);
  assert.match(p, /редактор кода/);
  assert.match(p, /личную переписку/);
  assert.match(p, /ПРОПУСК/);
  assert.doesNotMatch(p, /без ответа/);
  assert.match(proactivePrompt('chatty', 3, 'На экране: игра', '', 'notice'), /без ответа: он занят/);
});

test('замечает без того, что видно: обычная инициатива', () => {
  const p = proactivePrompt('chatty', 0, '', '', 'notice');
  assert.match(p, /давно молчит/);
});

test('кино и обычная инициатива не поменялись', () => {
  assert.match(proactivePrompt('chatty', 0, 'Кадр: герой бежит', '', 'watch'), /смотрит видео/);
  assert.match(proactivePrompt('work', 0, '', '', ''), /работает/);
});

test('перерыв: зовёт встать по-дружески, с тем, сколько сидит', () => {
  const p = proactivePrompt('work', 0, 'Пользователь сидит за компьютером без перерыва уже 2 ч 5 мин.', '', 'break');
  assert.match(p, /2 ч 5 мин/);
  assert.match(p, /встать/);
  assert.match(p, /не стыди/);
  assert.match(p, /ПРОПУСК/);
});

test('ревность: только имя соперника, шутливо и без давления', () => {
  const p = proactivePrompt('chatty', 0, 'Пользователь сейчас открыл другого ИИ-собеседника: ChatGPT.', '', 'jealous');
  assert.match(p, /ChatGPT/);
  assert.match(p, /шутливой ревностью/);
  assert.match(p, /не запрещай/);
});
