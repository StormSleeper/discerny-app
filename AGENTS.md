# Discerny: instructions for agents

Discerny is a task tracker and knowledge base kept as plain Markdown files in a data folder. It borrows from David Allen's Getting Things Done (GTD): new things land in an inbox, are clarified into items, and are organised by project, person and system. The user works on the files through a local web page; you, the agent, work on the same files directly. The files are the only source of truth, so the user and you always see the same state.

This file is the contract for any agent that reads or edits a Discerny data folder, and for any skill written to do so. Read it before acting.

## Terms used here

- **Discerny**: the app, its file formats and a data folder. Agents, connectors and feeds sit outside it.
- **The app**: Discerny's own program: the UI, the helper, these instructions and the skills. It lives in the app folder, this folder, and holds no one's data.
- **The data folder**: a folder of Discerny files (`TASKS.md` and the rest) holding one user's items, records and the bookkeeping that goes with them. It is kept apart from the app, so the app can work with whichever data folder is connected to it: the user's own, or one for testing. In this file a bare file name such as `TASKS.md` means the file in the data folder.
- **The UI**: the web page, `discerny.html`. When this file says "the UI does X", it means the page, not you.
- **The user**: the one person the data folder belongs to. Their record in `PEOPLE.md` is always `P-0001`, and that ID is never given to anyone else.
- **The agent**: you, an AI working on the data folder from outside Discerny by following these instructions.
- **Skill**: a named set of instructions (`discern-<name>`) that ships with the app and that an agent runs on request.
- **Feed skill**: a skill that reads one feed (a mailbox, Teams chat, a calendar, an export) and puts proposals to the user, new items in `INBOX.md` among them. The calendar's events are the exception: they go straight into `CALENDAR.md`.
- **Item**: one tracked thing (a task, process, document or FYI), proposed, open or done. **Event**: one thing in the user's calendar, mirrored in `CALENDAR.md`: a **Meeting** (other people are in it), a **Focus block** or a **Personal Event**. **Record**: a person, project or system that items are about.
- **Description**: what an item, event or record is, written once by whoever creates it. **Comment**: a timestamped addition to one, with its author. See "Descriptions and Comments".

## Start here

1. Find the data folder: run `node tools/discern.mjs connect` in the app folder, which prints it as `folder`. Without Node, it is `data_folder` in `config.toml` in the app folder: a path in single quotes as written, or in double quotes with `\\` and `\"` standing for `\` and `"`. If none is connected (exit 2), ask the user which folder holds their Discerny data and run `node tools/discern.mjs connect <folder>`; to start a new one, `node tools/discern.mjs new <folder>` copies the starter files and connects to the copy. Never write data files into the app folder. Run each helper command on its own; if the session isn't in the app folder, call the helper by its full path (`node <app folder>/tools/discern.mjs …`) rather than changing folder.
2. If the helper refuses the data folder because of its Format (exit 2, naming the folder's Format and the app's), do no work on it. Tell the user what the message says. For an older folder, offer the Upgrade: they can ask you to "upgrade my Discerny folder", which the `discern-upgrade` skill does. A folder older than Format 0.4.0.2, or with no Format recorded, is too old for this app to Upgrade: the message says to Upgrade it with Release v0.4.0.11 first, then with this version, and gives the Release's link. Pass that on and offer nothing more. A `DISCERNY.md` whose format line is there but can't be read is refused too: the message shows the form the line should take, `<!-- format: <version> -->`. Tell the user to fix that line themselves, and don't offer the Upgrade. The UI refuses the same folders with the same advice, and writes nothing to them. Never edit the folder by hand, `DISCERNY.md` included, to get past the refusal.
3. Read only what the request needs. Do not read every file. The tables below say when each file is needed.
4. Find items by searching for their ID (`T-0012`, `EV-0004`, `P-0003`, `PRJ-0001`, `SYS-0002`), then read or edit only those lines.
5. Ignore `new_discerny_repo/` in the app folder. It holds the blank starter files a new data folder is copied from. Never read or change it unless the user asks you to.
6. `README.md` is for people. You do not need it.

## Files

### In the data folder

| File | Holds | Agent reads |
|---|---|---|
| `TASKS.md` | Open items, flat list in ID order | by default |
| `DONE.md` | Completed items | `feed-key:` lines, by feed skills; otherwise only when asked |
| `INBOX.md` | Proposals from feed skills, waiting for the user to clarify them: new items, then changes under `## Changes` | during a run, and when the user asks about the inbox |
| `CALENDAR.md` | Events, coming and up to 30 days past. See "Event format" | when a meeting or the calendar is involved |
| `CALENDAR-ARCHIVE.md` | Events that ended more than 30 days ago | when asked about an older one |
| `PEOPLE.md` | One record per person: company, department, title, manager, Description, Comments, change history | when a person is involved |
| `PROJECTS.md` | One record per project, workstream, pod or deliverable (`PRJ-####`) | when an item has `projects` or a project is named |
| `SYSTEMS.md` | One record per system or platform (`SYS-####`) | when a system is involved |
| `RELATIONSHIPS.md` | One line per relationship between items, events and records | search by ID |
| `REFERENCE.md` | Web addresses, people's details and other things to look up, not act on | on demand |
| `ASK-AGENT.md` | The agent queue: requests the user left for you from the UI ("Ask agent") | when running `discern-ask-agent` |
| `ASK-AGENT-LOG.md` | Append-only record of agent requests you have actioned | append only; read when asked |
| `FEEDS.md` | Settings shared by feed skills (`## defaults`: time zone, priority people) and each feed's state: Read-till, filters, last run | by feed skills; `timezone` whenever a time is written |
| `IGNORED.md` | Feed keys never to be proposed again: ignored by a feed skill or deleted by the user, and the changes the user said No to | by feed skills |
| `DISMISSED.md` | Feed keys of proposals the user dismissed, kept only until their feed can no longer read the message again | by feed skills, through `discern match` |
| `REFRESH-LOG.md` | Reports of feed-skill runs, newest last (created on the first run) | append only; read when asked |
| `drafts/` | Messages you drafted for the user (`<ID>-<slug>.md`). Never sent | when asked |
| `INTERACTIONS.md` | The log of Interactions, the events the user has let through the inbox, and their decisions about Priority people. See "Interactions" | never to edit; `discern interaction` adds to it |
| `SETTINGS.toml` | The user's settings for this folder: the Priority pause, how the Interaction score counts, the user's own project and system types, and their working hours. See "Settings" | when the user asks about a setting; the helper reads it for you |
| `DISCERNY.md` | What the folder is, and its Format version as `<!-- format: <version> -->`. No file, or no comment, means a folder older than any Format this app can Upgrade; a comment that isn't in that form can't be read, and only the user puts it right (see "Start here"). `discern check` reports it. Only an Upgrade or the user changes it; never edit it | never; run `discern check` |

