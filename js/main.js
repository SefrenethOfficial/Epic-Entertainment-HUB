// Epic Entertainment HUB — the site interface, drawn in three.js.
//
// The page is laid out in "pixel units": the camera sits far enough back that
// one world unit at z = 0 equals one CSS pixel, so panels can be positioned
// like elements on a website while still tilting, floating and spinning in 3D.
// Text and artwork are painted onto 2D canvases and used as textures.

import * as THREE from '../vendor/three.module.min.js';
import { GAMES } from './games.js';
import * as backend from './backend.js';
import * as dialogs from './dialogs.js';
import * as versus from './versus.js';

const C = {
  bg: '#000008',
  silver: '#C0C0C0',
  navy: '#000080',
  yellow: '#FFFF00',
  lime: '#00FF00',
  cyan: '#00FFFF',
  magenta: '#FF00FF',
  link: '#0000EE',
  ink: '#000000',
  cream: '#FFF7DC',
  pink: '#F8BBD9',
  maroon: '#861B42',
};
const TIMES = '"Times New Roman", Times, serif';
const COMIC = '"Comic Sans MS", "Comic Sans", "Chalkboard SE", "Comic Neue", cursive';
const SANS = 'Tahoma, "MS Sans Serif", Geneva, Verdana, sans-serif';
const MONO = '"Courier New", Courier, monospace';
const FOV = 40;
const NAV_H = 52;
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;

const $ = (id) => document.getElementById(id);

// How many times this browser has opened the HUB (for the footer counter).
let visits = 1;
try {
  visits = (parseInt(localStorage.getItem('eehub-visits'), 10) || 0) + 1;
  localStorage.setItem('eehub-visits', String(visits));
} catch (e) { /* storage unavailable: just show 1 */ }
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ */
/* Loading screen                                                      */
/* ------------------------------------------------------------------ */

const LOADING_IMAGES = [
  'assets/loading-stonks.jpg', 'assets/loading-invasion.jpg',
  'assets/loading-portal.jpg', 'assets/loading-breadring.jpg', 'assets/loading-breaddemon.jpg',
];
const TIPS = [
  'Stonks only go up.',
  'What the heck is happening?',
  'Dialing up at 56k…',
  'Please wait, the modem is making noises…',
  'Asking the aliens to wait a moment…',
  'Reading the newspaper while it loads…',
  'Investing in fun.',
  'Fighting the Bread Demon…',
  'Toasting the final boss…',
  'Engraving the cat key ring…',
  'Might explode if tomorrow is Tuesday.',
  'Opening the portal to the key dimension…',
];
let loadingImageIndex = 0;
let loaderTimer = 0;

const loader = {
  show(title, image) {
    $('loader-img').src = image;
    $('loader-title').textContent = title;
    $('loader-tip').textContent = TIPS[Math.floor(Math.random() * TIPS.length)];
    this.progress = 0;
    $('loader-fill').style.width = '0%';
    $('loader').classList.remove('hidden');
    document.body.classList.add('loading');
    clearInterval(loaderTimer);
    // Creep towards 90% while we wait; finish() fills the rest.
    loaderTimer = setInterval(() => {
      this.progress += (90 - this.progress) * 0.08;
      $('loader-fill').style.width = this.progress.toFixed(1) + '%';
    }, 120);
  },
  async finish() {
    clearInterval(loaderTimer);
    $('loader-fill').style.width = '100%';
    await wait(300);
    $('loader').classList.add('hidden');
    document.body.classList.remove('loading');
  },
  hideNow() {
    clearInterval(loaderTimer);
    $('loader').classList.add('hidden');
    document.body.classList.remove('loading');
  },
};

function nextLoadingImage() {
  const src = LOADING_IMAGES[loadingImageIndex % LOADING_IMAGES.length];
  loadingImageIndex++;
  return src;
}

// Warm the cache so game loading screens appear instantly.
LOADING_IMAGES.forEach((src) => { new Image().src = src; });

/* ------------------------------------------------------------------ */
/* Toast                                                               */
/* ------------------------------------------------------------------ */

let toastTimer = 0;
function toast(message, kind) {
  const el = $('toast');
  el.textContent = message;
  el.classList.add('show');
  // Play the XP "critical error" sting on failure messages.
  const isErr = kind === 'error'
    || /not enough|could ?n.?t|\berror\b|failed|invalid|is full|not your turn|minimum|maximum|no such|not signed in|try again|too many|only (the )?owner|not found/i.test(String(message || ''));
  if (isErr) playSfx('error');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}

/* ------------------------------------------------------------------ */
/* Background music: "Backroom Beat" by Sefreneth                      */
/* ------------------------------------------------------------------ */

// Browsers only allow sound after the visitor has clicked, tapped or pressed
// a key, so the song starts on the first interaction with the page.
const music = new Audio('assets/backroom-beat.mp3');
music.loop = true;
music.volume = 0.5;
music.preload = 'auto';
let musicOn = true;
try { musicOn = localStorage.getItem('eehub-music') !== 'off'; } catch (e) { /* default on */ }

// Windows-style one-shot sound effects for the site.
const SFX = {
  startup: new Audio('assets/sfx/startup.mp3'),
  shutdown: new Audio('assets/sfx/shutdown.mp3'),
  error: new Audio('assets/sfx/error.mp3'),
};
for (const k in SFX) { SFX[k].preload = 'auto'; SFX[k].volume = 0.7; }
function playSfx(name) {
  if (!musicOn) return;   // the mute button silences effects too
  const a = SFX[name]; if (!a) return;
  try { a.currentTime = 0; a.play().catch(() => {}); } catch (e) { /* not ready */ }
}
let startupPlayed = false;
function playStartupOnce() {   // the XP boot jingle, once per session, on first gesture
  if (startupPlayed) return; startupPlayed = true; playSfx('startup');
}

// The shop has its own theme (Friday Theme) that takes over while it's open.
const shopSong = new Audio('assets/shop-theme.mp3');
shopSong.loop = true;
shopSong.volume = 0.55;
shopSong.preload = 'auto';
let shopActive = false;

function syncMusic() {
  if (secretActive) { music.pause(); shopSong.pause(); return; }   // the secret has taken the stage
  if (splashShown) { music.pause(); shopSong.pause(); return; }    // the desktop title screen is quiet (SFX only)
  if (shopActive) {   // the shop's Friday Theme plays instead of the hub beat
    music.pause();
    if (musicOn && !document.hidden) shopSong.play().catch(() => {}); else shopSong.pause();
    return;
  }
  shopSong.pause();
  if (musicOn && !playing && !document.hidden) music.play().catch(() => {});
  else music.pause();
}

// A tiny synthesized "ta-dum" sting for the parody studio intro (no audio file).
function playTaDum() {
  if (!musicOn) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ac = new Ctx();
    const now = ac.currentTime;
    const note = (freq, t0, dur, peak) => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = 'sawtooth'; o.frequency.value = freq;
      o.connect(g); g.connect(ac.destination);
      g.gain.setValueAtTime(0.0001, now + t0);
      g.gain.exponentialRampToValueAtTime(peak, now + t0 + 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, now + t0 + dur);
      o.start(now + t0); o.stop(now + t0 + dur + 0.05);
    };
    note(146.83, 0, 0.35, 0.3);     // D3 — "ta"
    note(196.00, 0.34, 1.1, 0.34);  // G3 — "dummm"
    note(392.00, 0.34, 1.1, 0.12);  // G4 shimmer on top
    setTimeout(() => ac.close().catch(() => {}), 1800);
  } catch (e) { /* no audio, no problem */ }
}

// Music blocker: mute/unmute all site audio (music + effects). Reflected in the
// sidebar button and the desktop taskbar tray, and remembered across visits.
function toggleMusic() {
  musicOn = !musicOn;
  try { localStorage.setItem('eehub-music', musicOn ? 'on' : 'off'); } catch (e) { /* not saved */ }
  syncMusic();
  syncMusicUi();
  toast(musicOn ? 'Sound on' : 'Sound muted');
}
function syncMusicUi() {
  document.querySelectorAll('[data-music-btn]').forEach((b) => {
    b.classList.toggle('on', musicOn);
    b.title = musicOn ? 'Mute sound' : 'Unmute sound';
    const ico = b.querySelector('.ico') || b;
    ico.textContent = musicOn ? '🔊' : '🔇';
  });
}

['pointerdown', 'keydown'].forEach((type) => addEventListener(type, function unlock() {
  removeEventListener(type, unlock, true);
  if (splashShown) playStartupOnce();   // XP boot jingle when the desktop is up
  syncMusic();
}, true));
document.addEventListener('visibilitychange', syncMusic);

// Any character/avatar image that fails to load (an uploaded face that's gone,
// or one referenced before the face catalogue has loaded) falls back to the
// default Awesome Face instead of showing a broken icon.
const AVATAR_RE = /(^|\s)(lb-av|g-av|side-av|win-avatar|open-face|pack-face)(\s|$)/;
document.addEventListener('error', (e) => {
  const t = e.target;
  if (!t || t.tagName !== 'IMG' || t.dataset.fellback) return;
  const src = t.getAttribute('src') || '';
  if (AVATAR_RE.test(t.className) || /\/assets\/pfp\//.test(src)) {
    t.dataset.fellback = '1';
    t.src = 'assets/pfp/classic.png';
  }
}, true);

/* ------------------------------------------------------------------ */
/* (shhh)                                                              */
/* ------------------------------------------------------------------ */

let secretActive = false;
const secretSong = new Audio('assets/secret-song.mp3');
secretSong.loop = true;
secretSong.volume = 1;
secretSong.preload = 'auto';

// Called once the last shape is smashed. From here until the page is refreshed,
// the timer stays up and the song owns the speakers.
function revealSecret() {
  if (secretActive) return;
  secretActive = true;
  music.pause();
  secretSong.currentTime = 0;
  secretSong.play().catch(() => {});
  startSecretTimer();
}

// A LiveSplit-style timer that runs and splits on its own.
function startSecretTimer() {
  const SEGMENTS = [
    { name: 'Boot', at: 3.20 },
    { name: 'Dial-Up', at: 12.80 },
    { name: 'Lobby', at: 41.50 },
    { name: 'The Backrooms', at: 98.00 },
    { name: 'Exit', at: 203.00 },
  ];
  const fmt = (s, dec = true) => {
    if (s < 0) s = 0;
    const m = Math.floor(s / 60);
    const sec = s - m * 60;
    if (m > 0) return m + ':' + (sec < 10 ? '0' : '') + sec.toFixed(dec ? 2 : 0);
    return sec.toFixed(dec ? 2 : 0);
  };
  const fmtSplit = (s) => {
    const m = Math.floor(s / 60), sec = Math.floor(s - m * 60);
    return (m > 0 ? m + ':' + (sec < 10 ? '0' : '') + sec : '0:' + (sec < 10 ? '0' : '') + sec);
  };
  const delta = (d) => (d <= 0 ? '−' : '+') + fmt(Math.abs(d), true);

  const wrap = document.createElement('div');
  wrap.className = 'ls-timer';
  const splits = document.createElement('div');
  splits.className = 'ls-splits';
  const rows = SEGMENTS.map((seg) => {
    const row = document.createElement('div');
    row.className = 'ls-split';
    row.innerHTML = `<span class="ls-name"></span><span class="ls-delta"></span><span class="ls-time"></span>`;
    row.querySelector('.ls-name').textContent = seg.name;
    row.querySelector('.ls-time').textContent = fmtSplit(seg.at);
    splits.appendChild(row);
    return row;
  });
  const big = document.createElement('div');
  big.className = 'ls-big';
  big.textContent = '0.00';
  const info = document.createElement('div');
  info.className = 'ls-info';
  info.innerHTML = `<span>Previous Segment</span><span class="ls-prev">−</span>`;
  const prev = info.querySelector('.ls-prev');
  wrap.append(splits, big, info);
  document.body.appendChild(wrap);

  // drag the window around by grabbing it
  let dragging = null;
  wrap.addEventListener('pointerdown', (e) => {
    dragging = { dx: e.clientX - wrap.offsetLeft, dy: e.clientY - wrap.offsetTop };
    wrap.setPointerCapture(e.pointerId);
  });
  wrap.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    wrap.style.left = Math.max(0, Math.min(innerWidth - wrap.offsetWidth, e.clientX - dragging.dx)) + 'px';
    wrap.style.top = Math.max(0, Math.min(innerHeight - wrap.offsetHeight, e.clientY - dragging.dy)) + 'px';
    wrap.style.right = 'auto'; wrap.style.bottom = 'auto';
  });
  wrap.addEventListener('pointerup', () => { dragging = null; });

  const start = performance.now();
  let cur = 0;
  const step = () => {
    const t = (performance.now() - start) / 1000;
    big.textContent = fmt(t, true);
    while (cur < SEGMENTS.length && t >= SEGMENTS[cur].at) {
      const seg = SEGMENTS[cur];
      const d = seg.at - (seg.at * 1.035);   // always a touch ahead of the "PB"
      const row = rows[cur];
      row.querySelector('.ls-delta').textContent = delta(d);
      row.querySelector('.ls-delta').classList.add(d <= 0 ? 'ahead' : 'behind');
      row.querySelector('.ls-time').textContent = fmt(seg.at, true);
      prev.textContent = delta(d);
      prev.className = 'ls-prev ' + (d <= 0 ? 'ahead' : 'behind');
      cur++;
    }
    rows.forEach((r, i) => r.classList.toggle('current', i === cur));
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/* ------------------------------------------------------------------ */
/* Game player (the games themselves are separate pages in an iframe)  */
/* ------------------------------------------------------------------ */

const frame = $('player-frame');
let playing = null;
let openToken = 0;
let blobUrl = null;

// Built-in games plus any added from inside the HUB.
let allGames = [...GAMES];

// Leaderboard data, loaded lazily. null = not fetched yet.
// The standalone page ranks by XP (all-time), Diamonds and Epic Points.
const board = { scope: 'all', all: null, diamonds: null, epic: null };
const BOARD_TABS = [
  { scope: 'all', label: 'XP', unit: 'XP',
    blurb: 'Earned by playing games',
    how: ['Play any game: +15 XP each time — replays count too!', 'Stay in a game: +1 XP every minute you play', 'Try a new game each day: +20 XP bonus the first time'] },
  { scope: 'diamonds', label: 'Diamonds', unit: '💎',
    blurb: 'Daily rewards & streaks',
    how: ['Claim the daily reward: +10 💎 and up', 'Keep a daily streak going: bigger rewards, up to +100 💎', 'Rack up play time: +1 💎 every 10 minutes in a game'] },
  { scope: 'epic', label: 'Epic Points', unit: 'EP',
    blurb: 'Harvested in the Epic Clicker',
    how: ['Open the Epic Clicker and start clicking', 'Buy upgrades to earn faster', 'Your best score is banked automatically'] },
];

/* ---- active play time: fuels XP (1/min) and diamonds (1/10min) ---- */
// Time only counts while a game is open, the tab is visible, and the window
// is focused — so leaving a game open in a background tab earns nothing.
let activeAccum = 0;
let activeTimer = 0;
function activeNow() { return Boolean(playing) && !document.hidden && document.hasFocus(); }
function flushActiveTime() {
  const secs = activeAccum;
  activeAccum = 0;
  return secs > 0 ? backend.reportActiveTime(secs) : Promise.resolve();
}
function startActiveTracking() {
  stopActiveTracking();
  activeTimer = setInterval(() => {
    if (activeNow()) {
      activeAccum += 1;
      if (activeAccum >= 25) flushActiveTime();   // send in small batches
    }
  }, 1000);
}
function stopActiveTracking() {
  if (activeTimer) { clearInterval(activeTimer); activeTimer = 0; }
}
addEventListener('pagehide', flushActiveTime);

// Reload every leaderboard (XP, diamonds, Epic Points) and redraw.
async function refreshBoard() {
  if (!backend.configured) return;
  try {
    const [all, diamonds, epic] = await Promise.all([
      backend.leaderboard('all'), backend.leaderboard('diamonds'), backend.leaderboard('epic'),
    ]);
    board.all = all; board.diamonds = diamonds; board.epic = epic;
  } catch (err) {
    console.error('Could not load the leaderboard', err);
    board.all = board.all || []; board.diamonds = board.diamonds || []; board.epic = board.epic || [];
  }
  if (hub) hub.rebuild();
  if (lbOpen) renderBoardPage();   // keep the open page in sync
}

async function claimDailyFlow() {
  try {
    const r = await backend.claimDaily();
    if (r && r.claimed) toast(`Day ${r.streak}! +${r.reward} diamonds 💎`);
    else toast('Already claimed today — come back tomorrow!');
  } catch (err) {
    toast(err.message);
  }
  if (hub) hub.rebuild();
}

// A hidden game, not in the registry. Loaded from a local launcher that pulls
// the rest from its own host, and run sandboxed like any uploaded game.
const SECRET_GAME = { id: 'saul-run', title: '???', fileUrl: 'games/saul.html' };

const SAVE_PREFIX = 'eehub:save:';         // per-game save, kept in the HUB's own storage
const MAX_SAVE_BYTES = 1024 * 1024;        // cap one game's save at ~1 MB

// Slipped into the top of every uploaded game. A sandboxed game runs in an
// "opaque" origin where localStorage / sessionStorage / document.cookie THROW
// the moment they're touched. Engine loaders (Unity and friends) read those
// while starting up and die on the exception — the black screen some uploads
// showed. So we install stand-ins only if the real ones throw.
//
// localStorage is also where most games save. The opaque origin has none that
// persists, so we seed the stand-in from the game's saved data (passed in) and
// mirror every write back to the HUB via postMessage, which stores it. Next
// time the game opens, it's seeded again — so the game saves. Reads stay
// synchronous (the seed is already in memory), and the game still can't reach
// the HUB: it only posts its own save out through a one-way channel.
function buildShim(saveData) {
  const seed = JSON.stringify(saveData || {}).replace(/</g, '\\u003c');
  return `<script>(function(){
  var SEED = ${seed};
  function mem(init, persist){
    var s = init || {};
    return {
      getItem:function(k){k=String(k);return Object.prototype.hasOwnProperty.call(s,k)?s[k]:null;},
      setItem:function(k,v){s[String(k)]=String(v);persist&&persist(s);},
      removeItem:function(k){delete s[String(k)];persist&&persist(s);},
      clear:function(){for(var k in s)delete s[k];persist&&persist(s);},
      key:function(i){return Object.keys(s)[i]||null;},
      get length(){return Object.keys(s).length;}
    };
  }
  var timer=null, latest=null;
  function persist(s){ latest=s; if(timer)return; timer=setTimeout(function(){timer=null;try{parent.postMessage({__eehub:"save",data:latest},"*");}catch(e){}},300); }
  function guard(name,init,save){try{window[name].getItem("__t__");}catch(e){try{Object.defineProperty(window,name,{value:mem(init,save),configurable:true});}catch(_){}}}
  guard("localStorage",SEED,persist);
  guard("sessionStorage",{},null);
  try{void document.cookie;}catch(e){try{Object.defineProperty(document,"cookie",{configurable:true,get:function(){return"";},set:function(){}});}catch(_){}}
})();<\/script>`;
}

function injectShim(html, saveData) {
  const shim = buildShim(saveData);
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => m + shim);
  if (/<script/i.test(html)) return html.replace(/<script/i, shim + '<script');
  return shim + html;
}

