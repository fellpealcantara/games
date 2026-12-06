import { HelpCircle, Keyboard, Settings, Smartphone, X } from 'lucide-react';
import { motion } from 'motion/react';
import type { StreamingSettings, SubtitleLang } from '../types/streaming';
import {
  MODAL_BACKDROP_VARIANTS,
  MODAL_PANEL_VARIANTS,
  SPRING_SNAPPY,
  TAP_BUTTON,
} from '../utils/motion';

interface StreamingSettingsHelpModalProps {
  mode: 'settings' | 'help' | null;
  settings: StreamingSettings;
  isMobileOrPwa?: boolean;
  onUpdateSettings: (next: StreamingSettings) => void;
  onClose: () => void;
}

export function StreamingSettingsHelpModal({
  mode,
  settings,
  isMobileOrPwa = false,
  onUpdateSettings,
  onClose,
}: StreamingSettingsHelpModalProps) {
  if (!mode) return null;

  return (
    <motion.div
      variants={MODAL_BACKDROP_VARIANTS}
      initial="initial"
      animate="animate"
      exit="exit"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="stream-utility-title"
      onClick={onClose}
    >
      <motion.div
        variants={MODAL_PANEL_VARIANTS}
        initial="initial"
        animate="animate"
        exit="exit"
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-[22px] border border-white/10 bg-[#141414] p-6 shadow-2xl store-scroll"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/[0.08] pb-4">
          <div className="flex items-center gap-2.5">
            {mode === 'settings' ? (
              <Settings className="h-5 w-5 text-[#FF2A3B]" aria-hidden="true" />
            ) : (
              <HelpCircle className="h-5 w-5 text-[#FF2A3B]" aria-hidden="true" />
            )}
            <h2 id="stream-utility-title" className="text-base font-bold text-white">
              {mode === 'settings' ? 'Configuracoes de Streaming' : 'Ajuda e Atalhos do Player'}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar modal"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-neutral-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {mode === 'settings' ? (
          <div className="mt-5 space-y-5">
            {/* Autoplay Next Episode */}
            <div className="flex items-center justify-between gap-4 rounded-xl bg-[#1C1C1C] p-3.5">
              <div>
                <div className="text-sm font-semibold text-white">Proximo episodio automatico</div>
                <p className="mt-0.5 text-xs text-neutral-400">
                  Inicia automaticamente o proximo episodio ao final da contagem regressiva.
                </p>
              </div>
              <motion.button
                type="button"
                role="switch"
                whileTap={TAP_BUTTON}
                aria-checked={settings.autoplayNextEpisode}
                aria-label="Alternar proximo episodio automatico"
                onClick={() =>
                  onUpdateSettings({
                    ...settings,
                    autoplayNextEpisode: !settings.autoplayNextEpisode,
                  })
                }
                className={`relative flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                  settings.autoplayNextEpisode ? 'justify-end bg-[#E5192B]' : 'justify-start bg-[#333333]'
                }`}
              >
                <motion.span
                  layout
                  transition={SPRING_SNAPPY}
                  className="block h-5 w-5 rounded-full bg-white shadow"
                />
              </motion.button>
            </div>

            {/* Default Subtitles */}
            <div className="space-y-2">
              <label
                htmlFor="default-subtitles-select"
                className="block text-xs font-semibold text-neutral-300"
              >
                Legenda padrao
              </label>
              <select
                id="default-subtitles-select"
                value={settings.defaultSubtitles}
                onChange={(e) =>
                  onUpdateSettings({
                    ...settings,
                    defaultSubtitles: e.target.value as SubtitleLang,
                  })
                }
                className="w-full rounded-xl border border-white/10 bg-[#1C1C1C] px-3.5 py-2.5 text-sm text-white focus:border-[#E5192B] focus:outline-none"
              >
                <option value="pt">Portugues (BR)</option>
                <option value="en">English</option>
                <option value="es">Espanol</option>
                <option value="off">Desativado</option>
              </select>
            </div>

            {/* Preferred Video Quality */}
            <div className="space-y-2">
              <label
                htmlFor="video-quality-select"
                className="block text-xs font-semibold text-neutral-300"
              >
                Qualidade de video preferida
              </label>
              <select
                id="video-quality-select"
                value={settings.preferredQuality}
                onChange={(e) =>
                  onUpdateSettings({
                    ...settings,
                    preferredQuality: e.target.value as StreamingSettings['preferredQuality'],
                  })
                }
                className="w-full rounded-xl border border-white/10 bg-[#1C1C1C] px-3.5 py-2.5 text-sm text-white focus:border-[#E5192B] focus:outline-none"
              >
                <option value="4K HDR">4K Ultra HD + HDR</option>
                <option value="1080p">1080p Full HD</option>
                <option value="Auto">Auto (Adaptativo)</option>
              </select>
            </div>

            {/* PWA-only FilmBR Official/Custom Endpoint Option */}
            {isMobileOrPwa && (
              <div className="rounded-2xl border border-white/10 bg-[#191919] p-4 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Smartphone className="h-4 w-4 text-[#FF2A3B]" />
                    <span className="text-xs font-bold text-white">
                      Modo PWA · Integracao API FilmBR
                    </span>
                  </div>
                  <motion.button
                    type="button"
                    role="switch"
                    whileTap={TAP_BUTTON}
                    aria-checked={Boolean(settings.pwaFilmbrEnabled)}
                    aria-label="Ativar endpoint FilmBR no PWA"
                    onClick={() =>
                      onUpdateSettings({
                        ...settings,
                        pwaFilmbrEnabled: !settings.pwaFilmbrEnabled,
                      })
                    }
                    className={`relative flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                      settings.pwaFilmbrEnabled ? 'justify-end bg-[#E5192B]' : 'justify-start bg-[#333333]'
                    }`}
                  >
                    <motion.span
                      layout
                      transition={SPRING_SNAPPY}
                      className="block h-5 w-5 rounded-full bg-white shadow"
                    />
                  </motion.button>
                </div>

                <p className="text-[11px] leading-relaxed text-neutral-400">
                  Catalogo e busca FilmBR ja funcionam automaticamente. Como o PWA roda no navegador, a biblioteca nativa Android do Sonfy nao executa dentro do navegador; caso voce tenha uma URL oficial ou servidor proprio compativel com a API FilmBR, informe abaixo (usado apenas no PWA).
                </p>

                {settings.pwaFilmbrEnabled && (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="pwa-filmbr-endpoint"
                      className="block text-[11px] font-semibold text-neutral-300"
                    >
                      URL do Endpoint FilmBR (HTTPS)
                    </label>
                    <input
                      id="pwa-filmbr-endpoint"
                      type="url"
                      placeholder="https://seu-servidor-filmbr.exemplo/api/stream"
                      value={settings.pwaFilmbrEndpoint || ''}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          pwaFilmbrEndpoint: e.target.value,
                        })
                      }
                      className="w-full rounded-xl border border-white/10 bg-[#101010] px-3 py-2 text-xs text-white placeholder:text-neutral-600 focus:border-[#E5192B] focus:outline-none"
                    />
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl bg-[#E5192B] px-5 py-2 text-xs font-bold text-white hover:bg-[#FF2436]"
              >
                Concluir
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-5 space-y-5">
            <div className="rounded-xl bg-[#1C1C1C] p-4">
              <div className="flex items-center gap-2 text-xs font-bold text-[#FF2A3B]">
                <Keyboard className="h-4 w-4" aria-hidden="true" />
                <span>ATALHOS DO PLAYER</span>
              </div>
              <dl className="mt-3 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <dt className="text-neutral-300">Reproduzir / Pausar</dt>
                  <dd className="rounded bg-[#2A2A2A] px-2 py-0.5 font-mono text-white">Espaco</dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-neutral-300">Voltar / Avancar 10s</dt>
                  <dd className="rounded bg-[#2A2A2A] px-2 py-0.5 font-mono text-white">Setas Esq / Dir</dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-neutral-300">Tela Cheia 100%</dt>
                  <dd className="rounded bg-[#2A2A2A] px-2 py-0.5 font-mono text-white">F</dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-neutral-300">Mutar / Desmutar</dt>
                  <dd className="rounded bg-[#2A2A2A] px-2 py-0.5 font-mono text-white">M</dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-neutral-300">Fechar Player / Gaveta</dt>
                  <dd className="rounded bg-[#2A2A2A] px-2 py-0.5 font-mono text-white">Esc</dd>
                </div>
              </dl>
            </div>

            <div className="space-y-2 text-xs leading-relaxed text-neutral-300">
              <p>
                <strong className="text-white">Temporadas e Episodios em Todos os Servidores:</strong>{' '}
                Use o botao <strong className="text-white">Temporadas e Episodios</strong> no topo do player para alternar qualquer temporada ou episodio mantendo seu servidor escolhido.
              </p>
              <p>
                <strong className="text-white">Downloads Offline (Celular / PWA):</strong>{' '}
                No celular ou aplicativo PWA instalado, abra qualquer filme e toque em{' '}
                <strong className="text-white">Baixar Filme (Offline)</strong> para assistir sem internet.
              </p>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl bg-[#E5192B] px-5 py-2 text-xs font-bold text-white hover:bg-[#FF2436]"
              >
                Entendi
              </button>
            </div>
          </div>
        )}
      </motion.div>
    </motion.div>
  );
}
