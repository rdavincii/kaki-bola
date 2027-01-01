import { defineConfig } from 'vite';

// Port 5173 is often taken by other projects on this machine, so the game uses 5180
// (or whatever PORT the launcher hands over).
const port = Number(process.env.PORT) || 5180;

// base './' keeps asset paths relative so the build can be wrapped by Capacitor later.
export default defineConfig({
  base: './',
  server: { host: true, port, strictPort: true },
  preview: { host: true, port: 4180 },
  build: { target: 'es2020', chunkSizeWarningLimit: 1200 },
});