// Persist a game's save when its sandboxed frame posts one out.
addEventListener('message', (e) => {
  if (!playing || !playing.fileUrl || e.source !== frame.contentWindow) return;
  const d = e.data;
  if (!d || d.__eehub !== 'save' || !d.data || typeof d.data !== 'object') return;
  try {
    const json = JSON.stringify(d.data);
    if (json.length <= MAX_SAVE_BYTES) localStorage.setItem(SAVE_PREFIX + playing.id, json);
  } catch (_) {}
});

function loadSave(id) {
  try { return JSON.parse(localStorage.getItem(SAVE_PREFIX + id) || '{}') || {}; } catch (_) { return {}; }
}

async function openGame(game) {
  if (playing === game) return;
  const token = ++openToken;
  playing = game;
  syncMusic();            // the game brings its own sound
  backend.recordPlay(game.id);        // count this play (built-in or added)
  game.plays = (game.plays || 0) + 1;
  bumpPlayCount(game.id);             // personal count for the desktop "most played"
  if (backend.me) {
    backend.awardPlay(game.id);       // flat XP for this play — every time, replays included
    backend.reportVariety(game.id);   // first play of this game today earns an extra bonus
    startActiveTracking();
  }
  loader.show('Loading ' + game.title, nextLoadingImage());
  $('player-title').textContent = game.title;
  $('player-open').hidden = !game.url;
  if (game.url) $('player-open').href = game.url;
  $('player-comments').hidden = !backend.configured;
  frame.title = game.title;
  $('player').hidden = false;
  document.body.classList.add('game-open');
  history.replaceState(null, '', '#play=' + game.id);
  document.title = game.title + ' — Epic Entertainment HUB';

  const loaded = new Promise((resolve) => {
    frame.addEventListener('load', resolve, { once: true });
  });
  if (game.fileUrl) {
    // An uploaded HTML file. It runs in a sandbox (no allow-same-origin) so it
    // cannot touch the HUB or anyone's account, whatever the file contains, and
    // we serve it as a blob so it always renders as real HTML regardless of how
    // the storage host labels it. We also slip in a small storage shim (see
    // STORAGE_SHIM) so engine games survive the sandbox's origin-less storage.
    frame.setAttribute('sandbox', 'allow-scripts allow-pointer-lock allow-forms allow-modals');
    try {
      const res = await fetch(game.fileUrl);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      let html = await res.text();
      if (token !== openToken) return;
      html = injectShim(html, loadSave(game.id));
      blobUrl = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
      frame.src = blobUrl;
    } catch (err) {
      console.error(err);
      if (token === openToken) { closeGame(); toast('Could not load ' + game.title + '.'); }
      return;
    }
  } else {
    frame.removeAttribute('sandbox');
    frame.src = game.url;
  }
  // Keep the loading screen up long enough to be seen, but never forever.
  await Promise.all([wait(1600), Promise.race([loaded, wait(12000)])]);
  if (token !== openToken) return;
  await loader.finish();
  if (token === openToken) frame.focus();
}

function closeGame() {
  if (!playing) return;
  openToken++;
  playing = null;
  stopActiveTracking();
  // Bank the last of the play time, then refresh stats + board + play counts.
  flushActiveTime().then(() => { if (backend.configured) refreshBoard(); });
  if (backend.configured) refreshGames();   // pick up the new play count + re-sort
  syncMusic();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  frame.src = 'about:blank';
  if (blobUrl) { URL.revokeObjectURL(blobUrl); blobUrl = null; }
  $('player').hidden = true;
  document.body.classList.remove('game-open');
  loader.hideNow();
  history.replaceState(null, '', location.pathname + location.search);
  document.title = 'Epic Entertainment HUB';
  lastTime = 0;
  if (hub) requestAnimationFrame(tick);
}

function gameFromHash() {
  const m = /^#play=([\w-]+)$/.exec(location.hash);
  return m ? allGames.find((g) => g.id === m[1]) : null;
}

$('player-back').addEventListener('click', closeGame);
$('player-comments').addEventListener('click', () => { if (playing) dialogs.openComments(playing); });
$('player-full').addEventListener('click', () => {
  const wrap = $('player-frame-wrap');
  if (document.fullscreenElement) document.exitFullscreen();
  else if (wrap.requestFullscreen) wrap.requestFullscreen().catch(() => toast('Fullscreen is not available here'));
  else toast('Fullscreen is not available here');
});
addEventListener('hashchange', () => {
  const g = gameFromHash();
  if (g) openGame(g);
  else closeGame();
});

// Hidden-until-focused buttons: keyboard and screen-reader access, and the
// plain fallback when WebGL will not start.
function renderQuickList() {
  const add = (label, action) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', action);
    li.appendChild(b);
    return li;
  };
  $('quick-list').replaceChildren(
    ...allGames.map((game) => add('Play ' + game.title, () => openGame(game))),
    add(backend.me ? 'My account' : 'Pick a username', openAccountOrAuth),
  );
}

function openAccountOrAuth() {
  if (backend.me) dialogs.openAccount();
  else if (backend.configured) dialogs.openAuth();
  else toast('Accounts are coming soon!');
}

/* ------------------------- the leaderboard page ------------------------- */
// Its own full-screen Windows 95 window: a tab per point type (XP, Diamonds,
// Epic Points), the whole roster for that tab, and a footer to change your
// name or claim the daily reward.
let lbOpen = false;
let lbStars = null;

function mk(tag, props, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'class') n.className = v;
    else if (k in n) n[k] = v; else n.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) n.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return n;
}

function openLeaderboard() {
  if (!$('leaderboard')) return;
  lbOpen = true;
  $('leaderboard').hidden = false;
  if (lbStars) lbStars.stop();
  lbStars = startConstellation($('lb-stars'), { hue: 272, link: 122 });   // constellations behind the board
  renderBoardPage();
  if (backend.configured && board[board.scope] == null) refreshBoard();   // lazy first load
  const x = $('lb-close'); if (x) x.focus();
}
function closeLeaderboard() {
  lbOpen = false;
  if (lbStars) { lbStars.stop(); lbStars = null; }
  if ($('leaderboard')) $('leaderboard').hidden = true;
}

function renderBoardPage() {
  const tabsEl = $('lb-tabs'), body = $('lb-body'), foot = $('lb-foot'), unitEl = $('lb-unit');
  if (!tabsEl || !body) return;
  const active = BOARD_TABS.find((t) => t.scope === board.scope) || BOARD_TABS[0];
  const myName = backend.me ? backend.me.username : null;

  // tabs
  tabsEl.replaceChildren(...BOARD_TABS.map((t) => mk('button', {
    class: 'lb-tab', type: 'button', role: 'tab', 'aria-selected': String(t.scope === board.scope),
    title: t.blurb,
    onclick: () => { if (board.scope !== t.scope) { board.scope = t.scope; renderBoardPage(); if (backend.configured && board[t.scope] == null) refreshBoard(); } },
  }, t.label)));

  if (unitEl) unitEl.textContent = active.unit === '💎' ? 'Diamonds' : active.label;

  // how to earn this point type
  const howEl = $('lb-howto');
  if (howEl) {
    howEl.replaceChildren(
      mk('span', { class: 'lb-how-head' }, 'How to earn ' + (active.unit === '💎' ? 'Diamonds' : active.label) + ':'),
      mk('ul', { class: 'lb-how-list' }, ...(active.how || []).map((h) => mk('li', {}, h))));
  }

  const iAmOwner = backend.me && backend.me.rank === 'owner';

  // the roster
  const rows = board[board.scope];
  if (!backend.configured) {
    body.replaceChildren(mk('tr', {}, mk('td', { class: 'lb-note', colSpan: 3 }, 'Leaderboards light up once accounts are switched on.')));
  } else if (rows == null) {
    body.replaceChildren(mk('tr', {}, mk('td', { class: 'lb-note', colSpan: 3 }, 'Loading…')));
  } else if (!rows.length) {
    body.replaceChildren(mk('tr', {}, mk('td', { class: 'lb-note', colSpan: 3 }, 'No one here yet — be the first!')));
  } else {
    body.replaceChildren(...rows.map((p, i) => {
      const mine = p.username === myName;
      const medal = i < 3 ? ' lb-medal' + (i + 1) : '';
      const badge = p.rank === 'owner' ? '♔' : p.rank === 'admin' ? '★' : '';
      const nameTd = mk('td', { class: 'lb-nm r-' + p.rank },
        mk('img', { class: 'lb-av', src: backend.pfpSrc(p.pfp), alt: '', draggable: false }),
        p.username + (mine ? ' (you)' : ''),
        badge ? mk('span', { class: 'lb-badge' }, badge) : null);
      const scoreTd = mk('td', { class: 'lb-sc' },
        (p.score || 0).toLocaleString() + ' ' + active.unit,
        iAmOwner ? mk('button', {
          class: 'lb-edit', type: 'button', title: 'Edit ' + p.username + '’s points',
          'aria-label': 'Edit ' + p.username + '’s points',
          onclick: () => dialogs.openEditPoints(p.username),
        }, '✎') : null);
      return mk('tr', { class: mine ? 'lb-me' : '' },
        mk('td', { class: 'lb-rk' + medal }, '#' + (i + 1)),
        nameTd,
        scoreTd);
    }));
  }

  // footer
  if (!foot) return;
  const bits = [];
  if (backend.configured && backend.me) {
    const me = backend.me;
    const myScore = board.scope === 'epic' ? (me.epicPoints || 0) : board.scope === 'diamonds' ? (me.diamonds || 0) : (me.xp || 0);
    const pos = (rows || []).findIndex((p) => p.username === me.username);
    bits.push(mk('span', { class: 'lb-me-line' },
      me.username + ' — ' + (pos >= 0 ? 'Rank #' + (pos + 1) : 'Unranked') + ' · ' + myScore.toLocaleString() + ' ' + active.unit));
    bits.push(mk('button', { class: 'lb-btn', type: 'button', onclick: () => dialogs.openRename() }, 'Change name…'));
    bits.push(mk('button', { class: 'lb-btn', type: 'button', onclick: () => dialogs.openMembers() }, 'Members…'));
    if (backend.dailyAvailable()) bits.push(mk('button', { class: 'lb-btn', type: 'button', onclick: () => { claimDailyFlow(); } }, 'Claim daily 💎'));
  } else if (backend.configured) {
    bits.push(mk('button', { class: 'lb-btn', type: 'button', onclick: () => openAccountOrAuth() }, 'Pick a username to join!'));
  }
  bits.push(mk('button', { class: 'lb-btn primary', type: 'button', onclick: closeLeaderboard }, 'Close'));
  foot.replaceChildren(...bits);
}

// After a rename: refresh the roster + the open page, nav label and account.
function onRenamed() {
  if (hub) hub.rebuild();
  renderQuickList();
  syncSidebarAccount();
  if (lbOpen) renderBoardPage();
  refreshBoard();
}

// Wire the leaderboard window's static controls once.
(() => {
  const close = $('lb-close'); if (close) close.addEventListener('click', closeLeaderboard);
  const bd = $('leaderboard');
  if (bd) bd.addEventListener('click', (e) => { if (e.target === bd) closeLeaderboard(); });   // click the dim desktop to close
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && lbOpen) closeLeaderboard(); });
})();

/* ------------------- reusable constellation background ------------------- */
// Drifting stars that link up into constellations. Used behind the splash
// page and the leaderboard. Returns { stop } to tear it down.
function startConstellation(canvas, opts = {}) {
  if (!canvas || !canvas.getContext) return { stop() {} };
  const ctx = canvas.getContext('2d');
  const hue = opts.hue != null ? opts.hue : 272;
  const link = opts.link != null ? opts.link : 122;
  let w = 0, h = 0, dpr = 1, stars = [], raf = 0, running = true;
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const r = canvas.getBoundingClientRect();
    w = Math.max(1, Math.round(r.width)); h = Math.max(1, Math.round(r.height));
    canvas.width = w * dpr; canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = Math.min(150, Math.max(34, Math.round((w * h) / 12500)));
    stars = [];
    for (let i = 0; i < n; i++) stars.push({
      x: Math.random() * w, y: Math.random() * h,
      vx: (Math.random() - 0.5) * 0.14, vy: (Math.random() - 0.5) * 0.14,
      r: Math.random() * 1.5 + 0.5, tw: Math.random() * Math.PI * 2,
    });
  }
  function frame() {
    if (!running) return;
    ctx.clearRect(0, 0, w, h);
    for (let i = 0; i < stars.length; i++) {
      const a = stars[i];
      for (let j = i + 1; j < stars.length; j++) {
        const b = stars[j];
        const dx = a.x - b.x, dy = a.y - b.y; const d = Math.hypot(dx, dy);
        if (d < link) {
          ctx.strokeStyle = `hsla(${hue},85%,74%,${(1 - d / link) * 0.45})`;
          ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        }
      }
    }
    ctx.shadowColor = `hsla(${hue},90%,75%,.9)`; ctx.shadowBlur = 6;
    for (const s of stars) {
      s.x += s.vx; s.y += s.vy; s.tw += 0.03;
      if (s.x < 0) s.x += w; else if (s.x > w) s.x -= w;
      if (s.y < 0) s.y += h; else if (s.y > h) s.y -= h;
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fillStyle = `hsla(${hue},90%,86%,${0.55 + Math.sin(s.tw) * 0.35})`;
      ctx.fill();
    }
    ctx.shadowBlur = 0;
    raf = requestAnimationFrame(frame);
  }
  const onResize = () => resize();
  resize();
  window.addEventListener('resize', onResize);
  raf = requestAnimationFrame(frame);
  return { stop() { running = false; cancelAnimationFrame(raf); window.removeEventListener('resize', onResize); } };
}

/* --------------------------- title screen: desktop --------------------------- */
// The landing page is a fake Windows desktop. Icons open the HUB, leaderboards,
// casino and links; you can pin games as icons, and your most-played game shows
// in a corner. Pins and personal play counts live in localStorage (per device).
let splashShown = false;

const DEFAULT_SPLASH = 'mmmmmmmmm pizza';
let currentSplash = '';
let splashIdx = 0;
try { splashIdx = parseInt(localStorage.getItem('eehub-splash-i'), 10) || 0; } catch (e) { /* storage off */ }
let shownIdx = splashIdx;
function splashLines() { return (currentSplash || DEFAULT_SPLASH).split('\n').map((s) => s.trim()).filter(Boolean); }
function renderSplashSub() {
  const sub = $('splash-sub'); if (!sub) return;
  const lines = splashLines();
  sub.textContent = lines.length ? lines[shownIdx % lines.length] : DEFAULT_SPLASH;
}
function advanceSplash() {
  splashIdx = (splashIdx + 1) % 100000;
  try { localStorage.setItem('eehub-splash-i', String(splashIdx)); } catch (e) { /* storage off */ }
}

// --- pins + personal play counts (localStorage, per device) ---
function getPins() { try { return JSON.parse(localStorage.getItem('eehub-pins') || '[]'); } catch (e) { return []; } }
function setPins(ids) { try { localStorage.setItem('eehub-pins', JSON.stringify(ids)); } catch (e) { /* storage off */ } }
function togglePin(id) {
  const pins = getPins(); const i = pins.indexOf(id);
  if (i >= 0) pins.splice(i, 1); else pins.push(id);
  setPins(pins); renderDesktop();
}
function getMyPlays() { try { return JSON.parse(localStorage.getItem('eehub-myplays') || '{}'); } catch (e) { return {}; } }
function bumpPlayCount(id) {
  const c = getMyPlays(); c[id] = (c[id] || 0) + 1;
  try { localStorage.setItem('eehub-myplays', JSON.stringify(c)); } catch (e) { /* storage off */ }
}
function mostPlayedGame() {
  const c = getMyPlays(); let best = null, n = 0;
  for (const g of allGames) { const k = c[g.id] || 0; if (k > n) { n = k; best = g; } }
  return best || allGames[0] || null;   // fall back to the globally most-played game
}

function openUrl(u) { window.open(u, '_blank', 'noopener'); }
const DISCORD_URL = 'https://discord.gg/uJtrjVBge';
const FORM_URL = 'https://docs.google.com/forms/d/e/1FAIpQLSeQx4jy1SKRxxgdu0RqdgEF72jlH2uOkaaH_E0bTFZ-ltN2sQ/viewform';
const YT_URL = 'https://www.youtube.com/@Sefreneth';

function deskIcon({ emoji, img, gameImage, label, onOpen }) {
  let ic;
  if (gameImage) ic = mk('div', { class: 'ic game', style: `background-image:url("${cssUrl(gameImage)}")` });
  else if (img) ic = mk('div', { class: 'ic' }, mk('img', { src: img, alt: '', draggable: false }));
  else ic = mk('div', { class: 'ic' }, emoji || '🎮');
  const el = mk('div', { class: 'desk-icon', tabindex: '0', role: 'button', title: label },
    ic, mk('div', { class: 'lbl' }, label));
  el.addEventListener('click', onOpen);
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); } });
  return el;
}

function renderDesktop() {
  const grid = $('desk-icons'); if (!grid) return;
  const casinoEl = deskIcon({ emoji: '🎰', label: 'Casino', onOpen: () => { dismissSplash(); openCasino(); } });
  casinoEl.id = 'casino-icon';
  const icons = [
    deskIcon({ emoji: '🖥️', label: 'Enter the HUB', onOpen: () => dismissSplash() }),
    deskIcon({ emoji: '🏆', label: 'Leaderboards', onOpen: () => { dismissSplash(); openLeaderboard(); } }),
    casinoEl,
    deskIcon({ emoji: '📈', label: 'Stocks', onOpen: () => openStocksWindow() }),
    deskIcon({ emoji: '📁', label: 'All Games', onOpen: () => openGamesWindow() }),
    deskIcon({ emoji: '🎬', label: 'Videos', onOpen: () => openVideosWindow() }),
    deskIcon({ img: 'assets/social/discord.png', label: 'Discord', onOpen: () => openUrl(DISCORD_URL) }),
    deskIcon({ img: 'assets/social/forms.png', label: 'Requests', onOpen: () => openUrl(FORM_URL) }),
    deskIcon({ img: 'assets/social/youtube.png', label: 'YouTube', onOpen: () => openUrl(YT_URL) }),
  ];
  for (const id of getPins()) {
    const g = allGames.find((x) => x.id === id); if (!g) continue;
    icons.push(deskIcon({ gameImage: g.image || '', emoji: '🎮', label: g.title, onOpen: () => { dismissSplash(); openGame(g); } }));
  }
  grid.replaceChildren(...icons);
  renderMostPlayed();
  placeCasinoArrow();
}

