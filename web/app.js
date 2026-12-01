// Pocel web app: renders the spreadsheet-style table and talks to the store (Firebase or local demo).
import { db, auth } from './store.js';

const G = globalThis.PocelGame;
const TURN_MS = 36000;
const STREETS = ['preflop', 'flop', 'turn', 'river'];
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const now = () => Date.now();
const monthOf = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const hhmm = (t) => new Date(t).toTimeString().slice(0, 5);
const ddmm = (t) => { const d = new Date(t); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`; };
const randInt = (n) => crypto.getRandomValues(new Uint32Array(1))[0] % n;
const pref = (k, d) => { try { return localStorage.getItem('pocel.' + k) ?? d; } catch { return d; } };
const setPref = (k, v) => { try { localStorage.setItem('pocel.' + k, v); } catch { /* ignore */ } };

const S = {
  me: null, profile: null, watchName: null,
  users: [], bank: null, tableDoc: null, txs: [], hands: [], chat: [],
  tab: 'table', pick: null, mode: pref('mode', 'card'), office: pref('office', '0') === '1', month: monthOf(now()),
  toasted: new Set(), unsub: [],
};

// ---------- labels and card disguise ----------
const LB = {
  off: { title: 'Project P', chip: 'Chip', bet: 'Cược', pot: 'Pot', board: 'Bài chung', mine: 'Bài của bạn', hole: 'Bài tẩy', sec: 'CHIP', chart: 'Chip của người chơi', tab: 'Bàn chơi', end: 'Kết thúc lượt', file: 'Pocel.xlsx',
    acts: { check: 'Xem', call: 'Theo', raise: 'Tố', allin: 'All-in', fold: 'Bỏ bài' } },
  on: { title: 'Project P · Báo cáo Q4', chip: 'Ngân sách', bet: 'Chi phí', pot: 'Tổng', board: 'Mã chung', mine: 'Mã của bạn', hole: 'Mã', sec: 'NGÂN SÁCH', chart: 'Ngân sách theo người', tab: 'Q4', end: 'Lưu', file: 'Bao_cao_Q4.xlsx',
    acts: { check: 'Giữ', call: 'Khớp', raise: 'Tăng', allin: 'Tất cả', fold: 'Hủy' } },
};
const L = () => LB[S.office ? 'on' : 'off'];
const ACT_VI = { check: 'Xem', call: 'Theo', raise: 'Tố', allin: 'All-in', fold: 'Bỏ bài' };
const SUIT = { s: '♠', h: '♥', d: '♦', c: '♣' };
const SU = { s: [1, 'SP'], h: [2, 'HD'], d: [3, 'DV'], c: [4, 'CN'] };
const RN = (r) => ({ A: 14, K: 13, Q: 12, J: 11, T: 10 }[r] || Number(r));
function card(c, hide) {
  if (S.mode === 'card') {
    if (hide || !c) return '<span class="card back" title="Úp"></span>';
    const t = (c[0] === 'T' ? '10' : c[0]) + SUIT[c[1]];
    return `<span class="card${'hd'.includes(c[1]) ? ' r' : ''}">${t}</span>`;
  }
  if (hide || !c) return '<span class="cd blank"></span>';
  const r = RN(c[0]); const su = SU[c[1]];
  if (S.mode === 'icon') {
    const R = { A: '1️⃣', J: '💂', Q: '👸', K: '🤴', T: '🔟' }[c[0]] || (c[0] + '️⃣');
    const X = { h: '❤️', d: '🔶', c: '<span class="blk">🌳</span>', s: '<span class="flip">🖤</span>' }[c[1]];
    return `<span class="ic">${R}${X}</span>`;
  }
  if (S.mode === 'code') return `<span class="cd">${su[1]}-${r}</span>`;
  if (S.mode === 'num') return `<span class="cd">${r}.${su[0]}</span>`;
  return `<span class="cd hash" tabindex="0" data-v="${su[1]}-${r}"></span>`;
}

// ---------- helpers on state ----------
const myUid = () => (S.me && !S.me.anonymous ? S.me.uid : null);
const isAdmin = () => S.profile && S.profile.role === 'admin';
const state = () => (S.tableDoc && S.tableDoc.state) || G.createTable();
const mySeat = () => state().seats.find((s) => s.uid === myUid());
const inHand = () => STREETS.includes(state().phase);
const nameOf = (uid) => (S.users.find((u) => u.id === uid) || {}).name || '?';
const balanceOf = (u) => { const s = state().seats.find((x) => x.uid === u.id); return s ? s.stack : u.balance; };
const userPath = (uid) => `users/${uid}`;

// ---------- toasts ----------
function toast(html, buttons = null, ms = 4000) {
  const t = document.createElement('div');
  t.className = 'toast'; t.setAttribute('role', 'status');
  t.innerHTML = `<div>${html}</div><div class="line"></div>`;
  const line = t.querySelector('.line');
  for (const [label, fn, primary] of buttons || [['Đóng', null]]) {
    const b = document.createElement('button'); b.className = 'btn' + (primary ? ' primary' : ''); b.textContent = label;
    b.onclick = async () => { t.remove(); if (fn) { try { await fn(); } catch (e) { fail(e); } } };
    line.appendChild(b);
  }
  $('toasts').appendChild(t);
  if (!buttons) setTimeout(() => t.remove(), ms);
}
const fail = (e) => toast(esc(e && e.message ? e.message : e));

// ---------- table transactions ----------
async function tableTx(mutate) {
  return db.tx(async (t) => {
    const doc = await t.get('table/main');
    const st = doc ? doc.state : G.createTable();
    const extra = mutate.reads ? await mutate.reads(t, st) : null;
    const before = { phase: st.phase, toAct: st.toAct, handNo: st.handNo, logLen: (st.log || []).length };
    mutate(st, t, extra);
    autoStart(st);
    afterTable(st, before, t);
    let deadline = doc ? doc.deadline || 0 : 0;
    const moved = st.handNo !== before.handNo || st.toAct !== before.toAct || st.log.length !== before.logLen;
    if (STREETS.includes(st.phase) && st.toAct >= 0) { if (moved) deadline = now() + TURN_MS; } else deadline = 0;
    t.set('table/main', { state: st, deadline, at: now() });
  });
}
function autoStart(st) {
  if (STREETS.includes(st.phase)) return;
  const playable = st.seats.filter((s) => s.stack > 0);
  if (playable.length >= 2 && playable.every((s) => s.ready)) G.startHand(st, randInt);
}
function afterTable(st, before, t) {
  const from = st.handNo === before.handNo ? before.logLen : 0;
  const nm = (uid) => (st.seats.find((s) => s.uid === uid) || {}).name || '?';
  const base = now();
  st.log.slice(from).forEach((e, k) => {
    let text = null;
    if (e.type === 'start') text = `Ván #${e.handNo} bắt đầu. Dealer: ${nm(e.dealer)}, Big blind: ${nm(e.bb)}.`;
    if (e.type === 'act') {
      const what = e.action === 'call' || e.action === 'raise' || e.action === 'allin' ? `${ACT_VI[e.action]} (cược ${e.amount})` : ACT_VI[e.action];
      text = `${nm(e.uid)}: ${what}${e.auto ? ' · tự động vì hết giờ' : ''}.`;
    }
    if (text) t.add('chat', { at: base + k, name: '', text, sys: true });
  });
  if (st.phase === 'ended' && before.phase !== 'ended' && st.result) recordHand(st, t);
}
function recordHand(st, t) {
  const r = st.result;
  for (const s of st.seats) if (s.inHand) t.update(userPath(s.uid), { balance: s.stack });
  const names = Object.fromEntries(st.seats.map((s) => [s.uid, s.name]));
  const winners = [...new Set(r.awards.map((a) => names[a.uid]))];
  const hand = r.awards.find((a) => a.hand) ? r.awards.find((a) => a.hand).hand : 'Đối thủ bỏ bài';
  const pot = r.awards.reduce((a, x) => a + x.amount, 0);
  t.set(`hands/h${st.handNo}_${now()}`, { at: now(), month: monthOf(now()), handNo: st.handNo, pot, winners, hand: hand + (r.bonuses.length ? ' (+10 mỗi người)' : ''), deltas: r.deltas, names });
  const text = r.awards.map((a) => `${names[a.uid]} thắng ${a.amount}${a.hand ? ' bằng ' + a.hand : ''}`).join(', ');
  t.add('chat', { at: now() + 50, name: '', text: `Hết ván #${st.handNo}: ${text}.`, sys: true });
  for (const b of r.bonuses) t.add('chat', { at: now() + 60, name: '', text: `Thùng phá sảnh: ${names[b.from]} đền ${b.amount} chip cho ${names[b.to]}.`, sys: true });
}

