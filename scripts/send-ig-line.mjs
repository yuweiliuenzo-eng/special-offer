import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const IG_DIR = path.resolve(__dirname, '..', 'public', 'ig');
const MANIFEST_PATH = path.join(IG_DIR, 'latest', 'manifest.json');
const POSTED_PATH = path.join(IG_DIR, 'posted.json');

const DRY_RUN = process.argv.includes('--dry-run');
const NOTIFY_ONLY = process.argv.includes('--notify-only');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function readJsonOrDefault(filePath, fallback) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'));
  } catch {
    return fallback;
  }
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

async function pushLine(messages, authHeader, to) {
  const res = await fetch('https://api.line.me/v2/bot/message/push', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: authHeader,
    },
    body: JSON.stringify({ to, messages }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`LINE push 失敗 (HTTP ${res.status}): ${errText}`);
  }
}

function buildNotifyMessage(manifest, previewUrl) {
  const gamesList = (manifest.games || [])
    .map((g, idx) => `${idx + 1}. ${g.name}（NT$${g.finalPrice} / -${g.discountPercent}%）`)
    .join('\n');
  return [
    `今日 Steam 特價已自動發布至 IG @wodezhanghao81！（${manifest.date}）`,
    '',
    gamesList,
    '',
    `圖文預覽：${previewUrl}`,
  ].join('\n');
}

async function main() {
  const manifest = await readJsonOrDefault(MANIFEST_PATH, null);
  if (!manifest?.slides?.length) {
    throw new Error('找不到 public/ig/latest/manifest.json，請先執行 npm run ig:generate。');
  }

  const versionTag = Date.now();
  const siteBase = (manifest.siteUrl || 'https://yuweiliuenzo-eng.github.io/special-offer').replace(/\/$/, '');
  const imageUrls = manifest.slides.map((s) => `${s.publicUrl}?v=${versionTag}`);
  const previewUrl = `${siteBase}/ig/`;

  if (DRY_RUN) {
    console.log('=== DRY RUN：檢查即將推播至 LINE 的 IG 內容 ===');
    console.log(`模式：${NOTIFY_ONLY ? 'NOTIFY_ONLY（發文完成通知）' : 'FULL（5 張圖 + 文案）'}`);
    if (NOTIFY_ONLY) {
      console.log(buildNotifyMessage(manifest, previewUrl));
    } else {
      imageUrls.forEach((u, i) => console.log(`  [${i + 1}] ${u}`));
      console.log(`預覽頁：${previewUrl}`);
      console.log('\n--- 文案預覽 ---');
      console.log(manifest.caption);
    }
    console.log('\n=== 驗證通過（尚未實際推播）===');
    return;
  }

  const rawToken = (process.env.LINE_CHANNEL_ACCESS_TOKEN || '').trim();
  const to = (process.env.LINE_USER_ID || '').trim();
  if (!rawToken || !to) {
    throw new Error('缺少 LINE_CHANNEL_ACCESS_TOKEN 或 LINE_USER_ID 環境變數。');
  }
  const authHeader = rawToken.toLowerCase().startsWith('bearer ') ? rawToken : `Bearer ${rawToken}`;

  if (NOTIFY_ONLY) {
    console.log('推播 IG 發布完成通知至 LINE...');
    await pushLine([{ type: 'text', text: buildNotifyMessage(manifest, previewUrl) }], authHeader, to);
    console.log('=== LINE 通知推播成功 ===');
    return;
  }

  console.log('確認 GitHub Pages 圖片已可存取...');
  const ready = await waitForPublicUrl(imageUrls[0]);
  if (!ready) {
    console.warn('第一張圖片 HEAD 檢查未即時回傳 200，仍嘗試推播...');
  }

  // Push #1: 5 carousel slide images
  console.log('推播 5 張輪播圖至 LINE...');
  await pushLine(
    imageUrls.map((url) => ({
      type: 'image',
      originalContentUrl: url,
      previewImageUrl: url,
    })),
    authHeader,
    to
  );

  // Push #2: copy-ready caption + mobile download page link
  console.log('推播文案與下載頁連結至 LINE...');
  await pushLine(
    [
      { type: 'text', text: manifest.caption },
      {
        type: 'text',
        text: `今日 IG 輪播圖已更新（若圖片載入較慢，可直接開啟以下連結存圖與複製文案）：\n${previewUrl}`,
      },
    ],
    authHeader,
    to
  );

  // Record posted games so future daily posts avoid repeating within 14 days
  const posted = await readJsonOrDefault(POSTED_PATH, {});
  const nowIso = new Date().toISOString();
  for (const game of manifest.games || []) {
    posted[String(game.appid)] = nowIso;
  }
  await fs.writeFile(POSTED_PATH, JSON.stringify(posted, null, 2), 'utf8');

  console.log('=== LINE 推播成功，並已更新 posted.json 防重複紀錄 ===');
}

main().catch((err) => {
  console.error('推播失敗：', err.message);
  process.exit(1);
});
