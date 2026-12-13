// Only use bundled art for the matching presets. New catalogue entries get a generic badge.
export function shopArt(id: string): string {
  switch (id) {
    case "sofa-left": return "/static/illustrations/sofa.svg";
    case "table-center": return "/static/illustrations/tea-table.svg";
    case "lamp-night": return "/static/illustrations/nightlight.svg";
    case "outfit-pink": return "/static/illustrations/fur-pink.svg";
    case "outfit-mint": return "/static/illustrations/fur-mint.svg";
    case "outfit-default": return "/static/illustrations/fur-default.svg";
    default: return "/static/illustrations/cabin.svg";
  }
}

// Existing installations may still have legacy prototype descriptions.
export function shopDescription(id: string, desc = ""): string {
  switch (id) {
    case "table-center": return "把矮桌摆到当前楼层中央。留出空位，解锁桌子后再进屋。";
    case "sofa-left": return "把沙发往左挪到后墙边。请留出空位并解锁沙发。";
    case "lamp-night": return "打开台灯时，房间会亮起柔和的琥珀色暖光。在背包里可以关闭。";
    case "outfit-mint": return "给伙伴换上清新的薄荷绿毛色，保留原来的花纹和表情。";
    case "outfit-pink": return "给伙伴换上柔和的樱花粉毛色，保留原来的花纹和表情。";
    case "outfit-default": return "恢复伙伴原来的毛色，不会换掉你的伙伴。";
    default: return desc.replace(/（占位换装[^）]*）/g, "");
  }
}