// ---------- player actions ----------
async function sit() {
  const p = S.profile;
  if (!p) return;
  if (p.balance <= 0) throw new Error('Bạn hết chip. Hãy nạp từ ngân hàng hoặc xin chip trước.');
  await tableTx((st) => G.sit(st, myUid(), p.name, p.balance));
}
async function leave() {
  await tableTx((st, t) => { const s = G.leave(st, myUid()); t.update(userPath(s.uid), { balance: s.stack }); });
}
const ready = () => tableTx((st) => G.setReady(st, myUid()));
async function endTurn() {
  const pick = S.pick;
  if (!pick) throw new Error('Chọn một hành động trước khi bấm ' + L().end + '.');
  const amount = Number($('amt').value);
  S.pick = null;
  await tableTx((st) => G.act(st, myUid(), { type: pick, amount }));
}
async function showCards() {
  await tableTx((st, t) => {
    G.showAfterFold(st, myUid());
    for (const s of st.seats) if (s.inHand) t.update(userPath(s.uid), { balance: s.stack });
    t.add('chat', { at: now(), name: '', text: `${S.profile.name} lật bài cho mọi người xem.`, sys: true });
  });
}
let timeoutTry = 0;
async function checkTimeout() {
  const d = S.tableDoc;
  if (!d || !d.deadline || !myUid() || now() < d.deadline + 1500 || now() - timeoutTry < 3000) return;
  timeoutTry = now();
  const seen = d.deadline;
  try {
    await db.tx(async (t) => {
      const doc = await t.get('table/main');
      if (!doc || doc.deadline !== seen) return;
      const st = doc.state;
      const before = { phase: st.phase, toAct: st.toAct, handNo: st.handNo, logLen: st.log.length };
      G.act(st, st.seats[st.toAct].uid, { type: 'timeout' });
      autoStart(st);
      afterTable(st, before, t);
      t.set('table/main', { state: st, deadline: STREETS.includes(st.phase) && st.toAct >= 0 ? now() + TURN_MS : 0, at: now() });
    });
  } catch (e) { console.warn(e); }
}

// ---------- chip requests ----------
const TX_VI = { create: 'Tạo tài khoản', topup: 'Nạp từ ngân hàng', push: 'Đẩy về ngân hàng', gift: 'Xin chip', inject: 'Bơm chip vào ngân hàng' };
function requireBetweenHands() {
  const s = mySeat();
  if (s && s.inHand && inHand()) throw new Error('Chỉ giao dịch chip được giữa các ván.');
}
async function request(type, amount, to) {
  requireBetweenHands();
  amount = Math.floor(Number(amount));
  const bal = S.profile.balance;
  if (type === 'topup' && (amount < 40 || amount % 20)) throw new Error('Nạp tối thiểu 40 và là bội số của 20.');
  if (type === 'push' && (amount < 20 || amount % 20)) throw new Error('Đẩy về là bội số của 20.');
  if (type === 'push' && balanceOf({ id: myUid(), balance: bal }) - amount < 20) throw new Error('Sau khi đẩy phải còn ít nhất 20 chip.');
  if (type === 'gift' && (amount < 20 || amount % 10)) throw new Error('Xin tối thiểu 20 và là bội số của 10.');
  if (type === 'gift' && !to) throw new Error('Chọn người để xin.');
  const rec = { at: now(), type, uid: myUid(), name: S.profile.name, amount, status: 'pending' };
  if (type === 'gift') Object.assign(rec, { to, toName: nameOf(to), approverUid: to, approverName: nameOf(to) });
  else Object.assign(rec, { approverRole: 'admin', approverName: 'Admin' });
  await db.add('tx', rec);
  toast(`Đã gửi yêu cầu ${TX_VI[type].toLowerCase()} ${amount} chip. Đang chờ duyệt.`);
}
const canApprove = (x) => x.status === 'pending' && ((x.approverRole === 'admin' && isAdmin()) || x.approverUid === myUid());

async function decide(id, yes) {
  await db.tx(async (t) => {
    const x = await t.get(`tx/${id}`);
    if (!x || x.status !== 'pending') throw new Error('Yêu cầu này đã được xử lý.');
    const doc = await t.get('table/main');
    const bank = await t.get('meta/bank');
    const req = await t.get(userPath(x.uid));
    const giver = x.type === 'gift' ? await t.get(userPath(x.to)) : null;
    const decided = { status: yes ? 'approved' : 'rejected', decidedAt: now(), approverName: S.profile.name };
    if (!yes) { t.update(`tx/${id}`, decided); return; }
    const st = doc ? doc.state : null;
    const seatOf = (uid) => (st ? st.seats.find((s) => s.uid === uid) : null);
    const cur = (uid, u) => { const s = seatOf(uid); return s ? s.stack : u.balance; };
    for (const uid of [x.uid, x.to].filter(Boolean)) {
      const s = seatOf(uid);
      if (s && s.inHand && STREETS.includes(st.phase)) throw new Error('Người này đang trong ván, chờ hết ván rồi duyệt.');
    }
    const move = (uid, u, delta) => {
      const s = seatOf(uid); const nb = cur(uid, u) + delta;
      if (s) s.stack = nb;
      t.update(userPath(uid), { balance: nb });
    };
    if (x.type === 'topup') {
      if (bank.chips < x.amount) throw new Error(`Ngân hàng chỉ còn ${bank.chips} chip.`);
      t.update('meta/bank', { chips: bank.chips - x.amount });
      move(x.uid, req, x.amount);
    } else if (x.type === 'push') {
      if (cur(x.uid, req) - x.amount < 20) throw new Error('Sau khi đẩy phải còn ít nhất 20 chip.');
      t.update('meta/bank', { chips: bank.chips + x.amount });
      move(x.uid, req, -x.amount);
    } else if (x.type === 'gift') {
      if (cur(x.to, giver) < x.amount) throw new Error('Bạn không đủ chip để cho.');
      move(x.to, giver, -x.amount);
      move(x.uid, req, x.amount);
    }
    if (st) t.set('table/main', { ...doc, state: st });
    t.update(`tx/${id}`, decided);
  });
}

// ---------- admin ----------
async function createAccount(username, pw) {
  const bank = await db.get('meta/bank');
  if (!bank || bank.chips < 40) throw new Error('Ngân hàng không đủ 40 chip để mở tài khoản.');
  const uid = await auth.createAccount(username, pw);
  await db.tx(async (t) => {
    const b = await t.get('meta/bank');
    if (b.chips < 40) throw new Error('Ngân hàng không đủ 40 chip.');
    t.update('meta/bank', { chips: b.chips - 40 });
    t.set(userPath(uid), { name: username, username: username.toLowerCase(), role: 'player', balance: 40, at: now() });
    t.add('tx', { at: now(), type: 'create', uid: myUid(), name: S.profile.name + ' (admin)', amount: 40, status: 'done', note: username, approverName: '—' });
  });
  toast(`Đã tạo tài khoản ${esc(username)} với 40 chip.`);
}
async function inject(n) {
  n = Math.floor(Number(n));
  if (!(n > 0)) throw new Error('Nhập số chip lớn hơn 0.');
  await db.tx(async (t) => {
    const b = await t.get('meta/bank');
    t.update('meta/bank', { chips: b.chips + n, total: b.total + n });
    t.add('tx', { at: now(), type: 'inject', uid: myUid(), name: S.profile.name + ' (admin)', amount: n, status: 'done', approverName: '—' });
  });
}
async function firstRunSetup(username, pw) {
  const uid = await auth.signUpSelf(username, pw);
  try { await setupTx(uid, username); } catch (e) { await auth.signOut(); throw e; }
}
async function setupTx(uid, username) {
  await db.tx(async (t) => {
    const b = await t.get('meta/bank');
    if (b) throw new Error('Game đã được thiết lập.');
    t.set('meta/bank', { chips: 960, total: 1000 });
    t.set(userPath(uid), { name: username, username: username.toLowerCase(), role: 'admin', balance: 40, at: now() });
    t.add('tx', { at: now(), type: 'create', uid, name: username + ' (admin)', amount: 40, status: 'done', note: username, approverName: '—' });
  });
}

// ---------- rendering: grid ----------
const COLS = 'ABCDEFGHIJ'.split('');
const RH = 24;
function grid(rows, cells, floats = '') {
  let h = '<div class="gridbox"><div class="grid" role="grid"><div class="corner"></div>' + COLS.map((c) => `<div class="ch">${c}</div>`).join('');
  const map = {}; cells.forEach((x) => { map[x.r + ':' + x.c] = x; });
  for (let r = 1; r <= rows; r++) {
    h += `<div class="rh">${r}</div>`;
    for (let c = 0; c < COLS.length;) {
      const x = map[r + ':' + c];
      if (x) { const s = x.span || 1; h += `<div class="${x.cls || ''}" style="grid-column:span ${s}" data-ref="${COLS[c]}${r}"${x.f ? ` data-f="${esc(x.f)}"` : ''}>${x.html}</div>`; c += s; }
      else { h += `<div data-ref="${COLS[c]}${r}"></div>`; c++; }
    }
  }
  return h + '</div>' + floats + '</div>';
}
function place(r1, r2, c1, c2, html) {
  return `<div class="float" style="top:${r1 * RH}px;height:${(r2 - r1 + 1) * RH}px;left:calc(36px + (100% - 36px) * ${c1 / 10});width:calc((100% - 36px) * ${(c2 - c1 + 1) / 10})">${html}</div>`;
}
const bar = (v, max) => `<span class="fill" style="width:calc(${Math.max(Math.min(v / (max || 1), 1), 0) * 100}% - 4px)"></span><span class="v">${v}</span>`;
const pill = (cls, t) => `<span class="pill ${cls}">${t}</span>`;

