import {incidentLog} from './incidents.mjs'
import {lifeStories} from './life-stories.mjs'
import {frontStories} from './front-stories.mjs'
import {jointStories} from './joint-stories.mjs'
import {battleBrief} from './brief.mjs'
import {reconcileNative} from './native-evidence.mjs'

// Indices follow the replay header's classes and hulls, not military record roles.
const soldiers = [
  '步枪兵','机枪手','神射手','军医','支援兵','火箭筒手','无人机操作员','迫击炮一号手','迫击炮二号手',
  '医疗后送兵','工兵','坦克乘员','搬运兵','单兵防空导弹手','反坦克导弹射手','反坦克导弹副手','狙击手','观察手'
]
const vehicles = [
  '坦克','多用途车','卡车','冰雹火箭炮','武装皮卡','M119 榴弹炮','雌鹿直升机','2A7V 坦克',
  'BMP-3 步兵战车','M2A3 步兵战车','弹药车','雷达车','T-90 坦克','防空车','架桥坦克','AH-64 直升机',
  'UH-60 直升机','多用途车','TOS-1A 火箭炮','M1130 指挥车','BTR-80 装甲车','防雷车','防雷车',
  '四驱车','挖掘机','无人地面车','飞毛腿导弹车','T-72 坦克','喀秋莎火箭炮','T-90M 坦克','M1A2 坦克','KA-52 直升机'
]

const vehicleKinds = new Set([...vehicles, '未知载具'])
const storyHelpers = {
  isVehicle: a => vehicleKinds.has(a.kind),
  key: a => a?.team >= 0 && a.force >= 0 && a.unit >= 0 ? `${a.team}:${a.force}:${a.unit}` : '',
  label: a => `${a.name} 的${a.kind} #${a.unit}`,
  clock(t) {
    // Match the millisecond precision of the evidence log at tick boundaries.
    const seconds = Math.floor(Math.round(t * 1000) / 1000)
    return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':')
  }
}

// Let different protagonists and columns lead the edition. Within a column
// prefer one entry per commander before filling spare slots by score.
function storyDesk(report, endTime, humanSeats) {
  if (report.observation) return []
  const events = report.events.some(e => e.untimed) ? report.events.filter(e => !e.untimed) : report.events
  const timed = {...report, events, complete:report.complete && endTime === report.duration}
  const pool = lifeStories(timed, storyHelpers).concat(frontStories(timed, storyHelpers), jointStories(timed, humanSeats))
  pool.sort((a,b) => b.score - a.score)
  const columns = new Map(), leads = [], rest = [], featured = new Set()
  for (const story of pool) {
    const {type,focus} = story
    if (!columns.has(type)) columns.set(type, {cast:new Set(), seats:new Set(), reserve:[]})
    const column = columns.get(type), unit = storyHelpers.key(focus), player = seat(focus.team,focus.force)
    if (column.seats.size >= 6 || column.cast.has(unit)) continue
    column.cast.add(unit)
    if (column.seats.has(player)) {
      if (column.reserve.length < 5) column.reserve.push(story)
      continue
    }
    column.seats.add(player)
    if (!column.hasLead && !featured.has(unit)) {
      column.hasLead = true
      leads.push(story)
      featured.add(unit)
    } else rest.push(story)
  }
  for (const {seats,reserve} of columns.values()) rest.push(...reserve.slice(0,6 - seats.size))
  return leads.concat(rest.sort((a,b) => b.score - a.score))
}

const id = n => Number.isInteger(n) && n >= 0 && n <= 2147483647 ? n : -1
const seat = (team, force) => `${team}:${force}`
const ref = r => id(r?.epoch) >= 0 && id(r.index) >= 0 ? `${r.epoch}:${r.index}` : null
const counters = () => ({downs:0, linked:0, hulls:0, deaths:0, losses:0, recovered:0})

