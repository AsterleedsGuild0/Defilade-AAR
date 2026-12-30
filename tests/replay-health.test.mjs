import test from 'node:test'
import assert from 'node:assert/strict'
import {reduceReplay,summarize} from '../replay.mjs'
import {trackEvidence} from '../tracks.mjs'

const head={k:'head',mode:'RTS',started:'2026-01-01 00:00:00',t:10,hulls:['AH-64','TRUCK','TRUCK']}
const sample=(m,...veh)=>({k:'S',m,t:m+10,men:[],str:[],veh})
const hull=(hp,flag,x=0,z=0)=>[987654321,0,0,x,z,hp,flag]
const replay=(rows,onSample)=>reduceReplay([head,...rows].map(r=>JSON.stringify(r)).join('\n'),[],onSample)
const events=game=>game.health.filter(e=>e.kind!=='sample')

test('按保留帧记录血量变化，损失只记一次，毁后位移从损失点量到最远点',()=>{
  const g=replay([
    sample(2.5,hull(80,0)),sample(1,hull(100,0)),sample(2,hull(60,0),hull(60,0)),
    {...sample(2,hull(0,1)),t:11},sample(3,hull(80,0)),sample(4,hull(12,1,8,4)),
    sample(5,hull(0,1,11,8)),sample(6,hull(0,1,9,4)),sample(7,hull(0,1,9,4))
  ])
  const key=g.frames[0].units[0][0]
  assert.deepEqual(g.health.map(e=>[e.key,e.m,e.kind,e.from,e.to]),[
    [key,1,'sample',null,100],[key,2,'damage',100,60],[key,2.5,'rise',60,80],[key,4,'loss',80,12]
  ])
  assert.deepEqual(g.health.at(-1).drift,{m:5,x:11,y:8,distance:5})
  assert.doesNotMatch(JSON.stringify(g),/987654321/)
})

test('血量、损毁标记分别取证：缺项不补零，归零、首见残骸和消失不判损失',()=>{
  const legacy=replay([sample(0,[7,0,0,0,0]),sample(1,[7,0,0,1,1])])
  assert.deepEqual(legacy.health,[])
  const g=replay([
    sample(0,hull(80,0),[2,0,0,3,4,0,1]),sample(1,hull('PRIVATE',0)),sample(2,hull(40,0)),
    sample(3,hull(0,0)),sample(4,hull(-1,0)),sample(5,hull(101,1)),sample(6),
    sample(7,hull(70,'0')),sample(8,hull(0,1)),sample(9,hull(0,1))
  ])
  assert.deepEqual(events(g).map(e=>[e.kind,e.m,e.from,e.to]),[['damage',3,40,0],['loss',5,null,null]])
  assert.equal(events(g).at(-1).drift,undefined)
  assert.doesNotMatch(JSON.stringify(g),/PRIVATE/)
  const hpOnly=replay([sample(0,hull(50)),sample(1,hull(0)),sample(2,hull(100))])
  assert.deepEqual(events(hpOnly).map(e=>e.kind),['damage'])
})

test('同号载具在复用、缺帧、断档、换阵营或同名不同型号时不互借血量和位移',()=>{
  const g=replay([
    sample(0,hull(70,0)),sample(1,hull(0,1)),sample(2,hull(100,0)),sample(3),sample(4,hull(50,0)),
    sample(7,hull(0,1,500,500)),sample(8,[4,0,1,0,0,100,0]),sample(9,[4,0,2,0,0,10,0]),
    sample(10,[4,1,2,0,0,0,1]),sample(11,[null,1,2,0,0,100,0]),sample(12,[null,1,2,0,0,0,1])
  ])
  const keys=g.frames.filter(f=>f.units.length).map(f=>f.units[0][0])
  assert.equal(keys[0],keys[1])
  assert.equal(new Set(keys.slice(1)).size,keys.length-1)
  assert.deepEqual(events(g).map(e=>[e.m,e.kind,e.drift]),[[1,'loss',undefined]])
})

test('只给有独立证据的那批轨迹标注采集器归属',()=>{
  const victim={unit:55,team:0,force:1,kind:0,category:'vehicle'}
  const evidence=trackEvidence([{event:'aar_hull',native_time:1,victim,xz:[2,3]}],[{team:0,force:1,name:'甲'}])
  const g=replay([sample(0,hull(100,0)),sample(1,hull(0,1,2,3)),sample(2,hull(100,0)),sample(3,hull(0,1,50,30))],evidence.onSample)
  const [first,second]=events(g)
  assert.notEqual(first.key,second.key)
  assert.deepEqual(evidence.links(),[{key:first.key,unit:55,owner:'甲',m:1,method:'wreck'}])
})

test('残骸不增加兵力峰值、双机故事、行驶里程或日记同帧实况',()=>{
  const wreck=[2,0,0,3,2,0,1]
  const g=replay([sample(0,hull(100,0),wreck),sample(1,hull(90,0,4),wreck),
    sample(2,hull(0,1,20),wreck),sample(3,hull(0,1,100),wreck),
    {k:'M',m:3,t:13,team:1,mind:'last="going for the supply drop at (1,2)"'}])
  const summary=summarize(g)
  assert.deepEqual(summary.peak,{m:0,n:1})
  assert.deepEqual(summary.stories.map(s=>s.title),['长途跋涉奖'])
  assert.match(summary.stories[0].text,/合计约 4 米/)
  assert.deepEqual(g.diary[0].actual,[0,0,0])
})
