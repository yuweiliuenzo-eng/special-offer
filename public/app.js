const PAGE_SIZE = 36;
const FAVORITES_KEY = 'steam_deals_favorites_v1';
const THEME_KEY = 'steam_deals_theme_v1';
const VIEW_KEY = 'steam_deals_view_v1';
const SVG_NS = 'http://www.w3.org/2000/svg';

const POSITIVE_SUMMARIES = new Set(['壓倒性好評', '極度好評', '特別好評']);

const FALLBACK_SVG =
  'data:image/svg+xml;charset=UTF-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 460 215">' +
      '<rect width="460" height="215" fill="#131921"/>' +
      '<text x="230" y="114" fill="#647688" font-family="sans-serif" font-size="16" text-anchor="middle">No Image</text>' +
    '</svg>'
  );

const state = {
  rawData: null,
  deals: [],
  favorites: loadFavorites(),
  view: loadView(),
  page: 1,
  filters: {
    query: '',
    maxPrice: '',
    minDiscount: 0,
    sort: 'rank',
    onlyTChinese: false,
    onlyPositive: false,
    onlyTrackedLow: false,
    onlyFavorites: false,
  },
};

const els = {
  themeToggle: document.getElementById('theme-toggle'),
  iconSun: document.getElementById('icon-sun'),
  iconMoon: document.getElementById('icon-moon'),
  statusUpdated: document.getElementById('status-updated'),
  statusActiveCount: document.getElementById('status-active-count'),
  statusExpiredWrap: document.getElementById('status-expired-wrap'),
  statusExpiredCount: document.getElementById('status-expired-count'),
  searchInput: document.getElementById('search-input'),
  priceSelect: document.getElementById('price-select'),
  discountSelect: document.getElementById('discount-select'),
  sortSelect: document.getElementById('sort-select'),
  chipTChinese: document.getElementById('chip-tchinese'),
  chipPositive: document.getElementById('chip-positive'),
  chipLow: document.getElementById('chip-low'),
  chipFavorites: document.getElementById('chip-favorites'),
  favCount: document.getElementById('fav-count'),
  resetFilters: document.getElementById('reset-filters'),
  emptyResetBtn: document.getElementById('empty-reset-btn'),
  viewGrid: document.getElementById('view-grid'),
  viewList: document.getElementById('view-list'),
  listHeader: document.getElementById('list-header'),
  resultsSummary: document.getElementById('results-summary'),
  pageIndicator: document.getElementById('page-indicator'),
  errorBanner: document.getElementById('error-banner'),
  dealsContainer: document.getElementById('deals-container'),
  emptyState: document.getElementById('empty-state'),
  pagination: document.getElementById('pagination'),
};

function loadFavorites() {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return new Set(Array.isArray(arr) ? arr.map(Number).filter(Number.isFinite) : []);
  } catch {
    return new Set();
  }
}

function saveFavorites() {
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify([...state.favorites]));
  } catch {
    // Ignore storage errors
  }
}