// Window clocks and player ordinals are local to that process. Only an unambiguous
// force can receive a nickname; a changed occupant cannot be dated on the host.
function namesBySeat(rows, rosterRows, sides) {
  let stable
  for (const row of rosterRows.length ? rosterRows : rows) {
    if (row?.event !== 'roster' || row.available === false) continue
    if (row.seat_conflict || !Array.isArray(row.players)) return new Map()
    const snapshot = new Map(), occupants = new Map()
    for (const p of row.players) {
      const team = id(p?.team), force = id(p?.force)
      if (team < 0 || force < 0) continue
      if (p.local && row.local_seat?.length === 2 && (row.local_seat[0] !== team || row.local_seat[1] !== force)) return new Map()
      const side = row.sides?.[team], key = seat(team, force)
      const count = sides?.[team]?.forces ?? side?.forces ?? row.session_forces?.[team]
      const shared = count != null && (force >= count || count <= 1 ||
        (side && side.forces !== count) || (row.session_forces && row.session_forces[team] !== count))
      const name = typeof p.nickname === 'string' ? p.nickname.trim() : ''
      const duplicate = id(p.player) >= 0 && occupants.has(p.player)
      if (duplicate) snapshot.set(occupants.get(p.player), null)
      else if (id(p.player) >= 0) occupants.set(p.player, key)
      if (duplicate || shared || !name || sides?.[team]?.ai_slots?.includes(force) || side?.ai_slots?.includes(force) || snapshot.has(key)) snapshot.set(key, null)
      else snapshot.set(key, {team, force, name, count, player:p.player, seat:p.seat})
    }
    // A player ordinal is meaningful only within this one roster stream.
    stable ??= snapshot
    for (const [key, old] of stable) {
      const now = snapshot.get(key)
      if (!now || old.name !== now.name || old.player !== now.player || old.seat !== now.seat || old.count !== now.count) stable.delete(key)
    }
    if (!stable.size) return stable
  }
  const names = new Map()
  if (!stable) return names
  // Headless hosts know occupancy even without the lobby. A force must have
  // just one occupant in every snapshot that supplies this independent check.
  for (const row of rows) {
    if (row?.event !== 'occupancy' && row?.event !== 'roster' && row?.event !== 'begin') continue
    for (const [key, {team, force, count}] of stable) {
      const side = row.sides?.[team], slots = side?.player_slots
      if (side?.ai_slots?.includes(force) || (Array.isArray(slots) && ((count != null && side.forces !== count) ||
          !slots.includes(force) || slots.indexOf(force) !== slots.lastIndexOf(force)))) stable.delete(key)
    }
  }
  for (const [key, p] of stable) names.set(key, p.name)
  return names
}

function owner(team, force, ai, names) {
  if (team < 0 || force < 0) return '归属未知'
  const side = ['蓝方','红方'][team] ?? `阵营 ${team + 1}`
  if (ai) return `${side} AI ${force + 1}`
  return names.get(seat(team, force)) || `${side} ${force + 1} 号位`
}

function confirmed(r, source, victim) {
  if (r.attribution !== 'native' || !source || !victim || source.team === victim.team || source.unit === victim.unit) return false
  for (const a of [source, victim]) if (a.unit < 0 || a.team < 0 || a.force < 0) return false
  if (r.source_team != null && r.source_team !== source.team) return false
  if (r.victim_team != null && r.victim_team !== victim.team) return false
  if (r.source_record != null && (id(r.source_record) < 0 || r.source_record === r.victim_record)) return false
  return true
}

function sameUnit(a, b) {
  return a.unit === b.unit && a.team === b.team && a.force === b.force
}

