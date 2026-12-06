// Мимика: мелкие выражения лица поверх эмоций и губ. Модели VRoid хранят брови, глаза и рот отдельными
// формами (Fcl_BRW_*, Fcl_EYE_*, Fcl_MTH_*): из них собираются «взгляды» — улыбка, ухмылка, любопытство,
// задумчивость, надутые губы и т. д. Пока она говорит, взгляд меняется каждые пару секунд по смыслу фразы,
// брови поднимаются на ударных слогах, иногда она подмигивает; в покое и пока слушает — изредка и слабее.
// Здесь только расчёт весов (без three.js): character.js накладывает их на сетки лица.

// Формы VRoid, которыми пользуется мимика (имя после «Fcl_»).
export const FACE_MORPHS = [
  'BRW_Angry', 'BRW_Fun', 'BRW_Joy', 'BRW_Sorrow', 'BRW_Surprised',
  'EYE_Angry', 'EYE_Joy', 'EYE_Joy_L', 'EYE_Joy_R', 'EYE_Sorrow', 'EYE_Surprised',
  'MTH_Up', 'MTH_Down', 'MTH_Angry', 'MTH_Fun', 'MTH_Joy', 'MTH_Sorrow', 'MTH_Surprised',
  'HA_Fung1',
];

// Взгляды: вес каждой формы и наклон головы (tilt, рад).
export const LOOKS = {
  smile: { m: { MTH_Fun: 0.4, EYE_Joy: 0.15, BRW_Fun: 0.25 }, tilt: 0.04 },
  grin: { m: { MTH_Fun: 0.65, EYE_Joy: 0.4, BRW_Joy: 0.35 }, tilt: 0.06 },
  laugh: { m: { MTH_Joy: 0.45, EYE_Joy: 0.75, BRW_Joy: 0.5 }, tilt: 0.08 },
  smirk: { m: { MTH_Up: 0.45, EYE_Joy_R: 0.35, BRW_Fun: 0.2 }, tilt: -0.05 },
  curious: { m: { BRW_Surprised: 0.55, EYE_Surprised: 0.15, MTH_Up: 0.15 }, tilt: 0.1 },
  surprised: { m: { BRW_Surprised: 0.85, EYE_Surprised: 0.45, MTH_Surprised: 0.3 }, tilt: 0 },
  thoughtful: { m: { BRW_Angry: 0.25, BRW_Sorrow: 0.2, MTH_Down: 0.15 }, tilt: 0.07 },
  pout: { m: { MTH_Down: 0.35, MTH_Sorrow: 0.25, BRW_Sorrow: 0.35 }, tilt: -0.06 },
  shy: { m: { BRW_Sorrow: 0.35, EYE_Joy: 0.3, MTH_Fun: 0.25 }, tilt: -0.09 },
  sympathy: { m: { BRW_Sorrow: 0.55, EYE_Sorrow: 0.2, MTH_Fun: 0.1 }, tilt: 0.08 },
  determined: { m: { BRW_Angry: 0.5, EYE_Angry: 0.2, MTH_Up: 0.1 }, tilt: 0 },
  skeptic: { m: { BRW_Angry: 0.3, EYE_Joy_L: 0.4, MTH_Down: 0.15 }, tilt: -0.08 },
  playful: { m: { MTH_Fun: 0.5, HA_Fung1: 0.6, EYE_Joy_L: 0.25, BRW_Fun: 0.3 }, tilt: 0.09 },
  excited: { m: { BRW_Surprised: 0.45, EYE_Joy: 0.35, MTH_Joy: 0.3 }, tilt: 0.05 },
  dreamy: { m: { EYE_Joy: 0.25, BRW_Sorrow: 0.15, MTH_Fun: 0.2 }, tilt: 0.1 },
  huff: { m: { BRW_Angry: 0.6, MTH_Angry: 0.35, EYE_Angry: 0.25 }, tilt: -0.04 },
};

// Какие взгляды подходят к состоянию и эмоции фразы (повторы — чаще выпадают).
const POOLS = {
  talk: {
    '': ['smile', 'smile', 'curious', 'grin', 'smirk', 'excited', 'thoughtful', 'playful', 'shy', 'dreamy'],
    happy: ['grin', 'laugh', 'excited', 'smile', 'playful'],
    sad: ['sympathy', 'pout', 'dreamy'],
    angry: ['determined', 'huff', 'skeptic'],
    surprised: ['surprised', 'excited', 'curious'],
  },
  idle: ['smile', 'curious', 'dreamy', 'smirk', 'pout', 'thoughtful', 'shy'],
  listen: ['curious', 'smile', 'sympathy', 'thoughtful', 'smile'],
  think: ['thoughtful', 'skeptic', 'curious', 'pout'],
};
const REST_SHARE = { talk: 0.15, listen: 0.35, think: 0.2, idle: 0.6 }; // как часто лицо спокойное
const HOLD = { talk: [1.6, 3.4], listen: [2, 4], think: [2.5, 4.5], idle: [1.5, 3.5] }; // сколько секунд держится взгляд
const WINKY = new Set(['grin', 'playful', 'smirk', 'laugh']);
const isMouth = (name) => name.startsWith('MTH_') || name.startsWith('HA_');

