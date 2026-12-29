# 香港即時泊車查詢（HK Park PWA）

專為 **iPhone Safari** 設計的香港即時停車場與路邊咪錶查詢 PWA，支援 **加入主畫面全螢幕啟動**、免費部署至 **GitHub Pages**，並提供一鍵 **Google Maps 兩段式導航**（駕車到車場／咪錶 → 步行至目的地）。

---

## 核心功能

- **目的地搜尋（三層備援）**：數字政策辦公室 ALS（`www.als.gov.hk`）→ 地政總署（`www.map.gov.hk`，港鐵站／地標補強）→ OpenStreetMap Nominatim，另支援一鍵 GPS 定位與熱門商場快選。
- **即時停車場**：串接 `api.data.gov.hk/v1/carpark-info-vacancy`（繁中 + 英文雙語），顯示實時空位、EV 空位、限高、時租／日泊／夜泊收費與「🔍 查最新優惠」搜尋連結。
- **全港路邊咪錶**：透過 `scripts/fetch-meters.mjs` 合併運輸署官方 CSV，排除測試柱與停用咪錶，按街道／路段與 `150m` 空間分群輸出精簡 `public/data/meters.json`，並由 GitHub Actions 每 15 分鐘自動更新。
- **個人 Google Sheet 自訂優惠覆蓋**：透過發布至網絡的 CSV 連結優先覆蓋停車場平日／假日收費、日泊／夜泊、高亮商場泊車優惠及個人備註；未設定或讀取失敗時會靜默退回顯示政府資料。
- **Google Maps 兩段式導航**：點選任一停車場或咪錶卡片，底部固定彈出：
  1. 🚗 **駕車去停車場／咪錶位置**
  2. 🚶 **泊好車步行去目的地**
- **iPhone Safari PWA 最佳化**：包含 `apple-mobile-web-app-capable`、`black-translucent` 狀態列、深藍「P」＋汽車圖示（`public/apple-touch-icon.png`、`public/icon-192.png`、`public/icon-512.png`）、`public/manifest.json` 與完整 `env(safe-area-inset-*)` 安全區內距。

---

## 本地開發與測試

```bash
npm install
npm run fetch:meters   # 下載運輸署 CSV 並更新 public/data/meters.json
npm test               # 執行單元測試（Phase 1–4）
npm run dev            # 啟動本地開發伺服器（連接埠 5173）
npm run build          # 建置 GitHub Pages 靜態檔案至 ./dist（base: './'）
npm run preview        # 本地預覽建置結果
```

---

## 個人 Google Sheet（CSV）設定指南

### 1. 建立試算表與固定 8 個標題列

第 1 列請固定使用以下 8 個英文欄位名稱：

```text
park_id,match_name,hourly_weekday,hourly_weekend,day_night_park,mall_promo,notes,updated_at
```

### 2. 發布為 CSV 連結

在 Google Sheet 點選：**檔案 → 共用 → 發布至網絡** → 選擇工作表並將格式改為 **逗號分隔值 (.csv)** → 複製產生的網址。

### 3. 套用方式（任選其一）

- **方式 A（直接改程式）**：編輯 `src/config.js`，將連結填入 `CUSTOM_SHEET_CSV_URL`。
- **方式 B（手機免改程式）**：打開 App 右上角 **「⚙️ 設定」** 貼上連結並儲存（亦支援一鍵下載 CSV 範本）。

---

## GitHub Pages 與定時咪錶更新設定

推送專案至 GitHub 倉庫（預設分支 `main`）後，請依序完成以下設定：

1. **Settings → Pages**
   - 在 **Build and deployment → Source** 選擇 **GitHub Actions**（不要選 Deploy from a branch）。
2. **Settings → Actions → General**
   - 在 **Workflow permissions** 選擇 **Read and write permissions**（讓 `.github/workflows/update-meters.yml` 可自動 `commit` 最新的 `public/data/meters.json`）。
   - 若倉庫有啟用 Actions 限制，請確認已允許執行 GitHub Actions。
3. **確認兩個自動流程運作正常**（前往 **Actions** 分頁）：
   - `Update HK Parking Meters Data`（`.github/workflows/update-meters.yml`）：每 15 分鐘定時抓取運輸署 CSV 並更新 `public/data/meters.json`（亦可手動按 `Run workflow`）。
   - `Deploy to GitHub Pages`（`.github/workflows/deploy.yml`）：每次推送至 `main` 或上述咪錶更新流程成功完成後，透過 `workflow_run` 自動執行 `npm run build` 並部署至 GitHub Pages。

> **iPhone 加入主畫面**：用 Safari 打開 `https://<你的用戶名>.github.io/<倉庫名>/` → 點選底部 **分享** 圖示 → **加入主畫面**，名稱預設為「**香港泊車**」。
