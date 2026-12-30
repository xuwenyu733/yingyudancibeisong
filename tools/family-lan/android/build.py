"""Build the separate, network-only family test client with the Windows SDK."""
import hashlib, ipaddress, os, shutil, subprocess, tempfile, zipfile
from pathlib import Path

here = Path(__file__).resolve().parent
root = here.parents[2]
sdk = Path(os.environ['ANDROID_HOME'])
tools = sdk/'build-tools'/'35.0.0'
platform = sdk/'platforms'/'android-35'/'android.jar'
sign = Path(os.environ['WQ_TRIAL_SIGNING_DIR'])
ca = Path(os.environ['WQ_PAIRED_STATE'])/'home-ca.pem'
ip = ipaddress.IPv4Address(os.environ['WQ_GATEWAY_IP'])
if not any(ip in ipaddress.ip_network(cidr) for cidr in ('10.0.0.0/8','172.16.0.0/12','192.168.0.0/16')):
    raise ValueError('Choose the PC LAN IPv4 address.')
port = int(os.environ.get('WQ_GATEWAY_PORT','5944'))
if not 1024 < port < 65536:
    raise ValueError('Invalid local port')
out = Path(os.environ['WQ_PAIRED_OUTPUT']).resolve()
out.mkdir(parents=True, exist_ok=True)
apk = out/'WordQuest-family-lan-5.apk'
if apk.exists():
    raise SystemExit('Choose a fresh output directory to preserve the previous APK.')
if not ca.read_text('ascii').startswith('-----BEGIN CERTIFICATE-----') or 'PRIVATE' in ca.read_text('ascii'):
    raise ValueError('Expected the public pairing certificate.')
if not (sign/'test-key.p12').is_file() or not (sign/'signing-pass').is_file():
    raise SystemExit('Local test signing identity required. No new key generated.')

def run(*args):
    result = subprocess.run([str(s) for s in args],stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=180)
    text = result.stdout.decode('utf-8',errors='replace')
    if result.returncode:
        raise SystemExit(text[-1500:])
    return text

with tempfile.TemporaryDirectory(dir=out) as work:
    base=Path(work)
    for sub in ['res/drawable-nodpi','res/xml','res/raw','res/values','classes','dex','generated']:
        (base/sub).mkdir(parents=True)
    shutil.copyfile(ca,base/'res/raw/family_ca.pem')
    shutil.copyfile(here/'family_network.xml',base/'res/xml/family_network.xml')
    shutil.copyfile(root/'tools/device-trial/android/res/values/styles.xml',base/'res/values/styles.xml')
    shutil.copyfile(root/'uniapp-English/src/static/illustrations/xiaoyu-avatar-sq.png',base/'res/drawable-nodpi/quest.png')
    (base/'Host.java').write_text('package cn.wordquest.trial.connected; final class Host { static final String DEFAULT_IP="'+str(ip)+'"; static final int PORT='+str(port)+'; }\n','ascii')
    run(tools/'aapt2.exe','compile','--dir',base/'res','-o',base/'resources.zip')
    run(tools/'aapt2.exe','link','-I',platform,'--manifest',here/'AndroidManifest.xml','--java',base/'generated','-o',base/'unsigned.apk',base/'resources.zip')
    run('javac','-source','11','-target','11','-encoding','UTF-8','-cp',platform,'-d',base/'classes',here/'Entry.java',root/'tools/device-trial/android/ExportCopy.java',base/'Host.java',*list((base/'generated').rglob('*.java')))
    run('java','-cp',tools/'lib/d8.jar','com.android.tools.r8.D8','--release','--min-api','26','--lib',platform,'--output',base/'dex',*list((base/'classes').rglob('*.class')))
    with zipfile.ZipFile(base/'unsigned.apk','a') as z:
        z.write(base/'dex/classes.dex','classes.dex')
    run(tools/'zipalign.exe','-p','-f','4',base/'unsigned.apk',base/'aligned.apk')
    signer=['java','-jar',tools/'lib/apksigner.jar']
    run(*signer,'sign','--ks',sign/'test-key.p12','--ks-key-alias','wordquest-local-demo','--ks-pass','file:'+str(sign/'signing-pass'),
        '--v4-signing-enabled','false','--out',base/'signed.apk',base/'aligned.apk')
    report=run(*signer,'verify','--verbose','--print-certs',base/'signed.apk')
    badging=run(tools/'aapt2.exe','dump','badging',base/'signed.apk')
    assert "package: name='cn.wordquest.trial.connected'" in badging
    assert "android.permission.INTERNET" in badging
    run(tools/'zipalign.exe','-c','-p','4',base/'signed.apk')
    with zipfile.ZipFile(base/'signed.apk') as z:
        assert z.testzip() is None
        assert z.read('res/raw/family_ca.pem')==ca.read_bytes()
        assert not any(n.endswith(('.key','.p12','.db','.jks','.env')) for n in z.namelist())
    (out/'verification.txt').write_text(report+'\n'+badging,encoding='utf-8')
    shutil.copyfile(base/'signed.apk',apk)
digest=hashlib.sha256(apk.read_bytes()).hexdigest()
(out/'SHA256.txt').write_text(digest+'  '+apk.name+'\n',encoding='ascii')
print('Verified',apk.name,apk.stat().st_size,'bytes',digest)
