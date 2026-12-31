// These are the two local VeteranBook layouts we can corroborate. In the
// death layout the recorder can redact large integers in slots 7 and 10.
const deathShape = ['int','float','int','int','float','float','int','int','int','int','int','int','int','int','int']
const rescueShape = ['int','float','int','int','float','float','int']
const validId = n => Number.isInteger(n) && n >= 0 && n <= 2147483647
const validTeam = n => validId(n) && n < 32
const person = (epoch, team, record) => `${epoch}:${team}:${record}`
const sameArray = (a,b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v,i) => v === b[i])

function validEntry(r, book, begin) {
  const {values:v, native_type:type, native_time:time} = r
  const shape = type === 1 ? deathShape : rescueShape
  if (!book || r.epoch !== book.epoch || r.index < book.initial_size || r.attribution === 'preexisting' ||
      r.container !== 'Array' || r.size !== shape.length || !sameArray(shape, r.shape) ||
      !Array.isArray(v) || v.length !== shape.length || v[0] !== type || v[1] !== time ||
      !validId(v[2]) || !validTeam(v[3]) || (begin.sides?.length && v[3] >= begin.sides.length) ||
      (type === 3 && (!validId(v[6]) || v[2] === v[6]))) return false
  // Restrict joins to a fresh local poll, not a journal replayed after load.
  if (!Number.isFinite(r.sim_time) || !Number.isFinite(time) || time < book.sim_time ||
      time > r.sim_time || r.sim_time - time > 0.75) return false
  return shape.every((kind,i) => (type === 1 && (i === 7 || i === 10) && v[i] === null) ||
    (Number.isFinite(v[i]) && Math.abs(v[i]) <= 2147483647 && (kind !== 'int' || Number.isInteger(v[i]))))
}

// A repeated payload is harmless. Different claims to the same journal
// slot, death, patient or helper must not be resolved by file order.
function claim(map, key, r) {
  const prior = map.get(key)
  if (prior === undefined) map.set(key,r)
  else if (prior && !(prior.event === 'native_event' && r.event === 'native_event' &&
      prior.sim_time === r.sim_time && prior.native_time === r.native_time && prior.native_type === r.native_type &&
      prior.size === r.size && prior.container === r.container && sameArray(prior.shape,r.shape) &&
      sameArray(prior.values,r.values))) map.set(key,null)
}

// Derived rows and annotations are not trusted inputs, including on a second
// pass through the ledger. Preserve independent observations and evidence.
function originalRows(rows) {
  let clean
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    if (r?.death_basis === undefined && r?.native_rescue === undefined) {
      if (clean) clean.push(r)
      continue
    }
    clean ??= rows.slice(0,i)
    if (r.event === 'soldier_death' && r.death_basis !== undefined && !(r.victim?.unit > 0)) continue
    const {death_basis, native_rescue, ...raw} = r
    clean.push(raw)
  }
  return clean ?? rows
}

function agrees(r, helper) {
  const a = r.rescuer, b = r.victim
  if (b?.category !== 'soldier' || !validId(b.unit) || !b.unit || b.unit !== r.unit || r.was_downed === false) return false
  if (!a) return !r.rescue_basis
  return a.category === 'soldier' && a.team === b.team && a.record === helper &&
    validId(a.unit) && a.unit > 0 && a.unit !== b.unit
}

