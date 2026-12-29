"""Create an unsigned, separate family client for Xcode on macOS.

Input is the *public* root certificate and artwork from the original offline
package. Neither the offline app, a device credential nor a private key is
copied. Signing is intentionally left to an Apple development team.
"""
import hashlib
import ipaddress
import os
from pathlib import Path
import plistlib
import re
import ssl
import sys
import zipfile

here = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(here.parents[1] / 'device-trial/mobile'))
from xcode_project import xcode_project

ip = ipaddress.IPv4Address(os.environ['WQ_GATEWAY_IP'])
if not any(ip in ipaddress.ip_network(block) for block in ('10.0.0.0/8','172.16.0.0/12','192.168.0.0/16')):
    raise ValueError('A private IPv4 address is required.')
port = int(os.environ.get('WQ_GATEWAY_PORT','5944'))
if not 1024 < port < 65536:
    raise ValueError('Invalid port.')
pem = (Path(os.environ['WQ_PAIRED_STATE'])/'home-ca.pem').read_text('ascii')
if not re.fullmatch(r'-----BEGIN CERTIFICATE-----\s+[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----\s*',pem):
    raise ValueError('Only a public CA certificate is accepted.')
public = ssl.PEM_cert_to_DER_cert(pem)
assets = Path(os.environ['WQ_APP_ICONS']).resolve()
if assets.name != 'Assets.xcassets' or not (assets/'AppIcon.appiconset'/'Contents.json').is_file():
    raise ValueError('Choose the app icon catalog of a local trial build.')
output = Path(os.environ['WQ_PAIRED_OUTPUT']).resolve()
output.mkdir(parents=True, exist_ok=True)
archive = output/'WordQuest-family-iOS-Xcode.zip'

plist = dict(
    CFBundleDisplayName='单词闯关联机版', CFBundleName='WordQuest',
    CFBundleDevelopmentRegion='zh_CN', CFBundleLocalizations=['zh_CN','en'],
    CFBundlePackageType='APPL', CFBundleExecutable='WordQuest',
    CFBundleInfoDictionaryVersion='6.0', CFBundleShortVersionString='1.1.0',
    CFBundleVersion='11004', CFBundleIdentifier='$(PRODUCT_BUNDLE_IDENTIFIER)',
    LSRequiresIPhoneOS=True, UILaunchScreen={}, UIRequiresFullScreen=False,
    UISupportedInterfaceOrientations=['UIInterfaceOrientationPortrait',
        'UIInterfaceOrientationLandscapeLeft','UIInterfaceOrientationLandscapeRight'],
    UIRequiredDeviceCapabilities=['arm64'], WQHost=str(ip), WQPort=port,
    NSLocalNetworkUsageDescription='连接家里的学习电脑，在家长配对后同步孩子的学习记录和小屋。',
    NSPhotoLibraryUsageDescription='仅用于选择你要上传的头像。',
    NSPhotoLibraryAddUsageDescription='仅在你选择保存时，将小屋作品保存到相册。',
    NSAppTransportSecurity={'NSAllowsLocalNetworking':True},
)

# iPad can coexist with other apps; the embedded page keeps learning vertical.
plist['UISupportedInterfaceOrientations~ipad']=plist['UISupportedInterfaceOrientations']+['UIInterfaceOrientationPortraitUpsideDown']
with zipfile.ZipFile(archive,'x',compression=zipfile.ZIP_DEFLATED) as z:
    for f in sorted(assets.rglob('*')):
        if f.is_file() and (f.name=='Contents.json' or re.fullmatch(r'Icon-\d+\.png', f.name)):
            z.write(f,'WordQuest/'+f.relative_to(assets.parent).as_posix())
    z.writestr('WordQuest/WordQuest.xcodeproj/project.pbxproj', xcode_project(connected=True))
    z.writestr('WordQuest/Family.cer', public)
    z.writestr('WordQuest/Info.plist', plistlib.dumps(plist))
    for name in ['FamilyApp.swift','README.md']:
        z.write(here/name,'WordQuest/'+name)

with zipfile.ZipFile(archive) as z:
    assert z.testzip() is None
    refs = z.read('WordQuest/WordQuest.xcodeproj/project.pbxproj').decode('utf8')
    assert 'FamilyApp.swift in Sources' in refs and 'Family.cer in Resources' in refs
    assert 'LocalFiles' not in refs and 'trial.offline' not in refs
    assert refs.count('SWIFT_VERSION = 5.0') == 4
    assert not any('PRIVATE KEY' in z.read(name).decode('latin1') for name in z.namelist())
    assert z.read('WordQuest/Family.cer') == public
    assert plistlib.loads(z.read('WordQuest/Info.plist')) == plist
print('Unsigned Xcode project only:', archive.name, archive.stat().st_size, hashlib.sha256(archive.read_bytes()).hexdigest())
