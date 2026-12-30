import test from 'node:test'
import assert from 'node:assert/strict'
import {lifeStories} from '../life-stories.mjs'

const helpers = {
  key:a => a && [a.team,a.force,a.unit].every(n => Number.isInteger(n) && n >= 0) ? `${a.team}:${a.force}:${a.unit}` : '',
  isVehicle:a => ['卡车','未知载具'].includes(a.kind),
  label:a => `${a.name} 的${a.kind} #${a.unit}`,
  clock:t => `${String(Math.floor(t / 60)).padStart(2,'0')}:${String(Math.floor(t % 60)).padStart(2,'0')}`
}
const soldier = (unit, team=1, kind='步枪兵') => ({unit, team, force:0, name:team ? '乙' : '青<山>&', kind})
const a = soldier(7,0), b = soldier(21), c = soldier(23), truck = soldier(31,1,'卡车')
const down = (time,source,victim) => ({type:'down', time, source, victim})
const up = (time,victim) => ({type:'recovered', time, victim, source:null})
const death = (time,victim,source=null) => ({type:'death', time, victim, source, linked:!!source})
const mine = (events, opts) => lifeStories({events, complete:false, ...opts}, helpers)
const select = (stories,type) => stories.filter(s => s.type === type)

test('a repeat duel needs a distinct recovery between each pair of downs; a linked death is not a fourth shot', () => {
  const sniper = {...a,kind:'狙击手'}
  const events = [down(1,sniper,b),up(10,b),down(18,{...sniper},{...b}),up(26,b),
    {...down(31,sniper,b),linked:true},death(42,b,sniper),down(60,sniper,c),up(62,c),down(63,sniper,c)]
  const rivals = select(mine(events),'rival')
  assert.equal(rivals.length,2)
  const first = rivals.find(s => s.body.includes('#21'))
  assert.equal(first.focus,sniper)
  assert.match(first.body,/约 30 秒.*3 次击倒.*00:42.*阵亡/)
  assert.doesNotMatch(first.body,/击杀|补刀|打死/)
  assert.ok(first.score > rivals.find(s => s !== first).score)
  assert.deepEqual(first.events,events.slice(0,6))
})

test('the shortest time back on foot may end with an unattributed down, not another recovery', () => {
  const events = [down(4,b,a),up(9,a),down(20,c,a),up(25,a),down(54,b,a),up(62,a),
    down(80,c,a),up(88,a),down(100,b,a),up(111,a),down(113.8,null,a),death(120,a)]
  const [story] = select(mine(events),'recovery')
  assert.match(story.body,/01:51.*01:53.*约 3 秒.*倒下 6 次.*5 次.*恢复.*02:00.*阵亡/)
  assert.doesNotMatch(story.body,/救活|医护|击杀/)
  assert.ok(story.events.includes(events[10]) && story.events.includes(events[11]))
})

