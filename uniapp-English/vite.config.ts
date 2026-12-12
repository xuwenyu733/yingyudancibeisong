import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import uni from '@dcloudio/vite-plugin-uni';
import { bundleRoom } from './scripts/room-assets.mjs';

// uni-app groups sources outside src into vendor. Learning logic imports
// platform adapters, so packing it with Vue would make vendor require itself.
function sharedMiniModules(): Plugin {
  const root = resolve(__dirname, '../packages').replaceAll('\\', '/') + '/';
  return {
    name: 'word-quest-mini-domain',
    apply: 'build',
    enforce: 'post',
    outputOptions(options) {
      const original = options.manualChunks;
      if (process.env.UNI_PLATFORM !== 'mp-weixin' || typeof original !== 'function') return;
      options.manualChunks = (id, meta) => {
        const path = id.replaceAll('\\', '/');
        if (path.startsWith(root) && path.endsWith('.ts')) return 'shared/' + path.slice(root.length,-3);
        return original(id, meta);
      };
      return options;
    },
  };
}

function bundledAppRoom(): Plugin {
  return {
    name: 'word-quest-app-room',
    apply: 'build',
    writeBundle() {
      if (!['app','app-plus'].includes(process.env.UNI_PLATFORM || '')) return;
      const output = process.env.UNI_OUTPUT_DIR;
      if (!output) throw new Error('小屋构建缺少 App 输出目录');
      bundleRoom(resolve(output, 'hybrid/html/room'));
    },
  };
}

export default defineConfig({
  resolve: { alias: { '@client': resolve(__dirname, 'src') } },
  server: { fs: { allow: [__dirname, resolve(__dirname, '../packages'), resolve(__dirname, '../pet-house/source-connected/drag-scroll.mjs')] } },
  plugins: [uni(), bundledAppRoom(), sharedMiniModules()],
});
