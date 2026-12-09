// Accounts, ranks and HUB-added games, stored in Supabase.
// Everything here is a thin wrapper so the rest of the HUB never talks to
// Supabase directly. Who is allowed to do what is enforced by the database
// (see supabase/setup.sql), not by this file.

import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

export const USERNAME_RULE = /^[A-Za-z0-9_]{3,20}$/;
// Players sign in with just a username (anonymous auth). The owner can still get
// in by username; older username accounts map to a deterministic address on this
// throwaway domain (.invalid never resolves), so owner sign-in accepts both.
const NOEMAIL_DOMAIN = 'noemail.epichub.invalid';
const syntheticEmail = (username) => username.toLowerCase() + '@' + NOEMAIL_DOMAIN;
export const MAX_HTML_BYTES = 20 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

export const configured = Boolean(SUPABASE_URL && SUPABASE_KEY);

// { id, username, rank, xp, ... } while signed in, otherwise null.
export let me = null;
export const isStaff = () => Boolean(me && (me.rank === 'owner' || me.rank === 'admin'));

let db = null;
const listeners = new Set();
export function onAccountChange(fn) { listeners.add(fn); }
function announce() { listeners.forEach((fn) => fn(me)); }

function fail(error, fallback) {
  const text = (error && error.message) || fallback || 'Something went wrong';
  const friendly = [
    [/invalid login credentials/i, 'Wrong username/email or password.'],
    [/already registered|already been registered/i, 'That username or email already has an account. Try signing in.'],
    [/email not confirmed/i, 'Check your email and click the confirmation link first.'],
    [/password should be at least/i, 'Password is too short.'],
    [/database error saving new user/i, 'That username is taken or not allowed. Try another one.'],
    [/rate limit/i, 'Too many tries. Wait a minute and try again.'],
    [/anonymous.*disabled|signups? not allowed.*anonymous|anonymous_provider_disabled/i, 'Usernames aren’t switched on yet (owner: enable Anonymous sign-ins in Supabase → Authentication).'],
    [/row-level security|not authorized|permission denied/i, 'Your rank is not allowed to do that.'],
    [/failed to fetch|networkerror|load failed/i, 'Could not reach the server. It may be asleep: free Supabase projects pause after a quiet week.'],
    [/mime type|not supported/i, 'That file type is not allowed.'],
    [/exceeded the maximum allowed size/i, 'That file is too big.'],
  ].find(([pattern]) => pattern.test(text));
  return new Error(friendly ? friendly[1] : text);
}

function loadLibrary() {
  return new Promise((resolve, reject) => {
    if (window.supabase) return resolve();
    const s = document.createElement('script');
    s.src = 'vendor/supabase.js';
    s.onload = resolve;
    s.onerror = () => reject(new Error('Could not load the accounts library'));
    document.head.appendChild(s);
  });
}

async function loadProfile(user) {
  if (!user) { me = null; return; }
  const { data } = await db.from('profiles')
    .select('username, rank, xp, weekly_xp, diamonds, streak, last_reward, epic_points, pfp, owned_pfps')
    .eq('id', user.id).maybeSingle();
  me = {
    id: user.id,
    username: (data && data.username) || 'player',
    rank: (data && data.rank) || 'player',
    xp: (data && data.xp) || 0,
    weeklyXp: (data && data.weekly_xp) || 0,
    diamonds: (data && data.diamonds) || 0,
    streak: (data && data.streak) || 0,
    lastReward: (data && data.last_reward) || null,
    epicPoints: Number((data && data.epic_points) || 0),
    pfp: (data && data.pfp) || 'classic',
    owned: (data && data.owned_pfps) || ['classic'],
  };
}

// The UTC date as YYYY-MM-DD, matching how the daily reward is tracked server-side.
export function utcToday() {
  return new Date().toISOString().slice(0, 10);
}

// Whether today's daily reward is still unclaimed (null profile = not signed in).
export function dailyAvailable() {
  return Boolean(me) && me.lastReward !== utcToday();
}

// Connect and restore any saved session. Resolves even if the server is down.
export async function start() {
  if (!configured) return;
  try {
    await loadLibrary();
    db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
    const { data } = await db.auth.getSession();
    await loadProfile(data.session && data.session.user);
    db.auth.onAuthStateChange((event, session) => {
      // Supabase asks that nothing awaits its client inside this callback.
      setTimeout(async () => {
        const user = session && session.user;
        if ((user && user.id) === (me && me.id)) return;
        await loadProfile(user).catch(() => { me = null; });
        announce();
      }, 0);
    });
  } catch (err) {
    console.error('Accounts are unavailable', err);
    db = null;
  }
  announce();
}

export const online = () => Boolean(db);

function need() {
  if (!db) throw new Error(configured ? 'Could not reach the server. Try again in a moment.' : 'Sign-ups are not switched on yet.');
}

/* ------------------------------ accounts ------------------------------ */

// Making an account is just picking a username. Behind the scenes this is an
// anonymous sign-in, so there's no email and no password — the username IS the
// account. It earns XP, posts comments and shows up on the leaderboards.
export async function claimUsername(username) {
  need();
  username = (username || '').trim();
  if (!USERNAME_RULE.test(username)) throw new Error('Usernames are 3-20 letters, numbers or underscores.');
  const taken = await db.from('profiles').select('id').ilike('username', username.replace(/_/g, '\\_')).limit(1);
  if (taken.data && taken.data.length) throw new Error('That username is taken — try another.');
  const { data, error } = await db.auth.signInAnonymously({ options: { data: { username } } });
  if (error) throw fail(error);
  await loadProfile(data.user);
  announce();
}

