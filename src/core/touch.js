// Прикосновения мышкой → живой отклик словами и голосом.
// Окно персонажа сообщает события тела (src/character/character.js → char:body): гладят по голове, взяли,
// подбросили, отпустили, тыкают. Здесь они собираются в один «эпизод» (взяли → подбросили → приземлилась),
// и когда её отпустили, решаем, стоит ли ей отозваться и что сказать модели (src/talk/chat.js, TOUCH_TASK).
// Пользователь просил (6 декабря 2026): трогаешь — она это чувствует и даёт фидбэк, а не пластиковая кукла.

const SETTLE_MS = 1100; // после последнего касания ждём столько, чтобы понять, что её отпустили
const EPISODE_MS = 20000; // дольше — уже новый эпизод
const GAP_MS = 18000; // обычный отклик не чаще
const STRONG_GAP_MS = 8000; // бросок, щелчок по лбу, долгое поглаживание — можно чаще
const REPEAT_WINDOW_MS = 3 * 60000; // «опять!» — если похожее было за последние 3 минуты
const PET_AGAIN_MS = 25000; // отозвалась на долгое поглаживание — конец того же поглаживания уже не повод
const MIN_PET_SEC = 0.8; // pet.sec считается после первых 1,5 с поглаживания (PET_FULL)
const PET_FULL_SEC = 1.5;
const WOKE_NEAR_MS = 2500; // «разбудили» — только если рядом по времени было касание (а не музыка или мышь)
const CONTACT = new Set(['pet', 'petlong', 'picked', 'thrown', 'clicked', 'bonk']);

const KINDS = new Set(['pet', 'petlong', 'picked', 'thrown', 'dropped', 'landed', 'clicked', 'bonk', 'woke', 'resized']);

const count = (ep, k) => ep.events.filter((e) => e.kind === k).length;
const petSecOf = (ep) => Math.max(0, ...ep.events.filter((e) => e.kind === 'pet' || e.kind === 'petlong').map((e) => Number(e.sec) || 0));
// Когда касание началось: о поглаживании сообщают в конце, а будит она уже в начале.
const startOf = (e) => (e.kind === 'pet' || e.kind === 'petlong' ? e.at - ((Number(e.sec) || 0) + PET_FULL_SEC) * 1000 : e.at);
// Разбудили именно касанием? Просыпается она и от музыки, и от движения мыши, и когда человек вернулся —
// за это «ты меня разбудил» не говорят.
const wokeByTouch = (ep) => ep.wokeAt != null && ep.events.some((e) => CONTACT.has(e.kind) && Math.abs(startOf(e) - ep.wokeAt) <= WOKE_NEAR_MS);

// Что было — словами для модели. repeats — сколько похожих эпизодов было за последние минуты.
function describe(ep, repeats = 0) {
  const lines = [];
  const pets = ep.events.filter((e) => e.kind === 'pet' || e.kind === 'petlong');
  if (wokeByTouch(ep)) lines.push('Ты спала, и тебя этим разбудили.');
  if (pets.length) {
    const sec = Math.round(petSecOf(ep) + PET_FULL_SEC);
    const still = pets.some((e) => e.kind === 'petlong') && !pets.some((e) => e.kind === 'pet');
    lines.push(still ? `Тебя гладят по голове прямо сейчас, уже секунд ${sec}, и не перестают.` : `Тебя гладили по голове, секунд ${sec}.`);
  }
  const thrown = count(ep, 'thrown');
  if (count(ep, 'picked')) {
    if (thrown > 1) lines.push(`Тебя хватали и подбрасывали, несколько раз подряд (${thrown}).`);
    else if (thrown) lines.push('Тебя схватили и подбросили в воздух, ты пролетела и шлёпнулась вниз.');
    else if (count(ep, 'dropped')) lines.push('Тебя подняли, перенесли на другое место и поставили.');
    else lines.push('Тебя подняли и подержали на весу.');
  } else if (thrown) lines.push('Тебя подбросили в воздух.');
  if (count(ep, 'bonk')) lines.push('По тебе быстро щёлкнули несколько раз подряд, как щелбаном по лбу, и ты схватилась за голову.');
  else if (count(ep, 'clicked') >= 2) lines.push(`Тебя потыкали (${count(ep, 'clicked')} раза).`);
  const resized = ep.events.filter((e) => e.kind === 'resized').pop();
  if (resized) lines.push(resized.bigger ? 'Тебя сделали больше ростом.' : 'Тебя сделали меньше ростом.');
  if (repeats >= 2) lines.push(`Похожее с тобой делают уже ${repeats + 1}-й раз за пару минут.`);
  else if (repeats === 1) lines.push('Совсем недавно с тобой делали то же самое.');
  return lines.join(' ');
}

