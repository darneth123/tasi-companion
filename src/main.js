const { app, BrowserWindow, dialog, ipcMain, globalShortcut, Tray, Menu, nativeImage, session, screen, shell, powerMonitor, Notification, webContents, net } = require('electron');
const path = require('path');
const fs = require('fs');
// Журнал ошибок подключаем первым, чтобы он ловил ошибки и при загрузке остальных модулей.
require('./core/log').start(app);
const settingsStore = require('./core/settings');
const { ChatSession, listNvidiaModels, userGender, renamedNote, usePersonaCards, hasCustomPersona, complete: chatComplete } = require('./talk/chat');
const { createPersonaStyle } = require('./talk/personastyle');
const { createTouch } = require('./core/touch');
const bubble = require('./character/bubble');
const stt = require('./voice/stt');
const tts = require('./voice/tts');
const { fixName, fixBrave, addressed, isMishearing } = require('./talk/namefix');
const listen = require('./voice/listen');
const memory = require('./talk/memory');
const journal = require('./talk/journal');
const { memorizeLater } = require('./talk/memorize');
const mascot = require('./character/mascot');
const customModel = require('./character/custommodel');
const chibiImage = require('./character/chibiimage');
const looks = require('./character/looks');
const pc = require('./pc/pc');
const senses = require('./senses/senses');
const eyes = require('./senses/eyes');
const hearing = require('./voice/hearing');
const updates = require('./core/updates');
const local = require('./talk/local');
const focus = require('./pc/focus');
const desk = require('./pc/desk');
const { Life } = require('./core/life');
const incall = require('./senses/incall');
const winwatch = require('./senses/winwatch');
const together = require('./senses/together').createTogether();
const media = require('./senses/media');
const discord = require('./discord/discord');

// Мини-чат у края экрана. Большое окно (чат и настройки с боковой панелью) занимает весь рабочий стол.
const WIDTH = 400;
const HEIGHT_COMPACT = 540;
const MARGIN = 16;
let miniBounds = null; // где стоял мини-чат, чтобы вернуть его на место после большого окна

let win = null;
let tray = null;
let allHidden = false; // всё скрыто горячей клавишей или из трея: персонажа тоже не показываем
const chat = new ChatSession();

// Карточка манеры речи по характеру (src/talk/personastyle.js): чтобы разные характеры звучали как разные люди.
// Делается один раз на характер, в фоне, моделью пользователя; лежит в userData/persona-style.json.
let personaStyle = null;
const styleOf = () =>
  (personaStyle ||= createPersonaStyle({ file: path.join(app.getPath('userData'), 'persona-style.json'), complete: chatComplete }));
usePersonaCards((s, custom) => styleOf().cardFor(s, custom));

// Своя картинка пользователя (%APPDATA%\tasi\icon.png) важнее встроенной иконки.
function customIcon() {
  const p = path.join(app.getPath('userData'), 'icon.png');
  return fs.existsSync(p) ? p : null;
}

function appIcon() {
  return customIcon() || path.join(__dirname, 'icon.png');
}

function createWindow() {
  const area = screen.getPrimaryDisplay().workArea;
  win = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT_COMPACT,
    x: area.x + area.width - WIDTH - MARGIN,
    y: area.y + area.height - HEIGHT_COMPACT - MARGIN,
    title: 'Tasi',
    icon: appIcon(),
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Чат прячут в трей, а «Всегда слушать» должно работать и тогда: без этого Chromium
      // притормаживает скрытое окно, и звук с микрофона перестаёт обрабатываться.
      backgroundThrottling: false,
    },
  });
  win.setAlwaysOnTop(true, 'floating');
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.on('closed', () => (win = null));
}

function showChat() {
  allHidden = false;
  if (!win) createWindow();
  win.show();
  win.focus();
  mascot.show();
}

function hideAll() {
  allHidden = true;
  win?.hide();
  mascot.hide();
}

// Ctrl+Shift+Space и трей: открытый чат прячем вместе с персонажем, иначе показываем оба.
function toggleWindow() {
  if (win && win.isVisible()) hideAll();
  else showChat();
}

// Сохранить настройки не из окна чата (меню персонажа, трей) и показать их в чате.
function saveSettings(patch) {
  const s = settingsStore.save(patch);
  applyCharacter(s);
  win?.webContents.send('settings:changed', settingsStore.publicView(s));
  return s;
}

// Своя модель: она один раз рассматривает себя (снимок окна персонажа → модель зрения) и запоминает,
// как выглядит. Повторяем, только если модель сменилась.
let lookingAt = 0;
const SELF_SHOT_TRIES = 3;
const SELF_SHOT_RETRY_MS = 8000;
async function learnCustomLook(s) {
  const at = s.customModelAt || 0;
  if (s.characterModel !== 'custom' || !at || s.customModelLookAt === at || s.characterEnabled === false || lookingAt === at) return;
  lookingAt = at;
  try {
    // На старте окно персонажа может ещё грузить модель — тогда снимка нет; пробуем ещё пару раз.
    let jpeg = null;
    for (let i = 0; i < SELF_SHOT_TRIES && !jpeg; i++) {
      if (i) await new Promise((r) => setTimeout(r, SELF_SHOT_RETRY_MS));
      if (settingsStore.load().customModelAt !== at) return;
      jpeg = await mascot.selfShot();
    }
    const look = jpeg ? looks.cleanLook(await eyes.describeImage(jpeg, looks.DESCRIBE_SELF)) : '';
    const now = settingsStore.load();
    if (look && now.customModelAt === at) saveSettings({ customModelLook: look, customModelLookAt: at });
    else console.warn('своя модель: не получилось себя рассмотреть', jpeg ? 'зрение не ответило' : 'нет снимка');
  } catch (err) {
    console.warn('своя модель: не получилось себя рассмотреть', err?.message || err);
  } finally {
    if (lookingAt === at) lookingAt = 0;
  }
}

function applyCharacter(s) {
  learnCustomLook(s); // ждать не нужно: описание придёт само
  syncUpdates(s);
  mascot.apply(s, win?.getBounds());
  eyes.sync(); // «Смотреть постоянно» включили или выключили
  hearing.sync(); // «Слушать постоянно»
  focus.sync(); // строгий режим: выключили — перестаёт следить
  discord.sync(s).catch((err) => console.warn('discord:', err?.message || err)); // включили, выключили или сменили токен
  if (tray) tray.setContextMenu(trayMenu());
}

// Большое окно: весь рабочий стол того экрана, где стоял мини-чат, и не поверх других окон.
// Мини-чат: прежнее место и размер, поверх всех окон. Не выходим за экран.
function setExpanded(expanded) {
  if (!win) return;
  const b = win.getBounds();
  if (expanded) {
    if (b.width === WIDTH) miniBounds = b;
    win.setAlwaysOnTop(false);
    win.setBounds(screen.getDisplayMatching(b).workArea);
    return;
  }
  const from = miniBounds || { x: b.x + b.width - WIDTH - MARGIN, y: b.y + b.height - HEIGHT_COMPACT - MARGIN };
  const area = screen.getDisplayMatching({ ...from, width: WIDTH, height: HEIGHT_COMPACT }).workArea;
  const x = Math.max(area.x, Math.min(from.x, area.x + area.width - WIDTH));
  const y = Math.max(area.y, Math.min(from.y, area.y + area.height - HEIGHT_COMPACT));
  win.setBounds({ x, y, width: WIDTH, height: HEIGHT_COMPACT });
  win.setAlwaysOnTop(true, 'floating');
}

function createTray() {
  // Иконка трея: src/tray.png (16×16), для экранов с масштабом Electron сам возьмёт tray@2x.png.
  const custom = customIcon();
  const icon = custom
    ? nativeImage.createFromPath(custom).resize({ width: 16, height: 16, quality: 'best' })
    : nativeImage.createFromPath(path.join(__dirname, 'tray.png'));
  tray = new Tray(icon);
  tray.setToolTip(trayTip());
  tray.setContextMenu(trayMenu());
  tray.on('click', toggleWindow);
}

// В подсказке трея видно, смотрит ли и слушает ли компаньон.
function trayTip() {
  const s = settingsStore.load();
  const on = [s.seeEnabled && 'видит экран', s.hearEnabled && (s.hearAlways ? 'слушает звук компьютера постоянно' : 'слышит звук компьютера')].filter(Boolean);
  return on.length ? `Tasi: ${on.join(', ')}` : 'Tasi';
}

