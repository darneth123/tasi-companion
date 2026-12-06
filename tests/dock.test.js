'use strict';
// Значок в углу экрана: геометрия углов (src/character/corner.js) и проверка сохранённого угла
// при загрузке настроек (src/core/settings.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tasi-dock-'));
const load = Module._load;
Module._load = function (req, ...rest) {
  if (req === 'electron') return { app: { isPackaged: false, getPath: () => dataDir, on() {} }, safeStorage: { isEncryptionAvailable: () => false } };
  return load.call(this, req, ...rest);
};
const corner = require('../src/character/corner');
const settings = require('../src/core/settings');
const mascot = require('../src/character/mascot');

const AREA = { x: 0, y: 0, width: 2560, height: 1392 }; // экран 2560×1440, панель задач 48 точек
const LEFT_SCREEN = { x: -1920, y: 0, width: 1920, height: 1040 }; // второй монитор слева

test('cornerAt: курсор у каждого из четырёх углов', () => {
  assert.strictEqual(corner.cornerAt({ x: 10, y: 10 }, AREA), 'tl');
  assert.strictEqual(corner.cornerAt({ x: 2550, y: 20 }, AREA), 'tr');
  assert.strictEqual(corner.cornerAt({ x: 5, y: 1380 }, AREA), 'bl');
  assert.strictEqual(corner.cornerAt({ x: 2555, y: 1390 }, AREA), 'br');
});

test('cornerAt: граница зоны включительно, за ней уже не угол', () => {
  assert.strictEqual(corner.cornerAt({ x: corner.ZONE, y: corner.ZONE }, AREA), 'tl');
  assert.strictEqual(corner.cornerAt({ x: corner.ZONE + 1, y: 10 }, AREA), '');
  assert.strictEqual(corner.cornerAt({ x: 10, y: corner.ZONE + 1 }, AREA), '');
});

test('cornerAt: у одного края или посередине — не угол', () => {
  assert.strictEqual(corner.cornerAt({ x: 10, y: 700 }, AREA), '');
  assert.strictEqual(corner.cornerAt({ x: 1280, y: 5 }, AREA), '');
  assert.strictEqual(corner.cornerAt({ x: 1280, y: 700 }, AREA), '');
});

test('cornerAt: курсор над панелью задач (за краем рабочей области) считается у этого края', () => {
  assert.strictEqual(corner.cornerAt({ x: 2559, y: 1430 }, AREA), 'br');
  assert.strictEqual(corner.cornerAt({ x: 3, y: 1439 }, AREA), 'bl');
});

test('cornerAt: экран левее основного (отрицательные координаты)', () => {
  assert.strictEqual(corner.cornerAt({ x: -1915, y: 5 }, LEFT_SCREEN), 'tl');
  assert.strictEqual(corner.cornerAt({ x: -5, y: 1035 }, LEFT_SCREEN), 'br');
  assert.strictEqual(corner.cornerAt({ x: -960, y: 5 }, LEFT_SCREEN), '');
});

test('cornerAt: плохие данные и слишком маленькая область — не угол', () => {
  assert.strictEqual(corner.cornerAt({ x: NaN, y: 5 }, AREA), '');
  assert.strictEqual(corner.cornerAt(null, AREA), '');
  assert.strictEqual(corner.cornerAt({ x: 5, y: 5 }, null), '');
  // Область меньше двух зон: точка одновременно у левого и правого края — угол не угадываем.
  assert.strictEqual(corner.cornerAt({ x: 50, y: 10 }, { x: 0, y: 0, width: 100, height: 1000 }), '');
});

test('dockBounds: значок в своём углу с отступом от краёв', () => {
  const { ICON, MARGIN } = corner;
  assert.deepStrictEqual(corner.dockBounds('tl', AREA), { x: MARGIN, y: MARGIN, width: ICON, height: ICON });
  assert.deepStrictEqual(corner.dockBounds('tr', AREA), { x: 2560 - ICON - MARGIN, y: MARGIN, width: ICON, height: ICON });
  assert.deepStrictEqual(corner.dockBounds('bl', AREA), { x: MARGIN, y: 1392 - ICON - MARGIN, width: ICON, height: ICON });
  assert.deepStrictEqual(corner.dockBounds('br', AREA), { x: 2560 - ICON - MARGIN, y: 1392 - ICON - MARGIN, width: ICON, height: ICON });
  assert.deepStrictEqual(corner.dockBounds('tl', LEFT_SCREEN), { x: -1920 + MARGIN, y: MARGIN, width: ICON, height: ICON });
  // Непонятный угол — правый нижний, а не окно за экраном.
  assert.deepStrictEqual(corner.dockBounds('xx', AREA), corner.dockBounds('br', AREA));
});

