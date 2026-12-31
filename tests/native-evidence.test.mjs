import test from 'node:test'
import assert from 'node:assert/strict'
import {reconcileNative} from '../native-evidence.mjs'
import {summarizeBattle} from '../ledger.mjs'
import {pairRounds} from '../rounds.mjs'
import {renderReport} from '../report-page.mjs'

const begin = {event:'begin', role:'host', schema:2, sim_time:10, sides:[{forces:2},{forces:2}]}
const book = {event:'book', epoch:1, initial_size:0, sim_time:10}
const end = {event:'end', reason:'ended', sim_time:20}
const patient = {category:'soldier', unit:45, record:7, team:0, force:1, kind:2}
const medic = {...patient, unit:55, record:9, kind:3}
const crew = {event:'unit', epoch:1, team:0, unit:71, force:1, category:'vehicle', crew_records:[8], sim_time:10}
const helper = {...medic, event:'unit', epoch:1, sim_time:10}
const observed = {event:'soldier_death', sim_time:12, victim:patient, unit:patient.unit}
const recovery = {...observed, event:'soldier_recovered', was_downed:true}

function entry(type, index, record, {team=0, epoch=1, time=12, recipient=7} = {}) {
  const values = [type,time-0.25,record,team,4.5,0.25]
  if (type === 1) values.push(1,null,0,0,null,1,-1,0,3)
  else values.push(recipient)
  return {event:'native_event', epoch, index, native_type:type, sim_time:time, native_time:values[1],
    container:'Array', size:values.length, shape:values.map((_,i) => [1,4,5].includes(i) ? 'float' : 'int'), values}
}
const death = entry(1,1,8), rescue = entry(3,2,9)
const deaths = rows => reconcileNative(rows).filter(r => r.event === 'soldier_death')
const recoveries = rows => reconcileNative(rows).filter(r => r.event === 'soldier_recovered')