function trayMenu() {
  const s = settingsStore.load();
  tray?.setToolTip(trayTip());
  return Menu.buildFromTemplate([
    { label: 'Показать / скрыть (Ctrl+Shift+Space)', click: toggleWindow },
    {
      label: 'Персонаж на рабочем столе',
      type: 'checkbox',
      checked: settingsStore.load().characterEnabled !== false,
      click: (item) => {
        saveSettings({ characterEnabled: item.checked });
        if (item.checked) showChat();
      },
    },
    {
      // Когда чат скрыт, кнопки с ухом не видно: выключить микрофон можно отсюда.
      label: 'Всегда слушать (Ctrl+Shift+L в чате)',
      type: 'checkbox',
      checked: Boolean(settingsStore.load().alwaysListen),
      click: (item) => saveSettings({ alwaysListen: item.checked }),
    },
    // Глаза и уши здесь можно только выключить: включают их в настройках, где объяснено, что это значит.
    { label: 'Видеть экран', type: 'checkbox', checked: true, visible: Boolean(s.seeEnabled), click: () => saveSettings({ seeEnabled: false }) },
    { label: 'Слышать звук компьютера', type: 'checkbox', checked: true, visible: Boolean(s.hearEnabled), click: () => saveSettings({ hearEnabled: false }) },
    { type: 'separator' },
    { label: 'Журнал ошибок', click: () => require('./core/log').file && shell.openPath(require('./core/log').file) },
    { label: 'Выход', click: () => app.quit() },
  ]);
}

// Второй экземпляр не запускаем — просто показываем уже открытое окно.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) showChat();
  });
}

// Своя группа на панели задач Windows (иначе при запуске из исходников там значок Electron).
if (process.platform === 'win32') app.setAppUserModelId('com.tasi.companion');

app.whenReady().then(() => {
  // Разрешаем микрофон, а звук компьютера — только окну чата и только при включённом «Слышать звук компьютера».
  const hearAllowed = (wc) => Boolean(settingsStore.load().hearEnabled) && wc === win?.webContents;
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb, details) => {
    if (permission === 'display-capture') return cb(hearAllowed(wc) || eyes.eyeDisplayFor(wc) != null);
    cb(permission === 'media' && (details.mediaTypes || []).every((t) => t === 'audio'));
  });
  // Звук компьютера (loopback, то, что играет в колонках). Видео Chromium требует вместе со звуком,
  // окно чата сразу его останавливает: картинку экрана так не снимаем.
  session.defaultSession.setDisplayMediaRequestHandler((req, cb) => {
    // Ответ отдаём ровно один раз. Если окно успело закрыться, первый вызов бросает ошибку —
    // второй вызов из catch давал «One-time callback was called more than once».
    let answered = false;
    const answer = (v) => {
      if (answered) return;
      answered = true;
      try {
        cb(v);
      } catch (err) {
        console.warn('display media:', err?.message || err);
      }
    };
    const wc = req.frame && webContents.fromFrame(req.frame);
    // Невидимое окно постоянных глаз: только картинка нужного экрана, без звука.
    const eyeDisplay = eyes.eyeDisplayFor(wc);
    if (eyeDisplay != null) {
      return eyes
        .screenSources()
        .then((sources) => {
          const src = sources.find((x) => String(x.display_id) === String(eyeDisplay)) || sources[0];
          answer(src ? { video: src } : {});
        })
        .catch(() => answer({}));
    }
    if (!hearAllowed(wc)) return answer({});
    eyes
      .screenSources()
      .then((sources) => answer(sources[0] ? { video: sources[0], audio: 'loopback' } : {}))
      .catch(() => answer({}));
  });

  createWindow();
  // Список экранов берём сразу при запуске: потом глаза и слух не стопорят главный поток на первом кадре.
  eyes.screenSources().catch(() => {});
  try {
    createTray();
  } catch {
    // в некоторых окружениях Linux трей недоступен — это не критично
  }
  mascot.init({ showChat, hideAll, saveSettings, pickChibi, shouldShow: () => !allHidden, onClicked: () => focus.cancel('click'), onTouch });
  initFocus();
  desk.init(() => settingsStore.load());
  startLife();
  startMusic();
  applyCharacter(settingsStore.load());
  // Карточку манеры речи делаем сразу, а не на первой реплике: иначе первая реплика звучит «по-общему».
  // Локальную модель ради неё не будим — там карточка сделается при первом разговоре.
  {
    const s0 = settingsStore.load();
    if (s0.provider !== 'local' && hasCustomPersona(s0) && settingsStore.publicView(s0).ready) styleOf().ensure(s0, true);
  }
  globalShortcut.register('CommandOrControl+Shift+Space', toggleWindow);
  pc.initTimers(timerFired);
  pc.warm(); // PowerShell наготове: первое действие на компьютере без задержки на его запуск

  // Загружаем голос и распознавание речи заранее, чтобы первый ответ не ждал.
  setTimeout(() => {
    const { voice = '', voiceUk = '', lang } = settingsStore.load();
    if (lang !== 'uk' && voice.startsWith('neural:')) tts.warmUp(voice.slice(7));
    if (lang !== 'ru' && voiceUk.startsWith('neural:')) tts.warmUp(voiceUk.slice(7));
    stt.setLang(lang);
    stt.warmUp();
    // Своя модель (Ollama): загружаем в видеокарту заранее, иначе первый ответ ждёт загрузку (~5–10 с).
    const s = settingsStore.load();
    if (s.provider === 'local') local.warm(s);
  }, 1500);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

// Выход посреди распознавания речи роняет sherpa-onnx: сначала дожидаемся его (обычно 1–2 с).
let quitting = false;
app.on('before-quit', (e) => {
  if (quitting) return;
  quitting = true;
  e.preventDefault();
  listenWaiting = [];
  // Не ждём дольше 5 секунд, чтобы зависшее распознавание не мешало выйти.
  Promise.race([stt.idle(), new Promise((r) => setTimeout(r, 5000))]).then(() => app.quit());
});

app.on('will-quit', () => {
  discord.stop().catch(() => {});
  eyes.stop();
  media.stop();
  globalShortcut.unregisterAll();
  mascot.stopWatching();
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ---- IPC ----

ipcMain.handle('win:expand', (_e, expanded) => setExpanded(Boolean(expanded)));
ipcMain.handle('win:hide', () => win?.hide());
ipcMain.handle('win:quit', () => app.quit());

// Открываем во внешнем браузере только известные страницы получения ключей.
const KEY_PAGES = {
  nvidia: 'https://build.nvidia.com/settings/api-keys',
  claude: 'https://platform.claude.com/settings/keys',
  fish: 'https://fish.audio/',
  discord: 'https://discord.com/developers/applications',
  ollama: 'https://ollama.com/download',
};
ipcMain.handle('open:keyPage', (_e, which) => {
  if (KEY_PAGES[which]) shell.openExternal(KEY_PAGES[which]);
});

// Ссылки-источники, которые компаньон нашёл в интернете: открываем в браузере только их.
const webLinks = new Set();
ipcMain.handle('open:url', (_e, url) => {
  if (webLinks.has(url)) shell.openExternal(url);
});

// Своя модель персонажа: диалог выбора файла .vrm, проверка и копирование в папку настроек.
customModel.init(app.getPath('userData'));
ipcMain.handle('model:pick', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: 'Своя модель персонажа',
    filters: [{ name: 'Модель VRM', extensions: ['vrm'] }],
    properties: ['openFile'],
  });
  if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
  try {
    const r = await customModel.importModel(res.filePaths[0]);
    if (!r.ok) return r;
    saveSettings({ characterModel: 'custom', customModelName: r.name, customModelAt: r.at });
    return { ok: true, name: r.name };
  } catch (err) {
    console.error('model:pick', err);
    return { ok: false, error: 'не удалось скопировать файл' };
  }
});