function tableSheet() {
  const st = state(); const v = G.viewFor(st, myUid());
  const cells = [{ r: 1, c: 0, span: 6, html: esc(L().title), cls: 'c-title' }];
  [['Ghế', 0, 1], ['Người chơi', 1, 1], ['Vai trò', 2, 1], [L().chip, 3, 2], [L().bet, 5, 1], ['Trạng thái', 6, 1], [L().hole, 7, 2]]
    .forEach(([t, c, s]) => cells.push({ r: 3, c, span: s, html: t, cls: 'c-h' }));
  const playing = STREETS.includes(v.phase);
  const maxChip = Math.max(1, ...v.seats.map((s) => s.stack));
  const maxBet = Math.max(1, ...st.seats.map((s) => s.total));
  const bbIdx = st.seats.length ? (st.dealer + 1) % st.seats.length : -1;
  for (let i = 0; i < 6; i++) {
    const r = 4 + i; const s = v.seats[i]; const raw = st.seats[i];
    if (!s) { cells.push({ r, c: 0, html: i + 1, cls: 'num' }, { r, c: 1, html: '<span class="empty">Trống</span>' }); continue; }
    const turn = playing && v.toAct === i; const folded = raw.inHand && raw.folded;
    const cl = turn ? ' turn' : folded ? ' folded' : '';
    const tags = [];
    const u = S.users.find((x) => x.id === s.uid);
    if (u && u.role === 'admin') tags.push('Admin');
    if (st.handNo && i === st.dealer) tags.push('D·SB');
    else if (st.handNo && i === bbIdx && st.seats.length > 1) tags.push('BB');
    let status;
    if (turn) status = pill('warn', 'Đến lượt');
    else if (playing && !raw.inHand) status = pill('', 'Chờ ván sau');
    else if (folded) status = pill('bad', 'Bỏ bài');
    else if (raw.allIn && playing) status = pill('warn', 'All-in');
    else if (playing) status = pill('ok', 'Đang chơi');
    else status = raw.ready ? pill('ok', 'Sẵn sàng') : pill('', 'Chưa sẵn sàng');
    const isMe = s.uid === myUid();
    cells.push(
      { r, c: 0, html: i + 1, cls: 'num' + cl },
      { r, c: 1, html: esc(s.name) + (isMe ? ' (bạn)' : ''), cls: cl },
      { r, c: 2, html: tags.map((t) => pill('', t)).join(' '), cls: cl },
      { r, c: 3, span: 2, html: bar(s.stack, maxChip), cls: 'db' + cl, f: `=DATABAR(${s.stack})` },
      { r, c: 5, html: bar(raw.total, maxBet), cls: 'db bet' + cl, f: `=DATABAR(${raw.total})` },
      { r, c: 6, html: status, cls: cl },
      { r, c: 7, span: 2, html: raw.inHand ? s.cards.map((c) => card(c, !c)).join('') : '', cls: 'cards' + cl },
    );
  }
  const boardCards = [0, 1, 2, 3, 4].map((k) => card(v.board[k], !v.board[k])).join('');
  cells.push({ r: 11, c: 0, span: 2, html: L().board, cls: 'c-h' }, { r: 11, c: 2, span: 5, cls: 'cards big', html: st.handNo ? boardCards : '' });
  cells.push({ r: 12, c: 0, span: 2, html: L().pot, cls: 'c-h' }, { r: 12, c: 2, html: v.pot, cls: 'num', f: '=SUM(F4:F9)' }, { r: 12, c: 3, html: 'chip', cls: 'muted' });
  cells.push({ r: 13, c: 0, span: 2, html: 'Vòng', cls: 'c-h' }, { r: 13, c: 2, span: 6, html: esc(roundText(st)) });
  const me = v.seats.find((s) => s.uid === myUid());
  if (me && me.inHand) cells.push({ r: 15, c: 0, span: 2, html: L().mine, cls: 'c-h' }, { r: 15, c: 2, span: 3, cls: 'cards big', html: me.cards.map((c) => card(c)).join('') });
  else if (!myUid()) cells.push({ r: 15, c: 0, span: 7, html: 'Bạn đang xem bàn. Người xem không thấy bài tẩy của ai.', cls: 'muted' });
  cells.push({ r: 17, c: 0, span: 4, html: L().sec, cls: 'c-sec' });
  const floats = place(18, 30, 0, 5, chart()) + place(18, 30, 6, 9, txPanel());
  const r0 = 32;
  cells.push({ r: r0, c: 0, span: 6, html: 'LỊCH SỬ GIAO DỊCH · công khai cho mọi người', cls: 'c-sec' });
  [['Thời gian', 0, 2], ['Người', 2, 1], ['Loại', 3, 2], ['Số chip', 5, 1], ['Trạng thái', 6, 1], ['Người duyệt', 7, 2]].forEach(([t, c, s]) => cells.push({ r: r0 + 1, c, span: s, html: t, cls: 'c-h' }));
  const txs = S.txs.slice(0, 60);
  txs.forEach((x, i) => {
    const r = r0 + 2 + i;
    const st2 = { pending: ['warn', 'Đang chờ'], approved: ['ok', 'Đã duyệt'], rejected: ['bad', 'Từ chối'], done: ['ok', 'Xong'] }[x.status];
    let what = TX_VI[x.type];
    if (x.type === 'gift') what = `Xin chip từ ${x.toName}`;
    if (x.type === 'create') what = `Tạo tài khoản ${x.note || ''}`;
    if (x.type === 'topup' && x.approverRole === 'admin' && x.uid === (S.users.find((u) => u.role === 'admin') || {}).id) what = 'Nạp cho chính mình';
    cells.push({ r, c: 0, span: 2, html: `${ddmm(x.at)} ${hhmm(x.at)}`, cls: 'num' }, { r, c: 2, html: esc(x.name) }, { r, c: 3, span: 2, html: esc(what) },
      { r, c: 5, html: x.amount, cls: 'num' }, { r, c: 6, html: pill(st2[0], st2[1]) },
      { r, c: 7, span: 2, html: canApprove(x) ? `<button class="btn primary cell-btn" data-yes="${x.id}">Duyệt</button> <button class="btn cell-btn" data-no="${x.id}">Từ chối</button>` : esc(x.status === 'pending' ? x.approverName : x.approverName || '—') });
  });
  return grid(r0 + 2 + txs.length + 3, cells, floats);
}
function roundText(st) {
  const name = (i) => (st.seats[i] || {}).name;
  if (STREETS.includes(st.phase)) return `${{ preflop: 'Pre-flop', flop: 'Flop', turn: 'Turn', river: 'River' }[st.phase]} · đến lượt ${name(st.toAct)}`;
  if (st.phase === 'ended' && st.result) {
    const nm = (uid) => (st.seats.find((s) => s.uid === uid) || {}).name || '?';
    return `Hết ván #${st.handNo} · ` + st.result.awards.map((a) => `${nm(a.uid)} thắng ${a.amount}${a.hand ? ' (' + a.hand + ')' : ''}`).join(', ') + ' · bấm Sẵn sàng để vào ván tiếp';
  }
  if (!st.seats.length) return 'Chưa có ai vào bàn';
  return 'Chờ mọi người bấm Sẵn sàng (cần ít nhất 2 người)';
}
function chart() {
  const list = S.users.filter((u) => u.role !== 'spectator');
  const W = 520; const H = 300; const Lp = 40; const B = 34; const T = 30;
  const vals = list.map((u) => balanceOf(u));
  const max = Math.max(20, ...vals); const step = Math.ceil(max / 4 / 10) * 10 || 10; const top = step * 4;
  const bw = (W - Lp - 16) / Math.max(list.length, 1);
  let s = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${esc(L().chart)}"><text x="${Lp}" y="18" style="font-weight:700">${esc(L().chart)}</text>`;
  for (let k = 0; k <= 4; k++) { const v = step * k; const y = H - B - (v / top) * (H - B - T); s += `<line class="ax" x1="${Lp}" x2="${W - 8}" y1="${y}" y2="${y}"/><text class="lbl" x="${Lp - 6}" y="${y + 4}" text-anchor="end">${v}</text>`; }
  list.forEach((u, i) => {
    const val = vals[i]; const h = (Math.max(val, 0) / top) * (H - B - T); const x = Lp + i * bw + bw * 0.2; const y = H - B - h;
    s += `<rect class="bar${u.id === myUid() ? ' me' : ''}" x="${x}" y="${y}" width="${bw * 0.6}" height="${h}"/><text x="${x + bw * 0.3}" y="${y - 5}" text-anchor="middle">${val}</text><text class="lbl" x="${x + bw * 0.3}" y="${H - B + 16}" text-anchor="middle">${esc(u.name)}</text>`;
  });
  return s + '</svg>';
}
function txPanel() {
  const bank = S.bank || { chips: 0, total: 0 };
  const bankLine = `<div class="bank"><span>Ngân hàng</span><b>${bank.chips}</b><span class="hint">/ ${bank.total} chip tổng</span></div>`;
  if (!myUid()) return `<div class="panel"><h4>Giao dịch chip</h4><div class="hint">Người xem không giao dịch chip.</div>${bankLine}</div>`;
  const s = mySeat(); const locked = s && s.inHand && inHand(); const dis = locked ? 'disabled' : '';
  const others = S.users.filter((u) => u.id !== myUid()).map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join('');
  return `<div class="panel"><h4>Giao dịch chip · bạn có ${balanceOf({ id: myUid(), balance: S.profile ? S.profile.balance : 0 })} chip</h4>
    <div class="hint">${locked ? 'Đang trong ván: khóa đến khi hết ván.' : 'Chỉ làm được giữa các ván.'}</div>
    <div class="line"><label for="nap">Nạp từ ngân hàng</label><input id="nap" type="number" min="40" step="20" value="40" ${dis}><button class="btn primary" data-req="topup" ${dis}>Gửi</button></div>
    <div class="hint">Tối thiểu 40, bội số của 20 · admin duyệt</div>
    <div class="line"><label for="xin">Xin chip</label><select id="xinWho" aria-label="Xin từ ai" ${dis}>${others}</select><input id="xin" type="number" min="20" step="10" value="20" ${dis}><button class="btn primary" data-req="gift" ${dis}>Gửi</button></div>
    <div class="hint">Tối thiểu 20, bội số của 10 · người được xin duyệt</div>
    <div class="line"><label for="day">Đẩy về ngân hàng</label><input id="day" type="number" min="20" step="20" value="20" ${dis}><button class="btn primary" data-req="push" ${dis}>Gửi</button></div>
    <div class="hint">Bội số của 20, phải còn lại ít nhất 20 · admin duyệt</div>${bankLine}</div>`;
}
function adminSheet() {
  const pend = S.txs.filter((x) => x.status === 'pending' && x.approverRole === 'admin');
  const cells = [{ r: 1, c: 0, span: 6, html: 'ADMIN · chỉ tài khoản admin thấy sheet này', cls: 'c-title' },
    { r: 3, c: 0, span: 4, html: 'Yêu cầu chờ admin duyệt', cls: 'c-h' }, { r: 3, c: 4, html: 'Số chip', cls: 'c-h' }, { r: 3, c: 5, span: 2, html: '', cls: 'c-h' }];
  if (!pend.length) cells.push({ r: 4, c: 0, span: 4, html: 'Không có yêu cầu nào.', cls: 'muted' });
  pend.forEach((x, i) => cells.push({ r: 4 + i, c: 0, span: 4, html: `${esc(x.name)} · ${TX_VI[x.type]}` }, { r: 4 + i, c: 4, html: x.amount, cls: 'num' },
    { r: 4 + i, c: 5, span: 2, html: `<button class="btn primary cell-btn" data-yes="${x.id}">Duyệt</button> <button class="btn cell-btn" data-no="${x.id}">Từ chối</button>` }));
  const r0 = 6 + Math.max(pend.length, 1);
  const inp = (id, l, v, t = 'text') => `<input id="${id}" aria-label="${l}" type="${t}" value="${v}" style="width:100%;border:1px solid var(--grid);background:var(--paper)">`;
  cells.push({ r: r0, c: 0, span: 3, html: 'Tạo tài khoản', cls: 'c-h' },
    { r: r0 + 1, c: 0, html: 'Tên' }, { r: r0 + 1, c: 1, span: 2, html: inp('newU', 'Tên đăng nhập', '') },
    { r: r0 + 2, c: 0, html: 'Mật khẩu' }, { r: r0 + 2, c: 1, span: 2, html: inp('newP', 'Mật khẩu', '', 'password') },
    { r: r0 + 3, c: 0, span: 3, html: '<button class="btn primary cell-btn" id="mkUser">Tạo · mở khóa 40 chip</button>' },
    { r: r0 + 5, c: 0, span: 3, html: 'Bơm chip vào ngân hàng', cls: 'c-h' },
    { r: r0 + 6, c: 0, html: 'Số chip' }, { r: r0 + 6, c: 1, html: inp('injN', 'Số chip bơm', '100', 'number') }, { r: r0 + 6, c: 2, html: '<button class="btn primary cell-btn" id="doInject">Bơm</button>' });
  const r1 = r0 + 8;
  cells.push({ r: r1, c: 0, span: 2, html: 'Tài khoản', cls: 'c-h' }, { r: r1, c: 2, html: 'Vai trò', cls: 'c-h' }, { r: r1, c: 3, html: 'Chip', cls: 'c-h' });
  S.users.forEach((u, i) => cells.push({ r: r1 + 1 + i, c: 0, span: 2, html: esc(u.name) }, { r: r1 + 1 + i, c: 2, html: u.role === 'admin' ? 'Admin' : 'Người chơi' }, { r: r1 + 1 + i, c: 3, html: balanceOf(u), cls: 'num' }));
  const r2 = r1 + S.users.length + 2;
  cells.push({ r: r2, c: 0, span: 9, html: 'Mọi hành động trên sheet này đều ghi vào Lịch sử giao dịch công khai. Admin chơi bài như mọi người khác.', cls: 'muted' });
  return grid(r2 + 2, cells);
}

