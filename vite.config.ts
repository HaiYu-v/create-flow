import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'

// Tauri expects a fixed port and no screen clearing so Rust logs stay visible.
export default defineConfig({
  plugins: [vue(), tailwindcss()],
  clearScreen: false,
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5183,
    strictPort: true,
    hmr: {
      protocol: 'ws',
      host: '127.0.0.1',
      port: 5183,
    },
    watch: { ignored: ['**/src-tauri/**', '**/server/**'] },
  },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: {
    target: 'chrome110',
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return
          if (id.includes('ant-design-vue') || id.includes('@ant-design')) return 'vendor-antd'
          if (id.includes('@vue-flow')) return 'vendor-vueflow'
          if (id.includes('@lucide/vue')) return 'vendor-icons'
          if (id.includes('three')) return 'vendor-three'
          if (id.includes('@motion-canvas')) return 'vendor-motion-canvas'
          if (id.includes('@webav')) return 'vendor-webav'
          if (id.includes('wavesurfer')) return 'vendor-wavesurfer'
          if (id.includes('katex') || id.includes('prismjs') || id.includes('mdast') || id.includes('micromark')) {
            return 'vendor-markdown'
          }
          if (id.includes('vue') || id.includes('pinia')) return 'vendor-vue'
        },
      },
    },
  },
})