// Point the big glowing "EPIK STUFF" arrow at the Casino desktop icon.
function placeCasinoArrow() {
  const arrow = $('casino-arrow'); const icon = $('casino-icon');
  if (!arrow || !icon) return;
  const r = icon.getBoundingClientRect();
  if (!r.width) { arrow.hidden = true; return; }
  arrow.style.top = (r.top + r.height / 2) + 'px';
  arrow.style.left = (r.right + 10) + 'px';
  arrow.hidden = false;
}

function renderMostPlayed() {
  const el = $('most-played'); if (!el) return;
  const g = mostPlayedGame();
  if (!g) { el.hidden = true; return; }
  el.hidden = false;
  const ic = g.image ? mk('div', { class: 'mp-ic', style: `background-image:url("${cssUrl(g.image)}")` }) : mk('div', { class: 'mp-ic' }, '🎮');
  el.replaceChildren(ic, mk('div', { class: 'mp-txt' },
    mk('span', { class: 'mp-k' }, 'Most Played'), mk('span', { class: 'mp-t' }, g.title)));
  el.onclick = () => { dismissSplash(); openGame(g); };
}

/* --- splash desktop gadgets: top players, rarest loot, stock ticker --- */
let widgetTimer = 0, tickerTimer = 0;
const pctChange = (cur, prev) => (prev ? ((cur - prev) / prev) * 100 : 0);
const money = (n) => '$' + Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rarLabel = (r) => (r === 'epoc' ? 'EPOC' : (r || '').charAt(0).toUpperCase() + (r || '').slice(1));

async function renderTopPlayers() {
  const g = $('g-top-players'); if (!g) return;
  const rows = await backend.topPlayers(3);
  if (!rows.length) { g.hidden = true; return; }
  g.hidden = false;
  g.replaceChildren(mk('div', { class: 'g-head' }, '🏆 Top Players'),
    mk('div', { class: 'g-body' }, ...rows.map((p, i) => mk('div', { class: 'g-row' },
      mk('span', { class: 'g-rank' }, '#' + (i + 1)),
      mk('img', { class: 'g-av', src: backend.pfpSrc(p.pfp), alt: '', draggable: false }),
      mk('span', { class: 'g-nm' }, p.username),
      mk('span', { class: 'g-sc' }, Number(p.score || 0).toLocaleString() + ' XP')))));
}

async function renderRarest() {
  const el = $('rarest-showcase'); if (!el) return;
  const rows = await backend.topItems(6);
  if (!rows.length) { el.hidden = true; return; }
  el.hidden = false;
  el.replaceChildren(
    mk('div', { class: 'rs-head' }, '💎 Rarest Loot in the HUB'),
    mk('div', { class: 'rs-grid' }, ...rows.map((it) => mk('div', { class: 'rs-card rar-card-' + it.rarity },
      it.item_image
        ? mk('img', { class: 'rs-img open-face', src: it.item_image, alt: '', draggable: false })
        : mk('div', { class: 'rs-img ph' }, '🎁'),
      mk('div', { class: 'rs-name rar-fx rar-fx-' + it.rarity }, it.item_name),
      mk('div', { class: 'rs-rar rar-fx rar-fx-' + it.rarity }, rarLabel(it.rarity)),
      mk('div', { class: 'rs-owner' },
        mk('img', { class: 'rs-av lb-av', src: backend.pfpSrc(it.pfp), alt: '', draggable: false }),
        mk('span', { class: 'rs-owner-name' }, it.owner))))),
    mk('button', { class: 'rs-open', type: 'button',
      onclick: () => { casGame = 'crates'; dismissSplash(); openCasino(); } }, '🎁 OPEN CRATES!'));
}

async function renderTicker() {
  const el = $('desk-ticker'); const g = $('g-market');
  const rows = await backend.stocks();
  if (!rows.length) { if (el) el.replaceChildren(); if (g) g.hidden = true; return; }
  if (el) {
    const chip = (s) => {
      const ch = pctChange(Number(s.price), Number(s.prev_price)); const up = ch >= 0;
      return mk('span', { class: 'tk' + (s.blocked ? ' blocked' : '') },
        mk('b', { class: 'tk-sym' }, s.symbol), money(s.price),
        mk('span', { class: up ? 'tk-up' : 'tk-dn' }, (up ? '▲' : '▼') + Math.abs(ch).toFixed(1) + '%'));
    };
    el.replaceChildren(mk('div', { class: 'ticker-track' }, ...rows.map(chip), ...rows.map(chip)));
  }
  if (g) {
    g.hidden = false;
    const blocked = rows.find((s) => s.blocked);
    g.replaceChildren(mk('div', { class: 'g-head' }, '📈 Stock Market'),
      mk('div', { class: 'g-body' }, ...rows.map((s) => {
        const ch = pctChange(Number(s.price), Number(s.prev_price)); const up = ch >= 0;
        return mk('div', { class: 'g-stock' + (s.blocked ? ' blocked' : '') },
          mk('span', { class: 's-sym' }, s.symbol),
          mk('span', { class: 's-px' }, money(s.price)),
          mk('span', { class: 's-chg ' + (up ? 'up' : 'dn') }, (up ? '+' : '') + ch.toFixed(1) + '%'));
      }), blocked && blocked.note ? mk('div', { class: 'g-note' }, '⚠ ' + blocked.name + ' — ' + blocked.note) : null));
  }
}

function startWidgets() {
  renderTicker(); renderTopPlayers(); renderRarest();
  if (!tickerTimer) tickerTimer = setInterval(() => { if (splashShown && !document.hidden) renderTicker(); }, 10000);
  if (!widgetTimer) widgetTimer = setInterval(() => { if (splashShown && !document.hidden) { renderTopPlayers(); renderRarest(); } }, 30000);
}
function stopWidgets() { clearInterval(tickerTimer); tickerTimer = 0; clearInterval(widgetTimer); widgetTimer = 0; }

function openGamesWindow() {
  const w = $('desk-window'); if (!w) return;
  const pins = getPins();
  const rows = allGames.map((g) => {
    const pinned = pins.includes(g.id);
    const ic = g.image ? mk('div', { class: 'dg-ic', style: `background-image:url("${cssUrl(g.image)}")` }) : mk('div', { class: 'dg-ic' }, '🎮');
    const pinBtn = mk('button', { class: 'pin-btn' + (pinned ? ' on' : ''), type: 'button' }, pinned ? '📌 Pinned' : '📌 Pin');
    pinBtn.addEventListener('click', () => { togglePin(g.id); openGamesWindow(); });
    const playBtn = mk('button', { class: 'dw-open', type: 'button', onclick: () => { closeGamesWindow(); dismissSplash(); openGame(g); } }, 'Play');
    return mk('div', { class: 'dw-game' }, ic, mk('span', { class: 'dg-nm' }, g.title),
      mk('span', { class: 'dg-plays' }, (g.plays || 0) + ' plays'), playBtn, pinBtn);
  });
  w.replaceChildren(
    mk('div', { class: 'dw-bar' }, mk('span', { class: 'dw-title' }, '📁 All Games — pin your favourites to the desktop'),
      mk('button', { class: 'dw-x', type: 'button', onclick: closeGamesWindow }, '✕')),
    mk('div', { class: 'dw-body' }, ...(rows.length ? rows : [mk('div', { class: 'dw-game' }, 'No games yet.')])));
  w.hidden = false;
}
function closeGamesWindow() { clearInterval(stocksTimer); stocksTimer = 0; const w = $('desk-window'); if (w) { w.hidden = true; w.replaceChildren(); } }

// A dedicated Stocks window (opened from the desktop icon). Live-refreshes.
let stocksTimer = 0;
async function openStocksWindow() {
  const w = $('desk-window'); if (!w) return;
  const paint = async () => {
    if (w.hidden && stocksTimer) return;
    const rows = await backend.stocks();
    const blocked = rows.find((s) => s.blocked);
    w.replaceChildren(
      mk('div', { class: 'dw-bar' }, mk('span', { class: 'dw-title' }, '📈 Stock Market — live'),
        mk('button', { class: 'dw-x', type: 'button', onclick: closeGamesWindow }, '✕')),
      mk('div', { class: 'dw-body' },
        ...(rows.length ? rows.map((s) => {
          const ch = pctChange(Number(s.price), Number(s.prev_price)); const up = ch >= 0;
          return mk('div', { class: 'dw-stock' + (s.blocked ? ' blk' : '') },
            mk('span', { class: 'ds-sym' }, s.symbol),
            mk('span', { class: 'ds-nm' }, s.name),
            mk('span', { class: 'ds-px' }, money(s.price)),
            mk('span', { class: 'ds-chg ' + (up ? 'up' : 'dn') }, (up ? '+' : '') + ch.toFixed(1) + '%'));
        }) : [mk('div', { class: 'dw-game' }, 'Market loading…')]),
        blocked && blocked.note ? mk('div', { class: 'g-note' }, '⚠ ' + blocked.name + ' — ' + blocked.note) : null));
  };
  await paint();
  w.hidden = false;
  clearInterval(stocksTimer);
  stocksTimer = setInterval(() => { if (!w.hidden) paint(); else { clearInterval(stocksTimer); stocksTimer = 0; } }, 10000);
}

// A simple Videos window — staff add MP4 links, everyone watches.
async function openVideosWindow() {
  const w = $('desk-window'); if (!w) return;
  const paint = async () => {
    let vids = [];
    try { vids = await backend.listVideos(); } catch (e) { /* show empty on error */ }
    const list = vids.length
      ? vids.map((v) => mk('div', { class: 'vw-item' },
          mk('div', { class: 'vw-top' }, mk('span', { class: 'vw-nm' }, v.title),
            backend.isStaff() ? mk('button', { class: 'vw-del', type: 'button', title: 'Remove',
              onclick: async () => { try { await backend.removeVideo(v.id); await paint(); } catch (e) { toast(e.message); } } }, '🗑') : null),
          mk('video', { class: 'vw-video', src: v.url, controls: 'controls', preload: 'metadata', playsinline: 'playsinline' })))
      : [mk('div', { class: 'dw-game' }, 'No videos yet.' + (backend.isStaff() ? ' Add one below 👇' : ''))];

    let addForm = null;
    if (backend.isStaff()) {
      const title = mk('input', { class: 'vw-in', type: 'text', placeholder: 'Title', maxlength: '80' });
      const url = mk('input', { class: 'vw-in vw-url', type: 'url', placeholder: 'MP4 link (https://….mp4)' });
      const add = mk('button', { class: 'vw-add', type: 'button' }, '+ Add video');
      add.addEventListener('click', async () => {
        add.disabled = true;
        try { await backend.addVideo(title.value, url.value); title.value = ''; url.value = ''; await paint(); }
        catch (e) { toast(e.message); } finally { add.disabled = false; }
      });
      addForm = mk('div', { class: 'vw-addbar' }, title, url, add);
    }
    w.replaceChildren(
      mk('div', { class: 'dw-bar' }, mk('span', { class: 'dw-title' }, '🎬 Videos'),
        mk('button', { class: 'dw-x', type: 'button', onclick: closeGamesWindow }, '✕')),
      mk('div', { class: 'dw-body vw-body' }, ...list, addForm));
  };
  await paint();
  w.hidden = false;
}

// taskbar clock
let clockTimer = 0;
function tickClock() {
  const el = $('task-clock'); if (!el) return;
  const d = new Date(); let h = d.getHours(); const m = String(d.getMinutes()).padStart(2, '0');
  const ap = h < 12 ? 'AM' : 'PM'; h = h % 12 || 12;
  el.textContent = h + ':' + m + ' ' + ap;
}

// start menu
function smItem(ico, label, onClick) {
  const icoNode = typeof ico === 'string' ? mk('span', { class: 'sm-ic' }, ico)
    : (ico.classList.add('sm-ic'), ico);
  return mk('button', { class: 'sm-item', type: 'button', onclick: onClick }, icoNode, label);
}
function toggleStartMenu(force) {
  const menu = $('start-menu'); const btn = $('start-btn'); if (!menu) return;
  const open = force != null ? force : menu.hidden;
  if (open) {
    menu.replaceChildren(
      mk('div', { class: 'sm-head' }, mk('img', { src: 'assets/logo.png', alt: '' }), 'Epic Entertainment HUB'),
      mk('div', { class: 'sm-body' },
        smItem('🖥️', 'Enter the HUB', () => dismissSplash()),
        smItem('🏆', 'Leaderboards', () => { dismissSplash(); openLeaderboard(); }),
        smItem('🎰', 'Casino', () => { dismissSplash(); openCasino(); }),
        smItem('📁', 'All Games', () => { toggleStartMenu(false); openGamesWindow(); }),
        mk('div', { class: 'sm-sep' }),
        smItem(mk('img', { src: 'assets/social/discord.png', alt: '' }), 'Discord', () => openUrl(DISCORD_URL)),
        smItem(mk('img', { src: 'assets/social/youtube.png', alt: '' }), 'YouTube', () => openUrl(YT_URL)),
        mk('div', { class: 'sm-sep' }),
        smItem('⏻', 'Shut Down…', () => { toggleStartMenu(false); shutDown(); })));
    menu.hidden = false; if (btn) btn.classList.add('on');
  } else { menu.hidden = true; menu.replaceChildren(); if (btn) btn.classList.remove('on'); }
}

function shutDown() {
  const scr = $('shutdown-screen'); if (!scr) return;
  playSfx('shutdown');
  scr.replaceChildren(mk('div', {}, 'It is now safe to turn off your computer.',
    mk('span', { class: 'sd-sub' }, '(click anywhere to wake it back up)')));
  scr.hidden = false;
  const wake = () => { scr.hidden = true; scr.replaceChildren(); scr.removeEventListener('click', wake); };
  setTimeout(() => scr.addEventListener('click', wake), 700);
}

function showSplash(animate) {
  const s = $('splash'); if (!s) return;
  s.hidden = false;
  s.classList.remove('gone');
  shownIdx = splashIdx; renderSplashSub(); advanceSplash(); syncSplashEdit();
  renderDesktop();
  syncMusicUi();
  startWidgets();                  // top players, rarest loot, stock ticker
  if (animate) { s.classList.remove('booting'); void s.offsetWidth; s.classList.add('booting'); }
  if (!clockTimer) { tickClock(); clockTimer = setInterval(tickClock, 1000); }
  splashShown = true;
  syncMusic();
}

// Show the ✎ tagline editor only to Owners/Admins.
function syncSplashEdit() { const btn = $('splash-edit'); if (btn) btn.hidden = !backend.isStaff(); }

function dismissSplash() {
  const s = $('splash'); if (!s || !splashShown) return;
  splashShown = false;
  toggleStartMenu(false); closeGamesWindow(); stopWidgets();
  syncMusic();                     // hand the speakers back to the hub music
  s.classList.add('gone');
  setTimeout(() => { if (!splashShown) s.hidden = true; }, 520);
}

(() => {
  const start = $('start-btn');
  if (start) start.addEventListener('click', (e) => { e.stopPropagation(); playStartupOnce(); toggleStartMenu(); });
  document.querySelectorAll('.tray-mute[data-music-btn]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); toggleMusic(); }));
  window.addEventListener('resize', () => { if (splashShown) placeCasinoArrow(); });
  document.addEventListener('click', (e) => {
    const menu = $('start-menu');
    if (menu && !menu.hidden && !menu.contains(e.target) && !(e.target.closest && e.target.closest('#start-btn'))) toggleStartMenu(false);
  });
  const ed = $('splash-edit');
  if (ed) ed.addEventListener('click', (e) => {
    e.stopPropagation();
    dialogs.openSplashText(currentSplash || DEFAULT_SPLASH, async (text) => {
      await backend.setSplashText(text); currentSplash = text; renderSplashSub();
    });
  });
})();

/* ----------------------------- the face shop ----------------------------- */
// A department store: shelves of face "packs". Tap one, it rides to the
// counter, and a pack-opening animation reveals the face — now equipped.
let shopOpen = false;
let shopCatalog = null;          // loaded lazily from the backend
let packBusy = false;            // one opening at a time

const RARITY_FOIL = { starter: '#9aa6b2', common: '#5fae5f', uncommon: '#3f98da', rare: '#a862d8', legendary: '#e3a93a' };
const RARITY_LABEL = { starter: 'STARTER', common: 'COMMON', uncommon: 'UNCOMMON', rare: 'RARE', legendary: 'LEGENDARY' };

async function openShop() {
  if (!$('shop')) return;
  shopOpen = true; shopActive = true;
  $('shop').hidden = false;
  syncMusic();                   // Friday Theme takes over
  if (!shopCatalog) { try { shopCatalog = await backend.shopItems(); } catch (e) { shopCatalog = []; } }
  renderShop();
  const x = $('shop-close'); if (x) x.focus();
}
function closeShop() {
  shopOpen = false; shopActive = false;
  if ($('shop')) $('shop').hidden = true;
  if ($('pack-open')) { $('pack-open').hidden = true; $('pack-open').replaceChildren(); }
  packBusy = false;
  syncMusic();                   // hand the stage back to the hub beat
}

function renderShop() {
  const aisle = $('shop-aisle'), wallet = $('shop-wallet');
  if (!aisle) return;
  if (wallet) wallet.textContent = '💎 ' + (backend.me ? (backend.me.diamonds || 0).toLocaleString() : '—');
  const items = shopCatalog || [];
  const blocks = [];
  if (backend.isStaff()) {   // staff get a shelf-management toolbar
    blocks.push(mk('div', { class: 'shop-manage' },
      mk('span', {}, '🛠 Editor tools'),
      mk('button', { class: 'lb-btn', type: 'button', onclick: () => dialogs.openAddFace() }, '+ Add a face')));
  }
  if (!items.length) {
    blocks.push(mk('p', { class: 'lb-note' }, 'Shelves are being restocked…'));
  } else {
    for (let i = 0; i < items.length; i += 3) {
      const group = items.slice(i, i + 3), si = i / 3;
      blocks.push(mk('div', { class: 'shelf' },
        mk('div', { class: 'shelf-label' }, si === 0 ? 'FACE PACKS · AISLE 1' : 'AISLE ' + (si + 1)),
        mk('div', { class: 'shelf-row' }, ...group.map((it) => packEl(it))),
        mk('div', { class: 'shelf-board' })));
    }
  }
  aisle.replaceChildren(...blocks);
}

function packEl(it) {
  const owned = backend.owns(it.id);
  const equipped = backend.me && backend.me.pfp === it.id;
  const el = mk('div', {
    class: 'pack' + (owned ? ' owned' : '') + (equipped ? ' equipped' : ''),
    style: '--foil:' + (RARITY_FOIL[it.rarity] || '#999'),
    role: 'button', tabindex: '0', title: it.name,
    onclick: () => packTap(it, el),
    onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); packTap(it, el); } },
  },
    mk('div', { class: 'pack-top' }, RARITY_LABEL[it.rarity] || 'FACE'),
    mk('div', { class: 'pack-window' }, mk('img', { src: it.src || backend.pfpSrc(it.id), alt: it.name, draggable: false })),
    mk('div', { class: 'pack-name' }, it.name),
    equipped ? mk('div', { class: 'pack-price' }, 'Equipped')
      : owned ? mk('div', { class: 'pack-price' }, 'Equip')
      : mk('div', { class: 'pack-price' + (it.price ? '' : ' free') }, it.price ? '💎 ' + it.price : 'FREE'),
    equipped ? mk('div', { class: 'pack-ribbon' }, '✓ ON')
      : owned ? mk('div', { class: 'pack-ribbon' }, 'OWNED') : null,
    backend.isStaff() ? mk('div', { class: 'pack-staff' },
      mk('button', { type: 'button', title: 'Edit', onclick: (e) => { e.stopPropagation(); dialogs.openEditFace(it); } }, '✎'),
      it.id === 'classic' ? null
        : mk('button', { type: 'button', title: 'Delete', onclick: (e) => { e.stopPropagation(); deleteFaceFlow(it); } }, '🗑')) : null,
  );
  return el;
}