// Своя картинка значка (чиби): «молчит» и «говорит» — из файла или по ссылке из интернета.
// Получилось — значок сразу показывает её (chibiStyle: 'custom').
chibiImage.init(app.getPath('userData'));
const chibiKind = (k) => (chibiImage.KINDS.includes(k) ? k : null);
async function chibiSaved(r, kind) {
  if (!r.ok) return r;
  const s = settingsStore.load();
  // Сначала «говорит», а «молчит» ещё нет: значок пока не переключаем, ждём главную картинку.
  const ready = kind === 'idle' || s.chibiCustomAt > 0;
  if (ready) saveSettings({ chibiStyle: 'custom', chibiCustomAt: r.at });
  return { ok: true, status: await chibiImage.status() };
}
async function pickChibi(kind) {
  const k = chibiKind(kind);
  if (!k) return { ok: false, error: 'неизвестная картинка' };
  const res = await dialog.showOpenDialog(win, {
    title: k === 'idle' ? 'Картинка значка: «молчит»' : 'Картинка значка: «говорит»',
    filters: [{ name: 'Картинка', extensions: ['png', 'gif', 'jpg', 'jpeg', 'webp'] }],
    properties: ['openFile'],
  });
  if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
  try {
    return await chibiSaved(await chibiImage.importFile(k, res.filePaths[0]), k);
  } catch (err) {
    console.error('chibi:pick', err?.message || err);
    return { ok: false, error: 'не удалось сохранить картинку' };
  }
}
ipcMain.handle('chibi:pick', (_e, kind) => pickChibi(kind));
ipcMain.handle('chibi:fetch', async (_e, kind, url) => {
  const k = chibiKind(kind);
  if (!k) return { ok: false, error: 'неизвестная картинка' };
  try {
    return await chibiSaved(await chibiImage.download(k, String(url || '').slice(0, 2048), net.fetch), k);
  } catch (err) {
    console.error('chibi:fetch', err?.message || err); // без адреса: в ссылке может быть что-то личное
    return { ok: false, error: 'не удалось сохранить картинку' };
  }
});
ipcMain.handle('chibi:clearTalk', async () => {
  await chibiImage.remove('talk').catch(() => {});
  if (settingsStore.load().chibiCustomAt > 0) saveSettings({ chibiCustomAt: Date.now() });
  return { ok: true, status: await chibiImage.status() };
});
ipcMain.handle('chibi:status', () => chibiImage.status());

// Discord: состояние бота и ссылка-приглашение на сервер (ссылку строим сами из id приложения).
discord.init({
  settings: () => settingsStore.load(),
  // Голос людей из голосового канала распознаётся тем же движком, что и микрофон, на этом компьютере.
  hear: async (audio) => fixBrave(fixName(await stt.transcribe(audio), settingsStore.load().name)),
  warm: () => stt.warmUp(),
  onStatus: (st) => win && !win.webContents.isDestroyed() && win.webContents.send('discord:status', st),
});
ipcMain.handle('discord:status', () => discord.getStatus());
ipcMain.handle('discord:invite', () => {
  const url = discord.getStatus().invite;
  if (url && url.startsWith('https://discord.com/oauth2/authorize?')) shell.openExternal(url);
});

ipcMain.handle('settings:get', () => settingsStore.publicView(settingsStore.load()));

ipcMain.handle('settings:save', (_e, next) => {
  const clean = { ...next };
  // пустое поле ключа означает «не менять»
  if (!clean.apiKey) delete clean.apiKey;
  if (!clean.nvidiaKey) delete clean.nvidiaKey;
  if (!clean.fishKey) delete clean.fishKey;
  if (!clean.discordToken) delete clean.discordToken;
  const old = settingsStore.load();
  const before = old.lang;
  const s = settingsStore.save(clean);
  applyCharacter(s);
  // Сменили характер — сразу готовим карточку манеры речи, чтобы следующий ответ был уже «новой» девушкой.
  // Сменили модель или ключ — прошлая неудача не в счёт, пробуем снова.
  const newBrain = ['provider', 'nvidiaModel', 'localModel', 'apiKey', 'nvidiaKey'].some((k) => k in clean && clean[k] !== old[k]);
  if (newBrain) styleOf().retryNow();
  const newPersona = ['persona', 'name', 'lang', 'swearing'].some((k) => k in clean && clean[k] !== old[k]);
  if ((newPersona || newBrain) && settingsStore.publicView(s).ready) styleOf().ensure(s, hasCustomPersona(s));
  if (s.lang !== before) (stt.setLang(s.lang), stt.warmUp());
  return settingsStore.publicView(s);
});

// Модель распознавания украинского: есть ли она и скачивание по кнопке (прогресс — 'stt:ukProgress').
ipcMain.handle('stt:ukStatus', () => stt.ukStatus());
ipcMain.handle('stt:ukDownload', async (e) => {
  const sender = e.sender;
  try {
    await stt.downloadUk((p) => !sender.isDestroyed() && sender.send('stt:ukProgress', p));
    stt.setLang(settingsStore.load().lang);
    stt.warmUp();
    return { ok: true };
  } catch (err) {
    return { error: err?.message || String(err) };
  }
});

// Метка движения из ответа ((помахать)) — персонажу.
const bodyAction = (name) => mascot.send('char:act', name);

// ---- Память и журнал разговоров (src/talk/memory.js, src/talk/journal.js) ----
// Журнал — все реплики дословно, на этом компьютере. В промпт не кладётся: она заглядывает в него
// командой [[ВСПОМНИТЬ: …]], и тогда ей приходят только подходящие куски.
journal.init(app.getPath('userData'));
const journalOn = (s) => !!s.memoryEnabled && s.journalEnabled !== false;

// Реплики, которые сейчас и так уходят ей в разговоре (столько же, сколько отправляет chat.js): из журнала их не повторяем.
function inConversation(s) {
  const n = s.provider === 'local' ? 16 : 40;
  return new Set(chat.messages.slice(-n).map((m) => (typeof m.content === 'string' ? journal.redact(m.content) : '')).filter(Boolean));
}

// Её «вспомнить»: факты из памяти, не попавшие в промпт, и реплики из журнала.
function recallFor(s, shown) {
  return (query, opts = {}) => {
    const extra = memory.match(query, 5).filter((m) => !shown.some((x) => x.id === m.id));
    const r = journal.search(query, { ...opts, skip: inConversation(s) });
    require('./core/log').write('INFO', `вспомнить: журнал ${r.found}, память ${extra.length}`);
    const facts = extra.length ? `из памяти:\n${extra.map((m) => `- ${m.text}`).join('\n')}\n\n` : '';
    return { text: facts + r.text, found: r.found + extra.length };
  };
}

// Память для промпта: при большом числе фактов — только свежие и подходящие к словам человека
// (остальные она находит через «вспомнить»). Без журнала «вспомнить» нет — тогда все факты.
function withMemory(s, heard = '') {
  if (!s.memoryEnabled) return;
  const shown = journalOn(s) ? memory.pick(heard) : memory.list();
  s.memory = memory.promptBlock(shown);
  if (!journalOn(s)) return;
  s.recall = recallFor(s, shown);
  // «Помнишь, как зовут…?», «сколько я жму?» — заглядываем сразу: модель сама команду почти не даёт
  // (проверено на nemotron), а так ещё и на шаг быстрее. Вопрос о себе — только совпадения по редким словам.
  if (!heard) return;
  const past = journal.asksAboutPast(heard);
  if (!past && !journal.asksAboutSelf(heard)) return;
  const r = past ? s.recall(heard) : s.recall(heard, { strict: true, limit: 3 });
  if (!r.found) return;
  s.recalled = r.text;
  s.recalledAsked = past; // спросил о прошлом прямо или это может пригодиться
}

// В журнал — только состоявшийся обмен: при ошибке провайдера повторная отправка не задвоит реплику.
// heardAt — когда человек это сказал (ответ приходит позже).
function toJournal(s, heard, said, heardAt = Date.now()) {
  if (!journalOn(s) || !said) return;
  if (heard) journal.append('user', heard, heardAt);
  journal.append('assistant', said);
}

