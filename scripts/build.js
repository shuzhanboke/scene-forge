import fs from 'node:fs'
import path from 'node:path'
import { build } from 'vite'

// 部分 Windows 环境下系统 TEMP 目录权限受限，改用项目内目录供 esbuild 使用。
const tmp = path.resolve('.tmp')
fs.mkdirSync(tmp, { recursive: true })
process.env.TEMP = tmp
process.env.TMP = tmp

await build({ configFile: path.resolve('vite.config.js') })
