// Rebuild the optional compact variants from the originals (meshoptimizer 0.25.0).
// Only the index and vertex buffers change. Preserve extrema, texture, node
// transforms and material bytes. No decoder is needed in a browser or App.
import { MeshoptSimplifier as simplify } from 'meshoptimizer'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const assets = 'pet-house/source-connected/assets'
const output = join(assets, 'compact')
const align = n => (n + 3) & ~3
const word = n => {const b = Buffer.alloc(4); b.writeUInt32LE(n); return b}
const chunk = (name, raw) => Buffer.concat([word(align(raw.length)), Buffer.from(name), raw, Buffer.alloc(align(raw.length)-raw.length,name==='JSON'?32:0)])
await simplify.ready
mkdirSync(output,{recursive:true})
for (const id of ['sofa','lamp','table']) {
  const source = readFileSync(join(assets, 'optimized',id+'.glb'))
  const end = 20+source.readUInt32LE(12)
  const j = JSON.parse(source.subarray(20,end))
  const data = source.subarray(end+8)
  const [tex, indexView, vertexView] = j.bufferViews
  const [indexes,positions,normals,uv] = j.accessors
  assert.deepEqual(j.accessors.map(a=>[a.bufferView,a.byteOffset,a.componentType]),[[1,0,5123],[2,0,5126],[2,12,5126],[2,24,5126]])
  assert.equal(vertexView.byteStride,32)
  const image = data.subarray(tex.byteOffset,tex.byteOffset+tex.byteLength)
  const sourceIndex = new Uint32Array(new Uint16Array(data.buffer,data.byteOffset+indexView.byteOffset,indexes.count))
  const vertices=new Float32Array(data.buffer,data.byteOffset+vertexView.byteOffset,positions.count*8)
  const attrib=new Float32Array(positions.count*5)
  const locked=new Uint8Array(positions.count)
  for(let i=0;i<positions.count;i++) attrib.set(vertices.subarray(i*8+3,i*8+8),i*5)
  for (const bound of [positions.min,positions.max]) for(let axis=0;axis<3;axis++) {
    const i=vertices.findIndex((v,k)=>k%8===axis && Math.abs(v-bound[axis])<1e-7)
    assert(i>=0)
    locked[Math.floor(i/8)]=1
  }
  const target = id==='sofa'?7500:id==='table'?3250:2800
  const [result,error] = simplify.simplifyWithAttributes(sourceIndex,vertices,8,attrib,5,[.003,.003,.003,.1,.1],locked,3*target,0.003)
  assert(error<=.003 && result.length<sourceIndex.length && result.length%3===0)
  const remap=new Map(), destination=new Float32Array(vertices.length), values=new Uint16Array(result.length)
  for (const [i,index] of result.entries()) {
    if(!remap.has(index)) {
      destination.set(vertices.subarray(index*8,index*8+8),remap.size*8)
      remap.set(index,remap.size)
    }
    values[i]=remap.get(index)
  }
  const indexBuf=Buffer.from(values.buffer)
  const vertexBuf=Buffer.from(destination.buffer,0,remap.size*32)
  const buffer=Buffer.concat([indexBuf,Buffer.alloc(align(indexBuf.length)-indexBuf.length),vertexBuf,image])
  indexView.byteLength=indexBuf.length
  indexes.count=values.length
  if (indexes.max) indexes.max=[remap.size-1]
  vertexView.byteOffset=align(indexBuf.length)
  vertexView.byteLength=vertexBuf.length
  positions.count=normals.count=uv.count=remap.size
  tex.byteOffset=vertexView.byteOffset+vertexBuf.length
  j.buffers[0].byteLength=buffer.length
  const body=Buffer.concat([chunk('JSON',Buffer.from(JSON.stringify(j))),chunk('BIN\0',buffer)])
  const glb=Buffer.concat([Buffer.from('glTF'),word(2),word(12+body.length),body])
  writeFileSync(join(output,id+'.glb'),glb)
  console.log(JSON.stringify({id,triangles:[sourceIndex.length/3,result.length/3],error,bytes:[source.length,glb.length]}))
}