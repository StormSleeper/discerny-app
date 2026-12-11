#!/usr/bin/env node
// discern.mjs: the deterministic half of every Discerny feed skill (see FEED-SKILLS.md).
// Node 18 or later, no dependencies. It reuses the UI's file parser, ui/core.js, so the UI and this
// helper can never disagree about the format.
//
//   node tools/discern.mjs <command> [args] [--dir <folder>] [--now <ISO time>]
//   node tools/discern.mjs --version   prints the app's version (VERSION in ui/core.js)
//
// Commands: connect, new, state, match, who, local, add, propose, events, preptime, ignore, comment, change, interaction, score, ref, commit, log, check, upgrade, serve.
// FEED-SKILLS.md describes the commands feed skills use; AGENTS.md describes connect, new, serve, upgrade, interaction, score and preptime,
// which the discern-preptime skill runs.
// Input for match, add, propose, events, ignore, local (several values) and log comes in --input or on stdin (JSON, or text for log); output is JSON on stdout.
// Exit codes: 0 done, 1 invalid input (the message says what to fix), 2 the user must decide.
// Every command but connect, new, check, upgrade and --version refuses a data folder in another Format, with exit 2.
//
// The app (this helper, the UI, the skills) and the user's data live in separate folders. The data folder
// is --dir, else $DISCERNY_DIR, else data_folder in config.toml in the app folder, which connect and new write.

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const CONFIG = path.join(REPO, 'config.toml');
const MIGRATIONS = path.join(REPO, 'migrations');
const STARTER = path.join(REPO, 'new_discerny_repo');
const DAY = 864e5, HOUR = 36e5;

// ---------------------------------------------------------------- arguments and output
const argv = process.argv.slice(2);
const OPT = { dir: '', now: process.env.DISCERN_NOW || '', write: false, dry: false, zone: '', one: false, done: '', port: '4790', author: '', ack: false, field: null, to: null, suggests: '', sender: null, replyTo: null, kind: '', person: null, report: false, excludeInferred: false, wholeWindow: false, input: null };
const ARGS = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--dir') OPT.dir = argv[++i];
  else if (a === '--now') OPT.now = argv[++i];
  else if (a === '--zone') OPT.zone = argv[++i];
  else if (a === '--write') OPT.write = true;
  else if (a === '--dry-run') OPT.dry = true;
  else if (a === '--one') OPT.one = true;
  else if (a === '--done') OPT.done = argv[++i] || '';
  else if (a === '--port') OPT.port = argv[++i] || '';
  else if (a === '--author') OPT.author = argv[++i] || '';
  else if (a === '--to-acknowledge') OPT.ack = true;
  else if (a === '--field') OPT.field = argv[++i] || '';
  else if (a === '--to') OPT.to = argv[++i] ?? '';
  else if (a === '--suggests') OPT.suggests = argv[++i] || '';
  else if (a === '--sender') OPT.sender = argv[++i] ?? '';
  else if (a === '--reply-to') OPT.replyTo = argv[++i] ?? '';
  else if (a === '--kind') OPT.kind = argv[++i] || '';
  else if (a === '--person') OPT.person = argv[++i] ?? '';
  else if (a === '--report') OPT.report = true;
  else if (a === '--exclude-inferred') OPT.excludeInferred = true;
  else if (a === '--whole-window') OPT.wholeWindow = true;
  else if (a === '--input') OPT.input = argv[++i] ?? '';
  else ARGS.push(a);
}
// ---------------------------------------------------------------- the shared parser from the UI
function loadCore() {
  const p = path.join(REPO, 'ui', 'core.js');
  if (!fs.existsSync(p)) fail('no ui/core.js found next to tools/');
  const names = ['VERSION', 'FORMAT', 'OLDEST_FORMAT', 'versionCmp', 'formatOf', 'formatIs', 'folderFormat', 'parse','serItem', 'nextId', 'getSub', 'pParse', 'eParse', 'TYPES', 'URG_ORDER', 'STATUS', 'PRIORITIES', 'FILES', 'WATCH',
    'CHANGES_HEAD', 'changesOf', 'changeKey', 'relLine', 'REL_RE', 'NOTE_RE', 'LOG_RE', 'serSub', 'placeSub', 'toAck', 'ITEM_RANK', 'PERSON_RANK', 'ENT_RANK', 'setDesc', 'addComment', 'USER_ID',
    'pSerItem', 'commentsOf', 'CHANGE_FIELDS', 'fieldChange', 'priorityPaused', 'dueOf', 'setDue', 'ignoredOf', 'ignoredLine', 'addHistory', 'parseToml', 'readSettings', 'SETTINGS_FILE',
    'INTERACTIONS_FILE', 'INTER_HEAD', 'PROPOSAL_INTERACTIONS', 'addInteractions', 'checkInteractions', 'creditById', 'creditByName', 'ITEM_PEOPLE', 'NO_PERSON', 'namesIn', 'peopleOn', 'contactsOf', 'addedNames', 'union', 'linkedEvents',
    'INTER_KINDS', 'interactionsOf', 'interactionScores', 'scoreExplanation', 'scoreable', 'priorityIds', 'priorityStatus', 'tenths', 'realDay', 'realStamp',
    'evParse', 'evSerItem', 'evNextId', 'evStart', 'evEnd', 'evLastDay', 'evKind', 'fmtEId', 'EV_KINDS', 'EV_STATUS', 'EV_RESPONSES', 'CALENDAR_FIELDS', 'CAL_HEAD', 'CAL_ARCHIVE_HEAD',
    'receivedOf', 'rParse', 'REL_HEAD', 'isWorkday', 'workdaysFrom', 'repeatOf', 'prepAsked', 'prepBlockId', 'durationMs', 'durationOf', 'bookedOf', 'PREP_ESTIMATES', 'workingHours', 'EV_ORDER', 'META_ORDER'];
  const ret = '{' + names.map(n => `${n}: typeof ${n} === 'undefined' ? undefined : ${n}`).join(', ') + '}';
  try { return new Function(`'use strict';\n${fs.readFileSync(p, 'utf8')}\n;return ${ret};`)(); }
  catch (e) { fail(`ui/core.js did not load: ${e.message}`); }
}
const C = loadCore();

// ---------------------------------------------------------------- config.toml
// The App folder's settings, in the subset of TOML the core reads. The helper writes it itself, with no dependencies.
function parseConfig(text) { return C.parseToml(text, 'config.toml'); }
function configText() { try { return fs.readFileSync(CONFIG, 'utf8'); } catch (e) { return ''; } }
// A TOML string: literal ('...') so Windows paths need no escaping, or basic ("...") when it holds a '.
function tomlString(s) { return s.includes("'") ? `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"` : `'${s}'`; }
// Sets data_folder in config.toml, changing no other line and making the file if it is missing.
// Throws, writing nothing, when config.toml can't be read.
function connectTo(d) {
  const text = configText();
  const cfg = parseConfig(text ||'# Settings for this Discerny app folder. discern connect and discern new write data_folder; the rest is yours to edit.\n');
  const { lines, eol } = cfg, line = `data_folder = ${tomlString(d)}`, had = cfg.top.data_folder;
  if (had) lines[had.line] = line;
  else if (cfg.firstTable >= 0) lines.splice(cfg.firstTable, 0, line);
  else { while (lines.length && lines[lines.length - 1] === '') lines.pop(); lines.push(line, ''); }
  fs.writeFileSync(CONFIG, lines.join(eol));
}
// The folder connect and new last recorded, and where: [folder, 'config.toml'], or ['', ''].
// Throws, as parseConfig does, when config.toml can't be read.
function connected() {
  const configured = (parseConfig(configText()).top.data_folder || {}).value;
  return configured ? [path.resolve(REPO, configured), 'config.toml'] : ['', ''];
}
const [DIR, FROM] = OPT.dir ? [path.resolve(OPT.dir), '--dir']
  : process.env.DISCERNY_DIR ? [path.resolve(process.env.DISCERNY_DIR), 'DISCERNY_DIR']
  : (() => { try { return connected(); } catch (e) { fail(e.message); } })();
const NOT_CONNECTED = 'no data folder is connected. Ask the user which folder holds their Discerny data, then run: discern connect <folder>; or start one with: discern new <folder>';
function isDataFolder(d) { return fs.existsSync(path.join(d, 'TASKS.md')); }
function notDataFolder(d, want) { return `${d} has no TASKS.md, so it is not a Discerny data folder. To start a new one there, run: discern new ${want}`; }

function out(obj) { process.stdout.write(JSON.stringify(obj, null, 2) + '\n'); }
function fail(msg, code = 1) { out({ error: msg }); process.exit(code); }
// A command's input is --input when given, and stdin is then never read; otherwise it is stdin.
const INPUT_NAME = () => OPT.input !== null ? '--input' : 'stdin';
function readStdin() { if (OPT.input !== null) return OPT.input; try { return fs.readFileSync(0, 'utf8'); } catch (e) { return ''; } }
// The parser's own message can quote the input, so it is left out where that may be private.
function stdinJson(quiet) {
  const t = readStdin().trim();
  if (!t) fail(OPT.input !== null ? 'expected JSON in --input' : 'expected JSON on stdin');
  try { const v = JSON.parse(t); return Array.isArray(v) ? v : [v]; } catch (e) { fail(INPUT_NAME() + ' is not valid JSON' + (quiet ? '' : ': ' + e.message)); }
}
// The JSON keys of older Formats, which are not read, and what each one is now, by command.
const OLD_KEYS = {
  match: { sender_name: 'sender-name', recipient_name: 'recipient-name', meeting_date: 'meeting-date', meeting_start: 'meeting-start', new_time: 'new-time', event_id: 'event-id' },
  add: { ty: 'type', prj: 'projects', tg: 'tags', top: 'tags', urg: 'urgency', p: 'priority', due: 'due-date and due-time', st: 'status', dep: 'dependencies',
    who: 'raised-by, people-involved or waiting-on', src: 'origin', refs: 'feed-keys', 'source-keys': 'feed-keys', asg: 'received-datetime', received: 'received-datetime' },
  propose: { received: 'received-datetime', event_date: 'event-date' },
  events: { event_id: 'event-id', organizer_name: 'organizer-name', is_organizer: 'is-organizer', web_link: 'web-link', all_day: 'all-day', show_as: 'show-as', free: '"show-as": "free"', declined: '"response": "declined"' },
  ignore: { ref: 'feed-key', 'source-key': 'feed-key' },
};
// Refuses the whole input when any row uses an old key, naming each one and its new name.
function refuseOldKeys(cmd, rows, what) {
  const old = OLD_KEYS[cmd], found = [];
  rows.forEach((r, i) => { if (r && typeof r === 'object') Object.keys(r).forEach(k => { if (Object.hasOwn(old, k)) found.push(`${what} ${i}: ${k} is an old name, not read: write ${old[k]}`); }); });
  if (found.length) fail('nothing was written. Every key is named as the Format names its fields, with hyphens. ' + found.join(' | '));
}

// ---------------------------------------------------------------- files
function fp(f) { return path.join(DIR, f); }
function read(f) { return fs.existsSync(fp(f)) ? fs.readFileSync(fp(f), 'utf8') : ''; }
// SETTINGS.toml, as the core reads it: { values, errors, warnings }. A missing file is every default.
function settings() { return C.readSettings(read(C.SETTINGS_FILE)); }
function eolOf(t) { return /\r\n/.test(t) ? '\r\n' : '\n'; }
function write(f, text) {
  if (!String(text).trim()) fail(`refusing to leave ${f} empty`);
  fs.writeFileSync(fp(f), text);
}
function appendLines(f, lines, header) {
  let t = read(f);
  if (!t.trim()) t = header + '\n';
  const eol = eolOf(t);
  if (!t.endsWith('\n')) t += eol;
  write(f, t + lines.join(eol) + eol);
}
// The headers of the starter files, word for word, for a file that is missing or empty.
const INBOX_HEAD = ['# Inbox',
  '<!-- Proposals from the discern-* feed skills, waiting for the user to clarify them.',
  '     New items come first: Accept moves an item to TASKS.md; Dismiss remembers its message in',
  '     DISMISSED.md.',
  '     IDs come from the next-id counter in TASKS.md.',
  '     Changes to records follow under "## Changes", one line each with a "- why:" sub-line: a',
  '     Relationship, someone involved in an Item, a new person, a new email address or a Priority person,',
  '     which the user answers Yes or No. -->', ''].join('\n');
const IGNORED_HEAD = ['# Ignored',
  '<!-- One line per feed key never to be proposed again, ignored by a feed skill or deleted by the user:',
  '     `- <feed key> {ignored-date: YYYY-MM-DD; reason: not actionable}`. Parse the braces from the final " {".',
  '     A Proposal the user dismisses goes in DISMISSED.md instead.',
  '     A No to a proposed change is kept here too, as rel|<id>|<id> (either order) or person|<address>;',
  '     a No to a Priority person is kept as priority|<P-id>, and starts a Priority pause: pause-days in SETTINGS.toml says how long. -->', ''].join('\n');
// New Items go in INBOX.md above "## Changes", and change Proposals at its end, under that heading.
function addToInbox(lines, changes) {
  let t = read('INBOX.md');
  if (!t.trim()) t = INBOX_HEAD + '\n';
  const eol = eolOf(t), ls = t.replace(/\r?\n$/, '').split(/\r?\n/), c = ls.indexOf(C.CHANGES_HEAD);
  if (c < 0) ls.push(...lines);
  else if (lines.length) {
    let at = c;
    while (at > 0 && !ls[at - 1].trim()) at--;
    ls.splice(at, 0, ...lines, ...(at === c ? [''] : []));
  }
  if (changes.length) {
    if (ls.indexOf(C.CHANGES_HEAD) < 0) { while (ls.length && !ls[ls.length - 1].trim()) ls.pop(); ls.push('', C.CHANGES_HEAD); }
    ls.push(...changes);
  }
  write('INBOX.md', ls.join(eol) + eol);
}

