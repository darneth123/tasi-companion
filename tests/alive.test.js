// «Живая, а не пластиковая кукла» (6 декабря 2026): отклик на касания, привязанность, карточка манеры речи
// по характеру, смех и вздохи в голосе Fish Audio, облачко с репликой.
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const load = Module._load;
Module._load = function (req, ...rest) {
  if (req === 'electron') return { app: { isPackaged: false, getPath: () => require('os').tmpdir(), on() {} }, ipcMain: { on() {}, handle() {} } };
  return load.call(this, req, ...rest);
};
const { createTouch, describe: describeTouch } = require('../src/core/touch');
const { Life, bondLine } = require('../src/core/life');
const ps = require('../src/talk/personastyle');
const chat = require('../src/talk/chat');
const { place, clip, readMs } = require('../src/character/bubble');

function clock(start = 1e9) {
  let t = start;
  return { now: () => t, go: (ms) => (t += ms) };
}

// ---------- касания ----------

test('погладили и отпустили — отклик с длительностью; пока гладят — ждёт', () => {
  const c = clock();
  const tc = createTouch({ now: c.now });
  tc.event('pet', { sec: 2 });
  assert.equal(tc.due({ petting: true }), null, 'ещё гладят');
  assert.ok(tc.pending(), 'эпизод не потерян, пока гладят');
  c.go(1200);
  const r = tc.due({});
  assert.ok(r, 'отпустили — пора отозваться');
  assert.equal(r.sort, 'pet');
  assert.match(r.text, /гладили по голове, секунд 4/);
});

test('один клик не повод: он просто открывает чат; три подряд (щелбан) — повод', () => {
  const c = clock();
  const tc = createTouch({ now: c.now });
  tc.event('clicked');
  c.go(1500);
  assert.equal(tc.due({}), null);
  tc.event('clicked');
  tc.event('clicked');
  tc.event('bonk');
  c.go(1500);
  const r = tc.due({});
  assert.equal(r.sort, 'bonk');
  assert.match(r.text, /щелбаном/);
});

test('взяли, подбросили, приземлилась — один эпизод, пока летит — ждёт', () => {
  const c = clock();
  const tc = createTouch({ now: c.now });
  tc.event('picked');
  c.go(500);
  assert.equal(tc.due({ dragging: true }), null);
  tc.event('thrown');
  c.go(1500);
  assert.equal(tc.due({ air: true }), null, 'ещё летит');
  tc.event('landed');
  c.go(1200);
  const r = tc.due({});
  assert.equal(r.sort, 'thrown');
  assert.ok(r.strong);
  assert.match(r.text, /подбросили/);
});

test('отклики не чаще паузы; пока ждём ответа окна — новых не заказываем; «опять!» замечает', () => {
  const c = clock();
  const tc = createTouch({ now: c.now });
  const toss = () => {
    tc.event('picked');
    tc.event('thrown');
    c.go(1200);
    return tc.due({});
  };
  assert.ok(toss());
  assert.ok(tc.isAsked());
  assert.equal(toss(), null, 'окно ещё не ответило');
  tc.said(true);
  assert.equal(toss(), null, 'слишком скоро после прошлого отклика');
  c.go(9000);
  const r = toss();
  assert.ok(r, 'после паузы снова можно');
  assert.match(r.text, /раз за пару минут/);
});

test('окно было занято и не сказало — паузу не держим', () => {
  const c = clock();
  const tc = createTouch({ now: c.now });
  tc.event('picked');
  tc.event('dropped');
  c.go(1200);
  assert.ok(tc.due({}));
  tc.said(false);
  tc.event('picked');
  tc.event('dropped');
  c.go(1200);
  assert.ok(tc.due({}), 'можно сразу');
});

test('долгое поглаживание — отклик прямо во время него, а конец того же поглаживания — уже нет', () => {
  const c = clock();
  const tc = createTouch({ now: c.now });
  tc.event('petlong', { sec: 4 });
  const r = tc.due({ petting: true });
  assert.ok(r, 'отзывается, не дожидаясь конца');
  assert.match(r.text, /прямо сейчас/);
  tc.said(true);
  c.go(6000);
  tc.event('pet', { sec: 10 });
  c.go(1200);
  assert.equal(tc.due({}), null);
});

test('незнакомые события тела касаниями не считаются', () => {
  const tc = createTouch();
  tc.event('slept');
  tc.event('startled');
  assert.equal(tc.pending(), false);
});

