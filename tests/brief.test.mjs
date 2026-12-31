import test from 'node:test'
import assert from 'node:assert/strict'
import {summarizeBattle} from '../ledger.mjs'
import {battleBrief} from '../brief.mjs'

const begin = {event:'begin',role:'host',sim_time:100}
const blue = {category:'soldier',kind:1,team:0,force:0,unit:10}
const red = {category:'soldier',kind:3,team:1,force:0,unit:22}
const truck = {category:'vehicle',kind:2,team:1,force:0,unit:33}
const down = {event:'aar_down',attribution:'native',epoch:0,index:0,source:blue,victim:red,sim_time:110}
const text = card => `${card.title} ${card.detail}`

test('the same force ordinal on opposite sides has separate stories; a linked death is not another down', () => {
  const report = summarizeBattle([begin,down,down,
    {event:'soldier_death',victim:red,sim_time:115,preceding_down:{epoch:0,index:0}},
    {...down,index:1,source:{...blue,kind:0},victim:{...red,unit:24},sim_time:120},
    {...down,index:2,victim:{...red,unit:25},sim_time:130},
    {...down,index:3,source:{...blue,unit:11,force:1,affiliation:'ai'},sim_time:140},
    {...down,index:4,attribution:'unknown',source:null,impact:blue,sim_time:150}])
  const {players} = battleBrief(report,new Set(['1:0','0:0']))
  assert.deepEqual(players.map(p=>[p.team,p.force]),[[0,0],[1,0]])
  assert.match(players[0].title,/机枪手 #10.*击倒 2 次/)
  assert.match(players[0].detail,/00:10.*#22.*00:30.*#25.*击倒 3 次.*其中 1 次.*阵亡/)
  assert.match(players[1].detail,/被击倒 5 次.*阵亡 1 次/)
  assert.doesNotMatch(players.map(text).join(''),/击杀|歼灭|获胜/)
  assert.deepEqual(battleBrief(report,new Set()).players,[])
})

test('a timed swing and a cross-minute peak ignore journal backfills, while losses need no shooter', () => {
  const report = summarizeBattle([begin,
    {...down,index:1,source:red,victim:blue,sim_time:159},
    {...down,index:2,source:red,victim:blue,sim_time:161},
    {...down,index:3,sim_time:225}, {...down,index:4,sim_time:255},
    {...down,index:5,sim_time:256,native_time:70},
    {event:'vehicle_loss',victim:truck,sim_time:240},
    {event:'aar_hull',victim:{...truck,unit:34},attribution:'unknown',sim_time:241},
    {event:'end',reason:'ended',sim_time:340}])
  const {overview,players} = battleBrief(report,new Set(['0:0','1:0']))
  const story = overview.map(text).join('\n')
  assert.match(story,/蓝方.*红方.*02:00.*蓝方倒地 2 次.*红方 2 次/)
  assert.match(story,/倒地 2 次.*00:59 至 01:01/)
  assert.match(story,/载具损失 2 辆.*02:20 至 02:21.*红方/)
  assert.doesNotMatch(story,/00:00/)
  assert.doesNotMatch(players.map(text).join(''),/击毁/)
  assert.match(players[1].detail,/损失载具 2 辆/)
})

test('a client reports observed outcomes and explicit rescues, never impact credit or a candidate rescue', () => {
  const helper = {...red,force:1,unit:23}
  const recovery = {event:'soldier_recovered',victim:red,rescuer:helper,rescue_basis:'observed',sim_time:120}
  const report = summarizeBattle([{...begin,role:'client'},down,
    {event:'soldier_down',victim:red,impact:blue,sim_time:110},recovery,
    {...recovery,rescue_basis:'explicit',sim_time:140},
    {event:'vehicle_loss',victim:truck,sim_time:160}])
  const {overview,players} = battleBrief(report,new Set(['0:0','1:0','1:1']))
  assert.match(text(overview[0]),/本机观测.*恢复 2 次/)
  assert.match(players[1].detail,/恢复 2 次.*损失载具 1 辆/)
  assert.match(text(players[2]),/军医 #23.*救起 1 人次.*00:40.*#22/)
  assert.doesNotMatch(players.map(text).join(''),/击倒|击毁/)
  assert.doesNotMatch(text(players[2]),/00:20/)
})

test('undated contributions do not become opening events or a claim about the outcome', () => {
  const report = summarizeBattle([begin,{...down,event:'aar_hull',victim:truck,native_time:80}])
  const {overview,players} = battleBrief(report,new Set(['0:0']))
  assert.match(text(players[0]),/击毁载具 1 辆.*没有可靠时间/)
  assert.doesNotMatch([...overview,...players].map(text).join(''),/00:00|开局|胜利|结算得分/)
})
