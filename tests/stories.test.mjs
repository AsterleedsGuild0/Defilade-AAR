import test from 'node:test'
import assert from 'node:assert/strict'
import {summarizeBattle} from '../ledger.mjs'
import {renderReport} from '../report-page.mjs'

const begin = {event:'begin', sim_time:100, sides:[{forces:2},{forces:2}]}
const roster = {event:'roster', players:[{team:0, force:0, nickname:'青<山>'}, {team:1, force:0, nickname:'晚风'}]}
const source = {unit:7, team:0, force:0, category:'soldier', kind:5}
const vehicle = unit => ({unit, team:1, force:0, category:'vehicle', kind:15})
const down = (index, time) => ({event:'aar_down', epoch:1, index, attribution:'native', source,
  sim_time:time + 0.5, native_time:time, victim:{...source, team:1, unit:50 + index}})
const hull = (index, time) => ({...down(index,time), event:'aar_hull', victim:vehicle(50 + index)})
const loss = (unit, sim_time) => ({event:'vehicle_loss', unit, sim_time, victim:vehicle(unit)})
const text = html => html.replace(/<[^>]+>/g,'').replace(/\s+/g,' ')

test('a returning soldier gets a traceable story, not a revenge claim across an undated recovery or client log', () => {
  const first = down(0,110)
  const back = {event:'soldier_recovered',sim_time:125,victim:first.victim}
  const reply = {...down(1,130),source:first.victim,victim:source}
  const rows = [begin,roster,first,back,reply]
  const report = summarizeBattle(rows)
  const story = report.stories.find(s => s.type === 'revenge')
  assert.equal(story.focus.unit,first.victim.unit)
  assert.deepEqual(story.events.map(e => report.events.indexOf(e)), [0,1,2])
  const html = renderReport(report)
  assert.match(html,/青&lt;山&gt;/)
  assert.doesNotMatch(html,/<山>/)
  for (const replacement of [{...back,sim_time:99},{...back,sim_time:undefined}]) {
    assert.ok(!summarizeBattle([begin,first,replacement,reply]).stories.some(s => s.type === 'revenge'))
  }
  assert.deepEqual(summarizeBattle([{...begin,role:'client'},...rows.slice(1)]).stories,[])
})

