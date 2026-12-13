// Express 装配：只负责把 API 与前端资源接起来，不含业务逻辑。
import express from 'express'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { ROOT, DIST_DIR, IS_PROD } from './config.js'
import { createApiRouter } from './routes/api.js'

export async function createApp () {
  const app = express()
  app.disable('x-powered-by')

  // 项目/反馈/洞察走 JSON；生成接口是 multipart，由 multer 自己处理，两者互不干扰。
  app.use(express.json({ limit: '256kb' }))

  app.use('/api', createApiRouter())

  if (IS_PROD) {
    app.use(express.static(DIST_DIR, { index: false }))
    app.use((req, res) => {
      if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'not found' })
      res.sendFile(path.join(DIST_DIR, 'index.html'))
    })
  } else {
    // 开发模式：Vite 中间件负责模块转换与 HMR
    const { createServer } = await import('vite')
    const vite = await createServer({
      root: ROOT,
      server: { middlewareMode: true },
      appType: 'custom'
    })
    app.use(vite.middlewares)
    app.use(async (req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) return next()
      try {
        let html = await fsp.readFile(path.join(ROOT, 'index.html'), 'utf8')
        html = await vite.transformIndexHtml(req.originalUrl, html)
        res.status(200).set({ 'Content-Type': 'text/html; charset=utf-8' }).end(html)
      } catch (err) {
        vite.ssrFixStacktrace(err)
        next(err)
      }
    })
  }

  return app
}
