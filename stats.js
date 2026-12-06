/* All the math. Totals are always worked out from the list of taps
   (StatEvents), never stored, so the box score and the tap log can't disagree. */
(function () {
  'use strict';

  const COUNTERS = ['oreb', 'dreb', 'ast', 'stl', 'blk', 'to', 'foul', 'defl', 'charge'];

  function totals(events) {
    const t = {
      p2m: 0, p2a: 0, p3m: 0, p3a: 0, ftm: 0, fta: 0,
      oreb: 0, dreb: 0, ast: 0, stl: 0, blk: 0, to: 0, foul: 0, defl: 0, charge: 0,
      teammates: 0, them: 0, hasScore: false
    };
    for (const e of events) {
      if (e.stat === '2pt') { t.p2a++; if (e.value === 'made') t.p2m++; }
      else if (e.stat === '3pt') { t.p3a++; if (e.value === 'made') t.p3m++; }
      else if (e.stat === 'ft') { t.fta++; if (e.value === 'made') t.ftm++; }
      else if (e.stat === 'score_us') { t.teammates += Number(e.value) || 0; t.hasScore = true; }
      else if (e.stat === 'score_them') { t.them += Number(e.value) || 0; t.hasScore = true; }
      else if (COUNTERS.indexOf(e.stat) !== -1) t[e.stat]++;
    }
    t.fgm = t.p2m + t.p3m;
    t.fga = t.p2a + t.p3a;
    t.pts = 2 * t.p2m + 3 * t.p3m + t.ftm;
    t.reb = t.oreb + t.dreb;
    t.us = t.pts + t.teammates; // our team score = his points + teammates' points
    // "Game score" = John Hollinger's Game Score formula, the standard one-number box score rating.
    t.gameScore = t.pts + 0.4 * t.fgm - 0.7 * t.fga - 0.4 * (t.fta - t.ftm)
      + 0.7 * t.oreb + 0.3 * t.dreb + t.stl + 0.7 * t.ast + 0.7 * t.blk
      - 0.4 * t.foul - t.to;
    return t;
  }

  /* "57.1%", or a dash when there were no attempts (never a made-up 0%). */
  function pct(made, att) {
    if (!att) return '—';
    return (Math.round((made / att) * 1000) / 10).toFixed(1) + '%';
  }

  function efg(t) {
    if (!t.fga) return '—';
    return (Math.round(((t.fgm + 0.5 * t.p3m) / t.fga) * 1000) / 10).toFixed(1) + '%';
  }

  function astTo(t) {
    if (!t.ast && !t.to) return '—';
    if (!t.to) return t.ast + ' AST, 0 TO';
    return (Math.round((t.ast / t.to) * 10) / 10).toFixed(1);
  }

  /* Milliseconds on the court, from the IN / OUT taps. If he is still IN,
     count up to `now`. This is a real-time clock, so it includes stoppages. */
  function courtMs(events, now) {
    let ms = 0;
    let inAt = null;
    for (const e of events) {
      if (e.stat !== 'court') continue;
      if (e.value === 'in') { if (inAt === null) inAt = e.ts; }
      else if (inAt !== null) { ms += e.ts - inAt; inAt = null; }
    }
    if (inAt !== null) ms += Math.max(0, now - inAt);
    return ms;
  }

  function onCourt(events) {
    for (let i = events.length - 1; i >= 0; i--) {
      if (events[i].stat === 'court') return events[i].value === 'in';
    }
    return false;
  }

  function clock(ms) {
    const s = Math.floor(ms / 1000);
    const m = Math.floor(s / 60);
    const r = s % 60;
    return m + ':' + (r < 10 ? '0' : '') + r;
  }

  /* Periods in the order they were played, each with its own totals. */
  function byPeriod(events, basePeriods) {
    const order = basePeriods.slice();
    const map = {};
    for (const e of events) {
      if (!map[e.period]) { map[e.period] = []; if (order.indexOf(e.period) === -1) order.push(e.period); }
      map[e.period].push(e);
    }
    return order.map((p) => ({ period: p, totals: totals(map[p] || []), courtMs: courtMs(map[p] || [], 0) }));
  }

  window.Stats = { totals, pct, efg, astTo, courtMs, onCourt, clock, byPeriod };
})();
