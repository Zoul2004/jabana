import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { clean, normalizeName, LIMITS } from './validate.js';

const DAY = 86_400_000;

export function createStore({ graceMs = 180_000, now = Date.now,
  timers = { set: setTimeout, clear: clearTimeout }, emit = () => {} } = {}) {
  const rooms = new Map();
  const active = r => [...r.members.values()].filter(m => m.online);
  const touch = r => { r.lastActive = now(); };

  function setAdmin(room, id) {
    room.adminId = id;
    if (id) emit(room, { type: 'admin', id, name: room.members.get(id).name });
  }
  const elect = room =>
    setAdmin(room, active(room).sort((a, b) => a.joinedAt - b.joinedAt)[0]?.id ?? null);

  function remove(room, member) {
    timers.clear(member.timer);
    room.members.delete(member.id);
    room.names.delete(normalizeName(member.name));
    emit(room, { type: 'left', id: member.id });
    if (room.adminId === member.id) elect(room);
  }

  return {
    rooms,
    create({ name, description, freeMode }) {
      name = clean(name, LIMITS.room);
      description = description ? clean(description, LIMITS.description) : '';
      if (!name || description === null || rooms.size >= 500) return null;
      const room = { id: randomUUID(), name, description, freeMode: freeMode === true,
        members: new Map(), names: new Map(), adminId: null, lastActive: now() };
      rooms.set(room.id, room);
      return room;
    },
    join(roomId, rawName) {
      const room = rooms.get(roomId), name = clean(rawName, LIMITS.user);
      if (!room || !name || room.members.size >= 8) return null;
      const key = normalizeName(name);
      if (!key || room.names.has(key)) return null;
      const member = { id: randomUUID(), name, joinedAt: now(), online: true,
        token: randomBytes(32).toString('hex') };
      room.members.set(member.id, member);
      room.names.set(key, member.id);
      touch(room);
      if (!room.adminId) setAdmin(room, member.id);
      return { room, member };
    },
    auth(roomId, token) {
      const room = rooms.get(roomId);
      if (!room || typeof token !== 'string') return null;
      const given = Buffer.from(token);
      for (const member of room.members.values()) {
        const real = Buffer.from(member.token);
        if (real.length === given.length && timingSafeEqual(real, given)) return { room, member };
      }
      return null;
    },
    disconnect(room, member) {
      member.online = false;
      timers.clear(member.timer);
      member.timer = timers.set(() => remove(room, member), graceMs);
    },
    resume(room, member) {
      timers.clear(member.timer);
      member.online = true;
      touch(room);
      if (!room.adminId) elect(room);
    },
    transfer(room, from, toId) {
      const to = room.members.get(toId);
      if (room.adminId !== from.id || !to?.online || to === from) return false;
      setAdmin(room, to.id);
      return true;
    },
    leave(room, member) {
      // An admin must hand over first while others are active.
      if (room.adminId === member.id && active(room).some(m => m !== member)) return false;
      remove(room, member);
      return true;
    },
    sweep() {
      for (const [id, r] of rooms)
        if (!active(r).length && now() - r.lastActive >= DAY) rooms.delete(id);
    },
    touch,
  };
}
