import test from 'node:test'
import assert from 'node:assert/strict'
import {frontStories} from '../front-stories.mjs'

const vehicles = new Set(['坦克','AH-64 直升机','未知载具','卡车'])
const helpers = {
  key:a => a && [a.team,a.force,a.unit].every(n => Number.isInteger(n) && n >= 0) ? `${a.team}:${a.force}:${a.unit}` : '',
  label:a => `${a.name} 的${a.kind} #${a.unit}`,
  clock:t => [Math.floor(t / 60),Math.floor(t % 60)].map(n => String(n).padStart(2,'0')).join(':'),
  isVehicle:a => vehicles.has(a.kind)
}
const actor = (unit, team=0, force=0, kind='步枪兵', name=team ? '红方 AI 1' : '松') =>
  Object.freeze({unit,team,force,kind,name})
const hit = (time, source, victim, type='down') => Object.freeze({time,type,source,victim})
const status = (time, victim, type) => hit(time,null,victim,type)
const downs = (source, count, start, step=1) => Array.from({length:count}, (_,i) =>
  hit(start + i * step,source,actor(500 + i,1 - source.team)))

function collect(events, options={}) {
  const seats = new Map()
  for (const e of events) {
    for (const a of [e.source,e.victim]) {
      if (!a) continue
      const id = `${a.team}:${a.force}`
      if (!seats.has(id)) seats.set(id, {...a,downs:0})
      if (e.type === 'down' && e.source === a) seats.get(id).downs++
    }
  }
  const report = Object.freeze({players:[...seats.values()],complete:false,...options,
    events:Object.freeze(events.toSorted((a,b) => a.time - b.time))})
  const stories = frontStories(report,helpers)
  for (const s of stories) {
    assert.ok(s.score >= 0 && s.score <= 100)
    assert.ok(s.events.length > 0 && s.events.length <= 8)
    assert.ok(s.events.some(e => e.source === s.focus || e.victim === s.focus))
    assert.ok(s.events.every((e,i) => events.includes(e) && (!i || s.events[i-1].time <= e.time)))
  }
  return type => stories.filter(s => s.type === type)
}

test('raid counts distinct targets by job, samples both boundaries and keeps a loss received earlier in the same second', () => {
  const heli = actor(3079,0,0,'AH-64 直升机','<松&竹>')
  const rows = Array.from({length:27}, (_,i) => hit(2716.5 + i * 128 / 26,heli,
    actor(100 + i,1,0,i < 16 ? '搬运兵' : i < 20 ? '医疗后送兵' : `兵种${i}`)))
  const loss = status(2844.1,heli,'loss')
  const [s] = collect([...rows,loss],{players:[{...heli,downs:66}]})('raid')
  assert.match(s.title,/128 秒.*27 个不同目标/)
  assert.match(s.body,/45:16.*47:24.*<松&竹>.*16 名搬运兵.*4 名医疗后送兵.*66 次.*41%.*同一秒.*载具损失/)
  assert.doesNotMatch(s.body,/随后|阵亡|击杀/)
  assert.equal(s.events[0],rows[0])
  assert.equal(s.events.at(-2),loss)
  assert.equal(s.events.at(-1),rows.at(-1))
})

test('a short effort can outrank a larger one; repeated downs affect the fraction but linked deaths do not', () => {
  const scout = actor(11), other = actor(11,0,1)
  const rows = downs(scout,5,60,30)
  const repeated = hit(192,scout,rows[0].victim)
  const linked = {...hit(193,scout,repeated.victim,'death'), linked:true}
  const raids = collect([...rows,repeated,linked,status(195,scout,'death'),...downs(other,14,400)],
    {players:[{...scout,downs:6},{...other,downs:140}]})('raid')
  assert.equal(raids.length,2)
  const small = raids.find(s => s.focus === scout)
  assert.match(small.body,/5 名不同.*6 人次.*100%.*阵亡/)
  assert.ok(!small.events.includes(linked))
  assert.ok(small.score > raids.find(s => s.focus === other).score)
})

test('a three-minute window cannot pool repeated victims, unknown identities, transfers, mixed bodies or later lives', () => {
  const a = actor(9), moved = actor(9,0,1), rows = downs(a,4,0,60)
  const extra = actor(900,1)
  // A repeat of the first victim puts it back inside the shifted window;
  // repeating the second victim instead leaves only four distinct targets.
  const later = [...rows,hit(90,null,extra),hit(92,a,actor(-1,1)),hit(93,moved,extra),hit(180.01,a,extra)]
  assert.deepEqual(collect([...later,hit(90,a,rows[1].victim)])('raid'),[])
  const [shifted] = collect([...later,hit(90,a,rows[0].victim)])('raid')
  assert.deepEqual(shifted.events.map(e => e.time),[60,90,120,180,180.01])
  assert.deepEqual(collect([...rows,hit(99,actor(9,0,0,'未知载具'),extra)])('raid'),[])
  assert.deepEqual(collect([...rows,status(100,a,'death'),hit(110,a,extra)])('raid'),[])
  assert.equal(collect([...rows,hit(180,actor(9,0,0,'机枪手'),extra)])('raid').length,1)
})

