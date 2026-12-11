// The input concern: turns clicks, keys and typing into ops and links calls, with navigation, selection, focus, dialogs and opening a folder.
// It never builds markup. Everything it shares is on D.input, and the rest stays private to this file. The one thing it calls from the
// page itself is setThemeColor, which the page's head defines so that it runs before first paint.
(function () {
'use strict';
var S = D.model.S;

/* ===================== retrying a save, and noticing edits from outside ===================== */
async function regainAccess() {
  if (D.files.srv) {
    // A server started again on another folder: reload rather than save this folder's changes into it.
    var was = D.files.srv.folder;
    if (!(await D.files.serverInfo())) return false;
    if (D.files.srv.folder !== was) { location.reload(); return false; }
    S.lost = false;
    return true;
  }
  try { var p = await D.files.dir.requestPermission({ mode: 'readwrite' }); if (p === 'granted') { S.lost = false; return true; } } catch (e) { /* not allowed without a click */ }
  return false;
}
async function retrySave() {
  if (S.lost && !(await regainAccess())) { D.render.render(); return; }
  D.files.Q.blocked = null;
  D.files.kick();
}
async function poll() {
  if (!S.ready || S.moved || D.files.Q.running || D.files.Q.jobs.length || D.files.Q.blocked || document.hidden) return;
  try {
    var changed = false;
    var mt = D.files.srv ? await D.files.serverMtimes() : null;
    for (var i = 0; i < WATCH.length; i++) { var t = mt ? mt[WATCH[i]] || 0 : await D.files.modOf(WATCH[i]); if (t !== (D.files.lastMod[WATCH[i]] || 0)) { changed = true; break; } }
    if (changed) D.files.requestSync(true);
    else if (Date.now() - (S.lastSync || 0) > 30000) D.files.requestSync(false);
  } catch (e) { if (D.files.isMoved(e)) { S.moved = true; D.render.render(); } else if (D.files.isPermErr(e)) { S.lost = true; D.render.render(); } }
}

/* ===================== the Next actions, Calendar and All items filters ===================== */
function setNf(p) { saveNf(p); D.render.render(); }
function setCf(p) { saveCf(p); calScroll = true; D.render.render(); }
function saveNf(p) { Object.assign(S.nf, p); D.model.lsSet('discerny-next', JSON.stringify(S.nf)); }
function saveCf(p) { Object.assign(S.cf, p); D.model.lsSet('discerny-calendar', JSON.stringify(S.cf)); }
function setWb(p) { for (var k in p) S.wb[k] = p[k]; D.model.lsSet('discerny-wb', JSON.stringify(S.wb)); D.render.render(); }

/* ===================== acting on a Link ===================== */
// sets the View's state from the Link, a key it leaves out to its default, and names what this version doesn't know.
// -> the Side panel's tab for the Item the Link names
function openState(pairs, withItem) {
  var keys = D.links.LINK_STATE[S.view] || {}, own = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); }, tab = 'details', bad = [], cf = JSON.stringify(S.cf);
  Object.keys(keys).forEach(function (k) { keys[k].set(keys[k].def); });
  pairs.forEach(function (p) {
    var k = p[0], v = p[1], d = own(keys, k) ? keys[k] : null;
    if (k === 'tab' && withItem && own(D.links.TAB_LINK, v)) tab = D.links.TAB_LINK[v];
    else if (d && (!d.vals || own(d.vals, v))) d.set(d.vals ? d.vals[v] : v);
    else bad.push(k + (v ? '=' + v : ''));
  });
  if (JSON.stringify(S.cf) !== cf) calScroll = true;
  if (bad.length) D.ops.toastShow('This version doesn’t know ' + bad.join(', ') + ' in this Link, so it opened without ' + (bad.length > 1 ? 'them.' : 'it.'));
  return tab;
}
// the Item or Event an ID in a Link names now: itself, or what it became, and says so
function linkTarget(id) {
  if (D.model.whereOf(id) || D.model.event(id)) return id;
  var to = D.links.mergedInto(id);
  if (to) D.ops.toastShow(id + (kindOf(to) === 'EV' ? ' is now the Event ' : ' was merged into ') + to + ', so here’s ' + to + '.');
  return to;
}
// an Item or an Event: what a View lists in rows and opens over itself, where a Record has a page
function inRows(id) { var k = kindOf(id); return k === 'T' || k === 'EV'; }
function homeOf(id) { return D.model.homeView(D.model.item(id) || D.model.event(id)); }
// a View's own rows hold what is on it, the Item's own View included
function onThisView(id) {
  var b = D.views.viewFor().body;
  return b.indexOf('data-row="' + id + '"') >= 0 || b.indexOf('data-k="ack-' + id + '"') >= 0;
}
function openLink(link, state) {
  var parts = link.split('/'), it = (parts[1] || '').toUpperCase(), bare = parts[0].toUpperCase(), tab, to;
  if (!it && /^(T|EV)-\d+$/.test(bare)) {
    to = linkTarget(bare);
    if (to) { go(homeOf(to)); tab = openState(state, true); showRow(to); select(to, { tab: tab }); }
    else { go('today'); D.ops.toastShow(bare + ' isn’t in this Data folder, so here’s Today.'); openState(state, true); }
    return;
  }
  // a Link to the View that is open leaves the cursor where it is, for the Item it names to take or not
  var cur = S.cur, here = S.view + '/' + (S.entity || ''), named = openView(parts[0]);
  if (S.view + '/' + (S.entity || '') === here) S.cur = cur;
  tab = openState(state, !!it);
  if (!it) return;
  to = linkTarget(it);
  if (!to) { D.ops.toastShow(it + ' isn’t in this Data folder.'); return; }
  showRow(to);
  select(to, { tab: tab });
  if (named && !onThisView(to)) D.links.nav.offView = to;
}
// where the Event is in the list the Calendar View would have it on, -1 when a filter hides it
function calendarAt(id) { return D.model.calendarEvents(D.model.isArchived(id)).map(function (e) { return e.id; }).indexOf(id); }
// scrolls to the Item's or Event's row on any View that has one. On its own View it shows the row first: clears the filters that
// hide it, saved as the User's own clearing is, and loads Done or the archive as far as it. An Event is among the rest or in the
// archive, wherever it is.
function showRow(id) {
  if (S.view === homeOf(id)) ownRow(id);
  if (onThisView(id)) S.scrollRow = 'r-' + id;
}
function ownRow(id) {
  var i = D.model.item(id) || D.model.event(id), loadTo = function (n) { S.doneLimit = Math.max(S.doneLimit, 60 * Math.ceil((n + 1) / 60)); };
  if (S.view === 'calendar') {
    if (calendarAt(id) < 0) saveCf({ kind: '', prj: '' });
    S.calOld = D.model.isArchived(id);
    if (S.calOld) loadTo(calendarAt(id));
  } else if (S.view === 'next') {
    // what Next actions draws with these filters, so a filter the row's grouping hides it under counts as hiding it
    var nf = { prj: S.nf.prj, tag: S.nf.tag }, shows = function (p) { Object.assign(S.nf, nf, p); var on = onThisView(id); Object.assign(S.nf, nf); return on; };
    if (shows({})) return;
    if (shows({ prj: '' })) saveNf({ prj: '' });
    else if (shows({ tag: '' })) saveNf({ tag: '' });
    else if (shows({ prj: '', tag: '' })) saveNf({ prj: '', tag: '' });
  } else if (S.view === 'done') loadTo(D.model.doneList().indexOf(i));
}
// -> whether the View the Link names is the one that opened
function openView(link) {
  if (!link) { go('today'); return false; }
  var v = D.links.LINK_VIEW[link.toLowerCase()];
  if (v) { go(v); return true; }
  var id = link.toUpperCase(), rv = D.links.RECORD_VIEW[kindOf(id)];
  if (rv && /^[A-Z]+-\d+$/.test(id)) {
    if (D.model.exists(id)) { go(rv, id); return true; }
    go('today'); D.ops.toastShow(id + ' isn’t in this Data folder, so here’s Today.');
    return false;
  }
  go('today'); D.ops.toastShow('There’s no View called “' + link + '”, so here’s Today.');
  return false;
}
// goes to the Link in the hash; the browser has already made its history entry, so this replaces rather than adds one
function land() {
  D.links.nav.hashOwn = location.hash; D.links.nav.linkPush = false;
  D.links.nav.landing = true;
  curBack = null;
  try { openLink(D.links.linkOfHash(location.hash), D.links.stateOfHash(location.hash)); } finally { D.links.nav.landing = false; }
  // the Item the Link names keeps the cursor when it took it, on its row, unless the User left the View on another row of it
  if (curBack && !(S.sel && !D.links.nav.autoOpen && keyId(S.cur) === S.sel && keyId(curBack) !== S.sel)) { S.cur = S.scrollRow = curBack; D.render.render(); }
  curBack = null;
}

/* ===================== navigation and selection ===================== */
/* The row the cursor was on when the User left each View, so that Back, or any Link landing on the View, puts it there again:
   land sets it once the Link has opened what it names, unless that is an Item with a row there, which takes the cursor. */
var curLeft = {}, curBack = null;
// true from going to another View until the next draw, while the page still shows the last View's rows
var pageStale = false;
function go(view, entity) {
  var changed = S.view !== view || S.entity !== (entity || null), here = S.view + '/' + (S.entity || '');
  if (changed && S.cur) curLeft[here] = S.cur;
  curBack = changed && D.links.nav.landing ? curLeft[view + '/' + (entity || '')] || null : null;
  if (changed && !D.links.nav.landing) D.links.nav.linkPush = true;
  S.view = view; S.entity = entity || null;
  if (changed) pageStale = true;
  S.panel = false; S.sel = null; S.cur = null; S.dismissFor = null; S.dupFor = null; S.mergeFor = null; S.confirm = null; S.adding = null; S.linkQ = ''; S.tab = 'details'; S.editAsk = null; S.dialog = null;
  if (changed) { S.eq = ''; S.pq = ''; S.pf = 'all'; S.psort = 'name'; S.doneLimit = 60; }
  S.calOld = false;
  if (!D.links.nav.landing) calScroll = true;
  D.links.nav.autoOpen = null; D.links.nav.offView = null;
  if (view === 'inbox' && !D.model.isDrawer()) { var l = D.model.inboxList(); if (l.length) { freshLinkSearch(); S.sel = D.links.nav.autoOpen = l[0].id; S.panel = true; S.cur = 'r-' + l[0].id; } }
  if (changed) { var m = document.getElementById('main'); if (m) m.scrollTop = 0; S.scrolled = false; }
  D.render.focusLater('#page-title');
}
function goAny(id) {
  var k = kindOf(id);
  if (k === 'T' || k === 'EV') select(id);
  else if (k === 'P') go('person', id);
  else if (k === 'PRJ') go('project', id);
  else if (k === 'SYS') go('system', id);
}
// another entry's Relationship search starts afresh: no query, Related, All (or its only kind), and Include done cleared
function freshLinkSearch() { S.linkQ = ''; S.linkMode = 'related'; S.linkKind = 'All'; S.linkDone = false; }
function select(id, o) {
  o = o || {};
  // opened on its own View, however it opened, it gets its row there, or the notice says it has none. A Link and Go to the View
  // have already shown and scrolled to it
  var off = S.sel !== id && inRows(id) && !o.move && S.view === homeOf(id) && !onThisView(id);
  if (S.sel !== id) {
    if (!D.links.nav.landing && !o.move && inRows(id)) D.links.nav.linkPush = true;
    D.links.nav.offView = null;
    if (off) showRow(id);
    S.tab = o.tab || 'details';
    S.subDraft = ''; S.cmtDraft = ''; S.cmtEdit = null; S.tagDraft = ''; S.waitFor = null; S.newPrj = ''; S.sysQ = ''; S.dismissFor = null; S.dupFor = null; S.mergeFor = null; S.mergeQ = ''; S.confirm = null; S.editAsk = null; S.linkLabel = ''; S.linkUrl = ''; freshLinkSearch();
    draftsBack(id);
  } else if (o.tab) S.tab = o.tab;
  S.sel = id; S.panel = true; D.links.nav.autoOpen = null;
  // the cursor goes to its row, when it has one on the View; otherwise it stays where the User left it
  if (inRows(id) && (o.row || hasRow(id))) S.cur = rowOf(id, o.row);
  if (off && !onThisView(id)) D.links.nav.offView = id;
  S.fresh.delete(id);
  if (o.focus === false) D.render.render();
  else D.render.focusLater(o.focus || '#panel-top');
}
// whether id has a row on the View: on the page, when it shows this View, or in what the next draw will put there
function hasRow(id) { return !pageStale && pageRows().some(function (r) { return r.id === id; }) || onThisView(id); }
// the focus goes back to the Item's row, or, when it has none on the View, to the row the cursor is on, or else the View's title
function closePanel() {
  var id = S.sel, k = id && inRows(id) ? rowOf(id) : null, back = !k ? null : rowAt(k) ? rowFocus(k) : rowAt(S.cur) ? rowFocus(S.cur) : '#page-title';
  S.panel = false; S.sel = null; S.waitFor = null; S.dismissFor = null; S.confirm = null; S.editAsk = null;
  if (back && document.querySelector(back)) D.render.focusLater(back);
  else D.render.render();
}
// clear of the View's header, which stays in view above the rows
function scrollTo(el, block) {
  var m = document.getElementById('main'), h = document.querySelector('.main .head');
  if (m && h) m.style.scrollPaddingTop = h.offsetHeight + 'px';
  if (el && el.scrollIntoView) el.scrollIntoView({ block: block });
}
// The Calendar View opens at today, and the archive at its top: when it wasn't what the last draw showed, or calScroll asks.
// Any other draw leaves the page where the User has scrolled it.
var calScroll = false, calDrawn = '';
function scrollCalendar() {
  if (!S.ready || !S.m) return;
  var now = S.view !== 'calendar' ? '' : S.calOld ? 'archive' : 'days', m = document.getElementById('main');
  if (now && (calScroll || now !== calDrawn)) {
    if (now === 'archive') { if (m) m.scrollTop = 0; }
    else scrollTo(document.querySelector('.main [data-k="s-c-' + D.model.todayStr() + '"]'), 'start');
  }
  calScroll = false; calDrawn = now;
}
/* The rows J and K stop at: every element with data-row, top to bottom. The cursor, S.cur, goes by row, holding the row's key (its
   data-k), as an Item or Event can have a row in more than one section. data-row holds the ID the row opens, empty for a change card. */
