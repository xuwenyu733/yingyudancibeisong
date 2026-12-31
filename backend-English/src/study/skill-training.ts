import type { Prisma } from '@prisma/client';
import { toPublicWord } from '../common/word';
import { transferPrompt } from './transfer-prompt';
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
    const hinted = hits.filter(item => item.answerSupport === 'hint').length;
    const readInstead = hits.filter(item => item.answerSupport === 'reading').length;
    const guidedChoice = hits.filter(item => item.answerSupport === 'choice' &&
      (item.exercise === 'spell' || item.exercise === 'tiles')).length;
    // Choosing a spelling or arranging tiles is the exercise, not a hint.
    // Legacy records without evidence never imply that a hint was used.
    return { focus, attempted: relevant.length, correct: hits.length,
      supported: hinted + readInstead, hinted, readInstead, guidedChoice };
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

export function editorialPrompt(word:{spelling:string;meaning:string;id?:string;exampleAudioUrl?:string}) {
  // Only material paired to the original example can use its other classroom
  // context. A teacher's own example remains authoritative for that word.
  if (word.id && !word.exampleAudioUrl) return;
  return freshPrompts.get(word.spelling + '|' + word.meaning) ?? transferPrompt(word);
}

// Inflected and discontinuous phrases have an authored span. Keep all
// variable slots visible and test just one concrete fixed token in context.
export function authoredSlot(word:{spelling:string;example:string;exampleForm?:{phrase:string}}) {
  const phrase=word.exampleForm?.phrase;
  if(!phrase || !word.example.includes(phrase))return;
  const pieces=word.spelling.toLowerCase().split(/\s+/);
  if(!pieces.some(t=>['…','...','someone','something',"someone's","one's",'oneself'].includes(t)))return;
  const fixed=new Set(pieces.filter(t=>/^[a-z]{2,}$/.test(t)&&!['something','someone','oneself','doing'].includes(t)));
  const candidates=[...phrase.matchAll(/\b[a-z]+\b/ig)].filter(m=>fixed.has(m[0].toLowerCase())).sort((a,b)=>b[0].length-a[0].length);
  const match=candidates[0];
  if(!match)return;
  const offset=word.example.indexOf(phrase)+match.index;
  return {contextAnswer:match[0],prompt:word.example.slice(0,offset)+'_____'+word.example.slice(offset+match[0].length)};
}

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
  const [weak, due, difficult] = await Promise.all([

    priority.length ? db.reviewState.findMany({ where:{...scope,wordId:{in:priority}}, include:{word:true}}) : [],
    db.reviewState.findMany({where:scope, orderBy:[{nextReviewAt:'asc'},{lastStudiedAt:'asc'},{wordId:'asc'}],include:{word:true},take:60}),
    db.reviewState.findMany({where:{...scope,OR:[{lastExerciseCorrect:false},{lapses:{gt:0}}]},orderBy:[{lastExerciseCorrect:'asc'},{lapses:'desc'},{nextReviewAt:'asc'},{wordId:'asc'}],take:30,include:{word:true}}),
  ]);
  function eligible(row:(typeof due)[number]) {
    const word = toPublicWord(row.word);
    const regular = exercise === 'context' ? makeContextPrompt(word.spelling, word.example) : undefined;
    const alternate = exercise === 'context'
      ? editorialPrompt(word)
      : undefined;
    const slot=exercise==='context'&&!regular&&!alternate?authoredSlot(word):undefined;
    const prompt = alternate ?? regular ?? slot?.prompt;
    if (exercise === 'context' && !prompt) return [];
    if (exercise === 'tiles' && new Set(word.spelling.toLowerCase().replace(/[^a-z0-9]/g,'')).size<2) return [];
    return [{ ...row, word, prompt,contextAnswer:slot?.contextAnswer, alternate: !!alternate && alternate !== regular }];
  }
  const candidates = [...new Map([...weak,...due,...difficult].map(row=>[row.wordId,row])).values()].flatMap(eligible);
  const chosen = new Set(candidates.map(row=>row.wordId));
  // A fixed sixty candidates can all lack a suitable example. Keep looking
  // until three distinct eligible spellings, or the actual end of the queue.
  for (let page=due, skip=60; page.length===60 &&
      new Set(candidates.map(r=>r.word.spelling.toLowerCase().trim())).size<3; skip+=60) {
    page=await db.reviewState.findMany({where:scope, orderBy:[{nextReviewAt:'asc'},{lastStudiedAt:'asc'},{wordId:'asc'}],include:{word:true},skip,take:60});
    for (const row of page.flatMap(eligible)) {
      if (!chosen.has(row.wordId)) candidates.push(row);
      chosen.add(row.wordId);
    }
  }
  const ids=candidates.map(row=>row.wordId);
  const [probes, progress] = await Promise.all([
    loadRecallProbes(db,childId,ids,now),
    ids.length ? db.wordSkillState.findMany({
      where:{childId,wordId:{in:ids}},select:{wordId:true,skill:true,lastError:true,lastAt:true,independentStreak:true},
    }) : [],
  ]);
  const recovered = new Map<string,number>();
  for(const row of progress){
    if (row.lastError && row.lastError !== 'guided' && row.lastError !== 'audio-text') recovered.set(row.wordId,0);
  }
  for(const row of progress){
    if ((row.skill==='spelling'||row.skill==='context') && row.lastError===null &&
        recovered.get(row.wordId)!==0 && row.independentStreak>=2) {
      recovered.set(row.wordId,Math.max(recovered.get(row.wordId)??0,row.independentStreak));
    }
  }
  const ordered = orderTraining(candidates.map(r=>({...r,recoveredDays:recovered.get(r.wordId)})), new Set(priority), probes, now);
  const words = [];
  const included = new Set<string>();
  for (const row of ordered) {
    const {word,prompt,contextAnswer} = row;
    const label = word.spelling.toLowerCase().trim();
    if (included.has(label)) continue;
    words.push({ ...word, queueKind:'review' as const, box:row.box, nextReviewAt:row.nextReviewAt.toISOString(),
      exercise, skill:skillFor(exercise), ...(prompt ? { contextPrompt:prompt,contextAnswer } : {}),
      ...(row.alternate ? { freshContext:true } : {}) });
    included.add(label);
    if (words.length === 3) break;
  }
  return {title:drill.title,words};
}
