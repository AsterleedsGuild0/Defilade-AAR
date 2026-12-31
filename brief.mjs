const sides = ['蓝方','红方']
const side = a => sides[a.team] ?? (a.team < 0 ? '阵营不明' : `阵营 ${a.team + 1}`)
const label = a => a.unit < 0 ? a.kind : `${a.kind} #${a.unit}`
const clock = t => {
  const sec = Math.floor(Math.round(t * 1000) / 1000)
  return [Math.floor(sec / 60), sec % 60].map(n => String(n).padStart(2,'0')).join(':')
}
const outcome = e => e.type === 'hull' ? 'loss' : e.type
const outcomes = {
  down:['倒地','次'], loss:['载具损失','辆'], death:['阵亡','次'], recovered:['恢复','次']
}

// Compare the two halves of the recording, not the two halves of an assumed match.
// A change in who took more losses needs known sides on both sides of the split.
function phases(halves, midpoint, what, measure) {
  const [[blue,red],[laterBlue,laterRed]] = halves
  if (midpoint < 60 || blue + red < 2 || laterBlue + laterRed < 2) return
  const swing = (blue - red) * (laterBlue - laterRed) < 0
  const change = laterBlue + laterRed - blue - red
  if (!swing && !change) return
  const title = swing ? `${what}更多的一方从${blue > red ? '蓝方变成了红方' : '红方变成了蓝方'}` :
    `记录后半段，${what}${change > 0 ? '增加' : '减少'}了 ${Math.abs(change)} ${measure}`
  return {title, detail:`以 ${clock(midpoint)} 为界，前半段蓝方${what} ${blue} ${measure}，红方 ${red} ${measure}；后半段蓝方 ${laterBlue} ${measure}，红方 ${laterRed} ${measure}。`}
}

// Slide over one kind of outcome at a time. A down and its later death must
// never reinforce each other in a peak, nor does an uncredited wreck imply fire.
function rhythm({events, duration}, type) {
  const matches = e => !e.untimed && outcome(e) === type
  const halves = [[0,0],[0,0]], midpoint = duration / 2
  let left = 0, size = 0, count = 0, first, last, knownSides = true
  for (let i = 0; i < events.length; i++) {
    const e = events[i]
    if (!matches(e)) continue
    if (sides[e.victim.team]) halves[e.time < midpoint ? 0 : 1][e.victim.team]++
    else knownSides = false
    while (e.time - events[left].time > 60) {
      if (matches(events[left])) size--
      left++
    }
    while (!matches(events[left])) left++
    size++
    if (size < count || (size === count && e.time - events[left].time >= events[last].time - events[first].time)) continue
    count = size
    first = left
    last = i
  }
  if (!count) return
  const [what, measure] = outcomes[type], start = clock(events[first].time), end = clock(events[last].time)
  const bySide = new Map()
  for (let i = first; i <= last; i++) {
    if (!matches(events[i])) continue
    const key = side(events[i].victim)
    bySide.set(key, (bySide.get(key) || 0) + 1)
  }
  const title = count === 1 ? `${what}记录` : `一分钟内，${what} ${count} ${measure}`
  const split = [...bySide].map(([team,n]) => `${team}${what} ${n} ${measure}`).join('，')
  const detail = `${start === end ? start : `${start} 至 ${end}`}，${split}。`
  return {peak:{title,detail}, time:events[first].time, trend:knownSides && phases(halves, midpoint, what, measure)}
}

function overview(report) {
  const personnel = (!report.observation && rhythm(report,'down')) || rhythm(report,'death') || rhythm(report,'recovered')
  const vehicles = rhythm(report,'loss')
  const trend = personnel?.trend || vehicles?.trend
  const cards = trend ? [trend] : []
  for (const group of [personnel,vehicles].filter(Boolean).sort((a,b) => a.time - b.time)) cards.push(group.peak)
  if (cards.length) {
    if (report.observation) cards[0].title = `本机观测 · ${cards[0].title}`
    else if (!report.complete) cards[0].title = `未见结算 · ${cards[0].title}`
  }
  return cards
}

