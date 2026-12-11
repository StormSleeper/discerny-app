// The ops concern: every change to Items and Records, with undo, ending in a save; reading the folder into state; and
// toasts. It uses only core, files and model. It never builds markup, reads the DOM, navigates or moves focus: where a
// change has to redraw the page it fires the redraw hook. Everything it shares is on D.ops, and the rest stays private to this file.
(function () {
'use strict';
var S = D.model.S;

/* ===================== reading and writing one file's model ===================== */
var PARSE = { tasks: parse, inbox: parse, done: parse, calendar: evParse, calarchive: evParse, people: pParse, projects: eParse, systems: eParse, rels: rParse, asks: aParse, asklog: function (t) { return { text: String(t || '') }; }, ignored: function (t) { return { text: String(t || '') }; }, dismissed: function (t) { return { text: String(t || '') }; }, settings: function (t) { return { text: String(t || '') }; }, interactions: function (t) { return { text: String(t || '').replace(/\r\n/g, '\n') }; } };
function serKey(k, m) {
  if (k === 'tasks' || k === 'inbox' || k === 'done') return serialize(m);
  if (k === 'calendar' || k === 'calarchive') return evSerialize(m);
  if (k === 'people') { ensurePIds(m); return pSerialize(m); }
  if (k === 'projects') { ensureEIds(m, 'PRJ'); return eSerialize(m); }
  if (k === 'systems') { ensureEIds(m, 'SYS'); return eSerialize(m); }
  if (k === 'rels' || k === 'asks') return m.lines.length ? m.lines.join('\n') + '\n' : '';
  return m.text;
}

/* ===================== file input/output ===================== */
// Each feed's block in FEEDS.md -> {name, lastRun, prepSignals}. prep-signals, a regular expression or a list of them, is matched
// without regard to case, so the (?i) one may start with is taken off.
function parseFeeds(text) {
  var out = [], cur = null, inSig = false;
  var sig = function (p) { p = p.trim().replace(/^\(\?[ims]+\)/, ''); if (p) cur.prepSignals.push(p); };
  String(text || '').replace(/\r/g, '').split('\n').forEach(function (ln) {
    var h = /^## (.+)$/.exec(ln);
    if (h) { cur = { name: h[1].trim(), lastRun: '', prepSignals: [] }; out.push(cur); inSig = false; return; }
    if (!cur) return;
    var item = /^\s+- (.*)$/.exec(ln);
    if (inSig && item) { sig(item[1]); return; }
    inSig = false;
    var m = /^- last-run-utc:\s*(\S+)/.exec(ln);
    if (m) cur.lastRun = m[1];
    var p = /^- prep-signals:(.*)$/.exec(ln);
    if (p) { if (p[1].trim()) sig(p[1]); else inSig = true; }
  });
  return out;
}
/* A file caught while another program rewrites it can read as empty or cut short. Saving on top of that
   would lose data, so such reads are retried until the file settles, and refused if it stays empty. */
var BASE = {};
function countOf(k, m) {
  if (k === 'tasks' || k === 'inbox' || k === 'done') return m.items.length;
  if (k === 'calendar' || k === 'calarchive') return m.events.length;
  if (k === 'people') return m.people.length;
  if (k === 'projects' || k === 'systems') return m.ents.length;
  if (k === 'rels' || k === 'asks') return m.lines.length;
  var t = String(m.text || '');
  return t.trim() ? t.split('\n').length : 0;
}
function looksWrong(k, text, m) {
  var b = BASE[k];
  if (!b) return '';
  if (!String(text).trim()) return FILES[k] + ' is empty or missing';
  var n = countOf(k, m);
  if (b >= 4 && n < b / 2) return FILES[k] + ' suddenly has ' + n + ' records instead of ' + b;
  return '';
}
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
async function readStable(k, first) {
  var text = first != null ? first : await D.files.readText(FILES[k]), m = PARSE[k](text), why = looksWrong(k, text, m);
  for (var i = 0; why && i < 4; i++) {
    await sleep(300 * (i + 1));
    var t2 = await D.files.readText(FILES[k]), m2 = PARSE[k](t2), w2 = looksWrong(k, t2, m2);
    if (!w2) return { text: t2, m: m2 };
    if (t2 === text && t2.trim()) return { text: t2, m: m2 };
    text = t2; m = m2; why = w2;
  }
  if (why) { var e = new Error(why + '. Nothing was saved, so nothing was overwritten. If you emptied it on purpose, reload Discerny'); e.name = 'FileLooksWrong'; throw e; }
  return { text: text, m: m };
}
async function loadAll() {
  var t = {};
  for (var i = 0; i < WATCH.length; i++) t[WATCH[i]] = await D.files.readText(WATCH[i]);
  var keys = ['tasks', 'inbox', 'done', 'calendar', 'calarchive', 'people', 'projects', 'systems', 'rels', 'asks'];
  for (var j = 0; j < keys.length; j++) { var k = keys[j]; if (looksWrong(k, t[FILES[k]], PARSE[k](t[FILES[k]]))) t[FILES[k]] = (await readStable(k, t[FILES[k]])).text; }
  var out = {
    tasks: parse(t['TASKS.md']), inbox: parse(t['INBOX.md']), done: parse(t['DONE.md']),
    calendar: evParse(t['CALENDAR.md']), calarchive: evParse(t['CALENDAR-ARCHIVE.md']),
    people: pParse(t['PEOPLE.md']), projects: eParse(t['PROJECTS.md']), systems: eParse(t['SYSTEMS.md']),
    rels: rParse(t['RELATIONSHIPS.md']), asks: aParse(t['ASK-AGENT.md']),
    log: logParse(t['ASK-AGENT-LOG.md']), feeds: parseFeeds(t['FEEDS.md']),
    drafts: await D.files.readDrafts(), asklog: { text: t['ASK-AGENT-LOG.md'] }, ignored: { text: '' }, dismissed: { text: '' }, settings: { text: t['FEEDS.md'] }, interactions: PARSE.interactions(t['INTERACTIONS.md'])
  };
  keys.forEach(function (k) { BASE[k] = countOf(k, out[k]); });
  return out;
}

/* ===================== operations =====================
   Every change is one operation: a function applied first to the in-memory model (so the
   screen updates at once) and then, in order, to a fresh read of the files on disk. Files are
   written only when the operation changed them. */
function op(label, keys, fn) { return { label: label, keys: keys, fn: fn }; }
var MERGE_KEYS = ['tasks', 'inbox', 'done', 'rels', 'asks', 'asklog', 'ignored', 'interactions'];
// What an operation that writes to the Interaction log also needs: who can get credit, and the log.
var LOG_KEYS = ['people', 'interactions'];
// projects comes first, so a conversion that stopped part way can be told by its Project
var CONVERT_KEYS = ['projects', 'tasks', 'inbox', 'done', 'rels'].concat(LOG_KEYS);
function insertById(items, it) { for (var k = 0; k < items.length; k++) { if (items[k].id > it.id) { items.splice(k, 0, it); return; } } items.push(it); }
/* Where an undo puts back a line an op takes out: the keys of the lines before and after it, '' at either end. lastPlace keeps the
   place each line last had in each list it was taken out of, its model's key, so that lines put back by their Undos out of order
   still land in their order. */
var lastPlace = {};
// With gone, the keys an op takes out along with it: the line after is the next that stays, as those before go back first
function placeIn(keys, k, list, gone) {
  var j = k + 1;
  while (j < keys.length && gone && gone.indexOf(keys[j]) >= 0) j++;
  var at = { list: list, prev: k > 0 ? keys[k - 1] : '', next: j < keys.length ? keys[j] : '' };
  (lastPlace[list] = lastPlace[list] || {})[keys[k]] = at;
  return at;
}
// Whether key was on side of x when last taken out: its line before ('prev') or after ('next') was x, or one on that side of x
function wasBy(list, key, side, x, seen) {
  var a = (lastPlace[list] || {})[key];
  if (!a || !a[side]) return false;
  if (a[side] === x) return true;
  seen = seen || {};
  if (seen[key]) return false;
  seen[key] = true;
  return wasBy(list, a[side], side, x, seen);
}
/* Where in keys to put back x: after the line before it, else before the line after it. When both have gone too, the same from the
   places they had, else null. Lines put back next to that one since stay on their side of x: between the two, x goes before the first
   that was after it, else after the last that was before it, else where order says. */
function slotIn(keys, x, at, order) {
  if (!at || typeof at !== 'object') return null;
  var j, find = function (side, walk) {
    var key = at[side], seen = {};
    while (key !== '' && keys.indexOf(key) < 0 && walk && !seen[key] && (lastPlace[at.list] || {})[key]) { seen[key] = true; key = lastPlace[at.list][key][side]; }
    return key === '' ? (side === 'prev' ? -1 : keys.length) : keys.indexOf(key) >= 0 ? keys.indexOf(key) : side === 'prev' ? -2 : -1;
  };
  var p = find('prev'), n = find('next');
  if (p === -2 && n < 0) { p = find('prev', true); n = find('next', true); }
  var after = function (j) { return wasBy(at.list, keys[j], 'prev', x); }, before = function (j) { return wasBy(at.list, keys[j], 'next', x); };
  if (p >= -1 && n > p) {
    for (j = p + 1; j < n; j++) if (after(j)) return j;
    for (j = n - 1; j > p; j--) if (before(j)) return j + 1;
    return order(p + 1, n);
  }
  if (p >= -1) { for (j = p + 1; j < keys.length && before(j); j++); return j; }
  if (n < 0) return null;
  for (j = n; j > 0 && after(j - 1); j--);
  return j;
}
// Where an undo puts back the Item or Event at k in M[key]
function placeOf(M, key, k) { var list = M[key].items || M[key].events; return placeIn(list.map(function (i) { return i.id; }), k, key); }
// Puts an Item or Event back at the place placeOf kept, or in ID order when the lines either side have gone or no place was kept
function putBack(list, x, at) {
  var keys = list.map(function (i) { return i.id; }), r = at && { list: at.list, prev: at.prev && D.model.rid(at.prev), next: at.next && D.model.rid(at.next) };
  var k = slotIn(keys, x.id, r, function (a, b) { while (a < b && keys[a] < x.id) a++; return a; });
  if (k === null) insertById(list, x); else list.splice(k, 0, x);
}
function sortById(items) { items.sort(function (a, b) { return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0); }); }
function relRefresh(R) { R.rels = rParse(R.lines.join('\n')).rels; }
function askRefresh(A) { A.notes = aParse(A.lines.join('\n')).notes; }
function addLines(text, lines) {
  var t = String(text || ''), have = t.split('\n'), add = lines.filter(function (l, k) { return have.indexOf(l) < 0 && lines.indexOf(l) === k; });
  if (!add.length) return t;
  if (t && t.slice(-1) !== '\n') t += '\n';
  return t + add.map(function (l) { return l + '\n'; }).join('');
}
function dropLines(text, lines) {
  var arr = String(text || '').split('\n');
  for (var i = lines.length - 1; i >= 0; i--) { var k = arr.lastIndexOf(lines[i]); if (k >= 0) arr.splice(k, 1); }
  return arr.join('\n');
}
// Container refs stand for a whole chat or thread ("related" on a task), so they are never logged as a blanket ignore.
// New form: any scheme ending in |*; legacy form: a bare two-part teams|chat-prefix.
function ignorable(refs) { return refs.filter(function (r) { return !/\|\*$/.test(r) && !/^teams\|[^|]+$/.test(r); }); }
// A DISMISSED.md line: a dated cal feed key is cleared by its event's date, any other by when the message came in, when that is a real date.
function dismissLine(it, ref, why) {
  var ev = /^cal\|(\d{4}-\d{2}-\d{2})\|/i.exec(ref), f = [];
  if (it.meta.feed) f.push('feed: ' + it.meta.feed);
  if (ev) f.push('event-date: ' + ev[1]);
  else if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(it.meta['received-datetime'] || '') && realDay(it.meta['received-datetime'].slice(0, 10))) f.push('received-datetime: ' + it.meta['received-datetime']);
  f.push('dismissed-date: ' + D.model.todayStr(), 'reason: ' + why);
  return '- ' + ref + ' {' + f.join('; ') + '}';
}
// The first lines of the change Proposals in post, and where each starts
function changeKeys(p) { var c = { keys: [], at: [] }; p.forEach(function (l, j) { if (/^- /.test(l)) { c.keys.push(l); c.at.push(j); } }); return c; }
// Where an undo puts back the change Proposal at k in post
function changePlace(p, k, gone) { var c = changeKeys(p); return placeIn(c.keys, c.keys.indexOf(p[k]), 'changes', gone); }
// A change Proposal's lines in the Inbox model's post: dropped once answered, put back by an undo. The heading goes with the last one.
// st.place keeps where it was, for putChangeAt.
function dropChange(m, line, st) {
  var p = m.post || [], k = p.indexOf(line), n = 1;
  if (k < 0) return false;
  if (st) st.place = changePlace(p, k);
  while (k + n < p.length && /^ {2,}\S/.test(p[k + n])) n++;
  p.splice(k, n);
  if (!p.some(function (l) { return /^- /.test(l); })) m.post = [];
  return true;
}
function putChange(m, lines) {
  var p = m.post = m.post || [];
  if (p.indexOf(lines[0]) >= 0) return;
  if (!p.length) p.push(CHANGES_HEAD);
  while (p.length > 1 && !p[p.length - 1].trim()) p.pop();
  Array.prototype.push.apply(p, lines);
}
// puts a change Proposal back at the place changePlace kept, or at the end when the ones either side have gone
function putChangeAt(m, lines, at) {
  var p = m.post || [], c = changeKeys(p);
  if (p.indexOf(lines[0]) >= 0) return;
  var k = c.keys.length ? slotIn(c.keys, lines[0], at, function (a, b) { return b; }) : null;
  if (k === null || k >= c.keys.length) { putChange(m, lines); return; }
  p.splice.apply(p, [c.at[k], 0].concat(lines));
}
function noLine(c) { return ignoredLine(changeKey(c), D.model.todayStr(), 'the user said no'); }
// the same history line: its date, field and old → new
function sameHist(b, h) { var f = b.f || {}; return b.k === 'history' && b.v === h.v && f['changed-date'] === h.f['changed-date'] && (f.changed || '') === (h.f.changed || ''); }
function withEmail(p, addr, on) {
  var ems = csv(p.meta.emails), l = addr.toLowerCase(), has = ems.some(function (e) { return e.toLowerCase() === l; });
  if (on && !has) ems.push(addr);
  if (!on) ems = ems.filter(function (e) { return e.toLowerCase() !== l; });
  if (ems.length) p.meta.emails = ems.join(', '); else delete p.meta.emails;
}
function findSub(it, idx, text) {
  var subs = getSub(it, 'sub');
  if (subs[idx] && subs[idx].v === text) return subs[idx];
  return subs.filter(function (s) { return s.v === text; })[0] || null;
}
// the Comment at idx among an Item's or Record's Comments, or, when the files have moved it, the one with its text
function findComment(x, idx, text) {
  var list = commentsOf(x);
  if (list[idx] && list[idx].v === text) return list[idx];
  return list.filter(function (c) { return c.v === text; })[0] || null;
}
// which files an Item, Event or Record lives in
function recKeys(id) { var k = kindOf(id); return k === 'T' ? D.model.ANY : k === 'EV' ? D.model.CAL : k === 'P' ? ['people'] : [D.model.EDEF[k].key]; }
function withInbox(keys) { return union(keys, ['inbox']); }
// what adding a Person from a Proposal, or undoing it, can change
function personKeys(c, o) {
  var evs = csv(c.fields.items).some(function (x) { return kindOf(x) === 'EV'; });
  return ['inbox', 'people', 'tasks', 'done', 'rels', 'interactions'].concat(evs ? D.model.CAL : [], o.priority ? ['settings'] : []);
}
function maxTaskId(M) {
  var n = nextId(M.tasks);
  ['inbox', 'done'].forEach(function (k) { if (M[k]) M[k].items.forEach(function (i) { var v = parseInt(i.id.slice(2), 10); if (v >= n) n = v + 1; }); });
  return n;
}
function remapLine(line) { return String(line).replace(/\b(?:T|EV|P|PRJ|SYS)-\d+\b/g, function (x) { return D.model.rid(x); }); }
function noteAlias(from, to) { if (from && to && from !== to && D.model.rid(from) !== to) { D.model.ALIAS[from] = to; D.model.aliasNews.push([from, to]); } }
function clash(id, a, b) { var e = new Error(id + ' is used by two different items (“' + a + '” and “' + b + '”). Give one of them a new number in the files, then try again'); e.name = 'IdClash'; return e; }
// The Items and, for a Project, the Events that can name a Record being deleted or restored. A step of another op may hold no Events.
function projectKeys(kind) { return D.model.ANY.concat(kind === 'PRJ' ? D.model.CAL : []); }
function eachInProjects(M, fn) {
  D.model.ANY.forEach(function (k) { M[k].items.forEach(fn); });
  D.model.CAL.forEach(function (k) { if (M[k]) M[k].events.forEach(fn); });
}
// Takes out the Relationships, Agent requests and change Proposals that name x, keeping each in st for putNaming with where it was,
// so it goes back there.
function dropNaming(M, x, st) {
  var gone = [], asks = [], names = function (l) { var r = REL_RE.exec(l); return !!r && (r[1] === x || r[3] === x); };
  var relsOut = M.rels.lines.filter(names), asksOut = M.asks.lines.filter(function (l) { var r = NOTE_RE.exec(l); return !!r && r[1] === x; });
  M.rels.lines = M.rels.lines.filter(function (l, at, all) { if (!names(l)) return true; gone.push([l, null, at, entryPlace(all, at, REL_RE, 'rels', relsOut)]); return false; });
  if (gone.length) { st.rels = gone; relRefresh(M.rels); }
  M.asks.lines = M.asks.lines.filter(function (l, at, all) { var r = NOTE_RE.exec(l); if (!r || r[1] !== x) return true; asks.push([l, null, at, entryPlace(all, at, NOTE_RE, 'asks', asksOut)]); return false; });
  if (asks.length) { st.asks = asks; askRefresh(M.asks); }
  dropChanges(M.inbox, D.model.changesOn(M.inbox, x), st);
}
// Drops the change Proposals cs, keeping each in st.post with where it was, for putChanges
function dropChanges(m, cs, st) {
  var p = m.post || [], out = cs.map(function (c) { return c.line; }), post = cs.map(function (c) { return { line: c.line, lines: c.lines, at: changePlace(p, p.indexOf(c.line), out) }; });
  post.forEach(function (c) { dropChange(m, c.line); });
  if (post.length) st.post = post;
}
function putChanges(m, st) { (st.post || []).forEach(function (c) { putChangeAt(m, c.lines, c.at); }); }
// The entries among lines, those re matches, and where each is
function entriesOf(lines, re) { var e = { keys: [], at: [] }; lines.forEach(function (l, j) { if (re.exec(l)) { e.keys.push(l); e.at.push(j); } }); return e; }
// Where an undo puts back the entry at k in lines, the model's under key
function entryPlace(lines, k, re, key, gone) { var e = entriesOf(lines, re); return placeIn(e.keys, e.keys.indexOf(lines[k]), key, gone); }
// Puts back w, [line, null, its index, its entryPlace], between the entries either side of it, or at its index when both have gone
function putEntry(lines, w, re) {
  if (lines.indexOf(w[0]) >= 0) return;
  var e = entriesOf(lines, re), k = w[3] && e.keys.length ? slotIn(e.keys, w[0], w[3], function (a, b) { return b; }) : null;
  if (k === null) swapBack(lines, [w]);
  else lines.splice(k < e.keys.length ? e.at[k] : e.at[e.at.length - 1] + 1, 0, w[0]);
}
// Puts back what dropNaming took out, but for a Relationship whose other end has gone since. Its op needs NAMING_KEYS, to see what's there.
function putNaming(M, st) {
  var there = function (w) { var r = REL_RE.exec(w[0]); return !!r && !!D.model.recIn(M, r[1]) && !!D.model.recIn(M, r[3]); };
  if (st.rels) { st.rels.filter(there).forEach(function (w) { putEntry(M.rels.lines, w, REL_RE); }); relRefresh(M.rels); }
  if (st.asks) { st.asks.forEach(function (w) { putEntry(M.asks.lines, w, NOTE_RE); }); askRefresh(M.asks); }
  putChanges(M.inbox, st);
}
// what may hold either end of a Relationship
var NAMING_KEYS = ['tasks', 'inbox', 'done', 'calendar', 'calarchive', 'people', 'projects', 'systems'];
function withNaming(keys) { return keys.concat(NAMING_KEYS.filter(function (k) { return keys.indexOf(k) < 0; })); }
// puts back the lines an operation changed, each [before, after or null for one it took out, where it was]
function swapBack(lines, swaps) {
  swaps.forEach(function (w) {
    var k = w[1] === null ? -1 : lines.indexOf(w[1]);
    if (k >= 0) lines[k] = w[0];
    else if (lines.indexOf(w[0]) < 0) lines.splice(Math.min(w[2], lines.length && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length), 0, w[0]);
  });
  return lines;
}
/* Relationships. The same two have one Relationship at most, so a line takes the place of another between them, and st, the same one for
   the op and its undo, keeps what each line replaced: '' for nothing, and no entry when the line was there already. With keep, which an
   answer to a Proposal uses, one saying a Task prepares for a Meeting stays in place of a plain related. */
