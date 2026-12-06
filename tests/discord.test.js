const test = require('node:test');
const assert = require('node:assert');
const rules = require('../src/discord/rules');
const { Resampler, toDiscordPcm } = require('../src/discord/pcm');

test('токен бота: три части через точки, мусор не подходит', () => {
  assert.ok(rules.validToken(['MTIzNDU2Nzg5MDEyMzQ1Njc4OQ', 'GaBcDe', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('.')));
  assert.ok(!rules.validToken(''));
  assert.ok(!rules.validToken('nvapi-123'));
  assert.ok(!rules.validToken('просто текст'));
});

test('приглашение строится только из числового id приложения', () => {
  assert.match(rules.inviteUrl('123456789012345678'), /^https:\/\/discord\.com\/oauth2\/authorize\?client_id=123456789012345678&scope=bot&permissions=\d+$/);
  assert.strictEqual(rules.inviteUrl('123&scope=evil'), '');
  assert.strictEqual(rules.inviteUrl(''), '');
});

test('отвечает, когда упомянули, ответили ей или позвали по имени', () => {
  assert.strictEqual(rules.forHer({ text: '@Тасси привет', mentioned: true, botName: 'Тасси', name: 'Тасси' }), 'привет');
  assert.strictEqual(rules.forHer({ text: 'а ты что думаешь?', replyToHer: true, name: 'Тасси' }), 'а ты что думаешь?');
  assert.ok(rules.forHer({ text: 'Тасси, как дела?', name: 'Тасси' }));
  assert.strictEqual(rules.forHer({ text: 'пацаны, го в доту', name: 'Тасси' }), null);
  assert.strictEqual(rules.forHer({ text: '@Тасси', mentioned: true, botName: 'Тасси', name: 'Тасси' }), null);
});

test('зайти и выйти из голосового по просьбе', () => {
  assert.strictEqual(rules.voiceIntent('зайди в голосовой'), 'join');
  assert.strictEqual(rules.voiceIntent('Тасси, подключись к нам в войс'), 'join');
  assert.strictEqual(rules.voiceIntent('выйди из голосового'), 'leave');
  assert.strictEqual(rules.voiceIntent('Тасси, уходи'), 'leave');
  assert.strictEqual(rules.voiceIntent('какой у тебя голос?'), null);
  assert.strictEqual(rules.voiceIntent('зайди на сайт и посмотри погоду'), null);
});

test('длинный ответ режется на сообщения не длиннее предела', () => {
  const text = Array.from({ length: 80 }, (_, i) => `Предложение номер ${i} довольно длинное.`).join(' ');
  const parts = rules.splitReply(text, 300);
  assert.ok(parts.length > 1);
  assert.ok(parts.every((p) => p.length <= 300 && p.length > 0));
  assert.strictEqual(parts.join(' ').replace(/\s+/g, ' '), text);
  assert.deepStrictEqual(rules.splitReply('коротко'), ['коротко']);
  assert.deepStrictEqual(rules.splitReply('  '), []);
});

test('в истории видно, кто сказал, ник не ломает формат', () => {
  assert.strictEqual(rules.lineFor('Аня', 'привет'), 'Аня: привет');
  assert.strictEqual(rules.lineFor('Злой:\nник', 'hi'), 'Злой ник: hi');
  assert.strictEqual(rules.lineFor('', 'hi'), 'кто-то: hi');
});

test('в Discord выключены компьютер, экран и личная память', () => {
  const s = rules.discordSettings({ name: 'Тасси', pcEnabled: true, seeEnabled: true, memoryEnabled: true, memory: 'секрет', seenLog: 'экран' }, 'сервер');
  assert.strictEqual(s.pcEnabled, false);
  assert.strictEqual(s.seeEnabled, false);
  assert.strictEqual(s.memoryEnabled, false);
  assert.strictEqual(s.memory, '');
  assert.strictEqual(s.seenLog, '');
  assert.match(s.placeHint, /Discord/);
  assert.strictEqual(s.name, 'Тасси');
});

test('голос: нейросетевой из настроек, голос Windows заменяется своим', () => {
  assert.strictEqual(rules.voiceFor({ voice: 'neural:fish' }, 'ru'), 'fish');
  assert.strictEqual(rules.voiceFor({ voice: 'Microsoft Irina' }, 'ru'), 'irina');
  assert.strictEqual(rules.voiceFor({ voiceUk: 'neural:uk-lada' }, 'uk'), 'uk-lada');
  assert.strictEqual(rules.voiceFor({}, 'uk'), 'uk-tetiana');
});

test('ограничитель: не больше лимита в минуту, потом снова можно', () => {
  let t = 0;
  const lim = rules.createLimiter(2, 60000, () => t);
  assert.ok(lim.take());
  assert.ok(lim.take());
  assert.ok(!lim.take());
  t = 60001;
  assert.ok(lim.take());
});

test('звук: 24 кГц моно превращается в 48 кГц стерео 16 бит', () => {
  const sr = 24000;
  const samples = Float32Array.from({ length: sr }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / sr) * 0.5);
  const pcm = toDiscordPcm(samples, sr);
  const frames = pcm.length / 4;
  assert.ok(Math.abs(frames - 48000) <= 2, `кадров ${frames}`);
  for (let i = 0; i < 200; i++) assert.strictEqual(pcm.readInt16LE(i * 4), pcm.readInt16LE(i * 4 + 2));
  let peak = 0;
  for (let i = 0; i < frames; i++) peak = Math.max(peak, Math.abs(pcm.readInt16LE(i * 4)));
  assert.ok(peak > 15000 && peak <= 16384, `пик ${peak}`);
});

