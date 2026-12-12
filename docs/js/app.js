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

/* ---------- GitHub 仓库里的 PDF 直链 ----------
 * 网站本身不部署 PDF（整个仓库有 2.9GB，超出 GitHub Pages 的 1GB 上限）。
 * 但每本书的 PDF 仍保存在 GitHub 仓库里，可以拿它做在线阅读与下载：
 *
 *   - ghReadUrl(path, size)  -> 在线阅读：
 *       ≤20MB  用 jsDelivr CDN（cdn.jsdelivr.net/gh/...，浏览器原生 PDF 查看器、可翻页/下载；
 *              它会给跨域响应头，pdf.js 也就用它渲染封面）。
 *       >20MB  用 GitHub 文件页（github.com/.../blob/main/...，GitHub 内置预览器）。
 *   - ghDownloadUrl(path, size) -> 下载：
 *       ≤20MB  用 jsDelivr；>20MB 用 GitHub 文件页（页内可下载）。
 *
 * 说明：GitHub 的 raw 域名（raw.githubusercontent.com / media.githubusercontent.com）
 * 在本机网络无法直连，且 media 端对仓库文件并不总是有效，所以这里优先用 jsDelivr
 * 这个 GitHub 官方镜像 CDN。文件名里的中文/空格都会做 URI 编码。
 */
const GH_OWNER = 'AsakawaUniversityofScience';
const GH_REPO  = 'AsakawaLib';
const GH_BRANCH = 'main';
// jsDelivr 对单文件有 20MB 上限，超过会报错，故 >20MB 回退到 GitHub 文件页。
const JSDELIVR_MAX = 20 * 1024 * 1024;

// GitHub 仓库固定写死在下面；从 URL 里猜 owner/repo 会出错（项目站路径是 /<repo>/
// 而非 /<owner>/<repo>，会把 repo 名误当成 owner）。本地(localhost/file:)也用它。
function ghParts() {
  return { owner: GH_OWNER, repo: GH_REPO, branch: GH_BRANCH };
}

function encPath(p) { return p.split('/').map((seg) => encodeURIComponent(seg)).join('/'); }

function ghReadUrl(path, size) {
  const { owner, repo, branch } = ghParts();
  const isRemoteAsset = path && !/^(https?:)?\/\//.test(path) && !/^(data|blob|javascript):/.test(path);
  if (isRemoteAsset && (size || 0) <= JSDELIVR_MAX) {
    return `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${branch}/${encPath(path)}`;
  }
  if (isRemoteAsset) {
    return `https://github.com/${owner}/${repo}/blob/${branch}/${encPath(path)}`;
  }
  return path; // 已经是绝对地址或本地相对地址
}

function ghDownloadUrl(path, size) { return ghReadUrl(path, size); }

function ghCoverUrl(path, size) {
  // 封面 pdf 用能跨域的 jsDelivr 直链；>20MB 或非 PDF 则返回 null（回退占位封面）。
  const { owner, repo, branch } = ghParts();
  const isPdf = path && path.toLowerCase().endsWith('.pdf');
  const isRemote = path && !/^(https?:)?\/\//.test(path) && !/^(data|blob|javascript):/.test(path);
  if (isRemote && isPdf && (size || 0) <= JSDELIVR_MAX) {
    return `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${branch}/${encPath(path)}`;
  }
  return null;
}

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
  // account menu
  const menuBtn = $('account-menu-btn');
  menuBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const menu = $('account-menu');
    if (menu.classList.contains('hidden')) openMenu(); else closeMenu();
  });
  $('menu-history').addEventListener('click', openHistory);
  $('menu-logout').addEventListener('click', () => {
    logout(); renderAuthChip(); toast('已退出登录');
  });
  document.addEventListener('click', (e) => {
    const menu = $('account-menu');
    if (!menu.classList.contains('hidden') && !menu.contains(e.target) && !menuBtn.contains(e.target)) {
      closeMenu();
    }
  });
  // 记录最近浏览：点击「在线阅读」时写入历史
  $('detail-read').addEventListener('click', (e) => {
    if (currentBook) pushHistory(currentBook, $('detail-read').getAttribute('href'));
  });
  $('detail-download').addEventListener('click', (e) => {
    if (currentBook) pushHistory(currentBook, $('detail-download').getAttribute('href'));
  });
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

  // 封面 pdf 优先用能跨域的 jsDelivr 直链渲染；超限或非 PDF 则回退占位封面。
  let pdfUrl = ghCoverUrl(b.path, b.size);
  if (!pdfUrl) pdfUrl = apiUrl(encodePath(b.path)); // 本地/兜底：相对路径（会失败则回退占位）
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

  // 「在线阅读」与「下载」指向 GitHub 仓库里该 PDF 的页面/镜像直链。
  // ≤20MB 用 jsDelivr（浏览器原生 PDF 查看器、可下载）；>20MB 用 GitHub 文件页（内置预览+下载）。
  let readUrl = null, dlUrl = null;
  if (b.path && b.path.toLowerCase().endsWith('.pdf')) {
    readUrl = ghReadUrl(b.path, b.size);
    dlUrl   = ghDownloadUrl(b.path, b.size);
  } else {
    readUrl = apiUrl(encodePath(b.path));
    dlUrl   = apiUrl(encodePath(b.path));
  }
  $('detail-read').setAttribute('href', readUrl);
  $('detail-read').setAttribute('data-gh', '1');
  $('detail-download').setAttribute('href', dlUrl);
  $('detail-download').setAttribute('data-gh', '1');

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
const HISTORY_KEY = 'asakawalib_recent';
const HISTORY_MAX = 50;

