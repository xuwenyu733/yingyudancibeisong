package cn.wordquest.trial.offline;

import android.webkit.JavascriptInterface;
import android.system.Os;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/** Single-process private snapshots, with compare-and-swap and a durable atomic replacement. */
public final class Vault {
  private final File dir;
  private static final int MAGIC=0x57515631;
  private static final int MAX_SIZE=24*1024*1024;
  private static final Object lock=new Object();
  Vault(File folder){dir=folder;}
  private File slot(String name)throws IOException {
    if(name==null||!name.matches("study|study-backup|(?:album|life|profile)-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}"))throw new IOException();
    return new File(dir,"wq-"+name+".bin");
  }
  // A header probe avoids passing a second 24 MiB snapshot over the bridge
  // on each save. Only the compare-and-swap below can authorize replacement.
  @JavascriptInterface public int revision(String name) {
    synchronized(lock){
      try{
        File file=slot(name);
        if(!file.exists())return 0;
        try(DataInputStream in=new DataInputStream(new FileInputStream(file))){
          int tag=in.readInt(),version=in.readInt(),length=in.readInt();
          return tag==MAGIC&&version>0&&length>0&&length<=MAX_SIZE&&length+44L==file.length()?version:-1;
        }
      }catch(Exception e){return -1;}
    }
  }
  private boolean canReplace(File file,int expected)throws Exception{
    if(!file.exists())return expected==0;
    if(expected==0)return false;
    try(DataInputStream in=new DataInputStream(new BufferedInputStream(new FileInputStream(file)))){
      if(in.readInt()!=MAGIC||in.readInt()!=expected)return false;
      int length=in.readInt();
      if(length<1||length>MAX_SIZE||length+44L!=file.length())return false;
      byte[] stored=new byte[32],chunk=new byte[Math.min(length,32768)];
      in.readFully(stored);
      MessageDigest digest=MessageDigest.getInstance("SHA-256");
      while(length>0){
        int n=Math.min(chunk.length,length);
        in.readFully(chunk,0,n);
        digest.update(chunk,0,n);
        length-=n;
      }
      return MessageDigest.isEqual(stored,digest.digest());
    }
  }
  @JavascriptInterface public String read(String name){
    synchronized(lock){
      try{
        File path=slot(name);
        if(!path.exists())return "";
        try(DataInputStream in=new DataInputStream(new BufferedInputStream(new FileInputStream(path)))){
          if(in.readInt()!=MAGIC)throw new IOException();
          int version=in.readInt(),length=in.readInt();
          if(version<1 || length<1 || length>MAX_SIZE || path.length()!=length+44L)throw new IOException();
          byte[] digest=new byte[32],bytes=new byte[length];
          in.readFully(digest);in.readFully(bytes);
          if(!MessageDigest.isEqual(digest,MessageDigest.getInstance("SHA-256").digest(bytes)))throw new IOException();
          return version+"\n"+new String(bytes,StandardCharsets.UTF_8);
        }
      }catch(Exception bad){return "!";}
    }
  }
  @JavascriptInterface public boolean write(String name,int expected,String value){
    synchronized(lock){
      if(expected<0||expected==Integer.MAX_VALUE||value==null||value.isEmpty()||value.length()>MAX_SIZE)return false;
      File stage=null;
      try{
        File path=slot(name);
        if(!canReplace(path,expected))return false;
        byte[] bytes=value.getBytes(StandardCharsets.UTF_8);
        if(bytes.length>MAX_SIZE)return false;
        byte[] digest=MessageDigest.getInstance("SHA-256").digest(bytes);
        stage=new File(dir,path.getName()+".new");
        try(FileOutputStream f=new FileOutputStream(stage);
            DataOutputStream out=new DataOutputStream(new BufferedOutputStream(f))){
          out.writeInt(MAGIC);out.writeInt(expected+1);out.writeInt(bytes.length);
          out.write(digest);out.write(bytes);out.flush();f.getFD().sync();
        }
        Os.rename(stage.getPath(),path.getPath());
        return true;
      }catch(Exception fail){return false;}
      finally{if(stage!=null&&stage.isFile())stage.delete();}
    }
  }
}
