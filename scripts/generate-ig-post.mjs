import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_DIR = path.resolve(__dirname, '..');
const DEALS_PATH = path.join(PROJECT_DIR, 'public', 'data', 'deals.json');
const IG_DIR = path.join(PROJECT_DIR, 'public', 'ig');
const LATEST_DIR = path.join(IG_DIR, 'latest');
const POSTED_PATH = path.join(IG_DIR, 'posted.json');

const SITE_URL = process.env.SITE_URL || 'https://yuweiliuenzo-eng.github.io/special-offer';
const SITE_LABEL = SITE_URL.replace(/^https?:\/\//, '').replace(/\/$/, '');
const PICK_COUNT = 4;
const COOLDOWN_DAYS = 14;
const SLIDE_W = 1080;
const SLIDE_H = 1350;

const BROWSER_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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

function formatCountdown(expirationSec, nowMs) {
  if (!expirationSec) return '限時優惠';
  const remainingMs = expirationSec * 1000 - nowMs;
  if (remainingMs <= 0) return '即將結束';
  const totalMinutes = Math.ceil(remainingMs / 60000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const mins = totalMinutes % 60;
  if (days > 0) return `剩 ${days} 天 ${hours} 小時`;
  if (hours > 0) return `剩 ${hours} 小時 ${mins} 分`;
  return `剩 ${Math.max(1, mins)} 分鐘`;
}

function formatDateShort(date) {
  const parts = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const d = parts.find((p) => p.type === 'day')?.value || '01';
  return `${m}/${d}`;
}

function formatDateFull(date) {
  const parts = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value || '2026';
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const d = parts.find((p) => p.type === 'day')?.value || '01';
  return `${y}/${m}/${d}`;
}

function formatEndDateTaipei(unixSec) {
  if (!unixSec) return '';
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(unixSec * 1000));
}

async function readJsonOrDefault(filePath, fallback) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

async function findBrowserPath() {
  for (const candidate of BROWSER_CANDIDATES) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      // Keep checking
    }
  }
  throw new Error('找不到 Chrome 或 Edge 執行檔，請設定 CHROME_PATH 環境變數。');
}

function pickDailyDeals(allDeals, postedHistory, nowMs) {
  const cooldownMs = COOLDOWN_DAYS * 24 * 60 * 60 * 1000;
  const isFresh = (d) => !d.discountExpiration || d.discountExpiration * 1000 > nowMs + 6 * 60 * 60 * 1000;
  const notRecentlyPosted = (d) => {
    const last = postedHistory[String(d.appid)];
    if (!last) return true;
    const t = Date.parse(last);
    return Number.isNaN(t) || nowMs - t >= cooldownMs;
  };

  const scoreDeal = (d) => {
    const rankScore = Math.max(0, 120 - (d.rank || 500)) * 0.7;
    const discountScore = (d.discountPercent || 0) * 1.1;
    const reviewScore = Math.max(0, (d.reviewPercent || 0) - 70) * 1.5;
    const lowBonus = d.isTrackedLow ? 10 : 0;
    const budgetBonus = d.finalPrice <= 300 ? 12 : 0;
    return rankScore + discountScore + reviewScore + lowBonus + budgetBonus;
  };

  const pools = [
    allDeals.filter((d) => isFresh(d) && notRecentlyPosted(d) && d.hasTraditionalChinese && (d.reviewPercent || 0) >= 80 && (d.reviewCount || 0) >= 300 && d.discountPercent >= 30),
    allDeals.filter((d) => isFresh(d) && notRecentlyPosted(d) && d.hasTraditionalChinese && (d.reviewPercent || 0) >= 75 && d.discountPercent >= 25),
    allDeals.filter((d) => isFresh(d) && (d.reviewPercent || 0) >= 75 && d.discountPercent >= 20),
    allDeals.filter((d) => isFresh(d)),
  ];

  const pool = pools.find((p) => p.length >= PICK_COUNT) || pools[pools.length - 1];
  const scored = [...pool].sort((a, b) => scoreDeal(b) - scoreDeal(a));

  const picked = [];
  const usedIds = new Set();

  // 1) Guarantee at least one flagship popular pick (top 20)
  const flagship = scored.find((d) => (d.rank || 999) <= 20 && (d.discountPercent || 0) >= 30);
  if (flagship) {
    picked.push(flagship);
    usedIds.add(flagship.appid);
  }

  // 2) Guarantee at least one high-value budget pick (<= NT$300, >= 50% off)
  const budget = scored.find((d) => !usedIds.has(d.appid) && d.finalPrice <= 300 && (d.discountPercent || 0) >= 50);
  if (budget) {
    picked.push(budget);
    usedIds.add(budget.appid);
  }

  // 3) Fill remaining slots by highest combined score
  for (const deal of scored) {
    if (picked.length >= PICK_COUNT) break;
    if (usedIds.has(deal.appid)) continue;
    picked.push(deal);
    usedIds.add(deal.appid);
  }

  return picked;
}