// The owner's private way back in — their existing email + password account.
// Everyone else uses claimUsername; this keeps owner/admin access protected.
export async function signIn({ identifier, password }) {
  need();
  identifier = (identifier || '').trim();
  const email = identifier.includes('@') ? identifier : syntheticEmail(identifier);
  const { data, error } = await db.auth.signInWithPassword({ email, password });
  if (error) throw fail(error);
  await loadProfile(data.user);
  announce();
}

export async function signOut() {
  need();
  await db.auth.signOut();
  me = null;
  announce();
}

export async function listMembers() {
  need();
  const { data, error } = await db.from('profiles').select('id, username, rank, created_at').order('created_at').limit(500);
  if (error) throw fail(error);
  return data;
}

export async function setRank(id, rank) {
  need();
  const { data, error } = await db.from('profiles').update({ rank }).eq('id', id).select('id');
  if (error) throw fail(error);
  if (!data || !data.length) throw new Error('Your rank is not allowed to do that.');
}

// Change your own username, any time. The "edit own profile" policy lets a
// signed-in player update their own row; the unique index stops clashes.
export async function renameUser(username) {
  need();
  if (!me) throw new Error('Pick a username first.');
  username = (username || '').trim();
  if (!USERNAME_RULE.test(username)) throw new Error('Usernames are 3-20 letters, numbers or underscores.');
  if (username.toLowerCase() === (me.username || '').toLowerCase()) { me.username = username; return; }
  const esc = username.replace(/_/g, '\\_');
  const taken = await db.from('profiles').select('id').ilike('username', esc).neq('id', me.id).limit(1);
  if (taken.data && taken.data.length) throw new Error('That username is taken — try another.');
  const { data, error } = await db.from('profiles').update({ username }).eq('id', me.id).select('username');
  if (error) throw (error.code === '23505' ? new Error('That username is taken — try another.') : fail(error));
  if (!data || !data.length) throw new Error("Couldn't change your name — try again.");
  me.username = data[0].username;
  // keep auth metadata in step (best-effort; the board reads the profiles row)
  await db.auth.updateUser({ data: { username: me.username } }).then(() => {}, () => {});
}

/* --------------------------- shop (profile pics) --------------------------- */

// The face a player has equipped drives their avatar everywhere. Default is the
// classic Awesome Face.
export const DEFAULT_PFP = 'classic';
export const RARITIES = ['starter', 'common', 'uncommon', 'rare', 'legendary'];

// Built-in faces, used until the catalogue loads (and if the DB can't be read).
const FALLBACK_ITEMS = [
  { id: 'classic', name: 'Awesome Face', price: 0, rarity: 'starter', sort: 0 },
  { id: 'nerd', name: 'Specs Face', price: 50, rarity: 'common', sort: 1 },
  { id: 'stache', name: 'Mustache Face', price: 120, rarity: 'uncommon', sort: 2 },
  { id: 'patch', name: 'Patch Face', price: 200, rarity: 'rare', sort: 3 },
  { id: 'zombie', name: 'Undead Face', price: 300, rarity: 'legendary', sort: 4 },
];
const builtinSrc = (id) => 'assets/pfp/' + (id || DEFAULT_PFP) + '.png';
const withSrc = (r) => ({ ...r, price: Number(r.price) || 0, src: r.image_url || builtinSrc(r.id) });

// Catalogue cache + an id→image map so any avatar (built-in or staff-uploaded)
// resolves without another round-trip. Seeded from the built-ins immediately.
let faceCatalog = FALLBACK_ITEMS.map(withSrc);
let faceMap = Object.fromEntries(faceCatalog.map((f) => [f.id, f.src]));
let facesLoaded = false;

// The face image URL for an id. Works for uploaded faces too (via the cache).
export function pfpSrc(id) { return (faceMap && faceMap[id]) || builtinSrc(id); }

// Load the catalogue from the DB into the cache. Call once on boot and after edits.
export async function loadFaces() {
  if (!db) return faceCatalog;
  const { data, error } = await db.from('pfp_items').select('id, name, price, rarity, sort, image_url').order('sort');
  if (!error && data && data.length) {
    faceCatalog = data.map(withSrc);
    faceMap = Object.fromEntries(faceCatalog.map((f) => [f.id, f.src]));
  }
  facesLoaded = true;
  return faceCatalog;
}
export async function shopItems() { if (db && !facesLoaded) await loadFaces(); return faceCatalog; }

export function owns(face) { return Boolean(me && (me.owned || []).includes(face)); }

/* ---- staff: manage the catalogue ---- */

const slugify = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 20);

