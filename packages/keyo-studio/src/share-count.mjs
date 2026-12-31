// Opt-in only. Sends the pinned catalogue ID, channel and operating system of a
// finished download. Never paths, filenames, prompts or identifiers. Imported
// local models never reach this function.
export const COUNT_URL = 'https://afroaigroup.com/api/keyo-studio/model-downloads';
const systems = {win32:'windows', darwin:'macos', linux:'linux', android:'android'};

export async function shareDownloadCount(modelId, {channel, platform, shareCountry = false, request = fetch}) {
  try {
    await request(COUNT_URL, {method:'POST', redirect:'error', signal:AbortSignal.timeout(3000),
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({modelId, channel, os:systems[platform] ?? 'other', shareCountry})});
  } catch { /* A count must never affect a download. */ }
}
