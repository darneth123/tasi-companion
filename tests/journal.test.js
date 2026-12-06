'use strict';
// Журнал разговоров (src/talk/journal.js) и команда [[ВСПОМНИТЬ: …]] в ответе модели.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const load = Module._load;
Module._load = function (req, ...rest) {
  if (req === 'electron') return { app: { isPackaged: false, getPath: () => os.tmpdir(), on() {} }, ipcMain: { on() {}, handle() {} } };
  return load.call(this, req, ...rest);
};
const journal = require('../src/talk/journal');
const local = require('../src/talk/local');
const { ChatSession, allowedKinds, CommandCutter, ALL_KINDS } = require('../src/talk/chat');
const { DEFAULTS } = require('../src/core/settings');

const DAY = 24 * 60 * 60 * 1000;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tasi-journal-'));

test('реплики пишутся в файл по строке и читаются после «перезапуска»', () => {
  const dir = tmp();
  journal.init(dir);
  assert.ok(journal.append('user', 'Мою собаку зовут Бублик'));
  assert.ok(journal.append('assistant', 'Какое милое имя!'));
  assert.strictEqual(journal.append('user', '   '), false); // пустое не пишем
  const lines = fs.readFileSync(path.join(dir, 'journal.jsonl'), 'utf8').trim().split('\n');
  assert.strictEqual(lines.length, 2);
  const first = JSON.parse(lines[0]);
  assert.strictEqual(first.r, 'u');
  assert.strictEqual(first.x, 'Мою собаку зовут Бублик');
  assert.ok(Number.isFinite(first.t));
  journal.init(dir); // как новый запуск приложения
  assert.strictEqual(journal.stats().lines, 2);
  assert.match(journal.search('как зовут собаку').text, /Бублик/);
});

test('ключи и номера карт в журнал не попадают', () => {
  const r = journal.redact('ключ nvapi-AbCdEfGhIjKlMnOp и карта 4276 1234 5678 9012');
  assert.doesNotMatch(r, /nvapi-AbCd|4276 1234/);
  assert.match(r, /\[ключ скрыт\]/);
  assert.match(r, /\[номер скрыт\]/);
});

test('поиск находит редкое слово, добавляет ответ на него и ставит дату', () => {
  const now = Date.now();
  const entries = [
    { t: now - 5 * DAY, r: 'u', x: 'Завтра у меня экзамен по физике' },
    { t: now - 5 * DAY + 1000, r: 'a', x: 'Удачи! Ты справишься.' },
    { t: now - 3 * DAY, r: 'u', x: 'Завтра пойду в кино' },
    { t: now - 3 * DAY + 1000, r: 'a', x: 'Расскажешь потом, как фильм?' },
  ];
  const r = journal.search('экзамен', { entries, now });
  assert.strictEqual(r.found, 2);
  assert.match(r.text, /экзамен по физике/);
  assert.match(r.text, /Удачи/); // её ответ рядом
  assert.doesNotMatch(r.text, /кино/);
});

test('«вчера» — только вчерашние реплики, без слов — последние за тот день', () => {
  const now = new Date(2026, 11, 5, 15, 0).getTime();
  const entries = [
    { t: new Date(2026, 11, 3, 12).getTime(), r: 'u', x: 'Позавчерашний разговор про кота' },
    { t: new Date(2026, 11, 4, 20).getTime(), r: 'u', x: 'Вчера играли в шахматы' },
    { t: new Date(2026, 11, 4, 20, 1).getTime(), r: 'a', x: 'Ты выиграл?' },
  ];
  const r = journal.search('о чём говорили вчера', { entries, now });
  assert.match(r.text, /шахматы/);
  assert.doesNotMatch(r.text, /кота/);
  assert.match(journal.search('кот позавчера', { entries, now }).text, /кота/);
  // За позавчера шахмат нет — находит их в другой день, а не «ничего».
  assert.match(journal.search('шахматы позавчера', { entries, now }).text, /шахматы/);
  assert.match(journal.search('динозавры позавчера', { entries, now }).text, /ничего не нашлось/);
});

