import test from 'node:test'
import assert from 'node:assert/strict'
import {summarizeBattle} from '../ledger.mjs'
import {renderReport} from '../report-page.mjs'

const begin = {event:'begin', sim_time:10, sides:[{forces:2},{forces:2}]}
const roster = {event:'roster', players:[
  {team:0, force:0, nickname:'白桦'}, {team:0, force:1, nickname:'松鼠'}, {team:1, force:0, nickname:'青鸟'}
]}
const book = {event:'book', epoch:1, sim_time:10}
const soldier = (unit, record, team=0) => ({unit, team, force:0, category:'soldier', kind:11, record})
const truck = (unit, team=0) => ({unit, team, force:0, category:'vehicle', kind:2})
const observe = (actor, sim_time, crew_records) => ({event:'unit', ...actor, sim_time, crew_records})
const gunner = {...soldier(40,58), kind:5}
const target = soldier(58,77,1)
const down = {event:'aar_down', sim_time:14, native_time:13.75, attribution:'native', epoch:1, index:0,
  source:gunner, source_team:0, source_record:58, victim:target, victim_team:1, victim_record:77}
const death = {event:'soldier_death', sim_time:16, victim:target, unit:58, preceding_down:{epoch:1,index:0,source:gunner}}
const veteran = {event:'veteran', sim_time:11, epoch:1, record:58}
const career = (report, n) => report.careers.find(p => p.record === n)

