import { useState, type FormEvent } from 'react';
import { motion } from 'motion/react';
import { Eye, EyeOff, Lock, Mail, Shield, Sparkles, User, X } from 'lucide-react';
import { neonSaveManager, type CloudUserRecord } from '../lib/neonClient';
import type { StreamingSettings, WatchProgress } from '../types/streaming';
import {
  MODAL_BACKDROP_VARIANTS,
  MODAL_PANEL_VARIANTS,
  SPRING_SNAPPY,
  TAP_BUTTON,
} from '../utils/motion';

interface AuthModalProps {
  open: boolean;
  defaultTab?: 'register' | 'login';
  isFirstVisit?: boolean;
  initialWatchProgress?: WatchProgress[];
  initialListIds?: string[];
  initialLikedIds?: string[];
  initialSettings?: StreamingSettings;
  onClose: () => void;
  onLoginSuccess: (user: CloudUserRecord) => void;
}

export function AuthModal({
  open,
  defaultTab = 'register',
  isFirstVisit = false,
  initialWatchProgress = [],
  initialListIds = [],
  initialLikedIds = [],
  initialSettings,
  onClose,
  onLoginSuccess,
}: AuthModalProps) {
  const [tab, setTab] = useState<'register' | 'login'>(defaultTab);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setError('Informe um endereco de e-mail valido.');
      return;
    }

    if (password.trim().length < 6) {
      setError('A senha deve conter no minimo 6 caracteres.');
      return;
    }

    if (tab === 'register' && username.trim().length < 2) {
      setError('Informe seu nome ou apelido (minimo 2 letras).');
      return;
    }

    setError(null);
    setIsLoading(true);

    try {
      const result =
        tab === 'register'
          ? await neonSaveManager.registerUser({
              email: cleanEmail,
              password: password.trim(),
              username: username.trim(),
              watchProgress: initialWatchProgress,
              streamingListIds: initialListIds,
              streamingLikedIds: initialLikedIds,
              streamingSettings: initialSettings,
            })
          : await neonSaveManager.loginUser({
              email: cleanEmail,
              password: password.trim(),
            });

      if (!result.ok) {
        setError(result.error);
        return;
      }

      localStorage.setItem('play_auth_user_v1', JSON.stringify(result.user));
      localStorage.setItem('play_onboarding_seen_v1', '1');
      onLoginSuccess(result.user);
      onClose();
    } catch {
      setError('Falha ao conectar com o servidor. Tente novamente.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSkipForNow = () => {
    try {
      localStorage.setItem('play_onboarding_seen_v1', '1');
    } catch {}
    onClose();
  };

  return (
    <motion.div
      variants={MODAL_BACKDROP_VARIANTS}
      initial="initial"
      animate="animate"
      exit="exit"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-xs select-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      onClick={handleSkipForNow}
    >
      <motion.div
        variants={MODAL_PANEL_VARIANTS}
        initial="initial"
        animate="animate"
        exit="exit"
        className="relative w-full max-w-md overflow-hidden rounded-[24px] border border-white/10 bg-[#121212] p-6 sm:p-8 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close Button */}
        <motion.button
          type="button"
          whileTap={TAP_BUTTON}
          onClick={handleSkipForNow}
          aria-label="Fechar janela de acesso"
          className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-xl bg-[#1A1A1A] text-neutral-400 hover:bg-[#252525] hover:text-white transition-colors"
        >
          <X className="h-4 w-4" />
        </motion.button>

        {/* Brand Header */}
        <div className="text-center mb-6">
          <div className="inline-flex items-center gap-2 rounded-full bg-[#E5192B]/15 px-3.5 py-1 border border-[#E5192B]/30 mb-3">
            <Sparkles className="h-3.5 w-3.5 text-[#FF2A3B]" />
            <span className="text-[11px] font-bold tracking-wider text-white uppercase">
              100% Gratuito · Conta na Nuvem
            </span>
          </div>
          <h2 id="auth-modal-title" className="text-2xl font-bold tracking-tight text-white">
            {tab === 'register'
              ? isFirstVisit
                ? 'Crie sua Conta Gratis'
                : 'Criar Conta Gratuita'
              : 'Entrar na sua Conta'}
          </h2>
          <p className="mt-1.5 text-xs text-neutral-400 max-w-xs mx-auto leading-relaxed">
            Salve automaticamente o que voce esta assistindo, sua lista de favoritos, preferencias e recomendacoes em qualquer dispositivo.
          </p>
        </div>

        {/* Framer Sliding Tab Switcher */}
        <div className="mb-6 grid grid-cols-2 gap-1 rounded-xl bg-[#1A1A1A] p-1 border border-white/[0.06]">
          <motion.button
            type="button"
            whileTap={TAP_BUTTON}
            onClick={() => {
              setTab('register');
              setError(null);
            }}
            className={`relative rounded-lg py-2 text-xs font-bold transition-colors ${
              tab === 'register' ? 'text-white' : 'text-neutral-400 hover:text-white'
            }`}
          >
            {tab === 'register' && (
              <motion.span
                layoutId="auth-tab-pill"
                transition={SPRING_SNAPPY}
                className="absolute inset-0 rounded-lg bg-[#E5192B] shadow-md"
              />
            )}
            <span className="relative z-10">Criar Conta Gratis</span>
          </motion.button>
          <motion.button
            type="button"
            whileTap={TAP_BUTTON}
            onClick={() => {
              setTab('login');
              setError(null);
            }}
            className={`relative rounded-lg py-2 text-xs font-bold transition-colors ${
              tab === 'login' ? 'text-white' : 'text-neutral-400 hover:text-white'
            }`}
          >
            {tab === 'login' && (
              <motion.span
                layoutId="auth-tab-pill"
                transition={SPRING_SNAPPY}
                className="absolute inset-0 rounded-lg bg-[#E5192B] shadow-md"
              />
            )}
            <span className="relative z-10">Ja tenho Conta</span>
          </motion.button>
        </div>

        {/* Error Notice */}
        {error && (
          <div className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
            {error}
          </div>
        )}

        {/* Auth Form */}
        <form onSubmit={handleSubmit} className="space-y-4">
          {tab === 'register' && (
            <div>
              <label htmlFor="auth-username" className="block text-xs font-semibold text-neutral-300 mb-1.5">
                Como voce quer ser chamado?
              </label>
              <div className="flex h-11 items-center rounded-xl bg-[#181818] border border-white/10 px-3.5 focus-within:border-[#E5192B] transition-colors">
                <User className="h-4 w-4 text-neutral-400 shrink-0" />
                <input
                  id="auth-username"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Seu nome ou apelido"
                  className="h-full w-full bg-transparent px-2.5 text-xs text-white placeholder-neutral-500 focus:outline-none"
                  required={tab === 'register'}
                />
              </div>
            </div>
          )}

          <div>
            <label htmlFor="auth-email" className="block text-xs font-semibold text-neutral-300 mb-1.5">
              E-mail
            </label>
            <div className="flex h-11 items-center rounded-xl bg-[#181818] border border-white/10 px-3.5 focus-within:border-[#E5192B] transition-colors">
              <Mail className="h-4 w-4 text-neutral-400 shrink-0" />
              <input
                id="auth-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="seu-email@dominio.com"
                className="h-full w-full bg-transparent px-2.5 text-xs text-white placeholder-neutral-500 focus:outline-none"
                required
              />
            </div>
          </div>

          <div>
            <label htmlFor="auth-password" className="block text-xs font-semibold text-neutral-300 mb-1.5">
              Senha
            </label>
            <div className="flex h-11 items-center rounded-xl bg-[#181818] border border-white/10 px-3.5 focus-within:border-[#E5192B] transition-colors">
              <Lock className="h-4 w-4 text-neutral-400 shrink-0" />
              <input
                id="auth-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimo 6 caracteres"
                className="h-full w-full bg-transparent px-2.5 text-xs text-white placeholder-neutral-500 focus:outline-none"
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                aria-label={showPassword ? 'Ocultar senha' : 'Exibir senha'}
                className="text-neutral-400 hover:text-white"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <motion.button
            type="submit"
            whileTap={TAP_BUTTON}
            disabled={isLoading}
            className="flex h-11 w-full items-center justify-center rounded-xl bg-[#E5192B] font-bold text-xs text-white transition-colors hover:bg-[#FF2436] disabled:opacity-50 mt-2 shadow-lg shadow-[#E5192B]/25"
          >
            {isLoading
              ? 'Salvando no banco de dados...'
              : tab === 'register'
                ? 'Criar Conta Gratis e Entrar'
                : 'Entrar na Minha Conta'}
          </motion.button>
        </form>

        {/* Continue without account option */}
        <div className="mt-5 border-t border-white/[0.08] pt-4 text-center">
          <button
            type="button"
            onClick={handleSkipForNow}
            className="text-xs text-neutral-400 hover:text-white transition-colors font-medium"
          >
            Agora nao, explorar primeiro como visitante
          </button>
        </div>

        {/* Security badge */}
        <div className="mt-3.5 flex items-center justify-center gap-1.5 text-[11px] text-neutral-500">
          <Shield className="h-3.5 w-3.5 text-emerald-500" />
          <span>Perfil e historico sincronizados no Neon PostgreSQL</span>
        </div>
      </motion.div>
    </motion.div>
  );
}
