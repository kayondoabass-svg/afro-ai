import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InstallKeyoPrompt } from './install-keyo-prompt';

let root: Root | undefined;

function setDevice(userAgent: string, maxTouchPoints = 0) {
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value: userAgent });
  Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: maxTouchPoints });
  Object.defineProperty(navigator, 'standalone', { configurable: true, value: false });
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
}

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setDevice('Desktop browser');
});
afterEach(() => {
  if (root) act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function renderPrompt() {
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root?.render(<InstallKeyoPrompt />));
  return container;
}

describe('InstallKeyoPrompt', () => {
  it('gives Android users browser-menu steps when no native prompt is available', () => {
    setDevice('Mozilla/5.0 (Linux; Android 14)');
    const container = renderPrompt();

    expect(container.textContent).toContain('Android: in Chrome');
    expect(container.querySelector('[data-testid="button-install-keyo"]')).toBeNull();
  });

  it('gives iPhone and iPad users Safari home-screen steps', () => {
    setDevice('Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)', 5);
    const container = renderPrompt();

    expect(container.textContent).toContain('open this page in Safari');
  });

  it('keeps the desktop installer path clear on computers', () => {
    const container = renderPrompt();

    expect(container.textContent).toContain('return to Afro AI');
    expect(container.textContent).toContain('computer’s download');
  });

  it('uses the browser install prompt when one is available', async () => {
    const prompt = vi.fn().mockResolvedValue(undefined);
    const installEvent = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt,
      userChoice: Promise.resolve({ outcome: 'accepted' as const }),
    });
    const container = renderPrompt();

    act(() => { window.dispatchEvent(installEvent); });
    const installButton = container.querySelector<HTMLButtonElement>('[data-testid="button-install-keyo"]');
    expect(installButton).not.toBeNull();
    expect(installEvent.defaultPrevented).toBe(true);

    await act(async () => {
      installButton?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(prompt).toHaveBeenCalledOnce();
    expect(container.querySelector('[data-testid="install-keyo-prompt"]')).toBeNull();
  });

  it('lets a user dismiss the installation guidance', () => {
    setDevice('Mozilla/5.0 (Linux; Android 14)');
    const container = renderPrompt();

    act(() => container.querySelector<HTMLButtonElement>('[data-testid="button-dismiss-install"]')?.click());
    expect(container.querySelector('[data-testid="install-keyo-prompt"]')).toBeNull();
  });
});
