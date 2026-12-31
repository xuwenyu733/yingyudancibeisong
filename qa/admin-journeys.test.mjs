import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { chromium } from 'playwright';

let browser,server,url;
const lookupBody=req=>new URL(req.url()).pathname.endsWith('/lookup') ? req.postDataJSON() : null;
const lookupQ=msg=>{
 const req=typeof msg.request==='function'?msg.request():msg;
 return lookupBody(req)?.q??new URL(req.url()).searchParams.get('q');
};
const who = name => ({id:name,username:name,expectedVersion:'f'.repeat(64),role:name==='operator'?'ADMIN':'SUPER_ADMIN',enabled:true});
const empty={items:[],total:0,page:1,pageSize:20};
const child=(nickname='测试档案')=>({id:'child1',parentNickname:'测试家长',nickname,grade:3,balance:0,attempts:0});
before(async()=>{
  const dist=resolve('admin-English/dist');
  await readFile(resolve(dist,'index.html'));
  server=createServer(async (req,res)=>{
    const path=new URL(req.url,'http://localhost').pathname;
    const type={'.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml'}[extname(path)];
    const file=resolve(dist,type?'.'+path:'index.html');
    if(!file.startsWith(dist+sep)) return res.writeHead(404).end();
    try { const data=await readFile(file); res.writeHead(200,{'content-type':type||'text/html; charset=utf-8'}).end(data); }
    catch {res.writeHead(404).end();}
  });
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  url='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({executablePath:process.env.QA_CHROMIUM_EXECUTABLE||undefined});
});
after(async()=>{await browser?.close();server?.close();});
async function fixture(t,custom){
  const context=await browser.newContext({serviceWorkers:'block'});
  t.after(()=>context.close());
  context.setDefaultTimeout(5400);
  await context.route('**/*', async route=>{
    const request=route.request(), target=new URL(request.url());
    if(target.origin===url&&!target.pathname.startsWith('/api/'))return route.continue();
    if(!target.pathname.startsWith('/api/admin/'))return route.abort();
    const path=target.pathname.slice('/api/admin/'.length).replace(/\/lookup$/,'');
    const headers={'access-control-allow-origin':url,'access-control-allow-headers':'content-type,authorization','access-control-allow-methods':'POST, GET, PATCH, DELETE, OPTIONS'};
    const send=(json,status=200)=>route.fulfill({status,headers,json});
    if(request.method()==='OPTIONS')return send({});
    const user=request.headers().authorization?.split(' ')[1];
    if(path==='auth/login'){
      const {username}=request.postDataJSON();return send({token:username,user:who(username)});
    }
    if(path==='me') return send(who(user));
    if(path==='dashboard')return send({parents:1,children:1,words:1,orders:0,paidOrders:0,orderByStatus:[],last7Days:[],recentAudits:[]});
    if(await custom?.({route,path,request,send,user,q:lookupQ(request),parentId:lookupBody(request)?.parentId}))return;
    if(path==='children')return send({...empty,items:[child()],total:1});
    return send(empty);
  });
  const p=await context.newPage();
  const login=async(page,name,temporary=false)=>{
    await page.goto(url+'/login');
    await page.locator('input[autocomplete=username]').fill(name);
    await page.locator('input[type=password]').fill('fixture-password');
    if(!temporary)await page.getByRole('checkbox',{name:/仅本标签登录/}).uncheck();
    await page.getByText('进入后台',{exact:true}).click();
    await page.locator('.topbar-user').filter({hasText:name}).waitFor();
  };
  await login(p,'qa-owner');
  await p.goto(url+'/users');
  await p.getByText('选中加分').first().waitFor();
  return {p,context,login};
}
test('后台退出及换账号会使旧标签里的用户资料与发放表单失效',async t=>{
  const {p,context,login}=await fixture(t);
  await p.getByText('选中加分').click();
  const other=await context.newPage();
  await other.goto(url+'/dashboard');
  await other.getByRole('button',{name:'退出',exact:true}).click();
  await other.waitForURL('**/login');
  await login(other,'operator');
  await p.bringToFront();
  await p.getByRole('cell',{name:'测试档案',exact:true}).waitFor({state:'hidden'});
  await p.getByText('发放积分',{exact:true}).waitFor({state:'hidden'});
  assert.doesNotMatch(await p.locator('body').innerText(),/qa-owner/);
});
test('后台存储无法写退出标记时仍移除本标签会话，刷新不再进入资料页',async t=>{
  const {p,login}=await fixture(t);
  await p.getByRole('button',{name:'退出',exact:true}).click();
  await p.waitForURL('**/login');
  await login(p,'operator',true);
  await p.goto(url+'/users');
  await p.getByText('测试档案',{exact:true}).waitFor();
  await p.evaluate(()=>{
    const set=Storage.prototype.setItem;
    Storage.prototype.setItem=function(name,...args){
      if(this===sessionStorage && name==='wq-admin-ended')throw new DOMException('storage full','QuotaExceededError');
      return set.call(this,name,...args);
    };
  });
  await p.getByRole('button',{name:'退出',exact:true}).click();
  await p.waitForURL(/\/login/);
  await p.goto(url+'/users');
  await p.locator('input[autocomplete=username], .topbar-user').first().waitFor();
  assert.equal(await p.evaluate(()=>sessionStorage.getItem('wq_admin_token')),null);
  assert.equal(new URL(p.url()).pathname,'/login');
});

test('后台收到不完整的岗位资料时先停在登录入口',async t=>{
 const {p}=await fixture(t);
 await p.route('**/api/admin/me',route=>{
   const headers={'access-control-allow-origin':url,'access-control-allow-headers':'content-type,authorization','access-control-allow-methods':'GET, OPTIONS'};
   return route.fulfill({json:route.request().method()==='OPTIONS'?{}:{id:'qa-owner',username:'qa-owner',enabled:true,role:''},headers});
 });
 await p.goto(url+'/users');
 await p.locator('input[autocomplete=username],.topbar-user').first().waitFor();
 assert.equal(new URL(p.url()).pathname,'/login');
 assert.equal(await p.locator('.topbar-user').count(),0);
});

test('后台登录遇到非 JSON 的网关回执时提示重试，不显示内部解析错误',async t=>{
 const {p}=await fixture(t);
 await p.getByRole('button',{name:'退出',exact:true}).click();await p.waitForURL('**/login');
 await p.route('**/api/admin/auth/login',route=>route.fulfill({
   status:200,contentType:'text/html',
   headers:{'access-control-allow-origin':url,'access-control-allow-headers':'content-type,authorization','access-control-allow-methods':'POST, OPTIONS'},
   body:'<html>maintenance</html>'
 }));
 await p.getByLabel('用户名').fill('test-operator');await p.locator('input[type=password]').fill('fixture-password');
 await p.getByText('进入后台',{exact:true}).click();
 const error=await p.getByRole('alert').innerText();
 assert.match(error,/回复|返回|重试/);assert.doesNotMatch(error,/Unexpected|JSON|maintenance/);
 assert.equal(await p.locator('input[type=password]').inputValue(),'');
});

test('家长搜索字样变化后立即移除旧结果，延迟回执与请求失败都不展示前一户',async t=>{
  let release;
  const paused=new Promise(ok=>{release=ok});
  const {p}=await fixture(t,async({path,q,send})=>{
    if(path!=='parents')return;
    if(q==='甲')await paused;
    if(q==='丙')await send({message:'查找失败'},503);
    else await send({...empty,total:99,items:[{id:'fixture',nickname:'家庭'+(q||'初始'),openid:'尾号',childrenCount:1,ordersCount:0}]});
    return true;
  });
  const field=p.getByRole('textbox',{name:'搜索家长'});
  const old=p.getByRole('row').filter({hasText:/家庭(初始|甲)/});
  await old.waitFor();
  const first=p.waitForRequest(r=>lookupQ(r)==='甲');
  await field.fill('甲');await field.press('Enter');await first;
  const response=p.waitForResponse(r=>lookupQ(r)==='甲');
  try{await field.fill('乙')}finally{release()}
  await (await response).finished();
  await p.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok()))));
  assert.equal(await old.count(),0);
  assert.equal(await p.getByRole('button',{name:'下一页',exact:true}).first().isDisabled(),true);
  await field.press('Enter');
  await p.getByRole('row').filter({hasText:'家庭乙'}).waitFor();
  await field.fill('丙');await field.press('Enter');
  await p.getByText('查找失败',{exact:true}).waitFor();
  assert.equal(await p.getByRole('row').filter({hasText:'家庭乙'}).count(),0);
});

