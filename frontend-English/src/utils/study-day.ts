const dayMs = 24 * 60 * 60_000;
const shanghaiOffset = 8 * 60 * 60_000;

export function studyDay(now = Date.now()) {
  return new Date(now + shanghaiOffset).toISOString().slice(0,10);
}

export function untilNextStudyDay(now = Date.now()) {
  return dayMs - (now + shanghaiOffset) % dayMs;
}
