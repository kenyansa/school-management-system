import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The browser tests use other ports, so they can run beside "npm run dev".
const server = { port: Number(process.env.WEB_PORT ?? 5175), strictPort: true, proxy: { '/api': `http://localhost:${process.env.API_PORT ?? 4200}` } };
export default defineConfig({ plugins: [react(), tailwindcss()], server, preview: server });