ipcMain.handle('chat:send', async (e, text) => {
  const heardAt = Date.now();
  const s = settingsStore.load();
  together.replied(); // смотрим вместе: он ей ответил — можно отзываться как раньше
  withMemory(s, String(text));
  if (life && s.innerLife !== false) {
    life.heard(String(text));
    s.life = life.promptLine();
  }
  s.body = mascot.bodyNote();
  if (s.seeEnabled && s.seeAlways) {
    // Вопрос про экран — сначала свежий кадр под эти слова (своей моделью, не дольше 8 с), потом ответ.
    if (await eyes.fresh(String(text))) e.sender.send('senses:glanced', ['ЭКРАН'], false);
    s.seenLog = eyes.contextText();
  }
  if (hearing.isOn()) s.seenLog = [s.seenLog, hearing.contextText()].filter(Boolean).join('\n\n');
  const sender = e.sender;
  const res = await chat.send(
    s,
    String(text),
    (delta) => {
      if (!sender.isDestroyed()) sender.send('chat:delta', delta);
    },
    (ev) => {
      for (const src of ev.sources || []) if (/^https?:\/\//.test(src.url)) webLinks.add(src.url);
      if (!sender.isDestroyed()) sender.send('chat:web', ev);
    },
    bodyAction,
    (cmd, signal) =>
      cmd.kind === 'ИМЯ'
        ? renameFromChat(sender, s, cmd.arg, String(text))
        : senses.COMMANDS[cmd.kind]
          ? runSense(sender, s, cmd, signal)
          : runPc(sender, cmd, signal),
    // Смех, вздох, интонация ((смешок)) — окну чата, в то же место речи (порядок с chat:delta сохраняется).
    (tag) => {
      if (!sender.isDestroyed()) sender.send('chat:cue', tag);
    }
  );
  // Если пришлось сменить снятую с поддержки модель NVIDIA — запоминаем новую.
  if (res.modelChanged) {
    settingsStore.save({ nvidiaModel: res.modelChanged });
    s.nvidiaModel = res.modelChanged;
  }
  // Пол пользователя, понятый по его словам («я понял»), запоминаем: в новом разговоре он нужен с первой реплики.
  const gender = userGender(chat.messages, s.userGender);
  if (gender && gender !== s.userGender) settingsStore.save({ userGender: gender });
  toJournal(s, String(text), res.aborted && res.text ? `${res.text} …` : res.text, heardAt);
  if (res.text && !res.aborted) sayBubble(res.text);
  // В фоне обновляем память по этому обмену репликами.
  if (s.memoryEnabled && !res.aborted && res.text) {
    memorizeLater(s, String(text), res.text)
      .then(({ added, changed }) => {
        if (changed && !sender.isDestroyed()) sender.send('memory:changed', added);
      })
      .catch((err) => console.warn('memory:', err?.message || err));
  }
  return res;
});

// ---- Управление компьютером ----
// Действие из белого списка (src/pc/pc.js). Интерфейс показывает строку «Запускаю: …» и, если нужно,
// карточку «Да / Нет». Ответ ждём не дольше двух минут, молчание — это «нет».
const confirms = new Map();
let confirmSeq = 0;

function askConfirm(sender, question, detail, signal) {
  if (sender.isDestroyed()) return Promise.resolve({ yes: false });
  const id = ++confirmSeq;
  return new Promise((resolve) => {
    const done = (answer) => {
      if (!confirms.has(id)) return;
      confirms.delete(id);
      clearTimeout(timer);
      if (!sender.isDestroyed()) sender.send('pc:confirmDone', id, Boolean(answer.yes));
      resolve(answer);
    };
    const timer = setTimeout(() => done({ yes: false }), 120000);
    signal?.addEventListener('abort', () => done({ yes: false }));
    confirms.set(id, done);
    // Карточку не прячем в трее: показываем чат, раз нужен ответ.
    if (win && !win.isVisible() && !allHidden) win.show();
    sender.send('pc:confirm', { id, question, detail: detail || '' });
  });
}

ipcMain.handle('pc:answer', (_e, id, yes, said) => {
  confirms.get(Number(id))?.({ yes: Boolean(yes), said: said ? String(said).slice(0, 300) : '' });
});

async function runPc(sender, cmd, signal) {
  const label = pc.COMMANDS[cmd.kind]?.label || cmd.kind;
  const send = (ev) => !sender.isDestroyed() && sender.send('chat:pc', { kind: cmd.kind, arg: cmd.arg, label, ...ev });
  send({ stage: 'start' });
  bodyAction('press'); // персонаж «нажимает кнопку», пока выполняет команду
  const r = await pc.run(cmd, { signal, confirm: (q, detail) => askConfirm(sender, q, detail, signal) });
  send({ stage: r.ok ? 'done' : r.declined ? 'declined' : 'fail', show: r.show || '', error: r.ok ? '' : r.text.split('.')[0] });
  return r;
}

// Новое имя из разговора («теперь тебя зовут Мия» → [[ИМЯ: Мия]]). Сохраняем, только если это имя
// действительно прозвучало в словах пользователя: модель не должна переименовать себя сама.
function renameFromChat(sender, s, arg, userText) {
  const send = (ev) => !sender.isDestroyed() && sender.send('chat:pc', { kind: 'ИМЯ', arg, label: 'Новое имя', ...ev });
  const name = settingsStore.cleanName(arg);
  const fail = (text) => {
    send({ stage: 'fail', error: text.split('.')[0] });
    return { ok: false, text };
  };
  if (!String(arg || '').trim() || name.length > 40) return fail('имя не сохранено: оно пустое или слишком длинное. Спроси, как тебя назвать.');
  if (userText.startsWith('(') || !nameMentioned(name, userText)) {
    return fail(`имя не сохранено: пользователь не называл имя «${name}». Меняй имя, только когда он сам просит и называет новое имя.`);
  }
  const old = s.name;
  if (name === old) {
    send({ stage: 'done', show: name });
    return { ok: true, show: name, text: `тебя и так зовут ${name}, ничего менять не нужно.` };
  }
  const saved = saveSettings({ name });
  s.name = saved.name; // продолжение этого же ответа уже под новым именем
  s.prevName = saved.prevName;
  send({ stage: 'done', show: saved.name });
  return {
    ok: true,
    show: saved.name,
    text: renamedNote(saved.name, old),
  };
}

// Прозвучало ли имя в словах пользователя: целиком или в другом падеже («Мией», «Кирой», «Лили»).
function nameMentioned(name, text) {
  const norm = (w) => w.toLowerCase().replace(/ё/g, 'е');
  const words = (norm(text).match(/[\p{L}\p{M}-]+/gu) || []);
  const parts = norm(name).match(/[\p{L}\p{M}-]+/gu) || [];
  return parts.length > 0 && parts.every((p) => {
    const stem = p.length >= 4 ? p.slice(0, -1) : p.length === 3 ? p.slice(0, 2) : p;
    if (words.some((w) => w === p || (w.startsWith(stem) && w.length <= p.length + 3))) return true;
    // имя латиницей, а сказано кириллицей (или наоборот): «Lily» ↔ «Лили»
    return /[a-z]/.test(p + text.toLowerCase()) && words.some((w) => isMishearing(w, p));
  });
}

// Глаза и уши: строка «Смотрю на экран…» в чате, как у действий на компьютере.
async function runSense(sender, s, cmd, signal) {
  const label = senses.COMMANDS[cmd.kind].label;
  const send = (ev) => !sender.isDestroyed() && sender.send('chat:pc', { kind: cmd.kind, arg: cmd.arg, label, ...ev });
  send({ stage: 'start' });
  const r = await senses.run(cmd, s, signal);
  send({ stage: r.ok ? 'done' : 'fail', show: r.show || '', error: r.ok ? '' : r.show || r.text.split('.')[0] });
  return r;
}

// Строгий режим (src/pc/focus.js): предупреждение с отсчётом в чате, вслух и телом персонажа.
// Чат показываем без фокуса (showInactive): иначе активным станет Tasi, а не окно, которое надо свернуть.
function initFocus() {
  const toChat = (channel, value) => {
    if (!win || win.webContents.isDestroyed()) return;
    if (!allHidden && !win.isVisible()) win.showInactive();
    win.webContents.send(channel, value);
  };
  focus.init({
    settings: () => settingsStore.load(),
    warn: (ev) => toChat('focus:warn', ev),
    done: (ev) => toChat('focus:done', ev),
    info: (text) => toChat('focus:info', text),
    body: (p) => mascot.send('char:attention', p),
  });
}

ipcMain.handle('focus:cancel', () => focus.cancel('stop'));

// Оповещение «Клод закончил»: новый PR или влитый PR на GitHub — звук, фраза вслух и пузырь.
function syncUpdates(s) {
  if (s.githubAlerts === false) updates.stop();
  else updates.start(prAlert);
}

function prAlert(ev) {
  const text = ev.kind === 'merged'
    ? `Обновление влито: ${ev.title}. Перезапусти меня, чтобы оно появилось.`
    : `Клод закончил, есть обновление: ${ev.title}`;
  if (!allHidden) showChat();
  bodyAction('wave');
  if (win && !win.webContents.isDestroyed()) win.webContents.send('gh:update', text);
}

// Сработал таймер или будильник: говорим в чате, вслух и уведомлением Windows.
function timerFired(t) {
  const what = t.kind === 'alarm' ? 'Будильник' : 'Таймер';
  const text = `${what}${t.text ? ': ' + t.text : t.kind === 'alarm' ? '! Время вставать' : '! Время вышло'}${t.late ? ' (сработал, пока я была выключена)' : ''}`;
  try {
    if (Notification.isSupported()) new Notification({ title: 'Tasi', body: text, icon: appIcon() }).show();
  } catch {
    // уведомления отключены — достаточно чата
  }
  if (!allHidden) showChat();
  bodyAction('wave');
  win?.webContents.send('pc:timer', text);
}

ipcMain.handle('memory:list', () => memory.list());
ipcMain.handle('memory:add', (_e, text) => {
  memory.add(String(text), { manual: true });
  return memory.list();
});
ipcMain.handle('memory:update', (_e, id, text) => memory.update(String(id), String(text)));
ipcMain.handle('memory:remove', (_e, id) => memory.remove(String(id)));
ipcMain.handle('memory:clear', () => memory.clear());
ipcMain.handle('journal:stats', () => journal.stats());
ipcMain.handle('journal:open', () => {
  const st = journal.stats();
  if (st.lines) shell.openPath(st.file);
  return st;
});
ipcMain.handle('journal:clear', () => journal.clear());

ipcMain.handle('fish:voices', (_e, key, query) =>
  tts.fishVoices(String(key || '') || settingsStore.load().fishKey, String(query || '').trim())
);

ipcMain.handle('nvidia:models', async (_e, key) => {
  const apiKey = key || settingsStore.load().nvidiaKey;
  if (!apiKey) throw new Error('Сначала вставьте ключ NVIDIA.');
  return listNvidiaModels(apiKey);
});

// ---- Своя модель (Ollama): каталог, скачивание по кнопке, удаление ----
ipcMain.handle('local:catalog', () => local.catalog());
ipcMain.handle('local:pull', async (e, id) => {
  const sender = e.sender;
  return local.pull(String(id), (p) => {
    if (!sender.isDestroyed()) sender.send('local:progress', p);
  });
});
ipcMain.handle('local:cancel', (_e, id) => local.cancelPull(String(id)));
ipcMain.handle('local:remove', (_e, id) => local.remove(String(id)));

// Компаньон заговаривает первым (по таймеру тишины в интерфейсе). Только если пользователь
// сейчас за компьютером, окно не скрыто и режим это разрешает.
// Окну чата уходит { text, speech }: speech — тот же текст с тегами голоса ((смешок) → [chuckling]).
ipcMain.handle('chat:proactive', async (_e, streak, kind) => {
  const text = await proactiveText(streak, kind);
  if (!text) return null;
  sayBubble(text, kind === 'touch'); // отклик на касание — облачком всегда, остальное — если чат закрыт
  return { text, speech: chat.speechFor(text) };
});

async function proactiveText(streak, kind) {
  const s = settingsStore.load();
  const view = settingsStore.publicView(s);
  if (kind === 'touch') {
    clearTimeout(touchTimer); // окно чата спросило — дальше ждём саму модель, сколько бы она ни думала
    if (!view.ready || s.mode === 'quiet') return touch.said(false), null;
    return touchComment(s).then((t) => (toJournal(s, '', t), t));
  }
  // Напоминание о перерыве — забота о здоровье, оно и в рабочем режиме и при выключенной инициативе.
  if (kind === 'break') {
    if (!view.ready || s.mode === 'quiet') return momentDone('break', false), null;
    return breakComment(s).then((t) => (toJournal(s, '', t), t));
  }
  if (!view.ready || s.mode === 'quiet' || s.initiative === 'off') {
    if (kind === 'jealous') momentDone('jealous', false);
    return null;
  }
  if (kind === 'jealous') return jealousComment(s).then((t) => (toJournal(s, '', t), t));
  if (kind === 'watch') return watchComment(s).then((t) => (toJournal(s, '', t), t));
  if (kind === 'music') return musicComment(s).then((t) => (toJournal(s, '', t), t));
  // «Замечает, чем ты занят» (раз в минуту-две): говорит и при свёрнутом чате, если включена озвучка —
  // персонаж-то на экране. Обычная инициатива — только при открытом чате.
  const notice = kind === 'notice' && s.mode === 'chatty' && s.senseComments && (s.seeEnabled || s.hearEnabled);
  if (!win || (!win.isVisible() && !(notice && s.autoSpeak))) return null;
  if (notice && (together.watching() || musicTalking || momentAsked)) return null; // фильм или только что про песню — там свои реплики
  if (powerMonitor.getSystemIdleTime() > 120) return null; // человек отошёл
  withMemory(s);
  if (life && s.innerLife !== false) {
    // Прошлую реплику первой оставили без ответа. Короткие замечания «что вижу» — не в счёт: на них и не надо отвечать.
    if (Number(streak) > 0 && !notice) life.ignored();
    s.urge = life.takeUrge();
    s.life = life.promptLine();
  }
  try {
    s.body = mascot.bodyNote();
    // «Иногда комментировать самой»: только в разговорном режиме, в рабочем и тихом не отвлекаем.
    if (s.mode === 'chatty' && s.senseComments && (s.seeEnabled || s.hearEnabled)) {
      if (s.seeAlways) s.seenNow = eyes.latestLine();
      if (hearing.isOn()) s.heardNow = hearing.latestLine();
      s.seen = await senses.glance(s);
      if (!win?.webContents.isDestroyed()) win?.webContents.send('senses:glanced', ['ЭКРАН', 'ЗВУК'], false);
    }
    const text = await chat.proactive(s, Number(streak) || 0, bodyAction, notice ? 'notice' : '');
    if (text && life) life.did(notice ? 'comment' : 'talk');
    toJournal(s, '', text);
    return text;
  } catch (err) {
    console.warn('proactive:', err?.message || err);
    return null;
  }
}

// ---- Прикосновения (src/core/touch.js) ----
// Персонаж сообщает, что с ней делают мышкой; когда её отпустили, она коротко отзывается словами и голосом.
const touch = createTouch();
const TOUCH_WAIT_MS = 12000; // окно чата было занято и не спросило — не держим следующие касания
let touchNote = '';
let touchTimer = null;

function onTouch(kind, extra) {
  touch.event(kind, extra);
  if (life && settingsStore.load().innerLife !== false) life.touched(kind, extra);
}

setInterval(() => {
  if (!touch.pending() || touch.isAsked() || allHidden || !win || win.webContents.isDestroyed()) return;
  const r = touch.due(mascot.bodyState());
  if (!r) return;
  const s = settingsStore.load();
  if (s.touchTalk === false || !settingsStore.publicView(s).ready || s.mode === 'quiet') return touch.said(false);
  touchNote = r.text;
  require('./core/log').write('INFO', `касание: ${r.sort}`);
  win.webContents.send('watch:moment', 'touch');
  clearTimeout(touchTimer);
  touchTimer = setTimeout(() => touch.isAsked() && touch.said(false), TOUCH_WAIT_MS);
}, 250);

async function touchComment(s) {
  let text = null;
  try {
    s.body = mascot.bodyNote();
    withMemory(s);
    if (life && s.innerLife !== false) s.life = life.promptLine();
    s.seen = touchNote;
    text = await chat.proactive(s, 0, bodyAction, 'touch');
    if (text && life) life.did('talk');
    return text;
  } catch (err) {
    console.warn('touch:', err?.message || err);
    return null;
  } finally {
    clearTimeout(touchTimer);
    // Не сказала (как раз шёл другой ответ или модель не ответила) — паузу не держим, следующее касание не пропадёт.
    touch.said(Boolean(text));
  }
}

// ---- Облачко с репликой над её головой (src/character/bubble.js) ----
// Когда чат закрыт, её слова иначе нигде не видны. force — показать и при открытом чате (отклик на касание).
function bubbleAnchor() {
  const b = mascot.windowBounds();
  if (!b) return null;
  if (mascot.dockedAt()) return { x: b.x + b.width / 2, y: b.y };
  const st = mascot.bodyState();
  const hx = Number.isFinite(st.headX) && st.headX > 0 ? st.headX : b.width / 2;
  const hy = Number.isFinite(st.headY) ? Math.max(0, st.headY) : b.height * 0.1;
  return { x: b.x + hx, y: b.y + hy };
}
function sayBubble(text, force = false) {
  if (!text || allHidden || settingsStore.load().characterBubble === false) return;
  if (!force && win && !win.isDestroyed() && win.isVisible() && !win.isMinimized()) return;
  bubble.show(text, bubbleAnchor);
}

// ---- Смотреть вместе (src/senses/together.js) ----
// Раз в секунду: смотрит ли человек видео и пора ли ей отозваться. Фильм смотрят, не трогая мышь,
// поэтому здесь, в отличие от обычной инициативы, бездействие до двух часов не мешает. Чат при этом
// может быть свёрнут: голос всё равно звучит (если включена озвучка).
let watchAsked = false; // ждём, пока окно чата скажет реплику
const watchInput = (s) => ({
  settings: s,
  fg: winwatch.latest() || eyes.current(),
  idleSec: powerMonitor.getSystemIdleTime(),
  eyesAt: eyes.latestAt(),
  heardAt: hearing.lastHeardAt(),
  quietMs: hearing.quietMs(),
});
setInterval(() => {
  if (allHidden || watchAsked || !win || win.webContents.isDestroyed()) return;
  const s = settingsStore.load();
  if (!settingsStore.publicView(s).ready) return;
  const step = together.tick(watchInput(s));
  if (step === 'start') {
    require('./core/log').write('INFO', 'смотрим вместе: началось видео');
    mascot.send('char:want', 'sit'); // устраивается поудобнее
  } else if (step === 'moment') {
    watchAsked = true;
    win.webContents.send('watch:moment');
    setTimeout(() => (watchAsked = false), 60000); // окно чата было занято и не спросило — попробуем позже
  }
}, 1000);

async function watchComment(s) {
  const input = watchInput(s);
  try {
    s.body = mascot.bodyNote();
    withMemory(s);
    const fg = input.fg;
    s.seen = [
      fg ? `Окно: «${fg.title || fg.proc}» (${fg.proc})${fg.full ? ', во весь экран' : ''}` : '',
      s.seeEnabled && s.seeAlways && eyes.latestLine() ? `Кадр: ${eyes.latestLine()}` : '',
      hearing.isOn() && hearing.recentText(90) ? `Из колонок последние полторы минуты (распознано автоматически, бывают ошибки): «${hearing.recentText(90).slice(-700)}»` : '',
    ]
      .filter(Boolean)
      .join('\n');
    const text = await chat.proactive(s, together.ignored(), bodyAction, 'watch');
    together.said(Boolean(text), input);
    if (!text) return null;
    // Реплика готова, а герои снова заговорили — ждём паузу (до 6 с), иначе лучше промолчать.
    for (let i = 0; i < 30; i++) {
      const q = hearing.quietMs();
      if (q == null || q >= require('./senses/together').GAP_MS) return text;
      await new Promise((r) => setTimeout(r, 200));
    }
    chat.forgetLast();
    return null;
  } catch (err) {
    console.warn('watch:', err?.message || err);
    together.said(false, input);
    return null;
  } finally {
    watchAsked = false;
  }
}

// ---- Музыка (src/senses/media.js) ----
// Раз в секунду: играет ли музыка (Spotify, Яндекс Музыка, YouTube во вкладке сзади…). Играет —
// персонаж пританцовывает и кивает в такт (char:music; названия туда не уходят). Новая песня — иногда
// (в разговорном режиме с «Иногда комментировать самой») коротко отзывается о ней, не чаще раза в 4 минуты.
// Видео, которое смотрят, — не музыка: там «смотрим вместе».
const musicState = media.createMusicState();
const MUSIC_TALK_GAP_MS = 4 * 60000;
const MUSIC_TALK_CHANCE = 0.6;
let musicOn = false;
let musicSentAt = 0;
let musicSaidAt = 0;
let musicTalking = false; // реплика про песню в пути (окно чата спрашивает модель)
const musicApp = (app) => String(app || '').replace(/\.exe$/i, '').replace(/^.*[!\\]/, '').replace(/_[a-z0-9]{10,}$/i, '') || 'плеер';

function canTalkAboutMusic(s) {
  return (
    !allHidden && !musicTalking && win && !win.webContents.isDestroyed() &&
    settingsStore.publicView(s).ready &&
    s.mode === 'chatty' && s.initiative !== 'off' && s.senseComments &&
    !together.watching() && !winwatch.latest()?.full &&
    powerMonitor.getSystemIdleTime() < 120 && // человек отошёл — плейлист играет в пустую комнату, молчим
    Date.now() - musicSaidAt > MUSIC_TALK_GAP_MS &&
    Math.random() < MUSIC_TALK_CHANCE
  );
}

function musicTick() {
  const s = settingsStore.load();
  const st = musicState.tick({ media: media.latest(), fg: winwatch.latest() || eyes.current() });
  const on = st.music && s.musicReact !== false;
  // Окно персонажа могли пересоздать (сменили модель) — напоминаем ему раз в 10 с, пока играет.
  if (on !== musicOn || (on && Date.now() - musicSentAt > 10000)) {
    if (on !== musicOn) require('./core/log').write('INFO', on ? 'музыка: играет' : 'музыка: остановилась');
    musicOn = on;
    musicSentAt = Date.now();
    mascot.send('char:music', on);
  }
  if (on && st.newTrack && canTalkAboutMusic(s)) {
    musicTalking = true;
    win.webContents.send('watch:moment', 'music');
    setTimeout(() => (musicTalking = false), 60000); // окно чата было занято и не спросило — следующая песня
  }
}

function startMusic() {
  media.start();
  setInterval(() => {
    try {
      musicTick();
    } catch (err) {
      console.warn('music:', err?.message || err);
    }
  }, 1000);
}

async function musicComment(s) {
  const m = media.latest();
  try {
    if (!musicOn || !m || m.status !== 'Playing') return null;
    s.body = mascot.bodyNote();
    withMemory(s);
    if (life && s.innerLife !== false) s.life = life.promptLine();
    const what = [m.artist, m.title].filter(Boolean).join(' — ') || 'трек без названия';
    s.seen = `Сейчас у пользователя играет музыка: «${what}» (${musicApp(m.app)}).`;
    const text = await chat.proactive(s, 0, bodyAction, 'music');
    if (text) {
      musicSaidAt = Date.now();
      if (life) life.did('comment');
    }
    return text;
  } catch (err) {
    console.warn('music comment:', err?.message || err);
    return null;
  } finally {
    musicTalking = false;
  }
}

// ---- Перерывы и ревность (src/core/breaks.js, src/senses/rivals.js; идеи из Capri) ----
// Раз в 5 с. Два часа за компьютером без перерыва — зовёт встать и размяться (в разговорном и рабочем
// режиме). Перед глазами 20+ секунд другой ИИ (ChatGPT, Gemini…) — по-доброму ревнует (только в
// разговорном). Не лезет в игру/видео во весь экран, в звонок, пока смотрим вместе или говорим о песне.
// В модель уходит только имя соперника — не заголовок окна.
const breaks = require('./core/breaks').createBreaks();
const jealousy = require('./senses/rivals').createJealousy();
const MOMENT_WAIT_MS = 90000;
let momentAsked = ''; // 'break' | 'jealous' — окно чата спрашивает модель
let momentTimer = null;
let jealousOf = '';

function askMoment(kind) {
  momentAsked = kind;
  win.webContents.send('watch:moment', kind);
  clearTimeout(momentTimer);
  momentTimer = setTimeout(() => momentDone(kind, false), MOMENT_WAIT_MS); // окно было занято и не спросило
}
// Ответ засчитывается один раз: опоздавший ответ после тайм-аута уже ничего не меняет.
function momentDone(kind, spoke) {
  if (momentAsked !== kind) return;
  momentAsked = '';
  clearTimeout(momentTimer);
  (kind === 'break' ? breaks : jealousy).said(spoke);
}

async function momentsTick() {
  const s = settingsStore.load();
  const ok = !allHidden && win && !win.webContents.isDestroyed() && settingsStore.publicView(s).ready;
  const busy =
    !ok || Boolean(momentAsked) || watchAsked || musicTalking || together.watching() ||
    Boolean(winwatch.latest()?.full) || (await incall.inCall());
  const idleSec = powerMonitor.getSystemIdleTime();
  const breakOn = s.healthBreaks !== false && (s.mode === 'chatty' || s.mode === 'work');
  if (breakOn && breaks.tick({ idleSec, blocked: busy || idleSec > 60 })) {
    require('./core/log').write('INFO', `перерыв: сидит ${breaks.minutes()} мин`);
    return askMoment('break');
  }
  const jealousOn = s.aiJealousy !== false && s.mode === 'chatty' && s.initiative !== 'off';
  const rival = jealousy.tick({ fg: winwatch.latest() || eyes.current(), allowed: jealousOn && !busy && idleSec < 60 });
  if (rival) {
    jealousOf = rival;
    require('./core/log').write('INFO', `ревность: ${rival}`);
    askMoment('jealous');
  }
}
setInterval(() => momentsTick().catch((err) => console.warn('moments:', err?.message || err)), 5000);

async function breakComment(s) {
  try {
    s.body = mascot.bodyNote();
    withMemory(s);
    const hours = Math.floor(breaks.minutes() / 60);
    const mins = breaks.minutes() % 60;
    s.seen = `Пользователь сидит за компьютером без перерыва уже ${hours} ч ${mins} мин.`;
    bodyAction('stretch');
    const text = await chat.proactive(s, 0, bodyAction, 'break');
    if (text && life) life.did('comment');
    momentDone('break', Boolean(text));
    return text;
  } catch (err) {
    console.warn('break:', err?.message || err);
    momentDone('break', false);
    return null;
  }
}

async function jealousComment(s) {
  try {
    if (!jealousOf || jealousy.current() !== jealousOf) return momentDone('jealous', false), null; // уже ушёл оттуда
    s.body = mascot.bodyNote();
    withMemory(s);
    if (life && s.innerLife !== false) s.life = life.promptLine();
    s.seen = `Пользователь сейчас открыл другого ИИ-собеседника: ${jealousOf}.`;
    bodyAction('folded');
    const text = await chat.proactive(s, 0, bodyAction, 'jealous');
    if (text && life) life.did('comment');
    momentDone('jealous', Boolean(text));
    return text;
  } catch (err) {
    console.warn('jealous:', err?.message || err);
    momentDone('jealous', false);
    return null;
  }
}

// ---- Внутренняя жизнь (src/core/life.js) ----
// Раз в минуту: время идёт (скука, желание поболтать, сонливость по часам), и она решает, чего хочет.
// Говорить — через инициативу окна чата (life:urge), двигаться — через тело (char:want),
// поиграть со значком — через desk.playOnce (значок всегда возвращается на место).
// Не лезет: игра или видео во весь экран, звонок (микрофон занят другой программой), всё скрыто.
let life = null;
let screenChanged = false;
function startLife() {
  life = new Life({ file: path.join(app.getPath('userData'), 'life.json') });
  const every = (Number(process.env.TASI_LIFE_SECONDS) || 60) * 1000; // для проверки можно чаще
  setInterval(() => lifeTick().catch((err) => console.warn('life:', err?.message || err)), every);
}
async function lifeTick() {
  const s = settingsStore.load();
  if (!life || s.innerLife === false) return;
  const idle = powerMonitor.getSystemIdleTime();
  life.tick({ userIdleSec: idle, screenChanged });
  screenChanged = false;
  const fullscreen = Boolean(winwatch.latest()?.full);
  if (process.env.TASI_DEBUG_LIFE) console.warn('life tick', { idle, fullscreen, call: await incall.inCall(), hidden: allHidden, ready: settingsStore.publicView(s).ready });
  if (allHidden || !settingsStore.publicView(s).ready || fullscreen || (await incall.inCall())) return life.save();
  const want = life.decide({
    mode: s.mode,
    initiative: s.initiative,
    userIdleSec: idle,
    senseComments: s.mode === 'chatty' && s.senseComments && (s.seeEnabled || s.hearEnabled),
    deskPlay: s.deskPlay,
    walk: s.characterWalk,
    memory: s.memoryEnabled ? memory.list() : null,
  });
  if (want) require('./core/log').write('INFO', `life: хочет ${want.kind} (${life.summary()})`);
  if (want?.talk) {
    if (win && !win.webContents.isDestroyed()) win.webContents.send('life:urge', want.kind);
  } else if (want?.kind === 'play_icon') {
    if (await desk.playOnce(true)) life.did('play_icon');
  } else if (want) {
    mascot.send('char:want', want.kind);
    life.did(want.kind);
  }
  life.save();
}
ipcMain.handle('life:summary', () => (life ? life.summary() : ''));

ipcMain.handle('chat:stop', () => chat.stop());
// Её перебили голосом: прервать ответ и оставить в истории только то, что она успела сказать вслух.
// drop — не успела сказать ничего: вопрос и начатый ответ убираем, новая фраза его дополнит.
ipcMain.handle('chat:interrupt', (_e, spoken, drop) => chat.interrupt(String(spoken || '').slice(0, 4000), Boolean(drop)));
ipcMain.handle('chat:reset', () => chat.reset());

ipcMain.handle('stt:transcribe', async (_e, audio) => {
  const samples = audio instanceof Float32Array ? audio : new Float32Array(audio);
  return fixBrave(fixName(await stt.transcribe(samples), settingsStore.load().name));
});

// Пока человек говорит, заранее открываем соединения с ИИ и облачным голосом: TLS-рукопожатие
// (~0,3–1 с) тогда не попадает в задержку ответа. Не чаще раза в 3 с.
let warmedAt = 0;
function warmNetwork() {
  if (Date.now() - warmedAt < 3000) return;
  warmedAt = Date.now();
  const s = settingsStore.load();
  if (s.provider === 'local') local.warm(s); // своя модель: заранее загружаем её в видеокарту
  const urls = s.provider === 'local' ? [] : [s.provider === 'nvidia' ? 'https://integrate.api.nvidia.com/v1/models' : 'https://api.anthropic.com/v1/models'];
  if (s.voice === 'neural:fish') urls.push('https://api.fish.audio/v1/tts');
  for (const url of urls) fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(5000) }).catch(() => {});
}

