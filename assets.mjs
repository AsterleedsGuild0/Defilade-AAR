import {readFileSync} from 'node:fs'

export function replayAssets() {
  const read = file => readFileSync(new URL(file,import.meta.url),'utf8')
  return {viewer:read('viewer.html'),style:read('style.css'),script:read('viewer.js')}
}
