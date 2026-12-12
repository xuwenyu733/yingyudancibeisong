import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {furnitureSources, COMPACT_ASSET_URLS, DEFAULT_ASSET_URLS} from '../assets.mjs';

function model(url) {
  const bytes=readFileSync(new URL(url));
  assert.equal(bytes.readUInt32LE(8),bytes.length);
  const end=20+bytes.readUInt32LE(12);
  const json=JSON.parse(bytes.subarray(20,end));
  const image=json.bufferViews[json.images[0].bufferView];
  const raw=bytes.subarray(end+8);
  const position=json.accessors[1],view=json.bufferViews[position.bufferView];
  const min=[Infinity,Infinity,Infinity],max=min.map(n=>-n);
  for(let i=0;i<position.count;i++) for(let j=0;j<3;j++){
    const v=raw.readFloatLE(view.byteOffset+i*view.byteStride+j*4);
    min[j]=Math.min(min[j],v);
    max[j]=Math.max(max[j],v);
  }
  return {bytes:bytes.length,faces:json.accessors[0].count/3,min,max,
    image:raw.subarray(image.byteOffset,image.byteOffset+image.byteLength)};
}

for(const id of ['sofa','table','lamp']){
  test(id+' compact furniture preserves texture and measured bounds with fewer triangles',()=>{
    const normal=DEFAULT_ASSET_URLS[id],small=COMPACT_ASSET_URLS[id];
    for(const profile of ['low','auto'])assert.deepEqual(furnitureSources(id,profile),[small,normal]);
    for(const profile of ['balanced','high'])assert.deepEqual(furnitureSources(id,profile),[normal]);
    assert.deepEqual(furnitureSources(id,'auto','custom.glb'),['custom.glb']);
    const source=model(normal),compact=model(small);
    assert.deepEqual(compact.min,source.min);
    assert.deepEqual(compact.max,source.max);
    assert.ok(source.image.equals(compact.image));
    assert.ok(compact.faces<source.faces*.4);
    assert.ok(compact.bytes<source.bytes*.6);
  });
}
