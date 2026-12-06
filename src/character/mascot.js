// Окно 3D-персонажа: прозрачное, поверх всех окон, без значка на панели задач.
// Где стоять и куда идти, решает само окно (src/character), здесь только окно, мышь и меню.
const { BrowserWindow, screen, ipcMain, Menu, powerMonitor } = require('electron');
const path = require('path');
const winwatch = require('../senses/winwatch');
const clicks = require('../senses/clicks');

const PRESETS = [
  [300, 'Маленькая'],
  [400, 'Средняя'],
  [520, 'Большая'],
];
const LOOKS = [
  ['shino', 'Шино'],
  ['vita', 'Вита'],
  ['neko', 'Нэко (кошкодевочка)'],
  ['neko2', 'Мия (кошкодевочка)'],
  ['classic', 'Прежняя Таси'],
];
const customModel = require('./custommodel');
const corner = require('./corner');
const chibiImage = require('./chibiimage');
const RATIO = 0.6; // ширина окна от высоты: хватает места для взмаха рукой
// Свернулась в значок в углу ('tl' | 'tr' | 'bl' | 'br') или у края экрана ('l' | 'r' | 't' | 'b'), пусто — в полный
// рост. Источник правды — настройка characterDock: так значок остаётся на месте и после перезапуска.
let docked = '';
let dockPoint = null; // { x, y } — где её отпустили: по этой точке выбираем экран и место у края

let win = null;
// Курсор над самой моделью (или значком): окно персонажа сейчас ловит мышь (char:ignore). Над прозрачными
// местами окна мышь проходит к окну под ней — там клики и колесо считаются чужими.
let solid = false;
let cursorTimer = null;
let settings = {};
let hooks = {}; // showChat, hideAll, saveSettings — передаёт main.js
let saveTimer = null;
let idle = 0;
// Что сейчас с телом персонажа и что с ним недавно было — для ИИ, чтобы она знала о своём теле.
let body = null; // { act, perch, petting, dragging, air, height }
const bodyEvents = []; // { kind, at, sec }

const EVENT_TEXT = {
  pet: (e) => `тебя гладили по голове${e.sec ? ` (${Math.round(e.sec)} с)` : ''}`,
  picked: () => 'тебя взяли курсором и понесли',
  thrown: () => 'тебя подбросили курсором',
  dropped: () => 'тебя перенесли и отпустили',
  landed: () => 'ты упала и приземлилась',
  jumped: () => 'ты запрыгнула на окно',
  hopdown: () => 'ты спрыгнула с окна',
  slept: () => 'ты заснула',
  woke: () => 'ты проснулась',
  clicked: () => 'на тебя кликнули',
  bonk: () => 'по тебе быстро щёлкнули несколько раз подряд, и ты схватилась за голову',
  startled: () => 'ты вздрогнула: мышь вдруг резко дёрнулась',
  resized: (e) => `тебя сделали ${e.bigger ? 'больше' : 'меньше'}`,
  hidden: () => 'ты спряталась, потому что игра или видео было во весь экран',
  docked: () => 'тебя утащили в угол или к краю экрана, и ты свернулась в маленький чиби-значок',
  undocked: () => 'тебя вытащили из значка, ты снова в полный рост',
};