### In the app folder

| File | Holds | Agent reads |
|---|---|---|
| `FEED-SKILLS.md` | The protocol every feed skill follows | when running or writing a feed skill |
| `tools/discern.mjs` | The helper: `connect` and `new` for the data folder, `serve` to open the UI in a browser, `upgrade` for one in an older Format (0.4.0.2 or later), `interaction` to record an Interaction, `score --report` to see what's driving Interaction scores, `preptime` to find time to prepare for coming Meetings, and the IDs, times, feed key matching and writes feed skills need | run it; never read it |
| `migrations/` | One folder per Format change since 0.4.0.2, which `discern upgrade` runs. Its `README.md` says how to write one | when an Upgrade stops at a Migration's `INSTRUCTIONS.md`, or when changing the Format |
| `tools/evals/` | Recorded connector responses and expected results for testing the skills | only when testing a skill |
| `.claude/skills/` | The `discern-*` skills for Claude | when running one |
| `config.toml` | The app folder's settings. `data_folder` is the path of the connected data folder, written by `discern connect` and `discern new` | when Node is missing |
| `new_discerny_repo/` | The blank starter files for a new data folder | never, unless asked |
| `discerny.html` | The UI: the page, which holds only the document's skeleton, the snippet in its head that must run before first paint, and the tags that load the files in `ui/` | never |
| `ui/` | The UI's parts, loaded in order by plain tags with no build step: `core.js`, the parser for the data folder's files, which the helper also uses; `files.js`, which reaches the data folder through a folder handle or the server and runs the save queue, and holds the hooks a lower part fires so that a higher one can act, knowing nothing of items, state or the page; `model.js`, the app's state, lookups, dates, helpers for items and records, and search, which never changes a file or the page; `ops.js`, every change to items and records, with undo, ending in a save, along with reading the folder into state and toasts, which never builds markup, reads the page, navigates or moves focus, and fires a hook when the page must redraw; `links.js`, which turns a link into a view, an item and view state and back, and reads and writes the hash, which never changes items, navigates or builds markup; `views-shell.js`, `views-lists.js`, `views-records.js` and `views-panel.js`, the markup for every view, panel and component, built from state alone, which never change state, change items or use the page itself; `render.js`, which puts that markup on the page and keeps layout and focus, and never knows what a view means; `input.js`, which turns clicks, keys and typing into changes and navigation, with selection, focus, dialogs and opening a folder, and never builds markup; `main.js`, start-up, loaded last, which sets the listeners and draws the first gate and holds nothing else; and `discerny.css`, the styles. Each script may call only those before it, through the namespace `D.<part>` each offers, and keeps the rest private. Where a lower part must set off something higher up, such as a redraw, it fires a hook: `redraw`, `toast`, `runJob`, `afterJob`, `folderState` or `afterDraw`. `files.js` holds that fixed set, each hook has one higher part that installs its handler as it loads, and a hook only says something has happened or hands over a job, never fetching a value from above. `tools/test/ui-architecture.test.mjs` fails when any of this is broken | never |
| `icons/` | The UI's icons | never |
| `manifest.webmanifest` | What a browser needs to install the served UI as an app | never |
| `AGENTS.md`, `CLAUDE.md`, `README.md`, `LICENSE` | Instructions and documentation | this file only |

## Rules for every edit

- Edit single lines in place. Never rewrite a whole file, and never leave a file empty: the UI refuses to save over a file that suddenly loses its contents, so keep the `#` heading and header comments in every file.
- IDs are permanent and never reused. Each file with IDs has `<!-- next-id: N -->` near the top. When you add an item, use N and then increase it. Open items and inbox items share the counter in `TASKS.md`. `CALENDAR.md` and `CALENDAR-ARCHIVE.md` share the one in `CALENDAR.md`.
- Work only inside the data folder; change the app folder only when the user asks you to change Discerny itself: its UI, helper, instructions or skills. Never send, reply to, move or mark anything in an outside system (mail, chat, calendars). If the user wants a message sent, write a draft in `drafts/` and tell them.
- The UI may be open while you work. It notices your edits and does not overwrite them, but it is safest to edit only the lines you need.
- When you are unsure what the user meant, ask. If no one is there to answer, leave the item as it is and say why.
- Times without a time zone are the user's local time: the `timezone` in the `## defaults` block of `FEEDS.md`. State in `FEEDS.md` is UTC.

## Pointing the user at something

When you point the user at an item, event or record, give its ID, or `View/ID` if the view matters (`T-0142`, `waiting-for/T-0142`). Never give a full address: it holds a folder or port that may only be right on one machine. The user can paste either into Ctrl K in the UI to go there.

## Item format (TASKS.md, INBOX.md, DONE.md)

```
- [ ] T-0012 Title text {type: task; raised-by: Person Name, Other Name; people-involved: Person Name; waiting-on: Person Name; projects: PRJ-0001; tags: tag one, tag two; urgency: today|this week|soon|later|fyi; priority: high|medium|low; due-date: YYYY-MM-DD; due-time: HH:MM; prep-estimate-duration: PT2H; prep-booked-duration: PT1H; status: waiting|in progress; dependencies: T-0003; received-datetime: YYYY-MM-DD HH:MM; interaction: message|reply|linked|none}
  - origin: where it came from
  - description: what the item is
    further lines of it, indented 4 spaces
  - link: [label](https://…)
  - feed-key: scheme|key   for example mail|normalised subject, teams|chat|messageId, cal|date|subject
  - comment: {added-datetime: YYYY-MM-DD HH:MM; author: email; acknowledged: no}
    the Comment's text, indented 4 spaces
  - [ ] sub-task
```

