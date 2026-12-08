import path from 'node:path'

// 生产模式启动：跨平台设置 NODE_ENV（直接写 `NODE_ENV=production node ...` 在 Windows cmd 下不生效）。
process.env.NODE_ENV = 'production'
process.env.TEMP ||= path.resolve('.tmp')
process.env.TMP ||= path.resolve('.tmp')

await import('../server/index.js')
