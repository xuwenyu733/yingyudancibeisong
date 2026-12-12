import type { CreatedOrder, MembershipStatus, Plan } from '../contracts/api';

// Use the same local date as the learning server, including near midnight.
export function chinaDateTime(value?: string | null) {
  if (!value) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ') : '';
}

export function membershipTitle(status: MembershipStatus | null) {
  if (!status) return '正在查询会员状态…';
  if (!status.active) return '当前是免费体验';
  const end = chinaDateTime(status.endAt);
  return (status.planName || '会员') + '生效中' + (end ? '，至 ' + end : '');
}

export function checkoutMode(status: MembershipStatus | null, inWechat = false) {
  if (status?.wechatPayReady) return inWechat ? 'wechat' : 'mini-only';
  return status?.allowMock === true ? 'mock' : 'unavailable';
}

export function checkoutHint(mode: ReturnType<typeof checkoutMode>) {
  if (mode === 'mock') return '本机体验可以模拟开通，不会扣款。';
  if (mode === 'wechat') return '请家长核对价格和有效期，再确认微信支付。';
  if (mode === 'mini-only') return '请家长在微信小程序中开通。';
  return '暂时无法开通，请稍后再试。';
}

export function offerRequest(plan: Plan) {
  return { planId: plan.id, expectedName: plan.name, expectedPrice: plan.price, expectedDays: plan.days };
}

export function orderMatchesOffer(order: CreatedOrder, plan: Plan) {
  return order.planId === plan.id && order.amount === plan.price &&
    order.planName === plan.name && order.planDays === plan.days;
}

export function orderStatusLabel(status: string, channel: string) {
  if (status === 'closed') return '已关闭';
  if (status === 'paid') return channel === 'mock' ? '已模拟开通' : '已支付';
  if (status === 'pending') return channel === 'mock' ? '未完成模拟开通' : '待支付';
  return '状态待确认';
}
