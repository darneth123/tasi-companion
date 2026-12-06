// Журнал разговоров: всё, что сказали ей и что ответила она, по строке на реплику в userData/journal.jsonl.
// Целиком в разговор не загружается (это тысячи строк): она заглядывает в него командой [[ВСПОМНИТЬ: о чём]]
// (или приложение заглядывает за неё, main.js withMemory), и сюда возвращаются только подходящие куски.
// Хранится только на этом компьютере.
// Формат строки: {"t": время в мс, "r": "u" (человек) | "a" (она), "x": "текст"}.
const fs = require('fs');
const path = require('path');

const FILE = 'journal.jsonl';
const OLD_FILE = 'journal.old.jsonl';
const NEXT_FILE = 'journal.old.jsonl.next'; // промежуточное имя при ротации: при сбое ничего не теряется
const MAX_BYTES = 20 * 1024 * 1024; // больше — старый журнал откладываем в .old (поиск смотрит оба)
const MAX_TEXT = 2000;
const RESULT_CHARS = 2400; // столько текста из журнала уходит модели за один раз
const LINE_CHARS = 280;

let dir = '';
let sessionStart = Date.now();
// Разобранный журнал в памяти: читаем файл один раз, дальше только дописываем.
// { entries: [{t, r, x}], index: Map(первые три буквы слова → номера реплик) }
let cache = null;

function init(userData) {
  dir = userData || '';
  sessionStart = Date.now();
  cache = null;
}

const filePath = () => (dir ? path.join(dir, FILE) : '');
const files = () => (dir ? [OLD_FILE, NEXT_FILE, FILE].map((f) => path.join(dir, f)) : []);

// Номера карт, ключи и токены в журнал не пишем, даже если их продиктовали.
function redact(text) {
  return String(text || '')
    .replace(/\b(?:\d[ -]?){13,19}\b/g, '[номер скрыт]')
    .replace(/\b(nvapi-|sk-ant-|sk-|ghp_|gho_|github_pat_|AIza|xox[abp]-)[\w-]{10,}/gi, '[ключ скрыт]')
    .replace(/\bBearer\s+[\w.~+/-]{10,}=*/gi, '[ключ скрыт]')
    // Длинная смесь букв и цифр (токен Discord, ключ Fish и т. п.)
    .replace(/(?<![\w.-])(?=[\w.-]*\d)(?=[\w.-]*[A-Za-z])[\w.-]{32,}/g, '[ключ скрыт]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TEXT);
}

// Большой журнал откладываем в .old. Сначала переименовываем (если не вышло — ничего не потеряно,
// пишем дальше в тот же файл), и только потом удаляем прошлый .old.
function rotate() {
  try {
    if (fs.statSync(filePath()).size < MAX_BYTES) return;
  } catch {
    return; // файла ещё нет
  }
  const [old, next] = files();
  try {
    fs.renameSync(filePath(), next);
    fs.rmSync(old, { force: true });
    fs.renameSync(next, old);
  } catch (err) {
    console.warn('журнал: не удалось отложить старую часть', err?.message || err);
  }
  cache = null;
}

// role: 'user' | 'assistant'. Пишем сразу на диск: при сбое теряется максимум одна строка.
function append(role, text, at = Date.now()) {
  const x = redact(text);
  if (!dir || !x) return false;
  const e = { t: at, r: role === 'user' ? 'u' : 'a', x };
  try {
    fs.mkdirSync(dir, { recursive: true });
    rotate();
    fs.appendFileSync(filePath(), JSON.stringify(e) + '\n', 'utf8');
  } catch (err) {
    console.warn('журнал: не записалось', err?.message || err);
    return false;
  }
  if (cache) {
    cache.entries.push(e);
    addIndex(cache.index, e, cache.entries.length - 1);
  }
  return true;
}

function readLines(file) {
  let raw = '';
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const out = [];
  for (const line of raw.split('\n')) {
    if (!line) continue;
    try {
      const e = JSON.parse(line);
      if (e && typeof e.x === 'string' && Number.isFinite(e.t)) out.push(e);
    } catch {
      // обрезанная строка (выключили посреди записи) — пропускаем
    }
  }
  return out;
}

// ---- слова и индекс ----
const STOP = new Set(
  (
    'что это как так мне тебе тебя меня был была были было есть или его её она они оно вот ещё уже тоже только ' +
    'когда где про для если там тут нас вас нам вам тот эта эти этот всё все весь чем чего кто кого какой какая какие ' +
    'который которая нибудь либо надо можно нужно очень просто даже потом сейчас тогда здесь ведь вообще говорил ' +
    'говорила говорили сказал сказала помнишь вспомни рассказывал рассказывала знаешь мной тобой ' +
    'мой моя мое мои моего моей моих мою твой твоя твое твои твоего слушай короче ладно давай скажи напомни ' +
    'расскажи забыла забыл помню упоминал обсуждали болтали хочу хотел хотела хотим сколько понять делать ' +
    'сделать будет буду может могу думаю знаю почему зачем куда какую каким какое такой такая такое ничего ' +
    'кстати типа вроде теперь всегда опять снова'
  ).split(' ')
);

// Слова без регистра, ё → е, без коротких и служебных.
function words(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => (w.length >= 3 || /\d/.test(w)) && !STOP.has(w));
}
const key = (w) => w.slice(0, 3);

