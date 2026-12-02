---
name: discern-refresh
description: Runs every Discerny feed skill that has a block in FEEDS.md, one after another, runs a feed again while it is behind, and combines their reports. Use when asked to refresh Discerny, run all feeds, or check everything for new items.
---

# discern-refresh

1. In the Discerny data folder's `FEEDS.md` ("Start here" in `AGENTS.md` says how to find the folder), list the `## ` block names other than `defaults`.
2. Map each block to its skill: `outlook-mail` to discern-outlook-mail, `teams-chat` to discern-teams, `outlook-calendar` to discern-outlook-calendar, and any other name to `discern-<name>` if that skill exists. A block with no skill is reported, not run.
3. Run the skills one after another, mail before Teams before the calendar, then any others, each by its own instructions. Never run two at once, not even in sub-agents: the helper's ID counter isn't safe with two writers. Track each feed as its own step in your progress list. A feed that stops, because its connector is missing or it has a question for the user, doesn't stop the others: note why and carry on.
4. A stream feed's report ends with whether it is caught up. While it ends "run again", run that skill again, up to 5 Runs of it in all, before moving on to the next feed. Where you can start sub-agents, give each Run its own fresh one, with the skill's name and the data folder, and wait for it to finish; where you can't, run each feed once and leave its "run again" in the report.
5. Report one section per feed in run order, each starting with its counts line, one per Run. Then, once at the end, everything that needs the user: their questions, the settings and people proposed, and each feed still behind, with its last "days still to read" line.