async function deleteFaceFlow(it) {
  const yes = await dialogs.confirmWindow('Remove "' + it.name + '" from the shop? Anyone wearing it goes back to the default face.', 'Delete');
  if (!yes) return;
  try { await backend.deletePfp(it.id); facesChanged(); toast('Removed ' + it.name + '.'); }
  catch (e) { toast(e.message || 'Could not delete that.'); }
}

// Reload the catalogue after a staff change and refresh avatars everywhere.
async function facesChanged() {
  try { shopCatalog = await backend.loadFaces(); } catch (e) { /* keep what we have */ }
  afterPfpChange();   // re-renders the shop + avatars
}

async function packTap(it, el) {
  if (packBusy) return;
  if (!backend.me) { if (backend.configured) dialogs.openAuth(); else toast('Accounts are coming soon!'); return; }
  if (backend.me.pfp === it.id) { toast(it.name + ' is already your face.'); return; }

  if (backend.owns(it.id)) {            // already own it → just equip
    packBusy = true;
    try { await backend.equipPfp(it.id); afterPfpChange(); toast('Equipped ' + it.name + '!'); }
    catch (e) { toast(e.message || 'Could not equip that.'); }
    packBusy = false;
    return;
  }
  if ((backend.me.diamonds || 0) < it.price) {   // friendly shake before hitting the server
    el.classList.remove('denied'); void el.offsetWidth; el.classList.add('denied');
    toast('Not enough 💎 — you need ' + it.price + '.');
    return;
  }

  packBusy = true;
  try {
    await backend.buyPfp(it.id);        // server deducts diamonds + equips
    if ($('shop-wallet')) $('shop-wallet').textContent = '💎 ' + (backend.me.diamonds || 0).toLocaleString();
    await runOpening(it, el);           // ride to the counter + open the pack
    afterPfpChange();
  } catch (e) {
    toast(e.message || 'Could not buy that.');
  }
  packBusy = false;
}

// Pack rides to the counter, then bursts open to reveal the face.
function runOpening(it, el) {
  return new Promise((resolve) => {
    const foilCol = RARITY_FOIL[it.rarity] || '#999';
    const r = el.getBoundingClientRect();
    const fly = mk('div', { class: 'pack-fly', style: '--foil:' + foilCol });
    fly.style.left = r.left + 'px'; fly.style.top = r.top + 'px'; fly.style.width = r.width + 'px';
    fly.appendChild(el.cloneNode(true));
    document.body.appendChild(fly);
    const counter = document.querySelector('.shop-counter');
    const cr = counter ? counter.getBoundingClientRect() : { left: innerWidth / 2, top: innerHeight - 40, width: 0, height: 0 };
    const tx = (cr.left + cr.width / 2) - (r.left + r.width / 2);
    const ty = (cr.top + cr.height / 2) - (r.top + r.height / 2);
    requestAnimationFrame(() => { fly.style.transform = `translate(${tx}px, ${ty}px) scale(0.4) rotate(12deg)`; fly.style.opacity = '0.2'; });

    setTimeout(() => {
      fly.remove();
      const stage = $('pack-open');
      const foil = mk('div', { class: 'open-foil', style: '--foil:' + foilCol });
      const glow = mk('div', { class: 'open-glow' });
      const face = mk('div', { class: 'open-face' }, mk('img', { src: it.src || backend.pfpSrc(it.id), alt: it.name, draggable: false }));
      const cap = mk('div', { class: 'open-caption' },
        mk('div', { class: 'got' }, 'You got ', mk('b', {}, it.name)),
        mk('div', { class: 'tap' }, 'tap to continue'));
      const wrap = mk('div', { class: 'open-stage' }, glow, foil, face, cap);
      stage.replaceChildren(wrap);
      stage.hidden = false;

      setTimeout(() => {
        foil.classList.add('pop'); glow.classList.add('on'); face.classList.add('reveal'); cap.classList.add('show');
        spawnConfetti(wrap);
      }, 720);

      let done = false;
      const finish = () => { if (done) return; done = true; stage.hidden = true; stage.replaceChildren(); stage.removeEventListener('click', finish); resolve(); };
      stage.addEventListener('click', finish);
      setTimeout(finish, 2600);         // auto-dismiss
    }, 640);
  });
}

function spawnConfetti(wrap) {
  const cols = ['#ffe14d', '#ff5d8f', '#4ad4ff', '#7CFC58', '#c0398a', '#fff'];
  for (let i = 0; i < 26; i++) {
    const a = Math.random() * Math.PI * 2, d = 90 + Math.random() * 150;
    const c = mk('div', { class: 'confetti' });
    c.style.background = cols[i % cols.length];
    c.style.setProperty('--dx', Math.cos(a) * d + 'px');
    c.style.setProperty('--dy', Math.sin(a) * d + 'px');
    c.style.setProperty('--rot', (Math.random() * 720 - 360) + 'deg');
    c.style.borderRadius = Math.random() < 0.5 ? '50%' : '1px';
    c.style.animation = `confetti-go ${0.7 + Math.random() * 0.5}s ease-out forwards`;
    wrap.appendChild(c);
  }
}

// After buying/equipping: refresh the avatar everywhere.
function afterPfpChange() {
  renderShop();
  if (hub) hub.rebuild();
  renderQuickList();
  syncSidebarAccount();
  if (lbOpen) renderBoardPage();
}

// Wire the shop's static controls once.
(() => {
  const close = $('shop-close'); if (close) close.addEventListener('click', closeShop);
  const bd = $('shop');
  if (bd) bd.addEventListener('click', (e) => { if (e.target === bd) closeShop(); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && shopOpen && $('pack-open') && $('pack-open').hidden) closeShop(); });
})();

/* ------------------------------- the casino ------------------------------- */
// Bet XP on slots and blackjack. Every outcome comes from the server.
let casinoOpen = false;
let casGame = 'crates';
let bet = 50;
let slotBusy = false;
let bjView = null;            // current blackjack round, or null
// Slot symbols are mini game cards pulled from Sefreneth's own games.
// Order is the payout order (index 5 = jackpot). Index 0 is the "common"
// symbol that also pays on two/one matches.
// Five Awesome-Face symbols, worst→best. idx 0 (classic) is the "cherry":
// partial matches pay. idx 4 (fire) is the jackpot. Must match hub_slots order.
const SLOT_NAMES = ['Classic', 'Deal With It', 'Red', 'Devil', 'Fire'];
const SLOT_MULT = [4, 6, 10, 20, 40];
const SLOT_SYM = ['classic', 'dealwithit', 'red', 'devil', 'fire'].map((n) => 'assets/slots/' + n + '.png');
const SLOT_COUNT = SLOT_SYM.length;
const slotImg = (i) => mk('img', { class: 'sym', src: SLOT_SYM[i], alt: SLOT_NAMES[i], draggable: false });

const casXp = () => (backend.me ? (backend.me.xp || 0) : 0);
function clampBet() {
  const mx = Math.min(backend.BET_MAX, casXp() || backend.BET_MAX);
  bet = Math.max(backend.BET_MIN, Math.min(Math.round(bet), Math.max(mx, backend.BET_MIN)));
  return bet;
}
function updateCasXp() { const e = $('cas-xp'); if (e) e.textContent = 'XP ' + casXp().toLocaleString(); }
function afterCasXp() {   // reflect a balance change everywhere
  updateCasXp(); clampBet();
  if (hub) hub.rebuild(); renderQuickList(); syncSidebarAccount(); if (lbOpen) renderBoardPage();
}

async function openCasino() {
  if (!$('casino')) return;
  casinoOpen = true;
  $('casino').hidden = false;
  document.body.classList.add('casino-open');
  await renderCasino();
  const x = $('cas-close'); if (x) x.focus();
}
function closeCasino() {
  casinoOpen = false;
  versus.teardownVersus();   // drop any realtime subscriptions
  if ($('casino')) $('casino').hidden = true;
  document.body.classList.remove('casino-open');
}

async function renderCasino() {
  updateCasXp();
  document.querySelectorAll('.cas-tab').forEach((t) => t.classList.toggle('on', t.dataset.game === casGame));
  const stage = $('cas-stage');
  if (!stage) return;
  // Crates and the market can be browsed signed-out (acting prompts a sign-in);
  // the XP games need an account first.
  if (casGame === 'crates') { await renderCrates(stage); return; }
  if (casGame === 'market') { await renderMarket(stage); return; }
  if (!backend.me) {
    stage.replaceChildren(mk('div', { class: 'cas-signin' },
      mk('p', {}, 'Pick a username to play with your XP.'),
      mk('button', { class: 'cas-btn', type: 'button', onclick: () => openAccountOrAuth() }, 'Join')));
    return;
  }
  if (casGame === 'versus') { versus.renderVersus(stage, { toast, onXp: updateCasXp, needAccount: openAccountOrAuth }); return; }
  if (casGame === 'slots') renderSlots(stage); else await renderBlackjack(stage);
}

function betControls(onChange) {
  clampBet();
  const disp = mk('span', { class: 'bet-amt' }, bet.toLocaleString());
  const set = (v) => { bet = v; clampBet(); disp.textContent = bet.toLocaleString(); if (onChange) onChange(); };
  return mk('div', { class: 'cas-bet' },
    mk('span', { class: 'bet-label' }, 'Bet'),
    mk('button', { class: 'chip', type: 'button', onclick: () => set(bet - 10) }, '−'),
    disp,
    mk('button', { class: 'chip', type: 'button', onclick: () => set(bet + 10) }, '+'),
    ...[50, 100, 500].map((v) => mk('button', { class: 'chip', type: 'button', onclick: () => set(v) }, String(v))),
    mk('button', { class: 'chip max', type: 'button', onclick: () => set(Math.min(backend.BET_MAX, casXp())) }, 'Max'));
}

/* ---- slots ---- */
function renderSlots(stage) {
  const reels = [0, 1, 2].map(() => mk('div', { class: 'reel' }, slotImg(0)));
  const setReel = (el, i) => el.replaceChildren(slotImg(i));
  const result = mk('div', { class: 'slot-result' }, 'Spin to play!');
  const spinBtn = mk('button', { class: 'cas-btn big', type: 'button' }, '🎰 SPIN');
  spinBtn.addEventListener('click', () => spin(reels, setReel, result, spinBtn, machine));

  const marquee = mk('div', { class: 'slot-marquee' },
    mk('span', { class: 'slot-bulbs' }), mk('span', { class: 'slot-name' }, 'EPIC SLOTS'), mk('span', { class: 'slot-bulbs' }));
  const window = mk('div', { class: 'slot-window' },
    mk('div', { class: 'reels' }, ...reels), mk('div', { class: 'payline' }));
  const machine = mk('div', { class: 'slot-machine' }, marquee, window, result);

  // visual paytable: each face with its 3-of-a-kind multiplier, best first
  const payRow = (i) => mk('div', { class: 'pay-row' },
    mk('img', { class: 'pay-ico', src: SLOT_SYM[i], alt: SLOT_NAMES[i], draggable: false }),
    mk('span', { class: 'pay-x3' }, '×3'),
    mk('span', { class: 'pay-mult' }, '×' + SLOT_MULT[i]));
  stage.replaceChildren(
    machine,
    betControls(),
    spinBtn,
    mk('div', { class: 'paytable' },
      mk('div', { class: 'pay-grid' }, ...[4, 3, 2, 1, 0].map(payRow)),
      mk('div', { class: 'pay-note' }, 'Match 3 to win. Two ', mk('img', { class: 'pay-inline', src: SLOT_SYM[0], alt: 'Classic' }),
        ' pay ×2 · one returns your bet.')));
}

async function spin(reels, setReel, result, btn, machine) {
  if (slotBusy) return;
  if (casXp() < bet) { toast('Not enough XP for that bet.'); return; }
  slotBusy = true; btn.disabled = true;
  if (machine) machine.classList.remove('win');
  result.textContent = 'Spinning…'; result.className = 'slot-result';
  const spinners = reels.map((r) => { r.classList.add('spinning'); return setInterval(() => setReel(r, Math.floor(Math.random() * SLOT_COUNT)), 70); });
  let res;
  try { res = await backend.slotsSpin(bet); }
  catch (e) {
    spinners.forEach(clearInterval); reels.forEach((r) => r.classList.remove('spinning'));
    result.textContent = e.message || 'Error'; result.className = 'slot-result lose'; slotBusy = false; btn.disabled = false; return;
  }
  const finals = [res.r1, res.r2, res.r3];
  await new Promise((done) => {
    let i = 0;
    const land = () => {
      clearInterval(spinners[i]);
      const el = reels[i]; el.classList.remove('spinning'); setReel(el, finals[i]);
      el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
      i += 1;
      if (i < 3) setTimeout(land, 460); else setTimeout(done, 320);
    };
    setTimeout(land, 520);
  });
  const payout = Number(res.payout) || 0;
  if (payout > 0) {
    result.textContent = '🎉 WON ' + payout.toLocaleString() + ' XP!'; result.className = 'slot-result win';
    if (machine) machine.classList.add('win');
  } else { result.textContent = '− ' + bet.toLocaleString() + ' XP'; result.className = 'slot-result lose'; }
  afterCasXp();
  slotBusy = false; btn.disabled = false;
}

/* ---- blackjack ---- */
function cardEl(c) {
  const rank = (c % 13) + 1, suit = Math.floor(c / 13), red = suit === 1 || suit === 2;
  const R = ({ 1: 'A', 11: 'J', 12: 'Q', 13: 'K' })[rank] || String(rank);
  const S = ['♠', '♥', '♦', '♣'][suit];
  return mk('div', { class: 'card' + (red ? ' red' : '') }, mk('span', { class: 'cr' }, R), mk('span', { class: 'cs' }, S));
}

async function renderBlackjack(stage) {
  const dealerCards = mk('div', { class: 'bj-hand' });
  const playerCards = mk('div', { class: 'bj-hand' });
  const dealerVal = mk('span', { class: 'bj-val' });
  const playerVal = mk('span', { class: 'bj-val' });
  const msg = mk('div', { class: 'bj-msg' }, 'Place your bet and deal.');
  const actions = mk('div', { class: 'bj-actions' });
  const ui = { dealerCards, playerCards, dealerVal, playerVal, msg, actions };
  stage.replaceChildren(
    mk('div', { class: 'bj-table' },
      mk('div', { class: 'bj-side' }, mk('div', { class: 'bj-who' }, 'Dealer ', dealerVal), dealerCards),
      mk('div', { class: 'bj-side' }, mk('div', { class: 'bj-who' }, 'You ', playerVal), playerCards),
      msg),
    betControls(),
    actions);
  // resume an in-progress hand if there is one
  try { const cur = await backend.bjCurrent(); bjView = (cur && cur.state === 'player') ? cur : null; } catch (e) { bjView = null; }
  paintBj(ui);
}

function paintBj(ui) {
  const v = bjView;
  updateCasXp();
  if (v) {
    ui.playerCards.replaceChildren(...v.player.map(cardEl));
    const dealer = v.dealer.map(cardEl);
    if (v.dealerHole) dealer.push(mk('div', { class: 'card back' }));
    ui.dealerCards.replaceChildren(...dealer);
    ui.playerVal.textContent = v.playerValue;
    ui.dealerVal.textContent = v.dealerHole ? (v.dealerValue + ' + ?') : v.dealerValue;
    if (v.state === 'done') {
      const m = ({ blackjack: 'Blackjack! 🎉', win: 'You win! 🎉', push: 'Push — bet returned.', lose: 'Dealer wins.', bust: 'Bust! 💥' })[v.result] || '';
      ui.msg.textContent = m;
      ui.msg.className = 'bj-msg ' + (['blackjack', 'win'].includes(v.result) ? 'win' : v.result === 'push' ? 'push' : 'lose');
    } else { ui.msg.textContent = 'Hit or stand?'; ui.msg.className = 'bj-msg'; }
  } else {
    ui.playerCards.replaceChildren(); ui.dealerCards.replaceChildren();
    ui.playerVal.textContent = ''; ui.dealerVal.textContent = '';
  }
  // actions
  if (!v || v.state === 'done') {
    const deal = mk('button', { class: 'cas-btn big', type: 'button' }, 'DEAL');
    deal.addEventListener('click', () => bjFlow('deal', ui, deal));
    ui.actions.replaceChildren(deal);
  } else {
    const hit = mk('button', { class: 'cas-btn', type: 'button' }, 'HIT');
    const stand = mk('button', { class: 'cas-btn', type: 'button' }, 'STAND');
    hit.addEventListener('click', () => bjFlow('hit', ui, hit, stand));
    stand.addEventListener('click', () => bjFlow('stand', ui, hit, stand));
    ui.actions.replaceChildren(hit, stand);
  }
}

async function bjFlow(action, ui, ...btns) {
  if (action === 'deal' && casXp() < bet) { toast('Not enough XP for that bet.'); return; }
  btns.forEach((b) => { b.disabled = true; });
  try {
    if (action === 'deal') bjView = await backend.bjDeal(bet);
    else if (action === 'hit') bjView = await backend.bjHit();
    else bjView = await backend.bjStand();
  } catch (e) { ui.msg.textContent = e.message || 'Error'; ui.msg.className = 'bj-msg lose'; btns.forEach((b) => { b.disabled = false; }); return; }
  afterCasXp();
  paintBj(ui);
}

