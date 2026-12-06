import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { SCREEN_VARIANTS } from './utils/motion';
import {
  GAMES_CATALOG,
  HERO_FEATURED_IDS,
  INITIAL_CART_IDS,
  INITIAL_DOWNLOADS,
  INITIAL_FAST_LAUNCH_IDS,
  INITIAL_LIBRARY_IDS,
  INITIAL_USER_PROFILE,
  INITIAL_WISHLIST_IDS,
} from './data/games';
import {
  INITIAL_MY_LIST_IDS,
  INITIAL_STREAM_DOWNLOAD_IDS,
  INITIAL_STREAMING_SETTINGS,
  INITIAL_WATCH_PROGRESS,
  STREAMING_CATALOG,
} from './data/streaming';
import type { DownloadItem, Game, NavSection, StoreFilter, UserProfile } from './types/store';
import type {
  AppMode,
  StreamingNavSection,
  StreamingSettings,
  StreamingTitle,
  StreamingTypeFilter,
  WatchProgress,
} from './types/streaming';
import {
  advanceDownloadProgress,
  filterAndSortGames,
  getDiscountedGames,
  paginateItems,
  toggleDownloadPause,
  toggleIdInList,
} from './utils/storeLogic';
import { filterStreamingTitles, upsertWatchProgress } from './utils/streamingLogic';
import { loadFullStreamingCatalog, searchStreamingCatalog } from './services/streamingService';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { HeroCarousel } from './components/HeroCarousel';
import { GameCard } from './components/GameCard';
import { CategoriesView } from './components/CategoriesView';
import { LibraryView } from './components/LibraryView';
import { GameDetailModal } from './components/GameDetailModal';
import { StreamingTopBar, type AppNotificationItem } from './components/StreamingTopBar';
import { StreamingHomeView } from './components/StreamingHomeView';
import { StreamingDetailModal } from './components/StreamingDetailModal';
import { StreamingSettingsHelpModal } from './components/StreamingSettingsHelpModal';
import { MobileBottomNav } from './components/MobileBottomNav';
import { PwaInstallBanner } from './components/PwaInstallBanner';
import { neonSaveManager, type CloudUserRecord } from './lib/neonClient';

// Lazy-loaded heavy modals & engines (keeps initial load ultra-fast on desktop & mobile PWA)
const VideoPlayerModal = lazy(() =>
  import('./components/VideoPlayerModal').then((m) => ({ default: m.VideoPlayerModal }))
);
const EmulatorModal = lazy(() =>
  import('./components/EmulatorModal').then((m) => ({ default: m.EmulatorModal }))
);
const TrailerModal = lazy(() =>
  import('./components/TrailerModal').then((m) => ({ default: m.TrailerModal }))
);
const CartDrawer = lazy(() =>
  import('./components/CartDrawer').then((m) => ({ default: m.CartDrawer }))
);
const WishlistDrawer = lazy(() =>
  import('./components/WishlistDrawer').then((m) => ({ default: m.WishlistDrawer }))
);
const ProfileModal = lazy(() =>
  import('./components/ProfileModal').then((m) => ({ default: m.ProfileModal }))
);
const AuthModal = lazy(() =>
  import('./components/AuthModal').then((m) => ({ default: m.AuthModal }))
);
const AiProfileModal = lazy(() =>
  import('./components/AiProfileModal').then((m) => ({ default: m.AiProfileModal }))
);
import { usePwaMobile } from './hooks/usePwaMobile';
import {
  deleteOfflineMovie,
  downloadMovieOffline,
  listOfflineMovies,
  type MovieDownloadProgress,
  type OfflineMovieSummary,
} from './utils/offlineMovieStore';

const DEFAULT_FILTER: StoreFilter = {
  category: 'All',
  onlyDiscounts: false,
  maxPrice: 100,
  sortBy: 'featured',
};

const STORAGE_KEY = 'play_gamestore_state_v1';
const STREAMING_STORAGE_KEY = 'play_streaming_state_v1';

interface PersistedState {
  cartIds: string[];
  wishlistIds: string[];
  libraryIds: string[];
  fastLaunchIds: string[];
  profile: UserProfile;
}

interface PersistedStreamingState {
  appMode: AppMode;
  watchProgress: WatchProgress[];
  myListIds: string[];
  likedIds: string[];
  streamDownloadIds: string[];
  streamingSettings: StreamingSettings;
}

interface ActivePlayerSession {
  title: StreamingTitle;
  episodeId?: string;
  startTime: number;
  audioMode?: 'legendado' | 'dublado';
}

function loadInitialState(): PersistedState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      return {
        cartIds: Array.isArray(parsed.cartIds) ? parsed.cartIds : INITIAL_CART_IDS,
        wishlistIds: Array.isArray(parsed.wishlistIds)
          ? parsed.wishlistIds
          : INITIAL_WISHLIST_IDS,
        libraryIds: Array.isArray(parsed.libraryIds) ? parsed.libraryIds : INITIAL_LIBRARY_IDS,
        fastLaunchIds: Array.isArray(parsed.fastLaunchIds)
          ? parsed.fastLaunchIds
          : INITIAL_FAST_LAUNCH_IDS,
        profile: parsed.profile ? { ...INITIAL_USER_PROFILE, ...parsed.profile } : INITIAL_USER_PROFILE,
      };
    }
  } catch {
    // Fallback to initial seeded state
  }
  return {
    cartIds: INITIAL_CART_IDS,
    wishlistIds: INITIAL_WISHLIST_IDS,
    libraryIds: INITIAL_LIBRARY_IDS,
    fastLaunchIds: INITIAL_FAST_LAUNCH_IDS,
    profile: INITIAL_USER_PROFILE,
  };
}

