// Значок в углу или у края экрана: её утащили туда, и она свернулась в маленькую чиби-девочку (окно-значок
// держит src/character/mascot.js). Большая голова, маленькое тело, своя внешность (не персонаж из чужой игры
// или аниме). Лицо живое:
// - глаза моргают и следят за курсором;
// - говорит — рот открывается по громкости голоса и принимает форму гласной (а, и, у, э, о), голова кивает в такт;
// - слушает — наклоняет голову, поднимает брови, кивает, вокруг мягкое свечение;
// - думает — смотрит вверх, заколка-звёздочка крутится;
// - спит — глаза закрыты, голова клонится, над ней «z»;
// - радуется (клик, жест из чата) — глаза-дужки ^^, румянец, подпрыгивает и машет рукой;
// - удивлена, грустит, сердится — брови, глаза и рот по эмоции фразы.
// Клик — открыть чат, потянуть — вытащить её из значка. Всё рисует SVG (index.html, .cb-*) и CSS (character.css):
// здесь каждый кадр только числа в CSS-переменных и форма рта. 3D-модель в это время не рисуется.

const DRAG_START = 6; // точек: дальше нажатие уже перетаскивание, а не клик
const EYE_X = 1.5; // насколько зрачки уходят в сторону курсора (единицы рисунка, лицо — около 48)
const EYE_Y = 1.3;
const BEAT_W = 2 * Math.PI * 1.9; // такт под музыку, как у самого персонажа (character.js)
const MOUTH = { x: 50, y: 65 }; // где рот на рисунке
// Наклон всей фигурки к экрану: у левого края она выглядывает вправо, у правого — влево (градусы).
export const LEAN = { l: 10, tl: 6, bl: 6, r: -10, tr: -6, br: -6, t: 0, b: 0 };
const EASED = ['smile', 'hap', 'blush', 'eyeS', 'shut', 'browY', 'browT'];

const ease = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const f2 = (v) => (Math.round(v * 100) / 100).toString();

// Форма рта (путь SVG). open — насколько открыт (0…1), wide — шире «и/э» (до 1) или круглее «у/о» (до −1),
// smile — улыбка (до 1) или грусть (до −1). Закрытый рот — тонкий полумесяц улыбки.
export function mouthPath(open, wide = 0, smile = 0) {
  const o = clamp(Number(open) || 0, 0, 1);
  const w = clamp(Number(wide) || 0, -1, 1);
  const sm = clamp(Number(smile) || 0, -1, 1);
  const hw = Math.max(1.6, 3 + w * 1.6 + o * 1.2);
  const h = o * 7;
  const { x, y } = MOUTH;
  const L = x - hw;
  const R = x + hw;
  if (h < 0.7) {
    const top = y + sm * 2.6;
    return `M${f2(L)} ${y} Q${x} ${f2(top)} ${f2(R)} ${y} Q${x} ${f2(top + 1.1)} ${f2(L)} ${y} Z`;
  }
  const yc = y - sm * 0.8; // уголки рта приподняты в улыбке
  return `M${f2(L)} ${f2(yc)} Q${x} ${f2(y - h * 0.35)} ${f2(R)} ${f2(yc)} Q${x} ${f2(y + h * 1.3 + sm)} ${f2(L)} ${f2(yc)} Z`;
}

