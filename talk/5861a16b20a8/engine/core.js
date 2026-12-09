/* =====================================================================
   core.js — 统一幻灯片与交互式网页课件引擎（slides-blueprint 2.0）
   同时支持：
   - 单文件演讲稿（<section data-sec="1" data-sec-title="..." data-beat="1.1">）
   - 多章节网页课件（<main data-chapter="01" data-chapter-title="..."> + manifest.js）
   核心能力：
   - 16:9 舞台与 4:3 自适应、手机/平板整页缩放（fit）与 90° 横屏旋转（rot）
   - 分步揭示（data-step / data-reveal / data-hot / data-off / data-hl / data-steps）
   - 滚动叙事（.scrolly + data-stages）、跨章跳转与交叉引用（a.xref）、公式排版（.m）
   - 可选演讲备注（<aside class="notes"> / N 键 / S 讲者视图）与待核实标记（.verify / D 键）
   - 固定日期（<span data-today data-date="YYYY-MM-DD">）、点开放大（data-zoom）、离线包下载、单页/整本 PDF 导出
   - 可选 RNL 原理图（data-fig）与网表着色（data-netlist）、配套 kit.js 与 review.js（?review）
   ===================================================================== */
(() => {
'use strict';
const root = document.documentElement;
if (!root.lang) root.lang = 'zh-CN';

/* ---------------- 工具函数 ---------------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const seg = (x, a, b) => clamp((x - a) / (b - a), 0, 1);
const easeIO = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const easeOut = t => 1 - Math.pow(1 - t, 3);
const NS = 'http://www.w3.org/2000/svg';
function S(tag, attrs, parent) {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs || {}) {
    if (attrs[k] == null) continue;
    k === 'text' ? (e.textContent = attrs[k]) : e.setAttribute(k, attrs[k]);
  }
  if (parent) parent.appendChild(e);
  return e;
}
function H(tag, attrs, parent) {
  const e = document.createElement(tag);
  for (const k in attrs || {}) {
    const v = attrs[k];
    if (v == null) continue;
    if (k === 'text') e.textContent = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'class') e.className = v;
    else e.setAttribute(k, v);
  }
  if (parent) parent.appendChild(e);
  return e;
}
const css = name => getComputedStyle(root).getPropertyValue(name).trim();
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gauss(r) { let u = 0; while (u === 0) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); }
function loop(fn) {
  let raf = 0, on = false, t0 = 0;
  const tick = now => { if (!on) return; fn(now - t0, now); raf = requestAnimationFrame(tick); };
  return {
    start() { if (on) return; on = true; t0 = performance.now(); raf = requestAnimationFrame(tick); },
    stop() { on = false; cancelAnimationFrame(raf); },
    get running() { return on; }
  };
}
function stepSet(spec) {
  const s = new Set();
  String(spec || '').split(',').map(x => x.trim()).filter(Boolean).forEach(p => {
    const m = p.match(/^(\d+)-(\d+)$/);
    if (m) for (let k = +m[1]; k <= +m[2]; k++) s.add(k); else s.add(+p);
  });
  return s;
}
const pad2 = n => String(n).padStart(2, '0');
const esc = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const params = new URLSearchParams(location.search);
const motionQ = matchMedia('(prefers-reduced-motion: reduce)');
/* 动效默认保留（远程桌面/系统省电可能报告 reduce）；?motion=0 减弱动效，?motion=auto 跟随系统 */
const MOTION_PARAM = params.get('motion');
const wantReduced = m => MOTION_PARAM === '0' ? true : MOTION_PARAM === 'auto' ? m : false;
let reduced = wantReduced(motionQ.matches);
root.classList.toggle('reduced', reduced);
if (motionQ.addEventListener) motionQ.addEventListener('change', e => {
  reduced = wantReduced(e.matches);
  root.classList.toggle('reduced', reduced);
});

const store = {
  get(k, d) { try { const v = localStorage.getItem('slidesbp.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('slidesbp.' + k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } }
};

/* ---------------- 主题与运行模式 ---------------- */
const darkQ = matchMedia('(prefers-color-scheme: dark)');
const theme = {
  init() {
    const t = store.get('theme', null);
    if (t === 'light' || t === 'dark') root.dataset.theme = t;
    if (darkQ.addEventListener) darkQ.addEventListener('change', () => dispatchEvent(new Event('themechange')));
  },
  current() { return root.dataset.theme || (darkQ.matches ? 'dark' : 'light'); },
  toggle() {
    root.dataset.theme = this.current() === 'dark' ? 'light' : 'dark';
    store.set('theme', root.dataset.theme);
    dispatchEvent(new Event('themechange'));
  }
};
theme.init();

const PRESENTER = params.has('presenter');
const FIT_Q = matchMedia('(hover: none) and (pointer: coarse), (max-width: 760px), (max-aspect-ratio: 4/5)');
const FIT_PARAM = params.get('fit');

/* ---------------- 数学排版（.m）：A′B + C → 斜体变量与下标 ---------------- */
function typeset(el) {
  if (el.dataset.typeset) return;
  el.dataset.typeset = '1';
  const walk = node => {
    for (const ch of Array.from(node.childNodes)) {
      if (ch.nodeType === 1) { if (!ch.classList.contains('raw')) walk(ch); continue; }
      if (ch.nodeType !== 3) continue;
      const frag = document.createDocumentFragment();
      const s = ch.nodeValue;
      for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (/[A-Z]/.test(c)) {
          const v = H('var', { text: c }, frag);
          let sub = '';
          if (s[i + 1] === '_') { i++; while (i + 1 < s.length && /[0-9a-z]/.test(s[i + 1])) sub += s[++i]; }
          else while (i + 1 < s.length && /[0-9]/.test(s[i + 1])) sub += s[++i];
          if (sub) v.insertAdjacentElement('afterend', H('sub', { text: sub }));
        } else if (c === '′' || c === "'") frag.appendChild(H('span', { class: 'pr', text: '′' }));
        else if ('=+⊕·≠∝→≤≥'.includes(c)) {
          frag.appendChild(H('span', { class: 'op', text: c }));
          if (c === '+' || c === '=') frag.appendChild(document.createTextNode('\u200b'));
        } else if (c !== ' ') frag.appendChild(document.createTextNode(c));
      }
      ch.replaceWith(frag);
    }
  };
  walk(el);
}

/* ---------------- RNL 原理图与网表（按需使用，未用时零影响） ---------------- */
function darkColour(c) {
  if (!/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(c)) return c;
  const hex = c.slice(1), full = hex.length <= 4 ? [...hex].map(x => x + x).join('') : hex;
  const rgb = [0, 2, 4].map(i => parseInt(full.slice(i, i + 2), 16) / 255);
  const l = (Math.min(...rgb) + Math.max(...rgb)) / 2;
  if (l >= .25) return c;
  const shift = 1 - 2 * l;
  return '#' + rgb.map(x => Math.round((x + shift) * 255).toString(16).padStart(2, '0')).join('') + full.slice(6);
}
function mountFigure(el) {
  const name = el.dataset.fig, figs = window.RNL_FIGS || {};
  if (!figs[name]) { el.innerHTML = `<div class="placeholder"><b>图 ${name}</b>先运行 assets/build.py 生成</div>`; return; }
  el.innerHTML = figs[name];
  const svg = $('svg', el);
  if (svg) { svg.removeAttribute('width'); svg.removeAttribute('height'); svg.setAttribute('preserveAspectRatio', 'xMidYMid meet'); }
  if (svg && el.closest('.ink-dark')) $$('[stroke], [fill]', svg).forEach(e => ['stroke', 'fill'].forEach(a => {
    const c = e.getAttribute(a);
    if (c) e.setAttribute(a, darkColour(c));
  }));
}
function figureStep(el, n) {
  if (!el.dataset.hl) return;
  let map = {};
  try { map = JSON.parse(el.dataset.hl); } catch (e) { console.warn('data-hl 不是 JSON', el); return; }
  const ids = map[n] || [];
  const hit = id => ids.some(x => id === x || id.startsWith(x + '::'));
  $$('g[data-id]', el).forEach(g => g.classList.toggle('hot', hit(g.dataset.id)));
  el.classList.toggle('dimmed', ids.length > 0);
}
const KEYWORD_CHAR = /[\p{L}\p{N}_-]/u, NAME_CHAR = /[\p{L}\p{N}_.\-/]/u;
const REF_CLASS = { '#': 'host', '&': 'net', '$': 'def', '%': 'local', '?': 'param' };
const SPECTRE_WORDS = new Set(['simulator', 'subckt', 'ends', 'inline', 'model', 'include', 'ahdl_include', 'parameters', 'global', 'section', 'endsection', 'library', 'endlibrary', 'statistics', 'real']);
const runOf = (t, i, to, re) => { while (i < to && re.test(t[i])) i++; return i; };
function hostClasses(t, cont) {
  const cls = new Array(t.length).fill('');
  const lead = t.length - t.trimStart().length;
  if (/^\s*(\*|\/\/)/.test(t)) return { cls: cls.fill('comment'), cont: false };
  let end = t.length, q = null;
  for (let k = 0; k < t.length; k++) {
    const c = t[k];
    if (q) { if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; continue; }
    if (c === ';' || (c === '/' && t[k + 1] === '/')) { end = k; break; }
  }
  cls.fill('comment', end);
  let k = lead, first = !cont;
  if (cont && t[k] === '+') k++;
  while (k < end) {
    if (/[\s(),\\]/.test(t[k])) { k++; continue; }
    const s = k;
    while (k < end && !/[\s(),\\]/.test(t[k])) k++;
    const w = t.slice(s, k), eq = w.indexOf('=');
    if (first) { cls.fill(w.startsWith('.') || SPECTRE_WORDS.has(w.toLowerCase()) ? 'directive' : 'inst', s, k); first = false; }
    else if (eq > 0) cls.fill('param', s, s + eq);
  }
  return { cls, cont: t.slice(0, end).trimEnd().endsWith('\\') };
}
function recordClasses(t, first, st) {
  const cls = new Array(t.length).fill('');
  let i = 0, after = '';
  while (i < t.length && /\s/.test(t[i])) i++;
  if (t.startsWith('//', i)) i += 2; else if (t[i] === '*') i++;
  while (i < t.length) {
    if (st.comment) {
      const e = t.indexOf('*/', i), end = e < 0 ? t.length : e + 2;
      cls.fill('comment', i, end); if (e >= 0) st.comment = false; i = end; continue;
    }
    const c = t[i], prev = after;
    after = '';
    if (t.startsWith('/*', i)) { st.comment = true; cls.fill('comment', i, i + 2); i += 2; continue; }
    if (c === '"') {
      let j = i + 1;
      while (j < t.length) { if (t[j] === '"') { if (t[j + 1] === '"') { j += 2; continue; } j++; break; } j++; }
      cls.fill('string', i, j); i = j; continue;
    }
    if (c === '@') { const j = runOf(t, i + 1, t.length, KEYWORD_CHAR); cls.fill('keyword', i, j); after = 'keyword'; i = j; continue; }
    if (c in REF_CLASS) {
      let j = i + 1;
      if (t[j] === '"') { j++; while (j < t.length && t[j++] !== '"'); } else j = runOf(t, j, t.length, NAME_CHAR);
      cls.fill(REF_CLASS[c], i, j);
      if (t[j] === ':') { const s = ++j; j = runOf(t, j, t.length, NAME_CHAR); cls.fill('net', s, j); }
      after = 'object'; i = j; continue;
    }
    if (c === ':' && prev === 'object') {
      const s = i + (t[i + 1] === ':' ? 2 : 1), j = runOf(t, s, t.length, NAME_CHAR);
      if (j > s) { cls.fill('net', s, j); after = 'object'; i = j; continue; }
    }
    if (c === '(') st.stack += prev === 'object' ? 'r' : prev === 'keyword' ? 'k' : 'p';
    else if (c === '{') { st.stack += 'b'; st.depth++; }
    else if (c === '[' || c === '<') st.stack += prev === 'object' ? 's' : 'a';
    else if (')}]>'.includes(c)) {
      if (c === '}') st.depth--;
      const kind = st.stack.at(-1);
      if (kind && ((c === ')' && 'rkp'.includes(kind)) || (c === '}' && kind === 'b') || ((c === ']' || c === '>') && 'sa'.includes(kind)))) {
        st.stack = st.stack.slice(0, -1);
        if ('pbs'.includes(kind)) after = 'object';
      }
    }
    if (/[0-9]/.test(c) || ((c === '-' || c === '.') && /[0-9]/.test(t[i + 1] || ''))) { i = runOf(t, i + 1, t.length, /[0-9.a-zA-Z]/); continue; }
    if (t.startsWith('=>', i)) { i += 2; continue; }
    const j = runOf(t, i, t.length, KEYWORD_CHAR);
    if (j > i) {
      let k = j;
      while (t[k] === ' ') k++;
      cls.fill(st.stack.endsWith('r') || (t[k] === '=' && t[k + 1] !== '>') ? 'param' : 'free', i, j);
      i = j; continue;
    }
    i++;
  }
  return cls;
}
function paintNet(t, cls) {
  let html = '', k = 0;
  while (k < t.length) {
    let j = k;
    while (j < t.length && cls[j] === cls[k]) j++;
    html += cls[k] ? `<span class="s-${cls[k]}">${esc(t.slice(k, j))}</span>` : esc(t.slice(k, j));
    k = j;
  }
  return html || ' ';
}
function highlightNet(text) {
  const lines = text.replace(/\r/g, '').replace(/\n+$/, '').split('\n');
  const st = { comment: false, stack: '', depth: 0, inRec: false };
  let cont = false;
  return lines.map(t => {
    const comment = /^\s*(\*|\/\/)/.test(t);
    if (comment && (st.inRec || /^\s*(\*|\/\/)\s?@RNL/.test(t))) {
      const first = !st.inRec;
      if (first) Object.assign(st, { comment: false, stack: '', depth: 0, inRec: true, opened: false });
      const cls = recordClasses(t, first, st);
      if (st.depth > 0) st.opened = true;
      if (st.depth <= 0 && (st.opened || /\}/.test(t))) st.inRec = false;
      return { rnl: true, html: paintNet(t, cls) };
    }
    st.inRec = false;
    const h = hostClasses(t, cont);
    cont = h.cont;
    return { rnl: false, html: paintNet(t, h.cls) };
  });
}
function mountNetlist(el) {
  const text = (window.RNL_SRC || {})[el.dataset.netlist];
  if (text == null) { el.textContent = `（没有 ${el.dataset.netlist}：先运行 assets/build.py）`; return; }
  const lines = highlightNet(text);
  const ranges = (el.dataset.lines || `1-${lines.length}`).split(',').map(r => {
    const [a, b] = r.split('-').map(x => x === '' ? lines.length : +x);
    return [a, b == null ? a : b];
  });
  const hot = el.dataset.hotLines ? JSON.parse(el.dataset.hotLines) : {};
  const out = [];
  ranges.forEach(([from, to], r) => {
    if (r) out.push(`<span class="ln fold">${esc(el.dataset.fold || '⋯')}</span>`);
    for (let n = from; n <= Math.min(to, lines.length); n++) {
      const h = Object.keys(hot).filter(s => hot[s].includes(n)).join(',');
      out.push(`<span class="ln${lines[n - 1].rnl ? ' rnl' : ''}"${h ? ` data-hot="${h}"` : ''}>${lines[n - 1].html}</span>`);
    }
  });
  el.classList.add('vw');
  el.innerHTML = out.join('');
}

/* ---------------- 日期：<span data-today></span> 写当天；
   <span data-today data-date="2026-11-27"></span> 写固定日期（公开副本用） ---------------- */
function mountToday(el) {
  const fixed = /^(\d{4})-(\d{2})-(\d{2})$/.exec(el.dataset.date || '');
  const [y, m, d] = fixed ? fixed.slice(1).map(Number)
    : (t => [t.getFullYear(), t.getMonth() + 1, t.getDate()])(new Date());
  el.textContent = `${y} 年 ${m} 月 ${d} 日`;
}

/* ---------------- 单文件 / 多章节结构自动识别 ---------------- */
const main = $('#deck') || document.body;
const manifest = window.DECK_MANIFEST || window.DL_MANIFEST || null;
const fileName = decodeURIComponent((location.pathname.split('/').pop() || 'index.html')) || 'index.html';
const pageNo = (main.dataset && main.dataset.chapter) || '';
const MULTI = Boolean((manifest && manifest.chapters && manifest.chapters.length > 0) || pageNo !== '');
const NO_NOTES = Boolean(main.dataset && 'noNotes' in main.dataset);
const NO_VERIFY = Boolean(main.dataset && 'noVerify' in main.dataset);
const NO_PDF = Boolean(main.dataset && 'noPdf' in main.dataset);

const sections = [];   // 单文件模式：{no, title, scenes: []}
let chapters = MULTI && manifest && manifest.chapters ? manifest.chapters.slice() : [];
let chIndex = MULTI ? chapters.findIndex(c => (pageNo && c.no === pageNo) || c.file === fileName) : -1;
if (MULTI && chIndex < 0) {
  chapters.push({ no: pageNo || '00', file: fileName, title: (main.dataset && main.dataset.chapterTitle) || document.title, scenes: [] });
  chIndex = chapters.length - 1;
}
const chapter = MULTI
  ? Object.assign({}, chapters[chIndex], { title: (main.dataset && main.dataset.chapterTitle) || chapters[chIndex].title })
  : { no: '', file: fileName, title: document.title, scenes: [] };

const pageLabel = (no, i) => `${no || '00'}-${String(i + 1).padStart(2, '0')}`;

/* 跨章跳转时保留 review / fit / motion 等查询参数 */
function withQuery(url) {
  const keep = ['review', 'fit', 'motion'];
  const q = new URLSearchParams();
  keep.forEach(k => { if (params.has(k)) q.set(k, params.get(k)); });
  const qs = q.toString();
  if (!qs) return url;
  const [base, hash] = url.split('#');
  const sep = base.includes('?') ? '&' : '?';
  return base + sep + qs + (hash != null ? '#' + hash : '');
}
function goto(url) {
  const target = withQuery(url);
  document.body.classList.add('leaving');
  setTimeout(() => { location.href = target; }, reduced ? 0 : 200);
}

/* ---------------- 场景模板 ---------------- */
const ICON_PDF = '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M12 11v6M9.5 14.5 12 17l2.5-2.5"/></svg>';
function chapterWavePath(seed) {
  const r = rng(seed * 97 + 13);
  let bits = '';
  for (let k = 0; k < 28; k++) bits += r() < .5 ? '0' : '1';
  let d = 'M0,150', y = 150;
  const w = 1600 / bits.length;
  [...bits].forEach((b, k) => {
    const ny = b === '1' ? 50 : 150;
    if (ny !== y) { d += ` L${(k * w).toFixed(1)},${ny}`; y = ny; }
    d += ` L${((k + 1) * w).toFixed(1)},${y}`;
  });
  return d;
}
function template(sec, i, all) {
  if (sec.dataset.templated) return;
  sec.dataset.templated = '1';
  const notes = $(':scope > aside.notes', sec);
  const bleeds = Array.from(sec.childNodes).filter(k => k.nodeType === 1 && k.classList.contains('bleed'));
  const kids = Array.from(sec.childNodes).filter(k => k !== notes && !(k.nodeType === 1 && k.classList.contains('bleed')));
  const stage = H('div', { class: 'stage' });
  let bg = null;
  const ensureBg = () => bg || (bg = H('div', { class: 'scene-bg', 'aria-hidden': 'true' }));
  bleeds.forEach(b => ensureBg().appendChild(b));
  const isScrolly = sec.classList.contains('scrolly');
  if (isScrolly && sec.dataset.stages) sec.style.setProperty('--stages', sec.dataset.stages);
  let riseIdx = 0;
  const rise = el => { if (!el || el.hasAttribute('data-step') || sec.classList.contains('norise')) return; el.classList.add('rise'); el.style.setProperty('--i', riseIdx++); };
  const riseKids = box => $$(':scope > *', box).forEach(el => {
    if (el.classList.contains('stagger')) $$(':scope > *', el).forEach(rise); else rise(el);
  });

  if (sec.classList.contains('chapter')) {
    const wave = S('svg', { class: 'ch-wave', viewBox: '0 0 1600 200', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
    S('path', { d: chapterWavePath(parseInt(chapter.no, 10) || 1) }, wave);
    ensureBg().appendChild(wave);
    rise(H('div', { class: 'ch-no', text: chapter.no || pad2(i + 1) }, stage));
    rise(H('h2', { class: 'ch-title', text: sec.dataset.title || chapter.title }, stage));
    if (sec.dataset.sub) rise(H('p', { class: 'ch-sub', html: sec.dataset.sub }, stage));
    const toc = H('ul', { class: 'ch-toc' }, stage);
    all.filter(s => s !== sec && !s.classList.contains('chapter') && !s.classList.contains('recap') && !s.classList.contains('notoc'))
      .forEach(s => { const li = H('li', {}, toc); H('a', { href: '#' + s.id, text: s.dataset.title || '' }, li); });
    rise(toc);
    if (!NO_PDF && MULTI) {
      const a = H('a', { class: 'pdf-dl', href: `pdf/${fileName.replace(/\.html$/, '')}.pdf`, download: `${chapter.no} ${chapter.title}.pdf`, html: ICON_PDF + '<span>下载本章 PDF</span>' }, stage);
      rise(a);
    }
    kids.forEach(k => stage.appendChild(k));
  } else if (sec.classList.contains('raw') || sec.classList.contains('statement')) {
    kids.forEach(k => stage.appendChild(k));
    riseKids(stage);
  } else {
    const s = sections.find(x => x.no === sec.dataset.sec);
    const head = H('header', { class: 'scene-head' }, stage);
    const kicker = sec.dataset.kicker || (MULTI
      ? (chapter.no && chapter.no !== '00' ? `${chapter.no} · ${chapter.title}` : '')
      : (s ? `${pad2(s.no)} · ${s.title}` : ''));
    const title = sec.dataset.heading || sec.dataset.title || '';
    const lede = sec.dataset.lede;
    const sideLede = sec.hasAttribute('data-lede-side');
    let target = head;
    if (sideLede) { head.classList.add('row'); target = H('div', { class: 'head-main' }, head); }
    if (kicker) rise(H('p', { class: 'kicker', text: kicker }, target));
    rise(H('h2', { class: 'title', html: title }, target));
    if (lede) rise(H('p', { class: 'lede', html: lede }, head));
    const body = H('div', { class: 'body' }, stage);
    kids.forEach(k => body.appendChild(k));
    riseKids(body);
    if (sec.classList.contains('recap') && MULTI) {
      const next = chapters[chIndex + 1];
      if (next) {
        const a = H('a', { class: 'next-chapter', href: next.file, 'data-goto': next.file }, body);
        H('span', { text: `下一章 ${next.no}` }, a);
        H('b', { text: next.title + ' →' }, a);
        rise(a);
      }
    }
  }

  if (!NO_VERIFY) {
    const nv = $$('.verify', sec).length;
    if (nv) H('span', { class: 'verify-badge', text: `待核实 ${nv}`, title: '这一页有待核实的事实（D 键隐藏标记）' }, sec);
  }
  const pgHtml = (MULTI && !sec.dataset.beat)
    ? pageLabel(chapter.no, i)
    : `<b>${i + 1}</b> / ${all.length}${sec.dataset.beat ? ` · ${sec.dataset.beat}` : ''}`;
  H('div', { class: 'pgno', 'aria-hidden': 'true', html: pgHtml }, sec);
  if (isScrolly) {
    const pin = H('div', { class: 'pin' });
    if (bg) pin.appendChild(bg);
    pin.appendChild(stage);
    sec.insertBefore(pin, notes || null);
  } else {
    if (bg) sec.insertBefore(bg, notes || null);
    sec.insertBefore(stage, notes || null);
  }
}

/* ---------------- 交叉引用（a.xref） ---------------- */
function xrefs(secs) {
  $$('a.xref').forEach(a => {
    if (a.textContent.trim()) return;
    const m = (a.getAttribute('href') || '').match(/^([^#]*)#(.+)$/);
    if (!m) return;
    const targetId = decodeURIComponent(m[2]);
    if (MULTI) {
      const k = m[1] ? chapters.findIndex(c => c.file === m[1]) : chIndex;
      if (k < 0) return;
      const list = k === chIndex ? secs.map(s => ({ id: s.id, title: s.dataset.title || '' })) : (chapters[k].scenes || []);
      const i = list.findIndex(s => s.id === targetId);
      if (i < 0) return;
      const no = pageLabel(chapters[k].no, i);
      if (a.hasAttribute('data-short')) { a.textContent = no; return; }
      H('b', { text: no }, a);
      a.appendChild(document.createTextNode(' ' + list[i].title));
    } else {
      const i = secs.findIndex(s => s.id === targetId);
      if (i < 0) return;
      const no = secs[i].dataset.beat || String(i + 1);
      if (a.hasAttribute('data-short')) { a.textContent = no; return; }
      H('b', { text: no }, a);
      a.appendChild(document.createTextNode(' ' + (secs[i].dataset.title || '')));
    }
  });
}

/* ---------------- 组件注册 ---------------- */
const widgets = {};
function widget(name, fn) { widgets[name] = fn; }

/* ---------------- 导航引擎 ---------------- */
const deck = {
  scenes: [], cur: -1, anim: 0, targetY: null, ticking: false,
  init() {
    const secs = $$(':scope > .scene', main);
    if (!MULTI) {
      secs.forEach(el => {
        const no = el.dataset.sec;
        if (no == null) return;
        let s = sections.find(x => x.no === no);
        if (!s) { s = { no, title: el.dataset.secTitle || '', scenes: [] }; sections.push(s); }
        if (el.dataset.secTitle) s.title = el.dataset.secTitle;
      });
    }
    secs.forEach((s, i) => template(s, i, secs));
    xrefs(secs);
    $$('[data-fig]', main).forEach(mountFigure);
    $$('[data-netlist]', main).forEach(mountNetlist);
    $$('[data-today]', main).forEach(mountToday);
    $$('.m').forEach(el => { if (!el.parentElement.closest('.m')) typeset(el); });

    this.scenes = secs.map((el, i) => {
      const steps = $$('[data-step]', el), reveals = $$('[data-reveal]', el),
        hots = $$('[data-hot]', el), offs = $$('[data-off]', el), figs = $$('[data-hl]', el);
      const maxStep = Math.max(
        +(el.dataset.steps || 0),
        ...steps.map(e => +e.dataset.step),
        ...reveals.map(e => +e.dataset.reveal),
        ...hots.map(e => Math.max(...stepSet(e.dataset.hot))),
        ...offs.map(e => +e.dataset.off),
        ...figs.map(e => { try { return Math.max(0, ...Object.keys(JSON.parse(e.dataset.hl)).map(Number)); } catch (x) { return 0; } }),
        0
      );
      const sc = {
        el, i, id: el.id, title: el.dataset.title || '',
        beat: el.dataset.beat || (MULTI ? pageLabel(chapter.no, i) : ''),
        sec: el.dataset.sec,
        scrolly: el.classList.contains('scrolly'), stages: +(el.dataset.stages || 1), stageIdx: 0,
        step: 0, maxStep, steps, reveals, hots, offs, figs,
        stage: $('.stage', el), notes: NO_NOTES ? null : $(':scope > aside.notes', el), handlers: {}
      };
      if (!MULTI) {
        const s = sections.find(x => x.no === sc.sec);
        if (s) s.scenes.push(sc);
      }
      return sc;
    });

    collect();
    /* 章节页底部的数字波形：进入时描画 */
    for (const s of this.scenes) {
      const p = s.el.classList.contains('chapter') && $('.ch-wave path', s.el);
      if (!p) continue;
      const len = p.getTotalLength();
      p.style.strokeDasharray = len; p.style.strokeDashoffset = len;
      (s.handlers.enter = s.handlers.enter || []).push(() => {
        p.style.transition = reduced ? 'none' : 'stroke-dashoffset 1.8s cubic-bezier(.65,0,.35,1) .2s';
        p.style.strokeDashoffset = 0;
      });
      (s.handlers.leave = s.handlers.leave || []).push(() => { p.style.transition = 'none'; p.style.strokeDashoffset = len; });
    }

    for (const s of this.scenes) {
      for (const el of [s.el, ...$$('[data-widget]', s.el)].filter(e => e.dataset.widget)) {
        for (const name of el.dataset.widget.split(/\s+/)) {
          const fn = widgets[name];
          if (!fn) { console.warn('未注册的组件：' + name); continue; }
          try { fn(el, this.ctx(s, el)); } catch (err) { console.error('组件 ' + name + ' 初始化失败', err); }
        }
      }
      this.paint(s);
    }
    if (PRESENTER) return;

    const byStage = el => this.scenes.find(x => x.stage === el);
    const ioIn = new IntersectionObserver(es => es.forEach(en => {
      const s = byStage(en.target);
      if (s && en.isIntersecting && !s.el.classList.contains('seen')) { s.el.classList.add('seen'); this.emit(s, 'enter'); }
    }), { rootMargin: '-18% 0px -18% 0px' });
    const ioOut = new IntersectionObserver(es => es.forEach(en => {
      const s = byStage(en.target);
      if (s && !en.isIntersecting && s.el.classList.contains('seen')) { s.el.classList.remove('seen'); this.emit(s, 'leave'); }
    }));
    this.scenes.forEach(s => { ioIn.observe(s.stage); ioOut.observe(s.stage); });
    addEventListener('scroll', () => this.onScroll(), { passive: true });
    addEventListener('resize', () => this.onScroll());
    const stop = () => { if (this.anim) { cancelAnimationFrame(this.anim); this.anim = 0; this.targetY = null; } };
    addEventListener('wheel', stop, { passive: true });
    addEventListener('touchstart', stop, { passive: true });
    this.applyHash();
    this.frame();
  },
  ctx(s, el) {
    const deck = this;
    return {
      scene: s, el, data: el.dataset,
      on(evt, fn) { (s.handlers[evt] = s.handlers[evt] || []).push(fn); return this; },
      get step() { return s.step; },
      reveal(n) { if (s.step < n) deck.setStep(s, n); },
      get visible() { return s.el.classList.contains('seen'); }
    };
  },
  emit(s, evt, ...args) { (s.handlers[evt] || []).forEach(fn => { try { fn(...args); } catch (err) { console.error(err); } }); },
  applyHash() {
    const h = decodeURIComponent(location.hash.slice(1));
    if (!h) return;
    if (h === '__end') {
      const s = this.scenes[this.scenes.length - 1];
      if (!s) return;
      if (s.scrolly) {
        if (fit.on) { window.scrollTo(0, this.top(s)); this.setStage(s, s.stages - 1); }
        else { const a = this.anchors(s); window.scrollTo(0, a[a.length - 1]); }
      } else { window.scrollTo(0, this.top(s)); this.setStep(s, s.maxStep); }
      return;
    }
    const [id, st] = h.split('@');
    const s = this.scenes.find(x => x.id === id);
    if (s) { window.scrollTo(0, this.top(s)); if (st) this.setStep(s, +st); }
  },
  top(s) { return s.el.getBoundingClientRect().top + scrollY; },
  y() { return this.targetY != null ? this.targetY : scrollY; },
  current() {
    if (PRESENTER) return this.scenes[this.cur] || this.scenes[0];
    const probe = this.y() + innerHeight * .5;
    let c = this.scenes[0];
    for (const s of this.scenes) { if (this.top(s) <= probe + 1) c = s; else break; }
    return c;
  },
  anchors(s) {
    const t = this.top(s), span = Math.max(0, s.el.offsetHeight - innerHeight);
    return Array.from({ length: s.stages }, (_, k) => t + (s.stages > 1 ? span * k / (s.stages - 1) : 0));
  },
  setStage(s, idx) {
    s.stageIdx = clamp(idx, 0, Math.max(0, s.stages - 1));
    const p = s.stages > 1 ? s.stageIdx / (s.stages - 1) : 1;
    this.emit(s, 'progress', p);
    chrome.update();
  },
  scrollTo(y) {
    y = clamp(Math.round(y), 0, Math.max(0, document.documentElement.scrollHeight - innerHeight));
    const y0 = scrollY, dy = y - y0;
    cancelAnimationFrame(this.anim); this.anim = 0;
    if (Math.abs(dy) < 2) { this.targetY = null; return; }
    if (reduced || fit.on) { window.scrollTo(0, y); this.targetY = null; return; }
    this.targetY = y;
    const dur = clamp(380 + Math.abs(dy) * .3, 520, 1000), t0 = performance.now();
    const tick = now => {
      const t = clamp((now - t0) / dur, 0, 1);
      window.scrollTo(0, y0 + dy * easeIO(t));
      if (t < 1) this.anim = requestAnimationFrame(tick); else { this.anim = 0; this.targetY = null; }
    };
    this.anim = requestAnimationFrame(tick);
  },
  next() {
    const s = this.current();
    if (!s) return;
    const y = this.y();
    if (s.scrolly) {
      if (fit.on) return s.stageIdx < s.stages - 1 ? this.setStage(s, s.stageIdx + 1) : this.goScene(s.i + 1);
      const n = this.anchors(s).find(a => a > y + 6);
      return n !== undefined ? this.scrollTo(n) : this.goScene(s.i + 1);
    }
    const t = this.top(s);
    if (s.step < s.maxStep) {
      if (Math.abs(y - t) > 8) this.scrollTo(t);
      return this.setStep(s, s.step + 1);
    }
    this.goScene(s.i + 1);
  },
  prev() {
    const s = this.current();
    if (!s) return;
    const y = this.y();
    if (s.scrolly) {
      if (fit.on) return s.stageIdx > 0 ? this.setStage(s, s.stageIdx - 1) : this.goScene(s.i - 1, true);
      const p = this.anchors(s).reverse().find(a => a < y - 6);
      return p !== undefined ? this.scrollTo(p) : this.goScene(s.i - 1, true);
    }
    const t = this.top(s);
    if (y > t + 8) return this.scrollTo(t);
    if (s.step > 0) return this.setStep(s, s.step - 1);
    this.goScene(s.i - 1, true);
  },
  goScene(i, toEnd) {
    if (i >= this.scenes.length) {
      if (MULTI) { const n = chapters[chIndex + 1]; if (n) goto(n.file); }
      return;
    }
    if (i < 0) {
      if (MULTI) { const p = chapters[chIndex - 1]; if (p) goto(p.file + '#__end'); }
      return;
    }
    const s = this.scenes[i];
    if (s.scrolly && toEnd) {
      if (fit.on) { this.scrollTo(this.top(s)); this.setStage(s, s.stages - 1); return; }
      const a = this.anchors(s);
      return this.scrollTo(a[a.length - 1]);
    }
    this.scrollTo(this.top(s));
    if (toEnd) this.setStep(s, s.maxStep);
  },
  goId(id) { const s = this.scenes.find(x => x.id === id); if (s) this.goScene(s.i); },
  paint(s) {
    for (const e of s.steps) e.classList.toggle('shown', +e.dataset.step <= s.step);
    for (const e of s.reveals) e.classList.toggle('revealed', +e.dataset.reveal <= s.step);
    for (const e of s.hots) e.classList.toggle('hot', stepSet(e.dataset.hot).has(s.step));
    for (const e of s.offs) e.classList.toggle('off', s.step >= +e.dataset.off);
    for (const e of s.figs) figureStep(e, s.step);
    s.el.dataset.at = s.step;
  },
  setStep(s, n) {
    const prev = s.step;
    s.step = clamp(n, 0, s.maxStep);
    this.paint(s);
    if (prev !== s.step) this.emit(s, 'step', s.step, prev);
    chrome.update();
  },
  reveal(s, n) { if (s.step < n) this.setStep(s, n); },
  onScroll() {
    if (this.ticking) return;
    this.ticking = true;
    requestAnimationFrame(() => { this.ticking = false; this.frame(); });
  },
  frame() {
    const vh = innerHeight;
    for (const s of this.scenes) {
      const r = s.el.getBoundingClientRect();
      if (r.bottom < -vh * .5 || r.top > vh * 1.5) continue;
      if (s.scrolly && !fit.on) {
        const span = Math.max(1, s.el.offsetHeight - vh);
        this.emit(s, 'progress', clamp(-r.top / span, 0, 1));
        s.el.style.setProperty('--exit', clamp((-r.top - span) / vh, 0, 1).toFixed(3));
      } else {
        s.el.style.setProperty('--exit', clamp(-r.top / vh, 0, 1).toFixed(3));
        this.emit(s, 'scroll', r, vh);
      }
    }
    const c = this.current();
    if (c && c.i !== this.cur) {
      this.cur = c.i;
      try { history.replaceState(null, '', '#' + c.id); } catch (e) { /* sandboxed */ }
    }
    chrome.update();
  }
};

/* ---------------- 附录：汇总 [核实] 与待补素材 ---------------- */
function collect() {
  $$('[data-collect]', main).forEach(list => {
    list.innerHTML = '';
    const kind = list.dataset.collect;
    for (const sec of $$(':scope > .scene', main)) {
      const beat = sec.dataset.beat || '';
      const items = kind === 'verify' ? $$('.verify', sec) : $$('.placeholder b', sec);
      items.forEach(it => {
        const li = H('li', {}, list);
        H('i', { text: beat }, li);
        H('span', { text: it.textContent.trim() }, li);
      });
    }
  });
}

/* ---------------- 导航条、控制条、备注、快捷键 ---------------- */
const ICON = {
  prev: '<svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>',
  menu: '<svg viewBox="0 0 24 24"><path d="M5 7h14M5 12h14M5 17h9"/></svg>',
  theme: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/></svg>',
  full: '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
  notes: '<svg viewBox="0 0 24 24"><path d="M5 4h14v16H5z"/><path d="M8 9h8M8 13h8M8 17h5"/></svg>',
  pres: '<svg viewBox="0 0 24 24"><path d="M3 5h18v11H3z"/><path d="M12 16v4M8 20h8"/></svg>',
  rotate: '<svg viewBox="0 0 24 24"><rect x="8" y="3" width="9" height="16" rx="2"/><path d="M3 13a8 8 0 0 0 6 8M5 21h4v-4"/></svg>',
  pdf: ICON_PDF,
  download: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 19h14"/></svg>'
};

const chrome = {
  built: false, menuFor: null, idleT: 0, presenterWin: null, ghostTap: 0,
  build() {
    H('div', { class: 'graticule', 'aria-hidden': 'true' }, document.body);
    const rail = H('nav', { class: 'rail', id: 'rail', 'aria-label': '章节导航' }, document.body);
    if (MULTI) {
      chapters.forEach((c, k) => {
        if (k) H('span', { class: 'link' }, rail);
        const b = H('button', { type: 'button', class: 'chip' + (k === chIndex ? ' cur' : ''), 'data-label': `${c.no} ${c.title}`, 'aria-label': `第 ${c.no} 章 ${c.title}`, text: c.no }, rail);
        b.addEventListener('click', e => { e.stopPropagation(); this.toggleMenu(k); });
        c.chip = b;
        if (k === chIndex) { this.prog = H('span', { class: 'prog' }, rail); H('i', {}, this.prog); }
      });
    } else {
      sections.forEach((s, k) => {
        if (k) H('span', { class: 'link' }, rail);
        const b = H('button', { type: 'button', class: 'chip', 'data-label': `${s.no} ${s.title}`, 'aria-label': `第 ${s.no} 节 ${s.title}`, text: s.no }, rail);
        b.addEventListener('click', e => { e.stopPropagation(); this.toggleMenu(s.no); });
        s.chip = b;
      });
    }

    this.menu = H('div', { class: 'navmenu', id: 'navmenu', hidden: '', role: 'dialog', 'aria-label': '页面列表' }, document.body);
    this.menu.addEventListener('click', e => e.stopPropagation());
    document.addEventListener('click', () => this.toggleMenu(null, false));

    const dock = this.dock = H('div', { class: 'dock', id: 'dock' }, document.body);
    const btn = (label, html, fn) => {
      const b = H('button', { type: 'button', 'aria-label': label, title: label, html }, dock);
      b.addEventListener('click', e => { e.stopPropagation(); if (performance.now() < this.ghostTap) return; fn(); });
      return b;
    };
    this.bPrev = btn('上一步', ICON.prev, () => deck.prev());
    this.beats = H('span', { class: 'beats', 'aria-hidden': 'true' }, dock);
    this.bNext = btn('下一步', ICON.next, () => deck.next());
    H('span', { class: 'sep' }, dock);
    btn('页面列表（M）', ICON.menu, () => this.toggleMenu(MULTI ? chIndex : this.curSec()));
    this.bRot = btn('横过来看 / 转回去', ICON.rotate, () => fit.setRot(!fit.rot));
    this.bNotes = btn('演讲备注（N）', ICON.notes, () => this.toggleNotes());
    this.bPres = btn('讲者视图（S）', ICON.pres, () => this.openPresenter());
    this.bPres.classList.add('desk-only');
    this.bDraft = btn('草稿标记（D）', '核', () => this.toggleDraft());
    btn('切换明暗（T）', ICON.theme, () => theme.toggle()).classList.add('desk-only');
    btn('导出本页 PDF（P）', ICON.pdf, () => printPage()).classList.add('desk-only');
    this.bFull = btn('全屏（F）', ICON.full, () => this.fullscreen());
    btn('快捷键（?）', '?', () => this.toggleHelp()).classList.add('desk-only');

    /* 没有备注或核验项（或显式关闭）时自动隐藏按钮 */
    this.hasNotes = !NO_NOTES && deck.scenes.some(s => s.notes);
    this.hasVerify = !NO_VERIFY && Boolean($('.verify', document));
    this.bNotes.hidden = !this.hasNotes;
    this.bPres.hidden = NO_NOTES || Boolean(main.dataset && 'noPresenter' in main.dataset) || (!this.hasNotes && MULTI);
    this.bDraft.hidden = !this.hasVerify;

    /* 离线包：网页端（非 file://）且存在 offline-package meta 时显示下载按钮 */
    const pkg = $('meta[name="offline-package"]', document);
    if (pkg && location.protocol !== 'file:') {
      H('span', { class: 'sep' }, dock);
      H('a', { class: 'dl', href: pkg.content, download: '', title: '下载离线版（zip，解压后用 Chrome 或 Edge 打开 index.html）', 'aria-label': '下载离线版', html: ICON.download + '<span>离线版</span>' }, dock);
    }

    this.notesPanel = H('div', { class: 'notes-panel', hidden: '' }, document.body);
    this.black = H('div', { class: 'blackout', hidden: '' }, document.body);
    this.black.addEventListener('click', () => this.toggleBlack());
    this.help = H('div', { class: 'help', hidden: '' }, document.body);
    this.help.innerHTML = `<div class="card" role="dialog" aria-label="快捷键"><h3>快捷键</h3><dl>
      <dt><kbd>→</kbd><kbd>↓</kbd><kbd>空格</kbd><kbd>PgDn</kbd></dt><dd>下一步（揭示下一项，或进入下一页）</dd>
      <dt><kbd>←</kbd><kbd>↑</kbd><kbd>PgUp</kbd></dt><dd>上一步</dd>
      <dt><kbd>Home</kbd><kbd>End</kbd></dt><dd>${MULTI ? '本章开头 / 本章结尾' : '第一页 / 最后一页'}</dd>
      <dt><kbd>M</kbd></dt><dd>打开页面列表</dd>
      ${this.hasNotes ? '<dt><kbd>N</kbd></dt><dd>演讲备注（旁白、备注、待核实）</dd>' : ''}
      ${!this.bPres.hidden ? '<dt><kbd>S</kbd></dt><dd>讲者视图：另开一个窗口，跟随翻页</dd>' : ''}
      ${this.hasVerify ? '<dt><kbd>D</kbd></dt><dd>草稿标记：显示 / 隐藏“待核实”标记</dd>' : ''}
      <dt><kbd>F</kbd></dt><dd>全屏</dd>
      <dt><kbd>T</kbd></dt><dd>切换明暗主题</dd>
      <dt><kbd>P</kbd></dt><dd>导出本页 PDF（打印对话框中选“另存为 PDF”）</dd>
      <dt><kbd>B</kbd><kbd>.</kbd></dt><dd>黑屏 / 恢复</dd></dl>
      <p>翻页笔的 PgUp / PgDn 可直接翻页；网址加 <code>?review</code> 可开启审稿批注模式。</p></div>`;
    this.help.addEventListener('click', e => { if (e.target === this.help) this.toggleHelp(false); });

    document.addEventListener('click', e => {
      const a = e.target.closest('a[href]');
      if (!a || a.target === '_blank' || a.hasAttribute('download') || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const href = a.getAttribute('href');
      if (href.startsWith('#')) {
        const s = deck.scenes.find(x => x.id === href.slice(1));
        if (s) { e.preventDefault(); deck.goScene(s.i); }
      } else if (MULTI && !/^[a-z]+:/i.test(href) && /\.html(\?[^#]*)?(#.*)?$/.test(href)) {
        e.preventDefault();
        goto(href);
      }
    });

    if (this.hasVerify && store.get('draft', true)) document.body.classList.add('draft');
    if (this.hasNotes && store.get('notes', false)) this.notesPanel.hidden = false;
    this.keys();
    addEventListener('mousemove', () => this.wake(), { passive: true });
    addEventListener('touchstart', () => {
      if (getComputedStyle(this.dock).pointerEvents === 'none') this.ghostTap = performance.now() + 700;
      this.wake(4000);
    }, { passive: true });
    addEventListener('pointerup', e => {
      const t = e.target.closest && e.target.closest('button, input[type="range"]');
      if (t && t.closest('.scene')) setTimeout(() => t.blur(), 0);
    });
    this.updateFit();
    addEventListener('message', e => {
      const m = e.data || {};
      if (m.type === 'nav') { if (m.dir > 0) deck.next(); else if (m.dir < 0) deck.prev(); else if (m.goto) deck.goId(m.goto); }
      if (m.type === 'hello') this.sync();
    });
    this.built = true;
    this.wake();
  },
  curSec() { const s = deck.scenes[deck.cur]; return s ? s.sec : (sections[0] && sections[0].no); },
  scenesOfChapter(k) {
    if (k === chIndex) return deck.scenes.map(s => ({ id: s.id, title: s.title }));
    return (chapters[k] && chapters[k].scenes) || [];
  },
  toggleMenu(key, force) {
    const open = force != null ? force : !(this.menuFor === key && !this.menu.hidden);
    if (MULTI) chapters.forEach(c => c.chip && c.chip.classList.remove('open'));
    else sections.forEach(s => s.chip && s.chip.classList.remove('open'));
    if (!open || key == null || (MULTI && (key < 0 || !chapters[key]))) {
      this.menu.hidden = true; this.menuFor = null; return;
    }

    const curId = deck.scenes[deck.cur] ? deck.scenes[deck.cur].id : '';
    this.menu.innerHTML = '';

    if (MULTI) {
      const c = chapters[key];
      this.menuFor = key;
      if (c.chip) c.chip.classList.add('open');
      const head = H('header', {}, this.menu);
      const hm = H('div', {}, head);
      H('span', { text: c.no === '00' ? '开始' : `第 ${c.no} 章` }, hm);
      H('b', { text: c.title }, hm);
      const x = H('button', { type: 'button', 'aria-label': '关闭', text: '✕' }, head);
      x.addEventListener('click', () => this.toggleMenu(null, false));
      const secs = H('div', { class: 'secs' }, this.menu);
      chapters.forEach((t, idx) => {
        const b = H('button', { type: 'button', class: [idx === key && 'open', idx === chIndex && 'cur'].filter(Boolean).join(' '), 'aria-label': `第 ${t.no} 章 ${t.title}`, text: t.no }, secs);
        b.addEventListener('click', () => this.toggleMenu(idx, true));
      });
      const ol = H('ol', {}, this.menu);
      this.scenesOfChapter(key).forEach((it, j) => {
        const a = H('a', { href: key === chIndex ? '#' + it.id : c.file + '#' + it.id, class: key === chIndex && it.id === curId ? 'cur' : null }, H('li', {}, ol));
        H('i', { text: pageLabel(c.no, j) }, a);
        H('span', { text: it.title }, a);
        a.addEventListener('click', e => {
          e.preventDefault(); e.stopPropagation();
          this.toggleMenu(null, false);
          if (key === chIndex) deck.goId(it.id); else goto(c.file + '#' + it.id);
        });
      });
    } else {
      const s = sections.find(x => x.no === key);
      if (!s) { this.menu.hidden = true; this.menuFor = null; return; }
      this.menuFor = key;
      if (s.chip) s.chip.classList.add('open');
      const head = H('header', {}, this.menu);
      const hm = H('div', {}, head);
      H('span', { text: `第 ${s.no} 节` }, hm);
      H('b', { text: s.title }, hm);
      const x = H('button', { type: 'button', 'aria-label': '关闭', text: '✕' }, head);
      x.addEventListener('click', () => this.toggleMenu(null, false));
      const secs = H('div', { class: 'secs' }, this.menu), cs = this.curSec();
      sections.forEach(t => {
        const b = H('button', { type: 'button', class: [t.no === s.no && 'open', t.no === cs && 'cur'].filter(Boolean).join(' '), 'aria-label': `第 ${t.no} 节 ${t.title}`, text: t.no }, secs);
        b.addEventListener('click', () => this.toggleMenu(t.no, true));
      });
      const ol = H('ol', {}, this.menu);
      s.scenes.forEach(sc => {
        const a = H('a', { href: '#' + sc.id, class: sc.id === curId ? 'cur' : null }, H('li', {}, ol));
        H('i', { text: `${sc.i + 1}${sc.beat ? ' · ' + sc.beat : ''}` }, a);
        H('span', { text: sc.title }, a);
        a.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); this.toggleMenu(null, false); deck.goId(sc.id); });
      });
    }
    this.menu.hidden = false;
    const cur = $('a.cur', this.menu);
    if (cur) cur.scrollIntoView({ block: 'center' });
  },
  update() {
    if (!this.built) return;
    const s = deck.scenes[deck.cur];
    if (!s) return;
    let n = 0, on = 0;
    if (s.scrolly) {
      if (fit.on) { n = s.stages; on = s.stageIdx + 1; }
      else {
        const a = deck.anchors(s), y = scrollY;
        n = a.length;
        on = 1 + a.reduce((best, v, k) => Math.abs(v - y) < Math.abs(a[best] - y) ? k : best, 0);
      }
    } else { n = s.maxStep; on = s.step; }
    if (this.beats.childElementCount !== n) { this.beats.innerHTML = ''; for (let k = 0; k < n; k++) H('i', {}, this.beats); }
    Array.from(this.beats.children).forEach((d, k) => { d.classList.toggle('on', k < on); d.classList.toggle('now', k === on - 1); });
    const first = s.i === 0 && s.step === 0 && (!s.scrolly || !fit.on || s.stageIdx === 0) && (!MULTI || !chapters[chIndex - 1]);
    const last = s.i === deck.scenes.length - 1 && s.step >= s.maxStep && (!s.scrolly || !fit.on || s.stageIdx >= s.stages - 1) && (!MULTI || !chapters[chIndex + 1]);
    this.bPrev.disabled = first;
    this.bNext.disabled = last;
    if (MULTI) {
      if (this.prog) this.prog.style.setProperty('--p', deck.scenes.length > 1 ? (s.i / (deck.scenes.length - 1)).toFixed(3) : 1);
      if (!this.menu.hidden && this.menuFor === chIndex) {
        $$('a', this.menu).forEach(a => a.classList.toggle('cur', a.getAttribute('href') === '#' + s.id));
      }
    } else {
      sections.forEach(x => x.chip && x.chip.classList.toggle('cur', x.no === s.sec));
    }
    this.bNotes.classList.toggle('on', !this.notesPanel.hidden);
    this.bDraft.classList.toggle('on', document.body.classList.contains('draft'));
    if (!this.notesPanel.hidden) this.renderNotes(this.notesPanel, s);
    this.sync();
  },
  renderNotes(box, s) {
    if (box.dataset.for === s.id) return;
    box.dataset.for = s.id;
    box.innerHTML = '';
    H('h4', { text: `${s.beat}  ${s.title}` }, box);
    return H('div', { class: 'notes-body', html: s.notes ? s.notes.innerHTML : '<p class="muted">（这一页没有备注）</p>' }, box);
  },
  toggleNotes() { if (!this.hasNotes) return; this.notesPanel.hidden = !this.notesPanel.hidden; this.notesPanel.dataset.for = ''; store.set('notes', !this.notesPanel.hidden); this.update(); },
  toggleDraft() { if (!this.hasVerify) return; const on = document.body.classList.toggle('draft'); store.set('draft', on); this.update(); },
  openPresenter() {
    if (this.bPres.hidden) return;
    const u = new URL(location.href); u.search = '?presenter'; u.hash = '';
    this.presenterWin = window.open(u.href, 'slides-presenter', 'width=1100,height=720');
    setTimeout(() => this.sync(), 600);
  },
  sync() {
    const w = this.presenterWin, s = deck.scenes[deck.cur];
    if (!w || w.closed || !s) return;
    try { w.postMessage({ type: 'state', idx: s.i, step: s.step }, '*'); } catch (e) { /* closed */ }
  },
  fullscreen() {
    try { if (document.fullscreenElement) document.exitFullscreen(); else if (root.requestFullscreen) root.requestFullscreen().catch(() => {}); } catch (e) { /* not allowed */ }
  },
  toggleHelp(force) { this.help.hidden = force != null ? !force : !this.help.hidden; },
  toggleBlack() { this.black.hidden = !this.black.hidden; },
  updateFit() {
    if (!this.bRot) return;
    this.bRot.hidden = !(fit.on && fit.portrait);
    this.bRot.classList.toggle('on', fit.rot);
    this.bFull.hidden = fit.on && !document.fullscreenEnabled;
  },
  wake(ms = 2600) {
    document.body.classList.remove('idle');
    clearTimeout(this.idleT);
    this.idleT = setTimeout(() => { if (this.help.hidden && this.menu.hidden) document.body.classList.add('idle'); }, ms);
  },
  keys() {
    addEventListener('keydown', e => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target, tag = t.tagName;
      if (tag === 'TEXTAREA' || t.isContentEditable || (tag === 'INPUT' && !['range', 'checkbox', 'radio', 'button'].includes(t.type))) return;
      const onRange = tag === 'INPUT' && t.type === 'range', onButton = tag === 'BUTTON' && t.closest('.scene');
      const k = e.key;
      if (!this.black.hidden && k !== 'b' && k !== 'B' && k !== '.') { this.toggleBlack(); e.preventDefault(); return; }
      let handled = true;
      if (k === 'PageDown') deck.next();
      else if (k === 'PageUp') deck.prev();
      else if ((k === 'ArrowRight' || k === 'ArrowDown') && !onRange) deck.next();
      else if ((k === 'ArrowLeft' || k === 'ArrowUp') && !onRange) deck.prev();
      else if (k === ' ' && !onButton) e.shiftKey ? deck.prev() : deck.next();
      else if (k === 'Home') deck.goScene(0);
      else if (k === 'End') deck.goScene(deck.scenes.length - 1);
      else if (k === 'f' || k === 'F' || k === 'F5') this.fullscreen();
      else if (k === 't' || k === 'T') theme.toggle();
      else if (k === 'p' || k === 'P') printPage();
      else if (k === 'b' || k === 'B' || k === '.') this.toggleBlack();
      else if (k === 'm' || k === 'M') this.toggleMenu(MULTI ? chIndex : this.curSec());
      else if (k === 'n' || k === 'N') this.toggleNotes();
      else if (k === 's' || k === 'S') this.openPresenter();
      else if (k === 'd' || k === 'D') this.toggleDraft();
      else if (k === '?' || k === '/') this.toggleHelp();
      else if (k === 'Escape' && (!this.help.hidden || !this.menu.hidden)) { this.toggleHelp(false); this.toggleMenu(null, false); }
      else handled = false;
      if (handled) { e.preventDefault(); if (!['?', '/', 'Escape', 'm', 'M'].includes(k)) this.wake(1500); }
    });
  }
};

/* ---------------- 讲者视图（?presenter） ---------------- */
const presenter = {
  t0: Date.now(), paused: false, elapsed: 0,
  build() {
    document.body.classList.add('presenter-mode');
    const p = H('div', { class: 'presenter' }, document.body);
    const head = H('div', { class: 'p-head' }, p);
    this.beat = H('span', { class: 'p-beat' }, head);
    this.title = H('span', { class: 'p-title' }, head);
    this.timer = H('span', { class: 'p-timer', title: '点击暂停 / 继续；双击归零', text: '00:00' }, head);
    this.timer.addEventListener('click', () => { if (this.paused) { this.t0 = Date.now() - this.elapsed; this.paused = false; } else { this.elapsed = Date.now() - this.t0; this.paused = true; } });
    this.timer.addEventListener('dblclick', () => { this.t0 = Date.now(); this.elapsed = 0; });
    this.notes = H('div', { class: 'p-notes notes-body' }, p);
    const side = H('div', { class: 'p-side' }, p);
    const stepCard = H('div', { class: 'card' }, side);
    H('h4', { text: '本页步数' }, stepCard);
    this.steps = H('div', { class: 'p-steps' }, stepCard);
    const nextCard = H('div', { class: 'card' }, side);
    H('h4', { text: '下一页' }, nextCard);
    this.nextEl = H('div', {}, nextCard);
    H('div', { class: 'p-foot', text: '← → 空格翻页（同步到主窗口）· 点击计时器暂停，双击归零' }, p);
    addEventListener('message', e => { if (e.data && e.data.type === 'state') this.render(e.data.idx, e.data.step); });
    addEventListener('keydown', e => {
      const k = e.key;
      if (k === 'ArrowRight' || k === 'ArrowDown' || k === 'PageDown' || k === ' ') { e.preventDefault(); this.send({ type: 'nav', dir: 1 }); }
      else if (k === 'ArrowLeft' || k === 'ArrowUp' || k === 'PageUp') { e.preventDefault(); this.send({ type: 'nav', dir: -1 }); }
    });
    setInterval(() => {
      if (this.paused) return;
      const s = Math.floor((Date.now() - this.t0) / 1000);
      this.timer.textContent = `${pad2(Math.floor(s / 60))}:${pad2(s % 60)}`;
    }, 500);
    this.render(0, 0);
    this.send({ type: 'hello' });
  },
  send(m) { try { window.opener && window.opener.postMessage(m, '*'); } catch (e) { /* detached */ } },
  render(idx, step) {
    const s = deck.scenes[idx] || deck.scenes[0];
    if (!s) return;
    this.beat.textContent = `${s.i + 1} / ${deck.scenes.length}${s.beat ? ' · ' + s.beat : ''}`;
    this.title.textContent = s.title;
    this.notes.innerHTML = s.notes ? s.notes.innerHTML : '<p class="muted">（这一页没有备注）</p>';
    this.steps.innerHTML = '';
    if (!s.maxStep) H('span', { class: 'muted', text: '一步到位' }, this.steps);
    else for (let k = 0; k < s.maxStep; k++) H('i', { class: k < step ? 'on' : null }, this.steps);
    const nx = deck.scenes[s.i + 1];
    this.nextEl.innerHTML = nx ? `<b>${nx.beat}</b>  ${nx.title}` : '<span class="muted">最后一页</span>';
  }
};

/* ---------------- 导出本页 PDF ---------------- */
const printing = { auto: null, theme: null };
addEventListener('beforeprint', () => {
  if (!$('.print-cur')) { const s = deck.current(); if (s) { s.el.classList.add('print-cur'); printing.auto = s.el; } }
  if (theme.current() === 'dark') { printing.theme = root.dataset.theme || ''; root.dataset.theme = 'light'; dispatchEvent(new Event('themechange')); }
});
addEventListener('afterprint', () => {
  if (printing.auto) { printing.auto.classList.remove('print-cur'); printing.auto = null; }
  if (printing.theme != null) {
    if (printing.theme) root.dataset.theme = printing.theme; else delete root.dataset.theme;
    printing.theme = null; dispatchEvent(new Event('themechange'));
  }
});
function printPage() { chrome.toggleMenu(null, false); chrome.toggleHelp(false); window.print(); }

/* ---------------- 点开放大（[data-zoom]） ---------------- */
const zoom = {
  build() {
    this.box = H('div', { class: 'zoom', hidden: '', role: 'dialog', 'aria-label': '大图' }, document.body);
    this.box.addEventListener('click', () => this.close());
    document.addEventListener('click', e => {
      if (document.body.classList.contains('rv-drawing')) return;
      const el = e.target.closest('[data-zoom]');
      if (!el || this.box.contains(el)) return;
      e.preventDefault();
      this.open(el);
    });
    addEventListener('keydown', e => {
      if (this.box.hidden || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      this.close();
    }, true);
  },
  open(el) {
    const src = el.matches('img, svg') ? el : $('img, svg', el);
    if (!src) return;
    const fig = H('figure', {}, this.box), pic = src.cloneNode(true);
    pic.removeAttribute('data-zoom');
    fig.appendChild(pic);
    const cap = el.closest('figure') && $('figcaption', el.closest('figure'));
    const text = el.dataset.zoom || (cap && cap.textContent) || src.getAttribute('alt') || '';
    if (text) H('figcaption', { text }, fig);
    this.box.hidden = false;
  },
  close() { this.box.hidden = true; this.box.replaceChildren(); }
};

/* ---------------- 移动设备整页缩放与横屏旋转（fit / rot） ---------------- */
const fit = {
  on: false, rot: false, portrait: false, size: '',
  init() {
    this.probe = H('div', { class: 'fit-probe', 'aria-hidden': 'true' }, document.body);
    addEventListener('resize', () => this.update());
    addEventListener('orientationchange', () => setTimeout(() => this.update(), 250));
    this.touch();
    this.update();
  },
  update() {
    const was = [this.on, this.rot, this.portrait].join();
    this.on = !PRESENTER && (FIT_PARAM === '1' || (FIT_PARAM !== '0' && FIT_Q.matches));
    const w = this.probe.clientWidth || innerWidth, h = this.probe.clientHeight || innerHeight;
    const resized = this.size !== (this.size = w + 'x' + h);
    this.portrait = h > w;
    if (!this.on || !this.portrait) this.rot = false;
    root.classList.toggle('fit', this.on);
    root.classList.toggle('rot', this.rot);
    root.classList.toggle('tall', this.on && this.portrait && !this.rot);
    const fw = this.rot ? h : w, fh = this.rot ? w : h;
    root.style.setProperty('--fit', this.on ? Math.min(fw / 1280, fh / 720).toFixed(4) : '1');
    if (chrome.built) chrome.updateFit();
    if ((was !== [this.on, this.rot, this.portrait].join() || (this.on && resized)) && deck.scenes) {
      const s = deck.scenes[deck.cur || 0];
      if (s) window.scrollTo(0, deck.top(s));
    }
  },
  setRot(on) { this.rot = !!on && this.on && this.portrait; this.update(); },
  touch() {
    let t0 = null;
    addEventListener('touchstart', e => { t0 = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() } : null; }, { passive: true });
    addEventListener('touchend', e => {
      if (!this.on || !t0 || !deck.scenes) return;
      const p = e.changedTouches[0], dx = p.clientX - t0.x, dy = p.clientY - t0.y, dt = Date.now() - t0.t;
      t0 = null;
      if (chrome.menu && !chrome.menu.hidden) return;
      const el = e.target;
      if (el.closest('a, button, input, [data-zoom], .dock, .navmenu, .zoom, .help, .notes-panel, .blackout, .rv-bar, .rv-drawer, .rv-pop, .rv-layer, .ichip, .flip, .bit, .seg') || !el.closest('.scene')) return;
      const d = chrome.dock && chrome.dock.getBoundingClientRect();
      if (d && p.clientX >= d.left - 8 && p.clientX <= d.right + 8 && p.clientY >= d.top - 8 && p.clientY <= d.bottom + 8) return;
      const cx = this.rot ? dy : dx, cy = this.rot ? -dx : dy;
      if (Math.hypot(dx, dy) < 12 && dt < 500) {
        const pos = this.rot ? p.clientY / innerHeight : p.clientX / innerWidth;
        pos < 1 / 3 ? deck.prev() : deck.next();
      } else if (Math.abs(cx) > 50 && Math.abs(cx) > Math.abs(cy) * 1.4) {
        cx < 0 ? deck.next() : deck.prev();
      } else if (this.rot && Math.abs(cy) > 50) {
        cy < 0 ? deck.next() : deck.prev();
      }
    }, { passive: true });
  }
};

let booted = false;
function boot() {
  if (booted) return;
  booted = true;
  if (PRESENTER) { deck.init(); presenter.build(); return; }
  fit.init();
  deck.init();
  chrome.build();
  chrome.update();
  zoom.build();
}

const API = {
  util: { $, $$, clamp, lerp, seg, easeIO, easeOut, S, H, css, rng, gauss, store, loop, typeset, stepSet, get reduced() { return reduced; } },
  widget, widgets, deck, theme, sections, chapter, chapters, multi: MULTI, goto, fit, kit: {},
  boot
};
window.DECK = window.DL = API;
if (!window.__DECK_MANUAL_BOOT) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
}
})();
