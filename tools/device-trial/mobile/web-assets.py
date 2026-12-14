from pathlib import Path
from zipfile import ZipFile,ZIP_DEFLATED,ZIP_STORED
import sys, json, hashlib, re, os, shutil
root=Path(__file__).resolve().parent.parent
d=root/'build'/'Web'
d.mkdir(parents=True,exist_ok=True)
(root/'delivery/iPhone').mkdir(exist_ok=True, parents=True)
apk=root/'delivery/Android/WordQuest-Android.apk'
files=[]
with ZipFile(apk) as z:
 for f in z.infolist():
  if not f.filename.startswith('assets/'):continue
  p=f.filename[7:]
  if '..' in p or '\\' in p or ':' in p or p.startswith('/'): raise ValueError('bad package entry')
  dest=d/p
  if not dest.is_file() or not p.startswith('api/pronunciation/') or dest.stat().st_size!=f.file_size:
   dest.parent.mkdir(parents=True,exist_ok=True)
   dest.write_bytes(z.read(f))
  files.append(p)
print('Package exported:',len(files),flush=True)
identity=hashlib.sha256(apk.read_bytes()).hexdigest()[:12]
icon='static/illustrations/xiaoyu-avatar-sq.png'
page=(d/'index.html').read_text('utf-8').replace('<head>',"""<head>
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="单词闯关">
  <meta name="apple-mobile-web-app-status-bar-style" content="default">
  <meta name="theme-color" content="#fff9ef">
  <meta name="referrer" content="no-referrer">
  <link rel="apple-touch-icon" href="/static/illustrations/xiaoyu-avatar-sq.png">
  <link rel="manifest" href="/app.webmanifest">
  <script defer src="/phone-install.js"></script>
""")
(d/'index.html').write_text(page,encoding='utf8')
manifest=dict(id='/index.html',name='单词闯关',short_name='单词闯关',display='standalone',start_url='/index.html',scope='/',lang='zh-CN',background_color='#fff9ef',theme_color='#fff9ef',icons=[dict(src='/'+icon,sizes='460x460',type='image/png')])
(d/'app.webmanifest').write_text(json.dumps(manifest,ensure_ascii=False),encoding='utf8')
(d/'phone-install.js').write_text("""// When served as an HTTPS web app, keep opened pages and media for subsequent use.
if('serviceWorker' in navigator && location.protocol==='https:'){
  navigator.serviceWorker.register('/phone-worker.js').catch(()=>{});
}""",encoding='utf8')
(d/'phone-worker.js').write_text("""const cacheName='wordquest-static-"""+identity+"""';
self.addEventListener('install',evt=>{evt.waitUntil(caches.open(cacheName).then(c=>c.addAll(['/index.html','/app.webmanifest','/offline-study.js','/phone-install.js'])))});
self.addEventListener('activate',evt=>evt.waitUntil((async()=>{await self.clients.claim();for(const key of await caches.keys())if(key.startsWith('wordquest-static-')&&key!==cacheName)await caches.delete(key)})()));
self.addEventListener('fetch',evt=>{
 let url=new URL(evt.request.url);
 if(evt.request.method!=='GET'||url.origin!==location.origin||evt.request.headers.has('range')||!/^\\/(?:assets\\/|static\\/|room\\/|api\\/pronunciation\\/|index\\.html$|app\\.webmanifest$|offline-study\\.js$|phone-install\\.js$)/.test(url.pathname))return;
 evt.respondWith((async()=>{const c=await caches.open(cacheName),hit=await c.match(evt.request);if(hit)return hit;
 const res=await fetch(evt.request);if(res.ok&&res.status===200)try{await c.put(evt.request,res.clone())}catch{} return res})());
});""",encoding='utf8')
files+=['app.webmanifest','phone-install.js','phone-worker.js']
(root/'build/website-files.json').write_text(json.dumps(files,ensure_ascii=False),encoding='utf8')
with ZipFile(root/'delivery/iPhone/WordQuest-Web.zip','w') as z:
 for p in files:
  z.write(d/p,p,compress_type=ZIP_STORED if p.endswith(('.mp3','.jpg','.png','.webp')) else ZIP_DEFLATED)
print('Portable web archive',len(files),identity)