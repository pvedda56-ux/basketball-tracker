/* Data layer. Everything lives in the phone's own storage (IndexedDB), so
   nothing here needs a connection. Tables follow Section 9 of the spec:
   players, teams, games, statEvents. Phase 2 (game log + Google Sheet sync)
   reads from these same tables; each game carries a `synced` flag for it. */
(function () {
  'use strict';

  /* Each family account gets its own storage area on this device, so two families never mix.
     localStorage only remembers WHICH area is in use and which account owns which area. */
  const FIRST_DB = 'basketball-tracker';
  let DB_NAME = FIRST_DB;
  try { DB_NAME = localStorage.getItem('bt-db') || FIRST_DB; } catch (e) { /* private mode: stay on the first area */ }
  function accounts() { try { return JSON.parse(localStorage.getItem('bt-accounts') || '{}') || {}; } catch (e) { return {}; } }
  function areaFor(email) { return accounts()[email] || (FIRST_DB + ':' + email); }
  function remember(email, name) { const m = accounts(); m[email] = name; localStorage.setItem('bt-accounts', JSON.stringify(m)); }
  function setActive(name) { localStorage.setItem('bt-db', name); }
  const DB_VERSION = 1;
  let db = null;

  function open() { return openArea(DB_NAME).then((d) => { db = d; return d; }); }
  /* Write one record into another account's storage area (used when switching accounts). */
  async function putInto(name, store, rec) {
    const d = await openArea(name);
    try {
      await new Promise((resolve, reject) => {
        const tx = d.transaction(store, 'readwrite');
        tx.objectStore(store).put(rec);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally { d.close(); }
  }
  function openArea(name) {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(name, DB_VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('players')) d.createObjectStore('players', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('teams')) d.createObjectStore('teams', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('games')) {
          const g = d.createObjectStore('games', { keyPath: 'id' });
          g.createIndex('status', 'status');
          g.createIndex('teamId', 'teamId');
        }
        if (!d.objectStoreNames.contains('statEvents')) {
          const e = d.createObjectStore('statEvents', { keyPath: 'id' });
          e.createIndex('gameId', 'gameId');
        }
        if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'key' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function run(store, mode, fn) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const result = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(result && 'result' in result ? result.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Save was cancelled'));
    });
  }

  const all = (store) => run(store, 'readonly', (s) => s.getAll());
  const get = (store, id) => run(store, 'readonly', (s) => s.get(id));
  const put = (store, obj) => run(store, 'readwrite', (s) => s.put(obj));
  const del = (store, id) => run(store, 'readwrite', (s) => s.delete(id));
  const byIndex = (store, index, value) => run(store, 'readonly', (s) => s.index(index).getAll(value));

  /* Delete a game and every event that belongs to it. */
  function deleteGame(gameId) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['games', 'statEvents'], 'readwrite');
      tx.objectStore('games').delete(gameId);
      const idx = tx.objectStore('statEvents').index('gameId');
      const cur = idx.openCursor(IDBKeyRange.only(gameId));
      cur.onsuccess = () => {
        const c = cur.result;
        if (c) { c.delete(); c.continue(); }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  const DEFAULT_SETTINGS = {
    key: 'settings',
    enabledStats: {
      '2pt': true, '3pt': true, ft: true, oreb: true, dreb: true, ast: true, stl: true,
      blk: true, to: true, foul: true, defl: true, charge: true
    },
    trackMinutes: true,
    trackScore: true
  };

  /* First run: one player and the two teams. Names and numbers stay blank
     until they are typed in under Settings. */
  async function seed() {
    const players = await all('players');
    if (!players.length) {
      await put('players', { id: 'player-1', name: '', jerseys: {}, positions: '' });
    }
    const teams = await all('teams');
    if (!teams.length) {
      await put('teams', {
        id: 'travel', name: 'City Travel', type: 'City Travel', season: '',
        periodFormat: 'halves', periodMinutes: null, foulLimit: 5, order: 1
      });
      await put('teams', {
        id: 'aau', name: 'AAU', type: 'AAU', season: '',
        periodFormat: 'halves', periodMinutes: null, foulLimit: 5, order: 2
      });
    }
    // Third team, for pickup games. Added on every device that does not have it yet.
    if (!(await get('teams', 'open'))) {
      await put('teams', {
        id: 'open', name: 'Open Run', type: 'Pickup', season: '',
        periodFormat: 'halves', periodMinutes: null, foulLimit: 5, order: 3
      });
    }
    const settings = await get('meta', 'settings');
    if (!settings) await put('meta', DEFAULT_SETTINGS);
  }

  window.DB = { open, all, get, put, del, byIndex, deleteGame, seed, DEFAULT_SETTINGS, putInto, areaFor, remember, setActive, areaName: () => DB_NAME };
})();
