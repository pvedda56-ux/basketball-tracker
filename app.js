/* Screens: Home (start a game), Board (live tracker), Summary, Settings. */
(function () {
  'use strict';

  const APP_VERSION = 18; // shown on screen so we can tell which version a device is running
  const app = document.getElementById('app');
  const toastEl = document.getElementById('toast');

  const SHOTS = [
    { key: '2pt', label: '2-PT', short: '2' },
    { key: '3pt', label: '3-PT', short: '3' },
    { key: 'ft', label: 'Free throw', short: 'FT' }
  ];
  const GROUPS = [
    { title: 'Rebounds', stats: [
      { key: 'oreb', label: 'Off. rebound', btn: 'OFF REB' },
      { key: 'dreb', label: 'Def. rebound', btn: 'DEF REB' } ] },
    { title: 'Playmaking / Defense', stats: [
      { key: 'ast', label: 'Assist', btn: 'ASSIST' },
      { key: 'stl', label: 'Steal', btn: 'STEAL' },
      { key: 'blk', label: 'Block', btn: 'BLOCK' },
      { key: 'defl', label: 'Deflection', btn: 'DEFLECT' },
      { key: 'charge', label: 'Charge taken', btn: 'CHARGE' } ] },
    { title: 'Fouls / Turnovers', stats: [
      { key: 'foul', label: 'Foul', btn: 'FOUL' },
      { key: 'to', label: 'Turnover', btn: 'TURNOVER' } ] }
  ];
  const TOGGLE_LIST = [
    ['2pt', '2-pt shots'], ['3pt', '3-pt shots'], ['ft', 'Free throws'],
    ['oreb', 'Offensive rebounds'], ['dreb', 'Defensive rebounds'], ['ast', 'Assists'],
    ['stl', 'Steals'], ['blk', 'Blocks'], ['defl', 'Deflections'], ['charge', 'Charges taken'],
    ['foul', 'Fouls'], ['to', 'Turnovers']
  ];

  const S = {
    view: 'home', teams: [], player: null, settings: null,
    game: null, events: [], games: [], scoreOpen: false,
    newTeamId: null, saveError: false, seasonRows: [], video: null, videoCount: 0, notes: null, notesByGame: {}, sFilter: 'all', sSeason: 'all', from: 'home', deviceId: null, syncText: ''
  };

  /* ---------- helpers ---------- */
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
    : 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  const teamOf = (id) => S.teams.find((t) => t.id === id);
  const on = (key) => S.settings.enabledStats[key] !== false;
  const mine = (g) => !g.deviceId || g.deviceId === S.deviceId; // scored on this phone?
  const basePeriods = (fmt) => (fmt === 'quarters' ? ['Q1', 'Q2', 'Q3', 'Q4'] : ['H1', 'H2']);

  let toastTimer = null;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1400);
  }

  function describe(e) {
    if (e.stat === 'court') return e.value === 'in' ? 'Checked IN' : 'Checked OUT';
    if (e.stat === 'score_us') return 'Teammates +' + e.value;
    if (e.stat === 'score_them') return 'Opponent +' + e.value;
    const shot = SHOTS.find((s) => s.key === e.stat);
    if (shot) return shot.label + (e.value === 'made' ? ' MADE' : ' missed');
    for (const g of GROUPS) {
      const st = g.stats.find((x) => x.key === e.stat);
      if (st) return st.label;
    }
    return e.stat;
  }
  const timeOfDay = (ts) => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const dateStr = (ts) => new Date(ts).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

  /* ---------- keep the screen awake during a live game ---------- */
  let wakeLock = null;
  async function wakeOn() {
    if (!('wakeLock' in navigator) || wakeLock) return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch (err) { wakeLock = null; }
  }
  function wakeOff() { if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; } }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && S.view === 'board') wakeOn();
  });

  /* ---------- saving ---------- */
  function saveFailed(err) {
    console.error(err);
    S.saveError = true;
    render();
  }
  function saveGame() {
    S.game.updatedAt = Date.now();
    return DB.put('games', S.game).catch(saveFailed);
  }

  function record(stat, value, quiet) {
    const g = S.game;
    const ev = {
      id: uid(), gameId: g.id, playerId: g.playerId, stat: stat, value: value,
      period: g.period, ts: Date.now()
    };
    S.events.push(ev);
    DB.put('statEvents', ev).catch(saveFailed);
    saveGame();
    if (navigator.vibrate) navigator.vibrate(12);
    render(); // the bar at the bottom shows "Last: ..." so no pop-up is needed
    return ev;
  }

  function removeEvent(id) {
    const i = S.events.findIndex((e) => e.id === id);
    if (i === -1) return;
    const ev = S.events[i];
    S.events.splice(i, 1);
    DB.del('statEvents', id).catch(saveFailed);
    saveGame();
    toast('Removed: ' + describe(ev));
    render();
  }

  /* ---------- periods ---------- */
  function shiftPeriod(dir) {
    const g = S.game;
    const base = basePeriods(g.periodFormat);
    let next;
    const i = base.indexOf(g.period);
    if (i !== -1) {
      if (dir > 0) next = i < base.length - 1 ? base[i + 1] : 'OT1';
      else next = i > 0 ? base[i - 1] : null;
    } else {
      const n = parseInt(g.period.replace('OT', ''), 10) || 1;
      if (dir > 0) next = 'OT' + (n + 1);
      else next = n > 1 ? 'OT' + (n - 1) : base[base.length - 1];
    }
    if (!next) return;
    // Stop his court clock at the break so halftime isn't counted as minutes.
    const wasIn = Stats.onCourt(S.events);
    if (wasIn) record('court', 'out', true);
    g.period = next;
    saveGame();
    toast(next + (wasIn ? ' — clock stopped, tap IN when he is back on' : ''));
    render();
  }

  /* ---------- game start / end ---------- */
  async function startGame(form) {
    const team = teamOf(S.newTeamId);
    if (!team) { toast('Pick a team first'); return; }
    const now = Date.now();
    const g = {
      id: uid(), playerId: S.player.id, teamId: team.id,
      season: team.season || '',
      opponent: form.opponent.value.trim(), location: form.location.value.trim(),
      date: now, startedAt: now, endedAt: null, status: 'live',
      periodFormat: team.periodFormat, periodMinutes: team.periodMinutes, foulLimit: team.foulLimit,
      period: basePeriods(team.periodFormat)[0],
      ourScore: null, theirScore: null, result: null, starter: null, minutes: null,
      deviceId: S.deviceId, deleted: false, updatedAt: now
    };
    try { await DB.put('games', g); } catch (err) { saveFailed(err); return; }
    S.game = g; S.events = []; S.scoreOpen = false;
    go('board');
  }

  function endGame() {
    if (!window.confirm('End this game and see the summary?')) return;
    const g = S.game;
    if (Stats.onCourt(S.events)) record('court', 'out', true);
    const t = Stats.totals(S.events);
    g.status = 'final';
    g.endedAt = Date.now();
    if (t.hasScore && g.ourScore == null && g.theirScore == null) {
      g.ourScore = t.us; g.theirScore = t.them;
    }
    finishFields(g);
    saveGame().then(() => Sync.kick());
    go('summary');
  }

  function finishFields(g) {
    g.minutes = Math.round(Stats.courtMs(S.events, g.endedAt || Date.now()) / 6000) / 10;
    if (g.ourScore != null && g.theirScore != null) {
      g.result = g.ourScore > g.theirScore ? 'W' : g.ourScore < g.theirScore ? 'L' : 'T';
    } else g.result = null;
  }

  async function openGame(id, view) {
    const g = await DB.get('games', id);
    if (!g) return;
    const evs = await DB.byIndex('statEvents', 'gameId', id);
    evs.sort((a, b) => a.ts - b.ts);
    S.game = g; S.events = evs;
    S.notes = (await DB.get('meta', noteKey(id))) || null;
    const vm = await DB.get('meta', videoKey(id));
    S.videoCount = vm ? vm.videos.length : 0;
    S.links = linksOf(vm);
    if (S.view === 'season' || S.view === 'home') S.from = S.view;
    go(view || (g.status === 'live' ? 'board' : 'summary'));
  }

  async function go(view) {
    if (EXP && view !== 'video') EXP.cancel = true; // leaving the screen stops an export
    S.view = view;
    if (view !== 'video' && videoEl) videoEl.pause();
    if (view === 'board') wakeOn(); else wakeOff();
    if (view === 'home') {
      S.games = (await DB.all('games')).filter((g) => !g.deleted).sort((a, b) => b.date - a.date);
      await loadNotesMap();
    }
    if (view === 'season') await loadSeason();
    if (view === 'home' || view === 'settings') { S.syncText = await Sync.statusText(); Sync.kick(); }
    render();
    window.scrollTo(0, 0);
  }

  /* ---------- screens ---------- */
  function render() {
    if (EXP && S.view === 'video' && document.getElementById('exportslot')) return; // never redraw under a running export
    let html = '';
    if (S.saveError) {
      html += '<div class="alert">A tap did NOT save to this phone. Storage may be full or blocked. ' +
        'Write down the last stat and reload the page.</div>';
    }
    if (S.view === 'board') html += boardView();
    else if (S.view === 'summary') html += summaryView();
    else if (S.view === 'settings') html += settingsView();
    else if (S.view === 'season') html += seasonView();
    else if (S.view === 'notes') html += notesView();
    else if (S.view === 'video') html += videoView();
    else html += homeView();
    app.innerHTML = html;
    const slot = document.getElementById('videoslot'); // the player is kept between redraws so it holds its place
    if (slot && videoEl) slot.appendChild(videoEl);
  }

  function homeView() {
    const live = S.games.find((g) => g.status === 'live' && mine(g));
    const elsewhere = S.games.filter((g) => g.status === 'live' && !mine(g));
    const done = S.games.filter((g) => g.status === 'final');
    let h = '<header class="bar"><h1>🏀 Stat Tracker</h1>' +
      '<button class="ghost" data-a="settings">Settings</button></header><main>';
    if (live) {
      const t = teamOf(live.teamId);
      h += '<section class="card"><h2>Game in progress</h2><p class="muted">' +
        esc(t ? t.name : '') + ' vs ' + esc(live.opponent || 'opponent not entered') + ' · ' + esc(dateStr(live.date)) +
        '</p><button class="big primary" data-a="open" data-id="' + live.id + '">Resume game</button></section>';
    } else {
      h += '<section class="card"><h2>Start a game</h2><form id="newgame" autocomplete="off">' +
        '<div class="label">Team</div><div class="seg">';
      for (const t of S.teams) {
        h += '<button type="button" class="' + (S.newTeamId === t.id ? 'sel' : '') + '" data-a="pickteam" data-id="' +
          t.id + '">' + esc(t.name) + '</button>';
      }
      h += '</div><label class="label" for="opp">Opponent</label>' +
        '<input id="opp" name="opponent" type="text" placeholder="Who are they playing?" enterkeyhint="done">' +
        '<label class="label" for="loc">Location / tournament (optional)</label>' +
        '<input id="loc" name="location" type="text" enterkeyhint="done">' +
        '<button class="big primary" type="submit">Start Game</button></form></section>';
    }
    if (elsewhere.length) {
      h += '<section class="card"><h2>Being scored on another phone</h2>';
      for (const g of elsewhere) {
        const t = teamOf(g.teamId);
        h += '<button class="gamerow" data-a="open" data-view="summary" data-id="' + g.id + '"><span><b>vs ' +
          esc(g.opponent || 'opponent not entered') + '</b><small>' + esc(dateStr(g.date)) + ' · ' +
          esc(t ? t.name : '') + '</small></span><span class="muted">in progress ›</span></button>';
      }
      h += '</section>';
    }
    h += '<section class="card"><h2>Finished games</h2>' +
      (done.length ? '<button class="big seasonbtn" data-a="season">Season log and averages</button>' : '');
    if (!done.length) h += '<p class="muted">No finished games on this phone yet.</p>';
    for (const g of done) {
      const t = teamOf(g.teamId);
      const score = (g.ourScore != null && g.theirScore != null)
        ? (g.result ? g.result + ' ' : '') + g.ourScore + '–' + g.theirScore : 'score not entered';
      h += '<button class="gamerow" data-a="open" data-id="' + g.id + '"><span><b>vs ' +
        esc(g.opponent || 'opponent not entered') + '</b><small>' + esc(dateStr(g.date)) + ' · ' +
        esc(t ? t.name : '') + (hasNotes(S.notesByGame[g.id]) ? ' · notes ✓' : ' · no notes yet') + '</small></span><span class="muted">' + esc(score) + ' ›</span></button>';
    }
    h += '</section><p class="muted small syncline" id="syncline">' + esc(S.syncText) + '</p>' +
      '<p class="muted small syncline">App version ' + APP_VERSION + '</p></main>';
    return h;
  }

  function countBtn(st, count, cls) {
    return '<button class="tap ' + (cls || '') + '" data-a="stat" data-stat="' + st.key + '">' +
      '<span>' + st.btn + '</span><b>' + count + '</b></button>';
  }

  function boardView() {
    const g = S.game;
    const team = teamOf(g.teamId);
    const t = Stats.totals(S.events);
    const inNow = Stats.onCourt(S.events);
    const limit = g.foulLimit;

    let h = '<header class="top"><div class="toprow">' +
      '<button class="ghost" data-a="home" aria-label="Home">‹ Home</button>' +
      '<div class="matchup"><b>vs ' + esc(g.opponent || 'opponent not entered') + '</b><small>' +
      esc(team ? team.name : '') + '</small></div>' +
      '<div class="pts"><b>' + t.pts + '</b><small>PTS</small></div></div>' +
      '<div class="toprow ctl">' +
      '<div class="period"><button data-a="pprev" aria-label="Previous period">‹</button><span>' + esc(g.period) +
      '</span><button data-a="pnext" aria-label="Next period">›</button></div>';
    if (S.settings.trackScore) {
      h += '<button class="scorebtn" data-a="togglescore"><small>US</small> ' + t.us + ' – ' + t.them +
        ' <small>THEM</small></button>';
    }
    if (S.settings.trackMinutes) {
      h += '<button class="court ' + (inNow ? 'in' : '') + '" data-a="court"><small>' + (inNow ? 'ON COURT' : 'ON BENCH') +
        '</small><span id="clock">' + Stats.clock(Stats.courtMs(S.events, Date.now())) + '</span></button>';
    }
    h += '</div>';
    if (S.settings.trackScore && S.scoreOpen) {
      h += '<div class="scorepanel"><div><span>Teammates scored</span>' +
        [1, 2, 3].map((n) => '<button data-a="score" data-side="score_us" data-n="' + n + '">+' + n + '</button>').join('') +
        '</div><div><span>Opponent scored</span>' +
        [1, 2, 3].map((n) => '<button data-a="score" data-side="score_them" data-n="' + n + '">+' + n + '</button>').join('') +
        '</div><p class="muted">His own made shots are added to US automatically.</p></div>';
    }
    h += '</header><main class="board">';

    h += '<div class="line">FG ' + t.fgm + '/' + t.fga + ' ' + Stats.pct(t.fgm, t.fga) +
      ' · 3P ' + t.p3m + '/' + t.p3a + ' · FT ' + t.ftm + '/' + t.fta +
      ' · REB ' + t.reb + ' · AST ' + t.ast + ' · PF ' + t.foul + '</div>';

    const shots = SHOTS.filter((s) => on(s.key));
    if (shots.length) {
      h += '<h3>Scoring</h3>';
      for (const s of shots) {
        const made = s.key === '2pt' ? t.p2m : s.key === '3pt' ? t.p3m : t.ftm;
        const att = s.key === '2pt' ? t.p2a : s.key === '3pt' ? t.p3a : t.fta;
        h += '<div class="shotrow"><button class="tap made" data-a="shot" data-stat="' + s.key + '" data-v="made">' +
          '<span>' + s.short + ' MADE</span><b>' + made + '</b></button>' +
          '<button class="tap miss" data-a="shot" data-stat="' + s.key + '" data-v="miss">' +
          '<span>' + s.short + ' MISS</span><b>' + (att - made) + '</b></button></div>';
      }
    }
    for (const grp of GROUPS) {
      const list = grp.stats.filter((s) => on(s.key));
      if (!list.length) continue;
      h += '<h3>' + grp.title + '</h3><div class="grid">';
      for (const st of list) {
        let cls = '';
        if (st.key === 'foul' && limit) {
          if (t.foul >= limit) cls = 'danger'; else if (t.foul === limit - 1) cls = 'warn';
        }
        h += countBtn(st, t[st.key], cls);
      }
      h += '</div>';
      if (grp.title.indexOf('Fouls') === 0 && on('foul') && limit) {
        if (t.foul >= limit) h += '<div class="foulnote danger">' + t.foul + ' fouls — FOULED OUT (limit ' + limit + ')</div>';
        else if (t.foul === limit - 1) h += '<div class="foulnote warn">' + t.foul + ' fouls — one more and he is out</div>';
      }
    }

    const recent = S.events.slice(-10).reverse();
    h += '<h3>Last 10 actions</h3><div class="recent">';
    if (!recent.length) h += '<p class="muted">Nothing tapped yet.</p>';
    for (const e of recent) {
      h += '<div class="ev"><span><b>' + esc(describe(e)) + '</b><small>' + esc(e.period) + ' · ' + esc(timeOfDay(e.ts)) +
        '</small></span><button data-a="delev" data-id="' + e.id + '" aria-label="Delete this action">✕</button></div>';
    }
    h += '</div>';
    if (!('wakeLock' in navigator)) {
      h += '<p class="muted small">This browser can\'t keep the screen awake. Set the phone\'s Auto-Lock to Never during games.</p>';
    }
    h += '<button class="big endgame" data-a="end">End Game</button></main>';

    const last = S.events[S.events.length - 1];
    h += '<footer class="undobar"><button data-a="undo" ' + (last ? '' : 'disabled') + '>↶ UNDO</button>' +
      '<span>' + (last ? 'Last: ' + esc(describe(last)) : 'No actions yet') + '</span></footer>';
    return h;
  }

  function tile(label, value) {
    return '<div class="tile"><b>' + esc(value) + '</b><small>' + label + '</small></div>';
  }
  function row(label, value) {
    return '<tr><td>' + label + '</td><td>' + esc(value) + '</td></tr>';
  }

  function summaryView() {
    const g = S.game;
    const team = teamOf(g.teamId);
    const t = Stats.totals(S.events);
    const ms = Stats.courtMs(S.events, g.endedAt || Date.now());
    const hadClock = S.events.some((e) => e.stat === 'court');

    const back = S.from === 'season' ? 'season' : 'home';
    let h = '<header class="bar"><button class="ghost" data-a="' + back + '">‹ ' + (back === 'season' ? 'Season' : 'Home') +
      '</button><h1>Game Summary</h1><span></span></header><main>';
    h += '<section class="card"><p class="muted">' + esc(dateStr(g.date)) + ' · ' + esc(timeOfDay(g.date)) + ' · ' + esc(team ? team.name : '') +
      (g.season ? ' · ' + esc(g.season) : '') +
      (S.player.name ? ' · ' + esc(S.player.name) : '') + '</p>' +
      (g.status === 'live' && !mine(g) ? '<p class="foulnote warn">Still being scored on another phone. These numbers update when that phone syncs.</p>' : '') +
      '<label class="label" for="s-opp">Opponent</label><input id="s-opp" data-f="opponent" type="text" value="' + esc(g.opponent) + '" placeholder="Not entered">' +
      '<label class="label" for="s-loc">Location / tournament</label><input id="s-loc" data-f="location" type="text" value="' + esc(g.location) + '" placeholder="Not entered">' +
      '<div class="label">Did he start?</div><div class="seg">' +
      '<button type="button" class="' + (g.starter === true ? 'sel' : '') + '" data-a="starter" data-v="yes">Started</button>' +
      '<button type="button" class="' + (g.starter === false ? 'sel' : '') + '" data-a="starter" data-v="no">Came off the bench</button></div>' +
      '<div class="label">Final score ' + (g.result ? '<span class="result ' + g.result + '">' + g.result + '</span>' : '') + '</div>' +
      '<div class="finalscore"><label>Us<input data-f="ourScore" type="number" inputmode="numeric" min="0" value="' +
      (g.ourScore == null ? '' : g.ourScore) + '" placeholder="—"></label>' +
      '<label>Them<input data-f="theirScore" type="number" inputmode="numeric" min="0" value="' +
      (g.theirScore == null ? '' : g.theirScore) + '" placeholder="—"></label></div>' +
      (g.ourScore == null || g.theirScore == null ? '<p class="muted small">Final score not entered. Type it in above.</p>' : '') +
      '</section>';

    h += '<section class="tiles">' + tile('POINTS', t.pts) + tile('REBOUNDS', t.reb) + tile('ASSISTS', t.ast) +
      tile('GAME SCORE', (Math.round(t.gameScore * 10) / 10).toFixed(1)) + '</section>';

    h += '<section class="card"><h2>Shooting</h2><table class="stat"><tr><th></th><th>Made–Att</th><th>%</th></tr>' +
      '<tr><td>Field goals (2s + 3s)</td><td>' + t.fgm + '–' + t.fga + '</td><td>' + Stats.pct(t.fgm, t.fga) + '</td></tr>' +
      '<tr><td>2-pointers</td><td>' + t.p2m + '–' + t.p2a + '</td><td>' + Stats.pct(t.p2m, t.p2a) + '</td></tr>' +
      '<tr><td>3-pointers</td><td>' + t.p3m + '–' + t.p3a + '</td><td>' + Stats.pct(t.p3m, t.p3a) + '</td></tr>' +
      '<tr><td>Free throws</td><td>' + t.ftm + '–' + t.fta + '</td><td>' + Stats.pct(t.ftm, t.fta) + '</td></tr>' +
      '<tr><td>Effective FG%</td><td></td><td>' + Stats.efg(t) + '</td></tr></table></section>';

    h += '<section class="card"><h2>Everything else</h2><table class="stat two">' +
      row('Offensive rebounds', t.oreb) + row('Defensive rebounds', t.dreb) + row('Total rebounds', t.reb) +
      row('Assists', t.ast) + row('Turnovers', t.to) + row('Assist-to-turnover', Stats.astTo(t)) +
      row('Steals', t.stl) + row('Blocks', t.blk) + row('Deflections', t.defl) + row('Charges taken', t.charge) +
      row('Fouls', t.foul + (g.foulLimit && t.foul >= g.foulLimit ? ' (fouled out)' : '')) +
      row('Time on court', hadClock ? Stats.clock(ms) + ' (real-time clock)' : 'Not tracked') +
      '</table></section>';

    const per = Stats.byPeriod(S.events, basePeriods(g.periodFormat));
    h += '<section class="card"><h2>By period</h2><div class="scroll"><table class="stat per"><tr><th></th>' +
      per.map((p) => '<th>' + esc(p.period) + '</th>').join('') + '<th>Total</th></tr>';
    const lines = [
      ['PTS', (x) => x.pts], ['FG', (x) => x.fgm + '–' + x.fga], ['3P', (x) => x.p3m + '–' + x.p3a],
      ['FT', (x) => x.ftm + '–' + x.fta], ['REB', (x) => x.reb], ['AST', (x) => x.ast],
      ['STL', (x) => x.stl], ['BLK', (x) => x.blk], ['TO', (x) => x.to], ['PF', (x) => x.foul]
    ];
    for (const ln of lines) {
      h += '<tr><td>' + ln[0] + '</td>' + per.map((p) => '<td>' + ln[1](p.totals) + '</td>').join('') +
        '<td><b>' + ln[1](t) + '</b></td></tr>';
    }
    h += '</table></div></section>';

    h += notesCard();
    h += linkCard('hl') + linkCard('fg');
    h += '<section class="card"><h2>Game video</h2><p class="muted">' +
      (S.videoCount ? S.videoCount + (S.videoCount === 1 ? ' video' : ' videos') + ' added for this game.' : 'No videos added yet.') +
      '</p><button class="big" data-a="video">' + (S.videoCount ? 'Open game video' : 'Add game video') + '</button></section>';

    h += '<p class="muted small">Game score is the Hollinger formula: points, rebounds, assists, steals and blocks add; ' +
      'missed shots, fouls and turnovers subtract. ' + S.events.length + ' taps saved on this phone.</p>';
    h += '<button class="big primary" data-a="' + back + '">Done</button>' +
      '<button class="big" data-a="reopen">Back to live game (fix or keep tracking)</button>' +
      '<button class="big dangerbtn" data-a="delgame">Delete this game</button></main>';
    return h;
  }

  /* ---------- season log ---------- */
  async function loadSeason() {
    const games = (await DB.all('games')).filter((g) => !g.deleted && g.status === 'final').sort((a, b) => b.date - a.date);
    await loadNotesMap();
    const byGame = {};
    for (const e of await DB.all('statEvents')) (byGame[e.gameId] = byGame[e.gameId] || []).push(e);
    S.seasonRows = games.map((g) => {
      const ev = (byGame[g.id] || []).sort((a, b) => a.ts - b.ts);
      return { g: g, ev: ev, nt: S.notesByGame[g.id] || null, t: Stats.totals(ev), ms: Stats.courtMs(ev, g.endedAt || 0), clock: ev.some((e) => e.stat === 'court') };
    });
  }
  const one = (x) => (Math.round(x * 10) / 10).toFixed(1);
  const per = (sum, n) => (n ? one(sum / n) : '—');
  const shortDate = (ts) => new Date(ts).toLocaleDateString([], { month: 'numeric', day: 'numeric' });

  function seasonView() {
    const seasons = Array.from(new Set(S.seasonRows.map((r) => r.g.season || ''))).sort();
    const pick = seasons.indexOf(S.sSeason) === -1 ? 'all' : S.sSeason;
    let rows = S.seasonRows;
    // Pickup games (Open Run) only count under their own filter, never in "All games"
    const pickupLeftOut = S.sFilter === 'all' ? rows.filter((r) => r.g.teamId === 'open').length : 0;
    if (S.sFilter !== 'all') rows = rows.filter((r) => r.g.teamId === S.sFilter);
    else rows = rows.filter((r) => r.g.teamId !== 'open');
    if (pick !== 'all') rows = rows.filter((r) => (r.g.season || '') === pick);
    const n = rows.length;
    const T = Stats.totals([].concat.apply([], rows.map((r) => r.ev)));
    const cnt = (res) => rows.filter((r) => r.g.result === res).length;
    const w = cnt('W'), l = cnt('L'), ties = cnt('T');
    const noScore = rows.filter((r) => !r.g.result).length;
    const clockRows = rows.filter((r) => r.clock);
    const msSum = clockRows.reduce((a, r) => a + r.ms, 0);
    const marked = rows.filter((r) => r.g.starter != null).length;
    const starts = rows.filter((r) => r.g.starter === true).length;

    let h = '<header class="bar"><button class="ghost" data-a="home">‹ Home</button><h1>Season Log</h1><span></span></header><main>';
    h += '<div class="seg three"><button class="' + (S.sFilter === 'all' ? 'sel' : '') + '" data-a="sfilter" data-id="all">All games</button>';
    for (const t of S.teams) {
      h += '<button class="' + (S.sFilter === t.id ? 'sel' : '') + '" data-a="sfilter" data-id="' + t.id + '">' + esc(t.name) + '</button>';
    }
    h += '</div>';
    if (pickupLeftOut) {
      const on = S.teams.find((t) => t.id === 'open');
      h += '<p class="muted small">' + pickupLeftOut + ' ' + esc(on ? on.name : 'Open Run') + (pickupLeftOut === 1 ? ' game is' : ' games are') + ' not counted here. Tap ' + esc(on ? on.name : 'Open Run') + ' to see ' + (pickupLeftOut === 1 ? 'it' : 'them') + '.</p>';
    }
    if (seasons.length > 1) {
      h += '<label class="label">Season<select data-seasonpick="1"><option value="all">All seasons</option>' +
        seasons.map((s) => '<option value="' + esc(s) + '"' + (pick === s ? ' selected' : '') + '>' + esc(s || 'Season not entered') + '</option>').join('') +
        '</select></label>';
    }
    if (!n) {
      h += '<section class="card"><p class="muted">' + (S.seasonRows.length ? 'No finished games match this filter.' : 'No finished games yet.') + '</p></section></main>';
      return h;
    }

    h += '<section class="tiles four">' + tile('PPG', per(T.pts, n)) + tile('RPG', per(T.reb, n)) + tile('APG', per(T.ast, n)) +
      tile('FG%', Stats.pct(T.fgm, T.fga)) + '</section>';

    const line = (label, a, b) => '<tr><td>' + label + '</td><td>' + esc(a) + '</td><td>' + esc(b) + '</td></tr>';
    h += '<section class="card"><h2>Averages and totals</h2><table class="stat avg"><tr><th></th><th>Per game</th><th>Total</th></tr>' +
      line('Games', '', n) +
      line('Record', '', w + '–' + l + (ties ? '–' + ties : '') + (noScore ? ' (' + noScore + ' with no final score)' : '')) +
      line('Games started', '', marked ? starts + ' of ' + marked + ' marked' : 'Not marked') +
      line('Minutes', clockRows.length ? one(msSum / 60000 / clockRows.length) : '—',
        clockRows.length ? one(msSum / 60000) + (clockRows.length < n ? ' (' + clockRows.length + ' of ' + n + ' games timed)' : '') : 'Not tracked') +
      line('Points', per(T.pts, n), T.pts) + line('Rebounds', per(T.reb, n), T.reb) +
      line('Assists', per(T.ast, n), T.ast) + line('Steals', per(T.stl, n), T.stl) +
      line('Blocks', per(T.blk, n), T.blk) + line('Turnovers', per(T.to, n), T.to) +
      line('Fouls', per(T.foul, n), T.foul) + line('Deflections', per(T.defl, n), T.defl) +
      line('Charges taken', per(T.charge, n), T.charge) +
      line('Field goals', Stats.pct(T.fgm, T.fga), T.fgm + '–' + T.fga) +
      line('3-pointers', Stats.pct(T.p3m, T.p3a), T.p3m + '–' + T.p3a) +
      line('Free throws', Stats.pct(T.ftm, T.fta), T.ftm + '–' + T.fta) +
      line('Effective FG%', Stats.efg(T), '') + line('Assist-to-turnover', Stats.astTo(T), '') +
      line('Game score', per(T.gameScore, n), '') + '</table></section>';

    const noted = rows.filter((r) => hasNotes(r.nt));
    if (noted.length) {
      const rated = noted.filter((r) => r.nt.rating);
      const eff = noted.filter((r) => r.nt.effort);
      const counts = {};
      noted.forEach((r) => (r.nt.tags || []).forEach((t) => { counts[t] = (counts[t] || 0) + 1; }));
      const tagList = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
      const work = noted.filter((r) => r.nt.workOn).slice(0, 5);
      h += '<section class="card"><h2>From the notes</h2><table class="stat two">' +
        row('Games with notes', noted.length + ' of ' + n) +
        row('How I played (average)', rated.length ? one(rated.reduce((a, r) => a + r.nt.rating, 0) / rated.length) + ' of 5' : 'Not rated') +
        row('Effort / energy (average)', eff.length ? one(eff.reduce((a, r) => a + r.nt.effort, 0) / eff.length) + ' of 5' : 'Not rated') +
        '</table>';
      if (tagList.length) {
        h += '<div class="label">What keeps coming up</div><div class="chips">' +
          tagList.map((t) => '<span class="chip sel">' + esc(t) + ' × ' + counts[t] + '</span>').join('') + '</div>';
      }
      if (work.length) {
        h += '<div class="label">Recent "need to work on"</div>' + work.map((r) =>
          '<p class="notetext"><small class="muted">' + esc(shortDate(r.g.date)) + ' vs ' + esc(r.g.opponent || 'not entered') + '</small><br>' + esc(r.nt.workOn) + '</p>').join('');
      }
      h += '</section>';
    }

    const cols = ['PTS', 'REB', 'AST', 'MIN', 'FG', 'FG%', '3P', '3P%', 'FT', 'FT%', 'OREB', 'DREB', 'STL', 'BLK', 'TO', 'PF', 'DEFL', 'CHG', 'GmSc'];
    const cells = (t, min, gs) => [t.pts, t.reb, t.ast, min, t.fgm + '–' + t.fga, Stats.pct(t.fgm, t.fga), t.p3m + '–' + t.p3a, Stats.pct(t.p3m, t.p3a),
      t.ftm + '–' + t.fta, Stats.pct(t.ftm, t.fta), t.oreb, t.dreb, t.stl, t.blk, t.to, t.foul, t.defl, t.charge, gs];
    h += '<section class="card"><h2>Game by game</h2><p class="muted small">Scroll sideways for every stat. Tap a game to open it.</p>' +
      '<div class="scroll"><table class="stat log"><tr><th>Game</th><th>Result</th>' +
      cols.map((c) => '<th>' + c + '</th>').join('') + '<th>ST</th><th>Team</th></tr>';
    for (const r of rows) {
      const g = r.g;
      const team = teamOf(g.teamId);
      const res = (g.ourScore != null && g.theirScore != null) ? (g.result || '') + ' ' + g.ourScore + '–' + g.theirScore : '—';
      h += '<tr data-a="open" data-id="' + g.id + '"><td><b>' + esc(shortDate(g.date)) + '</b> ' + esc(g.opponent || 'not entered') + '</td><td>' + esc(res) + '</td>' +
        cells(r.t, r.clock ? one(r.ms / 60000) : '—', one(r.t.gameScore)).map((c) => '<td>' + esc(c) + '</td>').join('') +
        '<td>' + (g.starter === true ? '✓' : g.starter === false ? 'no' : '—') + '</td><td>' + esc(team ? team.name : '') + '</td></tr>';
    }
    h += '<tr class="foot"><td><b>Totals</b></td><td>' + w + '–' + l + (ties ? '–' + ties : '') + '</td>' +
      cells(T, clockRows.length ? one(msSum / 60000) : '—', one(T.gameScore)).map((c) => '<td>' + esc(c) + '</td>').join('') +
      '<td>' + (marked ? starts : '—') + '</td><td></td></tr>';
    const A = {};
    ['pts', 'oreb', 'dreb', 'reb', 'ast', 'stl', 'blk', 'to', 'foul', 'defl', 'charge'].forEach((k) => { A[k] = per(T[k], n); });
    h += '<tr class="foot"><td><b>Per game</b></td><td></td>' +
      [A.pts, A.reb, A.ast, clockRows.length ? one(msSum / 60000 / clockRows.length) : '—', per(T.fgm, n) + '–' + per(T.fga, n), Stats.pct(T.fgm, T.fga),
        per(T.p3m, n) + '–' + per(T.p3a, n), Stats.pct(T.p3m, T.p3a), per(T.ftm, n) + '–' + per(T.fta, n), Stats.pct(T.ftm, T.fta),
        A.oreb, A.dreb, A.stl, A.blk, A.to, A.foul, A.defl, A.charge, per(T.gameScore, n)]
        .map((c) => '<td>' + esc(c) + '</td>').join('') + '<td></td><td></td></tr>';
    h += '</table></div></section></main>';
    return h;
  }

  /* ---------- post-game notes ---------- */
  const TAGS = ['Defense', 'Ball handling', 'Confidence', 'Shooting', 'Rebounding', 'Passing', 'Hustle', 'Decision making'];
  const noteKey = (gameId) => 'notes:' + gameId;
  async function loadNotesMap() {
    const m = {};
    for (const r of await DB.all('meta')) if (r.key.indexOf('notes:') === 0) m[r.gameId] = r;
    S.notesByGame = m;
  }
  function hasNotes(nt) {
    return !!(nt && (nt.rating || nt.effort || nt.played || nt.didWell || nt.workOn || nt.coachSaid || nt.other || (nt.tags && nt.tags.length)));
  }
  function blankNotes(gameId) {
    return { key: noteKey(gameId), gameId: gameId, rating: null, played: '', effort: null, didWell: '', workOn: '', coachSaid: '', other: '', tags: [] };
  }
  let noteTimer = null;
  function saveNotes(now) {
    clearTimeout(noteTimer);
    const write = () => {
      noteTimer = null;
      S.notes.updatedAt = Date.now();
      S.notesByGame[S.notes.gameId] = S.notes;
      DB.put('meta', S.notes).then(() => Sync.kick()).catch(saveFailed);
    };
    if (now) write(); else noteTimer = setTimeout(write, 700); // while typing, save shortly after the last keystroke
  }
  const dots = (n) => (n ? '●'.repeat(n) + '○'.repeat(5 - n) + '  ' + n + ' of 5' : 'Not rated');

  function notesCard() {
    const nt = S.notes;
    let h = '<section class="card"><h2>Post-game notes</h2>';
    if (!hasNotes(nt)) {
      return h + '<p class="muted">No notes for this game yet.</p><button class="big primary" data-a="notes">Add post-game notes</button></section>';
    }
    const block = (label, text) => (text ? '<div class="label">' + label + '</div><p class="notetext">' + esc(text) + '</p>' : '');
    h += '<div class="label">How I played</div><p class="notetext"><span class="dots">' + dots(nt.rating) + '</span>' +
      (nt.played ? '<br>' + esc(nt.played) : '') + '</p>' +
      '<div class="label">Effort / energy</div><p class="notetext"><span class="dots">' + dots(nt.effort) + '</span></p>' +
      block('What I did well', nt.didWell) + block('What I need to work on', nt.workOn) +
      block('What coach said', nt.coachSaid) + block('Other notes', nt.other);
    if (nt.tags && nt.tags.length) h += '<div class="chips">' + nt.tags.map((t) => '<span class="chip sel">' + esc(t) + '</span>').join('') + '</div>';
    return h + '<button class="big" data-a="notes">Edit notes</button></section>';
  }

  function notesView() {
    const g = S.game;
    const nt = S.notes;
    const scale = (k) => '<div class="rate">' + [1, 2, 3, 4, 5].map((n) =>
      '<button type="button" class="' + (nt[k] === n ? 'sel' : '') + '" data-a="rate" data-k="' + k + '" data-v="' + n + '">' + n + '</button>').join('') + '</div>';
    const area = (k, label, ph) => '<label class="label" for="n-' + k + '">' + label + '</label>' +
      '<textarea id="n-' + k + '" data-n="' + k + '" rows="3" placeholder="' + ph + '">' + esc(nt[k]) + '</textarea>';
    const all = TAGS.concat((nt.tags || []).filter((t) => TAGS.indexOf(t) === -1));
    let h = '<header class="bar"><button class="ghost" data-a="backsummary">‹ Game</button><h1>Post-game Notes</h1><span></span></header><main>';
    h += '<p class="muted">vs ' + esc(g.opponent || 'opponent not entered') + ' · ' + esc(dateStr(g.date)) + '</p>';
    h += '<section class="card"><h2>How I played</h2><p class="muted small">1 = rough game, 5 = my best</p>' + scale('rating') +
      '<label class="label" for="n-played">In one sentence</label>' +
      '<input id="n-played" data-n="played" type="text" value="' + esc(nt.played) + '" placeholder="How did it go?">' +
      '<h2 class="gap">Effort / energy</h2><p class="muted small">1 = low, 5 = all out</p>' + scale('effort') + '</section>';
    h += '<section class="card">' + area('didWell', 'What I did well', '') + area('workOn', 'What I need to work on', '') +
      area('coachSaid', 'What coach said', '') + area('other', 'Other notes', '') + '</section>';
    h += '<section class="card"><h2>Tags</h2><p class="muted small">Tap any that fit. They add up on the Season Log so you can see what keeps coming up.</p><div class="chips">' +
      all.map((t) => '<button type="button" class="chip ' + ((nt.tags || []).indexOf(t) !== -1 ? 'sel' : '') + '" data-a="tag" data-v="' + esc(t) + '">' + esc(t) + '</button>').join('') +
      '</div><div class="addtag"><input id="newtag" type="text" placeholder="Add your own tag" enterkeyhint="done"><button type="button" data-a="addtag">Add</button></div></section>';
    h += '<p class="muted small">Notes save as you type.</p><button class="big primary" data-a="backsummary">Done</button></main>';
    return h;
  }

  /* ---------- highlight video link (YouTube or any https link), shared with every signed-in device ---------- */
  function youtubeId(url) {
    const m = /^https:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?:[?&#\/]|$)/.exec(url || '');
    return m ? m[1] : null;
  }
  function youtubeList(url) {
    const m = /^https:\/\/(?:www\.|m\.)?youtube\.com\/playlist\?(?:[^#]*&)?list=([A-Za-z0-9_-]{10,64})(?:[&#]|$)/.exec(url || '');
    return m ? m[1] : null;
  }
  /* The two links a game can carry. Both live in the game's video record and sync with it. */
  const LINKS = {
    hl: { field: 'highlightUrl', title: 'Highlight video', open: 'Open the highlight video', frame: 'Highlight video',
      empty: 'No highlight video linked yet. Upload the exported reel to YouTube, then paste its link here. Every signed-in device can then watch it from this game.' },
    fg: { field: 'fullGameUrl', title: 'Full game video', open: 'Open the full game video', frame: 'Full game video',
      empty: 'No full game video linked yet. Upload the whole game to YouTube, then paste its link here. If the game is in several videos, put them in a YouTube playlist and paste the playlist link.' }
  };
  function linkCard(k) {
    const L = LINKS[k];
    const url = (S.links && S.links[k]) || '';
    const id = youtubeId(url);
    const list = id ? null : youtubeList(url);
    let h = '<section class="card"><h2>' + L.title + '</h2>';
    if (id || list) {
      h += '<div class="ytwrap"><iframe src="https://www.youtube-nocookie.com/embed/' + (id ? id + '?' : 'videoseries?list=' + list + '&') + 'playsinline=1&rel=0" title="' + L.frame + '" ' +
        'allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>';
    }
    if (url) h += '<a class="big linkbtn" href="' + esc(url) + '" target="_blank" rel="noopener">' + (id || list ? 'Open in YouTube' : L.open) + '</a>';
    else h += '<p class="muted">' + L.empty + '</p>';
    h += '<label class="label" for="' + k + '">' + (url ? 'Change the link' : 'Paste the video link') + '</label>' +
      '<input id="' + k + '" class="linkin" type="url" inputmode="url" autocapitalize="none" autocomplete="off" placeholder="https://youtu.be/…" value="' + esc(url) + '">' +
      '<button class="big" data-a="hlsave" data-k="' + k + '">Save link</button>' +
      (url ? '<button class="big" data-a="hlclear" data-k="' + k + '">Remove link</button>' : '') + '</section>';
    return h;
  }
  const linksOf = (vm) => ({ hl: (vm && vm.highlightUrl) || '', fg: (vm && vm.fullGameUrl) || '' });
  async function saveLink(k, url) {
    const g = S.game;
    const m = (await DB.get('meta', videoKey(g.id))) || { key: videoKey(g.id), gameId: g.id, videos: [] };
    m[LINKS[k].field] = url;
    m.updatedAt = Date.now();
    await DB.put('meta', m);
    S.links = linksOf(m);
    Sync.kick();
    render();
  }

  /* ---------- game video, step 1: add this game's videos and line them up with the taps ---------- */
  const VIDEO_FILES = {};  // video id -> { file, url }. Only while the app is open: the videos themselves stay in Photos.
  let videoEl = null;
  const videoKey = (gameId) => 'video:' + gameId;
  const clockTime = (ts) => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
  const LEAD_MS = 6000;    // jump to a little before the tap, since the tap comes after the play

  /* When did this recording start? Read it from the video file itself (never guessed). Returns ms or null. */
  async function videoTimestamp(file) {
    try {
      let off = 0;
      for (let i = 0; i < 500 && off + 8 <= file.size; i++) {
        const hd = new DataView(await file.slice(off, off + 16).arrayBuffer());
        let len = hd.getUint32(0);
        const type = String.fromCharCode(hd.getUint8(4), hd.getUint8(5), hd.getUint8(6), hd.getUint8(7));
        let head = 8;
        if (len === 1) { if (hd.byteLength < 16) return null; len = hd.getUint32(8) * 4294967296 + hd.getUint32(12); head = 16; }
        else if (len === 0) len = file.size - off;
        if (len < head) return null;
        if (type === 'moov') {
          const end = off + Math.min(len, 48 * 1024 * 1024);
          return moovTime(new Uint8Array(await file.slice(off + head, end).arrayBuffer()));
        }
        off += len;
      }
    } catch (e) { console.error(e); }
    return null;
  }
  function moovTime(buf) {
    const text = new TextDecoder('latin1').decode(buf);
    // Apple's "creationdate" (when recording began) is the best source when the file has it
    const k = text.indexOf('com.apple.quicktime.creationdate');
    if (k !== -1) {
      const m = /(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?)(Z|[+-]\d{2}:?\d{2})/.exec(text.slice(k));
      if (m) {
        const zone = m[2] === 'Z' ? 'Z' : m[2].slice(0, 3) + ':' + m[2].slice(-2);
        const t = Date.parse(m[1] + zone);
        if (!isNaN(t)) return t;
      }
    }
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    let o = 0;
    while (o + 20 <= buf.length) {
      const len = dv.getUint32(o);
      if (text.substr(o + 4, 4) === 'mvhd') {
        const secs = dv.getUint8(o + 8) === 1 ? dv.getUint32(o + 12) * 4294967296 + dv.getUint32(o + 16) : dv.getUint32(o + 12);
        return secs ? (secs - 2082844800) * 1000 : null; // counted from 1904
      }
      if (len < 8) break;
      o += len;
    }
    return null;
  }
  function videoDuration(url) {
    return new Promise((resolve) => {
      const v = document.createElement('video');
      let settled = false;
      const done = (d) => { if (settled) return; settled = true; v.removeAttribute('src'); try { v.load(); } catch (e) { /* fine */ } resolve(d); };
      v.preload = 'metadata'; v.muted = true; v.playsInline = true;
      v.onloadedmetadata = () => done(isFinite(v.duration) && v.duration > 0 ? v.duration : null);
      v.onerror = () => done(null);
      setTimeout(() => done(null), 30000);
      v.src = url;
    });
  }

  function saveVideoMeta() {
    S.video.meta.updatedAt = Date.now();
    S.videoCount = S.video.meta.videos.length;
    DB.put('meta', S.video.meta).then(() => Sync.kick()).catch(saveFailed);
  }
  const tapEvents = () => S.events.filter((e) => e.stat !== 'court');
  const tapsIn = (v) => (v.startTs == null ? [] : tapEvents().filter((e) => e.ts >= v.startTs && e.ts <= v.startTs + v.duration * 1000));

  async function addVideos(fileList) {
    const V = S.video;
    const g = S.game;
    const files = Array.from(fileList);
    let added = 0, matched = 0, bad = 0, auto = 0;
    for (let i = 0; i < files.length; i++) {
      V.busy = 'Reading video ' + (i + 1) + ' of ' + files.length + '…';
      render();
      const f = files[i];
      const url = URL.createObjectURL(f);
      const dur = await videoDuration(url);
      if (!dur) { URL.revokeObjectURL(url); bad++; continue; }
      // the same video picked again (after the app was closed) is recognised by its exact length
      let v = V.meta.videos.find((x) => Math.abs(x.duration - dur) < 0.05);
      if (v && VIDEO_FILES[v.id]) { URL.revokeObjectURL(url); continue; } // already here
      if (v) matched++;
      else {
        v = { id: uid(), name: f.name, size: f.size, duration: dur, startTs: null, source: null, fileTs: null };
        const t = await videoTimestamp(f);
        const lo = g.startedAt - 3 * 3600000, hi = (g.endedAt || Date.now()) + 3 * 3600000;
        if (t && t >= lo && t <= hi) { v.startTs = t; v.source = 'file'; auto++; }
        else if (t) v.fileTs = t;
        V.meta.videos.push(v);
        added++;
      }
      VIDEO_FILES[v.id] = { file: f, url: url };
    }
    V.busy = null;
    if (added || matched) saveVideoMeta();
    render();
    const parts = [];
    if (added) parts.push(added + ' added' + (auto ? ' (' + auto + ' lined up automatically)' : ''));
    if (matched) parts.push(matched + ' recognised');
    if (bad) parts.push(bad + ' could NOT be read as video');
    toast(parts.join(', ') || 'Nothing new to add');
  }

  function showVideo(id) {
    if (!videoEl) {
      videoEl = document.createElement('video');
      videoEl.controls = true; videoEl.playsInline = true; videoEl.preload = 'metadata'; videoEl.className = 'player';
      // stop at the end of the clip that is playing
      videoEl.addEventListener('timeupdate', () => {
        const c = S.video && S.video.clip;
        if (c && videoEl.dataset.vid === c.vid && videoEl.currentTime >= c.end) {
          S.video.clip = null;
          if (S.video.reelOn) reelNext(); else videoEl.pause();
        }
      });
      videoEl.addEventListener('ended', () => { if (S.video && S.video.reelOn) { S.video.clip = null; reelNext(); } });
    }
    if (videoEl.dataset.vid !== id) { videoEl.src = VIDEO_FILES[id].url; videoEl.dataset.vid = id; }
    S.video.current = id;
  }

  /* ---------- game video, step 2: one clip list for the whole game ---------- */
  const CLIP_FILTERS = [['all', 'All plays'], ['made', 'Made shots'], ['shots', 'All shots'], ['ast', 'Assists'], ['reb', 'Rebounds'],
    ['def', 'Steals & blocks'], ['hustle', 'Hustle'], ['to', 'Turnovers'], ['foul', 'Fouls'], ['reel', '★ In reel']];
  function clipMatch(e, f) {
    const shot = e.stat === '2pt' || e.stat === '3pt' || e.stat === 'ft';
    if (f === 'made') return shot && e.value === 'made';
    if (f === 'shots') return shot;
    if (f === 'ast') return e.stat === 'ast';
    if (f === 'reb') return e.stat === 'oreb' || e.stat === 'dreb';
    if (f === 'def') return e.stat === 'stl' || e.stat === 'blk';
    if (f === 'hustle') return e.stat === 'defl' || e.stat === 'charge';
    if (f === 'to') return e.stat === 'to';
    if (f === 'foul') return e.stat === 'foul';
    return true;
  }
  const clipLead = () => S.settings.clipLead || 6;  // seconds before the tap
  const clipTail = () => S.settings.clipTail || 4;  // seconds after the tap
  /* Every play he made, with where it sits in which video (or no video). */
  function buildClips() {
    const V = S.video;
    const nudges = V.meta.nudges || {};
    return S.events.filter((e) => e.stat !== 'court' && e.stat !== 'score_us' && e.stat !== 'score_them').map((e) => {
      const v = V.meta.videos.find((x) => x.startTs != null && e.ts >= x.startTs && e.ts <= x.startTs + x.duration * 1000);
      if (!v) return { e: e, v: null };
      const pos = (e.ts - v.startTs) / 1000 + (nudges[e.id] || 0);
      return { e: e, v: v, pos: pos, start: Math.max(0, pos - clipLead()), end: Math.min(v.duration, pos + clipTail()), here: !!VIDEO_FILES[v.id] };
    });
  }
  const inReel = (id) => (S.video.meta.reel || []).indexOf(id) !== -1;
  const shownClips = () => buildClips().filter((c) => (S.video.filter === 'reel' ? inReel(c.e.id) : clipMatch(c.e, S.video.filter)) &&
    (S.video.period === 'all' || c.e.period === S.video.period));
  const sortedVids = () => S.video.meta.videos.slice().sort((a, b) => (a.startTs == null ? Infinity : a.startTs) - (b.startTs == null ? Infinity : b.startTs));

  /* ---------- game video, step 3: the highlight reel (starred clips played back to back) ---------- */
  const reelClips = () => buildClips().filter((c) => inReel(c.e.id) && c.v && c.here);
  function reelNext() {
    const list = reelClips();
    const i = list.findIndex((c) => c.e.id === S.video.clipId);
    if (i !== -1 && i + 1 < list.length) { playClip(list[i + 1].e.id); return; }
    videoEl.pause();
    S.video.reelOn = false; S.video.clip = null;
    refreshClipUI();
    toast('End of the highlight reel');
  }
  function reelBarHTML() {
    const V = S.video;
    const all = buildClips().filter((c) => inReel(c.e.id) && c.v);
    const ok = all.filter((c) => c.here);
    let h = '<div class="reelbar"><b>★ Highlight reel</b>';
    if (!all.length) return h + '<small>Tap ★ on the clips you want, or add every clip in the current filter.</small></div>';
    const secs = ok.reduce((a, c) => a + (c.end - c.start), 0);
    if (!ok.length) h += '<small>' + all.length + (all.length === 1 ? ' clip' : ' clips') + ' saved</small>';
    else h += '<small>' + ok.length + (ok.length === 1 ? ' clip' : ' clips') + ' · about ' + Stats.clock(secs * 1000) +
      (all.length - ok.length ? ' · ' + (all.length - ok.length) + ' more need their video added again' : '') + '</small>';
    if (!ok.length) {
      h += '<div class="foulnote warn">Your reel is saved (' + all.length + (all.length === 1 ? ' clip' : ' clips') + '), but the videos are not open on this device right now. ' +
        'Tap <b>Add videos from Photos</b> below and pick this game\'s videos again: the app recognises them and the reel is ready to play.</div>';
    }
    if (ok.length) {
      h += '<button class="big primary" data-a="' + (V.reelOn ? 'reelstop' : 'reelplay') + '">' + (V.reelOn ? '■ Stop reel' : '▶ Play highlight reel') + '</button>' +
        (V.reelOn ? '' : '<button class="big" data-a="reelexport">Export reel as a video</button>');
    }
    return h + '</div>';
  }
  /* What sits under the player: which clip is on, and its buttons. */
  function clipPanelHTML() {
    const V = S.video;
    const cur = V.meta.videos.find((v) => v.id === V.current);
    if (!cur) return '';
    const num = sortedVids().indexOf(cur) + 1;
    const cc = buildClips().find((c) => c.e.id === V.clipId);
    if (cc && cc.v && cc.v.id === cur.id) {
      const shift = (V.meta.nudges || {})[cc.e.id] || 0;
      let h = '';
      if (V.reelOn) {
        const list = reelClips();
        h += '<p class="reeltag">★ Highlight reel · clip ' + (list.findIndex((c) => c.e.id === cc.e.id) + 1) + ' of ' + list.length + '</p>';
      }
      return h + '<p class="nowclip"><b>' + esc(describe(cc.e)) + '</b> <small>' + esc(cc.e.period) + ' · ' + esc(clockTime(cc.e.ts)) + ' · Video ' + num + '</small></p>' +
        '<div class="cliprowbtns"><button data-a="cprev">‹ Prev</button>' +
        (V.reelOn ? '<button data-a="reelstop">■ Stop</button>' : '<button data-a="cplay" data-id="' + cc.e.id + '">Replay</button>') +
        '<button data-a="cnext">Next ›</button></div>' +
        '<div class="cliprowbtns small"><span>Wrong moment?</span><button data-a="cnudge" data-d="-2">2s earlier</button><button data-a="cnudge" data-d="2">2s later</button>' +
        (shift ? '<button data-a="cnudge" data-d="0">Reset (' + (shift > 0 ? '+' : '') + shift + 's)</button>' : '') + '</div>';
    }
    return '<p class="nowclip"><b>Video ' + num + '</b> <small>whole video</small></p>' +
      (cur.startTs == null ? '<p class="foulnote warn">This video is not lined up with the taps yet.</p><button class="big primary" data-a="vline" data-id="' + cur.id + '">Line it up</button>' : '');
  }
  /* Update the clip screen in place, without rebuilding it, so the video keeps playing smoothly. */
  function refreshClipUI() {
    const panel = document.getElementById('clippanel');
    const bar = document.getElementById('reelbar');
    const slot = document.getElementById('videoslot');
    if (!panel || !bar || !slot || !videoEl || !slot.contains(videoEl) || S.video.filter === 'reel') { render(); return; }
    panel.innerHTML = clipPanelHTML();
    bar.innerHTML = reelBarHTML();
    document.querySelectorAll('.cliprow').forEach((r) => {
      r.classList.toggle('sel', r.dataset.clip === S.video.clipId);
      const st = r.querySelector('.star');
      if (st) st.classList.toggle('on', inReel(r.dataset.clip));
    });
    document.querySelectorAll('.vid').forEach((r) => r.classList.toggle('sel', r.dataset.vid === S.video.current));
  }

  function seekPlay(t) {
    const start = () => { videoEl.currentTime = t; videoEl.play().catch(() => {}); };
    if (videoEl.readyState >= 1) start(); else videoEl.addEventListener('loadedmetadata', start, { once: true });
  }
  function playClip(id) {
    const V = S.video;
    const c = buildClips().find((x) => x.e.id === id);
    if (!c || !c.v) return;
    if (!c.here) { toast('Add that video again from Photos to play this clip'); return; }
    V.clipId = id; V.lining = false;
    showVideo(c.v.id);
    V.clip = { vid: c.v.id, end: c.end };
    refreshClipUI();
    seekPlay(c.start);
  }
  function stepClip(dir) {
    const list = S.video.reelOn ? reelClips() : shownClips().filter((c) => c.v && c.here);
    const i = list.findIndex((c) => c.e.id === S.video.clipId);
    const next = list[i === -1 ? (dir > 0 ? 0 : list.length - 1) : i + dir];
    if (next) playClip(next.e.id); else toast(dir > 0 ? 'That was the last clip' : 'That was the first clip');
  }

  /* ---------- game video, step 4 (trial): export the highlight reel as one video file ----------
     The app plays the reel once into a hidden player, copies each frame onto a canvas, and records
     that canvas (plus the sound) into a single file. It takes about as long as the reel runs. */
  let EXP = null; // the export that is running, if any

  function exportName() {
    const g = S.game;
    const d = new Date(g.date);
    const day = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
    const opp = (g.opponent || 'game').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'game';
    return 'highlights-vs-' + opp + '-' + day;
  }

  async function exportReel() {
    const V = S.video;
    const list = reelClips();
    if (!list.length) { toast('No clips in the reel can be played'); return; }
    if (videoEl) videoEl.pause();
    V.reelOn = false; V.clip = null; V.exported = null; V.exportMsg = null;
    const types = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'];
    const type = (window.MediaRecorder && HTMLCanvasElement.prototype.captureStream)
      ? types.find((t) => MediaRecorder.isTypeSupported(t)) : null;
    if (!type) { V.exportMsg = 'This browser cannot record video, so the reel cannot be exported on this device.'; render(); return; }

    const vid = document.createElement('video');
    vid.playsInline = true; vid.preload = 'auto'; vid.className = 'expvideo';
    const canvas = document.createElement('canvas');
    canvas.className = 'expcanvas';
    const st = EXP = { cancel: false, vid: vid, canvas: canvas, audio: true };
    V.exporting = { i: 0, n: list.length };
    render();
    const slot = document.getElementById('exportslot');
    if (slot) { slot.appendChild(canvas); slot.appendChild(vid); }
    wakeOn();

    let actx = null, dest = null;
    try { // sound: route the hidden player into the recording (it stays silent on the speaker)
      const AC = window.AudioContext || window.webkitAudioContext;
      actx = new AC();
      await actx.resume();
      dest = actx.createMediaStreamDestination();
      actx.createMediaElementSource(vid).connect(dest);
    } catch (e) { console.error(e); st.audio = false; }

    const load = (url) => new Promise((resolve, reject) => {
      if (vid.dataset.u === url && vid.readyState >= 1) { resolve(); return; }
      vid.dataset.u = url;
      vid.onloadedmetadata = () => resolve();
      vid.onerror = () => reject(new Error('one of the videos could not be opened'));
      vid.src = url;
    });
    const seek = (t) => new Promise((resolve) => {
      let done = false;
      const fin = () => { if (done) return; done = true; vid.removeEventListener('seeked', fin); resolve(); };
      vid.addEventListener('seeked', fin);
      vid.currentTime = t;
      setTimeout(fin, 5000);
    });

    let rec = null, ctx2d = null, raf = 0, failed = null;
    const chunks = [];
    const draw = () => {
      if (ctx2d && vid.readyState >= 2 && vid.videoWidth) {
        const cw = canvas.width, ch = canvas.height;
        const k = Math.min(cw / vid.videoWidth, ch / vid.videoHeight);
        const w = vid.videoWidth * k, h = vid.videoHeight * k;
        ctx2d.fillStyle = '#000'; ctx2d.fillRect(0, 0, cw, ch);
        ctx2d.drawImage(vid, (cw - w) / 2, (ch - h) / 2, w, h);
      }
      raf = requestAnimationFrame(draw);
    };
    try {
      for (let i = 0; i < list.length && !st.cancel; i++) {
        const c = list[i];
        V.exporting.i = i;
        const prog = document.getElementById('exportprog');
        if (prog) prog.textContent = 'Clip ' + (i + 1) + ' of ' + list.length + ': ' + describe(c.e);
        await load(VIDEO_FILES[c.v.id].url);
        if (!rec) { // size the picture from the first clip: longest side 1280 at most
          const k = Math.min(1, 1280 / Math.max(vid.videoWidth, vid.videoHeight));
          canvas.width = Math.round(vid.videoWidth * k / 2) * 2;
          canvas.height = Math.round(vid.videoHeight * k / 2) * 2;
          ctx2d = canvas.getContext('2d');
          const stream = canvas.captureStream(30);
          if (dest && st.audio) dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
          rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 4000000 });
          rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
          draw();
        }
        await seek(c.start);
        try { await vid.play(); } catch (e) { throw new Error('this device would not let the app start the video by itself (' + (e && e.name) + ')'); }
        if (rec.state === 'inactive') rec.start(1000);
        await new Promise((resolve, reject) => {
          let lastT = vid.currentTime, lastMove = Date.now();
          const tick = () => {
            if (st.cancel || vid.ended || vid.currentTime >= c.end) { resolve(); return; }
            if (vid.currentTime !== lastT) { lastT = vid.currentTime; lastMove = Date.now(); }
            else if (Date.now() - lastMove > 8000) { reject(new Error('the video stopped playing partway through clip ' + (i + 1))); return; }
            setTimeout(tick, 40);
          };
          tick();
        });
        vid.pause();
        // The recorder is left running between clips. Pausing and resuming it froze the picture on iPhone (sound kept going).
      }
    } catch (e) { console.error(e); failed = (e && e.message) || 'unknown problem'; }

    cancelAnimationFrame(raf);
    vid.pause();
    if (rec && rec.state !== 'inactive') await new Promise((resolve) => { rec.onstop = resolve; try { rec.stop(); } catch (e) { resolve(); } });
    if (actx) actx.close().catch(() => {});
    vid.removeAttribute('src');
    EXP = null;
    V.exporting = null;
    if (S.view !== 'board') wakeOff();
    const blob = chunks.length ? new Blob(chunks, { type: type.split(';')[0] }) : null;
    if (failed) V.exportMsg = 'EXPORT FAILED: ' + failed + '.';
    else if (st.cancel) V.exportMsg = 'Export cancelled.';
    else if (!blob || !blob.size) V.exportMsg = 'EXPORT FAILED: the recording came out empty.';
    else {
      const ext = type.indexOf('mp4') !== -1 ? 'mp4' : 'webm';
      V.exported = { blob: blob, url: URL.createObjectURL(blob), type: type.split(';')[0], ext: ext, name: exportName() + '.' + ext,
        audio: st.audio, clips: list.length };
    }
    if (S.view === 'video') render();
  }

  function exportCardHTML() {
    const V = S.video;
    if (V.exporting) {
      return '<section class="card"><h2>Exporting the highlight reel</h2>' +
        '<p class="foulnote warn">Keep the app open and on screen until this finishes. It takes about as long as the reel runs.</p>' +
        '<p id="exportprog" class="muted">Starting…</p><div id="exportslot"></div>' +
        '<button class="big" data-a="exportcancel">Cancel export</button></section>';
    }
    if (V.exported) {
      const x = V.exported;
      const mb = (x.blob.size / 1048576).toFixed(1);
      return '<section class="card"><h2>Highlight video ready</h2>' +
        '<video class="player" controls playsinline preload="metadata" src="' + x.url + '"></video>' +
        '<p class="muted small">' + x.clips + (x.clips === 1 ? ' clip' : ' clips') + ' · ' + mb + ' MB · ' + x.ext.toUpperCase() +
        ' file · ' + (x.audio ? 'sound recorded' : 'NO SOUND (this device would not record it)') + '</p>' +
        (x.ext === 'webm' ? '<p class="muted small">This device made a WEBM file. Instagram and Facebook usually want MP4; an iPhone or iPad should produce MP4.</p>' : '') +
        '<button class="big primary" data-a="exportshare">Share or save the video</button>' +
        '<a class="big linkbtn" href="' + x.url + '" download="' + esc(x.name) + '">Download the file</a>' +
        '<p class="muted small">It is only held until you leave this screen. Save or share it now.</p>' +
        '<button class="big" data-a="exportdone">Done</button></section>';
    }
    if (V.exportMsg) {
      return '<section class="card"><h2>Export</h2><p class="foulnote ' + (V.exportMsg.indexOf('FAILED') !== -1 ? 'danger' : 'warn') + '">' + esc(V.exportMsg) +
        '</p><button class="big" data-a="exportdone">OK</button></section>';
    }
    return '';
  }

  function videoView() {
    const g = S.game;
    const V = S.video;
    const vids = V.meta.videos.slice().sort((a, b) => (a.startTs == null ? Infinity : a.startTs) - (b.startTs == null ? Infinity : b.startTs));
    const numOf = (v) => vids.indexOf(v) + 1;
    const taps = tapEvents();
    const clips = buildClips();
    let h = '<header class="bar"><button class="ghost" data-a="backsummary">‹ Game</button><h1>Game Video</h1><span></span></header><main>';
    h += '<p class="muted">vs ' + esc(g.opponent || 'opponent not entered') + ' · ' + esc(dateStr(g.date)) + '</p>';
    h += exportCardHTML();
    if (V.exporting) return h + '</main>';

    /* --- player --- */
    const cur = V.meta.videos.find((v) => v.id === V.current);
    if (cur && VIDEO_FILES[cur.id]) {
      h += '<section class="card playercard' + (V.lining ? '' : ' stick') + '"><div id="videoslot"></div>';
      if (V.lining) {
        const tapBtn = (e) => '<button class="taprow" data-a="vsync" data-id="' + e.id + '"><b>' + esc(describe(e)) +
          '</b><small>' + esc(e.period) + ' · ' + esc(clockTime(e.ts)) + '</small></button>';
        h += '<div class="foulnote warn">Lining up Video ' + numOf(cur) + ': play it and pause right on a play you tapped (a made shot is easiest). Then tap that play in the list below.</div>' +
          '<div class="taplist">' + (taps.length ? taps.map(tapBtn).join('') : '<p class="muted">This game has no taps to line up with.</p>') + '</div>' +
          '<button class="big" data-a="vcancel">Cancel</button>';
      } else {
        h += '<div id="clippanel">' + clipPanelHTML() + '</div>';
      }
      h += '</section>';
    }

    /* --- clips --- */
    if (vids.length) {
      const periods = [];
      clips.forEach((c) => { if (periods.indexOf(c.e.period) === -1) periods.push(c.e.period); });
      const shown = shownClips();
      const onVideo = shown.filter((c) => c.v).length;
      const opt = (list, val) => list.map((n) => '<option value="' + n + '"' + (n === val ? ' selected' : '') + '>' + n + ' sec</option>').join('');
      h += '<section class="card"><h2>Clips</h2><div id="reelbar">' + reelBarHTML() + '</div><div class="chips">' +
        CLIP_FILTERS.map((f) => '<button class="chip ' + (V.filter === f[0] ? 'sel' : '') + '" data-a="cfilter" data-v="' + f[0] + '">' + f[1] + '</button>').join('') + '</div>';
      if (periods.length > 1) {
        h += '<div class="chips">' + ['all'].concat(periods).map((p) =>
          '<button class="chip ' + (V.period === p ? 'sel' : '') + '" data-a="cperiod" data-v="' + esc(p) + '">' + (p === 'all' ? 'Whole game' : esc(p)) + '</button>').join('') + '</div>';
      }
      h += '<div class="timing"><label>Start before the tap<select data-clipset="clipLead">' + opt([3, 4, 5, 6, 8, 10, 12, 15], clipLead()) + '</select></label>' +
        '<label>End after the tap<select data-clipset="clipTail">' + opt([2, 3, 4, 5, 6, 8, 10], clipTail()) + '</select></label></div>' +
        '<p class="muted small">' + onVideo + (onVideo === 1 ? ' clip' : ' clips') + ' on video' +
        (shown.length - onVideo ? ' · ' + (shown.length - onVideo) + ' not on video' : '') + '</p>';
      if (onVideo) {
        h += '<div class="cliprowbtns small"><button data-a="reeladd">★ Add these ' + onVideo + ' to the reel</button>' +
          ((V.meta.reel || []).length ? '<button data-a="reelclear">Clear the reel</button>' : '') + '</div>';
      }
      if (!shown.length) h += '<p class="muted">' + (V.filter === 'reel' ? 'Nothing in the reel yet.' : 'No plays match this filter.') + '</p>';
      for (const c of shown) {
        const where = !c.v ? 'not on video' : !c.here ? 'Video ' + numOf(c.v) + ' · add it again' : 'Video ' + numOf(c.v) + ' · ' + Stats.clock(c.pos * 1000);
        h += '<div class="cliprow ' + (V.clipId === c.e.id ? 'sel ' : '') + (c.v && c.here ? '' : 'novid') + '" data-clip="' + c.e.id + '">' +
          '<button class="cmain"' + (c.v ? ' data-a="cplay" data-id="' + c.e.id + '"' : '') + '><span><b>' + esc(describe(c.e)) + '</b><small>' + esc(c.e.period) + ' · ' + esc(clockTime(c.e.ts)) +
          '</small></span><small>' + where + '</small></button>' +
          (c.v ? '<button class="star ' + (inReel(c.e.id) ? 'on' : '') + '" data-a="cstar" data-id="' + c.e.id + '" aria-label="Add to or remove from the highlight reel">★</button>' : '') + '</div>';
      }
      h += '</section>';
    }

    /* --- the videos themselves --- */
    h += '<section class="card"><h2>Videos for this game</h2>' +
      '<p class="muted small">Film with the Camera app, then add the videos here. You can pick several at once. They stay in Photos and are not uploaded or copied into the app.</p>' +
      '<label class="big primary filebtn">Add videos from Photos<input id="vidpick" type="file" accept="video/*" multiple hidden></label>' +
      (V.busy ? '<p class="foulnote warn">' + esc(V.busy) + ' Long videos can take a while.</p>' : '');
    if (!vids.length) h += '<p class="muted">No videos added yet.</p>';
    vids.forEach((v, i) => {
      const here = !!VIDEO_FILES[v.id];
      const n = tapsIn(v).length;
      let status;
      if (v.startTs != null) {
        status = 'Starts ' + clockTime(v.startTs) + (v.source === 'file' ? ' (from the video\'s own timestamp)' : ' (lined up by you)') +
          ' · ' + n + (n === 1 ? ' tap' : ' taps');
      } else {
        status = '<b class="needs">NOT LINED UP</b> — ' + (v.fileTs
          ? 'its own timestamp says ' + esc(dateStr(v.fileTs)) + ' ' + esc(clockTime(v.fileTs)) + ', which is not during this game'
          : 'this video has no timestamp the app can read');
      }
      h += '<div class="vid ' + (V.current === v.id ? 'sel' : '') + '" data-vid="' + v.id + '"><b>Video ' + (i + 1) + ' · ' + Stats.clock(v.duration * 1000) + '</b>' +
        '<small>' + status + '</small>' +
        (here ? '' : '<small class="needs">Add it again from Photos to play it. Its line-up is remembered.</small>') +
        '<div class="vidbtns">' +
        (here ? '<button data-a="vplay" data-id="' + v.id + '">Play all</button><button data-a="vline" data-id="' + v.id + '">Line up</button>' : '') +
        '<button class="rm" data-a="vremove" data-id="' + v.id + '">Remove</button></div></div>';
    });
    if (vids.length && taps.length) {
      const covered = taps.filter((e) => vids.some((v) => v.startTs != null && e.ts >= v.startTs && e.ts <= v.startTs + v.duration * 1000)).length;
      h += '<p class="muted small">' + covered + ' of ' + taps.length + ' taps in this game fall inside these videos.</p>';
    }
    h += '</section></main>';
    return h;
  }

  function settingsView() {
    const p = S.player;
    let h = '<header class="bar"><button class="ghost" data-a="home">‹ Home</button><h1>Settings</h1><span></span></header><main>';
    h += '<section class="card"><h2>Player</h2><label class="label" for="pn">Name</label>' +
      '<input id="pn" data-p="name" type="text" value="' + esc(p.name) + '" placeholder="Not entered">';
    for (const t of S.teams) {
      h += '<label class="label">Jersey # — ' + esc(t.name) + '<input data-jersey="' + t.id + '" type="text" inputmode="numeric" value="' +
        esc((p.jerseys || {})[t.id] || '') + '" placeholder="Not entered"></label>';
    }
    h += '</section>';
    for (const t of S.teams) {
      h += '<section class="card"><h2>Team: ' + esc(t.name) + '</h2>' +
        '<label class="label">Team name<input data-t="' + t.id + '" data-k="name" type="text" value="' + esc(t.name) + '"></label>' +
        '<label class="label">Season<input data-t="' + t.id + '" data-k="season" type="text" value="' + esc(t.season) + '" placeholder="Not entered"></label>' +
        '<label class="label">Game format<select data-t="' + t.id + '" data-k="periodFormat">' +
        '<option value="halves"' + (t.periodFormat === 'halves' ? ' selected' : '') + '>2 halves</option>' +
        '<option value="quarters"' + (t.periodFormat === 'quarters' ? ' selected' : '') + '>4 quarters</option></select></label>' +
        '<label class="label">Minutes per period<input data-t="' + t.id + '" data-k="periodMinutes" type="number" inputmode="numeric" min="1" value="' +
        (t.periodMinutes == null ? '' : t.periodMinutes) + '" placeholder="Not entered"></label>' +
        '<label class="label">Foul-out limit<input data-t="' + t.id + '" data-k="foulLimit" type="number" inputmode="numeric" min="1" value="' +
        (t.foulLimit == null ? '' : t.foulLimit) + '" placeholder="No warning"></label>' +
        '<p class="muted small">Changes apply to the next game you start.</p></section>';
    }
    h += '<section class="card"><h2>Family account</h2><p class="muted small" id="syncline">' + esc(S.syncText) + '</p>';
    if (Sync.configured && Sync.signedIn()) {
      h += '<p>Signed in as <b>' + esc(Sync.email()) + '</b></p>' +
        '<button class="big" data-a="syncnow">Sync now</button>' +
        '<button class="big dangerbtn" data-a="signout">Sign out on this phone</button>';
    } else if (Sync.configured) {
      h += '<form id="signin"><label class="label" for="fe">Family email</label>' +
        '<input id="fe" name="email" type="email" autocomplete="username" autocapitalize="none">' +
        '<label class="label" for="fp">Family password</label>' +
        '<input id="fp" name="password" type="password" autocomplete="current-password">' +
        '<p class="alertline" id="signinmsg"></p>' +
        '<button class="big primary" type="submit">Sign in</button></form>' +
        '<p class="muted small">Signing in with a different family account switches this device to that family\'s games. Each account\'s games are kept apart on this device, and switching back brings yours back.</p>';
    }
    h += '<p class="muted small">App version ' + APP_VERSION + '</p>' +
      '<button class="big" data-a="update">Check for app update</button></section>';
    h += '<section class="card"><h2>What shows on the board</h2>';
    for (const pair of TOGGLE_LIST) {
      h += '<label class="check"><input type="checkbox" data-stat-toggle="' + pair[0] + '"' + (on(pair[0]) ? ' checked' : '') + '>' + pair[1] + '</label>';
    }
    h += '<label class="check"><input type="checkbox" data-set="trackMinutes"' + (S.settings.trackMinutes ? ' checked' : '') + '>Time on court (IN / OUT clock)</label>' +
      '<label class="check"><input type="checkbox" data-set="trackScore"' + (S.settings.trackScore ? ' checked' : '') + '>Team score</label>' +
      '<p class="muted small">Points are always calculated from made shots.</p></section></main>';
    return h;
  }

  /* ---------- taps ---------- */
  app.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-a]');
    if (!el) return;
    const a = el.dataset.a;
    if (a === 'shot') record(el.dataset.stat, el.dataset.v);
    else if (a === 'stat') record(el.dataset.stat, 1);
    else if (a === 'score') record(el.dataset.side, Number(el.dataset.n));
    else if (a === 'court') record('court', Stats.onCourt(S.events) ? 'out' : 'in');
    else if (a === 'undo') { const last = S.events[S.events.length - 1]; if (last) removeEvent(last.id); }
    else if (a === 'delev') removeEvent(el.dataset.id);
    else if (a === 'pnext') shiftPeriod(1);
    else if (a === 'pprev') shiftPeriod(-1);
    else if (a === 'togglescore') { S.scoreOpen = !S.scoreOpen; render(); }
    else if (a === 'end') endGame();
    else if (a === 'home') go('home');
    else if (a === 'settings') go('settings');
    else if (a === 'season') go('season');
    else if (a === 'video') {
      DB.get('meta', videoKey(S.game.id)).then((m) => {
        S.video = { meta: m || { key: videoKey(S.game.id), gameId: S.game.id, videos: [] }, current: null, lining: false, busy: null, filter: 'all', period: 'all', clipId: null, clip: null, reelOn: false, exporting: null, exported: null, exportMsg: null };
        go('video');
      });
    }
    else if (a === 'vplay' || a === 'vline') {
      showVideo(el.dataset.id); S.video.lining = a === 'vline'; S.video.clipId = null; S.video.clip = null; S.video.reelOn = false; render();
      if (a === 'vplay') seekPlay(0);
      window.scrollTo(0, 0);
    }
    else if (a === 'vcancel') { S.video.lining = false; render(); }
    else if (a === 'cplay') { if (S.video.reelOn && !inReel(el.dataset.id)) S.video.reelOn = false; playClip(el.dataset.id); }
    else if (a === 'cstar') {
      const m = S.video.meta;
      const id = el.dataset.id;
      const set = (m.reel || []).filter((x) => x !== id);
      if (set.length === (m.reel || []).length) set.push(id);
      m.reel = S.events.map((e) => e.id).filter((x) => set.indexOf(x) !== -1); // keep the reel in game order
      saveVideoMeta(); refreshClipUI();
    }
    else if (a === 'reeladd') {
      const m = S.video.meta;
      const add = shownClips().filter((c) => c.v).map((c) => c.e.id);
      m.reel = S.events.map((e) => e.id).filter((x) => add.indexOf(x) !== -1 || (m.reel || []).indexOf(x) !== -1);
      saveVideoMeta(); refreshClipUI(); toast(m.reel.length + ' clips in the reel');
    }
    else if (a === 'reelclear') {
      if (!window.confirm('Take every clip out of the highlight reel?')) return;
      S.video.meta.reel = []; S.video.reelOn = false;
      saveVideoMeta(); render();
    }
    else if (a === 'reelplay') {
      const list = reelClips();
      if (!list.length) { toast('No clips in the reel can be played'); return; }
      S.video.reelOn = true;
      playClip(list[0].e.id);
      window.scrollTo(0, 0);
    }
    else if (a === 'reelexport') exportReel();
    else if (a === 'exportcancel') { if (EXP) EXP.cancel = true; }
    else if (a === 'exportdone') {
      if (S.video.exported) URL.revokeObjectURL(S.video.exported.url);
      S.video.exported = null; S.video.exportMsg = null; render();
    }
    else if (a === 'exportshare') {
      const x = S.video.exported;
      if (!x) return;
      let file = null;
      try { file = new File([x.blob], x.name, { type: x.type }); } catch (e) { /* older browser */ }
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: 'Highlights' }).catch((e) => { if (e && e.name !== 'AbortError') toast('Sharing did not work: ' + e.name); });
      } else toast('This device cannot share a file from here. Use Download the file.');
    }
    else if (a === 'reelstop') { S.video.reelOn = false; S.video.clip = null; if (videoEl) videoEl.pause(); refreshClipUI(); }
    else if (a === 'cprev') stepClip(-1);
    else if (a === 'cnext') stepClip(1);
    else if (a === 'cfilter') { S.video.filter = el.dataset.v; render(); }
    else if (a === 'cperiod') { S.video.period = el.dataset.v; render(); }
    else if (a === 'cnudge') { // this one clip shows the wrong moment: shift it and play it again
      const m = S.video.meta;
      const id = S.video.clipId;
      if (!id) return;
      m.nudges = m.nudges || {};
      const d = Number(el.dataset.d);
      if (d === 0) delete m.nudges[id]; else m.nudges[id] = (m.nudges[id] || 0) + d;
      saveVideoMeta(); playClip(id);
    }
    else if (a === 'vsync') {
      const v = S.video.meta.videos.find((x) => x.id === S.video.current);
      const e = S.events.find((x) => x.id === el.dataset.id);
      if (!v || !e || !videoEl) return;
      videoEl.pause();
      v.startTs = Math.round(e.ts - videoEl.currentTime * 1000); // the moment on screen now = the moment of that tap
      v.source = 'manual';
      S.video.lining = false; S.video.clipId = null; S.video.clip = null;
      saveVideoMeta(); render(); toast('Lined up to ' + describe(e));
    }
    else if (a === 'hlsave') {
      const k = el.dataset.k;
      const url = document.getElementById(k).value.trim();
      if (!/^https:\/\/[^\s"<>]+\.[^\s"<>]+$/.test(url)) { toast('That is not a link. It should start with https://'); return; }
      saveLink(k, url).then(() => toast(youtubeId(url) || youtubeList(url) ? 'Link saved' : 'Link saved (not a YouTube link, so it opens in the browser)')).catch(saveFailed);
    }
    else if (a === 'hlclear') {
      if (!window.confirm('Remove this link from the game? The video itself is not deleted.')) return;
      saveLink(el.dataset.k, '').catch(saveFailed);
    }
    else if (a === 'vremove') {
      if (!window.confirm('Remove this video from the game? The video itself stays in Photos.')) return;
      const id = el.dataset.id;
      S.video.meta.videos = S.video.meta.videos.filter((x) => x.id !== id);
      if (VIDEO_FILES[id]) { URL.revokeObjectURL(VIDEO_FILES[id].url); delete VIDEO_FILES[id]; }
      if (S.video.current === id) { S.video.current = null; if (videoEl) { videoEl.pause(); videoEl.removeAttribute('src'); videoEl.dataset.vid = ''; } }
      saveVideoMeta(); render();
    }
    else if (a === 'notes') { if (!S.notes) S.notes = blankNotes(S.game.id); go('notes'); }
    else if (a === 'backsummary') { if (noteTimer) saveNotes(true); go('summary'); }
    else if (a === 'rate') {
      const v = Number(el.dataset.v);
      S.notes[el.dataset.k] = S.notes[el.dataset.k] === v ? null : v; // tap the chosen number again to clear it
      saveNotes(true); render();
    }
    else if (a === 'tag' || a === 'addtag') {
      let t = el.dataset.v;
      if (a === 'addtag') { t = (document.getElementById('newtag').value || '').trim(); if (!t) return; }
      S.notes.tags = S.notes.tags || [];
      const i = S.notes.tags.indexOf(t);
      if (i === -1) S.notes.tags.push(t); else if (a === 'tag') S.notes.tags.splice(i, 1);
      saveNotes(true); render();
    }
    else if (a === 'sfilter') { S.sFilter = el.dataset.id; render(); }
    else if (a === 'starter') {
      const v = el.dataset.v === 'yes';
      S.game.starter = S.game.starter === v ? null : v; // tap the chosen one again to clear it
      saveGame().then(() => Sync.kick());
      render();
    }
    else if (a === 'open') openGame(el.dataset.id, el.dataset.view);
    else if (a === 'syncnow') { toast('Syncing…'); Sync.kick(); }
    else if (a === 'update') {
      if (navigator.onLine === false || !('caches' in window)) { toast('Needs a connection to update'); return; }
      toast('Getting the latest version…');
      // throw away the saved copy of the app (not the games) and load it fresh
      Promise.resolve(navigator.serviceWorker && navigator.serviceWorker.getRegistration())
        .then((r) => r && r.update()).catch(() => {})
        .then(() => caches.keys()).then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
        .then(() => window.location.reload());
    }
    else if (a === 'signout') {
      if (!window.confirm('Sign out on this phone? Games already on this phone stay here. To switch families, sign out and then sign in with the other family account.')) return;
      Sync.signOut().then(() => go('settings'));
    }
    else if (a === 'pickteam') {
      // keep what was typed while the team buttons redraw
      const f = document.getElementById('newgame');
      const keep = f ? { o: f.opponent.value, l: f.location.value } : null;
      S.newTeamId = el.dataset.id; render();
      const f2 = document.getElementById('newgame');
      if (keep && f2) { f2.opponent.value = keep.o; f2.location.value = keep.l; }
    }
    else if (a === 'reopen') {
      S.game.status = 'live'; S.game.endedAt = null; S.game.deviceId = S.deviceId; saveGame(); go('board');
    }
    else if (a === 'delgame') {
      if (!window.confirm('Delete this game and all of its taps? This cannot be undone.')) return;
      // leave a small "deleted" marker so the other phones remove it too
      const gone = { id: S.game.id, date: S.game.date, status: 'final', deleted: true, deviceId: S.game.deviceId, updatedAt: Date.now() };
      DB.deleteGame(gone.id).then(() => DB.put('games', gone)).then(() => DB.del('meta', noteKey(gone.id))).then(() => DB.del('meta', videoKey(gone.id)))
        .then(() => { S.game = null; S.events = []; go('home'); }).catch(saveFailed);
    }
  });

  app.addEventListener('submit', (ev) => {
    if (ev.target.id === 'newgame') { ev.preventDefault(); startGame(ev.target); }
    if (ev.target.id === 'signin') {
      ev.preventDefault();
      const f = ev.target;
      const msg = document.getElementById('signinmsg');
      msg.textContent = 'Signing in…';
      Sync.signIn(f.email.value.trim(), f.password.value)
        .then((r) => { if (r && r.switched) { msg.textContent = 'Switching to that family\'s games…'; location.reload(); } else go('settings'); })
        .catch((e) => { msg.textContent = 'Could not sign in: ' + ((e && e.message) || 'no connection'); });
    }
  });

  /* notes: remember every keystroke so nothing typed is lost */
  app.addEventListener('input', (ev) => {
    const k = ev.target.dataset && ev.target.dataset.n;
    if (!k || !S.notes) return;
    S.notes[k] = ev.target.value;
    saveNotes(false);
  });

  app.addEventListener('change', (ev) => {
    const el = ev.target;
    const d = el.dataset;
    if (d.clipset) { S.settings[d.clipset] = Number(el.value); DB.put('meta', S.settings).catch(saveFailed); render(); return; }
    if (el.id === 'vidpick') { if (el.files && el.files.length) addVideos(el.files); el.value = ''; return; }
    if (d.f && S.game) { // summary fields
      if (d.f === 'opponent' || d.f === 'location') S.game[d.f] = el.value.trim();
      else S.game[d.f] = el.value === '' ? null : Math.max(0, parseInt(el.value, 10) || 0);
      finishFields(S.game);
      saveGame().then(() => Sync.kick());
      render();
    } else if (d.seasonpick) {
      S.sSeason = el.value; render();
    } else if (d.p) {
      S.player[d.p] = el.value.trim(); S.player.updatedAt = Date.now();
      DB.put('players', S.player).then(() => Sync.kick()).catch(saveFailed);
    } else if (d.jersey) {
      S.player.jerseys = S.player.jerseys || {};
      S.player.jerseys[d.jersey] = el.value.trim(); S.player.updatedAt = Date.now();
      DB.put('players', S.player).then(() => Sync.kick()).catch(saveFailed);
    } else if (d.t) {
      const t = teamOf(d.t);
      if (d.k === 'periodMinutes' || d.k === 'foulLimit') t[d.k] = el.value === '' ? null : Math.max(1, parseInt(el.value, 10) || 1);
      else if (d.k === 'name') t.name = el.value.trim() || t.type;
      else t[d.k] = el.value.trim();
      t.updatedAt = Date.now();
      DB.put('teams', t).then(() => Sync.kick()).catch(saveFailed);
    } else if (d.statToggle) {
      S.settings.enabledStats[d.statToggle] = el.checked; DB.put('meta', S.settings).catch(saveFailed);
    } else if (d.set) {
      S.settings[d.set] = el.checked; DB.put('meta', S.settings).catch(saveFailed);
    }
  });

  /* tick the on-court clock once a second without redrawing the board */
  setInterval(() => {
    if (S.view !== 'board') return;
    const c = document.getElementById('clock');
    if (c) c.textContent = Stats.clock(Stats.courtMs(S.events, Date.now()));
  }, 1000);

  /* upload a live game about once a minute when there is signal, as a backup */
  setInterval(() => { if (S.view === 'board') Sync.kick(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') Sync.kick(); });

  /* redraw the Home list without losing what is typed in the Start form */
  async function refreshHome() {
    const f = document.getElementById('newgame');
    const keep = f ? { o: f.opponent.value, l: f.location.value } : null;
    S.games = (await DB.all('games')).filter((g) => !g.deleted).sort((a, b) => b.date - a.date);
      await loadNotesMap();
    render();
    const f2 = document.getElementById('newgame');
    if (keep && f2) { f2.opponent.value = keep.o; f2.location.value = keep.l; }
  }

  Sync.setOnChange(async (res) => {
    S.syncText = await Sync.statusText();
    const pulled = res && res.pulled;
    if (res && res.notesPulled) { // notes arrived from another device
      await loadNotesMap();
      if (S.view === 'summary' && S.game) {
        S.notes = S.notesByGame[S.game.id] || null;
        const vm = await DB.get('meta', videoKey(S.game.id));
        const typing = document.activeElement && document.activeElement.classList.contains('linkin');
        S.links = linksOf(vm);
        if (!typing) render();
      }
      else if (S.view === 'season') { await loadSeason(); render(); }
      else if (S.view === 'home') await refreshHome();
    }
    if (res && res.profilePulled) { // names / team settings arrived from another device
      S.teams = (await DB.all('teams')).sort((a, b) => (a.order || 0) - (b.order || 0));
      S.player = (await DB.all('players'))[0];
      if (S.view === 'home') { await refreshHome(); return; }
      render();
      return;
    }
    if (S.view === 'home' && pulled) { await refreshHome(); return; }
    if (S.view === 'season' && pulled) { await loadSeason(); render(); return; }
    if (S.view === 'summary' && pulled && S.game) {
      const g = await DB.get('games', S.game.id);
      if (!g || g.deleted) { S.game = null; S.events = []; go('home'); return; }
      if (g.updatedAt !== S.game.updatedAt) { openGame(g.id, 'summary'); return; }
    }
    const el = document.getElementById('syncline');
    if (el) el.textContent = S.syncText;
  });

  /* ---------- start up ---------- */
  async function init() {
    try {
      await DB.open();
      await DB.seed();
      S.teams = (await DB.all('teams')).sort((a, b) => (a.order || 0) - (b.order || 0));
      S.player = (await DB.all('players'))[0];
      S.settings = await DB.get('meta', 'settings');
      S.settings.enabledStats = Object.assign({}, DB.DEFAULT_SETTINGS.enabledStats, S.settings.enabledStats);
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
      let dev = await DB.get('meta', 'device');
      if (!dev) { dev = { key: 'device', id: uid() }; await DB.put('meta', dev); }
      S.deviceId = dev.id;
      await Sync.load();
      const live = (await DB.byIndex('games', 'status', 'live')).filter((g) => !g.deleted && mine(g));
      if (live.length) await openGame(live.sort((a, b) => b.startedAt - a.startedAt)[0].id, 'board');
      else await go('home');
    } catch (err) {
      console.error(err);
      app.innerHTML = '<div class="alert">Could not open this phone\'s storage, so nothing can be saved. ' +
        'If you are in Private Browsing, switch it off and reload.</div>';
    }
  }
  init();

  if ('serviceWorker' in navigator) {
    // when a new version finishes installing, switch to it right away (never in the middle of a live game)
    const hadOne = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadOne || reloaded || S.view === 'board') return;
      reloaded = true;
      window.location.reload();
    });
    window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
  }
})();
