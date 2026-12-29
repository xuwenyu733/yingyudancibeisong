from pathlib import Path
from zipfile import ZipFile,ZIP_DEFLATED,ZIP_STORED
import sys, json, hashlib, re, os, shutil
root=Path(__file__).resolve().parent.parent
d=root/'build'/'Web'
d.mkdir(parents=True,exist_ok=True)
(root/'delivery/iPhone').mkdir(exist_ok=True, parents=True)
# Build the Apple web distribution directly from the independently verified
# platform-neutral asset directory. No Android signing material is required.
assets=root/'assets'
files=[]
def add_file(f):
    if not f.is_file() or f.is_symlink(): raise ValueError('Invalid shared asset')
    name=f.relative_to(assets).as_posix()
    if name in ('engine.wasm','query.wasm','library.db') or f.name=='room-assets.json' or f.suffix.lower()=='.map': return
    if name.startswith('assets/') and not (root/'app-src/uniapp-English/dist/build/h5'/name).is_file(): return
    if f.name.startswith('.') or f.suffix.lower() in ('.ts','.key','.env','.pem','.p12','.md','.zip','.db','.sqlite','.jks','.bak','.log'):
        raise ValueError('Unexpected shared asset '+name)
    if name.startswith('api/') and not re.fullmatch('api/pronunciation/[0-9a-f]{24}[.]mp3',name):
        raise ValueError('Unexpected API asset')
    dest=d/name
    dest.parent.mkdir(parents=True,exist_ok=True)
    shutil.copyfile(f,dest)
    files.append(name)
for f in sorted(assets.rglob('*')):
    if f.is_file():add_file(f)
if not all(f in files for f in ['room/on-device.js','offline-study.js','index.html']): raise ValueError('Incomplete web application')
icon='static/illustrations/xiaoyu-avatar-sq.png'
page=(d/'index.html').read_text('utf-8').replace('<head>',"""<head>
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="单词闯关本机版">
  <meta name="apple-mobile-web-app-status-bar-style" content="default">
  <meta name="theme-color" content="#fff9ef">
  <meta name="referrer" content="no-referrer">
  <link rel="apple-touch-icon" href="/static/illustrations/xiaoyu-avatar-sq.png">
  <link rel="manifest" href="/app.webmanifest">
  <script defer src="/phone-install.js"></script>
""")
(d/'index.html').write_text(page,encoding='utf8')
manifest=dict(id='/index.html',name='单词闯关本机体验',short_name='单词闯关本机版',display='standalone',start_url='/index.html',scope='/',lang='zh-CN',background_color='#fff9ef',theme_color='#fff9ef',icons=[dict(src='/'+icon,sizes='460x460',type='image/png')])
(d/'app.webmanifest').write_text(json.dumps(manifest,ensure_ascii=False),encoding='utf8')
shutil.copyfile(root/'mobile/phone-install.js',d/'phone-install.js')
files+=['app.webmanifest','phone-install.js']
essential=['/'+f for f in files if not f.startswith('api/') and not f.endswith(('.mp3','.ogg','.wav','.mp4'))]
worker=(root/'mobile/phone-worker.js').read_text('utf8')
signature=hashlib.sha256(worker.encode())
for f in files:
    signature.update(f.encode())
    signature.update(hashlib.sha256((d/f).read_bytes()).digest())
identity=signature.hexdigest()[:18]
(d/'phone-worker.js').write_text("const cacheName='wordquest-static-"+identity+"';\nconst essential="+json.dumps(essential)+";\n"+worker,encoding='utf8')
files+=['phone-worker.js']
(root/'build/website-files.json').write_text(json.dumps(files,ensure_ascii=False),encoding='utf8')
with ZipFile(root/'delivery/iPhone/WordQuest-Web.zip','w') as z:
 for p in files:
  z.write(d/p,p,compress_type=ZIP_STORED if p.endswith(('.mp3','.jpg','.png','.webp')) else ZIP_DEFLATED)
print('Portable web archive',len(files),identity)