test('two ordinary enemies get one contrasting finale, not a kill claim; no ending on a truncated recording', () => {
  const a = actor(3505), b = actor(3625,1), x = actor(14,1)
  const rows = [hit(3315,b,a),status(3352,a,'recovered'),hit(3434,a,b),hit(3436,x,a),
    status(3465,b,'recovered'),hit(3470,null,b),status(3499,a,'recovered'),status(3503,b,'death')]
  const finales = collect(rows,{complete:true,duration:3504})('finale')
  assert.equal(finales.length,1)
  assert.match(finales[0].body,/55:15.*#3625.*击倒.*#3505.*57:14.*#3505.*击倒.*#3625.*来源未知.*5 秒恢复.*1 秒阵亡/)
  assert.doesNotMatch(finales[0].body,/补刀|击杀|胜利|失败|活到/)
  assert.deepEqual(finales[0].events,rows)
  const close = collect([...rows.slice(0,-1),status(3503.73,b,'death'),status(3498,x,'death')],{complete:true,duration:3504})
  assert.match(close('finale').find(s => s.focus === a).body,/#3625 在终场前不足 1 秒阵亡/)
  assert.deepEqual(collect(rows,{duration:3504})('finale'),[])
  assert.deepEqual(collect(rows,{complete:true,duration:NaN})('finale'),[])
})

test('a final recovery needs its own down and falls outside the window just past sixty seconds', () => {
  const a = actor(7), b = actor(8,1), end = {complete:true,duration:600}
  const rows = [hit(500,b,a),status(540,a,'recovered')]
  assert.match(collect(rows,end)('finale')[0].body,/60 秒.*恢复/)
  assert.deepEqual(collect(rows,{...end,duration:600.01})('finale'),[])
  assert.deepEqual(collect([rows[0],status(540,actor(7,0,1),'recovered')],end)('finale'),[])
  assert.deepEqual(collect([...rows,hit(569,null,a)],end)('finale'),[])
  const tank = actor(31,0,0,'坦克')
  const [loss] = collect([status(595,tank,'loss'),hit(595.9,tank,b)],end)('finale')
  assert.match(loss.body,/载具损失/)
  assert.doesNotMatch(loss.body,/阵亡|之后|随后/)
})

test('oddity counts only the job on the actual credit, without converting a linked death or an ordinary role', () => {
  const porter = actor(7,0,0,'搬运兵'), sniper = actor(7,0,0,'狙击手'), truck = actor(901,1,0,'卡车')
  const jobs = collect([...downs(porter,2,10),hit(12,porter,actor(500,1),'death'),...downs(sniper,4,20),
    hit(30,actor(9),truck,'hull'),hit(40,actor(10,0,0,'未知兵种'),truck,'hull'),hit(50,null,truck,'loss')])('oddity')
  assert.equal(jobs.length,2)
  assert.match(jobs.find(s => s.focus === porter).body,/搬运兵.*2 次击倒/)
  assert.match(jobs.find(s => s.focus.unit === 9).body,/步枪兵.*击毁.*卡车/)
})

test('a busy protagonist gets at most one story per angle and leaves room for other units', () => {
  const medic = actor(37,1,0,'军医'), scout = actor(25), gunner = actor(18,0,1,'机枪手','竹')
  const rows = [...downs(medic,7,120),hit(180,medic,scout),hit(182,gunner,medic),status(187,medic,'death')]
  const stories = collect(rows,{complete:true,duration:190})
  const types = ['raid','opposition','crossing','oddity','finale'].flatMap(stories).filter(s => s.focus === medic).map(s => s.type)
  assert.ok(types.includes('raid') && types.length <= 3)
  assert.equal(new Set(types).size,types.length)
})

test('opposition includes a red infantryman and a blue vehicle without inferring a loser or survival', () => {
  const red = actor(82,1), blue = actor(83,0,0,'坦克')
  const stories = collect([...downs(red,6,0,210),hit(20,blue,actor(94,1,0,'卡车'),'hull'),
    hit(55,blue,actor(95,1,0,'坦克'),'hull'),status(57,blue,'loss')])('opposition')
  assert.match(stories.find(s => s.focus === red).title,/红方.*步枪兵.*6 个目标/)
  assert.match(stories.find(s => s.focus === blue).body,/红方.*2 次击毁.*载具损失/)
  for (const s of stories) assert.doesNotMatch(s.title + s.body,/胜|败|幸存|阵亡/)
})

test('crossing follows a specific tank from shooter to target across two same-name player seats', () => {
  const a = actor(2), b = actor(3,0,1,'火箭筒手'), tank = actor(81,1,0,'坦克')
  const rows = [hit(1,tank,a),hit(3,b,tank,'hull')]
  const [s] = collect(rows)('crossing')
  assert.equal(s.focus,tank)
  assert.deepEqual(s.events,rows)
  assert.match(s.body,/坦克 #81.*松.*1 号位.*被 #81 击倒.*松.*2 号位.*击毁 #81/)
  assert.doesNotMatch(s.body,/补刀|复仇|助攻/)
})

test('a coincident time, a different force, AI, changed names or two units of one player do not establish a crossing', () => {
  const a = actor(12), b = actor(13,0,1), target = actor(50,1)
  const first = hit(10,a,target)
  for (const other of [hit(10,b,actor(51,1)),hit(10,b,actor(50,1,1)),hit(10,actor(13),target),
    hit(10,actor(13,0,1,'步枪兵','蓝方 AI 2'),target),hit(10,actor(13,0,1,'步枪兵','蓝方 2 号位'),target),
    hit(10,null,target),hit(191,b,target)]) assert.deepEqual(collect([first,other])('crossing'),[])
  assert.deepEqual(collect([first,hit(12,b,target),hit(30,actor(14,0,1,'军医','新玩家'),actor(100,1))])('crossing'),[])
  const [s] = collect([first,status(15,target,'recovered'),hit(22,b,target)])('crossing')
  assert.equal(s.focus,target)
  assert.match(s.body,/2 位队友.*击倒 #50.*击倒 #50/)
})