async function fetchImageAsDataUri(deal) {
  const candidates = [
    `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${deal.appid}/capsule_616x353.jpg`,
    `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${deal.appid}/capsule_616x353.jpg`,
    deal.headerImage,
    `https://cdn.akamai.steamstatic.com/steam/apps/${deal.appid}/header.jpg`,
  ].filter(Boolean);

  for (const url of candidates) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12000);
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timeout);
      if (!res.ok) continue;
      const contentType = res.headers.get('content-type') || 'image/jpeg';
      if (!contentType.startsWith('image/')) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 2000) continue;
      return `data:${contentType.split(';')[0]};base64,${buf.toString('base64')}`;
    } catch {
      // Try next candidate
    }
  }
  throw new Error(`無法取得遊戲封面圖：${deal.name} (${deal.appid})`);
}

function baseStyles() {
  return `
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: ${SLIDE_W}px;
      height: ${SLIDE_H}px;
      overflow: hidden;
      background: #11161d;
      color: #e4ebf2;
      font-family: "Noto Sans TC", "Noto Sans CJK TC", "Microsoft JhengHei", "PingFang TC", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .canvas {
      width: ${SLIDE_W}px;
      height: ${SLIDE_H}px;
      display: flex;
      flex-direction: column;
      padding: 58px 60px 54px;
      background: #11161d;
      border-top: 6px solid #4c6b22;
    }
    .tab-num { font-variant-numeric: tabular-nums; }
    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding-bottom: 24px;
      border-bottom: 1px solid #263140;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 12px;
      font-size: 22px;
      font-weight: 700;
      letter-spacing: 0.08em;
      color: #cfdbe6;
    }
    .brand-tag {
      font-size: 16px;
      font-weight: 700;
      color: #8ea1b4;
      border: 1px solid #354457;
      padding: 2px 9px;
      border-radius: 3px;
      letter-spacing: 0.06em;
    }
    .date-meta {
      font-size: 22px;
      font-weight: 600;
      color: #8ea1b4;
      letter-spacing: 0.04em;
    }
    .footer {
      margin-top: auto;
      padding-top: 24px;
      border-top: 1px solid #263140;
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 21px;
      color: #7c90a3;
    }
    .footer strong {
      color: #cfdbe6;
      font-weight: 600;
    }
  `;
}

