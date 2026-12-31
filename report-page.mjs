// Only the ledger's display fields cross into HTML. Filter keys are local ordinals.
export function renderReport(report) {
  const {players, units, events, coverage: c, duration, started, complete} = report
  const observation = report.observation === true
  const edition = observation ? '本机观测 · 非房主战绩' : '战地军报'
  const nonce = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('')
  const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
  const two = n => String(n).padStart(2, '0')
  function clock(seconds, precise = false) {
    const ms = Math.round(seconds * 1000)
    return two(Math.floor(ms / 60000)) + ':' + two(Math.floor(ms / 1000) % 60) + (precise ? '.' + String(ms % 1000).padStart(3, '0') : '')
  }
  const period = (start, end) => `<time>${clock(start, true)}</time>${end > start ? ` – <time>${clock(end, true)}</time>` : ''}`
  const playerKey = a => `${a.team}/${a.force}`
  const unitKey = a => `${playerKey(a)}/${a.unit}`
  const playerIds = new Map(players.map((p, i) => [playerKey(p), i]))
  const unitIds = new Map(units.map((u, i) => [unitKey(u), i]))
  const known = a => a && a.team >= 0 && a.force >= 0
  const playerId = a => known(a) ? playerIds.get(playerKey(a)) ?? '' : ''
  const unitId = a => a && a.unit >= 0 ? unitIds.get(unitKey(a)) ?? '' : ''
  const side = a => ['蓝方', '红方'][a.team] ?? (a.team >= 0 ? `阵营 ${esc(a.team + 1)}` : '阵营未知')
  const number = a => a.unit >= 0 ? `#${esc(a.unit)}` : '编号未知'
  const kind = a => esc(a.kind || '单位未知')
  const owner = a => esc(a.name || '归属未知')
  const name = a => `<bdi class="name">${owner(a)}</bdi>`
  const displayName = a => a.name?.startsWith(side(a) + ' ') && /^(蓝方|红方) (AI \d+|\d+ 号位)$/.test(a.name) ? esc(a.name.slice(3)) : owner(a)
  const squad = a => `<span class="side">${side(a)}</span> <bdi class="name">${displayName(a)}</bdi>`
  const label = a => `<span class="serial">${number(a)}</span> ${kind(a)}`
  function follow(a, text) {
    const p = playerId(a), u = unitId(a)
    const team = a.team === 0 ? 'blue' : a.team === 1 ? 'red' : 'neutral'
    if (p === '' && u === '') return `<span class="${team}">${text}</span>`
    return `<button class="track ${team}" data-p="${p}" data-u="${u}" title="追踪${u === '' ? '指挥官' : '单位'}的交战记录">${text}</button>`
  }

  // An earlier attacker was itself destroyed by the owner of its previous target.
  // Require two distinct, fully attributed hull events, not just matching names.
  function counterstrike() {
    const shots = new Map()
    for (const e of events) {
      const {source, victim} = e
      if (e.type !== 'hull' || !known(source) || !known(victim) || source.team === victim.team) continue
      if (victim.unit >= 0) {
        const first = shots.get(`${unitKey(victim)}:${playerKey(source)}`)
        if (first && first.time < e.time) return [first, e]
      }
      if (source.unit >= 0) shots.set(`${unitKey(source)}:${playerKey(victim)}`, e)
    }
  }
  const leaders = metric => units.filter(u => u.unit >= 0 && u[metric] > 0).sort((a, b) => b[metric] - a[metric] || a.unit - b.unit).slice(0, 3)
  const shooters = observation ? [] : leaders('downs'), hunters = observation ? [] : leaders('hulls')
  function headline() {
    const pair = counterstrike()
    if (pair) {
      const [first, last] = pair, target = last.victim
      return `<small>交锋特写　/　反击</small><h2>${name(last.source)} 打了回来</h2>
        <p><time>${clock(first.time, true)}</time>　${name(first.source)} 的 ${label(first.source)} 击毁了${name(first.victim)}的 ${label(first.victim)}。<br>
        <time>${clock(last.time, true)}</time>　${name(last.source)} 的 ${label(last.source)} 击毁了这台 ${label(target)}。</p>
        ${follow(target, `回看 ${number(target)} 的交锋 →`)}`
    }
    const ace = hunters[0] ?? shooters[0]
    if (ace) return `<small>交锋特写　/　${ace.hulls ? '载具猎手' : '火力尖兵'}</small>
      <h2>${name(ace)} 的 ${label(ace)}</h2><p>这支单位击倒步兵 ${esc(ace.downs)} 次，其中 ${esc(ace.linked)} 次随后传来阵亡记录；另击毁载具 ${esc(ace.hulls)} 辆。</p>
      ${follow(ace, `回看 ${number(ace)} 的交锋 →`)}`
    return `<small>前线来电</small><h2>${events.length ? '战损有迹，火力来源待查' : '尚无交战记录'}</h2>
      <p>${events.length ? '目前没有可归到具体单位的战果。可在交战记录中查阅受击方与时间。' : '这份记录中没有可供复盘的事件，不能据此判断战况。'}</p>`
  }

  function rhythm() {
    const step = [1, 2, 5, 10, 15, 30, 60, 120, 300].find(n => duration <= n * 40) ?? Math.ceil(duration / 40)
    const bars = Array.from({length: Math.max(1, Math.ceil(duration / step))}, () => ({down: 0, hull: 0}))
    let peak = 0
    for (const {time, type} of events) {
      if (type !== 'down' && type !== 'hull' && type !== 'loss') continue
      const bin = bars[Math.min(bars.length - 1, Math.floor(time / step))]
      bin[type === 'down' ? 'down' : 'hull']++
      peak = Math.max(peak, bin.down + bin.hull)
    }
    const chart = peak && bars.map(({down, hull}, i) => {
      const h = down * 90 / peak, v = hull * 90 / peak
      return `<g><title>${clock(i * step)} 起：击倒 ${down}，载具损失 ${hull}</title><rect x="${10*i}" y="${100-h}" width="8" height="${h}"/><rect x="${10*i}" y="${100-h-v}" width="8" height="${v}" fill="#f38d61"/></g>`
    })
    return `<figure><figcaption>交火密度 <span>每 ${step} 秒 · 峰值 ${peak} 次</span></figcaption>
      ${peak ? `<svg viewBox="0 0 ${bars.length * 10} 100" preserveAspectRatio="none" role="img" aria-label="按时间堆叠的击倒与载具损失次数">${chart.join('')}</svg>` : '<p>暂无击倒或载具损失记录</p>'}
      <div class="axis"><time>00:00</time><span>击倒 ${esc(c.down)} 次</span><span>载具损失 ${esc(c.hull)} 辆</span><time>${clock(duration)}</time></div></figure>`
  }

  function standings() {
    if (!players.length) return '<p>暂无可比较的指挥官记录。</p>'
    const rows = players.slice().sort((a, b) => a.team - b.team || b.downs - a.downs || b.hulls - a.hulls)
    return `<table><thead><tr><th>指挥官</th><th>击倒</th><th>后亡</th><th>击毁</th><th>阵亡</th><th>损车</th><th>恢复</th></tr></thead>
      <tbody>${rows.map((p, i) => `<tr${i && rows[i-1].team !== p.team ? ' class="divider"' : ''}><th scope="row">${follow(p, squad(p))}</th>${['downs','linked','hulls','deaths','losses','recovered'].map(k => `<td>${esc(p[k])}</td>`).join('')}</tr>`).join('')}</tbody></table>`
  }
  function column(title, list, metric) {
    return `<div><h3>${title}</h3>${list.length ? list.map(a => `<div class="ace">${follow(a, `${squad(a)}<br>${label(a)}`)}<strong>${esc(a[metric])}</strong></div>`).join('') : '<p>暂无可归属战果</p>'}</div>`
  }
  function actor(a, missing) {
    return a ? follow(a, `${squad(a)} <span class="role">${label(a)}</span>`) : `<span class="muted">${missing}</span>`
  }
  const verbs = observation ? {death:'阵亡', recovered:'恢复', loss:'载具损失'} :
    {down: '击倒', hull: '击毁', death: '阵亡', recovered: '恢复', loss: '载具损失'}
  const stories = observation ? [] : report.stories || []
  function briefings() {
    if (!report.brief) return ''
    const {overview, players: portraits} = report.brief
    const cards = portraits.map(card => {
      return `<article class="portrait">
        <div class="story-text"><strong>${follow(card, squad(card))} · ${esc(card.force + 1)} 号位</strong>
          <h3>${esc(card.title)}</h3><p>${esc(card.detail)}</p></div>
        <button class="copy-brief">复制个人战报</button></article>`
    }).join('')
    const deaths = new Map()
    let extra = 0
    for (const e of events) if (e.type === 'death') {
      const team = side(e.victim)
      deaths.set(team, (deaths.get(team) ?? 0) + 1)
      if (e.nativeDeath) extra++
    }
    if (!cards && !overview.length && !deaths.size) return ''
    return `<section class="stories" id="briefings"><h2>${observation ? '本机观测摘要' : '战况速览'}</h2>
      ${deaths.size ? `<p>阵亡　${[...deaths].map(([team,n]) => `${team} ${n} 人`).join('　·　')}${extra ? `（含原生军籍补录 ${extra} 人，未分配给玩家）` : ''}</p>` : ''}
      <div class="bursts">${overview.map(b => `<article class="burst"><h3>${esc(b.title)}</h3><p>${esc(b.detail)}</p></article>`).join('')}</div>
      ${cards ? `<h2>个人战报</h2><p class="note">只列名册能确认的玩家。点击姓名追踪交战，转发前请核对昵称。</p>
        <output id="brief-status" aria-live="polite"></output><div class="portraits">${cards}</div>` : ''}
    </section>`
  }
  function fieldNotes() {
    if (!stories.length) return ''
    const titles = {life:'一个小兵的一生',rival:'宿敌',revenge:'复仇者',recovery:'医学奇迹',
      rescue:'跨队救援',answer:'队友的回击',relay:'又碰上了他',
      comeback:'救他值不值',raid:'短时突袭',finale:'最后一分钟',oddity:'兼职选手',
      opposition:'对手列传',crossing:'命运的交叉点'}
    const options = Object.entries(titles).map(([type,title]) => {
      const count = stories.filter(s => s.type === type).length
      return count ? `<option value="${type}">${title} · ${count}</option>` : ''
    })
    function clue(e) {
      if (e.type === 'recovered' && e.rescueBasis === 'explicit' && e.helper) {
        return `<li><time>${clock(e.time,true)}</time> ${actor(e.helper)} 救起 ${actor(e.victim)}</li>`
      }
      const from = e.source ? `${actor(e.source)} ${e.type === 'death' ? '此前击倒' : verbs[e.type]} ` :
        e.type === 'down' || e.type === 'hull' ? '来源未知 · ' : ''
      const result = e.type === 'death' && e.source ? ' · 后阵亡' : e.source ? '' : ` · ${verbs[e.type]}`
      return `<li><time>${clock(e.time,true)}</time> ${from}${actor(e.victim,'受击方未知')}${result}</li>`
    }
    function feature({type,title,body,focus,events:rows}, i) {
      return `<article class="dispatch" data-column="${esc(type)}"${i >= 6 ? ' hidden' : ''}>
        <small>${titles[type]}</small>
        <div class="story-text"><h3>${esc(title)}</h3><p>${esc(body)}</p></div>
        <div class="byline">${follow(focus,`追踪 ${number(focus)} · ${owner(focus)}`)}<button class="copy-story">复制故事</button></div>
        <details><summary>关键记录 · ${rows.length} 条</summary><ol>${rows.map(clue).join('')}</ol></details>
      </article>`
    }
    return `<section class="stories" id="field-notes"><div class="pager"><h2>战场小人物</h2>
      <select id="columns" aria-label="战报栏目">${stories.length > 6 ? '<option value="lead">本期精选 · 6</option>' : ''}<option value="all">全部故事 · ${stories.length}</option>${options.join('')}</select></div>
      <p class="note">从有时间的交战记录中选编，每栏最多六篇。击倒不等于阵亡，仅凭恢复不能指认救援者。点击编号可追踪整段经历。</p>
      <output id="story-status" aria-live="polite"></output><div class="bursts">${stories.map(feature).join('')}</div></section>`
  }
  function highlights() {
    const cards = report.highlights
    if (observation || !cards?.length) return ''
    const participant = a => follow(a, `${squad(a)} · ${label(a)}`)
    function card({type, events:rows}) {
      const first = rows[0], last = rows.at(-1), loss = type === 'loss'
      const title = loss ? '多载具损失' : type === 'down' ? '集中击倒' : '连续击毁'
      const count = loss ? '条' : type === 'down' ? '次' : '辆'
      const unknown = loss ? rows.reduce((n,e) => n + !e.source, 0) : 0
      function item(e) {
        const source = !loss ? '' : e.source ? ` ← ${participant(e.source)}` : ' · 来源未知'
        return `<li>${participant(e.victim)}${source}</li>`
      }
      return `<div class="burst"><h3>${title} <strong>${rows.length} ${count}</strong></h3>
        <div>${period(first.time, last.time)}</div>
        <p>${loss ? `${side(first.victim)}${unknown ? ` · ${unknown} 条来源未知` : ''}` : participant(first.source)}</p>
        <ol>${rows.slice(0,4).map(item).join('')}</ol>
        ${rows.length > 4 ? `<details><summary>另 ${rows.length - 4} 条</summary><ol>${rows.slice(4).map(item).join('')}</ol></details>` : ''}</div>`
    }
    return `<section class="stories"><h2>交战高光</h2>
      <div class="bursts">${cards.map(card).join('')}</div>
      <p class="note">每类取 ${esc(cards[0].seconds)} 秒内记录最多的一段。击倒和击毁分别按同一指挥官的同一单位统计，击倒不等于阵亡。载具损失按阵营合计，不能据此认定乘员阵亡。</p></section>`
  }
  function blackBox() {
    if (!Array.isArray(report.incidents)) return ''
    const rows = report.incidents.filter(r => r.history?.trim()).sort((a,b) => b.time - a.time)
    if (!rows.length) return ''
    function incident(r) {
      return `<li><time>+${esc(Math.round(r.time * 1000) / 1000)} 秒</time><div>
        <b>${observation ? '本机' : '房主'}编号 ${number(r)} · ${esc(r.kind || '未知载具')}</b>　${name(r)}${r.hits == null ? '' : ` · 受损记录 ${esc(r.hits)} 条`}
        <p>损失轨迹：${esc(r.history)}</p><p>受击线索：${esc(r.hint || '未知')}</p></div></li>`
    }
    return `<section class="stories"><h2>载具黑匣子</h2>
      <p class="note">从${observation ? '本机开始记录' : '开局'}算起，最新在前。编号仅在本份记录内有效。一次掉血可能包含多次命中。受击线索不是官方归因，不认定击杀，不计入战绩。</p>
      <ol class="career-log">${rows.slice(0,4).map(incident).join('')}</ol>
      ${rows.length > 4 ? `<details><summary>更早的 ${rows.length - 4} 条记录</summary><ol class="career-log">${rows.slice(4).map(incident).join('')}</ol></details>` : ''}</section>`
  }
  function fieldLog() {
    const rescues = events.filter(e => e.helper), contacts = report.contacts ?? []
    const guns = events.filter(e => e.artillery), kit = report.equipment ?? []
    const nativeAid = events.filter(e => e.nativeRescue)
    if (!(rescues.length || nativeAid.length || contacts.length || guns.length || kit.length)) return ''
    function group(title, rows, describe) {
      if (!rows.length) return ''
      return `<details><summary>${title} · ${rows.length} 条</summary><ol class="career-log">${rows.map(r =>
        `<li><time>${clock(r.time, true)}</time><div>${describe(r)}</div></li>`).join('')}</ol></details>`
    }
    return `<section class="stories" id="evidence"><h2>战地见闻</h2>
      <p class="note">按本份记录的时钟排列。治疗动作不代表完成救援，搜取不代表获得武器。命中线索不计分，炮兵身份不能证明弹道。</p>
      ${group('救援关系', rescues, e => `${actor(e.helper)}　${e.rescueBasis === 'explicit' ? '救起' : '曾治疗（候选）'}　${actor(e.victim)} · 恢复`)}
      ${group('原生救援线索（可能与治疗记录重合，不计战绩）', nativeAid, e => `${bookLabel({team:e.victim.team,epoch:e.nativeRescue.epoch})} · ${recordLabel(e.nativeRescue)} 可能救起军籍 #${esc(e.nativeRescue.recipient)}`)}
      ${group('搜取、装备与乘员', kit, r => `${actor(r.actor)}　${r.epoch >= 0 ? `第 ${esc(r.epoch)} 册 · ` : ''}${r.record >= 0 ? `军籍 #${esc(r.record)} · ` : ''}${esc(r.text)}`)}
      ${group('直接命中线索', contacts, e => `${actor(e.contact)}　命中　${actor(e.victim)} · ${e.type === 'down' ? '倒地' : '阵亡'}来源未确认`)}
      ${group('间接火力单位的战果', guns, e => `${actor(e.source)}　${verbs[e.type]}　${actor(e.victim)}`)}
    </section>`
  }
  function entry(e) {
    const missing = e.type === 'recovered' ? '救护者未知' : e.type === 'death' ? '未关联击倒' : '来源未知'
    const link = e.linked ? `<small>${e.type === 'death' ? '关联击倒' : '随后阵亡'}</small>` : ''
    const help = e.helper ? `<small>${e.rescueBasis === 'explicit' ? '救起' : '治疗候选'}</small>` : ''
    const target = e.nativeDeath ? `<span>${side(e.victim)} · ${recordLabel(e.nativeDeath)}</span><small>原生补录</small>` : actor(e.victim, '受击方未知')
    return `<li class="log" data-type="${esc(e.type)}"${e.linked ? ' data-linked' : ''}><time>${clock(e.time, true)}</time><div>${actor(e.source ?? e.helper, missing)}${help}</div><b>${verbs[e.type]}${link}</b><div>${target}${e.contact ? `<small>命中线索（不计分）：${actor(e.contact)}</small>` : ''}</div></li>`
  }
  const recordLabel = p => `军籍 #${esc(p.record)}`
  const bookLabel = p => `${side(p)} · ${p.epoch >= 0 ? `第 ${esc(p.epoch)} 册` : '册次未记'}`
  const rankLabel = rank => typeof rank === 'number' ? `军衔编号 ${esc(rank)}` : `军衔 ${esc(rank)}`
  const identity = p => `${p.name ? esc(p.name) : recordLabel(p)}${p.nickname ? `「${esc(p.nickname)}」` : ''}`
  const pathLabel = a => `${kind(a)} ${number(a)}`
  function biography(p) {
    const {service, events, hulls, downs, recovered} = p
    const first = service[0], last = service.at(-1)
    const vehicles = new Set(service.filter(a => a.category === 'vehicle').map(a => a.unit))
    const headline = hulls >= 2 ? `一人打掉 ${esc(hulls)} 辆车` :
      vehicles.size >= 2 ? `辗转 ${vehicles.size} 辆车的乘员` :
      recovered ? '倒下过，又站了起来' : downs >= 3 ? '一人撑起一条火线' :
      service.length > 1 ? '编制在变，军籍没变' : '前线的一页'
    const lines = []
    if (first) {
      lines.push(`<time>${clock(first.time)}</time>，最早见于${name(first)}麾下的 ${pathLabel(first)}。`)
      if (service.some(a => a.force !== first.force || a.name !== first.name)) {
        const chain = service.filter((a,i) => !i || a.force !== service[i-1].force || a.name !== service[i-1].name)
        lines.push(`指挥官记录：${chain.map(name).join(' → ')}。`)
      }
    }
    const hits = events.filter(e => e.type === (hulls ? 'hull' : 'down'))
    if (hits.length) {
      const targets = hits.slice(0,3).map(e => `${name(e.other)}的 ${pathLabel(e.other)}`)
      lines.push(`<time>${clock(hits[0].time)}</time> 起，${hulls ? '击毁' : '击倒'}了${targets.join('、')}${hits.length > 3 ? '等目标' : ''}。`)
    }
    const death = events.find(e => e.type === 'death')
    if (death) lines.push(`<time>${clock(death.time)}</time>，${death.nativeDeath ? '原生军籍记载其阵亡，所属单位未确认' : `${pathLabel(death.actor)} 传来阵亡记录`}。`)
    else if (first) lines.push(`${service.length > 1 ? `最后一次记下的编制是 ${pathLabel(last)}，` : ''}未见阵亡记录。`)
    else lines.push('只留下军籍资料，未见单位履历。')
    const ranks = p.changes.filter(c => c.rank != null)
    return `<div class="career-bio">
      <small>DEFILADE　/　${bookLabel(p)} · ${p.name ? recordLabel(p) : '未录姓名，以军籍代称'}</small>
      <h3><bdi>${identity(p)}</bdi> · ${headline}</h3>
      ${ranks.length ? `<p class="career-route">${ranks.map(c => rankLabel(c.rank)).join(' → ')}（观测值）</p>` : ''}
      ${service.length > 1 ? `<p class="career-route">单位轨迹　${service.map(pathLabel).join(' → ')}</p>` : ''}
      <p>${lines.join('')}</p>
      <strong>击倒 ${esc(downs)} 次　击毁 ${esc(hulls)} 辆　恢复 ${esc(recovered)} 次</strong>
    </div>`
  }
  const crewIndex = new Map()
  const recordKey = (p, record) => `${p.epoch}:${p.team}:${record}`
  function coRiders(p, crew) {
    const names = []
    for (const record of crew.records) {
      if (record === p.record) continue
      const {person, index} = crewIndex.get(recordKey(p, record))
      const text = `${person.name ? recordLabel(person) + ' ' : ''}${identity(person)}`
      names.push(`<button class="rider" data-career="${index}"><bdi>${text}</bdi></button>`)
      if (names.length === 6) break
    }
    const rest = crew.records.length - 1 - names.length
    return `<p><time>${clock(crew.time, true)}</time> 同乘：${names.join('、')}${rest ? `，另 ${rest} 人` : ''}</p>`
  }
  function careerEntry(e, p) {
    const {type, actor:a, other, otherRecord} = e
    const rowActor = a => follow(a, `${squad(a)} · 单位 ${label(a)}`)
    const target = other ? rowActor(other) + (otherRecord != null ? `（军籍 #${esc(otherRecord)}）` : '') : ''
    let text
    if (type === 'service') {
      text = `${e.category === 'vehicle' ? '乘员' : '步兵'}　${rowActor(e)}`
      if (e.through > e.time) text += ` · 此段最后记录 <time>${clock(e.through, true)}</time>`
      if (e.crews) text += e.crews.map(crew => coRiders(p, crew)).join('')
    } else if (type === 'profile') {
      text = [e.name && `姓名 ${name(e)}`, e.nickname && `外号「${esc(e.nickname)}」`, e.rank != null && rankLabel(e.rank)].filter(Boolean).join(' · ')
    } else if (type === 'aid') {
      text = `可能救起军籍 #${esc(otherRecord)}（原生救援线索，不计战绩）`
    } else if (e.nativeDeath) {
      text = '阵亡（原生军籍补录，未确认单位和击倒方）'
    } else if (type === 'loss') {
      text = `曾乘载具 ${pathLabel(a)} ${target ? `被 ${target} 击毁` : '损失'}`
    } else {
      const action = type === 'downed' ? (target ? `被 ${target} 击倒` : '被击倒，来源未知') :
        type === 'death' ? `阵亡${target ? `，此前被 ${target} 击倒` : ''}` :
        type === 'linked' ? `此前击倒的 ${target} 随后阵亡` : `${verbs[type]} ${target}`
      text = `${rowActor(a)}　${action}`
      if (e.aidRecord != null) text += ` · 救援线索：军籍 #${esc(e.aidRecord)}（未确认）`
    }
    return `<li><time>${clock(e.time, true)}</time><div>${text}</div></li>`
  }
  function careerCard(p, i) {
    const rows = [...p.service.map(a => ({...a,type:'service'})), ...p.changes.map(c => ({...c,type:'profile'})), ...p.events]
    rows.sort((a,b) => a.time - b.time)
    return `<div class="career-card"${i ? ' hidden' : ''}>${biography(p)}
      <ol class="career-log" aria-label="军籍履历">${rows.map(e => careerEntry(e,p)).join('')}</ol></div>`
  }
  function directory() {
    if (!report.careers?.length) return '<p>没有可辨认的军籍记录。仅凭单位编号不能认定是同一个兵；可尝试导入房主的本地原始战报。</p>'
    const list = report.careers.slice().sort((a,b) => b.hulls - a.hulls || b.downs - a.downs || b.service.length - a.service.length || a.record - b.record)
    list.forEach((person,index) => {
      if (person.service.some(a => a.crews)) crewIndex.set(recordKey(person, person.record), {person, index})
    })
    const options = list.map((p,i) => `<option value="${i}" data-record="${esc(p.record)}">${bookLabel(p)} · ${p.name ? recordLabel(p) + ' ' : ''}${identity(p)} · 击倒 ${esc(p.downs)} / 击毁 ${esc(p.hulls)}</option>`)
    return `<div class="career-controls">
      <input id="career-search" type="search" aria-label="查军籍、姓名、外号、指挥官或兵种" placeholder="军籍号 / 姓名 / 外号 / 指挥官 / 兵种" autocomplete="off">
      <select id="career-select" aria-label="选择军籍">${options.join('')}</select>
      <button id="career-prev" aria-label="上一份军籍">←</button><button id="career-next" aria-label="下一份军籍">→</button>
    </div>
    <div class="pager"><output id="career-count" aria-live="polite">共 ${list.length} 份军籍</output><button id="career-copy">复制小传</button></div>
    <p id="career-status" role="status"></p>
    <div id="career-cards">${list.map(careerCard).join('')}</div>
    <p class="note">按本局同册、同阵营的军籍串联。首末记录不表示一直在车内。${crewIndex.size ? '同乘只看同次观测，点同乘者可切换军籍。' : ''}乘车不等于驾驶；车损不等于人亡。外号和军衔仅列实录。小传可能含玩家昵称，转发或截图前请确认。</p>`
  }
  const playerOptions = players.map(p => playerId(p) === '' ? '' : `<option value="${playerId(p)}">${side(p)} · ${displayName(p)}</option>`)
  const unitOptions = units.filter(u => u.unit >= 0).sort((a, b) => a.unit - b.unit).map(u => `<option value="${unitId(u)}" data-p="${playerId(u)}">${number(u)} ${kind(u)} · ${side(u)} ${displayName(u)}</option>`)
  const ratio = (n, total) => total ? `${esc(n)} / ${esc(total)}` : '无样本'
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'">
<title>${esc(started)} · Defilade ${edition}</title><style nonce="${nonce}">${reportStyle}</style></head>
<body><main id="top"${observation ? ' class="observation"' : ''}><header>
  <div class="strip"><strong>DEFILADE　/　AFTER ACTION</strong><nav>${stories.length ? '<a href="#field-notes">故事</a>' : ''}${observation ? '' : '<a href="#score">战绩</a><a href="#careers">小兵的一生</a>'}<a href="#timeline">交战记录 ↓</a></nav></div>
  <div class="mast"><h1>${observation ? '本机观测' : edition}</h1><div>${observation ? '开始记录' : '开局'}　<time>${esc(started || '时间未知')}</time><br>记录至　<time>${clock(duration, true)}</time></div><strong class="stamp${complete && !observation ? '' : ' partial'}">${observation ? '非房主' : complete ? '记录结束' : '记录未完'}</strong></div>
</header>
${observation ? `<section class="observer"><h2>${edition}</h2>
<p>时间从本机开始记录算起，非对局计时；只显示本机见到的损失、阵亡与恢复，不认定击杀或实际得分。</p>
<strong>载具损失 ${esc(c.hull)} 条　阵亡 ${esc(c.death)} 条　恢复 ${esc(c.recovered)} 条</strong></section>` : `
${complete ? '' : '<p class="warning">未见完整的结束记录。以下只统计已收到的事件，后续战果和损失可能缺失。</p>'}
<div class="spread front"><article>${headline()}</article>${rhythm()}</div>
<div class="spread boards" id="score">
  <section><h2><small>01</small> 双方战绩</h2>${standings()}
    <p class="note">后亡指击倒后能关联到阵亡的次数，已计入击倒。阵亡、损车和恢复都按己方统计；恢复不算救护战功。</p></section>
  <section><h2><small>02</small> 王牌单位</h2><div class="ranks">${column('击倒 · 次', shooters, 'downs')}${column('击毁 · 辆', hunters, 'hulls')}</div></section>
</div>
<p class="note">点指挥官或单位可追踪交锋。只有确认双方归属且阵营相对，才给出手方记战果。来源不明的损失仍列入记录。单位编号仅限本局。</p>`}
${briefings()}${fieldNotes()}${highlights()}${fieldLog()}${blackBox()}
${observation ? '' : `<section id="careers"><h2><small>03</small> 一个小兵的一生</h2>${directory()}</section>`}
<section id="timeline" tabindex="-1"><h2>${observation ? '本机观测记录' : '<small>04</small> 交战记录'}</h2>
${observation ? '' : `
<div class="coverage"><b>归属核对</b><span>击倒 ${ratio(c.downKnown, c.down)}</span><span>载具击毁 ${ratio(c.hullKnown, c.hull)}</span><span>阵亡关联击倒 ${ratio(c.linked, c.death)}</span><span>恢复 ${esc(c.recovered)} 次</span></div>
<p class="note">以上为全场已确认数 / 记录数。时间从开局算起。阵亡行左侧是此前击倒该兵的单位，不代表补枪；载具损失若无击毁记录，不推定攻击者。</p>`}
<div id="filters">
  <select id="player" aria-label="指挥官"><option value="">全部指挥官</option>${playerOptions.join('')}</select>
  <select id="unit" aria-label="单位"><option value="">全部单位</option>${unitOptions.join('')}</select>
  <select id="role" aria-label="追踪方向"${observation ? ' hidden' : ''}>${observation ? '' : '<option value="">攻受双方</option><option value="source">只看出手</option><option value="victim">只看受击与恢复</option>'}</select>
  <select id="event" aria-label="事件类型"><option value="">全部事件</option>${Object.entries(verbs).map(([value, title]) => `<option value="${value}">${title}</option>`).join('')}${observation ? '' : '<option value="linked">关联击倒与阵亡</option><option value="unknown">来源未知</option>'}</select>
  <button id="clear">清除筛选</button>
</div>
<noscript>启用浏览器脚本后可筛选交战记录。</noscript>
<div class="pager"><output id="count" aria-live="polite">共 ${events.length} 条</output><a href="#top">回到报头 ↑</a></div>
<div class="log headings"><span>${observation ? '记录时间' : '局内时间'}</span><span>出手方</span><span>事件</span><span>受击方</span></div>
<ol id="entries">${events.map(entry).join('')}</ol>
<p id="empty"${events.length ? ' hidden' : ''}>${events.length ? '没有匹配的交战记录，请更换或清除筛选。' : '未记录到交战事件。'}</p>
<div class="pager" id="pages" hidden><button id="prev">← 上一页</button><button id="next">下一页 →</button></div>
</section>
<footer>DEFILADE　/　${edition}　·　记录结束不代表胜负。<a href="#top">回到报头 ↑</a></footer>
</main><script nonce="${nonce}">(${followBattle.toString()})()<\/script></body></html>`
}

function followBattle() {
  const get = id => document.getElementById(id)
  if (location.href==='about:srcdoc') {
    for (const link of document.querySelectorAll('a[href^="#"]')) link.onclick = e => {
      e.preventDefault()
      get(link.getAttribute('href').slice(1))?.scrollIntoView()
    }
  }
  async function copyText(text, status, label) {
    try {
      await navigator.clipboard.writeText(text.innerText)
      if (!text.closest('[hidden]')) status.textContent = `${label}已复制，发送前请核对昵称。`
    } catch {
      // Sandboxed previews and local files may not have clipboard permission.
      if (text.closest('[hidden]')) return
      const range = document.createRange()
      range.selectNodeContents(text)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      status.textContent = `浏览器未允许自动复制。已选中${label}，请手动复制。`
    }
  }
  const briefs = get('briefings')
  if (briefs) briefs.onclick = e => {
    if (e.target.matches('.copy-brief')) copyText(e.target.closest('article').querySelector('.story-text'), get('brief-status'), '个人战报')
  }
  const columns = get('columns')
  if (columns) {
    const cards = document.querySelectorAll('.dispatch'), status = get('story-status')
    columns.onchange = () => {
      cards.forEach((card,i) => {
        card.hidden = columns.value === 'lead' ? i >= 6 : columns.value !== 'all' && columns.value !== card.dataset.column
      })
      status.textContent = ''
    }
    get('field-notes').onclick = e => {
      if (e.target.matches('.copy-story')) copyText(e.target.closest('article').querySelector('.story-text'), status, '故事')
    }
  }
  const choice = get('career-select')
  if (choice) {
    const search = get('career-search'), copy = get('career-copy'), status = get('career-status')
    const prev = get('career-prev'), next = get('career-next')
    const cards = get('career-cards').children, options = Array.from(choice.options)
    let shown = cards[0]
    function openCareer() {
      if (shown) shown.hidden = true
      shown = choice.value ? cards[Number(choice.value)] : null
      if (shown) shown.hidden = false
      const index = choice.selectedIndex, total = choice.options.length
      prev.disabled = index <= 0
      next.disabled = index + 1 >= total
      choice.disabled = copy.disabled = !shown
      get('career-count').textContent = total ? `第 ${index + 1} / ${total} 份军籍` : '没有匹配的军籍'
      status.textContent = shown ? '' : '请换个关键词，或清空搜索框。'
    }
    choice.onchange = openCareer
    get('career-cards').onclick = e => {
      const rider = e.target.closest('.rider')
      if (!rider) return
      search.value = ''
      choice.replaceChildren(...options)
      choice.value = rider.dataset.career
      openCareer()
      choice.focus()
      choice.scrollIntoView({block:'center'})
    }
    prev.onclick = () => { choice.selectedIndex--; openCareer() }
    next.onclick = () => { choice.selectedIndex++; openCareer() }
    search.oninput = () => {
      const query = search.value.trim().toLowerCase()
      const number = query.match(/^(?:军籍\s*)?#?(\d+)$/)?.[1]
      let matches = options
      if (number) {
        matches = options.filter(o => o.dataset.record === number)
        if (!matches.length) matches = options.filter(o => o.dataset.record.startsWith(number))
      } else if (query) {
        matches = options.filter(o => cards[Number(o.value)].textContent.toLowerCase().includes(query))
      }
      choice.replaceChildren(...matches)
      choice.selectedIndex = matches.length ? 0 : -1
      openCareer()
    }
    copy.onclick = () => copyText(shown.querySelector('.career-bio'), status, '小传')
    openCareer()
  }
  const player = get('player'), unit = get('unit'), role = get('role'), type = get('event')
  const entries = Array.from(get('entries').children, row => ({
    row, source: row.children[1].firstElementChild.dataset, victim: row.children[3].firstElementChild.dataset
  }))
  const size = 40
  let matches = entries, start = 0
  function showPage() {
    const end = Math.min(start + size, matches.length)
    for (let i = start; i < end; i++) matches[i].row.hidden = false
    get('count').textContent = matches.length ? `${start + 1}–${end} / ${matches.length} 条` : '0 条'
    get('empty').hidden = matches.length !== 0
    get('pages').hidden = matches.length <= size
    get('prev').disabled = start === 0
    get('next').disabled = end === matches.length
  }
  function filter() {
    const p = player.value, u = unit.value, direction = role.value, event = type.value
    role.disabled = !p && !u
    const hit = a => (!p || p === a.p) && (!u || u === a.u)
    matches = entries.filter(({row, source, victim}) => {
      row.hidden = true
      if (event === 'linked') {
        if (!row.hasAttribute('data-linked')) return false
      } else if (event === 'unknown') {
        if (source.p || row.dataset.type === 'recovered') return false
      } else if (event && event !== row.dataset.type) return false
      return (direction !== 'victim' && hit(source)) || (direction !== 'source' && hit(victim))
    })
    start = 0
    showPage()
  }
  function selectPlayer(p, u = '') {
    player.value = p
    for (const option of unit.options) option.hidden = Boolean(p && option.value && option.dataset.p !== p)
    unit.value = u
    if (!u && !p) role.value = ''
    filter()
  }
  player.onchange = () => selectPlayer(player.value)
  unit.onchange = () => selectPlayer(player.value, unit.value)
  type.onchange = role.onchange = filter
  function focusLog() {
    get('timeline').focus({preventScroll: true})
    get('timeline').scrollIntoView()
  }
  document.addEventListener('click', e => {
    const actor = e.target.closest('.track')
    if (!actor && e.target.id !== 'clear') return
    type.value = role.value = ''
    selectPlayer(actor?.dataset.p || '', actor?.dataset.u || '')
    if (actor) focusLog()
  })
  function move(delta) {
    for (let i = start; i < Math.min(start + size, matches.length); i++) matches[i].row.hidden = true
    start += delta
    showPage()
    focusLog()
  }
  get('prev').onclick = () => move(-size)
  get('next').onclick = () => move(size)
  filter()
}

const reportStyle = `
*{box-sizing:border-box}
[hidden]{display:none!important}
:root{--ink:#202d29;--quiet:#58615a;--rule:#c7c4b4;--paper:#f8f5ea;--red:#a33d2a;--blue:#205e81;--serif:'Songti SC',STSong,SimSun,serif;--mono:Consolas,'SFMono-Regular',monospace}
body{margin:0;background:#e7e4d7;color:var(--ink);font:15px/1.62 'Microsoft YaHei UI','PingFang SC',sans-serif;overflow-wrap:anywhere}
main{width:min(1190px,100%);margin:auto;background:var(--paper);padding:22px clamp(18px,4vw,58px);box-shadow:0 0 45px #24281712}
h1,h2,h3,p,figure,ol{margin:0}
h1,h2{font-family:var(--serif);line-height:1.25}
h1{font-size:clamp(38px,5vw,62px);font-weight:900;letter-spacing:.12em}
h2{font-size:25px;margin-bottom:14px}
h3,small,.strip,.note,.headings,.pager,footer{font-size:13px}
small,.strip,time,.serial,td,.pager,strong{font-family:var(--mono);font-variant-numeric:tabular-nums}
small{color:var(--red);font-weight:bold;letter-spacing:.09em}
a,button{color:inherit;text-underline-offset:4px}
button,select{font:inherit;cursor:pointer;min-width:0}
button{border:0;background:none;padding:0;text-align:inherit;overflow-wrap:anywhere}
a:hover,.track:hover{color:var(--red);text-decoration:underline}
button:focus-visible,select:focus-visible,a:focus-visible{outline:3px solid #ca6a2e;outline-offset:2px}
.strip,.mast,.pager,.axis,figcaption,.ace,footer{display:flex;justify-content:space-between;gap:12px;align-items:center}
.strip{border-top:5px solid;border-bottom:1px solid;padding:6px 0;letter-spacing:.09em}
.strip strong:before{content:'';display:inline-block;vertical-align:middle;width:22px;height:12px;transform:skew(-22deg);background:repeating-linear-gradient(90deg,var(--red) 0 5px,transparent 5px 8px);margin-right:10px}
nav{display:flex;gap:24px}
.mast{padding:16px 0;border-bottom:4px double;gap:26px}
.mast div{margin-left:auto;color:var(--quiet);font-size:14px;text-align:right}
.stamp{color:#385e4c;border:4px double;transform:rotate(-4deg);font:700 18px var(--serif);letter-spacing:.1em;padding:5px 10px;white-space:nowrap}
.partial,.warning{color:var(--red)}
.warning{border-bottom:1px solid var(--rule);padding:7px 0;font-size:14px}
.spread{display:grid;grid-template-columns:minmax(0,1.27fr) minmax(0,1fr);gap:clamp(24px,3.6vw,50px);padding:24px 0}
.front{align-items:center;border-bottom:2px solid}
article h2{margin:7px 0 12px;font-size:clamp(26px,3.1vw,40px)}
article p{line-height:1.9}
article time{color:var(--red);font-weight:bold;font-size:14px}
article .track{color:var(--red);font-weight:bold;font-size:14px;margin-top:10px;border-bottom:1px solid}
figure{color:var(--paper);background:var(--ink);padding:16px 20px}
figcaption{font-weight:bold}
figcaption span,.axis{font-size:12px;font-weight:400}
figure svg{width:100%;height:105px;display:block;fill:#d6dec0;border-bottom:1px solid #afb6a9;margin:8px 0;background:repeating-linear-gradient(0deg,transparent 0 25px,#ffffff24 25px 26px)}
figure p{padding:30px 0;text-align:center}
.axis{gap:4px;flex-wrap:wrap}
.axis span:before{content:'';display:inline-block;width:8px;height:8px;background:#d6dec0;margin-right:5px}
.axis span+span:before{background:#f38d61}
.boards{padding-bottom:10px}
section h2 small{display:inline-block;vertical-align:middle;font-size:16px;border-right:1px solid;padding-right:10px;margin-right:5px}
table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:16px}
th,td{text-align:right;border-bottom:1px solid var(--rule);padding:9px 2px}
thead th,h3{font-size:13px;border-block:1px solid var(--ink);padding:6px 0;color:var(--quiet)}
th:first-child{text-align:left;width:37%}
.divider th,.divider td{border-top:2px solid var(--ink)}
td:nth-child(2),td:nth-child(4){font-weight:bold}
td:nth-child(3){color:var(--quiet)}
.blue{--color:var(--blue)}.red{--color:var(--red)}
.side{font-size:12px;white-space:nowrap;color:var(--color,var(--quiet));border-left:4px solid;padding-left:5px;margin-right:3px}
.name{font-weight:bold}
.note,.muted,footer,.role{color:var(--quiet)}
.note{margin-top:9px}
.ranks{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}
.ace{gap:6px;padding:7px 0;border-bottom:1px solid var(--rule);font-size:14px}
.ace strong{font-size:22px}
.ace:first-of-type strong{color:var(--red)}
.ranks p{font-size:14px;padding-top:12px}
#timeline,#careers,.stories{border-top:4px double;margin-top:24px;padding-top:20px;outline:0}
.observer{background:#efeada;padding:18px;border-left:6px solid var(--red);margin-top:20px}
.observer h2{color:var(--red)}
.observer strong{display:block;margin-top:10px}
.observation .log>:nth-child(2){display:none}
.bursts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(290px,100%),1fr));gap:18px}
.burst{font-size:14px;break-inside:avoid}
.portraits{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(380px,100%),1fr));gap:18px;margin-top:16px}
.portrait{border-top:2px solid;padding:12px 0;break-inside:avoid;overflow-wrap:anywhere}
.portrait h3{margin:12px 0 4px}
.burst h3{font-size:16px;color:var(--ink);display:flex;justify-content:space-between;margin-bottom:7px}
.burst strong,.burst time{color:var(--red);font-weight:bold}
.burst p{font-size:15px;font-weight:bold;padding:6px 0}
.burst ol{list-style:none;padding:0}
.burst li{border-top:1px solid var(--rule);padding:5px 0}
.stories summary,.rider{cursor:pointer;color:var(--blue);text-decoration:underline;text-underline-offset:3px}
#field-notes .pager{flex-wrap:wrap}
#field-notes h2{margin:0}
#columns{border:1px solid var(--ink);background:transparent;color:inherit;padding:6px 10px}
#story-status{color:var(--red);font-size:14px}
#field-notes .bursts{margin-top:16px;align-items:start}
.dispatch{border-top:2px solid;padding:12px 0;break-inside:avoid}
.dispatch h3{font:700 21px/1.4 var(--serif);margin:4px 0 8px}
.dispatch .byline{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:8px;margin:12px 0;border-bottom:1px solid var(--rule);padding-bottom:8px}
.dispatch .track{border:0;margin:0}
.copy-story{font-size:14px;color:var(--blue);text-decoration:underline}
.dispatch ol{list-style:none;padding:0;font-size:14px}
.dispatch li{padding:7px 0;border-bottom:1px dotted var(--rule)}
.dispatch li .track{color:var(--color,var(--ink));font-weight:400}
@media(min-width:941px){.observation #filters{grid-template-columns:1.25fr 2fr 1.1fr auto}}
@media(min-width:741px){.observation .log{grid-template-columns:96px 92px minmax(0,1fr)}}
.career-controls{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.5fr) auto auto;gap:8px}
.career-controls input,.career-controls button{min-width:0;background:var(--paper);color:var(--ink);border:1px solid;font:inherit;padding:8px 12px;border-radius:0}
.career-controls button:enabled:hover{background:#f1bd8b}
#career-status{font-size:14px;color:var(--red)}
.career-bio{border:1px solid var(--ink);border-left:6px solid var(--red);background:#efeada;padding:clamp(12px,2vw,24px);break-inside:avoid}
.career-bio h3{border:0;font:700 clamp(20px,2.5vw,29px)/1.4 var(--serif);color:var(--ink)}
.career-bio strong{display:block;border-top:1px solid var(--rule);margin-top:12px;padding-top:10px}
.career-route{font-size:14px;color:var(--blue);margin-bottom:6px}
.career-log{list-style:none;padding:0;font-size:14px}
.career-log li{display:grid;grid-template-columns:96px minmax(0,1fr);gap:10px;border-bottom:1px solid var(--rule);padding:8px 0}
.career-log time{color:var(--red)}
.coverage{display:flex;flex-wrap:wrap;gap:6px 24px;font-size:14px}
#filters{display:grid;grid-template-columns:1.25fr 2fr 1fr 1.1fr auto;gap:8px;margin:16px 0 8px;background:var(--ink);padding:12px}
select,#clear,.pager button{font-size:14px;padding:8px;background:var(--paper);color:var(--ink);border:1px solid var(--ink);border-radius:0}
#clear{background:none;border-color:var(--rule);color:var(--paper);text-align:center}
#clear:hover,.pager button:enabled:hover{color:var(--ink);background:#f1bd8b}
button:disabled{opacity:.45;cursor:default}
.pager{padding:8px 0}
.log{display:grid;grid-template-columns:96px minmax(0,1fr) 92px minmax(0,1fr);gap:14px;align-items:center;padding:10px 8px;border-bottom:1px solid var(--rule)}
.headings{border-block:1px solid;padding-block:6px;font-weight:bold}
.log>:nth-child(3){text-align:center}
#entries{list-style:none;padding:0}
.log time,.serial{font-size:14px}
.log small{display:block;font-size:12px;letter-spacing:0}
.log b{font-size:14px}
.log[data-type=hull] b,.log[data-type=loss] b{color:var(--red)}
.log[data-type=recovered] b{color:#2e6849}
.log:nth-child(even){background:#30260c05}
.log:hover{background:#eae5d6}
.role{display:block;font-size:14px}
#empty{text-align:center;padding:30px 0}
footer{border-top:2px solid;margin-top:18px;padding-top:14px}
@media(max-width:940px){
  .boards{grid-template-columns:1fr}
  #filters{grid-template-columns:repeat(6,minmax(0,1fr))}
  #filters>*{grid-column:span 2}
  #player,#unit{grid-column:span 3}
}
@media(max-width:740px){
  .spread{grid-template-columns:1fr;gap:18px;padding:18px 0}
  .mast{flex-wrap:wrap;gap:10px;justify-content:space-between}
  .mast div{order:3;width:100%;text-align:left;font-size:13px}
  .mast br{display:none}.mast time{margin-right:12px;display:inline-block}
  .strip{letter-spacing:0;font-size:11px;flex-wrap:wrap}nav{gap:10px}.strip strong:before{display:none}
  .career-controls{grid-template-columns:minmax(0,1fr) auto auto;gap:5px}
  #career-search{grid-column:1/-1;font-size:16px}
  .career-log li{grid-template-columns:1fr;gap:3px}
  .stamp{font-size:15px;padding:4px 6px}
  figure{padding:12px}
  .log{grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 12px;font-size:14px;padding:10px 4px}
  .log time{grid-area:1/1}.log b{grid-area:1/2;text-align:right!important}.log small{display:inline;margin-left:6px}
  .headings>:nth-child(odd){display:none}
  .log>div:last-child,.headings>:last-child{text-align:right}
  .observation .log>div:last-child{grid-column:1/-1;text-align:left}
  .observation .headings{display:none}
  .coverage{gap:5px 14px}
  .coverage b{width:100%}
  .ranks{gap:12px}
  #filters{padding:8px;gap:5px}
  #filters>*{font-size:13px;padding:9px 2px}
  th:first-child{width:33%}thead th{font-size:12px}tbody th,td{font-size:14px}
  footer a{flex-shrink:0}
}
@media(max-width:420px){
  main{padding:10px 12px}.mast br{display:block}
  .strip nav a[href="#score"]{display:none}
  th .side,.ace .side{display:block}
  .ace strong{font-size:18px}
  #filters{grid-template-columns:repeat(2,minmax(0,1fr))}
  #filters>*{grid-column:span 1}
  #player,#unit,#clear{grid-column:span 2}
}
@media print{
  body,main{background:white;box-shadow:none;padding:0}
  nav,#filters,.career-controls,#career-status,.pager,footer a,article button,#columns,#story-status,.dispatch .byline{display:none}
  #field-notes .pager{display:block}
  .dispatch li .track{display:inline}
  figure{print-color-adjust:exact}
  .log,.ace,tr{break-inside:avoid}
}
`
