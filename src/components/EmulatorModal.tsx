import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { MODAL_BACKDROP_VARIANTS, POPOVER_VARIANTS, TAP_BUTTON } from '../utils/motion';
import {
  AlertCircle,
  Camera,
  Cloud,
  ExternalLink,
  FastForward,
  Gamepad2,
  Globe,
  HardDrive,
  Keyboard,
  Maximize2,
  Minimize2,
  Monitor,
  Play,
  RotateCcw,
  Save,
  ShieldCheck,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { Game } from '../types/store';
import { neonSaveManager } from '../lib/neonClient';
import { loadRomAsBlob, type RomLoadProgress } from '../utils/romLoader';
import { usePwaMobile } from '../hooks/usePwaMobile';

interface EmulatorModalProps {
  game: Game | null;
  onClose: () => void;
}

type ShaderMode = 'clean' | 'crt' | 'lcd';

function getConsoleControlGuide(consoleName?: string): Array<{ label: string; keys: string }> {
  if (consoleName === 'SNES') {
    return [
      { label: 'Direcionais (D-Pad)', keys: 'Setas / Touch Esquerdo' },
      { label: 'Botoes B / A', keys: 'Z / X' },
      { label: 'Botoes Y / X', keys: 'A / S' },
      { label: 'Ombros L / R', keys: 'Q / E' },
      { label: 'Start / Select', keys: 'Enter / Shift' },
    ];
  }
  if (consoleName === 'GBA') {
    return [
      { label: 'Direcionais (D-Pad)', keys: 'Setas / Touch Esquerdo' },
      { label: 'Botoes B / A', keys: 'Z / X' },
      { label: 'Ombros L / R', keys: 'Q / E' },
      { label: 'Start / Select', keys: 'Enter / Shift' },
    ];
  }
  if (consoleName === 'GBC' || consoleName === 'GB') {
    return [
      { label: 'Direcionais (D-Pad)', keys: 'Setas / Touch Esquerdo' },
      { label: 'Botoes B / A', keys: 'Z / X' },
      { label: 'Start / Select', keys: 'Enter / Shift' },
    ];
  }
  if (consoleName === 'CS16') {
    return [
      { label: 'Movimentacao', keys: 'W A S D' },
      { label: 'Atirar / Mira', keys: 'Botao Esq / Dir Mouse' },
      { label: 'Pular / Agachar', keys: 'Espaco / Ctrl' },
      { label: 'Recarregar / Comprar', keys: 'R / B' },
    ];
  }
  // PS1 DualShock
  return [
    { label: 'Direcionais / Analogico', keys: 'Setas / Touch Esquerdo' },
    { label: 'X / Circulo', keys: 'Z / X' },
    { label: 'Quadrado / Triangulo', keys: 'A / S' },
    { label: 'L1 / R1 e L2 / R2', keys: 'Q / E e 1 / 3' },
    { label: 'Start / Select', keys: 'Enter / Shift' },
  ];
}

function mapConsoleToCore(consoleName?: string): string {
  if (consoleName === 'GBA') return 'gba';
  if (consoleName === 'GBC' || consoleName === 'GB') return 'gb';
  if (consoleName === 'SNES') return 'snes';
  return 'psx';
}

function formatBytesMb(bytes: number): string {
  if (bytes <= 0) return '0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function EmulatorModal({ game, onClose }: EmulatorModalProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const pendingStateResolveRef = useRef<((data: string | null) => void) | null>(null);

  const { isMobileOrPwa } = usePwaMobile();
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [touchPadEnabled, setTouchPadEnabled] = useState(true);
  const [gamepadName, setGamepadName] = useState<string | null>(null);
  const [romBlob, setRomBlob] = useState<Blob | null>(null);
  const [romFileName, setRomFileName] = useState<string>('game.bin');
  const [romSessionKey, setRomSessionKey] = useState<number>(0);
  const [loadProgress, setLoadProgress] = useState<RomLoadProgress | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [emulatorReady, setEmulatorReady] = useState(false);
  const [neonStatus, setNeonStatus] = useState<string>('Pronto para sincronizar');
  const [isMuted, setIsMuted] = useState(false);
  const [isTurbo, setIsTurbo] = useState(false);
  const [shaderMode, setShaderMode] = useState<ShaderMode>('clean');
  const [controlsHelpOpen, setControlsHelpOpen] = useState(false);
  const [toastNotice, setToastNotice] = useState<string | null>(null);
  const [cs16Mode, setCs16Mode] = useState<'launcher' | 'embedded'>('launcher');
  const [retryCount, setRetryCount] = useState(0);

  const showToast = useCallback((msg: string) => {
    setToastNotice(msg);
    window.setTimeout(() => {
      setToastNotice((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);

  const postToEmulator = useCallback((message: Record<string, unknown>) => {
    const win = iframeRef.current?.contentWindow;
    if (win) {
      win.postMessage(message, '*');
    }
  }, []);

  // Stream ROM into RAM + IndexedDB Cache using parallel Range requests (Zero manual download)
  useEffect(() => {
    if (!game || game.console === 'CS16') {
      setRomBlob(null);
      setLoadProgress(null);
      setLoadError(null);
      setEmulatorReady(false);
      return;
    }

    const targetRomUrl =
      game.romUrl ||
      (game.console === 'SNES'
        ? '/api/roms/v1.0.0/super_mario_world.zip'
        : game.console === 'GBA'
          ? '/api/roms/v1.0.0/pokemon_emerald.zip'
          : game.console === 'GBC'
            ? '/api/roms/v1.0.0/pokemon_crystal.zip'
            : '/api/roms/v1.0.0/crash_bandicoot_2.pbp');

    const actualFileName = targetRomUrl.split('/').pop() || game.romFilename || 'game.bin';
    const abortController = new AbortController();

    setRomBlob(null);
    setRomFileName(actualFileName);
    setLoadError(null);
    setEmulatorReady(false);
    setIsMuted(false);
    setIsTurbo(false);
    setShaderMode('clean');
    setNeonStatus('Pronto para sincronizar');
    setLoadProgress({
      loadedBytes: 0,
      totalBytes: 0,
      percent: 0,
      speedMbps: 0,
      status: 'Conectando ao servidor Git...',
      fromCache: false,
    });

    loadRomAsBlob(
      targetRomUrl,
      (progress) => {
        if (!abortController.signal.aborted) {
          setLoadProgress(progress);
        }
      },
      abortController.signal
    )
      .then((res) => {
        if (abortController.signal.aborted) return;
        setRomBlob(res.blob);
        setRomSessionKey((k) => k + 1);
      })
      .catch((err: any) => {
        if (err?.name === 'AbortError' || abortController.signal.aborted) return;
        console.error('ROM load error:', err);
        setLoadError(
          err?.message ||
            'Nao foi possivel carregar os dados do jogo do servidor Git. Tente novamente.'
        );
      });

    return () => {
      abortController.abort();
    };
  }, [game?.id, game?.romUrl, game?.console, retryCount]);

  // Listen to messages from isolated /emulator.html iframe
  useEffect(() => {
    if (!game || !romBlob) return;

    const handleMessage = (event: MessageEvent) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'EJS_SHELL_READY') {
        postToEmulator({
          type: 'EJS_BOOT',
          payload: {
            core: mapConsoleToCore(game.console),
            romBlob,
            fileName: romFileName,
            gameName: game.title,
            isMobile: isMobileOrPwa,
          },
        });
      } else if (msg.type === 'EJS_READY' || msg.type === 'EJS_STARTED') {
        setEmulatorReady(true);
      } else if (msg.type === 'EJS_ERROR') {
        setLoadError(msg.message || 'Erro ao iniciar nucleo do emulador.');
      } else if (msg.type === 'EJS_STATE_DATA') {
        if (pendingStateResolveRef.current) {
          pendingStateResolveRef.current(msg.data || null);
          pendingStateResolveRef.current = null;
        }
      } else if (msg.type === 'EJS_LOAD_OK') {
        setNeonStatus('Save restaurado no emulador');
        showToast('Progresso restaurado diretamente no jogo');
      } else if (msg.type === 'EJS_LOAD_FAIL') {
        setNeonStatus('Save carregado (aguarde o jogo iniciar para aplicar)');
      } else if (msg.type === 'EJS_SCREENSHOT_DATA' && typeof msg.dataUrl === 'string') {
        const a = document.createElement('a');
        a.href = msg.dataUrl;
        a.download = `${game.id}-screenshot.png`;
        a.click();
        showToast('Captura de tela salva');
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [game, romBlob, romFileName, isMobileOrPwa, postToEmulator, showToast]);

  // Detect connected gamepads (Gamepad API)
  useEffect(() => {
    const handleGamepadConnected = (e: GamepadEvent) => setGamepadName(e.gamepad.id);
    const handleGamepadDisconnected = () => {
      const remaining = navigator.getGamepads().filter(Boolean);
      setGamepadName(remaining.length > 0 ? (remaining[0]?.id ?? null) : null);
    };

    window.addEventListener('gamepadconnected', handleGamepadConnected);
    window.addEventListener('gamepaddisconnected', handleGamepadDisconnected);

    const initialPads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of initialPads) {
      if (p) {
        setGamepadName(p.id);
        break;
      }
    }

    return () => {
      window.removeEventListener('gamepadconnected', handleGamepadConnected);
      window.removeEventListener('gamepaddisconnected', handleGamepadDisconnected);
    };
  }, []);

  // Fullscreen listener (Desktop + Android + iOS Safari fallback)
  useEffect(() => {
    const onFsChange = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element };
      const active = Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
      setIsFullscreen(active);
      if (!active) {
        try {
          (screen.orientation as any)?.unlock?.();
        } catch {}
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange as EventListener);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange as EventListener);
    };
  }, []);

  const handleCloseModal = useCallback(() => {
    try {
      (screen.orientation as any)?.unlock?.();
    } catch {}
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    setIsFullscreen(false);
    onClose();
  }, [onClose]);

  const toggleFullscreen = useCallback(async () => {
    const el = containerRef.current as (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> }) | null;
    if (!el) return;
    const doc = document as Document & { webkitExitFullscreen?: () => Promise<void>; webkitFullscreenElement?: Element };
    const nativeFsEl = doc.fullscreenElement || doc.webkitFullscreenElement;

    if (nativeFsEl || isFullscreen) {
      setIsFullscreen(false);
      try {
        (screen.orientation as any)?.unlock?.();
      } catch {}
      try {
        if (doc.fullscreenElement) await doc.exitFullscreen();
        else if (doc.webkitExitFullscreen && doc.webkitFullscreenElement) await doc.webkitExitFullscreen();
      } catch {}
      return;
    }

    // 100% True Fullscreen (hides all toolbars, keeps only tiny X + Minimize in top-left corner)
    setIsFullscreen(true);
    try {
      if (el.requestFullscreen) {
        await el.requestFullscreen();
      } else if (el.webkitRequestFullscreen) {
        await el.webkitRequestFullscreen();
      }
      if (isMobileOrPwa) {
        await (screen.orientation as any)?.lock?.('landscape').catch?.(() => {});
      }
    } catch {
      // Keep immersive 100% CSS fullscreen active (works on iOS Safari PWA too)
    }
  }, [isFullscreen, isMobileOrPwa]);

  const handleToggleTouchPad = () => {
    const next = !touchPadEnabled;
    setTouchPadEnabled(next);
    postToEmulator({ type: 'EJS_TOGGLE_TOUCH', enabled: next });
    showToast(next ? 'Controles touch ativados' : 'Controles touch ocultados');
  };

  const handleToggleMute = () => {
    const next = !isMuted;
    setIsMuted(next);
    postToEmulator({ type: 'EJS_MUTE', muted: next });
  };

  const handleCycleShader = () => {
    const next: ShaderMode =
      shaderMode === 'clean' ? 'crt' : shaderMode === 'crt' ? 'lcd' : 'clean';
    setShaderMode(next);
    postToEmulator({ type: 'EJS_SHADER', shader: next });
    showToast(
      next === 'crt'
        ? 'Filtro CRT (TV de Tubo) ativado'
        : next === 'lcd'
          ? 'Filtro LCD Portatil ativado'
          : 'Modo Visual Nitido Original'
    );
  };

  const handleToggleTurbo = () => {
    const next = !isTurbo;
    setIsTurbo(next);
    postToEmulator({ type: 'EJS_FAST_FORWARD', enabled: next });
    showToast(next ? 'Velocidade Turbo 2x ativada' : 'Velocidade normal 1x');
  };

  const handleRestart = () => {
    postToEmulator({ type: 'EJS_RESTART' });
    showToast('Jogo reiniciado');
  };

  const handleScreenshot = () => {
    postToEmulator({ type: 'EJS_SCREENSHOT' });
  };

  // Real Save State to Neon Cloud + LocalStorage
  const handleSaveToNeon = async () => {
    if (!game) return;
    setNeonStatus('Capturando estado do jogo...');
    try {
      const stateData = await new Promise<string | null>((resolve) => {
        pendingStateResolveRef.current = resolve;
        postToEmulator({ type: 'EJS_GET_STATE', requestId: Date.now() });
        window.setTimeout(() => {
          if (pendingStateResolveRef.current) {
            pendingStateResolveRef.current(null);
            pendingStateResolveRef.current = null;
          }
        }, 2500);
      });

      const payload = stateData || 'checkpoint_metadata';
      await neonSaveManager.saveGame(
        'PlayerOne',
        game.id,
        game.console ?? 'PS1',
        'state',
        payload
      );

      setNeonStatus(stateData ? 'Save State sincronizado no Neon' : 'Checkpoint salvo no Neon');
      showToast(
        stateData
          ? 'Estado do jogo salvo na nuvem Neon'
          : 'Checkpoint salvo (inicie o jogo para salvar Save State completo)'
      );
    } catch {
      setNeonStatus('Salvo no cache local');
      showToast('Save armazenado localmente');
    }
  };

  // Real Load State from Neon Cloud + LocalStorage
  const handleLoadFromNeon = async () => {
    if (!game) return;
    setNeonStatus('Consultando save no Neon...');
    try {
      const record = await neonSaveManager.loadGame('PlayerOne', game.id, 'state');
      if (record && record.saveData && record.saveData !== 'checkpoint_metadata' && record.saveData !== 'manual_save_checkpoint') {
        postToEmulator({ type: 'EJS_LOAD_STATE', data: record.saveData });
      } else if (record) {
        setNeonStatus(`Checkpoint encontrado (${new Date(record.updatedAt).toLocaleTimeString()})`);
        showToast('Checkpoint encontrado na nuvem');
      } else {
        setNeonStatus('Nenhum save anterior encontrado');
        showToast('Nenhum save anterior para este jogo');
      }
    } catch {
      setNeonStatus('Erro ao consultar save');
    }
  };

  if (!game) return null;

  const isCs16 = game.console === 'CS16';
  const shaderLabel =
    shaderMode === 'crt' ? 'CRT' : shaderMode === 'lcd' ? 'LCD' : 'Nitido';
  const controlRows = getConsoleControlGuide(game.console);

  return (
    <motion.div
      ref={containerRef}
      data-testid="emulator-modal"
      variants={MODAL_BACKDROP_VARIANTS}
      initial="initial"
      animate="animate"
      exit="exit"
      className={`fixed inset-0 z-50 flex flex-col bg-black ${
        isFullscreen ? 'p-0' : 'p-0 sm:p-4 bg-[#080808]'
      }`}
      role="dialog"
      aria-modal="true"
      aria-label={`Emulador: ${game.title}`}
    >
      {/* 100% True Fullscreen Minimal Top-Left Corner Controls — MOBILE / PWA ONLY (Desktop uses Esc) */}
      <AnimatePresence>
        {isFullscreen && isMobileOrPwa && (
          <motion.div
            variants={POPOVER_VARIANTS}
            initial="initial"
            animate="animate"
            exit="exit"
            className="fixed top-2 left-2 z-50 flex items-center gap-1 rounded-full bg-black/55 p-1 backdrop-blur-md border border-white/15 shadow-lg"
            style={{
              top: 'max(0.5rem, env(safe-area-inset-top))',
              left: 'max(0.5rem, env(safe-area-inset-left))',
            }}
          >
            <motion.button
              type="button"
              whileTap={TAP_BUTTON}
              onClick={handleCloseModal}
              aria-label="Fechar jogo"
              title="Fechar"
              className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-white/90 transition-colors hover:bg-[#E5192B] hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </motion.button>
            <motion.button
              type="button"
              whileTap={TAP_BUTTON}
              onClick={toggleFullscreen}
              aria-label="Diminuir tela cheia"
              title="Sair da tela cheia"
              className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-white/90 transition-colors hover:bg-white/25 hover:text-white"
            >
              <Minimize2 className="h-3.5 w-3.5" />
            </motion.button>
          </motion.div>
        )}
      </AnimatePresence>

      <div
        className={`flex flex-1 min-h-0 flex-col overflow-hidden bg-black ${
          isFullscreen ? 'rounded-none border-0' : 'sm:rounded-2xl sm:border sm:border-white/10 shadow-2xl'
        }`}
      >
        {/* Top Bar Controls — Completely hidden in 100% Fullscreen */}
        {!isFullscreen && (
        <div
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#141414] px-3 sm:px-4 py-2"
          style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top))' }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#E5192B] text-white">
              <Gamepad2 className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate text-xs font-bold text-white">{game.title}</span>
                <span className="rounded bg-[#222222] px-1.5 py-0.5 text-[10px] font-bold text-[#FF2A3B]">
                  {game.console}
                </span>
                {emulatorReady && (
                  <span className="hidden sm:inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-400">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    Ativo
                  </span>
                )}
              </div>
              <p className="truncate text-[10px] text-neutral-400">
                {gamepadName
                  ? `Controle conectado: ${gamepadName.slice(0, 28)}`
                  : isMobileOrPwa
                    ? `Controles touch ${game.console} ativos na tela`
                    : 'Teclado ativo · Conecte controle Xbox/PlayStation USB'}
              </p>
            </div>
          </div>

          {/* Center Pro Controls (Retro Consoles) */}
          {!isCs16 && (
            <div className="hidden lg:flex items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={handleSaveToNeon}
                className="flex items-center gap-1.5 rounded-lg bg-[#1F1F1F] px-3 py-1.5 font-medium text-white transition-colors hover:bg-[#2A2A2A]"
                title="Salvar Save State no Neon Cloud"
              >
                <Save className="h-3.5 w-3.5 text-[#FF2A3B]" />
                <span>Salvar</span>
              </button>

              <button
                type="button"
                onClick={handleLoadFromNeon}
                className="flex items-center gap-1.5 rounded-lg bg-[#1F1F1F] px-3 py-1.5 font-medium text-white transition-colors hover:bg-[#2A2A2A]"
                title="Restaurar Save State do Neon Cloud"
              >
                <Cloud className="h-3.5 w-3.5 text-neutral-300" />
                <span>Carregar</span>
              </button>

              <button
                type="button"
                onClick={handleCycleShader}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors ${
                  shaderMode !== 'clean'
                    ? 'bg-[#E5192B]/20 text-[#FF2A3B] border border-[#E5192B]/40'
                    : 'bg-[#1F1F1F] text-neutral-200 hover:bg-[#2A2A2A]'
                }`}
                title="Alternar filtro visual (Nitido / CRT TV Tubo / LCD)"
              >
                <Monitor className="h-3.5 w-3.5" />
                <span>Filtro: {shaderLabel}</span>
              </button>

              <button
                type="button"
                onClick={handleToggleTurbo}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium transition-colors ${
                  isTurbo
                    ? 'bg-[#E5192B] text-white'
                    : 'bg-[#1F1F1F] text-neutral-200 hover:bg-[#2A2A2A]'
                }`}
                title="Velocidade Turbo 2x"
              >
                <FastForward className="h-3.5 w-3.5" />
                <span>2x</span>
              </button>

              <button
                type="button"
                onClick={handleScreenshot}
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#1F1F1F] text-neutral-300 hover:bg-[#2A2A2A] hover:text-white"
                title="Capturar Screenshot"
              >
                <Camera className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                onClick={handleRestart}
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#1F1F1F] text-neutral-300 hover:bg-[#2A2A2A] hover:text-white"
                title="Reiniciar Jogo"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Right Action Icons */}
          <div className="flex items-center gap-1.5">
            {!isCs16 && (
              <button
                type="button"
                onClick={() => setControlsHelpOpen((v) => !v)}
                className={`flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors ${
                  controlsHelpOpen
                    ? 'bg-[#E5192B] text-white'
                    : 'bg-[#1F1F1F] text-neutral-300 hover:bg-[#2A2A2A] hover:text-white'
                }`}
                title="Ver mapeamento de teclas"
              >
                <Keyboard className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Controles</span>
              </button>
            )}

            {!isCs16 && (
              <button
                type="button"
                onClick={handleToggleMute}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-neutral-400 hover:bg-white/10 hover:text-white"
                title={isMuted ? 'Ativar Som' : 'Mudo'}
              >
                {isMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
            )}

            {!isCs16 && isMobileOrPwa && (
              <button
                type="button"
                onClick={handleToggleTouchPad}
                className={`flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium transition-colors ${
                  touchPadEnabled
                    ? 'bg-[#E5192B]/20 text-[#FF2A3B] border border-[#E5192B]/40'
                    : 'bg-[#1F1F1F] text-neutral-300'
                }`}
                title="Mostrar ou ocultar controles na tela"
              >
                <Gamepad2 className="h-3.5 w-3.5" />
                <span>Touch</span>
              </button>
            )}

            <button
              type="button"
              onClick={toggleFullscreen}
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#E5192B] text-white hover:bg-[#FF2436]"
              title="Tela Cheia 100%"
            >
              <Maximize2 className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={handleCloseModal}
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#222222] text-neutral-300 hover:bg-[#E5192B] hover:text-white transition-colors"
              title="Fechar Emulador"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        )}

        {/* Main Emulator Viewport - Guaranteed 100% Width & Height inside Computer Screen */}
        <div className="relative flex-1 min-h-0 w-full bg-black overflow-hidden">
          {/* Toast Notice */}
          {toastNotice && (
            <div className="pointer-events-none absolute top-4 left-1/2 z-30 -translate-x-1/2 rounded-xl bg-[#161616]/95 px-4 py-2 text-xs font-semibold text-white border border-white/15 shadow-2xl">
              {toastNotice}
            </div>
          )}

          {/* Console-Specific Keyboard & Touch Controls Cheat Sheet */}
          {controlsHelpOpen && !isCs16 && !isFullscreen && (
            <div className="absolute right-4 top-4 z-30 w-72 rounded-2xl border border-white/15 bg-[#121212]/95 p-4 text-xs shadow-2xl backdrop-blur-md">
              <div className="flex items-center justify-between border-b border-white/10 pb-2 mb-3">
                <span className="font-bold text-white">Controles {game.console}</span>
                <button
                  type="button"
                  onClick={() => setControlsHelpOpen(false)}
                  className="text-neutral-400 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <dl className="space-y-1.5 text-[11px]">
                {controlRows.map((row) => (
                  <div key={row.label} className="flex justify-between gap-2">
                    <dt className="text-neutral-400">{row.label}</dt>
                    <dd className="font-mono font-bold text-white text-right">{row.keys}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-3 border-t border-white/10 pt-2 text-[10.5px] text-neutral-400">
                No celular/PWA os controles proprios do {game.console} aparecem automaticamente na tela.
              </p>
            </div>
          )}

          {isCs16 ? (
            cs16Mode === 'launcher' ? (
              <div className="flex h-full w-full flex-col items-center justify-center p-6 text-center select-none bg-[#0D0D0D] overflow-y-auto">
                <div className="max-w-xl w-full rounded-2xl border border-white/10 bg-[#141414] p-8 shadow-2xl">
                  <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[#1C1C1C] text-[#E5192B] mb-4">
                    <Globe className="h-8 w-8" />
                  </div>

                  <div className="flex items-center justify-center gap-2 mb-2">
                    <span className="rounded bg-[#E5192B] text-white px-2 py-0.5 text-[10px] font-bold">
                      CS 1.6
                    </span>
                    <span className="rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 px-2 py-0.5 text-[10px] font-bold">
                      SERVIDORES ATIVOS
                    </span>
                  </div>

                  <h3 className="text-2xl font-bold text-white tracking-tight">
                    Counter-Strike 1.6 Web Online
                  </h3>
                  <p className="mt-2 text-xs text-neutral-300 leading-relaxed max-w-md mx-auto">
                    Versao compilada em WebAssembly com partidas multiplayer em mapas classicos (de_dust2, cs_assault, aztec). Suporte completo a mouse e teclado.
                  </p>

                  <div className="mt-6 flex flex-col gap-3">
                    <button
                      type="button"
                      onClick={() => setCs16Mode('embedded')}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#E5192B] px-6 py-3.5 text-xs font-bold text-white transition-all hover:bg-[#FF2436] shadow-lg shadow-black/40"
                    >
                      <Play className="h-4 w-4 fill-white" />
                      <span>JOGAR AQUI NA TELA (MODO INTEGRADO)</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        window.open('https://play-cs.com/', '_blank', 'noopener,noreferrer');
                      }}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#1F1F1F] border border-white/10 px-5 py-3 text-xs font-semibold text-neutral-300 transition-colors hover:bg-[#282828] hover:text-white"
                    >
                      <span>Abrir em Nova Aba (Desempenho Maximo)</span>
                      <ExternalLink className="h-3.5 w-3.5 opacity-80" />
                    </button>
                  </div>

                  <div className="mt-5 rounded-xl border border-white/10 bg-[#0A0A0A] p-3 text-left">
                    <div className="flex items-start gap-2.5">
                      <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
                      <div className="text-[11px] text-neutral-400">
                        <strong className="text-neutral-200">Dica de FPS:</strong> Caso o servidor externo solicite verificacao no modo incorporado, utilize o botao Nova Aba para jogar em tela inteira sem restricoes.
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="h-full w-full flex flex-col">
                {!isFullscreen && (
                  <div className="flex shrink-0 items-center justify-between bg-[#141414] border-b border-white/10 px-4 py-2 text-xs">
                    <div className="flex items-center gap-2 text-neutral-300">
                      <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                      <span className="font-semibold text-white">Sessao Counter-Strike 1.6</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => window.open('https://play-cs.com/', '_blank', 'noopener,noreferrer')}
                        className="flex items-center gap-1.5 rounded-lg bg-[#E5192B] px-3 py-1 font-bold text-white text-[11px] hover:bg-[#FF2436]"
                      >
                        <ExternalLink className="h-3 w-3" />
                        <span>Abrir em Nova Aba</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setCs16Mode('launcher')}
                        className="rounded-lg bg-[#222222] px-2.5 py-1 text-[11px] text-neutral-300 hover:bg-[#303030]"
                      >
                        Voltar
                      </button>
                    </div>
                  </div>
                )}
                <div className="flex-1 min-h-0 relative">
                  <iframe
                    src="https://play-cs.com/"
                    title="Counter-Strike 1.6 Web Online"
                    className="block h-full w-full border-0"
                    allow="autoplay; fullscreen; pointer-lock; camera; microphone; display-capture"
                    allowFullScreen
                  />
                </div>
              </div>
            )
          ) : loadError ? (
            <div className="flex h-full w-full items-center justify-center p-6 text-center">
              <div className="max-w-md rounded-2xl border border-white/10 bg-[#141414] p-7 shadow-2xl">
                <AlertCircle className="mx-auto h-10 w-10 text-[#FF2A3B]" />
                <h3 className="mt-3 text-base font-bold text-white">Erro ao carregar {game.title}</h3>
                <p className="mt-2 text-xs text-neutral-400 leading-relaxed">{loadError}</p>
                <div className="mt-5 flex items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => setRetryCount((c) => c + 1)}
                    className="rounded-full bg-[#E5192B] px-5 py-2 text-xs font-bold text-white hover:bg-[#FF2436]"
                  >
                    Tentar Novamente
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-full bg-[#242424] px-5 py-2 text-xs font-semibold text-neutral-200 hover:bg-[#303030]"
                  >
                    Fechar
                  </button>
                </div>
              </div>
            </div>
          ) : !romBlob ? (
            // Live Parallel Stream Progress Loader (Zero manual download!)
            <div className="flex h-full w-full flex-col items-center justify-center p-6 text-center select-none bg-[#090909]">
              <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#141414] p-8 shadow-2xl">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#1E1E1E] text-[#E5192B] mb-4">
                  <HardDrive className="h-7 w-7 animate-pulse" />
                </div>

                <h3 className="text-lg font-bold text-white">{game.title}</h3>
                <p className="mt-1 text-xs text-neutral-400">
                  {game.console} · Streaming direto do Servidor Git para a RAM
                </p>

                {/* Real-time Progress Bar */}
                <div className="mt-6">
                  <div className="flex items-center justify-between text-xs font-semibold mb-2">
                    <span className="text-neutral-300">{loadProgress?.status || 'Preparando...'}</span>
                    <span className="text-[#FF2A3B] tabular-nums">
                      {loadProgress?.percent ?? 0}%
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#242424]">
                    <div
                      className="h-full rounded-full bg-[#E5192B] transition-all duration-200"
                      style={{ width: `${Math.max(4, loadProgress?.percent ?? 4)}%` }}
                    />
                  </div>
                  <div className="mt-2 flex items-center justify-between text-[11px] text-neutral-500 tabular-nums">
                    <span>
                      {loadProgress && loadProgress.totalBytes > 0
                        ? `${formatBytesMb(loadProgress.loadedBytes)} / ${formatBytesMb(loadProgress.totalBytes)}`
                        : 'Conectando...'}
                    </span>
                    <span>
                      {loadProgress && loadProgress.speedMbps > 0
                        ? `${loadProgress.speedMbps.toFixed(1)} MB/s`
                        : 'Cache automatico IndexedDB'}
                    </span>
                  </div>
                </div>

                <p className="mt-5 text-[11px] text-neutral-500">
                  Apos o primeiro carregamento, o jogo fica salvo no cache interno do navegador para abrir instantaneamente na proxima vez.
                </p>
              </div>
            </div>
          ) : (
            // Isolated EmulatorJS Iframe — fills 100% of container cleanly with zero DOM/WebGL leak
            <iframe
              key={`${game.id}-${romSessionKey}`}
              ref={iframeRef}
              src="/emulator.html"
              title={`Emulador ${game.title}`}
              className="block h-full w-full border-0 bg-black"
              allow="autoplay; fullscreen; gamepad; pointer-lock"
              allowFullScreen
            />
          )}
        </div>

        {/* Bottom Info Bar — Completely hidden in 100% Fullscreen */}
        {!isFullscreen && (
        <div
          className="flex shrink-0 items-center justify-between border-t border-white/10 bg-[#111111] px-4 py-2 text-[11px] text-neutral-400"
          style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}
        >
          <div className="flex items-center gap-4 min-w-0">
            <span>
              Console: <strong className="text-white">{game.console}</strong>
            </span>
            <span className="hidden sm:inline truncate">
              Arquivo: <strong className="text-white">{game.romFilename ?? 'WebAssembly Online'}</strong>
            </span>
            <span className="truncate">
              Nuvem: <strong className="text-[#FF2A3B]">{neonStatus}</strong>
            </span>
          </div>

          <div className="hidden md:flex items-center gap-3 shrink-0">
            <span>Clique em Tela Cheia para jogar 100% na tela</span>
            <span>·</span>
            <span>Saves sincronizados no Neon Cloud</span>
          </div>
        </div>
        )}
      </div>
    </motion.div>
  );
}