function buildCoverSlideHtml(picks, dataUris, dateShort) {
  const tiles = picks
    .map((deal, idx) => {
      const title = escapeHtml(deal.name);
      return `
        <div class="tile">
          <div class="tile-img-wrap">
            <img src="${dataUris[idx]}" alt="${title}" />
            <span class="tile-idx tab-num">0${idx + 1}</span>
            <span class="tile-pct tab-num">-${deal.discountPercent}%</span>
          </div>
          <div class="tile-info">
            <div class="tile-name">${title}</div>
            <div class="tile-price tab-num">${escapeHtml(formatTwd(deal.finalPrice))}</div>
          </div>
        </div>
      `;
    })
    .join('');

  return `<!doctype html>
<html lang="zh-Hant">
<head>
  <meta charset="UTF-8" />
  <style>
    ${baseStyles()}
    .hero {
      padding: 46px 0 38px;
    }
    .eyebrow {
      font-size: 20px;
      font-weight: 700;
      letter-spacing: 0.14em;
      color: #66c0f4;
      margin-bottom: 14px;
    }
    .headline {
      font-size: 86px;
      font-weight: 900;
      line-height: 1.06;
      letter-spacing: -0.02em;
      color: #f1f5f9;
      margin-bottom: 18px;
    }
    .subline {
      font-size: 28px;
      font-weight: 500;
      color: #8ea1b4;
    }
    .mosaic {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 20px;
      margin-top: 8px;
    }
    .tile {
      background: #171f29;
      border: 1px solid #263140;
      border-radius: 6px;
      overflow: hidden;
    }
    .tile-img-wrap {
      position: relative;
      width: 100%;
      aspect-ratio: 616 / 353;
      background: #0d1218;
    }
    .tile-img-wrap img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .tile-idx {
      position: absolute;
      top: 12px;
      left: 12px;
      background: rgba(12, 16, 22, 0.85);
      color: #cbd5e1;
      font-size: 18px;
      font-weight: 700;
      padding: 3px 9px;
      border-radius: 3px;
    }
    .tile-pct {
      position: absolute;
      bottom: 0;
      right: 0;
      background: #4c6b22;
      color: #beee11;
      font-size: 24px;
      font-weight: 800;
      padding: 4px 12px;
    }
    .tile-info {
      padding: 14px 16px 16px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .tile-name {
      font-size: 22px;
      font-weight: 700;
      color: #e4ebf2;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .tile-price {
      font-size: 22px;
      font-weight: 700;
      color: #beee11;
      flex-shrink: 0;
    }
    .swipe {
      color: #beee11;
      font-weight: 700;
      letter-spacing: 0.02em;
    }
  </style>
</head>
<body>
  <div class="canvas">
    <div class="topbar">
      <div class="brand">
        <span>STEAM 特價</span>
        <span class="brand-tag">TW</span>
      </div>
      <div class="date-meta tab-num">${escapeHtml(dateShort)}</div>
    </div>

    <div class="hero">
      <div class="eyebrow">DAILY PICKS · TWD</div>
      <h1 class="headline">今日精選特價</h1>
      <p class="subline">4 款支援繁體中文 · 高好評折扣整理</p>
    </div>

    <div class="mosaic">${tiles}</div>

    <div class="footer">
      <span>${escapeHtml(SITE_LABEL)}</span>
      <span class="swipe">右滑看詳細 →</span>
    </div>
  </div>
</body>
</html>`;
}

