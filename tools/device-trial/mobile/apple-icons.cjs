// Export the project's existing square avatar at the icon display sizes required by Xcode.
const fs=require('node:fs'),{PNG}=require('pngjs'),{local}=require('../base.cjs');
const folder=local('ios/Assets.xcassets/AppIcon.appiconset/');
fs.mkdirSync(folder,{recursive:true});
const src=PNG.sync.read(fs.readFileSync(local('build/Web/static/illustrations/xiaoyu-avatar-sq.png'))),images=[];
function exportIcon(idiom,size,scale){
 const width=size*scale, icon=new PNG({width,height:width});
 const filename='Icon-'+width+'.png';
 for(let y=0;y<width;y++)for(let x=0;x<width;x++){
  const off=4*(y*width+x),idx=4*(Math.floor((y+.5)*src.height/width)*src.width+Math.floor((x+.5)*src.width/width));
  const a=src.data[idx+3]/255;
  for (const c of [0,1,2])icon.data[off+c]=Math.round(src.data[idx+c]*a+[255,249,239][c]*(1-a));
  icon.data[off+3]=255;
 }
 fs.writeFileSync(folder+filename,PNG.sync.write(icon,{colorType:2}));
 images.push({size:size+'x'+size,idiom,filename,scale:scale+'x'});
}
for(const size of [20,29,40,60])for(const scale of [2,3])exportIcon('iphone',size,scale);
for(const size of [20,29,40,76])for(const scale of [1,2])exportIcon('ipad',size,scale);
exportIcon('ipad',83.5,2);exportIcon('ios-marketing',1024,1);
const info={author:'xcode',version:1};
fs.writeFileSync(folder+'Contents.json',JSON.stringify({images,info},null,2));
fs.writeFileSync(local('ios/Assets.xcassets/Contents.json'),JSON.stringify({info}));