test('разбудили кликом или поглаживанием — говорит об этом; проснулась от музыки или мыши — не повод', () => {
  const c = clock();
  const tc = createTouch({ now: c.now });
  // Проснулась сама (музыка, вернулся человек): ни эпизода, ни отклика.
  tc.event('woke');
  assert.equal(tc.pending(), false);
  c.go(1200);
  assert.equal(tc.due({}), null);
  // Через минуту погладили — про «разбудили» ни слова: будили не этим.
  c.go(60000);
  tc.event('pet', { sec: 2 });
  c.go(1200);
  assert.doesNotMatch(tc.due({}).text, /разбудили/);
  tc.said(true);
  // Спит, по ней кликнули — одного клика с пробуждением хватает для отклика.
  c.go(60000);
  tc.event('clicked');
  tc.event('woke');
  c.go(1200);
  const r = tc.due({});
  assert.ok(r, 'разбудили кликом');
  assert.match(r.text, /разбудили/);
  tc.said(true);
  // Начали гладить спящую: будит в начале, а о поглаживании сообщают в конце, через 6 с.
  c.go(60000);
  tc.event('woke');
  c.go(6000);
  tc.event('pet', { sec: 4.5 });
  c.go(1200);
  assert.match(tc.due({}).text, /разбудили/);
});

// ---------- привязанность и ощущения ----------

test('ласка греет и растит привязанность, а если швырять раз за разом — обидно', () => {
  let now = new Date(2026, 11, 6, 15).getTime();
  const life = new Life({ now: () => now, rnd: () => 0 });
  const b0 = life.state.bond;
  const m0 = life.state.mood;
  life.touched('pet', { sec: 4 });
  assert.ok(life.state.bond > b0);
  assert.ok(life.state.mood > m0);
  assert.match(life.promptLine(), /недавно гладили/);
  for (let i = 0; i < 5; i++) life.touched('thrown');
  assert.ok(life.state.hurt > 0, 'много бросков — обида');
  assert.match(life.promptLine(), /голова ещё немного кружится/);
  now += 30 * 60000;
  life.tick({});
  assert.doesNotMatch(life.promptLine(), /кружится/);
});

test('привязанность растёт от разговоров и меняет тон в подсказке', () => {
  const now = new Date(2026, 11, 6, 15).getTime();
  assert.match(bondLine(0.05, now, now), /привыкаете/);
  assert.match(bondLine(0.5, now - 10 * 86400000, now), /знакомы уже 10 дн\. .*привязалась/);
  const life = new Life({ now: () => now });
  const b0 = life.state.bond;
  for (let i = 0; i < 10; i++) life.heard('привет');
  assert.ok(life.state.bond > b0);
});

// ---------- карточка манеры речи ----------

const CARD = [
  'Вот карточка:',
  '**МАНЕРА:**',
  '— говорит рублено, через «ну» и «блин»',
  'ПРИМЕРЫ:',
  '— (он пришёл) О, явился.',
  '— (похвалил) Ну да, я такая.',
  '— (погладили) Эй… ладно, ещё чуть-чуть.',
].join('\n');

test('карточка: разбор ответа модели, отказ от ответа не по образцу', () => {
  const t = ps.parse('<think>думаю</think>\n' + CARD);
  assert.match(t, /^МАНЕРА:/);
  assert.doesNotMatch(t, /\*\*|думаю|Вот карточка/);
  assert.equal(ps.parse('Извините, не могу.'), '');
  assert.equal(ps.parse('МАНЕРА: коротко\nПРИМЕРЫ:\n— раз'), '', 'мало примеров');
});

test('карточка делается один раз на характер, кладётся в подсказку и переделывается при смене характера', async () => {
  let calls = 0;
  const style = ps.createPersonaStyle({ complete: async () => (calls++, CARD), log: { warn() {} } });
  chat.usePersonaCards((s, custom) => style.cardFor(s, custom));
  try {
    const s = { persona: 'дерзкая и ленивая геймерша', name: 'Мита', lang: 'ru', mode: 'chatty', memoryEnabled: false };
    assert.equal(style.cardFor(s), '', 'сначала карточки нет — делается в фоне');
    await style.ensure(s);
    assert.equal(calls, 1);
    assert.match(chat.systemPrompt(s), /Как именно ты говоришь[\s\S]*О, явился/);
    assert.match(chat.systemPrompt(s), /прав характер/);
    assert.match(chat.systemPrompt(s), /О, явился[\s\S]*Никогда не произноси их/, 'после карточки — не повторять примеры слово в слово');
    style.cardFor(s);
    assert.equal(calls, 1, 'тот же характер — без нового запроса');
    await style.ensure({ ...s, persona: 'нежная и застенчивая' });
    assert.equal(calls, 2);
  } finally {
    chat.usePersonaCards(null);
  }
  assert.doesNotMatch(chat.systemPrompt({ persona: 'дерзкая', name: 'Мита', mode: 'chatty' }), /Как именно ты говоришь/);
});

