import { computed, ref } from '@client/utils/reactivity';
import { fetchChildren, fetchReminder, fetchTextbooks, fetchWeekly, updateChildTextbook } from '@client/api';
import type { Child, ReminderStatus, Textbook, WeeklyReport } from '../contracts/api';
import type { PracticeProfile } from './practice-storage';
import type { useGuardianPage } from './use-guardian-page';
import { notifyPlanChange } from './daily-goal';
import { errorMessage, gradeLabel } from '@client/utils/format';
import { bookLabel, isStudyBook } from './learning-copy';

type Page = ReturnType<typeof useGuardianPage>;
type Model<T> = { value:T };
export function childLabel(child: Child, children:Child[], books:Textbook[]) {
  const label = child.nickname + ' · ' + gradeLabel(child.grade);
  if (!children.some(x=>x.id !== child.id && x.nickname===child.nickname && x.grade===child.grade)) return label;
  const book = books.find(b=>b.id===child.textbookId);
  return label + ' · 档案 ' + child.id.slice(-6).toUpperCase() +
    (book ? ' · '+bookLabel(book) : '') + ' · 每天 ' + (child.newWordsPerDay ?? 10) + ' 词';
}

export function useFamilyPanels(
  scope:Page, children:Model<Child[]>, current:()=>Child|undefined,
  books:Model<Textbook[]>, reminder:Model<ReminderStatus|null>, report:Model<WeeklyReport|null>,
  applyGoal:(next:Child, discard?:boolean)=>void, editing:()=>boolean, onGrade?:(child:Child)=>void,
) {
  const bookError=ref(''), reminderError=ref(''), weeklyError=ref(''), planError=ref('');
  const promotion=ref(''), promoting=ref(false), promotionNotice=ref('');
  const nextBooks=computed(()=>{
    const grade=current()?.grade;
    if(!grade || grade>=9) return [];
    return books.value.filter(b=>b.grade===grade+1 && isStudyBook(b) &&
      b.units.some(unit=>unit.wordCount>0));
  });
  const subtitle=(child:Child)=>childLabel(child,children.value,books.value);
  let readBooks=0,readReminder=0,readWeekly=0,readFamily=0;
  function invalidate(reminderOnly=false) {
    readFamily++;
    if (reminderOnly) readReminder++;
  }
  function reset() {
    invalidate(true); readBooks++; readWeekly++;
    promotion.value = promotionNotice.value = '';
    promoting.value=false;
    bookError.value=reminderError.value=weeklyError.value=planError.value='';
  }
  async function reloadBooks(profile=scope.start()) {
    if(!profile)return;
    const serial=++readBooks;
    bookError.value='';
    try {
      const list=await fetchTextbooks();
      if(!scope.current(profile)||serial!==readBooks)return;
      books.value=list.items;
    if(promotion.value && promotion.value!=='select:' && !nextBooks.value.some(book=>book.id===promotion.value)){promotion.value='';promotionNotice.value='待升教材已更新，请重新选择。'}
      if(!nextBooks.value.some(b=>b.id===promotion.value))promotion.value='';
    }catch(e) {
      if(scope.current(profile)&&serial===readBooks)bookError.value=errorMessage(e);
    }
  }
  async function reloadReminder(profile=scope.start()) {
    if(!profile)return;
    const serial=++readReminder;
    reminderError.value='';
    try {
      const latest=await fetchReminder();
      if(!scope.current(profile)||serial!==readReminder)return;
      reminder.value=latest;
    }catch(e){
      if(scope.current(profile)&&serial===readReminder)reminderError.value=errorMessage(e);
    }
  }
  async function reloadWeekly(profile=scope.start()) {
    if(!profile)return;
    const serial=++readWeekly;
    weeklyError.value='';
    try {
      const latest=await fetchWeekly();
      if(!scope.current(profile)||serial!==readWeekly)return;
      if((latest.child?.id||'')!==profile.childId)throw new Error('周报与当前孩子不一致，请重新加载。');
      report.value=latest;
    }catch(e){
      if(scope.current(profile)&&serial===readWeekly)weeklyError.value=errorMessage(e);
    }
  }
  function start(profile:PracticeProfile) {
    void reloadBooks(profile);
    void reloadReminder(profile);
    void reloadWeekly(profile);
  }
  // Re-read small independently recoverable sections. Never wipe another
  // guardian draft or make successful fields depend on the reminder provider.
  async function revisit(profile=scope.start(),discard=false) {
    if(!profile || editing() || promoting.value)return;
    const serial=++readFamily;
    planError.value='';
    start(profile);
    try {
      const list=await fetchChildren();
      if(serial!==readFamily || editing())return;
      if(!scope.current(profile)){scope.refresh();return;}
      if((list.currentChildId||'')!==profile.childId){void scope.load();return;}
      const updated=list.items.find(c=>c.id===profile.childId);
      const active=current();
      if(updated && active){
        applyGoal(updated,discard);
        active.previousBook=updated.previousBook;active.previousGrade=updated.previousGrade;
        if(active.textbookId!==updated.textbookId || active.grade!==updated.grade) {
          promotion.value = '';
          promotionNotice.value='学习计划已在其他设备更新。';
          active.textbookId=updated.textbookId;
          active.grade=updated.grade;
          onGrade?.(active);
        }
      }
      children.value=list.items.map(c=>active?.id===c.id ? active : c);
    }catch(e){
      if(scope.current(profile)&&serial===readFamily)planError.value=errorMessage(e);
    }
  }
  function togglePromotion(){
    promotionNotice.value='';
    promotion.value=promotion.value ? '' : nextBooks.value.length>1 ? 'select:' : nextBooks.value[0]?.id || '';
  }
  async function promote() {
    const owner=scope.start(), child=current(), id=promotion.value;
    if(!owner || !child || editing() || promoting.value || !id || !nextBooks.value.some(b=>b.id===id))return;
    const nextGrade=child.grade+1;
    invalidate();
    promoting.value=true;
    promotionNotice.value='';
    try {
      const result=await updateChildTextbook(child.id,id,{promoteFromGrade:child.grade, expectedTextbookId:child.textbookId||''});
      if(!scope.current(owner))return;
      if(result.grade!==nextGrade || result.textbookId!==id || result.id!==child.id)throw new Error('升级结果尚未确认，请刷新档案。');
      child.previousBook=result.previousBook??child.textbookId; child.previousGrade=result.previousGrade??child.grade;
      child.grade=result.grade;
      child.textbookId=result.textbookId;
      onGrade?.(child);
      promotion.value='';
      promotionNotice.value='已升至'+gradeLabel(result.grade)+'，原来的练习和复习记录都在。';
      notifyPlanChange();
      start(owner);
    }catch(e){
      if(scope.current(owner))promotionNotice.value=errorMessage(e)+' 可刷新档案核对结果。';
    }finally{if(scope.current(owner))promoting.value=false;}
  }
  async function undoPromotion() {
    const owner=scope.start(),child=current()
    if(!owner || !child || !child.previousGrade || !child.previousBook || editing() || promoting.value)return
    const previousGrade=child.previousGrade
    const book=child.previousBook
    invalidate();promoting.value=true;promotionNotice.value=''
    try{
      const saved=await updateChildTextbook(child.id,book,{undoPromotion:true,fromTextbookId:child.textbookId||''})
      if(!scope.current(owner))return
      if(saved.id!==child.id || saved.grade!==previousGrade || saved.textbookId!==book)throw Error('尚未确认恢复结果。')
      Object.assign(child,{grade:saved.grade,textbookId:saved.textbookId,previousGrade:null,previousBook:null})
      onGrade?.(child)
      promotion.value=''
      promotionNotice.value='已恢复到'+gradeLabel(previousGrade)+'，历史成绩保留。'
      notifyPlanChange();start(owner)
    }catch(e){
      if(scope.current(owner))promotionNotice.value=errorMessage(e)+' 请刷新档案核对结果。'
    }finally{if(scope.current(owner))promoting.value=false}
  }
  function hasDuplicate(child:Child) {
    return children.value.some(c=>c.id!==child.id && c.grade===child.grade && c.nickname===child.nickname);
  }
  return { bookError, reminderError, weeklyError, planError, reloadBooks, reloadReminder, reloadWeekly, hasDuplicate,
    revisit, start, invalidate, reset, promotion, promoting, promotionNotice, nextBooks, subtitle, togglePromotion, promote, undoPromotion };
}