// ---------------------------------------------------------------- time
function nowDate() {
  const v = OPT.now;
  if (!v) return new Date();
  const d = new Date(v);
  if (isNaN(d)) fail(`--now ${v} is not an ISO time`);
  return d;
}
function iso(d) { return new Date(d).toISOString().replace(/\.\d{3}Z$/, 'Z'); }
function parseDuration(s) {
  const ms = C.durationMs(s);
  if (ms === null) fail(`${s} is not an ISO 8601 duration such as PT2H or P1D`);
  return ms;
}
const WINDOWS_ZONES = {
  'UTC': 'UTC', 'Coordinated Universal Time': 'UTC', 'GMT Standard Time': 'Europe/London',
  'Greenwich Standard Time': 'Atlantic/Reykjavik', 'W. Europe Standard Time': 'Europe/Berlin',
  'Romance Standard Time': 'Europe/Paris', 'Central Europe Standard Time': 'Europe/Budapest',
  'Central European Standard Time': 'Europe/Warsaw', 'GTB Standard Time': 'Europe/Bucharest',
  'FLE Standard Time': 'Europe/Kiev', 'E. Europe Standard Time': 'Europe/Chisinau',
  'South Africa Standard Time': 'Africa/Johannesburg', 'Israel Standard Time': 'Asia/Jerusalem',
  'Arabian Standard Time': 'Asia/Dubai', 'India Standard Time': 'Asia/Kolkata',
  'Singapore Standard Time': 'Asia/Singapore', 'China Standard Time': 'Asia/Shanghai',
  'Tokyo Standard Time': 'Asia/Tokyo', 'AUS Eastern Standard Time': 'Australia/Sydney',
  'New Zealand Standard Time': 'Pacific/Auckland', 'Eastern Standard Time': 'America/New_York',
  'Central Standard Time': 'America/Chicago', 'Mountain Standard Time': 'America/Denver',
  'US Mountain Standard Time': 'America/Phoenix', 'Pacific Standard Time': 'America/Los_Angeles',
  'Atlantic Standard Time': 'America/Halifax', 'E. South America Standard Time': 'America/Sao_Paulo',
};
// A time zone's IANA name, from an IANA or Windows name; '' for one this machine doesn't know.
function knownZone(n) {
  if (WINDOWS_ZONES[n]) return WINDOWS_ZONES[n];
  try { new Intl.DateTimeFormat('en', { timeZone: n }); return n; } catch (e) { return ''; }
}
const unknownZone = n => `unknown time zone "${n}": use an IANA name such as Europe/London, or a Windows name such as GMT Standard Time`;
function zoneOf(name) {
  if (!name) return null;
  const n = String(name).trim();
  return knownZone(n) || fail(unknownZone(n));
}
const FMT = {};
function parts(ms, tz) {
  const f = FMT[tz] || (FMT[tz] = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }));
  const o = {}; f.formatToParts(new Date(ms)).forEach(p => { o[p.type] = p.value; });
  return o;
}
function offsetAt(ms, tz) { const p = parts(ms, tz); return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000; }
// Whether a date and time, YYYY-MM-DD then T or a space, HH:MM and any :SS and fraction, is one a clock shows: a day in the calendar,
// an hour from 00 to 23 and a minute and second from 00 to 59. A Date would roll hour 25, or ISO's 24:00, on to the next day.
const WALL = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?/;
function realWall(s) { const m = WALL.exec(String(s)); return !!m && C.realDay(s.slice(0, 10)) && +m[4] < 24 && +m[5] < 60 && +(m[6] || 0) < 60; }
const notRealTime = s => `${s} is not a real date and time`;
function wallToInstant(wall, tz) {
  const m = WALL.exec(String(wall));
  if (!m) fail(`${wall} is not a date and time`);
  if (!realWall(wall)) fail(notRealTime(wall));
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  let t = guess - offsetAt(guess, tz);
  const o2 = offsetAt(t, tz);
  if (guess - o2 !== t) t = guess - o2;
  return new Date(t);
}
// An instant: an ISO string with Z or an offset, or {dateTime, timeZone} wall-clock time in a named zone.
function toInstant(v, zone) {
  if (v && typeof v === 'object') return wallToInstant(v.dateTime, zoneOf(v.timeZone) || 'UTC');
  const s = String(v || '');
  if (/(Z|[+-]\d{2}:?\d{2})$/.test(s)) { const d = new Date(s); if (!isNaN(d) && (!WALL.test(s) || realWall(s))) return d; fail(notRealTime(s)); }
  if (zone) return wallToInstant(s, zoneOf(zone));
  fail(`${s} has no time zone: give it with Z or an offset, or as {"dateTime": ..., "timeZone": ...}`);
}
function local(d, tz) { const p = parts(d.getTime(), tz); return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`; }
// A local date and time as the Format writes it, YYYY-MM-DD HH:MM: a day in the calendar, at an hour from 00 to 23.
function isDateTime(v) { v = String(v); return C.realDay(v.slice(0, 10)) && /^ ([01]\d|2[0-3]):[0-5]\d$/.test(v.slice(10)); }
// Whether an Event starts at a real date and time: one that doesn't, such as 2027-02-31 or 25:00, has no date, whatever its end,
// and is never read as the time a Date would roll it on to. (An end that isn't one is no end: see evEnd.)
const realStart = ev => C.realStamp(C.evStart(ev));
// Why a date in its shape won't be written: it is no day in the calendar, such as 2027-02-31, which a Date would roll on to 3 March.
const notADay = (k, v) => `${k} "${v}" is not a day in the calendar: write a real date as YYYY-MM-DD`;
// What check says of a date field it can't read: one in its shape whose date is no day in the calendar says so, in the words
// change and add use; any other gives the shape to write.
function dateFault(where, k, v, shape) {
  const inShape = new RegExp(`^${shape.replace(/[YMDH]/g, '\\d')}$`).test(v);
  return inShape && !C.realDay(v.slice(0, 10)) ? `${where} has ${k} "${v}", which is not a day in the calendar: write a real date as ${shape}` : `${where} has ${k} "${v}": write ${shape}`;
}
// Why a received-datetime a feed gives won't be written, or '' when it can be: a local YYYY-MM-DD HH:MM must be a real one,
// an ISO time, or the dateTime of a {dateTime, timeZone}, must be a real day and time (realWall), an ISO offset one Date can read,
// and a timeZone one this machine knows. A dateTime must have a time, and any other string must be local or carry Z or an
// offset: so one with no date, no time or no zone is that draft's own fault, and toInstant never stops the run partway.
// One in the right shape that can't exist says which part can't, and only one in the wrong shape is told the shape to give.
function unrealReceived(v) {
  const zoned = v && typeof v === 'object', s = String(zoned ? v.dateTime : v);
  if (zoned && v.timeZone && !knownZone(String(v.timeZone).trim())) return unknownZone(String(v.timeZone).trim());
  const wall = !zoned && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(s), offset = !zoned && /(Z|[+-]\d{2}:?\d{2})$/.test(s);
  const timed = wall || WALL.test(s), dated = /^\d{4}-\d{2}-\d{2}/.test(s), said = `received-datetime "${s}" is not a real date and time`;
  const shape = `${said}: give the message time, ISO with Z, or YYYY-MM-DD HH:MM`;
  if (timed ? !(wall ? isDateTime(s) : realWall(s) && (!offset || !isNaN(new Date(s)))) : dated && !C.realDay(s.slice(0, 10))) { const why = whyUnreal(s); return why ? `${said}: ${why}` : shape; }
  if (!timed && (zoned || !dated || (offset && isNaN(new Date(s))))) return shape;
  return zoned || wall || offset ? '' : `received-datetime "${s}" has no time zone: give it with Z or an offset, as {"dateTime": ..., "timeZone": ...}, or as a local YYYY-MM-DD HH:MM`;
}
// Which part of a date and time can't exist: its day, its time of day, or, in an ISO time of the right shape, its offset from UTC.
// '' when every part is real, so the fault is the shape: a space before the offset, a doubled Z, junk after the time.
function whyUnreal(s) {
  if (!C.realDay(s.slice(0, 10))) return `${s.slice(0, 10)} is not a day in the calendar`;
  const m = WALL.exec(s);
  if (m && !(+m[4] < 24 && +m[5] < 60 && +(m[6] || 0) < 60)) return `${m[4]}:${m[5]}${m[6] ? ':' + m[6] : ''} is not a time of day`;
  const o = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?([+-]\d{2}:?\d{2})$/.exec(s);
  return o && isNaN(new Date(s)) ? `${o[1]} is not an offset from UTC` : '';
}

// ---------------------------------------------------------------- FEEDS.md
function parseFeeds(text) {
  const lines = text.replace(/\r/g, '').split('\n');
  const blocks = {}; let cur = null, key = null;
  lines.forEach((ln, i) => {
    const h = /^## (.+?)\s*$/.exec(ln);
    if (h) { cur = blocks[h[1]] = { name: h[1], start: i, end: i, keys: {} }; key = null; return; }
    if (!cur) return;
    const k = /^- ([A-Za-z0-9][A-Za-z0-9_-]*):\s?(.*)$/.exec(ln);
    if (k) { key = cur.keys[k[1]] = { line: i, value: k[2].trim(), list: [], listLines: [] }; cur.end = i; return; }
    const it = /^ {2,}- (.*)$/.exec(ln);
    if (it && key) { key.list.push(it[1]); key.listLines.push(i); cur.end = i; }
  });
  return { lines, blocks };
}
function val(block, k) { return block && block.keys[k] ? block.keys[k].value : ''; }
function list(block, k) {
  if (!block || !block.keys[k]) return [];
  const e = block.keys[k];
  if (e.list.length) return e.list.map(s => s.trim()).filter(Boolean);
  return e.value ? e.value.split(',').map(s => s.trim()).filter(Boolean) : [];
}
function feeds() { return parseFeeds(read('FEEDS.md')); }
function defaults(S) { return (S || feeds()).blocks.defaults || null; }
function timezone(S) { return zoneOf(val(defaults(S), 'timezone')) || 'UTC'; }

// ---------------------------------------------------------------- people
function people() { return C.pParse(read('PEOPLE.md')).people; }
function csv(v) { return String(v || '').split(',').map(s => s.trim()).filter(Boolean); }
function userRecord(P) {
  return (P || people()).find(p => p.meta.id === C.USER_ID) || null;
}
function personView(p) { return p ? { id: p.meta.id || null, name: p.name, emails: csv(p.meta.emails), handles: csv(p.meta.handles), manager: p.meta.manager || null } : null; }
function findPerson(q, P) {
  const s = String(q || '').trim().toLowerCase();
  if (!s) return null;
  P = P || people();
  return P.find(p => csv(p.meta.emails).some(e => e.toLowerCase() === s))
    || P.find(p => csv(p.meta.handles).some(h => h.toLowerCase() === s))
    || P.find(p => p.name.toLowerCase() === s) || firstNameOnly(s, P);
}
// A message often addresses someone by first name alone; that finds them only when no one else has it.
function firstNameOnly(s, P) {
  if (/\s|@/.test(s)) return null;
  const hits = P.filter(p => p.name.toLowerCase().split(/\s+/)[0] === s);
  return hits.length === 1 ? hits[0] : null;
}

// ---------------------------------------------------------------- refs
const PREFIX = /^\s*(re|fw|fwd|accepted|tentative|declined|canceled|cancelled|updated)\s*:\s*/i;
function normSubject(s) {
  let t = String(s || ''), notice = null, m;
  while ((m = PREFIX.exec(t))) {
    const w = m[1].toLowerCase();
    if (!['re', 'fw', 'fwd'].includes(w) && !notice) notice = w === 'cancelled' ? 'Canceled' : w[0].toUpperCase() + w.slice(1);
    t = t.slice(m[0].length);
  }
  return { subject: t.replace(/\s+/g, ' ').trim(), notice };
}
function strip19(k) { return String(k || '').replace(/^19:/, ''); }
function chatKey(chatId) { return strip19(chatId).slice(0, 20); }
function isContainer(ref) { return /\|\*$/.test(ref) || /^teams\|[^|]+$/.test(ref); }
function calRef(date, subject, suffix) { return `cal|${date}|${normSubject(subject).subject.toLowerCase()}` + (suffix ? `|${suffix}` : ''); }

// Every feed key in the folder, with what holds it. Of the Events only Meetings are here, so nothing a feed reads can match a Focus block
// or a Personal Event, which are the user's own.
function loadIndex() {
  const recs = [];
  const add = (store, it) => C.getSub(it, 'feed-key').forEach(b => recs.push({ store, id: it.id, status: it.meta.status || '', ref: b.v.trim() }));
  C.parse(read('TASKS.md')).items.forEach(it => add(it.done ? 'done' : 'tasks', it));
  eventsOf(CALENDAR_FILE, CALENDAR_ARCHIVE).filter(({ ev }) => ev.meta.kind === 'meeting').forEach(({ ev, f }) => add(f === CALENDAR_FILE ? 'calendar' : 'archive', ev));
  C.parse(read('INBOX.md')).items.forEach(it => add('inbox', it));
  C.parse(read('DONE.md')).items.forEach(it => add('done', it));
  C.ignoredOf(read('IGNORED.md')).forEach(g => recs.push({ store: 'ignored', id: null, status: '', ref: g.key, reason: g.fields.reason || '' }));
  dismissals().forEach(d => recs.push({ store: 'dismissed', id: null, status: '', ref: d.ref, reason: d.fields.reason || '' }));
  return recs;
}
// The Events in these calendar files, each with its file. One in both, as a move cut short leaves it, counts as CALENDAR.md has it.
function eventsOf(...files) {
  const found = new Map();
  files.forEach(f => C.evParse(read(f)).events.forEach(ev => { if (!found.has(ev.id)) found.set(ev.id, { ev, f }); }));
  return [...found.values()];
}
// DISMISSED.md: one line per feed key of a Proposal the user dismissed, `- <ref> {key: value; ...}`, the braces
// parsed from the final " {". Readers accept the old `key:value` spacing.
function dismissals(text = read('DISMISSED.md')) {
  const found = [];
  text.replace(/\r/g, '').split('\n').forEach((ln, line) => {
    const t = ln.replace(/^- /, '').trim(), b = t.lastIndexOf(' {'), braced = b > 0 && t.endsWith('}');
    const ref = (braced ? t.slice(0, b) : t).trim();
    if (!/^[a-z][a-z0-9-]*\|/i.test(ref)) return;
    const fields = {};
    if (braced) t.slice(b + 2, -1).split(';').forEach(p => { const i = p.indexOf(':'); if (i > 0) fields[p.slice(0, i).trim()] = p.slice(i + 1).trim(); });
    found.push({ line, ref, fields });
  });
  return found;
}
const RANK = { tasks: 0, calendar: 0, inbox: 1, done: 2, archive: 2, ignored: 3, dismissed: 3 };
function storeOutcome(r) { return r.store === 'tasks' ? (r.status === 'waiting' ? 'waiting' : 'open') : r.store === 'calendar' ? 'open' : r.store === 'archive' ? 'archived' : r.store; }
function pick(hits) {
  const best = hits.slice().sort((a, b) => RANK[a.store] - RANK[b.store])[0];
  return { outcome: storeOutcome(best), ids: [...new Set(hits.filter(h => h.id).map(h => h.id))], store: best.store };
}

function matchMail(c, recs) {
  const s = c.norm.toLowerCase();
  const exact = [], contain = [];
  recs.forEach(r => {
    if (!r.ref.toLowerCase().startsWith('mail|')) return;
    const t = r.ref.slice(5).trim().toLowerCase();
    if (!t) return;
    if (t === s) exact.push(r);
    else { const [a, b] = t.length <= s.length ? [t, s] : [s, t]; if (a.length >= 15 && b.includes(a)) contain.push(r); }
  });
  if (exact.length) return pick(exact);
  const items = new Set(contain.map(r => r.id || r.store + ':' + r.ref));
  if (items.size === 1) return pick(contain);
  if (items.size > 1) return { outcome: 'ambiguous', ids: [...new Set(contain.filter(h => h.id).map(h => h.id))] };
  return null;
}
function matchExact(ref, recs) {
  const l = ref.toLowerCase();
  const hits = recs.filter(r => r.ref.toLowerCase() === l);
  return hits.length ? pick(hits) : null;
}
function matchTeams(c, recs) {
  const ck = c.chatKey, msg = String(c.message || '');
  const exact = [], containers = [];
  recs.forEach(r => {
    const p = r.ref.split('|');
    if (p[0].toLowerCase() !== 'teams' || p.length < 2) return;
    const k = strip19(p[1]);
    if (!k) return;
    const compatible = ck.startsWith(k) || k.startsWith(ck);
    if (p.length === 2 || p[2] === '*') { if (compatible) containers.push(r); }
    else if (msg && p[2] === msg && compatible) exact.push(r);
  });
  if (exact.length) return pick(exact);
  const ign = containers.filter(r => r.store === 'ignored');
  if (ign.length) return { outcome: 'ignored', ids: [], container: true };
  const rel = containers.filter(r => ['tasks', 'calendar', 'inbox'].includes(r.store));
  if (rel.length) return { outcome: 'related', ids: [...new Set(rel.map(r => r.id))], waiting: rel.some(r => r.status === 'waiting') };
  return null;
}

// The calendar feed skill tracks Meetings, so invitations and the replies to them are dropped, except
// the replies the user has to answer: a decline for a small Meeting (4 or fewer invited, or a count the
// agent couldn't find), a tentative proposing a new time, and any reply that asks something.
function needsReply(invite, it) {
  if (!['accepted', 'tentative', 'declined', 'reply'].includes(invite)) return false;
  return !!it.asks || (invite === 'declined' && !(it.invited > 4)) || (invite === 'tentative' && !!it['new-time']);
}
// When a reply to an invitation is due: the next of the user's working days (through the same count as
// "Coming up") after the day it was received, in the user's time zone, at the same time, and never after the Meeting starts.
// Bank holidays are ignored.
function replyDue(received, start, tz, hours) {
  const l = local(toInstant(received), tz), day = l.slice(0, 10);
  const due = C.workdaysFrom(day, 1, hours) + l.slice(10);
  const starts = start ? local(toInstant(start), tz) : '';
  return starts && starts < due ? starts : due;
}
// A local "YYYY-MM-DD HH:MM" as the Format writes it: { 'due-date', 'due-time' }, the time only when there is one.
function dueFields(v) { const m = {}; C.setDue(m, v); return m; }

// What a candidate on a Meeting's thread means for it. Work the Meeting needs, or a material change to it, is a Task of its own,
// due before it starts if it is still to come; a new place is a Comment to acknowledge, and a new attendee someone to add to the people
// involved, or a new person to propose; its time and cancellation come from the calendar. meetings has the start of each still to come,
// '' for one that is past or cancelled, and null for one in the archive.
const FOR_MEETING = 'an ask, a commitment or a material change (a new agenda, a pre-read)';
function meetingRule(ids, meetings) {
  const id = ids.join(', '), due = ids.map(x => meetings.get(x)).filter(Boolean);
  // an archived one takes no Comment, nor anyone new
  const live = ids.filter(x => meetings.get(x) !== null), on = live.join(', '), one = oneOf(live);
  return { task: `a new Task related to ${id}${due.length ? ', due before it starts' : ''}${ids.length === 1 && due.length ? ` (${due[0]})` : ''}`,
    rest: !live.length ? '' : `; a new place is a Comment to acknowledge on ${on}; a new attendee is one of its people involved: discern change ${one} --author <your word> --field people-involved --to '<their name>' '<why, in a sentence>', or a new person to propose; a new time or a cancellation needs nothing: the calendar keeps ${on} in step` };
}
const meetingAction = (ids, meetings) => { const m = meetingRule(ids, meetings); return `drop, unless it is ${FOR_MEETING}: then assess it as ${m.task}${m.rest}`; };

// A Feed skill writes its Comments as the lowercase word for its kind of feed, which its scheme gives.
const AUTHOR = { mail: 'email', teams: 'teams', cal: 'calendar' };
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
function dMon(date) { const m = /^\d{4}-(\d{2})-(\d{2})/.exec(date || ''); return m ? `${+m[2]} ${MONTHS[+m[1] - 1]}` : '<d Mon>'; }
const firstName = (name, or) => name ? name.split(/\s+/)[0] : or;
// The command that adds a Comment to the Item a candidate matched: one to acknowledge carries news from someone else.
const oneOf = ids => ids.length === 1 ? ids[0] : `<whichever of ${ids.join(', ')} it is about>`;
// A value or a placeholder for text in a command discern gives, in single quotes, so that a shell leaves what it holds as written:
// $(...), a backtick, a " or a trailing \. A value that holds a ' but none of $ ` " \ goes in double quotes, which bash and
// PowerShell alike read as written; in any other a ' closes the quotes, is given as \', and opens them again.
const sq = s => { s = String(s); return s.includes("'") && !/[$`"\\]/.test(s) ? `"${s}"` : `'${s.replace(/'/g, `'\\''`)}'`; };
// News names who it came from, and a record of the user's own reply names who it went to, when they're in PEOPLE.md. A calendar's Comments count for no one.
function commentCmd(ids, c, text, ack, done) {
  const whom = !c.who || c.author === AUTHOR.cal ? '' : ack ? ` --sender ${sq(c.who)}` : ` --reply-to ${sq(c.who)}`;
  return `discern comment ${oneOf(ids)} --author ${c.author}${ack ? ' --to-acknowledge' : ''}${done ? ' --suggests done' : ''}${whom} ${sq(text)}`;
}
// The command that applies news changing one of an Item's fields, with a Comment for the user to acknowledge.
function changeCmd(ids, c, field, to) {
  const whom = !c.who || c.author === AUTHOR.cal ? '' : ` --sender ${sq(c.who)}`;
  return `discern change ${oneOf(ids)} --author ${c.author}${whom} --field ${field || '<due-date, due-time, status, waiting-on or people-involved>'} --to ${sq(to || '<the new value>')} '<why, in a sentence>'`;
}
const NEWS = '<the news, in a sentence>';

function actionFor(res, pass, c, meetings) {
  const id = res.ids && res.ids.length ? res.ids.join(', ') : '';
  const ask = pass === 'ask', onIds = res.ids || [], mtgs = onIds.filter(x => meetings.has(x)), others = onIds.filter(x => !meetings.has(x)), onMeeting = mtgs.length && !others.length;
  // A Meeting's time, status and end aren't a feed's to change, so news is put to each kind in its own way.
  const onMtgs = m => `${FOR_MEETING} about ${mtgs.join(', ')} is assessed as ${m.task}`;
  const news = [];
  if (others.length) news.push(`a new Due date, status or person is a change: ${changeCmd(others, c)}; news that it is finished: ${commentCmd(others, c, NEWS, true, true)}; other news, such as an answer, is a Comment to acknowledge: ${commentCmd(others, c, NEWS, true)}`);
  if (mtgs.length) { const m = meetingRule(mtgs, meetings); news.push(onMtgs(m) + m.rest); }
  switch (res.outcome) {
    case 'drop': return 'drop';
    case 'new': return ask ? 'classify: ask, commitment or neither' : 'assess: capture it if actionable or FYI, otherwise ignore it';
    case 'ignored': return 'drop';
    case 'dismissed': return 'drop';
    case 'done': return ask ? 'drop' : `drop, unless it reopens the work: then capture it with "reopen": true and name ${id} in its description`;
    case 'archived': return ask ? 'drop' : `drop, unless it is ${FOR_MEETING}: then assess it as ${meetingRule(mtgs, meetings).task}`;
    case 'inbox': return ask ? 'drop' : `drop, unless it adds a date or an ask: then apply the date with ${changeCmd(others, c, 'due-date', '<YYYY-MM-DD>')} (and its time with --field due-time, when it has one), or tell the user of the ask: ${commentCmd(others, c, NEWS, true)}`;
    case 'open': return ask ? `comment: ${commentCmd(onIds, c, `You replied on ${dMon(c.when)}.`)}` : onMeeting ? meetingAction(onIds, meetings) : `drop, unless it brings news: ${news.join('; ')}`;
    case 'waiting': return ask ? `comment: ${commentCmd(onIds, c, `Chased ${firstName(c.who, '<who>')} on ${dMon(c.when)}.`)}`
      : `if it is from the person ${others.join(', ')} waits on, comment: ${commentCmd(others, c, `${firstName(c.who, '<their first name>')} replied on ${dMon(c.when)}: <what they said, in a sentence>`, true)}; otherwise, drop it unless it brings news: ${news.join('; ')}`;
    case 'related': return ask ? (res.waiting ? `drop: ${id} already waits on this chat` : 'classify: ask, commitment or neither') : `same topic as ${id}: ${news.join('; ')}; another topic: assess it as new`;
    case 'ambiguous': {
      if (ask) return 'classify: ask, commitment or neither';
      if (!mtgs.length) return `if it plainly continues one of ${id}, it is news on that item: a new Due date, status or person with ${changeCmd(res.ids, c)}, else a Comment to acknowledge; otherwise assess it as new and name ${id} in its description`;
      const onOther = others.length ? `if it plainly continues ${others.length > 1 ? `one of ${others.join(', ')}, it is news on that item` : `${others[0]}, it is news on it`}: a new Due date, status or person with ${changeCmd(others, c)}, else a Comment to acknowledge; ` : '';
      const m = meetingRule(mtgs, meetings);
      return `${onOther}${onMtgs(m)}: name ${id} in its description${m.rest}; otherwise assess it as new and name ${id} in its description`;
    }
    case 'reply': return `propose a Task "${res.title}" due ${res['due-date']}${res['due-time'] ? ' ' + res['due-time'] : ''}`;
    default: return 'assess';
  }
}

// The Format version a data folder records in DISCERNY.md, against this app's, and the message
// to give when they differ (null when they are the same).
function formatStanding(dir) {
  const f = path.join(dir, 'DISCERNY.md'), text = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
  const { folder, is, recorded } = C.folderFormat(text);
  const problem = is === 'same' ? null
    : is === 'unreadable' ? 'the data folder\'s DISCERNY.md has a format line that can\'t be read'
    : is === 'unsupported' ? `the data folder ${recorded ? `is in Format ${folder}` : 'records no Format in DISCERNY.md'}, older than the oldest this app can Upgrade (${C.OLDEST_FORMAT})`
    : `the data folder is in Format ${folder}, ${is} than this app's ${C.FORMAT}`;
  return { format: { folder, app: C.FORMAT, is }, problem };
}
// The Release that last upgraded folders older than the oldest Format this app can Upgrade.
const OLDEST_RELEASE = 'v0.4.0.11';
// What to do about a folder older than the oldest Format this app can Upgrade.
const unsupportedAdvice = () => `Upgrade it with Release ${OLDEST_RELEASE} first, then with this version. Tell the user, and do no work on the folder until then: ${OLDEST_RELEASE} is at https://github.com/StormSleeper/discerny-app/releases/tag/${OLDEST_RELEASE}`;
// What to do about a DISCERNY.md whose format line can't be read: the User puts it right, as no Upgrade can tell which Format the folder is in.
const unreadableAdvice = () => 'It should take the form <!-- format: <version> -->, with the folder\'s Format version in place of <version>. Tell the user to fix that line in DISCERNY.md, and do no work on the folder until then: don\'t upgrade it, and never edit DISCERNY.md yourself';
// Whether a folder is refused by every command, check and upgrade included: too old for any Upgrade from this app, or its Format can't be read.
const beyondUpgrade = (format) => format.is === 'unsupported' || format.is === 'unreadable';
// What to do about a folder in a newer Format than this app's, which no Upgrade can fix.
function newerAdvice(format) {
  return format.folder === 'next'
    ? 'An unreleased build of the app upgraded it, so no released app can read it. Tell the user to restore the backup the upgrade made beside the folder'
    : 'Tell the user to get the newer app from https://github.com/StormSleeper/discerny-app before working on this folder';
}
// Why a command refuses a data folder in another Format, and what to do about it (null when it is in this app's).
function formatRefusal(dir) {
  const { format, problem } = formatStanding(dir);
  if (!problem) return null;
  return `${problem}. ` + (format.is === 'older'
    ? 'Tell the user, and offer to upgrade it: they can ask you to "upgrade my Discerny folder", or run: discern upgrade'
    : format.is === 'unsupported' ? unsupportedAdvice() : format.is === 'unreadable' ? unreadableAdvice() : newerAdvice(format));
}
// Records a Format version in a data folder's DISCERNY.md, making the file if it is missing.
function recordFormat(dir, version) {
  const f = path.join(dir, 'DISCERNY.md'), t = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
  const comment = `<!-- format: ${version} -->`;
  fs.writeFileSync(f, !t ? `# Discerny data folder\n\n${comment}\n\nThis folder holds one person's Discerny data, a task tracker kept as Markdown files whose app lives at https://github.com/StormSleeper/discerny-app.\n`
    : /<!--\s*format:\s*\S+?\s*-->/.test(t) ? t.replace(/<!--\s*format:\s*\S+?\s*-->/, comment)
    : t.replace(/^(#.*\r?\n)?/, `$1\n${comment}\n`));
}

// ---------------------------------------------------------------- commands
const CMD = {};

CMD.connect = function () {
  const want = ARGS.slice(1).join(' ').trim();
  if (!want) {
    if (!DIR) fail(NOT_CONNECTED, 2);
    out({ folder: DIR, from: FROM, ok: isDataFolder(DIR) });
    return;
  }
  const d = path.resolve(want);
  if (!isDataFolder(d)) fail(notDataFolder(d, want));
  connectTo(d);
  const warnings = process.env.DISCERNY_DIR ? ['DISCERNY_DIR is set, and it overrides config.toml until it is unset'] : [];
  const { problem } = formatStanding(d);
  if (problem) warnings.push(problem);
  out({ connected: d, warnings });
};

CMD.new = function () {
  const want = ARGS.slice(1).join(' ').trim();
  if (!want) fail('usage: discern new <folder>   (makes a data folder from new_discerny_repo and connects to it)');
  const d = path.resolve(want);
  if (fs.existsSync(d) && fs.readdirSync(d).length) fail(`${d} is not empty: choose a new or empty folder, or run discern connect ${want} if it already holds Discerny data`);
  if (!isDataFolder(STARTER)) fail(`the starter folder ${STARTER} is missing`);
  fs.cpSync(STARTER, d, { recursive: true });
  recordFormat(d, C.FORMAT);
  connectTo(d);
  out({ created: d, connected: d });
};

CMD.state = function () {
  const name = ARGS[1];
  if (!name) fail('usage: discern state <feed>');
  const S = feeds(), D = defaults(S), b = S.blocks[name], tz = timezone(S);
  const warnings = [];
  if (!D || !val(D, 'timezone')) warnings.push('FEEDS.md has no "## defaults" block with a timezone; times are converted as UTC');
  let now = nowDate(), fixture = null;
  if (b && val(b, 'fixture')) {
    fixture = path.resolve(DIR, val(b, 'fixture'));
    const sc = path.join(fixture, 'scenario.json');
    if (!OPT.now && fs.existsSync(sc)) { const n = JSON.parse(fs.readFileSync(sc, 'utf8')).now; if (n) now = new Date(n); }
  }
  const P = people(), u = userRecord(P);
  const user = personView(u);
  const mgr = u && u.meta.manager ? P.find(p => p.name === u.meta.manager) : null;
  const prio = list(D, 'priority-people').map(id => P.find(p => p.meta.id === id) || { name: id, meta: {}, missing: true });
  if (mgr && !prio.includes(mgr)) prio.unshift(mgr);
  prio.filter(p => p.missing).forEach(p => warnings.push(`priority-people lists ${p.name}, which is not in PEOPLE.md`));
  // The keys that repeat a FEEDS.md setting are named as it is.
  const base = {
    feed: name, run_start: iso(now), timezone: tz, local_now: local(now, tz), fixture,
    'page-cap': +(val(b, 'page-cap') || val(D, 'page-cap') || 10),
    user, mention_terms: user ? [user.name.split(/\s+/)[0], ...user.handles] : [],
    'priority-people': prio.filter(p => !p.missing).map(p => ({ id: p.meta.id || null, name: p.name, emails: csv(p.meta.emails) })),
    'personal-domains': list(D, 'personal-domains'),
    'log-runs': /^true$/i.test(val(D, 'log-runs')), warnings,
  };
  if (!b) { out({ ...base, exists: false, next: `No "## ${name}" block yet. Ask the user how far back to start, then run: discern commit ${name} read-till-utc=<ISO time>` }); process.exit(2); }
  const settings = {};
  Object.keys(b.keys).forEach(k => { settings[k] = b.keys[k].list.length ? b.keys[k].list : b.keys[k].value; });
  const kind = isHorizon(b) ? 'horizon' : val(b, 'kind') || 'stream';
  const res = { ...base, exists: true, kind, settings };
  if (kind === 'horizon') {
    const w = horizonWindow(b, now);
    res.window = { after: iso(w.after), before: iso(w.before) };
    res.lookback = { after: val(b, 'last-run-utc') || iso(now.getTime() - DAY), before: iso(now) };
    out(res); return;
  }
  const gap = val(b, 'gap-utc');
  let from, windows, mode = 'normal';
  if (gap) {
    const [g1, g2] = gap.split('/').map(s => new Date(s.trim()));
    if (isNaN(g1) || isNaN(g2) || g2 <= g1) fail(`gap: ${gap} must be <ISO start>/<ISO end>`);
    from = g1; windows = dayWindows(g1.getTime(), g2.getTime()); mode = 'backfill';
  } else {
    const wm = val(b, 'read-till-utc');
    if (!wm) { out({ ...res, next: `"${name}" has no read-till-utc. Ask the user how far back to start, then run: discern commit ${name} read-till-utc=<ISO time>` }); process.exit(2); }
    from = new Date(new Date(wm).getTime() - parseDuration(val(b, 'overlap-duration') || 'PT0S')); windows = runWindows(b, now.getTime());
  }
  res.mode = mode; res.windows = windows; res.cutoff = iso(from);
  if (mode === 'normal' && val(b, 'waiting-min-age-duration') && val(b, 'waiting-max-age-duration')) {
    const after = Math.max(val(b, 'waiting-checked-till-utc') ? new Date(val(b, 'waiting-checked-till-utc')).getTime() : 0, now.getTime() - parseDuration(val(b, 'waiting-max-age-duration')));
    const before = now.getTime() - parseDuration(val(b, 'waiting-min-age-duration'));
    if (after < before) { res.ask_window = { after: iso(after), before: iso(before) }; res.ask_windows = dayWindows(after, before); }
  }
  out(res);
};

// Day-long windows from from to to, except the day from split (when given), which is cut into hours.
function dayWindows(from, to, split) {
  const windows = [];
  for (let t = from, end; t < to; t = end) {
    end = Math.min(to, t >= split && t < split + DAY ? t + HOUR : t < split ? Math.min(t + DAY, split) : t + DAY);
    windows.push({ after: iso(t), before: iso(end) });
  }
  return windows;
}
// The windows state hands a stream feed's Run that starts at now: from its Read-till less overlap, with the
// day a Run found too big in hours.
function runWindows(b, now) {
  const split = val(b, 'split-utc') ? Date.parse(val(b, 'split-utc')) : undefined;
  return dayWindows(Date.parse(val(b, 'read-till-utc')) - parseDuration(val(b, 'overlap-duration') || 'PT0S'), now, split);
}

CMD.who = function () {
  const q = ARGS.slice(1).join(' ');
  const p = findPerson(q);
  out(p ? { query: q, name: p.name, id: p.meta.id || null } : { query: q, name: null });
};

CMD.local = function () {
  const tz = timezone();
  const one = v => { const d = toInstant(v, OPT.zone); return { input: v, local: local(d, tz), date: local(d, tz).slice(0, 10), instant: iso(d) }; };
  if (ARGS[1]) { const a = ARGS.slice(1).join(' ').trim(); out(one(a.startsWith('{') ? JSON.parse(a) : a)); }
  else out(stdinJson().map(one));
};

CMD.match = function () {
  const items = stdinJson(), recs = loadIndex(), tz = timezone(), hours = C.workingHours(settings().values), P = people(), u = userRecord(P);
  refuseOldKeys('match', items, 'item');
  const at = local(nowDate(), tz), starts = ev => ev.meta.status !== 'cancelled' && realStart(ev) && C.evStart(ev) > at ? C.evStart(ev) : '';
  const meetings = new Map(eventsOf(CALENDAR_FILE, CALENDAR_ARCHIVE).filter(({ ev }) => ev.meta.kind === 'meeting').map(({ ev, f }) => [ev.id, f === CALENDAR_FILE ? starts(ev) : null]));
  const mine = new Set((u ? csv(u.meta.emails) : []).map(e => e.toLowerCase()));
  out(items.map((it, i) => {
    const scheme = String(it.scheme || '').toLowerCase(), pass = it.pass === 'ask' ? 'ask' : 'inbound';
    const sender = String(it.sender || '').toLowerCase();
    // On the ask pass the sender is always the user, so who comes from the recipient (when given) and from_user is not reported.
    const r = { key: it.key !== undefined ? it.key : i, scheme, pass };
    if (pass === 'ask') {
      const to = String(it.recipient || '').toLowerCase();
      if (to || it['recipient-name']) { const p = findPerson(to, P) || findPerson(it['recipient-name'], P); r.who = p ? p.name : null; }
    } else {
      // A calendar event the user organises is still theirs to prepare for, so only a message can be the user's own.
      const own = !!sender && mine.has(sender);
      if (scheme !== 'cal') r.from_user = own;
      if (!own && (sender || it['sender-name'])) { const p = findPerson(sender, P) || findPerson(it['sender-name'], P); r.who = p ? p.name : null; }
    }
    const c = { when: it.when ? local(toInstant(it.when), tz).slice(0, 10) : '', author: AUTHOR[scheme] };
    let res = null;
    if (scheme === 'mail') {
      const n = normSubject(it.subject);
      c.norm = n.subject; r.ref = 'mail|' + n.subject; r.refs = [r.ref];
      if (n.notice) r.notice = n.notice;
      if (it['meeting-date']) r.refs.push(calRef(it['meeting-date'], n.subject));
      const invite = String(it.invite || n.notice || '').toLowerCase().replace('canceled', 'cancelled');
      if (invite) res = needsReply(invite, it) ? { outcome: 'reply', ids: [], title: `Reply to ${r.who || it['sender-name']}: ${n.subject}`, ...dueFields(replyDue(it.when, it['meeting-start'], tz, hours)) } : { outcome: 'drop', ids: [] };
      else {
        res = matchMail(c, recs);
        if (!res && it['meeting-date']) res = matchExact(r.refs[1], recs);
      }
    } else if (scheme === 'teams') {
      if (!it.chat || !it.message) fail(`item ${r.key}: a teams item needs chat and message`);
      c.chatKey = chatKey(it.chat); c.message = String(it.message); r.ref = `teams|${c.chatKey}|${it.message}`; r.refs = [r.ref];
      if (it['meeting-date'] && it.subject) r.refs.push(calRef(it['meeting-date'], it.subject));
      res = matchTeams(c, recs) || (it['meeting-date'] && it.subject ? matchExact(r.refs[1], recs) : null);
    } else if (scheme === 'cal') {
      // Only for what comes from an event, such as the actions its transcript gives.
      if (!it.suffix) fail(`item ${r.key}: a cal item needs a suffix, such as transcript-1, as match is only for what comes from an event: the events themselves go to discern events <feed>`);
      const date = it.date || (it.start ? local(toInstant(it.start), tz).slice(0, 10) : '');
      if (!date || !it.subject) fail(`item ${r.key}: a cal item needs subject and date (or start)`);
      r.ref = calRef(date, it.subject, it.suffix); r.refs = [r.ref];
      res = matchExact(r.ref, recs);
    } else fail(`item ${r.key}: scheme must be mail, teams or cal`);
    res = res || { outcome: 'new', ids: [] };
    if (r.from_user) res = { outcome: 'drop', ids: [] };
    c.who = r.who;
    Object.assign(r, res); r.action = r.from_user ? "drop: the user's own message" : actionFor(res, pass, c, meetings);
    return r;
  }));
};

function itemLine(lines, id) { return lines.findIndex(l => new RegExp(`^- \\[( |x)\\] ${id} `).test(l)); }
// An Item's or Record's lines run on while they are indented, a Description's or Comment's indented empty lines among them.
function blockEnd(lines, i) { let j = i + 1; while (j < lines.length && /^ {2,}/.test(lines[j])) j++; return j; }
const RECORD_FILES = { P: 'PEOPLE.md', PRJ: 'PROJECTS.md', SYS: 'SYSTEMS.md' };
// Rewrites the sub-lines of one Item (in TASKS.md or INBOX.md) or Record in place, keeping its own line and every other
// line of the file as they are. change gets the parsed Item or Record, with its sub-lines' rank, and edits its subs;
// returning false leaves the file alone. With head, it may change the Item's or Person's own line too.
function editSubs(id, change, head) {
  const kind = id.split('-')[0], files = kind === 'T' ? ['TASKS.md', 'INBOX.md'] : [RECORD_FILES[kind]];
  if (kind === 'EV') {
    const cal = calendarFile(CALENDAR_FILE, C.CAL_HEAD), ev = liveEvent(id, cal);
    if (change(ev, C.ITEM_RANK) === false) return { file: cal.f, unchanged: true };
    saveCalendar(cal);
    return { file: cal.f };
  }
  if (!files[0]) fail(`${id} is not the ID of an Item, an Event, a Person, a Project or a System`);
  for (const f of files) {
    const t = read(f); if (!t) continue;
    const eol = eolOf(t), lines = t.split(/\r?\n/);
    const i = kind === 'T' ? itemLine(lines, id) : lines.findIndex(l => /^- /.test(l) && new RegExp(`[{;]\\s*id:\\s*${id}\\s*[;}]`).test(l));
    if (i < 0) continue;
    const j = blockEnd(lines, i), block = lines.slice(i, j).join('\n');
    const [x, rank] = kind === 'T' ? [C.parse(block).items[0], C.ITEM_RANK] : kind === 'P' ? [C.pParse(block).people[0], C.PERSON_RANK] : [C.eParse(block).ents[0], C.ENT_RANK];
    if (change(x, rank) === false) return { file: f, unchanged: true };
    lines.splice(i + 1, j - i - 1, ...x.subs.flatMap(b => C.serSub(b).split('\n')));
    if (head) lines[i] = kind === 'T' ? C.serItem({ ...x, subs: [] }) : C.pSerItem({ ...x, subs: [] });
    write(f, lines.join(eol));
    return { file: f };
  }
  fail(`${id} is not in ${files.join(' or ')}`);
}
// An Event in CALENDAR.md. One in the archive is over, as a done Item is, and no command changes it.
function liveEvent(id, cal = calendarFile(CALENDAR_FILE, C.CAL_HEAD)) {
  const e = cal.entries.find(x => x.ev.id === id);
  if (!e) fail(eventAt(id) ? `${id} is in ${CALENDAR_ARCHIVE}: no command changes an archived Event` : `${id} is not in ${CALENDAR_FILE}`);
  return e.ev;
}
const eventAt = id => eventsOf(CALENDAR_FILE, CALENDAR_ARCHIVE).some(({ ev }) => ev.id === id);
// Only a Meeting gets news from others. A Focus block or Personal Event is the user's own and never waits in the Inbox.
function checkMeeting(id, what) {
  if (liveEvent(id).meta.kind !== 'meeting') fail(`${id} is a Focus block or Personal Event, the user's own: only a Meeting ${what}`);
}
// News of a Meeting that takes none of the user's time is kept on it, with nothing to acknowledge.
const waits = x => x.meta['show-as'] !== 'free';
// Adds a feed key to an Item or Event, after its others, unless it already has it.
function addRef(id, ref) {
  return editSubs(id, (it, rank) => {
    if (it.subs.some(b => b.k === 'feed-key' && b.v.trim() === ref)) return false;
    C.placeSub(it, { k: 'feed-key', v: ref }, rank);
  });
}

// A Comment from a Skill or an Agent, stamped now in the user's time zone and appended after the item's other Comments.
// --to-acknowledge marks news from someone else, which waits in the Inbox until the user acknowledges it, and --suggests done
// news that an Item is finished, which the user can mark done from there.
function checkAuthor(author) {
  if (!/^[a-z]+$/.test(author)) fail(`--author must be one lowercase word: the Skill's (email, calendar, teams), or agent for a request from the agent queue`);
  if (author === 'user') fail('only the user writes Comments as user, in the UI: give your Skill\'s word, or agent');
}
// --sender says who the news is from, and --reply-to who a reply went to: each a name, address, handle or P-ID, and someone not in
// PEOPLE.md is left off rather than refused. A record of the user replying or chasing writes a reply event at once, for --reply-to, else for who it came from
// or is waiting on, as C.contactsOf has it.
const USERS_REPLY = /^(You replied|Chased)\b/;
CMD.comment = function () {
  const [, id, ...rest] = ARGS, text = rest.join(' ').replace(/\r\n?/g, '\n').trim(), author = OPT.author.trim();
  if (!id || !/^(T|EV|P|PRJ|SYS)-\d+$/.test(id) || !text || !author) fail('usage: discern comment <id> --author <word> [--to-acknowledge [--suggests done]] [--sender <person>] [--reply-to <person>] <text>');
  checkAuthor(author);
  if (OPT.suggests && (OPT.suggests !== 'done' || !OPT.ack || !/^T-/.test(id))) fail('--suggests takes only done, with --to-acknowledge, on an Item: news that it is finished, which the user marks done');
  if (OPT.ack && /^EV-/.test(id)) checkMeeting(id, 'has Comments to acknowledge');
  const at = local(nowDate(), timezone()), P = people(), sender = senderId(OPT.sender, P), fields = { ...(OPT.suggests ? { suggests: 'done' } : {}), ...(sender ? { sender } : {}) };
  let contacts = [], ack = OPT.ack;
  const res = editSubs(id, (x, rank) => { contacts = C.contactsOf(x); ack = ack && waits(x); C.addComment(x, { at, author, ack, text, fields }, rank); });
  // An Item still in the Inbox counts for nothing yet, and a Record's Comment never does.
  const counts = ['TASKS.md', CALENDAR_FILE].includes(res.file) && (OPT.replyTo !== null || USERS_REPLY.test(text)), to = counts && OPT.replyTo !== null ? senderId(OPT.replyTo, P) : '';
  const reply = !counts ? [] : to ? [to] : [...new Set(contacts.map(n => C.creditByName(P, n)).filter(Boolean))];
  if (reply.length) writeEvents(reply.map(person => ({ date: at.slice(0, 10), person, kind: 'reply', item: id })));
  out({ id, author, 'added-datetime': at, acknowledge: ack, ...fields, ...(reply.length ? { reply: reply.join(', ') } : {}), ...res });
};

// someone a command names: a name, address, handle or P-ID -> their P-ID, or '' for no one, or for the user, who never gets an event
function senderId(q, P) {
  const s = String(q || '').trim();
  if (!s) return '';
  const p = P.find(x => x.meta.id === s) || findPerson(s, P);
  return p ? C.creditById(P, p.meta.id) : '';
}
// Writes events to INTERACTIONS.md, keeping its line endings -> the lines written, one-per-Item kinds not repeating
function writeEvents(events) {
  const f = C.INTERACTIONS_FILE, was = read(f), eol = eolOf(was || '\n'), r = C.addInteractions(was.replace(/\r\n/g, '\n'), events);
  if (r.added.length) write(f, r.text.replace(/\n/g, eol));
  return r.added;
}

// An Agent working at the user's request records what the UI would have: linked when it adds someone to an Item or Event, done when it completes an Item.
CMD.interaction = function () {
  const id = ARGS[1], kind = OPT.kind, usage = 'usage: discern interaction <T-id or EV-id> --kind linked|done --person <person>';
  if (!id || !/^(T|EV)-\d+$/.test(id) || !OPT.person) fail(usage);
  if (kind !== 'linked' && kind !== 'done') fail(`--kind must be linked or done, not "${kind}": the others are written when the user accepts or acknowledges. ${usage}`);
  const event = /^EV-/.test(id);
  if (event && kind === 'done') fail(`done is only for an Item, not an Event, which is never finished. ${usage}`);
  if (event && !eventAt(id)) fail(`${id} is not in ${CALENDAR_FILE} or ${CALENDAR_ARCHIVE}`);
  if (itemAt(id, ['INBOX.md'])) fail(`${id} is still waiting in the Inbox, where nothing counts yet`);
  if (!event && !itemAt(id, ['TASKS.md', 'DONE.md'])) fail(`${id} is not in TASKS.md or DONE.md`);
  const P = people(), q = String(OPT.person).trim(), p = P.find(x => x.meta.id === q) || findPerson(q, P);
  if (!p) fail(`--person "${q}" is not in PEOPLE.md: a name, address, handle or P-ID of someone there`);
  const person = C.creditById(P, p.meta.id);
  if (!person) { out({ id, kind, recorded: false, why: `${p.name} is the user, who never gets an event` }); return; }
  const date = local(nowDate(), timezone()).slice(0, 10), added = writeEvents([{ date, person, kind, item: id }]);
  out(added.length ? { id, kind, person, date, recorded: true } : { id, kind, person, recorded: false, why: `${person} already has ${kind} on ${id}: there's one per Person per Item` });
};

// What's driving the scores, and how that compares with the user's own decisions, for them to tune SETTINGS.toml by or to ask an Agent about.
// It reads the files and writes nothing, and nothing leaves the machine.
const REPORT_PEOPLE = 10, REPORT_NEEDS_EACH = 5;
const byKind = (f) => Object.fromEntries(C.INTER_KINDS.map(k => [k, f(k)]));
// A decision's logged score and breakdown as numbers, or null without all of them: a No an Upgrade inferred has none.
function loggedBreakdown(e) {
  const num = (v) => /^\d+(\.\d+)?$/.test(v ?? '') ? Number(v) : NaN, score = num(e.fields.score), breakdown = byKind(k => num(e.fields[k]));
  return Number.isNaN(score) || Object.values(breakdown).some(Number.isNaN) ? null : { score, breakdown };
}
// The yes and promote decisions against the no and demote ones, using what each logged at that moment. Too few says so and gives no averages.
function compareDecisions(log) {
  const yes = [], no = [], leftOut = { start: 0, 'no-breakdown': 0 }, halves = new Set();
  log.filter(e => e.kind === 'decision').forEach(e => {
    if (e.decision === 'start') { leftOut.start++; return; }
    const side = ['yes', 'promote'].includes(e.decision) ? yes : ['no', 'demote'].includes(e.decision) ? no : null;
    if (!side) return;
    const logged = loggedBreakdown(e);
    if (!logged) { leftOut['no-breakdown']++; return; }
    side.push(logged);
    if (/^\d+$/.test(e.fields['half-life-days'] ?? '')) halves.add(Number(e.fields['half-life-days']));
  });
  const skipped = leftOut.start + leftOut['no-breakdown'] ? ` Left out: ${leftOut.start} start, ${leftOut['no-breakdown']} with no breakdown.` : '';
  const c = { enough: yes.length >= REPORT_NEEDS_EACH && no.length >= REPORT_NEEDS_EACH, 'needs-each': REPORT_NEEDS_EACH, 'left-out': leftOut };
  if (!c.enough) {
    c['yes-or-promote'] = { decisions: yes.length };
    c['no-or-demote'] = { decisions: no.length };
    c.says = `Too few decisions to compare: ${yes.length} yes or promote and ${no.length} no or demote, and it takes ${REPORT_NEEDS_EACH} of each.${skipped}`;
    return c;
  }
  const mean = (side, pick) => side.reduce((n, d) => n + pick(d), 0) / side.length;
  const summary = (side) => ({ decisions: side.length, score: C.tenths(mean(side, d => d.score)), breakdown: byKind(k => C.tenths(mean(side, d => d.breakdown[k]))) });
  const hi = summary(yes), lo = summary(no), gap = (x, y) => C.tenths(x - y);
  c['yes-or-promote'] = hi;
  c['no-or-demote'] = lo;
  c.difference = { score: gap(mean(yes, d => d.score), mean(no, d => d.score)), breakdown: byKind(k => gap(mean(yes, d => d.breakdown[k]), mean(no, d => d.breakdown[k]))) };
  c['half-life-days'] = [...halves].sort((x, y) => x - y);
  const most = C.INTER_KINDS.reduce((m, k) => Math.abs(c.difference.breakdown[k]) > Math.abs(c.difference.breakdown[m]) ? k : m);
  c.says = `An average score of ${hi.score} at a yes or promote against ${lo.score} at a no or demote.`
    + (c.difference.breakdown[most] ? ` ${most} differs most: ${hi.breakdown[most]} against ${lo.breakdown[most]}.` : '') + skipped;
  return c;
}
CMD.score = function () {
  if (!OPT.report) fail('usage: discern score --report [--exclude-inferred]');
  const set = settings(), { values } = set, P = people(), ids = C.priorityIds(read('FEEDS.md')), today = local(nowDate(), timezone()).slice(0, 10), text = read(C.INTERACTIONS_FILE);
  const log = C.interactionsOf(text), inferred = (e) => e.fields.inferred === 'yes', used = OPT.excludeInferred ? log.filter(e => !inferred(e)) : log;
  const scores = C.interactionScores(used, values, today), scoreable = new Set(P.filter(C.scoreable).map(p => p.meta.id));
  // what the scores are made of: an event, for someone who gets a score, with a date it can count from
  const event = (e) => C.INTER_KINDS.includes(e.kind) && C.realDay(e.date) && scoreable.has(e.person);
  const scored = P.filter(p => C.scoreable(p) && scores[p.meta.id]).map(p => ({ p, score: scores[p.meta.id] }));
  const sum = (k) => scored.reduce((n, s) => n + s.score.shares[k], 0), all = C.INTER_KINDS.reduce((n, k) => n + sum(k), 0);
  scored.sort((a, b) => Math.abs(b.score.total - a.score.total) > 1e-9 ? b.score.total - a.score.total : a.p.name.localeCompare(b.p.name));
  const comparison = compareDecisions(log);
  if (OPT.excludeInferred) comparison.note = "Each decision's breakdown is as logged at that moment, so it still holds any inferred events that counted then.";
  out({
    date: today,
    'exclude-inferred': OPT.excludeInferred,
    settings: { values, errors: set.errors.map(e => e.message), warnings: set.warnings.map(w => w.message) },
    'log-problems': C.checkInteractions(text).map(e => e.message),
    events: { counted: used.filter(event).length, inferred: log.filter(e => event(e) && inferred(e)).length },
    'scored-people': scored.length,
    kinds: byKind(k => ({ total: C.tenths(sum(k)), percent: all ? C.tenths(sum(k) / all * 100) : 0 })),
    people: scored.slice(0, REPORT_PEOPLE).map(({ p, score }) => ({
      id: p.meta.id, name: p.name, priority: C.priorityStatus(P, ids, p), score: C.tenths(score.total),
      breakdown: byKind(k => C.tenths(score.shares[k])), explanation: C.scoreExplanation(used, p.meta.id, values, today),
    })),
    comparison,
  });
};

// A Skill applies news that changes one of an Item's, a Meeting's or a Person's fields itself, with a Comment to acknowledge naming the field,
// its old value and its new one, so the user sees it in the Inbox and can Undo it. A Person's change gets a history line too.
// The fields are CHANGE_FIELDS; the rest are the user's own judgement and organising, and closing an Item stays the user's.
// A Meeting's times, status and response come from its calendar, through discern events.
// A change the Item or Person already has a Comment for, to the same value, is not applied again: a message read twice,
// or re-read after the user's Undo, changes nothing.
const CALENDARS_OWN = ['title', 'start-datetime', 'end-datetime', 'start-date', 'end-date', 'status', 'response', 'show-as'];
const USERS_OWN = ['urgency', 'priority', 'projects', 'tags', 'dependencies', 'type'];
// the field names of older Formats, which are not read, and what each one is now
const OLD_FIELDS = { who: 'waiting-on or people-involved', due: 'due-date or due-time', st: 'status', co: 'company', dept: 'department', mgr: 'manager', urg: 'urgency', p: 'priority',
  prj: 'projects', tg: 'tags', dep: 'dependencies', ty: 'type', done: 'done-date' };
CMD.change = function () {
  const [, id, ...rest] = ARGS, why = rest.join(' ').replace(/\r\n?/g, '\n').trim(), author = OPT.author.trim();
  if (!id || !why || !author || !OPT.field || OPT.to === null) fail('usage: discern change <id> --author <word> --field <field> --to <value> [--sender <person>] <why>');
  checkAuthor(author);
  const kind = id.split('-')[0], allowed = (C.CHANGE_FIELDS[kind] || []).filter(f => !C.CALENDAR_FIELDS.includes(f)), field = OPT.field;
  if (!/^(T|EV|P)-\d+$/.test(id)) fail(`${id} is not an Item, a Meeting or a Person: a Skill changes fields only on those. Give other news as a Comment: discern comment ${id} --author ${author} --to-acknowledge '<the news>'`);
  if (Object.hasOwn(OLD_FIELDS, field)) fail(`--field ${field} is an old name, not read: write ${OLD_FIELDS[field]}`);
  const done = `closing an Item stays the user's: tell them it is finished with discern comment ${id} --author ${author} --to-acknowledge --suggests done '<the news>'`;
  if (kind === 'T' && (field === 'done-date' || (field === 'status' && /^done$/i.test(OPT.to.trim())))) fail(done);
  if (kind === 'T' && field === 'raised-by') fail(`raised-by says who brought the Item, so a Skill gives it only on a new one. Someone new to it goes in people-involved: discern change ${id} --author ${author} --field people-involved --to '<their name>' '<why>'`);
  if (kind === 'T' && USERS_OWN.includes(field)) fail(`${field} is the user's own judgement: a Skill never changes it on an existing Item. On an Item it changes ${allowed.join(', ')}`);
  if (kind === 'EV' && CALENDARS_OWN.includes(field)) fail(`${field} comes from the calendar, which discern events keeps ${id} in step with: a Skill never changes it itself`);
  if (!allowed.includes(field)) fail(`on ${kind === 'T' ? 'an Item' : kind === 'EV' ? 'an Event' : 'a Person'} discern change takes --field ${allowed.join(', ')}, not ${field}`);
  let to = cleanMeta(OPT.to);
  const P = people(), names = new Set(P.map(p => p.name));
  // A change of the people on an Item or Meeting counts for whoever it names, not whoever brought the news.
  const ofPeople = kind !== 'P' && C.ITEM_PEOPLE.includes(field), adding = field === 'people-involved' ? [...new Set(csv(to))] : [];
  const sender = ofPeople ? '' : senderId(OPT.sender, P);
  if (field === 'due-date' && !/^\d{4}-\d{2}-\d{2}$/.test(to)) fail('--to for due-date must be YYYY-MM-DD; a time goes in due-time');
  if (field === 'due-date' && !C.realDay(to)) fail(`--to for due-date is "${to}", which is not a day in the calendar: write a real date as YYYY-MM-DD`);
  if (field === 'due-time' && to && !/^\d{2}:\d{2}$/.test(to)) fail('--to for due-time must be HH:MM, or "" to clear it');
  if (field === 'status') {
    to = to.toLowerCase();
    if (!['', 'waiting', 'in progress'].includes(to)) fail('--to for status must be waiting, in progress, or "" to clear it');
  }
  if (field === 'people-involved' && !adding.length) fail('--to for people-involved names who to add, and never takes anyone off: one name in PEOPLE.md, or several with commas between');
  adding.forEach(n => { if (!names.has(n)) fail(`--to for people-involved: "${n}" is not a name in PEOPLE.md exactly: propose someone new with discern propose first`); });
  if (field === 'waiting-on' && to && to !== C.NO_PERSON && !names.has(to)) fail(`--to for waiting-on must be one name in PEOPLE.md exactly, or ${C.NO_PERSON} when nobody knows yet: propose someone new with discern propose first`);
  if (field === 'manager' && to && !names.has(to)) fail(`--to for manager must be a name in PEOPLE.md exactly`);
  if (kind === 'T' && !itemAt(id, ['TASKS.md', 'INBOX.md']) && itemAt(id, ['DONE.md'])) fail(`${id} is done: a Skill never changes a done Item`);
  if (kind === 'EV') checkMeeting(id, 'has people a Skill adds');
  const tz = timezone(), at = local(nowDate(), tz), today = at.slice(0, 10);
  let from = '', skip = '', no = '', ack = true;
  const res = editSubs(id, (x, rank) => {
    from = x.meta[field] || ''; ack = waits(x);
    // People are only ever added, and each once: one a Comment added before, whom the User may have taken off since, stays off.
    if (adding.length) {
      const had = C.namesIn(x, field), before = C.commentsOf(x).map(C.fieldChange).filter(g => g && g.field === field).flatMap(C.addedNames);
      const on = C.union(had, C.namesIn(x, 'raised-by')), fresh = adding.filter(n => !on.includes(n) && !before.includes(n));
      if (!fresh.length) { skip = adding.every(n => on.includes(n)) ? `${adding.join(', ')} already on ${id}` : `${id} already has a Comment adding ${adding.filter(n => !on.includes(n)).join(', ')}: a change applies once`; return false; }
      to = [...had, ...fresh].join(', ');
    }
    if (from === to) { skip = `${field} is already ${to ? `"${to}"` : 'empty'}`; return false; }
    if (field === 'due-time' && to && !x.meta['due-date']) { no = `${id} has no due-date, so it can't take a due-time: change its due-date first`; return false; }
    if (field === 'status' && to === 'waiting' && !x.meta['waiting-on']) { no = `${id} doesn't say who it waits on: change its waiting-on first, to their name, or to ${C.NO_PERSON} when nobody knows yet`; return false; }
    if (field === 'waiting-on' && !to && x.meta.status === 'waiting') { no = `${id} is waiting, so it must say who on: name someone else, or change its status first`; return false; }
    if (!adding.length && C.commentsOf(x).some(c => { const g = C.fieldChange(c); return g && g.field === field && g.to === to; })) { skip = `${id} already has a Comment changing ${field} to ${to ? `"${to}"` : 'empty'}: a change applies once`; return false; }
    if (to) x.meta[field] = to; else delete x.meta[field];
    if (kind === 'P') { C.addHistory(x, today, field, from, to); x.meta['checked-date'] = today; }
    C.addComment(x, { at, author, ack, text: why, fields: { changed: field, from, to, ...(sender ? { sender } : {}) } }, rank);
  }, true);
  if (no) fail(no);
  out(skip ? { id, field, unchanged: true, why: skip, file: res.file } : { id, field, from, to, author, 'added-datetime': at, ...(ack ? {} : { acknowledge: false }), ...(sender ? { sender } : {}), file: res.file });
};
function itemAt(id, files) { return files.some(f => itemLine(read(f).split(/\r?\n/), id) >= 0); }

CMD.ref = function () {
  const [, id, ref] = ARGS;
  if (!id || !ref || !/^[a-z][a-z0-9-]*\|/i.test(ref)) fail('usage: discern ref <T-id or EV-id> <scheme|key...>');
  if (!/^(T|EV)-\d+$/.test(id)) fail(`${id} is not an Item or Event: only those carry feed keys`);
  out({ id, ref, ...addRef(id, ref) });
};

function listOf(v) { return [].concat(v === undefined || v === null ? [] : v).flatMap(x => String(x).split(',')).map(x => x.trim()).filter(Boolean); }
function cleanMeta(v) { return String(v).replace(/[\r\n]+/g, ' ').replace(/;/g, ',').replace(/[{}]/g, '').trim(); }
CMD.add = function () {
  const feed = ARGS[1], S = feeds();
  if (!feed) fail('name the feed the drafts come from: discern add <feed>, as its "## <feed>" block in FEEDS.md does');
  if (!S.blocks[feed] || feed === 'defaults') fail(`FEEDS.md has no "## ${feed}" block: name the feed as its block does`);
  const drafts = stdinJson(), tz = timezone(S), now = nowDate();
  refuseOldKeys('add', drafts, 'draft');
  const P = people(), names = new Set(P.map(p => p.name));
  const prjIds = new Set(C.eParse(read('PROJECTS.md')).ents.map(x => x.meta.id).filter(Boolean));
  // A Task about a Meeting comes from the Meeting's own thread, so a feed key only Meetings have is no duplicate.
  const recs = loadIndex().filter(r => !/^EV-/.test(r.id || '')), known = new Set(recs.map(r => r.ref.toLowerCase()));
  const errors = [], built = [], seen = new Set();
  drafts.forEach((d, i) => {
    const e = m => errors.push(`draft ${i} (${d.title || 'untitled'}): ${m}`);
    const title = String(d.title || '').replace(/[\r\n]+/g, ' ').replace(/[{}]/g, '').trim();
    const dueDate = d['due-date'] || '', dueTime = d['due-time'] || '';
    if (!title) e('title is empty');
    if (/^meeting$/i.test(d.type)) e('a Meeting is an Event, which comes from the calendar, through discern events, and is never added as an Item: attending or holding one needs nothing, and work for it is a Task');
    else if (!C.TYPES.includes(d.type)) e(`type must be one of ${C.TYPES.join(', ')}`);
    if (!C.URG_ORDER.includes(d.urgency)) e(`urgency must be one of ${C.URG_ORDER.join(', ')}`);
    if (!C.PRIORITIES.includes(d.priority)) e(`priority must be one of ${C.PRIORITIES.join(', ')}`);
    if (!C.PROPOSAL_INTERACTIONS.includes(d.interaction)) e(`interaction must be one of ${C.PROPOSAL_INTERACTIONS.join(', ')}: what it counts as, when the user accepts it, for whoever raised it`);
    if (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) e('due-date must be YYYY-MM-DD; a time goes in due-time');
    else if (dueDate && !C.realDay(dueDate)) e(notADay('due-date', dueDate));
    if (dueTime && !/^\d{2}:\d{2}$/.test(dueTime)) e('due-time must be HH:MM');
    if (dueTime && !dueDate) e('due-time goes only beside a due-date');
    if (d.status && !['waiting', 'in progress'].includes(d.status)) e('status must be waiting or in progress, or left out for to do');
    const raised = [...new Set(listOf(d['raised-by']))], involved = [...new Set(listOf(d['people-involved']))], waitingOn = String(d['waiting-on'] || '').trim();
    const named = (k, n) => { if (!names.has(n)) e(`${k}: "${n}" is not a name in PEOPLE.md: leave them out and name them in the description (AGENTS.md requires an exact match)`); };
    raised.forEach(n => named('raised-by', n)); involved.forEach(n => named('people-involved', n));
    if (waitingOn && waitingOn !== C.NO_PERSON) named('waiting-on', waitingOn);
    if (d.status === 'waiting' && !waitingOn) e(`waiting-on is required on a waiting item: the name of who owes the answer, or ${C.NO_PERSON} when nobody knows yet`);
    const prj = listOf(d.projects);
    prj.forEach(x => { if (!prjIds.has(x)) e(`projects: ${x} is not in PROJECTS.md`); });
    if (!d.origin) e('origin is required');
    const refs = [].concat(d['feed-keys'] || []).map(s => String(s).trim()).filter(Boolean);
    if (d.notes !== undefined) e('notes is retired: give the item one description, its lines joined with \\n');
    if (d.description !== undefined && typeof d.description !== 'string') e('description must be a string, its lines joined with \\n');
    if (!refs.length) e('at least one feed key is required, in feed-keys');
    refs.forEach(r => {
      if (!/^[a-z][a-z0-9-]*\|/i.test(r)) e(`feed key "${r}" must start with a scheme such as mail|`);
      if (isContainer(r) || /^calid\|/i.test(r)) return;
      const l = r.toLowerCase();
      if (known.has(l) && !(d.reopen && recs.some(x => x.ref.toLowerCase() === l && x.store === 'done'))) e(`feed key "${r}" is already in the folder: this item is a duplicate`);
      if (seen.has(l)) e(`feed key "${r}" appears twice in this batch`);
      seen.add(l);
    });
    // received-datetime is the message time, ISO with Z or an offset, or a local YYYY-MM-DD HH:MM in the user's time zone
    let received = d['received-datetime'] || '';
    const unreal = received && unrealReceived(received);
    if (unreal) e(unreal);
    else if (received && !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(received)) received = local(toInstant(received), tz);
    if (!received) {
      if (d.derived) received = local(now, tz);
      else e('give received-datetime (the message time, ISO with Z), or derived: true for an item made from a schedule');
    }
    const meta = { type: d.type, 'raised-by': raised.join(', ') || undefined, 'people-involved': involved.join(', ') || undefined, 'waiting-on': waitingOn || undefined, projects: prj.length ? prj.join(', ') : undefined,
      tags: listOf(d.tags).map(t => cleanMeta(t)).filter(Boolean).join(', ') || undefined,
      urgency: d.urgency, priority: d.priority, 'due-date': dueDate || undefined, 'due-time': dueTime || undefined, status: d.status || undefined,
      dependencies: listOf(d.dependencies).join(', ') || undefined, 'received-datetime': received, interaction: d.interaction, feed };
    Object.keys(meta).forEach(k => { if (meta[k] === undefined || meta[k] === '') delete meta[k]; else meta[k] = cleanMeta(meta[k]); });
    const x = { subs: [{ k: 'origin', v: String(d.origin || '').replace(/[\r\n]+/g, ' ') }] };
    if (typeof d.description === 'string') C.setDesc(x, d.description, C.ITEM_RANK);
    [].concat(d.links || []).forEach(l => x.subs.push({ k: 'link', v: typeof l === 'string' ? l : `[${l.label || 'link'}](${l.url})` }));
    refs.forEach(r => x.subs.push({ k: 'feed-key', v: r }));
    built.push({ title, meta, subs: x.subs });
  });
  if (errors.length) fail('nothing was written. ' + errors.join(' | '));
  if (!built.length) { out({ added: [] }); return; }
  if (OPT.dry) { out({ dry_run: true, would_add: built.map(b => C.serItem({ id: 'T-????', done: false, title: b.title, meta: b.meta, subs: b.subs })) }); return; }
  const { start, next } = raiseCounter(built.length);
  const added = built.map((b, k) => ({ id: 'T-' + String(start + k).padStart(4, '0'), ...b }));
  addToInbox(added.map(a => C.serItem({ id: a.id, done: false, title: a.title, meta: a.meta, subs: a.subs }).replace(/\n/g, eolOf(read('INBOX.md') || '\n'))), []);
  out({ added: added.map(a => ({ id: a.id, title: a.title, refs: a.subs.filter(s => s.k === 'feed-key').map(s => s.v) })), counter: next });
};

// Changes to records go to INBOX.md under "## Changes", for the user to answer Yes or No: a Relationship, someone involved in
// an Item or Meeting, a new person, a new email address for a person, or a Priority person. One the folder already has, already proposed, or said No to is
// skipped, not an error; a No to a Priority person only for pause-days in SETTINGS.toml.
const EMAIL = /^[^\s@,;{}]+@[^\s@,;{}]+\.[^\s@,;{}]+$/;
CMD.propose = function () {
  const feed = ARGS[1], S = feeds();
  if (!feed) fail('name the feed the Proposals come from: discern propose <feed>, as its "## <feed>" block in FEEDS.md does');
  if (!S.blocks[feed] || feed === 'defaults') fail(`FEEDS.md has no "## ${feed}" block: name the feed as its block does`);
  const rows = stdinJson(), tz = timezone(S), P = people();
  refuseOldKeys('propose', rows, 'proposal');
  const items = new Map(), itemOf = new Map();
  [['TASKS.md', 'open'], ['INBOX.md', 'inbox'], ['DONE.md', 'done']].forEach(([f, w]) => C.parse(read(f)).items.forEach(it => { if (!items.has(it.id)) { items.set(it.id, w); itemOf.set(it.id, it); } }));
  const evs = new Map(eventsOf(CALENDAR_FILE, CALENDAR_ARCHIVE).map(({ ev, f }) => [ev.id, { ev, f }])), isMeeting = id => evs.get(id).ev.meta.kind === 'meeting';
  // what takes someone new: an Item that isn't done, or a Meeting that isn't archived
  const takesPeople = id => evs.has(id) ? isMeeting(id) && evs.get(id).f === CALENDAR_FILE : items.has(id) && items.get(id) !== 'done';
  const TAKES = `an open or inbox item, or a Meeting in ${CALENDAR_FILE}`;
  const records = new Set([...P, ...C.eParse(read('PROJECTS.md')).ents, ...C.eParse(read('SYSTEMS.md')).ents].map(x => x.meta.id).filter(Boolean));
  const exists = id => items.has(id) || evs.has(id) || records.has(id);
  const rels = new Set(read('RELATIONSHIPS.md').replace(/\r/g, '').split('\n').map(l => C.REL_RE.exec(l)).filter(Boolean).map(m => [m[1], m[3]].sort().join('|')));
  const ignored = new Set(loadIndex().filter(r => r.store === 'ignored').map(r => r.ref.toLowerCase()));
  const pending = new Set(C.changesOf(C.parse(read('INBOX.md')).post).filter(c => c.type).map(c => c.type === 'relationship' ? [c.a, c.b].sort().join('|') : C.changeKey(c)));
  const prio = new Set(list(defaults(S), 'priority-people')), ignoredText = read('IGNORED.md'), today = local(nowDate(), tz).slice(0, 10);
  const known = new Map(P.flatMap(p => csv(p.meta.emails).map(e => [e.toLowerCase(), p])));
  const errors = [], built = [], skipped = [], batch = new Set();
  const one = s => String(s || '').replace(/[\r\n\u2028\u2029\u0085]+/g, ' ').trim();
  const meta = s => one(s).replace(/;/g, ',').replace(/[{}]/g, '');
  rows.forEach((r, i) => {
    const e = m => errors.push(`proposal ${i}: ${m}`), skip = why => skipped.push({ proposal: i, why });
    const why = one(r.why), f = [];
    if (!why) e('why is required: one line saying what the feed showed');
    let when = '';
    const ev = r['event-date'], got = r['received-datetime'];
    if (ev) { if (!/^\d{4}-\d{2}-\d{2}$/.test(ev)) e('event-date must be YYYY-MM-DD'); else if (!C.realDay(ev)) e(notADay('event-date', ev)); else when = `event-date: ${ev}`; }
    else if (got && unrealReceived(got)) e(unrealReceived(got));
    else if (got) when = `received-datetime: ${/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(got) ? got : local(toInstant(got), tz)}`;
    else e('give received-datetime (the message time, ISO with Z), or event-date for a horizon feed');
    const tail = [`feed: ${feed}`, when];
    let line, key;
    if (r.change === 'relationship') {
      const [a, b] = listOf(r.ids);
      if (!a || !b || listOf(r.ids).length !== 2) { e('ids must name the two ends, such as ["T-0007", "T-0032"]'); return; }
      [a, b].forEach(x => { if (!exists(x)) e(`${x} is not in the folder: add a new item first, then propose its Relationship with the ID add gave it`); });
      if (r.kind === 'books') { e('books is written by the calendar Run, from a PREP block in the calendar, and never proposed: leave kind out, so the two are related'); return; }
      const rl = C.relLine(a, b, r.kind);
      if (rl.err) { e(rl.err + ([a, b].some(x => /^(T|EV)-/.test(x)) && [a, b].some(x => /^P-/.test(x)) ? ' Propose it with "change": "involved", "item" and "person".' : '')); return; }
      const kind = C.REL_RE.exec(rl.line)[4], ev = [a, b].find(x => evs.has(x));
      if (kind === 'prepares' && ev && !isMeeting(ev)) { e(`${ev} is not a Meeting, and only a Meeting is prepared for: leave kind out, so the two are related`); return; }
      key = [a, b].sort().join('|');
      if (rels.has(key)) return skip(`${a} and ${b} are already related`);
      if (ignored.has(`rel|${a}|${b}`.toLowerCase()) || ignored.has(`rel|${b}|${a}`.toLowerCase())) return skip(`the user said no to relating ${a} and ${b}`);
      line = `- Relate ${a} and ${b} {${[`kind: ${kind}`, ...tail].join('; ')}}`;
    } else if (r.change === 'person' || r.change === 'email') {
      const addr = one(r.email);
      if (!EMAIL.test(addr)) { e(`email "${addr}" is not an email address`); return; }
      key = `person|${addr.toLowerCase()}`;
      const p = known.get(addr.toLowerCase());
      if (p) return skip(`${addr} is already ${p.name}'s (${p.meta.id})`);
      if (ignored.has(key)) return skip(`the user said no to ${addr}`);
      if (r.change === 'person') {
        const name = meta(r.name);
        if (!name) { e('name is required'); return; }
        const same = P.find(x => x.name.toLowerCase() === name.toLowerCase());
        if (same) { e(`${name} is already in PEOPLE.md as ${same.meta.id}: propose the address as a new email for them, with "change": "email" and "person": "${same.meta.id}"`); return; }
        const on = listOf(r.items);
        on.forEach(x => { if (!takesPeople(x)) e(`items: ${x} is not ${TAKES}`); });
        if (r.company) f.push(`company: ${meta(r.company)}`);
        if (r.title) f.push(`title: ${meta(r.title)}`);
        if (on.length) f.push(`items: ${on.join(', ')}`);
        line = `- New person ${name} {${[`email: ${addr}`, ...f, ...tail].join('; ')}}`;
      } else {
        const p2 = P.find(x => x.meta.id === r.person);
        if (!p2) { e(`person must be the P-id of someone in PEOPLE.md, not "${r.person || ''}"`); return; }
        line = `- Add email ${addr} to ${meta(p2.name)} (${p2.meta.id}) {${tail.join('; ')}}`;
      }
    } else if (r.change === 'involved') {
      const it = String(r.item || ''), p4 = P.find(x => x.meta.id === r.person);
      if (!takesPeople(it)) { e(`item must be ${TAKES}, not "${it}": add a new item first, then name it by the ID add gave it`); return; }
      if (!p4) { e(`person must be the P-id of someone in PEOPLE.md, not "${r.person || ''}"`); return; }
      if (p4.meta.id === C.USER_ID) { e(`${C.USER_ID} is the user, who is involved in every item`); return; }
      key = `rel|${it}|${p4.meta.id}`;
      if (C.peopleOn(itemOf.get(it) || evs.get(it).ev).includes(p4.name)) return skip(`${p4.name} (${p4.meta.id}) is already on ${it}`);
      if (ignored.has(key.toLowerCase()) || ignored.has(`rel|${p4.meta.id}|${it}`.toLowerCase())) return skip(`the user said no to ${p4.name} (${p4.meta.id}) on ${it}`);
      line = `- Add ${meta(p4.name)} (${p4.meta.id}) to the people involved in ${it} {${tail.join('; ')}}`;
    } else if (r.change === 'priority') {
      const p3 = P.find(x => x.meta.id === r.person);
      if (!p3) { e(`person must be the P-id of someone in PEOPLE.md, not "${r.person || ''}"`); return; }
      if (p3.meta.id === C.USER_ID) { e(`${C.USER_ID} is the user: only someone else can be a Priority person`); return; }
      key = `priority|${p3.meta.id}`;
      if (prio.has(p3.meta.id)) return skip(`${p3.name} (${p3.meta.id}) is already a Priority person`);
      const pause = settings().values.priority['pause-days'];
      if (C.priorityPaused(ignoredText, p3.meta.id, today, pause)) return skip(`the user said no to ${p3.name} (${p3.meta.id}) as a Priority person less than ${pause} day${pause === 1 ? '' : 's'} ago`);
      line = `- Make ${meta(p3.name)} (${p3.meta.id}) a Priority person {${tail.join('; ')}}`;
    } else { e('change must be relationship, involved, person, email or priority'); return; }
    if (pending.has(key)) return skip(`already proposed in the Inbox`);
    if (batch.has(key)) return skip(`appears twice in this batch`);
    batch.add(key);
    built.push([line, `  - why: ${why}`]);
  });
  if (errors.length) fail('nothing was written. ' + errors.join(' | '));
  const lines = built.map(b => b[0]);
  if (OPT.dry) { out({ dry_run: true, would_propose: lines, skipped }); return; }
  if (built.length) addToInbox([], built.flat());
  out({ proposed: lines, skipped });
};

// Raise the counter first, so an interrupted run leaves a gap, never a duplicate ID.
function raiseCounter(count) {
  let tasks = read('TASKS.md');
  if (!tasks.trim()) fail('TASKS.md is missing or empty');
  const maxId = t => C.parse(t).items.reduce((m, it) => Math.max(m, parseInt(it.id.slice(2), 10) + 1), 0);
  const start = Math.max(C.nextId(C.parse(tasks)), maxId(read('INBOX.md')), maxId(read('DONE.md')));
  const next = start + count, eol = eolOf(tasks);
  if (/<!-- next-id: \d+ -->/.test(tasks)) tasks = tasks.replace(/<!-- next-id: \d+ -->/, `<!-- next-id: ${next} -->`);
  else { const ls = tasks.split(/\r?\n/); ls.splice(1, 0, `<!-- next-id: ${next} -->`); tasks = ls.join(eol); }
  write('TASKS.md', tasks);
  return { start, next };
}

// ---------------------------------------------------------------- the calendar files
const CALENDAR_FILE = 'CALENDAR.md', CALENDAR_ARCHIVE = 'CALENDAR-ARCHIVE.md';
// One of them, each Event parsed from its own lines, so that only those that change are written again: { f, lines, eol, entries: [{ ev, at, end, was }] }
function calendarFile(f, head) {
  const t = read(f), lines = t.trim() ? t.split(/\r?\n/) : head.slice(), entries = [];
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  lines.forEach((l, at) => {
    if (!/^- EV-\d+ /.test(l)) return;
    // its lines run on while they are indented, past an empty one left in a Description
    let end = at + 1;
    for (let j = end; j < lines.length && (!lines[j] || /^ {2,}/.test(lines[j])); j++) if (lines[j]) end = j + 1;
    const ev = C.evParse(lines.slice(at, end).join('\n')).events[0];
    entries.push({ ev, at, end, was: C.evSerItem(ev) });
  });
  return { f, lines, eol: eolOf(t), entries };
}
// Writes the file with each changed Event's lines, without the entries in drop, and with the lines of add at its end.
// Nothing is written when nothing differs.
function saveCalendar(file, { drop = new Set(), add = [] } = {}) {
  const lines = file.lines.slice();
  let changed = add.length > 0;
  file.entries.slice().reverse().forEach(e => {
    const now = C.evSerItem(e.ev);
    if (!drop.has(e) && now === e.was) return;
    lines.splice(e.at, e.end - e.at, ...(drop.has(e) ? [] : now.split('\n')));
    changed = true;
  });
  if (!changed) return;
  // the first Event goes after an empty line, as in the starter files
  if (add.length && !file.entries.length) lines.push('');
  write(file.f, [...lines, ...add, ''].join(file.eol));
}
// The first day whose Events stay in CALENDAR.md: one whose last day is more than 30 days ago goes to the archive.
const KEPT_DAYS = 30;
function keptFrom(now, tz) { return new Date(Date.parse(local(now, tz).slice(0, 10)) - KEPT_DAYS * DAY).toISOString().slice(0, 10); }
// An Event whose start is no day in the calendar has no date, as on the page: it stays in CALENDAR.md, where check reports it.
const archivable = (ev, from) => { const d = C.evLastDay(ev); return realStart(ev) && C.realDay(d) && d < from; };
// Moves them, whatever their kind or status, and returns how many. The archive is written first, so a move cut short leaves an Event in
// both files and never in neither, and the next one clears that up: CALENDAR.md's copy is the one kept. Only the same Event is cleared, one with
// the same lines or the calendar's own ID in common. Another that has its ID stays, and check says so.
const calidsOf = ev => C.getSub(ev, 'feed-key').map(s => s.v.trim()).filter(k => k.startsWith('calid|'));
const sameEvent = (a, b) => a.id === b.id && (C.evSerItem(a) === C.evSerItem(b) || calidsOf(a).some(k => calidsOf(b).includes(k)));
function archiveEvents(now, tz) {
  const cal = calendarFile(CALENDAR_FILE, C.CAL_HEAD), arc = calendarFile(CALENDAR_ARCHIVE, C.CAL_ARCHIVE_HEAD), from = keptFrom(now, tz);
  const old = new Set(cal.entries.filter(e => archivable(e.ev, from)));
  saveCalendar(arc, { drop: new Set(arc.entries.filter(e => cal.entries.some(h => sameEvent(h.ev, e.ev)))), add: [...old].flatMap(e => cal.lines.slice(e.at, e.end)) });
  saveCalendar(cal, { drop: old });
  return old.size;
}

// ---------------------------------------------------------------- a horizon feed's window
const isHorizon = b => (val(b, 'kind') || (val(b, 'lookahead-duration') ? 'horizon' : 'stream')) === 'horizon';
// It opens at the last Run, no earlier than 30 days ago, so that what came and went since is still read, or now when there was none.
function horizonStart(b, now) {
  const last = Date.parse(val(b, 'last-run-utc'));
  return isNaN(last) ? now.getTime() : Math.min(now.getTime(), Math.max(last, now.getTime() - 30 * DAY));
}
function horizonWindow(b, now) {
  return { after: horizonStart(b, now), before: now.getTime() + parseDuration(val(b, 'lookahead-duration') || 'P14D') };
}
// Whether an Event starts in it. An all-day one has no zone, so it counts only when its day starts there both in the User's zone and in
// UTC, as a calendar may give it either way, and one left out of what was read must not look gone.
function startsIn(w, ev, tz) {
  const s = C.evStart(ev), at = t => t >= w.after && t < w.before;
  if (!realStart(ev)) return false;
  return at(wallToInstant(s.length > 10 ? s : s + ' 00:00', tz).getTime()) && (s.length > 10 || at(Date.parse(s)));
}

// ---------------------------------------------------------------- discern events
// exclude-subject is a list of regular expressions, tested without regard to case, so the (?i) one may start with is taken off
function excludePatterns(b) {
  return list(b, 'exclude-subject').map(p => {
    const m = /^\(\?([ims]+)\)/.exec(p);
    try { return new RegExp(m ? p.slice(m[0].length) : p, [...new Set('i' + (m ? m[1] : ''))].join('')); }
    catch (e) { fail(`exclude-subject in FEEDS.md ## ${b.name} has "${p}", which is not a regular expression: ask the user to correct it`); }
  });
}
// When an event is, as the Format's fields: { 'start-datetime', 'end-datetime' } in the user's zone, or { 'start-date', 'end-date' } for an
// all-day one, whose dates are taken as written. Its end is midnight after its last day, and end-date is left out when that is its first.
// A Personal Event is private, so no message quotes what it was given.
function eventTimes(row, i, tz) {
  const given = k => {
    const v = row[k], s = String((v && typeof v === 'object' ? v.dateTime : v) || '').trim();
    const ok = /^\d{4}-\d{2}-\d{2}([T ]([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(s) && C.realDay(s.slice(0, 10));
    if (!ok) fail(`event ${i}: ${k} must be {"dateTime": "YYYY-MM-DDTHH:MM:SS", "timeZone": <its zone>}, as the calendar gives it`);
    if (!row['all-day'] && (s.length === 10 || (typeof v !== 'object' && !/(Z|[+-]\d{2}:?\d{2})$/.test(s)))) fail(`event ${i}: ${k} needs a time and its time zone, or "all-day": true`);
    return s;
  };
  const start = given('start'), end = row.end ? given('end') : '';
  if (!row['all-day']) return { 'start-datetime': local(toInstant(row.start), tz), 'end-datetime': end && local(toInstant(row.end), tz) };
  const first = start.slice(0, 10), midnight = !/[T ]/.test(end) || /[T ]00:00/.test(end);
  const last = !end ? '' : midnight ? new Date(Date.parse(end.slice(0, 10)) - DAY).toISOString().slice(0, 10) : end.slice(0, 10);
  return { 'start-date': first, 'end-date': last > first ? last : '' };
}
const GONE = 'No longer in your calendar.', UNANSWERED = 'not responded';
const CANCELLED = /^\s*cancell?ed:\s*/i;
const EVENT_TIMES = ['start-datetime', 'start-date', 'end-datetime', 'end-date'];
const setOrDrop = (meta, k, v) => { if (v) meta[k] = v; else delete meta[k]; };

// A calendar Run sends every event it read, and this keeps CALENDAR.md in step with them: it works out each one's kind, adds the new ones,
// and gives those it has their time, title, status and response. An Event is found by its calid feed key, and by its cal key (its date and
// title) only while it has no calid, so two of one title on a day stay two. --whole-window says the whole window was read, so an Event of
// this feed that starts in it and wasn't sent has gone. Personal Events are private: they are counted, and never named in what this prints.
CMD.events = function () {
  const name = ARGS[1], S = feeds(), b = name && S.blocks[name], tz = timezone(S), now = nowDate(), at = local(now, tz);
  if (!name) fail('usage: discern events <feed> [--whole-window] --input \'[{"subject", "start", "end", "event-id", …}]\'');
  if (!b) fail(`FEEDS.md has no "## ${name}" block: run discern state ${name}`);
  if (!isHorizon(b)) fail(`${name} is not a horizon feed, so it has no events: its block has no lookahead-duration`);
  const rows = stdinJson(true);
  refuseOldKeys('events', rows, 'event');
  const exclude = excludePatterns(b), P = people(), u = userRecord(P), own = csv(u && u.meta.emails).map(a => a.toLowerCase());
  const leftOut = new Set([...C.ignoredOf(read('IGNORED.md')).map(g => g.key), ...dismissals().map(d => d.ref)].map(k => k.toLowerCase()));
  const cal = calendarFile(CALENDAR_FILE, C.CAL_HEAD), arc = calendarFile(CALENDAR_ARCHIVE, C.CAL_ARCHIVE_HEAD), kept = keptFrom(now, tz);
  const keys = ev => C.getSub(ev, 'feed-key').map(s => s.v.trim()), calids = calidsOf;
  const here = cal.entries.map(e => e.ev), added = [], returned = new Set(), seen = new Set();
  let next = C.evNextId(C.evParse(read(CALENDAR_FILE)), C.evParse(read(CALENDAR_ARCHIVE)));
  const res = { added: [], moved: [], cancelled: [], back: [], gone: [], to_read: [], changed: 0, unchanged: 0, excluded: 0, personal: { added: 0, changed: 0, gone: 0 },
    booked: [], prep_due: [], prep_unmatched: [] };
  const moves = []; // the Meetings that moved, { ev, from, to }, whose Prep tasks' due may follow

  const free = ev => ev.meta['show-as'] === 'free', isMeeting = ev => ev.meta.kind === 'meeting';
  // News from the calendar is a Comment, for the user to acknowledge on a Meeting that isn't free.
  const tell = (ev, text, fields, quiet) => C.addComment(ev, { at, author: AUTHOR.cal, ack: isMeeting(ev) && !free(ev) && !quiet, text, fields }, C.ITEM_RANK);
  // A Focus block, Personal Event or free Meeting never waits in the Inbox, whoever brings news of it. A Meeting the user declined never waits
  // as new, but news that it has moved or been cancelled does, as they may now want to go.
  const settle = ev => {
    if (!isMeeting(ev) || free(ev) || ev.meta.response === 'declined') delete ev.meta.acknowledged;
    C.commentsOf(ev).forEach(c => { if (!isMeeting(ev) || free(ev)) delete c.f.acknowledged; });
  };
  const addKeys = (ev, ...ks) => ks.forEach(k => { if (!keys(ev).some(x => x.toLowerCase() === k.toLowerCase())) C.placeSub(ev, { k: 'feed-key', v: k }, C.ITEM_RANK); });

  rows.forEach((row, i) => {
    if (!row || typeof row !== 'object') fail(`event ${i}: expected an object`);
    const calid = `calid|${String(row['event-id'] || '').replace(/\s+/g, ' ').trim()}`;
    if (calid === 'calid|') fail(`event ${i}: an event needs its event-id, which is how it is found again once it has moved`);
    if (row.response !== undefined && !C.EV_RESPONSES.includes(row.response)) fail(`event ${i}: response must be one of ${C.EV_RESPONSES.join(', ')}, or left out until the event has been read`);
    if (row.attendees !== undefined && !Array.isArray(row.attendees)) fail(`event ${i}: attendees must be a list of addresses`);
    let ev = here.find(x => calids(x).includes(calid));
    // Only its ID, and its response once read: it was sent in full already, in another call of this Run.
    if (Object.keys(row).every(k => k === 'event-id' || k === 'response')) {
      if (!ev) return;
      seen.add(ev);
      const before = C.evSerItem(ev);
      if (row.response && isMeeting(ev)) { ev.meta.response = row.response; settle(ev); }
      if (before === C.evSerItem(ev)) { if (isMeeting(ev) || ev.meta.kind === 'focus') res.unchanged++; } else res.changed++;
      return;
    }
    const subject = String(row.subject || '').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim(), title = subject.replace(CANCELLED, '') || '(no title)';
    const cancelled = !!row.cancelled || CANCELLED.test(subject), times = eventTimes(row, i, tz), start = times['start-datetime'] || times['start-date'];
    const key = calRef(start.slice(0, 10), title);
    if (!ev) ev = here.find(x => !calids(x).length && keys(x).some(k => k.toLowerCase() === key));
    if (ev) seen.add(ev);
    // These keep new Events out. One already in CALENDAR.md is kept in step like any other, or it would show a time that is no longer true.
    if (!ev && (exclude.some(re => re.test(subject) || re.test(title)) || leftOut.has(key) || leftOut.has(calid.toLowerCase()))) { res.excluded++; return; }
    // a row that says nothing of who is in it can't change an Event's kind
    const kindOf = x => x && !['organizer', 'is-organizer', 'attendees'].some(k => k in row) ? x.meta.kind : C.evKind({ ...row, subject: title }, own);
    const organises = row['is-organizer'] === true || (row['is-organizer'] !== false && own.includes(String(row.organizer || '').trim().toLowerCase()));
    // The organiser's address, which the calendar owns: the user's own when they organise it, and none to write when the row doesn't say.
    const organiser = row['is-organizer'] === true && own.length && !own.includes(String(row.organizer || '').trim().toLowerCase()) ? own[0]
      : 'organizer' in row ? String(row.organizer || '').trim().toLowerCase() : null;
    const setOrganiser = ev => { if (organiser !== null) setOrDrop(ev.meta, 'organiser-email', organiser); };

    // One in the archive comes back when it has moved to a later date; any other there is left as it is.
    if (!ev) {
      const old = arc.entries.find(e => calids(e.ev).includes(calid));
      if (old) {
        if (cancelled || archivable({ meta: times }, kept)) { if (kindOf(old.ev) !== 'personal') res.unchanged++; return; }
        ev = old.ev; returned.add(old); here.push(ev); added.push(ev); seen.add(ev);
      }
    }
    if (!ev) {
      if (cancelled) return;
      const kind = kindOf(null), p = kind === 'meeting' && (findPerson(row.organizer, P) || findPerson(row['organizer-name'], P));
      ev = { id: C.fmtEId('EV', next++), title, meta: { kind, status: 'scheduled' }, subs: [] };
      EVENT_TIMES.forEach(k => setOrDrop(ev.meta, k, times[k]));
      if (kind === 'meeting') {
        setOrDrop(ev.meta, 'response', organises ? 'accepted' : row.response);
        if (p && p !== u) ev.meta['people-involved'] = p.name;
        ev.meta.acknowledged = 'no';
      }
      if (row['show-as'] === 'free') ev.meta['show-as'] = 'free';
      setOrganiser(ev);
      ev.meta.feed = name;
      settle(ev);
      ev.subs.push({ k: 'origin', v: kind === 'meeting' ? `Calendar "${title}" organised by ${row['organizer-name'] || (p && p.name) || row.organizer || (organises && u ? u.name : 'unknown')}` : 'Calendar' });
      if (row['web-link']) ev.subs.push({ k: 'link', v: `[Outlook event](${row['web-link']})` });
      ev.subs.push({ k: 'feed-key', v: key }, { k: 'feed-key', v: calid });
      here.push(ev); added.push(ev); seen.add(ev);
      if (kind === 'personal') res.personal.added++; else res.added.push({ id: ev.id, title, kind, start });
      return;
    }

    const kind = kindOf(ev), x = ev.meta, before = C.evSerItem(ev), was = { kind: x.kind, start: C.evStart(ev), status: x.status, feed: x.feed, day: x['start-date'] };
    let into = ''; // the list in the output that names it
    addKeys(ev, calid);
    x.feed = name;
    if (cancelled) {
      // Outlook can show a cancelled event as free, or with no one left in it, so the rest stays as it was when the event was on.
      x.status = 'cancelled';
      if (was.status !== 'cancelled') { if (isMeeting(ev)) tell(ev, 'Found cancelled.'); into = 'cancelled'; }
    } else {
      ev.title = title; x.kind = kind; x.status = 'scheduled';
      addKeys(ev, key);
      if (kind === 'meeting') setOrDrop(x, 'response', organises ? 'accepted' : row.response || x.response); else delete x.response;
      if (row['show-as'] !== undefined) setOrDrop(x, 'show-as', row['show-as'] === 'free' ? 'free' : '');
      setOrganiser(ev);
      const isNew = kind === 'meeting' && was.kind !== 'meeting';
      if (isNew) { x.acknowledged = 'no'; into = 'added'; }
      // One that came with a date alone, before any calendar held it, is only given its time.
      const timed = !was.feed && was.day && times['start-datetime'] && start.startsWith(was.day);
      const old = { ...x }, moved = was.start !== start;
      EVENT_TIMES.forEach(k => { if (k.startsWith('start') || row.end || moved) setOrDrop(x, k, times[k]); });
      if (was.status === 'cancelled') {
        // One taken as gone was perhaps only moved out of the window, so until the user has acknowledged that it was gone, it never was.
        const said = C.commentsOf(ev).filter(c => c.v === GONE && c.f.author === AUTHOR.cal && C.toAck(c));
        if (said.length) ev.subs = ev.subs.filter(s => !said.includes(s));
        else { tell(ev, 'Back in your calendar.', undefined, isNew); into = into || 'back'; }
      }
      if (moved && !timed) {
        C.CALENDAR_FIELDS.filter(k => k.startsWith('start')).forEach(k => { if ((old[k] || '') !== (x[k] || '')) tell(ev, 'Moved in the calendar.', { changed: k, from: old[k] || '', to: x[k] || '' }, isNew); });
        into = into || 'moved';
        if (kind === 'meeting') moves.push({ ev, from: was.start, to: start });
      }
      settle(ev);
    }
    const changed = before !== C.evSerItem(ev) || [...returned].some(e => e.ev === ev);
    if (x.kind === 'personal') { if (changed) res.personal[into === 'cancelled' ? 'gone' : 'changed']++; }
    else if (!into) res[changed ? 'changed' : 'unchanged']++;
    else res[into].push({ id: ev.id, title: ev.title, ...(into === 'added' ? { kind, start } : into === 'moved' ? { from: was.start, to: start } : {}) });
  });

  if (OPT.wholeWindow) {
    const w = horizonWindow(b, now);
    cal.entries.map(e => e.ev).filter(ev => ev.meta.feed === name && ev.meta.status !== 'cancelled' && !seen.has(ev) && startsIn(w, ev, tz)).forEach(ev => {
      ev.meta.status = 'cancelled';
      if (isMeeting(ev)) tell(ev, GONE);
      // The Skill reads each Meeting by its event-id, and sends back any that is only on a later day.
      const id = isMeeting(ev) && calids(ev).at(-1);
      if (ev.meta.kind === 'personal') res.personal.gone++; else res.gone.push({ id: ev.id, title: ev.title, ...(id ? { 'event-id': id.slice(6) } : {}) });
    });
  }
  // Whether the user has answered takes a read of the event, so the Skill reads these, as many as it may, and sends their response. One they
  // hadn't answered when it was read is read again, after those never read.
  const soon = local(new Date(now.getTime() + 3 * DAY), tz);
  res.to_read = here.filter(ev => isMeeting(ev) && ev.meta.feed === name && ev.meta.status !== 'cancelled' && (ev.meta.response || UNANSWERED) === UNANSWERED && calids(ev).length && C.evStart(ev) >= at && C.evStart(ev) <= soon)
    .sort((p, q) => !!p.meta.response - !!q.meta.response || C.evStart(p).localeCompare(C.evStart(q)))
    .map(ev => ({ id: ev.id, 'event-id': calids(ev).at(-1).slice(6), start: C.evStart(ev) }));

  // The counter and the Events it counts are written together, and one back from the archive is in CALENDAR.md before it leaves there.
  if (added.length) {
    const n = cal.lines.findIndex(l => /<!-- next-id: \d+ -->/.test(l)), line = `<!-- next-id: ${next} -->`;
    if (n >= 0) cal.lines[n] = cal.lines[n].replace(/<!-- next-id: \d+ -->/, line);
    else { cal.lines.splice(1, 0, line); cal.entries.forEach(e => { e.at++; e.end++; }); }
  }
  saveCalendar(cal, { add: added.flatMap(ev => C.evSerItem(ev).split('\n')) });
  if (returned.size) saveCalendar(arc, { drop: returned });
  Object.assign(res, keepPrep([...here, ...arc.entries.filter(e => !returned.has(e)).map(e => e.ev)], seen, moves));
  out(res);
};

// A calendar Run keeps the Prep tasks in step, silently, with no Proposal and no Comment. A Prep task is an open Task in TASKS.md with a
// prep-estimate-duration; a done one is left alone. Its prep-booked-duration is the time of the Focus blocks titled PREP then its ID, in both
// calendar files, as C.bookedOf counts it, and each of those blocks books it with an `EV -> T {kind: books}` line, which the Run alone writes:
// one for a block that no longer counts goes, and one the user deleted comes back. Its due follows its Meeting's move while it is still
// the Meeting's old start. What this Run read of a PREP block that books nothing, as it names no open Task with an estimate, is reported.
// Once a Prep task is done, it gets no new books line, and those it has stay while their blocks still name it.
function keepPrep(evs, seen, moves) {
  const res = { booked: [], prep_due: [], prep_unmatched: [] };
  const t = read('TASKS.md'), eol = eolOf(t), lines = t.split(/\r?\n/), open = new Map(), done = new Set(C.parse(read('DONE.md')).items.map(it => it.id));
  lines.forEach((l, at) => {
    const it = /^- \[[ x]\] T-\d+ /.test(l) && C.parse(l).items[0];
    if (it) { if (it.done) done.add(it.id); else open.set(it.id, { it, at }); }
  });
  const prepTask = id => { const o = open.get(id); return o && C.durationMs(o.it.meta['prep-estimate-duration']) !== null ? o.it : null; };
  const changed = new Set();
  // the Prep tasks that prepare a moved Meeting
  const rels = C.rParse(read('RELATIONSHIPS.md')).rels;
  moves.forEach(({ ev, from, to }) => rels.filter(r => r.type === 'prepares' && r.b === ev.id).forEach(r => {
    const it = prepTask(r.a);
    if (!it || C.dueOf(it.meta) !== from) return;
    C.setDue(it.meta, to); changed.add(it.id);
    res.prep_due.push({ id: it.id, event: ev.id, from, to });
  }));
  // the blocks, each with the Prep task it books
  const want = new Map(), keepDone = new Map();
  evs.forEach(ev => {
    const id = C.prepBlockId(ev.title);
    if (!id || ev.meta.kind !== 'focus' || ev.meta.status === 'cancelled') return;
    const it = prepTask(id);
    if (it) { if (realStart(ev) && C.evStart(ev) >= C.receivedOf(it.meta)) want.set(ev.id, id); return; }
    if (done.has(id)) keepDone.set(ev.id, id);
    if (seen.has(ev)) res.prep_unmatched.push({ event: ev.id, title: ev.title, why: done.has(id) ? 'done' : open.has(id) ? 'no estimate' : 'unknown' });
  });
  res.prep_unmatched.sort((a, b) => a.event.localeCompare(b.event));
  const hours = C.workingHours(settings().values);
  open.forEach(({ it }) => {
    if (!prepTask(it.id)) return;
    const was = it.meta['prep-booked-duration'] || '', now = C.bookedOf(it, evs, hours);
    if (C.durationMs(was || 'PT0M') === C.durationMs(now)) return;
    it.meta['prep-booked-duration'] = now; changed.add(it.id);
    res.booked.push({ id: it.id, from: was || 'PT0M', to: now });
  });
  if (changed.size) {
    changed.forEach(id => { const o = open.get(id); lines[o.at] = C.serItem({ ...o.it, subs: [] }); });
    write('TASKS.md', lines.join(eol));
  }
  // RELATIONSHIPS.md: the books lines as they should be. A related line between a block and the Task it books gives way to the books line.
  const rt = read('RELATIONSHIPS.md'), rl = rt ? rt.split(/\r?\n/) : [...C.REL_HEAD], had = new Set(), other = new Set();
  const kept = rl.filter(l => {
    const m = C.REL_RE.exec(l); if (!m) return true;
    const kind = m[4].trim(), [ev, task] = /^EV-/.test(m[1]) ? [m[1], m[3]] : [m[3], m[1]];
    if (kind === 'books') { if ((want.get(ev) || keepDone.get(ev)) !== task || had.has(ev)) return false; had.add(ev); return true; }
    if (want.get(ev) === task) { if (kind === 'related') return false; other.add(ev); }
    return true;
  });
  const add = [...want].filter(([ev]) => !had.has(ev) && !other.has(ev)).sort((a, b) => a[0].localeCompare(b[0])).map(([ev, task]) => C.relLine(ev, task, 'books').line);
  if (kept.length === rl.length && !add.length) return res;
  let end = kept.length; while (end > 0 && !kept[end - 1].trim()) end--;
  write('RELATIONSHIPS.md', [...kept.slice(0, end), ...add, ...kept.slice(end)].join(rt ? eolOf(rt) : '\n') + (kept.length > end ? '' : rt ? eolOf(rt) : '\n'));
  return res;
}
CMD.meetings = () => fail('discern meetings is now discern events <feed>, which takes every event the calendar gave, not only the Meetings');

// ---------------------------------------------------------------- discern preptime
// Finds when the user could prepare for each coming Meeting, and writes nothing. A Prep task is offered sessions while its booked time is
// below its estimate and it prepares a Meeting in CALENDAR.md that starts after now and is neither cancelled nor declined. A session is 30
// minutes, starting on the hour or half hour, from now until its Meeting starts: within the working hours of a working day, or in a Focus
// block with nothing busy alongside, whatever the hour. Busy is every Event that isn't free, cancelled or declined, a Personal Event
// included: an all-day one all day, and a PREP block always, as its time is some Task's already. The Meetings choose in turn, earliest first,
// each taking its earliest sessions. A run of prep, the sessions and the PREP blocks in the calendar with less than a session between them,
// whichever tasks they are for, is never longer than RUN_MAX, so a session never adds to a run that long already.
// Each task comes with the Comment that suggests its sessions, for the caller to quote for its own shell, and changed: false when the newest
// suggestion by agent on the Task says the same already, so a second run adds a Comment only where the suggestion has moved.
// Personal Events are private: what this prints names Tasks and Meetings by ID alone. calendar_read says when a calendar feed last ran,
// in local time, and calendar_read_today whether that was today, since the slots are only as good as CALENDAR.md.
const SESSION = 30 * 6e4, RUN_MAX = 2 * HOUR;
const PREP_TITLE = /^\s*prep(?![a-z0-9])/i;
CMD.preptime = function () {
  const now = nowDate().getTime(), tz = timezone(), hours = C.workingHours(settings().values);
  const at = wall => wallToInstant(wall, tz).getTime(), nextDay = day => new Date(Date.parse(day) + DAY).toISOString().slice(0, 10);
  const evs = C.evParse(read(CALENDAR_FILE)).events.filter(realStart);
  // when an Event is, [start, end) in ms: an all-day one from the midnight its first day starts to the one its last day ends, and one with
  // no end time a session long
  const span = ev => {
    const s = C.evStart(ev), e = C.evEnd(ev);
    if (s.length === 10) return [at(s + ' 00:00'), at(nextDay(C.evLastDay(ev)) + ' 00:00')];
    const a = at(s);
    return [a, Math.max(a + SESSION, e.length > 10 ? at(e) : 0)];
  };
  const overlaps = (p, q) => p[0] < q[1] && q[0] < p[1];
  const counts = ev => ev.meta.status !== 'cancelled' && ev.meta['show-as'] !== 'free' && ev.meta.response !== 'declined';
  const plainFocus = ev => ev.meta.kind === 'focus' && !PREP_TITLE.test(ev.title);
  const busy = evs.filter(ev => counts(ev) && !plainFocus(ev)).map(span);
  const prepBlocks = evs.filter(ev => counts(ev) && ev.meta.kind === 'focus' && PREP_TITLE.test(ev.title)).map(span);
  // a timed Focus block is offered with nothing busy alongside, and is busy itself otherwise; an all-day one is neither
  const offered = [];
  evs.filter(ev => counts(ev) && plainFocus(ev) && C.evStart(ev).length > 10).forEach(ev => {
    const s = span(ev);
    (busy.some(b => overlaps(b, s)) ? busy : offered).push(s);
  });

  // the Prep tasks, each with the Meeting it prepares for
  const byId = new Map(evs.map(ev => [ev.id, ev])), rels = C.rParse(read('RELATIONSHIPS.md')).rels;
  const wanted = [], skipped = [];
  C.parse(read('TASKS.md')).items.filter(it => !it.done).forEach(it => {
    const estimate = C.durationMs(it.meta['prep-estimate-duration']);
    if (estimate === null) return;
    const meetings = rels.filter(r => r.type === 'prepares' && r.a === it.id).map(r => byId.get(r.b)).filter(ev => ev && ev.meta.kind === 'meeting')
      .map(ev => ({ ev, start: span(ev)[0] })).sort((p, q) => p.start - q.start);
    const coming = meetings.find(m => m.ev.meta.status !== 'cancelled' && m.ev.meta.response !== 'declined' && m.start > now), m = coming || meetings[0];
    const need = Math.ceil((estimate - (C.durationMs(it.meta['prep-booked-duration'] || 'PT0M') || 0)) / SESSION) * SESSION;
    const skip = why => skipped.push({ id: it.id, ...(m ? { meeting: m.ev.id } : {}), why });
    if (!m) return skip('no meeting');
    if (need <= 0) return skip('booked');
    if (!coming) return skip(m.ev.meta.status === 'cancelled' ? 'meeting cancelled' : m.ev.meta.response === 'declined' ? 'meeting declined' : 'meeting started');
    wanted.push({ it, id: it.id, meeting: m.ev.id, before: m.start, need });
  });
  wanted.sort((p, q) => p.before - q.before || p.id.localeCompare(q.id));
  skipped.sort((p, q) => p.id.localeCompare(q.id));

  // the open time: each working day's hours, from today to the last Meeting's day, and the Focus blocks offered
  const open = offered.slice(), last = wanted.length ? local(new Date(Math.max(...wanted.map(w => w.before))), tz).slice(0, 10) : '';
  for (let day = local(new Date(now), tz).slice(0, 10); last && day <= last; day = nextDay(day)) {
    if (!C.isWorkday(day, hours)) continue;
    const h = hours[new Date(day + 'T00:00:00Z').getUTCDay()];
    open.push([at(`${day} ${h.start}`), h.end === '24:00' ? at(nextDay(day) + ' 00:00') : at(`${day} ${h.end}`)]);
  }
  open.sort((p, q) => p[0] - q[0]);
  const merged = [];
  open.forEach(o => { const top = merged[merged.length - 1]; if (top && o[0] <= top[1]) top[1] = Math.max(top[1], o[1]); else merged.push(o.slice()); });
  // the sessions in it, from now on, that nothing busy overlaps
  const sessions = [];
  merged.forEach(([a, b]) => {
    const from = Math.max(a, now), wall = local(new Date(from), tz);
    let g = at(wall.slice(0, 14) + (wall.slice(14) < '30' ? '00' : '30'));
    while (g < from) g += SESSION;
    for (; g + SESSION <= b; g += SESSION) if (!busy.some(x => overlaps(x, [g, g + SESSION]))) sessions.push(g);
  });
  sessions.sort((p, q) => p - q);

  const taken = new Set();
  // how long the run of prep would be with a session at g: from the start of the first part to the end of the last
  const runWith = g => {
    const parts = prepBlocks.concat([...taken].map(x => [x, x + SESSION]));
    let a = g, b = g + SESSION, grew = true;
    while (grew) { grew = false; for (const p of parts) if (p[0] < b + SESSION && p[1] > a - SESSION && (p[0] < a || p[1] > b)) { a = Math.min(a, p[0]); b = Math.max(b, p[1]); grew = true; } }
    return b - a;
  };
  const wall = ms => local(new Date(ms), tz);
  const tasks = wanted.map(w => {
    const got = [];
    for (const g of sessions) {
      if (got.length * SESSION >= w.need || g + SESSION > w.before) break;
      if (taken.has(g) || runWith(g) > RUN_MAX) continue;
      taken.add(g); got.push(g);
    }
    const missing = w.need - got.length * SESSION, comment = prepComment(w.it, w.meeting, got.map(g => [wall(g), wall(g + SESSION)]), missing);
    return { id: w.id, meeting: w.meeting, need: C.durationOf(w.need), sessions: got.map(g => ({ start: wall(g), end: wall(g + SESSION) })), missing: C.durationOf(missing),
      comment, changed: lastSuggestion(w.it) !== comment };
  });
  // how fresh the calendar is: the newest last-run-utc of a horizon feed, local, or null for never read
  const S = feeds(), runs = Object.values(S.blocks).filter(b => b.name !== 'defaults' && isHorizon(b)).map(b => Date.parse(val(b, 'last-run-utc'))).filter(Number.isFinite);
  const calendarRead = runs.length ? local(new Date(Math.max(...runs)), tz) : null;
  out({ tasks, skipped, calendar_read: calendarRead, calendar_read_today: !!calendarRead && calendarRead.slice(0, 10) === local(new Date(now), tz).slice(0, 10) });
};
// The Comment suggesting a Prep task's sessions: PREP_FIRST, then a line for each run of its own sessions back to back, with the title the
// calendar Run reads as booking it, and how much is missing, if any. sessions are [start, end], local "YYYY-MM-DD HH:MM", in time order.
const PREP_FIRST = 'Suggested times to prepare, to book in your calendar with the title given:';
const WEEKDAY = 'Sun Mon Tue Wed Thu Fri Sat'.split(' ');
function prepComment(it, meeting, sessions, missing) {
  const runs = [];
  sessions.forEach(([s, e]) => { const top = runs[runs.length - 1]; if (top && top[1] === s) top[1] = e; else runs.push([s, e]); });
  const day = s => `${WEEKDAY[new Date(s.slice(0, 10) + 'T00:00:00Z').getUTCDay()]} ${dMon(s)}`;
  const span = ms => { const h = Math.floor(ms / HOUR), m = Math.round(ms % HOUR / 6e4), unit = (n, w) => n ? `${n} ${w}${n > 1 ? 's' : ''}` : '';
    return [unit(h, 'hour'), unit(m, 'minute')].filter(Boolean).join(' '); };
  return [PREP_FIRST, ...runs.map(([s, e]) => `${day(s)} ${s.slice(11)}-${e.slice(11)}, as PREP - ${it.id} ${it.title.trim()}`),
    ...(missing > 0 ? [`${span(missing)} short: there isn't enough free time before ${meeting}.`] : [])].join('\n');
}
// the text of the newest suggestion by agent on an Item, lines as the Comment's text has them, or null for none
function lastSuggestion(it) {
  const text = c => String(c.v || '').replace(/\r\n?/g, '\n').split('\n').map(l => l.trimEnd()).join('\n').trim();
  const mine = C.commentsOf(it).filter(c => (c.f || {}).author === 'agent' && text(c).split('\n')[0] === PREP_FIRST);
  return mine.length ? text(mine[mine.length - 1]) : null;
}

CMD.ignore = function () {
  const rows = stdinJson(), tz = timezone(), date = local(nowDate(), tz).slice(0, 10);
  refuseOldKeys('ignore', rows, 'row');
  const have = new Set(loadIndex().filter(r => r.store === 'ignored').map(r => r.ref.toLowerCase()));
  const lines = [], skipped = [];
  rows.forEach((r, i) => {
    const ref = String(r['feed-key'] || '').replace(/[\r\n]+/g, ' ').trim();
    if (!/^[a-z][a-z0-9-]*\|/i.test(ref)) fail(`row ${i}: feed-key must start with a scheme such as mail|`);
    if (isContainer(ref) && !r.container) fail(`row ${i}: ${ref} stands for a whole chat or thread; pass "container": true only when the whole of it is out of scope`);
    if (have.has(ref.toLowerCase())) { skipped.push(ref); return; }
    have.add(ref.toLowerCase());
    lines.push(C.ignoredLine(ref, date, String(r.reason || 'not actionable')));
  });
  if (lines.length) appendLines('IGNORED.md', lines, IGNORED_HEAD);
  out({ ignored: lines.length, skipped });
};

CMD.commit = function () {
  const name = ARGS[1];
  if (!name || ARGS.length < 3) fail('usage: discern commit <feed> key=value [key=value ...]   (key= with no value removes the line)');
  const pairs = ARGS.slice(2).map(a => { const i = a.indexOf('='); if (i < 1) fail(`${a} is not key=value`); return [a.slice(0, i), a.slice(i + 1)]; });
  pairs.forEach(([k]) => { if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(k)) fail(`${k} is not a FEEDS.md key: keys are lowercase words joined by hyphens${k.includes('_') ? `, such as ${k.toLowerCase().replace(/_/g, '-')}` : ''}`); });
  const olds = pairs.filter(([k]) => Object.hasOwn(OLD_FEED_KEYS, k)).map(([k]) => `${k} is an old name, not read: write ${OLD_FEED_KEYS[k]}`);
  if (olds.length) fail('nothing was written. A FEEDS.md key that holds a time ends in -utc, and one that holds a duration in -duration. ' + olds.join(' | '));
  let text = read('FEEDS.md');
  if (!text.trim()) text = '# Feeds\n';
  const eol = eolOf(text);
  let S = parseFeeds(text), lines = S.lines;
  // A Run's Read-till must stay where it was or be the end of one of the windows state handed it, so it can never
  // skip a day not yet read.
  const old = S.blocks[name], wm = (pairs.find(([k]) => k === 'read-till-utc') || [])[1], lr = (pairs.find(([k]) => k === 'last-run-utc') || [])[1];
  if (val(old, 'read-till-utc') && wm && lr) {
    const ends = runWindows(old, Date.parse(lr)).map(w => w.before);
    if (![val(old, 'read-till-utc'), ...ends].some(e => Date.parse(e) === Date.parse(wm))) fail(`read-till-utc ${wm} is not the end of a window this Run was given, so it could skip days not yet read. Send the end of the last window every pass finished, or the read-till-utc it has (${val(old, 'read-till-utc')}) if none was: ${ends.join(', ')}`);
  }
  if (!S.blocks[name]) {
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    lines.push('', `## ${name}`);
    S = parseFeeds(lines.join('\n')); lines = S.lines;
  }
  const changed = [];
  pairs.forEach(([k, v]) => {
    const b = parseFeeds(lines.join('\n')).blocks[name], e = b.keys[k];
    v = v.replace(/[\r\n]+/g, ' ').trim();
    if (e) {
      const drop = [e.line, ...e.listLines].sort((a, z) => z - a);
      if (!v) drop.forEach(n => lines.splice(n, 1));
      else { e.listLines.sort((a, z) => z - a).forEach(n => lines.splice(n, 1)); lines[e.line] = `- ${k}: ${v}`; }
    } else if (v) lines.splice(b.end + 1, 0, `- ${k}: ${v}`);
    changed.push(k);
  });
  // The day a Run found too big is read in hours until the Read-till is past it.
  const nb = parseFeeds(lines.join('\n')).blocks[name], split = nb.keys['split-utc'];
  if (split && Date.parse(val(nb, 'read-till-utc')) >= Date.parse(split.value) + DAY) { lines.splice(split.line, 1); changed.push('split-utc'); }
  write('FEEDS.md', lines.join(eol).replace(/(\r?\n)?$/, eol));
  const S2 = parseFeeds(lines.join('\n')), b = S2.blocks[name], res = { feed: name, changed, forgotten: forget(S2) };
  if (changed.includes('last-run-utc') && val(b, 'read-till-utc')) res.behind = behind(name, b);
  if (isHorizon(b) && changed.includes('last-run-utc') && val(b, 'last-run-utc')) res.archived = archiveEvents(nowDate(), timezone(S2));
  out(res);
};

// Drops each DISMISSED.md line whose feed can no longer read its message again: a stream feed once its
// Read-till less overlap is past the message, a horizon feed once the event's date is before the day its
// window starts. A line that names no feed waits for every stream feed, and for the horizon feed whose window starts first. Returns how many lines went.
function forget(S) {
  const text = read('DISMISSED.md'), all = dismissals(text);
  if (!all.length) return 0;
  const tz = timezone(S), now = nowDate(), startDay = t => local(new Date(t), tz).slice(0, 10);
  const horizonDay = startDay(Math.min(now.getTime(), ...Object.values(S.blocks).filter(b => b.name !== 'defaults' && isHorizon(b)).map(b => horizonStart(b, now))));
  const DUR = /^P(?=\d|T\d)(?:\d+W)?(?:\d+D)?(?:T(?:\d+H)?(?:\d+M)?(?:\d+S)?)?$/;
  const cursor = b => {
    const wm = Date.parse(val(b, 'read-till-utc')), ov = val(b, 'overlap-duration');
    return isNaN(wm) || (ov && !DUR.test(ov)) ? NaN : wm - (ov ? parseDuration(ov) : 0);
  };
  const streams = Object.values(S.blocks).filter(b => b.name !== 'defaults' && val(b, 'read-till-utc'));
  const gone = new Set(all.filter(({ fields: f }) => {
    // A message came in before it was dismissed, so the end of the day it was dismissed bounds a line with no time.
    // A time or day that is no real one is no bound, so a line with neither is kept.
    const at = isDateTime(f['received-datetime'] || '') ? wallToInstant(f['received-datetime'], tz).getTime()
      : C.realDay(f['dismissed-date'] || '') ? wallToInstant(f['dismissed-date'] + ' 23:59', tz).getTime() : NaN;
    const ev = C.realDay(f['event-date'] || '') ? f['event-date'] : '';
    const b = f.feed ? S.blocks[f.feed] : null;
    if (b && val(b, 'read-till-utc')) return cursor(b) > at;
    if (b) return !!ev && ev < startDay(horizonStart(b, now));
    return streams.length > 0 && streams.every(s => cursor(s) > at) && (!ev || ev < horizonDay);
  }).map(d => d.line));
  if (!gone.size) return 0;
  write('DISMISSED.md', text.split(/\r?\n/).filter((l, i) => !gone.has(i)).join(eolOf(text)));
  return gone.size;
}

// How far a stream feed is behind after a Run: the day-long windows of that Run still unread past its Read-till,
// or past its ask cursor in the ask window, whichever is more.
function behind(name, b) {
  const end = Date.parse(val(b, 'last-run-utc')), daysFrom = (a, z) => Math.max(0, Math.ceil((z - a) / DAY));
  let days = daysFrom(Date.parse(val(b, 'read-till-utc')), end);
  if (val(b, 'waiting-min-age-duration') && val(b, 'waiting-max-age-duration') && val(b, 'waiting-checked-till-utc')) {
    const asks = Math.max(Date.parse(val(b, 'waiting-checked-till-utc')), end - parseDuration(val(b, 'waiting-max-age-duration')));
    days = Math.max(days, daysFrom(asks, end - parseDuration(val(b, 'waiting-min-age-duration'))));
  }
  return { days, report: days ? `${name}: ${days} day${days > 1 ? 's' : ''} still to read, run again` : `${name}: caught up` };
}

CMD.log = function () {
  const text = readStdin().trim();
  if (!text) fail(OPT.input !== null ? 'expected the report in --input' : 'expected the report on stdin');
  const tz = timezone();
  appendLines('REFRESH-LOG.md', ['', `## ${local(nowDate(), tz)}`, '', text],
    '# Refresh log\n<!-- Append-only: one entry per feed-skill run, newest last. Written by tools/discern.mjs log. -->');
  out({ logged: true });
};

// The field names and line shapes of older Formats, which are not read: discern check reports any left as an error.
const OLD_ITEM_KEYS = { who: 'raised-by, people-involved and waiting-on', 'who-proposed': 'raised-by-proposed', ty: 'type', prj: 'projects', tg: 'tags', top: 'tags', urg: 'urgency', p: 'priority', due: 'due-date', st: 'status',
  dep: 'dependencies', done: 'done-date', asg: 'received-datetime', source: 'feed' };
const OLD_RECORD_KEYS = { co: 'company', dept: 'department', mgr: 'manager', ext: 'external', st: 'status', chk: 'checked-date', em: 'emails', handle: 'handles' };
const OLD_SUBS = { src: 'origin', ref: 'feed-key', 'source-key': 'feed-key', hist: 'history' };
// The old names a Migration this app still has renames, which discern upgrade fixes. Every other old name is older than the oldest Format
// this app Upgrades, so only a hand edit or an agent could have written it, and the new name is what to write.
const UPGRADED_NAMES = new Set(['who', 'who-proposed', 'source', 'source-key']);
function writeNew(old, now) { return UPGRADED_NAMES.has(old) ? `run discern upgrade, or write ${now}` : `write ${now}`; }
// FEEDS.md keys that held a time or a duration with no word for which, as SOURCES.md named them
const OLD_FEED_KEYS = { watermark: 'read-till-utc', 'waiting-checked-through': 'waiting-checked-till-utc', 'last-run': 'last-run-utc', split: 'split-utc', gap: 'gap-utc',
  overlap: 'overlap-duration', lookahead: 'lookahead-duration', 'waiting-min-age': 'waiting-min-age-duration', 'waiting-max-age': 'waiting-max-age-duration' };
const OLD_SHAPES = {
  'RELATIONSHIPS.md': [/^- \S+ (~|->) \S+ \| /, '- A ~ B {kind: related}'],
  'IGNORED.md': [/^(- )?[a-z][a-z0-9-]*\|.* \| \d{4}-\d{2}-\d{2}( \||$)/i, '- <feed key> {ignored-date: YYYY-MM-DD; reason: …}'],
  'ASK-AGENT.md': [/^- (T|P|PRJ|SYS)-\d+ \| \d{4}-\d{2}-\d{2}/, '- <ID> {requested-datetime: YYYY-MM-DD HH:MM}, the request on the lines below'],
  'ASK-AGENT-LOG.md': [/^- (actioned )?\d{4}-\d{2}-\d{2} \d{2}:\d{2} \| /, '- <ID> {requested-datetime: …; actioned-datetime: …}, with request: and result: sub-lines'],
};
CMD.check = function () {
  // a folder no Upgrade from this app can bring up to date: its refusal is the only error, as the rest would only say to upgrade it
  const standing = formatStanding(DIR);
  if (beyondUpgrade(standing.format)) { out({ ok: false, errors: [formatRefusal(DIR)], warnings: [], format: standing.format }); process.exit(1); }
  const errors = [], warnings = [], PREP_DURATIONS = ['prep-estimate-duration', 'prep-booked-duration'];
  const files = ['TASKS.md', 'INBOX.md', 'DONE.md', 'PEOPLE.md', 'PROJECTS.md', 'SYSTEMS.md', 'FEEDS.md', C.INTERACTIONS_FILE, CALENDAR_FILE, CALENDAR_ARCHIVE];
  files.forEach(f => { if (fs.existsSync(fp(f)) && !read(f).trim()) errors.push(`${f} is empty`); });
  const sets = { 'TASKS.md': C.parse(read('TASKS.md')), 'INBOX.md': C.parse(read('INBOX.md')), 'DONE.md': C.parse(read('DONE.md')) };
  const seen = {}, all = new Set();
  let max = 0;
  const oldKeys = (where, meta, old) => Object.keys(meta).filter(k => Object.hasOwn(old, k)).forEach(k => errors.push(`${where}: ${k} is the name an older Format gave ${old[k]}, and is not read: ${writeNew(k, old[k])}`));
  // a field's value that isn't one the Format allows
  const oneOf = (where, meta, k, allowed) => { if (meta[k] !== undefined && !allowed.includes(meta[k])) warnings.push(`${where}: ${k} is "${meta[k]}", not one of ${allowed.join(', ')}`); };
  Object.entries(sets).forEach(([f, m]) => m.items.forEach(it => {
    if (seen[it.id]) errors.push(`${it.id} appears in both ${seen[it.id]} and ${f}`);
    seen[it.id] = f; all.add(it.id); max = Math.max(max, parseInt(it.id.slice(2), 10));
    const where = `${f} ${it.id}`;
    oldKeys(where, it.meta, OLD_ITEM_KEYS);
    if (it.meta.type === 'meeting') errors.push(`${where}: type: meeting is how an older Format kept a meeting, which is now in ${CALENDAR_FILE}: run discern upgrade, or make it a task`);
    else oneOf(where, it.meta, 'type', C.TYPES); oneOf(where, it.meta, 'urgency', C.URG_ORDER); oneOf(where, it.meta, 'priority', C.PRIORITIES);
    oneOf(where, it.meta, 'status', ['waiting', 'in progress']);
    oneOf(where, it.meta, 'interaction', C.PROPOSAL_INTERACTIONS);
    // its dates: each in its shape, and a day in the calendar (2027-02-31 is in the shape but no day)
    [['due-date', 'YYYY-MM-DD', C.realDay], ['done-date', 'YYYY-MM-DD', C.realDay], ['received-date', 'YYYY-MM-DD', C.realDay], ['received-datetime', 'YYYY-MM-DD HH:MM', isDateTime]]
      .forEach(([k, shape, ok]) => { if (it.meta[k] !== undefined && !ok(it.meta[k])) errors.push(dateFault(where, k, it.meta[k], shape)); });
    if (it.meta['due-time'] && !it.meta['due-date']) warnings.push(`${where}: due-time goes only beside a due-date`);
    // a Prep task's two durations; the Event's fields don't belong here
    if (it.meta['organiser-email'] !== undefined) warnings.push(`${where}: organiser-email goes only on an Event`);
    if (it.meta.prep !== undefined) warnings.push(`${where}: prep goes only on a Meeting`);
    PREP_DURATIONS.forEach(k => { if (it.meta[k] !== undefined && C.durationMs(it.meta[k]) === null) errors.push(`${where}: ${k} "${it.meta[k]}" is not an ISO 8601 duration: write one such as PT30M, PT2H or PT7H30M`); });
    if (it.meta['prep-booked-duration'] !== undefined && it.meta['prep-estimate-duration'] === undefined) warnings.push(`${where}: prep-booked-duration without a prep-estimate-duration: only a Prep task has time booked`);
    subLines(f, it.id, it);
    C.getSub(it, 'feed-key').forEach(s => { if (!/^[a-z][a-z0-9-]*\|./i.test(s.v.trim())) errors.push(`${where}: feed key "${s.v}" has no scheme`); });
  }));
  // The Events. A personal one can be private, so a message names an Event by its ID and never quotes its title or its lines.
  const cal = { [CALENDAR_FILE]: C.evParse(read(CALENDAR_FILE)), [CALENDAR_ARCHIVE]: C.evParse(read(CALENDAR_ARCHIVE)) }, events = new Map();
  Object.entries(cal).forEach(([f, m]) => m.events.forEach(ev => {
    const had = events.get(ev.id), where = `${f} ${ev.id}`, x = ev.meta;
    if (had) errors.push(had.f === f ? `${f}: ${ev.id} is used twice` : `${ev.id} is in both ${had.f} and ${f}`);
    else events.set(ev.id, { f, kind: x.kind });
    [['kind', C.EV_KINDS], ['status', C.EV_STATUS]].forEach(([k, allowed]) => { if (!x[k]) errors.push(`${where} has no ${k}: give one of ${allowed.join(', ')}`); else oneOf(where, x, k, allowed); });
    oneOf(where, x, 'response', C.EV_RESPONSES); oneOf(where, x, 'show-as', ['free']); oneOf(where, x, 'acknowledged', ['no']);
    // the organiser's address, never quoted, as it may be a Personal Event's; a No to prep, only on a Meeting; an Item's fields
    if (x['organiser-email'] !== undefined && !EMAIL.test(x['organiser-email'])) warnings.push(`${where}: organiser-email is not an email address`);
    if (x.prep !== undefined) { if (x.kind !== 'meeting') warnings.push(`${where}: prep goes only on a Meeting`); else oneOf(where, x, 'prep', ['no']); }
    PREP_DURATIONS.forEach(k => { if (x[k] !== undefined) warnings.push(`${where}: ${k} goes only on an Item`); });
    const timed = x['start-datetime'] !== undefined;
    if (!C.evStart(ev)) errors.push(`${where} has no start-datetime or start-date`);
    else if (timed && x['start-date'] !== undefined) errors.push(`${where} has both start-datetime and start-date: an all-day event has only start-date`);
    const bad = ['start', 'end'].flatMap(k => [[`${k}-datetime`, 'YYYY-MM-DD HH:MM', isDateTime], [`${k}-date`, 'YYYY-MM-DD', C.realDay]]).filter(([k, , ok]) => x[k] && !ok(x[k]));
    bad.forEach(([k, shape]) => errors.push(dateFault(where, k, x[k], shape)));
    if (x[timed ? 'end-date' : 'end-datetime'] !== undefined) warnings.push(`${where} has ${timed ? 'start-datetime with end-date' : 'start-date with end-datetime'}: give both a time or neither`);
    else if (!bad.length && C.evEnd(ev) < C.evStart(ev).slice(0, C.evEnd(ev).length)) warnings.push(`${where} ends before it starts`);
    subLines(f, ev.id, ev);
    if (C.getSub(ev, 'feed-key').some(s => !/^[a-z][a-z0-9-]*\|./i.test(s.v.trim()))) errors.push(`${where} has a feed key with no scheme`);
  }));
  if (fs.existsSync(fp(CALENDAR_FILE)) || events.size) {
    const n = (/<!-- next-id: (\d+) -->/.exec(read(CALENDAR_FILE)) || [])[1], next = C.evNextId({ pre: [], events: cal[CALENDAR_FILE].events }, cal[CALENDAR_ARCHIVE]);
    if (!n) errors.push(`${CALENDAR_FILE} has no <!-- next-id: N --> counter`);
    else if (+n < next) errors.push(`${CALENDAR_FILE} next-id is ${n} but EV-${String(next - 1).padStart(4, '0')} exists: raise it to ${next}`);
  }
  // Sub-lines the parser doesn't know, such as a note: or my: line from before Descriptions and Comments, and Comments without their fields.
  function subLines(f, id, x) {
    const kind = String(id).split('-')[0];
    x.subs.filter(s => s.k === 'raw' && s.v.trim()).forEach(s => {
      const old = /^  - (src|ref|source-key|hist):/.exec(s.v);
      if (old) errors.push(`${f} ${id}: a ${old[1]}: line is the name an older Format gave ${OLD_SUBS[old[1]]}, and is not read: ${writeNew(old[1], OLD_SUBS[old[1]])}`);
      else warnings.push(`${f} ${id}: unrecognised line${kind === 'EV' ? '' : ` "${s.v.trim().slice(0, 60)}"`}`);
    });
    C.getSub(x, 'comment').forEach(c => {
      const at = c.f['added-datetime'], said = `${f} ${id}: a Comment (${kind === 'EV' ? `added ${at || 'with no time'}` : `"${c.v.split('\n')[0].slice(0, 40)}"`})`;
      if (!/^[a-z]+$/.test(c.f.author || '')) errors.push(`${said} has no author: give one lowercase word, such as user, email or agent`);
      if (at && !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(at)) errors.push(`${said} has added-datetime "${at}": write YYYY-MM-DD HH:MM`);
      if (c.f.acknowledged !== undefined && c.f.acknowledged !== 'no') errors.push(`${said} has acknowledged: ${c.f.acknowledged}: it is only ever no, and removed once acknowledged`);
      const g = C.fieldChange(c), old = kind === 'T' ? OLD_ITEM_KEYS : kind === 'EV' ? {} : OLD_RECORD_KEYS;
      if (g && Object.hasOwn(old, g.field)) errors.push(`${said} has changed: ${g.field}, the name an older Format gave ${old[g.field]}, which is not read: ${writeNew(g.field, old[g.field])}`);
      else if (g && !(C.CHANGE_FIELDS[kind] || []).includes(g.field)) warnings.push(`${said} has changed: ${g.field}, a field no Skill changes${C.CHANGE_FIELDS[kind] ? ` there: only ${C.CHANGE_FIELDS[kind].join(', ')}` : ''}`);
      if (c.f.suggests !== undefined && (c.f.suggests !== 'done' || kind !== 'T')) warnings.push(`${said} has suggests: ${c.f.suggests}: only an Item's Comment suggests, and only done`);
      if (c.f.sender !== undefined && !/^P-\d+$/.test(c.f.sender)) warnings.push(`${said} has sender: ${c.f.sender}: it is a Person's ID, P-####`);
      if (!c.v.trim()) warnings.push(`${said} has no text`);
    });
  }
  const P = people(), names = new Set(P.map(p => p.name)), pids = new Set();
  P.forEach(p => { oldKeys(`PEOPLE.md ${p.meta.id || p.name}`, p.meta, OLD_RECORD_KEYS);
    if (p.name.includes(',')) warnings.push(`PEOPLE.md ${p.meta.id || p.name}: the name "${p.name}" has a comma, so an Item can't name them: write it without one`);
    subLines('PEOPLE.md', p.meta.id || p.name, p); });
  const ents = {};
  ['PROJECTS.md', 'SYSTEMS.md'].forEach(f => (ents[f] = C.eParse(read(f)).ents).forEach(e => { oldKeys(`${f} ${e.meta.id || e.name}`, e.meta, OLD_RECORD_KEYS); subLines(f, e.meta.id || e.name, e); }));
  const counter = (/<!-- next-id: (\d+) -->/.exec(read('TASKS.md')) || [])[1];
  if (!counter) errors.push('TASKS.md has no <!-- next-id: N --> counter');
  else if (+counter <= max) errors.push(`TASKS.md next-id is ${counter} but T-${String(max).padStart(4, '0')} exists: raise it to ${max + 1}`);
  P.forEach(p => { const id = p.meta.id; if (id) { if (pids.has(id)) errors.push(`PEOPLE.md: ${id} is used twice`); pids.add(id); } });
  const prj = new Set(ents['PROJECTS.md'].map(e => e.meta.id).filter(id => /^PRJ-\d+$/.test(id || '')));
  const sys = new Set(ents['SYSTEMS.md'].map(e => e.meta.id).filter(id => /^SYS-\d+$/.test(id || '')));
  Object.entries(sets).forEach(([f, m]) => m.items.forEach(it => {
    csv(it.meta.projects).forEach(x => { if (!prj.has(x)) errors.push(`${f} ${it.id}: projects names ${x}, which is not in PROJECTS.md`); });
    if (f === 'DONE.md') return;
    C.ITEM_PEOPLE.forEach(k => C.namesIn(it, k).forEach(n => { if (!names.has(n)) warnings.push(`${f} ${it.id}: ${k} "${n}" is not a name in PEOPLE.md`); }));
    if (it.meta.status === 'waiting' && !it.meta['waiting-on']) errors.push(`${f} ${it.id}: it is waiting but has no waiting-on: give the name of who it waits on, or ${C.NO_PERSON}`);
  }));
  Object.entries(cal).forEach(([f, m]) => m.events.forEach(ev => {
    csv(ev.meta.projects).forEach(x => { if (!prj.has(x)) errors.push(`${f} ${ev.id}: projects names ${x}, which is not in PROJECTS.md`); });
    if (f === CALENDAR_FILE) csv(ev.meta['people-involved']).forEach(n => { if (!names.has(n)) warnings.push(`${f} ${ev.id}: people-involved "${n}" is not a name in PEOPLE.md`); });
  }));
  // Lines in the shapes of older Formats, in the files that hold one line (or entry) per thing
  Object.entries(OLD_SHAPES).forEach(([f, [re, now]]) => read(f).replace(/\r/g, '').split('\n').forEach(l => {
    if (re.test(l)) errors.push(`${f}: "${l.trim().slice(0, 60)}" is in the shape of an older Format, which is not read: write ${now}`);
  }));
  const exists = id => all.has(id) || events.has(id) || pids.has(id) || prj.has(id) || sys.has(id);
  // what is wrong with a Relationship of this kind between a and b, one of them an Event, or ''
  const eventRel = (a, b, kind) => {
    const ev = [a, b].find(id => events.has(id)), r = ev && C.relLine(a, b, kind);
    if (!ev || a === b) return '';
    if (r.err) return r.err;
    if (kind === 'books' && events.get(ev).kind !== 'focus') return `${ev} is not a Focus block, and only a Focus block books time.`;
    return kind === 'prepares' && events.get(ev).kind !== 'meeting' ? `${ev} is not a meeting, and only a meeting is prepared for.` : '';
  };
  // what is wrong with a books line, which the calendar Run writes: one at most from each Focus block, to an open or done task
  const booking = new Set(), booksWrong = (a, way, b) => {
    if (!(way === '->' && /^EV-/.test(a) && /^T-/.test(b))) return 'books goes from a Focus block to a task, EV-#### -> T-####';
    if (seen[b] === 'INBOX.md') return `${b} is in INBOX.md: only a task in TASKS.md or DONE.md is booked`;
    if (booking.has(a)) return `${a} books more than one task`;
    booking.add(a); return '';
  };
  const rels = new Set();
  read('RELATIONSHIPS.md').replace(/\r/g, '').split('\n').forEach(l => {
    const m = C.REL_RE.exec(l); if (!m) return;
    [m[1], m[3]].forEach(id => { if (!exists(id)) errors.push(`RELATIONSHIPS.md: ${id} does not exist (${l.trim()})`); });
    if (m[4] === 'involves') errors.push(`RELATIONSHIPS.md: "${l.trim()}" is a kind of an older Format, which is not read: run discern upgrade, or name the person in the Item's people-involved`);
    if (m[1] === m[3]) errors.push(`RELATIONSHIPS.md: self-link ${l.trim()}`);
    const wrong = eventRel(m[1], m[3], m[4]) || (m[4] === 'prepares' && !(/^T-/.test(m[1]) && /^EV-/.test(m[3])) ? 'prepares goes from a task to a meeting, T-#### -> EV-####' : '') || (m[4] === 'books' ? booksWrong(m[1], m[2], m[3]) : '');
    if (wrong) errors.push(`RELATIONSHIPS.md: ${l.trim()}: ${wrong}`);
    // a pair has one at most, whatever its kind
    const k = [m[1], m[3]].sort().join('~');
    if (rels.has(k)) errors.push(`RELATIONSHIPS.md: duplicate ${l.trim()}`); rels.add(k);
  });
  C.changesOf(sets['INBOX.md'].post).forEach(c => {
    if (c.type === 'relationship' && c.fields.kind === 'involves') { errors.push(`INBOX.md ${C.CHANGES_HEAD}: "${c.text}" proposes a kind of an older Format, which is not read: run discern upgrade, or write - Add <Name> (<P-id>) to the people involved in <T-id>`); return; }
    if (!c.type) warnings.push(`INBOX.md ${C.CHANGES_HEAD}: unrecognised line "${c.line.slice(0, 60)}"`);
    else if (c.type === 'relationship') {
      [c.a, c.b].forEach(id => { if (!exists(id)) warnings.push(`INBOX.md: the Relationship proposed in "${c.text}" names ${id}, which does not exist`); });
      const wrong = c.fields.kind === 'books' ? 'books is written by the calendar Run, never proposed' : eventRel(c.a, c.b, c.fields.kind);
      if (wrong) warnings.push(`INBOX.md: "${c.text}" can't be accepted: ${wrong}`);
    }
    else if (c.type === 'involved') {
      if (!pids.has(c.id)) warnings.push(`INBOX.md: "${c.text}" names ${c.id}, who is not in PEOPLE.md`);
      if (!all.has(c.item) && !events.has(c.item)) warnings.push(`INBOX.md: "${c.text}" names ${c.item}, which does not exist`);
    } else if ((c.type === 'email' || c.type === 'priority') && !pids.has(c.id)) warnings.push(`INBOX.md: "${c.text}" names ${c.id}, who is not in PEOPLE.md`);
    if (c.type && c.fields.source !== undefined) errors.push(`INBOX.md ${C.CHANGES_HEAD}: "${c.text.slice(0, 60)}" has source:, the name an older Format gave feed, and is not read: run discern upgrade, or write feed`);
  });
  dismissals().filter(d => d.fields.source !== undefined).forEach(d => errors.push(`DISMISSED.md: "${d.ref.slice(0, 60)}" has source:, the name an older Format gave feed, and is not read: run discern upgrade, or write feed`));
  if (fs.existsSync(fp('SOURCES.md'))) errors.push('SOURCES.md is the name an older Format gave FEEDS.md, and is not read: run discern upgrade');
  const S = feeds();
  if (!S.blocks.defaults) warnings.push('FEEDS.md has no "## defaults" block');
  else if (!val(S.blocks.defaults, 'timezone')) warnings.push('FEEDS.md defaults has no timezone');
  Object.values(S.blocks).forEach(b => Object.keys(b.keys).filter(k => k.includes('_')).forEach(k => errors.push(`FEEDS.md ## ${b.name}: ${k} is the name an older Format gave it, and is not read: write it with hyphens`)));
  Object.values(S.blocks).forEach(b => Object.keys(b.keys).filter(k => Object.hasOwn(OLD_FEED_KEYS, k)).forEach(k => errors.push(`FEEDS.md ## ${b.name}: ${k} is the name an older Format gave ${OLD_FEED_KEYS[k]}, and is not read: run discern upgrade, or write ${OLD_FEED_KEYS[k]}`)));
  C.checkInteractions(read(C.INTERACTIONS_FILE)).forEach(e => errors.push(e.message));
  const set = settings();
  set.errors.forEach(e => errors.push(e.message));
  set.warnings.forEach(w => warnings.push(w.message));
  const { format, problem } = standing;
  if (problem) errors.push(problem);
  out({ ok: !errors.length, errors, warnings, format, items: all.size, events: events.size, next_id: counter ? +counter : null });
  if (errors.length) process.exit(1);
};

// ---------------------------------------------------------------- the Upgrade (see migrations/README.md)
// The Migrations newer than a Format version, oldest first, with next last, and what each one holds.
function pendingMigrations(format) {
  const names = fs.existsSync(MIGRATIONS) ? fs.readdirSync(MIGRATIONS).filter(n => (n === 'next' || /^\d+(\.\d+)*$/.test(n)) && fs.statSync(path.join(MIGRATIONS, n)).isDirectory()) : [];
  return names.filter(n => C.versionCmp(n, format) > 0).sort(C.versionCmp).map(version => {
    const d = path.join(MIGRATIONS, version), ins = path.join(d, 'INSTRUCTIONS.md');
    let instructions = null;
    if (fs.existsSync(ins)) {
      const m = /^Optional:\s*(yes|no)\s*$/mi.exec(fs.readFileSync(ins, 'utf8'));
      if (!m) fail(`migrations/${version}/INSTRUCTIONS.md does not say at the top whether it is optional (Optional: yes, or Optional: no)`);
      instructions = m[1].toLowerCase() === 'yes' ? 'optional' : 'required';
    }
    return { version, script: fs.existsSync(path.join(d, 'migrate.mjs')), instructions };
  });
}
// Runs a Migration's script on the data folder: a preview, or the changes themselves with write.
function runMigration(version, write) {
  const r = spawnSync(process.execPath, [path.join(MIGRATIONS, version, 'migrate.mjs'), DIR, ...(write ? ['--write'] : [])], { encoding: 'utf8' });
  return { ok: r.status === 0, out: (r.stdout || '') + (r.stderr || '') };
}

CMD.upgrade = function () {
  const { format, problem } = formatStanding(DIR);
  // refused before any backup or write: no Migration this app holds starts from a folder this old, or one whose Format can't be read
  if (beyondUpgrade(format)) fail(formatRefusal(DIR), 2);
  if (format.is === 'newer') fail(`${problem}. ${newerAdvice(format)}`, 2);
  const pending = pendingMigrations(format.folder);
  if (format.is === 'same') { out({ folder: format.folder, app: format.app, pending, message: `the data folder is up to date: it is in Format ${format.app}, the same as this app` }); return; }
  if (OPT.done) {
    if (!pending.length || pending[0].version !== OPT.done) fail(`${OPT.done} is not the next pending Migration: ${pending.length ? pending[0].version + ' is' : 'none is pending'}`);
    recordFormat(DIR, OPT.done);
    out({ folder: format.folder, app: format.app, recorded: OPT.done, pending: pending.slice(1) });
    return;
  }
  if (!OPT.write) {
    out({ folder: format.folder, app: format.app, pending, preview: pending[0] && pending[0].script ? runMigration(pending[0].version, false).out : null });
    return;
  }
  if (!pending.length) { out({ folder: format.folder, app: format.app, pending, applied: [] }); return; }
  const backup = path.join(path.dirname(DIR), `${path.basename(DIR)}.backup-${format.folder}`);
  if (!fs.existsSync(backup)) fs.cpSync(DIR, backup, { recursive: true });
  const res = { folder: format.folder, app: format.app, backup, applied: [], declined: [] };
  for (const m of OPT.one ? pending.slice(0, 1) : pending) {
    const r = m.script ? runMigration(m.version, true) : { ok: true };
    if (!r.ok) fail(`migrations/${m.version}/migrate.mjs failed, so the Upgrade stopped with the folder recorded as Format ${res.applied.at(-1) || format.folder}. Its backup is ${backup}. It said: ${r.out.trim()}`);
    if (OPT.one && m.instructions) {
      out({ ...res, ran: m.version, next: `carry out migrations/${m.version}/INSTRUCTIONS.md with the user${m.instructions === 'optional' ? ' (they may decline it)' : ''}, then run: discern upgrade --done ${m.version}` });
      return;
    }
    if (m.instructions === 'required') {
      out({ ...res, stopped: m.version, next: `Migration ${m.version} needs judgement: carry out migrations/${m.version}/INSTRUCTIONS.md with the user, then run: discern upgrade --done ${m.version}` });
      process.exit(2);
    }
    recordFormat(DIR, m.version);
    res.applied.push(m.version);
    if (m.instructions === 'optional') res.declined.push(m.version);
  }
  out(res);
};

// Serves the UI and the data folder to it on 127.0.0.1 until it is stopped, so the page works in any
// browser and an Agent can open it. Prints {url, folder, problem} once listening. It starts with no usable
// folder too, when it can switch to one, and then serves no data files until it has one.
CMD.serve = function () {
  const send = (res, code, body, headers = {}) => {
    res.writeHead(code, { 'Content-Type': typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json', ...headers });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };
  // Only the files the page reads or writes, matched as written in the URL, so no name is ever resolved against the disk.
  const NAMES = new Set([...Object.values(C.FILES), ...C.WATCH]);
  // The files the page may read but the server never writes, each with the answer to a request to write it.
  const READ_ONLY = new Map([
    [C.SETTINGS_FILE, `${C.SETTINGS_FILE} is yours to edit by hand: Discerny never writes it`],
    ['DISCERNY.md', 'DISCERNY.md records the folder\'s Format: only an Upgrade changes it'],
  ]);
  const mtime = (f) => Math.floor(fs.statSync(f).mtimeMs);
  const MAX_PUT = 10 * 1024 * 1024;
  const bodyText = async (req) => { const chunks = []; let size = 0; for await (const c of req) { size += c.length; if (size <= 64e3) chunks.push(c); } return Buffer.concat(chunks).toString('utf8'); };
  // The folder being served, null when there is none, and the session the page must name so that a tab
  // still open on an earlier folder can't read or write this one. A new session each time a folder is opened.
  const open = { dir: null, session: null };
  const openFolder = (d) => { open.dir = d; open.session = d ? randomUUID() : null; };
  openFolder(SERVE_WITHOUT_FOLDER ? null : DIR);
  const fp = (f) => path.join(open.dir, f);
  // What stops the page using the folder: 'none', 'format', or undefined when nothing does.
  const problem = () => !open.dir ? 'none' : formatRefusal(open.dir) ? 'format' : undefined;
  const server = http.createServer(async (req, res) => {
    // A web page can reach 127.0.0.1 through DNS rebinding, but its requests then carry its own Host.
    const port = server.address().port;
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host)) return send(res, 403, 'forbidden');
    // A same-origin fetch always names the page's origin, so a PUT without it came from somewhere else.
    if (req.method === 'PUT' && ![`http://127.0.0.1:${port}`, `http://localhost:${port}`].includes(req.headers.origin)) return send(res, 403, 'forbidden');
    if (req.method === 'GET' && req.url === '/') return send(res, 200, fs.readFileSync(path.join(REPO, 'discerny.html'), 'utf8'), { 'Content-Type': 'text/html; charset=utf-8' });
    // The app's icons, whatever the folder's state: a strict name, so nothing outside icons/ can be reached.
    const icon = /^\/icons\/([a-z0-9-]+\.(png|ico))$/.exec(req.url);
    if (req.method === 'GET' && icon) {
      const f = path.join(REPO, 'icons', icon[1]);
      if (!fs.existsSync(f)) return send(res, 404, 'not found');
      res.writeHead(200, { 'Content-Type': icon[2] === 'png' ? 'image/png' : 'image/x-icon', 'Cache-Control': 'max-age=3600' });
      return res.end(fs.readFileSync(f));
    }
    // The UI's own scripts and stylesheet, whatever the folder's state, as the gate needs them too: a strict name, so
    // nothing outside ui/ can be reached. No max-age, so a new page never runs with old scripts.
    const ui = /^\/ui\/([a-z-]+\.(js|css))$/.exec(req.url);
    if (req.method === 'GET' && ui) {
      const f = path.join(REPO, 'ui', ui[1]);
      if (!fs.existsSync(f)) return send(res, 404, 'not found');
      return send(res, 200, fs.readFileSync(f, 'utf8'), { 'Content-Type': `text/${ui[2] === 'js' ? 'javascript' : 'css'}; charset=utf-8` });
    }
    // The web manifest, for installing the UI as an app; like the icons, it doesn't need a folder.
    if (req.method === 'GET' && req.url === '/manifest.webmanifest') return send(res, 200, fs.readFileSync(path.join(REPO, 'manifest.webmanifest'), 'utf8'), { 'Content-Type': 'application/manifest+json' });
    if (req.method === 'GET' && req.url === '/api/info') {
      return send(res, 200, { folder: open.dir, name: open.dir && path.basename(open.dir), version: C.VERSION, session: open.session, problem: problem(), canSwitch: CAN_SWITCH });
    }
    // Suggestions for Change folder: the connected folder and the Example beside the App folder, when each is a data folder.
    if (req.method === 'GET' && req.url === '/api/folders') {
      let mine = '';
      try { [mine] = connected(); } catch (e) { /* a config.toml edited into something unreadable suggests nothing */ }
      const found = [...new Set([mine, path.resolve(REPO, '..', 'discerny-example')])].filter(d => d && isDataFolder(d));
      return send(res, 200, found.map(d => ({ folder: d, name: path.basename(d) })));
    }
    if (req.method === 'PUT' && req.url === '/api/folder') {
      let want;
      try { want = JSON.parse(await bodyText(req)).path; } catch (e) { /* answered below */ }
      if (!CAN_SWITCH) return send(res, 409, `this server was started with ${FROM === '--dir' ? '--dir' : 'DISCERNY_DIR set'}, which overrides config.toml, so it can't switch folders: stop it, run discern connect <folder>, and start it again${FROM === 'DISCERNY_DIR' ? ' with DISCERNY_DIR unset' : ''}`);
      if (typeof want !== 'string' || !want.trim()) return send(res, 400, 'send {"path": "<folder>"} as JSON');
      const d = path.resolve(REPO, want.trim());
      if (!isDataFolder(d)) return send(res, 400, notDataFolder(d, want.trim()));
      const refusal = formatRefusal(d);
      if (refusal) return send(res, 409, refusal);
      try { connectTo(d); } catch (e) { return send(res, 409, e.message); }
      openFolder(d);
      return send(res, 200, { folder: d, name: path.basename(d) });
    }
    // While the folder can't be used, nothing in it is read or written but DISCERNY.md, which the page's Format gate reads.
    const stop = problem();
    if (stop === 'none') return send(res, 409, 'no data folder is open: choose one with Change folder');
    if (stop === 'format' && !(req.method === 'GET' && req.url === '/api/file/DISCERNY.md')) return send(res, 409, formatRefusal(open.dir));
    if (req.headers['x-discerny-session'] !== open.session) return send(res, 412, 'the server now serves another folder: reload the page');
    if (req.method === 'GET' && req.url === '/api/mtimes') return send(res, 200, Object.fromEntries([...NAMES].map(n => [n, fs.existsSync(fp(n)) ? mtime(fp(n)) : 0])));
    if (req.method === 'GET' && req.url === '/api/drafts') {
      const dr = fp('drafts');
      const names = fs.existsSync(dr) ? fs.readdirSync(dr, { withFileTypes: true }).filter(e => e.isFile() && /\.(md|txt)$/i.test(e.name)).map(e => e.name) : [];
      return send(res, 200, names.sort().map(n => ({ name: n, text: fs.readFileSync(path.join(dr, n), 'utf8'), mod: mtime(path.join(dr, n)) })));
    }
    const file = /^\/api\/file\/([^/]+)$/.exec(req.url);
    const readOnly = file && READ_ONLY.get(file[1]);
    if (!file || !(NAMES.has(file[1]) || readOnly)) return send(res, 404, 'not found');
    const f = fp(file[1]);
    if (req.method === 'GET') {
      if (!fs.existsSync(f)) return send(res, 404, 'not found');
      return send(res, 200, fs.readFileSync(f, 'utf8'), { 'X-Mtime': String(mtime(f)) });
    }
    if (readOnly) return send(res, 405, readOnly);
    if (req.method === 'PUT') {
      if (!/^text\/plain\s*(;|$)/i.test(req.headers['content-type'] || '')) return send(res, 415, 'send the file as text/plain');
      // The whole body is read even when it is too big, so the page gets the answer rather than a dropped connection.
      const chunks = [];
      let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size <= MAX_PUT) chunks.push(chunk); }
      if (size > MAX_PUT) return send(res, 413, `a file can be at most ${MAX_PUT} bytes`);
      const body = Buffer.concat(chunks).toString('utf8');
      // The page refuses to blank a file that has content, and so does the server.
      if (!body.trim() && fs.existsSync(f) && fs.readFileSync(f, 'utf8').trim()) return send(res, 400, 'refusing to write an empty file over one with content');
      const ifMtime = req.headers['if-mtime'];
      if (ifMtime !== undefined && Number(ifMtime) !== (fs.existsSync(f) ? mtime(f) : 0)) return send(res, 409, 'the file changed since it was read');
      const tmp = `${f}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, body);
      fs.renameSync(tmp, f);
      return send(res, 200, { mtime: mtime(f) });
    }
    send(res, 405, 'method not allowed');
  });
  server.listen(Number(OPT.port), '127.0.0.1', () => {
    process.stdout.write(JSON.stringify({ url: `http://127.0.0.1:${server.address().port}/`, folder: open.dir,
      problem: problem() === 'none' ? `${NOT_CONNECTED}; or open the page and use Change folder` : formatRefusal(open.dir) || undefined }) + '\n');
  });
};

const cmd = ARGS[0];
if (cmd === '--version' || cmd === 'version') {
  process.stdout.write((C.VERSION || 'unknown') + '\n');
  process.exit(0);
}
if (!cmd || !CMD[cmd]) {
  process.stdout.write('usage: node tools/discern.mjs <connect|new|state|match|who|local|add|propose|events|preptime|ignore|comment|change|interaction|score|ref|commit|log|check|upgrade|serve> [args] [--dir <folder>] [--now <ISO>]\nSee FEED-SKILLS.md for the commands feed skills use, and AGENTS.md for connect, new, serve, upgrade, interaction and score.\n');
  process.exit(cmd ? 1 : 0);
}
// serve starts with no usable folder when it can switch to one, so the page can offer Change folder.
const CAN_SWITCH = FROM !== '--dir' && FROM !== 'DISCERNY_DIR';
const SERVE_WITHOUT_FOLDER = cmd === 'serve' && CAN_SWITCH && !(DIR && isDataFolder(DIR));
if (cmd === 'serve' && !CAN_SWITCH && !isDataFolder(DIR)) fail(`${DIR} (from ${FROM}) has no TASKS.md, so it is not a Discerny data folder`, 2);
if (cmd !== 'connect' && cmd !== 'new' && !SERVE_WITHOUT_FOLDER) {
  if (!DIR) fail(NOT_CONNECTED, 2);
  if (!isDataFolder(DIR)) fail(`${DIR} (from ${FROM}) has no TASKS.md, so it is not a Discerny data folder`);
}
// A folder in another Format is refused before any command reads or writes it, except those that show or fix that.
// serve starts on one too, and its page shows the Format gate.
if (!['connect', 'new', 'check', 'upgrade', 'serve'].includes(cmd)) {
  const refusal = formatRefusal(DIR);
  if (refusal) fail(refusal, 2);
}
CMD[cmd]();
