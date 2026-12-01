'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluate, compare, CAT } = require('../web/engine/hand');
const G = require('../web/engine/game');

const ev = (s) => evaluate(s.split(' '));

test('hand categories', () => {
  assert.equal(ev('9s 8s 7s 6s 5s Kd 2c').cat, CAT.STRAIGHT_FLUSH);
  assert.equal(ev('As 2s 3s 4s 5s Kd Qc').cat, CAT.STRAIGHT_FLUSH);
  assert.equal(ev('Ks Kh Kd Kc 3s 2d 4c').cat, CAT.QUADS);
  assert.equal(ev('Qs Qh Qd 7c 7s 2d 3c').cat, CAT.FULL_HOUSE);
  assert.equal(ev('Qs Qh Qd 7c 7s 7d 3c').cat, CAT.FULL_HOUSE);
  assert.equal(ev('Ah Jh 8h 4h 2h Kd Qc').cat, CAT.FLUSH);
  assert.equal(ev('Td 9c 8s 7h 6d 2c 2s').cat, CAT.STRAIGHT);
  assert.equal(ev('Ad 2c 3s 4h 5d Kc Qs').ranks[0], 5);
  assert.equal(ev('8s 8h 8d Kc 2s 4d 9c').cat, CAT.TRIPS);
  assert.equal(ev('Js Jh 4d 4c As 2d 3c').cat, CAT.TWO_PAIR);
  assert.equal(ev('Ts Th Kd 6c 3s 2d 9c').cat, CAT.PAIR);
  assert.equal(ev('As Qd 9c 6h 2s 3d 4c').cat, CAT.HIGH);
});

test('kickers and ties', () => {
  assert.ok(compare(ev('As Ad Kc 7h 2s 3d 4c'), ev('Ah Ac Qc 7d 2h 3c 4d')) > 0);
  assert.equal(compare(ev('As Kd 9c 6h 2s'), ev('Ah Kc 9d 6s 2h')), 0);
  assert.ok(compare(ev('Js Jh 4d 4c As'), ev('Jd Jc 4h 4s Kd')) > 0);
});

// Deterministic deck: randInt always 0 → shuffle keeps a known order; we then overwrite cards.
const rand0 = () => 0;
function table(n, stack = 40) {
  const t = G.createTable();
  for (let i = 0; i < n; i++) { G.sit(t, 'p' + i, 'P' + i, stack); G.setReady(t, 'p' + i); }
  return t;
}
const chips = (t) => t.seats.reduce((a, s) => a + s.stack + s.total * (t.phase === 'ended' ? 0 : 1), 0);

test('blinds: dealer posts SB, next posts BB, dealer acts first', () => {
  const t = table(3);
  G.startHand(t, rand0);
  assert.equal(t.dealer, 0);
  assert.equal(t.seats[0].bet, 1);
  assert.equal(t.seats[1].bet, 2);
  assert.equal(t.toAct, 0);
  assert.equal(t.seats[0].cards.length, 2);
});

test('dealer rotates to last hand big blind', () => {
  const t = table(3);
  G.startHand(t, rand0);
  G.act(t, 'p0', { type: 'fold' });
  G.act(t, 'p1', { type: 'fold' });
  assert.equal(t.phase, 'ended');
  t.seats.forEach((s) => G.setReady(t, s.uid));
  G.startHand(t, rand0);
  assert.equal(t.dealer, 1);
  assert.equal(t.toAct, 1);
});

test('free raise of 1 chip is legal; check blocked after a raise', () => {
  const t = table(3);
  G.startHand(t, rand0);
  G.act(t, 'p0', { type: 'raise', amount: 10 }); // p0 bet = 2 + 10 = 12
  assert.equal(t.currentBet, 12);
  G.act(t, 'p1', { type: 'raise', amount: 1 });  // p1 to 13
  assert.equal(t.currentBet, 13);
  assert.throws(() => G.act(t, 'p2', { type: 'check' }), G.RuleError);
});

