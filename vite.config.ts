import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  define: {
    __EXTENSION__: JSON.stringify(false),
    __DEFAULT_SERVER_URL__: JSON.stringify(''),
  },
  server: { proxy: { '/api': 'http://127.0.0.1:8080' } },
});
