export const read = (key: string) => (uni.getStorageSync(key) as string) || '';
// Some mobile storage providers return normally even when they ignore a
// write. Never tell a child the answer is safe until it can be read back.
export function write(key:string, value:string) {
  uni.setStorageSync(key,value);
  if (read(key)!==value) throw new Error('设备未能保存，请检查存储空间后重试。');
}
export const remove = (key: string) => uni.removeStorageSync(key);

export const keys = () => uni.getStorageInfoSync().keys;
