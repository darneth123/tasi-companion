// Клики и колесо мыши где угодно на экране: персонаж оглядывается туда, где человек нажал или листает,
// и иногда запрыгивает на окно, которое листают (src/character/character.js).
// Без нативных модулей и без перехвата мыши: фоновый PowerShell регистрирует «сырой ввод» мыши
// (RegisterRawInputDevices с RIDEV_INPUTSINK) — Windows сама присылает ему копии событий, не задерживая
// их у других программ. Движения он пропускает, а пишет строку только на нажатие главной кнопки («c»)
// и раз в 0,15 с — сумму щелчков колеса («w 240»: 120 на щелчок, больше нуля — вверх).
// Если сырой ввод недоступен, как раньше раз в 30 мс спрашивает кнопку (GetAsyncKeyState), без колеса.
// Цикл написан на C#, так что процесс почти не тратит процессор. На других системах ничего не делает.
const { spawn } = require('child_process');

const SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
public static class TasiMouse {
  delegate IntPtr WndProc(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct WNDCLASS { public uint style; public WndProc proc; public int clsExtra; public int wndExtra; public IntPtr inst; public IntPtr icon; public IntPtr cursor; public IntPtr brush; public string menu; public string name; }
  [StructLayout(LayoutKind.Sequential)]
  struct RAWINPUTDEVICE { public ushort page; public ushort usage; public uint flags; public IntPtr target; }
  [StructLayout(LayoutKind.Sequential)]
  struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public int x; public int y; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern ushort RegisterClassW(ref WNDCLASS c);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowExW(uint ex, string cls, string title, uint style, int x, int y, int w, int h, IntPtr parent, IntPtr menu, IntPtr inst, IntPtr param);
  [DllImport("user32.dll")] static extern IntPtr DefWindowProcW(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool RegisterRawInputDevices(RAWINPUTDEVICE[] devices, uint count, uint size);
  [DllImport("user32.dll")] static extern uint GetRawInputData(IntPtr input, uint command, IntPtr data, ref uint size, uint header);
  [DllImport("user32.dll")] static extern int GetMessageW(out MSG m, IntPtr h, uint min, uint max);
  [DllImport("user32.dll")] static extern IntPtr DispatchMessageW(ref MSG m);
  [DllImport("user32.dll")] static extern UIntPtr SetTimer(IntPtr h, UIntPtr id, uint ms, IntPtr fn);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandleW(string name);

  static WndProc keep; // делегат держим в поле: иначе сборщик мусора уберёт его, пока Windows его вызывает
  static IntPtr buf = Marshal.AllocHGlobal(64);
  static uint header;
  static int wheel;
  static int parent;
  static int ticks;

  static void Say(string s) {
    try { Console.Out.WriteLine(s); Console.Out.Flush(); } catch { Environment.Exit(0); }
  }
  // Приложение закрылось (даже аварийно) — выходим, чтобы не висеть в фоне.
  static void Alive() {
    try { Process.GetProcessById(parent); } catch { Environment.Exit(0); }
  }
  static IntPtr Proc(IntPtr h, uint msg, IntPtr w, IntPtr l) {
    if (msg == 0x00FF) Raw(l); // WM_INPUT
    else if (msg == 0x0113) { // WM_TIMER, раз в 150 мс
      if (wheel != 0) { Say("w " + wheel); wheel = 0; }
      if (++ticks % 33 == 0) Alive();
    }
    return DefWindowProcW(h, msg, w, l);
  }
  static void Raw(IntPtr l) {
    uint size = 64;
    if (GetRawInputData(l, 0x10000003, buf, ref size, header) == uint.MaxValue) return; // RID_INPUT
    if (Marshal.ReadInt32(buf, 0) != 0) return; // не мышь (RIM_TYPEMOUSE = 0)
    int at = (int)header;
    int flags = (ushort)Marshal.ReadInt16(buf, at + 4);
    int data = Marshal.ReadInt16(buf, at + 6);
    // Главная кнопка: левая, а если кнопки мыши поменяны местами (SM_SWAPBUTTON) — правая.
    int down = GetSystemMetrics(23) != 0 ? 0x0004 : 0x0001;
    if ((flags & down) != 0) Say("c");
    if ((flags & 0x0400) != 0) wheel += data; // RI_MOUSE_WHEEL
  }
  public static bool Run(int parentPid) {
    parent = parentPid;
    header = (uint)(8 + IntPtr.Size * 2); // RAWINPUTHEADER
    keep = Proc;
    IntPtr inst = GetModuleHandleW(null);
    WNDCLASS wc = new WNDCLASS();
    wc.proc = keep;
    wc.inst = inst;
    wc.name = "TasiMouseSink";
    if (RegisterClassW(ref wc) == 0) return false;
    // Невидимое окно только для сообщений (HWND_MESSAGE = -3): ему приходит сырой ввод.
    IntPtr hwnd = CreateWindowExW(0, "TasiMouseSink", "", 0, 0, 0, 0, 0, new IntPtr(-3), IntPtr.Zero, inst, IntPtr.Zero);
    if (hwnd == IntPtr.Zero) return false;
    RAWINPUTDEVICE[] dev = new RAWINPUTDEVICE[1];
    dev[0].page = 1; // Generic Desktop
    dev[0].usage = 2; // мышь
    dev[0].flags = 0x00000100; // RIDEV_INPUTSINK: и когда активно чужое окно
    dev[0].target = hwnd;
    if (!RegisterRawInputDevices(dev, 1, (uint)Marshal.SizeOf(typeof(RAWINPUTDEVICE)))) return false;
    SetTimer(hwnd, (UIntPtr)1, 150, IntPtr.Zero);
    Say("raw");
    MSG m;
    while (GetMessageW(out m, IntPtr.Zero, 0, 0) > 0) DispatchMessageW(ref m);
    return true;
  }
  // Запасной путь: раз в 30 мс спрашивает, нажата ли главная кнопка (колесо так не узнать).
  public static void Poll(int parentPid) {
    parent = parentPid;
    bool was = false;
    int tick = 0;
    while (true) {
      // GetAsyncKeyState смотрит на физическую кнопку: если кнопки мыши поменяны местами (SM_SWAPBUTTON),
      // главная — правая (VK_RBUTTON = 2), иначе левая (VK_LBUTTON = 1).
      bool now = (GetAsyncKeyState(GetSystemMetrics(23) != 0 ? 2 : 1) & 0x8000) != 0;
      if (now && !was) Say("c");
      was = now;
      Thread.Sleep(30);
      if (++tick % 150 == 0) Alive();
    }
  }
}
'@
$p = [int]$args[0]
if (-not [TasiMouse]::Run($p)) { [TasiMouse]::Poll($p) }
`;

let child = null;
let buffer = '';

// Строка от PowerShell: { kind: 'click' } | { kind: 'wheel', delta } | { kind: 'raw' } (сырой ввод заработал) | null.
function parseLine(line) {
  const s = String(line || '').trim();
  if (s === 'c') return { kind: 'click' };
  if (s === 'raw') return { kind: 'raw' };
  const m = /^w (-?\d{1,7})$/.exec(s);
  if (m && Number(m[1])) return { kind: 'wheel', delta: Number(m[1]) };
  return null;
}

// onClick() — главную кнопку нажали; onWheel(delta) — покрутили колесо. Где курсор, главный процесс знает и сам.
function start(onClick, onWheel) {
  if (process.platform !== 'win32' || child) return;
  const script = SCRIPT.replace('[int]$args[0]', String(process.pid));
  child = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(require('../core/pstypes').cacheTypes(script), 'utf16le').toString('base64')],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }
  );
  const own = child;
  buffer = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    if (child !== own) return;
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop();
    for (const line of lines) {
      const e = parseLine(line);
      try {
        if (e?.kind === 'click') onClick?.();
        else if (e?.kind === 'wheel') onWheel?.(e.delta);
      } catch (err) {
        console.warn('clicks:', err?.message || err);
      }
    }
  });
  child.on('exit', (code) => {
    if (child !== own) return; // остановили сами (stop)
    child = null;
    // Сам по себе он не завершается: значит, не собрался C# или PowerShell закрыли. Персонаж просто перестаёт
    // замечать клики и колесо — пишем в журнал, чтобы это было видно.
    console.warn('clicks: фоновый PowerShell завершился, код', code);
  });
  child.on('error', (err) => {
    if (child !== own) return;
    child = null; // PowerShell нет или запрещён — просто без этой реакции
    console.warn('clicks: PowerShell не запустился:', err?.message || err);
  });
}

function stop() {
  if (child) child.kill();
  child = null;
  buffer = '';
}

module.exports = { start, stop, parseLine };