function pairOf(l) { var r = REL_RE.exec(l); return r ? [r[1], r[3]].sort().join('|') : l; }
function putRel(R, line, st, keep) {
  var l = remapLine(line), pair = pairOf(l), k = R.lines.findIndex(function (x) { return pairOf(x) === pair; }), was = k < 0 ? '' : R.lines[k];
  if (was === l || (keep && was && REL_RE.exec(was)[4] === 'prepares')) return;
  if (st) (st.put = st.put || {})[line] = was;
  if (k >= 0) R.lines[k] = l;
  else { if (!R.lines.length) R.lines = REL_HEAD.slice(); R.lines.push(l); }
  relRefresh(R);
}
function unputRel(R, line, st) {
  var k = R.lines.indexOf(remapLine(line)), was = st && st.put ? st.put[line] : '';
  if (k < 0 || (st && (!st.put || was === undefined))) return;
  if (was) R.lines[k] = remapLine(was); else R.lines.splice(k, 1);
  relRefresh(R);
}
// The ID for a new Project: the one the screen gave it, or the next free one when the files have just used that
function newPrjId(m, st) {
  var want = st.want ? D.model.rid(st.want) : null, n = eNextId(m, 'PRJ');
  if (want && D.model.idNum(want) >= n && !m.ents.some(function (e) { return e.meta.id === want; })) return want;
  var id = fmtEId('PRJ', n);
  if (want) noteAlias(want, id); else st.want = id;
  return id;
}
// Takes a conversion back out: the Item as it was and where it was, its Relationships, and no Project
function convertBack(M, id, relLines, st) {
  M.rels.lines = swapBack(M.rels.lines, st.swaps);
  relRefresh(M.rels);
  OPS.deleteEnt('PRJ', st.id).fn(M);
  var f = D.model.fItem(M, id);
  if (f) {
    M[f.k].items.splice(M[f.k].items.indexOf(f.it), 1);
    // a save that stopped between TASKS.md and INBOX.md left it in both
    M[st.was.k].items = M[st.was.k].items.filter(function (i) { return i.id !== f.it.id; });
    putBack(M[st.was.k].items, parse(st.was.text).items[0], st.was.at);
  }
  if (st.was.k === 'inbox') OPS.unaccept(id, relLines, st).fn(M);
}
function lastGroup(m) { return m.ents.length ? m.ents[m.ents.length - 1].grp : ''; }
function ensureProject(m, name, wants) {
  var key = name.toLowerCase(), want = wants[key] ? D.model.rid(wants[key]) : null;
  var e = m.ents.filter(function (x) { return x.name.toLowerCase() === key; })[0];
  if (e) { if (want && want !== e.meta.id) noteAlias(want, e.meta.id); else if (!want) wants[key] = e.meta.id; return e.meta.id; }
  var n = eNextId(m, 'PRJ'), id;
  if (want && D.model.idNum(want) >= n && !m.ents.some(function (x) { return x.meta.id === want; })) id = want;
  else { id = fmtEId('PRJ', n); if (want) noteAlias(want, id); else wants[key] = id; }
  m.ents.push({ name: name, grp: lastGroup(m), meta: { id: id, type: 'project', status: 'active' }, subs: [] });
  eSetNextId(m, Math.max(n, D.model.idNum(id) + 1));
  return id;
}
/* The Interaction log. An operation writes its events here and keeps the lines it wrote in st.logged, so its undo takes back exactly
   those. Each run overwrites st.logged, so what stays is what the last run, the save, wrote to the files. */
