// Значок в углу или у края экрана (src/character/mascot.js): куда её отпустили и где стоит окно-значок.
// Место значка — угол ('tl' | 'tr' | 'bl' | 'br') или край ('l' | 'r' | 't' | 'b'); у края значок стоит
// там, где её отпустили (точку хранит настройка characterDockPoint).
// Только геометрия, без Electron — проверяется тестами (tests/dock.test.js).
'use strict';

const ZONE = 64; // точек от угла рабочей области: отпустили курсор ближе — она сворачивается в значок
const EDGE_ZONE = 36; // точек от края: отпустили ближе — значок у этого края (уже угла, чтобы не ловить случайно)
const BOTTOM_ZONE = 8; // нижний край — только у самого низа экрана: там курсор упирается (см. spotAt)
const ICON = 104; // сторона окна-значка, точек (чиби меньше: место, чтобы покачиваться и подпрыгивать)
const MARGIN = 6; // отступ значка от краёв рабочей области
const CORNERS = ['tl', 'tr', 'bl', 'br'];
const EDGES = ['l', 'r', 't', 'b'];
const SPOTS = [...CORNERS, ...EDGES];
const CORNER_TEXT = { tl: 'левом верхнем', tr: 'правом верхнем', bl: 'левом нижнем', br: 'правом нижнем' };
// Где значок — для её самоощущения (mascot.js bodyNote).
const SPOT_TEXT = {
  ...Object.fromEntries(CORNERS.map((c) => [c, `в ${CORNER_TEXT[c]} углу экрана`])),
  l: 'у левого края экрана',
  r: 'у правого края экрана',
  t: 'у верхнего края экрана',
  b: 'у нижнего края экрана',
};

// Вид значка (настройка chibiStyle). Рисунки — в index.html и character.css; 'custom' — своя картинка
// (src/character/chibiimage.js), 'auto' — под внешность персонажа.
const CHIBI_STYLES = [
  ['auto', 'Как внешность персонажа'],
  ['shino', 'Шино — шапочка с ушками, красный топ'],
  ['lilac', 'Сиреневая — каре и звёздочка'],
  ['night', 'Ночка — тёмные длинные волосы'],
  ['snow', 'Снежка — белые хвостики'],
  ['neko', 'Кошечка — с ушками'],
  ['sunny', 'Солнышко — светлые волосы и бант'],
  ['custom', 'Своя картинка (из файла или из интернета)'],
];
const CHIBI_IDS = CHIBI_STYLES.map(([id]) => id);
const CHIBI_BY_MODEL = { shino: 'shino', vita: 'snow', neko: 'neko', neko2: 'neko', classic: 'sunny' };

// Какой рисунок показать: 'auto' — под внешность, 'custom' без своей картинки — обычная сиреневая.
function chibiFor(style, model, hasCustom = false) {
  if (style === 'auto') return CHIBI_BY_MODEL[model] || 'lilac';
  if (style === 'custom') return hasCustom ? 'custom' : 'lilac';
  return CHIBI_IDS.includes(style) ? style : 'lilac';
}

const finite = (p) => Boolean(p) && Number.isFinite(p.x) && Number.isFinite(p.y);

// В каком углу курсор p: 'tl' | 'tr' | 'bl' | 'br' или ''. area — рабочая область экрана без панели задач.
// Курсор над панелью задач (за краем рабочей области) считается у этого края.
function cornerAt(p, area, zone = ZONE) {
  if (!finite(p) || !area) return '';
  const left = p.x - area.x <= zone;
  const right = area.x + area.width - p.x <= zone;
  const top = p.y - area.y <= zone;
  const bottom = area.y + area.height - p.y <= zone;
  if (left === right || top === bottom) return ''; // не у угла (или область меньше двух зон — не угадываем)
  return (top ? 't' : 'b') + (left ? 'l' : 'r');
}

const inside = (r, x, y) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height;

// За этим краем экрана другой монитор (общая граница посередине рабочего стола — не край).
// bounds — весь экран, others — остальные экраны.
function sharedEdge(e, p, bounds, others) {
  if (!bounds || !others?.length) return false;
  const probe = {
    l: [bounds.x - 2, p.y],
    r: [bounds.x + bounds.width + 1, p.y],
    t: [p.x, bounds.y - 2],
    b: [p.x, bounds.y + bounds.height + 1],
  }[e];
  return others.some((d) => inside(d, probe[0], probe[1]));
}