// ---- Голосовой ввод: «Всегда слушать» и кнопка микрофона ----
// Звук приходит кусками, src/voice/listen.js решает, когда человек договорил. Пока длится пауза, фраза
// уже распознаётся (пробно), поэтому к концу паузы текст обычно готов и второй раз не нужен.
// Если фразы идут быстрее, чем распознаются (телевизор, разговор рядом), очередь не копим:
// ждут не больше двух последних, иначе ответ на «Таси, …» пришёл бы через минуты.
const MAX_WAITING = 2;
let listenWaiting = [];
let listenRunning = false;
let listenError = '';
let listenMic = false; // запись по кнопке микрофона: первая же фраза — это и есть сообщение

async function drainListen() {
  if (listenRunning) return;
  listenRunning = true;
  try {
    while (listenWaiting.length && !quitting) {
      const { sender, phrase, mic } = listenWaiting.shift();
      if (sender.isDestroyed()) continue;
      sender.send('listen:transcribing', true);
      try {
        const name = settingsStore.load().name;
        const raw = phrase.text != null ? phrase.text : await stt.transcribe(phrase.samples);
        const text = fixBrave(fixName(raw, name));
        if (!sender.isDestroyed() && (text || mic)) {
          const named = text && addressed(text, name);
          sender.send('listen:heard', { text: named || text, named: Boolean(named), startedAt: phrase.startedAt, mic });
        }
      } catch (err) {
        console.warn('listen:', err?.message || err);
        if (mic && !sender.isDestroyed()) sender.send('listen:heard', { text: '', mic, error: err?.message || String(err) });
      } finally {
        if (!sender.isDestroyed()) sender.send('listen:transcribing', false);
      }
    }
  } finally {
    listenRunning = false;
  }
}

