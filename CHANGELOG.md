# Changelog

What's changed in Discerny, newest first. Each line is one build. A dated section is a release, which you get by pulling `main`. The Unreleased section holds builds on `dev` that haven't been released yet. See the Version section of the README for what the numbers mean.

## Unreleased

- Nothing to notice: the UI's parser and styles now sit in their own files in `ui/`, and the page still opens as a file with nothing to install or build.
- Nothing to notice: the UI's folder access and save queue now sit in their own file in `ui/`, and saving works as before, served or opened as a file.
- Nothing to notice: the UI's state, lookups and search now sit in their own file in `ui/`, and the page looks and behaves as before.
- Nothing to notice: the UI's changes to items and records, saving and undo now sit in their own file in `ui/`, and the page looks and behaves as before.
- Nothing to notice: the UI's link handling now sits in its own file in `ui/`, and every link and bookmark works as before.
- Nothing to notice: the UI's views and drawing now sit in their own files in `ui/`, and the page looks and behaves as before.
- Nothing to notice: the UI's clicks, keys and typing now sit in their own file in `ui/`, and every shortcut and field works as before.
- Nothing to notice: the UI's start-up now sits in its own file in `ui/`, which finishes the split, and the page opens as before, served or as a file.
- Source skills now run each helper command on its own, with no temporary files or scripts of their own, so a Run sets off fewer permission prompts.
- Once you've allowed the Discerny helper, a source skill no longer stops to ask your approval each time it hands the helper data, except in Windows PowerShell 5.1.
- Sources are now called feeds: SOURCES.md becomes FEEDS.md, and each time or duration in it says which it is (read-till-utc in place of watermark, overlap-duration in place of overlap). The Upgrade renames everything in your data folder, including what's waiting in your Inbox.
- Every item in a list now shows an icon for its type. Next actions can be filtered by project and tag, and All items by project too. All items now opens as one list in ID order, and you can still group and sort it as before.
- Convert to Deliverable turns an open item or a proposal into a project with that item as its first task, and you can add your own project and system types under `[lists]` in `SETTINGS.toml`.
- Adding a project or system now tells you its ID, as does creating a project from an item's Projects field.
- An item's one person is now Raised by and People involved, which take as many people as you like, and Waiting on, which a waiting item must have. The Upgrade moves the people on your items across, including what's waiting in your Inbox.
- Meetings are no longer items to tick off: your calendar now has its own file, `CALENDAR.md`, with meetings, focus blocks and personal events kept in step with Outlook for the next two weeks. New, moved and cancelled meetings wait in your Inbox to be acknowledged, and a task can be marked as preparing for a meeting. The Upgrade moves your meetings across, and turns their sub-tasks into a task to prepare for each.
- A new Calendar page lists your meetings, focus blocks and personal events by day, opening at today, with filters by kind and project and an archive of older ones. Today and Upcoming now show only meetings.
- Discerny now asks you on the page whether each upcoming meeting needs prep. Prep required makes a Prep task with a time estimate, and PREP blocks in your calendar count towards it. The Upgrade records each event's organiser and turns any prep proposals waiting in your Inbox into the new question.
- The app's tests now run in under a minute: run them with `node --test tools/test/*.test.mjs`.
- Data folders older than Release v0.4.0.11 must now be upgraded with that Release first, then with this one; a folder whose format line in DISCERNY.md can't be read is refused until the line is fixed.
- Ask the agent to run discern-preptime and it suggests when to prepare for your coming meetings, as a Comment on each Prep task. Set your working hours per day in SETTINGS.toml, and the Inbox and Today count working days by them.
- Deleting a Task now also takes out its Relationships, its waiting Agent requests and any waiting change that names it, so the data folder still passes its check, and Undo puts them all back where they were.
- On the Relationships tab, the search now offers only the kinds it can find, in its filters and its placeholder, and the box to include done or archived ones shows only where it would add something.
- The Weekly review's first step now counts everything waiting in the Inbox, as the sidebar does, so it no longer says Clear while new comments, Meetings or proposed changes still wait.
- In the Inbox, J and K now step through every row, New comments and Changes cards included: Enter opens the row under the cursor, or on a Changes card presses its first answer.
- After you acknowledge a comment or a Meeting, delete a task or a Meeting, or remove a relationship or a system, the keyboard focus goes on to the next one instead of back to the top of the page.
- A very long word, such as a file name in a Meeting's title, now breaks inside its own fact on a Project's, System's or Person's page instead of spilling over the facts beside it.
- A task opened on its own view, from a link, the search or a "Go to" button, now shows its row there: a project or tag filter that hides it is cleared and saved, and Done loads as far as an older task; if it still has no row, a notice says so.
- When your files change while a list is scrolled down, the rows you were reading stay where they are instead of sliding out of sight as days or rows above them go, on the Calendar and Upcoming as on every list.
- A date that isn't a day in the calendar, such as 31 February, is no longer read as some other day: the page treats it as no date, so it is never overdue and sorts with the undated, quick add leaves it in the title, and the helper's check reports it.
- Snooze and the due date of a reply to a meeting invitation now follow your working days in SETTINGS.toml, so a Snooze that lands on a day off moves on to your next working day, and a reply is due on your next working day, rather than always skipping just Saturday and Sunday.
- The Comment and field-change commands that `discern match` suggests now quote names and text so that a shell runs them as written, even when the text holds `$(...)`, a backtick, a quote or a trailing backslash, in bash and PowerShell alike.
- Undo puts a deleted or answered Task, Event, Proposal or Changes line back exactly where it was in its file, instead of in ID order or at the end.
- Opening another record starts its Relationship search afresh, on All with Include done and archived cleared, instead of keeping the filter you set on the last record.
- After an act or its Undo, the keyboard focus now stays where you can see it and use it: a toast no longer hides it in a narrow window, the toast's Undo button puts it back as Ctrl Z does, Acknowledge all leaves J and K on the row before the Meeting cards, and a Snooze by keyboard keeps it on a row, with Escape closing the Snooze choices and the choices wrapping in a narrow window.
- Opening a Task or Meeting that isn't on the View, by a link or otherwise, leaves the keyboard cursor on your row, so closing the panel or deleting the item brings you back to where you were.
- A very long word or web address in a page's title, or in the line under it, now wraps instead of running past the edge of a narrow window.
- Every change made in a page's Edit details or in the Side panel's fields now shows a toast with Undo, and Ctrl Z puts it back, unless you're typing in a field, where Ctrl Z undoes your typing first.
- A link to an item on a list now scrolls to its row and puts the cursor on it, on every view, not just the Calendar and Done.
- A meeting or other event whose start or end in the files is a date or time that can't exist, such as 31 February or 25:00, now counts as having no date or no end, shows its time as written, and no longer stops the helper's commands, and a message time that can't exist is refused with the part that's wrong.
- A date or time in a file that can't exist, such as 2026-02-30 or 25:00, now shows as written with a note, "not a date: 2026-02-30", wherever the Side panel, Edit details and Record pages show it, and changing only a Task's time no longer replaces its date with today.
- Ctrl Z now undoes your last 20 actions, even after their toasts have gone, and a date or time you type is saved once, when you press Enter or leave the field, so one Ctrl Z puts back what it was.
- Long names, titles and web addresses now wrap inside their boxes everywhere, so headings, cards and tables no longer run off the page, and the Side panel's title box grows to show the whole title.
- The line under each View's title now counts every section the View shows, Overdue included, leaves out counts of 0, and reads well when the View is empty.
- After an Undo the focus and the cursor go back to what came back, with its panel open again if it was, so Enter can't act on the next card by mistake. The Undone message says what was undone, Ctrl Z works from any dropdown or date field, the button reads Undo (Ctrl Z), and moving down the list keeps the row clear of messages.
- Feed skills no longer double an apostrophe in what they write from PowerShell, and a promise you've made that an open item or sub-task already covers now becomes a Comment on it, not a second item.