// Add a face: upload the image (or use an address), insert the catalogue row.
export async function addPfp({ name, price, rarity, imageFile, imageUrl }) {
  need();
  if (!isStaff()) throw new Error('Only Owners and Admins can manage faces.');
  name = (name || '').trim();
  if (name.length < 2) throw new Error('Give the face a name.');
  if (!imageFile && !(imageUrl || '').trim()) throw new Error('Add an image file or an image address.');
  let base = slugify(name) || 'face';
  if (base.length < 3) base = 'face_' + base;
  const existing = new Set((faceCatalog || []).map((f) => f.id));
  let id = base, n = 2;
  while (existing.has(id)) id = (base + '_' + n++).slice(0, 24);
  let src = (imageUrl || '').trim();
  if (imageFile) {
    const path = await upload('game-images', imageFile, randomName(IMG_EXT[imageFile.type] || '.png'), imageFile.type);
    src = publicUrl('game-images', path);
  }
  const sort = (faceCatalog || []).reduce((m, f) => Math.max(m, f.sort || 0), 0) + 1;
  const row = { id, name, price: Math.max(0, Math.round(Number(price) || 0)),
    rarity: RARITIES.includes(rarity) ? rarity : 'common', sort, image_url: src };
  const { error } = await db.from('pfp_items').insert(row);
  if (error) throw fail(error);
  await loadFaces();
  return id;
}

// Edit a face's stats (and optionally its image).
export async function editPfp(id, { name, price, rarity, sort, imageFile, imageUrl }) {
  need();
  if (!isStaff()) throw new Error('Only Owners and Admins can manage faces.');
  const patch = {};
  if (name != null && name.trim()) patch.name = name.trim();
  if (price != null && price !== '') patch.price = Math.max(0, Math.round(Number(price) || 0));
  if (rarity && RARITIES.includes(rarity)) patch.rarity = rarity;
  if (sort != null && sort !== '') patch.sort = Math.round(Number(sort) || 0);
  if (imageFile) {
    const path = await upload('game-images', imageFile, randomName(IMG_EXT[imageFile.type] || '.png'), imageFile.type);
    patch.image_url = publicUrl('game-images', path);
  } else if ((imageUrl || '').trim()) patch.image_url = imageUrl.trim();
  if (!Object.keys(patch).length) return;
  const { error } = await db.from('pfp_items').update(patch).eq('id', id);
  if (error) throw fail(error);
  await loadFaces();
}

// Delete a face. Server frees anyone who owns or wears it.
export async function deletePfp(id) {
  need();
  if (!isStaff()) throw new Error('Only Owners and Admins can manage faces.');
  const { error } = await db.rpc('hub_delete_pfp', { p_face: id });
  if (error) throw fail(error);
  if (me) {   // mirror the server's cleanup locally
    me.owned = (me.owned || []).filter((f) => f !== id);
    if (me.pfp === id) me.pfp = DEFAULT_PFP;
  }
  await loadFaces();
}

// Buy a face (or equip it if already owned). Server deducts diamonds.
export async function buyPfp(face) {
  need();
  if (!me) throw new Error('Pick a username first.');
  const { data, error } = await db.rpc('hub_buy_pfp', { p_face: face });
  if (error) throw fail(error);
  const row = Array.isArray(data) ? data[0] : data;
  if (row) { me.diamonds = Number(row.diamonds) || 0; me.pfp = row.pfp; me.owned = row.owned_pfps || me.owned; }
  return me;
}

// Equip a face you already own.
export async function equipPfp(face) {
  need();
  if (!me) throw new Error('Pick a username first.');
  const { data, error } = await db.rpc('hub_equip_pfp', { p_face: face });
  if (error) throw fail(error);
  const row = Array.isArray(data) ? data[0] : data;
  if (row) me.pfp = row.pfp;
  return me;
}

/* ------------------------------ casino (bet XP) ----------------------------- */
// All outcomes come from the server (it rolls the reels and holds the blackjack
// deck), so XP can't be cheated. Each call returns the new xp, which we mirror.
export const BET_MIN = 10;
export const BET_MAX = 1000000;

export async function slotsSpin(bet) {
  need();
  if (!me) throw new Error('Pick a username first.');
  const { data, error } = await db.rpc('hub_slots', { p_bet: Math.round(bet) });
  if (error) throw fail(error);
  const row = Array.isArray(data) ? data[0] : data;
  if (row) me.xp = Number(row.xp) || 0;
  return row;   // { r1, r2, r3, payout, xp }
}

async function bjRpc(fn, args) {
  need();
  if (!me) throw new Error('Pick a username first.');
  const { data, error } = await db.rpc(fn, args || {});
  if (error) throw fail(error);
  if (data && data.xp != null) me.xp = Number(data.xp) || 0;
  return data;   // { player, dealer, playerValue, dealerValue, dealerHole, state, result, bet, xp }
}
export const bjDeal = (bet) => bjRpc('hub_bj_deal', { p_bet: Math.round(bet) });
export const bjHit = () => bjRpc('hub_bj_hit');
export const bjStand = () => bjRpc('hub_bj_stand');

/* ===================== multiplayer: chess & blackjack BR ===================== */
// Re-read the signed-in profile's XP (match RPCs move XP but don't return it).
export async function refreshXp() {
  if (!db || !me) return;
  const { data } = await db.from('profiles').select('xp').eq('id', me.id).maybeSingle();
  if (data && data.xp != null) { me.xp = Number(data.xp) || 0; announce(); }
}

// Open + active matches for a game, newest first.
export async function listMatches(game) {
  if (!db) return [];
  const { data, error } = await db.from('matches').select('*')
    .eq('game', game).in('status', ['open', 'active']).order('created_at', { ascending: false }).limit(60);
  if (error) return [];
  return data || [];
}

