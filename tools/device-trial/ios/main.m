#ifdef QUEST_PORTABLE
#import "AppleDeclarations.h"
#else
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#endif
#include "LocalFiles.h"

@interface QuestScreen : UIViewController <WKNavigationDelegate,WKUIDelegate,WKScriptMessageHandler,WKScriptMessageHandlerWithReply>
@property(nonatomic,strong) WKWebView *web;
@property(nonatomic) BOOL room;
@property(nonatomic) BOOL recovered;
@property(nonatomic) int localStart;
@property(nonatomic,weak) UIAlertController *loadError;
@property(nonatomic) BOOL waitingToShow;
@end

@implementation QuestScreen
- (UIInterfaceOrientationMask)supportedInterfaceOrientations {
    return self.room ? UIInterfaceOrientationMaskAllButUpsideDown : UIInterfaceOrientationMaskPortrait;
}
- (void)showLoadError {
    if(self.loadError || self.waitingToShow)return;
    if(self.presentedViewController){
        if(!self.waitingToShow){
            self.waitingToShow=YES;
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW,(int64_t)(0.6*NSEC_PER_SEC)),dispatch_get_main_queue(),^{
                if(self.waitingToShow){self.waitingToShow=NO;[self showLoadError];}
            });
        }
        return;
    }
    NSString *message=@"本机学习页面暂时没有打开。请重新打开学习页，原档案仍留在当前设备。";
    if(self.localStart==QUEST_FILES_BUSY)
        message=@"小屋和学习页使用的本机端口正在使用。请关闭其他试用版，再点重试。请保留原应用和档案。";
    else if(self.localStart==QUEST_FILES_MISSING)
        message=@"本机学习文件缺失或无法读取。请保留原应用，联系提供测试包的老师核对版本。";
    else if(self.localStart!=QUEST_FILES_OK)
        message=@"本机学习服务未能启动，请稍后重试。请保留原应用和档案。";
    UIAlertController *alert=[UIAlertController alertControllerWithTitle:@"单词闯关"
        message:message preferredStyle:UIAlertControllerStyleAlert];
    self.loadError=alert;
    [alert addAction:[UIAlertAction actionWithTitle:@"再试一次" style:UIAlertActionStyleDefault
        handler:^(UIAlertAction *item){self.loadError=nil;[self openHome];}]];
    [self presentViewController:alert animated:YES completion:nil];
}
- (void)openHome {
    NSString *dir=[NSBundle.mainBundle.resourcePath stringByAppendingPathComponent:@"Web"];
    self.localStart=startFiles(dir.fileSystemRepresentation);
    if(self.localStart!=QUEST_FILES_OK){[self showLoadError];return;}
    [self.web loadRequest:[NSURLRequest requestWithURL:[NSURL URLWithString:@QUEST_HOME "index.html"]]];
}
- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor=[UIColor colorWithRed:1.0 green:0.976 blue:0.937 alpha:1.0];
    WKWebViewConfiguration *cfg=[[WKWebViewConfiguration alloc] init];
    cfg.allowsInlineMediaPlayback=YES;
    cfg.mediaTypesRequiringUserActionForPlayback=0;
    [cfg.userContentController addScriptMessageHandler:self name:@"questRoom"];
    [cfg.userContentController addScriptMessageHandlerWithReply:self contentWorld:WKContentWorld.pageWorld name:@"questPhoto"];
    [cfg.userContentController addScriptMessageHandlerWithReply:self contentWorld:WKContentWorld.pageWorld name:@"questStudy"];
    [cfg.userContentController addScriptMessageHandlerWithReply:self contentWorld:WKContentWorld.pageWorld name:@"questArchive"];
    [cfg.userContentController addScriptMessageHandlerWithReply:self contentWorld:WKContentWorld.pageWorld name:@"questPoster"];
    NSString *study=@"if(location.origin==='http://127.0.0.1:39862'&&location.pathname==='/index.html'){window.DevicePhotos={savePoster:image=>window.webkit.messageHandlers.questPoster.postMessage(image),saveStudy:data=>{if(typeof data!=='string'||data.length>136000)return false; return window.webkit.messageHandlers.questStudy.postMessage(data)}}}";
    [cfg.userContentController addUserScript:[[WKUserScript alloc] initWithSource:study injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES]];
    NSString *watch=@"(()=>{function refresh(){window.webkit.messageHandlers.questRoom.postMessage(/^#\\/pages\\/room\\/index(?:\\?|$)/.test(location.hash)?'room':'learn')};"
        "window.addEventListener('hashchange',refresh);window.addEventListener('popstate',refresh);"
        "for(const name of ['pushState','replaceState']){const original=history[name];history[name]=function(...a){const r=original.apply(this,a);refresh();return r}}refresh()})()";
    [cfg.userContentController addUserScript:[[WKUserScript alloc] initWithSource:watch injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES]];
    NSString *exporter=@"if(location.origin==='http://127.0.0.1:39862'&&location.pathname==='/room/index.html'){window.DevicePhotos={saveRoom:json=>window.webkit.messageHandlers.questArchive.postMessage(json),save:image=>{if(typeof image!=='string'||!image.startsWith('data:image/jpeg;base64,')||image.length>2200000)return false;return window.webkit.messageHandlers.questPhoto.postMessage(image)}}}";
    [cfg.userContentController addUserScript:[[WKUserScript alloc] initWithSource:exporter injectionTime:WKUserScriptInjectionTimeAtDocumentEnd forMainFrameOnly:NO]];
    self.web=[[WKWebView alloc] initWithFrame:self.view.bounds configuration:cfg];
    self.web.UIDelegate=self;
    self.web.navigationDelegate=self;
    self.web.scrollView.contentInsetAdjustmentBehavior=UIScrollViewContentInsetAdjustmentNever;
    self.web.scrollView.bounces=NO;
    self.web.allowsBackForwardNavigationGestures=NO;
    [self.view addSubview:self.web];
}
- (void)viewDidAppear:(BOOL)animated {
    [super viewDidAppear:animated];
    if(!self.web.URL && !self.web.loading)[self openHome];
}
- (void)viewDidLayoutSubviews {
    [super viewDidLayoutSubviews];
    UIEdgeInsets insets=self.view.safeAreaInsets;
    CGRect r=self.view.bounds;
    r.origin.x+=insets.left;r.origin.y+=insets.top;
    r.size.width-=insets.left+insets.right;r.size.height-=insets.top+insets.bottom;
    // The shell owns safe areas. Keep the hosted page in the already
    // inset bounds and disable a second scroll-view inset.
    self.web.frame=r;
    self.web.scrollView.contentInset = UIEdgeInsetsZero;
    self.web.scrollView.scrollIndicatorInsets = UIEdgeInsetsZero;
}
- (void)userContentController:(WKUserContentController *)ctrl didReceiveScriptMessage:(WKScriptMessage *)message {
    if (![message.name isEqualToString:@"questRoom"] || !message.frameInfo.isMainFrame ||
        message.webView!=self.web || ![message.frameInfo.request.URL.absoluteString hasPrefix:@QUEST_HOME] ||
        ![message.body isKindOfClass:NSString.class])return;
    BOOL room=[message.body isEqualToString:@"room"];
    if(self.room!=room){self.room=room;[self setNeedsUpdateOfSupportedInterfaceOrientations];}
}
- (void)userContentController:(WKUserContentController *)ctrl
      didReceiveScriptMessage:(WKScriptMessage *)message
                 replyHandler:(void (^)(id, NSString *))reply {
    NSURL *source=message.frameInfo.request.URL;
    if (message.webView!=self.web || ![source.absoluteString hasPrefix:@QUEST_HOME] ||
        ![message.body isKindOfClass:NSString.class] || self.presentedViewController || !self.view.window) {
        reply(@"failed",nil);return;
    }
    NSString *s=message.body;
    NSURL *file=nil;
    id item=nil;
    NSString *page=[self.web.URL.fragment componentsSeparatedByString:@"?"].firstObject;
    BOOL archive=[message.name isEqualToString:@"questArchive"] && [source.path isEqualToString:@"/room/index.html"] &&
        self.room && [page isEqualToString:@"/pages/room/index"] && s.length<=8388608;
    if(archive || ([message.name isEqualToString:@"questStudy"] && message.frameInfo.isMainFrame &&
       [source.path isEqualToString:@"/index.html"] &&
       [page isEqualToString:@"/pages/parent/index"] &&
       s.length<=136000 && [s hasPrefix:@"{\"format\":\"wordquest.secure.v2\","])){
        NSData *data=[s dataUsingEncoding:NSUTF8StringEncoding];
        if(!data || data.length>(archive?8388608:136000)){reply(@"failed",nil);return;}
        if(archive){
            id root=[NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
            if(![root isKindOfClass:NSDictionary.class]||![root[@"format"] isEqual:@"pet-estate-save"]||
               ![root[@"profile"] isKindOfClass:NSDictionary.class]||![root[@"estate"] isKindOfClass:NSDictionary.class]){
                reply(@"failed",nil);return;
            }
        }
        NSString *name=[NSString stringWithFormat:@"WordQuest-%@-%@.json",archive?@"room":@"study",NSUUID.UUID.UUIDString];
        file=[NSURL fileURLWithPath:[NSTemporaryDirectory() stringByAppendingPathComponent:name]];
        if(![data writeToURL:file options:NSDataWritingAtomic|NSDataWritingFileProtectionComplete error:nil]){
            reply(@"failed",nil);return;
        }
        item=file;
    } else if([message.name isEqualToString:@"questPoster"] && message.frameInfo.isMainFrame &&
              [source.path isEqualToString:@"/index.html"] && [page isEqualToString:@"/pages/report/index"] &&
              [s hasPrefix:@"data:image/png;base64,"] && s.length<=2200000){
        NSData *png=[[NSData alloc] initWithBase64EncodedString:[s substringFromIndex:22] options:0];
        if(png.length>=128){
            const unsigned char *start=png.bytes;
            if(start[0]==0x89 && start[1]=='P' && start[2]=='N' && start[3]=='G')item=[UIImage imageWithData:png];
        }
    } else if([message.name isEqualToString:@"questPhoto"] && [source.path isEqualToString:@"/room/index.html"] &&
              self.room && [s hasPrefix:@"data:image/jpeg;base64,"] && s.length<2200000){
        NSData *bytes=[[NSData alloc] initWithBase64EncodedString:[s substringFromIndex:23] options:0];
        if(bytes.length>=128){
            const unsigned char *start=bytes.bytes;
            if(start[0]==0xff && start[1]==0xd8)item=[UIImage imageWithData:bytes];
        }
    }
    if(!item){reply(@"failed",nil);return;}
    UIActivityViewController *sheet=[[UIActivityViewController alloc] initWithActivityItems:@[item] applicationActivities:nil];
    sheet.popoverPresentationController.sourceView=self.view;
    sheet.popoverPresentationController.sourceRect=self.view.bounds;
    // The promise resolves in the initiating frame. A late system callback
    // cannot complete a second child's export after navigation.
    sheet.completionWithItemsHandler=^(UIActivityType type,BOOL completed,NSArray *items,NSError *error){
        if(file)[[NSFileManager defaultManager] removeItemAtURL:file error:nil];
        reply(error?@"failed":(completed?@"saved":@"cancel"),nil);
    };
    [self presentViewController:sheet animated:YES completion:nil];
}
- (void)webView:(WKWebView *)wv decidePolicyForNavigationAction:(WKNavigationAction *)action decisionHandler:(void (^)(WKNavigationActionPolicy))complete {
    NSURL *url=action.request.URL;
    BOOL local=[url.absoluteString hasPrefix:@QUEST_HOME];
    if(action.targetFrame.isMainFrame){
        local=local&&[url.path isEqualToString:@"/index.html"];
    } else {
        local=local||[url.absoluteString isEqualToString:@"about:blank"];
    }
    complete(local?WKNavigationActionPolicyAllow:WKNavigationActionPolicyCancel);
}
- (void)webView:(WKWebView *)wv didFinishNavigation:(WKNavigation *)nav {self.recovered=NO;self.waitingToShow=NO;}
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)wv {
    if(self.recovered){[self showLoadError];return;}
    self.recovered=YES;self.room=NO;[self setNeedsUpdateOfSupportedInterfaceOrientations];[self openHome];
}
- (void)webView:(WKWebView *)wv didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    if(error.code!=-999)[self showLoadError];
}
- (void)webView:(WKWebView *)wv didFailNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    if(error.code!=-999)[self showLoadError];
}
- (void)webView:(WKWebView *)wv runJavaScriptConfirmPanelWithMessage:(NSString *)message initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(BOOL))finish {
    if(self.presentedViewController||![frame.request.URL.absoluteString hasPrefix:@QUEST_HOME]){finish(NO);return;}
    UIAlertController *alert=[UIAlertController alertControllerWithTitle:@"单词闯关" message:message preferredStyle:UIAlertControllerStyleAlert];
    [alert addAction:[UIAlertAction actionWithTitle:@"取消" style:UIAlertActionStyleCancel handler:^(UIAlertAction *a){finish(NO);}]];
    [alert addAction:[UIAlertAction actionWithTitle:@"确定" style:UIAlertActionStyleDefault handler:^(UIAlertAction *a){finish(YES);}]];
    [self presentViewController:alert animated:YES completion:nil];
}
- (void)webView:(WKWebView *)wv runJavaScriptAlertPanelWithMessage:(NSString *)message initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(void))finish {
    if(self.presentedViewController||![frame.request.URL.absoluteString hasPrefix:@QUEST_HOME]){finish();return;}
    UIAlertController *alert=[UIAlertController alertControllerWithTitle:@"单词闯关" message:message preferredStyle:UIAlertControllerStyleAlert];
    [alert addAction:[UIAlertAction actionWithTitle:@"知道了" style:UIAlertActionStyleDefault handler:^(UIAlertAction *a){finish();}]];
    [self presentViewController:alert animated:YES completion:nil];
}
@end

