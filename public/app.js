const PAGE_SIZE = 36;
const FAVORITES_KEY = 'steam_deals_favorites_v1';
const THEME_KEY = 'steam_deals_theme_v1';

const POSITIVE_SUMMARIES = new Set(['壓倒性好評', '極度好評', '特別好評']);

const FALLBACK_SVG =
  'data:image/svg+xml;charset=UTF-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 460 215">' +
      '<rect width="460" height="215" fill="#132133"/>' +
      '<text x="230" y="114" fill="#6e87a0" font-family="sans-serif" font-size="18" text-anchor="middle">Steam 特價遊戲</text>' +
    '</svg>'
  );

const state = {
  rawData: null,
  deals: [],
  favorites: loadFavorites(),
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
  themeIcon: document.getElementById('theme-icon'),
  themeLabel: document.getElementById('theme-label'),
  statusUpdated: document.getElementById('status-updated'),
  statusActiveCount: document.getElementById('status-active-count'),
  statusExpiredPill: document.getElementById('status-expired-pill'),
  statusExpiredCount: document.getElementById('status-expired-count'),
  statusWithExp: document.getElementById('status-with-exp'),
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
  resultsSummary: document.getElementById('results-summary'),
  pageIndicator: document.getElementById('page-indicator'),
  errorBanner: document.getElementById('error-banner'),
  dealsGrid: document.getElementById('deals-grid'),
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
    // Ignore storage quota / privacy mode errors
  }
}