## 0.4.0.11 (2026-11-04)

### Interaction score and Priority people

- Discerny now keeps a log of your dealings with people in a new file in your Data folder, `INTERACTIONS.md`, and works out an Interaction score from it.
- Sort the People page by Interaction score, and see each person's score and what makes it up on their record.
- Review your Priority people with two new filters: "High score, not Priority" and "Priority, low score".
- Promote or Demote anyone as a Priority person from the People page or their record, and filter People to see who's on the list.
- A new file, `SETTINGS.toml`, sets how long someone isn't proposed as a Priority person after a No or a Demote, and how the score counts. A mistake in it is reported, and only that setting falls back to its default.
- `discern score --report` shows what is driving the scores and how they compare with your Yes, No, Promote and Demote decisions, so you can tune `SETTINGS.toml` or ask your Agent to suggest changes.

### Links

- The address now follows the View you're on and the Item open in the Side panel, so bookmarks, Back and Forward, new tabs and reload bring you back there. The browser tab names the page.
- A filtered, searched or grouped View, or an Item on its Relationships or Agent tab, keeps that in its Link.
- Copy link, in each View's header and in the Side panel, copies a short Link to where you are, even in the installed app.
- A Link to a merged Item opens the Item it was merged into. A Link to an Item no longer on that View still opens there, with a notice and a button to where it belongs now.
- Paste an ID, a Link or a whole address into Ctrl K to go straight there. The README now explains Links.
- Items you find with Ctrl K open on the View they belong to, and an ID that isn't in your Data folder is named instead of showing "No matches".

