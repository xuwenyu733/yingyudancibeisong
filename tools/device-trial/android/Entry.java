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
import cn.wordquest.transfer.ExportCopy;

public final class Entry extends Activity {
  private static final String ORIGIN="https://appassets.androidplatform.net";
  private static final String LAUNCH=ORIGIN+"/index.html";
  private static final int ROOM=239, POSTER=240, PHOTO=241;
  private static final int STUDY=243;
  private static final String[] AVATAR_TYPES={"image/jpeg","image/png","image/webp"};
  private int avatarRequest=STUDY;
  private int interruptedImport;
  private ValueCallback<Uri[]> avatarPicker;
  private boolean choosingRoomFile;
  private static final String[] ARCHIVE_TYPES={"application/json","text/json","text/plain","application/octet-stream"};
  private static final int CREAM=0xfffff9ef;
  private WebView browser;
  private FrameLayout surface;
  private final AtomicBoolean saving=new AtomicBoolean();
  private volatile byte[] pending;
  private String exportPage;
  private int exportType;
  private final PageCycle cycle=new PageCycle();
  @Override public void onCreate(Bundle savedState) {
    super.onCreate(savedState);
    if(savedState!=null){
      avatarRequest=savedState.getInt("avatarCursor",STUDY);
      interruptedImport=savedState.getInt("avatarPending",0);
    }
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
    final long generation=cycle.open();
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
      @Override public void doUpdateVisitedHistory(WebView v,String url,boolean reload){if(v==browser){
          if(avatarPicker!=null&&!roomPage(url))finishAvatar(null);
          if(pending!=null&&!java.util.Objects.equals(exportPage,url))pending=null;
          orientation(url);
        }}
      private boolean failed;
      @Override public void onPageStarted(WebView v,String url,Bitmap icon){
        if(browser==v){failed=false;finishAvatar(null);pending=null;}
      }
      @Override public void onPageFinished(WebView v,String url){
        if(browser!=v||failed||isDestroyed())return;
        orientation(url);
        surface.postDelayed(()->{if(browser==v&&!failed&&!isFinishing()&&!isDestroyed())cycle.stable(generation);},PageCycle.RECOVERY_WINDOW_MS);
      }
      @Override public void onReceivedError(WebView v,WebResourceRequest r,WebResourceError e){
        if(v==browser&&r.isForMainFrame()){failed=true;unavailable("本机页面没有打开，请重试。你的学习档案仍保存在手机上。");}
      }
      @Override public boolean onRenderProcessGone(WebView v,RenderProcessGoneDetail d){
        if(browser==v){finishAvatar(null);pending=null;browser=null;surface.removeView(v);v.destroy();
        if(cycle.lost(generation))surface.post(()->{if(browser==null&&!isDestroyed()&&!isFinishing())open();});
        else unavailable("页面连续中断，请重新打开。若仍无法使用，请检查系统 WebView 和剩余内存。");}
        return true;
      }
    });
    web.addJavascriptInterface(new Vault(getNoBackupFilesDir()),"QuestVault");
    web.addJavascriptInterface(new PhotoExport(web),"DevicePhotos");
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
    if(browser!=null)browser.getSettings().setSupportZoom(!room);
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
   boolean head="HEAD".equals(req.getMethod());
   if(!local(u)||(!head && !"GET".equals(req.getMethod())))return missing();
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
        long size=desc.getLength();
        String range=null;
        for(Map.Entry<String,String> it:req.getRequestHeaders().entrySet())if(it.getKey().equalsIgnoreCase("Range"))range=it.getValue();
        MediaRange part=MediaRange.parse(range,size);
        boolean partial=range!=null;
        headers.put("Accept-Ranges","bytes");
        if(part==null||part.end-part.start>8000000){
          headers.put("Content-Range","bytes */"+size);
          headers.put("Content-Length","0");
          return new WebResourceResponse(type,null,416,"Range Not Satisfiable",headers,null);
        }
        if(partial)headers.put("Content-Range","bytes "+part.start+"-"+part.end+"/"+size);
        int length=(int)(part.end-part.start+1);
        byte[] bytes=new byte[head?0:length];
        if(!head)try(DataInputStream stream=new DataInputStream(desc.createInputStream())){
          if(part.start>0&&stream.skipBytes((int)part.start)!=part.start)return missing();
          stream.readFully(bytes);
        }
        headers.put("Content-Length",String.valueOf(length));
        return new WebResourceResponse(type,null,partial?206:200,partial?"Partial Content":"OK",headers,new ByteArrayInputStream(bytes));
      }
    }
    if(head)try(InputStream stream=getAssets().open(name)){
      headers.put("Content-Length",String.valueOf(stream.available()));
      return new WebResourceResponse(type,enc,200,"OK",headers,new ByteArrayInputStream(new byte[0]));
    }
    return new WebResourceResponse(type,enc,200,"OK",headers,getAssets().open(name));
   }catch(IOException|RuntimeException ex){return missing();}
  }
  private void goBack() {
    final WebView active=browser;
    if(active==null){finish();return;}
    final long request=cycle.beginBack();
    if(request==0)return;
    final long deadline=System.currentTimeMillis()+PageCycle.BACK_TIMEOUT_MS;
    surface.postDelayed(()->{
      if(browser==active&&!isDestroyed()&&!isFinishing()&&cycle.finishBack(request)){
        Toast.makeText(this,"页面响应较慢，请再试一次返回。",Toast.LENGTH_SHORT).show();
      }
    },PageCycle.BACK_TIMEOUT_MS);
    // Avoid a second navigation if a stalled renderer resumes with both the
    // expired command and the user's retry waiting in its queue.
    String command="Date.now()>="+deadline+" || (typeof window.wordQuestGoBack==='function' && window.wordQuestGoBack())";
    active.evaluateJavascript(command,v->{
      if(browser!=active||isDestroyed()||isFinishing()||!cycle.finishBack(request))return;
      if(!"true".equals(v))moveTaskToBack(true);
    });
  }
  @Override public void onBackPressed(){goBack();}
  @Override protected void onPause(){if(browser!=null)browser.onPause();super.onPause();}
  @Override protected void onResume(){super.onResume();if(browser!=null)browser.onResume();}
  @Override protected void onDestroy(){finishAvatar(null);if(browser!=null){surface.removeView(browser);browser.destroy();browser=null;}pending=null;super.onDestroy();}
  // File input is available only in the active room, for either a single
  // picture or a JSON backup. No library-wide access is requested.
  private boolean roomPage(String url){
    Uri u=url==null?null:Uri.parse(url);
    return local(u)&&u.getFragment()!=null&&u.getFragment().matches("/pages/room/index(\\?.*)?");
  }
  private boolean validArchive(Uri file,String type){
    if(type!=null&&!Arrays.asList(ARCHIVE_TYPES).contains(type.split(";",2)[0].trim().toLowerCase(Locale.ROOT)))return false;
    String[] fields={android.provider.OpenableColumns.DISPLAY_NAME,android.provider.OpenableColumns.SIZE};
    try(android.database.Cursor c=getContentResolver().query(file,fields,null,null,null)){
      if(c==null||!c.moveToFirst())return false;
      int name=c.getColumnIndex(fields[0]),size=c.getColumnIndex(fields[1]);
      if(name<0||c.isNull(name)||!c.getString(name).toLowerCase(Locale.ROOT).endsWith(".json"))return false;
      return size<0||c.isNull(size)||(c.getLong(size)>0&&c.getLong(size)<=8388608);
    }
  }
  private void finishAvatar(Uri image){
    ValueCallback<Uri[]> callback=avatarPicker;
    avatarPicker=null;
    if(callback!=null)callback.onReceiveValue(image==null?null:new Uri[]{image});
  }
  private boolean chooseAvatar(WebView view,ValueCallback<Uri[]> callback,WebChromeClient.FileChooserParams params){
    String url=view.getUrl();
    if(view!=browser||saving.get()||!roomPage(url)||avatarPicker!=null||
       params.getMode()!=WebChromeClient.FileChooserParams.MODE_OPEN){
      callback.onReceiveValue(null);
      return true;
    }
    boolean image=false,json=false;
    for(String accepted:params.getAcceptTypes())for(String part:accepted.split(",")){
      String type=part.trim().toLowerCase(Locale.ROOT);
      if("image/*".equals(type)||Arrays.asList(AVATAR_TYPES).contains(type))image=true;
      if("application/json".equals(type)||".json".equals(type))json=true;
    }
    if(image==json){callback.onReceiveValue(null);return true;}
    choosingRoomFile=json;
    avatarPicker=callback;
    Toast.makeText(this,json?"请选择小屋导出的 JSON 存档。":"请选 JPG、PNG 或 WebP 格式的图片。",Toast.LENGTH_SHORT).show();
    // The generic photo picker also offers GIFs. Ask for just the formats we
    // can use, then verify the returned URI even if a provider ignored the filter.
    avatarRequest=avatarRequest==65535?STUDY+1:avatarRequest+1;
    for(String action:new String[]{Intent.ACTION_OPEN_DOCUMENT,Intent.ACTION_GET_CONTENT}){
      Intent open=new Intent(action).addCategory(Intent.CATEGORY_OPENABLE);
      if(json)open.setType("*/*").putExtra(Intent.EXTRA_MIME_TYPES,ARCHIVE_TYPES);
      else open.setType("image/*").putExtra(Intent.EXTRA_MIME_TYPES,AVATAR_TYPES);
      try {
        startActivityForResult(open,avatarRequest);
        return true;
      }catch(android.content.ActivityNotFoundException|SecurityException unavailable){ /* Try the other provider. */ }
    }
    finishAvatar(null);
    Toast.makeText(this,"请启用手机的文件选择器后再试。",Toast.LENGTH_LONG).show();
    return true;
  }
  private void receiveAvatar(int result,Intent data){
    if(avatarPicker==null)return;
    Uri image=null;
    if(result==RESULT_OK&&data!=null&&browser!=null&&roomPage(browser.getUrl())){
      Uri selected=data.getData();
      if(selected==null&&data.getClipData()!=null&&data.getClipData().getItemCount()==1)
        selected=data.getClipData().getItemAt(0).getUri();
      try {
        if(selected!=null&&"content".equals(selected.getScheme())&&
            (choosingRoomFile?validArchive(selected,getContentResolver().getType(selected)):
            Arrays.asList(AVATAR_TYPES).contains(ExportCopy.imageType(getContentResolver().getType(selected)))))image=selected;
      } catch(RuntimeException unavailable){ /* Expired or unsupported provider. */ }
      if(image==null)Toast.makeText(this,choosingRoomFile?"请选择不超过 8 MB 的小屋 JSON 存档。":"请选择一张能打开的 JPG、PNG 或 WebP 图片。",Toast.LENGTH_LONG).show();
    }
    finishAvatar(image);
  }
  public final class PhotoExport {
    private final WebView owner;
    PhotoExport(WebView owner){this.owner=owner;}
    @JavascriptInterface public boolean saveStudy(String json,String requestedName){
      if(json==null||json.length()>136000||!json.startsWith("{\"format\":\"wordquest.secure.v2\","))return false;
      String name=requestedName!=null && requestedName.matches("WordQuest-[a-zA-Z0-9_-]{1,6}-[0-9]{14}[.]json")?requestedName:"WordQuest-study.json";
      byte[] bytes=json.getBytes(java.nio.charset.StandardCharsets.UTF_8);
      return bytes.length<=136000 && offer(STUDY,bytes,"application/json",name);
    }
    @JavascriptInterface public boolean saveRoom(String json){
      if(json==null||json.length()>8388608)return false;
      byte[] bytes=json.getBytes(java.nio.charset.StandardCharsets.UTF_8);
      if(bytes.length>8388608)return false;
      try{
        org.json.JSONObject root=new org.json.JSONObject(json);
        if(!"pet-estate-save".equals(root.optString("format"))||root.optJSONObject("estate")==null||
            root.optJSONObject("profile")==null)return false;
      }catch(org.json.JSONException bad){return false;}
      return offer(ROOM,bytes,"application/json","WordQuest-room-"+System.currentTimeMillis()+".json");
    }
    @JavascriptInterface public boolean savePoster(String uri){return image(uri,true);}
    @JavascriptInterface public boolean save(String uri){return image(uri,false);}
    private boolean image(String uri,boolean png){
      String mime=png?"image/png":"image/jpeg";
      String head="data:"+mime+";base64,";
      if(uri==null||!uri.startsWith(head)||uri.length()>2200000)return false;
      try{
        byte[] data=Base64.decode(uri.substring(head.length()),Base64.DEFAULT);
        if(data.length<128 || (png ? data[0]!=(byte)0x89||data[1]!=0x50||data[2]!=0x4e||data[3]!=0x47 :
              data[0]!=(byte)0xff||data[1]!=(byte)0xd8))return false;
        return offer(png?POSTER:PHOTO,data,mime,"WordQuest-"+System.currentTimeMillis()+(png?".png":".jpg"));
      }catch(IllegalArgumentException invalid){return false;}
    }
    private boolean offer(int type,byte[] bytes,String mime,String name){
      if(!saving.compareAndSet(false,true))return false;
      runOnUiThread(()->{
        try{
          String url=browser==null?null:browser.getUrl();
          Uri u=url==null?null:Uri.parse(url);
          String page=u==null?null:u.getFragment();
          String path=type==STUDY?"/pages/parent/index":type==POSTER?"/pages/report/index":"/pages/room/index";
          if(owner!=browser||isDestroyed()||isFinishing()||!local(u)||page==null||!path.equals(page.split("\\?",2)[0])||avatarPicker!=null)
            throw new IllegalStateException();
          exportPage=url;exportType=type;
          pending=bytes;
          Intent request=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
              .setType(mime).putExtra(Intent.EXTRA_TITLE,name);
          startActivityForResult(request,type);
        }catch(RuntimeException e){
          pending=null;saving.set(false);
          Toast.makeText(Entry.this,"没能打开文件选择器，请返回原页面重试。",Toast.LENGTH_LONG).show();
        }
      });
      return true;
    }
  }
  @Override protected void onSaveInstanceState(Bundle state){
    // Only save request numbers, never an image, filename or provider URI.
    state.putInt("avatarCursor",avatarRequest);
    state.putInt("avatarPending",avatarPicker!=null?avatarRequest:interruptedImport);
    super.onSaveInstanceState(state);
  }
  @Override protected void onActivityResult(int request,int result,Intent data) {
    super.onActivityResult(request,result,data);
    if(request>STUDY){
      if(request==interruptedImport){
        interruptedImport=0;
        if(result==RESULT_OK)Toast.makeText(this,"应用已重开，尚未导入文件。请核对孩子档案后重新选择。",Toast.LENGTH_LONG).show();
        return;
      }
      if(request==avatarRequest)receiveAvatar(result,data);
      return;
    }
    if(request!=PHOTO&&request!=POSTER&&request!=ROOM&&request!=STUDY)return;
    if(exportType!=0&&request!=exportType)return;
    byte[] bytes=browser!=null&&exportPage!=null&&exportPage.equals(browser.getUrl())?pending:null;
    pending=null;exportPage=null;exportType=0;
    if(result==RESULT_OK&&bytes==null){
      final String where=request==STUDY?"家长中心的本机档案":request==ROOM?"小屋个人主页的备份与恢复":
          request==POSTER?"家长中心的学习周报":"小屋摄影室";
      // No report, nickname or photo is put in the Android saved-state bundle.
      // A document provider may already have created an empty placeholder.
      surface.post(()->{
        if(!isFinishing()&&!isDestroyed())new AlertDialog.Builder(this)
          .setTitle("导出未完成")
          .setMessage("应用已重开或页面已切换，刚才没有写入内容。若出现空文件，请不要把它当作备份。请回到"+where+"重新导出。")
          .setPositiveButton("知道了",null).setCancelable(false).show();
      });
    }
    Uri selected=result==RESULT_OK&&data!=null?data.getData():null;
    if(selected==null&&result==RESULT_OK&&data!=null&&data.getClipData()!=null&&data.getClipData().getItemCount()==1)
      selected=data.getClipData().getItemAt(0).getUri();
    if(selected==null||bytes==null){
      if(bytes!=null)Toast.makeText(this,result==RESULT_CANCELED?"已取消保存，原内容还在。":"没有选到保存位置，请重试。",Toast.LENGTH_SHORT).show();
      saving.set(false);return;
    }
    final Uri target=selected;
    if(!"content".equals(target.getScheme())){
      saving.set(false);
      Toast.makeText(this,"请选择系统文件夹保存。",Toast.LENGTH_LONG).show();return;
    }
    Toast.makeText(this,"正在保存…",Toast.LENGTH_SHORT).show();
    Context application=getApplicationContext();
    new Thread(()->{
      final String title=request==STUDY?"学习文件":request==ROOM?"小屋备份":request==POSTER?"周报":"照片";
      final String notice;
      try{
        ExportCopy.Status status=ExportCopy.save(bytes,
          ()->application.getContentResolver().openOutputStream(target),
          ()->application.getContentResolver().openInputStream(target));
        notice=ExportCopy.message(status,title);
      }finally{saving.set(false);}
      runOnUiThread(()->Toast.makeText(application,notice,Toast.LENGTH_LONG).show());
    },"wordquest-export").start();
  }
}
