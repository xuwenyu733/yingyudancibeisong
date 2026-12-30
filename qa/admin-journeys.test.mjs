import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { chromium } from 'playwright';

let browser,server,url;
const who = name => ({id:name,username:name,role:name==='operator'?'ADMIN':'SUPER_ADMIN',enabled:true});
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
    const path=target.pathname.slice('/api/admin/'.length);
    const headers={'access-control-allow-origin':url,'access-control-allow-headers':'content-type,authorization','access-control-allow-methods':'POST, GET, PATCH, DELETE, OPTIONS'};
    const send=(json,status=200)=>route.fulfill({status,headers,json});
    if(request.method()==='OPTIONS')return send({});
    const user=request.headers().authorization?.split(' ')[1];
    if(path==='auth/login'){
      const {username}=request.postDataJSON();return send({token:username,user:who(username)});
    }
    if(path==='me') return send(who(user));
    if(path==='dashboard')return send({parents:1,children:1,words:1,orders:0,paidOrders:0,orderByStatus:[],last7Days:[],recentAudits:[]});
    if(await custom?.({route,path,request,send,user,q:target.searchParams.get('q')}))return;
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
  const first=p.waitForRequest(r=>new URL(r.url()).searchParams.get('q')==='甲');
  await field.fill('甲');await field.press('Enter');await first;
  const response=p.waitForResponse(r=>new URL(r.url()).searchParams.get('q')==='甲');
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
  const older=p.waitForRequest(r=>new URL(r.url()).searchParams.get('q')==='甲');
  await field.fill('甲');await field.press('Enter');await older;
  const finished=p.waitForResponse(r=>new URL(r.url()).searchParams.get('q')==='甲');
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
  const {p}=await fixture(t,async({path,send,q})=>{
    if(path!==route)return false;
    if(q==='甲')await hold.promise;
    if(q==='错误')await send({message:'测试未连接'},503);
    else await send({...empty,total:42,items:[{id:'qa',action:'记录'+(q||'原户'),parentNickname:'记录'+(q||'原户'),status:'paid',amount:88,createdAt:'2026-12-27T12:00:00Z'}]});
    return true;
  });
  await go(p,route);
  await p.getByText('记录原户',{exact:true}).waitFor();
  const field=p.getByRole('textbox',{name:label});
  const request=p.waitForRequest(r=>new URL(r.url()).searchParams.get('q')==='甲');
  await field.fill('甲');await field.press('Enter');await request;
  const response=p.waitForResponse(r=>new URL(r.url()).searchParams.get('q')==='甲');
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
test('family order review uses a one-time in-memory selection and never reopens it on reload',async t=>{
 const parentId='qa-private-parent-458143',queries=[];
 const {p}=await fixture(t,async({path,send,q})=>{
   if(path==='privacy-reviews')await send([{parentId,reviewTicket:'qa-11223344',reviewOpenedAt:'2026-12-27T00:00:00Z'}]);
   else if(path==='orders'){queries.push(q);await send(empty)}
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
  const {p}=await fixture(t,async({path,send,q})=>{
   if(path==='privacy-reviews')await send(['family-A-123456','family-B-987654'].map(parentId=>({
      parentId,reviewTicket:'ticket-'+parentId,reviewOpenedAt:'2026-12-27T00:00:00Z'
    })));
    else if(path==='orders'){queries.push(q);await send(empty)}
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
  assert.equal(await p.getByRole('textbox',{name:'查询订单'}).inputValue(),'family-B-987654');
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
test('shop edit save after deletion', async t=>{
 let items=[{id:'item-X',name:'试用椅',price:120,category:'furniture',roomAction:'{}',desc:'测试',active:false}],posts=0;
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
  await other.getByRole('button',{name:'禁用',exact:true}).click();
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
