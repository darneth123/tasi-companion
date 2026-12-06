// Правила для Discord без самого Discord: кому она отвечает, как зовут в голосовой канал,
// как резать длинный ответ и какие настройки чата действуют там. Всё здесь проверяется тестами.
const { addressed } = require('../talk/namefix');

const MAX_MESSAGE = 1900; // у Discord предел 2000 символов, оставляем запас
// Права бота при приглашении на сервер: видеть каналы, писать, читать историю, подключаться и говорить.
const BOT_PERMISSIONS = 1024 + 2048 + 65536 + 1048576 + 2097152;
// Чтобы чужие люди не тратили токены: не больше стольких ответов в минуту на всех.
const ANSWERS_PER_MINUTE = 12;

// Токен бота — три части через точки (id приложения, время, подпись).
function validToken(token) {
  return /^[\w-]{20,}\.[\w-]{4,}\.[\w-]{20,}$/.test(String(token || '').trim());
}

function inviteUrl(appId) {
  if (!/^\d{5,25}$/.test(String(appId || ''))) return '';
  return `https://discord.com/oauth2/authorize?client_id=${appId}&scope=bot&permissions=${BOT_PERMISSIONS}`;
}

// Сообщение для неё? Да, если её упомянули (@бот), ответили на её сообщение или позвали по имени.
// Возвращает текст без упоминания или null.
function forHer({ text, mentioned = false, replyToHer = false, botName = '', name = '' }) {
  let t = String(text || '');
  if (botName) t = t.split(`@${botName}`).join(' ');
  t = t.replace(/\s+/g, ' ').trim();
  if (mentioned || replyToHer) return t || null;
  return addressed(t, name) ? t : null;
}

const VOICE_WORD = /(голос|войс|канал|к нам|созвон|звонок|звонк)/i;
const JOIN = /(зайди|заходи|зайти|подключись|подключайся|присоединяйся|приходи|залетай|иди к нам|давай к нам)/i;
const LEAVE = /(выйди|выходи|уйди|уходи|отключись|покинь|ливни|ливай)/i;

// «Тасси, зайди в голосовой» → 'join', «выйди из голосового» → 'leave'.
function voiceIntent(text) {
  const t = String(text || '');
  if (LEAVE.test(t) && (VOICE_WORD.test(t) || t.split(/\s+/).length <= 3)) return 'leave';
  if (JOIN.test(t) && VOICE_WORD.test(t)) return 'join';
  return null;
}

