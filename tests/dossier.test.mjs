import test from 'node:test'
import assert from 'node:assert/strict'
import {deflateRawSync, crc32} from 'node:zlib'
import {loadEditions,renderEdition} from '../dossier.mjs'
import {trackEvidence} from '../tracks.mjs'
import {replayAssets} from '../assets.mjs'

const file=(name,...rows)=>new File([rows.map(r=>JSON.stringify(r)).join('\n')],name)
const head={k:'head',mode:'RTS',started:'2026-12-29 02:50:37',t:39,log:'play_02.log',player:'PRIVATE',hulls:['TRUCK']}
const begin={event:'begin',role:'host',schema:2,started:'2026-12-29T02:50:35',sim_time:0,campaign:false,sides:[{forces:2},{forces:2}]}
const actor={team:0,force:1,unit:170,kind:0,category:'vehicle'}
const wreck={event:'aar_hull',sim_time:456.4,native_time:456.3,victim:actor,victim_team:0,victim_kind:0,xz:[-180,514]}
const host=file('worker.jsonl',begin,{event:'roster',players:[{team:0,force:1,nickname:'竹'}],sim_time:0},wreck,{event:'end',reason:'ended',sim_time:457})
const frame={k:'S',t:511,m:457,veh:[[185,0,0,-180,514,100,1],[170,0,0,-20,383,100,0]],men:[],str:[]}
const rec=file('rec_02_2.jsonl',head,frame)

// Small in-memory fixture uses the same flat deflate members as Save Match Report.
async function zip(files,badCRC=false) {
  const data=[],directory=[]
  let size=0
  for (const f of files) {
    const text=await f.text(),name=Buffer.from(f.name),bytes=Buffer.from(text),body=deflateRawSync(bytes)
    const info=Buffer.alloc(30),central=Buffer.alloc(46)
    info.writeUInt32LE(0x04034b50);info.writeUInt16LE(20,4);info.writeUInt16LE(8,8)
    info.writeUInt32LE(badCRC?0:crc32(bytes),14);info.writeUInt32LE(body.length,18);info.writeUInt32LE(bytes.length,22);info.writeUInt16LE(name.length,26)
    central.writeUInt32LE(0x02014b50);info.copy(central,6,4,30);central.writeUInt32LE(size,42)
    data.push(info,name,body);directory.push(central,name);size+=info.length+name.length+body.length
  }
  const tail=Buffer.alloc(22),table=Buffer.concat(directory)
  tail.writeUInt32LE(0x06054b50);tail.writeUInt16LE(files.length,8);tail.writeUInt16LE(files.length,10)
  tail.writeUInt32LE(table.length,12);tail.writeUInt32LE(size,16)
  return new File([...data,table,tail],'report.zip')
}

test('同图两局只给同一局的采集加轨迹；ZIP 单独导入仍能打开另一场', async()=>{
  const other=file('rec_02_1.jsonl',{...head,started:'2026-12-29 02:26:08',t:1},{...frame,t:11,m:10})
  const logs=new File(['0:00:01.000 MATCH start RTS\n0:00:11.000 MATCH over RED wins after 0:10\n0:00:39.000 MATCH start RTS\n0:08:31.000 MATCH over BLUE wins after 7:37\nPRIVATE_CHAT'],'play_02.log')
  const archive=await zip([other,rec,logs,new File(['PRIVATE'],'notes.txt')])
  const saved=await loadEditions([archive])
  assert.equal(saved.editions.length,2)
  assert.equal(saved.open(1).game.result,'红方胜')
  const merged=await loadEditions([archive,host])
  assert.equal(merged.editions.length,1)
  const edition=merged.open()
  assert.equal(edition.game.result,'蓝方胜')
  assert.deepEqual(edition.game.links,[{m:456.3,key:0,owner:'竹',unit:170,method:'wreck'}])
  assert.equal(edition.report.coverage.hullKnown,0)
  assert.doesNotMatch(JSON.stringify(edition.game),/PRIVATE|play_02|rec_02/)
  assert.doesNotMatch(await renderEdition(edition,replayAssets()),/PRIVATE_CHAT/)
  await assert.rejects(loadEditions([other,host]),/拒绝合并/)
  const adjacent=file('rec_02_3.jsonl',{...head,started:'2026-12-29 02:51:07'},frame)
  await assert.rejects(loadEditions([await zip([rec,adjacent]),file('worker.jsonl',begin)]),/多场候选/)
  await assert.rejects(loadEditions([host,rec,file('rec_01_battle_1.jsonl',{...head,map_seed:12},frame)]),/多场候选/)
  await assert.rejects(loadEditions([await zip([other]),host]),/没有与本场/)
  await assert.rejects(loadEditions([await zip([rec],true)]),/ZIP/)
  await assert.rejects(loadEditions([new File(['bad'],'bad.zip')]),/ZIP/)
  const shifted=file('rec_02_5.jsonl',{...head,started:'2026-12-29 02:50:57'},frame)
  assert.deepEqual((await loadEditions([host,shifted])).open().game.links,[])
  const mismatch=await loadEditions([host,file('rec_03_1.jsonl',head,{...frame,m:123})])
  assert.throws(()=>mismatch.open(),/结算时间/)
})

