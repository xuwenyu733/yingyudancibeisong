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

/** Network trial only. No native credentials, key-value bridge or filesystem access from JavaScript. */
public final class Entry extends Activity {
  private static final int AVATAR=1, PHOTO=2, STUDY=3, CREAM=0xfffff9ef, GREEN=0xff14634f;
  private static final String[] IMAGES={"image/jpeg","image/png","image/webp"};
  private FrameLayout surface;
  private WebView browser;
  private ValueCallback<Uri[]> selector;
  private byte[] pending;
  private String authority;
  private boolean exiting, reporting;
  private int pickerCode=100, pickerKind, pendingPicker, backGeneration;
  private String triedAddress="";
  private static String address(String text) {
    String value=text.trim();
    if(!value.contains("://"))value="https://"+value;
    try{
      java.net.URI uri=new java.net.URI(value);
      String host=uri.getHost();
      if(!"https".equals(uri.getScheme())||!allowed(host)||uri.getUserInfo()!=null||uri.getQuery()!=null||
          uri.getFragment()!=null||(!uri.getPath().isEmpty()&&!"/".equals(uri.getPath())))return "";
      int port=uri.getPort()<0?Host.PORT:uri.getPort();
      return port>1024&&port<=65535?host+":"+port:"";
    }catch(Exception e){return "";}
  }
  private View connectionView;
  private Runnable slowHint;

