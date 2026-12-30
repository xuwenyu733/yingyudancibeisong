import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startBrowser } from './review-browser.mjs';

// Exercise the actual teacher page against two synthetic entries. Neither
// learner data nor a service or any recorded media are needed.
const rows=['seed','water'].map((word,i)=>({
  id:'word-'+i,book:'测试用书',unit:'测试单元',unitId:'u',spelling:word,meaning:i?'水':'种子',
  position:i+1,example:i?'Drink some water.':'Plant a seed.',recordings:[null,null],flags:[],
  revision:'current',...(i?{extra:'The pot needs _____.'}:{}),
}));
const html=readFileSync(new URL('./teacher-review.html',import.meta.url),'utf8')
  .replace('/*REVIEW_DATA*/',()=>JSON.stringify(rows));
const origin='http://127.0.0.1:49341/';
const sample=(i,note,status,extraOk=false)=>({id:rows[i].id,revision:'current',note,status,extraOk});
async function check(t){
  const browser=await startBrowser(t);
  const context=await browser.newContext({serviceWorkers:'block'});
  context.setDefaultTimeout(6000);
  await context.route('**/*',r=>r.request().url()===origin?r.fulfill({contentType:'text/html;charset=utf-8',body:html}):r.abort());
  const page=async()=>{const p=await context.newPage();await p.goto(origin);return p};
  const p=await page();
  const read=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('wq-teacher-v3:word-0')||'null'));
  const upload=async items=>{
    await p.locator('#file').setInputFiles({name:'synthetic.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify({version:1,items}))});
    await p.locator('#notice').filter({hasText:'读入'}).waitFor();
  };
  return {p,read,page,upload};
}

test('teacher can identify each listening and editing control by its exact word and location',async t=>{
  const {p}=await check(t);
  for(const [i,row] of rows.entries()){
    const ref=' · '+row.spelling+' · 测试用书 · 测试单元 · 第 '+(i+1)+' 词';
    for(const [role,name] of [['button','听单词'],['button','听例句'],['textbox','修改意见'],
      ['combobox','需修改原因'],['button','需要修改'],['button','清除标记']]){
      assert.equal(await p.getByRole(role,{name:name+ref,exact:true}).count(),1,name+ref);
    }
  }
  await p.getByRole('textbox',{name:/修改意见 · water/}).fill('第二个词');
  assert.equal(await p.locator('#items textarea').first().inputValue(),'');
});

test('resolving a stale editorial conflict asks again instead of overwriting a newer opinion',async t=>{
  const {p,page,read,upload}=await check(t);
  const memo=page=>page.locator('#items textarea').first();
  await memo(p).fill('本机第一条意见');
  await p.getByText('需要修改',{exact:true}).first().click();
  const other=await page();
  await upload([sample(0,'导入的第二条意见','issue')]);
  const conflict=p.locator('#conflicts article');
  await conflict.waitFor();
  await memo(other).fill('另一页的第三条意见');
  await other.getByText('需要修改',{exact:true}).first().click();
  await p.waitForFunction(()=>document.querySelector('#items textarea').value==='另一页的第三条意见');
  await conflict.getByText('使用另一份',{exact:true}).click();
  assert.equal((await read()).note,'另一页的第三条意见');
  assert.equal(await conflict.count(),1);
  const latest=await conflict.innerText();
  assert.match(latest,/第三条意见/);
  assert.match(latest,/第二条意见/);
  await conflict.getByText('合为待确认',{exact:true}).click();
  assert.equal(await conflict.count(),0);
  assert.equal((await read()).status,'draft');
  assert.match((await read()).note,/第三条意见/);
  assert.match((await read()).note,/第二条意见/);
});

test('partial exports recheck the selected status after typed edits',async t=>{
  const {p,upload,read}=await check(t);
  await upload([sample(0,'原先意见','ok')]);
  await p.selectOption('#filter','ok');
  await p.locator('#items textarea').fill('新修改还没再次确认');
  const dialogs=[];
  p.on('dialog',async d=>{dialogs.push(d.message());await d.dismiss()});
  await p.locator('#subset').click();
  assert.equal((await read()).status,'draft');
  assert.deepEqual(dialogs,[]);
  assert.match(await p.locator('#notice').innerText(),/还没有意见/);
  await p.selectOption('#filter','draft');
  await p.locator('#subset').click();
  assert.equal(dialogs.length,1);
});

test('import cannot confirm a transfer prompt without an explicit separate review',async t=>{
  const {p,upload}=await check(t);
  await upload([sample(1,'尚未核对迁移题','ok','false')]);
  const card=p.locator('#items article').nth(1);
  assert.equal(await card.locator('strong').innerText(),'待确认');
  assert.equal(await card.getByRole('checkbox').isChecked(),false);
  await card.getByText('核对无误',{exact:true}).click();
  assert.equal(await card.locator('strong').innerText(),'待确认');
  await card.getByRole('checkbox').check();
  await card.getByText('核对无误',{exact:true}).click();
  await p.reload();
  assert.equal(await card.locator('strong').innerText(),'已确认');
});
