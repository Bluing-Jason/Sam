// Run with: node --test tests/test_prediction.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const html = fs.readFileSync(path.join(__dirname, '..', 'solar_dashboard.html'), 'utf8');
const script = Array.from(html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi))
  .map(m => m[1]).find(s => s.trim());
const HOUR = 3600000;
const NOW = Date.parse('2026-10-21T12:00:00+08:00');

function harness(fetchImpl) {
  let now = NOW;
  const nodes = new Map();
  function element() {
    return {
      dataset: {}, isConnected: true, innerHTML: '', textContent: '',
      addEventListener() {}, querySelectorAll() { return []; },
      classList: { contains() { return false; }, add() {}, remove() {} },
    };
  }
  const document = {
    body: { getAttribute() { return 'device'; } },
    getElementById(id) {
      // Main script only registers UI events; tests do not run boot or equipment polling.
      if (!nodes.has(id)) nodes.set(id, element());
      return nodes.get(id);
    },
    querySelectorAll() { return []; }, addEventListener() {},
  };
  class Clock extends Date { static now() { return now; } }
  const context = vm.createContext({
    document, window: { addEventListener() {} }, Date: Clock,
    console: { warn() {}, error() {}, log() {} },
    fetch: fetchImpl || (async () => { throw Error('Unexpected network call'); }),
    setTimeout() { return 1; }, clearTimeout() {}, setInterval() { return 1; }, clearInterval() {},
  });
  vm.runInContext(script.replace(/\bboot\(\);\s*$/, ''), context);
  const api = vm.runInContext('({State, appendHistoryPoint, calcRecentGeneration, loadPredictionHistory, historicalDailyLoad, buildStationPrediction, renderPredictionPanel, refreshVisiblePrediction, _predictionHistoryCache})', context);
  return { ...api, nodes, document, setNow(value) { now = value; } };
}
function point(t, pvP = 100, loadP = 20) { return {t, pvP, loadP}; }
function csvRow(t, pv = '100', load = '20') {
  return {timestamp_ms: String(t), pv_power_w: pv, load_power_w: load};
}
function close(actual, expected) { assert.ok(Math.abs(actual - expected) < 1e-7, actual + ' != ' + expected); }

test('one hour of polling gives generation statistics but no daily consumption', () => {
  const h = harness();
  for (let i = 0; i <= 1200; i++) h.appendHistoryPoint('a', point(NOW - HOUR + i * 3000));
  assert.equal(h.State.history.a.length, 1201);
  const energy = h.calcRecentGeneration('a');
  close(energy.sampledHours, 1);
  close(energy.avgPvW, 100);
  assert.equal(h.buildStationPrediction({id:'a'}).dailyLoad, null);
});

test('history expires by time and keeps a full 24 hours even at one-second polling', () => {
  const h = harness();
  for (let i = 0; i <= 86410; i++) h.appendHistoryPoint('a', point(NOW - 24 * HOUR - 10000 + i * 1000));
  assert.equal(h.State.history.a.length, 86401);
  assert.equal(h.State.history.a[0].t, NOW - 24 * HOUR);
});

test('a fresh browser can immediately use three half-hour CSV samples', async () => {
  let calls = 0;
  const rows = [csvRow(NOW - HOUR), csvRow(NOW - HOUR / 2), csvRow(NOW)];
  const h = harness(async url => {
    calls++;
    assert.ok(url.includes('/api/log_get?deviceId=a&limit=50000&since='));
    const params = new URL('http://localhost' + url).searchParams;
    assert.equal(params.get('view'), 'chart');
    assert.equal(Number(params.get('since')), NOW - (30 * 24 + 12 + 1.5) * HOUR);
    return {ok: true, json: async () => ({success: true, rows})};
  });
  await Promise.all([h.loadPredictionHistory('a'), h.loadPredictionHistory('a')]);
  assert.equal(calls, 1);
  assert.equal(h.State.history.a, undefined);
  const energy = h.calcRecentGeneration('a');
  close(energy.sampledHours, 1);
  h.State.data.a = {online:true,lastUpdate:NOW,lastReading:{batVoltage:12, loadCurrent:1}};
  const row = h.buildStationPrediction({id:'a', batVMin:10, batVMax:13, batCapacityAh:100});
  assert.equal(row.autonomy, null);
  assert.equal(row.days.length, 0);
  assert.match(row.notes.join(' '), /沒有完整日/);
});

