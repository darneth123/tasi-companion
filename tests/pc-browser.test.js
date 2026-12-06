'use strict';
// «Открой браузер»: браузер пользователя — браузер Windows по умолчанию, если он есть в «Пуске», иначе браузер оттуда.
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const load = Module._load;
Module._load = function (req, ...rest) {
  if (req === 'electron') return { app: { isPackaged: false, getPath: () => require('os').tmpdir(), on() {} }, shell: {}, ipcMain: { on() {}, handle() {} } };
  return load.call(this, req, ...rest);
};
const pc = require('../src/pc/pc');

const start = [{ title: 'Steam' }, { title: 'Brave' }, { title: 'Discord' }, { title: 'Brave Search' }];

test('по умолчанию Edge, но в «Пуске» его нет — открываем Brave, которым пользуются', () => {
  const b = pc.pickBrowser(start, 'MSEdgeHTM');
  assert.equal(b.key, 'brave');
  assert.equal(b.app.title, 'Brave');
  assert.equal(b.isDefault, false);
});

test('браузер по умолчанию есть в «Пуске» — он и открывается', () => {
  const b = pc.pickBrowser([...start, { title: 'Google Chrome' }], 'ChromeHTML');
  assert.equal(b.key, 'chrome');
  assert.equal(b.isDefault, true);
});

test('браузеров в «Пуске» нет — остаётся браузер по умолчанию; ничего не известно — null', () => {
  assert.deepStrictEqual(pc.pickBrowser([{ title: 'Steam' }], 'FirefoxURL-308046B0AF4A39CB'), { key: 'firefox', app: null, isDefault: true });
  assert.equal(pc.pickBrowser([{ title: 'Steam' }], ''), null);
  assert.equal(pc.browserFromProgId('BraveHTML'), 'brave');
  assert.equal(pc.browserFromProgId('что-то своё'), null);
});
