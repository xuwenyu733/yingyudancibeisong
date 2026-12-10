export function statusLabel(status: string) {
  const map: Record<string, string> = {
    paid: '已支付',
    pending: '待支付',
    created: '已创建',
    failed: '失败',
    closed: '已关闭',
  }
  return map[status] || status
}