function logEvents(M, st, events) {
  if (!M.interactions || !events.length) return;
  var r = addInteractions(M.interactions.text, events);
  M.interactions.text = r.text;
  if (st) st.logged = (st.logged || []).concat(r.added);
}
function logBack(M, st) { if (st && st.logged && st.logged.length) M.interactions.text = dropInteractions(M.interactions.text, st.logged); }
// A decision about a Priority person, with the score and breakdown at this moment, before anything else this action writes.
function logDecision(M, st, pid, decision, today) {
  var line = decisionLine(today, pid, decision, interactionScore(M.interactions.text, pid, D.model.SET.values, today), D.model.SET.values.score['half-life-days']);
  M.interactions.text = interactionAdd(interactionText(M.interactions.text), line);
  st.logged = (st.logged || []).concat([line]);
}
// The User naming someone on an Item, in any of its three fields, links them once the Item is past the Inbox. A Proposal counts when it's
// accepted, and there a change to who raised it is remembered. was is the Item's meta before the change.
function logNamed(M, st, f, was, today) {
  if (f.k === 'inbox') { if ((f.it.meta['raised-by'] || '') !== (was['raised-by'] || '')) raisedByUser(f.it, was['raised-by'] || ''); return; }
  var old = { meta: was }, names = ITEM_PEOPLE.reduce(function (a, k) { return a.concat(namesIn(f.it, k).filter(function (n) { return namesIn(old, k).indexOf(n) < 0; })); }, []);
  union(names, []).forEach(function (n) { logEvents(M, st, linkedEvents(creditByName(M.people.people, n), f.it.id, today)); });
}
// Sets an Item's meta from patch, '' taking a key off, and gives what it was before
function setMeta(it, patch) {
  var was = Object.assign({}, it.meta);
  Object.keys(patch).forEach(function (k) { var v = patch[k] == null ? '' : String(patch[k]).replace(/[{}]/g, '').trim(); if (v === '') delete it.meta[k]; else it.meta[k] = v; });
  return was;
}
var OPS = {
  // With st, the lines it logs are kept there for unmeta to take back
  meta: function (id, patch, st) {
    var named = ITEM_PEOPLE.some(function (k) { return patch[k] !== undefined; }), day = named ? D.model.todayStr() : '';
    return op('Edit ' + id, named ? recKeys(id).concat(LOG_KEYS) : recKeys(id), function (M) {
      var f = D.model.fEntry(M, id);
      if (st) st.logged = [];
      if (!f) return;
      var was = setMeta(f.it, patch);
      // Whoever the User takes off keeps their events
      if (named) logNamed(M, st || null, f, was, day);
    });
  },
  // The undo of meta with st: puts back patch, the values from before, and takes back what that logged
  unmeta: function (id, patch, st) {
    return op('Edit ' + id, recKeys(id).concat(LOG_KEYS), function (M) {
      var f = D.model.fEntry(M, id);
      logBack(M, st);
      if (!f) return;
      var was = setMeta(f.it, patch);
      if (f.k === 'inbox') logNamed(M, null, f, was, '');
    });
  },
  // Several jobs as one, for an edit that is one to the User, and so one Undo
  each: function (jobs) {
    return op(jobs[0].label, jobs.reduce(function (a, j) { return union(a, j.keys); }, []), function (M) { jobs.forEach(function (j) { j.fn(M); }); });
  },
  // A Person added to raised-by or people-involved, by name. Given st, this is the User adding them; without it, the undo of taking them
  // off, which logs nothing.
  addName: function (id, field, name, st) {
    var day = D.model.todayStr();
    return op('Add ' + name + ' to ' + id, recKeys(id).concat(LOG_KEYS), function (M) {
      var f = D.model.fEntry(M, id);
      if (st) st.logged = [];
      if (!f) return;
      var was = Object.assign({}, f.it.meta);
      setNames(f.it.meta, field, union(namesIn(f.it, field), [name]));
      if (st || f.k === 'inbox') logNamed(M, st, f, was, day);
    });
  },
  // st, the add this undoes, takes back what that logged
  removeName: function (id, field, name, st) {
    return op('Take ' + name + ' off ' + id, recKeys(id).concat(LOG_KEYS), function (M) {
      var f = D.model.fEntry(M, id);
      logBack(M, st);
      if (!f) return;
      var was = Object.assign({}, f.it.meta);
      setNames(f.it.meta, field, namesIn(f.it, field).filter(function (n) { return n !== name; }));
      if (f.k === 'inbox') logNamed(M, null, f, was, '');
    });
  },
  title: function (id, t) { return op('Rename ' + id, D.model.ANY, function (M) { var f = D.model.fItem(M, id); if (f && t) f.it.title = t; }); },
  /* the Description and Comments of an Item or Record */
  desc: function (id, text) {
    return op('Description of ' + id, recKeys(id), function (M) { var r = D.model.recIn(M, id); if (r) setDesc(r.x, text, r.rank); });
  },
  // c: {at, author, ack, text}, stamped when the User added it, so applying it again to the files adds it once
  comment: function (id, c) {
    return op('Comment on ' + id, recKeys(id), function (M) {
      var r = D.model.recIn(M, id), t = cleanText(c.text);
      if (r && t && !commentsOf(r.x).some(function (b) { return b.f['added-datetime'] === c.at && b.f.author === c.author && b.v === t; })) addComment(r.x, c, r.rank);
    });
  },
  // idx and text pick the Comment, as findSub does for sub-tasks; the User edits only their own
  editComment: function (id, idx, text, now) {
    return op('Edit comment on ' + id, recKeys(id), function (M) {
      var r = D.model.recIn(M, id), c = r && findComment(r.x, idx, text), t = cleanText(now);
      if (c && c.f.author === 'user' && t) c.v = t;
    });
  },
  delComment: function (id, idx, text) {
    return op('Delete comment on ' + id, recKeys(id), function (M) {
      var r = D.model.recIn(M, id), c = r && findComment(r.x, idx, text);
      if (c) r.x.subs.splice(r.x.subs.indexOf(c), 1);
    });
  },
  // undoes delComment: the Comment goes back where it was among the others
  putComment: function (id, idx, c) {
    return op('Restore comment on ' + id, recKeys(id), function (M) {
      var r = D.model.recIn(M, id);
      if (!r || commentsOf(r.x).some(function (b) { return b.v === c.v && b.f['added-datetime'] === c.f['added-datetime'] && b.f.author === c.f.author; })) return;
      var list = commentsOf(r.x), b = { k: 'comment', f: Object.assign({}, c.f), v: c.v };
      if (list[idx]) r.x.subs.splice(r.x.subs.indexOf(list[idx]), 0, b); else placeSub(r.x, b, r.rank);
    });
  },
  // Acknowledged clears the Comments to acknowledge it names ([idx, text] each), and that an Event is new. An Event's Comments are logged,
  // and an Item's once it's past the Inbox. on, the undo, marks them again and takes back what that wrote, with the same st.
  ack: function (id, which, on, st) {
    var isEvent = kindOf(id) === 'EV', isItem = isEvent || kindOf(id) === 'T', day = D.model.todayStr();
    st = st || {};
    return op((on ? 'Undo acknowledge on ' : 'Acknowledge comments on ') + id, isItem ? recKeys(id).concat(LOG_KEYS) : recKeys(id), function (M) {
      var r = D.model.recIn(M, id);
      if (!on) st.logged = [];
      if (!r) return;
      var past = isItem && D.model.fEntry(M, id).k !== 'inbox';
      if (isEvent && on && st.isNew) r.x.meta.acknowledged = 'no';
      if (isEvent && !on) { st.isNew = r.x.meta.acknowledged === 'no'; delete r.x.meta.acknowledged; }
      which.forEach(function (w) {
        var c = findComment(r.x, w[0], w[1]);
        if (!c) return;
        if (on) { c.f.acknowledged = 'no'; return; }
        if (past && toAck(c)) logEvents(M, st, ackEvents(r.x, c, M.people.people, day));
        delete c.f.acknowledged;
      });
      if (on) logBack(M, st);
    });
  },
  // Undo of a Skill's field change: the field back to value, and the change Comments it names ([idx, text] each) acknowledged.
  // A Person's change gets a history line, as any change to their fields does. st keeps what it replaced, for the redo.
  fieldUndo: function (id, field, value, which, date, st) {
    return op('Undo the change to ' + field + ' on ' + id, recKeys(id), function (M) {
      var r = D.model.recIn(M, id);
      if (!r) return;
      var x = r.x, was = x.meta[field] || '';
      if (st.was === undefined) { st.was = was; st.chk = x.meta['checked-date']; }
      if (value) x.meta[field] = value; else delete x.meta[field];
      if (kindOf(id) === 'P' && st.was !== value) {
        st.hist = st.hist || histSub(date, field, st.was, value);
        if (!x.subs.some(function (b) { return sameHist(b, st.hist); })) addHistory(x, date, field, st.was, value);
        x.meta['checked-date'] = date;
      }
      which.forEach(function (w) { var c = findComment(x, w[0], w[1]); if (c) delete c.f.acknowledged; });
    });
  },
  fieldRedo: function (id, field, which, st) {
    return op('Redo the change to ' + field + ' on ' + id, recKeys(id), function (M) {
      var r = D.model.recIn(M, id);
      if (!r || st.was === undefined) return;
      var x = r.x;
      if (st.was) x.meta[field] = st.was; else delete x.meta[field];
      if (st.hist) { x.subs = x.subs.filter(function (b) { return !sameHist(b, st.hist); }); if (st.chk) x.meta['checked-date'] = st.chk; else delete x.meta['checked-date']; }
      which.forEach(function (w) { var c = findComment(x, w[0], w[1]); if (c) c.f.acknowledged = 'no'; });
    });
  },
  // Yes to a Priority person: their ID added to priority-people; st.had says it was there already, for the undo
  prioYes: function (c, st) {
    var day = D.model.todayStr();
    return op('Make ' + c.name + ' a Priority person', ['inbox', 'settings', 'interactions'], function (M) {
      st.logged = [];
      if (!dropChange(M.inbox, c.line, st)) return;
      var t = setPriority(M.settings.text, D.model.rid(c.id), true);
      if (st.had === undefined) st.had = t === M.settings.text;
      M.settings.text = t;
      logDecision(M, st, D.model.rid(c.id), 'yes', day);
    });
  },
  prioUnyes: function (c, st) {
    return op('Undo Priority person', ['inbox', 'settings', 'interactions'], function (M) {
      putChangeAt(M.inbox, c.lines, st.place);
      if (st.had === false) M.settings.text = setPriority(M.settings.text, D.model.rid(c.id), false);
      logBack(M, st);
    });
  },
  // Promote by hand, which also answers a Priority person Proposal waiting for them. st keeps what the undo must put back;
  // each run overwrites it, so what stays is what the last run, the save, found in the files.
  promote: function (id, st) {
    var day = D.model.todayStr();
    return op('Promote ' + id, ['inbox', 'settings', 'interactions'], function (M) {
      var t = setPriority(M.settings.text, D.model.rid(id), true), cs = changesOf(M.inbox.post).filter(function (c) { return c.type === 'priority' && D.model.rid(c.id) === D.model.rid(id); });
      st.had = t === M.settings.text;
      M.settings.text = t;
      delete st.post;
      dropChanges(M.inbox, cs, st);
      st.logged = [];
      logDecision(M, st, D.model.rid(id), 'promote', day);
    });
  },
  unpromote: function (id, st) {
    return op('Undo promote ' + id, ['inbox', 'settings', 'interactions'], function (M) {
      putChanges(M.inbox, st);
      if (st.had === false) M.settings.text = setPriority(M.settings.text, D.model.rid(id), false);
      logBack(M, st);
    });
  },
  // Demote by hand starts a Priority pause, with the line a No writes. addLines won't repeat a line, so st.added says whether this one is ours to undo.
  demote: function (id, line, st) {
    var day = D.model.todayStr();
    return op('Demote ' + id, ['settings', 'ignored', 'interactions'], function (M) {
      var t = setPriority(M.settings.text, D.model.rid(id), false), g = addLines(M.ignored.text, [line]);
      st.had = t !== M.settings.text;
      st.added = g !== M.ignored.text;
      M.settings.text = t;
      M.ignored.text = g;
      st.logged = [];
      logDecision(M, st, D.model.rid(id), 'demote', day);
    });
  },
  undemote: function (id, line, st) {
    return op('Undo demote ' + id, ['settings', 'ignored', 'interactions'], function (M) {
      if (st.had) M.settings.text = setPriority(M.settings.text, D.model.rid(id), true);
      if (st.added) M.ignored.text = dropLines(M.ignored.text, [line]);
      logBack(M, st);
    });
  },
  addSub: function (id, text) {
    return op('Sub-task on ' + id, D.model.ANY, function (M) {
      var f = D.model.fItem(M, id);
      if (!f) return;
      var it = f.it, last = -1;
      it.subs.forEach(function (s, k) { if (s.k === 'sub') last = k; });
      var o = { k: 'sub', v: text, x: false };
      if (last < 0) it.subs.push(o); else it.subs.splice(last + 1, 0, o);
    });
  },
  setSub: function (id, idx, text, x) {
    return op('Sub-task on ' + id, D.model.ANY, function (M) { var f = D.model.fItem(M, id); if (!f) return; var s = findSub(f.it, idx, text); if (s) s.x = !!x; });
  },
  removeSub: function (id, idx, text) {
    return op('Remove sub-task from ' + id, D.model.ANY, function (M) { var f = D.model.fItem(M, id); if (!f) return; var s = findSub(f.it, idx, text); if (s) f.it.subs.splice(f.it.subs.indexOf(s), 1); });
  },
  insertSub: function (id, idx, sub) {
    return op('Restore sub-task on ' + id, D.model.ANY, function (M) {
      var f = D.model.fItem(M, id);
      if (!f) return;
      var it = f.it, subs = getSub(it, 'sub');
      if (subs.some(function (s) { return s.v === sub.v; })) return;
      var o = { k: 'sub', v: sub.v, x: !!sub.x };
      if (idx < subs.length) it.subs.splice(it.subs.indexOf(subs[idx]), 0, o);
      else if (subs.length) it.subs.splice(it.subs.indexOf(subs[subs.length - 1]) + 1, 0, o);
      else it.subs.push(o);
    });
  },
  addTag: function (id, t) {
    return op('Tag ' + id, D.model.ANY, function (M) { var f = D.model.fItem(M, id); if (!f) return; var tags = tagsOf(f.it); if (tags.indexOf(t) < 0) tags.push(t); f.it.meta.tags = tags.join(', '); });
  },
  removeTag: function (id, t) {
    return op('Untag ' + id, D.model.ANY, function (M) {
      var f = D.model.fItem(M, id);
      if (!f) return;
      var tags = tagsOf(f.it).filter(function (x) { return x !== t; });
      if (tags.length) f.it.meta.tags = tags.join(', '); else delete f.it.meta.tags;
    });
  },
  setPrj: function (id, p, on) {
    return op('Project on ' + id, recKeys(id), function (M) {
      var f = D.model.fEntry(M, id), q = D.model.rid(p);
      if (!f) return;
      var ps = prjOf(f.it).map(D.model.rid), k = ps.indexOf(q);
      if (on && k < 0) ps.push(q);
      if (!on && k >= 0) ps.splice(k, 1);
      if (ps.length) f.it.meta.projects = ps.join(', '); else delete f.it.meta.projects;
    });
  },
  addDep: function (id, d) {
    return op('Dependency on ' + id, D.model.ANY, function (M) { var f = D.model.fItem(M, id), q = D.model.rid(d); if (!f) return; var ds = depList(f.it); if (ds.indexOf(q) < 0) ds.push(q); f.it.meta.dependencies = ds.join(', '); });
  },
  removeDep: function (id, d) {
    return op('Dependency on ' + id, D.model.ANY, function (M) {
      var f = D.model.fItem(M, id), q = D.model.rid(d);
      if (!f) return;
      var ds = depList(f.it).filter(function (x) { return x !== q && x !== d; });
      if (ds.length) f.it.meta.dependencies = ds.join(', '); else delete f.it.meta.dependencies;
    });
  },
  // back, the undo of a reopen, puts back the done events that reopen took out, in place of writing one. at, the same one for complete and
  // reopen, keeps where the Item was in TASKS.md and DONE.md, so that the one undoing the other puts it back there.
  complete: function (id, date, back, at) {
    return op('Complete ' + id, ['done', 'tasks'].concat(LOG_KEYS), function (M) {
      var x = D.model.rid(id), k = M.tasks.items.findIndex(function (i) { return i.id === x; });
      if (k < 0) return;
      var it = M.tasks.items[k], dup = M.done.items.filter(function (i) { return i.id === x; })[0];
      if (dup && dup.title !== it.title) throw clash(x, dup.title, it.title);
      if (at) at.tasks = placeOf(M, 'tasks', k);
      M.tasks.items.splice(k, 1);
      it.done = true; it.meta['done-date'] = date; delete it.meta.status;
      M.done.items = M.done.items.filter(function (i) { return i.id !== x; });
      if (at && at.done !== undefined) putBack(M.done.items, it, at.done); else M.done.items.push(it);
      if (back) M.interactions.text = restoreInteractions(M.interactions.text, back.removed);
      else logEvents(M, null, doneEvents(it, M.people.people, date));
    });
  },
  // Reopening an Item takes out its done events, which back keeps for the undo
  reopen: function (id, st, back, at) {
    return op('Reopen ' + id, ['tasks', 'done', 'interactions'], function (M) {
      var x = D.model.rid(id), k = M.done.items.findIndex(function (i) { return i.id === x; });
      if (k < 0) return;
      var gone = removeInteractions(M.interactions.text, function (e) { return e.kind === 'done' && e.item === x; });
      M.interactions.text = gone.text;
      if (back) back.removed = gone.removed;
      var it = M.done.items[k], dup = M.tasks.items.filter(function (i) { return i.id === x; })[0];
      if (dup && dup.title !== it.title) throw clash(x, dup.title, it.title);
      if (at) at.done = placeOf(M, 'done', k);
      M.done.items.splice(k, 1);
      it.done = false; delete it.meta['done-date'];
      if (st) it.meta.status = st;
      M.tasks.items = M.tasks.items.filter(function (i) { return i.id !== x; });
      if (at && at.tasks !== undefined) putBack(M.tasks.items, it, at.tasks); else insertById(M.tasks.items, it);
    });
  },
  // st keeps the lines it logged, for unaccept. Getting past the Inbox is when the Proposal's interaction, and everyone it names, count.
  accept: function (id, relLines, st) {
    var day = D.model.todayStr();
    st = st || {};
    return op('Accept ' + id, ['tasks', 'inbox', 'rels'].concat(LOG_KEYS), function (M) {
      var k = M.inbox.items.findIndex(function (i) { return i.id === id; }), came = null;
      st.logged = [];
      if (k >= 0) {
        var it = M.inbox.items[k], dup = M.tasks.items.filter(function (i) { return i.id === id; })[0];
        if (dup && dup.title !== it.title) throw clash(id, dup.title, it.title);
        st.from = placeOf(M, 'inbox', k);
        M.inbox.items.splice(k, 1);
        M.tasks.items = M.tasks.items.filter(function (i) { return i.id !== id; });
        insertById(M.tasks.items, it);
        var n = D.model.idNum(id) + 1;
        if (n > nextId(M.tasks)) setNextId(M.tasks, n);
        came = it;
      } else if (!M.tasks.items.some(function (i) { return i.id === id; })) return;
      relLines.forEach(function (l) { putRel(M.rels, l, st, true); });
      if (came) logEvents(M, st, acceptEvents(came, M.people.people, day));
    });
  },
  unaccept: function (id, relLines, st) {
    return op('Undo accept ' + id, ['inbox', 'tasks', 'rels', 'interactions'], function (M) {
      logBack(M, st);
      var k = M.tasks.items.findIndex(function (i) { return i.id === id; });
      if (k >= 0) {
        var it = M.tasks.items[k], dup = M.inbox.items.filter(function (i) { return i.id === id; })[0];
        if (dup && dup.title !== it.title) throw clash(id, dup.title, it.title);
        M.tasks.items.splice(k, 1);
        M.inbox.items = M.inbox.items.filter(function (i) { return i.id !== id; });
        putBack(M.inbox.items, it, st.from);
      }
      relLines.forEach(function (l) { unputRel(M.rels, l, st); });
    });
  },
  // st keeps where it was and the change Proposals on it, for undismiss
  dismiss: function (id, disLines, st) {
    st = st || {};
    return op('Dismiss ' + id, ['dismissed', 'inbox'], function (M) {
      var k = M.inbox.items.findIndex(function (i) { return i.id === id; });
      if (k < 0) return;
      st.at = placeOf(M, 'inbox', k);
      M.inbox.items.splice(k, 1);
      delete st.post;
      dropChanges(M.inbox, D.model.changesOn(M.inbox, id), st);
      if (disLines.length && !M.dismissed.text.trim()) M.dismissed.text = DIS_HEAD.join('\n');
      M.dismissed.text = addLines(M.dismissed.text, disLines);
    });
  },
  undismiss: function (text, disLines, st) {
    return op('Undo dismiss', ['inbox', 'dismissed'], function (M) {
      var it = parse(text).items[0];
      if (!it) return;
      if (!M.inbox.items.some(function (i) { return i.id === it.id; })) putBack(M.inbox.items, it, st.at);
      putChanges(M.inbox, st);
      M.dismissed.text = dropLines(M.dismissed.text, disLines);
    });
  },
  /* change Proposals: each answer drops the Proposal from the Inbox and makes the change, or logs a No in IGNORED.md */
  relYes: function (c, line, st) {
    return op('Relate ' + c.a + ' and ' + c.b, ['inbox', 'rels'], function (M) { if (dropChange(M.inbox, c.line, st)) putRel(M.rels, line, st, true); });
  },
  relUnyes: function (c, line, st) {
    return op('Undo relate', ['inbox', 'rels'], function (M) { putChangeAt(M.inbox, c.lines, st.place); unputRel(M.rels, line, st); });
  },
  // Yes to a Person being involved in an Item or Event: they're added to its people-involved, unless it already says they raised it or are
  // involved, which st.name staying unset tells the undo
  involvedYes: function (c, st) {
    var day = D.model.todayStr();
    return op('Add ' + c.name + ' to ' + c.item, withInbox(recKeys(c.item)).concat(LOG_KEYS), function (M) {
      var f = D.model.fEntry(M, c.item), p = M.people.people.filter(function (x) { return x.meta.id === D.model.rid(c.id); })[0];
      st.logged = [];
      if (!f || !p || !dropChange(M.inbox, c.line, st)) return;
      if (namesIn(f.it, 'raised-by').concat(namesIn(f.it, 'people-involved')).indexOf(p.name) >= 0) return;
      st.name = p.name;
      OPS.addName(c.item, 'people-involved', p.name, st).fn(M);
    });
  },
  involvedUnyes: function (c, st) {
    return op('Undo add ' + c.name, withInbox(recKeys(c.item)).concat(LOG_KEYS), function (M) {
      putChangeAt(M.inbox, c.lines, st.place);
      if (st.name) OPS.removeName(c.item, 'people-involved', st.name, st).fn(M);
    });
  },
  // A No to a Priority person is a decision, logged with the score at this moment
  changeNo: function (c, st) {
    var prio = c.type === 'priority', day = D.model.todayStr();
    return op('No to a change', prio ? ['inbox', 'ignored', 'interactions'] : ['inbox', 'ignored'], function (M) {
      st.logged = [];
      if (!dropChange(M.inbox, c.line, st)) return;
      M.ignored.text = addLines(M.ignored.text, [noLine(c)]);
      if (prio) logDecision(M, st, D.model.rid(c.id), 'no', day);
    });
  },
  changeUnno: function (c, line, st) {
    return op('Undo no', c.type === 'priority' ? ['inbox', 'ignored', 'interactions'] : ['inbox', 'ignored'], function (M) { putChangeAt(M.inbox, c.lines, st.place); M.ignored.text = dropLines(M.ignored.text, [line]); logBack(M, st); });
  },
  // st keeps what the Person had before, for the undo
  emailYes: function (c, date, st) {
    return op('Add ' + c.email + ' to ' + c.name, ['inbox', 'people'], function (M) {
      var p = M.people.people.filter(function (x) { return x.meta.id === D.model.rid(c.id); })[0];
      if (!p || !dropChange(M.inbox, c.line, st)) return;
      var old = { em: p.meta.emails || '', chk: p.meta['checked-date'] || '' };
      if (!st.old) st.old = old;
      withEmail(p, c.email, true);
      if (p.meta.emails !== old.em) addHistory(p, date, 'emails', old.em, p.meta.emails);
      p.meta['checked-date'] = date;
    });
  },
  emailUnyes: function (c, st, date) {
    return op('Undo add email', ['inbox', 'people'], function (M) {
      putChangeAt(M.inbox, c.lines, st.place);
      var p = M.people.people.filter(function (x) { return x.meta.id === D.model.rid(c.id); })[0];
      if (!p || !st.old) return;
      withEmail(p, c.email, false);
      p.subs = p.subs.filter(function (s) { var f = s.f || {}; return !(s.k === 'history' && f.changed === 'emails' && f['changed-date'] === date && s.v.slice(-c.email.length) === c.email); });
      if (st.old.chk) p.meta['checked-date'] = st.old.chk; else delete p.meta['checked-date'];
    });
  },
  // Add, or Add as Priority person: a new Person record, raised-by on the Items that named them only in their Description, people-involved
  // on the Events, and an introduction Task if asked
  personAdd: function (c, o, st) {
    var name = D.model.personName(c.name), ap = OPS.addPerson(name, 'Other'), spec = null, task = {};
    if (o.intro) spec = { title: 'Set up an introduction meeting with ' + name, meta: { type: 'task', 'people-involved': name, urgency: 'this week', priority: 'medium', 'received-datetime': o.now }, description: '', newProjects: [], date: o.date };
    var at = spec ? OPS.addTask(spec, task) : null, items = csv(c.fields.items);
    st.raised = []; st.involved = []; st.rels = [];
    return op('Add ' + c.name, personKeys(c, o), function (M) {
      st.logged = [];
      if (!dropChange(M.inbox, c.line, st)) return;
      var had = M.people.people.some(function (x) { return x.name.toLowerCase() === name.toLowerCase(); });
      ap.fn(M);
      var p = M.people.people.filter(function (x) { return x.name.toLowerCase() === name.toLowerCase(); })[0];
      if (!p) return;
      if (!had) st.created = true;
      st.pid = p.meta.id;
      withEmail(p, c.email, true);
      if (c.fields.company && !p.meta.company) p.meta.company = D.model.cleanName(c.fields.company);
      if (c.fields.title && !p.meta.title) p.meta.title = D.model.cleanName(c.fields.title);
      p.meta['checked-date'] = o.date;
      if (o.priority) logDecision(M, st, p.meta.id, 'yes', o.date);
      items.forEach(function (x) {
        var f = D.model.fEntry(M, x);
        if (!f || f.k === 'done') return;
        var on = peopleOn(f.it).indexOf(p.name) >= 0;
        if (kindOf(x) === 'EV') {
          if (!on) { setNames(f.it.meta, 'people-involved', namesIn(f.it, 'people-involved').concat([p.name])); if (st.involved.indexOf(f.it.id) < 0) st.involved.push(f.it.id); }
        } else if (!on && namesIn(f.it, 'raised-by').length) return;
        else if (!on) {
          f.it.meta['raised-by'] = p.name;
          if (st.raised.indexOf(f.it.id) < 0) st.raised.push(f.it.id);
          if (f.k === 'inbox') raisedByUser(f.it, '');
        }
        // One still in the Inbox counts when it's accepted
        if (f.k !== 'inbox') logEvents(M, st, linkedEvents(creditById(M.people.people, p.meta.id), f.it.id, o.date));
      });
      if (o.priority) M.settings.text = setPriority(M.settings.text, p.meta.id, true);
      if (!at) return;
      at.fn(M);
      st.task = task.id;
      st.logged = st.logged.concat(task.logged || []);
      var R = M.rels, n = R.lines.length;
      items.forEach(function (x) { var f = D.model.fEntry(M, x), r = f ? relLine(task.id, f.it.id) : {}; if (r.line && R.lines.indexOf(r.line) < 0) { if (!R.lines.length) R.lines = REL_HEAD.slice(); R.lines.push(r.line); if (st.rels.indexOf(r.line) < 0) st.rels.push(r.line); } });
      if (R.lines.length !== n) relRefresh(R);
    });
  },
  personUnadd: function (c, o, st) {
    return op('Undo add ' + c.name, personKeys(c, o), function (M) {
      putChangeAt(M.inbox, c.lines, st.place);
      logBack(M, st);
      var pid = D.model.rid(st.pid), p = M.people.people.filter(function (x) { return x.meta.id === pid; })[0];
      if (p && st.created) {
        var hw = pNextId(M.people);
        M.people.people = M.people.people.filter(function (x) { return x !== p; });
        pSetNextId(M.people, hw);
      } else if (p) withEmail(p, c.email, false);
      st.raised.forEach(function (x) { if (p) OPS.removeName(x, 'raised-by', p.name).fn(M); });
      st.involved.forEach(function (x) { if (p) OPS.removeName(x, 'people-involved', p.name).fn(M); });
      if (o.priority && pid) M.settings.text = setPriority(M.settings.text, pid, false);
      if (st.task) { var t = D.model.rid(st.task); M.tasks.items = M.tasks.items.filter(function (i) { return !(i.id === t && getSub(i, 'origin').some(function (b) { return /^Added /.test(b.v); })); }); }
      var R = M.rels, n = R.lines.length, drop = st.rels.map(remapLine);
      R.lines = R.lines.filter(function (l) { return drop.indexOf(l) < 0; });
      if (R.lines.length !== n) relRefresh(R);
    });
  },
  // Deletes an open Task, with its Relationships, its Agent requests and the change Proposals that name it, which go first so a save that
  // stops part way leaves nothing naming a Task that has gone, as delEvent does. Other Items' dependencies on it stay. st keeps what went.
  del: function (id, igLines, st) {
    return op('Delete ' + id, ['ignored', 'rels', 'asks', 'inbox', 'tasks'], function (M) {
      var x = D.model.rid(id), k = M.tasks.items.findIndex(function (i) { return i.id === x; });
      if (k < 0) return;
      var hw = nextId(M.tasks);
      st.at = placeOf(M, 'tasks', k);
      M.tasks.items.splice(k, 1);
      if (nextId(M.tasks) < hw) setNextId(M.tasks, hw);
      dropNaming(M, x, st);
      if (igLines.length) M.ignored.text = addLines(M.ignored.text, igLines);
    });
  },
  undel: function (text, igLines, st) {
    return op('Undo delete', withNaming(['tasks', 'ignored', 'rels', 'asks', 'inbox']), function (M) {
      var it = parse(text).items[0];
      if (!it) return;
      it.id = D.model.rid(it.id);
      if (!M.tasks.items.some(function (i) { return i.id === it.id; })) putBack(M.tasks.items, it, st.at);
      putNaming(M, st);
      if (igLines.length) M.ignored.text = dropLines(M.ignored.text, igLines);
    });
  },
  // Deletes an Event the calendar never held, with its Relationships, its Agent requests and the change Proposals that name it, which go
  // first so a save that stops part way leaves nothing naming an Event that has gone. An Event a Run has since found in the calendar stays,
  // and st.stays says so. st keeps what went.
  delEvent: function (id, igLines, st) {
    return op('Delete ' + id, ['ignored', 'rels', 'asks', 'inbox', 'calendar', 'calarchive'], function (M) {
      var f = D.model.fEntry(M, id);
      st.stays = !!f && D.model.CAL.some(function (k) { return M[k].events.some(function (e) { return e.id === f.it.id && !D.model.canDelete(e); }); });
      if (!f || st.stays) return;
      var x = f.it.id, hw = evNextId(M.calendar, M.calarchive);
      st.was = { k: f.k, text: evSerItem(f.it), at: placeOf(M, f.k, M[f.k].events.indexOf(f.it)) };
      D.model.CAL.forEach(function (k) { M[k].events = M[k].events.filter(function (e) { return e.id !== x; }); });
      if (evNextId(M.calendar, M.calarchive) < hw) setNextId(M.calendar, hw);
      dropNaming(M, x, st);
      if (igLines.length) M.ignored.text = addLines(M.ignored.text, igLines);
    });
  },
  undelEvent: function (igLines, st) {
    return op('Undo delete', withNaming(['calendar', 'calarchive', 'ignored', 'rels', 'asks', 'inbox']), function (M) {
      if (!st.was) return;
      var ev = evParse(st.was.text).events[0], m = M[st.was.k];
      if (!D.model.fEntry(M, ev.id)) {
        if (!m.events.length && !m.pre.length) m.pre = evParse((st.was.k === 'calendar' ? CAL_HEAD : CAL_ARCHIVE_HEAD).join('\n')).pre;
        putBack(m.events, ev, st.was.at);
      }
      putNaming(M, st);
      if (igLines.length) M.ignored.text = dropLines(M.ignored.text, igLines);
    });
  },
  // Convert to Deliverable: a new Project takes the Item's name, Description, URLs and Relationships to Systems, and the Item, accepted
  // first if it was a Proposal, becomes its first Task. A Project can't name or be related to a Person, so the people are named in its
  // Description and stay on the Task. st keeps what changed, for the undo, and for finishing a save that stopped part way.
  convert: function (id, relLines, at, st) {
    var accept = OPS.accept(id, relLines, st);
    return op('Convert ' + id + ' to a deliverable', CONVERT_KEYS, function (M) {
      var made = st.made ? D.model.entIn(M, 'PRJ', st.id) : null, half = !!made && eSerItem(made) === st.made;
      if (half) convertBack(M, id, relLines, st);
      var f = D.model.fItem(M, id);
      if (!f || f.k === 'done') return;
      var it = f.it, x = it.id, name = D.model.cleanName(it.title), pid = half ? st.id : newPrjId(M.projects, st);
      st.id = pid; st.was = { k: f.k, text: serItem(it), at: placeOf(M, f.k, M[f.k].items.indexOf(it)) }; st.swaps = []; st.logged = [];
      if (f.k === 'inbox') accept.fn(M);
      var ent = { name: name, grp: lastGroup(M.projects), meta: { id: pid, type: 'deliverable', status: 'active' }, subs: [] };
      var people = peopleOn(it);
      setDesc(ent, [descOf(it), people.length ? 'People: ' + people.join(', ') : ''].filter(Boolean).join('\n\n'), ENT_RANK);
      it.subs.filter(function (s) { return s.k === 'link'; }).forEach(function (s) { placeSub(ent, s, ENT_RANK); });
      it.subs = it.subs.filter(function (s) { return s.k !== 'link'; });
      setDesc(it, '', ITEM_RANK);
      M.projects.ents.push(ent);
      eSetNextId(M.projects, Math.max(eNextId(M.projects, 'PRJ'), D.model.idNum(pid) + 1));
      st.made = eSerItem(ent);
      var R = M.rels;
      R.lines = R.lines.map(function (ln, at) {
        var r = REL_RE.exec(ln);
        if (!r || r[1] !== x || kindOf(r[3]) !== 'SYS') return ln;
        var now = relLine(pid, r[3]).line;
        st.swaps.push([ln, now, at]);
        return now;
      });
      if (st.swaps.length) relRefresh(R);
      it.title = 'Define the scope of ' + pid + ' ' + name;
      if (it.meta.type) it.meta.type = 'task';
      if (it.meta.urgency === 'fyi') it.meta.urgency = 'this week';
      it.meta.projects = union(prjOf(it), [pid]).join(', ');
      addComment(it, { at: at, author: 'user', text: 'Converted into ' + pid + '.' }, ITEM_RANK);
    });
  },
  unconvert: function (id, relLines, st) {
    return op('Undo convert ' + id, CONVERT_KEYS, function (M) { if (st.made) convertBack(M, id, relLines, st); });
  },
  // Merge: duplicate did folded into sid (mergeItem), and every reference to did made one to sid. st keeps what changed, for the undo.
  merge: function (sid, did, at, st) {
    return op('Merge ' + did + ' into ' + sid, MERGE_KEYS, function (M) {
      var s = D.model.fItem(M, sid), d = D.model.fItem(M, did);
      if (!s || !d || !canMerge(s.it, d.it)) return;
      var sx = s.it.id, dx = d.it.id;
      st.s = { k: s.k, text: serItem(s.it), at: placeOf(M, s.k, M[s.k].items.indexOf(s.it)) };
      st.d = { k: d.k, text: serItem(d.it), at: placeOf(M, d.k, M[d.k].items.indexOf(d.it)) }; st.deps = []; st.swaps = {}; st.post = [];
      var hw = maxTaskId(M);
      M[d.k].items.splice(M[d.k].items.indexOf(d.it), 1);
      if (nextId(M.tasks) < hw) setNextId(M.tasks, hw);
      mergeItem(s.it, d.it, at);
      if (s.k === 'done' && !s.it.done) { M.done.items.splice(M.done.items.indexOf(s.it), 1); insertById(M.tasks.items, s.it); }
      // The events move with the rest. A survivor left open has no done event, as if it had been reopened.
      var L = M.interactions, lr = mergeRefs('interactions', String(L.text || '').split('\n'), dx, sx);
      if (!s.it.done) lr.lines = lr.lines.filter(function (ln, at) {
        var e = ln.slice(0, 2) === '- ' ? interactionOf(ln) : null;
        if (!e || e.kind !== 'done' || e.item !== sx) return true;
        var w = lr.swaps.filter(function (y) { return y[1] === ln; })[0];
        if (w) w[1] = null; else lr.swaps.push([ln, null, at]);
        return false;
      });
      if (lr.swaps.length) { L.text = lr.lines.join('\n'); st.swaps.interactions = lr.swaps; }
      D.model.ANY.forEach(function (k) {
        M[k].items.forEach(function (i) {
          var ds = depList(i);
          if (ds.indexOf(dx) < 0) return;
          var was = i.meta.dependencies, now = union(ds.map(function (x) { return x === dx ? sx : x; }), []).filter(function (x) { return x !== i.id; });
          if (now.length) i.meta.dependencies = now.join(', '); else delete i.meta.dependencies;
          st.deps.push([i.id, was, i.meta.dependencies || '']);
        });
      });
      [['rels', 'rels'], ['asks', 'asks']].forEach(function (p) {
        var A = M[p[0]], r = mergeRefs(p[1], A.lines, dx, sx);
        if (!r.swaps.length) return;
        A.lines = r.lines; st.swaps[p[0]] = r.swaps;
        if (p[0] === 'rels') relRefresh(A); else askRefresh(A);
      });
      [['asklog', 'log'], ['ignored', 'ignored']].forEach(function (p) {
        var T = M[p[0]];
        if (!T) return;
        var r = mergeRefs(p[1], String(T.text || '').split('\n'), dx, sx);
        if (r.swaps.length) { T.text = r.lines.join('\n'); st.swaps[p[0]] = r.swaps; if (p[0] === 'asklog' && M.log) M.log = logParse(T.text); }
      });
      // change Proposals in the Inbox naming did: a Relationship to sid itself goes, and so does a Person sid already has
      // Where each it drops was is worked out before any goes, as the files had them
      var cs = changesOf(M.inbox.post).filter(function (c) { return ['relationship', 'person', 'involved'].indexOf(c.type) >= 0 && c.line.indexOf(dx) >= 0; });
      var drop = function (c) { return c.type === 'relationship' ? (c.a === dx ? c.b : c.a) === sx : c.type === 'involved' && peopleOn(s.it).indexOf(c.name) >= 0; };
      var out = cs.filter(drop).map(function (c) { return c.line; });
      var places = cs.map(function (c) { return drop(c) ? changePlace(M.inbox.post, M.inbox.post.indexOf(c.line), out) : null; });
      cs.forEach(function (c, j) {
        if (places[j]) { dropChange(M.inbox, c.line); st.post.push([c.lines, null, places[j]]); return; }
        var line = c.line.replace(new RegExp('\\b' + dx + '\\b', 'g'), sx);
        M.inbox.post[M.inbox.post.indexOf(c.line)] = line;
        st.post.push([c.lines, line]);
      });
    });
  },
  unmerge: function (sid, did, st) {
    return op('Undo merge', MERGE_KEYS, function (M) {
      if (!st.s) return;
      var was = parse(st.s.text).items[0], dup = parse(st.d.text).items[0], s = D.model.fItem(M, sid);
      if (!was || !dup) return;
      if (s) M[s.k].items.splice(M[s.k].items.indexOf(s.it), 1);
      putBack(M[st.s.k].items, was, st.s.at);
      if (!D.model.fItem(M, dup.id)) putBack(M[st.d.k].items, dup, st.d.at);
      st.deps.forEach(function (x) { var f = D.model.fItem(M, x[0]); if (f && (f.it.meta.dependencies || '') === x[2]) { if (x[1]) f.it.meta.dependencies = x[1]; else delete f.it.meta.dependencies; } });
      if (st.swaps.rels) { M.rels.lines = swapBack(M.rels.lines, st.swaps.rels); relRefresh(M.rels); }
      if (st.swaps.asks) { M.asks.lines = swapBack(M.asks.lines, st.swaps.asks); askRefresh(M.asks); }
      ['asklog', 'ignored', 'interactions'].forEach(function (k) { if (st.swaps[k] && M[k]) M[k].text = swapBack(String(M[k].text || '').split('\n'), st.swaps[k]).join('\n'); });
      if (st.swaps.asklog && M.log) M.log = logParse(M.asklog.text);
      // the change lines it rewrote are put back, then those it dropped go back where they were among them
      st.post.forEach(function (w) { var p = M.inbox.post || [], k = w[1] === null ? -1 : p.indexOf(w[1]); if (k >= 0) p[k] = w[0][0]; else if (w[1] !== null) putChange(M.inbox, w[0]); });
      st.post.forEach(function (w) { if (w[1] === null) putChangeAt(M.inbox, w[0], w[2]); });
    });
  },
  // An Item added by hand ties the People it names to it, unless spec.unlogged; out keeps the Item's ID, and the lines logged for removeAdded.
  addTask: function (spec, out) {
    var logs = !spec.unlogged && peopleOn(spec).length > 0;
    var keys = (spec.newProjects.length ? ['projects', 'tasks', 'inbox', 'done'] : ['tasks', 'inbox', 'done']).concat(logs ? LOG_KEYS : []);
    spec.prjWant = spec.prjWant || {};
    return op('Add task', keys, function (M) {
      if (out) out.logged = [];
      var prj = csv(spec.meta.projects).map(D.model.rid);
      spec.newProjects.forEach(function (name) { var pid = ensureProject(M.projects, name, spec.prjWant); if (prj.indexOf(pid) < 0) prj.push(pid); });
      var want = spec.want ? D.model.rid(spec.want) : null, f = want ? D.model.fItem(M, want) : null;
      if (f && f.it.title === spec.title) { if (out) out.id = want; return; }
      var n = maxTaskId(M), id;
      if (want && !f && D.model.idNum(want) >= n) id = want;
      else { id = fmtId(n); if (want) noteAlias(want, id); else spec.want = id; }
      var meta = Object.assign({}, spec.meta);
      if (prj.length) meta.projects = prj.join(', '); else delete meta.projects;
      var it = { id: id, done: false, title: spec.title, meta: meta, subs: [{ k: 'origin', v: 'Added ' + spec.date }] };
      if (spec.description) setDesc(it, spec.description, ITEM_RANK);
      M.tasks.items.push(it);
      setNextId(M.tasks, Math.max(n, D.model.idNum(id) + 1));
      if (out) out.id = id;
      if (logs) peopleOn(it).forEach(function (n) { logEvents(M, out, linkedEvents(creditByName(M.people.people, n), id, spec.date)); });
    });
  },
  removeAdded: function (id, out) {
    return op('Undo add', ['tasks', 'interactions'], function (M) {
      var x = D.model.rid(id);
      M.tasks.items = M.tasks.items.filter(function (i) { return !(i.id === x && getSub(i, 'origin').some(function (b) { return /^Added /.test(b.v); })); });
      logBack(M, out);
    });
  },
  // Prep required: the Prep task from spec, as addTask makes it, and its prepares Relationship to the Meeting, in one step, taking away
  // the Meeting's prep: no when st.no says it has one. st keeps the Task's ID and the line, for prepUnrequired.
  prepRequired: function (spec, evId, st) {
    st.out = st.out || {};
    spec.unlogged = true;
    var at = OPS.addTask(spec, st.out);
    return op('Prep required for ' + evId, union(at.keys, ['rels'].concat(st.no ? recKeys(evId) : [])), function (M) {
      at.fn(M);
      if (!st.out.id) return;
      st.line = st.line || relLine(st.out.id, evId, 'prepares').line;
      putRel(M.rels, st.line, st);
      var f = st.no && D.model.fEntry(M, evId);
      if (f) delete f.it.meta.prep;
    });
  },
  prepUnrequired: function (st, evId) {
    return op('Undo prep required', ['tasks', 'rels', 'interactions'].concat(st.no ? recKeys(evId) : []), function (M) {
      if (st.line) unputRel(M.rels, st.line, st);
      if (st.out && st.out.id) OPS.removeAdded(st.out.id, st.out).fn(M);
      var f = st.no && D.model.fEntry(M, evId);
      if (f) f.it.meta.prep = 'no';
    });
  },
  // the undo of adding one takes the same st, to put back what it replaced; without it, the Relationship just goes
  addRel: function (line, st) { return op('Relate', ['rels'], function (M) { putRel(M.rels, line, st); }); },
  removeRel: function (line, st) { return op('Unlink', ['rels'], function (M) { unputRel(M.rels, line, st); }); },
  addAsk: function (line) {
    return op('Queue for the agent', ['asks'], function (M) { var A = M.asks, l = remapLine(line); if (A.lines.indexOf(l) >= 0) return; if (!A.lines.length) A.lines = ASK_HEAD.slice(); A.lines.push(l); askRefresh(A); });
  },
  removeAsk: function (line) {
    return op('Remove note for the agent', ['asks'], function (M) { var A = M.asks, k = A.lines.indexOf(remapLine(line)); if (k >= 0) { A.lines.splice(k, 1); askRefresh(A); } });
  },
  editAsk: function (oldLine, newLine) {
    return op('Edit note for the agent', ['asks'], function (M) { var A = M.asks, k = A.lines.indexOf(remapLine(oldLine)); if (k >= 0) { A.lines[k] = remapLine(newLine); askRefresh(A); } });
  },
  /* people */
  // With st, what it changed is kept there for unpatchPerson: the values from before, the history lines it added and the checked date
  patchPerson: function (name, patch, date, st) {
    return op('Edit ' + name, ['people'], function (M) {
      var p = M.people.people.filter(function (x) { return x.name === name; })[0];
      if (st) { st.was = {}; st.hist = []; st.chk = undefined; st.date = date; }
      if (!p) return;
      var touched = false;
      Object.keys(patch).forEach(function (k) {
        var nv = patch[k] == null ? '' : String(patch[k]).replace(/[;{}]/g, ' ').trim();
        if (k === 'group') { if (st) st.was.group = p.grp; p.grp = nv || 'Other'; return; }
        var old = p.meta[k] || '';
        if (nv === old) return;
        if (st) st.was[k] = old;
        if (nv === '') delete p.meta[k]; else p.meta[k] = nv;
        if (PFIELDS.indexOf(k) >= 0) { touched = true; if (old && nv) { addHistory(p, date, k, old, nv); if (st) st.hist.push(histSub(date, k, old, nv)); } }
      });
      if (touched && patch['checked-date'] === undefined) { if (st) st.chk = p.meta['checked-date'] || ''; p.meta['checked-date'] = date; }
    });
  },
  // The undo of patchPerson with st: the fields it changed back as they were, the history lines it added gone, and the checked date as
  // it was, unless something since has set another. A group change goes back to idx in the group, and a heading it made, that now has
  // nobody under it, goes: groups are the headings there were before.
  unpatchPerson: function (name, st, idx, groups) {
    return op('Edit ' + name, ['people'], function (M) {
      var m = M.people, p = m.people.filter(function (x) { return x.name === name; })[0];
      if (!p || !st.was) return;
      Object.keys(st.was).forEach(function (k) { if (k === 'group') p.grp = st.was.group; else if (st.was[k]) p.meta[k] = st.was[k]; else delete p.meta[k]; });
      st.hist.forEach(function (h) { var k = p.subs.map(function (b) { return sameHist(b, h); }).lastIndexOf(true); if (k >= 0) p.subs.splice(k, 1); });
      if (st.chk !== undefined && p.meta['checked-date'] === st.date) { if (st.chk) p.meta['checked-date'] = st.chk; else delete p.meta['checked-date']; }
      if (st.was.group !== undefined) placeBack(m, m.people, p, idx, groups, 'Other');
    });
  },
  addPerson: function (name, grp) {
    var st = { want: null };
    return op('Add ' + name, ['people'], function (M) {
      var ex = M.people.people.filter(function (x) { return x.name.toLowerCase() === name.toLowerCase(); })[0];
      if (ex) { if (st.want && ex.meta.id && D.model.rid(st.want) !== ex.meta.id) noteAlias(D.model.rid(st.want), ex.meta.id); return; }
      var p = { name: name, grp: grp || 'Other', meta: {}, subs: [] }, n = pNextId(M.people), want = st.want ? D.model.rid(st.want) : null;
      if (want && D.model.idNum(want) >= n) p.meta.id = want;
      M.people.people.push(p);
      ensurePIds(M.people);
      if (!st.want) st.want = p.meta.id; else if (p.meta.id !== want) noteAlias(want, p.meta.id);
      pSetNextId(M.people, Math.max(pNextId(M.people), D.model.idNum(p.meta.id) + 1));
    });
  },
  // Add to People from an Item that names them: the User has tied them to that Item, so it's linked once it's past the Inbox. Undo is removePerson, which takes the line out.
  addPersonOn: function (name, id, today) {
    var ap = OPS.addPerson(name, 'Other');
    return op('Add ' + name, recKeys(id).concat(LOG_KEYS), function (M) {
      ap.fn(M);
      var f = D.model.fEntry(M, id);
      if (f && f.k !== 'inbox' && peopleOn(f.it).indexOf(name) >= 0) logEvents(M, null, linkedEvents(creditByName(M.people.people, name), f.it.id, today));
    });
  },
  // Deleting a Person takes their lines out of the log, which st keeps for restorePerson
  removePerson: function (name, st) {
    return op('Remove ' + name, LOG_KEYS, function (M) {
      var hw = pNextId(M.people), who = M.people.people.filter(function (x) { return x.name === name; })[0], pid = who && who.meta.id;
      M.people.people = M.people.people.filter(function (x) { return x.name !== name; });
      if (pNextId(M.people) < hw || !M.people.pre.some(function (l) { return /next-id:/.test(l); })) pSetNextId(M.people, hw);
      var gone = removeInteractions(M.interactions.text, function (e) { return !!pid && e.person === pid; });
      M.interactions.text = gone.text;
      if (st) st.removed = gone.removed;
    });
  },
  restorePerson: function (text, grp, idx, st) {
    return op('Restore person', LOG_KEYS, function (M) {
      var p = pParse('## ' + grp + '\n' + text).people[0];
      if (!p || M.people.people.some(function (x) { return x.name === p.name; })) return;
      M.people.people.splice(Math.min(idx, M.people.people.length), 0, p);
      if (st) M.interactions.text = restoreInteractions(M.interactions.text, st.removed);
    });
  },
  /* projects and systems */
  createEnt: function (kind, name, meta, out) {
    var kindDef = D.model.EDEF[kind], st = { want: null };
    return op('Add ' + kindDef.word, [kindDef.key], function (M) {
      var m = M[kindDef.key], want = st.want ? D.model.rid(st.want) : null;
      var ex = m.ents.filter(function (e) { return e.name.toLowerCase() === name.toLowerCase(); })[0];
      if (ex) { if (want && want !== ex.meta.id) noteAlias(want, ex.meta.id); else if (!want) st.want = ex.meta.id; if (out) out.id = ex.meta.id; return; }
      var n = eNextId(m, kind), id;
      if (want && D.model.idNum(want) >= n && !m.ents.some(function (x) { return x.meta.id === want; })) id = want;
      else { id = fmtEId(kind, n); if (want) noteAlias(want, id); else st.want = id; }
      var mm = { id: id };
      Object.keys(meta).forEach(function (k) { if (meta[k]) mm[k] = meta[k]; });
      m.ents.push({ name: name, grp: lastGroup(m), meta: mm, subs: [] });
      eSetNextId(m, Math.max(n, D.model.idNum(id) + 1));
      if (out) out.id = id;
    });
  },
  patchEnt: function (kind, id, patch) {
    var kindDef = D.model.EDEF[kind];
    return op('Edit ' + id, [kindDef.key], function (M) {
      var e = D.model.entIn(M, kind, id);
      if (!e) return;
      Object.keys(patch).forEach(function (k) { var v = patch[k] == null ? '' : String(patch[k]).replace(/[{};]/g, ' ').trim(); if (k === kindDef.pk) v = D.model.rid(v); if (v === '') delete e.meta[k]; else e.meta[k] = v; });
    });
  },
  renameEnt: function (kind, id, name) { return op('Rename ' + id, [D.model.EDEF[kind].key], function (M) { var e = D.model.entIn(M, kind, id); if (e && name) e.name = name; }); },
  addEntLink: function (kind, id, v) {
    return op('Add URL to ' + id, recKeys(id), function (M) { var r = D.model.recIn(M, id); if (r && !r.x.subs.some(function (s) { return s.k === 'link' && s.v === v; })) placeSub(r.x, { k: 'link', v: v }, r.rank); });
  },
  removeEntLink: function (kind, id, v) {
    return op('Remove URL from ' + id, recKeys(id), function (M) {
      var r = D.model.recIn(M, id);
      if (!r) return;
      var k = r.x.subs.findIndex(function (s) { return s.k === 'link' && s.v === v; });
      if (k >= 0) r.x.subs.splice(k, 1);
    });
  },
  deleteEnt: function (kind, id) {
    var kindDef = D.model.EDEF[kind];
    return op('Delete ' + id, [kindDef.key, 'rels'].concat(projectKeys(kind)), function (M) {
      var m = M[kindDef.key], x = D.model.rid(id), hw = eNextId(m, kind);
      m.ents = m.ents.filter(function (e) { return e.meta.id !== x; });
      eSetNextId(m, Math.max(hw, eNextId(m, kind)));
      m.ents.forEach(function (e) { if (e.meta[kindDef.pk] === x) delete e.meta[kindDef.pk]; });
      var R = M.rels, n = R.lines.length;
      R.lines = R.lines.filter(function (ln) { var r = REL_RE.exec(ln); return !(r && (r[1] === x || r[3] === x)); });
      if (R.lines.length !== n) relRefresh(R);
      if (kind === 'PRJ') eachInProjects(M, function (i) { var all = prjOf(i), p = all.filter(function (y) { return y !== x; }); if (p.length !== all.length) { if (p.length) i.meta.projects = p.join(', '); else delete i.meta.projects; } });
    });
  },
  ensureIds: function () {
    return op('Assign IDs', ['people', 'projects', 'systems'], function (M) { ensurePIds(M.people); ensureEIds(M.projects, 'PRJ'); ensureEIds(M.systems, 'SYS'); });
  }
};
// The undo of a move to another group: x goes back to idx in list, and a heading the move made, with nobody under it now, goes. groups
// are the headings there were before; dflt the group of a line under none.
function placeBack(m, list, x, idx, groups, dflt) {
  list.splice(list.indexOf(x), 1);
  list.splice(Math.min(idx, list.length), 0, x);
  m.gorder = (m.gorder || []).filter(function (g) { return groups.indexOf(g) >= 0 || list.some(function (y) { return (y.grp || dflt) === g; }) || (m.gtext[g] || []).length; });
}
function needsIds(m) {
  return m.people.people.some(function (p) { return !/^P-\d+$/.test(p.meta.id || ''); }) ||
    m.projects.ents.some(function (e) { return !/^PRJ-\d+$/.test(e.meta.id || ''); }) ||
    m.systems.ents.some(function (e) { return !/^SYS-\d+$/.test(e.meta.id || ''); });
}