// Как выглядит лицо при этом состоянии: цели, к которым мимика плавно идёт.
// s — состояние кадра (см. update); happy — радуется прямо сейчас (клик, жест, курсор над ней);
// mad — трясётся (строгий режим); groove — насколько пританцовывает под музыку (0…1).
export function faceFor(s, { happy = false, mad = false, groove = 0 } = {}) {
  const f = { smile: 0.35, hap: 0, blush: 0.3, eyeS: 1, shut: 0, browY: 0, browT: 0, tilt: 0, hy: 0, open: 0, wide: 0, look: null, angry: 0 };
  if (s.sleeping) return { ...f, shut: 1, smile: 0.15, tilt: 9, hy: 1.8, open: 0.08, blush: 0.4 };
  if (s.thinking) Object.assign(f, { smile: -0.1, tilt: -7, browY: -0.6, look: { x: 1.2, y: -1.3 } });
  if (s.listening) Object.assign(f, { smile: 0.55, tilt: 8, browY: -1, blush: 0.45, open: 0.06 });
  if (s.speaking) Object.assign(f, { smile: 0.45, open: clamp(Number(s.level) || 0, 0, 1) });
  const e = s.emotion || '';
  if (e === 'surprised') Object.assign(f, { eyeS: 1.15, browY: -2.2, open: Math.max(f.open, 0.45), wide: -0.8 });
  if (e === 'sad') Object.assign(f, { smile: -0.7, browT: -14, browY: -0.5, tilt: 4, hy: 0.8 });
  if (e === 'angry' || mad) Object.assign(f, { smile: -0.5, browT: 18, angry: 1 });
  if (happy || e === 'happy') Object.assign(f, { hap: 1, smile: 1, blush: 0.8 });
  if (groove > 0.3 && !s.speaking) Object.assign(f, { hap: Math.max(f.hap, groove * 0.7), smile: Math.max(f.smile, 0.9) });
  if (s.speaking && Array.isArray(s.shape)) {
    const [, i = 0, u = 0, eh = 0, o = 0] = s.shape;
    f.wide = clamp(i + eh - u - o, -1, 1);
  }
  return f;
}

