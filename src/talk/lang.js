// Язык разговора: на каком языке человек сейчас говорит и на каком ей отвечать.
// Настройка «Язык разговора» (settings.lang): ru — всегда по-русски, uk — всегда по-украински,
// auto — на языке последних слов человека. Служебные заметки приложения (реплики «первой», напоминания)
// написаны по-русски, поэтому язык берём только из настоящих слов человека.
'use strict';

const LANGS = ['ru', 'uk', 'auto'];
const parseLang = (v, fallback = 'auto') => (LANGS.includes(v) ? v : fallback);

// Буквы, которых нет в другом языке.
const UK_LETTERS = /[іїєґ]/giu;
const RU_LETTERS = /[ыэъё]/giu;
// Частые слова без таких букв («як справи», «що робиш») — по ним понятно, если букв нет.
const UK_WORDS = new Set(
  ('як що це чи мені тобі мене дякую зараз добре гаразд щось нема немає вона він вони можна треба дуже трохи теж ' +
    'тому коли чому навіщо бо або але хто ще вже саме слухай розкажи зроби зробити будь ласка привіт').split(' '),
);
const RU_WORDS = new Set(
  ('что как это где когда кто еще уже сейчас хорошо спасибо пожалуйста очень тоже почему зачем или нет да мне меня ' +
    'сделай может можно надо нужно привет чего ничего только сегодня тогда потом здесь слушай расскажи').split(' '),
);

// 'uk' | 'ru' | '' (непонятно: латиница, «ок», слово, общее для обоих языков).
function detectLang(text) {
  const t = String(text || '')
    .replace(/\[\[[\s\S]*?\]\]/g, ' ') // команды приложения
    .toLowerCase();
  let uk = (t.match(UK_LETTERS) || []).length * 2;
  let ru = (t.match(RU_LETTERS) || []).length * 2;
  for (const w of t.match(/[\p{L}'’]+/gu) || []) {
    if (UK_WORDS.has(w)) uk++;
    if (RU_WORDS.has(w)) ru++;
  }
  if (uk > ru) return 'uk';
  if (ru > uk) return 'ru';
  return '';
}

// Текст сообщения человека без служебной приписки приложения (она начинается с «\n\n(»).
function userText(msg) {
  if (!msg || msg.role !== 'user') return '';
  const raw =
    typeof msg.content === 'string'
      ? msg.content
      : Array.isArray(msg.content)
        ? msg.content.filter((p) => p && p.type === 'text').map((p) => p.text).join(' ')
        : '';
  if (raw.startsWith('(')) return ''; // целиком заметка приложения
  return raw.split('\n\n(')[0];
}

// На каком языке отвечать сейчас: 'ru' | 'uk'. В режиме auto — по последним словам человека,
// где язык понятен; если таких нет — по-русски.
const LOOK_BACK = 8;
function replyLang(settings, messages = []) {
  const mode = parseLang(settings && settings.lang);
  if (mode !== 'auto') return mode;
  let seen = 0;
  for (let i = messages.length - 1; i >= 0 && seen < LOOK_BACK; i--) {
    const text = userText(messages[i]);
    if (!text) continue;
    seen++;
    const lang = detectLang(text);
    if (lang) return lang;
  }
  return 'ru';
}

module.exports = { LANGS, parseLang, detectLang, replyLang };
