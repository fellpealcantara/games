import { Download, Film, Gamepad2, Home, Tv } from 'lucide-react';
import { motion } from 'motion/react';
import type { AppMode, StreamingNavSection, StreamingTypeFilter } from '../types/streaming';
import { SPRING_SNAPPY, TAP_BUTTON } from '../utils/motion';

interface MobileBottomNavProps {
  appMode: AppMode;
  streamingNav: StreamingNavSection;
  streamingTypeFilter: StreamingTypeFilter;
  offlineCount: number;
  onSelectHome: () => void;
  onSelectMovies: () => void;
  onSelectSeries: () => void;
  onSelectDownloads: () => void;
  onSelectGames: () => void;
}

export function MobileBottomNav({
  appMode,
  streamingNav,
  streamingTypeFilter,
  offlineCount,
  onSelectHome,
  onSelectMovies,
  onSelectSeries,
  onSelectDownloads,
  onSelectGames,
}: MobileBottomNavProps) {
  const isHomeActive =
    appMode === 'streaming' && streamingNav === 'home' && streamingTypeFilter === 'All';
  const isMoviesActive =
    appMode === 'streaming' && streamingNav !== 'downloads' && streamingTypeFilter === 'Movies';
  const isSeriesActive =
    appMode === 'streaming' &&
    streamingNav !== 'downloads' &&
    (streamingTypeFilter === 'Series' || streamingTypeFilter === 'TV-Shows' || streamingTypeFilter === 'Animes');
  const isDownloadsActive = appMode === 'streaming' && streamingNav === 'downloads';
  const isGamesActive = appMode === 'games';

  const tabs = [
    { id: 'home', label: 'Inicio', active: isHomeActive, icon: Home, onClick: onSelectHome },
    { id: 'movies', label: 'Filmes', active: isMoviesActive, icon: Film, onClick: onSelectMovies },
    { id: 'series', label: 'Series', active: isSeriesActive, icon: Tv, onClick: onSelectSeries },
    {
      id: 'downloads',
      label: 'Downloads',
      active: isDownloadsActive,
      icon: Download,
      badge: offlineCount,
      onClick: onSelectDownloads,
    },
    { id: 'games', label: 'Games', active: isGamesActive, icon: Gamepad2, onClick: onSelectGames },
  ];

  return (
    <nav
      aria-label="Navegacao mobile"
      className="fixed inset-x-0 bottom-0 z-30 flex md:hidden items-center border-t border-white/10 bg-[#0D0D0D]/95 backdrop-blur-xl px-1"
      style={{ paddingBottom: 'max(0.25rem, env(safe-area-inset-bottom))' }}
    >
      {tabs.map((tab) => {
        const Icon = tab.icon;
        return (
          <motion.button
            key={tab.id}
            type="button"
            whileTap={TAP_BUTTON}
            onClick={tab.onClick}
            className={`relative flex flex-1 flex-col items-center justify-center gap-0.5 py-2 text-[10px] font-semibold transition-colors ${
              tab.active ? 'text-[#FF2A3B]' : 'text-neutral-400 active:text-white'
            }`}
          >
            {tab.active && (
              <motion.span
                layoutId="mobile-bottom-active"
                transition={SPRING_SNAPPY}
                className="absolute top-0 left-3 right-3 h-0.5 rounded-full bg-[#E5192B]"
              />
            )}
            <div className="relative">
              <Icon className="h-5 w-5" />
              {tab.badge && tab.badge > 0 ? (
                <span className="absolute -right-2 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#E5192B] px-1 text-[9px] font-bold text-white">
                  {tab.badge}
                </span>
              ) : null}
            </div>
            <span>{tab.label}</span>
          </motion.button>
        );
      })}
    </nav>
  );
}