/* ===================== extra operations used by the panel ===================== */
// With idx and groups, the undo of a move: see placeBack
OPS.entGroup = function (kind, id, grp, idx, groups) {
  return op('Group of ' + id, [D.model.EDEF[kind].key], function (M) {
    var m = M[D.model.EDEF[kind].key], e = D.model.entIn(M, kind, id);
    if (!e) return;
    e.grp = grp;
    if (groups) placeBack(m, m.ents, e, idx, groups, '');
  });
};
OPS.newPrjOnTask = function (id, name, out) {
  var wants = {};
  return op('New project on ' + id, ['projects'].concat(recKeys(id)), function (M) {
    var had = M.projects.ents.length, pid = ensureProject(M.projects, name, wants), f = D.model.fEntry(M, id), added = false;
    if (f) { var ps = prjOf(f.it).map(D.model.rid); if (ps.indexOf(pid) < 0) { ps.push(pid); added = true; } f.it.meta.projects = ps.join(', '); }
    if (out) { out.id = pid; out.made = M.projects.ents.length > had; out.added = added; }
  });
};
OPS.restoreEnt = function (kind, snap) {
  var kindDef = D.model.EDEF[kind];
  return op('Restore ' + snap.id, [kindDef.key, 'rels'].concat(projectKeys(kind)), function (M) {
    var m = M[kindDef.key];
    if (!m.ents.some(function (x) { return x.meta.id === snap.id; })) {
      var e = eParse('## ' + snap.grp + '\n' + snap.text).ents[0];
      if (e) { e.grp = snap.grp; m.ents.splice(Math.min(snap.idx, m.ents.length), 0, e); }
    }
    snap.kids.forEach(function (kid) { var k = m.ents.filter(function (x) { return x.meta.id === kid; })[0]; if (k && !k.meta[kindDef.pk]) k.meta[kindDef.pk] = snap.id; });
    var R = M.rels, added = false;
    snap.rels.forEach(function (l) { if (R.lines.indexOf(l) < 0) { if (!R.lines.length) R.lines = REL_HEAD.slice(); R.lines.push(l); added = true; } });
    if (added) relRefresh(R);
    if (kind === 'PRJ') eachInProjects(M, function (i) { if (snap.tasks.indexOf(i.id) >= 0) { var ps = prjOf(i); if (ps.indexOf(snap.id) < 0) { ps.push(snap.id); i.meta.projects = ps.join(', '); } } });
  });
};