// Куда её отпустили: угол, край или '' (посередине экрана — просто падает). Угол важнее края.
// screen: { bounds — весь экран (с панелью задач), others — другие экраны }. С ним:
// - нижний край — только у самого низа экрана (курсор упирается в край): она стоит на панели задач, и
//   курсор, держащий её за ноги, у низа рабочей области — это не «в значок»;
// - граница с соседним монитором — не край и не угол.
function spotAt(p, area, screen = {}, zone = ZONE, edge = EDGE_ZONE) {
  if (!finite(p) || !area) return '';
  const { bounds, others } = screen;
  const shared = (e) => sharedEdge(e, p, bounds, others);
  const c = cornerAt(p, area, zone);
  if (c) return shared(c[0]) || shared(c[1]) ? '' : c;
  const bottom = bounds ? bounds.y + bounds.height - p.y <= BOTTOM_ZONE : area.y + area.height - p.y <= edge;
  const near = [
    ['l', p.x - area.x <= edge],
    ['r', area.x + area.width - p.x <= edge],
    ['t', p.y - area.y <= edge],
    ['b', bottom],
  ].filter(([e, on]) => on && !shared(e));
  return near.length === 1 ? near[0][0] : ''; // у двух краёв сразу (узкая область) — не угадываем
}

const clampTo = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));

// Где стоит окно-значок на месте spot рабочей области area. У края — напротив точки point, где её отпустили
// (без точки — посередине края); значок целиком внутри рабочей области.
function dockBounds(spot, area, point = null, size = ICON, margin = MARGIN) {
  const c = SPOTS.includes(spot) ? spot : 'br';
  const left = area.x + margin;
  const right = area.x + area.width - size - margin;
  const top = area.y + margin;
  const bottom = area.y + area.height - size - margin;
  const p = finite(point) ? point : { x: area.x + area.width / 2, y: area.y + area.height / 2 };
  const alongX = clampTo(p.x - size / 2, left, right);
  const alongY = clampTo(p.y - size / 2, top, bottom);
  const x = c === 't' || c === 'b' ? alongX : c.includes('l') ? left : right;
  const y = c === 'l' || c === 'r' ? alongY : c.includes('t') ? top : bottom;
  return { x: Math.round(x), y: Math.round(y), width: size, height: size };
}

// Окно в полный рост, когда её вытащили из угла: курсор держит её за пояс (как при обычном перетаскивании),
// окно не уходит за рабочую область.
function undockBounds(p, area, width, height) {
  const x = Math.min(Math.max(p.x - width / 2, area.x - width * 0.2), area.x + area.width - width * 0.8);
  const y = Math.min(Math.max(p.y - height * 0.45, area.y - height * 0.2), area.y + area.height - height);
  return { x: Math.round(x), y: Math.round(y), width, height };
}

// Выйти из значка по меню: встаёт на панель задач у того же края экрана. Значок был у верхнего или нижнего
// края — встаёт под ним (point — где значок).
function floorBounds(spot, area, width, height, point = null) {
  let x = spot === 'l' || spot?.[1] === 'l' ? area.x + 20 : area.x + area.width - width - 20;
  if ((spot === 't' || spot === 'b') && finite(point)) x = clampTo(point.x - width / 2, area.x, area.x + area.width - width);
  return { x: Math.round(x), y: Math.round(area.y + area.height - height), width, height };
}

// Ближайший угол к точке (для «Свернуться в значок» из меню).
function nearestCorner(p, area) {
  if (!finite(p) || !area) return 'br';
  const left = p.x < area.x + area.width / 2;
  const top = p.y < area.y + area.height / 2;
  return (top ? 't' : 'b') + (left ? 'l' : 'r');
}

module.exports = {
  cornerAt,
  spotAt,
  dockBounds,
  undockBounds,
  floorBounds,
  nearestCorner,
  ZONE,
  EDGE_ZONE,
  BOTTOM_ZONE,
  ICON,
  MARGIN,
  CORNERS,
  EDGES,
  SPOTS,
  CORNER_TEXT,
  SPOT_TEXT,
  CHIBI_STYLES,
  CHIBI_IDS,
  chibiFor,
};
