(function () {
'use strict';
// Card = "Ah", "Td", "2c" ... rank char + suit char (s h d c).
const RANKS = '23456789TJQKA';
const SUITS = 'shdc';

function newDeck() {
  const d = [];
  for (const r of RANKS) for (const s of SUITS) d.push(r + s);
  return d;
}

// Fisher-Yates with a supplied random-int function (crypto in production).
function shuffle(deck, randInt) {
  const a = deck.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = randInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const rv = (c) => RANKS.indexOf(c[0]) + 2; // 2..14

// Categories, higher is better.
const CAT = {
  HIGH: 0, PAIR: 1, TWO_PAIR: 2, TRIPS: 3, STRAIGHT: 4,
  FLUSH: 5, FULL_HOUSE: 6, QUADS: 7, STRAIGHT_FLUSH: 8,
};
const CAT_NAME_VI = [
  'Mậu thầu', 'Đôi', 'Thú', 'Sám cô', 'Sảnh',
  'Thùng', 'Cù lũ', 'Tứ quý', 'Thùng phá sảnh',
];

// Returns the top card of a straight in a set of rank values, or 0.
function straightTop(values) {
  const set = new Set(values);
  if (set.has(14)) set.add(1); // wheel A-2-3-4-5
  for (let top = 14; top >= 5; top--) {
    let ok = true;
    for (let k = 0; k < 5; k++) if (!set.has(top - k)) { ok = false; break; }
    if (ok) return top;
  }
  return 0;
}

// Evaluate best 5-card hand out of 5..7 cards.
// Returns { cat, ranks: [..tiebreak values], name }.
function evaluate(cards) {
  const bySuit = {};
  for (const c of cards) (bySuit[c[1]] = bySuit[c[1]] || []).push(rv(c));
  for (const s in bySuit) {
    if (bySuit[s].length >= 5) {
      const top = straightTop(bySuit[s]);
      if (top) return mk(CAT.STRAIGHT_FLUSH, [top]);
    }
  }
  const counts = {};
  for (const c of cards) counts[rv(c)] = (counts[rv(c)] || 0) + 1;
  const groups = Object.entries(counts)
    .map(([v, n]) => [Number(v), n])
    .sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const values = cards.map(rv).sort((a, b) => b - a);
  const kick = (excl, n) => [...new Set(values)].filter((v) => !excl.includes(v)).slice(0, n);

  if (groups[0][1] === 4) return mk(CAT.QUADS, [groups[0][0], ...kick([groups[0][0]], 1)]);
  const trips = groups.filter((g) => g[1] === 3).map((g) => g[0]);
  const pairs = groups.filter((g) => g[1] === 2).map((g) => g[0]);
  if (trips.length && (trips.length > 1 || pairs.length)) {
    const t = trips[0];
    const p = Math.max(...trips.slice(1), ...pairs);
    return mk(CAT.FULL_HOUSE, [t, p]);
  }
  for (const s in bySuit) {
    if (bySuit[s].length >= 5) {
      return mk(CAT.FLUSH, bySuit[s].sort((a, b) => b - a).slice(0, 5));
    }
  }
  const st = straightTop(values);
  if (st) return mk(CAT.STRAIGHT, [st]);
  if (trips.length) return mk(CAT.TRIPS, [trips[0], ...kick([trips[0]], 2)]);
  if (pairs.length >= 2) {
    const [a, b] = pairs.slice(0, 2);
    return mk(CAT.TWO_PAIR, [a, b, ...kick([a, b], 1)]);
  }
  if (pairs.length) return mk(CAT.PAIR, [pairs[0], ...kick([pairs[0]], 3)]);
  return mk(CAT.HIGH, values.slice(0, 5));
}

function mk(cat, ranks) {
  return { cat, ranks, name: CAT_NAME_VI[cat] };
}

// >0 if a beats b, <0 if b beats a, 0 tie.
function compare(a, b) {
  if (a.cat !== b.cat) return a.cat - b.cat;
  for (let i = 0; i < Math.max(a.ranks.length, b.ranks.length); i++) {
    const d = (a.ranks[i] || 0) - (b.ranks[i] || 0);
    if (d) return d;
  }
  return 0;
}

const PocelHand = { newDeck, shuffle, evaluate, compare, CAT, CAT_NAME_VI };
if (typeof module !== 'undefined' && module.exports) module.exports = PocelHand;
else globalThis.PocelHand = PocelHand;

})();
