# Stats screen and break timer

## Goal

- Track the hours spent in a day and show daily, weekly and monthly analytics.
- Add a configurable break timer: work interval, break length, optional auto-stop.

## Changes

1. `src/app/domain/chart.ts` — `BarSize` gains `week` and `month`. Weeks start on Monday, like the filter's week presets.
2. `src/app/domain/stats.ts` (new) — `trackedDuration` counts a running session up to `now`, `chartBarsNow` closes running sessions before `chartBars`, plus `elapsedDays`, `busiestBar` and the `dayRange`/`weekRange`/`monthRange` period helpers.
3. `src/app/providers/state.ts` — `settings` joins the app state, stored in `localStorage` under `settings`, with `updateBreakTimerSettings` that clamps the minutes.
4. `src/app/providers/break-timer.ts` (new) — `BreakTimer` service counts the work interval of the running session, reminds once per session with a snack bar and a desktop notification, optionally stops the session, then counts the break down.
5. `src/app/dialog-settings/` (new) — routed dialog with the break timer settings and the notification permission.
6. `src/app/screen-stats/` (new) — route `/stats` with Today / This week / This month cards (total, average per day, best day) and a daily/weekly/monthly bar chart (`stats-chart`).
7. `src/app/app.html` — Stats in the drawer, Settings button that shows the live countdown while the timer runs.
8. `src/main.ts` — the `stats` route and the `settings` dialog route; `src/styles.scss` — themes for card, slide toggle and button toggle; `src/assets/icons/settings.svg`.

## Tests

- `npm run build` must pass.
- The drawer change shifts the navigation screenshots: after verifying the visual change, run `npm run e2e:update-snapshots`.
