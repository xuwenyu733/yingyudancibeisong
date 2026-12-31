export interface ParentUser {
  id: string;
  openid: string;
  nickname: string;
  currentChildId: string | null;
  authRevision: number;
  /** A server-issued login reference, never a credential by itself. */
  deviceId?: string;
}

export interface ChildProfile {
  previousGrade?:number|null;
  previousBook?:string|null;
  id: string;
  parentId: string;
  nickname: string;
  grade: number;
  textbookId: string | null;
  newWordsPerDay: number;
  reviewLimitPerDay: number;
  paceWithReviews?: boolean;
}

export interface Textbook {
  id: string;
  name: string;
  publisher: string;
  grade: number;
  volume: string;
}

export interface Unit {
  id: string;
  textbookId: string;
  title: string;
  order: number;
  free: boolean;
}

export interface Word {
  id: string;
  unitId: string;
  spelling: string;
  phonetic: string;
  meaning: string;
  example: string;
}

export interface Plan {
  id: string;
  name: string;
  price: number;
  days: number;
  highlight: boolean;
  desc: string;
}

export interface MembershipRecord {
  planName?: string | null;
  parentId: string;
  planId: string;
  startAt: string;
  endAt: string;
}

export interface OrderRecord {
  planName?: string | null;
  planDays?: number | null;
  id: string;
  parentId: string;
  planId: string;
  amount: number;
  status: 'pending' | 'paid' | 'closed';
  outTradeNo: string | null;
  channel: 'mock' | 'wechat';
  prepayId: string | null;
  transactionId: string | null;
  paidAt: string | null;
  createdAt: string;
}

export interface AttemptRecord {
  spellingSnapshot?:string;
  meaningSnapshot?:string;
  deferredDay?:string;
  delayedRecall?: boolean;
  recallAssessment?: boolean;
  assessmentDays?: 7 | 30;
  assessmentCohortDay?: string;
  outsideWindow?: boolean;
  recentExposure?: boolean;
  exposureGapSeconds?: number;
  exercise?: string;
  skill?: string;
  assisted?: boolean;
  freshContext?: boolean;
  lateSyncPending?: boolean;
  answerSupport?: 'independent' | 'choice' | 'hint' | 'reading';
  readingFallback?: boolean;
  errorKind?: string | null;
  diagnosticOnly?: boolean;
  review?: boolean;
  id: string;
  childId: string;
  wordId: string;
  correct: boolean;
  rating?: number;
  createdAt: string;
  day: string;
}

export interface WrongRecord {
  childId: string;
  wordId: string;
  wrongCount: number;
  updatedAt: string;
}

export interface ReviewStateRecord {
  childId: string;
  wordId: string;
  box: number;
  intervalDays: number;
  ease: number;
  nextReviewAt: string;
  lapses: number;
  lastRating: number;
  lastStudiedAt: string | null;
}

export interface ReminderSettingRecord {
  version?:number;
  parentId: string;
  reminderTime: string | null;
  enabled: boolean;
  accepted: boolean;
  acceptedAt: string | null;
  lastSentAt: string | null;
  lastSentDay: string | null;
}

export interface PublicChild {
  previousGrade?:number|null;
  previousBook?:string|null;
  id: string;
  paceWithReviews: boolean;
  newWordsPerDay: number;
  reviewLimitPerDay: number;
  nickname: string;
  grade: number;
  textbookId: string | null;
}

export function toPublicChild(child: ChildProfile): PublicChild {
  return {
    id: child.id,
    ...(child.previousBook && child.previousGrade ? {previousGrade:child.previousGrade,previousBook:child.previousBook}:{}),
    newWordsPerDay: child.newWordsPerDay,
    reviewLimitPerDay: child.reviewLimitPerDay,
    paceWithReviews: child.paceWithReviews ?? false,
    nickname: child.nickname,
    grade: child.grade,
    textbookId: child.textbookId,
  };
}

export interface PublicStudyWord {
  id: string;
  unitId: string;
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
  audioUrl: string;
  queueKind: 'new' | 'review';
  box: number;
  nextReviewAt: string | null;
}
