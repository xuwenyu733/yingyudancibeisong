package cn.wordquest.trial.connected;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.util.Base64;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.util.Arrays;
import cn.wordquest.transfer.ExportCopy;

/** Network trial only. No native credentials, key-value bridge or filesystem access from JavaScript. */
public final class Entry extends Activity {
  private static final int AVATAR=1, PHOTO=2, STUDY=3, ROOM=4, CREAM=0xfffff9ef, GREEN=0xff14634f;
  private static final String[] IMAGES={"image/jpeg","image/png","image/webp"};
  private FrameLayout surface;
  private WebView browser;
  private ValueCallback<Uri[]> selector;
  private byte[] pending;
  private String exportPage;
  private String authority;
  private boolean exiting, reporting, writingFile;
  private int interruptedPicker;
  private boolean interruptedExport;
  private int pickerCode=100, pickerKind, pendingPicker, backGeneration;
  private String selectedRoute;
  private int nextRequest(){pickerCode=pickerCode>=65535?101:pickerCode+1;return pickerCode;}
  private String triedAddress="";
  private static String address(String text) {
    String value=text.trim();
    if(!value.contains("://"))value="https://"+value;
    try{
      java.net.URI uri=new java.net.URI(value);
      String host=uri.getHost();
      if(!"https".equalsIgnoreCase(uri.getScheme())||!allowed(host)||uri.getRawAuthority().endsWith(":")||uri.getUserInfo()!=null||uri.getQuery()!=null||
          uri.getFragment()!=null||(!uri.getPath().isEmpty()&&!"/".equals(uri.getPath())))return "";
      int port=uri.getPort()<0?Host.PORT:uri.getPort();
      return port>1024&&port<=65535?host+":"+port:"";
    }catch(Exception e){return "";}
  }
  private View connectionView;
  private Runnable slowHint;

