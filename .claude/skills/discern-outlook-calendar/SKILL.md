---
name: discern-outlook-calendar
description: Mirrors the Outlook calendar (meetings, focus blocks and personal events) into Discerny's CALENDAR.md, keeping each event in step when it moves or is cancelled, proposes prep tasks and replies to unanswered invites into the Discerny inbox, reports meetings that overlap, and can capture action items from transcripts. Use when asked to check meetings or the calendar for Discerny, or as part of a Discerny refresh.
---

# discern-outlook-calendar

## Start

Read `FEED-SKILLS.md` in the Discerny app folder and follow its loop; this file adds only what is specific to the Outlook calendar. `AGENTS.md` is normally in context already; read it if it isn't, and find the data folder as its "Start here" says. With no data folder connected, ask the user which folder to use. If the Microsoft 365 connector's `outlook_calendar_search` tool is missing and the block has no `fixture:`, say the connector isn't connected and stop with every file untouched. Never accept, decline, forward or change an event.

## Tools

Microsoft 365 connector: `outlook_calendar_search`, and the host's MCP resource reader on an event's `uri` (attendees with their `responseStatus`, the body, `meetingTranscriptUrl`) and on a transcript URL.

## Connector behaviour (verified 2026-10-06)

- `outlook_calendar_search(query: "*", afterDateTime, beforeDateTime, order: "oldest", limit: 10, offset)`; follow `nextOffset`. Keep the window and limit this small: an unbounded pull was too large.
- Results are metadata only: `id`, `subject`, `organizer`, `attendees` (addresses only), `start` and `end` as `{dateTime, timeZone}`, `summary` (about 250 characters), `showAs`, `isAllDay`, `isCancelled`, `isOrganizer`, `importance`, `webLink` and `uri`. They don't include the user's response; read the event for that.
- `start` and `end` are wall-clock times in the named zone, which is often UTC. Pass each pair to the helper as it is; never treat it as UTC yourself.
- Transcripts reach only the organiser, through the event's `meetingTranscriptUrl`. An empty transcripts array means none was recorded. AI recaps and recordings aren't reachable.

## Block

`## outlook-calendar`, a horizon feed: `lookahead-duration` (default `P14D`), `exclude-subject` (regular expressions, which the helper applies: how the user keeps new events out of Discerny; one already in `CALENDAR.md` is kept in step until it is archived), `prep-signals` (a regular expression), `invite-check-cap` (the read budget for every event and transcript read, default 6), `transcripts` (`off`, the default, or `organizer-only`), `last-run-utc` and `last-result`; optional `page-cap` and `fixture`.

## Passes

Passes E, A and B share one fetch of the state's `window`. Fetch it a week at a time, oldest first, each week with its own `page-cap`, and merge by `id`. The window is whole when every week was read to its last page.

- **E, events.** Send every event to `discern events`, as "Events from a horizon feed" in `FEED-SKILLS.md` says; the rows are under "Feed keys". The helper decides what each one is and what to leave out, so leave none out yourself: not all-day, solo, free, social or cancelled ones. Then spend the read budget in this order:
  1. Each Meeting in `gone`, by its `event-id`, whose `uri` is `calendar:///events/<event-id>`. One that can still be read, and isn't cancelled, was only moved out of the window: send it back as a full row, with the response the read shows.
  2. Each Meeting in `to_read`, as the last call for the events returned it and in that order, once a run. Send `{"event-id", "response"}` for each one read, in one call.

  `response` is the user's own `responseStatus`: `accepted`, `declined`, `tentative` for `tentativelyAccepted`, and `not responded` for `none` or `notResponded`. Those left unread are not yet checked.
