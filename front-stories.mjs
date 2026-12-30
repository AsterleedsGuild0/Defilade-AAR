const sides = ['蓝方','红方']
const seat = a => `${a.team}:${a.force}`
const second = e => Math.floor(Math.round(e.time * 1000) / 1000)
const support = new Set(['搬运兵','医疗后送兵','军医','观察手','坦克乘员','迫击炮二号手'])
const smallArms = new Set(['步枪兵','机枪手','神射手','支援兵','狙击手'])

function span(first, last) {
  if (second(first) === second(last)) return '同一秒'
  return `约 ${Math.max(1, Math.round(last.time - first.time))} 秒`
}

// Keep both boundaries and leave room for a loss, even for a long salvo.
function samples(rows, left, right, end) {
  const n = Math.min(right - left, end ? 6 : 7), picked = [rows[left]]
  for (let i = 1; i <= n; i++) picked.push(rows[left + Math.round((right - left) * i / n)])
  if (end) picked.push(end)
  return picked
}

// Slide over credited downs, not deaths or repeated sightings. Repeated targets
// count towards the seat's down total but cannot qualify a raid on their own.
function raidWindow(rows, end, key) {
  const counts = new Map()
  let left = 0, best
  for (let right = 0; right < rows.length; right++) {
    const last = rows[right], id = key(last.victim)
    counts.set(id, (counts.get(id) || 0) + 1)
    while (last.time - rows[left].time > 180) {
      const old = key(rows[left++].victim)
      if (counts.get(old) === 1) counts.delete(old)
      else counts.set(old, counts.get(old) - 1)
    }
    const distinct = counts.size
    if (distinct < 5) continue
    const loss = right === rows.length - 1 ? end : null
    const elapsed = last.time - rows[left].time
    const weight = distinct + (loss && loss.time - last.time <= 60 ? 2 : 0) - elapsed / 181
    if (!best || weight > best.weight) best = {left,right,distinct,loss,weight}
  }
  return best
}

// Only a resolved roster name identifies a player. Duplicate nicknames are fine:
// the seat, never the display text, distinguishes the two participants.
function named(a, player) {
  const side = sides[a.team]
  return side && player && a.name && a.name !== '归属未知' && a.name !== `${side} AI ${a.force + 1}` &&
    a.name !== `${side} ${a.force + 1} 号位`
}

