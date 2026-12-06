// Компаньон в Discord: бот отвечает в текстовых каналах, когда его зовут, и по просьбе заходит
// в голосовой канал: слышит, что там говорят (src/discord/ears.js, распознавание на этом компьютере),
// отвечает, когда её зовут по имени, и говорит ответы своим голосом.
// Работает в главном процессе. Токен бота хранится зашифрованным вместе с ключами (settings.js).
const { PassThrough } = require('stream');
const { ChatSession } = require('../talk/chat');
const tts = require('../voice/tts');
const { Resampler, toDiscordPcm } = require('./pcm');
const rules = require('./rules');
const { startEars } = require('./ears');
const log = require('../core/log');

const LOGIN_TIMEOUT_MS = 30000;
const VOICE_READY_MS = 20000;
const SPEECH_MAX_MS = 180000; // одна реплика вслух дольше трёх минут не бывает: дальше считаем, что зависло
const MAX_MISSED_FRAMES = 250; // ~5 с тишины в потоке Fish, прежде чем плеер сочтёт звук законченным
const MAX_STT_PENDING = 3; // фраз в очереди на распознавание; если говорят быстрее, лишние пропускаем

// hear(audio 16 кГц) → текст: распознавание речи приложения (src/voice/stt.js), подключается в main.js.
let deps = { settings: () => ({}), onStatus: () => {}, hear: async () => '', warm: () => {} };

// Замеры голосового канала в журнал (только время и длина, без слов: речь людей на диск не пишем).
const note = (text) => log.write('INFO', `discord: ${text}`);
const since = (t) => `${((Date.now() - t) / 1000).toFixed(1)} с`;
let client = null;
let token = '';
let status = { state: 'off' };
const sessions = new Map(); // id канала → ChatSession (своя история у каждого канала)
const queues = new Map(); // id канала → цепочка ответов (по одному за раз)
let limiter = rules.createLimiter();
// Реплики без обращения по имени: она видит весь разговор и сама решает, вступить ли (модель может промолчать).
const CONVO_MS = 90000; // в текстовом канале после её ответа столько продолжают разговор без имени
const CHAT_LOGS_MAX = 100; // у скольких текстовых каналов помним недавний разговор (только в памяти)
const OPTIONAL_PER_MINUTE = 12; // о скольких репликах без имени в минуту спрашиваем модель (каждая — запрос)
const chatLogs = new Map(); // id текстового канала → недавние сообщения
const talkedAt = new Map(); // id канала → когда она там последний раз отвечала
// Реплики без имени: слушает разговор 5–10 с, потом решает, сказать ли что-то самой (см. rules.createChimes).
const chimes = rules.createChimes({
  onFire: (key) =>
    enqueue(key, async () => {
      const run = chimes.take(key);
      if (!run) return;
      if (!optionalLimiter.take()) return note('реплика без имени пропущена: много за минуту');
      await run();
    }),
});
let optionalLimiter = rules.createLimiter(OPTIONAL_PER_MINUTE);
let voice = null; // { guildId, channelId, conn, player, chain }

// Библиотеки Discord грузим, только когда Discord включён: остальным это время запуска не нужно.
const lib = () => require('discord.js');
const voiceLib = () => require('@discordjs/voice');

function init(d) {
  deps = { ...deps, ...d };
}

function setStatus(next) {
  status = next;
  try {
    deps.onStatus(status);
  } catch (err) {
    console.warn('discord: onStatus', err?.message || err);
  }
}

function getStatus() {
  return status;
}

// Включить, выключить или переподключить по текущим настройкам. Вызовы идут строго по очереди:
// иначе два быстрых сохранения настроек могли бы запустить двух ботов сразу.
let syncing = Promise.resolve();
function sync(s) {
  const run = syncing.then(() => syncNow(s));
  syncing = run.catch(() => {});
  return run;
}

