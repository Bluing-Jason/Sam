# Solar Monitoring Platform

Version solar-v1.0.5, bridge 3.7.1. Multi-station monitoring for GE100B solar controllers, with a Python HTTP bridge and a single HTML frontend.

[繁體中文說明](README.md)

## Features

- Live station readings, maps, NVR connectivity and battery alerts.
- Long-term CSV recording, historical file selection, daily energy statistics and supply forecasts.
- System settings for project sizing, devices, branding, collection and email notifications.
- Per-recipient enable switches and separate alert/report subscriptions.
- Project sizing with a single 60, 120, 200 or 400 Ah battery and an insufficient-capacity warning.

## Fresh installation

Use Python 3.10 or newer. The backend uses only the standard library. The browser loads Chart.js, Leaflet, fonts and map tiles online. Weather forecasts use Open-Meteo.

Run these commands from the project directory on Linux:

```sh
mkdir -p data
cp config.example.json config.json
cp email_config.example.json email_config.json
cp .env.example .env
# Edit .env and set your own TY_AUTH_USER and a strong TY_AUTH_PASS.
python3 -B bridge.py --log-dir ./data
```

Visit http://localhost:8080/ and add devices under System Settings → Devices. Configure authentication and an HTTPS reverse proxy before public access. Authentication is disabled when TY_AUTH_PASS is unset.

On Windows, create/copy the files with PowerShell New-Item / Copy-Item, then run `python -B bridge.py --log-dir ./data`. The backend reads .env beside bridge.py.

## Existing installations and data

Back up first. Replace only bridge.py and solar_dashboard.html, keeping them at the same version. Do not overwrite existing configuration or data with the examples.

--log-dir selects the CSV directory. config.json, email_config.json and pv_accum.json are stored in its parent directory. For example, --log-dir /var/www/solar/data uses /var/www/solar/config.json. Preserve your existing paths and startup arguments.

The published source defaults its fallback controller address to 127.0.0.1. Configure your own device addresses in settings, or set the fallback using --ge-host.

Real site configuration, recipients, passwords, CSV files and accumulated energy data are excluded from this repository and covered by .gitignore. Back these up separately.

If your existing Linux service is named ty-solar.service, restart after replacing the program files:

```sh
sudo systemctl restart ty-solar.service
sudo systemctl status ty-solar.service --no-pager
```

## Sizing formulas

Enter average total load P (W), daily operating hours H, days without solar D, nominal battery voltage V, and select one battery capacity.

- Daily energy: E = P × H (Wh).
- PV capacity: round up E × 1.2 ÷ (4 × 0.70) (Wp).
- Theoretical battery requirement: round up E × 1.2 × D ÷ (V × 0.95 × 0.95) (Ah).
- Available backup days: selected capacity × V × 0.95 × 0.95 ÷ (E × 1.2).

Fixed assumptions: 20% load allowance, 4 peak sun hours/day, 70% PV efficiency, 95% usable battery capacity and 95% battery-to-load efficiency. The calculator compares the requirement with one selected battery; it does not combine batteries. The battery specifications and BMS must permit 95% discharge. PV sizing covers daily supply and does not include extra capacity to recharge a multi-day deficit within a target recovery period. Account for shade, seasons and equipment limits when selecting hardware.

## Tests

Python tests use isolated data and mocked SMTP. JavaScript tests use the built-in Node.js test runner. No additional packages are needed; tests do not poll actual devices or send email.

```sh
PYTHONUTF8=1 python3 -B -m unittest discover -s tests -p 'test_*.py'
node --test tests/test_settings.cjs tests/test_prediction.cjs tests/test_daily_energy.cjs tests/test_recipients.cjs tests/test_prediction_overview.cjs
```

In PowerShell, set `$env:PYTHONUTF8='1'` before Python tests and use python instead of python3.

## V3.7.0: All-station forecast

Use the Intelligent Forecast button or #/predictions for all configured stations. The page sorts high-risk stations first, supports search/status filters and refreshes analysis every minute.

- Shows voltage-based battery estimates, no-solar autonomy, charging estimates, and three future days of cloud, sunshine duration, rain and temperature.
- The three-day scenario requires fresh readings, valid battery settings, complete daily consumption records, at least 20 hours of generation data in the last 24 hours and complete weather data. No-solar autonomy remains available without weather or generation records.
- The conservative scenario first deducts remaining-day average load without crediting remaining-day solar, then discounts historical average generation by forecast cloud cover for three complete Hong Kong calendar days. Stored energy is capped at usable battery capacity. It does not locate outages within a day or guarantee supply.
- CSV exports include a UTF-8 BOM for Excel. The complete report is a self-contained HTML download. Print / PDF opens the report, whose Print button supports browser Save as PDF. Exports always contain all stations regardless of the current filter; no emails are sent. Reports contain station readings and should be handled accordingly.
- Deploy matching bridge.py and solar_dashboard.html only, preserving all existing configuration and data.

Additional regression tests: node --test tests/test_prediction_overview.cjs.

## solar-v1.0.3: Compact station rows

The forecast page now shows one row per station and reuses the dashboard background, table and divider palette. Rows summarize risk, battery, autonomy, charging, tomorrow's weather and three-day estimates. Expand a row for detailed weather and advice. Filtering, automatic refresh and complete exports are retained. Deploy only solar_dashboard.html; no service restart is needed. The bridge remains at 3.7.0.

## solar-v1.0.4 Faster history charts

Station details share one compact request covering 30 days plus 90 minutes for intervals crossing midnight. Switching between 7, 15 and 30 days incorporates current live readings. Each station's in-memory browser cache expires after 60 seconds, at Hong Kong midnight or after a successful CSV save in the page. A failed refresh keeps the previous chart visible and offers a retry.

Bridge 3.7.1 supports the optional `view=chart` parameter on `/api/log_get`. Each entry in `samples` follows the order of `columns`. Default responses and full CSV downloads keep the existing format. Back up the installation, update bridge.py and solar_dashboard.html and restart the solar bridge service.

## solar-v1.0.5 Station-specific daily consumption

Each station averages its latest seven complete Hong Kong calendar days in the previous 30 days. Saved CSV load readings use the history chart's trapezoidal integration and midnight boundaries. Intervals over 90 minutes are skipped. Today and days with less than 24 hours of coverage are excluded. If one to six days qualify, the forecast shows the actual sample count. With no qualifying days or zero mean consumption, autonomy and three-day battery estimates are withheld. Low-voltage warnings remain active.

No-solar runtime in hours equals remaining usable Wh divided by mean consumption in Wh/day, multiplied by 24. Remaining Wh uses battery capacity, usable fraction, voltage and estimated charge percentage. Consumption is prorated until midnight and deducted in full for each of the next three days. Instantaneous net charging current is used only for time to full. The overview, station details and reports share the calculation and identify the dates used.

To upgrade from solar-v1.0.4, take a backup and replace only `solar_dashboard.html`. No service restart or changes to configuration or history are needed.
