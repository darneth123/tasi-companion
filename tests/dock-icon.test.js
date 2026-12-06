'use strict';
// Чиби-значок в углу или у края (src/character/dock.js): клик открывает чат, потянули — вытаскивают её
// из значка, а лицо показывает голос, мысли, сон и эмоции. Вместо страницы — маленькие заглушки элементов.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '../src/character/dock.js')).href);

async function setup() {
  const { createDock } = await load();
  const listeners = {};
  const vars = {};
  const calls = [];
  const classes = new Set();
  const orb = { addEventListener: (type, fn) => (listeners[type] = fn), setPointerCapture: () => {} };
  const mouth = { d: '', setAttribute: (k, v) => k === 'd' && (mouth.d = v) };
  const attrs = {};
  const pic = (name) => ({ setAttribute: (k, v) => (attrs[`${name}.${k}`] = v) });
  const parts = { '.dock-orb': orb, '.cb-mouth': mouth, '.cb-pic-idle': pic('idle'), '.cb-pic-talk': pic('talk') };
  const el = {
    querySelector: (sel) => parts[sel] || null,
    style: { setProperty: (n, v) => (vars[n] = v) },
    setAttribute: (k, v) => (attrs[k] = v),
  };
  globalThis.document = {
    body: {
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)),
      },
    },
  };
  const dock = createDock({
    el,
    ignoreMouse: (v) => calls.push(['ignore', v]),
    onClick: () => calls.push(['click']),
    onMenu: () => calls.push(['menu']),
    onDragStart: (x, y) => calls.push(['start', x, y]),
    onDragMove: (x, y) => calls.push(['move', x, y]),
    onDragEnd: (x, y) => calls.push(['end', x, y]),
  });
  const fire = (type, e = {}) =>
    listeners[type]({ button: 0, buttons: 1, pointerId: 1, screenX: 0, screenY: 0, preventDefault: () => calls.push(['prevented']), ...e });
  return { dock, fire, calls, vars, classes, mouth, attrs };
}

const STATE = { level: 0, speaking: false, thinking: false, listening: false, sleeping: false, look: null, center: { x: 0, y: 0 } };
const run = (dock, s, seconds, dt = 0.1) => {
  for (let t = 0; t < seconds - 1e-9; t += dt) dock.update(dt, { ...STATE, ...s });
};

test('клик без движения — открыть чат', async () => {
  const { fire, calls } = await setup();
  fire('mouseenter');
  fire('pointerdown', { screenX: 100, screenY: 100 });
  fire('pointermove', { screenX: 103, screenY: 103 }); // дрогнула рука — всё ещё клик
  fire('pointerup', { screenX: 103, screenY: 103, buttons: 0 });
  assert.deepStrictEqual(calls, [['ignore', false], ['click']]);
});

test('потянули дальше 6 точек — вытаскивают её из угла, а не клик', async () => {
  const { fire, calls } = await setup();
  fire('mouseenter');
  fire('pointerdown', { screenX: 100, screenY: 100 });
  fire('pointermove', { screenX: 104, screenY: 105 });
  fire('pointermove', { screenX: 300, screenY: 400 });
  fire('pointerup', { screenX: 310, screenY: 410, buttons: 0 });
  fire('lostpointercapture', { screenX: 310, screenY: 410, buttons: 0 }); // после отпускания — ничего лишнего
  assert.deepStrictEqual(calls, [['ignore', false], ['start', 104, 105], ['move', 300, 400], ['end', 310, 410]]);
});

test('кнопку отпустили, а pointerup потерялся — без клика; тащили — тащить перестают', async () => {
  const a = await setup();
  a.fire('pointerdown', { screenX: 100, screenY: 100 });
  a.fire('pointermove', { screenX: 101, screenY: 100, buttons: 0 });
  assert.ok(!a.calls.some(([k]) => k === 'click'));
  const b = await setup();
  b.fire('pointerdown', { screenX: 100, screenY: 100 });
  b.fire('pointermove', { screenX: 120, screenY: 100 });
  b.fire('pointermove', { screenX: 140, screenY: 100, buttons: 0 });
  assert.deepStrictEqual(
    b.calls.filter(([k]) => k !== 'ignore'),
    [['start', 120, 100], ['end', 140, 100]]
  );
});

test('потеря захвата посреди перетаскивания — конец перетаскивания, не клик', async () => {
  const { fire, calls } = await setup();
  fire('pointerdown', { screenX: 100, screenY: 100 });
  fire('pointermove', { screenX: 100, screenY: 130 });
  fire('lostpointercapture', { screenX: 100, screenY: 130 });
  fire('pointerup', { screenX: 100, screenY: 130, buttons: 0 });
  assert.deepStrictEqual(
    calls.filter(([k]) => k !== 'ignore'),
    [['start', 100, 130], ['end', 100, 130]]
  );
});