// Resolve by unit first. If the capture attributed different native entries
// to one wreck, no attacker can be confirmed. For entries without a unit,
// reconcile only the counts, never infer a kill or unit from timing.
function hullEvidence(rows) {
  const claims = new Set(), contested = new Set(), overlap = new Set()
  const refs = new Set(), groups = new Map(), unresolved = []
  for (const r of rows) {
    if (r?.event === 'end') break
    if (r?.event !== 'aar_hull') continue
    const key = ref(r)
    if (key && refs.has(key)) continue
    if (key) refs.add(key)
    const unit = id(r.victim?.unit)
    if (unit >= 0) {
      if (claims.has(unit)) contested.add(unit)
      claims.add(unit)
      continue
    }
    const team = id(r.victim_team), kind = id(r.victim_kind)
    const time = Number.isFinite(r.native_time) ? r.native_time : r.sim_time
    if (team < 0 || kind < 0 || !Number.isFinite(time)) continue
    const group = `${team}:${kind}`
    if (!groups.has(group)) groups.set(group, {native:[], observed:[]})
    groups.get(group).native.push({row:r, time})
    unresolved.push(r)
  }
  if (groups.size) {
    const seen = new Set()
    for (const r of rows) {
      if (r?.event === 'end') break
      if (r?.event !== 'vehicle_loss' || !Number.isFinite(r.sim_time)) continue
      const unit = id(r.victim?.unit ?? r.unit)
      if (unit < 0 || claims.has(unit) || seen.has(unit)) continue
      seen.add(unit)
      groups.get(`${id(r.victim?.team)}:${id(r.victim?.kind)}`)?.observed.push(r.sim_time)
    }
    // Allow one second of polling skew. A sorted one-to-one sweep keeps the
    // observed victims plus only excess native losses, including same-tick ties.
    for (const {native, observed} of groups.values()) {
      if (!observed.length) continue
      observed.sort((a,b) => a - b)
      native.sort((a,b) => a.time - b.time)
      let i = 0
      for (const {row, time} of native) {
        while (observed[i] < time - 1) i++
        if (observed[i] <= time + 1) {
          overlap.add(row)
          i++
        }
      }
    }
  }
  return {claims, contested, overlap, unresolved, direct:new Map()}
}

// Work only from the deduplicated, adjudicated timeline. A side can have a
// cluster of losses even when neither the shooters nor the seats are known.
function highlights(events, coverage) {
  const seconds = 30
  function peak(type, minimum, available) {
    if (available < minimum) return
    const groups = new Map()
    let best, offset, count = 0, span
    for (const e of events) {
      if (e.untimed) continue
      let key
      if (type === 'loss') {
        if ((e.type !== 'hull' && e.type !== 'loss') || e.victim.team < 0) continue
        key = e.victim.team
      } else {
        if (e.type !== type || !e.source) continue
        key = `${e.source.team}:${e.source.force}:${e.source.unit}`
      }
      if (!groups.has(key)) groups.set(key, {rows:[], left:0})
      const group = groups.get(key), rows = group.rows
      rows.push(e)
      while (e.time - rows[group.left].time > seconds) group.left++
      const size = rows.length - group.left, elapsed = e.time - rows[group.left].time
      if (size < minimum || size < count || (size === count && elapsed >= span)) continue
      best = rows
      offset = group.left
      count = size
      span = elapsed
    }
    if (best) return {type, seconds, events:best.slice(offset, offset + count)}
  }
  return [peak('down', 3, coverage.downKnown), peak('hull', 2, coverage.hullKnown),
    peak('loss', 2, coverage.hull)].filter(Boolean)
}

