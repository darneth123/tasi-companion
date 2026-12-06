'use strict';
// Выбор микрофона: по id, а если после переподключения id сменился — по названию; не нашли — по умолчанию.
const test = require('node:test');
const assert = require('node:assert');
const { micChoices, pickMic } = require('../src/renderer/micpick');

const devices = [
  { kind: 'audioinput', deviceId: 'default', label: 'Default - Headset Microphone (DualSense Wireless Controller)' },
  { kind: 'audioinput', deviceId: 'communications', label: 'Communications - Headset Microphone (DualSense Wireless Controller)' },
  { kind: 'audioinput', deviceId: 'razer', label: 'Microphone (Razer Seiren Mini)' },
  { kind: 'audioinput', deviceId: 'dualsense', label: 'Headset Microphone (DualSense Wireless Controller)' },
  { kind: 'audioinput', deviceId: 'arctis', label: 'Microphone (Arctis Nova Pro Wireless)' },
  { kind: 'audiooutput', deviceId: 'speakers', label: 'Speakers (Arctis Nova Pro Wireless)' },
];

test('в списке только настоящие микрофоны: без ссылок Default/Communications и без динамиков', () => {
  assert.deepStrictEqual(micChoices(devices).map((d) => d.deviceId), ['razer', 'dualsense', 'arctis']);
  assert.deepStrictEqual(micChoices(null), []);
});

test('выбранный микрофон находится по id', () => {
  assert.equal(pickMic(devices, 'arctis', 'Microphone (Arctis Nova Pro Wireless)'), 'arctis');
});

test('id сменился после переподключения — находим по названию', () => {
  assert.equal(pickMic(devices, 'old-id', 'Microphone (Arctis Nova Pro Wireless)'), 'arctis');
});

test('микрофон отключён или ничего не выбрано — пусто, значит по умолчанию Windows', () => {
  assert.equal(pickMic(devices, 'gone', 'Microphone (Blue Yeti)'), '');
  assert.equal(pickMic(devices, '', ''), '');
  assert.equal(pickMic([], 'arctis', 'Microphone (Arctis Nova Pro Wireless)'), '');
  // Служебную ссылку «default» выбрать нельзя: это не устройство.
  assert.equal(pickMic(devices, 'default', ''), '');
});