/* ===================== saving a change ===================== */
function commit(job, opts) {
  try { job.fn(S.m); } catch (e) { console.error('Could not apply change on screen', e); }
  queue(job, opts);
}
// a change already made on screen: it goes on to be saved, with its toast
function queue(job, opts) {
  opts = opts || {};
  S.ver++;
  applyAliasNews();
  D.files.Q.jobs.push(job);
  if (opts.toast) toastShow(opts.toast, opts.undo || null, opts.undone);
  D.files.fire('redraw');
  D.files.kick();
}
// One job from the queue: a change to save, or a sync, which reads the folder again. A change's saved, if it has one, runs once it's in the
// files, for an op that may find there that it can't be made.
async function runJob(job) {
  if (!job.sync) { await persist(job); if (job.saved) job.saved(); return; }
  var m = await loadAll();
  applyLoaded(m);
  S.lastSync = Date.now();
}
async function persist(job) {
  for (var attempt = 0; attempt < 3; attempt++) {
    var M = {}, snap = {}, mods = {}, i, k;
    for (i = 0; i < job.keys.length; i++) {
      k = job.keys[i];
      M[k] = (await readStable(k)).m;
      snap[k] = JSON.stringify(M[k]);
      mods[k] = D.files.lastMod[FILES[k]];
    }
    job.fn(M);
    var changed = job.keys.filter(function (x) { return JSON.stringify(M[x]) !== snap[x]; }), moved = false;
    for (i = 0; i < changed.length && !moved; i++) if ((await D.files.modOf(FILES[changed[i]])) !== mods[changed[i]]) moved = true;
    if (moved) continue;
    var wrote = 0;
    try { for (i = 0; i < changed.length; i++) { await D.files.writeText(FILES[changed[i]], serKey(changed[i], M[changed[i]])); wrote++; } }
    catch (e) { if (e && e.name === 'ConflictError' && !wrote) continue; throw e; }
    job.keys.forEach(function (x) { BASE[x] = countOf(x, M[x]); });
    return;
  }
  throw new Error('another program kept changing the files while this was being saved');
}