async function syncNow(s) {
  const want = s.discordEnabled ? String(s.discordToken || '').trim() : '';
  if (!want) {
    if (client) await stop();
    if (status.state !== 'off') setStatus({ state: 'off' });
    return;
  }
  if (client && want === token) return;
  if (client) await stop();
  if (!rules.validToken(want)) {
    setStatus({ state: 'error', error: 'Это не похоже на токен бота. Скопируйте его на вкладке Bot → Reset Token.' });
    return;
  }
  start(want);
}

function start(tok) {
  const { Client, GatewayIntentBits, Events } = lib();
  token = tok;
  limiter = rules.createLimiter();
  optionalLimiter = rules.createLimiter(OPTIONAL_PER_MINUTE);
  const c = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildVoiceStates,
    ],
  });
  client = c;
  setStatus({ state: 'connecting' });
  const guildsChanged = () => client === c && status.state === 'ready' && setStatus({ ...status, guilds: c.guilds.cache.size });
  c.once(Events.ClientReady, () => {
    if (client !== c) return;
    setStatus({
      state: 'ready',
      tag: c.user.tag,
      guilds: c.guilds.cache.size,
      invite: rules.inviteUrl(c.application?.id || c.user.id),
    });
  });
  c.on(Events.GuildCreate, guildsChanged);
  c.on(Events.GuildDelete, guildsChanged);
  c.on(Events.MessageCreate, (msg) => {
    if (client !== c) return;
    onMessage(c, msg).catch((err) => console.warn('discord: сообщение', err?.message || err));
  });
  c.on(Events.Error, (err) => console.warn('discord:', err?.message || err));
  const timer = setTimeout(() => {
    if (client === c && status.state === 'connecting') {
      setStatus({ state: 'error', error: 'Discord не ответил за 30 секунд. Проверьте интернет.' });
    }
  }, LOGIN_TIMEOUT_MS);
  c.login(tok)
    .catch((err) => {
      if (client !== c) return;
      setStatus({ state: 'error', error: loginError(err) });
      stop().catch(() => {});
    })
    .finally(() => clearTimeout(timer));
}

function loginError(err) {
  const m = String(err?.message || err || '');
  if (/disallowed intents/i.test(m)) {
    return 'Включите «Message Content Intent» в Discord Developer Portal (вкладка Bot → Privileged Gateway Intents) и сохраните.';
  }
  if (err?.code === 'TokenInvalid' || /invalid token|401/i.test(m)) return 'Discord не принял токен. Сбросьте его (Bot → Reset Token) и вставьте новый.';
  if (/ENOTFOUND|ECONN|fetch failed|network/i.test(m)) return 'Нет связи с Discord. Проверьте интернет.';
  return `Не удалось подключиться к Discord: ${m.slice(0, 200)}`;
}

async function stop() {
  const c = client;
  client = null;
  token = '';
  leaveVoice();
  for (const session of sessions.values()) session.stop();
  sessions.clear();
  queues.clear();
  chatLogs.clear();
  talkedAt.clear();
  chimes.clear();
  if (!c) return;
  try {
    await c.destroy();
  } catch (err) {
    console.warn('discord: destroy', err?.message || err);
  }
}