/* ---- crates (CS:GO-style cases) ---- */
const cssUrl = (u) => String(u).replace(/"/g, '%22');   // safe interpolation into url("…")
const RARITY_COLOR = { common: '#b0c3d9', uncommon: '#4b69ff', rare: '#8847ff', epic: '#d32ce6', legendary: '#ffae39',
  mythic: '#ff4757', ancient: '#2ed9c3', divine: '#ffd700', celestial: '#7b9cff', godly: '#ff5de0', epoc: '#ffe14d' };
const rarName = (r) => (r === 'epoc' ? 'EPOC' : r);   // EPOC shows in full caps
let crateData = null;     // [{ crate, items }]
let crateBusy = false;

async function loadCrates() {
  const crates = await backend.listCrates();
  const withItems = await Promise.all(crates.map(async (c) => ({ crate: c, items: await backend.listCrateItems(c.id).catch(() => []) })));
  crateData = withItems;
  return crateData;
}

async function renderCrates(stage) {
  stage.replaceChildren(mk('div', { class: 'crate-loading' }, 'Loading crates…'));
  try { if (!crateData) await loadCrates(); } catch (e) { stage.replaceChildren(mk('div', { class: 'crate-loading' }, 'Could not load crates.')); return; }
  const blocks = [];
  const top = mk('div', { class: 'crate-top' },
    mk('span', { class: 'crate-head' }, 'Crates'));
  if (backend.me) top.appendChild(mk('button', { class: 'chip', type: 'button', onclick: () => openInventory() }, '🎒 Inventory'));
  if (backend.isStaff()) top.appendChild(mk('button', { class: 'th-add', type: 'button', onclick: () => dialogs.openCrateEditor(null) }, '+ New crate'));
  blocks.push(top);

  if (!crateData.length) {
    blocks.push(mk('div', { class: 'crate-empty' }, backend.isStaff() ? 'No crates yet — make one above.' : 'No crates yet. Check back soon!'));
  } else {
    blocks.push(mk('div', { class: 'crate-grid' }, ...crateData.map(({ crate, items }) => crateCard(crate, items))));
  }
  stage.replaceChildren(...blocks);
}

function crateCard(c, items) {
  const art = c.image
    ? mk('div', { class: 'crate-art', style: `background-image:url("${cssUrl(c.image)}")` })
    : mk('div', { class: 'crate-art placeholder' }, '🧰');
  // a little rarity ribbon of what's inside
  const bar = mk('div', { class: 'crate-rarities' });
  if (items.length) {
    const byR = {};
    for (const it of items) byR[it.rarity] = (byR[it.rarity] || 0) + 1;
    backend.CRATE_RARITIES.forEach((r) => { if (byR[r]) bar.appendChild(mk('span', { class: 'rar-dot', style: 'background:' + RARITY_COLOR[r], title: r + ' ×' + byR[r] })); });
  }
  const card = mk('div', { class: 'crate-card', role: 'button', tabindex: '0', title: c.name,
    onclick: () => openCrateFlow(c, items),
    onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openCrateFlow(c, items); } } },
    art,
    mk('div', { class: 'crate-name' }, c.name),
    mk('div', { class: 'crate-sub' }, items.length ? items.length + ' item' + (items.length === 1 ? '' : 's') : 'empty', bar),
    mk('div', { class: 'crate-price' }, '🔑 ' + c.price.toLocaleString() + ' XP'),
    backend.isStaff() ? mk('div', { class: 'crate-staff' },
      mk('button', { type: 'button', title: 'Items', onclick: (e) => { e.stopPropagation(); dialogs.openCrateItems(c); } }, '📦'),
      mk('button', { type: 'button', title: 'Edit', onclick: (e) => { e.stopPropagation(); dialogs.openCrateEditor(c); } }, '✎'),
      mk('button', { type: 'button', title: 'Delete', onclick: (e) => { e.stopPropagation(); deleteCrateFlow(c); } }, '🗑')) : null);
  return card;
}

async function deleteCrateFlow(c) {
  const yes = await dialogs.confirmWindow('Delete the crate "' + c.name + '" and all its items?', 'Delete');
  if (!yes) return;
  try { await backend.deleteCrate(c.id); await cratesChanged(); toast('Deleted ' + c.name + '.'); }
  catch (e) { toast(e.message || 'Could not delete that.'); }
}

async function cratesChanged() {
  try { await loadCrates(); } catch (e) { /* keep */ }
  if (casinoOpen && casGame === 'crates') renderCrates($('cas-stage'));
}

async function openCrateFlow(c, items) {
  if (crateBusy) return;
  if (!backend.me) { if (backend.configured) dialogs.openAuth(); else toast('Accounts are coming soon!'); return; }
  if (!items.length) { toast('This crate is empty — an admin needs to add items.'); return; }
  if (casXp() < c.price) { toast('Not enough XP — you need ' + c.price.toLocaleString() + '.'); return; }
  crateBusy = true;
  let res;
  try { res = await backend.openCrate(c.id); }
  catch (e) { toast(e.message || 'Could not open that.'); crateBusy = false; return; }
  afterCasXp();
  await playCrateOpen(items, res.item);
  crateBusy = false;
}

// The CS:GO reel: a long strip of items scrolls and decelerates onto the winner.
function playCrateOpen(poolItems, won) {
  return new Promise((resolve) => {
    const stage = $('crate-open');
    if (!stage) { resolve(); return; }
    const CARD = 128, GAP = 10, STEP = CARD + GAP, WIN = 60;   // winner at index 60
    const pick = () => poolItems[Math.floor(Math.random() * poolItems.length)];
    const strip = [];
    for (let i = 0; i < 72; i++) strip.push(i === WIN ? won : pick());
    const track = mk('div', { class: 'co-track' }, ...strip.map((it) => itemCard(it)));
    const viewport = mk('div', { class: 'co-viewport' }, mk('div', { class: 'co-marker' }), track);
    const caption = mk('div', { class: 'co-caption' });
    stage.replaceChildren(mk('div', { class: 'co-wrap' },
      mk('div', { class: 'co-title' }, 'Opening…'), viewport, caption));
    stage.hidden = false;

    const vw = viewport.clientWidth || stage.clientWidth || 700;
    const jitter = Math.round((Math.random() - 0.5) * (CARD * 0.6));
    const target = WIN * STEP - (vw / 2 - CARD / 2) + jitter;
    track.style.transform = 'translateX(0)';
    // start the slide on the next frame
    requestAnimationFrame(() => {
      track.style.transition = 'transform 5s cubic-bezier(0.12, 0.8, 0.12, 1)';
      track.style.transform = 'translateX(' + (-target) + 'px)';
    });

    let done = false;
    const finish = () => {
      if (done) return; done = true;
      caption.innerHTML = '';
      caption.appendChild(mk('div', { class: 'co-got' },
        'You unboxed ', mk('b', {}, won.name), ' · ', mk('span', { class: 'co-rar rar-fx rar-fx-' + won.rarity }, rarName(won.rarity))));
      caption.appendChild(mk('div', { class: 'co-tap' }, 'tap to continue'));
      caption.classList.add('show');
    };
    let t1 = 0, t2 = 0;
    const close = () => {
      clearTimeout(t1); clearTimeout(t2);   // cancel pending timers so a closed reel can't reopen/wipe a later one
      stage.hidden = true; stage.replaceChildren(); stage.removeEventListener('click', onTap); resolve();
    };
    const onTap = () => { if (done) close(); };
    stage.addEventListener('click', onTap);
    t1 = setTimeout(finish, 5200);
    t2 = setTimeout(() => { if (done) close(); }, 8000);   // auto-dismiss after the reveal
  });
}

function itemCard(it) {
  const col = RARITY_COLOR[it.rarity] || '#b0c3d9';
  const art = it.image
    ? mk('div', { class: 'item-art', style: `background-image:url("${cssUrl(it.image)}")` })
    : mk('div', { class: 'item-art placeholder' }, '🎁');
  return mk('div', { class: 'item-card', style: '--rar:' + col },
    art, mk('div', { class: 'item-name' }, it.name));
}

async function openInventory() {
  const stage = $('crate-open');
  if (!stage) return;
  const close = () => { stage.hidden = true; stage.replaceChildren(); };
  const paint = async () => {
    stage.replaceChildren(mk('div', { class: 'co-wrap' }, mk('div', { class: 'co-title' }, 'Loading your items…')));
    let inv = [];
    try { inv = await backend.listInventory(); } catch (e) { /* */ }
    const grid = inv.length
      ? mk('div', { class: 'inv-grid' }, ...inv.map((it) => mk('div', { class: 'inv-cell' },
          itemCard(it),
          mk('div', { class: 'inv-actions' },
            mk('button', { class: 'sell-btn', type: 'button', onclick: () => dialogs.openSellItem(it) }, '💰 Sell'),
            mk('button', { class: 'trash-btn', type: 'button', title: 'Trash this item', onclick: () => trashItemFlow(it, paint) }, '🗑 Trash')))))
      : mk('div', { class: 'crate-empty' }, 'No items yet — open a crate!');
    stage.replaceChildren(mk('div', { class: 'co-wrap' },
      mk('div', { class: 'co-title' }, '🎒 Your Items (' + inv.length + ')'),
      grid,
      mk('button', { class: 'cas-btn', type: 'button', onclick: close }, 'Close')));
  };
  stage.hidden = false;
  invRepaint = paint;   // so listing an item can refresh this view
  await paint();
  stage.addEventListener('click', (e) => { if (e.target === stage) close(); }, { once: true });
}
let invRepaint = null;

// Trash an item for good (owner-only; confirmed since it can't be undone).
async function trashItemFlow(it, repaint) {
  if (!confirm('Trash "' + (it.item_name || 'this item') + '"? This permanently deletes it and cannot be undone.')) return;
  try { await backend.trashItem(it.id); toast('Trashed ' + (it.item_name || 'item') + '.'); await repaint(); }
  catch (e) { toast(e.message || 'Could not trash that item'); }
}

/* ---- the Selling Hall (player market) ---- */
let marketData = null;

async function renderMarket(stage) {
  stage.replaceChildren(mk('div', { class: 'crate-loading' }, 'Loading the market…'));
  try { marketData = await backend.listMarket(); } catch (e) { stage.replaceChildren(mk('div', { class: 'crate-loading' }, 'Could not load the market.')); return; }
  const top = mk('div', { class: 'crate-top' }, mk('span', { class: 'crate-head' }, 'Selling Hall'));
  if (backend.me) top.appendChild(mk('button', { class: 'th-add', type: 'button', onclick: () => openInventory() }, '💰 Sell an item'));
  const blocks = [top];
  if (!marketData.length) {
    blocks.push(mk('div', { class: 'crate-empty' }, 'Nothing for sale right now. List something from your inventory!'));
  } else {
    blocks.push(mk('div', { class: 'market-grid' }, ...marketData.map(listingCard)));
  }
  stage.replaceChildren(...blocks);
}

function listingCard(l) {
  const col = RARITY_COLOR[l.rarity] || '#b0c3d9';
  const art = l.image
    ? mk('div', { class: 'item-art', style: `background-image:url("${cssUrl(l.image)}")` })
    : mk('div', { class: 'item-art placeholder' }, '🎁');
  const action = l.mine
    ? mk('button', { class: 'cas-btn mkt-cancel', type: 'button', onclick: () => cancelFlow(l) }, 'Cancel')
    : mk('button', { class: 'cas-btn mkt-buy', type: 'button', onclick: () => buyFlow(l) }, 'Buy');
  return mk('div', { class: 'market-card rar-card-' + l.rarity, style: '--rar:' + col },
    art,
    mk('div', { class: 'mkt-name' }, l.name),
    mk('div', { class: 'mkt-rar rar-fx rar-fx-' + l.rarity }, rarName(l.rarity)),
    mk('div', { class: 'mkt-seller' }, l.mine ? 'your listing' : 'by ' + l.seller),
    mk('div', { class: 'mkt-price' }, '💰 ' + l.price.toLocaleString() + ' XP'),
    action);
}

async function buyFlow(l) {
  if (!backend.me) { if (backend.configured) dialogs.openAuth(); else toast('Accounts are coming soon!'); return; }
  if (casXp() < l.price) { toast('Not enough XP — you need ' + l.price.toLocaleString() + '.'); return; }
  try {
    await backend.buyListing(l.id);
    afterCasXp();
    toast('Bought ' + l.name + '!');
    await marketChanged();
  } catch (e) { toast(e.message || 'Could not buy that.'); await marketChanged(); }
}
async function cancelFlow(l) {
  try { await backend.cancelListing(l.id); toast('Listing cancelled — ' + l.name + ' is back in your inventory.'); await marketChanged(); }
  catch (e) { toast(e.message || 'Could not cancel that.'); }
}

// Refresh the market view (and the catalogue cache) after a trade.
async function marketChanged() {
  if (casinoOpen && casGame === 'market') await renderMarket($('cas-stage'));
}

// Wire the casino's static controls once.
(() => {
  const close = $('cas-close'); if (close) close.addEventListener('click', closeCasino);
  document.querySelectorAll('.cas-tab').forEach((t) => t.addEventListener('click', () => {
    if (casGame === 'versus' && t.dataset.game !== 'versus') versus.teardownVersus();
    casGame = t.dataset.game; renderCasino();
  }));
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && casinoOpen) closeCasino(); });
})();


// Reload the list of HUB-added games, apply play counts, sort most-played first.
async function refreshGames() {
  let added = [], counts = {}, comments = {};
  try { [added, counts, comments] = await Promise.all([backend.listGames(), backend.listPlayCounts(), backend.listCommentCounts()]); } catch (err) { console.error('Could not load games', err); }
  allGames = [...GAMES, ...added];
  for (const g of allGames) { g.plays = counts[g.id] || 0; g.comments = comments[g.id] || 0; }
  allGames.sort((a, b) => b.plays - a.plays);   // most played rises to the top
  renderQuickList();
  if (hub) hub.rebuild();
}

async function removeGameFlow(game) {
  const yes = await dialogs.confirmWindow('Remove "' + game.title + '" from the HUB? This cannot be undone.', 'Remove');
  if (!yes) return;
  try {
    await backend.removeGame(game);
    toast(game.title + ' was removed.');
  } catch (err) {
    toast(err.message);
  }
  refreshGames();
}

// Pictures uploaded for HUB-added games, loaded once and shared by redraws.
const imageCache = new Map();
function cardImage(url, onReady) {
  let entry = imageCache.get(url);
  if (!entry) {
    entry = { img: new Image(), ok: false, waiting: [] };
    entry.img.crossOrigin = 'anonymous';   // needed to use it as a WebGL texture
    entry.img.onload = () => { entry.ok = true; entry.waiting.splice(0).forEach((fn) => fn()); };
    entry.img.src = url;
    imageCache.set(url, entry);
  }
  if (!entry.ok && onReady) entry.waiting.push(onReady);
  return entry.ok ? entry.img : null;
}

/* ------------------------------------------------------------------ */
/* Canvas drawing helpers                                              */
/* ------------------------------------------------------------------ */

function rr(g, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

// The house style: a grey Windows 95 bevel, raised or pressed in.
function bevel(g, x, y, w, h, { fill = C.silver, pressed = false, t = 2 } = {}) {
  g.fillStyle = fill;
  g.fillRect(x, y, w, h);
  const edge = (i, tl, br) => {
    g.fillStyle = tl;
    g.fillRect(x + i, y + i, w - 2 * i, t);
    g.fillRect(x + i, y + i, t, h - 2 * i);
    g.fillStyle = br;
    g.fillRect(x + i, y + h - i - t, w - 2 * i, t);
    g.fillRect(x + w - i - t, y + i, t, h - 2 * i);
  };
  if (pressed) { edge(0, '#000000', '#ffffff'); edge(t, '#808080', '#dfdfdf'); }
  else { edge(0, '#ffffff', '#000000'); edge(t, '#dfdfdf', '#808080'); }
}

function rainbow(g, x0, x1) {
  const grad = g.createLinearGradient(x0, 0, x1, 0);
  ['#FF0000', '#FF9900', '#FFFF00', '#00FF00', '#00FFFF', '#3366FF', '#FF00FF'].forEach((c, i, a) => grad.addColorStop(i / (a.length - 1), c));
  return grad;
}

// Largest font size (<= max) at which `text` fits in `width`.
function fitFont(g, text, width, max, family, min = 12, style = '') {
  let size = max;
  for (; size > min; size -= 1) {
    g.font = `${style} ${size}px ${family}`;
    if (g.measureText(text).width <= width) break;
  }
  g.font = `${style} ${size}px ${family}`;
  return size;
}

function wrapLines(g, text, width, maxLines = 99) {
  const words = text.split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
    const test = line ? line + ' ' + word : word;
    if (g.measureText(test).width > width && line) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    let last = lines[maxLines - 1];
    while (last && g.measureText(last + '…').width > width) last = last.slice(0, -1);
    lines[maxLines - 1] = last.trimEnd() + '…';
  }
  return lines;
}

function drawLines(g, lines, x, y, lineHeight) {
  lines.forEach((l, i) => g.fillText(l, x, y + i * lineHeight));
  return y + lines.length * lineHeight;
}

/* ---------- card artwork ---------- */

function artTaco(g, w, h) {
  g.fillStyle = '#FF9F1C';
  g.fillRect(0, 0, w, h);
  const cx = w / 2, cy = h * 0.5;
  g.fillStyle = '#FFBB45';
  for (let i = 0; i < 12; i += 2) {
    g.beginPath();
    g.moveTo(cx, cy);
    g.arc(cx, cy, w, (i * Math.PI) / 6, ((i + 1) * Math.PI) / 6);
    g.closePath();
    g.fill();
  }
  const r = Math.min(w * 0.3, h * 0.46), top = h * 0.42;
  g.lineWidth = 4;
  g.strokeStyle = C.ink;
  const blob = (x, y, rad, color) => {
    g.beginPath();
    g.arc(x, y, rad, 0, Math.PI * 2);
    g.fillStyle = color;
    g.fill();
    g.stroke();
  };
  for (let i = 0; i < 6; i++) blob(cx - r * 0.8 + i * r * 0.32, top - 4 - (i % 2) * 7, r * 0.2, '#5BBF4A');
  blob(cx - r * 0.5, top + 1, r * 0.13, '#E23D28');
  blob(cx + r * 0.1, top - 1, r * 0.13, '#E23D28');
  blob(cx + r * 0.58, top + 2, r * 0.12, '#7A4A21');
  g.beginPath();
  g.arc(cx, top, r, 0, Math.PI);
  g.closePath();
  g.fillStyle = '#F6C453';
  g.fill();
  g.lineWidth = 5;
  g.stroke();
  g.fillStyle = '#D9A032';
  [[-0.45, 0.3], [0.1, 0.55], [0.5, 0.25], [-0.1, 0.2]].forEach(([dx, dy]) => {
    g.beginPath();
    g.arc(cx + dx * r, top + dy * r, 4, 0, Math.PI * 2);
    g.fill();
  });
}

function artBlocks(g, w, h) {
  g.fillStyle = '#3A86FF';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(255,255,255,.18)';
  g.lineWidth = 1;
  for (let x = 0; x < w; x += 24) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
  for (let y = 0; y < h; y += 24) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
  g.fillStyle = '#1B4FBF';
  g.fillRect(0, h - 26, w, 26);
  g.strokeStyle = C.ink;
  g.lineWidth = 4;
  g.beginPath(); g.moveTo(0, h - 26); g.lineTo(w, h - 26); g.stroke();
  const box = (x, y, s, rot, color) => {
    g.save();
    g.translate(x, y);
    g.rotate(rot);
    g.fillStyle = color;
    g.fillRect(-s / 2, -s / 2, s, s);
    g.strokeRect(-s / 2, -s / 2, s, s);
    g.restore();
  };
  box(w * 0.3, h - 26 - 29, 58, 0, C.yellow);
  box(w * 0.47, h - 26 - 24, 48, 0, C.cream);
  box(w * 0.39, h - 26 - 80, 46, 0.12, C.pink);
  box(w * 0.72, h * 0.36, 44, 0.6, C.yellow);
  g.beginPath();
  g.arc(w * 0.6, h * 0.56, 22, 0, Math.PI * 2);
  g.fillStyle = C.maroon;
  g.fill();
  g.stroke();
  g.lineWidth = 3;
  g.strokeStyle = '#fff';
  [[0.78, 0.2], [0.84, 0.28], [0.86, 0.4]].forEach(([x, y]) => {
    g.beginPath(); g.moveTo(w * x, h * y); g.lineTo(w * x + 16, h * y - 8); g.stroke();
  });
}

