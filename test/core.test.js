import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, eligibleVoters } from '../public/voting.js';
import { clean, rateLimiter } from '../validate.js';
import { createStore } from '../rooms.js';

const people = n => Array.from({ length: n }, (_, i) => ({ id: `u${i}`, joinedAt: i }));
const votes = (...c) => new Map(c.map((v, i) => [`u${i}`, v]));

test('voting rules', () => {
  assert.equal(evaluate(votes('kick', 'kick', 'keep'), people(3)), 'kick');
  assert.equal(evaluate(votes('kick', 'neutral'), people(3)), 'keep');
  assert.equal(evaluate(votes('kick', 'skip'), people(4)), 'kick');
  assert.equal(evaluate(votes('kick'), people(3)), 'no-quorum');
  const ids = eligibleVoters(people(5), { targetId: 'u0', participants: ['u1'], startedAt: 3 }).map(m => m.id);
  assert.deepEqual(ids, ['u2', 'u3']);
});

test('admin grace handoff and token checks', () => {
  let t = 0; const queue = new Map();
  const store = createStore({ now: () => ++t, timers: {
    set: fn => { queue.set(++t, fn); return t; }, clear: id => queue.delete(id) } });
  const room = store.create({ name: 'r' });
  const a = store.join(room.id, 'a').member, b = store.join(room.id, 'b').member;
  store.join(room.id, 'c');
  assert.equal(store.auth(room.id, 'bad'), null);
  assert.equal(store.auth(room.id, a.token).member, a);
  assert.equal(store.leave(room, a), false);
  assert.equal(store.transfer(room, b, a.id), false);
  store.disconnect(room, a); store.resume(room, a);
  assert.equal(queue.size, 0);
  assert.equal(room.adminId, a.id);
  store.disconnect(room, a); [...queue.values()][0]();
  assert.equal(room.adminId, b.id);
  assert.equal(store.auth(room.id, a.token), null);
});

test('input validation and rate limit', () => {
  assert.equal(clean('x'.repeat(25), 24), null);
  assert.equal(clean(5, 24), null);
  let t = 0; const allow = rateLimiter(2, 1000, () => t);
  assert.deepEqual([allow(), allow(), allow()], [true, true, false]);
  t = 1000; assert.equal(allow(), true);
});
