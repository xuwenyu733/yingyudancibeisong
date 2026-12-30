// Only use bundled art for the matching presets. New catalogue entries get a generic badge.
export function shopArt(id: string, folder = "/static/illustrations/"): string {
  switch (id) {
    case "sofa-left": return folder+"sofa.svg";
    case "table-center": return folder+"tea-table.svg";
    case "lamp-night": return folder+"nightlight.svg";
    case "outfit-pink": return folder+"fur-pink.svg";
    case "outfit-mint": return folder+"fur-mint.svg";
    case "outfit-default": return folder+"fur-default.svg";
    default: return folder+"cabin.svg";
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

export function offerDetail(item: {id:string;category:string}) {
  if(item.category==="furniture"){
    const required=item.id==="sofa-left"?"沙发":item.id==="table-center"?"矮桌":"对应家具";
    return "兑换的是摆放方案。楼层里要有未锁定的"+required+"和足够的空位。";
  }
  return item.category==="decor" ? "兑换后从背包开启，进屋时生效。" : "兑换后自动穿戴，可随时恢复原色。";
}
