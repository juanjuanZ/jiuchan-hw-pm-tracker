// @ts-expect-error vite config runs in node; project lib is DOM only
import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vitest/config';

const MANUAL_URL = new URL('../docs/使用说明书.md', import.meta.url);

// 构建期把唯一源 docs/使用说明书.md 打成虚拟模块；缺文件或为空时直接让构建失败
function manualPlugin(): Plugin {
  return {
    name: 'virtual-manual-md',
    resolveId(id) {
      if (id === 'virtual:manual.md') return '\0virtual:manual.md';
      return null;
    },
    load(id) {
      if (id !== '\0virtual:manual.md') return null;
      let content: string;
      try {
        content = readFileSync(MANUAL_URL, 'utf8');
      } catch {
        throw new Error(`使用说明书源文件缺失：${decodeURIComponent(MANUAL_URL.pathname)}`);
      }
      if (!content.trim()) {
        throw new Error(`使用说明书源文件为空：${decodeURIComponent(MANUAL_URL.pathname)}`);
      }
      return `export default ${JSON.stringify(content)};`;
    },
  };
}

export default defineConfig({
  base: '/tracker/',
  plugins: [react(), manualPlugin()],
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:8116',
    },
  },
  test: {
    environment: 'node',
  },
});
