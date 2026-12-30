import os,shutil,secrets,subprocess,zipfile,hashlib,json
from pathlib import Path
root=Path(__file__).resolve().parent.parent
if Path(os.environ.get('WQ_TRIAL_WORK','')).resolve() != root:
  raise SystemExit('Run npm run build in tools/device-trial')
os.chdir(root)
for folder in ['checks','temp','build/generated','build/bin','build/dex','delivery/Android','android/res/drawable-nodpi']:
  Path(folder).mkdir(exist_ok=True, parents=True)
os.environ['TMPDIR']=os.environ['TEMP']=os.environ['TMP']=str(root/'temp')
os.environ['JAVA_TOOL_OPTIONS']='-Djava.io.tmpdir="'+str(root/'temp')+'" -Xmx450m -XX:ActiveProcessorCount=2'
sdk=Path(os.environ['ANDROID_HOME'])
bt=sdk/'build-tools'/'35.0.0'
platform=sdk/'platforms'/'android-35'/'android.jar'
def run(*args,log=None,timeout=None):
  try:
    p=subprocess.run(list(map(str,args)),stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=timeout)
  except subprocess.TimeoutExpired:
    raise SystemExit('Timed out after '+str(timeout)+' seconds: '+str(args[0]))
  s=p.stdout.decode('utf-8',errors='replace')
  if log: (root/'checks'/log).write_text(s,encoding='utf-8')
  if p.returncode: print(s[-1600:]);raise SystemExit('Step failed: '+str(args[0]))
  return s
# Call the signer directly so a timeout stops the JVM, not just its batch wrapper.
def signer(*args,**kw):
  return run('java','-jar',bt/'lib'/'apksigner.jar',*args,timeout=180,**kw)
def tool(cmd,*args,**kw):
  return run(bt/cmd,*args,**kw)
sign=Path(os.environ['WQ_TRIAL_SIGNING_DIR'])
sign.mkdir(parents=True, exist_ok=True, mode=0o700)
key=sign/'test-key.p12'
password=sign/'signing-pass'
if not key.exists():
 if password.exists():raise SystemExit("Missing previously generated key")
 with password.open('x',encoding='ascii') as f: f.write(secrets.token_urlsafe(43))
 run('keytool','-genkeypair','-alias','wordquest-local-demo','-keyalg','RSA','-keysize','3072','-validity','8000','-keystore',key,'-storetype','PKCS12','-storepass:file',password,'-keypass:file',password,'-dname','CN=WordQuest Local Trial, OU=Device Test, O=WordQuest')
print('Local test key ready',flush=True)
if not password.is_file(): raise SystemExit('Missing trial signing file')
shutil.copyfile('assets/static/illustrations/xiaoyu-avatar-sq.png','android/res/drawable-nodpi/quest.png')
tool('aapt2.exe','compile','--dir','android/res','-o','build/values.zip')
tool('aapt2.exe','link','-I',platform,'--manifest','android/AndroidManifest.xml','--java','build/generated','-o','build/compiled.apk','build/values.zip')
run('javac','-source','11','-target','11','-encoding','UTF-8','-cp',platform,'-d','build/bin','android/Entry.java','android/ExportCopy.java','android/Vault.java','android/MediaRange.java','android/PageCycle.java',*list(Path('build/generated').rglob('*.java')))
tool('d8.bat','--release','--min-api','26','--lib',platform,'--output','build/dex',*list(Path('build/bin').rglob('*.class')),log='dex.log')
shutil.copyfile('build/compiled.apk','build/unsigned.apk')
names=set()
with zipfile.ZipFile('build/unsigned.apk','a',compression=zipfile.ZIP_DEFLATED,compresslevel=5) as out:
 out.write('build/dex/classes.dex','classes.dex')
 for recording in sorted(Path('assets/api/pronunciation').glob('*.mp3')):
  name=recording.as_posix()
  out.write(recording,name,compress_type=zipfile.ZIP_STORED)
  names.add(name)
 for f in sorted(f for folder in Path('assets').iterdir() if folder.name!='api' for f in (folder.rglob('*') if folder.is_dir() else [folder])):
  if not f.is_file():continue
  if f.is_symlink():raise SystemExit('Unexpected linked asset')
  p=f.as_posix()
  if p.startswith('assets/assets/') and not (Path('app-src/uniapp-English/dist/build/h5')/p[7:]).is_file():continue
  if p in ['assets/engine.wasm','assets/query.wasm','assets/library.db'] or f.name=='room-assets.json' or f.name.endswith('.map'):continue
  if f.name.startswith('.') or any(x in f.suffix.lower() for x in ('.env','.pem','.p12','.md','.ts','.key','.zip','.db','.sqlite','.jks','.bak','.log')):raise SystemExit("Unexpected input: "+p)
  if p in names:raise SystemExit("Duplicate asset "+p)
  names.add(p)
  method=zipfile.ZIP_STORED if f.suffix.lower() in ('.mp3','.mp4','.jpg','.jpeg','.ogg','.png','.wav','.webp') else zipfile.ZIP_DEFLATED
  out.write(f,p,compress_type=method)
print(len(names),'device assets',flush=True)
tool('zipalign.exe','-p','-f','4','build/unsigned.apk','build/aligned.apk')
out=root/'build/verified.apk'
signer('sign','--ks',key,'--ks-key-alias','wordquest-local-demo','--ks-pass','file:'+str(password),'--v1-signing-enabled','true','--v2-signing-enabled','true','--v3-signing-enabled','true','--v4-signing-enabled','false','--out',out,'build/aligned.apk')
report=signer('verify','--verbose','--print-certs',out,log='signature.log')
print(*[s for s in report.splitlines() if s.startswith('Verified using v')][:3],sep='\n')
tool('zipalign.exe','-c','-p','4',out)
info=tool('aapt2.exe','dump','badging',out,log='badging.log')
print(*[s for s in info.splitlines() if s.startswith(('package:','uses-permission:','sdkVersion','targetSdkVersion','launchable-activity:'))][:7],sep='\n')
with zipfile.ZipFile(out) as apk:
 if apk.testzip() is not None: raise SystemExit('Package integrity check failed')
 words=[x for x in apk.namelist() if x.startswith('assets/api/pronunciation/') and x.endswith('.mp3')]
 index=Path(os.environ['WQ_PROJECT'])/'backend-English/src/pronunciation/media/index.json'
 expected={'assets/api/pronunciation/'+key+'.mp3' for rows in json.loads(index.read_text('utf-8')).values() for key,_,_ in rows}
 if not expected or len(words)!=len(expected) or set(words)!=expected: raise SystemExit('Recording manifest mismatch')
 for n in words:
  if hashlib.sha256(apk.read(n)).hexdigest()[:24]!=Path(n).stem: raise SystemExit('Invalid recording '+n)
 if not all(x in apk.namelist() for x in ['assets/room/on-device.js','assets/offline-study.js','assets/index.html','classes.dex']): raise SystemExit('Missing application assets')
print('Recordings verified',len(words),'size',out.stat().st_size)
digest=hashlib.sha256(out.read_bytes()).hexdigest()
destination=root/'delivery/Android/WordQuest-Android.apk'
if destination.parent.resolve()!=destination.parent or destination.exists(): raise SystemExit('Use an empty test output folder')
out=out.replace(destination)
(out.parent/'SHA256.txt').write_text(digest+'  '+out.name+'\n',encoding='ascii')
print('SHA-256',digest)
