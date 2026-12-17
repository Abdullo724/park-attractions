import { defineConfig } from 'vite';

// base: './' — относительные пути к файлам. Сборка работает и в корне сайта (Vercel),
// и в подпапке (например, GitHub Pages или Netlify).
// Две страницы: игра (index.html) и панель директора (admin.html, адрес /admin).
export default defineConfig({
  base: './',
  build: {
    rollupOptions: {
      input: {
        main: 'index.html',
        admin: 'admin.html',
      },
    },
  },
});