test('an imported crew casualty and a rescue clue reach the right service books but never a commander’s score', () => {
  const raw = [begin,book,crew,helper,death,rescue,recovery,end]
  const report = summarizeBattle(...pairRounds([raw.map(r => JSON.stringify(r)).join('\n')]))
  const career = id => report.careers.find(p => p.record === id)
  assert.equal(career(8).events.find(e => e.type === 'death').nativeDeath,true)
  assert.equal(career(9).events.find(e => e.type === 'aid').otherRecord,7)
  assert.equal(career(7).events.find(e => e.type === 'recovered').aidRecord,9)
  assert.equal(report.players.reduce((n,p) => n + p.deaths,0),0)
  assert.equal(report.events.filter(e => e.helper).length,0)
  const html = renderReport(report)
  assert.match(html,/蓝方 1 人（含原生军籍补录 1 人/)
  assert.match(html,/军籍 #9 可能救起军籍 #7/)
  assert.match(html,/军籍 #8<\/span><small>原生补录/)
  assert.doesNotMatch(html,/军籍 #undefined|军籍 #-1/)
})

test('a repeated journal and observed death count once each; a crew gap never inherits a body, seat or attacker', () => {
  const witness = {...patient, event:'unit', epoch:1, sim_time:10}
  const raw = {...death, source:medic, preceding_down:{epoch:1,index:0,source:medic}}
  const input = [begin,crew,witness,book,entry(1,0,7),raw,raw,{...raw,index:2},observed,{...observed},end]
  const rows = reconcileNative(input)
  const casualties = rows.filter(r => r.event === 'soldier_death')
  assert.equal(casualties.length,2)
  assert.equal(casualties[1],observed)
  const gap = casualties[0]
  assert.deepEqual([gap.death_basis,gap.sim_time,gap.victim_team,gap.victim_record,gap.epoch],['native_record',11.75,0,8,1])
  assert.deepEqual([gap.victim.unit,gap.victim.force,gap.victim.kind],[-1,-1,-1])
  assert.ok(!gap.source && !gap.preceding_down)
  assert.deepEqual(reconcileNative(rows),rows)
  const report = summarizeBattle(rows)
  assert.equal(report.coverage.death,2)
  assert.equal(report.coverage.linked,0)
  assert.deepEqual(report.players.map(p=>p.deaths),[1])
  assert.ok(report.events.every(e=>!e.source))
})

test('the same number on two sides and after a new book is not one casualty', () => {
  const rows = [begin,book,crew,{...crew,team:1,unit:72},death,entry(1,2,8,{team:1}),
    {...observed,victim:{...patient,record:8}}, {...book,epoch:2,sim_time:13},
    {...crew,epoch:2,sim_time:13},entry(1,1,8,{epoch:2,time:14}),end]
  assert.deepEqual(deaths(rows).filter(r=>r.death_basis).map(r=>[r.epoch,r.victim.team,r.victim.record]),[[1,1,8],[2,0,8]])
})

test('a replacement book can expose its units before its journal; do not merge deaths across that gap', () => {
  const next = {...patient,event:'unit',epoch:2,sim_time:13}
  const rows = [begin,book,crew,death,observed,next,{...observed,sim_time:14},{...book,epoch:2,sim_time:15},end]
  assert.deepEqual(deaths(rows).filter(r=>!r.death_basis).map(r=>r.sim_time),[12,14])
})

test('recovery at a frozen simulation time still requires matching capture ticks', () => {
  const matches = (a,b) => recoveries([begin,book,helper,{...rescue,elapsed_ms:a},{...recovery,elapsed_ms:b},end])[0].native_rescue
  assert.equal(matches(1000,1000).record,9)
  assert.equal(matches(1000,1250),undefined)
  assert.equal(matches(undefined,1250),undefined)
})

test('old or malformed layouts, ambiguous deaths, stale book entries and competing claims cannot fill a gap', () => {
  for (const raw of [
    {...death,epoch:undefined}, {...death,index:-1}, {...death,shape:rescue.shape}, {...death,size:7},
    {...death,native_time:11}, {...death,native_type:3}, {...death,container:'Dictionary'},
    {...death,sim_time:16}, {...death,sim_time:11}, {...death,attribution:'preexisting'},
    entry(1,1,8.5), entry(1,1,8,{team:2}), entry(1,1,8,{epoch:2}), entry(1,1,22)
  ]) assert.deepEqual(deaths([begin,book,crew,raw,end]),[])
  for (const rows of [
    [begin,crew,death,end], [begin,book,{...crew,epoch:undefined},death,end],
    [begin,{...book,initial_size:2},crew,death,end], [{...begin,role:'client'},book,crew,death,end],
    [begin,book,crew,end,death], [begin,book,crew,death,entry(1,2,8,{time:15}),end],
    [begin,book,crew,death,entry(1,1,9),end], [begin,book,crew,death,{event:'aar_down',epoch:1,index:1},end],
    [begin,book,crew,death,{...observed,victim:{...patient,record:-1}},end]
  ]) assert.ok(deaths(rows).every(r=>!r.death_basis))
})

test('a later live sighting or recovery contradicts a gap, but a profile update need not mean survival', () => {
  const prefix = [begin,book,crew,death]
  const body = {...patient,record:8}
  assert.deepEqual(deaths([...prefix,{...body,event:'unit',epoch:1,sim_time:16,dead:false},end]),[])
  assert.deepEqual(deaths([...prefix,{...recovery,victim:body,sim_time:16},end]),[])
  const profile = {event:'veteran',epoch:1,team:0,record:8,sim_time:16}
  assert.deepEqual(deaths([...prefix,profile,end]).map(r=>r.victim_record),[8])
})

test('a truncated save cannot turn its unflushed last poll into an extra death', () => {
  const rows = [begin,book,crew,death]
  assert.deepEqual(deaths(rows),[])
  assert.deepEqual(deaths([...rows,{...end,reason:'interrupted',sim_time:12}]),[])
  assert.deepEqual(deaths([...rows,{event:'anchors',sim_time:13}]).map(r=>r.victim_record),[8])
})

test('each recovery needs its own exact poll and helper; preserve independently observed evidence without adding scores', () => {
  const direct = {...recovery,rescuer:medic,rescue_basis:'observed'}
  const later = {...recovery,sim_time:16}
  const rows = [begin,book,helper,rescue,{...rescue},direct,entry(3,3,9,{time:16}),later,end]
  const result = reconcileNative(rows)
  const matches = result.filter(r=>r.event === 'soldier_recovered')
  assert.deepEqual(matches.map(r=>[r.epoch,r.native_rescue.index,r.native_rescue.record,r.native_rescue.team,r.native_rescue.native_time]),
    [[1,2,9,0,11.75],[1,3,9,0,15.75]])
  assert.equal(matches[0].rescuer,medic)
  assert.equal(matches[0].rescue_basis,'observed')
  assert.ok(!matches[1].rescuer && !matches[1].rescue_basis && !later.native_rescue)
  assert.deepEqual(reconcileNative(result),result)
  const report = summarizeBattle(result)
  assert.equal(report.coverage.recovered,2)
  assert.ok(report.events.every(e=>!e.source))
  assert.deepEqual(report.units.map(u=>u.unit),[patient.unit])
})

test('no rescue from timing alone, competing patients, competing helpers, or a contradictory heal', () => {
  for (const extra of [
    [recovery,{...recovery,unit:46,victim:{...patient,unit:46}}],
    [entry(3,3,9,{recipient:8}),recovery], [entry(3,3,10),recovery],
    [{...recovery,sim_time:12.01}], [{...recovery,epoch:2}], [{...recovery,victim:{...patient,team:1}}],
    [{...recovery,rescue_basis:'explicit',rescuer:{...medic,record:10}}],
    [{...recovery,victim:{...patient,record:8}}]
  ]) assert.ok(recoveries([begin,book,helper,rescue,...extra,end]).every(r=>!r.native_rescue))
  assert.deepEqual(recoveries([begin,book,helper,rescue,end]),[])
  assert.deepEqual(recoveries([begin,book,rescue,recovery,end]),[recovery])
})

test('derived fields do not survive without their raw evidence, even on projected or client rows', () => {
  const [gap] = deaths([begin,book,crew,death,end])
  const forged = {...recovery,native_rescue:{record:9,index:2,team:0,native_time:11.75}}
  for (const role of ['client','host']) {
    const header = {...begin,role}
    assert.deepEqual(reconcileNative([header,gap,{...observed,death_basis:'native_record'},forged,end]),[header,observed,recovery,end])
  }
})