// ---------- side panes ----------
function drawChat() {
  const m = $('msgs');
  const stick = m.scrollTop + m.clientHeight >= m.scrollHeight - 20;
  m.innerHTML = S.chat.slice().reverse().map((x) => x.sys
    ? `<div class="msg sys">${esc(x.text)}</div>`
    : `<div class="msg${x.watch ? ' watch' : ''}"><span class="n">${esc(x.name)}</span><span class="t">${hhmm(x.at)}</span> ${esc(x.text)}</div>`).join('');
  if (stick) m.scrollTop = m.scrollHeight;
  $('chatCount').textContent = `${state().seats.length} chơi`;
}
function drawHands() {
  const months = [...new Set([monthOf(now()), ...S.hands.map((h) => h.month)])].sort().reverse();
  const sel = $('month');
  const opts = months.map((m) => `<option value="${m}">Tháng ${m.slice(5)}/${m.slice(0, 4)}</option>`).join('');
  if (sel.innerHTML !== opts) { sel.innerHTML = opts; sel.value = S.month; }
  const list = S.hands.filter((h) => h.month === S.month);
  const who = myUid();
  const total = list.reduce((a, h) => a + ((h.deltas || {})[who] || 0), 0);
  const won = list.filter((h) => who && (h.deltas || {})[who] > 0).length;
  $('sum').innerHTML = who ? `<span>Bạn tháng này: <b class="${total >= 0 ? 'plus' : 'minus'}">${total >= 0 ? '+' : ''}${total}</b> chip</span><span>Thắng <b>${won}</b>/${list.length} ván</span>` : `<span>${list.length} ván trong tháng</span>`;
  let h = `<table><thead><tr><th>Ván</th><th>Giờ</th><th>Người thắng</th><th>Pot</th>${who ? '<th style="text-align:right">Bạn</th>' : ''}</tr></thead><tbody>`; let day = '';
  for (const x of list) {
    const d = ddmm(x.at); if (d !== day) { day = d; h += `<tr class="day"><td colspan="5">${d}/${new Date(x.at).getFullYear()}</td></tr>`; }
    const dv = who ? (x.deltas || {})[who] : undefined;
    h += `<tr><td>#${x.handNo}</td><td>${hhmm(x.at)}</td><td style="white-space:normal">${esc(x.winners.join(', '))}<br><span class="muted" style="font-size:11px">${esc(x.hand)}</span></td><td class="r">${x.pot}</td>${who ? `<td class="r ${dv > 0 ? 'plus' : dv < 0 ? 'minus' : ''}">${dv === undefined ? '' : (dv > 0 ? '+' : '') + dv}</td>` : ''}</tr>`;
  }
  $('hands').innerHTML = h + '</tbody></table>';
}

