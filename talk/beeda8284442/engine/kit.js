/* =====================================================================
   kit.js — 可复用的交互组件（依赖 core.js 提供的 DL.util）
   kit.gate        逻辑门符号（与/或/非/与非/或非/异或/同或/缓冲）
   kit.logic       门的逻辑运算（支持未知态 'x'）
   kit.circuit     门级电路：绘制 + 点击输入 + 自动求值 + 导线按电平着色
   kit.EventSim    带门延时的事件驱动仿真（毛刺、振荡）
   kit.truthTable  真值表（高亮当前行）
   kit.wave        时序波形图（数字 / 时钟 / 总线）
   kit.seg7        七段数码管
   kit.cmos        CMOS 晶体管级逻辑门实验台
   kit.axes        坐标轴
   kit.code        代码块：Verilog / C / Tcl 语法高亮、行号、行高亮、行尾注释
   kit.dff         D 触发器 / 锁存器符号
   kit.mux         二选一多路选择器符号
   kit.blk         带文字的方框（模块、加法器等）
   ===================================================================== */
(() => {
'use strict';
const { $, $$, clamp, S, H, typeset } = DL.util;
const kit = DL.kit;

/* ---------- 基础绘图 ---------- */
kit.svg = (parent, w, h, cls, label) => S('svg', { viewBox: `0 0 ${w} ${h}`, class: cls || 'vbox', role: label ? 'img' : null, 'aria-label': label || null, 'aria-hidden': label ? null : 'true' }, parent);
/* 文字；“V_in”“V_{OH}”中下划线后的部分排成下标 */
kit.text = (g, x, y, txt, cls, anchor, extra) => {
  const attrs = Object.assign({ x, y, class: cls || 'svgtxt', 'text-anchor': anchor || 'middle' }, extra || {});
  if (typeof txt !== 'string' || !/_[\w{]/.test(txt)) return S('text', Object.assign(attrs, { text: txt }), g);
  const t = S('text', attrs, g);
  txt.split(/(_\{[^}]*\}|_[A-Za-z0-9]+)/).forEach(part => {
    if (!part) return;
    if (part[0] === '_') S('tspan', { 'baseline-shift': 'sub', 'font-size': '72%', text: part.replace(/^_\{?|\}$/g, '') }, t);
    else S('tspan', { text: part }, t);
  });
  return t;
};
/* 不做下标排版的文字（Verilog 标识符里的下划线要原样显示，如 full_adder） */
kit.label = (g, x, y, txt, cls, anchor) => S('text', { x, y, class: cls || 'svgtxt', 'text-anchor': anchor || 'middle', text: txt }, g);
kit.poly = pts => pts.map((p, i) => (i ? 'L' : 'M') + (+p[0]).toFixed(1) + ',' + (+p[1]).toFixed(1)).join('');
kit.arrowHead = (g, x, y, ang, cls, z) => {
  z = z || 9;
  const pts = [[x, y], [x - z * Math.cos(ang - .42), y - z * Math.sin(ang - .42)], [x - z * Math.cos(ang + .42), y - z * Math.sin(ang + .42)]];
  return S('polygon', { class: cls || 'arrowhead', points: pts.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ') }, g);
};
kit.arrow = (g, pts, cls, headCls, z) => {
  const p = S('path', { d: kit.poly(pts), class: cls || 'line' }, g);
  const a = pts[pts.length - 1], b = pts[pts.length - 2];
  kit.arrowHead(g, a[0], a[1], Math.atan2(a[1] - b[1], a[0] - b[0]), headCls, z);
  return p;
};
kit.curveArrow = (g, d, cls, headCls, z) => {
  const p = S('path', { d, class: cls || 'line' }, g);
  const L = p.getTotalLength(), a = p.getPointAtLength(L), b = p.getPointAtLength(Math.max(0, L - 6));
  kit.arrowHead(g, a.x, a.y, Math.atan2(a.y - b.y, a.x - b.x), headCls, z);
  return p;
};

/* ---------- 逻辑运算（0 / 1 / 'x'） ---------- */
kit.logic = (t, ins) => {
  const has0 = ins.includes(0), has1 = ins.includes(1), hasX = ins.some(v => v !== 0 && v !== 1);
  const inv = v => v === 'x' ? 'x' : 1 - v;
  switch (t) {
    case 'and': return has0 ? 0 : hasX ? 'x' : 1;
    case 'nand': return inv(kit.logic('and', ins));
    case 'or': return has1 ? 1 : hasX ? 'x' : 0;
    case 'nor': return inv(kit.logic('or', ins));
    case 'xor': return hasX ? 'x' : ins.reduce((a, b) => a ^ b, 0);
    case 'xnor': return hasX ? 'x' : 1 - ins.reduce((a, b) => a ^ b, 0);
    case 'not': return inv(ins[0]);
    case 'buf': return ins[0] === 0 || ins[0] === 1 ? ins[0] : 'x';
    default: return 'x';
  }
};

/* ---------- 逻辑门符号 ----------
   (x, y) 为门体左侧中点；返回输入引脚、输出引脚坐标 */
const SHAPES = {
  and: { d: 'M0,-20H24A20,20 0 0 1 24,20H0Z', out: 44 },
  or: { d: 'M-2,-20Q12,0 -2,20Q26,20 46,0Q26,-20 -2,-20Z', out: 46 },
  xor: { d: 'M4,-20Q18,0 4,20Q32,20 52,0Q32,-20 4,-20Z', arc: 'M-4,-20Q10,0 -4,20', out: 52 },
  buf: { d: 'M0,-16L32,0L0,16Z', out: 32 }
};
const BASE = { and: 'and', nand: 'and', or: 'or', nor: 'or', xor: 'xor', xnor: 'xor', buf: 'buf', not: 'buf' };
const NEG = { nand: 1, nor: 1, xnor: 1, not: 1 };
const OFFS = { 1: [0], 2: [-10, 10], 3: [-13, 0, 13], 4: [-15, -5, 5, 15] };
function backX(base, y) {
  const t = (y + 20) / 40, q = (1 - t) * (1 - t) + t * t, m = t * (1 - t);
  if (base === 'or') return -2 * q + 24 * m;
  if (base === 'xor') return -4 * q + 20 * m;
  return 0;
}
kit.gate = (parent, t, x, y, n, opts) => {
  opts = opts || {};
  const base = BASE[t];
  n = n || (base === 'buf' ? 1 : 2);
  const sh = SHAPES[base];
  let out = sh.out;
  const g = S('g', { class: 'gatebox', transform: `translate(${x},${y})` }, parent);
  const offs = OFFS[n];
  const leadsIn = offs.map(dy => S('line', { x1: -14, y1: dy, x2: backX(base, dy), y2: dy, class: 'gate-lead' }, g));
  S('path', { d: sh.d, class: 'gate' }, g);
  if (sh.arc) S('path', { d: sh.arc, class: 'gate arc' }, g);
  if (NEG[t]) { S('circle', { cx: out + 4.5, cy: 0, r: 4.5, class: 'gate' }, g); out += 9; }
  const leadOut = S('line', { x1: out, y1: 0, x2: out + 14, y2: 0, class: 'gate-lead' }, g);
  if (opts.label) S('text', { x: 20, y: -27, class: 'gate-name', 'text-anchor': 'middle', text: opts.label }, g);
  if (opts.inner) S('text', { x: base === 'buf' ? 10 : 20, y: 5, class: 'gate-name', 'text-anchor': 'middle', text: opts.inner }, g);
  return { el: g, ins: offs.map(dy => [x - 14, y + dy]), out: [x + out + 14, y], leadsIn, leadOut };
};

/* ---------- 门级电路 ----------
   spec = { w, h, label,
     inputs:  [{id, x, y, v, label, fixed}]          输入开关（点击切换）
     gates:   [{id, t, x, y, in:[net...], label}]    门的输出网络名 = 门 id
     outputs: [{id, x, y, from, label}]              输出指示
     wires:   ['A>g1.0', 'A>g2.1@150', 'g1>S', {from, to, mx, via:[[x,y]...]}]
     dots:    [[net, x, y]]                          连接点
     extra(svg, api), onChange(api) } */
function route(p1, p2, mx) {
  if (Math.abs(p1[1] - p2[1]) < .5) return [p1, p2];
  const x = mx != null ? mx : (p1[0] + p2[0]) / 2;
  return [p1, [x, p1[1]], [x, p2[1]], p2];
}
kit.circuit = (parent, spec) => {
  const svg = kit.svg(parent, spec.w, spec.h, 'vbox circuit', spec.label);
  const gW = S('g', {}, svg), gG = S('g', {}, svg), gC = S('g', {}, svg);
  const v = {}, src = {}, gates = [], ins = {}, outs = {};
  for (const g of spec.gates || []) {
    const d = kit.gate(gG, g.t, g.x, g.y, g.in.length, { label: g.label, inner: g.inner });
    d.leadsIn.forEach((l, k) => l.setAttribute('data-net', g.in[k]));
    d.leadOut.setAttribute('data-net', g.id);
    gates.push(Object.assign({}, g, { d }));
    src[g.id] = d.out;
    v[g.id] = g.v != null ? g.v : 0;
  }
  for (const i of spec.inputs || []) {
    const g = S('g', { class: 'ichip' + (i.fixed ? ' fixed' : ''), transform: `translate(${i.x},${i.y})`, role: i.fixed ? null : 'button', tabindex: i.fixed ? null : 0, 'aria-label': `输入 ${i.label || i.id}` }, gC);
    S('rect', { x: -17, y: -14, width: 34, height: 28, rx: 8 }, g);
    const t = S('text', { x: 0, y: 5.5, 'text-anchor': 'middle' }, g);
    if (i.label !== '') S('text', { x: -24, y: 5, class: 'svgtxt b', 'text-anchor': 'end', text: i.label || i.id }, gC).setAttribute('transform', `translate(${i.x},${i.y})`);
    ins[i.id] = { g, t, def: i };
    src[i.id] = [i.x + 17, i.y];
    v[i.id] = i.v || 0;
    if (!i.fixed) {
      const flip = () => { api.set(i.id, v[i.id] === 1 ? 0 : 1); };
      g.addEventListener('click', flip);
      g.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); flip(); } });
    }
  }
  const dest = to => {
    if (to.includes('.')) { const [gid, k] = to.split('.'); return gates.find(g => g.id === gid).d.ins[+k]; }
    const o = (spec.outputs || []).find(o => o.id === to);
    return [o.x - 18, o.y];
  };
  for (const w of spec.wires || []) {
    let o = w;
    if (typeof w === 'string') { const m = w.match(/^([^>]+)>([^@]+)(?:@(-?[\d.]+))?$/); o = { from: m[1], to: m[2], mx: m[3] != null ? +m[3] : null }; }
    const p1 = o.fromPt || src[o.from], p2 = o.toPt || dest(o.to);
    const pts = o.via ? [p1, ...o.via, p2] : route(p1, p2, o.mx);
    S('path', { d: kit.poly(pts), class: 'w', 'data-net': o.net || o.from }, gW);
  }
  for (const [net, x, y] of spec.dots || []) S('circle', { cx: x, cy: y, r: 4.5, class: 'jd', 'data-net': net }, gW);
  for (const o of spec.outputs || []) {
    const g = S('g', { class: 'ochip', transform: `translate(${o.x},${o.y})` }, gC);
    S('rect', { x: -18, y: -15, width: 36, height: 30, rx: 15 }, g);
    const t = S('text', { x: 0, y: 5.5, 'text-anchor': 'middle' }, g);
    if (o.label !== '') kit.text(gC, o.x + 26, o.y + 5, o.label || o.id, 'svgtxt b', 'start');
    outs[o.id] = { g, t, def: o };
  }
  const api = {
    svg, v, gates, layer: { wires: gW, gates: gG, chips: gC },
    get: n => v[n],
    set(id, val) { v[id] = val; api.evaluate(); },
    setMany(obj) { Object.assign(v, obj); api.evaluate(); },
    evaluate() {
      for (let k = 0; k < 40; k++) {
        let changed = false;
        for (const g of gates) {
          if (g.hold) continue;
          const nv = kit.logic(g.t, g.in.map(n => v[n]));
          if (v[g.id] !== nv) { v[g.id] = nv; changed = true; }
        }
        if (!changed) break;
      }
      api.paint();
    },
    paint() {
      $$('[data-net]', svg).forEach(el => {
        const L = v[el.dataset.net];
        el.classList.toggle('lv1', L === 1); el.classList.toggle('lv0', L === 0); el.classList.toggle('lvx', L === 'x');
      });
      for (const id in ins) { const L = v[id]; ins[id].g.classList.toggle('v1', L === 1); ins[id].g.classList.toggle('v0', L === 0); ins[id].t.textContent = L === 'x' ? 'X' : L; }
      for (const id in outs) {
        const L = v[outs[id].def.from];
        outs[id].g.setAttribute('class', 'ochip ' + (L === 1 ? 'v1' : L === 0 ? 'v0' : 'vx'));
        outs[id].t.textContent = L === 'x' ? 'X' : L;
      }
      if (spec.onChange) spec.onChange(api);
    }
  };
  if (spec.extra) spec.extra(svg, api);
  api.evaluate();
  return api;
};