  @Override public void onCreate(Bundle state) {
    super.onCreate(state);
    if(state!=null){
      pickerCode=state.getInt("pickerCursor",100);
      interruptedPicker=state.getInt("pickerInProgress",0);
      interruptedExport=state.getBoolean("pickerWasExport",false);
    }
    surface=new FrameLayout(this);
    surface.setBackgroundColor(CREAM);
    if(Build.VERSION.SDK_INT>=30) {
      getWindow().setDecorFitsSystemWindows(false);
      surface.setOnApplyWindowInsetsListener((v,insets)->{
        android.graphics.Insets pad=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
        v.setPadding(pad.left,pad.top,pad.right,pad.bottom);
        return WindowInsets.CONSUMED;
      });
    }
    setContentView(surface);
    if(Build.VERSION.SDK_INT>=33)getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0,this::goBack);
    String saved=getPreferences(0).getString("address","");
    if(!address(saved).isEmpty()) open(address(saved));
    else settings("请在电脑上打开「启动家庭联调」，手机和电脑连接同一个 Wi-Fi。");
  }

  private static boolean allowed(String ip) {
    if("127.0.0.1".equals(ip))return true;
    if(ip==null||!ip.matches("(?:10\\.|192\\.168\\.|172\\.(?:1[6-9]|2[0-9]|3[01])\\.)[0-9.]+"))return false;
    String[] parts=ip.split("\\.",-1);
    if(parts.length!=4)return false;
    for(String part:parts)if(!part.matches("0|[1-9][0-9]{0,2}")||Integer.parseInt(part)>255)return false;
    return true;
  }
  private boolean local(Uri uri) {
    return uri!=null && "https".equals(uri.getScheme()) && authority!=null && authority.equals(uri.getEncodedAuthority());
  }
  private int dp(int value){ return Math.round(getResources().getDisplayMetrics().density*value); }
  private TextView label(String s,int size) {
    TextView t=new TextView(this);t.setText(s);t.setTextSize(size);t.setTextColor(GREEN);t.setPadding(0,dp(10),0,dp(12));return t;
  }
  private void hideConnection() {
    if(slowHint!=null)surface.removeCallbacks(slowHint);
    slowHint=null;
    if(connectionView!=null)surface.removeView(connectionView);
    connectionView=null;
  }
  private void showConnection(WebView page,String ip) {
    hideConnection();
    ScrollView cover=new ScrollView(this);
    cover.setBackgroundColor(CREAM);cover.setFillViewport(true);cover.setClickable(true);
    LinearLayout box=new LinearLayout(this);
    box.setOrientation(LinearLayout.VERTICAL);box.setGravity(Gravity.CENTER_HORIZONTAL|Gravity.CENTER_VERTICAL);
    box.setPadding(dp(26),dp(20),dp(26),dp(20));cover.addView(box);
    TextView title=label("正在连接家庭电脑",24);
    title.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);box.addView(title);
    TextView hint=label("请保持电脑开机，并连接同一个 Wi-Fi。",16);
    hint.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);box.addView(hint);
    Button retry=new Button(this);
    retry.setText("重新连接");retry.setTextSize(17);retry.setVisibility(View.GONE);
    retry.setBackgroundTintList(android.content.res.ColorStateList.valueOf(GREEN));retry.setTextColor(Color.WHITE);
    retry.setOnClickListener(v->{if(page==browser)open(ip);});
    box.addView(retry,new LinearLayout.LayoutParams(-1,dp(58)));
    Button edit=new Button(this);edit.setText("更换电脑地址");edit.setTextSize(16);edit.setTextColor(GREEN);
    edit.setOnClickListener(v->{if(page==browser)settings("请填写电脑连接页显示的地址。");});
    box.addView(edit,new LinearLayout.LayoutParams(-1,dp(58)));
    connectionView=cover;
    surface.addView(cover,new FrameLayout.LayoutParams(-1,-1));
    slowHint=()->{
      if(browser!=page||cover!=connectionView||isDestroyed()||isFinishing())return;
      title.setText("还没连上电脑");
      hint.setText("请检查电脑是否已启动家庭联调。如果换了 Wi-Fi，请核对电脑地址。");
      retry.setVisibility(View.VISIBLE);
    };
    surface.postDelayed(slowHint,6000);
  }
  private void clearBrowser() {
    hideConnection();
    finishSelection(null);
    WebView old=browser;browser=null;
    if(old!=null){surface.removeView(old);old.destroy();}
    surface.removeAllViews();
    reporting=exiting=false;backGeneration++;pending=null;
  }
  private void settings(String tip) {
    if(isDestroyed()||isFinishing())return;
    clearBrowser();
    setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
    ScrollView scroller=new ScrollView(this);
    LinearLayout box=new LinearLayout(this);box.setOrientation(LinearLayout.VERTICAL);
    box.setPadding(dp(26),dp(48),dp(26),dp(30));
    box.addView(label("单词闯关   ·   家庭联调",17));
    TextView title=label("连接家庭电脑",28);title.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);box.addView(title);
    box.addView(label(tip,16));
    EditText entry=new EditText(this);
    entry.setSingleLine();entry.setMinimumHeight(dp(62));entry.setTextSize(22);entry.setTextColor(GREEN);
    entry.setContentDescription("家庭电脑地址和端口");
    entry.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_URI);
    entry.setSelectAllOnFocus(true);
    String good=address(getPreferences(0).getString("address",""));
    String saved=good.isEmpty()?Host.DEFAULT_IP+":"+Host.PORT:good;
    entry.setText(triedAddress.isEmpty()?saved:triedAddress);
    box.addView(entry,new LinearLayout.LayoutParams(-1,-2));
    box.addView(label("可填局域网 IPv4，或粘贴本机连接页的完整 HTTPS 地址（含端口）。",14));
    if(!good.isEmpty()){
      Button restore=new Button(this);restore.setText("恢复上次成功地址");restore.setOnClickListener(v->{entry.setText(good);entry.setSelection(good.length());});box.addView(restore);
    }
    Button connect=new Button(this);connect.setText("连接电脑");connect.setTextSize(17);
    connect.setBackgroundTintList(android.content.res.ColorStateList.valueOf(GREEN));connect.setTextColor(Color.WHITE);
    box.addView(connect,new LinearLayout.LayoutParams(-1,dp(62)));
    connect.setOnClickListener(v->{
      triedAddress=entry.getText().toString().trim();
      String ip=address(triedAddress);
      if(ip.isEmpty()){entry.setError("请核对电脑 IPv4 和端口，或粘贴完整手机地址");return;}
      open(ip);
    });
    box.addView(label("仅用于测试。原离线版的档案仍在原应用内。",14));
    scroller.addView(box);surface.addView(scroller);
  }
  private void issue(WebView v,String message) {
    if(browser!=v||reporting||isFinishing()||isDestroyed())return;
    reporting=true;
    new AlertDialog.Builder(this).setTitle("没有连接上电脑").setMessage(message)
      .setPositiveButton("重试",(d,k)->{reporting=false;if(v==browser)open(authority);})
      .setNegativeButton("检查地址",(d,k)->{if(v==browser)settings(message);})
      .setOnCancelListener(d->{if(v==browser)settings(message);}).show();
  }
  private void open(String ip) {
    clearBrowser();
    authority=ip;triedAddress=ip;
    WebView page;
    try { page=new WebView(this); }
    catch(Throwable failure){settings("请先更新或启用 Android 系统 WebView。");return;}
    browser=page;
    page.setBackgroundColor(CREAM);
    WebView.setWebContentsDebuggingEnabled(false);
    page.setOverScrollMode(View.OVER_SCROLL_NEVER);
    page.setVerticalScrollBarEnabled(false);
    page.setHorizontalScrollBarEnabled(false);
    WebSettings prefs=page.getSettings();
    prefs.setJavaScriptEnabled(true);prefs.setDomStorageEnabled(true);
    prefs.setAllowFileAccess(false);prefs.setAllowContentAccess(false);
    prefs.setAllowFileAccessFromFileURLs(false);prefs.setAllowUniversalAccessFromFileURLs(false);
    prefs.setJavaScriptCanOpenWindowsAutomatically(false);prefs.setSupportMultipleWindows(false);
    prefs.setMediaPlaybackRequiresUserGesture(false);
    prefs.setSupportZoom(true);prefs.setBuiltInZoomControls(true);prefs.setDisplayZoomControls(false);
    prefs.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    prefs.setGeolocationEnabled(false);
    CookieManager.getInstance().setAcceptCookie(true);
    CookieManager.getInstance().setAcceptThirdPartyCookies(page,false);
    page.setWebChromeClient(new WebChromeClient(){
      @Override public void onPermissionRequest(PermissionRequest r){r.deny();}
      @Override public boolean onConsoleMessage(ConsoleMessage m){return true;}
      @Override public boolean onShowFileChooser(WebView v,ValueCallback<Uri[]> c,FileChooserParams p){
        if(v!=browser||selector!=null||writingFile||pendingPicker!=0||pending!=null||v.getUrl()==null||!local(Uri.parse(v.getUrl()))||p.getMode()!=FileChooserParams.MODE_OPEN)return false;
        boolean image=false, json=false;
        for(String accepted:p.getAcceptTypes()) for(String raw:accepted.split(",")){
          String type=raw.trim();
          if("image/*".equals(type)||Arrays.asList(IMAGES).contains(type)) image=true;
          if("application/json".equals(type)||".json".equals(type)) json=true;
        }
        if(image==json||(json&&!mayImport(v)&&!inRoom(v))||(image&&!inRoom(v)))return false;
        selector=c;selectedRoute=route(v);
        pendingPicker=nextRequest();pickerKind=json?(inRoom(v)?ROOM:STUDY):AVATAR;
        for(String action:new String[]{Intent.ACTION_OPEN_DOCUMENT,Intent.ACTION_GET_CONTENT}){
          Intent open=new Intent(action).addCategory(Intent.CATEGORY_OPENABLE);
          if(json)open.setType("*/*").putExtra(Intent.EXTRA_MIME_TYPES,new String[]{"application/json","text/json","text/plain","application/octet-stream"});
          else open.setType("image/*").putExtra(Intent.EXTRA_MIME_TYPES,IMAGES);
          try {startActivityForResult(open,pendingPicker);return true;}
          catch(android.content.ActivityNotFoundException|SecurityException unavailable){/* Try the other provider. */}
          catch(RuntimeException unavailable){break;}
        }
        finishSelection(null);toast("请启用系统的文件选择器后再试。");
        return true;
      }
    });
    page.setWebViewClient(new WebViewClient(){
      @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest request){
        if(local(request.getUrl()))return null;
        return new WebResourceResponse("text/plain","UTF-8",403,"Denied",null,new ByteArrayInputStream(new byte[0]));
      }
      @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest request){
        Uri u=request.getUrl();
        return !local(u) || (request.isForMainFrame()&&!Arrays.asList("/","/index.html","/connect").contains(u.getPath()));
      }
      @Override public void doUpdateVisitedHistory(WebView v,String url,boolean reload){
        if(v!=browser)return;
        if(selector!=null && !java.util.Objects.equals(selectedRoute,route(v)))finishSelection(null);
        if(pending!=null&&!java.util.Objects.equals(exportPage,url))pending=null;
        orient(url);
      }
      private boolean failed;
      private int generation;
      @Override public void onPageStarted(WebView v,String url,android.graphics.Bitmap favicon){
        if(v!=browser)return;
        generation++;
        if(selector!=null)finishSelection(null);
        pending=null;
        failed=url==null||!local(Uri.parse(url));
      }
      @Override public void onPageFinished(WebView v,String url){
        if(v!=browser||failed||reporting||url==null||!local(Uri.parse(url)))return;
        // A successful HTTP response could be a maintenance page or JSON.
        // Only the pair form or the marked learning shell confirms this address.
        final int current=generation;
        final String check="document.contentType==='text/html' && !!(document.querySelector('form#form input#pair') || "+
          "(document.getElementById('app') && document.querySelector('meta[name=wq-family-paired]')))";
        v.evaluateJavascript(check,result->{
          if(v!=browser||failed||reporting||current!=generation||isFinishing()||isDestroyed())return;
          if(!"true".equals(result)){
            failed=true;
            issue(v,"电脑没有返回配对页或学习页。请核对电脑地址与端口后重试。");
            return;
          }
          hideConnection();
          getPreferences(0).edit().putString("address",ip).apply();
          CookieManager.getInstance().flush();
          orient(v.getUrl());
        });
      }
      @Override public void onReceivedError(WebView v,WebResourceRequest request,WebResourceError e){
        if(request.isForMainFrame()){failed=true;issue(v,"请确认电脑已启动家庭联调，手机和电脑连的是同一网络，然后再试。");}
      }
      @Override public void onReceivedHttpError(WebView v,WebResourceRequest request,WebResourceResponse response){
        if(request.isForMainFrame()){failed=true;issue(v,"电脑没有正常打开学习页，请重新连接。");}
      }
      @Override public void onReceivedSslError(WebView v,SslErrorHandler h,android.net.http.SslError e){
        h.cancel();failed=true;issue(v,"不能验证这台家庭电脑。请核对地址和本机联机版安装包，不要输入家庭密码。");
      }
      @Override public boolean onRenderProcessGone(WebView v,RenderProcessGoneDetail d){
        if(browser==v)settings("手机暂时回收了页面，重新连接即可恢复已保存的学习进度。");
        return true;
      }
    });
    page.setDownloadListener((url,agent,disposition,type,size)->{
      if(page!=browser||page.getUrl()==null||!local(Uri.parse(page.getUrl())))return;
      if(selector!=null||pendingPicker!=0||pending!=null||url==null)return;
      if(writingFile){toast("正在写入上一份文件，请稍候。");return;}
      final boolean archive=url.startsWith("data:application/json;base64,");
      final boolean png=url.startsWith("data:image/png;base64,");
      if(!archive&&!png&&!url.startsWith("data:image/jpeg;base64,"))return;
      String route=route(page);
      if(!inRoom(page) && !(png && "/pages/report/index".equals(route)))return;
      if(url.length()>(archive?11200000:2200000)){toast("文件较大，请改用电脑版导出。");return;}
      try{
        byte[] data=Base64.decode(url.substring(url.indexOf(',')+1),Base64.DEFAULT);
        if(archive){
          org.json.JSONObject v=new org.json.JSONObject(new String(data,java.nio.charset.StandardCharsets.UTF_8));
          if(v.optJSONObject("profile")==null||v.optJSONObject("estate")==null||!"pet-estate-save".equals(v.optString("format")))return;
        }else if(data.length<128|| (png ? data[0]!=(byte)0x89||data[1]!=0x50||data[2]!=0x4e||data[3]!=0x47 : data[0]!=(byte)0xff||data[1]!=(byte)0xd8))return;
        exportPage=page.getUrl();
        pending=data;
        pendingPicker=nextRequest();pickerKind=PHOTO;
        startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
          .setType(archive?"application/json":png?"image/png":"image/jpeg")
          .putExtra(Intent.EXTRA_TITLE,"WordQuest-"+System.currentTimeMillis()+(archive?".json":png?".png":".jpg")),pendingPicker);
      }catch(Exception e){pending=null;pendingPicker=0;toast("无法开始导出，请确认系统文件选取器可用。");}
    });
    surface.addView(page,new FrameLayout.LayoutParams(-1,-1));
    showConnection(page,ip);
    page.loadUrl("https://"+authority+"/");
  }
  private String route(WebView v){
    if(v==null||v!=browser||v.getUrl()==null)return "";
    Uri url=Uri.parse(v.getUrl());
    String fragment=url.getFragment();
    return local(url)&&fragment!=null?fragment.split("\\?",2)[0]:"";
  }
  private boolean inRoom(WebView v){return "/pages/room/index".equals(route(v));}
  private void orient(String url){
    if(url==null)return;
    Uri u=Uri.parse(url);
    if(!local(u))return;
    String hash=u.getFragment();
    int target=hash!=null&&hash.matches("/pages/room/index(\\?.*)?")?
      ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR:ActivityInfo.SCREEN_ORIENTATION_PORTRAIT;
    if(browser!=null)browser.getSettings().setSupportZoom(target==ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
    if(getRequestedOrientation()!=target)setRequestedOrientation(target);
  }
  private void toast(String s){Toast.makeText(this,s,Toast.LENGTH_LONG).show();}
  private boolean mayImport(WebView view){
    String url=view==null?null:view.getUrl();
    if(url==null)return false;
    Uri u=Uri.parse(url);
    return local(u)&&u.getFragment()!=null&&u.getFragment().matches("/pages/(parent/index|child/create)(\\?.*)?");
  }
  private void finishSelection(Uri target){
    ValueCallback<Uri[]> prev=selector;selector=null;selectedRoute=null;pendingPicker=0;if(prev!=null)prev.onReceiveValue(target==null?null:new Uri[]{target});
  }
  @Override protected void onSaveInstanceState(Bundle state){
    // Persist only the routing number. A recreated Activity cannot safely
    // deliver a previous child's private content to the new WebView.
    state.putInt("pickerCursor",pickerCode);
    state.putInt("pickerInProgress",pendingPicker!=0?pendingPicker:interruptedPicker);
    state.putBoolean("pickerWasExport",pendingPicker!=0?pickerKind==PHOTO:interruptedExport);
    super.onSaveInstanceState(state);
  }
  @Override protected void onActivityResult(int request,int result,Intent data){
    super.onActivityResult(request,result,data);
    if(request==interruptedPicker&&interruptedPicker!=0){
      interruptedPicker=0;
      if(result==RESULT_OK&&!isFinishing()&&!isDestroyed()){
        new AlertDialog.Builder(this).setTitle(interruptedExport?"导出未完成":"文件未导入")
          .setMessage(interruptedExport?"应用已重开，刚才没有写入内容。空文件不能作为备份，请回原页面重新导出。":
            "应用已重开，原文件没有交给新页面。请先核对孩子档案，再重新选择文件。")
          .setPositiveButton("知道了",null).setCancelable(false).show();
      }
      interruptedExport=false;
      return;
    }
    if(request!=pendingPicker||pendingPicker==0)return;
    pendingPicker=0;request=pickerKind;
    Uri u=(result==RESULT_OK&&data!=null)?data.getData():null;
    if(u==null&&result==RESULT_OK&&data!=null&&data.getClipData()!=null&&data.getClipData().getItemCount()==1)
      u=data.getClipData().getItemAt(0).getUri();
    if(u!=null&&!"content".equals(u.getScheme()))u=null;
    if(request==AVATAR||request==STUDY||request==ROOM){
      if(selector==null||!java.util.Objects.equals(selectedRoute,route(browser))){finishSelection(null);return;}
      try {
        if(u!=null){
          String mime=getContentResolver().getType(u);
          boolean valid=request==STUDY?mayImport(browser)&&isArchive(u,mime,true):
              request==ROOM?inRoom(browser)&&isArchive(u,mime,false):inRoom(browser)&&Arrays.asList(IMAGES).contains(ExportCopy.imageType(mime));
          if(!valid){
            u=null;toast(request==ROOM?"请选择不超过 8 MB 的小屋 JSON 存档。":request==STUDY?
              "请选择离线版导出的 .json 文件。若文件呈灰色，请先保存到“下载”文件夹。":"请选择 JPG、PNG 或 WebP 图片。");
          }
        }
      }
      catch(RuntimeException e){u=null;toast("无法读取文件，请先保存到本机下载文件夹再试。");}
      finishSelection(u);
    }
    if(request==PHOTO){
      byte[] bytes=browser!=null&&exportPage!=null&&exportPage.equals(browser.getUrl())?pending:null;
      pending=null;exportPage=null;
      if(result==RESULT_OK&&bytes==null){toast("页面已切换，未写入文件。请检查档案后重新导出。");return;}
      if(bytes==null||u==null){
        toast(result==RESULT_CANCELED?"已取消保存。":"未能保存，请重新选择位置。");
        return;
      }
      writingFile=true;
      final Uri destination=u;
      toast("正在写入文件…");
      final android.content.ContentResolver resolver=getApplicationContext().getContentResolver();
      new Thread(()->{
        ExportCopy.Status status=ExportCopy.save(bytes,
          ()->resolver.openOutputStream(destination),()->resolver.openInputStream(destination));
        final String message=ExportCopy.message(status,"文件");
        runOnUiThread(()->{writingFile=false;if(!isFinishing()&&!isDestroyed())toast(message);});
      },"WordQuest-export").start();
    }
  }
  private boolean isArchive(Uri u,String mime,boolean study){
    if(mime!=null&&!Arrays.asList("text/plain","application/json","text/json","application/octet-stream")
        .contains(mime.split(";",2)[0].trim().toLowerCase(java.util.Locale.ROOT)))return false;
    String[] fields={android.provider.OpenableColumns.DISPLAY_NAME,android.provider.OpenableColumns.SIZE};
    try(android.database.Cursor c=getContentResolver().query(u,fields,null,null,null)){
      if(c==null||!c.moveToFirst())return false;
      int name=c.getColumnIndex(fields[0]),size=c.getColumnIndex(fields[1]);
      if(name<0||c.isNull(name)||!c.getString(name).toLowerCase(java.util.Locale.ROOT).endsWith(".json"))return false;
      return size<0||c.isNull(size)||(study?(c.getLong(size)>=120&&c.getLong(size)<=136000):
          (c.getLong(size)>0&&c.getLong(size)<=8388608));
    }
  }
  private void goBack(){
    if(exiting)return;
    if(browser==null){finish();return;}
    if(connectionView!=null){settings("请检查家庭电脑地址，或按返回键离开。");return;}
    exiting=true;
    final int generation=++backGeneration;final WebView active=browser;
    surface.postDelayed(()->{
      if(active==browser&&generation==backGeneration&&exiting&&!isFinishing()&&!isDestroyed()){
        backGeneration++;exiting=false;
        new AlertDialog.Builder(this).setTitle("页面响应较慢").setMessage("留在本页可以保留未保存内容。")
          .setNegativeButton("留在本页",null).setPositiveButton("重新连接",(d,k)->settings("请检查连接地址。")).show();
      }
    },4500);
    browser.evaluateJavascript("typeof window.wordQuestGoBack==='function'&&window.wordQuestGoBack()",result->{
      if(active!=browser||backGeneration!=generation)return;
      exiting=false;
      if(!"true".equals(result)&&!isFinishing()&&!isDestroyed()){
        new AlertDialog.Builder(this).setTitle("家庭联调").setMessage("已同步的学习记录会保留。换网络前，请先确认进度已保存。")
          .setPositiveButton("回到桌面",(d,k)->moveTaskToBack(true))
          .setNeutralButton("更换电脑地址",(d,k)->settings("请填入电脑上显示的地址。"))
          .setNegativeButton("继续学习",null).show();
      }
    });
  }
  @Override public void onBackPressed(){goBack();}
  @Override protected void onPause(){if(browser!=null){browser.onPause();CookieManager.getInstance().flush();}super.onPause();}
  @Override protected void onResume(){super.onResume();if(browser!=null)browser.onResume();}
  @Override protected void onDestroy(){clearBrowser();super.onDestroy();}
}
