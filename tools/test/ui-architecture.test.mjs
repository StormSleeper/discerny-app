// Keeps the UI's concerns apart. Plain scripts share one global scope and there's no build or linter, so this
// test is what holds the boundaries: it reads the page and the files in ui/ as text, with strings and comments
// stripped. Each concern may use only those before it in CONCERNS.
//   node --test tools/test/ui-architecture.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const UI = path.join(REPO, 'ui');
const PAGE = fs.readFileSync(path.join(REPO, 'discerny.html'), 'utf8');
const CORE = fs.readFileSync(path.join(UI, 'core.js'), 'utf8');

// The script files in load order, and the one stylesheet. `views` spans the four views- files.
const CONCERNS = ['core', 'files', 'model', 'ops', 'links', 'views-shell', 'views-lists', 'views-records', 'views-panel', 'render', 'input', 'main'];
const SCRIPTS = CONCERNS.map(c => `ui/${c}.js`);
const STYLESHEET = 'ui/discerny.css';

// ---------------------------------------------------------------- reading code as text

// A regular expression can only start where a value is expected.
const BEFORE_REGEX = /(^|[(,=:[!&|?{};+\-*%<>~^\n]|\b(?:return|typeof|case|in|of|delete|void|throw|new|else|do))\s*$/;

// The source with comments gone, and each string, template text and regular expression emptied. Code inside a
// template's ${...} stays, as it runs. With keepStrings, strings and template text stay, for reading hook names and markup.
function codeOf(src, { keepStrings = false } = {}) {
  const n = src.length;
  let i = 0;
  const quoted = (q) => { const from = i; i++; while (i < n && src[i] !== q) { if (src[i] === '\\') i++; i++; } i++; return keepStrings ? src.slice(from, i) : "''"; };
  const template = () => {
    let out = '`';
    i++;
    while (i < n && src[i] !== '`') {
      if (src[i] === '\\') { if (keepStrings) out += src.slice(i, i + 2); i += 2; }
      else if (src[i] === '$' && src[i + 1] === '{') { i += 2; out += ' ' + scan(true) + ' '; }
      else { if (keepStrings) out += src[i]; i++; }
    }
    i++;
    return out + '`';
  };
  const regex = () => {
    let inClass = false;
    i++;
    while (i < n && (src[i] !== '/' || inClass) && src[i] !== '\n') {
      if (src[i] === '\\') i++;
      else if (src[i] === '[') inClass = true;
      else if (src[i] === ']') inClass = false;
      i++;
    }
    i++;
    while (i < n && /[a-z]/.test(src[i])) i++;
    return "''";
  };
  // Reads code to the end, or to the brace that closes a template's ${...}.
  function scan(inTemplate) {
    let out = '', depth = 0;
    while (i < n) {
      const c = src[i], d = src[i + 1];
      if (c === '/' && d === '/') { while (i < n && src[i] !== '\n') i++; }
      else if (c === '/' && d === '*') { i = src.indexOf('*/', i + 2); i = i < 0 ? n : i + 2; out += ' '; }
      else if (c === "'" || c === '"') out += quoted(c);
      else if (c === '`') out += template();
      else if (c === '/' && BEFORE_REGEX.test(out.slice(-12))) out += regex();
      else if (inTemplate && c === '}' && !depth) { i++; return out; }
      else { if (c === '{') depth++; else if (c === '}') depth--; out += c; i++; }
    }
    return out;
  }
  return scan(false);
}

// The names a piece of code uses: no property after a dot, and no key in an object literal.
function namesUsed(code) {
  const used = new Set();
  const space = (j, step) => { while (j >= 0 && j < code.length && /\s/.test(code[j])) j += step; return code[j]; };
  for (const m of code.matchAll(/[A-Za-z_$][\w$]*/g)) {
    if (m.index > 0 && /[\w$]/.test(code[m.index - 1])) continue; // the end of a number, such as 1e5
    const before = space(m.index - 1, -1), after = space(m.index + m[0].length, 1);
    if (before === '.') continue;
    if (after === ':' && (before === '{' || before === ',')) continue;
    used.add(m[0]);
  }
  return used;
}

// The names a piece of code declares anywhere: functions, parameters, catch variables and var, let and const.
// Scopes aren't followed, so a name declared in one function counts as known in all of this file.
function namesDeclared(code) {
  const known = new Set();
  const addAll = (s) => { for (const m of s.matchAll(/[A-Za-z_$][\w$]*/g)) known.add(m[0]); };
  for (const m of code.matchAll(/\bfunction\s*\*?\s*([A-Za-z_$][\w$]*)?\s*\(([^)]*)\)/g)) { if (m[1]) known.add(m[1]); addAll(m[2].replace(/=[^,]*/g, '')); }
  for (const m of code.matchAll(/\bcatch\s*\(([^)]*)\)/g)) addAll(m[1]);
  for (const m of code.matchAll(/\(([^()]*)\)\s*=>/g)) addAll(m[1].replace(/=[^,]*/g, ''));
  for (const m of code.matchAll(/([A-Za-z_$][\w$]*)\s*=>/g)) known.add(m[1]);
  for (const m of code.matchAll(/\b(?:var|let|const)\s+/g)) {
    // A name comes first and after each comma at the declaration's own depth, up to its semicolon or closing bracket.
    let depth = 0, wantName = true;
    for (let i = m.index + m[0].length; i < code.length; i++) {
      const c = code[i];
      if (wantName) {
        if (/\s/.test(c)) continue;
        wantName = false;
        if (c === '[' || c === '{') {
          let end = i, d = 0;
          do { if ('[{'.includes(code[end])) d++; else if (']}'.includes(code[end])) d--; end++; } while (d && end < code.length);
          addAll(code.slice(i, end));
          i = end - 1;
        } else {
          const name = /^[A-Za-z_$][\w$]*/.exec(code.slice(i, i + 80));
          if (name) { known.add(name[0]); i += name[0].length - 1; }
        }
      } else if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) { if (!depth) break; depth--; }
      else if (!depth && c === ';') break;
      else if (!depth && c === ',') wantName = true;
    }
  }
  return known;
}

// The names declared at the top level of a piece of code, with nothing from inside a bracket.
function namesAtTopLevel(code) {
  let depth = 0, outer = '';
  for (const c of code) {
    if ('([{'.includes(c)) { if (!depth) outer += c; depth++; }
    else if (')]}'.includes(c)) { depth--; if (!depth) outer += c; }
    else if (!depth) outer += c;
  }
  assert.equal(depth, 0, 'brackets should balance, or the code was misread');
  return namesDeclared(outer);
}

// ---------------------------------------------------------------- the page's tags and the ui/ folder

// Each <script> and stylesheet in the page, in order: { src } for one in a file, { inline: true } for one in the page.
function pageTags(html) {
  const tags = [];
  for (const m of html.matchAll(/<script\b([^>]*)>|<link\b([^>]*)>/gi)) {
    const attrs = m[1] ?? m[2], src = /\b(?:src|href)="([^"]*)"/.exec(attrs)?.[1];
    if (m[1] !== undefined) tags.push(src ? { kind: 'script', src, attrs } : { kind: 'inline', attrs });
    else if (/\brel="stylesheet"/.test(attrs)) tags.push({ kind: 'style', src });
  }
  return tags;
}

// What's wrong with the page's tags and the folder's files; the folder holds `files`, named as ui/<name>.
function layoutProblems(html, files) {
  const out = [], tags = pageTags(html);
  const scripts = tags.filter(t => t.kind === 'script').map(t => t.src);
  const known = scripts.filter(s => SCRIPTS.includes(s));
  scripts.filter(s => !SCRIPTS.includes(s)).forEach(s => out.push(`the page loads ${s}, which isn't a concern's file`));
  if (known.join() !== SCRIPTS.filter(s => known.includes(s)).join()) out.push(`script tags out of concern order: ${known.join(', ')}`);
  if (new Set(known).size !== known.length) out.push('a script tag appears twice');
  tags.filter(t => t.kind === 'script' && /\b(type|async|defer)\b/.test(t.attrs)).forEach(t => out.push(`${t.src} isn't an ordinary script tag`));
  const styles = tags.filter(t => t.kind === 'style').map(t => t.src);
  if (styles.join() !== STYLESHEET) out.push(`the page's stylesheets should be just ${STYLESHEET}: ${styles.join(', ')}`);
  // The page's one script of its own is the snippet in its head, which runs before first paint. Everything else is in a file.
  const own = [...html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>/gi)], headEnd = html.indexOf('</head>');
  if (own.some(m => m.index > headEnd)) out.push("the page's body holds a script of its own");
  if (own.filter(m => m.index < headEnd).length !== 1) out.push("the page's head should hold one script of its own, the snippet that runs before first paint");
  if (/<style\b/i.test(html)) out.push('the page holds a style of its own');
  for (const f of files) if (f !== STYLESHEET && !SCRIPTS.includes(f)) out.push(`ui/ holds an unlisted file: ${f}`);
  SCRIPTS.filter(s => !scripts.includes(s)).forEach(s => out.push(`no script tag loads ${s}`));
  [...scripts, ...styles].filter(s => (SCRIPTS.includes(s) || s === STYLESHEET) && !files.includes(s)).forEach(s => out.push(`the page names ${s}, which isn't there`));
  return out;
}

const uiFiles = () => fs.readdirSync(UI).map(n => 'ui/' + n);

// ---------------------------------------------------------------- core's rules

// JavaScript's own words and built-ins, which is all core may use from outside itself.
const BUILT_INS = new Set(('break case catch class const continue debugger default delete do else export extends false finally for function if import in instanceof let new null of return super switch this throw true try typeof var void while with yield async await arguments ' +
  'undefined NaN Infinity Object Array String Number Boolean Symbol BigInt Math Date JSON RegExp Map Set WeakMap WeakSet Promise Error TypeError RangeError SyntaxError Intl parseInt parseFloat isNaN isFinite encodeURIComponent decodeURIComponent encodeURI decodeURI').split(' '));

// What's wrong with core's source: anything it uses from outside itself, or D beyond creating it.
function coreProblems(src) {
  const code = codeOf(src), known = namesDeclared(code), out = [];
  for (const n of namesUsed(code)) if (!known.has(n) && !BUILT_INS.has(n)) out.push(`core uses ${n}, from outside itself`);
  const creating = [...code.matchAll(/(?<![\w$.])D(?![\w$])/g)].length;
  if (creating !== 1 || !/^var D = \{ core: \{/m.test(code)) out.push(`core should use D only to create it, as var D = { core: {...} }, but mentions it ${creating} times`);
  return out;
}

// ---------------------------------------------------------------- rules for every concern

// A file's concern: the views- files are all one.
const concernOf = (file) => path.basename(file, '.js').replace(/^views-.*/, 'views');
const ORDER = ['core', 'files', 'model', 'ops', 'links', 'views', 'render', 'input', 'main'];
const readRepo = (f) => fs.readFileSync(path.join(REPO, f), 'utf8');

// The snippet in the page's head, the one script that isn't in a file.
function headSnippet(html) {
  return /<head>[\s\S]*?<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
}

// A concern uses only the namespaces before it, and assigns only to its own.
function namespaceProblems(concern, src) {
  const out = [], at = ORDER.indexOf(concern);
  for (const m of codeOf(src).matchAll(/(?<![\w$.])D\.([A-Za-z_$][\w$]*)(\.[A-Za-z_$][\w$]*)?(\s*=(?!=))?/g)) {
    if (ORDER.indexOf(m[1]) > at || ORDER.indexOf(m[1]) < 0) out.push(`${concern} uses D.${m[1]}, which comes after it`);
    if (m[3] && m[1] !== concern) out.push(`${concern} assigns to D.${m[1]}${m[2] || ''}, another concern's namespace`);
  }
  return out;
}

// Strings that start a tag: building markup, which only the views do.
function markupProblems(concern, src) {
  return [...codeOf(src, { keepStrings: true }).matchAll(/(['"`])\s*<\/?[A-Za-z][^'"`]{0,30}/g)].map(m => `${concern} builds markup: ${m[0]}`);
}

// A local D would hide the namespace.
function shadowProblems(where, src) {
  return namesDeclared(codeOf(src)).has('D') ? [`${where} declares a local D, which hides the namespace`] : [];
}

// Call sites name what they use in full. The one alias a file may have is var S = D.model.S.
function aliasProblems(where, src) {
  const out = [];
  for (const m of codeOf(src).matchAll(/\b(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*(D\.[a-z]+\.[A-Za-z_$][\w$]*)\s*[;,\n]/g)) {
    if (m[1] !== 'S' || m[2] !== 'D.model.S') out.push(`${where} aliases ${m[2]} as ${m[1]}`);
  }
  return out;
}

// ---------------------------------------------------------------- files's rules

// What files may use from the browser, beyond JavaScript's own built-ins. `get` is the word in its accessors.
const FILES_BROWSER = new Set(['D', 'get', 'fetch', 'indexedDB', 'setTimeout', 'clearTimeout', 'console']);

// What's wrong with files's source: anything from outside itself and core, any mention of state or Items, or the DOM.
function filesProblems(src, core = CORE) {
  const code = codeOf(src), out = [];
  const known = new Set([...namesDeclared(code), ...namesAtTopLevel(codeOf(core))]);
  for (const n of namesUsed(code)) if (!known.has(n) && !BUILT_INS.has(n) && !FILES_BROWSER.has(n)) out.push(`files uses ${n}, from outside itself and core`);
  for (const [what, re] of [['S.', /(?<![\w$.])S\./], ['OPS', /(?<![\w$.])OPS\b/], ['.items', /\.items\b/], ['.meta', /\.meta\b/], ['.people', /\.people\b/], ['document', /(?<![\w$.])document\b/], ['window', /(?<![\w$.])window\b/], ['location', /(?<![\w$.])location\b/]]) {
    if (re.test(code)) out.push(`files mentions ${what}`);
  }
  return out;
}

// ---------------------------------------------------------------- model's rules

// What model may use beyond itself, core and JavaScript's own built-ins: its one word from the browser is localStorage, for the User's preferences.
const MODEL_BROWSER = new Set(['D', 'get', 'localStorage']);

// What's wrong with model's source: anything from outside itself and core, the DOM, markup, or reaching files for anything but its hook.
function modelProblems(src, core = CORE) {
  const code = codeOf(src), out = [];
  const known = new Set([...namesDeclared(code), ...namesAtTopLevel(codeOf(core))]);
  for (const n of namesUsed(code)) if (!known.has(n) && !BUILT_INS.has(n) && !MODEL_BROWSER.has(n)) out.push(`model uses ${n}, from outside itself and core`);
  const used = namesUsed(code);
  for (const what of ['document', 'window', 'location', 'OPS']) if (used.has(what)) out.push(`model mentions ${what}`);
  for (const m of code.matchAll(/(?<![\w$.])D\.files\.([A-Za-z_$][\w$]*)/g)) if (m[1] !== 'install') out.push(`model reaches D.files.${m[1]}: it never changes files`);
  return out.concat(markupProblems('model', src));
}

// ---------------------------------------------------------------- ops's rules

// What ops may use from the browser, beyond itself, core and JavaScript's own built-ins: its timers, for toasts and rereading a file, and the console.
const OPS_BROWSER = new Set(['D', 'setTimeout', 'console']);

// What's wrong with ops's source: anything from outside itself and core, the DOM or location, or markup.
function opsProblems(src, core = CORE) {
  const code = codeOf(src), out = [];
  const known = new Set([...namesDeclared(code), ...namesAtTopLevel(codeOf(core))]);
  const used = namesUsed(code);
  for (const n of used) if (!known.has(n) && !BUILT_INS.has(n) && !OPS_BROWSER.has(n)) out.push(`ops uses ${n}, from outside itself and core`);
  return out.concat(markupProblems('ops', src));
}

// ---------------------------------------------------------------- links's rules

// What links may use from the browser, beyond itself, core and JavaScript's own built-ins: reading and writing the hash, and nothing else of the address.
const LINKS_BROWSER = new Set(['D', 'location']);

// What's wrong with links's source: anything from outside itself and core, which is how it would navigate or use the DOM; ops; any other use of the address; or markup.
function linksProblems(src, core = CORE) {
  const code = codeOf(src), out = [];
  const known = new Set([...namesDeclared(code), ...namesAtTopLevel(codeOf(core))]);
  for (const n of namesUsed(code)) if (!known.has(n) && !BUILT_INS.has(n) && !LINKS_BROWSER.has(n)) out.push(`links uses ${n}, from outside itself and core`);
  if (/(?<![\w$.])D\.ops\b/.test(code)) out.push('links uses D.ops: it never changes Items');
  if (/(?<![\w$.])location\b(?!\s*\.\s*(?:hash|replace)\b)/.test(code)) out.push('links uses location for more than the hash');
  return out.concat(markupProblems('links', src));
}

// ---------------------------------------------------------------- views's rules

// The four files of the views, which are one concern.
const VIEW_FILES = SCRIPTS.filter(f => concernOf(f) === 'views');

// What a piece of code does to a value it should only read: assigning to it, or a method that changes it. `root` is a pattern for the value, and `bare` allows it with no member after it.
function changesTo(code, root) {
  const member = String.raw`(?:\.[A-Za-z_$][\w$]*|\[[^\]]*\])`;
  return [
    new RegExp(String.raw`${root}${member}+\s*(?:=(?!=)|\+\+|--|[-+*/%]=|\|\|=|&&=|\?\?=)`),
    new RegExp(String.raw`${root}${member}*\.(?:push|pop|shift|unshift|splice|sort|reverse|fill|add|delete|clear|set)\s*\(`),
    new RegExp(String.raw`(?:\+\+|--|\bdelete\s)\s*${root}\b`),
  ].some(re => re.test(code));
}

// What's wrong with a views file: anything from outside itself and core, which is how it would reach the DOM, fetch or a later concern's private names; ops; files beyond Q and srv; or changing app state.
function viewsProblems(src, core = CORE) {
  const code = codeOf(src), out = [];
  const known = new Set([...namesDeclared(code), ...namesAtTopLevel(codeOf(core)), 'D']);
  for (const n of namesUsed(code)) if (!known.has(n) && !BUILT_INS.has(n)) out.push(`views uses ${n}, from outside itself and core`);
  if (/(?<![\w$.])D\.ops\b/.test(code)) out.push('views uses D.ops: drawing never changes anything');
  for (const m of code.matchAll(/(?<![\w$.])D\.files\.([A-Za-z_$][\w$]*)/g)) if (m[1] !== 'Q' && m[1] !== 'srv') out.push(`views reaches D.files.${m[1]}: it reads only Q and srv`);
  const held = { S: String.raw`(?<![\w$.])(?:D\.model\.)?S`, 'D.files.Q': String.raw`(?<![\w$.])D\.files\.Q`, 'D.links.nav': String.raw`(?<![\w$.])D\.links\.nav`, 'D.model.forced': String.raw`(?<![\w$.])D\.model\.forced` };
  for (const [what, root] of Object.entries(held)) if (changesTo(code, root)) out.push(`views changes ${what}: it only reads app state`);
  for (const m of code.matchAll(/(?<![\w$.])D\.(?:model\.(?:lsSet|forceClear|setSettings)|links\.syncLink)\b/g)) out.push(`views calls ${m[0]}, which changes app state`);
  return out;
}

// The names a views file offers: those in its D.views = {...} or Object.assign(D.views, {...}).
function viewsOffers(src) {
  const m = /D\.views = \{([\s\S]*?)\};|Object\.assign\(D\.views, \{([\s\S]*?)\}\);/.exec(codeOf(src));
  return m ? [...(m[1] ?? m[2]).matchAll(/([A-Za-z_$][\w$]*)\s*:/g)].map(x => x[1]) : null;
}

// ---------------------------------------------------------------- render's rules

// What render may use from the browser, beyond itself, core and JavaScript's own built-ins. `get` is the word in its accessor.
const RENDER_BROWSER = new Set(['D', 'get', 'document', 'window', 'requestAnimationFrame', 'console']);

// What's wrong with render's source: anything from outside itself and core, or knowing what a View means.
function renderProblems(src, core = CORE) {
  const code = codeOf(src), out = [];
  const known = new Set([...namesDeclared(code), ...namesAtTopLevel(codeOf(core))]);
  for (const n of namesUsed(code)) if (!known.has(n) && !BUILT_INS.has(n) && !RENDER_BROWSER.has(n)) out.push(`render uses ${n}, from outside itself and core`);
  for (const [what, re] of [['S.view', /(?<![\w$.])S\.view\b/], ['item(', /(?<![\w$])item\s*\(/], ['inboxCount', /\binboxCount\b/]]) if (re.test(code)) out.push(`render mentions ${what}: it never knows what a View means`);
  if (codeOf(src, { keepStrings: true }).includes('data-row')) out.push('render mentions data-row: it never knows what a View means');
  return out;
}

// Only render puts markup on the page.
function innerHtmlProblems(where, src) {
  return /\.\s*(?:innerHTML|outerHTML)\s*=(?!=)|\.\s*insertAdjacentHTML\s*\(/.test(codeOf(src)) ? [`${where} writes markup to the page, which only render does`] : [];
}

// ---------------------------------------------------------------- input's rules

// What input may use from the browser, beyond itself, core and JavaScript's own built-ins: the page and the address, timers, the clipboard, and setThemeColor from the page's head.
const INPUT_BROWSER = new Set(['D', 'document', 'window', 'location', 'navigator', 'setTimeout', 'setInterval', 'requestAnimationFrame', 'console', 'setThemeColor']);

// What's wrong with input's source: anything from outside itself and core, which is how it would lean on start-up or reach the folder without files; or markup.
function inputProblems(src, core = CORE) {
  const code = codeOf(src), out = [];
  const known = new Set([...namesDeclared(code), ...namesAtTopLevel(codeOf(core))]);
  for (const n of namesUsed(code)) if (!known.has(n) && !BUILT_INS.has(n) && !INPUT_BROWSER.has(n)) out.push(`input uses ${n}, from outside itself and core`);
  return out.concat(markupProblems('input', src));
}

// ---------------------------------------------------------------- main's rules

// What main may use from the browser, beyond itself, core and JavaScript's own built-ins: the page and the address, for its listeners and the first gate.
const MAIN_BROWSER = new Set(['D', 'document', 'window', 'location']);
const MAIN_OWN = ['S', 'boot'];

// main's code inside its wrapper, or null if it isn't wrapped.
function mainInner(src) {
  return /^\s*\(function \(\) \{([\s\S]*)\}\)\(\);\s*$/.exec(codeOf(src))?.[1] ?? null;
}

// What's wrong with main's source: not wrapped, anything but start-up in it, offering anything, anything from outside itself and core, or markup.
function mainProblems(src, core = CORE) {
  const code = codeOf(src), inner = mainInner(src), out = [];
  if (inner === null) out.push('main should be wrapped, so that nothing of it reaches the global');
  else for (const n of namesAtTopLevel(inner)) if (!MAIN_OWN.includes(n)) out.push(`main holds only start-up, but declares ${n}`);
  if (/(?<![\w$.])D\.main\b/.test(code)) out.push('main offers nothing: no concern comes after it');
  const known = new Set([...namesDeclared(code), ...namesAtTopLevel(codeOf(core))]);
  for (const n of namesUsed(code)) if (!known.has(n) && !BUILT_INS.has(n) && !MAIN_BROWSER.has(n)) out.push(`main uses ${n}, from outside itself and core`);
  return out.concat(markupProblems('main', src));
}

// ---------------------------------------------------------------- the hooks

// The whole set. A new hook needs a row here and in files's registry; if the need can be met by moving code, move the code.
const HOOK_TABLE = {
  redraw: { firedBy: ['files', 'ops'], installedBy: 'render' },
  toast: { firedBy: ['files'], installedBy: 'ops' },
  runJob: { firedBy: ['files'], installedBy: 'ops' },
  afterJob: { firedBy: ['files'], installedBy: 'ops' },
  folderState: { firedBy: ['files'], installedBy: 'model' },
  afterDraw: { firedBy: ['render'], installedBy: 'input' },
};

// Each install(...) and fire(...) call in a source, with the hook's name; a name that isn't a plain string comes back as null.
function hookCalls(src) {
  const code = codeOf(src, { keepStrings: true });
  return [...code.matchAll(/(?<![\w$.])(?:(function)\s+)?(?:D\.files\.)?(install|fire)\s*\(\s*(?:'([^']*)'|"([^"]*)")?/g)]
    .filter(m => !m[1])
    .map(m => ({ call: m[2], name: m[3] ?? m[4] ?? null }));
}

// What's wrong with the hooks across every source, each { concern, src }. With `whole`, the sources are all of the UI, so every hook must have an installer.
function hookProblems(sources, { whole = false } = {}) {
  const out = [], installs = {};
  for (const { concern, src } of sources) {
    for (const { call, name } of hookCalls(src)) {
      const row = Object.hasOwn(HOOK_TABLE, name ?? '') ? HOOK_TABLE[name] : null;
      if (!row) { out.push(`${concern} calls ${call} with ${name === null ? 'a name that is not a plain string' : `${name}, which isn't in the table`}`); continue; }
      if (call === 'install') {
        (installs[name] ||= []).push(concern);
        if (row.installedBy !== concern) out.push(`${concern} installs ${name}, which is ${row.installedBy}'s to install`);
      } else if (!row.firedBy.includes(concern)) out.push(`${concern} fires ${name}, which only ${row.firedBy.join(' and ')} may fire`);
    }
  }
  for (const [name, who] of Object.entries(installs)) if (who.length > 1) out.push(`${name} is installed more than once: ${who.join(', ')}`);
  if (whole) for (const name of Object.keys(HOOK_TABLE)) if (!installs[name]) out.push(`${name} has no installer`);
  return out;
}

// ---------------------------------------------------------------- the rules hold

test('the page loads the concerns in order, and ui/ holds only what is listed', () => {
  assert.deepEqual(layoutProblems(PAGE, uiFiles()), []);
});

test('core uses nothing outside itself, and touches no state, DOM or disk', () => {
  assert.deepEqual(coreProblems(CORE), []);
});

test('core offers only what it has, and the page reaches it through D.core', () => {
  const D = new Function(`${CORE}\n;return D;`)();
  assert.deepEqual(Object.keys(D), ['core']);
  assert.deepEqual(Object.keys(D.core).filter(k => D.core[k] === undefined), []);
  assert.equal(D.core.VERSION, /var VERSION='([^']+)'/.exec(CORE)[1]);
});

test('main is read whole, or its rule on what it holds would miss what is in it', () => {
  const names = namesAtTopLevel(mainInner(readRepo('ui/main.js')));
  assert.deepEqual([...names].sort(), MAIN_OWN);
  assert.equal(names.has('ev'), false, 'a parameter inside the script is not at its top level');
  assert.equal(names.has('setThemeColor'), false);
});

test('every concern uses only those before it', () => {
  for (const f of SCRIPTS.filter(f => f !== 'ui/core.js')) assert.deepEqual(namespaceProblems(concernOf(f), readRepo(f)), [], f);
});

test('main is start-up only: wrapped, offering nothing, and using only what is before it', () => {
  assert.deepEqual(mainProblems(readRepo('ui/main.js')), []);
});

test('the page\'s head still defines setThemeColor, and only input calls it', () => {
  assert.match(codeOf(headSnippet(PAGE)), /\bfunction setThemeColor\(/);
  const callers = SCRIPTS.filter(f => /(?<![\w$.])setThemeColor\s*\(/.test(codeOf(readRepo(f))));
  assert.deepEqual(callers, ['ui/input.js']);
});

test('no name is offered by two concerns', () => {
  const { D } = loadInput(), offered = Object.keys(D).filter(c => c !== 'core').flatMap(c => Object.keys(D[c]));
  assert.ok(offered.length > 100);
  assert.deepEqual(offered.filter((n, i) => offered.indexOf(n) !== i), []);
});

test('files uses only core, and knows nothing of Items, state or the DOM', () => {
  assert.deepEqual(filesProblems(readRepo('ui/files.js')), []);
});

test('model uses only core and its hook, never changes files, never uses DOM APIs and never builds markup', () => {
  assert.deepEqual(modelProblems(readRepo('ui/model.js')), []);
});

test('ops uses only the concerns before it, never builds markup and never uses DOM APIs or location', () => {
  assert.deepEqual(opsProblems(readRepo('ui/ops.js')), []);
});

test('links uses only the concerns before it, never calls ops, never navigates and never builds markup', () => {
  assert.deepEqual(linksProblems(readRepo('ui/links.js')), []);
});

test('views reads model and links, and files only for Q and srv, and never assigns to app state or uses ops, DOM APIs or fetch', () => {
  assert.equal(VIEW_FILES.length, 4);
  for (const f of VIEW_FILES) assert.deepEqual(viewsProblems(readRepo(f)), [], f);
});

test('the first views file creates D.views, the others add to it, and no name is offered twice', () => {
  const offers = VIEW_FILES.map(f => viewsOffers(readRepo(f)));
  offers.forEach((o, i) => assert.ok(o && o.length, VIEW_FILES[i]));
  assert.match(codeOf(readRepo(VIEW_FILES[0])), /D\.views = \{/);
  for (const f of VIEW_FILES.slice(1)) assert.match(codeOf(readRepo(f)), /Object\.assign\(D\.views, \{/, f);
  const all = offers.flat();
  assert.deepEqual(all.filter((n, i) => all.indexOf(n) !== i), []);
});

test('render uses only the concerns before it, and never knows what a View means', () => {
  assert.deepEqual(renderProblems(readRepo('ui/render.js')), []);
});

test('no concern but render writes markup to the page', () => {
  const sources = SCRIPTS.filter(f => f !== 'ui/render.js').map(f => [f, readRepo(f)]).concat([['the page', headSnippet(PAGE)]]);
  for (const [where, src] of sources) assert.deepEqual(innerHtmlProblems(where, src), []);
  assert.match(codeOf(readRepo('ui/render.js')), /\.innerHTML\s*=/);
});

test('input uses only the concerns before it, and never builds markup', () => {
  assert.deepEqual(inputProblems(readRepo('ui/input.js')), []);
});

test('input has left start-up, whose listeners reach it through D.input', () => {
  const inline = mainInner(readRepo('ui/main.js')), names = namesAtTopLevel(inline);
  for (const n of ['ACT', 'CH', 'IN', 'SUB', 'KD', 'onKey', 'go', 'goAny', 'select', 'closePanel', 'rowIds', 'neighbour', 'moveCursor', 'targetId', 'toggleDone', 'accept', 'addQuick', 'addPrjFrom', 'addTagFrom', 'openPalette', 'closeDialog', 'poll', 'regainAccess', 'retrySave', 'openState', 'openLink', 'land', 'pickFolder', 'changeFolder', 'regrant', 'openFolder', 'startTimers', 'setWb', 'loadFolderSugs']) assert.equal(names.has(n), false, n);
  assert.deepEqual([...names].sort(), ['S', 'boot'], 'only start-up is left');
  for (const n of ['ACT', 'CH', 'IN', 'SUB', 'onKey', 'land', 'openFolder']) assert.match(inline, new RegExp(`D\\.input\\.${n}\\b`), n);
  assert.deepEqual(hookCalls(readRepo('ui/main.js')), [], 'start-up installs and fires no hook');
  assert.deepEqual(hookCalls(readRepo('ui/input.js')), [{ call: 'install', name: 'afterDraw' }]);
});

test('the views and render have left start-up, and their callers in input and start-up reach them through D.views and D.render', () => {
  const inline = mainInner(readRepo('ui/main.js')), names = namesAtTopLevel(inline);
  for (const n of ['prioMark', 'scoreCell', 'scoreFact', 'prioToggle', 'esc', 'bt', 'ic', 'vRow', 'vSec', 'viewToday', 'viewInbox', 'viewAll', 'viewDone', 'vChange', 'viewProject', 'viewPeople', 'viewReview', 'viewClaude', 'vPanel', 'panelTask', 'vSide', 'vMain', 'viewFor', 'vPalette', 'vGate', 'vApp', 'keyOf', 'morphNode', 'morphChildren', 'renderQ', 'measure', 'render', 'renderNow', 'afterRender', 'focusLater']) assert.equal(names.has(n), false, n);
  const input = codeOf(readRepo('ui/input.js'));
  assert.match(input, /D\.views\.viewFor\(/);
  assert.match(input, /D\.render\.render\(/);
  assert.match(input, /D\.render\.focusLater\(/);
  assert.match(inline, /D\.render\.measure\(/);
});

test('the Link code has left start-up, whose callers reach it through D.links', () => {
  const inline = mainInner(readRepo('ui/main.js')), names = namesAtTopLevel(inline);
  for (const n of ['LINK_VIEW', 'VIEW_LINK', 'RECORD_VIEW', 'stateKey', 'ENT_Q', 'LINK_STATE', 'TAB_LINK', 'linkValue', 'linkQuery', 'stateOfHash', 'linkItem', 'linkNow', 'linkOfHash', 'mergedInto', 'idShaped', 'linkText', 'missingId', 'linkResult', 'syncLink', 'search', 'linkPush', 'hashOwn', 'landing', 'autoOpen', 'offView']) assert.equal(names.has(n), false, n);
  assert.match(codeOf(readRepo('ui/views-shell.js')), /D\.links\.search\(/);
  assert.match(inline, /D\.links\.nav\.hashOwn/);
});

test('no local D hides the namespace, and S is the only alias, in any concern', () => {
  const sources = SCRIPTS.filter(f => f !== 'ui/core.js').map(f => [f, readRepo(f)]);
  for (const [where, src] of sources) {
    assert.deepEqual(shadowProblems(where, src), []);
    assert.deepEqual(aliasProblems(where, src), []);
  }
});

test('the hooks keep to the table: who fires each, who installs each, and one installer', () => {
  const sources = SCRIPTS.map(f => ({ concern: concernOf(f), src: readRepo(f) })).concat({ concern: 'the page', src: headSnippet(PAGE) });
  assert.deepEqual(hookProblems(sources, { whole: true }), []);
});

test('files\'s registry names exactly the hooks in the table', () => {
  const m = /var HOOKS = \{([^}]*)\}/.exec(codeOf(readRepo('ui/files.js')));
  assert.ok(m, 'files declares HOOKS');
  assert.deepEqual([...m[1].matchAll(/([A-Za-z]+)\s*:/g)].map(x => x[1]).sort(), Object.keys(HOOK_TABLE).sort());
});

// ---------------------------------------------------------------- files as it runs

const FORMAT_NOW = /var FORMAT='([^']+)'/.exec(CORE)[1];

// A fresh copy of files with its hooks recorded, over a fake folder. A hook's behaviour can be set in `does`.
function loadFiles({ fetch: fakeFetch, does = {}, folder = { 'DISCERNY.md': `<!-- format: ${FORMAT_NOW} -->\n` } } = {}) {
  const timers = [], events = [];
  const load = new Function('fetch', 'setTimeout', 'clearTimeout', 'console', `${CORE}\n${readRepo('ui/files.js')}\n;return D;`);
  const D = load(fakeFetch, (f, ms) => { timers.push({ f, ms }); return timers.length; }, () => {}, { error() {} });
  for (const name of ['redraw', 'toast', 'runJob', 'afterJob', 'folderState', 'afterDraw']) {
    D.files.install(name, (arg) => { events.push(arg === undefined ? name : [name, arg]); return does[name] && does[name](arg, D); });
  }
  const notThere = () => { const e = new Error('not there'); e.name = 'NotFoundError'; return e; };
  D.files.useFolder({
    name: 'folder',
    getFileHandle: async (n) => { if (!(n in folder)) throw notThere(); return { getFile: async () => ({ lastModified: 7, text: async () => folder[n] }) }; },
  });
  return { D, F: D.files, Q: D.files.Q, events, timers, folder };
}
const named = (name) => { const e = new Error(name + ' happened'); e.name = name; return e; };

test('files offers its interface on D.files, and nothing else reaches the global', () => {
  const { D, F } = loadFiles();
  assert.deepEqual(Object.keys(D), ['core', 'files']);
  for (const n of ['dir', 'useFolder', 'srv', 'serverInfo', 'serverMtimes', 'folderSuggestions', 'api', 'lastMod', 'readText', 'writeText', 'modOf', 'readDrafts', 'idbGet', 'idbSet', 'Q', 'requestSync', 'scheduleSync', 'kick', 'discardPending', 'isPermErr', 'isMoved', 'errText', 'formatGate', 'install', 'fire']) {
    assert.ok(n in F, n);
    assert.notEqual(F[n], undefined, n);
  }
  for (const n of ['HOOKS', 'on', 'idb', 'apiError', 'refuseFormat']) assert.equal(n in F, false, n);
});

test('srv and dir read live, and are set only through serverInfo and useFolder', async () => {
  const { F } = loadFiles({ fetch: async () => ({ ok: true, json: async () => ({ folder: 'x', session: 's' }) }) });
  assert.equal(F.srv, null);
  assert.equal(F.dir.name, 'folder');
  assert.equal(await F.serverInfo(), true);
  assert.equal(F.srv.folder, 'x');
  const other = { name: 'other' };
  F.useFolder(other);
  assert.equal(F.dir, other);
  assert.throws(() => { 'use strict'; F.srv = {}; }, TypeError);
  assert.throws(() => { 'use strict'; F.dir = {}; }, TypeError);
});

test('both ways of reaching a folder sit behind readText', async () => {
  const handle = loadFiles({ folder: { 'A.md': 'by handle' } });
  assert.equal(await handle.F.readText('A.md'), 'by handle');
  assert.equal(handle.F.lastMod['A.md'], 7);
  assert.equal(await handle.F.readText('MISSING.md'), '');
  assert.equal(handle.F.lastMod['MISSING.md'], 0);
  const asked = [];
  const served = loadFiles({ fetch: async (p, o) => { asked.push([p, o && o.headers && o.headers['X-Discerny-Session']]); return p === '/api/info' ? { ok: true, json: async () => ({ session: 's' }) } : { ok: true, status: 200, headers: { get: () => '9' }, text: async () => 'by server' }; } });
  await served.F.serverInfo();
  assert.equal(await served.F.readText('A.md'), 'by server');
  assert.equal(served.F.lastMod['A.md'], 9);
  assert.deepEqual(asked[1], ['/api/file/A.md', 's']);
});

test('folderSuggestions gives what the server suggests, or null when it has none to give', async () => {
  const asked = [];
  const yes = loadFiles({ fetch: async (p) => { asked.push(p); return { ok: true, json: async () => [{ name: 'a', folder: '/a' }] }; } });
  assert.deepEqual(await yes.F.folderSuggestions(), [{ name: 'a', folder: '/a' }]);
  assert.deepEqual(asked, ['/api/folders']);
  const no = loadFiles({ fetch: async () => ({ ok: false }) });
  assert.equal(await no.F.folderSuggestions(), null);
});

test('hooks: install refuses a name not in the set, and a second installer', () => {
  const load = () => new Function(`${CORE}\n${readRepo('ui/files.js')}\n;return D;`)().files;
  const F = load();
  assert.throws(() => F.install('nope', () => {}), /bad hook install: nope/);
  assert.throws(() => F.install('toString', () => {}), /bad hook install: toString/);
  F.install('toast', () => 'said');
  assert.throws(() => F.install('toast', () => {}), /bad hook install: toast/);
  assert.equal(F.fire('toast', 'x'), 'said');
  assert.throws(() => F.fire('redraw'), /no hook installed: redraw/);
});

test('kick hands each job to runJob and tells afterJob once it has left the queue', async () => {
  let left = null;
  const t = loadFiles({ does: { afterJob: (_, D) => { left = D.files.Q.jobs.length; } } });
  const job = { keys: [], label: 'a' };
  t.Q.jobs.push(job);
  await t.F.kick();
  assert.deepEqual(t.events, ['redraw', ['runJob', job], 'afterJob', 'redraw']);
  assert.equal(left, 0);
  assert.equal(t.Q.running, false);
  assert.ok(t.Q.lastSaved > 0);
  assert.equal(t.timers.at(-1).ms, 500, 'a save is followed by a read');
});

test('kick waits for runJob\'s promise before the next job', async () => {
  let finish, order = [];
  const t = loadFiles({ does: { runJob: (job) => { order.push(job.label); return job.label === 'a' ? new Promise(r => { finish = r; }) : null; } } });
  t.Q.jobs.push({ label: 'a' }, { label: 'b' });
  const done = t.F.kick();
  for (let i = 0; i < 20 && !finish; i++) await new Promise(r => setImmediate(r));
  assert.deepEqual(order, ['a']);
  assert.equal(t.Q.jobs.length, 2);
  finish();
  await done;
  assert.deepEqual(order, ['a', 'b']);
});

test('a sync job doesn\'t count as a save', async () => {
  const t = loadFiles();
  t.F.requestSync(false);
  await new Promise(r => setImmediate(r));
  for (let i = 0; i < 20 && t.Q.running; i++) await new Promise(r => setImmediate(r));
  assert.equal(t.Q.lastSaved, 0);
  assert.equal(t.timers.length, 0);
});

test('kick reports a lost folder, a moved server and a failed read through the hooks', async () => {
  const failing = async (err, job) => {
    const t = loadFiles({ does: { runJob: () => { throw err; } } });
    t.Q.jobs.push(job);
    await t.F.kick();
    return t;
  };
  const lost = await failing(named('NotAllowedError'), { label: 'a' });
  assert.ok(lost.events.some(e => e[0] === 'folderState' && e[1].lost === true));
  assert.match(lost.Q.blocked.msg, /no longer has permission/);
  const moved = await failing(named('FolderChanged'), { label: 'a' });
  assert.ok(moved.events.some(e => e[0] === 'folderState' && e[1].moved === true));
  assert.ok(moved.Q.blocked);
  const read = await failing(named('Weird'), { sync: true });
  assert.ok(read.events.some(e => e[0] === 'toast' && /read the folder: Weird happened/.test(e[1])));
  assert.equal(read.Q.jobs.length, 0);
  assert.equal(read.Q.blocked, null);
  const save = await failing(named('Weird'), { label: 'a' });
  assert.equal(save.Q.blocked.msg, 'Weird happened');
  assert.equal(save.events.filter(e => e[0] === 'toast').length, 0);
  assert.equal(save.events.at(-1), 'redraw');
});

const OLDEST_NOW = /var OLDEST_FORMAT='([^']+)'/.exec(CORE)[1];

test('a folder whose Format changed is refused through folderState, and pending jobs are dropped', async () => {
  assert.equal(OLDEST_NOW, '0.4.0.2');
  const t = loadFiles({ folder: { 'DISCERNY.md': '<!-- format: 0.4.0.3 -->\n' } });
  t.Q.jobs.push({ label: 'a' });
  await t.F.kick();
  const said = t.events.find(e => e[0] === 'folderState');
  assert.equal(said[1].ready, false);
  assert.equal(said[1].gate.mode, 'fmtold');
  assert.equal(said[1].gate.format, '0.4.0.3');
  assert.match(said[1].gate.msg, /not written/);
  assert.equal(t.Q.jobs.length, 0);
  assert.equal(t.events.filter(e => e[0] === 'runJob').length, 0);
});

test('a folder older than the oldest Format an Upgrade starts from, or with no Format recorded, gets its own gate and nothing is written', async () => {
  for (const [folder, format] of [[{ 'DISCERNY.md': '<!-- format: 0.3.0.8 -->\n' }, '0.3.0.8'], [{ 'DISCERNY.md': '# Discerny\n' }, ''], [{}, '']]) {
    const t = loadFiles({ folder });
    assert.deepEqual({ ...(await t.F.formatGate()) }, { mode: 'fmtunsupported', msg: '', format });
    t.Q.jobs.push({ label: 'a' });
    await t.F.kick();
    const said = t.events.find(e => e[0] === 'folderState');
    assert.equal(said[1].gate.mode, 'fmtunsupported', JSON.stringify(folder));
    assert.equal(t.Q.jobs.length, 0);
    assert.equal(t.events.filter(e => e[0] === 'runJob').length, 0);
  }
  const at = loadFiles({ folder: { 'DISCERNY.md': `<!-- format: ${OLDEST_NOW} -->\n` } });
  assert.equal((await at.F.formatGate()).mode, 'fmtold');
});

test('a DISCERNY.md whose format line can\'t be read gets its own gate, not the too-old one, and nothing is written', async () => {
  for (const text of ['<!-- format: 0.5.0.8\n\nThis folder holds Discerny data.\n', '<!-- format: -->\n', '<!-- format: banana -->\n', '<!-- format 0.5.0.8 -->\n']) {
    const t = loadFiles({ folder: { 'DISCERNY.md': text } });
    assert.deepEqual({ ...(await t.F.formatGate()) }, { mode: 'fmtunreadable', msg: '', format: '' }, text);
    t.Q.jobs.push({ label: 'a' });
    await t.F.kick();
    const said = t.events.find(e => e[0] === 'folderState');
    assert.equal(said[1].gate.mode, 'fmtunreadable', text);
    assert.equal(t.Q.jobs.length, 0);
    assert.equal(t.events.filter(e => e[0] === 'runJob').length, 0);
  }
});

// ---------------------------------------------------------------- model as it runs

// A fresh copy of model over core and files, in Node, where no window or document exists. store is its localStorage.
function loadModel(store = {}) {
  const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
  const load = new Function('localStorage', `${CORE}\n${readRepo('ui/files.js')}\n${readRepo('ui/model.js')}\n;return D;`);
  return load(localStorage);
}

// A small model: an open Task, a Proposal, a change Proposal, a Comment to acknowledge and two Records.
function withData(D) {
  const parse = new Function(`${CORE}\n;return { parse, pParse, eParse, rParse, aParse, evParse };`)();
  const inbox = parse.parse('# Inbox\n\n- [ ] T-0002 A proposal {received-datetime: 2026-01-01 09:00}\n\n## Changes\n- Add Ann Example (P-0001) to the people involved in T-0001 {feed: x; received-datetime: 2026-01-01 09:00}\n  - why: y\n');
  D.model.S.m = {
    tasks: parse.parse('# Tasks\n\n<!-- next-id: 3 -->\n- [ ] T-0001 Order the widgets {type: task}\n  - comment: {added-datetime: 2026-01-01 09:00; author: email; acknowledged: no}\n    News\n'),
    inbox, done: parse.parse('# Done\n'),
    people: parse.pParse('# People\n\n## Us\n- Ann Example {id: P-0001}\n'),
    projects: parse.eParse('# Projects\n\n- Widgets {id: PRJ-0001; type: project; status: active}\n'),
    systems: parse.eParse('# Systems\n'),
    calendar: parse.evParse('# Calendar\n\n- EV-0001 Supplier review {kind: meeting; start-datetime: 2026-03-02 10:00; status: scheduled}\n  - comment: {added-datetime: 2026-01-01 09:00; author: agent}\n    Was T-0013.\n'), calarchive: parse.evParse(''),
    rels: parse.rParse(''), asks: parse.aParse(''), log: [], feeds: [], drafts: [],
    settings: { text: '' }, interactions: { text: '' },
  };
  return D.model;
}

test('model offers its interface on D.model, and keeps the rest private', () => {
  const D = loadModel();
  assert.deepEqual(Object.keys(D), ['core', 'files', 'model']);
  for (const n of ['S', 'SET', 'setSettings', 'pauseDays', 'searchAll', 'flatResults', 'ix', 'item', 'allItems', 'entsOf', 'inboxList', 'nextList', 'prjItems', 'scored', 'todayStr', 'whereOf', 'homeView', 'recOf', 'inboxCount', 'inboxSections', 'changeByLine', 'relOf', 'undosOf', 'CHANGE_WORD', 'changeVal', 'canSnooze', 'prjName', 'commentAt', 'personOf', 'entSnapshot', 'cur', 'panelOpen', 'isRail', 'isDrawer', 'forced', 'forceClear', 'lsSet', 'idNum', 'changesOn', 'CAL', 'fEntry', 'event', 'allEvents', 'isArchived', 'EV_WORD', 'isMeeting', 'evBefore', 'newEvents', 'canDelete', 'prepQuestions', 'prepOf', 'prepHint', 'durWords', 'hoursSet']) {
    assert.ok(n in D.model, n);
    assert.notEqual(D.model[n], undefined, n);
  }
  for (const n of ['IX', 'fEvent', 'SCORED', 'STOP', 'search', 'prioMark', 'scoreFact', 'prioToggle', 'scoreCell']) assert.equal(n in D.model, false, n);
});

test('SET reads live, and only setSettings changes it', () => {
  const D = loadModel(), M = D.model;
  assert.equal(M.pauseDays(), 28);
  const now = D.core.readSettings('[priority]\npause-days = 7\n');
  M.setSettings(now);
  assert.equal(M.SET, now);
  assert.equal(M.pauseDays(), 7);
  assert.throws(() => { 'use strict'; M.SET = {}; }, TypeError);
});

test('a Record\'s types are the built-in ones, then the User\'s own from SETTINGS.toml', () => {
  const D = loadModel(), M = D.model;
  assert.deepEqual(M.typesOf('PRJ'), ['project', 'workstream', 'pod', 'deliverable']);
  assert.deepEqual(M.typesOf('SYS'), ['platform', 'pipeline', 'registry', 'application', 'instrument', 'other']);
  M.setSettings(D.core.readSettings('[lists]\nproject-types = "programme, Pod, case study"\nsystem-types = "database"\n'));
  assert.deepEqual(M.typesOf('PRJ'), ['project', 'workstream', 'pod', 'deliverable', 'programme', 'case study'], 'a built-in one isn\'t offered twice');
  assert.deepEqual(M.typesOf('SYS'), ['platform', 'pipeline', 'registry', 'application', 'instrument', 'other', 'database']);
});

test('layout is read from S.width, with no window to ask', () => {
  const { S, isRail, isDrawer, panelOpen } = loadModel().model;
  S.side = 'auto';
  S.width = 1439;
  assert.equal(isRail(), true);
  S.width = 1440;
  assert.equal(isRail(), false);
  S.side = 'rail';
  assert.equal(isRail(), true);
  S.side = 'full';
  S.width = 600;
  assert.equal(isRail(), false);
  S.side = 'auto';
  S.width = 700;
  assert.equal(isDrawer(), true);
  S.width = 2000;
  assert.equal(isDrawer(), false);
  assert.equal(panelOpen(), false);
});

test('model installs folderState, which patches S, and only once', () => {
  const D = loadModel();
  D.files.fire('folderState', { lost: true });
  assert.equal(D.model.S.lost, true);
  D.files.fire('folderState', { ready: false, gate: { mode: 'fmtold' } });
  assert.equal(D.model.S.gate.mode, 'fmtold');
  assert.throws(() => D.files.install('folderState', () => {}), /bad hook install: folderState/);
});

test('searchAll is search without the Link row', () => {
  const M = withData(loadModel());
  assert.deepEqual(M.searchAll('').map(g => g.title), ['Jump to']);
  assert.deepEqual(M.searchAll('widgets').map(g => g.title), ['Tasks', 'Projects and systems']);
  assert.deepEqual(M.searchAll('T-0001').map(g => g.title), ['Tasks']);
  assert.deepEqual(M.searchAll('today').map(g => g.title), ['Commands']);
  assert.equal(M.flatResults(M.searchAll('T-0001'))[0].id, 'T-0001');
});

test('the helpers stranded in later sections work from state alone', () => {
  const M = withData(loadModel());
  assert.equal(M.inboxCount(), 3, 'a Proposal, a change Proposal and a Comment to acknowledge');
  assert.equal(M.item('T-0001').title, 'Order the widgets');
  assert.equal(M.cur('T-0001'), M.item('T-0001'));
  assert.equal(M.recOf('PRJ-0001').name, 'Widgets');
  assert.equal(M.commentAt('T-0001', 0).v, 'News');
  assert.equal(M.personOf('P-0001').name, 'Ann Example');
  assert.equal(M.prjName('PRJ-0001'), 'Widgets');
  assert.equal(M.entSnapshot('PRJ-0001').id, 'PRJ-0001');
  M.forceClear('qa-in');
  assert.equal(M.forced.has('qa-in'), true);
});

test('the Inbox\'s sections come in the order the page shows them, and their lengths add up to the Inbox count', () => {
  const M = withData(loadModel());
  const secs = M.inboxSections();
  assert.deepEqual(secs.map(s => s.key), ['triage', 'calnew', 'prep', 'acks', 'changes']);
  assert.deepEqual(secs.map(s => s.list.length), [1, 0, 0, 1, 1]);
  assert.equal(secs[0].list[0].id, 'T-0002');
  assert.equal(M.inboxCount(), 3);
});

test('the Weekly review\'s first step counts everything waiting in the Inbox, as the sidebar does', () => {
  const D = loadModel(), M = withData(D), S = M.S;
  const step = () => M.reviewSteps().find(s => s.key === 'inbox');
  assert.equal(step().help, 'Clarify, acknowledge or answer everything waiting in the Inbox.');
  assert.equal(step().count, '3 waiting');
  assert.equal(step().attention, true);
  // no Proposals left, but one new comment still waits
  S.m = { ...S.m, inbox: D.core.parse('# Inbox\n') };
  assert.equal(M.inboxList().length, 0);
  assert.equal(M.inboxCount(), 1);
  assert.equal(step().count, '1 waiting');
  assert.equal(step().tone, 'warn');
  assert.equal(step().attention, true);
  // nothing waits at all
  S.m = { ...S.m, tasks: D.core.parse('# Tasks\n\n<!-- next-id: 3 -->\n- [ ] T-0001 Order the widgets {type: task}\n') };
  assert.equal(M.inboxCount(), 0);
  assert.equal(step().count, 'Clear');
  assert.equal(step().tone, 'ok');
});

// ---------------------------------------------------------------- ops as it runs

const STARTER = {
  'DISCERNY.md': `<!-- format: ${FORMAT_NOW} -->\n`,
  'TASKS.md': '# Tasks\n\n<!-- next-id: 5 -->\n- [ ] T-0001 Order the widgets {type: task; due-date: 2026-01-10}\n- [ ] T-0002 Read the memo {type: fyi}\n- [ ] T-0003 Wait for parts {type: task; waiting-on: Bo Example; status: waiting}\n- [ ] T-0004 Finish the report {type: task}\n  - comment: {added-datetime: 2026-01-01 09:00; author: email; acknowledged: no; suggests: done}\n    All done\n',
  'INBOX.md': '# Inbox\n\n## Changes\n- Relate T-0001 and T-0002 {kind: related; feed: x; received-datetime: 2026-01-01 09:00}\n  - why: y\n',
  'DONE.md': '# Done\n',
  'PEOPLE.md': '# People\n\n<!-- next-id: 3 -->\n## Us\n- Ann Example {id: P-0001}\n- Bo Example {id: P-0002}\n',
  'PROJECTS.md': '# Projects\n\n<!-- next-id: 2 -->\n- Widgets {id: PRJ-0001; type: project; status: active}\n',
  'SYSTEMS.md': '# Systems\n',
  'RELATIONSHIPS.md': '# Relationships\n',
  'ASK-AGENT.md': '# Ask\n',
  'ASK-AGENT-LOG.md': '# Log\n',
  'FEEDS.md': '# Feeds\n\n## defaults\n- timezone: Europe/London\n',
  'INTERACTIONS.md': '# Interactions\n',
  'IGNORED.md': '# Ignored\n',
  'DISMISSED.md': '# Dismissed\n',
};

// A fresh copy of ops over the concerns before it, in Node, on an in-memory folder, with nothing from the DOM. Each redraw and toast is recorded.
function loadOps({ folder = { ...STARTER } } = {}) {
  const events = [], timers = [], writes = [], refuse = new Set(); // refuse: the files that can't be written for now
  let mod = 1;
  const mods = {};
  const load = new Function('fetch', 'setTimeout', 'clearTimeout', 'console', 'localStorage',
    `${CORE}\n${readRepo('ui/files.js')}\n${readRepo('ui/model.js')}\n${readRepo('ui/ops.js')}\n;return D;`);
  const D = load(() => { throw new Error('no server here'); }, (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, () => {}, { error() {} }, { getItem: () => null, setItem() {} });
  const notThere = () => { const e = new Error('not there'); e.name = 'NotFoundError'; return e; };
  D.files.useFolder({
    name: 'folder',
    getFileHandle: async (n, o) => {
      if (!(n in folder) && !(o && o.create)) throw notThere();
      return {
        getFile: async () => ({ lastModified: mods[n] || 0, text: async () => folder[n] || '' }),
        createWritable: async () => ({ write: async (t) => { if (refuse.has(n)) throw new Error('in use'); folder[n] = t; mods[n] = ++mod; writes.push(n); events.push('wrote ' + n); }, close: async () => {}, abort: async () => {} }),
      };
    },
    getDirectoryHandle: async () => { throw notThere(); },
  });
  D.files.install('redraw', () => { events.push('redraw'); });
  return { D, O: D.ops, S: D.model.S, Q: D.files.Q, folder, events, timers, writes, refuse };
}
// Waits for the queue to finish. With naps, it also runs the short timers a job is asleep on while it rereads a file.
async function drained(t, { naps = false } = {}) {
  for (let i = 0; i < 400; i++) {
    await new Promise(r => setImmediate(r));
    if (naps) t.timers.splice(0).forEach(x => { if (x.ms < 2000) x.fn(); else t.timers.push(x); });
    if (!t.Q.running && (!t.Q.jobs.length || t.Q.blocked)) return;
  }
  assert.fail('the queue never finished');
}
async function opened(options) {
  const t = loadOps(options);
  t.O.applyLoaded(await t.O.loadAll());
  t.events.length = 0;
  return t;
}

test('ops offers its interface on D.ops, and keeps the rest private', () => {
  const { D, O } = loadOps();
  assert.deepEqual(Object.keys(D), ['core', 'files', 'model', 'ops']);
  for (const n of ['OPS', 'op', 'LOG_KEYS', 'commit', 'patch', 'loadAll', 'applyLoaded', 'ignorable', 'dismissLine', 'toastShow', 'toastDrop', 'toastUndo', 'toastJoin', 'undoLast', 'relYes', 'changeNo', 'emailYes', 'prioYes', 'promotePerson', 'demotePerson', 'undoChange', 'markDoneAck', 'personAdd', 'snoozeItem', 'chase', 'gotIt', 'acknowledge', 'makeTask', 'setItemDue', 'setItemDueTime', 'saveComment', 'ackMeetings', 'deleteEvent', 'prepRequired', 'prepNo', 'prepEstimate']) {
    assert.ok(n in O, n);
    assert.notEqual(O[n], undefined, n);
  }
  for (const n of ['persist', 'runJob', 'readStable', 'looksWrong', 'countOf', 'sleep', 'BASE', 'PARSE', 'serKey', 'sigs', 'parseFeeds', 'applyAliasNews', 'pairOf', 'putRel', 'unputRel', 'duePatch', 'noteAlias', 'undoFns', 'toggleDone', 'accept', 'dismiss', 'mergeItems', 'deleteTask', 'addQuick', 'addCommentFrom']) assert.equal(n in O, false, n);
  for (const n of ['entGroup', 'newPrjOnTask', 'restoreEnt', 'meta', 'unmeta', 'each', 'unpatchPerson', 'complete', 'ensureIds']) assert.equal(typeof O.OPS[n], 'function', n);
});

test('ops installs toast, runJob and afterJob, and only once', () => {
  const { D } = loadOps();
  for (const name of ['toast', 'runJob', 'afterJob']) assert.throws(() => D.files.install(name, () => {}), new RegExp(`bad hook install: ${name}`));
});

test('a sync job reads the folder into state', async () => {
  const t = loadOps();
  t.Q.jobs.push({ sync: true });
  await t.D.files.kick();
  assert.equal(t.S.m.tasks.items.length, 4);
  assert.equal(t.S.m.people.people[1].name, 'Bo Example');
  assert.ok(t.S.lastSync > 0, 'a sync job notes when it read');
});

test('commit applies to the screen, redraws, then saves, and its undo takes it back', async () => {
  const t = await opened();
  const before = t.S.ver;
  t.O.patch('T-0001', { urgency: 'soon' }, 'Changed.', t.O.OPS.meta('T-0001', { urgency: '' }), 'changed the urgency of T-0001');
  assert.equal(t.D.model.item('T-0001').meta.urgency, 'soon', 'on screen at once');
  assert.equal(t.S.ver, before + 1);
  assert.deepEqual(t.events.slice(0, 3), ['redraw', 'redraw', 'redraw'], 'its toast, the commit and the queue starting');
  assert.equal(t.writes.length, 0, 'not saved until the queue has run');
  await drained(t);
  assert.match(t.folder['TASKS.md'], /T-0001 [^\n]*urgency: soon/);
  assert.equal(t.O.undoLast(), true);
  await drained(t);
  assert.doesNotMatch(t.folder['TASKS.md'], /urgency: soon/);
  assert.equal(t.S.toasts.at(-1).text, 'Undone: changed the urgency of T-0001');
});

test('a save is applied to what the file holds now, so an edit from outside stays', async () => {
  const t = await opened();
  const was = t.folder['TASKS.md'];
  t.folder['TASKS.md'] = was + '- [ ] T-0009 Added by an agent {type: task}\n';
  t.O.commit(t.O.OPS.meta('T-0001', { urgency: 'later' }));
  await drained(t);
  assert.match(t.folder['TASKS.md'], /T-0009 Added by an agent/);
  assert.match(t.folder['TASKS.md'], /T-0001 [^\n]*urgency: later/);
});

test('a file suddenly empty refuses the save, and nothing is written over it', async () => {
  const t = await opened();
  t.folder['TASKS.md'] = '';
  t.O.commit(t.O.OPS.meta('T-0001', { urgency: 'later' }));
  await drained(t, { naps: true });
  assert.match(t.Q.blocked.msg, /TASKS\.md is empty or missing/);
  assert.equal(t.folder['TASKS.md'], '');
  assert.deepEqual(t.writes, []);
});

test('toasts: a new one redraws and goes on its timer, a dropped one redraws once', async () => {
  const t = await opened();
  const id = t.O.toastShow('Hello');
  assert.deepEqual(t.events, ['redraw']);
  assert.equal(t.timers.at(-1).ms, 5000);
  t.O.toastShow('With undo', t.O.op('x', [], () => {}));
  assert.equal(t.timers.at(-1).ms, 9000);
  t.events.length = 0;
  t.O.toastDrop(id);
  t.O.toastDrop(id);
  assert.deepEqual(t.events, ['redraw']);
  t.D.files.fire('toast', 'From files');
  assert.equal(t.S.toasts.at(-1).text, 'From files');
  assert.equal(t.S.toasts.at(-1).undo, false);
});

test('undoLast says when there is nothing to undo', async () => {
  const t = await opened();
  t.O.toastShow('No undo here');
  assert.equal(t.O.undoLast(), false);
  assert.equal(t.S.toasts.at(-1).text, 'Nothing to undo.', 'and tells the User so');
});

test('the toast after an Undo says what was undone, by the past-tense name its action gave it as it ran', async () => {
  const t = await opened(), undone = (toast, name) => { t.O.commit(t.O.OPS.meta('T-0001', { urgency: 'soon' }), { toast, undo: t.O.OPS.meta('T-0001', { urgency: '' }), undone: name }); t.O.undoLast(); return t.S.toasts.at(-1).text; };
  assert.equal(undone('Deleted the comment “Call J. Smith”.', 'deleted a comment on T-0001'), 'Undone: deleted a comment on T-0001', 'not cut from the User\'s text');
  assert.equal(undone('Anya Volkova is a Priority person now.', 'made Anya Volkova a Priority person'), 'Undone: made Anya Volkova a Priority person', 'what was done, not the state it left');
  assert.ok(undone('x', 'made ' + 'a very long name indeed '.repeat(8) + 'a Priority person').length <= 82, 'clipped to fit a narrow window');
  assert.equal(undone('Changed.'), 'Undone.', 'with no name, no guess from the toast');
  assert.equal(t.O.nameOf('T-0001'), 'T-0001 ' + t.D.model.clip(t.D.model.labelOf('T-0001'), 32), 'an Item is named by its ID and title');
});

test('every action that offers an Undo names itself for the toast after it', () => {
  for (const file of ['ui/ops.js', 'ui/input.js']) {
    const src = readRepo(file);
    for (const line of src.split(/\r?\n/).filter(l => /\{ toast: /.test(l) && /undo: /.test(l))) assert.match(line, /undone: /, file + ': ' + line.trim().slice(0, 120));
    for (const line of src.split(/\r?\n/).filter(l => /\btoastShow\(/.test(l) && !/function toastShow/.test(l) && /OPS\.|, undo\b/.test(l))) assert.match(line.replace(/'(?:[^'\\]|\\.)*'/g, "''"), /toastShow\([^;]*,[^;]*,[^;]*\)/, file + ': ' + line.trim().slice(0, 120));
  }
});

test('an Undo that brings nothing back says so, writes nothing, and keeps its place in no history', async () => {
  const t = await opened();
  t.O.commit(t.O.OPS.meta('T-0001', { urgency: 'soon' }), { toast: 'Changed.', undo: t.O.owns(t.O.OPS.meta('T-0001', { urgency: '' }), 'T-0001'), undone: 'changed the urgency of T-0001' });
  await drained(t);
  // the Item is taken out of the file meanwhile, by an agent or another window
  t.S.m.tasks.items = t.S.m.tasks.items.filter(i => i.id !== 'T-0001');
  const ver = t.S.ver, writes = t.writes.length;
  assert.equal(t.O.undoLast(), true, 'Ctrl Z is answered, by the toast');
  await drained(t);
  assert.equal(t.S.toasts.at(-1).text, 'Can’t undo: T-0001 is gone.');
  assert.deepEqual([t.S.ver, t.writes.length], [ver, writes], 'nothing written');
  t.O.commit(t.O.OPS.meta('T-0002', { urgency: 'soon' }), { toast: 'Changed.', undo: t.O.OPS.meta('T-0002', { urgency: 'soon' }), undone: 'changed the urgency of T-0002' });
  await drained(t);
  assert.equal(t.O.undoLast(), true, 'an Undo that changes nothing is answered too');
  assert.equal(t.S.toasts.at(-1).text, 'Nothing to undo: your files already hold what was there before.');
});

test('each action in the Undo history keeps its toast\'s text and the place its Undo goes back to, which the page gives it', async () => {
  const t = await opened();
  t.O.patch('T-0001', { urgency: 'soon' }, 'Changed the urgency of T-0001.', t.O.OPS.meta('T-0001', { urgency: '' }));
  const id = t.O.lastToastId(), at = { view: 'today', cur: 'r-T-0001', focus: ['#f-urg'] };
  assert.deepEqual(t.O.undoable(), [{ id, of: 'T-0001', text: 'Changed the urgency of T-0001.', at: null }]);
  t.O.undoPlace(id, at);
  assert.deepEqual(t.O.undoable()[0].at, at);
  t.O.patch('T-0001', { urgency: 'later' }, 'Changed the urgency of T-0001 again.', t.O.OPS.meta('T-0001', { urgency: 'soon' }));
  const next = t.O.lastToastId();
  t.O.undoPlace(next, { view: 'next' });
  t.O.toastJoin(id, next);
  assert.deepEqual(t.O.undoable().map(u => [u.id, u.at]), [[next, at]], 'two edits joined go back to where the first was made');
});

// Edits to T-0001's urgency, one after the other, each with its toast and Undo
const URGENCIES = ['today', 'this week', 'soon', 'later', 'fyi'];
function urgencyEdits(t, n) {
  for (let k = 0; k < n; k++) {
    const was = t.D.model.item('T-0001').meta.urgency || '';
    t.O.patch('T-0001', { urgency: URGENCIES[k % 5] }, 'Changed ' + k + '.', t.O.OPS.meta('T-0001', { urgency: was }));
  }
}
const toastsGone = (t) => t.timers.splice(0).forEach(x => x.fn());

test('Undo keeps its own history: every action comes back after its toast has gone or been pushed out', async () => {
  const t = await opened(), before = t.folder['TASKS.md'];
  urgencyEdits(t, 5);
  assert.equal(t.S.toasts.length, 3, 'only the newest toasts show');
  await drained(t);
  toastsGone(t);
  assert.equal(t.S.toasts.length, 0);
  for (let k = 0; k < 5; k++) { assert.equal(t.O.undoLast(), true, 'Undo ' + (k + 1)); await drained(t); }
  assert.equal(t.folder['TASKS.md'], before);
  assert.equal(t.O.undoLast(), false);
});

test('the Undo history holds the newest 20 actions', async () => {
  const t = await opened();
  urgencyEdits(t, 21);
  await drained(t);
  const afterFirst = t.folder['TASKS.md'].replace(/urgency: [^;}]+/, 'urgency: today');
  for (let k = 0; k < 20; k++) { assert.equal(t.O.undoLast(), true); await drained(t); }
  assert.equal(t.O.undoLast(), false, 'the oldest has gone');
  assert.equal(t.folder['TASKS.md'], afterFirst);
});

test('a toast\'s Undo takes its action out of the history, so Ctrl Z goes on to the one before', async () => {
  const t = await opened();
  t.O.patch('T-0001', { urgency: 'soon' }, 'First.', t.O.OPS.meta('T-0001', { urgency: '' }));
  const first = t.S.toasts.at(-1).id;
  t.O.patch('T-0002', { urgency: 'later' }, 'Second.', t.O.OPS.meta('T-0002', { urgency: '' }));
  t.O.toastUndo(first);
  await drained(t);
  assert.doesNotMatch(t.folder['TASKS.md'], /T-0001 [^\n]*urgency/);
  assert.match(t.folder['TASKS.md'], /T-0002 [^\n]*urgency: later/);
  assert.equal(t.O.undoLast(), true);
  await drained(t);
  assert.doesNotMatch(t.folder['TASKS.md'], /T-0002 [^\n]*urgency/);
  assert.equal(t.O.undoLast(), false, 'neither is undone twice');
});

test('an older action\'s Undo puts back only what it changed, and keeps what the files changed since', async () => {
  const t = await opened();
  t.O.patch('T-0001', { urgency: 'soon' }, 'Changed.', t.O.OPS.meta('T-0001', { urgency: '' }));
  await drained(t);
  toastsGone(t);
  t.folder['TASKS.md'] = t.folder['TASKS.md'].replace('Order the widgets', 'Order the new widgets');
  t.O.applyLoaded(await t.O.loadAll());
  assert.equal(t.O.undoLast(), true);
  await drained(t);
  assert.match(t.folder['TASKS.md'], /T-0001 Order the new widgets \{type: task; due-date: 2026-01-10\}/);
});

test('a change from outside is marked and told', async () => {
  const t = await opened();
  t.folder['TASKS.md'] = t.folder['TASKS.md'].replace('Read the memo', 'Read the new memo');
  t.O.applyLoaded(await t.O.loadAll());
  assert.equal(t.S.fresh.has('T-0002'), true);
  assert.match(t.S.toasts.at(-1).text, /Updated from your files: 1 item changed/);
});

test('a Record saved under another number is renamed on screen and followed', async () => {
  const t = await opened();
  t.S.sel = 'T-0005'; t.S.cur = 'ack-T-0005';
  t.S.composer['T-0005'] = 'draft';
  t.D.model.S.m.tasks.items.push({ id: 'T-0005', title: 'Mine', meta: {}, subs: [] });
  t.D.model.aliasNews.push(['T-0005', 'T-0006']);
  t.D.files.fire('afterJob');
  assert.equal(t.S.sel, 'T-0006');
  assert.equal(t.S.cur, 'ack-T-0006', 'the cursor stays on its row');
  assert.equal(t.S.composer['T-0006'], 'draft');
  assert.ok(t.S.m.tasks.items.some(i => i.id === 'T-0006'));
  assert.match(t.S.toasts.at(-1).text, /Saved as T-0006: T-0005/);
  t.S.cur = 'c-rel|T-0006|P-0001';
  t.D.model.aliasNews.push(['T-0006', 'T-0007']);
  t.D.files.fire('afterJob');
  assert.equal(t.S.cur, 'c-rel|T-0007|P-0001', 'and on a change card about it');
});

test('an answer to a change Proposal writes the line, says so, and undoes', async () => {
  const t = await opened();
  const line = t.D.model.inboxCount() && t.S.m.inbox.post.find(l => /^- Relate/.test(l));
  t.O.relYes(line);
  await drained(t);
  assert.match(t.folder['RELATIONSHIPS.md'], /T-0001 ~ T-0002 \{kind: related\}/);
  assert.doesNotMatch(t.folder['INBOX.md'], /Relate T-0001/);
  assert.equal(t.S.toasts.at(-1).text, 'Related T-0001 and T-0002.');
  t.O.undoLast();
  await drained(t);
  assert.doesNotMatch(t.folder['RELATIONSHIPS.md'], /T-0001 ~ T-0002/);
  assert.match(t.folder['INBOX.md'], /Relate T-0001 and T-0002/);
});

test('a No to a change Proposal is remembered for good', async () => {
  const t = await opened();
  t.O.changeNo(t.S.m.inbox.post.find(l => /^- Relate/.test(l)));
  await drained(t);
  assert.match(t.folder['IGNORED.md'], /rel\|T-0001\|T-0002/);
  assert.doesNotMatch(t.folder['INBOX.md'], /Relate T-0001/);
});

test('the actions that only commit do what they say', async () => {
  const t = await opened();
  t.O.acknowledge('T-0002');
  await drained(t);
  assert.match(t.folder['DONE.md'], /\[x\] T-0002/);
  assert.equal(t.S.toasts.at(-1).text, 'Filed T-0002 as read.');
  t.O.gotIt('T-0003');
  await drained(t);
  assert.doesNotMatch(t.folder['TASKS.md'], /T-0003 [^\n]*status: waiting/);
  t.O.chase('T-0001');
  await drained(t);
  assert.match(t.folder['ASK-AGENT.md'], /- T-0001 \{/);
  t.O.chase('T-0001');
  assert.match(t.S.toasts.at(-1).text, /already queued/);
  t.O.setItemDue('T-0001', '2026-03-04', '10:30');
  await drained(t);
  assert.match(t.folder['TASKS.md'], /T-0001 [^\n]*due-date: 2026-03-04; [^\n]*due-time: 10:30/);
  t.O.setItemDue('T-0001', 'not a date');
  t.O.promotePerson('P-0002');
  await drained(t);
  assert.match(t.folder['INTERACTIONS.md'], /P-0002 decision promote/);
  t.O.demotePerson('P-0002');
  await drained(t);
  assert.match(t.folder['INTERACTIONS.md'], /P-0002 decision demote/);
  t.O.markDoneAck('T-0004');
  await drained(t);
  assert.match(t.folder['DONE.md'], /\[x\] T-0004/);
  assert.equal(t.O.undoLast(), true);
  await drained(t);
  assert.match(t.folder['TASKS.md'], /T-0004 Finish the report/);
  assert.match(t.folder['TASKS.md'], /acknowledged: no/);
});

test('a Dismissed line carries over when the message came in only when that is a real date and time', async () => {
  const t = await opened();
  const line = (got) => t.O.dismissLine({ meta: { feed: 'outlook-mail', 'received-datetime': got } }, 'mail|Plan', 'not actionable');
  for (const got of ['2027-02-31 09:00', '2026-13-01 09:00', '2027-02-29 09:00']) assert.match(line(got), /^- mail\|Plan \{feed: outlook-mail; dismissed-date: \d{4}-\d{2}-\d{2}; reason: not actionable\}$/, got);
  assert.match(line('2028-02-29 09:00'), /^- mail\|Plan \{feed: outlook-mail; received-datetime: 2028-02-29 09:00; dismissed-date: /);
});

test('the page never writes a date field with no value, nor a due date that isn\'t in the calendar', async () => {
  const t = await opened({ folder: { ...STARTER, 'TASKS.md': STARTER['TASKS.md'].replace('{type: task; waiting-on', '{type: task; due-date: ; received-date: ; waiting-on') } });
  const line = (id) => t.folder['TASKS.md'].split('\n').find(l => l.includes(id + ' '));
  t.O.setItemDue('T-0001', '2027-02-31');
  t.O.setItemDue('T-0001', '2026-13-01', '10:00');
  await drained(t);
  assert.deepEqual(t.writes, [], 'a day that isn\'t real is refused');
  t.O.setItemDue('T-0001', '');
  await drained(t);
  assert.match(line('T-0001'), /^- \[ \] T-0001 Order the widgets \{type: task\}$/, 'clearing the due date drops the field');
  t.O.patch('T-0003', { urgency: 'soon' });
  await drained(t);
  assert.doesNotMatch(line('T-0003'), /due-date|received-date/, 'a field read with no value is dropped when the Item is written');
  t.O.gotIt('T-0003');
  t.O.acknowledge('T-0002');
  await drained(t);
  assert.doesNotMatch(t.folder['DONE.md'] + t.folder['TASKS.md'], /[{;] ?[a-z-]+: *[;}]/, 'no field anywhere has an empty value');
});

test('saving a Comment with no change only redraws', async () => {
  const t = await opened();
  t.O.commit(t.O.OPS.comment('T-0001', { at: '2026-01-02 09:00', author: 'user', text: 'First' }));
  await drained(t);
  t.events.length = 0;
  t.S.cmtEdit = 'x';
  t.S.cmtEditText = 'First';
  t.O.saveComment('T-0001', 0);
  assert.equal(t.S.cmtEdit, null);
  assert.deepEqual(t.events, ['redraw']);
  assert.equal(t.Q.jobs.length, 0);
  t.S.cmtEditText = 'Second';
  t.O.saveComment('T-0001', 0);
  await drained(t);
  assert.match(t.folder['TASKS.md'], /Second/);
  assert.doesNotMatch(t.folder['TASKS.md'], /First/);
});

test('the Side panel\'s extra operations change the Record and restore it', async () => {
  const t = await opened();
  t.O.commit(t.O.OPS.entGroup('PRJ', 'PRJ-0001', 'Later'));
  await drained(t);
  assert.match(t.folder['PROJECTS.md'], /## Later\n- Widgets/);
  const out = {};
  t.O.commit(t.O.OPS.newPrjOnTask('T-0001', 'Gadgets', out));
  await drained(t);
  assert.equal(out.id, 'PRJ-0002');
  assert.match(t.folder['PROJECTS.md'], /- Gadgets \{id: PRJ-0002/);
  assert.match(t.folder['TASKS.md'], /T-0001 [^\n]*projects: PRJ-0002/);
  const snap = t.D.model.entSnapshot('PRJ-0002');
  t.O.commit(t.O.OPS.deleteEnt('PRJ', 'PRJ-0002'));
  await drained(t);
  assert.doesNotMatch(t.folder['PROJECTS.md'], /Gadgets/);
  t.O.commit(t.O.OPS.restoreEnt('PRJ', snap));
  await drained(t);
  assert.match(t.folder['PROJECTS.md'], /- Gadgets \{id: PRJ-0002/);
});

// A folder with an Item to convert: T-0042 in TASKS.md, or in INBOX.md as a Proposal
const AUDIT = '- [ ] T-0042 Supplier audit pack {type: task; raised-by: Bo Example; people-involved: Cy Example; tags: audit; due-date: 2026-01-10; dependencies: T-0001; interaction: message}\n  - origin: an email\n  - description: What the auditors asked for\n    and when\n  - link: [Brief](https://example.com/brief)\n  - link: https://example.com/list\n  - feed-key: outlook|abc\n  - comment: {added-datetime: 2026-01-01 09:00; author: email}\n    They called again\n  - [ ] Find last year\'s\n';
const toConvert = (inbox) => ({
  ...STARTER,
  'TASKS.md': STARTER['TASKS.md'].replace('next-id: 5', 'next-id: 43') + (inbox ? '' : AUDIT),
  'INBOX.md': inbox ? '# Inbox\n\n' + AUDIT + '\n## Changes\n' : STARTER['INBOX.md'],
  'PROJECTS.md': '# Projects\n\n<!-- next-id: 9 -->\n\n- Widgets {id: PRJ-0001; type: project; status: active}\n',
  'PEOPLE.md': '# People\n\n<!-- next-id: 4 -->\n## Us\n- Ann Example {id: P-0001}\n- Bo Example {id: P-0002}\n- Cy Example {id: P-0003}\n',
  'SYSTEMS.md': '# Systems\n\n<!-- next-id: 3 -->\n- Press {id: SYS-0001; type: platform; status: live}\n- Store {id: SYS-0002; type: other; status: live}\n',
  'RELATIONSHIPS.md': '# Relationships\n\n- T-0042 -> SYS-0002 {kind: concerns}\n- T-0001 ~ T-0042 {kind: related}\n- T-0001 -> SYS-0001 {kind: concerns}\n',
});
const convert = (t, id, relLines) => { const st = {}; t.O.commit(t.O.OPS.convert(id, relLines || [], '2026-01-05 10:00', st), { toast: 'Converted', undo: t.O.OPS.unconvert(id, relLines || [], st) }); return st; };
const CONVERTED = '- [ ] T-0042 Define the scope of PRJ-0009 Supplier audit pack {type: task; raised-by: Bo Example; people-involved: Cy Example; projects: PRJ-0009; tags: audit; due-date: 2026-01-10; dependencies: T-0001; interaction: message}\n  - origin: an email\n  - feed-key: outlook|abc\n  - comment: {added-datetime: 2026-01-01 09:00; author: email}\n    They called again\n  - comment: {added-datetime: 2026-01-05 10:00; author: user}\n    Converted into PRJ-0009.\n  - [ ] Find last year\'s';
const DELIVERABLE = '- Supplier audit pack {id: PRJ-0009; type: deliverable; status: active}\n  - description: What the auditors asked for\n    and when\n    \n    People: Bo Example, Cy Example\n  - link: [Brief](https://example.com/brief)\n  - link: https://example.com/list';
const CONVERTED_RELS = '- PRJ-0009 -> SYS-0002 {kind: uses}\n- T-0001 ~ T-0042 {kind: related}\n- T-0001 -> SYS-0001 {kind: concerns}\n';
const lf = (s) => s.replace(/\r\n/g, '\n');
const noBlanks = (s) => lf(s).replace(/\n{2,}/g, '\n').trim(); // saving an Item drops the blank line above it
// What Undo leaves: every file as it was, but for the number the Deliverable used up
const sameAsBefore = (t, before) => {
  for (const f of Object.keys(before)) assert.equal(noBlanks(t.folder[f]), noBlanks(f === 'PROJECTS.md' ? before[f].replace('next-id: 9', 'next-id: 10') : before[f]), f);
};

test('converting an open Task makes the Deliverable, and leaves the Task to define its scope', async () => {
  const t = await opened({ folder: toConvert(false) });
  convert(t, 'T-0042');
  await drained(t);
  assert.ok(lf(t.folder['TASKS.md']).includes(CONVERTED), t.folder['TASKS.md']);
  assert.ok(lf(t.folder['PROJECTS.md']).includes(DELIVERABLE), t.folder['PROJECTS.md']);
  assert.match(t.folder['PROJECTS.md'], /next-id: 10 /);
  assert.ok(lf(t.folder['RELATIONSHIPS.md']).includes(CONVERTED_RELS), t.folder['RELATIONSHIPS.md']);
  assert.equal(t.folder['INTERACTIONS.md'], STARTER['INTERACTIONS.md'], 'nothing new happened with anyone');
});

test('undoing a conversion puts the Task, the Record and the Relationships back', async () => {
  const before = toConvert(false), t = await opened({ folder: { ...before } });
  convert(t, 'T-0042');
  await drained(t);
  t.O.undoLast();
  await drained(t);
  sameAsBefore(t, before);
});

test('converting a Proposal accepts it too, and Undo puts it back in the Inbox', async () => {
  const before = toConvert(true), t = await opened({ folder: { ...before } });
  convert(t, 'T-0042', ['- T-0003 ~ T-0042 {kind: related}']);
  await drained(t);
  assert.ok(lf(t.folder['TASKS.md']).includes(CONVERTED), t.folder['TASKS.md']);
  assert.doesNotMatch(t.folder['INBOX.md'], /T-0042/);
  assert.ok(lf(t.folder['PROJECTS.md']).includes(DELIVERABLE));
  assert.ok(lf(t.folder['RELATIONSHIPS.md']).includes(CONVERTED_RELS + '- T-0003 ~ T-0042 {kind: related}'), t.folder['RELATIONSHIPS.md']);
  assert.match(t.folder['INTERACTIONS.md'], /P-0002 message[^\n]*T-0042/);
  assert.match(t.folder['INTERACTIONS.md'], /P-0003 linked[^\n]*T-0042/);
  t.O.undoLast();
  await drained(t);
  const log = t.folder['INTERACTIONS.md'];
  assert.doesNotMatch(log, /T-0042/);
  sameAsBefore(t, { ...before, 'INTERACTIONS.md': log });
});

test('a conversion keeps the Projects an Item has, makes it a Task, and never reuses a Record of the same name', async () => {
  const folder = { ...STARTER, 'TASKS.md': '# Tasks\n\n<!-- next-id: 3 -->\n- [ ] T-0001 Widgets {type: fyi; urgency: fyi; projects: PRJ-0001}\n' };
  const t = await opened({ folder });
  convert(t, 'T-0001');
  await drained(t);
  assert.match(t.folder['TASKS.md'], /T-0001 Define the scope of PRJ-0002 Widgets \{type: task; projects: PRJ-0001, PRJ-0002; urgency: this week\}/);
  assert.match(t.folder['PROJECTS.md'], /- Widgets \{id: PRJ-0001; type: project; status: active\}\r?\n- Widgets \{id: PRJ-0002; type: deliverable; status: active\}/);
  assert.doesNotMatch(t.folder['PROJECTS.md'], /description/);
});

test('a conversion takes the next free number in the files when the one on screen has just been used', async () => {
  const t = await opened({ folder: toConvert(false) });
  t.folder['PROJECTS.md'] = t.folder['PROJECTS.md'].replace('next-id: 9', 'next-id: 10') + '- Other {id: PRJ-0009; type: project; status: active}\n';
  convert(t, 'T-0042');
  await drained(t);
  assert.match(t.folder['PROJECTS.md'], /- Other \{id: PRJ-0009[^\n]*\n- Supplier audit pack \{id: PRJ-0010;/);
  assert.match(t.folder['TASKS.md'], /T-0042 Define the scope of PRJ-0010 Supplier audit pack \{[^\n]*projects: PRJ-0010;/);
  assert.match(t.folder['TASKS.md'], /Converted into PRJ-0010\./);
  assert.match(t.folder['RELATIONSHIPS.md'], /- PRJ-0010 -> SYS-0002 \{kind: uses\}/);
  t.O.undoLast();
  await drained(t);
  assert.match(t.folder['PROJECTS.md'], /- Other \{id: PRJ-0009/);
  assert.doesNotMatch(t.folder['PROJECTS.md'], /Supplier audit pack/);
  assert.match(t.folder['TASKS.md'], /T-0042 Supplier audit pack/);
});

for (const inbox of [false, true]) for (const fails of ['TASKS.md', 'RELATIONSHIPS.md'].concat(inbox ? ['INBOX.md', 'INTERACTIONS.md'] : [])) {
  test('a conversion of ' + (inbox ? 'a Proposal' : 'an open Task') + ' that stops at ' + fails + ' is finished by Retry, and still undoes', async () => {
    const before = toConvert(inbox), whole = await opened({ folder: { ...before } }), t = await opened({ folder: { ...before } });
    convert(whole, 'T-0042');
    await drained(whole);
    t.refuse.add(fails);
    convert(t, 'T-0042');
    await drained(t);
    assert.ok(t.Q.blocked);
    assert.match(t.folder['PROJECTS.md'], /PRJ-0009/, 'some of it was saved');
    t.refuse.clear();
    t.Q.blocked = null;
    t.D.files.kick();
    await drained(t);
    assert.deepEqual(t.folder, whole.folder);
    t.O.undoLast();
    await drained(t);
    sameAsBefore(t, { ...before, 'INTERACTIONS.md': t.folder['INTERACTIONS.md'] });
    assert.doesNotMatch(t.folder['INTERACTIONS.md'], /T-0042/);
  });
}

// ---------------------------------------------------------------- the People on an Item

// An open Item and a none Proposal, with People to name on them
const ADD_CY = '- Add Cy Example (P-0003) to the people involved in T-0002 {feed: x; received-datetime: 2026-01-01 09:00}\n  - why: Cy joined the thread\n';
const peopleFolder = (more = {}) => ({
  ...STARTER,
  'TASKS.md': '# Tasks\n\n<!-- next-id: 7 -->\n- [ ] T-0001 Order the widgets {type: task}\n- [ ] T-0002 Book the hall {type: task; people-involved: Bo Example}\n',
  'INBOX.md': '# Inbox\n\n- [ ] T-0005 Prepare for the review {type: task; raised-by: Bo Example; received-datetime: 2026-01-01 09:00; interaction: none}\n\n## Changes\n' + ADD_CY,
  'PEOPLE.md': '# People\n\n<!-- next-id: 5 -->\n## Us\n- Ann Example {id: P-0001}\n- Bo Example {id: P-0002}\n- Cy Example {id: P-0003}\n- Dee Example {id: P-0004}\n',
  ...more,
});
const credits = (t) => lf(t.folder['INTERACTIONS.md']).split('\n').filter(l => /^- \d/.test(l)).map(l => l.replace(/^- \S+ (\S+) (\S+).*?((?:T|EV)-\d+).*$/, '$1 $2 $3')).sort();
const metaOf = (t, f, id) => (t.folder[f].match(new RegExp(`${id} [^{\\n]*\\{([^}]*)\\}`)) || [])[1];

test('each field takes the People the User names, and each one added counts once', async () => {
  const t = await opened({ folder: peopleFolder() });
  t.O.commit(t.O.OPS.addName('T-0002', 'raised-by', 'Dee Example', {}));
  t.O.commit(t.O.OPS.addName('T-0002', 'people-involved', 'Cy Example', {}));
  t.O.commit(t.O.OPS.meta('T-0002', { status: 'waiting', 'waiting-on': 'Bo Example' }));
  await drained(t);
  assert.equal(metaOf(t, 'TASKS.md', 'T-0002'), 'type: task; raised-by: Dee Example; people-involved: Bo Example, Cy Example; waiting-on: Bo Example; status: waiting');
  assert.deepEqual(credits(t), ['P-0002 linked T-0002', 'P-0003 linked T-0002', 'P-0004 linked T-0002']);
});

test('taking someone off keeps what they earned, and its undo adds nothing', async () => {
  const t = await opened({ folder: peopleFolder() }), st = {};
  t.O.commit(t.O.OPS.addName('T-0001', 'raised-by', 'Dee Example', st));
  t.O.commit(t.O.OPS.removeName('T-0001', 'raised-by', 'Dee Example'), { toast: 'Removed', undo: t.O.OPS.addName('T-0001', 'raised-by', 'Dee Example') });
  await drained(t);
  assert.doesNotMatch(t.folder['TASKS.md'], /raised-by/);
  assert.deepEqual(credits(t), ['P-0004 linked T-0001']);
  t.O.undoLast();
  await drained(t);
  assert.equal(metaOf(t, 'TASKS.md', 'T-0001'), 'type: task; raised-by: Dee Example');
  assert.deepEqual(credits(t), ['P-0004 linked T-0001']);
});

test('who the Skill named is kept on a none Proposal only while the User has it changed', async () => {
  const t = await opened({ folder: peopleFolder() });
  t.O.commit(t.O.OPS.addName('T-0005', 'raised-by', 'Dee Example', {}));
  await drained(t);
  assert.match(metaOf(t, 'INBOX.md', 'T-0005'), /raised-by: Bo Example, Dee Example;.*raised-by-proposed: Bo Example/);
  assert.deepEqual(credits(t), [], 'nothing counts before it is accepted');
  const st = {};
  t.O.commit(t.O.OPS.accept('T-0005', [], st), { toast: 'Accepted', undo: t.O.OPS.unaccept('T-0005', [], st) });
  await drained(t);
  assert.deepEqual(credits(t), ['P-0004 linked T-0005'], 'only who the User added');
  assert.match(t.folder['TASKS.md'], /raised-by-proposed: Bo Example/, 'it stays on the Item');
  t.O.undoLast();
  t.O.commit(t.O.OPS.removeName('T-0005', 'raised-by', 'Dee Example'));
  await drained(t);
  assert.doesNotMatch(t.folder['INBOX.md'], /raised-by-proposed/);
});

test('Yes to someone involved adds them to the Item and counts; Undo takes both back and asks again', async () => {
  const t = await opened({ folder: peopleFolder() }), line = t.D.model.changeCards()[0].line;
  t.O.involvedYes(line);
  await drained(t);
  assert.equal(metaOf(t, 'TASKS.md', 'T-0002'), 'type: task; people-involved: Bo Example, Cy Example');
  assert.doesNotMatch(t.folder['INBOX.md'], /Add Cy/);
  assert.deepEqual(credits(t), ['P-0003 linked T-0002']);
  t.O.undoLast();
  await drained(t);
  assert.equal(metaOf(t, 'TASKS.md', 'T-0002'), 'type: task; people-involved: Bo Example');
  assert.ok(lf(t.folder['INBOX.md']).includes(ADD_CY), t.folder['INBOX.md']);
  assert.deepEqual(credits(t), []);
});

test('No to someone involved is remembered for that Person and Item', async () => {
  const t = await opened({ folder: peopleFolder() });
  t.O.changeNo(t.D.model.changeCards()[0].line);
  await drained(t);
  assert.doesNotMatch(t.folder['INBOX.md'], /Add Cy/);
  assert.match(t.folder['IGNORED.md'], /T-0002\|P-0003/);
  assert.equal(t.S.toasts.at(-1).text, 'No: Cy Example won’t be proposed as involved in T-0002 again.');
  assert.equal(metaOf(t, 'TASKS.md', 'T-0002'), 'type: task; people-involved: Bo Example');
});

test('a new person is put down as raising the Items that have nobody there', async () => {
  const line = '- New person Di Example {email: di@example.com; items: T-0001, T-0005; feed: x; received-datetime: 2026-01-01 09:00}';
  const t = await opened({ folder: peopleFolder({ 'INBOX.md': peopleFolder()['INBOX.md'] + line + '\n' }) });
  const c = t.D.model.changeCards().find(x => x.type === 'person');
  assert.ok(c, 'the line reads as a new person');
  t.O.personAdd(c.line, false);
  await drained(t);
  assert.equal(metaOf(t, 'TASKS.md', 'T-0001'), 'type: task; raised-by: Di Example');
  assert.match(metaOf(t, 'INBOX.md', 'T-0005'), /raised-by: Bo Example;/);
  t.O.undoLast();
  await drained(t);
  assert.equal(metaOf(t, 'TASKS.md', 'T-0001'), 'type: task');
  assert.doesNotMatch(t.folder['PEOPLE.md'], /Di Example/);
});

test('undoing a Skill\'s change never leaves an Item waiting on nobody', async () => {
  const task = '- [ ] T-0001 Order the widgets {type: task; waiting-on: Bo Example; status: waiting}\n  - comment: {added-datetime: 2026-01-01 09:00; author: email; acknowledged: no; changed: waiting-on; to: Bo Example}\n    Bo will send them\n';
  const t = await opened({ folder: peopleFolder({ 'TASKS.md': '# Tasks\n\n<!-- next-id: 7 -->\n' + task }) });
  assert.equal(t.D.model.undosOf(t.D.model.item('T-0001')).length, 1, 'the change can be undone');
  t.O.undoChange('T-0001', 'waiting-on');
  await drained(t);
  assert.match(t.S.toasts.at(-1).text, /needs someone to wait on/);
  assert.match(t.folder['TASKS.md'], /waiting-on: Bo Example; status: waiting/);
});

// ---------------------------------------------------------------- Events

const EV_NEW = '- EV-0002 Supplier review {kind: meeting; start-datetime: 2026-03-02 10:00; end-datetime: 2026-03-02 11:00; status: scheduled; people-involved: Bo Example; acknowledged: no; feed: outlook-calendar; series: abc}\n  - feed-key: cal|2026-03-02|supplier review\n';
const EV_MOVED = '- EV-0003 Budget meeting {kind: meeting; start-datetime: 2026-03-03 10:00; end-datetime: 2026-03-03 11:00; status: scheduled; people-involved: Bo Example; feed: outlook-calendar}\n  - comment: {added-datetime: 2026-02-01 09:00; author: calendar; acknowledged: no; changed: start-datetime; from: 2026-03-04 10:00; to: 2026-03-03 10:00}\n    The meeting moved\n  - comment: {added-datetime: 2026-02-01 10:00; author: email; acknowledged: no; sender: P-0002}\n    Bo sent the figures\n';
const EV_FOCUS = '- EV-0004 Focus time {kind: focus; start-datetime: 2026-03-04 13:00; end-datetime: 2026-03-04 15:00; status: scheduled; acknowledged: no; feed: outlook-calendar}\n';
const EV_MAIL = '- EV-0005 Site visit {kind: meeting; start-date: 2026-03-05; end-date: 2026-03-05; status: scheduled; projects: PRJ-0001}\n  - feed-key: mail|visit-1\n  - feed-key: cal|2026-03-05|site visit\n  - comment: {added-datetime: 2026-01-01 09:00; author: agent}\n    Was T-0013.\n';
const EV_OLD = '- EV-0001 Kick-off {kind: meeting; start-datetime: 2026-01-02 10:00; end-datetime: 2026-01-02 11:00; status: scheduled; projects: PRJ-0001, PRJ-0002; feed: outlook-calendar}\n  - description: The first one\n';
const calendarFolder = (more = {}) => ({
  ...peopleFolder(),
  'INBOX.md': '# Inbox\n',
  'CALENDAR.md': '# Calendar\n<!-- next-id: 6 -->\n\n' + EV_NEW + EV_MOVED + EV_FOCUS + EV_MAIL,
  'CALENDAR-ARCHIVE.md': '# Calendar archive\n\n' + EV_OLD,
  ...more,
});
const onEvent = (t, id) => { const f = ['CALENDAR.md', 'CALENDAR-ARCHIVE.md'].find(n => lf(t.folder[n]).includes('- ' + id + ' ')); return f ? { f, text: '- ' + lf(t.folder[f]).split(/^- (?=EV-)/m).find(x => x.startsWith(id + ' ')) } : null; };
const unchanged = (t, before) => { for (const f of Object.keys(before)) assert.equal(noBlanks(t.folder[f]), noBlanks(before[f]), f); };

test('a folder opens with its Events, each found once, and one in the archive is found too', async () => {
  const t = await opened({ folder: calendarFolder({ 'CALENDAR-ARCHIVE.md': '# Calendar archive\n\n' + EV_OLD + EV_FOCUS.replace('Focus time', 'An older copy') }) }), M = t.D.model;
  assert.deepEqual(M.allEvents().map(e => e.id).sort(), ['EV-0001', 'EV-0002', 'EV-0003', 'EV-0004', 'EV-0005']);
  assert.equal(M.labelOf('EV-0004'), 'Focus time', 'the one in CALENDAR.md');
  assert.equal(M.labelOf('EV-0001'), 'Kick-off');
  assert.deepEqual(['EV-0001', 'EV-0002'].map(M.isArchived), [true, false]);
  assert.equal(M.item('EV-0002'), null, 'an Event is no Item');
  assert.equal(M.labelOf('EV-0099'), null);
  assert.equal(M.draftId('EV-0002-agenda.md'), 'EV-0002');
  assert.deepEqual(M.promptsFor('EV-0002'), ['Prepare an agenda', 'Draft a pre-read email']);
});

test('a folder with no calendar files opens, and gets none from a change that has nothing to say in them', async () => {
  const t = await opened();
  assert.deepEqual(t.D.model.allEvents(), []);
  t.O.commit(t.O.OPS.deleteEnt('PRJ', 'PRJ-0001'));
  await drained(t);
  assert.equal(t.Q.blocked, null);
  assert.equal('CALENDAR.md' in t.folder || 'CALENDAR-ARCHIVE.md' in t.folder, false);
});

test('a calendar file suddenly empty refuses the save', async () => {
  const t = await opened({ folder: calendarFolder() });
  t.folder['CALENDAR.md'] = '';
  t.O.commit(t.O.OPS.desc('EV-0002', 'Notes'));
  await drained(t, { naps: true });
  assert.match(t.Q.blocked.msg, /CALENDAR\.md is empty or missing/);
  assert.deepEqual(t.writes, []);
});

for (const [id, file] of [['EV-0002', 'CALENDAR.md'], ['EV-0001', 'CALENDAR-ARCHIVE.md']]) {
  test('what the User writes on an Event is saved in ' + file + ', and each change undoes', async () => {
    const before = calendarFolder(), t = await opened({ folder: { ...before } }), O = t.O.OPS;
    const step = async (job, undo, re) => {
      t.writes.length = 0;
      t.O.commit(job, { toast: 'x', undo });
      await drained(t);
      assert.deepEqual([...new Set(t.writes)].filter(f => f !== 'INTERACTIONS.md'), [file]);
      assert.match(onEvent(t, id).text, re);
      t.O.undoLast();
      await drained(t);
      const log = t.folder['INTERACTIONS.md'];
      unchanged(t, { ...before, 'INTERACTIONS.md': log });
    };
    const was = t.D.model.recOf(id), desc = t.D.core.descOf(was);
    await step(O.desc(id, 'What to bring'), O.desc(id, desc), /- description: What to bring/);
    await step(O.comment(id, { at: '2026-01-05 10:00', author: 'user', text: 'Ask about parking' }), O.delComment(id, 0, 'Ask about parking'), /author: user\}\n    Ask about parking/);
    await step(O.addEntLink('EV', id, '[Brief](https://example.com)'), O.removeEntLink('EV', id, '[Brief](https://example.com)'), /- link: \[Brief\]/);
    await step(O.setPrj(id, 'PRJ-0003', true), O.setPrj(id, 'PRJ-0003', false), /projects: [^;]*PRJ-0003/);
    const st = {};
    await step(O.addName(id, 'people-involved', 'Cy Example', st), O.removeName(id, 'people-involved', 'Cy Example', st), /people-involved: [^;]*Cy Example/);
    assert.deepEqual(credits(t), [], 'taken back with the name');
  });
}

test('adding someone to an Event counts as a link with them, and its other fields stay as they were', async () => {
  const t = await opened({ folder: calendarFolder() });
  t.O.commit(t.O.OPS.addName('EV-0002', 'people-involved', 'Cy Example', {}));
  await drained(t);
  assert.deepEqual(credits(t), ['P-0003 linked EV-0002']);
  assert.equal(onEvent(t, 'EV-0002').text, EV_NEW.replace('Bo Example;', 'Bo Example, Cy Example;'));
});

test('a new Project can be made from an Event, and Add to People counts on one', async () => {
  const t = await opened({ folder: calendarFolder({ 'CALENDAR.md': '# Calendar\n<!-- next-id: 6 -->\n\n' + EV_NEW.replace('Bo Example', 'Di Example') }) }), out = {};
  t.O.commit(t.O.OPS.newPrjOnTask('EV-0002', 'Gadgets', out));
  t.O.commit(t.O.OPS.addPersonOn('Di Example', 'EV-0002', '2026-01-05'));
  await drained(t);
  assert.match(onEvent(t, 'EV-0002').text, new RegExp(`projects: ${out.id}`));
  assert.deepEqual(credits(t), ['P-0005 linked EV-0002']);
});

test('an Event changed outside the page is marked and told', async () => {
  const t = await opened({ folder: calendarFolder() });
  t.folder['CALENDAR.md'] = t.folder['CALENDAR.md'].replace('2026-03-02 10:00', '2026-03-02 10:30');
  t.O.applyLoaded(await t.O.loadAll());
  assert.deepEqual([...t.S.fresh], ['EV-0002']);
  assert.match(t.S.toasts.at(-1).text, /1 item changed/);
});

test('a save finds an Event that has gone to the archive since the page read it', async () => {
  const t = await opened({ folder: calendarFolder() });
  t.folder['CALENDAR.md'] = t.folder['CALENDAR.md'].replace(EV_NEW, '');
  t.folder['CALENDAR-ARCHIVE.md'] += EV_NEW;
  t.O.commit(t.O.OPS.desc('EV-0002', 'What we agreed'));
  await drained(t);
  assert.equal(onEvent(t, 'EV-0002').f, 'CALENDAR-ARCHIVE.md');
  assert.match(onEvent(t, 'EV-0002').text, /What we agreed/);
});

test('the Inbox counts each Meeting that is new or has news once, and no Focus block or Personal Event', async () => {
  const t = await opened({ folder: calendarFolder({ 'CALENDAR-ARCHIVE.md': '# Calendar archive\n\n' + EV_OLD.replace('feed:', 'acknowledged: no; feed:') }) }), M = t.D.model;
  assert.deepEqual(M.newEvents().map(e => e.id), ['EV-0001', 'EV-0002', 'EV-0003'], 'the earliest first, the archive included');
  assert.equal(M.inboxCount(), 3);
  assert.deepEqual(M.ackItems(), [], 'they wait as Meetings, not under New comments');
});

test('acknowledging a Meeting clears that it is new and its Comments, and Undo brings both back', async () => {
  const both = EV_MOVED.replace('feed: outlook', 'acknowledged: no; feed: outlook'), before = calendarFolder({ 'CALENDAR.md': '# Calendar\n<!-- next-id: 6 -->\n\n' + EV_NEW + both }), t = await opened({ folder: { ...before } });
  t.O.ackMeetings(['EV-0003']);
  await drained(t);
  assert.doesNotMatch(onEvent(t, 'EV-0003').text, /acknowledged/);
  assert.match(onEvent(t, 'EV-0002').text, /acknowledged: no/);
  assert.deepEqual(credits(t), ['P-0002 comment EV-0003'], 'the mail from Bo, not the move');
  assert.match(t.S.toasts.at(-1).text, /Acknowledged Budget meeting/);
  t.O.undoLast();
  await drained(t);
  unchanged(t, { 'CALENDAR.md': before['CALENDAR.md'] });
  assert.deepEqual(credits(t), []);
});

test('acknowledging a Meeting that is only new logs nothing', async () => {
  const t = await opened({ folder: calendarFolder() });
  t.O.ackMeetings(['EV-0002']);
  await drained(t);
  assert.equal(onEvent(t, 'EV-0002').text, EV_NEW.replace('acknowledged: no; ', ''));
  assert.deepEqual(credits(t), []);
});

test('Acknowledge all takes every Meeting waiting, in both files, and one Undo brings them back', async () => {
  const before = calendarFolder({ 'CALENDAR-ARCHIVE.md': '# Calendar archive\n\n' + EV_OLD.replace('feed:', 'acknowledged: no; feed:') }), t = await opened({ folder: { ...before } });
  t.O.ackMeetings();
  await drained(t);
  assert.equal(t.D.model.inboxCount(), 0);
  for (const id of ['EV-0001', 'EV-0002', 'EV-0003']) assert.doesNotMatch(onEvent(t, id).text, /acknowledged/, id);
  assert.match(onEvent(t, 'EV-0004').text, /acknowledged: no/, 'a Focus block never waited');
  assert.match(t.S.toasts.at(-1).text, /Acknowledged 3 meetings/);
  t.O.undoLast();
  await drained(t);
  assert.equal(t.D.model.inboxCount(), 3);
  unchanged(t, { 'CALENDAR.md': before['CALENDAR.md'], 'CALENDAR-ARCHIVE.md': before['CALENDAR-ARCHIVE.md'] });
  assert.deepEqual(credits(t), []);
  t.writes.length = 0;
  t.O.ackMeetings([]);
  await drained(t);
  assert.deepEqual(t.writes, [], 'nothing to acknowledge');
});

test('a change made from the calendar shows no Undo on an Event, and one from mail does', async () => {
  const moved = EV_MOVED.replace('author: email; acknowledged: no; sender: P-0002}', 'author: email; acknowledged: no; changed: people-involved; from: ; to: Bo Example}');
  const t = await opened({ folder: calendarFolder({ 'CALENDAR.md': '# Calendar\n<!-- next-id: 6 -->\n\n' + moved }) }), M = t.D.model;
  assert.deepEqual(M.undosOf(M.event('EV-0003')).map(u => u.field), ['people-involved']);
  assert.equal(M.CHANGE_WORD['start-datetime'], 'Start');
  assert.match(M.changeVal('start-datetime', '2026-03-04 10:00'), /^4 Mar.* 10:00$/);
  for (const v of ['2026-03-01 25:00', '2026-03-01 24:00', '2026-03-01 10:60']) {
    assert.equal(M.changeVal('start-datetime', v), 'not a time: ' + v, 'a date and time that can\'t exist shows as written, with a note');
    assert.equal(M.fmtDT(v), v);
  }
  assert.match(M.fmtDT('2026-03-01 10:00'), /1 Mar.*, 10:00$/);
  t.O.undoChange('EV-0003', 'people-involved');
  await drained(t);
  assert.doesNotMatch(onEvent(t, 'EV-0003').text, /people-involved: Bo/);
});

const REL_TOP = '# Relationships\n\n';
const relLinesOf = (t) => lf(t.folder['RELATIONSHIPS.md'] || '').split('\n').filter(l => /^- /.test(l));
test('Prepares for takes the place of Related between the same two, and Undo puts Related back', async () => {
  const was = '- EV-0002 ~ T-0001 {kind: related}', now = '- T-0001 -> EV-0002 {kind: prepares}', other = '- T-0001 ~ T-0002 {kind: related}';
  const t = await opened({ folder: calendarFolder({ 'RELATIONSHIPS.md': REL_TOP + was + '\n' + other + '\n' }) }), st = {};
  t.O.commit(t.O.OPS.addRel(now, st), { toast: 'x', undo: t.O.OPS.removeRel(now, st) });
  await drained(t);
  assert.deepEqual(relLinesOf(t), [now, other]);
  assert.deepEqual(t.D.model.relsOf('EV-0002').map(r => [r.other, t.D.model.relWord(r)]), [['T-0001', 'Prepared by']]);
  assert.deepEqual(t.D.model.relsOf('T-0001').map(r => t.D.model.relWord(r)), ['Prepares for', 'Related']);
  t.O.undoLast();
  await drained(t);
  assert.deepEqual(relLinesOf(t), [was, other]);
});

test('an undo leaves a Relationship that was there before', async () => {
  const line = '- EV-0002 ~ T-0001 {kind: related}', t = await opened({ folder: calendarFolder({ 'RELATIONSHIPS.md': REL_TOP + line + '\n' }) }), st = {};
  t.O.commit(t.O.OPS.addRel(line, st), { toast: 'x', undo: t.O.OPS.removeRel(line, st) });
  t.O.undoLast();
  await drained(t);
  assert.deepEqual(relLinesOf(t), [line]);
});

const withChange = (line, more) => calendarFolder({ 'INBOX.md': '# Inbox\n\n## Changes\n' + line + '\n  - why: an email said so\n', ...more });
test('Yes to a Task preparing for a Meeting relates them so, and Undo asks again', async () => {
  const line = '- Relate T-0001 and EV-0002 {kind: prepares; feed: outlook-email; received-datetime: 2026-01-01 09:00}', before = withChange(line);
  const t = await opened({ folder: { ...before } });
  t.O.relYes(line);
  await drained(t);
  assert.deepEqual(relLinesOf(t), ['- T-0001 -> EV-0002 {kind: prepares}']);
  assert.doesNotMatch(t.folder['INBOX.md'], /Relate/);
  assert.match(t.S.toasts.at(-1).text, /T-0001 prepares for EV-0002/);
  t.O.undoLast();
  await drained(t);
  assert.deepEqual(relLinesOf(t), []);
  assert.equal(noBlanks(t.folder['INBOX.md']), noBlanks(before['INBOX.md']));
});

test('Yes to Related leaves a Task that already prepares for the Meeting as it is, and so does its Undo', async () => {
  const line = '- Relate T-0001 and EV-0002 {feed: outlook-email; received-datetime: 2026-01-01 09:00}', has = '- T-0001 -> EV-0002 {kind: prepares}';
  const t = await opened({ folder: withChange(line, { 'RELATIONSHIPS.md': REL_TOP + has + '\n' }) });
  t.O.relYes(line);
  await drained(t);
  assert.deepEqual(relLinesOf(t), [has]);
  assert.doesNotMatch(t.folder['INBOX.md'], /Relate/);
  t.O.undoLast();
  await drained(t);
  assert.deepEqual(relLinesOf(t), [has]);
});

test('a Proposal to prepare for an Event that is no Meeting any more is asked as Related', async () => {
  const line = '- Relate T-0001 and EV-0004 {kind: prepares; feed: outlook-email; received-datetime: 2026-01-01 09:00}', t = await opened({ folder: withChange(line) });
  assert.equal(t.D.model.relOf(t.D.model.changeByLine(line)).line, '- EV-0004 ~ T-0001 {kind: related}');
});

test('accepting a Proposal with a Relationship to a Meeting keeps one between them', async () => {
  const was = '- EV-0002 ~ T-0005 {kind: related}', now = '- T-0005 -> EV-0002 {kind: prepares}';
  const t = await opened({ folder: calendarFolder({ 'INBOX.md': peopleFolder()['INBOX.md'], 'RELATIONSHIPS.md': REL_TOP + was + '\n' }) }), st = {};
  t.O.commit(t.O.OPS.accept('T-0005', [now], st), { toast: 'x', undo: t.O.OPS.unaccept('T-0005', [now], st) });
  await drained(t);
  assert.deepEqual(relLinesOf(t), [now]);
  t.O.undoLast();
  await drained(t);
  assert.deepEqual(relLinesOf(t), [was]);
});
// ---------------------------------------------------------------- Prep tasks
// Days from today, as the page reads them: the Meetings must be still to come whenever the tests run
const dayIn = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const PREP_EV = (id, title, n, more = '') => `- ${id} ${title} {kind: meeting; start-datetime: ${dayIn(n)} 10:00; end-datetime: ${dayIn(n)} 11:00; status: scheduled; people-involved: Bo Example;${more} feed: outlook-calendar}\n`;
const prepFolder = (more = {}) => calendarFolder({
  'PEOPLE.md': '# People\n\n<!-- next-id: 5 -->\n## Us\n- Ann Example {id: P-0001; emails: ann@example.com}\n- Bo Example {id: P-0002; emails: Bo@Example.com}\n- Cy Example {id: P-0003}\n- Dee Example {id: P-0004}\n',
  'CALENDAR.md': '# Calendar\n<!-- next-id: 8 -->\n\n'
    + PREP_EV('EV-0002', 'Design review', 5, ' organiser-email: bo@example.com; projects: PRJ-0001;')
    + PREP_EV('EV-0003', 'Quarterly plan', 20, ' organiser-email: ann@example.com;')
    + '- EV-0004 Focus time {kind: focus; start-datetime: ' + dayIn(5) + ' 13:00; end-datetime: ' + dayIn(5) + ' 15:00; status: scheduled; feed: outlook-calendar}\n'
    + PREP_EV('EV-0005', 'Budget', 6, ' prep: no;')
    + PREP_EV('EV-0006', 'Supplier call', 7),
  'RELATIONSHIPS.md': REL_TOP + '- T-0001 -> EV-0006 {kind: prepares}\n- EV-0004 -> T-0002 {kind: books}\n',
  'FEEDS.md': '# Feeds\n\n## defaults\n- timezone: Europe/London\n\n## outlook-calendar\n- lookahead-duration: P14D\n- prep-signals: (?i)review|audit\n- last-run-utc: 2026-01-01T00:00:00Z\n',
  ...more,
});
const taskLineOf = (t, id) => lf(t.folder['TASKS.md']).split('\n').find(l => l.includes(' ' + id + ' '));

test('the Inbox asks whether a Meeting needs prep from the calendar and the clock, counts it, and hints from prep-signals', async () => {
  const t = await opened({ folder: prepFolder() }), M = t.D.model;
  assert.deepEqual(M.prepQuestions().map(e => e.id), ['EV-0002'], 'not one weeks away, a Focus block, one answered No or one a Task prepares');
  assert.equal(M.inboxCount(), 1);
  assert.equal(M.prepHint(M.event('EV-0002')), 'review');
  assert.equal(M.prepHint(M.event('EV-0003')), '');
  const bad = await opened({ folder: prepFolder({ 'FEEDS.md': '# Feeds\n\n## outlook-calendar\n- prep-signals: (?i)review|(\n' }) });
  assert.equal(bad.D.model.prepHint(bad.D.model.event('EV-0002')), '', 'a pattern that is no regular expression hints nothing');
});

test('a Meeting\'s Prep task is the Task that prepares for it, with its estimate and booked time, and books reads both ways', async () => {
  const t = await opened({ folder: prepFolder({ 'TASKS.md': '# Tasks\n\n<!-- next-id: 7 -->\n- [ ] T-0001 Order the widgets {type: task}\n- [ ] T-0002 Read the pack {type: task; prep-estimate-duration: PT2H; prep-booked-duration: PT1H30M}\n', 'RELATIONSHIPS.md': REL_TOP + '- T-0001 -> EV-0006 {kind: prepares}\n- T-0002 -> EV-0006 {kind: prepares}\n- EV-0004 -> T-0002 {kind: books}\n' }) }), M = t.D.model;
  const p = M.prepOf(M.event('EV-0006'));
  assert.deepEqual([p.task.id, p.estimate, p.booked, p.full], ['T-0002', 'PT2H', 'PT1H30M', false], 'the one with an estimate first');
  assert.equal(M.prepOf(M.event('EV-0002')), null);
  assert.deepEqual(['PT30M', 'PT1H', 'PT1H30M', 'PT7H30M', 'PT0M', 'nonsense'].map(M.durWords), ['30m', '1h', '1h 30m', '7h 30m', '0m', '']);
  assert.deepEqual(M.relsOf('EV-0004').map(M.relWord), ['Books time for']);
  assert.deepEqual(M.relsOf('T-0002').map(M.relWord), ['Prepares for', 'Time booked by']);
});

test('Prep required makes the Prep task and its Relationship at once, and one Undo takes both back', async () => {
  const before = prepFolder(), t = await opened({ folder: { ...before } }), M = t.D.model;
  t.O.prepRequired('EV-0002', 'PT2H');
  assert.deepEqual(M.prepQuestions(), [], 'on screen at once');
  await drained(t);
  assert.equal(taskLineOf(t, 'T-0007').replace(/received-datetime: \d{4}-\d\d-\d\d \d\d:\d\d\}$/, 'received-datetime: X}'),
    `- [ ] T-0007 Prepare for Design review {type: task; raised-by: Bo Example; projects: PRJ-0001; urgency: this week; priority: medium; due-date: ${dayIn(5)}; due-time: 10:00; prep-estimate-duration: PT2H; prep-booked-duration: PT0M; received-datetime: X}`);
  assert.deepEqual(relLinesOf(t), ['- T-0001 -> EV-0006 {kind: prepares}', '- EV-0004 -> T-0002 {kind: books}', '- T-0007 -> EV-0002 {kind: prepares}']);
  assert.equal(M.prepOf(M.event('EV-0002')).task.id, 'T-0007');
  assert.match(t.S.toasts.at(-1).text, /^Made T-0007 to prepare for Design review\.$/);
  assert.equal(t.folder['ASK-AGENT.md'], before['ASK-AGENT.md'], 'nothing queued');
  assert.deepEqual(credits(t), [], 'no Interaction for the organiser');
  t.O.undoLast();
  await drained(t);
  unchanged(t, { 'TASKS.md': before['TASKS.md'].replace('next-id: 7', 'next-id: 8'), 'RELATIONSHIPS.md': before['RELATIONSHIPS.md'], 'INTERACTIONS.md': before['INTERACTIONS.md'], 'CALENDAR.md': before['CALENDAR.md'] });
  assert.deepEqual(M.prepQuestions().map(e => e.id), ['EV-0002'], 'asked again');
});

test('Prep required works on a Meeting not yet asked about, names no organiser who is the User, and does nothing where it can\'t', async () => {
  const before = prepFolder(), t = await opened({ folder: { ...before } });
  t.O.prepRequired('EV-0003', 'PT7H30M');
  await drained(t);
  assert.match(taskLineOf(t, 'T-0007'), new RegExp(`^- \\[ \\] T-0007 Prepare for Quarterly plan \\{type: task; urgency: later; priority: medium; due-date: ${dayIn(20)}; due-time: 10:00; prep-estimate-duration: PT7H30M; prep-booked-duration: PT0M; received-datetime: `));
  t.writes.length = 0;
  t.O.prepRequired('EV-0006', 'PT1H');
  t.O.prepRequired('EV-0004', 'PT1H');
  t.O.prepRequired('EV-0002', 'PT3H');
  t.O.prepRequired('EV-0099', 'PT1H');
  await drained(t);
  assert.deepEqual(t.writes, [], 'one already prepared for, a Focus block, an estimate not offered, a Meeting not there');
});

test('Prep required does nothing for a Meeting whose start isn\'t in the calendar', async () => {
  const before = prepFolder({ 'CALENDAR.md': '# Calendar\n<!-- next-id: 8 -->\n\n- EV-0002 Design review {kind: meeting; start-datetime: 2027-02-31 10:00; end-datetime: ' + dayIn(5) + ' 11:00; status: scheduled; feed: outlook-calendar}\n- EV-0003 Design sync {kind: meeting; start-datetime: ' + dayIn(5) + ' 25:00; end-datetime: ' + dayIn(5) + ' 11:00; status: scheduled; feed: outlook-calendar}\n' });
  const t = await opened({ folder: { ...before } });
  t.O.prepRequired('EV-0002', 'PT1H');
  await drained(t);
  assert.deepEqual(t.writes, [], 'no Task due on 2027-02-31');
  t.O.prepRequired('EV-0003', 'PT1H');
  await drained(t);
  assert.deepEqual(t.writes, [], 'nor one at 25:00');
});

test('Prep required on a Meeting answered No takes the No away, and Undo puts it back', async () => {
  const before = prepFolder(), t = await opened({ folder: { ...before } });
  t.O.prepRequired('EV-0005', 'PT1H');
  await drained(t);
  assert.match(taskLineOf(t, 'T-0007'), /Prepare for Budget/);
  assert.doesNotMatch(onEvent(t, 'EV-0005').text, /prep: no/);
  t.O.undoLast();
  await drained(t);
  unchanged(t, { 'CALENDAR.md': before['CALENDAR.md'], 'RELATIONSHIPS.md': before['RELATIONSHIPS.md'] });
  assert.match(onEvent(t, 'EV-0005').text, /prep: no/);
});

test('an estimate set on a Task brings no booked time with it, and clearing one says so with an Undo that puts back both', async () => {
  const tasks = '# Tasks\n\n<!-- next-id: 7 -->\n- [ ] T-0001 Order the widgets {type: task}\n- [ ] T-0002 Read the pack {type: task; prep-estimate-duration: PT2H; prep-booked-duration: PT1H30M}\n';
  const before = prepFolder({ 'TASKS.md': tasks }), t = await opened({ folder: { ...before } });
  t.O.prepEstimate('T-0001', 'PT1H');
  await drained(t);
  assert.match(taskLineOf(t, 'T-0001'), /\{type: task; prep-estimate-duration: PT1H; prep-booked-duration: PT0M\}$/);
  t.O.prepEstimate('T-0002', 'PT4H');
  await drained(t);
  assert.match(taskLineOf(t, 'T-0002'), /prep-estimate-duration: PT4H; prep-booked-duration: PT1H30M\}$/, 'the booked time stays');
  t.O.prepEstimate('T-0002', '');
  await drained(t);
  assert.match(taskLineOf(t, 'T-0002'), /Read the pack \{type: task\}$/);
  assert.match(t.S.toasts.at(-1).text, /T-0002/);
  t.O.undoLast();
  await drained(t);
  assert.match(taskLineOf(t, 'T-0002'), /prep-estimate-duration: PT4H; prep-booked-duration: PT1H30M\}$/, 'Undo puts back both');
});

test('changing only the due time keeps a due date that isn\'t real as it was, and Undo puts back the file\'s text', async () => {
  const tasks = '# Tasks\n\n<!-- next-id: 7 -->\n- [ ] T-0001 Bad day {type: task; due-date: 2026-02-30; due-time: 10:00}\n- [ ] T-0002 Words {type: task; due-date: next week; due-time: 9am}\n- [ ] T-0003 None {type: task}\n';
  const before = { ...STARTER, 'TASKS.md': tasks }, t = await opened({ folder: { ...before } });
  t.O.setItemDueTime('T-0001', '11:30');
  await drained(t);
  assert.match(taskLineOf(t, 'T-0001'), /\{type: task; due-date: 2026-02-30; due-time: 11:30\}$/, 'not set to today');
  t.O.setItemDueTime('T-0001', '');
  await drained(t);
  assert.match(taskLineOf(t, 'T-0001'), /\{type: task; due-date: 2026-02-30\}$/, 'clearing the time leaves the date');
  t.O.undoLast(); await drained(t);
  t.O.undoLast(); await drained(t);
  assert.equal(lf(t.folder['TASKS.md']), lf(tasks), 'Undo puts back the file\'s text');
  // a due date with no date yet still lands on today, as before
  t.O.setItemDueTime('T-0003', '09:00');
  await drained(t);
  assert.match(taskLineOf(t, 'T-0003'), new RegExp('due-date: ' + t.D.model.todayStr() + '; due-time: 09:00'));
});

test('changing the due date replaces one that isn\'t real, keeps the time as it was written, and Undo puts back the file\'s text', async () => {
  const tasks = '# Tasks\n\n<!-- next-id: 7 -->\n- [ ] T-0001 Bad day {type: task; due-date: 2026-02-30; due-time: 10:00}\n- [ ] T-0002 Words {type: task; due-date: next week; due-time: 9am}\n';
  const before = { ...STARTER, 'TASKS.md': tasks }, t = await opened({ folder: { ...before } });
  t.O.setItemDue('T-0001', '2026-03-02', '10:00');
  await drained(t);
  assert.match(taskLineOf(t, 'T-0001'), /due-date: 2026-03-02; due-time: 10:00/);
  t.O.setItemDue('T-0002', '2026-03-03', '9am');
  await drained(t);
  assert.match(taskLineOf(t, 'T-0002'), /due-date: 2026-03-03; due-time: 9am/, 'a time it can\'t read stays for the User to change');
  t.O.undoLast(); await drained(t);
  t.O.undoLast(); await drained(t);
  assert.equal(lf(t.folder['TASKS.md']), lf(tasks), 'Undo puts back the file\'s text');
});

test('No to prep is stored on the Meeting, so it isn\'t asked again, and Undo asks again', async () => {
  const before = prepFolder(), t = await opened({ folder: { ...before } }), M = t.D.model;
  t.O.prepNo('EV-0002');
  assert.deepEqual(M.prepQuestions(), []);
  await drained(t);
  assert.match(onEvent(t, 'EV-0002').text, /; prep: no; feed: outlook-calendar\}/);
  assert.equal(M.inboxCount(), 0);
  assert.match(t.S.toasts.at(-1).text, /Design review/);
  t.O.undoLast();
  await drained(t);
  unchanged(t, { 'CALENDAR.md': before['CALENDAR.md'], 'TASKS.md': before['TASKS.md'] });
  assert.deepEqual(M.prepQuestions().map(e => e.id), ['EV-0002']);
  t.writes.length = 0;
  t.O.prepNo('EV-0004');
  t.O.prepNo('EV-0005');
  await drained(t);
  assert.deepEqual(t.writes, [], 'a Focus block, and a Meeting answered No already');
});


test('Yes to someone being involved in an Event adds them there, and Undo asks again', async () => {
  const line = '- Add Cy Example (P-0003) to the people involved in EV-0001 {feed: outlook-email; received-datetime: 2026-01-01 09:00}', before = withChange(line), t = await opened({ folder: { ...before } });
  t.O.involvedYes(line);
  await drained(t);
  assert.match(onEvent(t, 'EV-0001').text, /people-involved: Cy Example/);
  assert.equal(onEvent(t, 'EV-0001').f, 'CALENDAR-ARCHIVE.md');
  assert.deepEqual(credits(t), ['P-0003 linked EV-0001']);
  assert.doesNotMatch(t.folder['INBOX.md'], /Cy Example/);
  t.O.undoLast();
  await drained(t);
  unchanged(t, { 'INBOX.md': before['INBOX.md'], 'CALENDAR-ARCHIVE.md': before['CALENDAR-ARCHIVE.md'] });
  assert.deepEqual(credits(t), []);
});

test('a new Person from a Meeting is involved in it, with an introduction related to it, and Undo takes it all back', async () => {
  const line = '- New person Di Example {email: di@example.com; items: T-0001, EV-0002; feed: outlook-calendar; received-datetime: 2026-01-01 09:00}', before = withChange(line), t = await opened({ folder: { ...before } });
  t.S.introOn[t.D.core.changeKey(t.D.model.changeByLine(line))] = true;
  t.O.personAdd(line, false);
  await drained(t);
  assert.match(onEvent(t, 'EV-0002').text, /people-involved: Bo Example, Di Example;/);
  assert.doesNotMatch(onEvent(t, 'EV-0002').text, /raised-by/);
  const task = /- \[ \] (T-\d+) Set up an introduction/.exec(t.folder['TASKS.md'])[1], pid = /Di Example \{id: (P-\d+)/.exec(t.folder['PEOPLE.md'])[1];
  assert.deepEqual(relLinesOf(t).sort(), ['- EV-0002 ~ ' + task + ' {kind: related}', '- T-0001 ~ ' + task + ' {kind: related}']);
  assert.ok(credits(t).includes(pid + ' linked EV-0002'));
  t.O.undoLast();
  await drained(t);
  unchanged(t, { 'CALENDAR.md': before['CALENDAR.md'], 'INBOX.md': before['INBOX.md'] });
  assert.deepEqual([relLinesOf(t), credits(t)], [[], []]);
});

test('deleting a Project takes it off Events in both files, and Undo puts it back', async () => {
  const before = calendarFolder({ 'PROJECTS.md': '# Projects\n\n- Widgets {id: PRJ-0001; type: project; status: active}\n- Gadgets {id: PRJ-0002; type: project; status: active}\n' }), t = await opened({ folder: { ...before } });
  const snap = t.D.model.entSnapshot('PRJ-0001');
  t.O.commit(t.O.OPS.deleteEnt('PRJ', 'PRJ-0001'), { toast: 'x', undo: t.O.OPS.restoreEnt('PRJ', snap) });
  await drained(t);
  assert.doesNotMatch(onEvent(t, 'EV-0005').text, /projects/);
  assert.match(onEvent(t, 'EV-0001').text, /projects: PRJ-0002;/);
  t.O.undoLast();
  await drained(t);
  assert.match(onEvent(t, 'EV-0005').text, /projects: PRJ-0001\}/);
  assert.match(onEvent(t, 'EV-0001').text, /projects: PRJ-0002, PRJ-0001;/);
});

test('an Event the calendar never held can be deleted, with what names it, and Undo puts it all back', async () => {
  const req = (id, text) => '- ' + id + ' {requested-datetime: 2026-01-01 09:00}\n    ' + text + '\n', mine = req('EV-0005', 'Draft an agenda.\n    Keep it short.'), kept = req('T-0001', 'Find out who goes to EV-0005.');
  const ask = '- Relate T-0002 and EV-0005 {feed: outlook-email; received-datetime: 2026-01-01 09:00}', rel = '- T-0001 -> EV-0005 {kind: prepares}', other = '- T-0001 ~ T-0002 {kind: related}';
  const before = withChange(ask, { 'RELATIONSHIPS.md': REL_TOP + rel + '\n' + other + '\n', 'ASK-AGENT.md': '# Ask\n\n' + mine + kept + req('EV-0005', 'Book the room.') }), t = await opened({ folder: { ...before } });
  assert.equal(t.D.model.canDelete(t.D.model.event('EV-0005')), true);
  t.O.deleteEvent('EV-0005');
  await drained(t);
  assert.equal(onEvent(t, 'EV-0005'), null);
  assert.match(t.folder['CALENDAR.md'], /next-id: 6\b/, 'its ID is never given again');
  assert.deepEqual(relLinesOf(t), [other]);
  assert.doesNotMatch(t.folder['INBOX.md'], /EV-0005/);
  assert.equal(lf(t.folder['ASK-AGENT.md']), '# Ask\n\n' + kept, 'its requests for the agent go, and no other');
  assert.deepEqual(t.D.model.asksFor('EV-0005'), []);
  assert.match(t.folder['IGNORED.md'], /^- mail\|visit-1 \{.*deleted by user \(EV-0005\)/m);
  assert.doesNotMatch(t.folder['IGNORED.md'], /cal\|/, 'the calendar can still bring it in');
  t.O.undoLast();
  await drained(t);
  assert.doesNotMatch(t.folder['IGNORED.md'], /visit-1/);
  unchanged(t, { 'CALENDAR.md': before['CALENDAR.md'], 'INBOX.md': before['INBOX.md'], 'RELATIONSHIPS.md': before['RELATIONSHIPS.md'] });
  assert.equal(lf(t.folder['ASK-AGENT.md']), before['ASK-AGENT.md'], 'byte for byte');
});

test('a Task can be deleted, with its Relationships, its Agent requests and the changes that name it, and Undo puts it all back', async () => {
  const req = (id, text) => '- ' + id + ' {requested-datetime: 2026-01-01 09:00}\n    ' + text + '\n', mine = req('T-0001', 'Find a supplier.\n    Keep it cheap.'), kept = req('T-0002', 'Ask about T-0001.');
  const rels = ['- T-0001 -> EV-0002 {kind: prepares}', '- EV-0004 -> T-0001 {kind: books}', '- T-0001 ~ T-0002 {kind: related}'], other = '- EV-0003 ~ T-0002 {kind: related}';
  const asks = ['- Relate T-0001 and EV-0003 {kind: related; feed: outlook-email; received-datetime: 2026-01-01 09:00}', '- Relate T-0002 and EV-0004 {kind: related; feed: outlook-email; received-datetime: 2026-01-01 09:00}',
    '- Add Cy Example (P-0003) to the people involved in T-0001 {feed: outlook-email; received-datetime: 2026-01-01 09:00}', '- Add Cy Example (P-0003) to the people involved in T-0002 {feed: outlook-email; received-datetime: 2026-01-01 09:00}'];
  const tasks = '# Tasks\n\n<!-- next-id: 7 -->\n- [ ] T-0001 Order the widgets {type: task}\n  - feed-key: mail|widgets-1\n- [ ] T-0002 Book the hall {type: task; dependencies: T-0001}\n';
  const before = calendarFolder({
    'TASKS.md': tasks,
    'PROJECTS.md': '# Projects\n\n<!-- next-id: 3 -->\n- Widgets {id: PRJ-0001; type: project; status: active}\n- Gadgets {id: PRJ-0002; type: project; status: active}\n',
    'INBOX.md': '# Inbox\n\n## Changes\n' + asks.map(l => l + '\n  - why: an email said so\n').join(''),
    'RELATIONSHIPS.md': REL_TOP + rels[0] + '\n' + other + '\n' + rels[1] + '\n' + rels[2] + '\n',
    'ASK-AGENT.md': '# Ask\n\n' + mine + kept + req('T-0001', 'Draft the order.'),
    'ASK-AGENT-LOG.md': '# Log\n\n- T-0001 {requested-datetime: 2026-01-01 09:00; actioned-datetime: 2026-01-02 09:00}\n  - request: Look it up\n  - result: Done\n',
    'INTERACTIONS.md': '# Interactions\n\n- 2026-01-01 P-0002 message T-0001\n',
  }), t = await opened({ folder: { ...before } }), st = {};
  const text = t.D.core.serItem(t.D.model.item('T-0001')), lines = ['- mail|widgets-1 {ignored-date: 2026-01-05; reason: deleted by user (T-0001)}'];
  t.O.commit(t.O.OPS.del('T-0001', lines, st), { toast: 'x', undo: t.O.OPS.undel(text, lines, st) });
  await drained(t);
  assert.doesNotMatch(t.folder['TASKS.md'], /T-0001 Order/);
  assert.deepEqual(relLinesOf(t), [other], 'prepares, books and related all go');
  assert.doesNotMatch(t.folder['INBOX.md'], /T-0001/);
  assert.equal(lf(t.folder['ASK-AGENT.md']), '# Ask\n\n' + kept, 'its requests for the agent go, and no other');
  assert.deepEqual(t.D.model.asksFor('T-0001'), []);
  assert.match(t.folder['TASKS.md'], /T-0002 Book the hall \{type: task; dependencies: T-0001\}/, 'a dependency on it stays');
  for (const f of ['ASK-AGENT-LOG.md', 'INTERACTIONS.md']) assert.equal(t.folder[f], before[f], f);
  const order = t.writes.filter(f => ['RELATIONSHIPS.md', 'ASK-AGENT.md', 'INBOX.md', 'TASKS.md'].includes(f));
  assert.equal(order.at(-1), 'TASKS.md', 'what names it goes before the Task itself');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-del-'));
  for (const [f, s] of Object.entries(t.folder)) fs.writeFileSync(path.join(dir, f), s);
  const check = spawnSync(process.execPath, [path.join(REPO, 'tools', 'discern.mjs'), 'check', '--dir', dir], { encoding: 'utf8' });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.doesNotMatch(check.stdout + check.stderr, /T-0001/, 'discern check finds nothing naming it');
  assert.equal(check.status, 0, check.stdout + check.stderr);
  t.O.undoLast();
  await drained(t);
  unchanged(t, { 'TASKS.md': before['TASKS.md'], 'INBOX.md': before['INBOX.md'], 'RELATIONSHIPS.md': before['RELATIONSHIPS.md'], 'IGNORED.md': before['IGNORED.md'] });
  assert.equal(lf(t.folder['ASK-AGENT.md']), before['ASK-AGENT.md'], 'byte for byte');
  for (const f of ['ASK-AGENT-LOG.md', 'INTERACTIONS.md']) assert.equal(t.folder[f], before[f], f);
});

test('a waiting change comes back where it was under Changes, or at the end when the ones either side have gone', async () => {
  const ch = (a, b) => '- Relate ' + a + ' and ' + b + ' {kind: related; feed: outlook-email; received-datetime: 2026-01-01 09:00}\n  - why: an email said so\n';
  const before = calendarFolder({ 'INBOX.md': '# Inbox\n\n## Changes\n' + ch('T-0001', 'EV-0003') + ch('T-0002', 'EV-0003') + ch('EV-0005', 'EV-0003') + ch('T-0002', 'EV-0004') });
  let t = await opened({ folder: { ...before } }), st = {};
  t.O.deleteEvent('EV-0005');
  await drained(t);
  t.O.undoLast();
  await drained(t);
  unchanged(t, { 'INBOX.md': before['INBOX.md'] });
  t = await opened({ folder: { ...before } });
  const text = t.D.core.serItem(t.D.model.item('T-0001')), undo = t.O.OPS.undel(text, [], st);
  t.O.commit(t.O.OPS.del('T-0001', [], st), { toast: 'x', undo });
  await drained(t);
  unchanged(t, { 'INBOX.md': '# Inbox\n\n## Changes\n' + ch('T-0002', 'EV-0003') + ch('EV-0005', 'EV-0003') + ch('T-0002', 'EV-0004') });
  t.O.undoLast();
  await drained(t);
  unchanged(t, { 'INBOX.md': before['INBOX.md'] });
  t.O.deleteEvent('EV-0005');
  await drained(t);
  t.folder['INBOX.md'] = '# Inbox\n\n## Changes\n' + ch('T-0001', 'EV-0003');
  t.O.undoLast();
  await drained(t);
  unchanged(t, { 'INBOX.md': '# Inbox\n\n## Changes\n' + ch('T-0001', 'EV-0003') + ch('EV-0005', 'EV-0003') });
});

// The Example as committed and upgraded, as the page would read it: its files at the top of the folder
let exampleFiles = null;
async function exampleFolder() {
  if (!exampleFiles) {
    const { BASE } = await import('./discern-setup.mjs');
    exampleFiles = Object.fromEntries(fs.readdirSync(BASE).filter(n => /\.(md|toml)$/.test(n)).map(n => [n, fs.readFileSync(path.join(BASE, n), 'utf8')]));
  }
  return { ...exampleFiles };
}
const delTask = (t, id) => { const st = {}, text = t.D.core.serItem(t.D.model.item(id)); t.O.commit(t.O.OPS.del(id, [], st), { toast: 'x', undo: t.O.OPS.undel(text, [], st) }); };
const blockOf = (s, id) => lf(s).split(/^(?=- )/m).find(b => b.startsWith('- [ ] ' + id + ' ') || b.startsWith('- ' + id + ' '));

test('in the Example, Undo of deleting T-0011 leaves TASKS.md byte for byte as it was, though it isn\'t in ID order', async () => {
  const before = await exampleFolder(), t = await opened({ folder: { ...before } });
  assert.ok(lf(before['TASKS.md']).indexOf(' T-0032 ') < lf(before['TASKS.md']).indexOf(' T-0011 '), 'the Example has a Task out of ID order before T-0011');
  delTask(t, 'T-0011');
  await drained(t);
  assert.doesNotMatch(t.folder['TASKS.md'], / T-0011 /);
  t.O.undoLast();
  await drained(t);
  assert.equal(t.folder['TASKS.md'], before['TASKS.md'], 'byte for byte');
  for (const f of ['INBOX.md', 'RELATIONSHIPS.md', 'ASK-AGENT.md']) assert.equal(t.folder[f], before[f], f);
});

test('Undo of deleting an Event leaves CALENDAR.md byte for byte as it was, in the Example and out of ID order', async () => {
  let before = await exampleFolder(), t = await opened({ folder: { ...before } });
  assert.equal(t.D.model.canDelete(t.D.model.event('EV-0003')), true);
  t.O.deleteEvent('EV-0003');
  await drained(t);
  assert.doesNotMatch(t.folder['CALENDAR.md'], /EV-0003 /);
  t.O.undoLast();
  await drained(t);
  assert.equal(t.folder['CALENDAR.md'], before['CALENDAR.md'], 'byte for byte');
  before = calendarFolder({ 'CALENDAR.md': '# Calendar\n<!-- next-id: 6 -->\n\n' + EV_NEW + EV_MAIL + EV_MOVED + EV_FOCUS });
  t = await opened({ folder: { ...before } });
  t.O.deleteEvent('EV-0005');
  await drained(t);
  t.O.undoLast();
  await drained(t);
  assert.equal(t.folder['CALENDAR.md'], before['CALENDAR.md'], 'out of ID order, byte for byte');
});

test('in the Example, Undo of an answer to a Changes card puts the card back in its place, byte for byte', async () => {
  const before = await exampleFolder();
  const answers = [
    ['New person Priya', (O, l) => O.personAdd(l, false)],
    ['New person Priya', (O, l) => O.personAdd(l, true)],
    ['New person Priya', (O, l) => O.changeNo(l)],
    ['Add email', (O, l) => O.emailYes(l)],
    ['Add email', (O, l) => O.changeNo(l)],
    ['Relate T-0021', (O, l) => O.relYes(l)],
    ['Relate T-0021', (O, l) => O.changeNo(l)],
  ];
  for (const [which, answer] of answers) {
    const t = await opened({ folder: { ...before } }), cards = t.D.model.changeCards().map(c => c.line), line = cards.find(l => l.startsWith('- ' + which));
    assert.ok(line && line !== cards.at(-1), which + ' is a card, and not the last');
    answer(t.O, line);
    await drained(t);
    assert.ok(!t.D.model.changeCards().some(c => c.line === line), which + ' is answered');
    t.O.undoLast();
    await drained(t);
    assert.deepEqual(t.D.model.changeCards().map(c => c.line), cards, which + ': the cards are in their places again');
    assert.equal(t.folder['INBOX.md'], before['INBOX.md'], which + ': byte for byte');
  }
});

test('Undo of a Promote puts the Priority person Proposal it answered back in its place', async () => {
  const ex = await exampleFolder(), inbox = lf(ex['INBOX.md']), prio = inbox.match(/- Make Nell[^\n]*\n[^\n]*\n/)[0];
  const before = { ...ex, 'INBOX.md': inbox.replace(prio, '').replace('- Add email', prio + '- Add email') }, t = await opened({ folder: { ...before } });
  t.O.promotePerson('P-0015');
  await drained(t);
  assert.doesNotMatch(t.folder['INBOX.md'], /Make Nell/);
  t.O.undoLast();
  await drained(t);
  assert.equal(t.folder['INBOX.md'], before['INBOX.md'], 'byte for byte');
});

test('Undo of dismissing or accepting a Proposal puts it back in its place in the Inbox', async () => {
  const items = '- [ ] T-0007 Read the minutes {type: fyi; received-datetime: 2026-01-01 09:00; feed: x}\n  - feed-key: mail|minutes\n- [ ] T-0005 Order the bolts {type: task; received-datetime: 2026-01-01 09:00; feed: x}\n- [ ] T-0006 Call the plumber {type: task; received-datetime: 2026-01-01 09:00; feed: x}\n';
  const ch = '- Relate T-0005 and T-0001 {kind: related; feed: x; received-datetime: 2026-01-01 09:00}\n  - why: y\n', other = '- Relate T-0002 and T-0001 {kind: related; feed: x; received-datetime: 2026-01-01 09:00}\n  - why: y\n';
  const before = { ...STARTER, 'TASKS.md': STARTER['TASKS.md'].replace('next-id: 5', 'next-id: 8'), 'INBOX.md': '# Inbox\n\n' + items + '\n## Changes\n' + ch + other };
  let t = await opened({ folder: { ...before } });
  const i = t.D.model.item('T-0005'), text = t.D.core.serItem(i), st = {};
  t.O.commit(t.O.OPS.dismiss('T-0005', [], st), { toast: 'x', undo: t.O.OPS.undismiss(text, [], st) });
  await drained(t);
  assert.doesNotMatch(t.folder['INBOX.md'], /T-0005/);
  t.O.undoLast();
  await drained(t);
  assert.equal(t.folder['INBOX.md'], before['INBOX.md'], 'dismissed: byte for byte');
  t = await opened({ folder: { ...before } });
  const st2 = {};
  t.O.commit(t.O.OPS.accept('T-0005', [], st2), { toast: 'x', undo: t.O.OPS.unaccept('T-0005', [], st2) });
  await drained(t);
  t.O.undoLast();
  await drained(t);
  assert.equal(t.folder['INBOX.md'], before['INBOX.md'], 'accepted: byte for byte');
  assert.equal(t.folder['TASKS.md'], before['TASKS.md']);
});

test('when the lines either side have gone, Undo puts an Item back in ID order and a Changes line at the end', async () => {
  const before = await exampleFolder();
  let t = await opened({ folder: { ...before } });
  delTask(t, 'T-0011');
  await drained(t);
  t.folder['TASKS.md'] = lf(t.folder['TASKS.md']).replace(blockOf(t.folder['TASKS.md'], 'T-0009'), '').replace(blockOf(t.folder['TASKS.md'], 'T-0012'), '');
  t.O.undoLast();
  await drained(t);
  const order = lf(t.folder['TASKS.md']).split('\n').filter(l => /^- \[ \] /.test(l)).map(l => l.split(' ')[3]);
  assert.equal(order[order.indexOf('T-0011') + 1], 'T-0032', 'in ID order: before the first with a higher ID');
  t = await opened({ folder: { ...before } });
  t.O.deleteEvent('EV-0003');
  await drained(t);
  t.folder['CALENDAR.md'] = lf(t.folder['CALENDAR.md']).replace(blockOf(t.folder['CALENDAR.md'], 'EV-0002'), '').replace(blockOf(t.folder['CALENDAR.md'], 'EV-0004'), '');
  t.O.undoLast();
  await drained(t);
  const evs = lf(t.folder['CALENDAR.md']).split('\n').filter(l => /^- EV-/.test(l)).map(l => l.split(' ')[1]);
  assert.deepEqual(evs.slice(0, 3), ['EV-0001', 'EV-0003', 'EV-0005'], 'an Event too');
  t = await opened({ folder: { ...before } });
  const line = t.D.model.changeCards().map(c => c.line).find(l => l.startsWith('- Add email'));
  t.O.emailYes(line);
  await drained(t);
  t.folder['INBOX.md'] = lf(t.folder['INBOX.md']).replace(/- New person Priya[^\n]*\n[^\n]*\n/, '').replace(/- Relate T-0021[^\n]*\n[^\n]*\n/, '');
  t.O.undoLast();
  await drained(t);
  assert.ok(lf(t.folder['INBOX.md']).trimEnd().endsWith(lf(before['INBOX.md']).match(/- Add email[^\n]*\n[^\n]*/)[0]), 'a Changes line goes at the end');
});

// Done as the page does it: place, shared by complete and the reopen that undoes it, keeps where the Item was in each list
const doneTask = (t, id) => { const at = {}, prev = t.D.model.item(id).meta.status || ''; t.O.commit(t.O.OPS.complete(id, '2026-11-01', null, at), { toast: 'x', undo: t.O.OPS.reopen(id, prev, null, at) }); };
const reopenTask = (t, id) => { const at = {}, gone = {}, prev = t.D.model.item(id).meta['done-date']; t.O.commit(t.O.OPS.reopen(id, '', gone, at), { toast: 'x', undo: t.O.OPS.complete(id, prev, gone, at) }); };

test('in the Example, Undo of Done puts T-0011 back in its place, and Undo of Reopen puts a done Item back in its place', async () => {
  const before = await exampleFolder();
  let t = await opened({ folder: { ...before } });
  doneTask(t, 'T-0011');
  await drained(t);
  assert.doesNotMatch(t.folder['TASKS.md'], / T-0011 /);
  t.O.undoLast();
  await drained(t);
  for (const f of ['TASKS.md', 'DONE.md', 'INTERACTIONS.md']) assert.equal(t.folder[f], before[f], f + ': byte for byte');
  t = await opened({ folder: { ...before } });
  assert.ok(lf(before['DONE.md']).indexOf(' T-0006 ') < lf(before['DONE.md']).indexOf(' T-0008 '), 'T-0006 is not the last done');
  reopenTask(t, 'T-0006');
  await drained(t);
  assert.doesNotMatch(t.folder['DONE.md'], / T-0006 /);
  t.O.undoLast();
  await drained(t);
  for (const f of ['TASKS.md', 'DONE.md', 'INTERACTIONS.md']) assert.equal(t.folder[f], before[f], f + ': byte for byte');
  t = await opened({ folder: { ...before } });
  doneTask(t, 'T-0011');
  await drained(t);
  t.folder['TASKS.md'] = lf(t.folder['TASKS.md']).replace(blockOf(t.folder['TASKS.md'], 'T-0009'), '').replace(blockOf(t.folder['TASKS.md'], 'T-0012'), '');
  t.O.undoLast();
  await drained(t);
  const order = lf(t.folder['TASKS.md']).split('\n').filter(l => /^- \[ \] /.test(l)).map(l => l.split(' ')[3]);
  assert.equal(order[order.indexOf('T-0011') + 1], 'T-0032', 'when the ones either side have gone: in ID order');
});

test('in the Example, Undo of a Merge puts both Items and every change line back in their places, byte for byte', async () => {
  const ex = await exampleFolder(), rel = (a, b) => '- Relate ' + a + ' and ' + b + ' {kind: related; feed: teams-chat; received-datetime: 2026-10-29 15:05}\n  - why: y\n';
  const inbox = lf(ex['INBOX.md']).replace('- Add email', rel('T-0011', 'T-0021') + rel('T-0011', 'T-0032') + '- Add email');
  const before = { ...ex, 'INBOX.md': inbox };
  for (const [sid, did] of [['T-0032', 'T-0011'], ['T-0011', 'T-0032'], ['T-0006', 'T-0011']]) {
    const t = await opened({ folder: { ...before } }), st = {};
    t.O.commit(t.O.OPS.merge(sid, did, '2026-11-01 10:00', st), { toast: 'x', undo: t.O.OPS.unmerge(sid, did, st) });
    await drained(t);
    assert.ok(!t.D.model.item(did), did + ' is merged');
    if (sid === 'T-0032') assert.doesNotMatch(t.folder['INBOX.md'], /Relate T-0011 and T-0032/, 'a Relationship to itself goes');
    t.O.undoLast();
    await drained(t);
    for (const f of ['TASKS.md', 'DONE.md', 'INBOX.md', 'RELATIONSHIPS.md', 'INTERACTIONS.md']) assert.equal(t.folder[f], before[f], did + ' into ' + sid + ', ' + f + ': byte for byte');
  }
});

test('in the Example, Undo of Convert puts the Task back in its place, byte for byte', async () => {
  const before = await exampleFolder(), t = await opened({ folder: { ...before } });
  convert(t, 'T-0011');
  await drained(t);
  assert.match(t.folder['TASKS.md'], /T-0011 Define the scope of PRJ-/);
  t.O.undoLast();
  await drained(t);
  for (const f of ['TASKS.md', 'INBOX.md', 'RELATIONSHIPS.md']) assert.equal(t.folder[f], before[f], f + ': byte for byte');
  assert.equal(t.folder['PROJECTS.md'].replace(/next-id: \d+/, ''), before['PROJECTS.md'].replace(/next-id: \d+/, ''), 'no Project, though its ID is not used again');
});

// Clicks Undo on the toast that offers it, oldest first by k
const undoToast = (t, k) => t.O.toastUndo(t.D.model.S.toasts.filter(x => x.undo)[k].id);

test('Undo of a Merge puts two Changes lines it dropped, one after the other, back in their order', async () => {
  const ex = await exampleFolder(), rel = (a, b) => '- Relate ' + a + ' and ' + b + ' {kind: related; feed: teams-chat; received-datetime: 2026-10-29 15:05}\n  - why: y\n';
  const before = { ...ex, 'INBOX.md': lf(ex['INBOX.md']).replace('- Add email', rel('T-0011', 'T-0032') + rel('T-0032', 'T-0011') + '- Add email') };
  const t = await opened({ folder: { ...before } }), st = {};
  t.O.commit(t.O.OPS.merge('T-0032', 'T-0011', '2026-11-01 10:00', st), { toast: 'x', undo: t.O.OPS.unmerge('T-0032', 'T-0011', st) });
  await drained(t);
  assert.doesNotMatch(t.folder['INBOX.md'], /Relate T-0011 and T-0032|Relate T-0032 and T-0011/);
  t.O.undoLast();
  await drained(t);
  assert.equal(t.folder['INBOX.md'], before['INBOX.md'], 'byte for byte');
});

test('lines put back out of order, by the older Undo first, each land in their places', async () => {
  const before = await exampleFolder(), del = ['TASKS.md', 'RELATIONSHIPS.md', 'ASK-AGENT.md'], no = which => t => t.O.changeNo(t.D.model.changeCards().map(c => c.line).find(l => l.startsWith(which)));
  const cases = [
    [del, t => delTask(t, 'T-0009'), t => delTask(t, 'T-0011')],
    [del, t => delTask(t, 'T-0011'), t => delTask(t, 'T-0009')],
    [del, t => delTask(t, 'T-0011'), t => delTask(t, 'T-0009'), t => delTask(t, 'T-0007')],
    [del, t => delTask(t, 'T-0007'), t => delTask(t, 'T-0009'), t => delTask(t, 'T-0011')],
    [del, t => delTask(t, 'T-0009'), t => delTask(t, 'T-0007'), t => delTask(t, 'T-0011')],
    [['TASKS.md', 'DONE.md'], t => doneTask(t, 'T-0009'), t => doneTask(t, 'T-0011')],
    [['TASKS.md', 'DONE.md'], t => doneTask(t, 'T-0011'), t => doneTask(t, 'T-0009')],
    [['TASKS.md', 'DONE.md'], t => doneTask(t, 'T-0011'), t => doneTask(t, 'T-0009'), t => doneTask(t, 'T-0007')],
    [['CALENDAR.md', 'RELATIONSHIPS.md'], t => t.O.deleteEvent('EV-0002'), t => t.O.deleteEvent('EV-0003')],
    [['CALENDAR.md', 'RELATIONSHIPS.md'], t => t.O.deleteEvent('EV-0003'), t => t.O.deleteEvent('EV-0002')],
    [['INBOX.md'], no('- New person Priya'), no('- Add email')],
    [['INBOX.md'], no('- Add email'), no('- New person Priya')],
    [['INBOX.md'], no('- Relate T-0021'), no('- Add email'), no('- New person Priya')],
  ];
  for (const [k, [files, ...acts]] of cases.entries()) {
    const t = await opened({ folder: { ...before } });
    for (const act of acts) { act(t); await drained(t); }
    assert.equal(t.D.model.S.toasts.filter(x => x.undo).length, acts.length, 'case ' + k + ': each offers Undo');
    for (const _ of acts) { undoToast(t, 0); await drained(t); }
    for (const f of files) assert.equal(t.folder[f], before[f], f + ': byte for byte, case ' + k);
  }
});

test('in the Example, Undo of Yes to a Priority person or to a person involved puts the card back in its place, byte for byte', async () => {
  const ex = await exampleFolder(), inbox = lf(ex['INBOX.md']), prio = inbox.match(/- Make Nell[^\n]*\n[^\n]*\n/)[0];
  const inv = '- Add Nell Ashdown (P-0015) to the people involved in T-0011 {feed: teams-chat; received-datetime: 2026-10-29 15:05}\n  - why: y\n';
  const before = { ...ex, 'INBOX.md': inbox.replace(prio, '').replace('- Add email', prio + inv + '- Add email') };
  for (const [which, answer] of [['Make Nell', (O, l) => O.prioYes(l)], ['Add Nell', (O, l) => O.involvedYes(l)]]) {
    const t = await opened({ folder: { ...before } }), cards = t.D.model.changeCards().map(c => c.line), line = cards.find(l => l.startsWith('- ' + which));
    assert.ok(line && line !== cards.at(-1), which + ' is a card, and not the last');
    answer(t.O, line);
    await drained(t);
    assert.ok(!t.D.model.changeCards().some(c => c.line === line), which + ' is answered');
    t.O.undoLast();
    await drained(t);
    for (const f of ['INBOX.md', 'TASKS.md', 'FEEDS.md', 'SETTINGS.toml', 'INTERACTIONS.md']) assert.equal(t.folder[f], before[f], which + ', ' + f + ': byte for byte');
  }
});

test('Undo of a delete leaves out a Relationship whose other end has gone since', async () => {
  const prep = '- T-0001 -> EV-0005 {kind: prepares}', other = '- T-0001 ~ T-0002 {kind: related}', mtg = '- EV-0005 ~ EV-0003 {kind: related}';
  const before = calendarFolder({ 'RELATIONSHIPS.md': REL_TOP + prep + '\n' + other + '\n' + mtg + '\n' });
  let t = await opened({ folder: { ...before } }), st = {};
  const text = t.D.core.serItem(t.D.model.item('T-0001')), undoTask = t.O.OPS.undel(text, [], st);
  t.O.commit(t.O.OPS.del('T-0001', [], st), { toast: 'x', undo: undoTask });
  t.O.deleteEvent('EV-0005');
  await drained(t);
  t.O.commit(undoTask);
  await drained(t);
  assert.deepEqual(relLinesOf(t), [other], 'the Task comes back without the Meeting that has gone');
  t = await opened({ folder: { ...before } });
  const st2 = {};
  t.O.commit(t.O.OPS.delEvent('EV-0005', [], st2));
  t.O.commit(t.O.OPS.del('T-0001', [], {}));
  await drained(t);
  t.O.commit(t.O.OPS.undelEvent([], st2));
  await drained(t);
  assert.deepEqual(relLinesOf(t), [mtg], 'the Meeting comes back without the Task that has gone');
});

test('deleting the last Event made keeps its number from being used again', async () => {
  const t = await opened({ folder: calendarFolder({ 'CALENDAR.md': '# Calendar\n\n' + EV_MAIL }) });
  t.O.deleteEvent('EV-0005');
  await drained(t);
  assert.match(t.folder['CALENDAR.md'], /next-id: 6\b/);
});

test('an Event from the calendar can\'t be deleted, not even one it has only just brought in', async () => {
  const before = calendarFolder(), t = await opened({ folder: { ...before } });
  assert.equal(t.D.model.canDelete(t.D.model.event('EV-0002')), false);
  t.O.deleteEvent('EV-0002');
  await drained(t);
  assert.deepEqual(t.writes, []);
  t.folder['CALENDAR.md'] = t.folder['CALENDAR.md'].replace('projects: PRJ-0001}', 'projects: PRJ-0001; feed: outlook-calendar}');
  t.O.deleteEvent('EV-0005');
  await drained(t);
  assert.ok(onEvent(t, 'EV-0005'), 'the calendar has it now');
  assert.doesNotMatch(t.folder['IGNORED.md'] || '', /visit-1/);
  assert.deepEqual(t.S.toasts.map(x => [x.text, x.undo]), [['EV-0005 is in your calendar now, so it wasn’t deleted.', false]], 'it says so, and no longer says Deleted');
  assert.equal(t.O.undoLast(), false);
});

test('search finds Events in both files, by their title, their people and their Comments', async () => {
  const t = await opened({ folder: calendarFolder({ 'CALENDAR-ARCHIVE.md': '# Calendar archive\n\n' + EV_OLD.replace('status: scheduled', 'status: cancelled') }) }), M = t.D.model;
  const found = (q) => (M.searchAll(q).find(g => g.title === 'Events') || { items: [] }).items;
  assert.deepEqual(found('supplier review').map(x => [x.label, x.id, x.act, x.arg]), [['Supplier review', 'EV-0002', 'open', 'EV-0002']]);
  assert.match(found('supplier review')[0].sub, /^Meeting · .*2 Mar.*, 10:00$/);
  assert.match(found('kick-off')[0].sub, /^Meeting · .*2 Jan.*, 10:00 · Cancelled · Archived$/);
  assert.match(found('focus')[0].sub, /^Focus block · /);
  assert.deepEqual(found('figures').map(x => x.id), ['EV-0003']);
  assert.match(found('figures')[0].sub, /matched in comments/);
  assert.equal(M.searchAll('EV-0002')[0].title, 'Events');
  assert.deepEqual(M.searchAll('supplier review').filter(g => g.title === 'Tasks'), []);
});

test('the page has no Meeting among its Types, and an Event\'s View is the Calendar', async () => {
  const t = await opened({ folder: calendarFolder() }), M = t.D.model;
  assert.deepEqual(M.QA_TYPES, ['task', 'document', 'process', 'fyi']);
  assert.equal('meeting' in M.TYPE_WORD, false);
  assert.equal(M.parseQuick('Review meeting with Bo tomorrow 10:00').ty, 'task');
  assert.equal(M.homeView(M.event('EV-0002')), 'calendar');
  assert.equal(M.homeView(M.item('T-0001')), 'next');
});

test('people named on a Meeting and not in People are offered for it', async () => {
  const t = await opened({ folder: calendarFolder({ 'CALENDAR.md': '# Calendar\n\n' + EV_NEW.replace('Bo Example', 'Bo Example, Di Example') + EV_FOCUS.replace('acknowledged', 'people-involved: Ed Example; acknowledged'), 'CALENDAR-ARCHIVE.md': '# Calendar archive\n\n' + EV_OLD.replace('projects', 'people-involved: Flo Example; projects') }) });
  assert.deepEqual(t.D.model.unknownWhos(), [{ name: 'Di Example', n: 1 }]);
});

test('a Link names an Event by its own ID, or by the Task ID it had', () => {
  const { D, L, S } = loadLinks();
  assert.equal(L.mergedInto('T-0013'), 'EV-0001');
  assert.equal(L.mergedInto('T-0001'), null);
  S.panel = true; S.sel = 'EV-0001';
  assert.equal(L.linkItem(), 'EV-0001');
  S.sel = 'EV-0099';
  assert.equal(L.linkItem(), null);
  assert.equal(L.missingId('ev-0099'), 'EV-0099');
  const row = (q) => { const g = L.search(q); return g[0] && g[0].title === 'Link' ? g[0].items[0] : null; };
  assert.deepEqual(row('EV-0001'), { label: 'Go to EV-0001', sub: D.model.labelOf('EV-0001'), id: '', act: 'link', arg: 'EV-0001' });
  assert.equal(row('T-0013').sub, D.model.labelOf('EV-0001'));
  assert.equal(row('upcoming/EV-0001').sub, D.model.labelOf('EV-0001'));
  assert.equal(row('upcoming/EV-0099').sub, 'EV-0099 isn’t in this Data folder');
  assert.equal(row('EV-0099'), null, 'a bare ID with nothing behind it stays a search');
});

test('landing on a Link opens the Event it names, and says when a Task is now that Event', () => {
  const at = (hash) => { const t = loadInput({ hash }); t.I.land(); t.said = t.S.toasts.map(x => x.text).join('\n'); t.drawn = t.D.views.vPanel(); return t; };
  const own = at('#/EV-0001');
  assert.deepEqual([own.S.view, own.S.sel, own.said], ['calendar', 'EV-0001', '']);
  const old = at('#/T-0013');
  assert.deepEqual([old.S.view, old.S.sel], ['calendar', 'EV-0001']);
  assert.equal(old.said, 'T-0013 is now the Event EV-0001, so here’s EV-0001.');
  const inView = at('#/today/T-0013');
  assert.deepEqual([inView.S.view, inView.S.sel], ['today', 'EV-0001']);
  const gone = at('#/EV-0099');
  assert.deepEqual([gone.S.view, gone.S.sel], ['today', null]);
  assert.match(gone.said, /EV-0099 isn’t in this Data folder, so here’s Today/);
});

test('opening an Event goes to it without leaving the View, with its own place in the history', () => {
  const t = loadInput(), replaced = [];
  t.location.replace = (h) => replaced.push(h);
  t.I.goAny('EV-0001');
  assert.deepEqual([t.S.view, t.S.sel, t.S.panel], ['today', 'EV-0001', true]);
  assert.deepEqual([t.location.hash, replaced], ['#/today/EV-0001', []]);
  assert.match(t.document.title, /^Supplier review · /);
});

test('an Agent request on an Event is written, found on it and taken back', async () => {
  const before = calendarFolder(), t = await opened({ folder: { ...before } }), line = '- EV-0002 {requested-datetime: 2026-10-12 09:00}\n    Prepare an agenda';
  t.O.commit(t.O.OPS.addAsk(line), { toast: 'x', undo: t.O.OPS.removeAsk(line) });
  await drained(t);
  assert.ok(lf(t.folder['ASK-AGENT.md']).includes(line));
  assert.equal(t.D.model.asksFor('EV-0002').length, 1);
  t.O.undoLast();
  await drained(t);
  assert.equal(lf(t.folder['ASK-AGENT.md']).includes('EV-0002'), false);
  assert.equal(t.D.model.asksFor('EV-0002').length, 0);
});

// ---------------------------------------------------------------- links as it runs

// A fresh copy of links over the concerns it may use, in Node, with a small model and an address of its own. ops isn't loaded: links has no need of it.
function loadLinks(hash = '') {
  const replaced = [], location = { hash, replace(h) { location.hash = h; replaced.push(h); } };
  const load = new Function('localStorage', 'location', `${CORE}\n${readRepo('ui/files.js')}\n${readRepo('ui/model.js')}\n${readRepo('ui/links.js')}\n;return D;`);
  const D = load({ getItem: () => null, setItem() {} }, location);
  withData(D);
  return { D, L: D.links, S: D.model.S, location, replaced };
}

test('links offers its interface on D.links, and keeps the rest private', () => {
  const { D, L } = loadLinks();
  assert.deepEqual(Object.keys(D), ['core', 'files', 'model', 'links']);
  for (const n of ['LINK_VIEW', 'VIEW_LINK', 'RECORD_VIEW', 'LINK_STATE', 'TAB_LINK', 'linkQuery', 'stateOfHash', 'linkItem', 'linkNow', 'linkOfHash', 'mergedInto', 'missingId', 'syncLink', 'search', 'nav']) {
    assert.ok(n in L, n);
    assert.notEqual(L[n], undefined, n);
  }
  for (const n of ['stateKey', 'ENT_Q', 'linkValue', 'idShaped', 'linkText', 'linkResult', 'openState', 'linkTarget', 'onThisView', 'openLink', 'openView', 'land', 'go', 'select']) assert.equal(n in L, false, n);
});

test('nav holds the Link variables, and they start as a fresh page needs', () => {
  const { L } = loadLinks();
  assert.deepEqual(L.nav, { linkPush: false, hashOwn: '', landing: false, autoOpen: null, offView: null });
  assert.equal(Object.getOwnPropertyDescriptor(L, 'nav').get, undefined, 'one object, never reassigned, so it needs no accessor');
});

test('every View has one Link name, which reads back to that View', () => {
  const { L } = loadLinks();
  assert.equal(Object.keys(L.LINK_VIEW).length, 14);
  for (const name of Object.keys(L.LINK_VIEW)) assert.equal(L.VIEW_LINK[L.LINK_VIEW[name]], name);
  assert.equal(L.LINK_VIEW['next-actions'], 'next');
  assert.equal(L.VIEW_LINK.claude, 'agent');
  assert.deepEqual({ ...L.RECORD_VIEW }, { P: 'person', PRJ: 'project', SYS: 'system' });
});

test('a hash reads as its Link and its state', () => {
  const { L } = loadLinks();
  assert.equal(L.linkOfHash('#/today'), 'today');
  assert.equal(L.linkOfHash('#/next-actions/T-0001?group=kind'), 'next-actions/T-0001');
  assert.equal(L.linkOfHash(''), '');
  assert.equal(L.linkOfHash('#/%E0%A4'), '%E0%A4', 'what will not decode stays as typed');
  assert.deepEqual(L.stateOfHash('#/all-items?q=a%20%26%20b&group=type'), [['q', 'a & b'], ['group', 'type']]);
  assert.deepEqual(L.stateOfHash('#/all-items?flag'), [['flag', '']]);
  assert.deepEqual(L.stateOfHash('#/today'), []);
});

test('the Link now names the View or Record, the Item, and only state that differs from its default', () => {
  const { L, S } = loadLinks();
  assert.equal(L.linkNow(), 'today');
  assert.equal(L.linkNow('T-0001'), 'today/T-0001');
  S.view = 'project'; S.entity = 'PRJ-0001';
  assert.equal(L.linkNow(), 'PRJ-0001');
  S.view = 'all'; S.entity = null;
  assert.equal(L.linkQuery(), '');
  S.wq = 'a & b'; S.wb.group = 'type'; S.wb.sort = 'due';
  assert.equal(L.linkQuery(), '?q=a%20%26%20b&group=type&sort=due-date');
  S.tab = 'links';
  assert.equal(L.linkQuery(), '?q=a%20%26%20b&group=type&sort=due-date');
  assert.equal(L.linkQuery('T-0001'), '?q=a%20%26%20b&group=type&sort=due-date&tab=relationships');
});

test('All items opens as one list by ID, and its Link names only what differs from that', () => {
  const { L, S } = loadLinks();
  assert.deepEqual({ ...S.wb }, { group: 'none', sort: 'id', prj: '', tag: '' });
  S.view = 'all';
  assert.equal(L.linkQuery(), '');
  S.wb.group = 'urg'; S.wb.sort = 'urg'; S.wb.prj = 'PRJ-0001'; S.wb.tag = 'Lab work';
  assert.equal(L.linkQuery(), '?group=urgency&sort=urgency&project=PRJ-0001&tag=Lab%20work');
});

test('a Next actions Link carries its project and tag filters', () => {
  const { L, S } = loadLinks();
  S.view = 'next';
  assert.equal(L.linkQuery(), '');
  S.nf.prj = 'PRJ-0001'; S.nf.tag = 'Lab';
  assert.equal(L.linkQuery(), '?project=PRJ-0001&tag=Lab');
  L.LINK_STATE.next.project.set('prj-0002');
  assert.equal(S.nf.prj, 'PRJ-0002', 'an ID typed in lower case is read as the files have it');
});

test('a View state setter clears the field it fills', () => {
  const { D, L, S } = loadLinks();
  L.LINK_STATE.people.q.set('ann');
  assert.equal(S.pq, 'ann');
  assert.equal(D.model.forced.has('people-q'), true);
  assert.equal(L.LINK_STATE.projects.q, L.LINK_STATE.systems.q, 'Projects and Systems share one key');
});

test('the Link names an Item the User opened, not one the Inbox opened by itself', () => {
  const { L, S } = loadLinks();
  assert.equal(L.linkItem(), null);
  S.panel = true; S.sel = 'T-0001';
  assert.equal(L.linkItem(), 'T-0001');
  L.nav.autoOpen = 'T-0001';
  assert.equal(L.linkItem(), null);
  L.nav.autoOpen = null; S.sel = 'P-0001';
  assert.equal(L.linkItem(), null);
  S.sel = 'T-9999';
  assert.equal(L.linkItem(), null);
});

test('syncLink replaces the hash it wrote last, or adds history when asked', () => {
  const t = loadLinks('#/today');
  t.L.nav.hashOwn = '#/today';
  t.S.view = 'inbox';
  t.L.syncLink();
  assert.deepEqual(t.replaced, ['#/inbox']);
  assert.equal(t.L.nav.hashOwn, '#/inbox');
  t.S.view = 'fyi'; t.L.nav.linkPush = true;
  t.L.syncLink();
  assert.deepEqual(t.replaced, ['#/inbox'], 'not replaced');
  assert.equal(t.location.hash, '#/fyi');
  assert.equal(t.L.nav.hashOwn, '#/fyi');
  assert.equal(t.L.nav.linkPush, false);
});

test('syncLink leaves alone a hash the page didn\'t write', () => {
  const t = loadLinks('#/fyi');
  t.L.nav.hashOwn = '#/today'; t.L.nav.linkPush = true;
  t.L.syncLink();
  assert.equal(t.location.hash, '#/fyi');
  assert.deepEqual(t.replaced, []);
  assert.equal(t.L.nav.hashOwn, '#/today', 'land takes that hash as its own');
  assert.equal(t.L.nav.linkPush, true);
});

test('syncLink writes nothing when the hash is right already', () => {
  const t = loadLinks('#/today');
  t.L.nav.hashOwn = '#/today';
  t.L.syncLink();
  assert.deepEqual(t.replaced, []);
});

test('an ID that was merged is found by its Comment', () => {
  const { D, L } = loadLinks();
  assert.equal(L.mergedInto('T-0009'), null);
  const parse = new Function(`${CORE}\n;return parse;`)();
  D.model.S.m.tasks = parse('# Tasks\n\n- [ ] T-0001 Order the widgets {type: task}\n  - comment: {added-datetime: 2026-01-01 09:00; author: user}\n    Merged T-0009 into this.\n');
  assert.equal(L.mergedInto('T-0009'), 'T-0001');
});

test('missingId names an ID, typed or in a whole address, and nothing else', () => {
  const { L } = loadLinks();
  assert.equal(L.missingId('t-0009'), 'T-0009');
  assert.equal(L.missingId('http://127.0.0.1:4790/#/PRJ-0009'), 'PRJ-0009');
  assert.equal(L.missingId('widgets'), null);
  assert.equal(L.missingId('today/T-0009'), null);
});

test('search adds the Link row to searchAll, and adds nothing when the text is no Link', () => {
  const { D, L } = loadLinks();
  assert.deepEqual(L.search('widgets'), D.model.searchAll('widgets'));
  const row = (q) => { const g = L.search(q); return g[0] && g[0].title === 'Link' ? g[0].items[0] : null; };
  assert.deepEqual(row('inbox'), { label: 'Go to inbox', sub: 'View', id: '', act: 'link', arg: 'inbox' });
  assert.deepEqual(row('http://127.0.0.1:4790/#/PRJ-0001'), { label: 'Go to PRJ-0001', sub: 'Widgets', id: '', act: 'link', arg: 'PRJ-0001' });
  assert.equal(row('T-0001').sub, D.model.labelOf('T-0001'));
  assert.equal(row('today/T-0009').sub, 'T-0009 isn’t in this Data folder');
  assert.equal(row('T-0009'), null, 'a bare ID with nothing behind it stays a search');
  assert.equal(row('a/b/c'), null);
  assert.equal(row('nowhere'), null);
});

// ---------------------------------------------------------------- views as they run

// A fresh copy of the views over what they read, in Node, with no ops, window or document. Only links reads the address.
function loadViews() {
  const location = { hash: '', replace(h) { location.hash = h; } };
  const load = new Function('localStorage', 'location', `${CORE}\n${readRepo('ui/files.js')}\n${readRepo('ui/model.js')}\n${readRepo('ui/links.js')}\n${VIEW_FILES.map(readRepo).join('\n')}\n;return D;`);
  const D = load({ getItem: () => null, setItem() {} }, location);
  withData(D);
  D.model.S.ready = true;
  D.model.S.width = 1600;
  D.model.S.eq = ''; // going to a View sets it
  return { D, V: D.views, S: D.model.S };
}
const stateNow = (S) => JSON.stringify(S, (k, v) => (v instanceof Set ? [...v] : v));

test('views offers what the page and the steps use on D.views, and keeps the rest private', () => {
  const { D, V } = loadViews();
  assert.deepEqual(Object.keys(D), ['core', 'files', 'model', 'links', 'views']);
  for (const n of ['page', 'viewFor', 'esc', 'mergeCands', 'linkCands']) assert.equal(typeof V[n], 'function', n);
  for (const n of ['vApp', 'vMain', 'vGate', 'saveState', 'vBanner', 'vFolderForm', 'vClaudeTab', 'panelEnt']) assert.equal(n in V, false, n);
});

test('page() draws the app when the folder is read, and the gate when it isn\'t', () => {
  const { V, S } = loadViews();
  assert.match(V.page(), /data-k="app"/);
  S.ready = false;
  S.gate = { mode: 'pick', msg: '' };
  assert.match(V.page(), /data-k="gate"/);
  S.ready = true;
  S.m = null;
  assert.match(V.page(), /data-k="gate"/);
});

test('the gate for a folder too old to Upgrade names its Format, or that none is recorded, and Release v0.4.0.11', () => {
  const { V, S } = loadViews();
  S.ready = false;
  S.folder = 'Acme';
  const url = 'https://github.com/StormSleeper/discerny-app/releases/tag/v0.4.0.11';
  const tail = ', older than the oldest Format this version of Discerny can upgrade (0.4.0.2). Upgrade it with Release v0.4.0.11 first, from <a href="' + url + '" target="_blank" rel="noopener noreferrer">' + url + '</a>, then with this version. Then reload this page.';
  S.gate = { mode: 'fmtunsupported', msg: '', format: '0.3.0.8' };
  assert.match(V.page(), /<h1 id="gate-h">This folder is too old for this Discerny<\/h1>/);
  assert.ok(V.page().includes('<p>“Acme” is in Format 0.3.0.8' + tail + '</p>'), V.page());
  S.gate = { mode: 'fmtunsupported', msg: '', format: '' };
  assert.ok(V.page().includes('<p>“Acme” records no Format in DISCERNY.md' + tail + '</p>'), V.page());
  S.folder = 'A & <b>';
  assert.ok(V.page().includes('<p>“A &amp; &lt;b&gt;” records no Format in DISCERNY.md' + tail + '</p>'), V.page());
  S.folder = 'Acme';
  S.gate = { mode: 'fmtold', msg: '', format: '0.4.0.3' };
  assert.match(V.page(), /“Acme” is in Format 0\.4\.0\.3, older than the Format \d+\.\d+\.\d+\.\d+ this version of Discerny reads and writes\. Ask your agent/);
  assert.doesNotMatch(V.page(), /<a href/);
});

test('the gate for a DISCERNY.md whose format line can\'t be read shows the form it should take and says to fix it, not to upgrade', () => {
  const { V, S } = loadViews();
  S.ready = false;
  S.folder = 'Acme';
  S.gate = { mode: 'fmtunreadable', msg: '', format: '' };
  assert.match(V.page(), /<h1 id="gate-h">This folder’s Format can’t be read<\/h1>/);
  assert.ok(V.page().includes('<p>The format line in DISCERNY.md in “Acme” can’t be read. It should take the form &lt;!-- format: &lt;version&gt; --&gt;, with the folder’s Format version in place of &lt;version&gt;. Fix that line in DISCERNY.md, then reload this page. Don’t upgrade the folder: an upgrade can’t tell which Format it is in.</p>'), V.page());
  assert.doesNotMatch(V.page(), /v0\.4\.0\.11|upgrade my Discerny folder/);
});

test('the page offers the User\'s own types wherever it offers a type, and keeps one it doesn\'t know', () => {
  const { D, V, S } = loadViews();
  D.model.setSettings(D.core.readSettings('[lists]\nproject-types = "programme"\nsystem-types = "database"\n'));
  S.m.systems = D.core.eParse('# Systems\n\n- Press {id: SYS-0009; type: platform; status: live}\n');
  S.ver++;
  const offered = (id) => {
    const select = new RegExp('<select id="' + id + '"[^]*?</select>').exec(V.page());
    assert.ok(select, id);
    return [...select[0].matchAll(/<option value="([^"]*)"/g)].map(m => m[1]);
  };
  for (const [kind, view, rec, extra] of [['PRJ', 'projects', 'PRJ-0001', 'programme'], ['SYS', 'systems', 'SYS-0009', 'database']]) {
    S.view = view; S.adding = kind; S.sel = null; S.panel = false;
    assert.equal(offered('add-type').at(-1), extra, 'adding a ' + kind);
    S.adding = null; S.sel = rec; S.panel = true; S.tab = 'details';
    const e = D.model.entById(rec);
    e.meta.type = extra;
    assert.equal(offered('ef-type').at(-1), extra, rec);
    e.meta.type = 'Something Else';
    assert.deepEqual(offered('ef-type').slice(-2), [extra, 'Something Else'], rec);
    assert.match(V.page(), /<option value="Something Else" selected/);
  }
});

test('the Side panel offers Convert to Deliverable on an open Item and a Proposal, but not a done Item', () => {
  const { D, V, S } = loadViews();
  const offers = (id) => { S.sel = id; S.panel = true; S.tab = 'details'; const p = V.page(); assert.match(p, /id="f-title"/, id); return p.includes('data-act="convert" data-id="' + id + '"'); };
  S.view = 'all';
  assert.equal(offers('T-0001'), true);
  assert.equal(offers('T-0002'), true);

  S.m.done = D.core.parse('# Done\n\n- [x] T-0009 Sent {type: task; done-date: 2026-01-01}\n');
  S.ver++;
  assert.equal(offers('T-0009'), false);
});

test('the Inbox asks whether someone is involved in an open Item, and the Side panel asks it on a Proposal', () => {
  const { V, S, D } = loadViews();
  S.view = 'inbox';
  const page = V.page();
  assert.match(page, /Is Ann Example involved in T-0001\?/);
  assert.match(page, /data-act="involved-yes"/);
  D.model.S.m.inbox = D.core.parse('# Inbox\n\n- [ ] T-0002 A proposal {received-datetime: 2026-01-01 09:00}\n\n## Changes\n- Add Ann Example (P-0001) to the people involved in T-0002 {feed: x; received-datetime: 2026-01-01 09:00}\n');
  S.ver++;
  S.sel = 'T-0002'; S.panel = true; S.tab = 'details';
  assert.match(V.page(), /Involves <button[^>]*data-id="P-0001"/);
});

// The Side panel's Details tab for an ID, as drawn
const panelFor = (V, S, id) => { S.sel = id; S.panel = true; S.tab = 'details'; S.ver++; const p = V.page(); return p.slice(p.indexOf('data-k="panel"')); };

test('the Side panel shows a Task\'s due date or time that isn\'t real as its text with a note, beside the other part', () => {
  const { V, S, D } = loadViews();
  D.model.S.m.tasks = D.core.parse('# Tasks\n\n<!-- next-id: 9 -->\n- [ ] T-0001 Bad day {type: task; due-date: 2026-02-30; due-time: 10:00}\n- [ ] T-0003 Bad hour {type: task; due-date: 2026-03-02; due-time: 25:00}\n- [ ] T-0004 Bad both {type: task; due-date: next week; due-time: 9am}\n- [ ] T-0005 Fine {type: task; due-date: 2026-03-02; due-time: 10:00}\n');
  let p = panelFor(V, S, 'T-0001');
  assert.match(p, /not a date: 2026-02-30/);
  assert.match(p, /id="f-time"[^>]*value="10:00"/, 'the time beside it');
  assert.match(p, /id="f-due"[^>]*value=""/, 'the date field is empty, not the text a date field can\'t take');
  assert.doesNotMatch(p, /No due date/);
  p = panelFor(V, S, 'T-0003');
  assert.match(p, /not a time: 25:00/);
  assert.match(p, /id="f-due"[^>]*value="2026-03-02"/);
  assert.match(p, /id="f-time"[^>]*value=""/);
  p = panelFor(V, S, 'T-0004');
  assert.match(p, /not a date: next week/);
  assert.match(p, /not a time: 9am/);
  p = panelFor(V, S, 'T-0005');
  assert.doesNotMatch(p, /not a (date|time)/);
});

test('the Side panel notes every other date and time that isn\'t real: received, done, an Event\'s start and end, a Person\'s, and a Comment\'s', () => {
  const { V, S, D } = loadViews();
  const m = D.model.S.m;
  m.tasks = D.core.parse('# Tasks\n\n<!-- next-id: 9 -->\n- [ ] T-0001 Got late {type: task; received-datetime: 2026-03-02 25:00}\n  - comment: {added-datetime: 2026-02-30 09:00; author: user}\n    Odd stamp\n- [ ] T-0003 Got on no day {type: task; received-date: 2026-02-30}\n');
  m.done = D.core.parse('# Done\n\n- [x] T-0004 Done on no day {type: task; done-date: 2026-02-30}\n');
  m.calendar = D.core.evParse('# Calendar\n\n- EV-0001 No day {kind: meeting; start-datetime: 2026-02-30 10:00; end-datetime: 2026-02-30 11:00; status: scheduled}\n- EV-0002 No hour {kind: focus; start-datetime: 2026-03-02 25:00; status: scheduled}\n- EV-0003 Bad end {kind: focus; start-datetime: 2026-03-02 10:00; end-datetime: 2026-03-02 26:00; status: scheduled}\n- EV-0004 All day on no day {kind: personal; start-date: 2026-02-30}\n');
  m.people = D.core.pParse('# People\n\n## Us\n- Ann Example {id: P-0001; checked-date: 2026-02-30}\n  - history: {changed-date: 2026-13-01; changed: title}\n    Buyer → Lead buyer\n');
  assert.match(panelFor(V, S, 'T-0001'), /not a time: 2026-03-02 25:00/, 'Assigned');
  assert.match(panelFor(V, S, 'T-0001'), /not a date: 2026-02-30 09:00/, 'the Comment\'s stamp');
  assert.match(panelFor(V, S, 'T-0003'), /not a date: 2026-02-30/, 'Assigned, by its date alone');
  assert.match(panelFor(V, S, 'T-0004'), /not a date: 2026-02-30/, 'Done on');
  assert.match(panelFor(V, S, 'EV-0001'), /not a date: 2026-02-30 10:00/, 'an Event\'s start');
  assert.match(panelFor(V, S, 'EV-0002'), /not a time: 2026-03-02 25:00/);
  const end = panelFor(V, S, 'EV-0003');
  assert.match(end, /not a time: 2026-03-02 26:00/, 'an Event\'s end');
  assert.doesNotMatch(end, /not a (date|time): 2026-03-02 10:00/, 'its real start shows as usual');
  assert.match(panelFor(V, S, 'EV-0004'), /not a date: 2026-02-30/);
  const p = panelFor(V, S, 'P-0001');
  assert.match(p, /Last checked[\s\S]*not a date: 2026-02-30/, 'a Person\'s last checked');
  assert.match(p, /not a date: 2026-13-01/, 'a history line\'s date');
});

test('a Person\'s page lists every Item that names them, waiting on them or not', () => {
  const { V, S, D } = loadViews();
  D.model.S.m.tasks = D.core.parse('# Tasks\n\n<!-- next-id: 9 -->\n- [ ] T-0001 One {type: task; raised-by: Ann Example}\n- [ ] T-0002 Two {type: task; people-involved: Cy, Ann Example}\n- [ ] T-0003 Three {type: task; waiting-on: Ann Example; status: waiting}\n- [ ] T-0004 Four {type: task; raised-by: Ann Example; waiting-on: Cy; status: waiting}\n- [ ] T-0005 Five {type: task; raised-by: Cy}\n');
  S.ver++;
  S.view = 'person'; S.entity = 'P-0001';
  const page = V.page(), sec = (a, b) => page.slice(page.indexOf(a), b ? page.indexOf(b) : undefined);
  const rows = (h) => [...new Set([...h.matchAll(/data-row="(T-\d+)"/g)].map(m => m[1]))].sort();
  assert.deepEqual(rows(sec('Open with Ann', 'Waiting on Ann')), ['T-0001', 'T-0002', 'T-0004']);
  assert.deepEqual(rows(sec('Waiting on Ann')), ['T-0003']);
  assert.match(page, /waiting on Cy/);
});

test('every View draws from state alone, and drawing changes nothing', () => {
  const { V, S } = loadViews();
  const pages = [['today'], ['inbox'], ['next'], ['waiting'], ['upcoming'], ['calendar'], ['fyi'], ['all'], ['done'], ['projects'], ['systems'], ['people'], ['project', 'PRJ-0001'], ['system', 'SYS-0009'], ['person', 'P-0001'], ['review'], ['claude']];
  for (const [view, entity] of pages) {
    S.view = view;
    S.entity = entity || null;
    const before = stateNow(S);
    assert.match(V.page(), /data-k="main"/, view);
    assert.equal(stateNow(S), before, view);
  }
  S.view = 'today';
  S.entity = null;
  for (const dialog of ['palette', 'keys']) {
    S.dialog = dialog;
    const before = stateNow(S);
    assert.match(V.page(), /dlg-scrim/, dialog);
    assert.equal(stateNow(S), before, dialog);
  }
  S.dialog = null;
  for (const id of ['T-0001', 'T-0002', 'P-0001', 'PRJ-0001']) {
    S.sel = id;
    S.panel = true;
    const before = stateNow(S);
    assert.match(V.page(), /class="panel/, id);
    assert.equal(stateNow(S), before, id);
  }
});

// The views over open Items in a project, a project under it, and one apart, to filter.
function loadLists() {
  const t = loadViews();
  const { parse, eParse } = new Function(`${CORE}\n;return { parse, eParse };`)();
  t.S.m.tasks = parse('# Tasks\n\n<!-- next-id: 9 -->\n' + [
    '- [ ] T-0001 Order the widgets {type: task; urgency: later; projects: PRJ-0001; tags: Lab}',
    '- [ ] T-0002 Read the widget spec {type: document; urgency: today; projects: PRJ-0002}',
    '- [ ] T-0003 Run the fire drill {type: process; urgency: this week; projects: PRJ-0003; tags: Lab}',
    '- [ ] T-0004 The supplier has moved {type: fyi; due-date: 2030-01-01}',
    '- [ ] T-0005 Office closed {type: fyi; tags: Lab}',
    '- [ ] T-0006 Paint the widgets {projects: PRJ-0001; tags: Lab; dependencies: T-0001}',
  ].join('\n') + '\n');
  t.S.m.projects = eParse('# Projects\n\n- Widgets {id: PRJ-0001; type: project; status: active}\n- Specs {id: PRJ-0002; type: workstream; status: active; parent: PRJ-0001}\n- Safety {id: PRJ-0003; type: project; status: active}\n');
  t.S.ver++;
  const body = (view) => { t.S.view = view; return t.V.viewFor().body; };
  return { ...t, body, rows: (view) => [...body(view).matchAll(/data-row="(T-\d+)"/g)].map(m => m[1]) };
}

test('every row shows an icon for its Item\'s type before the title, labelled with the type\'s name', () => {
  const { body } = loadLists();
  const types = Object.fromEntries([...body('all').matchAll(/data-act="open" data-id="(T-\d+)"><span class="ty" role="img" aria-label="([^"]+)" title="([^"]+)"><svg/g)].map(m => [m[1], [m[2], m[3]]]));
  const twice = (w) => [w, w];
  assert.deepEqual(types, { 'T-0001': twice('Task'), 'T-0002': twice('Document'), 'T-0003': twice('Process'), 'T-0004': twice('FYI'), 'T-0005': twice('FYI'), 'T-0006': twice('Task') });
});

test('each type has an icon of its own', () => {
  const { body } = loadLists();
  const icons = new Map([...body('all').matchAll(/class="ty" role="img" aria-label="([^"]+)"[^>]*>(<svg.*?<\/svg>)/g)].map(m => [m[1], m[2]]));
  assert.equal(icons.size, 4);
  assert.equal(new Set(icons.values()).size, 4);
  for (const svg of icons.values()) assert.match(svg, /<(path|rect|circle)/);
});

test('a row under New comments shows its type too', () => {
  const { V, S } = loadViews();
  S.view = 'inbox';
  assert.match(V.viewFor().body, /data-k="ack-T-0001".*?<span class="ty" role="img" aria-label="Task"/);
});

test('All items starts as one list, sorted by ID', () => {
  const { body, rows } = loadLists();
  assert.deepEqual(rows('all'), ['T-0001', 'T-0002', 'T-0003', 'T-0004', 'T-0005', 'T-0006']);
  assert.equal(body('all').split('class="rows"').length - 1, 1);
  assert.match(body('all'), /<option value="id" selected>Sort: ID<\/option>/);
});

test('All items filters by project, with the projects under it, and by tag, in a search of the Inbox and Done too', () => {
  const { S, body, rows } = loadLists();
  S.wb.prj = 'PRJ-0001';
  assert.deepEqual(rows('all'), ['T-0001', 'T-0002', 'T-0006']);
  assert.match(body('all'), /<option value="PRJ-0002">Widgets › Specs<\/option>/);
  S.wb.tag = 'Lab';
  assert.deepEqual(rows('all'), ['T-0001', 'T-0006']);
  S.wb.tag = ''; S.wq = 'proposal';
  assert.deepEqual(rows('all'), []);
  S.wb.prj = '';
  assert.deepEqual(rows('all'), ['T-0002'], 'the Proposal, in no project');
});

test('Next actions filters by project and tag, however it is grouped, blocked Items included', () => {
  const { S, body, rows } = loadLists();
  for (const g of ['project', 'kind', 'none']) {
    S.group = g; S.nf.prj = ''; S.nf.tag = '';
    assert.deepEqual(rows('next').sort(), ['T-0001', 'T-0002', 'T-0003', 'T-0006'], g);
    S.nf.prj = 'PRJ-0001';
    assert.deepEqual(rows('next').sort(), ['T-0001', 'T-0002', 'T-0006'], g);
    S.nf.tag = 'Lab';
    assert.deepEqual(rows('next').sort(), ['T-0001', 'T-0006'], g);
    S.nf.prj = 'PRJ-0002';
    assert.deepEqual(rows('next'), [], g);
    assert.match(body('next'), /Nothing matches\./, g);
  }
});

test('a filter for a project or tag the folder no longer has still shows, so it can be cleared', () => {
  const { S, body } = loadLists();
  S.nf.prj = 'PRJ-0099'; S.nf.tag = 'Gone';
  assert.match(body('next'), /<option value="PRJ-0099" selected>PRJ-0099<\/option>/);
  assert.match(body('next'), /<option value="Gone" selected>#Gone<\/option>/);
});

// ---------------------------------------------------------------- render as it runs

// A fresh copy of render over the views, in Node, with a small stand-in for the document. Frames wait in `frames` until a test lets one fall.
function loadRender() {
  const frames = [], errors = [], focused = [], template = { innerHTML: null, content: { childNodes: [] } }, found = {};
  const root = { nodeType: 1, firstChild: null };
  const document = { activeElement: null, body: {}, getElementById: () => root, createElement: () => template, querySelector: (sel) => found[sel] || null, querySelectorAll: (sel) => found[sel + ' all'] || [], contains: () => true };
  const element = (sel) => { found[sel] = { focus() { focused.push(sel); } }; };
  const location = { hash: '', replace() {} };
  const load = new Function('localStorage', 'location', 'document', 'window', 'requestAnimationFrame', 'console', `${CORE}\n${readRepo('ui/files.js')}\n${readRepo('ui/model.js')}\n${readRepo('ui/links.js')}\n${VIEW_FILES.map(readRepo).join('\n')}\n${readRepo('ui/render.js')}\n;return D;`);
  const window = { innerWidth: 1234 };
  const D = load({ getItem: () => null, setItem() {} }, location, document, window, (f) => { frames.push(f); return frames.length; }, { error(e) { errors.push(e); } });
  const after = [];
  D.files.install('afterDraw', () => { after.push(D.model.S.focusSel); });
  return { D, R: D.render, S: D.model.S, frames, template, after, element, found, focused, errors, document, window };
}

test('every draw gives the main column room under its end as tall as the toasts stand, so its last row can scroll clear of them', () => {
  const { R, document, window, found } = loadRender(), props = {};
  window.innerHeight = 900;
  document.documentElement = { style: { setProperty: (k, v) => { props[k] = v; } } };
  found['.toasts'] = { getBoundingClientRect: () => ({ top: 722, bottom: 782 }) };
  R.renderNow();
  assert.equal(props['--toast-room'], '190px', 'the toasts\' height from the window\'s foot, and 12px');
  found['.toasts'] = { getBoundingClientRect: () => ({ top: 0, bottom: 0 }) };
  R.renderNow();
  assert.equal(props['--toast-room'], '0px', 'and none once they have gone');
  assert.doesNotMatch(readRepo('ui/input.js'), /--toast-room/, 'input sets no layout');
});

test('render offers its interface on D.render, and keeps the morph private', () => {
  const { D, R } = loadRender();
  assert.deepEqual(Object.keys(D), ['core', 'files', 'model', 'links', 'views', 'render']);
  for (const n of ['render', 'renderNow', 'focusLater', 'measure', 'fit']) assert.equal(typeof R[n], 'function', n);
  assert.equal(R.renderQ, false);
  for (const n of ['morphChildren', 'morphNode', 'morphAttrs', 'keyOf', 'sameNode', 'afterRender']) assert.equal(n in R, false, n);
});

test('renderQ reads live, and says a frame is queued until it falls', () => {
  const { R, frames } = loadRender();
  R.render();
  assert.equal(R.renderQ, true);
  R.render();
  assert.equal(frames.length, 1, 'one frame, however many ask');
  frames[0]();
  assert.equal(R.renderQ, false);
  assert.throws(() => { 'use strict'; R.renderQ = true; }, TypeError);
});

test('render installs redraw, which queues a frame', () => {
  const { D, R, frames } = loadRender();
  D.files.fire('redraw');
  assert.equal(frames.length, 1);
  assert.equal(R.renderQ, true);
  assert.throws(() => D.files.install('redraw', () => {}), /bad hook install: redraw/);
});

test('a frame measures, draws page(), keeps S.focusSel and then fires afterDraw', () => {
  const { D, R, S, template, after, element, focused } = loadRender();
  element('#x');
  S.focusSel = '#x';
  D.model.forced.add('a');
  R.renderNow();
  assert.equal(S.width, 1234);
  assert.equal(template.innerHTML, D.views.page());
  assert.equal(D.model.forced.size, 0);
  assert.deepEqual(focused, ['#x']);
  assert.deepEqual(after, [null], 'afterDraw comes once, after the focus');
});

test('a View that throws is told on the page, and afterDraw still fires', () => {
  const { D, R, template, after, errors } = loadRender();
  D.views.page = () => { throw new Error('boom'); };
  R.renderNow();
  assert.match(template.innerHTML, /Something went wrong drawing the page/);
  assert.match(template.innerHTML, /boom/);
  assert.equal(errors.length, 1);
  assert.equal(after.length, 1);
});

test('focusLater moves focus at once when it can, or draws so that it can', () => {
  const { R, S, frames, element, focused, template } = loadRender();
  R.focusLater('#gone');
  assert.equal(frames.length, 0, 'drawn now, not queued');
  assert.notEqual(template.innerHTML, null);
  assert.equal(S.focusSel, null);
  element('#x');
  R.focusLater('#x');
  assert.deepEqual(focused, ['#x']);
  assert.equal(S.focusSel, '#x', 'kept for the frame');
  assert.equal(frames.length, 1);
});

// A box that grows to fit its text, as fit reads one: its copy, measured hidden beside it, says how tall the text is.
function fitBox(value, scrollHeight) {
  const side = { added: [], removed: [] };
  const copy = { style: {}, value: null, removeAttribute(a) { this.gone = a; }, get scrollHeight() { return this.value === value ? scrollHeight : 0; } };
  const el = { value, offsetWidth: 300, offsetHeight: 62, clientHeight: 60, style: {}, nextSibling: 'next', cloneNode: (deep) => { side.deep = deep; return copy; },
    parentNode: { insertBefore(c, ref) { side.added.push([c, ref]); }, removeChild(c) { side.removed.push(c); } } };
  return { el, copy, side };
}

test('fit sets a box as tall as its text and its border, measured on a hidden copy beside it that it then takes away', () => {
  const { R } = loadRender();
  const { el, copy, side } = fitBox('a long title', 120);
  R.fit(el);
  assert.equal(el.style.height, '122px');
  assert.equal(side.deep, false);
  assert.equal(copy.gone, 'id', 'the copy never shares the box\'s id');
  assert.match(copy.style.cssText, /visibility:hidden/);
  assert.match(copy.style.cssText, /width:300px/);
  assert.deepEqual(side.added, [[copy, 'next']]);
  assert.deepEqual(side.removed, [copy]);
});

test('fit leaves a box that has no width yet as it is, as a copy measured at no width would set it far too tall', () => {
  const { R } = loadRender();
  const { el, side } = fitBox('a long title', 900);
  el.offsetWidth = 0;
  R.fit(el);
  assert.equal(el.style.height, undefined);
  assert.deepEqual(side.added, []);
});

test('a frame fits every box that grows to fit its text, after the morph', () => {
  const { R, found } = loadRender();
  const a = fitBox('one', 40), b = fitBox('two lines', 80);
  found['textarea.fit all'] = [a.el, b.el];
  R.renderNow();
  assert.deepEqual([a.el.style.height, b.el.style.height], ['42px', '82px']);
});

// ---------------------------------------------------------------- input as it runs

// A fresh copy of input over every concern before it, in Node, with a small stand-in for the document. rows are the rows on the page, in order:
// an ID for an ordinary row, keyed r-<ID>, or { k, row } for any other; els are what a selector finds.
function loadInput({ hash = '', rows = ['T-0001'], picker = null, store = {}, fetch = null, protocol = 'http:' } = {}) {
  const frames = [], focused = [], scrolled = [], els = {}, timers = [], intervals = [], listeners = [], handlers = {};
  const listen = (name, fn) => { listeners.push(name); handlers[name] = fn; };
  const template = { innerHTML: null, content: { childNodes: [] } }, root = { nodeType: 1, firstChild: null };
  const element = (sel, more = {}) => { els[sel] = { focus() { focused.push(sel); }, scrollIntoView() { scrolled.push(sel); }, ...more }; return els[sel]; };
  const location = { hash, protocol, reloaded: 0, replace(h) { location.hash = h; }, reload() { location.reloaded++; } };
  const document = {
    activeElement: null, body: {}, title: '', hidden: false,
    documentElement: { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; } },
    getElementById: (id) => (id === 'app' ? root : els['#' + id] || null), createElement: () => template,
    querySelector: (sel) => els[sel] || null, querySelectorAll: (sel) => (sel === 'textarea.fit' ? [] : rows).map(r => (typeof r === 'string' ? { k: 'r-' + r, row: r } : r)).map(r => ({ getAttribute: (a) => (a === 'data-k' ? r.k : r.row) })), contains: () => true,
    addEventListener: listen,
  };
  const window = { innerWidth: 1600, addEventListener: listen };
  if (picker) window.showDirectoryPicker = picker;
  const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
  const themes = [];
  const load = new Function('localStorage', 'location', 'document', 'window', 'requestAnimationFrame', 'console', 'setTimeout', 'clearTimeout', 'setInterval', 'navigator', 'setThemeColor', 'fetch',
    `${CORE}\n${SCRIPTS.filter(f => f !== 'ui/core.js' && f !== 'ui/main.js').map(readRepo).join('\n')}\n;return D;`);
  const D = load(localStorage, location, document, window, (f) => { frames.push(f); return frames.length; }, { error() {} }, (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, () => {}, (fn, ms) => { intervals.push({ fn, ms }); }, {}, (t) => themes.push(t), fetch);
  withData(D);
  const S = D.model.S;
  S.ready = true; S.width = 1600; S.eq = ''; S.view = 'today';
  return { D, I: D.input, S, location, document, window, frames, focused, scrolled, element, store, themes, timers, intervals, listeners, handlers };
}
// A key press, as onKey reads one.
const keyOn = (key, target, more = {}) => { const ev = { key, target: target || { tagName: 'BODY', closest: () => null, getAttribute: () => null }, defaultPrevented: false, preventDefault() { ev.defaultPrevented = true; }, stopPropagation() {}, ...more }; return ev; };
// A click or field element, as the handlers read one.
const elWith = (attrs = {}, more = {}) => ({ getAttribute: (k) => (k in attrs ? attrs[k] : null), closest: () => null, ...more });

test('input offers what start-up and the steps use on D.input, and keeps the rest private', () => {
  const { D, I } = loadInput();
  assert.deepEqual(Object.keys(D), ['core', 'files', 'model', 'ops', 'links', 'views', 'render', 'input']);
  for (const n of ['ACT', 'CH', 'IN', 'SUB']) assert.equal(typeof I[n], 'object', n);
  for (const n of ['onKey', 'onBeforeInput', 'onFocusOut', 'land', 'openFolder', 'go', 'goAny', 'select', 'closePanel', 'toggleDone', 'accept', 'dismiss', 'mergeItems', 'deleteTask', 'addQuick', 'addCommentFrom', 'addLink']) assert.equal(typeof I[n], 'function', n);
  for (const n of ['KD', 'GO_KEYS', 'rowIds', 'neighbour', 'moveCursor', 'targetId', 'did', 'dvv', 'poll', 'regainAccess', 'retrySave', 'setWb', 'openState', 'openLink', 'copyText', 'addPrjFrom', 'addTagFrom', 'pickFolder', 'changeFolder', 'regrant', 'startTimers', 'loadFolderSugs']) assert.equal(n in I, false, n);
});

test('typing in a box that grows to fit its text fits it', () => {
  const { D, I } = loadInput();
  const seen = [];
  D.render.fit = (el) => seen.push(el);
  const el = elWith({ 'data-in': 'fit' });
  I.IN.fit(el);
  assert.deepEqual(seen, [el]);
});

test('input installs afterDraw, and only once', () => {
  const { D } = loadInput();
  assert.throws(() => D.files.install('afterDraw', () => {}), /bad hook install: afterDraw/);
});

test('afterDraw scrolls to the row asked for, clears an Item now on the View, keeps the Link and sets the title', () => {
  const { D, S, document, element, scrolled, location } = loadInput();
  element('.main [data-k="r-T-0001"]');
  element('#page-title', { textContent: 'Today' });
  element('.main [data-row="T-0001"], .main [data-k="ack-T-0001"]');
  S.scrollRow = 'r-T-0001';
  D.links.nav.offView = 'T-0001';
  D.links.nav.hashOwn = location.hash;
  D.files.fire('afterDraw');
  assert.deepEqual(scrolled, ['.main [data-k="r-T-0001"]']);
  assert.equal(S.scrollRow, null);
  assert.equal(D.links.nav.offView, null);
  assert.equal(location.hash, '#/today');
  assert.match(document.title, /^Today · Discerny \(\d+ in inbox\)$/);
});

test('afterDraw before the folder is read leaves the Link alone', () => {
  const { D, S, document, location } = loadInput({ hash: '#/inbox' });
  S.ready = false;
  D.files.fire('afterDraw');
  assert.equal(location.hash, '#/inbox');
  assert.equal(document.title, 'Discerny');
});

test('go changes the View, clears what belonged to the old one, and asks for history only when it changed', () => {
  const { D, I, S, focused, element } = loadInput();
  element('#page-title');
  S.sel = 'T-0001'; S.panel = true; S.pq = 'x'; S.dialog = 'keys';
  I.go('today');
  assert.equal(D.links.nav.linkPush, false, 'the same View adds no history');
  assert.equal(S.panel, false);
  assert.equal(S.sel, null);
  assert.equal(S.dialog, null);
  assert.equal(S.pq, 'x', 'a filter stays on the same View');
  I.go('projects');
  assert.equal(S.view, 'projects');
  assert.equal(D.links.nav.linkPush, true);
  assert.equal(S.pq, '');
  assert.equal(focused.at(-1), '#page-title');
});

test('going to the Inbox opens its first Proposal, unless the window is a drawer', () => {
  const wide = loadInput();
  wide.I.go('inbox');
  assert.equal(wide.S.sel, 'T-0002');
  assert.equal(wide.D.links.nav.autoOpen, 'T-0002');
  const narrow = loadInput();
  narrow.S.width = 500;
  narrow.I.go('inbox');
  assert.equal(narrow.S.sel, null);
});

test('goAny goes where each kind of ID lives', () => {
  const { I, S } = loadInput();
  I.goAny('P-0001');
  assert.deepEqual([S.view, S.entity], ['person', 'P-0001']);
  I.goAny('PRJ-0001');
  assert.deepEqual([S.view, S.entity], ['project', 'PRJ-0001']);
  I.goAny('T-0001');
  assert.deepEqual([S.sel, S.panel], ['T-0001', true]);
});

test('select opens the Item and clears the last one\'s drafts, and closePanel puts focus back on its row', () => {
  const { D, I, S, focused, element } = loadInput();
  S.cmtDraft = 'half written';
  element('.main [data-k="r-T-0001"] .t');
  element('#panel-top');
  I.select('T-0001');
  assert.deepEqual([S.sel, S.panel, S.cur, S.cmtDraft], ['T-0001', true, 'r-T-0001', '']);
  assert.equal(D.links.nav.linkPush, true);
  assert.equal(focused.at(-1), '#panel-top');
  I.closePanel();
  assert.deepEqual([S.sel, S.panel], [null, false]);
  assert.equal(focused.at(-1), '.main [data-k="r-T-0001"] .t');
});

test('a click on Go, Theme and Retry does what the button says', () => {
  const { D, I, S, themes, store } = loadInput();
  I.ACT.go(elWith({ 'data-v': 'people-gaps' }));
  assert.deepEqual([S.view, S.pf], ['people', 'gaps']);
  S.theme = 'light';
  I.ACT.theme();
  assert.equal(S.theme, 'dark');
  assert.deepEqual(themes, ['dark']);
  assert.equal(store['discerny-theme'], 'dark');
  D.files.Q.blocked = { msg: 'x' };
  S.confirm = 'discard';
  I.ACT.retry();
  assert.equal(S.confirm, null);
});

test('Retry after a lost folder asks for access first, and stays blocked without it', async () => {
  const { D, I, S } = loadInput();
  D.files.useFolder({ name: 'f', requestPermission: async () => 'denied' });
  D.files.Q.blocked = { msg: 'x' };
  S.lost = true;
  I.ACT.retry();
  for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r));
  assert.equal(S.lost, true);
  assert.deepEqual(D.files.Q.blocked, { msg: 'x' });
  D.files.useFolder({ name: 'f', requestPermission: async () => 'granted', getFileHandle: async () => { throw Object.assign(new Error('gone'), { name: 'NotFoundError' }); } });
  I.ACT.retry();
  for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r));
  assert.equal(S.lost, false);
  assert.equal(D.files.Q.blocked, null);
});

test('keys: Ctrl K opens and closes the palette, G then a letter goes to a View, ? opens the shortcuts', () => {
  const { I, S } = loadInput();
  const ctrlK = keyOn('k', undefined, { ctrlKey: true });
  I.onKey(ctrlK);
  assert.equal(ctrlK.defaultPrevented, true);
  assert.equal(S.dialog, 'palette');
  I.onKey(keyOn('K', undefined, { ctrlKey: true }));
  assert.equal(S.dialog, null);
  I.onKey(keyOn('g'));
  assert.ok(S.gAt > 0);
  I.onKey(keyOn('p'));
  assert.equal(S.view, 'projects');
  I.onKey(keyOn('?'));
  assert.equal(S.dialog, 'keys');
  I.onKey(keyOn('Escape'));
  assert.equal(S.dialog, null);
});

test('keys: J and K walk the rows, Enter opens the one you are on, and Escape closes it', () => {
  const { I, S } = loadInput({ rows: ['T-0001', 'T-0002'] });
  I.onKey(keyOn('j'));
  assert.equal(S.cur, 'r-T-0001');
  I.onKey(keyOn('j'));
  assert.equal(S.cur, 'r-T-0002');
  I.onKey(keyOn('j'));
  assert.equal(S.cur, 'r-T-0002', 'it stops at the last row');
  I.onKey(keyOn('k'));
  assert.equal(S.cur, 'r-T-0001');
  I.onKey(keyOn('Enter'));
  assert.deepEqual([S.sel, S.panel], ['T-0001', true]);
  I.onKey(keyOn('Escape'));
  assert.equal(S.panel, false);
});

// The Inbox's stops: EV-0001 new in the calendar and asked about for prep, news on PRJ-0001, then a change card
const INBOX_ROWS = [{ k: 'ack-EV-0001', row: 'EV-0001' }, { k: 'prep-EV-0001', row: 'EV-0001' }, { k: 'ack-PRJ-0001', row: 'PRJ-0001' }, { k: 'c-rel|T-0001|P-0001', row: '' }];

test('keys: J and K go by row, so a Meeting in two sections is two stops, a Record\'s row opens its page and a change card focuses its first answer', () => {
  const t = loadInput({ rows: INBOX_ROWS }), { I, S, focused, element } = t;
  withEvents(t);
  for (const r of INBOX_ROWS) element('.main [data-k="' + r.k + '"] ' + (r.row ? '.t' : '.right button'));
  element('#panel-top');
  const j = () => { I.onKey(keyOn('j')); return [S.cur, focused.at(-1)]; };
  assert.deepEqual(j(), ['ack-EV-0001', '.main [data-k="ack-EV-0001"] .t']);
  assert.deepEqual(j(), ['prep-EV-0001', '.main [data-k="prep-EV-0001"] .t'], 'the same Meeting again, in its next section');
  I.onKey(keyOn('Enter'));
  assert.deepEqual([S.sel, S.panel, S.cur], ['EV-0001', true, 'prep-EV-0001'], 'Enter opens the Meeting and the cursor stays on its row');
  I.onKey(keyOn('k'));
  assert.deepEqual([S.sel, S.cur], ['EV-0001', 'ack-EV-0001'], 'with the panel open, K moves between the Meeting\'s rows');
  I.closePanel();
  assert.equal(focused.at(-1), '.main [data-k="ack-EV-0001"] .t', 'closing it goes back to the row the cursor is on');
  j(); j();
  assert.equal(S.cur, 'ack-PRJ-0001');
  I.onKey(keyOn('Enter'));
  assert.deepEqual([S.view, S.entity, S.panel], ['project', 'PRJ-0001', false], 'Enter on a Record\'s row opens its page');
  S.view = 'inbox'; S.entity = null; S.cur = 'ack-PRJ-0001';
  assert.deepEqual(j(), ['c-rel|T-0001|P-0001', '.main [data-k="c-rel|T-0001|P-0001"] .right button'], 'a change card focuses its first answer, which Enter presses');
  assert.deepEqual(j(), ['c-rel|T-0001|P-0001', '.main [data-k="c-rel|T-0001|P-0001"] .right button'], 'and it is the last stop');
  const was = [S.view, S.sel, S.panel];
  I.onKey(keyOn('Enter'));
  assert.deepEqual([S.view, S.sel, S.panel], was, 'Enter with the focus off the card opens nothing');
});

test('an answer on a change card moves the cursor and the focus on to the row after it, or before it after the last', () => {
  const card = { k: 'c-rel|T-0001|P-0001', row: '' }, next = { k: 'c-priority|P-0002', row: '' };
  const t = loadInput({ rows: [INBOX_ROWS[2], card, next] }), { I, S, D, focused, element } = t;
  withEvents(t);
  for (const r of [INBOX_ROWS[2], card, next]) element('.main [data-k="' + r.k + '"] ' + (r.row ? '.t' : '.right button'));
  const answered = [];
  for (const n of ['changeNo', 'relYes', 'prioYes']) D.ops[n] = (line) => answered.push([n, line]);
  const on = (r, v) => elWith({ 'data-v': v }, { closest: (s) => (s === '[data-row]' ? { getAttribute: (a) => (a === 'data-k' ? r.k : r.row) } : null) });
  S.view = 'inbox'; S.cur = card.k;
  I.ACT['chg-yes'](on(card, 'line one'));
  assert.deepEqual(answered, [['relYes', 'line one']]);
  assert.deepEqual([S.cur, focused.at(-1)], [next.k, '.main [data-k="' + next.k + '"] .right button']);
  I.ACT['chg-no'](on(next, 'line two'));
  assert.deepEqual([S.cur, focused.at(-1)], [card.k, '.main [data-k="' + card.k + '"] .right button'], 'after the last, the one before it');
});

test('keys: J and K get past an Item drawn twice, as in two projects\' groups, stopping at its first row', () => {
  const t = loadInput({ rows: ['T-0001', 'T-0002', 'T-0001', 'T-0003', { k: 'c-rel|T-0001|P-0001', row: '' }, { k: 'c-rel|T-0001|P-0001', row: '' }, 'T-0004'] }), { I, S } = t;
  withEvents(t);
  const seen = [];
  for (let n = 0; n < 7; n++) { I.onKey(keyOn('j')); seen.push(S.cur); }
  assert.deepEqual(seen, ['r-T-0001', 'r-T-0002', 'r-T-0003', 'c-rel|T-0001|P-0001', 'r-T-0004', 'r-T-0004', 'r-T-0004']);
  const back = [];
  for (let n = 0; n < 5; n++) { I.onKey(keyOn('k')); back.push(S.cur); }
  assert.deepEqual(back, ['c-rel|T-0001|P-0001', 'r-T-0003', 'r-T-0002', 'r-T-0001', 'r-T-0001']);
});

test('keys: X, A, D and C do nothing to the panel\'s Item while the cursor is on a change card or a Record\'s row', () => {
  const t = loadInput({ rows: ['T-0001', 'T-0009', ...INBOX_ROWS] }), { I, S, D } = t;
  withEvents(t);
  S.m.inbox = D.core.parse('# Inbox\n\n<!-- next-id: 10 -->\n- [ ] T-0009 A proposal {type: task}\n');
  S.ver++;
  const was = id => D.model.whereOf(id);
  assert.deepEqual([was('T-0001'), was('T-0009')], ['open', 'inbox']);
  for (const k of ['c-rel|T-0001|P-0001', 'ack-PRJ-0001']) {
    for (const id of ['T-0001', 'T-0009']) {
      S.view = 'inbox'; S.panel = true; S.sel = id; S.tab = 'details'; S.cur = k;
      for (const key of ['x', 'a', 'd', 'c']) {
        const ev = keyOn(key);
        I.onKey(ev);
        assert.equal(ev.defaultPrevented, false, key + ' on ' + k + ' with ' + id + ' open');
      }
      assert.deepEqual([was(id), S.tab, S.dismissFor], [id === 'T-0001' ? 'open' : 'inbox', 'details', null], k);
    }
  }
  S.sel = 'T-0001'; S.cur = 'r-T-0001';
  const ev = keyOn('c');
  I.onKey(ev);
  assert.deepEqual([ev.defaultPrevented, S.tab], [true, 'claude'], 'on the Item\'s own row they act on it');
});

test('a row key holding a quote or a backslash is escaped in the selectors built from it', () => {
  const k = 'c-person|a"b\\c@example.com', t = loadInput({ rows: ['T-0001', { k, row: '' }] }), { I, S, focused, element } = t;
  withEvents(t);
  element('.main [data-k="c-person|a\\"b\\\\c@example.com"] .right button');
  S.cur = 'r-T-0001';
  I.onKey(keyOn('j'));
  assert.deepEqual([S.cur, focused.at(-1)], [k, '.main [data-k="c-person|a\\"b\\\\c@example.com"] .right button']);
});

test('rowMarks marks nothing selected on a row with no ID yet', () => {
  const { D, S } = loadInput();
  S.panel = true; S.sel = 'T-0001'; S.cur = 'ack-T-0001';
  assert.deepEqual(D.views.rowMarks('ack-undefined', undefined), { sel: false, cur: false });
});

test('Back to a View puts the cursor on the row the User left it from', () => {
  const t = loadInput({ rows: [{ k: 'ack-T-0001', row: 'T-0001' }, { k: 'ack-P-0004', row: 'P-0004' }] }), { I, D, S, element } = t;
  withEvents(t);
  element('.main [data-k="ack-P-0004"]');
  S.view = 'inbox'; S.cur = 'ack-P-0004';
  I.go('person', 'P-0004');
  t.location.hash = '#/inbox/T-0003'; I.land();
  assert.deepEqual([S.view, S.sel, S.cur], ['inbox', 'T-0003', 'ack-P-0004'], 'the Link opens its Item, and the cursor goes back where it was');
  D.files.fire('afterDraw');
  assert.equal(S.cur, 'ack-P-0004');
  t.location.hash = '#/today'; I.land(); t.location.hash = '#/inbox/T-0003'; I.land();
  assert.equal(S.cur, 'ack-P-0004', 'a Link landing on the View again still finds it');
  I.go('today'); I.go('inbox');
  assert.notEqual(S.cur, 'ack-P-0004', 'going to the View afresh starts at its top');
});

test('a cursor whose row is not on the page goes to its ID\'s first row there', () => {
  const t = loadInput({ rows: ['T-0002', { k: 'ack-T-0001', row: 'T-0001' }, { k: 'prep-T-0001', row: 'T-0001' }] }), { D, S, element } = t;
  withEvents(t);
  element('.main [data-k="ack-T-0001"]');
  S.view = 'inbox'; S.cur = 'r-T-0001';
  D.files.fire('afterDraw');
  assert.equal(S.cur, 'ack-T-0001');
  S.cur = 'c-gone';
  D.files.fire('afterDraw');
  assert.equal(S.cur, 'c-gone', 'a change card that has gone has no other row');
});

test('keys: a click on a Meeting\'s title puts the cursor on that row, not on its first', () => {
  const t = loadInput({ rows: INBOX_ROWS }), { I, S } = t;
  withEvents(t);
  const row = { getAttribute: (a) => (a === 'data-k' ? 'prep-EV-0001' : 'EV-0001') };
  I.ACT.open(elWith({ 'data-id': 'EV-0001' }, { closest: (s) => (s === '[data-row]' ? row : null) }));
  assert.deepEqual([S.sel, S.cur], ['EV-0001', 'prep-EV-0001']);
  I.select('EV-0001');
  assert.equal(S.cur, 'prep-EV-0001', 'opening it again keeps the row');
  S.cur = null;
  I.select('EV-0001');
  assert.equal(S.cur, 'ack-EV-0001', 'from elsewhere, its first row');
});

test('keys: a letter typed in a field stays in the field', () => {
  const { I, S } = loadInput();
  const input = { tagName: 'INPUT', type: 'text', closest: () => null, getAttribute: () => null };
  const ev = keyOn('j', input);
  I.onKey(ev);
  assert.equal(ev.defaultPrevented, false);
  assert.ok(!S.cur);
  const ctrlZ = keyOn('z', input, { ctrlKey: true });
  I.onKey(ctrlZ);
  assert.equal(ctrlZ.defaultPrevented, false, 'the field undoes its own typing');
});

test('keys: X completes the Item under the cursor and moves to the next row, and a field\'s own keys go first', () => {
  const { D, I, S } = loadInput({ rows: ['T-0001', 'T-0002'] });
  S.cur = 'r-T-0001';
  I.onKey(keyOn('x'));
  assert.equal(D.model.whereOf('T-0001'), 'done');
  assert.equal(S.cur, 'r-T-0002');
  S.qa = 'typed';
  const box = { tagName: 'INPUT', type: 'text', value: 'typed', getAttribute: (k) => (k === 'data-kd' ? 'qa' : null) };
  box.closest = () => box;
  I.onKey(keyOn('Escape', box));
  assert.equal(S.qa, '', 'Escape in quick add clears it');
});

test('typing keeps the draft in state, and leaving a field commits only a real change', () => {
  const { D, I, S } = loadInput();
  I.IN.qa(elWith({}, { value: 'Ring Ann' }));
  assert.equal(S.qa, 'Ring Ann');
  I.IN.composer(elWith({}, { value: 'no panel open' }));
  assert.deepEqual(S.composer, {}, 'the composer belongs to the open Item');
  const before = S.ver;
  I.CH.title(elWith({ 'data-id': 'T-0001' }, { value: 'Order the widgets', id: 'f-title' }));
  assert.equal(S.ver, before, 'no change, no commit');
  I.CH.title(elWith({ 'data-id': 'T-0001' }, { value: 'Order more widgets', id: 'f-title' }));
  assert.equal(D.model.item('T-0001').title, 'Order more widgets');
  assert.equal(S.ver, before + 1);
  I.CH.title(elWith({ 'data-id': 'T-0001' }, { value: '  ', id: 'f-title' }));
  assert.equal(D.model.item('T-0001').title, 'Order more widgets', 'an empty title puts the old one back');
  assert.ok(D.model.forced.has('f-title'));
});

test('a due date typed that isn\'t in the calendar leaves the file alone and puts the field back; an emptied field clears it', () => {
  const { D, I, document } = loadInput();
  D.ops.setItemDue('T-0001', '2027-03-01', '');
  const due = (value, badInput) => { const el = elWith({ 'data-id': 'T-0001' }, { id: 'f-due', value, validity: { badInput } }); I.CH.due(el); return el; };
  // the date field gives '' for 31/02/2027 and says the input is bad
  const el = due('', true);
  assert.equal(D.model.item('T-0001').meta['due-date'], '2027-03-01');
  assert.equal(el.value, '2027-03-01', 'the field shows the saved date again');
  due('2027-03-05', false);
  assert.equal(D.model.item('T-0001').meta['due-date'], '2027-03-05');
  due('', false);
  assert.equal(D.model.item('T-0001').meta['due-date'], undefined, 'an emptied field clears the due date');
  // typed in the field: the first part emptied gives badInput while it is still focused, and the rest waits for the User to leave
  for (const [last, want, shown] of [[{ value: '', badInput: true }, '2027-03-01', '2027-03-01'], [{ value: '', badInput: false }, undefined, '']]) {
    D.ops.setItemDue('T-0001', '2027-03-01', '');
    let left = null;
    const el = elWith({ 'data-id': 'T-0001' }, { id: 'f-due', value: '', validity: { badInput: true }, addEventListener: (name, fn) => { if (name === 'blur') left = fn; } });
    document.activeElement = el;
    I.CH.due(el);
    assert.equal(D.model.item('T-0001').meta['due-date'], '2027-03-01', 'nothing changes while the User types');
    el.value = last.value; el.validity.badInput = last.badInput; document.activeElement = null; left();
    assert.deepEqual([D.model.item('T-0001').meta['due-date'], el.value], [want, shown], JSON.stringify(last));
  }
});

test('the due time field changes only the time while the due date isn\'t real, and the date field replaces it', () => {
  const { D, I } = loadInput();
  D.model.S.m.tasks = D.core.parse('# Tasks\n\n<!-- next-id: 3 -->\n- [ ] T-0001 Bad day {type: task; due-date: 2026-02-30; due-time: 10:00}\n');
  D.model.S.ver++;
  I.CH['due-time'](elWith({ 'data-id': 'T-0001' }, { id: 'f-time', value: '11:30' }));
  assert.deepEqual([D.model.item('T-0001').meta['due-date'], D.model.item('T-0001').meta['due-time']], ['2026-02-30', '11:30']);
  I.CH.due(elWith({ 'data-id': 'T-0001' }, { id: 'f-due', value: '2026-03-02', validity: { badInput: false } }));
  assert.deepEqual([D.model.item('T-0001').meta['due-date'], D.model.item('T-0001').meta['due-time']], ['2026-03-02', '11:30']);
});

test('quick add makes the Item, clears the box and offers Undo; an empty box only moves focus', () => {
  const { D, I, S, focused, element } = loadInput();
  element('#qa-in');
  I.addQuick();
  assert.equal(focused.at(-1), '#qa-in');
  S.qa = 'Ring Ann';
  I.addQuick();
  assert.equal(S.qa, '');
  assert.ok(D.model.allItems().some(i => i.title === 'Ring Ann'));
  assert.match(S.toasts.at(-1).text, /^Added T-0003 /);
});

test('choosing Waiting asks who for, then sets both; a waiting Item always has someone', () => {
  const { D, I, S, focused, element } = loadInput();
  element('#f-waiting-on');
  const meta = () => D.model.item('T-0001').meta, field = (value) => elWith({ 'data-id': 'T-0001' }, { value, id: 'f-waiting-on' });
  const status = (v) => I.ACT.status(elWith({ 'data-id': 'T-0001', 'data-v': v }));
  S.sel = 'T-0001'; S.panel = true; S.tab = 'details';
  assert.doesNotMatch(D.views.page(), /id="f-waiting-on"/);
  status('waiting');
  assert.equal(meta().status, undefined, 'not waiting until someone is named');
  assert.equal(focused.at(-1), '#f-waiting-on');
  assert.match(D.views.page(), /id="f-waiting-on"/);
  I.CH['waiting-on'](field('ann example'));
  assert.equal(meta().status, 'waiting');
  assert.equal(meta()['waiting-on'], 'Ann Example', 'as People has the name');
  I.CH['waiting-on'](field(' '));
  assert.equal(meta()['waiting-on'], 'Ann Example');
  assert.match(S.toasts.at(-1).text, /needs someone to wait on/);
  status('');
  assert.equal(meta().status, undefined);
  assert.equal(meta()['waiting-on'], 'Ann Example', 'kept for next time');
  assert.doesNotMatch(D.views.page(), /id="f-waiting-on"/);
  status('waiting');
  assert.equal(meta().status, 'waiting');
  status('');
  delete meta()['waiting-on'];
  status('waiting');
  status('in progress');
  assert.equal(S.waitFor, null);
  assert.equal(meta().status, 'in progress');
});

test('Raised by and People involved each take several names, and give one back on Undo', () => {
  const { D, I, S, element } = loadInput();
  element('#f-raised-by');
  const meta = () => D.model.item('T-0001').meta;
  const field = (f, value) => { const el = elWith({ 'data-kd': 'name', 'data-id': 'T-0001', 'data-f': f }, { value, id: 'f-' + f, closest: () => el }); return el; };
  I.onKey(keyOn('Enter', field('raised-by', 'ann example')));
  I.CH.name(field('raised-by', 'Zoe New, Ann Example'));
  I.CH.name(field('people-involved', 'Max New'));
  I.CH.name(field('people-involved', ''));
  assert.equal(meta()['raised-by'], 'Ann Example, Zoe New');
  assert.equal(meta()['people-involved'], 'Max New');
  S.sel = 'T-0001'; S.panel = true; S.tab = 'details';
  const page = D.views.page();
  assert.match(page, /Add Zoe New to People/);
  assert.match(page, /Add Max New to People/);
  assert.doesNotMatch(page, /Add Ann Example to People/);
  I.ACT['name-del'](elWith({ 'data-id': 'T-0001', 'data-f': 'raised-by', 'data-v': 'Ann Example' }));
  assert.equal(meta()['raised-by'], 'Zoe New');
  D.ops.undoLast();
  assert.equal(meta()['raised-by'], 'Zoe New, Ann Example');
});

test('quick add takes any number of People, all of them involved', () => {
  const { D, I, S } = loadInput();
  S.qa = 'Plan the trip @Ann @Zoe';
  I.addQuick();
  const it = D.model.allItems().find(i => i.title.startsWith('Plan the trip'));
  assert.equal(it.title, 'Plan the trip Ann Zoe');
  assert.deepEqual(D.core.peopleOn(it), ['Ann Example', 'Zoe']);
});

test('adding a Project or a System names its ID and opens its page', () => {
  const { D, I, S } = loadInput();
  for (const [kind, text, id] of [['PRJ', 'Added project PRJ-0002.', 'PRJ-0002'], ['SYS', 'Added system SYS-0001.', 'SYS-0001']]) {
    S.addName = 'Gadgets';
    I.SUB['add-ent'](elWith({ 'data-v': kind }));
    assert.equal(S.toasts.at(-1).text, text);
    assert.equal(D.model.entById(id).name, 'Gadgets');
    assert.equal(S.entity, id);
  }
});

test('creating a Project from the Projects field on an Item names its ID', () => {
  const { D, I, S } = loadInput();
  const field = elWith({ 'data-kd': 'prj', 'data-id': 'T-0001' }, { value: 'Gadgets', id: 'f-prj', closest: () => field });
  I.onKey(keyOn('Enter', field));
  assert.equal(S.toasts.at(-1).text, 'Created project “Gadgets” (PRJ-0002) and added T-0001 to it.');
  assert.equal(D.model.entById('PRJ-0002').name, 'Gadgets');
  assert.equal(D.model.item('T-0001').meta.projects, 'PRJ-0002');
});

test('Done, Reopen and Accept move the Item and say so, and Accept moves on to the next Proposal', () => {
  const { D, I, S } = loadInput();
  I.toggleDone('T-0001');
  assert.equal(D.model.whereOf('T-0001'), 'done');
  assert.match(S.toasts.at(-1).text, /^Done: /);
  I.toggleDone('T-0001');
  assert.equal(D.model.whereOf('T-0001'), 'open');
  assert.match(S.toasts.at(-1).text, /^Reopened T-0001/);
  S.view = 'inbox';
  I.accept('T-0002');
  assert.equal(D.model.whereOf('T-0002'), 'open');
  assert.match(S.toasts.at(-1).text, /^Accepted T-0002 into /);
  assert.equal(S.sel, null, 'nothing left to clarify');
});

test('Convert to Deliverable says what it made, undoes, and moves on to the next Proposal', () => {
  const { D, I, S } = loadInput();
  const el = (id) => ({ getAttribute: (n) => (n === 'data-id' ? id : null) });
  I.ACT.convert(el('T-0001'));
  assert.equal(D.model.entById('PRJ-0002').meta.type, 'deliverable');
  assert.equal(D.model.item('T-0001').title, 'Define the scope of PRJ-0002 Order the widgets');
  assert.equal(S.toasts.at(-1).text, 'Made PRJ-0002. T-0001 is now its first task, to define its scope.');
  D.ops.undoLast();
  assert.equal(D.model.item('T-0001').title, 'Order the widgets');
  S.view = 'inbox'; S.sel = 'T-0002'; S.panel = true; S.dismissFor = 'T-0002';
  S.suggestOn['T-0002|T-0001'] = true;
  I.ACT.convert(el('T-0002'));
  assert.equal(D.model.whereOf('T-0002'), 'open');
  assert.match(S.toasts.at(-1).text, /^Made PRJ-0003\. Accepted T-0002 as its first task, to define its scope\.$/);
  assert.deepEqual([S.sel, S.dismissFor], [null, null], 'nothing left to clarify');
  D.ops.undoLast();
  assert.equal(D.model.whereOf('T-0002'), 'inbox');

});

test('Dismiss as Duplicate only opens the search; Already handled accepts and completes', () => {
  const { D, I, S } = loadInput();
  I.dismiss('T-0002', 'Duplicate');
  assert.equal(S.dupFor, 'T-0002');
  assert.equal(D.model.whereOf('T-0002'), 'inbox');
  I.dismiss('T-0002', 'Already handled');
  assert.equal(D.model.whereOf('T-0002'), 'done');
});

test('a Link sets the filters it names, and puts the rest back to their defaults', () => {
  const { I, S, location } = loadInput();
  S.wb.group = 'type'; S.wb.sort = 'due'; S.wb.tag = 'Lab';
  location.hash = '#/all-items?project=PRJ-0001';
  I.land();
  assert.deepEqual({ ...S.wb }, { group: 'none', sort: 'id', prj: 'PRJ-0001', tag: '' });
  S.nf.prj = 'PRJ-0001';
  location.hash = '#/next-actions?tag=Lab&group=one-list';
  I.land();
  assert.deepEqual([{ ...S.nf }, S.group], [{ prj: '', tag: 'Lab' }, 'none']);
});

test('the Next actions filters are remembered, apart from those on All items', () => {
  const { I, S, store } = loadInput();
  I.CH['nf-prj'](elWith({}, { value: 'PRJ-0001' }));
  I.CH['nf-tag'](elWith({}, { value: 'Lab' }));
  assert.deepEqual([S.wb.prj, S.wb.tag], ['', '']);
  assert.deepEqual({ ...loadModel(store).model.S.nf }, { prj: 'PRJ-0001', tag: 'Lab' });
});

test('All items keeps what the User chose, but not the old defaults that an earlier version saved beside it', () => {
  const wb = (saved) => ({ ...loadModel({ 'discerny-wb': JSON.stringify(saved) }).model.S.wb });
  assert.deepEqual(wb({ group: 'urg', sort: 'urg', tag: 'Lab' }), { group: 'none', sort: 'id', prj: '', tag: 'Lab' });
  assert.deepEqual(wb({ group: 'type', sort: 'due', tag: '' }), { group: 'type', sort: 'due', prj: '', tag: '' });
  const { I, store } = loadInput();
  I.ACT['wb-group'](elWith({ 'data-v': 'urg' }));
  I.CH['wb-sort'](elWith({}, { value: 'urg' }));
  I.CH['wb-prj'](elWith({}, { value: 'PRJ-0001' }));
  assert.deepEqual({ ...loadModel(store).model.S.wb }, { group: 'urg', sort: 'urg', prj: 'PRJ-0001', tag: '' }, 'chosen in this version');
});

test('the All items filters are remembered', () => {
  const { I, S, store } = loadInput();
  I.CH['wb-sort'](elWith({}, { value: 'due' }));
  assert.equal(S.wb.sort, 'due');
  assert.equal(JSON.parse(store['discerny-wb']).sort, 'due');
});

test('landing on a Link opens its View and Item, and says what it couldn\'t find', () => {
  const t = loadInput({ hash: '#/inbox/T-0002' });
  t.I.land();
  assert.deepEqual([t.S.view, t.S.sel], ['inbox', 'T-0002']);
  assert.equal(t.D.links.nav.linkPush, false, 'the browser has already made its history entry');
  assert.equal(t.D.links.nav.hashOwn, '#/inbox/T-0002');
  const gone = loadInput({ hash: '#/T-0009' });
  gone.I.land();
  assert.equal(gone.S.view, 'today');
  assert.match(gone.S.toasts.at(-1).text, /T-0009 isn’t in this Data folder/);
  const named = loadInput({ hash: '#/nowhere' });
  named.I.land();
  assert.equal(named.S.view, 'today');
  assert.match(named.S.toasts.at(-1).text, /no View called “nowhere”/);
});

test('picking a folder with no TASKS.md says so, and a cancelled picker does nothing', async () => {
  const notThere = () => Object.assign(new Error('not there'), { name: 'NotFoundError' });
  const wrong = loadInput({ picker: async () => ({ name: 'Holiday', getFileHandle: async () => { throw notThere(); } }) });
  wrong.S.ready = false;
  wrong.I.ACT.pick();
  for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r));
  assert.deepEqual(wrong.S.gate, { mode: 'wrong', msg: '“Holiday” has no TASKS.md.' });
  const cancelled = loadInput({ picker: async () => { throw Object.assign(new Error('no'), { name: 'AbortError' }); } });
  cancelled.S.ready = false;
  cancelled.S.gate = { mode: 'pick', msg: '' };
  cancelled.I.ACT.pick();
  for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r));
  assert.deepEqual(cancelled.S.gate, { mode: 'pick', msg: '' });
});

test('Change folder, by the picker: refuses unsaved work and a folder with no TASKS.md', async () => {
  const notThere = () => Object.assign(new Error('not there'), { name: 'NotFoundError' });
  const t = loadInput({ picker: async () => ({ name: 'Holiday', getFileHandle: async () => { throw notThere(); } }) });
  t.D.files.Q.jobs.push({ label: 'a' });
  t.D.files.Q.running = true;
  t.I.ACT.folder();
  for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r));
  assert.match(t.S.toasts.at(-1).text, /Wait until your changes are saved/);
  t.D.files.Q.jobs.length = 0;
  t.I.ACT.folder();
  for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r));
  assert.match(t.S.toasts.at(-1).text, /“Holiday” has no TASKS\.md/);
  assert.equal(t.location.reloaded, 0);
});

test('Change folder, on a served page: opens the dialog, and a switch reloads on the new folder or says why not', async () => {
  const t = loadInput({ fetch: async (p, o) => {
    if (p === '/api/info') return { ok: true, json: async () => ({ folder: 'x', name: 'x', session: 's', canSwitch: true }) };
    if (p === '/api/folders') return { ok: true, json: async () => [{ name: 'a', folder: '/a' }] };
    return JSON.parse(o.body).path === '/bad' ? { ok: false, status: 400, text: async () => 'No such folder.' } : { ok: true };
  } });
  await t.D.files.serverInfo();
  t.I.ACT.folder();
  assert.equal(t.S.dialog, 'folder');
  for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r));
  assert.deepEqual(t.S.folderSugs, [{ name: 'a', folder: '/a' }]);
  t.S.folderPath = '/bad';
  await t.I.SUB['folder-switch']();
  assert.equal(t.S.folderErr, 'No such folder.');
  assert.equal(t.S.folderBusy, false);
  assert.equal(t.location.reloaded, 0);
  t.S.folderPath = '/good';
  await t.I.SUB['folder-switch']();
  assert.equal(t.location.reloaded, 1);
});

// ---------------------------------------------------------------- an Event's panel

const EV_ALLDAY = '- EV-0006 Trade fair {kind: meeting; start-date: 2026-03-09; end-date: 2026-03-11; status: cancelled; response: not responded; show-as: free; feed: outlook-calendar}\n';
const EV_SELF = '- EV-0007 Dentist {kind: personal; start-datetime: 2026-03-10 09:00; end-datetime: 2026-03-10 09:30; status: scheduled; feed: outlook-calendar}\n';
// Puts the Events of calendarFolder in what a concern reads, with Items of three types and a done one, and gives what draws the panel.
function withEvents(t, { rels = '' } = {}) {
  const { S, D } = t, C = D.core, f = calendarFolder();
  S.m.calendar = C.evParse(f['CALENDAR.md'] + EV_ALLDAY + EV_SELF);
  S.m.calarchive = C.evParse(f['CALENDAR-ARCHIVE.md']);
  S.m.tasks = C.parse('# Tasks\n\n<!-- next-id: 9 -->\n- [ ] T-0001 Order the widgets {type: task}\n- [ ] T-0003 Read the supplier memo {type: document}\n- [ ] T-0004 Supplier news {type: fyi}\n');
  S.m.done = C.parse('# Done\n\n- [x] T-0005 Supplier figures {type: task; done-date: 2026-01-01}\n');
  S.m.systems = C.eParse('# Systems\n\n- Supplier portal {id: SYS-0001; type: platform; status: live}\n');
  S.m.rels = C.rParse('# Relationships\n' + rels);
  S.ver++;
  return (id, tab = 'details') => { S.sel = id; S.panel = true; S.tab = tab; return D.views.vPanel(); };
}
const rowOf = (html, label) => { const m = new RegExp('<span class="lbl">' + label + '</span><div class="ctl">(.*?)</div></div>').exec(html); return m ? m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : null; };
const picks = (html) => [...html.matchAll(/class="pick" data-act="link-add" data-v="([^"]+)"/g)].map(m => m[1]);

test('an Event\'s panel shows what the calendar says as text, and says where to change it', () => {
  const t = loadViews(), panel = withEvents(t), p = panel('EV-0002');
  assert.match(p, /aria-label="Details: Supplier review"/);
  assert.match(p, /<h2[^>]*>Supplier review<\/h2>/);
  assert.match(p, />Meeting</);
  assert.match(rowOf(p, 'When'), /^Mon 2 Mar( \d{4})?, 10:00 to 11:00\b/);
  assert.equal(rowOf(p, 'Status'), 'Scheduled');
  assert.equal(rowOf(p, 'Response'), null, 'none is known');
  assert.equal(rowOf(p, 'Shows as'), null, 'busy, as most are');
  assert.match(p, /Change (it|them) in your calendar/);
  for (const id of ['f-title', 'f-due', 'f-time', 'f-urg', 'f-p', 'f-ty', 'f-tag', 'f-sub', 'f-raised-by', 'f-asg']) assert.equal(p.includes('id="' + id + '"'), false, id);
  for (const act of ['status', 'done', 'snooze', 'merge-open', 'convert', 'del', 'accept', 'dismiss-open']) assert.equal(p.includes('data-act="' + act + '"'), false, act);
});

test('an Event\'s panel reads right all day, cancelled, free, of each kind, and in the archive', () => {
  const t = loadViews(), panel = withEvents(t), fair = panel('EV-0006');
  assert.match(rowOf(fair, 'When'), /^Mon 9 Mar( \d{4})? to Wed 11 Mar( \d{4})?, all day\b/);
  assert.equal(rowOf(fair, 'Status'), 'Cancelled');
  assert.equal(rowOf(fair, 'Response'), 'Not responded');
  assert.equal(rowOf(fair, 'Shows as'), 'Free');
  assert.match(rowOf(panel('EV-0005'), 'When'), /^Thu 5 Mar( \d{4})?, all day\b/);
  assert.match(panel('EV-0004'), />Focus block</);
  assert.match(panel('EV-0007'), />Personal event</);
  assert.match(panel('EV-0001'), />Meeting · Archived</);
  t.S.m.calendar.events[0].meta = { kind: 'meeting', 'start-datetime': '2026-03-02 22:00', 'end-datetime': '2026-03-03 01:00', status: 'scheduled' };
  assert.match(rowOf(panel('EV-0002'), 'When'), /^Mon 2 Mar( \d{4})?, 22:00 to Tue 3 Mar( \d{4})?, 01:00\b/);
  t.S.m.calendar.events[0].meta = { kind: 'meeting', 'start-datetime': '2026-03-02 22:00', status: 'scheduled' };
  assert.match(rowOf(panel('EV-0002'), 'When'), /^Mon 2 Mar( \d{4})?, 22:00( |$)(?!to)/, 'an end nobody gave isn\'t made up');
});

test('an Event\'s Description, Comments, URLs, people and projects can be changed in its panel', () => {
  const t = loadViews(), panel = withEvents(t), p = panel('EV-0001');
  assert.match(p, /<textarea id="f-desc"[^>]*data-id="EV-0001"[^>]*>The first one<\/textarea>/);
  assert.match(p, /<textarea id="f-cmt"[^>]*data-id="EV-0001"/);
  assert.match(p, /data-act="e-link-add" data-id="EV-0001"/);
  assert.match(p, /<input id="f-people-involved"[^>]*data-id="EV-0001"/);
  assert.match(p, /<input id="f-prj"[^>]*data-id="EV-0001"/);
  assert.match(p, /data-act="prj-del" data-id="EV-0001" data-v="PRJ-0001"/);
  assert.match(panel('EV-0002'), /data-act="name-del" data-id="EV-0002" data-f="people-involved" data-v="Bo Example"/);
  assert.match(panel('EV-0003'), /The meeting moved/);
  t.S.newPrj = 'Widg';
  assert.match(panel('EV-0002'), /Enter (adds it to|creates a new project)/);
});

test('an Event\'s panel acknowledges a Meeting that waits, and nothing else', () => {
  const t = loadViews(), panel = withEvents(t), asks = (id) => panel(id).includes('data-act="cmt-ack" data-id="' + id + '"');
  assert.deepEqual(['EV-0001', 'EV-0002', 'EV-0003', 'EV-0004', 'EV-0005'].map(asks), [false, true, true, false, false]);
  assert.match(panel('EV-0002'), /New in your calendar/);
  assert.match(panel('EV-0003'), /2 new comments/);
});

test('only an Event the calendar never held has a Delete button', () => {
  const t = loadViews(), panel = withEvents(t), has = (id) => panel(id).includes('data-act="ev-del" data-id="' + id + '"');
  assert.deepEqual(['EV-0001', 'EV-0002', 'EV-0004', 'EV-0005'].map(has), [false, false, false, true]);
  Object.assign(t.D.model.event('EV-0005').meta, { 'start-date': '2099-01-06', 'end-date': '2099-01-06' });
  assert.match(panel('EV-0005'), /hasn’t been found in your calendar[.] Once it’s there, its title and times are taken from it[.]</);
  assert.match(panel('EV-0002'), /Change them in your calendar, and/, 'only one that is there can be changed there');
  Object.assign(t.D.model.event('EV-0005').meta, { 'start-date': '2020-01-06', 'end-date': '2020-01-06' });
  assert.match(panel('EV-0005'), /was never found in your calendar/, 'not one that is over');
});

test('the Comment that gives a Meeting\'s old Task ID has no Delete, as its old Links are read from it', () => {
  const t = loadInput(), panel = withEvents(t), { S, D } = t, dels = (id) => (panel(id).match(/data-act="cmt-del"/g) || []).length;
  const put = (id, ...cs) => { D.model.event(id).subs = cs.map(([author, v]) => ({ k: 'comment', f: { 'added-datetime': '2026-01-01 09:00', author }, v })); S.ver++; };
  assert.equal(dels('EV-0005'), 0);
  assert.equal(D.links.mergedInto('T-0013'), 'EV-0005');
  t.I.ACT['cmt-del'](elWith({ 'data-id': 'EV-0005', 'data-v': '0' }));
  assert.equal(D.links.mergedInto('T-0013'), 'EV-0005', 'nor can it be deleted some other way');
  put('EV-0005', ['agent', 'Was T-0013. See the notes.'], ['agent', 'It was T-0013.'], ['user', 'Was T-0013.']);
  assert.equal(dels('EV-0005'), 3, 'any other Comment can be deleted');
  assert.equal(D.links.mergedInto('T-0013'), null, 'and no Link is read from it');
  D.model.item('T-0001').subs = [{ k: 'comment', f: { 'added-datetime': '2026-01-01 09:00', author: 'agent' }, v: 'Was T-0013.' }]; S.ver++;
  assert.equal(dels('T-0001'), 1, 'on an Item it means nothing');
});

test('a Link to an Event that isn\'t on the View says so, and offers the View it is on', () => {
  const t = loadViews(), panel = withEvents(t);
  t.D.links.nav.offView = 'EV-0002';
  const p = panel('EV-0002');
  assert.match(p, /EV-0002 isn’t on this View\./);
  assert.match(p, /data-act="home-view" data-id="EV-0002"[^>]*>Go to Calendar</);
});

test('an Event\'s Agent tab offers its own prompts and shows what is queued', () => {
  const t = loadViews(), panel = withEvents(t);
  assert.match(panel('EV-0002', 'claude'), /Prepare an agenda.*Draft a pre-read email/);
  assert.match(panel('EV-0002', 'claude'), /Nothing queued for this event\./);
  t.S.m.asks = t.D.core.aParse('# Ask\n\n- EV-0002 {requested-datetime: 2026-01-01 09:00}\n    Book the room\n');
  t.S.ver++;
  assert.match(panel('EV-0002', 'claude'), /Agent \(1\)[^]*Book the room/);
});

test('a Task can prepare for a Meeting, a Meeting can be prepared by a Task, and nothing else offers it', () => {
  const t = loadViews(), panel = withEvents(t), modes = (id) => [...panel(id, 'links').matchAll(/data-act="link-mode" data-v="(\w+)"[^>]*>([^<]+)</g)].map(m => m[1] + ': ' + m[2]);
  assert.deepEqual(modes('T-0001'), ['related: Related', 'blocked: Depends on', 'prepares: Prepares for']);
  assert.deepEqual(modes('T-0003'), ['related: Related', 'blocked: Depends on'], 'a Document');
  assert.deepEqual(modes('EV-0002'), ['related: Related', 'prepares: Prepared by']);
  for (const id of ['EV-0004', 'EV-0007', 'PRJ-0001', 'P-0001', 'SYS-0001']) assert.deepEqual(modes(id), [], id);
  // a choice that isn't offered here is as good as none
  t.S.linkMode = 'prepares'; t.S.linkQ = 'supplier';
  assert.deepEqual(picks(panel('EV-0004', 'links')).sort(), ['EV-0002', 'SYS-0001', 'T-0003', 'T-0004']);
});

test('the Relationship search finds Events, each with its kind and day, and says which are archived or cancelled', () => {
  const t = loadViews(), panel = withEvents(t), V = t.V, S = t.S, find = (id, mode, q, o) => V.linkCands(id, mode, q, o).list.map(x => x.id);
  assert.deepEqual(find('T-0001', 'related', 'supplier').sort(), ['EV-0002', 'SYS-0001', 'T-0003', 'T-0004']);
  assert.deepEqual(find('T-0001', 'blocked', 'supplier').sort(), ['T-0003', 'T-0004'], 'nothing waits on an Event');
  assert.deepEqual(find('T-0001', 'related', 'e', { kind: 'Event' }).sort(), ['EV-0002', 'EV-0003', 'EV-0004', 'EV-0005', 'EV-0006', 'EV-0007']);
  assert.deepEqual(find('T-0001', 'related', 'kick'), []);
  assert.deepEqual(find('T-0001', 'related', 'kick', { done: true }), ['EV-0001']);
  assert.deepEqual(find('P-0001', 'related', 'supplier'), ['SYS-0001'], 'a person is named on an Event, not related to it');
  assert.deepEqual(find('PRJ-0001', 'related', 'supplier'), ['SYS-0001']);
  assert.deepEqual(find('SYS-0001', 'related', 'review'), ['EV-0002']);
  S.linkQ = 'fair';
  assert.match(panel('T-0001', 'links'), /class="pick"[^>]*data-v="EV-0006".*?Meeting.*?Trade fair.*?9 Mar.*?Cancelled/);
  S.linkQ = 'kick'; S.linkDone = true;
  assert.match(panel('T-0001', 'links'), /class="pick"[^>]*data-v="EV-0001".*?Archived/);
  const kinds = (id) => [...panel(id, 'links').matchAll(/data-act="link-kind" data-v="([^"]+)"/g)].map(m => m[1]);
  S.linkDone = false;
  assert.deepEqual(kinds('T-0001'), ['All', 'Task', 'Process', 'Document', 'FYI', 'Event', 'System']);
  assert.deepEqual(kinds('EV-0002'), ['All', 'Task', 'Process', 'Document', 'FYI', 'Event', 'System']);
  assert.deepEqual(kinds('P-0001'), ['All', 'Person', 'System']);
  assert.deepEqual(kinds('PRJ-0001'), ['System'], 'a Project relates only to a System');
  assert.deepEqual(kinds('SYS-0001'), ['All', 'Task', 'Process', 'Document', 'FYI', 'Event', 'Person', 'Project', 'System']);
  S.linkMode = 'blocked';
  assert.deepEqual(kinds('T-0001'), ['All', 'Task', 'Process', 'Document', 'FYI']);
});

test('the Relationship search offers only the kinds relLine can relate, in its filters, its placeholder and its Include done box', () => {
  const t = loadViews(), panel = withEvents(t), C = t.D.core, S = t.S;
  const PREFIX = { Task: 'T', Process: 'T', Document: 'T', FYI: 'T', Event: 'EV', Person: 'P', Project: 'PRJ', System: 'SYS' };
  const WORD = { T: 'item', EV: 'event', P: 'person', PRJ: 'project', SYS: 'system' }, A = (w) => (/^[aeiou]/.test(w) ? 'an ' : 'a ') + w;
  const ids = { T: 'T-0001', EV: 'EV-0002', P: 'P-0001', PRJ: 'PRJ-0001', SYS: 'SYS-0001' };
  for (const [k, id] of Object.entries(ids)) {
    const h = panel(id, 'links'), offered = [...h.matchAll(/data-act="link-kind" data-v="([^"]+)"/g)].map(m => m[1]).filter(x => x !== 'All');
    const allowed = Object.keys(PREFIX).filter(x => !C.relLine(k + '-0001', PREFIX[x] + '-0002').err);
    assert.deepEqual(offered, allowed, id + ': the filters are what relLine allows');
    const prefixes = [...new Set(allowed.map(x => PREFIX[x]))], words = prefixes.map(p => WORD[p]);
    const want = 'Find ' + A(words.length > 1 ? words.slice(0, -1).join(', ') + ' or ' + words[words.length - 1] : words[0]);
    assert.match(h, new RegExp('placeholder="' + want + '"'), id + ': the placeholder names those kinds');
    assert.equal(/data-ch="link-done"/.test(h), prefixes.some(p => p === 'T' || p === 'EV'), id + ': Include done only where a done Item or archived Event can be found');
  }
  assert.match(panel('PRJ-0001', 'links'), /placeholder="Find a system"/);
  assert.match(panel('PRJ-0001', 'links'), /data-act="link-kind" data-v="System" aria-pressed="true"/, 'the only kind is the one searched');
  S.linkQ = 'supplier';
  assert.deepEqual(picks(panel('PRJ-0001', 'links')), ['SYS-0001']);
});

test('the Include done box follows the filter pressed: shown for All, an Item kind and Event, hidden for one that finds neither', () => {
  const t = loadViews(), panel = withEvents(t), S = t.S, V = t.V, box = (id) => /data-ch="link-done"/.test(panel(id, 'links'));
  for (const [id, kind, want] of [['SYS-0001', 'All', true], ['SYS-0001', 'Task', true], ['SYS-0001', 'Event', true], ['SYS-0001', 'Project', false], ['SYS-0001', 'Person', false],
    ['SYS-0001', 'System', false], ['T-0001', 'System', false], ['EV-0002', 'System', false], ['T-0001', 'FYI', true], ['P-0001', 'All', false]]) {
    S.linkKind = kind; S.linkMode = 'related';
    assert.equal(box(id), want, id + ' with ' + kind);
    assert.equal(V.linkDone(id, 'related'), want, id + ' with ' + kind + ': Enter decides done by the same rule');
  }
  S.linkKind = 'System'; S.linkMode = 'prepares';
  assert.equal(box('T-0001'), true, 'Prepares for always has it');
  assert.equal(V.linkDone('T-0001', 'prepares'), true);
  assert.equal(V.linkDone('T-0001', 'blocked'), false, 'Depends on never has it');
});

test('Prepares for offers only Meetings to a Task, and only Tasks to a Meeting', () => {
  const t = loadViews(), panel = withEvents(t), find = (id, q, o) => t.V.linkCands(id, 'prepares', q, o).list.map(x => x.id);
  assert.deepEqual(find('T-0001', 'e').sort(), ['EV-0002', 'EV-0003', 'EV-0005', 'EV-0006']);
  assert.deepEqual(find('EV-0002', 'e'), ['T-0001']);
  assert.deepEqual(find('EV-0002', 'supplier', { done: true }), ['T-0005']);
});

test('the Relationship search puts the next Events first, and past ones after', () => {
  const t = loadViews(), C = t.D.core;
  withEvents(t);
  const at = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  t.S.m.calendar = C.evParse('# Calendar\n\n' + [[1, -20], [2, 20], [3, -3], [4, 4]].map(([n, d]) => '- EV-000' + n + ' Weekly sync {kind: meeting; start-date: ' + at(d) + '; status: scheduled}\n').join(''));
  t.S.m.calarchive = C.evParse('');
  t.S.ver++;
  assert.deepEqual(t.V.linkCands('T-0001', 'prepares', 'weekly').list.map(x => x.id), ['EV-0004', 'EV-0002', 'EV-0003', 'EV-0001']);
});

test('a Task and a Meeting already related can be found again to change the kind between them', () => {
  const t = loadViews(), panel = withEvents(t, { rels: '- T-0001 -> EV-0002 {kind: prepares}\n- EV-0003 ~ T-0001 {kind: related}\n' }), find = (id, mode, q) => t.V.linkCands(id, mode, q).list.map(x => x.id);
  assert.deepEqual([find('T-0001', 'prepares', 'review'), find('T-0001', 'related', 'review')], [[], ['EV-0002']]);
  assert.deepEqual([find('T-0001', 'prepares', 'budget'), find('T-0001', 'related', 'budget')], [['EV-0003'], []]);
  assert.deepEqual([find('EV-0002', 'prepares', 'order'), find('EV-0002', 'related', 'order')], [[], ['T-0001']]);
  t.S.linkQ = 'review';
  assert.match(panel('T-0001', 'links'), /class="pick"[^>]*data-v="EV-0002".*?Prepares for now/);
  t.S.linkQ = '';
  assert.match(panel('T-0001', 'links'), /<span class="kind">Prepares for<\/span><button[^>]*data-id="EV-0002">Supplier review/);
  assert.match(panel('EV-0002', 'links'), /Relationships \(1\).*<span class="kind">Prepared by<\/span><button[^>]*data-id="T-0001">Order the widgets/);
});

test('a Proposal that a Task prepares for a Meeting asks about the Meeting by its title, and shows when it is', () => {
  const t = loadViews(), C = t.D.core;
  withEvents(t);
  t.S.m.inbox = C.parse('# Inbox\n\n## Changes\n- Relate T-0001 and EV-0002 {kind: prepares; feed: x; received-datetime: 2026-01-01 09:00}\n- Relate T-0001 and EV-0006 {kind: related; feed: x; received-datetime: 2026-01-01 09:00}\n');
  t.S.ver++; t.S.view = 'inbox';
  const p = t.V.viewFor().body;
  assert.match(p, /Does T-0001 prepare for Supplier review\?/);
  assert.match(p, /data-k="end-EV-0002"><div class="k">Meeting · Mon 2 Mar[^<]*10:00 to 11:00 <span class="id">EV-0002/);
  assert.match(p, /data-k="end-EV-0006"><div class="k">Meeting · Mon 9 Mar[^<]* · cancelled <span/);
});

test('deleting a Project says how many Items and Events lose it', () => {
  const t = loadViews(), panel = withEvents(t), ask = () => { t.S.confirm = 'del:PRJ-0001'; return panel('PRJ-0001'); };
  assert.match(ask(), /and 2 events will lose this project/);
  t.S.m.tasks.items[0].meta.projects = 'PRJ-0001';
  t.S.ver++;
  assert.match(ask(), /and 1 task and 2 events will lose this project/);
});

test('each kind of Event has an icon and a label of its own', () => {
  const t = loadViews();
  withEvents(t);
  const seen = ['EV-0002', 'EV-0004', 'EV-0007'].map(id => /aria-label="([^"]+)"[^>]*>(<svg.*<\/svg>)/.exec(t.V.typeIc(t.D.model.event(id))));
  assert.deepEqual(seen.map(m => m[1]), ['Meeting', 'Focus block', 'Personal event']);
  assert.equal(new Set(seen.map(m => m[2])).size, 3);
  assert.match(t.V.typeIc({ id: 'T-0001', meta: { type: 'meeting' } }), /aria-label="Task"/);
});

test('adding a person or a Project from an Event\'s panel puts them on the Event', () => {
  const t = loadInput();
  withEvents(t);
  t.S.m.people = t.D.core.pParse('# People\n\n## Us\n- Ann Example {id: P-0001}\n');
  t.S.ver++;
  t.I.select('EV-0002');
  const name = elWith({ 'data-id': 'EV-0002', 'data-f': 'people-involved' }, { value: 'ann example', id: 'f-people-involved' });
  t.I.CH.name(name);
  assert.equal(t.D.model.event('EV-0002').meta['people-involved'], 'Bo Example, Ann Example');
  const field = (v) => { const el = elWith({ 'data-id': 'EV-0002', 'data-kd': 'prj' }, { value: v, id: 'f-prj', tagName: 'INPUT', type: 'text' }); el.closest = () => el; return el; };
  t.I.onKey(keyOn('Enter', field('Widgets')));
  assert.equal(t.D.model.event('EV-0002').meta.projects, 'PRJ-0001');
  t.I.onKey(keyOn('Enter', field('Brand new')));
  assert.match(t.D.model.event('EV-0002').meta.projects, /^PRJ-0001, PRJ-\d+$/);
  assert.match(t.S.toasts.at(-1).text, /Created project “Brand new”.*added EV-0002 to it/);
});

test('the Relationships tab writes Prepares for from either end, and Enter writes the kind chosen', () => {
  const t = loadInput(), lines = () => t.S.m.rels.lines.filter(l => /^- /.test(l));
  withEvents(t);
  t.I.select('T-0001', { tab: 'links' });
  t.I.ACT['link-mode'](elWith({ 'data-v': 'prepares' }));
  t.I.ACT['link-add'](elWith({ 'data-v': 'EV-0002' }));
  assert.deepEqual(lines(), ['- T-0001 -> EV-0002 {kind: prepares}']);
  assert.equal(t.S.toasts.at(-1).text, 'Relationship added.');
  t.I.select('EV-0003', { tab: 'links' });
  assert.equal(t.S.linkMode, 'related', 'another entry starts again');
  t.I.ACT['link-mode'](elWith({ 'data-v': 'prepares' }));
  const box = { tagName: 'INPUT', type: 'search', value: 'order', id: 'f-linkq', getAttribute: (k) => (k === 'data-kd' ? 'linkq' : null) };
  box.closest = () => box;
  t.S.linkQ = 'order';
  t.I.onKey(keyOn('Enter', box));
  assert.deepEqual(lines().at(-1), '- T-0001 -> EV-0003 {kind: prepares}');
  t.I.ACT['link-mode'](elWith({ 'data-v': 'related' }));
  t.S.linkQ = 'order';
  t.I.onKey(keyOn('Enter', box));
  assert.deepEqual(lines(), ['- T-0001 -> EV-0002 {kind: prepares}', '- EV-0003 ~ T-0001 {kind: related}'], 'the kind is changed, not added to');
  assert.equal(t.S.toasts.at(-1).text, 'Relationship changed.');
  t.D.ops.undoLast();
  assert.equal(lines()[1], '- T-0001 -> EV-0003 {kind: prepares}');
});

// the Relationship search on whatever entry the panel has open, as the page draws it
function linkSearch(t, q) {
  const D = t.D, S = t.S;
  S.linkQ = q;
  const h = D.views.vPanel();
  return { picks: picks(h), pressed: [...h.matchAll(/data-act="link-kind" data-v="([^"]+)" aria-pressed="true"/g)].map(m => m[1]), done: /data-ch="link-done" checked/.test(h) };
}

test('opening another entry starts its Relationship search on All, or on its only kind', () => {
  const t = loadInput();
  withEvents(t);
  t.S.m.people = t.D.core.pParse('# People\n\n## Us\n- Ann Example {id: P-0001}\n- Kwame Example {id: P-0002}\n');
  t.S.ver++;
  t.I.select('T-0001', { tab: 'links' });
  t.I.ACT['link-kind'](elWith({ 'data-v': 'System' }));
  assert.deepEqual(linkSearch(t, '').pressed, ['System']);
  t.I.select('P-0001', { tab: 'links' });
  const s = linkSearch(t, 'kwame');
  assert.deepEqual(s.pressed, ['All'], 'System was pressed on the last entry, not this one');
  assert.deepEqual(s.picks, ['P-0002']);
  t.I.ACT['link-kind'](elWith({ 'data-v': 'Person' }));
  t.I.select('PRJ-0001', { tab: 'links' });
  assert.deepEqual(linkSearch(t, '').pressed, ['System'], 'an entry with only one kind starts on it');
});

test('opening another entry clears its Include done and archived box', () => {
  const t = loadInput();
  withEvents(t);
  t.I.select('SYS-0001', { tab: 'links' });
  t.I.CH['link-done']({ checked: true });
  assert.equal(linkSearch(t, 'kick').done, true);
  assert.deepEqual(linkSearch(t, 'kick').picks, ['EV-0001']);
  t.I.select('T-0001', { tab: 'links' });
  const s = linkSearch(t, 'kick');
  assert.equal(s.done, false);
  assert.deepEqual(s.picks, [], 'the archived Meeting is left out again');
});

test('the Proposal the Inbox opens by itself starts its Relationship search afresh too', () => {
  const t = loadInput();
  withEvents(t);
  t.I.select('SYS-0001', { tab: 'links' });
  t.I.ACT['link-kind'](elWith({ 'data-v': 'Event' }));
  t.I.CH['link-done']({ checked: true });
  t.I.go('inbox');
  assert.equal(t.S.sel, 'T-0002');
  t.S.tab = 'links';
  const s = linkSearch(t, '');
  assert.deepEqual([s.pressed, s.done], [['All'], false]);
});

test('on one entry, the Relationship search keeps its filter and box while Relationships are added and removed', () => {
  const t = loadInput(), lines = () => t.S.m.rels.lines.filter(l => /^- /.test(l));
  withEvents(t);
  t.I.select('T-0001', { tab: 'links' });
  t.I.ACT['link-kind'](elWith({ 'data-v': 'Event' }));
  t.I.CH['link-done']({ checked: true });
  t.I.ACT['link-add'](elWith({ 'data-v': 'EV-0001' }));
  assert.deepEqual(lines(), ['- EV-0001 ~ T-0001 {kind: related}']);
  let s = linkSearch(t, 'review');
  assert.deepEqual([s.pressed, s.done], [['Event'], true], 'after adding');
  t.I.ACT['link-add'](elWith({ 'data-v': 'EV-0002' }));
  t.I.ACT['rel-del'](elWith({ 'data-v': lines()[0] }));
  assert.deepEqual(lines(), ['- EV-0002 ~ T-0001 {kind: related}']);
  s = linkSearch(t, 'kick');
  assert.deepEqual([s.pressed, s.done, s.picks], [['Event'], true, ['EV-0001']], 'after removing');
  t.I.select('T-0001', { tab: 'details' });
  t.I.select('T-0001', { tab: 'links' });
  s = linkSearch(t, '');
  assert.deepEqual([s.pressed, s.done], [['Event'], true], 'moving between its tabs keeps them too');
});

test('a prompt on an Event names the people in it', () => {
  const t = loadInput();
  withEvents(t);
  t.I.select('EV-0002', { tab: 'claude' });
  t.I.ACT.prompt(elWith({ 'data-v': 'Prepare an agenda' }));
  assert.equal(t.S.composer['EV-0002'], 'Prepare an agenda (Bo Example): Supplier review');
});

test('Acknowledged on an Event says it has been seen, with its Comments, and Undo brings it back', () => {
  const t = loadInput();
  withEvents(t);
  const waits = () => t.D.model.newEvents().map(e => e.id);
  t.I.ACT['cmt-ack'](elWith({ 'data-id': 'EV-0002' }));
  assert.deepEqual(waits(), ['EV-0003'], 'one with no Comments');
  t.I.ACT['cmt-ack'](elWith({ 'data-id': 'EV-0003' }));
  assert.deepEqual(waits(), []);
  t.D.ops.undoLast();
  assert.deepEqual(waits(), ['EV-0003']);
});

test('Delete on an Event closes its panel and can be undone', () => {
  const t = loadInput();
  withEvents(t);
  t.I.select('EV-0005');
  t.I.ACT['ev-del'](elWith({ 'data-id': 'EV-0005' }));
  assert.deepEqual([t.D.model.event('EV-0005'), t.S.sel, t.S.panel], [null, null, false]);
  t.D.ops.undoLast();
  assert.equal(t.D.model.event('EV-0005').title, 'Site visit');
  t.I.select('EV-0002');
  t.I.ACT['ev-del'](elWith({ 'data-id': 'EV-0002' }));
  assert.deepEqual([t.D.model.event('EV-0002').title, t.S.sel], ['Supplier review', 'EV-0002'], 'the calendar holds this one');
});

// The rows' titles, and the View's title, as places the focus can go
const titled = (t, rows) => { for (const r of rows) t.element('.main [data-k="' + (typeof r === 'string' ? 'r-' + r : r.k) + '"] .t'); t.element('#page-title'); };

test('deleting a Task puts the cursor and the focus on the next row\'s title, or the one before after the last, or the View\'s title', () => {
  const rows = ['T-0001', 'T-0003', 'T-0004'], t = loadInput({ rows }), { I, S, focused } = t;
  withEvents(t); titled(t, rows);
  const del = (id) => { I.select(id); focused.length = 0; I.ACT.del(elWith({ 'data-id': id })); rows.splice(rows.indexOf(id), 1); return [S.cur, S.panel, ...focused]; };
  assert.deepEqual(del('T-0003'), ['r-T-0004', false, '.main [data-k="r-T-0004"] .t']);
  assert.equal(t.D.model.item('T-0003'), null);
  assert.deepEqual(del('T-0004'), ['r-T-0001', false, '.main [data-k="r-T-0001"] .t'], 'after the last, the one before');
  assert.deepEqual(del('T-0001').slice(1), [false, '#page-title'], 'with no row left, the View\'s title');
});

test('deleting a Meeting puts the focus on the next row that isn\'t the Meeting\'s own, or the one before, or the View\'s title', () => {
  const rows = ['T-0001', { k: 'ack-EV-0005', row: 'EV-0005' }, { k: 'prep-EV-0005', row: 'EV-0005' }, 'T-0003'], t = loadInput({ rows }), { I, S, D, focused } = t;
  withEvents(t); titled(t, rows);
  const del = () => { focused.length = 0; I.ACT['ev-del'](elWith({ 'data-id': 'EV-0005' })); return [S.cur, S.panel, ...focused]; };
  I.select('EV-0005', { row: 'ack-EV-0005' });
  assert.deepEqual(del(), ['r-T-0003', false, '.main [data-k="r-T-0003"] .t'], 'past its other row');
  D.ops.undoLast(); rows.pop();
  S.cur = 'prep-EV-0005';
  assert.deepEqual(del(), ['r-T-0001', false, '.main [data-k="r-T-0001"] .t'], 'after the last, the one before');
  D.ops.undoLast(); rows.shift();
  assert.deepEqual(del().slice(1), [false, '#page-title'], 'with no other row, the View\'s title');
});

test('removing a Relationship puts the focus on the next one\'s remove button, or on the Relationship search after the last', () => {
  const t = loadInput(), { I, S, D, focused, element } = t;
  withEvents(t, { rels: '- T-0001 -> SYS-0001 {kind: concerns}\n- T-0001 ~ T-0003 {kind: related}\n- T-0001 ~ T-0004 {kind: related}\n' });
  I.select('T-0001', { tab: 'links' });
  const raws = D.model.relsOf('T-0001').map(r => r.raw), btn = (raw) => '.panel [data-k="sec-linked"] [data-act="rel-del"][data-v="' + raw + '"]';
  assert.equal(raws.length, 3);
  for (const raw of raws) element(btn(raw));
  element('#f-linkq');
  const del = (raw) => { focused.length = 0; I.ACT['rel-del'](elWith({ 'data-v': raw }, { closest: (s) => (s === '[data-k="sec-linked"]' || s === '.panel' ? {} : null) })); return focused.slice(); };
  assert.deepEqual(del(raws[1]), [btn(raws[2])], 'the next one');
  assert.deepEqual(D.model.relsOf('T-0001').map(r => r.raw), [raws[0], raws[2]]);
  assert.deepEqual(del(raws[2]), ['#f-linkq'], 'after the last, the search');
  assert.deepEqual(del(raws[0]), ['#f-linkq']);
  assert.equal(S.sel, 'T-0001');
});

test('removing a System\'s chip puts the focus on the next chip\'s remove button, or on the System search after the last', () => {
  const t = loadInput(), { I, D, focused, element } = t;
  withEvents(t, { rels: '- T-0001 -> SYS-0001 {kind: concerns}\n- T-0001 ~ T-0003 {kind: related}\n- T-0001 -> SYS-0002 {kind: concerns}\n' });
  t.S.m.systems = D.core.eParse('# Systems\n\n- Supplier portal {id: SYS-0001; type: platform; status: live}\n- Store {id: SYS-0002; type: other; status: live}\n'); t.S.ver++;
  I.select('T-0001');
  const raws = D.model.relsOf('T-0001').map(r => r.raw), sys = raws.filter(r => r.includes('SYS-')), btn = (raw) => '.panel [data-k="row-f-sys"] [data-act="rel-del"][data-v="' + raw + '"]';
  for (const raw of raws) element(btn(raw));
  element('#f-sys');
  const del = (raw) => { focused.length = 0; I.ACT['rel-del'](elWith({ 'data-v': raw }, { closest: (s) => (s === '[data-k="row-f-sys"]' || s === '.panel' ? {} : null) })); return focused.slice(); };
  assert.deepEqual(del(sys[0]), [btn(sys[1])], 'the next chip, past a Relationship that isn\'t one');
  assert.deepEqual(del(sys[1]), ['#f-sys'], 'after the last, the search');
  assert.deepEqual(D.model.relsOf('T-0001').map(r => r.raw), [raws[1]]);
});

test('deleting from the Side panel what has no row on the View keeps the cursor, and the focus goes to its row, or the View\'s title', () => {
  const rows = ['T-0001', 'T-0003'], t = loadInput({ rows }), { I, S, focused } = t;
  withEvents(t); titled(t, rows);
  I.select('T-0004'); S.cur = 'r-T-0003'; focused.length = 0;
  I.ACT.del(elWith({ 'data-id': 'T-0004' }));
  assert.equal(t.D.model.item('T-0004'), null);
  assert.deepEqual([S.cur, S.panel, ...focused], ['r-T-0003', false, '.main [data-k="r-T-0003"] .t']);
  I.select('EV-0005'); S.cur = null; focused.length = 0;
  I.ACT['ev-del'](elWith({ 'data-id': 'EV-0005' }));
  assert.equal(t.D.model.event('EV-0005'), null);
  assert.deepEqual([S.cur, S.panel, ...focused], [null, false, '#page-title'], 'with the cursor on no row, the View\'s title');
});

test('opening from the Side panel what has no row on the View leaves the cursor on its row, and closing the panel puts the focus there', () => {
  const rows = ['T-0001', 'T-0003'], t = loadInput({ rows }), { I, S, focused } = t;
  withEvents(t); titled(t, rows);
  S.view = 'next'; S.cur = 'r-T-0003';
  I.ACT.open(elWith({ 'data-id': 'T-0004' }));
  assert.deepEqual([S.sel, S.panel, S.cur], ['T-0004', true, 'r-T-0003']);
  I.ACT.open(elWith({ 'data-id': 'EV-0005' }));
  assert.deepEqual([S.sel, S.cur], ['EV-0005', 'r-T-0003'], 'an Event with no row too');
  focused.length = 0;
  I.closePanel();
  assert.deepEqual([S.panel, S.cur, ...focused], [false, 'r-T-0003', '.main [data-k="r-T-0003"] .t']);
  S.cur = null; I.select('T-0004'); focused.length = 0;
  I.closePanel();
  assert.deepEqual([S.cur, ...focused], [null, '#page-title'], 'with the cursor on no row, the View\'s title');
});

test('a Link to another View naming an Item with no row there leaves no cursor, though the last View\'s page still shows its row', () => {
  const rows = ['T-0001', 'T-0003', 'T-0004'], t = loadInput({ rows }), { I, S, focused, location } = t;
  withEvents(t); titled(t, rows);
  S.view = 'all'; S.cur = 'r-T-0001';
  location.hash = '#/next-actions/T-0004'; I.land();
  assert.deepEqual([S.view, S.sel, S.cur], ['next', 'T-0004', null]);
  rows.splice(rows.indexOf('T-0004'), 1); t.D.files.fire('afterDraw');
  focused.length = 0;
  I.closePanel();
  assert.deepEqual(focused, ['#page-title']);
  rows.push('T-0004'); S.view = 'all'; S.cur = 'r-T-0001';
  I.ACT['home-view'](elWith({ 'data-id': 'T-0003' }));
  assert.deepEqual([S.view, S.sel, S.cur], ['next', 'T-0003', 'r-T-0003'], 'Go to its View, where it has a row, still puts the cursor on it');
});

test('X on an Item in the Side panel with no row on the View keeps the cursor, and puts the focus on its row, or the View\'s title', () => {
  const rows = ['T-0001', 'T-0003'], t = loadInput({ rows }), { I, S, D, focused } = t;
  withEvents(t); titled(t, rows);
  S.view = 'next'; S.cur = 'r-T-0003';
  I.select('T-0004'); focused.length = 0;
  I.onKey(keyOn('x'));
  assert.equal(D.model.whereOf('T-0004'), 'done');
  assert.deepEqual([S.cur, S.panel, focused.at(-1)], ['r-T-0003', false, '.main [data-k="r-T-0003"] .t']);
  D.ops.undoLast();
  assert.equal(D.model.whereOf('T-0004'), 'open');
  assert.equal(S.cur, 'r-T-0003', 'Undo leaves the cursor on its row');
  S.cur = null; I.select('T-0004'); focused.length = 0;
  I.onKey(keyOn('x'));
  assert.deepEqual([S.cur, S.panel, focused.at(-1)], [null, false, '#page-title'], 'with the cursor on no row, the View\'s title');
});

test('a Link to the View naming an Item with no row there leaves the cursor on its row, for a close or a delete from the panel', () => {
  const rows = ['T-0001', 'T-0003'], t = loadInput({ rows }), { I, S, focused, location } = t;
  withEvents(t); titled(t, rows);
  S.view = 'next'; S.cur = 'r-T-0003';
  location.hash = '#/next-actions/T-0004'; I.land();
  assert.deepEqual([S.view, S.sel, S.panel, S.cur], ['next', 'T-0004', true, 'r-T-0003']);
  focused.length = 0;
  I.closePanel();
  assert.deepEqual([S.cur, ...focused], ['r-T-0003', '.main [data-k="r-T-0003"] .t']);
  location.hash = '#/next-actions/T-0004'; I.land();
  focused.length = 0;
  I.ACT.del(elWith({ 'data-id': 'T-0004' }));
  assert.equal(t.D.model.item('T-0004'), null);
  assert.deepEqual([S.cur, S.panel, ...focused], ['r-T-0003', false, '.main [data-k="r-T-0003"] .t']);
});

test('opening an Item that has a row on the View, from the Side panel or by a Link, still moves the cursor to it', () => {
  const rows = ['T-0001', 'T-0003'], t = loadInput({ rows }), { I, S, location } = t;
  withEvents(t); titled(t, rows);
  S.view = 'next'; S.cur = 'r-T-0003';
  I.ACT.open(elWith({ 'data-id': 'T-0001' }));
  assert.equal(S.cur, 'r-T-0001');
  I.closePanel();
  location.hash = '#/next-actions/T-0003'; I.land();
  assert.deepEqual([S.sel, S.cur], ['T-0003', 'r-T-0003']);
});

test('a delete or a removal that doesn\'t go through leaves the cursor and the focus where they were', () => {
  const rows = ['T-0001', 'T-0003', { k: 'r-EV-0005', row: 'EV-0005' }], t = loadInput({ rows }), { I, S, D, focused, element } = t;
  withEvents(t, { rels: '- T-0001 ~ T-0003 {kind: related}\n- T-0001 ~ T-0004 {kind: related}\n' }); titled(t, rows);
  I.select('T-0001', { tab: 'links' });
  const raws = D.model.relsOf('T-0001').map(r => r.raw);
  for (const raw of raws) element('.panel [data-k="sec-linked"] [data-act="rel-del"][data-v="' + raw + '"]');
  element('#f-linkq');
  const rm = (raw) => I.ACT['rel-del'](elWith({ 'data-v': raw }, { closest: (s) => (s === '[data-k="sec-linked"]' || s === '.panel' ? {} : null) }));
  const was = { commit: D.ops.commit, deleteEvent: D.ops.deleteEvent };
  D.ops.commit = () => {}; D.ops.deleteEvent = () => {};
  try {
    S.cur = 'r-T-0001'; focused.length = 0;
    rm(raws[0]);
    I.ACT.del(elWith({ 'data-id': 'T-0003' }));
    I.ACT['ev-del'](elWith({ 'data-id': 'EV-0005' }));
    assert.deepEqual([S.cur, ...focused], ['r-T-0001'], 'refused');
  } finally { Object.assign(D.ops, was); }
  I.select('T-0001', { tab: 'links' });
  rm(raws[0]); focused.length = 0;
  rm(raws[0]);
  assert.deepEqual(focused, [], 'one already removed');
});

test('Ctrl+Z in an empty Relationship or System search is the app\'s Undo, and in one with text or another field is left to the field', () => {
  const t = loadInput(), { I, D } = t;
  withEvents(t, { rels: '- T-0001 ~ T-0003 {kind: related}\n- T-0001 ~ T-0004 {kind: related}\n' });
  I.select('T-0001', { tab: 'links' });
  const n = () => D.model.relsOf('T-0001').length, field = (id, value) => ({ tagName: 'INPUT', type: 'text', id, value, closest: () => null, getAttribute: () => null });
  const rm = () => I.ACT['rel-del'](elWith({ 'data-v': D.model.relsOf('T-0001')[0].raw }, { closest: (s) => (s === '[data-k="sec-linked"]' || s === '.panel' ? {} : null) }));
  // a field typed in since it got the focus; one that wasn't is the app's Undo anyway
  const typed = (el) => { const v = el.value; el.value = v.slice(0, -1); I.onBeforeInput({ target: el, inputType: 'insertText', preventDefault() {} }); el.value = v; return el; };
  const undo = (id, value) => { const ev = keyOn('z', typed(field(id, value)), { ctrlKey: true }); I.onKey(ev); return [n(), ev.defaultPrevented]; };
  rm();
  assert.deepEqual(undo('f-linkq', 'sup'), [1, false], 'with text, the field\'s own');
  assert.deepEqual(undo('f-linkq', ''), [2, true]);
  rm();
  assert.deepEqual(undo('f-sys', ''), [2, true]);
  rm();
  assert.deepEqual(undo('f-sub', 'a'), [1, false], 'another field\'s own');
});

test('what a delete, an acknowledge or a removal puts the focus on is scrolled into view at the next draw', () => {
  const rows = ['T-0001', 'T-0003', 'T-0004'], t = loadInput({ rows }), { I, D, scrolled } = t;
  withEvents(t, { rels: '- T-0001 ~ T-0003 {kind: related}\n- T-0001 ~ T-0004 {kind: related}\n' }); titled(t, rows);
  I.select('T-0003'); I.ACT.del(elWith({ 'data-id': 'T-0003' })); rows.splice(1, 1);
  scrolled.length = 0; D.files.fire('afterDraw');
  assert.deepEqual(scrolled, ['.main [data-k="r-T-0004"] .t'], 'a delete');
  I.select('T-0001', { tab: 'links' }); t.element('#f-linkq');
  I.ACT['rel-del'](elWith({ 'data-v': D.model.relsOf('T-0001')[0].raw }, { closest: (s) => (s === '[data-k="sec-linked"]' || s === '.panel' ? {} : null) }));
  scrolled.length = 0; D.files.fire('afterDraw');
  assert.deepEqual(scrolled, ['#f-linkq'], 'a removal');
  const a = ACK_ROWS(), u = newsEvents(loadInput({ rows: a }));
  u.S.view = 'inbox'; u.element(ACK_BTN('EV-0003'));
  u.I.ACT['cmt-ack'](ackOn('EV-0001'));
  u.scrolled.length = 0; u.D.files.fire('afterDraw');
  assert.deepEqual(u.scrolled, [ACK_BTN('EV-0003')], 'an acknowledge');
});

test('an Event\'s row takes the cursor and the focus back, and clicking it when it is open keeps it', () => {
  const t = loadInput({ rows: ['T-0001', 'EV-0002', 'EV-0003'] });
  withEvents(t);
  t.element('.main [data-k="r-EV-0002"] .t');
  t.element('#panel-top');
  t.I.ACT.open(elWith({ 'data-id': 'EV-0002' }));
  assert.deepEqual([t.S.sel, t.S.cur], ['EV-0002', 'r-EV-0002']);
  t.S.tab = 'links'; t.S.linkQ = 'half typed';
  t.I.ACT.open(elWith({ 'data-id': 'EV-0002' }));
  assert.deepEqual([t.S.tab, t.S.linkQ, t.focused.at(-1)], ['links', 'half typed', '#panel-top']);
  t.I.onKey(keyOn('j'));
  assert.equal(t.S.sel, 'EV-0003', 'J moves on to the next row with the panel open');
  t.I.onKey(keyOn('k'));
  t.I.closePanel();
  assert.equal(t.focused.at(-1), '.main [data-k="r-EV-0002"] .t');
});

test('Go to Calendar from an Event\'s panel goes there with it open', () => {
  const t = loadInput();
  withEvents(t);
  t.I.select('EV-0002');
  t.I.ACT['home-view'](elWith({ 'data-id': 'EV-0002' }));
  assert.deepEqual([t.S.view, t.S.sel], ['calendar', 'EV-0002']);
});

test('done, snooze, merge, accept and dismiss do nothing on an Event, nor to the row under the cursor', () => {
  const t = loadInput({ rows: ['T-0001'] });
  withEvents(t);
  t.S.cur = 'r-T-0001';
  t.I.goAny('EV-0002');
  t.S.cur = 'r-T-0001';
  const before = t.S.ver, said = t.S.toasts.length, text = t.D.core.evSerialize(t.S.m.calendar);
  for (const k of ['x', 'a', 'd']) t.I.onKey(keyOn(k));
  for (const [act, more] of [['done-now', {}], ['snooze', { 'data-v': '1' }], ['convert', {}], ['status', { 'data-v': 'in progress' }], ['del', {}]]) t.I.ACT[act](elWith({ 'data-id': 'EV-0002', ...more }));
  t.I.mergeItems('EV-0002', 'T-0001');
  t.I.mergeItems('T-0001', 'EV-0002');
  assert.deepEqual([t.S.ver, t.S.toasts.length, t.D.core.evSerialize(t.S.m.calendar), t.D.model.whereOf('T-0001')], [before, said, text, 'open']);
  assert.match(t.D.views.vPanel(), /Supplier review/, 'its panel is as it was');
});

test('Snooze follows the folder\'s [working-hours]: a day off moves on to the next working day', () => {
  const t = loadInput();
  const today = t.D.model.todayStr(), shift = n => new Date(Date.parse(today + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const due = shift(3), day = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'][new Date(due + 'T00:00:00Z').getUTCDay()];
  // the only working day is the weekday of today + 3, so a snooze of a day, onto a day off, lands there
  t.D.model.setSettings(t.D.core.readSettings(`[working-hours]\n${day} = "09:00-17:30"\n`));
  t.D.ops.setItemDue('T-0001', '2026-01-05', '10:30');
  t.I.ACT.snooze(elWith({ 'data-id': 'T-0001', 'data-v': '1' }));
  assert.match(t.D.core.serialize(t.S.m.tasks), new RegExp(`T-0001 Order the widgets \\{[^}]*due-date: ${due}; due-time: 10:30`));
  assert.equal(t.S.toasts.at(-1).text, `Snoozed T-0001 to ${t.D.model.fmtDT(due + ' 10:30')}.`);
});

test('search finds an Event and opens it', () => {
  const t = loadInput();
  withEvents(t);
  t.S.dialog = 'palette'; t.S.palQ = 'supplier rev';
  assert.match(t.D.views.page(), /Events<\/div><div class="res"[^>]*>.*?Supplier review.*?Meeting · Mon 2 Mar/);
  assert.match(t.D.views.page(), /Search tasks, events, people, projects and systems/);
  t.I.ACT['pal-pick'](elWith({ 'data-i': '0' }));
  assert.deepEqual([t.S.sel, t.S.dialog], ['EV-0002', null]);
  assert.match(t.D.views.vPanel(), /Supplier review/);
});

// ---------------------------------------------------------------- Events in the Views

// Puts Events and Items in what a concern reads, dated from today. Each spec is [n, kind, title, fields]; start and end are 'day' or 'day time', with the day counted from today.
function datedEvents(t, specs, { items = '', old = [] } = {}) {
  const { S, D } = t, C = D.core, M = D.model, at = (s) => { const [n, time] = String(s).split(' '); return M.addDays(M.todayStr(), +n) + (time ? ' ' + time : ''); };
  const line = ([n, kind, title, f = {}, subs = '']) => {
    const { start, end, ...more } = f, m = { kind };
    if (start !== undefined) m[String(start).includes(' ') ? 'start-datetime' : 'start-date'] = at(start);
    if (end !== undefined) m[String(end).includes(' ') ? 'end-datetime' : 'end-date'] = at(end);
    Object.assign(m, { status: 'scheduled', feed: 'outlook-calendar' }, more);
    return '- EV-' + String(n).padStart(4, '0') + ' ' + title + ' {' + Object.entries(m).map(([k, v]) => k + ': ' + v).join('; ') + '}\n' + subs;
  };
  S.m.calendar = C.evParse('# Calendar\n\n' + specs.map(line).join(''));
  S.m.calarchive = C.evParse('# Calendar archive\n\n' + old.map(line).join(''));
  S.m.tasks = C.parse('# Tasks\n\n<!-- next-id: 9 -->\n' + items.replace(/\{(-?\d+)\}/g, (_, n) => at(n)));
  S.m.inbox = C.parse('# Inbox\n');
  S.ver++;
  return t;
}
const ids = (html) => [...html.matchAll(/data-row="([A-Z]+-\d+)"/g)].map(m => m[1]);
// one section of a View, by its key
const secOf = (html, key) => { const m = new RegExp('<section class="sec" data-k="s-' + key + '".*?</section>').exec(html); return m ? m[0] : ''; };
const viewOf = (t, view, entity = null) => { t.S.view = view; t.S.entity = entity; return t.V.viewFor(); };
const TODAY_ALL = { start: '0 00:00', end: '1 00:00' };

test('Today shows today\'s Meetings in the order they come, and no Focus block or Personal Event', () => {
  const t = datedEvents(loadViews(), [
    [1, 'personal', 'Dentist', TODAY_ALL], [2, 'focus', 'Write the report', { start: 0 }], [3, 'meeting', 'Trade fair', { start: -1, end: 1 }],
    [4, 'meeting', 'Tomorrow\'s sync', { start: '1 09:00', end: '1 09:30' }], [5, 'meeting', 'Free talk', { ...TODAY_ALL, 'show-as': 'free' }],
  ], { items: '- [ ] T-0001 Order the widgets {type: task; due-date: {0}}\n' });
  const v = viewOf(t, 'today'), cal = secOf(v.body, 'cal');
  assert.deepEqual(ids(cal), ['EV-0003', 'EV-0005']);
  assert.match(cal, />Meetings</);
  assert.deepEqual(ids(secOf(v.body, 'duetoday')), ['T-0001'], 'an Event isn\'t due');
  assert.match(v.sub, / · 2 meetings · /);
  assert.doesNotMatch(cal, /type="checkbox"|snooze/, 'nothing to tick or put off');
  assert.match(cal, /role="img" aria-label="Meeting"/);
});

test('Today says nothing about Meetings on a day with none', () => {
  const v = viewOf(datedEvents(loadViews(), [[1, 'focus', 'Write the report', { start: 0 }]]), 'today');
  assert.equal(secOf(v.body, 'cal'), '');
  assert.doesNotMatch(v.sub, /meeting/);
});

test('Today\'s Coming up mixes Meetings with Items, by day and time', () => {
  const t = datedEvents(loadViews(), [[1, 'meeting', 'Sync', { start: '1 10:00', end: '1 10:30' }], [2, 'personal', 'School run', { start: '1 08:30', end: '1 09:00' }], [3, 'meeting', 'Later', { start: '30 10:00' }]],
    { items: '- [ ] T-0001 Order the widgets {type: task; due-date: {1}; due-time: 09:00}\n- [ ] T-0002 Read the memo {type: document; due-date: {1}}\n' });
  const v = viewOf(t, 'today'), c = secOf(v.body, 'coming');
  assert.deepEqual(ids(c), ['T-0002', 'T-0001', 'EV-0001']);
  assert.match(c, /class="b when">Tomorrow 10:00</);
  assert.match(v.sub, /3 coming up/);
});

test('Today and Upcoming leave out Events that are past, cancelled or declined', () => {
  const t = datedEvents(loadViews(), [
    [1, 'meeting', 'Over', { start: '0 00:00', end: '0 00:00' }], [2, 'meeting', 'Yesterday', { start: -1 }], [3, 'meeting', 'Off', { start: 0, status: 'cancelled' }],
    [4, 'meeting', 'Not going', { start: '1 10:00', response: 'declined' }], [5, 'focus', 'No longer', { start: 1, status: 'cancelled' }], [6, 'meeting', 'Invited', { start: 1, response: 'not responded' }], [7, 'meeting', 'No day yet'],
  ], { old: [[8, 'meeting', 'Long ago', { start: -60 }]] });
  for (const view of ['today', 'upcoming']) assert.deepEqual(ids(viewOf(t, view).body), ['EV-0006'], view);
});

test('Upcoming lists Meetings among the Items of each day, with their times, and no other Event', () => {
  const t = datedEvents(loadViews(), [
    [1, 'meeting', 'Sync', { start: '1 10:00', end: '1 10:30' }], [2, 'focus', 'Report', { start: '3 14:00' }], [3, 'meeting', 'Trade fair', { start: -1, end: 1 }],
    [4, 'meeting', 'Conference', { start: 3, end: 5 }], [5, 'meeting', 'Night shift', { start: '4 22:00', end: '5 01:00' }], [6, 'meeting', 'Away day', { start: 4 }], [7, 'personal', 'Day off', { start: 6 }],
  ], { items: '- [ ] T-0001 Order the widgets {type: task; due-date: {1}; due-time: 09:00}\n- [ ] T-0002 Pay {type: task; due-date: {2}}\n' });
  const M = t.D.model, v = viewOf(t, 'upcoming'), day = (n) => secOf(v.body, 'u-' + M.addDays(M.todayStr(), n)), tm = (html) => [...html.matchAll(/class="tm">([^<]*)</g)].map(m => m[1]), on = (n) => M.fmt(M.addDays(M.todayStr(), n));
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(n => ids(day(n))), [['EV-0003'], ['T-0001', 'EV-0001'], ['T-0002'], ['EV-0004'], ['EV-0006', 'EV-0005'], []], 'once each, a running one under today');
  assert.deepEqual([...v.body.matchAll(/data-k="s-u-([^"]+)"/g)].map(m => m[1]), [0, 1, 2, 3, 4].map(n => M.addDays(M.todayStr(), n)), 'in order, with days that only have Meetings, and none with only other Events');
  assert.deepEqual(tm(day(0)), ['Until ' + on(1)]);
  assert.deepEqual(tm(day(1)), ['09:00', '10:00 to 10:30']);
  assert.deepEqual(tm(day(3)), ['All day to ' + on(5)]);
  assert.deepEqual(tm(day(4)), ['All day', '22:00 to ' + on(5) + ', 01:00']);
  assert.match(v.sub, /2 dated items and 5 meetings, by day/);
});

test('an Event\'s row says who it is with, its projects, what is queued, and opens it', () => {
  const t = datedEvents(loadViews(), [[1, 'meeting', 'Budget <review>', { start: '1 10:00', projects: 'PRJ-0001', 'people-involved': 'Ann Example, Bo Example', response: 'tentative' }, '  - description: Agree the figures\n']]);
  t.S.m.asks = t.D.core.aParse('# Ask\n\n- EV-0001 {requested-datetime: 2026-01-01 09:00}\n    Book the room\n');
  t.S.m.drafts = [{ name: 'EV-0001-agenda.md' }];
  t.S.ver++;
  let r = secOf(viewOf(t, 'today').body, 'coming');
  assert.match(r, /class="t" data-act="open" data-id="EV-0001">.*Budget &lt;review&gt;/);
  assert.match(r, /class="meta">Widgets · Ann Example, Bo Example</);
  assert.match(r, /class="sum">Agree the figures</);
  for (const w of ['1 for agent', 'Draft ready', 'Tentative']) assert.ok(r.includes(w), w);
  assert.match(r, /<span class="id">EV-0001</);
  t.S.sel = 'EV-0001'; t.S.panel = true;
  r = secOf(viewOf(t, 'today').body, 'coming');
  assert.match(r, /class="row sel" data-k="r-EV-0001" data-row="EV-0001"/);
  assert.match(r, /aria-current="true"/);
});

test('a free Meeting\'s row says Free, and it can still be the next one', () => {
  const free = { 'show-as': 'free' }, t = datedEvents(loadViews(), [
    [1, 'meeting', 'Webinar', { start: '1 09:00', ...free }], [2, 'meeting', 'Sync', { start: '1 10:00' }], [3, 'meeting', 'Open day', { start: '1 11:00', response: 'tentative', ...free }],
    [5, 'meeting', 'Off', { start: '1 12:00', status: 'cancelled', projects: 'PRJ-0001', ...free }]]);
  const words = (id, html) => [...new RegExp('data-row="' + id + '".*?<span class="id">').exec(html)[0].matchAll(/class="b(?: \w+)?">([^<]*)</g)].map(m => m[1]).filter(w => /^(Free|Tentative|Cancelled)$/.test(w));
  const b = viewOf(t, 'upcoming').body;
  assert.deepEqual(['EV-0001', 'EV-0002', 'EV-0003'].map(id => words(id, b)), [['Free'], [], ['Tentative', 'Free']]);
  assert.deepEqual(words('EV-0005', t.V.rowsOf([t.D.model.event('EV-0005')], {}).join('')), ['Cancelled'], 'a cancelled one takes no time anyway');
  t.S.view = 'today';
  assert.match(t.V.page(), /Next: Tomorrow 09:00, Webinar/);
});

test('an Event is in no list of things to do', () => {
  const t = datedEvents(loadViews(), [[1, 'meeting', 'Sync', { start: 0 }], [2, 'meeting', 'Old sync', { start: -3 }], [3, 'focus', 'Report', { start: 1 }]]);
  for (const view of ['next', 'waiting', 'all', 'done', 'fyi', 'review']) assert.doesNotMatch(viewOf(t, view).body, /EV-\d/, view);
  assert.equal(t.D.model.counts().today, 0);
});

test('the Meetings card counts the Meetings left today and names the next one, and only Meetings', () => {
  const card = (specs) => { const t = datedEvents(loadViews(), specs); t.S.view = 'today'; const m = /<button type="button" class="card"([^>]*)><span class="k">Meetings<\/span><span class="v">([^<]*)<\/span><span class="s">([^<]*)</.exec(t.V.page()); return [m[1].trim(), m[2], m[3]]; };
  assert.deepEqual(card([]), ['data-act="go" data-v="upcoming"', 'None today', 'Nothing scheduled']);
  assert.deepEqual(card([[1, 'focus', 'Report', { start: 0 }], [2, 'personal', 'Dentist', TODAY_ALL], [3, 'meeting', 'Off', { start: 0, status: 'cancelled' }]]), ['data-act="go" data-v="upcoming"', 'None today', 'Nothing scheduled']);
  assert.deepEqual(card([[1, 'meeting', 'Sync', { start: '1 10:00', end: '1 10:30' }], [2, 'meeting', 'Later', { start: '2 10:00' }], [3, 'meeting', 'Running', TODAY_ALL]]), ['data-act="open" data-id="EV-0001"', '1 today', 'Next: Tomorrow 10:00, Sync']);
  assert.deepEqual(card([[1, 'meeting', 'Running', TODAY_ALL], [2, 'meeting', 'Over', { start: '0 00:00', end: '0 00:00' }]]), ['data-act="open" data-id="EV-0001"', '1 left today', 'Now: Running']);
  assert.deepEqual(card([[2, 'meeting', 'Over', { start: '0 00:00', end: '0 00:00' }]]), ['data-act="go" data-v="upcoming"', 'None left today', 'Nothing scheduled']);
});

// ---------------------------------------------------------------- the Calendar View

const secKeys = (html) => [...html.matchAll(/<section class="sec" data-k="s-([^"]+)"/g)].map(m => m[1]);
const dayKey = (t, n) => 'c-' + t.D.model.addDays(t.D.model.todayStr(), n);
const times = (html) => [...html.matchAll(/class="tm">([^<]*)</g)].map(m => m[1]);

test('the Calendar View lists every Event that is not archived once, by day, the past ones above today', () => {
  const t = datedEvents(loadViews(), [
    [1, 'meeting', 'Sync', { start: '2 10:00', end: '2 10:30' }], [2, 'focus', 'Report', { start: '2 14:00' }], [3, 'personal', 'Dentist', { start: 2 }],
    [4, 'meeting', 'Last week', { start: '-7 09:00', end: '-7 10:00' }], [5, 'meeting', 'Over', { start: '0 00:00', end: '0 00:00' }], [6, 'personal', 'Yesterday', { start: -1 }],
  ], { old: [[8, 'meeting', 'Long ago', { start: -60 }]], items: '- [ ] T-0001 Order the widgets {type: task; due-date: {2}}\n' });
  const v = viewOf(t, 'calendar');
  assert.equal(v.title, 'Calendar');
  assert.deepEqual(secKeys(v.body), [-7, -1, 0, 2].map(n => dayKey(t, n)));
  assert.deepEqual([-7, -1, 0, 2].map(n => ids(secOf(v.body, dayKey(t, n)))), [['EV-0004'], ['EV-0006'], ['EV-0005'], ['EV-0003', 'EV-0001', 'EV-0002']]);
  assert.match(secOf(v.body, dayKey(t, 0)), />Today, /);
  assert.match(secOf(v.body, dayKey(t, -1)), />Yesterday, /);
  assert.match(v.sub, /^4 events from today · 2 earlier$/);
});

test('the Calendar View puts an Event of several days under its first day, or today while it is on', () => {
  const t = datedEvents(loadViews(), [
    [1, 'meeting', 'Trade fair', { start: -2, end: 1 }], [2, 'meeting', 'Over', { start: -5, end: -3 }], [3, 'personal', 'Trip', { start: 3, end: 6 }],
    [4, 'meeting', 'Breakfast', { start: '0 07:00', end: '0 07:30' }], [5, 'personal', 'Birthday', { start: 0 }], [6, 'personal', 'To midnight', { start: '-1 22:00', end: '0 00:00' }], [7, 'focus', 'Late', { start: '3 23:00', end: '4 01:00' }],
    [8, 'personal', 'Over since', { start: '-2 23:00', end: '0 00:01' }], [9, 'personal', 'All but over', { start: '-2 23:00', end: '0 23:59' }],
  ]);
  const b = viewOf(t, 'calendar').body, at = (n) => secOf(b, dayKey(t, n)), on = (n) => t.D.model.fmt(t.D.model.addDays(t.D.model.todayStr(), n));
  assert.deepEqual([-5, -2, -1, 0, 3].map(n => ids(at(n))), [['EV-0002'], ['EV-0008'], ['EV-0006'], ['EV-0001', 'EV-0009', 'EV-0005', 'EV-0004'], ['EV-0003', 'EV-0007']]);
  assert.deepEqual(times(at(0)), ['Until ' + on(1), 'Until ' + on(0) + ', 23:59', 'All day', '07:00 to 07:30']);
  assert.deepEqual(times(at(-2)), ['23:00 to ' + on(0) + ', 00:01'], 'it ended earlier today');
  assert.deepEqual(times(at(-5)), ['All day to ' + on(-3)], 'it is over, so it isn\'t "Until" anything');
  assert.deepEqual(times(at(3)), ['All day to ' + on(6), '23:00 to ' + on(4) + ', 01:00']);
});

test('the Calendar View always has today, and shows an Event with no day it can read', () => {
  const none = viewOf(datedEvents(loadViews(), []), 'calendar');
  assert.match(none.body, /class="empty">Nothing is in your calendar\.</);
  const t = datedEvents(loadViews(), [[1, 'meeting', 'No day yet'], [2, 'meeting', 'Sync', { start: 1 }]]), b = viewOf(t, 'calendar').body;
  t.D.model.event('EV-0001').meta['start-date'] = 'soon';
  assert.deepEqual(secKeys(b), [dayKey(t, 0), dayKey(t, 1), 'c-nodate']);
  assert.match(secOf(b, dayKey(t, 0)), /class="empty">Nothing today\.</);
  assert.deepEqual(ids(secOf(viewOf(t, 'calendar').body, 'c-nodate')), ['EV-0001']);
});

// Dates in the right shape that are no day in the calendar: month 13, day 45, 31 February and 29 February in a year that has none.
// The first four would roll over to days to come, the last four to days gone.
const NOT_A_DAY = ['2026-13-01', '2026-12-45', '2027-02-31', '2027-02-29'], NOT_A_DAY_PAST = ['2025-13-01', '2025-12-45', '2026-02-31', '2026-02-29'];
const undatedTasks = (dates, from) => dates.map((d, k) => `- [ ] T-${String(from + k).padStart(4, '0')} Not a day ${d} {type: task; due-date: ${d}}\n`).join('');

test('Upcoming and Today show a Task due on a date that isn\'t in the calendar as having no date, and never as overdue', () => {
  const t = datedEvents(loadViews(), [], { items: '- [ ] T-0001 Order the widgets {type: task; due-date: {3}}\n' + undatedTasks(NOT_A_DAY, 2) + undatedTasks(NOT_A_DAY_PAST, 6) });
  const M = t.D.model, up = viewOf(t, 'upcoming');
  assert.deepEqual(ids(up.body), ['T-0001'], 'under no day, and not overdue');
  assert.deepEqual([...up.body.matchAll(/data-k="s-u-([^"]+)"/g)].map(m => m[1]), [M.addDays(M.todayStr(), 3), 'nodate']);
  assert.match(secOf(up.body, 'u-nodate'), /8 actions with no due date/);
  assert.equal(up.sub, '1 dated item, by day', 'the 8 with no date are not counted');
  const today = viewOf(t, 'today');
  assert.equal(secOf(today.body, 'overdue'), '');
  assert.doesNotMatch(today.sub, /overdue/);
  assert.deepEqual(ids(secOf(today.body, 'coming')), ['T-0001']);
  assert.equal(M.counts().upcoming, 1);
});

test('the Calendar View puts an Event on a date that isn\'t in the calendar under No date, and Today and Upcoming leave it out', () => {
  const t = datedEvents(loadViews(), [[1, 'meeting', 'Day 31', { start: 1 }], [2, 'meeting', 'Month 13', { start: '1 10:00' }], [3, 'meeting', 'Sync', { start: '1 11:00' }], [4, 'meeting', 'Leap day', { start: -1 }]]);
  const set = (id, k, v) => { const m = t.D.model.event(id).meta; delete m['start-date']; delete m['start-datetime']; m[k] = v; };
  set('EV-0001', 'start-date', '2027-02-31');
  set('EV-0002', 'start-datetime', '2026-13-01 10:00');
  set('EV-0004', 'start-date', '2026-02-29');
  t.S.ver++;
  const b = viewOf(t, 'calendar').body;
  assert.deepEqual(secKeys(b), [dayKey(t, 0), dayKey(t, 1), 'c-nodate']);
  assert.deepEqual(ids(secOf(b, 'c-nodate')).sort(), ['EV-0001', 'EV-0002', 'EV-0004']);
  for (const view of ['today', 'upcoming']) assert.deepEqual(ids(viewOf(t, view).body), ['EV-0003'], view);
  assert.equal(t.D.model.dayLabel(t.D.model.event('EV-0002')), '2026-13-01 10:00', 'as written, not as the day it would roll over to');
  assert.equal(t.D.model.dayLabel(t.D.model.event('EV-0001')), '2027-02-31');
});

test('Done puts an Item done on a date that isn\'t in the calendar under Undated, after the dated ones', () => {
  const t = loadViews(), M = t.D.model;
  const done = (n, d) => `- [x] T-000${n} Done ${d} {type: task; done-date: ${d}}\n`;
  t.S.m.done = t.D.core.parse('# Done\n\n' + done(1, '2026-13-45') + done(2, M.todayStr()) + done(3, '2027-02-31') + done(4, '2024-02-29'));
  t.S.ver++;
  const b = viewOf(t, 'done').body, keys = secKeys(b);
  assert.deepEqual(keys.slice(-1), ['d-Undated']);
  assert.deepEqual(ids(secOf(b, 'd-Undated')), ['T-0003', 'T-0001']);
  assert.ok(keys.includes('d-February 2024'), 'a leap day is a day');
});

test('quick add keeps a date that isn\'t in the calendar as words of the title', () => {
  const t = loadViews(), M = t.D.model, now = Date.now;
  try {
    Date.now = () => Date.UTC(2026, 11, 10, 12);
    for (const [text, title] of [['Call Ann 31 feb', 'Call Ann 31 feb'], ['Pay 2027-02-31', 'Pay 2027-02-31'], ['Pay 2026-13-01', 'Pay 2026-13-01'], ['Pay 2026-12-45', 'Pay 2026-12-45'], ['Pay 29 feb', 'Pay 29 feb'], ['Pay 2027-02-29', 'Pay 2027-02-29']]) {
      const q = M.parseQuick(text);
      assert.deepEqual([q.title, q.date], [title, ''], text);
    }
    assert.deepEqual([M.parseQuick('Pay 2028-02-29').date, M.parseQuick('Pay 28 feb').date], ['2028-02-29', '2027-02-28']);
    assert.deepEqual([M.parseQuick('Pay 31 feb 10:00').title, M.parseQuick('Pay 31 feb 10:00').date], ['Pay 31 feb', '2026-12-10'], 'a time alone is for today');
    Date.now = () => Date.UTC(2027, 11, 1, 12);
    assert.deepEqual([M.parseQuick('Pay 29 feb').title, M.parseQuick('Pay 29 feb').date], ['Pay', '2028-02-29'], 'the next 29 February is in a leap year');
  } finally { Date.now = now; }
});

test('the Inbox lists a Proposal received on a date that isn\'t in the calendar last, with the undated', () => {
  const D = loadModel(), M = withData(D);
  M.S.m = { ...M.S.m, inbox: D.core.parse('# Inbox\n\n' + [
    '- [ ] T-0002 Month 13 {received-datetime: 2026-13-01 09:00}', '- [ ] T-0003 Undated {type: task}', '- [ ] T-0004 October {received-datetime: 2026-10-02 09:00}',
    '- [ ] T-0005 31 February {received-date: 2027-02-31}', '- [ ] T-0006 A leap day {received-date: 2024-02-29}',
  ].join('\n') + '\n') };
  assert.deepEqual(M.inboxList().map(i => i.id), ['T-0006', 'T-0004', 'T-0002', 'T-0003', 'T-0005']);
});

test('an Event on a date that isn\'t in the calendar says nothing of how far away it is', () => {
  const D = loadModel(), M = withData(D);
  const ev = (start) => ({ id: 'EV-0001', meta: { kind: 'meeting', status: 'scheduled', 'start-datetime': start, 'end-datetime': start.slice(0, 11) + '10:30' }, subs: [] });
  for (const s of ['2027-02-31 10:00', '2026-13-01 10:00', '2027-02-29 10:00', 'soon 10:00']) assert.equal(M.evAway(ev(s)), '', s);
  assert.equal(M.evAway(ev(M.todayStr() + ' 10:00')), 'today');
});

test('the Calendar View shows each Event\'s kind and response, and strikes through a cancelled or declined one there only', () => {
  const t = datedEvents(loadViews(), [
    [1, 'meeting', 'Yes', { start: '1 10:00', response: 'accepted' }], [2, 'meeting', 'No', { start: '1 11:00', response: 'declined' }], [3, 'focus', 'Off', { start: '1 12:00', status: 'cancelled' }],
    [4, 'personal', 'Birthday', { start: 1, 'show-as': 'free' }], [5, 'meeting', 'Maybe', { start: '1 13:00', response: 'not responded', 'show-as': 'free' }], [6, 'meeting', 'Called off', { start: '1 14:00', status: 'cancelled', response: 'tentative' }],
  ]);
  const b = viewOf(t, 'calendar').body, row = (id) => new RegExp('<div class="row[^>]*data-row="' + id + '".*?<span class="id">').exec(b)[0];
  const words = (id) => [...row(id).matchAll(/class="b(?: \w+)?">([^<]*)</g)].map(m => m[1]), off = (id) => /^<div class="row[^"]* off[ "]/.test(row(id));
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(n => words('EV-000' + n)), [['Accepted'], ['Declined'], ['Cancelled'], ['Free'], ['Not responded', 'Free'], ['Cancelled', 'Tentative']]);
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(n => off('EV-000' + n)), [false, true, true, false, false, true]);
  for (const [id, w] of [['EV-0001', 'Meeting'], ['EV-0003', 'Focus block'], ['EV-0004', 'Personal event']]) assert.ok(row(id).includes('aria-label="' + w + '"'), w);
  assert.doesNotMatch(t.V.rowsOf([t.D.model.event('EV-0002')], {}).join(''), / off[ "]/);
});

test('the Calendar View filters by kind and project, and a project counts those under it', () => {
  const t = datedEvents(loadViews(), [
    [1, 'meeting', 'Sync', { start: 1, projects: 'PRJ-0001' }], [2, 'focus', 'Report', { start: 1, projects: 'PRJ-0002' }], [3, 'personal', 'Dentist', { start: 1 }], [4, 'meeting', 'Old sync', { start: -2 }],
  ]);
  t.S.m.projects = t.D.core.eParse('# Projects\n\n- Widgets {id: PRJ-0001; type: project; status: active}\n- Widget box {id: PRJ-0002; type: deliverable; status: active; parent: PRJ-0001}\n- Other {id: PRJ-0003; type: project; status: active}\n');
  t.S.ver++;
  const shown = (kind, prj) => { t.S.cf = { kind, prj }; return ids(viewOf(t, 'calendar').body); };
  assert.deepEqual(shown('', ''), ['EV-0004', 'EV-0001', 'EV-0002', 'EV-0003']);
  assert.deepEqual(shown('meeting', ''), ['EV-0004', 'EV-0001']);
  assert.deepEqual(shown('focus', ''), ['EV-0002']);
  assert.deepEqual(shown('personal', ''), ['EV-0003']);
  assert.deepEqual(shown('', 'PRJ-0001'), ['EV-0001', 'EV-0002']);
  assert.deepEqual(shown('meeting', 'PRJ-0001'), ['EV-0001']);
  assert.deepEqual(shown('', 'PRJ-0003'), []);
  const v = viewOf(t, 'calendar');
  assert.match(v.body, /class="empty">Nothing matches\.</);
  assert.match(v.tools, /<select id="cf-kind"[^>]*data-ch="cf-kind">.*All kinds.*Meetings.*Focus blocks.*Personal events/);
  assert.match(v.tools, /<select id="cf-prj"[^>]*data-ch="cf-prj">.*All projects.*<option value="PRJ-0003" selected>Other</);
  assert.equal(v.tools.includes('cf-tag'), false, 'an Event has no tags');
});

test('the archive is the newest first, by month, in lots, and takes the same filters', () => {
  const old = [[1, 'meeting', 'Older', { start: '2025-01-10' }], [2, 'focus', 'Newer', { start: '2025-03-04' }], [3, 'meeting', 'Newest', { start: '2025-03-20' }], [4, 'meeting', 'No day']];
  const t = datedEvents(loadViews(), [[9, 'meeting', 'Sync', { start: 1 }]], { old }), M = t.D.model;
  ['2025-01-10 09:00', '2025-03-04 09:00', '2025-03-20 09:00'].forEach((d, i) => { const m = M.event('EV-000' + (i + 1)).meta; delete m['start-date']; m['start-datetime'] = d; });
  t.S.calOld = true;
  let v = viewOf(t, 'calendar');
  assert.deepEqual(secKeys(v.body), ['a-March 2025', 'a-January 2025', 'a-Undated']);
  assert.deepEqual(ids(v.body), ['EV-0003', 'EV-0002', 'EV-0001', 'EV-0004']);
  assert.match(v.sub, /^4 archived events · newest first$/);
  assert.match(v.body, /class="b when">Thu 20 Mar 2025 09:00</);
  assert.doesNotMatch(v.body, /done-more/);
  t.S.cf = { kind: 'focus', prj: '' };
  assert.deepEqual(ids(viewOf(t, 'calendar').body), ['EV-0002']);
  t.S.cf = { kind: 'personal', prj: '' };
  assert.match(viewOf(t, 'calendar').body, /Nothing matches\./);
  t.S.cf = { kind: '', prj: '' }; t.S.doneLimit = 2;
  v = viewOf(t, 'calendar');
  assert.deepEqual(ids(v.body), ['EV-0003', 'EV-0002']);
  assert.match(v.body, /data-act="done-more"[^>]*>Show 2 more</);
  const none = datedEvents(loadViews(), []);
  none.S.calOld = true;
  assert.match(viewOf(none, 'calendar').body, /Events move here once they ended more than 30 days ago\./);
});

test('the Calendar View switches between the calendar and the archive', () => {
  const t = datedEvents(loadViews(), []), seg = () => [...viewOf(t, 'calendar').tools.matchAll(/data-act="cal-show" data-v="(\w*)" aria-pressed="(\w+)">([^<]*)</g)].map(m => m.slice(1));
  assert.deepEqual(seg(), [['', 'true', 'Calendar'], ['archive', 'false', 'Archive']]);
  t.S.calOld = true;
  assert.deepEqual(seg(), [['', 'false', 'Calendar'], ['archive', 'true', 'Archive']]);
});

test('a Calendar Link carries its filters and whether it shows the archive', () => {
  const { L, S } = loadLinks();
  S.view = 'calendar';
  assert.equal(L.linkNow(), 'calendar');
  assert.equal(L.linkQuery(), '');
  S.cf.kind = 'focus'; S.cf.prj = 'PRJ-0001'; S.calOld = true;
  assert.equal(L.linkQuery(), '?kind=focus&project=PRJ-0001&show=archive');
});

// The page on a small calendar: one Event yesterday, one tomorrow, one in the archive.
const onCalendar = (o) => {
  const t = datedEvents(loadInput(o), [[1, 'meeting', 'Yesterday', { start: '-1 10:00' }], [2, 'focus', 'Tomorrow', { start: '1 10:00' }]], { old: [[3, 'meeting', 'Long ago', { start: '-60 10:00' }]] });
  t.today = '.main [data-k="s-c-' + t.D.model.todayStr() + '"]';
  for (const sel of [t.today, '#page-title', '#panel-top']) t.element(sel);
  for (const n of [1, 2, 3]) t.element('.main [data-k="r-EV-000' + n + '"]');
  t.draw = () => { t.scrolled.length = 0; t.D.files.fire('afterDraw'); return t.scrolled.slice(); };
  return t;
};

test('landing on a Calendar Link opens it with its filters, or says what it doesn\'t know', () => {
  const t = onCalendar({ hash: '#/calendar?kind=personal&project=prj-0001&show=archive' });
  t.I.land();
  assert.deepEqual([t.S.view, { ...t.S.cf }, t.S.calOld], ['calendar', { kind: 'personal', prj: 'PRJ-0001' }, true]);
  const bad = onCalendar({ hash: '#/calendar?kind=party' });
  bad.I.land();
  assert.deepEqual([bad.S.view, bad.S.cf.kind], ['calendar', '']);
  assert.match(bad.S.toasts[0].text, /doesn’t know kind=party/);
});

test('an Event\'s Link opens it on the Calendar View, in the archive if that is where it is', () => {
  for (const [hash, old] of [['#/EV-0003', true], ['#/calendar/EV-0003', true], ['#/EV-0002', false], ['#/calendar/EV-0002?show=archive', false]]) {
    const t = onCalendar({ hash, store: { 'discerny-calendar': '{"kind":"personal"}' } });
    t.I.land();
    assert.deepEqual([t.S.view, t.S.sel, t.S.calOld, t.S.cf.kind], ['calendar', hash.match(/EV-\d+/)[0], old, ''], hash);
    assert.equal(t.D.links.nav.offView, null);
    assert.ok(ids(t.D.views.viewFor().body).includes(t.S.sel), hash);
    assert.equal(t.draw().at(-1), '.main [data-k="r-' + t.S.sel + '"]');
  }
  const t = onCalendar();
  t.I.select('EV-0003');
  t.I.ACT['home-view'](elWith({ 'data-id': 'EV-0003' }));
  assert.deepEqual([t.S.view, t.S.sel, t.S.calOld], ['calendar', 'EV-0003', true]);
});

test('Go to Calendar clears filters that hide the Event, and keeps the rest', () => {
  for (const [kind, after] of [['personal', ''], ['focus', 'focus']]) {
    const t = onCalendar({ store: { 'discerny-calendar': '{"kind":"' + kind + '"}' } });
    t.I.select('EV-0002');
    t.I.ACT['home-view'](elWith({ 'data-id': 'EV-0002' }));
    assert.equal(t.S.cf.kind, after);
    assert.ok(ids(t.D.views.viewFor().body).includes('EV-0002'));
  }
});

test('a Link to an old archived Event loads the archive as far as its row', () => {
  const t = datedEvents(loadInput({ hash: '#/EV-0070' }), [], { old: Array.from({ length: 130 }, (_, k) => [k + 1, 'meeting', 'Old', { start: -60 - k }]) });
  t.I.land();
  assert.equal(t.S.doneLimit, 120);
  assert.ok(ids(t.D.views.viewFor().body).includes('EV-0070'));
});

// The page with one Next action, in Widgets and tagged Lab, beside a second project, and Next actions filtered as nf says.
const onNext = ({ nf = {}, hash = '' } = {}) => {
  const t = loadInput({ hash, store: { 'discerny-next': JSON.stringify(nf) } }), C = t.D.core;
  t.S.m.tasks = C.parse('# Tasks\n\n<!-- next-id: 9 -->\n- [ ] T-0001 Order the widgets {type: task; projects: PRJ-0001; tags: Lab}\n');
  t.S.m.projects = C.eParse('# Projects\n\n- Widgets {id: PRJ-0001; type: project; status: active}\n- Other {id: PRJ-0002; type: project; status: active}\n');
  t.S.ver++;
  return t;
};

test('Go to Next actions clears the project and tag filters that hide the Item, and keeps those that don\'t', () => {
  for (const [nf, after] of [
    [{ prj: 'PRJ-0002', tag: '' }, { prj: '', tag: '' }],
    [{ prj: '', tag: 'Audit' }, { prj: '', tag: '' }],
    [{ prj: 'PRJ-0001', tag: 'Audit' }, { prj: 'PRJ-0001', tag: '' }],
    [{ prj: 'PRJ-0002', tag: 'Lab' }, { prj: '', tag: 'Lab' }],
    [{ prj: 'PRJ-0001', tag: 'Lab' }, { prj: 'PRJ-0001', tag: 'Lab' }],
  ]) {
    const t = onNext({ nf });
    t.I.select('T-0001');
    t.I.ACT['home-view'](elWith({ 'data-id': 'T-0001' }));
    assert.deepEqual([t.S.view, t.S.sel, { ...t.S.nf }], ['next', 'T-0001', after], JSON.stringify(nf));
    assert.ok(ids(t.D.views.viewFor().body).includes('T-0001'), JSON.stringify(nf));
    assert.equal(t.D.links.nav.offView, null);
  }
});

test('a Link to a Next action, bare or naming Next actions with filters that hide it, shows its row', () => {
  for (const hash of ['#/T-0001', '#/next-actions/T-0001?project=PRJ-0002', '#/next-actions/T-0001?project=PRJ-0001&tag=Audit', '#/next-actions/T-0001?tag=Audit']) {
    const t = onNext({ hash, nf: { prj: 'PRJ-0002', tag: 'Audit' } });
    t.I.land();
    assert.deepEqual([t.S.view, t.S.sel], ['next', 'T-0001'], hash);
    assert.ok(ids(t.D.views.viewFor().body).includes('T-0001'), hash);
    assert.equal(t.D.links.nav.offView, null, hash);
  }
  const t = onNext({ hash: '#/next-actions/T-0001?project=PRJ-0001' });
  t.I.land();
  assert.equal(t.S.nf.prj, 'PRJ-0001', 'a filter that doesn\'t hide it stays');
});

// The page with 130 Done Items, the newest first, so T-0070 is 61st.
const onDone = (o) => {
  const t = loadInput(o);
  t.S.m.tasks = t.D.core.parse('# Tasks\n');
  t.S.m.done = t.D.core.parse('# Done\n\n' + Array.from({ length: 130 }, (_, k) => '- [x] T-' + String(k + 1).padStart(4, '0') + ' Old {type: task; done-date: ' + t.D.model.addDays('2026-01-01', k) + '}\n').join(''));
  t.S.ver++;
  return t;
};

test('a Link to an old Done Item, bare or naming Done, loads Done as far as its row, as Go to Done does', () => {
  for (const hash of ['#/T-0070', '#/done/T-0070']) {
    const t = onDone({ hash });
    t.I.land();
    assert.deepEqual([t.S.view, t.S.sel, t.S.doneLimit], ['done', 'T-0070', 120], hash);
    assert.ok(ids(t.D.views.viewFor().body).includes('T-0070'), hash);
    assert.equal(t.D.links.nav.offView, null, hash);
  }
  const t = onDone();
  t.I.select('T-0001');
  t.I.ACT['home-view'](elWith({ 'data-id': 'T-0001' }));
  assert.deepEqual([t.S.view, t.S.doneLimit], ['done', 180]);
  assert.ok(ids(t.D.views.viewFor().body).includes('T-0001'));
  const n = onDone({ hash: '#/T-0130' });
  n.I.land();
  assert.equal(n.S.doneLimit, 60, 'one of the newest 60 loads no more');
});

// The page with an Item on every View that has rows, the page's rows those the View draws, and draw() -> what it scrolled to
// since the last draw, the draws a Link makes as it lands included.
const onEvery = (o) => {
  const t = loadInput(o), C = t.D.core, day = (n) => t.D.model.addDays(t.D.model.todayStr(), n);
  t.S.m.tasks = C.parse('# Tasks\n\n<!-- next-id: 9 -->\n' +
    '- [ ] T-0001 Order the widgets {type: task; due-date: ' + day(0) + '; projects: PRJ-0001; people-involved: Bob Example}\n  - comment: {added-datetime: 2026-01-01 09:00; author: email; acknowledged: no}\n    News\n' +
    '- [ ] T-0003 The quote {type: task; status: waiting; waiting-on: Bob Example; due-date: ' + day(2) + '}\n' +
    '- [ ] T-0004 The newsletter {type: fyi}\n' +
    '- [ ] T-0005 Fix the login {type: task}\n');
  t.S.m.done = C.parse('# Done\n\n- [x] T-0006 Old work {type: task; done-date: ' + day(-3) + '}\n');
  t.S.m.people = C.pParse('# People\n\n## Us\n- Ann Example {id: P-0001}\n- Bob Example {id: P-0002}\n');
  t.S.m.systems = C.eParse('# Systems\n\n- Portal {id: SYS-0001; type: platform}\n');
  t.S.m.rels = C.rParse('- T-0005 -> SYS-0001 {kind: concerns}\n');
  t.S.m.calendar = C.evParse('# Calendar\n\n- EV-0001 Supplier review {kind: meeting; start-datetime: ' + day(1) + ' 10:00; end-datetime: ' + day(1) + ' 11:00; status: scheduled; people-involved: Bob Example}\n');
  t.S.ver++;
  const rows = () => [...t.D.views.viewFor().body.matchAll(/data-k="([^"]*)" data-row="([^"]*)"/g)].map(m => ({ k: m[1], row: m[2] }));
  t.document.querySelectorAll = (sel) => (sel === 'textarea.fit' ? [] : rows()).map(r => ({ getAttribute: (a) => (a === 'data-k' ? r.k : r.row) }));
  const find = t.document.querySelector;
  t.document.querySelector = (sel) => {
    const k = (sel.match(/^\.main \[data-k="([^"]*)"\]$/) || [])[1], id = (sel.match(/data-row="([^"]*)"/) || [])[1];
    if (k && rows().some(r => r.k === k) || id && rows().some(r => r.row === id)) return find(sel) || t.element(sel);
    return find(sel);
  };
  t.draw = () => { t.D.files.fire('afterDraw'); const s = t.scrolled.slice(); t.scrolled.length = 0; return s; };
  return t;
};

test('a Link that names a View and an Item scrolls to the Item\'s row there, on every View with rows, and the cursor is on it', () => {
  for (const [hash, k] of [
    ['#/upcoming/T-0001', 'r-T-0001'], ['#/upcoming/EV-0001', 'r-EV-0001'], ['#/next-actions/T-0001', 'r-T-0001'], ['#/today/T-0001', 'r-T-0001'],
    ['#/waiting-for/T-0003', 'r-T-0003'], ['#/fyi/T-0004', 'r-T-0004'], ['#/all-items/T-0005', 'r-T-0005'], ['#/inbox/T-0002', 'r-T-0002'],
    ['#/inbox/T-0001', 'ack-T-0001'], ['#/done/T-0006', 'r-T-0006'], ['#/calendar/EV-0001', 'r-EV-0001'], ['#/PRJ-0001/T-0001', 'r-T-0001'],
    ['#/P-0002/T-0003', 'r-T-0003'], ['#/SYS-0001/T-0005', 'r-T-0005'], ['#/T-0005', 'r-T-0005'],
  ]) {
    const t = onEvery({ hash });
    t.I.land();
    assert.ok(t.D.views.viewFor().body.includes('data-k="' + k + '"'), hash);
    assert.equal(t.S.sel, hash.match(/(T|EV)-\d+/)[0], hash);
    assert.deepEqual(t.draw(), ['.main [data-k="' + k + '"]'], hash);
    assert.equal(t.S.cur, k, hash);
  }
});

test('a Link to the View that is open, as Back and Forward land on, scrolls to the Item it names', () => {
  const t = onEvery({ hash: '#/upcoming/T-0001' });
  t.I.land();
  t.draw();
  for (const [hash, k] of [['#/upcoming/T-0003', 'r-T-0003'], ['#/upcoming/T-0001', 'r-T-0001']]) {
    t.location.hash = hash;
    t.I.land();
    assert.deepEqual([t.draw(), t.S.cur], [['.main [data-k="' + k + '"]'], k], hash);
  }
});

test('the Item a Link names takes the cursor from the row the User left the View on, when it has a row there', () => {
  const t = onEvery({ hash: '#/inbox' });
  t.I.land();
  t.draw();
  assert.equal(t.S.cur, 'r-T-0002', 'the first to clarify, opened');
  for (const [hash, k] of [['#/projects', null], ['#/inbox/T-0001', 'ack-T-0001'], ['#/upcoming', null]]) {
    t.location.hash = hash;
    t.I.land();
    if (k) assert.deepEqual([t.draw(), t.S.cur], [['.main [data-k="' + k + '"]'], k], hash);
    else t.draw();
  }
  t.S.cur = 'r-T-0003';
  for (const hash of ['#/projects', '#/upcoming/T-0004']) { t.location.hash = hash; t.I.land(); t.draw(); }
  assert.deepEqual([t.S.sel, t.S.cur], ['T-0004', 'r-T-0003'], 'with no row there, the cursor goes back where the User left it');
});

test('the Item a Link names leaves the cursor on the row of it the User left the View on, when it has two', () => {
  const t = onEvery({ hash: '#/inbox/EV-0001' });
  const day = t.D.model.addDays(t.D.model.todayStr(), 1);
  t.S.m.calendar = t.D.core.evParse('# Calendar\n\n- EV-0001 Supplier review {kind: meeting; start-datetime: ' + day + ' 10:00; end-datetime: ' + day + ' 11:00; status: scheduled; people-involved: Bob Example; acknowledged: no}\n');
  t.S.ver++;
  t.I.land();
  const body = t.D.views.viewFor().body;
  assert.ok(body.includes('data-k="ack-EV-0001"') && body.includes('data-k="prep-EV-0001"'), 'the Meeting has two rows on the Inbox');
  t.draw();
  t.S.cur = 'prep-EV-0001';
  for (const hash of ['#/projects', '#/inbox/EV-0001']) { t.location.hash = hash; t.I.land(); }
  assert.deepEqual([t.S.sel, t.S.cur, t.draw().at(-1)], ['EV-0001', 'prep-EV-0001', '.main [data-k="prep-EV-0001"]']);
});

test('a Link to an Item with no row on the View it names opens it and leaves the page where it is', () => {
  for (const hash of ['#/fyi/T-0001', '#/waiting-for/T-0001', '#/all-items/T-0001?tag=Lab', '#/SYS-0001/T-0001']) {
    const t = onEvery({ hash });
    t.I.land();
    assert.deepEqual([t.S.sel, t.S.panel, t.D.links.nav.offView], ['T-0001', true, 'T-0001'], hash);
    assert.deepEqual(t.draw(), [], hash);
  }
  const t = onEvery({ hash: '#/fyi' });
  t.I.land();
  t.draw();
  t.location.hash = '#/fyi/T-0001';
  t.I.land();
  assert.deepEqual(t.draw(), [], 'on the View that is open too');
});

test('when the Item\'s own View still shows no row for it, the notice says so, with no button to the View it is on', () => {
  const panel = (t) => { t.S.ver++; return t.D.views.vPanel(); };
  for (const hash of ['#/T-0001', '#/next-actions/T-0001']) {
    const t = onNext({ hash });
    t.D.model.nextList = () => [];
    t.I.land();
    assert.deepEqual([t.S.view, t.S.sel, t.D.links.nav.offView], ['next', 'T-0001', 'T-0001'], hash);
    const p = panel(t);
    assert.match(p, /T-0001 isn’t on this View\./, hash);
    assert.doesNotMatch(p, /data-act="home-view"/, hash);
  }
  const t = onNext();
  t.D.model.nextList = () => [];
  t.I.select('T-0001');
  t.I.ACT['home-view'](elWith({ 'data-id': 'T-0001' }));
  assert.equal(t.D.links.nav.offView, 'T-0001', 'Go to Next actions says so too');
  const off = onNext({ hash: '#/today/T-0001' });
  off.I.land();
  assert.match(panel(off), /data-act="home-view" data-id="T-0001"[^>]*>Go to Next actions</, 'on another View it still offers its own');
});

test('opening an Item on its own View any other way, as search or Ctrl K does, shows its row or says it has none', () => {
  const t = onNext({ hash: '#/next-actions' });
  t.I.land();
  Object.assign(t.S.nf, { prj: 'PRJ-0002', tag: 'Audit' });
  t.I.select('T-0001');
  assert.deepEqual({ ...t.S.nf }, { prj: '', tag: '' });
  assert.ok(ids(t.D.views.viewFor().body).includes('T-0001'));
  assert.equal(t.D.links.nav.offView, null);
  const n = onNext({ hash: '#/next-actions' });
  n.D.model.nextList = () => [];
  n.I.land();
  n.I.goAny('T-0001');
  assert.equal(n.D.links.nav.offView, 'T-0001');
  n.S.ver++;
  assert.match(n.D.views.vPanel(), /T-0001 isn’t on this View\./);
});

test('a filter cleared to show an Item\'s row is saved, as the User clearing it would be', () => {
  const t = onNext({ nf: { prj: 'PRJ-0002', tag: 'Lab' } });
  t.I.select('T-0001');
  t.I.ACT['home-view'](elWith({ 'data-id': 'T-0001' }));
  assert.deepEqual(JSON.parse(t.store['discerny-next']), { prj: '', tag: 'Lab' });
  const c = onCalendar({ hash: '#/calendar/EV-0002?kind=personal' });
  c.I.land();
  assert.equal(JSON.parse(c.store['discerny-calendar']).kind, '');
});

test('a Project filter on a Project that is gone is cleared when it hides an Item in another Project too', () => {
  const t = onNext({ nf: { prj: 'PRJ-0009', tag: '' } });
  t.S.m.tasks = t.D.core.parse('# Tasks\n\n<!-- next-id: 9 -->\n- [ ] T-0001 Order the widgets {type: task; projects: PRJ-0001, PRJ-0009}\n');
  t.S.ver++;
  t.S.group = 'project';
  t.I.select('T-0001');
  t.I.ACT['home-view'](elWith({ 'data-id': 'T-0001' }));
  assert.equal(t.S.nf.prj, '');
  assert.ok(ids(t.D.views.viewFor().body).includes('T-0001'));
  assert.equal(t.D.links.nav.offView, null);
});

test('a Link naming the Calendar with a filter that hides the Event drops it and shows the row', () => {
  for (const hash of ['#/calendar/EV-0002?kind=personal', '#/calendar/EV-0002?project=PRJ-0001']) {
    const t = onCalendar({ hash });
    t.I.land();
    assert.deepEqual([t.S.view, t.S.sel, t.S.cf.kind, t.S.cf.prj], ['calendar', 'EV-0002', '', ''], hash);
    assert.ok(ids(t.D.views.viewFor().body).includes('EV-0002'), hash);
    assert.equal(t.D.links.nav.offView, null, hash);
    assert.equal(t.draw().at(-1), '.main [data-k="r-EV-0002"]', hash);
  }
});

test('on the Calendar, the notice for an Event with no row there offers no Go to Calendar', () => {
  const t = onCalendar({ hash: '#/calendar/EV-0002' });
  t.D.views.viewCalendar = () => ({ title: 'Calendar', body: '' });
  t.I.land();
  assert.deepEqual([t.S.view, t.D.links.nav.offView], ['calendar', 'EV-0002']);
  t.S.ver++;
  const p = t.D.views.vPanel();
  assert.match(p, /EV-0002 isn’t on this View\./);
  assert.doesNotMatch(p, /data-act="home-view"/);
});

test('a Link that changes the filters while the Calendar View is showing goes to today', () => {
  const t = onCalendar({ hash: '#/calendar?kind=focus' });
  t.I.land();
  t.draw();
  t.location.hash = '#/calendar';
  t.I.land();
  assert.deepEqual([t.S.cf.kind, t.draw()], ['', [t.today]]);
});

test('switching between the calendar and the archive closes the Event that was open', () => {
  const t = onCalendar();
  t.I.go('calendar');
  t.I.select('EV-0001');
  t.I.ACT['cal-show'](elWith({ 'data-v': '' }));
  assert.equal(t.S.sel, 'EV-0001', 'it is there already');
  t.I.ACT['cal-show'](elWith({ 'data-v': 'archive' }));
  assert.deepEqual([t.S.panel, t.S.sel], [false, null]);
});

test('the Calendar View opens at today, and goes back there when asked, but not on every draw', () => {
  const t = onCalendar();
  t.I.go('calendar');
  assert.deepEqual(t.draw(), [t.today]);
  assert.deepEqual(t.draw(), [], 'a later draw leaves the page where the User has scrolled it');
  t.I.select('EV-0001');
  assert.deepEqual(t.draw(), []);
  t.I.go('calendar');
  assert.deepEqual(t.draw(), [t.today], 'choosing Calendar again goes back to today');
  t.I.CH['cf-kind'](elWith({}, { value: 'focus' }));
  assert.deepEqual(t.draw(), [t.today]);
  t.I.go('today');
  assert.deepEqual(t.draw(), []);
});

test('going back from an Event on the Calendar View leaves the page where it was', () => {
  const t = onCalendar({ hash: '#/calendar' });
  t.I.land();
  t.draw();
  t.I.select('EV-0001');
  t.draw();
  t.location.hash = '#/calendar';
  t.I.land();
  assert.deepEqual([t.S.sel, t.draw()], [null, []]);
});

test('the Calendar View switches to the archive, from the top, and back to today', () => {
  const t = onCalendar(), main = t.element('#main', { scrollTop: 300, style: {} });
  t.I.go('calendar');
  t.draw();
  main.scrollTop = 300; t.S.doneLimit = 120;
  t.I.ACT['cal-show'](elWith({ 'data-v': 'archive' }));
  assert.deepEqual([t.S.calOld, t.S.doneLimit, t.draw(), main.scrollTop], [true, 60, [], 0]);
  t.I.ACT['cal-show'](elWith({ 'data-v': '' }));
  assert.deepEqual([t.S.calOld, t.draw()], [false, [t.today]]);
  t.I.ACT['cal-show'](elWith({ 'data-v': 'archive' }));
  t.I.go('calendar');
  assert.equal(t.S.calOld, false, 'choosing Calendar leaves the archive');
});

test('the Calendar View\'s filters are kept for next time', () => {
  const t = onCalendar();
  t.I.CH['cf-kind'](elWith({}, { value: 'focus' }));
  t.I.CH['cf-prj'](elWith({}, { value: 'PRJ-0001' }));
  assert.deepEqual(JSON.parse(t.store['discerny-calendar']), { kind: 'focus', prj: 'PRJ-0001' });
  assert.deepEqual({ ...onCalendar({ store: t.store }).S.cf }, { kind: 'focus', prj: 'PRJ-0001' });
});

test('G then L goes to the Calendar View, where J and K start from today', () => {
  const at = (...keys) => { const t = onCalendar({ rows: ['EV-0001', 'EV-0002'] }); for (const k of keys) t.I.onKey(keyOn(k)); return [t.S.view, t.S.cur]; };
  assert.deepEqual(at('g', 'l'), ['calendar', null]);
  assert.deepEqual(at('g', 'l', 'j'), ['calendar', 'r-EV-0002']);
  assert.deepEqual(at('g', 'l', 'k'), ['calendar', 'r-EV-0001']);
  assert.match(readRepo('ui/views-shell.js'), /G then T I N W U L F A/);
});

test('search goes to the Calendar View', () => {
  const t = onCalendar();
  assert.ok(t.D.model.searchAll('')[0].items.some(x => x.label === 'Go to Calendar' && x.arg === 'calendar'));
  assert.ok(t.D.model.searchAll('calendar')[0].items.some(x => x.label === 'Go to Calendar'));
});

const CMT = (text, more = '') => '  - comment: {added-datetime: 2026-01-01 09:00; author: calendar; acknowledged: no' + more + '}\n    ' + text + '\n';
const newsEvents = (t) => {
  const M = t.D.model, on = (n, time) => M.addDays(M.todayStr(), n) + ' ' + time;
  return datedEvents(t, [
    [1, 'meeting', 'Kick-off', { start: '2 10:00', end: '2 11:00', acknowledged: 'no', 'people-involved': 'Ann Example', projects: 'PRJ-0001' }],
    [2, 'meeting', 'Budget', { start: '1 15:00', end: '1 16:00' }, CMT('Moved in the calendar.', '; changed: start-datetime; from: ' + on(1, '14:00') + '; to: ' + on(1, '15:00'))],
    [3, 'meeting', 'Off', { start: '3 09:00', status: 'cancelled', acknowledged: 'no' }, CMT('Cancelled in the calendar.')],
    [4, 'focus', 'Report', { start: '1 09:00' }], [5, 'personal', 'Dentist', { start: '1 09:00' }], [6, 'meeting', 'Free talk', { start: '1 12:00', 'show-as': 'free' }], [7, 'meeting', 'Known', { start: '1 13:00' }],
    [8, 'meeting', 'Supplier', { start: '4 09:00' }, '  - comment: {added-datetime: 2026-01-01 09:00; author: email; acknowledged: no}\n    Bo sent the agenda.\n'],
  ], { items: '- [ ] T-0001 Order the widgets {type: task}\n  - comment: {added-datetime: 2026-01-01 09:00; author: email; acknowledged: no}\n    News\n' });
};
const cards = (html) => Object.fromEntries([...html.matchAll(/<div class="row chg[^"]*" data-k="ack-([A-Z]+-\d+)".*?<span class="id">\1<\/span><\/div><\/div>/g)].map(m => [m[1], m[0]]));

test('the Inbox has a card for each Meeting that is new, moved or cancelled, and for no other Event', () => {
  const t = newsEvents(loadViews()), M = t.D.model, v = viewOf(t, 'inbox'), s = secOf(v.body, 'calnew'), c = cards(s);
  assert.match(s, />New in your calendar</);
  assert.deepEqual(Object.keys(c), ['EV-0002', 'EV-0001', 'EV-0003', 'EV-0008'], 'the earliest first, once each');
  const word = (id) => (/class="b (?:info|warn)">(New|Moved|Cancelled)</.exec(c[id]) || [])[1];
  assert.deepEqual(['EV-0001', 'EV-0002', 'EV-0003', 'EV-0008'].map(word), ['New', 'Moved', 'Cancelled', undefined]);
  assert.ok(c['EV-0001'].includes(M.evSpan(M.event('EV-0001')) + ' · Widgets · Ann Example'), 'when, for what and with whom');
  assert.match(c['EV-0002'], /Moved in the calendar\./);
  assert.match(c['EV-0002'], />If this is wrong, change it in your calendar\.</);
  assert.match(c['EV-0008'], /Bo sent the agenda\./);
  for (const id of Object.keys(c)) {
    assert.match(c[id], new RegExp('data-act="cmt-ack" data-id="' + id + '"[^>]*aria-label="Acknowledged: '), id);
    assert.match(c[id], new RegExp('data-row="' + id + '"'), 'the arrow keys reach it');
    assert.doesNotMatch(c[id], /data-act="(chg-undo|accept|dismiss-open|done-now)"/, id);
  }
  assert.deepEqual(Object.keys(cards(secOf(v.body, 'acks'))), ['T-0001']);
  assert.match(v.sub, /^4 meetings to acknowledge · 1 item with new comments/);
  assert.match(secOf(v.body, 'triage'), /No new items to clarify\./);
});

test('Today\'s Inbox card says how many wait, as not all of them are to clarify', () => {
  const t = newsEvents(loadViews()), says = () => /<span class="k">Inbox<\/span><span class="v[^"]*">([^<]*)</.exec(t.V.page())[1];
  t.S.view = 'today';
  // 5, and the prep question for each of the 4 Meetings to come (Kick-off, Budget, Known, Supplier)
  assert.equal(says(), '9 waiting');
  assert.doesNotMatch(t.V.page(), /From your feed skills/, 'not all of them come from the feed skills');
  datedEvents(t, []);
  assert.equal(says(), 'Clear');
});

// Meetings to prepare for: EV-0001 is asked about, EV-0002 was answered No, T-0002 prepares for EV-0003 with an hour of two booked by EV-0004
const prepViews = (t) => {
  datedEvents(t, [
    [1, 'meeting', 'Design review', { start: '5 10:00', end: '5 11:00', 'people-involved': 'Ann Example' }],
    [2, 'meeting', 'Budget', { start: '6 10:00', end: '6 11:00', prep: 'no' }],
    [3, 'meeting', 'Supplier call', { start: '7 10:00', end: '7 11:00' }],
    [4, 'focus', 'PREP T-0002', { start: '4 13:00', end: '4 14:00' }],
  ], { items: '- [ ] T-0002 Prepare for Supplier call {type: task; prep-estimate-duration: PT2H; prep-booked-duration: PT1H}\n- [ ] T-0003 Read the pack {type: task}\n' });
  t.S.m.rels = t.D.core.rParse('# Relationships\n- T-0002 -> EV-0003 {kind: prepares}\n- EV-0004 -> T-0002 {kind: books}\n');
  t.S.m.feeds = [{ name: 'outlook-calendar', lastRun: '', prepSignals: ['review|audit'] }];
  t.S.ver++;
  return t;
};
const estimates = (html, id) => [...html.matchAll(new RegExp('data-act="prep-est" data-id="' + id + '" data-v="([^"]+)">([^<]+)<', 'g'))].map(m => m[1] + ' ' + m[2]);
const ALL_ESTIMATES = ['PT30M 30m', 'PT1H 1hr', 'PT2H 2hr', 'PT4H 4hr', 'PT7H30M 1 day'];

test('the Inbox asks about each Meeting to prepare for, with its hint, and Prep required opens the five estimates', () => {
  const t = prepViews(loadViews()), M = t.D.model, s = () => secOf(viewOf(t, 'inbox').body, 'prep');
  assert.match(s(), />Prepare for these meetings\?</);
  const row = new RegExp('<div class="row chg[^"]*" data-k="prep-EV-0001".*?<span class="id">EV-0001</span></div></div>').exec(s());
  assert.ok(row, 'a row for the Meeting asked about');
  assert.deepEqual([...s().matchAll(/data-k="prep-(EV-\d+)"/g)].map(m => m[1]), ['EV-0001'], 'not one answered No, nor one a Task prepares');
  assert.match(row[0], /data-act="open" data-id="EV-0001"[^>]*>.*Design review</);
  assert.ok(row[0].includes(M.evSpan(M.event('EV-0001'))), 'when it is');
  assert.match(row[0], /Mentions “review”/);
  assert.match(row[0], /data-act="prep-open" data-id="EV-0001"[^>]*aria-expanded="false"[^>]*>Prep required…</);
  assert.match(row[0], /data-act="prep-no" data-id="EV-0001"[^>]*>No</);
  assert.deepEqual(estimates(s(), 'EV-0001'), [], 'the estimates wait for Prep required');
  t.S.prepFor = 'EV-0001';
  assert.deepEqual(estimates(s(), 'EV-0001'), ALL_ESTIMATES);
  assert.match(s(), /data-act="prep-open" data-id="EV-0001"[^>]*aria-expanded="true"/);
  assert.match(s(), /data-act="prep-cancel"/);
  const v = viewOf(t, 'inbox');
  assert.match(v.sub, /1 meeting to decide prep for/);
  assert.doesNotMatch(secOf(v.body, 'triage'), /Inbox zero/, 'something still waits');
  t.S.m.feeds = [];
  t.S.ver++;
  assert.doesNotMatch(s(), /Mentions/, 'no hint without prep-signals');
  t.S.m.rels = t.D.core.rParse('# Relationships\n- T-0002 -> EV-0003 {kind: prepares}\n- T-0003 -> EV-0001 {kind: prepares}\n');
  t.S.ver++;
  assert.equal(s(), '', 'no section when nothing is asked');
  assert.doesNotMatch(viewOf(t, 'inbox').sub, /prep/);
});

test('a Meeting\'s panel shows its Prep task and booked time, or offers Prep required, and other Events neither', () => {
  const t = prepViews(loadViews()), { S, D } = t, panel = (id) => { S.sel = id; S.panel = true; S.tab = 'details'; return D.views.vPanel(); };
  const p3 = panel('EV-0003');
  assert.equal(rowOf(p3, 'Prep'), 'T-0002 Prepare for Supplier call 1h of 2h booked');
  assert.match(p3, /data-act="open" data-id="T-0002"/);
  assert.deepEqual(estimates(p3, 'EV-0003'), [], 'not offered when there is a Prep task');
  const p1 = panel('EV-0001');
  assert.deepEqual(estimates(p1, 'EV-0001'), ALL_ESTIMATES, 'Prep required, with the estimates');
  assert.match(rowOf(p1, 'Prep'), /^Prep required\?/);
  assert.match(rowOf(panel('EV-0002'), 'Prep'), /^No prep needed\./, 'a No says so, and can still be changed');
  assert.deepEqual(estimates(panel('EV-0002'), 'EV-0002'), ALL_ESTIMATES);
  assert.equal(rowOf(panel('EV-0004'), 'Prep'), null, 'a Focus block has none');
  D.model.event('EV-0001').meta.status = 'cancelled';
  S.ver++;
  assert.equal(rowOf(panel('EV-0001'), 'Prep'), null, 'nor a cancelled Meeting');
  D.model.item('T-0002').meta['prep-booked-duration'] = 'PT2H30M';
  S.ver++;
  assert.match(panel('EV-0003'), /2h 30m of 2h booked/);
  delete D.model.item('T-0002').meta['prep-estimate-duration'];
  delete D.model.item('T-0002').meta['prep-booked-duration'];
  S.ver++;
  assert.equal(rowOf(panel('EV-0003'), 'Prep'), 'T-0002 Prepare for Supplier call No estimate yet', 'a Task with no estimate still prepares it');
});

test('a done Prep task shows as done on its Meeting\'s panel and on the Calendar View', () => {
  const t = prepViews(loadViews()), { S, D } = t;
  const task = D.model.item('T-0002');
  S.m.tasks.items = S.m.tasks.items.filter(i => i.id !== 'T-0002');
  S.m.done = D.core.parse('# Done\n\n- [x] ' + 'T-0002 Prepare for Supplier call {type: task; prep-estimate-duration: PT2H; prep-booked-duration: PT1H; done-date: 2026-01-01}\n');
  S.ver++;
  assert.ok(task);
  S.sel = 'EV-0003'; S.panel = true; S.tab = 'details';
  assert.equal(rowOf(D.views.vPanel(), 'Prep'), 'T-0002 Prepare for Supplier call Done');
  const b = viewOf(t, 'calendar').body, row = new RegExp('<div class="row[^>]*data-row="EV-0003".*?<span class="id">EV-0003</span></div></div>').exec(b)[0];
  assert.match(row, /class="b ok">Prep T-0002 · Done</);
});

test('a Task the User made says so where it was assigned, not "from added by you"', () => {
  const t = prepViews(loadViews()), { S, D } = t;
  D.model.item('T-0003').subs.push({ k: 'origin', v: 'Added 2026-01-01' });
  S.ver++;
  S.sel = 'T-0003'; S.panel = true; S.tab = 'details';
  const p = D.views.vPanel();
  assert.doesNotMatch(p, /from added by you/);
  assert.match(p, /id="f-asg"[^>]*><span class="hint">from you<\/span>/);
});

test('a Task that prepares for a Meeting has a Prep estimate to choose, and shows what is booked', () => {
  const t = prepViews(loadViews()), { S, D } = t, panel = (id) => { S.sel = id; S.panel = true; S.tab = 'details'; return D.views.vPanel(); };
  const p = panel('T-0002');
  assert.match(p, /<select id="f-prep" class="in" data-ch="prep-est" data-id="T-0002">/);
  const sel = /<select id="f-prep".*?<\/select>/.exec(p)[0], opts = [...sel.matchAll(/<option value="([^"]*)"( selected)?>([^<]*)</g)].map(m => m[1] + (m[2] ? '*' : '') + ' ' + m[3]);
  assert.deepEqual(opts, [' No estimate', 'PT30M 30m', 'PT1H 1hr', 'PT2H* 2hr', 'PT4H 4hr', 'PT7H30M 1 day']);
  assert.match(p, /<select id="f-prep".*?<\/select><span class="hint">1h booked<\/span>/);
  assert.doesNotMatch(panel('T-0003'), /f-prep/, 'not on a Task that prepares nothing');
  S.m.rels = D.core.rParse('# Relationships\n- T-0003 -> EV-0001 {kind: prepares}\n');
  S.ver++;
  assert.match(panel('T-0003'), /<option value="" selected>No estimate</);
  D.model.item('T-0003').meta['prep-estimate-duration'] = 'PT3H';
  S.ver++;
  assert.match(panel('T-0003'), /<option value="PT3H" selected>3h</, 'one not offered still shows');
});

test('the Calendar View shows a Meeting\'s Prep task and its booked time', () => {
  const t = prepViews(loadViews()), b = viewOf(t, 'calendar').body, row = (id) => new RegExp('<div class="row[^>]*data-row="' + id + '".*?<span class="id">' + id + '</span></div></div>').exec(b)[0];
  assert.match(row('EV-0003'), /Prep T-0002 · 1h of 2h booked/);
  for (const id of ['EV-0001', 'EV-0002', 'EV-0004']) assert.doesNotMatch(row(id), /Prep T-/, id);
  assert.doesNotMatch(t.V.rowsOf([t.D.model.event('EV-0003')], {}).join(''), /Prep T-/, 'only on the Calendar View');
});

test('a books Relationship shows both ways with no Remove, as the calendar Run owns it', () => {
  const t = prepViews(loadViews()), { S, D } = t, links = (id) => { S.sel = id; S.panel = true; S.tab = 'links'; return D.views.vPanel(); };
  assert.match(links('EV-0004'), /Books time for/);
  assert.doesNotMatch(links('EV-0004'), /data-act="rel-del"/);
  const tl = links('T-0002');
  assert.match(tl, /Time booked by/);
  assert.equal((tl.match(/data-act="rel-del"/g) || []).length, 1, 'the prepares line can still be removed');
});

test('a prep question is a row the arrow keys reach', () => {
  const t = prepViews(loadViews()), s = secOf(viewOf(t, 'inbox').body, 'prep');
  assert.deepEqual(ids(s), ['EV-0001']);
  assert.match(s, /data-row="EV-0001"[^>]*>.*<button type="button" class="t" data-act="open" data-id="EV-0001"/, 'Enter on its title opens the Meeting');
  t.S.cur = 'prep-EV-0001';
  assert.match(secOf(viewOf(t, 'inbox').body, 'prep'), /<div class="row chg cur" data-k="prep-EV-0001"/);
});

// Something waits in every Inbox section: T-0002 to clarify, EV-0001 new and asked about, news on T-0001 and PRJ-0001, and a change card
const fullInbox = (t) => {
  const C = t.D.core, line = '  - comment: {added-datetime: 2026-01-01 09:00; author: email; acknowledged: no}\n    News\n';
  datedEvents(t, [[1, 'meeting', 'Design review', { start: '5 10:00', end: '5 11:00', acknowledged: 'no', 'people-involved': 'Ann Example' }]],
    { items: '- [ ] T-0001 Order the widgets {type: task}\n' + line });
  t.S.m.inbox = C.parse('# Inbox\n\n- [ ] T-0002 A proposal {received-datetime: 2026-01-01 09:00}\n\n## Changes\n- Add Ann Example (P-0001) to the people involved in T-0001 {feed: x; received-datetime: 2026-01-01 09:00}\n  - why: y\n');
  t.S.m.projects = C.eParse('# Projects\n\n- Widgets {id: PRJ-0001; type: project; status: active}\n' + line);
  t.S.ver++;
  t.S.view = 'inbox';
  return t;
};
// the J/K stops a View draws, top to bottom: each row's key and the ID it opens
const stops = (html) => [...html.matchAll(/<div class="row[^"]*" data-k="([^"]*)" data-row="([^"]*)"/g)].map(m => [m[1], m[2]]);

test('J and K stop at every row of every Inbox section, in the order the sections are shown', () => {
  const t = fullInbox(loadViews()), M = t.D.model, C = t.D.core;
  // each section's row key: a section added to the Inbox fails here until its rows join J and K
  const ROW = { triage: (x) => 'r-' + x.id, calnew: (x) => 'ack-' + x.id, prep: (x) => 'prep-' + x.id, acks: (x) => 'ack-' + (x.id || x.meta.id), changes: (c) => 'c-' + C.changeKey(c) };
  const secs = M.inboxSections();
  assert.deepEqual(secs.map(s => s.key), Object.keys(ROW), 'every section has its row key');
  for (const s of secs) assert.ok(s.list.length, s.key + ' has something waiting');
  const want = secs.flatMap(s => s.list.map(ROW[s.key]));
  assert.deepEqual(stops(viewOf(t, 'inbox').body).map(s => s[0]), want);
  assert.deepEqual(want, ['r-T-0002', 'ack-EV-0001', 'prep-EV-0001', 'ack-T-0001', 'ack-PRJ-0001', 'c-rel|T-0001|P-0001']);
  assert.deepEqual(stops(viewOf(t, 'inbox').body).map(s => s[1]), ['T-0002', 'EV-0001', 'EV-0001', 'T-0001', 'PRJ-0001', ''], 'a change card opens nothing');
});

test('the cursor marks only its own row: a Meeting in two sections is two rows, and a change card takes the mark too', () => {
  const t = fullInbox(loadViews()), { S } = t, cls = (k) => new RegExp('<div class="row([^"]*)" data-k="' + k.replace(/[|]/g, '\\|') + '"').exec(viewOf(t, 'inbox').body)[1];
  S.sel = 'EV-0001'; S.panel = true; S.cur = 'prep-EV-0001';
  assert.deepEqual([cls('ack-EV-0001'), cls('prep-EV-0001')], [' chg', ' chg sel cur']);
  S.cur = 'ack-EV-0001';
  assert.deepEqual([cls('ack-EV-0001'), cls('prep-EV-0001')], [' chg sel cur', ' chg']);
  S.cur = null;
  assert.deepEqual([cls('ack-EV-0001'), cls('prep-EV-0001')], [' chg sel', ' chg sel'], 'with the cursor elsewhere, the open Meeting shows in both');
  S.panel = false; S.sel = null; S.cur = 'c-rel|T-0001|P-0001';
  assert.equal(cls('c-rel|T-0001|P-0001'), ' chg cur');
  S.cur = 'ack-PRJ-0001';
  assert.equal(cls('ack-PRJ-0001'), ' chg cur');
});

// Two Meetings asked about, EV-0001 and EV-0005, and EV-0003 prepared for
const twoPrep = (t) => {
  prepViews(t);
  const C = t.D.core, M = t.D.model, day = M.addDays(M.todayStr(), 8);
  t.S.m.calendar.events.push(C.evParse('- EV-0005 Audit {kind: meeting; start-datetime: ' + day + ' 10:00; end-datetime: ' + day + ' 11:00; status: scheduled}\n').events[0]);
  t.S.ver++;
  t.S.view = 'inbox';
  return t;
};
const PREP_OPEN = (id) => '.main [data-k="prep-' + id + '"] [data-act="prep-open"]';

test('Escape closes the estimates and puts the focus back on Prep required', () => {
  const t = twoPrep(loadInput()), { I, S, focused, element } = t;
  element(PREP_OPEN('EV-0001'));
  S.prepFor = 'EV-0001';
  I.onKey(keyOn('Escape'));
  assert.equal(S.prepFor, null);
  assert.deepEqual(focused, [PREP_OPEN('EV-0001')]);
});

test('after a prep answer the focus goes to the next question, or the nearest row, or the title, and Cancel goes back to Prep required', () => {
  const prepRow = (id) => ({ k: 'prep-' + id, row: id }), rows = [prepRow('EV-0001'), prepRow('EV-0005'), 'T-0003'], t = twoPrep(loadInput({ rows })), { I, S, D, focused, element } = t;
  D.ops.prepRequired = () => {}; D.ops.prepNo = () => {};
  for (const id of ['EV-0001', 'EV-0005']) element(PREP_OPEN(id));
  element('.main [data-k="r-T-0003"] .t'); element('#page-title'); element('#panel-top');
  const act = (name, attrs, at = null) => { focused.length = 0; I.ACT[name](elWith(attrs, { closest: (s) => (s === '.panel' ? at : null) })); return focused.slice(); };
  assert.deepEqual(act('prep-est', { 'data-id': 'EV-0001', 'data-v': 'PT2H' }), [PREP_OPEN('EV-0005')], 'the next question');
  assert.deepEqual(act('prep-no', { 'data-id': 'EV-0005' }), [PREP_OPEN('EV-0001')], 'or the one before the last');
  S.prepFor = 'EV-0001';
  assert.deepEqual(act('prep-cancel', { 'data-id': 'EV-0001' }), [PREP_OPEN('EV-0001')], 'Cancel leaves the question, so back to its Prep required');
  assert.deepEqual(act('prep-est', { 'data-id': 'EV-0001', 'data-v': 'PT1H' }, {}), ['#panel-top'], 'from the Meeting\'s panel, the panel');
  D.model.event('EV-0005').meta.prep = 'no'; S.ver++; rows.splice(1, 1);
  assert.deepEqual(act('prep-no', { 'data-id': 'EV-0001' }), ['.main [data-k="r-T-0003"] .t'], 'the last question: the nearest row');
  const lone = twoPrep(loadInput({ rows: [prepRow('EV-0001')] }));
  lone.D.ops.prepNo = () => {}; lone.D.model.event('EV-0005').meta.prep = 'no'; lone.S.ver++;
  lone.element('#page-title');
  lone.I.ACT['prep-no'](elWith({ 'data-id': 'EV-0001' }));
  assert.deepEqual(lone.focused, ['#page-title'], 'with no row left, the title');
});

test('the prep buttons and the estimate field call what they say', () => {
  const t = loadInput(), { S, D, I } = t, calls = [];
  D.ops.prepRequired = (...a) => calls.push(['required', ...a]);
  D.ops.prepNo = (...a) => calls.push(['no', ...a]);
  D.ops.patch = (...a) => calls.push(['patch', ...a]);
  I.ACT['prep-open'](elWith({ 'data-id': 'EV-0001' }));
  assert.equal(S.prepFor, 'EV-0001');
  I.ACT['prep-open'](elWith({ 'data-id': 'EV-0001' }));
  assert.equal(S.prepFor, null, 'a second click closes it');
  S.prepFor = 'EV-0001';
  I.ACT['prep-cancel']();
  assert.equal(S.prepFor, null);
  S.prepFor = 'EV-0001';
  I.ACT['prep-est'](elWith({ 'data-id': 'EV-0001', 'data-v': 'PT2H' }));
  assert.equal(S.prepFor, null);
  I.ACT['prep-no'](elWith({ 'data-id': 'EV-0001' }));
  D.ops.prepEstimate = (...a) => calls.push(['estimate', ...a]);
  I.CH['prep-est']({ value: 'PT4H', getAttribute: (k) => (k === 'data-id' ? 'T-0001' : null) });
  I.CH['prep-est']({ value: '', getAttribute: (k) => (k === 'data-id' ? 'T-0001' : null) });
  assert.deepEqual(calls, [['required', 'EV-0001', 'PT2H'], ['no', 'EV-0001'], ['estimate', 'T-0001', 'PT4H'], ['estimate', 'T-0001', '']]);
});

test('Acknowledge all shows when more than one Meeting waits, and the section goes when none does', () => {
  const t = newsEvents(loadViews()), all = () => secOf(viewOf(t, 'inbox').body, 'calnew');
  assert.match(all(), /class="sech">.*data-act="ev-ack-all"[^>]*>.*?Acknowledge all</);
  datedEvents(t, [[1, 'meeting', 'Kick-off', { start: 2, acknowledged: 'no' }]]);
  assert.match(all(), /ack-EV-0001/);
  assert.doesNotMatch(all(), /ev-ack-all/);
  assert.match(viewOf(t, 'inbox').sub, /1 meeting to acknowledge/);
  // answered No, so no prep question waits either
  datedEvents(t, [[1, 'meeting', 'Kick-off', { start: 2, prep: 'no' }], [2, 'focus', 'Report', { start: 2, acknowledged: 'no' }]]);
  assert.equal(all(), '');
  assert.match(viewOf(t, 'inbox').body, /Inbox zero/);
  assert.doesNotMatch(viewOf(t, 'inbox').sub, /acknowledge/);
});

// A Proposal, the Meetings new in the calendar, a prep question, the news on T-0001, then a change card, as the Inbox draws them
const ACK_ROWS = () => ['T-0002', ...['EV-0002', 'EV-0001', 'EV-0003', 'EV-0008'].map(id => ({ k: 'ack-' + id, row: id })), { k: 'prep-EV-0001', row: 'EV-0001' }, { k: 'ack-T-0001', row: 'T-0001' }, { k: 'c-rel|T-0001|P-0001', row: '' }];
const ACK_BTN = (id) => '.main [data-k="ack-' + id + '"] [data-act="cmt-ack"]';
// a click on id's Acknowledged: on its card in the Inbox, or in the Side panel
const ackOn = (id, where = 'card') => elWith({ 'data-id': id }, { closest: (s) => (s === '[data-row]' && where === 'card' ? { getAttribute: (a) => (a === 'data-k' ? 'ack-' + id : id) } : s === '.main' && where === 'card' ? {} : s === '.panel' && where === 'panel' ? {} : null) });

test('acknowledging from a card moves the cursor and the focus to the next card\'s button, or the one before after the last, or the title', () => {
  const rows = ACK_ROWS(), t = newsEvents(loadInput({ rows })), { I, S, focused, element, D } = t;
  S.view = 'inbox';
  for (const r of rows) element(typeof r === 'string' ? '.main [data-k="r-' + r + '"] .t' : r.row ? '.main [data-k="' + r.k + '"] .t' : '.main [data-k="' + r.k + '"] .right button');
  for (const id of ['EV-0001', 'EV-0002', 'EV-0003', 'EV-0008', 'T-0001']) element(ACK_BTN(id));
  element('#page-title'); element('#panel-top');
  const gone = (k) => rows.splice(rows.findIndex(r => r.k === k), 1);
  const ack = (id, where = 'card') => { focused.length = 0; I.ACT['cmt-ack'](ackOn(id, where)); gone('ack-' + id); return [S.cur, ...focused]; };
  // the panel is open on another Meeting: the cursor must not fall back to it
  S.panel = true; S.sel = 'EV-0002'; S.cur = 'ack-EV-0001';
  assert.deepEqual(ack('EV-0001'), ['ack-EV-0003', ACK_BTN('EV-0003')], 'the one after it');
  assert.deepEqual(D.model.newEvents().map(e => e.id), ['EV-0002', 'EV-0003', 'EV-0008']);
  I.onKey(keyOn('j'));
  assert.equal(S.cur, 'ack-EV-0008', 'J goes on from the next card');
  assert.deepEqual(ack('EV-0008'), ['ack-EV-0003', ACK_BTN('EV-0003')], 'or the one before the last');
  S.panel = false; S.sel = null;
  assert.deepEqual(ack('T-0001'), ['prep-EV-0001', '#page-title'], 'an Item\'s news, the last card in its section: the title, with the cursor on the row before');
  assert.deepEqual(D.model.ackItems().map(x => x.id), [], 'and it is acknowledged');
  I.onKey(keyOn('j'));
  assert.equal(S.cur, 'c-rel|T-0001|P-0001', 'so J goes on to the row after the card');
  S.sel = 'EV-0003'; S.panel = true; S.cur = 'ack-EV-0002';
  assert.deepEqual(ack('EV-0003', 'panel'), ['ack-EV-0002', '#panel-top'], 'from the Side panel, the focus stays in the panel');
  S.panel = false; S.sel = null;
  assert.deepEqual(ack('EV-0002'), ['r-T-0002', '#page-title'], 'the last Meeting: the title');
  I.onKey(keyOn('j'));
  assert.equal(S.cur, 'prep-EV-0001');
});

test('acknowledging from the Side panel moves the cursor on when it was on the card, and keeps the focus in the panel', () => {
  const rows = ACK_ROWS(), t = newsEvents(loadInput({ rows })), { I, S, focused, element } = t;
  S.view = 'inbox'; element('#panel-top'); element('#page-title');
  S.sel = 'EV-0001'; S.panel = true; S.cur = 'ack-EV-0001';
  I.ACT['cmt-ack'](ackOn('EV-0001', 'panel'));
  assert.deepEqual([S.cur, focused.at(-1)], ['ack-EV-0003', '#panel-top']);
});

test('acknowledging the only card in its section when it is the page\'s first row puts the cursor on the row after it, or none with no row left', () => {
  const rows = [{ k: 'ack-EV-0002', row: 'EV-0002' }, { k: 'prep-EV-0001', row: 'EV-0001' }, { k: 'ack-T-0001', row: 'T-0001' }], t = newsEvents(loadInput({ rows })), { I, S, focused, element } = t;
  S.view = 'inbox'; element('#page-title');
  S.panel = true; S.sel = 'T-0003'; S.cur = 'ack-EV-0002';
  I.ACT['cmt-ack'](ackOn('EV-0002'));
  assert.deepEqual([S.cur, focused.at(-1)], ['prep-EV-0001', '#page-title']);
  const one = [{ k: 'ack-EV-0002', row: 'EV-0002' }], u = newsEvents(loadInput({ rows: one }));
  u.S.view = 'inbox'; u.element('#page-title'); u.S.cur = 'ack-EV-0002';
  u.I.ACT['cmt-ack'](ackOn('EV-0002'));
  assert.deepEqual([u.S.cur, u.focused.at(-1)], [null, '#page-title']);
});

test('Acknowledge all acknowledges every Meeting waiting, with one Undo', () => {
  const t = newsEvents(loadInput()), { I, S, D, focused, element } = t, wait = () => D.model.newEvents().map(e => e.id), before = wait();
  element('#page-title'); S.view = 'inbox';
  I.ACT['ev-ack-all'](elWith({}));
  assert.deepEqual(wait(), []);
  assert.deepEqual(focused, ['#page-title']);
  assert.match(S.toasts.at(-1).text, /Acknowledged 4 meetings\./);
  assert.deepEqual(D.model.ackItems().map(i => i.id), ['T-0001'], 'other news still waits');
  S.toasts.at(-1).undo ? D.ops.undoLast() : assert.fail('no Undo');
  assert.deepEqual(wait(), before);
});

test('Acknowledge all puts the cursor on the row before the cards, so J goes on to each prep row in turn', () => {
  const cardRows = () => ['EV-0002', 'EV-0001', 'EV-0003', 'EV-0008'].map(id => ({ k: 'ack-' + id, row: id }));
  const preps = () => [{ k: 'prep-EV-0001', row: 'EV-0001' }, { k: 'prep-EV-0008', row: 'EV-0008' }, { k: 'ack-T-0001', row: 'T-0001' }];
  const rows = ['T-0002', ...cardRows(), ...preps()], t = newsEvents(loadInput({ rows })), { I, S, focused, element } = t;
  S.view = 'inbox'; element('#page-title');
  S.cur = 'ack-EV-0003';
  I.ACT['ev-ack-all'](elWith({}));
  rows.splice(1, 4);
  assert.deepEqual([S.cur, focused.at(-1)], ['r-T-0002', '#page-title']);
  I.onKey(keyOn('j'));
  assert.equal(S.cur, 'prep-EV-0001');
  I.onKey(keyOn('j'));
  assert.equal(S.cur, 'prep-EV-0008', 'none skipped');
  rows.splice(1, 0, ...cardRows());
  for (const r of rows) element('.main [data-k="' + (r.k || 'r-' + r) + '"] .t');
  S.cur = 'prep-EV-0008'; focused.length = 0;
  ctrlZ(t);
  assert.deepEqual([S.cur, focused.at(-1)], ['ack-EV-0002', '.main [data-k="ack-EV-0002"] .t'], 'its Undo puts the cursor and the focus on the first Meeting card');
  const first = [...cardRows(), ...preps()], u = newsEvents(loadInput({ rows: first }));
  u.S.view = 'inbox'; u.element('#page-title'); u.S.cur = 'ack-EV-0001';
  u.I.ACT['ev-ack-all'](elWith({}));
  assert.equal(u.S.cur, 'prep-EV-0001', 'with no row before them, the row after');
  const none = cardRows(), w = newsEvents(loadInput({ rows: none }));
  w.S.view = 'inbox'; w.element('#page-title'); w.S.cur = 'ack-EV-0001';
  w.I.ACT['ev-ack-all'](elWith({}));
  assert.equal(w.S.cur, null, 'and none with no row left');
});

// The Undo on the newest toast, pressed by Ctrl Z or on the toast's own button
const ctrlZ = (t) => t.I.onKey(keyOn('z', undefined, { ctrlKey: true }));
const toastUndoBtn = (t) => t.I.ACT.undo(elWith({ 'data-v': String(t.S.toasts.filter(x => x.undo).at(-1).id) }));

test('the Undo of an acknowledge, by Ctrl Z or the toast, puts the cursor and the focus back on the card that came back', () => {
  for (const undo of [ctrlZ, toastUndoBtn]) {
    const rows = ACK_ROWS(), t = newsEvents(loadInput({ rows })), { I, S, D, focused, element } = t;
    S.view = 'inbox';
    titled(t, rows);
    for (const id of ['EV-0001', 'EV-0002', 'EV-0003', 'EV-0008', 'T-0001']) element(ACK_BTN(id));
    element('#panel-top');
    S.cur = 'ack-EV-0001';
    I.ACT['cmt-ack'](ackOn('EV-0001'));
    rows.splice(2, 1);
    assert.deepEqual([S.cur, focused.at(-1)], ['ack-EV-0003', ACK_BTN('EV-0003')]);
    rows.splice(2, 0, { k: 'ack-EV-0001', row: 'EV-0001' });
    focused.length = 0;
    undo(t);
    assert.ok(D.model.newEvents().some(e => e.id === 'EV-0001'), 'undone');
    assert.deepEqual([S.cur, focused.at(-1)], ['ack-EV-0001', '.main [data-k="ack-EV-0001"] .t'], undo.name);
  }
});

test('the Undo of a delete from the Side panel opens the panel on it again, with the cursor on its row', () => {
  for (const undo of [ctrlZ, toastUndoBtn]) {
    const rows = ['T-0001', 'T-0003', 'T-0004'], t = loadInput({ rows }), { I, S, D, focused, element } = t;
    withEvents(t); titled(t, rows); element('#panel-top');
    I.select('T-0003');
    I.ACT.del(elWith({ 'data-id': 'T-0003', 'data-act': 'del' }, { closest: (s) => (s === '.panel' ? {} : null) }));
    rows.splice(1, 1);
    assert.deepEqual([S.panel, S.cur], [false, 'r-T-0004']);
    rows.splice(1, 0, 'T-0003');
    focused.length = 0;
    undo(t);
    assert.ok(D.model.item('T-0003'), 'undone');
    assert.deepEqual([S.panel, S.sel, S.cur, focused.at(-1)], [true, 'T-0003', 'r-T-0003', '#panel-top'], undo.name);
  }
});

test('Ctrl Z after the User has moved on still brings the cursor and the focus back to what came back', () => {
  const rows = ACK_ROWS(), t = newsEvents(loadInput({ rows })), { I, S, focused, element, document } = t;
  S.view = 'inbox';
  titled(t, rows);
  for (const id of ['EV-0001', 'EV-0002', 'EV-0003', 'EV-0008']) element(ACK_BTN(id));
  S.cur = 'ack-EV-0001';
  I.ACT['cmt-ack'](ackOn('EV-0001'));
  // J moves on, and the focus with it
  S.cur = 'ack-EV-0008'; document.activeElement = element(ACK_BTN('EV-0008')); focused.length = 0;
  ctrlZ(t);
  assert.deepEqual([S.cur, focused.at(-1)], ['ack-EV-0001', '.main [data-k="ack-EV-0001"] .t']);
  const r2 = ['T-0001', 'T-0003', 'T-0004'], u = loadInput({ rows: r2 });
  withEvents(u); titled(u, r2);
  u.S.cur = 'r-T-0003';
  u.I.onKey(keyOn('x'));
  assert.equal(u.S.cur, 'r-T-0004');
  u.S.cur = 'r-T-0001'; u.document.activeElement = u.element('.main [data-k="r-T-0001"] .t'); u.focused.length = 0;
  ctrlZ(u);
  assert.equal(u.D.model.whereOf('T-0003'), 'open', 'undone');
  assert.deepEqual([u.S.cur, u.focused.at(-1)], ['r-T-0003', '.main [data-k="r-T-0003"] .t'], 'after X on a row too');
});

test('the Undo of an answer on a change card puts the cursor and the focus back on its first answer', () => {
  const card = { k: 'c-rel|T-0001|P-0001', row: '' }, next = { k: 'c-priority|P-0002', row: '' }, rows = ['T-0002', card, next];
  const t = loadInput({ rows }), { I, S, D, focused, element } = t;
  withEvents(t);
  for (const r of rows) element('.main [data-k="' + (r.k || 'r-' + r) + '"] ' + (r.row === '' ? '.right button' : '.t'));
  D.ops.relYes = () => D.ops.commit(D.ops.OPS.addTag('T-0001', 'Lab'), { toast: 'Related T-0001 and P-0001.', undo: D.ops.OPS.removeTag('T-0001', 'Lab'), undone: 'related T-0001 and P-0001' });
  const on = (r, v) => elWith({ 'data-v': v, 'data-act': 'chg-yes' }, { closest: (s) => (s === '[data-row]' ? { getAttribute: (a) => (a === 'data-k' ? r.k : r.row) } : null) });
  S.view = 'inbox'; S.cur = card.k;
  I.ACT['chg-yes'](on(card, 'line one'));
  assert.equal(S.cur, next.k);
  S.cur = 'r-T-0002'; focused.length = 0;
  ctrlZ(t);
  assert.deepEqual([S.cur, focused.at(-1), S.toasts.at(-1).text], [card.k, '.main [data-k="' + card.k + '"] .right button', 'Undone: related T-0001 and P-0001']);
});

test('the Undo of an edit in the Side panel goes back to its View, opens the panel on its Item and focuses the field', () => {
  const rows = ['T-0001', 'T-0003'], t = loadInput({ rows }), { I, S, D, focused, element } = t;
  withEvents(t); titled(t, rows); element('#f-urg'); element('#panel-top');
  I.select('T-0003');
  I.CH.urg(elWith({ 'data-id': 'T-0003' }, { id: 'f-urg', tagName: 'SELECT', value: 'soon', closest: (s) => (s === '.panel' ? {} : null) }));
  assert.equal(D.model.item('T-0003').meta.urgency, 'soon');
  I.go('next');
  assert.deepEqual([S.view, S.panel], ['next', false]);
  focused.length = 0;
  ctrlZ(t);
  assert.notEqual(D.model.item('T-0003').meta.urgency, 'soon', 'undone');
  assert.deepEqual([S.view, S.panel, S.sel, S.cur, focused.at(-1)], ['today', true, 'T-0003', 'r-T-0003', '#f-urg']);
});

test('every handler of a click, change, typing, form or key keeps where its action was done, for its Undo', () => {
  const { I } = loadInput();
  for (const [name, table] of Object.entries({ ACT: I.ACT, CH: I.CH, IN: I.IN, SUB: I.SUB })) {
    for (const [k, fn] of Object.entries(table)) assert.equal(fn.placed, true, name + '.' + k);
  }
  // the keys in fields, kept private, are wrapped where they are made
  assert.match(readRepo('ui/input.js'), /\n\[IN, SUB, KD\]\.forEach\(function \(t\) \{ Object\.keys\(t\)\.forEach\(function \(k\) \{ t\[k\] = placed\(t\[k\]\); \}\); \}\);/);
});

test('an older toast\'s Undo whose place for the focus has gone puts it on the row the cursor goes back to, or the View\'s title, in sight', () => {
  const rows = ['T-0001', 'T-0003', 'T-0004'], t = loadInput({ rows }), { I, S, D, focused, document } = t;
  withEvents(t); titled(t, rows);
  const gone = new Set(), q = document.querySelector;
  document.querySelector = (s) => (gone.has(s) ? null : q(s));
  S.cur = 'r-T-0003';
  I.onKey(keyOn('x'));
  const first = S.toasts.filter(x => x.undo).at(-1).id;
  rows.splice(1, 1); gone.add('.main [data-k="r-T-0003"] .t');
  assert.equal(S.cur, 'r-T-0004');
  document.activeElement = { closest: (s) => (s === '.toasts' ? {} : null) }; focused.length = 0;
  I.ACT.undo(elWith({ 'data-v': String(first) }));
  assert.equal(D.model.whereOf('T-0003'), 'open', 'undone');
  assert.deepEqual([S.cur, focused.at(-1)], ['r-T-0003', '#page-title'], 'its row isn\'t drawn: the title');
  t.scrolled.length = 0; D.files.fire('afterDraw');
  assert.deepEqual(t.scrolled, ['#page-title'], 'and scrolled into view');
});

test('an act\'s Undo entry is its own toast\'s, whatever toast comes after it', () => {
  const rows = ['T-0001', 'T-0003', 'T-0004'], t = loadInput({ rows }), { I, S, D, focused, document } = t;
  withEvents(t); titled(t, rows);
  S.cur = 'r-T-0003';
  I.onKey(keyOn('x'));
  const mine = S.toasts.filter(x => x.undo).at(-1).id;
  D.ops.commit(D.ops.OPS.addTag('T-0001', 'Lab'), { toast: 'Tagged.', undo: D.ops.OPS.removeTag('T-0001', 'Lab') });
  S.cur = 'r-T-0001';
  document.activeElement = { closest: (s) => (s === '.toasts' ? {} : null) }; focused.length = 0;
  toastUndoBtn(t);
  assert.deepEqual(focused, ['.main [data-k="r-T-0001"] .t'], 'the newer toast names no place: the cursor\'s row');
  focused.length = 0;
  I.ACT.undo(elWith({ 'data-v': String(mine) }));
  assert.deepEqual([S.cur, focused.at(-1)], ['r-T-0003', '.main [data-k="r-T-0003"] .t'], 'the X\'s own toast still puts it back where the X was');
});

test('an Undo that names no place for the focus, pressed on the toast, puts it on the cursor\'s row, or the View\'s title', () => {
  const rows = ['T-0001', 'T-0003'], t = loadInput({ rows }), { I, S, D, focused, document } = t;
  withEvents(t); titled(t, rows);
  const onToast = () => { document.activeElement = { closest: (s) => (s === '.toasts' ? {} : null) }; };
  D.ops.commit(D.ops.OPS.addTag('T-0001', 'Lab'), { toast: 'Tagged.', undo: D.ops.OPS.removeTag('T-0001', 'Lab') });
  S.cur = 'r-T-0003'; onToast(); focused.length = 0;
  toastUndoBtn(t);
  assert.deepEqual(focused, ['.main [data-k="r-T-0003"] .t']);
  D.ops.commit(D.ops.OPS.addTag('T-0001', 'Lab'), { toast: 'Tagged.', undo: D.ops.OPS.removeTag('T-0001', 'Lab') });
  S.cur = null; onToast(); focused.length = 0;
  toastUndoBtn(t);
  assert.deepEqual(focused, ['#page-title']);
  D.ops.commit(D.ops.OPS.addTag('T-0001', 'Lab'), { toast: 'Tagged.', undo: D.ops.OPS.removeTag('T-0001', 'Lab') });
  S.cur = 'r-T-0003'; document.activeElement = { closest: () => null }; focused.length = 0;
  ctrlZ(t);
  assert.deepEqual(focused, [], 'with the focus on the page, it stays there');
});

test('a Snooze from a row puts the cursor and focus on the next row, and its Undo puts them back on the snoozed row', () => {
  const snoozed = () => {
    const rows = ['T-0001', 'T-0003', 'T-0004'], t = loadInput({ rows }), { I, S, D, focused } = t;
    withEvents(t); titled(t, rows);
    D.ops.setItemDue('T-0003', '2026-01-05', '');
    S.cur = 'r-T-0003'; S.snoozeFor = 'T-0003';
    const row = { getAttribute: (k) => (k === 'data-row' ? 'T-0003' : k === 'data-k' ? 'r-T-0003' : null) };
    focused.length = 0;
    I.ACT.snooze(elWith({ 'data-id': 'T-0003', 'data-v': '7' }, { closest: (s) => (s === '[data-row]' ? row : null) }));
    assert.equal(S.snoozeFor, null);
    rows.splice(1, 1);
    assert.deepEqual([S.cur, focused.at(-1)], ['r-T-0004', '.main [data-k="r-T-0004"] .t']);
    rows.splice(1, 0, 'T-0003');
    focused.length = 0;
    return t;
  };
  // Ctrl Z with the focus still where the Snooze left it, and the toast's Undo
  for (const [name, undo, where] of [['Ctrl Z', ctrlZ, (t) => t.document.querySelector('.main [data-k="r-T-0004"] .t')], ['the toast', toastUndoBtn, () => ({ closest: (s) => (s === '.toasts' ? {} : null) })]]) {
    const t = snoozed();
    t.document.activeElement = where(t);
    undo(t);
    assert.deepEqual([t.S.cur, t.focused.at(-1)], ['r-T-0003', '.main [data-k="r-T-0003"] .t'], name);
  }
  // once the User has moved on, Ctrl Z still brings them back
  const t = snoozed();
  t.S.cur = 'r-T-0001'; t.document.activeElement = t.document.querySelector('.main [data-k="r-T-0001"] .t');
  ctrlZ(t);
  assert.deepEqual([t.S.cur, t.focused.at(-1)], ['r-T-0003', '.main [data-k="r-T-0003"] .t'], 'moved on');
});

test('Ctrl Z after the toasts have gone still undoes, newest first, and brings the focus back as it would have', () => {
  const rows = ['T-0001', 'T-0003', 'T-0004'], t = loadInput({ rows }), { I, S, D, focused } = t;
  withEvents(t); titled(t, rows);
  D.ops.setItemDue('T-0003', '2026-01-05', '');
  D.ops.setItemDue('T-0004', '2026-01-05', '');
  S.cur = 'r-T-0003'; S.snoozeFor = 'T-0003';
  const row = { getAttribute: (k) => (k === 'data-row' ? 'T-0003' : k === 'data-k' ? 'r-T-0003' : null) };
  I.ACT.snooze(elWith({ 'data-id': 'T-0003', 'data-v': '7' }, { closest: (s) => (s === '[data-row]' ? row : null) }));
  t.timers.splice(0).forEach(x => { if (x.ms >= 5000) x.fn(); });
  assert.deepEqual(S.toasts.filter(x => x.undo), [], 'the toast has gone');
  t.document.activeElement = t.document.querySelector('.main [data-k="r-T-0004"] .t');
  focused.length = 0;
  ctrlZ(t);
  assert.equal(D.model.item('T-0003').meta['due-date'], '2026-01-05');
  assert.deepEqual([S.cur, focused.at(-1)], ['r-T-0003', '.main [data-k="r-T-0003"] .t']);
  ctrlZ(t);
  assert.equal(D.model.item('T-0004').meta['due-date'] || '', '', 'then the action before it');
  ctrlZ(t);
  assert.equal(D.model.item('T-0003').meta['due-date'] || '', '');
  ctrlZ(t);
  assert.equal(S.toasts.at(-1).text, 'Nothing to undo.');
});

test('when a toast shows over the focused element, its pane scrolls it clear above the toast, and nothing scrolls otherwise', () => {
  const t = loadInput(), { D, document, element, window } = t;
  // .toasts is centred, 18px from the foot, min(600px, 100vw - 32px) wide
  const toasts = (vw) => { const w = Math.min(600, vw - 32); return { top: 722, bottom: 782, left: (vw - w) / 2, right: (vw + w) / 2 }; };
  const pane = { scrollTop: 100 }, at = (top, left, right) => ({ getBoundingClientRect: () => ({ top, bottom: top + 30, left, right }), closest: (s) => (s === '.main, .panel' ? pane : null) });
  const toast = (vw) => { window.innerWidth = vw; element('.toasts', { getBoundingClientRect: () => toasts(vw) }); D.ops.toastShow('Done.', true); D.files.fire('afterDraw'); };
  document.activeElement = at(700, 70, 400);
  toast(420);
  assert.equal(pane.scrollTop, 120, 'in a narrow window: its bottom 12px above the toast');
  D.files.fire('afterDraw');
  assert.equal(pane.scrollTop, 120, 'once, when the toast shows, not on every draw');
  document.activeElement = at(300, 70, 400);
  toast(420);
  assert.equal(pane.scrollTop, 120, 'not when the toast is clear of it');
  document.activeElement = at(700, 1180, 1260);
  toast(1600);
  assert.equal(pane.scrollTop, 120, 'at full width, not when the toast is to one side of it');
  document.activeElement = at(700, 300, 1300);
  toast(1600);
  assert.equal(pane.scrollTop, 140, 'at full width, only when the toast truly covers it');
  document.activeElement = { getBoundingClientRect: () => ({ top: 700, bottom: 730, left: 600, right: 900 }), closest: () => null };
  toast(1600);
  assert.equal(pane.scrollTop, 140, 'nor when it is in neither pane');
});

test('J or K moving the cursor to a row under a toast scrolls the row clear above it, at any width', () => {
  for (const vw of [420, 1400]) {
    const rows = ['T-0001', 'T-0003'], t = loadInput({ rows }), { I, D, document, element, window } = t;
    withEvents(t); titled(t, rows);
    const w = Math.min(600, vw - 32), pane = { scrollTop: 100 }, props = {};
    window.innerWidth = vw; window.innerHeight = 900;
    document.documentElement.style = { setProperty: (k, v) => { props[k] = v; } };
    element('.toasts', { getBoundingClientRect: () => ({ top: 722, bottom: 782, left: (vw - w) / 2, right: (vw + w) / 2 }) });
    const row = { getBoundingClientRect: () => ({ top: 700, bottom: 760, left: 20, right: vw - 20 }) };
    const at = { getBoundingClientRect: () => ({ top: 710, bottom: 740, left: 40, right: 200 }), closest: (s) => (s === '.main, .panel' ? pane : s === '.main [data-row]' ? row : null) };
    D.ops.toastShow('Done.', true); D.files.fire('afterDraw');
    I.onKey(keyOn('j'));
    document.activeElement = at;
    D.files.fire('afterDraw');
    assert.equal(pane.scrollTop, 150, vw + ': the whole row, 12px above the toast');
    D.files.fire('afterDraw');
    assert.equal(pane.scrollTop, 150, vw + ': once, not on every draw');
    assert.equal(props['--toast-room'], undefined, vw + ': the room under the rows is render\'s to set');
  }
  assert.match(readRepo('ui/discerny.css'), /#app:has\(\.toast\) \.main::after\{content:'';display:block;height:var\(--toast-room,0\)\}/);
});

test('a toast\'s Undo button says Ctrl Z does the same, on one line', () => {
  const t = loadInput(), { D, S } = t;
  D.ops.toastShow('Changed the urgency of T-0001.', D.ops.OPS.meta('T-0001', { urgency: '' }));
  assert.match(D.views.page(), /<button type="button" class="undo" data-act="undo" data-v="\d+">Undo \(Ctrl Z\)<\/button>/);
  assert.match(readRepo('ui/discerny.css'), /\.toast \.undo\{flex:none;white-space:nowrap;/);
  assert.ok(S.toasts.length);
});

test('Escape with the Snooze choices open closes them and puts the focus back on Snooze…, in sight, leaving the panel open', () => {
  const rows = ['T-0001', 'T-0003'], t = loadInput({ rows }), { I, S, D, focused, element, scrolled } = t;
  withEvents(t); titled(t, rows);
  const open = '.main [data-act="snooze-open"][data-id="T-0003"]';
  element(open);
  I.select('T-0003');
  S.snoozeFor = 'T-0003'; focused.length = 0; scrolled.length = 0;
  I.onKey(keyOn('Escape'));
  D.files.fire('afterDraw');
  assert.deepEqual([S.snoozeFor, S.sel, focused.at(-1), scrolled], [null, 'T-0003', open, [open]]);
  S.snoozeFor = 'T-0003'; focused.length = 0; scrolled.length = 0;
  I.ACT['snooze-cancel'](elWith({}));
  D.files.fire('afterDraw');
  assert.deepEqual([S.snoozeFor, focused.at(-1), scrolled], [null, open, [open]], 'Cancel does the same');
});

test('Escape or Cancel with the Prep choices open puts the focus back on Prep required…, in sight', () => {
  const t = newsEvents(loadInput({ rows: [{ k: 'prep-EV-0001', row: 'EV-0001' }] })), { I, S, D, focused, element, scrolled } = t;
  S.view = 'inbox';
  const open = '.main [data-k="prep-EV-0001"] [data-act="prep-open"]';
  element(open);
  for (const close of [() => I.onKey(keyOn('Escape')), () => I.ACT['prep-cancel'](elWith({}))]) {
    S.prepFor = 'EV-0001'; focused.length = 0; scrolled.length = 0;
    close();
    D.files.fire('afterDraw');
    assert.deepEqual([S.prepFor, focused.at(-1), scrolled], [null, open, [open]]);
  }
});

const PRJS = '# Projects\n\n- Widgets {id: PRJ-0001; type: project; status: active}\n- Specs {id: PRJ-0002; type: workstream; status: active; parent: PRJ-0001}\n- Safety {id: PRJ-0003; type: project; status: active}\n';
const aboutEvents = (t) => {
  t.S.m.projects = t.D.core.eParse(PRJS);
  const bo = { 'people-involved': 'Bo Example, Ann Example', projects: 'PRJ-0002' }, ann = { 'people-involved': 'Ann Example', projects: 'PRJ-0001' };
  return datedEvents(t, [
    [1, 'meeting', 'Second', { start: '3 10:00', ...ann }], [2, 'meeting', 'First', { start: '1 10:00', end: '1 11:00', ...bo }], [3, 'meeting', 'Last week', { start: '-7 10:00', ...ann }],
    [4, 'meeting', 'Off', { start: '2 10:00', status: 'cancelled', ...ann }], [5, 'focus', 'Report', { start: 1, ...ann }], [6, 'personal', 'Lunch', { start: 1, ...ann }], [7, 'meeting', 'Someone else', { start: 1, projects: 'PRJ-0003' }],
  ], { old: [[8, 'meeting', 'Long ago', { start: '-60 10:00', ...ann }]], items: '- [ ] T-0001 Order the widgets {type: task; due-date: {2}; projects: PRJ-0001; people-involved: Ann Example}\n' });
};

test('a Person\'s page lists the Meetings with them, coming ones first, and no other Event', () => {
  const t = aboutEvents(loadViews()), b = viewOf(t, 'person', 'P-0001').body, coming = secOf(b, 'pm'), past = secOf(b, 'pmp');
  assert.match(coming, />Meetings with Ann</);
  assert.deepEqual(ids(coming), ['EV-0002', 'EV-0004', 'EV-0001'], 'the next first');
  assert.match(past, />Past meetings with Ann</);
  assert.deepEqual(ids(past), ['EV-0003', 'EV-0008'], 'the latest first, archived ones too');
  assert.deepEqual(ids(b).filter(id => id.startsWith('EV')).length, 5);
  assert.match(coming, /class="meta">Specs · Bo Example</, 'and who else is there');
  assert.match(coming, /class="b when">Tomorrow 10:00</);
  assert.match(coming, />Cancelled</);
  assert.doesNotMatch(past, /[Oo]verdue/);
  assert.deepEqual(ids(secOf(b, 'po')), ['T-0001']);
  assert.equal(secOf(viewOf(datedEvents(t, []), 'person', 'P-0001').body, 'pm'), '');
});

// A day in the right shape that is no day in the calendar, and that would roll over to n days from today: day 31 + n of last month, say
const rollsTo = (M, n) => { const [y, m, d] = M.addDays(M.todayStr(), n).split('-').map(Number), last = new Date(Date.UTC(y, m - 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7) + '-' + String(last + d).padStart(2, '0'); };

test('a Meeting whose start isn\'t in the calendar shows its start as written, waits last among those to come after its end, and is never asked about prep', () => {
  const ann = { 'people-involved': 'Ann Example', 'organiser-email': 'bo@example.com', acknowledged: 'no' };
  const t = datedEvents(loadViews(), [
    [1, 'meeting', 'Sync soon', { start: '1 10:00', end: '1 11:00', ...ann }], [2, 'meeting', 'Sync day 31', { start: -9, end: -7, ...ann }],
    [3, 'meeting', 'Sync month 13', { start: '-8 10:00', end: '0 00:01', ...ann }], [4, 'meeting', 'Sync last week', { start: '-7 10:00', end: '-7 11:00', ...ann }],
    [5, 'meeting', 'Sync rolled', { start: '3 10:00', end: '3 11:00', ...ann }],
  ], { items: '- [ ] T-0001 Order the widgets {type: task}\n' });
  const { S, D } = t, M = D.model, set = (id, k, v) => { const m = M.event(id).meta; delete m['start-date']; delete m['start-datetime']; m[k] = v; S.ver++; };
  set('EV-0002', 'start-date', '2027-02-31');
  set('EV-0003', 'start-datetime', '2026-13-01 10:00');
  set('EV-0005', 'start-datetime', rollsTo(M, 3) + ' 10:00');
  assert.deepEqual(['EV-0002', 'EV-0003'].map(id => M.evSpan(M.event(id))), ['2027-02-31', '2026-13-01 10:00'], 'as written, alone, with no span to its end');
  const on = M.meetingsOn(() => true);
  assert.deepEqual([on.coming.map(e => e.id), on.past.map(e => e.id)], [['EV-0001', 'EV-0002', 'EV-0003', 'EV-0005'], ['EV-0004']], 'not past by its real end, and last');
  const b = viewOf(t, 'person', 'P-0001').body;
  assert.deepEqual([ids(secOf(b, 'pm')), ids(secOf(b, 'pmp'))], [['EV-0001', 'EV-0002', 'EV-0003', 'EV-0005'], ['EV-0004']]);
  assert.deepEqual(M.newEvents().map(e => e.id), ['EV-0004', 'EV-0001', 'EV-0002', 'EV-0003', 'EV-0005'], 'New in your calendar lists them after the dated ones');
  assert.deepEqual(M.prepQuestions().map(e => e.id), ['EV-0001'], 'not one that would roll over to three days from now');
  const panel = (id) => { S.sel = id; S.panel = true; S.tab = 'details'; return D.views.vPanel(); };
  assert.equal(rowOf(panel('EV-0005'), 'Prep'), null, 'no Prep required in its panel');
  assert.equal(rowOf(panel('EV-0002'), 'Prep'), null);
  assert.match(rowOf(panel('EV-0001'), 'Prep'), /^Prep required\?/);
  S.view = 'today';
  assert.match(t.V.page(), /<span class="k">Meetings<\/span><span class="v">None today</, 'the Meetings card doesn\'t count it as over today');
  assert.deepEqual(t.V.linkCands('T-0001', 'related', 'sync').list.map(x => x.id), ['EV-0001', 'EV-0005', 'EV-0003', 'EV-0002', 'EV-0004'], 'the relate search puts them after the dated ones to come, the newest first as it does for a tie');
});

test('a Meeting whose start is on a real day at no real time of day counts as having no date, as one on no real day does', () => {
  const ann = { 'people-involved': 'Ann Example', 'organiser-email': 'bo@example.com', acknowledged: 'no' };
  const t = datedEvents(loadViews(), [
    [1, 'meeting', 'Sync soon', { start: '1 10:00', end: '1 11:00', ...ann }], [2, 'meeting', 'Sync hour 25', { start: '2 10:00', end: '2 11:00', ...ann }],
    [3, 'meeting', 'Sync hour 24', { start: '-8 10:00', end: '0 00:01', ...ann }], [4, 'meeting', 'Sync last week', { start: '-7 10:00', end: '-7 11:00', ...ann }],
  ], { items: '- [ ] T-0001 Order the widgets {type: task}\n' });
  const { S, D } = t, M = D.model, set = (id, v) => { M.event(id).meta['start-datetime'] = v; S.ver++; };
  const in2 = M.addDays(M.todayStr(), 2) + ' 25:00', ago8 = M.addDays(M.todayStr(), -8) + ' 24:00';
  set('EV-0002', in2);
  set('EV-0003', ago8);
  assert.deepEqual(['EV-0002', 'EV-0003'].map(id => M.evSpan(M.event(id))), [in2, ago8], 'as written, alone');
  assert.deepEqual(['EV-0002', 'EV-0003'].map(id => M.dayLabel(M.event(id))), [in2, ago8]);
  const on = M.meetingsOn(() => true);
  assert.deepEqual([on.coming.map(e => e.id), on.past.map(e => e.id)], [['EV-0001', 'EV-0002', 'EV-0003'], ['EV-0004']], 'not past by its real end, and last');
  assert.deepEqual(M.comingMeetings().map(e => e.id), ['EV-0001']);
  assert.deepEqual(M.newEvents().map(e => e.id), ['EV-0004', 'EV-0001', 'EV-0002', 'EV-0003'], 'New in your calendar lists them after the dated ones');
  assert.deepEqual(M.prepQuestions().map(e => e.id), ['EV-0001'], 'not one two days from now at 25:00');
  const panel = (id) => { S.sel = id; S.panel = true; S.tab = 'details'; return D.views.vPanel(); };
  assert.equal(rowOf(panel('EV-0002'), 'Prep'), null, 'no Prep required in its panel');
  assert.match(rowOf(panel('EV-0001'), 'Prep'), /^Prep required\?/);
  assert.deepEqual(M.calendarDays().map(d => [d.day, d.events.map(e => e.id)]).filter(([, l]) => l.length), [[M.addDays(M.todayStr(), -7), ['EV-0004']], [M.addDays(M.todayStr(), 1), ['EV-0001']], ['', ['EV-0002', 'EV-0003']]], 'the Calendar puts them with the Events that have no day');
  S.view = 'today';
  assert.match(t.V.page(), /<span class="k">Meetings<\/span><span class="v">None today</, 'the Meetings card doesn\'t count it as over today');
  assert.deepEqual(t.V.linkCands('T-0001', 'related', 'sync').list.map(x => x.id), ['EV-0001', 'EV-0003', 'EV-0002', 'EV-0004'], 'the relate search puts them after the dated ones to come');
});

test('an Event whose end is no real date and time shows its start alone, as one with no end does', () => {
  const t = datedEvents(loadViews(), [[1, 'meeting', 'Sync', { start: '1 10:00' }], [2, 'personal', 'Away', { start: '1' }]]);
  const { S, D } = t, M = D.model, set = (id, k, v) => { M.event(id).meta[k] = v; S.ver++; };
  const day = M.addDays(M.todayStr(), 1), shown = (id) => M.evSpan(M.event(id));
  const alone = M.fmtDT(day + ' 10:00');
  for (const end of ['2027-02-31 11:00', day + ' 25:00', day + ' 24:00', day + ' 10:60']) { set('EV-0001', 'end-datetime', end); assert.equal(shown('EV-0001'), alone, end); }
  set('EV-0001', 'end-datetime', day + ' 11:00');
  assert.equal(shown('EV-0001'), alone + ' to 11:00', 'a real end still shows');
  set('EV-0002', 'end-date', '2027-02-31');
  assert.equal(shown('EV-0002'), M.fmt(day) + ', all day', 'not "to 2027-02-31"');
  assert.equal(M.evTimes(M.event('EV-0002')), 'All day');
});

test('a Project\'s page lists its Meetings with those of the projects under it, and counts them in its facts', () => {
  const t = aboutEvents(loadViews()), page = () => viewOf(t, 'project', 'PRJ-0001').body, b = page(), fact = (html, k) => new RegExp('<div class="k">' + k + '</div><div class="v">(.*?)</div></div>').exec(html)[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  assert.deepEqual(ids(secOf(b, 'pm')), ['EV-0002', 'EV-0004', 'EV-0001']);
  assert.match(secOf(b, 'pm'), />Meetings</);
  assert.deepEqual(ids(secOf(b, 'pmp')), ['EV-0003', 'EV-0008']);
  assert.match(b, /data-act="open" data-id="EV-0002"[^>]*>Tomorrow 10:00, First</);
  assert.equal(fact(b, 'Key meeting'), 'Tomorrow 10:00, First');
  assert.equal(fact(b, 'Next date'), 'Tomorrow 10:00, First');
  assert.equal(fact(b, 'People involved'), 'Ann Example Bo Example');
  assert.deepEqual(ids(secOf(viewOf(t, 'project', 'PRJ-0002').body, 'pm')), ['EV-0002']);
  t.S.m.calendar.events = t.S.m.calendar.events.filter(e => !['EV-0001', 'EV-0002'].includes(e.id)); t.S.ver++;
  assert.equal(fact(page(), 'Key meeting'), 'None scheduled', 'not one that is cancelled');
  assert.match(fact(page(), 'Next date'), /Order the widgets/);
});

test('a Project\'s card counts its coming Meetings, and takes its next date from them too', () => {
  const t = aboutEvents(loadViews()), b = viewOf(t, 'projects').body, card = (id) => new RegExp('<article class="ecard" data-k="c-' + id + '".*?</article>').exec(b)[0];
  assert.match(card('PRJ-0001'), /Next date<\/span> Tomorrow 10:00, First</);
  assert.match(card('PRJ-0001'), /1 action, 2 meetings, 0 done/);
  assert.match(card('PRJ-0002'), /0 actions, 1 meeting, 0 done/);
});

test('no Item is taken for a Meeting anywhere in the page, or can be made one', () => {
  for (const f of SCRIPTS.filter(f => !f.endsWith('core.js'))) assert.doesNotMatch(readRepo(f), /\btype\s*[!=]==?\s*'meeting'|type:\s*'meeting'|\['meeting'/, f);
  // an Item someone typed that way by hand reads as a Task, and stays in the lists of things to do
  const t = datedEvents(loadViews(), [], { items: '- [ ] T-0001 Old sync {type: meeting; due-date: {1}; people-involved: Ann Example; projects: PRJ-0001}\n' });
  t.S.view = 'today';
  assert.match(t.V.page(), /<span class="k">Meetings<\/span><span class="v">None today</);
  assert.deepEqual(ids(secOf(viewOf(t, 'person', 'P-0001').body, 'po')), ['T-0001']);
  for (const id of ['P-0001', 'PRJ-0001']) assert.equal(secOf(viewOf(t, id[1] === '-' ? 'person' : 'project', id).body, 'pm'), '', id);
  t.S.qa = 'Order widgets'; t.S.view = 'today';
  assert.doesNotMatch(t.V.vQuick(), /[Mm]eeting/);
});

// ---------------------------------------------------------------- start-up as it runs

// Runs main over a fresh copy of the rest, with openFolder counted and `stored` as the folder handle the browser remembers.
async function startUp({ stored = null, ...opts } = {}) {
  const t = loadInput(opts);
  t.S.ready = false; t.S.width = 0;
  t.opened = 0;
  t.I.openFolder = () => { t.opened++; };
  t.D.files.idbGet = async (k) => (k === 'dir' ? stored : null);
  new Function('D', 'document', 'window', 'location', readRepo('ui/main.js'))(t.D, t.document, t.window, t.location);
  for (let i = 0; i < 10; i++) await new Promise(r => setImmediate(r));
  return t;
}
const noServer = async () => { throw new Error('no server'); };
const aPicker = async () => null;
const folderHandle = (permission) => ({ kind: 'directory', name: 'Work', queryPermission: async () => { if (permission instanceof Error) throw permission; return permission; } });
const uiEvent = (target, more = {}) => { const ev = { target, returnValue: undefined, defaultPrevented: false, preventDefault() { ev.defaultPrevented = true; }, ...more }; return ev; };

test('start-up adds to nothing on D, measures first and sets its listeners', async () => {
  const { D, S, listeners } = await startUp({ protocol: 'file:' });
  assert.deepEqual(Object.keys(D), ['core', 'files', 'model', 'ops', 'links', 'views', 'render', 'input']);
  assert.equal(S.width, 1600);
  assert.deepEqual([...listeners].sort(), ['beforeinput', 'beforeunload', 'change', 'click', 'focusout', 'hashchange', 'input', 'keydown', 'resize', 'scroll', 'submit']);
});

test('the first gate: a served page opens the folder, with no picker or permission', async () => {
  const t = await startUp({ fetch: async () => ({ ok: true, json: async () => ({ folder: 'x', session: 's' }) }) });
  assert.equal(t.opened, 1);
  assert.equal(t.S.gate.mode, 'pick', 'the gate is as it started, and openFolder takes it from here');
  assert.equal(t.D.files.srv.folder, 'x');
});

test('the first gate: a browser with no picker says so, served or not', async () => {
  for (const opts of [{ protocol: 'file:' }, { protocol: 'http:', fetch: noServer }]) {
    const t = await startUp(opts);
    assert.equal(t.S.gate.mode, 'nosupport');
    assert.equal(t.opened, 0);
    assert.ok(t.frames.length, 'and it draws');
  }
});

test('the first gate: with the picker and nothing remembered, it asks for a folder', async () => {
  for (const stored of [null, { kind: 'file', name: 'Work' }]) {
    const t = await startUp({ protocol: 'file:', picker: aPicker, stored });
    assert.equal(t.S.gate.mode, 'pick');
    assert.equal(t.opened, 0);
    assert.ok(t.frames.length, 'and it draws');
  }
});

test('the first gate: a remembered folder with permission opens, without it asks to reconnect', async () => {
  const handle = folderHandle('granted'), yes = await startUp({ protocol: 'file:', picker: aPicker, stored: handle });
  assert.equal(yes.opened, 1);
  assert.equal(yes.D.files.dir, handle);
  assert.equal(yes.S.folder, 'Work');
  for (const answer of ['prompt', 'denied', new Error('no')]) {
    const t = await startUp({ protocol: 'file:', picker: aPicker, stored: folderHandle(answer) });
    assert.equal(t.opened, 0);
    assert.equal(t.S.gate.mode, 'reconnect');
    assert.equal(t.S.folder, 'Work');
    assert.ok(t.frames.length, 'and it draws');
  }
});

test('start-up\'s listeners hand clicks, field changes, typing, forms and keys to input', async () => {
  const { I, handlers } = await startUp({ protocol: 'file:' }), got = [];
  const el = (attr, name, more) => elWith({ [attr]: name }, { closest: (s) => (s === '[data-act]' ? elOn : null), ...more });
  let elOn = null;
  I.ACT.probe = (e) => got.push(['act', e]); I.CH.probe = (e) => got.push(['ch', e]); I.IN.probe = (e) => got.push(['in', e]); I.SUB.probe = (f) => got.push(['sub', f]);
  elOn = el('data-act', 'probe');
  handlers.click(uiEvent(elOn));
  assert.deepEqual(got.pop(), ['act', elOn]);
  elOn = el('data-act', 'probe', { disabled: true });
  handlers.click(uiEvent(elOn));
  elOn = null;
  handlers.click(uiEvent(el('data-act', 'probe')));
  handlers.click(uiEvent({}));
  assert.equal(got.length, 0, 'a disabled button, a click on nothing and a target with no closest all do nothing');
  const f = el('data-ch', 'probe');
  handlers.change(uiEvent(f));
  assert.deepEqual(got.pop(), ['ch', f]);
  const i = el('data-in', 'probe');
  handlers.input(uiEvent(i));
  assert.deepEqual(got.pop(), ['in', i]);
  const s = el('data-sub', 'probe'), sent = uiEvent(s);
  handlers.submit(sent);
  assert.deepEqual(got.pop(), ['sub', s]);
  assert.equal(sent.defaultPrevented, true);
  const other = uiEvent(el('data-sub', 'nothing-here'));
  handlers.submit(other);
  assert.equal(other.defaultPrevented, false);
  assert.equal(handlers.keydown, I.onKey);
});

test('a click on the dialog\'s background closes only when it is on the background itself', async () => {
  const { I, handlers } = await startUp({ protocol: 'file:' });
  let closed = 0;
  I.ACT['dlg-bg'] = () => { closed++; };
  const bg = elWith({ 'data-act': 'dlg-bg' });
  handlers.click(uiEvent({ closest: () => bg }));
  assert.equal(closed, 0, 'a click inside the dialog');
  bg.closest = () => bg;
  handlers.click(uiEvent(bg));
  assert.equal(closed, 1);
});

test('start-up\'s resize measures, hashchange lands only on a hash the page didn\'t write, and leaving warns only of unsaved work', async () => {
  const { D, I, S, handlers, window, location } = await startUp({ protocol: 'file:' });
  window.innerWidth = 900;
  handlers.resize();
  assert.equal(S.width, 900);
  let landed = 0;
  I.land = () => { landed++; };
  location.hash = '#/waiting-for';
  handlers.hashchange();
  assert.equal(landed, 0, 'before the folder is read');
  S.ready = true;
  handlers.hashchange();
  assert.equal(landed, 1);
  D.links.nav.hashOwn = location.hash;
  handlers.hashchange();
  assert.equal(landed, 1, 'a hash the page wrote itself');
  const leave = (jobs) => { D.files.Q.jobs.length = 0; D.files.Q.jobs.push(...jobs); const ev = uiEvent({}); handlers.beforeunload(ev); return ev.defaultPrevented; };
  assert.equal(leave([]), false);
  assert.equal(leave([{ sync: true }]), false);
  assert.equal(leave([{ label: 'a save' }]), true);
  const held = I.saveHeld;
  I.saveHeld = () => { D.files.Q.jobs.push({ label: 'a date still being typed' }); return true; };
  assert.equal(leave([]), true, 'a date the User was typing is saved first, and its save is waited for');
  I.saveHeld = held;
  D.files.Q.jobs.length = 0;
});

test('start-up\'s scroll marks the head of the main column, and nothing else', async () => {
  const { S, handlers } = await startUp({ protocol: 'file:' });
  const toggled = [], head = { classList: { toggle: (c, on) => toggled.push([c, on]) } };
  const main = { id: 'main', scrollTop: 10, querySelector: () => head };
  handlers.scroll(uiEvent({ id: 'other', scrollTop: 10 }));
  assert.ok(!S.scrolled);
  handlers.scroll(uiEvent(main));
  assert.equal(S.scrolled, true);
  assert.deepEqual(toggled, [['scrolled', true]]);
  handlers.scroll(uiEvent(main));
  assert.equal(toggled.length, 1, 'only a change touches the head');
  main.scrollTop = 0;
  handlers.scroll(uiEvent(main));
  assert.deepEqual(toggled[1], ['scrolled', false]);
});

// ---------------------------------------------------------------- and the test would catch it if they didn't

const tags = (...names) => names.map(n => `<script src="ui/${n}.js"></script>`).join('\n');
const page = (body, head = '<script>theme</script>') => `<head>${head}<link rel="stylesheet" href="ui/discerny.css"></head><body>${body}</body>`;
const everyTag = tags(...CONCERNS);
const listed = [...SCRIPTS, STYLESHEET];

test('layout: a good page and folder pass', () => {
  assert.deepEqual(layoutProblems(page(everyTag), listed), []);
});

test('layout: fails when the script tags are out of concern order, or main isn\'t last', () => {
  assert.match(layoutProblems(page(tags('files', 'core', ...CONCERNS.slice(2))), listed).join(), /out of concern order/);
  assert.match(layoutProblems(page(tags('main', ...CONCERNS.slice(0, -1))), listed).join(), /out of concern order/);
});

test('layout: fails when ui/ holds an unlisted file', () => {
  assert.match(layoutProblems(page(everyTag), [...listed, 'ui/extra.js']).join(), /unlisted file: ui\/extra\.js/);
  assert.match(layoutProblems(page(everyTag), [...listed, 'ui/notes.md']).join(), /unlisted file: ui\/notes\.md/);
});

test('layout: fails when any concern has no tag, with its file there or not, or a tag names a missing or unknown file', () => {
  for (const c of CONCERNS) {
    const without = tags(...CONCERNS.filter(x => x !== c)), gone = new RegExp(`no script tag loads ui/${c}\\.js`);
    assert.match(layoutProblems(page(without), listed).join(), gone);
    assert.match(layoutProblems(page(without), listed.filter(f => f !== `ui/${c}.js`)).join(), gone);
  }
  assert.match(layoutProblems(page(everyTag), listed.filter(f => f !== 'ui/model.js')).join(), /names ui\/model\.js/);
  assert.match(layoutProblems(page(`${everyTag}\n<script src="ui/other.js"></script>`), listed).join(), /ui\/other\.js, which isn't a concern's file/);
});

test('layout: fails on a module, a deferred script, or a missing stylesheet', () => {
  assert.match(layoutProblems(page(everyTag.replace('<script src="ui/core.js"', '<script type="module" src="ui/core.js"')), listed).join(), /isn't an ordinary script tag/);
  assert.match(layoutProblems(page(everyTag.replace('<script src="ui/core.js"', '<script defer src="ui/core.js"')), listed).join(), /isn't an ordinary script tag/);
  assert.match(layoutProblems(`<head><script>theme</script></head><body>${everyTag}</body>`, listed).join(), /stylesheets should be/);
});

test('layout: fails when the page holds any script or style of its own but the snippet in its head', () => {
  assert.match(layoutProblems(page(`${everyTag}<script>boot();</script>`), listed).join(), /body holds a script of its own/);
  assert.match(layoutProblems(page(`<script>boot();</script>${everyTag}`), listed).join(), /body holds a script of its own/);
  assert.match(layoutProblems(page(everyTag, '<script>a</script><script>b</script>'), listed).join(), /head should hold one script/);
  assert.match(layoutProblems(page(everyTag, ''), listed).join(), /head should hold one script/);
  assert.match(layoutProblems(page(everyTag, '<script>theme</script><style>a { color: red }</style>'), listed).join(), /style of its own/);
  assert.match(layoutProblems(page(`<style>a { color: red }</style>${everyTag}`), listed).join(), /style of its own/);
});

const goodCore = "var D = { core: {} };\nfunction f(a) { var b = a + 1, c = Math.max(b, 2); return [b, c].map(function (x) { return x; }); }\n";

test('core: a good file passes', () => {
  assert.deepEqual(coreProblems(goodCore), []);
});

test('core: fails when it touches state, the DOM or disk, or uses anything else outside itself', () => {
  for (const use of ['S.m', 'S.view', 'document.title', 'window.innerWidth', 'location.hash', "localStorage.getItem('x')", "fetch('/x')", "fs.readFileSync('x')", "require('fs')", 'process.env', 'indexedDB.open', 'setTimeout(f)', 'console.log(1)', 'render()', 'D.model'])
    assert.ok(coreProblems(`${goodCore}function g() { return ${use}; }\n`).length, use);
});

test('core: fails when it uses D beyond creating it', () => {
  assert.match(coreProblems(`${goodCore}function g() { return D.core; }\n`).join(), /only to create it/);
  assert.match(coreProblems('function g() { return 1; }\n').join(), /only to create it/);
});

test('core: words in strings, comments, regular expressions and property names are not uses', () => {
  const quiet = [
    "var a = 'document.title and S.m';",
    'var b = "window.x";',
    '// document.title',
    '/* fetch(1) */',
    'var c = /location\\.hash[/]document/g;',
    'var d = { document: 1, window: 2 };',
    'var e = d.document + d.window;',
    'var g = `template document text`;',
  ].join('\n');
  assert.deepEqual(coreProblems(`${goodCore}${quiet}\n`), []);
});

test('core: code inside a template runs, so it counts', () => {
  assert.match(coreProblems(`${goodCore}var t = \`x \${document.title} y\`;\n`).join(), /core uses document/);
});

const goodFiles = "(function () { 'use strict'; var Q = { jobs: [] }; function f(a) { setTimeout(f, 1); return fetch(a); } D.files = { get Q() { return Q; }, f: f }; })();\n";
const smallCore = 'var D = { core: {} };\nfunction parse(t) { return t; }\n';

test('files: a good file passes', () => {
  assert.deepEqual(filesProblems(goodFiles, smallCore), []);
  assert.deepEqual(filesProblems(`${goodFiles}var x = parse('document.title and S.m');\n`, smallCore), []);
});

test('files: fails when it knows of state or Items, uses the DOM, or uses anything outside itself and core', () => {
  for (const use of ['S.m', 'S', 'OPS.x', 'j.items', 'j.meta', 'm.people', 'document.title', 'window.x', 'location.reload()', 'render()', 'toastShow(a)', 'localStorage.x', 'parseFake(a)'])
    assert.ok(filesProblems(`${goodFiles}function g(a) { return ${use}; }\n`, smallCore).length, use);
});

const goodModel = "(function () { 'use strict'; var S = { a: 1 }; function f(k) { return parse(localStorage.getItem(k)); } D.model = { S: S, f: f }; D.files.install('folderState', f); })();\n";

test('model: a good file passes, and quiet words are not uses', () => {
  assert.deepEqual(modelProblems(goodModel, smallCore), []);
  assert.deepEqual(modelProblems(`${goodModel}var x = 'document.title and a < b'; // window.x\n`, smallCore), []);
});

test('model: fails when it uses the DOM or anything outside itself and core', () => {
  for (const use of ['document.title', 'window.innerWidth', 'location.hash', 'fetch(a)', 'indexedDB.open(a)', 'setTimeout(f)', 'render()', 'OPS.x', 'commit(a)', 'esc(a)'])
    assert.ok(modelProblems(`${goodModel}function g(a) { return ${use}; }\n`, smallCore).length, use);
});

test('model: fails when it reaches files for anything but its hook', () => {
  for (const use of ['D.files.writeText(a, a)', 'D.files.requestSync()', 'D.files.Q.jobs', 'D.files.kick()', 'D.files.srv'])
    assert.match(modelProblems(`${goodModel}function g(a) { return ${use}; }\n`, smallCore).join(), /never changes files/, use);
});

test('model: fails when it builds markup, in a string or a template', () => {
  for (const use of [`'<div class="x">'`, `"<span>"`, `'</div>'`, `'  <b>'`, '`<li>${a}</li>`'])
    assert.match(modelProblems(`${goodModel}function g(a) { return ${use}; }\n`, smallCore).join(), /builds markup/, use);
  assert.deepEqual(markupProblems('model', "var a = '<' + b; var c = x < y; var d = '< 3';"), []);
});

const goodOps = "(function () { 'use strict'; var S = D.model.S; function f(a) { setTimeout(f, 1); console.error(a); D.files.fire('redraw'); return parse(a); } D.ops = { f: f }; D.files.install('toast', f); })();\n";

test('ops: a good file passes, and quiet words are not uses', () => {
  assert.deepEqual(opsProblems(goodOps, smallCore), []);
  assert.deepEqual(opsProblems(`${goodOps}var x = 'document.title and a < b'; // window.x\n`, smallCore), []);
});

test('ops: fails when it uses the DOM, location or anything else outside itself and core', () => {
  for (const use of ['document.title', 'window.innerWidth', 'location.hash', 'localStorage.x', 'fetch(a)', 'render()', 'go(a)', 'focusLater(a)', 'esc(a)', 'requestAnimationFrame(a)'])
    assert.ok(opsProblems(`${goodOps}function g(a) { return ${use}; }\n`, smallCore).length, use);
});

test('ops: fails when it builds markup, in a string or a template', () => {
  for (const use of [`'<div class="x">'`, `"<span>"`, `'</div>'`, '`<li>${a}</li>`'])
    assert.match(opsProblems(`${goodOps}function g(a) { return ${use}; }\n`, smallCore).join(), /builds markup/, use);
});

test('ops: fails when it reaches a concern after it, or fires a hook not its own', () => {
  assert.match(namespaceProblems('ops', 'D.links.go(); ').join(), /ops uses D\.links/);
  assert.match(namespaceProblems('ops', 'D.views.page(); ').join(), /ops uses D\.views/);
  assert.match(namespaceProblems('ops', 'D.model.S = 1; ').join(), /assigns to D\.model\.S/);
  assert.match(hookProblems([{ concern: 'ops', src: "D.files.fire('toast', 'x');" }]).join(), /ops fires toast/);
  assert.match(hookProblems([{ concern: 'ops', src: "D.files.install('redraw', f);" }]).join(), /ops installs redraw/);
  assert.deepEqual(hookProblems([{ concern: 'ops', src: "D.files.fire('redraw'); D.files.install('toast', f); D.files.install('runJob', f); D.files.install('afterJob', f);" }]), []);
});

const goodLinks = "(function () { 'use strict'; var S = D.model.S, nav = { hashOwn: '' }; function f(a) { if (location.hash !== nav.hashOwn) return encodeURIComponent(a); location.replace(a); location.hash = a; return parse(D.model.item(a)); } D.links = { f: f, nav: nav }; })();\n";

test('links: a good file passes, and quiet words are not uses', () => {
  assert.deepEqual(linksProblems(goodLinks, smallCore), []);
  assert.deepEqual(linksProblems(`${goodLinks}var x = 'D.ops.commit(a) and document.title and a < b'; // go(a)\n`, smallCore), []);
});

test('links: fails when it changes Items, navigates, uses the DOM or anything else outside itself and core', () => {
  for (const use of ['D.ops.commit(a)', 'D.ops.toastShow(a)', 'go(a)', 'select(a)', 'openLink(a)', 'render()', 'focusLater(a)', 'document.title', 'window.innerWidth', 'fetch(a)', 'localStorage.x', 'OPS.ack(a)', 'commit(a)'])
    assert.ok(linksProblems(`${goodLinks}function g(a) { return ${use}; }\n`, smallCore).length, use);
});

test('links: fails when it uses the address for more than the hash', () => {
  for (const use of ['location.href', 'location.reload()', 'location.assign(a)', 'location', 'location.pathname'])
    assert.match(linksProblems(`${goodLinks}function g(a) { return ${use}; }\n`, smallCore).join(), /location for more than the hash/, use);
});

test('links: fails when it builds markup, in a string or a template', () => {
  for (const use of [`'<div class="x">'`, `"<span>"`, '`<li>${a}</li>`'])
    assert.match(linksProblems(`${goodLinks}function g(a) { return ${use}; }\n`, smallCore).join(), /builds markup/, use);
});

test('links: fails when it reaches a concern after it, or sets off any hook', () => {
  assert.match(namespaceProblems('links', 'D.views.page(); ').join(), /links uses D\.views/);
  assert.match(namespaceProblems('links', 'D.input.go(); ').join(), /links uses D\.input/);
  assert.match(namespaceProblems('links', 'D.model.S = 1; ').join(), /assigns to D\.model\.S/);
  assert.match(hookProblems([{ concern: 'links', src: "D.files.fire('redraw');" }]).join(), /links fires redraw/);
  assert.match(hookProblems([{ concern: 'links', src: "D.files.install('afterDraw', f);" }]).join(), /links installs afterDraw/);
});

const goodViews = "(function () { 'use strict'; var S = D.model.S; function f(a) { return parse(a) + S.view + D.files.srv + D.files.Q.jobs.length + D.links.nav.offView + D.links.search(a) + D.model.item(a) + D.views.f(a); } D.views = { f: f }; })();\n";

test('views: a good file passes, and reading or quiet words are not uses', () => {
  assert.deepEqual(viewsProblems(goodViews, smallCore), []);
  for (const quiet of ['S.view === a', 'S.view == a', 'S.n != a', 'S.n <= 1', 'S.n >= 1', "'document.title and S.view = a and D.ops.commit(a)'", 'S.m.items.filter(f).length', 'S.m.items.slice().sort(f)', 'D.model.forced.has(a)'])
    assert.deepEqual(viewsProblems(`${goodViews}function g(a) { return ${quiet}; }\n`, smallCore), [], quiet);
});

test('views: fails when it uses ops, files beyond Q and srv, the DOM, fetch or a later concern\'s private names', () => {
  for (const use of ['D.ops.commit(a)', 'D.ops.toastShow(a)', 'D.files.kick()', 'D.files.writeText(a, a)', 'D.files.dir', 'document.title', 'window.innerWidth', 'location.hash', 'fetch(a)', 'localStorage.x', 'setTimeout(a)', 'render()', 'go(a)', 'commit(a)', 'toggleDone(a)'])
    assert.ok(viewsProblems(`${goodViews}function g(a) { return ${use}; }\n`, smallCore).length, use);
});

test('views: fails when it changes app state, however it goes about it', () => {
  for (const use of ['S.view = a', 'S.m.x = a', 'S.wb[a] = 1', 'S.n++', '--S.n', 'S.n += 1', 'delete S.x', 'S.toasts.push(a)', 'S.fresh.add(a)', 'S.fresh.clear()', 'D.model.S.view = a', 'D.files.Q.blocked = a', 'D.files.Q.jobs.push(a)', 'D.links.nav.offView = a', 'D.model.forced.add(a)', 'D.model.forceClear(a)', 'D.model.lsSet(a, a)', 'D.model.setSettings(a)', 'D.links.syncLink()'])
    assert.match(viewsProblems(`${goodViews}function g(a) { return ${use}; }\n`, smallCore).join(), /changes|calls/, use);
});

test('views: fails when it reaches a concern after it, or sets off any hook', () => {
  assert.match(namespaceProblems('views', 'D.render.render();').join(), /views uses D\.render/);
  assert.match(namespaceProblems('views', 'D.input.go();').join(), /views uses D\.input/);
  assert.match(namespaceProblems('views', 'D.model.S = 1;').join(), /assigns to D\.model\.S/);
  assert.deepEqual(namespaceProblems('views', 'D.views = {}; D.views.page(); D.links.search(a); D.ops;'), []);
  assert.match(hookProblems([{ concern: 'views', src: "D.files.install('afterDraw', f);" }]).join(), /views installs afterDraw/);
});

test('views: the offers are read from either way of adding them', () => {
  assert.deepEqual(viewsOffers('D.views = { a: a, b: b };'), ['a', 'b']);
  assert.deepEqual(viewsOffers('Object.assign(D.views, { c: c });'), ['c']);
  assert.equal(viewsOffers('var a = 1;'), null);
});

const goodRender = "(function () { 'use strict'; var S = D.model.S, q = false; function f(a) { var t = document.createElement(a); t.innerHTML = D.views.page(); S.width = window.innerWidth; console.error(a); requestAnimationFrame(f); D.files.fire('afterDraw'); return parse(a) + S.focusSel; } D.render = { get q() { return q; }, f: f }; D.files.install('redraw', f); })();\n";

test('render: a good file passes, and quiet words are not uses', () => {
  assert.deepEqual(renderProblems(goodRender, smallCore), []);
  assert.deepEqual(hookProblems([{ concern: 'render', src: goodRender }]), []);
  assert.deepEqual(renderProblems(`${goodRender}// S.view and item(a) and data-row\nvar x = 'S.view and inboxCount';\n`, smallCore), []);
});

test('render: fails when it knows what a View means, or uses anything else outside itself and core', () => {
  for (const use of ['S.view', 'D.model.item(a)', 'item(a)', 'D.model.inboxCount()', "'.main [data-row]'", 'toggleDone(a)', 'go(a)', 'vRow(a)', 'fetch(a)', 'localStorage.x', 'location.hash'])
    assert.ok(renderProblems(`${goodRender}function g(a) { return ${use}; }\n`, smallCore).length, use);
});

test('render: fails when it reaches a concern after it, or sets off a hook not its own', () => {
  assert.match(namespaceProblems('render', 'D.input.go();').join(), /render uses D\.input/);
  assert.match(namespaceProblems('render', 'D.views.page = f;').join(), /assigns to D\.views\.page/);
  assert.match(hookProblems([{ concern: 'render', src: "D.files.fire('redraw');" }]).join(), /render fires redraw/);
  assert.match(hookProblems([{ concern: 'render', src: "D.files.install('afterDraw', f);" }]).join(), /render installs afterDraw/);
});

const goodInput = "(function () { 'use strict'; var S = D.model.S; function f(a) { document.querySelector(a); window.innerWidth; location.reload(); navigator.clipboard; setTimeout(f, 1); setInterval(f, 1); requestAnimationFrame(f); console.error(a); setThemeColor(a); D.ops.commit(a); D.links.nav.linkPush = true; D.render.render(); D.views.viewFor(); return parse(a) + S.view; } D.input = { f: f }; D.files.install('afterDraw', f); })();\n";

test('input: a good file passes, and quiet words are not uses', () => {
  assert.deepEqual(inputProblems(goodInput, smallCore), []);
  assert.deepEqual(hookProblems([{ concern: 'input', src: goodInput }]), []);
  assert.deepEqual(namespaceProblems('input', goodInput), []);
  assert.deepEqual(inputProblems(`${goodInput}// fetch(a) and '<div>'\nvar x = 'fetch(a) and localStorage and a < b';\n`, smallCore), []);
});

test('input: fails when it builds markup, in a string or a template', () => {
  for (const use of ["'<div>' + a", '"<span class=x>"', '`<b>${a}</b>`', "'</div>'"])
    assert.match(inputProblems(`${goodInput}function g(a) { return ${use}; }\n`, smallCore).join(), /builds markup/, use);
});

test('input: fails when it reaches round a concern, by the browser or start-up', () => {
  for (const use of ['fetch(a)', 'localStorage.x', 'indexedDB.open(a)', 'boot()', 'vRow(a)', 'commit(a)', 'kick()'])
    assert.ok(inputProblems(`${goodInput}function g(a) { return ${use}; }\n`, smallCore).length, use);
});

test('input: fails when it reaches a concern after it, or sets off a hook not its own', () => {
  assert.match(namespaceProblems('input', 'D.main.boot();').join(), /input uses D\.main/);
  assert.match(namespaceProblems('input', 'D.ops.commit = f;').join(), /assigns to D\.ops\.commit/);
  assert.match(namespaceProblems('input', 'D.render.render = f;').join(), /assigns to D\.render\.render/);
  assert.match(hookProblems([{ concern: 'input', src: "D.files.fire('redraw');" }]).join(), /input fires redraw/);
  assert.match(hookProblems([{ concern: 'input', src: "D.files.fire('afterDraw');" }]).join(), /input fires afterDraw/);
  assert.match(hookProblems([{ concern: 'input', src: "D.files.install('toast', f);" }]).join(), /input installs toast/);
});

const goodMain = "(function () { 'use strict'; var S = D.model.S; async function boot() { D.render.measure(); document.addEventListener('click', function (ev) { D.input.ACT.x(ev); }); window.addEventListener('resize', D.render.render); if (location.protocol === 'http:' && (await D.files.serverInfo())) { D.input.openFolder(); return; } var h = parse(''); S.gate = { mode: 'pick', msg: h }; } boot(); })();\n";
const mainWith = (more) => goodMain.replace(' boot(); })', ` ${more} boot(); })`);

test('main: a good file passes, and quiet words are not uses', () => {
  assert.deepEqual(mainProblems(goodMain, smallCore), []);
  assert.deepEqual(hookProblems([{ concern: 'main', src: goodMain }]), []);
  assert.deepEqual(namespaceProblems('main', goodMain), []);
  assert.deepEqual(mainProblems(`// fetch(a) and '<div>'\n${goodMain}// var extra\n`, smallCore), []);
});

test('main: fails when it isn\'t wrapped, as boot would reach the global', () => {
  assert.match(mainProblems('var S = D.model.S; async function boot() {} boot();\n', smallCore).join(), /should be wrapped/);
  assert.match(mainProblems(`${goodMain}var extra = 1;\n`, smallCore).join(), /should be wrapped/);
});

test('main: fails when it holds anything but start-up, or offers anything', () => {
  assert.match(mainProblems(mainWith('function poll() {}'), smallCore).join(), /only start-up, but declares poll/);
  assert.match(mainProblems(mainWith('var timers = 1;'), smallCore).join(), /only start-up, but declares timers/);
  assert.match(mainProblems(mainWith('D.main = { boot: boot };'), smallCore).join(), /main offers nothing/);
});

test('main: fails when it uses anything from outside itself and core', () => {
  for (const use of ['fetch(a)', 'localStorage.x', 'indexedDB.open(a)', 'setTimeout(a)', 'setInterval(a)', 'navigator.clipboard', 'setThemeColor(a)', 'go(a)', 'vRow(a)', 'commit(a)', 'kick()', 'render()'])
    assert.match(mainProblems(goodMain.replace('var h = ', `${use}; var h = `).replace('boot() {', 'boot(a) {'), smallCore).join(), /main uses/, use);
});

test('main: fails when it builds markup, or writes markup to the page', () => {
  assert.match(mainProblems(goodMain.replace("parse('')", "'<div>'"), smallCore).join(), /builds markup/);
  assert.match(innerHtmlProblems('ui/main.js', 'document.body.innerHTML = a;').join(), /only render/);
});

test('main: fails when it fires or installs a hook', () => {
  assert.match(hookProblems([{ concern: 'main', src: "D.files.fire('redraw');" }]).join(), /main fires redraw/);
  assert.match(hookProblems([{ concern: 'main', src: "D.files.install('afterDraw', f);" }]).join(), /main installs afterDraw/);
});

test('only render writes markup to the page', () => {
  for (const use of ['a.innerHTML = b', 'a.outerHTML = b', "a.insertAdjacentHTML('beforeend', b)"])
    assert.match(innerHtmlProblems('views', `${use};`).join(), /only render/, use);
  assert.deepEqual(innerHtmlProblems('views', "var a = b.innerHTML; var c = b.innerHTML === d; var e = 'x.innerHTML = y';"), []);
});

test('a local D hiding the namespace fails, and so does any alias but S', () => {
  assert.match(shadowProblems('x', 'function f(k) { var D = EDEF[k]; return D.key; }').join(), /local D/);
  assert.match(shadowProblems('x', 'function f(D) { return D.key; }').join(), /local D/);
  assert.deepEqual(shadowProblems('x', 'function f(k) { var kindDef = EDEF[k]; return D.model.x(kindDef); } var a = { D: 1 };'), []);
  assert.deepEqual(aliasProblems('x', 'var S = D.model.S;\nvar n = D.model.item(id);\n'), []);
  assert.match(aliasProblems('x', 'var Q = D.files.Q;').join(), /aliases D\.files\.Q as Q/);
  assert.match(aliasProblems('x', 'function f() { var i = D.model.item, j = 1; }').join(), /aliases D\.model\.item as i/);
  assert.match(aliasProblems('x', 'var T = D.model.S;').join(), /aliases D\.model\.S as T/);
});

test('namespaces: a concern fails when it uses one after it, or assigns to another\'s', () => {
  assert.deepEqual(namespaceProblems('files', 'D.core.parse(x); D.files = {}; D.files.kick();'), []);
  assert.match(namespaceProblems('files', 'D.model.S;').join(), /uses D\.model/);
  assert.match(namespaceProblems('model', 'D.input.go();').join(), /uses D\.input/);
  assert.match(namespaceProblems('model', 'D.files = {};').join(), /assigns to D\.files/);
  assert.match(namespaceProblems('model', 'D.files.kick = f;').join(), /assigns to D\.files\.kick/);
  assert.deepEqual(namespaceProblems('model', 'D.files.Q.blocked = null; if (D.files.srv == null) f();'), []);
  assert.deepEqual(namespaceProblems('files', "var a = 'D.model.S'; // D.model.S\n"), []);
});

test('namesAtTopLevel reads a whole script: what it declares, and nothing from inside a bracket', () => {
  const names = namesAtTopLevel(codeOf('var S = {}; function render(a) { function inner(b) {} return inner(a); }'));
  assert.deepEqual([...names].sort(), ['S', 'render']);
});

test('hooks: the table\'s own firers and installers pass', () => {
  const good = [
    { concern: 'files', src: "function fire(name, arg) { return on[name](arg); } function install(name, fn) {} fire('redraw'); fire('toast', 'x'); fire('runJob', j); fire('afterJob'); fire('folderState', {});" },
    { concern: 'ops', src: "D.files.fire('redraw'); D.files.install('toast', f);" },
    { concern: 'model', src: "D.files.install('folderState', f);" },
    { concern: 'render', src: "D.files.install('redraw', f);" },
  ];
  assert.deepEqual(hookProblems(good), []);
});

test('hooks: fails on a name not in the table, or one that is not a plain string', () => {
  assert.match(hookProblems([{ concern: 'files', src: "fire('nope');" }]).join(), /nope, which isn't in the table/);
  assert.match(hookProblems([{ concern: 'input', src: "D.files.install('nope', f);" }]).join(), /nope, which isn't in the table/);
  assert.match(hookProblems([{ concern: 'files', src: 'fire(name);' }]).join(), /not a plain string/);
  assert.match(hookProblems([{ concern: 'files', src: "fire('constructor');" }]).join(), /constructor, which isn't in the table/);
});

test('hooks: fails when a concern fires or installs a hook its row doesn\'t name', () => {
  assert.match(hookProblems([{ concern: 'model', src: "D.files.fire('redraw');" }]).join(), /model fires redraw/);
  assert.match(hookProblems([{ concern: 'ops', src: "D.files.fire('toast', 'x');" }]).join(), /ops fires toast/);
  assert.match(hookProblems([{ concern: 'input', src: "D.files.install('redraw', f);" }]).join(), /input installs redraw/);
  for (const concern of ['core', 'views', 'main'])
    assert.match(hookProblems([{ concern, src: "D.files.fire('redraw');" }]).join(), new RegExp(`${concern} fires redraw`));
  assert.match(hookProblems([{ concern: 'the page', src: "D.files.install('redraw', f);" }]).join(), /the page installs redraw/);
});

test('hooks: fails when a hook is installed twice across the concerns', () => {
  assert.match(hookProblems([{ concern: 'render', src: "D.files.install('redraw', f);" }, { concern: 'render', src: "D.files.install('redraw', g);" }]).join(), /redraw is installed more than once/);
});

test('hooks: across the whole UI, every hook needs an installer', () => {
  assert.match(hookProblems([], { whole: true }).join(), /afterDraw has no installer/);
  for (const name of Object.keys(HOOK_TABLE)) {
    const installers = Object.keys(HOOK_TABLE).filter(n => n !== name).map(n => ({ concern: HOOK_TABLE[n].installedBy, src: `D.files.install('${n}', f);` }));
    assert.deepEqual(hookProblems(installers, { whole: true }), [`${name} has no installer`]);
  }
  assert.deepEqual(hookProblems([]), []);
});

test('hooks: a mention in a comment isn\'t a call', () => {
  assert.deepEqual(hookProblems([{ concern: 'views', src: "// fire('redraw')\nvar a = 1; /* install('nope', f) */" }]), []);
});

// ---------------------------------------------------------------- an Inbox the Feeds Migration brought over
// A folder in the Format before Sources became Feeds, with a Proposal to dismiss, one to accept, a change Proposal
// and a Dismiss already made, run through that Migration with --write.
function migratedFeeds() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-feeds-'));
  const old = { ...STARTER, 'TASKS.md': STARTER['TASKS.md'].replace('next-id: 5', 'next-id: 7') };
  delete old['FEEDS.md'];
  old['SOURCES.md'] = '# Sources\n\n## defaults\n- timezone: Europe/London\n\n## outlook-mail\n- watermark: 2026-01-01T00:00:00Z\n- overlap: PT2H\n';
  old['INBOX.md'] = '# Inbox\n\n' +
    '- [ ] T-0005 Send the plan {type: task; received-datetime: 2026-01-02 09:00; interaction: message; source: outlook-mail}\n  - source-key: mail|Plan\n' +
    '- [ ] T-0006 Read the memo {type: fyi; received-datetime: 2026-01-02 10:00; interaction: message; source: outlook-mail}\n  - source-key: mail|Memo\n' +
    '\n## Changes\n- Relate T-0001 and T-0002 {kind: related; source: outlook-mail; received-datetime: 2026-01-01 09:00}\n  - why: y\n';
  old['DISMISSED.md'] = '# Dismissed\n\n- mail|Old {source: outlook-mail; received-datetime: 2026-01-01 09:00; dismissed-date: 2026-01-01; reason: not mine}\n';
  for (const [f, t] of Object.entries(old)) fs.writeFileSync(path.join(dir, f), t);
  const script = path.join(REPO, 'migrations', fs.readdirSync(path.join(REPO, 'migrations')).find(n => fs.existsSync(path.join(REPO, 'migrations', n, 'migrate.mjs'))
    && /^\/\/ Sources become Feeds/.test(fs.readFileSync(path.join(REPO, 'migrations', n, 'migrate.mjs'), 'utf8'))), 'migrate.mjs');
  const r = spawnSync(process.execPath, [script, dir, '--write'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return Object.fromEntries(fs.readdirSync(dir).map(f => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));
}

test('after the Feeds Migration, the page dismisses and accepts a waiting Proposal and answers a change, leaving no old name', async () => {
  const t = await opened({ folder: migratedFeeds() });
  const p = t.D.model.item('T-0005');
  const lines = t.O.ignorable(p.subs.filter(s => s.k === 'feed-key').map(s => s.v.trim())).map(r => t.O.dismissLine(p, r, 'not actionable'));
  t.O.commit(t.O.OPS.dismiss('T-0005', lines));
  await drained(t);
  t.O.commit(t.O.OPS.accept('T-0006', [], {}));
  await drained(t);
  t.O.relYes(t.S.m.inbox.post.find(l => /^- Relate/.test(l)));
  await drained(t);
  assert.match(t.folder['DISMISSED.md'], /^- mail\|Old \{feed: outlook-mail; received-datetime: 2026-01-01 09:00; dismissed-date: 2026-01-01; reason: not mine\}$/m);
  assert.match(t.folder['DISMISSED.md'], /^- mail\|Plan \{feed: outlook-mail; received-datetime: 2026-01-02 09:00; dismissed-date: \d{4}-\d{2}-\d{2}; reason: not actionable\}$/m);
  assert.match(t.folder['TASKS.md'], /^- \[ \] T-0006 Read the memo \{[^}]*feed: outlook-mail\}\n  - feed-key: mail\|Memo$/m);
  assert.match(t.folder['RELATIONSHIPS.md'], /T-0001 ~ T-0002 \{kind: related\}/);
  assert.doesNotMatch(t.folder['INBOX.md'], /T-0005|T-0006|Relate/);
  for (const [f, text] of Object.entries(t.folder)) assert.doesNotMatch(text, /source|watermark|checked-through/i, f);
});

// ---------------------------------------------------------------- undoing an edit in the Side panel

const EDITED = {
  'TASKS.md': '# Tasks\n\n<!-- next-id: 42 -->\n- [ ] T-0040 Book the audit {type: task; raised-by: Ann Example; projects: PRJ-0001; tags: audit; urgency: this week; priority: medium; received-datetime: 2026-01-01 09:00}\n  - description: Old words\n  - [ ] First step\n- [ ] T-0041 Wait for parts {type: task; waiting-on: Bo Example; status: waiting}\n',
  'PEOPLE.md': '# People\n\n<!-- next-id: 4 -->\n\n## Us\n- Ann Example {id: P-0001; company: Example Ltd; title: Buyer; checked-date: 2026-01-01}\n- Bo Example {id: P-0002}\n- Cy Example {id: P-0003}\n',
  'PROJECTS.md': '# Projects\n\n<!-- next-id: 3 -->\n\n## Ours\n- Widgets {id: PRJ-0001; type: project; status: active}\n- Audit {id: PRJ-0002; type: project; status: active}\n',
  'SYSTEMS.md': '# Systems\n\n<!-- next-id: 3 -->\n\n## Business systems\n- Ledger {id: SYS-0001; type: platform; owner: Ann Example; status: live}\n- Payroll {id: SYS-0002; type: application; status: live}\n',
  'CALENDAR.md': '# Calendar\n\n- EV-0001 Supplier review {kind: meeting; start-datetime: 2027-03-02 10:00; end-datetime: 2027-03-02 11:00; status: scheduled}\n',
};
// input over every concern before it, on an in-memory folder that its saves are written to
async function inputOpened() {
  const t = loadInput({ rows: [] }), folder = { ...STARTER, ...EDITED };
  const notThere = () => { const e = new Error('not there'); e.name = 'NotFoundError'; return e; };
  t.D.files.useFolder({
    name: 'folder',
    getFileHandle: async (n, o) => {
      if (!(n in folder) && !(o && o.create)) throw notThere();
      return { getFile: async () => ({ lastModified: 0, text: async () => folder[n] || '' }), createWritable: async () => ({ write: async (x) => { folder[n] = x; }, close: async () => {}, abort: async () => {} }) };
    },
    getDirectoryHandle: async () => { throw notThere(); },
  });
  t.D.ops.applyLoaded(await t.D.ops.loadAll());
  return Object.assign(t, { folder, Q: t.D.files.Q });
}
// a field in the Side panel, as the handlers and onKey read one
const fieldOf = (id, elId, value, attrs = {}, more = {}) => elWith({ 'data-id': id, ...attrs }, { id: elId, value, tagName: 'INPUT', type: 'text', validity: { badInput: false }, ...more });
const zIn = (t, target) => { const ev = keyOn('z', target, { ctrlKey: true }); t.I.onKey(ev); return ev; };
const undoable = (t, what) => { const x = t.S.toasts.at(-1); assert.ok(x && x.undo, what + ' shows a toast with an Undo'); return x; };

test('picking a Parent for a Project shows a toast with an Undo, and Ctrl Z in the field puts PROJECTS.md back', async () => {
  const t = await inputOpened(), before = t.folder['PROJECTS.md'];
  t.I.select('PRJ-0002');
  const el = fieldOf('PRJ-0002', 'ef-parent', 'PRJ-0001', {}, { tagName: 'SELECT', type: 'select-one' });
  t.document.activeElement = el;
  t.I.CH['e-parent'](el);
  assert.match(undoable(t, 'the Parent').text, /PRJ-0002/);
  await drained(t);
  assert.match(t.folder['PROJECTS.md'], /Audit \{id: PRJ-0002;[^}]*parent: PRJ-0001/);
  assert.equal(zIn(t, el).defaultPrevented, true, 'Ctrl Z in the select is the page\'s Undo');
  await drained(t);
  assert.equal(t.folder['PROJECTS.md'], before);
  assert.equal(t.S.toasts.at(-1).text, 'Undone: changed the parent of PRJ-0002');
});

test('renaming a System shows a toast with an Undo, and Ctrl Z puts SYSTEMS.md back', async () => {
  const t = await inputOpened(), before = t.folder['SYSTEMS.md'];
  t.I.select('SYS-0001');
  t.I.CH['e-name'](fieldOf('SYS-0001', 'ef-name', 'General ledger'));
  undoable(t, 'the name');
  await drained(t);
  assert.match(t.folder['SYSTEMS.md'], /- General ledger \{id: SYS-0001/);
  assert.equal(zIn(t).defaultPrevented, true);
  await drained(t);
  assert.equal(t.folder['SYSTEMS.md'], before);
});

test('setting a due date in the Side panel shows a toast with an Undo, and Ctrl Z in the date field puts TASKS.md back', async () => {
  const t = await inputOpened(), before = t.folder['TASKS.md'];
  t.I.select('T-0040');
  const el = typedField(t, 'T-0040', 'f-due', 'date', '2027-03-01');
  t.I.CH.due(el);
  t.I.onKey(keyOn('Enter', el));
  assert.match(undoable(t, 'the due date').text, /T-0040/);
  assert.deepEqual(t.focused, [], 'the toast leaves the focus in the field');
  await drained(t);
  assert.match(t.folder['TASKS.md'], /T-0040 [^\n]*due-date: 2027-03-01/);
  assert.equal(zIn(t, el).defaultPrevented, true);
  await drained(t);
  assert.equal(t.folder['TASKS.md'], before);
  assert.ok(t.D.model.forced.has('f-due'), 'the focused field shows the date put back');
});

test('a field changed step by step while it keeps the focus gives one Undo, back to where it started', async () => {
  const t = await inputOpened(), before = t.folder['TASKS.md'];
  t.I.select('T-0040');
  let left = null;
  const el = fieldOf('T-0040', 'f-p', 'low', {}, { tagName: 'SELECT', type: 'select-one', addEventListener: (n, fn) => { if (n === 'blur') left = fn; } });
  t.document.activeElement = el;
  t.I.CH.p(el);
  el.value = 'high';
  t.I.CH.p(el);
  assert.equal(t.S.toasts.filter(x => x.undo).length, 1, 'one Undo for the arrow keys through the list');
  await drained(t);
  zIn(t, el);
  await drained(t);
  assert.equal(t.folder['TASKS.md'], before);
  // once the User has left the field, the next change is an edit of its own
  t.I.CH.p(el);
  left();
  el.value = 'medium';
  t.I.CH.p(el);
  assert.equal(t.S.toasts.filter(x => x.undo).length, 2);
});

// a date or time field with the focus, that the User has pressed a key in; the test calls its blur listener as leaving it
function typedField(t, id, elId, type, value) {
  const el = fieldOf(id, elId, value, {}, { type, isConnected: true, addEventListener: (n, fn) => { if (n === 'blur') el.left.push(fn); } });
  el.left = [];
  el.leave = () => { t.document.activeElement = null; el.left.splice(0).forEach(fn => fn()); };
  t.document.activeElement = el;
  t.I.onKey(keyOn('1', el));
  return el;
}

test('a typed time waits even when the browser fires its change as the cursor moves from the hours to the minutes', async () => {
  const t = await inputOpened(), before = t.folder['TASKS.md'];
  t.I.select('T-0040');
  const el = typedField(t, 'T-0040', 'f-time', 'time', '');
  for (const v of ['01:00', '11:00', '11:04', '11:45']) {
    t.document.activeElement = v === '11:00' ? null : el;
    el.value = v; t.I.CH['due-time'](el);
  }
  await drained(t);
  assert.equal(t.folder['TASKS.md'], before, 'nothing is saved while the User types');
  el.leave();
  await drained(t);
  assert.match(t.folder['TASKS.md'], /T-0040 [^\n]*due-time: 11:45/);
  assert.equal(t.S.toasts.filter(x => x.undo).length, 1);
});

test('a date picked from the calendar, with no key pressed, saves at once', async () => {
  const t = await inputOpened();
  t.I.select('T-0040');
  const el = fieldOf('T-0040', 'f-due', '2027-03-01', {}, { type: 'date', isConnected: true, addEventListener() {} });
  t.document.activeElement = el;
  t.I.CH.due(el);
  await drained(t);
  assert.match(t.folder['TASKS.md'], /T-0040 [^\n]*due-date: 2027-03-01/);
});

test('Escape in a date or time field before it is saved saves nothing', async () => {
  for (const [elId, type, value, ch] of [['f-time', 'time', '09:30', 'due-time'], ['f-asg', 'datetime-local', '2026-02-03T10:15', 'asg']]) {
    const t = await inputOpened(), before = t.folder['TASKS.md'];
    t.I.select('T-0040');
    const el = typedField(t, 'T-0040', elId, type, value);
    el.defaultValue = '';
    el.hasAttribute = (a) => a === 'data-ch';
    el.blur = () => el.leave();
    t.I.CH[ch](el);
    t.I.onKey(keyOn('Escape', el));
    el.leave();
    await drained(t);
    assert.equal(t.folder['TASKS.md'], before, type);
    assert.equal(t.S.toasts.filter(x => x.undo).length, 0, type);
  }
});

test('a field drawn again while its typing waits is still the one Enter saves', async () => {
  const t = await inputOpened();
  t.I.select('T-0040');
  const old = typedField(t, 'T-0040', 'f-time', 'time', '09:30');
  t.I.CH['due-time'](old);
  old.isConnected = false;
  const el = typedField(t, 'T-0040', 'f-time', 'time', '09:30');
  const ev = keyOn('Enter', el);
  t.I.onKey(ev);
  assert.equal(ev.defaultPrevented, true);
  await drained(t);
  assert.match(t.folder['TASKS.md'], /T-0040 [^\n]*due-time: 09:30/);
});

test('a time typed into Due time saves once, as the User leaves the field, with one Undo back to before', async () => {
  const t = await inputOpened(), before = t.folder['TASKS.md'];
  t.I.select('T-0040');
  const el = typedField(t, 'T-0040', 'f-time', 'time', '');
  const shown = t.S.toasts.length;
  for (const v of ['01:00', '11:00', '11:04', '11:45']) { el.value = v; t.I.CH['due-time'](el); }
  await drained(t);
  assert.equal(t.folder['TASKS.md'], before, 'nothing is saved while the User types');
  assert.equal(t.S.toasts.length, shown);
  el.leave();
  await drained(t);
  assert.match(t.folder['TASKS.md'], /T-0040 [^\n]*due-time: 11:45/);
  assert.equal(t.S.toasts.filter(x => x.undo).length, 1);
  ctrlZ(t);
  await drained(t);
  assert.equal(t.folder['TASKS.md'], before);
});

test('Enter saves a typed date or time and keeps the focus in the field', async () => {
  for (const [elId, type, value, ch, saved] of [['f-time', 'time', '09:30', 'due-time', /due-time: 09:30/], ['f-due', 'date', '2027-03-01', 'due', /due-date: 2027-03-01/], ['f-asg', 'datetime-local', '2026-02-03T10:15', 'asg', /received-datetime: 2026-02-03 10:15/]]) {
    const t = await inputOpened();
    t.I.select('T-0040');
    const el = typedField(t, 'T-0040', elId, type, value);
    t.I.CH[ch](el);
    const ev = keyOn('Enter', el);
    t.I.onKey(ev);
    assert.equal(ev.defaultPrevented, true, type);
    await drained(t);
    assert.match(t.folder['TASKS.md'], saved, type);
    el.leave();
    await drained(t);
    assert.equal(t.S.toasts.filter(x => x.undo).length, 1, type + ': saved once');
  }
});

test('Ctrl Z in a date or time field before it is saved puts back what it showed, and saves nothing', async () => {
  const t = await inputOpened(), before = t.folder['TASKS.md'];
  t.I.select('T-0040');
  const el = typedField(t, 'T-0040', 'f-time', 'time', '11:00');
  t.I.CH['due-time'](el);
  assert.equal(zIn(t, el).defaultPrevented, true);
  assert.ok(t.D.model.forced.has('f-time'), 'the field shows what was saved');
  el.leave();
  await drained(t);
  assert.equal(t.folder['TASKS.md'], before);
  assert.equal(t.S.toasts.filter(x => x.undo).length, 0);
});

test('two tags added one after the other are two edits, each with its Undo', async () => {
  const t = await inputOpened();
  t.I.select('T-0040');
  const el = fieldOf('T-0040', 'f-tag', 'finance', { 'data-kd': 'tag' });
  el.closest = () => el;
  t.document.activeElement = el;
  t.I.onKey(keyOn('Enter', el));
  el.value = 'yearly';
  t.I.onKey(keyOn('Enter', el));
  assert.equal(t.S.toasts.filter(x => x.undo).length, 2);
});

test('Ctrl Z in a text field the User is typing in is the field\'s own', async () => {
  const t = await inputOpened();
  t.I.select('SYS-0001');
  t.I.CH['e-grp'](fieldOf('SYS-0001', 'ef-grp', 'Core'));
  undoable(t, 'the group');
  const typing = fieldOf('SYS-0001', 'ef-owner', 'Bo Exa');
  t.document.activeElement = typing;
  t.I.onBeforeInput({ target: typing, inputType: 'insertText', preventDefault() {} });
  typing.value += 'm';
  assert.equal(zIn(t, typing).defaultPrevented, false);
  assert.equal(t.D.model.entById('SYS-0001').grp, 'Core');
  // a title saved with Enter keeps the focus, and Ctrl Z there, before any more typing, undoes it
  t.I.select('T-0040');
  const title = fieldOf('T-0040', 'f-title', 'Book the yearly audit', {}, { tagName: 'TEXTAREA', type: 'textarea' });
  t.document.activeElement = title;
  t.I.CH.title(title);
  assert.equal(zIn(t, title).defaultPrevented, true);
  assert.equal(t.D.model.item('T-0040').title, 'Book the audit');
});

// Every field of the Side panel and Edit details, each on a fresh folder: what it does, then Ctrl Z
const PANEL_EDITS = [
  ['T-0040', 'title', (t) => t.I.CH.title(fieldOf('T-0040', 'f-title', 'Book the yearly audit'))],
  ['T-0040', 'status', (t) => t.I.ACT.status(elWith({ 'data-id': 'T-0040', 'data-v': 'in progress' }))],
  ['T-0040', 'due date', (t) => t.I.CH.due(fieldOf('T-0040', 'f-due', '2027-03-01', {}, { type: 'date' }))],
  ['T-0040', 'due time', (t) => t.I.CH['due-time'](fieldOf('T-0040', 'f-time', '09:30', {}, { type: 'time' }))],
  ['T-0040', 'urgency', (t) => t.I.CH.urg(fieldOf('T-0040', 'f-urg', 'later', {}, { tagName: 'SELECT' }))],
  ['T-0040', 'priority', (t) => t.I.CH.p(fieldOf('T-0040', 'f-p', 'high', {}, { tagName: 'SELECT' }))],
  ['T-0040', 'type', (t) => t.I.CH.ty(fieldOf('T-0040', 'f-ty', 'fyi', {}, { tagName: 'SELECT' }))],
  ['T-0040', 'Prep estimate', (t) => t.I.CH['prep-est'](fieldOf('T-0040', 'f-prep', 'PT1H', {}, { tagName: 'SELECT' }))],
  ['T-0041', 'waiting on', (t) => t.I.CH['waiting-on'](fieldOf('T-0041', 'f-waiting-on', 'Cy Example'))],
  ['T-0040', 'raised by', (t) => t.I.CH.name(fieldOf('T-0040', 'f-raised-by', 'Bo Example', { 'data-f': 'raised-by' }))],
  ['T-0040', 'people involved, two at once', (t) => t.I.CH.name(fieldOf('T-0040', 'f-people-involved', 'Bo Example, Cy Example', { 'data-f': 'people-involved' }))],
  ['T-0040', 'a Project', (t) => { const el = fieldOf('T-0040', 'f-prj', 'Audit', { 'data-kd': 'prj' }); el.closest = () => el; t.I.onKey(keyOn('Enter', el)); }],
  ['T-0040', 'a new Project', (t) => { const el = fieldOf('T-0040', 'f-prj', 'Brand new', { 'data-kd': 'prj' }); el.closest = () => el; t.I.onKey(keyOn('Enter', el)); }, ['PROJECTS.md']],
  ['T-0040', 'a System', (t) => t.I.ACT['sys-add'](elWith({ 'data-v': 'SYS-0001' }))],
  ['T-0040', 'a tag', (t) => { const el = fieldOf('T-0040', 'f-tag', 'finance', { 'data-kd': 'tag' }); el.closest = () => el; t.I.onKey(keyOn('Enter', el)); }],
  ['T-0040', 'a tag taken off', (t) => t.I.ACT['tag-del'](elWith({ 'data-id': 'T-0040', 'data-v': 'audit' }))],
  ['T-0040', 'assigned', (t) => t.I.CH.asg(fieldOf('T-0040', 'f-asg', '2026-02-03T10:15', {}, { type: 'datetime-local' }))],
  ['T-0040', 'a sub-task ticked', (t) => t.I.CH.sub(fieldOf('T-0040', 'sub-0', '', { 'data-i': '0' }, { type: 'checkbox', checked: true }))],
  ['T-0040', 'a sub-task added', (t) => { const el = fieldOf('T-0040', 'f-sub', 'Second step', { 'data-kd': 'sub' }); el.closest = () => el; t.I.onKey(keyOn('Enter', el)); }],
  ['T-0040', 'a sub-task removed', (t) => t.I.ACT['sub-del'](elWith({ 'data-id': 'T-0040', 'data-i': '0' }))],
  ['T-0040', 'the description', (t) => t.I.CH.desc(fieldOf('T-0040', 'f-desc', 'New words', {}, { tagName: 'TEXTAREA' }))],
  ['EV-0001', 'people involved on an Event', (t) => t.I.CH.name(fieldOf('EV-0001', 'f-people-involved', 'Bo Example', { 'data-f': 'people-involved' }))],
  ['EV-0001', 'a Project on an Event', (t) => { const el = fieldOf('EV-0001', 'f-prj', 'Audit', { 'data-kd': 'prj' }); el.closest = () => el; t.I.onKey(keyOn('Enter', el)); }],
  ['EV-0001', 'an Event\'s description', (t) => t.I.CH.desc(fieldOf('EV-0001', 'f-desc', 'Agenda', {}, { tagName: 'TEXTAREA' }))],
  ...[['company', 'Other Ltd'], ['company', ''], ['department', 'Buying'], ['title', 'Head buyer'], ['manager', 'Bo Example'], ['group', 'Them']].map(([k, v]) =>
    ['P-0001', 'a Person\'s ' + k + (v ? '' : ' cleared'), (t) => t.I.CH.pf(fieldOf('P-0001', 'pf-' + k, v, { 'data-f': k }))]),
  ['P-0001', 'external', (t) => t.I.CH['p-ext'](fieldOf('P-0001', 'pf-ext', '', {}, { type: 'checkbox', checked: true }))],
  ['P-0001', 'left', (t) => t.I.ACT['p-st'](elWith({ 'data-id': 'P-0001', 'data-v': 'left' }))],
  ['P-0001', 'checked today', (t) => t.I.ACT['check-person'](elWith({ 'data-id': 'P-0001' }))],
  ['P-0001', 'a Person\'s description', (t) => t.I.CH.desc(fieldOf('P-0001', 'f-desc', 'Buys things', {}, { tagName: 'TEXTAREA' }))],
  ...['PRJ-0002', 'SYS-0001'].flatMap(id => [
    [id, 'the name of ' + id, (t) => t.I.CH['e-name'](fieldOf(id, 'ef-name', 'Renamed'))],
    [id, 'the type of ' + id, (t) => t.I.CH['e-type'](fieldOf(id, 'ef-type', 'pod', {}, { tagName: 'SELECT' }))],
    [id, 'the status of ' + id, (t) => t.I.CH['e-st'](fieldOf(id, 'ef-st', '', {}, { tagName: 'SELECT' }))],
    [id, 'the parent of ' + id, (t) => t.I.CH['e-parent'](fieldOf(id, 'ef-parent', id === 'PRJ-0002' ? 'PRJ-0001' : 'SYS-0002', {}, { tagName: 'SELECT' }))],
    [id, 'the group of ' + id, (t) => t.I.CH['e-grp'](fieldOf(id, 'ef-grp', 'Elsewhere'))],
    [id, 'a URL on ' + id, (t) => { t.S.linkUrl = 'example.com/x'; t.I.ACT['e-link-add'](elWith({ 'data-id': id })); }],
    [id, 'the description of ' + id, (t) => t.I.CH.desc(fieldOf(id, 'f-desc', 'What it is', {}, { tagName: 'TEXTAREA' }))],
  ]),
  ['SYS-0001', 'the owner of a System', (t) => t.I.CH['e-owner'](fieldOf('SYS-0001', 'ef-owner', 'Bo Example'))],
];

test('each field of the Side panel and Edit details shows a toast with an Undo, and Ctrl Z puts every file back', async () => {
  for (const [id, what, edit, used] of PANEL_EDITS) {
    const t = await inputOpened(), before = { ...t.folder };
    t.I.select(id);
    t.focused.length = 0;
    const was = t.S.toasts.filter(x => x.undo).length;
    edit(t);
    assert.equal(t.S.toasts.filter(x => x.undo).length, was + 1, what + ': one toast with an Undo');
    assert.deepEqual(t.focused.filter(s => /toast/.test(s)), [], what + ': the toast doesn\'t take the focus');
    await drained(t);
    assert.ok(Object.keys(before).some(f => t.folder[f] !== before[f]), what + ': saved');
    // naming someone on an Item links them in the Interaction log, and the Undo takes that back too
    if (/raised by|people involved|waiting on/.test(what)) assert.notEqual(t.folder['INTERACTIONS.md'], before['INTERACTIONS.md'], what + ': logged');
    assert.equal(zIn(t).defaultPrevented, true, what);
    await drained(t);
    for (const f of Object.keys(before)) {
      // a new Project keeps its number used up, as IDs are never reused
      const want = (used || []).includes(f) ? before[f].replace(/next-id: (\d+)/, (m, n) => 'next-id: ' + (+n + 1)) : before[f];
      assert.equal(t.folder[f], want, what + ': ' + f);
    }
  }
});

// Ctrl Z in a field: the page's Undo until the User types in it, and the browser's own text undo never reaches another field
const typeIn = (t, el) => { t.I.onBeforeInput({ target: el, inputType: 'insertText', preventDefault() {} }); el.value = (el.value || '') + 'x'; };

test('Ctrl Z in a field the User has not typed in since it got the focus is the page\'s Undo, and typing makes it the field\'s own', async () => {
  const t = await inputOpened(), before = t.folder['PEOPLE.md'];
  t.I.select('P-0001');
  const title = fieldOf('P-0001', 'pf-title', 'Head buyer', { 'data-f': 'title' }), manager = fieldOf('P-0001', 'pf-manager', '', { 'data-f': 'manager' });
  // Tab from Job title commits it, and the focus is in Reports to
  t.document.activeElement = manager;
  t.I.CH.pf(title);
  await drained(t);
  assert.equal(zIn(t, manager).defaultPrevented, true, 'Tab, then Ctrl Z in the next field');
  await drained(t);
  assert.equal(t.folder['PEOPLE.md'], before);
  t.I.CH.pf(title);
  await drained(t);
  typeIn(t, manager);
  assert.equal(zIn(t, manager).defaultPrevented, false, 'once typed in, Ctrl Z is the field\'s own');
  assert.notEqual(t.folder['PEOPLE.md'], before);
  // leaving it and coming back, it has had no typing again
  t.document.activeElement = title;
  t.I.onFocusOut({ target: manager });
  await null;
  t.document.activeElement = manager;
  assert.equal(zIn(t, manager).defaultPrevented, true);
  await drained(t);
  assert.equal(t.folder['PEOPLE.md'], before);
});

test('Shift Tab back into a field just saved, then Ctrl Z, undoes it there and shows the value put back', async () => {
  const t = await inputOpened(), before = t.folder['SYSTEMS.md'];
  t.I.select('SYS-0001');
  const owner = fieldOf('SYS-0001', 'ef-owner', 'Bo Example'), grp = fieldOf('SYS-0001', 'ef-grp', 'Business systems');
  t.document.activeElement = grp;
  t.I.CH['e-owner'](owner);
  await drained(t);
  assert.equal(zIn(t, grp).defaultPrevented, true, 'Owner, Tab, Ctrl Z in Group');
  await drained(t);
  assert.equal(t.folder['SYSTEMS.md'], before);
  t.I.CH['e-owner'](owner);
  await drained(t);
  t.document.activeElement = owner;
  t.I.onFocusOut({ target: grp });
  await null;
  assert.equal(zIn(t, owner).defaultPrevented, true, 'back in Owner, Ctrl Z');
  await drained(t);
  assert.equal(t.folder['SYSTEMS.md'], before);
  assert.ok(t.D.model.forced.has('ef-owner'), 'the field shows the owner put back');
});

test('Ctrl Z in the empty field the focus lands in after a chip is taken off, or after Waiting on and Tab, is the page\'s Undo', async () => {
  const t = await inputOpened(), before = { ...t.folder };
  t.I.select('T-0040');
  t.document.activeElement = fieldOf('T-0040', 'f-tag', '', { 'data-kd': 'tag' });
  t.I.ACT['tag-del'](elWith({ 'data-id': 'T-0040', 'data-v': 'audit' }));
  await drained(t);
  assert.equal(zIn(t, t.document.activeElement).defaultPrevented, true, 'a tag');
  await drained(t);
  assert.equal(t.folder['TASKS.md'], before['TASKS.md']);
  t.document.activeElement = fieldOf('T-0040', 'f-raised-by', '', { 'data-f': 'raised-by' });
  t.I.ACT['name-del'](elWith({ 'data-id': 'T-0040', 'data-f': 'raised-by', 'data-v': 'Ann Example' }));
  await drained(t);
  assert.equal(zIn(t, t.document.activeElement).defaultPrevented, true, 'a person');
  await drained(t);
  assert.equal(t.folder['TASKS.md'], before['TASKS.md']);
  t.I.select('T-0041');
  t.document.activeElement = fieldOf('T-0041', 'f-raised-by', '', { 'data-f': 'raised-by' });
  t.I.CH['waiting-on'](fieldOf('T-0041', 'f-waiting-on', 'Cy Example'));
  await drained(t);
  assert.equal(zIn(t, t.document.activeElement).defaultPrevented, true, 'Waiting on, Tab, Ctrl Z in Raised by');
  await drained(t);
  for (const f of ['TASKS.md', 'INTERACTIONS.md']) assert.equal(t.folder[f], before[f], f);
});

test('Ctrl Z in any select or date is the page\'s Undo, whatever it is on, and goes back through the history a press at a time', async () => {
  const t = await inputOpened();
  t.I.select('T-0041');
  t.I.CH.urg(fieldOf('T-0041', 'f-urg', 'soon', {}, { tagName: 'SELECT' }));
  t.I.select('T-0040');
  t.I.CH.p(fieldOf('T-0040', 'f-p', 'high', {}, { tagName: 'SELECT' }));
  await drained(t);
  const was = t.D.model.item('T-0041').meta.urgency;
  const other = [elWith({}, { id: 'people-g', tagName: 'SELECT', type: 'select-one', value: '' }), fieldOf('T-0041', 'f-due', '', {}, { type: 'date' })];
  t.document.activeElement = other[0];
  assert.equal(zIn(t, other[0]).defaultPrevented, true, 'a select on no Item');
  assert.equal(t.D.model.item('T-0040').meta.priority, 'medium', 'undoes the newest action, on another Item');
  t.document.activeElement = other[1];
  assert.equal(zIn(t, other[1]).defaultPrevented, true, 'a date on another Item');
  assert.notEqual(t.D.model.item('T-0041').meta.urgency, was, 'then the one before it');
  assert.equal(zIn(t, other[1]).defaultPrevented, true);
  assert.equal(t.S.toasts.at(-1).text, 'Nothing to undo.', 'and with none left, says so');
});

test('the browser\'s own undo only ever changes the field the User is typing in', async () => {
  const t = await inputOpened();
  const raised = fieldOf('T-0041', 'f-raised-by', ''), waiting = fieldOf('T-0041', 'f-waiting-on', 'Cy');
  const hist = (target) => { const ev = { target, inputType: 'historyUndo', defaultPrevented: false, preventDefault() { ev.defaultPrevented = true; } }; t.I.onBeforeInput(ev); return ev.defaultPrevented; };
  t.document.activeElement = waiting;
  typeIn(t, waiting);
  assert.equal(hist(waiting), false, 'in the field typed in');
  t.document.activeElement = raised;
  t.I.onFocusOut({ target: waiting });
  await null;
  assert.equal(hist(waiting), true, 'Ctrl Z in Raised by never undoes the typing in Waiting on');
  assert.equal(hist(raised), true, 'nor typing from before the field last got the focus');
});

test('the page\'s Undo leaves alone a focused field that isn\'t on what it changed', async () => {
  const t = await inputOpened();
  t.I.select('T-0040');
  t.I.CH.p(fieldOf('T-0040', 'f-p', 'high', {}, { tagName: 'SELECT' }));
  await drained(t);
  const q = elWith({}, { id: 'pal-q', tagName: 'INPUT', type: 'text', value: '' });
  t.document.activeElement = q;
  zIn(t, q);
  assert.equal(t.D.model.forced.has('pal-q'), false);
});

test('a field changed in steps gives one Undo that puts back every value any step changed', async () => {
  const t = await inputOpened();
  t.D.ops.commit(t.D.ops.OPS.meta('T-0040', { 'due-date': '2027-01-10', urgency: 'soon' }));
  await drained(t);
  const before = t.folder['TASKS.md'];
  t.I.select('T-0040');
  const el = typedField(t, 'T-0040', 'f-due', 'date', '2027-01-01');
  t.I.CH.due(el);
  el.value = '2027-03-01';
  t.I.CH.due(el);
  el.leave();
  assert.equal(t.S.toasts.filter(x => x.undo).length, 1);
  await drained(t);
  assert.notEqual(t.D.model.item('T-0040').meta.urgency, 'soon');
  zIn(t, el);
  await drained(t);
  assert.equal(t.folder['TASKS.md'], before, 'the due date and the urgency');
});

test('the Undo of adding a sub-task takes off the new one, not an earlier one with the same words', async () => {
  const t = await inputOpened();
  t.D.ops.commit(t.D.ops.OPS.setSub('T-0040', 0, 'First step', true));
  await drained(t);
  const before = t.folder['TASKS.md'];
  t.I.select('T-0040');
  const el = fieldOf('T-0040', 'f-sub', 'First step', { 'data-kd': 'sub' });
  el.closest = () => el;
  t.I.onKey(keyOn('Enter', el));
  await drained(t);
  zIn(t);
  await drained(t);
  assert.equal(t.folder['TASKS.md'], before);
});

test('the Undo of an edit to a Person puts back only what that edit changed', async () => {
  const t = await inputOpened();
  t.I.select('P-0001');
  t.I.CH.pf(fieldOf('P-0001', 'pf-title', 'Head buyer', { 'data-f': 'title' }));
  await drained(t);
  // something else writes to them in between
  t.D.ops.commit(t.D.ops.OPS.patchPerson('Ann Example', { department: 'Buying' }, '2026-01-01'));
  await drained(t);
  t.D.ops.undoLast();
  await drained(t);
  const p = t.D.model.personOf('P-0001');
  assert.equal(p.meta.title, 'Buyer');
  assert.equal(p.meta.department, 'Buying', 'the write in between stays');
  assert.doesNotMatch(t.folder['PEOPLE.md'], /Buyer → Head buyer/, 'and the history line the edit added goes');
});

test('the Undo of a Project from the Projects field deletes it only when that edit made it', async () => {
  const t = await inputOpened();
  t.I.select('T-0040');
  // the files have it, though the page hasn't read them since
  t.folder['PROJECTS.md'] = t.folder['PROJECTS.md'].replace('- Audit {', '- Brand new {id: PRJ-0009; type: project; status: active}\n- Audit {');
  const before = t.folder['PROJECTS.md'];
  const el = fieldOf('T-0040', 'f-prj', 'Brand new', { 'data-kd': 'prj' });
  el.closest = () => el;
  t.I.onKey(keyOn('Enter', el));
  await drained(t);
  assert.match(t.folder['TASKS.md'], /T-0040 [^\n]*projects: PRJ-0001, PRJ-0009/);
  assert.ok(t.S.toasts.some(x => x.undo), 'the edit has a toast with an Undo, under the ones about what saving found');
  zIn(t);
  await drained(t);
  assert.equal(t.folder['PROJECTS.md'], before, 'the Project stays');
  assert.match(t.folder['TASKS.md'], /T-0040 [^\n]*projects: PRJ-0001;/);
});

test('the toasts of edits in the Side panel and Edit details read as sentences', async () => {
  const said = async (id, edit) => { const t = await inputOpened(); t.I.select(id); edit(t); return t.S.toasts.at(-1).text; };
  assert.equal(await said('SYS-0001', (t) => t.I.CH['e-parent'](fieldOf('SYS-0001', 'ef-parent', 'SYS-0002', {}, { tagName: 'SELECT' }))), 'Changed what SYS-0001 is part of.');
  assert.equal(await said('T-0040', (t) => t.I.CH.asg(fieldOf('T-0040', 'f-asg', '2026-02-03T10:15', {}, { type: 'datetime-local' }))), 'Changed when T-0040 was assigned.');
  assert.equal(await said('T-0040', (t) => t.I.ACT.status(elWith({ 'data-id': 'T-0040', 'data-v': 'in progress' }))), 'Set the status of T-0040 to “In progress”.');
  assert.equal(await said('T-0040', (t) => t.I.CH.name(fieldOf('T-0040', 'f-people-involved', 'Bo Example, Cy Example', { 'data-f': 'people-involved' }))), 'Added Bo Example and Cy Example to T-0040.');
});

test('a focused field below the toasts, off the foot of a narrow window, is scrolled clear above them', () => {
  const t = loadInput(), { D, document, element, window } = t;
  const pane = { scrollTop: 100 };
  window.innerWidth = 420;
  element('.toasts', { getBoundingClientRect: () => ({ top: 622, bottom: 782, left: 16, right: 404 }) });
  document.activeElement = { getBoundingClientRect: () => ({ top: 800, bottom: 834, left: 120, right: 404 }), closest: (s) => (s === '.main, .panel' ? pane : null) };
  D.ops.toastShow('Tagged.', true); D.files.fire('afterDraw');
  assert.equal(pane.scrollTop, 100 + 834 - 610);
});

test('clearing a due date an Item doesn\'t have, or setting the one it has, writes nothing and shows no toast', async () => {
  const t = await inputOpened();
  t.I.select('T-0040');
  assert.equal(t.D.model.item('T-0040').meta['due-date'] || '', '', 'T-0040 has no due date');
  const before = { ...t.folder }, n = t.S.toasts.length;
  t.I.CH.due(fieldOf('T-0040', 'f-due', '', {}, { type: 'date' }));
  t.I.CH['due-time'](fieldOf('T-0040', 'f-time', '', {}, { type: 'time' }));
  await drained(t);
  assert.equal(t.S.toasts.length, n, 'no toast');
  assert.deepEqual(t.folder, before, 'nothing written');
  t.I.CH.due(fieldOf('T-0040', 'f-due', '2027-03-01', {}, { type: 'date' }));
  await drained(t);
  const m = t.S.toasts.length, after = { ...t.folder };
  t.I.CH.due(fieldOf('T-0040', 'f-due', '2027-03-01', {}, { type: 'date' }));
  await drained(t);
  assert.equal(t.S.toasts.length, m, 'the same date again shows no toast');
  assert.deepEqual(t.folder, after);
});

test('typing still counts after the window loses the focus and gets it back, and after a redraw puts a new field in its place', async () => {
  const t = await inputOpened();
  t.I.select('T-0040');
  t.I.CH.p(fieldOf('T-0040', 'f-p', 'high', {}, { tagName: 'SELECT' }));
  await drained(t);
  const title = fieldOf('T-0040', 'f-title', 'Order the widgets');
  t.document.activeElement = title;
  typeIn(t, title);
  title.value = 'Order the widgets now';
  // Alt Tab, devtools, the address bar: the field loses the focus but is still the page's focused element
  t.I.onFocusOut({ target: title });
  await null;
  assert.equal(zIn(t, title).defaultPrevented, false, 'back in the window, Ctrl Z is still the field\'s own');
  // a redraw that puts a new element with the same id in its place, and focuses that
  const again = fieldOf('T-0040', 'f-title', 'Order the widgets now');
  t.document.activeElement = again;
  t.I.onFocusOut({ target: title });
  await null;
  assert.equal(zIn(t, again).defaultPrevented, false, 'the new field is the one typed in');
  const ev = { target: again, inputType: 'historyUndo', defaultPrevented: false, preventDefault() { ev.defaultPrevented = true; } };
  t.I.onBeforeInput(ev);
  assert.equal(ev.defaultPrevented, false, 'and the browser\'s own undo works there');
  // a real move to another field still ends it
  const other = fieldOf('T-0040', 'f-desc', '');
  t.document.activeElement = other;
  t.I.onFocusOut({ target: again });
  await null;
  t.document.activeElement = again;
  assert.equal(zIn(t, again).defaultPrevented, true, 'leaving for another field and coming back, it has had no typing');
  assert.equal(t.D.model.item('T-0040').meta.priority, 'medium');
});

test('after an edit the field keeps the focus through, the browser\'s own undo stops at the value saved, and the next Ctrl Z undoes the edit', async () => {
  const t = await inputOpened(), before = t.folder['SYSTEMS.md'];
  t.I.select('SYS-0001');
  const name = t.D.model.recOf('SYS-0001').name || t.D.model.labelOf('SYS-0001');
  const el = fieldOf('SYS-0001', 'ef-name', name, {}, { addEventListener() {} });
  const hist = () => { const ev = { target: el, inputType: 'historyUndo', defaultPrevented: false, preventDefault() { ev.defaultPrevented = true; } }; t.I.onBeforeInput(ev); return ev.defaultPrevented; };
  t.document.activeElement = el;
  typeIn(t, el); el.value = name + ' one';
  t.I.CH['e-name'](el);
  await drained(t);
  assert.match(t.folder['SYSTEMS.md'], / one /);
  typeIn(t, el); el.value = name + ' one two';
  assert.equal(zIn(t, el).defaultPrevented, false, 'Ctrl Z takes back " two" as the browser does');
  assert.equal(hist(), false);
  el.value = name + ' one';
  assert.equal(hist(), true, 'the browser\'s own undo goes no further back than the value saved');
  assert.equal(zIn(t, el).defaultPrevented, true, 'the next Ctrl Z is the page\'s Undo of the rename');
  await drained(t);
  assert.equal(t.folder['SYSTEMS.md'], before);
});

test('entering the due date an Item already has writes nothing, even when its urgency was set by hand', async () => {
  const t = await inputOpened();
  t.D.ops.commit(t.D.ops.OPS.meta('T-0040', { 'due-date': '2027-03-01', urgency: 'soon' }));
  await drained(t);
  const before = t.folder['TASKS.md'], n = t.S.toasts.length;
  t.I.select('T-0040');
  t.I.CH.due(fieldOf('T-0040', 'f-due', '2027-03-01', {}, { type: 'date' }));
  await drained(t);
  assert.equal(t.S.toasts.length, n, 'no toast');
  assert.equal(t.folder['TASKS.md'], before);
});

test('a toast\'s Undo is about the record that Undo puts back, whatever element or moment showed it', async () => {
  const t = await inputOpened();
  t.D.ops.toastShow('x', t.D.ops.OPS.meta('T-0041', { priority: 'low' }));
  assert.equal(t.D.ops.undoable().at(-1).of, 'T-0041', 'from the op');
  const fn = Object.assign(() => null, { of: 'T-0040' });
  t.D.ops.toastShow('y', fn);
  assert.equal(t.D.ops.undoable().at(-1).of, 'T-0040', 'from an Undo worked out when it runs');
  // a field on T-0040 whose edit's Undo is about T-0041 is not stamped with T-0040
  t.I.select('T-0040');
  t.I.CH.p(fieldOf('T-0040', 'f-p', 'high', {}, { tagName: 'SELECT' }));
  assert.equal(t.D.ops.undoable().at(-1).of, 'T-0040');
  t.I.select('P-0001');
  t.I.CH.pf(fieldOf('P-0001', 'pf-title', 'Chief buyer', { 'data-f': 'title' }));
  assert.equal(t.D.ops.undoable().at(-1).of, 'P-0001', 'a Person\'s');
});

test('the toasts of sub-task and Prep estimate edits name the Item', async () => {
  const said = async (id, edit) => { const t = await inputOpened(); t.I.select(id); await edit(t); return t.S.toasts.at(-1).text; };
  assert.equal(await said('T-0040', (t) => t.D.ops.prepEstimate('T-0040', 'PT30M')), 'T-0040 now has a Prep estimate of 30m.');
  const sub = await said('T-0040', async (t) => {
    t.I.CH.sub(fieldOf('T-0040', 'sub-0', '', { 'data-i': '0' }, { type: 'checkbox', checked: true }));
  });
  assert.equal(sub, 'Ticked the sub-task “First step” on T-0040.');
  assert.equal(await said('T-0040', (t) => { const el = fieldOf('T-0040', 'f-sub', 'Ring the supplier', { 'data-kd': 'sub' }); el.closest = () => el; t.I.onKey(keyOn('Enter', el)); }), 'Added the sub-task “Ring the supplier” to T-0040.');
});

test('typing taken all the way back by Ctrl Z leaves the page\'s Undo alone, and Ctrl Y redoes it', async () => {
  const t = await inputOpened();
  t.I.select('T-0040');
  t.I.CH.p(fieldOf('T-0040', 'f-p', 'high', {}, { tagName: 'SELECT' }));
  await drained(t);
  const el = fieldOf('T-0040', 'f-desc', 'Some words', {}, { tagName: 'TEXTAREA', type: 'textarea' });
  const hist = (inputType) => { const ev = { target: el, inputType, defaultPrevented: false, preventDefault() { ev.defaultPrevented = true; } }; t.I.onBeforeInput(ev); return ev.defaultPrevented; };
  t.document.activeElement = el;
  typeIn(t, el);
  el.value = 'Some words';
  assert.equal(zIn(t, el).defaultPrevented, false, 'the browser\'s, though the typing is all undone');
  assert.equal(t.D.model.item('T-0040').meta.priority, 'high');
  assert.equal(hist('historyRedo'), false, 'and its redo');
  // after an edit it kept the focus through: the undo stops at the value saved, the redo doesn't
  t.I.CH.desc(el);
  typeIn(t, el);
  el.value = 'Some words';
  assert.equal(hist('historyUndo'), true);
  assert.equal(hist('historyRedo'), false);
});

test('clearing a due date leaves a Task with only a due time as it is, saying nothing', async () => {
  const tasks = '# Tasks\n\n<!-- next-id: 7 -->\n- [ ] T-0001 Hour only {type: task; due-time: 10:00}\n';
  const t = await opened({ folder: { ...STARTER, 'TASKS.md': tasks } }), n = t.S.toasts.length;
  t.O.setItemDue('T-0001', '', '10:00');
  await drained(t);
  assert.equal(lf(t.folder['TASKS.md']), lf(tasks));
  assert.equal(t.S.toasts.length, n, 'no toast');
});

test('a due time that isn\'t real shows in a toast with its note, and clearing it says so, with Undo putting back the text', async () => {
  const tasks = '# Tasks\n\n<!-- next-id: 7 -->\n- [ ] T-0001 Bad hour {type: task; due-date: 2026-12-13; due-time: 25:00}\n';
  const t = await opened({ folder: { ...STARTER, 'TASKS.md': tasks } });
  t.O.setItemDue('T-0001', '2026-12-15', '25:00');
  await drained(t);
  assert.match(t.S.toasts.at(-1).text, /^T-0001 is now due \S+ 15 Dec \(not a time: 25:00\)\.$/);
  t.O.snoozeItem('T-0001', 1);
  await drained(t);
  assert.match(t.S.toasts.at(-1).text, /^Snoozed T-0001 to \S+ \d+ \w+ \(not a time: 25:00\)\.$/);
  t.O.undoLast(); await drained(t);
  t.O.undoLast(); await drained(t);
  assert.equal(lf(t.folder['TASKS.md']), lf(tasks));
  t.O.setItemDueTime('T-0001', '');
  await drained(t);
  assert.equal(t.S.toasts.at(-1).text, 'Cleared the due time on T-0001.');
  assert.match(taskLineOf(t, 'T-0001'), /\{type: task; due-date: 2026-12-13\}$/);
  t.O.undoLast(); await drained(t);
  assert.equal(lf(t.folder['TASKS.md']), lf(tasks), 'Undo puts back the file\'s text');
});

test('a due date, due time or Assigned that isn\'t real has a Clear button beside its note, and a real one has none', () => {
  const { V, S, D } = loadViews();
  D.model.S.m.tasks = D.core.parse('# Tasks\n\n<!-- next-id: 9 -->\n- [ ] T-0001 Bad day {type: task; due-date: 2026-02-30; due-time: 10:00}\n- [ ] T-0003 Bad hour {type: task; due-date: 2026-03-02; due-time: 25:00; received-datetime: 2026-03-02 25:00}\n- [ ] T-0005 Fine {type: task; due-date: 2026-03-02; due-time: 10:00; received-datetime: 2026-03-02 10:00}\n');
  let p = panelFor(V, S, 'T-0001');
  assert.match(p, /data-act="due-clear" data-id="T-0001"/);
  assert.doesNotMatch(p, /data-act="due-time-clear"/);
  p = panelFor(V, S, 'T-0003');
  assert.match(p, /data-act="due-time-clear" data-id="T-0003"/);
  assert.match(p, /data-act="asg-clear" data-id="T-0003"/);
  assert.doesNotMatch(p, /data-act="due-clear"/);
  p = panelFor(V, S, 'T-0005');
  assert.doesNotMatch(p, /data-act="(due|due-time|asg)-clear"/);
});

test('the Clear buttons clear a due date, due time or Assigned that isn\'t real, with a toast, and Undo puts back the text', () => {
  const { D, I } = loadInput();
  const M = D.model;
  M.S.m.tasks = D.core.parse('# Tasks\n\n<!-- next-id: 9 -->\n- [ ] T-0001 Bad day {type: task; due-date: 2026-02-30; due-time: 10:00}\n- [ ] T-0003 Bad hour {type: task; due-date: 2026-03-02; due-time: 25:00; received-datetime: 2026-03-02 25:00}\n');
  M.S.ver++;
  const meta = (id) => M.item(id).meta, f = (id, ...k) => k.map(x => meta(id)[x] || '');
  I.ACT['due-clear'](elWith({ 'data-id': 'T-0001' }));
  assert.deepEqual(f('T-0001', 'due-date', 'due-time'), ['', '']);
  assert.equal(M.S.toasts.at(-1).text, 'Cleared the due date on T-0001.');
  D.ops.undoLast();
  assert.deepEqual(f('T-0001', 'due-date', 'due-time'), ['2026-02-30', '10:00']);
  I.ACT['due-time-clear'](elWith({ 'data-id': 'T-0003' }));
  assert.deepEqual(f('T-0003', 'due-date', 'due-time'), ['2026-03-02', '']);
  assert.equal(M.S.toasts.at(-1).text, 'Cleared the due time on T-0003.');
  D.ops.undoLast();
  assert.deepEqual(f('T-0003', 'due-date', 'due-time'), ['2026-03-02', '25:00']);
  I.ACT['asg-clear'](elWith({ 'data-id': 'T-0003' }));
  assert.deepEqual(f('T-0003', 'received-datetime', 'received-date'), ['', '']);
  assert.equal(M.S.toasts.at(-1).text, 'Cleared when T-0003 was assigned.');
  D.ops.undoLast();
  assert.equal(meta('T-0003')['received-datetime'], '2026-03-02 25:00');
});

test('the other detail screens note a date or time that isn\'t real: a Person\'s page, a proposal, the relate search, the agent\'s log and a field change', () => {
  const { V, S, D } = loadViews();
  const m = D.model.S.m;
  m.people = D.core.pParse('# People\n\n## Us\n- Ann Example {id: P-0001; checked-date: 2026-02-30}\n');
  S.view = 'person'; S.entity = 'P-0001'; S.sel = null; S.panel = false; S.ver++;
  assert.match(V.page(), /Last checked[\s\S]*not a date: 2026-02-30/, 'a Person\'s page');
  S.view = 'today'; S.entity = null;
  m.inbox = D.core.parse('# Inbox\n\n- [ ] T-0002 A proposal {type: task; received-datetime: 2026-02-30 09:00}\n');
  assert.match(panelFor(V, S, 'T-0002'), /Proposed by the agent from [^<]* on not a date: 2026-02-30 09:00\./);
  m.calendar = D.core.evParse('# Calendar\n\n- EV-0009 Odd meeting {kind: meeting; start-datetime: 2026-02-30 10:00; status: scheduled}\n');
  S.sel = 'T-0002'; S.panel = true; S.tab = 'links'; S.linkQ = 'odd'; S.ver++;
  assert.match(V.page(), /Odd meeting <span class="hint">not a date: 2026-02-30 10:00<\/span>/, 'the relate search');
  S.linkQ = '';
  m.log = D.core.logParse('# Log\n\n- T-0002 {requested-datetime: 2026-02-30 09:00; actioned-datetime: 2026-02-30 09:30}\n  - request: Look\n  - result: Looked\n');
  S.tab = 'claude'; S.ver++;
  assert.match(V.page(), /not a date: 2026-02-30 09:30/, 'the agent\'s log');
  assert.equal(D.model.changeVal('due-date', '2026-02-30'), 'not a date: 2026-02-30');
  assert.equal(D.model.changeVal('due-time', '25:00'), 'not a time: 25:00');
  assert.equal(D.model.changeVal('start-datetime', '2026-03-02 25:00'), 'not a time: 2026-03-02 25:00');
  assert.doesNotMatch(D.model.changeVal('due-date', '2026-03-02'), /not a/);
});

// ---------------------------------------------------------------- each View's subtitle

// A subtitle counts every section its View shows, leaves out a count of 0, and still reads well with nothing to count.
const NO_ZERO = /(^|[\s,])0 /;

test('Upcoming\'s subtitle counts the Overdue section as well as the days, and leaves out an undated action', () => {
  const items = '- [ ] T-0001 Late {type: task; due-date: {-2}}\n- [ ] T-0002 Later {type: task; due-date: {-1}}\n- [ ] T-0003 Soon {type: task; due-date: {1}}\n- [ ] T-0004 Some day {type: task}\n';
  assert.equal(viewOf(datedEvents(loadViews(), [[1, 'meeting', 'Sync', { start: '1 10:00' }]], { items }), 'upcoming').sub, '2 overdue, 1 dated item and 1 meeting, by day');
  assert.equal(viewOf(datedEvents(loadViews(), [], { items: '- [ ] T-0001 Late {type: task; due-date: {-2}}\n' }), 'upcoming').sub, '1 overdue');
  assert.equal(viewOf(datedEvents(loadViews(), [[1, 'meeting', 'Sync', { start: '1 10:00' }], [2, 'meeting', 'Call', { start: '2 10:00' }]]), 'upcoming').sub, '2 meetings, by day');
  assert.equal(viewOf(datedEvents(loadViews(), [], { items: '- [ ] T-0001 Late {type: task; due-date: {-2}}\n- [ ] T-0002 Soon {type: task; due-date: {0}}\n' }), 'upcoming').sub, '1 overdue and 1 dated item, by day');
  assert.equal(viewOf(datedEvents(loadViews(), [], { items: '- [ ] T-0001 Some day {type: task}\n' }), 'upcoming').sub, 'Nothing dated');
  assert.equal(viewOf(datedEvents(loadViews(), []), 'upcoming').sub, 'Nothing dated');
});

test('the Calendar View\'s subtitle counts Events with no date apart from those from today', () => {
  const undated = [2, 3, 4, 5].map(n => [n, 'meeting', 'No day ' + n]);
  let t = datedEvents(loadViews(), [[1, 'meeting', 'Sync', { start: 1 }], ...undated, [6, 'meeting', 'Gone', { start: -1 }], [7, 'focus', 'Gone too', { start: -3 }]]);
  assert.equal(viewOf(t, 'calendar').sub, '1 event from today · 4 with no date · 2 earlier');
  assert.equal(viewOf(datedEvents(loadViews(), undated), 'calendar').sub, '4 events with no date');
  assert.equal(viewOf(datedEvents(loadViews(), [[6, 'meeting', 'Gone', { start: -1 }]]), 'calendar').sub, '1 event earlier');
  assert.equal(viewOf(datedEvents(loadViews(), [[2, 'meeting', 'No day'], [6, 'meeting', 'Gone', { start: -1 }]]), 'calendar').sub, '1 event with no date · 1 earlier');
  t = datedEvents(loadViews(), []);
  assert.equal(viewOf(t, 'calendar').sub, 'Nothing is in your calendar');
  t = datedEvents(loadViews(), [[1, 'meeting', 'Sync', { start: 1 }]]);
  t.S.cf = { kind: 'personal', prj: '' };
  assert.equal(viewOf(t, 'calendar').sub, 'Nothing matches');
  t.S.calOld = true;
  assert.equal(viewOf(t, 'calendar').sub, 'Nothing matches');
  t.S.cf = { kind: '', prj: '' };
  assert.equal(viewOf(t, 'calendar').sub, 'Nothing archived yet');
});

test('Today\'s subtitle counts the Planned for today section, and leaves out a count of 0', () => {
  const day = (t) => t.D.model.fmtLong(t.D.model.todayStr());
  let t = datedEvents(loadViews(), [], { items: '- [ ] T-0001 Plan it {type: task; urgency: today}\n' });
  assert.equal(viewOf(t, 'today').sub, day(t) + ' · 1 planned for today');
  t = datedEvents(loadViews(), [], { items: '- [ ] T-0001 Late {type: task; due-date: {-2}}\n- [ ] T-0002 Soon {type: task; due-date: {1}}\n' });
  assert.equal(viewOf(t, 'today').sub, day(t) + ' · 1 overdue · 1 coming up');
  t = datedEvents(loadViews(), []);
  assert.equal(viewOf(t, 'today').sub, day(t));
});

test('every other View leaves out a count of 0, and an empty View still has a subtitle that reads well', () => {
  const t = datedEvents(loadViews(), []), m = t.S.m, C = t.D.core;
  m.projects = C.eParse('# Projects\n'); m.done = C.parse('# Done\n'); t.S.ver++;
  const want = { inbox: 'Nothing waiting', next: 'Nothing to do', waiting: 'Not waiting on anyone', fyi: 'Nothing to file', all: 'No open items', done: 'Nothing done yet', projects: 'No projects yet', systems: 'No systems yet', claude: 'Nothing queued' };
  for (const [view, sub] of Object.entries(want)) assert.equal(viewOf(t, view).sub, sub, view);
  for (const view of ['people', 'review']) assert.doesNotMatch(viewOf(t, view).sub, NO_ZERO, view);
});

test('every other View counts the sections it shows, and only those with something in them', () => {
  const t = loadViews(), m = t.S.m, C = t.D.core;
  for (const view of ['today', 'inbox', 'next', 'waiting', 'upcoming', 'calendar', 'fyi', 'all', 'done', 'projects', 'systems', 'people', 'review', 'claude']) assert.doesNotMatch(viewOf(t, view).sub, NO_ZERO, view);
  assert.equal(viewOf(t, 'inbox').sub, '2 proposals · 1 item with new comments');
  assert.equal(viewOf(t, 'next').sub, '1 you can do now');
  assert.equal(viewOf(t, 'projects').sub, '1 active · 1 in all');
  m.projects = C.eParse('# Projects\n\n- Widgets {id: PRJ-0001; type: project; status: on hold}\n');
  m.systems = C.eParse('# Systems\n\n- Hub {id: SYS-0001; type: platform; status: live}\n');
  m.drafts = [{ name: 'T-0001-reply.md', text: 'Hello' }];
  m.tasks = C.parse('# Tasks\n\n<!-- next-id: 9 -->\n- [ ] T-0001 Order the widgets {type: task; raised-by: Zed Nobody; dependencies: T-0003}\n- [ ] T-0003 Pay {type: task; status: waiting; waiting-on: Ann Example}\n- [ ] T-0004 Read this {type: fyi}\n');
  t.S.ver++;
  assert.equal(viewOf(t, 'projects').sub, '1 project in all');
  assert.equal(viewOf(t, 'systems').sub, '1 system');
  assert.equal(viewOf(t, 'claude').sub, '1 draft');
  assert.equal(viewOf(t, 'next').sub, '1 waiting on a dependency');
  assert.match(viewOf(t, 'waiting').sub, /^1 request open( · oldest \d+ days?)?$/);
  assert.equal(viewOf(t, 'fyi').sub, '1 thing to know. Acknowledge it to file it away.');
  assert.match(viewOf(t, 'people').sub, / · 1 not in People$/);
  t.S.wq = 'proposal';
  assert.equal(viewOf(t, 'all').sub, 'No open items match · 1 in the inbox');
  t.S.wq = 'nothing like it';
  assert.equal(viewOf(t, 'all').sub, 'Nothing matches');
  t.S.wq = '';
  m.tasks = C.parse('# Tasks\n\n<!-- next-id: 9 -->\n- [ ] T-0001 Order the widgets {type: task}\n'); m.inbox = C.parse('# Inbox\n'); t.S.ver++;
  assert.equal(viewOf(t, 'inbox').sub, 'Nothing waiting');
  m.tasks = C.parse('# Tasks\n\n<!-- next-id: 9 -->\n- [ ] T-0001 Order the widgets {type: task}\n  - comment: {added-datetime: 2026-01-01 09:00; author: email; acknowledged: no}\n    News\n'); t.S.ver++;
  assert.equal(viewOf(t, 'inbox').sub, '1 item with new comments');
});

// ---------------------------------------------------------------- where an Undo leaves the focus, and what it keeps

// a control in the Side panel, on a line (a Relationship, a chip, a sub-task, a Comment) holding the controls others too, in a field or
// section holding box
const inPanel = (attrs, { others = [], box = null } = {}) => {
  const line = { querySelectorAll: () => [...others, el] };
  const el = elWith(attrs, { closest: (s) => (s === '.panel' ? {} : s === '.lrow, .tag, .subrow, .cmt' ? (others.length ? line : null) : s === '.f, section' ? box : null) });
  return el;
};
const fieldBox = (id) => ({ querySelector: (s) => (s === '.in[id]' ? { id } : null) });

test('after the Undo of a delete from the Side panel the focus is on what came back, the panel\'s top, never on Delete, and in sight', () => {
  for (const [act, id, rows] of [['del', 'T-0003', ['T-0001', 'T-0003', 'T-0004']], ['ev-del', 'EV-0005', ['T-0001', 'T-0003']]]) {
    for (const undo of [ctrlZ, toastUndoBtn]) {
      const t = loadInput({ rows }), { I, S, D, focused, element, scrolled } = t;
      withEvents(t); titled(t, rows); element('#panel-top');
      element('.panel [data-act="' + act + '"][data-id="' + id + '"]');
      I.select(id);
      I.ACT[act](inPanel({ 'data-act': act, 'data-id': id }));
      assert.equal(D.model.labelOf(id), null, act + ' deleted');
      focused.length = 0; scrolled.length = 0;
      undo(t);
      assert.deepEqual([S.sel, S.panel, focused.at(-1)], [id, true, '#panel-top'], act + ' ' + undo.name);
      D.files.fire('afterDraw');
      assert.deepEqual(scrolled, ['#panel-top'], act + ': scrolled into view');
    }
  }
});

test('after the Undo of a removal in the Side panel the focus is on what came back: its line, or the field it is in', () => {
  const rows = ['T-0001', 'T-0003'], t = loadInput({ rows }), { I, D, focused, element } = t;
  withEvents(t, { rels: '- T-0001 ~ T-0003 {kind: related}\n- T-0001 -> SYS-0001 {kind: concerns}\n' }); titled(t, rows); element('#panel-top');
  I.select('T-0001');
  const raw = D.model.relsOf('T-0001').filter(r => r.other === 'T-0003')[0].raw;
  const open = elWith({ 'data-act': 'any', 'data-id': 'T-0003' }), sel = '.panel [data-act="any"][data-id="T-0003"]';
  element(sel); element('.panel [data-act="rel-del"][data-v="' + raw + '"]');
  I.ACT['rel-del'](inPanel({ 'data-act': 'rel-del', 'data-v': raw }, { others: [open] }));
  assert.equal(D.model.relsOf('T-0001').length, 1);
  focused.length = 0; ctrlZ(t);
  assert.equal(D.model.relsOf('T-0001').length, 2, 'undone');
  assert.equal(focused.at(-1), sel, 'a Relationship: its title');
  D.ops.commit(D.ops.OPS.addTag('T-0001', 'Lab'), { toast: 'Tagged.', undo: D.ops.OPS.removeTag('T-0001', 'Lab'), undone: 'tagged T-0001' });
  element('#f-tag'); element('.panel [data-act="tag-del"][data-id="T-0001"][data-v="Lab"]');
  I.ACT['tag-del'](inPanel({ 'data-act': 'tag-del', 'data-id': 'T-0001', 'data-v': 'Lab' }, { box: fieldBox('f-tag') }));
  focused.length = 0; ctrlZ(t);
  assert.equal(focused.at(-1), '#f-tag', 'a tag, with nothing else on its chip: the field');
});

test('after the Undo of a Relationship or System picked from a search the focus is on that search', () => {
  for (const [act, sel, other] of [['link-add', '#f-linkq', 'T-0003'], ['sys-add', '#f-sys', 'SYS-0001']]) {
    const rows = ['T-0001', 'T-0003'], t = loadInput({ rows }), { I, D, focused, element } = t;
    withEvents(t); titled(t, rows); element('#panel-top'); element(sel);
    element('.panel [data-act="' + act + '"][data-v="' + other + '"]');
    I.select('T-0001');
    I.ACT[act](inPanel({ 'data-act': act, 'data-v': other }));
    assert.equal(D.model.relsOf('T-0001').length, 1, act);
    focused.length = 0; ctrlZ(t);
    assert.deepEqual([D.model.relsOf('T-0001').length, focused.at(-1)], [0, sel], act);
  }
});

test('after the Undo of a Prep estimate the focus is on the Prep estimate', () => {
  const rows = ['T-0001'], t = loadInput({ rows }), { I, D, focused, element } = t;
  withEvents(t); titled(t, rows); element('#panel-top'); element('#f-prep');
  I.select('T-0001');
  const el = elWith({ 'data-id': 'T-0001', 'data-ch': 'prep-est' }, { id: 'f-prep', tagName: 'SELECT', value: 'PT2H', closest: (s) => (s === '.panel' ? {} : null) });
  I.CH['prep-est'](el);
  assert.equal(D.model.item('T-0001').meta['prep-estimate-duration'], 'PT2H');
  I.go('next'); focused.length = 0;
  ctrlZ(t);
  assert.deepEqual([D.model.item('T-0001').meta['prep-estimate-duration'] || '', focused.at(-1)], ['', '#f-prep']);
  assert.equal(t.S.toasts.at(-1).text, 'Undone: set the Prep estimate of T-0001');
});

test('a Merge picked in the Side panel puts the focus on the Item merged into, and its Undo on the one that came back', () => {
  for (const undo of [ctrlZ, toastUndoBtn]) {
    const rows = ['T-0001', 'T-0003', 'T-0004'], t = loadInput({ rows }), { I, S, D, focused, element } = t;
    withEvents(t); titled(t, rows); element('#panel-top');
    I.select('T-0003'); S.mergeFor = 'T-0003';
    focused.length = 0;
    I.ACT['merge-pick'](inPanel({ 'data-act': 'merge-pick', 'data-v': 'T-0004' }));
    assert.equal(D.model.item('T-0004'), null, 'merged');
    assert.deepEqual([S.sel, focused.at(-1)], ['T-0003', '#panel-top'], 'on the Item merged into');
    rows.splice(2, 1);
    I.select('T-0001'); rows.splice(2, 0, 'T-0004'); focused.length = 0;
    undo(t);
    assert.ok(D.model.item('T-0004'), 'undone');
    assert.deepEqual([S.sel, S.cur, focused.at(-1)], ['T-0004', 'r-T-0004', '#panel-top'], 'on the duplicate that came back ' + undo.name);
  }
});

test('deleting a Comment puts the focus on the next one\'s Delete, or on the Comments box after the last', () => {
  const t = loadInput({ rows: ['T-0001'] }), { I, D, focused, element } = t;
  withEvents(t);
  const C = (n) => '  - comment: {added-datetime: 2026-01-0' + n + ' 09:00; author: user}\n    Note ' + n + '\n';
  t.S.m.tasks = D.core.parse('# Tasks\n\n<!-- next-id: 9 -->\n- [ ] T-0001 Order the widgets {type: task}\n' + C(1) + C(2) + C(3));
  t.S.ver++;
  const delSel = (k) => '.panel [data-act="cmt-del"][data-id="T-0001"][data-v="' + k + '"]';
  for (const k of [0, 1, 2]) element(delSel(k));
  element('#f-cmt');
  // the Comments as drawn, oldest first, then the box to add one
  const box = { querySelector: () => null, nextElementSibling: null };
  const cmt = (k, next) => ({ querySelector: (s) => (s === '[data-act="cmt-del"]' ? elWith({ 'data-v': String(k) }) : null), nextElementSibling: next });
  const del = (k, line) => { focused.length = 0; I.ACT['cmt-del'](elWith({ 'data-id': 'T-0001', 'data-v': String(k) }, { closest: (s) => (s === '.cmt' ? line : s === '.panel' ? {} : null) })); return focused.at(-1); };
  I.select('T-0001');
  assert.equal(del(1, cmt(1, cmt(2, box))), delSel(1), 'the next, moved up one');
  assert.equal(D.model.commentAt('T-0001', 1).v, 'Note 3');
  assert.equal(del(1, cmt(1, box)), '#f-cmt', 'after the last, the Comments box');
});

test('an Undo keeps what the User has typed and not sent, and it is back when its Item opens again', () => {
  const rows = ['T-0001', 'T-0003', 'T-0004'], t = loadInput({ rows }), { I, S, D, element } = t;
  withEvents(t); titled(t, rows); element('#panel-top'); element('#f-urg');
  const urg = (id, v) => I.CH.urg(elWith({ 'data-id': id }, { id: 'f-urg', tagName: 'SELECT', value: v, closest: (s) => (s === '.panel' ? {} : null) }));
  I.select('T-0003');
  urg('T-0003', 'soon');
  I.select('T-0001');
  Object.assign(S, { cmtDraft: 'Half a comment', subDraft: 'Half a step', tagDraft: 'lab', newPrj: 'Gadg' });
  ctrlZ(t);
  assert.notEqual(D.model.item('T-0003').meta.urgency, 'soon', 'undone');
  assert.deepEqual([S.sel, S.cmtDraft], ['T-0003', ''], 'not shown on the Item the Undo opened');
  I.select('T-0001');
  assert.deepEqual([S.cmtDraft, S.subDraft, S.tagDraft, S.newPrj], ['Half a comment', 'Half a step', 'lab', 'Gadg'], 'back on its own Item');
  urg('T-0001', 'soon');
  S.cmtDraft = 'More';
  ctrlZ(t);
  assert.equal(S.cmtDraft, 'More', 'and kept by an Undo on the same Item');
});

test('an Undo of something gone since says so, and leaves the page where it is', () => {
  const rows = ['T-0001', 'T-0003'], t = loadInput({ rows }), { I, S, focused, element } = t;
  withEvents(t); titled(t, rows); element('#panel-top'); element('#f-urg');
  I.select('T-0003');
  I.CH.urg(elWith({ 'data-id': 'T-0003' }, { id: 'f-urg', tagName: 'SELECT', value: 'soon', closest: (s) => (s === '.panel' ? {} : null) }));
  I.go('next');
  S.m.tasks.items = S.m.tasks.items.filter(i => i.id !== 'T-0003'); S.ver++;
  const ver = S.ver; focused.length = 0;
  ctrlZ(t);
  assert.deepEqual([S.view, S.panel, S.ver, focused], ['next', false, ver, []]);
  assert.equal(S.toasts.at(-1).text, 'Can’t undo: T-0003 is gone.');
});

test('the hint beside Delete task and Delete meeting says Ctrl Z undoes it', () => {
  const src = readRepo('ui/views-panel.js');
  assert.equal((src.match(/<span class="hint">Ctrl Z undoes it\.<\/span>/g) || []).length, 2);
  assert.doesNotMatch(src, /undo for a few seconds/);
});

// Each action that offers an Undo, after what it needs is set up: Ctrl Z puts every file back as it was, and the toast after it names it.
const UNDO_TABLE = [
  ['Quick add', null, (t) => { t.S.qa = 'Call the bank'; t.I.ACT['qa-add'](elWith({})); }, /^added T-0042 Call the bank$/, 'loose'],
  ['reopen from Done', (t) => t.I.ACT['done-now'](elWith({ 'data-id': 'T-0041' })), (t) => t.I.ACT.reopen(elWith({ 'data-id': 'T-0041' })), /^reopened T-0041 Wait for parts$/],
  ['a tag added', (t) => t.I.select('T-0040'), (t) => t.I.onKey(keyOn('Enter', fieldOf('T-0040', 'f-tag', 'lab', { 'data-kd': 'tag' }, { closest() { return this; } }))), /^tagged T-0040 “lab”$/],
  ['a tag removed', null, (t) => t.I.ACT['tag-del'](elWith({ 'data-id': 'T-0040', 'data-v': 'audit' })), /^took the tag “audit” off T-0040$/],
  ['a dependency added', (t) => { t.I.select('T-0040'); t.S.tab = 'links'; t.S.linkMode = 'blocked'; }, (t) => t.I.addLink('T-0040', 'T-0041'), /^made T-0040 depend on T-0041$/],
  ['a dependency removed', (t) => { t.I.select('T-0040'); t.S.tab = 'links'; t.S.linkMode = 'blocked'; t.I.addLink('T-0040', 'T-0041'); }, (t) => t.I.ACT['dep-del'](elWith({ 'data-id': 'T-0040', 'data-v': 'T-0041' })), /^made T-0040 stop depending on T-0041$/],
  ['a Person checked', null, (t) => t.I.ACT['check-person'](elWith({ 'data-id': 'P-0002' })), /^marked Bo Example as checked$/],
  ['a Person marked as left', null, (t) => t.I.ACT['p-st'](elWith({ 'data-id': 'P-0002', 'data-v': 'left' })), /^marked Bo Example as left$/],
  ['a Person removed', null, (t) => t.I.ACT['p-remove'](elWith({ 'data-id': 'P-0003' })), /^removed Cy Example from People$/],
  ['a Record renamed', (t) => t.I.select('SYS-0001'), (t) => t.I.CH['e-name'](fieldOf('SYS-0001', 'ef-name', 'General ledger')), /SYS-0001/],
  ['a Record deleted', null, (t) => t.I.ACT['e-del-yes'](elWith({ 'data-id': 'SYS-0002' })), /^deleted SYS-0002 Payroll$/],
  ['a chase', null, (t) => t.I.ACT.chase(elWith({ 'data-id': 'T-0041' })), /T-0041/],
  ['the panel\'s Undo of a change', async (t) => {
    t.folder['TASKS.md'] += '- [ ] T-0039 Ship it {type: task; due-date: 2027-01-08}\n  - comment: {added-datetime: 2026-01-01 09:00; author: email; acknowledged: no; changed: due-date; from: 2027-01-01; to: 2027-01-08}\n    Slips a week\n';
    t.D.ops.applyLoaded(await t.D.ops.loadAll());
  }, (t) => t.I.ACT['chg-undo'](elWith({ 'data-id': 'T-0039', 'data-v': 'due-date' })), /T-0039/],
  ['Done', null, (t) => t.I.ACT['done-now'](elWith({ 'data-id': 'T-0040' })), /^completed T-0040 Book the audit$/],
  ['Accept and done', async (t) => {
    t.folder['INBOX.md'] = t.folder['INBOX.md'].replace('# Inbox\n\n', '# Inbox\n\n- [ ] T-0039 Proposed thing {type: task; interaction: none; received-datetime: 2026-01-01 09:00}\n\n');
    t.D.ops.applyLoaded(await t.D.ops.loadAll());
  }, (t) => t.I.ACT['done-now'](elWith({ 'data-id': 'T-0039' })), /T-0039/, 'loose'],
  ['a Comment added', (t) => t.I.select('T-0040'), (t) => { t.S.cmtDraft = 'Called them'; t.I.ACT['cmt-add'](elWith({ 'data-id': 'T-0040' })); }, /^added a comment to T-0040$/],
  ['a sub-task added', (t) => t.I.select('T-0040'), (t) => t.I.onKey(keyOn('Enter', fieldOf('T-0040', 'f-sub', 'Second step', { 'data-kd': 'sub' }, { closest() { return this; } }))), /^added a sub-task to T-0040$/],
];
/* 'loose': an ID once given is never given again, so the next-id counter stays moved on; and a proposal put back may stand
   in another place in its file with its fields in another order, which reads the same */
const loosely = (x) => x.split('\n').filter(l => l.trim() && !/^<!-- next-id/.test(l)).map(l => l.replace(/\{([^}]*)\}$/, (m, b) => '{' + b.split('; ').sort().join('; ') + '}')).sort().join('\n');
for (const [what, setup, act, name, loose] of UNDO_TABLE) {
  test('Ctrl Z takes back ' + what + ', every file as it was, and the toast after it names it', async () => {
    const t = await inputOpened();
    if (setup) { await setup(t); await drained(t); }
    const before = { ...t.folder };
    act(t);
    undoable(t, what);
    await drained(t);
    assert.ok(Object.keys(before).some(k => t.folder[k] !== before[k]), what + ' is saved');
    t.I.onKey(keyOn('z', undefined, { ctrlKey: true }));
    await drained(t);
    const text = t.S.toasts.at(-1).text;
    assert.match(text, /^Undone: /, what);
    assert.match(text.slice('Undone: '.length), name, what + ': ' + text);
    assert.ok(text.length <= 82, what + ': fits a narrow window');
    for (const k of Object.keys(before)) assert.equal(loose ? loosely(t.folder[k]) : t.folder[k], loose ? loosely(before[k]) : before[k], what + ': ' + k);
  });
}