// Стоит ли эпизод отклика и насколько он «сильный» (на сильный можно отзываться чаще).
// Один клик не в счёт: он просто открывает чат.
function weigh(ep) {
  const has = (k) => count(ep, k) > 0;
  const petSec = petSecOf(ep);
  const clicks = count(ep, 'clicked');
  const strong = has('thrown') || has('bonk') || has('petlong') || petSec >= 4;
  const woke = wokeByTouch(ep);
  const worth = strong || petSec >= MIN_PET_SEC || has('picked') || clicks >= 2 || woke || has('resized');
  const sort = has('thrown') ? 'thrown' : has('bonk') ? 'bonk' : petSec || has('petlong') ? 'pet' : has('picked') ? 'carried' : clicks >= 2 ? 'poke' : has('resized') ? 'resized' : 'woke';
  return { worth, strong, sort };
}

function createTouch({ now = Date.now } = {}) {
  let ep = null; // { events, last, wokeAt }
  let lastReactAt = -1e12;
  let petReactAt = -1e12;
  let asked = false; // отклик заказан у окна чата, ждём ответа
  let wokeAt = -1e12; // проснулась, пока эпизода не было (клик будит раньше, чем о нём сообщают)
  const history = []; // { sort, at } — прошлые эпизоды, для «опять!»

  function event(kind, extra = {}) {
    if (!KINDS.has(kind)) return;
    const t = now();
    if (kind === 'woke') {
      // Само по себе пробуждение эпизод не начинает и не продлевает: важно лишь, было ли рядом касание.
      if (ep && t - ep.last <= EPISODE_MS) ep.wokeAt = t;
      else wokeAt = t;
      return;
    }
    // Недавнее пробуждение берём с собой; разбудило ли его это касание, решает wokeByTouch (по началу касания).
    if (!ep || t - ep.last > EPISODE_MS) ep = { events: [], last: t, wokeAt: t - wokeAt <= EPISODE_MS ? wokeAt : null };
    ep.events.push({ kind, at: t, ...extra });
    ep.last = t;
  }

  // Пора ли отозваться. body — состояние тела { dragging, air, petting }.
  // Возвращает { text, sort, strong } или null.
  function due(body = {}) {
    if (!ep || asked) return null;
    const t = now();
    const longPet = count(ep, 'petlong') > 0 && count(ep, 'pet') === 0;
    // Ещё держат, летит или гладят — ждём, пока отпустят (долгое поглаживание — исключение: отзывается сразу).
    if (!longPet && (body.dragging || body.air || body.petting || t - ep.last < SETTLE_MS)) return null;
    const w = weigh(ep);
    const done = ep;
    ep = null;
    if (!w.worth || !done.events.length) return null;
    if (w.sort === 'pet' && t - petReactAt < PET_AGAIN_MS) return null; // то же поглаживание, на которое уже отозвалась
    const repeats = history.filter((h) => h.sort === w.sort && t - h.at < REPEAT_WINDOW_MS).length;
    history.push({ sort: w.sort, at: t });
    while (history.length > 20) history.shift();
    if (t - lastReactAt < (w.strong ? STRONG_GAP_MS : GAP_MS)) return null;
    lastReactAt = t;
    if (w.sort === 'pet') petReactAt = t;
    asked = true;
    return { text: describe(done, repeats), sort: w.sort, strong: w.strong };
  }

  // Окно чата ответило или не смогло (занято): ждём следующих касаний. Не сказала — паузу не держим.
  function said(spoke) {
    asked = false;
    if (!spoke) lastReactAt = -1e12;
  }

  return { event, due, said, pending: () => Boolean(ep), isAsked: () => asked };
}

module.exports = { createTouch, describe, weigh, KINDS, SETTLE_MS, GAP_MS, STRONG_GAP_MS };