test('legacy observations follow one record through two hulls and two bodies without treating wrecks as deaths', () => {
  const first = truck(610), second = truck(720)
  const rows = [begin, observe(first,10,[600,601]), book, observe(soldier(701,600),12),
    {...observe(first,12,[]), dead:true}, {event:'vehicle_loss',sim_time:12,unit:610,victim:first},
    observe(second,15,[600]), {event:'vehicle_loss',sim_time:16,unit:720,victim:second},
    observe({...soldier(760,600),force:1},17), observe({...soldier(760,600),force:1},18)]
  const report = summarizeBattle(rows,[roster])
  const p = career(report,600)
  assert.equal(p.epoch,1)
  assert.deepEqual(p.service.map(a=>[a.unit,a.kind,a.name]),[
    [610,'卡车','白桦'],[701,'坦克乘员','白桦'],[720,'卡车','白桦'],[760,'坦克乘员','松鼠']
  ])
  assert.deepEqual(p.events.map(e=>[e.type,e.actor.unit]),[['loss',610],['loss',720]])
  assert.equal(p.deaths,0)
  assert.equal(report.coverage.hull,2)
  assert.equal(report.players[0].losses,2)
  const html = renderReport(report)
  assert.match(html,/军籍 #600/)
  assert.match(html,/未录姓名，以军籍代称/)
  assert.match(html,/卡车 #610 → 坦克乘员 #701 → 卡车 #720 → 坦克乘员 #760/)
})

test('three confirmed hulls belong to one record, with the actual target units and owners, not the matching body number', () => {
  const shots = [170,169,192].map((unit,index) => ({...down, event:'aar_hull', index,
    victim:{...truck(unit,1),force:index ? 0 : 1}, victim_record:undefined}))
  const rows = [begin, book, observe(gunner,10), observe(target,10), ...shots, shots[0],
    {event:'vehicle_loss',sim_time:15,victim:shots[1].victim,unit:169}]
  const report = summarizeBattle(rows,[roster])
  const p = career(report,58)
  assert.equal(p.hulls,3)
  assert.deepEqual(p.events.map(e=>[e.actor.unit,e.actor.name,e.other.unit,e.other.name]),[
    [40,'白桦',170,'红方 2 号位'],[40,'白桦',169,'青鸟'],[40,'白桦',192,'青鸟']
  ])
  assert.equal(career(report,77).hulls,0)
  assert.equal(report.coverage.hullKnown,3)
  assert.match(renderReport(report),/白桦[\s\S]*击毁了[\s\S]*卡车 #170[\s\S]*卡车 #169[\s\S]*卡车 #192/)
})

test('only the named crew member receives a confirmed down; a linked death is not a second attack', () => {
  const source = truck(7)
  const rows = [begin, book, observe(source,11,[58,59]), {...down,source}, {...death,preceding_down:{epoch:1,index:0,source}}]
  const report = summarizeBattle(rows,[roster])
  const p = career(report,58), victim = career(report,77)
  assert.deepEqual([p.downs,p.linked,career(report,59).downs],[1,1,0])
  assert.deepEqual(p.events.map(e=>[e.time,e.type,e.otherRecord]),[[3.75,'down',77],[6,'linked',77]])
  assert.deepEqual(victim.events.map(e=>[e.type,e.otherRecord]),[['downed',58],['death',58]])
  const recovery = {event:'soldier_recovered',sim_time:15,victim:target,unit:58}
  const recovered = summarizeBattle([...rows.slice(0,-1),recovery,rows.at(-1)])
  assert.equal(career(recovered,58).linked,0)
  assert.deepEqual(career(recovered,77).events.map(e=>e.type),['downed','recovered','death'])
  assert.equal(career(recovered,77).events.at(-1).other,null)
})

test('unresolved attribution, mismatched actor records and other crew do not confer personal credit', () => {
  for (const bad of [{attribution:'unknown'}, {source_record:59}, {source:truck(7),source_record:60},
    {source:truck(7),source_record:undefined}, {source_team:1}]) {
    const r = summarizeBattle([begin,book,observe(truck(7),11,[58,59]),{...down,...bad},death])
    assert.ok(r.careers.every(p=>!p.downs && !p.linked))
  }
  const anonymous = summarizeBattle([begin,{...down,source:{...gunner,record:undefined},source_record:undefined,
    victim:{...target,record:undefined},victim_record:undefined}])
  assert.deepEqual(anonymous.careers,[])
  assert.equal(anonymous.coverage.downKnown,1)
  assert.match(renderReport(anonymous),/仅凭单位编号不能认定是同一个兵/)
})

test('simultaneous bodies do not invent transfers, and an explicit unit epoch scopes subsequent casualties', () => {
  const report = summarizeBattle([begin,book,observe(gunner,10),observe(truck(21),10,[58,59]),
    {...down,sim_time:10,native_time:10}, {...observe(target,15),epoch:2},death])
  assert.equal(career(report,58),undefined)
  assert.deepEqual(career(report,59).service.map(a=>a.unit),[21])
  assert.deepEqual(report.careers.filter(p=>p.record === 77).map(p=>[p.epoch,p.deaths]),[[1,0],[2,1]])
  assert.equal(report.coverage.downKnown,1)
})

test('teamless profiles require one side in that epoch; no assignment crosses a book or the end marker', () => {
  const r = summarizeBattle([begin, book, veteran, {...veteran,name:'歧义名'}, observe(gunner,12),
    observe(soldier(9,58,1),13), {...veteran,team:1,name:'青椒'},
    observe(soldier(2,58),20), {...book,epoch:2,sim_time:20}, {...veteran,epoch:2,sim_time:21,name:'花椒'},
    {event:'end',sim_time:22}, {...veteran,epoch:2,sim_time:23,name:'越界名'}])
  assert.deepEqual(r.careers.map(p=>[p.epoch,p.team,p.name,p.service.map(a=>a.unit)]),[
    [1,0,undefined,[40]],[1,1,'青椒',[9]],[2,0,'花椒',[2]]
  ])
})

test('a dead or contested same-number enemy still vetoes a teamless name', () => {
  const red = observe(soldier(19,58,1),12)
  for (const rivals of [[{...red,dead:true}], [red,observe(truck(90,1),12,[58])]]) {
    const r=summarizeBattle([begin,book,observe(gunner,10),{...veteran,name:'歧义'},...rivals])
    assert.equal(career(r,58).name,undefined)
  }
})

test('only observed identity changes survive; hostile profile strings stay text and probe internals stay out', () => {
  const first = {...veteran,name:'<张三>',nickname:'</script><img src=x>',rank:0,private:'DO_NOT_SHOW'}
  const r = summarizeBattle([begin,book,observe(gunner,10),first,{...first,sim_time:12},
    {...veteran,sim_time:13,rank:'中士 & "班长"'}, {...veteran,sim_time:14,nickname:'老猫',role:123456},
    {...veteran,sim_time:15,name:{raw:'DO_NOT_SHOW'},rank:-1}, {event:'native_event',name:'DO_NOT_SHOW'}])
  const p = career(r,58)
  assert.deepEqual(p.changes,[{time:1,name:first.name,nickname:first.nickname,rank:0},
    {time:3,rank:'中士 & "班长"'},{time:4,nickname:'老猫'}])
  assert.equal(p.name,first.name)
  assert.equal(p.nickname,'老猫')
  assert.doesNotMatch(JSON.stringify(r),/DO_NOT_SHOW|123456/)
  const html = renderReport(r)
  assert.doesNotMatch(html,/<张三>|<img src=x>|DO_NOT_SHOW/)
  assert.match(html,/&lt;\/script&gt;&lt;img src=x&gt;/)
  assert.match(html,/军衔编号 0 → 军衔 中士 &amp; &quot;班长&quot;/)
})
