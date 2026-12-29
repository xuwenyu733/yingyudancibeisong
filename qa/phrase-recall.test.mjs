import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { phraseRecall } from '../packages/learning-core/phrase-recall.ts';

function check(word) {
  const result=phraseRecall(Object.freeze(word));
  assert.ok(result,word.example);
  const {pieces,order,sentence}=result;
  assert.equal(sentence,word.example.trim().replace(/\s+/g,' '));
  assert.ok(pieces.length>=2 && pieces.length<=6 && pieces.every(Boolean),sentence);
  assert.equal(pieces.join(' '),sentence.replace(/[.!?]$/,''),sentence);
  assert.deepEqual([...order].sort((a,b)=>a-b),pieces.map((_,i)=>i),sentence);
  const visible=arr=>arr.join(' ').toLowerCase().replace(/[.!?,:;]/g,'');
  assert.notEqual(visible(order.map(id=>pieces[id])),visible(pieces),sentence);
  assert.deepEqual(phraseRecall(word),result,'Stable across a reactive rerender');
  return result;
}

test('word groups preserve units, quoted headword forms, initials and contractions',()=>{
  const word={spelling:'try one’s best',meaning:'尽力',example:"I'll try my best to finish the race.",
    exampleForm:{phrase:'try my best',note:'这里的 my 表示说话者自己。'},exampleZh:'我会尽力完成比赛。'};
  const task=check(word);
  assert.equal(task.kind,'词形');
  assert.ok(task.pieces.some(x=>x.includes('try my best')));
  assert.ok(task.pieces.some(x=>x.includes("I'll")));
  assert.equal(task.hint,word.exampleZh);
  const alt=check({...word,exampleZh:null,exampleForm:{surface:'try my best',note:'留意 my。'}});
  assert.equal(alt.hint,'留意 my。');
  assert.deepEqual(alt.pieces,task.pieces);
  for(const [spelling,example] of [
    ['I. M. Pei','We studied a building designed by I. M. Pei.'],
    ['J.K. Rowling','I read a book by J.K. Rowling.'],
    ['New York','They moved to New York.'],
    ['ping-pong bat','I keep my ping-pong bat here.'],
    ['café','The café is one block away.'],
    ['5 kg','The bag of rice weighs 5 kg.'],
    ['take care of','I take care of my kitten.'],
  ]) {
    const card=check({spelling,example,meaning:'提示'});
    assert.ok(card.pieces.some(piece=>piece.includes(spelling)),example);
    assert.equal(card.hint,'提示');
  }
});

test('surface punctuation stays in the source sentence without a final-mark clue',()=>{
  const clean=check({spelling:'wish',meaning:'心愿',example:'  Make   a wish! '});
  assert.deepEqual(clean.pieces,['Make','a wish']);
  assert.equal(clean.sentence,'Make a wish!');
  const question=check({spelling:'Where',meaning:'哪里',example:'Where is my umbrella?'});
  assert.equal(question.kind,'问句');
  assert.ok(!question.pieces.some(t=>t.endsWith('?')));
  const card=check({spelling:"let's",meaning:'让我们',example:'Look, let’s go! I’m ready.'});
  assert.ok(card.pieces.some(t=>t.includes('Look,')));
  assert.ok(card.pieces.some(t=>t.includes('go!')));
  assert.ok(card.pieces.some(t=>t.includes('let’s')));
  const full=check({spelling:'fill … with …',meaning:'装满',example:'Fill the basket with apples.',
    exampleForm:{phrase:'Fill the basket with apples'}});
  assert.ok(full.pieces.includes('the basket'));
});

test('duplicate pieces are interchangeable; punctuation or case alone cannot be the puzzle',()=>{
  const {pieces}=check({spelling:'glasses',meaning:'眼镜',example:'I wear glasses when I read.'});
  assert.equal(pieces.filter(x=>x==='I').length,2);
  const alt=pieces.map((word,i)=>word==='I'?pieces.lastIndexOf(word)+pieces.indexOf(word)-i:i);
  assert.notDeepEqual(alt,pieces.map((_,i)=>i));
  assert.deepEqual(alt.map(id=>pieces[id]),pieces);
  for (const example of [null,undefined,'','Go!','Go home.','Go, go go!','Go to <script>.','Go ... to school.',
    'Go to school??','Go to school,','Go '+('fast '.repeat(17))+'now!','请你上学去。']) {
    assert.equal(phraseRecall({spelling:'go',example,meaning:'去'}),null,example);
  }
  assert.equal(phraseRecall({spelling:'ear',meaning:'耳朵',example:'We learn English.'}),null);
  const fresh=check({spelling:'learn',meaning:'学习',example:'We learn English.',
    exampleForm:{phrase:'learned',note:'不属于这个例句的旧提示'}});
  assert.equal(fresh.hint,'学习');
  assert.equal(fresh.kind,'短句');
});

const source=name=>JSON.parse(readFileSync(new URL('../backend-English/src/data/'+name+'.json',import.meta.url),'utf8'));
test('all current textbook, introductory and themed examples use their exact published words',t=>{
  const scenes=new Map(source('pep-scenes-v1').map(([word,meaning,en,zh])=>[word+'\0'+meaning,{en,zh}]));
  const forms=new Map(source('pep-example-forms-v1').map(([word,meaning,en,phrase,note])=>
    [[word,meaning,en].join('\0'),{phrase,note}]));
  const checkedForms=new Set();
  const catalog=source('pep-v1').flatMap(book=>book.units.flatMap(unit=>unit.words.map(([spelling,meaning,,text])=>{
    const scene=scenes.get(spelling+'\0'+meaning);
    const example=text||scene?.en;
    const exampleForm=forms.get([spelling,meaning,example].join('\0'));
    return {spelling,meaning,example,exampleForm,exampleZh:scene?.en===example?scene.zh:undefined};
  })));
  const samples=source('lesson-speech-v1').map(([,spelling,meaning,example])=>({spelling,meaning,example}));
  function coverage(items) {
    const unique=new Set(),ready=new Set();
    for (const word of items) {
      assert.ok(word.example);
      unique.add(word.example);
      if(word.example.split(/\s+/).length<3) {
        assert.equal(phraseRecall(word),null,word.example);
        continue;
      }
      const card=check(word);
      ready.add(word.example);
      if(word.exampleForm){
        checkedForms.add(word.exampleForm);
        const phrase=word.exampleForm.phrase;
        if (phrase!==word.example.slice(0,-1)) assert.ok(card.pieces.some(piece=>piece.includes(phrase)),word.example);
      }
    }
    return {unique:unique.size,ready:ready.size};
  }
  const books=coverage(catalog),themes=coverage(samples);
  const combined=coverage([...new Map([...catalog,...samples].map(word=>[word.example,word])).values()]);
  assert.equal(checkedForms.size,forms.size);
  assert.ok(combined.ready>=4100);
  t.diagnostic(JSON.stringify({books,themes,combined,authoredForms:checkedForms.size}));
});
