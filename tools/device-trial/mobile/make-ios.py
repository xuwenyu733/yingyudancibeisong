from pathlib import Path
import os,plistlib,zipfile,re,hashlib,subprocess
project=Path(__file__).resolve().parent.parent
os.chdir(project)
app=Path('ios')
out=Path('delivery/iPhone')
out.mkdir(parents=True,exist_ok=True)
(app/'WordQuest.xcodeproj').mkdir(parents=True,exist_ok=True)
subprocess.run(['node','mobile/apple-icons.cjs'],check=True)
manifest=(project/'android/AndroidManifest.xml').read_text('utf-8')
build_number=re.search(r'android:versionCode="([0-9]+)"',manifest)[1]
plist=dict(CFBundleDisplayName="单词闯关本机版",CFBundleName='WordQuest',CFBundleDevelopmentRegion="zh_CN",
           CFBundleLocalizations=['zh_CN','en'],CFBundlePackageType="APPL",CFBundleExecutable="WordQuest",
           CFBundleInfoDictionaryVersion="6.0",CFBundleShortVersionString="1.0.0",CFBundleVersion=build_number,
           CFBundleIdentifier="$(PRODUCT_BUNDLE_IDENTIFIER)",LSRequiresIPhoneOS=True,
           UILaunchScreen={},UIRequiresFullScreen=False,UIStatusBarStyle='UIStatusBarStyleDefault',
           UISupportedInterfaceOrientations=["UIInterfaceOrientationPortrait","UIInterfaceOrientationLandscapeLeft","UIInterfaceOrientationLandscapeRight"],
           NSAppTransportSecurity={'NSAllowsLocalNetworking':True},
           NSPhotoLibraryUsageDescription="仅用于选择你要上传的小屋头像。",
           NSPhotoLibraryAddUsageDescription="在你选择保存时，将小屋的明信片存到照片。",
           UIRequiredDeviceCapabilities=['arm64'])
plist['UISupportedInterfaceOrientations~ipad']=plist['UISupportedInterfaceOrientations']+['UIInterfaceOrientationPortraitUpsideDown']
(app/'Info.plist').write_bytes(plistlib.dumps(plist))
from xcode_project import xcode_project
content=xcode_project()
(app/'WordQuest.xcodeproj/project.pbxproj').write_text(content,encoding='utf-8')
def copyweb(z,prefix):
 with zipfile.ZipFile(out/'WordQuest-Web.zip') as web:
  files=web.infolist()
  assert len(files)==len(set(i.filename for i in files))
  media=Path(os.environ['WQ_PROJECT'])/'backend-English/src/pronunciation/media/index.json'
  import json
  expected={'api/pronunciation/'+key+'.mp3' for rows in json.loads(media.read_text('utf8')).values() for key,_,_ in rows}
  clips={i.filename for i in files if i.filename.startswith('api/pronunciation/')}
  if not expected or clips!=expected: raise SystemExit('The web recording list differs from the course catalogue')
  for name in clips:
   if hashlib.sha256(web.read(name)).hexdigest()[:24]!=Path(name).stem: raise SystemExit('Incorrect recording '+name)
  # The app reads packaged recordings via its loopback server. A browser
  # service worker would incorrectly label the local HTTP entry online-only.
  native_entry=(project/'assets'/'index.html').read_bytes()
  if b'/phone-install.js' in native_entry or b'/phone-install.js' not in web.read('index.html'):
   raise SystemExit('Browser and native installation entries are inconsistent')
  for i in files:
   if i.filename in ('phone-worker.js','phone-install.js','app.webmanifest'):continue
   content=native_entry if i.filename=='index.html' else web.read(i)
   z.writestr(prefix+'Web/'+i.filename,content,compress_type=i.compress_type)
with zipfile.ZipFile(out/'WordQuest-Xcode.zip','w',compression=zipfile.ZIP_DEFLATED) as z:
 for p in sorted(app.rglob('*')):
  if p.is_file() and (p.name in {'main.m','LocalFiles.c','LocalFiles.h','Info.plist','project.pbxproj','Contents.json','README.md'} or p.suffix=='.png'):z.write(p,'WordQuest/'+p.relative_to(app).as_posix())
 copyweb(z,'WordQuest/')
for f in out.rglob('*'):
 if f.suffix == '.zip':
  with zipfile.ZipFile(f) as z:assert z.testzip() is None
  print(f.name,f.stat().st_size,hashlib.sha256(f.read_bytes()).hexdigest())
