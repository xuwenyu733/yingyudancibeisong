// Run with a real browser database, incomplete HTTP metadata, and an offline
// second document. No fixture answer or personal data is sent to the server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripTypeScriptTypes } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const base = new URL('../../backend-English/src/',import.meta.url);
const read = file => JSON.parse(readFileSync(new URL(file,base),'utf8'));
const lessons = read('data/lesson-speech-v1.json');
const [,,,example,word,sentence] = lessons.find(row => row[1]==='morning');
const library = new Map();
for (const [bundle,rows] of Object.entries(read('pronunciation/media/index.json'))) {
  for (const [id,offset,length] of rows) {
    if (id !== word && id !== sentence) continue;
    const data = readFileSync(new URL('pronunciation/media/' + bundle + '.mp3',base));
    library.set('/api/pronunciation/' + id + '.mp3',data.subarray(offset,offset+length));
  }
}
const script = stripTypeScriptTypes(readFileSync(new URL('../../packages/learning-core/browser-audio.ts',import.meta.url),'utf8'));
test('after a reload, an offline child can replay verified words and examples despite a blocked cache', async t => {
  assert.equal(library.size,2);
  const requested = [];
  const server = createServer((req,res)=>{
    if (req.url === '/') return res.writeHead(200,{'content-type':'text/html'}).end('<button>Play</button>');
    if (req.url === '/voice.js') return res.writeHead(200,{'content-type':'text/javascript'}).end(script);
    const bytes = library.get(req.url);
    if (!bytes) return res.writeHead(404).end();
    requested.push(req.url);
    // A chunked media response has no Content-Length.
    res.writeHead(200,{'content-type':'audio/mpeg','cache-control':'no-store'});
    res.write(bytes.subarray(0,120));
    res.end(bytes.subarray(120));
  });
  await new Promise((resolve,reject)=>{server.on('error',reject);server.listen(0,'127.0.0.1',resolve);});
  t.after(()=>server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({executablePath:process.env.QA_CHROMIUM_EXECUTABLE || undefined});
  t.after(()=>browser.close());
  const context = await browser.newContext();
  await context.addInitScript(()=>{
    Cache.prototype.put = async () => { throw new DOMException('Storage full','QuotaExceededError'); };
    window.finished = [];
    const Media = window.Audio;
    window.Audio = class extends Media {
      constructor(...args) {
        super(...args);
        this.addEventListener('ended',()=>window.finished.push([this.src.startsWith('blob:'),this.playbackRate]));
      }
    };
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  await page.goto(origin);
  const packet = { spelling:'morning', example, audioUrl:'pronunciation/'+word+'.mp3',exampleAudioUrl:'pronunciation/'+sentence+'.mp3' };
  async function prepare() {
    return page.evaluate(async item=>{
      const { prepareBrowserAudio } = await import('/voice.js');
      return new Promise(resolve=>prepareBrowserAudio([item],'/api',s=>{
        if(s.state !== 'loading')resolve(s);
      }));
    },packet);
  }
  const ready = {state:'ready',total:2,saved:2};
  assert.deepEqual(await prepare(),ready);
  assert.equal(requested.length,2);
  await page.reload();
  await page.evaluate(async()=>{window.voice=await import('/voice.js');});
  await context.setOffline(true);
  assert.deepEqual(await prepare(),ready);
  for (const [url,speed] of [[packet.audioUrl,0.8],[packet.exampleAudioUrl,1]]) {
    await page.evaluate(({url,speed})=>{
      document.querySelector('button').onclick=()=>window.voice.playBrowserAudio(
        {spelling:'morning',audioUrl:location.origin+'/api/'+url},
        ()=>window.failure=true,undefined,speed,location.origin+'/api');
    },{url,speed});
    await page.getByRole('button').click();
    await page.waitForFunction(n=>window.failure||window.finished.length===n,speed===1?2:1);
    assert.equal(await page.evaluate(()=>!!window.failure),false);
  }
  assert.deepEqual(await page.evaluate(()=>window.finished),[[true,0.8],[true,1]]);
  assert.equal(requested.length,2);
  await context.close();
});
