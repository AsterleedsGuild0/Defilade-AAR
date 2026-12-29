// Defilade exports flat, single-volume ZIPs. Only read the listed log formats,
// never unpack paths or forward arbitrary archive members to a report.
export async function readNativeZip(file) {
  const limit = 256 * 1024 * 1024
  if (file.size > limit) throw new Error('原版压缩包超过 256 MiB，请单独选择一局的 rec 文件。')
  const raw = new Uint8Array(await file.arrayBuffer()), view = new DataView(raw.buffer)
  const u32 = i => view.getUint32(i,true), u16 = i => view.getUint16(i,true)
  const check = ok => { if (!ok) throw new Error('原版 ZIP 损坏或格式不支持，请改选 rec_*.jsonl。') }
  let tail = raw.length - 22
  while (tail >= 0 && tail >= raw.length-65557 && (u32(tail)!==0x06054b50 || tail+22+u16(tail+20)!==raw.length)) tail--
  check(tail>=0 && tail>=raw.length-65557 && !u32(tail+4) && u16(tail+8)===u16(tail+10))
  let offset = u32(tail+16), total = 0
  check(offset+u32(tail+12)===tail)
  const decoder = new TextDecoder(), entries = [], names = new Set()
  const table = Uint32Array.from({length:256}, (_,n) => {
    for(let i=0;i<8;i++) n = (n>>>1) ^ ((n&1) ? 0xedb88320 : 0)
    return n
  })
  for (let i=0;i<u16(tail+10);i++) {
    const p=offset
    check(p+46<=tail && u32(p)===0x02014b50)
    const name = decoder.decode(raw.subarray(p+46,p+46+u16(p+28)))
    offset += 46+u16(p+28)+u16(p+30)+u16(p+32)
    check(offset<=tail)
    if (!/^(?:play_[\d_-]+(?:_battle)?\.log|rec_[\d_-]+(?:_battle)?_\d+\.jsonl)$/.test(name)) continue
    const local=u32(p+42), size=u32(p+24), method=u16(p+10), packed=u32(p+20)
    total+=size
    check(total<=limit && !names.has(name) && !(u16(p+8)&1) && [0,8].includes(method))
    names.add(name)
    check(local+30<=p && u32(local)===0x04034b50 && u16(local+8)===method)
    const start=local+30+u16(local+26)+u16(local+28)
    check(start+packed<=u32(tail+16) && decoder.decode(raw.subarray(local+30,local+30+u16(local+26)))===name)
    const data=raw.subarray(start,start+packed)
    let bytes=data
    if (method===8) {
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
      bytes=new Uint8Array(size)
      let pos=0
      const reader=stream.getReader()
      for (;;) {
        const {done,value}=await reader.read()
        if (done) break
        if (pos+value.length>size) { await reader.cancel(); check(false) }
        bytes.set(value,pos);pos+=value.length
      }
      check(pos===size)
    }
    check(bytes.length===size)
    let crc=-1
    for (const byte of bytes) crc=(crc>>>8)^table[(crc^byte)&255]
    check((~crc>>>0)===u32(p+16))
    entries.push({name,text:decoder.decode(bytes)})
  }
  check(offset===tail && entries.some(e=>e.name.startsWith('rec_')))
  return entries
}