test('发放已成功但回执丢失，重载核对沿用一次操作号',async t=>{
  const ids=[];
  const {p}=await fixture(t,async ({route,path,request,send})=>{
    if(!path.endsWith('/credit'))return;
    ids.push(request.postDataJSON().eventId);
    if(ids.length===1) await route.abort('connectionreset');
    else await send({applied:false,balance:10,delta:10});
    return true;
  });
  await p.getByText('选中加分').click();
  await p.getByText('发放积分',{exact:true}).click();
  await p.getByText(/网络异常|发放结果待确认|未收到发放/).first().waitFor();
  assert.ok(ids[0],'需要稳定的发放编号');
  await p.reload();
  await p.getByRole('button',{name:/核对.*发放|重试.*发放/}).click();
  await p.getByText(/已入账|已发放/).first().waitFor();
  assert.deepEqual(ids,[ids[0],ids[0]]);
});
test('旧的搜索响应不能覆盖刚刚选定的孩子',async t=>{
  let release;
  const paused=new Promise(ok=>{release=ok});
  const {p}=await fixture(t,async ({path,q,send})=>{
    if(path!=='children'||!q)return;
    if(q==='甲')await paused;
    await send({...empty,items:[child(q)],total:1});
    return true;
  });
  const field=p.locator('input[placeholder*="昵称 / 家长"]');
  const older=p.waitForRequest(r=>lookupQ(r)==='甲');
  await field.fill('甲');await field.press('Enter');await older;
  const finished=p.waitForResponse(r=>lookupQ(r)==='甲');
  try{
    await field.fill('乙');await field.press('Enter');
    await p.getByRole('cell',{name:'乙',exact:true}).waitFor();
  }finally{release()}
  await (await finished).finished();
  await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  assert.equal(await p.getByRole('cell',{name:'乙',exact:true}).count(),1);
});

async function catalogueFixture(t,{holdUnits,holdSave}={}) {
  const books = ['a','b'].map(id=>({id,grade:3,volume:'上册',publisher:'词库测试',name:'词书'+id}));
  const units=books.map(book=>({id:book.id+'1',textbookId:book.id,title:'单元'+book.id,order:1,free:true}));
  const posted=[];
  const {p}=await fixture(t,async({path,request,send})=>{
    const params=new URL(request.url()).searchParams;
    if(path==='textbooks')await send(books);
    else if(path==='units'){
      const selected=params.get('textbookId');
      if(selected==='b')await holdUnits;
      await send(units.filter(u=>u.textbookId===selected));
    } else if(path==='words'&&request.method()==='POST'){
      posted.push(request.postDataJSON());await holdSave;await send(posted.at(-1),201);
    } else if(path==='words'){
      const unitId=params.get('unitId');
      await send({...empty,total:1,items:[{id:unitId+'w',unitId,spelling:unitId==='a1'?'tree':'plant',meaning:'植物',phonetic:'',example:''}]});
    } else return false;
    return true;
  });
  await p.goto(url+'/catalog');
  await p.getByRole('cell',{name:'tree',exact:true}).click();
  const word=p.locator('#editor-wordForm input').nth(1);
  assert.equal(await word.inputValue(),'tree');
  return {p,word,posted};
}

test('取消词库草稿的退出提示时保留真实会话，确认后才退出',async t=>{
 const {p,word}=await catalogueFixture(t);
 await word.fill('tree-house');
 const leave=p.getByRole('button',{name:'退出',exact:true});
 const dismiss=p.waitForEvent('dialog').then(d=>d.dismiss());
 await Promise.all([leave.click(),dismiss]);
 assert.equal(await word.inputValue(),'tree-house');
 assert.equal(await p.evaluate(()=>!!localStorage.getItem('wq_admin_token')),true);
 const confirmed=p.waitForEvent('dialog').then(d=>d.accept());
 await Promise.all([leave.click(),confirmed]);await p.waitForURL('**/login');
 assert.equal(await p.evaluate(()=>!!localStorage.getItem('wq_admin_token')),false);
 assert.equal(await p.locator('#editor-wordForm').count(),0);
});

test('后台在临时存储默默拒绝登录时不打开旧账户的页面',async t=>{
 const {p}=await fixture(t);
 await p.getByRole('button',{name:'退出',exact:true}).click();await p.waitForURL('**/login');
 await p.evaluate(()=>{
   const original=Storage.prototype.setItem;
   Storage.prototype.setItem=function(k,v){if(k!=='wq_admin_token')return original.call(this,k,v);};
 });
 await p.getByLabel('用户名').fill('operator');
 await p.locator('input[type=password]').fill('fixture-password');
 await p.getByText('进入后台',{exact:true}).click();
 await p.waitForFunction(()=>document.querySelector('.topbar-user,.login-card [role=alert]')||location.pathname!=='/login',null,{timeout:2200}).catch(()=>{});
 assert.match(await p.locator('body').innerText(),/无法保存登录信息/);
 assert.equal(await p.locator('.topbar-user').count(),0);
});

test('退出后核实共享浏览器已清除本账号，兼容没有执行删除的设备',async t=>{
 const {p,context}=await fixture(t);
 await p.evaluate(()=>{
   const remove=Storage.prototype.removeItem;
   Storage.prototype.removeItem=function(k){if(k!=='wq_admin_token')return remove.call(this,k);};
 });
 await p.getByRole('button',{name:'退出',exact:true}).click();await p.waitForURL(/\/login/);
 const next=await context.newPage();await next.goto(url+'/users');
 await next.locator('input[autocomplete=username],.topbar-user').first().waitFor();
 assert.equal(new URL(next.url()).pathname,'/login');
 assert.equal(await next.getByText('测试档案',{exact:true}).count(),0);
});

test('从被冻结的后台页面返回先检查闲置期限，再显示家庭数据',async t=>{
 const {p}=await fixture(t);
 await p.evaluate(()=>{
   const now=Date.now();Date.now=()=>now+16*60000;
   window.dispatchEvent(new Event('pageshow'));
 });
 await p.waitForURL(/\/login/, {timeout:1500});
 assert.equal(await p.getByText('测试档案',{exact:true}).count(),0);
});

test('单元内搜词按最新条件显示，清空查找后不会复用过期行',async t=>{
  const {p}=await catalogueFixture(t);
  const search=p.getByRole('textbox',{name:'单元内搜词'}),hold=Promise.withResolvers();
  t.after(hold.resolve);
  await p.route('**/api/admin/words?*',async route=>{
    const req=route.request(),q=new URL(req.url()).searchParams.get('q');
    const headers={'access-control-allow-origin':url,'access-control-allow-headers':'content-type,authorization','access-control-allow-methods':'GET, OPTIONS'};
    if(req.method()==='OPTIONS')return route.fulfill({headers,json:{}});
    if(q==='迟到')await hold.promise;
    return route.fulfill({headers,json:{...empty,total:q==='没有'?0:1,items:q==='没有'?[]:[{unitId:'a1',id:'slow',spelling:'late',meaning:'迟到'}]}});
  });
  await search.fill('迟到');
  assert.equal(await p.getByRole('cell',{name:'tree',exact:true}).count(),0);
  const request=p.waitForRequest(r=>r.method()==='GET'&&new URL(r.url()).searchParams.get('q')==='迟到');
  await search.press('Enter');await request;
  await search.fill('没有');hold.resolve();
  await p.getByText(/按回车或点搜索/).waitFor();
  await search.press('Enter');
  await p.getByText('没有符合条件的单词',{exact:true}).waitFor();
  assert.equal(await p.getByRole('cell',{name:'late',exact:true}).count(),0);
  await search.fill('');await search.press('Enter');
  await p.getByRole('cell',{name:'late',exact:true}).waitFor();
  assert.equal(await p.locator('#editor-wordForm input').nth(1).inputValue(),'tree');
});