export function reconcileNative(rows) {
  rows = originalRows(rows)
  const begin = rows[0]
  if (begin?.event !== 'begin' || begin.role !== 'host' || begin.schema !== 2 ||
      !Number.isFinite(begin.sim_time) || !rows.some(r => r?.event === 'native_event')) return rows

  const known = new Set(), slots = new Map(), deaths = new Map(), observed = new Set()
  const patients = new Map(), helpers = new Map(), recovered = new Map()
  const uncertain = new Set(), edits = new Map(), gaps = new Map()
  let book, activeEpoch, last = begin.sim_time, ended = false
  function witness(r, record) {
    if (!validId(record)) return
    const key = person(r.epoch,r.team,record)
    known.add(key)
    // A later live sighting makes an apparent terminal entry unsafe. A
    // veteran profile can update posthumously and is not a live sighting.
    if (r.event === 'unit' && !r.dead && deaths.get(key)?.sim_time < r.sim_time) deaths.set(key,null)
  }
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i]
    if (!r) continue
    if (r.event === 'begin') return rows
    if (Number.isFinite(r.sim_time)) last = r.sim_time
    if (r.event === 'end') {
      ended = r.reason === 'ended' && Number.isFinite(r.sim_time)
      break
    }
    if (r.event === 'book') {
      if (!validId(r.epoch) || r.epoch <= (book?.epoch ?? 0) || !validId(r.initial_size) ||
          !Number.isFinite(r.sim_time) || r.sim_time < begin.sim_time) return rows
      book = r
      activeEpoch = book.epoch
    } else if (r.event === 'unit' || r.event === 'veteran') {
      if (r.event === 'unit' && validId(r.epoch)) activeEpoch = r.epoch
      // A scan can precede its book marker. Require its own epoch. Even a
      // unique historical crew listing says nothing about the seat at death.
      if (!validId(r.epoch) || !validTeam(r.team)) continue
      if (r.event === 'unit' && (!validId(r.unit) || !r.unit)) continue
      if (r.event === 'veteran' || r.category === 'soldier') {
        witness(r,r.record)
      } else if (r.category === 'vehicle' && Array.isArray(r.crew_records)) {
        for (const id of r.crew_records) witness(r,id)
      }
    } else if (r.event === 'soldier_death' || r.event === 'soldier_recovered') {
      // Observations lack an epoch in schema 2. They are flushed after the
      // journal in this poll; never guess an epoch from an adjacent body.
      if (activeEpoch !== book?.epoch) continue
      const {team,record} = r.victim ?? {}
      const death = r.event === 'soldier_death'
      if (!book || (r.epoch != null && r.epoch !== book.epoch) || !validTeam(team) || !validId(record) ||
          (r.victim_team != null && r.victim_team !== team) || (r.victim_record != null && r.victim_record !== record)) {
        if (death) {
          uncertain.add(r.sim_time)
          if (book && validTeam(team) && validId(record)) deaths.set(person(book.epoch,team,record),null)
        }
        continue
      }
      const key = person(book.epoch,team,record)
      if (death) {
        if (observed.has(key)) edits.set(i,null)
        else observed.add(key)
      } else if (Number.isFinite(r.sim_time)) {
        if (deaths.has(key)) deaths.set(key,null)
        const poll = `${key}:${r.sim_time}`
        recovered.set(poll,recovered.has(poll) ? null : i)
      }
    } else if (r.event === 'native_event' || r.event === 'aar_down' || r.event === 'aar_hull') {
      if (!validId(r.epoch) || !validId(r.index)) continue
      claim(slots,`${r.epoch}:${r.index}`,r)
      if (r.event !== 'native_event' || activeEpoch !== book?.epoch ||
          (r.native_type !== 1 && r.native_type !== 3) || !validEntry(r,book,begin)) continue
      const v = r.values, key = person(r.epoch,v[3],v[2])
      if (r.native_type === 1) {
        if (known.has(key)) claim(deaths,key,r)
      } else {
        // An unidentified second helper is still a conflicting claim.
        const poll = `${person(r.epoch,v[3],v[6])}:${r.sim_time}`
        if (known.has(key)) claim(patients,poll,r)
        else patients.set(poll,null)
        claim(helpers,`${key}:${r.sim_time}`,r)
      }
    }
  }

  const uncontested = r => r && slots.get(`${r.epoch}:${r.index}`) === r
  for (const [key,r] of deaths) {
    // On interruption the last poll may have written the journal but not
    // flushed its casualties. Earlier completed polls remain usable.
    if (!uncontested(r) || observed.has(key) || uncertain.has(r.sim_time) ||
        r.sim_time > last || (!ended && r.sim_time === last)) continue
    const {epoch,index,native_time,values} = r, team = values[3], record = values[2]
    gaps.set(r,{event:'soldier_death', death_basis:'native_record', epoch, index, sim_time:native_time, native_time,
      victim_team:team, victim_record:record, victim:{category:'soldier', team, record, unit:-1, force:-1, kind:-1}})
  }
  for (const [poll,r] of patients) {
    const i = recovered.get(poll)
    if (i == null || !uncontested(r)) continue
    // Simulation time can stay frozen through several independent scans.
    if ((r.elapsed_ms != null || rows[i].elapsed_ms != null) &&
        (!Number.isSafeInteger(r.elapsed_ms) || r.elapsed_ms < 0 || r.elapsed_ms !== rows[i].elapsed_ms)) continue
    const {epoch,index,native_time,values} = r, team = values[3], record = values[2]
    if (helpers.get(`${person(epoch,team,record)}:${r.sim_time}`) !== r || !agrees(rows[i],record)) continue
    edits.set(i,{...rows[i], epoch, native_rescue:{index,record,team,native_time}})
  }
  if (!edits.size && !gaps.size) return rows
  const result = []
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i], edit = edits.get(i)
    if (edit === null) continue
    result.push(edit ?? r)
    const gap = gaps.get(r)
    if (gap) {
      result.push(gap)
      gaps.delete(r)
    }
  }
  return result
}
