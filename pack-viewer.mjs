import {readFileSync,writeFileSync} from 'node:fs'
import {replayAssets} from './assets.mjs'

// Keep the CLI and the offline picker on the same parser, counters and page.
function embed(file, entries) {
  const src = readFileSync(new URL(file,import.meta.url),'utf8')
  const body = src.replace(/^import \{[^}]+\} from '\.\/[^']+'$/gm,'').replace(/^export /gm,'').replace(/<\/script/gi,'<\\/script')
  return `const {${entries}}=(()=>{${body}\nreturn {${entries}}})();`
}
const version=JSON.parse(readFileSync(new URL('dfl/plugins/battle_reports/plugin.json',import.meta.url),'utf8')).version

function picker() {
  const choose = document.querySelector('input')
  const status = document.querySelector('output')
  const save = document.querySelector('a')
  const preview = document.querySelector('iframe')
  const list = document.querySelector('select')
  const picked = document.getElementById('files')
  const add = document.getElementById('add')
  let url = '', ticket = 0, files=[], collection
  function reset() {
    save.hidden = preview.hidden = true
    preview.removeAttribute('src')
    if (url) URL.revokeObjectURL(url)
    url=''
    return ++ticket
  }
  async function display() {
    const n=reset()
    try {
      const edition=collection.open(list.selectedIndex)
      const html=await renderEdition(edition,assets)
      if (n!==ticket) return
      const {game,report}=edition
      url=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'}))
      save.download='Defilade-'+(game?.started??report.started).replace(/[^\dT-]/g,'-')+'.html'
      save.href=preview.src=url
      save.hidden=preview.hidden=false
      status.textContent=[
        report?.observation ? '本机观测，非房主战绩。' : report ? (report.complete?'已记录结算。':'未见结算，只显示已采集事件。') : '仅原版快照，不推断玩家归属。',
        game ? (game.mindFrames ? `将领决策 ${game.diary.length} 条。` : '未见 AI 思维快照，可追加同局房主 rec_*_battle_*.jsonl。') : '',
        report ? '分享前请确认玩家昵称。' : ''
      ].join('')
    } catch (err) {
      if (n===ticket) status.textContent='无法生成：'+err.message
    }
  }
  list.onchange=display
  async function load() {
    const n=reset()
    list.hidden=true
    list.replaceChildren()
    picked.textContent=files.map(f=>f.name).join(' · ')
    add.hidden=!files.length
    if (!files.length) { status.textContent='';return }
    status.textContent='正在本机读取…'
    try {
      const next=await loadEditions(files)
      if (n!==ticket) return
      collection=next
      for (const label of next.editions) list.add(new Option(label))
      list.hidden=list.length===1
      await display()
    } catch (err) {
      if (n===ticket) status.textContent='无法导入：'+err.message
    }
  }
  choose.onchange=()=>{
    if (!choose.files.length) return
    files=Array.from(choose.files)
    choose.value=''
    load()
  }
  add.onchange=()=>{
    files.push(...add.files)
    add.value=''
    load()
  }
}

