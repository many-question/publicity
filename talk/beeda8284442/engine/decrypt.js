/* =====================================================================
   decrypt.js — 加密讲义浏览器端解密启动器（Web Crypto AES-256-GCM）
   配合 tools/publicity.py --encrypt / encrypt 生成的壳页面使用：
   - 支持 URL fragment (#k=密钥 / #k=密钥&s=页ID / #页ID&k=密钥) 与 query (?k=密钥)
   - 读取密钥后立即通过 history.replaceState 从地址栏抹除，不留历史与统计日志
   - 解密成功后将密钥缓存至 sessionStorage（按 deck scope 隔离），多章节翻页免重输
   - 全资源（HTML / CSS / JS / 图片 / SVG）解密后以 Blob URL 注入并按原序启动引擎
   ===================================================================== */
(() => {
'use strict';

const selfScript = document.currentScript;
if (!selfScript) return;

const PAYLOAD_URL = selfScript.dataset.payload;
const SCOPE = selfScript.dataset.scope || (location.pathname.replace(/[^/]*$/, '') || '/');
const LABEL = selfScript.dataset.label || '受保护的讲义';
const CF_TOKEN = (selfScript.dataset.cfToken || '').trim();
const STORE_KEY = 'slidesbp.key.' + SCOPE;
const MAGIC = 'SBE1';
const CONCURRENCY = 8;

const root = document.documentElement;
const darkQ = matchMedia('(prefers-color-scheme: dark)');

/* 提前恢复用户的浅/深色主题偏好，避免锁屏闪烁 */
try {
  const saved = localStorage.getItem('slidesbp.theme') || localStorage.getItem('rnlslides.theme');
  const parsed = saved ? JSON.parse(saved) : null;
  if (parsed === 'light' || parsed === 'dark') root.dataset.theme = parsed;
} catch (e) { /* storage unavailable */ }

/* ---------------- URL 密钥提取与同步抹除 ---------------- */
function parseAndScrubUrl() {
  let key = '';
  let dirty = false;

  const rawHash = location.hash ? location.hash.slice(1) : '';
  let newHash = location.hash;
  if (rawHash) {
    const parts = rawHash.split('&');
    const hasKey = parts.some(p => /^(?:k|key)=/.test(p));
    if (hasKey) {
      const kept = [];
      for (const part of parts) {
        const mKey = part.match(/^(?:k|key)=(.*)$/);
        if (mKey) {
          try { key = decodeURIComponent(mKey[1]); } catch (e) { key = mKey[1]; }
          dirty = true;
          continue;
        }
        const mSlide = part.match(/^(?:s|to)=(.*)$/);
        if (mSlide) {
          kept.push(mSlide[1]);
          continue;
        }
        if (part) kept.push(part);
      }
      newHash = kept.length ? '#' + kept.join('&') : '';
    }
  }

  const sp = new URLSearchParams(location.search);
  let newSearch = location.search;
  if (sp.has('k') || sp.has('key')) {
    if (!key) key = sp.get('k') || sp.get('key') || '';
    sp.delete('k');
    sp.delete('key');
    const qs = sp.toString();
    newSearch = qs ? '?' + qs : '';
    dirty = true;
  }

  if (dirty) {
    try {
      history.replaceState(history.state, '', location.pathname + newSearch + newHash);
    } catch (e) { /* ignore history restrictions */ }
  }
  return key.trim();
}

const initialUrlKey = parseAndScrubUrl();

/* 若配置了 Cloudflare Web Analytics，则在密钥已从 URL 抹除后再加载，且禁用 SPA 上报 */
if (CF_TOKEN && location.protocol.startsWith('http')) {
  const s = document.createElement('script');
  s.type = 'module';
  s.src = 'https://static.cloudflareinsights.com/beacon.min.js';
  s.setAttribute('data-cf-beacon', JSON.stringify({ token: CF_TOKEN, spa: false }));
  document.head.appendChild(s);
}

/* ---------------- sessionStorage 缓存 ---------------- */
function getStoredKey() {
  try { return (sessionStorage.getItem(STORE_KEY) || '').trim(); } catch (e) { return ''; }
}
function setStoredKey(k) {
  try { sessionStorage.setItem(STORE_KEY, k); } catch (e) { /* ignore */ }
}
function clearStoredKey() {
  try { sessionStorage.removeItem(STORE_KEY); } catch (e) { /* ignore */ }
}

/* ---------------- 锁屏 UI ---------------- */
const lockStyle = document.createElement('style');
lockStyle.textContent = `
.sb-lock {
  position: fixed; inset: 0; z-index: 9999;
  display: flex; align-items: center; justify-content: center;
  padding: 24px;
  background: var(--paper, #FBFBF9);
  color: var(--ink, #141416);
  font-family: var(--sans, system-ui, -apple-system, sans-serif);
}
.sb-lock-card {
  width: min(440px, 100%);
  padding: 34px 32px 30px;
  border-radius: 16px;
  background: var(--surface, #FFFFFF);
  border: 1px solid var(--line, rgba(20, 20, 22, .12));
  box-shadow: 0 20px 56px rgba(0, 0, 0, .08);
}
[data-theme="dark"] .sb-lock-card {
  box-shadow: 0 24px 64px rgba(0, 0, 0, .42);
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) .sb-lock-card {
    box-shadow: 0 24px 64px rgba(0, 0, 0, .42);
  }
}
.sb-lock-badge {
  width: 44px; height: 44px; border-radius: 12px;
  display: grid; place-items: center;
  margin-bottom: 18px;
  background: color-mix(in srgb, var(--accent, #E8590C) 12%, transparent);
  color: var(--accent, #E8590C);
}
.sb-lock-badge svg { width: 22px; height: 22px; stroke: currentColor; fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.sb-lock h1 {
  margin: 0 0 8px;
  font-size: 22px; font-weight: 700; line-height: 1.3;
  letter-spacing: -.01em;
}
.sb-lock p.sb-sub {
  margin: 0 0 22px;
  font-size: 14px; line-height: 1.6;
  color: var(--ink2, #52525B);
}
.sb-lock-form { display: flex; flex-direction: column; gap: 12px; }
.sb-input-row {
  position: relative; display: flex; align-items: center;
}
.sb-input {
  width: 100%; box-sizing: border-box;
  height: 44px; padding: 0 44px 0 14px;
  border-radius: 10px;
  border: 1px solid var(--line, rgba(20, 20, 22, .18));
  background: var(--paper, #FBFBF9);
  color: var(--ink, #141416);
  font-size: 15px; font-family: var(--mono, ui-monospace, SFMono-Regular, monospace);
  outline: none;
  transition: border-color .16s, box-shadow .16s;
}
.sb-input:focus {
  border-color: var(--accent, #E8590C);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent, #E8590C) 18%, transparent);
}
.sb-eye {
  position: absolute; right: 6px;
  width: 32px; height: 32px; border: 0; border-radius: 7px;
  background: transparent; color: var(--ink3, #71717A);
  display: grid; place-items: center; cursor: pointer;
}
.sb-eye:hover { color: var(--ink, #141416); background: var(--line-s, rgba(0, 0, 0, .05)); }
.sb-eye svg { width: 17px; height: 17px; stroke: currentColor; fill: none; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; }
.sb-btn {
  height: 44px; border: 0; border-radius: 10px;
  background: var(--accent, #E8590C); color: #fff;
  font-size: 15px; font-weight: 600; cursor: pointer;
  transition: filter .15s, opacity .15s;
}
.sb-btn:hover:not(:disabled) { filter: brightness(1.06); }
.sb-btn:disabled { opacity: .6; cursor: wait; }
.sb-msg {
  min-height: 20px; margin: 4px 0 0;
  font-size: 13px; line-height: 1.5;
  color: var(--ink2, #52525B);
}
.sb-msg.err { color: var(--err, #DC2626); }
.sb-busy {
  display: flex; align-items: center; gap: 12px;
  font-size: 15px; color: var(--ink2, #52525B);
}
.sb-spin {
  width: 20px; height: 20px; border-radius: 50%;
  border: 2.5px solid var(--line, rgba(20, 20, 22, .16));
  border-top-color: var(--accent, #E8590C);
  animation: sb-rot .75s linear infinite;
}
@keyframes sb-rot { to { transform: rotate(360deg); } }
.sb-lock-theme {
  position: fixed; top: 16px; right: 16px;
  width: 36px; height: 36px; border-radius: 999px;
  border: 1px solid var(--line, rgba(20, 20, 22, .14));
  background: var(--surface, #FFFFFF); color: var(--ink2, #52525B);
  display: grid; place-items: center; cursor: pointer;
}
.sb-lock-theme:hover { color: var(--ink, #141416); }
.sb-lock-theme svg { width: 16px; height: 16px; stroke: currentColor; fill: none; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; }
`;
document.head.appendChild(lockStyle);

const overlay = document.createElement('div');
overlay.className = 'sb-lock';
overlay.setAttribute('role', 'dialog');
overlay.setAttribute('aria-modal', 'true');
overlay.setAttribute('aria-label', LABEL);
document.body.appendChild(overlay);

let unlocked = false;
let busy = false;
let cachedPayloadBytes = null;

function toggleTheme() {
  const cur = root.dataset.theme || (darkQ.matches ? 'dark' : 'light');
  const next = cur === 'dark' ? 'light' : 'dark';
  root.dataset.theme = next;
  try { localStorage.setItem('slidesbp.theme', JSON.stringify(next)); } catch (e) { /* ignore */ }
}

function renderBusy(text) {
  overlay.innerHTML = '';
  const box = document.createElement('div');
  box.className = 'sb-busy';
  box.innerHTML = '<span class="sb-spin" aria-hidden="true"></span><span></span>';
  box.lastElementChild.textContent = text;
  overlay.appendChild(box);
}

function renderPrompt(errorMsg) {
  overlay.innerHTML = '';

  const themeBtn = document.createElement('button');
  themeBtn.type = 'button';
  themeBtn.className = 'sb-lock-theme';
  themeBtn.title = '切换浅色 / 深色外观';
  themeBtn.setAttribute('aria-label', '切换浅色 / 深色外观');
  themeBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
  themeBtn.addEventListener('click', toggleTheme);
  overlay.appendChild(themeBtn);

  const card = document.createElement('div');
  card.className = 'sb-lock-card';
  card.innerHTML = `
    <div class="sb-lock-badge" aria-hidden="true">
      <svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>
    </div>
    <h1></h1>
    <p class="sb-sub">请输入访问密钥，或使用带有密钥的分享链接打开本讲义。</p>
    <form class="sb-lock-form" autocomplete="off">
      <div class="sb-input-row">
        <input class="sb-input" type="password" name="key" placeholder="输入访问密钥" autocomplete="off" spellcheck="false" required>
        <button class="sb-eye" type="button" aria-label="显示或隐藏密钥" title="显示或隐藏密钥">
          <svg viewBox="0 0 24 24"><path d="M2 12s3.8-7 10-7 10 7 10 7-3.8 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>
        </button>
      </div>
      <button class="sb-btn" type="submit">解密并打开</button>
      <p class="sb-msg" role="status" aria-live="polite"></p>
    </form>
  `;
  card.querySelector('h1').textContent = LABEL;

  const form = card.querySelector('form');
  const input = card.querySelector('.sb-input');
  const eye = card.querySelector('.sb-eye');
  const btn = card.querySelector('.sb-btn');
  const msg = card.querySelector('.sb-msg');

  if (errorMsg) {
    msg.textContent = errorMsg;
    msg.classList.add('err');
  }

  eye.addEventListener('click', () => {
    input.type = input.type === 'password' ? 'text' : 'password';
    input.focus();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const k = input.value.trim();
    if (!k || busy) return;
    btn.disabled = true;
    msg.classList.remove('err');
    msg.textContent = '正在解密…';
    const ok = await attemptUnlock(k, {
      fromPrompt: true,
      onStatus(t) { msg.textContent = t; }
    });
    if (!ok) {
      btn.disabled = false;
      msg.classList.add('err');
      msg.textContent = '密钥不正确或文件校验失败，请重试。';
      input.select();
      input.focus();
    }
  });

  overlay.appendChild(card);
  setTimeout(() => input.focus(), 0);
}

function renderUnsupported(reason) {
  overlay.innerHTML = '';
  const card = document.createElement('div');
  card.className = 'sb-lock-card';
  card.innerHTML = `
    <div class="sb-lock-badge" aria-hidden="true">
      <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16.5h.01"/></svg>
    </div>
    <h1></h1>
    <p class="sb-sub"></p>
  `;
  card.querySelector('h1').textContent = LABEL;
  card.querySelector('.sb-sub').textContent = reason;
  overlay.appendChild(card);
}

/* ---------------- Web Crypto AES-256-GCM 解密 ---------------- */
const te = new TextEncoder();
const td = new TextDecoder();

async function fetchPayloadBytes() {
  if (cachedPayloadBytes) return cachedPayloadBytes;
  const resp = await fetch(PAYLOAD_URL, { cache: 'no-cache' });
  if (!resp.ok) throw new Error('无法加载加密数据（HTTP ' + resp.status + '）');
  cachedPayloadBytes = new Uint8Array(await resp.arrayBuffer());
  return cachedPayloadBytes;
}

async function deriveAesKey(passphrase, salt, iterations) {
  const baseKey = await crypto.subtle.importKey(
    'raw', te.encode(passphrase), 'PBKDF2', false, ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );
}

async function gunzipBytes(bytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('当前浏览器不支持 gzip 解压，请升级浏览器。');
  }
  const ds = new DecompressionStream('gzip');
  const writer = ds.writable.getWriter();
  writer.write(bytes);
  writer.close();
  const buf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(buf);
}

async function decryptPagePayload(passphrase) {
  const raw = await fetchPayloadBytes();
  if (raw.byteLength < 38 + 16) throw new Error('加密文件格式损坏');
  const magic = td.decode(raw.subarray(0, 4));
  if (magic !== MAGIC) throw new Error('未知加密格式：' + magic);

  const flags = raw[4];
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const iterations = dv.getUint32(6, false);
  const salt = raw.subarray(10, 26);
  const iv = raw.subarray(26, 38);
  const aad = raw.subarray(0, 26);
  const ct = raw.subarray(38);

  const aesKey = await deriveAesKey(passphrase, salt, iterations);
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: aad },
    aesKey,
    ct
  );
  let plainBytes = new Uint8Array(plainBuf);
  if (flags & 1) plainBytes = await gunzipBytes(plainBytes);
  const payload = JSON.parse(td.decode(plainBytes));
  return { payload, aesKey };
}

