// Guided first launch: offer one small starter model, then open a chat.
// Downloads, licence confirmation and checksum checks stay in the model library.
export const STARTER_MODEL_ID = "qwen25-05b-instruct";
export const DISMISSED_KEY = "keyo-studio.first-run.dismissed";
const DISK_MARGIN = 64 * 1024 ** 2;
const gigabytes = bytes => (bytes / 1e9).toFixed(1);

export function firstRunView({ models, freeBytes, dismissed, hasModel }) {
  const model = models.find(item => item.id === STARTER_MODEL_ID);
  // Anyone who already has a model (downloaded or loaded) is past first run.
  if (dismissed || hasModel || !model || models.some(item => item.installed)) return { visible: false };
  // A partial download already occupies space, so the library rechecks what remains.
  const lowSpace = !model.resumable && Number.isFinite(freeBytes) && freeBytes < model.bytes + DISK_MARGIN;
  return {
    visible: true, model, lowSpace,
    size: gigabytes(model.bytes),
    free: Number.isFinite(freeBytes) ? gigabytes(freeBytes) : null,
    action: model.resumable ? "resume" : "start",
  };
}

export async function initializeFirstRun({ bridge, t, onReady, document: doc = globalThis.document, window: win = globalThis.window, storage = globalThis.localStorage }) {
  const get = id => doc.getElementById(id);
  const card = get("first-run");
  const start = get("first-run-start"), skip = get("first-run-skip"), cancel = get("first-run-cancel");
  const status = get("first-run-status"), progress = get("first-run-progress");
  let view = { visible: false }, busy = false, failed = false, statusMessage = null;

  const read = () => { try { return storage?.getItem(DISMISSED_KEY) === "1"; } catch { return false; } };
  const say = (key, values = {}) => { statusMessage = key ? { key, values } : null; paintStatus(); };
  const sayRaw = text => { statusMessage = { text }; paintStatus(); };
  function paintStatus() {
    if (!statusMessage) status.textContent = "";
    else if (statusMessage.text) status.textContent = statusMessage.text;
    else {
      const values = { ...statusMessage.values };
      if (values.phase) values.phase = t(`library.phase.${values.phase}`);
      status.textContent = t(statusMessage.key, values);
    }
  }
  function paint() {
    card.hidden = !view.visible;
    if (!view.visible) return;
    const { model } = view;
    get("first-run-model").textContent = t("firstRun.details", { name: model.name, size: view.size, license: model.license });
    get("first-run-source").textContent = t("firstRun.source", { source: `huggingface.co/${model.repository}` });
    get("first-run-space").textContent = view.free === null ? ""
      : t(view.lowSpace ? "firstRun.noSpace" : "firstRun.space", { free: view.free, size: view.size });
    start.textContent = t(failed || view.lowSpace ? "firstRun.retry" : view.action === "resume" ? "model.resume" : "firstRun.start");
    start.disabled = busy;
    skip.disabled = busy;
    paintStatus();
  }
  async function refresh(hasModel = false) {
    const [models, freeBytes] = await Promise.all([bridge.listModels(), bridge.freeSpace()]);
    view = firstRunView({ models, freeBytes, dismissed: read(), hasModel });
    paint();
  }
  async function run() {
    busy = true; failed = false; say(null); paint();
    try {
      // Recheck first, so freeing disk space and retrying is enough.
      await refresh();
      if (!view.visible || view.lowSpace) return;
      const id = view.model.id;
      say("library.downloadAwait"); cancel.hidden = false;
      const result = await bridge.downloadModel(id);
      cancel.hidden = true; progress.hidden = true;
      if (!result) { say("library.downloadNotStarted"); return; }
      await load();
    } catch (error) {
      failed = true;
      sayRaw(error.message);
    } finally {
      busy = false; cancel.hidden = true; progress.hidden = true; paint();
    }
  }
  async function load() {
    start.dataset.downloaded = "true";
    say("library.checking");
    const state = await bridge.loadDownloaded(STARTER_MODEL_ID);
    view = { visible: false }; paint();
    win.dispatchEvent(new win.CustomEvent("keyo:models-changed"));
    await onReady(state);
  }
  async function retryLoad() {
    busy = true; failed = false; paint();
    try { await load(); }
    catch (error) { failed = true; sayRaw(error.message); }
    finally { busy = false; paint(); }
  }

  start.addEventListener("click", () => {
    if (busy) return undefined;
    return start.dataset.downloaded === "true" ? retryLoad() : run();
  });
  skip.addEventListener("click", () => {
    try { storage?.setItem(DISMISSED_KEY, "1"); } catch {}
    view = { visible: false }; paint();
  });
  cancel.addEventListener("click", () => bridge.cancelDownload().catch(error => sayRaw(error.message)));
  bridge.onEvent(event => {
    // A model loaded from elsewhere in the app ends first run.
    if (event.type === "state" && event.state.model && !busy) { view = { visible: false }; paint(); }
    if (event.type !== "download" || !busy || event.error) return;
    progress.hidden = false; progress.max = event.total; progress.value = event.received ?? 0;
    say("library.status", { phase: event.phase, percent: Math.round(100 * (event.received ?? 0) / event.total), file: event.file || "" });
  });
  win.addEventListener("keyo:localechange", paint);
  try {
    const state = await bridge.state();
    if (state.mode !== "preview") await refresh(Boolean(state.model));
  } catch {
    // The model library panel reports the same error; never block the workspace.
    card.hidden = true;
  }
}