function loadInitialStreamingState(): PersistedStreamingState {
  const urlParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const urlMode = urlParams?.get('mode');

  try {
    const raw = window.localStorage.getItem(STREAMING_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedStreamingState>;
      return {
        appMode: urlMode === 'streaming' ? 'streaming' : (parsed.appMode === 'streaming' ? 'streaming' : 'games'),
        watchProgress: Array.isArray(parsed.watchProgress)
          ? parsed.watchProgress
          : INITIAL_WATCH_PROGRESS,
        myListIds: Array.isArray(parsed.myListIds) ? parsed.myListIds : INITIAL_MY_LIST_IDS,
        likedIds: Array.isArray(parsed.likedIds) ? parsed.likedIds : ['stream-1644785443'],
        streamDownloadIds: Array.isArray(parsed.streamDownloadIds)
          ? parsed.streamDownloadIds
          : INITIAL_STREAM_DOWNLOAD_IDS,
        streamingSettings: parsed.streamingSettings
          ? { ...INITIAL_STREAMING_SETTINGS, ...parsed.streamingSettings }
          : INITIAL_STREAMING_SETTINGS,
      };
    }
  } catch {
    // Fallback to seeded streaming state
  }
  return {
    appMode: urlMode === 'streaming' ? 'streaming' : 'games',
    watchProgress: INITIAL_WATCH_PROGRESS,
    myListIds: INITIAL_MY_LIST_IDS,
    likedIds: ['stream-1644785443'],
    streamDownloadIds: INITIAL_STREAM_DOWNLOAD_IDS,
    streamingSettings: INITIAL_STREAMING_SETTINGS,
  };
}

