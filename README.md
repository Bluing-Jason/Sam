# 太陽能監察平台

版本 solar-v1.0.5，橋接 3.7.1。GE100B 太陽能控制器的多站點監察平台，使用 Python HTTP 橋接及單一 HTML 前端。

[English documentation](README.en.md)

## 功能

- 多站點即時數據、地圖、NVR 在線狀態及電池告警。
- CSV 長期記錄、歷史選檔、每日發電／用電統計及供電預測。
- 系統設定：容量計算、站點設備、品牌、資料採集及郵件通知。
- 收件人可個別啟用，並分別選擇警報及報表。
- 新項目容量計算：單顆電池只可選 60、120、200、400 Ah，容量不足時提示。

## 全新安裝

需要 Python 3.10 或以上，後端只用標準函式庫；瀏覽器需連線載入 Chart.js、Leaflet、字體及地圖。天氣預測使用 Open-Meteo。

以下指令適用於 Linux，請在本專案目錄執行：

```sh
mkdir -p data
cp config.example.json config.json
cp email_config.example.json email_config.json
cp .env.example .env
# 編輯 .env，填入自訂 TY_AUTH_USER 及強密碼 TY_AUTH_PASS。
python3 -B bridge.py --log-dir ./data
```

開啟 http://localhost:8080/，在「系統設定 → 站點設備」加入自己的設備。透過公網使用時，須先設定認證，並使用 HTTPS 反向代理；未設定 TY_AUTH_PASS 時不會啟用認證。

Windows 可用 PowerShell 的 New-Item / Copy-Item 建立目錄及複製範本，再執行 `python -B bridge.py --log-dir ./data`。後端從 bridge.py 所在目錄讀取 .env。

## 保留現有數據

現有安裝只需更新 bridge.py 及 solar_dashboard.html；請先備份，不要用範本覆蓋現有設定或數據。兩個程式檔應使用同一版本。

--log-dir 指定 CSV 目錄。config.json、email_config.json 及 pv_accum.json 位於該目錄的上一層。例如 --log-dir /var/www/solar/data 對應 /var/www/solar/config.json。請保留原有資料路徑及啟動參數。

公開程式的備用控制器位址預設為 127.0.0.1；請在站點設定填入自己的設備位址，或使用 --ge-host 指定備用位址。

本儲存庫不包含實際站點設定、收件人、密碼、CSV 或累積發電數據；這些檔案已加入 .gitignore。請另行備份。

若現有 Linux 服務名稱為 ty-solar.service，替換程式檔後可執行：

```sh
sudo systemctl restart ty-solar.service
sudo systemctl status ty-solar.service --no-pager
```

## 容量計算

輸入設備總平均功率 P（W）、每日運行時間 H（小時）、無發電備用天數 D、電池標稱電壓 V，並選擇單顆電池容量。

- 每日用電量：E = P × H（Wh）。
- 太陽能板總功率：向上取整 E × 1.2 ÷ (4 × 0.70)（Wp）。
- 理論電池需求：向上取整 E × 1.2 × D ÷ (V × 0.95 × 0.95)（Ah）。
- 所選電池可備用天數：容量 × V × 0.95 × 0.95 ÷ (E × 1.2)。

固定假設：負載預留 20%、有效日照 4 小時／日、太陽能系統效率 70%、可放電比例 95%、電池至負載效率 95%。平台比較理論需求及所選單顆規格，不會組合多顆電池。95% 可放電比例須由電池規格及 BMS 允許。太陽能板結果估算日常供電，不包括指定時間內補回多日虧電的額外容量，實際選型仍須考慮遮擋、季節及設備限制。

## 驗證

Python 測試使用隔離資料及模擬 SMTP；JavaScript 測試使用 Node.js 內建測試工具。無需安裝套件，不會連接實際設備或寄出郵件。

```sh
PYTHONUTF8=1 python3 -B -m unittest discover -s tests -p 'test_*.py'
node --test tests/test_settings.cjs tests/test_prediction.cjs tests/test_daily_energy.cjs tests/test_recipients.cjs tests/test_prediction_overview.cjs
```

PowerShell 執行 Python 測試前可設定 `$env:PYTHONUTF8='1'`，並使用 python 代替 python3。

## V3.7.0：全站智能預測

按頂部「⚡ 智能預測」或開啟 #/predictions，可集中查看所有站點。高風險優先排列，支援搜尋及狀態篩選；每分鐘自動更新天氣／歷史分析。

- 顯示電壓估算電量、無太陽能續航、充滿估算，以及未來三日雲量、日照、降雨及溫度。
- 三日電量情景須有新鮮讀值、有效電池設定、完整日用電紀錄、近 24 小時至少 20 小時有效發電紀錄及完整天氣。缺少天氣或發電紀錄時仍可估算無發電續航。
- 情景先扣除今日餘下平均用電、不計餘下發電，再以歷史平均發電按預報雲量保守折減，模擬未來三個完整香港日期；每日期末電量受可用電池容量限制。此估算不能判定日內斷電時刻，不能保證現場供電。
- 「匯出 CSV（Excel）」下載 UTF-8 CSV；「下載完整報告」下載可離線開啟的 HTML 報告；「列印 / PDF」開啟報告，再使用報告內列印按鈕另存 PDF。報告包含全部站點，與搜尋／篩選無關；不會寄送郵件。報告含站點讀值，請按需要妥善保管。
- 程式更新只需同版 bridge.py 及 solar_dashboard.html。保留既有設定和全部數據。

新增回歸測試：node --test tests/test_prediction_overview.cjs。

## solar-v1.0.3：緊湊逐列介面

智能預測改為每站一列，底色、表格及分隔線沿用主頁原有深藍灰色彩。預設只顯示站點、風險、電量、續航、充滿時間、明日天氣及三日電量；按「展開」查看詳細天氣及建議。篩選、自動更新及完整報表匯出保留。此版僅部署 solar_dashboard.html，無須重啟服務，橋接維持 3.7.0。

## solar-v1.0.4 歷史圖表加速

站點詳情頁共用一次精簡歷史讀取，包含近 30 天及額外 90 分鐘的跨日計算資料。切換 7、15、30 天時會重新合併即時讀數。每站在瀏覽器記憶體快取 60 秒，香港日期變更或本頁成功寫入 CSV 時失效。讀取失敗會保留上一張圖並提示重試。

橋接 3.7.1 的 `/api/log_get` 可選用 `view=chart`，按 `columns` 的順序傳回 `samples`。預設查詢及完整 CSV 下載格式沿用原有設定。部署時備份並更新 bridge.py 和 solar_dashboard.html，再重新啟動太陽能橋接服務。

## solar-v1.0.5 按各站日均用電預測

各站從過去 30 個香港曆日選取最近 7 個完整日。沿用歷史圖表的梯形積分，按香港午夜分段，只計 CSV 已保存的負載功率。超過 90 分鐘的間隔不補算。排除今天及有效覆蓋不足 24 小時的日子。只有 1 至 6 天時按實際天數平均並標示，沒有完整日或日均用電為零時不推算續航及三日電量。低電壓告警判斷保留。

無發電續航（小時）＝目前可用電量（Wh）÷ 歷史日均用電（Wh/日）× 24。目前可用電量按站點電池容量、可用比例、電壓及估算剩餘百分比計算。今天按剩餘時間比例扣除用電，明日起每天扣除同一日均用電。即時淨充電電流只用於估算充滿時間。總覽、站點詳情及匯出報表共用計算結果，並列出採用日期。

從 solar-v1.0.4 更新時先備份，僅替換 `solar_dashboard.html`。無須重啟服務或改動任何設定與歷史資料。