async function onMessage(c, msg) {
  if (msg.author?.bot || !msg.guild || !c.user) return;
  const s = deps.settings();
  const replyToHer = Boolean(msg.reference?.messageId) && msg.mentions?.repliedUser?.id === c.user.id;
  const mentioned = Boolean(msg.mentions?.users?.has(c.user.id));
  const botName = msg.guild.members.me?.displayName || c.user.username;
  const text = rules.forHer({ text: msg.cleanContent, mentioned, replyToHer, botName, name: s.name });
  // Весь разговор в канале она помнит (в памяти, недолго), чтобы понимать контекст, даже когда зовут не её.
  const chat = chatLogFor(msg.channelId);
  const before = chat.text();
  const plain = rules.forHer({ text: msg.cleanContent, mentioned: true, botName }) || '';
  chat.add(msg.member?.displayName || msg.author.username, plain);
  if (!text) {
    // Не к ней по имени, но она только что разговаривала в этом канале: может ответить сама, если это ей.
    // Сообщение явно другому человеку (упомянули его или ответили ему) — не к ней, модель не спрашиваем.
    const toOther = (msg.mentions?.users?.size || 0) > 0 || Boolean(msg.reference?.messageId);
    if (s.discordChime !== false && !toOther && Date.now() - (talkedAt.get(msg.channelId) || 0) < CONVO_MS && rules.worthHearing(plain)) {
      offerOptional(msg.channelId, () => answer(c, msg, plain, deps.settings(), { chat: before, optional: true }));
    }
    return;
  }
  cancelOptional(msg.channelId); // к ней обратились прямо — отвечает сразу, а «вставить своё» уже не нужно

  const intent = rules.voiceIntent(text);
  if (intent === 'leave' && voice?.guildId === msg.guild.id) return leaveFor(msg);
  if (!limiter.take()) {
    await msg.react('⏳').catch(() => {});
    return;
  }
  if (intent === 'join') return joinFor(msg);
  enqueue(msg.channelId, () => answer(c, msg, text, s, { chat: before }));
}

function chatLogFor(id) {
  let chat = chatLogs.get(id);
  if (chat) chatLogs.delete(id); // в конец: давно молчащие каналы забываются первыми
  else chat = rules.createHeardLog();
  chatLogs.set(id, chat);
  if (chatLogs.size > CHAT_LOGS_MAX) {
    const oldest = chatLogs.keys().next().value;
    chatLogs.delete(oldest);
    talkedAt.delete(oldest);
  }
  return chat;
}

const offerOptional = (key, job) => chimes.offer(key, job);
const cancelOptional = (key) => chimes.cancel(key); // к ней обратились по имени или она ушла из канала

// Модель решила промолчать: эту реплику и пустой ответ из истории убираем, чтобы не копились.
function silent(session, mark, reply) {
  if (!rules.isSkip(reply)) return false;
  session.messages.splice(mark);
  return true;
}

// Ответы в одном канале идут по одному: следующий ждёт, пока допишется прошлый.
function enqueue(key, job) {
  const prev = queues.get(key) || Promise.resolve();
  const run = prev.then(job).catch((err) => console.warn('discord: ответ', err?.message || err));
  queues.set(key, run);
  run.finally(() => queues.get(key) === run && queues.delete(key));
}

const sessionFor = (key) => {
  const session = sessions.get(key) || new ChatSession();
  sessions.set(key, session);
  return session;
};

const quiet = (content) => ({ content, allowedMentions: { parse: [], repliedUser: false } });

async function answer(c, msg, text, s, { chat = '', optional: maybe = false, retried = false } = {}) {
  if (client !== c) return;
  const session = sessionFor(msg.channelId);
  const mark = session.messages.length;
  const started = Date.now();
  const nick = msg.member?.displayName || msg.author.username;
  const where = `сервер «${msg.guild.name}», канал #${msg.channel?.name || ''}`;
  // Что говорили в голосовом — только в том текстовом канале, откуда её туда позвали: в других каналах
  // сервера могут быть люди, которым этот разговор не слышен.
  const heard = voice?.heard && voice.textChannel?.id === msg.channelId ? voice.heard.text() : '';
  if (!maybe) msg.channel.sendTyping?.().catch(() => {}); // без имени «печатает…» не показываем: может и промолчать
  const res = await session.send(rules.discordSettings(s, where, { heard, chat, optional: maybe }), rules.lineFor(nick, text), () => {}, () => {}, () => {}, null);
  if (client !== c) return;
  const raw = String(res?.text || '').trim();
  if (maybe) {
    const quietly = !raw || silent(session, mark, raw);
    note(`чат без имени: ${quietly ? 'промолчала' : 'ответила'} за ${since(started)}`);
    if (quietly) return;
  }
  // К ней обратились, а модель всё равно «промолчала»: так нельзя — один раз спрашиваем заново.
  if (!maybe && silent(session, mark, raw)) {
    note(`чат: обратились, а модель промолчала${retried ? ' и второй раз' : ', спрашиваю ещё раз'}`);
    if (!retried) await answer(c, msg, text, s, { chat, retried: true });
    return;
  }
  const reply = rules.stripSkip(raw); // метка молчания вместе с ответом — в чат её не пускаем
  if (!reply) {
    if (!res?.aborted) await msg.reply(quiet('Не получилось ответить, попробуйте ещё раз чуть позже.')).catch(() => {});
    return;
  }
  const parts = rules.splitReply(reply);
  await msg.reply(quiet(parts[0]));
  for (const part of parts.slice(1)) await msg.channel.send(quiet(part));
  talkedAt.set(msg.channelId, Date.now());
  // Пока она отвечает голосом в канале (первая фраза уже звучит), ответ из чата вслух не вклиниваем.
  if (voice?.guildId === msg.guild.id && !voice.replying) say(reply);
}

