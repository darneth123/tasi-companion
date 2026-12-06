'use strict';
// Язык разговора: определение языка человека (src/talk/lang.js), выбор языка ответа в подсказках
// (src/talk/chat.js) и разбор настройки (src/core/settings.js).
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const load = Module._load;
Module._load = function (req, ...rest) {
  if (req === 'electron') {
    return {
      app: { isPackaged: false, getPath: () => require('os').tmpdir(), on() {} },
      ipcMain: { on() {}, handle() {} },
      safeStorage: { isEncryptionAvailable: () => false },
    };
  }
  return load.call(this, req, ...rest);
};
const { detectLang, replyLang, parseLang } = require('../src/talk/lang');
const { langHint, styleReminder, proactivePrompt, isSkip } = require('../src/talk/chat');
const { migrateLang, DEFAULTS } = require('../src/core/settings');

const user = (content) => ({ role: 'user', content });
const bot = (content) => ({ role: 'assistant', content });

test('язык фразы: по буквам и по частым словам', () => {
  assert.strictEqual(detectLang('Привіт, як справи?'), 'uk');
  assert.strictEqual(detectLang('що робиш зараз'), 'uk'); // без і/ї/є — по словам
  assert.strictEqual(detectLang('Ввімкни музику'), 'uk');
  assert.strictEqual(detectLang('Привет, как дела?'), 'ru');
  assert.strictEqual(detectLang('что делаешь сейчас'), 'ru');
  assert.strictEqual(detectLang('ок'), '');
  assert.strictEqual(detectLang('open youtube'), '');
  assert.strictEqual(detectLang('так'), ''); // «так» есть в обоих языках
});

test('язык ответа: настройка ru и uk — всегда свой язык', () => {
  const msgs = [user('Привіт, як справи?')];
  assert.strictEqual(replyLang({ lang: 'ru' }, msgs), 'ru');
  assert.strictEqual(replyLang({ lang: 'uk' }, [user('Привет, как дела?')]), 'uk');
});

test('язык ответа в режиме «оба»: по последним понятным словам человека', () => {
  const s = { lang: 'auto' };
  assert.strictEqual(replyLang(s, []), 'ru');
  assert.strictEqual(replyLang(s, [user('Привет!'), bot('Привет'), user('Привіт, як ти?')]), 'uk');
  assert.strictEqual(replyLang(s, [user('Привіт, як ти?'), bot('Добре'), user('Привет, а ты как?')]), 'ru');
  // «ок» ничего не говорит о языке — смотрим раньше
  assert.strictEqual(replyLang(s, [user('Розкажи щось цікаве'), bot('…'), user('ок')]), 'uk');
});

test('режим «оба»: перед репликой «первой» язык берётся не из русской служебной заметки', () => {
  const note = proactivePrompt('chatty', 0, 'Сейчас у пользователя играет музыка: «Band — Song».', '', 'music');
  const msgs = [user('Ввімкни щось веселе'), bot('Вмикаю!'), user(note)];
  assert.strictEqual(replyLang({ lang: 'auto' }, msgs), 'uk');
  assert.match(styleReminder({ lang: 'auto', name: 'Тасси' }, msgs), /говорит по-украински/);
  // приписка-напоминание к реплике человека тоже не мешает
  const withNote = [user('Привіт, як справи?\n\n(Служебная заметка приложения, не отвечай на неё: Отвечай по-русски.)')];
  assert.strictEqual(replyLang({ lang: 'auto' }, withNote), 'uk');
});

test('подсказки: украинский режим — по-украински, русский — по-русски, без противоречий', () => {
  assert.match(langHint({ lang: 'uk' }), /українською/);
  assert.match(styleReminder({ lang: 'uk', name: 'Тасси' }, [user('Привет')]), /Відповідай українською/);
  assert.match(langHint({ lang: 'ru' }), /всегда по-русски/);
  assert.match(styleReminder({ lang: 'ru', name: 'Тасси' }, [user('Привіт')]), /Отвечай по-русски/);
  assert.match(langHint({ lang: 'auto' }), /по-украински/);
  assert.match(styleReminder({ lang: 'auto', name: 'Тасси' }, [user('Привет, как дела?')]), /говорит по-русски/);
});

test('«промолчу» узнаётся и по-украински', () => {
  assert.ok(isSkip('ПРОПУСК'));
  assert.ok(isSkip('Пропускаю.'));
  assert.ok(isSkip('ПРОПУСТИТИ'));
  assert.ok(!isSkip('Пропусти этот трек, он скучный'));
});

test('настройка языка: разбор и переход со старого «ru» по умолчанию', () => {
  assert.strictEqual(DEFAULTS.lang, 'auto');
  assert.strictEqual(parseLang('uk'), 'uk');
  assert.strictEqual(parseLang('en'), 'auto');
  assert.strictEqual(parseLang(undefined, 'ru'), 'ru');
  assert.strictEqual(migrateLang({}), 'auto'); // новая установка
  assert.strictEqual(migrateLang({ lang: 'ru' }), 'auto'); // старый «ru», записанный по умолчанию
  assert.strictEqual(migrateLang({ lang: 'ru', langChosen: true }), 'ru'); // выбран вручную — не трогаем
  assert.strictEqual(migrateLang({ lang: 'uk' }), 'uk');
  assert.strictEqual(migrateLang({ lang: 'de' }), 'auto');
});

test('пол человека понятен и по-украински, длинный ответ — тоже', () => {
  const { userGender } = require('../src/talk/chat');
  assert.strictEqual(userGender([user('Я сьогодні дуже втомився')], ''), 'm');
  assert.strictEqual(userGender([user('я вже зробила домашку')], ''), 'f');
  assert.strictEqual(userGender([user('я втомилася')], ''), 'f');
  assert.strictEqual(userGender([user('я устал')], ''), 'm'); // русский как раньше
});
