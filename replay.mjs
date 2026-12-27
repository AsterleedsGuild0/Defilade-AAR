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

export function reduceReplay(source, rounds) {
  let head, match, skipped=0, repeats=0, partial=0
  const samples = new Map()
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
    if (row?.k!=='S') continue
    if (!finite(row.m) || row.m<0 || !finite(row.t) || row.t<head.t-0.5 || (match && row.t>=match.until)) { skipped++; continue }
    const prev=samples.get(row.m)
    if (prev) repeats++
    if (!prev || prev.t<=row.t) samples.set(row.m,row)
  }
  if (!samples.size) return null
  const labels=[], ids=new Map(), frames=[], gaps=[]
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
        const identity=finite(id)?`${kind}/${side}/${id}/${kind===1?name:''}`:null
        if (identity && seen.has(identity)) continue
        if (identity) seen.add(identity)
        if (!identity) missing|=1<<kind
        if (!ids.has(identity)) {
          if (identity) ids.set(identity,labels.length)
          labels.push([kind,side,name,!!identity])
        }
        // Dense, local array offsets only; no original identifiers in the archive.
        units.push([ids.get(identity)??labels.length-1,x,y])
        extent=Math.max(extent,Math.abs(x),Math.abs(y))
      }
    }
    if (missing) partial++
    frames.push({m,units,missing})
  }
  const end=match?.end
  return {started:head.started, mode:['CAMPAIGN','RTS'].includes(head.mode)?head.mode:'未知模式',
    start:match?.t, end:end?.t, result:end?.result??'未见结算', duration:end?.duration,
    half:Math.max(1,extent,finite(head.half)?head.half:0), repeats,skipped,partial,gaps,labels,frames}
}

export function summarize(game) {
  const {frames,labels}=game, tracks=new Map(), stories=[]
  let closest,peak,basePeak
  for (const [index,f] of frames.entries()) {
    const helicopters=[]
    let vehicles=0,bases=0
    for (const [key,x,y] of f.units) {
      const [kind,side,name,stable]=labels[key]
      if (side!==0) continue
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
    peak?`蓝方载具同帧峰值 ${peak.n} 辆 / 架，首次出现在 ${clock(peak.m)}。`:'蓝方载具峰值未知。','',
    ...stories.map(s=>`${clock(s.m)} 【${s.title}】${s.text}`),'',
    `局内秒去重 ${g.repeats} 次，间隔超过 2 秒 ${g.gaps.length} 处，字段不全 ${g.partial} 帧，跳过异常记录 ${g.skipped} 条。`,
    '仅据采样位置，轨迹不跨缺帧或超过 2 秒的间隔。距离为平面估算，不代表开火、击杀、交付或个人战绩。'].join('\n')
}