test('a late reply counts the intervening downs and separates both recoveries from a later death', () => {
  const events = [down(31,b,a),up(40,a),down(49,a,c),down(55,a,soldier(44)),down(59,a,b),
    down(65,soldier(48),a),up(76,b),down(82,null,b),up(97,a),death(99,b)]
  const [story] = select(mine(events,{complete:true,duration:100}),'revenge')
  assert.equal(story.focus,a)
  assert.match(story.title,/终场前/)
  assert.match(story.body,/00:59.*第 3 次击倒.*#21.*01:16.*恢复.*01:22.*来源未知.*01:37.*#7.*01:39.*#21 阵亡.*01:40/)
  assert.doesNotMatch(story.body,/击杀|打死|补刀|救活/)
  assert.deepEqual(story.events,[events[0],events[1],...events.slice(4)])
  const [partial] = select(mine(events.slice(0,5),{duration:60}),'revenge')
  assert.doesNotMatch(partial.title + partial.body,/终场|幸存|结束|阵亡/)
  assert.equal(partial.events.at(-1),events[4])
})

test('first recovery anchors a whole-body comeback across classes, not a weapon, seat or vehicle total', () => {
  const mg = {...a,kind:'机枪手'}
  const events = [down(1,a,b),down(3,truck,a),up(10,{...a}),down(12,a,c),death(13,c,a),
    down(14,soldier(45),a),up(16,mg),down(18,mg,soldier(46)),
    {type:'hull',time:19,source:mg,victim:truck},down(21,mg,soldier(47)),
    down(22,{...mg,unit:8},soldier(48)),down(23,{...mg,force:1},soldier(49)),
    down(24,mg,soldier(50)),down(25,{...mg,kind:'未知载具'},soldier(51))]
  const stories = mine(events)
  const [story] = select(stories,'comeback')
  assert.match(story.body,/卡车.*00:10.*已有 1 次击倒.*步枪兵.*机枪手.*又倒下并恢复了 1 次.*00:21.*3 人次/)
  assert.equal(story.events.at(-1),events[9])
  const [life] = select(stories,'life')
  assert.match(life.title,/步枪兵.*机枪手/)
  assert.match(life.body,/青<山>&.*4 人次.*击毁 1 辆.*倒下 2 次/)
  assert.doesNotMatch(life.body,/阵亡|存活|幸存|终场/)
  for (const s of stories) {
    assert.ok(s.events.length <= 8 && s.events.length > 0)
    assert.ok(s.events.every((e,i) => events.includes(e) && (!i || e.time >= s.events[i-1].time)))
    assert.ok(s.events.some(e => s.focus === e.source || s.focus === e.victim))
  }
})

test('no vengeance or rivalry across a missing, tied, disputed or terminal recovery', () => {
  const hit = down(1,b,a), rise = up(5,a)
  for (const prefix of [
    [hit], [rise], [hit,up(1,a)], [hit,down(2,c,a),rise], [hit,down(2,null,a),rise],
    [{...hit,untimed:true},rise], [hit,{...rise,untimed:true}], [hit,death(2,a),rise],
    [{...hit,linked:true},rise], [hit,up(5,{...a,force:1})], [hit,up(5,{...a,force:-1})]
  ]) {
    const stories = mine([...prefix,down(7,a,b),down(11,b,a)])
    assert.deepEqual(stories.map(s => s.type),[])
  }
})

test('ambiguous enemies, losses and transfers do not carry a feud across identities', () => {
  for (const interruption of [death(4,b),down(4,{...b,force:1},soldier(80,0)),
    down(4,{...b,force:-1},soldier(80,0)),down(4,{...b,kind:'未知载具'},soldier(80,0))]) {
    const stories = mine([down(1,b,a),up(2,a),interruption,down(7,a,b),down(9,b,a)])
    assert.deepEqual(stories.filter(s => s.type === 'rival' || s.type === 'revenge'),[])
  }
  for (const enemy of [null,{...b,unit:-1},{...b,team:0},{...b,unit:a.unit}]) {
    const stories = mine([down(1,enemy,a),up(2,a),down(3,a,b),down(4,enemy,a)])
    assert.deepEqual(stories.filter(s => s.type === 'rival' || s.type === 'revenge'),[])
  }
})

test('delayed credits count in the right recovery interval without proving a duel', () => {
  const events = [down(1,b,a),down(2,a,soldier(30)),up(3,a),down(4,c,a),
    down(5,a,soldier(31)),up(6,a),down(7,a,b)]
  const stories = mine(events)
  assert.match(select(stories,'revenge')[0].body,/第 2 次击倒/)
  assert.match(select(stories,'comeback')[0].body,/已有 1 次击倒.*累计击倒 2 人次/)
  assert.deepEqual(select(mine([...events.slice(0,4),down(5,a,b)]),'revenge'),[])
})

test('a later recovery is still observed even if its attacker could not be paired', () => {
  const [s] = select(mine([down(1,b,a),up(2,a),down(3,c,a),up(4,a),down(5,c,a),down(6,b,a),up(7,a)]),'recovery')
  assert.match(s.body,/最后一次恢复是在 00:07/)
})

test('an orphan recovery cannot be silently replaced by a later pair; unknown roles are not promotions', () => {
  const unknown = {...a,kind:'未知兵种'}
  const stories = mine([up(1,a),down(2,b,unknown),up(3,a),down(5,a,c)])
  assert.deepEqual(stories,[])
})