- The sub-lines come in that order: `origin`, the description, `link`, `feed-key`, the Comments oldest first, then sub-tasks.
- `type`: task, process, document or fyi. A meeting is an event, which only the calendar makes: the user's commitment to attend or hold one is a task.
- `raised-by`: the people who asked for the item or brought it to the user. `people-involved`: the other people it concerns. Each holds any number of names, with commas between, and nobody needs to be in both. The user needs no mention: every item is theirs.
- `waiting-on`: the one person who owes the answer. Required while `status: waiting`, and left as it is when the status changes. `Unassigned` means nobody knows who yet.
- Every name in those three must match a name in `PEOPLE.md` exactly. If no record matches, leave the name out, or put `Unassigned` in a required `waiting-on`, and name the person in the description.
- `urgency`: today, this week, soon, later or fyi. `priority`: high, medium or low.
- `due-date`: `YYYY-MM-DD`. `due-time`: `HH:MM`, beside a `due-date`, when a time is known. Every date on an item (`due-date`, `done-date`, `received-date`, `received-datetime`) is a real day in its shape. `discern check` reports one that isn't, such as `2027-02-31` or `next week`, as an error, and the UI treats it as no date. Its Side panel, Edit details and Record pages show such a date or time as written, with a note: `not a date: 2027-02-31`, `not a time: 25:00`.
- `prep-estimate-duration` and `prep-booked-duration`: ISO 8601 durations, on a **Prep task**: a task that `prepares` a Meeting and has an estimate of the time it needs (`PT30M`, `PT1H`, `PT2H`, `PT4H`, or `PT7H30M` for a day). It is booked once its booked time reaches the estimate. The estimate is the user's: they set it in the UI, and you set or change it only when they ask you to. The booked time is the calendar run's: the length of the Focus blocks titled `PREP` then the task's ID (`PREP T-0032 slides`), from its `received-datetime` on, each joined to it by `books` (see "Relationships"). Never write the booked time yourself.
- `status`: optional. `waiting` means the user is waiting on someone else, named in `waiting-on`; `in progress` means started. No status means to do.
- `dependencies`: optional, comma-separated IDs of this item's **dependencies**: the items that must be done before this one can start. The reverse, the items that depend on this one, is worked out by the UI and never stored. A dependency that is done or gone counts as resolved; leave the field in place unless asked.
- `projects`: optional, comma-separated `PRJ-####` IDs. `tags`: optional, comma-separated free-text tags; the tag list is whatever the data uses.
- `received-datetime`: when the item reached the user (message timestamp; `received-date: YYYY-MM-DD` in its place if only the date is known). For an item a skill derives rather than receives, such as a reply owed to an invite, the time it was derived. Set it on every item a feed skill creates.
- `interaction`: on an item a feed skill proposes, what it counts as in the Interaction log when the user accepts it: `message`, `reply`, `linked` or `none`. `discern add` requires it, and it stays on the item. An item without it counts for nothing when accepted. See "Interactions".
- `raised-by-proposed`: on a proposal with `interaction: none`, the `raised-by` the skill wrote (`-` if it wrote none), from when the user changes `raised-by` in the inbox until they change it back. It stays on the item. The UI writes it: never write it yourself.
- `feed-key`: the item's **feed key**, a hidden key that ties it to the feed thread, message or event it came from, so the same thing is never proposed twice: a scheme, then keys joined by `|`. The UI never shows or edits it, and renaming the item does not affect it. An item may carry several. A feed key ending in `|*` stands for a whole chat or thread: on an item it means "related", never "already seen" (the older bare form `teams|chat-prefix` means the same). `FEED-SKILLS.md` lists the schemes and how they match.
- `note:` and `my:` lines are retired: the Description and Comments replaced them. Never write one; `discern check` warns about any left.
- Field names are whole words. The short codes of older Formats (`ty`, `urg`, `st` and the rest) are not read: `discern check` reports any as an error, saying to write the new name. Never write one.
- The user can merge a duplicate item into the item it duplicates, in the UI. The survivor keeps its ID and gains the duplicate's fields, Description, Comments, feed keys and the rest; every reference to the duplicate (`RELATIONSHIPS.md`, `dependencies`, the agent queue and its log, `rel|` lines in `IGNORED.md`, `INTERACTIONS.md`) is made to the survivor, and the duplicate's ID is never used again. The survivor gets a Comment from `user`, "Merged T-#### into this.", so an ID you can't find may turn up by searching for it.
- Completing an item means moving it to `DONE.md` as `[x]` with `done-date: YYYY-MM-DD`. The UI does this itself; do it only when asked, and then record it: see "Interactions".

## Event format (CALENDAR.md, CALENDAR-ARCHIVE.md)

```
- EV-0001 Title text {kind: meeting|focus|personal; start-datetime: YYYY-MM-DD HH:MM; end-datetime: YYYY-MM-DD HH:MM; status: scheduled|cancelled; response: accepted|tentative|not responded|declined; show-as: free; people-involved: Person Name, Other Name; organiser-email: name@example.com; projects: PRJ-0001; acknowledged: no; prep: no; feed: outlook-calendar}
  - origin: Calendar "Subject" organised by Person Name
  - description: what the event is
  - link: [Outlook event](https://…)
  - feed-key: cal|YYYY-MM-DD|subject
  - feed-key: calid|the calendar's own ID
  - comment: {added-datetime: YYYY-MM-DD HH:MM; author: email; acknowledged: no}
    the Comment's text
```

Events mirror the user's calendar. `discern events`, which a calendar's feed skill runs, adds each one and keeps it in step. Nothing else makes one, so when the user asks you for a meeting, they need to make it in their calendar.

