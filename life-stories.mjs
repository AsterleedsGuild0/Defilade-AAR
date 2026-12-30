// A recorder serial is one body, not a military record. Keep the two ends of
// each encounter on the same episode so neither side has to search the ledger.
export function lifeStories(report, {key, label, clock, isVehicle}) {
  const active = new Map(), soldiers = [], stories = []
  function identify(a) {
    if (!a) return
    const id = key(a)
    if (!id) {
      active.delete(a.unit)
      return
    }
    let life = active.get(a.unit)
    if (life?.death) return
    const vehicle = isVehicle(a)
    if (!life || life.id !== id || life.vehicle !== vehicle || life.actor.name !== a.name) {
      life = {id, actor:a, vehicle, log:[]}
      active.set(a.unit, life)
      if (!vehicle) soldiers.push(life)
    }
    return life
  }

  for (const e of report.events) {
    if (e.untimed || !Number.isFinite(e.time)) continue
    const to = identify(e.victim)
    if (!to) continue
    if (e.type === 'death' || e.type === 'loss' || e.type === 'hull') {
      to.death = e
      // A linked death repeats the old source. It isn't another attack.
      if (e.type !== 'hull') continue
    }
    if (e.type === 'recovered') {
      const wound = to.pending
      if (to.vehicle || wound?.hit.linked) continue
      to.firstRecovery ??= e
      if (wound && !wound.ambiguous && wound.hit.time < e.time) {
        wound.up = e
        to.lastPair = wound
        to.log.push({recovery:wound})
      }
      to.pending = null
      to.recoveredAt = e.time
      continue
    }
    if (e.type !== 'down' && e.type !== 'hull') continue
    if (to.vehicle !== (e.type === 'hull') || to.pending?.hit.linked) continue
    const source = e.source && e.source.team !== e.victim.team && e.source.unit !== e.victim.unit
      ? identify(e.source) : null
    const from = source && !source.pending && source.recoveredAt !== e.time ? source : null
    const move = {hit:e, from, to}
    if (!to.vehicle) {
      // Multiple downs before one recovery cannot identify which attacker
      // preceded that recovery. The victim's own downs are still observations.
      if (to.pending) to.pending.ambiguous = move.ambiguous = true
      if (to.recoveredAt === e.time) move.ambiguous = true
      to.log.push(move)
      to.pending = move
    }
    // A delayed hit can be credited while its shooter is down. Count it
    // without using it to establish a duel or a deliberate return shot.
    if (source && !source.vehicle) source.log.push(move)
  }

  const seconds = n => n < 1 ? '不到 1 秒' : `约 ${Math.round(n)} 秒`
  const known = a => a.kind && a.kind !== '未知兵种'
  function add(type, title, body, score, focus, nodes) {
    const events = [...new Set(nodes.filter(Boolean))].sort((a,b) => a.time - b.time)
    stories.push({type, title, body, score:Math.min(100, score), focus, events})
  }

  function revenge(life, wound, reply, hits) {
    const {hit, up, from:enemy} = wound, back = reply.hit
    const n = hits.length - wound.before, a = hit.victim, b = hit.source
    const late = report.complete && report.duration >= back.time && report.duration - back.time <= 180
    const title = late ? `终场前，#${a.unit} 还了这一击` : `这回轮到 #${b.unit} 倒下了`
    let body = `${clock(hit.time)}，${label(b)}击倒了${label(a)}。${clock(up.time)}，#${a.unit} 恢复。${clock(back.time)}，他恢复后的第 ${n} 次击倒，倒下的正是 #${b.unit}。`
    const nodes = [hit, up, back]
    const ending = []
    function note(e, text) {
      if (e && e.time > back.time) ending.push({e, text})
    }
    note(reply.up, `#${b.unit} 恢复`)
    if (late) {
      // A subsequent down (even one with no source) breaks any suggestion
      // that a much later death was caused by the return shot.
      if (reply.up && enemy.pending?.hit.time > reply.up.time) {
        note(enemy.pending.hit, `#${b.unit} 又被击倒${enemy.pending.hit.source ? '' : '，来源未知'}`)
      }
      if (!life.death && life.lastPair?.hit.time > back.time) {
        note(life.lastPair.hit, `#${a.unit} 再次倒下`)
        note(life.lastPair.up, `#${a.unit} 又站了起来`)
      }
      note(life.death, `#${a.unit} 阵亡`)
      note(enemy.death, `#${b.unit} 阵亡`)
    }
    for (const {e, text} of ending.sort((a,b) => a.e.time - b.e.time)) {
      nodes.push(e)
      body += `${clock(e.time)}，${text}。`
    }
    if (late) body += `${clock(report.duration)}，战斗结束。`
    if (nodes.length < 8 && n > 1) nodes.push(hits[wound.before])
    add('revenge', title, body, 57 + Math.min(17, n * 3) + (late ? 15 : 0) + ending.length * 2, a, nodes)
  }

  function rival(life, rounds) {
    const n = rounds.length, first = rounds[0].hit, last = rounds.at(-1)
    const a = first.source, b = first.victim, span = last.hit.time - first.time
    let body = `${clock(first.time)}，${label(a)}击倒了${label(b)}。${clock(rounds[0].up.time)}，#${b.unit} 恢复。到了 ${clock(last.hit.time)}，#${a.unit} 又把他击倒了。前后${seconds(span)}，同一个目标，${n} 次击倒。`
    const nodes = [first, rounds[0].up, last.hit, last.up]
    if (n > 2) nodes.push(rounds.at(-2).hit, rounds.at(-2).up)
    if (last.up) body += `${clock(last.up.time)}，#${b.unit} 再次恢复。`
    else if (life.death && life.death.time >= last.hit.time) {
      body += `${clock(life.death.time)}，记录里出现了 #${b.unit} 的阵亡消息。`
      nodes.push(life.death)
    }
    add('rival', `第 ${n} 次，还是 #${a.unit}`, body, 48 + Math.min(40, (n-1)*12) + (span <= 90 ? 10 : 0), a, nodes)
  }

  function recovery(life, pairs, closest, downed) {
    const first = pairs[0], last = pairs.at(-1), a = first.hit.victim
    const nodes = [first.hit, first.up, last.hit, last.up, life.pending?.hit, life.death]
    let body = `${clock(first.hit.time)}，${label(a)}倒下，${clock(first.up.time)} 恢复。`
    if (closest) {
      body += `最短的一回，${clock(closest.up.time)} 才站起来，${clock(closest.next.time)} 又被击倒，中间只隔了${seconds(closest.gap)}。`
      nodes.push(closest.up, closest.next)
    }
    body += `这段记录里他倒下 ${downed} 次，有 ${pairs.length} 次随后恢复。`
    if (life.death) body += `${clock(life.death.time)}，#${a.unit} 阵亡。`
    else if (life.pending) body += `${clock(life.pending.hit.time)}，他又倒下了。`
    else body += `最后一次恢复是在 ${clock(life.recoveredAt)}。`
    add('recovery', `#${a.unit} 第 ${pairs.length} 次站起来了`, body,
      45 + Math.min(42, pairs.length * 8) + (closest?.gap <= 10 ? 10 : 0) + (life.death ? 3 : 0), a, nodes)
  }

  function comeback(pairs, hits) {
    const wound = pairs[0]
    const {hit, up, before} = wound, first = hits[before], last = hits.at(-1)
    const n = hits.length - before, a = hit.victim
    let extra = 0, changed
    while (pairs[extra+1]?.up.time < last.time) extra++
    if (known(first.source)) {
      for (let i = before+1; i < hits.length; i++) {
        const e = hits[i]
        if (known(e.source) && e.source.kind !== first.source.kind && e.time > first.time) {
          changed = e
          break
        }
      }
    }
    const start = wound.from ? `被${label(hit.source)}击倒` : '倒下了'
    let body = `${clock(hit.time)}，${label(a)}${start}。${clock(up.time)} 首次恢复时，他${before ? `已有 ${before} 次击倒` : '还没有击倒记录'}。`
    if (changed) body += `${clock(first.time)} 他以${first.source.kind}身份击倒对手，${clock(changed.time)} 再记一笔时已是${changed.source.kind}。`
    else body += `${clock(first.time)}，他击倒了${label(first.victim)}。`
    if (extra) body += `中途他又倒下并恢复了 ${extra} 次。`
    body += `到 ${clock(last.time)}，首次恢复后累计击倒 ${n} 人次。`
    add('comeback', `站起来后，又打出 ${n} 次击倒`, body,
      36 + Math.min(46, n * 3) + (changed ? 9 : 0) + (before === 0 ? 4 : 0) + (extra ? 5 : 0),
      a, [hit, up, first, pairs[extra].hit, pairs[extra].up, changed, last])
  }

  for (const life of soldiers) {
    if (!life.log.length) continue
    const duels = new Map(), hits = [], pairs = []
    let downed = 0, hulls = 0, firstHull, closest, lastPair, role, change, last
    function observe(e, a) {
      last = e
      if (!known(a)) return
      role ??= {e, a}
      if (!change && role.a.kind !== a.kind && e.time > role.e.time) change = {e, a}
    }
    for (const move of life.log) {
      if (move.recovery) {
        const wound = move.recovery
        observe(wound.up, wound.up.victim)
        wound.before = hits.length
        pairs.push(wound)
        lastPair = wound
        continue
      }
      const {hit, up, from, to} = move
      if (to === life) {
        observe(hit, hit.victim)
        downed++
        if (lastPair && hit.time > lastPair.up.time) {
          const gap = hit.time - lastPair.up.time
          if (!closest || gap < closest.gap) closest = {gap, up:lastPair.up, next:hit}
        }
        lastPair = null
        if (from && !move.ambiguous) {
          let duel = duels.get(from)
          if (!duel) duels.set(from, duel = {rounds:[]})
          const prior = duel.rounds.at(-1)
          if (!prior || prior.up?.time < hit.time) duel.rounds.push(move)
          duel.unanswered = up && move
        }
      } else {
        observe(hit, hit.source)
        if (hit.type === 'hull') {
          firstHull ??= hit
          hulls++
          continue
        }
        hits.push(hit)
        if (!from) continue
        const duel = duels.get(to)
        if (!move.ambiguous && duel?.unanswered && duel.unanswered.up.time < hit.time) {
          revenge(life, duel.unanswered, move, hits)
          duel.unanswered = null
        }
      }
    }
    if (life.death) observe(life.death, life.death.victim)
    for (const {rounds} of duels.values()) if (rounds.length >= 2) rival(life, rounds)
    if (pairs.length >= 2) recovery(life, pairs, closest, downed)
    const first = pairs[0]
    if (first && first.up === life.firstRecovery && hits.length > first.before) comeback(pairs, hits)

    // Prefer a change of trade or a mixed career over a bare score total.
    if (!change && !(hits.length && hulls) && !(pairs.length && hits.length && (life.death || first.before))) continue
    const {hit:start, to} = life.log[0], a = to === life ? start.victim : start.source
    const opening = to === life ? '被击倒' : start.type === 'hull' ? '击毁了载具' : '击倒了对手'
    let body = `${clock(start.time)}，${label(a)}${opening}。`
    if (change) body += `${clock(change.e.time)}，同一个 #${a.unit} 已从${role.a.kind}变成了${change.a.kind}。`
    body += `到 ${clock(last.time)}，他累计击倒 ${hits.length} 人次${hulls ? `，击毁 ${hulls} 辆载具` : ''}，自己倒下 ${downed} 次${first ? `，其中 ${pairs.length} 次随后恢复` : ''}。`
    if (life.death) body += `这一刻，#${a.unit} 阵亡。`
    const title = change ? `从${role.a.kind}到${change.a.kind}` : hulls ? `#${a.unit}，人车都能打` : `#${a.unit} 倒下前后`
    add('life', title, body, 39 + (change ? 21 : 0) + Math.min(25, hits.length + hulls*4) + Math.min(15, pairs.length*5),
      a, [start, role?.e, change?.e, first?.hit, first?.up, firstHull, hits.at(-1), last])
  }
  return stories
}
