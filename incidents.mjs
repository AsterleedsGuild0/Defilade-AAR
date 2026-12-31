const windowMs = 750
const helicopter = kind => [6,15,16,31].includes(kind)
const clock = t => Number.isFinite(t) && t >= 0
const ticks = t => Number.isSafeInteger(t) && t >= 0
const drop = (a,b) => Number.isFinite(a) && Number.isFinite(b) && a > b

// Compare like clocks only. Compact reports omit process ticks; never estimate
// their offset from simulation time, or from another process's capture.
function follows(row, prior, ms = windowMs) {
  if (!clock(row.sim_time) || !clock(prior.sim_time) || row.sim_time < prior.sim_time ||
      row.sim_time - prior.sim_time > ms / 1000) return false
  if (row.elapsed_ms == null || prior.elapsed_ms == null) return true
  return ticks(row.elapsed_ms) && ticks(prior.elapsed_ms) && row.elapsed_ms >= prior.elapsed_ms &&
    row.elapsed_ms - prior.elapsed_ms <= ms
}

function nearLoss(row, loss, direct) {
  if (!follows(row, loss, direct || row.motion_candidate != null ? windowMs : 0)) return false
  if (loss.epoch != null && row.epoch !== loss.epoch) return false
  if (row.native_time == null) return direct && follows(row, loss, 0)
  return clock(row.native_time) && Math.abs(row.native_time - loss.sim_time) <= windowMs / 1000 &&
    row.native_time <= row.sim_time + (direct ? 0.05 : 0)
}

function telemetry(duration, travel, climb) {
  if (Number.isFinite(duration) && duration > 0 && duration <= 6 && Number.isFinite(travel) &&
      travel >= 0 && travel <= 10000 && Number.isFinite(climb) && Math.abs(climb) <= 10000)
    return `末段 ${duration.toFixed(1)} 秒 · 水平位移 ${Math.round(travel)} 米 · 高度变化 ${Math.round(climb)} 米`
}

function flightSummary(row, loss) {
  if (!row || !follows(row, loss, 0)) return
  const points = row.samples
  if (!Array.isArray(points) || points.length < 2 || points.length > 62) return
  let prior = -Infinity
  for (const p of points) {
    if (!Array.isArray(p) || p.length < 5 || !clock(p[0]) || p[0] <= prior || p[0] > loss.sim_time ||
        loss.sim_time - p[0] > 6.000001 || !Number.isFinite(p[1]) || !Number.isFinite(p[2]) || !Number.isFinite(p[3])) return
    prior = p[0]
  }
  const a = points[0], b = points.at(-1)
  return telemetry(Math.min(6,b[0]-a[0]), Math.hypot(b[1]-a[1], b[3]-a[3]), b[2]-a[2])
}

function sourceLabel(raw, victim, actor) {
  if (!raw || victim.team < 0 || victim.team >= 32) return
  const source = actor(raw)
  if (source.team < 0 || source.team >= 32 || source.force < 0 || source.unit <= 0 ||
      source.unit === victim.unit || source.team === victim.team) return
  return `${source.name} · ${source.kind} #${source.unit}`
}

