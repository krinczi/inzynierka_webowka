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
          if (/node_modules[\\/]vue-echarts/.test(id)) {
            return 'charts-vue';
          }
          if (/node_modules[\\/]zrender/.test(id)) {
            return 'charts-renderer';
          }
          if (/node_modules[\\/]echarts[\\/]lib[\\/]component/.test(id)) {
            return 'charts-components';
          }
          if (/node_modules[\\/]echarts[\\/]lib[\\/]chart/.test(id)) {
            return 'charts-series';
          }
          if (/node_modules[\\/]echarts/.test(id)) {
            return 'charts-core';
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