test('窗口单独配沙盘不套用房主时钟或授予击杀；同时选房主只补名册与开局时间',async()=>{
  const client={...begin,role:'client',started:head.started.replace(' ','T'),sim_time:730}
  const loss={event:'vehicle_loss',sim_time:739,unit:170,victim:actor}
  const local=file('window.jsonl',client,{...wreck,sim_time:739},loss,{event:'end',reason:'ended',sim_time:1209})
  const {report,game}=(await loadEditions([local,rec])).open()
  assert.ok(report.observation)
  assert.deepEqual(report.events.map(e=>[e.type,e.time,e.source]),[['loss',9,null]])
  assert.deepEqual(game.links,[])
  const late=file('received.jsonl',{...begin,started:'2026-12-29T02:49:33'},wreck,{event:'end',reason:'ended',sim_time:457})
  await assert.rejects(loadEditions([late,rec]),/拒绝合并/)
  await assert.rejects(loadEditions([late,local,file('rec_03_1.jsonl',{...head,started:'2026-12-29 02:49:35'},frame)]),/拒绝合并/)
  await assert.rejects(loadEditions([late,file('campaign.jsonl',{...client,campaign:true},loss)]),/拒绝合并/)
  const merged=(await loadEditions([late,local,rec])).open()
  assert.equal(merged.report.observation,false)
  assert.deepEqual(merged.report.events.map(e=>[e.type,e.time]),[['hull',456.3]])
  assert.deepEqual(merged.game.links,[])
  const worker=file('rec_02_battle_1.jsonl',head,frame)
  const onHost=(await loadEditions([host,local,worker])).open()
  assert.equal(onHost.game.links[0].method,'wreck')
  await assert.rejects(loadEditions([local,file('rec_03_1.jsonl',{...head,started:'2026-12-29 02:51:02'},frame)]),/拒绝合并/)
})

test('重叠残骸、同一条轨迹有多个认领者、直接编号与空间证据冲突都不标注',()=>{
  const other={...wreck,victim:{...actor,unit:88}}
  for(const [rows,dual] of [[[wreck],true],[[wreck,other],false],[[wreck,{...actor,event:'unit',sim_time:5,replay_id:170}],false]]) {
    const e=trackEvidence(rows,[])
    e.onSample(457,0,1,frame.veh[0]);e.onSample(457,1,1,dual?[170,0,0,-180,514,0,1]:frame.veh[1])
    assert.deepEqual(e.links(),[])
  }
})

test('无回放编号时定点重合不足以认人，需不同时间和位置的独立证据',()=>{
  const rows=[{event:'unit',...actor,category:'soldier'},...[[5,0],[10,0],[15,12]].map(([sim_time,x])=>({event:'anchors',sim_time,positions:[[170,[x,0]]]}))]
  const e=trackEvidence(rows,[{team:0,force:1,name:'竹'}])
  for (const m of [5,10]) e.onSample(m,9,0,[200,0,0,0,0,100,0])
  assert.deepEqual(e.links(),[])
  e.onSample(15.1,9,0,[200,0,0,12,0,100,0])
  assert.deepEqual(e.links(),[{m:5,key:9,owner:'竹',unit:170,method:'anchors'}])
})
