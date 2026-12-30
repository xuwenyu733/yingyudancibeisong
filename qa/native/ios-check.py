"""Build and exercise disposable simulator copies of both unsigned Xcode exports."""
import argparse
import json
import os
from pathlib import Path
import platform
import plistlib
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import uuid
import xml.etree.ElementTree as XML
import zipfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
IOS = ROOT / 'tools' / 'device-trial' / 'mobile'
sys.dont_write_bytecode = True
sys.path.insert(0, str(IOS))
from xcode_project import xcode_project


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def run(*args, env=None, output=False):
    result = subprocess.run([str(x) for x in args], check=True, cwd=ROOT, env=env, timeout=840,
                            stdout=subprocess.PIPE if output else None, text=True, encoding='utf-8')
    return result.stdout.strip() if output else ''


def unpack(archive, destination, paired):
    with zipfile.ZipFile(archive) as z:
        require(z.testzip() is None, 'Unreadable Xcode archive')
        names = z.namelist()
        require(len(names) == len(set(names)), 'Duplicate resources')
        require(all(n.startswith('WordQuest/') and '\\' not in n and '..' not in Path(n).parts for n in names),
                'Unexpected archive path')
        require(not any(n.endswith(('.key', '.p12', '.jks', '.env', '.db')) for n in names), 'Private resource')
        z.extractall(destination)
    project = destination / 'WordQuest'
    info = plistlib.loads((project/'Info.plist').read_bytes())
    expected = 'cn.wordquest.trial.'+('connected' if paired else 'offline')
    require(not info['UIRequiresFullScreen'] and len(set(info['UISupportedInterfaceOrientations~ipad'])) == 4,
            'iPad multitasking is not enabled')
    require('联机' in info['CFBundleDisplayName'] if paired else '本机' in info['CFBundleDisplayName'],
            'The edition must be clear on the home screen')
    pbx = project/'WordQuest.xcodeproj/project.pbxproj'
    require(pbx.read_text('utf-8') == xcode_project(connected=paired) and expected in pbx.read_text('utf-8'),
            'Archive not from current generator')
    require((project/'Family.cer').exists() == paired, 'Wrong family certificate scope')
    if not paired:
        require((project/'Web/index.html').exists() and (project/'Web/room/index.html').exists(),
                'Missing offline web entry')
        require('/phone-install.js' not in (project/'Web/index.html').read_text('utf-8')
                and not (project/'Web/phone-worker.js').exists(), 'Browser installer leaked into the native app')
        require((project/'Web/offline-study.js').stat().st_size > 1000, 'Missing offline data engine')
    icons = project/'Assets.xcassets/AppIcon.appiconset'
    images = json.loads((icons/'Contents.json').read_text('utf-8'))['images']
    require(len(images) == 18, 'Unexpected icon entry count')
    for entry in images:
        width = int(float(entry['size'].split('x')[0])*int(entry['scale'].rstrip('x')))
        header = (icons/entry['filename']).read_bytes()[:26]
        require(header[:8] == b'\x89PNG\r\n\x1a\n' and struct.unpack('>II', header[16:24]) == (width, width)
                and header[25] == 2, 'Icon must be RGB without transparency')
    print('Verified', expected, info['CFBundleVersion'], len(images), 'icon slots', flush=True)
    return project