// ---- голосовой канал ----

async function joinFor(msg) {
  const channel = msg.member?.voice?.channel;
  const replyText = (content) => msg.reply(quiet(content)).catch(() => {});
  if (!channel) return replyText('Сначала зайди в голосовой канал сам, и я приду туда же.');
  const me = channel.guild.members.me;
  const perms = me ? channel.permissionsFor(me) : null;
  // Без этих проверок Discord просто молчит в ответ на заход, и мы 20 с ждём впустую.
  const [code, why] = rules.voiceRefusal(channel, perms, me?.id);
  note(`захожу в голосовой: людей ${channel.members.size}${channel.userLimit ? `/${channel.userLimit}` : ''}, регион ${channel.rtcRegion || 'авто'}${code ? `, отказ: ${code}` : ''}`);
  if (why) return replyText(why);
  const s = deps.settings();
  const listen = s.discordListen !== false;
  const chime = s.discordChime !== false;
  const name = s.name || 'компаньон';
  let mine = null;
  try {
    mine = await joinVoice(channel, msg.channel, listen);
    // Слышит канал — сразу честно говорим об этом и текстом, и вслух.
    await replyText(
      listen
        ? `Захожу в «${channel.name}»! Предупреждаю: я слышу, что говорят в канале. Речь распознаётся на компьютере моего хозяина и никуда не записывается, а текст разговора я отправляю ИИ, чтобы отвечать. Когда зовут по имени («${name}, …») — отвечаю всегда${chime ? ', а иногда и сама вступаю в разговор' : ''}.`
        : `Захожу в «${channel.name}»! Я только говорю, а слушать голосовой канал мне выключили, так что пишите мне сюда.`
    );
    say(listen ? `Привет всем! Я ${name}. Предупреждаю: я слышу, что вы говорите. ${chime ? 'Могу и сама влезть в разговор, а' : 'Зовите меня по имени, а'} если позовёте по имени — отвечу точно.` : `Привет всем! Я ${name}.`);
  } catch (err) {
    console.warn('discord: голосовой канал', err?.message || err);
    if (mine) leaveVoice(mine); // не удалось зайти — joinVoice уже закрыл своё подключение, чужое не трогаем
    await replyText('Не получилось зайти в голосовой канал, попробуй ещё раз.');
  }
}

async function leaveFor(msg) {
  leaveVoice();
  await msg.reply(quiet('Выхожу из голосового. Пока!')).catch(() => {});
}

