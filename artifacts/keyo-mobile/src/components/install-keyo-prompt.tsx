import { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';

type InstallChoice = { outcome: 'accepted' | 'dismissed'; platform?: string };
type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<InstallChoice>;
};

type ManualInstallDevice = 'android' | 'apple' | 'desktop';

function isStandalone() {
  const mediaStandalone = typeof window.matchMedia === 'function'
    && window.matchMedia('(display-mode: standalone)').matches;
  const appleStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return mediaStandalone || appleStandalone;
}

function getManualInstallDevice(): ManualInstallDevice {
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return 'apple';
  return 'desktop';
}

export function InstallKeyoPrompt() {
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [manualDevice, setManualDevice] = useState<ManualInstallDevice>('desktop');
  const [installed, setInstalled] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    setManualDevice(getManualInstallDevice());
    setInstalled(isStandalone());

    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setInstallPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  async function install() {
    const prompt = installPrompt;
    if (!prompt) return;
    setInstallPrompt(null);
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      if (choice.outcome === 'accepted') setInstalled(true);
    } catch {
      // The browser owns the install UI. Manual browser steps remain available below.
    }
  }

  if (installed || dismissed || (!installPrompt && !manualDevice)) return null;

  return (
    <aside
      role="region"
      aria-label="Install KEYO on your device"
      className="border-b bg-[#d5ed77]/20 px-3 py-2.5 sm:px-5"
      data-testid="install-keyo-prompt"
    >
      <div className="mx-auto max-w-screen-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="k-eyebrow mb-1 text-primary">Add KEYO to your home screen</p>
            <p className="text-sm leading-snug text-muted-foreground">
            Your conversations and downloaded models stay in this browser on this device. Models download separately, about 1 GB.
            </p>
          </div>
          <button
            type="button"
            className="k-btn k-btn-quiet min-h-11 min-w-11 shrink-0 !px-2"
            onClick={() => setDismissed(true)}
            aria-label="Dismiss install instructions"
            data-testid="button-dismiss-install"
          >
            <X size={16} />
          </button>
        </div>
        <div className="mt-1 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          {manualDevice === 'android' && !installPrompt && (
            <p className="text-xs leading-snug text-muted-foreground">
              Android: in Chrome, tap the menu, then choose Install app or Add to Home screen.
            </p>
          )}
          {manualDevice === 'apple' && (
            <p className="text-xs leading-snug text-muted-foreground">
              iPhone or iPad: open this page in Safari, tap Share, then Add to Home Screen.
            </p>
          )}
          {manualDevice === 'desktop' && !installPrompt && (
            <p className="text-xs leading-snug text-muted-foreground">
              On a computer, use your browser’s install option if available. For the full desktop app, return to Afro AI and choose your computer’s download.
            </p>
          )}
        </div>
        {installPrompt && (
          <button
            type="button"
            className="k-btn k-btn-primary min-h-11 shrink-0"
            onClick={() => void install()}
            data-testid="button-install-keyo"
          >
            <Download size={16} />
            Install KEYO
          </button>
        )}
      </div>
    </aside>
  );
}
