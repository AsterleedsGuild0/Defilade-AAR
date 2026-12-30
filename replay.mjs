// Only these labels and numeric observations cross the log boundary.
const hulls = new Set('TANK|UTILITY VEHICLE|TRUCK|GRAD|TECHNICAL|M119 HOWITZER|HIND|2A7V|BMP-3|M2A3|AMMO TRUCK|RADAR TRUCK|T-90|AIR DEFENCE|BRIDGE TANK|AH-64|UH-60|TOS-1A|M1130|BTR-80|MRAP|4X4|DIGGER|LAND DRONE|SCUD|T-72|KATYUSHA|T-90M|M1A2|KA-52'.split('|'))
const buildings = new Map(Object.entries({BARRACKS:'兵营', FACTORY:'工厂', RESEARCH:'研究所', HELIPAD:'停机坪', 'MEDIC TENT':'医疗帐篷', DOCKS:'码头', 'MISSILE SILO':'发射井'}))
const finite = Number.isFinite
export function clock(m) {
  return [Math.floor(m/60), Math.floor(m%60)].map(x=>String(x).padStart(2,'0')).join(':')
}
export function matches(log) {
  const rounds = []
  for (const line of log.split('\n')) {
    const event = line.match(/^(\d+):(\d+):([\d.]+)\s+MATCH\s+(start|over)\s+(.*)/)
    if (!event) continue
    const [,h,m,s,kind,text] = event, t = h*3600+m*60+Number(s)
    const last = rounds.at(-1)
    if (kind==='start') {
      if (last) last.until = t
      rounds.push({t, until:Infinity, mode:text.match(/^(RTS|CAMPAIGN)\b/)?.[1]})
    } else if (last && !last.end && t>=last.t) {
      const win = text.match(/^(BLUE|RED) wins\b.*\bafter (\d+):([0-5]\d)\b/)
      if (win) last.end = {t, result:win[1]==='BLUE'?'蓝方胜':'红方胜', duration:win[2]*60+Number(win[3])}
    }
  }
  return rounds
}