test('timeout checks when possible, folds otherwise', () => {
  const t = table(2);
  G.startHand(t, rand0); // p0 SB 1, p1 BB 2; p0 to act, owes 1
  G.act(t, 'p0', { type: 'timeout' });
  assert.equal(t.phase, 'ended');
  assert.equal(t.seats[0].folded, true);

  const t2 = table(2);
  G.startHand(t2, rand0);
  G.act(t2, 'p0', { type: 'call' });
  G.act(t2, 'p1', { type: 'timeout' }); // BB can check
  assert.equal(t2.phase, 'flop');
  assert.equal(t2.board.length, 3);
  assert.equal(t2.toAct, 0, 'dealer acts first on the flop');
});

test('full hand to showdown conserves chips', () => {
  const t = table(4);
  const total = 160;
  G.startHand(t, rand0);
  for (const u of ['p0', 'p1', 'p2', 'p3']) if (t.seats[t.toAct].uid === u) G.act(t, u, { type: t.currentBet > t.seats[t.toAct].bet ? 'call' : 'check' });
  let guard = 0;
  while (t.phase !== 'ended' && guard++ < 50) {
    const s = t.seats[t.toAct];
    G.act(t, s.uid, { type: t.currentBet > s.bet ? 'call' : 'check' });
  }
  assert.equal(t.phase, 'ended');
  assert.equal(t.board.length, 5);
  assert.equal(t.seats.reduce((a, s) => a + s.stack, 0), total);
});

test('side pots: short all-in only wins what they matched', () => {
  const t = G.createTable();
  G.sit(t, 'a', 'A', 10); G.sit(t, 'b', 'B', 50); G.sit(t, 'c', 'C', 50);
  t.seats.forEach((s) => G.setReady(t, s.uid));
  G.startHand(t, rand0);
  // Force cards: A best, B second, C worst.
  t.seats[0].cards = ['As', 'Ah']; t.seats[1].cards = ['Ks', 'Kh']; t.seats[2].cards = ['2c', '7d'];
  t.deck = ['3d', '4s', '8c', '9h', 'Jd', 'Qc', '5h', '6c']; // pops from end: 6c 5h Qc then Jd then 9h
  G.act(t, 'a', { type: 'allin' });   // A 10
  G.act(t, 'b', { type: 'raise', amount: 20 }); // B to 30
  G.act(t, 'c', { type: 'call' });    // C 30
  let guard = 0;
  while (t.phase !== 'ended' && guard++ < 20) { const s = t.seats[t.toAct]; G.act(t, s.uid, { type: 'check' }); }
  assert.equal(t.phase, 'ended');
  // main pot 30 to A, side pot 40 to B
  assert.equal(t.seats[0].stack, 30);
  assert.equal(t.seats[1].stack, 20 + 40);
  assert.equal(t.seats[2].stack, 20);
});

test('straight flush winner collects 10 from every player dealt in, folded too, debt allowed', () => {
  const t = G.createTable();
  G.sit(t, 'a', 'A', 40); G.sit(t, 'b', 'B', 40); G.sit(t, 'c', 'C', 3);
  t.seats.forEach((s) => G.setReady(t, s.uid));
  G.startHand(t, rand0);
  t.seats[0].cards = ['9s', '8s']; t.seats[1].cards = ['Kd', 'Kh']; t.seats[2].cards = ['2c', '3d'];
  t.deck = ['2h', '4c', 'Ac', '5s', '6s', '7s'];
  G.act(t, 'a', { type: 'call' });
  G.act(t, 'b', { type: 'check' });
  G.act(t, 'c', { type: 'fold' }); // c posted nothing (not a blind) and folds
  let guard = 0;
  while (t.phase !== 'ended' && guard++ < 20) { const s = t.seats[t.toAct]; G.act(t, s.uid, { type: 'check' }); }
  assert.equal(t.result.bonuses.length, 2);
  assert.equal(t.seats[2].stack, 3 - 10); // owes 7
  assert.equal(t.seats.reduce((a, s) => a + s.stack, 0), 83);
});

test('spectator view hides every hole card; player sees only own', () => {
  const t = table(3);
  G.startHand(t, rand0);
  const spec = G.viewFor(t, null);
  assert.ok(spec.seats.every((s) => s.cards.every((c) => c === null)));
  const v = G.viewFor(t, 'p1');
  assert.ok(v.seats[1].cards.every(Boolean));
  assert.ok(v.seats[0].cards.every((c) => c === null));
});

test('chip moves only between hands', () => {
  const t = table(2);
  G.startHand(t, rand0);
  assert.throws(() => G.adjustStack(t, 'p0', 40), G.RuleError);
});