// То же ли это слово в другой форме: «кот» — «кота», «Макс» — «Макса», «мама» — «маму», «собака» — «собаку».
// Короткое начало с длинным хвостом — разные слова: «кот» ≠ «котлета», «мак» ≠ «макароны». Числа — только целиком.
function sameWord(a, b) {
  if (/\d/.test(a) || /\d/.test(b)) return a === b;
  let p = 0;
  const n = Math.min(a.length, b.length);
  while (p < n && a[p] === b[p]) p++;
  if (p >= 5) return true;
  if (p < 3) return false;
  return p >= n - 1 && a.length - p <= 2 && b.length - p <= 2;
}

function addIndex(index, e, i) {
  for (const w of new Set(words(e.x))) {
    const k = key(w);
    const list = index.get(k) || index.set(k, []).get(k);
    if (list[list.length - 1] !== i) list.push(i);
  }
}

function build(entries) {
  const index = new Map();
  entries.forEach((e, i) => addIndex(index, e, i));
  return { entries, index };
}

function load() {
  if (!cache) cache = build(files().flatMap(readLines));
  return cache;
}

// ---- поиск ----
// «вчера», «позавчера», «сегодня» в запросе — смотрим этот день: [начало, конец). Через календарь,
// а не «минус 24 часа»: в ночь перевода часов сутки длиннее или короче.
function dayRange(query, now) {
  const q = low(query);
  const back = /позавчера/.test(q) ? 2 : /вчера/.test(q) ? 1 : /сегодня/.test(q) ? 0 : null;
  if (back == null) return null;
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - back);
  const start = d.getTime();
  d.setDate(d.getDate() + 1);
  return [start, d.getTime()];
}
const DATE_WORDS = /(позавчера|вчера|сегодня)/gi;
const LAST_TIME = /(прошл\S* раз|последн\S* разговор|в прошлый|раньше говорили|о ч[её]м (мы )?(говорили|болтали))/i;

const fmtTime = (t) =>
  new Date(t).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const who = (e) => (e.r === 'u' ? 'Пользователь' : 'Ты');
const cut = (x) => (x.length > LINE_CHARS ? x.slice(0, LINE_CHARS) + '…' : x);

// order — номера реплик по важности. Берём, сколько влезет в RESULT_CHARS, показываем по времени.
function format(c, order, title) {
  const head = `${title} (из журнала прошлых разговоров, слева — когда это было сказано):`;
  const lines = new Map();
  let len = head.length;
  for (const i of order) {
    const e = c.entries[i];
    if (!e || lines.has(i)) continue;
    const line = `\n${fmtTime(e.t)} — ${who(e)}: «${cut(e.x)}»`;
    if (len + line.length > RESULT_CHARS) continue;
    lines.set(i, line);
    len += line.length;
  }
  if (!lines.size) return { text: 'в журнале ничего подходящего не нашлось.', found: 0 };
  const sorted = [...lines.keys()].sort((a, b) => a - b);
  return { text: head + sorted.map((i) => lines.get(i)).join(''), found: lines.size };
}

// Последние реплики: «о чём говорили вчера / в прошлый раз». Самые свежие важнее.
function recent(c, ids, query, day, limit) {
  const before = LAST_TIME.test(query) && !day ? ids.filter((i) => c.entries[i].t < sessionStart) : ids;
  const base = before.length ? before : ids;
  return format(c, base.slice(-limit * 2).reverse(), day ? 'реплики за тот день' : 'последние реплики');
}

// Вопрос явно о прошлом: тогда приложение заглядывает в журнал само, не дожидаясь её команды.
const ASKS_MEMORY = /(помнишь|вспомни|напомни|не забыла|забыла ли)/;
const PAST = /(рассказывал|говорил|упоминал|обсуждали|болтали|прошл\S* раз|прошл\S* разговор|вчера|позавчера|прошлой неделе|на днях)/;
const QUESTION = /\?|(^|[\s,])(как|что|когда|где|кто|какой|какая|какое|какие|сколько|чем|зачем|почему|ли)([\s,]|$)/;
function low(text) {
  return String(text || '').toLowerCase().replace(/ё/g, 'е');
}
function asksAboutPast(text) {
  const t = low(text);
  return ASKS_MEMORY.test(t) || (PAST.test(t) && QUESTION.test(t));
}