/* ---------- 常用电路版图（多章复用） ---------- */
kit.SPECS = {
  halfAdder: () => ({
    w: 520, h: 250,
    inputs: [{ id: 'A', x: 60, y: 60 }, { id: 'B', x: 60, y: 200 }],
    gates: [{ id: 'g1', t: 'xor', x: 250, y: 80, in: ['A', 'B'] }, { id: 'g2', t: 'and', x: 250, y: 180, in: ['A', 'B'] }],
    outputs: [{ id: 'S', x: 440, y: 80, from: 'g1' }, { id: 'CO', x: 440, y: 180, from: 'g2' }],
    wires: ['A>g1.0@200', 'A>g2.0@140', 'B>g2.1@200', 'B>g1.1@170', 'g1>S', 'g2>CO'],
    dots: [['A', 140, 60], ['B', 170, 200]]
  }),
  fullAdder: () => ({
    w: 760, h: 320,
    inputs: [{ id: 'A', x: 60, y: 60 }, { id: 'B', x: 60, y: 110 }, { id: 'CI', x: 60, y: 160 }],
    gates: [
      { id: 'g1', t: 'xor', x: 230, y: 85, in: ['A', 'B'] },
      { id: 'g2', t: 'xor', x: 400, y: 110, in: ['g1', 'CI'] },
      { id: 'g3', t: 'and', x: 400, y: 210, in: ['g1', 'CI'] },
      { id: 'g4', t: 'and', x: 400, y: 280, in: ['A', 'B'] },
      { id: 'g5', t: 'or', x: 560, y: 245, in: ['g3', 'g4'] }],
    outputs: [{ id: 'S', x: 690, y: 110, from: 'g2' }, { id: 'CO', x: 690, y: 245, from: 'g5' }],
    wires: ['A>g1.0@180', 'B>g1.1@190', 'g1>g2.0@340', 'g1>g3.0@330', 'CI>g2.1@360', 'CI>g3.1@350', 'A>g4.0@150', 'B>g4.1@165', 'g2>S', 'g3>g5.0@500', 'g4>g5.1@510', 'g5>CO'],
    dots: [['A', 150, 60], ['B', 165, 110], ['g1', 330, 85], ['CI', 350, 160]]
  }),
  srLatch: () => ({
    w: 520, h: 250,
    inputs: [{ id: 'S', x: 70, y: 60 }, { id: 'R', x: 70, y: 190 }],
    gates: [{ id: 'QB', t: 'nor', x: 230, y: 70, in: ['S', 'Q'], v: 1 }, { id: 'Q', t: 'nor', x: 230, y: 180, in: ['QB', 'R'], v: 0 }],
    outputs: [{ id: 'oQB', x: 450, y: 70, from: 'QB', label: 'Q′' }, { id: 'oQ', x: 450, y: 180, from: 'Q', label: 'Q' }],
    wires: ['S>QB.0', 'R>Q.1', 'QB>oQB', 'Q>oQ',
      { from: 'QB', fromPt: [340, 70], to: 'Q.0', via: [[340, 100], [190, 140], [190, 170]] },
      { from: 'Q', fromPt: [360, 180], to: 'QB.1', via: [[360, 150], [200, 110], [200, 80]] }],
    dots: [['QB', 340, 70], ['Q', 360, 180]]
  })
};

