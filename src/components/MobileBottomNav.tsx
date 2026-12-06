import { Download, Film, Gamepad2, Home, Tv } from 'lucide-react';
import type { AppMode, StreamingNavSection, StreamingTypeFilter } from '../types/streaming';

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

  const btnCls = (active: boolean) =>
    `flex flex-1 flex-col items-center justify-center gap-0.5 py-2 text-[10px] font-semibold transition-colors ${
      active ? 'text-[#FF2A3B]' : 'text-neutral-400 active:text-white'
    }`;

  return (
    <nav
      aria-label="Navegacao mobile"
      className="fixed inset-x-0 bottom-0 z-30 flex md:hidden items-center border-t border-white/10 bg-[#0D0D0D]/95 backdrop-blur-md px-1"
      style={{ paddingBottom: 'max(0.25rem, env(safe-area-inset-bottom))' }}
    >
      <button type="button" onClick={onSelectHome} className={btnCls(isHomeActive)}>
        <Home className="h-5 w-5" />
        <span>Inicio</span>
      </button>

      <button type="button" onClick={onSelectMovies} className={btnCls(isMoviesActive)}>
        <Film className="h-5 w-5" />
        <span>Filmes</span>
      </button>

      <button type="button" onClick={onSelectSeries} className={btnCls(isSeriesActive)}>
        <Tv className="h-5 w-5" />
        <span>Series</span>
      </button>

      <button type="button" onClick={onSelectDownloads} className={`relative ${btnCls(isDownloadsActive)}`}>
        <div className="relative">
          <Download className="h-5 w-5" />
          {offlineCount > 0 && (
            <span className="absolute -right-2 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#E5192B] px-1 text-[9px] font-bold text-white">
              {offlineCount}
            </span>
          )}
        </div>
        <span>Downloads</span>
      </button>

      <button type="button" onClick={onSelectGames} className={btnCls(isGamesActive)}>
        <Gamepad2 className="h-5 w-5" />
        <span>Games</span>
      </button>
    </nav>
  );
}
