// Multiplayer "Versus" area: a lobby plus two live games — chess (1v1, winner
// takes the XP pot) and blackjack battle royale (everyone antes, last hand
// standing without busting wins). State syncs between players over Supabase
// Realtime; the XP pot is held and paid out server-side. Chess legality and
// end-of-game detection run here via chess.js.
import * as backend from './backend.js';
import { Chess } from '../vendor/chess.js';

// tiny DOM helper
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const k in (props || {})) {
    const v = props[k];
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (v != null && v !== false) e.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid.nodeType ? kid : document.createTextNode(kid));
  return e;
}

let ctx = { toast: () => {}, onXp: () => {} };
let stageEl = null;
let view = 'lobby';          // 'lobby' | 'match'
let game = 'chess';          // lobby filter
let currentId = null;        // the match being viewed
let match = null;            // { ...match, players }
let lobbyCh = null, matchCh = null;
let selSq = null;            // chess: selected square
let busy = false;

const me = () => backend.me;

function cleanup() {
  if (lobbyCh) { backend.unsubscribe(lobbyCh); lobbyCh = null; }
  if (matchCh) { backend.unsubscribe(matchCh); matchCh = null; }
}

// Entry point from the casino. ctx: { toast, onXp }.
export function renderVersus(stage, context) {
  if (context) ctx = Object.assign(ctx, context);
  stageEl = stage;
  if (view === 'match' && currentId) openMatch(currentId);
  else showLobby();
}

export function teardownVersus() { cleanup(); view = 'lobby'; currentId = null; match = null; selSq = null; }

/* -------------------------------- lobby --------------------------------- */
async function showLobby() {
  view = 'lobby'; currentId = null; match = null;
  if (matchCh) { backend.unsubscribe(matchCh); matchCh = null; }
  if (!lobbyCh) lobbyCh = backend.subscribeLobby(game, () => { if (view === 'lobby') paintLobby(); });
  await paintLobby();
}

async function paintLobby() {
  if (!stageEl || view !== 'lobby') return;
  const games = await backend.listMatches(game);
  const mine = me() ? await backend.myMatches() : [];
  const mineIds = new Set(mine.filter((m) => m.game === game).map((m) => m.id));

  const toggle = h('div', { class: 'vs-toggle' },
    tabBtn('chess', '♞ Chess'), tabBtn('blackjack', '🃏 Blackjack Royale'));

  const resume = mine.filter((m) => m.game === game);
  const resumeBlock = resume.length ? h('div', { class: 'vs-section' },
    h('div', { class: 'vs-head' }, 'Your games'),
    h('div', { class: 'vs-list' }, ...resume.map((m) => matchRow(m, true)))) : null;

  const open = games.filter((m) => m.status === 'open' && !mineIds.has(m.id));
  const live = games.filter((m) => m.status === 'active' && !mineIds.has(m.id));
  const openBlock = h('div', { class: 'vs-section' },
    h('div', { class: 'vs-head' }, 'Open tables'),
    open.length ? h('div', { class: 'vs-list' }, ...open.map((m) => matchRow(m, false)))
      : h('div', { class: 'vs-empty' }, 'No open tables — create one!'));
  const liveBlock = live.length ? h('div', { class: 'vs-section' },
    h('div', { class: 'vs-head' }, 'In progress (watch)'),
    h('div', { class: 'vs-list' }, ...live.map((m) => matchRow(m, false, true)))) : null;

  stageEl.replaceChildren(h('div', { class: 'vs-wrap' },
    toggle, createForm(), resumeBlock, openBlock, liveBlock));
}

function tabBtn(g, label) {
  return h('button', { class: 'vs-tab' + (game === g ? ' on' : ''), type: 'button',
    onclick: () => { if (game !== g) { game = g; cleanup(); showLobby(); } } }, label);
}

