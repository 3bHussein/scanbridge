import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [
    vue({
      // <scanbridge-scanner> is a web component, not a Vue component.
      template: { compilerOptions: { isCustomElement: (tag) => tag === 'scanbridge-scanner' } },
    }),
  ],
  // Your API. Here: the Express example (examples/express, npm start) on port 3000.
  server: { proxy: { '/api': 'http://localhost:3000' } },
});
