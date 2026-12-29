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
      try{
        File path=slot(name);
        if(path.exists()){
          try(DataInputStream in=new DataInputStream(new FileInputStream(path))){
            if(in.readInt()!=MAGIC||in.readInt()!=expected||in.readInt()+44L!=path.length())return false;
          }
        }else if(expected!=0)return false;
        byte[] bytes=value.getBytes(StandardCharsets.UTF_8);
        if(bytes.length>MAX_SIZE)return false;
        byte[] digest=MessageDigest.getInstance("SHA-256").digest(bytes);
        File stage=new File(dir,path.getName()+".new");
        try(FileOutputStream f=new FileOutputStream(stage);
            DataOutputStream out=new DataOutputStream(new BufferedOutputStream(f))){
          out.writeInt(MAGIC);out.writeInt(expected+1);out.writeInt(bytes.length);
          out.write(digest);out.write(bytes);out.flush();f.getFD().sync();
        }
        Os.rename(stage.getPath(),path.getPath());
        return true;
      }catch(Exception fail){return false;}
    }
  }
}
