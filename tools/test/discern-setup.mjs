// What the tests of tools/discern.mjs share: the copies of the Example they start from, and the helpers they run it with.
// The Example is discerny-example beside the app folder, or the folder in $DISCERNY_TEST_DATA. Each test file imports
// this module, so each builds its own copy of the Example once, and the files can run side by side.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const CLI = path.join(REPO, 'tools', 'discern.mjs');
export const DATA = path.resolve(process.env.DISCERNY_TEST_DATA || path.join(REPO, '..', 'discerny-example'));
export const NOW = '2026-10-12T15:00:00Z';
export const DATES = path.join('tools', 'refresh-dates.mjs');
// OLD() is the Example as last committed with the short field codes, which the tests of the older Migrations start from,
// built the first time a test file asks for it;
// BASE is the Example as committed, upgraded to the app's Format, which every other test starts from.
let old;
export const OLD = () => (old ??= pinned(committed(shortCodes())));
export const BASE = upgraded(pinned(committed()));
export const CORE_FILE = path.join(REPO, 'ui', 'core.js');
export const FORMAT = /var FORMAT='([^']+)'/.exec(fs.readFileSync(CORE_FILE, 'utf8'))[1];

// The example folder doubles as a data folder the app can be connected to, so using the app
// changes it. The tests expect exact results (next IDs, inbox contents), so they read it as of
// its last git commit and ignore uncommitted edits. A folder named in $DISCERNY_TEST_DATA, or
// one that is not the top of its own git repository, is copied as it stands.
export function committed(rev = 'HEAD') {
  if (process.env.DISCERNY_TEST_DATA) return DATA;
  const top = spawnSync('git', ['-C', DATA, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  if (top.status !== 0 || fs.realpathSync(top.stdout.trim()) !== fs.realpathSync(DATA)) return DATA;
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-base-'));
  const tar = path.join(d, '..', path.basename(d) + '.tar');
  const a = spawnSync('git', ['-C', DATA, 'archive', '-o', tar, rev], { encoding: 'utf8' });
  if (a.status !== 0) throw new Error(`git archive failed in ${DATA}: ${a.stderr}`);
  const x = spawnSync('tar', ['-xf', tar, '-C', d], { encoding: 'utf8' });
  fs.rmSync(tar, { force: true });
  if (x.status !== 0) throw new Error(`tar failed: ${x.stderr}`);
  return d;
}

// The commit before the one that took the short codes ("{ty:") out of the Example's TASKS.md, or HEAD while it has them.
export function shortCodes() {
  const git = (...args) => spawnSync('git', ['-C', DATA, ...args], { encoding: 'utf8' });
  const h = git('log', '-1', '--format=%H', '-S', '{ty:', '--', 'TASKS.md').stdout?.trim();
  return h && !git('show', `${h}:TASKS.md`).stdout.includes('{ty:') ? `${h}~1` : 'HEAD';
}

// The tests expect the dates the Example had on Monday 12 October 2026, so its date tool shifts
// their copy back there first, however far the Example's own dates have been moved on.
export function pinned(d) {
  if (!fs.existsSync(path.join(d, DATES))) return d;
  if (d === DATA) {
    const c = fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-base-'));
    fs.cpSync(d, c, { recursive: true, filter: (f) => path.basename(f) !== '.git' });
    d = c;
  }
  const r = spawnSync(process.execPath, [path.join(d, DATES), '--to', '2026-10-12', d], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`the date tool failed on ${d}: ${r.stderr}`);
  return d;
}

// The tests expect the Example in the app's Format, so their copy is upgraded first when it is older.
// A Migration whose instructions stop the Upgrade is recorded as done: the Example needs none of them carried
// out, since they only ask who the user is, and its user is P-0001 already. The Upgrade's backup beside it is deleted.
// The upgraded copy is a new folder, so the one given stays as it was.
export function upgraded(d) {
  const up = (...args) => {
    const r = spawnSync(process.execPath, [CLI, 'upgrade', ...args, '--dir', d], { encoding: 'utf8', env: { ...process.env, DISCERN_NOW: NOW } });
    const json = r.status === 0 || r.status === 2 ? JSON.parse(r.stdout) : null;
    if (!json || (r.status === 2 && !json.stopped)) throw new Error(`upgrade ${args.join(' ')} failed on ${d}: ${r.stdout}${r.stderr}`);
    return json;
  };
  if (!up().pending.length) return d;
  const c = fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-base-'));
  fs.cpSync(d, c, { recursive: true, filter: (f) => path.basename(f) !== '.git' });
  d = c;
  for (let r = up('--write'); r.stopped; r = up('--write')) up('--done', r.stopped);
  fs.readdirSync(path.dirname(d)).filter(n => n.startsWith(path.basename(d) + '.backup-'))
    .forEach(n => fs.rmSync(path.join(path.dirname(d), n), { recursive: true, force: true }));
  return d;
}

export function folder() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-'));
  fs.cpSync(BASE, d, { recursive: true });
  return d;
}
export function run(dir, args, input, now = NOW, cli = CLI) {
  const r = spawnSync(process.execPath, [cli, ...args, '--dir', dir, '--now', now],{ input: input === undefined ? '' : typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8' });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch (e) { /* plain usage text */ }
  return { code: r.status, json, out: r.stdout };
}
export const read = (d, f) => fs.readFileSync(path.join(d, f), 'utf8');

// The Format gate is tested on a copy of the app pinned to Format 0.1.0.0, so that older, newer and
// next folders mean the same whatever Format the app itself has reached.
export const GATE_APP = app('0.1.0.0'), GATE = path.join(GATE_APP, 'tools', 'discern.mjs');
export const gate = (dir, args, input) => run(dir, args, input, NOW, GATE);

export const folderInFormat = (format) => {
  const d = folder();
  fs.writeFileSync(path.join(d, 'DISCERNY.md'), `# Discerny data folder\n\n<!-- format: ${format} -->\n\nThis folder holds Discerny data.\n`);
  return d;
};

export const snapshot = (d) => Object.fromEntries(fs.readdirSync(d, { recursive: true }).sort()
  .filter(f => fs.statSync(path.join(d, f)).isFile()).map(f => [f, read(d, f)]));

export const event = (o = {}) => ({ subject: 'Calibration review', start: { dateTime: '2026-10-14T09:00:00', timeZone: 'UTC' },
  'event-id': 'AAMkAGI-calibration-1014', organizer: 'declan.moss@pennywhistle.example', 'organizer-name': 'Declan Moss', ...o });
export const USER_ADDRESS = 'imogen.hartley@pennywhistle.example';
export const london = (t) => ({ dateTime: `${t}:00`, timeZone: 'Europe/London' });
// one the user made, with no one else in it
export const mine = (subject, start, end, id, o = {}) => ({ subject, start: london(start), end: london(end), 'event-id': id, organizer: USER_ADDRESS, 'organizer-name': 'Imogen Hartley', 'is-organizer': true, attendees: [], ...o });
// a folder whose calendar files hold only these lines, with no Relationship to any other Event
export function calendar(lines = [], archive = []) {
  const d = clean();
  fs.writeFileSync(path.join(d, 'RELATIONSHIPS.md'), read(d, 'RELATIONSHIPS.md').replace(/^- .*\bEV-.*\r?\n/gm, ''));
  // the time the Example's Focus blocks booked goes with them
  fs.writeFileSync(path.join(d, 'TASKS.md'), read(d, 'TASKS.md').replace(/; prep-booked-duration: [^;}]*/g, ''));
  fs.writeFileSync(path.join(d, 'CALENDAR.md'), ['# Calendar', '<!-- next-id: 50 -->', '', ...lines, ''].join('\n'));
  fs.writeFileSync(path.join(d, 'CALENDAR-ARCHIVE.md'), ['# Calendar archive', '', ...archive, ''].join('\n'));
  return d;
}
export const tracked = (n, meta, ...subs) => [`- EV-00${n} Event ${n} {${meta}}`, ...subs.map(s => `  - ${s}`)];
export const meeting = (n, o = '') => tracked(n, `kind: meeting; start-datetime: 2026-10-14 10:00; end-datetime: 2026-10-14 11:00; status: scheduled; response: accepted${o}; feed: outlook-calendar`,
  'origin: Calendar', `feed-key: cal|2026-10-14|event ${n}`, `feed-key: calid|id-${n}`);
export const row = (n, o = {}) => event({ subject: `Event ${n}`, start: london('2026-10-14T10:00'), end: london('2026-10-14T11:00'), 'event-id': `id-${n}`, ...o });
export const events = (d, rows, ...more) => {
  const r = run(d, ['events', 'outlook-calendar', ...more], rows);
  assert.equal(r.code, 0, r.out);
  const c = run(d, ['check']);
  assert.equal(c.code, 0, c.out);
  return r.json;
};
export const NOTHING = { added: [], moved: [], cancelled: [], back: [], gone: [], to_read: [], changed: 0, unchanged: 0, excluded: 0, personal: { added: 0, changed: 0, gone: 0 },
  booked: [], prep_due: [], prep_unmatched: [] };
export const eventBlock = (d, id, f = 'CALENDAR.md') => {
  const ls = read(d, f).split(/\r?\n/), i = ls.findIndex(l => l.startsWith(`- ${id} `));
  let j = i + 1;
  while (i >= 0 && /^ /.test(ls[j] || '')) j++;
  return i < 0 ? '' : ls.slice(i, j).join('\n');
};

// Prep tasks: T-0032 as the test gives it, its fields in the order the app writes them; Focus blocks; and the books lines
export const setTask = (d, id, fields, title = 'Prepare for it') => fs.writeFileSync(path.join(d, 'TASKS.md'),
  read(d, 'TASKS.md').replace(new RegExp(`^- \\[ \\] ${id} .*$`, 'm'), `- [ ] ${id} ${title} {${fields}}`));
export const PREP_32 = 'type: task; priority: high; due-date: 2026-10-20; due-time: 10:00; prep-estimate-duration: PT4H; received-datetime: 2026-08-01 09:00';
export const focus = (n, title, start, end, status = 'scheduled') => [`- EV-00${n} ${title} {kind: focus; start-datetime: ${start}; end-datetime: ${end}; status: ${status}; organiser-email: ${USER_ADDRESS}; feed: outlook-calendar}`,
  '  - origin: Calendar', `  - feed-key: cal|${start.slice(0, 10)}|${title.toLowerCase()}`, `  - feed-key: calid|id-${n}`];
export const block = (n, title, start, end, o) => mine(title, start, end, `id-${n}`, o);
export const booksLines = d => read(d, 'RELATIONSHIPS.md').split(/\r?\n/).filter(l => /kind: books/.test(l));
export const taskLine = (d, id, f = 'TASKS.md') => read(d, f).split(/\r?\n/).find(l => l.startsWith(`- [ ] ${id} `) || l.startsWith(`- [x] ${id} `));
export const bookedIn = (d, id) => (/prep-booked-duration: (\w+)/.exec(taskLine(d, id)) || [])[1];

export const draft = (o = {}) => ({ title: 'Review the supplier sampling plan', type: 'task', 'raised-by': 'Meera Ilangovan', urgency: 'this week', priority: 'medium',
  'received-datetime': '2026-10-24T09:00:00Z', origin: 'Email "Sampling plan" from Meera Ilangovan (24 Oct)', 'feed-keys': ['mail|Sampling plan'], description: 'Asks for comments by Fri.', interaction: 'message', ...o });

// A Run that read two windows and then spent page-cap inside the third commits that window's start as split.
export const tooBig = ['commit', 'outlook-mail', 'read-till-utc=2026-10-10T13:05:41Z', 'split-utc=2026-10-10T13:05:41Z', 'waiting-checked-till-utc=2026-10-11T15:00:00Z', `last-run-utc=${NOW}`];

// connect and new write config.toml in the app folder, so they run in a throwaway copy of the app,
// with its Format version set to the one given.
export function app(format) {
  const a = fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-app-'));
  fs.mkdirSync(path.join(a, 'tools'));
  fs.copyFileSync(CLI, path.join(a, 'tools', 'discern.mjs'));
  fs.copyFileSync(path.join(REPO, 'discerny.html'), path.join(a, 'discerny.html'));
  fs.cpSync(path.join(REPO, 'ui'), path.join(a, 'ui'), { recursive: true });
  fs.cpSync(path.join(REPO, 'new_discerny_repo'), path.join(a, 'new_discerny_repo'), { recursive: true });
  if (format) setFormat(a, format);
  return a;
}
export function setFormat(a, format) {
  const core = path.join(a, 'ui', 'core.js');
  fs.writeFileSync(core, fs.readFileSync(core, 'utf8').replace(/var FORMAT='[^']*'/, `var FORMAT='${format}'`));
}
export function runApp(a, args, env = {}) {
  const r = spawnSync(process.execPath, [path.join(a, 'tools', 'discern.mjs'), ...args, '--now', NOW], { encoding: 'utf8', env: { ...process.env, DISCERNY_DIR: '', ...env } });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch (e) { /* plain usage text */ }
  return { code: r.status, json, out: r.stdout };
}

export const appFile = (a, f) => path.join(a, f);

// The same folder as it was before any Migration: with no DISCERNY.md, it is in Format 0.1.0.0.
export const plain = (d) => { fs.rmSync(path.join(d, 'DISCERNY.md'), { force: true }); return d; };

// A made-up Migration script: it adds its version as a line of MIGRATED.txt, so the order they ran in shows.
export const script = (v, extra = '') => `import fs from 'node:fs';
import path from 'node:path';
const dir = process.argv.slice(2).find(a => a !== '--write'), f = path.join(dir, 'MIGRATED.txt');
const had = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
${extra}
if (had.split('\\n').includes('${v}')) console.log('nothing to change');
else if (process.argv.includes('--write')) fs.writeFileSync(f, had + '${v}\\n');
else console.log('would add ${v} to MIGRATED.txt');
`;
export const failing = 'console.error("broken"); process.exit(1);';

// A throwaway app whose migrations folder holds the given made-up Migrations, { version: { script, instructions } },
// and whose Format version is the newest of them, as the release helper would leave it.
export function appWith(migrations) {
  const a = app(), names = Object.keys(migrations);
  for (const [v, m] of Object.entries(migrations)) {
    const d = path.join(a, 'migrations', v);
    fs.mkdirSync(d, { recursive: true });
    if (m.script !== undefined) fs.writeFileSync(path.join(d, 'migrate.mjs'), m.script);
    if (m.instructions !== undefined) fs.writeFileSync(path.join(d, 'INSTRUCTIONS.md'), m.instructions);
  }
  setFormat(a, names.includes('next') ? 'next' : names.sort((x, y) => x.localeCompare(y, 'en', { numeric: true })).at(-1));
  return a;
}

// A copy of the Example alone in a fresh folder, so the backups an Upgrade makes beside it can be seen.
export function lone(base = BASE) {
  const d = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-up-')), 'mine');
  fs.cpSync(base, d, { recursive: true });
  return d;
}
export const beside = (d) => fs.readdirSync(path.dirname(d)).sort();

export const OPTIONAL = '# Fill in urgency\n\nOptional: yes\n\nSet urg on open Items from what they say.\n';
export const REQUIRED = '# Split owners\n\nOptional: no\n\nSplit each shared owner into one person.\n';

// The first Migration, which brought the older feed key forms up to date. It's the oldest folder in migrations/.
export const FIRST = fs.readdirSync(path.join(REPO, 'migrations')).filter(n => n === 'next' || /^\d+(\.\d+)*$/.test(n))
  .sort((x, y) => x === 'next' ? 1 : y === 'next' ? -1 : x.localeCompare(y, 'en', { numeric: true }))[0];
export const FIRST_SCRIPT = path.join(REPO, 'migrations', FIRST, 'migrate.mjs');

// A copy of the Example in Format 0.1.0.0 with a feed key of every older form, and the files the
// first Migration should leave. Meeting T-0029 in INBOX.md loses its cal| key, so the Migration
// should give it back exactly; INBOX.md has Windows line endings, which it should keep.
export function oldForms(d) {
  plain(d);
  const inbox = read(d, 'INBOX.md').replace(/\r\n/g, '\n'), cal = /\n {2}- ref: cal\|2026-\d\d-\d\d\|mk4 fai[^\n]*/.exec(inbox)[0];
  const tasks = (form) => read(d, 'TASKS.md').replace('<!-- next-id: 32 -->', '<!-- next-id: 35 -->') + [
    '- [ ] T-0032 Print shop chat {ty:Task; urg:later; p:3; asg:2026-10-10 09:00}',
    `  - ref: teams|c40e9a12${form ? '' : '|*'}`,
    '- [ ] T-0033 Supplier day {ty:Meeting; urg:week; p:2; due:2026-10-23 11:00; asg:2026-10-10 09:00}',
    `  - ref: teams|ab12cd34${form ? '' : '|*'}`,
    '  - ref: mail|RE: Accepted:  Supplier day  agenda',
    ...(form ? [] : ['  - ref: cal|2026-10-23|supplier day agenda']),
    '  - [ ] Bring the samples',
    '',
  ].join('\n');
  const done = (form) => read(d, 'DONE.md') + [
    '- [x] T-0034 Old sync {ty:Meeting; due:2026-09-01 09:00; done:2026-09-01}',
    `  - ref: teams|ef56ab78${form ? '' : '|*'}`,
    '  - ref: mail|Old sync',
    '',
  ].join('\n');
  const ignored = (form) => read(d, 'IGNORED.md') + `teams|99aa88bb${form ? '' : '|*'} | 2026-10-01 | chatter\n- teams|77cc66dd${form ? '' : '|*'} | 2026-10-02 | more chatter\n`;
  const want = { 'TASKS.md': tasks(false), 'INBOX.md': inbox.replace(/\n/g, '\r\n'), 'DONE.md': done(false), 'IGNORED.md': ignored(false) };
  const had = { 'TASKS.md': tasks(true), 'INBOX.md': inbox.replace(cal, '').replace(/\n/g, '\r\n'), 'DONE.md': done(true), 'IGNORED.md': ignored(true) };
  Object.entries(had).forEach(([f, t]) => fs.writeFileSync(path.join(d, f), t));
  return want;
}
export const migrate = (d, ...args) => spawnSync(process.execPath, [FIRST_SCRIPT, d, ...args], { encoding: 'utf8' });

// The Example's date tool, run from the copy it shifts. A folder without the tool skips these.
export const hasDates = fs.existsSync(path.join(BASE, DATES));
export function shift(d, ...args) {
  const r = spawnSync(process.execPath, [path.join(d, DATES), ...args, d], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr };
}

// ---------------------------------------------------------------- serve
// Starts `serve` on any free port and resolves once it prints where it is listening.
// Every server is stopped when its test ends.
// With an app copy `a`, it runs that copy's helper on its connected folder; otherwise it serves `dir` with --dir.
export async function serve(t, dir, { a, env = {} } = {}) {
  const { spawn } = await import('node:child_process');
  const args = [a ? path.join(a, 'tools', 'discern.mjs') : CLI, 'serve', ...(dir ? ['--dir', dir] : []), '--port', '0'];
  const p = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, DISCERNY_DIR: '', ...env } });
  t.after(() => p.kill());
  let outText = '';
  const said = await new Promise((resolve, reject) => {
    p.stdout.on('data', (b) => { outText += b; if (outText.includes('\n')) resolve(JSON.parse(outText.split('\n')[0])); });
    p.on('exit', (code) => reject(new Error(`serve exited ${code} before listening: ${outText}`)));
  });
  return withSession(said);
}
// Adds the folder's current session, and api(path, init), a fetch that names it and the page's Origin as the page does.
export async function withSession(said) {
  const { session } = await (await fetch(new URL('api/info', said.url))).json();
  const api = (p, init = {}) => fetch(new URL(p, said.url), { ...init, headers: { 'X-Discerny-Session': session, Origin: new URL(said.url).origin, ...init.headers } });
  return { ...said, session, api };
}