test('правая кнопка не тащит и не кликает, а открывает меню', async () => {
  const { fire, calls } = await setup();
  fire('pointerdown', { button: 2, buttons: 2, screenX: 100, screenY: 100 });
  fire('pointermove', { buttons: 2, screenX: 200, screenY: 200 });
  fire('pointerup', { button: 2, buttons: 0, screenX: 200, screenY: 200 });
  fire('contextmenu');
  assert.deepStrictEqual(calls, [['prevented'], ['menu']]);
});

test('мышь ушла с кружка во время нажатия — окно не пропускает её, пока не отпустят', async () => {
  const { fire, calls } = await setup();
  fire('mouseenter');
  fire('pointerdown', { screenX: 100, screenY: 100 });
  fire('mouseleave');
  assert.deepStrictEqual(calls, [['ignore', false]]);
  fire('pointerup', { screenX: 100, screenY: 100, buttons: 0 });
  assert.deepStrictEqual(calls.at(-1), ['ignore', true]);
});

test('show, hide и dragOut переключают классы страницы', async () => {
  const { dock, classes } = await setup();
  dock.show();
  assert.ok(classes.has('docked'));
  dock.dragOut(true);
  assert.ok(classes.has('dragout'));
  dock.hide();
  dock.dragOut(false);
  assert.strictEqual(classes.size, 0);
});

test('глазки следят за курсором, а во сне закрыты и смотрят прямо, над головой «z»', async () => {
  const awake = await setup();
  run(awake.dock, { look: { x: 1000, y: 0 } }, 1);
  assert.ok(parseFloat(awake.vars['--ex']) > 1.2, awake.vars['--ex']);
  assert.strictEqual(awake.vars['--zo'], '0');
  assert.ok(Number(awake.vars['--blink']) > 0.9);

  const asleep = await setup();
  run(asleep.dock, { look: { x: 1000, y: 0 }, sleeping: true }, 1);
  assert.strictEqual(parseFloat(asleep.vars['--ex']), 0);
  assert.ok(Number(asleep.vars['--blink']) < 0.3, asleep.vars['--blink']);
  assert.ok(Number(asleep.vars['--zo']) > 0.5, asleep.vars['--zo']);
});

test('думает — заколка-звёздочка крутится быстро; говорит — рот открыт и расходится свечение', async () => {
  const idle = await setup();
  const thinking = await setup();
  run(idle.dock, {}, 0.1);
  run(thinking.dock, { thinking: true }, 0.1);
  assert.ok(parseFloat(thinking.vars['--sr']) > 10 * parseFloat(idle.vars['--sr']));
  assert.strictEqual(thinking.vars['--ss'], '1.200');

  const speaking = await setup();
  run(speaking.dock, { speaking: true, level: 1 }, 0.1);
  const height = (d) => Math.max(...d.match(/-?[\d.]+/g).filter((_, i) => i % 2 === 1).map(Number)) - Math.min(...d.match(/-?[\d.]+/g).filter((_, i) => i % 2 === 1).map(Number));
  assert.ok(height(speaking.mouth.d) > 5, speaking.mouth.d);
  assert.ok(height(idle.mouth.d) < 3, idle.mouth.d);
  assert.ok(Number(speaking.vars['--ring']) > 0.3);
  assert.strictEqual(idle.vars['--ring'], '0.00');

  const listening = await setup();
  run(listening.dock, { listening: true }, 1);
  assert.ok(Number(listening.vars['--ring']) > 0.7);
});

test('wiggle подбрасывает кружок, shake трясёт', async () => {
  const { dock, vars } = await setup();
  dock.wiggle();
  dock.update(0.1, STATE);
  assert.ok(parseFloat(vars['--jy']) < -1, vars['--jy']);
  dock.shake();
  dock.update(0.1, STATE);
  assert.ok(Math.abs(parseFloat(vars['--jx'])) > 0.5, vars['--jx']);
});

test('рот: закрыт — тонкая улыбка, открыт — выше; «и» шире, «у» уже; грусть опускает уголки', async () => {
  const { mouthPath } = await load();
  const ys = (d) => d.match(/-?[\d.]+/g).filter((_, i) => i % 2 === 1).map(Number);
  const xs = (d) => d.match(/-?[\d.]+/g).filter((_, i) => i % 2 === 0).map(Number);
  const h = (d) => Math.max(...ys(d)) - Math.min(...ys(d));
  const w = (d) => Math.max(...xs(d)) - Math.min(...xs(d));
  assert.ok(h(mouthPath(0, 0, 0.5)) < 3);
  assert.ok(h(mouthPath(1)) > 8);
  assert.ok(w(mouthPath(0.5, 1)) > w(mouthPath(0.5, -1)) + 3);
  // Грусть: середина губ выше уголков (дуга вверх), улыбка — ниже.
  const mid = (d) => ys(d)[1];
  assert.ok(mid(mouthPath(0, 0, -1)) < 65 && mid(mouthPath(0, 0, 1)) > 65);
  // Плохие числа не ломают рисунок.
  assert.ok(!/NaN|Infinity/.test(mouthPath(NaN, 'x', undefined)));
});

