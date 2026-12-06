import { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import type { PwaMobileState } from '../hooks/usePwaMobile';

interface PwaInstallBannerProps {
  pwa: PwaMobileState;
}

export function PwaInstallBanner({ pwa }: PwaInstallBannerProps) {
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem('play_pwa_banner_dismissed') === '1';
    } catch {
      return false;
    }
  });
  const [showIosGuide, setShowIosGuide] = useState(false);

  // Show ONLY on mobile browsers when NOT yet installed as standalone PWA
  if (!pwa.isMobile || pwa.isStandalonePwa || dismissed) return null;
  if (!pwa.canInstall && !pwa.isIos) return null;

  const handleDismiss = () => {
    setDismissed(true);
    try {
      sessionStorage.setItem('play_pwa_banner_dismissed', '1');
    } catch {}
  };

  return (
    <div className="mb-3 w-full max-w-full overflow-hidden rounded-2xl border border-[#E5192B]/30 bg-[#151515] px-3 py-2.5 shadow-lg">
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#E5192B] text-white">
            <Smartphone className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-bold text-white">Instalar App PLAY (PWA)</p>
            <p className="truncate text-[10px] text-neutral-400">
              Tela cheia, touch e filmes offline
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {pwa.canInstall ? (
            <button
              type="button"
              onClick={() => {
                pwa.promptInstall();
              }}
              className="inline-flex h-8 items-center gap-1 rounded-full bg-[#E5192B] px-2.5 text-[11px] font-bold text-white hover:bg-[#FF2436]"
            >
              <Download className="h-3 w-3" />
              <span>Instalar</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowIosGuide((v) => !v)}
              className="inline-flex h-8 items-center gap-1 rounded-full bg-[#E5192B] px-2.5 text-[11px] font-bold text-white hover:bg-[#FF2436]"
            >
              <span>Instalar</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dispensar aviso de instalacao"
            className="flex h-7 w-7 items-center justify-center rounded-full text-neutral-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {showIosGuide && pwa.isIos && (
        <p className="mt-2 border-t border-white/10 pt-2 text-[11px] leading-relaxed text-neutral-300">
          No Safari, toque no botao <strong className="text-white">Compartilhar</strong> na barra inferior e escolha{' '}
          <strong className="text-white">Adicionar a Tela de Inicio</strong> para abrir como aplicativo.
        </p>
      )}
    </div>
  );
}