// ---------- ribbon ----------
function drawRibbon() {
  const st = state(); const s = mySeat(); const playing = STREETS.includes(st.phase);
  const myTurn = playing && s && st.toAct >= 0 && st.seats[st.toAct].uid === myUid();
  const lg = myTurn ? G.legal(st) : null;
  $('gAct').hidden = !(s && s.inHand && playing);
  for (const b of document.querySelectorAll('.act')) {
    const a = b.dataset.a; let ok = !!lg;
    if (lg) ok = a === 'check' ? lg.check : a === 'call' ? lg.call > 0 : a === 'raise' ? lg.canRaise : true;
    b.disabled = !ok;
    b.textContent = L().acts[a] + (a === 'call' && lg && lg.call ? ' ' + lg.call : '');
    b.setAttribute('aria-pressed', S.pick === a);
    if (!ok && S.pick === a) S.pick = null;
  }
  $('amt').disabled = !(lg && lg.canRaise);
  if (lg) $('amt').max = Math.max(1, lg.raiseMax - (lg.call || 0));
  $('endTurn').disabled = !myTurn;
  $('endTurn').textContent = L().end;
  $('actCap').textContent = myTurn ? `Chọn hành động rồi bấm ${L().end}${lg.check ? '' : ' · Xem bị khóa vì đã có người tố'}` : 'Chưa đến lượt bạn';
  $('gTimer').hidden = !playing;
  $('gEnd').hidden = !(s && !playing);
  $('ready').disabled = !s || s.ready;
  $('ready').textContent = s && s.ready ? 'Đã sẵn sàng' : 'Sẵn sàng';
  const iWonByFold = st.phase === 'ended' && st.result && s && !s.shown && st.result.awards.some((a) => a.uid === myUid()) && !st.result.awards.some((a) => a.hand);
  $('showCards').hidden = !iWonByFold;
  $('gSeat').hidden = !myUid();
  $('sitBtn').hidden = !!s || state().seats.length >= 6;
  $('leaveBtn').hidden = !s;
  $('leaveBtn').disabled = !!(s && playing);
}
function tickTimer() {
  const d = S.tableDoc;
  if (!d || !d.deadline) return;
  const left = Math.max(0, Math.ceil((d.deadline - now()) / 1000));
  $('tsec').textContent = left + 's';
  $('tbar').style.width = Math.min(100, (left / 36) * 100) + '%';
  $('timer').classList.toggle('low', left <= 5);
  if ($('mTbar')) { $('mTbar').style.width = Math.min(100, (left / 36) * 100) + '%'; $('mTsec').textContent = left + 's'; $('mTbar').parentElement.classList.toggle('low', left <= 5); }
  checkTimeout();
}

// ---------- main render ----------
let raf = 0;
function render() { cancelAnimationFrame(raf); raf = requestAnimationFrame(doRender); }
function doRender() {
  if (!S.me) return;
  if (isMobile()) { mRender(); notify(); return; }
  const sw = $('sheet'); const top = sw.scrollTop; const left = sw.scrollLeft;
  const focused = document.activeElement && sw.contains(document.activeElement) ? document.activeElement.id : null;
  const keep = {}; for (const id of ['nap', 'xin', 'day', 'xinWho', 'newU', 'newP', 'injN']) { const e = $(id); if (e) keep[id] = e.value; }
  if (S.tab === 'admin' && !isAdmin()) S.tab = 'table';
  sw.innerHTML = S.tab === 'table' ? tableSheet() : adminSheet();
  for (const id in keep) { const e = $(id); if (e) e.value = keep[id]; }
  if (focused && $(focused)) $(focused).focus();
  sw.scrollTop = top; sw.scrollLeft = left;
  document.querySelectorAll('#tabs button').forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === S.tab));
  document.querySelector('#tabs [data-tab="table"]').textContent = L().tab;
  $('tabAdmin').hidden = !isAdmin();
  $('fileName').textContent = L().file;
  document.title = S.office ? 'Bao_cao_Q4' : 'Pocel';
  const name = S.profile ? S.profile.name : S.watchName || 'Khách';
  $('whoName').textContent = myUid() ? name : `${name} (xem)`;
  $('whoAv').textContent = (name[0] || '?').toUpperCase();
  $('sRole').innerHTML = 'Vai trò: <b>' + (isAdmin() ? 'Admin' : myUid() ? 'Người chơi' : 'Người xem') + '</b>';
  $('sBank').textContent = S.bank ? S.bank.chips : 0;
  $('sHand').textContent = '#' + state().handNo;
  $('fval').textContent = roundText(state());
  drawRibbon(); drawChat(); drawHands(); notify();
}
function notify() {
  for (const x of S.txs) {
    if (!canApprove(x) || S.toasted.has(x.id)) continue;
    S.toasted.add(x.id);
    const what = x.type === 'gift' ? `xin bạn <b>${x.amount} chip</b>` : x.type === 'topup' ? `muốn nạp <b>${x.amount} chip</b> từ ngân hàng` : `muốn đẩy <b>${x.amount} chip</b> về ngân hàng`;
    toast(`<b>${esc(x.name)}</b> ${what}. Duyệt yêu cầu này?`, [['Từ chối', () => decide(x.id, false)], ['Duyệt', () => decide(x.id, true), true]]);
  }
}

// ---------- boss key ----------
function bossSheet() {
  const reg = ['Miền Bắc', 'Miền Trung', 'Miền Nam', 'Tây Nguyên', 'ĐB sông Cửu Long', 'Đông Nam Bộ', 'Online', 'Đại lý'];
  const cells = [{ r: 1, c: 0, span: 6, html: 'BÁO CÁO DOANH THU QUÝ 4 (triệu đồng)', cls: 'c-title' }];
  ['Khu vực', '', 'Tháng 10', 'Tháng 11', 'Tháng 12', 'Tổng Q4', '% kế hoạch'].forEach((t, i) => { if (i !== 1) cells.push({ r: 3, c: i, span: i === 0 ? 2 : 1, html: t, cls: 'c-h' }); });
  reg.forEach((g, i) => {
    const a = [412 + i * 37, 398 + i * 41, 455 + i * 29].map((x) => (x % 900) + 120); const sum = a[0] + a[1] + a[2];
    cells.push({ r: 4 + i, c: 0, span: 2, html: g });
    a.forEach((v, k) => cells.push({ r: 4 + i, c: 2 + k, html: v.toLocaleString('vi-VN'), cls: 'num' }));
    cells.push({ r: 4 + i, c: 5, html: sum.toLocaleString('vi-VN'), cls: 'num' }, { r: 4 + i, c: 6, html: (84 + i * 2.3).toFixed(1) + '%', cls: 'num' });
  });
  return grid(30, cells);
}
document.addEventListener('keydown', (e) => {
  if (isMobile()) return;
  let b = $('boss');
  if (e.key === ' ' && b) { e.preventDefault(); b.remove(); return; }
  if (e.key !== 'Escape' || b) return;
  $('menu').hidden = true;
  b = document.createElement('div'); b.id = 'boss'; b.className = 'boss';
  b.innerHTML = '<div class="titlebar pad"><span class="file">Bao_cao_doanh_thu_Q4.xlsx</span><span style="opacity:.8">· Đã lưu</span></div><div class="fbar"><span class="ref">C5</span><span class="fx">fx</span><span class="val">=SUM(C4:E4)</span></div><div class="sheetwrap">' + bossSheet() + '</div><div class="tabs"><button aria-selected="true">Doanh thu</button><button>Chi phí</button><button>Nhân sự</button></div>';
  document.body.appendChild(b);
  document.title = 'Bao_cao_doanh_thu_Q4';
});

// ---------- events ----------
const run = (fn) => async (...a) => { try { await fn(...a); } catch (e) { fail(e); } };
$('tabs').onclick = (e) => { const b = e.target.closest('button'); if (b) { S.tab = b.dataset.tab; render(); } };
$('whoBtn').onclick = () => { const m = $('menu'); m.hidden = !m.hidden; $('whoBtn').setAttribute('aria-expanded', !m.hidden); };
document.addEventListener('click', (e) => { if (!e.target.closest('#menu,#whoBtn')) $('menu').hidden = true; });
$('disguise').value = S.mode; $('office').checked = S.office;
$('disguise').onchange = (e) => { S.mode = e.target.value; setPref('mode', S.mode); render(); };
$('office').onchange = (e) => { S.office = e.target.checked; setPref('office', S.office ? '1' : '0'); render(); };
$('logout').onclick = run(async () => { $('menu').hidden = true; await auth.signOut(); });
$('month').onchange = (e) => { S.month = e.target.value; drawHands(); };
$('ribbon').addEventListener('click', run(async (e) => {
  const j = e.target.closest('[data-jump]');
  if (j) { S.tab = 'table'; doRender(); $('sheet').scrollTo({ top: 16 * RH, behavior: 'smooth' }); return; }
  const a = e.target.closest('.act');
  if (a && !a.disabled) { S.pick = a.dataset.a; drawRibbon(); }
}));
$('amt').addEventListener('focus', () => { if (!$('amt').disabled) { S.pick = 'raise'; drawRibbon(); } });
$('endTurn').onclick = run(endTurn);
$('ready').onclick = run(ready);
$('showCards').onclick = run(showCards);
$('sitBtn').onclick = run(sit);
$('leaveBtn').onclick = run(leave);
$('sheet').addEventListener('click', run(async (e) => {
  const c = e.target.closest('[data-ref]');
  if (c) { $('ref').textContent = c.dataset.ref; if (c.dataset.f) $('fval').textContent = c.dataset.f; }
  const q = e.target.closest('[data-req]');
  if (q) {
    const type = q.dataset.req;
    const amt = type === 'topup' ? $('nap').value : type === 'gift' ? $('xin').value : $('day').value;
    await request(type, amt, type === 'gift' ? $('xinWho').value : null);
  }
  const y = e.target.closest('[data-yes]'); if (y) await decide(y.dataset.yes, true);
  const n = e.target.closest('[data-no]'); if (n) await decide(n.dataset.no, false);
  if (e.target.closest('#mkUser')) {
    const u = $('newU').value.trim(); const p = $('newP').value;
    if (!/^[a-zA-Z0-9_.-]{2,20}$/.test(u)) throw new Error('Tên đăng nhập 2–20 ký tự, chỉ chữ, số, dấu chấm, gạch.');
    if (p.length < 6) throw new Error('Mật khẩu tối thiểu 6 ký tự.');
    await createAccount(u, p); $('newU').value = ''; $('newP').value = '';
  }
  if (e.target.closest('#doInject')) await inject($('injN').value);
}));
$('chatForm').onsubmit = run(async (e) => {
  e.preventDefault();
  const v = $('chatIn').value.trim(); if (!v) return;
  $('chatIn').value = '';
  await db.add('chat', { at: now(), name: S.profile ? S.profile.name : S.watchName || 'Khách', text: v.slice(0, 300), watch: !myUid() });
});