/* ---------- 带延时的事件驱动仿真 ----------
   gates: [{id, t, in:[nets], d:延时}]；采用传输延时模型，能产生毛刺与振荡 */
kit.EventSim = class {
  constructor(gates, init) {
    this.gates = gates; this.v = Object.assign({}, init || {}); this.q = []; this.t = 0; this.hist = {}; this.fan = {};
    gates.forEach(g => g.in.forEach(n => { (this.fan[n] = this.fan[n] || []).push(g); }));
    Object.keys(this.v).forEach(n => { this.hist[n] = [[0, this.v[n]]]; });
  }
  set(net, val, t) { this.q.push({ t: t != null ? t : this.t, net, v: val }); }
  settle() { // 不计延时地求稳态（用于初始化）
    for (let k = 0; k < 50; k++) {
      let ch = false;
      for (const g of this.gates) { const nv = kit.logic(g.t, g.in.map(n => this.v[n])); if (this.v[g.id] !== nv) { this.v[g.id] = nv; ch = true; } }
      if (!ch) break;
    }
    Object.keys(this.v).forEach(n => { this.hist[n] = [[this.t, this.v[n]]]; });
  }
  run(tEnd) {
    let guard = 0;
    while (guard++ < 5000) {
      let k = -1, tMin = Infinity;
      for (let i = 0; i < this.q.length; i++) if (this.q[i].t < tMin) { tMin = this.q[i].t; k = i; }
      if (k < 0 || tMin > tEnd) break;
      const e = this.q.splice(k, 1)[0];
      this.t = e.t;
      if (this.v[e.net] === e.v) continue;
      this.v[e.net] = e.v;
      (this.hist[e.net] = this.hist[e.net] || []).push([e.t, e.v]);
      for (const g of this.fan[e.net] || []) this.q.push({ t: e.t + g.d, net: g.id, v: kit.logic(g.t, g.in.map(n => this.v[n])) });
    }
    this.t = Math.max(this.t, tEnd);
  }
  idle() { return this.q.length === 0; }
};

/* ---------- 真值表 ----------
   spec = { ins:['A','B'], outs:['S','CO'], f: vals => ({S, CO}), group:true, heads:{CO:'C<sub>O</sub>'}, onRow(vals, i) } */
