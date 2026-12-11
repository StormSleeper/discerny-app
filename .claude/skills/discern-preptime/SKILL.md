---
name: discern-preptime
description: Suggests when to prepare for coming meetings. For each open Prep task booked below its estimate, finds free 30-minute sessions in Discerny's CALENDAR.md before its Meeting, within the working hours in SETTINGS.toml, and adds them as a Comment on the task for the user to book. Use only when the user asks, such as "suggest prep time", "when can I prepare for my meetings" or "run discern-preptime"; no refresh runs it.
---

# discern-preptime

Work in the Discerny data folder ("Start here" in `AGENTS.md` says how to find it) and follow "Rules for every edit" in `AGENTS.md`; read it first if it isn't already in context. Run this skill only when the user asks for it.

**Read-only towards the calendar.** This skill reads only the files in the data folder, never Outlook or any other calendar, so it calls no connector. Never create, change, accept or decline an event, and never book a session for the user. Its only writes are the Comments in step 3: never edit `CALENDAR.md`, `FEEDS.md`, `RELATIONSHIPS.md` or a Prep task's estimate or booked time. The user books each session in their calendar under the title the Comment gives, and the next calendar run books its time to the task.

1. **Suggest.** Run `discern preptime` (`node tools/discern.mjs preptime` in the app folder). It prints JSON and changes no file:
   - `tasks`, one for each open Prep task booked below its estimate whose Meeting is still to come, earliest Meeting first: `id`, `meeting`, `need`, `sessions`, `missing` (`PT0M` when the sessions cover the need), `comment` and `changed`.
   - `skipped`: the Prep tasks passed over, each with its `why`.
   - `calendar_read`: when a calendar run last read the calendar, in local time, or `null` for never; `calendar_read_today`: whether that was today.
2. **Freshness.** The sessions are only as good as `CALENDAR.md`. Say when the calendar was last read. If `calendar_read_today` is false, say the suggestions may miss changes since then, and suggest a calendar run (`discern-outlook-calendar`) and then this skill again. Don't run it yourself: carry on.
3. **Comment.** For each task with `changed: true`, add its `comment` to it with `discern comment <id> --author agent <text>`. Pass the `comment` text exactly, line breaks and all, as one argument the shell leaves alone, since a Task title may hold `"`, `'`, `$` or a backtick. Never put it in double quotes, which such a title breaks.
   - In a POSIX shell (Bash, sh): `node tools/discern.mjs comment T-0033 --author agent '<text>'`: keep the single quotes when you fill the placeholder in, and write each `'` in the text as `'\''`.
   - In PowerShell 7: a single-quoted here-string, `node tools/discern.mjs comment T-0033 --author agent @'`, the text from the next line on, then `'@` at the start of its own line. Nothing inside needs escaping. Windows PowerShell 5.1 strips `"` from an argument, so use a POSIX shell or PowerShell 7.

   A task with `changed: false` already has this suggestion as its latest: add nothing to it. Never add `--to-acknowledge` or `--sender`.
4. **Report** one line per task, naming its Meeting by ID: the sessions offered, as its Comment words them, how much is short when `missing` isn't `PT0M`, or "unchanged, no new Comment" for `changed: false`. Then one line per skipped task with its reason, and the freshness line from step 2. Name nothing else from the calendar, and never a Personal Event, not even to explain why a time isn't offered. End with a one-line result, such as `prep tasks 3 · comments +2 · unchanged 1 · short 1 · skipped 0 · calendar read 12 Oct 07:05`.
