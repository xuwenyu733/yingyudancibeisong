import type { AdminRole } from './types'

export const roleLabels: Record<AdminRole, string> = {
  EDITOR: '教研校对',
  SUPPORT: '家长服务',
  ADMIN: '运营管理员',
  SUPER_ADMIN: '超级管理员',
}

export const roleScope: Record<AdminRole, string> = {
  EDITOR: '可查看学习汇总、校对和导出词库，不能发布，也不能查询家庭与订单。',
  SUPPORT: '可查询家庭、孩子和历史订单，不能修改词库或发放积分。',
  ADMIN: '可维护词库、查询家庭与历史订单，商城和任务只读，不能发放积分。',
  SUPER_ADMIN: '可管理账号和岗位、查看审计、核对家庭申请、发放积分和修改商品与任务。',
}

const operations = ['/dashboard', '/catalog', '/users', '/orders', '/shop', '/tasks']
const pages: Record<AdminRole, string[]> = {
  ADMIN: operations,
  SUPER_ADMIN: [...operations, '/admins', '/audits'],
  EDITOR: ['/dashboard', '/catalog'],
  SUPPORT: ['/dashboard', '/users', '/orders'],
}

// One list for the side bar, sign-in return path and browser history.
// The server still authorizes every action independently.
export function staffPage(role: AdminRole | undefined, path: string) {
  return !!role && Object.hasOwn(pages, role) && pages[role].includes(path)
}