kit.truthTable = (table, spec) => {
  const ins = spec.ins, outs = spec.outs, n = ins.length, heads = spec.heads || {};
  table.classList.add('tt');
  const rows = [];
  for (let r = 0; r < (1 << n); r++) {
    const vals = {};
    ins.forEach((name, k) => { vals[name] = (r >> (n - 1 - k)) & 1; });
    rows.push({ vals, o: spec.f(vals) });
  }
  const hname = nm => heads[nm] || `<span class="m">${nm}</span>`;
  const cell = v => `<td class="v${v === 'x' ? 'x' : v}">${v === 'x' ? 'X' : v}</td>`;
  table.innerHTML = '<thead>' + (spec.group === false ? '' : `<tr class="grp"><th colspan="${n}">输入</th><th colspan="${outs.length}" class="sep">输出</th></tr>`) +
    `<tr>${ins.map(nm => `<th>${hname(nm)}</th>`).join('')}${outs.map((nm, k) => `<th class="${k ? '' : 'sep'}">${hname(nm)}</th>`).join('')}</tr></thead><tbody>` +
    rows.map((r, i) => `<tr data-i="${i}">${ins.map(nm => cell(r.vals[nm])).join('')}${outs.map((nm, k) => cell(r.o[nm]).replace('<td class="', `<td class="${k ? '' : 'sep '}`)).join('')}</tr>`).join('') + '</tbody>';
  $$('.m', table).forEach(typeset);
  const trs = $$('tbody tr', table);
  if (spec.onRow) trs.forEach((tr, i) => { tr.style.cursor = 'pointer'; tr.addEventListener('click', () => spec.onRow(rows[i].vals, i)); });
  return {
    rows, el: table, trs,
    highlight(vals) {
      const i = vals == null ? -1 : typeof vals === 'number' ? vals : rows.findIndex(r => ins.every(nm => r.vals[nm] === vals[nm]));
      trs.forEach((tr, k) => tr.classList.toggle('cur', k === i));
      return i;
    }
  };
};

/* ---------- 时序波形图 ----------
   spec = { w, labelW, rowH, t0, t1, grid:[t...], rows:[
     {name, type:'bit', data:[[t, v]...], cls}             数字信号（v: 0/1/'x'）
     {name, type:'clock', period, phase, cls}               时钟
     {name, type:'bus', data:[[t, '文字']...], hot:[i]} ]}   总线/状态 */
kit.wave = (parent, spec) => {
  const W = spec.w || 800, LW = spec.labelW == null ? 64 : spec.labelW, RH = spec.rowH || 44, PAD = 6;
  let H0 = Math.max(1, spec.rows.length) * RH + PAD * 2;
  const svg = kit.svg(parent, W, H0, 'vbox wave', spec.label);
  const X = t => LW + (W - LW - 8) * (t - spec.t0) / (spec.t1 - spec.t0);
  const api = { svg, X, rowY: i => PAD + i * RH };
  const gBack = S('g', {}, svg), gRows = S('g', {}, svg), gTop = S('g', {}, svg);
  api.top = gTop;
  function clockData(r) {
    const d = [], P = r.period, ph = r.phase || 0;
    let t = spec.t0 - ((spec.t0 - ph) % P + P) % P;
    d.push([spec.t0, t + P / 2 > spec.t0 ? 1 : 0]);
    for (; t <= spec.t1; t += P) { if (t >= spec.t0) d.push([t, 1]); if (t + P / 2 >= spec.t0) d.push([t + P / 2, 0]); }
    return d.sort((a, b) => a[0] - b[0]);
  }
  api.draw = rows => {
    spec.rows = rows || spec.rows;
    const h = Math.max(1, spec.rows.length) * RH + PAD * 2;   // 行数变化时同步调整画布高度
    if (h !== H0) { H0 = h; svg.setAttribute('viewBox', `0 0 ${W} ${H0}`); }
    gBack.textContent = ''; gRows.textContent = '';
    (spec.grid || []).forEach(t => S('line', { x1: X(t), x2: X(t), y1: PAD, y2: H0 - PAD, class: 'wv-grid' }, gBack));
    spec.rows.forEach((r, i) => {
      const y0 = PAD + i * RH, hi = y0 + 8, lo = y0 + RH - 10, mid = (hi + lo) / 2;
      if (LW) kit.text(gRows, LW - 12, mid + 5, r.name, 'wv-name', 'end');
      /* r.until：实时记录的波形只画到“当前时刻”，随时间从左向右展开 */
      const T1 = r.until != null ? clamp(r.until, spec.t0, spec.t1) : spec.t1;
      if (r.type === 'bus') {
        const d = r.data;
        d.forEach(([ta, lab], k) => {
          const tb = k + 1 < d.length ? d[k + 1][0] : T1;
          const a = X(Math.max(ta, spec.t0)), b = X(Math.min(tb, T1)), e = Math.min(6, (b - a) / 3);
          if (b <= a) return;
          const warn = typeof lab === 'string' && lab[0] === '!';   // 以“!”开头：短暂出现的错误值
          const txt = warn ? lab.slice(1) : lab;
          const cls = 'wv-bus' + (lab === 'x' || lab === 'X' || warn ? ' x' : '') + (r.hot && r.hot.includes(k) ? ' hot' : '');
          S('path', { d: `M${a},${mid}L${a + e},${hi}L${b - e},${hi}L${b},${mid}L${b - e},${lo}L${a + e},${lo}Z`, class: cls }, gRows);
          const lab2 = txt === 'x' ? 'X' : String(txt);
          const est = [...lab2].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2e80 ? 13 : 7.5), 0);   // 粗估文字宽度，放不下就不标
          if (b - a > Math.max(14, est + 8)) kit.text(gRows, (a + b) / 2, mid + 4.5, lab2, 'wv-bus-t');
          else if (warn) kit.text(gRows, (a + b) / 2, hi - 3, lab2, 'wv-bus-t warn');   // 窄的错误值标在上方
        });
        return;
      }
      const data = r.type === 'clock' ? clockData(r) : r.data;
      let d = '', prevV = null;
      const Yv = v => v === 1 ? hi : v === 0 ? lo : mid;
      data.forEach(([t, v], k) => {
        const tt = clamp(t, spec.t0, T1), tn = k + 1 < data.length ? clamp(data[k + 1][0], spec.t0, T1) : T1;
        if (tn < spec.t0 || t > T1 || (t === T1 && d !== '')) { if (t <= T1) prevV = v; return; }
        if (v === 'x') S('rect', { x: X(tt), y: hi, width: Math.max(0, X(tn) - X(tt)), height: lo - hi, class: 'wv-x' }, gRows);
        else if (v === 1 && r.fill !== false) S('rect', { x: X(tt), y: hi, width: Math.max(0, X(tn) - X(tt)), height: lo - hi, class: 'wv-hi ' + (r.cls || '') }, gRows);
        if (d === '') d = `M${X(tt)},${Yv(v)}`; else d += `L${X(tt)},${Yv(prevV)}L${X(tt)},${Yv(v)}`;
        d += `L${X(tn)},${Yv(v)}`;
        prevV = v;
      });
      if (d && T1 > spec.t0) S('path', { d, class: 'wv-sig ' + (r.cls || '') }, gRows);
      if (r.until != null && d && prevV !== null && T1 > spec.t0 && T1 < spec.t1) S('circle', { cx: X(T1), cy: Yv(prevV), r: 3.6, class: 'wv-head ' + (r.cls || '') }, gRows);
    });
  };
  api.cursor = (t, cls) => {
    let c = $('.wv-cursor', gTop);
    if (t == null) { if (c) c.remove(); return; }
    if (!c) c = S('line', { class: cls || 'wv-cursor' }, gTop);
    c.setAttribute('x1', X(t)); c.setAttribute('x2', X(t)); c.setAttribute('y1', PAD - 2); c.setAttribute('y2', H0 - PAD + 2);
  };
  api.draw();
  return api;
};

/* ---------- 七段数码管 ---------- */
const SEG = {
  a: [[14, 6], [46, 6]], g: [[14, 50], [46, 50]], d: [[14, 94], [46, 94]],
  f: [[8, 12], [8, 44]], b: [[52, 12], [52, 44]], e: [[8, 56], [8, 88]], c: [[52, 56], [52, 88]]
};
kit.SEG_DIGITS = { 0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg', 5: 'acdfg', 6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg' };
kit.seg7 = (parent, x, y, s) => {
  s = s || 1;
  const g = S('g', { class: 'seg7', transform: `translate(${x},${y}) scale(${s})` }, parent);
  const segs = {};
  for (const k in SEG) {
    const [[x1, y1], [x2, y2]] = SEG[k], t = 5.2;
    const pts = y1 === y2
      ? [[x1 - 1, y1], [x1 + t - 1, y1 - t], [x2 - t + 1, y1 - t], [x2 + 1, y1], [x2 - t + 1, y1 + t], [x1 + t - 1, y1 + t]]
      : [[x1, y1 - 1], [x1 + t, y1 + t - 1], [x1 + t, y2 - t + 1], [x1, y2 + 1], [x1 - t, y2 - t + 1], [x1 - t, y1 + t - 1]];
    segs[k] = S('polygon', { points: pts.map(p => p.join(',')).join(' '), class: 'seg' }, g);
    segs[k].dataset.seg = k;
  }
  return {
    g, segs,
    set(m) { const on = typeof m === 'number' ? kit.SEG_DIGITS[m] : (m || ''); for (const k in segs) segs[k].classList.toggle('on', on.includes(k)); }
  };
};

/* ---------- 坐标轴 ---------- */
kit.axes = (g, o) => {
  const X = v => o.x0 + (v - o.xr[0]) / (o.xr[1] - o.xr[0]) * o.w;
  const Y = v => o.y0 - (v - o.yr[0]) / (o.yr[1] - o.yr[0]) * o.h;
  (o.xt || []).forEach(v => { if (o.grid) S('line', { x1: X(v), x2: X(v), y1: o.y0, y2: o.y0 - o.h, class: 'gridline' }, g); kit.text(g, X(v), o.y0 + 18, String(v), 'tick'); });
  (o.yt || []).forEach(v => { if (o.grid) S('line', { x1: o.x0, x2: o.x0 + o.w, y1: Y(v), y2: Y(v), class: 'gridline' }, g); kit.text(g, o.x0 - 8, Y(v) + 4, String(v), 'tick', 'end'); });
  kit.arrow(g, [[o.x0, o.y0], [o.x0 + o.w + 14, o.y0]], 'axis', 'arrowhead', 7);
  kit.arrow(g, [[o.x0, o.y0], [o.x0, o.y0 - o.h - 14]], 'axis', 'arrowhead', 7);
  if (o.xl) {
    // 末端刻度与轴标签会重叠时，把轴标签移到刻度下方一行
    const xt = o.xt || [], clash = o.xlBelow || (xt.length && X(xt[xt.length - 1]) > o.x0 + o.w - 40);
    kit.text(g, o.x0 + o.w + 16, o.y0 + (clash ? 38 : 20), o.xl, 'svgtxt s', 'end');
  }
  if (o.yl) kit.text(g, o.x0 + 6, o.y0 - o.h - 18, o.yl, 'svgtxt s', 'start');
  return { X, Y };
};