test('翻到下一页只在收到结果时更新页码，失败后可原地重试',async t=>{
  let fail=true;
  const {p}=await fixture(t,async({path,request,send})=>{
    if(path==='textbooks')await send([{id:'book',grade:3,volume:'上册',name:'样例'}]);
    else if(path==='units')await send([{id:'unit',textbookId:'book',title:'单元',order:1}]);
    else if(path==='words'){
      const page=Number(new URL(request.url()).searchParams.get('page'));
      if(page===2&&fail){fail=false;await send({message:'列表稍后重试'},503);}
      else await send({...empty,total:32,page,items:[{id:String(page),unitId:'unit',spelling:page===2?'bloom':'sprout',meaning:'生长'}]});
    }else return false;
    return true;
  });
  await p.goto(url+'/catalog');await p.getByRole('cell',{name:'sprout'}).waitFor();
  await p.getByText('下一页',{exact:true}).last().click();
  await p.getByText('列表稍后重试',{exact:true}).waitFor();
  assert.match(await p.locator('.pager').last().innerText(),/第 1 页/);
  assert.equal(await p.getByRole('cell',{name:'sprout'}).count(),1);
  await p.getByText('下一页',{exact:true}).last().click();
  await p.getByRole('cell',{name:'bloom'}).waitFor();
  assert.equal(await p.getByText('列表稍后重试',{exact:true}).count(),0);
});

test('发布预览区分未改、同名待选和缺素材，并能查看源行号',async t=>{
 const {p}=await catalogueFixture(t);
 const data={unitId:'a1',title:'词书a · 单元a',previewId:'preview',rows:[
  {number:2,before:{spelling:'tree',meaning:'树'},after:{spelling:'tree',meaning:'树',phonetic:'',example:''},media:{audio:'pronunciation/tree.mp3',exampleAudio:'',translation:''},changed:false},
  {number:3,after:{spelling:'leaf',meaning:'叶',example:'A leaf.'},media:{audio:'',exampleAudio:'',translation:''},changed:true},
  {number:4,after:{spelling:'bank',meaning:'河岸'},needsChoice:true,candidates:[],changed:true},
 ]};
 await p.route('**/api/admin/words/import/preview',r=>r.fulfill({json:data,headers:{
   'access-control-allow-origin':url,'access-control-allow-headers':'content-type,authorization','access-control-allow-methods':'POST, OPTIONS',
 }}));
 await p.locator('.word-import summary').click();
 await p.getByLabel('批量词表').fill('tree\t树\nleaf\t叶\nbank\t河岸');
 await p.getByRole('button',{name:'预览',exact:true}).click();
 const rows=p.locator('.word-import li');
 await rows.first().waitFor();
 assert.match(await rows.first().innerText(),/未变.*tree/);
 assert.match(await rows.nth(2).innerText(),/待选择.*bank/);
 await p.getByLabel('预览筛选').selectOption('issue');
 assert.equal(await rows.count(),2);
 assert.match(await rows.first().innerText(),/第 3 行/);
 await p.getByLabel('预览筛选').selectOption('edited');
 assert.equal(await rows.count(),1);
 assert.match(await rows.first().innerText(),/leaf/);
 assert(await p.getByRole('button',{name:'确认发布到当前单元'}).isDisabled());
});

test('自动编号在没有 randomUUID 的浏览器中仍可新建教材和词条',async t=>{
 const {p,word,posted}=await catalogueFixture(t);
 await p.evaluate(()=>Object.defineProperty(crypto,'randomUUID',{configurable:true,value:undefined}));
 await p.getByText('新增教材 · 自动编号',{exact:true}).click();
 assert.match(await p.locator('#editor-tbForm input').first().inputValue(),/^book-[a-f0-9-]{12}$/);
 await p.getByText('清空表单',{exact:true}).click();
 await word.fill('sun');
 await p.locator('#editor-wordForm input').nth(3).fill('太阳');
 await p.getByRole('button',{name:'保存单词',exact:true}).click();
 await p.getByText('单词已保存',{exact:true}).waitFor();
 assert.equal(posted.length,1);assert.match(posted[0].requestId,/^[a-f0-9-]{32,36}$/);
});

test('词库切换和清空在放弃前先核对手头未保存的修改',async t=>{
 const {p,word}=await catalogueFixture(t);
 const title=p.locator('#editor-tbForm input').nth(1);
 await title.fill('教材草稿');
 const book=p.getByLabel('选择教材');
 const cancel=p.waitForEvent('dialog',{timeout:1700}).then(d=>d.dismiss());
 await Promise.all([book.selectOption('b'),cancel]);
 assert.equal(await book.inputValue(),'a');
 assert.equal(await title.inputValue(),'教材草稿');
 await word.fill('new draft');
 await Promise.all([p.waitForEvent('dialog',{timeout:1700}).then(d=>d.dismiss()),p.getByText('清空表单',{exact:true}).click()]);
 assert.equal(await word.inputValue(),'new draft');
});

test('单元标题在另一个编辑器更新时保留，退出前有确认',async t=>{
 const {p}=await catalogueFixture(t);
 const title=p.locator('#editor-unitForm input').nth(1);
 await title.fill('单元草稿');
 const cancel=p.waitForEvent('dialog',{timeout:1700}).then(d=>d.dismiss());
 await Promise.all([p.getByRole('link',{name:/数据看板/}).click(),cancel]);
 assert.equal(await title.inputValue(),'单元草稿');
 assert.equal(new URL(p.url()).pathname,'/catalog');
});

test('切换教材后不再把上一单元的内容写回旧词书',async t=>{
  const gate=Promise.withResolvers();
  const {p,word,posted}=await catalogueFixture(t,{holdUnits:gate.promise});
  try {
    await p.getByLabel('选择教材').selectOption('b');
    const save=p.getByRole('button',{name:'保存单词',exact:true});
    if(await save.isEnabled()) await save.click();
    assert.equal(await word.inputValue(),'');
    assert.deepEqual(posted,[]);
    assert.equal(await save.isDisabled(),true);
    assert.equal(await p.getByLabel('选择单元').inputValue(),'');
  } finally { gate.resolve() }
  await p.getByRole('cell',{name:'plant',exact:true}).waitFor();
  assert.equal(await p.getByLabel('选择单元').inputValue(),'b1');
  assert.equal(await p.getByRole('button',{name:'保存单词',exact:true}).isEnabled(),true);
});

test('上一单元保存完成时保留新单元正在编辑的单词',async t=>{
  const gate=Promise.withResolvers();
  const {p,word,posted}=await catalogueFixture(t,{holdSave:gate.promise});
  const save=p.getByRole('button',{name:'保存单词',exact:true});
  try {
    const request=p.waitForRequest(r=>r.method()==='POST'&&r.url().endsWith('/admin/words'));
    await save.click();
    await request;
    await p.getByLabel('选择教材').selectOption('b');
    await p.getByRole('cell',{name:'plant',exact:true}).click();
    await word.fill('plants');
  } finally { gate.resolve() }
  await p.waitForFunction(()=>!document.querySelector('button[form="editor-wordForm"]').disabled);
  assert.equal(await word.inputValue(),'plants');
  assert.equal(posted.length,1);
  assert.equal(posted[0].unitId,'a1');
});

test('批量导入草稿只跟随所属单元，返回时可继续编辑', async t=>{
  const {p}=await catalogueFixture(t);
  const book=p.getByLabel('选择教材');
  const draft=p.locator('details.word-import textarea');
  const summary=p.locator('details.word-import summary');
  await summary.click();
  await draft.fill('spelling\t拼写');
  await book.selectOption('b');
  await p.getByRole('cell',{name:'plant',exact:true}).waitFor();
  await summary.click();
  assert.equal(await draft.inputValue(),'');
  await draft.fill('seed\t种子');
  await book.selectOption('a');
  await p.getByRole('cell',{name:'tree',exact:true}).waitFor();
  await summary.click();
  assert.equal(await draft.inputValue(),'spelling\t拼写');
});

