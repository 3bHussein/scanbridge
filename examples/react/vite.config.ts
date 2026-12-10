import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Your API. Here: the Express example (examples/express, npm start) on port 3000.
  server: { proxy: { '/api': 'http://localhost:3000' } },
});