test('карточка: ошибка модели не роняет разговор и не долбит запросами', async () => {
  let calls = 0;
  let t = 1e9;
  const style = ps.createPersonaStyle({ now: () => t, complete: async () => (calls++, Promise.reject(new Error('нет сети'))), log: { warn() {} } });
  const s = { persona: 'колючая', name: 'Мита', lang: 'ru' };
  assert.equal(await style.ensure(s), '');
  assert.equal(style.ensure(s), null, 'сразу снова не пробуем');
  t += 31 * 60000;
  await style.ensure(s);
  assert.equal(calls, 2);
});

test('характер по умолчанию карточки не требует', () => {
  const style = ps.createPersonaStyle({ complete: async () => assert.fail('не должно звать модель') });
  assert.equal(style.cardFor({ persona: 'x' }, false), '');
  assert.equal(style.ensure({ persona: '' }, true), null);
});

// ---------- смех и вздохи в голосе ----------

test('((смешок)) и ((вздох)) не видны в тексте, но попадают в речь тегами Fish Audio', () => {
  const shown = [];
  const acts = [];
  const f = new chat.ActionFilter((t) => shown.push(t), (a) => acts.push(a));
  f.push('((смешок)) Ну ты даёшь… ((вздох)) ладно. ((смеётся)) ((помахать))');
  f.end();
  assert.equal(shown.join('').replace(/\s+/g, ' ').trim(), 'Ну ты даёшь… ладно.');
  assert.deepEqual(acts, ['cue:chuckling', 'cue:sighing', 'joy', 'cue:laughing', 'wave']);
  assert.equal(chat.stripActions('((шёпотом)) секрет'), 'секрет');
});

test('подсказка про голос — только для Fish Audio', () => {
  assert.match(chat.voiceHint({ voice: 'neural:fish' }), /\(\(смешок\)\)/);
  assert.equal(chat.voiceHint({ voice: 'neural:irina', voiceUk: 'neural:uk-tetiana' }), '');
  for (const tag of Object.values(chat.VOICE_CUES)) assert.match(tag, /^[a-z]+( [a-z]+)?$/);
});

test('проактивная реплика: голосовой вариант с тегами — только для неё самой', async () => {
  const session = new chat.ChatSession();
  session.send = async () => ({ text: 'Ой, приятно.', speech: '[soft tone] Ой, приятно.' });
  const text = await session.proactive({ mode: 'chatty' }, 0, () => {}, 'touch');
  assert.equal(text, 'Ой, приятно.');
  assert.equal(session.speechFor(text), '[soft tone] Ой, приятно.');
  assert.equal(session.speechFor('другая реплика'), 'другая реплика');
});

test('задача «потрогали» требует ответа и несёт, что было', () => {
  const p = chat.proactivePrompt('chatty', 0, 'Тебя гладили по голове, секунд 4.', '', 'touch');
  assert.match(p, /потрогал/);
  assert.match(p, /секунд 4/);
  assert.doesNotMatch(p, /ПРОПУСК/);
});

test('тёплая манера и живая речь в подсказке', () => {
  const p = chat.systemPrompt({ persona: '', name: 'Тасси', mode: 'chatty' });
  assert.match(p, /Ты живая, а не программа/);
  assert.match(p, /многоточие/);
});

// ---------- облачко ----------

test('облачко над головой, в пределах экрана; длинный текст — хвост', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 };
  assert.deepEqual(place({ x: 960, y: 500 }, { w: 200, h: 60 }, area), { x: 860, y: 436, width: 200, height: 60 });
  const top = place({ x: 10, y: 20 }, { w: 200, h: 60 }, area);
  assert.equal(top.x, 4, 'у левого края');
  assert.ok(top.y >= 0, 'не уходит за верх');
  const long = clip('слово '.repeat(100));
  assert.ok(long.length <= 240 && long.startsWith('…'));
  assert.ok(readMs('коротко') >= 3000 && readMs('x'.repeat(1000)) <= 14000);
});

