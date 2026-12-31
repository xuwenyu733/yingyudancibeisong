export interface PublicUser {
  id: string;
  nickname: string;
  currentChildId: string | null;
}

export interface Child {
  checkPacing?:boolean;
  previousGrade?:number|null;
  previousBook?:string|null;
  id: string;
  nickname: string;
  grade: number;
  textbookId: string | null;
  newWordsPerDay?: number;
  reviewLimitPerDay?: number;
  paceWithReviews?: boolean;
}

export type SkillFocus = 'listenSkill' | 'readSkill' | 'buildSkill' | 'writeSkill' | 'useSkill';
export type PracticeFocus = SkillFocus | 'unitExtra' | 'today' | 'recall' | 'recall30' | 'mistakes' | 'dictation' | 'tiles' | 'unitTest' | 'learned' | 'units' | 'rewrite';
export type PracticeExercise = 'read' | 'listen' | 'spell' | 'write' | 'context' | 'dictation' | 'tiles';
export type PracticeSkill = 'meaning' | 'listening' | 'spelling' | 'context';
export interface PracticeWord extends Word {
  contextAnswer?:string;
  freshContext?: boolean;
  exercise: PracticeExercise;
  skill?: PracticeSkill;
  contextPrompt?: string;
  showSpellingHint?: boolean;
  courseImage?: { src: string; column: number; row: number; columns: number; rows: number };
}
export interface PracticePacket {
  creditableReviews?: number;
  sessionId: string; childId: string; grade: number; title: string; words: PracticeWord[];
  assessmentDays?: 7 | 30;
  unitTest?: boolean;
  completedTest?: SessionResult;
  preparedLesson?: string;
  dailyPractice?: boolean;
  choicePool?: Pick<Word, 'spelling' | 'meaning' | 'unitId'>[];
  courseVersion?: number;
}
export interface PracticeAnswer { wordId: string; answer: string; readingFallback?: boolean; assisted?: boolean }

export interface Word {
  unitId?: string;
  id: string;
  spelling: string;
  phonetic: string;
  meaning: string;
  example: string;
  exampleZh?: string;
  exampleForm?: { phrase: string; note: string };
  recordingPhonetic?: boolean;
  usageCue?: string;
  usageContrasts?: { spelling: string; cue: string }[];
  exampleAudioUrl?: string;
  audioUrl?: string;
  /** new=新词 review=到期复习 */
  queueKind?: "new" | "review";
  /** 0 为未学，1–7 为复习进度。 */
  box?: number;
  nextReviewAt?: string | null;
}

export interface UnitView {
  id: string;
  title: string;
  order: number;
  free: boolean;
  locked: boolean;
  wordCount: number;
  learnedCount?: number;
  unitTest?: { status: 'started' } | { status: 'done'; total: number; correct: number; day: string };
}

export interface Textbook {
  id: string;
  name: string;
  publisher: string;
  grade: number;
  volume: string;
  units: UnitView[];
}

export interface ReviewPreview { day: string; count: number }

export interface MissionTask {
  id: string;
  key: string;
  metric?: 'attempts' | 'study_count' | 'correct' | 'review_correct';
  /** Upper bound for this child's remaining eligible attempts, never a reward promise. */
  remainingCapacity?: number;
  suggestedReviewIds?: string[];
  title: string;
  desc: string;
  target: number;
  reward: number;
  progress: number;
  complete: boolean;
  claimed: boolean;
  claimable: boolean;
}

export interface MissionStatus {
  childId?: string;
  day: string;
  balance: number;
  checkIn: {
    done: boolean;
    streak: number;
    reward: number;
    rewardPreview: number;
  };
  tasks: MissionTask[];
}

export interface TodayTask {
  day?: string;
  nextReview?: ReviewPreview;
  recallTotal?: number;
  recall30Total?: number;
  recallReady?: number;
  recall30Ready?: number;
  needChild: boolean;
  child: Child | null;
  textbook: { id: string; name: string } | null;
  unit: { id: string; title: string; locked: boolean } | null;
  words: Word[];
  studiedToday: number;
  dailyLimit: number;
  remaining: number;
  introducedToday?: number;
  newLimit?: number;
  newRemaining?: number;
  /** Soft home recommendation. newRemaining still enforces the parent limit. */
  suggestedNew?: number;
  reviewLimit?: number;
  reviewDue?: number;
  reviewBacklog?: number;
  reviewedToday?: number;
  newBatchSize?: number;
  reviewRemaining?: number;
  courseWords?: Array<{ id: string; unitId: string; review: boolean }>;
  streak: number;
}

// Explanations for mistakes are available only in a submitted result.
export interface ScoredSpelling {
  audioUrl?: string; unavailable?:boolean;
  wordId: string; spelling: string; meaning: string; userAnswer: string; exercise: 'write';
  usageCue?: string;
  answerCue?: string;
}

