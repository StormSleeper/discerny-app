// Meetings move out of the Items into a calendar file (see migrations/README.md).
//   node migrate.mjs <data folder>            previews the changes
//   node migrate.mjs <data folder> --write    makes them
// 1. Every Item of type meeting in TASKS.md, INBOX.md and DONE.md becomes an Event with an ID of its own, EV-####, in CALENDAR.md, or in
//    CALENDAR-ARCHIVE.md when its date is more than 30 days past. Its title, start, projects, Origin, Description, links, feed keys and Comments go
//    with it, and raised-by and waiting-on join its people-involved. A "Cancelled: " title becomes the status. A Comment on it says what its ID was.
//    It has no end, response or feed run behind it until the next calendar run fills them in, and nothing about it is to acknowledge but what already was.
//    One with no date can't be an Event, so it becomes a Task and keeps its ID. One whose ID is in two of those files makes one Event when the two are
//    the same, and when they differ the script stops before it writes anything.
// 2. Its sub-tasks become those of a new Task, "Prepare for <title>", which prepares the Event. That of a Meeting still in INBOX.md is a Proposal, with
//    its Relationship waiting under "## Changes". A done Meeting, or one whose sub-tasks are all done, gives a done Task. Its ID is above every Item ID
//    that any file names, so none is used again.
// 3. An Item that prepares a Meeting, by its feed key, prepares the Event. dependencies between a Meeting and an Item become a Relationship.
// 4. Every other line that names the Meeting names the Event: RELATIONSHIPS.md, ASK-AGENT.md and its log, IGNORED.md, INTERACTIONS.md, the changes
//    waiting in INBOX.md, and the files in drafts/ with any path to one. An ID in prose stays, and the Comment in 1 finds it.
// 5. In FEEDS.md a calendar feed looks at least 14 days ahead, and no longer excludes the subjects that make a focus block.
// A status, tag, priority or urgency has no place on an Event, so each Meeting that had one is listed.
// The calendar files are written first and the files the Meetings leave last, so one that was stopped part-way picks up where it was.
// DISCERN_NOW, as for the helper, gives the Migration's time in place of the clock's.
// It stands alone: it reads the Format as it was before this Migration, never the app's parser.
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2), WRITE = args.includes('--write'), DIR = args.find(a => a !== '--write');
if (!DIR || !fs.existsSync(path.join(DIR, 'TASKS.md'))) {
  console.error(`expected a Discerny data folder, holding TASKS.md, but got ${DIR || 'none'}`);
  process.exit(1);
}
const at = f => path.join(DIR, f), DAY = 86400000;
const CAL = 'CALENDAR.md', ARCHIVE = 'CALENDAR-ARCHIVE.md', TASKS = 'TASKS.md', INBOX = 'INBOX.md', DONE = 'DONE.md', RELS = 'RELATIONSHIPS.md', CHANGES = '## Changes';
const HEADS = {
  [CAL]: ['# Calendar',
    '<!-- What is in your calendar: meetings, focus blocks and personal events. The calendar owns each one\'s title, time, status and response,',
    '     and each calendar run writes them, so change those in the calendar itself. Yours to write: description, comments, links, people-involved',
    '     and projects. An event goes to CALENDAR-ARCHIVE.md 30 days after its date. -->',
    '<!-- next-id: 1 -->', '', ''],
  [ARCHIVE]: ['# Calendar archive',
    '<!-- Events moved here from CALENDAR.md 30 days after their date, written the same way. IDs are never used again,',
    '     so a new event\'s is above every one here as well as in CALENDAR.md. -->', '', ''],
  [DONE]: ['# Done', '', ''],
  [RELS]: ['# Relationships',
    '<!-- One line per Relationship, stored once (shown on both):',
    '     `- A ~ B {kind: related}` (symmetric) or `- A -> B {kind: <kind>}` (concerns, owns, uses, prepares).',
    '     Validate: both IDs exist, no duplicates, nothing related to itself.',
    '     `dependencies` on Items are separate. -->', '', ''],
};

// ---------------------------------------------------------------- the files, each as its lines, what it was, and what is done to it
const files = {};
const eolOf = text => (/\r\n/.test(text) ? '\r\n' : '\n');
function load(f) {
  if (files[f] || !fs.existsSync(at(f))) return files[f];
  const text = fs.readFileSync(at(f), 'utf8');
  return (files[f] = { text, eol: eolOf(text), lines: text.split(/\r?\n/), what: [] });
}
for (const f of fs.readdirSync(DIR)) if (/\.md$/i.test(f) && f !== 'DISCERNY.md' && fs.statSync(at(f)).isFile()) load(f);
function needed(f) {
  const x = files[f];
  if (x && x.text.trim()) return x;
  return (files[f] = { text: x ? x.text : null, eol: files[TASKS].eol, lines: [...HEADS[f]], what: ['is new'] });
}
const count = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const linesOf = f => (files[f] ? files[f].lines : []);
const lost = [], unseen = [], toCheck = [];

