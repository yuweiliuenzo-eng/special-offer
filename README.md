# Steam 台灣特價掃描器（方案 A：前 500 款熱門折扣）

不需要租伺服器、**電腦關機也 24 小時自動運作**的 Steam 台灣區（TWD）特價掃描網站。

## 核心特色與防過期機制
1. **解法 1｜前端倒數與自動隱藏過期商品**：每款遊戲記錄 `discountExpiration`（截止時間戳），瀏覽器即時倒數計時，到期立即自動隱藏並統計已隱藏款數。
2. **解法 2｜每小時定時掃描對準換檔**：GitHub Actions 設定 `cron: '5 * * * *'`（每小時第 05 分），剛好接在台灣時間 `01:00 / 02:00` Steam 換檔之後，也支援在 GitHub 網頁手動一鍵重跑。
3. **解法 3｜透明更新時間**：頂部狀態列顯示「上次雲端掃描時間（相對時間 + 台灣精確時間）」，並附註實際價格以 Steam 商店頁面為準。
4. **無 repo 膨脹**：透過 `actions/upload-pages-artifact` 直接部署至 GitHub Pages，並用 `actions/cache` 保存歷史低價與繁中快取，不把每小時資料變動一直 commit 進 Git 歷史。

## 目錄結構
```text
steam-deals/
├── .github/workflows/update-deals.yml   # GitHub Actions 每小時自動掃描 + 部署
├── scripts/
│   ├── fetch-deals.mjs                  # 掃描前 500 款台灣區特價遊戲
│   └── serve.mjs                        # 本機預覽伺服器
├── public/
│   ├── index.html
│   ├── style.css
│   ├── app.js
│   └── data/
│       ├── deals.json                   # 最新特價清單
│       ├── history.json                 # 追蹤過的最低價紀錄
│       └── games-meta.json              # 繁中支援快取
└── package.json
```

## 本機執行方式
```bash
# 重新掃描前 500 款（Windows 若遇到憑證驗證錯誤可加上 --use-system-ca）
node --use-system-ca scripts/fetch-deals.mjs

# 啟動本機預覽伺服器（http://localhost:4173）
npm run serve
```

## 部署到 GitHub Pages（電腦關機也能用）
1. 登入 GitHub，建立一個新的 **Public（公開）** Repository（例如 `steam-deals-tw`）。
2. 將 `steam-deals` 資料夾內的所有檔案（包含隱藏資料夾 `.github/`）上傳到 Repository 的 `main` 分支：
   - **方法一（無需指令）**：使用 [GitHub Desktop](https://desktop.github.com/) 加入資料夾並 Publish。
   - **方法二（網頁上傳）**：在 Repository 點 `uploading an existing file` 拖入檔案（注意確認 `.github/workflows/update-deals.yml` 有一起上傳）。
3. 進入 Repository 的 **Settings → Pages**：
   - **Build and deployment → Source** 選擇 **GitHub Actions**。
4. 進入 **Actions** 分頁，點選 `Update & Deploy Steam Deals` → **Run workflow** 手動執行第一次。
5. 等約 1 分鐘完成後，在 **Settings → Pages** 就會看到你的專屬網址，之後電腦關機每小時都會自動更新！

## 注意事項
- **追蹤新低**標籤是依據本腳本歷次掃描記錄的最低價（非 Steam 全歷史紀錄）。第一次掃描會建立基準價，第二次之後才會開始標示追蹤新低。
- 收藏清單與深淺色主題存在瀏覽器 `localStorage`，不需帳號即可使用。