def add_ui_target(project):
    # The application sources and shipped projects stay unchanged. Add an
    # XCTest bundle and shared scheme only inside the temporary test copy.
    folder = project/'WordQuest.xcodeproj'
    pbx = folder/'project.pbxproj'
    source = pbx.read_text('utf-8')
    key = lambda n: 'ACAE' + str(n).zfill(20)
    target = 'B10000000000000000000001'
    file = 'B10000000000000000000002'
    product = 'B10000000000000000000003'
    build = 'B10000000000000000000004'
    sources = 'B10000000000000000000005'
    configs = 'B10000000000000000000006'
    debug = 'B10000000000000000000007'
    release = 'B10000000000000000000008'
    proxy = 'B10000000000000000000009'
    dependency = 'B10000000000000000000010'
    frameworks = 'B10000000000000000000011'
    resources = 'B10000000000000000000012'
    records = [
        f'{file} = {{isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = RoomUITests.swift; sourceTree = "<group>"; }};',
        f'{product} = {{isa = PBXFileReference; explicitFileType = wrapper.cfbundle; path = RoomUITests.xctest; sourceTree = BUILT_PRODUCTS_DIR; }};',
        f'{build} = {{isa = PBXBuildFile; fileRef = {file}; }};',
        f'{sources} = {{isa = PBXSourcesBuildPhase; buildActionMask = 2147483647; files = ({build},); runOnlyForDeploymentPostprocessing = 0; }};',
        f'{frameworks} = {{isa = PBXFrameworksBuildPhase; buildActionMask = 2147483647; files = (); runOnlyForDeploymentPostprocessing = 0; }};',
        f'{resources} = {{isa = PBXResourcesBuildPhase; buildActionMask = 2147483647; files = (); runOnlyForDeploymentPostprocessing = 0; }};',
        f'{configs} = {{isa = XCConfigurationList; buildConfigurations = ({debug}, {release},); defaultConfigurationIsVisible = 0; defaultConfigurationName = Release; }};',
        f'{proxy} = {{isa = PBXContainerItemProxy; containerPortal = {key(1)}; proxyType = 1; remoteGlobalIDString = {key(2)}; remoteInfo = WordQuest; }};',
        f'{dependency} = {{isa = PBXTargetDependency; target = {key(2)}; targetProxy = {proxy}; }};',
        f'{target} = {{isa = PBXNativeTarget; buildConfigurationList = {configs}; buildPhases = ({sources},{frameworks},{resources},); buildRules = (); dependencies = ({dependency},); name = RoomUITests; productName = RoomUITests; productReference = {product}; productType = "com.apple.product-type.bundle.ui-testing"; }};',
    ]
    for identifier, name in [(debug, 'Debug'), (release, 'Release')]:
        records.append(f'{identifier} = {{isa = XCBuildConfiguration; buildSettings = {{ GENERATE_INFOPLIST_FILE = YES; PRODUCT_BUNDLE_IDENTIFIER = cn.wordquest.trial.qa; PRODUCT_NAME = RoomUITests; TEST_TARGET_NAME = WordQuest; SWIFT_VERSION = 5.0; ENABLE_TESTING_SEARCH_PATHS = YES; TARGETED_DEVICE_FAMILY = "1,2"; }}; name = {name}; }};')
    for marker, extra in [
        ('targets = (', target),
        (key(3)+' /* Main */ = {isa = PBXGroup; children = (', file),
        (key(5)+' /* Products */ = {isa = PBXGroup; children = (', product),
    ]:
        require(source.count(marker)==1, 'Xcode structure changed '+marker)
        source = source.replace(marker, marker+extra+', ')
    source = source.replace('objects = {', 'objects = {\n\t\t'+'\n\t\t'.join(records))
    pbx.write_text(source, encoding='utf-8')
    shutil.copy2(HERE/'RoomUITests.swift',project/'RoomUITests.swift')
    scheme=folder/'xcshareddata/xcschemes/RoomQA.xcscheme'
    scheme.parent.mkdir(parents=True,exist_ok=True)

    def ref(identifier,product_name,name):
        return f'<BuildableReference BuildableIdentifier="primary" BlueprintIdentifier="{identifier}" BuildableName="{product_name}" BlueprintName="{name}" ReferencedContainer="container:WordQuest.xcodeproj"/>'
    application=ref(key(2),'WordQuest.app','WordQuest')
    tests=ref(target,'RoomUITests.xctest','RoomUITests')
    xml=f'''<?xml version="1.0" encoding="UTF-8"?>
<Scheme LastUpgradeVersion="1600" version="1.7">
 <BuildAction parallelizeBuildables="YES" buildImplicitDependencies="YES">
  <BuildActionEntries>
   <BuildActionEntry buildForTesting="YES" buildForRunning="YES" buildForProfiling="NO" buildForArchiving="NO" buildForAnalyzing="NO">{application}</BuildActionEntry>
   <BuildActionEntry buildForTesting="YES" buildForRunning="NO" buildForProfiling="NO" buildForArchiving="NO" buildForAnalyzing="NO">{tests}</BuildActionEntry>
  </BuildActionEntries>
 </BuildAction>
 <TestAction buildConfiguration="Debug" selectedDebuggerIdentifier="Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier="Xcode.DebuggerFoundation.Launcher.LLDB" shouldUseLaunchSchemeArgsEnv="YES">
  <Testables><TestableReference skipped="NO" parallelizable="NO">{tests}</TestableReference></Testables>
  <MacroExpansion>{application}</MacroExpansion>
 </TestAction>
 <LaunchAction buildConfiguration="Debug"><BuildableProductRunnable runnableDebuggingMode="0">{application}</BuildableProductRunnable></LaunchAction>
</Scheme>
'''
    XML.fromstring(xml)
    scheme.write_text(xml,encoding='utf-8')

def available_devices(only=None):
    types=json.loads(run('xcrun','simctl','list','devicetypes','--json',output=True))['devicetypes']
    runtimes=json.loads(run('xcrun','simctl','list','runtimes','--json',output=True))['runtimes']
    sdk=run('xcrun','--sdk','iphonesimulator','--show-sdk-version',output=True)
    ios=[r for r in runtimes if r['isAvailable'] and r['identifier'].endswith('iOS-'+sdk.replace('.','-'))]
    require(ios,'Install the iOS Simulator runtime for this Xcode SDK: '+sdk)
    runtime=ios[0]
    names={d['name']:d['identifier'] for d in types}
    for kind, choices in [('Phone',['iPhone 16','iPhone 15','iPhone 14']),
                          ('Tablet',['iPad (10th generation)','iPad Air 11-inch (M2)','iPad mini (6th generation)'])]:
        if only and kind != only:
            continue
        selected=next((names[x] for x in choices if x in names),None)
        require(selected,'Missing simulator '+kind)
        yield kind,selected,runtime['identifier']