async function decryptAssetToBlobUrl(aesKey, encRelPath, mime) {
  const resp = await fetch(encRelPath);
  if (!resp.ok) throw new Error('资源加载失败：' + encRelPath + ' (HTTP ' + resp.status + ')');
  const raw = new Uint8Array(await resp.arrayBuffer());
  if (raw.byteLength < 12 + 16) throw new Error('加密资源损坏：' + encRelPath);
  const iv = raw.subarray(0, 12);
  const ct = raw.subarray(12);
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: te.encode(encRelPath) },
    aesKey,
    ct
  );
  const blob = new Blob([plainBuf], { type: mime || 'application/octet-stream' });
  return URL.createObjectURL(blob);
}

async function decryptAllAssets(aesKey, assetsMap, onProgress) {
  const entries = Object.entries(assetsMap || {});
  const blobMap = Object.create(null);
  if (!entries.length) return blobMap;

  let done = 0;
  let nextIdx = 0;
  async function worker() {
    while (nextIdx < entries.length) {
      const idx = nextIdx++;
      const [origPath, info] = entries[idx];
      blobMap[origPath] = await decryptAssetToBlobUrl(aesKey, info.file, info.mime);
      done++;
      if (onProgress) onProgress(done, entries.length);
    }
  }
  const workers = Array.from({ length: Math.min(CONCURRENCY, entries.length) }, worker);
  await Promise.all(workers);
  return blobMap;
}

