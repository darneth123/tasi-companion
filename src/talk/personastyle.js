// Карточка манеры речи по характеру, который задал пользователь.
// Короткое описание характера («дерзкая, ленивая, любит аниме») модель сама по себе понимает размыто и
// говорит почти одинаково при любом характере (жалоба 6 декабря 2026: «нет такого, что две разные личности»).
// Поэтому один раз на каждый характер просим модель расписать, КАК эта девушка говорит, и дать примеры реплик.
// Карточка кладётся в системную подсказку сразу после характера (src/talk/chat.js) и хранится в
// userData/persona-style.json, пока характер не сменят.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_CARD = 1800; // знаков: карточка идёт в каждый запрос
const RETRY_MS = 30 * 60000; // не вышло — пробуем снова не раньше чем через полчаса
const MIN_EXAMPLES = 3;
const CARD_VERSION = 2; // меняется вместе с запросом ниже — старые карточки переделываются
const CARD_TOKENS = 1500; // карточка до 1800 знаков кириллицей — 800 токенов по умолчанию мало

const key = (s) =>
  crypto
    .createHash('sha256')
    .update([CARD_VERSION, String(s.persona || '').trim(), s.lang === 'uk' ? 'uk' : 'ru', s.swearing ? 1 : 0, String(s.name || '')].join('\n'))
    .digest('hex')
    .slice(0, 16);

function request(s) {
  const uk = s.lang === 'uk';
  const system = [
    'Ты сценарист, который помогает актрисе озвучки вжиться в роль живой девушки-компаньона.',
    'По описанию характера опиши, как именно она говорит, так, чтобы её нельзя было спутать с другой девушкой.',
    'Пиши конкретно: настоящие слова и обороты, а не общие прилагательные. Не смягчай характер и не делай её вежливой помощницей, если она не такая.',
    s.swearing ? 'Ей можно материться, если это в её характере: пиши мат как есть, без звёздочек.' : 'Без мата.',
    'Без сексуальных сцен. Без markdown, без заголовков кроме двух указанных, без пояснений до и после.',
  ].join(' ');
  const user = [
    `Её зовут ${s.name || 'Тасси'}. Она живёт на компьютере парня, говорит с ним голосом, у неё есть тело на рабочем столе (её можно гладить, брать мышкой).`,
    `Характер, как его описал пользователь: «${String(s.persona || '').trim()}»`,
    '',
    `Ответь ${uk ? 'українською мовою, але заголовки МАНЕРА і ПРИМЕРЫ залиш як є' : 'по-русски'} ровно в таком виде:`,
    'МАНЕРА:',
    '— длина и ритм фраз; как она начинает реплику; её словечки и междометия (5–8 штук);',
    '— как смеётся, как злится, как смущается; как проявляет тепло и заботу — по-своему;',
    '— чего она никогда не скажет (2–3 примера оборотов, чуждых ей).',
    'ПРИМЕРЫ:',
    // Ситуации нарочно не «привет» и не «устал»: на частые слова модель повторяла пример слово в слово
    // (проверено 6 декабря 2026 на nemotron), а здесь она берёт из примеров манеру, а не готовую фразу.
    '— (он похвастался, что у него наконец получилось) …',
    '— (он над ней подшутил) …',
    '— (у него не ладится, и он злится) …',
    '— (её схватили мышкой и подбросили) …',
    '— (он попросил о скучном деле) …',
    '— (он сказал ей что-то неожиданно милое) …',
    '— (он спорит с ней и не прав) …',
    'Каждый пример — одна-две живые реплики так, как она сказала бы вслух.',
  ].join('\n');
  return { system, user };
}

// Ответ модели → карточка или '' (если он на неё не похож).
function parse(text) {
  let t = String(text || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^[\s\S]*?<\/think>/i, '') // начало рассуждения могло не попасть в ответ
    .replace(/```[a-z]*\n?|```/gi, '')
    .replace(/\*\*|__/g, '')
    .replace(/^#+\s*/gm, '')
    .replace(/\r/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const at = t.search(/МАНЕРА/i);
  if (at > 0) t = t.slice(at);
  const tail = t.split(/(?:ПРИМЕРЫ|ПРИКЛАДИ)\s*:/i)[1] || '';
  const examples = tail.split('\n').filter((l) => /^\s*[—–-]\s*\S/.test(l));
  if (!/МАНЕРА/i.test(t) || examples.length < MIN_EXAMPLES) return '';
  if (t.length > MAX_CARD) t = t.slice(0, MAX_CARD).replace(/\n[^\n]*$/, '');
  return t;
}

// complete(settings, system, user) — запрос к модели пользователя (chat.complete).
function createPersonaStyle({ file = null, complete, now = Date.now, log = console } = {}) {
  let state = { key: '', card: '', failedKey: '', failedAt: 0 };
  try {
    // Из файла — только готовая карточка. Неудача живёт лишь до перезапуска: не было ключа или сети при
    // запуске — это не повод полчаса не делать карточку после того, как их дали.
    if (file) {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      state = { ...state, key: String(saved.key || ''), card: String(saved.card || '') };
    }
  } catch {
    // файла ещё нет — карточку сделаем при первом разговоре
  }
  let running = null;

  function persist() {
    if (!file) return;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file + '.tmp', JSON.stringify({ key: state.key, card: state.card }, null, 2), 'utf8');
      fs.renameSync(file + '.tmp', file);
    } catch (err) {
      log.warn?.('persona style:', err?.message || err);
    }
  }

  // custom — свой ли это характер (характеру по умолчанию карточка не нужна).
  const wanted = (s, custom) => Boolean(custom && String(s.persona || '').trim());

  // Готовая карточка для этого характера или '' (тогда в фоне начинаем её делать).
  function cardFor(s, custom = true) {
    if (!wanted(s, custom)) return '';
    if (state.key === key(s) && state.card) return state.card;
    ensure(s, custom);
    return '';
  }

  // Делает карточку, если её нет. Возвращает Promise<string> (карточка или '') или null — сейчас не делаем.
  function ensure(s, custom = true) {
    if (!wanted(s, custom)) return null;
    if (running) return running;
    const k = key(s);
    if (state.key === k && state.card) return Promise.resolve(state.card);
    if (state.failedKey === k && now() - state.failedAt < RETRY_MS) return null;
    const { system, user } = request(s);
    running = Promise.resolve()
      .then(() => complete(s, system, user, { maxTokens: CARD_TOKENS, temperature: 0.7 }))
      .then((text) => {
        const card = parse(text);
        if (!card) throw new Error('модель ответила не по образцу');
        state = { key: k, card, failedKey: '', failedAt: 0 };
        persist();
        return card;
      })
      .catch((err) => {
        state = { ...state, failedKey: k, failedAt: now() };
        log.warn?.('persona style:', err?.message || err);
        return '';
      })
      .finally(() => {
        running = null;
      });
    return running;
  }

  // Сменили провайдера, модель или ключ — прошлая неудача больше ни о чём не говорит.
  function retryNow() {
    state = { ...state, failedKey: '', failedAt: 0 };
  }

  return { cardFor, ensure, retryNow, status: () => ({ ready: Boolean(state.card), key: state.key }) };
}

module.exports = { createPersonaStyle, parse, request, key, MAX_CARD };