test('CSV and dense live samples use elapsed time rather than sample counts', async () => {
  const h = harness(async () => ({ok:true, json:async () => ({success:true,
    rows:[csvRow(NOW - 2 * HOUR, '0'), csvRow(NOW - HOUR, '0'), csvRow(NOW, '100')]})}));
  await h.loadPredictionHistory('a');
  // Last hour ramps linearly from 0 W to 100 W, sampled every three seconds.
  for (let i = 0; i <= 1200; i++) h.appendHistoryPoint('a', point(NOW - HOUR + i * 3000, i / 12));
  const energy = h.calcRecentGeneration('a');
  close(energy.sampledHours, 2);
  close(energy.avgPvW, 25);
  assert.equal(h._predictionHistoryCache.a.load, null);
});

test('sparse, invalid, expired and future data cannot manufacture enough valid history', () => {
  const h = harness();
  h.State.history.a = [point(NOW - 12 * HOUR), point(NOW - 6 * HOUR), point(NOW)];
  assert.equal(h.calcRecentGeneration('a'), null);
  h.State.history.a = [point(NOW - HOUR), point(NOW - HOUR/2, null), point(NOW)];
  assert.equal(h.calcRecentGeneration('a'), null);
  h.State.history.a = [point(NOW - 25 * HOUR), point(NOW), point(NOW + HOUR)];
  assert.equal(h.calcRecentGeneration('a'), null);
  h.State.history.a = [point(NOW - HOUR/2), point(NOW - HOUR/4), point(NOW)];
  assert.equal(h.calcRecentGeneration('a'), null);
});

test('failed CSV load falls back to live history and retries without flooding requests', async () => {
  let calls = 0;
  const h = harness(async () => { calls++; throw Error('offline'); });
  h.State.history.a = [point(NOW - HOUR), point(NOW - HOUR/2), point(NOW)];
  await h.loadPredictionHistory('a');
  await h.loadPredictionHistory('a');
  assert.equal(calls, 1);
  assert.ok(h.calcRecentGeneration('a'));
  h.setNow(NOW + 31000);
  await h.loadPredictionHistory('a');
  assert.equal(calls, 2);
});

test('CSV cache refreshes after five minutes and does not mix station data', async () => {
  let calls = 0;
  const h = harness(async () => ({ok:true, json:async () => {calls++; return {success:true,
    rows:[csvRow(NOW - HOUR), csvRow(NOW - HOUR/2), csvRow(NOW)]};}}));
  await h.loadPredictionHistory('a');
  await h.loadPredictionHistory('a');
  assert.equal(calls, 1);
  assert.equal(h.calcRecentGeneration('b'), null);
  h.setNow(NOW + 300001);
  await h.loadPredictionHistory('a');
  assert.equal(calls, 2);
});

const midnight = NOW - 12 * HOUR;
function hourly(start, hours, load = 20) {
  return Array.from({length:hours + 1}, (_, i) => csvRow(start + i * HOUR, '100', String(load)));
}
const station = {id:'a', lat:22, lon:114, batVMin:10, batVMax:14, batCapacityAh:100, batUsableRatio:1};
const online = () => ({online:true, lastUpdate:NOW, lastReading:{batVoltage:12,batCurrent:-50,loadCurrent:50,loadPower:600}});

test('CSV uses seven latest complete HK days with equal weights and excludes interruptions and live peaks', () => {
  const h = harness();
  const rows = [];
  for (let i = 1; i <= 9; i++) {
    // Skip the second day, and vary sample density and load across the rest.
    if (i === 2) continue;
    const steps = i % 2 === 0 ? 24 : 48;
    for (let j = 0; j <= steps; j++) {
      rows.push(csvRow(midnight - i * 24 * HOUR + j * 24 * HOUR / steps, null, j===0 || j===steps ? 0 : 10*i));
    }
  }
  rows.push(...hourly(midnight + HOUR, 11, 2000));
  h.State.data.a = online();
  h.State.history.a = [point(midnight - HOUR, 0, 5000)];
  const load = h.historicalDailyLoad('a', rows.reverse(), NOW);
  const included = [8,7,6,5,4,3,1];
  close(load.wh, included.reduce((s,i)=>s+10*i*(i%2===0?23:23.5),0)/7);
  assert.deepEqual([...load.dates], included.map(i=>'2026-10-'+(21-i)));
  assert.equal(h.historicalDailyLoad('a', hourly(midnight-31*24*HOUR,24), NOW), null);
  const partial = hourly(midnight-24*HOUR,24);
  partial[10].load_power_w = '';
  assert.equal(h.historicalDailyLoad('a', partial, NOW), null);
});