test('звук по кускам стыкуется так же, как целиком', () => {
  const sr = 44100;
  const samples = Float32Array.from({ length: 10000 }, (_, i) => Math.sin(i / 7) * 0.8);
  const whole = toDiscordPcm(samples, sr);
  const r = new Resampler(sr);
  const parts = [];
  for (let i = 0; i < samples.length; i += 1234) parts.push(r.push(samples.subarray(i, i + 1234)));
  const joined = Buffer.concat(parts);
  assert.ok(Math.abs(joined.length - whole.length) <= 8);
  const n = Math.min(joined.length, whole.length) / 2;
  for (let i = 0; i < n; i++) assert.ok(Math.abs(joined.readInt16LE(i * 2) - whole.readInt16LE(i * 2)) <= 2, `отсчёт ${i}`);
});

test('звук: громкость обрезается, пустой кусок и неверная частота', () => {
  const pcm = toDiscordPcm([2, -2], 48000);
  assert.strictEqual(pcm.readInt16LE(0), 32767);
  assert.strictEqual(new Resampler(48000).push([]).length, 0);
  assert.throws(() => new Resampler(0));
});

// ---- слух в голосовом канале ----
const { toSttAudio, discordSeconds } = require('../src/discord/pcm');

test('голос из Discord: 48 кГц стерео → 16 кГц моно для распознавания', () => {
  const frames = 48000; // одна секунда
  const buf = Buffer.alloc(frames * 4);
  for (let i = 0; i < frames; i++) {
    const v = Math.round(Math.sin((2 * Math.PI * 300 * i) / 48000) * 16000);
    buf.writeInt16LE(v, i * 4);
    buf.writeInt16LE(v, i * 4 + 2);
  }
  const audio = toSttAudio(buf);
  assert.strictEqual(audio.length, 16000);
  assert.ok(Math.abs(discordSeconds(buf.length) - 1) < 1e-9);
  const peak = audio.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
  assert.ok(peak > 0.45 && peak < 0.5, `пик ${peak}`);
  assert.strictEqual(toSttAudio(Buffer.alloc(7)).length, 0);
});

