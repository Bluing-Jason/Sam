const assert=require('node:assert/strict'), fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {test}=require('node:test');
const html=fs.readFileSync(path.join(__dirname,'..','solar_dashboard.html'),'utf8');
const script=Array.from(html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)).map(x=>x[1]).find(x=>x.trim()).replace(/\bboot\(\);\s*$/,'');
const NOW=Date.parse('2026-12-10T12:00:00+08:00');
function harness(){
 const nodes=new Map(), calls=[];
 const node=id=>{
  if(!nodes.has(id)){const attrs={},classes=new Set(),listeners={};nodes.set(id,{id,dataset:{},style:{},hidden:false,disabled:false,innerHTML:'',textContent:'',value:'',listeners,
   addEventListener(k,v){listeners[k]=v},setAttribute(k,v){attrs[k]=v},removeAttribute(k){delete attrs[k]},getAttribute(k){return attrs[k]},querySelectorAll(){return []},querySelector(){return null},
   classList:{add(x){classes.add(x)},remove(x){classes.delete(x)},contains(x){return classes.has(x)}},focus(){} });}return nodes.get(id);
 };
 const body=node('body'), document={body,hidden:false,getElementById:node,querySelectorAll(){return []},querySelector(){return null},addEventListener(){}};
 class Clock extends Date{static now(){return NOW}}
 const context=vm.createContext({document,Date:Clock,location:{hash:'#/predictions'},window:{addEventListener(){},open(){return null}},localStorage:{getItem(){return null}},console,
  setTimeout(){},clearTimeout(){},setInterval(){return 1},clearInterval(){},fetch:async(url,options)=>{calls.push({url,options});return {ok:false,status:503}}});
 vm.runInContext(script,context);
 const api=vm.runInContext('({State,PredictionOverview,buildStationPrediction,buildPredictionSnapshot,predictionCsv,predictionReportHtml,loadPredictionOverview,parseHashRoute,renderAllCards,predictionWeatherDays,updatePredictionOverview,togglePredictionDetails,setPredictionExportMenu,predictionRowMarkup,history:_predictionHistoryCache})',context);
 const dev={id:'station-1',name:'測試站',enabled:true,batVMin:10,batVMax:12,batCapacityAh:100,batUsableRatio:1,batVAlarmLow:10,lat:22.3,lon:114.1};
 api.State.devices=[dev];api.State.data[dev.id]={online:true,failCount:0,lastUpdate:NOW,lastReading:{batVoltage:12,batCurrent:2,loadCurrent:40/12,loadPower:40}};
 api.State.weather[dev.id]={fetchedAt:NOW,forecast:[0,1,2,3].map(i=>({date:'2026-12-'+(10+i),cloud_cover_mean:i===2?100:0,weather_label:i===2?'陰天':'晴',sunshine_hours:i===2?1:8,precipitation_mm:i===2?15:0,temp_min:16,temp_max:22}))};
 api.history[dev.id]={loadedAt:NOW,attemptedAt:NOW,pending:null,day:'2026-12-10',load:{wh:960,dates:['2026-12-08','2026-12-09']},
   points:Array.from({length:49},(_,i)=>({t:NOW-86400000+i*1800000,pvP:100,loadP:40}))};
 return {...api,context,dev,node,calls};
}
const plain=x=>JSON.parse(JSON.stringify(x));
test('prediction route mounts independently and coexists with settings and detail',()=>{
 const h=harness();assert.equal(h.parseHashRoute().view,'predictions');h.renderAllCards();
 assert.equal(h.node('predictionPage').hidden,false);assert.equal(h.node('viewDashboard').style.display,'none');
 assert.match(h.node('predictionCards').innerHTML,/測試站/);
 h.context.location.hash='#/settings';assert.equal(h.parseHashRoute().view,'settings');
 h.context.location.hash='#/device/station-1';assert.equal(h.parseHashRoute().view,'device');
});
test('all configured stations appear and disabled/offline rows do not reuse old predictions',()=>{
 const h=harness();h.State.devices.push({...h.dev,id:'stopped',name:'停用',enabled:false},{...h.dev,id:'lost',name:'離線'});
 h.State.data.lost={...h.State.data[h.dev.id],lastUpdate:NOW-600000};
 const snap=h.buildPredictionSnapshot(NOW);assert.equal(snap.rows.length,3);
 for(const row of snap.rows.filter(x=>x.id!==h.dev.id)){assert.equal(row.pct,null);assert.equal(row.autonomy,null);assert.equal(row.days.length,0);assert.notEqual(row.status,'low')}
});
test('future weather starts tomorrow in Hong Kong regardless of host timezone',()=>{
 const h=harness(),r=h.buildStationPrediction(h.dev,NOW);
 assert.deepEqual(plain(r.forecast.map(x=>x.date)),['2026-12-11','2026-12-12','2026-12-13']);
 const boundary=Date.parse('2026-12-10T16:01:00Z');
 assert.deepEqual(plain(h.predictionWeatherDays(h.State.weather[h.dev.id].forecast,boundary).map(x=>x.date)),['2026-12-12','2026-12-13']);
});
test('daily simulation caps battery storage before the next cloudy day',()=>{
 const h=harness(),r=h.buildStationPrediction(h.dev,NOW);
 assert.equal(r.days.length,3);assert.equal(r.days[0].pctEnd,100);
 assert.ok(Math.abs(r.days[1].pctEnd-60)<1e-9);assert.ok(r.days.every(d=>d.pctEnd>=0&&d.pctEnd<=100));
});
test('sparse daytime history cannot manufacture full-day PV or a low-risk conclusion',()=>{
 const h=harness();h.history[h.dev.id].points=h.history[h.dev.id].points.slice(-4);
 const r=h.buildStationPrediction(h.dev,NOW);assert.equal(r.days.length,0);assert.equal(r.status,'unknown');
 assert.match(r.notes.join(' '),/不足20小時/);const csv=h.predictionCsv(h.buildPredictionSnapshot(NOW));assert.ok(!csv.includes('2400'));
});
test('missing cloud, missing date and stale weather suppress the three-day scenario',()=>{
 for(const kind of ['null-cloud','missing-day','stale']){
  const h=harness(),cache=h.State.weather[h.dev.id];
  if(kind==='null-cloud')cache.forecast[2].cloud_cover_mean=null;
  if(kind==='missing-day')cache.forecast.splice(2,1);
  if(kind==='stale')cache.fetchedAt=NOW-36*60000;
  const r=h.buildStationPrediction(h.dev,NOW);assert.equal(r.days.length,0);assert.notEqual(r.status,'low');
 }
});
test('invalid battery settings block projection, while missing instantaneous currents do not block autonomy',()=>{
 for(const patch of [{batCapacityAh:null},{batCapacityAh:0},{batUsableRatio:2},{batVMin:12,batVMax:10}]){
  const h=harness(),r=h.buildStationPrediction({...h.dev,...patch},NOW);assert.equal(r.pct,null);assert.equal(r.days.length,0);
 }
 const h=harness();h.State.data[h.dev.id].lastReading={batVoltage:12};const r=h.buildStationPrediction(h.dev,NOW);
 assert.equal(r.autonomy,30);assert.equal(r.chargeHours,0);
});
test('changes in instantaneous and rolling consumption cannot change autonomy or the daily projection',()=>{
 const h=harness(),id=h.dev.id,first=h.buildStationPrediction(h.dev,NOW);
 Object.assign(h.State.data[id].lastReading,{batCurrent:-100,loadCurrent:100,loadPower:1200});
 for(const sample of h.history[id].points) sample.loadP=5000;
 const row=h.buildStationPrediction(h.dev,NOW);
 assert.equal(row.autonomy,30);
 assert.equal(row.beforeTomorrowWh,720);
 assert.deepEqual(row.days,first.days);
 assert.equal(row.status,first.status);
 assert.ok(row.days.every(day=>day.loadWh===960));
 h.history[id].load.wh=480;
 const smaller=h.buildStationPrediction(h.dev,NOW);
 assert.equal(smaller.autonomy,60);
 assert.equal(smaller.beforeTomorrowWh,960);
 assert.ok(smaller.days.every(day=>day.loadWh===480));
});
test('each station has its own historical load and exports identify the exact days used',()=>{
 const h=harness(),id=h.dev.id;
 h.State.devices.push({...h.dev,id:'b',name:'第二站'});
 h.State.data.b=h.State.data[id];h.State.weather.b=h.State.weather[id];
 h.history.b={...h.history[id],load:{wh:360,dates:['2026-12-07']}};
 const snap=h.buildPredictionSnapshot(NOW);
 assert.equal(snap.rows.find(row=>row.id==='b').autonomy,80);
 assert.equal(snap.rows.find(row=>row.id===id).autonomy,30);
 const csv=h.predictionCsv(snap),html=h.predictionReportHtml(snap);
 for(const report of [csv,html]){
  assert.match(report,/2026-12-08、2026-12-09/);
  assert.match(report,/2026-12-07/);
  assert.doesNotMatch(report,/按目前負載|續航按當前負載/);
 }
 assert.match(csv,/歷史日均用電/);assert.match(html,/日均用電 360 Wh/);
 h.updatePredictionOverview();
 assert.match(h.node('predictionCards').innerHTML,/960 Wh\/日/);
 h.togglePredictionDetails(id);
 assert.match(h.node('predictionCards').innerHTML,/2026-12-08、2026-12-09/);
});
test('zero or missing daily consumption cannot turn a live reading into a forecast',()=>{
 for(const load of [null,{wh:0,dates:['2026-12-09']}]){
  const h=harness();h.history[h.dev.id].load=load;
  const r=h.buildStationPrediction(h.dev,NOW);
  assert.equal(r.autonomy,null);assert.equal(r.days.length,0);assert.equal(r.status,'unknown');
  assert.doesNotMatch(h.predictionCsv(h.buildPredictionSnapshot(NOW)),/Infinity|NaN/);
 }
});
test('fresh low voltage raises high risk even before enough history exists',()=>{
 const h=harness();h.State.data[h.dev.id].lastReading.batVoltage=9.8;h.history[h.dev.id].points=[];
 const r=h.buildStationPrediction(h.dev,NOW);assert.equal(r.status,'high');assert.equal(r.days.length,0);assert.match(r.notes.join(' '),/低於站點告警值/);
});
test('zero measured generation is retained and cloudy depleted scenarios are high risk',()=>{
 const h=harness();h.history[h.dev.id].points.forEach(p=>p.pvP=0);
 const r=h.buildStationPrediction(h.dev,NOW);assert.equal(r.energy.avgPvW,0);assert.equal(r.status,'high');assert.equal(r.days[0].pctEnd,0);
});
test('reports include all stations despite the display filter and escape CSV/HTML content',()=>{
 const h=harness();h.dev.name='=HYPERLINK("x")<img src=x onerror=alert(1)>';h.State.devices.push({...h.dev,id:'second',name:'第二站',enabled:false});
 h.PredictionOverview.filter='high';h.PredictionOverview.query='no match';
 const snap=h.buildPredictionSnapshot(NOW),csv=h.predictionCsv(snap),report=h.predictionReportHtml(snap);
 assert.ok(csv.startsWith('\uFEFF'));assert.match(csv,/"'=HYPERLINK/);assert.match(csv,/第二站/);
 assert.match(report,/&lt;img/);assert.ok(!report.includes('<img src=x'));assert.ok(!report.includes('href="#/device/'));
 assert.match(report,/計算依據/);assert.match(report,/2026/);
});
test('overview fetch is single-flight, bounded and only reads history/weather',async()=>{
 const h=harness();h.history[h.dev.id].loadedAt=null;delete h.State.weather[h.dev.id];
 let release;h.context.fetch=async(url,options)=>{h.calls.push({url,options});await new Promise(r=>release=r);return {ok:false,status:503}};
 // Stub the two async services to control the batch and verify no write or config calls.
 vm.runInContext('var reads=[];var releaseBatch;loadPredictionHistory=async id=>{reads.push("history:"+id);await new Promise(r=>releaseBatch=r)};fetchWeather=async dev=>{reads.push("weather:"+dev.id);return null};',h.context);
 const p=h.loadPredictionOverview(),q=h.loadPredictionOverview();
 assert.equal(h.PredictionOverview.loading,true);assert.deepEqual(plain(vm.runInContext('reads',h.context)),['history:station-1','weather:station-1']);
 vm.runInContext('releaseBatch()',h.context);await Promise.all([p,q]);
 assert.equal(h.PredictionOverview.loading,false);assert.equal(h.calls.length,0);
});
test('late loading after leaving overview cannot replace another page',async()=>{
 const h=harness();vm.runInContext('var resolveHistory;loadPredictionHistory=()=>new Promise(r=>resolveHistory=r);fetchWeather=async()=>null',h.context);
 h.node('predictionCards').innerHTML='keep';const p=h.loadPredictionOverview();const initial=h.node('predictionCards').innerHTML;
 h.context.location.hash='#/device/another';vm.runInContext('resolveHistory()',h.context);await p;
 assert.equal(h.node('predictionCards').innerHTML,initial);assert.equal(h.PredictionOverview.loading,false);
});
test('network timeouts finish the overview and unlock partial report export',async()=>{
 const h=harness();h.history[h.dev.id].loadedAt=null;h.history[h.dev.id].attemptedAt=null;h.history[h.dev.id].points=[];delete h.State.weather[h.dev.id];
 const timers=[];h.context.AbortController=AbortController;h.context.setTimeout=fn=>{timers.push(fn);return timers.length};
 h.context.fetch=(url,options)=>new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(new Error('Timed out'))));
 const p=h.loadPredictionOverview();assert.equal(h.PredictionOverview.loading,true);assert.equal(timers.length,2);
 timers.forEach(fn=>fn());await p;
 assert.equal(h.PredictionOverview.loading,false);assert.equal(h.node('predictionExportCsv').disabled,false);
 assert.equal(h.buildStationPrediction(h.dev,NOW).status,'unknown');
});