// Вопрос о самом человеке («сколько я жму?», «что мне подарили?»): ответ может быть в прошлых разговорах.
// Для такого ищем строго (search: strict) — только совпадения по редким словам.
const PERSONAL = /(^|[\s,])(я|мне|меня|мой|моя|мое|мои|моего|моей|моих|мою|мной)([\s,?.!]|$)/;
function asksAboutSelf(text) {
  const t = low(text);
  return QUESTION.test(t) && PERSONAL.test(t);
}

const queryWords = (query) => [...new Set(words(String(query || '').replace(DATE_WORDS, ' ').replace(LAST_TIME, ' ')))];
const nothing = (query) => ({ text: `в журнале ничего не нашлось по запросу «${query}».`, found: 0 });

// Куски журнала по запросу. Возвращает { text, found } — text уходит модели как заметка.
// strict: брать реплику, только если в ней есть редкое слово запроса (а не «завтра» или «игра»).
// skip: тексты, которые и так есть в её разговоре сейчас (main.js), — их не повторяем.
function search(query, { now = Date.now(), entries = null, limit = 6, strict = false, skip = null } = {}) {
  const c = entries ? build(entries) : load();
  const ids = [];
  for (let i = 0; i < c.entries.length; i++) if (!skip?.has(c.entries[i].x)) ids.push(i);
  const q = queryWords(query);
  if (strict) return (ids.length && q.length && rank(c, ids, q, query, limit, true)) || { text: '', found: 0 };
  if (!ids.length) return { text: 'журнал пока пуст: прошлых разговоров ещё нет.', found: 0 };
  const day = dayRange(query, now);
  const pool = day ? ids.filter((i) => c.entries[i].t >= day[0] && c.entries[i].t < day[1]) : ids;
  if (day && q.length) {
    // «Вчера» в речи бывает и «на днях»: за тот день не нашлось — ищем по всему журналу.
    return (pool.length && rank(c, pool, q, query, limit)) || rank(c, ids, q, query, limit) || nothing(query);
  }
  if (!pool.length) return { text: 'в журнале нет разговоров за этот день.', found: 0 };
  if (!q.length) return recent(c, pool, query, day, limit);
  return rank(c, pool, q, query, limit) || nothing(query);
}

// Лучшие совпадения по словам запроса или null, если ничего не подошло.
function rank(c, ids, q, query, limit, strict = false) {
  const allowed = new Uint8Array(c.entries.length);
  for (const i of ids) allowed[i] = 1;
  const lineWords = new Map();
  const wordsOf = (i) => lineWords.get(i) || lineWords.set(i, words(c.entries[i].x)).get(i);
  // Для каждого слова запроса — реплики, где оно есть в любой форме (кандидаты — по индексу).
  const hits = q.map((qw) => (c.index.get(key(qw)) || []).filter((i) => allowed[i] && wordsOf(i).some((w) => sameWord(qw, w))));
  // Редкие слова весят больше частых (как в поисковиках): «Макс» важнее «завтра».
  const n = ids.length;
  const rare = (k) => hits[k].length <= Math.max(3, n * 0.01) && q[k].length >= 4;
  const score = new Map();
  const strong = new Set();
  hits.forEach((list, k) => {
    const w = Math.log(1 + n / list.length);
    for (const i of list) {
      score.set(i, (score.get(i) || 0) + w);
      if (rare(k)) strong.add(i);
    }
  });
  const scored = [...score.keys()]
    .filter((i) => !strict || strong.has(i))
    .map((i) => ({ i, s: score.get(i) + (c.entries[i].r === 'u' ? 0.2 : 0) })); // слова человека важнее
  if (!scored.length) return null;
  scored.sort((a, b) => b.s - a.s || c.entries[b.i].t - c.entries[a.i].t);
  // К найденной реплике — соседняя (вопрос и ответ вместе), в порядке важности.
  const order = [];
  for (const { i } of scored.slice(0, limit)) {
    order.push(i);
    const pair = c.entries[i].r === 'u' ? i + 1 : i - 1;
    if (allowed[pair] && c.entries[pair].r !== c.entries[i].r) order.push(pair);
  }
  return format(c, order, `найдено по запросу «${query}»`);
}

function stats() {
  const { entries } = load();
  let bytes = 0;
  for (const f of files()) {
    try {
      bytes += fs.statSync(f).size;
    } catch {
      // нет файла — ноль
    }
  }
  return { lines: entries.length, bytes, since: entries[0]?.t || 0, file: filePath() };
}

function clear() {
  for (const f of files()) fs.rmSync(f, { force: true });
  cache = null;
  return stats();
}

module.exports = { init, append, search, asksAboutPast, asksAboutSelf, stats, clear, words, sameWord, redact, filePath };
