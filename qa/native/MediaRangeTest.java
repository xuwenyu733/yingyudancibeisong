package cn.wordquest.trial.offline;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Arrays;

public final class MediaRangeTest {
  private static byte[] original;
  private static void check(String header, int start, int end) {
    MediaRange parsed=MediaRange.parse(header,original.length);
    if(parsed==null || parsed.start!=start || parsed.end!=end ||
       !Arrays.equals(Arrays.copyOfRange(original,start,end+1),
                      Arrays.copyOfRange(original,(int)parsed.start,(int)parsed.end+1)))
      throw new AssertionError(header);
  }
  public static void main(String[] args)throws Exception {
    original=Files.readAllBytes(Paths.get(args[0]));
    int n=original.length;
    check(null,0,n-1);
    check("bytes=0-127",0,127);
    check("Bytes=64-80",64,80);
    check("bytes=409-",409,n-1);
    check("bytes=66-999999",66,n-1);
    check("bytes=-12",n-12,n-1);
    check("bytes=-999999",0,n-1);
    check("bytes=-1",n-1,n-1);
    for(String h:new String[]{"bytes=999999-","bytes=123-45","bytes=-0","bytes=-","bytes=1","bytes=5-7,11-12","bytes=99999999999999999999999-"}){
      if(MediaRange.parse(h,n)!=null)throw new AssertionError(h);
    }
    System.out.println("PASS Android recording ranges on "+n+" bytes");
  }
}
