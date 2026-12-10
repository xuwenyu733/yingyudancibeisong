const ACTIVITY_HINTS = {
  read: '翻开故事',
  tea: '一起喝茶',
  light: '看看星光',
  rocket: '启动火箭',
};

export function furnitureHintLabel({ kind, isSeat, isWater, isLamp, seated, lampOn, recentlyWatered }) {
  if (isSeat) return seated ? '起立' : '坐下';
  if (isLamp) return lampOn ? '关闭灯光' : '打开灯光';
  if (isWater) return recentlyWatered ? '刚刚浇过水' : '给花浇水';
  return ACTIVITY_HINTS[kind] || '';
}