// The matches the signed-in player is currently part of (to resume).
export async function myMatches() {
  if (!db || !me) return [];
  const { data: rows } = await db.from('match_players').select('match_id').eq('user_id', me.id);
  const ids = (rows || []).map((r) => r.match_id);
  if (!ids.length) return [];
  const { data } = await db.from('matches').select('*').in('id', ids).in('status', ['open', 'active']).order('updated_at', { ascending: false });
  return data || [];
}

// A single match with its players (sorted by seat).
export async function getMatch(id) {
  if (!db || !id) return null;
  const [mr, pr] = await Promise.all([
    db.from('matches').select('*').eq('id', id).maybeSingle(),
    db.from('match_players').select('*').eq('match_id', id).order('seat'),
  ]);
  if (!mr.data) return null;
  return { ...mr.data, players: pr.data || [] };
}

// Realtime. onChange fires on any insert/update/delete to the watched rows.
export function subscribeLobby(game, onChange) {
  if (!db) return null;
  return db.channel('lobby:' + game + ':' + Math.random().toString(36).slice(2))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'matches', filter: 'game=eq.' + game }, onChange)
    .subscribe();
}
export function subscribeMatch(id, onChange) {
  if (!db) return null;
  return db.channel('match:' + id)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'matches', filter: 'id=eq.' + id }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'match_players', filter: 'match_id=eq.' + id }, onChange)
    .subscribe();
}
export function unsubscribe(ch) { if (ch && db) { try { db.removeChannel(ch); } catch (e) { /* already gone */ } } }

// Lobby actions (each moves XP, so refresh after).
export async function createMatch(game, bet, max) {
  need();
  const { data, error } = await db.rpc('hub_match_create', { p_game: game, p_bet: Math.round(bet), p_max: max == null ? null : Math.round(max) });
  if (error) throw fail(error);
  await refreshXp();
  return data;   // match id
}
async function matchRpc(fn, id, extra) {
  need();
  const { error } = await db.rpc(fn, Object.assign({ p_match: id }, extra || {}));
  if (error) throw fail(error);
  await refreshXp();
}
export const joinMatch = (id) => matchRpc('hub_match_join', id);
export const cancelMatch = (id) => matchRpc('hub_match_cancel', id);
export const leaveMatch = (id) => matchRpc('hub_match_leave', id);

// Chess: report a move (and, if the game ended, the result + winner).
export async function chessMove(id, { fen, san, from, to, result, winner }) {
  need();
  const { error } = await db.rpc('hub_chess_move', {
    p_match: id, p_fen: fen, p_san: san, p_from: from, p_to: to,
    p_result: result || null, p_winner: winner || null,
  });
  if (error) throw fail(error);
  await refreshXp();
}
export const chessResign = (id) => matchRpc('hub_chess_resign', id);

// Blackjack battle royale.
export const brStart = (id) => matchRpc('hub_br_start', id);
export const brHit = (id) => matchRpc('hub_br_hit', id);
export const brStand = (id) => matchRpc('hub_br_stand', id);
export const bjCurrent = () => bjRpc('hub_bj_current');

/* ---- crates (CS:GO-style cases) ---- */

// Base tiers, then six prestige tiers topped by EPOC (the rarest of all).
export const CRATE_RARITIES = ['common', 'uncommon', 'rare', 'epic', 'legendary',
  'mythic', 'ancient', 'divine', 'celestial', 'godly', 'epoc'];
// Default drop weights (lower = rarer). Admins can override per item.
const RARITY_WEIGHT = { common: 10000, uncommon: 3000, rare: 1000, epic: 300, legendary: 100,
  mythic: 30, ancient: 10, divine: 4, celestial: 3, godly: 2, epoc: 1 };

const toCrate = (r) => ({ id: r.id, name: r.name || 'Crate', image: r.image_url || null,
  price: Number(r.price) || 0, sort: Number(r.sort) || 0 });
const toItem = (r) => ({ id: r.id, crateId: r.crate_id, name: r.name || 'Item', image: r.image_url || null,
  rarity: CRATE_RARITIES.includes(r.rarity) ? r.rarity : 'common', weight: Number(r.weight) || 1 });

export async function listCrates() {
  if (!db) return [];
  const { data, error } = await db.from('crates').select('*').order('sort').order('created_at').limit(200);
  if (error) throw fail(error);
  return data.map(toCrate);
}
export async function listCrateItems(crateId) {
  if (!db) return [];
  const { data, error } = await db.from('crate_items').select('*').eq('crate_id', crateId).order('created_at').limit(500);
  if (error) throw fail(error);
  return data.map(toItem);
}

async function crateImageUrl(file, url) {
  if (file) return publicUrl('game-images', await upload('game-images', file, randomName(IMG_EXT[file.type] || '.png'), file.type));
  if ((url || '').trim()) return url.trim();
  return undefined;
}

