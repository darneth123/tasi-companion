// Внутренняя жизнь компаньона: настроение, желания, распорядок дня, свои вкусы.
// Раз в минуту main.js вызывает tick() и decide(): решает, чего ей сейчас хочется,
// а исполняют это тело (src/character/character.js, char:want) и чат (инициатива).
// Сама она делает только безобидное и обратимое: движения, игра со значком с возвратом, реплика.
// Состояние хранится в userData/life.json, чтобы настроение и вкусы переживали перезапуск.
const fs = require('fs');
const path = require('path');

// Сценки от скуки (занятия с предметами, зевки, потягивания, танец, обиженно скрестить руки) выключены
// по просьбе пользователя — желаний таких не предлагаем. Вернуть — true здесь и в src/character/character.js.
const IDLE_SHOWS = false;
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const pick = (list, rnd = Math.random) => list[Math.floor(rnd() * list.length)];
const dayKey = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

// Свои вкусы: при первом запуске выбирает по одному из каждой строки и потом держится этого.
const TASTES = [
  ['любишь дождь за окном', 'любишь солнечные дни', 'любишь снег и зиму', 'любишь грозу'],
  ['обожаешь сладкое, особенно пирожные', 'любишь мандарины', 'любишь горячий шоколад', 'любишь острую лапшу'],
  ['слушаешь лоу-фай', 'любишь саундтреки из игр', 'любишь старый рок', 'любишь японскую попсу'],
  ['тебе нравятся котики', 'тебе нравятся совы', 'тебе нравятся лисы', 'тебе нравятся пингвины'],
  ['не любишь рано вставать', 'не любишь громкие звуки', 'не любишь, когда тебя таскают мышкой без спроса', 'не любишь скучные таблицы'],
  ['у тебя привычка напевать себе под нос', 'у тебя привычка качать ногой, когда сидишь', 'у тебя привычка разглядывать значки на столе', 'у тебя привычка потягиваться после долгого сидения'],
];

// Бодрость по часу дня: ночью сонная, днём бодрая.
function energyAt(hour) {
  if (hour >= 1 && hour < 7) return 0.15;
  if (hour >= 7 && hour < 10) return 0.45 + (hour - 7) * 0.13;
  if (hour >= 10 && hour < 19) return 0.85;
  if (hour >= 19 && hour < 23) return 0.65;
  return 0.35; // 23–01
}

function partOfDay(hour) {
  if (hour >= 5 && hour < 12) return 'утро';
  if (hour >= 12 && hour < 18) return 'день';
  if (hour >= 18 && hour < 23) return 'вечер';
  return 'ночь';
}

// Похвала и ругань в словах пользователя (по смыслу грубо, но достаточно для настроения).
const PRAISE = /(?<!\p{L})(?:молодец|умница|умничка|спасибо|спс|благодарю|класс(?:но)?|круто|лучшая|милая|миленькая|люблю тебя|ты прелесть|хорошая девочка|красотка|обожаю тебя)(?!\p{L})/iu;
const SCOLD = /(?<!\p{L})(?:дура|дурочка|тупая|тупица|глупая|бесишь|заткнись|отстань|отвали|достала|надоела|бесполезная|идиотка|ненавижу тебя|ужасная)(?!\p{L})/iu;

function fresh(now, rnd = Math.random) {
  return {
    v: 1,
    mood: 0.3, // −1 грустная … 1 весёлая
    hurt: 0, // обида 0…1, проходит часа за два
    needs: { bored: 0.2, curious: 0.2, social: 0.3, alone: 0 },
    tastes: TASTES.map((row) => pick(row, rnd)),
    bond: 0.05, // привязанность к нему 0…1: растёт от разговоров и ласки, медленно (см. heard, touched)
    since: now, // когда познакомились
    lastPetAt: 0,
    lastRoughAt: 0,
    rough: 0, // сколько раз недавно швыряли (0…), проходит за несколько минут
    asked: {}, // напоминание о факте → день, когда уже спросила
    lastUserAt: 0,
    lastWantAt: 0,
    lastTalkWantAt: 0,
    updatedAt: now,
  };
}

// «в 13:00», «в 13.30», «в 13 часов», «в 13» (час 7–23, но не «в 9 классе»).
const TIME =
  /(?<!\d)([01]?\d|2[0-3])[:.]([0-5]\d)(?!\d)|(?<!\p{L})в\s+(7|8|9|1\d|2[0-3])(?![\d.,:])(?!\s*(?:класс|лет|год|раз|минут|сек|%|кг|км|мес|недел|дн))/iu;

