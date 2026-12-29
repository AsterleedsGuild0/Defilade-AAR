import test from 'node:test'
import assert from 'node:assert/strict'
import {clock,reduceReplay} from '../replay.mjs'

const head={k:'head',mode:'RTS',started:'2026-12-29 02:50:37',t:10,half:500,
  points:[['A',64.1,44.5],['PRIVATE',0,0],['B',null,0]],hulls:['TRUCK']}
const encode=(...rows)=>[head,...rows].map(r=>JSON.stringify(r)).join('\n')
const frame=(m,options={})=>({k:'S',m,t:m+90,men:[],veh:[],str:[],...options})
const mind=(m,last,options={})=>({k:'M',m,t:m+90,team:1,mind:`lastmen:0/0 why="PRIVATE" last="${last}"`,...options})
const taking='taking point A at (64,45) with 16 men'
const supply='going for the supply drop at (-13,-138), +650'

test('日记按局内时间排序，首帧跳转保留小数，目标不误取集结点',()=>{
  const events=[
    [4.3,taking,/争夺据点 A/,[64,45]],
    [143.8,'F1 ASSAULT goes (PRIVATE): 2 sec, 12 men -> point A (64,45), defence 9',/突击据点 A/,[64,45]],
    [200.6,'F2 COMBINED forming against their base (23,23) (defence 4): assembling at (-119,-206)',/集结.*基地/,[23,23]],
    [417.6,'F3 COMBINED ends: GAMBIT too few for it, on to another flag',/兵力不足/,undefined],
    [505.5,supply,/空投补给/,[-13,-138]],
    [619.1,'F4 ASSAULT goes (PRIVATE): 3 sec, 13 men -> their base (216,37), defence 0',/突击敌方基地/,[216,37]],
    [1042.3,'taking their base at (-259,97)',/夺取敌方基地/,[-259,97]]
  ]
  const source=encode(...events.flatMap(([m,last])=>[frame(m),mind(m,last),mind(m+2,last)]).reverse())
  const g=reduceReplay(source,[])
  assert.deepEqual(g.diary.map(d=>clock(d.m)),['00:04','02:23','03:20','06:57','08:25','10:19','17:22'])
  for (const [i,[m,,pattern,target]] of events.entries()) {
    assert.equal(g.diary[i].m,m)
    assert.match(g.diary[i].text,pattern)
    assert.deepEqual(g.diary[i].target,target)
  }
  assert.deepEqual(g.points,[['A',64.1,44.5]])
  assert.doesNotMatch(JSON.stringify(g),/GAMBIT|PRIVATE|ASSAULT|COMBINED|last=|taking|supply drop/)
})

test('暂停去重按阵营独立进行，同秒不同时间不合并，未识别的变化也不泄露原文',()=>{
  const source=encode(frame(4.1),mind(4.1,taking),mind(4.1,supply,{t:90}),mind(4.1,taking,{team:0}),
    mind(4.2,taking),mind(4.3,supply),mind(4.4,taking),mind(4.5,taking,{team:0}),
    mind(5,'PRIVATE (23,45)'),mind(6,'PRIVATE (23,45)'),mind(7,'PRIVATE2 (23,45)'),
    mind(8,taking,{t:100}),mind(9,taking,{t:0}))
  const g=reduceReplay(source,[{mode:'RTS',t:10,until:100}])
  assert.deepEqual(g.diary.map(d=>[d.m,d.team]),[[4.1,1],[4.1,0],[4.3,1],[4.4,1],[5,1],[7,1]])
  assert.match(g.diary[0].text,/据点 A/)
  assert.match(g.diary.at(-1).text,/未识别/)
  assert.equal(g.diary.at(-1).target,undefined)
  assert.doesNotMatch(JSON.stringify(g),/PRIVATE|23,45/)
})

test('认知仅保留各类坐标，实况只统计同一帧对方，不把缺项当零或拿相邻帧补齐',()=>{
  const believes={men:[[10,-11,987654321]],hulls:[[987654321,20,21,4]],bases:[[30,31,5,1]]}
  const source=encode(frame(5,{men:[[1,0,0,1,2],[2,0,0,3,4],[3,1,0,5,6]],veh:[[4,1,0,7,8]],
    str:[[5,0,-1,9,10],[6,0,1,11,12],[7,1,-1,13,14]]}),mind(5,taking,{believes}),
    frame(6,{veh:undefined}),mind(6,supply,{believes:{men:[],hulls:[[1,null,2,3]]}}),
    frame(7),mind(7,taking,{t:96.9}),frame(8),mind(8.1,supply,{believes}),mind(9,taking,{team:null}),frame(9))
  const {diary}=reduceReplay(source,[])
  assert.deepEqual(diary[0].actual,[2,0,1])
  assert.deepEqual(diary[0].believes,[[[10,-11]],[[20,21]],[[30,31]]])
  assert.deepEqual(diary[1].actual,[0,null,0])
  assert.deepEqual(diary[1].believes,[[],null,null])
  for (const i of [2,3,4]) assert.equal(diary[i].actual,undefined)
  assert.doesNotMatch(JSON.stringify(diary),/987654321/)
})

test('缺少基地坐标不能把集结点画成目标，异常超大时间不能进入时间轴',()=>{
  const g=reduceReplay(encode(frame(0),frame(2**53),mind(0,'F2 COMBINED forming against their base (unknown) (defence 4): assembling at (-119,-206)')),[])
  assert.deepEqual(g.frames.map(s=>s.m),[0])
  assert.equal(g.diary[0].target,undefined)
})

test('缺少 M 和有快照但没有 last 可以区分',()=>{
  const absent=reduceReplay(encode(frame(0)),[])
  const empty=reduceReplay(encode(frame(0),mind(0,'-'),mind(5,'',{mind:'lastmen:0/0 why="PRIVATE"'})),[])
  assert.equal(absent.mindFrames,0)
  assert.deepEqual(absent.diary,[])
  assert.equal(empty.mindFrames,2)
  assert.deepEqual(empty.diary,[])
})

test('采样回调只交付保留帧的有效人车轨迹，本地键对应画面且不打包原始编号',()=>{
  const man=[987654321,0,0,1,2,90,0], truck=[987654322,0,0,5,6,100,0]
  const seen=[]
  const source=encode(frame(4.3,{men:[man,man,[7,2,0,3,4],[null,0,0,9,9]],veh:[truck,[8,0,0,null,8]],str:[[9,0,-1,0,0]]}),
    frame(4.3,{t:91,veh:[[987654322,0,0,7,8]]}),frame(5,{veh:[truck]}))
  const g=reduceReplay(source,[],(...sample)=>seen.push(sample))
  const [a,b]=g.frames
  assert.deepEqual(seen,[[4.3,a.units[0][0],0,man],[4.3,a.units[2][0],1,truck],[5,b.units[0][0],1,truck]])
  assert.equal(a.units[2][0],b.units[0][0])
  assert.doesNotMatch(JSON.stringify(g),/98765432/)
})
