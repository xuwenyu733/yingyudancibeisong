import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { spellingRecall } from '../packages/learning-core/spelling-recall.ts';
import { phraseRecall } from '../packages/learning-core/phrase-recall.ts';

const require=createRequire(import.meta.url);
const {toPublicWord}=require('../backend-English/dist/common/word.js');
const {pepWords}=require('../backend-English/dist/data/pep-catalog.js');
const fromApp=createRequire(new URL('../uniapp-English/package.json',import.meta.url));
const {transformSync}=fromApp('esbuild');
const modules={'./spelling-recall':{spellingRecall},'./phrase-recall':{phraseRecall},'@client/utils/reactivity':fromApp('vue')};
const code=readFileSync(new URL('../packages/learning-core/recall-round.ts',import.meta.url),'utf8');
const adapter={exports:{}};
new Function('require','module',transformSync(code,{loader:'ts',format:'cjs'}).code)(id=>modules[id],adapter);
const {useRecallRound,optionName}=adapter.exports;

test('every textbook selection can be solved, undone and replayed without changing its source',t=>{
  const spellings=new Set(),sentences=new Set();
  let repeats=0;
  for(const row of pepWords){
    const item=Object.freeze(toPublicWord(row)), round=useRecallRound(()=>item);
    const s=round.spelling.value, p=round.phrase.value;
    if(s){
      spellings.add(item.spelling);
      round.begin('letters');
      assert.equal(round.solved.value,false);
      for(const part of s.options){
        if(part===s.missing)continue;
        round.choose(part);
        assert.equal(round.solved.value,false);
        assert.ok(round.message.value);
      }
      assert.equal(new Set(s.options.map(optionName)).size,s.options.length);
      assert.ok(s.options.every(part=>optionName(part).trim()));
      round.choose(s.missing);
      assert.ok(round.solved.value);
      assert.equal(round.message.value,s.tip);
      round.choose(s.options.find(v=>v!==s.missing));
      assert.ok(round.solved.value);
      round.begin('letters');
      assert.equal(round.guess.value,'');
    }
    if(p){
      sentences.add(p.sentence);
      round.begin('phrase');
      for(const index of p.order){round.pick(index);round.pick(index)}
      assert.equal(round.solved.value,false);
      assert.equal(round.picks.value.length,p.pieces.length);
      assert.ok(round.message.value);
      round.undo();
      const kept=round.picks.value.length;
      assert.deepEqual(round.ordered.value,p.pieces.slice(0,kept));
      for(let i=kept;i<p.pieces.length;i++){
        const pick=p.pieces.findIndex((text,slot)=>text===p.pieces[i]&&!round.picks.value.includes(slot));
        round.pick(pick);
      }
      assert.ok(round.solved.value,p.sentence);
      const repeated=p.pieces.findIndex((v,i)=>p.pieces.indexOf(v)!==i);
      if(repeated>=0){
        repeats++;
        round.begin('phrase');
        const order=p.pieces.map((_,i)=>i),first=p.pieces.indexOf(p.pieces[repeated]);
        [order[repeated],order[first]]=[order[first],order[repeated]];
        order.forEach(i=>round.pick(i));
        assert.ok(round.solved.value);
      }
      round.begin('phrase');
      assert.deepEqual(round.picks.value,[]);
      assert.equal(round.solved.value,false);
    }
  }
  assert.ok(repeats>0);
  assert.ok(spellings.size+sentences.size>5000);
  t.diagnostic(JSON.stringify({entries:pepWords.length,spellings:spellings.size,sentences:sentences.size,repeats}));
});
