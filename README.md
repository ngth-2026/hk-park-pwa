# 香港即時泊車查詢（HK Park PWA）

專為 **iPhone Safari** 設計的香港即時停車場與路邊咪錶查詢 PWA，支援 **加入主畫面全螢幕啟動**、免費部署至 **GitHub Pages**，並提供一鍵 **Google Maps 兩段式導航**（駕車到車場／咪錶 → 步行至目的地）。

---

## 核心功能

- **目的地搜尋（三層備援）**：數字政策辦公室 ALS（`www.als.gov.hk`）→ 地政總署（`www.map.gov.hk`，港鐵站／地標補強）→ OpenStreetMap Nominatim，另支援一鍵 GPS 定位與熱門商場快選。
- **全港多來源停車場名單合併（`gov_api` + `osm_private`）**：透過 `scripts/merge-carparks.mjs` 每日自動整合：
  - **來源 A**：香港政府 `carpark-info-vacancy` 開放數據 API（公營及已接入大型私營車場）。
  - **來源 B**：OpenStreetMap Overpass API（補齊未接入政府 API 的中小型露天、工廈與私營商場停車場，排除純住戶車位與非對外設施）。
  - 經距離 `< 40m` 與中英文名稱相似度智能去重（並將 OSM 營運商／類型／收費補全至政府清單），輸出統一格式 `public/data/carparks_merged.json`。
- **即時空位配對與篩選**：前端讀取 `./data/carparks_merged.json` 後，同步呼叫政府 `vacancy` API 配對實時空位數字；無空位數據的私營場如實標示 `私營場（無實時空位數據）`，並提供 **`只顯示有實時空位`** 快速篩選開關。
- **跨平台最新收費快速查核**：每張停車場卡片底部均提供：
  - `🔍 Google 查優惠`（搜尋 `[名稱] 泊車優惠 時租`）
  - `🅿️ 查 Parking L / 泊邊好`（搜尋 `site:parkingl.com OR site:parkbin.hk [名稱]`）
- **全港路邊咪錶**：透過 `scripts/fetch-meters.mjs` 合併運輸署官方 CSV，按街道／路段與 `150m` 空間分群輸出精簡 `public/data/meters.json`，並由 GitHub Actions 每 15 分鐘自動更新。
- **個人 Google Sheet 優先覆蓋與手動新增**：命中 `CUSTOM_SHEET_CSV_URL` 的記錄一律置頂顯示平日／假日收費、商場優惠與備註；亦可填寫選填欄位 `lat`、`lng` 手動新增任意秘點（App 內 **⚙️ 設定** 附「快速查座標小工具」）。
- **Google Maps 兩段式導航**：點選任一停車場或咪錶卡片，底部固定彈出：
  1. 🚗 **駕車去停車場／咪錶位置**
  2. 🚶 **泊好車步行去目的地**
- **iPhone Safari PWA 最佳化**：包含 `apple-mobile-web-app-capable`、`black-translucent` 狀態列、深藍「P」＋汽車圖示、`public/manifest.json` 與完整 `env(safe-area-inset-*)` 安全區內距。

---

## 本地開發與測試

```bash
npm install
npm run fetch:meters    # 下載運輸署 CSV 並更新 public/data/meters.json
npm run merge:carparks  # 合併政府 API 與 OSM 私營停車場至 public/data/carparks_merged.json
npm test                # 執行單元測試
npm run dev             # 啟動本地開發伺服器（連接埠 5173）
npm run build           # 建置 GitHub Pages 靜態檔案至 ./dist（base: './'）
npm run preview         # 本地預覽建置結果
```

---

## 個人 Google Sheet（CSV）設定指南

### 1. 標題列格式（相容舊版 8 欄，另加 5 個選填欄）

```text
park_id,match_name,hourly_weekday,hourly_weekend,day_night_park,mall_promo,notes,updated_at,lat,lng,address,height_limit,operator
```

- **覆蓋現有政府／私營車場**：填入 `park_id`（優先）或 `match_name`（中英文關鍵字），後方 `lat`、`lng` 留空即可。
- **手動新增私營／露天秘點**：填寫 `match_name` 及 `lat`、`lng`（可於 App 右上角 **⚙️ 設定 → 📍 快速查座標小工具** 一鍵複製），並可選填 `address`、`height_limit`、`operator`。

### 2. 發布為 CSV 連結

在 Google Sheet 點選：**檔案 → 共用 → 發布至網絡** → 選擇工作表並將格式改為 **逗號分隔值 (.csv)** → 複製產生的網址，貼到 App 右上角 **⚙️ 設定**（或寫入 `src/config.js` 的 `CUSTOM_SHEET_CSV_URL`）。

### 3. 6 大營運商通用規則（`operator_rules` 分頁，選填補底）

若未命中 `data` 分頁的單一商場精準記錄，可發布另一個 `operator_rules` 分頁為 CSV，填入 `src/config.js` 的 `OPERATOR_RULES_CSV_URL`（或於 App 右上角 **⚙️ 設定** 貼上）：

```text
operator_id,operator_name,match_keywords,general_rates,promo_and_ev_rules,tips,updated_at
```

- `match_keywords` 以 `|` 分隔多個關鍵字（不分大小寫），會比對停車場中文名、英文名、營運商與地址。
- 卡片會以柔和徽章（如 `🏢 領展通用規則`）及預設折疊的提示框呈現；已顯示 `⭐ 個人最新記錄` 的商場不會重複顯示通則。

---

## GitHub Actions 自動化流程

- `.github/workflows/update-carparks.yml`：每天香港時間凌晨 04:00（`cron: '0 20 * * *'`）自動合併並更新 `public/data/carparks_merged.json`。
- `.github/workflows/update-meters.yml`：每 15 分鐘自動更新 `public/data/meters.json`。
- `.github/workflows/deploy.yml`：當 `main` 有推送或上述兩個資料流程更新成功後，自動建置並部署至 GitHub Pages。