/* ---------- HTML 输入开关 ---------- */
kit.bitButtons = (parent, names, init, onChange) => {
  const v = Object.assign({}, init);
  const btns = names.map(n => {
    const b = H('button', { type: 'button', class: 'bit', html: `${n} <b>0</b>` }, parent);
    b.addEventListener('click', () => { v[n] = v[n] ? 0 : 1; paint(); onChange && onChange(v, n); });
    return b;
  });
  function paint() { btns.forEach((b, k) => { const val = v[names[k]] ? 1 : 0; b.classList.toggle('on', val === 1); $('b', b).textContent = val; }); }
  paint();
  return { v, btns, set(obj) { Object.assign(v, obj); paint(); }, paint };
};

/* ---------- CMOS 逻辑门实验台 ----------
   版图：每种门给出导线（按节点命名）与晶体管（类型、位置、栅极输入、两端节点） */
const CMOS = {
  inv: {
    name: '反相器', ins: ['A'], f: v => +!v.A, expr: "Y = A'", vb: [480, 400],
    rail: [200, 280, 50], gnd: [240, 352],
    wires: [['VDD', [240, 50, 240, 108]], ['Y', [240, 152, 240, 268]], ['Y', [240, 210, 392, 210]], ['GND', [240, 312, 240, 352]]],
    dots: [['Y', 240, 210]],
    fets: [{ t: 'p', x: 240, y: 130, g: 'A', a: 'VDD', b: 'Y' }, { t: 'n', x: 240, y: 290, g: 'A', a: 'Y', b: 'GND' }],
    out: [414, 210], pun: [142, 92, 186, 78], pdn: [142, 252, 186, 78]
  },
  nand: {
    name: '与非门', ins: ['A', 'B'], f: v => +!(v.A && v.B), expr: "Y = (AB)'", vb: [480, 430],
    rail: [160, 320, 50], gnd: [240, 392],
    wires: [['VDD', [170, 50, 170, 108]], ['VDD', [310, 50, 310, 108]], ['Y', [170, 152, 170, 192, 310, 192, 310, 152]], ['Y', [310, 192, 392, 192]],
      ['Y', [240, 192, 240, 238]], ['X', [240, 282, 240, 318]], ['GND', [240, 362, 240, 392]]],
    dots: [['Y', 240, 192], ['Y', 310, 192]],
    fets: [{ t: 'p', x: 170, y: 130, g: 'A', a: 'VDD', b: 'Y' }, { t: 'p', x: 310, y: 130, g: 'B', a: 'VDD', b: 'Y' },
      { t: 'n', x: 240, y: 260, g: 'A', a: 'Y', b: 'X' }, { t: 'n', x: 240, y: 340, g: 'B', a: 'X', b: 'GND' }],
    out: [414, 192], pun: [100, 92, 272, 76], pdn: [160, 226, 150, 148]
  },
  nor: {
    name: '或非门', ins: ['A', 'B'], f: v => +!(v.A || v.B), expr: "Y = (A + B)'", vb: [480, 430],
    rail: [200, 280, 50], gnd: [240, 382],
    wires: [['VDD', [240, 50, 240, 88]], ['X', [240, 132, 240, 168]], ['Y', [240, 212, 240, 250]], ['Y', [170, 278, 170, 250, 392, 250]],
      ['Y', [310, 250, 310, 278]], ['GND', [170, 322, 170, 352, 310, 352, 310, 322]], ['GND', [240, 352, 240, 382]]],
    dots: [['Y', 240, 250], ['Y', 310, 250], ['GND', 240, 352]],
    fets: [{ t: 'p', x: 240, y: 110, g: 'A', a: 'VDD', b: 'X' }, { t: 'p', x: 240, y: 190, g: 'B', a: 'X', b: 'Y' },
      { t: 'n', x: 170, y: 300, g: 'A', a: 'Y', b: 'GND' }, { t: 'n', x: 310, y: 300, g: 'B', a: 'Y', b: 'GND' }],
    out: [414, 250], pun: [160, 72, 160, 156], pdn: [96, 266, 290, 70]
  },
  nor3: {
    name: '三输入或非门', ins: ['A', 'B', 'C'], f: v => +!(v.A || v.B || v.C), expr: "Y = (A + B + C)'", vb: [500, 470],
    rail: [200, 280, 40], gnd: [260, 430],
    wires: [['VDD', [240, 40, 240, 70]], ['X', [240, 114, 240, 138]], ['X2', [240, 182, 240, 206]], ['Y', [240, 250, 240, 286]],
      ['Y', [130, 318, 130, 286, 446, 286]], ['Y', [260, 286, 260, 318]], ['Y', [390, 286, 390, 318]],
      ['GND', [130, 362, 130, 396, 390, 396, 390, 362]], ['GND', [260, 362, 260, 396]], ['GND', [260, 396, 260, 430]]],
    dots: [['Y', 240, 286], ['Y', 260, 286], ['Y', 390, 286], ['GND', 260, 396]],
    fets: [{ t: 'p', x: 240, y: 92, g: 'A', a: 'VDD', b: 'X' }, { t: 'p', x: 240, y: 160, g: 'B', a: 'X', b: 'X2' }, { t: 'p', x: 240, y: 228, g: 'C', a: 'X2', b: 'Y' },
      { t: 'n', x: 130, y: 340, g: 'A', a: 'Y', b: 'GND' }, { t: 'n', x: 260, y: 340, g: 'B', a: 'Y', b: 'GND' }, { t: 'n', x: 390, y: 340, g: 'C', a: 'Y', b: 'GND' }],
    out: [470, 286], pun: [168, 58, 150, 210], pdn: [56, 304, 398, 72], noLabels: true
  },
  oai21: {
    name: '或-与-非门', ins: ['A', 'B', 'C'], f: v => +!((v.A || v.B) && v.C), expr: "Y = ((A + B)C)'", vb: [500, 470],
    rail: [150, 340, 40], gnd: [260, 440],
    wires: [['VDD', [190, 40, 190, 73]], ['X', [190, 117, 190, 143]], ['Y', [190, 187, 190, 215, 330, 215, 330, 152]], ['VDD', [330, 40, 330, 108]],
      ['Y', [330, 215, 446, 215]], ['Y', [260, 215, 260, 250]], ['Y', [190, 258, 190, 250, 330, 250, 330, 258]],
      ['X2', [190, 302, 190, 330, 330, 330, 330, 302]], ['X2', [260, 330, 260, 358]], ['GND', [260, 402, 260, 440]]],
    dots: [['Y', 260, 215], ['Y', 330, 215], ['Y', 260, 250], ['X2', 260, 330]],
    fets: [{ t: 'p', x: 190, y: 95, g: 'A', a: 'VDD', b: 'X' }, { t: 'p', x: 190, y: 165, g: 'B', a: 'X', b: 'Y' }, { t: 'p', x: 330, y: 130, g: 'C', a: 'VDD', b: 'Y' },
      { t: 'n', x: 190, y: 280, g: 'A', a: 'Y', b: 'X2' }, { t: 'n', x: 330, y: 280, g: 'B', a: 'Y', b: 'X2' }, { t: 'n', x: 260, y: 380, g: 'C', a: 'X2', b: 'GND' }],
    out: [470, 215], pun: [118, 56, 262, 150], pdn: [118, 236, 262, 178], noLabels: true
  }
};
kit.CMOS = CMOS;
kit.cmos = (root, opts) => {
  opts = opts || {};
  const list = opts.gates || ['inv', 'nand', 'nor'];
  const locked = new Set(opts.locked || []);
  const hidden = new Set(opts.hidden || []);   // 先只给电路图，表达式与输出列待揭晓
  const inputs = { A: 0, B: 0, C: 0 };
  root.classList.add('cmos-lab');
  const fig = H('div', { class: 'cmos-fig' }, root);
  const tabs = H('div', { class: 'seg', role: 'tablist', 'aria-label': '选择逻辑门' }, fig);
  let style = opts.style || 'fet';   // 'fet'：晶体管；'switch'：通用的受控开关
  const views = opts.views ? H('div', { class: 'seg views', role: 'tablist', 'aria-label': '画法' }, fig) : null;
  const svg = kit.svg(fig, 480, 430, 'vbox cmos-svg', style === 'switch' ? '开关电路图，点击输入可切换' : 'CMOS 晶体管级电路图，点击输入可切换');
  const side = H('div', { class: 'cmos-side' }, root);
  const bits = H('div', { class: 'bits' }, side);
  const exprEl = H('div', { class: 'cmos-expr' }, side);
  const ttEl = H('table', { class: 'tt compact' }, side);
  let gate = null, fets = [], oc = null, ot = null;
  const tabBtns = list.map(k => {
    const b = H('button', { type: 'button', role: 'tab', 'data-g': k, text: CMOS[k].name, class: locked.has(k) ? 'locked' : null }, tabs);
    b.addEventListener('click', () => {
      if (locked.has(k)) { b.classList.remove('shake'); void b.offsetWidth; b.classList.add('shake'); return; }
      if (k !== gate) api.select(k, true);
    });
    return b;
  });
  const bitBtns = ['A', 'B', 'C'].map(n => {
    const b = H('button', { type: 'button', class: 'bit', html: `${n} <b>0</b>` }, bits);
    b.addEventListener('click', () => { inputs[n] ^= 1; update(); });
    return b;
  });
  function drawSwitch(fe, showLabels) {
    const { x, y, t } = fe;
    const g = S('g', { class: 'fet sw' }, svg);
    S('line', { x1: x, y1: y - 22, x2: x, y2: y - 12, class: 'w', 'data-node': fe.a }, g);
    S('line', { x1: x, y1: y + 12, x2: x, y2: y + 22, class: 'w', 'data-node': fe.b }, g);
    S('circle', { cx: x, cy: y - 12, r: 3, class: 'ct' }, g); S('circle', { cx: x, cy: y + 12, r: 3, class: 'ct' }, g);
    S('line', { x1: x, y1: y + 12, x2: x, y2: y - 12, class: 'lever', 'data-node': fe.b, style: `transform-origin: ${x}px ${y + 12}px` }, g);
    /* 控制线：带小圆圈的开关在控制信号为 0 时闭合 */
    S('line', { x1: x - 40, y1: y, x2: t === 'p' ? x - 16 : x - 6, y2: y, class: 'ctl' }, g);
    if (t === 'p') S('circle', { cx: x - 11, cy: y, r: 5, class: 'bub' }, g);
    S('text', { x: x + 20, y: y - 4, class: 'tag', text: t === 'p' ? '0 合' : '1 合' }, g);
    const st = S('text', { x: x + 20, y: y + 14, class: 'st' }, g);
    if (!showLabels) st.setAttribute('display', 'none');
    const chip = S('g', { class: 'ichip', transform: `translate(${x - 57},${y})`, role: 'button', 'aria-label': '切换输入 ' + fe.g }, g);
    S('rect', { x: -17, y: -14, width: 34, height: 28, rx: 8 }, chip);
    S('text', { x: 0, y: 5.5, 'text-anchor': 'middle', text: fe.g }, chip);
    chip.addEventListener('click', () => { inputs[fe.g] ^= 1; update(); });
    return { g, st, chip, fe };
  }
  function drawFet(fe, showLabels) {
    if (style === 'switch') return drawSwitch(fe, showLabels);
    const { x, y, t } = fe;
    const g = S('g', { class: 'fet' }, svg);
    S('line', { x1: x, y1: y - 22, x2: x, y2: y + 22, class: 'ch w', 'data-node': fe.a }, g);
    S('line', { x1: x - 10, y1: y - 17, x2: x - 10, y2: y + 17, class: 'gp' }, g);
    if (t === 'p') { S('circle', { cx: x - 16, cy: y, r: 5, class: 'bub' }, g); S('line', { x1: x - 21, y1: y, x2: x - 40, y2: y, class: 'gl' }, g); }
    else S('line', { x1: x - 10, y1: y, x2: x - 40, y2: y, class: 'gl' }, g);
    S('text', { x: x + 12, y: y - 4, class: 'tag', text: t === 'p' ? 'P' : 'N' }, g);
    const st = S('text', { x: x + 12, y: y + 14, class: 'st' }, g);
    if (!showLabels) st.setAttribute('display', 'none');
    const chip = S('g', { class: 'ichip', transform: `translate(${x - 57},${y})`, role: 'button', 'aria-label': '切换输入 ' + fe.g }, g);
    S('rect', { x: -17, y: -14, width: 34, height: 28, rx: 8 }, chip);
    S('text', { x: 0, y: 5.5, 'text-anchor': 'middle', text: fe.g }, chip);
    chip.addEventListener('click', () => { inputs[fe.g] ^= 1; update(); });
    return { g, st, chip, fe };
  }
  function solve(G) {
    const parent = {};
    const find = a => { while (parent[a] !== a) a = parent[a] = parent[parent[a]]; return a; };
    ['VDD', 'GND', 'Y', 'X', 'X2'].forEach(n => { parent[n] = n; });
    const on = G.fets.map(fe => fe.t === 'n' ? inputs[fe.g] === 1 : inputs[fe.g] === 0);
    G.fets.forEach((fe, i) => { if (on[i]) parent[find(fe.a)] = find(fe.b); });
    const lvl = n => { const r = find(n), hi = find('VDD') === r, lo = find('GND') === r; return hi && lo ? 'x' : hi ? 1 : lo ? 0 : 'z'; };
    return { on, lvl };
  }
  function build(animate) {
    const G = CMOS[gate];
    svg.setAttribute('viewBox', `0 0 ${G.vb[0]} ${G.vb[1]}`);
    svg.textContent = '';
    svg.classList.remove('draw');
    for (const [k, r] of [['pun', G.pun], ['pdn', G.pdn]]) {
      const g = S('g', { class: 'net' }, svg);
      S('rect', { x: r[0], y: r[1], width: r[2], height: r[3], rx: 14 }, g);
      if (!G.noLabels) {
        const tx = r[0] + r[2] + 10;
        S('text', { x: tx, y: r[1] + r[3] / 2 - 4, text: k === 'pun' ? '上拉网络' : '下拉网络' }, g);
        S('text', { x: tx, y: r[1] + r[3] / 2 + 13, text: style === 'switch' ? (k === 'pun' ? '0 闭合的开关' : '1 闭合的开关') : (k === 'pun' ? 'PMOS' : 'NMOS') }, g);
      }
    }
    S('line', { x1: G.rail[0], y1: G.rail[2], x2: G.rail[1], y2: G.rail[2], class: 'w', 'data-node': 'VDD' }, svg);
    S('text', { x: (G.rail[0] + G.rail[1]) / 2, y: G.rail[2] - 14, 'text-anchor': 'middle', class: 'rl', text: style === 'switch' ? '1（高电平）' : 'VDD' }, svg);
    const [gx, gy] = G.gnd;
    [[18, 0], [11, 7], [5, 14]].forEach(([hw, dy]) => S('line', { x1: gx - hw, y1: gy + dy, x2: gx + hw, y2: gy + dy, class: 'w', 'data-node': 'GND' }, svg));
    S('text', { x: gx + 26, y: gy + 12, class: 'rl', text: style === 'switch' ? '0（低电平）' : 'GND' }, svg);
    for (const [node, pts] of G.wires) {
      const p = []; for (let i = 0; i < pts.length; i += 2) p.push(pts[i] + ',' + pts[i + 1]);
      S('polyline', { points: p.join(' '), class: 'w', 'data-node': node }, svg);
    }
    for (const [node, x, y] of G.dots) S('circle', { cx: x, cy: y, r: 5, class: 'jd', 'data-node': node }, svg);
    fets = G.fets.map(fe => drawFet(fe, !G.noLabels));
    oc = S('g', { class: 'ochip', transform: `translate(${G.out[0]},${G.out[1]})` }, svg);
    S('rect', { x: -24, y: -17, width: 48, height: 34, rx: 9 }, oc);
    ot = S('text', { x: 0, y: 6, 'text-anchor': 'middle' }, oc);
    bitBtns.forEach((b, k) => { b.hidden = !G.ins.includes('ABC'[k]); });
    const hide = hidden.has(gate);
    exprEl.innerHTML = `<span class="m">${hide ? 'Y = ?' : G.expr}</span>`;
    typeset(exprEl.firstChild);
    const n = G.ins.length, rows = [];
    for (let r = 0; r < (1 << n); r++) { const c = {}; G.ins.forEach((nm, k) => { c[nm] = (r >> (n - 1 - k)) & 1; }); rows.push(c); }
    ttEl.innerHTML = `<thead><tr>${G.ins.map(i => `<th>${i}</th>`).join('')}<th class="sep">Y</th></tr></thead><tbody>` +
      rows.map(c => `<tr data-k="${G.ins.map(i => c[i]).join('')}">${G.ins.map(i => `<td>${c[i]}</td>`).join('')}<td class="sep v${hide ? 'x' : G.f(c)}">${hide ? '?' : G.f(c)}</td></tr>`).join('') + '</tbody>';
    if (animate && !DL.util.reduced) { void svg.getBoundingClientRect(); svg.classList.add('draw'); }
    update();
  }
  function update() {
    const G = CMOS[gate], { on, lvl } = solve(G);
    $$('[data-node]', svg).forEach(e => { const L = lvl(e.dataset.node); e.classList.toggle('lv1', L === 1); e.classList.toggle('lv0', L === 0); });
    fets.forEach((fo, i) => {
      fo.g.classList.toggle('on', on[i]); fo.g.classList.toggle('off', !on[i]);
      fo.st.textContent = style === 'switch' ? (on[i] ? '闭合' : '断开') : (on[i] ? '导通' : '截止');
      fo.chip.classList.toggle('v1', inputs[fo.fe.g] === 1); fo.chip.classList.toggle('v0', inputs[fo.fe.g] === 0);
    });
    const y = lvl('Y');
    oc.setAttribute('class', 'ochip ' + (y === 1 ? 'v1' : 'v0'));
    ot.textContent = 'Y=' + (y === 1 ? 1 : 0);
    bitBtns.forEach((b, k) => { const val = inputs['ABC'[k]]; b.classList.toggle('on', val === 1); $('b', b).textContent = val; });
    const key = G.ins.map(i => inputs[i]).join('');
    $$('tbody tr', ttEl).forEach(r => r.classList.toggle('cur', r.dataset.k === key));
  }
  const api = {
    get gate() { return gate; },
    select(k, animate) { gate = k; tabBtns.forEach(b => b.setAttribute('aria-selected', String(b.dataset.g === k))); build(animate); },
    lock(k, on) { on ? locked.add(k) : locked.delete(k); tabBtns.forEach(b => b.classList.toggle('locked', locked.has(b.dataset.g))); },
    hide(k, on) { const was = hidden.has(k); on ? hidden.add(k) : hidden.delete(k); if (was !== on && k === gate) build(false); },
    set(obj) { Object.assign(inputs, obj); update(); },
    style(s) { style = s; if (views) $$('button', views).forEach(b => b.setAttribute('aria-selected', String(b.dataset.v === s))); build(true); }
  };
  if (views) [['switch', '开关'], ['fet', '晶体管']].forEach(([v, t]) => {
    const b = H('button', { type: 'button', role: 'tab', 'data-v': v, text: t, 'aria-selected': String(v === style) }, views);
    b.addEventListener('click', () => api.style(v));
  });
  api.select(opts.initial || list[0], false);
  return api;
};