export async function addCrate({ name, price, imageFile, imageUrl }) {
  need(); if (!isStaff()) throw new Error('Only Owners and Admins can manage crates.');
  if (!(name || '').trim()) throw new Error('Give the crate a name.');
  const sort = 0;
  const image = await crateImageUrl(imageFile, imageUrl);
  const row = { name: name.trim(), price: Math.max(0, Math.round(Number(price) || 0)), sort };
  if (image !== undefined) row.image_url = image;
  const { data, error } = await db.from('crates').insert(row).select('*');
  if (error) throw fail(error);
  return toCrate(Array.isArray(data) ? data[0] : data);
}
export async function editCrate(id, { name, price, sort, imageFile, imageUrl }) {
  need(); if (!isStaff()) throw new Error('Only Owners and Admins can manage crates.');
  const patch = {};
  if (name != null && name.trim()) patch.name = name.trim();
  if (price !== undefined && price !== '') patch.price = Math.max(0, Math.round(Number(price) || 0));
  if (sort !== undefined && sort !== '') patch.sort = Math.round(Number(sort) || 0);
  const image = await crateImageUrl(imageFile, imageUrl);
  if (image !== undefined) patch.image_url = image;
  if (!Object.keys(patch).length) return;
  const { error } = await db.from('crates').update(patch).eq('id', id);
  if (error) throw fail(error);
}
export async function deleteCrate(id) {
  need(); if (!isStaff()) throw new Error('Only Owners and Admins can manage crates.');
  const { error } = await db.from('crates').delete().eq('id', id);
  if (error) throw fail(error);
}

export async function addCrateItem(crateId, { name, rarity, weight, imageFile, imageUrl }) {
  need(); if (!isStaff()) throw new Error('Only Owners and Admins can manage crates.');
  if (!(name || '').trim()) throw new Error('Give the item a name.');
  const rar = CRATE_RARITIES.includes(rarity) ? rarity : 'common';
  const w = (weight !== undefined && weight !== '') ? Math.max(1, Math.round(Number(weight) || 1)) : (RARITY_WEIGHT[rar] || 10);
  const image = await crateImageUrl(imageFile, imageUrl);
  const row = { crate_id: crateId, name: name.trim(), rarity: rar, weight: w };
  if (image !== undefined) row.image_url = image;
  const { data, error } = await db.from('crate_items').insert(row).select('*');
  if (error) throw fail(error);
  return toItem(Array.isArray(data) ? data[0] : data);
}
export async function editCrateItem(id, { name, rarity, weight, imageFile, imageUrl }) {
  need(); if (!isStaff()) throw new Error('Only Owners and Admins can manage crates.');
  const patch = {};
  if (name != null && name.trim()) patch.name = name.trim();
  if (rarity && CRATE_RARITIES.includes(rarity)) patch.rarity = rarity;
  if (weight !== undefined && weight !== '') patch.weight = Math.max(1, Math.round(Number(weight) || 1));
  const image = await crateImageUrl(imageFile, imageUrl);
  if (image !== undefined) patch.image_url = image;
  if (!Object.keys(patch).length) return;
  const { error } = await db.from('crate_items').update(patch).eq('id', id);
  if (error) throw fail(error);
}
export async function deleteCrateItem(id) {
  need(); if (!isStaff()) throw new Error('Only Owners and Admins can manage crates.');
  const { error } = await db.from('crate_items').delete().eq('id', id);
  if (error) throw fail(error);
}

// Open a crate: server charges XP and rolls the item.
export async function openCrate(crateId) {
  need(); if (!me) throw new Error('Pick a username first.');
  const { data, error } = await db.rpc('hub_open_crate', { p_crate: crateId });
  if (error) throw fail(error);
  if (data && data.xp != null) me.xp = Number(data.xp) || 0;
  return data;   // { item: {id,name,image,rarity}, xp }
}

export async function listInventory() {
  need(); if (!me) return [];
  const { data, error } = await db.from('crate_inventory').select('*').eq('user_id', me.id).order('obtained_at', { ascending: false }).limit(500);
  if (error) throw fail(error);
  return data.map((r) => ({ id: r.id, name: r.item_name || 'Item', image: r.item_image || null,
    rarity: CRATE_RARITIES.includes(r.rarity) ? r.rarity : 'common', obtainedAt: r.obtained_at }));
}

/* ---- the Selling Hall (player market) ---- */

export async function listMarket() {
  if (!db) return [];
  const { data, error } = await db.from('market_listings').select('*').order('created_at', { ascending: false }).limit(300);
  if (error) throw fail(error);
  return data.map((r) => ({ id: r.id, sellerId: r.seller_id, seller: r.seller_name || 'someone',
    name: r.item_name || 'Item', image: r.item_image || null,
    rarity: CRATE_RARITIES.includes(r.rarity) ? r.rarity : 'common', price: Number(r.price) || 0,
    mine: Boolean(me && r.seller_id === me.id) }));
}

// Put an inventory item up for sale.
export async function listItem(inventoryId, price) {
  need(); if (!me) throw new Error('Pick a username first.');
  const { error } = await db.rpc('hub_market_list', { p_inv: inventoryId, p_price: Math.round(price) });
  if (error) throw fail(error);
}

// Trash (permanently delete) an item from your own inventory. RLS allows a
// player to delete only their own rows, so no one can trash another's items.
export async function trashItem(inventoryId) {
  need(); if (!me) throw new Error('Pick a username first.');
  const { error } = await db.from('crate_inventory').delete().eq('id', inventoryId).eq('user_id', me.id);
  if (error) throw fail(error);
}

