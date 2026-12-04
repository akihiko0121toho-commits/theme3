import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => {
  if (mode !== 'pages') return {};

  return {
    base: '/theme3/',
    build: { outDir: 'dist/pages' },
    plugins: [
      {
        name: 'pages-demo-entry',
        transformIndexHtml(html) {
          const app = '<main id="app">';
          if (!html.includes(app)) {
            throw new Error('公開用試遊版の起動に必要な #app が index.html に見つかりません。');
          }
          return html.replace(app, '<main id="app" data-edition="demo">');
        },
      },
    ],
  };
});
