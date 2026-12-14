# Feeds
<!-- Settings and state for feed skills.
     "## defaults" holds settings every feed skill shares; each skill then keeps its own
     "## <feed-name>" block.
     A key ending in -utc holds a UTC time (ISO 8601, `2026-10-15T15:05:41Z`), unlike the other files,
     which use local time in `timezone` (`YYYY-MM-DD HH:MM`).
     A key ending in -duration holds an ISO 8601 duration (PT2H, P1D).
     Skills change single lines through tools/discern.mjs.
     See FEED-SKILLS.md. -->

## defaults
- timezone: UTC
- priority-people:
- personal-domains: gmail.com, outlook.com, hotmail.com, icloud.com, yahoo.com
- page-cap: 10
- log-runs: true