test('лицо по состоянию: сон, слушает, думает, эмоции, форма гласной', async () => {
  const { faceFor } = await load();
  const base = { ...STATE };
  assert.strictEqual(faceFor({ ...base, sleeping: true }).shut, 1);
  const listen = faceFor({ ...base, listening: true });
  assert.ok(listen.tilt > 5 && listen.browY < 0 && listen.smile > 0.4);
  assert.ok(faceFor({ ...base, thinking: true }).look.y < 0); // думает — смотрит вверх
  assert.strictEqual(faceFor(base, { happy: true }).hap, 1);
  const wow = faceFor({ ...base, emotion: 'surprised' });
  assert.ok(wow.eyeS > 1 && wow.open >= 0.45 && wow.wide < 0);
  assert.ok(faceFor({ ...base, emotion: 'sad' }).smile < 0);
  assert.ok(faceFor({ ...base, emotion: 'angry' }).browT > 0);
  assert.ok(faceFor(base, { mad: true }).angry === 1);
  // Говорит «и» — рот шире, «у» — круглее; громкость открывает рот.
  const ee = faceFor({ ...base, speaking: true, level: 0.6, shape: [0, 1, 0, 0, 0] });
  const oo = faceFor({ ...base, speaking: true, level: 0.6, shape: [0, 0, 1, 0, 0] });
  assert.ok(ee.wide > 0.5 && oo.wide < -0.5 && ee.open === 0.6);
});

test('у края и в углу фигурка наклоняется к экрану, слушая — голова наклонена', async () => {
  const left = await setup();
  run(left.dock, { spot: 'l' }, 2);
  assert.ok(parseFloat(left.vars['--lean']) > 7, left.vars['--lean']);
  const right = await setup();
  run(right.dock, { spot: 'br' }, 2);
  assert.ok(parseFloat(right.vars['--lean']) < -4, right.vars['--lean']);
  const listening = await setup();
  run(listening.dock, { listening: true }, 2);
  assert.ok(Math.abs(parseFloat(listening.vars['--tilt'])) > 4, listening.vars['--tilt']);
  assert.ok(parseFloat(listening.vars['--by']) < -0.5, listening.vars['--by']);
});

test('клик — глаза-дужки и машет рукой; во сне — закрытые глаза', async () => {
  const a = await setup();
  a.fire('pointerdown', { screenX: 1, screenY: 1 });
  a.fire('pointerup', { screenX: 1, screenY: 1, buttons: 0 });
  run(a.dock, {}, 0.3);
  assert.ok(Number(a.vars['--hap']) > 0.5, a.vars['--hap']);
  assert.ok(parseFloat(a.vars['--hr']) < -1, a.vars['--hr']);
  const b = await setup();
  run(b.dock, { sleeping: true }, 1.5);
  assert.ok(Number(b.vars['--shut']) > 0.9, b.vars['--shut']);
});

test('вид значка и своя картинка: «говорит» показывается, пока открыт рот', async () => {
  const { dock, attrs, vars } = await setup();
  dock.setStyle('neko');
  assert.strictEqual(attrs['data-style'], 'neko');
  dock.setStyle('');
  assert.strictEqual(attrs['data-style'], 'lilac');
  dock.pictures('blob:idle', 'blob:talk');
  assert.strictEqual(attrs['idle.href'], 'blob:idle');
  assert.strictEqual(attrs['talk.href'], 'blob:talk');
  assert.strictEqual(attrs['data-talkpic'], '1');
  dock.pictures('blob:idle', '');
  assert.strictEqual(attrs['talk.href'], 'blob:idle');
  assert.strictEqual(attrs['data-talkpic'], '0');
  run(dock, { speaking: true, level: 0.9 }, 0.2);
  assert.strictEqual(vars['--talk'], '1');
  run(dock, { speaking: false, level: 0 }, 0.5);
  assert.strictEqual(vars['--talk'], '0');
});

test('кошачьи ушки: слушая — торчат в стороны, грустит — опущены', async () => {
  const listen = await setup();
  run(listen.dock, { listening: true }, 1);
  assert.ok(parseFloat(listen.vars['--earr']) > 4 && parseFloat(listen.vars['--earl']) < -4, `${listen.vars['--earl']} ${listen.vars['--earr']}`);
  const sad = await setup();
  run(sad.dock, { emotion: 'sad' }, 1);
  assert.ok(parseFloat(sad.vars['--earr']) > 12, sad.vars['--earr']);
});

test.after(() => delete globalThis.document);