test('журнал услышанного: последние реплики, старые забываются', () => {
  let t = 0;
  const log = rules.createHeardLog({ max: 3, maxAgeMs: 1000, now: () => t });
  log.add('Аня', 'раз');
  log.add('Миша', 'два');
  log.add('Аня', '  ');
  assert.strictEqual(log.text(), 'Аня: раз\nМиша: два');
  assert.strictEqual(log.text(1), 'Аня: раз');
  log.add('Миша', 'три');
  log.add('Аня', 'четыре');
  assert.strictEqual(log.text(), 'Миша: два\nМиша: три\nАня: четыре');
  t = 5000;
  assert.strictEqual(log.text(), '');
  log.add('Аня', 'снова');
  log.clear();
  assert.strictEqual(log.text(), '');
});

test('подсказка для голосового: ответ вслух и фон разговора', () => {
  const s = rules.discordSettings({ name: 'Мита' }, 'сервер', { heard: 'Аня: го в доту', voice: true });
  assert.match(s.placeHint, /прозвучит там вслух/);
  assert.match(s.placeHint, /Аня: го в доту/);
  assert.doesNotMatch(rules.discordSettings({}, 'сервер').placeHint, /голосовом канале говорили/);
});

// ---- уши: фразы по детектору речи ----
const { EventEmitter } = require('node:events');
const { startEars } = require('../src/discord/ears');

// Поддельный детектор: «речь» — кадр с ненулевым звуком, конец фразы — первый тихий кадр после речи.
function fakeVad() {
  let cur = [];
  const ready = [];
  return {
    acceptWaveform(a) {
      if (a.some((x) => Math.abs(x) > 0.1)) cur.push(...a);
      else if (cur.length) (ready.push(cur), (cur = []));
    },
    isEmpty: () => !ready.length,
    front: () => ({ samples: ready[0] }),
    pop: () => ready.shift(),
    flush() {
      if (cur.length) (ready.push(cur), (cur = []));
    },
    reset() {
      cur = [];
    },
  };
}
// Поддельный декодер: «пакет» — один байт громкости; 'bad' — испорченный пакет.
const fakeDecoder = () => ({
  decode(p) {
    if (p === 'bad') throw new Error('Decode error: Invalid packet');
    const buf = Buffer.alloc(960 * 4);
    for (let i = 0; i < 960; i++) (buf.writeInt16LE(p * 1000, i * 4), buf.writeInt16LE(p * 1000, i * 4 + 2));
    return buf;
  },
  delete() {},
});
function fakeConn() {
  const speaking = new EventEmitter();
  speaking.users = new Map();
  const streams = new Map();
  return {
    streams,
    receiver: {
      speaking,
      subscribe(id) {
        const s = new EventEmitter();
        s.destroy = () => s.emit('close');
        streams.set(id, s);
        return s;
      },
    },
  };
}

test('уши: фраза кончается по паузе, даже если звук идёт без перерыва; испорченный пакет не обрывает её', () => {
  const conn = fakeConn();
  const guild = { members: { cache: new Map([['bot', { user: { bot: true } }]]) } };
  const got = [];
  const ears = startEars(conn, guild, (id, audio, sec) => got.push({ id, n: audio.length, sec }), { makeVad: fakeVad, makeDecoder: fakeDecoder });
  conn.receiver.speaking.emit('start', 'bot');
  assert.ok(!conn.streams.has('bot'), 'бота не слушает');
  conn.receiver.speaking.emit('start', 'u1');
  const s = conn.streams.get('u1');
  for (const p of [9, 9, 'bad', 9, 0, 0, 0]) s.emit('data', p); // поток не закрывается — шум идёт дальше
  assert.strictEqual(got.length, 1, 'фраза пришла до конца потока');
  assert.strictEqual(got[0].n, 320 * 3, 'три хороших кадра по 20 мс');
  assert.strictEqual(ears.stats.badPackets, 1);
  s.emit('data', 9);
  s.emit('end'); // Discord замолчал посреди слова — хвост дочитывается
  assert.strictEqual(got.length, 2);
  ears.stop();
  conn.receiver.speaking.emit('start', 'u1');
  assert.strictEqual(got.length, 2, 'после выхода не слушает');
});

