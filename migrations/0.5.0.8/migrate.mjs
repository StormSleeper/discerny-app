// Prep for a Meeting is asked about on the page, not proposed by the calendar skill (see migrations/README.md).
//   node migrate.mjs <data folder>            previews the changes
//   node migrate.mjs <data folder> --write    makes them
// 1. A Meeting in CALENDAR.md or CALENDAR-ARCHIVE.md gets organiser-email, its organiser's address, where its origin names the organiser,
//    as 'Calendar "<title>" organised by <name>' or 'Calendar invite "<title>" from <name>', and the name is a Person with an email, or is an
//    address itself. An Email origin names who sent it, who may not organise it, so it is passed over. One that has the field keeps it, and
//    the rest wait for the next calendar run to write it.
// 2. Each prep Proposal waiting in INBOX.md, known by a feed key cal|<date>|<subject>|prep, goes, with the changes waiting under "## Changes"
//    that name it, and the lines in RELATIONSHIPS.md that do. The page asks whether its Meeting needs prep instead. A "Prepare for"
//    Proposal that holds a Meeting's sub-tasks has no such key, so it stays. Each one that goes is listed with what becomes of its Meeting.
// 3. A Meeting still to come whose prep key is in IGNORED.md or DISMISSED.md, which is an earlier No to prep for it, gets prep: no, so the
//    page doesn't ask again.
// 4. RELATIONSHIPS.md's header comment names books.
// DISCERN_NOW, as for the helper, gives the Migration's time in place of the clock's.
// It stands alone: it reads the Format as it was before this Migration, never the app's parser.
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2), WRITE = args.includes('--write'), DIR = args.find(a => a !== '--write');
if (!DIR || !fs.existsSync(path.join(DIR, 'TASKS.md'))) {
  console.error(`expected a Discerny data folder, holding TASKS.md, but got ${DIR || 'none'}`);
  process.exit(1);
}
const at = f => path.join(DIR, f);
const CAL = 'CALENDAR.md', ARCHIVE = 'CALENDAR-ARCHIVE.md', INBOX = 'INBOX.md', RELS = 'RELATIONSHIPS.md', CHANGES = '## Changes';