def interrupted_share(device):
    # Only run on the newly-created simulator after installing the local app.
    bundle='cn.wordquest.trial.offline'
    home=Path(run('xcrun','simctl','get_app_container',device,bundle,'data',output=True)).resolve()
    require(home.is_dir() and device.lower() in str(home).lower(),'Unexpected simulator data directory')
    tmp=home/'tmp'
    tmp.mkdir(exist_ok=True)
    require(tmp.resolve().parent==home,'Unexpected temporary directory')
    marker=str(uuid.uuid4()).upper()
    stale=[tmp/f'WordQuest-{name}-{marker}.json' for name in ('room','study')]
    keep=tmp/f'WordQuest-notes-{marker}.json'
    for f in [*stale,keep]:
        with f.open('xb') as handle:handle.write(b'fixture-only')
    return stale,keep


def check_simulators(stage,offline,paired,only=None):
    require(platform.system()=='Darwin','Simulator checks need macOS and Xcode.')
    run('xcodebuild','-version')
    # The local-only app remains a separate bundle. No development team,
    # Apple ID or device provisioning profile is needed for these simulators.
    out=stage/'products'
    run('xcodebuild','-quiet','-project',offline/'WordQuest.xcodeproj','-target','WordQuest',
        '-configuration','Debug','-sdk','iphonesimulator','ARCHS='+platform.machine(),
        'SYMROOT='+str(stage/'build'), 'OBJROOT='+str(stage/'obj'),'CONFIGURATION_BUILD_DIR='+str(out),
        'CODE_SIGN_IDENTITY=-','build')
    for kind,model,runtime in available_devices(only):
        device=run('xcrun','simctl','create','WordQuestQA-'+kind,model,runtime,output=True)
        require(re.fullmatch('[A-Fa-f0-9-]{36}',device),'No simulator created')
        print('Testing',kind,model,runtime,flush=True)
        try:
            run('xcrun','simctl','bootstatus',device,'-b')
            print(kind+': installing the offline edition',flush=True)
            run('xcrun','simctl','install',device,out/'WordQuest.app')
            stale,keep=interrupted_share(device)
            print(kind+': starting the UI tests',flush=True)
            run('xcodebuild','-quiet','-project',paired/'WordQuest.xcodeproj','-scheme','RoomQA',
                '-destination','platform=iOS Simulator,id='+device,'-derivedDataPath',stage/'DerivedData',
                '-parallel-testing-enabled','NO','-configuration','Debug','-resultBundlePath',stage/(kind+'.xcresult'),
                'CODE_SIGN_IDENTITY=-','test')
            require(all(not f.exists() for f in stale),'Interrupted share left a temporary copy')
            require(keep.read_bytes()==b'fixture-only','An unrelated document was removed')
            print('PASS '+kind+': interrupted share cleanup and unrelated file retention',flush=True)
            print('PASS '+kind+': offline entry, creation form, family address, dynamic type and return',flush=True)
        finally:
            # Expose only test failures, never upload the staging folder or
            # temporary certificate material. The simulator has no user data.
            result = stage / (kind + '.xcresult')
            if result.exists() and sys.exc_info()[0] is not None:
                subprocess.run(['xcrun','xcresulttool','get','test-results','summary','--path',result],
                               check=False,timeout=60)
            subprocess.run(['xcrun','simctl','shutdown',device],check=False)
            run('xcrun','simctl','delete',device)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('offline',type=Path,help='trial-*/delivery/iPhone/WordQuest-Xcode.zip')
    parser.add_argument('--paired',type=Path,help='optional previously generated family test archive')
    parser.add_argument('--simulate',action='store_true')
    parser.add_argument('--device',choices=['Phone','Tablet'],help='Run just this simulator family. By default run both.')
    opts=parser.parse_args()
    if opts.device and not opts.simulate:
        parser.error('--device requires --simulate')
    with tempfile.TemporaryDirectory(prefix='wordquest-apple-') as folder:
        stage=Path(folder)
        offline=unpack(opts.offline,stage/'local',False)
        family=opts.paired
        if family is None:
            run('openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=WordQuest Simulator Only',
                '-keyout',stage/'discard.key','-out',stage/'home-ca.pem')
            env={**os.environ,'WQ_GATEWAY_IP':'192.168.10.100','WQ_GATEWAY_PORT':'5944',
                 'WQ_PAIRED_STATE':str(stage),'WQ_PAIRED_OUTPUT':str(stage),
                 'WQ_APP_ICONS':str(offline/'Assets.xcassets')}
            run(sys.executable,'tools/family-lan/ios/build.py',env=env)
            family=stage/'WordQuest-family-iOS-Xcode.zip'
        paired=unpack(family,stage/'paired',True)
        require((offline/'Info.plist').read_bytes()!=(paired/'Info.plist').read_bytes(),'Bundle collision')
        add_ui_target(paired)
        print('PASS offline and linked resource checks',flush=True)
        if opts.simulate:check_simulators(stage,offline,paired,opts.device)


if __name__=='__main__':
    main()