/* ---------------- 路径替换与页面还原 ---------------- */
function normalizeRel(u) {
  let s = String(u || '').trim();
  let suffix = '';
  const cut = s.search(/[?#]/);
  if (cut >= 0) {
    suffix = s.slice(cut);
    s = s.slice(0, cut);
  }
  s = s.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
  return { path: s, suffix };
}

function lookupBlob(rawUrl, blobMap) {
  if (!rawUrl || /^(?:https?:|data:|blob:|mailto:|#)/i.test(rawUrl.trim())) return null;
  const { path, suffix } = normalizeRel(rawUrl);
  if (Object.prototype.hasOwnProperty.call(blobMap, path)) {
    return blobMap[path] + suffix;
  }
  return null;
}

function rewriteCssUrls(cssText, blobMap) {
  if (!cssText) return cssText;
  return cssText.replace(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/g, (full, q, target) => {
    const repl = lookupBlob(target, blobMap);
    return repl ? `url("${repl}")` : full;
  });
}

function rewriteSrcset(val, blobMap) {
  return val.split(',').map(item => {
    const trimmed = item.trim();
    if (!trimmed) return item;
    const parts = trimmed.split(/\s+/);
    const repl = lookupBlob(parts[0], blobMap);
    if (repl) parts[0] = repl;
    return parts.join(' ');
  }).join(', ');
}

function rewriteDomAssets(fragment, blobMap) {
  const attrs = ['src', 'poster', 'data', 'href', 'xlink:href'];
  const all = fragment.querySelectorAll('*');
  for (const el of all) {
    for (const a of attrs) {
      if (!el.hasAttribute(a)) continue;
      // <a href="ch1.html"> 不替换普通链接，只替换已加密的媒体/资源
      const val = el.getAttribute(a);
      const repl = lookupBlob(val, blobMap);
      if (repl) el.setAttribute(a, repl);
    }
    if (el.hasAttribute('srcset')) {
      el.setAttribute('srcset', rewriteSrcset(el.getAttribute('srcset'), blobMap));
    }
    if (el.hasAttribute('style') && el.getAttribute('style').includes('url(')) {
      el.setAttribute('style', rewriteCssUrls(el.getAttribute('style'), blobMap));
    }
  }
}

function rewriteJsAssets(code, blobMap) {
  let out = code;
  for (const [origPath, blobUrl] of Object.entries(blobMap)) {
    if (!out.includes(origPath)) continue;
    const esc = origPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`(['"])(?:\\./)?${esc}\\1`, 'g'), (_, q) => q + blobUrl + q);
  }
  return out;
}

function loadExternalScript(spec) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    if (spec.type) s.type = spec.type;
    s.src = spec.src;
    s.async = false;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('脚本加载失败：' + spec.src));
    document.body.appendChild(s);
  });
}