// ---------------------------------------------------------------- the Format
// the fields in a line's braces, each kept with its text, so one left alone is written back as it was
function fields(inner) {
  const parts = inner.split(';').filter(raw => raw.trim()).map(raw => { const i = raw.indexOf(':'); return { raw: raw.trim(), k: i < 0 ? '' : raw.slice(0, i).trim(), v: i < 0 ? '' : raw.slice(i + 1).trim() }; });
  const find = k => parts.findIndex(p => p.k === k);
  return {
    parts,
    get: k => (find(k) < 0 ? undefined : parts[find(k)].v),
    set(k, v, now = k) { const i = find(k), p = { raw: `${now}: ${v}`.trim(), k: now, v }; if (i >= 0) parts[i] = p; else parts.push(p); },
    drop(...ks) { for (const k of ks) while (find(k) >= 0) parts.splice(find(k), 1); },
    text: () => parts.map(p => p.raw).join('; '),
  };
}
// "Title {fields}" -> its two parts, the braces being read from the last " {"
function braces(s) {
  const i = s.lastIndexOf(' {');
  return i > -1 && s.endsWith('}') ? { title: s.slice(0, i), x: fields(s.slice(i + 2, -1)) } : { title: s, x: fields('') };
}
const written = (head, x) => head + (x.text() ? ` {${x.text()}}` : '');
const csv = s => String(s || '').split(',').map(x => x.trim()).filter(Boolean);
const idsIn = s => String(s || '').split(/[ ,]+/).filter(Boolean);
const num = id => parseInt(id.slice(id.lastIndexOf('-') + 1), 10);
const id4 = (p, n) => `${p}-${String(n).padStart(4, '0')}`;
const realDay = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && !isNaN(Date.parse(d + 'T00:00:00Z')) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
const realTime = t => /^([01]\d|2[0-3]):[0-5]\d$/.test(t || '');
const ENTRY = /^- (?:\[([ x])\] )?((?:T|EV)-\d+) (.*)$/;
// The entries of an Item or Event file: {id, done, title, x, from, to, subs}, lines from..to being its own, and subs its sub-lines, each with
// the lines that carry on from it. INBOX.md's end at its Changes.
function entriesIn(lines) {
  const out = [], end = lines.indexOf(CHANGES);
  let cur = null;
  (end < 0 ? lines : lines.slice(0, end)).forEach((l, i) => {
    const m = ENTRY.exec(l);
    if (m) { cur = { id: m[2], done: m[1] === 'x', ...braces(m[3]), from: i, to: i + 1 }; out.push(cur); }
    else if (cur && l.trim() && !/^\s/.test(l)) cur = null;
    else if (cur && l.trim()) cur.to = i + 1;
  });
  for (const e of out) {
    e.subs = [];
    for (const l of lines.slice(e.from + 1, e.to)) if (/^ {2}- /.test(l) || !e.subs.length) e.subs.push([l]); else e.subs[e.subs.length - 1].push(l);
  }
  return out;
}
const subValue = (e, k) => e.subs.map(s => new RegExp(`^  - ${k}: ?(.*)$`).exec(s[0])).filter(Boolean).map(m => m[1].trim());
const COMMENT = /^ {2}- comment: ?\{(.*)\}\s*$/, SUBTASK = /^ {2}- \[([ x])\] /;

// ---------------------------------------------------------------- the time, and FEEDS.md
// each feed's block: its keys' lines, values and lists
const blocks = [];
linesOf('FEEDS.md').forEach((l, i) => {
  const h = /^## (.+?)\s*$/.exec(l), b = blocks[blocks.length - 1];
  if (h) { blocks.push({ name: h[1], keys: {}, last: null }); return; }
  if (!b) return;
  const k = /^- ([A-Za-z0-9][A-Za-z0-9_-]*):\s?(.*)$/.exec(l), v = /^ {2,}- (.*)$/.exec(l);
  if (k) b.last = b.keys[k[1]] = { at: i, value: k[2].trim(), list: [] };
  else if (v && b.last) b.last.list.push({ at: i, value: v[1].trim() });
});
const valueOf = (b, k) => (b && b.keys[k] ? b.keys[k].value : '');
const horizons = blocks.filter(b => b.name !== 'defaults' && (valueOf(b, 'kind') || (valueOf(b, 'lookahead-duration') ? 'horizon' : 'stream')) === 'horizon');
// the calendar feed that a Meeting comes from: the only one, or the one whose runs give a Meeting its calid key
const FEED = horizons.length === 1 ? horizons[0].name : horizons.some(b => b.name === 'outlook-calendar') ? 'outlook-calendar' : '';
const NOW = (() => {
  const given = process.env.DISCERN_NOW ? new Date(process.env.DISCERN_NOW) : new Date();
  if (isNaN(given)) { console.error(`DISCERN_NOW must be an ISO date and time, but is "${process.env.DISCERN_NOW}"`); process.exit(1); }
  const fmt = zone => {
    const p = {};
    new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(given).forEach(x => { p[x.type] = x.value; });
    return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
  };
  try { return fmt(valueOf(blocks.find(b => b.name === 'defaults'), 'timezone') || undefined); } catch (e) { return fmt(undefined); }
})();
const CUTOFF = new Date(Date.parse(NOW.slice(0, 10) + 'T00:00:00Z') - 30 * DAY).toISOString().slice(0, 10);

