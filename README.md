# Tama Pixel Studio（第一＋第二階段）

專為 **Apple iPad A16（iPadOS Safari + Apple Pencil 第一代）** 設計的 Tamagotchi Meets / MyMeets 像素人物繪製、BMAK 即時合成總覽與二進位 ZIP 雙向解碼／編碼 Web App（PWA）。

## 第二階段新增功能
- **日間／夜間模式**：頂部太陽／月亮一鍵切換，使用 `LocalStorage` 持久化，初次依 iPadOS 系統外觀決定預設，且完全不影響像素 RGBA 資料與匯出結果。
- **BMAK 即時合成總覽工作區（`B | M | A | K | 總覽`）**：獨立 `Composite Renderer`，支援 B/M/A/K 同步影格預覽與播放、透明／淺色／深色預覽底色、單一分類顯示開關、缺少影格提示與補齊、合成順序／座標位移微調（標示待實機確認），以及保留影格編號的分類快速編輯。
- **MyMeets 二進位編碼器與 ZIP 匯出系統**：完整產生 12 個二進位檔（`01cXXXX_Offset_B.txt` ~ `12cXXXX_Char_K.txt`）並置於單一人物資料夾內，嚴格保留人物 ID 前導零，支援 9 項匯出前自動檢查、本機壓縮下載、iPadOS 系統分享與內部無損往返驗證。
- **實機相容性測試流程與紀錄**：內建電腦本機 MyMeets 與 iPad Meets Link 操作指引及 IndexedDB 測試紀錄表，清楚區分「內部往返通過」與「實機驗證 MyMeets 相容」。

---

## 一、資料夾結構

```text
tama-pixel-studio/
├── .github/workflows/deploy.yml   # GitHub Pages 自動部署（HTTPS）
├── public/
│   ├── manifest.webmanifest       # PWA Manifest（支援加入 iPad 主畫面）
│   ├── sw.js                      # 離線快取 Service Worker
│   ├── icons/                     # 180x180 / 192x192 / 512x512 像素風格圖示
│   └── samples/                   # 測試用 MyMeets 樣本 ZIP
├── src/
│   ├── parser/mymeets/            # 獨立 MyMeets 二進位解析器模組（與 UI 完全解耦）
│   │   ├── types.ts               # 解析型別、未知欄位與報告結構
│   │   ├── rgb565.ts              # Big-Endian RGB565 色彩與 0x07E0 透明色轉換
│   │   ├── spriteDecoder.ts       # 4bpp LSB-first 精靈解碼器
│   │   ├── zipParser.ts           # JSZip 純二進位讀取與 Offset/Tbl/Char 關聯解析
│   │   ├── encoderStub.ts         # 第二階段重新編碼架構預留與 4bpp 檢查器
│   │   └── index.ts
│   ├── engine/
│   │   ├── pixelOps.ts            # 整數座標像素繪圖、Bresenham、填色、選取、PNG 輸出
│   │   └── projectFactory.ts      # 專案與 B/M/A/K 工作區建立／匯入轉換
│   ├── storage/
│   │   └── projectDb.ts           # IndexedDB 多專案與原始 ZIP 二進位儲存
│   ├── components/
│   │   ├── PixelCanvas.tsx        # Apple Pencil / 雙指縮放平移 / 防手掌誤觸畫布引擎
│   │   ├── PixelThumbnail.tsx     # 無模糊像素縮圖元件
│   │   ├── LayerPanel.tsx         # 圖層新增／複製／刪除／改名／排序／隱藏
│   │   ├── PalettePanel.tsx       # 調色盤、RGB565 對齊、單格 15 色提示
│   │   ├── TimelineBar.tsx        # 影格時間軸、播放預覽、洋蔥皮
│   │   ├── ZipInspectorModal.tsx  # ZIP 匯入與已解析／未知欄位透明報告
│   │   ├── ProjectManagerModal.tsx# 多角色專案管理
│   │   └── ExportPreviewModal.tsx # 1×/4×/8× PNG 預覽下載與第二階段檢查
│   ├── styles/studio.css          # iPad 橫向工作室介面與觸控友善排版
│   ├── types/studio.ts            # 編輯器核心資料結構
│   ├── App.tsx                    # 主工作台
│   └── main.tsx                   # React 進入點與 Service Worker 註冊
├── tests/
│   ├── fixtures/sample_pianitchi_260.zip
│   ├── mymeetsParser.test.ts      # 實際樣本 51 張精靈二進位解析驗證測試
│   └── pixelOps.test.ts           # 像素引擎單元測試
├── index.html
├── package.json
├── tsconfig.json
└── vite.config.ts
```

