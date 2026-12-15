"""Generate the shared project structure for the offline and family builds."""
import re


def xcode_project(connected=False):
    prefix='ACAE0000000000000000'
    def code(n):return prefix+str(n).zfill(4)
    records={}
    def tag(n,category,text):records[code(n)]='{isa = '+category+'; '+text+' };'
    def many(items):return '('+''.join(code(n)+', ' for n in items)+')'
    refs=[('main.m','sourcecode.c.objc'),('LocalFiles.c','sourcecode.c.c'),('LocalFiles.h','sourcecode.c.h'),('Web','folder'),('Info.plist','text.plist.xml'),('Assets.xcassets','folder.assetcatalog')]
    if connected:
     refs[0:4]=[('FamilyApp.swift','sourcecode.swift'),None,None,('Family.cer','file')]
    for i,ref in enumerate(refs):
     if ref is None:continue
     name,kind=ref
     tag(10+i,'PBXFileReference',f'lastKnownFileType = {kind}; path = "{name}"; sourceTree = "<group>";')
    for i,name in enumerate(['UIKit','Foundation','WebKit']):
     tag(16+i,'PBXFileReference',f'lastKnownFileType = wrapper.framework; name = {name}.framework; path = System/Library/Frameworks/{name}.framework; sourceTree = SDKROOT;')
    tag(19,'PBXFileReference','explicitFileType = wrapper.application; includeInIndex = 0; path = WordQuest.app; sourceTree = BUILT_PRODUCTS_DIR;')
    for i in [10,11,13,15,16,17,18]:
     if connected and i==11:continue
     tag(10+i,'PBXBuildFile','fileRef = '+code(i)+';')
    tag(3,'PBXGroup','children = '+many([10,13,14,15,4,5] if connected else [10,11,12,13,14,15,4,5])+'; sourceTree = "<group>";')
    tag(4,'PBXGroup','children = '+many([16,17,18])+'; name = Frameworks; sourceTree = "<group>";')
    tag(5,'PBXGroup','children = '+many([19])+'; name = Products; sourceTree = "<group>";')
    for i,kind,items in [(30,'Sources',[20] if connected else [20,21]),(31,'Resources',[23,25]),(32,'Frameworks',[26,27,28])]:
     tag(i,'PBX'+kind+'BuildPhase','buildActionMask = 2147483647; files = '+many(items)+'; runOnlyForDeploymentPostprocessing = 0;')
    tag(2,'PBXNativeTarget','buildConfigurationList = '+code(41)+'; buildPhases = '+many([30,32,31])+'; buildRules = (); dependencies = (); name = WordQuest; productName = WordQuest; productReference = '+code(19)+'; productType = "com.apple.product-type.application";')
    tag(1,'PBXProject','attributes = { LastUpgradeCheck = 1600; }; buildConfigurationList = '+code(40)+'; compatibilityVersion = "Xcode 14.0"; developmentRegion = "zh-Hans"; hasScannedForEncodings = 0; knownRegions = ("zh-Hans",en,Base,); mainGroup = '+code(3)+'; productRefGroup = '+code(5)+'; projectDirPath = ""; projectRoot = ""; targets = '+many([2])+';')
    for i,ids in [(40,[42,43]),(41,[44,45])]:
     tag(i,'XCConfigurationList','buildConfigurations = '+many(ids)+'; defaultConfigurationIsVisible = 0; defaultConfigurationName = Release;')
    for i,kind in [(42,'Debug'),(43,'Release'),(44,'Debug'),(45,'Release')]:
     cfg='CLANG_ENABLE_MODULES = YES; CLANG_ENABLE_OBJC_ARC = YES; GCC_C_LANGUAGE_STANDARD = gnu17; IPHONEOS_DEPLOYMENT_TARGET = 16.4; SDKROOT = iphoneos;'
     if i>=44:cfg+=' PRODUCT_BUNDLE_IDENTIFIER = cn.wordquest.trial.offline; PRODUCT_NAME = WordQuest; ASSETCATALOG_COMPILER_APPICON_NAME = AppIcon; CODE_SIGN_STYLE = Automatic; TARGETED_DEVICE_FAMILY = "1,2"; INFOPLIST_FILE = Info.plist; GENERATE_INFOPLIST_FILE = NO; SUPPORTS_MACCATALYST = NO;'
     if connected:
      cfg=cfg.replace('cn.wordquest.trial.offline','cn.wordquest.trial.connected')+' SWIFT_VERSION = 5.0;'
     tag(i,'XCBuildConfiguration','buildSettings = { '+cfg+' }; name = '+kind+';')
    content='// !$*UTF8*$!\n{\n\tarchiveVersion = 1;\n\tclasses = {};\n\tobjectVersion = 56;\n\tobjects = {\n'
    def comment(k):
     n=int(k[-4:])
     if n==1:return 'Project object'
     if n==2:return 'WordQuest'
     if n==3:return 'Main'
     if n==4:return 'Frameworks'
     if n==5:return 'Products'
     if 10<=n<=15:return refs[n-10][0]
     if 16<=n<=18:return ['UIKit.framework','Foundation.framework','WebKit.framework'][n-16]
     if n==19:return 'WordQuest.app'
     if 20<=n<=28:return comment(code(n-10))+' in '+('Sources' if n in [20,21] else 'Resources' if n in [23,25] else 'Frameworks')
     if 30<=n<=32:return ['Sources','Resources','Frameworks'][n-30]
     if n in (40,41):return 'Build configuration list for WordQuest'
     return 'Debug' if n%2==0 else 'Release'
    def annotated(s):return re.sub(r'\bACAE[0-9]{20}\b',lambda m:m.group(0)+' /* '+comment(m.group(0))+' */',s)
    sections={}
    for k,v in records.items():sections.setdefault(v.split(' = ')[1].split(';')[0],[]).append(annotated('\t\t'+k+' = '+v+'\n'))
    for group,rows in sorted(sections.items()):content+='/* Begin '+group+' section */\n'+''.join(rows)+'/* End '+group+' section */\n'
    content+='\t};\n\trootObject = '+code(1)+';\n}\n'
    return content
