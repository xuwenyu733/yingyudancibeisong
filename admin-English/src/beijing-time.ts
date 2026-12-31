// Same day boundary as the learning reports, including on machines set to UTC.
const clock = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})
export function beijingTime(iso:string) {
  if(typeof iso!=='string'||!iso.trim())return '时间未知'
  const value=new Date(iso)
  return Number.isFinite(value.valueOf()) ? clock.format(value)+' 北京时间' : '时间未知'
}