// ---------------------------------------------------------------- 1. the Events
needed(CAL); needed(ARCHIVE);
const WAS = /^ {4}Was (T-\d+)\.$/;
// Every Event that was a Meeting: {ev, t: its old ID, title, start, keys}. One from a run that was stopped is read back from its Comment.
const events = [], evOf = new Map();
const addEvent = e => { events.push(e); evOf.set(e.t, e.ev); };
let evNext = 1;
const evUsed = new Set();
for (const f of [CAL, ARCHIVE]) {
  for (const l of linesOf(f)) { const m = /next-id:\s*(\d+)/.exec(l); if (m) evNext = Math.max(evNext, +m[1]); }
  for (const e of entriesIn(linesOf(f))) {
    evNext = Math.max(evNext, num(e.id) + 1);
    evUsed.add(num(e.id));
    const was = e.subs.filter(s => COMMENT.test(s[0]) && s.length === 2).map(s => WAS.exec(s[1])).find(Boolean);
    if (was) addEvent({ ev: e.id, t: was[1], title: e.title, start: e.x.get('start-datetime') || e.x.get('start-date') || '', keys: subValue(e, 'feed-key') });
  }
}
const user = (linesOf('PEOPLE.md').map(l => /^- (.+) \{(.*)\}$/.exec(l)).find(m => m && fields(m[2]).get('id') === 'P-0001') || [])[1];
const GONE = ['type', 'raised-by', 'waiting-on', 'people-involved', 'projects', 'tags', 'urgency', 'priority', 'due-date', 'due-time', 'status', 'dependencies', 'done-date',
  'received-datetime', 'received-date', 'interaction', 'raised-by-proposed', 'feed'];

// Every Item, and the first of each ID. TASKS.md's comes before INBOX.md's and that before DONE.md's, so of two that are the same, the one that
// counts is in the file written later.
const every = [], items = new Map(), isMeeting = it => it.x.get('type') === 'meeting';
for (const f of [TASKS, INBOX, DONE]) for (const e of entriesIn(linesOf(f))) if (e.id.startsWith('T-')) every.push({ ...e, f, text: linesOf(f).slice(e.from, e.to).join('\n') });
for (const it of every) if (!items.has(it.id)) items.set(it.id, it);
const copies = id => every.filter(it => it.id === id);
const listed = ls => (ls.length > 1 ? `${ls.slice(0, -1).join(', ')} and ${ls.at(-1)}` : ls[0]);
const filesOf = id => listed([...new Set(copies(id).map(it => it.f))]);
const clashes = [...items.keys()].filter(id => copies(id).some(isMeeting) && copies(id).some(it => it.text !== items.get(id).text));
if (clashes.length) {
  for (const id of clashes) console.error(`${id} is in ${filesOf(id)}${new Set(copies(id).map(it => it.f)).size > 1 ? '' : ' twice'}, and what is there differs, so there is no telling which is the Meeting as it is now. Nothing was changed: take out the one that is wrong, then run this again`);
  process.exit(1);
}
// whether an entry of a file is the one that counts for its ID
const counts = (f, e) => { const it = items.get(e.id); return it.f === f && it.from === e.from; };
const meetings = [], undated = [];
for (const it of items.values()) {
  if (!isMeeting(it)) continue;
  if (realDay(it.x.get('due-date'))) meetings.push(it); else undated.push(it);
}