writeFileSync(process.argv[2], `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-src blob:; img-src data:; base-uri 'none'; form-action 'none'">
<!--
${readFileSync(new URL('LICENSE',import.meta.url),'utf8')}
-->
<title>战报生成器 · Defilade</title><style>
*{box-sizing:border-box}body{color:#ebe9dd;background:#111c20;font:16px/1.6 system-ui,sans-serif;margin:0}main{max-width:1120px;padding:26px 5vw;margin:auto}small{color:#c8ae73;letter-spacing:.2em}h1{font-size:26px;margin:4px 0}code{overflow-wrap:anywhere;color:#a0dbcb;user-select:all}p,output{font-size:14px;color:#b9c8cb}input{max-width:100%;padding:4px 0}input::file-selector-button,a{color:#102529;background:#c5e0d6;padding:9px 18px;border-radius:3px;border:0;text-decoration:none;font-weight:bold;cursor:pointer}a{background:#ebc683}output{display:block;margin:10px 0;min-height:1em}iframe{width:100%;height:86vh;border:none}details{margin:1em 0}summary{cursor:pointer;color:#ebc683;font-size:14px}
select,input,button{max-width:100%;font:inherit}select{padding:7px;margin-right:8px}#files{font-size:12px;color:#b2c4c6;overflow-wrap:anywhere}label{display:block;margin:10px 0}label:has([hidden]){display:none}a{display:inline-block}a[hidden]{display:none}
</style><main><small>DEFILADE　/　BATTLE REPORTS　${version}</small><h1>把这一局带回去</h1>
<p>原版 ZIP 看沙盘；联机 JSONL 看战绩。组合导入可核对轨迹。文件只在本机处理，请分享导出的 HTML，不要发原始日志。</p>
<label>新建复盘　<input type="file" multiple accept=".jsonl,.zip,.log" aria-label="选择本局战报"></label>
<label>追加同局　<input hidden id="add" type="file" multiple accept=".jsonl,.zip,.log" aria-label="追加同局文件"></label>
<p id="files"></p><select hidden aria-label="选择回放场次"></select><a hidden download>保存单场战报</a><output aria-live="polite"></output>
<details open><summary>到哪里找文件？</summary><p>原版「保存战报」在桌面，自动保存位于桌面的 Defilade reports。一个 ZIP 可能有多场，可切换。</p>
<p>游戏数据目录：<code>%APPDATA%\\Godot\\app_userdata\\Defilade</code>。在其中按需选择：</p>
<p>· <code>battle_reports\\rounds</code>：房主或收到的联机战报。<br>· <code>battle_reports\\local</code>：只选 window 可看本机损失，不判击杀。与同局 worker 或 received 二选一配对时，窗口只补名册和开局时间。军籍和换乘需 worker。<br>· <code>play_logs</code>：同局 <code>rec_*.jsonl</code> 补充回放，可附同名时段的 play 日志判定胜负。若原版 ZIP 不含房主回放，追加后在上方选「房主进程」。</p></details>
<details><summary>安装、同步与旧版采集</summary><p>先退出游戏。需要已安装的 DFL API 2（例如 Dynamic Teams 1.1.3 随附的版本）。将压缩包内的 dfl 文件夹合并到游戏根目录，确认存在 dfl/plugins/battle_reports/plugin.json。无需替换 DLL、修改 Dynamic Teams 或安装 DefiladeSE。退出游戏后，在 battle_reports 插件目录放入空文件 OFF 可停用；放入 LOCAL_ONLY 只采集本机，不同步。</p><p>房主开房后，有插件的成员会自动订阅。未安装者无需操作。房主文件名带 host，成员文件名带 received。战后等几秒再退房；未收到结算不能认作整局。没有收到同步文件时，请房主直接导出分享。昵称来自本机名册，不在战果通道传输；不确定归属的席位不会猜名字。</p><p>旧采集器：在 coop_diagnostics/battles 同时选中同一局的 worker 和 window 文件。仅可使用匹配的本机窗口补昵称，切勿跨局混用。</p></details></main>
<iframe title="单场战报预览" sandbox="allow-scripts allow-downloads" hidden></iframe><script type="module">
const assets=${JSON.stringify(replayAssets()).replaceAll('<','\\u003c')};
${embed('rounds.mjs','pairRounds')}
${embed('incidents.mjs','incidentLog')}
${embed('life-stories.mjs','lifeStories')}
${embed('front-stories.mjs','frontStories')}
${embed('joint-stories.mjs','jointStories')}
${embed('brief.mjs','battleBrief')}
${embed('native-evidence.mjs','reconcileNative')}
${embed('ledger.mjs','summarizeBattle')}
${embed('report-page.mjs','renderReport')}
${embed('replay.mjs','reduceReplay,matches,summarize,bulletin')}
${embed('native-zip.mjs','readNativeZip')}
${embed('tracks.mjs','trackEvidence')}
${embed('dossier.mjs','loadEditions,renderEdition')}
(${picker.toString()})();</script></html>`)
