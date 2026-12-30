package cn.wordquest.transfer;

import java.io.*;
import java.util.Arrays;
import java.util.concurrent.CountDownLatch;
import static cn.wordquest.transfer.ExportCopy.Status.*;

public class ExportCopyTest {
  private static void check(ExportCopy.Status expected, ExportCopy.Status actual) {
    if (expected!=actual) throw new AssertionError("Expected " + expected + ", got " + actual);
    if (actual!=VERIFIED && ExportCopy.message(actual,"文件").contains("已保存"))
      throw new AssertionError("Overstated save result");
  }
  public static void main(String[] args) {
    if(!ExportCopy.imageType(" image/JPG ; x=y").equals("image/jpeg") ||
       !ExportCopy.imageType("image/PNG; name=image.png").equals("image/png") ||
       !ExportCopy.imageType(null).isEmpty() || ExportCopy.imageType("text/plain").equals("image/jpeg"))
      throw new AssertionError("wrong MIME normalization");
    byte[] payload=new byte[40977];
    for(int i=0;i<payload.length;i++) payload[i]=(byte)i;
    ByteArrayOutputStream output=new ByteArrayOutputStream();
    check(VERIFIED,ExportCopy.save(payload,()->output,()->new ByteArrayInputStream(output.toByteArray()){
      @Override public int read(byte[] b,int offset,int length){return super.read(b,offset,Math.min(length,101));}
    }));
    if(!Arrays.equals(payload,output.toByteArray()))throw new AssertionError("export changed");
    for(int length:new int[]{0,10,payload.length-1,payload.length+1}){
      check(MISMATCH,ExportCopy.save(payload,ByteArrayOutputStream::new,
        ()->new ByteArrayInputStream(Arrays.copyOf(payload,length))));
    }
    byte[] altered=payload.clone();altered[17000]^=1;
    check(MISMATCH,ExportCopy.save(payload,ByteArrayOutputStream::new,()->new ByteArrayInputStream(altered)));
    check(FAILED,ExportCopy.save(payload,()->null,()->{throw new AssertionError("no read on failed write");}));
    check(FAILED,ExportCopy.save(payload,()->new ByteArrayOutputStream(){
      @Override public void close() throws IOException {throw new IOException("failed to close");}
    },()->{throw new AssertionError("no read on failed close");}));
    check(UNCERTAIN,ExportCopy.save(payload,ByteArrayOutputStream::new,()->null));
    check(UNCERTAIN,ExportCopy.save(payload,ByteArrayOutputStream::new,()->{throw new SecurityException("write-only");}));
    check(UNCERTAIN,ExportCopy.save(payload,ByteArrayOutputStream::new,()->{
      try { new CountDownLatch(1).await(); } catch(InterruptedException interrupted){ Thread.currentThread().interrupt(); }
      return null;
    },50));
    check(VERIFIED,ExportCopy.save(payload,ByteArrayOutputStream::new,()->new ByteArrayInputStream(payload)));
    System.out.println("PASS complete, truncated, extended, altered, close failure, write-only, timeout and retry");
  }
}
