import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  resolve: { alias: { '@client': fileURLToPath(new URL('./src', import.meta.url)) } },
  plugins: [vue()],
  server: {
    port: 5174,
    fs: { allow: ['./', '../packages', '../pet-house/source-connected/drag-scroll.mjs'].map(path => fileURLToPath(new URL(path, import.meta.url))) },
  },
})