test('ответ голосом: первая фраза сразу, остальное одним куском в конце', () => {
  const parts = [];
  const sp = rules.createSpeechSplitter((p) => parts.push(p));
  for (const d of ['При', 'вет! ', 'Щас гляну', ' погоду. В Кие', 'ве минус шесть. ', 'Одевайся теплее!']) sp.push(d);
  assert.deepStrictEqual(parts, ['Привет! Щас гляну погоду.']);
  sp.end();
  assert.deepStrictEqual(parts, ['Привет! Щас гляну погоду.', 'В Киеве минус шесть. Одевайся теплее!']);
  const one = [];
  const sp2 = rules.createSpeechSplitter((p) => one.push(p));
  sp2.push('Короткий ответ без точки');
  sp2.end();
  assert.deepStrictEqual(one, ['Короткий ответ без точки']);
  const none = [];
  const sp3 = rules.createSpeechSplitter((p) => none.push(p));
  sp3.end();
  assert.deepStrictEqual(none, []);
});

test('уши: ошибка детектора речи не роняет приложение, выход всё равно проходит', () => {
  const conn = fakeConn();
  const broken = () => ({ ...fakeVad(), acceptWaveform() { throw new Error('native boom'); }, flush() { throw new Error('flush boom'); }, reset() { throw new Error('reset boom'); } });
  const warn = console.warn;
  console.warn = () => {};
  try {
    const ears = startEars(conn, { members: { cache: new Map() } }, () => {}, { makeVad: broken, makeDecoder: fakeDecoder });
    conn.receiver.speaking.emit('start', 'u1');
    const s = conn.streams.get('u1');
    assert.doesNotThrow(() => s.emit('data', 9));
    assert.doesNotThrow(() => s.emit('end'));
    assert.ok(ears.stats.errors >= 2);
    conn.receiver.speaking.emit('start', 'u2');
    assert.doesNotThrow(() => ears.stop());
  } finally {
    console.warn = warn;
  }
});

test('голосовой: заранее говорит, почему не зайдёт, вместо 20 с ожидания', () => {
  const perms = (...has) => ({ has: (p) => has.includes(p) });
  const ch = (extra = {}) => ({ name: 'Rust', members: { size: 3 }, userLimit: 0, full: false, ...extra });
  assert.deepStrictEqual(rules.voiceRefusal(ch(), perms('ViewChannel', 'Connect', 'Speak')), ['', '']);
  assert.deepStrictEqual(rules.voiceRefusal(ch(), null), ['', '']);
  // Подключаться можно, а видеть канал нельзя — Discord молча не пускает (так и было на большом сервере).
  const [code, text] = rules.voiceRefusal(ch(), perms('Connect', 'Speak'));
  assert.strictEqual(code, 'нет права заходить');
  assert.match(text, /«Rust»/);
  assert.strictEqual(rules.voiceRefusal(ch(), perms('ViewChannel', 'Connect'))[0], 'нет права говорить');
  const full = ch({ full: true, userLimit: 3 });
  assert.strictEqual(rules.voiceRefusal(full, perms('ViewChannel', 'Connect', 'Speak'))[0], 'нет мест');
  assert.strictEqual(rules.voiceRefusal(full, perms('ViewChannel', 'Connect', 'Speak', 'MoveMembers'))[0], '');
});

test('без имени: модель может промолчать, обрывки не считаются речью', () => {
  for (const t of ['[skip]', ' [SKIP]. ', 'skip', '[skip]…']) assert.ok(rules.isSkip(t), t);
  for (const t of ['', 'Привет! [skip]', 'Скипнем это', 'пропусти']) assert.ok(!rules.isSkip(t), t);
  assert.ok(rules.worthHearing('ну и что дальше'));
  assert.ok(rules.worthHearing('Погода'));
  assert.ok(!rules.worthHearing('ага'));
  assert.ok(!rules.worthHearing('... 123'));
});

