import test from 'node:test'
import assert from 'node:assert/strict'
import {summarizeBattle} from '../ledger.mjs'

const start = {event:'begin', role:'host', schema:2, sim_time:0}
const source = {unit:7, team:0, force:1, category:'vehicle', kind:13}
const victim = {unit:9, team:1, force:0, category:'vehicle', kind:15}
const loss = {event:'vehicle_loss', unit:victim.unit, victim, sim_time:12, elapsed_ms:30000}
const hit = {event:'vehicle_hit', unit:victim.unit, sim_time:11.75, elapsed_ms:29750,
  hit_by_ms:29250, hp_before:80, hp_after:0, hint:source}
const claim = {event:'aar_hull', epoch:1, index:0, sim_time:12, elapsed_ms:30000, native_time:11.9,
  victim_team:1, victim_kind:victim.kind, source_team:0, source_record:3, source, attribution:'native'}
const motion = {...claim, motion_candidate:victim.unit}
const direct = {...claim, victim}
const report = (...rows) => summarizeBattle([start,...rows])
const incident = (...rows) => report(...rows).incidents[0]

test('only the ledger-confirmed source is named as a direct match, never a competing claim or local observation', () => {
  const exact = report(loss, direct, direct)
  assert.match(exact.incidents[0].history,/原生记录直接确认击毁方：.*防空车 #7/)
  assert.doesNotMatch(exact.incidents[0].hint,/候选|#7/)
  assert.equal(exact.coverage.hullKnown,1)
  for (const rows of [[direct,{...direct,index:2}], [{...direct,attribution:'unknown'}],
    [{...direct,victim:{...victim,force:1}}], [{...direct,victim_kind:31}],
    [{...direct,elapsed_ms:30751}], [{...direct,native_time:11.249}], [{...direct,native_time:12.051}]]) {
    assert.doesNotMatch(incident(loss,...rows).history,/直接确认|#7/)
  }
  const client = summarizeBattle([{...start,role:'client'},loss,direct])
  assert.doesNotMatch(client.incidents[0].history,/直接确认|#7/)
  assert.equal(client.coverage.hullKnown,0)
})

test('motion is a non-scoring lead, bounded independently by simulation time and process ticks', () => {
  const delayed = {...motion,sim_time:12.75,elapsed_ms:30750,native_time:11.25}
  const observed = report(loss,delayed)
  assert.match(observed.incidents[0].hint,/轨迹候选：.*#7（不计分）/)
  assert.doesNotMatch(observed.incidents[0].history,/直接确认/)
  assert.equal(observed.coverage.hullKnown,0)
  assert.ok(observed.events.every(e => !e.source))
  assert.ok(observed.players.every(p => !p.hulls))
  for (const change of [{sim_time:11.99}, {sim_time:12.751}, {elapsed_ms:29999}, {elapsed_ms:30751},
    {native_time:11.249}, {native_time:12.001}, {native_time:null}, {motion_candidate:8},
    {motion_candidate:'9'}, {source_team:1}, {attribution:'preexisting'}, {source_record:-1}]) {
    assert.doesNotMatch(incident(loss,{...motion,...change}).hint,/#7/)
  }
  assert.doesNotMatch(incident(loss,motion,{...claim,index:1,source:null,attribution:'unknown'}).hint,/#7/)
  assert.match(incident({...loss,elapsed_ms:undefined},{...motion,elapsed_ms:undefined}).hint,/轨迹候选/)
})

test('a paused simulation cannot freshen old impacts; no offset is inferred or raw last_hit promoted', () => {
  const compact = {...loss,damage:{before:80,after:0,hint:source},last_hit:{source}}
  assert.match(incident(hit,compact).hint,/最近命中线索：.*#7/)
  for (const change of [{hit_by_ms:29249},{hit_by_ms:29751},{hit_by_ms:0},{hit_by_ms:12},
    {elapsed_ms:30001},{elapsed_ms:29249},{sim_time:11.249},{sim_time:12.01},
    {hint:{...source,unit:9}},{hint:{...source,team:1}}]) {
    assert.doesNotMatch(incident({...hit,...change},compact).hint,/#7/)
  }
  const stale = incident({...hit,hit_by_ms:1000},compact)
  assert.match(stale.history,/掉血 80 → 0.*命中时间不在采样窗口/)
  assert.doesNotMatch(incident({...loss,last_hit:{source}}).hint,/#7/)
  assert.match(incident(compact).hint,/最近命中线索/)
  const repaired = incident({...hit,hp_after:50}, {...loss,damage:null})
  assert.match(repaired.history,/掉血 80 → 50/)
  assert.doesNotMatch(repaired.hint,/#7/)
})

test('raw six-second tail wins without truncation; incoherent tails yield to the compact summary', () => {
  const samples = Array.from({length:61},(_,i) => [6+i/10,i,30-i,0,80])
  const flight = {event:'flight_recorder',unit:9,sim_time:12,elapsed_ms:30000,samples}
  const compact = {...loss,telemetry:{duration:2.5,travel:20,climb:4}}
  const summary = incident(flight,compact).history
  assert.match(summary,/6\.0 秒 · 水平位移 60 米 · 高度变化 -60 米/)
  assert.doesNotMatch(summary,/2\.5 秒/)
  for (const change of [{elapsed_ms:29999},{sim_time:11},{samples:[samples[0],samples[2],samples[1],samples[60]]},
    {samples:[samples[0],[12.1,2,0,0,0]]},{samples:[samples[0],[11,Infinity,0,0,0]]}]) {
    assert.match(incident({...flight,...change},compact).history,/2\.5 秒 · 水平位移 20 米/)
  }
})