async function joinVoice(channel, textChannel, listen) {
  const { joinVoiceChannel, createAudioPlayer, entersState, VoiceConnectionStatus, NoSubscriberBehavior } = voiceLib();
  leaveVoice();
  const conn = joinVoiceChannel({
    channelId: channel.id,
    guildId: channel.guild.id,
    adapterCreator: channel.guild.voiceAdapterCreator,
    selfDeaf: !listen, // не слушает — Discord и люди в канале видят значок «звук выключен»
    selfMute: false,
  });
  const player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Pause, maxMissedFrames: MAX_MISSED_FRAMES } });
  player.on('error', (err) => console.warn('discord: плеер', err?.message || err));
  conn.subscribe(player);
  const mine = {
    guildId: channel.guild.id,
    guild: channel.guild,
    channelId: channel.id,
    channelName: channel.name,
    textChannel,
    conn,
    player,
    chain: Promise.resolve(), // очередь речи
    pending: 0,
    abort: new AbortController(),
    heard: rules.createHeardLog(), // что говорили в канале (только в памяти)
    stt: Promise.resolve(), // очередь распознавания
    sttPending: 0,
    ears: null,
  };
  voice = mine;
  // Этапы подключения — в журнал: если зависнет, видно на каком (без токенов и адресов).
  const started = Date.now();
  conn.on('stateChange', (a, b) => {
    if (a.status === b.status) return;
    const why = b.reason !== undefined ? ` (причина ${b.reason}${b.closeCode ? `, код ${b.closeCode}` : ''})` : '';
    note(`голос: ${a.status} → ${b.status}${why} за ${since(started)}`);
  });
  // Ошибка сети в звонке (пропал интернет) — без этого обработчика она уронила бы всё приложение.
  conn.on('error', (err) => {
    console.warn('discord: связь в голосовом', err?.message || err);
    if (voice === mine) leaveVoice(mine);
  });
  conn.on(VoiceConnectionStatus.Disconnected, async () => {
    // Переезд в другой канал или короткий обрыв: ждём переподключения, иначе выходим.
    try {
      await Promise.race([
        entersState(conn, VoiceConnectionStatus.Signalling, 5000),
        entersState(conn, VoiceConnectionStatus.Connecting, 5000),
      ]);
    } catch {
      if (voice === mine) leaveVoice(mine);
    }
  });
  try {
    await entersState(conn, VoiceConnectionStatus.Ready, VOICE_READY_MS);
  } catch (err) {
    leaveVoice(mine); // своё подключение закрываем всегда, даже если его уже сменило другое
    throw err;
  }
  if (listen && voice === mine) {
    deps.warm(); // распознавание речи загружается заранее, иначе первая фраза ждала бы лишнюю секунду
    mine.ears = startEars(conn, channel.guild, (userId, audio, seconds) => phraseHeard(mine, userId, audio, seconds));
  }
  return mine;
}

// ---- слух в голосовом канале ----

// Фразу участника распознаём по очереди (не больше MAX_STT_PENDING ждут), потом решаем, к ней ли обращались.
function phraseHeard(v, userId, audio, seconds) {
  const endAt = Date.now(); // человек только что договорил: отсюда считаем, сколько он ждёт ответа
  if (voice !== v) return;
  if (v.sttPending >= MAX_STT_PENDING) return note(`фраза ${seconds.toFixed(1)} с пропущена: очередь распознавания занята`);
  v.sttPending++;
  v.stt = v.stt
    .then(async () => {
      if (voice !== v) return;
      const text = String((await deps.hear(audio)) || '').trim();
      if (!text || voice !== v) return note(`фраза ${seconds.toFixed(1)} с: слов не разобрано (${since(endAt)})`);
      const member = v.guild.members.cache.get(userId) || (await v.guild.members.fetch(userId).catch(() => null));
      if (member?.user?.bot) return;
      voicePhrase(v, member?.displayName || member?.user?.username || 'кто-то', text, { endAt, seconds });
    })
    .catch((err) => console.warn('discord: распознавание', err?.message || err))
    .finally(() => v.sttPending--);
}

