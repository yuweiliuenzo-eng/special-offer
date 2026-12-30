import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const IG_DIR = path.resolve(__dirname, '..', 'public', 'ig');
const MANIFEST_PATH = path.join(IG_DIR, 'latest', 'manifest.json');
const POSTED_PATH = path.join(IG_DIR, 'posted.json');

const API_VERSION = 'v21.0';
const DRY_RUN = process.argv.includes('--dry-run');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function readJsonOrDefault(filePath, fallback) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function getGraphBase(token) {
  // Instagram API with Instagram Login tokens start with "IG..."
  return token.startsWith('IG')
    ? `https://graph.instagram.com/${API_VERSION}`
    : `https://graph.facebook.com/${API_VERSION}`;
}

async function waitForPublicUrl(url, maxAttempts = 10) {
  for (let i = 0; i < maxAttempts; i += 1) {
    try {
      const res = await fetch(url, { method: 'HEAD' });
      if (res.ok) return true;
    } catch {
      // Retry
    }
    if (i < maxAttempts - 1) await sleep(3000);
  }
  return false;
}

async function graphPost(baseUrl, endpoint, params, token) {
  const url = `${baseUrl}/${endpoint}`;
  const body = new URLSearchParams({ ...params, access_token: token });
  const res = await fetch(url, { method: 'POST', body });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(`Instagram API 錯誤 (${endpoint}): ${JSON.stringify(data.error || data)}`);
  }
  return data;
}

async function graphGet(baseUrl, endpoint, fields, token) {
  const url = `${baseUrl}/${endpoint}?fields=${encodeURIComponent(fields)}&access_token=${encodeURIComponent(token)}`;
  const res = await fetch(url);
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(`Instagram API 查詢錯誤 (${endpoint}): ${JSON.stringify(data.error || data)}`);
  }
  return data;
}

async function waitContainerFinished(baseUrl, containerId, token) {
  for (let i = 0; i < 20; i += 1) {
    const status = await graphGet(baseUrl, containerId, 'status_code', token);
    if (status.status_code === 'FINISHED') return;
    if (status.status_code === 'ERROR') {
      throw new Error(`IG 媒體容器處理失敗：${containerId}`);
    }
    await sleep(3000);
  }
  throw new Error(`等待 IG 媒體容器處理逾時：${containerId}`);
}

async function main() {
  const manifest = await readJsonOrDefault(MANIFEST_PATH, null);
  if (!manifest?.slides?.length) {
    throw new Error('找不到 public/ig/latest/manifest.json，請先執行 npm run ig:generate。');
  }

  const versionTag = Date.now();
  const slidesWithBust = manifest.slides.map((s) => ({
    ...s,
    fetchUrl: `${s.publicUrl}?v=${versionTag}`,
  }));

  if (DRY_RUN) {
    console.log('=== DRY RUN：檢查即將發布的 IG 輪播圖 ===');
    console.log(`日期：${manifest.date}`);
    console.log(`張數：${slidesWithBust.length} 張`);
    slidesWithBust.forEach((s, i) => {
      console.log(`  [${i + 1}] ${s.fetchUrl}`);
    });
    console.log('\n--- 文案預覽 ---');
    console.log(manifest.caption);
    console.log('\n=== 驗證通過（尚未實際發文）===');
    return;
  }

  const token = (process.env.IG_ACCESS_TOKEN || '').trim();
  if (!token) {
    throw new Error('缺少 IG_ACCESS_TOKEN 環境變數。若只要測試清單請加上 --dry-run。');
  }

  const baseUrl = getGraphBase(token);
  const isDirectIg = baseUrl.includes('graph.instagram.com');
  console.log(`使用 API 端點：${baseUrl}（${isDirectIg ? 'Instagram 直接登入' : 'Facebook Graph'}）`);

  // Resolve exact IG User ID automatically for Instagram Login tokens
  let igUserId = (process.env.IG_USER_ID || '').trim();
  if (isDirectIg) {
    try {
      const me = await graphGet(baseUrl, 'me', 'user_id,username', token);
      if (me?.user_id) {
        igUserId = String(me.user_id);
        console.log(`已驗證 IG 帳號：@${me.username || 'unknown'} (user_id: ${igUserId})`);
      }
    } catch (err) {
      console.warn(`查詢 /me 失敗，改用 IG_USER_ID 環境變數：${err.message}`);
    }
  }
  if (!igUserId) {
    throw new Error('缺少 IG_USER_ID 環境變數（且無法由 /me 自動取得）。');
  }

  console.log('確認 GitHub Pages 圖片已可存取...');
  const ready = await waitForPublicUrl(slidesWithBust[0].fetchUrl);
  if (!ready) {
    console.warn('第一張圖片 HEAD 檢查未即時回傳 200，仍嘗試建立 IG 容器...');
  }

  console.log(`開始建立 ${slidesWithBust.length} 個 IG 輪播子容器...`);
  const childIds = [];
  for (const slide of slidesWithBust) {
    const res = await graphPost(
      baseUrl,
      `${igUserId}/media`,
      { image_url: slide.fetchUrl, is_carousel_item: 'true' },
      token
    );
    childIds.push(res.id);
    console.log(`  ✓ ${slide.file} -> container ${res.id}`);
  }

  for (const id of childIds) {
    await waitContainerFinished(baseUrl, id, token);
  }

  console.log('建立輪播主貼文容器...');
  const carousel = await graphPost(
    baseUrl,
    `${igUserId}/media`,
    {
      media_type: 'CAROUSEL',
      children: childIds.join(','),
      caption: manifest.caption,
    },
    token
  );
  await waitContainerFinished(baseUrl, carousel.id, token);

  console.log('發布至 Instagram...');
  const published = await graphPost(
    baseUrl,
    `${igUserId}/media_publish`,
    { creation_id: carousel.id },
    token
  );

  const posted = await readJsonOrDefault(POSTED_PATH, {});
  const nowIso = new Date().toISOString();
  for (const game of manifest.games || []) {
    posted[String(game.appid)] = nowIso;
  }
  await fs.writeFile(POSTED_PATH, JSON.stringify(posted, null, 2), 'utf8');

  console.log(`=== 發布成功！Media ID: ${published.id} ===`);
}

main().catch((err) => {
  console.error('IG 發布失敗：', err.message);
  process.exit(1);
});
