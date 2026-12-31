import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { WebSocketServer } from 'ws';
import { createStore } from './rooms.js';
import { rateLimiter } from './validate.js';

const PORT = process.env.PORT || 3000;
const ORIGIN = process.env.ORIGIN || `http://localhost:${PORT}`;
const TYPES = { html: 'text/html', css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml' };

const http = createServer(async (req, res) => {
  res.setHeader('Content-Security-Policy', `default-src 'self'; connect-src 'self' ${ORIGIN.replace(/^http/, 'ws')}; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'microphone=(self), camera=(self), display-capture=(self)');
  const path = req.url === '/' ? '/index.html' : req.url.split('?')[0];
  const ext = path.match(/^\/(?:(?:icons|assets)\/)?[\w-]+\.(html|css|js|svg)$/)?.[1];
  try {
    if (!ext) throw 0;
    const body = await readFile(new URL(`./public${path}`, import.meta.url));
    res.writeHead(200, { 'Content-Type': `${TYPES[ext]}; charset=utf-8` }).end(body);
  } catch { res.writeHead(404).end(); }
});

const sockets = new Map(); // memberId -> socket
const send = (ws, msg) => ws?.readyState === 1 && ws.send(JSON.stringify(msg));
const broadcast = (room, msg) => { for (const id of room.members.keys()) send(sockets.get(id), msg); };
const store = createStore({ graceMs: Number(process.env.GRACE_MS) || 180_000, emit: broadcast });

const wss = new WebSocketServer({ server: http, maxPayload: 16 * 1024,
  verifyClient: ({ origin }) => origin === ORIGIN });

wss.on('connection', ws => {
  const allow = rateLimiter(40, 1000);
  let session = null; // { roomId, id }
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});

  function enter({ room, member }) {
    session = { roomId: room.id, id: member.id };
    sockets.set(member.id, ws);
    send(ws, { type: 'joined', roomId: room.id, id: member.id, token: member.token,
      adminId: room.adminId, freeMode: room.freeMode,
      members: [...room.members.values()].map(({ id, name, online }) => ({ id, name, online })) });
    broadcast(room, { type: 'member', id: member.id, name: member.name });
  }

  ws.on('message', data => {
    if (!allow()) return ws.close(1008, 'rate');
    let m;
    try { m = JSON.parse(data); } catch { return send(ws, { type: 'error', code: 'json' }); }
    const fail = code => send(ws, { type: 'error', code });
    if (!m || typeof m.type !== 'string') return fail('schema');

    if (m.type === 'list') return send(ws, { type: 'rooms', rooms: [...store.rooms.values()]
      .map(r => ({ id: r.id, name: r.name, description: r.description, count: r.members.size })) });
    if (!session) {
      if (m.type === 'resume') {
        const found = store.auth(m.roomId, m.token);
        if (!found || sockets.get(found.member.id)?.readyState === 1) return fail('auth');
        store.resume(found.room, found.member);
        return enter(found);
      }
      if (m.type !== 'create' && m.type !== 'join') return fail('auth');
      const room = m.type === 'create' ? store.create(m) : null;
      const joined = store.join(room ? room.id : m.roomId, m.user);
      if (!joined) { if (room) store.rooms.delete(room.id); return fail('rejected'); }
      return enter(joined);
    }

    const found = store.auth(session.roomId, m.token);
    if (!found || found.member.id !== session.id) return fail('auth');
    const { room, member } = found;
    store.touch(room);
    if (m.type === 'signal' && room.members.has(m.to) && m.data)
      return send(sockets.get(m.to), { type: 'signal', from: member.id, data: m.data });
    if (m.type === 'transfer') return store.transfer(room, member, m.to) || fail('forbidden');
    if (m.type === 'leave') {
      if (!store.leave(room, member)) return fail('transfer-first');
      sockets.delete(member.id);
      session = null;
      return send(ws, { type: 'bye' });
    }
    fail('schema');
  });

  ws.on('close', () => {
    if (!session || sockets.get(session.id) !== ws) return;
    sockets.delete(session.id);
    const room = store.rooms.get(session.roomId), member = room?.members.get(session.id);
    if (member) store.disconnect(room, member);
  });
});

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) ws.terminate();
    else { ws.alive = false; ws.ping(); }
  }
}, 30_000);
setInterval(() => store.sweep(), 3_600_000);
http.listen(PORT);