test('the densest rolling burst follows the credited unit across clock boundaries, not other troops or linked deaths', () => {
  const first = down(1,129.75)
  const report = summarizeBattle([begin, roster, down(0,100.5), first, first, down(3,131), down(2,130),
    {...down(4,131), source:{...source,unit:8}}, {...down(5,131), source:{...source,force:1}},
    {...down(6,131), attribution:'unknown', recent_hit:{source}},
    {event:'soldier_death', sim_time:132, victim:first.victim, preceding_down:{epoch:1,index:1}}])
  assert.deepEqual(report.highlights.map(h => [h.type,h.events.map(e => e.victim.unit)]), [['down',[51,52,53]]])
  assert.equal(report.coverage.linked,1)
  assert.equal(report.coverage.downKnown,6)
  const html = renderReport(report)
  assert.match(text(html),/集中击倒 3 次 00:29\.750 – 00:31\.000 蓝方 青&lt;山&gt; · #7 火箭筒手/)
  assert.doesNotMatch(html,/<山>/)
})

test('a hull streak needs full credit; side losses also include unresolved hits without inventing an attacker', () => {
  const ambiguous = {...hull(3,106), attribution:'unresolved_record', victim:undefined, victim_team:1, victim_kind:15}
  const report = summarizeBattle([begin, roster, hull(0,101), loss(50,101), hull(1,103),
    {...loss(52,104),victim:{...vehicle(52),force:1},last_hit:{source}}, ambiguous,
    {...hull(4,107), victim:{...vehicle(54),team:0}}])
  assert.deepEqual(report.highlights.map(h => [h.type,h.events.map(e => e.victim.unit)]), [
    ['hull',[50,51]], ['loss',[50,51,52,-1]]
  ])
  assert.equal(report.players.find(p => p.team === 0).hulls,2)
  const page = text(renderReport(report))
  assert.match(page,/连续击毁 2 辆/)
  assert.match(page,/多载具损失 4 条 00:01\.000 – 00:06\.000 红方 · 2 条来源未知/)
  assert.match(page,/红方 2 号位 · #52 AH-64 直升机 · 来源未知/)
  assert.match(page,/红方 归属未知 · 编号未知 AH-64 直升机 · 来源未知/)
})

test('missing clocks, pre-round rows and journal backfills cannot manufacture a burst at the start', () => {
  const rows = [begin, loss(1,undefined), loss(2,99), {...hull(3,101), attribution:'preexisting', native_time:undefined},
    loss(4,100), loss(5,130.01), down(6,100), down(7,110), down(8,130.01)]
  const report = summarizeBattle(rows)
  assert.equal(report.coverage.hull,5)
  assert.doesNotMatch(renderReport(report),/交战高光/)
})

test('crew relationships require one live scan; a transfer, a contested body and a wreck do not extend co-ridership', () => {
  const scan = (unit,sim_time,crew_records) => ({event:'unit', epoch:1, ...vehicle(unit), sim_time, crew_records})
  const profile = {event:'veteran', epoch:1, team:1, record:12, sim_time:101, name:'<飞鸟>'}
  const report = summarizeBattle([begin, roster, scan(41,101,[11,12,12,13]),
    {event:'unit',epoch:1,sim_time:101,...source,team:1,record:13}, profile,
    scan(41,104,[11,14]), scan(42,107,[11,15]), {...scan(42,108,[11,16]),dead:true}, loss(42,108),
    {...profile,epoch:2,sim_time:110,name:'另一册'}, {...profile,team:0,name:'另一方'}])
  const p = report.careers.find(p => p.record === 11)
  assert.deepEqual(p.service.map(a => [a.unit,a.crews]), [
    [41,[{time:1,records:[11,12]},{time:4,records:[11,14]}]], [42,[{time:7,records:[11,15]}]]
  ])
  assert.equal(p.deaths,0)
  const html = renderReport(report)
  assert.match(text(html),/此段最后记录 00:04\.000.*00:01\.000 同乘：军籍 #12 &lt;飞鸟&gt;/)
  assert.doesNotMatch(text(html),/同乘：军籍 #12 另一|同乘：军籍 #1[36]/)
  assert.match(html,/乘车不等于驾驶；车损不等于人亡/)
  assert.doesNotMatch(html,/<飞鸟>/)
})

test('local recorder displays only histories, in relative time order, with escaped clues separate from credit', () => {
  const report = summarizeBattle([begin, loss(99,112)])
  const item = {time:12, unit:99, name:'<人>', kind:'<机>', hits:2, history:'HP 7 → 0 <img>', hint:'</script><b>甲&乙'}
  report.incidents = [{...item,history:'  '}, {...item,history:undefined}]
  assert.doesNotMatch(renderReport(report),/载具黑匣子/)
  report.incidents.push(item,{...item,time:15.125,unit:100,hint:'',history:'HP 8 → 1'})
  const html = renderReport(report)
  assert.match(text(html),/\+15\.125 秒 房主编号 #100.*受击线索：未知.*\+12 秒 房主编号 #99 · &lt;机&gt; &lt;人&gt; · 受损记录 2 条/)
  assert.match(html,/损失轨迹：HP 7 → 0 &lt;img&gt;/)
  assert.match(html,/受击线索：&lt;\/script&gt;&lt;b&gt;甲&amp;乙/)
  assert.doesNotMatch(html,/<人>|<机>|<img>|<b>甲/)
  assert.match(html,/不是官方归因，不认定击杀，不计入战绩/)
  assert.equal(report.coverage.hullKnown,0)
  assert.equal(report.events[0].source,null)
})

test('client-only observations label the local clock and omit rankings, scoring and host-wide claims', () => {
  const report = summarizeBattle([begin, loss(20,101), loss(21,102),
    {event:'soldier_recovered',victim:source,sim_time:103}, {event:'end',sim_time:104,reason:'ended'}])
  const html = renderReport({...report, observation:true, highlights:[]})
  assert.match(html,/<title>[^<]*本机观测 · 非房主战绩<\/title>/)
  assert.match(html,/本机观测 · 非房主战绩<\/h2>\s*<p>时间从本机开始记录算起，非对局计时；只显示本机见到的损失、阵亡与恢复，不认定击杀或实际得分/)
  assert.match(text(html),/载具损失 2 条 阵亡 0 条 恢复 1 条/)
  assert.doesNotMatch(html,/双方战绩|王牌单位|归属核对|时间从开局算起|交锋特写|交战高光|全场已确认/)
})