### Smaller changes

- The installed app's icon now has a transparent background and shows just the binoculars, so it's larger and clearer on a dark taskbar.
- The server refuses a request to overwrite `DISCERNY.md`, so only an Upgrade can change a folder's Format.
- The helper's usage text now says where each command is described.
- Going Back or editing the address no longer sometimes does nothing when the page happens to be redrawing.
- In a narrow window, the People page's rows line up, a long Missing badge no longer squeezes the name, and names no longer run over the score.

### Upgrading

Each Data folder needs the Upgrade.

- `node tools/discern.mjs upgrade` lists what will change.
- `--write` backs the folder up first, then applies it.
- The discern-upgrade Skill runs any steps that need an Agent. This Release has none.

What each Migration changes:

- **0.4.0.1:** adds `SETTINGS.toml` with every default written out, and rewords the header of `IGNORED.md`. No data lines change.
- **0.4.0.2:** builds a first `INTERACTIONS.md` from your existing Items, Relationships and Priority people, with each line marked as inferred. It also adds `interaction` to Proposals waiting in the Inbox and `sender` to Comments still to acknowledge.

## 0.3.0.8 (2026-10-25)

### What's new

**Comments and Descriptions**
- **Each item, project, system and person now has a Description and a list of Comments**, each with its time and author. These replace notes.
- **News waits for you in the Inbox.** When your source skills find news on an item, it appears under **New comments** until you acknowledge it.
- **Changes come with an undo.** When a refresh finds a new Due date, status or job title, it makes the change and shows it under New comments, where you can undo it. News that work is finished lets you mark the item done.

**The Inbox**
- **The Inbox asks about what your source skills found:** relationships, new people, new email addresses, and whether to make someone a Priority person. Add each with one click, or say no for good.
- **Dismissing a Proposal now forgets only that message**, so a later email on the same thread that needs action is proposed again.
- **"Already handled" marks the Proposal done** instead of dismissing it.

**Duplicates**
- **You can merge a duplicate item into the item it duplicates**, from the item's page. Dismissing a Proposal as Duplicate now merges it too, so nothing it carried is lost.

**Data files and look**
- **Your data files use readable field names**, such as `status`, `urgency` and `due-date` in place of short codes.
- The Discerny logo in the sidebar and on the folder screen is larger and easier to see.
- The Example has sample Comments, field changes and Inbox questions to try straight away.

### Upgrading

This Release changes how Data folders are written, so **each Data folder needs the Upgrade** before this version will open it.

- `node tools/discern.mjs upgrade` lists what will change, without touching anything.
- `node tools/discern.mjs upgrade --write` backs the folder up first and then applies the changes.
- The **discern-upgrade** Skill runs the steps that need an Agent. Ask your agent to "upgrade my Discerny folder".

What this Upgrade changes:

