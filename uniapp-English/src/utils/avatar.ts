import {nicknameInitial} from './child-creation-request'

export interface AvatarOption {
  id: string;
  label: string;
  color: string;
  bg: string;
}

export const AVATAR_OPTIONS: AvatarOption[] = [
  { id: "mint", label: "薄荷绿", color: "#0b8061", bg: "#d9f3e8" },
  { id: "orange", label: "暖橙色", color: "#b25412", bg: "#ffe8cc" },
  { id: "sky", label: "天空蓝", color: "#2966ba", bg: "#dbeafe" },
  { id: "violet", label: "葡萄紫", color: "#7651c3", bg: "#ede9fe" },
];

export function avatarLetter(name?: string) {
  return nicknameInitial(name) || "词";
}

export function resolveAvatarOption() {
  const id = uni.getStorageSync("wq_avatar_id") || AVATAR_OPTIONS[0].id;
  return AVATAR_OPTIONS.find((item) => item.id === id) || AVATAR_OPTIONS[0];
}
