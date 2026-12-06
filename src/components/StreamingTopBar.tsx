import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Bell, Menu, Search, SlidersHorizontal, X } from 'lucide-react';
import type { StreamingTitle, StreamingTypeFilter } from '../types/streaming';
import type { UserProfile } from '../types/store';
import avatarWinotikk from '../assets/images/avatar_winotikk_1795288189423.jpg';
import { POPOVER_VARIANTS, SPRING_SNAPPY, TAP_BUTTON } from '../utils/motion';

export interface AppNotificationItem {
  id: string;
  title: string;
  body: string;
  tag?: string;
  targetTitle?: StreamingTitle;
}

interface StreamingTopBarProps {
  searchQuery: string;
  onSearchChange: (value: string) => void;
  typeFilter: StreamingTypeFilter;
  onSelectTypeFilter: (filter: StreamingTypeFilter) => void;
  profile: UserProfile;
  isAuthenticated?: boolean;
  notifications?: AppNotificationItem[];
  onSelectNotification?: (item: AppNotificationItem) => void;
  onOpenProfile: () => void;
  onOpenAuth?: () => void;
  onOpenMobileMenu: () => void;
}

const STREAM_TABS: StreamingTypeFilter[] = ['Movies', 'TV-Shows', 'Series', 'Animes'];
const FILTER_OPTIONS: StreamingTypeFilter[] = ['All', 'Movies', 'TV-Shows', 'Series', 'Animes'];