// -> [{ k, id }], the page's rows in order. A row drawn twice, such as an Item in two projects' groups or two identical
// changes, is one stop, at its first: its key can't tell one copy from the other.
function pageRows() {
  var out = [], seen = {};
  document.querySelectorAll('.main [data-row]').forEach(function (el) {
    var k = el.getAttribute('data-k');
    if (!seen[k]) { seen[k] = true; out.push({ k: k, id: el.getAttribute('data-row') }); }
  });
  return out;
}
// the selector for the row with key k, which may hold any character a change's key does
function rowSel(k) { return '.main [data-k="' + String(k).replace(/["\\]/g, '\\$&') + '"]'; }
// the ID in a row's key, after its kind: r-, ack-, prep- or c-
function keyId(k) { return k ? k.slice(k.indexOf('-') + 1) : ''; }
function rowAt(k) { return pageRows().filter(function (r) { return r.k === k; })[0] || null; }
// the row after k, or before it when k is the last: where the cursor goes when k's row leaves. With gone, the ID leaving, its
// other rows are passed over, as they leave too.
function rowNear(k, gone) {
  var r = pageRows().filter(function (x) { return !gone || x.id !== gone || x.k === k; }), n = r.map(function (x) { return x.k; }).indexOf(k);
  return n < 0 ? null : r[n + 1] || r[n - 1] || null;
}
// After a delete from the Side panel, the cursor and the focus go to the row after id's, or before it after the last, or to the
// View's title when no row is left. When id has no row on the page, the cursor stays where it is. Found before the delete, as the
// rows still show id; what it gives is called once the delete is done, with whether it went through.
function afterDelete(id) {
  var k = rowOf(id), on = !!rowAt(k), nb = rowNear(k, id);
  return function (done) {
    if (!done) return;
    if (!on) nb = rowAt(S.cur);
    S.cur = nb ? nb.k : null;
    focusShown(nb ? rowFocus(nb.k) : '#page-title');
  };
}
// focusLater, and the next draw scrolls what took the focus into view, as preventScroll leaves it where it was
var scrollSel = null;
function focusShown(sel) { scrollSel = sel; D.render.focusLater(sel); }
// the key of id's row: the one given, else the one the cursor is on, else its first on the page, else its row in a list
function rowOf(id, k) {
  if (k) return k;
  var mine = pageRows().filter(function (r) { return r.id === id; });
  if (mine.some(function (r) { return r.k === S.cur; })) return S.cur;
  return mine.length ? mine[0].k : 'r-' + id;
}
// what the focus goes to on a row: its title, or a change card's first answer
function rowFocus(k) { var r = rowAt(k); return rowSel(k) + ' ' + (r && !r.id ? '.right button' : '.t'); }
// the key of the row a click on id was in, when that row is id's own
function rowFrom(el, id) { var row = el && el.closest ? el.closest('[data-row]') : null; return row && row.getAttribute('data-row') === id ? row.getAttribute('data-k') : null; }
/* Undo, by Ctrl Z or the toast's own button, goes through undo(). Each action's entry in the Undo history keeps where it was done, which
   placed gives it: the View, the Item the Side panel was open on, the row the cursor was on and what had the focus there. Its Undo goes
   back there, wherever the User has gone since, so the cursor and the focus are on what came back, never on a row next to it, and Enter
   acts on that. When what had the focus is gone from the page, it goes to the cursor's row, or the panel, or the View's title. */
// the newest toast's ID so far, so an act can tell the toasts it shows from those before it
function lastToast() { return D.ops.lastToastId(); }
// the act's own entry in the Undo history: the first shown since toast `before`, while it ran
function shownSince(before) { var u = D.ops.undoable().filter(function (x) { return x.id > before; })[0]; return u ? u.id : 0; }
// what had the focus: a field by its id; a button by what it does and to what
function focusOf(el, pane) {
  if (!el || !el.getAttribute) return null;
  if (el.id) return '#' + el.id;
  var a = el.getAttribute('data-act');
  if (!a) return null;
  return ['data-act', 'data-id', 'data-v', 'data-i', 'data-f'].reduce(function (s, k) { var v = el.getAttribute(k); return v === null || v === undefined ? s : s + '[' + k + '="' + String(v).replace(/["\\]/g, '\\$&') + '"]'; }, pane + ' ');
}
// The controls whose action takes away what they are on, or their Item: deleting, completing, merging, dismissing, removing. After its
// Undo the focus never goes back to one, where Enter would do it again: it goes to what came back.
var GONE = ['del', 'ev-del', 'e-del', 'e-del-yes', 'done', 'done-now', 'dismiss', 'dup-pick', 'merge-pick', 'cmt-del', 'sub-del', 'rel-del', 'dep-del', 'tag-del', 'name-del', 'prj-del', 'ask-del', 'e-link-del', 'p-remove', 'cmt-done', 'cmt-ack', 'ack', 'gotit', 'chg-no', 'prep-no'];
function gone(el) { return !!(el && el.getAttribute && GONE.indexOf(el.getAttribute('data-act') || el.getAttribute('data-ch')) >= 0); }
// the search a pick was made from, as its Undo takes the pick away
var PICKED_FROM = { 'link-add': '#f-linkq', 'sys-add': '#f-sys' };
// What to focus in the Side panel after the Undo of an action on a: a, unless it did away with something; then what came back, by the
// first other control on its line (a Relationship's title, a chip's name, a Comment's Edit), or the field it is in.
function panelFocus(a) {
  var act = a.getAttribute ? a.getAttribute('data-act') : null;
  if (PICKED_FROM[act]) return [PICKED_FROM[act], focusOf(a, '.panel')];
  if (!gone(a)) return [focusOf(a, '.panel')];
  var line = a.closest('.lrow, .tag, .subrow, .cmt'), box = a.closest('.f, section'), out = [];
  var mine = line && line.querySelectorAll ? [].slice.call(line.querySelectorAll('[data-act], input[id]')).filter(function (x) { return x !== a && !gone(x); })[0] : null;
  if (mine) out.push(focusOf(mine, '.panel'));
  var field = box && box.querySelector ? box.querySelector('.in[id]') : null;
  if (field) out.push('#' + field.id);
  return out;
}
// Where an action on el is done, as its Undo goes back to it: { view, entity, sel, tab, cur, focus }, focus the selectors to try in turn.
// On a row, the row, and its title (a change card's first answer); in the Side panel, the panel's Item's row, and el (or what it took
// away), or the panel's top.
function placeOf(el) {
  var a = el && el.closest ? el : null, row = a ? a.closest('[data-row]') : null, k = row ? row.getAttribute('data-k') : null;
  var inPanel = !!(a && a.closest('.panel')), sel = S.panel ? S.sel : null, cur = k || S.cur, focus = [];
  if (inPanel) {
    if (sel && inRows(sel) && rowAt(rowOf(sel))) cur = rowOf(sel);
    focus = panelFocus(a).concat('#panel-top');
  } else if (k) focus = [rowFocus(k)];
  else if (a && a !== document.body && !gone(a)) focus = [focusOf(a, '.main')];
  if (!inPanel && !k && cur && rowAt(cur)) focus.push(rowFocus(cur));
  if (sel) focus.push('#panel-top');
  return { view: S.view, entity: S.entity || null, sel: sel, tab: S.tab, cur: cur || null, focus: focus.filter(Boolean) };
}
// fn, a handler (el, ev): any action it puts in the Undo history that doesn't say where it was done is given where el is
function placed(fn) {
  var w = function (el) {
    var before = lastToast(), at = placeOf(el && el.closest ? el : document.activeElement), r = fn.apply(this, arguments);
    D.ops.undoable().forEach(function (u) { if (u.id > before && !u.at) D.ops.undoPlace(u.id, at); });
    return r;
  };
  w.placed = true;
  return w;
}
// focuses the first of sels on the page and shows it, once the Undo is drawn; with none there, the cursor's row, or the View's title
function focusFound(sels) {
  var find = function () { return (sels || []).filter(function (s) { return s && document.querySelector(s); })[0]; };
  if (sels && sels.length && !find()) D.render.renderNow();
  focusShown(find() || (rowAt(S.cur) ? rowFocus(S.cur) : '#page-title'));
}
/* What the User has typed and not yet sent, which going to a View or opening another Item clears. An Undo that takes the page away from
   them keeps them, by the Item or Record they were typed on, and they are back when it opens again. */
var DRAFTS = ['cmtDraft', 'subDraft', 'tagDraft', 'linkLabel', 'linkUrl', 'newPrj', 'cmtEdit', 'cmtEditText', 'editAsk', 'editAskText'];
var draftsFor = {};
function draftsOn() { return S.panel ? S.sel : S.entity || null; }
function keepDrafts() {
  var on = draftsOn(), d = {};
  if (!on || !DRAFTS.some(function (k) { return S[k]; })) return;
  DRAFTS.forEach(function (k) { d[k] = S[k]; });
  draftsFor[on] = d;
}
function draftsBack(id) { var d = id && draftsFor[id]; if (!d) return; delete draftsFor[id]; DRAFTS.forEach(function (k) { S[k] = d[k]; }); }
// back to where an action was done: its View, the panel open on what it was, the cursor on its row and the focus on what had it. A Record
// page that has gone since is left as it is.
function placeBack(at) {
  keepDrafts();
  var to = !at.entity || D.model.exists(at.entity);
  if (to && (S.view !== at.view || (S.entity || null) !== at.entity)) { go(at.view, at.entity); D.render.renderNow(); }
  if (at.sel && D.model.exists(at.sel) && (!S.panel || S.sel !== at.sel)) select(at.sel, { move: true, tab: at.tab, focus: false });
  draftsBack(draftsOn());
  S.cur = at.cur;
  if (at.cur) S.scrollRow = at.cur;
  focusFound(at.focus);
}
function undo(id) {
  var u = D.ops.undoable().filter(function (x) { return x.id === id; })[0], at = u ? u.at : null;
  var a = document.activeElement, away = !a || a === document.body || !!(a.closest && a.closest('.toasts'));
  var mine = !!(a && a.id && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && onUndone(a, id));
  if (mine) D.model.forceClear(a.id);
  // when nothing came back, the toast says why, and the page stays as it is
  if (!D.ops.toastUndo(id)) return;
  if (at) placeBack(at);
  else if (away) focusFound(null);
  // a draw on the way back clears what it forced: the field the User is in still shows the value put back
  if (mine) D.model.forceClear(a.id);
}
// Ctrl Z: the newest action in the Undo history; with none, the toast says so
function undoLast() {
  var u = D.ops.undoable().pop();
  if (!u) return D.ops.undoLast();
  undo(u.id);
  return true;
}
// an answer on a change card takes the card away: the cursor and the focus go on to the row after it, or before it after the last
function cardAnswer(el, fn) { var k = rowFrom(el, ''), nb = k ? rowNear(k) : null; fn(dvv(el)); if (nb) { S.cur = nb.k; D.render.focusLater(rowFocus(nb.k)); } }
// where in the Calendar View's rows the first Event from today on is, or would be
function fromToday(rows) {
  var t = D.model.todayStr(), d = D.model.calendarDays().filter(function (x) { return x.events.length && (!x.day || x.day >= t); })[0];
  return d ? rows.map(function (r) { return r.id; }).indexOf(d.events[0].id) : rows.length;
}
function moveCursor(step) {
  var rows = pageRows(), keys = rows.map(function (r) { return r.k; });
  if (!rows.length) return;
  var at = keys.indexOf(S.cur);
  if (at < 0 && S.sel) at = rows.map(function (r) { return r.id; }).indexOf(S.sel);
  var k = at >= 0 ? at + step : S.view === 'calendar' && !S.calOld ? fromToday(rows) + (step > 0 ? 0 : -1) : (step > 0 ? 0 : rows.length - 1);
  var r = rows[Math.max(0, Math.min(rows.length - 1, k))];
  S.cur = r.k;
  S.scrollRow = r.k;
  curMoved = true;
  scrollTo(document.querySelector(rowSel(r.k)), 'nearest');
  if (S.panel && S.sel && inRows(S.sel) && inRows(r.id)) { select(r.id, { move: true, row: r.k, focus: rowFocus(r.k) }); return; }
  D.render.focusLater(rowFocus(r.k));
}
// the Item or Event X, A, D and C act on: the focused row's, else the cursor's, else the panel's. A change card or a
// Record's row under the cursor stands for none, so they never reach the panel's Item past it.
function targetId() {
  var a = document.activeElement, row = a && a.closest ? a.closest('[data-row]') : null;
  if (row) return inRows(row.getAttribute('data-row')) ? row.getAttribute('data-row') : null;
  var r = rowAt(S.cur);
  if (r && !inRows(r.id)) return null;
  if (S.panel && S.sel && inRows(S.sel)) return S.sel;
  return r ? r.id : null;
}

/* ===================== task actions ===================== */
function toggleDone(id, viaKey) {
  var i = D.model.item(id), w = D.model.whereOf(id);
  if (!i) return;
  var on = !!rowAt(rowOf(id)), nb = viaKey && on ? rowNear(rowOf(id)) : null;
  if (w === 'open') {
    var prevSt = i.meta.status || '', at = {};
    D.ops.commit(D.ops.OPS.complete(id, D.model.todayStr(), null, at), { toast: 'Done: ' + D.model.clip(i.title, 60), undo: D.ops.OPS.reopen(id, prevSt, null, at), undone: 'completed ' + D.ops.nameOf(id) });
  } else if (w === 'done') {
    var prevDone = i.meta['done-date'] || D.model.todayStr(), gone = {}, was = {};
    D.ops.commit(D.ops.OPS.reopen(id, '', gone, was));
    D.ops.toastShow('Reopened ' + id + '. It is back in ' + D.model.listName(D.model.item(id)) + '.', D.ops.OPS.complete(id, prevDone, gone, was), 'reopened ' + D.ops.nameOf(id));
  } else return;
  // done from the Side panel with no row on the View, like a delete: the cursor stays, and the focus goes to its row, or the View's title
  if (viaKey && !on) {
    if (S.panel && S.sel === id) { S.panel = false; S.sel = null; }
    focusShown(rowAt(S.cur) ? rowFocus(S.cur) : '#page-title');
  } else if (viaKey) {
    S.cur = nb ? nb.k : null;
    if (S.panel && S.sel === id) { if (nb && inRows(nb.id)) { select(nb.id, { move: true, row: nb.k, focus: rowFocus(nb.k) }); return; } S.panel = false; S.sel = null; }
    if (nb) D.render.focusLater(rowFocus(nb.k));
  }
}
// Acknowledged takes its card away. From a card, the cursor and the focus go on to the next card in its section (New in your
// calendar or New comments), or the one before after the last; with none left, the focus goes to the View's title and the cursor
// to the row before the card, so J goes on to the row after it, or to the row after when the card was first. From the Side panel
// the focus stays in the panel, and the cursor moves on as from a card only when it was on the card.
function acknowledged(el, id, ack) {
  var onPanel = !!(el.closest && el.closest('.panel')), k = onPanel ? 'ack-' + id : rowFrom(el, id), ev = kindOf(id) === 'EV', rows = pageRows(), at = rows.map(function (r) { return r.k; }).indexOf(k);
  var cards = rows.filter(function (r) { return r.k.indexOf('ack-') === 0 && (kindOf(r.id) === 'EV') === ev; }), n = cards.map(function (r) { return r.k; }).indexOf(k);
  var next = n < 0 ? null : cards[n + 1] || cards[n - 1] || null, near = at > 0 ? rows[at - 1] : rowNear(k);
  ack();
  // from the panel, the cursor moves on only when it was on the card
  if (at >= 0 && (!onPanel || S.cur === k)) S.cur = next ? next.k : near ? near.k : null;
  var sel = onPanel ? '#panel-top' : next && at >= 0 ? rowSel(next.k) + ' [data-act="cmt-ack"]' : '#page-title';
  if (onPanel) D.render.focusLater(sel); else focusShown(sel);
}
// A prep answer takes its question away, so the focus moves on to the next question, or else the nearest row, or else the title; one
// given on the Meeting's panel stays in the panel.
function prepAnswered(el, id, answer) {
  var qs = D.model.prepQuestions().map(function (e) { return e.id; }), k = qs.indexOf(id), next = k < 0 ? null : qs[k + 1] || qs[k - 1];
  var rows = pageRows(), at = rows.map(function (r) { return r.k; }).indexOf('prep-' + id), nb = rows.filter(function (r) { return r.k !== 'prep-' + id; });
  var row = nb.length ? rowFocus(nb[Math.min(Math.max(at, 0), nb.length - 1)].k) : null;
  var onPanel = !!(el.closest && el.closest('.panel'));
  S.prepFor = null;
  answer();
  D.render.focusLater(onPanel ? '#panel-top' : next ? prepOpenSel(next) : row || '#page-title');
}
function prepOpenSel(id) { return '.main [data-k="prep-' + id + '"] [data-act="prep-open"]'; }
function nextInbox(id) { var l = D.model.inboxList(), k = l.map(function (x) { return x.id; }).indexOf(id), rest = l.filter(function (x) { return x.id !== id; }); return rest.length ? rest[Math.min(Math.max(k, 0), rest.length - 1)].id : null; }
function afterTriage(id, nextSel) {
  if (S.view === 'inbox') {
    if (nextSel) { select(nextSel, { move: true, focus: S.panel ? '#panel-top' : '.main [data-row="' + nextSel + '"] .t' }); return; }
    S.panel = false; S.sel = null; S.cur = null; D.render.focusLater('#page-title');
    return;
  }
  D.render.render();
}
// the Relationships to make with a Proposal, for the Items ticked under Looks related
function tickedLines(i) {
  var rl = [];
  D.model.suggestions(i).forEach(function (g) { if (S.suggestOn[i.id + '|' + g.id]) { var r = relLine(i.id, g.id); if (r.line) rl.push(r.line); } });
  return rl;
}
function accept(id) {
  var i = D.model.item(id);
  if (!i || D.model.whereOf(id) !== 'inbox') return;
  var rl = tickedLines(i);
  var nx = nextInbox(id), st = {};
  S.dismissFor = null;
  D.ops.commit(D.ops.OPS.accept(id, rl, st));
  D.ops.toastShow('Accepted ' + id + ' into ' + D.model.listName(D.model.item(id)) + (rl.length ? ', related to ' + rl.length + ' item' + (rl.length > 1 ? 's' : '') : '') + '.', D.ops.OPS.unaccept(id, rl, st), 'accepted ' + D.ops.nameOf(id));
  afterTriage(id, nx);
}
// An open Item, or a Proposal, which this accepts too, becomes the first Task of a new Deliverable.
function convert(id) {
  var i = D.model.item(id), w = D.model.whereOf(id);
  if (w !== 'open' && w !== 'inbox') return;
  var inbox = w === 'inbox', rl = inbox ? tickedLines(i) : [], nx = inbox ? nextInbox(id) : null, st = {};
  S.dismissFor = null;
  D.ops.commit(D.ops.OPS.convert(id, rl, D.model.nowStamp(), st));
  D.ops.toastShow('Made ' + st.id + '. ' + (inbox ? 'Accepted ' + id + ' as' : id + ' is now') + ' its first task, to define its scope.', D.ops.OPS.unconvert(id, rl, st), 'converted ' + id + ' into ' + st.id);
  if (inbox) afterTriage(id, nx);
}
// a Proposal done in two minutes: accepted and marked done in one step, keeping its ID
function acceptDone(id) {
  var i = D.model.item(id);
  if (!i || D.model.whereOf(id) !== 'inbox') return;
  var st = {}, at = {}, a = D.ops.OPS.accept(id, [], st), c = D.ops.OPS.complete(id, D.model.todayStr(), null, at), nx = nextInbox(id);
  var un = D.ops.OPS.unaccept(id, [], st), ro = D.ops.OPS.reopen(id, '', null, at);
  S.dismissFor = null;
  D.ops.commit(D.ops.op('Accept and complete ' + id, ['tasks', 'inbox', 'rels', 'done'].concat(D.ops.LOG_KEYS), function (M) { a.fn(M); c.fn(M); }));
  D.ops.toastShow('Done: ' + D.model.clip(i.title, 60), D.ops.op('Undo done ' + id, ['tasks', 'done', 'inbox', 'rels'].concat(D.ops.LOG_KEYS), function (M) { ro.fn(M); un.fn(M); }), 'completed ' + D.ops.nameOf(id));
  afterTriage(id, nx);
}
function doneNow(id) {
  var i = D.model.item(id), w = D.model.whereOf(id);
  if (!i) return;
  if (w === 'inbox') acceptDone(id);
  else if (w === 'open') { if (i.meta.type === 'fyi') D.ops.acknowledge(id); else toggleDone(id); }
}
// A Dismiss remembers only the message, in DISMISSED.md, until its feed has moved past it; Already handled is not a Dismiss.
function dismiss(id, reason) {
  var i = D.model.item(id);
  if (!i || D.model.whereOf(id) !== 'inbox') return;
  if (reason === 'Already handled') { acceptDone(id); return; }
  if (reason === 'Duplicate') { S.dupFor = id; S.dupQ = ''; D.model.forceClear('f-dupq'); D.render.focusLater('#f-dupq'); return; }
  var why = String(reason || 'not actionable').toLowerCase();
  var lines = D.ops.ignorable(getSub(i, 'feed-key').map(function (b) { return b.v.trim(); })).map(function (r) { return D.ops.dismissLine(i, r, why); });
  var text = serItem(i), nx = nextInbox(id), st = {}, name = 'dismissed ' + D.ops.nameOf(id);
  S.dismissFor = null;
  D.ops.commit(D.ops.OPS.dismiss(id, lines, st));
  D.ops.toastShow('Dismissed ' + id + ' (' + why + '). This message won’t be proposed again; later news on the thread may be.', D.ops.OPS.undismiss(text, lines, st), name);
  afterTriage(id, nx);
}
// Merge: did folded into sid, which keeps its ID. Dismissing a Proposal as Duplicate is a Merge with the Proposal as did.
function mergeItems(sid, did) {
  var s = D.model.item(sid), d = D.model.item(did);
  if (!canMerge(s, d)) return;
  var st = {}, triage = D.model.whereOf(did) === 'inbox' && S.dupFor === did, nx = triage ? nextInbox(did) : null, before = lastToast();
  // its Undo brings did back, so the cursor and the focus go to did: its panel, when the panel was open, else its row
  var dk = rowAt(rowOf(did)) ? rowOf(did) : null, back = triage ? null : { view: S.view, entity: S.entity || null, sel: S.panel ? did : null, tab: S.tab, cur: dk || S.cur || null, focus: (S.panel ? ['#panel-top'] : []).concat(dk ? [rowFocus(dk)] : []) };
  S.mergeFor = null; S.mergeQ = ''; S.dismissFor = null; S.dupFor = null; S.dupQ = '';
  D.model.forceClear('f-mergeq');
  D.ops.commit(D.ops.OPS.merge(sid, did, D.model.nowStamp(), st), { toast: 'Merged ' + did + ' into ' + sid + '. ' + did + ' now finds ' + sid + '.', undo: D.ops.OPS.unmerge(sid, did, st), undone: 'merged ' + did + ' into ' + sid });
  if (back && shownSince(before)) D.ops.undoPlace(shownSince(before), back);
  if (triage) { afterTriage(did, nx); return; }
  if (S.sel === did) select(sid, { move: true });
  // the pick has gone with the list it was in: the focus goes to the Item merged into
  if (S.panel && S.sel === sid) focusShown('#panel-top');
  else if (rowAt(rowOf(sid))) { S.cur = rowOf(sid); focusShown(rowFocus(S.cur)); }
}
function deleteTask(id) {
  var i = D.model.item(id);
  if (!i || D.model.whereOf(id) !== 'open') return;
  var refs = D.ops.ignorable(getSub(i, 'feed-key').map(function (b) { return b.v; }));
  var lines = refs.map(function (r) { return ignoredLine(r, D.model.todayStr(), 'deleted by user (' + id + ')'); });
  var text = serItem(i), st = {}, after = afterDelete(id), name = 'deleted ' + D.ops.nameOf(id);
  if (S.sel === id) { S.panel = false; S.sel = null; }
  D.ops.commit(D.ops.OPS.del(id, lines, st), { toast: 'Deleted ' + id + '.' + (lines.length ? ' It won’t be proposed again.' : ''), undo: D.ops.OPS.undel(text, lines, st), undone: name });
  after(!D.model.item(id));
}
function addQuick() {
  var q = D.model.parseQuick(S.qa || '', S.qaType);
  if (!q.title) { D.render.focusLater('#qa-in'); return; }
  var it0 = quickItem(q, { urg: S.qaUrg, description: S.qaDesc, today: D.model.todayStr(), now: D.model.nowStamp() });
  var out = {};
  D.ops.commit(D.ops.OPS.addTask({ title: it0.title, meta: it0.meta, date: D.model.todayStr(), description: it0.description, newProjects: q.prjNew }, out));
  S.qa = ''; S.qaType = null; S.qaUrg = ''; S.qaDesc = ''; S.qaMore = false; D.model.forceClear('qa-in'); D.model.forceClear('qa-desc');
  var it = out.id ? D.model.item(out.id) : null;
  if (it) D.ops.toastShow('Added ' + out.id + ' to ' + D.model.listName(it) + ' · ' + D.model.when(it).label + (q.prjNew.length ? ' · new project ' + q.prjNew.join(', ') : ''), D.ops.OPS.removeAdded(out.id, out), 'added ' + D.ops.nameOf(out.id));
  D.render.render();
}
function addCommentFrom(id) {
  var text = cleanText(S.cmtDraft);
  if (!text) { D.render.focusLater('#f-cmt'); return; }
  var c = { at: D.model.nowStamp(), author: 'user', text: text };
  S.cmtDraft = '';
  D.model.forceClear('f-cmt');
  // the new Comment's place once added: after every other Comment
  var x = D.model.recOf(id), k = x ? commentsOf(x).length : 0;
  D.ops.commit(D.ops.OPS.comment(id, c), { toast: 'Added a comment to ' + id + '.', undo: D.ops.OPS.delComment(id, k, text), undone: 'added a comment to ' + id });
  D.render.focusLater('#f-cmt');
}
function queueAsk(id) {
  var text = String(S.composer[id] || '').trim();
  if (!text) { D.render.focusLater('#f-composer'); return; }
  var line = aLine(id, D.model.nowStamp(), text);
  S.composer[id] = '';
  D.model.forceClear('f-composer');
  D.ops.commit(D.ops.OPS.addAsk(line), { toast: 'Queued for the agent on ' + id + '.', undo: D.ops.OPS.removeAsk(line), undone: 'queued a note for the agent on ' + id });
}
function addSystem(id, sys) {
  var r = id ? relLine(id, sys) : null, st = {};
  if (!r || r.err) { if (r) D.ops.toastShow(r.err); return; }
  D.ops.commit(D.ops.OPS.addRel(r.line, st), { toast: 'Relationship added.', undo: D.ops.OPS.removeRel(r.line, st), undone: 'related ' + id + ' and ' + sys });
  S.sysQ = ''; D.model.forceClear('f-sys');
  D.render.focusLater('#f-sys');
}
function addLink(id, other) {
  var mode = D.views.linkMode(id);
  if (mode === 'blocked') {
    if (D.model.dependsOn(other, id)) { D.ops.toastShow(other + ' already depends on ' + id + '. That would make a loop.'); return; }
    D.ops.commit(D.ops.OPS.addDep(id, other), { toast: id + ' now depends on ' + other + '.', undo: D.ops.OPS.removeDep(id, other), undone: 'made ' + id + ' depend on ' + other });
  } else {
    var r = relLine(id, other, mode === 'prepares' ? mode : ''), st = {}, had = D.model.relsOf(id).some(function (x) { return x.other === other; });
    if (r.err) { D.ops.toastShow(r.err); return; }
    D.ops.commit(D.ops.OPS.addRel(r.line, st), { toast: 'Relationship ' + (had ? 'changed.' : 'added.'), undo: D.ops.OPS.removeRel(r.line, st), undone: (had ? 'changed how ' + id + ' and ' + other + ' are related' : 'related ' + id + ' and ' + other) });
  }
  S.linkQ = ''; D.model.forceClear('f-linkq');
  D.render.focusLater('#f-linkq');
}
function rowAfter(el, filters) {
  var tr = filters.indexOf(S.pf) >= 0 ? el.closest('.tr') : null, rows = tr ? Array.prototype.slice.call(document.querySelectorAll('.main .tr[data-k^="p-"]')) : [], k = rows.indexOf(tr);
  return rows[k + 1] || rows[k - 1] || null;
}
function focusRow(tr) { D.render.focusLater('.main .tr[data-k="' + tr.getAttribute('data-k') + '"] .nm'); }
function addEntityLink(id) {
  var label = String(S.linkLabel || '').replace(/[\[\]\n]/g, ' ').trim(), url = String(S.linkUrl || '').trim().replace(/\s/g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29');
  if (!url) { D.ops.toastShow('Type the URL first.'); D.render.focusLater('#ef-lu'); return; }
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = 'https://' + url;
  var v = '[' + (label || url) + '](' + url + ')';
  D.ops.commit(D.ops.OPS.addEntLink(kindOf(id), id, v), { toast: 'URL added.', undo: D.ops.OPS.removeEntLink(kindOf(id), id, v), undone: 'added a URL to ' + id });
  S.linkLabel = ''; S.linkUrl = ''; D.model.forceClear('ef-ll'); D.model.forceClear('ef-lu');
}
function setTheme(t) {
  S.theme = t;
  if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t); else document.documentElement.removeAttribute('data-theme');
  setThemeColor(t);
  D.model.lsSet('discerny-theme', t);
  D.render.render();
}
function toggleSide() { S.side = D.model.isRail() ? 'full' : (window.innerWidth >= 1440 ? 'rail' : 'auto'); D.model.lsSet('discerny-side', S.side); D.render.render(); }
function openPalette() { if (!S.ready) return; if (S.dialog !== 'palette') S.dlgReturn = document.activeElement; S.dialog = 'palette'; S.palQ = ''; S.palI = 0; D.render.focusLater('#pal-q'); }
function openKeys() { if (S.dialog !== 'keys') S.dlgReturn = document.activeElement; S.dialog = 'keys'; D.render.focusLater('.dlg .xbtn'); }
function closeDialog() {
  var back = S.dlgReturn;
  S.dialog = null; S.dlgReturn = null;
  D.render.render();
  if (back && back !== document.body) requestAnimationFrame(function () { if (document.contains(back)) back.focus({ preventScroll: true }); });
}
function quickAddFocus() { if (S.view !== 'today' && S.view !== 'next') go('today'); D.render.focusLater('#qa-in'); }
function runResult(it) {
  if (!it) return;
  S.dialog = null; S.dlgReturn = null;
  if (it.act === 'go') { if (it.arg === 'people-gaps') { go('people'); S.pf = 'gaps'; } else go(it.arg); return; }
  if (it.act === 'open') { openLink(it.arg, []); return; }
  if (it.act === 'link') { openLink(D.links.linkOfHash(it.arg), D.links.stateOfHash(it.arg)); return; }
  if (it.act === 'all') { S.wq = it.arg; D.model.forceClear('wb-q'); go('all'); return; }
  if (it.act === 'person' && it.arg) { go('person', it.arg); return; }
  if (it.act === 'ent') { goAny(it.arg); return; }
  if (it.act === 'cmd') {
    if (it.arg === 'quickadd') quickAddFocus();
    else if (it.arg.indexOf('theme-') === 0) setTheme(it.arg.slice(6));
    else if (it.arg === 'side') toggleSide();
    else if (it.arg === 'keys') openKeys();
    else if (it.arg === 'sync') { D.files.requestSync(true); D.ops.toastShow('Reading your files again.'); }
    else D.render.render();
  }
}
function syncNow() { D.files.requestSync(true); }
async function reconnect() {
  var ok = await regainAccess();
  if (!ok) { D.ops.toastShow((D.files.srv ? 'The Discerny server still isn’t running.' : 'Permission wasn’t given.') + ' Your changes are still kept on screen.'); D.render.render(); return; }
  D.files.Q.blocked = null;
  D.files.requestSync(false);
  D.files.kick();
  D.render.render();
}

/* ===================== click actions ===================== */
function did(el) { return el.getAttribute('data-id'); }
function dvv(el) { return el.getAttribute('data-v'); }
var ACT = {
  go: function (el) { var v = dvv(el); if (v === 'people-gaps') { go('people'); S.pf = 'gaps'; D.render.render(); } else go(v); },
  palette: function () { openPalette(); },
  keys: function () { openKeys(); },
  theme: function () { setTheme({ system: 'light', light: 'dark', dark: 'system' }[S.theme] || 'system'); },
  side: function () { toggleSide(); },
  'dlg-close': function () { closeDialog(); },
  'dlg-bg': function () { closeDialog(); },
  'pal-pick': function (el) { runResult(D.model.flatResults(D.links.search(S.palQ))[+el.getAttribute('data-i')]); },
  open: function (el) { var id = did(el), row = rowFrom(el, id); if (inRows(id)) { if (row) S.cur = row; if (S.panel && S.sel === id && !D.model.isDrawer()) { D.render.focusLater('#panel-top'); return; } select(id); } else goAny(id); },
  any: function (el) { goAny(did(el)); },
  'any-page': function (el) { goAny(did(el)); },
  'home-view': function (el) {
    var id = did(el);
    go(homeOf(id));
    showRow(id); select(id);
  },
  person: function (el) { if (did(el)) go('person', did(el)); },
  ent: function (el) { goAny(did(el)); },
  close: function () { closePanel(); },
  tab: function (el) { S.tab = dvv(el); S.linkQ = ''; S.editAsk = null; D.render.focusLater('#tab-' + S.tab); },
  copy: function (el) {
    var id = did(el), done = function () { S.copied = id; D.render.render(); setTimeout(function () { if (S.copied === id) { S.copied = null; D.render.render(); } }, 1500); };
    copyText(id, done);
  },
  // with an ID, from the Side panel: an Item or Event on this View, or a Record's own page
  'copy-link': function (el) {
    var id = did(el), link = !id ? D.links.linkNow() + D.links.linkQuery() : inRows(id) ? D.links.linkNow(id) + D.links.linkQuery(id) : id;
    copyText(link, function (ok) { D.ops.toastShow(ok ? 'Copied the Link ' + link : 'Couldn’t reach the clipboard. The Link is ' + link); });
  },
  // Waiting needs someone to wait on: with nobody named yet, ask, and set both once they are
  status: function (el) {
    var id = did(el), v = dvv(el) || '', i = D.model.item(id);
    if (!i) return;
    if (v === 'waiting' && !i.meta['waiting-on']) { S.waitFor = id; S.tab = 'details'; D.render.focusLater('#f-waiting-on'); return; }
    S.waitFor = null;
    if (v === (i.meta.status || '')) D.render.render(); else D.ops.patch(id, { status: v }, 'Set the status of ' + id + ' to “' + STATUS_LABEL[v] + '”.', D.ops.OPS.meta(id, { status: i.meta.status || '' }), 'set the status of ' + id);
  },
  accept: function (el) { accept(did(el)); },
  convert: function (el) { convert(did(el)); },
  'done-now': function (el) { doneNow(did(el)); },
  // A Snooze from a row moves the cursor and focus on, as the row leaves; its Undo puts them back on the snoozed row.
  snooze: function (el) {
    var id = did(el), k = rowFrom(el, id), nb = k ? rowNear(k, id) : null, before = lastToast();
    D.ops.snoozeItem(id, +dvv(el));
    if (!k || !shownSince(before)) return;
    S.cur = nb ? nb.k : null;
    focusShown(nb ? rowFocus(nb.k) : '#page-title');
  },
  'snooze-open': function (el) { var id = did(el); S.snoozeFor = S.snoozeFor === id ? null : id; if (S.snoozeFor) D.render.focusLater('.main [data-row="' + id + '"] .reasons button'); else D.render.render(); },
  'snooze-cancel': function () { snoozeClose(); },
  'prep-open': function (el) { var id = did(el); S.prepFor = S.prepFor === id ? null : id; if (S.prepFor) D.render.focusLater('.main [data-k="prep-' + id + '"] .reasons .seg button'); else D.render.render(); },
  'prep-cancel': function () { var id = S.prepFor; S.prepFor = null; if (id) focusShown(prepOpenSel(id)); else D.render.render(); },
  'prep-est': function (el) { var id = did(el), v = dvv(el); prepAnswered(el, id, function () { D.ops.prepRequired(id, v); }); },
  'prep-no': function (el) { var id = did(el); prepAnswered(el, id, function () { D.ops.prepNo(id); }); },
  'dismiss-open': function (el) { var id = did(el), at = el.closest('.panel') ? 'panel' : 'row'; S.dupFor = null; if (S.dismissFor === id && S.dismissAt === at) { S.dismissFor = null; D.render.render(); return; } S.dismissFor = id; S.dismissAt = at; D.render.focusLater(at === 'panel' ? '.panel .reasons .chipbtn' : '.main [data-row="' + id + '"] .reasons .chipbtn'); },
  'dismiss-cancel': function () { S.dismissFor = null; S.dupFor = null; D.render.render(); },
  'dup-pick': function (el) { if (S.dupFor) mergeItems(dvv(el), S.dupFor); },
  'merge-open': function (el) { var id = did(el); if (S.mergeFor === id) { S.mergeFor = null; D.render.render(); return; } S.mergeFor = id; S.mergeQ = ''; D.model.forceClear('f-mergeq'); D.render.focusLater('#f-mergeq'); },
  'merge-cancel': function () { S.mergeFor = null; S.mergeQ = ''; D.render.render(); },
  'merge-pick': function (el) { if (S.mergeFor) mergeItems(S.mergeFor, dvv(el)); },
  dismiss: function (el) { dismiss(did(el), dvv(el)); },
  'chg-yes': function (el) { cardAnswer(el, D.ops.relYes); },
  'involved-yes': function (el) { cardAnswer(el, D.ops.involvedYes); },
  'chg-no': function (el) { cardAnswer(el, D.ops.changeNo); },
  'email-yes': function (el) { cardAnswer(el, D.ops.emailYes); },
  'person-add': function (el) { cardAnswer(el, function (v) { D.ops.personAdd(v, false); }); },
  'person-prio': function (el) { cardAnswer(el, function (v) { D.ops.personAdd(v, true); }); },
  'prio-yes': function (el) { cardAnswer(el, D.ops.prioYes); },
  'chg-undo': function (el) { D.ops.undoChange(did(el), dvv(el)); },
  'cmt-done': function (el) { D.ops.markDoneAck(did(el)); },
  chase: function (el) { D.ops.chase(did(el)); },
  gotit: function (el) { D.ops.gotIt(did(el)); },
  ack: function (el) { D.ops.acknowledge(did(el)); },
  maketask: function (el) { D.ops.makeTask(did(el)); },
  reopen: function (el) { toggleDone(did(el)); },
  // a due date, due time or Assigned the page can't read leaves its field empty, so its Clear is how the User takes it out
  'due-clear': function (el) { D.ops.setItemDue(did(el), '', ''); },
  'due-time-clear': function (el) { D.ops.setItemDueTime(did(el), ''); },
  'asg-clear': function (el) { metaEdit(did(el), { 'received-datetime': '', 'received-date': '' }, 'Cleared when # was assigned.'); },
  'qa-add': function () { addQuick(); },
  'qa-type': function () { var q = D.model.parseQuick(S.qa || '', S.qaType); S.qaType = D.model.QA_TYPES[(D.model.QA_TYPES.indexOf(q.ty) + 1) % D.model.QA_TYPES.length]; D.render.render(); },
  'prj-del': function (el) { var id = did(el), v = dvv(el); D.ops.commit(D.ops.OPS.setPrj(id, v, false), { toast: 'Removed ' + id + ' from ' + (D.model.labelOf(v) || v) + '.', undo: D.ops.OPS.setPrj(id, v, true), undone: 'took ' + id + ' off ' + v }); D.render.focusLater('#f-prj'); },
  'name-del': function (el) {
    var id = did(el), v = dvv(el), f = el.getAttribute('data-f');
    D.ops.commit(D.ops.OPS.removeName(id, f, v), { toast: 'Removed ' + v + ' from ' + id + '.', undo: D.ops.OPS.addName(id, f, v), undone: 'took ' + v + ' off ' + id });
    D.render.focusLater('#f-' + f);
  },
  'tag-del': function (el) { var id = did(el), t = dvv(el), i = D.model.item(id); if (!i) return; D.ops.commit(D.ops.OPS.removeTag(id, t), { toast: 'Removed the tag “' + t + '” from ' + id + '.', undo: tagsBack(i), undone: 'took the tag “' + D.model.clip(t, 24) + '” off ' + id }); D.render.focusLater('#f-tag'); },
  'cmt-add': function (el) { addCommentFrom(did(el)); },
  'cmt-edit': function (el) { var id = did(el), k = +dvv(el), c = D.model.commentAt(id, k); if (!c || c.f.author !== 'user') return; S.cmtEdit = id + '|' + k; S.cmtEditText = c.v; D.render.render(); D.render.focusLater('#cmt-edit'); },
  'cmt-cancel': function () { S.cmtEdit = null; D.render.render(); },
  'cmt-save': function (el) { D.ops.saveComment(did(el), +dvv(el)); },
  // The focus goes on to the next Comment's Delete, or to the Comments box after the last. Those after it in the file move up one.
  'cmt-del': function (el) {
    var id = did(el), k = +dvv(el), c = D.model.commentAt(id, k);
    if (!c || D.model.wasTask(D.model.recOf(id), c)) return;
    var nx = el.closest && el.closest('.cmt'), next = null;
    for (nx = nx ? nx.nextElementSibling : null; nx && !next; nx = nx.nextElementSibling) next = nx.querySelector ? nx.querySelector('[data-act="cmt-del"]') : null;
    var j = next ? +next.getAttribute('data-v') : -1;
    S.cmtEdit = null;
    D.ops.commit(D.ops.OPS.delComment(id, k, c.v), { toast: 'Deleted the comment “' + D.model.clip(c.v, 40) + '”.', undo: D.ops.OPS.putComment(id, k, { f: Object.assign({}, c.f), v: c.v }), undone: 'deleted a comment on ' + id });
    focusShown(j < 0 ? '#f-cmt' : '.panel [data-act="cmt-del"][data-id="' + id + '"][data-v="' + (j > k ? j - 1 : j) + '"]');
  },
  'cmt-ack': function (el) {
    var id = did(el), x = D.model.recOf(id);
    if (!x) return;
    if (kindOf(id) === 'EV') { acknowledged(el, id, function () { D.ops.ackMeetings([id]); }); return; }
    var list = commentsOf(x), which = list.filter(toAck).map(function (c) { return [list.indexOf(c), c.v]; });
    var st = {};
    if (which.length) acknowledged(el, id, function () { D.ops.commit(D.ops.OPS.ack(id, which, false, st), { toast: 'Acknowledged ' + D.model.plural(which.length, 'comment') + ' on ' + id + '.', undo: D.ops.OPS.ack(id, which, true, st), undone: 'acknowledged ' + D.model.plural(which.length, 'comment') + ' on ' + id }); });
  },
  // Like acknowledging the last card one at a time: the cursor goes to the row before the Meeting cards, or after them when none
  // is before, and the focus to the View's title. Its Undo puts the cursor and the focus on the first card.
  'ev-ack-all': function (el) {
    var ids = D.model.newEvents().map(function (e) { return e.id; }), rows = pageRows(), before = lastToast(), at = -1, end = -1;
    rows.forEach(function (r, n) { if (r.k === 'ack-' + r.id && ids.indexOf(r.id) >= 0) { if (at < 0) at = n; end = n; } });
    var back = placeOf(el);
    if (at >= 0) { back.cur = rows[at].k; back.focus = [rowFocus(rows[at].k)]; }
    D.ops.ackMeetings();
    if (shownSince(before)) D.ops.undoPlace(shownSince(before), back);
    if (at >= 0) { var nb = rows[at - 1] || rows[end + 1]; S.cur = nb ? nb.k : null; }
    focusShown('#page-title');
  },
  'sub-del': function (el) {
    var id = did(el), k = +el.getAttribute('data-i'), i = D.model.item(id), s = i ? D.model.subsOf(i)[k] : null;
    if (!s) return;
    D.ops.commit(D.ops.OPS.removeSub(id, k, s.v), { toast: 'Removed sub-task “' + D.model.clip(s.v, 40) + '”', undo: D.ops.OPS.insertSub(id, k, { v: s.v, x: s.x }), undone: 'took a sub-task off ' + id });
    D.render.focusLater('#f-sub');
  },
  'add-person': function (el) {
    var name = D.model.personName(dvv(el));
    if (!name) return;
    if (D.model.personByName(name)) { D.ops.toastShow(name + ' is already in People.'); return; }
    D.ops.commit(did(el) ? D.ops.OPS.addPersonOn(name, did(el), D.model.todayStr()) : D.ops.OPS.addPerson(name, 'Other'), { toast: 'Added ' + name + ' to People. Fill in their details.', undo: D.ops.OPS.removePerson(name), undone: 'added ' + name + ' to People' });
    var p = D.model.personByName(name);
    if (p && p.meta.id && (S.view === 'people' || !S.panel)) select(p.meta.id);
  },
  'hide-who': function (el) { var a = D.model.lsJson('discerny-hide-who', []); a.push(dvv(el)); D.model.lsSet('discerny-hide-who', JSON.stringify(a)); D.ops.toastShow('“' + dvv(el) + '” won’t be suggested for People again.'); },
  del: function (el) { deleteTask(did(el)); },
  'ev-del': function (el) {
    var id = did(el);
    if (!D.model.canDelete(D.model.event(id))) return;
    var after = afterDelete(id);
    if (S.sel === id) { S.panel = false; S.sel = null; }
    D.ops.deleteEvent(id);
    after(!D.model.event(id));
  },
  'dep-del': function (el) { var id = did(el), d = dvv(el); D.ops.commit(D.ops.OPS.removeDep(id, d), { toast: id + ' no longer depends on ' + d + '.', undo: D.ops.OPS.addDep(id, d), undone: 'made ' + id + ' stop depending on ' + d }); },
  // The focus goes on to the next remove button in the same list, the Relationships or an Item's Systems, or to its search after the last.
  'rel-del': function (el) {
    var raw = dvv(el), chip = !!(el.closest && el.closest('[data-k="row-f-sys"]'));
    var list = D.model.relsOf(S.sel).filter(function (r) { return r.type !== 'books' && (!chip || kindOf(r.other) === 'SYS'); }).map(function (r) { return r.raw; });
    var at = list.indexOf(raw), next = at < 0 ? null : list[at + 1];
    if (at < 0) return;
    D.ops.commit(D.ops.OPS.removeRel(raw), { toast: 'Relationship removed.', undo: D.ops.OPS.addRel(raw), undone: 'unrelated ' + (raw.match(/\b[A-Z]{1,4}-\d{4,}\b/g) || []).join(' and ') });
    if (D.model.relsOf(S.sel).some(function (r) { return r.raw === raw; })) return;
    focusShown(next ? '.panel [data-k="' + (chip ? 'row-f-sys' : 'sec-linked') + '"] [data-act="rel-del"][data-v="' + next.replace(/["\\]/g, '\\$&') + '"]' : chip ? '#f-sys' : '#f-linkq');
  },
  'link-kind': function (el) { S.linkKind = dvv(el); D.render.focusLater('#f-linkq'); },
  'sys-add': function (el) { addSystem(S.sel, dvv(el)); },
  'link-mode': function (el) { S.linkMode = dvv(el); S.linkKind = 'All'; S.linkQ = ''; D.model.forceClear('f-linkq'); D.render.focusLater('#f-linkq'); },
  'link-add': function (el) { if (S.sel) addLink(S.sel, dvv(el)); },
  prompt: function (el) {
    var id = S.sel, label = dvv(el), base;
    if (!id) return;
    if (inRows(id)) { var i = D.model.recOf(id), w = i ? contactsOf(i).join(', ') : ''; base = label + (w ? ' (' + w + ')' : '') + ': ' + (i ? i.title : id); }
    else base = label + ': ' + (D.model.labelOf(id) || id);
    S.composer[id] = base;
    D.model.forceClear('f-composer');
    D.render.focusLater('#f-composer');
  },
  'ask-add': function () { if (S.sel) queueAsk(S.sel); },
  'ask-edit': function (el) { var raw = dvv(el), n = S.m.asks.notes.filter(function (x) { return x.raw === raw; })[0]; if (!n) return; S.editAsk = raw; S.editAskText = n.text; D.render.focusLater('#ask-edit'); },
  'ask-cancel': function () { S.editAsk = null; D.render.render(); },
  'ask-save': function () {
    var n = S.m.asks.notes.filter(function (x) { return x.raw === S.editAsk; })[0];
    S.editAsk = null;
    if (!n) { D.render.render(); return; }
    var text = String(S.editAskText || '').trim();
    if (!text) { D.render.render(); return; }
    var nl = aLine(n.id, n.ts, text);
    if (nl !== n.raw) D.ops.commit(D.ops.OPS.editAsk(n.raw, nl), { toast: 'Note for the agent updated.', undo: D.ops.OPS.editAsk(nl, n.raw), undone: 'edited a note for the agent on ' + n.id }); else D.render.render();
  },
  'ask-del': function (el) { var raw = dvv(el); D.ops.commit(D.ops.OPS.removeAsk(raw), { toast: 'Removed a note for the agent.', undo: D.ops.OPS.addAsk(raw), undone: 'removed a note for the agent' }); },
  'draft-open': function (el) { select(did(el), { tab: 'claude' }); },
  undo: function (el) { undo(+dvv(el)); },
  'toast-x': function (el) { D.ops.toastDrop(+dvv(el)); },
  retry: function () { S.confirm = null; retrySave(); },
  reconnect: function () { reconnect(); },
  discard: function () { S.confirm = 'discard'; D.render.render(); },
  'discard-yes': function () { S.confirm = null; D.files.discardPending(); D.ops.toastShow('Unsaved changes discarded. Showing what is in your files.'); },
  'discard-no': function () { S.confirm = null; D.render.render(); },
  group: function (el) { S.group = dvv(el); D.model.lsSet('discerny-group', S.group); D.render.render(); },
  'wb-group': function (el) { setWb({ group: dvv(el) }); },
  'wb-tag': function (el) { var t = dvv(el); setWb({ tag: S.wb.tag === t ? '' : t }); if (S.view !== 'all') go('all'); },
  'qa-more': function () { S.qaMore = !S.qaMore; D.render.render(); if (S.qaMore) D.render.focusLater('#qa-urg'); },
  pf: function (el) { S.pf = dvv(el); D.render.render(); },
  // Under a filter it would leave, a Promote or Demote takes the row away, so focus moves to the next one
  promote: function (el) { var nb = rowAfter(el, ['high']); D.ops.promotePerson(did(el)); if (nb) focusRow(nb); },
  demote: function (el) { var nb = rowAfter(el, ['priority', 'low']); D.ops.demotePerson(did(el)); if (nb) focusRow(nb); },
  'add-open': function (el) { S.adding = dvv(el); S.addName = ''; S.addGrp = ''; S.addType = ''; D.render.focusLater('#add-name'); },
  'add-cancel': function () { S.adding = null; D.render.render(); },
  'review-reset': function () { D.model.lsSet('discerny-review', JSON.stringify({ week: D.model.isoWeek(D.model.todayStr()), done: {} })); D.render.render(); },
  'cal-show': function (el) {
    var old = dvv(el) === 'archive';
    if (old !== S.calOld) { S.panel = false; S.sel = null; }
    S.calOld = old; S.doneLimit = 60; S.cur = null; D.render.render();
  },
  'done-more': function () { S.doneLimit += 60; D.render.render(); },
  'edit-ent': function (el) { select(did(el)); },
  'ask-ent': function (el) { select(did(el), { tab: 'claude', focus: '#f-composer' }); },
  'check-person': function (el) {
    var p = D.model.personOf(did(el));
    if (!p) return;
    var prev = p.meta['checked-date'] || '';
    D.ops.commit(D.ops.OPS.patchPerson(p.name, { 'checked-date': D.model.todayStr() }, D.model.todayStr()), { toast: p.name + ' marked as checked today.', undo: D.ops.OPS.patchPerson(p.name, { 'checked-date': prev }, D.model.todayStr()), undone: 'marked ' + p.name + ' as checked' });
  },
  'p-st': function (el) {
    var p = D.model.personOf(did(el)), v = dvv(el);
    if (!p || (p.meta.status || '') === v) return;
    D.ops.commit(D.ops.OPS.patchPerson(p.name, { status: v }, D.model.todayStr()), { toast: v === 'left' ? p.name + ' marked as left.' : p.name + ' is active again.', undo: D.ops.OPS.patchPerson(p.name, { status: p.meta.status || '' }, D.model.todayStr()), undone: 'marked ' + p.name + (v === 'left' ? ' as left' : ' as active') });
  },
  'p-remove': function (el) {
    var p = D.model.personOf(did(el));
    if (!p) return;
    var text = pSerItem(p), grp = p.grp, idx = S.m.people.people.indexOf(p), name = p.name, st = {};
    S.panel = false; S.sel = null;
    if (S.view === 'person' && S.entity === did(el)) go('people');
    D.ops.commit(D.ops.OPS.removePerson(name, st), { toast: 'Removed ' + name + ' from People.', undo: D.ops.OPS.restorePerson(text, grp, idx, st), undone: 'removed ' + name + ' from People' });
  },
  'e-del': function (el) { S.confirm = 'del:' + did(el); D.render.render(); },
  'e-del-no': function () { S.confirm = null; D.render.render(); },
  'e-del-yes': function (el) {
    var id = did(el), kind = kindOf(id);
    if (!D.model.entById(id)) return;
    var snap = D.model.entSnapshot(id), name = 'deleted ' + D.ops.nameOf(id);
    S.confirm = null; S.panel = false; S.sel = null;
    if (S.entity === id) go(kind === 'PRJ' ? 'projects' : 'systems');
    D.ops.commit(D.ops.OPS.deleteEnt(kind, id), { toast: 'Deleted ' + id + '.', undo: D.ops.OPS.restoreEnt(kind, snap), undone: name });
  },
  'e-link-add': function (el) { addEntityLink(did(el)); },
  'e-link-del': function (el) { var id = did(el), v = dvv(el); D.ops.commit(D.ops.OPS.removeEntLink(kindOf(id), id, v), { toast: 'URL removed.', undo: D.ops.OPS.addEntLink(kindOf(id), id, v), undone: 'removed a URL from ' + id }); },
  pick: function () { pickFolder(); },
  // From a folder refused after it was open, switching reloads the page so nothing of it carries over.
  refolder: function () { if (S.m || D.files.srv) changeFolder(); else pickFolder(); },
  folder: function () { changeFolder(); },
  'folder-sug': function (el) { S.folderPath = dvv(el); S.folderErr = ''; D.render.render(); D.render.focusLater('#folder-path'); },
  reload: function () { location.reload(); },
  srvretry: function () { openFolder(); },
  regrant: function () { regrant(); }
};
// done(whether it reached the clipboard)
function copyText(text, done) {
  var older = function () { done(fallbackCopy(text)); };
  try { navigator.clipboard.writeText(text).then(function () { done(true); }, older); } catch (e) { older(); }
}
function fallbackCopy(text) {
  var ok = false, back = document.activeElement;
  try { var ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); ok = document.execCommand('copy'); document.body.removeChild(ta); } catch (e) { /* ignore */ }
  if (back && back.focus) back.focus();
  return ok;
}

/* ===================== field changes (committed when you leave the field) ===================== */
function linesOf(v) { return String(v || '').split(/[\r\n\u2028\u2029\u0085]/).map(function (s) { return s.trim(); }).filter(Boolean); }
function restoreDue(el, id) {
  var back = function () {
    var i = D.model.item(id);
    if (!i) return;
    if (el.validity.badInput) el.value = String(i.meta['due-date'] || '');
    else if (!el.value && i.meta['due-date']) D.ops.setItemDue(id, '', i.meta['due-time'] || ''); // every part emptied: no change comes for that
  };
  if (document.activeElement === el) el.addEventListener('blur', back, { once: true }); else back();
}
function same(a, b) { return a.length === b.length && a.every(function (x, k) { return x === b[k]; }); }
var CH = {
  done: function (el) { var id = did(el), had = document.activeElement === el, nb = rowNear(rowOf(id, rowFrom(el, id))); toggleDone(id); if (had && nb) D.render.focusLater(rowSel(nb.k) + ' input[type="checkbox"], ' + rowFocus(nb.k)); },
  title: function (el) { var id = did(el), i = D.model.item(id), v = D.model.cleanTitle(el.value); if (!i) return; if (!v) { D.model.forceClear(el.id); D.render.render(); return; } if (v !== i.title) D.ops.commit(D.ops.OPS.title(id, v), { toast: 'Renamed ' + id + '.', undo: D.ops.OPS.title(id, i.title), undone: 'renamed ' + id }); },
  // A date the field can't take, such as 31/02/2027 or one half typed, comes as '' with badInput: the file is left alone. Once the User
  // leaves the field, one still holding it shows the saved date again, and one emptied clears the due date.
  due: function (el) { var id = did(el), i = D.model.item(id); if (!i) return; if (el.validity && el.validity.badInput) { restoreDue(el, id); return; } D.ops.setItemDue(id, el.value, i.meta['due-time'] || ''); },
  'due-time': function (el) { D.ops.setItemDueTime(did(el), el.value); },
  urg: function (el) { metaEdit(did(el), { urgency: el.value }, 'Changed the urgency of #.'); },
  p: function (el) { metaEdit(did(el), { priority: el.value }, 'Changed the priority of #.'); },
  'prep-est': function (el) { D.ops.prepEstimate(did(el), el.value); },
  ty: function (el) { var p = { type: el.value }, i = D.model.item(did(el)); if (i && !D.model.isDay(dueOf(i.meta))) { if (el.value === 'fyi') p.urgency = 'fyi'; else if (i.meta.urgency === 'fyi') p.urgency = 'this week'; } metaEdit(did(el), p, 'Changed the type of #.', ['type', 'urgency']); },
  'waiting-on': function (el) { waitingOnFrom(el); },
  name: function (el) { addNamesFrom(el); },
  asg: function (el) { var v = el.value ? el.value.replace('T', ' ').slice(0, 16) : ''; metaEdit(did(el), { 'received-datetime': v, 'received-date': '' }, 'Changed when # was assigned.'); },
  desc: function (el) { var id = did(el), r = D.model.recIn(S.m, id); if (r && cleanText(el.value) !== descOf(r.x)) D.ops.commit(D.ops.OPS.desc(id, el.value), { toast: 'Changed the description of ' + id + '.', undo: D.ops.OPS.desc(id, descOf(r.x)), undone: 'changed the description of ' + id }); },
  sub: function (el) { var id = did(el), k = +el.getAttribute('data-i'), i = D.model.item(id), s = i ? D.model.subsOf(i)[k] : null; if (s) D.ops.commit(D.ops.OPS.setSub(id, k, s.v, el.checked), { toast: (el.checked ? 'Ticked' : 'Unticked') + ' the sub-task “' + D.model.clip(s.v, 40) + '” on ' + id + '.', undo: D.ops.OPS.setSub(id, k, s.v, s.x), undone: (el.checked ? 'ticked' : 'unticked') + ' a sub-task on ' + id }); },
  'link-done': function (el) { S.linkDone = el.checked; D.render.render(); },
  suggest: function (el) { S.suggestOn[did(el) + '|' + dvv(el)] = el.checked; D.render.render(); },
  intro: function (el) { S.introOn[dvv(el)] = el.checked; D.render.render(); },
  review: function (el) { var st = D.model.reviewState(); st.done[dvv(el)] = el.checked; D.model.lsSet('discerny-review', JSON.stringify(st)); D.render.render(); },
  'tag-add': function (el) { addTagFrom(el); },
  pf: function (el) {
    var p = D.model.personOf(did(el)), k = el.getAttribute('data-f'), v = D.model.cleanName(el.value);
    if (!p) return;
    if ((k === 'group' ? p.grp : (p.meta[k] || '')) === v) return;
    var o = {}; o[k] = v;
    personEdit(p, o, 'Changed the ' + (PF_WORD[k] || k) + ' of ' + p.name + '.');
  },
  'p-ext': function (el) { var p = D.model.personOf(did(el)); if (p) personEdit(p, { external: el.checked ? 'yes' : '' }, p.name + (el.checked ? ' is now outside the company.' : ' is now inside the company.'), 'marked ' + p.name + (el.checked ? ' as outside' : ' as inside') + ' the company'); },
  'e-name': function (el) { var id = did(el), e = D.model.entById(id), v = D.model.cleanName(el.value); if (!e) return; if (!v) { D.model.forceClear(el.id); D.render.render(); return; } if (v !== e.name) D.ops.commit(D.ops.OPS.renameEnt(kindOf(id), id, v), { toast: 'Renamed ' + id + '.', undo: D.ops.OPS.renameEnt(kindOf(id), id, e.name), undone: 'renamed ' + id }); },
  'e-type': function (el) { entEdit(did(el), { type: el.value }, 'Changed the type of #.'); },
  'e-st': function (el) { entEdit(did(el), { status: el.value }, 'Changed the status of #.'); },
  'e-parent': function (el) { var id = did(el), kind = kindOf(id), o = {}; o[D.model.EDEF[kind].pk] = el.value; entEdit(id, o, kind === 'PRJ' ? 'Changed the parent of #.' : 'Changed what # is part of.'); },
  'e-owner': function (el) { var e = D.model.entById(did(el)), v = D.model.cleanName(el.value); if (e && v !== (e.meta.owner || '')) entEdit(did(el), { owner: v }, 'Changed the owner of #.'); },
  'e-grp': function (el) { var id = did(el), e = D.model.entById(id), v = D.model.cleanName(el.value); if (e && v !== e.grp) D.ops.commit(D.ops.OPS.entGroup(kindOf(id), id, v), { toast: 'Changed the group of ' + id + '.', undo: D.ops.OPS.entGroup(kindOf(id), id, e.grp, entsIn(id).ents.indexOf(e), (entsIn(id).gorder || []).slice()), undone: 'changed the group of ' + id }); },
  pgroup: function (el) { S.pgroup = el.value; D.model.lsSet('discerny-pgroup', S.pgroup); D.render.render(); },
  psort: function (el) { S.psort = el.value; D.render.render(); },
  'wb-sort': function (el) { setWb({ sort: el.value }); },
  'wb-prj': function (el) { setWb({ prj: el.value }); },
  'wb-tag': function (el) { setWb({ tag: el.value }); },
  'nf-prj': function (el) { setNf({ prj: el.value }); },
  'nf-tag': function (el) { setNf({ tag: el.value }); },
  'cf-kind': function (el) { setCf({ kind: el.value }); },
  'cf-prj': function (el) { setCf({ prj: el.value }); },
  'qa-urg': function (el) { S.qaUrg = el.value; D.render.render(); },
  addType: function (el) { S.addType = el.value; }
};
// Each edit in the Side panel says what it did, with an Undo that puts back what was there
// toast is what it says, with # for the ID: one sentence of the page's own words, which names it for its Undo too
function undoneOf(toast) { return toast.charAt(0).toLowerCase() + toast.slice(1).replace(/\.$/, ''); }
function metaEdit(id, p, toast, keys) {
  var i = D.model.recOf(id), was = {};
  if (!i) return;
  (keys || Object.keys(p)).forEach(function (k) { was[k] = i.meta[k] || ''; });
  D.ops.patch(id, p, toast.replace('#', id), D.ops.OPS.meta(id, was), undoneOf(toast.replace('#', id)));
}
function entEdit(id, o, toast) {
  var e = D.model.entById(id), was = {};
  if (!e) return;
  Object.keys(o).forEach(function (k) { was[k] = e.meta[k] || ''; });
  D.ops.commit(D.ops.OPS.patchEnt(kindOf(id), id, o), { toast: toast.replace('#', id), undo: D.ops.OPS.patchEnt(kindOf(id), id, was), undone: undoneOf(toast.replace('#', id)) });
}
var PF_WORD = { company: 'organisation', title: 'job title', manager: 'manager', department: 'department', group: 'group' };
// an edit to a Person also notes its history and when they were checked: its Undo takes back those, and the fields it changed
function personEdit(p, o, toast, undone) { var st = {}; D.ops.commit(D.ops.OPS.patchPerson(p.name, o, D.model.todayStr(), st), { toast: toast, undo: D.ops.owns(D.ops.OPS.unpatchPerson(p.name, st, S.m.people.people.indexOf(p), (S.m.people.gorder || []).slice()), p.meta.id), undone: undone || undoneOf(toast) }); }
function andList(xs) { return xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]; }
function entsIn(id) { return S.m[D.model.EDEF[kindOf(id)].key]; }
function tagsBack(i) { return D.ops.OPS.meta(i.id, { tags: i.meta.tags || '' }); }
/* The field the last edit came from, while it keeps the focus, with that edit's toast. A select, a date or a time changes a step at a
   time, with each arrow key or part of a date typed: while it keeps the focus, those steps are one edit, with one Undo back to before the
   first. */
var fieldAt = null;
/* Ctrl Z in a field the User hasn't typed in since it got the focus, or since an edit it kept the focus through, is the page's Undo; in
   one they have, it is the browser's own, for that typing. A select, a date or a time has no typing of its own: Ctrl Z there is the
   page's Undo when it is a field of what that Undo changes, and does nothing otherwise. The browser keeps one undo history for the whole
   page, so its own undo is stopped whenever it would change anything but the typing in the focused field. */
/* The field typed in is known by its id and record as well, since a redraw can put a new element in its place. After an edit the field
   kept the focus through, from is the value saved: the browser's own undo stops there, as what is before it the page's Undo takes back. */
var typed = null;
function typedAs(t) { return !!(typed && t && (t === typed.el || (t.id && t.id === typed.id && (t.getAttribute ? t.getAttribute('data-id') : null) === typed.rec))); }
function onBeforeInput(ev) {
  var t = ev.target;
  if (/^history/.test(ev.inputType || '')) { if (!typedAs(t) || t !== document.activeElement || (ev.inputType === 'historyUndo' && t.value === typed.from)) ev.preventDefault(); return; }
  if (typedAs(t)) typed.el = t;
  else typed = typedField(t, null);
}
// Leaving the field ends its typing, once the focus is somewhere else: not when the window loses it (Alt Tab, devtools, the address bar),
// which leaves the field the page's focused element, nor when a redraw puts a new one with the same id in its place and focuses that
function onFocusOut(ev) {
  if (ev.target === keyedIn) keyedIn = null;
  if (!typedAs(ev.target)) return;
  Promise.resolve().then(function () { if (!typedAs(document.activeElement)) typed = null; });
}
function typedField(t, from) { return { el: t, id: t.id || '', rec: t.getAttribute ? t.getAttribute('data-id') : null, from: from }; }
// t has typing of its own to undo
function typedSince(t) { return typedAs(t) && t.value !== typed.from; }
// the newest action in the Undo history, or action id, is about what field t is on
function onUndone(t, id) {
  var u = D.ops.undoable().filter(function (x) { return !id || x.id === id; }).pop();
  return !!(u && u.of && t.getAttribute && t.getAttribute('data-id') === u.of);
}
function stepsField(el) { return !!el && (el.tagName === 'SELECT' || (el.tagName === 'INPUT' && /^(date|time|datetime-local)$/i.test(el.type || ''))); }
function fieldEdited(el, before) {
  var mine = shownSince(before);
  if (!mine || !el) return;
  var on = document.activeElement === el;
  if (on && stepsField(el) && fieldAt && fieldAt.el === el) D.ops.toastJoin(fieldAt.id, mine);
  fieldAt = on ? { el: el, id: mine } : null;
  if (on) typed = stepsField(el) ? null : typedField(el, el.value);
  if (on && el.addEventListener) el.addEventListener('blur', function () { if (fieldAt && fieldAt.el === el) fieldAt = null; }, { once: true });
}
function editOf(fn) { return function (el, ev) { var before = lastToast(); fn(el, ev); fieldEdited(el, before); }; }
// A select, a date or a time has no typing of its own: Ctrl Z there is always the page's Undo, whatever Item it is on
function pageUndoIn(t) { return stepsField(t) || !typedSince(t); }
['title', 'due', 'due-time', 'urg', 'p', 'prep-est', 'ty', 'waiting-on', 'name', 'asg', 'desc', 'sub', 'pf', 'p-ext', 'e-name', 'e-type', 'e-st', 'e-parent', 'e-owner', 'e-grp'].forEach(function (k) { CH[k] = editOf(CH[k]); });
// placed before a change is held, so one saved later still goes back to where it was made
[ACT, CH].forEach(function (t) { Object.keys(t).forEach(function (k) { t[k] = placed(t[k]); }); });
/* A date, a time or a date and time the User types into changes with each part typed (01:00, 11:00, 11:04, 11:45 on the way to
   11:45). Once a key is pressed in it, its change waits, and is saved once: on Enter, or as the focus leaves it. Ctrl Z or Escape
   before then puts back what it showed. A browser may fire the change as the cursor moves on to the next part, with the focus
   nowhere for that moment, so the key pressed, not the focus, says the User is typing. A date picked from the calendar saves at once. */
var held = null, keyedIn = null;
function typedIn(el) { return !!el && el.tagName === 'INPUT' && /^(date|time|datetime-local)$/i.test(el.type || ''); }
// the held change is in t, or in the field t was drawn in place of
function heldOn(t) { return !!held && !!t && (held.el === t || (held.el.isConnected === false && !!t.id && held.el.id === t.id)); }
function holdWhileTyped(fn) {
  var w = function (el, ev) {
    if (!typedIn(el) || keyedIn !== el) { fn(el, ev); return; }
    if (held && !heldOn(el)) saveHeld();
    if (held && held.el === el) return;
    held = { el: el, fn: fn };
    if (el.addEventListener) el.addEventListener('blur', function () { if (held && held.el === el) saveHeld(); }, { once: true });
  };
  w.placed = fn.placed;
  return w;
}
// saves the field's held change, if there is one
function saveHeld() { var h = held; held = null; if (h) h.fn(h.el); return !!h; }
// drops the held change in el, and the field shows what was saved
function dropHeld(el) { if (!heldOn(el)) return false; held = null; D.model.forceClear(el.id); D.render.render(); return true; }
['due', 'due-time', 'asg'].forEach(function (k) { CH[k] = holdWhileTyped(CH[k]); });
function addPrjFrom(el, mayCreate) {
  var id = did(el), text = String(el.value || '').trim(), i = D.model.recOf(id);
  if (!text || !i) return;
  var hit = D.model.resolvePrj(text);
  if (!hit && !mayCreate) return;
  S.newPrj = ''; D.model.forceClear(el.id);
  if (hit) { if (prjOf(i).indexOf(hit.meta.id) < 0) D.ops.commit(D.ops.OPS.setPrj(id, hit.meta.id, true), { toast: 'Added ' + id + ' to ' + D.model.labelOf(hit.meta.id) + '.', undo: D.ops.OPS.setPrj(id, hit.meta.id, false), undone: 'added ' + id + ' to ' + hit.meta.id }); else D.render.render(); return; }
  var name = D.model.cleanName(text), out = {};
  D.ops.commit(D.ops.OPS.newPrjOnTask(id, name, out));
  // its Undo takes the Project away again, and it off the Item; one the files had already only comes off the Item. Saving runs the op again
  // on the files, so out says by then what this edit did there
  var undo = D.ops.owns(function () { return out.made ? D.ops.OPS.deleteEnt('PRJ', out.id) : D.ops.OPS.setPrj(id, out.id, false); }, id);
  if (out.made) D.ops.toastShow('Created project “' + name + '” (' + out.id + ') and added ' + id + ' to it.', undo, 'added ' + id + ' to a new project, ' + out.id);
  else if (out.added) D.ops.toastShow('Added ' + id + ' to ' + name + '.', undo, 'added ' + id + ' to ' + out.id);
}
// a name as People has it, whatever case it was typed in
function typedName(t) {
  var v = D.model.personName(t), l = v.toLowerCase();
  if (l === NO_PERSON.toLowerCase()) return NO_PERSON;
  var p = D.model.personByName(v) || D.model.activePeople().filter(function (x) { return x.name.toLowerCase() === l; })[0];
  return p ? p.name : v;
}
function waitingOnFrom(el) {
  var id = did(el), i = D.model.item(id), v = typedName(el.value), asked = S.waitFor === id;
  if (!i) return;
  if (!v && !asked) { D.model.forceClear(el.id); D.ops.toastShow('A waiting item needs someone to wait on. Change its status first.'); D.render.render(); return; }
  S.waitFor = null;
  if (!v || (!asked && v === i.meta['waiting-on'])) { D.model.forceClear(el.id); D.render.render(); return; }
  var p = asked ? { status: 'waiting', 'waiting-on': v } : { 'waiting-on': v }, was = {}, st = {};
  Object.keys(p).forEach(function (k) { was[k] = i.meta[k] || ''; });
  D.ops.commit(D.ops.OPS.meta(id, p, st), { toast: id + ' is waiting on ' + v + '.', undo: D.ops.OPS.unmeta(id, was, st), undone: 'set ' + id + ' waiting on ' + v });
}
// one or more names, by commas, for raised-by or people-involved
function addNamesFrom(el) {
  var id = did(el), f = el.getAttribute('data-f'), i = D.model.recOf(id), names = i ? csv(el.value).map(typedName).filter(function (n) { return n && n !== NO_PERSON && namesIn(i, f).indexOf(n) < 0; }) : [];
  D.model.forceClear(el.id);
  if (!names.length) { D.render.render(); return; }
  var sts = names.map(function () { return {}; });
  D.ops.commit(D.ops.OPS.each(names.map(function (n, k) { return D.ops.OPS.addName(id, f, n, sts[k]); })), { toast: 'Added ' + andList(names) + ' to ' + id + '.', undo: D.ops.OPS.each(names.map(function (n, k) { return D.ops.OPS.removeName(id, f, n, sts[k]); }).reverse()), undone: 'added ' + andList(names) + ' to ' + id });
}
function addTagFrom(el) {
  var id = did(el), t = cleanTag(el.value);
  S.tagDraft = '';
  D.model.forceClear(el.id);
  if (!t) { D.render.render(); return; }
  var i = D.model.item(id);
  if (i && tagsOf(i).indexOf(t) < 0) D.ops.commit(D.ops.OPS.addTag(id, t), { toast: 'Tagged ' + id + ' “' + t + '”.', undo: tagsBack(i), undone: 'tagged ' + id + ' “' + D.model.clip(t, 24) + '”' }); else D.render.render();
}

/* ===================== typing (drafts kept in state so a redraw never loses them) ===================== */
var IN = {
  fit: function (el) { D.render.fit(el); },
  qa: function (el) { S.qa = el.value; S.qaType = null; D.render.render(); },
  palQ: function (el) { S.palQ = el.value; S.palI = 0; D.render.render(); },
  linkQ: function (el) { S.linkQ = el.value; D.render.render(); },
  sysQ: function (el) { S.sysQ = el.value; D.render.render(); },
  dupQ: function (el) { S.dupQ = el.value; D.render.render(); },
  mergeQ: function (el) { S.mergeQ = el.value; D.render.render(); },
  pq: function (el) { S.pq = el.value; D.render.render(); },
  eq: function (el) { S.eq = el.value; D.render.render(); },
  wq: function (el) { S.wq = el.value; D.render.render(); },
  qaDesc: function (el) { S.qaDesc = el.value; },
  composer: function (el) { if (S.sel) S.composer[S.sel] = el.value; },
  cmtDraft: function (el) { S.cmtDraft = el.value; },
  cmtEditText: function (el) { S.cmtEditText = el.value; },
  subDraft: function (el) { S.subDraft = el.value; },
  name: function (el, ev) { if (ev && ev.inputType === 'insertReplacementText') addNamesFrom(el); },
  waitingOn: function (el, ev) { if (ev && ev.inputType === 'insertReplacementText') waitingOnFrom(el); },
  tagDraft: function (el, ev) { S.tagDraft = el.value; if (ev && ev.inputType === 'insertReplacementText') addTagFrom(el); },
  newPrj: function (el, ev) { S.newPrj = el.value; if (ev && ev.inputType === 'insertReplacementText') addPrjFrom(el, false); else D.render.render(); },
  addName: function (el) { S.addName = el.value; },
  addGrp: function (el) { S.addGrp = el.value; },
  linkLabel: function (el) { S.linkLabel = el.value; },
  linkUrl: function (el) { S.linkUrl = el.value; },
  editAskText: function (el) { S.editAskText = el.value; },
  folderPath: function (el) { S.folderPath = el.value; }
};
var SUB = {
  // Asks the server to open another folder, which it also records for the agent, then reloads on it.
  'folder-switch': async function () {
    if (S.folderBusy) return;
    if (D.files.Q.jobs.some(function (j) { return !j.sync; })) { S.folderErr = 'Wait until your changes are saved, then change folder.'; D.render.render(); return; }
    var p = S.folderPath.trim();
    if (!p) { D.render.focusLater('#folder-path'); return; }
    S.folderErr = ''; S.folderBusy = true; D.render.render();
    var r;
    try { r = await D.files.api('/api/folder', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: p }) }); }
    catch (e) { S.folderBusy = false; S.folderErr = 'The Discerny server isn’t running. Start it again with node tools/discern.mjs serve, then try again.'; D.render.render(); return; }
    if (r.ok) { location.reload(); return; }
    S.folderBusy = false; S.folderErr = (await r.text()) || 'The server answered ' + r.status + '.'; D.render.render(); D.render.focusLater('#folder-path');
  },
  'add-ent': function (f) {
    var kind = f.getAttribute('data-v'), kindDef = D.model.EDEF[kind], name = D.model.cleanName(S.addName);
    if (!name) { D.render.focusLater('#add-name'); return; }
    var ex = D.model.entsOf(kind).filter(function (e) { return e.name.toLowerCase() === name.toLowerCase(); })[0];
    if (ex) { D.ops.toastShow('There is already a ' + kindDef.word + ' called “' + ex.name + '”.'); return; }
    var out = {}, meta = { type: S.addType || kindDef.types[0] };
    if (kind === 'PRJ') meta.status = 'active';
    D.ops.commit(D.ops.OPS.createEnt(kind, name, meta, out));
    S.adding = null; S.addName = '';
    if (!out.id) return;
    D.ops.toastShow('Added ' + kindDef.word + ' ' + out.id + '.');
    go(kind === 'PRJ' ? 'project' : 'system', out.id);
    select(out.id);
  },
  'add-person': function () {
    var name = D.model.personName(S.addName), grp = D.model.cleanName(S.addGrp) || 'Other';
    if (!name) { D.render.focusLater('#add-name'); return; }
    if (D.model.personByName(name)) { D.ops.toastShow(name + ' is already in People.'); return; }
    D.ops.commit(D.ops.OPS.addPerson(name, grp), { toast: 'Added ' + name + ' to People.', undo: D.ops.OPS.removePerson(name), undone: 'added ' + name + ' to People' });
    S.adding = null; S.addName = ''; S.addGrp = '';
    var p = D.model.personByName(name);
    if (p && p.meta.id) select(p.meta.id, { focus: '#pf-company' }); else D.render.render();
  }
};

/* ===================== keys ===================== */
function isTyping(t) {
  if (!t || !t.tagName) return false;
  if (t.isContentEditable) return true;
  if (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return true;
  if (t.tagName === 'INPUT') return !/^(checkbox|radio|button|submit|reset|range|color|file)$/i.test(t.type);
  return false;
}
var KD = {
  qa: function (el, ev) {
    if (ev.key === 'Enter') { ev.preventDefault(); addQuick(); }
    else if (ev.key === 'Escape' && (S.qa || el.value)) { ev.preventDefault(); S.qa = ''; S.qaType = null; D.model.forceClear('qa-in'); D.render.render(); }
  },
  pal: function (el, ev) {
    var flat = D.model.flatResults(D.links.search(S.palQ)), idx = Math.min(S.palI, Math.max(flat.length - 1, 0));
    if (ev.key === 'ArrowDown') { ev.preventDefault(); S.palI = Math.min(idx + 1, flat.length - 1); D.render.render(); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); S.palI = Math.max(idx - 1, 0); D.render.render(); }
    else if (ev.key === 'Enter') { ev.preventDefault(); runResult(flat[idx]); }
    else if (ev.key === 'Escape') { ev.preventDefault(); closeDialog(); }
  },
  title: function (el, ev) { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); el.blur(); } },
  sub: function (el, ev) {
    if (ev.key !== 'Enter') return;
    ev.preventDefault();
    var t = String(el.value || '').trim(), id = did(el);
    if (!t || !D.model.item(id)) return;
    S.subDraft = ''; D.model.forceClear(el.id);
    D.ops.commit(D.ops.OPS.addSub(id, t), { toast: 'Added the sub-task “' + D.model.clip(t, 40) + '” to ' + id + '.', undo: D.ops.OPS.removeSub(id, D.model.subsOf(D.model.item(id)).length, t), undone: 'added a sub-task to ' + id });
  },
  name: function (el, ev) { if (ev.key === 'Enter') { ev.preventDefault(); addNamesFrom(el); } },
  tag: function (el, ev) { if (ev.key === 'Enter') { ev.preventDefault(); addTagFrom(el); } },
  prj: function (el, ev) {
    if (ev.key === 'Enter') { ev.preventDefault(); addPrjFrom(el, true); }
    else if (ev.key === 'Escape' && el.value) { ev.preventDefault(); S.newPrj = ''; D.model.forceClear(el.id); D.render.render(); }
  },
  composer: function (el, ev) { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); if (S.sel) queueAsk(S.sel); } },
  cmt: function (el, ev) { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); addCommentFrom(did(el)); } },
  'cmt-edit': function (el, ev) {
    if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); var k = String(S.cmtEdit || '').split('|')[1]; if (k !== undefined) D.ops.saveComment(did(el), +k); }
    else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); S.cmtEdit = null; D.render.render(); }
  },
  dupq: function (el, ev) {
    if (ev.key === 'Enter') { ev.preventDefault(); var r = S.dupFor ? D.views.mergeCands(S.dupFor, S.dupQ) : null; if (r && r.list.length) mergeItems(r.list[0].id, S.dupFor); }
    else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); S.dupFor = null; S.dismissFor = null; D.render.render(); }
  },
  mergeq: function (el, ev) {
    if (ev.key === 'Enter') { ev.preventDefault(); var r = S.mergeFor ? D.views.mergeCands(S.mergeFor, S.mergeQ) : null; if (r && r.list.length) mergeItems(S.mergeFor, r.list[0].id); }
    else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); S.mergeFor = null; S.mergeQ = ''; D.render.render(); }
  },
  linkq: function (el, ev) {
    if (ev.key === 'Enter') { ev.preventDefault(); var lm = S.sel ? D.views.linkMode(S.sel) : 'related', r = S.sel ? D.views.linkCands(S.sel, lm, S.linkQ, { kind: D.views.linkKind(S.sel, lm), done: S.linkDone && D.views.linkDone(S.sel, lm) }) : null; if (r && r.list.length) addLink(S.sel, r.list[0].id); }
    else if (ev.key === 'Escape' && el.value) { ev.preventDefault(); S.linkQ = ''; D.model.forceClear(el.id); D.render.render(); }
  },
  sys: function (el, ev) {
    if (ev.key === 'Enter') { ev.preventDefault(); var r = S.sel ? D.views.linkCands(S.sel, 'related', S.sysQ, { kind: 'System' }) : null; if (r && r.list.length) addSystem(S.sel, r.list[0].id); }
    else if (ev.key === 'Escape' && el.value) { ev.preventDefault(); S.sysQ = ''; D.model.forceClear(el.id); D.render.render(); }
  },
  'e-link': function (el, ev) { if (ev.key === 'Enter') { ev.preventDefault(); addEntityLink(did(el)); } }
};
['name', 'tag', 'prj', 'sub'].forEach(function (k) { KD[k] = editOf(KD[k]); });
[IN, SUB, KD].forEach(function (t) { Object.keys(t).forEach(function (k) { t[k] = placed(t[k]); }); });
// closes the Snooze choices, putting the focus back on the Snooze… that opened them
function snoozeClose() {
  var id = S.snoozeFor;
  S.snoozeFor = null;
  if (id) focusShown('.main [data-act="snooze-open"][data-id="' + String(id).replace(/["\\]/g, '\\$&') + '"]'); else D.render.render();
}
function handleEsc(ev) {
  var t = ev.target;
  if (S.dialog) { ev.preventDefault(); closeDialog(); return; }
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') && isTyping(t) && t.hasAttribute('data-ch')) {
    ev.preventDefault();
    if (t.value !== t.defaultValue) { t.value = t.defaultValue; }
    t.blur();
    return;
  }
  if (S.dismissFor) { S.dismissFor = null; D.render.render(); return; }
  if (S.prepFor) { var p = S.prepFor; S.prepFor = null; focusShown(prepOpenSel(p)); return; }
  if (S.snoozeFor) { snoozeClose(); return; }
  if (S.confirm) { S.confirm = null; D.render.render(); return; }
  if (S.editAsk) { S.editAsk = null; D.render.render(); return; }
  if (S.adding) { S.adding = null; D.render.render(); return; }
  if (S.panel && S.sel) { ev.preventDefault(); closePanel(); return; }
  if (S.cur) { S.cur = null; D.render.render(); }
}
function trapTab(ev) {
  var d = document.querySelector('.dlg');
  if (!d) return;
  var f = Array.prototype.filter.call(d.querySelectorAll('button, input, select, textarea, [tabindex]:not([tabindex="-1"])'), function (x) { return !x.disabled && x.offsetParent !== null; });
  if (!f.length) return;
  var first = f[0], last = f[f.length - 1];
  if (!d.contains(document.activeElement)) { ev.preventDefault(); first.focus(); return; }
  if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
  else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
}
var GO_KEYS = { t: 'today', i: 'inbox', n: 'next', w: 'waiting', u: 'upcoming', l: 'calendar', f: 'fyi', a: 'all', p: 'projects', e: 'people', s: 'systems', r: 'review', c: 'claude', d: 'done' };
function onKey(ev) {
  var t = ev.target;
  if (typedIn(t) && !ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.key !== 'Tab' && ev.key !== 'Enter' && ev.key !== 'Escape') keyedIn = t;
  if (heldOn(t) && ev.key === 'Enter') { ev.preventDefault(); saveHeld(); return; }
  if (heldOn(t) && (ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && (ev.key === 'z' || ev.key === 'Z')) { ev.preventDefault(); dropHeld(t); return; }
  if (heldOn(t) && ev.key === 'Escape') held = null;
  var kd = t && t.closest ? t.closest('[data-kd]') : null;
  if (kd && KD[kd.getAttribute('data-kd')]) { KD[kd.getAttribute('data-kd')](kd, ev); if (ev.defaultPrevented) return; }
  if (!S.ready) return;
  if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey && (ev.key === 'k' || ev.key === 'K')) { ev.preventDefault(); if (S.dialog === 'palette') closeDialog(); else openPalette(); return; }
  if (ev.key === 'Escape') { handleEsc(ev); return; }
  if (S.dialog) { if (ev.key === 'Tab') trapTab(ev); return; }
  if (t && t.getAttribute && t.getAttribute('role') === 'tab' && !ev.altKey && (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft')) {
    ev.preventDefault();
    var tabs = ['details', 'links', 'claude'], k = tabs.indexOf(S.tab) + (ev.key === 'ArrowRight' ? 1 : -1);
    S.tab = tabs[(k + 3) % 3]; S.linkQ = '';
    D.render.focusLater('#tab-' + S.tab);
    return;
  }
  var typing = isTyping(t);
  // an empty Relationship or System search has nothing of its own to undo, and is where the focus goes after removing the last one
  if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && (ev.key === 'z' || ev.key === 'Z')) {
    if (!typing || ((t.id === 'f-linkq' || t.id === 'f-sys') && !t.value) || pageUndoIn(t)) { if (undoLast() || stepsField(t)) { ev.preventDefault(); if (typedAs(t)) typed = null; } return; }
  }
  if (typing || ev.ctrlKey || ev.metaKey || ev.altKey) return;
  var key = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
  if (S.gAt && Date.now() - S.gAt < 1500 && GO_KEYS[key]) { S.gAt = 0; ev.preventDefault(); go(GO_KEYS[key]); return; }
  S.gAt = 0;
  var onButton = t && (t.tagName === 'BUTTON' || t.tagName === 'A' || (t.tagName === 'INPUT'));
  switch (key) {
    case '/': ev.preventDefault(); openPalette(); return;
    case '?': ev.preventDefault(); openKeys(); return;
    case 'g': S.gAt = Date.now(); return;
    case 'n': ev.preventDefault(); quickAddFocus(); return;
    case 'j': ev.preventDefault(); moveCursor(1); return;
    case 'k': ev.preventDefault(); moveCursor(-1); return;
    case 'ArrowDown': if (!onButton && t === document.body) { ev.preventDefault(); moveCursor(1); } return;
    case 'ArrowUp': if (!onButton && t === document.body) { ev.preventDefault(); moveCursor(-1); } return;
    case 'Enter': { var r = !onButton && rowAt(S.cur); if (r && r.id) { ev.preventDefault(); if (inRows(r.id)) select(r.id, { row: r.k }); else goAny(r.id); } return; }
    case 'x': { var id = targetId(); if (id && kindOf(id) === 'T' && (D.model.whereOf(id) === 'open' || D.model.whereOf(id) === 'done')) { ev.preventDefault(); placed(function () { toggleDone(id, true); })(t); } return; }
    case 'a': { var a = targetId(); if (a && D.model.whereOf(a) === 'inbox') { ev.preventDefault(); placed(function () { accept(a); })(t); } return; }
    case 'd': { var d = targetId(); if (d && D.model.whereOf(d) === 'inbox') { ev.preventDefault(); S.dismissFor = d; S.dupFor = null; S.dismissAt = S.panel && S.sel === d ? 'panel' : 'row'; if (!S.panel) S.cur = rowOf(d); D.render.focusLater(S.dismissAt === 'panel' ? '.panel .reasons .chipbtn' : '.main [data-row="' + d + '"] .reasons .chipbtn'); } return; }
    case 'c': { var c = targetId(); if (c && inRows(c)) { ev.preventDefault(); select(c, { tab: 'claude', focus: '#f-composer' }); } return; }
  }
}

/* ===================== folder access and start-up ===================== */
async function loadFolderSugs() {
  try { var sugs = await D.files.folderSuggestions(); if (sugs) { S.folderSugs = sugs; D.render.render(); } } catch (e) { /* no suggestions */ }
}
async function pickFolder() {
  var h;
  try { h = await window.showDirectoryPicker({ id: 'discerny', mode: 'readwrite' }); }
  catch (e) { if (e && e.name === 'AbortError') return; S.gate = { mode: 'error', msg: D.files.errText(e) }; D.render.render(); return; }
  D.files.useFolder(h); S.folder = h.name;
  try { await h.getFileHandle('TASKS.md'); }
  catch (e) { if (e && e.name === 'NotFoundError') { S.gate = { mode: 'wrong', msg: '“' + h.name + '” has no TASKS.md.' }; D.render.render(); return; } }
  await D.files.idbSet('dir', h);
  openFolder();
}
// Switching data folders reloads the page, so nothing from the old folder (undo, selection, timestamps) carries over.
async function changeFolder() {
  if (D.files.srv) {
    if (S.dialog !== 'folder') { S.dlgReturn = document.activeElement; S.folderPath = ''; S.folderErr = ''; }
    S.dialog = 'folder'; D.render.render();
    if (D.files.srv.canSwitch) { loadFolderSugs(); D.render.focusLater('#folder-path'); } else D.render.focusLater('.dlg .xbtn');
    return;
  }
  if (D.files.Q.jobs.some(function (j) { return !j.sync; })) { D.ops.toastShow('Wait until your changes are saved, then change folder.'); return; }
  var h;
  try { h = await window.showDirectoryPicker({ id: 'discerny', mode: 'readwrite' }); }
  catch (e) { if (!e || e.name !== 'AbortError') D.ops.toastShow('Couldn’t open the folder: ' + D.files.errText(e)); return; }
  try { await h.getFileHandle('TASKS.md'); }
  catch (e) { D.ops.toastShow('“' + h.name + '” has no TASKS.md, so it isn’t a Discerny data folder.'); return; }
  if (!(await D.files.idbSet('dir', h))) { D.ops.toastShow('Couldn’t remember the new folder.'); return; }
  location.reload();
}
async function regrant() {
  if (!D.files.dir) { pickFolder(); return; }
  try {
    var p = await D.files.dir.requestPermission({ mode: 'readwrite' });
    if (p === 'granted') { openFolder(); return; }
    S.gate = { mode: 'denied', msg: '' };
  } catch (e) { S.gate = { mode: 'error', msg: D.files.errText(e) }; }
  D.render.render();
}
async function openFolder() {
  if (D.files.srv && D.files.srv.problem === 'none') { S.gate = { mode: 'nofolder', msg: '' }; D.render.render(); loadFolderSugs(); D.render.focusLater('#folder-path'); return; }
  if (D.files.srv && D.files.srv.canSwitch) loadFolderSugs();
  S.folder = D.files.srv ? D.files.srv.name : D.files.dir.name;
  if (!D.files.srv) try { await D.files.dir.getFileHandle('TASKS.md'); }
  catch (e) {
    if (e && e.name === 'NotFoundError') S.gate = { mode: 'wrong', msg: '“' + D.files.dir.name + '” has no TASKS.md.' };
    else if (D.files.isPermErr(e)) S.gate = { mode: D.files.srv ? 'srvdown' : 'reconnect', msg: '' };
    else S.gate = { mode: 'error', msg: D.files.errText(e) };
    D.render.render();
    return;
  }
  S.gate = { mode: 'loading', msg: '' };
  D.render.render();
  try {
    var g = await D.files.formatGate();
    if (g) { S.gate = g; D.render.render(); return; }
    D.model.setSettings(readSettings(await D.files.readText(SETTINGS_FILE)));
    var m = await D.ops.loadAll(); D.ops.applyLoaded(m); S.lastSync = Date.now();
  }
  catch (e) {
    console.error(e);
    // The server switched folders between /api/info and these reads: open the folder it serves now.
    if (D.files.isMoved(e)) { location.reload(); return; }
    S.gate = D.files.isPermErr(e) ? { mode: D.files.srv ? 'srvdown' : 'reconnect', msg: '' } : { mode: 'error', msg: D.files.errText(e) }; D.render.render(); return;
  }
  S.ready = true;
  land();
  startTimers();
  D.render.focusLater('#page-title');
  if (D.files.Q.jobs.length) D.files.kick();
}
var timersOn = false, lastDay = '';
function startTimers() {
  if (timersOn) return;
  timersOn = true;
  lastDay = D.model.todayStr();
  setInterval(poll, 3000);
  setInterval(function () { if (!document.hidden) D.render.render(); if (D.model.todayStr() !== lastDay) { lastDay = D.model.todayStr(); D.render.render(); } }, 30000);
  window.addEventListener('focus', function () { poll(); D.render.render(); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { poll(); D.render.render(); } });
}

D.input = {
  land: land, go: go, goAny: goAny, select: select, closePanel: closePanel, toggleDone: toggleDone, accept: accept,
  dismiss: dismiss, mergeItems: mergeItems, deleteTask: deleteTask, addQuick: addQuick, addCommentFrom: addCommentFrom,
  addLink: addLink, ACT: ACT, CH: CH, IN: IN, SUB: SUB, onKey: onKey, onBeforeInput: onBeforeInput, onFocusOut: onFocusOut, openFolder: openFolder,
  saveHeld: saveHeld
};
// When a toast shows over the focused element, as in a narrow window, its pane scrolls it clear above the toast, once; and so does J or
// K moving the cursor to a row under a toast showing. The layout and the toast's place stay as they are.
var toastSeen = 0, curMoved = false;
function clearOfToast() {
  var t = S.toasts[S.toasts.length - 1], moved = curMoved;
  curMoved = false;
  if (!t || (t.id <= toastSeen && !moved)) return;
  toastSeen = Math.max(toastSeen, t.id);
  var a = document.activeElement, b = document.querySelector('.toasts');
  if (!a || a === document.body || !a.getBoundingClientRect || !a.closest || !b) return;
  var pane = a.closest('.main, .panel'), row = a.closest('.main [data-row]');
  if (!pane) return;
  var f = (row && row.getBoundingClientRect ? row : a).getBoundingClientRect(), tb = b.getBoundingClientRect(), d = f.bottom - (tb.top - 12);
  // never so far that its top, such as the Side panel's title, goes up out of the pane
  if (pane.getBoundingClientRect) d = Math.min(d, f.top - pane.getBoundingClientRect().top);
  if (d > 0 && f.right > tb.left && f.left < tb.right) pane.scrollTop += d;
}
// The page-meaning half of drawing, set off by render after each frame.
D.files.install('afterDraw', function () {
  pageStale = false;
  scrollCalendar();
  // a cursor whose own row isn't on the page goes to its ID's first row there
  if (S.ready && S.m && S.cur && !rowAt(S.cur)) {
    var cur = (pageRows().filter(function (x) { return x.id && x.id === keyId(S.cur); })[0] || {}).k;
    if (cur) { S.cur = cur; S.scrollRow = cur; D.render.render(); }
  }
  // the row asked for, or the cursor's when it is on another row of the same ID, so the two stay together
  if (S.scrollRow) {
    var r = document.querySelector(rowSel(S.cur && keyId(S.cur) === keyId(S.scrollRow) && rowAt(S.cur) ? S.cur : S.scrollRow));
    S.scrollRow = null;
    scrollTo(r, 'nearest');
  }
  // the whole row, when the focus is in one
  // the Side panel's top, by its title, as the panel may be taller than the window
  if (scrollSel) { var f = document.querySelector(scrollSel), top = scrollSel === '#panel-top'; scrollSel = null; scrollTo(f && f.closest && !top ? f.closest('.main [data-row]') || f : f, top ? 'start' : 'nearest'); }
  clearOfToast();
  if (D.links.nav.offView && document.querySelector('.main [data-row="' + D.links.nav.offView + '"], .main [data-k="ack-' + D.links.nav.offView + '"]')) { D.links.nav.offView = null; D.render.render(); }
  var n = S.ready && S.m ? D.model.inboxCount() : 0, h1 = document.getElementById('page-title');
  if (S.ready && S.m) D.links.syncLink();
  var it = S.ready && S.m ? D.links.linkItem() : null;
  var title = (it ? D.model.labelOf(it) + ' · ' : '') + (S.ready && h1 ? h1.textContent + ' · ' : '') + 'Discerny' + (n ? ' (' + n + ' in inbox)' : '');
  if (document.title !== title) document.title = title;
});
})();
