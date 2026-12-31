const sides = ['蓝方','红方']
const seat = a => `${a.team}:${a.force}`
const second = e => Math.floor(Math.round(e.time * 1000) / 1000)
const ally = a => `${a.name}（${sides[a.team]} ${a.force + 1} 号位）的${a.kind} #${a.unit}`
const opponent = a => `${a.name} 的${a.kind} #${a.unit}`
const verb = e => e.type === 'hull' ? '击毁' : '击倒'
function clock(e) {
  const t = second(e)
  return [Math.floor(t / 60),t % 60].map(n => String(n).padStart(2,'0')).join(':')
}

// The ledger normally supplies an ordered, timed timeline. Do not sort it in
// place: the evidence buttons and other columns refer to those same events.
function timeline(events) {
  const timed = e => !e.untimed && Number.isFinite(e.time) && e.time >= 0
  if (events.some((e,i) => !timed(e) || (i && events[i-1].time > e.time))) {
    return events.filter(timed).sort((a,b) => a.time - b.time)
  }
  return events
}

export function jointStories(report, humanSeats) {
  if (report.observation || humanSeats.size < 2) return []
  const rows = timeline(report.events), bodies = new Map(), names = new Map(), stories = []
  function remember(a) {
    if (!a || !Number.isInteger(a.unit) || a.unit < 0) return
    const key = seat(a)
    // A serial crossing owners cannot connect the two histories. Likewise,
    // do not attach either nickname to a seat whose occupant changed.
    if (!sides[a.team] || !Number.isInteger(a.force) || a.force < 0 || !a.name || a.name === '归属未知') {
      bodies.set(a.unit,null)
      return
    }
    if (!names.has(key)) names.set(key,a.name)
    else if (names.get(key) !== a.name) names.set(key,null)
    if (!bodies.has(a.unit)) bodies.set(a.unit,{key})
    else if (bodies.get(a.unit)?.key !== key) bodies.set(a.unit,null)
  }
  for (const e of rows) {
    remember(e.victim)
    if (e.type === 'down' || e.type === 'hull') remember(e.source)
    if (e.type === 'recovered' && e.rescueBasis === 'explicit') remember(e.helper)
  }
  for (const u of bodies.values()) if (u) u.human = humanSeats.has(u.key) && Boolean(names.get(u.key))

  function rescue(e) {
    const {helper,victim} = e
    const title = `谁救起了 #${victim.unit}？是 ${helper.force + 1} 号位的${helper.kind}`
    const body = `${clock(e)}，${ally(helper)}救起了${ally(victim)}。`
    const story = {type:'rescue',title,body,score:84,focus:victim,events:[e]}
    stories.push(story)
    return story
  }
  function strikeAfterRescue(story, e) {
    if (e.time - story.events[0].time > 120) return
    story.title = `#${e.source.unit} 获救后，${verb(e)}了${e.victim.kind}`
    story.body += `${clock(e)}，#${e.source.unit} ${verb(e)}了${opponent(e.victim)}。`
    story.score = 98
    story.events.push(e)
  }
  function answer(hit, reply) {
    if (!hit || reply.time - hit.time > 120 || hit.source.kind !== reply.victim.kind) return
    const title = `${verb(hit)} #${hit.victim.unit} 的${hit.source.kind}，这回被 ${reply.source.force + 1} 号位${verb(reply)}了`
    const body = `${clock(hit)}，${opponent(hit.source)}${verb(hit)}了${ally(hit.victim)}。${clock(reply)}，${ally(reply.source)}${verb(reply)}的正是 #${hit.source.unit}。`
    const score = 72 + (reply.type === 'hull' ? 12 : 0) + (hit.type === 'hull' ? 6 : 0) + (reply.time - hit.time <= 15 ? 8 : 0)
    stories.push({type:'answer',title,body,score,focus:reply.source,events:[hit,reply]})
  }
  function relay(hit, up, next) {
    if (hit.source.force === next.source.force || next.time - hit.time > 180) return
    const gap = next.time - up.time
    const elapsed = gap < 1 ? '不到 1 秒' : `约 ${Math.round(gap)} 秒`
    const title = `#${up.victim.unit} 站起来${elapsed}，又倒了，这次换了个对手`
    const body = `${clock(hit)}，${ally(hit.source)}击倒了${opponent(hit.victim)}。${clock(up)}，#${up.victim.unit} 恢复。到了 ${clock(next)}，击倒他的换成了${ally(next.source)}。`
    stories.push({type:'relay',title,body,score:gap <= 10 ? 93 : 81,focus:hit.source,events:[hit,up,next]})
  }

  // Process each displayed second together. If a participant also went down,
  // recovered or died this second, the row order cannot prove a response.
  function active(a, tick) {
    const u = a && bodies.get(a.unit)
    if (u && !u.ended && !u.down && u.changed !== tick) return u
  }
  for (let i = 0, j; i < rows.length; i = j) {
    const tick = second(rows[i])
    for (j = i; j < rows.length && second(rows[j]) === tick; j++) {
      const u = bodies.get(rows[j].victim.unit)
      if (!u) continue
      u.ambiguous = u.changed === tick
      u.changed = tick
    }
    for (let k = i; k < j; k++) {
      const e = rows[k], to = bodies.get(e.victim.unit)
      if (!to || to.ended) continue
      const terminal = e.type === 'death' || e.type === 'loss' || e.type === 'hull'
      const from = (e.type === 'down' || e.type === 'hull') && e.source?.team !== e.victim.team && active(e.source,tick)
      const clean = !to.ambiguous && !to.down && from
      if (clean) {
        if (from.rescue) {
          strikeAfterRescue(from.rescue,e)
          from.rescue = null
        }
        if (from.human) {
          const prior = to.last?.victim.force === e.source.force ? to.other : to.last
          answer(prior,e)
          if (to.first && e.type === 'down') relay(to.first,to.up,e)
        }
        // Two distinct recent victim seats suffice: one may be the very
        // commander whose unit later hits back, and cannot be their own ally.
        if (to.human) {
          if (from.last?.victim.force !== e.victim.force) from.other = from.last
          from.last = e
        }
      }
      to.last = to.other = to.first = to.rescue = null
      if (terminal) to.ended = true
      else if (e.type === 'recovered' && !to.ambiguous) {
        to.first = to.wound
        to.up = e
        to.down = false
        if (to.human && e.rescueBasis === 'explicit' && active(e.helper,tick)?.human &&
            e.helper.team === e.victim.team && e.helper.force !== e.victim.force) to.rescue = rescue(e)
      } else to.down = true
      // A second down, even an unattributed one, makes the recovery ambiguous.
      to.wound = clean && from.human && e.type === 'down' && !e.linked ? e : null
    }
  }
  return stories
}
