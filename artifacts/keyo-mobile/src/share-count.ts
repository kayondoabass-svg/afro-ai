// Opt-in count for the hosted browser preview. Other hosts (a static mirror)
// have no counting service, so they never offer it.
export const canShareCounts = (host = location.hostname) => /(^|\.)(afroaigroup\.com|replit\.dev)$/.test(host);

export function operatingSystem(agent = navigator.userAgent) {
  if (/android/i.test(agent)) return 'android';
  if (/iphone|ipad|ipod/i.test(agent)) return 'ios';
  if (/windows/i.test(agent)) return 'windows';
  if (/mac os/i.test(agent)) return 'macos';
  return /linux/i.test(agent) ? 'linux' : 'other';
}

export function shareDownloadCount(modelId: string, shareCountry: boolean) {
  void fetch('/api/keyo-studio/model-downloads', {
    method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ modelId, channel: 'web', os: operatingSystem(), shareCountry }),
  }).catch(() => undefined);
}
