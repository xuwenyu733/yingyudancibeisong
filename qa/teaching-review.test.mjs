import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {createHash} from 'node:crypto';
import {buildListeningReview,listeningCandidate} from './listening-review.mjs';
import { alternateFormHint, contrast, contrastChecks, contrastQuestion, targetMeaning } from '../packages/learning-core/sense-review.ts';
const read = (n) =>
  JSON.parse(readFileSync(new URL('../backend-English/src/data/' + n + '.json', import.meta.url), 'utf8'));
const list = read('pep-scenes-v1');
test('volume proposals only attenuate and the blind comparison refuses stale audio',()=>{
  const id=data=>createHash('sha256').update(data).digest('hex');
  const sample=n=>Buffer.from('synthetic-test-'+n);
  const clips=new Map([1,2].map(n=>[id(sample(n)).slice(0,24),sample(n)]));
  const [one,two]=clips.keys();
  const pair={one,two,activeDifferenceDb:9.3,peakWord:.88,peakExample:1.02};
  const control=listeningCandidate(pair);
  assert.ok(control.gains.every(g=>g>0&&g<=1));
  assert.ok(Math.abs(control.projectedDb)<Math.abs(pair.activeDifferenceDb));
  assert.ok(pair.peakExample*control.gains[1]<.90);
  assert.throws(()=>listeningCandidate({...pair,peakWord:NaN}),/复听/);
  const report={format:'wordquest-audio-check-v2',overview:{silent:0},pairs:[pair,pair],sourceId:id(JSON.stringify([...clips.keys()].sort()))};
  const rows=[{spelling:'</script>',meaning:'示例',example:'example',recordings:[one,two]}];
  const html=buildListeningReview(rows,clips,report);
  const payload=JSON.parse(html.split('id="data" type="application/json">')[1].split('</script>')[0]);
  assert.equal(payload.pairs.length,1);
  assert.equal(payload.pairs[0].word,'</script>');
  assert.equal(payload.audio[one],sample(1).toString('base64'));
  assert.throws(()=>buildListeningReview(rows,clips,{...report,sourceId:'old'}),/素材不一致/);
  clips.set(two,sample(3));
  assert.throws(()=>buildListeningReview(rows,clips,report),/片段/);
});
test('after-answer practice covers each of the reviewed language topics without substituting a different textbook sense', () => {
  const audited = ['everyone','everybody','for this reason','fireman','firefighter','sick','happen','look forward to',
    'expect','except','apart from','get','arrive','Anne','Annie','Mary','Marie','UK','USA','Britain',
    'America','metro','subway','underground','little','lie','pepper','congratulation','internet','Internet','ruler'];
  const seen = new Set();
  for (const [spelling,meaning] of list) {
    if (!audited.includes(spelling)) continue;
    seen.add(spelling);
    const word={id:'pep-g8',spelling,meaning};
    const checks=contrastChecks(word);
    assert.ok(checks.length,spelling+' '+meaning);
    assert.ok(contrast(word).length>20);
    for(const check of checks){
      assert.equal(check.options.length,2);
      assert.equal(new Set(check.options).size,2);
      assert.ok(check.options.includes(check.answer) && check.explanation.trim());
    }
    assert.deepEqual(contrastChecks({...word,id:'lesson-custom'}),[]);
    assert.equal(contrast({...word,meaning:'自编词义'}),'');
  }
  assert.deepEqual(seen,new Set(audited));
  assert.deepEqual(contrastChecks(entry('lie')).map(x=>x.answer),['lay','lied']);
  assert.deepEqual(contrastChecks(entry('ruler')).map(x=>x.answer),['统治者','尺子']);
  assert.equal(targetMeaning({...entry('ruler'),meaning:'统治者；尺子'},'The _____ of the kingdom sang.'),'统治者');
  assert.equal(targetMeaning({...entry('ruler'),id:'custom',meaning:'统治者；尺子'},'draw a line'),'统治者；尺子');
  assert.match(alternateFormHint(entry('everyone'),'EveryBODY'),/每个人/);
  assert.match(alternateFormHint(entry('Marie'),'Mary'),/名字/);
  assert.equal(alternateFormHint({...entry('underground'),meaning:'地下的'},'metro'),'');
  assert.equal(contrast({...entry('two'),audioUrl:'pronunciation/new-file.mp3'}),'');
});
const entry = (spelling) => ({
  id: 'pep-g1',
  spelling,
  meaning: list.find((r) => r[0] === spelling)?.[1] || '',
});
test('lesson contrasts remain optional, preserve standard prompts, and distinguish the contextual sense', () => {
  for (const key of [
    'everyone',
    'everybody',
    'fireman',
    'for this reason',
    'sick',
    'happen',
    'look forward to',
    'except',
    'arrive',
    'Mary',
    'Marie',
    'USA',
    'UK',
    'metro',
    'little',
    'few',
    'lie',
    'pepper',
    'congratulation',
    'internet',
    'Internet',
    'ruler',
  ]) {
    assert.ok(entry(key).meaning, key);
    assert.ok(contrast(entry(key)), key);
    assert.equal(contrast({ ...entry(key), id: 'custom' }), '');
  }
  assert.equal(
    targetMeaning({ ...entry('ruler'), meaning: '统治者；尺子' }, 'Use a _____ to draw a straight line.'),
    '尺子',
  );
  assert.equal(targetMeaning(entry('pepper'), 'A little salt and _____.'), '胡椒');
  for (const [w, ans] of [
    ['lie', 'lay'],
    ['few', 'few'],
    ['little', 'a little water'],
    ['expect', 'see'],
    ['look forward to', 'seeing'],
    ['pepper', 'peppers'],
  ]) {
    const q = contrastQuestion(entry(w));
    assert.equal(q.answer, ans);
    assert.equal(q.options.filter((o) => o === ans).length, 1);
  }
});
test('shared recordings and Mandarin spelling hints do not create a false sound contrast', () => {
  const cues = read('pep-usage-v1');
  const byWord = new Map(list.map(([spelling, , , , clip]) => [spelling, clip]));
  for (const group of [
    'two to too',
    'flower flour',
    'weather whether',
    'doctor Dr',
    'kilogram kilogramme kg',
    'practise practice',
    'dialogue dialog',
  ]) {
    const words = group.split(' ');
    assert.equal(new Set(words.map((w) => byWord.get(w))).size, 1);
    for (const word of words) assert.match(contrast(entry(word)), /共用/);
  }
  for (const w of [
    'Anne',
    'Annie',
    'Mary',
    'Marie',
    'everyone',
    'everybody',
    'metro',
    'underground',
    'subway',
  ]) {
    assert.match(cues.find((x) => x[0] === w)[2], /字母|地铁/);
  }
});