function buildGameSlideHtml(deal, dataUri, idx, total, dateShort, nowMs) {
  const title = escapeHtml(deal.name);
  const titleLen = deal.name.length;
  const titleSize = titleLen > 24 ? 44 : titleLen > 16 ? 50 : 58;
  const revLabel = deal.reviewSummary || '好評';
  const revCount = formatCompactCount(deal.reviewCount);
  const revText = `${revLabel} ${deal.reviewPercent ?? ''}%${revCount ? ` · ${revCount} 篇評論` : ''}`;
  const countdown = formatCountdown(deal.discountExpiration, nowMs);
  const endDate = formatEndDateTaipei(deal.discountExpiration);
  const isUrgent = deal.discountExpiration && deal.discountExpiration * 1000 - nowMs < 24 * 60 * 60 * 1000;

  return `<!doctype html>
<html lang="zh-Hant">
<head>
  <meta charset="UTF-8" />
  <style>
    ${baseStyles()}
    .index-pill {
      font-size: 22px;
      font-weight: 700;
      color: #e4ebf2;
      letter-spacing: 0.06em;
    }
    .index-pill span { color: #647688; }
    .art-frame {
      margin-top: 38px;
      width: 100%;
      aspect-ratio: 616 / 353;
      background: #0d1218;
      border: 1px solid #2b3848;
      border-radius: 6px;
      overflow: hidden;
      position: relative;
    }
    .art-frame img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .rank-tag {
      position: absolute;
      top: 16px;
      left: 16px;
      padding: 5px 12px;
      background: rgba(12, 16, 22, 0.86);
      color: #dce6ef;
      font-size: 20px;
      font-weight: 700;
      border-radius: 3px;
    }
    .details {
      margin-top: 36px;
      display: flex;
      flex-direction: column;
      gap: 22px;
    }
    .game-title {
      font-size: ${titleSize}px;
      font-weight: 900;
      line-height: 1.18;
      letter-spacing: -0.015em;
      color: #f1f5f9;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .meta-row {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 14px;
    }
    .review {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      font-size: 24px;
      font-weight: 600;
      color: #66c0f4;
    }
    .dot {
      width: 11px;
      height: 11px;
      border-radius: 50%;
      background: #66c0f4;
    }
    .tag {
      font-size: 19px;
      font-weight: 700;
      padding: 4px 11px;
      border-radius: 3px;
      line-height: 1.3;
    }
    .tag-tc {
      color: #a4cde8;
      background: rgba(102, 192, 244, 0.14);
      border: 1px solid rgba(102, 192, 244, 0.25);
    }
    .tag-low {
      color: #fca5a5;
      background: rgba(239, 68, 68, 0.14);
      border: 1px solid rgba(239, 68, 68, 0.3);
    }
    .price-panel {
      margin-top: 12px;
      display: flex;
      align-items: stretch;
      border: 1px solid #2b3848;
      border-radius: 5px;
      overflow: hidden;
      background: #171f29;
    }
    .pct-box {
      background: #4c6b22;
      color: #beee11;
      font-size: 56px;
      font-weight: 900;
      padding: 22px 34px;
      display: flex;
      align-items: center;
      justify-content: center;
      letter-spacing: -0.02em;
    }
    .val-box {
      flex: 1;
      padding: 18px 32px;
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: 4px;
    }
    .orig-price {
      font-size: 24px;
      color: #6e8195;
      text-decoration: line-through;
    }
    .final-price {
      font-size: 52px;
      font-weight: 800;
      color: #f1f5f9;
      line-height: 1.05;
    }
    .countdown-line {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 18px 24px;
      background: #151c25;
      border: 1px solid #263140;
      border-radius: 4px;
      font-size: 23px;
    }
    .cd-label { color: #8ea1b4; }
    .cd-val {
      font-weight: 700;
      color: ${isUrgent ? '#f59e0b' : '#dce6ef'};
    }
  </style>
</head>
<body>
  <div class="canvas">
    <div class="topbar">
      <div class="index-pill tab-num">0${idx + 1} <span>/ 0${total}</span></div>
      <div class="brand">
        <span>STEAM 特價 TW</span>
        <span class="brand-tag">${escapeHtml(dateShort)}</span>
      </div>
    </div>

    <div class="art-frame">
      <img src="${dataUri}" alt="${title}" />
      <span class="rank-tag tab-num">熱門第 #${deal.rank} 名</span>
    </div>

    <div class="details">
      <h1 class="game-title">${title}</h1>

      <div class="meta-row">
        <span class="review tab-num"><span class="dot"></span>${escapeHtml(revText)}</span>
        ${deal.hasTraditionalChinese ? '<span class="tag tag-tc">繁體中文</span>' : ''}
        ${deal.isTrackedLow ? '<span class="tag tag-low">追蹤新低</span>' : ''}
      </div>

      <div class="price-panel">
        <div class="pct-box tab-num">-${deal.discountPercent}%</div>
        <div class="val-box">
          ${deal.originalPrice ? `<div class="orig-price tab-num">原價 ${escapeHtml(formatTwd(deal.originalPrice))}</div>` : ''}
          <div class="final-price tab-num">${escapeHtml(formatTwd(deal.finalPrice))}</div>
        </div>
      </div>

      <div class="countdown-line">
        <span class="cd-label">特價倒數${endDate ? `（至 ${escapeHtml(endDate)}）` : ''}</span>
        <span class="cd-val tab-num">${escapeHtml(countdown)}</span>
      </div>
    </div>

    <div class="footer">
      <span>價格以 Steam 商店頁面為準</span>
      <strong>完整 500 款見主頁連結</strong>
    </div>
  </div>
</body>
</html>`;
}