// Длинный ответ — несколько сообщений: режем по абзацам, потом по предложениям, в крайнем случае по словам.
function splitReply(text, max = MAX_MESSAGE) {
  const out = [];
  let rest = String(text || '').trim();
  while (rest.length > max) {
    const piece = rest.slice(0, max);
    const cut = Math.max(piece.lastIndexOf('\n'), piece.lastIndexOf('. '), piece.lastIndexOf('! '), piece.lastIndexOf('? '));
    const space = piece.lastIndexOf(' ');
    const at = cut > max / 2 ? cut + 1 : space > max / 2 ? space : max;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}

// Реплика в истории: кто сказал (ник на сервере) и что.
function lineFor(nick, text) {
  const who = String(nick || '').replace(/[\r\n:]+/g, ' ').trim().slice(0, 40) || 'кто-то';
  return `${who}: ${String(text || '').slice(0, 1500)}`;
}

// Реплика без обращения по имени: модель сама решает, вступать ли в разговор. Промолчать — ответ ровно SKIP.
const SKIP = '[skip]';
const OPTIONAL_HINT =
  'Последнюю реплику сказали не обязательно тебе: тебя не звали по имени. Ответь, если по смыслу разговора ' +
  'обращаются к тебе (продолжают говорить с тобой, отвечают на твой вопрос, зовут тебя искажённым именем), ' +
  'спрашивают всех или тебе правда есть ' +
  'что коротко и к месту сказать. Люди разговаривают и между собой: не встревай в каждую реплику и не пересказывай ' +
  `сказанное. Если отвечать не нужно, напиши ровно ${SKIP} и больше ничего.`;
// К ней обратились (по имени, в личке, ответом на её сообщение): молчать нельзя.
const ADDRESSED_HINT = 'Сейчас к тебе обратились: ответь обязательно, молчать нельзя.';
// Метка молчания в скобках где угодно в ответе: модель иногда пишет её вместе с ответом — в чат и вслух не пускаем.
const SKIP_ANY = /\[\s*skip\s*\]/gi;
function stripSkip(text) {
  return String(text || '')
    .replace(SKIP_ANY, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
// Модель решила промолчать: кроме метки (иногда без скобок) — только знаки и «мяу» кошкодевочки (src/talk/meow.js).
const SKIP_MARK = /\[?\s*skip\s*\]?/i;
function isSkip(text) {
  const t = String(text || '');
  if (!SKIP_MARK.test(t)) return false;
  return t.replace(SKIP_MARK, '').replace(/мяу|мяф|ня|мур+|мр+|meow|nya/giu, '').replace(/[\s\p{P}\p{S}]+/gu, '') === '';
}

// Реплики без имени: она не отвечает на каждую, а слушает разговор minMs–maxMs и тогда решает, сказать ли
// что-то самой. Новые реплики, пока она слушает, заменяют ждущую (offer). Когда время вышло — onFire(key),
// и тот, кто отвечает, забирает последнюю реплику (take); слишком старую (ждала в очереди за долгим ответом)
// не отдаём. К ней обратились по имени или она ушла из канала — cancel.
function createChimes({ onFire, minMs = 5000, maxMs = 10000, maxAgeMs = 25000, random = Math.random, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const jobs = new Map(); // ключ → { job, at }
  const timers = new Map(); // ключ → таймер
  const api = {
    offer(key, job) {
      jobs.set(key, { job, at: now() });
      if (timers.has(key)) return;
      const timer = setTimer(() => {
        if (timers.get(key) !== timer) return;
        timers.delete(key);
        onFire(key);
      }, minMs + random() * (maxMs - minMs));
      timer?.unref?.();
      timers.set(key, timer);
    },
    take(key) {
      const it = jobs.get(key);
      jobs.delete(key);
      return it && now() - it.at <= maxAgeMs ? it.job : null;
    },
    cancel(key) {
      if (timers.has(key)) clearTimer(timers.get(key));
      timers.delete(key);
      jobs.delete(key);
    },
    clear() {
      for (const key of [...timers.keys()]) api.cancel(key);
      jobs.clear();
    },
    waiting: (key) => timers.has(key) || jobs.has(key),
  };
  return api;
}
// Без имени слушаем только то, что похоже на речь: хотя бы два слова или одно длинное.
function worthHearing(text) {
  const words = String(text || '').match(/\p{L}+/gu) || [];
  return words.length >= 2 || (words[0] || '').length >= 4;
}

// Подсказка для ИИ: она в Discord, говорят разные люди. heard — что недавно говорили в голосовом канале,
// chat — что писали в текстовом канале, voice — её ответ прозвучит вслух, optional — её не звали по имени.
function placeHint(where = '', { heard = '', voice = false, chat = '', optional = false } = {}) {
  return [
    `Сейчас ты в Discord${where ? ` (${where})` : ''}. Тебе пишут разные люди с сервера: каждое сообщение начинается с ника, ` +
      'например «Аня: привет». Это не всегда твой хозяин, обращайся к людям по их никам и отвечай тому, кто спросил.',
    'Отсюда ты не управляешь компьютером, не смотришь экран и не меняешь свои настройки. Если об этом просят, ' +
      'просто скажи, что из Discord так не умеешь; про настройки, вкладки и что где включить здесь не говори — ' +
      'настройки только у твоего хозяина. Личное о хозяине (что он делает, что у него на компьютере, что ты о нём помнишь) ' +
      'людям в Discord не рассказывай.',
    voice
      ? 'Ты в голосовом канале, и твой ответ прозвучит там вслух: одно-два коротких предложения, живой речью. ' +
        'Коротко — это про сам ответ: если нужны свежие данные (погода, новости, курс, факты), сначала поищи в интернете ' +
        'так же, как всегда, и только потом отвечай. Никогда не выдумывай погоду, цифры и новости.'
      : 'Отвечай коротко, как в чате: одно-три предложения, без разметки.',
    heard
      ? '\n\nЧто недавно говорили в голосовом канале (речь распознана автоматически, бывают ослышки). ' +
        'Это контекст разговора: по нему понимай, о чём речь и к кому обращаются:\n' + heard
      : '',
    chat ? '\n\nЧто недавно писали в этом канале (контекст разговора до последней реплики):\n' + chat : '',
    optional ? '\n\n' + OPTIONAL_HINT : '\n\n' + ADDRESSED_HINT,
  ].join(' ');
}

// Настройки чата для Discord: всё, что касается компьютера, экрана и личной памяти, выключено.
function discordSettings(s, where = '', extra = {}) {
  return {
    ...s,
    pcEnabled: false,
    seeEnabled: false,
    seeAlways: false,
    hearEnabled: false,
    hearAlways: false,
    memoryEnabled: false,
    memory: '',
    seenLog: '',
    life: '',
    body: '',
    placeHint: placeHint(where, extra),
  };
}

// Что говорили в голосовом канале: последние реплики (не больше max и не старше maxAgeMs).
// Хранится только в памяти, пока она в канале; на диск не пишется.
const HEARD_MAX = 30;
const HEARD_MAX_AGE_MS = 10 * 60 * 1000;
function createHeardLog({ max = HEARD_MAX, maxAgeMs = HEARD_MAX_AGE_MS, now = Date.now } = {}) {
  let lines = [];
  const fresh = () => lines.filter((l) => now() - l.at < maxAgeMs);
  return {
    add(nick, text) {
      const said = String(text || '').trim();
      if (!said) return;
      lines = [...fresh(), { at: now(), line: lineFor(nick, said) }].slice(-max);
    },
    // Реплики текстом, по строке на каждую; без последних skipLast (например, той, на которую она отвечает).
    text(skipLast = 0) {
      lines = fresh();
      return lines.slice(0, Math.max(0, lines.length - skipLast)).map((l) => l.line).join('\n');
    },
    clear() {
      lines = [];
    },
  };
}

// Ответ голосом по частям: первая законченная фраза (не короче minLen) уходит в озвучку сразу,
// пока модель дописывает остальное или ищет в интернете («Щас гляну.»), а остаток — одним куском в конце.
// Больше двух частей не делаем: каждая часть — отдельный запрос к облачному голосу.
function createSpeechSplitter(onPart, minLen = 12) {
  let buf = '';
  let first = true;
  return {
    push(t) {
      buf += String(t || '');
      if (!first) return;
      const re = /[.!?…]+(?=\s)/g;
      let m;
      while ((m = re.exec(buf))) {
        const end = m.index + m[0].length;
        const head = buf.slice(0, end).trim();
        if (head.length >= minLen) {
          first = false;
          buf = buf.slice(end);
          onPart(head);
          return;
        }
      }
    },
    end() {
      const rest = buf.trim();
      buf = '';
      if (rest) onPart(rest);
    },
  };
}

// Голос для Discord: в окне Tasi бывают и голоса Windows, а сюда идут только нейросетевые.
function voiceFor(s, lang) {
  const v = String((lang === 'uk' ? s.voiceUk : s.voice) || '');
  if (v.startsWith('neural:')) return v.slice(7);
  return lang === 'uk' ? 'uk-tetiana' : 'irina';
}

// Ограничитель частоты: не больше limit событий за окно windowMs.
function createLimiter(limit = ANSWERS_PER_MINUTE, windowMs = 60000, now = Date.now) {
  let times = [];
  return {
    take() {
      const t = now();
      times = times.filter((x) => t - x < windowMs);
      if (times.length >= limit) return false;
      times = [...times, t];
      return true;
    },
  };
}

// Почему зайти не получится: [код для журнала, ответ человеку]; ['', ''] — препятствий не видно.
// meId — она сама: если она уже в этом канале, «нет мест» её не касается.
function voiceRefusal(channel, perms, meId = '') {
  if (!perms) return ['', ''];
  if (!perms.has('ViewChannel') || !perms.has('Connect')) return ['нет права заходить', `У меня нет права заходить в «${channel.name}». Дай моей роли доступ к этому каналу (просмотр и подключение).`];
  if (!perms.has('Speak')) return ['нет права говорить', `Зайти в «${channel.name}» я могу, а говорить там мне запрещено. Дай моей роли право говорить.`];
  if (channel.full && !perms.has('MoveMembers') && !(meId && channel.members.has?.(meId))) return ['нет мест', `В «${channel.name}» нет мест (${channel.members.size}/${channel.userLimit}), Discord меня туда не пустит.`];
  return ['', ''];
}

module.exports = {
  validToken,
  isSkip,
  stripSkip,
  worthHearing,
  createChimes,
  SKIP,
  voiceRefusal,
  inviteUrl,
  forHer,
  voiceIntent,
  splitReply,
  lineFor,
  placeHint,
  discordSettings,
  voiceFor,
  createLimiter,
  createHeardLog,
  createSpeechSplitter,
  MAX_MESSAGE,
  BOT_PERMISSIONS,
  ANSWERS_PER_MINUTE,
};