// A Meeting's Comments as an Event's: a change of its date or time is one of its start, and the two of one move are put together.
function commentsOnEvent(it) {
  const out = it.subs.filter(s => !SUBTASK.test(s[0])).map(s => { const m = COMMENT.exec(s[0]); return m ? { x: fields(m[1]), body: s.slice(1) } : { raw: s }; });
  const changes = out.filter(c => c.x && /^due-(date|time)$/.test(c.x.get('changed') || ''));
  const join = (d, t) => (d ? d + (t ? ' ' + t : '') : '');
  const start = (c, field, from, to) => { c.x.set('changed', field); c.x.set('from', from); c.x.set('to', to); };
  // back from the last change, so that each one knows the date that was on it at the time
  let date = it.x.get('due-date');
  for (let i = changes.length - 1; i >= 0; i--) {
    const c = changes[i], p = changes[i - 1], field = c.x.get('changed'), v = k => c.x.get(k) || '';
    const pair = p && p.x.get('changed') !== field && ['added-datetime', 'author'].every(k => p.x.get(k) === c.x.get(k)) && v('added-datetime');
    if (pair) {
      const [d, t] = field === 'due-date' ? [c, p] : [p, c];
      start(p, 'start-datetime', join(d.x.get('from'), t.x.get('from')), join(d.x.get('to'), t.x.get('to')));
      date = d.x.get('from') === undefined ? date : (p.x.get('from') || '').slice(0, 10) || date;
      if (c.x.get('acknowledged') === 'no' && p.x.get('acknowledged') !== 'no') p.x.set('acknowledged', 'no');
      if (c.body.join('\n') !== p.body.join('\n')) p.body.push(...c.body);
      out.splice(out.indexOf(c), 1);
      i--;
    } else if (field === 'due-date') { const from = v('from'); start(c, 'start-date', from, v('to')); date = from || date; }
    else start(c, 'start-datetime', join(date, v('from')), join(date, v('to')));
  }
  let plain = 0;
  for (const c of out) {
    if (!c.x) continue;
    c.x.drop('suggests');
    const field = c.x.get('changed');
    if (field !== undefined && !['start-datetime', 'start-date', 'people-involved'].includes(field)) { c.x.drop('changed', 'from', 'to'); plain++; }
  }
  return { subs: out.map(c => (c.x ? [`  - comment: {${c.x.text()}}`, ...c.body] : c.raw)), plain };
}

// A run stopped between the two files left gaps in CALENDAR.md's IDs for the Events it had yet to archive
const archived = fs.existsSync(at(ARCHIVE));
function evId() {
  let n = 1;
  while (evUsed.has(n)) n++;
  if (archived || n >= evNext) n = evNext++;
  evUsed.add(n);
  return id4('EV', n);
}
const placed = { [CAL]: [], [ARCHIVE]: [] };
for (const it of meetings) {
  if (evOf.has(it.id)) continue;
  const { x } = it, ev = evId(), date = x.get('due-date'), time = x.get('due-time'), title = it.title.replace(/^(Cancelled: )+/, '');
  const keys = subValue(it, 'feed-key'), seen = keys.some(k => /^calid\|/i.test(k)), file = date < CUTOFF ? ARCHIVE : CAL;
  const involved = csv(x.get('people-involved'));
  const people = [...new Set([...involved, ...[...csv(x.get('raised-by')), ...csv(x.get('waiting-on'))].filter(n => n !== user)])].filter(n => n !== 'Unassigned');
  const { subs, plain } = commentsOnEvent(it);
  const meta = [['kind', 'meeting'], realTime(time) ? ['start-datetime', `${date} ${time}`] : ['start-date', date], ['status', title === it.title ? 'scheduled' : 'cancelled'],
    ['people-involved', people.join(', ')], ['projects', x.get('projects')], ['feed', seen && FEED]].filter(p => p[1]).map(p => p.join(': '));
  meta.push(...x.parts.filter(p => !GONE.includes(p.k)).map(p => p.raw));
  placed[file].push(`- ${ev} ${title} {${meta.join('; ')}}`, ...subs.flat(), `  - comment: {added-datetime: ${NOW}; author: agent}`, `    Was ${it.id}.`);
  addEvent({ ev, t: it.id, title, start: realTime(time) ? `${date} ${time}` : date, keys });
  files[file].what.push(`${ev} ${title}, ${realTime(time) ? `${date} ${time}` : date}, was ${it.id} in ${filesOf(it.id)}`);
  const missed = [['status', x.get('status')], ['tags', x.get('tags')], ['priority', x.get('priority') === 'medium' ? '' : x.get('priority')], ['urgency', x.get('urgency')]].filter(p => p[1]).map(p => p.join(' '));
  if (missed.length) lost.push(`${ev} ${title}: ${missed.join('; ')}`);
  if (!seen || !FEED) unseen.push(`${ev} ${title}`);
  if (time && !realTime(time)) toCheck.push(`${ev} was due at "${time}", which isn't a time, so it has only its date`);
  if (plain) toCheck.push(`${ev} has ${count(plain, 'Comment')} that changed a field an Event doesn't have: the text is kept, and nothing is left to undo`);
}
for (const f of [CAL, ARCHIVE]) {
  if (!placed[f].length) continue;
  const ls = files[f].lines;
  while (ls.length && !ls[ls.length - 1].trim()) ls.pop();
  if (!ENTRY.test(ls.find(l => /^- EV-/.test(l)) || '')) ls.push('');
  ls.push(...placed[f], '');
}
const counter = (ls, n) => {
  const i = ls.findIndex(l => /^<!-- next-id:/.test(l));
  if (i >= 0) { if (+/\d+/.exec(ls[i])?.[0] !== n) ls[i] = `<!-- next-id: ${n} -->`; return; }
  const first = ls.findIndex(l => /^- /.test(l) || l === CHANGES), blank = first > 0 && !ls[first - 1].trim();
  ls.splice(first < 0 ? ls.length - 1 : blank ? first - 1 : first, 0, `<!-- next-id: ${n} -->`);
};
if (events.length) counter(files[CAL].lines, evNext);
const eventByT = new Map(events.map(e => [e.t, e]));
const now = id => evOf.get(id) || id;

