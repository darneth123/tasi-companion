'use strict';
// Папка моделей из настроек приложения Ollama (src/talk/local.js, ollamaModelsDir): без неё
// наш `ollama serve` смотрит в пустую папку по умолчанию и «не видит» скачанные модели.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { ollamaModelsDir } = require('../src/talk/local');

function fakeDb(models) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tasi-ollama-'));
  const file = path.join(dir, 'db.sqlite');
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE settings (id INTEGER PRIMARY KEY CHECK (id = 1), models TEXT NOT NULL DEFAULT '')");
  if (models != null) db.prepare('INSERT INTO settings (id, models) VALUES (1, ?)').run(models);
  db.close();
  return { dir, file };
}

test('берёт папку моделей, выбранную в приложении Ollama', (t) => {
  const saved = process.env.OLLAMA_MODELS;
  delete process.env.OLLAMA_MODELS;
  t.after(() => saved != null && (process.env.OLLAMA_MODELS = saved));
  const models = fs.mkdtempSync(path.join(os.tmpdir(), 'tasi-models-'));
  const { file } = fakeDb(models);
  assert.strictEqual(ollamaModelsDir(file), models);
});

test('папки нет на диске, поле пустое, базы нет или она чужая — пусто (как раньше)', (t) => {
  const saved = process.env.OLLAMA_MODELS;
  delete process.env.OLLAMA_MODELS;
  t.after(() => saved != null && (process.env.OLLAMA_MODELS = saved));
  assert.strictEqual(ollamaModelsDir(fakeDb(path.join(os.tmpdir(), 'нет-такой-папки-' + Date.now())).file), '');
  assert.strictEqual(ollamaModelsDir(fakeDb('').file), '');
  assert.strictEqual(ollamaModelsDir(fakeDb(null).file), '');
  assert.strictEqual(ollamaModelsDir(path.join(os.tmpdir(), 'нет-базы.sqlite')), '');
  const junk = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tasi-junk-')), 'db.sqlite');
  fs.writeFileSync(junk, 'не база');
  assert.strictEqual(ollamaModelsDir(junk), '');
});

test('OLLAMA_MODELS, заданная пользователем, важнее', (t) => {
  const saved = process.env.OLLAMA_MODELS;
  process.env.OLLAMA_MODELS = 'X:\\models';
  t.after(() => (saved == null ? delete process.env.OLLAMA_MODELS : (process.env.OLLAMA_MODELS = saved)));
  assert.strictEqual(ollamaModelsDir(fakeDb('').file), 'X:\\models');
});
