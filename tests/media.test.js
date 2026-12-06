'use strict';
// Что играет на компьютере (src/senses/media.js): разбор строк PowerShell, «музыка или видео»,
// задержки включения и выключения, смена трека.
const test = require('node:test');
const assert = require('node:assert');
const media = require('../src/senses/media');

const playing = (app, extra = {}) => ({ app, status: 'Playing', type: '', title: 'Song A', artist: 'Band', ...extra });
const youtubeFront = { proc: 'chrome', title: 'Funny cats - YouTube - Google Chrome' };
const codeFront = { proc: 'Code', title: 'main.js - Visual Studio Code' };

test('parseLine: JSON от PowerShell, мусор и ошибка', () => {
  assert.deepStrictEqual(media.parseLine('{"app":"Spotify.exe","status":"Playing","type":"Music","title":"Song A","artist":"Band"}'), {
    app: 'Spotify.exe', status: 'Playing', type: 'Music', title: 'Song A', artist: 'Band',
  });
  assert.strictEqual(media.parseLine('{"status":"none"}').status, 'none');
  assert.strictEqual(media.parseLine('Exception calling …'), null);
  assert.strictEqual(media.parseLine('{broken'), null);
  assert.strictEqual(media.parseLine('{"error":"no-media-manager"}'), null);
  assert.strictEqual(media.parseLine('{"app":123,"status":"Playing"}').app, '');
  assert.strictEqual(media.parseLine(`{"title":"${'x'.repeat(500)}","status":"Playing"}`).title.length, 200);
});

test('classify: пауза и тишина — ничего', () => {
  assert.strictEqual(media.classify(null, null), '');
  assert.strictEqual(media.classify(playing('Spotify.exe', { status: 'Paused' }), null), '');
  assert.strictEqual(media.classify({ status: 'none' }, null), '');
});

test('classify: музыкальные программы — музыка, плееры и тип Video — видео', () => {
  assert.strictEqual(media.classify(playing('Spotify.exe'), youtubeFront), 'music');
  assert.strictEqual(media.classify(playing('Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic'), null), 'music');
  assert.strictEqual(media.classify(playing('vlc.exe'), codeFront), 'video');
  assert.strictEqual(media.classify(playing('chrome.exe', { type: 'Video' }), codeFront), 'video');
});

test('classify: браузер — видео, только если впереди вкладка с видео', () => {
  assert.strictEqual(media.classify(playing('chrome.exe'), youtubeFront), 'video');
  assert.strictEqual(media.classify(playing('chrome.exe'), codeFront), 'music'); // YouTube играет где-то сзади — слушает
  assert.strictEqual(media.classify(playing('308046B0AF4A39CB'), { proc: 'firefox', title: 'Серия 3 — смотреть онлайн' }), 'video');
  assert.strictEqual(media.classify(playing('MSEdge'), null), 'music');
});

function clock() {
  let t = 1000;
  return { now: () => t, go: (ms) => (t += ms) };
}

test('музыка включается через 3 с, а не от короткого звука', () => {
  const c = clock();
  const s = media.createMusicState({ now: c.now });
  assert.strictEqual(s.tick({ media: playing('Spotify.exe') }).music, false);
  c.go(1500);
  assert.strictEqual(s.tick({ media: { status: 'none' } }).music, false); // звук уведомления — и тишина
  c.go(1500);
  assert.strictEqual(s.tick({ media: playing('Spotify.exe') }).music, false);
  c.go(2900);
  assert.strictEqual(s.tick({ media: playing('Spotify.exe') }).music, false);
  c.go(200);
  const r = s.tick({ media: playing('Spotify.exe') });
  assert.strictEqual(r.music, true);
  assert.strictEqual(r.started, true);
  assert.strictEqual(r.newTrack, true);
});

test('пауза между треками не выключает музыку, долгая тишина — выключает', () => {
  const c = clock();
  const s = media.createMusicState({ now: c.now });
  s.tick({ media: playing('Spotify.exe') });
  c.go(3000);
  assert.strictEqual(s.tick({ media: playing('Spotify.exe') }).music, true);
  c.go(1000);
  assert.strictEqual(s.tick({ media: playing('Spotify.exe', { status: 'Paused' }) }).music, true);
  c.go(4000);
  assert.strictEqual(s.tick({ media: playing('Spotify.exe', { status: 'Paused' }) }).music, true);
  c.go(2100);
  const r = s.tick({ media: playing('Spotify.exe', { status: 'Paused' }) });
  assert.strictEqual(r.music, false);
  assert.strictEqual(r.stopped, true);
});

test('смена трека: newTrack один раз на песню', () => {
  const c = clock();
  const s = media.createMusicState({ now: c.now });
  s.tick({ media: playing('Spotify.exe') });
  c.go(3000);
  assert.strictEqual(s.tick({ media: playing('Spotify.exe') }).newTrack, true);
  c.go(1000);
  assert.strictEqual(s.tick({ media: playing('Spotify.exe') }).newTrack, false);
  c.go(1000);
  assert.strictEqual(s.tick({ media: playing('Spotify.exe', { title: 'Song B' }) }).newTrack, true);
  c.go(1000);
  assert.strictEqual(s.tick({ media: playing('Spotify.exe', { title: 'Song B' }) }).newTrack, false);
});

test('видео впереди — это не музыка: она не танцует, пока смотрят', () => {
  const c = clock();
  const s = media.createMusicState({ now: c.now });
  s.tick({ media: playing('chrome.exe'), fg: youtubeFront });
  c.go(10000);
  const r = s.tick({ media: playing('chrome.exe'), fg: youtubeFront });
  assert.strictEqual(r.music, false);
  assert.strictEqual(r.video, true);
});

test('без названия трека музыка всё равно включается, newTrack — один раз', () => {
  const c = clock();
  const s = media.createMusicState({ now: c.now });
  const anon = playing('Spotify.exe', { title: '', artist: '' });
  s.tick({ media: anon });
  c.go(3000);
  assert.strictEqual(s.tick({ media: anon }).newTrack, true);
  c.go(1000);
  assert.strictEqual(s.tick({ media: anon }).newTrack, false);
});

test('YouTube Music во вкладке спереди — музыка, а не видео', () => {
  assert.strictEqual(media.classify(playing('chrome.exe'), { proc: 'chrome', title: 'Song A - YouTube Music - Google Chrome' }), 'music');
  assert.strictEqual(media.classify(playing('msedge.exe'), { proc: 'msedge', title: 'VK Музыка — Microsoft Edge' }), 'music');
});
