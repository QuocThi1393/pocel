(function () {
'use strict';
// Pocel table engine. Pure state machine: no I/O, no Firebase.
// Rules: see the "Luật chơi Poker" doc. Key house rules:
//  - Small blind 1, big blind 2. Dealer posts the small blind, next seat posts the big blind.
//  - Dealer acts first in EVERY betting round (pre-flop too); if the dealer is out, the next live seat.
//  - Free raise: any raise of at least 1 chip above the current bet.
//  - Timeout / disconnect / "Kết thúc lượt" with nothing picked: check if possible, else fold.
//  - Straight flush winner collects 10 chips from every other player dealt into the hand
//    (folded ones too); a balance may go negative and is repaid by the next top-up or gift.
const { newDeck, shuffle, evaluate, compare, CAT } = typeof require === 'function' ? require('./hand') : globalThis.PocelHand;

const SB = 1;
const BB = 2;
const SF_BONUS = 10;
const MAX_SEATS = 6;
const STREETS = ['preflop', 'flop', 'turn', 'river'];

class RuleError extends Error {}

function createTable() {
  return { handNo: 0, phase: 'waiting', seats: [], dealer: -1, board: [], deck: [], currentBet: 0, toAct: -1, log: [], result: null };
}

function sit(t, uid, name, stack) {
  if (t.seats.length >= MAX_SEATS) throw new RuleError('Bàn đã đủ 6 người');
  if (t.seats.some((s) => s.uid === uid)) throw new RuleError('Đã ngồi trong bàn');
  t.seats.push({ uid, name, stack, bet: 0, total: 0, cards: [], inHand: false, folded: false, allIn: false, acted: false, ready: false, shown: false });
}

// Leaving is only allowed between hands; chips stay on the account (caller saves s.stack).
function leave(t, uid) {
  if (t.phase !== 'waiting' && t.phase !== 'ended') throw new RuleError('Chỉ rời bàn được khi hết ván');
  const i = idx(t, uid);
  const [s] = t.seats.splice(i, 1);
  if (t.dealer >= t.seats.length) t.dealer = t.seats.length - 1;
  else if (i < t.dealer) t.dealer--;
  return s;
}

function setReady(t, uid) {
  if (t.phase !== 'waiting' && t.phase !== 'ended') throw new RuleError('Ván đang diễn ra');
  t.seats[idx(t, uid)].ready = true;
}

// Chips added or removed between hands (top-up, gift, push to bank) go through here.
function adjustStack(t, uid, delta) {
  if (t.phase !== 'waiting' && t.phase !== 'ended') throw new RuleError('Chỉ giao dịch chip được giữa các ván');
  const i = t.seats.findIndex((s) => s.uid === uid);
  if (i >= 0) t.seats[i].stack += delta;
}

function canStart(t) {
  const ready = t.seats.filter((s) => s.ready && s.stack > 0);
  return ready.length >= 2;
}

function startHand(t, randInt) {
  if (!canStart(t)) throw new RuleError('Cần ít nhất 2 người sẵn sàng và còn chip');
  t.handNo++;
  t.board = [];
  t.result = null;
  t.log = [];
  t.deck = shuffle(newDeck(), randInt);
  for (const s of t.seats) {
    Object.assign(s, { bet: 0, total: 0, cards: [], folded: false, allIn: false, acted: false, shown: false });
    s.inHand = s.ready && s.stack > 0;
    s.ready = false;
  }
  // Next dealer = the seat that posted the big blind last hand = next live seat clockwise.
  t.dealer = nextIn(t, t.dealer);
  const bbSeat = nextIn(t, t.dealer);
  post(t, t.dealer, SB);
  post(t, bbSeat, BB);
  t.currentBet = Math.max(t.seats[t.dealer].bet, t.seats[bbSeat].bet);
  for (let k = 0; k < 2; k++) for (const i of order(t, t.dealer)) t.seats[i].cards.push(t.deck.pop());
  t.phase = 'preflop';
  t.toAct = firstToAct(t);
  t.log.push({ type: 'start', handNo: t.handNo, dealer: t.seats[t.dealer].uid, bb: t.seats[bbSeat].uid });
  if (t.toAct < 0) runOut(t);
  return t;
}

function post(t, i, amt) {
  const s = t.seats[i];
  const pay = Math.min(amt, s.stack);
  s.stack -= pay; s.bet += pay; s.total += pay;
  if (s.stack === 0) s.allIn = true;
}

// Legal actions for the seat to act, for the UI.
function legal(t) {
  const s = t.seats[t.toAct];
  if (!s) return null;
  const toCall = t.currentBet - s.bet;
  return {
    uid: s.uid,
    check: toCall === 0,
    call: toCall > 0 ? Math.min(toCall, s.stack) : 0,
    raiseMin: toCall + 1, // chips to put in now for the smallest legal raise
    raiseMax: s.stack,
    canRaise: s.stack > toCall,
  };
}

// action: { type: 'check'|'call'|'raise'|'allin'|'fold'|'timeout', amount? }
// For 'raise', amount = how many chips ABOVE the current bet (free raise, min 1).
function act(t, uid, action) {
  if (!STREETS.includes(t.phase)) throw new RuleError('Không có ván đang chơi');
  const i = t.toAct;
  const s = t.seats[i];
  if (!s || s.uid !== uid) throw new RuleError('Chưa đến lượt bạn');
  const toCall = t.currentBet - s.bet;
  let type = action.type;
  if (type === 'timeout') type = toCall === 0 ? 'check' : 'fold';

  switch (type) {
    case 'fold':
      s.folded = true;
      break;
    case 'check':
      if (toCall !== 0) throw new RuleError('Không thể Xem khi đã có người tố');
      break;
    case 'call':
      if (toCall === 0) throw new RuleError('Không có gì để Theo');
      put(t, i, Math.min(toCall, s.stack));
      break;
    case 'raise': {
      const by = Math.floor(Number(action.amount));
      if (!(by >= 1)) throw new RuleError('Tố tối thiểu 1 chip');
      const need = toCall + by;
      if (need > s.stack) throw new RuleError('Không đủ chip, hãy chọn All-in');
      put(t, i, need);
      break;
    }
    case 'allin':
      if (s.stack === 0) throw new RuleError('Đã hết chip');
      put(t, i, s.stack);
      break;
    default:
      throw new RuleError('Hành động không hợp lệ');
  }
  if (s.bet > t.currentBet) {
    t.currentBet = s.bet;
    // Everyone else must act again.
    for (const o of t.seats) if (o !== s) o.acted = false;
  }
  s.acted = true;
  t.log.push({ type: 'act', uid, action: type, amount: s.bet, street: t.phase, auto: action.type === 'timeout' });
  advance(t);
  return t;
}

function put(t, i, amt) {
  const s = t.seats[i];
  s.stack -= amt; s.bet += amt; s.total += amt;
  if (s.stack === 0) s.allIn = true;
}

function live(t) { return t.seats.map((s, i) => i).filter((i) => t.seats[i].inHand && !t.seats[i].folded); }
function canBet(t, i) { const s = t.seats[i]; return s.inHand && !s.folded && !s.allIn; }

function advance(t) {
  const alive = live(t);
  if (alive.length === 1) return finish(t, alive);
  const pending = t.seats.map((s, i) => i).filter((i) => canBet(t, i) && (!t.seats[i].acted || t.seats[i].bet < t.currentBet));
  if (pending.length) {
    t.toAct = nextWhere(t, t.toAct, (i) => pending.includes(i));
    return;
  }
  nextStreet(t);
}

function nextStreet(t) {
  for (const s of t.seats) { s.bet = 0; s.acted = false; }
  t.currentBet = 0;
  const n = STREETS.indexOf(t.phase);
  if (n === 3) return showdown(t);
  t.phase = STREETS[n + 1];
  const count = t.phase === 'flop' ? 3 : 1;
  for (let k = 0; k < count; k++) t.board.push(t.deck.pop());
  // Fewer than two players can still bet (the rest are all-in): no more betting.
  const bettors = t.seats.map((s, i) => i).filter((i) => canBet(t, i));
  if (bettors.length < 2) return runOut(t);
  t.toAct = firstToAct(t);
}

// Deal the rest of the board with no betting (everyone all-in).
function runOut(t) {
  while (t.board.length < 5) t.board.push(t.deck.pop());
  for (const s of t.seats) { s.bet = 0; s.acted = false; }
  t.phase = 'river';
  showdown(t);
}

function firstToAct(t) {
  // Dealer acts first in every round; if the dealer cannot bet, the next seat that can.
  if (canBet(t, t.dealer)) return t.dealer;
  return nextWhere(t, t.dealer, (i) => canBet(t, i));
}

// Build side pots from total contributions.
function pots(t) {
  const contrib = t.seats.map((s, i) => ({ i, total: s.total, live: s.inHand && !s.folded })).filter((c) => c.total > 0);
  const levels = [...new Set(contrib.filter((c) => c.live).map((c) => c.total))].sort((a, b) => a - b);
  const out = [];
  let prev = 0;
  for (const lv of levels) {
    let amount = 0;
    for (const c of contrib) amount += Math.max(0, Math.min(c.total, lv) - prev);
    const eligible = contrib.filter((c) => c.live && c.total >= lv).map((c) => c.i);
    if (amount > 0) out.push({ amount, eligible });
    prev = lv;
  }
  // Chips folded players put in above the highest live level go to the last pot.
  const extra = contrib.reduce((a, c) => a + Math.max(0, c.total - prev), 0);
  if (extra && out.length) out[out.length - 1].amount += extra;
  return out;
}

function showdown(t) {
  t.phase = 'showdown';
  const alive = live(t);
  const evals = {};
  for (const i of alive) { evals[i] = evaluate([...t.seats[i].cards, ...t.board]); t.seats[i].shown = true; }
  const awards = [];
  for (const p of pots(t)) {
    let best = null; let winners = [];
    for (const i of p.eligible) {
      const c = best ? compare(evals[i], best) : 1;
      if (c > 0) { best = evals[i]; winners = [i]; } else if (c === 0) winners.push(i);
    }
    splitPot(t, p.amount, winners, awards);
  }
  const mainWinners = [...new Set(awards.filter((a) => a.pot === 0).map((a) => a.i))];
  settle(t, awards, mainWinners.filter((i) => evals[i].cat === CAT.STRAIGHT_FLUSH), evals);
}

function finish(t, alive) {
  // Everyone else folded: the last player takes every pot without showing.
  const total = t.seats.reduce((a, s) => a + s.total, 0);
  const awards = [{ i: alive[0], amount: total, pot: 0 }];
  t.phase = 'showdown';
  settle(t, awards, [], null);
}

// Odd chip goes to the winner sitting closest to the left of the dealer.
function splitPot(t, amount, winners, awards) {
  const potIndex = awards.length ? Math.max(...awards.map((a) => a.pot)) + 1 : 0;
  const sorted = order(t, nextSeat(t, t.dealer)).filter((i) => winners.includes(i));
  const share = Math.floor(amount / sorted.length);
  let rest = amount - share * sorted.length;
  for (const i of sorted) { awards.push({ i, amount: share + (rest > 0 ? 1 : 0), pot: potIndex }); if (rest > 0) rest--; }
}

function settle(t, awards, sfWinners, evals) {
  for (const a of awards) t.seats[a.i].stack += a.amount;
  const bonuses = [];
  for (const w of sfWinners) bonuses.push(...straightFlushBonus(t, w));
  t.result = {
    handNo: t.handNo,
    board: t.board.slice(),
    awards: awards.map((a) => ({ uid: t.seats[a.i].uid, amount: a.amount, pot: a.pot, hand: evals && evals[a.i] ? evals[a.i].name : null })),
    bonuses,
    deltas: Object.fromEntries(t.seats.filter((s) => s.inHand).map((s) => [s.uid, 0])),
  };
  for (const s of t.seats) if (s.inHand) t.result.deltas[s.uid] -= s.total;
  for (const a of awards) t.result.deltas[t.seats[a.i].uid] += a.amount;
  for (const b of bonuses) { t.result.deltas[b.from] -= b.amount; t.result.deltas[b.to] += b.amount; }
  t.toAct = -1;
  t.phase = 'ended';
  t.log.push({ type: 'end', handNo: t.handNo });
}

// Winner shows a straight flush after everyone folded: same bonus applies.
function showAfterFold(t, uid) {
  if (t.phase !== 'ended' || !t.result) throw new RuleError('Chỉ lật bài được khi hết ván');
  const i = idx(t, uid);
  const s = t.seats[i];
  if (!t.result.awards.some((a) => a.uid === uid)) throw new RuleError('Chỉ người thắng mới chọn lật bài');
  if (s.shown) return t;
  s.shown = true;
  const ev = evaluate([...s.cards, ...t.board]);
  if (t.board.length >= 3 && ev.cat === CAT.STRAIGHT_FLUSH) {
    const b = straightFlushBonus(t, i);
    t.result.bonuses.push(...b);
    for (const x of b) { t.result.deltas[x.from] -= x.amount; t.result.deltas[x.to] += x.amount; }
  }
  return t;
}

function straightFlushBonus(t, w) {
  const out = [];
  for (let i = 0; i < t.seats.length; i++) {
    const s = t.seats[i];
    if (i === w || !s.inHand) continue;
    s.stack -= SF_BONUS; // may go negative = debt
    t.seats[w].stack += SF_BONUS;
    out.push({ from: s.uid, to: t.seats[w].uid, amount: SF_BONUS });
  }
  return out;
}

// What one viewer is allowed to see. Spectators (uid null) never see hole cards.
function viewFor(t, uid) {
  return {
    handNo: t.handNo, phase: t.phase, dealer: t.dealer, board: t.board, currentBet: t.currentBet,
    toAct: t.toAct, legal: t.toAct >= 0 && t.seats[t.toAct].uid === uid ? legal(t) : null,
    pot: t.seats.reduce((a, s) => a + s.total, 0),
    result: t.result,
    seats: t.seats.map((s) => ({
      uid: s.uid, name: s.name, stack: s.stack, bet: s.bet, folded: s.folded, allIn: s.allIn, inHand: s.inHand, ready: s.ready,
      cards: s.uid === uid || s.shown ? s.cards : s.cards.map(() => null),
    })),
  };
}

// ---- seat helpers ----
function idx(t, uid) { const i = t.seats.findIndex((s) => s.uid === uid); if (i < 0) throw new RuleError('Không ngồi trong bàn'); return i; }
function nextSeat(t, i) { return (i + 1) % t.seats.length; }
function order(t, from) { const n = t.seats.length; return Array.from({ length: n }, (_, k) => (from + k) % n).filter((i) => t.seats[i].inHand); }
function nextIn(t, i) {
  const n = t.seats.length;
  for (let k = 1; k <= n; k++) { const j = ((i < 0 ? -1 : i) + k + n) % n; if (t.seats[j].inHand) return j; }
  return -1;
}
function nextWhere(t, i, pred) {
  const n = t.seats.length;
  for (let k = 1; k <= n; k++) { const j = (i + k) % n; if (pred(j)) return j; }
  return -1;
}

const PocelGame = { createTable, sit, leave, setReady, adjustStack, canStart, startHand, act, legal, pots, showAfterFold, viewFor, RuleError, SB, BB, SF_BONUS };
if (typeof module !== 'undefined' && module.exports) module.exports = PocelGame;
else globalThis.PocelGame = PocelGame;

})();