// A military record follows a person, not a body, vehicle, or force. Keep
// observations separate from scoring: only the adjudicated events below count.
function serviceBook(rows, start, actor) {
  const people = new Map(), profiles = [], snapshots = new Map(), wrecks = new Map()
  const books = new Map(), sides = new Map()
  function noteSide(epoch, team, record) {
    if (id(team)<0 || id(record)<0) return
    const key = `${epoch}:${record}`
    sides.set(key, sides.has(key) && sides.get(key)!==team ? null : team)
  }
  let current = -1
  for (const r of rows) {
    if (r?.event === 'end') break
    if (r?.event === 'book' && id(r.epoch) >= 0) books.set(r.sim_time, r.epoch)
    if (current < 0 && id(r?.epoch) >= 0 &&
        (r.event === 'book' || r.event === 'unit' || r.event === 'aar_down' || r.event === 'aar_hull' || r.event === 'veteran')) current = r.epoch
  }
  const body = (epoch, a) => `${epoch}:${a.team}:${a.unit}`
  function person(epoch, team, record) {
    const key = `${epoch}:${team}:${record}`
    if (!people.has(key)) people.set(key, {epoch, team, record, service:[], changes:[], events:[],
      downs:0, hulls:0, linked:0, deaths:0, recovered:0})
    return people.get(key)
  }

  function serve(epoch, record, a, category, time) {
    const p = person(epoch, a.team, record)
    const last = p.service.at(-1)
    if (!last || !sameUnit(last, a) || last.kind !== a.kind || last.name !== a.name || last.category !== category) {
      p.service.push({...a, time, category})
    } else {
      // A native entry can precede the poll that first saw its actor.
      if (category === 'vehicle') last.through = Math.max(last.through ?? last.time, time)
      last.time = Math.min(last.time, time)
    }
    return p
  }

  // Two different bodies can claim one record in the same scan. Neither
  // establishes a transition or a unique occupant for that observation.
  const poll = new Map()
  let sampled
  function snapshot(epoch, record, a, category, time, crew) {
    const key = `${epoch}:${a.team}:${record}`
    if (poll.has(key)) {
      const prior = poll.get(key)
      if (!prior || !sameUnit(prior.a, a) || prior.category !== category || prior.a.kind !== a.kind) poll.set(key, null)
    } else poll.set(key, {epoch, record, a, category, time, crew})
  }
  function flush() {
    // Only members of one explicit, live vehicle snapshot can be co-riders.
    // Wait for the whole poll so duplicate or contested records cannot join.
    for (const s of poll.values()) if (s?.crew) s.crew.records.push(s.record)
    for (const s of poll.values()) {
      if (!s) continue
      const p = serve(s.epoch, s.record, s.a, s.category, s.time)
      if (s.crew?.records.length > 1) {
        const visit = p.service.at(-1)
        visit.crews ??= []
        visit.crews.push(s.crew)
      }
    }
    poll.clear()
  }
  function observe(r) {
    if (poll.size && sampled !== r.sim_time) flush()
    if (r.event === 'book' || (r.event === 'unit' && id(r.epoch) >= 0)) current = id(r.epoch)
    if (r.event === 'veteran') {
      if (id(r.epoch) >= 0 && id(r.record) >= 0) profiles.push(r)
      return
    }
    if (r.event !== 'unit') {
      noteSide(r.epoch ?? current, r.source_team ?? r.source?.team, r.source_record ?? r.source?.record)
      noteSide(r.epoch ?? current, r.victim_team ?? r.victim?.team, r.victim_record ?? r.victim?.record)
      return
    }
    if (id(r.team) < 0 || id(r.unit) < 0 || !Number.isFinite(r.sim_time)) return
    // Legacy collectors scanned units before emitting the book in the same poll.
    const epoch = r.epoch == null ? books.get(r.sim_time) ?? current : id(r.epoch)
    if (r.epoch != null && epoch < 0) return
    const vehicle = r.category === 'vehicle'
    if (vehicle ? !Array.isArray(r.crew_records) : r.category !== 'soldier' || id(r.record) < 0) return
    if (vehicle) for (const record of r.crew_records) noteSide(epoch, r.team, record)
    else noteSide(epoch, r.team, r.record)
    if (r.dead) return
    const a = actor(r), time = Math.max(0, r.sim_time - start)
    sampled = r.sim_time
    snapshots.set(body(epoch, a), r)
    if (vehicle) {
      const crew = r.crew_records.length > 1 ? {time, records:[]} : null
      for (const record of r.crew_records) if (id(record) >= 0) snapshot(epoch, record, a, r.category, time, crew)
    } else snapshot(epoch, r.record, a, r.category, time)
  }

  function participant(epoch, raw, a, record, time, allowVehicle) {
    if (!a || a.team < 0 || a.unit < 0 || !raw) return
    const vehicle = raw.category === 'vehicle'
    if (vehicle && (!allowVehicle || record == null)) return
    record ??= raw.record
    if (id(record) < 0 || (raw.record != null && raw.record !== record)) return
    if (poll.size && poll.get(`${epoch}:${a.team}:${record}`) === null) return
    const unit = snapshots.get(body(epoch, a))
    if (unit && (unit.category !== raw.category ||
        (vehicle ? !unit.crew_records.includes(record) : unit.record !== record))) return
    return serve(epoch, record, a, vehicle ? 'vehicle' : 'soldier', time)
  }

  function native(r, event) {
    if (r.epoch != null && id(r.epoch) < 0) return
    if (r.epoch != null) current = r.epoch
    const {source, victim, time, type} = event
    const from = participant(current, r.source, source, r.source_record, time, true)
    const to = type === 'down' && (r.victim_team == null || r.victim_team === victim.team)
      ? participant(current, r.victim, victim, r.victim_record, time, false) : undefined
    if (from) {
      from[type === 'down' ? 'downs' : 'hulls']++
      from.events.push({time, type, actor:source, other:victim, otherRecord:to?.record})
    }
    if (to) to.events.push({time, type:'downed', actor:victim, other:source, otherRecord:from?.record})
    return {from, to}
  }

  function casualty(r, event, down) {
    const {victim, time, type} = event
    if ((r.unit != null && r.unit !== victim.unit) || (r.epoch != null && id(r.epoch) < 0)) return
    const epoch = r.epoch ?? current
    if (event.nativeDeath) {
      const p = person(epoch, victim.team, event.nativeDeath.record)
      p.deaths++
      p.events.push({time, type, nativeDeath:true})
      return
    }
    if (event.nativeRescue) {
      const {record, recipient} = event.nativeRescue
      person(epoch, victim.team, record).events.push({time, type:'aid', otherRecord:recipient})
    }
    const to = participant(epoch, r.victim, victim, r.victim_record, time, false)
    if (!to) return
    const from = event.linked && down?.to === to ? down.from : undefined
    if (from) {
      from.linked++
      from.events.push({time, type:'linked', actor:event.source, other:victim, otherRecord:to.record})
    }
    to[type === 'death' ? 'deaths' : 'recovered']++
    const entry = {time, type, actor:victim, other:from ? event.source : null, otherRecord:from?.record}
    if (event.nativeRescue) entry.aidRecord = event.nativeRescue.record
    to.events.push(entry)
  }

  function loss(r, event) {
    const epoch = r.epoch == null ? current : id(r.epoch)
    if (event.victim.unit >= 0) wrecks.set(body(epoch, event.victim), event)
  }

  function readProfiles() {
    // A teamless observation is usable only if exactly one side owns this
    // number throughout this book, including observations later in the file.
    for (const r of profiles) if (id(r.team) >= 0) person(r.epoch, r.team, r.record)
    for (const p of people.values()) noteSide(p.epoch, p.team, p.record)
    profiles.sort((a,b) => a.sim_time - b.sim_time)
    for (const r of profiles) {
      const team = r.team ?? sides.get(`${r.epoch}:${r.record}`)
      const p = id(team) >= 0 && people.get(`${r.epoch}:${team}:${r.record}`)
      if (!p || !Number.isFinite(r.sim_time)) continue
      let change
      for (const field of ['name','nickname','rank']) {
        const raw = r[field]
        const value = typeof raw === 'string' ? raw.trim() : field === 'rank' && id(raw) >= 0 ? raw : null
        if (value == null || value === '' || p[field] === value) continue
        change ??= {time:Math.max(0, r.sim_time - start)}
        change[field] = p[field] = value
      }
      if (change) p.changes.push(change)
    }
  }

  function finish() {
    if (poll.size) flush()
    if (profiles.length) readProfiles()
    const careers = []
    for (const p of people.values()) {
      if (!p.service.length && !p.changes.length && !p.events.length) continue
      p.service.sort((a,b) => a.time - b.time)
      let seen
      for (const a of p.service) {
        if (a.category !== 'vehicle' || seen?.has(a.unit)) continue
        const loss = wrecks.get(body(p.epoch, a))
        if (!loss || loss.time < a.time) continue
        // The hull was lost. We do not know who was still inside.
        seen ??= new Set()
        seen.add(a.unit)
        p.events.push({time:loss.time, type:'loss', actor:loss.victim, other:loss.source})
      }
      p.events.sort((a,b) => a.time - b.time)
      careers.push(p)
    }
    return careers
  }
  return {observe, native, casualty, loss, finish}
}

