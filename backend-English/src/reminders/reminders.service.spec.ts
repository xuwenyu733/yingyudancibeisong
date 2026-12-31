import { Logger } from '@nestjs/common';
import { DataStore } from '../store/data.store';
import { RemindersService } from './reminders.service';

const clock = () => new Date('2026-12-29T20:30:00+08:00');

function hold<T>() {
  let release!: (value: T) => void;
  const promise = new Promise<T>((resolve) => { release = resolve; });
  return { promise, release };
}

describe('family reminder delivery with a synthetic provider', () => {
  const saved = process.env;
  beforeEach(() => {
    process.env = { ...saved, WECHAT_APPID: 'simulated', WECHAT_SECRET: 'simulated',
      WECHAT_SUBSCRIBE_TEMPLATE_ID: 'fixture', WECHAT_DEV_LOGIN: '0' };
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => { jest.restoreAllMocks(); process.env = saved; });

  type Answer = Response | Promise<Response>;
  function fixture(send: (id: string) => Answer, token?: (i: number) => Answer) {
    const sent: [string, string | null][] = [];
    const receipts = new Map<string, boolean>();
    let next = '', issued = 0;
    const claim = jest.fn((id: string) => {
      if (receipts.has(id)) return;
      receipts.set(id, false);
      return id;
    });
    const store = {
      reminderBatch: () => ({checked: 1, rows:[{parentId: next}]}),
      findParent: (id: string) => ({id, openid: id}),
      getReminder: () => ({ enabled: true, accepted: true, version: 3, reminderTime: '20:00' }),
      countUnstudiedChildren: () => 1,
      claimReminder: claim,
      finishReminder: (id: string, _owner: string, _day: string, at?: Date) => receipts.set(id, !!at),
    };
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname === '/cgi-bin/token') {
        issued++;
        return token ? token(issued) : Response.json({ access_token: 'sample-' + issued });
      }
      if (url.pathname !== '/cgi-bin/message/subscribe/send') throw Error('unexpected request');
      if (typeof init?.body !== 'string') throw Error('Expected a JSON body');
      const payload=JSON.parse(init.body) as {touser?:unknown};
      if(typeof payload.touser !== 'string') throw Error('Missing synthetic recipient');
      const owner=payload.touser;
      sent.push([owner, url.searchParams.get('access_token')]);
      return send(owner);
    });
    const service = new RemindersService(store as unknown as DataStore);
    return { sent, claim, receipts, issued: () => issued,
      run: (id: string, time=clock) => { next = id; return service.runDailyCheck(time); } };
  }

  it.each([40001, 40014, 42001])('discards rejected credential %i without repeating the first delivery', async errcode => {
    const f = fixture(id => Response.json({errcode: id==='one' ? errcode : 0}));
    expect((await f.run('one')).failed).toBe(1);
    expect((await f.run('two')).sent).toBe(1);
    expect((await f.run('one')).skipped).toBe(1);
    expect(f.sent).toEqual([['one','sample-1'],['two','sample-2']]);
  });

  it('does not invalidate a refreshed credential when a delayed failure returns the same token text', async () => {
    const slow = hold<Response>(), started = hold<void>();
    const f = fixture(id => {
      if(id==='late'){ started.release(); return slow.promise; }
      return Response.json({errcode:id==='bad'?42001:0});
    },()=>Response.json({access_token:'same-text'}));
    const late = f.run('late');
    await started.promise;
    expect((await f.run('bad')).failed).toBe(1);
    expect((await f.run('two')).sent).toBe(1);
    slow.release(Response.json({errcode:40014}));
    await late;
    expect((await f.run('three')).sent).toBe(1);
    expect(f.issued()).toBe(2);
    expect(f.sent.map(([owner])=>owner)).toEqual(['late','bad','two','three']);
  });

  it('shares one credential request and never repeats ambiguous sends or a rejected subscription', async () => {
    const gate=hold<Response>();
    const f=fixture(id=>{
      if(id==='lost') throw Error('reply lost');
      if(id==='invalid') return new Response('not json');
      return Response.json({errcode:id==='declined'?43101:0});
    },()=>gate.promise);
    const tasks=['lost','declined','invalid'].map(id=>f.run(id));
    gate.release(Response.json({access_token:'shared'}));
    await Promise.all(tasks);
    for (const id of ['lost','declined','invalid']) expect((await f.run(id)).skipped).toBe(1);
    expect((await f.run('next')).sent).toBe(1);
    expect(f.issued()).toBe(1);
    expect(f.sent).toHaveLength(4);
  });

  it('checks the selected hour again if the system clock moves before the credential reply', async()=>{
    let current=clock();
    const f=fixture(()=>Response.json({errcode:0}),()=>{
      current=new Date('2026-12-29T19:55:00+08:00');
      return Response.json({access_token:'early'});
    });
    expect(await f.run('one',()=>current)).toMatchObject({skipped:1,sent:0});
    expect(f.claim).not.toHaveBeenCalled();
    expect(f.sent).toHaveLength(0);
  });

  it('stops on closing time without reading the next page of family ids',async()=>{
    let now=clock();
    const reminderBatch=jest.fn(()=>({checked:200,due:192,rows:[{parentId:'one'}],next:'one'}));
    const store={ reminderBatch,findParent:()=>{
      now=new Date('2026-12-29T22:00:00+08:00');
      return null;
    } };
    const service=new RemindersService(store as unknown as DataStore);
    expect(await service.runDailyCheck(()=>now)).toMatchObject({checked:200,skipped:9,unscanned:191,sent:0});
    expect(reminderBatch).toHaveBeenCalledTimes(1);
  });

  it('does not consume consent when the credential endpoint is unavailable', async () => {
    const f=fixture(()=>Response.json({errcode:0}),i=>i===1 ?
      Response.json({errcode:40001},{status:503}):Response.json({access_token:'ok'}));
    expect((await f.run('one')).failed).toBe(1);
    expect(f.claim).not.toHaveBeenCalled();
    expect((await f.run('one')).sent).toBe(1);
    expect(f.sent).toHaveLength(1);
    expect(f.claim).toHaveBeenCalledWith('one','2026-12-29','20:00',3);
  });
  it('keeps consent on an inconsistent credential reply and never follows provider redirects', async () => {
    const f=fixture(()=>Response.json({errcode:0}),i=>i===1 ?
      Response.json({errcode:40001,access_token:'inconsistent'}):Response.json({access_token:'accepted'}));
    expect((await f.run('one')).failed).toBe(1);
    expect(f.claim).not.toHaveBeenCalled();
    expect((await f.run('one')).sent).toBe(1);
    expect(f.sent).toEqual([['one','accepted']]);
    const requests=jest.mocked(globalThis.fetch).mock.calls;
    expect(requests.map(([,init])=>init?.redirect)).toEqual(['error','error','error']);
  });
});
