// An Item's one who becomes raised-by, people-involved and waiting-on (see migrations/README.md).
//   node migrate.mjs <data folder>            previews the changes
//   node migrate.mjs <data folder> --write    makes them
// raised-by and people-involved hold any number of names with commas between; waiting-on holds one, and an Item has it while its status is waiting.
// 1. On every Item in TASKS.md, INBOX.md and DONE.md, who becomes
//    - waiting-on and people-involved, if its status is waiting;
//    - raised-by, if its interaction is message, or if it's still in INBOX.md and its interaction is none, as a Feed skill now writes them;
//    - people-involved otherwise.
//    Unassigned is kept only as waiting-on. An Item with who-proposed, so one whose who the user changed in the Inbox, gets that who as raised-by,
//    and raised-by-proposed for who-proposed. A waiting Item with no who can't be given a waiting-on, so it's reported and left.
// 2. A Comment that a Skill changed who becomes one that it changed waiting-on, if the Item is waiting, or people-involved. A Skill only ever adds to
//    people-involved, so where one is still to acknowledge, who the Item had before stays on it, the new one is added, and the Comment names both lists.
// 3. Every involves line between an Item and a Person in RELATIONSHIPS.md goes, with the Person named in the Item's people-involved.
//    One whose Item or Person is gone is reported and left.
// 4. A change waiting under "## Changes" in INBOX.md to relate an Item and a Person becomes one to add them to the people involved in it.
// 5. The header comments of INBOX.md, PEOPLE.md and RELATIONSHIPS.md say so, as does the starter request in ASK-AGENT.md.
// A name with a comma can't go in a list. If a Person it would have to write has one, it stops and changes nothing.
// It stands alone: it reads the Format as it was before this Migration, never the app's parser.
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2), WRITE = args.includes('--write'), DIR = args.find(a => a !== '--write');
if (!DIR || !fs.existsSync(path.join(DIR, 'TASKS.md'))) {
  console.error(`expected a Discerny data folder, holding TASKS.md, but got ${DIR || 'none'}`);
  process.exit(1);
}
const at = f => path.join(DIR, f);
const NO_ONE = 'Unassigned', CHANGED = 'changed', BASE = 'raised-by-proposed';
const csv = s => String(s || '').split(',').map(x => x.trim()).filter(x => x && x !== NO_ONE);
const union = (a, b) => [...new Set([...a, ...b])];
const files = {};
for (const f of ['TASKS.md', 'INBOX.md', 'DONE.md', 'PEOPLE.md', 'RELATIONSHIPS.md', 'ASK-AGENT.md']) {
  if (!fs.existsSync(at(f))) continue;
  const text = fs.readFileSync(at(f), 'utf8');
  files[f] = { text, eol: /\r\n/.test(text) ? '\r\n' : '\n', lines: text.split(/\r?\n/), what: [] };
}
const toCheck = [];

// The fields in a line's final braces, each kept with its text, so that a field left alone is written back as it was.
function fields(inner) {
  const parts = inner.split(';').filter(raw => raw.trim()).map(raw => { const i = raw.indexOf(':'); return { raw, k: raw.slice(0, i).trim(), v: raw.slice(i + 1).trim() }; });
  const find = k => parts.findIndex(p => p.k === k);
  const part = (k, v) => ({ raw: ` ${k}: ${v}`, k, v });
  return {
    get: k => (find(k) < 0 ? undefined : parts[find(k)].v),
    // one field's place taken by others, as [name, value] pairs; one with no value isn't written
    replace(k, pairs) {
      const now = pairs.filter(([n, v]) => v && n !== k).map(([n]) => n);
      for (const n of now) if (find(n) >= 0) parts.splice(find(n), 1);
      parts.splice(find(k), 1, ...pairs.filter(([, v]) => v).map(([n, v]) => part(n, v)));
    },
    set(k, v, before) { const i = find(k), b = parts.findIndex(p => before.includes(p.k)); if (i >= 0) parts[i] = part(k, v); else parts.splice(b < 0 ? parts.length : b, 0, part(k, v)); },
    text: () => parts.map(p => p.raw).join(';').trim(),
  };
}
const ITEM = /^(- \[[ x]\] (T-\d+) .*) \{([^{}]*)\}$/, BARE = /^- \[[ x]\] (T-\d+)\b/, COMMENT = /^(  - comment: ?)\{(.*)\}(\s*)$/;
const AFTER_PEOPLE = ['waiting-on', 'projects', 'tags', 'urgency', 'priority', 'due-date', 'due-time', 'status', 'dependencies', 'done-date', 'received-datetime', 'received-date', 'interaction', 'feed'];

