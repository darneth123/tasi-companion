'use strict';
// Постоянные глаза без запущенной Ollama: сами её запускают, а если не вышло — честно говорят почему.
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const load = Module._load;
Module._load = function (req, ...rest) {
  if (req === 'electron') return { app: { isPackaged: false, getPath: () => require('os').tmpdir(), on() {} }, ipcMain: { on() {}, handle() {} }, screen: { on() {} } };
  return load.call(this, req, ...rest);
};
const local = require('../src/talk/local');
const senses = require('../src/senses/senses');
const eyes = require('../src/senses/eyes');

function fakeOllama(up) {
  global.fetch = async (url) => {
    if (!up.on) throw new Error('ECONNREFUSED');
    if (String(url).endsWith('/api/tags')) return { ok: true, json: async () => ({ models: up.models.map((name) => ({ name })) }) };
    throw new Error('не ждали ' + url);
  };
}

test('Ollama не запущена — глаза запускают её сами и берут свою модель', async () => {
  const up = { on: false, models: ['gemma3:4b'] };
  fakeOllama(up);
  let started = 0;
  local.ensureRunning = async () => {
    started++;
    up.on = true;
    return true;
  };
  const eng = await eyes.checkEngine({});
  assert.equal(started, 1);
  assert.equal(eng.kind, 'local');
  assert.equal(eng.model, 'gemma3:4b');
});

test('Ollama не запускается и облака нет — движок none, перезапуск не чаще раза в минуту', async (t) => {
  const up = { on: false, models: [] };
  fakeOllama(up);
  let started = 0;
  local.ensureRunning = async () => (started++, false);
  local.ollamaExe = () => 'C:\\ollama.exe';
  senses.cloudReady = () => false;
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 10 * 60 * 1000 });
  const eng = await eyes.checkEngine({});
  assert.equal(eng.kind, 'none');
  await eyes.checkEngine({}); // следующий шаг через 2,5 с — снова запускать не пытаемся
  assert.equal(started, 1);
});

test('активное окно вырезается долями экрана; почти весь экран, крошечное или чужое окно — нет', () => {
  const b = { x: 0, y: 0, width: 2560, height: 1440 };
  assert.deepStrictEqual(eyes.cropFor({ x: 640, y: 360, width: 1280, height: 720 }, b), { x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
  // Окно вылезает за край экрана — режем по краю.
  assert.deepStrictEqual(eyes.cropFor({ x: -100, y: 0, width: 740, height: 720 }, b), { x: 0, y: 0, w: 0.25, h: 0.5 });
  // Второй монитор справа: доли считаются от его собственного угла.
  assert.deepStrictEqual(eyes.cropFor({ x: 2560 + 640, y: 360, width: 1280, height: 720 }, { ...b, x: 2560 }), { x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
  assert.equal(eyes.cropFor({ x: -8, y: -8, width: 2576, height: 1416 }, b), null); // развёрнуто во весь экран
  assert.equal(eyes.cropFor({ x: 100, y: 100, width: 150, height: 600 }, b), null); // слишком узкое
  assert.equal(eyes.cropFor({ x: 3000, y: 100, width: 800, height: 600 }, b), null); // на другом экране
  assert.equal(eyes.cropFor(null, b), null);
});

test('крупное окно уходит в модель последней картинкой и с подсказкой читать текст по нему', async () => {
  let sent = null;
  global.fetch = async (url, opts) => {
    sent = JSON.parse(opts.body);
    return { ok: true, json: async () => ({ message: { content: 'Блокнот: жёлтый банан, 4217' } }) };
  };
  const text = await eyes.askLocal('gemma3:4b', 'FULL', '«x» (notepad)', '', { at: Date.now(), jpeg: 'PREV' }, '10m', 'WIN');
  assert.equal(text, 'Блокнот: жёлтый банан, 4217');
  assert.deepStrictEqual(sent.messages[0].images, ['PREV', 'FULL', 'WIN']);
  assert.match(sent.messages[0].content, /Последняя картинка — крупно активное окно/);

  await eyes.askLocal('gemma3:4b', 'FULL', '');
  assert.deepStrictEqual(sent.messages[0].images, ['FULL']); // без вырезки — как раньше
  assert.doesNotMatch(sent.messages[0].content, /крупно активное окно/);
});

test('вопрос про экран узнаётся в разных формулировках, обычная болтовня — нет', () => {
  const yes = [
    'что ты видишь на экране?',
    'что я сейчас делаю?',
    'чем я занят?',
    'что у меня открыто?',
    'прочитай, что написано',
    'что тут написано',
    'какая это вкладка?',
    'что за сайт',
    'подскажи по этому окну',
    'глянь сюда',
    'що ти бачиш на екрані?',
    'що я зараз роблю?',
    'подивись',
  ];
  const no = ['привет, как дела?', 'расскажи анекдот', 'поставь таймер на 5 минут', 'спасибо', 'я пошёл спать'];
  for (const q of yes) assert.ok(eyes.ABOUT_SCREEN.test(q), q);
  for (const q of no) assert.ok(!eyes.ABOUT_SCREEN.test(q), q);
});
