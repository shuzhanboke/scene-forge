// DOM 体检：比 screenshot.mjs 多探几处（历史列表、规格面板、按钮可用性、进度条状态）。
// 用法：node scripts/probe-ui.mjs [query] [等待毫秒]
// 输出 JSON，errors 数组应为空。
import fs from 'node:fs'
import path from 'node:path'

const PLAYWRIGHT_CORE = process.env.PLAYWRIGHT_CORE ||
  'file:///D:/ai/%E8%87%AA%E5%88%B6ai%E5%BA%94%E7%94%A8/%E7%BD%91%E7%AB%99%E9%9B%86%E6%88%90/.tools/node_modules/playwright-core/index.mjs'
const EXEC = process.env.PLAYWRIGHT_CHROMIUM ||
  'C:/Users/Lin/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe'
const BASE = process.env.SF_BASE || 'http://127.0.0.1:8787/'
// PowerShell 会丢掉空字符串参数，`probe-ui.mjs "" 2500` 实际传进来的是 ["2500"]。
// 第一个参数是纯数字时把它当等待毫秒，query 留空。
let query = process.argv[2] || ''
let waitMs = Number(process.argv[3] || 2500)
if (/^\d+$/.test(query)) {
  waitMs = Number(query)
  query = ''
}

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

const info = await page.evaluate(() => {
  const pick = (id) => document.getElementById(id)?.innerText?.trim() || null
  const btn = (id) => {
    const el = document.getElementById(id)
    return el ? { disabled: el.disabled, text: el.innerText.trim() } : null
  }
  const specView = document.getElementById('spec-view')
  return {
    title: pick('scene-title'),
    sub: pick('scene-sub'),
    status: pick('status-text'),
    stats: pick('stats-text'),
    engine: pick('engine-strip'),
    historyRows: document.querySelectorAll('#history-view > *').length,
    historyCount: pick('history-count'),
    specGroups: specView ? specView.querySelectorAll('.spec-group').length : 0,
    specRows: specView ? specView.querySelectorAll('.spec-row').length : 0,
    buttons: {
      generate: btn('generate-btn'),
      glb: btn('download-glb'),
      blend: btn('download-blend'),
      spec: btn('download-spec'),
      share: btn('share-btn'),
      regen: btn('regen-btn')
    },
    overlayHidden: document.getElementById('viewport-overlay')?.hidden ?? null,
    canvas: (() => {
      const c = document.getElementById('scene-canvas')
      return c ? [c.width, c.height] : null
    })()
  }
})

console.log(JSON.stringify({ query, info, errors: errs.slice(0, 8) }, null, 2))
await browser.close()