function artDice(g, w, h) {
  g.fillStyle = '#1c0710';
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#35101f';
  for (let y = 0; y < h; y += 6) for (let x = (y / 6) % 2 ? 6 : 0; x < w; x += 12) g.fillRect(x, y, 6, 6);
  // elevator doors
  const dw = w * 0.34, dh = h * 0.78, dx = w / 2 - dw / 2, dy = h - dh;
  g.fillStyle = '#0c0307';
  g.fillRect(dx - 8, dy - 8, dw + 16, dh + 8);
  g.fillStyle = '#5b1a2c';
  g.fillRect(dx, dy, dw / 2 - 2, dh);
  g.fillRect(dx + dw / 2 + 2, dy, dw / 2 - 2, dh);
  g.fillStyle = C.yellow;
  g.fillRect(w / 2 - 14, dy - 22, 28, 9);
  // dice
  const die = (x, y, s, rot, pips) => {
    g.save();
    g.translate(x, y);
    g.rotate(rot);
    g.fillStyle = '#C1121F';
    g.strokeStyle = C.cream;
    g.lineWidth = 4;
    g.fillRect(-s / 2, -s / 2, s, s);
    g.strokeRect(-s / 2, -s / 2, s, s);
    g.fillStyle = C.cream;
    pips.forEach(([px, py]) => g.fillRect(px * s * 0.27 - 4, py * s * 0.27 - 4, 8, 8));
    g.restore();
  };
  die(w * 0.2, h * 0.66, 56, -0.25, [[-1, -1], [0, 0], [1, 1]]);
  die(w * 0.82, h * 0.58, 48, 0.35, [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0]]);
  g.fillStyle = 'rgba(0,0,0,.22)';
  for (let y = 0; y < h; y += 4) g.fillRect(0, y, w, 2);
}

