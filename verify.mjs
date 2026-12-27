import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {matches,reduceReplay,summarize,bulletin} from './replay.mjs'

const rounds=matches(`0:00:01.000  MATCH start RTS
0:00:03.000  CHAT MATCH over BLUE wins after 0:02
0:00:11.000  MATCH start RTS
0:00:17.000  MATCH over RED wins: test after 0:05`)
const head={k:'head',mode:'RTS',t:1,started:'2026-01-01 00:00:01',player:'PRIVATE',hulls:['TRUCK','PRIVATE']}
const frame=(m,t,x)=>({k:'S',t,m,men:[],veh:[[987654321,0,0,x,0]],str:[]})
const parse=(...rows)=>reduceReplay(rows.map(r=>JSON.stringify(r)).join('\n')+'\n{',rounds)
const g=parse(head,frame(0,1,0),frame(1,3,4),frame(1,2,100),frame(6,7,800),frame(7,12,900))
g.summary=summarize(g)
assert.deepEqual(g.frames.map(f=>f.m),[0,1,6])
assert.equal(g.repeats,1)
assert.equal(g.result,'未见结算')
assert.deepEqual(g.gaps,[[1,6]])
assert.equal(g.summary.peak.n,1)
assert.match(bulletin(g),/合计约 4 米/)
assert.doesNotMatch(JSON.stringify(g),/PRIVATE|987654321/)
const incomplete=parse({...head,t:11},{k:'S',m:0,t:11,veh:[[null,0,1,1,2],[1,0,0,null,5]]},{k:'S',t:12})
assert.equal(incomplete.result,'红方胜')
assert.equal(incomplete.duration,5)
assert.equal(incomplete.partial,1)
assert.equal(summarize(incomplete).bases,null)
assert.equal(summarize(incomplete).peak,undefined)
assert.doesNotMatch(JSON.stringify(incomplete),/PRIVATE/)
console.log('通过：多局边界、未结算、重复秒取最大 t、缺口不连线、缺字段、截断尾行、脱敏')

const read=f=>readFileSync(new URL('archive/'+f,import.meta.url),'utf8')
const files=readdirSync(new URL('archive/',import.meta.url)).filter(f=>f.endsWith('.html')&&f!=='index.html'&&readIndex().includes(f))
function readIndex(){return read('index.html')}
const games=[]
for (const file of files) {
  const html=read(file)
  const data=html.match(/id="data">([A-Za-z0-9+/=]+)</)[1]
  const text=gunzipSync(Buffer.from(data,'base64')).toString()
  assert.doesNotMatch(text,/CHAT|steam|app_userdata|Users[\\/]|"player"|"id"|"log"|"general"/i)
  const game=JSON.parse(text)
  assert.equal(read(file.replace('.html','.txt')),'\ufeff'+game.report)
  assert.deepEqual(game.summary,summarize(game))
  assert.equal(game.report,bulletin(game))
  if (game.started.startsWith('2026-12-27 16:') || game.started.startsWith('2026-12-27 17:')) games.push(game)
}
const find=time=>games.find(g=>g.started.endsWith(time))
for (const t of ['16:21:53','16:27:39']) assert.equal(find(t).result,'未见结算')
assert.equal(find('17:28:57').duration,1503)
const sample=find('16:55:27')
assert.equal(sample.mode,'CAMPAIGN');assert.equal(sample.result,'蓝方胜');assert.equal(sample.duration,1598)
assert.equal(sample.frames.at(-1).m,1600);assert.equal(sample.repeats,189);assert.equal(sample.gaps.length,14)
assert.equal(sample.summary.bases,16)
const units=m=>sample.frames.find(f=>f.m===m).units
assert.equal(units(1598).filter(([k])=>sample.labels[k][1]===0&&sample.labels[k][2]==='基地').length,16)
const copters=units(1524).filter(([k])=>sample.labels[k][1]===0&&sample.labels[k][2]==='AH-64')
assert.equal(copters.length,2)
const [[,x,y],[,a,b]]=copters
assert.ok(Math.abs(Math.hypot(x-a,y-b)-52.30)<0.01)
assert.equal(sample.summary.stories[0].m,1524)
console.log(`通过：${files.length} 份离线数据与军报一致；同启动四场隔离；第三场 CAMPAIGN 蓝方胜 26:38，结算秒与末帧均 16 座蓝方基地，25:24 双机 ${Math.hypot(x-a,y-b).toFixed(2)} 米`)