test('пустой журнал и запрос мимо — честный ответ, не выдумка', () => {
  assert.match(journal.search('что угодно', { entries: [] }).text, /пуст/);
  const entries = [{ t: Date.now(), r: 'u', x: 'Привет' }];
  const r = journal.search('динозавры', { entries });
  assert.strictEqual(r.found, 0);
  assert.match(r.text, /ничего не нашлось/);
});

test('ответ из журнала ограничен по длине, сколько бы ни нашлось', () => {
  const entries = Array.from({ length: 500 }, (_, i) => ({ t: i * 1000, r: i % 2 ? 'a' : 'u', x: `про машину номер ${i} ${'текст '.repeat(80)}` }));
  const r = journal.search('машину', { entries });
  assert.ok(r.text.length <= 2400, `длина ${r.text.length}`);
});

test('ротация: большой журнал уходит в .old, поиск видит оба', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'journal.jsonl'), JSON.stringify({ t: 1, r: 'u', x: 'старое про байдарку' }) + '\n' + ' '.repeat(21 * 1024 * 1024));
  journal.init(dir);
  journal.append('user', 'новое про велосипед');
  assert.ok(fs.existsSync(path.join(dir, 'journal.old.jsonl')));
  assert.ok(fs.statSync(path.join(dir, 'journal.jsonl')).size < 1000);
  assert.match(journal.search('байдарку').text, /байдарку/);
  assert.match(journal.search('велосипед').text, /велосипед/);
  journal.clear();
  assert.strictEqual(journal.stats().lines, 0);
});

test('команда ВСПОМНИТЬ есть, только когда включены память и журнал и есть поиск', () => {
  const recall = () => ({ text: '', found: 0 });
  const base = { ...DEFAULTS, webEnabled: false, pcEnabled: false };
  assert.ok(allowedKinds({ ...base, memoryEnabled: true, recall }).includes('ВСПОМНИТЬ'));
  assert.ok(!allowedKinds({ ...base, memoryEnabled: false, recall }).includes('ВСПОМНИТЬ')); // например, в Discord
  assert.ok(!allowedKinds({ ...base, memoryEnabled: true, journalEnabled: false, recall }).includes('ВСПОМНИТЬ'));
  assert.ok(!allowedKinds({ ...base, memoryEnabled: true }).includes('ВСПОМНИТЬ'));
});

test('«[[ЗАПОМНИТЬ: …]]» не превращается в поиск по журналу', () => {
  let shown = '';
  const c = new CommandCutter((t) => (shown += t), () => {}, ['ВСПОМНИТЬ', 'ИМЯ'], ALL_KINDS);
  c.push('Запомнила! [[ЗАПОМНИТЬ: любит чай]]');
  c.end();
  assert.strictEqual(c.command, null);
  assert.strictEqual(shown.trim(), 'Запомнила!');
});

