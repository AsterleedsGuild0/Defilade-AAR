'use strict'
const $=id=>document.getElementById(id)
const clock=m=>[Math.floor(m/60),Math.floor(m%60)].map(n=>String(n).padStart(2,'0')).join(':')
const colors=['#64d3ff','#ff8979'], teams=['蓝方','红方']
async function openReplay() {
  const bytes=Uint8Array.from(atob($('data').textContent),c=>c.charCodeAt(0))
  $('data').remove()
  const json=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  const game=await new Response(json).json()
  const {frames,labels,summary,gaps,diary=[],points=[],health=[]}=game, lastSample=frames.at(-1).m
  const tail=Math.max(lastSample,diary.at(-1)?.m??0)
  $('archive').hidden=!!game.embedded
  const ctx=$('field').getContext('2d'), ruler=$('marks').getContext('2d')
  const scale=415/game.half, pos=x=>450+x*scale
  const tracks=new Map(), firstSeen=new Map(), links=new Map()
  for (const link of game.links??[]) {
    if (!links.has(link.key)) links.set(link.key,[])
    links.get(link.key).push(link)
  }
  for (const [i,f] of frames.entries()) {
    for (const [key,x,y] of f.units) {
      if (!labels[key][3]) continue
      if (!tracks.has(key)) tracks.set(key,[])
      tracks.get(key).push({i,x,y,m:f.m})
      if (!firstSeen.has(key)) firstSeen.set(key,f.m)
    }
  }
  function model(k) {
    const owners=links.get(k)
    return `${teams[labels[k][1]]} ${labels[k][2]} · 回放 #${k+1}`+(owners?.length===1?` · ${owners[0].owner}`:'')
  }
  const truck=k=>/^(AMMO )?TRUCK$/.test(labels[k][2])
  const visible=k=>$('side').value==='all'||Number($('side').value)===labels[k][1]
  let current=-1, time=0, playing=false, selected=null, pair=null, lastTick, animation
  let active=-1, overlay=false, gap=false
  const result=game.result+(game.duration==null?' · 时长未知':' · '+clock(game.duration))
  $('title').textContent=game.started+'　'+game.mode
  $('result').textContent=result
  $('result').className=game.result==='蓝方胜'?'blue':game.result==='红方胜'?'red':''
  $('report').textContent=game.report
  $('timeline').max=tail
  const peak=summary.peak
  $('proof').textContent=(game.start==null?'未匹配到唯一开局':`同启动 MATCH · t=${game.start}s 开局`+(game.end==null?'，未见胜负':` → ${game.end}s 结算`))+
    `。末帧 ${clock(lastSample)} 蓝方基地 ${summary.bases??'未知'}。`+(peak?`蓝方载具同帧峰值 ${peak.n}（${clock(peak.m)}）。`:'')+
    `\n${frames.length} 个采样时刻；局内时间相同保留最新 t，合并 ${game.repeats} 帧。缺字段 ${game.partial} 帧，跳过 ${game.skipped} 条。黄条为超过 2 秒的间隔（${gaps.length} 处）。`
  $('limits').textContent='平面坐标，纵轴向下，无地形。点击符号跟踪，白线为最近 90 秒。箭头为载具近 20 秒净位移；黄线为卡车近 90 秒路径；热图为近 60 秒步兵与载具分格停留量（按采样间隔加权）。均不跨断档。兵力、热图和蓝方故事不计已标记的残骸。基地按建筑类型 −1 统计。消失不等于击毁，位置不证明交战、运输成果或玩家贡献。'
  for (const [a,b] of gaps) {
    ruler.fillStyle='#f1c375'; ruler.fillRect(1200*a/tail,0,Math.max(2,1200*(b-a)/tail),15)
    const btn=document.createElement('button'); btn.textContent=clock(a)+'–'+clock(b)
    btn.onclick=()=>go((a+b)/2); $('gaps').append(btn)
  }
  const histories=new Map(), eventButtons=new Map(), historyButtons=new Map()
  const changeNames={damage:'受损',loss:'损失',rise:'血量回升'}
  const models=new Set()
  for (const [kind,,name] of labels) if (kind===1) models.add(name)
  for (const name of [...models].sort()) $('vehicleModel').add(new Option(name,name))
  for (const row of health) {
    if (!histories.has(row.key)) histories.set(row.key,[])
    histories.get(row.key).push(row)
  }
  function locate(m,key) {
    go(m)
    if (selected!==key || pair!=null) choose(key)
    if (matchMedia('(max-width:950px)').matches) $('field').scrollIntoView({block:'start'})
  }
  function changeButton(row,full) {
    const {m,key,kind,from,to,wreck}=row
    const btn=document.createElement('button')
    const reading=kind==='sample'?(wreck===1?'已毁 · ':'')+`血量 ${to??'未知'}`:
      `${changeNames[kind]} ${from??'—'} → ${to??'—'}`
    btn.textContent=`${clock(m)}　${reading}`+(full?` · ${model(key)}`:'')
    btn.dataset.m=m; btn.dataset.kind=kind; btn.dataset.key=key
    btn.onclick=()=>locate(m,key)
    return btn
  }
  let highlighted
  function highlight(row) {
    if (highlighted===row) return
    for (const buttons of [eventButtons,historyButtons]) {
      buttons.get(highlighted)?.removeAttribute('aria-current')
      buttons.get(row)?.setAttribute('aria-current','time')
    }
    highlighted=row
  }
  function showCloseCalls(name) {
    const list=document.createDocumentFragment()
    for (const call of game.closeCalls) {
      const {key,m,then,finish,loss}=call
      if (!visible(key) || (name && labels[key][2]!==name)) continue
      const card=document.createElement('article')
      const title=document.createElement('strong'), text=document.createElement('p')
      title.textContent=model(key)
      title.className=labels[key][1]?'red':'blue'
      text.textContent=call.text
      card.append(title,text)
      function jumpTo(time,label) {
        const btn=document.createElement('button')
        btn.textContent=`${clock(time)} ${label}`
        btn.dataset.key=key; btn.dataset.m=time
        btn.onclick=()=>locate(time,key)
        card.append(btn)
      }
      jumpTo(m,'看低谷')
      jumpTo(then,call.distance==null?'看回升':'看位移')
      if (loss!=null) jumpTo(loss,'看损失')
      else if (finish!=null && finish!==then) jumpTo(finish,'看终场')
      list.append(card)
    }
    const count=list.childElementCount
    $('closeStatus').textContent=count?`按阵营和型号筛出 ${count} 段，血量越低越靠前。点击时间跟踪载具。`:
      '当前阵营和型号下，没有证据充分的脱险片段。'
    $('closeCalls').replaceChildren(list)
  }
  function filterHealth() {
    const name=$('vehicleModel').value, kind=$('healthKind').value
    showCloseCalls(name)
    const list=document.createDocumentFragment()
    const totals={damage:0,loss:0,rise:0}
    let hasHP=false,hasFlag=false
    eventButtons.clear()
    for (const row of health) {
      if (!visible(row.key) || (name && labels[row.key][2]!==name)) continue
      if (row.to!=null) hasHP=true
      if (row.wreck!=null) hasFlag=true
      if (row.kind==='sample') continue
      totals[row.kind]++
      if (kind && row.kind!==kind) continue
      const btn=changeButton(row,true)
      if (row===highlighted) btn.setAttribute('aria-current','time')
      eventButtons.set(row,btn); list.append(btn)
    }
    $('healthEvents').replaceChildren(list)
    $('healthStatus').textContent=(hasHP?`受损 ${totals.damage} · 血量回升 ${totals.rise}`:'未记录有效血量')+
      (hasFlag?` · 损失 ${totals.loss}`:' · 无有效损毁标记')+(eventButtons.size?'':'。当前筛选没有可定位的变化。')
  }
  $('vehicleModel').onchange=$('healthKind').onchange=filterHealth
  filterHealth()
  function showHistory(key) {
    highlight(null)
    historyButtons.clear()
    $('healthDetail').hidden=labels[key]?.[0]!==1
    if ($('healthDetail').hidden) return
    const rows=histories.get(key)??[], end=rows.at(-1)
    const loss=end?.kind==='loss'?end:null
    $('historyTitle').textContent=`${model(key)} · `+(rows.some(r=>r.to!=null)?'血量记录':'血量未知')
    const list=document.createDocumentFragment()
    for (const row of rows) {
      const btn=changeButton(row,false)
      historyButtons.set(row,btn); list.append(btn)
    }
    $('healthHistory').replaceChildren(list)
    $('beforeLoss').hidden=!loss
    $('afterLoss').hidden=!loss?.drift
    if (!loss) {
      $('drift').textContent=end?.wreck===1?'观测到残骸，无法确认损失时刻。':''
      return
    }
    const {m,x,y,drift}=loss
    $('drift').textContent=`${clock(m)} 损失采样点 (${x}, ${y})。`+(drift?
      `毁后最远平面位移 ${drift.distance.toFixed(1)} 米，${clock(drift.m)} 到达 (${drift.x}, ${drift.y})。`:
      '无连续的后续残骸采样，毁后位移未知。')
    const start=tracks.get(key).find(p=>p.m>=m-15)
    $('beforeLoss').textContent=`${clock(start.m)} 回看损失前轨迹`
    $('beforeLoss').onclick=()=>locate(start.m,key)
    if (drift) $('afterLoss').onclick=()=>locate(drift.m,key)
  }
  const methods={id:'编号核对',anchors:'位置核对',wreck:'战损位置核对'}
  function choose(key,other=null) {
    selected=key; pair=other
    if (key!=null && !visible(key)) { $('side').value='all'; filterHealth() }
    const related=links.get(key)
    $('links').hidden=!related
    $('links').textContent=related?related.map(l=>`${clock(l.m)}　回放 #${key+1} ↔ 采集器 #${l.unit} · ${l.owner}（${methods[l.method]??'位置核对'}）`).join('\n')+
      '\n仅用于核对轨迹与采集器归属，不判定战果。':''
    showHistory(key)
    render()
  }
  const heading=d=>`${clock(d.m)}　${teams[d.team]??'阵营未知'} AI · ${d.text}`+(d.target?` (${d.target.join(', ')})`:'')
  $('mindStatus').textContent=!game.mindFrames?'未记录有效的 AI 快照（M），无法还原将领意图或认知。':
    diary.length?`${game.mindFrames} 帧 AI 快照（M） · ${diary.length} 条意图变化。以下是 AI 的判断，并非战况通报。`:'有 AI 快照（M），但没有可用的行动记录。'
  $('decisions').hidden=!diary.length
  for (const [index,d] of diary.entries()) {
    const btn=document.createElement('button')
    btn.textContent=heading(d);btn.dataset.m=d.m
    btn.onclick=()=>{
      go(d.m,index)
      if (matchMedia('(max-width:950px)').matches) $('field').scrollIntoView({block:'center'})
    }
    $('entries').append(btn)
    ruler.fillStyle='#d3a2ff';ruler.fillRect(1197*d.m/(tail||1),0,3,15)
  }
  function compare(index) {
    const rows=$('entries').children
    rows[active]?.removeAttribute('aria-current')
    rows[index]?.setAttribute('aria-current','time')
    const d=diary[index]
    if (!d) { $('comparison').textContent='尚未出现意图变化。';return }
    const totals=values=>['步兵','载具','基地'].map((s,i)=>`${s} ${values[i]??'—'}`).join('　')
    const enemy=d.team==null?'阵营未知':teams[1-d.team]
    const actual=d.actual?`日记同帧实况（${enemy}）　${totals(d.actual)}`:
      d.team==null?'未确认 AI 阵营，不对照实况。':'没有同时刻、同采集帧的实况，不作对照。'
    $('comparison').textContent=`最近一条 · ${heading(d)}\n${actual}\nAI 认知（${enemy}）　${totals(d.believes.map(v=>v?.length))}`
  }
  for (const s of summary.stories) {
    const btn=document.createElement('button')
    const title=document.createElement('b'), text=document.createElement('p')
    title.textContent=`${clock(s.m)}　${s.title} ↗`; text.textContent=s.text
    btn.append(title,text)
    btn.onclick=()=>{ if ($('side').value!=='all') { $('side').value='all'; filterHealth() } go(s.m); choose(s.key??null,s.other??null) }
    $('stories').append(btn)
  }
  if (!summary.stories.length) $('stories').textContent='没有足够的装备或基地采样。'
  function grid() {
    ctx.fillStyle='#0c1a23';ctx.fillRect(0,0,900,900)
    ctx.lineWidth=1;ctx.font='16px Consolas';ctx.strokeStyle='#263d49';ctx.fillStyle='#8ca8b7'
    for (let i=0;i<=8;i++) {
      const p=35+i*830/8
      ctx.beginPath();ctx.moveTo(p,35);ctx.lineTo(p,865);ctx.moveTo(35,p);ctx.lineTo(865,p);ctx.stroke()
      if (i<8) {ctx.fillText(String.fromCharCode(65+i),p+48,24);ctx.fillText(i+1,12,p+58)}
    }
    ctx.fillText('100 m',35,890);ctx.fillRect(100,883,100*scale,3)
    ctx.fillText('X →   Z ↓',760,890)
  }
  function heat(i) {
    const cells=new Float32Array(2*30*30), now=frames[i].m
    for (let j=i;j>=0 && now-frames[j].m<60;j--) {
      const f=frames[j], dt=j===i?1:frames[j+1].m-f.m
      if (dt>2) break
      for (const [k,x,y,,wreck] of f.units) {
        if (wreck===1||!visible(k)||labels[k][0]===2) continue
        cells[labels[k][1]*900+Math.floor(pos(y)/30)*30+Math.floor(pos(x)/30)]+=dt
      }
    }
    for (const [n,value] of cells.entries()) if (value) {
      ctx.fillStyle=colors[Math.floor(n/900)];ctx.globalAlpha=Math.min(.75,Math.log1p(value)/8)
      ctx.fillRect(n%30*30,Math.floor(n%900/30)*30,30,30)
    }
    ctx.globalAlpha=1
  }
  function path(k,index,wreck) {
    const history=tracks.get(k), follow=k===selected||k===pair
    if (!history || (!follow && wreck===1)) return
    const logistics=$('supply').checked&&truck(k)
    if (!follow && !logistics && !$('arrows').checked) return
    let j=index-history[0].i
    if (history[j]?.i!==index) j=history.findLastIndex(p=>p.i===index)
    if (j<0) return
    const end=history[j]
    const loss=wreck===1?histories.get(k)?.at(-1):null
    if (loss?.drift) {
      ctx.save();ctx.setLineDash([5,4]);ctx.lineWidth=3;ctx.strokeStyle='#f1c375'
      ctx.beginPath();ctx.moveTo(pos(loss.x),pos(loss.y));ctx.lineTo(pos(loss.drift.x),pos(loss.drift.y));ctx.stroke()
      ctx.restore()
    }
    let from=end
    ctx.beginPath();ctx.moveTo(pos(end.x),pos(end.y))
    while (j>0) {
      const p=history[j-1], next=history[j]
      if (next.i!==p.i+1 || next.m-p.m>2 || end.m-p.m>90) break
      if (end.m-p.m<=20) from=p
      if (loss && next.m>loss.m) ctx.moveTo(pos(p.x),pos(p.y))
      else if (follow||logistics) ctx.lineTo(pos(p.x),pos(p.y))
      else if (end.m-p.m>20) break
      j--
    }
    if (follow||logistics) {
      ctx.strokeStyle=follow?'white':'#f1c375';ctx.lineWidth=follow?3:2;ctx.stroke()
    }
    if (wreck!==1 && $('arrows').checked && labels[k][0]===1) {
      const dx=(end.x-from.x)*scale, dy=(end.y-from.y)*scale, len=Math.hypot(dx,dy)
      if (len<12) return
      ctx.save();ctx.translate(pos(end.x),pos(end.y));ctx.rotate(Math.atan2(dy,dx))
      ctx.strokeStyle=colors[labels[k][1]];ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(-len,0);ctx.lineTo(-7,0)
      ctx.moveTo(-15,-5);ctx.lineTo(-7,0);ctx.lineTo(-15,5);ctx.stroke();ctx.restore()
    }
  }
  function symbol([k,x,y,,wreck]) {
    const [kind,side,name]=labels[k], a=pos(x), b=pos(y)
    ctx.fillStyle=colors[side];ctx.strokeStyle='#09151d';ctx.lineWidth=1.5
    if (kind===0) {ctx.beginPath();ctx.arc(a,b,3,0,2*Math.PI);ctx.fill();return}
    if (wreck===1) {
      ctx.strokeStyle=colors[side];ctx.lineWidth=2
      ctx.beginPath();ctx.moveTo(a-4,b-4);ctx.lineTo(a+4,b+4);ctx.moveTo(a+4,b-4);ctx.lineTo(a-4,b+4);ctx.stroke()
    } else if (kind===1) {
      ctx.beginPath();ctx.moveTo(a,b-8);ctx.lineTo(a+7,b);ctx.lineTo(a,b+8);ctx.lineTo(a-7,b);ctx.closePath();ctx.fill();ctx.stroke()
    } else {
      ctx.strokeStyle=colors[side];ctx.lineWidth=2;ctx.strokeRect(a-8,b-8,16,16)
      if (name==='基地') ctx.fillRect(a-4,b-4,8,8)
    }
  }
  function annotations() {
    ctx.save()
    ctx.font='bold 20px Consolas';ctx.lineWidth=4;ctx.strokeStyle='#09151d';ctx.fillStyle='#f1c375'
    for (const [name,x,z] of points) {
      const a=pos(x), b=pos(z)
      ctx.strokeRect(a-3,b-3,6,6);ctx.fillRect(a-3,b-3,6,6)
      ctx.strokeText(name,a+10,b-10);ctx.fillText(name,a+10,b-10)
    }
    const d=overlay?diary[active]:null
    const showBeliefs=d?.actual && $('beliefs').checked && d.believes.some(v=>v?.length)
    $('intention').hidden=!d?.target && !showBeliefs
    if (!$('intention').hidden) $('intention').textContent=`${clock(d.m)} · ${teams[d.team]??'阵营未知'} AI`+
      (d.target?' · 金色准星为意图目标':'')+(!d.actual?' · 无同帧对照':'')+(showBeliefs?' · 紫圈为认知，并非实况':'')
    if (showBeliefs) {
      ctx.strokeStyle='#d3a2ff';ctx.lineWidth=2.5;ctx.setLineDash([5,3])
      for (const [kind,contacts] of d.believes.entries()) if (contacts) for (const [x,z] of contacts) {
        ctx.beginPath();ctx.arc(pos(x),pos(z),8+kind*3,0,2*Math.PI);ctx.stroke()
      }
      ctx.setLineDash([])
    }
    if (d?.target) {
      ctx.translate(pos(d.target[0]),pos(d.target[1]))
      ctx.beginPath();ctx.arc(0,0,22,0,2*Math.PI)
      for (let i=0;i<4;i++) { ctx.moveTo(12,0);ctx.lineTo(32,0);ctx.rotate(Math.PI/2) }
      ctx.lineWidth=6;ctx.strokeStyle='#09151d';ctx.stroke()
      ctx.lineWidth=3;ctx.strokeStyle='#f1c375';ctx.stroke()
    }
    ctx.restore()
  }
  function render() {
    grid()
    const f=frames[current], next=frames[current+1]
    $('gap').hidden=!gap
    $('vehicleReadout').hidden=true
    const rows=histories.get(selected)
    const change=rows && !gap?rows[indexAt(rows)]:null
    highlight(change && change.m===f.m?change:null)
    $('track').replaceChildren(new Option('选择载具或关联步兵 · 也可点图',''))
    if (gap) {
      annotations()
      $('gap').textContent=next?'无实况采样 · 下一帧 '+clock(next.m):'已超出实况采样范围'
      $('counts').textContent='此时兵力未知';$('observation').textContent='采样空档，不插值';$('focus').textContent='';return
    }
    const counts=[[0,0,0,0],[0,0,0,0]]
    if ($('heat').checked) heat(current)
    const options=new Map()
    let focus=''
    for (const [k,x,y,hp,wreck] of f.units) {
      const [kind,side,name,stable]=labels[k]
      if (wreck!==1) counts[side][kind]++
      if (name==='基地') counts[side][3]++
      if (!visible(k)) continue
      if (stable && (kind===1 || k===selected || links.has(k))) {
        const state=kind===1?` · ${wreck===1?'已毁 · ':''}血量 ${hp??'未知'}`:''
        const text=`${model(k)}${state} · ${Math.round(x)}, ${Math.round(y)}`
        options.set(k,new Option(text,k))
        if (k===selected) {
          focus=text
          if (kind===1) {
            $('vehicleReadout').hidden=false
            $('vehicleReadout').textContent=model(k)+state+(change?.drift?` · 金虚线：毁后最远位移 ${change.drift.distance.toFixed(1)} 米`:'')
          }
        }
      }
      if (kind===1 || k===selected) path(k,current,wreck)
    }
    for (const u of f.units) if (visible(u[0])) symbol(u)
    for (const u of f.units) if ((u[0]===selected||u[0]===pair)&&visible(u[0])) {
      ctx.strokeStyle='white';ctx.lineWidth=3;ctx.beginPath();ctx.arc(pos(u[1]),pos(u[2]),16,0,2*Math.PI);ctx.stroke()
    }
    annotations()
    $('track').append(...options.values())
    if (selected!=null) {
      if (!options.has(selected)) $('track').add(new Option(model(selected)+' · 未观测',selected))
      $('track').value=selected
    }
    $('focus').textContent=selected==null?'点选单位查看坐标和首次采样时间。':`跟踪 ${focus||model(selected)+' · 本帧未观测'} · 首见 ${clock(firstSeen.get(selected))}`
    $('counts').replaceChildren(...counts.map((c,s)=>{
      const line=document.createElement('div')
      line.className=s?'red':'blue'
      line.textContent=teams[s]+'　'+['步兵','载具','建筑','其中基地'].map((label,i)=>label+' '+(f.missing&(1<<Math.min(i,2))?'—':c[i])).join('　')
      return line
    }))
    $('observation').textContent=`采样 ${clock(f.m)} · 格宽约 ${Math.round(game.half/4)} 米`+(f.missing?' · 部分字段缺失':'')
  }
  function indexAt(rows) {
    let lo=0,hi=rows.length
    while (lo<hi) {const mid=(lo+hi)>>1;if(rows[mid].m<=time)lo=mid+1;else hi=mid}
    return lo-1
  }
  function seek(value,entry) {
    time=Math.max(0,Math.min(tail,value));$('timeline').value=time
    $('time').textContent=clock(time)+' / '+clock(tail)
    const i=indexAt(frames), j=entry??indexAt(diary), f=frames[i], d=diary[j]
    const missing=!f || time>lastSample || (time>f.m && frames[i+1]?.m-f.m>2)
    const show=!!d && (d.m===time || (!missing && d.m===f.m && !!d.actual))
    if (j!==active) compare(j)
    if (current===i && active===j && gap===missing && overlay===show) return
    current=i;active=j;gap=missing;overlay=show
    render()
  }
  function stop() {playing=false;cancelAnimationFrame(animation);$('play').textContent='播放'}
  function go(m,entry) {stop();seek(m,entry)}
  function tick(now) {
    seek(time+(now-lastTick)*Number($('speed').value)/1000);lastTick=now
    if (time>=tail) stop();else animation=requestAnimationFrame(tick)
  }
  $('play').onclick=()=>{
    if (playing) return stop()
    if (time>=tail) seek(0)
    playing=true;lastTick=performance.now();$('play').textContent='暂停';animation=requestAnimationFrame(tick)
  }
  $('timeline').oninput=e=>go(Number(e.target.value))
  $('prev').onclick=()=>go(frames[Math.max(0,time>frames[current]?.m?current:current-1)].m)
  $('next').onclick=()=>go(frames[Math.min(frames.length-1,current+1)].m)
  function jump() {
    if (!$('stamp').reportValidity()) return
    const [m,s]=$('stamp').value.split(':').map(Number)
    if (Number.isFinite(m*60+s)) go(m*60+s)
  }
  $('jump').querySelector('button').onclick=jump
  $('stamp').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();jump()}}
  for (const id of ['heat','arrows','supply','beliefs']) $(id).onchange=render
  $('side').onchange=()=>{ choose(null); filterHealth() }
  $('clear').onclick=()=>choose(null)
  $('track').onfocus=stop
  $('track').onchange=e=>choose(e.target.value===''?null:Number(e.target.value))
  $('field').onclick=e=>{
    if (!$('gap').hidden) return
    stop();const ratio=900/$('field').clientWidth
    let best=19,key=null
    for (const [k,x,y] of frames[current].units) if (visible(k)&&labels[k][3]) {
      const d=Math.hypot(pos(x)-e.offsetX*ratio,pos(y)-e.offsetY*ratio)
      if (d<best) {best=d;key=k}
    }
    choose(key)
  }
  $('export').onclick=()=>{
    const url=URL.createObjectURL(new Blob(['\ufeff',game.report],{type:'text/plain;charset=utf-8'}))
    const link=document.createElement('a');link.download='战后军报_'+game.started.replace(/:/g,'-')+'.txt';link.href=url;link.click()
    setTimeout(()=>URL.revokeObjectURL(url),10000)
  }
  const story=summary.stories[0]
  seek(story?.m??frames[0].m);choose(story?.key??null,story?.other??null)
}
openReplay().catch(()=>{$('title').textContent='无法展开采样，请用新版 Edge 或 Chrome 打开，或重新生成。'})
