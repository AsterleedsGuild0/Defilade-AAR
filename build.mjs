import {readFileSync,writeFileSync,readdirSync,mkdirSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync} from 'node:zlib'
import {matches,reduceReplay,summarize,bulletin,clock} from './replay.mjs'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const dir=join(process.env.APPDATA,'Godot','app_userdata','Defilade','play_logs')
const read=file=>readFileSync(file,'utf8')
const style=read('style.css'), viewer=read('viewer.html'), script=read('viewer.js')
const page=(title,body)=>`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'"><title>${title} · 战后复盘</title><style>${style}</style><body>${body}</body></html>`
const records=[], logs=new Map()
mkdirSync('archive',{recursive:true})
for (const file of readdirSync(dir)) {
  const name=file.match(/^rec_(\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d(?:_battle)?)_(\d+)\.jsonl$/)
  if (!name) continue
  const log=join(dir,`play_${name[1]}.log`)
  if (!logs.has(log)) logs.set(log,existsSync(log)?matches(read(log)):[])
  const g=reduceReplay(read(join(dir,file)),logs.get(log))
  if (!g) { console.warn('跳过缺少有效头部或采样的记录'); continue }
  g.summary=summarize(g)
  g.report=bulletin(g)
  const base=g.started.replace(/:/g,'-').replace(' ','_')+'_'+name[2]+(name[1].endsWith('_battle')?'_battle':'')
  const packed=gzipSync(JSON.stringify(g),{level:3}).toString('base64')
  const html=viewer+`<script type="application/octet-stream" id="data">${packed}</script><script>${script}</script>`
  writeFileSync(`archive/${base}.html`,page(g.started,html))
  writeFileSync(`archive/${base}.txt`,'\ufeff'+g.report)
  records.push({base,started:g.started,mode:g.mode,result:g.result,duration:g.duration,last:g.frames.at(-1).m,bases:g.summary.bases})
}
records.sort((a,b)=>b.started.localeCompare(a.started))
const count=result=>records.filter(r=>r.result===result).length
const cards=records.map(r=>`<article class="record"><a href="${r.base}.html"><time>${r.started}</time><small>${r.mode}</small><b class="${r.result==='蓝方胜'?'blue':r.result==='红方胜'?'red':''}">${r.result}</b><span>${r.duration==null?'采样至 '+clock(r.last):'用时 '+clock(r.duration)}</span><span>末帧蓝方基地 ${r.bases??'—'}</span><strong>复盘 →</strong></a><a href="${r.base}.txt" download>军报 ↓</a></article>`).join('')
writeFileSync('archive/index.html',page('战役档案',`<main class="archive"><small>DEFILADE　/　AFTER ACTION</small><h1>战役档案</h1><p>共 ${records.length} 份记录　·　<span class="blue">蓝方胜 ${count('蓝方胜')}</span>　·　<span class="red">红方胜 ${count('红方胜')}</span>　·　未见结算 ${count('未见结算')}</p><p class="note">按记录开局时间倒序。未见结算不判负；不同视角可能重复记录同一战斗。只分享单场军报可点右侧下载。</p>${cards||'暂无有效采样'}</main>`))
console.log(`已生成 ${records.length} 份复盘及军报，蓝方胜 ${count('蓝方胜')}，红方胜 ${count('红方胜')}，未见结算 ${count('未见结算')}`)
