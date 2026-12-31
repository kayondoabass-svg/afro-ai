const { app, BrowserWindow, ipcMain, dialog, nativeTheme } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

app.setName('KEYO Studio');
// Release check only: --keyo-smoke-test=<model folder> --keyo-smoke-out=<file>.
// It loads a local model, generates, reports and exits using a throwaway profile.
const argument=name=>process.argv.find(value=>value.startsWith(`--${name}=`))?.slice(name.length+3);
const smokeModel=argument('keyo-smoke-test');
if (smokeModel) app.setPath('userData',require('node:fs').mkdtempSync(path.join(require('node:os').tmpdir(),'keyo-smoke-')));
app.enableSandbox();
if (!app.requestSingleInstanceLock()) app.quit();
let window, controller, closing=false;
const index=path.join(__dirname,'renderer/index.html');
const trustedUrl=url => {
  try { const parsed=new URL(url); parsed.hash=''; return parsed.href === pathToFileURL(index).href; }
  catch { return false; }
};
const trusted=event => !!window && event.sender === window.webContents &&
  event.senderFrame === window.webContents.mainFrame && trustedUrl(event.senderFrame.url);
const allowed=new Set(['setUIPreferences','state','chooseModel','chooseGguf','unloadModel','listChats','createChat','getChat','renameChat','deleteChat','generate','cancel','listModels','freeSpace','downloadModel','cancelDownload','loadDownloaded','removeModel']);

