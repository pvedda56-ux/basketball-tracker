/* Screens: Home (start a game), Board (live tracker), Summary, Settings. */
(function () {
  'use strict';

  const APP_VERSION = 7; // shown on screen so we can tell which version a device is running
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
    newTeamId: null, saveError: false, seasonRows: [], notes: null, notesByGame: {}, sFilter: 'all', sSeason: 'all', from: 'home', deviceId: null, syncText: ''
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
    if (S.view === 'season' || S.view === 'home') S.from = S.view;
    go(view || (g.status === 'live' ? 'board' : 'summary'));
  }

  async function go(view) {
    S.view = view;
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
    else html += homeView();
    app.innerHTML = html;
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
    if (S.sFilter !== 'all') rows = rows.filter((r) => r.g.teamId === S.sFilter);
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
        '<button class="big primary" type="submit">Sign in</button></form>';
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
      if (!window.confirm('Sign out on this phone? Games already on this phone stay here.')) return;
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
      DB.deleteGame(gone.id).then(() => DB.put('games', gone)).then(() => DB.del('meta', noteKey(gone.id)))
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
        .then(() => go('settings'))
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
      if (S.view === 'summary' && S.game) { S.notes = S.notesByGame[S.game.id] || null; render(); }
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