test('legacy stations with an unset usable ratio retain the original 90% estimate without config writes',()=>{
 const h=harness();delete h.dev.batUsableRatio;const before=JSON.stringify(h.dev),r=h.buildStationPrediction(h.dev,NOW);
 assert.equal(r.pct,100);assert.equal(r.days.length,3);assert.match(r.notes.join(' '),/90%/);assert.equal(JSON.stringify(h.dev),before);assert.equal(h.calls.length,0);
});

test('compact rows expand one station at a time and retain expansion through live refresh',()=>{
 const h=harness();h.State.devices.push({...h.dev,id:'second',name:'第二站',enabled:false});
 h.updatePredictionOverview();assert.equal(h.node('predictionCards').innerHTML.includes('class="prediction-expanded"'),false);
 h.togglePredictionDetails('station-1');assert.equal(h.PredictionOverview.expandedId,'station-1');
 assert.match(h.node('predictionCards').innerHTML,/供電分析及建議/);
 h.updatePredictionOverview();assert.equal(h.PredictionOverview.expandedId,'station-1');
 h.togglePredictionDetails('second');assert.equal(h.PredictionOverview.expandedId,'second');
 assert.equal((h.node('predictionCards').innerHTML.match(/class="prediction-expanded"/g)||[]).length,1);
 h.togglePredictionDetails('second');assert.equal(h.PredictionOverview.expandedId,null);
 assert.equal(h.calls.length,0);
});
test('station filtering preserves detail choice and exports remain complete',()=>{
 const h=harness();h.State.devices.push({...h.dev,id:'second',name:'第二站',enabled:false});
 h.togglePredictionDetails('station-1');h.PredictionOverview.query='第二站';h.updatePredictionOverview();
 assert.ok(!h.node('predictionCards').innerHTML.includes('class="prediction-expanded"'));assert.equal(h.PredictionOverview.expandedId,'station-1');
 assert.match(h.predictionCsv(h.buildPredictionSnapshot(NOW)),/測試站/);
 h.PredictionOverview.query='';h.updatePredictionOverview();assert.match(h.node('predictionCards').innerHTML,/class="prediction-expanded"/);
 h.State.devices=[];h.updatePredictionOverview();assert.equal(h.PredictionOverview.expandedId,null);
 assert.match(h.node('predictionCards').innerHTML,/<tr><td colspan="8"/);assert.equal(h.node('predictionExportToggle').disabled,true);
});
test('compact detail labels and weather escape names and preserve missing estimates',()=>{
 const h=harness();h.dev.name='<img src=x onerror=alert(1)>';h.history[h.dev.id].points=[];
 const row=h.buildStationPrediction(h.dev,NOW);const markup=h.predictionRowMarkup(row,NOW);
 assert.ok(!markup.includes('<img src=x'));assert.match(markup,/&lt;img/);assert.match(markup,/aria-expanded="false"/);
 assert.equal((markup.match(/class="prediction-row /g)||[]).length,1);
 assert.ok(!markup.includes('class="prediction-card'));assert.match(markup,/<span class="">—<\/span>/);
 h.setPredictionExportMenu(true);assert.equal(h.node('predictionExportMenu').hidden,false);
 h.setPredictionExportMenu(false);assert.equal(h.node('predictionExportMenu').hidden,true);
 assert.equal(h.calls.length,0);
});