function buildCaption(picks, dateFull, nowMs) {
  const lines = [
    `Steam 台灣今日精選特價（${dateFull}）`,
    '',
    '整理 4 款支援繁體中文、玩家好評的折扣遊戲：',
    '',
  ];

  picks.forEach((d, idx) => {
    const revCount = formatCompactCount(d.reviewCount);
    const cd = formatCountdown(d.discountExpiration, nowMs);
    const orig = d.originalPrice ? `原價 ${formatTwd(d.originalPrice)} → ` : '';
    lines.push(`${idx + 1}. ${d.name}`);
    lines.push(`   ${orig}${formatTwd(d.finalPrice)}（-${d.discountPercent}%）｜好評 ${d.reviewPercent}%${revCount ? `（${revCount} 篇）` : ''}｜${cd}`);
    lines.push('');
  });

  lines.push(`完整前 500 款即時篩選清單見主頁連結：`);
  lines.push(SITE_URL);
  lines.push('');
  lines.push('※ 實際價格與特價結束時間以 Steam 商店頁面為準。');
  lines.push('');
  lines.push('#Steam特價 #Steam折扣 #PC遊戲 #遊戲推薦 #台灣玩家 #SteamSale #特價情報');
  return lines.join('\n');
}

function waitForDevToolsWs(child, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => reject(new Error('等待無頭瀏覽器啟動逾時')), timeoutMs);

    const onData = (chunk) => {
      buffer += chunk.toString('utf8');
      const match = buffer.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        child.stderr.off('data', onData);
        resolve(match[1]);
      }
    };

    child.stderr.on('data', onData);
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`瀏覽器提前結束（exit code ${code}）：${buffer}`));
    });
  });
}

class CdpClient {
  constructor(ws) {
    this.ws = ws;
    this.seq = 0;
    this.pending = new Map();

    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }

  send(method, params = {}, sessionId) {
    const id = ++this.seq;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }
}