// Evidence is attached after adjudication. In particular a medic does not
// become an attacker, nor does a weapon contact become a native DOWN.
function fieldEvidence(r, event, actor) {
  const {victim, type, source} = event
  if (victim.unit <= 0 || victim.team < 0 || victim.force < 0) return
  if (type === 'recovered' && r.rescuer?.category === 'soldier' && r.victim?.category === 'soldier' &&
      ['explicit','observed'].includes(r.rescue_basis)) {
    const helper = actor(r.rescuer)
    if (helper.team === victim.team && helper.force >= 0 && helper.unit > 0 && helper.unit !== victim.unit) {
      event.helper = helper
      event.rescueBasis = r.rescue_basis
    }
  } else if (!source && r.impact && ['down','death'].includes(type) && !r.preceding_down &&
      !r.was_downed && !r.source && (type === 'death' || ['unknown','unresolved_record'].includes(r.attribution))) {
    const hit = actor(r.impact)
    if (hit.team >= 0 && hit.team !== victim.team && hit.force >= 0 && hit.unit > 0 && hit.unit !== victim.unit &&
        (id(r.source_team) < 0 || r.source_team === hit.team)) event.contact = hit
  }
  if (source && (type === 'down' || type === 'hull')) {
    const indirect = r.source.category === 'vehicle' ? [3,5,18,26,28].includes(r.source.kind) : [7,8].includes(r.source.kind)
    if (indirect) event.artillery = true
  }
}

