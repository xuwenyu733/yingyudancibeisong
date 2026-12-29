// Export the project's existing square avatar at the icon display sizes required by Xcode.
const fs=require('node:fs'),{PNG}=require('pngjs'),{local,rooted}=require('../base.cjs');
const folder=local('ios/Assets.xcassets/AppIcon.appiconset/');
fs.mkdirSync(folder,{recursive:true});
const src=PNG.sync.read(fs.readFileSync(rooted('frontend-English/public/illustrations/xiaoyu-avatar.png'))),images=[];
if(src.width!==src.height||src.width<1024)throw Error('A square source icon of 1024 pixels or more is required');
function exportIcon(idiom,size,scale){
 const width=size*scale, icon=new PNG({width,height:width});
 const filename='Icon-'+width+'.png';
 for(let y=0;y<width;y++)for(let x=0;x<width;x++){
      const fromX=x*src.width/width,toX=(x+1)*src.width/width;
    const fromY=y*src.height/width,toY=(y+1)*src.height/width;
    const off=4*(y*width+x),sum=[0,0,0];
    for(let j=Math.floor(fromY);j<Math.ceil(toY);j++)for(let i=Math.floor(fromX);i<Math.ceil(toX);i++){
      const w=(Math.min(i+1,toX)-Math.max(i,fromX))*(Math.min(j+1,toY)-Math.max(j,fromY));
      const idx=4*(j*src.width+i),a=src.data[idx+3]/255;
      for(let c=0;c<3;c++)sum[c]+=w*(src.data[idx+c]*a+[255,249,239][c]*(1-a));
    }
    for(let c=0;c<3;c++)icon.data[off+c]=Math.round(sum[c]/((toX-fromX)*(toY-fromY)));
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