/* ---------- 代码块 ----------
   kit.code(pre, src, {lang, num, size})：src 为源码文本（自动去掉公共缩进与首尾空行）
   - lang：'verilog'（默认）、'c'、'tcl'、'vhdl'
   - 源码中 ⟦…⟧ 包住的片段加琥珀色框强调，⟦!…⟧ 加红框；“<中文…>”视为语法占位符
   返回 {el, lines, line(n), hot(ns, cls), annot(n, html, cls), onLine(fn), set(src)} */
const CODE_KW = {
  verilog: 'module endmodule input output inout wire reg integer real time parameter localparam assign always initial begin end if else case casez casex endcase default for while repeat forever posedge negedge or and not nand nor xor xnor buf function endfunction task endtask generate endgenerate genvar signed unsigned',
  c: 'int void return if else for while struct class public private unsigned char bool true false const static include define',
  tcl: 'set create_clock set_input_delay set_output_delay set_max_area read_verilog compile compile_ultra write link current_design report_timing',
  vhdl: 'entity is port in out inout bit bit_vector std_logic std_logic_vector end architecture of begin and or not xor nand nor signal process if then else elsif case when others library use all'
};
const CODE_RX = {
  verilog: /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:[^"\\\n]|\\.)*")|(`[A-Za-z_]\w*|\$[A-Za-z_]\w*)|(\d*'[sS]?[bBoOdDhH][0-9a-fA-FxXzZ_?]+|#\d+(?:\.\d+)?|\b\d[\d_]*(?:\.\d+)?\b)|(<[一-鿿][^<>\n]*>)|([A-Za-z_][\w$]*)/g,
  c: /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:[^"\\\n]|\\.)*")|(#\s*[A-Za-z_]+)|(\b\d[\d_]*(?:\.\d+)?\b)|(<[一-鿿][^<>\n]*>)|([A-Za-z_]\w*)/g,
  tcl: /(#[^\n]*)|("(?:[^"\\\n]|\\.)*")|(\$[A-Za-z_]\w*)|(\b\d[\d_]*(?:\.\d+)?\b)|(<[一-鿿][^<>\n]*>)|([A-Za-z_][\w-]*)/g,
  vhdl: /(--[^\n]*)|("(?:[^"\\\n]|\\.)*")|('[01]')|(\b\d[\d_]*\b)|(<[一-鿿][^<>\n]*>)|([A-Za-z_]\w*)/g
};
const CODE_CLS = ['', 'cm', 'st', 'sy', 'nm', 'ph'];
const kwSets = {};
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function dedent(src) {
  const lines = src.replace(/\r/g, '').replace(/\t/g, '  ').split('\n');
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  const ind = Math.min(...lines.filter(l => l.trim()).map(l => l.match(/^ */)[0].length));
  return lines.map(l => l.slice(Math.min(ind, l.match(/^ */)[0].length))).join('\n');
}
kit.dedent = dedent;
function highlight(src, lang) {
  const kw = kwSets[lang] || (kwSets[lang] = new Set(CODE_KW[lang].split(' ')));
  const rx = CODE_RX[lang];
  const lines = [[]];
  const push = (cls, text) => text.split('\n').forEach((part, i) => {
    if (i) lines.push([]);
    if (part) lines[lines.length - 1].push(cls ? `<span class="${cls}">${esc(part)}</span>` : esc(part));
  });
  const tokenize = s => {
    rx.lastIndex = 0;
    let i = 0, m;
    while ((m = rx.exec(s))) {
      if (m.index > i) push('', s.slice(i, m.index));
      let k = 1;
      while (k < 6 && !m[k]) k++;
      push(k < 6 ? CODE_CLS[k] : (kw.has(m[0]) ? 'kw' : ''), m[0]);
      i = m.index + m[0].length;
    }
    if (i < s.length) push('', s.slice(i));
  };
  src.split(/(⟦[^⟧]*⟧)/).forEach(seg => {
    if (!seg) return;
    if (seg[0] === '⟦') {   // ⟦…⟧ 琥珀色框；⟦!…⟧ 红色框（错误、陷阱）
      const bad = seg[1] === '!';
      lines[lines.length - 1].push(`<span class="mk${bad ? ' bad' : ''}">`); tokenize(seg.slice(bad ? 2 : 1, -1)); lines[lines.length - 1].push('</span>');
    }
    else tokenize(seg);
  });
  return lines;
}
kit.code = (pre, src, opts) => {
  opts = opts || {};
  const lang = opts.lang || 'verilog';
  pre.classList.add('code');
  if (opts.num !== false) pre.classList.add('num');
  if (opts.size) pre.classList.add(opts.size);
  let lines = [], click = null, text = '';
  const api = {
    el: pre,
    get lines() { return lines; },
    get text() { return text; },
    line: n => lines[n - 1],
    /* 给第 ns 行（数字或数组）加上 cls（默认 hot），其余行去掉 */
    hot(ns, cls) { cls = cls || 'hot'; const set = new Set([].concat(ns == null ? [] : ns)); lines.forEach((l, i) => l.classList.toggle(cls, set.has(i + 1))); },
    annot(n, html, cls) {
      const l = lines[n - 1];
      if (!l) return;
      let a = $('.an', l);
      if (!html) { if (a) a.remove(); return; }
      if (!a) a = H('span', { class: 'an' }, l);
      a.className = 'an' + (cls ? ' ' + cls : '');
      a.innerHTML = html;
    },
    onLine(fn) { click = fn; bind(); },
    set(s) {
      text = dedent(s).replace(/⟦!?|⟧/g, '');
      pre.innerHTML = highlight(dedent(s), lang).map((l, i) => `<span class="ln" data-n="${i + 1}">${l.join('') || ' '}</span>`).join('');
      lines = $$('.ln', pre);
      bind();
    }
  };
  function bind() { if (click) lines.forEach((l, i) => { l.classList.add('click'); l.onclick = () => click(i + 1, l); }); }
  api.set(src);
  return api;
};

/* ---------- 触发器 / 锁存器符号 ----------
   (x, y) 为方框左上角；o = {w, h, d, q, latch, en, rst, label, cls}
   返回各引脚坐标：d、clk（锁存器为使能端）、q、r（复位端，方框底边中点） */
kit.dff = (g, x, y, o) => {
  o = o || {};
  const w = o.w || 64, h = o.h || 84;
  const gg = S('g', { class: 'ffsym' + (o.latch ? ' latch' : '') + (o.cls ? ' ' + o.cls : '') }, g);
  S('rect', { x, y, width: w, height: h, rx: 6, class: 'ff' }, gg);
  const yd = y + (o.dy || 24), yc = y + h - 22;
  kit.text(gg, x + 9, yd + 5, o.d || 'D', 'svgtxt s', 'start');
  kit.text(gg, x + w - 9, yd + 5, o.q || 'Q', 'svgtxt s', 'end');
  if (o.latch) kit.text(gg, x + 9, yc + 5, o.en || 'EN', 'svgtxt s', 'start');
  else S('path', { d: `M${x},${yc - 8} L${x + 11},${yc} L${x},${yc + 8}`, class: 'ffclk' }, gg);
  if (o.rst) kit.text(gg, x + w / 2, y + h - 7, o.rst, 'svgtxt s');
  if (o.label) kit.text(gg, x + w / 2, y - 9, o.label, 'svgtxt s');
  return { el: gg, d: [x, yd], clk: [x, yc], q: [x + w, yd], r: [x + w / 2, y + h], w, h };
};

/* ---------- 二选一多路选择器 ----------
   (x, y) 为左边中点；输入 0 在上、1 在下，选择端在底边 */
kit.mux = (g, x, y, o) => {
  o = o || {};
  const w = o.w || 40, h = o.h || 84, k = o.k || 14;
  const gg = S('g', { class: 'muxsym' + (o.cls ? ' ' + o.cls : '') }, g);
  S('path', { d: `M${x},${y - h / 2} L${x + w},${y - h / 2 + k} L${x + w},${y + h / 2 - k} L${x},${y + h / 2} Z`, class: 'mux' }, gg);
  const y0 = y - h / 4, y1 = y + h / 4;
  kit.text(gg, x + 7, y0 + 4, o.l0 || '0', 'svgtxt s', 'start');
  kit.text(gg, x + 7, y1 + 4, o.l1 || '1', 'svgtxt s', 'start');
  return { el: gg, in0: [x, y0], in1: [x, y1], out: [x + w, y], sel: [x + w / 2, y + h / 2 - k / 2] };
};

/* ---------- 带文字的方框 ----------
   txt 中的 \n 换行；返回 <g class="blk">，可加 hot / sel 类高亮 */
kit.blk = (g, x, y, w, h, txt, cls, rx) => {
  const gg = S('g', { class: 'blk' + (cls ? ' ' + cls : '') }, g);
  S('rect', { x, y, width: w, height: h, rx: rx == null ? 10 : rx }, gg);
  const parts = String(txt).split('\n');
  parts.forEach((t, k) => kit.text(gg, x + w / 2, y + h / 2 + 5 + (k - (parts.length - 1) / 2) * 19, t));
  return gg;
};
})();
