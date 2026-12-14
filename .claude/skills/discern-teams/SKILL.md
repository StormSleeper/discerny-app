---
name: discern-teams
description: Captures Teams messages that mention or are addressed to the user, files shared with them, their own commitments and unanswered asks, and posts in watched channels into the Discerny inbox as proposals for the user to clarify. Use when asked to check or sync Teams or chats for Discerny, or as part of a Discerny refresh.
---

# discern-teams

## Start

Read `FEED-SKILLS.md` in the Discerny app folder and follow its loop; this file adds only what is specific to Teams. `AGENTS.md` is normally in context already; read it if it isn't, and find the data folder as its "Start here" says. With no data folder connected, ask the user which folder to use. If the Microsoft 365 connector's `chat_message_search` tool is missing and the block has no `fixture:`, say the connector isn't connected and stop with every file untouched.

## Tools

Microsoft 365 connector: `chat_message_search`, `teams_list_channel_messages` and `teams_list_channels`, and the host's MCP resource reader on a result's `uri` for full text.

## Connector behaviour (verified 2026-10-06)

- `chat_message_search` with `query: "*"` returns every message in every 1:1, group chat, meeting chat and channel the user is in: hundreds a week. Use the targeted passes below.
- Results come newest first, each with `id`, `chatId`, `from.displayName`, `from.email`, `summary` (about 250 characters, ending in "..." when cut), `createdDateTime`, `webUrl` and `uri`. Channel results add `channelUri` (it holds the team ID) and `subject`.
- Keep `from:`, `to:` and dates out of `query`; use the parameters for them.
- `teams_list_teams` is blocked (missing `Team.ReadBasic.All`). Take a team ID from a channel result's `channelUri` (percent-decode its teamId segment); `teams_list_channels` accepts it.
- Chat IDs end `@unq.gbl.spaces` for 1:1 chats, `@thread.v2` for group and meeting chats, and `@thread.tacv2` for channels.
- Search indexing can lag; `overlap-duration` covers it.

## Block

`## teams-chat`, a stream feed: `read-till-utc`, `overlap-duration`, `mention-query` (optional), `mention-read-cap` (read budget for the mention filter, default 8), `scan-own-commitments`, `scan-sent-asks`, `waiting-min-age-duration`, `waiting-max-age-duration`, `waiting-checked-till-utc`, `waiting-check-cap`, `watch-channels` (lines `teamId | channelId | label`), `candidate-channels`, `exclude-chat` (chat-ID prefixes), `exclude-text` (a regular expression), `chat-labels` (lines `label (chat prefix)`), `last-run-utc`, `last-result`; optional `page-cap`, `split-utc`, `gap-utc` and `fixture`.

## Passes

For each of `windows`, run A to D1 together with `afterDateTime` and `beforeDateTime` set to the window, `limit: 25` unless stated.

- **A, mentions:** `query` = `mention-query`, or the state's `mention_terms` joined with `OR`.
- **B, priority people:** for each entry in the state's `priority-people`: `query: "*"`, `sender: <their address, else name>`, following pages as in the other passes.
- **C, files:** `query: "*"`, `hasAttachment: true`.
- **D1, commitments** (when `scan-own-commitments` is true): `sender: <the user's address>`, `query: "I'll" OR "I will" OR "will send" OR "let me"`.
- **D2, asks** (when `scan-sent-asks` is true), for each of `ask_windows`, oldest first, finishing each day before the next: `sender: <the user's address>`, `query: "can you" OR "could you" OR "please" OR "let me know" OR "when can" OR "by end of"`. Send them, and D1's results, to `discern match` with `pass: "ask"`, then keep concrete requests to someone else. Check replies against one shared pool rather than one search per ask: `query: "*"` with `afterDateTime` at the oldest ask's `createdDateTime`, up to 5 pages. An ask is answered when the pool holds a later message in the same `chatId` from someone else; an answered ask only counts under `answered`, and neither it nor its reply becomes an item or an update. Asks past `waiting-check-cap`, or older than the pool reached before it ran out of pages, are not yet checked.
- **E, watched channels:** for each `watch-channels` line, `teams_list_channel_messages(teamId, channelId, limit: 20)`. These come by latest activity with no date filter: follow `cursor` until a page holds only messages whose `lastModifiedDateTime` is before the state's `cutoff`. For each top-level message changed since `cutoff`, read its replies once (`parentMessageId`, `limit: 20`) and treat each reply as a message. `bodyPreview` is HTML of up to 1,000 characters, so strip the tags; read the full body (`bodyTruncated: true`) only for posts that may be worth a proposal. Drop the user's own posts and system events (`messageType` other than `message`, or no `from`).

