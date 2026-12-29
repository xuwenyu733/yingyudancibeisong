package cn.wordquest.trial.offline;

import java.io.File;
import java.io.RandomAccessFile;
import java.util.Arrays;

// Run as a standalone test on an empty disposable Android emulator. It
// creates a temporary directory and never opens the installed app's files.
public final class VaultDeviceTest {
  private static void check(boolean ok,String reason){if(!ok)throw new AssertionError(reason);}
  private static String text(int count,char sample){
    char[] chars=new char[count];Arrays.fill(chars,sample);return new String(chars);
  }
  public static void main(String[] args) throws Exception{
    File parent=new File(args[0]).getCanonicalFile();
    if(!parent.getPath().equals("/data/local/tmp/wq-diagnostic"))throw new IllegalArgumentException();
    File dir=new File(parent,"isolated-"+System.currentTimeMillis());
    if(!dir.mkdir())throw new IllegalStateException();
    Vault vault=new Vault(dir);
    final int size=24*1024*1024;
    check(vault.write("study",0,"sample"),"create");
    check(!vault.write("study",0,"older"),"stale");
    check(!vault.write("study",1,text(size/3+1,'家')),"UTF-8 limit");
    check("1\nsample".equals(vault.read("study")),"old content after size error");
    check(!vault.write("study",1,text(size+1,'a')),"ASCII limit");
    check(vault.write("study",1,text(size,'b')),"exact boundary");
    check(vault.read("study").length()==size+2,"read full snapshot");
    check(!vault.write("study",1,"stale"),"version");
    check(vault.write("study-backup",0,"prior"),"backup");
    try(RandomAccessFile f=new RandomAccessFile(new File(dir,"wq-study.bin"),"rw")){
      f.seek(f.length()-1);f.write(12);
    }
    check("!".equals(vault.read("study")),"damaged content should not be returned");
    check(!vault.write("study",2,"overwrite"),"a damaged original must not be overwritten");
    check("1\nprior".equals(vault.read("study-backup")),"untouched backup");
    for(File f:dir.listFiles())if(!f.delete())throw new IllegalStateException();
    if(!dir.delete())throw new IllegalStateException();
    System.out.println("PASS Android vault at 24 MiB, stale write, Unicode, corruption and backup");
  }
}
