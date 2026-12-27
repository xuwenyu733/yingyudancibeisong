import type { Prisma } from '@prisma/client';
import { toPublicWord } from '../common/word';
import { loadRecallProbes, orderTraining } from './forgetting-risk';
import { makeContextPrompt, skillFor, type Exercise } from './learning-evidence';

// Keep the five visible tasks distinct even though choice spelling and
// free spelling share the same long-term skill history in older profiles.
const drills = {
  listenSkill: { title: '听发音，找意思', exercise: 'listen', formats: ['listen'] },
  readSkill: { title: '读单词，选词义', exercise: 'read', formats: ['read'] },
  buildSkill: { title: '听音拼一拼', exercise: 'tiles', formats: ['tiles','spell'] },
  writeSkill: { title: '自己写出来', exercise: 'write', formats: ['write','dictation'] },
  useSkill: { title: '放进句子里', exercise: 'context', formats: ['context'] },
} as const;
export type SkillFocus = keyof typeof drills;

export function isSkillFocus(focus?:string): focus is SkillFocus {
  return !!focus && Object.prototype.hasOwnProperty.call(drills, focus);
}

type Answer = { exercise: string | null; correct: boolean; answerSupport: string | null };
export function weeklyTraining(attempts: readonly Answer[]) {
  return (Object.keys(drills) as SkillFocus[]).map(focus => {
    const formats: readonly string[] = drills[focus].formats;
    const relevant = attempts.filter(item => formats.includes(item.exercise ?? '') &&
      !(item.exercise === 'listen' && item.answerSupport === 'reading'));
    const hits = relevant.filter(item => item.correct);
    return { focus, attempted: relevant.length, correct: hits.length,
      supported: hits.filter(item => item.answerSupport === 'hint' || item.answerSupport === 'reading').length };
  });
}

// Fresh prompts for a transfer check. Pair form AND sense, never reuse
// the original recording to read aloud a different sentence.
const freshPrompts = new Map([
  ['hello|你好（问候）','Say _____ to our new teacher.'],
  ['hi|嗨（打招呼）','I wave and say _____ to Kim.'],
  ['bye|再见','It is time to say _____ to my friends.'],
  ['open|打开','Please _____ the blue box.'],
  ['pencil|铅笔','I draw a little fox with my _____.'],
  ['book|书','Can I read this _____ with you?'],
  ['apple|苹果','I put an _____ in my school bag.'],
  ['dog|狗','My _____ runs after the ball.'],
  ['cat|猫','The _____ is sleeping under my chair.'],
  ['sun|太阳','The _____ is behind the clouds.'],
  ['water|水','Please bring me a cup of _____.'],
  ['water|浇水','Can you _____ my flowers today?'],
  ['seed|种子','One tiny _____ can grow into a tree.'],
  ['leaf|叶子','There is a green _____ on my desk.'],
  ['grow|生长','Plants need light to _____.'],
  ['strawberry|草莓','I cut a _____ in half for my friend.'],
  ['observe|观察','Let us _____ the birds by the river.'],
  ['measure|测量','We can _____ the table with a ruler.'],
  ['compare|比较','Please _____ the two maps and find a difference.'],
  ['evidence|证据','The tracks are _____ that a fox was here.'],
  ['explain|解释','Can you _____ the rules of the game?'],
]);

export async function trainingPacket(db: Prisma.TransactionClient, childId: string, focus: SkillFocus, now = new Date()) {
  const drill = drills[focus];
  const exercise: Exercise = drill.exercise;
  const misses = await db.studyAttempt.findMany({
    where:{ childId, diagnosticOnly:false, recallAssessment:false, exercise:{in:[...drill.formats]},
      word:{retired:false}, NOT: { answerSupport:'reading', exercise:'listen' } },
    select:{wordId:true, correct:true, answerSupport:true},
    orderBy:[{createdAt:'desc'},{id:'asc'}],take:80,
  });
  const seen = new Set<string>();
  const priority = misses.flatMap(row => {
    if (seen.has(row.wordId)) return [];
    seen.add(row.wordId);
    return !row.correct || row.answerSupport === 'hint' || row.answerSupport === 'reading' ? [row.wordId] : [];
  });
  const scope = {childId, word:{retired:false}};
  const [weak, due] = await Promise.all([
    priority.length ? db.reviewState.findMany({ where:{...scope,wordId:{in:priority}}, include:{word:true}}) : [],
    db.reviewState.findMany({where:scope, orderBy:[{nextReviewAt:'asc'},{lastStudiedAt:'asc'},{wordId:'asc'}],include:{word:true},take:60}),
  ]);
  const byId = new Map([...weak,...due].map(row=>[row.wordId,row]));
  const candidates = [];
  for (const row of byId.values()) {
    const word = toPublicWord(row.word);
    const prompt = exercise === 'context' ?
      freshPrompts.get(word.spelling + '|' + word.meaning) ?? makeContextPrompt(word.spelling, word.example) : undefined;
    if (exercise === 'context' && !prompt) continue;
    if (exercise === 'tiles' && !/[a-z]/i.test(word.spelling)) continue;
    candidates.push({ ...row, word, prompt });
  }
  const probes = await loadRecallProbes(db,childId,candidates.map(r=>r.wordId),now);
  const ordered = orderTraining(candidates, new Set(priority), probes, now);
  const words = [];
  const included = new Set<string>();
  for (const row of ordered) {
    const {word,prompt} = row;
    const label = word.spelling.toLowerCase().trim();
    if (included.has(label)) continue;
    words.push({ ...word, queueKind:'review' as const, box:row.box, nextReviewAt:row.nextReviewAt.toISOString(),
      exercise, skill:skillFor(exercise), ...(prompt ? { contextPrompt:prompt } : {}) });
    included.add(label);
    if (words.length === 3) break;
  }
  return {title:drill.title,words};
}
