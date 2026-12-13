import { defineConfig } from 'vite'

export default defineConfig({
  root: '.',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    // three.js 占包体约 95%，单独切成 vendor 块：
    // 业务代码迭代时用户只重新下载几 KB 的 index chunk，three 走长期缓存。
    rollupOptions: {
      output: {
        manualChunks (id) {
          if (id.includes('node_modules/three')) return 'three'
          return undefined
        }
      }
    },
    chunkSizeWarningLimit: 900
  },
  server: {
    port: 5173
  }
})