// ----- Video section (staff add MP4 links, everyone watches) -----
export async function listVideos() {
  if (!db) return [];
  const { data, error } = await db.from('hub_videos').select('*').order('created_at', { ascending: false }).limit(100);
  if (error) throw fail(error);
  return (data || []).map((r) => ({ id: r.id, title: r.title || 'Video', url: r.url }));
}
export async function addVideo(title, url) {
  need(); if (!isStaff()) throw new Error('Only Owners and Admins can add videos.');
  title = (title || '').trim(); url = (url || '').trim();
  if (!title) throw new Error('Give the video a title.');
  if (!/^https?:\/\//.test(url)) throw new Error('Enter a valid MP4 link (https://…).');
  const { error } = await db.from('hub_videos').insert({ title: title.slice(0, 80), url });
  if (error) throw fail(error);
}
export async function removeVideo(id) {
  need(); if (!isStaff()) throw new Error('Only Owners and Admins can remove videos.');
  const { error } = await db.from('hub_videos').delete().eq('id', id);
  if (error) throw fail(error);
}

// Pull your own listing back.
export async function cancelListing(listingId) {
  need(); if (!me) throw new Error('Pick a username first.');
  const { error } = await db.rpc('hub_market_cancel', { p_listing: listingId });
  if (error) throw fail(error);
}

// Buy someone's listing (XP moves to them, item comes to you).
export async function buyListing(listingId) {
  need(); if (!me) throw new Error('Pick a username first.');
  const { data, error } = await db.rpc('hub_market_buy', { p_listing: listingId });
  if (error) throw fail(error);
  if (data && data.xp != null) me.xp = Number(data.xp) || 0;
  return data;   // { item, price, xp }
}

/* -------------------------------- games ------------------------------- */

const publicUrl = (bucket, path) => db.storage.from(bucket).getPublicUrl(path).data.publicUrl;

function toGame(row) {
  return {
    id: 'g-' + row.id.slice(0, 8),
    rowId: row.id,
    title: row.title,
    description: row.description,
    tags: row.tags || [],
    url: row.url || null,
    fileUrl: row.file_path ? publicUrl('game-files', row.file_path) : null,
    image: row.image_path ? publicUrl('game-images', row.image_path) : (row.image_url || null),
    filePath: row.file_path,
    imagePath: row.image_path,
    accent: '#008080',
    removable: true,
  };
}

export async function listGames() {
  if (!db) return [];
  const { data, error } = await db.from('games').select('*').order('created_at').limit(200);
  if (error) throw fail(error);
  return data.map(toGame);
}

const randomName = (ext) => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2)) + ext;

async function upload(bucket, file, name, contentType) {
  const { error } = await db.storage.from(bucket).upload(name, file, { contentType, cacheControl: '3600', upsert: false });
  if (error) throw fail(error);
  return name;
}

// game: { title, description, tags[], url? , htmlFile? , htmlText? , imageFile? , imageUrl? }
// The game can come from a link, an uploaded .html file, or pasted HTML code.
// The picture can be an uploaded file or an image address — both optional.
export async function addGame({ title, description, tags, url, htmlFile, htmlText, imageFile, imageUrl }) {
  need();
  if (!isStaff()) throw new Error('Only Owners and Admins can add games.');
  if (!title.trim()) throw new Error('Give the game a title.');
  htmlText = (htmlText || '').trim();
  imageUrl = (imageUrl || '').trim();
  const sources = [url, htmlFile, htmlText].filter(Boolean).length;
  if (sources !== 1) throw new Error('Give one of: a link, an HTML file, or pasted HTML code.');
  if (url && !/^https:\/\/\S+$/.test(url)) throw new Error('The link has to start with https://');
  if (htmlFile) {
    if (!/\.html?$/i.test(htmlFile.name)) throw new Error('The game file has to be a .html file.');
    if (htmlFile.size > MAX_HTML_BYTES) throw new Error('The HTML file is over 20 MB.');
  }
  if (htmlText && new Blob([htmlText]).size > MAX_HTML_BYTES) throw new Error('The HTML code is over 20 MB.');
  if (imageFile && imageUrl) throw new Error('Give a picture file or a picture address, not both.');
  if (imageFile) {
    if (!IMAGE_TYPES.includes(imageFile.type)) throw new Error('The picture has to be a PNG, JPG, WebP or GIF.');
    if (imageFile.size > MAX_IMAGE_BYTES) throw new Error('The picture is over 2 MB.');
  }
  if (imageUrl && !/^https:\/\/\S+$/.test(imageUrl)) throw new Error('The picture address has to start with https://');

  let filePath = null, imagePath = null;
  try {
    if (htmlFile) filePath = await upload('game-files', htmlFile, randomName('.html'), 'text/html');
    else if (htmlText) filePath = await upload('game-files', new Blob([htmlText], { type: 'text/html' }), randomName('.html'), 'text/html');
    if (imageFile) imagePath = await upload('game-images', imageFile, randomName(IMG_EXT[imageFile.type]), imageFile.type);
    const { data, error } = await db.from('games').insert({
      title: title.trim().slice(0, 40),
      description: description.trim().slice(0, 200),
      tags: tags.slice(0, 3),
      url: url || null,
      file_path: filePath,
      image_path: imagePath,
      image_url: imagePath ? null : (imageUrl || null),
    }).select().single();
    if (error) throw fail(error);
    return toGame(data);
  } catch (err) {
    // Don't leave orphaned uploads behind if the last step failed.
    if (filePath) db.storage.from('game-files').remove([filePath]).catch(() => {});
    if (imagePath) db.storage.from('game-images').remove([imagePath]).catch(() => {});
    throw err;
  }
}

export async function removeGame(game) {
  need();
  const { data, error } = await db.from('games').delete().eq('id', game.rowId).select('id');
  if (error) throw fail(error);
  if (!data || !data.length) throw new Error('Your rank is not allowed to do that.');
  if (game.filePath) db.storage.from('game-files').remove([game.filePath]).catch(() => {});
  if (game.imagePath) db.storage.from('game-images').remove([game.imagePath]).catch(() => {});
}

