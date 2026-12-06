// Перерывы для здоровья (идея из Capri): два часа за компьютером без настоящего перерыва —
// она по-дружески зовёт встать и размяться. Настоящий перерыв — 5 минут без мыши и клавиатуры
// (как считает Windows) или выключенный/спящий компьютер. Не сказала (игра во весь экран, звонок,
// окно чата занято) — попробует через пару минут; сказала, а человек сидит дальше — снова через полчаса.
// Без Electron, чтобы проверялось тестами: время простоя и «сейчас нельзя» передаёт main.js.

const WORK_MS = 2 * 60 * 60 * 1000; // столько без перерыва — пора встать
const REST_SEC = 5 * 60; // столько без мыши и клавиатуры — это уже перерыв
const AGAIN_MS = 30 * 60 * 1000; // напомнила, а он сидит дальше — снова через полчаса
const RETRY_MS = 2 * 60 * 1000; // не получилось сказать — ещё раз через пару минут
const GAP_MS = 10 * 60 * 1000; // проверки не было так долго — компьютер спал, это перерыв

function createBreaks({ now = () => Date.now() } = {}) {
  let since = 0; // с какого момента сидит без перерыва (0 — сейчас отдыхает)
  let nextAt = 0; // раньше этого времени не напоминать
  let lastTick = 0;

  // idleSec — сколько секунд не трогали мышь и клавиатуру; blocked — сейчас говорить нельзя.
  // Возвращает true, когда пора напомнить (один раз; дальше ждёт said()).
  function tick({ idleSec = 0, blocked = false } = {}) {
    const t = now();
    const slept = lastTick && t - lastTick > GAP_MS;
    lastTick = t;
    if (slept || idleSec >= REST_SEC) {
      since = 0; // отдохнул: считаем заново
      nextAt = 0;
      return false;
    }
    if (!since) since = t - idleSec * 1000;
    if (t - since < WORK_MS || t < nextAt || blocked) return false;
    nextAt = t + RETRY_MS; // пока ждём, что она скажет, — не дёргаем ещё раз
    return true;
  }

  // Сказала (spoke) — следующее напоминание через полчаса; промолчала — через пару минут.
  function said(spoke) {
    nextAt = now() + (spoke ? AGAIN_MS : RETRY_MS);
  }

  // Сколько минут сидит без перерыва (для подсказки модели).
  const minutes = () => (since ? Math.round((now() - since) / 60000) : 0);

  return { tick, said, minutes };
}

module.exports = { createBreaks, WORK_MS, REST_SEC, AGAIN_MS, RETRY_MS };