// ---------- phone layout (no disguise) ----------
const PHONE = matchMedia('(max-width: 760px)');
function isMobile() { return PHONE.matches; }
function applyLayout() {
  document.body.classList.toggle('is-mobile', isMobile());
  $('mob').hidden = !isMobile();
  if (!isMobile()) { const m = $('mMenu'); if (m) m.hidden = true; }
  render();
}
PHONE.addEventListener('change', applyLayout);
Object.assign(S, { mTab: 'table', mRaise: 1, mChatSeen: null });

const M_POS = [[50, 85], [12, 68], [12, 30], [50, 9], [88, 30], [88, 68]];
const M_BET = [[0, -74], [52, 0], [52, 0], [0, 58], [-52, 0], [-52, 0]];
const M_LAYOUT = { 1: [0], 2: [0, 3], 3: [0, 2, 4], 4: [0, 1, 3, 5], 5: [0, 1, 2, 4, 5], 6: [0, 1, 2, 3, 4, 5] };
function mCard(c, cls = '') {
  if (!c) return `<div class="mc back ${cls}"></div>`;
  const r = c[0] === 'T' ? '10' : c[0];
  return `<div class="mc ${cls}${'hd'.includes(c[1]) ? ' red' : ''}"><span class="r">${r}</span><span class="s">${SUIT[c[1]]}</span></div>`;
}
const mSlot = (cls = '') => `<div class="mc slot ${cls}"></div>`;
const mPending = () => S.txs.filter(canApprove);
const STREET_VI = { preflop: 'Pre-flop', flop: 'Flop', turn: 'Turn', river: 'River' };

function mTableView() {
  const st = state(); const v = G.viewFor(st, myUid()); const n = st.seats.length;
  const playing = STREETS.includes(st.phase);
  const meIdx = Math.max(0, st.seats.findIndex((s) => s.uid === myUid()));
  const bbIdx = n ? (st.dealer + 1) % n : -1;
  const winners = st.phase === 'ended' && st.result ? new Set(st.result.awards.map((a) => a.uid)) : new Set();
  let h = '<div class="mtablewrap"><div class="mfelt">';
  v.seats.forEach((s, i) => {
    const raw = st.seats[i]; const rel = (i - meIdx + n) % n; const p = M_LAYOUT[n][rel];
    const [x, y] = M_POS[p]; const [bx, by] = M_BET[p];
    const isMe = s.uid === myUid(); const turn = playing && st.toAct === i; const folded = raw.inHand && raw.folded;
    const cls = (turn ? ' turn' : '') + (folded ? ' fold' : '') + (winners.has(s.uid) ? ' won' : '');
    let tag = '';
    if (st.handNo && n > 1 && i === st.dealer) tag = '<span class="tag">D·SB</span>';
    else if (st.handNo && n > 1 && i === bbIdx) tag = '<span class="tag bb">BB</span>';
    let sub = '';
    if (folded) sub = 'Bỏ bài';
    else if (playing && !raw.inHand) sub = 'Chờ ván sau';
    else if (playing && raw.allIn) sub = 'All-in';
    else if (!playing) sub = raw.ready ? 'Sẵn sàng' : 'Chưa sẵn sàng';
    let hole = '';
    if (raw.inHand && !folded) {
      hole = isMe ? `<div class="hole mine">${s.cards.map((c) => mCard(c, 'big')).join('')}</div>`
        : `<div class="hole">${s.cards.map((c) => mCard(c, 'sm')).join('')}</div>`;
    } else if (!isMe) hole = '<div class="hole"></div>';
    const by2 = isMe && !(raw.inHand && !folded) ? -34 : by;
    h += `<div class="mseat${cls}" style="left:${x}%;top:${y}%">${hole}
      <div class="plate">${tag}<div class="nm">${isMe ? 'Bạn' : esc(s.name)}</div><div class="st">${s.stack}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>
      ${playing && s.bet ? `<span class="bet" style="transform:translate(${bx}px,${by2}px)">● ${s.bet}</span>` : ''}</div>`;
  });
  let label;
  if (playing) label = STREET_VI[st.phase];
  else if (st.phase === 'ended' && st.result) {
    const nm = (uid) => (st.seats.find((x) => x.uid === uid) || {}).name || '?';
    label = `Hết ván #${st.handNo}<br>` + st.result.awards.map((a) => `${esc(nm(a.uid))} thắng ${a.amount}${a.hand ? ' · ' + esc(a.hand) : ''}`).join('<br>');
  } else label = n ? 'Chờ mọi người bấm Sẵn sàng<br>(cần ít nhất 2 người)' : 'Chưa có ai vào bàn';
  const board = st.handNo && (playing || st.phase === 'ended') ? [0, 1, 2, 3, 4].map((k) => (v.board[k] ? mCard(v.board[k]) : mSlot())).join('') : '';
  const canSit = myUid() && !mySeat() && n < 6;
  h += `<div class="mcenter"><div class="mstreet">${label}</div>${board ? `<div class="mboard">${board}</div>` : ''}${playing || st.phase === 'ended' ? `<div class="mpot">Pot <b>${v.pot}</b></div>` : ''}
    ${canSit ? '<button class="mbtn pri msit" data-m="sit">Vào bàn</button>' : ''}${!myUid() ? '<div class="mstreet">Bạn đang xem · không thấy bài tẩy</div>' : ''}</div>`;
  return h + '</div></div>';
}

function mActions() {
  const el = $('mAct');
  if (S.mTab !== 'table') { el.hidden = true; return; }
  el.hidden = false;
  const st = state(); const s = mySeat(); const playing = STREETS.includes(st.phase);
  const timer = `<div class="mtimer"><i id="mTbar" style="width:100%"></i></div>`;
  const toActName = playing && st.toAct >= 0 ? st.seats[st.toAct].name : '';
  if (!s) {
    el.innerHTML = playing ? `${timer}<div class="mtrow"><span>Đang chờ <b>${esc(toActName)}</b></span><span><b id="mTsec">36s</b></span></div>`
      : `<div class="mtrow"><span>${myUid() ? (st.seats.length >= 6 ? 'Bàn đã đủ 6 người.' : 'Bạn chưa vào bàn.') : 'Bạn đang xem bàn.'}</span></div>
        ${myUid() && st.seats.length < 6 ? '<button class="mend" data-m="sit">Vào bàn</button>' : ''}`;
    return;
  }
  if (playing && !s.inHand) {
    el.innerHTML = `${timer}<div class="mtrow"><span>Bạn vào ván sau · đang chờ <b>${esc(toActName)}</b></span><span><b id="mTsec">36s</b></span></div>`;
    return;
  }
  if (!playing) {
    const r = st.result; const d = r && r.deltas ? r.deltas[myUid()] : undefined;
    const readyN = st.seats.filter((x) => x.ready).length;
    const iWonByFold = st.phase === 'ended' && r && !s.shown && r.awards.some((a) => a.uid === myUid()) && !r.awards.some((a) => a.hand);
    el.innerHTML = `<div class="mtrow"><span>${d !== undefined ? `Hết ván · bạn <b class="${d >= 0 ? 'plus' : 'minus'}">${d > 0 ? '+' : ''}${d}</b>` : 'Giữa các ván'}</span><span>${readyN}/${st.seats.length} sẵn sàng</span></div>
      <div class="mbetween"><button class="mab" data-go="chip">Nạp chip</button><button class="mab" data-go="chip">Xin chip</button>${iWonByFold ? '<button class="mab" data-m="show">Lật bài</button>' : ''}<button class="mab" data-m="leave">Rời bàn</button></div>
      <button class="mend" data-m="ready" ${s.ready ? 'disabled' : ''}>${s.ready ? 'Đã sẵn sàng · chờ người khác' : 'Sẵn sàng'}</button>`;
    return;
  }
  const myTurn = st.toAct >= 0 && st.seats[st.toAct].uid === myUid();
  const lg = myTurn ? G.legal(st) : null;
  if (S.pick && (!lg || (S.pick === 'check' && !lg.check) || (S.pick === 'call' && !lg.call) || (S.pick === 'raise' && !lg.canRaise))) S.pick = null;
  const max = lg ? Math.max(1, lg.raiseMax - (lg.call || 0)) : 1;
  S.mRaise = Math.min(Math.max(1, Math.floor(S.mRaise) || 1), max);
  const b = (a, label, small, ok) => `<button class="mab${a === 'fold' ? ' fold' : ''}" data-a="${a}" aria-pressed="${S.pick === a}" ${ok ? '' : 'disabled'}>${label}<small>${small || '&nbsp;'}</small></button>`;
  el.innerHTML = `${timer}<div class="mtrow"><span>${myTurn ? 'Đến lượt bạn · chọn rồi bấm Kết thúc lượt' : `Đang chờ <b>${esc(toActName)}</b>`}</span><span><b id="mTsec">36s</b></span></div>
    <div class="mabtns">${b('check', 'Xem', lg && !lg.check ? 'đã có tố' : '', lg && lg.check)}${b('call', 'Theo', lg && lg.call ? lg.call : '', lg && lg.call > 0)}${b('raise', 'Tố', lg ? '+' + S.mRaise : '', lg && lg.canRaise)}${b('allin', 'All-in', s.stack, !!lg)}${b('fold', 'Bỏ bài', '', !!lg)}</div>
    <div class="mraise" ${S.pick === 'raise' && lg ? '' : 'hidden'}>
      <button class="q" data-q="2">+2</button><button class="q" data-q="10">+10</button>
      <input type="range" id="mRr" min="1" max="${max}" value="${S.mRaise}" aria-label="Số chip tố thêm">
      <input type="number" id="mRn" min="1" max="${max}" value="${S.mRaise}" inputmode="numeric" aria-label="Số chip tố thêm">
    </div>
    <button class="mend" data-m="end" ${myTurn ? '' : 'disabled'}>Kết thúc lượt</button>`;
}