function voicePhrase(v, nick, text, t = { endAt: Date.now(), seconds: 0 }) {
  const before = v.heard.text(); // фон разговора до этой фразы: сама фраза уйдёт в чат отдельно
  v.heard.add(nick, text);
  const s = deps.settings();
  const said = rules.forHer({ text, name: s.name });
  note(`фраза ${t.seconds.toFixed(1)} с распознана за ${since(t.endAt)}, ${said ? 'обращаются к ней' : 'без имени'}`);
  const key = `voice:${v.channelId}`;
  if (!said) {
    // По имени не звали: в звонке она участник разговора и сама решает, ответить ли (модель может промолчать).
    if (s.discordChime !== false && rules.worthHearing(text)) offerOptional(key, () => answerVoice(v, nick, text, deps.settings(), heardBefore(v, nick, text), { endAt: Date.now(), seconds: t.seconds }, true));
    return;
  }
  cancelOptional(key);
  if (rules.voiceIntent(said) === 'leave') {
    v.textChannel?.send(quiet('Выхожу из голосового. Пока!')).catch(() => {});
    leaveVoice(v);
    return;
  }
  if (!limiter.take()) return note('ответ пропущен: больше 12 ответов в минуту');
  enqueue(key, () => answerVoice(v, nick, said, s, before, t));
}

// Что говорили в звонке до этой реплики (сама реплика уйдёт в чат отдельно).
function heardBefore(v, nick, text) {
  const all = v.heard.text();
  const line = rules.lineFor(nick, text);
  return all.endsWith(line) ? all.slice(0, -line.length).trimEnd() : all;
}

async function answerVoice(v, nick, said, s, heard, t = { endAt: Date.now() }, maybe = false, retried = false) {
  if (voice !== v) return;
  const where = `сервер «${v.guild.name}», голосовой канал «${v.channelName}»`;
  const extra = { heard, voice: true, optional: maybe };
  const session = sessionFor(`voice:${v.channelId}`);
  const mark = session.messages.length;
  // Говорить начинает с первой готовой фразы, не дожидаясь всего ответа. Если очередь речи забита,
  // этот ответ — только текстом.
  const speak = v.pending < MAX_PENDING_SPEECH;
  v.replying = (v.replying || 0) + 1;
  let first = true;
  const splitter = rules.createSpeechSplitter((part) => {
    const clean = rules.stripSkip(part); // метку молчания вслух не читаем
    if (!speak || voice !== v || !clean || rules.isSkip(part)) return;
    say(clean, first ? t.endAt : 0, { part: true });
    first = false;
  });
  let res;
  try {
    res = await session.send(rules.discordSettings(s, where, extra), rules.lineFor(nick, said), (d) => splitter.push(d), () => {}, () => {}, null);
    if (!res?.aborted) splitter.end();
  } finally {
    v.replying--;
  }
  const raw = String(res?.text || '').trim();
  if (maybe && (!raw || silent(session, mark, raw))) return note(`без имени: промолчала, решила за ${since(t.endAt)}`);
  // К ней обратились, а модель всё равно «промолчала»: так нельзя — один раз спрашиваем заново.
  if (!maybe && silent(session, mark, raw)) {
    note(`голос: обратились, а модель промолчала${retried ? ' и второй раз' : ', спрашиваю ещё раз'}`);
    if (!retried && voice === v) await answerVoice(v, nick, said, s, heard, t, false, true);
    return;
  }
  const reply = rules.stripSkip(raw); // метка молчания вместе с ответом — в чат её не пускаем
  note(`ответ модели готов через ${since(t.endAt)} после конца фразы (${reply.length} симв.)${maybe ? ', без имени' : ''}`);
  if (!reply || voice !== v) return;
  // Текстом тоже: видно, что она расслышала, и ответ остаётся, даже если голос не дошёл.
  // Без имени её не звали: чужую речь в чат не пересказываем, только её ответ.
  const parts = rules.splitReply(maybe ? `🎙 ${reply}` : `🎙 ${nick}: ${said}\n${reply}`);
  for (const part of parts) await v.textChannel?.send(quiet(part)).catch(() => {});
}

