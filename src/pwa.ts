import { useEffect, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';

/** Chrome and Edge only; not in the DOM typings */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
export type InstallState = 'ready' | 'ios' | 'none';

const HOUR = 3600_000;
const isInstalled = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
// An iPad reports itself as a Mac with a touch screen
const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes('Mac') && navigator.maxTouchPoints > 1);

/** Offline copy of the app. A new version waits until the user agrees, so nothing reloads in the middle of work. */
export function useInstalledApp() {
  const [installEvent, setInstallEvent] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(isInstalled);
  const { needRefresh: [updateReady, setUpdateReady], updateServiceWorker } = useRegisterSW({
    onRegisteredSW(_url, reg) {
      // An installed app can stay open for days
      if (reg) window.setInterval(() => void (navigator.onLine && reg.update().catch(() => {})), HOUR);
    },
  });

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as InstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setInstallEvent(null);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const installState: InstallState = installed ? 'none' : installEvent ? 'ready' : isIos() ? 'ios' : 'none';
  return {
    installState,
    install: async () => {
      // The browser lets each event ask only once
      setInstallEvent(null);
      await installEvent?.prompt();
    },
    updateReady,
    update: () => void updateServiceWorker(),
    updateLater: () => setUpdateReady(false),
  };
}
