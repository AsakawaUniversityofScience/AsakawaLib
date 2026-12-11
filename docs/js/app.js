/* AsakawaLib — catalog + cover rendering + comments
 * Uses pdf.js (js/pdf.min.mjs) to render each PDF's first page as a cover.
 * Uses Giscus (GitHub Discussions) for GitHub-login comments under each book.
 */
import * as pdfjsLib from './pdf.min.mjs';

/* ---------- CONFIG (edit me before enabling comments) ---------- */
const CONFIG = {
  dataUrl: 'data/books.json',
  // Giscus — enable after configuring GitHub Discussions on the repo.
  giscus: {
    enabled: true,            // flip to true once repoId/categoryId are set
    repo: 'AsakawaUniversityofScience/AsakawaLib',
    repoId: 'R_kgDOSzQd4w',                // e.g. 'R_kgDO...'
    category: 'Books',
    categoryId: 'DIC_kwDOSzQd484DNOiW',            // e.g. 'DIC_kwDO...'
    mapping: 'specific',       // each book = one discussion thread
    strict: '0',
    reactionsEnabled: '1',
    emitMetadata: '0',
    inputPosition: 'top',
    theme: 'light',
    lang: 'zh-CN',
  },
};

/* Resolve the site's base path (GitHub Pages project sites live under /<repo>/). */
const segments = location.pathname.split('/').filter(Boolean);
if (segments.length && /index\.html?$/i.test(segments[segments.length - 1])) segments.pop();
const BASE = segments.length ? '/' + segments.join('/') + '/' : '/';
function apiUrl(p) { return BASE + p; }

/* ---------- State ---------- */
let DATA = null;
let activeCat = null;   // null = all
let query = '';
let sortMode = 'default';
let currentBook = null;

/* ---------- Elements ---------- */
const $ = (id) => document.getElementById(id);
const grid = $('book-grid');
const chips = $('category-chips');
const searchInput = $('search-input');
const resultMeta = $('result-meta');
const emptyState = $('empty-state');
const views = document.querySelectorAll('.view');

/* ---------- Init ---------- */
init().catch((e) => {
  console.error(e);
  toast('初始化失败：' + e.message);
});

async function init() {
  applyTheme(getStoredTheme(), false);
  bindEvents();
  await loadData();
  renderChips();
  applyFiltersAndRender();
  setupPdfJs();
  renderAuthChip();
}

function bindEvents() {
  document.querySelectorAll('.nav-item').forEach((b) =>
    b.addEventListener('click', () => switchView(b.dataset.view))
  );
  $('brand').addEventListener('click', () => switchView('browse'));
  searchInput.addEventListener('input', () => {
    query = searchInput.value.trim().toLowerCase();
    $('search-clear').classList.toggle('hidden', !searchInput.value);
    applyFiltersAndRender();
  });
  $('search-clear').addEventListener('click', () => {
    searchInput.value = '';
    query = '';
    $('search-clear').classList.add('hidden');
    applyFiltersAndRender();
  });
  $('empty-reset').addEventListener('click', () => {
    activeCat = null; query = ''; searchInput.value = '';
    $('search-clear').classList.add('hidden');
    renderChips(); applyFiltersAndRender();
  });
  $('detail-back').addEventListener('click', () => switchView('browse'));
  $('login-btn').addEventListener('click', onLoginClick);
  $('theme-toggle').addEventListener('click', cycleTheme);
  $('sort-select').addEventListener('change', (e) => {
    sortMode = e.target.value;
    applyFiltersAndRender();
  });
}

/* ---------- Theme ---------- */
function getStoredTheme() {
  try { return localStorage.getItem('theme') || 'auto'; } catch (e) { return 'auto'; }
}
function applyTheme(mode, persist) {
  document.documentElement.setAttribute('data-theme', mode);
  const btn = $('theme-toggle');
  btn.textContent = mode === 'dark' ? '☀️' : (mode === 'light' ? '🌙' : '🌓');
  btn.title = mode === 'dark' ? '切换到浅色' : (mode === 'light' ? '跟随系统' : '切换到深色');
  $('theme-color').setAttribute('content', mode === 'dark' ? '#1c1c1e' : '#f5f5f7');
  if (persist) { try { localStorage.setItem('theme', mode); } catch (e) {} }
}
function cycleTheme() {
  const order = { auto: 'light', light: 'dark', dark: 'auto' };
  const cur = document.documentElement.getAttribute('data-theme') || 'auto';
  applyTheme(order[cur] || 'dark', true);
}

