export const read = (key: string) => (uni.getStorageSync(key) as string) || '';
export const write = (key: string, value: string) => uni.setStorageSync(key, value);
export const remove = (key: string) => uni.removeStorageSync(key);

export const keys = () => uni.getStorageInfoSync().keys;