export default function App() {
  const initial = useMemo(() => loadInitialState(), []);
  const initialStream = useMemo(() => loadInitialStreamingState(), []);

  // Platform Mode Switch (Games <-> Streaming) with URL query support
  const [appMode, setAppMode] = useState<AppMode>(() => {
    try {
      const urlParam = new URLSearchParams(window.location.search).get('mode');
      if (urlParam === 'streaming' || urlParam === 'games') return urlParam;
    } catch {
      // ignore
    }
    return initialStream.appMode;
  });
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Games State
  const [activeNav, setActiveNav] = useState<NavSection>('home');
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<StoreFilter>(DEFAULT_FILTER);
  const [viewAllDiscounts, setViewAllDiscounts] = useState(false);
  const [discountPage, setDiscountPage] = useState(0);
  const [heroIndex, setHeroIndex] = useState(0);

  const [cartIds, setCartIds] = useState<string[]>(initial.cartIds);
  const [wishlistIds, setWishlistIds] = useState<string[]>(initial.wishlistIds);
  const [libraryIds, setLibraryIds] = useState<string[]>(initial.libraryIds);
  const [fastLaunchIds, setFastLaunchIds] = useState<string[]>(initial.fastLaunchIds);
  const [downloads, setDownloads] = useState<DownloadItem[]>(INITIAL_DOWNLOADS);
  const [profile, setProfile] = useState<UserProfile>(initial.profile);

  const [selectedGame, setSelectedGame] = useState<Game | null>(() => {
    try {
      const gParam = new URLSearchParams(window.location.search).get('game');
      if (gParam) {
        return GAMES_CATALOG.find((g) => g.id === gParam) || null;
      }
    } catch {}
    return null;
  });
  const [trailerGame, setTrailerGame] = useState<Game | null>(null);
  const [launchingGame, setLaunchingGame] = useState<Game | null>(() => {
    try {
      const pParam = new URLSearchParams(window.location.search).get('playgame');
      if (pParam) {
        return GAMES_CATALOG.find((g) => g.id === pParam) || null;
      }
    } catch {}
    return null;
  });
  const [cartOpen, setCartOpen] = useState(false);
  const [wishlistOpen, setWishlistOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  // Streaming State
  const [streamingCatalog, setStreamingCatalog] = useState<StreamingTitle[]>(() => STREAMING_CATALOG);
  const [streamingNav, setStreamingNav] = useState<StreamingNavSection>('home');
  const [streamingTypeFilter, setStreamingTypeFilter] = useState<StreamingTypeFilter>('All');
  const [streamingSearch, setStreamingSearch] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get('q') || '';
    } catch {
      return '';
    }
  });
  const [watchProgress, setWatchProgress] = useState<WatchProgress[]>(initialStream.watchProgress);
  const [myListIds, setMyListIds] = useState<string[]>(initialStream.myListIds);
  const [likedIds, setLikedIds] = useState<string[]>(initialStream.likedIds);
  const [streamDownloadIds, setStreamDownloadIds] = useState<string[]>(
    initialStream.streamDownloadIds
  );
  const [streamingSettings, setStreamingSettings] = useState<StreamingSettings>(
    initialStream.streamingSettings
  );
  const [selectedStreamTitle, setSelectedStreamTitle] = useState<StreamingTitle | null>(() => {
    try {
      const titleParam = new URLSearchParams(window.location.search).get('title');
      if (titleParam) {
        return STREAMING_CATALOG.find((t) => t.id === titleParam) ?? null;
      }
    } catch {}
    return null;
  });
  const [activePlayer, setActivePlayer] = useState<ActivePlayerSession | null>(() => {
    try {
      const playParam = new URLSearchParams(window.location.search).get('play');
      if (playParam) {
        const title = STREAMING_CATALOG.find((t) => t.id === playParam);
        if (title) {
          const epParam = new URLSearchParams(window.location.search).get('ep');
          return {
            title,
            episodeId: epParam || title.episodes?.[0]?.id,
            startTime: 0,
          };
        }
      }
    } catch {}
    return null;
  });
  const pwa = usePwaMobile();
  const [offlineMovies, setOfflineMovies] = useState<OfflineMovieSummary[]>([]);
  const [movieDownloadProgress, setMovieDownloadProgress] = useState<MovieDownloadProgress | null>(null);
  const movieDownloadAbortRef = useRef<AbortController | null>(null);

  const [streamUtilityModal, setStreamUtilityModal] = useState<'settings' | 'help' | null>(null);
  const [streamingSearchResults, setStreamingSearchResults] = useState<StreamingTitle[]>([]);
  const [isSearchingStreaming, setIsSearchingStreaming] = useState(false);
  const [remindersIds, setRemindersIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('play_reminders_v1');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [reminderTitles, setReminderTitles] = useState<Record<string, StreamingTitle>>({});
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem('play_auth_user_v1');
      if (!raw) return false;
      const u = JSON.parse(raw);
      return Boolean(u?.email && u.email !== 'playerone@play.app');
    } catch {
      return false;
    }
  });
  const [isFirstVisitPrompt, setIsFirstVisitPrompt] = useState<boolean>(false);
  const [authOpen, setAuthOpen] = useState(() => {
    try {
      if (new URLSearchParams(window.location.search).get('auth') === 'true') return true;
      const hasUser = Boolean(localStorage.getItem('play_auth_user_v1'));
      const seenOnboarding = Boolean(localStorage.getItem('play_onboarding_seen_v1'));
      // First visit: invite visitor to create a free account saved in Neon PostgreSQL
      return !hasUser && !seenOnboarding;
    } catch {
      return false;
    }
  });
  const [aiProfileOpen, setAiProfileOpen] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get('profile') === 'true';
    } catch {
      return false;
    }
  });

  // Load offline movies saved in IndexedDB (Mobile / PWA)
  useEffect(() => {
    listOfflineMovies().then((list) => {
      setOfflineMovies(list);
    });
  }, []);

  // Hydrate authenticated user profile & cloud preferences from Neon PostgreSQL (/api/user)
  const applyCloudUser = useCallback((u: CloudUserRecord) => {
    setIsAuthenticated(Boolean(u.email && u.email !== 'playerone@play.app'));
    setProfile((prev) => ({
      ...prev,
      email: u.email,
      username: u.username || prev.username,
      statusText: u.statusText || prev.statusText,
      avatarImage: u.avatarUrl || prev.avatarImage,
    }));
    if (Array.isArray(u.streamingListIds)) setMyListIds(u.streamingListIds);
    if (Array.isArray(u.streamingLikedIds)) setLikedIds(u.streamingLikedIds);
    if (Array.isArray(u.watchProgress) && u.watchProgress.length > 0) setWatchProgress(u.watchProgress);
    if (Array.isArray(u.remindersIds)) setRemindersIds(u.remindersIds);
    if (Array.isArray(u.libraryIds) && u.libraryIds.length > 0) setLibraryIds(u.libraryIds);
    if (Array.isArray(u.wishlistIds) && u.wishlistIds.length > 0) setWishlistIds(u.wishlistIds);
    if (u.streamingSettings && Object.keys(u.streamingSettings).length > 0) {
      setStreamingSettings((prev) => ({ ...prev, ...u.streamingSettings }));
    }
  }, []);

  useEffect(() => {
    try {
      const hasUser = Boolean(localStorage.getItem('play_auth_user_v1'));
      const seenOnboarding = Boolean(localStorage.getItem('play_onboarding_seen_v1'));
      if (!hasUser && !seenOnboarding) {
        setIsFirstVisitPrompt(true);
      }
      const raw = localStorage.getItem('play_auth_user_v1');
      if (raw) {
        const localUser = JSON.parse(raw);
        if (localUser?.email) {
          applyCloudUser(localUser);
          neonSaveManager.fetchUserProfile(localUser.email).then((cloudUser) => {
            if (cloudUser) {
              localStorage.setItem('play_auth_user_v1', JSON.stringify(cloudUser));
              applyCloudUser(cloudUser);
            }
          });
        }
      }
    } catch {}
  }, [applyCloudUser]);

  // Persist reminders locally
  useEffect(() => {
    try {
      localStorage.setItem('play_reminders_v1', JSON.stringify(remindersIds));
    } catch {}
  }, [remindersIds]);

  // Debounced auto-sync of all preferences, Continue Watching, My List & Profile to Neon PostgreSQL
  useEffect(() => {
    if (!isAuthenticated || !profile.email) return;
    const timer = window.setTimeout(() => {
      neonSaveManager.syncFullUserProfile({
        email: profile.email!,
        username: profile.username,
        statusText: profile.statusText,
        watchProgress,
        streamingListIds: myListIds,
        streamingLikedIds: likedIds,
        remindersIds,
        streamingSettings,
        libraryIds,
        wishlistIds,
      });
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [
    isAuthenticated,
    profile.email,
    profile.username,
    profile.statusText,
    watchProgress,
    myListIds,
    likedIds,
    remindersIds,
    streamingSettings,
    libraryIds,
    wishlistIds,
  ]);

  // Fetch full live & cloud streaming catalog on startup
  useEffect(() => {
    let isCancelled = false;
    async function initCatalog() {
      try {
        const fullCatalog = await loadFullStreamingCatalog();
        if (!isCancelled && fullCatalog && fullCatalog.length > 0) {
          setStreamingCatalog(fullCatalog);
        }
      } catch (err) {
        console.warn('Failed to load streaming catalog:', err);
      }
    }
    initCatalog();
    return () => {
      isCancelled = true;
    };
  }, []);

  // Live search debounced
  useEffect(() => {
    const q = streamingSearch.trim();
    if (!q) {
      setStreamingSearchResults([]);
      setIsSearchingStreaming(false);
      return;
    }

    setIsSearchingStreaming(true);
    const timer = window.setTimeout(async () => {
      try {
        const liveResults = await searchStreamingCatalog(q);
        setStreamingSearchResults(liveResults);
      } catch (e) {
        console.error('Search error:', e);
      } finally {
        setIsSearchingStreaming(false);
      }
    }, 300);

    return () => window.clearTimeout(timer);
  }, [streamingSearch]);

  // Persist Games collections to localStorage
  useEffect(() => {
    try {
      const payload: PersistedState = {
        cartIds,
        wishlistIds,
        libraryIds,
        fastLaunchIds,
        profile,
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [cartIds, wishlistIds, libraryIds, fastLaunchIds, profile]);

  // Persist Streaming collections & mode to localStorage
  useEffect(() => {
    try {
      const payload: PersistedStreamingState = {
        appMode,
        watchProgress,
        myListIds,
        likedIds,
        streamDownloadIds,
        streamingSettings,
      };
      window.localStorage.setItem(STREAMING_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [appMode, watchProgress, myListIds, likedIds, streamDownloadIds, streamingSettings]);

  // Subtle live download ticker for Games
  useEffect(() => {
    const hasActive = downloads.some((d) => d.status === 'downloading');
    if (!hasActive) return;
    const timer = window.setInterval(() => {
      setDownloads((prev) => advanceDownloadProgress(prev, 0.2));
    }, 3500);
    return () => window.clearInterval(timer);
  }, [downloads]);

  const gamesById = useMemo(
    () => new Map(GAMES_CATALOG.map((game) => [game.id, game])),
    []
  );

  const heroGames = useMemo(
    () =>
      HERO_FEATURED_IDS.map((id) => gamesById.get(id)).filter(
        (g): g is Game => Boolean(g)
      ),
    [gamesById]
  );

  const fastLaunchGames = useMemo(
    () =>
      fastLaunchIds
        .map((id) => gamesById.get(id))
        .filter((g): g is Game => Boolean(g)),
    [fastLaunchIds, gamesById]
  );

  const libraryGames = useMemo(
    () =>
      libraryIds
        .map((id) => gamesById.get(id))
        .filter((g): g is Game => Boolean(g)),
    [libraryIds, gamesById]
  );

  const allDiscountedGames = useMemo(() => getDiscountedGames(GAMES_CATALOG), []);

  const popularGames = useMemo(
    () => GAMES_CATALOG.filter((g) => g.isHeroFeatured || g.isDiscountSpotlight),
    []
  );

  const ps1Games = useMemo(
    () => GAMES_CATALOG.filter((g) => g.console === 'PS1'),
    []
  );

  const snesGames = useMemo(
    () => GAMES_CATALOG.filter((g) => g.console === 'SNES'),
    []
  );

  const gameboyGames = useMemo(
    () =>
      GAMES_CATALOG.filter(
        (g) => g.console === 'GBA' || g.console === 'GBC' || g.console === 'GB'
      ),
    []
  );

  const paginatedDiscounts = useMemo(
    () => paginateItems(allDiscountedGames, discountPage, 4),
    [allDiscountedGames, discountPage]
  );

  const hasActiveSearchOrFilter =
    searchQuery.trim().length > 0 ||
    filter.category !== 'All' ||
    filter.onlyDiscounts ||
    filter.maxPrice < 100 ||
    filter.sortBy !== 'featured';

  const filteredCatalog = useMemo(
    () => filterAndSortGames(GAMES_CATALOG, searchQuery, filter),
    [searchQuery, filter]
  );

  const filteredStreamingTitles = useMemo(() => {
    const localFiltered = filterStreamingTitles(streamingCatalog, {
      query: streamingSearch,
      typeFilter: streamingTypeFilter,
      navSection: streamingNav,
      myListIds,
      watchProgress,
      downloadedIds: streamDownloadIds,
    });

    if (streamingSearch.trim().length > 0 && streamingSearchResults.length > 0) {
      const localIds = new Set(localFiltered.map((t) => t.id));
      const newItems = streamingSearchResults.filter((t) => !localIds.has(t.id));
      return [...localFiltered, ...newItems];
    }

    return localFiltered;
  }, [
    streamingCatalog,
    streamingSearch,
    streamingSearchResults,
    streamingTypeFilter,
    streamingNav,
    myListIds,
    watchProgress,
    streamDownloadIds,
  ]);

  // Games Handlers
  const handleToggleCart = (gameId: string) => {
    setCartIds((prev) => toggleIdInList(prev, gameId));
  };

  const handleToggleWishlist = (gameId: string) => {
    setWishlistIds((prev) => toggleIdInList(prev, gameId));
  };

  const handleHeroPrimaryAction = (game: Game) => {
    setLaunchingGame(game);
  };

  const handleCheckout = () => {
    const purchased = [...cartIds];
    setLibraryIds((prev) => Array.from(new Set([...prev, ...purchased])));
    setCartIds([]);

    const firstNewId = purchased.find((id) => !downloads.some((d) => d.gameId === id));
    if (firstNewId) {
      const game = gamesById.get(firstNewId);
      if (game) {
        setDownloads((prev) => [
          {
            gameId: game.id,
            progress: 12,
            status: 'downloading',
            speedMbps: 72.5,
            totalGb: game.sizeGb,
          },
          ...prev,
        ]);
      }
    }
  };

  const handleStartDownload = (game: Game) => {
    setDownloads((prev) => {
      const existing = prev.find((d) => d.gameId === game.id);
      if (existing) {
        return prev.map((d) =>
          d.gameId === game.id
            ? {
                ...d,
                progress: d.status === 'completed' ? 5 : d.progress,
                status: 'downloading',
                speedMbps: 71.2,
              }
            : d
        );
      }
      return [
        {
          gameId: game.id,
          progress: 5,
          status: 'downloading',
          speedMbps: 71.2,
          totalGb: game.sizeGb,
        },
        ...prev,
      ];
    });
  };

  const handleToggleDownloadPause = (gameId: string) => {
    setDownloads((prev) => toggleDownloadPause(prev, gameId));
  };

  const handleRemoveDownload = (gameId: string) => {
    setDownloads((prev) => prev.filter((d) => d.gameId !== gameId));
  };

  const handleToggleFastLaunch = (gameId: string) => {
    setFastLaunchIds((prev) => toggleIdInList(prev, gameId));
  };

  const handleResetFilters = () => {
    setSearchQuery('');
    setFilter(DEFAULT_FILTER);
    setViewAllDiscounts(false);
  };

  const handleSelectNav = (section: NavSection) => {
    setActiveNav(section);
    setViewAllDiscounts(false);
    if (section === 'home') {
      setSearchQuery('');
      setFilter(DEFAULT_FILTER);
    }
  };

  // Streaming Handlers
  const handleSelectStreamingNav = (section: StreamingNavSection) => {
    setStreamingNav(section);
    if (section === 'home') {
      setStreamingTypeFilter('All');
      setStreamingSearch('');
    }
  };

  const handleResetStreamingFilters = () => {
    setStreamingNav('home');
    setStreamingTypeFilter('All');
    setStreamingSearch('');
  };

  const handleToggleMyList = (titleId: string) => {
    setMyListIds((prev) => toggleIdInList(prev, titleId));
  };

  const handleToggleLike = (titleId: string) => {
    setLikedIds((prev) => toggleIdInList(prev, titleId));
  };

  const handleToggleReminder = useCallback((item: StreamingTitle) => {
    setRemindersIds((prev) => {
      const exists = prev.includes(item.id);
      return exists ? prev.filter((id) => id !== item.id) : [item.id, ...prev];
    });
    setReminderTitles((prev) => ({ ...prev, [item.id]: item }));
  }, []);

  const handleRemoveWatchProgress = useCallback((titleId: string) => {
    setWatchProgress((prev) => prev.filter((p) => p.titleId !== titleId));
  }, []);

  // Live dynamic notifications for the top-bar Bell (Sininho)
  const notifications = useMemo<AppNotificationItem[]>(() => {
    const items: AppNotificationItem[] = [];
    if (isAuthenticated) {
      items.push({
        id: 'notif-cloud-active',
        title: `Bem-vindo, ${profile.username}`,
        body: 'Sua conta gratuita esta sincronizada no Neon PostgreSQL (progresso, lista e preferencias).',
        tag: 'Nuvem',
      });
    } else {
      items.push({
        id: 'notif-create-account',
        title: 'Crie sua conta gratuita',
        body: 'Salve o que voce assiste, sua lista e preferencias na nuvem em qualquer dispositivo.',
        tag: 'Gratis',
      });
    }

    for (const remId of remindersIds.slice(0, 4)) {
      const found = reminderTitles[remId] || streamingCatalog.find((t) => t.id === remId);
      if (found) {
        items.push({
          id: `notif-rem-${found.id}`,
          title: `Lembrete: ${found.title}`,
          body: `Estreia ${found.releaseNote || found.year}. Toque para abrir detalhes.`,
          tag: 'Em Breve',
          targetTitle: found,
        });
      }
    }

    const latestReleases = streamingCatalog.filter((t) => t.year >= 2026).slice(0, 3);
    for (const rel of latestReleases) {
      items.push({
        id: `notif-new-${rel.id}`,
        title: rel.title,
        body: `Lancamento ${rel.year} disponivel em 1080p com legendas PT-BR.`,
        tag: 'Novo',
        targetTitle: rel,
      });
    }

    return items;
  }, [isAuthenticated, profile.username, remindersIds, reminderTitles, streamingCatalog]);

  const handleStartMovieDownload = useCallback(
    async (movie: StreamingTitle) => {
      if (!pwa.isMobileOrPwa || movie.isSeries) return;
      if (movieDownloadAbortRef.current) {
        movieDownloadAbortRef.current.abort();
      }
      const controller = new AbortController();
      movieDownloadAbortRef.current = controller;

      try {
        await downloadMovieOffline(
          movie,
          (prog) => setMovieDownloadProgress(prog),
          controller.signal
        );
        const updated = await listOfflineMovies();
        setOfflineMovies(updated);
        setStreamDownloadIds((prev) => (prev.includes(movie.id) ? prev : [...prev, movie.id]));
        window.setTimeout(() => setMovieDownloadProgress(null), 1500);
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          console.error('Offline movie download failed:', err);
        }
        setMovieDownloadProgress(null);
      } finally {
        if (movieDownloadAbortRef.current === controller) {
          movieDownloadAbortRef.current = null;
        }
      }
    },
    [pwa.isMobileOrPwa]
  );

  const handleCancelMovieDownload = useCallback(() => {
    if (movieDownloadAbortRef.current) {
      movieDownloadAbortRef.current.abort();
      movieDownloadAbortRef.current = null;
    }
    setMovieDownloadProgress(null);
  }, []);

  const handleDeleteOfflineMovie = useCallback(async (movieId: string) => {
    try {
      await deleteOfflineMovie(movieId);
      const updated = await listOfflineMovies();
      setOfflineMovies(updated);
      setStreamDownloadIds((prev) => prev.filter((id) => id !== movieId));
    } catch {}
  }, []);

  const handlePlayOfflineMovie = useCallback((movie: OfflineMovieSummary) => {
    const offlineTitle: StreamingTitle = {
      id: movie.id,
      title: movie.title,
      type: 'Movies',
      year: movie.year,
      maturity: movie.maturity,
      rating: movie.rating,
      quality: 'Full HD',
      genres: movie.genres,
      synopsis: movie.synopsis,
      heroImage: movie.backdrop,
      cardImage: movie.poster,
      durationLabel: movie.durationLabel,
      durationSeconds: movie.durationSeconds,
      isSeries: false,
    };
    setSelectedStreamTitle(null);
    setActivePlayer({
      title: offlineTitle,
      startTime: 0,
      audioMode: 'legendado',
    });
  }, []);

  const handlePlayStreamingTitle = useCallback(
    (title: StreamingTitle, explicitEpisodeId?: string, audioMode?: 'legendado' | 'dublado') => {
      const saved = watchProgress.find((p) => p.titleId === title.id);
      const resolvedEpisodeId =
        explicitEpisodeId ?? saved?.episodeId ?? title.episodes?.[0]?.id;

      // Resume timestamp only if playing the same episode (or movie) and not practically finished
      const isSameEpisode =
        saved &&
        (resolvedEpisodeId ? saved.episodeId === resolvedEpisodeId : !saved.episodeId);
      const resumeSeconds =
        isSameEpisode && saved.currentTimeSeconds < saved.durationSeconds - 5
          ? saved.currentTimeSeconds
          : 0;

      setSelectedStreamTitle(null);
      setActivePlayer({
        title,
        episodeId: resolvedEpisodeId,
        startTime: resumeSeconds,
        audioMode: audioMode ?? 'legendado',
      });
    },
    [watchProgress]
  );

  const handlePlayerSelectEpisode = useCallback((nextEpisodeId: string) => {
    setActivePlayer((prev) =>
      prev
        ? {
            ...prev,
            episodeId: nextEpisodeId,
            startTime: 0,
          }
        : null
    );
  }, []);

  const handleWatchProgressUpdate = useCallback(
    (
      titleId: string,
      episodeId: string | undefined,
      currentTimeSeconds: number,
      durationSeconds: number
    ) => {
      setWatchProgress((prev) =>
        upsertWatchProgress(prev, {
          titleId,
          episodeId,
          currentTimeSeconds,
          durationSeconds,
          updatedAt: Date.now(),
        })
      );
    },
    []
  );

  const selectedDownload = selectedGame
    ? downloads.find((d) => d.gameId === selectedGame.id)
    : undefined;

  const selectedStreamProgress = selectedStreamTitle
    ? watchProgress.find((p) => p.titleId === selectedStreamTitle.id)
    : undefined;

  return (
    <div
      data-testid="gamestore-window"
      data-mode={appMode}
      className="flex h-[100dvh] min-h-[100dvh] w-full max-w-full overflow-hidden bg-[#0A0A0A] text-white"
    >
      {/* Full-Viewport 2-Column Shell: Adaptive Sidebar + Main Content */}
      <div className="flex flex-1 min-w-0 min-h-0 w-full max-w-full lg:gap-5 p-3 sm:p-5 overflow-hidden">
        <Sidebar
          appMode={appMode}
          onChangeAppMode={(mode) => {
            setAppMode(mode);
            setMobileSidebarOpen(false);
          }}
          activeNav={activeNav}
          onSelectNav={handleSelectNav}
          streamingNav={streamingNav}
          onSelectStreamingNav={handleSelectStreamingNav}
          onOpenStreamingSettings={() => setStreamUtilityModal('settings')}
          onOpenStreamingHelp={() => setStreamUtilityModal('help')}
          fastLaunchGames={fastLaunchGames}
          onFastLaunch={(game) => setLaunchingGame(game)}
          downloads={downloads}
          gamesById={gamesById}
          onToggleDownloadPause={handleToggleDownloadPause}
          onRemoveDownload={handleRemoveDownload}
          mobileOpen={mobileSidebarOpen}
          onCloseMobile={() => setMobileSidebarOpen(false)}
        />

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {appMode === 'streaming' ? (
            <>
              <StreamingTopBar
                searchQuery={streamingSearch}
                onSearchChange={(val) => {
                  setStreamingSearch(val);
                  if (val.trim().length > 0 && streamingNav === 'coming-soon') {
                    setStreamingNav('home');
                  }
                }}
                typeFilter={streamingTypeFilter}
                onSelectTypeFilter={(nextFilter) => {
                  setStreamingTypeFilter(nextFilter);
                  if (streamingNav === 'coming-soon') {
                    setStreamingNav('home');
                  }
                }}
                profile={profile}
                isAuthenticated={isAuthenticated}
                notifications={notifications}
                onSelectNotification={(item) => {
                  if (item.id === 'notif-create-account') {
                    setAuthOpen(true);
                  } else if (item.targetTitle) {
                    setSelectedStreamTitle(item.targetTitle);
                  }
                }}
                onOpenProfile={() => setAiProfileOpen(true)}
                onOpenAuth={() => setAuthOpen(true)}
                onOpenMobileMenu={() => setMobileSidebarOpen(true)}
              />

              <main className="mt-4 sm:mt-5 flex-1 overflow-y-auto pr-1 pb-20 md:pb-2 store-scroll">
                <PwaInstallBanner pwa={pwa} />
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={`streaming-${streamingNav}-${streamingTypeFilter}`}
                    variants={SCREEN_VARIANTS}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                  >
                    <StreamingHomeView
                      allTitles={streamingCatalog}
                      filteredTitles={filteredStreamingTitles}
                      navSection={streamingNav}
                      typeFilter={streamingTypeFilter}
                      searchQuery={streamingSearch}
                      watchProgress={watchProgress}
                      myListIds={myListIds}
                      likedIds={likedIds}
                      remindersIds={remindersIds}
                      isSearching={isSearchingStreaming}
                      suspendPreview={Boolean(activePlayer || selectedStreamTitle)}
                      isMobileOrPwa={pwa.isMobileOrPwa}
                      offlineMovies={offlineMovies}
                      movieDownloadProgress={movieDownloadProgress}
                      onPlayTitle={handlePlayStreamingTitle}
                      onSelectTitle={(title) => setSelectedStreamTitle(title)}
                      onToggleMyList={handleToggleMyList}
                      onToggleLike={handleToggleLike}
                      onToggleReminder={handleToggleReminder}
                      onRemoveWatchProgress={handleRemoveWatchProgress}
                      onResetFilters={handleResetStreamingFilters}
                      onSearchChange={setStreamingSearch}
                      onPlayOfflineMovie={handlePlayOfflineMovie}
                      onDeleteOfflineMovie={handleDeleteOfflineMovie}
                      onCancelMovieDownload={handleCancelMovieDownload}
                    />
                  </motion.div>
                </AnimatePresence>
              </main>
            </>
          ) : (
            <>
              <TopBar
                searchQuery={searchQuery}
                onSearchChange={(val) => {
                  setSearchQuery(val);
                  if (val.trim().length > 0 && activeNav === 'library') {
                    setActiveNav('home');
                  }
                }}
                filter={filter}
                onFilterChange={setFilter}
                onResetFilters={handleResetFilters}
                wishlistCount={wishlistIds.length}
                cartCount={cartIds.length}
                profile={profile}
                onOpenWishlist={() => setWishlistOpen(true)}
                onOpenCart={() => setCartOpen(true)}
                onOpenProfile={() => (isAuthenticated ? setAiProfileOpen(true) : setAuthOpen(true))}
                onOpenMobileMenu={() => setMobileSidebarOpen(true)}
              />

              <main className="mt-4 sm:mt-5 flex-1 overflow-y-auto pr-1 pb-20 md:pb-2 store-scroll">
                <PwaInstallBanner pwa={pwa} />
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={`games-${activeNav}`}
                    variants={SCREEN_VARIANTS}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                  >
                    {activeNav === 'library' ? (
                  <LibraryView
                    libraryGames={libraryGames}
                    fastLaunchIds={fastLaunchIds}
                    downloads={downloads}
                    onPlayGame={(game) => setLaunchingGame(game)}
                    onStartDownload={handleStartDownload}
                    onToggleDownloadPause={handleToggleDownloadPause}
                    onToggleFastLaunch={handleToggleFastLaunch}
                    onSelectGame={(game) => setSelectedGame(game)}
                    onExploreStore={() => handleSelectNav('home')}
                  />
                ) : activeNav === 'categories' || hasActiveSearchOrFilter ? (
                  <CategoriesView
                    games={filteredCatalog}
                    filter={filter}
                    onFilterChange={setFilter}
                    cartIds={cartIds}
                    libraryIds={libraryIds}
                    onSelectGame={(game) => setSelectedGame(game)}
                    onPlayGame={(game) => setLaunchingGame(game)}
                    onQuickAddCart={handleToggleCart}
                    onResetFilters={handleResetFilters}
                  />
                ) : viewAllDiscounts ? (
                  <section aria-label="All discounted games" className="space-y-5">
                    <div className="flex items-center justify-between">
                      <div>
                        <h1 className="text-xl font-bold text-white">
                          Games with discounts
                        </h1>
                        <p className="mt-0.5 text-xs text-neutral-400 tabular-nums">
                          Showing all {allDiscountedGames.length} discounted titles
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setViewAllDiscounts(false)}
                        className="rounded-xl bg-[#1A1A1A] px-4 py-2 text-xs font-semibold text-[#FF2A3B] hover:bg-[#242424]"
                      >
                        Back to Home
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 min-[2100px]:grid-cols-8 min-[2500px]:grid-cols-9 min-[3000px]:grid-cols-11 min-[3400px]:grid-cols-12">
                      {allDiscountedGames.map((game) => (
                        <GameCard
                          key={game.id}
                          game={game}
                          isInCart={cartIds.includes(game.id)}
                          isOwned={libraryIds.includes(game.id)}
                          onSelectGame={(g) => setSelectedGame(g)}
                          onPlayGame={(g) => setLaunchingGame(g)}
                          onQuickAddCart={handleToggleCart}
                        />
                      ))}
                    </div>
                  </section>
                ) : (
                  <div className="space-y-8 pb-6 select-none">
                    <HeroCarousel
                      games={heroGames}
                      activeIndex={heroIndex}
                      onSelectIndex={setHeroIndex}
                      wishlistIds={wishlistIds}
                      cartIds={cartIds}
                      libraryIds={libraryIds}
                      onToggleWishlist={handleToggleWishlist}
                      onPrimaryAction={handleHeroPrimaryAction}
                      onWatchTrailer={(game) => setTrailerGame(game)}
                      onSelectGame={(game) => setSelectedGame(game)}
                    />

                    {/* 1. Destaques da Galeria & Mais Jogados */}
                    <section aria-label="Destaques e Mais Jogados" className="space-y-4">
                      <div className="flex items-center justify-between">
                        <div>
                          <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-white">
                            Destaques da Galeria & Mais Jogados
                          </h2>
                          <p className="text-xs text-neutral-400">
                            Títulos lendários prontos para selecionar ou jogar direto no emulador
                          </p>
                        </div>
                        <span className="text-xs text-neutral-500 font-medium">
                          {popularGames.length} títulos
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 min-[2100px]:grid-cols-8 min-[2500px]:grid-cols-9 min-[3000px]:grid-cols-11 min-[3400px]:grid-cols-12">
                        {popularGames.map((game) => (
                          <GameCard
                            key={game.id}
                            game={game}
                            isInCart={cartIds.includes(game.id)}
                            isOwned={libraryIds.includes(game.id)}
                            onSelectGame={(g) => setSelectedGame(g)}
                            onPlayGame={(g) => setLaunchingGame(g)}
                            onQuickAddCart={handleToggleCart}
                          />
                        ))}
                      </div>
                    </section>

                    {/* 2. PlayStation 1 (PS1) Clássicos */}
                    <section aria-label="PlayStation 1 Clássicos" className="space-y-4">
                      <div className="flex items-center justify-between">
                        <div>
                          <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-white">
                            PlayStation 1 (PS1) - Clássicos do R36S
                          </h2>
                          <p className="text-xs text-neutral-400">
                            Capas oficiais em alta resolução com suporte a save no Neon PostgreSQL
                          </p>
                        </div>
                        <span className="text-xs text-neutral-500 font-medium">
                          {ps1Games.length} títulos
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 min-[2100px]:grid-cols-8 min-[2500px]:grid-cols-9 min-[3000px]:grid-cols-11 min-[3400px]:grid-cols-12">
                        {ps1Games.map((game) => (
                          <GameCard
                            key={game.id}
                            game={game}
                            isInCart={cartIds.includes(game.id)}
                            isOwned={libraryIds.includes(game.id)}
                            onSelectGame={(g) => setSelectedGame(g)}
                            onPlayGame={(g) => setLaunchingGame(g)}
                            onQuickAddCart={handleToggleCart}
                          />
                        ))}
                      </div>
                    </section>

                    {/* 3. Super Nintendo (SNES) */}
                    <section aria-label="Super Nintendo" className="space-y-4">
                      <div className="flex items-center justify-between">
                        <div>
                          <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-white">
                            Super Nintendo (SNES)
                          </h2>
                          <p className="text-xs text-neutral-400">
                            Grandes aventuras inesquecíveis da era 16-bits
                          </p>
                        </div>
                        <span className="text-xs text-neutral-500 font-medium">
                          {snesGames.length} títulos
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 min-[2100px]:grid-cols-8 min-[2500px]:grid-cols-9 min-[3000px]:grid-cols-11 min-[3400px]:grid-cols-12">
                        {snesGames.map((game) => (
                          <GameCard
                            key={game.id}
                            game={game}
                            isInCart={cartIds.includes(game.id)}
                            isOwned={libraryIds.includes(game.id)}
                            onSelectGame={(g) => setSelectedGame(g)}
                            onPlayGame={(g) => setLaunchingGame(g)}
                            onQuickAddCart={handleToggleCart}
                          />
                        ))}
                      </div>
                    </section>

                    {/* 4. Game Boy Advance & Color (GBA / GBC) */}
                    <section aria-label="Game Boy Advance e Color" className="space-y-4">
                      <div className="flex items-center justify-between">
                        <div>
                          <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-white">
                            Game Boy Advance & Color (GBA / GBC)
                          </h2>
                          <p className="text-xs text-neutral-400">
                            Aventuras portáteis clássicas prontas para rodar no navegador
                          </p>
                        </div>
                        <span className="text-xs text-neutral-500 font-medium">
                          {gameboyGames.length} títulos
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 min-[2100px]:grid-cols-8 min-[2500px]:grid-cols-9 min-[3000px]:grid-cols-11 min-[3400px]:grid-cols-12">
                        {gameboyGames.map((game) => (
                          <GameCard
                            key={game.id}
                            game={game}
                            isInCart={cartIds.includes(game.id)}
                            isOwned={libraryIds.includes(game.id)}
                            onSelectGame={(g) => setSelectedGame(g)}
                            onPlayGame={(g) => setLaunchingGame(g)}
                            onQuickAddCart={handleToggleCart}
                          />
                        ))}
                      </div>
                    </section>
                  </div>
                )}
                  </motion.div>
                </AnimatePresence>
              </main>
            </>
          )}
        </div>
      </div>

      {/* Games & Streaming Modals with Framer Motion AnimatePresence + Lazy Code Splitting */}
      <AnimatePresence>
        {selectedGame && (
          <GameDetailModal
            key={`game-detail-${selectedGame.id}`}
            game={selectedGame}
            isOwned={libraryIds.includes(selectedGame.id)}
            isInCart={cartIds.includes(selectedGame.id)}
            isWishlisted={wishlistIds.includes(selectedGame.id)}
            isDownloading={selectedDownload?.status === 'downloading'}
            onClose={() => setSelectedGame(null)}
            onToggleCart={handleToggleCart}
            onToggleWishlist={handleToggleWishlist}
            onPlayGame={(game) => {
              setSelectedGame(null);
              setLaunchingGame(game);
            }}
            onStartDownload={handleStartDownload}
            onWatchTrailer={(game) => {
              setSelectedGame(null);
              setTrailerGame(game);
            }}
          />
        )}
      </AnimatePresence>

      <Suspense fallback={null}>
        {trailerGame && (
          <TrailerModal
            game={trailerGame}
            isInCart={cartIds.includes(trailerGame.id)}
            isOwned={libraryIds.includes(trailerGame.id)}
            onClose={() => setTrailerGame(null)}
            onPrimaryAction={handleHeroPrimaryAction}
          />
        )}

        {cartOpen && (
          <CartDrawer
            open={cartOpen}
            cartIds={cartIds}
            games={GAMES_CATALOG}
            onClose={() => setCartOpen(false)}
            onRemoveItem={handleToggleCart}
            onCheckout={handleCheckout}
            onGoToLibrary={() => handleSelectNav('library')}
          />
        )}

        {wishlistOpen && (
          <WishlistDrawer
            open={wishlistOpen}
            wishlistIds={wishlistIds}
            cartIds={cartIds}
            libraryIds={libraryIds}
            games={GAMES_CATALOG}
            onClose={() => setWishlistOpen(false)}
            onRemoveWishlist={handleToggleWishlist}
            onAddToCart={handleToggleCart}
            onSelectGame={(game) => setSelectedGame(game)}
          />
        )}

        {profileOpen && (
          <ProfileModal
            open={profileOpen}
            profile={profile}
            ownedCount={libraryIds.length}
            wishlistCount={wishlistIds.length}
            onClose={() => setProfileOpen(false)}
            onSaveProfile={(updates) =>
              setProfile((prev) => ({
                ...prev,
                username: updates.username,
                statusText: updates.statusText,
              }))
            }
          />
        )}

        {authOpen && (
          <AuthModal
            open={authOpen}
            defaultTab="register"
            isFirstVisit={isFirstVisitPrompt}
            initialWatchProgress={watchProgress}
            initialListIds={myListIds}
            initialLikedIds={likedIds}
            initialSettings={streamingSettings}
            onClose={() => {
              setAuthOpen(false);
              setIsFirstVisitPrompt(false);
            }}
            onLoginSuccess={(u) => {
              applyCloudUser(u);
              setIsFirstVisitPrompt(false);
            }}
          />
        )}

        {aiProfileOpen && (
          <AiProfileModal
            open={aiProfileOpen}
            profile={profile}
            catalog={streamingCatalog}
            watchProgress={watchProgress}
            myListIds={myListIds}
            ownedCount={libraryIds.length}
            onClose={() => setAiProfileOpen(false)}
            onOpenLogin={() => {
              setAiProfileOpen(false);
              setAuthOpen(true);
            }}
            onSaveProfile={(updates) =>
              setProfile((prev) => ({
                ...prev,
                username: updates.username,
                statusText: updates.statusText,
              }))
            }
            onLogout={() => {
              localStorage.removeItem('play_auth_user_v1');
              setIsAuthenticated(false);
              setProfile(INITIAL_USER_PROFILE);
              setAiProfileOpen(false);
              setAuthOpen(true);
            }}
          />
        )}

        <AnimatePresence>
          {launchingGame && (
            <EmulatorModal
              key={`emu-${launchingGame.id}`}
              game={launchingGame}
              onClose={() => setLaunchingGame(null)}
            />
          )}
        </AnimatePresence>
      </Suspense>

      {/* Streaming Detail & Settings Modals */}
      <AnimatePresence>
        {selectedStreamTitle && (
          <StreamingDetailModal
            key={`stream-detail-${selectedStreamTitle.id}`}
            title={selectedStreamTitle}
            progress={selectedStreamProgress}
            isInMyList={myListIds.includes(selectedStreamTitle.id)}
            isLiked={likedIds.includes(selectedStreamTitle.id)}
            isDownloaded={offlineMovies.some((m) => m.id === selectedStreamTitle.id)}
            downloadedSizeBytes={
              offlineMovies.find((m) => m.id === selectedStreamTitle.id)?.sizeBytes ?? 0
            }
            movieDownloadProgress={movieDownloadProgress}
            isMobileOrPwa={pwa.isMobileOrPwa}
            onClose={() => setSelectedStreamTitle(null)}
            onPlay={handlePlayStreamingTitle}
            onToggleMyList={handleToggleMyList}
            onToggleLike={handleToggleLike}
            onStartMovieDownload={handleStartMovieDownload}
            onCancelMovieDownload={handleCancelMovieDownload}
            onDeleteOfflineMovie={handleDeleteOfflineMovie}
            relatedTitles={
              !selectedStreamTitle.isSeries
                ? streamingCatalog
                    .filter((t) => !t.isSeries && t.id !== selectedStreamTitle.id)
                    .slice(0, 8)
                : []
            }
            onSelectRelatedTitle={(rel) => setSelectedStreamTitle(rel)}
          />
        )}
      </AnimatePresence>

      <Suspense fallback={null}>
        <AnimatePresence>
          {activePlayer && (
            <VideoPlayerModal
              key={`player-${activePlayer.title.id}`}
              title={activePlayer.title}
              episodeId={activePlayer.episodeId}
              initialTimeSeconds={activePlayer.startTime}
              preferredAudioMode={activePlayer.audioMode ?? 'legendado'}
              settings={streamingSettings}
              isMobileOrPwa={pwa.isMobileOrPwa}
              isMovieDownloaded={offlineMovies.some((m) => m.id === activePlayer.title.id)}
              movieDownloadProgress={movieDownloadProgress}
              onStartMovieDownload={handleStartMovieDownload}
              onClose={() => setActivePlayer(null)}
              onSelectEpisode={handlePlayerSelectEpisode}
              onProgressUpdate={handleWatchProgressUpdate}
            />
          )}
        </AnimatePresence>
      </Suspense>

      <AnimatePresence>
        {streamUtilityModal && (
          <StreamingSettingsHelpModal
            key={`stream-util-${streamUtilityModal}`}
            mode={streamUtilityModal}
            settings={streamingSettings}
            isMobileOrPwa={pwa.isMobileOrPwa}
            onUpdateSettings={setStreamingSettings}
            onClose={() => setStreamUtilityModal(null)}
          />
        )}
      </AnimatePresence>

      {/* Mobile / PWA Native Bottom Navigation Bar */}
      {!activePlayer && !launchingGame && (
        <MobileBottomNav
          appMode={appMode}
          streamingNav={streamingNav}
          streamingTypeFilter={streamingTypeFilter}
          offlineCount={offlineMovies.length}
          onSelectHome={() => {
            setAppMode('streaming');
            setStreamingNav('home');
            setStreamingTypeFilter('All');
            setStreamingSearch('');
          }}
          onSelectMovies={() => {
            setAppMode('streaming');
            setStreamingNav('home');
            setStreamingTypeFilter('Movies');
            setStreamingSearch('');
          }}
          onSelectSeries={() => {
            setAppMode('streaming');
            setStreamingNav('home');
            setStreamingTypeFilter('Series');
            setStreamingSearch('');
          }}
          onSelectDownloads={() => {
            setAppMode('streaming');
            setStreamingNav('downloads');
            setStreamingTypeFilter('All');
            setStreamingSearch('');
          }}
          onSelectGames={() => {
            setAppMode('games');
          }}
        />
      )}
    </div>
  );
}