// ---------------------------------------------------------------- 4. every line that names one, so that what 2 and 3 add names only Events
const REF = '(?:T|P|PRJ|SYS|EV)-\\d+';
const REL = new RegExp(`^- (${REF}) (~|->) (${REF})( \\{.*\\})\\s*$`);
function renamed(f, each, what) {
  const x = files[f];
  if (!x) return;
  let n = 0;
  x.lines = x.lines.map(l => { const r = each(l); if (r === l) return l; n++; return r; });
  if (n) x.what.push(what(n));
}
const nowNames = n => `${count(n, 'line')} now ${n === 1 ? 'names' : 'name'} the Event a Meeting became`;
renamed(RELS, l => {
  const m = REL.exec(l);
  if (!m || (!evOf.has(m[1]) && !evOf.has(m[3]))) return l;
  const ends = [now(m[1]), now(m[3])];
  if (m[2] === '~') ends.sort();
  return `- ${ends[0]} ${m[2]} ${ends[1]}${m[4]}`;
}, nowNames);
for (const f of ['ASK-AGENT.md', 'ASK-AGENT-LOG.md']) renamed(f, l => l.replace(/^- (T-\d+)(?= \{)/, (s, id) => `- ${now(id)}`), nowNames);
renamed('IGNORED.md', l => l.replace(new RegExp(`^- rel\\|(${REF})\\|(${REF})(?= \\{|$)`), (s, a, b) => `- rel|${now(a)}|${now(b)}`), nowNames);
renamed('INTERACTIONS.md', l => l.replace(/^(- \S+ P-\d+ (?:message|comment|linked|reply|done) )(T-\d+)(?= \{|$)/, (s, head, id) => head + now(id)), nowNames);
let changesAt = linesOf(INBOX).indexOf(CHANGES);
if (changesAt >= 0) {
  let i = -1;
  renamed(INBOX, l => {
    if (++i <= changesAt || !/^- /.test(l)) return l;
    const { title, x } = braces(l);
    const head = title.replace(/^- Relate (\S+) and (\S+)$/, (s, a, b) => `- Relate ${now(a)} and ${now(b)}`).replace(/^(- Add .+ \(P-\d+\) to the people involved in )(T-\d+)$/, (s, h, id) => h + now(id));
    const named = /^- New person /.test(title) ? x.get('items') : undefined, ids = named && idsIn(named).map(now).join(', ');
    if (named && idsIn(named).some(id => evOf.has(id))) x.set('items', ids);
    else if (head === title) return l;
    return written(head, x);
  }, n => `${count(n, 'change')} waiting now ${n === 1 ? 'names' : 'name'} the Event a Meeting became`);
}
// the files in drafts/ and the paths to them
const drafts = fs.existsSync(at('drafts')) ? fs.readdirSync(at('drafts')).filter(n => /\.md$/i.test(n)) : [];
const moves = [];
const pathed = l => l.replace(/\bdrafts\/(T-\d+)(?=[-.])/g, (s, id) => `drafts/${now(id)}`);
for (const n of drafts) {
  const to = n.replace(/^(T-\d+)(?=[-.])/, (s, id) => now(id)), f = `drafts/${n}`;
  load(f);
  renamed(f, l => pathed(l.replace(/^(- For: )(T-\d+)\b/, (s, h, id) => h + now(id))), nowNames);
  if (to === n) continue;
  if (drafts.includes(to)) toCheck.push(`drafts/${n} is for ${now(/^T-\d+/.exec(n)[0])}, but there is a drafts/${to} already: rename it yourself`);
  else moves.push([f, `drafts/${to}`]);
}
for (const f of Object.keys(files)) if (!f.startsWith('drafts/')) renamed(f, pathed, n => `${count(n, 'path')} to a draft ${n === 1 ? 'has' : 'have'} its new name`);

// ---------------------------------------------------------------- Relationships, as they are and as they wait
const pairKey = (a, b) => [a, b].sort().join('|');
const relAt = (a, b) => linesOf(RELS).findIndex(l => { const m = REL.exec(l); return m && pairKey(m[1], m[3]) === pairKey(a, b); });
const added = { prepares: 0, related: 0 };
function relate(a, b, kind) {
  const line = kind === 'prepares' ? `- ${a} -> ${b} {kind: prepares}` : `- ${[a, b].sort().join(' ~ ')} {kind: related}`, i = relAt(a, b);
  if (i >= 0 && (kind === 'related' || linesOf(RELS)[i] === line)) return;
  added[kind]++;
  const ls = needed(RELS).lines;
  if (i >= 0) { ls[i] = line; return; }
  while (ls.length && !ls[ls.length - 1].trim()) ls.pop();
  if (!ls.some(l => /^- /.test(l))) ls.push('');
  ls.push(line, '');
}
// the waiting change that would relate the two: {from, to, x}, its own lines being from..to
function waitingAt(a, b) {
  const ls = linesOf(INBOX), start = ls.indexOf(CHANGES);
  for (let i = start + 1; start >= 0 && i < ls.length; i++) {
    const t = braces(ls[i]), m = /^- Relate (\S+) and (\S+)$/.exec(t.title);
    if (!m || pairKey(m[1], m[2]) !== pairKey(a, b)) continue;
    let to = i + 1;
    while (to < ls.length && /^ {2,}\S/.test(ls[to])) to++;
    return { from: i, to, x: t.x, title: t.title };
  }
  return null;
}
let waits = 0, answered = 0;
const refused = (a, b) => linesOf('IGNORED.md').some(l => { const m = new RegExp(`^- rel\\|(${REF})\\|(${REF})(?: \\{|$)`).exec(l); return m && pairKey(m[1], m[2]) === pairKey(a, b); });
function propose(id, e, x, why) {
  const w = waitingAt(id, e.ev);
  if (w) {
    if (w.x.get('kind') === 'prepares') return;
    if (w.x.get('kind') === undefined) w.x.parts.unshift({ raw: 'kind: prepares', k: 'kind', v: 'prepares' }); else w.x.set('kind', 'prepares');
    files[INBOX].lines[w.from] = written(w.title, w.x);
    waits++;
    return;
  }
  const feed = FEED || x.get('feed'), received = x.get('received-datetime');
  const when = FEED || !received ? `event-date: ${e.start.slice(0, 10)}` : `received-datetime: ${received}`;
  const ls = files[INBOX].lines;
  while (ls.length && !ls[ls.length - 1].trim()) ls.pop();
  if (!ls.includes(CHANGES)) ls.push('', CHANGES);
  ls.push(`- Relate ${id} and ${e.ev} {kind: prepares; ${feed ? `feed: ${feed}; ` : ''}${when}}`, `  - why: ${why}`, '');
  waits++;
}
function settled(a, b) {
  const w = waitingAt(a, b);
  if (!w) return;
  const ls = files[INBOX].lines;
  ls.splice(w.from, w.to - w.from);
  answered++;
  const i = ls.indexOf(CHANGES);
  if (!ls.slice(i + 1).some(l => l.trim())) ls.splice(i, ls.length - i, '');
  while (ls.length > 2 && !ls[ls.length - 1].trim() && !ls[ls.length - 2].trim()) ls.pop();
}

// ---------------------------------------------------------------- 3. prep Items and dependencies
const calKeys = new Map();
for (const e of events) for (const k of e.keys) if (/^cal\|/i.test(k) && !calKeys.has(k.toLowerCase())) calKeys.set(k.toLowerCase(), e);
for (const it of items.values()) {
  if (evOf.has(it.id) || meetings.includes(it) || undated.includes(it)) continue;
  const keys = subValue(it, 'feed-key').filter(k => /^cal\|/i.test(k)).map(k => k.toLowerCase());
  const e = keys.filter(k => k.endsWith('|prep')).map(k => calKeys.get(k.slice(0, -5))).find(Boolean) || (/^Prepare for /.test(it.title) && keys.map(k => calKeys.get(k)).find(Boolean));
  if (!e) continue;
  if (refused(it.id, e.ev) && relAt(it.id, e.ev) < 0) toCheck.push(`${it.id} prepares for ${e.ev} by its feed key, but you said No to relating them, so they stay apart`);
  else if (it.f !== INBOX || relAt(it.id, e.ev) >= 0) { relate(it.id, e.ev, 'prepares'); settled(it.id, e.ev); }
  else propose(it.id, e, it.x, 'It is to get ready for this meeting.');
}
// every pair that depended on each other
for (const it of every) {
  if (items.get(it.id) !== it && items.get(it.id).text === it.text) continue;
  const deps = idsIn(it.x.get('dependencies'));
  if (!deps.some(d => evOf.has(d)) && !(evOf.has(it.id) && deps.length)) continue;
  for (const d of deps) {
    if (!evOf.has(d) && !evOf.has(it.id)) continue;
    const a = now(it.id), b = now(d);
    if (a === b) continue;
    if (!evOf.has(d) && !items.has(d)) { toCheck.push(`${a} depended on ${d}, which isn't in the folder, so that goes`); continue; }
    const w = waitingAt(a, b);
    if (w && w.x.get('kind') === 'prepares') continue;
    relate(a, b, 'related');
    settled(a, b);
  }
}

// ---------------------------------------------------------------- 2. the Tasks their sub-tasks become
let tNext = 1;
for (const l of linesOf(TASKS)) { const m = /^<!-- next-id:\s*(\d+)/.exec(l); if (m) tNext = Math.max(tNext, +m[1]); }
// Those a run that was stopped has made already, or has only written the Relationship of. Their IDs are passed over, so that the rest get the ones
// an unbroken run gives them.
const ORIGIN = /^ {2}- origin: Sub-tasks of T-\d+, the meeting "/;
const halfOf = ev => linesOf(RELS).map(l => REL.exec(l)).filter(m => m && m[2] === '->' && m[3] === ev && m[1].startsWith('T-') && !items.has(m[1])).map(m => m[1]);
const made = new Set([...every.filter(it => it.subs.some(s => ORIGIN.test(s[0]))).map(it => it.id), ...events.flatMap(e => halfOf(e.ev))].map(num));
// every Item ID that any file names, in prose too, as one may be all that is left of an Item that was deleted
const named = new Set([...Object.values(files).map(x => x.text || ''), ...drafts].flatMap(s => [...s.matchAll(/(?<![\w-])T-(\d{1,6})(?!\d)/g)].map(m => +m[1])));
const counterWas = tNext;
for (const n of named) if (!made.has(n)) tNext = Math.max(tNext, n + 1);
const taskId = () => { let n = tNext; while (made.has(n)) n++; made.add(n); return id4('T', n); };
const inPlace = new Map(), doneToo = [];
for (const it of meetings) {
  const subs = it.subs.filter(s => SUBTASK.test(s[0])), e = eventByT.get(it.id), from = `  - origin: Sub-tasks of ${it.id}, the meeting "${e.title}"`;
  if (!subs.length || [...items.values()].some(o => o.subs.some(s => s[0] === from))) continue;
  // one whose Relationship is written, but which a run that was stopped never made
  const id = halfOf(e.ev)[0] || taskId(), done = it.done || it.f === DONE || subs.every(s => SUBTASK.exec(s[0])[1] === 'x'), f = done ? DONE : it.f, { x } = it;
  const meta = [['type', 'task'], ['projects', x.get('projects')], ['urgency', x.get('urgency')], ['priority', x.get('priority')], ['due-date', e.start.slice(0, 10)], ['due-time', e.start.slice(11)],
    ['done-date', done && (x.get('done-date') || (e.start.slice(0, 10) < NOW.slice(0, 10) ? e.start.slice(0, 10) : NOW.slice(0, 10)))],
    ...(f === INBOX ? [['received-datetime', x.get('received-datetime')], ['received-date', x.get('received-date')], ['interaction', 'none'], ['feed', x.get('feed')]] : [])].filter(p => p[1]).map(p => p.join(': '));
  const lines = [`- [${done ? 'x' : ' '}] ${id} Prepare for ${e.title} {${meta.join('; ')}}`, from, ...subs.flat().map(pathed)];
  if (f === it.f) inPlace.set(it.id, lines); else doneToo.push(...lines);
  if (f === INBOX) propose(id, e, it.x, 'It holds what were the meeting\'s sub-tasks.'); else relate(id, e.ev, 'prepares');
  needed(f).what.push(`${id} Prepare for ${e.title}, with ${count(subs.length, 'sub-task')} from ${it.id}`);
}

// ---------------------------------------------------------------- the Item files, without the Meetings
for (const f of [TASKS, INBOX, DONE]) {
  if (!files[f]) continue;
  const gone = [], ls = files[f].lines;
  const entries = entriesIn(ls).reverse();
  for (const e of entries) {
    const plain = undated.some(u => u.id === e.id), again = plain && !counts(f, e);
    if (again || meetings.some(m => m.id === e.id)) {
      const lines = (counts(f, e) && inPlace.get(e.id)) || [];
      ls.splice(e.from, e.to - e.from, ...lines);
      if (!lines.length && e.from > 0 && !ls[e.from - 1].trim()) while (e.from < ls.length - 1 && !ls[e.from].trim()) ls.splice(e.from, 1);
      if (again) files[f].what.push(`${e.id} ${e.title}: the same as the one in ${items.get(e.id).f}, so it goes`); else if (!gone.includes(e.id)) gone.unshift(e.id);
      continue;
    }
    const deps = idsIn(e.x.get('dependencies')), left = deps.some(d => evOf.has(d)) && deps.filter(d => !evOf.has(d));
    if (!left && !plain) continue;
    if (left) { if (left.length) e.x.set('dependencies', left.join(', ')); else e.x.drop('dependencies'); files[f].what.push(`${e.id} no longer depends on a Meeting`); }
    if (plain) { e.x.set('type', 'task'); files[f].what.push(`${e.id} ${e.title}: a Meeting with no date, so now a Task`); }
    ls[e.from] = written(`- [${e.done ? 'x' : ' '}] ${e.id} ${e.title}`, e.x);
  }
  if (gone.length) files[f].what.unshift(`${count(gone.length, f === INBOX ? 'Meeting Proposal' : 'Meeting')} moved to the calendar files: ${gone.join(', ')}`);
}
if (doneToo.length) {
  const ls = needed(DONE).lines;
  while (ls.length && !ls[ls.length - 1].trim()) ls.pop();
  if (!ls.some(l => ENTRY.test(l))) ls.push('');
  ls.push(...doneToo, '');
}
for (const n of made) tNext = Math.max(tNext, n + 1);
if (events.length && tNext > counterWas) { counter(files[TASKS].lines, tNext); files[TASKS].what.push(`next-id is now ${tNext}`); }
if (waits) files[INBOX].what.push(`${count(waits, 'change')} waiting under ${CHANGES} to say what a Task prepares`);
if (answered) files[INBOX].what.push(`${count(answered, 'change')} waiting that ${answered === 1 ? 'is' : 'are'} now in ${RELS}`);
if (added.prepares) files[RELS].what.push(`${count(added.prepares, 'Task')} that ${added.prepares === 1 ? 'prepares' : 'prepare'} a Meeting`);
if (added.related) files[RELS].what.push(`${count(added.related, 'dependency', 'dependencies')} on or of a Meeting now related`);
renamed(RELS, l => l.replace('(concerns, owns, uses)', '(concerns, owns, uses, prepares)'), () => 'header comment names prepares');
renamed('INTERACTIONS.md', l => l.replace('<kind> T-####`', '<kind> <T-#### or EV-####>`'), () => 'header comment names Events');

// ---------------------------------------------------------------- 5. FEEDS.md
const daysOf = d => { const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(d); return m && d.length > 1 ? (+m[1] || 0) * 7 + (+m[2] || 0) + (+m[3] || 0) / 24 + (+m[4] || 0) / 1440 + (+m[5] || 0) / 86400 : NaN; };
const hidesFocus = p => {
  let re;
  try { re = new RegExp(p.replace(/^\(\?i\)/, ''), 'i'); } catch (e) { return false; }
  return ['FOCUS', 'FOCUS TIME', 'PREP'].some(s => re.test(s));
};
const cut = new Set();
for (const b of horizons) {
  const x = files['FEEDS.md'], ahead = b.keys['lookahead-duration'], ex = b.keys['exclude-subject'];
  if (ahead && daysOf(ahead.value) < 14) { x.lines[ahead.at] = '- lookahead-duration: P14D'; x.what.push(`${b.name} looks ahead P14D, not ${ahead.value}`); }
  if (!ex) continue;
  const inline = csv(ex.value), all = ex.list.length ? ex.list.map(v => v.value) : inline, out = all.filter(hidesFocus);
  if (!out.length) continue;
  if (out.length === all.length) cut.add(ex.at);
  if (ex.list.length) ex.list.filter(v => hidesFocus(v.value)).forEach(v => cut.add(v.at));
  else if (out.length < all.length) x.lines[ex.at] = `- exclude-subject: ${inline.filter(p => !hidesFocus(p)).join(', ')}`;
  x.what.push(`${b.name} no longer excludes ${out.map(p => `"${p}"`).join(' or ')}, which would keep focus blocks out of the calendar. Whatever else ${out.length === 1 ? 'it' : 'they'} kept out will now come in too`);
}
if (cut.size) files['FEEDS.md'].lines = files['FEEDS.md'].lines.filter((l, i) => !cut.has(i));

// ---------------------------------------------------------------- what it comes to, and writing it
const ORDER = [CAL, ARCHIVE, RELS, 'ASK-AGENT.md', 'ASK-AGENT-LOG.md', 'IGNORED.md', 'INTERACTIONS.md', 'FEEDS.md'], LAST = [DONE, INBOX, TASKS];
const order = [...ORDER, ...Object.keys(files).filter(f => !ORDER.includes(f) && !LAST.includes(f)), ...LAST].filter(f => files[f]);
const report = [];
for (const f of order) {
  const x = files[f], after = x.lines.join(x.eol), move = moves.find(m => m[0] === f);
  if (after === x.text && !move) continue;
  report.push(f, ...(move ? [`  renamed ${move[1]}`] : []), ...x.what.map(w => '  ' + w));
  if (!WRITE) continue;
  if (move) fs.renameSync(at(f), at(move[1]));
  if (after !== x.text) fs.writeFileSync(at(move ? move[1] : f), after);
}
console.log(report.length ? [WRITE ? 'Changed:' : 'Would change:', ...report].join('\n') : 'Nothing to change: no Item is a Meeting, and the calendar files are there.');
const section = (head, ls) => { if (ls.length) console.log([head, ...ls.map(l => '  ' + l)].join('\n')); };
section('An Event has no status, tags, priority or urgency of this kind, so these go:', lost);
section('Never seen in your calendar, so no calendar run will cancel these. Each stays until it is archived, and you can delete it:', unseen);
section('For you to look at:', toCheck);
