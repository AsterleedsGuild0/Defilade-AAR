import {readNativeZip} from './native-zip.mjs'
import {pairRounds} from './rounds.mjs'
import {summarizeBattle} from './ledger.mjs'
import {renderReport} from './report-page.mjs'
import {reduceReplay,matches,summarize,bulletin} from './replay.mjs'
import {trackEvidence} from './tracks.mjs'

function header(text) {
  const line = text.match(/[^\s\uFEFF][^\n]*/)?.[0]
  try { return JSON.parse(line) } catch { throw new Error('首行不是有效的战报或回放。') }
}

// Pair only local observations, never merge two simulations or borrow a later
// round just because the map seed and players happen to be identical.
export async function loadEditions(files) {
  const logs=new Map(), captures=[], replays=[]
  function accept({name,text},archive) {
    if (name.endsWith('.log')) {
      const match=matches(text)
      if (logs.has(name) && JSON.stringify(logs.get(name))!==JSON.stringify(match)) throw new Error('同名运行日志给出不同的对局，请分开导入。')
      logs.set(name,match)
      return
    }
    const h=header(text)
    if (h?.k==='head') {
      if (!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(h.started) || !Number.isFinite(h.t)) throw new Error('回放没有有效的开局时间。')
      replays.push({text,h,archive,worker:/_battle_\d+\.jsonl$/.test(name)})
    } else if (h?.event==='begin' && !archive) captures.push(text)
    else throw new Error('仅支持原版战报 ZIP、回放、同名 play 日志或联机采集 JSONL。')
  }
  for (const f of files) {
    if (/\.zip$/i.test(f.name)) {
      for (const entry of await readNativeZip(f)) accept(entry,true)
    } else accept({name:f.name,text:await f.text()},false)
  }
  const [rows,roster,windowHead]=captures.length ? pairRounds(captures) : [[],[]]
  const report = rows.length ? summarizeBattle(rows,roster) : null
  if (!replays.length && !report) throw new Error('请选择战报或回放，不能单独导入运行日志。')
  const options=[]
  for (const {text,h,archive,worker} of replays) {
    const rounds=logs.get(h.log)??[]
    const started=h.started.replace(' ','T')
    if (report) {
      const delta=Date.parse(started)-Date.parse(report.started)
      // A local replay starts with the window, not necessarily the remote
      // worker. Never relax the worker's clock check on wall time alone.
      const localClock=report.observation ? report.started : windowHead?.started
      const sameWindow=!worker && !!localClock && Math.abs(Date.parse(started)-Date.parse(localClock))<=2000
      const sameTime=report.observation ? sameWindow : !worker && windowHead ?
        sameWindow && Math.abs(delta)<=(report.complete ? 180000 : 45000) : Math.abs(delta)<=45000
      const campaign=rows[0].campaign ?? windowHead?.campaign
      const sameMode=typeof campaign!=='boolean' || h.mode===(campaign?'CAMPAIGN':'RTS')
      if (!sameTime || !sameMode) {
        if (archive) continue
        throw new Error('回放与房主开局时间或模式不一致，已拒绝合并。')
      }
    }
    if (report && options.some(o=>o.worker===worker || o.seed!==h.map_seed)) {
      throw new Error('发现多场候选，无法确认对应关系。请只选同局的一份 rec 回放和采集记录。')
    }
    options.push({started,text,rounds,worker,seed:h.map_seed})
  }
  if (replays.length && !options.length) throw new Error('压缩包中没有与本场采集匹配的回放。')
  options.sort((a,b)=>Number(b.worker)-Number(a.worker) || b.started.localeCompare(a.started))
  const editions=options.map(({started,worker})=>`${started.replace('T',' ')} · ${worker?'房主进程':'原版回放'}`)
  if (!options.length) editions.push(report.observation?'本机观测':'联机军报')
  return {editions,report,open(index=0) {
    if (!options.length) return {report}
    const option=options[index]
    if (!option) throw new Error('请选择要复盘的场次。')
    // A paired window is a different simulation. Its wall-clock start permits
    // side-by-side viewing, never a join on the host's unit numbers or ticks.
    const independentWindow = !option.worker && (windowHead || Math.abs(Date.parse(option.started)-Date.parse(report?.started))>2000)
    const evidence=report && !report.observation && !independentWindow ? trackEvidence(rows,report.players) : null
    const game=reduceReplay(option.text,option.rounds,evidence?.onSample)
    if (!game) throw new Error('回放中没有有效的战场采样。')
    if (report?.complete && !report.observation && Math.abs((game.duration??game.frames.at(-1).m)-report.duration)>15) throw new Error('回放和房主结算时间不符，请检查场次或单独导入。')
    game.links=evidence?.links()??[]
    game.embedded=true
    game.summary=summarize(game)
    game.report=bulletin(game)
    return {report,game}
  }}
}

async function encodeGame(game) {
  const compressed=new Blob([JSON.stringify(game)]).stream().pipeThrough(new CompressionStream('gzip'))
  const bytes=new Uint8Array(await new Response(compressed).arrayBuffer())
  const pieces=[]
  for (let i=0;i<bytes.length;i+=24576) pieces.push(btoa(String.fromCharCode(...bytes.subarray(i,i+24576))))
  return pieces.join('')
}

export async function renderEdition({report,game},assets) {
  if (!game) return renderReport(report)
  const policy=`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; frame-src 'self' blob:; base-uri 'none'; form-action 'none'">`
  const head=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${policy}<title>${game.started} · 战术复盘</title>`
  const replay=`${head}<style>${assets.style}</style><body>${assets.viewer}<script type="application/octet-stream" id="data">${await encodeGame(game)}</script><script>${assets.script}</script></body></html>`
  if (!report) return replay
  const attr=s=>s.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;')
  const title=report.observation?'本机观测':'战绩与军籍'
  return `${head}<style>
body{margin:0;background:#151f28;color:#fff5df;font:14px system-ui;overflow:hidden}nav{display:flex;align-items:center;gap:12px;padding:0 14px;height:48px}strong{letter-spacing:.1em}span{margin-left:auto;color:#b6c9cd;font-size:12px}button{font:inherit;cursor:pointer;background:none;color:#fff;border:1px solid transparent;padding:6px 10px;border-radius:5px}button[aria-pressed=true]{color:#1b2027;background:#f4c669;font-weight:700}iframe{position:absolute;top:48px;left:0;width:100%;height:calc(100% - 48px);border:none}iframe[aria-hidden=true]{visibility:hidden}@media(max-width:650px){nav{gap:4px;padding:0 6px}strong{display:none}button{padding:6px}span{font-size:11px}}
</style><nav><strong>DEFILADE</strong><button aria-pressed="true">${title}</button><button aria-pressed="false">沙盘与将领</button><span>轨迹关联 ${game.links.length} · 决策 ${game.diary.length}</span></nav>
<iframe title="${title}" sandbox="allow-scripts" srcdoc="${attr(renderReport(report))}"></iframe>
<iframe title="沙盘与将领" sandbox="allow-scripts allow-downloads" aria-hidden="true" srcdoc="${attr(replay)}"></iframe>
<script>const buttons=document.querySelectorAll('button'),framesList=document.querySelectorAll('iframe');buttons.forEach((btn,i)=>btn.onclick=()=>buttons.forEach((b,j)=>{b.setAttribute('aria-pressed',i===j);framesList[j].setAttribute('aria-hidden',i!==j)}))</script></html>`
}