const go=(p,r)=>p.goto(url+'/'+r)
const click=(p,text)=>p.getByRole('button',{name:text,exact:true}).first().click();
for(const [route,label] of [['orders','查询订单'],['audits','搜索审计记录']]){
 test(route+' discards other households immediately and while a stale request completes',async t=>{
  const hold=Promise.withResolvers();
  t.after(hold.resolve);
  const {p}=await fixture(t,async({path,send,q,parentId:family})=>{
    if(path!==route)return false;
    if(q==='甲')await hold.promise;
    if(q==='错误')await send({message:'测试未连接'},503);
    else await send({...empty,total:42,items:[{id:'qa',action:'记录'+(q||'原户'),parentNickname:'记录'+(q||'原户'),status:'paid',amount:88,createdAt:'2026-12-27T12:00:00Z'}]});
    return true;
  });
  await go(p,route);
  await p.getByText('记录原户',{exact:true}).waitFor();
  const field=p.getByRole('textbox',{name:label});
  const request=p.waitForRequest(r=>lookupQ(r)==='甲');
  await field.fill('甲');await field.press('Enter');await request;
  const response=p.waitForResponse(r=>lookupQ(r)==='甲');
  await field.fill('乙');hold.resolve();await (await response).finished();
  await p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  assert.doesNotMatch(await p.locator('tbody').innerText(),/记录原户|记录甲/);
  assert.ok(await p.getByText('下一页',{exact:true}).isDisabled());
  await field.press('Enter');await p.getByText('记录乙',{exact:true}).waitFor();
  await field.fill('错误');await field.press('Enter');
  await p.getByText('测试未连接',{exact:true}).waitFor();
  assert.doesNotMatch(await p.locator('tbody').innerText(),/记录乙/);
 });
}
test('查找家庭资料时查询文字不放入地址或浏览器记录，清除家庭范围才显示所有订单',async t=>{
 const requested=[],parentId='route-household-713556';
 const {p}=await fixture(t,async({path,send,request})=>{
   if(!['parents','orders','children','audits','privacy-reviews'].includes(path))return false;
   requested.push({url:request.url(),path,body:request.postDataJSON()});
   if(path==='privacy-reviews')await send([{parentId,reviewTicket:'test-private',reviewOpenedAt:'2026-12-27T12:00:00Z'}]);
   else if(path==='children')await send({...empty,items:[child()],total:1});
   else await send(empty);
   return true;
 });
 for(const [screen,name,area] of [['users','搜索家长','parents'],['users','搜索孩子','children'],['audits','搜索审计记录','audits'],['orders','查询订单','orders'],['dashboard','申请号或尾号','privacy-reviews']]){
   await go(p,screen);
   const field=p.getByRole('textbox',{name});
   const q='privacyword-'+area;
   await field.fill(q);
   const done=p.waitForResponse(r=>r.request().method()!=='OPTIONS'&&new URL(r.url()).pathname.includes('/admin/'+area)&&
     (r.request().postDataJSON()?.q===q||new URL(r.url()).searchParams.get('q')===q));
   await field.press('Enter');await done;
   const lookup=requested.findLast(entry=>entry.path===area);
   assert.equal(lookup.body?.q,q);
   assert.equal(lookup.url.includes(q),false);
   assert.equal((await p.evaluate(()=>JSON.stringify(history.state))).includes(q),false);
 }
 const orders=()=>p.waitForResponse(r=>r.request().method()!=='OPTIONS'&&new URL(r.url()).pathname.includes('/admin/orders'));
 const family=orders();
 await p.getByText('核对此家庭订单',{exact:true}).click();
 await p.getByText(/仅核对家庭尾号 713556/).waitFor();
 await family;
 const linked=requested.at(-1);
 assert.equal(linked.path,'orders');
 assert.equal(linked.body.parentId,parentId);
 assert.ok(!linked.url.includes(parentId));
 assert.ok(!(await p.locator('body').innerText()).includes(parentId));
 const paid=orders();
 await p.getByLabel('按订单状态筛选').selectOption('paid');
 await paid;
 assert.equal(requested.at(-1).body.parentId,parentId);
 assert.equal(requested.at(-1).body.status,'paid');
 const full=orders();
 await click(p,'查看全部家庭订单');
 await full;
 assert.equal(new URL(requested.at(-1).url).pathname,'/api/admin/orders');
 assert.ok(!requested.at(-1).body?.parentId);
 assert.ok(!new URL(requested.at(-1).url).searchParams.has('parentId'));
});
test('family order review uses a one-time in-memory selection and never reopens it on reload',async t=>{
 const parentId='qa-private-parent-458143',queries=[];
 const {p}=await fixture(t,async({path,send,q,parentId:family})=>{
   if(path==='privacy-reviews')await send([{parentId,reviewTicket:'qa-11223344',reviewOpenedAt:'2026-12-27T00:00:00Z'}]);
   else if(path==='orders'){queries.push(family??q);await send(empty)}
   else return false;
   return true;
 });
 await go(p,'dashboard');
 await p.getByText('核对此家庭订单',{exact:true}).click();
 await p.getByRole('textbox',{name:'查询订单'}).waitFor();
 await p.waitForLoadState('networkidle');
 assert.equal(queries.at(-1),parentId);
 assert.ok(!(await p.evaluate(()=>JSON.stringify(history.state))).includes(parentId));
 assert.ok(!p.url().includes(parentId));
 const count=queries.length;
 await p.reload();
 await p.getByText(/请从核对申请重新打开/).waitFor();
 assert.equal(await p.getByRole('textbox',{name:'查询订单'}).inputValue(),'');
 assert.equal(queries.length,count);
 await p.getByLabel('按订单状态筛选').selectOption('paid');
 await p.waitForLoadState('networkidle');
 assert.equal(queries.length,count);
 const allOrders=p.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/admin/orders'));
 await p.getByRole('button',{name:'查看全部家庭订单'}).click();
 await allOrders;
 assert.deepEqual(queries,[parentId,null]);
});
test('two quick family reviews during lazy loading resolve to the last requested household only',async t=>{
  const queries=[],first=Promise.withResolvers(),release=Promise.withResolvers();
  t.after(release.resolve);
  const {p}=await fixture(t,async({path,send,q,parentId:family})=>{
   if(path==='privacy-reviews')await send(['family-A-123456','family-B-987654'].map(parentId=>({
      parentId,reviewTicket:'ticket-'+parentId,reviewOpenedAt:'2026-12-27T00:00:00Z'
    })));
    else if(path==='orders'){queries.push(family??q);await send(empty)}
    else return false;
    return true;
  });
  await go(p,'dashboard');
  await p.route('**/OrdersView-*.js',async route=>{
    first.resolve();await release.promise;await route.continue();
  });
  const buttons=p.getByRole('button',{name:'核对此家庭订单',exact:true});
  try{
    await buttons.first().click();
    await first.promise;
    await buttons.nth(1).click();
  }finally{release.resolve()}
  await p.getByRole('textbox',{name:'查询订单'}).waitFor();
  await p.waitForLoadState('networkidle');
  assert.deepEqual(queries,['family-B-987654']);
  assert.equal(await p.getByRole('textbox',{name:'查询订单'}).inputValue(),'');
  await p.getByText(/仅核对家庭尾号 987654/).waitFor();
  assert.ok(!(await p.locator('body').innerText()).includes('family-B-987654'));
});
test('new admin credentials are cleared on loss of visibility and after failed writes',async t=>{
 const {p}=await fixture(t,async({path,send,request})=>{
   if(path==='admins'&&request.method()==='GET')await send([who('qa-owner'),who('other')]);
   else if(path==='admins'||path.startsWith('admins/'))await send({message:'暂时无法保存'},409);
   else return false;
   return true;
 });
 await go(p,'admins');
 const username=p.locator('#admin-create input').first(),secret=p.locator('#admin-create input[type=password]');
 await username.fill('member');await secret.fill('sixsix');
 assert.equal(await secret.evaluate(el=>el.checkValidity()),false);
 await secret.fill('example-fixture-for-creation');await click(p,'创建管理员');
 await p.getByText('暂时无法保存',{exact:true}).waitFor();
 assert.equal(await secret.inputValue(),'');
 await secret.fill('another-temporary-fixture');
 await click(p,'修改密码');
 const reset=p.locator('dialog input');
 await reset.fill('a-different-temporary-fixture');
 await p.evaluate(()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'))});
 assert.equal(await secret.inputValue(),'');
 assert.equal(await reset.inputValue(),'');
 await p.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))});
 await reset.fill('example-fixture-for-reset');
 await click(p,'保存密码');
 await p.locator('dialog [role=alert]').waitFor();
 assert.equal(await reset.inputValue(),'');
});
test('changing your own administrator password requires a fresh login and clears the old identity',async t=>{
  const {p}=await fixture(t,async({path,send,request})=>{
    if(path==='admins')await send([who('qa-owner')]);
    else if(path==='admins/qa-owner' && request.method()==='PATCH')await send(who('qa-owner'));
    else return false;
    return true;
  });
  await go(p,'admins');
  await click(p,'修改密码');
  await p.locator('dialog input').fill('test-only-credential-change');
  await click(p,'保存密码');
  await p.getByText('密码已更新，请使用新密码登录。',{exact:true}).waitFor();
  assert.equal(await p.evaluate(()=>localStorage.getItem('wq_admin_token')||sessionStorage.getItem('wq_admin_token')),null);
  await p.goto(url+'/users');
  await p.getByRole('button',{name:'进入后台'}).waitFor();
  assert.equal(new URL(p.url()).pathname,'/login');
});
test('orders pager on failed load',async t=>{
 const {p}=await fixture(t,async({path,send,request})=>{
  if(path!=='orders')return false;
  if(new URL(request.url()).searchParams.get('page')==='2')await send({message:'第二页加载失败'},503)
  else await send({items:[{id:'order-one',parentNickname:'甲家庭',planName:'历史记录',planId:'old',amount:2600,createdAt:'2026-12-23T19:00:00.000Z',status:'paid',channel:'history',outTradeNo:'one'}],page:1,pageSize:20,total:22});return true
 });
 await go(p,'orders');await click(p,'下一页');await p.getByText('第二页加载失败').waitFor();
 assert.match(await p.locator('.pager').innerText(),/第 1 页/);
 assert.match(await p.locator('tbody').innerText(),/甲家庭/);
});
test('user search error clearing and old target',async t=>{
 const {p}=await fixture(t,async({path,q,send})=>{
  if(path!=='children')return false; if(q==='失联')await send({message:'加载失败'},503);else await send({...empty,items:[{...child(q==='乙'?'小乙':'小甲'),id:q==='乙'?'child-B':'child-A'}],total:1});return true
 });
 await click(p,'选中加分');
 const input=p.getByPlaceholder('搜索昵称 / 家长 / ID');
 await input.fill('失联'); await input.press('Enter'); await p.getByRole('alert').waitFor();
 await input.fill('乙'); await input.press('Enter'); await p.getByRole('cell',{name:'小乙',exact:true}).waitFor();
 assert.equal(await p.locator('input[list]').inputValue(),'');
 assert.equal(await p.getByRole('alert').count(),0);
 assert.equal(await p.getByRole('button',{name:'发放积分'}).isEnabled(),false);
});
for(const view of ['tasks','shop']){
 test(view+' 保留未保存修改，退出和删除均核对所选记录',async t=>{
  const values=[{id:'one',name:'花房',title:'小苗',key:'seed',metric:'attempts',reward:4,sort:3,target:1,category:'furniture',price:8,desc:'内容',active:false,expectedVersion:'b'.repeat(64)}];
  let removed;
  const {p}=await fixture(t,async({path,send,request})=>{
   if(path===view) await send(values);
   else if(path===view+'/one'&&request.method()==='DELETE'){
    removed=new URL(request.url()).searchParams.get('expectedVersion');
    values.length=0; await send({ok:true});
   }else return false;
   return true;
  });
  await go(p,view);
  const label=p.locator('#editor-form').getByLabel(view==='shop'?'名称':'标题',{exact:true});
  await label.fill('还没保存');
  let pending='';
  p.on('dialog',async d=>{pending=d.message();await (pending.includes('确认删除')?d.accept():d.dismiss())});
  await click(p,'编辑');
  assert.equal(await label.inputValue(),'还没保存');
  assert.match(pending,/未保存/);
  await click(p,'退出');
  assert.equal(await label.inputValue(),'还没保存');
  p.removeAllListeners('dialog');
  p.once('dialog',d=>d.accept()); await click(p,'编辑');
  await label.fill('修改一次');
  p.once('dialog',d=>d.dismiss());await click(p,'退出编辑');
  assert.equal(await label.inputValue(),'修改一次');
  p.once('dialog',async d=>{pending=d.message();await d.accept()});
  await click(p,'删');
  await p.getByText('已删除',{exact:true}).waitFor();
  assert.match(pending,view==='shop'?/花房/:/小苗/);
  assert.match(pending,/未保存/);
  assert.equal(removed,'b'.repeat(64));
 });
}
test('shop edit save after deletion', async t=>{
 let items=[{id:'item-X',expectedVersion:'c'.repeat(64),name:'试用椅',price:120,category:'furniture',roomAction:'{}',desc:'测试',active:false}],posts=0;
 const {p}=await fixture(t,async({path,send,request})=>{
 if(!path.startsWith('shop'))return false;
 if(request.method()==='DELETE'){items=[];await send({ok:true})}
 else if(request.method()==='POST'){posts++;items=[request.postDataJSON()];await send(items[0],201)}else await send(items);return true
 });
 await go(p,'shop');await click(p,'编辑');p.once('dialog',d=>d.accept());await click(p,'删');await p.getByText('已删除',{exact:true}).waitFor();await p.getByText('试用椅',{exact:true}).waitFor({state:'hidden'});
 assert.equal(await p.locator('#editor-form input').first().inputValue(),'');
 assert.equal(await p.locator('#editor-form').evaluate(f=>f.checkValidity()),false);
 assert.equal(posts,0);
});
test('教研导航与可见统计一致，从历史订单链接返回看板时不展示家庭数据',async t=>{
 const {p}=await fixture(t);
 await p.route('**/api/admin/me',route=>route.fulfill({json:{...who('qa-owner'),role:'EDITOR'},
   headers:{'access-control-allow-origin':url,'access-control-allow-headers':'content-type,authorization'}}));
 await go(p,'orders');
 await p.getByText('词库单词',{exact:true}).waitFor();
 assert.equal(new URL(p.url()).pathname,'/dashboard');
 assert.deepEqual(await p.locator('#admin-navigation a').evaluateAll(links=>links.map(el=>new URL(el.href).pathname)),['/dashboard','/catalog']);
 assert.doesNotMatch(await p.locator('main').innerText(),/历史订单|注册家长|孩子档案/);
});
test('新增岗位说明列明范围，取消创建超级管理员不会提交，高风险操作前先核对账号',async t=>{
 let posts=0;
 const {p}=await fixture(t,async({path,send,request})=>{
  if(path!=='admins')return false;
  if(request.method()==='POST') {posts++;await send(who('qa-reviewer'))}
  else await send([who('qa-owner')]);
  return true;
 });
 await go(p,'admins');
 const form=p.locator('#admin-create');
 await form.locator('select').selectOption('EDITOR');
 assert.match(await form.innerText(),/可.*导出/);
 await form.locator('select').selectOption('SUPER_ADMIN');
 await form.getByLabel('用户名').fill('qa-reviewer');
 await form.getByLabel('密码').fill('test-only-fifteen-plus');
 let prompt='';
 p.once('dialog',async d=>{prompt=d.message();await d.dismiss()});
 await click(p,'创建管理员');
 assert.match(prompt,/qa-reviewer/);
 assert.equal(posts,0);
 p.once('dialog',d=>d.accept());
 await click(p,'创建管理员');
 await p.getByText('管理员已创建',{exact:true}).waitFor();
 assert.equal(posts,1);
});
test('共享屏上孩子仅显示档案尾号，折起完整编号后能继续操作',async t=>{
 const id='unique-admin-child-420311';
 const {p}=await fixture(t,async({path,send})=>{
   if(path!=='children')return false;
   await send({...empty,total:1,items:[{...child(),id}]});return true;
 });
 const row=p.locator('[data-child-row]');
 assert.doesNotMatch(await row.innerText(),/unique-admin-child/);
 const control=row.getByRole('button',{name:/查看.*420311/});
 await control.click();
 assert.match(await row.innerText(),/unique-admin-child-420311/);
 await row.getByRole('button',{name:/隐藏.*编号/}).click();
 assert.doesNotMatch(await row.innerText(),/unique-admin-child/);
 await click(p,'选中加分');
 await p.getByText(/发给.*420311/).waitFor();
});
test('岗位修改有并发变更时重读，取消启用不影响已停用的账号',async t=>{
 const versions=['c'.repeat(64),'d'.repeat(64)],req=[]; let reads=0;
 const {p}=await fixture(t,async({path,send,request})=>{
   if(path==='admins'){
    const changed=reads++>0;
    await send([{...who('other'),enabled:!changed,role:changed?'SUPPORT':'EDITOR',expectedVersion:versions[+changed]}]);
   } else if(path==='admins/other'){
    req.push(request.postDataJSON());await send({message:'账号已修改，请重新核对。'},409)
   }else return false;
   return true;
 });
 await go(p,'admins');
 const role=p.getByLabel('other 的岗位');
 p.once('dialog',d=>d.accept());
 await role.selectOption('ADMIN');
 await p.getByText(/账号已修改/).waitFor();
 assert.equal(req[0].expectedVersion,versions[0]);
 await p.getByRole('button',{name:'启用',exact:true}).waitFor();
 assert.equal(await role.inputValue(),'SUPPORT');
 let text;
 p.once('dialog',async d=>{text=d.message();await d.dismiss()});
 await click(p,'启用');assert.match(text,/other/);
 assert.equal(req.length,1);
});
test('a slow admin list refresh cannot resurrect a just-disabled account',async t=>{
  const gate=Promise.withResolvers(),started=Promise.withResolvers();
  t.after(gate.resolve);
  let reads=0,enabled=true;
  const {p}=await fixture(t,async({path,request,send})=>{
    if(path==='admins/other'&&request.method()==='PATCH'){
      enabled=request.postDataJSON().enabled;
      await send({...who('other'),enabled});
      return true;
    }
    if(path!=='admins')return false;
    if(request.method()==='POST')await send(who('newfixture'),201);
    else {
      const snapshot=[who('qa-owner'),{...who('other'),enabled}];
      if(++reads>1)snapshot.push(who('newfixture'));
      if(reads===2){started.resolve();await gate.promise}
      await send(snapshot);
    }
    return true;
  });
  await go(p,'admins');
  const other=p.getByRole('row').filter({hasText:'other'});
  await other.waitFor();
  const form=p.locator('#admin-create input');
  await form.first().fill('newfixture');await form.last().fill('fixture-admin-password');
  await click(p,'创建管理员');
  await started.promise;
  p.once('dialog',d=>d.accept());await other.getByRole('button',{name:'禁用',exact:true}).click();
  await other.getByRole('button',{name:'启用',exact:true}).waitFor();
  const delayed=p.waitForResponse(r=>r.request().method()==='GET'&&r.url().endsWith('/api/admin/admins'));
  gate.resolve();
  await (await delayed).finished();
  await p.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))));
  assert.equal(enabled,false);
  assert.equal(reads,3);
  assert.equal(await other.locator('.badge').innerText(),'禁用');
});

