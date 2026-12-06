// Облачко с её репликой над головой персонажа на рабочем столе.
// Когда окно чата закрыто, а озвучка выключена, её ответ иначе нигде не виден — и кажется, что она молчит.
// Отдельное прозрачное окно поверх всех, сквозь которое проходят клики; следует за головой, пока видно.
const path = require('path');
const { BrowserWindow, screen } = require('electron');

const MAX_CHARS = 240; // длинный ответ — только хвост: это реплика, а не текст ответа целиком
const W = 300;
const FOLLOW_MS = 120;

let win = null;
let ready = null;
let hideTimer = null;
let followTimer = null;
let anchorOf = null; // () => { x, y } — точка над головой в координатах экрана, или null
let size = { w: W, h: 80 };

// Сколько держать на экране: чтобы успеть прочитать (≈ 15 знаков в секунду), от 3 до 14 секунд.
const readMs = (text) => Math.min(14000, Math.max(3000, 1500 + String(text).length * 65));

function clip(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length <= MAX_CHARS) return t;
  return '…' + t.slice(t.length - MAX_CHARS + 1).replace(/^\S*\s/, '');
}

// Куда поставить облачко: над точкой, в пределах экрана; не влезает сверху — под точкой.
function place(anchor, box, area) {
  let x = Math.round(anchor.x - box.w / 2);
  let y = Math.round(anchor.y - box.h - 4);
  if (y < area.y) y = Math.round(Math.min(anchor.y + 8, area.y + area.height - box.h));
  x = Math.max(area.x + 4, Math.min(x, area.x + area.width - box.w - 4));
  y = Math.max(area.y, y);
  return { x, y, width: box.w, height: box.h };
}

function ensureWindow() {
  if (win && !win.isDestroyed()) return ready;
  win = new BrowserWindow({
    width: W,
    height: 80,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.setAlwaysOnTop(true, 'pop-up-menu');
  win.setIgnoreMouseEvents(true);
  win.on('closed', () => {
    win = null;
    ready = null;
  });
  ready = win.loadFile(path.join(__dirname, 'bubble.html')).catch((err) => {
    console.warn('bubble:', err?.message || err);
  });
  return ready;
}

function follow() {
  if (!win || win.isDestroyed() || !win.isVisible()) return;
  const a = anchorOf?.();
  if (!a) return hide();
  const area = screen.getDisplayNearestPoint({ x: Math.round(a.x), y: Math.round(a.y) }).workArea;
  const b = place(a, size, area);
  const now = win.getBounds();
  if (Math.abs(now.x - b.x) > 1 || Math.abs(now.y - b.y) > 1 || now.width !== b.width || now.height !== b.height) win.setBounds(b);
}

// text — реплика; anchor — () => { x, y } (точка над головой на экране) или null, если её не видно.
async function show(text, anchor) {
  const t = clip(text);
  if (!t || typeof anchor !== 'function' || !anchor()) return;
  anchorOf = anchor;
  try {
    await ensureWindow();
    if (!win || win.isDestroyed()) return;
    const box = await win.webContents.executeJavaScript(`window.say(${JSON.stringify(t)})`, true);
    size = { w: Math.min(W, Math.max(60, Math.ceil(Number(box?.w) || W))), h: Math.min(400, Math.max(30, Math.ceil(Number(box?.h) || 80))) };
    const a = anchor();
    if (!a) return;
    const area = screen.getDisplayNearestPoint({ x: Math.round(a.x), y: Math.round(a.y) }).workArea;
    win.setBounds(place(a, size, area));
    if (!win.isVisible()) win.showInactive();
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hide, readMs(t));
    clearInterval(followTimer);
    followTimer = setInterval(follow, FOLLOW_MS);
  } catch (err) {
    console.warn('bubble:', err?.message || err);
  }
}

function hide() {
  clearTimeout(hideTimer);
  clearInterval(followTimer);
  followTimer = null;
  if (win && !win.isDestroyed() && win.isVisible()) win.hide();
}

module.exports = { show, hide, place, clip, readMs };