function loadView() {
  try {
    return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

function setView(view) {
  state.view = view === 'list' ? 'list' : 'grid';
  els.viewGrid.setAttribute('aria-pressed', String(state.view === 'grid'));
  els.viewList.setAttribute('aria-pressed', String(state.view === 'list'));
  try {
    localStorage.setItem(VIEW_KEY, state.view);
  } catch {
    // Ignore storage errors
  }
  render();
}

function applyTheme(theme) {
  const safeTheme = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', safeTheme);
  els.iconSun.hidden = safeTheme === 'light';
  els.iconMoon.hidden = safeTheme !== 'light';
  const nextLabel = safeTheme === 'light' ? '切換為深色' : '切換為淺色';
  els.themeToggle.title = nextLabel;
  els.themeToggle.setAttribute('aria-label', nextLabel);
  try {
    localStorage.setItem(THEME_KEY, safeTheme);
  } catch {
    // Ignore storage errors
  }
}

function initTheme() {
  let saved = 'dark';
  try {
    saved = localStorage.getItem(THEME_KEY) || 'dark';
  } catch {
    saved = 'dark';
  }
  applyTheme(saved);
}

function createBookmarkIcon(filled) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('fill', filled ? 'currentColor' : 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', 'M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z');
  svg.appendChild(path);
  return svg;
}

function formatTwd(amount) {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return '-';
  return `NT$${amount.toLocaleString('zh-TW')}`;
}

function formatCompactCount(count) {
  if (typeof count !== 'number' || !Number.isFinite(count)) return '';
  if (count >= 10000) {
    return `${(count / 10000).toFixed(1).replace(/\.0$/, '')}萬`;
  }
  return count.toLocaleString('zh-TW');
}

function formatRelativeTime(isoString) {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '時間未知';
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));

  let relative = '剛剛';
  if (diffSec >= 86400) {
    relative = `${Math.floor(diffSec / 86400)} 天前`;
  } else if (diffSec >= 3600) {
    relative = `${Math.floor(diffSec / 3600)} 小時前`;
  } else if (diffSec >= 60) {
    relative = `${Math.floor(diffSec / 60)} 分鐘前`;
  }

  const twTime = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);

  return `更新 ${relative} (${twTime})`;
}

function formatTaipeiTime(unixSec) {
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(unixSec * 1000));
}

