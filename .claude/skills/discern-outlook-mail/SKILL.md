---
name: discern-outlook-mail
description: Captures new Outlook mail, and sent mail still waiting for a reply or recording a commitment, into the Discerny inbox as proposals for the user to clarify. Use when asked to check or sync mail or Outlook for Discerny, or as part of a Discerny refresh.
---

# discern-outlook-mail

## Start

Read `FEED-SKILLS.md` in the Discerny app folder and follow its loop; this file adds only what is specific to Outlook mail. `AGENTS.md` is normally in context already; read it if it isn't, and find the data folder as its "Start here" says. With no data folder connected, ask the user which folder to use. If the Microsoft 365 connector's `outlook_email_search` tool is missing and the block has no `fixture:`, say the connector isn't connected and stop with every file untouched.

## Tools

Microsoft 365 connector: `outlook_email_search` for message metadata, and the host's MCP resource reader (`read_resource` or its equivalent) on a result's `uri` for the body.

## Connector behaviour (verified 2026-10-06)

- Results are metadata only, newest first, 25 to a page; follow `nextOffset`.
- Inbound mail: pass `afterDateTime`, `beforeDateTime`, `limit: 25` and `offset`, and leave `query`, `order` and `folderName` unset. If the connector rejects `beforeDateTime` without `folderName` (not yet verified), search from `cutoff` with `afterDateTime` alone, fetch every page, and say so in the report.
- Sent mail is reachable only with `folderName: "Sent Items"` plus dates. `sender` doesn't find the user's own mail, and neither `recipient` nor `query` combines with `folderName`. Sent Items results carry `recipients` (addresses) and `sentDateTime`.
- A reply check is `query: "\"<normalised subject>\""` with `afterDateTime` only.

## Block

`## outlook-mail`, a stream feed: `read-till-utc`, `overlap-duration`, `exclude-subject` (regular expressions), `exclude-sender` (address fragments), `scan-sent-asks`, `waiting-min-age-duration`, `waiting-max-age-duration`, `waiting-checked-till-utc`, `waiting-check-cap` (the read budget for sent mail), `last-run-utc`, `last-result`; optional `invite-check-cap` (the calendar reads for invited counts, default 5), `page-cap`, `split-utc`, `gap-utc` and `fixture`.

An `exclude-subject` rule that drops Accepted or Tentative replies, such as `^(Accepted|Tentative):`, stops them reaching `match`, so a tentative proposing a new time, or an Accepted reply that asks something, never becomes a Task. When the block has one, propose taking it out under "Settings proposed".

## Passes

1. **Inbound**, for each of `windows`: `outlook_email_search(afterDateTime, beforeDateTime, limit: 25, offset)`.
2. **Sent**, when `scan-sent-asks` is true and `ask_window` exists, for each of `ask_windows`, oldest first: `outlook_email_search(folderName: "Sent Items", afterDateTime, beforeDateTime, limit: 25, offset)`. Results come newest first, so finish each day before starting the next; that way the oldest sent mail is classified before it ages out at `waiting-max-age-duration`. Drop what Filters lists for sent mail, send the rest to `discern match` with `pass: "ask"`, and follow each action. Classify what is left oldest first, reading a body when the summary can't decide, up to `waiting-check-cap` reads:
   - an **ask**: the user asked someone to do, send, decide or answer something;
   - a **commitment**: the user promised something ("I'll send", "I will", "by Friday"). A reply doesn't fulfil it, so it needs no reply check;
   - neither: drop it.

   Check every ask for a reply; the checks are independent, so run them together. An ask is answered when a result was received after the sent time, isn't from the user, and has the same normalised subject. Drop answered asks.

## Filters