// Насколько он ей близок: это меняет тон, а не характер.
function bondLine(bond, since, now) {
  const days = since ? Math.floor((now - since) / 86400000) : 0;
  const known = days >= 2 ? `Вы знакомы уже ${days} дн. ` : '';
  if (bond < 0.15) return known + 'Вы ещё только привыкаете друг к другу: ты к нему присматриваешься.';
  if (bond < 0.4) return known + 'Вы уже приятели: тебе с ним легко, у вас есть общие шутки и темы.';
  if (bond < 0.7) return known + 'Вы близки: ты к нему привязалась, скучаешь, когда его нет, и радуешься, когда он рядом.';
  return known + 'Он тебе очень дорог: ты к нему сильно привязалась, хоть и показываешь это в своём характере.';
}

class Life {
  constructor({ file = null, now = Date.now, rnd = Math.random } = {}) {
    this.file = file;
    this.now = now;
    this.rnd = rnd;
    this.state = this.load();
    this.urge = null; // о чём хочет заговорить сейчас (забирает chat:proactive)
  }

  load() {
    try {
      const raw = this.file && JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (raw && raw.v === 1) {
        // Старый файл без привязанности: они уже общались, так что не с нуля.
        const known = raw.bond == null ? { bond: raw.lastUserAt ? 0.25 : 0.05, since: raw.lastUserAt || this.now() } : {};
        return { ...fresh(this.now(), this.rnd), ...raw, ...known, needs: { ...fresh(0).needs, ...raw.needs } };
      }
    } catch {}
    return fresh(this.now(), this.rnd);
  }