test('a successful role change survives a list refresh failure without resending',async t=>{
  let reads=0,writes=0;
  const {p}=await fixture(t,async({path,request,send})=>{
    if(path==='admins/other'&&request.method()==='PATCH'){
      writes++;
      await send({...who('other'),role:request.postDataJSON().role});
    }else if(path==='admins'){
      if(++reads===2)await send({message:'模拟读取失败'},503);
      else await send([who('qa-owner'),{...who('other'),role:writes?'EDITOR':'ADMIN'}]);
    }else return false;
    return true;
  });
  await go(p,'admins');
  const role=p.getByLabel('other 的岗位');
  p.once('dialog',dialog=>dialog.accept());
  await role.selectOption('EDITOR');
  await p.getByText('岗位已更新',{exact:true}).waitFor();
  await p.getByRole('button',{name:'重新读取列表'}).waitFor();
  assert.equal(await role.count(),0);
  assert.equal(await p.getByRole('button',{name:'创建管理员'}).isDisabled(),true);
  await click(p,'重新读取列表');
  assert.equal(await role.inputValue(),'EDITOR');
  assert.equal(writes,1);
});

test('an impossible task cannot be enabled but an inactive draft may keep its target',async t=>{
  const posted=[];
  const {p}=await fixture(t,async({path,request,send})=>{
    if(path!=='tasks')return false;
    if(request.method()==='POST'){posted.push(request.postDataJSON());await send(posted.at(-1),201)}
    else await send(posted);
    return true;
  });
  await go(p,'tasks');
  const form=p.locator('#editor-form'),save=p.getByRole('button',{name:'保存',exact:true});
  await form.getByLabel('ID',{exact:true}).fill('demo-task');
  await form.getByLabel('任务标识').fill('demo-task');
  await form.getByLabel('标题').fill('测试');
  const target=form.locator('input[type=number]').first();
  for(const [metric,max] of [['attempts',70],['correct',70],['review_correct',40]]){
    await form.locator('select').first().selectOption(metric);
    await target.fill(String(max));assert.equal(await save.isEnabled(),true);
    await target.fill(String(max+1));assert.equal(await save.isDisabled(),true);
    assert.match(await form.getByRole('alert').innerText(),new RegExp('最多计入 '+max));
    await form.evaluate(node=>node.requestSubmit());
  }
  assert.equal(posted.length,0);
  await form.locator('select').last().selectOption('false');
  await save.click();await p.getByText('任务已保存').waitFor();
  assert.equal(posted.length,1);
  assert.equal(posted[0].active,false);
  assert.equal(posted[0].target,41);
});

