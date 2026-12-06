// Окно облачка: показывает текст и сообщает свой размер (src/character/bubble.js ставит окно по нему).
const bubble = document.getElementById('bubble');
const text = document.getElementById('text');

window.say = (t) => {
  text.textContent = String(t || '');
  bubble.classList.remove('on');
  // Размер считаем до анимации появления: окно подгоняется под облачко. offsetWidth/Height — без
  // transform: scale(0.97) скрытого состояния, иначе окно выходило бы на 3% уже облачка.
  const w = bubble.offsetWidth;
  const h = bubble.offsetHeight;
  requestAnimationFrame(() => bubble.classList.add('on'));
  return { w: w + 9, h: h + 16 };
};
