import {mkdirSync,readFileSync,readdirSync,statSync,writeFileSync} from 'node:fs'
import {basename,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {loadEditions,renderEdition} from './dossier.mjs'
import {replayAssets} from './assets.mjs'

const files = process.argv.slice(2)
if (!files.length) {
  const dir = join(process.env.APPDATA, 'Godot','app_userdata','Defilade','battle_reports','rounds')
  const recent = readdirSync(dir).filter(f=>f.endsWith('.jsonl')).map(f=>join(dir,f))
    .map(path=>({path,time:statSync(path).mtimeMs})).sort((a,b)=>b.time-a.time)
  if (!recent.length) throw new Error('尚无本地或房主同步的战报。')
  files.push(recent[0].path)
}
const collection = await loadEditions(files.map(f=>new File([readFileSync(f)],basename(f))))
const dir = fileURLToPath(new URL('archive/attributed/',import.meta.url))
mkdirSync(dir,{recursive:true})
const base = basename(files[0]).replace(/\.(jsonl|log|zip)$/i,'')
for (const [index,title] of collection.editions.entries()) {
  const {report,game} = collection.open(index)
  const suffix = game ? `-${game.started.replace(/[: ]/g,'-')}-${index+1}` : ''
  const target = join(dir,base+suffix+'.html')
  writeFileSync(target,await renderEdition({report,game},game && replayAssets()))
  console.log(target,title,report?.coverage??'',game ? `轨迹关联 ${game.links.length} · 决策 ${game.diary.length}` : '')
}