// Only the descriptions below, never a fragment of the order or a squad name.
function decision(last,position) {
  const goal=(text,index=0)=>{
    // A forming order can also mention a separate assembly area. Never promote
    // that second location to the target if the first one is malformed.
    const coordinates=last.matchAll(/\(([^()]*)\)/g)
    for (const [,pair] of coordinates) if (index--===0) {
      const xy=pair.match(/^(-?\d{1,4}(?:\.\d+)?),\s*(-?\d{1,4}(?:\.\d+)?)$/)
      if (xy) return {text,target:position(+xy[1],+xy[2])}
      break
    }
    return {text}
  }
  let match
  if ((match=last.match(/^taking point ([A-Z]) at \([^)]+\) with (\d{1,3}) men$/)))
    return goal(`派 ${match[2]} 人争夺据点 ${match[1]}`)
  if ((match=last.match(/^F\d+ ASSAULT goes \([^()]+\): \d+ sec, (\d{1,3}) men -> (?:point ([A-Z])|their base) \([^)]+\), defence (\d{1,3})\b/)))
    return goal(`派 ${match[1]} 人突击${match[2]?'据点 '+match[2]:'敌方基地'}，估计防御值 ${match[3]}`,1)
  if (/^F\d+ COMBINED forming against their base \(/.test(last)) return goal('集结多兵种部队，准备进攻敌方基地')
  if (/^F\d+ COMBINED ends: \w+ too few for it, on to another flag$/.test(last)) return {text:'认为兵力不足，结束联合行动，转向其他据点'}
  if (/^F\d+ COMBINED ends: answered: more of theirs round \(/.test(last)) return goal('认为附近敌军过多，结束联合行动')
  if (/^F\d+ COMBINED ends: answered: nothing of theirs left round \(/.test(last)) return goal('认为附近已无敌军，结束联合行动')
  if (/^F\d+ COMBINED lets a section of \d+ go:/.test(last)) return {text:'将一个步兵班撤出联合行动'}
  if (/^F\d+ ASSAULT ends:/.test(last)) return {text:'结束突击行动'}
  if (/^taking their base at \(/.test(last)) return goal('尝试夺取敌方基地')
  if (/^their base at \([^)]+\) is held after all:/.test(last)) return goal('判断敌方基地仍有守军，撤回分队')
  if (/^their base at \([^)]+\) stands open: in$/.test(last)) return goal('判断敌方基地防守空虚，准备进入')
  if (/^their base at \([^)]+\) is ours$/.test(last)) return goal('认为已占领敌方基地')
  if (/^\w+ \(\d+ men, off garrison\) raids their base at \(/.test(last)) return goal('调出驻军袭击敌方基地',1)
  if (/^\w+ everything goes at their base$/.test(last)) return {text:'集中兵力进攻敌方基地'}
  if (/^going for the supply drop at \(/.test(last)) return goal('前往争夺空投补给')
  if (/^a pair out to look at \(/.test(last)) return goal('派两人前出侦察')
  if (/^two men off the attack to dig the (factory|barracks) at \(/.test(last)) return goal('从进攻队伍抽调两人参与施工')
  if (/^\w+ F\d+ meets at \(/.test(last)) return goal('指定集结位置')
  if (/^\w+ does not meet at \(.+?: at \(/.test(last)) return goal('避开原集结点，改在新位置会合',1)
  if (/^the lorry back on the road to \(/.test(last)) return goal('让卡车重新上路')
  if (/^hunt: a raider on our road at \(/.test(last)) return goal('搜捕道路上的袭击者')
  if (/^counter-attack: base hit,/.test(last)) return {text:'判断基地遇袭，组织反击'}
  if (/^a section at \d+ of \d+ falls back by the drill$/.test(last)) return {text:'安排减员的步兵班后撤'}
  if (/^RPG men against their armour:/.test(last)) return {text:'调集火箭筒手应对装甲威胁'}
  if (/^I hold fewer flags and I bleed:/.test(last)) return {text:'判断据点处于劣势，计划炮击并从侧翼进攻'}
  if (last==='the picket off a quiet point back to its section') return {text:'把据点哨兵调回原班'}
  if (last==='ECHELON ordinary infantry orders paused') return {text:'暂停常规步兵调度'}
  if (last==='ECHELON ordinary infantry orders resumed') return {text:'恢复常规步兵调度'}
  return {text:'行动记录有变，未识别具体意图'}
}

function readDiary(head,minds,samples,frames,labels) {
  const diary=[], previous=new Map(), points=[]
  const limit=finite(head.half)&&head.half>0?Math.ceil(head.half):4096
  let extent=0, index=0
  function position(x,z) {
    if (!finite(x)||!finite(z)||Math.abs(x)>limit||Math.abs(z)>limit) return
    extent=Math.max(extent,Math.abs(x),Math.abs(z))
    return [x,z]
  }
  if (Array.isArray(head.points)) for (const point of head.points) {
    if (!Array.isArray(point)||typeof point[0]!=='string'||!/^[A-Z]$/.test(point[0])) continue
    const xy=position(point[1],point[2])
    if (xy) points.push([point[0],...xy])
  }
  // These layouts differ: hulls start with a type; men and bases start with X.
  function contacts(list,kind) {
    if (!Array.isArray(list)) return null
    const result=[], x=kind===1?1:0
    for (const v of list) {
      if (!Array.isArray(v)||v.length!==(kind===0?3:4)) return null
      const xy=position(v[x],v[x+1])
      if (!xy) return null
      result.push(xy)
    }
    return result
  }
  for (const {m,t,team,last,believes} of [...minds.values()].sort((a,b)=>a.m-b.m)) {
    if (!last || last==='-' || previous.get(team)===last) continue
    previous.set(team,last)
    const note={m,team,...decision(last,position),
      believes:['men','hulls','bases'].map((key,kind)=>contacts(believes?.[key],kind))}
    // A pause can leave several different snapshots at exactly the same game time.
    // Never compare with another tick, even one that displays the same MM:SS.
    if (samples.get(m)?.t===t && team!=null) {
      while (frames[index].m<m) index++
      const f=frames[index], counts=[0,0,0]
      for (const [key,,,,wreck] of f.units) {
        const [kind,side,name]=labels[key]
        if (wreck!==1 && side!==team && (kind!==2 || name==='基地')) counts[kind]++
      }
      note.actual=counts.map((n,k)=>f.missing&(1<<k)?null:n)
    }
    diary.push(note)
  }
  return {diary,points,extent}
}

// HP and the wreck flag are independent: even a wreck can report positive HP.
// Keep the first observation and changes only; a missing reading resets the baseline.
function recordHealth(history,track,index,m,key,x,y,hp,wreck) {
  if (track.wreck===1) {
    const loss=track.loss
    if (loss && (!loss.drift || x!==track.x || y!==track.y)) {
      const distance=Math.hypot(x-loss.x,y-loss.y)
      if (!loss.drift || distance>loss.drift.distance) loss.drift={m,x,y,distance}
      track.x=x; track.y=y
    }
  } else if (hp!==track.hp || wreck!==track.wreck) {
    let kind='sample'
    if (wreck===1 && track.wreck===0) kind='loss'
    else if (wreck!==1 && hp!=null && track.hp!=null && hp!==track.hp) kind=hp<track.hp?'damage':'rise'
    const change={key,m,kind,from:track.hp,to:hp,wreck}
    if (kind==='loss') {
      change.x=x; change.y=y
      track.loss=change
    }
    history.push(change)
  }
  track.index=index; track.hp=hp; track.wreck=wreck
}

// A low first reading is not a witnessed escape. Keep the deepest *proven*
// dip per replay key; a later, unproven dip must not replace it.
function recordCloseCall(calls,track,{m,t},end,x,y,hp,wreck) {
  if (track.ambiguous) return
  const live=track.confirmed
  if (wreck!==0 || !(hp>0)) {
    if (live && wreck===1 && (!end || (m<=end.duration && t<=end.t))) live.loss=m
    track.dip=track.confirmed=null
    return
  }
  // A log result alone says nothing about this hull. Require an intact
  // reading in the result second, at or just after MATCH over on both clocks.
  const finish=end && m>=end.duration && m<end.duration+1 && t>=end.t && t-end.t<=2
  if (finish && live && live.finish==null) live.finish=m
  if (end && (m>end.duration || t>end.t)) return

  const dip=track.dip
  if (hp<=20 && track.wreck===0 && (track.hp>20 || hp<(dip ?? live)?.hp)) {
    track.dip={m,hp,from:track.hp,x,y}
    return
  }
  if (!dip) return
  let distance
  if (hp-dip.hp<10) {
    // One jump followed by a stationary marker is not sustained movement.
    const moved=Math.hypot(x-dip.x,y-dip.y)
    if (!dip.step && moved>=5) dip.step={m,x,y}
    // Witness displacement in the late part too: a two-tick sprint followed
    // by fifteen seconds parked at the destination does not qualify.
    if (!dip.late && m-dip.m>=10) dip.late={x,y}
    const step=dip.step
    if (!step || m-dip.m<15 || m-step.m<10 || moved<15 || !finite(moved) ||
        Math.hypot(x-step.x,y-step.y)<5 || Math.hypot(x-dip.late.x,y-dip.late.y)<5) return
    distance=Math.round(moved)
  }
  track.dip=null
  const key=track.key
  if (calls.has(key) && calls.get(key).hp<=dip.hp) return
  const call={key,m:dip.m,hp:dip.hp,from:dip.from,then:m,to:hp}
  if (distance!=null) call.distance=distance
  if (finish) call.finish=m
  calls.set(key,call)
  track.confirmed=call
}

function closeCallText({m,hp,from,then,to,distance,finish,loss}) {
  const turn=distance==null?`${clock(then)}，血量又升到了 ${to}`:
    `又过了 ${Math.floor(then-m)} 秒，到 ${clock(then)} 已离低谷位置约 ${distance} 米，血量 ${to}`
  const outcome=loss!=null?`这次躲过了，${clock(loss)} 还是成了残骸。`:
    finish!=null?`它活到了终场，${clock(finish)} 的采样仍显示未毁。`:'能确认它挺过了这一刻，不能断言它撑到了最后。'
  return `${clock(m)}，血量从 ${from} 掉到 ${hp}。${turn}。${outcome}`
}

export function reduceReplay(source, rounds, onSample) {
  let head, match, skipped=0, repeats=0, partial=0
  const samples = new Map(), minds=new Map()
  for (const line of source.split('\n')) {
    if (!line.trim()) continue
    let row
    try { row=JSON.parse(line) } catch { skipped++; continue }
    if (!head) {
      if (row?.k!=='head' || typeof row.started!=='string' || !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(row.started)) return null
      head=row
      const candidates=rounds.filter(r=>finite(head.t) && Math.abs(r.t-head.t)<0.5 && r.mode===head.mode)
      if (candidates.length===1) match=candidates[0]
      continue
    }
    if (row?.k!=='S' && row?.k!=='M') continue
    if (!finite(row.m) || row.m<0 || row.m>Number.MAX_SAFE_INTEGER/1000 || !finite(row.t) || row.t<head.t-0.5 || (match && row.t>=match.until)) { skipped++; continue }
    if (row.k==='M') {
      const team=[0,1].includes(row.team)?row.team:null, key=`${team}/${row.m}`
      if (!minds.has(key)||minds.get(key).t<=row.t) {
        const last=typeof row.mind==='string'?row.mind.match(/(?:^|\s)last="([^"]*)"(?:\s|$)/)?.[1]:undefined
        minds.set(key,{m:row.m,t:row.t,team,last,believes:row.believes})
      }
      continue
    }
    const prev=samples.get(row.m)
    if (prev) repeats++
    if (!prev || prev.t<=row.t) samples.set(row.m,row)
  }
  if (!samples.size) return null
  const labels=[], ids=new Map(), frames=[], gaps=[], health=[], vehicles=new Map()
  const calls=new Map(), end=match?.end
  let extent=0
  for (const [m,row] of [...samples].sort(([a],[b])=>a-b)) {
    const last=frames.at(-1)
    if (last && m-last.m>2) gaps.push([last.m,m])
    const units=[], seen=new Set()
    let missing=0
    for (const [kind,key] of ['men','veh','str'].entries()) {
      if (!Array.isArray(row[key])) { missing|=1<<kind; continue }
      for (const v of row[key]) {
        if (!Array.isArray(v) || ![0,1].includes(v[1]) || !finite(v[3]) || !finite(v[4])) { missing|=1<<kind; continue }
        const [id,side,type,x,y]=v
        const model=head.hulls?.[type]
        const name=kind===0?'步兵':kind===1?(hulls.has(model)?model:'未知载具'):
          type===-1?'基地':buildings.get(head.sheds?.[type])??'其他建筑'
        const vehicle=kind===1
        const valid=vehicle?Number.isSafeInteger(id) && id>=0 && Number.isSafeInteger(type) && type>=0:finite(id)
        const identity=valid?`${kind}/${side}/${id}/${vehicle?type:''}`:null
        const hp=vehicle && finite(v[5]) && v[5]>=0 && v[5]<=100?v[5]:null
        const wreck=vehicle && (v[6]===0 || v[6]===1)?v[6]:null
        if (identity && seen.has(identity)) {
          if (vehicle) {
            const prior=vehicles.get(identity)
            if (prior.hp!==hp || prior.wreck!==wreck || prior.point[1]!==x || prior.point[2]!==y) {
              prior.ambiguous=true
              calls.delete(prior.key)
            }
          }
          continue
        }
        if (identity) seen.add(identity)
        else missing|=1<<kind
        // A reused native number must not inherit another hull's history or owner.
        let track=vehicle?vehicles.get(identity):null
        let localKey=vehicle?track?.key:ids.get(identity)
        if (localKey==null || (track && (track.index!==frames.length-1 || m-last.m>2 ||
            (track.wreck===1 && wreck!==1) || (track.wreck==null && track.hp===0 && hp>0)))) {
          localKey=labels.length
          labels.push([kind,side,name,!!identity])
          if (identity && vehicle) {
            track={key:localKey,hp:null,wreck:null}
            vehicles.set(identity,track)
          } else if (identity) ids.set(identity,localKey)
        }
        // Dense, local array offsets only; no original identifiers in the archive.
        units.push(hp==null && wreck==null?[localKey,x,y]:[localKey,x,y,hp,wreck])
        if (track) {
          track.point=units.at(-1)
          recordCloseCall(calls,track,row,end,x,y,hp,wreck)
          recordHealth(health,track,frames.length,m,localKey,x,y,hp,wreck)
        }
        if (identity && kind<2) onSample?.(m,localKey,kind,v)
        extent=Math.max(extent,Math.abs(x),Math.abs(y))
      }
    }
    if (missing) partial++
    frames.push({m,units,missing})
  }
  const observations=readDiary(head,minds,samples,frames,labels)
  const closeCalls=[...calls.values()].sort((a,b)=>a.hp-b.hp || a.m-b.m || a.key-b.key)
  for (const call of closeCalls) call.text=closeCallText(call)
  return {started:head.started, mode:['CAMPAIGN','RTS'].includes(head.mode)?head.mode:'未知模式',
    start:match?.t, end:end?.t, result:end?.result??'未见结算', duration:end?.duration,
    half:Math.max(1,extent,observations.extent,finite(head.half)?head.half:0), repeats,skipped,partial,gaps,labels,frames,
    health,closeCalls,mindFrames:minds.size,diary:observations.diary,points:observations.points}
}

export function summarize(game) {
  const {frames,labels}=game, tracks=new Map(), stories=[]
  let closest,peak,basePeak
  for (const [index,f] of frames.entries()) {
    const helicopters=[]
    let vehicles=0,bases=0
    for (const [key,x,y,,wreck] of f.units) {
      const [kind,side,name,stable]=labels[key]
      if (side!==0 || wreck===1) continue
      if (name==='基地') bases++
      if (kind!==1) continue
      vehicles++
      if (!stable) continue
      if (name==='AH-64') {
        for (const [other,a,b] of helicopters) {
          const distance=Math.hypot(x-a,y-b)
          if (!closest || distance<closest.distance) closest={distance,m:f.m,key,other}
        }
        helicopters.push([key,x,y])
      }
      let track=tracks.get(key)
      if (!track) { track={key,name,first:f.m,length:0}; tracks.set(key,track) }
      if (track.index===index-1 && f.m-track.last<=2) track.length+=Math.hypot(x-track.x,y-track.y)
      Object.assign(track,{x,y,index,last:f.m})
    }
    if (!(f.missing&2) && (!peak || vehicles>peak.n)) peak={n:vehicles,m:f.m}
    if (!(f.missing&4) && (!basePeak || bases>basePeak.n)) basePeak={n:bases,m:f.m}
  }
  if (closest) stories.push({title:'双机默契奖',m:closest.m,key:closest.key,other:closest.other,
    text:`两架蓝方 AH-64 同帧平面间距约 ${closest.distance.toFixed(1)} 米，是本局记录中最近的一次。`})
  const ranked=[...tracks.values()].filter(t=>t.length>=1).sort((a,b)=>b.length-a.length)
  for (const [title,t] of [['长途跋涉奖',ranked[0]],['补给接力奖',ranked.find(t=>/^(AMMO )?TRUCK$/.test(t.name))]]) {
    if (!t || (title==='补给接力奖' && t===ranked[0])) continue
    stories.push({title,m:t.last,key:t.key,text:`蓝方 ${t.name} 从 ${clock(t.first)} 首次入镜，到 ${clock(t.last)} 最后一次出现，可连线段合计约 ${Math.round(t.length)} 米，${title==='补给接力奖'?'在卡车中':'在载具中'}最长。`})
  }
  if (basePeak?.n) stories.push({title:'筑城时刻',m:basePeak.m,text:`蓝方基地首次达到观测峰值 ${basePeak.n} 座。`})
  const tail=frames.at(-1)
  const bases=tail.missing&4?null:tail.units.filter(([k])=>labels[k][1]===0 && labels[k][2]==='基地').length
  return {stories,bases,peak}
}

export function bulletin(g) {
  const {peak,bases,stories}=g.summary
  return ['战后军报 ｜ '+g.started+' · '+g.mode,
    g.result+(g.duration!=null?' · 用时 '+clock(g.duration):' · 时长未知'),
    `末次采样 ${clock(g.frames.at(-1).m)}，蓝方基地 ${bases==null?'未知':bases+' 座'}。`,
    peak?`蓝方载具同帧峰值 ${peak.n} 辆 / 架（不含标记已毁的载具），首次出现在 ${clock(peak.m)}。`:'蓝方载具峰值未知。','',
    ...stories.map(s=>`${clock(s.m)} 【${s.title}】${s.text}`),'',
    ...(g.closeCalls??[]).map(c=>`【死神擦肩而过】${g.labels[c.key][1]?'红方':'蓝方'} ${g.labels[c.key][2]} · 回放 #${c.key+1}　${c.text}`),
    `局内秒去重 ${g.repeats} 次，间隔超过 2 秒 ${g.gaps.length} 处，字段不全 ${g.partial} 帧，跳过异常记录 ${g.skipped} 条。`,
    '仅据采样位置，轨迹不跨缺帧或超过 2 秒的间隔。距离为平面估算，不代表开火、击杀、交付或个人战绩。'].join('\n')
}
