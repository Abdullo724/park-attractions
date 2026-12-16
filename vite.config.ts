import { defineConfig } from 'vite';

// base: './' — относительные пути к файлам. Сборка работает и в корне сайта (Vercel),
// и в подпапке (например, GitHub Pages или Netlify).
export default defineConfig({
  base: './',
});