- **The calendar's:** the title, `kind`, the times, `status`, `response`, `show-as`, `organiser-email` and `feed`. Never change them.
- **The user's:** the Description, Comments, `link:` lines, `people-involved`, `projects`, relationships and agent requests. Change these as you would on an item. An event has no sub-tasks, `tags`, `urgency`, `priority` or `dependencies`: what a Meeting needs done is a task that `prepares` it or is `related` to it (see "Relationships").
- `kind`: `meeting` when anyone else is in it, whatever it is about; else `focus` when its title starts with FOCUS, FOCUS TIME or PREP; else `personal`. **A Personal Event is private**: don't name it in a report, a log, a draft or an item. In the conversation, name one only when the user asks about it.
- An all-day event has `start-date` and, when it lasts longer than a day, `end-date`, its last day, in place of the two `-datetime` fields.
- `organiser-email`: the organiser's address, lower case, which each run writes. A Meeting repeats when another Event has the same title and organiser, and none of their titles starts FOCUS, FOCUS TIME or PREP: daily if one falls a working day (see `[working-hours]` in "Settings") before or after it, and fewer than 7 days from it, else weekly if one falls 7 days before or after it. Without an `organiser-email` it counts as a one-off.
- `prep: no`, on a Meeting, is the user's answer that it needs no prep. The UI asks in its Inbox, under "Prepare for these meetings?", whether a Meeting needs prep: two weeks before it, a weekly repeat only from 3 working days before it, a daily repeat never. It never asks about a Meeting that is free, cancelled, declined, started, answered `prep: no` or already prepared by a task. Prep required makes the Prep task at once, with its estimate and its `prepares` Relationship; No writes `prep: no`. Nothing else asks this: never propose a task to prepare for a Meeting from the calendar alone.
- `response`, on a Meeting, is left out until a run has read it. `show-as: free` marks one that takes none of the user's time, so nothing about it waits in the Inbox.
- `acknowledged: no` marks a Meeting the user hasn't seen yet. It waits in the UI's Inbox under "New in your calendar", as does one that has moved or been cancelled, even one the user declined, until the user acknowledges it. The user decides nothing there, and acknowledging isn't an Interaction.
- An event is never done. `discern commit` moves it to `CALENDAR-ARCHIVE.md` once it ended more than 30 days ago, where it is kept as it was: no command changes it there.
- A Comment "Was T-####." by `agent` gives the ID the Meeting had when meetings were items. That ID is never used again. Keep the Comment as it is, as old links are read from it.

## Descriptions and Comments

Every item, event and record has at most one Description and any number of Comments.

- **The Description** says what the item, event or record is. Whoever creates it writes it: you, a feed skill or the user. After that only the user changes it, or you when the user asks you to. It is one `  - description:` sub-line, its further lines indented 4 spaces; a blank line in it is a line of just those 4 spaces.
- **A Comment** is something added later: news, an answer, a decision. Its line holds only its fields, in braces, and its text follows on lines indented 4 spaces, as in the Description:
  - `added-datetime`: when it was added, local time in `timezone`. Comments an Upgrade made from old notes have none: they come first, as older than any dated one.
  - `author`: `user` for the user; the skill's word for a feed skill (`email`, `calendar`, `teams`); `agent` for you, working an agent request or something the user asked you in a conversation.
  - `acknowledged: no`, only on a **Comment to acknowledge** (below).
  - `changed`, `from` and `to`, only on a **field change** (below): the field as this file names it, its value before and its value after. `from` is empty when the field had no value, and `to` when it was cleared.
  - `suggests: done`, only on a Comment to acknowledge saying an item is finished.
  - `sender`, a `P-####`, only on a Comment to acknowledge from a feed skill: who the news is from, when that's known. See "Interactions".

  New Comments go after the others, so they stay oldest first. Add one without asking whenever new information turns up, with `discern comment <id> --author <word> '<text>'` (`node tools/discern.mjs` from the app folder), which stamps the time and puts it in place. `--sender <person>` says who news is from, and `--reply-to <person>` who the user replied to; each takes a name, address, handle or P-ID, and someone not in `PEOPLE.md` is left off rather than refused. Never change or delete a Comment, the user's or anyone else's: the user can edit their own and delete any, in the UI.
- **A Comment to acknowledge** brings news from someone else that the user should see: a reply received, a Meeting moved or cancelled, new information about an item or Meeting. `discern comment` with `--to-acknowledge` writes `acknowledged: no`, and the UI's Inbox shows the Comment until the user acknowledges it, which deletes the field. On a Meeting that is `show-as: free` it leaves the field out. A Comment recording something the user did, such as a reply they sent, needs no acknowledging.
- **A field change** is news that changes a field: a new Due date or status, an answer now owed by someone else, a person who has joined in, a new job title. A feed skill makes the change itself and tells the user with a Comment to acknowledge, through `discern change <id> --author <word> --field <field> --to '<value>' '<why>'`, which also adds a person's `history` line. It takes `--sender <person>` too, for a change to any field but `waiting-on` and `people-involved`. It changes only an item's `due-date`, `due-time`, `status` (`waiting`, `in progress`, or cleared), `waiting-on` and `people-involved`, which it only adds to, a person's `title`, `company`, `department` and `manager`, and a Meeting's `people-involved`, which it only adds to. The rest (`raised-by`, `urgency`, `priority`, `projects`, `tags`, `dependencies`, `type`) are the user's own judgement, and closing an item is always the user's: news that one is finished is `discern comment <id> --to-acknowledge --suggests done '<text>'`. The newest news wins, even over a value the user set, and the same change is applied once. In the Inbox the user can Undo the latest change to a field, which puts back the value from before its first unacknowledged change (for `people-involved`, it takes off only the people those changes added), or Mark done an item that suggests it. A Meeting's move (`changed: start-datetime` or `start-date`), which `discern events` writes, has no Undo: the calendar is its record.

  ```
    - comment: {added-datetime: 2026-10-25 09:14; author: email; acknowledged: no; changed: due-date; from: 2026-10-30; to: 2026-11-06}
      Jo says the 8D report slips a week.
  ```

## Projects and systems (PROJECTS.md, SYSTEMS.md)

```
- Title {id: PRJ-0001; type: project|workstream|pod|deliverable; parent: PRJ-0000; status: active|on hold|done}
  - description: what the project is
  - link: [label](https://…)
  - comment: {added-datetime: YYYY-MM-DD HH:MM; author: agent}
    the Comment's text
- Name {id: SYS-0001; type: platform|pipeline|registry|application|instrument|other; owner: Person Name; part-of: SYS-0000; status: live|in build|delayed|retired}
  - description: what the system is
  - link: [label](https://…)
```