function queuePhrases(sender, phrases) {
  if (!phrases.length) return;
  for (const phrase of phrases) listenWaiting.push({ sender, phrase, mic: listenMic });
  listenWaiting = listenWaiting.slice(-MAX_WAITING);
  if (listenMic) listen.reset(true); // по кнопке — одна фраза, остальное не слушаем
  drainListen();
}

ipcMain.on('listen:audio', (e, audio) => {
  const sender = e.sender;
  const samples = audio instanceof Float32Array ? audio : new Float32Array(audio);
  let res;
  try {
    res = listen.feed(samples);
  } catch (err) {
    const msg = err?.message || String(err);
    if (msg !== listenError && !sender.isDestroyed()) sender.send('listen:error', msg);
    listenError = msg;
    return;
  }
  if (res.speaking) warmNetwork(); // человек говорит — заранее открываем соединения с ИИ и голосом
  if (!sender.isDestroyed()) sender.send('listen:speech', res.speaking || res.holding); // пока ждём продолжения фразы — тоже «слышу»
  if (res.check) {
    const { id, samples: audioToCheck } = res.check;
    stt
      .transcribe(audioToCheck)
      .then((text) => listen.judge(id, text, settingsStore.load().name))
      .catch(() => {});
  }
  // Человек задумался посреди долгой мысли: окно решит, подать ли короткое «угу» (беседа ли это, включено ли).
  // По кнопке микрофона говорят именно с ней — там «угу» тоже уместно (mic: true).
  if (res.react && !sender.isDestroyed()) {
    const name = settingsStore.load().name;
    sender.send('listen:react', { word: res.react.word, mic: listenMic, named: Boolean(addressed(fixName(res.react.text, name), name)) });
  }
  queuePhrases(sender, res.phrases);
});

