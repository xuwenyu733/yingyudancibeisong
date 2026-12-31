import {nicknameInitial} from './child-creation-request'

export interface AvatarOption {
  id: string
  label: string
  color: string
  bg: string
}

export const AVATAR_OPTIONS: AvatarOption[] = [
  { id: 'mint', label: '薄荷绿', color: '#0b8061', bg: '#d9f3e8' },
  { id: 'orange', label: '暖橙色', color: '#b25412', bg: '#ffe8cc' },
  { id: 'sky', label: '天空蓝', color: '#2966ba', bg: '#dbeafe' },
  { id: 'violet', label: '葡萄紫', color: '#7651c3', bg: '#ede9fe' },
]

export function avatarDataUrl(option: AvatarOption, name = '词') {
  const letter = (nicknameInitial(name) || '词')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const svg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80">
  <circle cx="40" cy="40" r="40" fill="${option.bg}"/>
  <circle cx="40" cy="40" r="30" fill="${option.color}"/>
  <text x="40" y="52" text-anchor="middle" fill="#ffffff" font-size="30" font-family="Nunito, PingFang SC, Microsoft YaHei, sans-serif" font-weight="700">${letter}</text>
</svg>`.trim()
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

export function resolveAvatar(name?: string, childId?: string) {
  let id:string|null=null
  try{if(childId)id=localStorage.getItem('wq_avatar_id:' + childId)}catch{ /* use the default colour */ }
  const option = AVATAR_OPTIONS.find((item) => item.id === id) || AVATAR_OPTIONS[0]
  return avatarDataUrl(option, name || '词')
}