// el — #dock. Колбэки: ignoreMouse(bool) — пропускать ли мышь сквозь окно; onClick(); onMenu();
// onDragStart(x, y) / onDragMove(x, y) / onDragEnd(x, y) — в точках экрана.
export function createDock({ el, ignoreMouse, onClick, onMenu, onDragStart, onDragMove, onDragEnd }) {
  const orb = el.querySelector('.dock-orb');
  const mouth = el.querySelector('.cb-mouth');
  const css = (name, value) => el.style.setProperty(name, value);
  let hover = false;
  let press = null; // { sx, sy, dragging }
  let lastMouth = '';
  const st = { t: 0, blinkIn: 2, blink: -1, bounce: 0, shake: 0, level: 0, spin: 0, ring: 0, ex: 0, ey: 0, lid: 1, groove: 0 };
  // Мимика и голова — плавно.
  Object.assign(st, { smile: 0.35, hap: 0, blush: 0.3, eyeS: 1, shut: 0, browY: 0, browT: 0, mad: 0, open: 0, wide: 0 });
  Object.assign(st, { tilt: 0, hx: 0, hy: 0, lean: 0, sway: 0, ah: 0, ahV: 0 });
  // Кошачьи ушки (вариант «Кошечка»): иногда дёргаются, слушая — торчат, грустит — опущены.
  Object.assign(st, { earIn: 3, earT: 0, earSide: 1, earL: 0, earR: 0 });

  orb.addEventListener('mouseenter', () => {
    hover = true;
    ignoreMouse(false);
  });
  orb.addEventListener('mouseleave', () => {
    hover = false;
    if (!press) ignoreMouse(true);
  });
  // Как у самого персонажа: захват указателя, чтобы отпускание кнопки не терялось за краем окна.
  orb.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    try {
      orb.setPointerCapture(e.pointerId);
    } catch {
      // без захвата тоже работает, просто хуже за пределами окна
    }
    press = { sx: e.screenX, sy: e.screenY, dragging: false };
  });
  orb.addEventListener('pointermove', (e) => {
    if (!press) return;
    if (!(e.buttons & 1)) return end(e, false); // кнопку уже отпустили, а pointerup не пришёл
    if (press.dragging) return onDragMove(e.screenX, e.screenY);
    if (Math.hypot(e.screenX - press.sx, e.screenY - press.sy) < DRAG_START) return;
    press.dragging = true;
    onDragStart(e.screenX, e.screenY);
  });
  function end(e, asClick = true) {
    const p = press;
    press = null;
    if (!p) return;
    if (p.dragging) onDragEnd(e.screenX, e.screenY);
    else if (asClick) {
      st.bounce = 1; // подпрыгивает от радости
      onClick();
    }
    if (!hover) ignoreMouse(true);
  }
  orb.addEventListener('pointerup', (e) => e.button === 0 && end(e));
  orb.addEventListener('pointercancel', (e) => end(e, false));
  orb.addEventListener('lostpointercapture', (e) => end(e, false));
  orb.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    onMenu();
  });

  // Моргание: закрыть 70 мс, подержать 40 мс, открыть 120 мс; раз в 2–6 с.
  function lids(dt, sleeping) {
    st.blinkIn -= dt;
    if (st.blink < 0 && st.blinkIn <= 0) st.blink = 0;
    let open = 1;
    if (st.blink >= 0) {
      st.blink += dt;
      const b = st.blink;
      open = b < 0.07 ? 1 - b / 0.07 : b < 0.11 ? 0 : Math.min(1, (b - 0.11) / 0.12);
      if (b > 0.23) {
        st.blink = -1;
        st.blinkIn = 2 + Math.random() * 4;
      }
    }
    st.lid = ease(st.lid, sleeping ? 0.12 : 1, 3, dt);
    return Math.min(open, st.lid);
  }

  // Куда смотрят зрачки: к курсору (или туда, где листают); думает — вверх; во сне — прямо.
  function gaze(dt, s, face) {
    let tx = 0;
    let ty = 0;
    if (face.look) {
      tx = face.look.x;
      ty = face.look.y;
    } else if (s.look && !s.sleeping) {
      const dx = s.look.x - s.center.x;
      const dy = s.look.y - s.center.y;
      const d = Math.hypot(dx, dy) || 1;
      const k = Math.min(1, d / 250);
      tx = (dx / d) * EYE_X * k;
      ty = (dy / d) * EYE_Y * k;
    }
    st.ex = ease(st.ex, tx, 12, dt);
    st.ey = ease(st.ey, ty, 12, dt);
  }

  // Мимика плавно идёт к целям faceFor: открытие рта — быстро (губы за голосом), остальное — мягче.
  function expression(dt, s, face) {
    st.level = ease(st.level, s.speaking ? s.level : 0, s.level > st.level ? 30 : 10, dt);
    st.open = ease(st.open, face.open, face.open > st.open ? 30 : 16, dt);
    st.wide = ease(st.wide, face.wide, 14, dt);
    for (const k of EASED) st[k] = ease(st[k], face[k], k === 'shut' ? 5 : 9, dt);
    st.mad = ease(st.mad, face.angry, 6, dt);
    // Говорит — брови чуть подпрыгивают на громких слогах.
    const browY = st.browY - (s.speaking ? st.level * 0.9 : 0);
    css('--eyeS', f2(st.eyeS));
    css('--shut', f2(st.shut));
    css('--hap', f2(st.hap));
    css('--blush', f2(clamp(st.blush + (hover ? 0.3 : 0), 0, 1)));
    css('--by', `${f2(browY)}px`);
    css('--bt', `${f2(st.browT)}deg`);
    css('--bt2', `${f2(-st.browT)}deg`);
    css('--mad', f2(st.mad));
    const d = mouthPath(st.open, st.wide, st.smile);
    if (mouth && d !== lastMouth) mouth.setAttribute('d', d);
    lastMouth = d;
  }

  // Голова, волосы и руки: наклон, кивки, покачивание под музыку, пружинка-хохолок.
  function motion(dt, s, face, hop, beat) {
    const lookDir = clamp(st.ex / EYE_X, -1, 1);
    const nod = s.listening ? Math.pow(Math.max(0, Math.sin(st.t * 2.4)), 6) * 2.2 : 0;
    const talk = s.speaking ? Math.sin(st.t * 4.7) * 2.5 * Math.min(1, st.level * 2) : 0;
    const groove = Math.sin(st.t * BEAT_W * 0.5) * 7 * st.groove;
    const tilt = face.tilt * (s.listening && lookDir < -0.2 ? -1 : 1) + lookDir * 4 + talk + groove + Math.sin(st.t * 0.9) * 1.2;
    const hy = face.hy + nod - (s.speaking ? st.level * 1.6 : 0) - beat * 1.2;
    const prevHy = st.hy;
    const prevTilt = st.tilt;
    st.tilt = ease(st.tilt, tilt, 7, dt);
    st.hy = ease(st.hy, hy, 10, dt);
    st.hx = ease(st.hx, lookDir * 1.2, 6, dt);
    st.lean = ease(st.lean, LEAN[s.spot] || 0, 4, dt);
    // Боковые пряди отстают от головы; хохолок — пружинка, его подбрасывают кивки, наклоны и прыжки.
    st.sway = ease(st.sway, -st.tilt * 0.6 + Math.sin(st.t * 1.7) * 2, 3, dt);
    st.ahV += -(st.hy - prevHy) * 60 - (st.tilt - prevTilt) * 3;
    st.ahV += (-90 * st.ah - 7 * st.ahV) * dt;
    st.ah = clamp(st.ah + st.ahV * dt, -30, 30);
    css('--tilt', `${f2(st.tilt)}deg`);
    css('--hx', `${f2(st.hx)}px`);
    css('--hy', `${f2(st.hy)}px`);
    css('--lean', `${f2(st.lean)}deg`);
    css('--sw', `${f2(st.sway)}deg`);
    css('--sw2', `${f2(-st.sway)}deg`);
    css('--ah', `${f2(st.ah)}deg`);
    ears(dt, s);
    // Руки: радуется — машет правой; говорит — руки чуть ходят в такт.
    const wave = st.bounce > 0 ? Math.sin(st.t * 18) * 3 * st.bounce : 0;
    const talkHand = s.speaking ? st.level * 1.4 : 0;
    css('--hl', `${f2(-talkHand)}px`);
    css('--hr', `${f2(-hop * 7 - talkHand)}px`);
    css('--hw', `${f2(wave * 6)}deg`);
  }

  function ears(dt, s) {
    st.earIn -= dt;
    if (st.earIn <= 0) {
      st.earT = 0.3;
      st.earSide = Math.random() < 0.5 ? -1 : 1;
      st.earIn = 2 + Math.random() * 5;
    }
    st.earT = Math.max(0, st.earT - dt);
    const twitch = Math.sin((st.earT / 0.3) * Math.PI) * 14;
    const perk = s.listening ? 7 : 0;
    const droop = s.emotion === 'sad' || s.sleeping ? 18 : 0;
    st.earL = ease(st.earL, -perk - droop - (st.earSide < 0 ? twitch : 0), 14, dt);
    st.earR = ease(st.earR, perk + droop + (st.earSide > 0 ? twitch : 0), 14, dt);
    css('--earl', `${f2(st.earL)}deg`);
    css('--earr', `${f2(st.earR)}deg`);
  }

  // s: { level 0…1 (громкость голоса), shape [а, и, у, э, о] | null (форма рта по звуку), speaking, thinking,
  // listening, sleeping, music, emotion ('' | 'happy' | 'sad' | 'surprised' | 'angry'), happy (радуется),
  // spot (угол или край: куда наклоняться), look: { x, y } | null — куда смотреть (точки экрана),
  // center: { x, y } — центр значка на экране }.
  function update(dt, s) {
    st.t += dt;
    st.bounce = Math.max(0, st.bounce - dt * 1.6);
    st.shake = Math.max(0, st.shake - dt * 1.2);
    const hop = Math.sin(st.bounce * Math.PI) * st.bounce; // короткий подскок, затухает
    // Играет музыка (и она не говорит): подпрыгивает в такт и покачивается.
    st.groove = ease(st.groove, s.music && !s.speaking && !s.sleeping ? 1 : 0, 3, dt);
    const beat = Math.max(0, Math.sin(st.t * BEAT_W)) * st.groove;
    const face = faceFor(s, { happy: Boolean(s.happy) || st.bounce > 0.3 || hover, mad: st.shake > 0.2, groove: st.groove });
    const open = lids(dt, s.sleeping);
    gaze(dt, s, face);
    expression(dt, s, face);
    motion(dt, s, face, hop, beat);
    const breathe = Math.sin(st.t * (s.sleeping ? 1.3 : 2)) * (s.sleeping ? 0.025 : 0.015);
    const scale = 1 + breathe + st.level * 0.04 + (hover ? 0.05 : 0) + hop * 0.06 + beat * 0.03;
    css('--s', scale.toFixed(3));
    css('--jx', `${(st.shake > 0 ? Math.sin(st.t * 55) * 3.5 * st.shake : 0).toFixed(1)}px`);
    css('--jy', `${(-hop * 8 - beat * 3).toFixed(1)}px`);
    css('--ex', `${st.ex.toFixed(2)}px`);
    css('--ey', `${st.ey.toFixed(2)}px`);
    // Во сне и при глазах-дужках открытые глаза спрятаны: их заменяют линии (character.css).
    css('--blink', Math.max(0.08, open).toFixed(2));
    // Заколка-звёздочка: думает — крутится быстро, иначе едва поворачивается и мерцает.
    st.spin = (st.spin + dt * (s.thinking ? 300 : 12)) % 360;
    css('--sr', `${st.spin.toFixed(1)}deg`);
    css('--ss', (s.thinking ? 1.2 : 1 + Math.sin(st.t * 3) * 0.08).toFixed(3));
    // Свечение: слушает — мерцает, говорит — расходится в такт голосу.
    st.ring = ease(st.ring, s.listening ? 0.85 : s.speaking ? Math.min(1, st.level * 1.6) : 0, 8, dt);
    css('--ring', st.ring.toFixed(2));
    css('--rs', (1 + (s.listening ? Math.sin(st.t * 4) * 0.05 : st.level * 0.12)).toFixed(3));
    // «z» во сне — всплывает и тает по кругу; нотка под музыку.
    const zp = (st.t * 0.45) % 1;
    css('--zo', s.sleeping ? (Math.sin(zp * Math.PI) * 0.9).toFixed(2) : '0');
    css('--zy', `${(-zp * 7).toFixed(1)}px`);
    const np = (st.t * 0.6) % 1;
    css('--mo', (Math.sin(np * Math.PI) * st.groove).toFixed(2));
    css('--my', `${(-np * 8).toFixed(1)}px`);
    // Своя картинка: рот открыт — показываем картинку «говорит» (если она есть).
    css('--talk', st.open > 0.15 ? '1' : '0');
  }

  const idlePic = el.querySelector('.cb-pic-idle');
  const talkPic = el.querySelector('.cb-pic-talk');

  return {
    show() {
      document.body.classList.add('docked');
      st.bounce = 1;
    },
    hide() {
      document.body.classList.remove('docked');
      hover = false;
    },
    // Пока её вытаскивают из значка, чиби не видно, но она держит захват мыши: события перетаскивания идут через неё.
    dragOut(on) {
      document.body.classList.toggle('dragout', on);
    },
    // Вариант чиби (CHIBI_STYLES в corner.js; 'custom' — своя картинка).
    setStyle(id) {
      el.setAttribute?.('data-style', String(id || 'lilac'));
    },
    // Своя картинка (как у PNGTuber): idle — «молчит», talk — «говорит» (может не быть). Адреса blob:.
    pictures(idle, talk) {
      idlePic?.setAttribute('href', idle || '');
      talkPic?.setAttribute('href', talk || idle || '');
      el.setAttribute?.('data-talkpic', talk ? '1' : '0');
    },
    wiggle: () => (st.bounce = 1), // жест из чата ((помахать)) или радость — подпрыгивает и машет
    shake: () => (st.shake = 1), // строгий режим: «эй, отвлёкся» — трясётся и хмурится
    update,
  };
}