function mChipView() {
  const users = S.users.filter((u) => u.role !== 'spectator');
  const vals = users.map((u) => [u, balanceOf(u)]).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...vals.map((x) => x[1]));
  const bank = S.bank || { chips: 0, total: 0 };
  let h = `<div class="mpad"><div class="mbox"><h3>Chip của mọi người</h3><div class="mbars">${vals.map(([u, val]) => `<div class="mbar${u.id === myUid() ? ' me' : ''}"><span>${u.id === myUid() ? 'Bạn' : esc(u.name)}</span><span class="t"><i style="width:${Math.max(0, val) / max * 100}%"></i></span><span class="v">${val}</span></div>`).join('')}</div>
    <div class="mrow msmall mmuted" style="margin-top:10px"><span class="mgrow">Ngân hàng</span><b style="color:var(--m-gold)">${bank.chips}</b>&nbsp;/ ${bank.total}</div></div>`;
  if (myUid()) {
    const s = mySeat(); const locked = s && s.inHand && inHand(); const dis = locked ? 'disabled' : '';
    const others = S.users.filter((u) => u.id !== myUid()).map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join('');
    h += `<div class="mbox"><h3>Giao dịch chip</h3><div class="msmall mmuted" style="margin-bottom:8px">${locked ? 'Đang trong ván: khóa đến khi hết ván.' : 'Chỉ làm được giữa các ván.'}</div>
      <div class="msmall mmuted">Nạp từ ngân hàng · tối thiểu 40, bội số 20 · admin duyệt</div>
      <div class="mfield"><input id="mNap" type="number" inputmode="numeric" min="40" step="20" value="40" ${dis} aria-label="Số chip nạp"><button class="mbtn pri" data-req="topup" ${dis}>Nạp</button></div>
      <div class="msmall mmuted">Xin chip · tối thiểu 20, bội số 10 · người được xin duyệt</div>
      <div class="mfield"><select id="mXinWho" ${dis} aria-label="Xin từ ai">${others}</select><input id="mXin" type="number" inputmode="numeric" min="20" step="10" value="20" ${dis} aria-label="Số chip xin" style="max-width:84px"><button class="mbtn pri" data-req="gift" ${dis || (others ? '' : 'disabled')}>Xin</button></div>
      <div class="msmall mmuted">Đẩy về ngân hàng · bội số 20, còn lại ít nhất 20 · admin duyệt</div>
      <div class="mfield" style="margin-bottom:0"><input id="mDay" type="number" inputmode="numeric" min="20" step="20" value="20" ${dis} aria-label="Số chip đẩy"><button class="mbtn" data-req="push" ${dis}>Đẩy</button></div></div>`;
    const pend = mPending();
    const what = (x) => x.type === 'gift' ? `xin bạn ${x.amount}` : x.type === 'topup' ? (x.uid === myUid() ? `(bạn) nạp ${x.amount}` : `nạp ${x.amount}`) : `đẩy ${x.amount} về ngân hàng`;
    h += `<div class="mbox"><h3>Chờ bạn duyệt</h3><div class="mlist">${pend.length ? pend.map((x) => `<div class="mli"><span class="mgrow">${esc(x.name)} ${what(x)}</span><button class="mbtn sm" data-no="${x.id}">Từ chối</button><button class="mbtn sm pri" data-yes="${x.id}">Duyệt</button></div>`).join('') : '<div class="msmall mmuted">Không có yêu cầu nào.</div>'}</div></div>`;
    if (isAdmin()) h += '<div class="msmall mmuted" style="padding:0 4px">Tạo tài khoản và bơm chip vào ngân hàng: mở Pocel trên máy tính, sheet Admin.</div>';
  }
  const stl = { pending: ['w', 'Đang chờ'], approved: ['ok', 'Đã duyệt'], rejected: ['bad', 'Từ chối'], done: ['ok', 'Xong'] };
  const adminId = (S.users.find((u) => u.role === 'admin') || {}).id;
  h += `<div class="mbox"><h3>Lịch sử giao dịch · công khai</h3><div class="mlist msmall">${S.txs.slice(0, 50).map((x) => {
    let what = `${esc(x.name)} ${TX_VI[x.type].toLowerCase()}`;
    if (x.type === 'gift') what = `${esc(x.name)} xin ${esc(x.toName)}`;
    if (x.type === 'create') what = `Tạo tài khoản ${esc(x.note || '')}`;
    if (x.type === 'topup' && x.uid === adminId) what = `${esc(x.name)} nạp cho chính mình`;
    const p = stl[x.status] || ['', x.status];
    return `<div class="mli"><span class="mmuted">${ddmm(x.at)} ${hhmm(x.at)}</span><span class="mgrow">${what}</span><b>${x.amount}</b><span class="mpill ${p[0]}">${p[1]}</span></div>`;
  }).join('') || '<div class="mmuted">Chưa có giao dịch.</div>'}</div></div></div>`;
  return h;
}

function mHistView() {
  const months = [...new Set([monthOf(now()), ...S.hands.map((x) => x.month)])].sort().reverse();
  const list = S.hands.filter((x) => x.month === S.month);
  const who = myUid();
  const total = list.reduce((a, x) => a + ((x.deltas || {})[who] || 0), 0);
  const won = list.filter((x) => who && (x.deltas || {})[who] > 0).length;
  let rows = ''; let day = '';
  for (const x of list) {
    const d = ddmm(x.at); if (d !== day) { day = d; rows += `<div class="mdaysep">${d}/${new Date(x.at).getFullYear()}</div>`; }
    const dv = who ? (x.deltas || {})[who] : undefined;
    rows += `<div class="mli"><span class="mmuted msmall">#${x.handNo}</span><span class="mgrow"><b>${esc(x.winners.join(', '))}</b> · <span class="msmall mmuted">${esc(x.hand)}</span><br><span class="msmall mmuted">${hhmm(x.at)} · pot ${x.pot}</span></span>${dv === undefined ? '' : `<span class="${dv > 0 ? 'plus' : dv < 0 ? 'minus' : 'mmuted'}">${dv > 0 ? '+' : ''}${dv}</span>`}</div>`;
  }
  return `<div class="mpad"><div class="mbox"><div class="mrow"><span class="mgrow"><select id="mMonth" class="mselect" aria-label="Tháng">${months.map((m) => `<option value="${m}" ${m === S.month ? 'selected' : ''}>Tháng ${m.slice(5)}/${m.slice(0, 4)}</option>`).join('')}</select><br><span class="msmall mmuted">${who ? `Thắng ${won}/${list.length} ván` : `${list.length} ván`}</span></span>
    ${who ? `<span class="${total >= 0 ? 'plus' : 'minus'}" style="font-size:22px">${total >= 0 ? '+' : ''}${total}</span>` : ''}</div></div>
    <div class="mbox"><div class="mlist">${rows || '<div class="msmall mmuted">Chưa có ván nào trong tháng này.</div>'}</div></div></div>`;
}

function mDrawChat() {
  const m = $('mMsgs');
  const stick = m.scrollTop + m.clientHeight >= m.scrollHeight - 30;
  const myName = S.profile ? S.profile.name : S.watchName;
  m.innerHTML = S.chat.slice().reverse().map((x) => x.sys ? `<div class="mm sys">${esc(x.text)}</div>`
    : `<div class="mm${x.name === myName ? ' me' : ''}"><div class="n">${esc(x.name)}${x.watch ? ' (xem)' : ''}<small>${hhmm(x.at)}</small></div>${esc(x.text)}</div>`).join('');
  if (stick) m.scrollTop = m.scrollHeight;
}