test('spotAt: у края — край, в углу — угол, посередине — ничего', () => {
  assert.strictEqual(corner.spotAt({ x: 5, y: 700 }, AREA), 'l');
  assert.strictEqual(corner.spotAt({ x: 2555, y: 700 }, AREA), 'r');
  assert.strictEqual(corner.spotAt({ x: 1280, y: 3 }, AREA), 't');
  assert.strictEqual(corner.spotAt({ x: 1280, y: 1430 }, AREA), 'b'); // над панелью задач
  assert.strictEqual(corner.spotAt({ x: 10, y: 10 }, AREA), 'tl');
  assert.strictEqual(corner.spotAt({ x: corner.EDGE_ZONE + 1, y: 700 }, AREA), '');
  assert.strictEqual(corner.spotAt({ x: 1280, y: 700 }, AREA), '');
  assert.strictEqual(corner.spotAt({ x: -1918, y: 500 }, LEFT_SCREEN), 'l'); // второй монитор
  assert.strictEqual(corner.spotAt({ x: -2, y: 500 }, LEFT_SCREEN), 'r');
  assert.strictEqual(corner.spotAt({ x: NaN, y: 5 }, AREA), '');
  assert.strictEqual(corner.spotAt({ x: 30, y: 500 }, { x: 0, y: 0, width: 60, height: 1000 }), '');
});

test('spotAt с экраном: низ — только у самого края экрана, граница с соседним монитором — не край', () => {
  const MAIN = { x: 0, y: 0, width: 2560, height: 1440 };
  const LEFT = { x: -1920, y: 0, width: 1920, height: 1080 };
  const one = { bounds: MAIN, others: [] };
  // Держат за ноги, она стоит на панели задач — не значок; дотянули до самого низа экрана — значок внизу.
  assert.strictEqual(corner.spotAt({ x: 1280, y: 1385 }, AREA, one), '');
  assert.strictEqual(corner.spotAt({ x: 1280, y: 1420 }, AREA, one), '');
  assert.strictEqual(corner.spotAt({ x: 1280, y: 1439 }, AREA, one), 'b');
  // Слева второй монитор: левый край и левые углы основного — середина рабочего стола.
  const two = { bounds: MAIN, others: [LEFT] };
  assert.strictEqual(corner.spotAt({ x: 3, y: 500 }, AREA, two), '');
  assert.strictEqual(corner.spotAt({ x: 5, y: 5 }, AREA, two), '');
  assert.strictEqual(corner.spotAt({ x: 2555, y: 500 }, AREA, two), 'r');
  // Ниже нижнего края левого монитора соседа нет (он ниже ростом): там левый край основного — снова край.
  assert.strictEqual(corner.spotAt({ x: 3, y: 1200 }, AREA, two), 'l');
  // На самом левом мониторе его правый край — граница с основным.
  const onLeft = { bounds: LEFT, others: [MAIN] };
  assert.strictEqual(corner.spotAt({ x: -2, y: 500 }, LEFT_SCREEN, onLeft), '');
  assert.strictEqual(corner.spotAt({ x: -1918, y: 500 }, LEFT_SCREEN, onLeft), 'l');
});

test('dockBounds у края: напротив точки, где отпустили, и целиком на экране', () => {
  const { ICON, MARGIN } = corner;
  assert.deepStrictEqual(corner.dockBounds('l', AREA, { x: 3, y: 700 }), { x: MARGIN, y: 700 - ICON / 2, width: ICON, height: ICON });
  assert.deepStrictEqual(corner.dockBounds('r', AREA, { x: 2558, y: 300 }), { x: 2560 - ICON - MARGIN, y: 300 - ICON / 2, width: ICON, height: ICON });
  assert.deepStrictEqual(corner.dockBounds('t', AREA, { x: 1000, y: 2 }), { x: 1000 - ICON / 2, y: MARGIN, width: ICON, height: ICON });
  assert.deepStrictEqual(corner.dockBounds('b', AREA, { x: 1000, y: 1430 }), { x: 1000 - ICON / 2, y: 1392 - ICON - MARGIN, width: ICON, height: ICON });
  // Точка у самого угла — значок не вылезает за экран.
  assert.deepStrictEqual(corner.dockBounds('l', AREA, { x: 3, y: 1391 }), { x: MARGIN, y: 1392 - ICON - MARGIN, width: ICON, height: ICON });
  // Без точки — посередине края; на другом мониторе — у его края.
  assert.strictEqual(corner.dockBounds('r', AREA).y, Math.round(696 - ICON / 2));
  assert.strictEqual(corner.dockBounds('l', LEFT_SCREEN, { x: -1919, y: 500 }).x, -1920 + MARGIN);
});

test('floorBounds у верхнего или нижнего края — встаёт под значком', () => {
  assert.deepStrictEqual(corner.floorBounds('b', AREA, 240, 400, { x: 1000, y: 1400 }), { x: 880, y: 992, width: 240, height: 400 });
  assert.deepStrictEqual(corner.floorBounds('t', AREA, 240, 400, { x: 5, y: 2 }), { x: 0, y: 992, width: 240, height: 400 });
  assert.deepStrictEqual(corner.floorBounds('l', AREA, 240, 400), { x: 20, y: 992, width: 240, height: 400 });
  assert.deepStrictEqual(corner.floorBounds('r', AREA, 240, 400), { x: 2300, y: 992, width: 240, height: 400 });
});

