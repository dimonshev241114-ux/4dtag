import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    host: '0.0.0.0', port: 5173, fs: { allow: ['..'] },
    // dev: forward the game websocket to the Node server
    proxy: { '/ws': { target: 'ws://127.0.0.1:3000', ws: true }, '/health': 'http://127.0.0.1:3000' },
  },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  optimizeDeps: { exclude: ['@dimforge/rapier3d-compat'] },
});