function applyTheme(theme) {
  const safeTheme = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', safeTheme);
  els.themeIcon.textContent = safeTheme === 'light' ? '🌙' : '☀️';
  els.themeLabel.textContent = safeTheme === 'light' ? '深色模式' : '淺色模式';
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

function formatTwd(amount) {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return '-';
  return `NT$${amount.toLocaleString('zh-TW')}`;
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

  return `上次雲端掃描：${relative}（${twTime}）`;
}

function formatCountdown(expirationSec, nowMs) {
  if (!expirationSec) return { text: '', isUrgent: false };
  const remainingMs = expirationSec * 1000 - nowMs;
  if (remainingMs <= 0) return { text: '已結束', isUrgent: true };

  const totalMinutes = Math.ceil(remainingMs / 60000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const mins = totalMinutes % 60;
  const isUrgent = remainingMs < 24 * 60 * 60 * 1000;

  if (days > 0) {
    return { text: `剩餘 ${days} 天 ${hours} 小時`, isUrgent };
  }
  if (hours > 0) {
    return { text: `剩餘 ${hours} 小時 ${mins} 分`, isUrgent };
  }
  return { text: `剩餘 ${Math.max(1, mins)} 分鐘`, isUrgent: true };
}

function getReviewTone(summary, percent) {
  if (POSITIVE_SUMMARIES.has(summary) || (typeof percent === 'number' && percent >= 80)) {
    return 'is-positive';
  }
  if (summary.includes('褒貶不一') || (typeof percent === 'number' && percent >= 40 && percent < 70)) {
    return 'is-mixed';
  }
  if (summary.includes('負評') || (typeof percent === 'number' && percent < 40)) {
    return 'is-negative';
  }
  return '';
}

function getActiveDeals(nowMs) {
  const active = [];
  let hiddenExpired = 0;
  let withExpiration = 0;

  for (const deal of state.deals) {
    if (deal.discountExpiration && deal.discountExpiration * 1000 <= nowMs) {
      hiddenExpired += 1;
      continue;
    }
    if (deal.discountExpiration) {
      withExpiration += 1;
    }
    active.push(deal);
  }

  return { active, hiddenExpired, withExpiration };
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

function createDealCard(deal, nowMs) {
  const article = document.createElement('article');
  article.className = 'deal-card';

  // Media header
  const mediaLink = document.createElement('a');
  mediaLink.className = 'card-media';
  mediaLink.href = deal.url;
  mediaLink.target = '_blank';
  mediaLink.rel = 'noopener noreferrer';
  mediaLink.setAttribute('aria-label', `前往 Steam 檢視 ${deal.name}`);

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
  mediaLink.appendChild(img);

  const rankBadge = document.createElement('span');
  rankBadge.className = 'media-rank';
  rankBadge.textContent = `#${deal.rank}`;
  mediaLink.appendChild(rankBadge);

  const favBtn = document.createElement('button');
  favBtn.type = 'button';
  favBtn.className = 'fav-btn';
  const isFav = state.favorites.has(deal.appid);
  favBtn.setAttribute('aria-pressed', String(isFav));
  favBtn.setAttribute('aria-label', isFav ? `從收藏移除 ${deal.name}` : `收藏 ${deal.name}`);
  favBtn.title = isFav ? '移除收藏' : '加入收藏';
  favBtn.textContent = isFav ? '❤' : '♡';
  favBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    toggleFavorite(deal.appid);
  });

  // Position favorite button inside a wrapper so clicking it does not follow link
  const mediaWrap = document.createElement('div');
  mediaWrap.style.position = 'relative';
  mediaWrap.appendChild(mediaLink);
  mediaWrap.appendChild(favBtn);
  article.appendChild(mediaWrap);

  // Body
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

  // Badges
  const badgeRow = document.createElement('div');
  badgeRow.className = 'badge-row';

  if (deal.hasTraditionalChinese) {
    const tcBadge = document.createElement('span');
    tcBadge.className = 'badge badge-tc';
    tcBadge.textContent = '繁體中文';
    badgeRow.appendChild(tcBadge);
  }

  if (deal.isTrackedLow) {
    const lowBadge = document.createElement('span');
    lowBadge.className = 'badge badge-low';
    lowBadge.textContent = '🔥 追蹤新低';
    badgeRow.appendChild(lowBadge);
  }

  if (deal.reviewSummary || typeof deal.reviewPercent === 'number') {
    const revBadge = document.createElement('span');
    revBadge.className = `badge badge-review ${getReviewTone(deal.reviewSummary || '', deal.reviewPercent)}`;
    const pctText = typeof deal.reviewPercent === 'number' ? ` ${deal.reviewPercent}%` : '';
    const countText =
      typeof deal.reviewCount === 'number' ? ` (${deal.reviewCount.toLocaleString('zh-TW')})` : '';
    revBadge.textContent = `${deal.reviewSummary || '玩家評價'}${pctText}${countText}`;
    badgeRow.appendChild(revBadge);
  }

  if (badgeRow.childElementCount > 0) {
    body.appendChild(badgeRow);
  }

  // Live countdown (Solution 1)
  if (deal.discountExpiration) {
    const cd = formatCountdown(deal.discountExpiration, nowMs);
    const cdEl = document.createElement('div');
    cdEl.className = `countdown${cd.isUrgent ? ' is-urgent' : ''}`;
    cdEl.textContent = `⏳ ${cd.text}`;
    const endDate = new Intl.DateTimeFormat('zh-TW', {
      timeZone: 'Asia/Taipei',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(deal.discountExpiration * 1000));
    cdEl.title = `預計截止時間：${endDate}（台灣時間）`;
    body.appendChild(cdEl);
  }

  // Footer with price & Steam link
  const footer = document.createElement('div');
  footer.className = 'card-footer';

  const priceBox = document.createElement('div');
  priceBox.className = 'price-box';

  const pct = document.createElement('div');
  pct.className = 'discount-pct';
  pct.textContent = `-${deal.discountPercent}%`;
  priceBox.appendChild(pct);

  const vals = document.createElement('div');
  vals.className = 'price-values';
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
  priceBox.appendChild(vals);

  const steamBtn = document.createElement('a');
  steamBtn.className = 'steam-link';
  steamBtn.href = deal.url;
  steamBtn.target = '_blank';
  steamBtn.rel = 'noopener noreferrer';
  steamBtn.textContent = '前往商店 ↗';

  footer.appendChild(priceBox);
  footer.appendChild(steamBtn);
  body.appendChild(footer);

  article.appendChild(body);
  return article;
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

function renderStatus(activeCount, hiddenExpired, withExpiration) {
  if (state.rawData?.updatedAt) {
    els.statusUpdated.textContent = formatRelativeTime(state.rawData.updatedAt);
  }
  els.statusActiveCount.textContent = String(activeCount);
  els.statusWithExp.textContent = '';
  els.statusWithExp.append('含倒數時間：');
  const strong = document.createElement('strong');
  strong.textContent = String(withExpiration);
  els.statusWithExp.appendChild(strong);
  els.statusWithExp.append(' 款');

  if (hiddenExpired > 0) {
    els.statusExpiredPill.hidden = false;
    els.statusExpiredCount.textContent = String(hiddenExpired);
  } else {
    els.statusExpiredPill.hidden = true;
  }
  els.favCount.textContent = String(state.favorites.size);
}

function render() {
  if (!state.rawData) return;

  const nowMs = Date.now();
  const { active, hiddenExpired, withExpiration } = getActiveDeals(nowMs);
  renderStatus(active.length, hiddenExpired, withExpiration);

  const filtered = applyFiltersAndSort(active);
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  if (state.page > totalPages) state.page = totalPages;

  const startIdx = (state.page - 1) * PAGE_SIZE;
  const pageItems = filtered.slice(startIdx, startIdx + PAGE_SIZE);

  els.resultsSummary.textContent = `符合條件：共 ${filtered.length} 款（有效總數 ${active.length} 款）`;
  els.pageIndicator.textContent =
    filtered.length > 0 ? `第 ${state.page} / ${totalPages} 頁 · 顯示 ${startIdx + 1}–${startIdx + pageItems.length}` : '';

  els.dealsGrid.textContent = '';
  if (pageItems.length === 0) {
    els.emptyState.hidden = false;
    els.pagination.textContent = '';
    return;
  }

  els.emptyState.hidden = true;
  const frag = document.createDocumentFragment();
  for (const deal of pageItems) {
    frag.appendChild(createDealCard(deal, nowMs));
  }
  els.dealsGrid.appendChild(frag);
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

  els.resetFilters.addEventListener('click', resetAllFilters);
  els.emptyResetBtn.addEventListener('click', resetAllFilters);
}

async function init() {
  initTheme();
  bindEvents();

  try {
    const res = await fetch(`./data/deals.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.rawData = data;
    state.deals = Array.isArray(data.deals) ? data.deals : [];
    els.errorBanner.hidden = true;
    render();

    // Refresh countdowns & auto-hide expired deals every 60 seconds (Solution 1)
    setInterval(() => {
      render();
    }, 60 * 1000);
  } catch (err) {
    console.error('載入 deals.json 失敗：', err);
    els.errorBanner.hidden = false;
    els.statusUpdated.textContent = '尚未載入資料';
    els.resultsSummary.textContent = '載入失敗';
  }
}

init();