const actions = {
  hull:n => `击毁载具 ${n} 辆`, down:n => `击倒 ${n} 次`, aid:n => `救起 ${n} 人次`,
  recovered:n => `恢复 ${n} 次`, downed:n => `被击倒 ${n} 次`, death:n => `阵亡 ${n} 次`, loss:n => `损失载具 ${n} 辆`
}
const verbs = {hull:'击毁了', down:'击倒了', aid:'救起了'}

function record(p, actor, action, e) {
  if (!p) return
  p.counts[action] = (p.counts[action] || 0) + 1
  if (action === 'down' && e.linked) p.linked++
  // A soldier can change roles. Do not credit the last role with earlier actions.
  const key = `${action}:${actor.unit}:${actor.kind}`
  let entry = p.units.get(key)
  if (!entry) {
    entry = {actor,action,count:0}
    p.units.set(key,entry)
  }
  entry.count++
  if (!e.untimed) {
    entry.first ??= e
    entry.last = e
  }
}

function portrait({team,force,counts,linked,units}, observation) {
  const scope = observation ? '本机观测' : '这支部队的记录'
  if (!units.size) return {team,force,title:'暂无交战记录',detail:`${scope}中没有可归到该席位的交战或救援事件。`}
  let best
  for (const u of units.values()) {
    // Prefer a confirmed contribution to being on the receiving end.
    if (best && !verbs[u.action] && verbs[best.action]) continue
    if (!best || (verbs[u.action] && !verbs[best.action]) || u.count > best.count ||
        (u.count === best.count && u.first && !best.first)) best = u
  }
  const {actor,action,count,first,last} = best
  const title = action === 'loss' ? `损失了${label(actor)}` : `${label(actor)} · ${actions[action](count)}`
  const totals = []
  for (const [key, describe] of Object.entries(actions)) {
    if (!counts[key]) continue
    let text = describe(counts[key])
    if (key === 'down' && linked) text += `（其中 ${linked} 次有关联的后续阵亡记录）`
    totals.push(text)
  }
  function moment(e) {
    const at = clock(e.time)
    if (verbs[action]) return `${at} ${verbs[action]}${side(e.victim)}的${label(e.victim)}`
    if (action === 'downed' || action === 'loss') {
      const verb = action === 'downed' ? '击倒' : '击毁'
      if (e.source) return `${at} 被${side(e.source)}的${label(e.source)}${verb}`
      return `${at} ${action === 'downed' ? '倒地' : '损失'}，来源不明`
    }
    return `${at} ${action === 'death' ? '阵亡' : '恢复'}`
  }
  const story = !first ? '这项记录没有可靠时间' : first === last ? moment(first) : `${moment(first)}，${moment(last)}`
  return {team,force,title,detail:`${story}。${scope}：${totals.join('，')}。`}
}

export function battleBrief(report, humanSeats) {
  const people = new Map()
  for (const key of humanSeats ?? []) {
    const [team,force] = key.split(':').map(Number)
    people.set(key,{team,force,counts:{},linked:0,units:new Map()})
  }
  const seat = a => people.get(`${a.team}:${a.force}`)
  if (people.size) for (const e of report.events) {
    if (!report.observation && e.source && (e.type === 'down' || e.type === 'hull')) record(seat(e.source), e.source, e.type, e)
    if (e.type === 'recovered' && e.helper && e.rescueBasis === 'explicit') record(seat(e.helper), e.helper, 'aid', e)
    record(seat(e.victim), e.victim, e.type === 'down' ? 'downed' : outcome(e), e)
  }
  const players = [...people.values()].sort((a,b) => a.team - b.team || a.force - b.force).map(p => portrait(p, report.observation))
  return {overview:overview(report),players}
}