export function createFace(rand = Math.random) {
  const between = (a, b) => a + rand() * (b - a);
  const pick = (list, not) => {
    const ok = list.filter((n) => n !== not);
    const from = ok.length ? ok : list;
    return from[Math.floor(rand() * from.length)];
  };
  const weights = Object.fromEntries(FACE_MORPHS.map((n) => [n, 0]));
  const s = {
    look: '', // текущий взгляд ('' — спокойное лицо)
    power: 0,
    side: 1, // в какую сторону наклон головы
    until: 0, // до какого времени держать, с
    t: 0,
    beat: 0, // всплеск на ударном слоге: брови вверх, кивок
    beatMorph: 'BRW_Surprised', // какие брови: вверх, а в злой или грустной фразе — хмурится или «домиком»
    lastBeat: -9,
    quietAt: -9, // когда рот последний раз был почти закрыт (пауза перед слогом)
    wink: { side: '', t: -1 },
    lastWink: -99,
    tilt: 0,
    state: '',
  };

  function flash(power, emotion) {
    s.beat = power;
    s.lastBeat = s.t;
    s.beatMorph = emotion === 'angry' ? 'BRW_Angry' : emotion === 'sad' ? 'BRW_Sorrow' : 'BRW_Surprised';
  }

  function choose(state, emotion) {
    if (rand() < REST_SHARE[state]) {
      s.look = '';
      s.power = 0;
    } else {
      const pool = state === 'talk' ? POOLS.talk[emotion] || POOLS.talk[''] : POOLS[state];
      s.look = pick(pool, s.look);
      s.power = state === 'idle' ? between(0.4, 0.7) : between(0.65, 1);
      s.side = rand() < 0.5 ? -1 : 1;
      if (state === 'talk' && WINKY.has(s.look) && s.t - s.lastWink > 8 && rand() < 0.2) {
        s.wink = { side: rand() < 0.5 ? 'Left' : 'Right', t: 0 };
        s.lastWink = s.t;
      }
    }
    const [a, b] = HOLD[state];
    s.until = s.t + between(a, b) + (!s.look && state === 'idle' ? between(4, 9) : 0);
  }

  // ctx: { state: 'talk'|'listen'|'think'|'idle'|'sleep', emotion, mouth (0…1), phrase (началась новая фраза), mute (0…1) }
  function update(dt, ctx) {
    s.t += dt;
    const state = POOLS[ctx.state] ? ctx.state : ctx.state === 'sleep' ? 'sleep' : 'idle';
    if (state === 'sleep') {
      s.look = '';
      s.power = 0;
    } else if (state !== s.state || s.t >= s.until || (ctx.phrase && state === 'talk' && rand() < 0.6)) {
      // Начала слушать — коротко вскидывает брови: «да?»
      if (state === 'listen' && s.state !== 'listen') flash(0.8, '');
      choose(state, ctx.emotion || '');
    }
    s.state = state;

    // Ударный слог: рот широко раскрылся вскоре после паузы. Рот открывается плавно, за несколько кадров,
    // поэтому смотрим не на прошлый кадр, а на то, когда он был почти закрыт.
    const mouth = Number(ctx.mouth) || 0;
    if (mouth < 0.2) s.quietAt = s.t;
    if (state === 'talk' && mouth > 0.4 && s.t - s.quietAt < 0.3 && s.t - s.lastBeat > 0.7 && rand() < 0.55) {
      flash(between(0.6, 1), ctx.emotion || '');
    }
    s.beat = Math.max(0, s.beat - dt * 2.2);

    const look = LOOKS[s.look];
    const mute = 1 - Math.min(1, Math.max(0, Number(ctx.mute) || 0)) * 0.75;
    const mouthRoom = 1 - Math.min(0.85, mouth * 1.6); // пока звучат гласные, рот занят речью
    const k = 1 - Math.exp(-6 * dt);
    for (const name of FACE_MORPHS) {
      let target = (look?.m[name] || 0) * s.power * mute;
      if (isMouth(name)) target *= mouthRoom;
      if (name === s.beatMorph) target = Math.max(target, s.beat * 0.6 * mute);
      weights[name] += (target - weights[name]) * k;
    }
    s.tilt += ((look ? look.tilt * s.side * s.power : 0) - s.tilt) * (1 - Math.exp(-3 * dt));

    // Подмигивание: 0,12 с закрыть, 0,15 держать, 0,2 открыть.
    let wink = null;
    if (s.wink.t >= 0) {
      s.wink.t += dt;
      const w = s.wink.t;
      wink = { side: s.wink.side, value: w < 0.12 ? w / 0.12 : w < 0.27 ? 1 : Math.max(0, 1 - (w - 0.27) / 0.2) };
      if (w > 0.47) s.wink.t = -1;
    }
    return { morphs: weights, look: s.look, wink, beat: s.beat, tilt: s.tilt };
  }

  return { update };
}

// Позы рук, пока она говорит: запись «говорит и жестикулирует» и пять своих. Меняются между фразами.
export const TALK_STYLES = ['clip', 'explain', 'chest', 'point', 'clasp', 'hip'];

export function nextTalkStyle(current, rand = Math.random) {
  const other = TALK_STYLES.filter((n) => n !== current);
  return other[Math.floor(rand() * other.length)];
}
