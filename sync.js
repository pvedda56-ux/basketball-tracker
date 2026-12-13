/* Sync with the shared family database (Supabase).
   The phone's own storage stays the source during a game; this copies games up
   and down whenever there is a connection. A whole game travels together with
   its taps, and the copy that was changed most recently wins. */
(function () {
  'use strict';

  const cfg = window.APP_CONFIG || {};
  const BASE = String(cfg.SUPABASE_URL || '').replace(/\/+$/, '');
  const KEY = String(cfg.SUPABASE_KEY || '');
  const configured = !!(BASE && KEY);

  const FIELDS = {
    id: 'id', playerId: 'player_id', teamId: 'team_id', season: 'season', opponent: 'opponent',
    location: 'location', date: 'date', startedAt: 'started_at', endedAt: 'ended_at', status: 'status',
    periodFormat: 'period_format', periodMinutes: 'period_minutes', foulLimit: 'foul_limit',
    period: 'period', ourScore: 'our_score', theirScore: 'their_score', result: 'result',
    starter: 'starter', minutes: 'minutes', deviceId: 'device_id', deleted: 'deleted', updatedAt: 'updated_at'
  };

  let session = null;
  let busy = false;
  let again = false;
  const state = { lastAt: null, error: null, profileError: null };
  let onChange = function () {};

  async function load() {
    session = (await DB.get('meta', 'session')) || null;
    const l = await DB.get('meta', 'lastSync');
    if (l) state.lastAt = l.at;
  }

  /* ---------- sign-in ---------- */
  async function authCall(grant, body) {
    const res = await fetch(BASE + '/auth/v1/token?grant_type=' + grant, {
      method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e = new Error(j.error_description || j.msg || j.message || ('Sign-in failed (' + res.status + ')'));
      e.status = res.status;
      throw e;
    }
    return j;
  }
  const sessionRec = (j, email) => ({
    key: 'session', access_token: j.access_token, refresh_token: j.refresh_token,
    expires_at: Date.now() + (j.expires_in || 3600) * 1000, email: (j.user && j.user.email) || email
  });
  async function setSession(j, email) {
    session = sessionRec(j, email);
    await DB.put('meta', session);
  }
  /* Signing in with a DIFFERENT family account than the one whose games are on this device
     moves to that account's own storage area. Returns { switched: true } and the page must reload. */
  async function signIn(email, password) {
    if (!configured) throw new Error('The family database is not set up yet.');
    const j = await authCall('password', { email: email, password: password });
    const who = String((j.user && j.user.email) || email).toLowerCase();
    const owner = await DB.get('meta', 'owner');
    if (owner && owner.email !== who) {
      const area = DB.areaFor(who);
      await DB.putInto(area, 'meta', sessionRec(j, email));
      await DB.putInto(area, 'meta', { key: 'owner', email: who });
      DB.remember(who, area);
      DB.setActive(area);
      return { switched: true };
    }
    await setSession(j, email);
    state.error = null;
    return { switched: false };
  }
  async function signOut() {
    session = null;
    await DB.del('meta', 'session');
  }
  async function token() {
    if (!session) throw new Error('Not signed in');
    if (session.expires_at - 60000 < Date.now()) {
      try {
        await setSession(await authCall('refresh_token', { refresh_token: session.refresh_token }), session.email);
      } catch (e) {
        if (e.status) { await signOut(); throw new Error('Signed out. Sign in again in Settings.'); }
        throw e; // no connection: keep the sign-in and try later
      }
    }
    return session.access_token;
  }

  async function rest(method, path, body, prefer) {
    const t = await token();
    const headers = { apikey: KEY, Authorization: 'Bearer ' + t };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (prefer) headers.Prefer = prefer;
    const res = await fetch(BASE + '/rest/v1/' + path, {
      method: method, headers: headers, body: body === undefined ? undefined : JSON.stringify(body)
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      let msg = txt;
      try { msg = JSON.parse(txt).message || txt; } catch (e) { /* keep text */ }
      throw new Error('Family database said: ' + (msg || res.status));
    }
    return method === 'GET' ? res.json() : null;
  }

  /* ---------- row <-> record ---------- */
  function toRow(g) {
    const r = {};
    for (const k in FIELDS) r[FIELDS[k]] = g[k] === undefined ? null : g[k];
    r.deleted = !!g.deleted;
    return r;
  }
  function fromRow(r) {
    const g = {};
    for (const k in FIELDS) g[k] = r[FIELDS[k]];
    return g;
  }
  function eventToRow(e) {
    return { id: e.id, game_id: e.gameId, player_id: e.playerId || null, stat: e.stat,
      value: e.value == null ? null : String(e.value), period: e.period, ts: e.ts };
  }
  function eventFromRow(r) {
    let v = r.value;
    if (r.stat === 'score_us' || r.stat === 'score_them') v = Number(v) || 0;
    else if (v === '1') v = 1;
    return { id: r.id, gameId: r.game_id, playerId: r.player_id, stat: r.stat, value: v, period: r.period, ts: Number(r.ts) };
  }

  /* ---------- the sync itself ---------- */
  async function pushGame(g) {
    const stamp = g.updatedAt; // taps made while this runs bump updatedAt, so they go next time
    const events = g.deleted ? [] : await DB.byIndex('statEvents', 'gameId', g.id);
    await rest('DELETE', 'stat_events?game_id=eq.' + encodeURIComponent(g.id));
    if (events.length) await rest('POST', 'stat_events', events.map(eventToRow), 'resolution=merge-duplicates');
    const row = toRow(g);
    row.updated_at = stamp;
    await rest('POST', 'games', [row], 'resolution=merge-duplicates'); // game row goes last: it is the "this is complete" marker
    const now = await DB.get('games', g.id);
    if (now) { now.syncedAt = stamp; await DB.put('games', now); }
  }

  async function pullGame(row) {
    const g = fromRow(row);
    g.syncedAt = g.updatedAt;
    const rows = g.deleted ? [] : await rest('GET', 'stat_events?select=*&order=ts.asc&game_id=eq.' + encodeURIComponent(g.id));
    await DB.deleteGame(g.id);
    for (const r of rows) await DB.put('statEvents', eventFromRow(r));
    await DB.put('games', g);
  }

  /* ---------- player and team settings (name, jersey numbers, team names, format) ---------- */
  const TEAM_DEFAULT_NAMES = { travel: 'City Travel', aau: 'AAU', open: 'Open Run' };
  function edited(item) {
    const r = item.rec;
    if (item.store === 'players') {
      return !!(r.name || r.positions || Object.keys(r.jerseys || {}).some((k) => r.jerseys[k]));
    }
    return r.name !== TEAM_DEFAULT_NAMES[r.id] || !!r.season || r.periodFormat !== 'halves' ||
      r.periodMinutes != null || r.foulLimit !== 5;
  }
  async function syncProfile() {
    const remote = await rest('GET', 'profiles?select=key,data,updated_at');
    const byKey = {};
    for (const r of remote) byKey[r.key] = r;
    const items = [];
    const player = (await DB.all('players'))[0];
    if (player) items.push({ key: 'player', store: 'players', rec: player });
    for (const t of await DB.all('teams')) items.push({ key: 'team:' + t.id, store: 'teams', rec: t });
    let pulled = 0;
    for (const it of items) {
      // filled in before settings were shared: give it a low stamp so it uploads once
      if (!it.rec.updatedAt && edited(it)) { it.rec.updatedAt = 1; await DB.put(it.store, it.rec); }
      const mineAt = it.rec.updatedAt || 0;
      const r = byKey[it.key];
      const theirsAt = r ? Number(r.updated_at) : 0;
      if (mineAt > theirsAt) {
        await rest('POST', 'profiles?on_conflict=owner_id,key',
          [{ key: it.key, data: it.rec, updated_at: mineAt }], 'resolution=merge-duplicates');
      } else if (theirsAt > mineAt) {
        await DB.put(it.store, Object.assign({}, r.data, { id: it.rec.id, updatedAt: theirsAt }));
        pulled++;
      }
    }
    // Post-game notes, one row per game (key "notes:<game id>"). Kept apart from the game's
    // stats so writing notes on one device never overwrites taps or scores from another.
    let notesPulled = 0;
    const localNotes = {};
    // Video line-ups and the highlight reel list travel the same way (key "video:<game id>"). Only the list: never the videos.
    const shared = (k) => k.indexOf('notes:') === 0 || k.indexOf('video:') === 0;
    for (const m of await DB.all('meta')) if (shared(m.key)) localNotes[m.key] = m;
    for (const k in localNotes) {
      const mineAt = localNotes[k].updatedAt || 0;
      const theirsAt = byKey[k] ? Number(byKey[k].updated_at) : 0;
      if (mineAt > theirsAt) {
        await rest('POST', 'profiles?on_conflict=owner_id,key',
          [{ key: k, data: localNotes[k], updated_at: mineAt }], 'resolution=merge-duplicates');
      }
    }
    for (const r of remote) {
      if (!shared(r.key)) continue;
      const mineAt = localNotes[r.key] ? (localNotes[r.key].updatedAt || 0) : 0;
      if (Number(r.updated_at) > mineAt) {
        await DB.put('meta', Object.assign({}, r.data, { key: r.key, updatedAt: Number(r.updated_at) }));
        notesPulled++;
      }
    }
    return { settings: pulled, notes: notesPulled };
  }

  async function run() {
    let profilePulled = 0, notesPulled = 0;
    // Games go first. If the games on this device belong to another family account, the database
    // refuses them and we stop here, before any names, notes or links are copied into the wrong account.
    const remote = await rest('GET', 'games?select=*');
    const remoteById = {};
    for (const r of remote) remoteById[r.id] = r;
    const local = await DB.all('games');
    const localById = {};
    let pushed = 0, pulled = 0;
    for (const g of local) {
      localById[g.id] = g;
      const r = remoteById[g.id];
      if (!r || g.updatedAt > Number(r.updated_at)) { await pushGame(g); pushed++; }
    }
    for (const r of remote) {
      const g = localById[r.id];
      if (!g || Number(r.updated_at) > g.updatedAt) { await pullGame(r); pulled++; }
      else if (g.syncedAt !== g.updatedAt && Number(r.updated_at) === g.updatedAt) { g.syncedAt = g.updatedAt; await DB.put('games', g); }
    }
    // A clean game sync proves this device's games belong to this account: remember that.
    if (!(await DB.get('meta', 'owner'))) {
      const who = String(session.email || '').toLowerCase();
      if (who) { await DB.put('meta', { key: 'owner', email: who }); DB.remember(who, DB.areaName()); }
    }
    try { const p = await syncProfile(); profilePulled = p.settings; notesPulled = p.notes; state.profileError = null; }
    catch (e) { console.error(e); state.profileError = (e && e.message) || 'unknown problem'; }
    return { pushed: pushed, pulled: pulled, profilePulled: profilePulled, notesPulled: notesPulled };
  }

  /* Ask for a sync. Safe to call often; only one runs at a time. */
  async function kick() {
    if (!configured || !session) return;
    if (busy) { again = true; return; }
    if (navigator.onLine === false) { onChange({ pulled: 0 }); return; }
    busy = true;
    let result = { pushed: 0, pulled: 0 };
    try {
      result = await run();
      state.error = null;
      state.lastAt = Date.now();
      await DB.put('meta', { key: 'lastSync', at: state.lastAt });
    } catch (e) {
      console.error(e);
      state.error = (e && e.message) || 'unknown problem';
      if (/Failed to fetch|NetworkError|Load failed/i.test(state.error)) state.error = 'could not reach the family database';
      else if (/row-level security/i.test(state.error)) state.error = 'the games on this device belong to a DIFFERENT family account, so nothing was copied. Sign out, then sign in with the account these games were scored under';
    }
    busy = false;
    onChange(result);
    if (again) { again = false; kick(); }
  }

  /* One plain sentence for the screen. Never claims "synced" when it isn't. */
  async function statusText() {
    if (!configured) return 'Family sharing is not set up. Games are saved on this phone only.';
    if (!session) return 'Not signed in. Games are saved on this phone only.';
    const games = await DB.all('games');
    const waiting = games.filter((g) => g.syncedAt !== g.updatedAt).length;
    const wait = waiting ? waiting + (waiting === 1 ? ' game' : ' games') + ' waiting to upload. ' : '';
    if (busy) return 'Syncing…';
    if (state.error) return 'SYNC FAILED: ' + state.error + '. ' + wait + 'Games are still safe on this phone.';
    if (navigator.onLine === false) return 'No connection. ' + wait + 'Will sync when there is signal.';
    if (waiting) return wait;
    if (state.profileError) return 'Games synced, but notes, names and team settings did NOT: ' + state.profileError;
    if (!state.lastAt) return 'Signed in. Not synced yet.';
    return 'Synced with the family account at ' +
      new Date(state.lastAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + '.';
  }

  window.addEventListener('online', kick);

  window.Sync = {
    configured: configured, load: load, signIn: signIn, signOut: signOut, kick: kick, statusText: statusText,
    email: () => (session ? session.email : null),
    signedIn: () => !!session,
    setOnChange: (fn) => { onChange = fn; }
  };
})();