@interface QuestApp : UIResponder <UIApplicationDelegate>
@property(nonatomic,strong) UIWindow *window;
@end
@implementation QuestApp
- (BOOL)application:(UIApplication *)app didFinishLaunchingWithOptions:(NSDictionary *)options {
    // A terminated share sheet never fires its completion callback. Remove
    // only our temporary export files, never a user's selected destination.
    NSFileManager *manager=NSFileManager.defaultManager;
    NSURL *tmp=[NSURL fileURLWithPath:NSTemporaryDirectory() isDirectory:YES];
    for (NSURL *file in [manager contentsOfDirectoryAtURL:tmp includingPropertiesForKeys:@[NSURLIsRegularFileKey,NSURLIsSymbolicLinkKey] options:0 error:nil]) {
        NSString *name=file.lastPathComponent;
        NSString *prefix=[name hasPrefix:@"WordQuest-room-"]?@"WordQuest-room-":@"WordQuest-study-";
        if(![name hasPrefix:prefix]||![name hasSuffix:@".json"]||name.length!=prefix.length+36+5)continue;
        NSString *suffix=[name substringWithRange:NSMakeRange(prefix.length,36)];
        NSUUID *identifier=[[NSUUID alloc] initWithUUIDString:suffix];
        if(!identifier||![identifier.UUIDString isEqualToString:suffix])continue;
        NSNumber *regular=nil,*link=nil;
        if([file getResourceValue:&regular forKey:NSURLIsRegularFileKey error:nil] && regular.boolValue &&
           [file getResourceValue:&link forKey:NSURLIsSymbolicLinkKey error:nil] && !link.boolValue)
            [manager removeItemAtURL:file error:nil];
    }
    self.window=[[UIWindow alloc] initWithFrame:UIScreen.mainScreen.bounds];
    self.window.rootViewController=[[QuestScreen alloc] init];
    [self.window makeKeyAndVisible];
    return YES;
}
@end

int main(int argc,char *argv[]){
    @autoreleasepool {return UIApplicationMain(argc,argv,nil,@"QuestApp");}
}