function equipmentNote(r, start, actor) {
  if (!Number.isFinite(r.sim_time) || r.sim_time < start) return
  const crew = r.event === 'crew_enter' || r.event === 'crew_exit'
  const raw = crew ? r.vehicle : r.actor
  if (raw?.category !== (crew ? 'vehicle' : 'soldier') || id(raw.unit) <= 0 || id(raw.team) < 0 || id(raw.force) < 0) return
  const record = id(crew ? r.record : raw.record)
  let text
  if (crew && record >= 0) {
    text = r.event === 'crew_enter' ? '进入乘员名册' : '离开乘员名册'
  } else if (r.event === 'role_change' && soldiers[id(r.from)] && soldiers[id(r.to)] && r.from !== r.to) {
    text = `转岗：${soldiers[r.from]} → ${soldiers[r.to]}`
  } else if (r.event === 'salvage' && typeof r.active === 'boolean') {
    text = r.active ? '开始搜取' : '结束搜取'
    if (id(r.source_record) >= 0 && [0,1].includes(r.source_team)) text += ` · 对象：${r.source_team ? '红' : '蓝'}方军籍 #${r.source_record}`
    const kind = id(r.salvage_cls_kind ?? r.salvage_cls)
    if (soldiers[kind]) text += ` · ${soldiers[kind]}装备`
  } else if (r.event === 'weapon_change' && id(r.from) >= 0 && id(r.to) >= 0 && r.from !== r.to) {
    text = `武器编号 ${r.from} → ${r.to}`
  } else if (r.event === 'weapon_state' && typeof r.from === 'boolean' && typeof r.to === 'boolean' && r.from !== r.to) {
    if (r.field === 'pistol_out') text = r.to ? '拔出手枪' : '收起手枪'
    if (r.field === 'rifle_down') text = r.to ? '放下步枪' : '步枪放下状态解除'
    if (r.field === '_rpg_in_hand') text = r.to ? '手持火箭筒' : '收起火箭筒'
  }
  if (text) return {time:r.sim_time - start, actor:actor(raw), text, record, epoch:id(r.epoch)}
}