function loadExternalStyle(href) {
  return new Promise((resolve) => {
    for (const ln of document.querySelectorAll('link[rel="stylesheet"]')) {
      if (ln.getAttribute('href') === href) return resolve();
    }
    const ln = document.createElement('link');
    ln.rel = 'stylesheet';
    ln.href = href;
    ln.onload = () => resolve();
    ln.onerror = () => resolve();
    document.head.appendChild(ln);
  });
}

async function hydratePage(payload, blobMap) {
  window.__DECK_ASSETS = blobMap;

  if (payload.lang) root.lang = payload.lang;
  if (payload.title) document.title = payload.title;

  for (const m of payload.metas || []) {
    const meta = document.createElement('meta');
    for (const [k, v] of Object.entries(m)) meta.setAttribute(k, v);
    document.head.appendChild(meta);
  }

  if (payload.icon) {
    const ln = document.createElement('link');
    ln.rel = 'icon';
    ln.href = lookupBlob(payload.icon, blobMap) || payload.icon;
    document.head.appendChild(ln);
  }

  for (const st of payload.styles || []) {
    if (st.kind === 'external') {
      await loadExternalStyle(st.href);
    } else if (st.kind === 'inline') {
      const style = document.createElement('style');
      style.textContent = rewriteCssUrls(st.css, blobMap);
      document.head.appendChild(style);
    }
  }

  for (const [k, v] of Object.entries(payload.bodyAttrs || {})) {
    document.body.setAttribute(k, v);
  }

  const tpl = document.createElement('template');
  tpl.innerHTML = payload.bodyHtml || '';
  rewriteDomAssets(tpl.content, blobMap);

  overlay.remove();
  lockStyle.remove();
  document.body.appendChild(tpl.content);

  window.__DECK_MANUAL_BOOT = true;
  for (const sc of payload.scripts || []) {
    if (sc.kind === 'external') {
      await loadExternalScript(sc);
    } else if (sc.kind === 'inline') {
      const s = document.createElement('script');
      if (sc.type) s.type = sc.type;
      s.textContent = rewriteJsAssets(sc.code, blobMap);
      document.body.appendChild(s);
    }
  }

  if (window.DECK && typeof window.DECK.boot === 'function') {
    window.DECK.boot();
  } else {
    document.dispatchEvent(new Event('DOMContentLoaded', { bubbles: true }));
  }
}