ipcMain.on('listen:echo', (_e, ms) => listen.echoed(Number(ms) || 0));

// Сброс: компаньон договорил, режим выключили или поставили на паузу. Всё, что ждало
// распознавания, сказано до этого момента — отвечать на это уже поздно. mic — началась запись по кнопке;
// 'tail' — человек заговорил на её последних словах: звук с начала его речи присылают заново, обрывком он не считается.
ipcMain.on('listen:reset', (_e, mic) => {
  listenError = ''; // после перезапуска снова сообщим об ошибке, если она повторится
  listenWaiting = [];
  listenMic = mic === true;
  listen.reset(Boolean(mic));
});

// Перебивание: пока компаньон говорит или думает, окно присылает звук сюда, а мы отвечаем,
// слышна ли в нём речь (src/voice/listen.js, отдельный VAD). Остальное решает окно: эхо ли это и перебили ли.
let bargeError = false;
ipcMain.on('barge:audio', (e, audio) => {
  const samples = audio instanceof Float32Array ? audio : new Float32Array(audio);
  let speech = false;
  try {
    speech = listen.bargeFeed(samples);
  } catch (err) {
    if (!bargeError) console.warn('barge:', err?.message || err);
    bargeError = true;
  }
  if (!e.sender.isDestroyed()) e.sender.send('barge:vad', speech);
});
ipcMain.on('barge:reset', () => listen.bargeReset());