---

## 二、MyMeets 樣本（鋼琴吉 c0260）二進位解析結果

### 已驗證結構
- **Offset 檔案（`Offset_B/M/A/K.txt`）**：`uint32` Little-Endian 全域位移陣列。`B` 起始於 `0x0400`，且 `B(0x0400 + 0x3450) → M(0x3850 + 0x1AB0) → A(0x5300 + 0x1F00) → K(0x7200 + 0x0E00 = 0x8000)` 完全連續。
- **精靈標頭（6 bytes）**：`Byte[0]=width`、`Byte[1]=height`、`Byte[2]=colorCount`。
- **調色盤（`colorCount × 2` bytes）**：Big-Endian RGB565；所有 51 張精靈的索引 0 均為 `0x07E0`（純綠 `#00FF00` 透明色鍵）。
- **像素資料（`ceil(width × height / 2)` bytes）**：無壓縮 **4bpp 索引像素，低半位元組優先（LSB-first）**，每張精靈結尾以 `0x00` 補齊至 4-byte 邊界。
- **四分類實測內容**：
  - `B`（主體）：14 格（44×50 ×9、30×36 ×4、36×30 ×1）
  - `M`（眼部）：19 格（44×16 ×15、30×10 ×3、10×30 ×1）
  - `A`（頭部配件）：11 格（44×38 ×7、30×26 ×3、26×30 ×1）
  - `K`（裝飾配件）：7 格（44×26 ×4、30×18 ×3）

### 尚未完全驗證（已原樣保留、不猜測）
1. `Tbl_B`（228 bytes）、`Tbl_M`（4 bytes）、`Tbl_A`（12 bytes）、`Tbl_K`（8 bytes）的完整欄位語意。
2. 精靈標頭 `Byte[3..5]`（樣本內固定為 `00 01 FF`）。
3. 各 `Char_*` 檔尾全零保留區塊（B: 296B / M: 626B / A: 326B / K: 286B）的容量對齊規則。
4. `B` 類精靈中觀察到的左上角 `(0,0)~(3,0)` 像素與單點純原色（`#0000FF`、`#00FFFF`、`#FF0000`）定位／換色標記規則。

---

## 三、本機安裝與啟動步驟

> 需求：Node.js 20+（建議 LTS v22）與 npm。

```bash
cd tama-pixel-studio
npm install
npm test        # 執行 MyMeets ZIP 解析與像素引擎測試
npm run dev     # 啟動開發伺服器（--host 支援同區域網路 iPad 連線測試）
npm run build   # 產出正式版 dist/
```

---

## 四、GitHub Pages（HTTPS）部署與 iPad 加入主畫面

iPadOS Safari 需要透過 **HTTPS** 才能完整啟用 PWA Service Worker 與「加入主畫面」獨立視窗模式。本專案已內建 `.github/workflows/deploy.yml`：

1. 在 GitHub 建立一個新的 Repository（例如 `tama-pixel-studio`）。
2. 將本專案推送至 `main` 分支：
   ```bash
   git init
   git add .
   git commit -m "feat: Tama Pixel Studio Phase 1"
   git branch -M main
   git remote add origin https://github.com/<你的帳號>/tama-pixel-studio.git
   git push -u origin main
   ```
3. 到 GitHub Repository 的 **Settings → Pages → Build and deployment**：
   - 將 **Source** 設為 **GitHub Actions**。
4. Actions 完成後，即可在 iPad Safari 開啟：
   `https://<你的帳號>.github.io/tama-pixel-studio/`
5. 在 iPad Safari 點擊右上角 **分享按鈕 → 加入主畫面（Add to Home Screen）**，即可全螢幕橫向啟動 Tama Pixel Studio。