function formatCountdown(expirationSec, nowMs) {
  if (!expirationSec) return { text: '—', isUrgent: false };
  const remainingMs = expirationSec * 1000 - nowMs;
  if (remainingMs <= 0) return { text: '已結束', isUrgent: true };

  const totalMinutes = Math.ceil(remainingMs / 60000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const mins = totalMinutes % 60;
  const isUrgent = remainingMs < 24 * 60 * 60 * 1000;

  if (days > 0) {
    return { text: `剩 ${days}天${hours}時`, isUrgent };
  }
  if (hours > 0) {
    return { text: `剩 ${hours}時${mins}分`, isUrgent };
  }
  return { text: `剩 ${Math.max(1, mins)}分`, isUrgent: true };
}

function getReviewTone(summary, percent) {
  if (POSITIVE_SUMMARIES.has(summary) || (typeof percent === 'number' && percent >= 80)) {
    return 'is-positive';
  }
  if ((summary || '').includes('褒貶不一') || (typeof percent === 'number' && percent >= 40 && percent < 70)) {
    return 'is-mixed';
  }
  if ((summary || '').includes('負評') || (typeof percent === 'number' && percent < 40)) {
    return 'is-negative';
  }
  return '';
}

function getActiveDeals(nowMs) {
  const active = [];
  let hiddenExpired = 0;

  for (const deal of state.deals) {
    if (deal.discountExpiration && deal.discountExpiration * 1000 <= nowMs) {
      hiddenExpired += 1;
      continue;
    }
    active.push(deal);
  }

  return { active, hiddenExpired };
}

function applyFiltersAndSort(activeDeals) {
  const { query, maxPrice, minDiscount, sort, onlyTChinese, onlyPositive, onlyTrackedLow, onlyFavorites } =
    state.filters;
  const q = query.trim().toLowerCase();
  const maxPriceNum = maxPrice ? Number(maxPrice) : null;

  const filtered = activeDeals.filter((deal) => {
    if (q) {
      const nameMatch = (deal.name || '').toLowerCase().includes(q);
      const idMatch = String(deal.appid).includes(q);
      if (!nameMatch && !idMatch) return false;
    }
    if (maxPriceNum !== null && deal.finalPrice > maxPriceNum) {
      return false;
    }
    if (minDiscount > 0 && deal.discountPercent < minDiscount) {
      return false;
    }
    if (onlyTChinese && !deal.hasTraditionalChinese) {
      return false;
    }
    if (onlyPositive) {
      const ok =
        POSITIVE_SUMMARIES.has(deal.reviewSummary) ||
        (typeof deal.reviewPercent === 'number' && deal.reviewPercent >= 80);
      if (!ok) return false;
    }
    if (onlyTrackedLow && !deal.isTrackedLow) {
      return false;
    }
    if (onlyFavorites && !state.favorites.has(deal.appid)) {
      return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    switch (sort) {
      case 'discount_desc':
        return b.discountPercent - a.discountPercent || a.finalPrice - b.finalPrice;
      case 'price_asc':
        return a.finalPrice - b.finalPrice || b.discountPercent - a.discountPercent;
      case 'review_desc':
        return (b.reviewPercent ?? -1) - (a.reviewPercent ?? -1) || (b.reviewCount ?? 0) - (a.reviewCount ?? 0);
      case 'reviews_count_desc':
        return (b.reviewCount ?? 0) - (a.reviewCount ?? 0);
      case 'expiring_asc': {
        const aExp = a.discountExpiration || Number.MAX_SAFE_INTEGER;
        const bExp = b.discountExpiration || Number.MAX_SAFE_INTEGER;
        return aExp - bExp || a.rank - b.rank;
      }
      case 'rank':
      default:
        return a.rank - b.rank;
    }
  });

  return filtered;
}

function createHeaderImage(deal) {
  const img = document.createElement('img');
  img.src = deal.headerImage || `https://cdn.akamai.steamstatic.com/steam/apps/${deal.appid}/header.jpg`;
  img.alt = deal.name;
  img.loading = 'lazy';
  img.decoding = 'async';
  img.addEventListener('error', () => {
    if (!img.dataset.fallbackStep) {
      img.dataset.fallbackStep = '1';
      img.src = `https://cdn.akamai.steamstatic.com/steam/apps/${deal.appid}/header.jpg`;
    } else if (img.dataset.fallbackStep === '1') {
      img.dataset.fallbackStep = '2';
      img.src = FALLBACK_SVG;
    }
  });
  return img;
}

function createPriceBlock(deal) {
  const box = document.createElement('div');
  box.className = 'price-block';

  const pct = document.createElement('div');
  pct.className = 'discount-pct';
  pct.textContent = `-${deal.discountPercent}%`;
  box.appendChild(pct);

  const vals = document.createElement('div');
  vals.className = 'price-vals';
  if (deal.originalPrice) {
    const orig = document.createElement('span');
    orig.className = 'price-orig';
    orig.textContent = formatTwd(deal.originalPrice);
    vals.appendChild(orig);
  }
  const finalEl = document.createElement('span');
  finalEl.className = 'price-final';
  finalEl.textContent = formatTwd(deal.finalPrice);
  vals.appendChild(finalEl);

  box.appendChild(vals);
  return box;
}

function createReviewLine(deal, compact) {
  const el = document.createElement('span');
  const tone = getReviewTone(deal.reviewSummary || '', deal.reviewPercent);
  el.className = `review-line${tone ? ` ${tone}` : ''}`;

  const dot = document.createElement('span');
  dot.className = 'rev-dot';
  dot.setAttribute('aria-hidden', 'true');
  el.appendChild(dot);

  const parts = [];
  if (!compact && deal.reviewSummary) parts.push(deal.reviewSummary);
  if (typeof deal.reviewPercent === 'number') parts.push(`${deal.reviewPercent}%`);
  if (typeof deal.reviewCount === 'number') parts.push(`(${formatCompactCount(deal.reviewCount)})`);

  const text = document.createElement('span');
  text.textContent = parts.length > 0 ? parts.join(' ') : '尚無評價';
  el.appendChild(text);

  if (deal.reviewSummary && typeof deal.reviewCount === 'number') {
    el.title = `${deal.reviewSummary} · ${deal.reviewCount.toLocaleString('zh-TW')} 篇評論`;
  }
  return el;
}

function createTags(deal) {
  const group = document.createElement('span');
  group.className = 'tag-group';
  if (deal.hasTraditionalChinese) {
    const tc = document.createElement('span');
    tc.className = 'micro-tag tag-tc';
    tc.textContent = '繁中';
    group.appendChild(tc);
  }
  if (deal.isTrackedLow) {
    const low = document.createElement('span');
    low.className = 'micro-tag tag-low';
    low.textContent = '新低';
    group.appendChild(low);
  }
  return group;
}

function createFavoriteButton(deal) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'fav-icon-btn';
  const isFav = state.favorites.has(deal.appid);
  btn.setAttribute('aria-pressed', String(isFav));
  btn.setAttribute('aria-label', isFav ? `取消收藏 ${deal.name}` : `收藏 ${deal.name}`);
  btn.title = isFav ? '取消收藏' : '加入收藏';
  btn.appendChild(createBookmarkIcon(isFav));
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    toggleFavorite(deal.appid);
  });
  return btn;
}

