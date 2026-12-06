// Что человек сейчас делает за компьютером: листает колесом или печатает. По этому персонаж смотрит туда,
// где идёт работа, и иногда запрыгивает на это окно (src/character/character.js).
// Печать узнаём без клавиатуры: ввод был (Windows: время простоя < 1 с), а мышь стоит и колесо молчит.
// Какие клавиши нажимали, не знаем и не спрашиваем. Только логика и время, без DOM — tests/activity.test.js.

const NOTCH = 120; // столько единиц колеса в одном щелчке
const SCROLL_GAP = 1200; // мс без колеса — прокрутка закончилась
const SCROLL_NOW = 600; // мс: колесо крутили только что
const TYPE_STILL = 1500; // мышь и колесо не трогали столько мс, а ввод есть — значит, печатает
const TYPE_GAP = 2500; // мс без ввода — перестал печатать

export function createActivity() {
  const s = { scrollStart: 0, lastScroll: -1e9, recent: [], dir: 0, at: null, typingStart: 0, lastTyping: -1e9 };
  return {
    // Колесо: d — сумма щелчков (120 на щелчок, больше нуля — вверх), x, y — где курсор (точки экрана).
    wheel(d, x, y, now) {
      if (!Number.isFinite(d) || !d) return;
      if (now - s.lastScroll > SCROLL_GAP) s.scrollStart = now;
      s.lastScroll = now;
      s.dir = Math.sign(d);
      if (Number.isFinite(x) && Number.isFinite(y)) s.at = { x, y };
      s.recent.push({ t: now, n: Math.abs(d) / NOTCH });
      while (s.recent.length && now - s.recent[0].t > 1000) s.recent.shift();
    },
    // Каждый кадр: idle — сколько секунд не было никакого ввода (из Windows, обновляется раз в секунду),
    // movedAt — когда последний раз двигалась мышь.
    tick(now, idle, movedAt) {
      const typing = idle < 1 && now - movedAt > TYPE_STILL && now - s.lastScroll > TYPE_STILL;
      if (!typing) return;
      if (now - s.lastTyping > TYPE_GAP) s.typingStart = now;
      s.lastTyping = now;
    },
    scrolling: (now) => now - s.lastScroll < SCROLL_NOW,
    // Сколько секунд листает без перерыва (0 — не листает).
    scrollFor: (now) => (now - s.lastScroll < SCROLL_GAP ? (now - s.scrollStart) / 1000 : 0),
    // Щелчков колеса за последнюю секунду: быстро ли листает.
    speed: (now) => s.recent.reduce((sum, r) => (now - r.t <= 1000 ? sum + r.n : sum), 0),
    dir: () => s.dir, // 1 — вверх, -1 — вниз
    where: () => s.at, // где листали в последний раз
    // Сколько секунд печатает без перерыва (0 — не печатает).
    typingFor: (now) => (now - s.lastTyping < TYPE_GAP ? (now - s.typingStart) / 1000 : 0),
  };
}

// Точка p внутри окна r ({ x, y, w, h })?
export const inside = (p, r) => Boolean(p && r) && p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
