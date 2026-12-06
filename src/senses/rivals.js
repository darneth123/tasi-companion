// Ревность (идея из Capri): впереди другой ИИ — ChatGPT, Gemini, Copilot… (вкладка браузера или
// программа) — она замечает и шутливо ревнует. Узнаёт по заголовку и имени программы активного окна
// прямо здесь; дальше (модели) уходит только имя соперника, не заголовок окна.
// Claude в списке нет нарочно: на нём пользователь работает с кодом Таси каждый день.
// Не чаще раза в 45 минут, про одного и того же — раз в 3 часа, не больше трёх раз за день,
// и только если окно впереди дольше 20 секунд (мимолётное переключение не считается).
// Без Electron, чтобы проверялось тестами.

// Слово целиком: \b в JS не видит границ русских слов, поэтому границы через \p{L}.
const word = (s) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${s})(?![\\p{L}\\p{N}])`, 'iu');
const RIVALS = [
  ['ChatGPT', word('chat ?gpt|openai')],
  ['Gemini', word('gemini|google ai studio|bard')],
  ['Copilot', word('copilot')],
  ['Perplexity', word('perplexity')],
  ['DeepSeek', word('deepseek')],
  ['Grok', word('grok')],
  ['Character.AI', word('character\\.ai|character ai')],
  ['Mistral', word('le chat|mistral')],
  ['Qwen', word('qwen')],
  ['Алиса', word('алиса|yandexgpt|yandex gpt|алиса ai')],
  ['GigaChat', word('gigachat|гигачат')],
  ['Poe', word('poe')],
  ['Replika', word('replika')],
];

// Активное окно { proc, title } → имя соперника или ''.
function rivalOf(fg) {
  if (!fg) return '';
  const text = `${fg.title || ''} ${fg.proc || ''}`;
  for (const [name, re] of RIVALS) if (re.test(text)) return name;
  return '';
}

const STAY_MS = 20 * 1000;
const GAP_MS = 45 * 60 * 1000;
const SAME_MS = 3 * 60 * 60 * 1000;
const RETRY_MS = 2 * 60 * 1000;
const PER_DAY = 3;

const dayOf = (t) => new Date(t).toDateString();

function createJealousy({ now = () => Date.now() } = {}) {
  let cur = '';
  let since = 0;
  let firedFor = 0; // за это пребывание у соперника уже отреагировала
  let nextAt = 0;
  let pending = '';
  const lastBy = new Map();
  let day = '';
  let count = 0;

  // fg — активное окно; allowed — режим и настройки разрешают. Возвращает имя соперника, когда пора
  // отреагировать (один раз; дальше ждёт said()), иначе ''.
  function tick({ fg, allowed = true } = {}) {
    const t = now();
    if (dayOf(t) !== day) {
      day = dayOf(t);
      count = 0;
    }
    const r = rivalOf(fg);
    if (r !== cur) {
      cur = r;
      since = t;
    }
    if (!cur || !allowed || pending || firedFor === since) return '';
    if (t - since < STAY_MS || t < nextAt || count >= PER_DAY) return '';
    if (t - (lastBy.get(cur) || -Infinity) < SAME_MS) return '';
    pending = cur;
    firedFor = since;
    return cur;
  }

  // Сказала (spoke) — засчитываем; не вышло сказать — попробует снова через пару минут, если он всё ещё там.
  function said(spoke) {
    const t = now();
    if (spoke && pending) {
      lastBy.set(pending, t);
      count++;
      nextAt = t + GAP_MS;
    } else {
      nextAt = t + RETRY_MS;
      firedFor = 0;
    }
    pending = '';
  }

  return { tick, said, current: () => cur };
}

module.exports = { rivalOf, createJealousy, RIVALS, STAY_MS, GAP_MS, SAME_MS, PER_DAY };