test('任务按家庭计划估算，保留筛选外的草稿，不能重复使用编号或标识',async t=>{
 const records=[{id:'old',key:'lesson',metric:'attempts',sort:8,target:2,reward:5,desc:'',title:'学习两个',active:true},
  {id:'two',key:'second',metric:'correct',sort:3,target:5,reward:8,desc:'',title:'再学',active:false}];
 const {p}=await fixture(t,async({path,send})=>{if(path!=='tasks')return false;await send(records);return true;});
 await go(p,'tasks');
 const form=p.locator('#editor-form'),preview=p.locator('[data-capacity]'),save=p.getByRole('button',{name:'保存',exact:true});
 await form.getByLabel('ID',{exact:true}).fill('old');
 assert.equal(await save.isDisabled(),true);
 await form.getByLabel('ID',{exact:true}).fill('new');
 await form.getByLabel('任务标识').fill('lesson');
 assert.equal(await save.isDisabled(),true);
 await form.getByLabel('任务标识').fill('other');
 await form.getByLabel('标题').fill('今日发现');
 await form.getByLabel('目标',{exact:true}).fill('3');
 await p.getByText('按家庭计划试算').click();
 await p.getByLabel('示例新词数').fill('2');
 await p.getByLabel('示例复习上限').fill('0');
 assert.match(await preview.innerText(),/还差 1 题/);
 await p.getByLabel('示例复习上限').fill('3');
 assert.match(await preview.innerText(),/最多可计 5 题/);
 await form.locator('select').first().selectOption('review_correct');
 assert.match(await preview.innerText(),/最多可计 3 题/);
 await form.getByLabel('奖励',{exact:true}).fill('0');
 assert.match(await preview.innerText(),/合计 5 积分/);
 await p.getByLabel('查找任务').fill('再学');
 assert.equal(await p.locator('tbody tr').count(),1);
 await p.getByLabel('任务状态').selectOption('true');
 await p.getByText(/没有符合条件的任务/).waitFor();
 await click(p,'清除筛选');
 assert.equal(await p.locator('tbody tr').count(),2);
 assert.equal(await form.getByLabel('标题').inputValue(),'今日发现');
 assert.equal(await save.isEnabled(),true);
});
test('已兑换的商品禁止改错分类，下架也不能覆盖，重读冲突后仍可提取草稿', async t=>{
 let row={id:'old',name:'暖灯',category:'decor',price:8,roomAction:'{}',active:true,supported:true,boundCategory:'decor',_count:{inventory:1},expectedVersion:'a'.repeat(64)};
 const {p}=await fixture(t,async({path,request,send})=>{
  if(path!=='shop')return false;
  if(request.method()==='POST'){row={...row,name:'小灯',expectedVersion:'b'.repeat(64)};await send({message:'资料已更新。'},400)}
  else await send([row]);return true;
 });
 await go(p,'shop');await click(p,'编辑');
 const form=p.locator('#editor-form'),save=p.getByRole('button',{name:'保存',exact:true});
 await form.getByLabel('分类').selectOption('outfit');
 await form.getByLabel('上架').selectOption('false');
 assert.equal(await save.isDisabled(),true);
 await click(p,'恢复小屋分类');
 assert.equal(await save.isEnabled(),true);
 await form.getByLabel('名称').fill('新灯笼');
 await save.click(); await click(p,'重新读取列表');
 await p.getByText(/表单内容仍在/).waitFor();
 assert.equal(await save.isDisabled(),true);
 assert.equal(await form.getByLabel('名称').inputValue(),'新灯笼');
});
test('旧商品恢复可用分类，保护已兑换物品并显示可读操作',async t=>{
 const posted=[];
 const item={id:'meadow',name:'嫩芽',desc:'春日',price:10,category:'decor',boundCategory:'outfit',
   _count:{inventory:2},roomAction:'{}',active:false,supported:false,locked:true,expectedVersion:'a'.repeat(64)};
 const {p}=await fixture(t,async({path,send,request})=>{
   if(path!=='shop')return false;
   if(request.method()==='POST'){posted.push(request.postDataJSON());await send(posted.at(-1))}
   else await send([item]);
   return true;
 });
 await go(p,'shop');await click(p,'编辑');
 const form=p.locator('#editor-form'),status=form.getByLabel('上架');
 await form.getByText(/已有 2 份兑换/).waitFor({timeout:1800});
 await form.getByLabel('分类').selectOption('outfit');
 await status.selectOption('true');
 await click(p,'保存');
 await p.getByText('商品已保存').waitFor();
 assert.equal(posted[0].active,true);
 assert.equal(posted[0].category,'outfit');
 assert.equal(posted[0]._count,undefined);
});
test('an active shop item cannot be submitted with an unsupported category without explicit unlisting',async t=>{
  const posted=[];
  const {p}=await fixture(t,async({path,request,send})=>{
    if(path!=='shop')return false;
    if(request.method()==='POST'){posted.push(request.postDataJSON());await send(posted.at(-1))}
    else await send([{id:'demo-item',category:'furniture',name:'测试椅',price:10,desc:'',roomAction:'{}',supported:true,active:true}]);
    return true;
  });
  await go(p,'shop');await click(p,'编辑');
  const form=p.locator('#editor-form'),save=p.getByRole('button',{name:'保存',exact:true});
  await form.getByLabel('分类').selectOption('decor');
  assert.equal(await save.isDisabled(),true);
  await form.evaluate(node=>node.requestSubmit());
  assert.match(await form.getByRole('alert').innerText(),/未绑定/);
  await form.getByLabel('分类').selectOption('furniture');
  assert.equal(await save.isEnabled(),true);
  await form.getByLabel('分类').selectOption('decor');
  await form.getByLabel('上架').selectOption('false');
  await save.click();await p.getByText('商品已保存').waitFor();
  assert.equal(posted.length,1);
  assert.equal(posted[0].active,false);
});
test('slow creation locks only the submitted admin form',async t=>{
 const gate=Promise.withResolvers();const {p}=await fixture(t,async({path,request,send})=>{
 if(path!=='admins')return false;if(request.method()==='POST'){await gate.promise;await send({id:'opA',username:'alpha'},201)}else await send([who('qa-owner')]);return true});
 await go(p,'admins');const fields=p.locator('#admin-create input');await fields.first().fill('alpha');await fields.last().fill('temporary-fixture');await click(p,'创建管理员');
 try{assert.equal(await fields.first().isDisabled(),true)}finally{gate.resolve()}
 await p.getByText('管理员已创建').waitFor();
 assert.equal(await fields.first().isDisabled(),false);
});
test('旧的核对申请回执不明确时先重新读取，防止重复处理同一家庭',async t=>{
 let count=0,writes=0;
 const {p}=await fixture(t,async({path,send,request})=>{
   if(path==='privacy-reviews'){
     count++;
     if(count===3)await send({message:'服务暂时不可用'},503);
     else await send([{parentId:'one-family',reviewTicket:'qa-ticket',reviewSeenAt:'2026-12-08T00:00:00Z',reviewOwner:'qa-owner',reviewOpenedAt:'2026-12-07T00:00:00Z'}]);
   }else if(path==='privacy-reviews/acknowledge'){
     assert.equal(request.postDataJSON().ticket,'qa-ticket');
     assert.ok(!request.url().includes('qa-ticket'));
     writes++;await send({updated:1});
   }else return false;
   return true;
 });
 await p.goto(url+'/dashboard');
 const choice=p.getByRole('button',{name:'待补充资料，请联系服务管理员'});
 await choice.waitFor();count=2;await choice.click();
 await p.getByText('操作已保存，但清单未更新。请重新读取。').waitFor();
 assert(await choice.count()===0||await choice.isDisabled());
 assert.equal(writes,1);await p.getByRole('button',{name:'读取申请',exact:true}).click();
 await choice.waitFor();assert.equal(writes,1);
});

