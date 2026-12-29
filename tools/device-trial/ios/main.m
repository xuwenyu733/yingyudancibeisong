#ifdef QUEST_PORTABLE
#import "AppleDeclarations.h"
#else
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#endif
#include "LocalFiles.h"

@interface QuestScreen : UIViewController <WKNavigationDelegate,WKUIDelegate,WKScriptMessageHandler>
@property(nonatomic,strong) WKWebView *web;
@property(nonatomic) BOOL room;
@property(nonatomic) BOOL recovered;
@property(nonatomic) BOOL localStartFailed;
@property(nonatomic) BOOL waitingToShow;
@end

@implementation QuestScreen
- (UIInterfaceOrientationMask)supportedInterfaceOrientations {
    return self.room ? UIInterfaceOrientationMaskAllButUpsideDown : UIInterfaceOrientationMaskPortrait;
}
- (void)showLoadError {
    if(self.presentedViewController){
        if(!self.waitingToShow){
            self.waitingToShow=YES;
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW,(int64_t)(0.6*NSEC_PER_SEC)),dispatch_get_main_queue(),^{
                if(self.waitingToShow){self.waitingToShow=NO;[self showLoadError];}
            });
        }
        return;
    }
    UIAlertController *alert=[UIAlertController alertControllerWithTitle:@"单词闯关"
        message:(self.localStartFailed?@"本机学习服务未启动，可能端口已被占用。请关闭其他试用版再重开，不要卸载原应用。":@"本机学习页面暂时没有打开。请稍后再试，或重新启动应用。") preferredStyle:UIAlertControllerStyleAlert];
    [alert addAction:[UIAlertAction actionWithTitle:@"再试一次" style:UIAlertActionStyleDefault
        handler:^(UIAlertAction *item){[self openHome];}]];
    [self presentViewController:alert animated:YES completion:nil];
}
- (void)openHome {
    NSString *dir=[NSBundle.mainBundle.resourcePath stringByAppendingPathComponent:@"Web"];
    self.localStartFailed=!startFiles(dir.fileSystemRepresentation);
    if(self.localStartFailed){[self showLoadError];return;}
    [self.web loadRequest:[NSURLRequest requestWithURL:[NSURL URLWithString:@QUEST_HOME "index.html"]]];
}
- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor=[UIColor colorWithRed:1.0 green:0.976 blue:0.937 alpha:1.0];
    WKWebViewConfiguration *cfg=[[WKWebViewConfiguration alloc] init];
    cfg.allowsInlineMediaPlayback=YES;
    cfg.mediaTypesRequiringUserActionForPlayback=0;
    [cfg.userContentController addScriptMessageHandler:self name:@"questRoom"];
    [cfg.userContentController addScriptMessageHandler:self name:@"questPhoto"];
    [cfg.userContentController addScriptMessageHandler:self name:@"questStudy"];
    NSString *study=@"if(location.origin==='http://127.0.0.1:39862'&&location.pathname==='/index.html'){window.DevicePhotos={saveStudy:data=>{if(typeof data!=='string'||data.length>136000)return false; window.webkit.messageHandlers.questStudy.postMessage(data);return true}}}";
    [cfg.userContentController addUserScript:[[WKUserScript alloc] initWithSource:study injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES]];
    NSString *watch=@"(()=>{function refresh(){window.webkit.messageHandlers.questRoom.postMessage(/^#\\/pages\\/room\\/index(?:\\?|$)/.test(location.hash)?'room':'learn')};"
        "window.addEventListener('hashchange',refresh);window.addEventListener('popstate',refresh);"
        "for(const name of ['pushState','replaceState']){const original=history[name];history[name]=function(...a){const r=original.apply(this,a);refresh();return r}}refresh()})()";
    [cfg.userContentController addUserScript:[[WKUserScript alloc] initWithSource:watch injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES]];
    NSString *exporter=@"if(location.origin==='http://127.0.0.1:39862'&&location.pathname==='/room/index.html'){window.DevicePhotos={save:image=>{if(typeof image!=='string'||!image.startsWith('data:image/jpeg;base64,')||image.length>2200000)return false;window.webkit.messageHandlers.questPhoto.postMessage(image);return true}}}";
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
    NSString *origin=message.frameInfo.request.URL.absoluteString;
    if(![origin hasPrefix:@QUEST_HOME]||![message.body isKindOfClass:[NSString class]])return;
    NSString *s=message.body;
    if([message.name isEqualToString:@"questRoom"] && message.frameInfo.isMainFrame){
        BOOL room=[s isEqualToString:@"room"];
        if(self.room!=room){self.room=room;[self setNeedsUpdateOfSupportedInterfaceOrientations];}
    }
    if([message.name isEqualToString:@"questStudy"] && message.frameInfo.isMainFrame &&
        [message.frameInfo.request.URL.path isEqualToString:@"/index.html"] &&
        [self.web.URL.fragment hasPrefix:@"/pages/parent/index"] && !self.presentedViewController &&
        s.length<=136000 && [s hasPrefix:@"{\"format\":\"wordquest.secure.v2\","]) {
        NSData *data=[s dataUsingEncoding:NSUTF8StringEncoding];
        if(!data || data.length>136000)return;
        NSString *name=[NSString stringWithFormat:@"WordQuest-study-%@.json",NSUUID.UUID.UUIDString];
        NSURL *url=[NSURL fileURLWithPath:[NSTemporaryDirectory() stringByAppendingPathComponent:name]];
        if(![data writeToURL:url options:NSDataWritingAtomic|NSDataWritingFileProtectionComplete error:nil]) {
            UIAlertController *alert=[UIAlertController alertControllerWithTitle:@"导出没有完成"
                message:@"请检查设备空间，原档案还在。" preferredStyle:UIAlertControllerStyleAlert];
            [alert addAction:[UIAlertAction actionWithTitle:@"知道了" style:UIAlertActionStyleDefault handler:nil]];
            [self presentViewController:alert animated:YES completion:nil];return;
        }
        UIActivityViewController *sheet=[[UIActivityViewController alloc] initWithActivityItems:@[url] applicationActivities:nil];
        sheet.popoverPresentationController.sourceView=self.view;
        sheet.popoverPresentationController.sourceRect=self.view.bounds;
        sheet.completionWithItemsHandler=^(UIActivityType type,BOOL completed,NSArray *items,NSError *error){
            [[NSFileManager defaultManager] removeItemAtURL:url error:nil];
            NSString *status=error?@"failed":(completed?@"saved":@"cancel");
            NSString *event=[NSString stringWithFormat:@"window.dispatchEvent(new CustomEvent('wq-export-result',{detail:'%@'}))",status];
            [self.web evaluateJavaScript:event completionHandler:nil];
        };
        [self presentViewController:sheet animated:YES completion:nil];
    }
    if([message.name isEqualToString:@"questPhoto"]&&[message.frameInfo.request.URL.path isEqualToString:@"/room/index.html"]&&
        [s hasPrefix:@"data:image/jpeg;base64,"]&&s.length<2200000&&!self.presentedViewController) {
        NSData *image=[[NSData alloc] initWithBase64EncodedString:[s substringFromIndex:23] options:0];
        UIImage *photo=[UIImage imageWithData:image];
        if(!photo)return;
        UIActivityViewController *share=[[UIActivityViewController alloc] initWithActivityItems:@[photo] applicationActivities:nil];
        share.popoverPresentationController.sourceView=self.view;
        share.popoverPresentationController.sourceRect=self.view.bounds;
        [self presentViewController:share animated:YES completion:nil];
    }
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
    self.window=[[UIWindow alloc] initWithFrame:UIScreen.mainScreen.bounds];
    self.window.rootViewController=[[QuestScreen alloc] init];
    [self.window makeKeyAndVisible];
    return YES;
}
@end

int main(int argc,char *argv[]){
    @autoreleasepool {return UIApplicationMain(argc,argv,nil,@"QuestApp");}
}