test('модель заглядывает в журнал и отвечает по найденному', async () => {
  const seen = [];
  const replies = ['[[ВСПОМНИТЬ: собака]]', 'Конечно помню, твою собаку зовут Бублик!'];
  local.stream = async (session, s, system, messages, tokens, onDelta) => {
    seen.push({ system, last: messages[messages.length - 1].content });
    const text = replies.shift() ?? '';
    for (const piece of text.match(/.{1,7}/gsu) || []) onDelta(piece);
    return { text };
  };
  const asked = [];
  const settings = {
    ...DEFAULTS,
    provider: 'local',
    pcEnabled: false,
    webEnabled: false,
    memoryEnabled: true,
    recall: (q) => (asked.push(q), { text: 'найдено: 3 дек. — Пользователь: «Мою собаку зовут Бублик»', found: 1 }),
  };
  const events = [];
  const chat = new ChatSession();
  const res = await chat.send(settings, 'Помнишь, как зовут мою собаку?', () => {}, (ev) => events.push(ev.stage + ':' + ev.kind), () => {}, null);
  assert.deepStrictEqual(asked, ['собака']);
  assert.match(seen[0].system, /\[\[ВСПОМНИТЬ: о чём\]\]/); // подсказка в промпте
  assert.match(seen[1].last, /^\(Из журнала прошлых разговоров.*Бублик/s);
  assert.strictEqual(res.text.trim(), 'Конечно помню, твою собаку зовут Бублик!');
  assert.deepStrictEqual(events, ['start:ВСПОМНИТЬ', 'done:ВСПОМНИТЬ']);
});

test('без журнала подсказки о нём в промпте нет', async () => {
  let system = '';
  local.stream = async (session, s, sys, messages, tokens, onDelta) => {
    system = sys;
    onDelta('Привет!');
    return { text: 'Привет!' };
  };
  const chat = new ChatSession();
  await chat.send({ ...DEFAULTS, provider: 'local', memoryEnabled: true, journalEnabled: false, recall: () => ({}) }, 'Привет', () => {}, () => {}, () => {}, null);
  assert.doesNotMatch(system, /ВСПОМНИТЬ/);
});

test('вопрос о прошлом приложение узнаёт само, обычный рассказ — нет', () => {
  for (const q of [
    'Слушай, а ты помнишь, как зовут моего щенка?',
    'Как звали того парня, про которого я вчера рассказывал',
    'о чём мы говорили позавчера?',
    'напомни, что я говорил про отпуск',
  ]) assert.ok(journal.asksAboutPast(q), q);
  for (const q of ['Вчера ходил в кино, было круто', 'Привет, как дела?', 'Расскажи анекдот']) assert.ok(!journal.asksAboutPast(q), q);
});

test('«вчера» не дословно: за тот день пусто — ищет по всему журналу', () => {
  const now = new Date(2026, 11, 5, 15, 0).getTime();
  const entries = [{ t: new Date(2026, 11, 1, 12).getTime(), r: 'u', x: 'Мы взяли щенка корги, зовут Бублик' }];
  assert.match(journal.search('как зовут щенка, я вчера говорил', { entries, now }).text, /Бублик/);
});

test('то, что сейчас и так в разговоре (skip), не повторяется', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'journal.jsonl'), JSON.stringify({ t: 1000, r: 'u', x: 'старый рассказ про рыбалку' }) + '\n');
  journal.init(dir);
  journal.append('user', 'а помнишь про рыбалку?');
  journal.append('assistant', 'Не помню про рыбалку');
  const r = journal.search('рыбалку', { skip: new Set(['а помнишь про рыбалку?', 'Не помню про рыбалку']) });
  assert.match(r.text, /старый рассказ/);
  assert.doesNotMatch(r.text, /Не помню/);
});

test('найденное заранее попадает в промпт, и ответ без лишнего шага', async () => {
  const seen = [];
  local.stream = async (session, s, system, messages, tokens, onDelta) => {
    seen.push(system);
    onDelta('Бублик!');
    return { text: 'Бублик!' };
  };
  const chat = new ChatSession();
  const res = await chat.send(
    { ...DEFAULTS, provider: 'local', memoryEnabled: true, recall: () => ({}), recalled: '4 дек. — Пользователь: «щенка зовут Бублик»' },
    'Помнишь, как зовут щенка?', () => {}, () => {}, () => {}, null
  );
  assert.strictEqual(seen.length, 1);
  assert.match(seen[0], /уже заглянула в журнал[\s\S]*Бублик/);
  assert.strictEqual(res.text.trim(), 'Бублик!');
});

test('вопрос о себе: берёт только реплики с редким словом запроса', () => {
  assert.ok(journal.asksAboutSelf('Кстати, а сколько я жму лёжа?'));
  assert.ok(!journal.asksAboutSelf('Как у тебя дела?'));
  assert.ok(!journal.asksAboutSelf('Я сегодня устал'));
  const entries = [
    { t: 1, r: 'u', x: 'Сегодня ходил в спортзал, жим лёжа 80 кг' },
    { t: 2, r: 'a', x: 'Ого, мощно!' },
    ...Array.from({ length: 300 }, (_, i) => ({ t: 10 + i, r: i % 2 ? 'a' : 'u', x: `хочу понять, сколько всего успею сегодня ${i}` })),
  ];
  const r = journal.search('Кстати, а сколько я жму лёжа? Хочу понять', { entries, strict: true, limit: 3 });
  assert.match(r.text, /жим лёжа 80/);
  assert.doesNotMatch(r.text, /успею/); // частые слова («хочу», «сколько») сами по себе не тянут реплики
  assert.strictEqual(journal.search('Хочу понять, сколько успею', { entries, strict: true }).found, 0);
});

