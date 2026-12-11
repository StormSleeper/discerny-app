// The render concern: puts markup on the page, by the morph, and keeps layout and focus. It never knows what a View means: it draws
// D.views.page() and fires afterDraw for whatever follows. Everything it shares is on D.render, and the rest stays private to this file.
(function () {
'use strict';
var S = D.model.S;

/* ===================== DOM morphing: update the page in place so focus, caret and scroll survive ===================== */
function keyOf(n) { if (n.nodeType !== 1) return null; return n.getAttribute('data-k') || (n.id ? '#' + n.id : null); }
function sameNode(a, b) { return a.nodeType === b.nodeType && (a.nodeType !== 1 || (a.tagName === b.tagName && a.namespaceURI === b.namespaceURI)); }
function morphAttrs(a, b) {
  var ba = b.attributes, i;
  for (i = 0; i < ba.length; i++) { var at = ba[i]; if (a.getAttribute(at.name) !== at.value) a.setAttribute(at.name, at.value); }
  var aa = a.attributes;
  for (i = aa.length - 1; i >= 0; i--) { var n = aa[i].name; if (!b.hasAttribute(n)) a.removeAttribute(n); }
}
function morphNode(a, b) {
  if (a.nodeType !== 1) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
  morphAttrs(a, b);
  var tag = a.tagName, focused = a === document.activeElement && !D.model.forced.has(a.id);
  if (tag === 'INPUT') {
    if (a.type === 'checkbox' || a.type === 'radio') { var c = b.hasAttribute('checked'); if (a.checked !== c) a.checked = c; }
    else if (!focused) { var v = b.getAttribute('value') || ''; if (a.value !== v) a.value = v; }
    return;
  }
  if (tag === 'TEXTAREA') {
    var tv = b.textContent;
    if (a.defaultValue !== tv) a.defaultValue = tv;
    if (!focused && a.value !== tv) a.value = tv;
    return;
  }
  morphChildren(a, b);
  if (tag === 'SELECT') { var so = b.querySelector('option[selected]'), sv = so ? so.getAttribute('value') : (a.options[0] ? a.options[0].value : ''); if (a.value !== sv) a.value = sv; }
}
function morphChildren(a, b) {
  var old = new Map(), c;
  for (c = a.firstChild; c; c = c.nextSibling) { var k0 = keyOf(c); if (k0) old.set(k0, c); }
  var cur = a.firstChild, kids = Array.prototype.slice.call(b.childNodes);
  for (var i = 0; i < kids.length; i++) {
    var n = kids[i], k = keyOf(n), m = null;
    if (k) { m = old.get(k) || null; if (m && !sameNode(m, n)) m = null; if (m) old.delete(k); }
    else if (cur && !keyOf(cur) && sameNode(cur, n)) m = cur;
    if (m) { if (m === cur) cur = cur.nextSibling; else a.insertBefore(m, cur); morphNode(m, n); }
    else a.insertBefore(n, cur);
  }
  while (cur) { var nx = cur.nextSibling; a.removeChild(cur); cur = nx; }
}

/* ===================== keeping the place: the rows in view stay put when rows above them come or go ===================== */
// The morph moves the rows it keeps when those before them go, which the browser's own scroll anchoring doesn't follow, so a redraw
// would leave the page where it was in pixels and the rows read slide up out of sight.
// It holds on to what the morph keys, data-k, as it knows nothing of what a row is: a section or a row, whichever comes first.
// The scrolled box is the page's main column, with its header stuck at the top.
// a part of a pixel down is still the top
function scroller() { var m = document.getElementById('main'); return m && m.scrollTop >= 1 ? m : null; }
function viewTop(m) { var h = m.querySelector('.head'); return m.getBoundingClientRect().top + (h ? h.offsetHeight : 0); }
// -> the first keyed element whose top is in view and those after it, with how far below the header its top is, or null at the top
// of the page. Never the box that holds the whole page, which starts at the top whatever is in view
function placeOf() {
  var m = scroller();
  if (!m) return null;
  var top = viewTop(m), wrap = m.querySelector('.wrap'), els = Array.prototype.slice.call(m.querySelectorAll('[data-k]')), n, r;
  for (n = 0; n < els.length; n++) { if (els[n] === wrap) continue; r = els[n].getBoundingClientRect(); if (r.height && r.top >= top - 1) break; }
  return n < els.length ? { m: m, wrap: wrap, at: r.top - top, els: els.slice(n) } : null;
}
// puts the first of them still on the page where the first one was, when the page it is on is the same one
function keepPlace(p) {
  if (!p || !document.contains(p.m) || p.m.querySelector('.wrap') !== p.wrap) return;
  var n = 0, r = null, d = 0;
  for (; n < p.els.length && !r; n++) if (p.m.contains(p.els[n]) && p.els[n].getBoundingClientRect().height) r = p.els[n];
  if (r) d = r.getBoundingClientRect().top - viewTop(p.m) - p.at;
  // nothing moved: setting it anyway would stop a scroll the User is in the middle of
  if (Math.abs(d) >= 1) p.m.scrollTop += d;
}

/* ===================== render ===================== */
var renderQ = false;
// The window's width, for layout: model reads it from S.width, as it can't ask the DOM.
function measure() { S.width = window.innerWidth; }
function render() { if (renderQ) return; renderQ = true; requestAnimationFrame(renderNow); }
function renderNow() {
  measure();
  renderQ = false;
  var root = document.getElementById('app');
  var html;
  try { html = D.views.page(); }
  catch (e) { console.error(e); html = '<div class="gate"><main class="gate-c"><h1>Something went wrong drawing the page</h1><p>' + D.views.esc(D.files.errText(e)) + '</p><p class="hint">Your files are not affected. Reload the page to try again.</p></main></div>'; }
  var t = document.createElement('template');
  t.innerHTML = html;
  var ae = document.activeElement, ss = null, se = null;
  try { if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA') && typeof ae.selectionStart === 'number') { ss = ae.selectionStart; se = ae.selectionEnd; } } catch (e) { /* some inputs have no selection */ }
  // only when the files changed: the page's own changes leave the scroll where it was, so the User sees what they did, as an Undo's row
  var place = S.fromFiles ? placeOf() : null;
  S.fromFiles = false;
  morphChildren(root, t.content);
  // before afterDraw, so that a scroll asked for there, such as to a row or to today, wins
  keepPlace(place);
  D.model.forced.clear();
  if (ae && ae !== document.body && document.activeElement !== ae) {
    if (document.contains(ae)) { ae.focus({ preventScroll: true }); try { if (ss != null) ae.setSelectionRange(ss, se); } catch (e) { /* ignore */ } }
    else if (ae.id && document.getElementById(ae.id)) document.getElementById(ae.id).focus({ preventScroll: true });
  }
  // the morph takes away the height fit set, as it isn't in the markup, so each frame sets it again
  Array.prototype.forEach.call(document.querySelectorAll('textarea.fit'), fit);
  afterRender();
}
// Makes a box as tall as its whole text, so it never scrolls inside. It measures a hidden copy beside it, at its width, so the box
// itself never shrinks while measured, which would move the page under the User.
function fit(el) {
  if (!el.offsetWidth) return; // not laid out yet: a copy at no width would make it far too tall
  var c = el.cloneNode(false);
  c.removeAttribute('id');
  c.value = el.value;
  c.style.cssText = 'position:absolute;visibility:hidden;height:auto;overflow:hidden;width:' + el.offsetWidth + 'px';
  el.parentNode.insertBefore(c, el.nextSibling);
  var h = c.scrollHeight + el.offsetHeight - el.clientHeight;
  el.parentNode.removeChild(c);
  el.style.height = h + 'px';
}
// While toasts show, room under the main column's end as tall as they stand from the window's foot, and 12px, so even its last row can
// scroll clear of them. Set on every draw, so it follows the toasts as they come and go.
function toastRoom() {
  var de = document.documentElement, b = document.querySelector('.toasts'), r = b && b.getBoundingClientRect ? b.getBoundingClientRect() : null;
  if (!de || !de.style || !de.style.setProperty) return;
  de.style.setProperty('--toast-room', r && r.bottom > r.top && window.innerHeight ? Math.max(0, Math.ceil(window.innerHeight - r.top + 12)) + 'px' : '0px');
}
function afterRender() {
  toastRoom();
  if (S.focusSel) {
    var el = document.querySelector(S.focusSel);
    S.focusSel = null;
    if (el) el.focus({ preventScroll: true });
  }
  D.files.fire('afterDraw');
}
function focusLater(sel) {
  S.focusSel = sel;
  var el = document.querySelector(sel);
  if (!el) { renderNow(); return; }
  try { el.focus({ preventScroll: true }); } catch (e) { /* not focusable yet */ }
  render();
}

D.render = {
  get renderQ() { return renderQ; },
  render: render, renderNow: renderNow, focusLater: focusLater, measure: measure, fit: fit
};
D.files.install('redraw', function () { render(); });
})();