function createForm() {
  if (!me()) return h('div', { class: 'vs-create' },
    h('button', { class: 'cas-btn', type: 'button', onclick: () => ctx.needAccount && ctx.needAccount() }, 'Sign in to play'));
  const betI = h('input', { class: 'vs-bet', type: 'number', min: '10', step: '10', value: '50', inputmode: 'numeric' });
  const maxSel = h('select', { class: 'vs-max' }, ...[2, 3, 4, 5, 6].map((n) => h('option', { value: n }, n + ' players')));
  maxSel.value = '4';
  const create = h('button', { class: 'cas-btn', type: 'button' }, 'Create table');
  create.addEventListener('click', async () => {
    const bet = Math.max(10, Math.round(Number(betI.value) || 0));
    if ((me().xp || 0) < bet) { ctx.toast('Not enough XP for that bet.'); return; }
    create.disabled = true;
    try {
      const id = await backend.createMatch(game, bet, game === 'blackjack' ? Number(maxSel.value) : 2);
      ctx.onXp(); openMatch(id);
    } catch (e) { ctx.toast(e.message || 'Could not create'); create.disabled = false; }
  });
  return h('div', { class: 'vs-create' },
    h('span', { class: 'vs-cl' }, 'Bet'), betI, h('span', { class: 'vs-cl' }, 'XP'),
    game === 'blackjack' ? maxSel : null, create);
}

function matchRow(m, mine, watch) {
  const btn = mine
    ? h('button', { class: 'cas-btn sm', type: 'button', onclick: () => openMatch(m.id) }, m.status === 'open' ? 'Open lobby' : 'Resume')
    : watch
      ? h('button', { class: 'cas-btn sm ghost', type: 'button', onclick: () => openMatch(m.id) }, 'Watch')
      : h('button', { class: 'cas-btn sm', type: 'button', onclick: () => doJoin(m.id) }, 'Join');
  return h('div', { class: 'vs-row' },
    h('span', { class: 'vs-host' }, m.host_name),
    h('span', { class: 'vs-pot' }, '💰 ' + (m.pot || 0).toLocaleString() + ' XP'),
    h('span', { class: 'vs-bet-tag' }, 'bet ' + (m.bet || 0).toLocaleString()),
    btn);
}

async function doJoin(id) {
  if (!me()) { ctx.needAccount && ctx.needAccount(); return; }
  try { await backend.joinMatch(id); ctx.onXp(); openMatch(id); }
  catch (e) { ctx.toast(e.message || 'Could not join'); }
}

/* -------------------------------- match --------------------------------- */
async function openMatch(id) {
  view = 'match'; currentId = id; selSq = null;
  if (lobbyCh) { backend.unsubscribe(lobbyCh); lobbyCh = null; }
  if (matchCh) backend.unsubscribe(matchCh);
  matchCh = backend.subscribeMatch(id, () => refreshMatch());
  await refreshMatch();
}

async function refreshMatch() {
  if (view !== 'match' || !currentId) return;
  const prevStatus = match && match.status;
  match = await backend.getMatch(currentId);
  if (!match) { ctx.toast('Match ended.'); backToLobby(); return; }
  if (match.status !== prevStatus) { ctx.onXp(); backend.refreshXp(); }
  paintMatch();
}

function backToLobby() { selSq = null; showLobby(); }

function mySeat() { const p = (match.players || []).find((x) => me() && x.user_id === me().id); return p ? p.seat : -1; }
function amIn() { return mySeat() >= 0; }

function paintMatch() {
  if (!stageEl) return;
  const top = h('div', { class: 'vs-bar' },
    h('button', { class: 'vs-back', type: 'button', onclick: () => backToLobby() }, '‹ Lobby'),
    h('span', { class: 'vs-title' }, match.game === 'chess' ? '♞ Chess' : '🃏 Blackjack Royale'),
    h('span', { class: 'vs-pot' }, '💰 ' + (match.pot || 0).toLocaleString() + ' XP'));
  const body = match.game === 'chess' ? chessView() : brView();
  stageEl.replaceChildren(h('div', { class: 'vs-match' }, top, body));
}

/* --------------------------------- chess -------------------------------- */
const GLYPH = { p: '♟', n: '♞', b: '♝', r: '♜', q: '♛', k: '♚' };