export function frontStories(report, helpers) {
  const {key, label, clock, isVehicle} = helpers
  const {events, duration, complete} = report
  const players = new Map(report.players.map(p => [seat(p), p]))
  const units = new Map(), stories = []
  const hasEnd = complete && Number.isFinite(duration) && duration > 0
  function remember(a) {
    const id = a && key(a)
    if (!id) return
    const slot = seat(a), player = players.get(slot)
    if (player && player.name !== a.name) players.delete(slot)
    let u = units.get(id)
    if (!u) {
      u = {vehicle:isVehicle(a), hits:[], downs:[]}
      units.set(id, u)
    } else if (u.vehicle !== isVehicle(a)) u.conflict = true
    return u
  }
  // A soldier may change jobs. A wreck and a soldier with the same identifiers
  // cannot supply one another's history. Never extend a life past a terminal tick.
  for (const e of events) {
    remember(e.source)
    const u = remember(e.victim)
    if (!u || u.end) continue
    if (u.vehicle !== (e.type === 'hull' || e.type === 'loss')) u.conflict = true
    if (e.type === 'death' || e.type === 'loss' || e.type === 'hull') u.end = e
    u.prior = u.before
    u.before = u.last
    u.last = e
  }
  function active(a, e) {
    const u = a && units.get(key(a))
    if (u && !u.conflict && (!u.end || second(e) <= second(u.end))) return u
  }
  function add(type, title, body, score, focus, nodes) {
    const evidence = [...new Set(nodes)].sort((a,b) => a.time - b.time)
    stories.push({type,title,body,score:Math.min(100, Math.round(score)),focus,events:evidence})
  }
  function ending(last, end) {
    if (!end) return ''
    const when = second(last) === second(end) ? '同一秒' : clock(end.time)
    return `${when}，#${end.victim.unit} ${end.type === 'death' ? '阵亡' : '也记入了载具损失'}。`
  }

  // Each contact has a direct edge to this exact unit. Keep at most three
  // distinct allied seats; at least one of them must have hit the focus.
  function contact(u, e, other, incoming) {
    if (!named(other, players.get(seat(other)))) return
    const recent = u.contacts ??= new Map()
    recent.delete(other.force)
    recent.set(other.force, {e, other, incoming})
    for (const [force, c] of recent) {
      if (recent.size > 3 || e.time - c.e.time > 180) recent.delete(force)
      else break
    }
    if (recent.size < 2) return
    let hit = false, counter = false
    for (const c of recent.values()) {
      if (c.incoming) hit = true
      else counter = true
    }
    if (!hit) return
    const elapsed = e.time - recent.values().next().value.e.time
    const score = 55 + 8 * recent.size + (counter ? 10 : 0) - elapsed / 15
    if (!u.cross || score > u.cross.score) u.cross = {nodes:[...recent.values()], score, focus:incoming ? e.victim : e.source}
  }
  for (const e of events) {
    if (e.type !== 'down' && e.type !== 'hull') continue
    const from = active(e.source, e), to = active(e.victim, e)
    if (!from || !to || e.source.team === e.victim.team || !sides[e.source.team] || !sides[e.victim.team]) continue
    from.hits.push(e)
    if (e.type === 'down') from.downs.push(e)
    contact(from, e, e.victim, false)
    contact(to, e, e.source, true)
  }

  function raid(u) {
    const rows = u.downs
    if (rows.length < 5) return
    const best = raidWindow(rows, u.end, key)
    if (!best) return
    const {left,right,distinct,loss} = best, first = rows[left], last = rows[right], a = first.source
    const count = right - left + 1, total = players.get(seat(a))?.downs
    const share = total >= count ? count / total : 0
    const jobs = new Map(), seen = new Set()
    for (let i = left; i <= right; i++) {
      const target = rows[i].victim, id = key(target)
      if (seen.has(id)) continue
      seen.add(id)
      if (target.kind !== '未知兵种') jobs.set(target.kind, (jobs.get(target.kind) || 0) + 1)
    }
    const common = [...jobs].filter(([,n]) => n >= 2).sort((a,b) => b[1] - a[1]).slice(0,3)
    const mix = common.length ? `其中有${common.map(([kind,n]) => ` ${n} 名${kind}`).join('、')}。` : ''
    const fraction = share >= 0.01 ? `这个席位记录的 ${total} 次击倒里，光这一段就占了约 ${Math.round(share * 100)}%。` : ''
    const title = `${span(first,last)}，${distinct} 个不同目标${loss && second(last) === second(loss) ? '，同秒折损' : ''}`
    const bonus = !loss ? 0 : second(last) === second(loss) ? 16 : loss.time - last.time <= 60 ? 10 : 4
    const body = `${clock(first.time)} 至 ${clock(last.time)}，${label(a)} 击倒了 ${distinct} 名不同的敌兵，共 ${count} 人次。${mix}${fraction}${ending(last,loss)}`
    add('raid', title, body, 41 + Math.min(32, distinct * 1.5) + share * 28 + bonus, a, samples(rows,left,right,loss))
  }

  function oddity(u) {
    const roles = new Map()
    for (const e of u.hits) {
      const job = e.source.kind
      if (!support.has(job) && !(e.type === 'hull' && smallArms.has(job))) continue
      if (!roles.has(job)) roles.set(job, {rows:[], hulls:0})
      const r = roles.get(job)
      r.rows.push(e)
      if (e.type === 'hull') r.hulls++
    }
    let best
    for (const r of roles.values()) {
      const value = r.rows.length + 5 * r.hulls
      if (!best || value > best.value) best = {...r, value}
    }
    if (!best) return
    const {rows,hulls,value} = best, first = rows[0], last = rows.at(-1), a = first.source
    const rare = hulls ? rows.find(e => e.type === 'hull') : last
    const title = hulls ? `${a.kind}对上了${rare.victim.kind}` : `${a.kind}也有 ${rows.length} 次击倒`
    const detail = `${clock(rare.time)}，${label(rare.source)} ${hulls ? '击毁' : '击倒'}了${label(rare.victim)}。`
    const count = hulls ? `${hulls} 次击毁` : `${rows.length} 次击倒`
    const sum = (hulls || rows.length) > 1 ? `从 ${clock(first.time)} 到 ${clock(last.time)}，只算 #${a.unit} 当${a.kind}时，就有 ${count}。` : ''
    const evidence = rows.length <= 8 ? rows : [first,rare,last]
    add('oddity', title, detail + sum, 42 + Math.min(45, value * 5), rare.source, evidence)
  }

  function opposition(u) {
    const rows = u.hits, hulls = rows.length - u.downs.length
    if (rows.length < 2 || (hulls < 2 && rows.length < (u.vehicle ? 8 : 5))) return
    const first = rows[0], last = rows.at(-1), a = first.source, side = sides[a.team]
    const targets = new Set(), seats = new Set()
    for (const e of rows) {
      targets.add(key(e.victim))
      seats.add(seat(e.victim))
    }
    if (targets.size < (hulls >= 2 ? 2 : u.vehicle ? 8 : 5)) return
    const title = `${side}的${a.kind}，对上了 ${targets.size} 个目标`
    const results = [u.downs.length && `${u.downs.length} 次击倒`, hulls && `${hulls} 次击毁`].filter(Boolean).join('、')
    const body = `${clock(first.time)} 至 ${clock(last.time)}，${label(a)} 对${sides[first.victim.team]} ${seats.size} 个席位的单位打出了 ${results}。${clock(last.time)} 记下的对手是${label(last.victim)}。${ending(last,u.end)}`
    add('opposition', title, body, 44 + Math.min(33,targets.size * 2 + hulls * 4) + Math.min(10,seats.size * 2) + (u.end ? 6 : 0), a, samples(rows,0,rows.length - 1,u.end))
  }

  function crossing({nodes,score,focus}) {
    const lines = nodes.map(({e,other,incoming}) => {
      const who = `${label(other)}（${other.force + 1} 号位）`, verb = e.type === 'down' ? '击倒' : '击毁'
      return `${clock(e.time)}，${who}${incoming ? `${verb} #${focus.unit}` : `被 #${focus.unit} ${verb}`}`
    })
    const title = `${nodes.length} 个席位都碰上了 #${focus.unit}`
    const body = `${label(focus)} 和${sides[nodes[0].other.team]}的 ${nodes.length} 位队友都有交手：${lines.join('；')}。`
    add('crossing', title, body, score, focus, nodes.map(c => c.e))
  }

  const late = e => e && e.time <= duration && duration - e.time <= 60
  function remaining(e) {
    const seconds = duration - e.time
    if (seconds === 0) return '终场同秒'
    return seconds < 1 ? '终场前不足 1 秒' : `终场前约 ${Math.round(seconds)} 秒`
  }
  // Match reciprocal encounters first, then single direct encounters. An
  // unrelated later shooter must not displace the pair or inherit the death.
  function pairEndings() {
    const pairs = new Map()
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i]
      if (duration - e.time > 300) break
      if (e.type !== 'down' || !e.source || e.source.team === e.victim.team) continue
      const from = active(e.source,e), to = active(e.victim,e)
      if (!from || !to || !late(from.last) || !late(to.last)) continue
      const [up, dead] = from.last.type === 'recovered' ? [from,to] : [to,from]
      if (up.last.type !== 'recovered' || up.before?.type !== 'down' || dead.last.type !== 'death') continue
      if (second(e) >= Math.min(second(up.last),second(dead.last))) continue
      const id = `${key(up.last.victim)}/${key(dead.last.victim)}`
      const pair = pairs.get(id)
      if (!pair) pairs.set(id,{up,dead,hit:e})
      else if (!pair.reverse && pair.hit.source.team !== e.source.team) pair.reverse = e
    }
    for (const mutual of [true,false]) for (const {up,dead,hit,reverse} of pairs.values()) {
      if (up.paired || dead.paired || mutual !== Boolean(reverse)) continue
      const a = up.last.victim, b = dead.last.victim
      const nodes = [hit,up.before,up.last,dead.last]
      let body = `${clock(hit.time)}，${label(hit.source)} 击倒了${label(hit.victim)}。`
      if (reverse) {
        nodes.push(reverse)
        body = `${clock(reverse.time)}，${label(reverse.source)} 击倒了${label(reverse.victim)}；`
        const rise = up.prior
        if (key(reverse.victim) === key(a) && rise?.type === 'recovered' && second(rise) > second(reverse) && second(rise) < second(hit)) {
          nodes.push(rise)
          body += `${clock(rise.time)}，#${a.unit} 恢复。`
        }
        body += `${clock(hit.time)}，#${hit.source.unit} 也击倒了 #${hit.victim.unit}。`
      }
      if (dead.before?.type === 'down' && dead.before.time > hit.time) {
        if (dead.prior?.type === 'recovered' && dead.prior.time > hit.time) {
          nodes.push(dead.prior)
          body += `${clock(dead.prior.time)}，#${b.unit} 恢复。`
        }
        nodes.push(dead.before)
        const by = dead.before.source ? `被${label(dead.before.source)}击倒` : '被击倒，这次来源未知'
        body += `${clock(dead.before.time)}，#${b.unit} ${by}。`
      }
      body += `#${a.unit} 在${remaining(up.last)}恢复，#${b.unit} 在${remaining(dead.last)}阵亡。`
      add('finale', '一人起身，一人阵亡', body, mutual ? 99 : 88, a, nodes)
      up.paired = dead.paired = true
    }
  }
  function finale(u) {
    const end = u.last
    if (u.paired || !late(end) || end.type === 'down') return
    const rose = end.type === 'recovered'
    if (rose && u.before?.type !== 'down') return
    const a = end.victim, result = rose ? '恢复' : u.vehicle ? '载具损失' : '阵亡'
    const hit = !rose && u.hits.at(-1)
    const setup = hit || (u.before?.type === 'down' ? u.before : null)
    if (!setup || (!rose && u.hits.length < 2 && duration - end.time > 10 && setup.type !== 'hull')) return
    const action = hit ? `${label(hit.source)} ${hit.type === 'hull' ? '击毁' : '击倒'}了${label(hit.victim)}` : `${label(setup.victim)} 被击倒`
    const body = `${clock(setup.time)}，${action}。${remaining(end)}，#${a.unit} 的记录是${result}。`
    add('finale', `${remaining(end)}的${result}`, body, 60 + (60 - duration + end.time) / 3 + Math.min(u.hits.length,8), a, [setup,end])
  }
  if (hasEnd) pairEndings()

  for (const u of units.values()) {
    if (u.conflict) continue
    const start = stories.length
    if (hasEnd) finale(u)
    if (u.cross) crossing(u.cross)
    if (!u.hits.length) continue
    raid(u)
    // Leave room for different protagonists before retelling the same hits
    // from the perspective of the job or the opposing side.
    const limit = start + (u.paired ? 2 : 3)
    if (!u.vehicle && stories.length < limit) oddity(u)
    if (stories.length < limit) opposition(u)
  }
  return stories
}
