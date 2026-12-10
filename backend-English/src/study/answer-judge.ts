/** 从「英语听力」移植的默写判分（精简版） */

export function splitCoreSenses(definitionZh: string): string[] {
  return definitionZh
    .split(/[；;、，,/｜|]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => s.replace(/^[nvadjprepconjint]+[.\s]*/i, "").trim())
    .filter(Boolean);
}

function normalizeZh(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/[的地得了着过]/g, "");
}

export function wordHead(word: string): string {
  return word.split("/")[0]?.trim() || word;
}

/** 英译汉：答对任意核心释义即通过 */
export function judgeEnToZh(userInput: string, definitionZh: string): boolean {
  const answer = normalizeZh(userInput);
  if (!answer) return false;
  const senses = splitCoreSenses(definitionZh).map(normalizeZh);
  if (senses.some((s) => s === answer || s.includes(answer) || answer.includes(s))) {
    return true;
  }
  const full = normalizeZh(definitionZh);
  return full.includes(answer) && answer.length >= 2;
}

/** 汉译英：拼写与目标词（或同义可接受词）一致 */
export function judgeZhToEn(
  userInput: string,
  word: string,
  alsoAccept: string[] = [],
): boolean {
  const input = userInput.trim().toLowerCase().replace(/\s+/g, "");
  if (!input) return false;
  const heads = [word, ...alsoAccept].map((w) => wordHead(w).toLowerCase().replace(/\s+/g, ''));
  return userInput.trim() === word.trim() || heads.includes(input);
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 例句挖空：把目标词换成 ______ */