function mRender() {
  const view = document.querySelector('.mview'); const top = view.scrollTop;
  const act = document.activeElement; const focusId = act && $('mob').contains(act) ? act.id : null;
  const keep = {}; for (const id of ['mNap', 'mXin', 'mDay', 'mXinWho']) { const e = $(id); if (e) keep[id] = e.value; }
  const st = state(); const t = S.mTab;
  const name = S.profile ? S.profile.name : S.watchName || 'Khách';
  $('mSub').textContent = `Ván #${st.handNo} · Blind 1/2`;
  const bal = myUid() ? balanceOf({ id: myUid(), balance: S.profile ? S.profile.balance : 0 }) : null;
  $('mChips').innerHTML = `${bal === null ? '<b>Xem</b>' : `<b>${bal}</b> chip`}<small>Ngân hàng ${S.bank ? S.bank.chips : 0}</small>`;
  $('mAv').textContent = (name[0] || '?').toUpperCase();
  $('mMenuName').innerHTML = `<b>${esc(name)}</b><div class="msmall mmuted">${isAdmin() ? 'Admin' : myUid() ? 'Người chơi' : 'Người xem'}</div>`;
  const pend = mPending().length;
  $('mBellN').hidden = !pend; $('mBellN').textContent = pend; $('mBell').hidden = !myUid();
  $('mChipDot').hidden = !pend;
  const latest = S.chat.find((x) => !x.sys);
  if (S.mChatSeen === null && S.chat.length) S.mChatSeen = latest ? latest.at : 0;
  if (t === 'chat' && latest) S.mChatSeen = latest.at;
  $('mChatDot').hidden = !(latest && S.mChatSeen !== null && latest.at > S.mChatSeen);
  for (const [k, id] of [['table', 'mvTable'], ['chat', 'mvChat'], ['chip', 'mvChip'], ['hist', 'mvHist']]) $(id).hidden = t !== k;
  document.querySelectorAll('#mTabs button').forEach((b) => b.setAttribute('aria-selected', b.dataset.t === t));
  if (t === 'table') $('mvTable').innerHTML = mTableView();
  if (t === 'chip') $('mvChip').innerHTML = mChipView();
  if (t === 'hist') $('mvHist').innerHTML = mHistView();
  mDrawChat();
  mActions();
  for (const id in keep) { const e = $(id); if (e && !e.disabled) e.value = keep[id]; }
  if (focusId && $(focusId)) $(focusId).focus();
  view.scrollTop = top;
  tickTimer();
}
function mTab(t) { S.mTab = t; $('mMenu').hidden = true; document.querySelector('.mview').scrollTop = 0; mRender(); if (t === 'chat') { const m = $('mMsgs'); m.scrollTop = m.scrollHeight; } }
function mSetRaise(v) {
  S.mRaise = Math.floor(Number(v)) || 1;
  const r = $('mRr'); const max = r ? Number(r.max) : 1;
  S.mRaise = Math.min(Math.max(1, S.mRaise), max);
  if (r) r.value = S.mRaise;
  const n = $('mRn'); if (n && document.activeElement !== n) n.value = S.mRaise;
  const sm = document.querySelector('#mAct [data-a="raise"] small'); if (sm) sm.textContent = '+' + S.mRaise;
}
$('mTabs').onclick = (e) => { const b = e.target.closest('button'); if (b) mTab(b.dataset.t); };
$('mBell').onclick = () => mTab('chip');
$('mAv').onclick = () => { const m = $('mMenu'); m.hidden = !m.hidden; $('mAv').setAttribute('aria-expanded', !m.hidden); };
document.addEventListener('click', (e) => { if (!e.target.closest('#mMenu,#mAv') && $('mMenu')) $('mMenu').hidden = true; });
$('mLogout').onclick = run(async () => { $('mMenu').hidden = true; await auth.signOut(); });
$('mob').addEventListener('click', run(async (e) => {
  const a = e.target.closest('#mAct [data-a]');
  if (a && !a.disabled) { S.pick = a.dataset.a; mActions(); tickTimer(); return; }
  const g = e.target.closest('[data-go]'); if (g) { mTab(g.dataset.go); return; }
  const q = e.target.closest('[data-q]'); if (q) { mSetRaise(S.mRaise + Number(q.dataset.q)); if ($('mRn')) $('mRn').value = S.mRaise; return; }
  const m = e.target.closest('[data-m]');
  if (m && !m.disabled) {
    const k = m.dataset.m;
    if (k === 'sit') await sit();
    if (k === 'leave') await leave();
    if (k === 'ready') await ready();
    if (k === 'show') await showCards();
    if (k === 'end') { $('amt').value = S.mRaise; await endTurn(); }
    return;
  }
  const r = e.target.closest('[data-req]');
  if (r) {
    const type = r.dataset.req;
    const amt = type === 'topup' ? $('mNap').value : type === 'gift' ? $('mXin').value : $('mDay').value;
    await request(type, amt, type === 'gift' ? $('mXinWho').value : null);
    return;
  }
  const y = e.target.closest('[data-yes]'); if (y) { await decide(y.dataset.yes, true); return; }
  const n = e.target.closest('[data-no]'); if (n) await decide(n.dataset.no, false);
}));
$('mob').addEventListener('input', (e) => {
  if (e.target.id === 'mRr' || e.target.id === 'mRn') { S.pick = 'raise'; mSetRaise(e.target.value); document.querySelectorAll('#mAct [data-a]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.a === 'raise')); }
});
$('mob').addEventListener('change', (e) => { if (e.target.id === 'mMonth') { S.month = e.target.value; mRender(); } });
$('mChatForm').onsubmit = run(async (e) => {
  e.preventDefault();
  const v = $('mChatIn').value.trim(); if (!v) return;
  $('mChatIn').value = '';
  await db.add('chat', { at: now(), name: S.profile ? S.profile.name : S.watchName || 'Khách', text: v.slice(0, 300), watch: !myUid() });
  const m = $('mMsgs'); m.scrollTop = m.scrollHeight;
});

// ---------- login ----------
let setupMode = false;
async function showLogin() {
  $('login').hidden = false;
  // Before sign-in Firebase may refuse the read; then we cannot tell, so offer setup as a link.
  let bank = 'unknown';
  try { bank = await db.get('meta/bank'); } catch { bank = 'unknown'; }
  setupMode = bank === null;
  $('setupLink').hidden = bank !== 'unknown';
  $('loginHead').textContent = setupMode ? 'Pocel · Thiết lập lần đầu' : 'Pocel · Đăng nhập';
  $('loginHint').textContent = setupMode ? 'Chưa có ai trong game. Tạo tài khoản admin đầu tiên (ngân hàng 1.000 chip, admin nhận 40).' : (auth.demo ? 'Chế độ thử: tài khoản chỉ có trong trình duyệt này.' : '');
  $('lbtn').textContent = setupMode ? 'Tạo admin' : 'Đăng nhập';
  $('watchRow').hidden = setupMode;
}
$('setupLink').onclick = () => {
  setupMode = true; $('setupLink').hidden = true;
  $('loginHead').textContent = 'Pocel · Thiết lập lần đầu';
  $('loginHint').textContent = 'Chỉ dùng một lần khi chưa có ai trong game: tạo tài khoản admin đầu tiên (ngân hàng 1.000 chip, admin nhận 40).';
  $('lbtn').textContent = 'Tạo admin'; $('watchRow').hidden = true;
};
$('loginForm').onsubmit = async (e) => {
  e.preventDefault(); $('lerr').textContent = '';
  try {
    if (setupMode) await firstRunSetup($('lu').value.trim(), $('lp').value);
    else await auth.signIn($('lu').value.trim(), $('lp').value);
  } catch (err) { $('lerr').textContent = err.message; }
};
$('watchBtn').onclick = async () => {
  const n = $('wn').value.trim();
  if (!n) { $('lerr').textContent = 'Nhập tên để vào xem.'; return; }
  sessionStorage.setItem('pocel.watchName', n);
  try { await auth.signInSpectator(); } catch (err) { $('lerr').textContent = err.message; }
};

function stopWatching() { S.unsub.forEach((f) => f && f()); S.unsub = []; }
auth.onChange((u) => {
  stopWatching();
  S.me = u; S.profile = null;
  if (!u) { showLogin(); return; }
  $('login').hidden = true;
  S.watchName = u.anonymous ? sessionStorage.getItem('pocel.watchName') || 'Khách' : null;
  const w = (f) => S.unsub.push(f);
  if (!u.anonymous) w(db.watchDoc(userPath(u.uid), (p) => { S.profile = p; render(); }));
  w(db.watchCol('users', { order: 'at', dir: 'asc' }, (rows) => { S.users = rows; render(); }));
  w(db.watchDoc('meta/bank', (b) => { S.bank = b; render(); }));
  w(db.watchDoc('table/main', (d) => { S.tableDoc = d; render(); }));
  w(db.watchCol('tx', { limit: 100 }, (rows) => { S.txs = rows; render(); }));
  w(db.watchCol('hands', { limit: 1000 }, (rows) => { S.hands = rows; render(); }));
  w(db.watchCol('chat', { limit: 150 }, (rows) => { S.chat = rows; render(); }));
});
$('demoBar').hidden = !auth.demo;
applyLayout();
setInterval(tickTimer, 500);
