import test from 'node:test'
import assert from 'node:assert/strict'
import {jointStories} from '../joint-stories.mjs'

const actor = (unit,team,force,kind='步枪兵',name='松') => Object.freeze({unit,team,force,kind,name})
const a = actor(11,0,0), b = actor(22,0,1,'火箭筒手'), c = actor(23,0,1,'军医')
const red = actor(80,1,0,'机枪手','红方 AI 1'), tank = actor(81,1,0,'坦克','红方 AI 1')
const seats = new Set(['0:0','0:1'])
const hit = (time,source,victim,type='down') => Object.freeze({time,source,victim,type})
const up = (time,victim,helper,rescueBasis) => Object.freeze({time,type:'recovered',victim,helper,rescueBasis})
const collect = (events,humanSeats=seats) => jointStories({complete:false,events:Object.freeze(events)},humanSeats)

test('the same enemy tank changes from shooter to wreck; both identical nicknames keep their seats', () => {
  const first = hit(66,tank,a), recent = hit(71,tank,c), reply = hit(73,b,tank,'hull')
  const [s] = collect([reply,recent,first])
  assert.equal(s.type,'answer')
  assert.match(s.body,/01:06.*坦克 #81.*击倒.*松.*蓝方 1 号位.*#11.*01:13.*松.*蓝方 2 号位.*#22.*击毁.*#81/)
  assert.equal(s.focus,b)
  assert.deepEqual(s.events,[first,reply])
  assert.equal(s.events[0],first)
  assert.equal(s.events[1],reply)
  assert.doesNotMatch(s.title+s.body,/终场|最后|幸存|报仇|助攻|击杀|阵亡/)
})

test('a shared target must recover between two credited downs by different commanders', () => {
  const first = hit(51,a,red), rise = up(63,red), next = hit(68,b,red)
  const [s] = collect([next,first,rise])
  assert.equal(s.type,'relay')
  assert.match(s.title,/#80.*5 秒/)
  assert.match(s.body,/00:51.*#11.*击倒.*#80.*01:03.*恢复.*01:08.*#22/)
  assert.deepEqual(s.events,[first,rise,next])
  for (const rows of [[first,next], [first,rise,hit(68,actor(12,0,0),red)],
    [first,hit(54,null,red),rise,next], [first,rise,hit(67,null,red),next],
    [first,{...rise,untimed:true},next], [first,up(51.5,red),next], [first,rise,hit(63,b,red)],
    [{...first,linked:true},rise,next], [first,rise,hit(64,null,red,'death'),next],
    [first,rise,hit(68,b,{...red,force:1})], [first,rise,hit(232,b,red)]]) assert.deepEqual(collect(rows),[])
})

test('an explicit rescue can stand alone or follow the recovered soldier to a verified hit, never past a new wound', () => {
  const medic = actor(51,1,1,'军医','竹'), patient = actor(50,1,0,'观察手','梅')
  const aid = up(7,patient,medic,'explicit'), reply = hit(12,patient,a)
  const humans = new Set(['1:0','1:1'])
  const [s] = collect([reply,aid],humans)
  assert.equal(s.type,'rescue')
  assert.match(s.body,/00:07.*竹.*红方 2 号位.*#51.*救起.*梅.*红方 1 号位.*#50.*00:12.*#50.*击倒.*#11/)
  assert.deepEqual(s.events,[aid,reply])
  for (const extra of [[hit(8,null,patient),reply], [hit(7.9,patient,a)], [hit(8,null,patient,'death'),reply],
    [hit(12,patient,a,'death')], [hit(8,null,patient),up(9,patient),reply]]) {
    const [only] = collect([aid,...extra],humans)
    assert.deepEqual(only.events,[aid])
    assert.doesNotMatch(only.body,/击倒|击杀|阵亡/)
  }
  for (const basis of ['observed','nearby',undefined]) assert.deepEqual(collect([up(7,patient,medic,basis),reply],humans),[])
  assert.deepEqual(collect([aid],new Set(['0:0','1:0'])),[])
  assert.deepEqual(collect([up(7,patient,a,'explicit')],new Set(['0:0','1:0'])),[])
})

test('timing, contact candidates, death echoes and observed losses cannot substitute for an exact credited exchange', () => {
  const first = hit(20,red,a), reply = hit(30,b,red)
  for (const rows of [[first,hit(20,b,red)], [hit(20.7,b,red),first], [first,hit(18,b,red)],
    [first,hit(141,b,red)], [first,hit(30,b,tank,'hull')], [hit(20,red,a,'death'),reply],
    [first,{...hit(30,null,red),contact:b}], [{...first,source:null,contact:red},reply],
    [first,hit(30,b,red,'loss')], [first,{...reply,time:NaN}], [{...first,untimed:true},reply],
    [first,hit(25,null,red),up(27,red),reply], [first,hit(26,null,b),reply],
    [first,hit(25,null,red,'death'),reply]]) assert.deepEqual(collect(rows),[])
})

test('only two known humans on one side qualify, even when other seats have names or the client has a helper', () => {
  const first = hit(10,red,a), reply = hit(13,b,red)
  for (const other of [{...b,force:-1},{...b,unit:-1},{...b,name:'归属未知'},{...b,force:0},{...b,unit:a.unit}]) {
    assert.deepEqual(collect([first,hit(13,other,red)]),[])
  }
  assert.deepEqual(collect([first,reply],new Set(['0:0','1:1'])),[])
  assert.deepEqual(collect([first,reply,hit(30,{...c,name:'换人'},tank,'hull')]),[])
  assert.deepEqual(jointStories({observation:true,events:[first,reply,up(19,a,c,'explicit')]},seats),[])
})