/* ===================== taking in a fresh read ===================== */
/* After reading the files again: keep unsaved changes, and mark what changed outside Discerny. */
function sigs(m) {
  var s = new Map();
  D.model.ANY.forEach(function (k) { m[k].items.forEach(function (i) { s.set(i.id, k + '\u0001' + serItem(i)); }); });
  // an Event in both files is CALENDAR.md's
  D.model.CAL.slice().reverse().forEach(function (k) { m[k].events.forEach(function (e) { s.set(e.id, k + '\u0001' + evSerItem(e)); }); });
  m.people.people.forEach(function (p) { if (p.meta.id) s.set(p.meta.id, p.grp + '\u0001' + pSerItem(p)); });
  m.projects.ents.concat(m.systems.ents).forEach(function (e) { if (e.meta.id) s.set(e.meta.id, e.grp + '\u0001' + eSerItem(e)); });
  var ask = {};
  m.asks.notes.forEach(function (n) { ask[n.id] = (ask[n.id] || '') + n.raw + '\n'; });
  Object.keys(ask).forEach(function (id) { s.set('ask:' + id, ask[id]); });
  m.log.forEach(function (l) { s.set('log:' + l.id + ':' + l.raw, '1'); });
  m.drafts.forEach(function (d) { var id = D.model.draftId(d.name); if (id) s.set('draft:' + id + ':' + d.name, String(d.mod)); });
  m.rels.rels.forEach(function (r) { s.set('rel:' + r.a + ':' + r.raw, '1'); s.set('rel:' + r.b + ':' + r.raw, '1'); });
  return s;
}
function applyLoaded(m) {
  var prev = S.m;
  var before = prev ? sigs(prev) : null;
  S.m = m;
  for (var i = 1; i < D.files.Q.jobs.length; i++) { var j = D.files.Q.jobs[i]; if (!j.sync) { try { j.fn(S.m); } catch (e) { /* replay best effort */ } } }
  S.ver++;
  if (before) {
    var ids = new Set(), after = sigs(S.m);
    // what the files hold now, when it isn't what was there, redraws the page, which keeps the rows in view where they are
    var changed = after.size !== before.size;
    after.forEach(function (v, k) {
      if (before.get(k) === v) return;
      changed = true;
      var id = /^(ask|log|draft|rel):/.test(k) ? k.split(':')[1] : k;
      if (id && D.model.labelOf(id) !== null) ids.add(id);
    });
    if (changed) S.fromFiles = true;
    if (ids.size) {
      ids.forEach(function (id) { S.fresh.add(id); });
      toastShow('Updated from your files: ' + ids.size + (ids.size === 1 ? ' item changed.' : ' items changed.'));
    }
  }
  if (needsIds(S.m) && !D.files.Q.jobs.some(function (j) { return j.label === 'Assign IDs'; })) { var job = OPS.ensureIds(); job.fn(S.m); S.ver++; D.files.Q.jobs.push(job); }
  applyAliasNews();
}
/* A record saved under a different number than the screen showed: rename it on screen and follow it. */
function applyAliasNews() {
  if (!D.model.aliasNews.length) return;
  D.model.aliasNews.splice(0).forEach(function (a) {
    var from = a[0], to = a[1];
    if (S.m) {
      D.model.ANY.forEach(function (k) { S.m[k].items.forEach(function (i) { if (i.id === from) i.id = to; }); });
      S.m.people.people.forEach(function (p) { if (p.meta.id === from) p.meta.id = to; });
      S.m.projects.ents.concat(S.m.systems.ents).forEach(function (e) { if (e.meta.id === from) e.meta.id = to; });
      S.ver++;
    }
    if (S.sel === from) S.sel = to;
    // the cursor holds a row's key, which ends in its ID, or a change card's, whose parts after c- are split by |
    if (S.cur && S.cur.slice(-from.length - 1) === '-' + from) S.cur = S.cur.slice(0, -from.length) + to;
    else if (S.cur && S.cur.indexOf('c-') === 0) S.cur = S.cur.split('|').map(function (x) { return x === from ? to : x; }).join('|');
    if (S.entity === from) S.entity = to;
    if (S.composer[from] != null) { S.composer[to] = S.composer[from]; delete S.composer[from]; }
    if (S.fresh.has(from)) { S.fresh.delete(from); S.fresh.add(to); }
    toastShow('Saved as ' + to + ': ' + from + ' had just been used in your files for something else.');
  });
  D.files.requestSync(false);
}