app.whenReady().then(async () => {
  const [{ChatStore},{DesktopController},{ModelLibrary},{catalogs},{shareDownloadCount}] = await Promise.all([import('./store.mjs'),import('./controller.mjs'),import('../src/model-library.mjs'),import('./renderer/locales/catalogs.mjs'),import('../src/share-count.mjs')]);
  let language = app.getLocale().split("-")[0];
  if (!Object.hasOwn(catalogs, language)) language = "en";
  const t = (key, values = {}) => (catalogs[language][key] ?? catalogs.en[key] ?? key)
    .replace(/\{([^}]+)\}/g, (_, name) => String(values[name] ?? ""));
  const store=await new ChatStore(path.join(app.getPath('userData'),'conversations')).init();
  controller=new DesktopController(store);
  const library=new ModelLibrary(path.join(app.getPath('userData'),'models'));
  library.on('event',event=>{if(window&&!window.isDestroyed())window.webContents.send('keyo:event',event);});
  app.on('before-quit',()=>library.cancel());
  ipcMain.handle('keyo:call',async (event,method,payload) => {
    if (!trusted(event) || !allowed.has(method)) return {ok:false,error:'Desktop operation denied.'};
    try {
      let value;
      if (method === 'setUIPreferences') {
        if (!payload || !Object.hasOwn(catalogs, payload.language) ||
            !['system','light','dark'].includes(payload.appearance)) throw new Error('Invalid interface preferences.');
        language = payload.language;
        nativeTheme.themeSource = payload.appearance;
      }
      else if (method === 'state') value=controller.state();
      else if(method==='listModels')value=await library.list();
      else if(method==='freeSpace')value=await library.freeSpace();
      else if(method==='cancelDownload')library.cancel();
      else if(method==='downloadModel'){
        const model=library.model(payload);
        const description = t(model.id === 'qwen25-05b-instruct' ? 'library.catalogDescription.small' : 'library.catalogDescription.large');
        const answer=await dialog.showMessageBox(window,{type:'question',buttons:[t('dialog.cancel'),t('native.acceptDownload')],defaultId:0,cancelId:0,
          checkboxLabel:t('native.shareCount'),checkboxChecked:false,
          title:t('native.downloadTitle'),message:t('native.downloadMessage',{name:model.name}),
          detail:t('native.downloadDetail',{license:model.license,source:`https://huggingface.co/${model.repository}`,size:(model.files.reduce((n,f)=>n+f.bytes,0)/1024**3).toFixed(2),description})});
        if(answer.response===1){
          value=await library.download(payload,{acceptLicense:true});
          if(answer.checkboxChecked)void shareDownloadCount(model.id,{channel:'desktop',platform:process.platform});
        }
      }else if(method==='loadDownloaded')value=await controller.load(await library.verifiedPath(payload));
      else if(method==='removeModel'){
        library.model(payload);
        if(controller.state().model?.id===payload)throw new Error('Unload this model before deleting its files.');
        const answer=await dialog.showMessageBox(window,{type:'warning',buttons:[t('dialog.cancel'),t('model.deleteFiles')],defaultId:0,cancelId:0,
          title:t('native.deleteTitle'),message:t('native.deleteMessage'),detail:t('native.deleteDetail')});
        if(answer.response===1)await library.remove(payload,{confirmed:true});
      }
      else if (method === 'chooseModel') {
        if (controller.state().busy || controller.loading) throw new Error('Finish or cancel the current operation first.');
        const result=await dialog.showOpenDialog(window,{title:t('native.folderTitle'),properties:['openDirectory']});
        value=result.canceled ? controller.state() : await controller.load(result.filePaths[0]);
      } else if (method === 'chooseGguf') {
        if (controller.state().busy || controller.loading) throw new Error('Finish or cancel the current operation first.');
        const result=await dialog.showOpenDialog(window,{title:'Choose GGUF model file',properties:['openFile'],filters:[{name:'GGUF Models',extensions:['gguf']}]});
        value=result.canceled ? controller.state() : await controller.load(result.filePaths[0]);
      } else if (method === 'unloadModel') value=await controller.unload();
      else if (method === 'listChats') value=await store.list();
      else if (method === 'createChat') value=await store.create(payload);
      else if (method === 'getChat') value=await store.get(payload);
      else if (method === 'renameChat') value=await store.rename(payload?.id,payload?.title);
      else if (method === 'deleteChat') {
        if (controller.active?.chatId === payload) throw new Error('Cancel generation before deleting this conversation.');
        await store.remove(payload);
      } else if (method === 'generate') value=await controller.generate(payload);
      else if (method === 'cancel') controller.cancel();
      return {ok:true,value};
    } catch (error) { return {ok:false,error:error.message}; }
  });
  const createWindow=() => {
    window=new BrowserWindow({width:1280,height:850,minWidth:540,minHeight:600,show:false,title:'KEYO Studio',icon:path.join(__dirname,'icon.png'),backgroundColor:'#17100a',
      webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true}});
    window.setMenuBarVisibility(false);
    window.webContents.setWindowOpenHandler(() => ({action:'deny'}));
    window.webContents.on('will-navigate',(event,url) => { if (!trustedUrl(url)) event.preventDefault(); });
    window.webContents.session.setPermissionRequestHandler((_contents,_permission,callback) => callback(false));
    window.webContents.session.setPermissionCheckHandler(() => false);
    // Renderer/model execution cannot network. Explicit downloads run only in
    // the trusted main process against the pinned model-host allowlist.
    window.webContents.session.webRequest.onBeforeRequest((details,callback) => {
      callback({cancel:/^(https?|wss?|ftp):/i.test(details.url)});
    });
    window.once('ready-to-show',() => window.show());
    window.loadFile(index);
    window.on('closed',() => { window=null; });
  };
  controller.on('event',event => { if (window && !window.isDestroyed()) window.webContents.send('keyo:event',event); });
  createWindow();
  if (smokeModel) {
    const {runSmokeTest}=await import('./smoke.mjs');
    const passed=await runSmokeTest({window,controller,store,modelDirectory:smokeModel,output:argument('keyo-smoke-out')});
    await controller.close();
    app.exit(passed?0:1);
    return;
  }
  app.on('activate',() => { if (!window) createWindow(); });
  app.on('second-instance',() => { if (window) { if (window.isMinimized()) window.restore(); window.focus(); } });
}).catch(error => { dialog.showErrorBox('KEYO Studio could not start',error.message); app.exit(1); });
app.on('window-all-closed',() => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit',event => {
  if (closing || !controller) return;
  event.preventDefault(); closing=true;
  controller.close().finally(() => app.quit());
});