export function StreamingTopBar({
  searchQuery,
  onSearchChange,
  typeFilter,
  onSelectTypeFilter,
  profile,
  isAuthenticated = false,
  notifications = [],
  onSelectNotification,
  onOpenProfile,
  onOpenAuth,
  onOpenMobileMenu,
}: StreamingTopBarProps) {
  const [notifOpen, setNotifOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [seenCount, setSeenCount] = useState(0);
  const notifRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLDivElement>(null);
  const unreadCount = Math.max(0, notifications.length - seenCount);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
      if (filterRef.current && !filterRef.current.contains(e.target as Node)) {
        setFilterOpen(false);
      }
    }
    if (notifOpen || filterOpen) {
      document.addEventListener('mousedown', handleOutside);
    }
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [notifOpen, filterOpen]);

  return (
    <header className="flex flex-wrap items-center justify-between gap-3">
      {/* Left: Mobile Menu + Search Bar */}
      <div className="flex flex-1 items-center gap-2.5 min-w-[200px] max-w-[360px]">
        <motion.button
          type="button"
          whileTap={TAP_BUTTON}
          onClick={onOpenMobileMenu}
          aria-label="Abrir menu de navegacao"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#141414] border border-white/[0.08] text-neutral-300 hover:bg-[#1E1E1E] hover:text-white lg:hidden"
        >
          <Menu className="h-5 w-5" />
        </motion.button>

        <div ref={filterRef} className="relative flex-1">
          <div className="flex h-11 items-center rounded-2xl bg-[#141414] pl-3.5 pr-1.5 border border-white/[0.08] focus-within:border-[#E5192B] transition-colors">
            <Search className="h-4 w-4 shrink-0 text-[#7A7A80]" aria-hidden="true" />
            <label htmlFor="streaming-search-input" className="sr-only">
              Buscar filmes, series e animes
            </label>
            <input
              id="streaming-search-input"
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Buscar filmes, series, animes..."
              className="h-full w-full bg-transparent px-2.5 text-[13px] text-white placeholder-[#7A7A80] focus:outline-none"
            />
            {searchQuery.length > 0 && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                aria-label="Limpar busca"
                className="mr-1 flex h-6 w-6 items-center justify-center rounded-md text-neutral-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
            <motion.button
              type="button"
              whileTap={TAP_BUTTON}
              onClick={() => setFilterOpen((prev) => !prev)}
              aria-expanded={filterOpen}
              aria-label="Filtrar catalogo"
              className={`relative flex h-8 w-10 shrink-0 items-center justify-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5192B] ${
                filterOpen || typeFilter !== 'All'
                  ? 'bg-[#E5192B] text-white'
                  : 'bg-[#222222] text-neutral-300 hover:bg-[#2C2C2C] hover:text-white'
              }`}
            >
              <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            </motion.button>
          </div>

          <AnimatePresence>
            {filterOpen && (
              <motion.div
                role="dialog"
                aria-label="Filtros do catalogo"
                variants={POPOVER_VARIANTS}
                initial="initial"
                animate="animate"
                exit="exit"
                className="absolute left-0 top-full z-40 mt-2 w-[270px] rounded-2xl border border-white/10 bg-[#161616]/98 p-4 shadow-2xl backdrop-blur-xl"
              >
                <div className="mb-2.5 flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-white">Filtrar por Categoria</h3>
                  {typeFilter !== 'All' && (
                    <button
                      type="button"
                      onClick={() => {
                        onSelectTypeFilter('All');
                        setFilterOpen(false);
                      }}
                      className="text-xs font-medium text-[#FF2A3B] hover:text-[#FF4D5C]"
                    >
                      Limpar
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {FILTER_OPTIONS.map((opt) => (
                    <motion.button
                      key={opt}
                      type="button"
                      whileTap={TAP_BUTTON}
                      onClick={() => {
                        onSelectTypeFilter(opt);
                        setFilterOpen(false);
                      }}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                        typeFilter === opt
                          ? 'bg-[#E5192B] text-white'
                          : 'bg-[#222222] text-neutral-300 hover:bg-[#2C2C2C] hover:text-white'
                      }`}
                    >
                      {opt}
                    </motion.button>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Right: Category Tabs + Live Bell Notifications + Login/Profile */}
      <div className="flex items-center gap-5 sm:gap-8 shrink-0">
        <nav aria-label="Streaming categories" className="hidden md:flex items-center gap-7 lg:gap-9">
          {STREAM_TABS.map((tab) => {
            const isActive = typeFilter === tab;
            return (
              <motion.button
                key={tab}
                type="button"
                whileTap={TAP_BUTTON}
                onClick={() => onSelectTypeFilter(typeFilter === tab ? 'All' : tab)}
                aria-pressed={isActive}
                className={`relative text-[14.5px] font-semibold transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00D2FF] px-1 py-1 ${
                  isActive ? 'text-[#00D2FF]' : 'text-white hover:text-[#00D2FF]'
                }`}
              >
                <span>{tab}</span>
                {isActive && (
                  <motion.span
                    layoutId="stream-tab-underline"
                    transition={SPRING_SNAPPY}
                    className="absolute inset-x-0 -bottom-0.5 h-0.5 rounded-full bg-[#00D2FF]"
                  />
                )}
              </motion.button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2.5 sm:gap-3.5">
          {/* Live Bell Notifications */}
          <div ref={notifRef} className="relative">
            <motion.button
              type="button"
              whileTap={TAP_BUTTON}
              onClick={() => {
                setNotifOpen((prev) => !prev);
                setSeenCount(notifications.length);
              }}
              aria-label="Notificacoes"
              aria-expanded={notifOpen}
              className="relative flex h-11 w-11 items-center justify-center rounded-[16px] bg-[#141416] border border-white/[0.06] text-white transition-colors hover:bg-[#1E1E22] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00D2FF]"
            >
              <div className="relative flex items-center justify-center">
                <Bell className="h-5 w-5 text-white" aria-hidden="true" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#E5192B] px-1 text-[9px] font-bold text-white">
                    {unreadCount}
                  </span>
                )}
              </div>
            </motion.button>

            <AnimatePresence>
              {notifOpen && (
                <motion.div
                  role="dialog"
                  aria-label="Notificacoes"
                  variants={POPOVER_VARIANTS}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  className="absolute right-0 top-full z-40 mt-2 w-80 max-w-[90vw] rounded-2xl border border-white/10 bg-[#161616]/98 p-4 shadow-2xl backdrop-blur-xl"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-white">Notificacoes</span>
                    <button
                      type="button"
                      onClick={() => setSeenCount(notifications.length)}
                      className="text-[11px] font-semibold text-[#FF2A3B] hover:text-[#FF4D5C]"
                    >
                      Marcar lidas
                    </button>
                  </div>
                  {notifications.length === 0 ? (
                    <p className="mt-3 text-xs text-neutral-400">
                      Nenhuma notificacao nova no momento.
                    </p>
                  ) : (
                    <ul className="mt-3 max-h-72 space-y-2 overflow-y-auto store-scroll text-xs">
                      {notifications.map((item) => (
                        <li key={item.id}>
                          <button
                            type="button"
                            onClick={() => {
                              setNotifOpen(false);
                              onSelectNotification?.(item);
                            }}
                            className="w-full rounded-xl bg-[#1F1F1F] p-2.5 text-left transition-colors hover:bg-[#2A2A2A]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-white truncate">{item.title}</span>
                              {item.tag && (
                                <span className="shrink-0 rounded bg-[#E5192B]/20 px-1.5 py-0.5 text-[9px] font-bold text-[#FF2A3B]">
                                  {item.tag}
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-neutral-400 line-clamp-2">{item.body}</p>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Profile / Free Login Button */}
          <motion.button
            type="button"
            whileTap={TAP_BUTTON}
            onClick={() => {
              if (!isAuthenticated && onOpenAuth) {
                onOpenAuth();
              } else {
                onOpenProfile();
              }
            }}
            aria-label={isAuthenticated ? `Perfil de ${profile.username}` : 'Entrar ou Criar Conta Gratis'}
            className={`flex h-11 items-center gap-3 rounded-[16px] border pl-2.5 pr-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00D2FF] ${
              isAuthenticated
                ? 'bg-[#141416] border-white/[0.06] hover:bg-[#1E1E22]'
                : 'bg-[#E5192B]/15 border-[#E5192B]/40 hover:bg-[#E5192B]/25'
            }`}
          >
            <img
              src={profile.avatarImage || avatarWinotikk}
              alt={profile.username}
              referrerPolicy="no-referrer"
              className="h-8 w-8 rounded-full object-cover ring-1 ring-white/15"
            />
            <div className="hidden sm:flex flex-col leading-tight">
              <span className="text-[13px] font-bold text-white tracking-tight whitespace-nowrap max-w-[125px] truncate">
                {isAuthenticated ? profile.username : 'Entrar / Criar Conta'}
              </span>
              <span className="text-[11px] font-medium text-[#FF2A3B] whitespace-nowrap">
                {isAuthenticated ? 'Perfil na Nuvem' : '100% Gratuito'}
              </span>
            </div>
          </motion.button>
        </div>
      </div>
    </header>
  );
}