// Выйти из голосового. С аргументом — только из этого подключения (другое, более новое, не трогаем).
function leaveVoice(target = voice) {
  const v = target;
  if (!v) return;
  if (voice === v) voice = null;
  cancelOptional(`voice:${v.channelId}`);
  v.abort.abort(); // недоговорённая озвучка больше не нужна
  if (v.ears) note(`вышла из голосового: фраз услышано ${v.ears.stats.phrases}, испорченных пакетов ${v.ears.stats.badPackets}`);
  try {
    v.ears?.stop();
  } catch (err) {
    console.warn('discord: уши', err?.message || err);
  }
  v.heard?.clear();
  // Разговор в голосовом забываем: в следующий раз там могут быть другие люди.
  sessions.get(`voice:${v.channelId}`)?.stop();
  sessions.delete(`voice:${v.channelId}`);
  try {
    v.player.stop(true);
    v.conn.destroy();
  } catch (err) {
    console.warn('discord: выход из голосового', err?.message || err);
  }
}

// Сказать вслух в голосовом канале. Реплики идут по очереди, не перебивая друг друга.
// Если ответы идут быстрее, чем она успевает их сказать, лишние не озвучиваем (они есть текстом).
const MAX_PENDING_SPEECH = 2;
// Озвучка готовится сразу (облачный голос синтезирует, пока звучит прошлая часть), а играется по очереди.
// part — продолжение уже начатого ответа: его не отбрасываем из-за длинной очереди.
function say(text, endAt = 0, { part = false } = {}) {
  const v = voice;
  if (!v || !text || (!part && v.pending >= MAX_PENDING_SPEECH)) return;
  v.pending++;
  const speech = prepareSpeech(v, text);
  v.chain = v.chain
    .then(() => (voice === v && !v.abort.signal.aborted ? playSpeech(v, speech, endAt) : null))
    .catch((err) => console.warn('discord: озвучка', err?.message || err))
    .finally(() => v.pending--);
}

// Синтез в поток PCM: звук копится в памяти, пока его не начнут играть.
function prepareSpeech(v, text) {
  const s = deps.settings();
  const phrase = String(text).slice(0, 2000);
  const lang = s.lang === 'uk' || /[іїєґ]/i.test(phrase) ? 'uk' : 'ru';
  const opts = { fishKey: s.fishKey, fishVoice: s.fishVoice, lang };
  const rate = Number(s.speechRate) || 1;
  const speech = { out: new PassThrough(), firstAt: 0 };
  const write = (buf) => {
    if (!buf.length || v.abort.signal.aborted) return;
    speech.firstAt = speech.firstAt || Date.now();
    speech.out.write(buf);
  };
  (async () => {
    let resampler = null;
    const res = await tts.stream(phrase, rules.voiceFor(s, lang), rate, opts, (samples, sampleRate) => {
      resampler = resampler || new Resampler(sampleRate);
      write(resampler.push(samples));
    }, v.abort.signal);
    if (v.abort.signal.aborted) return;
    if (res?.samples) write(toDiscordPcm(res.samples, res.sampleRate));
    else if (res?.mp3) {
      // Запасной голос из интернета отдаёт mp3, а декодера mp3 здесь нет: говорим своим голосом.
      const local = await tts.synthesize(phrase, lang === 'uk' ? 'uk-tetiana' : 'irina', rate, opts);
      if (local?.samples) write(toDiscordPcm(local.samples, local.sampleRate));
    }
  })()
    .catch((err) => console.warn('discord: синтез голоса', err?.message || err))
    .finally(() => speech.out.end());
  return speech;
}

async function playSpeech(v, speech, endAt = 0) {
  const { createAudioResource, StreamType, entersState, AudioPlayerStatus } = voiceLib();
  const playAt = Date.now();
  v.player.play(createAudioResource(speech.out, { inputType: StreamType.Raw }));
  await entersState(v.player, AudioPlayerStatus.Idle, SPEECH_MAX_MS).catch(() => v.player.stop(true));
  // Звук пошёл, когда и очередь дошла, и первый кусок голоса был готов.
  if (endAt && speech.firstAt) note(`голос пошёл через ${((Math.max(playAt, speech.firstAt) - endAt) / 1000).toFixed(1)} с после конца фразы`);
}

module.exports = { init, sync, stop, getStatus };