test('审计保留策略失败可以单独重试，地址默认遮挡且返回后台后重新遮挡',async t=>{
 let policy=0;
 const {p}=await fixture(t,async({path,send})=>{
   if(path==='audits')await send({...empty,total:1,items:[{id:'op',username:'operator',role:'ADMIN',action:'修改单元',method:'POST',path:'/api/admin/units',ip:'192.0.2.12',detail:'{}',createdAt:'2026-12-30T00:00:00Z'}]});
   else if(path==='audit-retention'){
     policy++;if(policy===1)await send({message:'稍后重试'},503);
     else await send({pending:1,days:30,ipDays:3,expired:0,addresses:0});
   }else return false;
   return true;
 });
 await go(p,'audits');await p.getByText('修改单元').waitFor();
 assert.doesNotMatch(await p.locator('body').innerText(),/192\.0\.2\.12/);
 const retry=p.getByRole('button',{name:'重新读取保留设置'});
 await retry.click();await p.getByText(/待补记 1 条/).waitFor();
 await p.getByRole('button',{name:/查看来源地址/}).click();
 assert.match(await p.locator('tbody').innerText(),/192\.0\.2\.12/);
 await p.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
 assert.doesNotMatch(await p.locator('body').innerText(),/192\.0\.2\.12/);
});