async function attemptUnlock(passphrase, opts = {}) {
  if (unlocked || busy) return false;
  busy = true;
  try {
    const { payload, aesKey } = await decryptPagePayload(passphrase);
    setStoredKey(passphrase);
    const totalAssets = Object.keys(payload.assets || {}).length;
    let blobMap = Object.create(null);
    if (totalAssets > 0) {
      const report = opts.onStatus || (t => renderBusy(t));
      report(`已验证密钥，正在解密资源（0/${totalAssets}）…`);
      blobMap = await decryptAllAssets(aesKey, payload.assets, (done, tot) => {
        report(`正在解密资源（${done}/${tot}）…`);
      });
    }
    unlocked = true;
    await hydratePage(payload, blobMap);
    return true;
  } catch (err) {
    if (!opts.fromPrompt) clearStoredKey();
    if (err && err.name !== 'OperationError') {
      console.error('[decrypt]', err);
    }
    return false;
  } finally {
    busy = false;
  }
}

/* ---------------- 启动流程 ---------------- */
async function start() {
  if (!PAYLOAD_URL) {
    renderUnsupported('页面缺少加密载荷配置（data-payload）。');
    return;
  }
  if (!window.crypto || !window.crypto.subtle) {
    renderUnsupported('当前访问协议不支持 Web Crypto 解密。请通过 HTTPS 网址或本地 HTTP 服务（如 http://127.0.0.1）打开，不要直接双击 file:// 文件。');
    return;
  }

  const candidateKey = initialUrlKey || getStoredKey();
  if (candidateKey) {
    renderBusy('正在解密讲义…');
    const ok = await attemptUnlock(candidateKey);
    if (ok) return;
    renderPrompt(initialUrlKey ? '链接中的密钥不正确，请核对或手动输入。' : '');
  } else {
    renderPrompt('');
  }

  /* 允许在锁屏界面直接于地址栏追加 #k=... 解锁 */
  window.addEventListener('hashchange', async () => {
    if (unlocked || busy) return;
    const k = parseAndScrubUrl();
    if (!k) return;
    renderBusy('正在解密讲义…');
    const ok = await attemptUnlock(k);
    if (!ok) renderPrompt('链接中的密钥不正确，请核对或手动输入。');
  });
}

start();
})();