async function renderSlidesWithChrome(slideHtmlList, outputPaths) {
  const browserPath = await findBrowserPath();
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'steam-ig-chrome-'));

  const child = spawn(
    browserPath,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-dev-shm-usage',
      '--hide-scrollbars',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );

  let ws;
  try {
    const wsUrl = await waitForDevToolsWs(child);
    ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });

    const cdp = new CdpClient(ws);
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });

    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send(
      'Emulation.setDeviceMetricsOverride',
      {
        width: SLIDE_W,
        height: SLIDE_H,
        deviceScaleFactor: 1,
        mobile: false,
      },
      sessionId
    );

    const { frameTree } = await cdp.send('Page.getFrameTree', {}, sessionId);
    const frameId = frameTree.frame.id;

    for (let i = 0; i < slideHtmlList.length; i += 1) {
      await cdp.send('Page.setDocumentContent', { frameId, html: slideHtmlList[i] }, sessionId);

      // Wait until fonts and embedded images are fully decoded
      await cdp.send(
        'Runtime.evaluate',
        {
          awaitPromise: true,
          expression: `(async () => {
            if (document.fonts?.ready) await document.fonts.ready;
            await Promise.all(Array.from(document.images).map(img =>
              img.complete ? Promise.resolve() : new Promise(r => { img.onload = r; img.onerror = r; })
            ));
            await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
            return document.images.length;
          })()`,
        },
        sessionId
      );

      const { data } = await cdp.send(
        'Page.captureScreenshot',
        {
          format: 'jpeg',
          quality: 92,
          clip: { x: 0, y: 0, width: SLIDE_W, height: SLIDE_H, scale: 1 },
        },
        sessionId
      );

      const buf = Buffer.from(data, 'base64');
      await fs.writeFile(outputPaths[i], buf);
      console.log(`  ✓ ${path.basename(outputPaths[i])} (${(buf.length / 1024).toFixed(1)} KB)`);
    }
  } finally {
    try {
      ws?.close();
    } catch {
      // ignore
    }
    try {
      child.kill('SIGKILL');
    } catch {
      // ignore
    }
    await new Promise((r) => setTimeout(r, 250));
    await fs.rm(userDataDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function main() {
  const dealsData = await readJsonOrDefault(DEALS_PATH, null);
  if (!dealsData?.deals?.length) {
    throw new Error('找不到有效的 public/data/deals.json，請先執行 npm run scan。');
  }

  const postedHistory = await readJsonOrDefault(POSTED_PATH, {});
  const now = new Date();
  const nowMs = now.getTime();
  const dateShort = formatDateShort(now);
  const dateFull = formatDateFull(now);

  const picks = pickDailyDeals(dealsData.deals, postedHistory, nowMs);
  console.log(`選出 ${picks.length} 款今日精選特價：`);
  picks.forEach((d, i) => {
    console.log(`  ${i + 1}. ${d.name} (${formatTwd(d.finalPrice)}, -${d.discountPercent}%, 好評 ${d.reviewPercent}%)`);
  });

  console.log('下載封面圖中...');
  const dataUris = await Promise.all(picks.map((d) => fetchImageAsDataUri(d)));

  await fs.mkdir(LATEST_DIR, { recursive: true });

  const slides = [
    buildCoverSlideHtml(picks, dataUris, dateShort),
    ...picks.map((deal, idx) => buildGameSlideHtml(deal, dataUris[idx], idx, picks.length, dateShort, nowMs)),
  ];

  const fileNames = slides.map((_, i) => `slide-0${i + 1}.jpg`);
  const outputPaths = fileNames.map((f) => path.join(LATEST_DIR, f));

  console.log('以無頭瀏覽器輸出 1080x1350 JPEG 輪播圖...');
  await renderSlidesWithChrome(slides, outputPaths);

  const caption = buildCaption(picks, dateFull, nowMs);
  await fs.writeFile(path.join(LATEST_DIR, 'caption.txt'), caption, 'utf8');

  const manifest = {
    generatedAt: now.toISOString(),
    date: dateFull,
    siteUrl: SITE_URL,
    slideCount: fileNames.length,
    slides: fileNames.map((file) => ({
      file,
      localPath: `./latest/${file}`,
      publicUrl: `${SITE_URL.replace(/\/$/, '')}/ig/latest/${file}`,
    })),
    games: picks.map((d) => ({
      appid: d.appid,
      name: d.name,
      originalPrice: d.originalPrice,
      finalPrice: d.finalPrice,
      discountPercent: d.discountPercent,
      reviewPercent: d.reviewPercent,
      reviewCount: d.reviewCount,
      discountExpiration: d.discountExpiration,
      url: d.url,
    })),
    caption,
  };

  await fs.writeFile(path.join(LATEST_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  console.log(`\n=== IG 輪播圖產生完成（${LATEST_DIR}）===`);
}

main().catch((err) => {
  console.error('IG 圖片產生失敗：', err);
  process.exit(1);
});
