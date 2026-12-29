package cn.wordquest.trial.offline;

/** Activity-thread state. A timeout, a renderer replacement, or the first reply
 * invalidates a pending Back request. Stable pages end a crash sequence. */
final class PageCycle {
  static final int RECOVERY_WINDOW_MS=30000;
  static final int BACK_TIMEOUT_MS=2500;
  private long generation;
  private long sequence;
  private long pending;
  private int consecutiveFailures;

  long open(){
    pending=0;
    return ++generation;
  }
  boolean lost(long page){
    if(page!=generation)return false;
    open();
    return ++consecutiveFailures<2;
  }
  void stable(long page){
    if(page==generation)consecutiveFailures=0;
  }
  long beginBack(){
    if(pending!=0)return 0;
    pending=++sequence;
    return pending;
  }
  boolean finishBack(long request){
    if(request==0||request!=pending)return false;
    pending=0;
    return true;
  }
}