test('undockBounds: курсор держит её за пояс', () => {
  assert.deepStrictEqual(corner.undockBounds({ x: 1000, y: 600 }, AREA, 240, 400), { x: 880, y: 420, width: 240, height: 400 });
});

test('undockBounds: окно не уходит за рабочую область дальше прозрачных полей', () => {
  // Из левого верхнего угла: может выйти за край не больше чем на пятую часть окна.
  assert.deepStrictEqual(corner.undockBounds({ x: 10, y: 10 }, AREA, 240, 400), { x: -48, y: -80, width: 240, height: 400 });
  // Из правого нижнего: не ниже панели задач и минимум 80 % ширины на экране.
  const b = corner.undockBounds({ x: 2555, y: 1390 }, AREA, 240, 400);
  assert.strictEqual(b.y, 1392 - 400);
  assert.ok(b.x + 240 * 0.8 <= 2560);
});

test('floorBounds: «Выйти из угла» ставит её на панель задач у того же края', () => {
  assert.deepStrictEqual(corner.floorBounds('bl', AREA, 240, 400), { x: 20, y: 992, width: 240, height: 400 });
  assert.deepStrictEqual(corner.floorBounds('tl', AREA, 240, 400), { x: 20, y: 992, width: 240, height: 400 });
  assert.deepStrictEqual(corner.floorBounds('tr', AREA, 240, 400), { x: 2300, y: 992, width: 240, height: 400 });
  assert.deepStrictEqual(corner.floorBounds('', AREA, 240, 400), { x: 2300, y: 992, width: 240, height: 400 });
});

test('nearestCorner: меню «Свернуться в значок» выбирает ближайший угол', () => {
  assert.strictEqual(corner.nearestCorner({ x: 300, y: 1392 }, AREA), 'bl');
  assert.strictEqual(corner.nearestCorner({ x: 2000, y: 1392 }, AREA), 'br');
  assert.strictEqual(corner.nearestCorner({ x: 300, y: 200 }, AREA), 'tl');
  assert.strictEqual(corner.nearestCorner({ x: 2000, y: 200 }, AREA), 'tr');
  assert.strictEqual(corner.nearestCorner(null, AREA), 'br');
});

test('у каждого угла и края есть описание для её самоощущения', () => {
  for (const c of corner.CORNERS) assert.ok(corner.CORNER_TEXT[c]);
  for (const c of corner.SPOTS) assert.ok(corner.SPOT_TEXT[c]);
});

const writeSettings = (obj) => fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify(obj));

test('настройки: сохранённый угол и точка загружаются как есть', () => {
  writeSettings({ characterDock: 'bl', characterDockPoint: [12, 1380] });
  const s = settings.load();
  assert.strictEqual(s.characterDock, 'bl');
  assert.deepStrictEqual(s.characterDockPoint, [12, 1380]);
});

test('настройки: значок у края загружается', () => {
  for (const edge of ['l', 'r', 't', 'b']) {
    writeSettings({ characterDock: edge, characterDockPoint: [5, 700] });
    assert.strictEqual(settings.load().characterDock, edge);
  }
});

test('настройки: без значка — в полный рост', () => {
  writeSettings({});
  const s = settings.load();
  assert.strictEqual(s.characterDock, '');
  assert.deepStrictEqual(s.characterDockPoint, []);
});

test('настройки: испорченный угол или точка сбрасываются, а не ломают запуск', () => {
  for (const bad of ['xx', 'TL', 42, null, ['tl']]) {
    writeSettings({ characterDock: bad, characterDockPoint: [1, 2] });
    assert.strictEqual(settings.load().characterDock, '', `угол ${JSON.stringify(bad)}`);
  }
  for (const bad of [[1], [1, 'a'], [1, null], 'x', { x: 1, y: 2 }, [1, 2, 3]]) {
    writeSettings({ characterDock: 'tr', characterDockPoint: bad });
    assert.deepStrictEqual(settings.load().characterDockPoint, [], `точка ${JSON.stringify(bad)}`);
  }
});

test('окну персонажа уходит только место активного окна: без заголовка (вкладки) и программы', () => {
  const info = { id: 7, pid: 4242, title: 'Секретная вкладка — Браузер', proc: 'browser', x: 10, y: 20, w: 800, h: 600, min: false, max: true, full: false };
  const sent = mascot.placeOf(info);
  assert.deepStrictEqual(sent, { id: 7, x: 10, y: 20, w: 800, h: 600, min: false, max: true, full: false });
  assert.ok(!JSON.stringify(sent).includes('Секретная'));
  assert.strictEqual(mascot.placeOf(null), null);
});

test.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