  @Override public void onCreate(Bundle state) {
    super.onCreate(state);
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
    entry.setSingleLine();entry.setTextSize(22);entry.setTextColor(GREEN);
    entry.setContentDescription("电脑上的 IPv4 地址");
    entry.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_URI);
    entry.setSelectAllOnFocus(true);
    String saved=getPreferences(0).getString("address",Host.DEFAULT_IP+":"+Host.PORT);
    entry.setText(triedAddress.isEmpty()?saved:triedAddress);
    box.addView(entry,new LinearLayout.LayoutParams(-1,dp(62)));
    box.addView(label("可填局域网 IPv4，或粘贴本机连接页的完整 HTTPS 地址（含端口）。",14));
    if(!saved.equals(entry.getText().toString())){
      Button restore=new Button(this);restore.setText("恢复上次地址");restore.setOnClickListener(v->entry.setText(saved));box.addView(restore);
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
      .setPositiveButton("重试",(d,k)->{reporting=false;if(v==browser)v.reload();})
      .setNegativeButton("检查地址",(d,k)->settings(message))
      .setOnCancelListener(d->reporting=false).show();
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
    prefs.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    prefs.setGeolocationEnabled(false);
    CookieManager.getInstance().setAcceptCookie(true);
    CookieManager.getInstance().setAcceptThirdPartyCookies(page,false);
    page.setWebChromeClient(new WebChromeClient(){
      @Override public void onPermissionRequest(PermissionRequest r){r.deny();}
      @Override public boolean onConsoleMessage(ConsoleMessage m){return true;}
      @Override public boolean onShowFileChooser(WebView v,ValueCallback<Uri[]> c,FileChooserParams p){
        if(v!=browser||selector!=null||v.getUrl()==null||!local(Uri.parse(v.getUrl()))||p.getMode()!=FileChooserParams.MODE_OPEN)return false;
        boolean image=false, json=false;
        for(String accepted:p.getAcceptTypes()) for(String raw:accepted.split(",")){
          String type=raw.trim();
          if("image/*".equals(type)||Arrays.asList(IMAGES).contains(type)) image=true;
          if("application/json".equals(type)||".json".equals(type)) json=true;
        }
        if(image==json||(json&&!mayImport(v)))return false;
        selector=c;
        Intent open=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
        if(json)open.setType("*/*").putExtra(Intent.EXTRA_MIME_TYPES,new String[]{"application/json","text/plain","application/octet-stream"});
        else open.setType("image/*").putExtra(Intent.EXTRA_MIME_TYPES,IMAGES);
        pendingPicker=++pickerCode;pickerKind=json?STUDY:AVATAR;
        try {startActivityForResult(open,pendingPicker);}
        catch(RuntimeException e){finishSelection(null);toast("请启用系统的文件选择器后再试。");}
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
      @Override public void doUpdateVisitedHistory(WebView v,String url,boolean reload){if(v==browser)orient(url);}
      private boolean failed;
      @Override public void onPageStarted(WebView v,String url,android.graphics.Bitmap favicon){
        if(v==browser&&url!=null&&local(Uri.parse(url)))failed=false;
      }
      @Override public void onPageFinished(WebView v,String url){
        if(v!=browser||failed||reporting||url==null||!local(Uri.parse(url)))return;
        hideConnection();
        getPreferences(0).edit().putString("address",ip).apply();
        CookieManager.getInstance().flush();
        orient(url);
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
      if(pending!=null||url==null)return;
      final boolean archive=url.startsWith("data:application/json;base64,");
      final boolean png=url.startsWith("data:image/png;base64,");
      if(!archive&&!png&&!url.startsWith("data:image/jpeg;base64,"))return;
      Uri top=Uri.parse(page.getUrl());String route=top.getFragment();
      if(archive&&(route==null||!route.startsWith("/pages/room/index")))return;
      if(url.length()>(archive?11200000:2200000)){toast("文件较大，请改用电脑版导出。");return;}
      try{
        byte[] data=Base64.decode(url.substring(url.indexOf(',')+1),Base64.DEFAULT);
        if(archive){
          org.json.JSONObject v=new org.json.JSONObject(new String(data,java.nio.charset.StandardCharsets.UTF_8));
          if(!v.has("profile")||!v.has("estate")||!"pet-estate-save".equals(v.optString("format")))return;
        }else if(data.length<128|| (png ? data[0]!=(byte)0x89||data[1]!=0x50||data[2]!=0x4e||data[3]!=0x47 : data[0]!=(byte)0xff||data[1]!=(byte)0xd8))return;
        pending=data;
        pendingPicker=++pickerCode;pickerKind=PHOTO;
        startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
          .setType(archive?"application/json":png?"image/png":"image/jpeg")
          .putExtra(Intent.EXTRA_TITLE,"WordQuest-"+System.currentTimeMillis()+(archive?".json":png?".png":".jpg")),pendingPicker);
      }catch(Exception e){pending=null;toast("无法开始导出，请确认系统文件选取器可用。");}
    });
    surface.addView(page,new FrameLayout.LayoutParams(-1,-1));
    showConnection(page,ip);
    page.loadUrl("https://"+authority+"/");
  }
  private void orient(String url){
    if(url==null)return;
    Uri u=Uri.parse(url);
    if(!local(u))return;
    String hash=u.getFragment();
    int target=hash!=null&&hash.matches("/pages/room/index(\\?.*)?")?
      ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR:ActivityInfo.SCREEN_ORIENTATION_PORTRAIT;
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
    ValueCallback<Uri[]> prev=selector;selector=null;pendingPicker=0;if(prev!=null)prev.onReceiveValue(target==null?null:new Uri[]{target});
  }
  @Override protected void onActivityResult(int request,int result,Intent data){
    super.onActivityResult(request,result,data);
    if(request!=pendingPicker||pendingPicker==0)return;
    pendingPicker=0;request=pickerKind;
    Uri u=(result==RESULT_OK&&data!=null)?data.getData():null;
    if(u!=null&&!"content".equals(u.getScheme()))u=null;
    if(request==AVATAR||request==STUDY){
      try {
        if(u!=null){
          String mime=getContentResolver().getType(u);
          if(request==STUDY?(!mayImport(browser)||!isStudyFile(u,mime)):!Arrays.asList(IMAGES).contains(mime)){
            u=null;toast(request==STUDY?"请选择从离线版导出的 JSON 学习文件。":"请选择 JPG、PNG 或 WebP 图片。");
          }
        }
      }
      catch(RuntimeException e){u=null;}
      finishSelection(u);
    }
    if(request==PHOTO){
      byte[] bytes=pending;pending=null;
      if(bytes==null||u==null)return;
      final Uri destination=u;
      toast("正在写入文件…");
      new Thread(()->{
        boolean ok=false;
        try{
          try(OutputStream out=getContentResolver().openOutputStream(destination)){
            if(out==null)throw new IOException();
            out.write(bytes);
          }
          ok=true;
        }catch(Exception ignored){ }
        final boolean success=ok;
        runOnUiThread(()->{if(!isFinishing()&&!isDestroyed())toast(success?"文件已保存":"未能导出，请检查剩余空间。");});
      },"WordQuest-export").start();
    }
  }
  private boolean isStudyFile(Uri u,String mime){
    if(!Arrays.asList("text/plain","application/json","application/octet-stream").contains(mime))return false;
    String[] fields={android.provider.OpenableColumns.DISPLAY_NAME,android.provider.OpenableColumns.SIZE};
    try(android.database.Cursor c=getContentResolver().query(u,fields,null,null,null)){
      if(c==null||!c.moveToFirst())return false;
      int name=c.getColumnIndex(fields[0]),size=c.getColumnIndex(fields[1]);
      if(name<0||c.isNull(name)||!c.getString(name).toLowerCase(java.util.Locale.ROOT).endsWith(".json"))return false;
      return size<0||c.isNull(size)||c.getLong(size)<=204800;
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
