package cn.wordquest.trial.offline;

public final class PageCycleTest {
  static void check(boolean value){if(!value)throw new AssertionError("Invalid page state");}
  public static void main(String[] args){
    PageCycle guard=new PageCycle();
    long a=guard.open();
    long request=guard.beginBack();
    check(request!=0 && guard.beginBack()==0);
    check(guard.finishBack(request)); // timer wins
    long retry=guard.beginBack();
    check(retry!=0 && !guard.finishBack(request)); // late reply
    check(guard.finishBack(retry) && !guard.finishBack(retry));
    long pending=guard.beginBack();
    check(guard.lost(a));
    long b=guard.open();
    check(!guard.finishBack(pending));
    guard.stable(a); // obsolete warm-up timer
    check(!guard.lost(b));
    long c=guard.open();
    guard.stable(c);
    check(guard.lost(c));
    long d=guard.open();
    guard.stable(d);
    check(guard.lost(d));
    System.out.println("PASS stale callbacks and separate renderer failures");
  }
}
