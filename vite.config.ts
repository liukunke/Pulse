import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: './',
  clearScreen: false,
  envPrefix: ['VITE_', 'TAURI_'],
  server: {
    port: 5173,
    strictPort: true,
    watch: {
      // 忽略历史打包产物与 Rust 构建目录，避免大量文件变更触发 HMR 重载风暴
      ignored: ['**/release*/**', '**/dist/**', '**/src-tauri/target/**'],
    },
  },
})
