import { paintWeeklyPoster, type PosterPayload } from "./weekly-poster";

export type { PosterPayload } from "./weekly-poster";

export function drawWeeklyPoster(ctx: UniApp.CanvasContext, payload: PosterPayload) {
  paintWeeklyPoster({
    shape: ctx,
    ink: color => ctx.setFillStyle(color),
    font: size => ctx.setFontSize(size),
    width: text => ctx.measureText?.(text)?.width ?? 0,
    text: (value, x, y) => ctx.fillText(value, x, y),
  }, payload);
}