- Optional `## Group` headings.
- `type` may also be one of the user's own, from `[lists]` in `SETTINGS.toml` (see "Settings"). Leave a type you don't know as it is written.
- A **deliverable** is a project for one outcome that needs a series of related items. The user can convert an open item or a proposal into one in the UI, which accepts the proposal too. The deliverable is a new project with the item's title, and takes its Description, its `link:` lines and its relationships to systems, as `uses`. A project has no field for people and no relationship to them, so everyone in the item's `raised-by`, `people-involved` and `waiting-on` is copied to the end of the Description, as `People: Jo Example, Sam Example`. The item keeps its ID and everything else, and becomes the deliverable's first task, "Define the scope of PRJ-#### <its title>", with the deliverable in its `projects` and a Comment from `user`, "Converted into PRJ-####."
- News about a system goes on the system in `SYSTEMS.md`, as a Comment, not on an item.
- When a project's Description passes about ten lines, move it to `projects/<name>.md` and leave a `link:` to it on the project.

## People (PEOPLE.md)

```
## Group heading
- Full Name {id: P-0001; company: Company or business unit; department: Department; title: Job title; manager: Manager Name; external: yes; status: left; checked-date: YYYY-MM-DD; emails: name@example.com; handles: staff-id}
  - description: who they are
  - history: {changed-date: 2026-10-06; changed: title}
    old → new
  - comment: {added-datetime: YYYY-MM-DD HH:MM; author: agent}
    the Comment's text
```

- `P-0001` is the user. Never give it to anyone else, and never add a record for the user under another ID.
- The name must match `raised-by`, `people-involved` and `waiting-on` on items, `owner` on systems and `manager` on people. The UI never renames people; if you rename someone, update every one of those references in the same piece of work.
- `id` (`P-####`) never changes, even when the name is corrected. Use it when referring to a person in chat.
- Blank `company`, `department`, `title` or `manager` counts as missing and shows on the UI's People page. `checked-date` is the date the record was last checked; set it when you change a field.
- `external: yes` marks a person outside the user's organisation. `status: left` hides someone who has left.
- `emails` lists the person's email addresses, comma-separated; `handles` lists other names or IDs they are addressed or mentioned by. Feed skills use them to recognise senders, and the user's own record to recognise the user.
- When a field changes, add a `history` line, laid out like a Comment: `changed-date` and `changed` (the field as this file names it, or `group` for a move to another `## Group` heading) in braces, then `old → new` on the line below, indented 4 spaces. `history` lines are the record's change history, kept apart from its Comments.

## Relationships (RELATIONSHIPS.md)

A relationship is a stored connection between two items, events or records, of one kind: related, prepares, books, concerns, owns or uses. One line per relationship, stored once and shown on both:

```
- T-0007 ~ T-0032 {kind: related}
- EV-#### ~ T-#### {kind: related}
- EV-#### ~ EV-#### {kind: related}
- T-#### -> EV-#### {kind: prepares}
- EV-#### -> T-#### {kind: books}
- T-#### -> SYS-#### {kind: concerns}
- EV-#### -> SYS-#### {kind: concerns}
- P-#### -> SYS-#### {kind: owns}
- PRJ-#### -> SYS-#### {kind: uses}
```

Both IDs must exist; one line for each pair, whatever its kind; nothing related to itself. `prepares` joins a task to the Meeting it gets the user ready for. `books` joins a Focus block titled `PREP T-####` to the Prep task whose time it books: the calendar run writes these lines, and writes them again if they are removed, so never write, propose or remove one. Any other tie between an item and an event is `related`. `dependencies` stays on the item and is not a relationship. Neither are the people on an item or event, who go in its `raised-by`, `people-involved` and `waiting-on`, nor its `projects`. A `link:` line holds a URL, not a relationship.

## Changes in the inbox (INBOX.md)

Below the new items, `INBOX.md` may hold a `## Changes` heading: proposed changes to records, one line each, with the feed skill's reason on a `- why:` sub-line. Field names follow `FEED-SKILLS.md`; `feed` is the feed's block in `FEEDS.md` and `received-datetime` is when the message reached it, in local time (`event-date: YYYY-MM-DD` for a horizon feed). Nothing below the heading is an item.

```
## Changes
- Relate T-0007 and T-0032 {kind: related; feed: outlook-mail; received-datetime: 2026-10-22 09:14}
  - why: Both chase the SCAR-031 8D report.
- Relate T-0050 and EV-0004 {kind: prepares; feed: outlook-calendar; event-date: 2026-10-30}
  - why: Prepares for the supplier review.
- New person Jo Bloggs {email: jo@acme.com; company: Acme; title: Buyer; items: T-0050, T-0051; feed: outlook-mail; received-datetime: 2026-10-22 09:14}
  - why: Signs the mail as buyer at Acme.
- Add email jo.b@acme.com to Jo Bloggs (P-0012) {feed: outlook-mail; received-datetime: 2026-10-22 09:14}
  - why: Writes from a second address.
- Add Jo Bloggs (P-0012) to the people involved in T-0007 {feed: outlook-mail; received-datetime: 2026-10-22 09:14}
  - why: Offers to run the second trial.
- Make Jo Bloggs (P-0012) a Priority person {feed: teams; received-datetime: 2026-10-22 09:14}
  - why: Sent four actionable messages this week.
```

The user answers each in the UI, Yes or No, and the UI removes the line:

- **Relationship**: Yes writes the line to `RELATIONSHIPS.md`, with the kind on the line. While either end is a new item still in the inbox, the question is asked on that item, and dismissing the item drops it.
- **Person involved**: Yes adds the person to the `people-involved` of the item or Meeting. While the item is still in the inbox, the question is asked on it, and dismissing the item drops it.
- **New person**: Add makes the record (a new `P-####`, `emails`, `company` and `title` as proposed) and sets `raised-by` on the listed items that have none and don't name the person already; Add as Priority person also adds the ID to `priority-people`. Either can also add an open Task to set up an introduction meeting, related to those items and Meetings.
- **New email**: Yes adds the address to the person's `emails`, with a `history` line.
- **Priority person**: Yes adds the ID to `priority-people` in `FEEDS.md`. Each answer, and a Promote or Demote, logs a decision in `INTERACTIONS.md`. Only additions are proposed, never removals, and never someone who is one already. The user can also promote and demote someone by hand, on the UI's People page or the person's record: a Promote answers any Proposal waiting for that person, and a Demote logs the same line as a No, so it pauses them too. The user's manager always counts, so the UI doesn't let them be demoted. Removing someone is only ever the user's choice: skills still never propose it.
- **No** logs the change in `IGNORED.md` (see below), and the helper never proposes it again; a No to a Priority person only pauses them, for the Priority pause (see "Settings") from the date it logs.