// People, and every Item with the Comments on it
const people = new Map();
for (const l of (files['PEOPLE.md'] || { lines: [] }).lines) {
  const m = /^- (.+) \{(.*)\}$/.exec(l), id = m && fields(m[2]).get('id');
  if (id && /^P-\d+$/.test(id)) people.set(id, m[1].trim());
}
const items = new Map();
for (const f of ['TASKS.md', 'INBOX.md', 'DONE.md']) {
  let cur = null;
  (files[f] || { lines: [] }).lines.some((l, i) => {
    if (/^## /.test(l)) { cur = null; return f === 'INBOX.md' && l.trim() === '## Changes'; }
    const b = BARE.exec(l), c = COMMENT.exec(l);
    if (b) {
      const m = ITEM.exec(l);
      cur = { id: b[1], f, i, head: m ? m[1] : l, x: fields(m ? m[3] : ''), braced: !!m, comments: [], related: [] };
      items.set(cur.id, cur);
    } else if (cur && c) cur.comments.push({ i, open: c[1], end: c[3], x: fields(c[2]) });
    else if (l.trim() && !l.startsWith(' ')) cur = null;
    return false;
  });
}

// 3. Relationships, and 4. the changes waiting, first, so that each Item knows who to add
const itemAndPerson = (a, b) => (/^T-/.test(a) && /^P-/.test(b) ? [a, b] : /^P-/.test(a) && /^T-/.test(b) ? [b, a] : null);
const gone = (t, p) => [!items.has(t) && t, !people.has(p) && p].filter(Boolean).join(' and ');
const commas = new Set();
const listed = name => { if (name.includes(',')) commas.add(name); return name; };
const rels = files['RELATIONSHIPS.md'];
if (rels) {
  const drop = new Set();
  rels.lines.forEach((l, i) => {
    const m = /^- (\S+) (?:->|~) (\S+) \{kind: *involves *\}\s*$/.exec(l), tp = m && itemAndPerson(m[1], m[2]);
    if (!tp) return;
    if (gone(...tp)) { toCheck.push(`RELATIONSHIPS.md relates ${tp[0]} and ${tp[1]}, but ${gone(...tp)} isn't in the folder: delete the line`); return; }
    items.get(tp[0]).related.push(listed(people.get(tp[1])));
    drop.add(i);
  });
  if (drop.size) {
    rels.lines = rels.lines.filter((l, i) => !drop.has(i));
    rels.what.push(`${drop.size} involves line${drop.size === 1 ? '' : 's'} now in the Item's people-involved`);
  }
}
const inbox = files['INBOX.md'];
if (inbox) {
  let below = false, n = 0;
  inbox.lines.forEach((l, i) => {
    if (l.trim() === '## Changes') { below = true; return; }
    const m = below && /^- Relate (\S+) and (\S+) \{(.*)\}$/.exec(l), tp = m && itemAndPerson(m[1], m[2]);
    if (!tp) return;
    if (gone(...tp)) { toCheck.push(`INBOX.md asks to relate ${tp[0]} and ${tp[1]}, but ${gone(...tp)} isn't in the folder: delete the line`); return; }
    const x = fields(m[3]);
    if (x.get('kind') !== undefined) x.replace('kind', []);
    inbox.lines[i] = `- Add ${listed(people.get(tp[1]))} (${tp[1]}) to the people involved in ${tp[0]} {${x.text()}}`;
    n++;
  });
  if (n) inbox.what.push(`${n} change${n === 1 ? '' : 's'} to relate a Person now add${n === 1 ? 's' : ''} them to the people involved`);
}

// 1 and 2. Each Item's people, and the Comments that changed them
const KNOWN = [...people.values()].filter(n => n.includes(','));
const namesOf = v => { if (KNOWN.includes(String(v || '').trim())) { commas.add(v.trim()); return []; } return csv(v); };
const counts = {};
for (const it of items.values()) {
  const { x, f } = it, who = x.get('who'), waiting = x.get('status') === 'waiting', proposed = x.get('who-proposed'), kind = x.get('interaction');
  const c = counts[f] = counts[f] || { who: 0, comments: 0, involved: 0, proposed: 0 };
  const changes = it.comments.filter(k => k.x.get(CHANGED) === 'who'), open = changes.filter(k => k.x.get('acknowledged') === 'no');
  let raised = csv(x.get('raised-by')), involved = csv(x.get('people-involved')), on = x.get('waiting-on');
  const before = [raised.join(', '), involved.join(', '), on || ''].join('|');
  // who the Item had before the changes still to acknowledge, unless it was changed again since
  const asLeft = open.length && (open[open.length - 1].x.get('to') || '') === (who || '');
  const was = namesOf(asLeft ? open[0].x.get('from') : who);
  if (who !== undefined || open.length) {
    if (waiting && who) on = who;
    if (proposed !== undefined) raised = union(raised, namesOf(who));
    else if (!waiting && (kind === 'message' || (kind === 'none' && f === 'INBOX.md'))) raised = union(raised, was);
    else involved = union(involved, was);
  }
  involved = union(involved, it.related).filter(n => !raised.includes(n));
  let list = involved;
  for (const k of changes) {
    const to = namesOf(k.x.get('to'));
    if (waiting || !open.includes(k)) k.x.replace(CHANGED, [[CHANGED, waiting ? 'waiting-on' : 'people-involved']]);
    else if (!to.length) for (const w of [CHANGED, 'from', 'to']) { if (k.x.get(w) !== undefined) k.x.replace(w, []); }
    else {
      const next = union(list, to);
      k.x.replace(CHANGED, [[CHANGED, 'people-involved']]);
      if (k.x.get('from') !== undefined) k.x.replace('from', [['from', list.join(', ')]]);
      else if (list.length) k.x.set('from', list.join(', '), ['to']);
      k.x.set('to', next.join(', '), ['acknowledged']);
      list = next;
    }
    files[f].lines[k.i] = `${k.open}{${k.x.text()}}${k.end}`;
    c.comments++;
  }
  if (asLeft && !waiting) involved = list;
  if (waiting && !on) toCheck.push(`${it.id} in ${f} is waiting but names no one: set its waiting-on`);
  const fieldsNow = [['raised-by', raised.join(', ')], ['people-involved', involved.join(', ')], ['waiting-on', on || '']];
  if (who === undefined && proposed === undefined && before === fieldsNow.map(p => p[1]).join('|')) continue;
  if (who !== undefined) { x.replace('who', fieldsNow); c.who++; }
  else fieldsNow.forEach(([k, v], i) => { if (v) x.set(k, v, [...fieldsNow.slice(i + 1).map(p => p[0]), ...AFTER_PEOPLE]); });
  if (it.related.length) c.involved++;
  if (proposed !== undefined) { x.replace('who-proposed', [[BASE, proposed === NO_ONE ? '-' : proposed]]); c.proposed++; }
  files[f].lines[it.i] = it.head + (x.text() ? ` {${x.text()}}` : '');
}
for (const [f, c] of Object.entries(counts)) {
  const s = n => (n === 1 ? '' : 's');
  if (c.who) files[f].what.push(`${c.who} Item${s(c.who)} with who now ${c.who === 1 ? 'has' : 'have'} raised-by, people-involved or waiting-on`);
  if (c.involved) files[f].what.push(`${c.involved} Item${s(c.involved)} given the People RELATIONSHIPS.md said were involved`);
  if (c.proposed) files[f].what.push(`${c.proposed} who-proposed now ${BASE}`);
  if (c.comments) files[f].what.push(`${c.comments} Comment${s(c.comments)} that changed who now name${c.comments === 1 ? 's' : ''} the new field`);
}
if (commas.size) {
  console.error(`raised-by and people-involved hold names with commas between, so a Person's name can't have a comma, but these do: ${[...commas].map(n => `"${n}"`).join(', ')}. ` +
    'Rename each one, such as "Smith, Jo" to "Jo Smith", in PEOPLE.md and everywhere it\'s used (who on Items, owner on Systems, manager on People, and the from and to of Comments), then run the Upgrade again. Nothing has been changed.');
  process.exit(1);
}

// 5. The header comments, whatever their line breaks, and the starter request
function reword(f, whole, words, what) {
  const x = files[f];
  if (!x) return;
  const text = x.lines.join('\n'), now = whole && text.includes(whole[0]) ? text.replace(whole[0], () => whole[1]) : text.replace(words[0], () => words[1]);
  if (now !== text) { x.lines = now.split('\n'); x.what.push(what); }
}
reword('INBOX.md', ['     Relationship, a new person, a new email address or a Priority person, which the user answers Yes or\n     No. -->',
  '     Relationship, someone involved in an Item, a new person, a new email address or a Priority person,\n     which the user answers Yes or No. -->'],
[/(?<=^# Inbox\n<!--(?:(?!-->)[^])*)Relationship, a\s+new person/, 'Relationship, someone involved in an Item, a new person'], 'header comment names the new change');
reword('PEOPLE.md', null, [/(?<=<!--(?:(?!-->)[^])*)must match `who` on Items\./, 'must match `raised-by`, `people-involved` and `waiting-on` on Items, and has no comma.'], 'header comment names the new fields');
reword('RELATIONSHIPS.md', null, [/\(involves, concerns,/, '(concerns,'], 'header comment leaves out involves');
reword('ASK-AGENT.md', null, [/\(who on tasks, owner on systems, manager on people\)/, '(raised-by, people-involved and waiting-on on tasks, owner on systems, manager on people)'], 'starter request names the new fields');

const changes = [];
for (const [f, x] of Object.entries(files)) {
  const after = x.lines.join(x.eol);
  if (after === x.text) continue;
  changes.push(f, ...x.what.map(w => '  ' + w));
  if (WRITE) fs.writeFileSync(at(f), after);
}
console.log(changes.length ? [WRITE ? 'Changed:' : 'Would change:', ...changes].join('\n') : 'Nothing to change: no Item has who, and no Relationship is involves.');
if (toCheck.length) console.log(['For you to put right:', ...toCheck.map(l => '  ' + l)].join('\n'));