// A request sent exactly as written: fetch would tidy away `..` and never sends a Host of our choosing.
export async function raw(url, reqPath, { method = 'GET', headers = {}, body } = {}) {
  const http = await import('node:http');
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: u.hostname, port: u.port, method, path: reqPath, headers }, (res) => {
      let text = '';
      res.on('data', (b) => { text += b; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

// The scripts and stylesheet the page's own tags name, so each file is covered as soon as the page loads it.
export const pageFiles = () => {
  const html = fs.readFileSync(path.join(REPO, 'discerny.html'), 'utf8');
  const names = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"|<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/g)].map(m => m[1] || m[2]);
  assert.ok(names.includes('ui/core.js') && names.includes('ui/discerny.css'), names.join());
  return names;
};
export async function servesPageFiles(url) {
  for (const name of pageFiles()) {
    const r = await raw(url, '/' + name);
    assert.equal(r.status, 200, name);
    assert.match(r.headers['content-type'], name.endsWith('.css') ? /^text\/css\b/ : /^text\/javascript\b/, name);
    assert.doesNotMatch(r.headers['cache-control'] || '', /max-age/, name);
    assert.equal(r.text, fs.readFileSync(path.join(REPO, name), 'utf8'), name);
  }
}

// Asks the server to switch folders, as the page's Change folder form does.
export const switchTo = (url, folderPath, headers = { Origin: new URL(url).origin }) =>
  fetch(new URL('api/folder', url), { method: 'PUT', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ path: folderPath }) });

// ---------------------------------------------------------------- Dismisses in DISMISSED.md
export const dismissed = (d, ...lines) => fs.writeFileSync(path.join(d, 'DISMISSED.md'), ['# Dismissed', '<!-- header -->', '', ...lines, ''].join('\n'));
export const dismissedKeys = (text) => text.split('\n').filter(l => l.startsWith('- ')).map(l => l.slice(2, l.lastIndexOf(' {')));

// A file's header comment, on one line or several, swapped for the one an older Format had.
export const withHead = (t, head) => t.replace(/^<!--(?!\s*(?:next-id|format):)[^]*?-->$/m, head);

// The Migration that moved Dismisses out of IGNORED.md: the one whose script creates DISMISSED.md.
export const DISMISS_SCRIPT = fs.readdirSync(path.join(REPO, 'migrations')).map(n => path.join(REPO, 'migrations', n, 'migrate.mjs'))
  .find(f => fs.existsSync(f) && fs.readFileSync(f, 'utf8').includes("'DISMISSED.md'"));
export const OLD_HEADS = {
  'IGNORED.md': '<!-- One line per source key never to be proposed again, ignored by a source skill or dismissed by the user: ref | YYYY-MM-DD | reason. Parse from the right (the source key may contain " | "). -->',
  'INBOX.md': '<!-- Proposals for new items from the discern-* source skills, waiting for the user to clarify them. Accept moves an item to TASKS.md; Dismiss logs it in IGNORED.md. -->',
  'SOURCES.md': '<!-- Settings and state for source skills. "## defaults" holds settings every source skill shares; each skill then keeps its own "## <source-name>" block. Times are UTC (ISO 8601); durations are ISO 8601 (PT2H, P1D). Skills change single lines through tools/discern.mjs. See SOURCE-SKILLS.md. -->',
};
// A copy of the Example as the Format had it before: Dismisses in IGNORED.md, the old header comments and no
// DISMISSED.md. INBOX.md has Windows line endings, which the Migration should keep.
export function dismissesIgnored(d) {
  fs.rmSync(path.join(d, 'DISMISSED.md'), { force: true });
  const head = (f, t) => withHead(t.replace(/\r\n/g, '\n'), OLD_HEADS[f]);
  const keep = ['mail|Bake-off Friday sign-up | 2026-09-17 | social', 'mail|Weekly digest | 2026-09-18 | not actionable', 'mail|Mk3 brochure photography – proofs | 2026-10-08 | deleted by user (T-0016)'];
  fs.writeFileSync(path.join(d, 'IGNORED.md'), ['# Ignored', OLD_HEADS['IGNORED.md'], '', keep[0],
    'mail|Toy Industry Weekly: autumn trade fair preview | 2026-09-23 | not actionable (T-0010)', keep[1],
    '- teams|19:c40e9a|1758962400999 | 2026-09-24 | not mine (T-0011)', 'mail|A | b | 2026-09-25 | duplicate (T-0012)',
    'inbox|Call the printer | 2026-09-26 | already handled (T-0013)', 'mail|Old | 2026-09-27 | dismissed (T-0014)', keep[2], ''].join('\n'));
  fs.writeFileSync(path.join(d, 'INBOX.md'), head('INBOX.md', read(d, 'INBOX.md')).replace(/\n/g, '\r\n'));
  fs.writeFileSync(path.join(d, 'SOURCES.md'), head('SOURCES.md', read(d, 'FEEDS.md')));
  fs.rmSync(path.join(d, 'FEEDS.md'));
  return keep;
}
export const migrateDismiss = (d, ...args) => spawnSync(process.execPath, [DISMISS_SCRIPT, d, ...args], { encoding: 'utf8' });

// ---------------------------------------------------------------- change Proposals in the Inbox
export const rel = (ids, o = {}) => ({ change: 'relationship', ids, 'received-datetime': '2026-10-12T08:14:00Z', why: 'Both chase the SCAR-031 8D report.', ...o });
export const newPerson = (o = {}) => ({ change: 'person', name: 'Jo Bloggs', email: 'jo@acme.example', company: 'Acme', title: 'Buyer', items: ['T-0027'], 'received-datetime': '2026-10-12T08:14:00Z', why: 'Asked about the dashboard.', ...o });
export const newEmail = (o = {}) => ({ change: 'email', email: 'meera.i@pennywhistle.example', person: 'P-0003', 'received-datetime': '2026-10-12T08:14:00Z', why: 'Signs as Meera Ilangovan.', ...o });
// A copy of the Example with no change Proposals of its own, so a test sees only what it proposes.
export function noChanges(d) {
  const t = read(d, 'INBOX.md'), at = t.search(/^## Changes\r?$/m);
  if (at >= 0) fs.writeFileSync(path.join(d, 'INBOX.md'), t.slice(0, at).replace(/(\r?\n)+$/, '$1'));
  return d;
}
export const changeLines = d => { const t = read(d, 'INBOX.md').replace(/\r\n/g, '\n'); return t.slice(t.search(/^## Changes$/m)).trimEnd().split('\n'); };

// The Migration that brought in change Proposals, found by what it says it does, as next or once it has its number.
export const CHANGES_SCRIPT = (() => {
  const dir = path.join(REPO, 'migrations');
  const n = fs.readdirSync(dir).find(x => fs.existsSync(path.join(dir, x, 'migrate.mjs')) && /holds change Proposals too/.test(fs.readFileSync(path.join(dir, x, 'migrate.mjs'), 'utf8')));
  return path.join(dir, n || 'next', 'migrate.mjs');
})();
export const OLD_HEADS_2 = {
  'INBOX.md': '<!-- Proposals for new items from the discern-* source skills, waiting for the user to clarify them. Accept moves an item to TASKS.md; Dismiss remembers its message in DISMISSED.md. IDs come from the next-id counter in TASKS.md. -->',
  'IGNORED.md': '<!-- One line per source key never to be proposed again, ignored by a source skill or deleted by the user: ref | YYYY-MM-DD | reason. Parse from the right (the source key may contain " | "). A Proposal the user dismisses goes in DISMISSED.md instead. -->',
};
// the headers as that Migration leaves them; a later one rewords them again
export const NEW_HEADS_2 = {
  'INBOX.md': '<!-- Proposals from the discern-* source skills, waiting for the user to clarify them. New items come first: Accept moves an item to TASKS.md; Dismiss remembers its message in DISMISSED.md. IDs come from the next-id counter in TASKS.md. Changes to records follow under "## Changes", one line each with a "- why:" sub-line: a Relationship, a new person or a new email address, which the user answers Yes or No. -->',
  'IGNORED.md': '<!-- One line per source key never to be proposed again, ignored by a source skill or deleted by the user: ref | YYYY-MM-DD | reason. Parse from the right (the source key may contain " | "). A Proposal the user dismisses goes in DISMISSED.md instead. A No to a proposed change is kept here too, as rel|<id>|<id> (either order) or person|<address>. -->',
};
export const migrateChanges = (d, ...args) => spawnSync(process.execPath, [CHANGES_SCRIPT, d, ...args], { encoding: 'utf8' });

// The Migration that turns notes into a Description and Comments and makes the user P-0001. It is found by its
// first line, whatever the build it landed in. Its tests make a small folder in the Format before it, since the
// Example is in the Format after it.
export const DESCRIPTIONS_SCRIPT = (() => {
  const dir = path.join(REPO, 'migrations');
  const n = fs.readdirSync(dir).find(x => fs.existsSync(path.join(dir, x, 'migrate.mjs')) && /^\/\/ Notes become a Description and Comments/.test(fs.readFileSync(path.join(dir, x, 'migrate.mjs'), 'utf8')));
  return path.join(dir, n, 'migrate.mjs');
})();
export const migrateNotes = (d, ...args) => spawnSync(process.execPath, [DESCRIPTIONS_SCRIPT, d, ...args], { encoding: 'utf8' });

// user: the P-id whose note says they are the user of Discerny, or none
export function notesFolder(user = 'P-0001') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-notes-'));
  const said = id => id === user ? '  - note: The user of Discerny. Head of QA.' : '  - note: Supplier quality.';
  const files = {
    'TASKS.md': ['# Tasks', '<!-- next-id: 4 -->', '',
      '- [ ] T-0001 Close the CAPA {ty:Task; who:Meera Ilangovan; urg:week; p:1}',
      '  - src: Email "CAPA" from Meera (10 Aug)',
      '  - note: Two returns reported.',
      '  - note: The effectiveness check is left.',
      '  - link: [CAPA log](https://example.test/capa)',
      '  - ref: mail|CAPA',
      '  - my: Ask Meera about the fixture.',
      '  - my: And the new jaw.',
      '  - [x] Root cause signed off',
      '  - my: Then tell Lena.',
      '- [ ] T-0002 Cancelled: Weekly QA sync {ty:Meeting; urg:week; p:2; due:2026-10-15 09:00}',
      '  - src: Calendar "Weekly QA sync" organised by Meera',
      '  - ref: cal|2026-10-15|weekly qa sync',
      '  - note: Found cancelled by the calendar Run on 2026-10-12 17:00',
      '- [ ] T-0003 Ask P-0001 and P-0004 about it {ty:Task; urg:later; p:3}',
      '  - src: Teams',
      ''].join('\r\n'),
    'PEOPLE.md': ['# People', '<!-- next-id: 5 -->', '', '## QA',
      '- Imogen Hartley {id:P-0001; title:Head of QA}', said('P-0001'),
      '- Meera Ilangovan {id:P-0003; mgr:Imogen Hartley}', '  - note: Leads EN 71 testing.', '  - note: Owns the app.', '  - hist: 2026-07-08 | Job title: a → b',
      '- Tomasz Kowalczyk {id:P-0004; mgr:Imogen Hartley}', said('P-0004'), ''].join('\n'),
    'PROJECTS.md': ['# Projects', '<!-- next-id: 2 -->', '', '- Fable Range {id:PRJ-0001; type:Project; st:Active}', '  - note: Eleven puppets.', '  - note: Go/no-go 28 Oct.', '  - link: [Site](https://example.test/fable)', ''].join('\n'),
    'SYSTEMS.md': ['# Systems', '<!-- next-id: 2 -->', '', '- QualiTrack {id:SYS-0001; type:Application; st:Live}', ''].join('\n'),
    'RELATIONSHIPS.md': ['# Relationships', '', '- P-0004 -> SYS-0001 | owns', '- T-0003 -> P-0001 | involves', ''].join('\n'),
    'SOURCES.md': ['# Sources', '', '## defaults', '- timezone: Europe/London', '- priority_people: P-0004, P-0003', '- apply_task_updates: false', '- page_cap: 10', ''].join('\n'),
    'ASK-AGENT.md': ['# Ask agent queue', '', '- P-0004 | 2026-10-11 09:00 | Ask P-0001 whether this is me', ''].join('\n'),
    'drafts/T-0003-ask.md': '# Draft – not sent\n\n- For: T-0003\n\nHi P-0004 (not P-00041),\n',
  };
  for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), t); }
  return d;
}

export const prio = (o = {}) => ({ change: 'priority', person: 'P-0005', why: 'Sent four actionable messages this week.', 'received-datetime': '2026-10-12T08:14:00Z', ...o });

// The Migration that brought in field changes and Priority person Proposals, found by what it says it does.
export const PRIORITY_SCRIPT = (() => {
  const dir = path.join(REPO, 'migrations');
  const n = fs.readdirSync(dir).find(x => fs.existsSync(path.join(dir, x, 'migrate.mjs')) && /^\/\/ A Skill now applies a change to an Item's or a Person's field itself/.test(fs.readFileSync(path.join(dir, x, 'migrate.mjs'), 'utf8')));
  return path.join(dir, n || 'next', 'migrate.mjs');
})();
export const migratePriority = (d, ...args) => spawnSync(process.execPath, [PRIORITY_SCRIPT, d, ...args], { encoding: 'utf8' });

// ---------------------------------------------------------------- SETTINGS.toml
export const SETTINGS_DEFAULTS = { priority: { 'pause-days': 28 }, score: { 'half-life-days': 30, 'high-percent': 20, 'min-people': 10 }, weights: { message: 2, comment: 2, linked: 2, reply: 1, done: 1 } };
export const withSettings = (d, text) => { fs.writeFileSync(path.join(d, 'SETTINGS.toml'), text); return d; };
export const settingProblems = (lines) => lines.filter(l => /SETTINGS\.toml/.test(l));

// The Migration that brought in SETTINGS.toml, found by what it says it does.
export const SETTINGS_SCRIPT = (() => {
  const dir = path.join(REPO, 'migrations');
  const n = fs.readdirSync(dir).find(x => fs.existsSync(path.join(dir, x, 'migrate.mjs')) && /^\/\/ The Priority pause and the Interaction score's settings now live in SETTINGS\.toml/.test(fs.readFileSync(path.join(dir, x, 'migrate.mjs'), 'utf8')));
  return path.join(dir, n || 'next', 'migrate.mjs');
})();
export const migrateSettings = (d, ...args) => spawnSync(process.execPath, [SETTINGS_SCRIPT, d, ...args], { encoding: 'utf8' });
// A folder as the Format before this Migration left it: no SETTINGS.toml, and IGNORED.md's header saying 28 days.
export const OLD_IGNORED_HEAD = ['# Ignored',
  '<!-- One line per source key never to be proposed again, ignored by a source skill or deleted by the user:',
  '     `- <source key> {ignored-date: YYYY-MM-DD; reason: not actionable}`. Parse the braces from the final " {".',
  '     A Proposal the user dismisses goes in DISMISSED.md instead.',
  '     A No to a proposed change is kept here too, as rel|<id>|<id> (either order) or person|<address>;',
  '     a No to a Priority person is kept as priority|<P-id>, and pauses them for 28 days only. -->', ''];
export function beforeSettings(eol = '\n', head = OLD_IGNORED_HEAD) {
  const d = folder();
  fs.rmSync(path.join(d, 'SETTINGS.toml'), { force: true });
  const body = read(d, 'IGNORED.md').replace(/\r\n/g, '\n').split('\n').filter(l => l.startsWith('- '));
  fs.writeFileSync(path.join(d, 'IGNORED.md'), [...head, ...body, ''].join(eol));
  return d;
}

// ---------------------------------------------------------------- INTERACTIONS.md
export const LOG = 'INTERACTIONS.md';
export const logLines = (d) => fs.existsSync(path.join(d, LOG)) ? read(d, LOG).split(/\r?\n/).filter(l => l.startsWith('- ')) : [];
// a folder with an empty log, so a test sees only what it writes
export const clean = () => { const d = folder(); fs.copyFileSync(path.join(REPO, 'new_discerny_repo', LOG), path.join(d, LOG)); return d; };

// EV-0010 is a Meeting, EV-0011 a Focus block, EV-0012 a Personal Event, and EV-0013 a Meeting in the archive
export const eachKind = () => calendar([...tracked(10, 'kind: meeting; start-datetime: 2026-10-14 10:00; status: scheduled; people-involved: Meera Ilangovan; acknowledged: no', 'origin: Calendar', 'feed-key: calid|id-10', '[ ] Book a room'),
  ...tracked(11, 'kind: focus; start-datetime: 2026-10-14 12:00; status: scheduled'), ...tracked(12, 'kind: personal; start-datetime: 2026-10-14 13:00; status: scheduled')],
  tracked(13, 'kind: meeting; start-datetime: 2026-09-01 10:00; status: scheduled; people-involved: Meera Ilangovan'));

// ---- The Migration that infers a first log, found by what it says it does.
export const LOG_SCRIPT = (() => {
  const dir = path.join(REPO, 'migrations');
  const n = fs.readdirSync(dir).find(x => fs.existsSync(path.join(dir, x, 'migrate.mjs')) && /^\/\/ A first Interaction log, inferred/.test(fs.readFileSync(path.join(dir, x, 'migrate.mjs'), 'utf8')));
  return path.join(dir, n || 'next', 'migrate.mjs');
})();
export const migrateLog = (d, ...args) => {
  const r = spawnSync(process.execPath, [LOG_SCRIPT, d, ...args], { encoding: 'utf8', env: { ...process.env, DISCERN_NOW: '2026-10-12' } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};
export const DAY1 = '2026-10-01';
export const OLD_ITEM = (id, title, meta, origin, rest = []) => [`- [ ] ${id} ${title} {type: task; ${meta}}`, ...(origin === null ? [] : [`  - origin: ${origin}`]), ...rest];
// A folder as the Format before this Migration left it, with only these Items, Relationships and people's lines to read.
export function beforeLog({ tasks = [], done = [], inbox = [], changes = [], rels = [], ignored = [], priority = 'P-0004', eol = '\n' } = {}) {
  const d = folder();
  fs.rmSync(path.join(d, LOG), { force: true });
  const put = (f, ls) => fs.writeFileSync(path.join(d, f), ls.join(eol));
  put('TASKS.md', ['# Tasks', '<!-- next-id: 900 -->', ...tasks.flat(), '']);
  put('DONE.md', ['# Done', ...done.flat(), '']);
  put('INBOX.md', ['# Inbox', ...inbox.flat(), ...(changes.length ? ['', '## Changes', ...changes] : []), '']);
  put('RELATIONSHIPS.md', ['# Relationships', ...rels, '']);
  put('IGNORED.md', ['# Ignored', ...ignored, '']);
  fs.writeFileSync(path.join(d, 'SOURCES.md'), read(d, 'FEEDS.md').replace(/^- priority-people:.*$/m, `- priority-people: ${priority}`));
  fs.rmSync(path.join(d, 'FEEDS.md'));
  return d;
}
export const inferred = (d) => logLines(d).filter(l => !l.includes(' decision '));
export const m = 'who: Meera Ilangovan; received-datetime: 2026-10-01 09:00';

// ---------------------------------------------------------------- discern score --report
export const scoreLog = (lines) => { const d = clean(); fs.appendFileSync(path.join(d, LOG), lines.join('\n') + '\n'); return d; };
export const report = (d, ...flags) => {
  const r = run(d, ['score', '--report', ...flags]);
  assert.equal(r.code, 0, r.out);
  return r.json;
};
// Events on the tests' today, and one 30 days old, which is one half-life by default.
export const SCORED_LOG = ['- 2026-10-12 P-0003 message T-0001', '- 2026-10-12 P-0003 reply T-0002', '- 2026-09-12 P-0004 message T-0003', '- 2026-10-12 P-0004 comment T-0003'];

export const decided = (decision, score, message, comment, linked, person = 'P-0003') =>
  `- 2026-10-01 ${person} decision ${decision} {score: ${score}; message: ${message}; comment: ${comment}; linked: ${linked}; reply: 0; done: 0; half-life-days: 30}`;
export const FIVE_FOR = [decided('promote', 10, 6, 2, 2), decided('promote', 10, 6, 2, 2), decided('promote', 10, 6, 2, 2), decided('yes', 6, 4, 1, 1), decided('yes', 6, 4, 1, 1)];
export const FIVE_AGAINST = [decided('no', 2, 0.5, 1, 0.5), decided('no', 2, 0.5, 1, 0.5), decided('no', 2, 0.5, 1, 0.5), decided('demote', 2, 0.5, 1, 0.5), decided('demote', 2, 0.5, 1, 0.5)];

// ---------------------------------------------------------------- the Feeds Migration
// The Migration that makes Sources Feeds and gives every time and duration in FEEDS.md a class word. It is found by
// its first line, whatever the build it landed in. Its tests make a small folder in the Format before it.
export const FEEDS_SCRIPT = (() => {
  const dir = path.join(REPO, 'migrations');
  const n = fs.readdirSync(dir).find(x => fs.existsSync(path.join(dir, x, 'migrate.mjs')) && /^\/\/ Sources become Feeds/.test(fs.readFileSync(path.join(dir, x, 'migrate.mjs'), 'utf8')));
  return path.join(dir, n || 'next', 'migrate.mjs');
})();
export const migrateFeeds = (d, ...args) => spawnSync(process.execPath, [FEEDS_SCRIPT, d, ...args], { encoding: 'utf8' });
export const OLD_SOURCES = ['# Sources', '<!-- Settings and state for source skills.', '     "## defaults" holds settings every source skill shares; each skill then keeps its own', '     "## <source-name>" block.',
  '     Times here are UTC (ISO 8601, `2026-10-29T15:05:41Z`), unlike the other files, which use local time', '     in `timezone` (`YYYY-MM-DD HH:MM`).', '     Durations are ISO 8601 (PT2H, P1D).',
  '     Skills change single lines through tools/discern.mjs.', '     See SOURCE-SKILLS.md. -->', '', '## defaults', '- timezone: Europe/London', '- priority-people: P-0007', '- page-cap: 10', '',
  '## outlook-mail', '- watermark: 2026-10-11T15:00:00Z', '- overlap: PT2H', '- exclude-subject:', '  - (?i)newsletter', '- last-run: 2026-10-11T21:14:03Z', '- last-result: fetched 11 · inbox +3',
  '- waiting-min-age: P1D', '- waiting-max-age: P21D', '- waiting-checked-through: 2026-10-10T21:14:03Z', '- split: 2026-10-09T00:00:00Z', '- gap: 2026-09-01T00:00:00Z/2026-09-03T00:00:00Z', '',
  '## outlook-calendar', '- lookahead: P14D', '- last-run: 2026-10-11T21:18:02Z', ''];
export const NEW_FEEDS = ['# Feeds', '<!-- Settings and state for feed skills.', '     "## defaults" holds settings every feed skill shares; each skill then keeps its own', '     "## <feed-name>" block.',
  '     A key ending in -utc holds a UTC time (ISO 8601, `2026-10-29T15:05:41Z`), unlike the other files,', '     which use local time in `timezone` (`YYYY-MM-DD HH:MM`).', '     A key ending in -duration holds an ISO 8601 duration (PT2H, P1D).',
  '     Skills change single lines through tools/discern.mjs.', '     See FEED-SKILLS.md. -->', '', '## defaults', '- timezone: Europe/London', '- priority-people: P-0007', '- page-cap: 10', '',
  '## outlook-mail', '- read-till-utc: 2026-10-11T15:00:00Z', '- overlap-duration: PT2H', '- exclude-subject:', '  - (?i)newsletter', '- last-run-utc: 2026-10-11T21:14:03Z', '- last-result: fetched 11 · inbox +3',
  '- waiting-min-age-duration: P1D', '- waiting-max-age-duration: P21D', '- waiting-checked-till-utc: 2026-10-10T21:14:03Z', '- split-utc: 2026-10-09T00:00:00Z', '- gap-utc: 2026-09-01T00:00:00Z/2026-09-03T00:00:00Z', '',
  '## outlook-calendar', '- lookahead-duration: P14D', '- last-run-utc: 2026-10-11T21:18:02Z', ''];
export const OLD_INBOX = ['# Inbox', '<!-- Proposals from the discern-* source skills, waiting for the user to clarify them. -->', '',
  '- [ ] T-0900 Send the sampling plan {type: task; who: Meera Ilangovan; urgency: soon; received-datetime: 2026-10-11 09:00; interaction: message; source: outlook-mail}',
  '  - origin: Email "Sampling plan" from Meera Ilangovan (11 Oct)', '  - description: Mentions source: outlook-mail and SOURCES.md in passing.', '  - source-key: mail|Sampling plan', '',
  '## Changes', '- Relate T-0900 and T-0007 {kind: related; source: outlook-mail; received-datetime: 2026-10-11 09:00}', '  - why: Both chase the sampling plan.', ''];
export const OLD_DISMISSED = ['# Dismissed', '<!-- One line per source key of a Proposal the user dismissed, kept until its source can no longer read', '     the message again: `- <source key> {source: <source name>; received-datetime: YYYY-MM-DD HH:MM;',
  '     dismissed-date: YYYY-MM-DD; reason: not actionable}`, local time in `timezone`.', '     A line from a horizon source has `event-date: YYYY-MM-DD` in place of `received-datetime`.', '     Parse the braces from the final " {".',
  '     tools/discern.mjs removes a line on commit once its source has moved past it. -->', '', '- mail|Toy fair preview {source: outlook-mail; received-datetime: 2026-10-11 09:14; dismissed-date: 2026-10-11; reason: not actionable}', ''];
// A copy of the Example in the Format before the Feeds Migration: SOURCES.md, source-key: lines and source: fields.
export function beforeFeeds(eol = '\n') {
  const d = folder(), put = (f, ls) => fs.writeFileSync(path.join(d, f), ls.join(eol));
  fs.rmSync(path.join(d, 'FEEDS.md'), { force: true });
  put('SOURCES.md', OLD_SOURCES);
  put('INBOX.md', OLD_INBOX);
  put('DISMISSED.md', OLD_DISMISSED);
  fs.writeFileSync(path.join(d, 'TASKS.md'), read(d, 'TASKS.md').replace(/<!-- next-id: \d+ -->/,'<!-- next-id: 901 -->'));
  for (const f of ['TASKS.md', 'DONE.md']) fs.writeFileSync(path.join(d, f), read(d, f).replace(/^  - feed-key:/gm, '  - source-key:'));
  return d;
}

// ---------------------------------------------------------------- old names after the Feeds Migration
export const RENAMED_FEED_KEYS = [['watermark', 'read-till-utc'], ['waiting-checked-through', 'waiting-checked-till-utc'], ['last-run', 'last-run-utc'], ['split', 'split-utc'],
  ['gap', 'gap-utc'], ['overlap', 'overlap-duration'], ['lookahead', 'lookahead-duration'], ['waiting-min-age', 'waiting-min-age-duration'], ['waiting-max-age', 'waiting-max-age-duration']];

// ---------------------------------------------------------------- the people Migration
// The Migration that splits an Item's who, found by its first line, whatever the build it landed in. Its tests make a small folder in the Format before it.
export const PEOPLE_SCRIPT = (() => {
  const dir = path.join(REPO, 'migrations');
  const n = fs.readdirSync(dir).find(x => fs.existsSync(path.join(dir, x, 'migrate.mjs')) && /^\/\/ An Item's one who becomes/.test(fs.readFileSync(path.join(dir, x, 'migrate.mjs'), 'utf8')));
  return path.join(dir, n || 'next', 'migrate.mjs');
})();
export const migratePeople = (d, ...args) => spawnSync(process.execPath, [PEOPLE_SCRIPT, d, ...args], { encoding: 'utf8' });
export const OLD_PEOPLE = ['# People', '<!-- One record per person.', '     The name must match `who` on Items. -->', '<!-- next-id: 6 -->', '', '## Team', '- Ada Byrne {id: P-0001}', '- Ben Cole {id: P-0002}',
  '- Cy Dunn {id: P-0003}', '- Di Eves {id: P-0004}', ''];
export const OLD_INBOX_HEAD = ['# Inbox', '<!-- Proposals from the discern-* feed skills, waiting for the user to clarify them.', '     New items come first: Accept moves an item to TASKS.md; Dismiss remembers its message in', '     DISMISSED.md.',
  '     Changes to records follow under "## Changes", one line each with a "- why:" sub-line: a', '     Relationship, a new person, a new email address or a Priority person, which the user answers Yes or', '     No. -->', ''];
// A folder of the Items, Relationships and changes given, in the Format before the people Migration.
export function beforePeople({ tasks = [], inbox = [], done = [], rels = [], changes = [], people = OLD_PEOPLE, eol = '\n' } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-')), put = (f, ls) => fs.writeFileSync(path.join(d, f), ls.join(eol));
  put('TASKS.md', ['# Tasks', '<!-- next-id: 90 -->', '', ...tasks, '']);
  put('INBOX.md', [...OLD_INBOX_HEAD, ...inbox, ...(changes.length ? ['', '## Changes', ...changes] : []), '']);
  put('DONE.md', ['# Done', '', ...done, '']);
  put('PEOPLE.md', people);
  put('RELATIONSHIPS.md', ['# Relationships', '<!-- One line per Relationship, stored once (shown on both):', '     `- A ~ B {kind: related}` (symmetric) or `- A -> B {kind: <kind>}` (involves, concerns, owns, uses). -->', '', ...rels, '']);
  return d;
}
// The folder's Item lines and, under them, their Comments' fields, after the Migration
export function afterPeople(x) {
  const d = beforePeople(x), w = migratePeople(d, '--write');
  assert.equal(w.status, 0, w.stderr);
  const lines = f => read(d, f).split('\n').filter(l => /^- (\[|[A-Z]+-\d+ (->|~)|Relate|Add|New)|^ {2}- comment/.test(l));
  return { d, out: w.stdout, tasks: lines('TASKS.md'), inbox: lines('INBOX.md'), done: lines('DONE.md'), rels: lines('RELATIONSHIPS.md') };
}

// ---------------------------------------------------------------- the calendar Migration
// The Migration that makes Events of Meetings, found by its first line, whatever the build it landed in. Its tests make a small folder in the Format before it.
export const CALENDAR_SCRIPT = (() => {
  const dir = path.join(REPO, 'migrations');
  const n = fs.readdirSync(dir).find(x => fs.existsSync(path.join(dir, x, 'migrate.mjs')) && /^\/\/ Meetings move out of the Items/.test(fs.readFileSync(path.join(dir, x, 'migrate.mjs'), 'utf8')));
  return path.join(dir, n || 'next', 'migrate.mjs');
})();
export const migrateCalendar = (d, ...args) => spawnSync(process.execPath, [CALENDAR_SCRIPT, d, ...args], { encoding: 'utf8', env: { ...process.env, DISCERN_NOW: NOW } });
export const CALENDAR_FEED = ['## outlook-calendar', '- lookahead-duration: P7D', '- exclude-subject:', '  - (?i)^focus time', '  - (?i)fellowship'];
// A folder of the lines given, in the Format before the calendar Migration. What isn't given is empty.
export function beforeCalendar({ tasks = [], inbox = [], changes = [], done = [], rels = [], asks = [], log = [], ignored = [], inter = [], feeds = CALENDAR_FEED, drafts = {}, next = 90, eol = '\n' } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-')), put = (f, ls) => fs.writeFileSync(path.join(d, f), ls.join(eol));
  put('TASKS.md', ['# Tasks', `<!-- next-id: ${next} -->`, '', ...tasks, '']);
  put('INBOX.md', ['# Inbox', '', ...inbox, ...(changes.length ? ['', '## Changes', ...changes] : []), '']);
  put('DONE.md', ['# Done', '', ...done, '']);
  put('PEOPLE.md', ['# People', '', '## Team', '- Ada Byrne {id: P-0001}', '- Ben Cole {id: P-0002}', '- Cy Dunn {id: P-0003}', '']);
  put('PROJECTS.md', ['# Projects', '', '- Relaunch {id: PRJ-0001}', '']);
  put('SYSTEMS.md', ['# Systems', '', '- Ledger {id: SYS-0001}', '']);
  put('RELATIONSHIPS.md', ['# Relationships', '<!-- One line per Relationship: `- A ~ B {kind: related}` or `- A -> B {kind: <kind>}` (concerns, owns, uses). -->', '', ...rels, '']);
  put('ASK-AGENT.md', ['# Ask agent queue', '', ...asks, '']);
  put('ASK-AGENT-LOG.md', ['# Ask agent log', '', ...log, '']);
  put('IGNORED.md', ['# Ignored', '', ...ignored, '']);
  put('INTERACTIONS.md', ['# Interactions', '<!-- One line per event: `- YYYY-MM-DD P-#### <kind> T-####`, the kind being message, comment, linked, reply or done. -->', '', ...inter, '']);
  put('FEEDS.md', ['# Feeds', '', '## defaults', '- timezone: Europe/London', '', ...feeds, '']);
  fs.writeFileSync(path.join(d, 'DISCERNY.md'), `# Discerny data folder\n\n<!-- format: ${FORMAT} -->\n`);
  Object.entries(drafts).forEach(([n, ls]) => { fs.mkdirSync(path.join(d, 'drafts'), { recursive: true }); put(path.join('drafts', n), ls); });
  return d;
}
// The folder after the Migration: f(file) -> the lines from its first entry on
export function afterCalendar(x) {
  const d = beforeCalendar(x), w = migrateCalendar(d, '--write');
  assert.equal(w.status, 0, w.stderr);
  const none = n => !/^- /m.test(read(d, n));
  const f = n => { const ls = read(d, n).split('\n'); return none(n) ? [] : ls.slice(ls.findIndex(l => /^- |^## Ch/.test(l))).filter(Boolean); };
  return { d, out: w.stdout, f, none };
}
export const WAS = (id) => ['  - comment: {added-datetime: 2026-10-12 16:00; author: agent}', `    Was ${id}.`];
export const checked = (d) => { const c = run(d, ['check']); assert.equal(c.code, 0, c.out); assert.deepEqual(c.json.warnings, []); };

// A Meeting in each file, and everything that can name one
export const RICH = {
  tasks: [
    '- [ ] T-0001 Board review {type: meeting; raised-by: Ben Cole; people-involved: Cy Dunn, Unassigned; waiting-on: Ada Byrne; projects: PRJ-0001; tags: Money; urgency: soon; priority: high; due-date: 2026-10-20; due-time: 10:00; status: waiting; dependencies: T-0002, T-0005; received-datetime: 2026-10-01 09:00; interaction: message; kept: this}',
    '  - origin: Email "Board"', '  - description: Bring the pack.', '    And the minutes.', '  - link: [Pack](drafts/T-0001-pack.md)', '  - feed-key: cal|2026-10-20|board review', '  - feed-key: calid|AAA',
    '  - comment: {added-datetime: 2026-10-05 09:00; author: calendar; acknowledged: no; changed: due-date; from: 2026-10-19; to: 2026-10-20}', '    Moved in the calendar.',
    '  - comment: {added-datetime: 2026-10-05 09:00; author: calendar; acknowledged: no; changed: due-time; from: 09:00; to: 10:00}', '    Moved in the calendar.',
    '  - [x] Book the room', '  - [ ] Print the pack',
    '- [ ] T-0002 Write the pack {type: task; urgency: soon}',
    '- [ ] T-0003 Act on it {type: task; urgency: later; dependencies: T-0001 T-0002}',
    '- [ ] T-0004 Prepare the numbers {type: task; urgency: soon}', '  - feed-key: cal|2026-10-20|board review|prep',
    '- [ ] T-0005 Some day catch-up {type: meeting; people-involved: Cy Dunn; urgency: later}', '  - [ ] Pick a day'],
  inbox: ['- [ ] T-0010 Supplier call {type: meeting; raised-by: Cy Dunn; urgency: soon; priority: medium; due-date: 2026-10-15; received-datetime: 2026-10-11 09:00; interaction: message; feed: outlook-mail}', '  - [ ] Read the quote',
    '- [ ] T-0011 Get ready for the board {type: task; urgency: soon; interaction: none}', '  - feed-key: cal|2026-10-20|Board review|prep',
    '- [ ] T-0012 Prepare for Supplier call {type: task; urgency: soon; interaction: none}'],
  changes: ['- Relate T-0011 and T-0001 {kind: related; feed: outlook-calendar; event-date: 2026-10-20}', '  - why: Prep.', '- Relate T-0002 and T-0010 {kind: related; feed: outlook-mail; received-datetime: 2026-10-11 09:00}', '  - why: Same.',
    '- Add Ben Cole (P-0002) to the people involved in T-0010 {feed: outlook-mail; received-datetime: 2026-10-11 09:00}', '  - why: Copied.', '- New person Eli Fox {email: e@x.example; items: T-0002, T-0001; feed: outlook-mail; received-datetime: 2026-10-11 09:00}', '  - why: Wrote.'],
  done: ['- [x] T-0020 Kick-off {type: meeting; people-involved: Cy Dunn; urgency: soon; priority: medium; due-date: 2026-09-12; done-date: 2026-09-12}', '  - feed-key: cal|2026-09-12|kick-off', '  - [x] Slides',
    '- [x] T-0021 Old kick-off {type: meeting; urgency: soon; priority: medium; due-date: 2026-09-11; due-time: 11:00; done-date: 2026-09-11}', '- [x] T-0022 Prepare for Kick-off {type: task; done-date: 2026-09-10}', '  - feed-key: cal|2026-09-12|kick-off'],
  rels: ['- T-0001 ~ T-0004 {kind: related}', '- T-0002 ~ T-0020 {kind: related}', '- T-0001 -> SYS-0001 {kind: concerns}', '- T-0002 ~ T-0004 {kind: related}'],
  asks: ['- T-0001 {requested-datetime: 2026-10-12 09:00}', '    Is T-0001 on?', '- T-0002 {requested-datetime: 2026-10-12 09:00}', '    Yes?'],
  log: ['- T-0001 {requested-datetime: 2026-10-10 09:00; actioned-datetime: 2026-10-10 10:00}', '  - request: Draft it for T-0001', '  - result: Wrote drafts/T-0001-pack.md (not sent)'],
  ignored: ['- rel|T-0001|T-0020 {ignored-date: 2026-10-01}', '- mail|x {ignored-date: 2026-10-01; reason: deleted by user (T-0001)}'],
  inter: ['- 2026-10-01 P-0002 message T-0001', '- 2026-09-12 P-0003 done T-0021 {inferred: yes}', '- 2026-10-01 P-0002 comment T-0002'],
  drafts: { 'T-0001-pack.md': ['# Draft', '', '- For: T-0001 (Board)', '', 'See T-0001.'], 'T-0002-x.md': ['# Draft', '', '- For: T-0002', ''] },
};

// The folder as a run leaves it when stopped after each of the files it writes, in turn, then picked up: it ends as an unbroken one does.
export function stoppedAnywhere(x) {
  const start = beforeCalendar(x), end = afterCalendar(x).d, order = migrateCalendar(start).stdout.split('\n').filter(l => /^\S+\.md$/.test(l));
  assert.equal(order.at(-1), 'TASKS.md');
  const all = (d) => Object.fromEntries(fs.readdirSync(d).filter(f => /\.md$/.test(f)).map(f => [f, read(d, f)]));
  for (let n = 1; n < order.length; n++) {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-'));
    fs.cpSync(start, d, { recursive: true });
    order.slice(0, n).forEach(f => fs.copyFileSync(path.join(end, f), path.join(d, f)));
    const w = migrateCalendar(d, '--write');
    assert.equal(w.status, 0, w.stderr);
    assert.deepEqual(all(d), all(end), `stopped after ${order[n - 1]}`);
  }
  assert.match(migrateCalendar(end, '--write').stdout, /^Nothing to change/);
}

// The commit before the one that gave the Example its CALENDAR.md, or HEAD while it has none
export function beforeItsCalendar() {
  const h = spawnSync('git', ['-C', DATA, 'log', '--diff-filter=A', '-1', '--format=%H', '--', 'CALENDAR.md'], { encoding: 'utf8' }).stdout?.trim();
  return h ? `${h}~1` : 'HEAD';
}
// ---------------------------------------------------------------- the prep Migration
// The Migration that makes prep a question the page asks about each Meeting, found by its first line, whatever the build it landed in.
// Its tests make a small folder in the Format before it.
export const PREP_SCRIPT = (() => {
  const dir = path.join(REPO, 'migrations');
  const n = fs.readdirSync(dir).find(x => fs.existsSync(path.join(dir, x, 'migrate.mjs')) && /^\/\/ Prep for a Meeting is asked about on the page/.test(fs.readFileSync(path.join(dir, x, 'migrate.mjs'), 'utf8')));
  return path.join(dir, n || 'next', 'migrate.mjs');
})();
export const migratePrep = (d, ...args) => spawnSync(process.execPath, [PREP_SCRIPT, d, ...args], { encoding: 'utf8', env: { ...process.env, DISCERN_NOW: NOW } });
export const PREP_PEOPLE = ['# People', '', '## Team', '- Ada Byrne {id: P-0001; emails: Ada@x.example}', '- Ben Cole {id: P-0002; emails: Ben.Cole@x.example, ben@home.example}', '- Cy Dunn {id: P-0003}', ''];
export const PREP_RELS_HEAD = ['# Relationships', '<!-- One line per Relationship, stored once (shown on both):',
  '     `- A ~ B {kind: related}` (symmetric) or `- A -> B {kind: <kind>}` (concerns, owns, uses, prepares).',
  '     Validate: both IDs exist, no duplicates, nothing related to itself.', '     `dependencies` on Items are separate. -->', ''];
// A folder of the lines given, in the Format before the prep Migration. What isn't given is empty.
export function beforePrep({ events = [], archive = [], dismissed = [], rels = [], eol = '\n', ...rest } = {}) {
  const d = beforeCalendar({ eol, ...rest }), put = (f, ls) => fs.writeFileSync(path.join(d, f), ls.join(eol));
  put('CALENDAR.md', ['# Calendar', '<!-- next-id: 50 -->', '', ...events, '']);
  put('CALENDAR-ARCHIVE.md', ['# Calendar archive', '', ...archive, '']);
  put('PEOPLE.md', PREP_PEOPLE);
  put('RELATIONSHIPS.md', [...PREP_RELS_HEAD, ...rels, '']);
  put('DISMISSED.md', ['# Dismissed', '', ...dismissed, '']);
  return d;
}
// The folder after the Migration: f(file) -> the lines from its first entry on
export function afterPrep(x) {
  const d = beforePrep(x), w = migratePrep(d, '--write');
  assert.equal(w.status, 0, w.stderr);
  const f = n => { const ls = read(d, n).split('\n'); const i = ls.findIndex(l => /^- |^## Ch/.test(l)); return i < 0 ? [] : ls.slice(i).filter(Boolean); };
  return { d, out: w.stdout, f };
}
export const PEV = (n, title, start, meta, origin) => [`- EV-00${String(n).padStart(2, '0')} ${title} {kind: meeting; start-datetime: ${start}; status: scheduled${meta ? '; ' + meta : ''}}`, ...(origin ? [`  - origin: ${origin}`] : [])];

// ---------------------------------------------------------------- check on the calendar files
// A folder with the Events given (what each line says after its ID and title, then its sub-lines), and check run on it
export function checkCalendar({ events = [], archive = [], next = 50, ...rest }) {
  const d = beforeCalendar({ tasks: ['- [ ] T-0001 Write it {type: task}'], ...rest });
  fs.writeFileSync(path.join(d, 'CALENDAR.md'), ['# Calendar', ...(next ? [`<!-- next-id: ${next} -->`] : []), '', ...events, ''].join('\n'));
  fs.writeFileSync(path.join(d, 'CALENDAR-ARCHIVE.md'), ['# Calendar archive', '', ...archive, ''].join('\n'));
  const r = run(d, ['check']);
  return { ...r, errors: r.json.errors, warnings: r.json.warnings };
}
export const EV = (n, meta = '', kind = 'meeting') => `- EV-000${n} Hush${n} {kind: ${kind}; start-datetime: 2026-10-20 10:00; status: scheduled${meta && '; ' + meta}}`;

// The text an agent or a User reads, and the app's own code, without the Migrations and the tests, which still meet the old Format.
export const shipped = () => spawnSync('git', ['-C', REPO, 'ls-files'], { encoding: 'utf8' }).stdout.split('\n')
  .filter(f => /\.(md|json|mjs|js|html|toml)$/.test(f) && !/^(migrations|tools\/test)\/|^CHANGELOG\.md$/.test(f));