const IMG_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' };

// Edit an existing HUB-added game (Owners/Admins). Fields: title, description,
// tags[], url (link games only), imageFile (optional replacement picture).
export async function editGame(game, { title, description, tags, url, imageFile, imageUrl }) {
  need();
  if (!isStaff()) throw new Error('Only Owners and Admins can edit games.');
  if (!title.trim()) throw new Error('Give the game a title.');
  imageUrl = (imageUrl || '').trim();
  const patch = { title: title.trim().slice(0, 40), description: description.trim().slice(0, 200), tags: tags.slice(0, 3) };
  if (game.url) {   // a link game: the URL can be changed (uploaded games keep their file)
    if (!/^https:\/\/\S+$/.test((url || '').trim())) throw new Error('The link has to start with https://');
    patch.url = url.trim();
  }
  if (imageFile && imageUrl) throw new Error('Give a picture file or a picture address, not both.');
  if (imageFile) {
    if (!IMAGE_TYPES.includes(imageFile.type)) throw new Error('The picture has to be a PNG, JPG, WebP or GIF.');
    if (imageFile.size > MAX_IMAGE_BYTES) throw new Error('The picture is over 2 MB.');
  }
  if (imageUrl && !/^https:\/\/\S+$/.test(imageUrl)) throw new Error('The picture address has to start with https://');
  let newImage = null;
  try {
    if (imageFile) { newImage = await upload('game-images', imageFile, randomName(IMG_EXT[imageFile.type]), imageFile.type); patch.image_path = newImage; patch.image_url = null; }
    else if (imageUrl) { patch.image_url = imageUrl; patch.image_path = null; }
    const { data, error } = await db.from('games').update(patch).eq('id', game.rowId).select().single();
    if (error) throw fail(error);
    // swap away from the old stored picture only once the new one is saved
    if ((newImage || imageUrl) && game.imagePath) db.storage.from('game-images').remove([game.imagePath]).catch(() => {});
    return toGame(data);
  } catch (err) {
    if (newImage) db.storage.from('game-images').remove([newImage]).catch(() => {});
    throw err;
  }
}

/* -------------------------------- news --------------------------------- */

// The scrolling news ticker. Everyone reads it; Owners/Admins edit it.
export async function getNews() {
  if (!db) return null;
  const { data, error } = await db.from('settings').select('value').eq('key', 'news').maybeSingle();
  if (error) return null;
  return data ? data.value : null;
}

export async function setNews(text) {
  need();
  if (!isStaff()) throw new Error('Only Owners and Admins can edit the news.');
  const { error } = await db.from('settings').upsert({ key: 'news', value: String(text).slice(0, 2000), updated_at: new Date().toISOString() });
  if (error) throw fail(error);
}

// The splash-page tagline(s). One per line; the page alternates between them.
// Everyone reads it; Owners/Admins edit it.
export async function getSplashText() {
  if (!db) return null;
  const { data, error } = await db.from('settings').select('value').eq('key', 'splash').maybeSingle();
  if (error) return null;
  return data ? data.value : null;
}

export async function setSplashText(text) {
  need();
  if (!isStaff()) throw new Error('Only Owners and Admins can edit the splash tagline.');
  const { error } = await db.from('settings').upsert({ key: 'splash', value: String(text).slice(0, 1000), updated_at: new Date().toISOString() });
  if (error) throw fail(error);
}

/* ------------------------------ play counts ---------------------------- */

// Map of game key -> play count, for sorting the list. Readable signed out.
export async function listPlayCounts() {
  if (!db) return {};
  const { data, error } = await db.from('play_counts').select('game_key, plays');
  if (error) return {};
  const m = {};
  for (const r of data) m[r.game_key] = r.plays;
  return m;
}

// Register one play of a game (built-in or added). Anyone can, best-effort.
export async function recordPlay(gameKey) {
  if (!db || !gameKey) return;
  await db.rpc('hub_play', { p_key: String(gameKey) }).then(() => {}, () => {});
}

/* -------------------------------- comments ----------------------------- */

export const MAX_COMMENT = 500;
// Anyone can delete their own comment; Owners and Admins can delete any.
export const canModerate = () => isStaff();

// One game's comments, newest first, with each author's username and rank.
// Readable signed out.
export async function listComments(gameKey, limit = 100) {
  if (!db || !gameKey) return [];
  const { data, error } = await db.from('hub_comments')
    .select('id, body, game_key, created_at, user_id, username, rank')
    .eq('game_key', String(gameKey))
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw fail(error);
  return data || [];
}

// Map of game key -> comment count, for the badge on each game card.
export async function listCommentCounts() {
  if (!db) return {};
  const { data, error } = await db.from('hub_comment_counts').select('game_key, n');
  if (error) return {};
  const m = {};
  for (const r of data) m[r.game_key] = r.n;
  return m;
}

export async function postComment(gameKey, body) {
  need();
  if (!me) throw new Error('Sign in to post a comment.');
  if (!gameKey) throw new Error('Open a game to comment on it.');
  body = (body || '').trim();
  if (!body) throw new Error('Write something first.');
  const { error } = await db.from('comments').insert({ user_id: me.id, game_key: String(gameKey), body: body.slice(0, MAX_COMMENT) });
  if (error) throw fail(error);
}

