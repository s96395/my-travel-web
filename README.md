# 沈迷旅行 Addicted to YSHEN Travel

從行前規劃、旅途中記錄到旅後分享，都能在同一個網站完成的旅程管理工具。以個人旅程管理與旅伴共編為主，適合用手機操作，可以加到主畫面當 App 使用，重要資訊離線也看得到。

- 正式網站：https://my-travel-web-pi.vercel.app/

## 主要功能

- Google 登入，旅程可以邀請朋友一起編輯
- 每日行程：收藏地點、排進每一天、拖曳調整順序、地圖顯示路線
- 班機、住宿、待辦事項
- 記帳與分攤：沒有帳號的同行者也能被分攤，支援公費，旅途中隨時看結算
- 導航與「給司機看」（顯示當地語言的地址）
- 唯讀分享：不用登入就能看的行程頁
- 首頁旅行足跡地圖與旅行花費統計
- 潛旅可以記錄潛水

## 技術

- 前端：Vite、JavaScript、PWA（vite-plugin-pwa）
- 資料：Firebase Authentication、Cloud Firestore
- 地圖：Google 地圖、MapLibre
- 部署：Vercel（網站與 `api/` 伺服器端函式、每天定時清理座標）

## 資料夾

| 位置 | 內容 |
|---|---|
| `app/` | 網站本體（原始碼、資料庫規則 `app/firestore.rules`、測試） |
| `api/` | Vercel 伺服器端函式（後台統計、清理座標、地點查詢） |
| `docs/` | 產品、權限、畫面與上線說明 |
| `vercel.json` | 建置設定、排程、登入轉址 |

## 本機開發

```bash
cd app
npm ci
npm run emulators   # 另開一個視窗：啟動本機 Firebase 模擬器（開發模式會連它）
npm run dev         # 開發
npm test            # 單元測試
npm run build       # 建置
```

環境設定說明見 [app/env/README.md](app/env/README.md)。

## 上線

程式送 PR 到 `next`，要上線時再把 `next` 合併到 `main`。細節見 [docs/DEPLOY.md](docs/DEPLOY.md)。
