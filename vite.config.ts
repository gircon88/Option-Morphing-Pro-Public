
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  // Where /proxy, /ibkr and /v1/api go in dev. `npm run dev:desktop` points it at
  // the Electron app's local server (OM_BACKEND_URL); plain `npm run dev` keeps
  // the standalone server.js on port 3000.
  const backend = process.env.OM_BACKEND_URL || env.OM_BACKEND_URL || 'http://localhost:3000';

  return {
    plugins: [react()],
    server: {
      port: 5173,
      host: true,
      proxy: {
        '/proxy': {
          target: backend,
          changeOrigin: true,
          secure: false,
        },
        '/ibkr': {
          target: backend,
          changeOrigin: true,
          secure: false,
        },
        '/v1/api': {
          target: backend,
          changeOrigin: true,
          secure: false,
        }
      }
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('recharts') || id.includes('d3-')) return 'charts';
            if (id.includes('lucide-react')) return 'icons';
            if (id.includes('react') || id.includes('scheduler')) return 'react-vendor';
            return undefined;
          }
        }
      }
    }
  };
});