- Inbound: the block's exclude rules; anything `match` marks `from_user`; senders such as `no-reply@`; mail from `personal-domains` (out of scope). Other notices that ask nothing of the user are noise: `discern ignore` their `mail` feed key with a reason, so they are logged and skipped on later runs.
- Sent: invitations the user sent (the summary is only a Teams join block), forwards with no comment, mail only to the user, the exclude rules, and mail only to `personal-domains` (out of scope).
- Invitations: the calendar Feed skill tracks Meetings, so mail leaves them alone, whether or not `FEEDS.md` has an `outlook-calendar` block. Send every invitation, and every Accepted, Tentative, Updated, Declined or Cancelled reply, to `match` with its `invite` facts (Feed keys); it drops all but the replies the user has to answer. A dropped invitation isn't logged in `IGNORED.md`, since a later mail with the same subject may still need capturing.

## Feed keys

`mail` scheme. Each `discern match` candidate: `{"key": <id>, "scheme": "mail", "pass": "inbound" or "ask", "subject": ..., "sender": <from address>, "sender-name": <from name>, "when": <receivedDateTime or sentDateTime>}`; on the ask pass add `"recipient": <the first address in recipients>`. For an invitation or a reply to one, add `"invite"`: `request` for the invitation itself, `accepted`, `tentative`, `declined`, `cancelled` or `updated` (the subject prefix gives these, so they may be left out), or `reply` for a plain reply to an invite. On a reply, also add `"asks": true` when it asks a time-sensitive question or makes a request; on a tentative, `"new-time": true` when it proposes a new time; on a decline, `"invited"`: how many people the Meeting invited, counting the user, from the event through the calendar connector. Each count is one calendar read, at most `invite-check-cap` a Run; leave `invited` out when the event can't be found or the budget is spent, so `match` treats the decline as one to answer. Add `"meeting-start"` (the event's start pair) whenever the event was found.

## Assess cues

- `importance: high` is always captured.
- The user only on Cc: FYI. Use the recipients when the result has them; otherwise read the body only if it decides.
- A `reply` outcome is a Task to answer the sender: take its `title`, `due-date` and `due-time` from `match` as they are, and its `raised-by` from `who`.
- Read a body only when the summary can't decide, once per message.

## Item specifics

- `origin`: `Email "<subject>" from <sender name> (<d Mon>)`; for sent mail, `Email "<subject>" sent to <recipient addresses> (<d Mon>)`.
- `received-datetime`: `receivedDateTime`, or `sentDateTime` for sent mail.
- `interaction`: `message` for inbound mail, including a reply to an invite; `reply` for a sent-mail ask or the user's own commitment.
- **People:** `raised-by` on inbound mail is the sender. On sent mail nobody raised it: the main recipient, which `match` returns as `who` from `recipient`, is the `people-involved`, and the `waiting-on` too when the user is waiting on them.
- `links`: only a URL in the mail the user needs, such as a document or form.
- **Reply to an invite:** `type: task`, `priority: medium`, urgency by the shared policy from its `due-date`; the description says what the reply asks or proposes.
- **Comments** are by `email`: `discern comment <id> --author email`, with `--sender` on news and `--reply-to` on a record of the user's reply or chaser, as `match`'s actions give them. `discern change` takes `--sender` the same way. The text placeholders in the commands `match` gives are in single quotes, as are the names, but for one with a `'`, which is in double quotes: keep the single quotes when you fill a placeholder in, and write each `'` in the text as `'\''` (in PowerShell, `''`, but never in an `--input` here-string), as `FEED-SKILLS.md` says (step 4 of the loop).

## Known limits

Sent mail older than `waiting-max-age-duration` is never checked for replies. Two threads with the same short subject share a feed key; `match` reports the longer collisions as ambiguous.

## Fixtures

With `fixture: <folder>` in the block, read files instead of calling the connector: `inbound.json` (every inbound result for all the windows: take each window's by `receivedDateTime`), `sent.json` (Sent Items results for all the ask windows: take each one's by `sentDateTime`), `replies.json` (reply-check results keyed by normalised subject; a missing key means no reply) and `resources.json` (bodies, keyed by `uri`). `scenario.json` holds only the run time, which `discern state` uses; pass `--now <run_start>` to every later `discern` command.