// ---------------------------------------------------------------- the files, each as its lines, what it was, and what is done to it
const files = {};
const eolOf = text => (/\r\n/.test(text) ? '\r\n' : '\n');
for (const f of [CAL, ARCHIVE, INBOX, RELS, 'PEOPLE.md', 'IGNORED.md', 'DISMISSED.md', 'FEEDS.md']) {
  if (!fs.existsSync(at(f))) continue;
  const text = fs.readFileSync(at(f), 'utf8');
  files[f] = { text, eol: eolOf(text), lines: text.split(/\r?\n/), what: [] };
}
const linesOf = f => (files[f] ? files[f].lines : []);
const count = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------- the Format
// the fields in a line's braces, each kept with its text, so one left alone is written back as it was
function fields(inner) {
  const parts = inner.split(';').filter(raw => raw.trim()).map(raw => { const i = raw.indexOf(':'); return { raw: raw.trim(), k: i < 0 ? '' : raw.slice(0, i).trim(), v: i < 0 ? '' : raw.slice(i + 1).trim() }; });
  const find = k => parts.findIndex(p => p.k === k);
  return {
    parts,
    get: k => (find(k) < 0 ? undefined : parts[find(k)].v),
    drop(k) { while (find(k) >= 0) parts.splice(find(k), 1); },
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
// An Event's fields in the order the app writes them: a new one goes after those that come before it
const EV_ORDER = ['kind', 'start-datetime', 'start-date', 'end-datetime', 'end-date', 'status', 'response', 'show-as', 'people-involved', 'organiser-email', 'projects', 'acknowledged', 'prep', 'feed'];
function place(x, k, v) {
  const before = EV_ORDER.slice(0, EV_ORDER.indexOf(k)), i = x.parts.findIndex(p => !before.includes(p.k));
  x.parts.splice(i < 0 ? x.parts.length : i, 0, { raw: `${k}: ${v}`, k, v });
}

// ---------------------------------------------------------------- the time, from FEEDS.md's timezone
const timezone = (() => {
  let inDefaults = false;
  for (const l of linesOf('FEEDS.md')) {
    const h = /^## (.+?)\s*$/.exec(l);
    if (h) { inDefaults = h[1] === 'defaults'; continue; }
    const m = inDefaults && /^- timezone:\s?(.*)$/.exec(l);
    if (m) return m[1].trim();
  }
  return '';
})();
const NOW = (() => {
  const given = process.env.DISCERN_NOW ? new Date(process.env.DISCERN_NOW) : new Date();
  if (isNaN(given)) { console.error(`DISCERN_NOW must be an ISO date and time, but is "${process.env.DISCERN_NOW}"`); process.exit(1); }
  const fmt = zone => {
    const p = {};
    new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(given).forEach(x => { p[x.type] = x.value; });
    return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
  };
  try { return fmt(timezone || undefined); } catch (e) { return fmt(undefined); }
})();

// ---------------------------------------------------------------- the Events
const events = [];
for (const f of [CAL, ARCHIVE]) for (const e of entriesIn(linesOf(f))) if (e.id.startsWith('EV-')) events.push({ ...e, f, keys: subValue(e, 'feed-key').map(k => k.toLowerCase()) });
const isMeeting = e => e.x.get('kind') === 'meeting';
// still to come: one at a time until it starts, and one all day until its day begins
const toCome = e => { const t = e.x.get('start-datetime'), d = e.x.get('start-date'); return t ? t > NOW : !!d && d > NOW.slice(0, 10); };
// When the page asks about prep, as the app works it out: working days are Monday to Friday, and a Meeting repeats when another Event has
// its title, trimmed and in any case, and its organiser-email, and the title isn't a Focus block's: daily when one falls on the working day
// before or after it, else weekly when one falls 7 days before or after it
const startOf = e => e.x.get('start-datetime') || e.x.get('start-date') || '';
const shiftDay = (day, n) => { const p = day.slice(0, 10).split('-').map(Number); return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10); };
const isWorkday = day => ![0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay());
function workdaysFrom(day, n) { let d = day.slice(0, 10), k = Math.abs(n); while (k > 0) { d = shiftDay(d, n < 0 ? -1 : 1); if (isWorkday(d)) k--; } return d; }
const repeatKey = e => { const t = e.title.trim().toLowerCase(), o = (e.x.get('organiser-email') || '').trim().toLowerCase(); return t && o && !/^\s*(focus( time)?|prep)(?![a-z0-9])/i.test(t) ? `${t}\n${o}` : ''; };
function repeatOf(e) {
  const k = repeatKey(e), day = startOf(e).slice(0, 10);
  if (!k || !day) return '';
  const days = events.filter(o => o !== e && o.id !== e.id && repeatKey(o) === k).map(o => startOf(o).slice(0, 10));
  if (days.includes(workdaysFrom(day, -1)) || days.includes(workdaysFrom(day, 1))) return 'daily';
  return days.includes(shiftDay(day, -7)) || days.includes(shiftDay(day, 7)) ? 'weekly' : '';
}
const changed = new Set();

// ---------------------------------------------------------------- 1. organiser-email
// each name's addresses, the first of each Person's, and none for a name two People have
const addressOf = new Map(), twice = new Set();
for (const l of linesOf('PEOPLE.md')) {
  const m = /^- (.+?) \{(.*)\}\s*$/.exec(l);
  if (!m) continue;
  const name = m[1].trim().toLowerCase(), first = csv(fields(m[2]).get('emails'))[0];
  if (addressOf.has(name)) twice.add(name);
  addressOf.set(name, first ? first.toLowerCase() : '');
}
const ORGANISED = [/^Calendar "(?:.*)" organised by (.+)$/, /^Calendar invite "(?:.*)" from (.+)$/];
function organiserOf(e) {
  const origin = subValue(e, 'origin')[0] || '', m = ORGANISED.map(re => re.exec(origin)).find(Boolean);
  if (!m) return '';
  const name = m[1].replace(/\s*\(.*$/, '').replace(/,.*$/, '').trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(name)) return name.toLowerCase();
  return twice.has(name.toLowerCase()) ? '' : addressOf.get(name.toLowerCase()) || '';
}
const organised = { [CAL]: [], [ARCHIVE]: [] };
for (const e of events) {
  if (!isMeeting(e) || e.x.get('organiser-email') !== undefined) continue;
  const address = organiserOf(e);
  if (!address) continue;
  place(e.x, 'organiser-email', address);
  changed.add(e);
  organised[e.f].push(e.id);
}
for (const f of [CAL, ARCHIVE]) {
  const ids = organised[f];
  if (ids.length) files[f].what.push(`${count(ids.length, 'Meeting')} ${ids.length === 1 ? 'has its' : 'have their'} organiser's address, from ${ids.length === 1 ? 'its' : 'their'} origin: ${ids.join(', ')}`);
}

// ---------------------------------------------------------------- 3. an earlier No to prep
const PREP_KEY = /^cal\|.*\|prep$/i;
const saidNo = new Set();
for (const f of ['IGNORED.md', 'DISMISSED.md']) for (const l of linesOf(f)) {
  if (!/^- /.test(l)) continue;
  const key = braces(l.slice(2).trim()).title.trim();
  if (PREP_KEY.test(key)) saidNo.add(key.slice(0, -5).toLowerCase());
}
const noPrep = { [CAL]: [], [ARCHIVE]: [] };
for (const e of events) {
  if (!isMeeting(e) || e.x.get('prep') !== undefined || !toCome(e) || !e.keys.some(k => saidNo.has(k))) continue;
  place(e.x, 'prep', 'no');
  changed.add(e);
  noPrep[e.f].push(e.id);
}
for (const f of [CAL, ARCHIVE]) {
  const ids = noPrep[f];
  if (ids.length) files[f].what.push(`${count(ids.length, 'Meeting')} you said ${ids.length === 1 ? 'needs' : 'need'} no prep ${ids.length === 1 ? 'has' : 'have'} prep: no, so you aren't asked: ${ids.join(', ')}`);
}
for (const e of changed) files[e.f].lines[e.from] = written(`- ${e.id} ${e.title}`, e.x);

// ---------------------------------------------------------------- 2. the prep Proposals waiting in INBOX.md
const REF = '(?:T|P|PRJ|SYS|EV)-\\d+';
const REL = new RegExp(`^- (${REF}) (~|->) (${REF})( \\{.*\\})\\s*$`);
const prepOf = it => subValue(it, 'feed-key').find(k => PREP_KEY.test(k));
const proposals = entriesIn(linesOf(INBOX)).filter(it => it.id.startsWith('T-') && prepOf(it));
const gone = new Set(proposals.map(it => it.id));
const prepares = (ev) => linesOf(RELS).some(l => { const m = REL.exec(l); return m && m[2] === '->' && m[3] === ev && !gone.has(m[1]) && / \{kind: prepares\}/.test(m[4]); });
function becomes(it) {
  const key = prepOf(it).slice(0, -5).toLowerCase(), e = events.find(ev => ev.keys.includes(key));
  if (!e) return 'its Meeting isn\'t in the calendar, so nothing is asked';
  const what = `${e.id} ${e.title}`;
  if (!isMeeting(e)) return `${what} isn't a Meeting, so nothing is asked`;
  if (e.x.get('status') === 'cancelled') return `${what} is cancelled, so nothing is asked`;
  if (!toCome(e)) return `${what} is past, so nothing is asked`;
  if (e.x.get('prep') === 'no') return `${what} needs no prep, as you said, so nothing is asked`;
  if (prepares(e.id)) return `${what} has a Task that prepares it, so nothing is asked`;
  if (e.x.get('show-as') === 'free') return `${what} is free, so nothing is asked`;
  if (e.x.get('response') === 'declined') return `${what} was declined, so nothing is asked`;
  const rep = repeatOf(e);
  if (rep === 'daily') return `${what} repeats daily, so nothing is asked`;
  const start = startOf(e), from = (rep === 'weekly' ? workdaysFrom(start, -3) : shiftDay(start, -14)) + start.slice(10);
  return from <= NOW ? `${what} is asked about instead` : `${what} is asked about from ${from}`;
}
if (proposals.length) {
  const x = files[INBOX], ls = x.lines, said = proposals.map(it => `  ${it.id} ${it.title}: ${becomes(it)}`);
  // the changes waiting that name one: a Relationship to it, someone to involve in it, or the Items a new person is on
  let dropped = 0;
  const start = ls.indexOf(CHANGES);
  if (start >= 0) {
    for (let i = ls.length - 1; i > start; i--) {
      if (!/^- /.test(ls[i])) continue;
      let to = i + 1;
      while (to < ls.length && /^ {2,}\S/.test(ls[to])) to++;
      const { title, x: f } = braces(ls[i].slice(2)), rel = /^Relate (\S+) and (\S+)$/.exec(title), inv = / to the people involved in (\S+)$/.exec(title);
      if ((rel && (gone.has(rel[1]) || gone.has(rel[2]))) || (inv && gone.has(inv[1]))) { ls.splice(i, to - i); dropped++; continue; }
      const items = /^New person /.test(title) && f.get('items');
      if (items && csv(items).some(id => gone.has(id))) {
        const left = csv(items).filter(id => !gone.has(id));
        if (left.length) f.parts[f.parts.findIndex(p => p.k === 'items')].raw = `items: ${left.join(', ')}`; else f.drop('items');
        ls[i] = written(`- ${title}`, f);
        dropped++;
      }
    }
    if (!ls.slice(start + 1).some(l => l.trim())) ls.splice(start, ls.length - start, '');
  }
  for (const it of [...proposals].reverse()) {
    ls.splice(it.from, it.to - it.from);
    if (it.from > 0 && !ls[it.from - 1].trim() && it.from < ls.length && !ls[it.from].trim()) ls.splice(it.from, 1);
  }
  while (ls.length > 2 && !ls[ls.length - 1].trim() && !ls[ls.length - 2].trim()) ls.pop();
  x.what.push(`${count(proposals.length, 'prep Proposal')} ${proposals.length === 1 ? 'goes' : 'go'}${dropped ? `, and ${count(dropped, 'change')} waiting on ${proposals.length === 1 ? 'it' : 'them'}` : ''}: the page asks about prep for each Meeting itself`, ...said.map(s => s.slice(2)));
}
if (files[RELS]) {
  const x = files[RELS], before = x.lines.length;
  x.lines = x.lines.filter(l => { const m = REL.exec(l); return !(m && (gone.has(m[1]) || gone.has(m[3]))); });
  const n = before - x.lines.length;
  if (n) x.what.push(`${count(n, 'line')} went with the prep ${n === 1 ? 'Proposal it' : 'Proposals they'} named`);
  // ---------------------------------------------------------------- 4. the header
  const i = x.lines.findIndex(l => l.includes('(concerns, owns, uses, prepares)'));
  if (i >= 0) { x.lines[i] = x.lines[i].replace('(concerns, owns, uses, prepares)', '(concerns, owns, uses, prepares, books)'); x.what.push('header comment names books'); }
}

// ---------------------------------------------------------------- what it comes to, and writing it
const report = [];
for (const f of [CAL, ARCHIVE, RELS, INBOX]) {
  const x = files[f];
  if (!x) continue;
  const after = x.lines.join(x.eol);
  if (after === x.text) continue;
  report.push(f, ...x.what.map(w => '  ' + w));
  if (WRITE) fs.writeFileSync(at(f), after);
}
console.log(report.length ? [WRITE ? 'Changed:' : 'Would change:', ...report].join('\n') : 'Nothing to change: no Meeting is waiting for its organiser\'s address or a No to prep, and no prep Proposal is waiting.');
