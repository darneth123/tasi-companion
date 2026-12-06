// Мост между окном 3D-персонажа и главным процессом.
const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (cb) => ipcRenderer.on(channel, (_e, v) => cb(v));

contextBridge.exposeInMainWorld('tasiChar', {
  config: () => ipcRenderer.invoke('char:config'),
  area: (x, y) => ipcRenderer.invoke('char:area', x, y),
  customModel: () => ipcRenderer.invoke('char:customModel'), // байты своей модели .vrm или null
  activeWindow: () => ipcRenderer.invoke('char:window'),
  move: (x, y) => ipcRenderer.send('char:move', x, y),
  chibiPics: () => ipcRenderer.invoke('char:chibiPics'), // своя картинка значка: { idle, talk } — { type, bytes } | null
  dock: (x, y) => ipcRenderer.invoke('char:dock', x, y), // отпустили в углу экрана — свернуться в значок (null — не угол)
  undock: (x, y) => ipcRenderer.invoke('char:undock', x, y), // значок потянули из угла — снова в полный рост
  resize: (height) => ipcRenderer.send('char:resize', height),
  ignoreMouse: (v) => ipcRenderer.send('char:ignore', v),
  openChat: () => ipcRenderer.send('char:open'),
  menu: () => ipcRenderer.send('char:menu'),
  body: (m) => ipcRenderer.send('char:body', m),
  chore: (m) => ipcRenderer.send('char:chore', m), // шаг спектакля: grab | drop | hit | done | skip
  onConfig: on('char:config'),
  onCursor: on('char:cursor'),
  onClick: on('char:click'),
  onState: on('char:state'),
  onSay: on('char:say'),
  onWindow: on('char:window'),
  onTab: on('char:tab'), // в активном окне сменилась вкладка (заголовок): { id, x, y, w, h }
  onWheel: on('char:wheel'), // человек листает колесом мыши: { d, x, y }
  onAct: on('char:act'),
  onAttention: on('char:attention'), // строгий режим: подойти к окну, пожурить, «нажать»
  onChore: on('char:chore'),
  onMusic: on('char:music'), // играет музыка (true/false; что именно играет, сюда не приходит): пританцовывает
  onWant: on('char:want'), // её собственное желание (src/core/life.js): perch, sit, sulk, yawn, stretch, hobby, dance // подлететь к значку или окну и сделать дело руками (src/pc/desk.js)
});
