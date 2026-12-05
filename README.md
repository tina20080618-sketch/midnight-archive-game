# 午夜檔案室：記憶迷局（V1.1 多裝置版）

3～5 人**各用自己的手機**一起玩的合作推理遊戲。
一個人建立房間、拿到邀請碼，其他人打開同一個網址，輸入邀請碼加入就能玩。**玩家只需要「遊戲網址 + 邀請碼」。**

- 後端：Python Flask（`app.py`，Flask 物件名稱 `app`）
- 前端：HTML + CSS + JavaScript（V1.0 不用 Three.js，3D 之後階段再加）
- 前後端用 JSON API 同步：每支手機每秒問一次最新狀態（輪詢）
- 不使用任何付費 AI API
- 上一版（一支手機傳來傳去）的備份在 `midnight_web_v1_passdevice/`

## 怎麼玩（3 步）

1. **建房間：** 一個人打開遊戲網址，輸入名字，按「建立房間」，會得到 4 碼邀請碼。
2. **加入：** 其他人用自己的手機打開同一個網址，輸入名字和邀請碼，按「加入房間」。3～5 人到齊後，房主按「開始調查」。
3. **一起破案：** 輪到你時手機會顯示「輪到你了！」，翻兩張牌。你翻過的牌都會記進自己手機的「我的線索」（配對成功是完整句子，沒配對到的是碎片，並標上牌的編號）。只有你的手機看得到，要用說的告訴大家。找齊三條 ⭐ 關鍵線索後解開保險箱，最後大家一起指認兇手。

## 檔案說明

| 檔案 | 用途 |
|---|---|
| `app.py` | Flask 主程式、JSON API |
| `game_logic.py` | 房間與遊戲規則（等待室、翻牌、輪流、保險箱、指認、房間過期） |
| `clues.py` | 線索資料（12 條線索、保險箱新線索、密碼、提示）。**增減卡牌只要改這裡** |
| `story.py` | 劇情文字（簡介、時間表、嫌疑人、場景、結局） |
| `templates/index.html` | 網頁骨架 |
| `static/style.css` | 夜晚舊圖書館風格（手機優先） |
| `static/game.js` | 前端畫面與輪詢 |
| `test_api.py` | 3 支假手機完整玩一遍的自動測試 |
| `test_rooms.py` | 房間過期測試 |
| `original/main_safe.py` | 原本的文字版程式（保留原始檔案） |
| `requirements.txt` / `Procfile` / `render.yaml` | 安裝與部署設定（含 gunicorn） |

## 在 Windows 本機執行（Chrome）

打開「命令提示字元」，輸入：

```
cd midnight_web
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
python app.py
```

接著用 Chrome 開啟 http://127.0.0.1:5000 。（`python` 不能用就改打 `py`。）

**想讓同一個 Wi-Fi 的手機一起玩：** 在命令提示字元輸入 `ipconfig`，找到「IPv4 位址」（例如 192.168.1.23），
其他人的手機打開 `http://192.168.1.23:5000`。第一次執行時，Windows 防火牆若跳出視窗，請按「允許存取」。

## 部署到 Render（用 GitHub，免費方案即可）

1. **放上 GitHub：** 在 GitHub 建一個新的 repository，把這個資料夾裡的檔案全部上傳（`app.py`、`requirements.txt`、`templates`、`static` 等都要在最外層）。
2. **在 Render 建立服務：** 登入 render.com → New → **Web Service** → 連結你的 GitHub → 選這個 repository。
   - Runtime 選 **Python**
   - Build Command：`pip install -r requirements.txt`
   - Start Command：`gunicorn app:app --workers 1 --threads 4`
   （repository 裡有 `render.yaml`，用 Blueprint 建立會自動帶入這些設定。）
3. **完成：** 部署好之後，Render 會給你一個網址（像 `https://xxx.onrender.com`）。把這個網址給大家，建立房間後再給邀請碼就可以玩了。

> 免費方案閒置一陣子會休眠，第一次打開可能要等約 30～60 秒。

### 為什麼一定要 `--workers 1`？

