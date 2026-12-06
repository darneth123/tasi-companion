// Звук для Discord: голосовой канал принимает сырой PCM 48 кГц, стерео, 16 бит (дальше его кодирует Opus).
// Озвучка Tasi отдаёт моно Float32 со своей частотой (Fish — 44,1 кГц, свои голоса — 22 кГц),
// поэтому звук пересчитывается на 48 кГц линейной интерполяцией и дублируется в оба канала.
const OUT_RATE = 48000;

// Пересчёт по кускам: куски потока Fish стыкуются без щелчков (между вызовами помним дробную
// позицию и последний отсчёт прошлого куска).
class Resampler {
  constructor(inRate) {
    const rate = Number(inRate);
    if (!(rate > 0)) throw new Error('частота звука должна быть больше нуля');
    this.step = rate / OUT_RATE; // сколько входных отсчётов на один выходной
    this.pos = 0; // позиция следующего выходного отсчёта относительно начала текущего куска
    this.prev = 0; // последний отсчёт прошлого куска (индекс -1 для текущего)
  }

  // samples: Float32Array (или массив чисел) от -1 до 1 → Buffer s16le стерео 48 кГц.
  push(samples) {
    const n = samples.length;
    if (!n) return Buffer.alloc(0);
    const count = Math.max(0, Math.ceil((n - 1 - this.pos) / this.step));
    const out = Buffer.alloc(count * 4);
    let pos = this.pos;
    for (let i = 0; i < count; i++, pos += this.step) {
      const base = Math.floor(pos);
      const frac = pos - base;
      const a = base < 0 ? this.prev : samples[base];
      const b = samples[base + 1];
      const v = toInt16(a + (b - a) * frac);
      out.writeInt16LE(v, i * 4);
      out.writeInt16LE(v, i * 4 + 2);
    }
    // Следующий кусок начинается сразу за последним отсчётом этого: позиция сдвигается на n.
    this.pos = pos - n;
    this.prev = samples[n - 1];
    return out;
  }
}

function toInt16(x) {
  const c = Math.max(-1, Math.min(1, Number(x) || 0));
  return Math.round(c < 0 ? c * 32768 : c * 32767);
}

// Целый звук одним куском.
function toDiscordPcm(samples, inRate) {
  return new Resampler(inRate).push(samples);
}

// Обратная дорога — голос человека из Discord для распознавания речи: s16le 48 кГц стерео → Float32 16 кГц моно.
// Каналы складываются, а каждые три отсчёта усредняются (48 / 16 = 3): простое усреднение заодно
// гасит частоты выше 8 кГц, которые иначе превратились бы в шум.
const STT_RATE = 16000;
const FRAME_BYTES = 4; // один стерео-отсчёт: два канала по 2 байта
function toSttAudio(buf) {
  const frames = Math.floor(buf.length / FRAME_BYTES);
  const n = Math.floor(frames / 3);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = 0; k < 3; k++) {
      const at = (i * 3 + k) * FRAME_BYTES;
      sum += buf.readInt16LE(at) + buf.readInt16LE(at + 2);
    }
    out[i] = sum / (6 * 32768);
  }
  return out;
}

// Длительность звука Discord (s16le 48 кГц стерео) в секундах.
const discordSeconds = (bytes) => bytes / (FRAME_BYTES * OUT_RATE);

module.exports = { Resampler, toDiscordPcm, toSttAudio, discordSeconds, OUT_RATE, STT_RATE };
