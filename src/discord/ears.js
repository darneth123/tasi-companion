// Уши в голосовом канале Discord: звук каждого участника приходит отдельно (Opus, кадры по 20 мс).
// Каждый кадр раскодируется, переводится в 16 кГц моно и идёт в детектор речи Silero (тот же, что у
// микрофона). Фраза — это отрезок речи, после которого ~0,5 с тишины. Так фразы заканчиваются вовремя,
// даже если микрофон человека шлёт звук без перерыва (шум, вентилятор, режим без порога активации):
// раньше такая фраза тянулась до предела в 25 секунд, и ответа приходилось долго ждать.
// Ботов не слушаем. Звук держится в памяти до конца фразы и никуда не записывается.
const fs = require('fs');
const path = require('path');
const { toSttAudio } = require('./pcm');

const STT_RATE = 16000;
const STREAM_SILENCE_MS = 600; // Discord перестал слать звук на столько — поток закрываем, хвост речи дочитываем
const VAD = {
  threshold: 0.5,
  minSilenceDuration: 0.5, // пауза, после которой фраза считается законченной
  minSpeechDuration: 0.3, // короче — кашель и щелчки, не речь
  maxSpeechDuration: 20, // монолог длиннее режем на куски: длинный кусок распознаётся слишком долго
  windowSize: 512,
};

// Детектор речи Silero: свой у каждого участника, чтобы голоса не смешивались.
function makeVad() {
  const sherpa = require('sherpa-onnx-node');
  const { modelsDir } = require('../core/models');
  const model = path.join(modelsDir(), 'vad', 'silero_vad.onnx');
  if (!fs.existsSync(model)) throw new Error('модель определения речи не найдена');
  return new sherpa.Vad({ sileroVad: { model, ...VAD }, sampleRate: STT_RATE, numThreads: 1, provider: 'cpu', debug: false }, 30);
}

function makeDecoder() {
  const OpusScript = require('opusscript');
  return new OpusScript(48000, 2, OpusScript.Application.AUDIO);
}

// conn — VoiceConnection, guild — сервер (чтобы отличить ботов),
// onPhrase(userId, audio: Float32Array 16 кГц, seconds) — человек договорил фразу.
// opts.makeVad / opts.makeDecoder — для тестов.
function startEars(conn, guild, onPhrase, opts = {}) {
  const { EndBehaviorType } = require('@discordjs/voice');
  const newVad = opts.makeVad || makeVad;
  const newDecoder = opts.makeDecoder || makeDecoder;
  const vads = new Map(); // userId → детектор речи (живёт, пока она в канале)
  const active = new Map(); // userId → закончить текущий поток звука
  const stats = { phrases: 0, badPackets: 0, errors: 0 };
  // Ошибка детектора речи (он на C++) внутри обработчика события уронила бы всё приложение: ловим её здесь.
  const guard = (what, fn) => {
    try {
      fn();
    } catch (err) {
      stats.errors++;
      console.warn(`discord: ${what}`, err?.message || err);
    }
  };
  let stopped = false;

  const isBot = (userId) => Boolean(guild.members.cache.get(userId)?.user?.bot);

  // Готовые фразы из детектора — наружу.
  function drain(userId, vad) {
    while (!vad.isEmpty()) {
      const seg = vad.front(false); // в Electron внешние буферы запрещены: берём копию
      vad.pop();
      const audio = Float32Array.from(seg.samples);
      if (stopped) continue;
      stats.phrases++;
      try {
        onPhrase(userId, audio, audio.length / STT_RATE);
      } catch (err) {
        console.warn('discord: фраза', err?.message || err);
      }
    }
  }

  // Ошибка здесь не должна вылететь из обработчика события: это уронило бы всё приложение.
  function hear(userId) {
    try {
      listen(userId);
    } catch (err) {
      console.warn('discord: не получилось слушать участника', err?.message || err);
    }
  }

  function listen(userId) {
    if (stopped || active.has(userId) || isBot(userId)) return;
    const vad = vads.get(userId) || newVad();
    vads.set(userId, vad);
    const opus = conn.receiver.subscribe(userId, { end: { behavior: EndBehaviorType.AfterSilence, duration: STREAM_SILENCE_MS } });
    let decoder;
    try {
      decoder = newDecoder();
    } catch (err) {
      opus.destroy(); // без декодера слушать нечем: подписку сразу закрываем
      throw err;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      active.delete(userId);
      opus.removeAllListeners('data');
      opus.destroy();
      try {
        decoder.delete?.();
      } catch {}
      // Человек замолчал, и Discord перестал слать звук: недоговорённый отрезок дочитываем сразу.
      if (!stopped) {
        guard('конец фразы', () => {
          vad.flush();
          drain(userId, vad);
        });
      }
      guard('сброс детектора речи', () => vad.reset());
    };
    active.set(userId, finish);
    opus.on('data', (packet) => {
      let pcm;
      try {
        pcm = decoder.decode(packet);
      } catch {
        stats.badPackets++; // испорченный пакет — пропускаем только его, а не всю фразу
        return;
      }
      guard('детектор речи', () => {
        vad.acceptWaveform(toSttAudio(pcm));
        drain(userId, vad);
      });
    });
    opus.on('end', finish);
    opus.on('close', finish);
    opus.on('error', (err) => {
      console.warn('discord: поток участника', err?.message || err);
      finish();
    });
  }

  const onStart = (userId) => hear(userId);
  conn.receiver.speaking.on('start', onStart);

  return {
    stats,
    stop() {
      stopped = true;
      conn.receiver.speaking.off('start', onStart);
      for (const finish of [...active.values()]) guard('выход', finish);
      active.clear();
      vads.clear();
    },
  };
}

module.exports = { startEars, VAD, STREAM_SILENCE_MS };
