export interface PublicUser {
  id: string
  nickname: string
  currentChildId: string | null
}

export interface Child {
  id: string
  newWordsPerDay?: number
  nickname: string
  grade: number
  textbookId: string | null
}

export type PracticeExercise = 'read' | 'listen' | 'spell' | 'write' | 'context';
export type PracticeSkill = 'meaning' | 'listening' | 'spelling' | 'context';
export interface PracticeWord extends Word {
  exercise: PracticeExercise;
  skill?: PracticeSkill;
  contextPrompt?: string;
  showSpellingHint?: boolean;
  exampleAudioUrl?: string;
  courseImage?: { src: string; column: number; row: number; columns: number; rows: number };
}
export interface PracticePacket {
  sessionId: string; childId: string; grade: number; title: string; words: PracticeWord[];
  assessmentDays?: 7 | 30;
  preparedLesson?: string;
  courseVersion?: number;
}
export interface PracticeAnswer { wordId: string; answer: string; readingFallback?: boolean; assisted?: boolean }

export interface Word {
  unitId?: string
  id: string
  spelling: string
  phonetic: string
  meaning: string
  example: string
  audioUrl?: string
  queueKind?: "new" | "review"
}

export interface UnitView {
  id: string
  title: string
  order: number
  free: boolean
  locked: boolean
  wordCount: number
}

export interface Textbook {
  id: string
  name: string
  publisher: string
  grade: number
  volume: string
  units: UnitView[]
}

export interface ReviewPreview { day: string; count: number }

export interface TodayTask {
  day?: string;
  nextReview?: ReviewPreview;
  recallReady?: number;
  recall30Ready?: number;
  needChild: boolean
  child: Child | null
  textbook: { id: string; name: string } | null
  unit: { id: string; title: string; locked: boolean } | null
  words: Word[]
  studiedToday: number
  dailyLimit: number
  remaining: number
  newRemaining?: number
  reviewDue?: number
  streak: number
  member: boolean
}

export interface SessionResult {
  day?: string;
  nextReview?: ReviewPreview;
  assessment?: boolean;
  assessmentDays?: 7 | 30;
  independentCorrect?: number;
  outsideWindow?: number;
  uncreditedAnswers?: number;
  mode: 'normal' | 'review';
  retryWords: number;
  earnedPoints: number;
  balance: number;
  learned: number;
  reviewed: number;
  correct: number
  total: number
  accuracy: number
  studiedToday: number
  dailyLimit: number
  member: boolean
}

export interface WrongWord extends Word {
  wrongCount: number
}

export interface WeeklyReport {
  recallWindows?: { days: 7 | 30; assigned: number; tested: number; independentCorrect: number; recentExposure: number; cleanSample?: number; cleanCorrect?: number; late?: number }[];
  skills?: { skill: PracticeSkill; attempted: number; secure: number }[];
  contextEvidence?: { activity: string; attempts?: number; completed?: number; assisted?: number; independentCorrect?: number; steps?: number }[];
  recallCoverage?: { assessed: number; eligible: number };
  period: { start: string; end: string };
  delayedRecall: { correct: number; total: number; accuracy: number | null };
  practiceSuggestion: string;
  child: Child | null
  studiedCount: number
  accuracy: number
  activeDays: number
  streak: number
  wrongTop: { spelling: string; meaning: string; wrongCount: number }[]
  daily: { date: string; count: number }[]
}

export interface Plan {
  id: 'month' | 'term'
  name: string
  price: number
  days: number
  highlight: boolean
  desc: string
}

export interface MembershipStatus {
  active: boolean
  planId: string | null
  planName: string | null
  endAt: string | null
}

export interface CreatedOrder {
  orderId: string
  amount: number
  planId: string
  status: string
  channel?: 'mock' | 'wechat'
  payMode?: 'mock' | 'wechat'
  allowMock?: boolean
  /** @deprecated 旧字段；请用 allowMock / payMode */
  devPay?: boolean
}

export interface ReminderStatus {
  enabled: boolean
  accepted: boolean
  studiedToday: boolean
  lastSentAt: string | null
  lastSentDay: string | null
  childName: string | null
  templateConfigured: boolean
  mode: 'wechat' | 'mock'
}

export interface ReminderSendResult {
  parentId: string
  day: string
  status: string
  reason: string
}
