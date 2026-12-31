import { strings } from './i18n.js';

const $ = id => document.getElementById(id);
let lang = 'ar-SD', ws, me = null, mic = null, rooms = [], roomName = '', retries = 0, queue = Promise.resolve();
const members = new Map(), peers = new Map();
const t = k => strings[lang][k] ?? k;
const el = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
const button = (text, onclick) => Object.assign(el('button', text), { type: 'button', onclick });
const send = msg => ws.readyState === 1 && ws.send(JSON.stringify({ ...msg, token: me?.token }));
const status = text => { $('status').textContent = text; };

function render() {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'en' ? 'ltr' : 'rtl';
  for (const n of document.querySelectorAll('[data-i]')) n.textContent = t(n.dataset.i);
  $('text').placeholder = $('text').ariaLabel = t('message');
  const q = $('search').value.toLowerCase();
  const found = rooms.filter(r => r.name.toLowerCase().includes(q));
  $('rooms').replaceChildren(...found.map(r => {
    const li = el('li', '');
    li.append(el('span', `${r.name} (${r.count}) ${r.description}`), button(t('join'), () => {
      if (!$('user').reportValidity()) return;
      roomName = r.name;
      send({ type: 'join', roomId: r.id, user: $('user').value });
    }));
    return li;
  }));
  if (!found.length) $('rooms').append(el('li', t('empty')));
  $('members').replaceChildren(...[...members].map(([id, name]) => {
    const li = el('li', '');
    li.append(el('bdi', `${id === me?.adminId ? '👑 ' : ''}${name}`));
    if (me?.adminId === me?.id && id !== me?.id) li.append(button(t('admin'), () => send({ type: 'transfer', to: id })));
    return li;
  }));
}

function line(name, text) {
  const li = el('li', '');
  li.append(el('bdi', name), el('bdi', text));
  $('log').append(li);
}

function closePeer(id) {
  const p = peers.get(id);
  p?.pc.close();
  p?.audio.remove();
  peers.delete(id);
}

function peer(id) {
  closePeer(id);
  const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
  const p = { pc, audio: Object.assign(document.createElement('audio'), { autoplay: true }) };
  $('audio').append(p.audio);
  pc.ontrack = e => { p.audio.srcObject = new MediaStream([e.track]); };
  pc.ondatachannel = e => wire(id, p, e.channel);
  peers.set(id, p);
  return p;
}

function wire(id, p, channel) {
  p.channel = channel;
  channel.onmessage = e => {
    if (typeof e.data === 'string' && e.data.length <= 500) line(members.get(id), e.data);
  };
}

// Sends one complete SDP (no trickle), which stays under the server's rate limit.
async function describe(id, pc, description) {
  await pc.setLocalDescription(description);
  await new Promise(done => {
    if (pc.iceGatheringState === 'complete') return done();
    pc.onicegatheringstatechange = () => pc.iceGatheringState === 'complete' && done();
    setTimeout(done, 2000);
  });
  send({ type: 'signal', to: id, data: pc.localDescription });
}

async function call(id) {
  const p = peer(id);
  p.tx = p.pc.addTransceiver(mic?.getAudioTracks()[0] ?? 'audio', { direction: 'sendrecv' });
  wire(id, p, p.pc.createDataChannel('chat'));
  await describe(id, p.pc, await p.pc.createOffer());
}

async function signal({ from, data }) {
  if (data.type === 'offer') {
    const p = peer(from);
    await p.pc.setRemoteDescription(data);
    p.tx = p.pc.getTransceivers()[0];
    p.tx.direction = 'sendrecv';
    await p.tx.sender.replaceTrack(mic?.getAudioTracks()[0] ?? null);
    await describe(from, p.pc, await p.pc.createAnswer());
  } else await peers.get(from)?.pc.setRemoteDescription(data);
}

function reset(message = '') {
  for (const id of [...peers.keys()]) closePeer(id);
  mic?.getTracks().forEach(track => track.stop());
  mic = me = null;
  members.clear();
  $('log').replaceChildren();
  $('text').value = '';
  $('mic').ariaPressed = 'false';
  $('call').hidden = true;
  $('lobby').hidden = false;
  status(message);
  send({ type: 'list' });
  render();
}

const handlers = {
  rooms: m => { rooms = m.rooms; },
  joined(m) {
    const resumed = !!me;
    me = { id: m.id, token: m.token, roomId: m.roomId, adminId: m.adminId };
    retries = 0;
    members.clear();
    for (const x of m.members) members.set(x.id, x.name);
    $('title').textContent = roomName;
    $('lobby').hidden = true;
    $('call').hidden = false;
    status('');
    for (const x of m.members) if (x.id !== m.id && x.online) call(x.id);
    if (!resumed) $('mic').focus();
  },
  member(m) {
    if (!members.has(m.id)) status(`${m.name} ${t('joined')}`);
    members.set(m.id, m.name);
  },
  left(m) {
    status(`${members.get(m.id)} ${t('left')}`);
    members.delete(m.id);
    closePeer(m.id);
  },
  admin(m) {
    if (me) me.adminId = m.id;
    status(`Admin → @${m.name}`);
  },
  signal(m) { queue = queue.then(() => signal(m)).catch(() => closePeer(m.from)); },
  bye: () => reset(),
  error(m) {
    if (m.code !== 'auth') return status(t(m.code));
    if (retries++ < 10) setTimeout(() => me && send({ type: 'resume', roomId: me.roomId }), 3000);
    else reset(t('lost'));
  }
};

function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);
  ws.onopen = () => send(me ? { type: 'resume', roomId: me.roomId } : { type: 'list' });
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    handlers[m.type]?.(m);
    if (m.type !== 'signal') render();
  };
  ws.onclose = () => { status(t('offline')); setTimeout(connect, 2000); };
}

$('create').onsubmit = e => {
  e.preventDefault();
  roomName = $('name').value;
  send({ type: 'create', name: roomName, description: $('description').value, user: $('user').value });
};
$('chat').onsubmit = e => {
  e.preventDefault();
  const text = $('text').value.trim();
  const open = [...peers.values()].filter(p => p.channel?.readyState === 'open');
  if (!text) return;
  if (!open.length) return status(t('unsent'));
  for (const p of open) p.channel.send(text);
  line(members.get(me.id), text);
  $('text').value = '';
};
$('mic').onclick = async () => {
  try {
    if (!mic) {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!me) return stream.getTracks().forEach(track => track.stop());
      mic ??= stream;
      for (const p of peers.values()) await p.tx?.sender.replaceTrack(mic.getAudioTracks()[0]);
    } else mic.getAudioTracks()[0].enabled = !mic.getAudioTracks()[0].enabled;
    $('mic').ariaPressed = String(mic.getAudioTracks()[0].enabled);
  } catch { status(t('no-mic')); }
};
$('leave').onclick = () => send({ type: 'leave' });
$('search').oninput = render;
$('search').onfocus = () => send({ type: 'list' });
$('lang').onchange = e => { lang = e.target.value; render(); };
render();
connect();
