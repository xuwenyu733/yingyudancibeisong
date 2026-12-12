export const read = (key: string) => localStorage.getItem(key) ?? '';
export const write = (key: string, value: string) => localStorage.setItem(key, value);
export const remove = (key: string) => localStorage.removeItem(key);

export const keys = () => Object.keys(localStorage);