function artFallback(g, w, h, game) {
  g.fillStyle = game.accent || C.maroon;
  g.fillRect(0, 0, w, h);
  g.font = `bold ${h * 0.7}px ${TIMES}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = 6;
  g.strokeStyle = C.ink;
  g.fillStyle = C.cream;
  const letter = (game.title || '?').charAt(0).toUpperCase();
  g.strokeText(letter, w / 2, h / 2);
  g.fillText(letter, w / 2, h / 2);
}

function artCity(g, w, h) {
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#2B1055');
  sky.addColorStop(0.7, '#FF5E3A');
  sky.addColorStop(1, '#FFB347');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#FFE066';
  g.beginPath();
  g.arc(w * 0.78, h * 0.5, 30, 0, Math.PI * 2);
  g.fill();
  const road = h - 34;
  const towers = [[0.02, 0.5], [0.14, 0.72], [0.27, 0.42], [0.4, 0.8], [0.55, 0.55], [0.68, 0.66], [0.84, 0.46]];
  towers.forEach(([x, tall], i) => {
    const bw = w * 0.13, bh = road * tall, bx = w * x, by = road - bh;
    g.fillStyle = i % 2 ? '#1a1033' : '#241747';
    g.fillRect(bx, by, bw, bh);
    g.fillStyle = '#FFE066';
    for (let wy = by + 9; wy < road - 12; wy += 15) {
      for (let wx = bx + 7; wx < bx + bw - 9; wx += 13) {
        if (Math.floor(wx * 7 + wy * 13 + i) % 5 > 1) g.fillRect(wx, wy, 6, 8);
      }
    }
  });
  g.fillStyle = '#2a2a2e';
  g.fillRect(0, road, w, h - road);
  g.fillStyle = '#FFE066';
  for (let x = 6; x < w; x += 42) g.fillRect(x, road + 15, 22, 4);
  // getaway car
  const cx = w * 0.3, cy = road + 8;
  g.fillStyle = '#E01B24';
  g.fillRect(cx, cy - 12, 78, 16);
  g.fillRect(cx + 16, cy - 26, 40, 16);
  g.fillStyle = '#9BE7FF';
  g.fillRect(cx + 21, cy - 22, 13, 9);
  g.fillRect(cx + 38, cy - 22, 13, 9);
  g.fillStyle = '#000';
  [cx + 17, cx + 60].forEach((x) => { g.beginPath(); g.arc(x, cy + 5, 9, 0, Math.PI * 2); g.fill(); });
  g.fillStyle = '#fff';
  for (let i = 0; i < 3; i++) g.fillRect(cx - 14 - i * 14, cy - 8 + i * 5, 9, 3);
}

const ART = { taco: artTaco, blocks: artBlocks, city: artCity, dice: artDice };

/* ------------------------------------------------------------------ */
/* three.js scene                                                      */
/* ------------------------------------------------------------------ */

let hub = null;      // set once the 3D interface is running
let lastTime = 0;
let tick = () => {};

function startHub(logoImage, doorImage) {
  const canvas = $('stage');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  const maxAniso = renderer.capabilities.getMaxAnisotropy();

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(C.bg);
  const camera = new THREE.PerspectiveCamera(FOV, 1, 10, 5000);

  const page = new THREE.Group();   // scrolls
  const hud = new THREE.Group();    // fixed nav bar
  scene.add(page, hud);

  const logoTex = new THREE.Texture(logoImage);
  logoTex.colorSpace = THREE.SRGBColorSpace;
  logoTex.anisotropy = maxAniso;
  logoTex.needsUpdate = true;

  let doorTex = null;
  if (doorImage) {
    doorTex = new THREE.Texture(doorImage);
    doorTex.colorSpace = THREE.SRGBColorSpace;
    doorTex.anisotropy = maxAniso;
    doorTex.needsUpdate = true;
  }

  let W = 0, H = 0, total = 0, maxScroll = 0;
  let cLeft = 0, cTop = 0;   // canvas box offset in the viewport (sidebar pushes it right)
  let scroll = 0, scrollTarget = 0;
  const anchors = { top: 0, games: 0, board: 0 };
  let interactives = [];
  let updaters = [];
  let hovered = null;
  let logoClicks = 0;
  const pointer = { x: 0, y: 0, nx: 0, ny: 0, inside: false };

  /* ---------- building blocks ---------- */

  function panel(w, h, draw, order = 10) {
    const scale = 2;
    const cv = document.createElement('canvas');
    cv.width = Math.ceil(w * scale);
    cv.height = Math.ceil(h * scale);
    const g = cv.getContext('2d');
    g.scale(scale, scale);
    draw(g, w, h);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false }),
    );
    mesh.renderOrder = order;
    mesh.userData.redraw = (fn) => {
      g.clearRect(0, 0, w, h);
      fn(g, w, h);
      tex.needsUpdate = true;
    };
    return mesh;
  }

  // Position a mesh by its centre x and top edge, website-style.
  function place(mesh, cx, top, h, z = 0) {
    mesh.position.set(cx, -(top + h / 2), z);
    return mesh;
  }

  function interactive(mesh, zone, onClick, onHover) {
    interactives.push({ mesh, zone, onClick, onHover });
  }

  // A grey Windows 95 push button; it presses in while hovered.
  function button(label, w, h, { size = 14, down = false } = {}) {
    const draw = (hover) => (g) => {
      const pressed = hover || down;
      bevel(g, 0, 0, w, h, { pressed });
      fitFont(g, label, w - 12, size, SANS, 10, 'bold');
      g.fillStyle = C.ink;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const off = pressed ? 1 : 0;
      g.fillText(label, w / 2 + off, h / 2 + 1 + off);
    };
    const mesh = panel(w, h, draw(false));
    mesh.userData.setHover = (on) => mesh.userData.redraw(draw(on));
    return mesh;
  }

  function flat(w, h, color, order) {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true }),
    );
    mesh.renderOrder = order;
    return mesh;
  }

  function disposeGroup(group) {
    group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of mats) {
        if (m.map && m.map !== logoTex) m.map.dispose();
        m.dispose();
      }
    });
    group.clear();
  }

  /* ---------- sections ---------- */

  function buildNav(cw, wide) {
    // Silver toolbar with a raised bottom edge.
    const bar = flat(W * 3, NAV_H, C.silver, 100);
    const hi = flat(W * 3, 2, '#ffffff', 101);
    hi.position.y = NAV_H / 2 - 1;
    const lo = flat(W * 3, 2, '#808080', 101);
    lo.position.y = -NAV_H / 2 + 3;
    const edge = flat(W * 3, 2, '#000000', 101);
    edge.position.y = -NAV_H / 2 + 1;
    hud.add(bar, hi, lo, edge);

    const left = -cw / 2;
    const logo = new THREE.Mesh(
      new THREE.PlaneGeometry(36, 36),
      new THREE.MeshBasicMaterial({ map: logoTex, transparent: true, depthTest: false }),
    );
    logo.renderOrder = 102;
    logo.position.set(left + 18, 0, 0);
    hud.add(logo);

    const full = W >= 620;
    const bw = full ? 270 : 92;
    const brand = panel(bw, 40, (g, w, h) => {
      g.font = `italic bold 21px ${TIMES}`;
      g.textBaseline = 'middle';
      const head = full ? 'Epic Entertainment ' : 'EE ';
      g.fillStyle = C.navy;
      g.fillText(head, 0, h / 2 + 1);
      g.fillStyle = '#CC0000';
      g.fillText('HUB', g.measureText(head).width, h / 2 + 1);
    }, 102);
    brand.position.set(left + 46 + bw / 2, 0, 0);
    hud.add(brand);
    // The logo + name act as the "home" link.
    const home = new THREE.Mesh(
      new THREE.PlaneGeometry(46 + bw, 44),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    home.position.set(left + (46 + bw) / 2, 0, 0);
    hud.add(home);
    interactive(home, 'hud', () => scrollTo(anchors.top));
    // The page links and music switch now live in the left sidebar.
  }

  function buildHero(y, cw, wide) {
    const heroH = wide ? clamp(H * 0.72, 460, 620) : 0;
    const R = wide ? clamp(cw * 0.15, 110, 165) : 92;

    // The logo, as a chunky spinning coin.
    const coin = new THREE.Group();
    const faceMat = new THREE.MeshBasicMaterial({ map: logoTex });
    const edgeMat = new THREE.MeshBasicMaterial({ color: 0x222222 });
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(R, R, R * 0.16, 72), [edgeMat, faceMat, faceMat]);
    disc.rotation.x = Math.PI / 2;
    disc.rotation.y = Math.PI / 2;
    coin.add(disc);

    let tw, th, textCx, textTop, coinX, coinY, align;
    if (wide) {
      tw = cw - (2 * R + 90);
      th = 262;
      align = 'left';
      const blockH = th + 64;
      textTop = y + (heroH - blockH) / 2;
      textCx = cw / 2 - tw / 2;
      coinX = -cw / 2 + R + 14;
      coinY = -(y + heroH / 2);
    } else {
      tw = cw;
      th = 290;
      align = 'center';
      coinX = 0;
      coinY = -(y + 44 + R);
      textTop = y + 44 + 2 * R + 30;
      textCx = 0;
    }
    coin.position.set(coinX, coinY, 0);
    page.add(coin);

    let spin = 0, spinFrom = 0, spinT = 1;
    updaters.push((t, dt) => {
      const idleY = REDUCED ? 0 : Math.sin(t * 0.9) * 0.3;
      const idleX = REDUCED ? 0 : Math.sin(t * 0.7) * 0.08;
      if (spinT < 1) {
        spinT = Math.min(1, spinT + dt / 0.9);
        spin = spinFrom + (1 - Math.pow(1 - spinT, 3)) * Math.PI * 2;
      }
      coin.rotation.y = idleY + spin + pointer.nx * 0.35;
      coin.rotation.x = idleX - pointer.ny * 0.25;
      coin.position.y = coinY + (REDUCED ? 0 : Math.sin(t * 1.3) * 8);
    });
    interactive(disc, 'page', () => {
      if (spinT >= 1) { spinFrom = spin; spinT = REDUCED ? 1 : 0; }
      if (++logoClicks >= 5) { logoClicks = 0; openGame(SECRET_GAME); return; }
      toast('Awesome!!!');
    });

    // Blinking "NEW!" starburst pinned to the logo.
    const burst = panel(104, 104, (g, w, h) => {
      g.translate(w / 2, h / 2);
      g.beginPath();
      for (let i = 0; i < 28; i++) {
        const rad = i % 2 ? 34 : 50;
        const a = (i / 28) * Math.PI * 2;
        g.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
      }
      g.closePath();
      g.fillStyle = '#FF0000';
      g.fill();
      g.lineWidth = 2;
      g.strokeStyle = C.yellow;
      g.stroke();
      g.rotate(-0.25);
      g.font = `bold 22px ${COMIC}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = C.yellow;
      g.fillText('NEW!', 0, 1);
    }, 12);
    burst.position.set(coinX + R * 0.78, coinY + R * 0.78, 40);
    page.add(burst);
    if (!REDUCED) updaters.push((t) => { burst.visible = t % 1.4 < 1; });

    const text = panel(tw, th, (g, w) => {
      const ax = align === 'left' ? 0 : w / 2;
      g.textAlign = align;
      g.textBaseline = 'alphabetic';

      const hello = '~*~ Welcome to the official homepage of ~*~';
      fitFont(g, hello, w - 4, 17, COMIC, 10, 'bold');
      g.fillStyle = C.yellow;
      g.fillText(hello, ax, 20);

      // Rainbow WordArt-style title
      const title = 'EPIC ENTERTAINMENT';
      const size = fitFont(g, title, w - 14, 70, TIMES, 22, 'italic bold');
      const by = 36 + size;
      const tW = g.measureText(title).width;
      const x0 = align === 'left' ? 0 : (w - tW) / 2;
      g.fillStyle = '#0000CC';
      g.fillText(title, ax + 4, by + 4);
      g.fillStyle = rainbow(g, x0, x0 + tW);
      g.fillText(title, ax, by);

      // Second row: "LLC" struck out, then HUB.
      const row = clamp(size * 0.95, 44, 64);
      g.font = `bold ${row * 0.7}px ${TIMES}`;
      const llcW = g.measureText('LLC').width;
      g.font = `bold ${row}px ${COMIC}`;
      const hubW = g.measureText('HUB').width;
      const rowW = llcW + 18 + hubW;
      let x = align === 'left' ? 0 : (w - rowW) / 2;
      const base = by + 16 + row * 0.86;
      g.textAlign = 'left';
      g.font = `bold ${row * 0.7}px ${TIMES}`;
      g.fillStyle = '#909090';
      g.fillText('LLC', x, base);
      g.fillStyle = '#FF0000';
      g.fillRect(x - 4, base - row * 0.26, llcW + 8, 4);
      x += llcW + 18;
      g.font = `bold ${row}px ${COMIC}`;
      g.fillStyle = C.magenta;
      g.fillText('HUB', x + 3, base + 3);
      g.fillStyle = C.lime;
      g.fillText('HUB', x, base);

      g.textAlign = align;
      g.font = `19px ${TIMES}`;
      g.fillStyle = '#ffffff';
      const lines = wrapLines(g, 'Awesome epic tuff games right here folks yes yes! Pick one and play it right here. ' + (backend.configured ? 'Sign up for a profile and a rank!' : 'Profiles, ranks and community-made games are coming soon.'), Math.min(w, 560), 4);
      drawLines(g, lines, ax, base + 44, 25);
    });
    place(text, textCx, textTop, th);
    page.add(text);

    const cta = button('Click here to PLAY!', 220, 46, { size: 17 });
    const ctaTop = textTop + th + 10;
    place(cta, wide ? textCx - tw / 2 + 110 : 0, ctaTop, 46);
    page.add(cta);
    interactive(cta, 'page', () => scrollTo(anchors.games), (on) => cta.userData.setHover(on));

    return wide ? y + heroH : ctaTop + 46 + 40;
  }

  // A real scrolling marquee: one strip of text, repeated and slid sideways.
  function buildMarquee(y, cw) {
    const message = `*** WELCOME TO EPIC ENTERTAINMENT HUB ***  ${allGames.length} GAMES ONLINE  ***  ${backend.configured ? 'SIGN UP TODAY - IT IS FREE' : 'SIGN-INS COMING SOON'}  ***  THANKS FOR STOPPING BY!  `;
    const probe = document.createElement('canvas').getContext('2d');
    probe.font = `bold 17px ${COMIC}`;
    const textW = Math.ceil(probe.measureText(message).width);
    const h = 32;
    const strip = panel(textW, h, (g, w, ph) => {
      g.fillStyle = C.navy;
      g.fillRect(0, 0, w, ph);
      g.font = `bold 17px ${COMIC}`;
      g.textBaseline = 'middle';
      g.fillStyle = C.yellow;
      g.fillText(message, 0, ph / 2 + 1);
    });
    strip.geometry.dispose();
    strip.geometry = new THREE.PlaneGeometry(cw, h);
    const tex = strip.material.map;
    tex.wrapS = THREE.RepeatWrapping;
    tex.repeat.set(cw / textW, 1);
    place(strip, 0, y, h);
    page.add(strip);
    if (!REDUCED) updaters.push((t, dt) => { tex.offset.x = (tex.offset.x + (dt * 70) / textW) % 1; });
    return y + h;
  }

  // The classic rainbow horizontal rule.
  function buildRule(y, cw) {
    const rule = panel(cw, 6, (g, w, h) => {
      g.fillStyle = rainbow(g, 0, w);
      g.fillRect(0, 0, w, h);
    });
    place(rule, 0, y, 6);
    page.add(rule);
    return y + 6;
  }

  function buildGames(y, cw) {
    const head = panel(cw, 84, (g) => {
      g.textBaseline = 'alphabetic';
      g.font = `bold 34px ${COMIC}`;
      const label = 'Playable Games';
      g.fillStyle = C.magenta;
      g.fillText(label, 3, 39);
      g.fillStyle = C.yellow;
      g.fillText(label, 0, 36);
      const tw = g.measureText(label).width;
      g.font = `bold 22px ${TIMES}`;
      g.fillStyle = C.cyan;
      g.fillText(`(${allGames.length})`, tw + 12, 36);
      g.font = `italic 18px ${TIMES}`;
      g.fillStyle = '#ffffff';
      g.fillText('Embedded right here - pick one and go!', 0, 68);
    });
    place(head, 0, y, 84);
    page.add(head);
    y += 84 + 22;

    // Owners and Admins get an "add a game" button next to the heading.
    if (backend.isStaff()) {
      const add = button('+ Add a game…', 150, 36);
      if (cw >= 560) place(add, cw / 2 - 75, y - 84 - 22 + 4, 36);
      else { place(add, -cw / 2 + 75, y - 10, 36); y += 44; }
      page.add(add);
      interactive(add, 'page', () => dialogs.openAddGame(), (on) => add.userData.setHover(on));
    }

    const gap = 30;
    const cardW = Math.min(336, cw);
    const cardH = 424;
    const cols = clamp(Math.floor((cw + gap) / (cardW + gap)), 1, 3);
    const rowW = (n) => n * cardW + (n - 1) * gap;

    allGames.forEach((game, i) => {
      const col = i % cols, row = Math.floor(i / cols);
      const inRow = Math.min(cols, allGames.length - row * cols);
      const x0 = cols > 1 && cw >= rowW(cols) ? -cw / 2 : -rowW(inRow) / 2;
      const stretch = cols > 1 ? (cw - rowW(cols)) / (cols - 1) : 0;
      const cx = x0 + cardW / 2 + col * (cardW + gap + stretch);
      const top = y + row * (cardH + gap);

      const draw = (hover) => (g, w, h) => drawCard(g, w, h, game, hover);
      const card = panel(cardW, cardH, draw(false));
      place(card, cx, top, cardH);
      page.add(card);

      if (game.image) cardImage(game.image, () => { if (card.parent) card.userData.redraw(draw(Boolean(card.userData.hover))); });

      const baseY = card.position.y;
      const target = { rx: 0, ry: 0, z: 0, s: 1 };
      updaters.push((t, dt) => {
        const k = REDUCED ? 1 : 1 - Math.pow(0.0005, dt);
        card.rotation.x += (target.rx - card.rotation.x) * k;
        card.rotation.y += (target.ry - card.rotation.y) * k;
        card.position.z += (target.z - card.position.z) * k;
        const s = card.scale.x + (target.s - card.scale.x) * k;
        card.scale.setScalar(s);
        card.position.y = baseY + (REDUCED ? 0 : Math.sin(t * 1.1 + i * 1.7) * 3);
      });
      interactive(card, 'page', (hit) => {
        if (hit && hit.uv) {
          const px = hit.uv.x * cardW, py = (1 - hit.uv.y) * cardH;
          if (py < 34) {
            // comment pill (everyone): opens this game's comments
            if (backend.configured && px >= cardW - 136 && px <= cardW - 90) return dialogs.openComments(game);
            // staff title-bar buttons: ✎ edits, × removes a HUB-added game
            if (game.removable && backend.isStaff()) {
              if (px > cardW - 42) return removeGameFlow(game);
              if (px > cardW - 66) return dialogs.openEditGame(game);
            }
          }
        }
        openGame(game);
      }, (on, hit) => {
        if (on && hit && hit.uv && !REDUCED) {
          target.ry = (hit.uv.x - 0.5) * 0.3;
          target.rx = (hit.uv.y - 0.5) * 0.22;
        } else {
          target.rx = target.ry = 0;
        }
        target.z = on ? 36 : 0;
        target.s = on ? 1.03 : 1;
        card.renderOrder = on ? 20 : 10;
        if (card.userData.hover !== on) {
          card.userData.hover = on;
          card.userData.redraw(draw(on));
        }
      });
    });
    const rows = Math.ceil(allGames.length / cols);
    return y + rows * cardH + (rows - 1) * gap;
  }

  // Each game is a little Windows 95 window.
  function drawCard(g, w, h, game, hover) {
    const bw = w - 8, bh = h - 8, artH = 168;
    g.fillStyle = hover ? C.yellow : 'rgba(0,0,0,.65)';
    g.fillRect(8, 8, bw, bh);
    bevel(g, 0, 0, bw, bh);

    // title bar
    const bar = g.createLinearGradient(6, 0, bw - 6, 0);
    bar.addColorStop(0, C.navy);
    bar.addColorStop(1, '#1084D0');
    g.fillStyle = bar;
    g.fillRect(6, 6, bw - 12, 26);
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillStyle = '#ffffff';
    fitFont(g, game.title + '.exe', bw - 156, 14, SANS, 10, 'bold');
    g.fillText(game.title + '.exe', 12, 20);
    const staffCtl = game.removable && backend.isStaff();   // edit + close buttons for staff
    ['_', staffCtl ? '✎' : '□', '×'].forEach((glyph, i) => {
      const bx = bw - 10 - (3 - i) * 22 + (i === 2 ? 2 : 0), by = 9;
      bevel(g, bx, by, 20, 20, { t: 1 });
      g.fillStyle = (i === 2 && staffCtl) ? '#C00000' : (i === 1 && staffCtl) ? '#000080' : C.ink;
      g.font = `bold 13px ${SANS}`;
      g.textAlign = 'center';
      g.fillText(glyph, bx + 10, by + (glyph === '_' ? 7 : 11));
    });
    // comment pill (everyone): shows this game's comment count, opens its thread
    if (backend.configured) {
      const pillW = 46, pillX = bw - 10 - 3 * 22 - 6 - pillW, pillY = 9;
      bevel(g, pillX, pillY, pillW, 20, { t: 1 });
      g.fillStyle = C.ink;
      g.font = `bold 12px ${SANS}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('💬 ' + (game.comments || 0), pillX + pillW / 2, pillY + 11);
      g.textBaseline = 'alphabetic';
    }

    // artwork in a sunken frame, drawn chunky like an old GIF
    const ax = 12, ay = 40, aw = bw - 24;
    bevel(g, ax, ay, aw, artH, { pressed: true, fill: '#000' });
    const pic = game.image ? cardImage(game.image) : null;
    if (pic) {
      // uploaded picture, cropped to fill the frame
      const fw = aw - 8, fh = artH - 8;
      const scale = Math.max(fw / pic.naturalWidth, fh / pic.naturalHeight);
      const sw = fw / scale, sh = fh / scale;
      g.drawImage(pic, (pic.naturalWidth - sw) / 2, (pic.naturalHeight - sh) / 2, sw, sh, ax + 4, ay + 4, fw, fh);
    } else {
    const px = 3;
    const small = document.createElement('canvas');
    small.width = Math.round((aw - 8) / px);
    small.height = Math.round((artH - 8) / px);
    const sg = small.getContext('2d');
    sg.scale(1 / px, 1 / px);
    (ART[game.art] || artFallback)(sg, aw - 8, artH - 8, game);
    g.imageSmoothingEnabled = false;
    g.drawImage(small, ax + 4, ay + 4, aw - 8, artH - 8);
    g.imageSmoothingEnabled = true;
    }

    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    g.fillStyle = C.ink;
    fitFont(g, game.title, bw - 32, 27, TIMES, 16, 'bold');
    g.fillText(game.title, 16, ay + artH + 36);

    g.font = `17px ${TIMES}`;
    const lines = wrapLines(g, game.description || '', bw - 32, 3);
    drawLines(g, lines, 16, ay + artH + 62, 21);

    // play count, right-aligned on the tags row
    const plays = game.plays || 0;
    g.textAlign = 'right';
    g.font = `bold 14px ${SANS}`;
    g.fillStyle = '#1f6b2a';
    const playLabel = '▶ ' + plays.toLocaleString() + (plays === 1 ? ' play' : ' plays');
    g.fillText(playLabel, bw - 16, ay + artH + 132);
    const playW = g.measureText(playLabel).width;

    // tags, styled as old-school links
    let tx = 16;
    const ty = ay + artH + 134;
    g.textAlign = 'left';
    g.font = `15px ${TIMES}`;
    for (const tag of (game.tags || []).slice(0, 3)) {
      const tw = g.measureText(tag).width;
      if (tx + tw > bw - 24 - playW) break;
      g.fillStyle = C.link;
      g.fillText(tag, tx, ty);
      g.fillRect(tx, ty + 2, tw, 1);
      tx += tw + 14;
    }

    // play button
    const bx = 16, by = bh - 60, bwid = bw - 32, bhgt = 42;
    bevel(g, bx, by, bwid, bhgt, { pressed: hover });
    const off = hover ? 1 : 0;
    g.fillStyle = C.ink;
    g.font = `bold 18px ${SANS}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const label = 'PLAY';
    const lw = g.measureText(label).width;
    g.fillText(label, bx + bwid / 2 - 10 + off, by + bhgt / 2 + 1 + off);
    g.beginPath();
    const tx2 = bx + bwid / 2 + lw / 2 - 2 + off, ty2 = by + bhgt / 2 + off;
    g.moveTo(tx2, ty2 - 8);
    g.lineTo(tx2 + 13, ty2);
    g.lineTo(tx2, ty2 + 8);
    g.closePath();
    g.fill();
  }

  // Places a row of buttons, wrapping to new rows when they don't fit.
  function buttonRow(specs, y, cw, wide) {
    const gap = 12;
    const fits = wide && specs.reduce((s, b) => s + b.w + gap, -gap) <= cw;
    if (fits) {
      const totalW = specs.reduce((s, b) => s + b.w + gap, -gap);
      let bx = -totalW / 2;
      for (const b of specs) {
        const mesh = button(b.label, b.w, 40, { size: 14, down: b.down });
        place(mesh, bx + b.w / 2, y, 40);
        page.add(mesh);
        interactive(mesh, 'page', b.act, (on) => mesh.userData.setHover(on));
        bx += b.w + gap;
      }
      return y + 40;
    }
    // stacked, one per row
    const w = Math.min(320, cw);
    for (const b of specs) {
      const mesh = button(b.label, w, 42, { size: 15, down: b.down });
      place(mesh, 0, y, 42);
      page.add(mesh);
      interactive(mesh, 'page', b.act, (on) => mesh.userData.setHover(on));
      y += 42 + 10;
    }
    return y - 10;
  }

  function buildLeaderboard(y, cw, wide) {
    // The full rankings live on their own page now (openLeaderboard). Here we
    // just tease it and keep the quick actions (daily reward, join).
    const head = panel(cw, 84, (g) => {
      g.textBaseline = 'alphabetic';
      g.font = `bold 34px ${COMIC}`;
      g.fillStyle = C.magenta; g.fillText('Leaderboards', 3, 39);
      g.fillStyle = C.yellow;  g.fillText('Leaderboards', 0, 36);
      g.font = `italic 18px ${TIMES}`;
      g.fillStyle = '#ffffff';
      g.fillText('XP for playing, diamonds from daily rewards, Epic Points from the clicker — see where you rank!', 0, 68);
    });
    place(head, 0, y, 84); page.add(head);
    y += 84 + 16;

    // the one button that opens the standalone page
    y = buttonRow([{ label: '🏆 Open the Leaderboards', w: wide ? 320 : 280, act: () => openLeaderboard() }], y, cw, wide);
    y += 4;

    // your stats + quick actions
    if (backend.configured && backend.me) {
      const me = backend.me;
      const stats = [
        (me.xp || 0).toLocaleString() + ' XP',
        (me.diamonds || 0).toLocaleString() + ' diamonds',
        (me.streak || 0) + ' day streak',
      ].join('   •   ');
      const stripH = wide ? 46 : 58;
      const strip = panel(Math.min(cw, 720), stripH, (g, w, ph) => {
        bevel(g, 0, 0, w, ph, { fill: C.navy });
        g.textBaseline = 'middle';
        if (wide) {
          // username on the left, stats on the right (shrunk to fit the gap)
          g.textAlign = 'left';
          g.font = `bold 16px ${SANS}`; g.fillStyle = C.yellow;
          g.fillText(me.username, 14, ph / 2);
          const used = g.measureText(me.username).width;
          g.textAlign = 'right'; g.fillStyle = '#fff';
          fitFont(g, stats, w - 36 - used, 15, SANS, 11);
          g.fillText(stats, w - 14, ph / 2);
        } else {
          // two lines: username above, stats below (shrunk to fit the width)
          g.textAlign = 'left';
          g.font = `bold 15px ${SANS}`; g.fillStyle = C.yellow;
          g.fillText(me.username, 12, 18);
          g.fillStyle = '#fff';
          fitFont(g, stats, w - 24, 14, SANS, 10);
          g.fillText(stats, 12, 40);
        }
      });
      place(strip, 0, y, stripH); page.add(strip);
      y += stripH + 12;

      const avail = backend.dailyAvailable();
      const specs = [{
        label: avail ? 'Claim daily reward!' : 'Daily reward claimed',
        w: 210, down: !avail,
        act: avail ? claimDailyFlow : () => toast('Already claimed today — come back tomorrow!'),
      }];
      if (backend.isStaff()) specs.push({ label: '+ Add a game', w: 150, act: () => dialogs.openAddGame() });
      specs.push({ label: 'Members', w: 120, act: () => dialogs.openMembers() });
      y = buttonRow(specs, y, cw, wide);
    } else if (backend.configured) {
      y = buttonRow([{ label: 'Pick a username to join the board!', w: 290, act: () => openAccountOrAuth() }], y, cw, wide);
    }
    return y;
  }

  function buildFooter(y, cw) {
    const h = 150;
    const foot = panel(cw, h, (g, w) => {
      g.textAlign = 'center';
      g.textBaseline = 'middle';

      // visit counter (counts this browser's visits)
      const digits = String(visits).padStart(6, '0');
      g.font = `17px ${TIMES}`;
      const pre = 'You have visited this page ', post = ' times';
      const preW = g.measureText(pre).width, postW = g.measureText(post).width;
      const boxW = digits.length * 17 + 8;
      let x = (w - (preW + boxW + postW)) / 2;
      g.textAlign = 'left';
      g.fillStyle = '#ffffff';
      g.fillText(pre, x, 24);
      x += preW;
      g.fillStyle = '#000000';
      g.fillRect(x, 10, boxW, 28);
      g.strokeStyle = '#808080';
      g.lineWidth = 2;
      g.strokeRect(x, 10, boxW, 28);
      g.font = `bold 20px ${MONO}`;
      g.fillStyle = C.lime;
      [...digits].forEach((d, i) => g.fillText(d, x + 6 + i * 17, 25));
      x += boxW;
      g.font = `17px ${TIMES}`;
      g.fillStyle = '#ffffff';
      g.fillText(post, x, 24);

      g.textAlign = 'center';
      g.textBaseline = 'alphabetic';
      g.font = `italic 15px ${TIMES}`;
      g.fillStyle = C.cyan;
      let ly = drawLines(g, wrapLines(g, 'Best viewed with Netscape Navigator 4.0 at 800x600 (or anything, really)', w - 8, 2), w / 2, 68, 19);
      g.font = `15px ${TIMES}`;
      g.fillStyle = '#c0c0c0';
      drawLines(g, wrapLines(g, 'Epic Entertainment HUB - a branch of Epic Entertainment LLC - Webmaster: Sefreneth', w - 8, 3), w / 2, ly + 8, 19);
    });
    place(foot, 0, y, h);
    page.add(foot);
    return y + h;
  }

  // A mysterious door at the very bottom. No label, no hint — click it and you
  // leave for the hidden node.
  function buildDoor(y, cw) {
    if (!doorTex) return y;
    const dh = clamp(cw * 0.42, 220, 320);
    const dw = dh * (doorImage.width / doorImage.height);
    const padTop = 48, padBottom = 60;
    const cy = -(y + padTop + dh / 2);
    const door = new THREE.Mesh(
      new THREE.PlaneGeometry(dw, dh),
      new THREE.MeshBasicMaterial({ map: doorTex, transparent: true, depthTest: false, opacity: 0.82 }),
    );
    door.renderOrder = 60;
    door.position.set(0, cy, 0);
    page.add(door);
    updaters.push((t) => { door.position.y = cy + Math.sin(t * 0.8) * 3; });   // faint sway
    interactive(door, 'page', () => { location.href = 'clicker.html'; },
      (on) => { door.material.opacity = on ? 1 : 0.82; door.scale.setScalar(on ? 1.04 : 1); });
    return y + padTop + dh + padBottom;
  }

  function buildBackground() {
    // Confetti of square "pixels" behind the page; depth gives free parallax.
    const count = Math.round(clamp((W * (total + H)) / 9000, 120, 520));
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const palette = ['#ffffff', '#ffffff', C.yellow, C.cyan].map((c) => new THREE.Color(c));
    const rand = mulberry(7);
    for (let i = 0; i < count; i++) {
      const z = -150 - rand() * 1500;
      const spread = 1 + -z / camera.position.z;
      pos[i * 3] = (rand() - 0.5) * W * spread * 1.2;
      pos[i * 3 + 1] = H * 0.6 - rand() * (total + H * 1.2) * 1.0;
      pos[i * 3 + 2] = z;
      const c = palette[Math.floor(rand() * palette.length)];
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const points = new THREE.Points(geo, new THREE.PointsMaterial({
      size: 7, vertexColors: true, sizeAttenuation: true, transparent: true, opacity: 0.85,
    }));
    points.renderOrder = 0;
    page.add(points);

    // A few slow wireframe shapes.
    const shapes = [
      new THREE.IcosahedronGeometry(120, 0),
      new THREE.BoxGeometry(150, 150, 150),
      new THREE.TorusGeometry(100, 34, 8, 14),
      new THREE.OctahedronGeometry(110, 0),
    ];
    const n = Math.max(4, Math.round((total + H) / 420));
    for (let i = 0; i < n; i++) {
      const edges = new THREE.EdgesGeometry(shapes[i % shapes.length]);
      const color = [C.lime, C.cyan, C.magenta][i % 3];
      const mesh = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({
        color, transparent: true, opacity: 0.4,
      }));
      const z = -500 - rand() * 700;
      const side = i % 2 ? 1 : -1;
      mesh.position.set(side * (W * 0.35 + rand() * W * 0.35), H * 0.3 - (i / n) * (total + H * 0.6), z);
      mesh.rotation.set(rand() * 6, rand() * 6, 0);
      const speed = 0.08 + rand() * 0.12;
      if (!REDUCED) updaters.push((t, dt) => { mesh.rotation.x += dt * speed; mesh.rotation.y += dt * speed * 0.7; });
      page.add(mesh);
    }
    shapes.forEach((s) => s.dispose());
  }

  function mulberry(seed) {
    return () => {
      seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ---------- layout ---------- */

  function build() {
    disposeGroup(page);
    disposeGroup(hud);
    interactives = [];
    updaters = [];
    hovered = null;

    // Measure the canvas's own box, not the window. innerWidth/innerHeight can
    // disagree with the real drawing area in some browsers (Opera GX's sidebar
    // and GX Corner, dynamic toolbars, page zoom), which left the scene squished
    // into the top. The canvas fills the viewport, so its client box is the truth.
    const rect = canvas.getBoundingClientRect();
    W = Math.round(rect.width) || canvas.clientWidth || innerWidth;
    H = Math.round(rect.height) || canvas.clientHeight || innerHeight;
    cLeft = rect.left; cTop = rect.top;   // pointer events are viewport-relative; subtract this
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));  // reapply: zoom can change it
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    const camZ = H / (2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2)));
    camera.position.set(0, 0, camZ);
    camera.near = camZ * 0.1;
    camera.far = camZ + 3000;
    camera.updateProjectionMatrix();

    const cw = Math.min(W - 36, 1120);
    const wide = W >= 860;
    // When the left sidebar is showing, the canvas starts to the right of it
    // (rect.left > 0). Hug the content against the sidebar instead of leaving a
    // gap beside it — any slack goes on the right, not the left.
    const SIDE_GAP = 40; // small breathing room between sidebar and content
    const slack = (W - cw) / 2;
    const offsetX = rect.left > 1 ? -Math.round(Math.max(slack - SIDE_GAP, 0)) : 0;
    page.position.x = offsetX;

    buildNav(cw, wide);
    hud.position.set(offsetX, H / 2 - NAV_H / 2, 0);

    let y = NAV_H;
    y = buildHero(y, cw, wide);
    y = buildMarquee(y, cw) + 36;
    anchors.games = y - NAV_H - 18;
    y = buildGames(y, cw);
    y = buildRule(y + 48, cw) + 44;
    anchors.board = y - NAV_H - 24;
    y = buildLeaderboard(y, cw, wide);
    y = buildRule(y + 44, cw) + 20;
    y = buildFooter(y, cw);
    y = buildDoor(y, cw);
    total = y + 16;
    maxScroll = Math.max(0, total - H);
    scrollTarget = clamp(scrollTarget, 0, maxScroll);
    scroll = clamp(scroll, 0, maxScroll);
    buildBackground();
  }

  function scrollTo(y) {
    scrollTarget = clamp(y, 0, maxScroll);
    if (REDUCED) scroll = scrollTarget;
  }

  /* ---------- input ---------- */

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();

  function pick() {
    if (!pointer.inside) return null;
    const zone = pointer.y <= NAV_H ? 'hud' : 'page';
    ndc.set((pointer.x / W) * 2 - 1, -(pointer.y / H) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    let best = null;
    for (const item of interactives) {
      if (item.zone !== zone) continue;
      const hits = raycaster.intersectObject(item.mesh, false);
      if (hits.length && (!best || hits[0].distance < best.hit.distance)) best = { item, hit: hits[0] };
    }
    return best;
  }

  function updateHover() {
    const found = pick();
    const item = found ? found.item : null;
    if (hovered && hovered !== item && hovered.onHover) hovered.onHover(false);
    if (item && item.onHover) item.onHover(true, found.hit);
    hovered = item;
    canvas.style.cursor = item ? 'pointer' : 'default';
  }

  function setPointer(e) {
    const px = e.clientX - cLeft, py = e.clientY - cTop;
    pointer.x = px;
    pointer.y = py;
    pointer.nx = (px / W) * 2 - 1;
    pointer.ny = -((py / H) * 2 - 1);
    pointer.inside = true;
  }

  // Nothing to see here. Four shapes in the background that happen to move when
  // you pull on them, and don't take kindly to being pushed together.
  const secret = (() => {
    const Z = -150;
    const group = new THREE.Group();
    scene.add(group);
    const geoms = [
      new THREE.IcosahedronGeometry(70, 0),
      new THREE.BoxGeometry(96, 96, 96),
      new THREE.TorusGeometry(58, 18, 8, 14),
      new THREE.OctahedronGeometry(72, 0),
    ];
    const colors = [C.lime, C.cyan, C.magenta, C.yellow];
    const quad = [[-1, 1], [1, 1], [-1, -1], [1, -1]];
    let shapes = [];
    const bursts = [];
    geoms.forEach((geo, i) => {
      const edges = new THREE.EdgesGeometry(geo);
      const mesh = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: colors[i], transparent: true, opacity: 0.4 }));
      geo.computeBoundingSphere();
      mesh.position.z = Z;
      mesh.userData.spin = { x: 0.08 + rand0() * 0.1, y: 0.06 + rand0() * 0.08 };
      group.add(mesh);
      shapes.push({ mesh, r: geo.boundingSphere.radius });
      geo.dispose();
    });

    function rand0() { return Math.random(); }
    function viewHalf() {
      const cz = camera.position.z || 1;
      const scale = (cz - Z) / cz;
      return { hw: (W / 2) * scale, hh: (H / 2) * scale };
    }
    function layout() {
      const { hw, hh } = viewHalf();
      shapes.forEach((s, i) => s.mesh.position.set(quad[i][0] * hw * 0.52, quad[i][1] * hh * 0.5, Z));
    }

    const ray = new THREE.Raycaster();
    const nd = new THREE.Vector2();
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -Z);
    const hitPt = new THREE.Vector3();
    function point(e) {
      nd.set(((e.clientX - cLeft) / W) * 2 - 1, -((e.clientY - cTop) / H) * 2 + 1);
      ray.setFromCamera(nd, camera);
      return ray.ray.intersectPlane(plane, hitPt) ? hitPt : null;
    }
    let held = null;
    const offset = new THREE.Vector3();

    function burst(pos, color) {
      const N = 16, arr = new Float32Array(N * 3), vel = [];
      for (let i = 0; i < N; i++) { const a = Math.random() * 6.283, sp = 60 + Math.random() * 170; vel.push([Math.cos(a) * sp, Math.sin(a) * sp, (Math.random() - 0.5) * 90]); }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      const pts = new THREE.Points(g, new THREE.PointsMaterial({ color, size: 6, transparent: true, opacity: 0.9 }));
      pts.position.copy(pos);
      group.add(pts);
      let life = 0;
      bursts.push((dt) => {
        life += dt;
        for (let i = 0; i < N; i++) { arr[i * 3] += vel[i][0] * dt; arr[i * 3 + 1] += vel[i][1] * dt; arr[i * 3 + 2] += vel[i][2] * dt; }
        g.attributes.position.needsUpdate = true;
        pts.material.opacity = Math.max(0, 0.9 - life * 1.6);
        if (life > 0.6) { group.remove(pts); g.dispose(); pts.material.dispose(); return true; }
        return false;
      });
    }
    function smash(a, b) {
      const mid = a.mesh.position.clone().lerp(b.mesh.position, 0.5);
      burst(mid, a.mesh.material.color);
      burst(mid, b.mesh.material.color);
      [a, b].forEach((s) => { group.remove(s.mesh); s.mesh.geometry.dispose(); s.mesh.material.dispose(); });
      shapes = shapes.filter((s) => s !== a && s !== b);
      if (!shapes.length) revealSecret();
    }

    return {
      layout,
      grab(e) {
        if (!shapes.length) return false;
        const p = point(e);
        if (!p) return false;
        let best = null, bd = Infinity;
        for (const s of shapes) { const d = s.mesh.position.distanceTo(p); if (d < s.r * 1.15 && d < bd) { bd = d; best = s; } }
        if (!best) return false;
        held = best;
        offset.copy(best.mesh.position).sub(p);
        return true;
      },
      move(e) {
        if (!held) return;
        const p = point(e);
        if (!p) return;
        held.mesh.position.x = p.x + offset.x;
        held.mesh.position.y = p.y + offset.y;
        for (const s of shapes) {
          if (s === held) continue;
          if (held.mesh.position.distanceTo(s.mesh.position) < (held.r + s.r) * 0.72) { const h = held; held = null; return smash(h, s); }
        }
      },
      release() { held = null; },
      count() { return shapes.length; },
      positions() {
        const v = new THREE.Vector3();
        return shapes.map((s) => { v.copy(s.mesh.position).project(camera); return { x: (v.x * 0.5 + 0.5) * W, y: (-v.y * 0.5 + 0.5) * H }; });
      },
      frame(t, dt) {
        const { hw, hh } = viewHalf();
        for (const s of shapes) {
          s.mesh.rotation.x += dt * s.mesh.userData.spin.x;
          s.mesh.rotation.y += dt * s.mesh.userData.spin.y;
          if (s !== held) {
            s.mesh.position.x = clamp(s.mesh.position.x, -hw + s.r, hw - s.r);
            s.mesh.position.y = clamp(s.mesh.position.y, -hh + s.r, hh - s.r);
          }
        }
        for (let i = bursts.length - 1; i >= 0; i--) if (bursts[i](dt)) bursts.splice(i, 1);
      },
    };
  })();

  let drag = null, secretGrab = false;
  canvas.addEventListener('pointerdown', (e) => {
    setPointer(e);
    if (secret.grab(e)) { secretGrab = true; canvas.setPointerCapture(e.pointerId); return; }
    drag = { id: e.pointerId, y: e.clientY, start: scrollTarget, moved: 0, touch: e.pointerType !== 'mouse' };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    setPointer(e);
    if (secretGrab) { secret.move(e); return; }
    if (drag && drag.id === e.pointerId) {
      const dy = e.clientY - drag.y;
      drag.moved = Math.max(drag.moved, Math.abs(dy));
      if (drag.touch && drag.moved > 8) {
        scrollTarget = clamp(drag.start - dy, 0, maxScroll);
        scroll = scrollTarget;
      }
    }
  });
  canvas.addEventListener('pointerup', (e) => {
    setPointer(e);
    if (secretGrab) { secretGrab = false; secret.release(); drag = null; return; }
    const wasDrag = drag && drag.moved > 8;
    const touch = drag && drag.touch;
    drag = null;
    if (!wasDrag) {
      const found = pick();
      if (found) found.item.onClick(found.hit);
    }
    if (touch) {            // no hover state lingers on touch screens
      pointer.inside = false;
      pointer.nx = pointer.ny = 0;
    }
  });
  canvas.addEventListener('pointercancel', () => { drag = null; secretGrab = false; secret.release(); pointer.inside = false; });
  canvas.addEventListener('pointerleave', () => { pointer.inside = false; pointer.nx = pointer.ny = 0; });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? H : 1;
    scrollTo(scrollTarget + e.deltaY * unit);
  }, { passive: false });
  addEventListener('keydown', (e) => {
    if (playing || document.querySelector('dialog[open]')) return;
    if (e.target instanceof HTMLButtonElement || e.target instanceof HTMLAnchorElement) return;
    const step = { ArrowDown: 80, ArrowUp: -80, PageDown: H * 0.85, PageUp: -H * 0.85, ' ': H * 0.85 }[e.key];
    if (step !== undefined) { e.preventDefault(); scrollTo(scrollTarget + step); }
    else if (e.key === 'Home') scrollTo(0);
    else if (e.key === 'End') scrollTo(maxScroll);
  });

  // Rebuild on any size change. We watch the canvas directly (ResizeObserver) as
  // well as the window and the visual viewport, so a size that was wrong at first
  // paint — or that changes when a browser panel opens or the page is zoomed —
  // corrects itself instead of staying broken. All debounced into one rebuild.
  let resizeTimer = 0;
  let lastW = W, lastH = H;
  const onResize = () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const r = canvas.getBoundingClientRect();
      if (Math.round(r.width) !== lastW || Math.round(r.height) !== lastH) {
        build();
        lastW = W; lastH = H;
      }
    }, 120);
  };
  addEventListener('resize', onResize);
  addEventListener('orientationchange', onResize);
  if (window.visualViewport) visualViewport.addEventListener('resize', onResize);
  if (window.ResizeObserver) new ResizeObserver(onResize).observe(canvas);

  /* ---------- render loop ---------- */

  tick = (now) => {
    if (playing || document.hidden) return;   // the game has the GPU to itself
    const t = now / 1000;
    const dt = lastTime ? Math.min(0.05, t - lastTime) : 0.016;
    lastTime = t;
    scroll += (scrollTarget - scroll) * (1 - Math.pow(0.0003, dt));
    if (Math.abs(scrollTarget - scroll) < 0.3) scroll = scrollTarget;
    page.position.y = H / 2 + scroll;
    updateHover();
    for (const u of updaters) u(t, dt);
    secret.frame(t, dt);
    renderer.render(scene, camera);
    requestAnimationFrame(tick);
  };
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !playing) { lastTime = 0; requestAnimationFrame(tick); }
  });

  build();
  secret.layout();
  if (location.search.includes('secret-test')) {                            // opt-in test seam
    window.__secret = secret;
    window.__audio = () => ({ musicPaused: music.paused, secretPlaying: !secretSong.paused, secretActive });
    window.__openSecret = () => openGame(SECRET_GAME);
    window.__openGame = (g) => openGame(g);
  }
  requestAnimationFrame(tick);
  return { rebuild: build, scrollToSection: (name) => scrollTo(anchors[name] || 0) };
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/* ---------- news ticker ---------- */

