import { useCallback, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export interface PwaMobileState {
  isMobile: boolean;
  isStandalonePwa: boolean;
  isMobileOrPwa: boolean;
  isIos: boolean;
  canInstall: boolean;
  promptInstall: () => Promise<boolean>;
}

function detectIsMobile(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const uaMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(ua);
  const coarsePointer =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const narrowViewport = window.innerWidth <= 820;
  return uaMobile || (coarsePointer && narrowViewport) || narrowViewport;
}

function detectIsStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const mqStandalone =
    typeof window.matchMedia === 'function' &&
    (window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: fullscreen)').matches);
  const iosStandalone = Boolean((navigator as unknown as { standalone?: boolean }).standalone);
  return mqStandalone || iosStandalone;
}

function detectIsIos(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /iPhone|iPad|iPod/i.test(ua);
}

export function usePwaMobile(): PwaMobileState {
  const [isMobile, setIsMobile] = useState<boolean>(detectIsMobile);
  const [isStandalonePwa, setIsStandalonePwa] = useState<boolean>(detectIsStandalone);
  const [isIos] = useState<boolean>(detectIsIos);
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    const update = () => {
      setIsMobile(detectIsMobile());
      setIsStandalonePwa(detectIsStandalone());
    };

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setIsStandalonePwa(true);
    };

    window.addEventListener('resize', update);
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const promptInstall = useCallback(async (): Promise<boolean> => {
    if (!deferredPrompt) return false;
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setDeferredPrompt(null);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }, [deferredPrompt]);

  return {
    isMobile,
    isStandalonePwa,
    isMobileOrPwa: isMobile || isStandalonePwa,
    isIos,
    canInstall: Boolean(deferredPrompt) && !isStandalonePwa,
    promptInstall,
  };
}