export interface SessionResult {
  priorSubmission?:boolean;
  unitSubmittedAt?:string;
  submittedDay?:string;
  archivedScore?:boolean;
  coverage?: { unitId: string; total: number; tested: number; extra: number; remaining: number };
  lateSyncPending?: number;
  reducedRewards?: number;
  changedWords?: number;
  activeSeconds?: number;
  unitTest?: {
    unitId: string; title: string;
    wrongs: ScoredSpelling[];
  };
  day?: string;
  nextReview?: ReviewPreview;
  assessment?: boolean;
  assessmentDays?: 7 | 30;
  independentCorrect?: number;
  choiceCorrect?: number;
  hintedCorrect?: number;
  fallbackCorrect?: number;
  assessmentWrongs?: ScoredSpelling[];
  outsideWindow?: number;
  uncreditedAnswers?: number;
  mode: 'normal' | 'review';
  retryWords: number;
  correct: number;
  total: number;
  accuracy: number;
  studiedToday: number;
  dailyLimit: number;
  boxes?: { wordId: string; box: number }[];
  earnedPoints?: number;
  balance?: number;
  eventId?: string;
  /** Credited attempts, including missed words. Older receipts contain only reward hits. */
  introduced?: number;
  practicedReviews?: number;
  learned?: number;
  reviewed?: number;
}

export interface ShopGoods {
  id: string;
  name: string;
  category: string;
  price: number;
  desc: string;
  roomAction?: Record<string, unknown>;
  owned?: boolean;
  equipped?: boolean;
  usable?: boolean;
}

export interface WrongWord extends Word {
  wrongCount: number;
  box?: number;
}

export interface ReviewLoad {
  day: string;
  introduced: number;
  reviewLimit: number;
  reviewed: number;
  due: number;
  scheduledTomorrow: number;
  capacity: number;
}

export interface WeeklyReport {
  /** Distinct mistaken word IDs before limiting wrongTop. Older servers omit this count. */
  wrongWordCount?: number;
  assessmentOnlyDays?: number;
  historicalRecall?:{label:string;timely:number;activeSubmitted:number;activeTimely:number};
  missedAssessment?:Array<{id:string;spelling:string;meaning:string}>;
  trainingBreakdown?: { silentReading: number; other: number; freshAttempted: number; freshCorrect: number };
  training?: Array<{
    focus: SkillFocus; attempted: number; correct: number; supported: number;
    hinted?: number; readInstead?: number; guidedChoice?: number;
  }>;
  upcoming?: { days: Array<{ day: string; count: number }>; carry: number; dailyLimit: number; recommended: number; target: number; adaptive: boolean; hasLearned: boolean };
  reviewLoad?: ReviewLoad;
  practiceStats?: { distinctWords:number; reviewAttempts:number; recoveredWords:number };
  firstAttempts?: { independent: number; choice: number; hint: number; reading: number; unknown: number; missed: number };
  familyPractice?: { audioUrl?:string; id: string; spelling: string; meaning: string; reason: string }[];
  recallPace?: {tested:number; correct:number; shortenHardWords:boolean};
  recallWindows?: { lateSyncPending?:number; unknownExposure?:number; pending?:number; missed?:number; nextClose?:string; withoutEarlierTest?:number; withoutEarlierCorrect?:number; days: 7 | 30; assigned: number; tested: number; independentCorrect: number; recentExposure: number; cleanSample?: number; cleanCorrect?: number; late?: number }[];
  skills?: { skill: PracticeSkill; attempted: number; secure: number }[];
  contextEvidence?: { activity: string; attempts?: number; completed?: number; assisted?: number; independentCorrect?: number; steps?: number }[];
  recallCoverage?: { assessed: number; eligible: number };
  period: { start: string; end: string };
  delayedRecall: { correct: number; total: number; accuracy: number | null };
  practiceSuggestion: string;
  child: Child | null;
  studiedCount: number;
  accuracy: number;
  activeDays: number;
  streak: number;
  wrongTop: { id?:string; audioUrl?:string; spelling: string; meaning: string; wrongCount: number; retired?: boolean; revised?: boolean; legacyMeaning?:boolean }[];
  daily: { date: string; count: number }[];
}

export interface ReminderStatus {
  version?:number;
  refreshPending?:boolean;
  latestState?:string;
  nextGrantDay?:string;
  reminderTime?: string | null;
  unstudiedCount?: number;
  enabled: boolean;
  accepted: boolean;
  studiedToday: boolean;
  lastSentAt: string | null;
  lastSentDay: string | null;
  childName: string | null;
  templateConfigured: boolean;
  subscriptionTemplate?: string;
  mode: "wechat" | "mock";
}

export interface ReminderSendResult {
  parentId: string;
  day: string;
  status: string;
  reason: string;
}

/** 1 不认识 / 2 模糊 / 3 认识 */
export type MasteryRating = 1 | 2 | 3;
