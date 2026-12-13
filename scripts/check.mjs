// 全量语法检查：重构后文件变多，逐个手写文件列表容易漏，这里递归遍历。
import { execFileSync } from 'node:child_process'
import { readdirSync, statSync } from 'node:fs'
import path from 'node:path'

const roots = ['server', 'src', 'scripts']
const files = []

function walk (dir) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name)
    if (statSync(p).isDirectory()) walk(p)
    else if (p.endsWith('.js') || p.endsWith('.mjs')) files.push(p)
  }
}

for (const r of roots) {
  try {
    walk(r)
  } catch { /* 目录不存在则跳过 */ }
}

let failed = 0
for (const file of files) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' })
  } catch (err) {
    failed += 1
    console.error(`✗ ${file}`)
    console.error(String(err.stderr || err.message).split('\n').slice(0, 4).join('\n'))
  }
}

console.log(`语法检查：${files.length} 个文件，${failed} 个失败`)
process.exit(failed ? 1 : 0)
