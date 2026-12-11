import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = path.join(root, 'blender', 'generate_scene.py')
const RUN_SCRIPT = path.join(root, 'blender', 'run_script.py')

function candidates () {
  const list = []
  if (process.env.BLENDER_PATH) list.push(process.env.BLENDER_PATH)
  const bundled = path.join(root, 'blender', 'blender-5.2.5-windows-x64', 'blender.exe')
  list.push(bundled)
  try {
    const dirs = fs.readdirSync(path.join(root, 'blender'), { withFileTypes: true })
    for (const d of dirs) {
      if (!d.isDirectory()) continue
      const exe = path.join(root, 'blender', d.name, 'blender.exe')
      if (exe !== bundled) list.push(exe)
    }
  } catch { /* 目录不存在 */ }
  list.push('blender')
  return list
}

export function findBlender () {
  for (const exe of candidates()) {
    try {
      if (exe === 'blender') {
        // Windows 用 where，Linux/macOS 用 which（PATH 里查找可执行文件）。
        const finder = process.platform === 'win32' ? 'where' : 'which'
        const res = spawnSync(finder, ['blender'], { encoding: 'utf8', timeout: 3000 })
        if (res.status === 0 && res.stdout.trim()) return res.stdout.trim().split(/\r?\n/)[0]
        continue
      }
      if (fs.existsSync(exe)) return exe
    } catch { /* 跳过 */ }
  }
  return null
}

export function blenderVersion (exe) {
  if (!exe) return null
  try {
    const res = spawnSync(exe, ['--version'], { encoding: 'utf8', timeout: 15000 })
    const line = (res.stdout || '').split(/\r?\n/)[0] || ''
    return line.match(/Blender\s+([0-9.]+)/)?.[1] || line.slice(0, 40) || null
  } catch {
    return null
  }
}

export function runBlender ({ exe, specPath, glbPath, blendPath, statusPath, onLog, scriptPath }) {
  return new Promise((resolve) => {
    // scriptPath 提供时（AI 脚本模式）：用 run_script.py 包裹执行用户脚本并导出 GLB；
    // 否则（经典管线）：直接跑 generate_scene.py。
    const python = scriptPath ? RUN_SCRIPT : SCRIPT
    const tail = scriptPath
      ? [scriptPath, glbPath, statusPath]
      : [specPath, glbPath, blendPath, statusPath]
    const args = [
      '--background',
      '--factory-startup',
      '--python', python,
      '--', ...tail
    ]
    const logs = []
    const push = (text, stream) => {
      const line = String(text).trimEnd()
      if (!line) return
      const entry = { msg: `[blender:${stream}] ${line}`, level: /error|traceback|exception/i.test(line) ? 'error' : '' }
      logs.push(entry)
      onLog?.(entry)
    }

    let child
    try {
      child = spawn(exe, args, { cwd: root, windowsHide: true })
    } catch (err) {
      return resolve({ ok: false, error: `启动 Blender 失败: ${err.message}`, logs })
    }

    let bufferOut = ''
    let bufferErr = ''
    child.stdout.on('data', (chunk) => {
      bufferOut += chunk.toString('utf8')
      const lines = bufferOut.split(/\r?\n/)
      bufferOut = lines.pop()
      lines.forEach((l) => push(l, 'out'))
    })
    child.stderr.on('data', (chunk) => {
      bufferErr += chunk.toString('utf8')
      const lines = bufferErr.split(/\r?\n/)
      bufferErr = lines.pop()
      lines.forEach((l) => push(l, 'err'))
    })

    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      push('Blender 执行超时（180 秒）', 'err')
    }, 180000)

    child.on('error', (err) => {
      clearTimeout(timer)
      resolve({ ok: false, error: `Blender 进程错误: ${err.message}`, logs })
    })
    child.on('close', async (code) => {
      clearTimeout(timer)
      if (bufferOut.trim()) push(bufferOut, 'out')
      if (bufferErr.trim()) push(bufferErr, 'err')
      try {
        const status = JSON.parse(await fs.promises.readFile(statusPath, 'utf8'))
        if (status.ok && fs.existsSync(glbPath)) {
          return resolve({ ok: true, glbSize: fs.statSync(glbPath).size, logs })
        }
        return resolve({ ok: false, error: status.error || `Blender 退出码 ${code}`, logs })
      } catch {
        return resolve({ ok: false, error: code === 0 ? 'Blender 未写出状态文件' : `Blender 退出码 ${code}`, logs })
      }
    })
  })
}
