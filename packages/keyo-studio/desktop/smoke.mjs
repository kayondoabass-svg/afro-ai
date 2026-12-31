// Used by release automation against installed packages. Never contacts a network.
import { writeFile } from 'node:fs/promises';

const within=(promise,ms,label)=>Promise.race([promise,new Promise((_,reject)=>setTimeout(()=>reject(new Error(`${label} timed out.`)),ms).unref())]);

export async function runSmokeTest({window,controller,store,modelDirectory,output}) {
  const report={passed:false,platform:process.platform,arch:process.arch};
  try {
    // The splash is dismissed only after the renderer finished initialising.
    await within(window.webContents.executeJavaScript(`new Promise(resolve => { const check = () =>
      document.getElementById('splash')?.classList.contains('done') && window.keyo ? resolve(true) : setTimeout(check, 100); check(); })`),60000,'Window');
    report.windowOpened=true;
    const state=await within(controller.load(modelDirectory),60000,'Model load');
    report.modelLoaded=Boolean(state.model);
    report.nativeAvailable=state.nativeAvailable;
    report.kernel=state.model?.cpu_kernel ?? state.model?.kernel ?? null;
    const chat=await store.create('Smoke test');
    const finished=new Promise(resolve=>controller.on('event',event=>{if(event.jobId&&['done','error'].includes(event.type))resolve(event);}));
    await controller.generate({chatId:chat.id,prompt:'a',maxTokens:2,temperature:0,mode:'completion'});
    const result=await within(finished,60000,'Generation');
    if(result.type!=='done')throw new Error(result.message || 'Generation failed.');
    report.passed=report.generated=true;
  } catch (error) { report.error=error.message; }
  if (output) await writeFile(output,JSON.stringify(report,null,2));
  console.log(JSON.stringify(report));
  return report.passed;
}