function ago(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} с назад`;
  return `${Math.round(s / 60)} мин назад`;
}

function bodyEvent(kind, extra = {}) {
  bodyEvents.push({ kind, at: Date.now(), ...extra });
  while (bodyEvents.length > 12) bodyEvents.shift();
}

function bodyNote() {
  if (!win) return 'Сейчас тебя убрали с рабочего стола (персонаж выключен), тела на экране не видно.';
  const lines = [];
  const b = body || {};
  let now = 'стоишь на панели задач';
  if (fsHidden) now = 'спряталась, пока открыта игра или видео во весь экран';
  else if (!win.isVisible()) now = 'скрыта (пользователь спрятал окна)';
  else if (docked) now = `свернулась в маленький чиби-значок ${corner.SPOT_TEXT[docked] || 'на краю экрана'}: видно только маленькую тебя с большой головой, человек может вытащить тебя оттуда мышкой`;
  else if (b.dragging) now = 'висишь на курсоре: тебя держат и несут';
  else if (b.air) now = 'летишь по воздуху';
  else if (b.act === 'sleep' && b.lying) now = 'спишь, лёжа на верхнем краю окна, щекой на ладони';
  else if (b.act === 'sleep') now = `спишь, сидя на краю ${b.perch ? 'окна' : 'панели задач'}`;
  else if (b.act === 'lie') now = 'лежишь на животе на верхнем краю окна, подперев подбородок ладонями и болтая ногами';
  else if (b.act === 'sit') now = `сидишь на краю ${b.perch ? 'окна' : 'панели задач'}, ноги свисают вниз`;
  else if (b.act === 'walk') now = `идёшь${b.perch ? ' по верхнему краю окна' : ' по панели задач'}`;
  else if (b.perch) now = 'стоишь на верхнем краю окна';
  lines.push(`Сейчас ты ${now}.`);
  if (b.petting) lines.push('Прямо сейчас тебя гладят по голове.');
  if (b.height) lines.push(`Твой рост на экране — ${b.height} точек (от 200 до 720).`);
  const recent = bodyEvents.filter((e) => Date.now() - e.at < 10 * 60 * 1000).slice(-6);
  if (recent.length) lines.push(`Недавно: ${recent.map((e) => `${EVENT_TEXT[e.kind]?.(e) || e.kind} (${ago(Date.now() - e.at)})`).join('; ')}.`);
  return lines.join('\n');
}

let fsHidden = false; // спрятана, пока открыта игра или видео во весь экран
let activeWin = null;

// Активное окно Windows: персонаж может на нём сидеть и ехать вместе с ним.
// Во весь экран (игра, фильм) — прячется, чтобы не мешать, и возвращается потом.
let lastGeo = '';
let lastTitle = '';
function onActiveWindow(info) {
  // Заголовок окна меняется часто (вкладки браузера), а персонажу важны место и размер окна.
  const geo = info ? JSON.stringify([info.id, info.x, info.y, info.w, info.h, info.min, info.max, info.full]) : 'null';
  // То же окно, сменился только заголовок — обычно открыли или выбрали другую вкладку: она оглядывается
  // на неё (и иногда запрыгивает). Сам заголовок персонажу не передаём, только где окно.
  const title = info ? `${info.id}|${info.title}` : '';
  if (geo === lastGeo && info && title !== lastTitle && !info.full) send('char:tab', { id: info.id, x: info.x, y: info.y, w: info.w, h: info.h });
  lastTitle = title;
  if (geo === lastGeo) return;
  lastGeo = geo;
  activeWin = info;
  const full = Boolean(info?.full);
  if (full && !fsHidden && win?.isVisible()) {
    fsHidden = true;
    win.hide();
    bodyEvent('hidden');
  } else if (!full && fsHidden) {
    fsHidden = false;
    if (win && hooks.shouldShow?.()) win.showInactive();
  }
  send('char:window', placeOf(info));
}

// Окну персонажа нужно только место окна: заголовок и программа остаются в главном процессе.
const placeOf = (i) => (i ? { id: i.id, x: i.x, y: i.y, w: i.w, h: i.h, min: i.min, max: i.max, full: i.full } : null);
function watchWindows() {
  if (win && settings.characterWindows !== false) winwatch.watch('mascot', onActiveWindow);
  else {
    winwatch.unwatch('mascot');
    lastGeo = '';
    activeWin = null;
    send('char:window', null);
    if (fsHidden && win && hooks.shouldShow?.()) win.showInactive();
    fsHidden = false;
  }
}

function size(s) {
  const height = s.characterHeight || 400;
  return { width: Math.round(height * RATIO), height };
}

// Новый размер, ноги остаются на месте.
function resize(height) {
  const { width } = size({ characterHeight: height });
  const b = win.getBounds();
  win.setBounds({ x: Math.round(b.x + (b.width - width) / 2), y: b.y + b.height - height, width, height });
}

function areaAt(x, y) {
  return screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) }).workArea;
}

function config() {
  const bounds = win.getBounds();
  return {
    mode: settings.mode,
    walk: settings.characterWalk !== false,
    model: settings.characterModel || 'shino',
    customAt: settings.customModelAt || 0, // своя модель сменилась — перезагрузить
    dock: docked, // свернулась в значок в этом углу или у края: окно маленькое, рисуется чиби, а не модель
    chibi: corner.chibiFor(settings.chibiStyle, settings.characterModel || 'shino', settings.chibiCustomAt > 0),
    chibiAt: settings.chibiCustomAt || 0, // своя картинка сменилась — перечитать
    bounds,
    area: docked ? dockArea() : areaAt(bounds.x + bounds.width / 2, bounds.y + bounds.height),
    // Весь экран, а не только рабочая область: сидя на панели задач, ноги свисают поверх неё до низа экрана.
    screen: screen.getDisplayNearestPoint({ x: Math.round(bounds.x + bounds.width / 2), y: Math.round(bounds.y + bounds.height / 2) }).bounds,
  };
}

// Сидит на панели задач, ноги свисают поверх неё. Панель тоже «поверх всех» и после щелчка по ней
// выходит вперёд — раз в секунду поднимаем окно обратно. Над полноэкранной игрой или видео — нет.
function keepAboveTaskbar() {
  if (!win || docked || !win.isVisible()) return;
  const b = win.getBounds();
  const area = areaAt(b.x + b.width / 2, b.y + b.height / 2);
  if (b.y + b.height <= area.y + area.height + 2) return;
  if (winwatch.latest()?.full) return;
  win.moveTop();
}

// ---------- значок в углу экрана ----------

const pointOf = (a) => (Array.isArray(a) && a.length === 2 && a.every(Number.isFinite) ? { x: a[0], y: a[1] } : null);

// Рабочая область экрана, на котором стоит значок.
function dockArea() {
  const b = win?.getBounds();
  const p = dockPoint || (b ? { x: b.x + b.width / 2, y: b.y + b.height / 2 } : { x: 0, y: 0 });
  return areaAt(p.x, p.y);
}

// Поставить окно-значок на его место (после смены разрешения или отключения монитора — заново).
function placeDock() {
  if (!win || !docked) return;
  const b = corner.dockBounds(docked, dockArea(), dockPoint);
  const cur = win.getBounds();
  if (cur.x !== b.x || cur.y !== b.y || cur.width !== b.width || cur.height !== b.height) win.setBounds(b);
}

// Свернуться в значок на месте c (угол или край); point — где её отпустили (экран и место у края).
function dock(c, point) {
  docked = c;
  dockPoint = point;
  placeDock();
  bodyEvent('docked');
  hooks.saveSettings({ characterDock: c, characterDockPoint: [Math.round(point.x), Math.round(point.y)] });
}

// Выйти из угла в полный рост и встать окном в bounds.
function undock(bounds) {
  docked = '';
  dockPoint = null;
  win.setBounds(bounds);
  bodyEvent('undocked');
  hooks.saveSettings({ characterDock: '', characterDockPoint: [] });
}

// Меню «Снова в полный рост»: встаёт на панель задач у того же края экрана.
function leaveCorner() {
  if (!win || !docked) return;
  const { width, height } = size(settings);
  undock(corner.floorBounds(docked, dockArea(), width, height, dockPoint));
  send('char:config', { ...config(), undocked: true });
}

// Меню «Свернуться в значок»: в ближайший к ней угол экрана.
function dockNearest() {
  if (!win || docked) return;
  const b = win.getBounds();
  const p = { x: b.x + b.width / 2, y: b.y + b.height };
  dock(corner.nearestCorner(p, areaAt(p.x, p.y)), p);
  send('char:config', config());
}

// Страховка: если окно оказалось за пределами экранов (бросок, отключили монитор, сменили
// разрешение), ставим её на панель задач ближайшего экрана. Рисовать окно за экраном Windows
// перестаёт, поэтому само окно вернуться не сможет — проверяем отсюда.
function rescue() {
  if (!win || !win.isVisible()) return;
  if (docked) return placeDock(); // значок стоит в своём углу того экрана, где его оставили
  const b = win.getBounds();
  // Мышь над окном — её держат и тащат, не мешаем.
  const m = screen.getCursorScreenPoint();
  if (m.x >= b.x && m.x < b.x + b.width && m.y >= b.y && m.y < b.y + b.height) return;
  const cx = b.x + b.width / 2;
  const area = screen.getDisplayNearestPoint({ x: Math.round(cx), y: Math.round(b.y + b.height / 2) }).workArea;
  const seen =
    cx >= area.x && cx <= area.x + area.width && b.y + b.height * 0.6 >= area.y && b.y + b.height * 0.4 <= area.y + area.height;
  if (seen) return;
  const x = Math.round(Math.min(Math.max(b.x, area.x), area.x + area.width - b.width));
  win.setBounds({ x, y: area.y + area.height - b.height, width: b.width, height: b.height });
  send('char:config', { ...config(), rescued: true });
}

function create(near) {
  const { width, height } = size(settings);
  const area = screen.getPrimaryDisplay().workArea;
  // Встаёт слева от окна чата, на панель задач. Свернулась в значок — сразу в своём углу.
  const x = near ? near.x - width + 30 : area.x + area.width - width - 420;
  const start = docked ? corner.dockBounds(docked, dockArea(), dockPoint) : { x: Math.max(area.x, x), y: area.y + area.height - height, width, height };
  win = new BrowserWindow({
    ...start,
    title: 'Tasi',
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    focusable: false, // клик по персонажу не отнимает фокус у других программ
    show: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setAlwaysOnTop(true, 'floating');
  win.setIgnoreMouseEvents(true, { forward: true });
  solid = false;
  win.loadFile(path.join(__dirname, 'index.html'));
  win.once('ready-to-show', () => hooks.shouldShow?.() && win?.showInactive());
  win.on('closed', () => {
    win = null;
    winwatch.unwatch('mascot');
    lastGeo = '';
    clicks.stop();
    clearInterval(cursorTimer);
    cursorTimer = null;
  });
  // Положение мыши — чтобы следить за ней глазами и не терять её при перетаскивании.
  // Раз в секунду ещё и сколько человек не трогал компьютер: тогда она садится и засыпает.
  let tick = 0;
  cursorTimer = setInterval(() => {
    if (!win || !win.isVisible()) return;
    if (tick % 30 === 15) keepAboveTaskbar();
    if (tick++ % 30 === 0) idle = powerMonitor.getSystemIdleTime();
    win.webContents.send('char:cursor', { ...screen.getCursorScreenPoint(), idle });
  }, 33);
  clicks.start(onClick, onWheel);
}

// Курсор над окном самого Tasi (персонаж, чат): там у персонажа свои реакции. У окна персонажа считается
// только сама модель или значок: прозрачные места вокруг неё пропускают мышь, и клик или колесо там —
// это работа в окне под ней (листают страницу рядом с ней — она это видит).
function overOurs(p) {
  return BrowserWindow.getAllWindows().some((w) => {
    if (!w.isVisible()) return false;
    if (w === win && !solid) return false;
    const b = w.getBounds();
    return p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;
  });
}

// Клик где-то на экране — она оглядывается туда.
function onClick() {
  if (!win || !win.isVisible()) return;
  const p = screen.getCursorScreenPoint();
  if (!overOurs(p)) send('char:click', p);
}

// Человек крутит колесо (листает) — она смотрит туда и иногда запрыгивает на это окно.
// delta — сумма щелчков колеса за ~0,15 с (120 на щелчок; больше нуля — вверх). Над самим Tasi колесо
// меняет её размер или листает чат — это не считаем.
function onWheel(delta) {
  if (!win || !win.isVisible()) return;
  const p = screen.getCursorScreenPoint();
  if (!overOurs(p)) send('char:wheel', { d: delta, x: p.x, y: p.y });
}

function destroy() {
  if (win) win.destroy();
  win = null;
}

// Применить настройки: включить, выключить, поменять размер или режим.
function apply(next, near) {
  settings = next;
  if (next.characterEnabled === false) return destroy();
  const want = next.characterDock || '';
  if (!win) {
    docked = want;
    dockPoint = pointOf(next.characterDockPoint);
    create(near);
    return watchWindows();
  }
  watchWindows();
  // Угол сменили не перетаскиванием (сброс настроек и т. п.) — следуем настройке.
  if (want !== docked) {
    if (want) {
      docked = want;
      dockPoint = pointOf(next.characterDockPoint);
      placeDock();
    } else {
      const { width, height } = size(next);
      const area = dockArea();
      const was = docked;
      const at = dockPoint;
      docked = '';
      dockPoint = null;
      win.setBounds(corner.floorBounds(was, area, width, height, at));
      return win.webContents.send('char:config', { ...config(), undocked: true });
    }
  }
  if (!docked && win.getBounds().height !== size(next).height) resize(size(next).height);
  win.webContents.send('char:config', config());
}

const isVisible = () => Boolean(win && win.isVisible());
const show = () => win && !fsHidden && !win.isVisible() && win.showInactive();
const hide = () => win && win.hide();
const send = (channel, value) => win && !win.isDestroyed() && win.webContents.send(channel, value);

function menu() {
  if (!win) return;
  const sizeItem = ([height, label]) => ({
    label,
    type: 'radio',
    checked: settings.characterHeight === height,
    click: () => hooks.saveSettings({ characterHeight: height }),
  });
  Menu.buildFromTemplate([
    { label: 'Открыть чат', click: () => hooks.showChat() },
    docked
      ? { label: 'Снова в полный рост (или вытащить мышкой)', click: leaveCorner }
      : { label: 'Свернуться в значок (или утащить в угол или к краю экрана)', click: dockNearest },
    {
      label: 'Залезать на окна',
      type: 'checkbox',
      checked: settings.characterWindows !== false,
      click: (item) => hooks.saveSettings({ characterWindows: item.checked }),
    },
    {
      label: 'Гулять по экрану',
      type: 'checkbox',
      checked: settings.characterWalk !== false,
      click: (item) => hooks.saveSettings({ characterWalk: item.checked }),
    },
    {
      label: 'Танцевать под музыку',
      type: 'checkbox',
      checked: settings.musicReact !== false,
      click: (item) => hooks.saveSettings({ musicReact: item.checked }),
    },
    {
      label: 'Напоминать о перерывах',
      type: 'checkbox',
      checked: settings.healthBreaks !== false,
      click: (item) => hooks.saveSettings({ healthBreaks: item.checked }),
    },
    {
      label: 'Ревновать к другим ИИ',
      type: 'checkbox',
      checked: settings.aiJealousy !== false,
      click: (item) => hooks.saveSettings({ aiJealousy: item.checked }),
    },
    { label: 'Размер (или колесо мыши над ней)', submenu: PRESETS.map(sizeItem) },
    {
      label: 'Вид значка (чиби)',
      submenu: corner.CHIBI_STYLES.map(([id, label]) => ({
        label: id === 'custom' && !settings.chibiCustomAt ? 'Своя картинка… (выбрать файл)' : label,
        type: 'radio',
        checked: (settings.chibiStyle || 'lilac') === id,
        click: () => (id === 'custom' && !settings.chibiCustomAt ? hooks.pickChibi?.('idle') : hooks.saveSettings({ chibiStyle: id })),
      })),
    },
    {
      label: 'Внешность',
      submenu: [...LOOKS, ...(settings.customModelName ? [['custom', `Своя: ${settings.customModelName}`]] : [])].map(([id, label]) => ({
        label,
        type: 'radio',
        checked: (settings.characterModel || 'shino') === id,
        click: () => hooks.saveSettings({ characterModel: id }),
      })),
    },
    { type: 'separator' },
    { label: 'Убрать с рабочего стола', click: () => hooks.saveSettings({ characterEnabled: false }) },
    { label: 'Скрыть всё (Ctrl+Shift+Space)', click: () => hooks.hideAll() },
  ]).popup({ window: win });
}

function init(h) {
  hooks = h;
  ipcMain.handle('char:config', () => (win ? config() : null));
  ipcMain.handle('char:window', () => placeOf(activeWin));
  // Своя модель: байты файла (окно персонажа не читает диск само). null — файла нет.
  ipcMain.handle('char:customModel', () => customModel.readModel());
  // Своя картинка значка: байты и тип «молчит» и «говорит» (окно персонажа не читает диск само).
  ipcMain.handle('char:chibiPics', () => chibiImage.readAll());
  ipcMain.handle('char:area', (_e, x, y) => areaAt(Number(x) || 0, Number(y) || 0));
  // Отпустили её: в углу или у края экрана — сворачивается в значок (ответ — новые настройки окна), иначе null.
  ipcMain.handle('char:dock', (_e, x, y) => {
    const p = { x: Number(x), y: Number(y) };
    if (!win) return null;
    if (docked) return config(); // уже значок (например, из меню), пока окно ждало ответа — пусть просто примет это
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    const d = screen.getDisplayNearestPoint({ x: Math.round(p.x), y: Math.round(p.y) });
    const others = screen.getAllDisplays().filter((o) => o.id !== d.id).map((o) => o.bounds);
    const c = corner.spotAt(p, d.workArea, { bounds: d.bounds, others });
    if (!c) return null;
    dock(c, p);
    return config();
  });
  // Значок потянули мышью из угла: снова в полный рост, курсор держит её за пояс.
  ipcMain.handle('char:undock', (_e, x, y) => {
    if (!win) return null;
    if (!docked) return config();
    const b = win.getBounds();
    const p = Number.isFinite(Number(x)) && Number.isFinite(Number(y)) ? { x: Number(x), y: Number(y) } : { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    const { width, height } = size(settings);
    undock(corner.undockBounds(p, areaAt(p.x, p.y), width, height));
    return config();
  });
  ipcMain.on('char:move', (_e, x, y) => {
    if (!win || docked) return; // значок стоит в углу, двигает его только главный процесс
    const { width, height } = size(settings);
    // setBounds, а не setPosition: на экранах с масштабом 125% setPosition понемногу меняет размер окна.
    win.setBounds({ x: Math.round(x), y: Math.round(y), width, height });
  });
  // Колесо мыши над персонажем: меняем размер сразу, а сохраняем, когда колесо остановится.
  ipcMain.on('char:resize', (_e, h) => {
    if (!win || docked) return;
    const height = Math.round(Math.min(720, Math.max(200, Number(h) || 400)));
    settings = { ...settings, characterHeight: height };
    resize(height);
    send('char:config', config());
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => hooks.saveSettings({ characterHeight: height }), 600);
  });
  ipcMain.on('char:ignore', (_e, v) => {
    solid = !v;
    win?.setIgnoreMouseEvents(Boolean(v), { forward: true });
  });
  ipcMain.on('char:open', () => hooks.showChat());
  ipcMain.on('char:body', (_e, m) => {
    if (m?.state && typeof m.state === 'object') body = m.state;
    const kind = typeof m?.event?.kind === 'string' ? m.event.kind : '';
    const extra = { sec: Math.min(600, Math.max(0, Number(m?.event?.sec) || 0)), bigger: Boolean(m?.event?.bigger) };
    if (EVENT_TEXT[kind]) bodyEvent(kind, extra);
    // Прикосновения — живой отклик (src/core/touch.js через main.js).
    if (kind) hooks.onTouch?.(kind, extra);
    // Клик по ней во время предупреждения «сейчас закрою вкладку» — отмена (src/pc/focus.js).
    if (m?.event?.kind === 'clicked') hooks.onClicked?.();
  });
  ipcMain.on('char:menu', menu);
  // Состояние и голос приходят из окна чата и передаются персонажу.
  ipcMain.on('char:state', (_e, s) => send('char:state', s));
  ipcMain.on('char:say', (_e, s) => send('char:say', s));
  const recheck = () => {
    rescue();
    if (win) send('char:config', config());
  };
  screen.on('display-metrics-changed', recheck);
  screen.on('display-removed', recheck);
  setInterval(rescue, 1500);
}

// Её сейчас держат мышкой или она летит: в это время ничего тяжёлого не делаем, чтобы не дёргалась.
const handled = () => Boolean(body && (body.dragging || body.air || body.petting));

// Снимок самой себя (JPEG base64) для описания своей модели; null — окна нет или оно не ответило за 20 с.
async function selfShot() {
  if (!win || win.isDestroyed()) return null;
  const shot = win.webContents.executeJavaScript('window.__selfShot ? window.__selfShot() : null', true);
  return Promise.race([shot, new Promise((r) => setTimeout(() => r(null), 20000))]).catch(() => null);
}

// Где её окно и голова сейчас (для облачка с репликой) и что с телом.
function bodyState() {
  return body || {};
}
function windowBounds() {
  return win && !win.isDestroyed() && win.isVisible() ? win.getBounds() : null;
}

module.exports = { selfShot, init, apply, show, hide, isVisible, send, bodyNote, handled, bodyState, windowBounds, dockedAt: () => docked, stopWatching: () => winwatch.stop(), placeOf };