function createCountdownEl(deal, nowMs, extraClass = '') {
  const cd = formatCountdown(deal.discountExpiration, nowMs);
  const el = document.createElement('span');
  el.className = `countdown${cd.isUrgent ? ' is-urgent' : ''}${extraClass ? ` ${extraClass}` : ''}`;
  el.textContent = cd.text;
  if (deal.discountExpiration) {
    el.title = `預計截止：${formatTaipeiTime(deal.discountExpiration)}（台灣時間）`;
  }
  return el;
}

function createDealCard(deal, nowMs) {
  const article = document.createElement('article');
  article.className = 'deal-card';

  const mediaWrap = document.createElement('div');
  mediaWrap.className = 'card-media-wrap';

  const mediaLink = document.createElement('a');
  mediaLink.className = 'card-media';
  mediaLink.href = deal.url;
  mediaLink.target = '_blank';
  mediaLink.rel = 'noopener noreferrer';
  mediaLink.setAttribute('aria-label', deal.name);
  mediaLink.appendChild(createHeaderImage(deal));

  const rank = document.createElement('span');
  rank.className = 'card-rank';
  rank.textContent = `#${deal.rank}`;

  mediaWrap.appendChild(mediaLink);
  mediaWrap.appendChild(rank);
  mediaWrap.appendChild(createFavoriteButton(deal));
  article.appendChild(mediaWrap);

  const body = document.createElement('div');
  body.className = 'card-body';

  const title = document.createElement('h2');
  title.className = 'card-title';
  const titleLink = document.createElement('a');
  titleLink.href = deal.url;
  titleLink.target = '_blank';
  titleLink.rel = 'noopener noreferrer';
  titleLink.textContent = deal.name;
  titleLink.title = deal.name;
  title.appendChild(titleLink);
  body.appendChild(title);

  const meta = document.createElement('div');
  meta.className = 'card-meta';
  meta.appendChild(createReviewLine(deal, true));
  const tags = createTags(deal);
  if (tags.childElementCount > 0) meta.appendChild(tags);
  body.appendChild(meta);

  const footer = document.createElement('div');
  footer.className = 'card-footer';
  footer.appendChild(createPriceBlock(deal));
  footer.appendChild(createCountdownEl(deal, nowMs));
  body.appendChild(footer);

  article.appendChild(body);
  return article;
}

function createDealRow(deal, nowMs) {
  const row = document.createElement('div');
  row.className = 'deal-row';

  const rank = document.createElement('div');
  rank.className = 'row-rank';
  rank.textContent = String(deal.rank);
  row.appendChild(rank);

  const game = document.createElement('div');
  game.className = 'row-game';

  const thumb = document.createElement('a');
  thumb.className = 'row-thumb';
  thumb.href = deal.url;
  thumb.target = '_blank';
  thumb.rel = 'noopener noreferrer';
  thumb.setAttribute('aria-label', deal.name);
  thumb.appendChild(createHeaderImage(deal));

  const titleWrap = document.createElement('div');
  titleWrap.className = 'row-title-wrap';
  const titleLink = document.createElement('a');
  titleLink.className = 'row-title';
  titleLink.href = deal.url;
  titleLink.target = '_blank';
  titleLink.rel = 'noopener noreferrer';
  titleLink.textContent = deal.name;
  titleLink.title = deal.name;
  titleWrap.appendChild(titleLink);
  const tags = createTags(deal);
  if (tags.childElementCount > 0) titleWrap.appendChild(tags);

  game.appendChild(thumb);
  game.appendChild(titleWrap);
  row.appendChild(game);

  const rev = document.createElement('div');
  rev.className = 'row-review';
  rev.appendChild(createReviewLine(deal, false));
  rev.appendChild(createCountdownEl(deal, nowMs, 'row-exp-mobile'));
  row.appendChild(rev);

  const exp = document.createElement('div');
  exp.className = 'row-exp';
  exp.appendChild(createCountdownEl(deal, nowMs));
  row.appendChild(exp);

  const price = document.createElement('div');
  price.className = 'row-price';
  price.appendChild(createPriceBlock(deal));
  row.appendChild(price);

  const fav = document.createElement('div');
  fav.className = 'row-fav';
  fav.appendChild(createFavoriteButton(deal));
  row.appendChild(fav);

  return row;
}

