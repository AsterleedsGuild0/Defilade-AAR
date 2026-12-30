// Prefer the raw local sample over its compact projection. Neither scores.
export function incidentLog(rows, start, actor, {claims, overlap, unresolved}) {
  const losses = new Map(), observations = new Map()
  for (const r of rows) {
    if (r?.event === 'end') break
    if (!Number.isSafeInteger(r?.unit) || r.unit < 0 || !Number.isFinite(r.sim_time)) continue
    if (r.event === 'vehicle_loss' && r.unit === r.victim?.unit && !losses.has(r.unit)) {
      losses.set(r.unit, r)
      continue
    }
    // The recorder resolves hit hints after both entity lists have been scanned.
    if (losses.has(r.unit) && !(r.event === 'vehicle_hit' && losses.get(r.unit).sim_time === r.sim_time)) continue
    if (!['vehicle_hit','flight_recorder','track_change'].includes(r.event)) continue
    if (!observations.has(r.unit)) observations.set(r.unit, {hits:0,history:[]})
    const info = observations.get(r.unit)
    if (r.event === 'vehicle_hit' && Number.isFinite(r.hp_before) && Number.isFinite(r.hp_after) && r.hp_before > r.hp_after) {
      info.hits++
      info.last = r
    } else if (r.event === 'flight_recorder' && Array.isArray(r.samples)) {
      const samples = r.samples.slice(-32).filter(p => Array.isArray(p) && p.length >= 5 &&
        p.slice(0,4).every(Number.isFinite) && r.sim_time >= p[0] && r.sim_time - p[0] <= 6)
      if (samples.length > 1) {
        const a = samples[0], b = samples.at(-1)
        if (b[0] > a[0]) info.history.push(`末段 ${(b[0]-a[0]).toFixed(1)} 秒 · 水平位移 ${Math.round(Math.hypot(b[1]-a[1], b[3]-a[3]))} 米 · 高度变化 ${Math.round(b[2]-a[2])} 米`)
      }
    } else if (r.event === 'track_change' && r.disabled === true) info.tracked = true
  }

  // Compare all unresolved claims and all unmatched losses, including those
  // without a source. Never break a same-poll tie by iteration order.
  const byTick = new Map(), candidates = new Map()
  for (const loss of losses.values()) {
    const key = `${loss.sim_time}/${loss.victim.team}/${loss.victim.kind}`
    byTick.set(key, byTick.has(key) ? null : loss)
  }
  for (const r of unresolved) {
    const motion = r.motion_candidate != null
    const loss = motion ? losses.get(r.motion_candidate) : byTick.get(`${r.sim_time}/${r.victim_team}/${r.victim_kind}`)
    if (!loss || claims.has(loss.unit) || loss.victim.team !== r.victim_team || loss.victim.kind !== r.victim_kind ||
        !Number.isFinite(r.native_time) || Math.abs(r.native_time - loss.sim_time) > 0.75) continue
    if (!motion && Number.isFinite(loss.elapsed_ms) && Number.isFinite(r.elapsed_ms) && r.elapsed_ms !== loss.elapsed_ms) continue
    candidates.set(loss.unit, candidates.has(loss.unit) ? null : r)
  }
  const incidents = []
  for (const [unit, loss] of losses) {
    const victim = actor(loss.victim, loss, true)
    const info = observations.get(unit), candidate = candidates.get(unit)
    const history = info?.history ?? []
    const t = loss.telemetry, d = loss.damage
    if (!history.length && t && Number.isFinite(t.duration) && t.duration > 0 && t.duration <= 6 &&
        Number.isFinite(t.travel) && t.travel >= 0 && t.travel <= 10000 && Number.isFinite(t.climb) && Math.abs(t.climb) <= 10000) {
      history.push(`末段 ${t.duration.toFixed(1)} 秒 · 水平位移 ${Math.round(t.travel)} 米 · 高度变化 ${Math.round(t.climb)} 米`)
    }
    const last = info?.last ?? (d && Number.isFinite(d.before) && Number.isFinite(d.after) && d.before > d.after
      ? {hp_before:d.before, hp_after:d.after, hint:d.hint, sim_time:loss.sim_time} : null)
    if (last) history.push(`最后一次掉血 ${last.hp_before} → ${last.hp_after}`)
    if (info?.tracked) history.push('曾观测到履带失效')
    const hints = []
    function clue(raw, label) {
      if (!raw) return
      const source = actor(raw)
      if (source.team < 0 || source.force < 0 || source.unit < 0 || source.unit === unit || source.team === victim.team) return
      hints.push(`${label}：${source.name} · ${source.kind} #${source.unit}`)
    }
    if (candidate && overlap.has(candidate) && candidate.source?.team === candidate.source_team && candidate.attribution === 'native') {
      const label = candidate.motion_candidate === unit ? '轨迹候选' :
        Number.isFinite(loss.elapsed_ms) && Number.isFinite(candidate.elapsed_ms) ? '同次采样候选' : '同一模拟时刻候选'
      clue(candidate.source, label)
    }
    if (last && loss.sim_time - last.sim_time >= 0 && loss.sim_time - last.sim_time <= 0.75) clue(last.hint, '最近命中线索')
    if (!history.length && !hints.length && ![6,15,16,31].includes(loss.victim.kind)) continue
    incidents.push({time:Math.max(0,loss.sim_time-start), unit, name:victim.name, kind:victim.kind, hits:info?.hits,
      history:history.join('；') || '无末段遥测', hint:hints.length ? hints.join('；')+'（不计分）' : '无额外来源线索'})
  }
  return incidents
}