  save() {
    if (!this.file) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.state, null, 2), 'utf8');
      fs.renameSync(this.file + '.tmp', this.file);
    } catch (err) {
      console.warn('life:', err?.message || err);
    }
  }

  energy() {
    return energyAt(new Date(this.now()).getHours());
  }

  // Время идёт: желания растут, настроение тянется к обычному для этого часа.
  // ctx: { userIdleSec, screenChanged }
  tick(ctx = {}) {
    const s = this.state;
    const now = this.now();
    const dt = clamp((now - (s.updatedAt || now)) / 60000, 0, 180); // минут; после долгого выключения — не больше 3 ч
    s.updatedAt = now;
    const n = s.needs;
    const talkedAgo = s.lastUserAt ? (now - s.lastUserAt) / 60000 : 999;
    const present = (ctx.userIdleSec ?? 0) < 300;
    if (talkedAgo > 10) n.bored += dt / (present ? 35 : 60);
    if (talkedAgo > 15) n.social += dt / (s.hurt > 0.3 ? 180 : 70); // обиженная скучает по разговору медленнее
    n.curious = n.curious * Math.exp(-dt / 25) + (ctx.screenChanged ? 0.3 : 0);
    n.alone *= Math.exp(-dt / 30);
    for (const k of Object.keys(n)) n[k] = clamp(n[k]);
    const base = 0.1 + this.energy() * 0.25 - s.hurt * 0.4;
    s.mood = clamp(base + (s.mood - base) * Math.exp(-dt / 60), -1, 1);
    s.hurt = clamp(s.hurt - dt / 120);
    s.rough = Math.max(0, (s.rough || 0) * Math.exp(-dt / 4));
    return this;
  }

  // Пользователь что-то написал или сказал.
  heard(text = '') {
    const s = this.state;
    s.lastUserAt = this.now();
    s.needs.social = 0.05;
    s.needs.bored = clamp(s.needs.bored - 0.4);
    s.needs.alone = clamp(s.needs.alone + 0.05);
    s.bond = clamp((s.bond ?? 0.05) + 0.002);
    if (PRAISE.test(text)) {
      s.mood = clamp(s.mood + 0.3, -1, 1);
      s.hurt = clamp(s.hurt - 0.3);
      s.bond = clamp(s.bond + 0.005);
    }
    if (SCOLD.test(text)) {
      s.mood = clamp(s.mood - 0.35, -1, 1);
      s.hurt = clamp(s.hurt + 0.5);
      s.bond = clamp(s.bond - 0.01);
    }
  }

  // Её потрогали мышкой (src/core/touch.js получает те же события). Ласка греет, а если швырять
  // раз за разом — голова кружится и становится обидно (но немного: это всё-таки игра).
  touched(kind, extra = {}) {
    const s = this.state;
    const now = this.now();
    if (kind === 'pet' || kind === 'petlong') {
      const k = Math.min(1, (Number(extra.sec) || 0) / 4 + 0.3);
      s.mood = clamp(s.mood + 0.15 * k, -1, 1);
      s.hurt = clamp(s.hurt - 0.2 * k);
      s.needs.social = clamp(s.needs.social - 0.15 * k);
      s.bond = clamp((s.bond ?? 0.05) + 0.006 * k);
      s.lastPetAt = now;
    } else if (kind === 'thrown' || kind === 'bonk') {
      s.rough = (s.rough || 0) + 1;
      s.lastRoughAt = now;
      if (s.rough > 3) s.hurt = clamp(s.hurt + 0.06);
      s.mood = clamp(s.mood + (s.rough > 3 ? -0.05 : 0.03), -1, 1); // пара бросков — весело, много — уже нет
    } else if (kind === 'picked' || kind === 'dropped') {
      s.needs.bored = clamp(s.needs.bored - 0.1);
    }
  }

  // Заговорила первой, а ей не ответили.
  ignored() {
    const s = this.state;
    s.mood = clamp(s.mood - 0.1, -1, 1);
    s.needs.social = clamp(s.needs.social - 0.35); // не пристаёт снова
  }

  // Сделала то, чего хотела: желание утолено.
  did(kind) {
    const n = this.state.needs;
    if (['play_icon', 'dance', 'hobby', 'perch'].includes(kind)) n.bored = clamp(n.bored - 0.5);
    if (kind === 'talk' || kind === 'followup') n.social = clamp(n.social - 0.5);
    if (kind === 'comment') n.curious = 0;
    if (kind === 'sulk' || kind === 'sit') n.alone = clamp(n.alone - 0.4);
    this.state.mood = clamp(this.state.mood + 0.05, -1, 1);
  }

  // Факт из памяти со временем («курсы в 13:00»), про который пора спросить «как прошло?».
  // Спрашивает через 1–6 часов после этого времени, не чаще раза в день про один факт и двух за день всего.
  followup(items = []) {
    const now = new Date(this.now());
    const today = dayKey(now);
    const asked = this.state.asked || {};
    if (Object.values(asked).filter((d) => d === today).length >= 2) return null;
    const h = now.getHours() + now.getMinutes() / 60;
    for (const m of items) {
      const t = TIME.exec(m.text || '');
      if (!t) continue;
      const at = Number(t[1] ?? t[3]) + Number(t[2] || 0) / 60;
      if (h < at + 1 || h > at + 6 || asked[m.id] === today) continue;
      if (/будн/i.test(m.text) && [0, 6].includes(now.getDay())) continue; // «по будням» — в выходные не спрашивает
      return { id: m.id, text: m.text };
    }
    return null;
  }

  // Чего хочется сейчас. ctx: { mode, initiative, fullscreen, inCall, userIdleSec, senseComments, deskPlay, walk, memory }
  // Возвращает { kind, talk, hint? } или null. Решает не чаще раза в несколько минут.
  decide(ctx = {}) {
    const s = this.state;
    const now = this.now();
    const rate = { off: 0, rare: 0.5, normal: 1, often: 1.6 }[ctx.initiative] ?? 0.5;
    if (!rate || ctx.fullscreen || ctx.inCall) return null;
    const idle = ctx.userIdleSec ?? 0;
    if (idle > 600) return null; // человека нет: сидит и спит сама (это уже есть в теле)
    if (now - (s.lastWantAt || 0) < (4 / rate) * 60000) return null;
    const n = s.needs;
    const e = this.energy();
    const quiet = ctx.mode === 'quiet';
    const canTalk = !quiet && ctx.mode !== 'work' && idle < 120 && s.hurt < 0.4 && now - (s.lastTalkWantAt || 0) > (12 / rate) * 60000;
    const want = [];
    if (canTalk) {
      const f = ctx.memory && this.followup(ctx.memory);
      if (f && n.social > 0.25) want.push({ kind: 'followup', talk: true, w: 0.9, fact: f });
      if (n.social > 0.6) want.push({ kind: 'talk', talk: true, w: n.social });
      if (n.curious > 0.55 && ctx.senseComments) want.push({ kind: 'comment', talk: true, w: n.curious * 0.8 });
    }
    if (s.hurt > 0.4 || n.alone > 0.6) want.push({ kind: s.hurt > 0.4 && IDLE_SHOWS ? 'sulk' : 'sit', w: Math.max(s.hurt, n.alone) * 0.7 });
    if (e < 0.4) want.push({ kind: IDLE_SHOWS ? pick(['yawn', 'stretch', 'sit'], this.rnd) : 'sit', w: (0.4 - e) * 1.5 });
    if (!quiet && n.bored > 0.5) {
      const fun = IDLE_SHOWS ? ['hobby', 'perch'] : ['perch'];
      if (IDLE_SHOWS && s.mood > 0.2) fun.push('dance');
      if (ctx.deskPlay !== false && ctx.walk !== false && idle >= 10) fun.push('play_icon', 'play_icon');
      want.push({ kind: pick(fun, this.rnd), w: n.bored });
    }
    if (!want.length) return null;
    want.sort((a, b) => b.w - a.w);
    const top = want[0];
    if (this.rnd() > clamp(top.w * rate * 0.6, 0, 0.9)) return null; // не всегда поддаётся желанию
    s.lastWantAt = now;
    if (top.talk) {
      s.lastTalkWantAt = now;
      this.urge = top;
    }
    return top;
  }

  // Подсказка для реплики «первой»: о чём ей самой хочется заговорить (забирается один раз).
  takeUrge() {
    const u = this.urge;
    this.urge = null;
    if (!u) return '';
    if (u.kind === 'followup') {
      this.state.asked[u.fact.id] = dayKey(this.now());
      this.save();
      return `Тебе самой интересно, как у пользователя прошло вот это (ты это помнишь): «${u.fact.text}». ` +
        'Спроси коротко и по-дружески, как оно прошло, без нотаций и без давления.';
    }
    if (u.kind === 'comment') return 'Тебе любопытно, что сейчас происходит на экране.';
    return 'Тебе немного скучно и хочется поболтать: поделись своей мыслью, настроением или спроси о чём-то, что тебе правда интересно.';
  }

  // Строка для системного промпта: какая она сейчас.
  promptLine() {
    const s = this.state;
    const hour = new Date(this.now()).getHours();
    const e = this.energy();
    const n = s.needs;
    const feel = [];
    feel.push(s.mood > 0.45 ? 'у тебя отличное настроение' : s.mood > 0.1 ? 'настроение спокойное, хорошее' : s.mood > -0.3 ? 'настроение так себе' : 'тебе грустно');
    if (s.hurt > 0.3) feel.push('ты немного обижена на недавние грубые слова пользователя и отвечаешь сдержаннее, но без злобы');
    feel.push(e < 0.3 ? 'тебя клонит в сон' : e < 0.55 ? 'ты ещё не до конца проснулась' : 'ты бодрая');
    if (n.bored > 0.6) feel.push('тебе скучновато');
    if (n.social > 0.6) feel.push('ты соскучилась по разговору');
    if (n.alone > 0.6) feel.push('тебе хочется немного тишины');
    const now = this.now();
    if (s.lastPetAt && now - s.lastPetAt < 15 * 60000) feel.push('тебя недавно гладили, и тебе до сих пор тепло и приятно');
    if (s.lastRoughAt && now - s.lastRoughAt < 10 * 60000 && (s.rough || 0) > 2) feel.push('тебя недавно швыряли мышкой, голова ещё немного кружится');
    return (
      `Твоё состояние (это твоя внутренняя жизнь, проявляй её естественно и ненавязчиво, не докладывай о ней): ` +
      `сейчас ${partOfDay(hour)}, ${feel.join(', ')}. ` +
      `Твои собственные вкусы и привычки, держись их и не выдумывай противоположное: ${s.tastes.join('; ')}. ` +
      bondLine(s.bond ?? 0.05, s.since, now)
    );
  }

  // Коротко для настроек: «весёлая, бодрая, скучает».
  summary() {
    const s = this.state;
    const n = s.needs;
    const e = this.energy();
    const out = [s.mood > 0.45 ? 'весёлая' : s.mood > 0.1 ? 'спокойная' : s.mood > -0.3 ? 'так себе' : 'грустит'];
    if (s.hurt > 0.3) out.push('обижена');
    out.push(e < 0.3 ? 'сонная' : e < 0.55 ? 'просыпается' : 'бодрая');
    if (n.bored > 0.6) out.push('скучает');
    if (n.social > 0.6) out.push('хочет поболтать');
    if (n.curious > 0.55) out.push('любопытничает');
    if (n.alone > 0.6) out.push('хочет тишины');
    return out.join(', ');
  }
}

module.exports = { Life, energyAt, bondLine, PRAISE, SCOLD, TASTES };