- **A, prep needed.** Only the Meetings (not Focus blocks) in pass E's `added` that have yet to start, aren't free and weren't found declined: a Meeting tracked before this run had its prep decided then. One needs prep when its subject matches `prep-signals`, the user organises it (they need an agenda), it has attachments, or its summary asks the user to review, bring or prepare something. It also needs prep when a priority person organises it and the summary has an agenda, a pre-read or a document URL. When the summary can't decide, read the event (it counts against the budget). If that read shows no prep is needed, `discern ignore` its `prep` feed key with the reason "no prep needed". Otherwise a Meeting with no signal is dropped silently, including one read only for pass E. Match prep candidates with `suffix: "prep"`.
- **B, unanswered invites.** Decide pass A first. These are the Meetings pass E found `not responded` this run that start within 3 days, aren't free, and are tentative, high importance or from a priority person. When the Meeting has a prep draft from this run, add "No response recorded." to that draft's description; when it has a tracked prep or invite item, add the Comment "No response recorded." to it (not to acknowledge: it is about the user), unless its description or a Comment already says so. Otherwise match with `suffix: "invite"` and draft an invite item.
- **Overlaps.** Among Meetings still to come that are `busy` or `tentative`, and neither cancelled nor declined, report up to 5 pairs that overlap.
- **T, transcripts**, only when `transcripts` is `organizer-only`. Search the state's `lookback` the same way and keep ended events the user organised that are Meetings in `CALENDAR.md` or `CALENDAR-ARCHIVE.md`: search the two files for the feed key `calid|<event-id>`, whose event must have `kind: meeting`. Any other may be Personal, or one the user keeps out, so never read it or name it. Read each event kept, then its `meetingTranscriptUrl`. Each explicit action item with an owner becomes an item, matched with suffix `transcript-<n>`. The user's own item is a task; someone else's is a waiting-for item, "Waiting: <what> from <person>" with `status: waiting`, and `waiting-on` and `people-involved` that person, its description saying "Agreed at <meeting> on <d Mon>.". Give `due-date` only when a date is stated, and set urgency by the shared policy. Never copy transcript text into a file.

Prep, invite and transcript items are proposals. Once `discern add` has given each its ID, propose its Relationship to its Meeting with `discern propose`: `"kind": "prepares"` for a prep item, and the default, `related`, for the others.

## Feed keys

`cal` scheme. A `discern events` row, from what the search returned:

`{"event-id": <id>, "subject", "start": <the pair>, "end": <the pair>, "all-day": <isAllDay>, "show-as": <showAs>, "cancelled": <isCancelled>, "is-organizer": <isOrganizer>, "organizer": <address>, "organizer-name", "attendees": [<addresses>], "web-link": <webLink>}`

Each `discern match` candidate is something about an event, never the event itself: `{"key": <id>, "scheme": "cal", "subject": ..., "start": <the start pair>, "suffix": ...}`, with the suffix its pass names. Write the `refs` that `match` returns as the draft's `feed-keys`.

## Assess cues

- Every proposal here is derived: pass `derived: true`.
- Prep and invite items: `due-date` and `due-time` are the meeting's local start; urgency is `today` if the meeting is today, `this week` within 7 days, else `soon`.

## Item specifics

- **Prep:** title "Prepare for <meeting> (<d Mon HH:MM>)", `type: task`, `raised-by` the organiser (left out when the user organises), `priority: medium` (`high` when a priority person asks for something specific). `origin`: `Calendar "<subject>" organised by <organiser>, <d Mon HH:MM>–<HH:MM>`. The description says why prep is needed; `links` are `[Outlook event](<webLink>)` and any agenda or pre-read link. `interaction: none`.
- **Invite:** title "Respond to invite: <meeting> (<d Mon HH:MM>)", `type: task`, `priority: low`, `origin: Calendar invite from <organiser>`, `interaction: none`, and the description "No response recorded; starts <d Mon HH:MM>.".
- **Transcript:** title is the action item, or the waiting-for title for someone else's. `origin: Transcript of "<subject>" (<d Mon>)`, `interaction: linked`.
- **Comments** are by `calendar`: `discern comment <id> --author calendar`. They name no `--sender`, as they count for no one.

## Known limits

- Only events within `lookahead-duration` are seen; later ones appear as they come closer.
- Responses are read only in the 3 days before a Meeting, until the user has answered. An answer they change after that isn't seen.
- A room or a mailing list among the attendees counts as other people, so the event is a Meeting.
- Transcripts exist only for meetings the user organised.

## Fixtures

With `fixture: <folder>` in the block, read instead of calling the connector: `events.json` (results for the whole window), `lookback.json` (results for the transcript window) and `resources.json` (events and transcripts, keyed by `uri` or URL; an event missing from it can't be read). `scenario.json` holds only the run time, which `discern state` uses; pass `--now <run_start>` to every later `discern` command.