// Only the ledger can confirm a source. This pass describes individual losses
// without turning a motion match, a nearby journal entry or a hit into credit.
export function incidentLog(rows, start, actor, {claims, contested, direct, overlap, unresolved}) {
  const losses = new Map(), observations = new Map()
  for (const r of rows) {
    if (r?.event === 'end') break
    if (!Number.isSafeInteger(r?.unit) || r.unit <= 0 || !clock(r.sim_time)) continue
    if (r.event === 'vehicle_loss' && r.unit === r.victim?.unit && r.victim.category !== 'soldier' && !losses.has(r.unit)) {
      losses.set(r.unit, r)
      continue
    }
    // The recorder resolves hit hints after both entity lists have been scanned.
    const loss = losses.get(r.unit)
    if (loss && !(r.event === 'vehicle_hit' && follows(r, loss, 0))) continue
    if (r.event !== 'vehicle_hit' && r.event !== 'flight_recorder' && r.event !== 'track_change') continue
    if (!observations.has(r.unit)) observations.set(r.unit, {hits:0})
    const info = observations.get(r.unit)
    if (r.event === 'vehicle_hit' && drop(r.hp_before,r.hp_after)) {
      info.hits++
      info.last = r
    } else if (r.event === 'flight_recorder') info.flight = r
    else if (r.event === 'track_change' && r.disabled === true) info.tracked = true
  }

  // Include source-less claims in ties; a source cannot break a tie. Never
  // downgrade an explicit but mismatched motion serial to a same-tick guess.
  const byTick = new Map(), candidates = new Map()
  for (const loss of losses.values()) {
    const key = `${loss.sim_time}/${loss.victim.team}/${loss.victim.kind}`
    byTick.set(key, byTick.has(key) ? null : loss)
  }
  for (const r of unresolved) {
    const motion = r.motion_candidate != null
    const loss = motion ? losses.get(r.motion_candidate) : byTick.get(`${r.sim_time}/${r.victim_team}/${r.victim_kind}`)
    if (!loss || claims.has(loss.unit) || loss.victim.team !== r.victim_team || loss.victim.kind !== r.victim_kind ||
        r.attribution === 'preexisting' || !nearLoss(r, loss, false)) continue
    candidates.set(loss.unit, candidates.has(loss.unit) ? null : r)
  }
  const incidents = []
  for (const [unit, loss] of losses) {
    const victim = actor(loss.victim, loss, true)
    const info = observations.get(unit), candidate = candidates.get(unit), confirmed = direct.get(unit)
    const history = [], hints = []
    const t = loss.telemetry, d = loss.damage
    const flight = flightSummary(info?.flight, loss) ?? (t && telemetry(t.duration,t.travel,t.climb))
    if (flight) history.push(flight)
    const hit = info?.last
    if (hit && hit.sim_time <= loss.sim_time) {
      history.push(`最后一次掉血 ${hit.hp_before} → ${hit.hp_after}`)
    } else if (d && drop(d.before,d.after)) history.push(`最后一次掉血 ${d.before} → ${d.after}`)
    if (info?.tracked) history.push('曾观测到履带失效')
    if (!history.length && !candidate && !helicopter(loss.victim.kind)) continue

    if (confirmed && confirmed.victim.team === victim.team && confirmed.victim.force === victim.force &&
        confirmed.victim.kind === loss.victim.kind && confirmed.victim.category !== 'soldier' &&
        (confirmed.victim_kind == null || confirmed.victim_kind === loss.victim.kind) && nearLoss(confirmed, loss, true)) {
      const source = sourceLabel(confirmed.source, victim, actor)
      if (source) history.push(`原生记录直接确认击毁方：${source}`)
    } else if (contested.has(unit) || candidate === null) {
      history.push('多条原生记录可能对应本车，未确认击毁方')
    } else if (candidate && overlap.has(candidate)) {
      const label = candidate.motion_candidate === unit ? '轨迹候选' :
        ticks(loss.elapsed_ms) && ticks(candidate.elapsed_ms) ? '同次采样候选' : '同一模拟时刻候选'
      const source = candidate.attribution === 'native' && candidate.source?.team === candidate.source_team &&
        (candidate.source_record == null || ticks(candidate.source_record)) && sourceLabel(candidate.source, victim, actor)
      if (source) hints.push(`${label}：${source}`)
      else history.push(`${label}，未确认击毁方`)
    }
    let hint
    if (hit && d !== null && follows(loss, hit)) {
      const stamp = hit.hit_by_ms
      if (stamp != null && (!ticks(stamp) || !stamp || !ticks(hit.elapsed_ms) || stamp > hit.elapsed_ms ||
          (loss.elapsed_ms ?? hit.elapsed_ms) - stamp > windowMs)) {
        history.push('命中时间不在采样窗口内，未采信命中者')
      } else hint = hit.hint
    } else if (!hit && d && drop(d.before,d.after)) hint = d.hint
    const source = sourceLabel(hint, victim, actor)
    if (source) hints.push(`最近命中线索：${source}`)
    incidents.push({time:Math.max(0,loss.sim_time-start), unit, name:victim.name, kind:victim.kind, hits:info?.hits,
      history:history.join('；') || '无末段遥测', hint:hints.length ? hints.join('；')+'（不计分）' : '无额外来源线索'})
  }
  return incidents
}