const DEFAULT_NEWS = 'Welcome to the Epic Entertainment HUB!\nNew games added all the time\nClimb the leaderboards — XP, diamonds and Epic Points';
let currentNews = '';

function renderNews(text) {
  if (text != null) currentNews = text;
  const bar = $('newsbar'), track = $('news-track');
  if (!bar || !track) return;
  const msgs = (currentNews || DEFAULT_NEWS).split('\n').map((s) => s.trim()).filter(Boolean);
  if (!msgs.length) { bar.hidden = true; return; }
  const run = () => msgs.flatMap((m) => {
    const s = document.createElement('span'); s.textContent = m;
    const sep = document.createElement('b'); sep.textContent = '✦';
    return [s, sep];
  });
  track.replaceChildren(...run(), ...run());   // duplicated for a seamless -50% loop
  bar.hidden = false;
}

function syncNewsEdit() {
  const btn = $('news-edit');
  if (btn) btn.hidden = !backend.isStaff();
}

/* ---------- left sidebar (pages) ---------- */

function syncSidebarAccount() {
  const a = $('side-account');
  if (!a) return;
  const signedIn = Boolean(backend.me);
  a.title = signedIn ? 'My account' : 'Join';
  a.querySelector('.label').textContent = signedIn ? 'Account' : 'Join';
  // show the equipped face as the account icon when signed in
  const ico = a.querySelector('.ico');
  if (ico) {
    if (signedIn) {
      const img = document.createElement('img');
      img.className = 'side-av'; img.src = backend.pfpSrc(backend.me.pfp); img.alt = '';
      ico.replaceChildren(img);
    } else ico.textContent = '👤';
  }
}

function setupSidebar() {
  const bar = $('sidebar');
  if (!bar) return;
  const closeDrawer = () => document.body.classList.remove('sidebar-open');   // only matters on narrow screens
  bar.querySelectorAll('[data-go]').forEach((btn) => btn.addEventListener('click', () => {
    // "Scores" is its own page; "Home" returns to the splash landing; the rest
    // scroll the main 3D page.
    if (btn.dataset.go === 'board') openLeaderboard();
    else if (btn.dataset.go === 'top') showSplash(false);
    else if (hub) hub.scrollToSection(btn.dataset.go);
    closeDrawer();
  }));
  const shopBtn = bar.querySelector('[data-act="shop"]');
  if (shopBtn) shopBtn.addEventListener('click', () => { openShop(); closeDrawer(); });
  const casinoBtn = bar.querySelector('[data-act="casino"]');
  if (casinoBtn) casinoBtn.addEventListener('click', () => { openCasino(); closeDrawer(); });
  bar.querySelector('[data-act="request"]').addEventListener('click', () => { window.open('https://forms.gle/7CSei8ZGthE4m54b8', '_blank', 'noopener'); closeDrawer(); });
  bar.querySelector('[data-act="account"]').addEventListener('click', () => { openAccountOrAuth(); closeDrawer(); });
  const musicBtn = bar.querySelector('[data-act="music"]');
  if (musicBtn) musicBtn.addEventListener('click', () => toggleMusic());
  syncMusicUi();
  syncSidebarAccount();
  const toggle = $('side-toggle');
  if (toggle) toggle.addEventListener('click', () => document.body.classList.toggle('sidebar-open'));
}

async function boot() {
  // Show the splash landing first — unless we arrived on a direct game link.
  if (!gameFromHash()) showSplash(true);
  renderQuickList();
  renderNews(null);     // show the default straight away; the saved text loads below
  const newsBtn = $('news-edit');
  if (newsBtn) newsBtn.addEventListener('click', () => dialogs.openNews(currentNews || DEFAULT_NEWS, async (text) => {
    await backend.setNews(text);
    renderNews(text);
  }));
  setupSidebar();
  loader.show('Loading the HUB', 'assets/loading-invasion.jpg');
  const started = performance.now();
  try {
    const [logo, door] = await Promise.all([
      loadImage('assets/logo.png'),
      loadImage('assets/door.png').catch(() => null),
    ]);
    hub = startHub(logo, door);
  } catch (err) {
    console.error('3D interface failed to start', err);
    document.body.classList.add('no-webgl');
  }
  // Accounts load in the background so a sleeping server never blocks the page.
  dialogs.setHooks({ toast, gamesChanged: refreshGames, renamed: onRenamed, facesChanged, deleteFace: deleteFaceFlow, cratesChanged,
    pointsChanged: () => { refreshBoard(); },
    listed: async () => { if (invRepaint) await invRepaint(); await marketChanged(); } });
  backend.onAccountChange(() => { renderQuickList(); syncNewsEdit(); syncSplashEdit(); syncSidebarAccount(); if (hub) hub.rebuild(); if (lbOpen) renderBoardPage(); if (shopOpen) renderShop(); if (casinoOpen) renderCasino(); });
  backend.loadFaces().then(() => {
    if (hub) hub.rebuild(); syncSidebarAccount();
    if (splashShown) { renderTopPlayers(); renderRarest(); }   // re-resolve avatars with the loaded catalogue
    if (lbOpen) renderBoardPage();
  });
  backend.start().then(() => Promise.all([refreshGames(), refreshBoard(),
    backend.getNews().then(renderNews),
    backend.getSplashText().then((t) => { currentSplash = t || ''; if (splashShown) renderSplashSub(); }),
  ])).then(() => {
    syncNewsEdit();
    syncSplashEdit();
    if (splashShown) { renderDesktop(); renderTicker(); renderTopPlayers(); renderRarest(); }   // refresh now that the backend is connected
    const linked = gameFromHash();           // a share link to a HUB-added game
    if (linked && !playing) openGame(linked);
  });

  // Opt-in test seam (only when the page is opened with ?eehub-test): lets the
  // automated tests drive the 3D-canvas controls that have no DOM element.
  if (location.search.includes('eehub-test')) {
    window.__EEHUB = {
      setScope: (s) => { board.scope = s; if (hub) hub.rebuild(); },
      claimDaily: claimDailyFlow,
      refreshBoard,
      board: () => board,
      me: () => backend.me,
      openGame, closeGame,
      showSplash, dismissSplash,
      openLeaderboard, closeLeaderboard,
      setBoardScope: (s) => { board.scope = s; renderBoardPage(); },
      openShop, closeShop,
      shopItems: () => shopCatalog,
      shopAudio: () => ({ shopActive, shopPlaying: !shopSong.paused, musicPaused: music.paused }),
      openCasino, closeCasino,
      setGame: (g) => { if (casGame === 'versus' && g !== 'versus') versus.teardownVersus(); casGame = g; renderCasino(); },
      setBet: (v) => { bet = v; clampBet(); if (casinoOpen) renderCasino(); },
      bjView: () => bjView,
      crates: () => crateData,
      openInventory,
      market: () => marketData,
      openVideosWindow,
    };
  }

  await wait(Math.max(0, 1300 - (performance.now() - started)));
  const deepLink = gameFromHash();
  if (deepLink) {
    openGame(deepLink);
  } else {
    await loader.finish();
  }
}

boot();
