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

async function graphPost(endpoint, params, token) {
  const url = `https://graph.facebook.com/${API_VERSION}/${endpoint}`;
  const body = new URLSearchParams({ ...params, access_token: token });
  const res = await fetch(url, { method: 'POST', body });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(`Meta Graph API 錯誤 (${endpoint}): ${JSON.stringify(data.error || data)}`);
  }
  return data;
}

async function graphGet(endpoint, fields, token) {
  const url = `https://graph.facebook.com/${API_VERSION}/${endpoint}?fields=${encodeURIComponent(fields)}&access_token=${encodeURIComponent(token)}`;
  const res = await fetch(url);
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(`Meta Graph API 查詢錯誤 (${endpoint}): ${JSON.stringify(data.error || data)}`);
  }
  return data;
}

async function waitContainerFinished(containerId, token) {
  for (let i = 0; i < 20; i += 1) {
    const status = await graphGet(containerId, 'status_code', token);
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

  if (DRY_RUN) {
    console.log('=== DRY RUN：檢查即將發布的 IG 輪播圖 ===');
    console.log(`日期：${manifest.date}`);
    console.log(`張數：${manifest.slides.length} 張`);
    manifest.slides.forEach((s, i) => {
      console.log(`  [${i + 1}] ${s.publicUrl}`);
    });
    console.log('\n--- 文案預覽 ---');
    console.log(manifest.caption);
    console.log('\n=== 驗證通過（尚未實際發文）===');
    return;
  }

  const igUserId = process.env.IG_USER_ID;
  const token = process.env.IG_ACCESS_TOKEN;
  if (!igUserId || !token) {
    throw new Error('缺少 IG_USER_ID 或 IG_ACCESS_TOKEN 環境變數。若只要測試清單請加上 --dry-run。');
  }

  console.log(`開始建立 ${manifest.slides.length} 個 IG 輪播子容器...`);
  const childIds = [];
  for (const slide of manifest.slides) {
    const res = await graphPost(
      `${igUserId}/media`,
      { image_url: slide.publicUrl, is_carousel_item: 'true' },
      token
    );
    childIds.push(res.id);
    console.log(`  ✓ ${slide.file} -> container ${res.id}`);
  }

  for (const id of childIds) {
    await waitContainerFinished(id, token);
  }

  console.log('建立輪播主貼文容器...');
  const carousel = await graphPost(
    `${igUserId}/media`,
    {
      media_type: 'CAROUSEL',
      children: childIds.join(','),
      caption: manifest.caption,
    },
    token
  );
  await waitContainerFinished(carousel.id, token);

  console.log('發布至 Instagram...');
  const published = await graphPost(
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