// ---------- служебные запросы к модели ----------

test('служебный запрос к Nemotron — без «рассуждения», иначе ответ пустой (память, карточка характера)', async () => {
  const real = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push({ url: String(url), body: JSON.parse(init.body) });
    return { ok: true, json: async () => ({ choices: [{ message: { content: 'ок' } }] }) };
  };
  try {
    const s = { provider: 'nvidia', nvidiaKey: 'test-key', nvidiaModel: 'nvidia/nemotron-3.5-super-vl-120b-a12b' };
    assert.equal(await chat.complete(s, 'система', 'вопрос'), 'ок');
    const b = sent[0].body;
    assert.deepEqual(b.chat_template_kwargs, { enable_thinking: false });
    assert.match(b.messages[0].content, /^\/no_think\n/);
    assert.equal(b.max_tokens, 800, 'память — как раньше');
    assert.equal(b.temperature, 0.1);
    await chat.complete(s, 'с', 'в', { maxTokens: 1500, temperature: 0.7 });
    assert.equal(sent[1].body.max_tokens, 1500);
    assert.equal(sent[1].body.temperature, 0.7);
    await chat.complete({ ...s, nvidiaModel: 'openai/gpt-oss-120b' }, 'с', 'в');
    assert.equal(sent[2].body.chat_template_kwargs, undefined, 'другим моделям — как было');
    assert.equal(sent[2].body.messages[0].content, 'с');
  } finally {
    globalThis.fetch = real;
  }
});

test('карточку просят с запасом токенов и живее, чем сухой JSON памяти', async () => {
  let opts = null;
  const style = ps.createPersonaStyle({ complete: async (_s, _sys, _u, o) => ((opts = o), CARD), log: { warn() {} } });
  await style.ensure({ persona: 'колючая', name: 'Мита', lang: 'ru' });
  assert.ok(opts.maxTokens >= 1200, `maxTokens ${opts?.maxTokens}`);
  assert.ok(opts.temperature > 0.3);
});

test('облачко меряется на полную ширину, даже если окно сжалось после короткой реплики', () => {
  const fs = require('fs');
  const path = require('path');
  const css = fs.readFileSync(path.join(__dirname, '../src/character/bubble.css'), 'utf8');
  const view = fs.readFileSync(path.join(__dirname, '../src/character/bubble-view.js'), 'utf8');
  assert.match(css, /body\s*\{\s*width:\s*300px;/);
  assert.match(view, /offsetWidth/, 'размер без transform: scale скрытого облачка');
  assert.doesNotMatch(view, /getBoundingClientRect/);
});

test('метка без пробелов вокруг не склеивает слова, а в начале и перед знаком — не оставляет пробела', () => {
  assert.equal(chat.stripActions('Серьёзно, гладить-то зачем?((смущённо))Вроде и приятно.'), 'Серьёзно, гладить-то зачем? Вроде и приятно.');
  assert.equal(chat.stripActions('((смешок))Привет!'), 'Привет!');
  assert.equal(chat.stripActions('Ну да((смешок)).'), 'Ну да.');
  assert.equal(chat.stripActions('Ой ((вздох)) ладно.'), 'Ой ладно.');
});

test('карточка: неудача (нет ключа или сети) не переживает перезапуск, а смена ключа снимает паузу', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tasi-card-')), 'persona-style.json');
  const s = { persona: 'колючая', name: 'Мита', lang: 'ru' };
  let calls = 0;
  const failing = ps.createPersonaStyle({ file, complete: async () => (calls++, Promise.reject(new Error('нет ключа NVIDIA'))), log: { warn() {} } });
  assert.equal(await failing.ensure(s), '');
  assert.equal(failing.ensure(s), null, 'в этот запуск полчаса не долбим');
  failing.retryNow();
  assert.equal(await failing.ensure(s), '', 'после смены ключа пробует сразу');
  assert.equal(calls, 2);
  const restarted = ps.createPersonaStyle({ file, complete: async () => CARD, log: { warn() {} } });
  assert.match(await restarted.ensure(s), /МАНЕРА/, 'после перезапуска пробует снова');
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(Object.keys(saved).sort(), ['card', 'key'], 'в файле только карточка');
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});