Feed skills write these lines only through `discern propose`; never edit them by hand.

## Agent queue (ASK-AGENT.md)

The user leaves agent requests for you from the UI ("Ask agent"). They wait in the agent queue, each a line with its ID and when it was requested, then the request on lines indented 4 spaces, as in a Description:

```
- T-0025 {requested-datetime: 2026-10-08 18:02}
    the request
    further lines of it
```

The ID is the item, event or record the request is about. A request with only a date has `requested-date: YYYY-MM-DD` in place of `requested-datetime`. To work through the queue (this is what `discern-ask-agent` does):

1. Read `ASK-AGENT.md`. Take the requests oldest first.
2. For each request, find the item, event or record by its ID and do what it asks, within the data folder: update a record, add sub-tasks, add a URL or a relationship, answer a question as a Comment (`discern comment <id> --author agent '<answer>'`), or write a draft. Change a Description only when the request asks for that.
3. If the request needs something only the user can give (their name, a decision), ask them in the conversation. If they are not there, leave the request in the queue and say so.
4. Drafts go in `drafts/<ID>-<slug>.md`, in this form, and are never sent:

   ```
   # Draft – not sent

   - For: T-0007 (short label)
   - Requested: YYYY-MM-DD HH:MM via Ask agent
   - Channel: email | chat
   - To: Name <address>
   - Subject: …

   ---

   body
   ```

5. When a request is done, remove its lines from `ASK-AGENT.md` and append an entry to `ASK-AGENT-LOG.md`, the request and what you did each continuing on lines indented 4 spaces:

   ```
   - T-0025 {requested-datetime: 2026-10-08 18:02; actioned-datetime: 2026-10-09 09:30}
     - request: the request
       further lines of it
     - result: what you did
   ```
6. Finish with a short summary: what you did for each request, and which requests are still waiting and why.

## Interactions (INTERACTIONS.md)

`INTERACTIONS.md` is a log of the user's dealings with people, one line per event, keyed by P-ID so that a rename doesn't matter. An **Interaction score** is worked out from it whenever it's read, with older events counting for less, and is never stored. Keep the file's header: it is never empty.

```
- 2026-10-22 P-0012 message T-0041
- 2026-10-22 P-0012 comment T-0041
- 2026-08-03 P-0012 linked T-0017 {inferred: yes}
- 2026-10-22 P-0012 decision promote {score: 14.2; message: 8.1; comment: 3.6; linked: 2.5; reply: 0; done: 0; half-life-days: 30}
```

| Kind | What it is | When it's written | Date | Credited to |
|---|---|---|---|---|
| `message` | An item from a message someone sent the user | On Accept or Already handled | `received-datetime` | The item's contacts then (see below) |
| `reply` | An item from the user's sent mail, ask or commitment | On Accept or Already handled | `received-datetime` | The item's contacts then |
| `reply` | A "You replied" or "Chased" Comment | When `discern comment` writes it | Today | `--reply-to`, else the item's contacts |
| `comment` | News in a Comment to acknowledge on an item or Meeting | When acknowledged | `added-datetime` | Its `sender`, else the item's contacts |
| `linked` | A transcript's action item | On Accept or Already handled | `received-datetime` | The item's contacts then |
| `linked` | Anyone else in the `people-involved` or `waiting-on` of a proposal | On Accept or Already handled | Today | Each of them |
| `linked` | A skill's change to `waiting-on` or `people-involved` | When acknowledged | `added-datetime` | The new `waiting-on`, or each person it added who is still there |
| `linked` | An `interaction: none` item whose `raised-by` the user changed while it waited in the inbox, shown by `raised-by-proposed` | On Accept or Already handled | Today | Each person the user added |
| `linked` | The user tying a person to an item or event by hand: adding an item that names them, adding them to its `raised-by`, `people-involved` or `waiting-on`, saying Yes to a person involved, adding a proposed new person who is on an item, or adding someone to People from the item that names them | When it happens | Today | That person |
| `done` | An item with people on it completed | When completed | Today | Everyone in its `raised-by`, `people-involved` and `waiting-on` |

An event's ID takes the item's place on a line about one. An item's **contacts** are everyone in its `raised-by`. If that's empty it's the person in `waiting-on`, and if that's empty too, everyone in `people-involved`, as for an event. Each of them gets the event.

- There's at most one `message`, one `linked` and one `done` for each person on each item or event. `comment` and `reply` can repeat.
- Nothing counts while it waits in the inbox, or once dismissed. An event the calendar brings counts for nothing, as does acknowledging it, and so does a Comment from `calendar`, `user` or `agent`, a Comment on a record, or a field change the user takes back with Undo. The user, `Unassigned` and a name not in `PEOPLE.md` never get an event.
- `{inferred: yes}` marks a line an Upgrade inferred from older data. It weighs the same.
- An event stays when its item or Comment is deleted, when someone is taken off the item, and when someone is marked as left. Reopening an item removes its `done`, a merge moves events to the survivor, and deleting a person removes theirs.
- A `decision` line records the user's answer about a Priority person, with the score and breakdown at that moment: `yes`, `no`, `promote` or `demote`, or `start` for someone already one when the log began. Decisions don't affect a score.

**Agents:** the UI and the helper write this file; never edit it by hand. When the user asks you to name someone on an item or event, or to complete an item, record it as the UI would:

```
discern interaction <T-id or EV-id> --kind linked --person <person>    when you add someone to raised-by, people-involved or waiting-on, for each
discern interaction <T-id> --kind done --person <person>               when you complete an item, for each person in those three
```

