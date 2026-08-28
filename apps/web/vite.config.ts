import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

export default defineConfig({
  root: 'apps/web',
  plugins: [vue()],
  server: {
    port: 5173
  },
  build: {
    outDir: '../../dist/apps/web',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (/node_modules[\\/](echarts|zrender|vue-echarts)/.test(id)) {
            return 'charts';
          }
          if (/node_modules[\\/](@primeuix|primevue)/.test(id)) {
            return 'ui';
          }
          return undefined;
        }
      }
    }
  }
});