- **0.3.0.1:** Dismissed Proposals are no longer kept in `IGNORED.md`. A new `DISMISSED.md` remembers each dismissed message until its source has moved past it.
- **0.3.0.2:** `INBOX.md` and `IGNORED.md` are reworded to hold proposed changes and your No to them. No data changes.
- **0.3.0.3:** Notes become Descriptions and Comments, and you become person P-0001. Your agent checks that P-0001 is really you and fixes it if not.
- **0.3.0.7:** `INBOX.md` and `IGNORED.md` are reworded for Priority person questions. No data changes.
- **0.3.0.8:** Every field gets its readable name and layout, across all data files and `SOURCES.md`. Free text stays as written.

## 0.2.0.1 (2026-10-23)

### What's new

- **Discerny has its own icon** in the browser tab and on bookmarks. The browser's bars now match the app's light or dark theme.
- **Install it as an app.** In Chrome or Edge, a page served by `discern serve` can be installed as an app with its own window. The sidebar shows the Discerny icon.

### Upgrading

This Release changes how Data folders are written, so **each Data folder needs the Upgrade** before this version will open it.

- `node tools/discern.mjs upgrade` lists what will change, without touching anything.
- `node tools/discern.mjs upgrade --write` backs the folder up first and then applies the changes.
- The **discern-upgrade** Skill runs any steps that need an Agent. Ask your agent to "upgrade my Discerny folder".
- `discern upgrade` replaces `discern migrate`, which has been removed.

What this Upgrade changes:

- **0.2.0.1:** The folder now records its Format. Older Source keys are brought up to date: a whole-chat Teams key gains `|*`, and an open Meeting with a date and an email key, but no calendar key, gains one.

## 0.1.1.19 (2026-10-21)

No Upgrade is needed: data folders from v0.1.0.0 work as they are.

### Use Discerny in any browser
- Run `node tools/discern.mjs serve` and open the address it prints to use Discerny in any browser, Firefox and Safari included. Opening `discerny.html` in Chrome or Edge works as before.
- In a served page, Change folder opens another data folder from inside the page, and `serve` starts even before a folder is connected.
- The connected data folder is now kept as `data_folder` in the app folder's `config.toml`. An existing `data-folder.txt` moves over the next time you connect.
- The earlier four-page UI, `discerny-old.html`, has been removed. `discerny.html` is now the only page.

### Working with items
- A new All items page lists everything open, grouped and sorted as you choose, with a tag filter and a search that shows every match.
- Quick add can set the Urgency and a Description.
- Mark an item done from its panel or straight from the inbox, and snooze a due date by a day, three days, a week or four weeks.
- Add systems and URLs to an item, find done items when relating, and copy a person's, project's or system's ID from its page.
- Labels match the docs: Urgency reads Today, This week, Soon, Later and FYI; an item's links are Relationships and its web addresses are URLs; dependencies show as "Depends on" and "Needed by"; and the Inbox asks you to clarify proposals.

### Mail, Teams and calendar
- Every meeting on your calendar for the coming days now goes straight into your open items, and stays up to date when it moves or is cancelled.
- A meeting you declined but kept on your calendar shows as cancelled.
- Asks and pre-reads about a meeting arrive as their own Task, due before the meeting. Calendar checks only suggest preparing for meetings they haven't seen before.
- Mail leaves invitations to the calendar and proposes only the replies you need to answer, Accepted and Tentative ones included. If your mail settings filter those replies out, the mail check offers to remove the filter.
- After time away, mail and Teams checks catch up over several runs and tell you how many days are still to read. Refresh keeps going until they're caught up.

### Versions and Formats
- The navigation panel shows which version of Discerny you're running, and `node tools/discern.mjs --version` prints it.
- New data folders get a `DISCERNY.md` that records their Format, and `discern check` says whether a folder's Format matches the app's.
- Discerny refuses to open a data folder in a different Format, and tells you how to upgrade it or which app to use instead.
- From now on, Releases that change the Format can be applied with `node tools/discern.mjs upgrade`, which backs the folder up first. You can also ask your agent to "upgrade my Discerny folder" and it takes you through each change before making it.

### Docs and the Example
- The instructions, skills, README and file headers use one name for each thing throughout.
- The Example's dates can be brought up to today with `node tools/refresh-dates.mjs` in its folder.
- The Example has the same line endings on every platform, so the helper's tests pass on Windows too.