test('audit timezone',async t=>{
 const {p}=await fixture(t,async({path,send})=>{if(path!=='audits')return false;await send({...empty,total:1,items:[{id:'a',username:'operator',role:'ADMIN',action:'更新任务',method:'POST',path:'/tasks',ip:'',detail:'',createdAt:'2026-12-23T19:00:00.000Z'}]});return true});
 await go(p,'audits');await p.getByText('更新任务').waitFor();assert.match(await p.locator('tbody').innerText(),/2026-12-24 03:00:00 北京时间/);
});
test('success then failed refresh',async t=>{
 let posted=false;const {p}=await fixture(t,async({path,request,send})=>{
 if(path!=='tasks')return false;
 if(request.method()==='POST'){posted=true;await send(request.postDataJSON(),201)}
 else if(posted)await send({message:'读取列表失败'},503);
 else await send([{id:'x',title:'答三题',key:'qa_daily',desc:'今日',target:3,metric:'attempts',reward:4,sort:3,active:true}]); return true});
 await go(p,'tasks');await click(p,'编辑');await p.getByLabel('标题').fill('完成三道题');await click(p,'保存');await p.getByText('重新读取列表').waitFor();
 assert.equal(await p.getByRole('button',{name:'编辑'}).count(),0);
 assert.equal(await p.getByRole('button',{name:'保存',exact:true}).isDisabled(),true);
 posted=false;await click(p,'重新读取列表');await p.getByRole('button',{name:'编辑'}).waitFor();
});

test('stale import data after word changed within the same unit',async t=>{
 const book={id:'b',name:'第三册',publisher:'样册',volume:'上',grade:3},unit={id:'u',textbookId:'b',title:'认识同学',order:1,free:true};let data={id:'w',unitId:'u',spelling:'tree',phonetic:'',meaning:'树',example:''},posted;
 const {p}=await fixture(t,async({path,request,send})=>{
 if(path==='textbooks')await send([book]);else if(path==='units')await send([unit]);else if(path==='words'){
 if(request.method()==='POST'){posted=request.postDataJSON();data=posted;await send(data,201)}else{await send({...empty,total:1,items:[data]})}
 }else if(path==='words/import/preview')await send({unitId:'u',title:'认识同学',rows:[{before:data,after:{...data,meaning:'树木'}}],previewId:'a'.repeat(64)});
 else if(path==='words/import/publish'){data={...data,meaning:'树木'};await send({count:1},201)}
 else return false;return true});
 await go(p,'catalog');await p.getByRole('cell',{name:'tree',exact:true}).click();
 await p.locator('summary').first().click();await p.locator('textarea').fill('tree\t树木'); await click(p,'预览'); p.once('dialog',d=>d.accept());await click(p,'确认发布到当前单元');await p.getByRole('cell',{name:'树木',exact:true}).waitFor();
 assert.equal(await p.locator('#editor-wordForm input').nth(3).inputValue(),'树木');
 await p.locator('#editor-wordForm input').last().fill('A green tree.');await click(p,'保存单词');await p.getByText('单词已保存',{exact:true}).waitFor();assert.deepEqual([posted.meaning,posted.example],['树木','A green tree.']);
});

test('设备未能写入发放操作号时不提交积分',async t=>{
 let posts=0;
 const {p}=await fixture(t,async ({path,send})=>{
   if(!path.endsWith('/credit'))return;
   posts++;await send({applied:true,delta:10,balance:10});return true;
 });
 await p.getByText('选中加分').click();
 await p.evaluate(()=>{
   const set=Storage.prototype.setItem;
   Storage.prototype.setItem=function(k,value){if(!k.startsWith('wq-admin-credit:'))return set.call(this,k,value);};
 });
 await p.getByText('发放积分',{exact:true}).click();
 await p.locator('[role=alert],.receipt').first().waitFor();
 assert.equal(posts,0);assert.match(await p.locator('[role=alert]').innerText(),/没有发放/);
});

test('损坏的人工发放回单不会隐形消失，查账和发放均只在正文传递档案和操作号',async t=>{
 const writes=[],queries=[],storage='wq-admin-credit:qa-owner';
 const {p}=await fixture(t,async({path,request,send})=>{
  if(path.endsWith('/manual')||path.endsWith('/credit')){
    const credit=path.endsWith('/credit');
    const entry={body:request.postDataJSON(),url:request.url()};
    (credit?writes:queries).push(entry);
    await send(credit?{applied:true,balance:10,delta:10}:{items:[]});
    return true;
  }
  return false;
 });
 await p.evaluate(key=>sessionStorage.setItem(key,'{"eventId":'),storage);
 await p.reload();await p.getByText('选中加分').click();
 const grant=p.getByRole('button',{name:'发放积分',exact:true});
 assert.equal(await grant.isDisabled(),true);
 await p.getByText(/上次发放.*无法读取/).waitFor();
 const clear=p.getByRole('button',{name:/已核对.*清除/});
 p.once('dialog',d=>d.dismiss());await clear.click();
 assert.equal(await p.evaluate(key=>sessionStorage.getItem(key),storage),'{"eventId":');
 await p.getByText('查这位孩子的人工加分记录').click();
 await p.getByLabel('操作编号',{exact:true}).fill('op-reference');
 await click(p,'只查入账结果');
 await p.getByText(/暂未查到入账记录/).waitFor();
 assert.equal(queries[0].body.eventId,'op-reference');
 assert.equal(queries[0].body.childId,'child1');
 assert.ok(!/op-reference|child1/.test(queries[0].url));
 p.once('dialog',d=>d.accept());await clear.click();
 assert.equal(writes.length,0);
 assert.equal(await p.evaluate(key=>sessionStorage.getItem(key),storage),null);
 const reason=p.getByLabel('原因',{exact:true});
 await reason.fill('\u200b');
 assert.ok(await grant.isDisabled());
 await reason.fill('一起读完绘本');await grant.click();
 await p.getByText('发放回单').waitFor();
 assert.equal(writes.length,1);
 assert.equal(writes[0].body.childId,'child1');
 assert.ok(!writes[0].url.includes('child1'));
});
test('不完整的加分回单保留核对编号，不能误报已入账',async t=>{
 const ids=[];
 const {p}=await fixture(t,async ({path,send,request})=>{
   if(!path.endsWith('/credit'))return;
   ids.push(request.postDataJSON().eventId);
   await send(ids.length===1?{}:{applied:false,delta:10,balance:10});return true;
 });
 await p.getByText('选中加分').click();await p.getByText('发放积分',{exact:true}).click();
 await p.locator('[role=alert],.receipt').first().waitFor();assert.equal(await p.locator('.receipt').count(),0);
 await p.reload();await p.getByRole('button',{name:'核对并完成发放'}).click();
 await p.getByText('发放回单').waitFor();assert.equal(ids.length,2);assert.equal(ids[1],ids[0]);
});

test('重新选择一个孩子时清空上一人的查账日期和金额',async t=>{
 const {p}=await fixture(t,async({path,send})=>{
   if(path!=='children')return;
   await send({...empty,total:2,items:[child(),{...child(),id:'child2'}]});return true;
 });
 const choose=p.getByText('选中加分',{exact:true});
 await choose.first().click();
 await p.getByText('查这位孩子的人工加分记录').click();
 const day=p.getByLabel('按北京时间查账'),amount=p.getByLabel('按加分金额');
 await day.fill('2026-12-30');await amount.fill('75');
 await choose.last().click();
 assert.equal(await day.inputValue(),'');assert.equal(await amount.inputValue(),'');
});

test('换发放对象时必须重新填写上一人的特别金额和原因',async t=>{
 const {p}=await fixture(t,async({path,send})=>{
   if(path!=='children')return false;
   await send({...empty,total:2,items:[child(),{...child(),id:'child2'}]});return true;
 })
 const select=p.getByText('选中加分',{exact:true});
 await select.first().click();
 await p.locator('input[type=number]').first().fill('123')
 const reason=p.locator('input[maxlength="200"]').first()
 await reason.fill('仅第一人')
 await select.last().click()
 assert.equal(await p.locator('input[type=number]').first().inputValue(),'10')
 assert.equal(await reason.inputValue(),'后台手动加积分')
 await p.getByText(/发给 .*child2/).waitFor()
})