export function summarizeBattle(rows, rosterRows = []) {
  const begin = rows.find(r => r?.event === 'begin')
  const start = Number.isFinite(begin?.sim_time) ? begin.sim_time : 0
  const observation = begin?.role === 'client'
  if (observation) rows = rows.filter(r => r?.event !== 'aar_hull' && r?.event !== 'aar_down')
  rows = reconcileNative(rows)
  const names = namesBySeat(rows, rosterRows, begin?.sides)
  const humanSeats = new Set(names.keys())
  const players = new Map(), units = new Map(), events = []
  const coverage = {down:0, downKnown:0, hull:0, hullKnown:0, death:0, linked:0, recovered:0}
  const seen = new Set(), wrecks = new Set(), activeDown = new Map()
  let duration = 0, complete = false, endTime

  const evidence = hullEvidence(rows)
  const {claims, contested, overlap} = evidence

  function actor(raw, row, vehicle) {
    if (!raw && !row) return null
    const team = id(raw?.team ?? row?.victim_team), force = id(raw?.force)
    const unit = id(raw?.unit ?? row?.unit)
    const ai = raw?.affiliation === 'ai' || begin?.sides?.[team]?.ai_slots?.includes(force)
    if (ai) humanSeats.delete(seat(team, force))
    const name = owner(team, force, ai, names)
    const kindId = id(raw?.kind ?? row?.victim_kind)
    const kind = (raw?.category === 'vehicle' || vehicle) ? vehicles[kindId] ?? '未知载具' : soldiers[kindId] ?? '未知兵种'
    return {name, team, force, unit, kind}
  }

  function score(a, field) {
    if (a.team < 0 || a.force < 0) return
    const key = seat(a.team, a.force)
    if (!players.has(key)) players.set(key, {name:a.name, team:a.team, force:a.force, ...counters()})
    if (field) players.get(key)[field]++
    if (a.unit < 0) return
    const unitKey = `${key}:${a.unit}`
    let stat = units.get(unitKey)
    if (!stat) {
      stat = {...a, ...counters()}
      units.set(unitKey, stat)
    } else if (stat.kind !== a.kind && !stat.kind.split(' / ').includes(a.kind)) {
      stat.kind += ' / ' + a.kind
    }
    if (field) stat[field]++
  }

  const book = serviceBook(rows, start, actor)
  const equipment = [], contacts = []
  for (const r of rows) {
    if (r) book.observe(r)
    // A member's local window has no authoritative DOWN journal. Preserve
    // observed shot contacts in the notebook, outside the casualty ledger.
    if (observation && r?.event === 'soldier_down' && r.impact && r.victim && Number.isFinite(r.sim_time) && r.sim_time >= start) {
      const note = {time:r.sim_time - start, victim:actor(r.victim), type:'down'}
      fieldEvidence({...r, attribution:'unknown'}, note, actor)
      if (note.contact) contacts.push(note)
    }
    if (r?.actor || r?.vehicle) {
      const note = equipmentNote(r, start, actor)
      if (note) equipment.push(note)
    }
    const native = r?.event === 'aar_down' || r?.event === 'aar_hull'
    if (!native && r?.event !== 'soldier_death' && r?.event !== 'soldier_recovered' && r?.event !== 'vehicle_loss' && r?.event !== 'end') continue
    const key = native ? ref(r) : null
    if (key && seen.has(key)) continue
    if (key) seen.add(key)
    const observed = Number.isFinite(r.sim_time) ? r.sim_time - start : 0
    const nativeClock = native && Number.isFinite(r.native_time)
    const time = Math.max(0, nativeClock ? r.native_time - start : observed)
    duration = Math.max(duration, observed, time)
    if (r.event === 'end') {
      complete = r.reason === 'ended'
      if (Number.isFinite(r.sim_time)) endTime = observed
      break
    }

    const hull = r.event === 'aar_hull' || r.event === 'vehicle_loss'
    if (hull && overlap.has(r)) continue
    const victim = actor(r.victim, r, hull)
    const unit = victim.unit
    if (hull && unit >= 0) {
      if (wrecks.has(unit) || (!native && claims.has(unit) && !contested.has(unit))) continue
      wrecks.add(unit)
    }
    const event = {time, type:'', source:null, victim, linked:false}
    // Missing clocks and journal backfills must not form a burst at 00:00.
    const at = nativeClock ? r.native_time : r.sim_time
    if (!Number.isFinite(at) || at < start || (!nativeClock && r.attribution === 'preexisting')) event.untimed = true
    events.push(event)
    if (native) {
      event.type = hull ? 'hull' : 'down'
      coverage[event.type]++
      const source = actor(r.source)
      if ((!hull || !contested.has(unit)) && confirmed(r, source, victim)) {
        coverage[event.type + 'Known']++
        if (hull) evidence.direct.set(unit, r)
        event.source = source
        score(source, hull ? 'hulls' : 'downs')
      }
      score(victim, hull ? 'losses' : null)
      const participants = book.native(r, event)
      if (!hull && unit >= 0) activeDown.set(unit, {key, event, participants})
    } else if (hull) {
      event.type = 'loss'
      coverage.hull++
      score(victim, 'losses')
    } else {
      const down = activeDown.get(unit)
      activeDown.delete(unit)
      if (r.event === 'soldier_recovered') {
        event.type = 'recovered'
        if (r.native_rescue) {
          event.nativeRescue = {epoch:r.epoch, record:r.native_rescue.record, recipient:r.victim.record}
        }
        fieldEvidence(r, event, actor)
        coverage.recovered++
        score(victim, 'recovered')
        book.casualty(r, event)
        continue
      }
      event.type = 'death'
      coverage.death++
      if (r.death_basis === 'native_record') event.nativeDeath = {epoch:r.epoch, record:r.victim_record}
      score(victim, 'deaths')
      // Death is observed independently. Only an explicit native reference in
      // this uninterrupted episode links it to an attacker, never a hit hint.
      const link = r.preceding_down
      if (down?.key && down.key === ref(link) && down.event.source && sameUnit(victim, down.event.victim) &&
          (!link.source || sameUnit(link.source, down.event.source))) {
        event.source = down.event.source
        event.linked = down.event.linked = true
        coverage.linked++
        score(event.source, 'linked')
      }
      book.casualty(r, event, down?.participants)
    }
    fieldEvidence(r, event, actor)
    if (event.contact) contacts.push(event)
    if (hull) book.loss(r, event)
  }
  events.sort((a,b) => a.time - b.time)
  const report = {started:typeof begin?.started === 'string' ? begin.started : '', duration, complete,
    players:[...players.values()], units:[...units.values()], events, coverage, careers:book.finish(),
    observation, equipment, contacts, incidents:incidentLog(rows, start, actor, evidence),
    highlights:observation ? [] : highlights(events, coverage)}
  report.brief = battleBrief(report, humanSeats)
  for (const card of report.brief.players) card.name = names.get(seat(card.team, card.force))
  report.stories = storyDesk(report, endTime, humanSeats)
  return report
}