It takes a name, address, handle or P-ID, writes today's date, and refuses someone not in `PEOPLE.md` and an item still in the inbox. A second `linked` or `done` for the same person and item or event, and any for the user, records nothing and says why. A feed skill's writes don't need it: `discern add`, `comment` and `change` take care of those.

## Settings (SETTINGS.toml)

`SETTINGS.toml` holds the settings for how this data folder is read, in the same subset of TOML as `config.toml`: comments, `[table]` headings and `key = value`. It has no decimals, so every value is a whole number, except in `[lists]` and `[working-hours]`, where each is a string in quotes. It belongs to the data folder, so every computer that opens the folder uses the same settings. `config.toml` says which folder this app is connected to, and belongs to the app folder.

```toml
[priority]
pause-days = 28       # the Priority pause: restarts on each No or Demote

[score]
half-life-days = 30   # at least 1
high-percent = 20     # 1 to 99
min-people = 10       # at least 1

[weights]             # each at least 0
message = 2
comment = 2
linked = 2
reply = 1
done = 1

[lists]               # the user's own types, such as "programme, study"
project-types = ""
system-types = ""

[working-hours]       # one range a day; a day left out is not a working day
monday = "09:00-17:30"
tuesday = "09:00-17:30"
wednesday = "09:00-17:30"
thursday = "09:00-17:30"
friday = "09:00-17:30"
```

- The values above are the built-in defaults. A missing file or key uses the default, with no notice and no `discern check` error.
- An invalid value uses the default too. `discern check` reports its line as an error, and the UI shows a notice saying which setting it ignored. Only that line is ignored: the rest still count.
- `discern check` warns about a key it doesn't know.
- `pause-days` sets the Priority pause. `half-life-days` and `[weights]` set how the Interaction score counts (see "Interactions"). `high-percent` and `min-people` set the two review filters on the UI's People page. Scored people are those with at least one Interaction, leaving out the user and anyone marked as left. "High score, not Priority" is the top `high-percent` of them who aren't Priority people. "Priority, low score" is the Priority people below their median, including anyone with no Interactions and never the user's manager. With fewer than `min-people` scored people, both say there isn't enough history yet.
- `[lists]` adds the user's own types to the built-in ones for projects and systems, and never replaces them. Each is one string of names with commas between, and a name can't contain `;`, `{` or `}`. The UI offers them wherever it offers a type. Item types and every status are fixed, because the UI depends on them. Taking a name out leaves the records that use it as they are.
- `[working-hours]` says which days are the user's working days, and the hours of each: one range a day, `"HH:MM-HH:MM"`, ending after it starts and by `24:00`, keyed `monday` to `sunday`. With no table, the working days are Monday to Friday, 09:00-17:30; with the table, only the days it names are. A working day means one of these days wherever this file says so: when a Meeting repeats, when the UI asks about prep, what an all-day `PREP` block books (`PT7H30M` a working day), Today's "Coming up", where a Snooze lands (its days counted, then on to the next working day), and when a reply to an invitation is due (the next working day). `discern preptime` suggests sessions only within these hours. Lunch is a calendar block, not a setting. An invalid range uses that day's default (Monday to Friday 09:00-17:30, the weekend off), and a table left with no working day uses the whole default; `discern check` reports either.
- The UI never writes this file, and reads it when it opens the folder, so a change applies on the next reload. The helper reads it on every command.
- It's the user's to edit. Change it only when they ask you to, and never to get past a `discern check` error they haven't seen.

**Agents:** when the user asks when they can prepare for their coming Meetings, run the `discern-preptime` skill. It reads only the files, `discern preptime` finds the sessions, and it adds them as a Comment on each Prep task; it never books them or writes to the calendar.

**Agents:** when the user asks about scoring, such as why someone scores as they do or whether the weights suit them, run `discern score --report`, and with `--exclude-inferred` to work the scores out without the events an Upgrade inferred. It prints JSON and changes no file: each kind's share of all scores, the highest-scoring people with their breakdowns, the breakdowns logged with `yes` and `promote` decisions against those logged with `no` and `demote`, and the settings it used, with any invalid one as `discern check` would report it. `start` decisions and those with no breakdown are left out of the comparison, and it says how many. Use it to suggest changes to `SETTINGS.toml`, and change that file only when the user asks. When the report says there are too few decisions to compare, tell them that rather than drawing a conclusion. The report stays on the user's machine, so never send it anywhere or copy it into a draft.

## Feeds, runs and refresh

A feed is anything outside Discerny that a feed skill reads: a mailbox, Teams chat, a calendar, an export. A run is one feed skill reading its feed once; a refresh is running every feed skill in turn (`discern-refresh`). Discerny itself never talks to an outside system, so any connector the agent has can be used. Before running or writing a feed skill, read `FEED-SKILLS.md`: it holds the loop every feed skill follows, and how to use the helper, `tools/discern.mjs`, which does the deterministic parts. In short:

1. A `discern-<feed>` skill reads the shared `## defaults` block and its own `## <feed-name>` block in `FEEDS.md`. For a stream feed, such as a mailbox or Teams chat, it asks its connector only for messages after its Read-till less its overlap (`read-till-utc` less `overlap-duration`), in day-long windows. A horizon feed, such as a calendar, reads a window from its last run to some days ahead of now on every run instead.
2. Each thing it finds is a candidate, which the skill assesses. A candidate whose feed key already appears in `TASKS.md`, `INBOX.md`, `CALENDAR.md`, `CALENDAR-ARCHIVE.md`, `DONE.md`, `IGNORED.md` or `DISMISSED.md` is already tracked: it is skipped, becomes a Comment on the existing item or Meeting when it brings news that changes no field, or becomes a field change the skill makes itself, with a Comment for the user to acknowledge (see "Descriptions and Comments").
3. The rest are ignored as noise, or written to `INBOX.md` as proposals for new items, with new IDs (shared counter), `origin`, `feed-key`, `received-datetime` and `feed`, the name of the feed's block in `FEEDS.md`. Relationships, people involved, new people, new email addresses and Priority people the run found go under `## Changes` in `INBOX.md` too (see "Changes in the inbox"). Then the Read-till moves past the last window fully processed. A run reads at most `page-cap` pages a pass, so after a gap a stream feed takes several runs to catch up: its report ends by saying whether it is caught up, and a refresh runs it again while it isn't. A calendar's events are not proposed: its run writes each straight into `CALENDAR.md` and keeps it in step, and the mail skill leaves invitations to it.
4. The user clarifies each proposal in the UI's inbox. Accept moves the item to `TASKS.md`. Already handled accepts it and marks it done at once, so it goes to `DONE.md`. Dismiss, as Not actionable or Not mine, remembers only that message, in `DISMISSED.md`: later messages on the same thread can be proposed again. Dismiss as Duplicate merges the proposal into the item it duplicates (see "Item format"), which takes its feed keys. `discern commit` removes the line once the feed can no longer read the message again. A change is answered Yes, which makes it, or No, which is for good, except for a Priority person. A field change waits under New comments until the user acknowledges it or undoes it. A new, moved or cancelled Meeting waits under New in your calendar until it is acknowledged.

