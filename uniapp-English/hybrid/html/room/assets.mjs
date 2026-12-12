// 静态文件 URL 让 Vite / Rollup 等打包器能追踪并复制模型资源。
export const DEFAULT_ASSET_URLS = Object.freeze({
  sofa: new URL('./assets/optimized/sofa.glb', import.meta.url).href,
  table: new URL('./assets/optimized/table.glb', import.meta.url).href,
  lamp: new URL('./assets/optimized/lamp.glb', import.meta.url).href,
});

// The compact meshes retain the original texture and model bounds. Custom
// asset paths always win, including explicitly hosted copies of the originals.
export const COMPACT_ASSET_URLS = Object.freeze({
  sofa: new URL('./assets/compact/sofa.glb', import.meta.url).href,
  table: new URL('./assets/compact/table.glb', import.meta.url).href,
  lamp: new URL('./assets/compact/lamp.glb', import.meta.url).href,
});

export function furnitureSources(id, quality, customURL) {
  if (customURL) return [customURL];
  return quality === 'auto' || quality === 'low'
    ? [COMPACT_ASSET_URLS[id], DEFAULT_ASSET_URLS[id]] : [DEFAULT_ASSET_URLS[id]];
}