function renderPagination(totalPages) {
  els.pagination.textContent = '';
  if (totalPages <= 1) return;

  const makeBtn = (label, targetPage, { disabled = false, active = false } = {}) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `page-btn${active ? ' is-active' : ''}`;
    btn.textContent = label;
    btn.disabled = disabled;
    if (active) btn.setAttribute('aria-current', 'page');
    btn.addEventListener('click', () => {
      state.page = targetPage;
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    return btn;
  };

  els.pagination.appendChild(makeBtn('上一頁', state.page - 1, { disabled: state.page <= 1 }));

  const pages = new Set([1, totalPages]);
  for (let p = state.page - 2; p <= state.page + 2; p += 1) {
    if (p >= 1 && p <= totalPages) pages.add(p);
  }
  const sortedPages = [...pages].sort((a, b) => a - b);

  let prev = 0;
  for (const p of sortedPages) {
    if (p - prev > 1) {
      const dots = document.createElement('span');
      dots.className = 'page-ellipsis';
      dots.textContent = '…';
      els.pagination.appendChild(dots);
    }
    els.pagination.appendChild(makeBtn(String(p), p, { active: p === state.page }));
    prev = p;
  }

  els.pagination.appendChild(makeBtn('下一頁', state.page + 1, { disabled: state.page >= totalPages }));
}

function renderStatus(activeCount, hiddenExpired) {
  if (state.rawData?.updatedAt) {
    els.statusUpdated.textContent = formatRelativeTime(state.rawData.updatedAt);
  }
  els.statusActiveCount.textContent = String(activeCount);
  if (hiddenExpired > 0) {
    els.statusExpiredWrap.hidden = false;
    els.statusExpiredCount.textContent = String(hiddenExpired);
  } else {
    els.statusExpiredWrap.hidden = true;
  }
  els.favCount.textContent = String(state.favorites.size);
}

function render() {
  if (!state.rawData) return;

  const nowMs = Date.now();
  const { active, hiddenExpired } = getActiveDeals(nowMs);
  renderStatus(active.length, hiddenExpired);

  const filtered = applyFiltersAndSort(active);
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  if (state.page > totalPages) state.page = totalPages;

  const startIdx = (state.page - 1) * PAGE_SIZE;
  const pageItems = filtered.slice(startIdx, startIdx + PAGE_SIZE);

  els.resultsSummary.textContent =
    filtered.length === active.length
      ? `共 ${filtered.length} 款`
      : `篩選結果 ${filtered.length} / ${active.length} 款`;
  els.pageIndicator.textContent =
    filtered.length > 0 ? `${startIdx + 1}–${startIdx + pageItems.length} · 第 ${state.page}/${totalPages} 頁` : '';

  const isList = state.view === 'list';
  els.dealsContainer.className = isList ? 'deals-list' : 'deals-grid';
  els.dealsContainer.textContent = '';

  if (pageItems.length === 0) {
    els.listHeader.hidden = true;
    els.dealsContainer.hidden = true;
    els.emptyState.hidden = false;
    els.pagination.textContent = '';
    return;
  }

  els.emptyState.hidden = true;
  els.dealsContainer.hidden = false;
  els.listHeader.hidden = !isList;

  const frag = document.createDocumentFragment();
  for (const deal of pageItems) {
    frag.appendChild(isList ? createDealRow(deal, nowMs) : createDealCard(deal, nowMs));
  }
  els.dealsContainer.appendChild(frag);
  renderPagination(totalPages);
}

function toggleFavorite(appid) {
  if (state.favorites.has(appid)) {
    state.favorites.delete(appid);
  } else {
    state.favorites.add(appid);
  }
  saveFavorites();
  render();
}

function setChipState(el, value) {
  el.setAttribute('aria-pressed', String(value));
}

function resetAllFilters() {
  state.filters = {
    query: '',
    maxPrice: '',
    minDiscount: 0,
    sort: 'rank',
    onlyTChinese: false,
    onlyPositive: false,
    onlyTrackedLow: false,
    onlyFavorites: false,
  };
  state.page = 1;
  els.searchInput.value = '';
  els.priceSelect.value = '';
  els.discountSelect.value = '0';
  els.sortSelect.value = 'rank';
  setChipState(els.chipTChinese, false);
  setChipState(els.chipPositive, false);
  setChipState(els.chipLow, false);
  setChipState(els.chipFavorites, false);
  render();
}

function bindEvents() {
  els.themeToggle.addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme');
    applyTheme(current === 'light' ? 'dark' : 'light');
  });

  els.searchInput.addEventListener('input', (e) => {
    state.filters.query = e.target.value;
    state.page = 1;
    render();
  });

  els.priceSelect.addEventListener('change', (e) => {
    state.filters.maxPrice = e.target.value;
    state.page = 1;
    render();
  });

  els.discountSelect.addEventListener('change', (e) => {
    state.filters.minDiscount = Number(e.target.value) || 0;
    state.page = 1;
    render();
  });

  els.sortSelect.addEventListener('change', (e) => {
    state.filters.sort = e.target.value;
    state.page = 1;
    render();
  });

  els.chipTChinese.addEventListener('click', () => {
    state.filters.onlyTChinese = !state.filters.onlyTChinese;
    setChipState(els.chipTChinese, state.filters.onlyTChinese);
    state.page = 1;
    render();
  });

  els.chipPositive.addEventListener('click', () => {
    state.filters.onlyPositive = !state.filters.onlyPositive;
    setChipState(els.chipPositive, state.filters.onlyPositive);
    state.page = 1;
    render();
  });

  els.chipLow.addEventListener('click', () => {
    state.filters.onlyTrackedLow = !state.filters.onlyTrackedLow;
    setChipState(els.chipLow, state.filters.onlyTrackedLow);
    state.page = 1;
    render();
  });

  els.chipFavorites.addEventListener('click', () => {
    state.filters.onlyFavorites = !state.filters.onlyFavorites;
    setChipState(els.chipFavorites, state.filters.onlyFavorites);
    state.page = 1;
    render();
  });

  els.viewGrid.addEventListener('click', () => setView('grid'));
  els.viewList.addEventListener('click', () => setView('list'));

  els.resetFilters.addEventListener('click', resetAllFilters);
  els.emptyResetBtn.addEventListener('click', resetAllFilters);
}

async function init() {
  initTheme();
  els.viewGrid.setAttribute('aria-pressed', String(state.view === 'grid'));
  els.viewList.setAttribute('aria-pressed', String(state.view === 'list'));
  bindEvents();

  try {
    const res = await fetch(`./data/deals.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.rawData = data;
    state.deals = Array.isArray(data.deals) ? data.deals : [];
    els.errorBanner.hidden = true;
    render();

    setInterval(() => {
      render();
    }, 60 * 1000);
  } catch (err) {
    console.error('載入 deals.json 失敗：', err);
    els.errorBanner.hidden = false;
    els.statusUpdated.textContent = '載入失敗';
    els.resultsSummary.textContent = '無法讀取資料';
  }
}

init();