所有房間和遊戲狀態都存在**程式的記憶體**裡（不用資料庫，最簡單）。如果 gunicorn 開了多個 worker，
每個 worker 各有自己的一份記憶體：你建立房間時在 A worker，朋友加入時可能被送到 B worker，就會出現「找不到房間」。
所以只開 1 個 worker，再用 `--threads 4` 讓它同時處理多支手機的請求（程式裡有鎖，不會同時改壞同一個房間）。

因為存在記憶體：伺服器重開機或 Render 休眠重啟後，進行中的房間會消失；房間閒置超過 3 小時也會自動刪除。

## 規則重點

- 輪流翻牌：只有「輪到你」的手機能翻牌，其他人會看到你翻的牌（兩張牌的文字都看得到），之後牌會翻回去或標上「已配對（某某）」。
- 「我的線索」分成「配對成功」（完整句子）和「翻過的碎片」（半句，標著「第幾號牌」，牌背上有編號方便對照）。只有那支手機看得到。別人後來配對成功時，大家的碎片裡那張牌會被拿掉。伺服器不會把別人的線索或碎片文字傳給你的手機。
- 三條 ⭐ 線索（1、6、12）被任何人配對後，保險箱解鎖，任何人都可以在自己的手機輸入密碼；全隊共用錯誤次數，錯 3 / 6 / 9 次會依序出現提示。
- 保險箱打開後，線索 13～15 公開給所有人，大家一起去園遊會，任何人可以按「指認」，結果同步給所有人。
- 結局後按「重新開始」，全部玩家回到等待室（名單還在）。
- 有人手機沒電或離線：房主可以按「略過目前玩家」。玩家名字旁的綠點代表在線。
- 手機重新整理、切換 App 都沒關係，會自動回到房間（玩家密鑰存在手機的 localStorage）。清除瀏覽器資料就回不去了。

## 自動測試

先用很短的翻牌等待時間啟動伺服器（Windows）：

```
set MIDNIGHT_REVEAL_SECONDS=0.3
python app.py
```

另開一個命令提示字元：

```
cd midnight_web
venv\Scripts\activate
python test_api.py
python test_rooms.py
```

## 設定（環境變數，平常不用動）

| 名稱 | 預設 | 說明 |
|---|---|---|
| `MIDNIGHT_MIN_PLAYERS` | 3 | 最少人數。**一個人測試時設成 1**：`set MIDNIGHT_MIN_PLAYERS=1` |
| `MIDNIGHT_MAX_PLAYERS` | 5 | 最多人數 |
| `MIDNIGHT_REVEAL_SECONDS` | 2.5 | 翻開兩張牌後，讓大家看清楚的秒數 |
| `MIDNIGHT_ROOM_TTL` | 10800 | 房間閒置幾秒後刪除 |

## 想改卡牌數量？

只改 `clues.py` 的 `CLUES`：新增或刪除一組 `{"id":..., "star":..., "a":..., "b":...}`，卡牌數量、畫面、測試都會跟著變。
若改了 `star`（關鍵線索），保險箱的解鎖條件也會自動跟著改。

## 3D 版畫面（V2.0～V4.0，仍屬於 v1 系列）

- 牌桌改成 Three.js 3D 場景：夜晚的圖書館檔案室（書架、舊資料夾、窗邊保存櫃、窗外夜雨、檯燈與灰塵、牆邊的保險箱、三位嫌疑人卡通立牌）。
- 所有模型和貼圖都是程式即時產生的（`static/scene3d.js`），沒有外部模型檔、沒有付費 API。
- Three.js r160（MIT 授權）放在 `static/vendor/three.module.min.js`，不用連外部 CDN。
- 後端（`app.py`、`game_logic.py`、`clues.py`、`story.py`）和 API 完全沒改，規則、房間、私人線索都跟平面版一樣。
- 3D 卡牌可以直接點；翻牌、配對發光、保險箱開門、指認鏡頭都有動畫，其他人的手機會從同步狀態看到同樣的動畫。
- 開場有一段從門口走到桌邊的運鏡，可以按「跳過開場」或點一下畫面跳過。
- 手機會自動降低解析度、關掉陰影、限制 30 fps。
- 裝置不支援 WebGL 時會自動改用平面版；網址後面加 `?flat=1` 也可以強制使用平面版。
- 平面版備份在 `midnight_web_v1_flat/`。
