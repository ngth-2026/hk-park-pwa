# 香港即時泊車查詢（HK Park PWA）

專為 **iPhone Safari** 設計的香港即時停車場與路邊咪錶查詢 PWA，支援 **加入主畫面全螢幕啟動**、免費部署至 **GitHub Pages**，並提供一鍵 **Google Maps 兩段式導航**（駕車到車場／咪錶 → 步行至目的地）。

---

## 核心功能

- **目的地搜尋（三層備援）**：數字政策辦公室 ALS（`www.als.gov.hk`）→ 地政總署（`www.map.gov.hk`，港鐵站／地標補強）→ OpenStreetMap Nominatim，另支援一鍵 GPS 定位與熱門商場快選。
- **即時政府及參與商場停車場**：串接 `api.data.gov.hk/v1/carpark-info-vacancy`（繁中 + 英文雙語），顯示實時空位、EV 空位、限高、時租／日泊／夜泊收費與「🔍 查最新優惠」搜尋連結。
- **私營／公眾停車場擴充（OpenStreetMap）**：透過 `scripts/fetch-private-carparks.mjs` 每週自動從 OpenStreetMap 抓取全港有標記的私營、商場、屋苑及露天停車場（排除非對外開放及與政府 API 重複項目），輸出 `public/data/private-carparks.json` 並標示「私營 · 無即時空位」。
- **全港路邊咪錶**：透過 `scripts/fetch-meters.mjs` 合併運輸署官方 CSV，排除測試柱與停用咪錶，按街道／路段與 `150m` 空間分群輸出精簡 `public/data/meters.json`，並由 GitHub Actions 每 15 分鐘自動更新。
- **個人 Google Sheet 覆蓋與手動新增秘點**：支援覆蓋任何政府／私營停車場的平日與假日收費、商場優惠與備註；亦可填寫選填欄位 `lat`、`lng` 手動新增任意私營／爛地場（App 內 **⚙️ 設定** 附「快速查座標小工具」）。
- **Google Maps 兩段式導航**：點選任一停車場或咪錶卡片，底部固定彈出：
  1. 🚗 **駕車去停車場／咪錶位置**
  2. 🚶 **泊好車步行去目的地**
- **iPhone Safari PWA 最佳化**：包含 `apple-mobile-web-app-capable`、`black-translucent` 狀態列、深藍「P」＋汽車圖示（`public/apple-touch-icon.png`、`public/icon-192.png`、`public/icon-512.png`）、`public/manifest.json` 與完整 `env(safe-area-inset-*)` 安全區內距。

---

## 本地開發與測試

```bash
npm install
npm run fetch:meters   # 下載運輸署 CSV 並更新 public/data/meters.json
npm run fetch:private  # 抓取 OpenStreetMap 私營停車場並更新 public/data/private-carparks.json
npm test               # 執行單元測試
npm run dev            # 啟動本地開發伺服器（連接埠 5173）
npm run build          # 建置 GitHub Pages 靜態檔案至 ./dist（base: './'）
npm run preview        # 本地預覽建置結果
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

---

## GitHub Actions 自動化流程

- `.github/workflows/update-meters.yml`：每 15 分鐘自動更新 `public/data/meters.json`。
- `.github/workflows/update-private-carparks.yml`：每週一凌晨自動更新 `public/data/private-carparks.json`。
- `.github/workflows/deploy.yml`：當 `main` 有推送或上述兩個資料流程更新成功後，自動建置並部署至 GitHub Pages。