function chessView() {
  const seat = mySeat();
  const myColor = seat === 0 ? 'w' : seat === 1 ? 'b' : null;   // null = spectator
  const fen = (match.state && match.state.fen) || 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const g = new Chess(fen);
  const myTurn = match.status === 'active' && me() && match.turn_id === me().id;
  const flip = myColor === 'b';
  const last = match.state && match.state.last;

  const files = flip ? [...'hgfedcba'] : [...'abcdefgh'];
  const ranks = flip ? [1, 2, 3, 4, 5, 6, 7, 8] : [8, 7, 6, 5, 4, 3, 2, 1];
  const targets = selSq ? g.moves({ square: selSq, verbose: true }).map((m) => m.to) : [];

  const board = h('div', { class: 'chess-board' });
  for (const r of ranks) for (const f of files) {
    const sq = f + r;
    const piece = g.get(sq);
    const light = (f.charCodeAt(0) - 97 + r) % 2 === 1;
    const cls = ['sq', light ? 'lt' : 'dk'];
    if (sq === selSq) cls.push('sel');
    if (last && (sq === last.from || sq === last.to)) cls.push('lastmv');
    const cell = h('div', { class: cls.join(' ') });
    if (piece) cell.append(h('span', { class: 'pc ' + (piece.color === 'w' ? 'wpc' : 'bpc') }, GLYPH[piece.type]));
    if (targets.includes(sq)) cell.append(h('span', { class: 'dot' + (piece ? ' cap' : '') }));
    cell.addEventListener('click', () => onSquare(sq, myColor, myTurn));
    board.append(cell);
  }

  const you = seat < 0 ? 'Spectating' : ('You are ' + (myColor === 'w' ? 'White ♙' : 'Black ♟'));
  let statusTxt;
  if (match.status === 'done') {
    const res = match.state && match.state.result;
    statusTxt = match.winner_name === 'Draw' ? 'Draw — bets returned'
      : (match.winner_id === (me() && me().id) ? '🎉 You win ' : (match.winner_name + ' wins ')) + 'the pot!'
        + (res ? ' (' + res + ')' : '');
  } else if (match.status === 'open') {
    statusTxt = 'Waiting for an opponent to join…';
  } else {
    const check = g.inCheck() ? ' — check!' : '';
    statusTxt = (myTurn ? 'Your move' : 'Opponent to move') + check;
  }

  const controls = [];
  if (match.status === 'open' && match.host_id === (me() && me().id)) {
    controls.push(h('button', { class: 'cas-btn sm cancel', type: 'button', onclick: () => act(() => backend.cancelMatch(match.id).then(backToLobby)) }, 'Cancel'));
  }
  if (match.status === 'active' && amIn()) {
    controls.push(h('button', { class: 'cas-btn sm cancel', type: 'button', onclick: () => { if (confirm('Resign and forfeit the pot?')) act(() => backend.chessResign(match.id)); } }, 'Resign'));
  }
  if (match.status === 'done') {
    controls.push(h('button', { class: 'cas-btn sm', type: 'button', onclick: () => backToLobby() }, 'Back to lobby'));
  }

  return h('div', { class: 'chess-wrap' },
    h('div', { class: 'vs-players' },
      ...(match.players || []).map((p) => h('span', { class: 'vs-chip' + (match.turn_id === p.user_id && match.status === 'active' ? ' turn' : '') },
        (p.seat === 0 ? '♙ ' : '♟ ') + p.name))),
    board,
    h('div', { class: 'vs-status' + (match.status === 'done' ? ' done' : '') }, statusTxt),
    h('div', { class: 'vs-sub' }, you),
    h('div', { class: 'vs-controls' }, ...controls));
}

function onSquare(sq, myColor, myTurn) {
  if (!myTurn || busy) return;
  const g = new Chess(match.state.fen);
  const piece = g.get(sq);
  if (selSq && sq !== selSq) {
    const legal = g.moves({ square: selSq, verbose: true }).filter((m) => m.to === sq);
    if (legal.length) { playMove(selSq, sq); return; }
  }
  // (re)select one of my own pieces
  if (piece && piece.color === myColor) { selSq = selSq === sq ? null : sq; paintMatch(); }
  else { selSq = null; paintMatch(); }
}

async function playMove(from, to) {
  const g = new Chess(match.state.fen);
  const legal = g.moves({ square: from, verbose: true }).filter((m) => m.to === to);
  if (!legal.length) return;
  const promo = legal.some((m) => m.promotion) ? 'q' : undefined;
  const mv = g.move({ from, to, promotion: promo });
  if (!mv) return;
  let result = null, winner = null;
  if (g.isCheckmate()) { result = 'checkmate'; winner = me().id; }
  else if (g.isStalemate()) result = 'stalemate';
  else if (g.isInsufficientMaterial() || g.isThreefoldRepetition() || g.isDraw()) result = 'draw';
  selSq = null;
  // optimistic local update so the mover sees it instantly
  match.state = Object.assign({}, match.state, { fen: g.fen(), last: { from, to } });
  match.turn_id = (match.players.find((p) => p.user_id !== me().id) || {}).user_id;
  paintMatch();
  await act(() => backend.chessMove(match.id, { fen: g.fen(), san: mv.san, from, to, result, winner }), true);
}