function recentHistory() {
  try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'); }
  catch (e) { return []; }
}
function pushHistory(b, url) {
  let hist = recentHistory().filter((h) => h.path !== b.path);
  hist.unshift({ path: b.path, title: b.title || b.titleRaw, url, when: Date.now() });
  hist = hist.slice(0, HISTORY_MAX);
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(hist)); } catch (e) {}
}

// 登录态存 localStorage。纯静态站无法做 GitHub OAuth，这里用 GitHub 公开 API
// 按用户名拉取「真实头像 + 名字」（以展示你的 GitHub 身份与浏览历史，物得到真账号头像）。
const SESSION_KEY = 'asakawalib_user';

function currentUser() {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); }
  catch (e) { return null; }
}

function logout() {
  localStorage.removeItem(SESSION_KEY);
}

function openMenu() {
  const menu = $('account-menu');
  const head = $('menu-head');
  const u = currentUser();
  head.innerHTML = '';
  if (u) {
    const nm = document.createElement('div'); nm.className = 'mh-name'; nm.textContent = u.name || u.login;
    const sb = document.createElement('div'); sb.className = 'mh-sub';  sb.textContent = '@' + u.login;
    head.appendChild(nm); head.appendChild(sb);
  }
  menu.classList.remove('hidden');
  $('account-menu-btn').setAttribute('aria-expanded', 'true');
}
function closeMenu() {
  $('account-menu').classList.add('hidden');
  $('account-menu-btn').setAttribute('aria-expanded', 'false');
}

function openHistory() {
  const hist = recentHistory();
  if (!hist.length) { toast('还没有浏览历史'); return; }
  closeMenu();
  // 简单地在弹层中展示最近记录
  buildHistoryPane(hist);
}

function buildHistoryPane(hist) {
  const old = document.getElementById('history-pane');
  if (old) old.remove();
  const pane = document.createElement('div');
  pane.id = 'history-pane';
  pane.className = 'history-pane';
  const wrap = document.createElement('div');
  wrap.className = 'history-wrap';
  const title = document.createElement('div');
  title.className = 'history-title';
  title.textContent = '最近浏览历史';
  wrap.appendChild(title);
  const closeBtn = document.createElement('button');
  closeBtn.className = 'ghost-btn history-close';
  closeBtn.textContent = '关闭';
  closeBtn.addEventListener('click', () => pane.remove());
  title.appendChild(closeBtn);
  // append body
  const body = document.createElement('div');
  body.className = 'history-body';
  hist.forEach((h) => {
    const row = document.createElement('div');
    row.className = 'history-row';
    const t = document.createElement('span');
    t.className = 'history-row-title';
    t.textContent = h.title;
    row.appendChild(t);
    row.addEventListener('click', () => { window.open(h.url, '_blank'); });
    body.appendChild(row);
  });
  wrap.appendChild(body);
  pane.appendChild(wrap);
  document.body.appendChild(pane);
}

function onLoginClick() {
  // 「折中」方案：无需后端、无需 OAuth，靠 GitHub 公开 API 取真实的头像与名字。
  // 用户输入自己的 GitHub 用户名 -> 从 https://api.github.com/users/<login>
  // 拿 avatar_url 和 name，存到本机 localStorage。浏览历史仍存本地。
  if (CONFIG.giscus.enabled) {
    toast('评论请用评论区内的 GitHub 登录');
    return;
  }
  const login = window.prompt('请输入你的 GitHub 用户名（将展示真实头像与名字）：', '');
  if (!login || !login.trim()) { toast('已取消登录'); return; }
  const q = login.trim().replace(/^@/, '');
  fetch('https://api.github.com/users/' + encodeURIComponent(q))
    .then((r) => {
      if (!r.ok) throw new Error(r.status === 404 ? '找不到该 GitHub 用户' : '查询失败');
      return r.json();
    })
    .then((u) => {
      if (!u || !u.login) throw new Error('查询结果无效');
      const user = {
        login: u.login,
        name: (u.name || u.login),
        avatar: u.avatar_url,
        htmlUrl: u.html_url,
        fetchedAt: Date.now(),
      };
      localStorage.setItem(SESSION_KEY, JSON.stringify(user));
      renderAuthChip();
      toast('已登录：@' + user.login);
    })
    .catch((e) => toast('登录失败：' + e.message));
}

function renderAuthChip() {
  const u = currentUser();
  const chip = $('user-chip');
  const loginBtn = $('login-btn');
  if (u) {
    chip.classList.remove('hidden');
    loginBtn.classList.add('hidden');
    $('user-name').textContent = u.name || u.login;
    $('user-name').title = '@' + u.login;
    $('user-avatar').src = u.avatar || 'https://github.com/identicons/' + encodeURIComponent(u.login) + '.png';
  } else {
    chip.classList.add('hidden');
    loginBtn.classList.remove('hidden');
  }
  closeMenu();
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