/* ===================== toasts and undo ===================== */
/* The Undo history: the newest UNDO_MAX actions of this session, oldest first, each { id, undo, of, text, undone, at }, its id that of
   the toast that told of it, and text what that toast said. It outlives the toasts: Ctrl Z walks back through it after they have gone.
   Each Undo is saved, as any change is, to what the files hold then, so it puts back only what its action changed. at is where the
   action was done, as the page gives it with undoPlace: the View, the row the cursor was on and what had the focus, which its Undo
   goes back to. */
var toastSeq = 0, UNDO_MAX = 20, undoHistory = [];
// The record an Undo puts back: one given with owns, or the first ID in its op's label. Ctrl Z in a select or date of that record runs it.
function owns(undo, id) { undo.of = id; return undo; }
function ownerOf(undo) { var m = undo && !undo.of && typeof undo.label === 'string' ? undo.label.match(/\b[A-Z]{1,4}-\d{4,}\b/) : null; return undo ? undo.of || (m ? m[0] : null) : null; }
function entryOf(id) { return undoHistory.filter(function (h) { return h.id === id; })[0] || null; }
// undone, when given, is what the toast after its Undo names: "Undone: " and it
function toastShow(text, undo, undone) {
  var id = ++toastSeq, x = { id: id, text: text, undo: !!undo };
  if (undo) undoHistory = undoHistory.concat([{ id: id, undo: undo, of: ownerOf(undo), text: text, undone: undone || '', at: null }]).slice(-UNDO_MAX);
  S.toasts = S.toasts.concat([x]).slice(-3);
  setTimeout(function () { toastDrop(id); }, undo ? 9000 : 5000);
  D.files.fire('redraw');
  return id;
}
// takes the toast away; its action stays in the history
function toastDrop(id) {
  var n = S.toasts.length;
  S.toasts = S.toasts.filter(function (t) { return t.id !== id; });
  if (S.toasts.length !== n) D.files.fire('redraw');
}
// undoes action id, once: it leaves the history, and its toast goes. When the Undo would change nothing, as what it puts back is gone
// from the files or is there already, it writes nothing and says so. Says whether it changed anything.
function toastUndo(id) {
  var h = entryOf(id);
  undoHistory = undoHistory.filter(function (x) { return x !== h; });
  toastDrop(id);
  if (!h) return false;
  var job = typeof h.undo === 'function' ? h.undo() : h.undo;
  if (!job) return false;
  var keys = job.keys || [], was = keys.map(function (k) { return JSON.stringify(S.m[k]); });
  try { job.fn(S.m); } catch (e) { console.error('Could not apply change on screen', e); }
  if (keys.every(function (k, n) { return JSON.stringify(S.m[k]) === was[n]; })) {
    toastShow(h.of && D.model.labelOf(h.of) === null ? 'Can’t undo: ' + h.of + ' is gone.' : 'Nothing to undo: your files already hold what was there before.');
    return false;
  }
  queue(job, { toast: undoneText(h) });
  return true;
}
// What an Undo undid, as its toast says it: "Undone: " and the name its action gave it, short enough for a narrow window
function undoneText(h) { return h.undone ? 'Undone: ' + D.model.clip(h.undone, 72) : 'Undone.'; }
// Toast newer is for an edit that goes on from toast older's: its Undo goes back to before them both, by newer's Undo and then older's,
// so whatever either changed goes back; and older goes
function toastJoin(older, newer) {
  var a = entryOf(newer), b = entryOf(older);
  if (!a || !b || older === newer) return;
  var ua = a.undo, ub = b.undo;
  a.undo = owns(function () {
    var jobs = [ua, ub].map(function (u) { return typeof u === 'function' ? u() : u; }).filter(Boolean);
    return jobs.length > 1 ? OPS.each(jobs) : jobs[0];
  }, a.of);
  a.at = b.at || a.at;
  undoHistory = undoHistory.filter(function (x) { return x !== b; });
  toastDrop(older);
}
// Ctrl Z: the newest action in the history; with none, says so
function undoLast() {
  var h = undoHistory[undoHistory.length - 1];
  if (!h) { toastShow('Nothing to undo.'); return false; }
  toastUndo(h.id);
  return true;
}
// what the page asks of the history: the newest toast's id, so far, and the actions in it, newest last, each { id, of, text, at }
function lastToastId() { return toastSeq; }
function undoable() { return undoHistory.map(function (h) { return { id: h.id, of: h.of, text: h.text, at: h.at }; }); }
// where the page says action id was done, for its Undo to go back to
function undoPlace(id, at) { var h = entryOf(id); if (h) h.at = at; }
// an action whose save found it couldn't be made: its toast goes, and it leaves the history
function forget(id) { undoHistory = undoHistory.filter(function (h) { return h.id !== id; }); toastDrop(id); }

