'use strict'
const $=id=>document.getElementById(id)
const clock=m=>[Math.floor(m/60),Math.floor(m%60)].map(n=>String(n).padStart(2,'0')).join(':')
const colors=['#64d3ff','#ff8979'], teams=['蓝方','红方']
async function openReplay() {
  const bytes=Uint8Array.from(atob($('data').textContent),c=>c.charCodeAt(0))
  $('data').remove()
  const json=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  const game=await new Response(json).json()
  const {frames,labels,summary,gaps}=game, tail=frames.at(-1).m
  const ctx=$('field').getContext('2d'), ruler=$('marks').getContext('2d')
  const scale=415/game.half, pos=x=>450+x*scale
  const tracks=new Map(), firstSeen=new Map()
  for (const [i,f] of frames.entries()) {
    for (const [key,x,y] of f.units) {
      if (!labels[key][3]) continue
      if (!tracks.has(key)) tracks.set(key,[])
      tracks.get(key).push({i,x,y,m:f.m})
      if (!firstSeen.has(key)) firstSeen.set(key,f.m)
    }
  }
  const model=k=>teams[labels[k][1]]+' '+labels[k][2]
  const truck=k=>/^(AMMO )?TRUCK$/.test(labels[k][2])
  const visible=k=>$('side').value==='all'||Number($('side').value)===labels[k][1]
  let current=-1, time=0, playing=false, selected=null, pair=null, lastTick, animation
  const result=game.result+(game.duration==null?' · 时长未知':' · '+clock(game.duration))
  $('title').textContent=game.started+'　'+game.mode
  $('result').textContent=result
  $('result').className=game.result==='蓝方胜'?'blue':game.result==='红方胜'?'red':''
  $('report').textContent=game.report
  $('timeline').max=tail
  const peak=summary.peak
  $('proof').textContent=(game.start==null?'未匹配到唯一开局':`同启动 MATCH · t=${game.start}s 开局`+(game.end==null?'，未见胜负':` → ${game.end}s 结算`))+
    `。末帧 ${clock(tail)} 蓝方基地 ${summary.bases??'未知'}。`+(peak?`蓝方载具同帧峰值 ${peak.n}（${clock(peak.m)}）。`:'')+
    `\n${frames.length} 个采样时刻；同秒保留最新 t，合并 ${game.repeats} 帧。缺字段 ${game.partial} 帧，跳过 ${game.skipped} 条。黄条为超过 2 秒的间隔（${gaps.length} 处）。`
  $('limits').textContent='平面坐标，纵轴向下，无地形。点击符号跟踪，白线为最近 90 秒。箭头为载具近 20 秒净位移；黄线为卡车近 90 秒路径；热图为近 60 秒步兵与载具分格停留量（按采样间隔加权）。均不跨断档。基地按建筑类型 −1 统计。消失不等于击毁，位置不证明交战、运输成果或玩家贡献。'
  for (const [a,b] of gaps) {
    ruler.fillStyle='#f1c375'; ruler.fillRect(1200*a/tail,0,Math.max(2,1200*(b-a)/tail),15)
    const btn=document.createElement('button'); btn.textContent=clock(a)+'–'+clock(b)
    btn.onclick=()=>go((a+b)/2); $('gaps').append(btn)
  }
  function choose(key,other=null) {
    selected=key; pair=other
    if (key!=null && !visible(key)) $('side').value='all'
    render()
  }
  for (const s of summary.stories) {
    const btn=document.createElement('button')
    btn.innerHTML=`<b>${clock(s.m)}　${s.title} ↗</b><p>${s.text}</p>`
    btn.onclick=()=>{ $('side').value='all'; go(s.m); choose(s.key??null,s.other??null) }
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
      for (const [k,x,y] of f.units) {
        if (!visible(k)||labels[k][0]===2) continue
        cells[labels[k][1]*900+Math.floor(pos(y)/30)*30+Math.floor(pos(x)/30)]+=dt
      }
    }
    for (const [n,value] of cells.entries()) if (value) {
      ctx.fillStyle=colors[Math.floor(n/900)];ctx.globalAlpha=Math.min(.75,Math.log1p(value)/8)
      ctx.fillRect(n%30*30,Math.floor(n%900/30)*30,30,30)
    }
    ctx.globalAlpha=1
  }
  function path(k,index) {
    const history=tracks.get(k)
    if (!history) return
    let j=history.findLastIndex(p=>p.i===index)
    if (j<0) return
    const end=history[j], follow=k===selected||k===pair, logistics=$('supply').checked&&truck(k)
    let from=end
    ctx.beginPath();ctx.moveTo(pos(end.x),pos(end.y))
    while (j>0) {
      const p=history[j-1], next=history[j]
      if (next.i!==p.i+1 || next.m-p.m>2 || end.m-p.m>90) break
      if (end.m-p.m<=20) from=p
      if (follow||logistics) ctx.lineTo(pos(p.x),pos(p.y))
      else if (end.m-p.m>20) break
      j--
    }
    if (follow||logistics) {
      ctx.strokeStyle=follow?'white':'#f1c375';ctx.lineWidth=follow?3:2;ctx.stroke()
    }
    if ($('arrows').checked && labels[k][0]===1) {
      const dx=(end.x-from.x)*scale, dy=(end.y-from.y)*scale, len=Math.hypot(dx,dy)
      if (len<12) return
      ctx.save();ctx.translate(pos(end.x),pos(end.y));ctx.rotate(Math.atan2(dy,dx))
      ctx.strokeStyle=colors[labels[k][1]];ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(-len,0);ctx.lineTo(-7,0)
      ctx.moveTo(-15,-5);ctx.lineTo(-7,0);ctx.lineTo(-15,5);ctx.stroke();ctx.restore()
    }
  }
  function symbol([k,x,y]) {
    const [kind,side,name]=labels[k], a=pos(x), b=pos(y)
    ctx.fillStyle=colors[side];ctx.strokeStyle='#09151d';ctx.lineWidth=1.5
    if (kind===0) {ctx.beginPath();ctx.arc(a,b,3,0,2*Math.PI);ctx.fill();return}
    if (kind===1) {
      ctx.beginPath();ctx.moveTo(a,b-8);ctx.lineTo(a+7,b);ctx.lineTo(a,b+8);ctx.lineTo(a-7,b);ctx.closePath();ctx.fill();ctx.stroke()
    } else {
      ctx.strokeStyle=colors[side];ctx.lineWidth=2;ctx.strokeRect(a-8,b-8,16,16)
      if (name==='基地') ctx.fillRect(a-4,b-4,8,8)
    }
  }
  function render() {
    grid()
    const f=frames[current], next=frames[current+1]
    const gap=!f || (next && next.m-f.m>2 && time>f.m)
    $('gap').hidden=!gap
    $('track').replaceChildren(new Option('选择在场载具 · 也可点图',''))
    if (gap) {
      $('gap').textContent='无采样 · 下一帧 '+clock(next.m)
      $('counts').textContent='此时兵力未知';$('observation').textContent='采样空档，不插值';$('focus').textContent='';return
    }
    const counts=[[0,0,0,0],[0,0,0,0]]
    if ($('heat').checked) heat(current)
    const options=new Map()
    for (const [k,x,y] of f.units) {
      const [kind,side,name,stable]=labels[k]
      counts[side][kind]++; if(name==='基地') counts[side][3]++
      if (!visible(k)) continue
      if (stable && (kind===1 || k===selected)) {
        const text=`${model(k)} · ${Math.round(x)}, ${Math.round(y)}`
        options.set(k,new Option(text,k))
      }
      if (kind===1 || k===selected) path(k,current)
    }
    for (const u of f.units) if (visible(u[0])) symbol(u)
    for (const u of f.units) if ((u[0]===selected||u[0]===pair)&&visible(u[0])) {
      ctx.strokeStyle='white';ctx.lineWidth=3;ctx.beginPath();ctx.arc(pos(u[1]),pos(u[2]),16,0,2*Math.PI);ctx.stroke()
    }
    $('track').append(...options.values())
    if (selected!=null) {
      if (!options.has(selected)) $('track').add(new Option(model(selected)+' · 未观测',selected))
      $('track').value=selected
    }
    $('focus').textContent=selected==null?'点选单位查看坐标和首次采样时间。':`跟踪 ${model(selected)} · 首见 ${clock(firstSeen.get(selected))}`+(options.has(selected)?'':' · 本帧未观测')
    $('counts').innerHTML=counts.map((c,s)=>`<div class="${s?'red':'blue'}">${teams[s]}　`+['步兵','载具','建筑','其中基地'].map((label,i)=>label+' '+(f.missing&(1<<Math.min(i,2))?'—':c[i])).join('　')+'</div>').join('')
    $('observation').textContent=`采样 ${clock(f.m)} · 格宽约 ${Math.round(game.half/4)} 米`+(f.missing?' · 部分字段缺失':'')
  }
  function seek(value) {
    time=Math.max(0,Math.min(tail,value));$('timeline').value=time
    $('time').textContent=clock(time)+' / '+clock(tail)
    let lo=0,hi=frames.length
    while (lo<hi) {const mid=(lo+hi)>>1;if(frames[mid].m<=time)lo=mid+1;else hi=mid}
    const changed=current!==lo-1; current=lo-1
    if (changed || current<0 || (frames[current+1]?.m-frames[current].m>2)) render()
  }
  function stop() {playing=false;cancelAnimationFrame(animation);$('play').textContent='播放'}
  function go(m) {stop();seek(m)}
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
  $('jump').onsubmit=e=>{e.preventDefault();const [m,s]=$('stamp').value.split(':').map(Number);go(m*60+s)}
  for (const id of ['heat','arrows','supply']) $(id).onchange=render
  $('side').onchange=()=>choose(null)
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
