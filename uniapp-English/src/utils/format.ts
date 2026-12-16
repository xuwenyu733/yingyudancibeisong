export function yuan(cents: number) {
  const value = cents / 100;
  return Number.isInteger(value) ? `¥${value}` : `¥${value.toFixed(2)}`;
}

export function gradeLabel(grade: number) {
  const labels = [
    "",
    "一年级",
    "二年级",
    "三年级",
    "四年级",
    "五年级",
    "六年级",
    "七年级",
    "八年级",
    "九年级",
  ];
  return labels[grade] || `${grade}年级`;
}

export function stageLabel(grade: number) {
  return grade >= 7 ? "初中" : "小学";
}

export function errorMessage(error: unknown) {
  if (error instanceof Error && (error.name === 'QuotaExceededError' || /setStorageSync:fail|storage quota/i.test(error.message))) {
    return '本机空间不足，请腾出空间后再试。请保留尚未同步的学习数据。'
  }
  if (error instanceof Error && error.name === 'SecurityError') return '请检查浏览器是否允许本网站保存数据。'
  return error instanceof Error ? error.message : "请求失败";
}