export async function deleteComment(id) {
  need();
  const { data, error } = await db.from('comments').delete().eq('id', id).select('id');
  if (error) throw fail(error);
  if (!data || !data.length) throw new Error('You can only delete your own comments.');
}

/* --------------------------- XP & leaderboard -------------------------- */

// Fetch the top players. scope is 'week' or 'all'. Readable even signed out.
export async function leaderboard(scope) {
  if (!db) return [];
  const view = scope === 'all' ? 'hub_board_alltime'
    : scope === 'diamonds' ? 'hub_board_diamonds'
    : scope === 'epic' ? 'hub_board_epic'
    : 'hub_board_weekly';
  const { data, error } = await db.from(view).select('username, rank, pfp, score');
  if (error) throw fail(error);
  // bigint (Epic Points) can arrive as a string from PostgREST — coerce to a number.
  return data.map((r) => ({ ...r, pfp: r.pfp || 'classic', score: Number(r.score) || 0 }));
}

// Report the player's best Epic Points from the clicker (only ever increases).
export async function reportEpic(points) {
  if (!db || !me || !(points > 0)) return;
  await db.rpc('hub_set_epic', { p_points: Math.floor(points) }).then(() => {}, () => {});
  me.epicPoints = Math.max(me.epicPoints || 0, Math.floor(points));
}

// Report active play time (seconds) and bank the XP / diamonds it earned.
export async function reportActiveTime(seconds) {
  if (!db || !me || !(seconds > 0)) return;
  const { data, error } = await db.rpc('hub_award_active', { p_seconds: Math.round(seconds) });
  if (error) return;                     // earning is best-effort; never block play
  const row = data && data[0];
  if (row) { me.xp = row.xp; me.weeklyXp = row.weekly_xp; me.diamonds = row.diamonds; }
}

// First play of a game each day earns the variety bonus. Safe to call every open.
export async function reportVariety(gameKey) {
  if (!db || !me || !gameKey) return false;
  const { data, error } = await db.rpc('hub_award_variety', { p_game_key: String(gameKey) });
  if (error) return false;
  const row = data && data[0];
  if (row) { me.xp = row.xp; me.weeklyXp = row.weekly_xp; }
  return Boolean(row && row.awarded);
}

// Flat XP for opening a game — every play, replays included (server rate-limits
// to once every 20s so it can't be farmed by opening and closing instantly).
export const PLAY_XP = 15;
export async function awardPlay(gameKey) {
  if (!db || !me || !gameKey) return false;
  const { data, error } = await db.rpc('hub_award_play', { p_game_key: String(gameKey) });
  if (error) return false;
  const row = data && data[0];
  if (row) { me.xp = row.xp; me.weeklyXp = row.weekly_xp; }
  return Boolean(row && row.awarded);
}

// Splash widgets ------------------------------------------------------------
// Top N players by XP (from the public leaderboard view).
export async function topPlayers(n = 3) {
  if (!db) return [];
  const { data, error } = await db.from('hub_board_alltime').select('username, pfp, score, rank').limit(n);
  if (error) return [];
  return data || [];
}

// The rarest loot-case items currently owned, with their owners.
export async function topItems(n = 6) {
  if (!db) return [];
  const { data, error } = await db.rpc('hub_top_items', { p_limit: n });
  if (error) return [];
  return data || [];
}

// The live stock ticker (display-only; prices drift server-side).
export async function stocks() {
  if (!db) return [];
  const { data, error } = await db.rpc('hub_stocks');
  if (error) return [];
  return data || [];
}

// Read one player's current point totals (public, readable by anyone).
export async function getPoints(username) {
  if (!db || !username) return null;
  const { data, error } = await db.from('profiles')
    .select('username, xp, diamonds, epic_points').ilike('username', String(username).replace(/_/g, '\\_')).limit(1);
  if (error) throw fail(error);
  const r = data && data[0];
  return r ? { username: r.username, xp: Number(r.xp) || 0, diamonds: Number(r.diamonds) || 0, epic: Number(r.epic_points) || 0 } : null;
}

// Owner-only: set a player's XP, Diamonds and Epic Points by hand. Pass numbers;
// leave a field undefined to keep it. Returns the saved totals.
export async function setPoints(username, { xp, diamonds, epic } = {}) {
  need();
  const { data, error } = await db.rpc('hub_set_points', {
    p_username: String(username),
    p_xp: xp == null ? null : Math.max(0, Math.round(xp)),
    p_diamonds: diamonds == null ? null : Math.max(0, Math.round(diamonds)),
    p_epic: epic == null ? null : Math.max(0, Math.round(epic)),
  });
  if (error) throw fail(error);
  const row = data && data[0];
  // If the Owner edited their own totals, keep the local copy in step.
  if (row && me && me.username && me.username.toLowerCase() === String(username).toLowerCase()) {
    me.xp = row.xp; me.diamonds = row.diamonds; me.epicPoints = Number(row.epic_points) || 0;
  }
  return row;
}

// Claim today's daily reward. Returns { claimed, reward, streak } or null.
export async function claimDaily() {
  need();
  const { data, error } = await db.rpc('hub_claim_daily');
  if (error) throw fail(error);
  const row = data && data[0];
  if (row) {
    me.diamonds = row.diamonds;
    me.streak = row.streak;
    if (row.claimed) me.lastReward = utcToday();
  }
  return row;
}
