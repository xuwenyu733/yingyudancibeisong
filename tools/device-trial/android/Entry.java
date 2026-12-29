package cn.wordquest.trial.offline;

import android.app.Activity;
import android.app.AlertDialog;
import android.os.Build;
import android.os.Bundle;
import android.graphics.Color;
import android.net.Uri;
import android.graphics.Bitmap;
import android.content.Intent;
import android.content.Context;
import android.content.pm.ActivityInfo;
import android.content.res.AssetFileDescriptor;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.*;
import android.widget.*;
import android.util.Base64;
import java.io.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.*;

public final class Entry extends Activity {
  private static final String ORIGIN="https://appassets.androidplatform.net";
  private static final String LAUNCH=ORIGIN+"/index.html";
  private static final int PHOTO=241;
  private static final int STUDY=243;
  private static final String[] AVATAR_TYPES={"image/jpeg","image/png","image/webp"};
  private int avatarRequest=STUDY;
  private ValueCallback<Uri[]> avatarPicker;
  private static final int CREAM=0xfffff9ef;
  private static final Pattern RANGE=Pattern.compile("bytes=(\\d*)-(\\d*)");
  private WebView browser;
  private FrameLayout surface;
  private final AtomicBoolean saving=new AtomicBoolean();
  private volatile byte[] pending;
  private boolean exiting=false;
  private int failures=0;
  private int backAttempt=0;
  @Override public void onCreate(Bundle savedState) {
    super.onCreate(savedState);
    surface=new FrameLayout(this);
    surface.setBackgroundColor(CREAM);
    if(Build.VERSION.SDK_INT>=30){
      getWindow().setDecorFitsSystemWindows(false);
      surface.setOnApplyWindowInsetsListener((view,insets)->{
        android.graphics.Insets pad=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
        view.setPadding(pad.left,pad.top,pad.right,pad.bottom);
        return WindowInsets.CONSUMED;
      });
    }
    setContentView(surface);
    if(Build.VERSION.SDK_INT>=33)getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0,this::goBack);
    open();
  }
  private boolean local(Uri u){
    return u!=null&&"https".equals(u.getScheme())&&"appassets.androidplatform.net".equals(u.getEncodedAuthority());
  }
  private void open(){
    finishAvatar(null);
    exiting=false;backAttempt++;
    surface.removeAllViews();
    if(browser!=null){browser.destroy();browser=null;}
    WebView web;
    try {web=new WebView(this);}
    catch(Throwable unavailable){unavailable("请先在手机上启用或更新 Android 系统 WebView，然后重新打开。");return;}
    WebView.setWebContentsDebuggingEnabled(false);
    browser=web;
    web.setBackgroundColor(CREAM);
    web.setOverScrollMode(View.OVER_SCROLL_NEVER);
    web.setVerticalScrollBarEnabled(false);
    web.setHorizontalScrollBarEnabled(false);
    web.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
    WebSettings prefs=web.getSettings();
    prefs.setJavaScriptEnabled(true);
    prefs.setDomStorageEnabled(true);
    prefs.setAllowFileAccess(false);
    prefs.setAllowContentAccess(false);
    prefs.setAllowFileAccessFromFileURLs(false);
    prefs.setAllowUniversalAccessFromFileURLs(false);
    prefs.setCacheMode(WebSettings.LOAD_NO_CACHE);
    prefs.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    prefs.setJavaScriptCanOpenWindowsAutomatically(false);
    prefs.setSupportMultipleWindows(false);
    prefs.setMediaPlaybackRequiresUserGesture(false);
    prefs.setSupportZoom(true);
    prefs.setBuiltInZoomControls(true);
    prefs.setDisplayZoomControls(false);
    prefs.setGeolocationEnabled(false);
    web.setWebChromeClient(new WebChromeClient(){
       @Override public boolean onShowFileChooser(WebView view,ValueCallback<Uri[]> callback,FileChooserParams params){
          return chooseAvatar(view,callback,params);
       }
       @Override public void onPermissionRequest(PermissionRequest r){r.deny();}
       @Override public boolean onConsoleMessage(ConsoleMessage m){

          return true;
       }
    });
    web.setWebViewClient(new WebViewClient(){
      @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
        return file(r);
      }
      @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){
        Uri u=r.getUrl();
        return !local(u)||(r.isForMainFrame()&&!"/index.html".equals(u.getPath())&&!"/".equals(u.getPath()));
      }
      @Override public void doUpdateVisitedHistory(WebView v,String url,boolean reload){orientation(url);}
      @Override public void onPageFinished(WebView v,String url){
        orientation(url);
        surface.postDelayed(()->{if(browser==v&&!isFinishing())failures=0;},30000);
      }
      @Override public void onReceivedError(WebView v,WebResourceRequest r,WebResourceError e){
        if(r.isForMainFrame())unavailable("本机页面没有打开，请重试。你的学习档案仍保存在手机上。");
      }
      @Override public boolean onRenderProcessGone(WebView v,RenderProcessGoneDetail d){
        if(browser==v){finishAvatar(null);browser=null;surface.removeView(v);v.destroy();
        if(++failures<2)surface.post(Entry.this::open);
        else unavailable("页面连续中断，请重新打开。若仍无法使用，请检查系统 WebView 和剩余内存。");}
        return true;
      }
    });
    web.addJavascriptInterface(new Vault(getNoBackupFilesDir()),"QuestVault");
    web.addJavascriptInterface(new PhotoExport(),"DevicePhotos");
    surface.addView(web,new FrameLayout.LayoutParams(-1,-1));
    web.loadUrl(LAUNCH);
  }
  private void orientation(String address) {
    if(address==null)return;
    Uri u=Uri.parse(address);
    if(!local(u))return;
    String route=u.getFragment();
    boolean room=route!=null&&(route.equals("/pages/room/index")||route.startsWith("/pages/room/index?"));
    int want=room?ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR:ActivityInfo.SCREEN_ORIENTATION_PORTRAIT;
    if(getRequestedOrientation()!=want)setRequestedOrientation(want);
  }
  private void unavailable(String text){
    if(isDestroyed()||isFinishing())return;
    new AlertDialog.Builder(this).setTitle("单词闯关").setMessage(text)
       .setPositiveButton("重新打开",(d,b)->open()).setNegativeButton("退出",(d,b)->finish()).setCancelable(false).show();
  }
  private WebResourceResponse missing(){
    return new WebResourceResponse("text/plain","UTF-8",404,"Not Found",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
  }
  private static String mime(String name) {
    String ext=name.substring(name.lastIndexOf('.')+1).toLowerCase(Locale.ROOT);
    switch(ext){
     case "html":return "text/html";
     case "css":return "text/css";
     case "js":case "mjs":return "text/javascript";
     case "json":case "webmanifest":return "application/json";
     case "wasm":return "application/wasm";
     case "png":return "image/png";
     case "jpg":case "jpeg":return "image/jpeg";
     case "webp":return "image/webp";
     case "gif":return "image/gif";
     case "svg":return "image/svg+xml";
     case "ico":return "image/x-icon";
     case "mp3":return "audio/mpeg";
     case "wav":return "audio/wav";
     case "woff2":return "font/woff2";
     case "ogg":return "audio/ogg";
     case "mp4":return "video/mp4";
     default:return "application/octet-stream";
    }
  }
  private WebResourceResponse file(WebResourceRequest req){
   Uri u=req.getUrl();
   if(!local(u)||!"GET".equals(req.getMethod()))return missing();
   String p=u.getPath();
   if(p==null||!p.startsWith("/")||p.contains("..")||p.contains("\\")||p.indexOf(0)!=-1||p.contains("//"))return missing();
   if(p.endsWith("/"))p+="index.html";
   String name=p.substring(1);
   String type=mime(name);
   String enc=type.startsWith("text/")||"application/json".equals(type)?"UTF-8":null;
   Map<String,String> headers=new HashMap<>();
   headers.put("Cache-Control","no-store");
   headers.put("X-Content-Type-Options","nosniff");
   headers.put("Referrer-Policy","no-referrer");
   if(type.equals("text/html")){
    headers.put("Content-Security-Policy","default-src 'self'; base-uri 'none'; object-src 'none'; form-action 'none'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' data: blob:; connect-src 'self' data: blob:; worker-src 'self' blob:; frame-src 'self'");
   }
   try {
    if(type.startsWith("audio/")||type.startsWith("video/")){
      try(AssetFileDescriptor desc=getAssets().openFd(name)){
        long size=desc.getLength(),from=0,to=size-1;
        String range=null;
        for(Map.Entry<String,String> it:req.getRequestHeaders().entrySet())if(it.getKey().equalsIgnoreCase("Range"))range=it.getValue();
        Matcher match=RANGE.matcher(range==null?"":range);
        boolean partial=match.matches();
        headers.put("Accept-Ranges","bytes");
        if(partial){
          if(match.group(1).isEmpty()){
              if(match.group(2).isEmpty())return missing();
              from=Math.max(0,size-Long.parseLong(match.group(2)));
            }else{
              from=Long.parseLong(match.group(1));
              if(!match.group(2).isEmpty())to=Math.min(to,Long.parseLong(match.group(2)));
            }
          if(from>to||to-from>8000000){headers.put("Content-Range","bytes */"+size);return new WebResourceResponse(type,null,416,"Invalid range",headers,null);}
          headers.put("Content-Range","bytes "+from+"-"+to+"/"+size);
        }
        if(to-from<0||to-from>8000000)return missing();
        byte[] bytes=new byte[(int)(to-from+1)];
        try(DataInputStream stream=new DataInputStream(desc.createInputStream())){
          if(from>0&&stream.skipBytes((int)from)!=from)return missing();
          stream.readFully(bytes);
        }
        headers.put("Content-Length",String.valueOf(bytes.length));
        return new WebResourceResponse(type,null,partial?206:200,partial?"Partial Content":"OK",headers,new ByteArrayInputStream(bytes));
      }
    }
    return new WebResourceResponse(type,enc,200,"OK",headers,getAssets().open(name));
   }catch(IOException|RuntimeException ex){return missing();}
  }
  private void goBack() {
    if(exiting)return;
    if(browser==null){finish();return;}
    exiting=true;
    final int attempt=++backAttempt;
    surface.postDelayed(()->{
      if(exiting && attempt==backAttempt){
        exiting=false;
        ++backAttempt;
        Toast.makeText(this,"页面仍在响应，请再试一次返回。",Toast.LENGTH_SHORT).show();
      }
    },2500);
    browser.evaluateJavascript("typeof window.wordQuestGoBack==='function' && window.wordQuestGoBack()",v->{
      if(attempt!=backAttempt||isDestroyed())return;
      exiting=false;
      if(!"true".equals(v))moveTaskToBack(true);
    });
  }
  @Override public void onBackPressed(){goBack();}
  @Override protected void onPause(){if(browser!=null)browser.onPause();super.onPause();}
  @Override protected void onResume(){super.onResume();if(browser!=null)browser.onResume();}
  @Override protected void onDestroy(){finishAvatar(null);if(browser!=null){surface.removeView(browser);browser.destroy();browser=null;}pending=null;super.onDestroy();}
  // Accept only one image from the system picker. The app never needs library-wide access.
  private void finishAvatar(Uri image){
    ValueCallback<Uri[]> callback=avatarPicker;
    avatarPicker=null;
    if(callback!=null)callback.onReceiveValue(image==null?null:new Uri[]{image});
  }
  private boolean chooseAvatar(WebView view,ValueCallback<Uri[]> callback,WebChromeClient.FileChooserParams params){
    String url=view.getUrl();
    if(view!=browser||url==null||!local(Uri.parse(url))||avatarPicker!=null||
       params.getMode()!=WebChromeClient.FileChooserParams.MODE_OPEN){
      callback.onReceiveValue(null);
      return true;
    }
    boolean image=false;
    for(String type:params.getAcceptTypes()){
      if("image/*".equals(type)||Arrays.asList(AVATAR_TYPES).contains(type)){image=true;break;}
    }
    if(!image){
      callback.onReceiveValue(null);
      return true;
    }
    avatarPicker=callback;
    Toast.makeText(this,"请选 JPG、PNG 或 WebP 格式的图片。",Toast.LENGTH_SHORT).show();
    // The generic photo picker also offers GIFs. Ask for just the formats we
    // can use, then verify the returned URI even if a provider ignored the filter.
    avatarRequest=avatarRequest==65535?STUDY+1:avatarRequest+1;
    for(String action:new String[]{Intent.ACTION_OPEN_DOCUMENT,Intent.ACTION_GET_CONTENT}){
      Intent open=new Intent(action).addCategory(Intent.CATEGORY_OPENABLE)
          .setType("image/*").putExtra(Intent.EXTRA_MIME_TYPES,AVATAR_TYPES);
      try {
        startActivityForResult(open,avatarRequest);
        return true;
      }catch(android.content.ActivityNotFoundException|SecurityException unavailable){ /* Try the other provider. */ }
    }
    finishAvatar(null);
    Toast.makeText(this,"无法打开相册，请启用手机的照片或文件选择器后再试。",Toast.LENGTH_LONG).show();
    return true;
  }
  private void receiveAvatar(int result,Intent data){
    if(avatarPicker==null)return;
    Uri image=null;
    if(result==RESULT_OK&&data!=null&&browser!=null){
      Uri selected=data.getData();
      if(selected==null&&data.getClipData()!=null&&data.getClipData().getItemCount()==1)
        selected=data.getClipData().getItemAt(0).getUri();
      try {
        if(selected!=null&&"content".equals(selected.getScheme())&&
            Arrays.asList(AVATAR_TYPES).contains(getContentResolver().getType(selected)))image=selected;
      } catch(RuntimeException unavailable){ /* Expired or unsupported provider. */ }
      if(image==null)Toast.makeText(this,"请选择一张能打开的 JPG、PNG 或 WebP 图片。",Toast.LENGTH_LONG).show();
    }
    finishAvatar(image);
  }
  public final class PhotoExport {
    @JavascriptInterface public boolean saveStudy(String json,String requestedName){
      final String filename=requestedName!=null && requestedName.matches("WordQuest-[a-zA-Z0-9_-]{1,6}-[0-9]{14}[.]json")?requestedName:"WordQuest-study.json";
      if(json==null||json.length()>136000||!json.startsWith("{\"format\":\"wordquest.secure.v2\",")||
          !saving.compareAndSet(false,true))return false;
      byte[] data=json.getBytes(java.nio.charset.StandardCharsets.UTF_8);
      if(data.length>136000){saving.set(false);return false;}
      pending=data;
      runOnUiThread(()->{
        try{
          String url=browser==null?null:browser.getUrl();
          String page=url==null?null:Uri.parse(url).getFragment();
          if(page==null||!page.matches("/pages/parent/index(\\?.*)?")) throw new IllegalStateException();
          Intent request=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
              .setType("application/json").putExtra(Intent.EXTRA_TITLE,filename);
          startActivityForResult(request,STUDY);
        }catch(RuntimeException e){
          pending=null;saving.set(false);
          Toast.makeText(Entry.this,"没能打开文件选择器，学习记录还在本机。",Toast.LENGTH_LONG).show();
        }
      });
      return true;
    }
    @JavascriptInterface public boolean save(String uri){
      final String head="data:image/jpeg;base64,";
      if(uri==null||!uri.startsWith(head)||uri.length()>2200000||!saving.compareAndSet(false,true))return false;
      try{
        byte[] b=Base64.decode(uri.substring(head.length()),Base64.DEFAULT);
        if(b.length<128||b[0]!=(byte)0xff||b[1]!=(byte)0xd8){saving.set(false);return false;}
        pending=b;
        runOnUiThread(()->{
          try {
            Intent request=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/jpeg").putExtra(Intent.EXTRA_TITLE,"WordQuest-"+System.currentTimeMillis()+".jpg");
            startActivityForResult(request,PHOTO);
          } catch(Exception e){pending=null;saving.set(false);Toast.makeText(Entry.this,"无法打开文件选择器，作品仍在应用内。",Toast.LENGTH_LONG).show();}
        });
        return true;
      } catch(Exception e){pending=null;saving.set(false);return false;}
    }
  }
  @Override protected void onActivityResult(int request,int result,Intent data) {
    super.onActivityResult(request,result,data);
    if(request>STUDY){
      if(request==avatarRequest)receiveAvatar(result,data);
      return;
    }
    if(request!=PHOTO&&request!=STUDY)return;
    byte[] bytes=pending;pending=null;
    if(result==RESULT_OK&&bytes==null)Toast.makeText(this,"手机已重开，请回到原作品或学习档案重新导出。",Toast.LENGTH_LONG).show();
    if(result!=RESULT_OK||data==null||data.getData()==null||bytes==null){saving.set(false);return;}
    Uri target=data.getData();
    if(!"content".equals(target.getScheme())){
      saving.set(false);
      Toast.makeText(this,"请选择系统文件夹保存。",Toast.LENGTH_LONG).show();return;
    }
    Toast.makeText(this,"正在保存…",Toast.LENGTH_SHORT).show();
    Context application=getApplicationContext();
    new Thread(()->{
      String message;
      try{
        try(OutputStream out=application.getContentResolver().openOutputStream(target)){
          if(out==null)throw new IOException();
          out.write(bytes);
        }
        message=request==STUDY?"学习文件已保存":"照片已保存";
      }catch(IOException|RuntimeException e){
        message=request==STUDY?"学习文件未保存，原档案还在。":"照片没有导出，请重新选择保存位置。";
      }finally{saving.set(false);}
      final String notice=message;
      runOnUiThread(()->Toast.makeText(application,notice,Toast.LENGTH_LONG).show());
    },"wordquest-export").start();
  }
}
