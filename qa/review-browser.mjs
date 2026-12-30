import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';

// Windows WebKit can retain the audio network process when many intercepted
// contexts share one browser. Keep the groups small and unload before closing.
export async function startBrowser(t) {
  const engine=process.env.QA_H5_ENGINE==='webkit'?webkit:chromium;
  if (engine===webkit && process.platform==='win32') {
    // Detached WebKit network helpers can retain a copy of an exited worker's
    // pipes. Release only this runner's inherited pipes after a clean OS exit.
    const server=await webkit.launchServer({host:'127.0.0.1'});
    const worker=server.process();
    let browser;
    t.after(async()=>{
      try { await browser?.close(); }
      finally {
        let done=false;
        const releasePipes=code=>{
          if(code!==0)return;
          setTimeout(()=>{
            if(!done)for(const pipe of worker.stdio)pipe?.destroy?.();
          },1200).unref();
        };
        if(worker.exitCode!==null)releasePipes(worker.exitCode);
        else worker.once('exit',releasePipes);
        try { await server.close(); } finally { done=true; }
        assert.equal(worker.exitCode,0,'WebKit worker did not exit successfully');
      }
    });
    browser=await webkit.connect(server.wsEndpoint());
    return browser;
  }
  const browser=await engine.launch(engine===chromium?{executablePath:process.env.QA_CHROMIUM_EXECUTABLE||undefined}:{});
  t.after(()=>browser.close());
  return browser;
}