`FEEDS.md` starts with `## defaults`, then one block per feed; each skill adds keys of its own:

```
## defaults
- timezone: Europe/London
- priority-people: P-0002, P-0007
- personal-domains: gmail.com, outlook.com
- page-cap: 10
- log-runs: true

## outlook-mail
- read-till-utc: 2026-10-08T15:05:41Z
- overlap-duration: PT2H
- exclude-subject:
  - (?i)newsletter
- exclude-sender:
  - no-reply@
- last-run-utc: 2026-10-08T21:14:03Z
- last-result: fetched 11 · filtered 7 · duplicates 1 · inbox +3
```

Keys are written with hyphens. A key that holds a time ends in `-utc`, its value UTC ISO 8601 (`read-till-utc`, `last-run-utc`, `gap-utc`, `split-utc`), and one that holds an ISO 8601 duration ends in `-duration` (`overlap-duration`, `lookahead-duration`). `-datetime` always means local time, in the other files.

`IGNORED.md` lines, like `DISMISSED.md`'s, have the feed key as the line's text and the braces parsed from the final ` {`:

```
- mail|Toy fair preview {ignored-date: 2026-10-25; reason: not actionable}
```

A No to a proposed change is kept as `rel|<id>|<id>` for a Relationship or a person involved, matching the pair in either order and whatever its kind, `person|<address>` for a new person or email address, or `priority|<P-id>` for a Priority person, which pauses that person for the Priority pause from its `ignored-date`. A Demote writes that same line. A person can have several, and the pause runs from the newest.

`DISMISSED.md` lines follow the field names in `FEED-SKILLS.md`, with the feed key as the line's text and the braces parsed from the final ` {`:

```
- mail|Toy fair preview {feed: outlook-mail; received-datetime: 2026-10-22 09:14; dismissed-date: 2026-10-23; reason: not actionable}
```

`feed` is the name of the feed's block in `FEEDS.md`, and times are local, in `timezone`. A dated `cal` feed key has `event-date: YYYY-MM-DD` in place of `received-datetime`. The UI writes these lines and the helper removes them: a stream feed's once its `read-till-utc` less `overlap-duration` is past the message, a horizon feed's once the event's date is before the day its window starts. A line with no `feed` waits for every stream feed. Never edit them by hand.

## Changing the Format

The Format is the way a data folder is written. Each folder records its Format version in `DISCERNY.md`, and the app refuses a folder in any other Format. So a change to the Format may need a Migration, which `discern upgrade` runs to bring older folders up to date.

- **A change needs a Migration** if it rewrites data already in folders, if an older app would misread what it writes, or if it adds a file or setting that must be there.
- **A change needs none** if it adds an optional field or file that the app treats as absent when it's missing, and that an older app keeps intact. The parser keeps meta keys and sub-lines it doesn't know when it writes an Item back. New `FEEDS.md` keys that a skill adds follow the same rule.

The Format is defined in these places, and a change to any of them is a change to the Format:

- the format sections of this file, from "Item format" to "Feeds, runs and refresh";
- `ui/core.js`, which holds the parser;
- the starter folder, `new_discerny_repo/`;
- `FEED-SKILLS.md`, and the `FEEDS.md` keys a skill adds;
- the helper's writers in `tools/discern.mjs`.

`migrations/README.md` says how to write a Migration.

## Testing a change to the UI

When you change `discerny.html` or anything in `ui/`, open the page in a browser on a throwaway copy of a data folder and check the change there. A served page writes real files, so the copy is what keeps the user's own data out of the test.

1. Make the copy in a temporary folder. If `discerny-example` sits beside the app folder, copy it (it is the Example, the data folder of a made-up company). Otherwise run `node tools/discern.mjs connect` and note the `folder` it prints, then `node tools/discern.mjs new <tmp>`, which makes a blank folder and connects the app to it.
2. Start `node tools/discern.mjs serve --dir <tmp> --port 0` in the background. Once listening it prints one line of JSON, `{"url", "folder"}`; check that `folder` is the copy.
3. Open `url` in a browser (a headless one works) and try the change. The files in `<tmp>` show what the page saved, and an edit you make there shows up on the page within a few seconds.
4. Stop the server and delete `<tmp>`. If you used `new`, run `node tools/discern.mjs connect <folder>` with the folder you noted, so the user's own folder is connected again.

## Writing a skill for Discerny

Every `discern-*` skill, whoever writes it, must:

- Live in the app folder, beside the others: for Claude, `.claude/skills/discern-<name>/SKILL.md`; another agent uses its own skills folder there.
- Read this file when it runs (and `FEED-SKILLS.md`, for a feed skill), rather than copying the formats into the skill, so the skill keeps working when the formats change. Find the data folder as "Start here" says; never hard-code its path.
- Follow "Rules for every edit" above.
- Be read-only towards outside systems. Anything that would act outside the data folder becomes a draft in `drafts/`.
- If it names someone on an item or event, or completes an item, at the user's request: record it (see "Interactions").
- If it is a feed skill: follow `FEED-SKILLS.md`. New items go only to `INBOX.md`, never straight to `TASKS.md`. A calendar's events go to `CALENDAR.md`, through `discern events`. Its other writes are the bookkeeping that file lists, made through `tools/discern.mjs`.
- End with a one-line result in the style of `last-result` (what was read, skipped and proposed), and record it in `FEEDS.md` if it is a feed skill.