/* -------------------------- blackjack battle royale --------------------- */
const SUIT = ['♠', '♥', '♦', '♣'];
const RANK = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
function cardEl(c) {
  const red = Math.floor(c / 13) === 1 || Math.floor(c / 13) === 2;
  return h('span', { class: 'pcard' + (red ? ' red' : '') }, RANK[c % 13] + SUIT[Math.floor(c / 13)]);
}

function brView() {
  const seat = mySeat();
  const isHost = me() && match.host_id === me().id;
  const myTurn = match.status === 'active' && seat >= 0 && match.turn_seat === seat;
  const phase = match.status;

  const seats = h('div', { class: 'br-seats' }, ...(match.players || []).map((p) => {
    const mineFlag = me() && p.user_id === me().id;
    const turn = phase === 'active' && match.turn_seat === p.seat;
    const cls = ['br-seat', 'st-' + p.pstatus];
    if (turn) cls.push('turn'); if (mineFlag) cls.push('me');
    const cards = phase === 'open'
      ? h('span', { class: 'br-wait' }, 'ready')
      : h('span', { class: 'br-cards' }, ...(p.hand || []).map(cardEl));
    const tag = phase === 'open' ? '' : p.pstatus === 'bust' ? ' · BUST' : p.pstatus === 'win' ? ' · WON' : p.pstatus === 'lose' ? '' : p.pstatus === 'stand' ? ' · stand' : '';
    return h('div', { class: cls.join(' ') },
      h('div', { class: 'br-nm' }, p.name + (mineFlag ? ' (you)' : '')),
      cards,
      phase !== 'open' ? h('div', { class: 'br-total' }, 'Total ' + (p.total || 0) + tag) : null);
  }));

  let statusTxt;
  if (phase === 'open') statusTxt = 'Waiting for players — ' + (match.players || []).length + '/' + match.max_players + ' joined';
  else if (phase === 'done') statusTxt = match.winner_name === 'Everyone busted' ? 'Everyone busted — bets returned' : (match.winner_name || 'Game over') + ' takes the pot!';
  else statusTxt = myTurn ? 'Your turn — hit or stand' : ((match.players.find((p) => p.seat === match.turn_seat) || {}).name || '…') + ' is deciding';

  const controls = [];
  if (phase === 'open') {
    if (isHost) controls.push(h('button', { class: 'cas-btn', type: 'button', disabled: (match.players || []).length < 2 ? '' : false, onclick: () => act(() => backend.brStart(match.id)) }, 'Start game'));
    if (amIn()) controls.push(h('button', { class: 'cas-btn sm cancel', type: 'button', onclick: () => act(() => backend.leaveMatch(match.id).then(backToLobby)) }, isHost ? 'Cancel table' : 'Leave'));
  } else if (phase === 'active' && myTurn) {
    controls.push(h('button', { class: 'cas-btn', type: 'button', onclick: () => act(() => backend.brHit(match.id)) }, 'Hit'));
    controls.push(h('button', { class: 'cas-btn ghost', type: 'button', onclick: () => act(() => backend.brStand(match.id)) }, 'Stand'));
  } else if (phase === 'done') {
    controls.push(h('button', { class: 'cas-btn sm', type: 'button', onclick: () => backToLobby() }, 'Back to lobby'));
  }

  return h('div', { class: 'br-wrap' },
    h('div', { class: 'br-dealer' }, '🃏 Closest to 21 without busting wins the pot'),
    seats,
    h('div', { class: 'vs-status' + (phase === 'done' ? ' done' : '') }, statusTxt),
    h('div', { class: 'vs-controls' }, ...controls));
}

/* -------------------------------- helper -------------------------------- */
async function act(fn, silent) {
  if (busy) return;
  busy = true;
  try { await fn(); ctx.onXp(); }
  catch (e) { if (!silent) ctx.toast(e.message || 'Something went wrong'); await refreshMatch(); }
  finally { busy = false; }
}
