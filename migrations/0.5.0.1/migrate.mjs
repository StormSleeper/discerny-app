// Sources become Feeds, and every time or duration a feed keeps takes a word for its kind (see migrations/README.md).
//   node migrate.mjs <data folder>            previews the changes
//   node migrate.mjs <data folder> --write    makes them
// 1. SOURCES.md becomes FEEDS.md, with its header reworded, and its keys renamed: watermark is read-till-utc,
//    waiting-checked-through is waiting-checked-till-utc, last-run, split and gap take -utc, and overlap, lookahead,
//    waiting-min-age and waiting-max-age take -duration.
// 2. On every Item in TASKS.md, INBOX.md and DONE.md, a source-key: line becomes feed-key:, and a source: field
//    becomes feed:. So does the source: field of every change waiting under "## Changes" in INBOX.md, and of every
//    line in DISMISSED.md, so a Dismiss made before the Upgrade is still forgotten on time.
// 3. The header comments of INBOX.md, IGNORED.md, DISMISSED.md and REFRESH-LOG.md say feed for source.
// 4. Where an Item, Record or Agent request names SOURCES.md or SOURCE-SKILLS.md, it names FEEDS.md or FEED-SKILLS.md.
// It stands alone: it reads the Format as it was before this Migration, never the app's parser.
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2), WRITE = args.includes('--write'), DIR = args.find(a => a !== '--write');
if (!DIR || !fs.existsSync(path.join(DIR, 'TASKS.md'))) {
  console.error(`expected a Discerny data folder, holding TASKS.md, but got ${DIR || 'none'}`);
  process.exit(1);
}
const at = f => path.join(DIR, f);
if (fs.existsSync(at('SOURCES.md')) && fs.existsSync(at('FEEDS.md'))) {
  console.error('the folder has both SOURCES.md and FEEDS.md, so it is not clear which holds the feeds\' state. Keep the one in use, move the other out of the folder, and run the Upgrade again.');
  process.exit(1);
}

const KEYS = {
  watermark: 'read-till-utc', 'waiting-checked-through': 'waiting-checked-till-utc', 'last-run': 'last-run-utc',
  split: 'split-utc', gap: 'gap-utc', overlap: 'overlap-duration', lookahead: 'lookahead-duration',
  'waiting-min-age': 'waiting-min-age-duration', 'waiting-max-age': 'waiting-max-age-duration',
};
const FEEDS_COMMENT = (time) => [
  '<!-- Settings and state for feed skills.',
  '     "## defaults" holds settings every feed skill shares; each skill then keeps its own',
  '     "## <feed-name>" block.',
  `     A key ending in -utc holds a UTC time (ISO 8601, \`${time}\`), unlike the other files,`,
  '     which use local time in `timezone` (`YYYY-MM-DD HH:MM`).',
  '     A key ending in -duration holds an ISO 8601 duration (PT2H, P1D).',
  '     Skills change single lines through tools/discern.mjs.',
  '     See FEED-SKILLS.md. -->',
];

const changes = [];
const eolOf = t => (/\r\n/.test(t) ? '\r\n' : '\n');
const linesOf = t => t.split(/\r?\n/);
// The header comment that opens a file, as [start, end] line indexes, or null.
function headOf(ls) {
  const s = ls.findIndex(l => l.trim() !== '' && !l.startsWith('# '));
  if (s < 0 || !ls[s].trimStart().startsWith('<!--')) return null;
  const e = ls.findIndex((l, i) => i >= s && l.includes('-->'));
  return e < 0 ? null : [s, e];
}
const feedWords = s => s.replace(/SOURCE-SKILLS\.md/g, 'FEED-SKILLS.md').replace(/SOURCES\.md/g, 'FEEDS.md')
  .replace(/\bSources\b/g, 'Feeds').replace(/\bsources\b/g, 'feeds').replace(/\bSource\b/g, 'Feed').replace(/\bsource\b/g, 'feed');
// A line's final braces with its source: field named feed:, the braces parsed from the final " {".
function feedField(l) {
  const b = l.lastIndexOf(' {');
  if (b < 0 || !l.endsWith('}')) return l;
  return l.slice(0, b + 2) + l.slice(b + 2).replace(/(^|;\s*)source:/, '$1feed:');
}
function save(f, before, after, what) {
  if (after === before) return;
  changes.push(f, ...what.map(w => '  ' + w));
  if (WRITE) fs.writeFileSync(at(f), after);
}