function switchView(name) {
  views.forEach((v) => v.classList.remove('active'));
  const map = { browse: 'view-browse', about: 'view-about', detail: 'view-detail' };
  document.getElementById(map[name] || 'view-browse').classList.add('active');
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
  if (name === 'browse') window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function loadData() {
  if (DATA) return;
  const res = await fetch(apiUrl(CONFIG.dataUrl));
  if (!res.ok) throw new Error('加载书籍数据失败 (' + res.status + ')');
  DATA = await res.json();
  $('book-count-footer').textContent = '共 ' + DATA.total + ' 本';
}

/* ---------- Categories ---------- */
function renderChips() {
  chips.innerHTML = '';
  const all = document.createElement('button');
  all.className = 'chip' + (activeCat === null ? ' active' : '');
  all.textContent = '全部';
  all.addEventListener('click', () => { activeCat = null; renderChips(); applyFiltersAndRender(); });
  chips.appendChild(all);

  DATA.categories.forEach((c) => {
    const b = document.createElement('button');
    b.className = 'chip' + (activeCat === c.id ? ' active' : '');
    b.innerHTML = escapeHtml(c.name) + '<span class="cnt">' + c.count + '</span>';
    b.title = c.nameEn;
    b.addEventListener('click', () => {
      activeCat = (activeCat === c.id ? null : c.id);
      renderChips(); applyFiltersAndRender();
    });
    chips.appendChild(b);
  });
}

/* ---------- Filter + render ---------- */
function applyFiltersAndRender() {
  if (!DATA) return;
  let list = DATA.books;
  if (activeCat) list = list.filter((b) => b.categoryId === activeCat);
  if (query) {
    list = list.filter((b) => {
      const hay = (b.title + ' ' + (b.author || '') + ' ' + b.category + ' ' +
        b.categoryEn + ' ' + (b.titleRaw || '') + ' ' + (b.tags || []).join(' '))
        .toLowerCase();
      return query.split(/\s+/).every((t) => hay.includes(t));
    });
  }
  renderGrid(list);
  const parts = [];
  if (activeCat) { const c = DATA.categories.find((x) => x.id === activeCat); if (c) parts.push(c.name); }
  if (query) parts.push('“' + searchInput.value.trim() + '”');
  resultMeta.textContent = parts.length ? (parts.join(' · ') + ' — 共 ' + list.length + ' 本') : '';
  emptyState.hidden = list.length !== 0;
}
/* ---------- Sorting ---------- */
const collator = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' });
function sortBooks(list) {
  const arr = list.slice();
  switch (sortMode) {
    case 'title-asc': arr.sort((a, b) => collator.compare(a.title, b.title)); break;
    case 'title-desc': arr.sort((a, b) => collator.compare(b.title, a.title)); break;
    case 'author': arr.sort((a, b) => collator.compare(a.author || '', b.author || '') || collator.compare(a.title, b.title)); break;
    case 'size-desc': arr.sort((a, b) => (b.size || 0) - (a.size || 0)); break;
    case 'size-asc': arr.sort((a, b) => (a.size || 0) - (b.size || 0)); break;
  }
  return arr;
}

function renderGrid(list) {
  grid.innerHTML = '';
  list.forEach((b) => grid.appendChild(makeCard(b)));
}

function makeCard(b) {
  const card = document.createElement('div');
  card.className = 'card';
  card.dataset.path = b.path;

  const fb = document.createElement('span');
  fb.className = 'cat-badge';
  fb.textContent = b.category;

  const cover = document.createElement('div');
  cover.className = 'coverbox';
  cover.appendChild(fb);

  const title = document.createElement('div');
  title.className = 'card-title';
  title.textContent = b.title;

  const author = document.createElement('div');
  author.className = 'card-author';
  author.textContent = b.author || b.categoryEn;

  const size = document.createElement('div');
  size.className = 'size';
  size.textContent = b.sizeHuman;

  card.appendChild(cover);
  card.appendChild(title);
  card.appendChild(author);
  card.appendChild(size);

  attachCover(cover, b);
  card.addEventListener('click', () => openDetail(b));
  return card;
}


/* ---------- Cover rendering via pdf.js ---------- */
const coverCache = new Map();    // path -> dataURL
const coverLoading = new Map();  // path -> Promise
let pdfjsReady = false;

function setupPdfJs() {
  try {
    pdfjsLib.GlobalWorkerOptions.workerSrc = apiUrl('js/pdf.worker.min.mjs');
    pdfjsReady = true;
  } catch (e) {
    console.warn('pdf.js 设置失败（离线环境将显示占位封面）', e);
  }
}

function encodePath(p) {
  return p.split('/').map((seg) => encodeURIComponent(seg)).join('/');
}

function attachCover(cover, b) {
  if (coverCache.has(b.path)) { setCover(cover, coverCache.get(b.path)); return; }

  if (!pdfjsReady) { hideSpin(cover); showFallback(cover, b); return; }

  showSpin(cover);

  if (coverLoading.has(b.path)) {
    coverLoading.get(b.path).then((u) => setCover(cover, u)).catch(() => showFallback(cover, b));
    return;
  }

  const pdfUrl = apiUrl(encodePath(b.path));
  const p = pdfjsLib.getDocument({ url: pdfUrl }).promise
    .then((doc) => doc.getPage(1))
    .then((page) => {
      const vp = page.getViewport({ scale: 1 });
      const scale = 420 / vp.width;
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      return page.render({ canvasContext: canvas.getContext('2d'), viewport })
        .promise.then(() => canvas.toDataURL('image/jpeg', 0.85));
    })
    .then((url) => { coverCache.set(b.path, url); return url; })
    .catch((e) => { console.warn('封面渲染失败', b.path, e); throw e; })
    .finally(() => coverLoading.delete(b.path));

  coverLoading.set(b.path, p);
  p.then((u) => setCover(cover, u)).catch(() => showFallback(cover, b));
}

function showSpin(cover) {
  const s = document.createElement('div');
  s.className = 'cover-spin';
  cover.appendChild(s);
}
function hideSpin(cover) {
  const s = cover.querySelector('.cover-spin');
  if (s) s.remove();
}

function setCover(cover, url) {
  hideSpin(cover);
  const img = document.createElement('img');
  img.src = url;
  img.alt = '';
  img.loading = 'lazy';
  cover.appendChild(img);
}

function initialOf(s) {
  const str = String(s || '').trim().replace(/^[《（(\["']+/, '');
  const ch = str.slice(0, 1);
  if (!ch) return '📕';
  if (/[A-Za-z0-9]/.test(ch)) return ch.toUpperCase();
  if (ch.length === 1) return ch; // CJK
  return '📕';
}

function showFallback(cover, b) {
  hideSpin(cover);
  // remove an existing placeholder if re-render happens
  const old = cover.querySelector('.cover-fallback');
  if (old) old.remove();
  const f = document.createElement('div');
  f.className = 'cover-fallback show';
  const letter = document.createElement('div');
  letter.className = 'fallback-letter';
  letter.textContent = initialOf(b && (b.title || b.titleRaw));
  f.appendChild(letter);
  cover.appendChild(f);
}

/* ---------- Detail ---------- */
function openDetail(b) {
  currentBook = b;
  switchView('detail');

  const cover = $('detail-cover');
  cover.innerHTML = '';
  const box = document.createElement('div');
  box.style.width = '100%';
  box.style.height = '100%';
  cover.appendChild(box);
  attachCover(box, b);

  const tags = $('detail-tags');
  tags.innerHTML = '';
  const c = DATA.categories.find((x) => x.id === b.categoryId);
  const tag = document.createElement('span');
  tag.className = 'chip active';
  tag.textContent = c ? c.name : b.category;
  tags.appendChild(tag);

  $('detail-title').textContent = b.title;
  $('detail-author').textContent = b.author ? '作者 · ' + b.author : '';

  const meta = $('detail-meta');
  meta.innerHTML = '';
  meta.appendChild(metaRow('分类', c ? (c.name + ' · ' + c.nameEn) : b.category));
  meta.appendChild(metaRow('大小', b.sizeHuman));
  meta.appendChild(metaRow('格式', 'PDF'));
  meta.appendChild(metaRow('路径', b.subdir));

  const pdfUrl = apiUrl(encodePath(b.path));
  $('detail-read').setAttribute('href', pdfUrl);
  $('detail-download').setAttribute('href', pdfUrl);

  const desc = $('detail-desc');
  desc.innerHTML = '';
  const d = document.createElement('div');
  d.innerHTML =
    '<h4>书籍信息</h4>' +
    infoLine('文件名', b.titleRaw) +
    '<p style="margin-top:10px">点击「在线阅读」即可在浏览器中打开整本教材。登录后在下方评论区可分享你的阅读笔记与心得。</p>';
  desc.appendChild(d);

  setupComments(b);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function metaRow(k, v) {
  const row = document.createElement('div');
  row.className = 'row';
  const kk = document.createElement('span');
  kk.className = 'k'; kk.textContent = k;
  const vv = document.createElement('span');
  vv.className = 'value'; vv.textContent = v;
  row.appendChild(kk); row.appendChild(vv);
  return row;
}

function infoLine(k, v) {
  return '<div class="info-row"><span class="label">' + escapeHtml(k) +
    '</span><span class="value">' + escapeHtml(v) + '</span></div>';
}

/* ---------- Comments (Giscus — GitHub login) ---------- */
function setupComments(b) {
  const host = $('comments');
  host.innerHTML = '<h2>💬 评论区</h2>' +
    '<div class="sub">使用你的 GitHub 账号登录，在每本书下交流阅读心得与笔记。</div>';

  const cfg = CONFIG.giscus;
  if (!cfg.enabled || !cfg.repoId || !cfg.categoryId) {
    const msg = document.createElement('p');
    msg.style.cssText = 'font-size:13px;color:var(--ink-3);border:1px dashed var(--line);border-radius:12px;padding:14px;';
    msg.textContent = '评论功能需要先在仓库启用 GitHub Discussions 并填写本页顶部的 Giscus 配置（见 README / 关于页）。当前为展示状态。';
    host.appendChild(msg);
    return;
  }

  // If giscus already loaded, refresh its iframe to show this book's thread.
  let iframe = host.querySelector('iframe');
  if (iframe) {
    const src = iframe.getAttribute('src') || '';
    iframe.setAttribute('src', src.replace(/term=[^&]*/, 'term=' + encodeURIComponent(b.path)));
    return;
  }

  const s = document.createElement('script');
  s.src = 'https://giscus.app/client.js';
  s.setAttribute('data-repo', cfg.repo);
  s.setAttribute('data-repo-id', cfg.repoId);
  s.setAttribute('data-category', cfg.category);
  s.setAttribute('data-category-id', cfg.categoryId);
  s.setAttribute('data-mapping', cfg.mapping);
  s.setAttribute('data-strict', cfg.strict);
  s.setAttribute('data-reactions-enabled', cfg.reactionsEnabled);
  s.setAttribute('data-emit-metadata', cfg.emitMetadata);
  s.setAttribute('data-input-position', cfg.inputPosition);
  s.setAttribute('data-theme', cfg.theme);
  s.setAttribute('data-lang', cfg.lang);
  s.setAttribute('data-term', b.path);
  s.async = true;
  host.appendChild(s);
}

/* ---------- Auth chip ---------- */
function onLoginClick() {
  const cfg = CONFIG.giscus;
  if (cfg.enabled) {
    toast('登录通过评论区顶部的 GitHub 登录按钮完成');
  } else {
    toast('评论功能尚未启用：配置 Giscus 后即可用 GitHub 登录评论');
  }
}

function renderAuthChip() {
  // With Giscus, the GitHub identity lives inside the comment iframe;
  // we keep the local chip hidden unless you wire up extra identity tracking.
  $('user-chip').classList.add('hidden');
}

/* ---------- Helpers ---------- */
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

let toastTimer;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
}
