// 浏览器截图 + 运行时错误采集（可视化验收用）。
// 用法：node scripts/screenshot.mjs [输出名] [query] [等待毫秒]
//   例：node scripts/screenshot.mjs fixed "?scene=<id>" 3000
// 依赖 playwright-core：通过 PLAYWRIGHT_CORE 指定入口文件路径，
//   PLAYWRIGHT_CHROMIUM 指定 chrome.exe 路径（两者都有默认值）。
import fs from 'node:fs'
import path from 'node:path'

const PLAYWRIGHT_CORE = process.env.PLAYWRIGHT_CORE ||
  'file:///D:/ai/%E8%87%AA%E5%88%B6ai%E5%BA%94%E7%94%A8/%E7%BD%91%E7%AB%99%E9%9B%86%E6%88%90/.tools/node_modules/playwright-core/index.mjs'
const EXEC = process.env.PLAYWRIGHT_CHROMIUM ||
  'C:/Users/Lin/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe'
const BASE = process.env.SF_BASE || 'http://127.0.0.1:8787/'
const outPrefix = process.argv[2] || 'screenshot'
const query = process.argv[3] || ''
const waitMs = Number(process.argv[4] || 2500)
const outDir = path.resolve('.shots')
fs.mkdirSync(outDir, { recursive: true })

const { chromium } = await import(PLAYWRIGHT_CORE)
const browser = await chromium.launch({ executablePath: EXEC, headless: true })
const errs = []
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message.slice(0, 300)))
page.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text().slice(0, 300)) })
page.on('requestfailed', (r) => errs.push('REQFAIL ' + r.url().slice(0, 160) + ' ' + (r.failure()?.errorText || '')))
page.on('response', (r) => { if (r.status() >= 400) errs.push(`HTTP ${r.status()} ` + r.url().slice(0, 160)) })

await page.goto(`${BASE}${query}`, { waitUntil: 'networkidle' })
await page.waitForTimeout(waitMs)
const outFile = path.join(outDir, `${outPrefix}.png`)
await page.screenshot({ path: outFile })

const info = await page.evaluate(() => {
  const pick = (id) => document.getElementById(id)?.innerText?.trim() || null
  const c = document.getElementById('scene-canvas')
  return {
    title: pick('scene-title'),
    stats: pick('stats-text'),
    status: pick('status-text'),
    engine: pick('engine-strip'),
    canvas: c ? [c.width, c.height] : null
  }
})
console.log(JSON.stringify({ file: outFile, info, errors: errs.slice(0, 6) }, null, 2))
await browser.close()
