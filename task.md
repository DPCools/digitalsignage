# SignFlow — Task Status

## Done

**Screens & Groups**
- Screen pairing, heartbeat tracking, offline detection, snapshots.
- Per-group timezone and audio bridge (Axis speaker) management.

**Content**
- Content library with approval workflow (pending/approved/rejected), expiry.
- HTML template gallery with variable substitution.

**Playlists**
- Grid layout presets (2x2 etc.) alongside legacy 4-zone layout, per-cell fixed/dynamic mode.

**Schedules**
- Recurrence (once/daily/weekly/monthly), priority, screen/group targeting.
- Month-calendar view with day-detail side panel (`apps/admin/src/app/(dashboard)/schedules/page.tsx`).
- Conflict indicator: flags same-priority schedules with overlapping time and screen/group targets on the same day — warning icon on the month cell, on the day-list card, and a named callout in the schedule detail panel.

**Alerts**
- Emergency alert triggering (manual + API), per-site targeting and recipients on the Axis trigger API.
- Alert sound library (upload/select, `soundRepeat`), reusable alert templates.

**Analytics / Proof of Play**
- Total plays, play time, active/online screens, plays-per-day chart.
- Drill-down by content and by screen, CSV export on both.

**Notifications**
- Branded, editable email templates per event (screen offline/added/reconnected, alert triggered, user invited), placeholder validation.
- Recipient lists decoupled from a single SMTP config; SMTP moved to env vars.
- Web push notifications (per-admin browser subscription), independent of email recipient lists.
- Screen-offline detection cron (1 min tick) — fires both email and push.

**Admin/Settings**
- Per-org default timezone/locale, RTSP transcode caps, API key site-locking (`allowedSiteIds`).
- Audit log with reset.

**Player**
- Durable offline playback, connectivity pill, auto-repair/reconnect.
- Zone rendering, transitions, emergency overlay with sound.

## Known local-dev quirks

- Local dev DB needed a manual tenant-migration run (`pnpm db:migrate:tenant`) to pick up the `ScreenGroup.timezone` column — already applied locally.
