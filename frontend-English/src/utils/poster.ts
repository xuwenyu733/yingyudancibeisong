import { paintWeeklyPoster, type PosterPayload } from './weekly-poster'

export type { PosterPayload } from './weekly-poster'

export function drawWeeklyPoster(ctx: CanvasRenderingContext2D, payload: PosterPayload) {
  paintWeeklyPoster({
    shape: ctx,
    ink: color => { ctx.fillStyle = color },
    font: (size, strong) => { ctx.font = (strong ? '700 ' : '') + size + 'px sans-serif' },
    width: text => ctx.measureText(text).width,
    text: (value, x, y) => ctx.fillText(value, x, y),
  }, payload)
}

export function createWeeklyPosterDataUrl(payload: PosterPayload) {
  const canvas = document.createElement('canvas')
  canvas.width = 600
  canvas.height = 900
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('当前浏览器不支持海报生成')
  drawWeeklyPoster(ctx, payload)
  const image = canvas.toDataURL('image/png')
  if (!image.startsWith('data:image/png')) throw new Error('海报未生成，请重试。')
  return image
}
