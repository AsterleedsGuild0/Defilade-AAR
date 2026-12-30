import test from 'node:test'
import assert from 'node:assert/strict'
import {reduceReplay,matches,summarize,bulletin} from '../replay.mjs'
import {trackEvidence} from '../tracks.mjs'

const head={k:'head',mode:'RTS',started:'2026-01-01 00:00:10',t:10,hulls:['TANK','TANK']}
const hull=(hp,wreck=0,x=0)=>[987654321,0,0,x,0,hp,wreck]
const sample=(m,...veh)=>({k:'S',m,t:m+10,men:[],str:[],veh})
const replay=(rows,rounds=[],onSample)=>reduceReplay([head,...rows].map(r=>JSON.stringify(r)).join('\n'),rounds,onSample)
const result=matches('0:00:10.000 MATCH start RTS\n0:00:15.000 MATCH over RED wins after 0:05')
const escape=[sample(0,hull(90)),sample(1,hull(4)),sample(2,hull(30))]

test('红蓝双方分别选取有后续证据的最低点，保留跳转的小数秒，不拿下一次濒毁冒充脱险',()=>{
  const red=hp=>[5,1,1,0,1,hp,0]
  const g=replay([
    sample(0,hull(90),red(75)),sample(1,hull(18),red(10)),sample(1.25,hull(3),red(12)),
    sample(1.75,hull(13),red(20)),sample(2,hull(90),red(90)),sample(3,hull(1),red(8)),sample(4,red(40))
  ])
  assert.deepEqual(g.closeCalls.map(c=>[c.key,c.m,c.from,c.hp,c.then,c.to]),[
    [0,1.25,18,3,1.75,13],[1,3,90,8,4,40]
  ])
  g.summary=summarize(g)
  const text=bulletin(g)
  assert.match(text,/【死神擦肩而过】蓝方 TANK · 回放 #1.*从 18 掉到 3.*升到了 13/)
  assert.match(text,/红方 TANK · 回放 #2.*从 90 掉到 8.*升到了 40/)
  assert.doesNotMatch(text,/活到了终场|987654321/)
})

test('低血后分段移动可入选，短时冲刺、单次跳点、抖动和残骸漂移不算',()=>{
  const route=(position,wreck=0)=>[sample(0,hull(100)),...Array.from({length:16},(_,i)=>
    sample(i+1,hull(5,i?wreck:0,position(i))))]
  const moving=route(i=>i)
  const [call]=replay(moving).closeCalls
  assert.equal(call.m,1)
  assert.equal(call.then,16)
  assert.equal(call.distance,15)
  assert.match(call.text,/15 秒.*00:16.*15 米/)
  for (const rows of [route(i=>2*i).slice(0,-1),route(i=>i?80:0),route(i=>[0,5][i]??15),route(i=>i%2),route(i=>i*3,1)]) {
    assert.deepEqual(replay(rows).closeCalls,[])
  }
})

test('低血区再次下探，新的低谷也要有独立回升证据',()=>{
  const lowest=tail=>replay([90,5,15,3,tail].map((hp,m)=>sample(m,hull(hp)))).closeCalls[0]
  assert.equal(lowest(12).hp,5)
  const call=lowest(13)
  assert.deepEqual([call.m,call.hp,call.from,call.then,call.to],[3,3,15,4,13])
})

test('不把首见低血、未知状态、归零和同帧矛盾读数当作脱险',()=>{
  const readings=[
    [hull(5),hull(50)], [hull(null),hull(5),hull(50)], [hull(90,null),hull(5),hull(50)],
    [hull(90),hull(5,'0'),hull(50)], [hull(90),hull(5),hull(50,null)],
    [hull(90),hull(5),hull(null),hull(50)], [hull(90),hull(5),hull(5,null),hull(50)],
    [hull(90),hull(0),hull(50)], [hull(90),hull(5),hull(0),hull(50)],
    [hull(90),hull(5),hull(50,1)], [hull(90),hull(5),hull(6)], [hull(90),hull(21),hull(90)]
  ]
  for (const row of readings) assert.deepEqual(replay(row.map((v,m)=>sample(m,v))).closeCalls,[],JSON.stringify(row))
  for (const conflict of [hull(0,1),hull(30,0,8)]) {
    assert.deepEqual(replay([...escape.slice(0,2),sample(2,hull(30),conflict)]).closeCalls,[])
  }
})

test('同号的短缺帧、断档、换边、换型号、不同生命和无效编号均不能拼起一次回升',()=>{
  for (const next of [
    [sample(1.1),sample(1.2,hull(30))], [sample(3.01,hull(30))],
    [sample(2,[987654321,1,0,0,0,30,0])], [sample(2,[987654321,0,1,0,0,30,0])],
    [sample(2,hull(5,1)),sample(3,hull(80))], [sample(2,[null,0,0,0,0,30,0])]
  ]) assert.deepEqual(replay([...escape.slice(0,2),...next]).closeCalls,[])
})

test('只有同一段连续正血未毁轨迹覆盖匹配结算才说活到终场，不借用赛后回升',()=>{
  const tail=[sample(3,hull(30)),sample(4,hull(30)),sample(5,hull(30))]
  const [finished]=replay([...escape,...tail],result).closeCalls
  assert.equal(finished.finish,5)
  assert.match(finished.text,/活到了终场.*00:05/)
  for (const game of [
    replay([...escape,...tail]),replay([...escape,...tail],result.concat(result)),
    replay([...escape,...tail.slice(0,2)],result),replay([...escape,sample(3),...tail.slice(1)],result),
    replay([...escape,sample(3,hull(30,null)),...tail.slice(1)],result),
    replay([...escape,sample(3,hull(0)),...tail.slice(1)],result),
    replay([...escape,...tail.slice(0,2),{...tail[2],t:14.99}],result)
  ]) {
    const [call]=game.closeCalls
    assert.equal(call.finish,undefined)
    assert.doesNotMatch(call.text,/活到了终场/)
  }
  assert.deepEqual(replay([sample(4,hull(90)),sample(5,hull(5)),sample(6,hull(50))],result).closeCalls,[])
})

test('先回升后损毁如实交代，复用编号的新轨迹不继承旧轨迹的采集器归属',()=>{
  const victim={unit:55,team:0,force:1,kind:0,category:'vehicle'}
  const evidence=trackEvidence([{event:'aar_hull',native_time:3,victim,xz:[0,0]}],[{team:0,force:1,name:'<img>'}])
  const g=replay([...escape,sample(3,hull(30,1)),sample(4,hull(90,0,50)),sample(5,hull(8,0,50)),sample(6,hull(50,0,50))],[],evidence.onSample)
  const [first,second]=g.closeCalls
  assert.equal(first.loss,3)
  assert.match(first.text,/00:03.*残骸/)
  assert.notEqual(first.key,second.key)
  assert.equal(second.loss,undefined)
  assert.deepEqual(evidence.links(),[{key:first.key,unit:55,owner:'<img>',m:3,method:'wreck'}])
  assert.doesNotMatch(JSON.stringify(g.closeCalls),/<img>|987654321/)
})