test('слово находится в любой форме, но «кот» — не «котлета»', () => {
  const entries = [
    { t: 1, r: 'u', x: 'У меня есть кот Барсик' },
    { t: 2, r: 'u', x: 'Мой друг Макс любит рыбалку' },
    { t: 3, r: 'u', x: 'На ужин была котлета и макароны' },
    { t: 4, r: 'u', x: 'Позвонила мама' },
  ];
  assert.match(journal.search('как зовут моего кота?', { entries }).text, /Барсик/);
  assert.doesNotMatch(journal.search('как зовут моего кота?', { entries }).text, /котлета/);
  assert.match(journal.search('что я говорил про Макса', { entries }).text, /Макс любит/);
  assert.match(journal.search('кота', { entries, strict: true }).text, /Барсик/);
  assert.match(journal.search('что сказала маме', { entries }).text, /мама/);
  assert.doesNotMatch(journal.search('мак', { entries }).text, /макароны/);
  assert.ok(journal.sameWord('собака', 'собаку') && !journal.sameWord('сон', 'сонату') && !journal.sameWord('5', '5000'));
});

test('длинный ответ: в «последних репликах» остаются самые свежие', () => {
  const now = new Date(2026, 11, 5, 15, 0).getTime();
  const y = new Date(2026, 11, 4, 10).getTime();
  const entries = Array.from({ length: 30 }, (_, i) => ({ t: y + i * 60000, r: i % 2 ? 'a' : 'u', x: `реплика номер ${i} ` + 'длинный текст '.repeat(30) }));
  const r = journal.search('о чём говорили вчера', { entries, now });
  assert.match(r.text, /реплика номер 29 /);
  assert.doesNotMatch(r.text, /реплика номер 18 /);
  assert.ok(r.text.length <= 2400);
});

test('сбой ротации не теряет журнал и запись продолжается', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'journal.jsonl'), JSON.stringify({ t: 1, r: 'u', x: 'про байдарку' }) + '\n' + ' '.repeat(21 * 1024 * 1024));
  fs.mkdirSync(path.join(dir, 'journal.old.jsonl.next')); // имя занято папкой — переименовать не выйдет
  journal.init(dir);
  assert.ok(journal.append('user', 'новое про велосипед'));
  assert.match(journal.search('байдарку').text, /байдарку/);
  assert.match(journal.search('велосипед').text, /велосипед/);
});

test('поиск по большому журналу быстрый: файл читается один раз', () => {
  const dir = tmp();
  const lines = Array.from({ length: 50000 }, (_, i) => JSON.stringify({ t: i, r: i % 2 ? 'a' : 'u', x: `обычный разговор про погоду и работу номер ${i}` }));
  lines[30000] = JSON.stringify({ t: 30000, r: 'u', x: 'купил гитару фендер' });
  fs.writeFileSync(path.join(dir, 'journal.jsonl'), lines.join('\n') + '\n');
  journal.init(dir);
  journal.search('гитара'); // первый раз — чтение файла
  const t0 = Date.now();
  for (let i = 0; i < 10; i++) assert.match(journal.search('какую гитару я купил').text, /фендер/);
  assert.ok((Date.now() - t0) / 10 < 50, `поиск ${(Date.now() - t0) / 10} мс`);
  journal.append('user', 'а ещё купил укулеле');
  assert.match(journal.search('укулеле').text, /укулеле/); // дописанное видно без перечитывания
});

test('ключи Discord, GitHub и Bearer тоже скрываются', () => {
  const r = journal.redact('токен ' + ['MTIzNDU2Nzg5MDEyMzQ1Njc4', 'GhIjKl', 'AbCdEfGhIjKlMnOpQrStUvWxYz012345'].join('.') + ' и ghp_abcdefghijklmnop1234 и Bearer abc.def.ghi123456');
  assert.doesNotMatch(r, /MTIzNDU2|ghp_abc|abc\.def/);
});

test('факт в памяти находится по другой форме слова', () => {
  const memory = require('../src/talk/memory');
  const items = [{ id: '1', text: 'У пользователя есть кот Барсик', updatedAt: 1 }, { id: '2', text: 'Любит рыбалку', updatedAt: 2 }];
  assert.deepStrictEqual(memory.match('как зовут моего кота?', 5, items).map((m) => m.id), ['1']);
});