test('подсказка: контекст чата и разрешение промолчать только для реплик без имени', () => {
  const plain = rules.placeHint('сервер «X»', {});
  assert.ok(!plain.includes(rules.SKIP));
  const maybe = rules.placeHint('сервер «X»', { chat: 'Аня: кто играет вечером?', optional: true });
  assert.ok(maybe.includes(rules.SKIP));
  assert.ok(maybe.includes('Аня: кто играет вечером?'));
  const heard = rules.placeHint('', { heard: 'Боря: я в лобби', voice: true });
  assert.ok(heard.includes('Боря: я в лобби'));
  assert.ok(!heard.includes('отвечай только на то, что спросили тебя'));
});

test('метка молчания вместе с ответом вырезается, обычный текст не трогаем', () => {
  assert.strictEqual(rules.stripSkip('[skip]' + String.fromCharCode(10) + 'Понял, понял.'), 'Понял, понял.');
  assert.strictEqual(rules.stripSkip('Ага [ SKIP ] ладно'), 'Ага  ладно');
  assert.strictEqual(rules.stripSkip('[skip]'), '');
  assert.strictEqual(rules.stripSkip('Let us skip it'), 'Let us skip it');
  assert.strictEqual(rules.stripSkip(null), '');
});

test('подсказка: когда к ней обратились — ответить обязательно', () => {
  assert.ok(rules.placeHint('', {}).includes('ответь обязательно'));
  assert.ok(!rules.placeHint('', { optional: true }).includes('ответь обязательно'));
});

test('без имени: «промолчать» узнаётся и с «мяу» кошкодевочки, а настоящий ответ — нет', () => {
  for (const t of ['[skip], мяу', '[skip]~ ня!', 'skip мур']) assert.ok(rules.isSkip(t), t);
  for (const t of ['Ага, мяу', 'Let us skip it', '[skip] меня тоже позовите']) assert.ok(!rules.isSkip(t), t);
});

test('без имени: слушает 5–10 с, отвечает на последнюю реплику; по имени — отмена, старое не отдаёт', () => {
  let clock = 0;
  const timers = [];
  const fired = [];
  const chimes = rules.createChimes({
    onFire: (key) => fired.push([key, chimes.take(key)]),
    random: () => 0.5,
    now: () => clock,
    setTimer: (fn, ms) => {
      const t = { fn, at: clock + ms, off: false };
      timers.push(t);
      return t;
    },
    clearTimer: (t) => t && (t.off = true),
  });
  const tick = (ms) => {
    clock += ms;
    for (const t of timers) if (!t.off && !t.done && t.at <= clock) (t.done = true), t.fn();
  };
  chimes.offer('v', 'первая');
  tick(3000);
  chimes.offer('v', 'вторая'); // пока слушает — заменяет, таймер не сдвигается
  tick(4000); // 7 с, а слушает 5 + 0.5 * 5 = 7.5 с — ещё не решает
  assert.deepStrictEqual(fired, []);
  tick(600);
  assert.deepStrictEqual(fired, [['v', 'вторая']]);
  // По имени позвали, пока слушала, — ничего «своего» не скажет.
  chimes.offer('v', 'третья');
  chimes.cancel('v');
  tick(20000);
  assert.strictEqual(fired.length, 1);
  // Реплика долго ждала в очереди за другим ответом — не отдаём.
  chimes.offer('v', 'четвёртая');
  clock += 30000;
  assert.strictEqual(chimes.take('v'), null);
  chimes.clear();
  assert.ok(!chimes.waiting('v'));
});

test('голосовой: «нет мест» не говорит, если она уже в этом канале', () => {
  const perms = { has: (p) => ['ViewChannel', 'Connect', 'Speak'].includes(p) };
  const full = { name: 'Rust', userLimit: 2, full: true, members: { size: 2, has: (id) => id === 'me' } };
  assert.strictEqual(rules.voiceRefusal(full, perms, 'me')[0], '');
  assert.strictEqual(rules.voiceRefusal(full, perms, 'other')[0], 'нет мест');
});
