// Что сейчас играет на компьютере: музыка или видео (системные «сессии мультимедиа» Windows — то же,
// что показывает всплывающая панель громкости: Spotify, Яндекс Музыка, YouTube во вкладке браузера…).
// Один фоновый PowerShell раз в полторы секунды спрашивает Windows и пишет строку JSON, только когда
// что-то изменилось. Названия треков живут только в памяти главного процесса: в окно персонажа уходит
// лишь «играет музыка: да/нет». На других системах ничего не делает.
// Решение «музыка или видео» и задержки включения/выключения — без Electron, чтобы проверялись тестами.
const { spawn } = require('child_process');
const { isVideoWindow } = require('./together');

// Без обратных кавычек PowerShell (IAsyncOperation`1): строка ниже — шаблон JavaScript.
const SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq ('IAsyncOperation' + [char]96 + '1') })[0]
function Wait-Op($op, [Type]$t) { $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); if (-not $task.Wait(3000)) { return $null }; $task.Result }
$M = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$P = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]
$mgr = Wait-Op ($M::RequestAsync()) $M
if (-not $mgr) { [Console]::Out.WriteLine('{"error":"no-media-manager"}'); [Console]::Out.Flush(); exit }
$parent = [int]$args[0]
$last = ''
$tick = 0
while ($true) {
  $best = $null; $bestInfo = $null
  foreach ($s in @($mgr.GetSessions())) {
    $i = $s.GetPlaybackInfo()
    if (-not $best -or ([string]$i.PlaybackStatus -eq 'Playing' -and [string]$bestInfo.PlaybackStatus -ne 'Playing')) { $best = $s; $bestInfo = $i }
  }
  if ($best) {
    $p = Wait-Op ($best.TryGetMediaPropertiesAsync()) $P
    $j = [ordered]@{ app = [string]$best.SourceAppUserModelId; status = [string]$bestInfo.PlaybackStatus; type = [string]$bestInfo.PlaybackType; title = [string]$p.Title; artist = [string]$p.Artist } | ConvertTo-Json -Compress
  } else { $j = '{"status":"none"}' }
  if ($j -ne $last) { [Console]::Out.WriteLine($j); [Console]::Out.Flush(); $last = $j }
  Start-Sleep -Milliseconds 1500
  # Приложение закрылось (даже аварийно) — выходим, чтобы не висеть в фоне.
  if ((++$tick % 20) -eq 0 -and -not (Get-Process -Id $parent -ErrorAction SilentlyContinue)) { exit }
}
`;

// Программы, в которых играет видео (а не музыка), даже если окно не впереди.
const VIDEO_APPS = /(vlc|mpc-hc|mpc-be|potplayer|mpv|kmplayer|smplayer|stremio|plex|netflix|kodi|zunevideo|video\.ui|twitch|crunchyroll|disney|primevideo)/i;
// Музыкальные программы: здесь всегда музыка.
const MUSIC_APPS = /(spotify|yandex\.?music|yandexmusic|zunemusic|applemusic|itunes|deezer|tidal|soundcloud|foobar|aimp|winamp|musicbee|vk\.?music|boom|youtube ?music|amazonmusic)/i;
// Браузеры (у Firefox вместо имени программы — числовой идентификатор).
const BROWSER_APPS = /(chrome|msedge|firefox|308046b0af4a39cb|brave|opera|yandex|vivaldi|arc|librewolf|waterfox|browser)/i;

// Строка от PowerShell → { app, status, type, title, artist } или null (мусор, ошибка).
function parseLine(line) {
  const t = String(line || '').trim();
  if (!t.startsWith('{')) return null;
  let m;
  try {
    m = JSON.parse(t);
  } catch {
    return null;
  }
  if (!m || typeof m !== 'object' || m.error) return null;
  const str = (v) => (typeof v === 'string' ? v.trim().slice(0, 200) : '');
  return { app: str(m.app), status: str(m.status) || 'none', type: str(m.type), title: str(m.title), artist: str(m.artist) };
}

// Что играет: 'music', 'video' или '' (ничего, пауза). fg — активное окно ({ proc, title }) или null.
function classify(m, fg) {
  if (!m || m.status !== 'Playing') return '';
  if (m.type === 'Video' || VIDEO_APPS.test(m.app)) return 'video';
  if (MUSIC_APPS.test(m.app)) return 'music';
  // Браузер: впереди вкладка с видео (YouTube, кино…) — значит, смотрят. Вкладка где-то сзади — слушают.
  // YouTube Music, VK Музыка и т. п. впереди — всё равно музыка.
  if (BROWSER_APPS.test(m.app) && isVideoWindow(fg) && !/music|музык/i.test(String(fg?.title || ''))) return 'video';
  return 'music';
}

// Ключ трека: сменился — новая песня.
const trackKey = (m) => (m && (m.artist || m.title) ? `${m.artist}\u0001${m.title}`.toLowerCase() : '');

const ON_MS = 3000; // столько должно играть, чтобы она «услышала» (не реагирует на звук уведомления)
const OFF_MS = 6000; // столько тишины, чтобы перестать (паузы между треками не в счёт)

// Состояние «играет музыка» с задержками. tick({ media, fg }) →
// { music, video, started, stopped, newTrack }; newTrack — только что началась другая песня
// (или музыка только что включилась).
function createMusicState({ now = () => Date.now() } = {}) {
  let music = false;
  let kind = '';
  let kindSince = 0;
  let key = '';
  function tick({ media, fg } = {}) {
    const t = now();
    const k = classify(media, fg);
    if (k !== kind) {
      kind = k;
      kindSince = t;
    }
    const was = music;
    if (!music && kind === 'music' && t - kindSince >= ON_MS) music = true;
    else if (music && kind !== 'music' && t - kindSince >= OFF_MS) music = false;
    let newTrack = false;
    if (!music) key = '';
    else if (kind === 'music') {
      const nk = trackKey(media);
      if ((nk && nk !== key) || (!was && !nk)) newTrack = true;
      if (nk) key = nk;
    }
    return { music, video: kind === 'video', started: music && !was, stopped: was && !music, newTrack };
  }
  return { tick };
}

// ---------- фоновый PowerShell ----------

let child = null;
let buffer = '';
let latest = null;
let failures = 0;
let wanted = false;

function start() {
  wanted = true;
  spawnChild();
}

function spawnChild() {
  if (process.platform !== 'win32' || child || !wanted) return;
  const script = SCRIPT.replace('[int]$args[0]', String(process.pid));
  let proc;
  try {
    proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch (err) {
    console.warn('media: PowerShell не запустился:', err?.message || err);
    return;
  }
  child = proc;
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (chunk) => {
    if (child !== proc) return;
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop();
    for (const line of lines) {
      if (line.includes('"error"')) console.warn('media: Windows не дал сведения о том, что играет');
      const m = parseLine(line);
      if (m) {
        latest = m;
        failures = 0;
      }
    }
  });
  proc.on('error', (err) => {
    if (child !== proc) return;
    child = null;
    console.warn('media: PowerShell не запустился:', err?.message || err);
  });
  proc.on('exit', (code) => {
    if (child !== proc) return;
    child = null;
    latest = null;
    buffer = '';
    if (!wanted) return;
    // Упал — пробуем ещё, но всё реже (до 5 минут), чтобы не крутить PowerShell по кругу.
    failures++;
    console.warn('media: фоновый PowerShell завершился, код', code);
    const timer = setTimeout(spawnChild, Math.min(5 * 60000, 5000 * 2 ** Math.min(failures, 6)));
    timer.unref?.();
  });
}

function stop() {
  wanted = false;
  if (child) child.kill();
  child = null;
  latest = null;
  buffer = '';
}

module.exports = { start, stop, latest: () => latest, parseLine, classify, createMusicState, trackKey, ON_MS, OFF_MS };