test('a full day of recorded consumption works even without weather or recent PV', async () => {
  const h = harness(async () => ({ok:true,json:async()=>({success:true,
    rows:hourly(midnight-48*HOUR,24).map(row=>({...row,pv_power_w:null}))})}));
  h.State.data.a = online();
  await h.loadPredictionHistory('a');
  const row = h.buildStationPrediction(station);
  close(row.dailyLoad.wh,480);
  close(row.autonomy,30);
  assert.equal(row.days.length,0);
  assert.match(row.notes.join(' '),/僅有 1 天/);
});

test('forecast cache changes date at HK midnight even inside the five-minute window', async () => {
  let calls = 0;
  const h = harness(async () => ({ok:true,json:async()=>{calls++;return {success:true,rows:hourly(midnight-24*HOUR,24)};}}));
  h.setNow(midnight - 1000);
  await h.loadPredictionHistory('a');
  assert.equal(h._predictionHistoryCache.a.load,null);
  h.setNow(midnight);
  await h.loadPredictionHistory('a');
  assert.equal(calls,2);
  assert.equal(h._predictionHistoryCache.a.load.wh,480);
  h.setNow(midnight+24*HOUR);
  assert.equal(h.buildStationPrediction(station).dailyLoad,null);
});

test('panel, summary and risk refresh from CSV and ignore late replies after navigation', async () => {
  let resolveHistory;
  const h = harness(async url => {
    if (url.startsWith('/api/weather')) return {ok:true, json:async () => ({success:true,
      forecast:[21,22,23,24].map(day=>({date:'2026-10-'+day,cloud_cover_mean:50,solar_quality:'fair',weather_label:'多雲'}))})};
    return new Promise(resolve => { resolveHistory = () => resolve({ok:true,json:async()=>({success:true,rows:hourly(midnight-24*HOUR,36)})}); });
  });
  h.State.data.a = online();
  const mount = h.document.getElementById('dvPredContent');
  const weather = {}, summary = {};
  mount.querySelector = () => weather;
  mount.closest = () => ({querySelector:()=>summary});
  const promise = h.renderPredictionPanel(station);
  resolveHistory();
  await promise;
  assert.match(mount.innerHTML,/日均用電 480 Wh/);
  assert.match(mount.innerHTML,/1 天 6 小時/);
  assert.match(summary.textContent,/1 天 6 小時/);
  assert.match(weather.innerHTML,/斷電風險預測/);
  assert.match(weather.innerHTML,/每日扣除 480 Wh/);
  assert.match(weather.innerHTML,/10\/22/);
  assert.doesNotMatch(weather.innerHTML,/10\/21/);
  h.setNow(NOW + 300001);
  const stale = h.renderPredictionPanel(station);
  mount.isConnected = false;
  mount.innerHTML = weather.innerHTML = summary.textContent = 'another station';
  resolveHistory();
  await stale;
  for (const value of [mount.innerHTML,weather.innerHTML,summary.textContent]) assert.equal(value,'another station');
});

test('an open panel updates generation but never extrapolates one hour of load', async () => {
  let calls = 0;
  const h = harness(async () => {calls++; return {ok:true,json:async()=>({success:true,rows:[]})};});
  const mount = h.document.getElementById('dvPredContent');
  mount.querySelector = () => ({});
  mount.dataset.deviceId = 'a';
  mount.dataset.refreshedAt = String(NOW);
  h.State.openDrawerDevice = 'a';
  h.State.data.a = {...online(),lastUpdate:NOW+HOUR};
  const withoutWeather = {...station,lat:null,lon:null};
  h.refreshVisiblePrediction(withoutWeather);
  assert.equal(calls,0);
  h.setNow(NOW + HOUR);
  for (let i=0;i<=1200;i++) h.appendHistoryPoint('a',point(NOW+i*3000));
  h.refreshVisiblePrediction(withoutWeather);
  await new Promise(setImmediate);
  assert.equal(calls,1);
  assert.match(mount.innerHTML,/有效 1.0 小時/);
  assert.match(mount.innerHTML,/未有完整日用電紀錄/);
});
