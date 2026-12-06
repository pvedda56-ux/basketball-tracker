# Basketball Stat Tracker

Phase 1 of the Basketball Training Dashboard: a live stat tracker for one player.
A plain web page (no build step) that installs to a phone's home screen and works offline.

## Run it on this Mac

```bash
cd ~/dev/Basketball-Tracker && python3 -m http.server 8765 --bind 127.0.0.1
```

Then open http://localhost:8765/

## Files

- `index.html`, `styles.css` – the page and its look
- `app.js` – the screens: Home, live Board, Summary, Settings
- `db.js` – storage on the device (players, teams, games, statEvents), per Section 9 of the spec
- `stats.js` – all calculations; totals always come from the tap log
- `sw.js`, `manifest.webmanifest`, `icons/` – offline support and home-screen install

## Notes

- Every tap is a StatEvent: game, player, stat, value, period, timestamp.
- Each game has `synced: false`, ready for Phase 2 (game log + Google Sheet push).
- Game score = Hollinger Game Score.
- When files change, bump `CACHE` in `sw.js` so phones pick up the new version.
- Not hosted anywhere yet. A phone needs an https address to install it; that is not decided.