// 1. SOURCES.md
{
  const from = fs.existsSync(at('SOURCES.md')) ? 'SOURCES.md' : fs.existsSync(at('FEEDS.md')) ? 'FEEDS.md' : null;
  if (from) {
    const text = fs.readFileSync(at(from), 'utf8'), eol = eolOf(text), ls = linesOf(text), what = [];
    let headed = false;
    if (ls[0] === '# Sources') { ls[0] = '# Feeds'; headed = true; }
    const h = headOf(ls);
    if (h) {
      const head = ls.slice(h[0], h[1] + 1).join('\n');
      const time = (/ISO 8601, `([^`]+)`/.exec(head) || [])[1] || '2026-10-15T15:05:41Z';
      const now = /Times here are UTC/.test(head) ? FEEDS_COMMENT(time).join('\n') : feedWords(head);
      if (now !== head) { ls.splice(h[0], h[1] - h[0] + 1, ...now.split('\n')); headed = true; }
    }
    const renamed = new Set();
    ls.forEach((l, i) => {
      const m = /^- ([a-z0-9-]+):( |$)/.exec(l);
      if (m && KEYS[m[1]]) { ls[i] = `- ${KEYS[m[1]]}:` + l.slice(m[0].length - m[2].length); renamed.add(`${m[1]} → ${KEYS[m[1]]}`); }
    });
    const after = ls.join(eol);
    if (from === 'SOURCES.md') what.push('renamed FEEDS.md');
    if (headed) what.push('heading and header comment say feed for source');
    if (renamed.size) what.push('keys renamed: ' + [...renamed].join(', '));
    if (what.length) {
      changes.push(from, ...what.map(w => '  ' + w));
      if (WRITE) { fs.writeFileSync(at('FEEDS.md'), after); if (from === 'SOURCES.md') fs.rmSync(at('SOURCES.md')); }
    }
  }
}

// 2 and 4. The Items, and the change Proposals and Dismisses waiting
const FREE = ['TASKS.md', 'INBOX.md', 'DONE.md', 'PEOPLE.md', 'PROJECTS.md', 'SYSTEMS.md', 'REFERENCE.md', 'ASK-AGENT.md'];
const ITEM = /^- \[( |x)\] T-\d+ /;
for (const f of FREE.concat('DISMISSED.md', 'IGNORED.md', 'REFRESH-LOG.md')) {
  if (!fs.existsSync(at(f))) continue;
  const text = fs.readFileSync(at(f), 'utf8'), eol = eolOf(text), ls = linesOf(text);
  let keys = 0, fields = 0, named = 0, head = false, changesBelow = false;
  const h = headOf(ls);
  if (h && ['INBOX.md', 'IGNORED.md', 'DISMISSED.md', 'REFRESH-LOG.md'].includes(f)) {
    for (let i = h[0]; i <= h[1]; i++) { const n = feedWords(ls[i]); if (n !== ls[i]) { ls[i] = n; head = true; } }
  }
  ls.forEach((l, i) => {
    if (h && i >= h[0] && i <= h[1]) return;
    if (f === 'INBOX.md' && l === '## Changes') { changesBelow = true; return; }
    let n = l;
    if (['TASKS.md', 'INBOX.md', 'DONE.md'].includes(f)) {
      if (/^  - source-key:/.test(n)) { n = n.replace(/^  - source-key:/, '  - feed-key:'); keys++; }
      else if (ITEM.test(n) || (changesBelow && n.startsWith('- '))) { const x = feedField(n); if (x !== n) { n = x; fields++; } }
    }
    if (f === 'DISMISSED.md' && n.startsWith('- ')) { const x = feedField(n); if (x !== n) { n = x; fields++; } }
    if (FREE.includes(f) && /SOURCES\.md|SOURCE-SKILLS\.md/.test(n)) { n = n.replace(/SOURCE-SKILLS\.md/g, 'FEED-SKILLS.md').replace(/SOURCES\.md/g, 'FEEDS.md'); named++; }
    ls[i] = n;
  });
  const what = [];
  if (head) what.push('header comment says feed for source');
  if (keys) what.push(`${keys} source-key: line${keys === 1 ? '' : 's'} now feed-key:`);
  if (fields) what.push(`${fields} source: field${fields === 1 ? '' : 's'} now feed:`);
  if (named) what.push(`${named} line${named === 1 ? '' : 's'} now name${named === 1 ? 's' : ''} FEEDS.md or FEED-SKILLS.md`);
  save(f, text, ls.join(eol), what);
}

if (!changes.length) console.log('Nothing to change: the folder already keeps its feeds in FEEDS.md, under the new names.');
else console.log([WRITE ? 'Changed:' : 'Would change:', ...changes].join('\n'));