Channels listed in `candidate-channels` aren't scanned. When posts in one of them keep turning up in pass A, propose watching it.

## Filters

- **Mention filter** (pass A only), in order: drop messages from the user's addresses. In group chats, meeting chats and channels, keep a message only if its text has the user's first name or a handle (any case). When a summary ends in "..." and lacks them, read the full text once, oldest message first, within `mention-read-cap`; once the budget is spent, capture the rest from their summaries and count them under "Not yet checked". Keep every inbound 1:1 message.
- After merging all passes by message `id`: drop pure acknowledgements ("thanks", "ok", an emoji), chats matching `exclude-chat`, text matching `exclude-text`, and the user's own messages outside D1 and D2.
- A personal, religious or social chat is out of scope. When the whole chat is personal, `discern ignore` its whole-chat feed key `teams|<chat20>|*` with `"container": true` and the reason "personal". Don't log single noise messages.

## Feed keys

`teams` scheme. A feed key is `teams|<chat20>|<message id>`, where chat20 is the chat ID without its `19:` prefix, cut to 20 characters; `match` returns it, so copy feed keys from there. Each `discern match` candidate: `{"key": <id>, "scheme": "teams", "pass": <"ask" for D1 and D2, else "inbound">, "chat": <chatId>, "message": <id>, "sender": <from.email>, "sender-name": <from.displayName>, "when": <createdDateTime>}`, plus on the ask pass `"recipient-name"`: the name the ask addresses ("Gus, can you…"), or in a 1:1 chat the other person, so `match` returns them as `who`; for channel posts `chat` is the channel ID. Add `subject` and `meeting-date` for a meeting with a known date. On a `related` outcome, judge whether the message is about the same work as that item: if so, follow the action for news on it; if not, assess it as new.

## Assess cues

- Worth a proposal: direct asks to the user ("could you", "please", a question), files they are expected to read or use (pass C, or a URL in the text), scheduling asks, due dates, decisions needing their input, and posts in watched channels that ask the team for something.
- Information-only messages from priority people that teach something lasting (a process, a system, who owns what): `type: fyi` or `type: process`, `urgency: fyi` or `later`.
- Several messages in one chat on one topic make one item, with every feed key.
- Someone not in `priority-people` who sent two or more actionable messages this run: propose them with `discern propose` (`"change": "priority"`), naming the person in the report's "Settings proposed" line.

## Item specifics

- `origin`: `Teams <label> — <sender>, <d Mon>`. The label comes from `chat-labels` when the chat matches, else the channel's name or subject, else "1:1". For asks: `Teams <label> — <user> asked <person>, <d Mon>`.
- `links`: `[Teams message](<webUrl>)`, plus any document link in the text.
- `received-datetime`: `createdDateTime`.
- `interaction`: `message` for a message or mention; `reply` for the user's ask or commitment.
- **People:** `raised-by` on an inbound message is the sender. On an ask, `waiting-on` and `people-involved` are the person asked, from the text, else from someone else's message in the same chat this run. Still unclear: `waiting-on: Unassigned`, no `people-involved`, and "Addressee unclear." in the description. On the user's own commitment, `people-involved` is who they promised.
- **Comments** are by `teams`: `discern comment <id> --author teams`, with `--sender` on news and `--reply-to` on a record of the user's reply or chaser, as `match`'s actions give them. `discern change` takes `--sender` the same way. The text placeholders in the commands `match` gives are in single quotes, as are the names, but for one with a `'`, which is in double quotes: keep the single quotes when you fill a placeholder in, and write each `'` in the text as `'\''` (in PowerShell, `''`, but never in an `--input` here-string), as `FEED-SKILLS.md` says (step 4 of the loop).

## Known limits

- Unwatched channels are seen only through mentions, attachments or priority people.
- An ask counts as answered only when the reply is in the pool, so very old asks can stay not yet checked.
- Meeting transcripts aren't available here; discern-outlook-calendar has them for meetings the user organised.

## Fixtures

With `fixture: <folder>` in the block, read instead of calling the connector: `mentions.json`, `priority.json`, `files.json`, `commitments.json`, `asks.json`, `pool.json` and `channels.json` (each holding that pass's results for every window, or ask window, of this run), and `resources/<message id>.txt` (one message's full text). Opening one of those files is one read: open only as many as the budget allows, one at a time, and never list or open the folder as a whole. `scenario.json` holds only the run time, which `discern state` uses; pass `--now <run_start>` to every later `discern` command.