/* ===================== answers and actions that only commit ===================== */
// undone names the action for the toast after its Undo, as "Undone: " says it
function patch(id, p, toast, undo, undone) { commit(OPS.meta(id, p), toast ? { toast: toast, undo: undo, undone: undone } : null); }
// an Item, Event or Record as an Undo's toast names it: its ID, and its title or name when it has one, short enough for a narrow window
function nameOf(id) { var l = D.model.labelOf(id); return id + (l ? ' ' + D.model.clip(l, 32) : ''); }
// a patch that sets an Item's due date and time from one value, as dueOf gives it ('' clears both)
function duePatch(v) { var m = {}; setDue(m, v); return { 'due-date': m['due-date'] || '', 'due-time': m['due-time'] || '' }; }
// a due date and time as a toast says it: "Tue 15 Dec, 10:00", or a time the page can't read with its note, "Tue 15 Dec (not a time: 25:00)"
function dueWords(v) { return D.model.isDay(v) && stampNote(v) ? D.model.fmt(v) + ' (' + timeNote(v.slice(11)) + ')' : stampNote(v) || D.model.fmtDT(v); }
function snoozeItem(id, days) {
  var i = D.model.item(id);
  if (!i || !D.model.canSnooze(i) || !days) return;
  var was = dueOf(i.meta), today = D.model.todayStr(), hours = D.model.hoursSet(), due = snooze(was, days, today, hours);
  S.snoozeFor = null;
  patch(id, duePatch(due), 'Snoozed ' + id + ' to ' + dueWords(due) + '.', OPS.meta(id, { 'due-date': i.meta['due-date'] || '', 'due-time': i.meta['due-time'] || '' }), 'snoozed ' + nameOf(id));
}
// Answers to change Proposals. Each says what it did, with an undo; a No is for good.
function relYes(line) {
  var c = D.model.changeByLine(line), r = c && D.model.relOf(c), st = {};
  if (!r || !D.model.exists(c.a) || !D.model.exists(c.b)) return;
  commit(OPS.relYes(c, r.line, st), { toast: r.type === 'prepares' ? r.from + ' prepares for ' + r.to + '.' : 'Related ' + c.a + ' and ' + c.b + '.', undo: OPS.relUnyes(c, r.line, st), undone: r.type === 'prepares' ? 'made ' + r.from + ' prepare for ' + r.to : 'related ' + c.a + ' and ' + c.b });
}
function involvedYes(line) {
  var c = D.model.changeByLine(line), st = {};
  if (!c || c.type !== 'involved' || !D.model.exists(c.item) || !D.model.personById(c.id)) return;
  commit(OPS.involvedYes(c, st), { toast: 'Added ' + c.name + ' to ' + c.item + '.', undo: OPS.involvedUnyes(c, st), undone: 'added ' + c.name + ' to ' + c.item });
}
function changeNo(line) {
  var c = D.model.changeByLine(line);
  if (!c) return;
  var what = c.type === 'relationship' ? c.a + ' and ' + c.b + ' won’t be proposed as related again.' : c.type === 'involved' ? c.name + ' won’t be proposed as involved in ' + c.item + ' again.' : c.type === 'priority' ? c.name + ' won’t be proposed as a Priority person for ' + D.model.plural(D.model.pauseDays(), 'day') + '.' : c.email + ' won’t be proposed again.';
  var st = {}, to = c.type === 'relationship' ? 'relating ' + c.a + ' and ' + c.b : c.type === 'involved' ? c.name + ' in ' + c.item : c.type === 'priority' ? c.name + ' as a Priority person' : c.email;
  commit(OPS.changeNo(c, st), { toast: 'No: ' + what, undo: OPS.changeUnno(c, noLine(c), st), undone: 'the No to ' + to });
}
function emailYes(line) {
  var c = D.model.changeByLine(line), st = {};
  if (!c || c.type !== 'email' || !D.model.personById(c.id)) return;
  commit(OPS.emailYes(c, D.model.todayStr(), st), { toast: 'Added ' + c.email + ' to ' + c.name + '.', undo: OPS.emailUnyes(c, st, D.model.todayStr()), undone: 'added ' + c.email + ' to ' + c.name });
}
function prioYes(line) {
  var c = D.model.changeByLine(line), st = {};
  if (!c || c.type !== 'priority' || !D.model.personById(c.id)) return;
  commit(OPS.prioYes(c, st), { toast: c.name + ' is a Priority person now.', undo: OPS.prioUnyes(c, st), undone: 'made ' + c.name + ' a Priority person' });
}
function promotePerson(id) {
  var p = D.model.personById(id), st = {};
  if (!p || D.model.prioOf(p) !== 'off') return;
  commit(OPS.promote(id, st), { toast: p.name + ' is a Priority person now.', undo: OPS.unpromote(id, st), undone: 'made ' + p.name + ' a Priority person' });
}
function demotePerson(id) {
  var p = D.model.personById(id), st = {};
  if (!p || D.model.prioOf(p) !== 'on') return;
  var line = noLine({ type: 'priority', id: D.model.rid(id) });
  commit(OPS.demote(id, line, st), { toast: p.name + ' is no longer a Priority person, and won’t be proposed as one for ' + D.model.plural(D.model.pauseDays(), 'day') + '.', undo: OPS.undemote(id, line, st), undone: 'stopped ' + p.name + ' being a Priority person' });
}
// Undo on a Skill's latest change to a field puts back the value from before its first unacknowledged change, and acknowledges them all
function undoChange(id, field) {
  var x = D.model.recOf(id), u = x ? D.model.undosOf(x).filter(function (y) { return y.field === field; })[0] : null;
  if (!u) return;
  var st = {}, word = D.model.CHANGE_WORD[field] || field;
  if (field === 'waiting-on' && !u.value && D.model.isWaiting(x)) { toastShow(id + ' is still waiting, so it needs someone to wait on. Undo its status first, or name someone else.'); return; }
  commit(OPS.fieldUndo(id, field, u.value, u.which, D.model.todayStr(), st), { toast: word + ' is ' + D.model.changeVal(field, u.value) + ' again on ' + id + '.', undo: OPS.fieldRedo(id, field, u.which, st), undone: 'put back the ' + word + ' of ' + id });
}
// Mark done on news that an Item is finished: it is completed as Done does, and its Comments to acknowledge are acknowledged
function markDoneAck(id) {
  var i = D.model.item(id), w = D.model.whereOf(id);
  if (!i || (w !== 'open' && w !== 'inbox')) return;
  var list = commentsOf(i), which = list.filter(toAck).map(function (c) { return [list.indexOf(c), c.v]; }), keys = ['tasks', 'inbox', 'done', 'rels'].concat(LOG_KEYS), st = {}, sa = {}, at = {};
  var steps = (w === 'inbox' ? [OPS.accept(id, [], st)] : []).concat([OPS.complete(id, D.model.todayStr(), null, at), OPS.ack(id, which, false, sa)]);
  var back = [OPS.ack(id, which, true, sa), OPS.reopen(id, i.meta.status || '', null, at)].concat(w === 'inbox' ? [OPS.unaccept(id, [], st)] : []);
  commit(op('Mark done ' + id, keys, function (M) { steps.forEach(function (s) { s.fn(M); }); }),
    { toast: 'Done: ' + D.model.clip(i.title, 60), undo: op('Undo done ' + id, keys, function (M) { back.forEach(function (s) { s.fn(M); }); }), undone: 'completed ' + nameOf(id) });
}
// Acknowledges Meetings waiting in the Inbox, with their Comments: those named, or all of them. One Undo brings them all back.
function ackMeetings(ids) {
  var list = D.model.newEvents().filter(function (e) { return !ids || ids.indexOf(e.id) >= 0; });
  if (!list.length) return;
  var keys = D.model.CAL.concat(LOG_KEYS), step = list.map(function (e) {
    var cs = commentsOf(e), which = cs.filter(toAck).map(function (c) { return [cs.indexOf(c), c.v]; }), st = {};
    return { go: OPS.ack(e.id, which, false, st), back: OPS.ack(e.id, which, true, st) };
  });
  var what = list.length > 1 ? D.model.plural(list.length, 'meeting') : D.model.clip(list[0].title, 60), name = list.length > 1 ? what : nameOf(list[0].id);
  commit(op('Acknowledge ' + what, keys, function (M) { step.forEach(function (s) { s.go.fn(M); }); }),
    { toast: 'Acknowledged ' + what + '.', undo: op('Undo acknowledge ' + what, keys, function (M) { step.forEach(function (s) { s.back.fn(M); }); }), undone: 'acknowledged ' + name });
}
// Deletes an Event the calendar never held. The mail and chats it came from won't propose it again, but the calendar still can.
function deleteEvent(id) {
  var e = D.model.event(id), st = {};
  if (!D.model.canDelete(e)) return;
  var refs = ignorable(getSub(e, 'feed-key').map(function (b) { return b.v; })).filter(function (r) { return !/^cal(id)?\|/i.test(r); });
  var lines = refs.map(function (r) { return ignoredLine(r, D.model.todayStr(), 'deleted by user (' + id + ')'); });
  var job = OPS.delEvent(id, lines, st), said, name = 'deleted ' + nameOf(id);
  job.saved = function () { if (st.stays) { forget(said); toastShow(id + ' is in your calendar now, so it wasn’t deleted.'); } };
  commit(job);
  said = toastShow('Deleted ' + id + '.' + (lines.length ? ' It won’t be proposed again from mail or chat.' : ''), OPS.undelEvent(lines, st), name);
}
function personAdd(line, priority) {
  var c = D.model.changeByLine(line), st = {};
  if (!c || c.type !== 'person') return;
  var o = { priority: priority, intro: !!S.introOn[changeKey(c)], date: D.model.todayStr(), now: D.model.nowStamp() };
  commit(OPS.personAdd(c, o, st));
  delete S.introOn[changeKey(c)];
  toastShow('Added ' + c.name + ' to People' + (priority ? ' as a Priority person' : '') + (st.task ? ', with ' + st.task + ' to set up an introduction meeting' : '') + '.', OPS.personUnadd(c, o, st), 'added ' + c.name + ' to People');
}
function chase(id) {
  var i = D.model.item(id);
  if (!i) return;
  if (D.model.asksFor(id).some(function (n) { return /^Draft a short, polite chaser/.test(n.text); })) { toastShow('A chaser for ' + id + ' is already queued for the agent.'); return; }
  var who = D.model.waitingOn(i) || 'them';
  var line = aLine(id, D.model.nowStamp(), 'Draft a short, polite chaser to ' + who + ' about: ' + D.model.waitTitle(i) + '. Ask for an update or a firm date.');
  commit(OPS.addAsk(line), { toast: 'Queued for the agent: a chaser to ' + who + '.', undo: OPS.removeAsk(line), undone: 'queued a chaser for ' + id });
}
function gotIt(id) { var i = D.model.item(id); if (!i) return; patch(id, { status: '' }, 'Marked as received. ' + id + ' is back in ' + (i.meta.type === 'fyi' ? 'FYI' : 'Next actions') + '.', OPS.meta(id, { status: 'waiting' }), 'marked ' + id + ' as received'); }
function acknowledge(id) { var i = D.model.item(id), at = {}; if (!i) return; commit(OPS.complete(id, D.model.todayStr(), null, at), { toast: 'Filed ' + id + ' as read.', undo: OPS.reopen(id, i.meta.status || '', null, at), undone: 'filed ' + id + ' as read' }); }
function makeTask(id) {
  var i = D.model.item(id);
  if (!i) return;
  var prev = { type: i.meta.type || '', urgency: i.meta.urgency || '', priority: i.meta.priority || '' }, due = dueOf(i.meta);
  patch(id, { type: 'task', urgency: D.model.isDay(due) ? D.model.urgFor(due) : 'this week', priority: i.meta.priority && i.meta.priority !== 'low' ? i.meta.priority : 'medium' }, id + ' is now a task in Next actions.', OPS.meta(id, prev), 'made ' + id + ' a task');
}
function setItemDue(id, date, time) {
  var i = D.model.item(id);
  if (!i) return;
  if (!date && !i.meta['due-date']) return; // no due date to clear: a due time alone is left as it is
  if (date && !realDay(date)) return;
  if (date && parseInt(date, 10) < 1990) return;
  // the fields as given and as the file has them, so a time it can't read stays as written and Undo puts back the file's text
  var due = date ? date + (time ? ' ' + time : '') : '', p = { 'due-date': date || '', 'due-time': date ? time || '' : '' }, was = { 'due-date': i.meta['due-date'] || '', 'due-time': i.meta['due-time'] || '' };
  if (date && i.meta.type !== 'fyi') { p.urgency = D.model.urgFor(date); was.urgency = i.meta.urgency || ''; }
  // nothing to change (a clear of a due date it doesn't have, or the one it has again) writes nothing and says nothing, even where the
  // urgency the date would give isn't the one set by hand
  if (p['due-date'] === was['due-date'] && p['due-time'] === was['due-time']) return;
  patch(id, p, due ? id + ' is now due ' + dueWords(due) + '.' : 'Cleared the due date on ' + id + '.', OPS.meta(id, was), (due ? 'set the due date of ' : 'cleared the due date of ') + id);
}
// The due time alone, from its field or its Clear. A due date the file holds that isn't a real day stays as written, for the User to change
// in its own field, and clearing a time the page can't read clears only that; with no due date at all, a time sets one for today.
function setItemDueTime(id, time) {
  var i = D.model.item(id), d = i ? i.meta['due-date'] || '' : '';
  if (!i) return;
  if ((d && !realDay(d)) || (!time && timeNote(i.meta['due-time']))) {
    if (time === (i.meta['due-time'] || '')) return;
    patch(id, { 'due-time': time }, (time ? 'Changed the due time of ' : 'Cleared the due time on ') + id + '.', OPS.meta(id, { 'due-time': i.meta['due-time'] || '' }), (time ? 'changed the due time of ' : 'cleared the due time of ') + id);
    return;
  }
  if (!d) { if (!time) return; d = D.model.todayStr(); }
  setItemDue(id, d, time);
}
function saveComment(id, k) {
  var c = D.model.commentAt(id, k), text = cleanText(S.cmtEditText);
  S.cmtEdit = null;
  if (!c || !text || text === c.v) { D.files.fire('redraw'); return; }
  commit(OPS.editComment(id, k, c.v, text), { toast: 'Comment updated.', undo: OPS.editComment(id, k, text, c.v), undone: 'edited a comment on ' + id });
}

// Prep required: the Prep task for a Meeting, due at its start, raised by its organiser unless that is the User. Never for one whose start
// is no day in the calendar, which would be the Task's due date.
function prepSpec(ev, estimate) {
  var org = String(ev.meta['organiser-email'] || '').trim().toLowerCase();
  var who = org ? S.m.people.people.filter(function (p) { return !D.model.isMe(p) && csv(p.meta.emails).some(function (e) { return e.toLowerCase() === org; }); })[0] : null;
  var meta = { type: 'task' };
  if (who) meta['raised-by'] = who.name;
  if (ev.meta.projects) meta.projects = ev.meta.projects;
  var start = evStart(ev);
  meta.urgency = D.model.urgFor(start);
  meta.priority = 'medium';
  setDue(meta, start);
  meta['prep-estimate-duration'] = estimate;
  meta['prep-booked-duration'] = 'PT0M';
  meta['received-datetime'] = D.model.nowStamp();
  return { title: 'Prepare for ' + ev.title, meta: meta, description: '', newProjects: [], date: D.model.todayStr() };
}
function prepRequired(evId, estimate) {
  var ev = D.model.event(evId);
  if (!ev || !D.model.isMeeting(ev) || !evDated(ev) || D.model.prepOf(ev)) return;
  if (!PREP_ESTIMATES.some(function (e) { return e.value === estimate; })) return;
  var st = { no: /^no$/i.test(ev.meta.prep || '') };
  commit(OPS.prepRequired(prepSpec(ev, estimate), ev.id, st));
  toastShow('Made ' + st.out.id + ' to prepare for ' + D.model.clip(ev.title, 60) + '.', OPS.prepUnrequired(st, ev.id), 'made ' + st.out.id + ' to prepare for ' + ev.id);
}
// A Task's Prep estimate, from its panel. One set where there is no booked time yet starts it at none, as Prep required does; clearing one
// clears the booked time with it, as a Task without an estimate isn't a Prep task, and says so with an Undo that puts back both.
function prepEstimate(id, value) {
  var i = D.model.item(id);
  if (!i) return;
  var est = i.meta['prep-estimate-duration'] || '', booked = i.meta['prep-booked-duration'] || '';
  if (value === est) return;
  var was = OPS.meta(id, { 'prep-estimate-duration': est, 'prep-booked-duration': booked });
  if (value) { patch(id, booked ? { 'prep-estimate-duration': value } : { 'prep-estimate-duration': value, 'prep-booked-duration': 'PT0M' }, id + ' now has a Prep estimate of ' + (D.model.durWords(value) || value) + '.', was, 'set the Prep estimate of ' + id); return; }
  patch(id, { 'prep-estimate-duration': '', 'prep-booked-duration': '' }, 'Cleared the Prep estimate on ' + id + '.', was, 'cleared the Prep estimate of ' + id);
}
function prepNo(evId) {
  var ev = D.model.event(evId);
  if (!ev || !D.model.isMeeting(ev) || ev.meta.prep === 'no') return;
  commit(OPS.meta(ev.id, { prep: 'no' }), { toast: 'No prep needed for ' + D.model.clip(ev.title, 60) + '. You won’t be asked again.', undo: OPS.meta(ev.id, { prep: '' }), undone: 'said ' + nameOf(ev.id) + ' needs no prep' });
}

D.ops = {
  loadAll: loadAll,
  op: op, LOG_KEYS: LOG_KEYS, ignorable: ignorable, dismissLine: dismissLine, OPS: OPS,
  commit: commit,
  applyLoaded: applyLoaded,
  toastShow: toastShow, owns: owns, toastDrop: toastDrop, toastUndo: toastUndo, toastJoin: toastJoin, undoLast: undoLast, lastToastId: lastToastId, undoable: undoable, undoPlace: undoPlace,
  patch: patch, nameOf: nameOf, snoozeItem: snoozeItem, relYes: relYes, involvedYes: involvedYes, changeNo: changeNo, emailYes: emailYes, prioYes: prioYes,
  promotePerson: promotePerson, demotePerson: demotePerson, undoChange: undoChange, markDoneAck: markDoneAck, ackMeetings: ackMeetings, deleteEvent: deleteEvent,
  personAdd: personAdd, chase: chase, gotIt: gotIt, acknowledge: acknowledge, makeTask: makeTask,
  setItemDue: setItemDue, setItemDueTime: setItemDueTime, saveComment: saveComment, prepRequired: prepRequired, prepNo: prepNo, prepEstimate: prepEstimate
};
D.files.install('toast', function (text) { toastShow(text); });
D.files.install('runJob', runJob);
D.files.install('afterJob', function () { applyAliasNews(); });
})();
