import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '..', 'public', 'data');
const DEALS_PATH = path.join(DATA_DIR, 'deals.json');
const HISTORY_PATH = path.join(DATA_DIR, 'history.json');
const META_PATH = path.join(DATA_DIR, 'games-meta.json');

const MAX_GAMES = Number(process.env.MAX_GAMES || 500);
const SEARCH_PAGE_SIZE = 100;
const BROWSE_BATCH_SIZE = 50;
const REQUEST_DELAY_MS = 320;
const USER_AGENT = 'SteamDealsTW/1.0 (GitHub Actions Static Scanner)';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function decodeHtmlEntities(str = '') {
  return str
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

async function fetchJsonWithRetry(url, retries = 2) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      const res = await fetch(url, {
        headers: {
          'User-Agent': USER_AGENT,
          'Accept': 'application/json',
          'Accept-Language': 'zh-TW,zh;q=0.9,en;q=0.8',
        },
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (res.status === 429 || res.status >= 500) {
        lastError = new Error(`HTTP ${res.status} for ${url}`);
        await sleep(1200 * (attempt + 1));
        continue;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} for ${url}`);
      }
      return await res.json();
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await sleep(1000 * (attempt + 1));
      }
    }
  }
  throw lastError;
}

async function readJsonOrDefault(filePath, fallback) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function parsePriceTextToTwd(text) {
  if (!text) return null;
  const cleaned = text.replace(/[^\d.]/g, '');
  if (!cleaned) return null;
  const val = Number.parseFloat(cleaned);
  return Number.isFinite(val) ? Math.round(val) : null;
}

function parseReviewTooltip(tooltipRaw) {
  if (!tooltipRaw) {
    return { reviewSummary: '', reviewPercent: null, reviewCount: null };
  }
  const decoded = decodeHtmlEntities(tooltipRaw).replace(/<br\s*\/?>/gi, '\n');
  const lines = decoded.split('\n').map((l) => l.trim()).filter(Boolean);
  const reviewSummary = lines[0] || '';
  const detailLine = lines[1] || '';

  // Matches: "17,327 篇使用者評論中有 92% 給予此遊戲好評。"
  const zhMatch = detailLine.match(/([\d,]+)\s*篇使用者評論中有\s*(\d+)%/);
  if (zhMatch) {
    return {
      reviewSummary,
      reviewCount: Number.parseInt(zhMatch[1].replace(/,/g, ''), 10),
      reviewPercent: Number.parseInt(zhMatch[2], 10),
    };
  }

  // Fallback for English format: "92% of the 17,327 user reviews..."
  const enMatch = detailLine.match(/(\d+)%.*?([\d,]+)\s+user reviews/i);
  if (enMatch) {
    return {
      reviewSummary,
      reviewPercent: Number.parseInt(enMatch[1], 10),
      reviewCount: Number.parseInt(enMatch[2].replace(/,/g, ''), 10),
    };
  }

  return { reviewSummary, reviewPercent: null, reviewCount: null };
}

function parseSearchResultsHtml(html = '') {
  const rows = [];
  const rowRegex = /<a\b[^>]*class="[^"]*search_result_row[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
  let match;

  while ((match = rowRegex.exec(html)) !== null) {
    const fullTag = match[0];
    const openTagEnd = fullTag.indexOf('>');
    const openTag = openTagEnd >= 0 ? fullTag.slice(0, openTagEnd + 1) : '';
    const inner = match[1];

    const appidMatch = openTag.match(/data-ds-appid="([^"]+)"/i);
    if (!appidMatch) continue;
    const rawAppid = appidMatch[1].trim();
    // Skip multi-app bundles / packages ("123,456")
    if (!/^\d+$/.test(rawAppid)) continue;
    const appid = Number.parseInt(rawAppid, 10);

    const titleMatch = inner.match(/<span class="title">([\s\S]*?)<\/span>/i);
    const name = titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, '').trim()) : '';

    const discountPctMatch = inner.match(/data-discount="(\d+)"/i) || inner.match(/<div class="discount_pct"[^>]*>-(\d+)%<\/div>/i);
    const discountPercent = discountPctMatch ? Number.parseInt(discountPctMatch[1], 10) : 0;

    const finalCentsMatch = inner.match(/data-price-final="(\d+)"/i);
    const finalPrice = finalCentsMatch ? Math.round(Number.parseInt(finalCentsMatch[1], 10) / 100) : null;

    const origMatch = inner.match(/<div class="discount_original_price">([\s\S]*?)<\/div>/i);
    const originalPrice = origMatch ? parsePriceTextToTwd(decodeHtmlEntities(origMatch[1])) : null;

    const tooltipMatch = inner.match(/class="search_review_summary[^"]*"[^>]*data-tooltip-html="([^"]*)"/i);
    const review = parseReviewTooltip(tooltipMatch ? tooltipMatch[1] : '');

    if (!name || discountPercent <= 0 || finalPrice === null || finalPrice <= 0) {
      continue;
    }

    rows.push({
      appid,
      name,
      originalPrice: originalPrice && originalPrice > finalPrice ? originalPrice : null,
      finalPrice,
      discountPercent,
      reviewSummary: review.reviewSummary,
      reviewPercent: review.reviewPercent,
      reviewCount: review.reviewCount,
    });
  }

  return rows;
}

function parseAppIdsFromHtml(html = '') {
  const ids = [];
  const regex = /data-ds-appid="(\d+)"/gi;
  let match;
  while ((match = regex.exec(html)) !== null) {
    ids.push(Number.parseInt(match[1], 10));
  }
  return ids;
}

function buildHeaderUrl(appid, assets) {
  if (assets?.asset_url_format && assets?.header) {
    const rel = assets.asset_url_format.replace('${FILENAME}', assets.header);
    return `https://shared.fastly.steamstatic.com/store_item_assets/${rel}`;
  }
  return `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appid}/header.jpg`;
}

async function fetchFeaturedExpirations() {
  const expirationMap = new Map();
  try {
    const data = await fetchJsonWithRetry(
      'https://store.steampowered.com/api/featuredcategories?cc=tw&l=tchinese'
    );
    const specials = data?.specials?.items || [];
    for (const item of specials) {
      if (item?.id && item?.discount_expiration) {
        expirationMap.set(Number(item.id), Number(item.discount_expiration));
      }
    }
    console.log(`[1/4] 精選特價抓取完成，取得 ${expirationMap.size} 筆截止時間`);
  } catch (err) {
    console.warn(`[1/4] 精選特價抓取失敗（將改由批次 API 補足）：${err.message}`);
  }
  return expirationMap;
}

async function fetchTopSpecials(limit) {
  const seen = new Set();
  const collected = [];
  const maxPages = 10;

  for (let page = 0; page < maxPages && collected.length < limit; page += 1) {
    const start = page * SEARCH_PAGE_SIZE;
    const url =
      `https://store.steampowered.com/search/results/?query&start=${start}` +
      `&count=${SEARCH_PAGE_SIZE}&specials=1&category1=998&infinite=1&cc=tw&l=tchinese`;

    const data = await fetchJsonWithRetry(url);
    const rows = parseSearchResultsHtml(data?.results_html || '');
    if (rows.length === 0) break;

    for (const row of rows) {
      if (seen.has(row.appid)) continue;
      seen.add(row.appid);
      collected.push(row);
      if (collected.length >= limit) break;
    }

    console.log(`  - 搜尋清單第 ${page + 1} 頁：累計 ${collected.length}/${limit} 款`);
    await sleep(REQUEST_DELAY_MS);
  }

  console.log(`[2/4] 熱門特價清單抓取完成，共 ${collected.length} 款`);
  return collected;
}

async function fetchTraditionalChineseSet(targetAppIds, metaCache) {
  const tcSet = new Set();
  const targetSet = new Set(targetAppIds);

  // Restore any already-cached true values
  for (const appid of targetAppIds) {
    if (metaCache[appid]?.hasTraditionalChinese === true) {
      tcSet.add(appid);
    }
  }

  // Scan top 1,200 Traditional Chinese discounted games in bulk (12 requests max)
  const maxPages = 12;
  let scannedCount = 0;
  for (let page = 0; page < maxPages; page += 1) {
    const start = page * SEARCH_PAGE_SIZE;
    const url =
      `https://store.steampowered.com/search/results/?query&start=${start}` +
      `&count=${SEARCH_PAGE_SIZE}&specials=1&category1=998&supportedlang=tchinese` +
      `&infinite=1&cc=tw&l=tchinese`;
    try {
      const data = await fetchJsonWithRetry(url);
      const ids = parseAppIdsFromHtml(data?.results_html || '');
      if (ids.length === 0) break;
      scannedCount += ids.length;
      for (const id of ids) {
        if (targetSet.has(id)) {
          tcSet.add(id);
        }
      }
      await sleep(REQUEST_DELAY_MS);
    } catch (err) {
      console.warn(`  - 繁中列表第 ${page + 1} 頁失敗：${err.message}`);
      break;
    }
  }

  console.log(`[3/4] 繁體中文支援比對完成（掃描 ${scannedCount} 款繁中特價，命中 ${tcSet.size}/${targetAppIds.length} 款）`);
  return tcSet;
}

async function fetchBrowseDetails(appids) {
  const detailsMap = new Map();
  const totalBatches = Math.ceil(appids.length / BROWSE_BATCH_SIZE);

  for (let i = 0; i < totalBatches; i += 1) {
    const chunk = appids.slice(i * BROWSE_BATCH_SIZE, (i + 1) * BROWSE_BATCH_SIZE);
    const payload = {
      ids: chunk.map((appid) => ({ appid })),
      context: { language: 'tchinese', country_code: 'TW' },
      data_request: {
        include_assets: true,
        include_reviews: true,
        include_basic_info: true,
        include_all_purchase_options: true,
      },
    };
    const url =
      'https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=' +
      encodeURIComponent(JSON.stringify(payload));

    try {
      const data = await fetchJsonWithRetry(url);
      const items = data?.response?.store_items || [];
      for (const item of items) {
        if (item?.appid) {
          detailsMap.set(Number(item.appid), item);
        }
      }
      console.log(`  - 批次明細 ${i + 1}/${totalBatches}：累計取得 ${detailsMap.size} 款`);
    } catch (err) {
      console.warn(`  - 批次明細 ${i + 1}/${totalBatches} 失敗：${err.message}`);
    }
    await sleep(REQUEST_DELAY_MS);
  }

  console.log(`[4/4] 批次詳細資料補強完成，共 ${detailsMap.size} 款`);
  return detailsMap;
}

async function main() {
  const startedAt = Date.now();
  await fs.mkdir(DATA_DIR, { recursive: true });

  const history = await readJsonOrDefault(HISTORY_PATH, {});
  const metaCache = await readJsonOrDefault(META_PATH, {});

  const featuredExpirations = await fetchFeaturedExpirations();
  const baseList = await fetchTopSpecials(MAX_GAMES);

  if (baseList.length === 0) {
    throw new Error('未能抓到任何 Steam 特價遊戲，中止更新以免覆蓋既有資料。');
  }

  const appids = baseList.map((g) => g.appid);
  const tcSet = await fetchTraditionalChineseSet(appids, metaCache);
  const browseMap = await fetchBrowseDetails(appids);

  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const deals = [];
  let withExpirationCount = 0;
  let tcCount = 0;
  let trackedLowCount = 0;

  for (let idx = 0; idx < baseList.length; idx += 1) {
    const base = baseList[idx];
    const item = browseMap.get(base.appid);
    const bpo = item?.best_purchase_option;

    // Prefer accurate batch API prices (cents -> TWD), fallback to search/results
    const apiFinalCents = bpo?.final_price_in_cents ? Number.parseInt(bpo.final_price_in_cents, 10) : null;
    const apiOrigCents = bpo?.original_price_in_cents ? Number.parseInt(bpo.original_price_in_cents, 10) : null;

    const finalPrice =
      apiFinalCents !== null && apiFinalCents > 0
        ? Math.round(apiFinalCents / 100)
        : base.finalPrice;
    const originalPrice =
      apiOrigCents !== null && apiOrigCents > 0
        ? Math.round(apiOrigCents / 100)
        : base.originalPrice;
    const discountPercent =
      typeof bpo?.discount_pct === 'number' && bpo.discount_pct > 0
        ? bpo.discount_pct
        : base.discountPercent;

    // Skip anything that is no longer discounted
    if (!finalPrice || finalPrice <= 0 || discountPercent <= 0) {
      continue;
    }

    // Expiration timestamp (Unix seconds) for Solution 1
    let discountExpiration = null;
    const activeDiscounts = bpo?.active_discounts || [];
    for (const d of activeDiscounts) {
      if (d?.discount_end_date && Number(d.discount_end_date) > 0) {
        discountExpiration = Number(d.discount_end_date);
        break;
      }
    }
    if (!discountExpiration && featuredExpirations.has(base.appid)) {
      discountExpiration = featuredExpirations.get(base.appid);
    }

    // Skip deals already expired at scan time
    if (discountExpiration && discountExpiration <= nowSec) {
      continue;
    }
    if (discountExpiration) {
      withExpirationCount += 1;
    }

    // Review stats (prefer global summary_filtered)
    const revGlobal = item?.reviews?.summary_filtered;
    const reviewSummary = revGlobal?.review_score_label || base.reviewSummary || '';
    const reviewPercent =
      typeof revGlobal?.percent_positive === 'number' ? revGlobal.percent_positive : base.reviewPercent;
    const reviewCount =
      typeof revGlobal?.review_count === 'number' ? revGlobal.review_count : base.reviewCount;

    // Traditional Chinese support cache
    const hasTraditionalChinese = tcSet.has(base.appid);
    if (hasTraditionalChinese) tcCount += 1;
    metaCache[base.appid] = {
      hasTraditionalChinese,
      updatedAt: nowIso,
    };

    // Update tracked lowest price history
    const key = String(base.appid);
    const prev = history[key];
    let lowestTrackedPrice = finalPrice;
    let isTrackedLow = false;

    if (!prev || typeof prev.lowestPrice !== 'number') {
      history[key] = {
        lowestPrice: finalPrice,
        lowestDiscount: discountPercent,
        firstSeen: nowIso,
        lastUpdated: nowIso,
      };
      // Mark as tracked low only if we already have at least 1 prior scan OR store initial baseline
      isTrackedLow = false;
      lowestTrackedPrice = finalPrice;
    } else if (finalPrice <= prev.lowestPrice) {
      lowestTrackedPrice = finalPrice;
      isTrackedLow = finalPrice < prev.lowestPrice || discountPercent >= (prev.lowestDiscount || 0);
      history[key] = {
        lowestPrice: finalPrice,
        lowestDiscount: Math.max(discountPercent, prev.lowestDiscount || 0),
        firstSeen: prev.firstSeen || nowIso,
        lastUpdated: nowIso,
      };
    } else {
      lowestTrackedPrice = prev.lowestPrice;
      isTrackedLow = false;
      history[key] = {
        ...prev,
        lastUpdated: nowIso,
      };
    }
    if (isTrackedLow) trackedLowCount += 1;

    deals.push({
      appid: base.appid,
      rank: deals.length + 1,
      name: item?.name || base.name,
      originalPrice: originalPrice && originalPrice > finalPrice ? originalPrice : null,
      finalPrice,
      discountPercent,
      discountExpiration,
      hasTraditionalChinese,
      reviewSummary,
      reviewPercent,
      reviewCount,
      isTrackedLow,
      lowestTrackedPrice,
      headerImage: buildHeaderUrl(base.appid, item?.assets),
      url: `https://store.steampowered.com/app/${base.appid}/`,
    });
  }

  const output = {
    updatedAt: nowIso,
    currency: 'TWD',
    region: 'TW',
    targetCount: MAX_GAMES,
    totalCount: deals.length,
    withExpirationCount,
    traditionalChineseCount: tcCount,
    trackedLowCount,
    deals,
  };

  await fs.writeFile(DEALS_PATH, JSON.stringify(output, null, 2), 'utf8');
  await fs.writeFile(HISTORY_PATH, JSON.stringify(history), 'utf8');
  await fs.writeFile(META_PATH, JSON.stringify(metaCache), 'utf8');

  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log('');
  console.log('=== 掃描完成 ===');
  console.log(`有效特價遊戲：${deals.length} 款（目標 ${MAX_GAMES} 款）`);
  console.log(`含截止時間：${withExpirationCount} 款`);
  console.log(`支援繁體中文：${tcCount} 款`);
  console.log(`耗時：${elapsedSec} 秒`);
  console.log(`輸出檔案：${DEALS_PATH}`);
}

main().catch((err) => {
  console.error('掃描失敗：', err);
  process.exit(1);
});