// Кнопку микрофона нажали ещё раз: не ждём паузы, отдаём сказанное сразу.
ipcMain.on('listen:flush', (e) => {
  const sender = e.sender;
  let phrases = [];
  try {
    phrases = listen.flush();
  } catch (err) {
    console.warn('listen:', err?.message || err);
  }
  if (!phrases.length) {
    if (!sender.isDestroyed()) sender.send('listen:heard', { text: '', mic: true });
    return;
  }
  // Обычно фраза одна. Если частей несколько, склеиваем их и распознаём вместе.
  const one =
    phrases.length === 1
      ? phrases[0]
      : { samples: Float32Array.from(phrases.flatMap((p) => Array.from(p.samples))), startedAt: phrases[0].startedAt, text: null };
  queuePhrases(sender, [one]);
});

// ---- Постоянное зрение (src/senses/eyes.js) ----
eyes.init({
  settings: () => settingsStore.load(),
  // Не смотрим, когда всё скрыто (Ctrl+Shift+Space) и когда человек давно не трогал компьютер.
  // Пока она отвечает или её держат мышкой, видеокарту не занимаем: ответ и движения важнее.
  paused: () =>
    allHidden ? 'всё скрыто'
    : powerMonitor.getSystemIdleTime() > 15 * 60 ? 'вы давно не трогали компьютер'
    : chat.abort ? 'отвечает вам'
    : mascot.handled() ? 'её держат мышкой'
    : '',
  // Сменилось приложение — значок мигнёт, а в разговорном режиме можно отозваться пораньше.
  onChange: (newApp) => {
    screenChanged = true; // любопытство (src/core/life.js)
    if (win && !win.webContents.isDestroyed()) win.webContents.send('senses:glanced', ['ЭКРАН'], newApp);
  },
  onState: (st) => win && !win.webContents.isDestroyed() && win.webContents.send('eyes:status', st),
});
ipcMain.handle('eyes:status', () => eyes.status());

// Звук компьютера из окна чата: держим последние полминуты в памяти (на диск не пишем).
ipcMain.on('ears:audio', (_e, audio) => {
  const samples = audio instanceof Float32Array ? audio : new Float32Array(audio);
  senses.feedAudio(samples);
  if (hearing.isOn()) hearing.feed(samples);
});
ipcMain.on('ears:reset', () => {
  senses.resetAudio();
  hearing.resetStream();
});

// ---- Постоянный слух (src/voice/hearing.js) ----
hearing.init({
  settings: () => settingsStore.load(),
  // Пауза, когда всё скрыто и когда компьютер давно никто не трогал (фильм, забытый на ночь).
  // Порог большой: серию аниме смотрят, не трогая мышь.
  paused: () => (allHidden ? 'всё скрыто' : powerMonitor.getSystemIdleTime() > 2 * 60 * 60 ? 'вы давно не трогали компьютер' : ''),
  nowPlaying: () => senses.nowPlaying(),
  onState: (st) => win && !win.webContents.isDestroyed() && win.webContents.send('hearing:status', st),
  onHeard: () => win && !win.webContents.isDestroyed() && win.webContents.send('hearing:heard'),
});
ipcMain.handle('hearing:status', () => hearing.status());

ipcMain.handle('tts:voices', () => tts.availableVoices());

// Озвучка потоком (Fish Audio): куски звука уходят в окно по мере прихода, 'tts:chunk' с номером запроса.
// Последнее сообщение — { done: true } и, если поток не получился, целый результат запасного голоса.
// Обычный синтез тоже можно отменить по номеру (компаньона перебили): фразы из очереди тогда не синтезируются.
const ttsStreams = new Map(); // номер запроса → AbortController

// Язык фразы для Fish Audio и его запасного голоса: украинские буквы или украинский режим.
const phraseLang = (text, s) => (s.lang === 'uk' || /[іїєґ]/i.test(text) ? 'uk' : 'ru');

ipcMain.handle('tts:speak', async (_e, text, voiceId, rate, reqId) => {
  const s = settingsStore.load();
  const { fishKey, fishVoice, fishModel } = s;
  const lang = phraseLang(String(text), s);
  const controller = new AbortController();
  if (reqId != null) ttsStreams.set(reqId, controller);
  try {
    return await tts.synthesize(String(text).slice(0, 2000), String(voiceId), rate, { fishKey, fishVoice, fishModel, lang, signal: controller.signal });
  } catch (err) {
    if (controller.signal.aborted) return { cancelled: true }; // отменили, пока фраза ждала очереди
    throw err;
  } finally {
    if (reqId != null) ttsStreams.delete(reqId);
  }
});

ipcMain.on('tts:stream', async (e, reqId, text, voiceId, rate) => {
  const sender = e.sender;
  const send = (msg) => !sender.isDestroyed() && sender.send('tts:chunk', reqId, msg);
  const controller = new AbortController();
  ttsStreams.set(reqId, controller);
  try {
    const s = settingsStore.load();
    const { fishKey, fishVoice, fishModel } = s;
    const res = await tts.stream(
      String(text).slice(0, 2000),
      String(voiceId),
      rate,
      { fishKey, fishVoice, fishModel, lang: phraseLang(String(text), s) },
      (samples, sampleRate) => send({ samples, sampleRate }),
      controller.signal
    );
    send({ ...res, done: true });
  } catch (err) {
    send({ error: err?.message || String(err), done: true });
  } finally {
    ttsStreams.delete(reqId);
  }
});
ipcMain.on('tts:cancel', (_e, reqId) => ttsStreams.get(reqId)?.abort());
