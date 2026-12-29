// Original replay keys and capture serials are independent. This join only adds
// labels to the map; no inferred identity flows back into the combat ledger.
export function trackEvidence(rows, players) {
  const owners = new Map(players.map(p=>[`${p.team}/${p.force}`,p.name]))
  const units = new Map(), anchors = new Map(), wrecks = new Map(), direct = new Map()
  const valid = n => Number.isSafeInteger(n) && n >= 0
  function add(index,key,item) {
    if (!index.has(key)) index.set(key,[])
    index.get(key).push(item)
  }
  function observation(index,time,actor,xz,kind) {
    if (!actor || !valid(actor.unit) || !valid(actor.force) || !Array.isArray(xz) || !Number.isFinite(xz[0]) || !Number.isFinite(xz[1])) return
    const obs = {time,actor,x:xz[0],z:xz[1],kind,keys:new Set()}
    add(index,Math.floor(time),obs)
  }
  for (const row of rows) {
    if (row.event==='unit') {
      units.set(row.unit,row)
      if (valid(row.replay_id) && valid(row.unit) && valid(row.force)) {
        const kind = row.category==='vehicle'?1:0
        add(direct,`${kind}/${row.team}/${row.replay_id}`,{actor:row,kind,time:row.sim_time,keys:new Set()})
      }
    } else if (row.event==='anchors' && Array.isArray(row.positions)) {
      for (const pair of row.positions) {
        if (!Array.isArray(pair)) continue
        const a=units.get(pair[0])
        if (a && !valid(a.replay_id)) observation(anchors,row.sim_time,a,pair[1],a.category==='vehicle'?1:0)
      }
    } else if (row.event==='aar_hull' && Number.isFinite(row.native_time)) {
      observation(wrecks,row.native_time,row.victim,row.xz,1)
    }
  }
  let last=-1, close=[], losses=[]
  const near = (index,sec,a,b) => {
    const out = new Map()
    for(let d=-a;d<=b;d++) for (const o of index.get(sec+d)??[]) add(out,`${o.kind}/${o.actor.team}/${o.actor.kind}`,o)
    return out
  }
  function onSample(m,key,kind,v) {
    if (kind>1 || !valid(v[0])) return
    const sec=Math.floor(m)
    if (sec!==last) {
      close=near(anchors,sec,1,1)
      losses=near(wrecks,sec,2,0)
      last=sec
    }
    if (direct.size) {
      for (const o of direct.get(`${kind}/${v[1]}/${v[0]}`)??[]) {
        if (v[2]===o.actor.kind && m>=o.time-1) o.keys.add(key)
      }
    }
    if (!close.size && !losses.size) return
    const group=`${kind}/${v[1]}/${v[2]}`
    for (const o of close.get(group)??[]) {
      if (Math.abs(m-o.time)<=0.55 && Math.hypot(o.x-v[3],o.z-v[4])<=0.25) o.keys.add(key)
    }
    if (kind===1 && v[6]===1) {
      for (const o of losses.get(group)??[]) {
        if (m>=o.time && m<=o.time+2 && Math.hypot(o.x-v[3],o.z-v[4])<=1) o.keys.add(key)
      }
    }
  }
  function links() {
    const candidates=new Map(), claimed=new Map(), ambiguous=new Set()
    for (const [index,method] of [[direct,'id'],[wrecks,'wreck'],[anchors,'anchors']]) {
      for (const batch of index.values()) for (const o of batch) {
        const {unit,team,force}=o.actor
        if (o.keys.size!==1) continue
        const [key]=o.keys, owner=owners.get(`${team}/${force}`) ?? `${team===0?'蓝':'红'}方 ${force+1} 号位`
        const old=candidates.get(unit)
        if (old && (old.key!==key || old.team!==team || old.force!==force)) ambiguous.add(unit)
        if (claimed.has(key) && claimed.get(key)!==unit) {
          ambiguous.add(claimed.get(key)); ambiguous.add(unit)
        }
        claimed.set(key,unit)
        if (!old) candidates.set(unit,{key,team,force,owner,unit,m:o.time,method,first:o,confirmed:method!=='anchors'})
        else if (method==='anchors' && Math.abs(old.m-o.time)>=2 && Math.hypot(old.first.x-o.x,old.first.z-o.z)>=3) old.confirmed=true
      }
    }
    const result=[]
    for (const {key,owner,unit,m,method,confirmed} of candidates.values()) {
      if (confirmed && !ambiguous.has(unit)) result.push({key,owner,unit,m,method})
    }
    return result
  }
  return {onSample,links}
}
