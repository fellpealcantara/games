import { useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  ArrowLeft,
  Bell,
  BellRing,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  Download,
  Film,
  HardDrive,
  Info,
  ListVideo,
  Loader2,
  Play,
  Plus,
  Search,
  Smartphone,
  Star,
  ThumbsUp,
  Timer,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  StreamSection,
  StreamingNavSection,
  StreamingTitle,
  StreamingTypeFilter,
  WatchProgress,
} from '../types/streaming';
import { HOT_SEARCH_KEYWORDS, STREAM_HOME_SECTIONS } from '../data/streaming';
import { formatMediaTime, getWatchProgressPercent } from '../utils/streamingLogic';
import {
  fetchUpcomingPremieres,
  resolveMediaImageUrl,
  resolveStreamingPlayback,
} from '../services/streamingService';
import { buildDynamicHomeSections } from '../utils/streamingCurator';
import type { MovieDownloadProgress, OfflineMovieSummary } from '../utils/offlineMovieStore';

interface StreamingHomeViewProps {
  allTitles: StreamingTitle[];
  filteredTitles: StreamingTitle[];
  navSection: StreamingNavSection;
  typeFilter: StreamingTypeFilter;
  searchQuery: string;
  watchProgress: WatchProgress[];
  myListIds: string[];
  likedIds: string[];
  remindersIds?: string[];
  isSearching?: boolean;
  suspendPreview?: boolean;
  isMobileOrPwa?: boolean;
  offlineMovies?: OfflineMovieSummary[];
  movieDownloadProgress?: MovieDownloadProgress | null;
  onPlayTitle: (title: StreamingTitle, episodeId?: string, audioMode?: 'legendado' | 'dublado') => void;
  onSelectTitle: (title: StreamingTitle) => void;
  onToggleMyList: (titleId: string) => void;
  onToggleLike: (titleId: string) => void;
  onToggleReminder?: (title: StreamingTitle) => void;
  onRemoveWatchProgress?: (titleId: string) => void;
  onResetFilters: () => void;
  onSearchChange?: (val: string) => void;
  onPlayOfflineMovie?: (movie: OfflineMovieSummary) => void;
  onDeleteOfflineMovie?: (movieId: string) => void;
  onCancelMovieDownload?: () => void;
}

// Fallback preview clips only if a regional banner has no direct HLS source
const HERO_PREVIEW_CLIPS: string[] = [
  'https://media.w3.org/2010/05/sintel/trailer.mp4',
  'https://vjs.zencdn.net/v/oceans.mp4',
];

type SectionMediaTypeFilter = 'Todos' | 'Filmes' | 'Séries' | 'Animes';

export function StreamingHomeView({
  allTitles,
  filteredTitles,
  navSection,
  typeFilter,
  searchQuery,
  watchProgress,
  myListIds,
  likedIds,
  remindersIds = [],
  isSearching = false,
  suspendPreview = false,
  isMobileOrPwa = false,
  offlineMovies = [],
  movieDownloadProgress = null,
  onPlayTitle,
  onSelectTitle,
  onToggleMyList,
  onToggleLike,
  onToggleReminder,
  onRemoveWatchProgress,
  onResetFilters,
  onSearchChange,
  onPlayOfflineMovie,
  onDeleteOfflineMovie,
  onCancelMovieDownload,
}: StreamingHomeViewProps) {
  const heroTitles = allTitles.filter((t) => t.isHeroFeatured);
  const [heroIndex, setHeroIndex] = useState(0);
  const [isHeroMuted, setIsHeroMuted] = useState(true);
  const [videoLoaded, setVideoLoaded] = useState(false);
  const [crossfadeReady, setCrossfadeReady] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const heroVideoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);

  // Section Detail Screen State
  const [selectedSection, setSelectedSection] = useState<StreamSection | null>(null);
  const [sectionFilter, setSectionFilter] = useState<SectionMediaTypeFilter>('Todos');
  const [sectionInternalSearch, setSectionInternalSearch] = useState<string>('');

  // Discover & Coming Soon interactive state (Hooks MUST run before any conditional returns)
  const [discoverGenre, setDiscoverGenre] = useState<string>('Todos');
  const [discoverSort, setDiscoverSort] = useState<'rating' | 'recent' | 'alpha'>('rating');
  const [discoverType, setDiscoverType] = useState<'Todos' | 'Movies' | 'Series' | 'Animes'>('Todos');
  const [upcomingItems, setUpcomingItems] = useState<StreamingTitle[]>([]);
  const [loadingUpcoming, setLoadingUpcoming] = useState(false);

  useEffect(() => {
    if (navSection !== 'coming-soon' || upcomingItems.length > 0) return;
    let cancelled = false;
    setLoadingUpcoming(true);
    fetchUpcomingPremieres()
      .then((items) => {
        if (!cancelled && items.length > 0) {
          setUpcomingItems(items);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingUpcoming(false);
      });
    return () => {
      cancelled = true;
    };
  }, [navSection, upcomingItems.length]);

  const activeHero = heroTitles[heroIndex] ?? allTitles[0];
  const progressByTitleId = new Map(watchProgress.map((p) => [p.titleId, p]));

  // Dynamic Curated Sections Pipeline MUST run before any conditional returns (Rules of Hooks)
  const homeSections = useMemo(() => {
    return buildDynamicHomeSections({
      baseSections: STREAM_HOME_SECTIONS,
      catalog: allTitles,
      watchProgress,
      myListIds,
      typeFilter,
    });
  }, [allTitles, watchProgress, myListIds, typeFilter]);

  // Auto-scroll hero carousel every 12 seconds (only when not hovered and no player/modal open)
  useEffect(() => {
    if (isPaused || suspendPreview || heroTitles.length <= 1) return;
    const timer = window.setInterval(() => {
      setHeroIndex((prev) => (prev + 1) % heroTitles.length);
    }, 12000);
    return () => window.clearInterval(timer);
  }, [heroTitles.length, isPaused, suspendPreview]);

  const handlePrevHero = () => {
    setHeroIndex((prev) => (prev - 1 + heroTitles.length) % heroTitles.length);
  };

  const handleNextHero = () => {
    setHeroIndex((prev) => (prev + 1) % heroTitles.length);
  };

  // Video excerpt preview handling for active hero starting at 50% (real HLS excerpt from /api/stream)
  useEffect(() => {
    setVideoLoaded(false);
    setCrossfadeReady(false);

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const video = heroVideoRef.current;
    if (!video || !activeHero || suspendPreview) return;

    video.pause();

    let cancelled = false;
    let crossfadeTimer: number | null = null;
    let didSeekToHalf = false;

    const triggerCrossfade = () => {
      if (cancelled) return;
      setVideoLoaded(true);
      if (crossfadeTimer) window.clearTimeout(crossfadeTimer);
      crossfadeTimer = window.setTimeout(() => {
        if (!cancelled) setCrossfadeReady(true);
      }, 900);
    };

    const handleReadyToPlay = () => {
      if (cancelled || !video) return;
      if (!didSeekToHalf && video.duration && Number.isFinite(video.duration) && video.duration > 10) {
        video.currentTime = video.duration * 0.5;
        didSeekToHalf = true;
      }
      video.muted = isHeroMuted;
      video
        .play()
        .then(triggerCrossfade)
        .catch(() => {
          video.muted = true;
          video.play().then(triggerCrossfade).catch(() => {});
        });
    };

    const attachStream = (url: string) => {
      if (cancelled || !video) return;
      const isHls = url.includes('.m3u8') || url.startsWith('/api/hls');

      if (isHls && Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          capLevelToPlayerSize: true,
          maxBufferLength: 12,
        });
        hlsRef.current = hls;
        hls.loadSource(url);
        hls.attachMedia(video);

        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          handleReadyToPlay();
        });

        hls.on(Hls.Events.LEVEL_LOADED, (_, data) => {
          if (!didSeekToHalf && data.details?.totalduration && data.details.totalduration > 20) {
            video.currentTime = data.details.totalduration * 0.5;
            didSeekToHalf = true;
          }
        });

        hls.on(Hls.Events.ERROR, (_, err) => {
          if (err.fatal && !cancelled) {
            hls.destroy();
            hlsRef.current = null;
          }
        });
      } else {
        video.src = url;
        video.load();
      }
    };

    video.addEventListener('loadedmetadata', handleReadyToPlay);
    video.addEventListener('canplay', handleReadyToPlay);

    // Resolve real HLS stream of the featured movie/series in the background
    const directStream = activeHero.streamUrl;
    if (directStream && (directStream.includes('.m3u8') || directStream.endsWith('.mp4'))) {
      attachStream(directStream);
    } else {
      resolveStreamingPlayback({
        title: activeHero.title,
        isTv: Boolean(activeHero.isSeries),
        year: activeHero.year,
        tmdbId: activeHero.tmdbId,
        season: 1,
        episode: 1,
      }).then((res) => {
        if (cancelled) return;
        if (res?.streamUrl) {
          attachStream(res.streamUrl);
        } else {
          attachStream(HERO_PREVIEW_CLIPS[heroIndex % HERO_PREVIEW_CLIPS.length]);
        }
      });
    }

    return () => {
      cancelled = true;
      if (crossfadeTimer) window.clearTimeout(crossfadeTimer);
      video.removeEventListener('loadedmetadata', handleReadyToPlay);
      video.removeEventListener('canplay', handleReadyToPlay);
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      video.pause();
    };
  }, [activeHero?.id, activeHero?.title, heroIndex, suspendPreview]);

  // Keep mute state synced without restarting the stream
  useEffect(() => {
    if (heroVideoRef.current) {
      heroVideoRef.current.muted = isHeroMuted;
    }
  }, [isHeroMuted]);

  // Section Detail View
  if (selectedSection) {
    const rawItems = selectedSection.items;
    const moviesCount = rawItems.filter((i) => i.type === 'Movies').length;
    const seriesCount = rawItems.filter((i) => i.type === 'Series' || i.type === 'TV-Shows').length;
    const animesCount = rawItems.filter((i) => i.type === 'Animes').length;

    const filteredSectionItems = rawItems.filter((item) => {
      if (sectionFilter === 'Filmes' && item.type !== 'Movies') return false;
      if (
        sectionFilter === 'Séries' &&
        item.type !== 'Series' &&
        item.type !== 'TV-Shows'
      )
        return false;
      if (sectionFilter === 'Animes' && item.type !== 'Animes') return false;

      if (sectionInternalSearch.trim().length > 0) {
        const q = sectionInternalSearch.toLowerCase();
        return (
          item.title.toLowerCase().includes(q) ||
          item.genres.some((g) => g.toLowerCase().includes(q))
        );
      }
      return true;
    });

    return (
      <section aria-label={selectedSection.title} className="space-y-6 pb-6 select-none">
        {/* Header with Back Button */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setSelectedSection(null);
                setSectionInternalSearch('');
                setSectionFilter('Todos');
              }}
              className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#1A1A1A] text-neutral-300 hover:bg-[#262626] hover:text-white transition-colors"
              aria-label="Voltar para início"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div>
              <div className="flex items-center gap-2">
                <Film className="h-5 w-5 text-[#FF2A3B]" />
                <h1 className="text-2xl font-bold text-white tracking-tight">
                  {selectedSection.title}
                </h1>
              </div>
              <p className="mt-0.5 text-xs text-neutral-400">
                {rawItems.length} {rawItems.length === 1 ? 'obra disponível' : 'obras no catálogo oficial'}
              </p>
            </div>
          </div>

          {/* Internal search within this section */}
          <div className="relative w-full sm:w-64">
            <div className="flex h-10 items-center rounded-xl bg-[#161616] pl-3 pr-2 ring-1 ring-white/[0.06] focus-within:ring-[#E5192B]">
              <Search className="h-4 w-4 text-neutral-400 shrink-0" />
              <input
                type="text"
                value={sectionInternalSearch}
                onChange={(e) => setSectionInternalSearch(e.target.value)}
                placeholder="Filtrar nesta seção..."
                className="h-full w-full bg-transparent px-2 text-xs text-white placeholder-neutral-500 focus:outline-none"
              />
              {sectionInternalSearch.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSectionInternalSearch('')}
                  className="text-neutral-400 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Media type filter tabs with dynamic counts */}
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { label: 'Todos', count: rawItems.length },
              { label: 'Filmes', count: moviesCount },
              { label: 'Séries', count: seriesCount },
              { label: 'Animes', count: animesCount },
            ] as const
          ).map((tab) => {
            const isActive = sectionFilter === tab.label;
            return (
              <button
                key={tab.label}
                type="button"
                onClick={() => setSectionFilter(tab.label)}
                className={`flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
                  isActive
                    ? 'bg-[#E5192B] text-white'
                    : 'bg-[#181818] text-neutral-300 hover:bg-[#222222] hover:text-white'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[10px] tabular-nums font-bold ${
                    isActive ? 'bg-black/30 text-white' : 'bg-white/10 text-neutral-400'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Grid of titles in section */}
        {filteredSectionItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-white/10 bg-[#141414] px-6 py-16 text-center">
            <p className="text-sm font-semibold text-white">Nenhum título nesta categoria</p>
            <p className="mt-1 text-xs text-neutral-400">
              Altere os filtros ou limpe o termo de busca.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 min-[2100px]:grid-cols-8 min-[2500px]:grid-cols-9 min-[3000px]:grid-cols-11 min-[3400px]:grid-cols-12">
            {filteredSectionItems.map((title) => {
              const prog = progressByTitleId.get(title.id);
              const pct = prog
                ? getWatchProgressPercent(prog.currentTimeSeconds, prog.durationSeconds)
                : 0;
              const cardUrl = resolveMediaImageUrl(title.cardImage);

              return (
                <article key={title.id} className="group flex flex-col">
                  <div className="relative overflow-hidden rounded-2xl bg-[#161616] border border-white/[0.06]">
                    <button
                      type="button"
                      onClick={() => onSelectTitle(title)}
                      aria-label={`Abrir ${title.title}`}
                      className="block aspect-[2/3] w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5192B]"
                    >
                      <img
                        src={cardUrl}
                        alt={title.title}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover object-center"
                      />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPlayTitle(title, undefined);
                      }}
                      aria-label={`Assistir ${title.title}`}
                      className="absolute inset-0 bg-black/45 opacity-0 transition-opacity duration-150 group-hover:opacity-100 flex items-center justify-center cursor-pointer"
                    >
                      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#E5192B] text-white shadow-xl hover:scale-110 transition-transform">
                        <Play className="ml-0.5 h-5 w-5 fill-white" />
                      </span>
                    </button>
                  </div>

                  {pct > 0 && (
                    <div className="mt-2 h-[3px] w-full overflow-hidden rounded-full bg-[#2A2A2A]">
                      <div
                        className="h-full rounded-full bg-[#E5192B]"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  )}

                  <div className="mt-2.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => onSelectTitle(title)}
                      className="block w-full truncate text-left text-[13.5px] font-semibold text-white transition-colors hover:text-[#FF2A3B]"
                    >
                      {title.title}
                    </button>
                    <p className="mt-0.5 truncate text-[11px] text-neutral-400">
                      {title.type} · {title.year} · {title.releaseNote ?? title.durationLabel}
                    </p>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    );
  }

  const isFilteredView =
    navSection !== 'home' || typeFilter !== 'All' || searchQuery.trim().length > 0;

  // Dedicated Coming Soon (Em Breve) View with live TMDB premieres + working Bell Reminders
  if (navSection === 'coming-soon') {
    const mergedUpcoming =
      upcomingItems.length > 0
        ? upcomingItems
        : allTitles.filter((t) => t.year >= 2026 || t.isComingSoon).slice(0, 24);

    return (
      <section aria-label="Em Breve e Estreias" className="space-y-6 pb-8 select-none">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#E5192B]/15 text-[#FF2A3B]">
              <Timer className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white">Em Breve e Estreias</h1>
              <p className="mt-0.5 text-xs text-neutral-400">
                Proximos lancamentos de cinema e series · Ative o sininho para receber lembrete na sua conta
              </p>
            </div>
          </div>
          {loadingUpcoming && (
            <span className="inline-flex items-center gap-2 rounded-full bg-[#161616] px-3 py-1 text-xs text-neutral-300">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#FF2A3B]" />
              Atualizando estreias...
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {mergedUpcoming.map((item) => {
            const hasReminder = remindersIds.includes(item.id);
            const inList = myListIds.includes(item.id);
            return (
              <article
                key={item.id}
                className="flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#141414] transition-colors hover:border-white/20"
              >
                <div
                  onClick={() => onSelectTitle(item)}
                  className="relative h-44 w-full cursor-pointer overflow-hidden bg-black"
                >
                  <img
                    src={resolveMediaImageUrl(item.heroImage || item.cardImage)}
                    alt={item.title}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#141414] via-black/30 to-transparent" />
                  <div className="absolute left-3 top-3 flex items-center gap-1.5">
                    <span className="rounded-md bg-[#E5192B] px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                      {item.isSeries ? 'Serie' : 'Filme'}
                    </span>
                    <span className="rounded-md bg-black/75 px-2 py-0.5 text-[10px] font-semibold text-neutral-200">
                      {item.releaseNote || item.year}
                    </span>
                  </div>
                </div>

                <div className="flex flex-1 flex-col justify-between p-4">
                  <div>
                    <h2 className="text-sm font-bold text-white line-clamp-1">{item.title}</h2>
                    <p className="mt-1.5 text-xs leading-relaxed text-neutral-400 line-clamp-3">
                      {item.synopsis}
                    </p>
                  </div>

                  <div className="mt-4 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onToggleReminder?.(item)}
                      className={`flex-1 inline-flex h-9 items-center justify-center gap-1.5 rounded-xl text-xs font-bold transition-colors ${
                        hasReminder
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/35'
                          : 'bg-[#E5192B] text-white hover:bg-[#FF2436]'
                      }`}
                    >
                      {hasReminder ? (
                        <>
                          <BellRing className="h-3.5 w-3.5" />
                          <span>Lembrete Ativo</span>
                        </>
                      ) : (
                        <>
                          <Bell className="h-3.5 w-3.5" />
                          <span>Lembrar-me</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onToggleMyList(item.id)}
                      aria-label={inList ? 'Remover da Minha Lista' : 'Adicionar a Minha Lista'}
                      className={`flex h-9 w-9 items-center justify-center rounded-xl border transition-colors ${
                        inList
                          ? 'border-[#E5192B] bg-[#E5192B] text-white'
                          : 'border-white/15 bg-[#1D1D1D] text-neutral-200 hover:bg-[#2A2A2A]'
                      }`}
                    >
                      {inList ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                    </button>

                    <button
                      type="button"
                      onClick={() => onSelectTitle(item)}
                      aria-label={`Ver detalhes de ${item.title}`}
                      className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#1D1D1D] border border-white/15 text-neutral-200 hover:bg-[#2A2A2A]"
                    >
                      <Info className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    );
  }

  // Dedicated Discover (Explorar) View with Interactive Genre, Type & Sort Controls
  if (navSection === 'discover') {
    const DISCOVER_GENRES = [
      'Todos',
      'Acao',
      'Ficcao',
      'Terror',
      'Suspense',
      'Comedia',
      'Drama',
      'Animacao',
      'Aventura',
      'Fantasia',
    ];
    const normalize = (str: string) =>
      str
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');

    const discoverList = allTitles
      .filter((t) => {
        if (discoverType !== 'Todos' && t.type !== discoverType) return false;
        if (discoverGenre !== 'Todos') {
          const gNorm = normalize(discoverGenre);
          const hay = normalize(`${t.genres.join(' ')} ${t.synopsis} ${t.title}`);
          if (!hay.includes(gNorm)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (discoverSort === 'recent') return b.year - a.year || b.rating - a.rating;
        if (discoverSort === 'alpha') return a.title.localeCompare(b.title);
        return b.rating - a.rating || b.year - a.year;
      })
      .slice(0, 60);

    return (
      <section aria-label="Explorar Catalogo" className="space-y-5 pb-8 select-none">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#E5192B]/15 text-[#FF2A3B]">
              <Compass className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white">Explorar Catalogo</h1>
              <p className="mt-0.5 text-xs text-neutral-400">
                {discoverList.length} titulos encontrados · Filtre por genero, categoria e nota
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Ordenar catalogo"
              value={discoverSort}
              onChange={(e) => setDiscoverSort(e.target.value as 'rating' | 'recent' | 'alpha')}
              className="h-9 rounded-xl border border-white/10 bg-[#161616] px-3 text-xs font-semibold text-white focus:border-[#E5192B] focus:outline-none"
            >
              <option value="rating">Melhor Avaliados</option>
              <option value="recent">Mais Recentes</option>
              <option value="alpha">Ordem Alfabetica (A-Z)</option>
            </select>
          </div>
        </div>

        {/* Category Pills */}
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'Todos', label: 'Tudo' },
              { id: 'Movies', label: 'Filmes' },
              { id: 'Series', label: 'Series' },
              { id: 'Animes', label: 'Animes' },
            ] as const
          ).map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setDiscoverType(cat.id)}
              className={`rounded-full px-4 py-1.5 text-xs font-bold transition-colors ${
                discoverType === cat.id
                  ? 'bg-[#E5192B] text-white'
                  : 'bg-[#191919] text-neutral-300 hover:bg-[#252525] hover:text-white'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        {/* Genre Chips */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1 store-scroll">
          {DISCOVER_GENRES.map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => setDiscoverGenre(g)}
              className={`shrink-0 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                discoverGenre === g
                  ? 'bg-white text-black'
                  : 'bg-[#161616] border border-white/10 text-neutral-300 hover:bg-[#222222] hover:text-white'
              }`}
            >
              {g}
            </button>
          ))}
        </div>

        {discoverList.length === 0 ? (
          <div className="rounded-2xl border border-white/10 bg-[#141414] p-12 text-center">
            <p className="text-sm font-bold text-white">Nenhum titulo encontrado com esse filtro</p>
            <button
              type="button"
              onClick={() => {
                setDiscoverGenre('Todos');
                setDiscoverType('Todos');
              }}
              className="mt-3 rounded-xl bg-[#E5192B] px-4 py-2 text-xs font-bold text-white"
            >
              Limpar Filtros
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {discoverList.map((t) => (
              <article
                key={t.id}
                onClick={() => onSelectTitle(t)}
                className="group cursor-pointer flex flex-col"
              >
                <div className="relative aspect-[2/3] w-full overflow-hidden rounded-2xl bg-[#161616] border border-white/[0.06]">
                  <img
                    src={resolveMediaImageUrl(t.cardImage)}
                    alt={t.title}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                  />
                  <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-md bg-black/75 px-1.5 py-0.5 text-[10px] font-bold text-white">
                    <Star className="h-2.5 w-2.5 fill-[#FF2A3B] text-[#FF2A3B]" />
                    {t.rating.toFixed(1)}
                  </span>
                </div>
                <h3 className="mt-2 truncate text-xs font-bold text-white group-hover:text-[#FF2A3B]">
                  {t.title}
                </h3>
                <p className="text-[11px] text-neutral-400">
                  {t.year} · {t.isSeries ? 'Serie' : 'Filme'}
                </p>
              </article>
            ))}
          </div>
        )}
      </section>
    );
  }

  // Dedicated Recent / Continue Watching View synced to Neon DB
  if (navSection === 'recent') {
    const recentEntries = watchProgress
      .map((prog) => {
        const titleObj = allTitles.find((t) => t.id === prog.titleId);
        return titleObj ? { prog, title: titleObj } : null;
      })
      .filter((x): x is { prog: WatchProgress; title: StreamingTitle } => Boolean(x));

    return (
      <section aria-label="Recentes e Continuar Assistindo" className="space-y-6 pb-8 select-none">
        <div className="flex items-center justify-between border-b border-white/[0.08] pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#E5192B]/15 text-[#FF2A3B]">
              <Clock className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white">Recentes · Continuar Assistindo</h1>
              <p className="mt-0.5 text-xs text-neutral-400">
                Seu progresso fica salvo na sua conta para retomar de onde parou
              </p>
            </div>
          </div>
        </div>

        {recentEntries.length === 0 ? (
          <div className="rounded-2xl border border-white/10 bg-[#141414] px-6 py-14 text-center">
            <Clock className="mx-auto h-10 w-10 text-neutral-500 mb-3" />
            <p className="text-sm font-bold text-white">Voce ainda nao assistiu nenhum titulo</p>
            <p className="mt-1 text-xs text-neutral-400">
              Comece um filme ou serie e ele aparecera aqui automaticamente com seu progresso salvo.
            </p>
            <button
              type="button"
              onClick={onResetFilters}
              className="mt-4 rounded-xl bg-[#E5192B] px-5 py-2 text-xs font-bold text-white hover:bg-[#FF2436]"
            >
              Explorar Inicio
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {recentEntries.map(({ prog, title }) => {
              const pct = getWatchProgressPercent(prog.currentTimeSeconds, prog.durationSeconds);
              return (
                <article
                  key={title.id}
                  className="overflow-hidden rounded-2xl border border-white/10 bg-[#141414]"
                >
                  <div className="relative h-40 w-full overflow-hidden bg-black">
                    <img
                      src={resolveMediaImageUrl(title.heroImage || title.cardImage)}
                      alt={title.title}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#141414] via-black/30 to-transparent" />
                    <div className="absolute bottom-0 inset-x-0 h-1.5 bg-white/20">
                      <div className="h-full bg-[#E5192B]" style={{ width: `${Math.max(4, pct)}%` }} />
                    </div>
                  </div>
                  <div className="p-4">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="truncate text-sm font-bold text-white">{title.title}</h2>
                      <span className="text-[11px] font-bold text-[#FF2A3B] tabular-nums">{pct}%</span>
                    </div>
                    <p className="mt-1 text-[11px] text-neutral-400">
                      Parou em {formatMediaTime(prog.currentTimeSeconds)} de {formatMediaTime(prog.durationSeconds)}
                    </p>
                    <div className="mt-3 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onPlayTitle(title, prog.episodeId)}
                        className="flex-1 inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-[#E5192B] text-xs font-bold text-white hover:bg-[#FF2436]"
                      >
                        <Play className="h-3.5 w-3.5 fill-white" />
                        <span>Retomar</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectTitle(title)}
                        aria-label="Detalhes"
                        className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#1F1F1F] text-neutral-300 hover:text-white"
                      >
                        <Info className="h-4 w-4" />
                      </button>
                      {onRemoveWatchProgress && (
                        <button
                          type="button"
                          onClick={() => onRemoveWatchProgress(title.id)}
                          aria-label="Remover dos recentes"
                          className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#1F1F1F] text-neutral-400 hover:bg-red-500/20 hover:text-red-300"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    );
  }

  // Dedicated My List View synced to Neon DB
  if (navSection === 'my-list') {
    const savedTitles = allTitles.filter((t) => myListIds.includes(t.id));
    return (
      <section aria-label="Minha Lista" className="space-y-6 pb-8 select-none">
        <div className="flex items-center justify-between border-b border-white/[0.08] pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#E5192B]/15 text-[#FF2A3B]">
              <ListVideo className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white">Minha Lista</h1>
              <p className="mt-0.5 text-xs text-neutral-400">
                {savedTitles.length} {savedTitles.length === 1 ? 'titulo salvo' : 'titulos salvos'} na sua conta
              </p>
            </div>
          </div>
        </div>

        {savedTitles.length === 0 ? (
          <div className="rounded-2xl border border-white/10 bg-[#141414] px-6 py-14 text-center">
            <ListVideo className="mx-auto h-10 w-10 text-neutral-500 mb-3" />
            <p className="text-sm font-bold text-white">Sua lista esta vazia</p>
            <p className="mt-1 text-xs text-neutral-400">
              Toque em "+ Minha Lista" em qualquer filme, serie ou anime para guardar aqui.
            </p>
            <button
              type="button"
              onClick={onResetFilters}
              className="mt-4 rounded-xl bg-[#E5192B] px-5 py-2 text-xs font-bold text-white hover:bg-[#FF2436]"
            >
              Descobrir Titulos
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {savedTitles.map((t) => (
              <article key={t.id} className="group flex flex-col">
                <div
                  onClick={() => onSelectTitle(t)}
                  className="relative aspect-[2/3] w-full cursor-pointer overflow-hidden rounded-2xl bg-[#161616] border border-white/[0.06]"
                >
                  <img
                    src={resolveMediaImageUrl(t.cardImage)}
                    alt={t.title}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                  />
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleMyList(t.id);
                    }}
                    aria-label={`Remover ${t.title} da Minha Lista`}
                    className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-black/75 text-neutral-200 hover:bg-[#E5192B] hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <h3 className="mt-2 truncate text-xs font-bold text-white">{t.title}</h3>
                <button
                  type="button"
                  onClick={() => onPlayTitle(t)}
                  className="mt-1.5 inline-flex h-8 items-center justify-center gap-1 rounded-xl bg-[#E5192B] text-[11px] font-bold text-white hover:bg-[#FF2436]"
                >
                  <Play className="h-3 w-3 fill-white" />
                  <span>Assistir</span>
                </button>
              </article>
            ))}
          </div>
        )}
      </section>
    );
  }

  if (navSection === 'downloads') {
    const totalBytes = offlineMovies.reduce((sum, m) => sum + (m.sizeBytes || 0), 0);
    return (
      <section aria-label="Downloads Offline de Filmes" className="space-y-6 pb-8 select-none">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#E5192B]/15 text-[#FF2A3B]">
              <HardDrive className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white">Downloads Offline (Filmes)</h1>
              <p className="mt-0.5 text-xs text-neutral-400">
                {offlineMovies.length} {offlineMovies.length === 1 ? 'filme salvo' : 'filmes salvos'} ·{' '}
                {(totalBytes / (1024 * 1024)).toFixed(0)} MB no celular
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onResetFilters}
            className="rounded-xl bg-[#1A1A1A] px-4 py-2 text-xs font-semibold text-neutral-200 hover:bg-[#242424]"
          >
            Voltar ao Catalogo
          </button>
        </div>

        {/* Active Movie Download Progress Card */}
        {movieDownloadProgress && movieDownloadProgress.percent < 100 && (
          <div className="rounded-2xl border border-[#E5192B]/35 bg-[#151515] p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-bold text-white">
                <Loader2 className="h-4 w-4 animate-spin text-[#FF2A3B]" />
                <span>{movieDownloadProgress.status}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-[#FF2A3B] tabular-nums">
                  {movieDownloadProgress.percent}%
                </span>
                {onCancelMovieDownload && (
                  <button
                    type="button"
                    onClick={onCancelMovieDownload}
                    className="rounded-lg bg-[#242424] px-2.5 py-1 text-[11px] font-semibold text-neutral-200 hover:bg-[#E5192B] hover:text-white"
                  >
                    Cancelar
                  </button>
                )}
              </div>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-[#242424]">
              <div
                className="h-full rounded-full bg-[#E5192B] transition-all duration-200"
                style={{ width: `${Math.max(3, movieDownloadProgress.percent)}%` }}
              />
            </div>
            <div className="flex justify-between text-[11px] text-neutral-400 tabular-nums">
              <span>{(movieDownloadProgress.downloadedBytes / (1024 * 1024)).toFixed(1)} MB baixados</span>
              <span>
                {movieDownloadProgress.speedMbps > 0
                  ? `${movieDownloadProgress.speedMbps.toFixed(1)} MB/s`
                  : 'Salvando offline'}
              </span>
            </div>
          </div>
        )}

        {!isMobileOrPwa ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-white/10 bg-[#141414] px-6 py-14 text-center">
            <Smartphone className="h-10 w-10 text-[#FF2A3B] mb-3" />
            <p className="text-sm font-bold text-white">Recurso exclusivo para Celular e App PWA</p>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-neutral-400">
              Para baixar filmes e assistir offline sem internet, acesse este site pelo navegador do celular ou instale o aplicativo PWA na tela inicial.
            </p>
          </div>
        ) : offlineMovies.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-white/10 bg-[#141414] px-6 py-14 text-center">
            <Download className="h-10 w-10 text-neutral-500 mb-3" />
            <p className="text-sm font-bold text-white">Nenhum filme baixado ainda</p>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-neutral-400">
              Abra qualquer filme no catalogo e toque em <strong className="text-white">Baixar Filme (Offline)</strong> para assistir mesmo sem internet.
            </p>
            <button
              type="button"
              onClick={onResetFilters}
              className="mt-4 rounded-xl bg-[#E5192B] px-5 py-2 text-xs font-bold text-white hover:bg-[#FF2436]"
            >
              Explorar Filmes
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {offlineMovies.map((movie) => (
              <div
                key={movie.id}
                className="flex items-center gap-3.5 rounded-2xl border border-white/10 bg-[#151515] p-3"
              >
                <img
                  src={movie.poster}
                  alt={movie.title}
                  referrerPolicy="no-referrer"
                  className="h-24 w-16 shrink-0 rounded-xl object-cover bg-black"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                      OFFLINE · {movie.qualityLabel}
                    </span>
                    <span className="text-[10.5px] text-neutral-400 tabular-nums">
                      {(movie.sizeBytes / (1024 * 1024)).toFixed(0)} MB
                    </span>
                  </div>
                  <h2 className="mt-1 truncate text-sm font-bold text-white">{movie.title}</h2>
                  <p className="text-[11px] text-neutral-400">
                    {movie.year} · {movie.hasPtSubtitle ? 'Legenda PT-BR inclusa' : 'Audio Original'}
                  </p>
                  <div className="mt-2.5 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onPlayOfflineMovie?.(movie)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#E5192B] px-4 text-xs font-bold text-white hover:bg-[#FF2436]"
                    >
                      <Play className="h-3.5 w-3.5 fill-white" />
                      <span>Assistir Offline</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteOfflineMovie?.(movie.id)}
                      aria-label={`Remover ${movie.title}`}
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-[#242424] text-neutral-300 hover:bg-red-500/20 hover:text-red-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    );
  }

  if (isFilteredView) {
    const headingMap: Record<StreamingNavSection, string> = {
      home: typeFilter === 'All' ? 'Resultados da Busca' : typeFilter,
      discover: 'Explorar Catálogo',
      'coming-soon': 'Em Breve',
      'my-list': 'Minha Lista',
      recent: 'Continuar Assistindo',
      downloads: 'Downloads Offline',
    };

    const heading =
      searchQuery.trim().length > 0
        ? `Resultados para "${searchQuery.trim()}"`
        : typeFilter !== 'All' && navSection === 'home'
          ? typeFilter
          : headingMap[navSection];

    return (
      <section aria-label={heading} className="space-y-6 pb-6 select-none">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div>
              <h1 className="text-xl font-bold text-white">{heading}</h1>
              <p className="mt-1 text-xs text-neutral-400 tabular-nums">
                {filteredTitles.length}{' '}
                {filteredTitles.length === 1 ? 'título disponível' : 'títulos disponíveis'}
              </p>
            </div>
            {isSearching && (
              <span className="flex items-center gap-2 rounded-full border border-white/10 bg-[#161616] px-3 py-1 text-xs font-semibold text-neutral-300">
                <span className="h-2 w-2 rounded-full bg-[#E5192B] animate-pulse" />
                Buscando no catálogo oficial...
              </span>
            )}
          </div>

          {(typeFilter !== 'All' || searchQuery.trim().length > 0) && (
            <button
              type="button"
              onClick={onResetFilters}
              className="rounded-xl bg-[#1A1A1A] px-4 py-2 text-xs font-semibold text-[#FF2A3B] hover:bg-[#242424]"
            >
              Limpar Filtro
            </button>
          )}
        </div>

        {/* Hot Search Trending Keywords Row */}
        {HOT_SEARCH_KEYWORDS.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-white/[0.06] bg-[#141414] p-3">
            <span className="text-xs font-semibold text-neutral-400">Buscas em Alta:</span>
            {HOT_SEARCH_KEYWORDS.slice(0, 8).map((kw) => (
              <button
                key={kw}
                type="button"
                onClick={() => onSearchChange?.(kw)}
                className="rounded-full bg-[#1F1F1F] px-3 py-1 text-xs font-medium text-neutral-300 hover:bg-[#2C2C2C] hover:text-white transition-colors"
              >
                {kw}
              </button>
            ))}
          </div>
        )}

        {filteredTitles.length === 0 && !isSearching ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-white/10 bg-[#141414] px-6 py-16 text-center">
            <p className="text-sm font-semibold text-white">Nenhum título encontrado</p>
            <p className="mt-1 text-xs text-neutral-400">
              Tente buscar por outro termo ou selecione uma sugestão em alta acima.
            </p>
            <button
              type="button"
              onClick={onResetFilters}
              className="mt-4 rounded-xl bg-[#E5192B] px-5 py-2 text-xs font-semibold text-white hover:bg-[#FF2436]"
            >
              Voltar ao Início
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 min-[2100px]:grid-cols-8 min-[2500px]:grid-cols-9 min-[3000px]:grid-cols-11 min-[3400px]:grid-cols-12">
            {filteredTitles.map((title) => {
              const prog = progressByTitleId.get(title.id);
              const pct = prog
                ? getWatchProgressPercent(prog.currentTimeSeconds, prog.durationSeconds)
                : 0;
              const cardUrl = resolveMediaImageUrl(title.cardImage);

              return (
                <article key={title.id} className="group flex flex-col">
                  <div className="relative overflow-hidden rounded-2xl bg-[#161616] border border-white/[0.06]">
                    <button
                      type="button"
                      onClick={() => onSelectTitle(title)}
                      aria-label={`Abrir ${title.title}`}
                      className="block aspect-[2/3] w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5192B]"
                    >
                      <img
                        src={cardUrl}
                        alt={title.title}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover object-center"
                      />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPlayTitle(title, undefined);
                      }}
                      aria-label={`Assistir ${title.title}`}
                      className="absolute inset-0 bg-black/45 opacity-0 transition-opacity duration-150 group-hover:opacity-100 flex items-center justify-center cursor-pointer"
                    >
                      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#E5192B] text-white shadow-xl hover:scale-110 transition-transform">
                        <Play className="ml-0.5 h-5 w-5 fill-white" />
                      </span>
                    </button>
                  </div>

                  {pct > 0 && (
                    <div className="mt-2 h-[3px] w-full overflow-hidden rounded-full bg-[#2A2A2A]">
                      <div
                        className="h-full rounded-full bg-[#E5192B]"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  )}

                  <div className="mt-2.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => onSelectTitle(title)}
                      className="block w-full truncate text-left text-[13.5px] font-semibold text-white transition-colors hover:text-[#FF2A3B]"
                    >
                      {title.title}
                    </button>
                    <p className="mt-0.5 truncate text-[11px] text-neutral-400">
                      {title.type} · {title.year} · {title.releaseNote ?? title.durationLabel}
                    </p>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    );
  }

  if (!activeHero) return null;

  const isHeroInList = myListIds.includes(activeHero.id);
  const isHeroLiked = likedIds.includes(activeHero.id);
  const heroImgUrl = resolveMediaImageUrl(activeHero.heroImage);

  return (
    <div className="space-y-8 pb-6 select-none">
      {/* Hero Carousel with Autoplay Muted Video Preview of the work */}
      <section
        data-testid="streaming-hero"
        aria-label="Destaque de streaming"
        onMouseEnter={() => setIsPaused(true)}
        onMouseLeave={() => setIsPaused(false)}
        className="group relative w-full h-[360px] sm:h-[420px] lg:h-[clamp(410px,34vw,510px)] overflow-hidden rounded-[22px] bg-[#141414] border border-white/[0.08]"
      >
        {/* Fallback Cover Artwork */}
        <img
          src={heroImgUrl}
          alt={activeHero.title}
          referrerPolicy="no-referrer"
          className={`absolute inset-0 h-full w-full object-cover object-center transition-opacity duration-700 ${
            crossfadeReady ? 'opacity-0' : 'opacity-100'
          }`}
        />

        {/* Video Preview: Excerpt of the work playing muted in background starting at 50% */}
        <video
          ref={heroVideoRef}
          key={`${activeHero.id}-${heroIndex}`}
          muted={isHeroMuted}
          loop
          playsInline
          className={`absolute inset-0 h-full w-full object-cover object-center transition-opacity duration-700 ${
            crossfadeReady ? 'opacity-100' : 'opacity-0'
          }`}
        />

        {/* Cinematic Matte Vignette Gradients */}
        <div
          data-testid="hero-gradient-bottom"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-3/5 bg-gradient-to-t from-[#0A0A0A] via-[#0A0A0A]/80 to-transparent"
          aria-hidden="true"
        />

        <div
          data-testid="hero-gradient-left"
          className="pointer-events-none absolute inset-y-0 left-0 w-3/5 bg-gradient-to-r from-[#0A0A0A]/95 via-[#0A0A0A]/60 to-transparent"
          aria-hidden="true"
        />

        {/* Sound toggle button */}
        <button
          type="button"
          onClick={() => {
            const nextMuted = !isHeroMuted;
            setIsHeroMuted(nextMuted);
            if (heroVideoRef.current) {
              heroVideoRef.current.muted = nextMuted;
            }
          }}
          aria-label={isHeroMuted ? 'Ativar Áudio do Trailer' : 'Silenciar'}
          className="absolute top-4 right-4 z-20 flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-white border border-white/15 backdrop-blur-sm transition-colors hover:bg-black/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5192B]"
        >
          {isHeroMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
        </button>

        {/* Bottom-Left Content Block */}
        <div className="absolute bottom-0 left-0 z-10 max-w-xl px-6 sm:px-9 pb-10 sm:pb-11">
          <div className="text-[11px] font-bold tracking-[0.09em] text-[#FF2A3B]">
            {activeHero.type.toUpperCase()} · {activeHero.year} · {activeHero.durationLabel} ·{' '}
            {activeHero.quality}
          </div>

          <h1 className="mt-1.5 text-3xl sm:text-4xl lg:text-[44px] font-bold leading-[1.08] tracking-tight text-white">
            {activeHero.title}
          </h1>

          <p className="mt-3 max-w-md line-clamp-3 text-[13.5px] leading-relaxed text-neutral-200">
            {activeHero.synopsis}
          </p>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onPlayTitle(activeHero, undefined)}
              className="inline-flex h-11 items-center gap-2.5 rounded-full bg-[#E5192B] px-7 text-[13px] font-bold text-white transition-colors hover:bg-[#FF2436] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white whitespace-nowrap"
            >
              <Play className="h-4 w-4 fill-white" aria-hidden="true" />
              <span>Assistir Agora (00:00)</span>
            </button>

            <button
              type="button"
              onClick={() => onToggleMyList(activeHero.id)}
              aria-label={
                isHeroInList
                  ? `Remover ${activeHero.title} da Minha Lista`
                  : `Adicionar ${activeHero.title} à Minha Lista`
              }
              aria-pressed={isHeroInList}
              className={`flex h-10 w-10 items-center justify-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5192B] ${
                isHeroInList
                  ? 'border-[#E5192B] bg-black/65 text-[#FF2A3B]'
                  : 'border-white/50 bg-black/45 text-white hover:border-white hover:bg-white/15'
              }`}
            >
              {isHeroInList ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => onToggleLike(activeHero.id)}
              aria-label={isHeroLiked ? `Descurtir ${activeHero.title}` : `Curtir ${activeHero.title}`}
              aria-pressed={isHeroLiked}
              className={`flex h-10 w-10 items-center justify-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5192B] ${
                isHeroLiked
                  ? 'border-[#E5192B] bg-black/65 text-[#FF2A3B]'
                  : 'border-white/50 bg-black/45 text-white hover:border-white hover:bg-white/15'
              }`}
            >
              <ThumbsUp className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => onSelectTitle(activeHero)}
              className="inline-flex h-10 items-center gap-1.5 rounded-full border border-white/35 bg-black/50 px-4 text-xs font-semibold text-white transition-colors hover:border-white hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5192B] whitespace-nowrap"
            >
              <Info className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{activeHero.isSeries ? 'Episódios' : 'Detalhes'}</span>
            </button>
          </div>
        </div>

        {/* Left & Right Slide Navigation Arrows (hover) */}
        {heroTitles.length > 1 && (
          <>
            <button
              type="button"
              onClick={handlePrevHero}
              aria-label="Obra anterior"
              className="absolute left-3.5 top-1/2 -translate-y-1/2 z-20 flex h-10 w-10 items-center justify-center rounded-full bg-black/55 text-white/85 hover:text-white hover:bg-black/85 border border-white/15 backdrop-blur-sm transition-all opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={handleNextHero}
              aria-label="Próxima obra"
              className="absolute right-3.5 top-1/2 -translate-y-1/2 z-20 flex h-10 w-10 items-center justify-center rounded-full bg-black/55 text-white/85 hover:text-white hover:bg-black/85 border border-white/15 backdrop-blur-sm transition-all opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </>
        )}

        {/* Carousel Slide Indicators */}
        <div
          role="tablist"
          aria-label="Slides de obras em destaque"
          className="absolute inset-x-0 bottom-4 z-20 flex items-center justify-center gap-2"
        >
          {heroTitles.map((item, idx) => {
            const active = idx === heroIndex;
            return (
              <button
                key={`${item.id}-${idx}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-label={`Slide ${idx + 1}: ${item.title}`}
                onClick={() => setHeroIndex(idx)}
                className={`transition-all duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${
                  active
                    ? 'h-2 w-6 rounded-full bg-[#E5192B]'
                    : 'h-2 w-2 rounded-full bg-white/40 hover:bg-white/70'
                }`}
              />
            );
          })}
        </div>
      </section>

      {/* Curated Sections (Curated Intelligence Architecture) */}
      {homeSections.map((section, idx) => {
        const displayItems = section.items.slice(0, 18);

        const getCategoryBadge = (sec: StreamSection) => {
          switch (sec.category) {
            case 'continue':
              return 'HISTÓRICO';
            case 'watchlist':
              return 'MINHA LISTA';
            case 'releases':
              return 'LANÇAMENTO 2026';
            case 'universe':
              return 'UNIVERSO CANÔNICO';
            case 'streaming':
              return 'ORIGINAL';
            case 'ai':
              return 'CURADORIA';
            default:
              return null;
          }
        };

        const badgeLabel = getCategoryBadge(section);

        return (
          <section
            key={`${section.id || section.title}-${idx}`}
            aria-label={section.title}
            className="space-y-3.5"
          >
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <button
                  type="button"
                  onClick={() => setSelectedSection(section)}
                  className="group flex items-center gap-2.5 text-left focus:outline-none"
                >
                  <Film className="h-4 w-4 text-[#FF2A3B]" aria-hidden="true" />
                  <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-white group-hover:text-[#FF2A3B] transition-colors">
                    {section.title}
                  </h2>
                  {badgeLabel && (
                    <span className="rounded-full bg-white/[0.08] px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-neutral-300">
                      {badgeLabel}
                    </span>
                  )}
                  <ChevronRight className="h-4 w-4 text-neutral-500 group-hover:text-white transition-colors" />
                </button>
                {section.subtitle && (
                  <p className="mt-1 text-xs text-neutral-400">
                    {section.subtitle}
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={() => setSelectedSection(section)}
                className="text-xs font-semibold text-[#FF2A3B] hover:text-[#FF4D5C] transition-colors pb-0.5"
              >
                Ver todos ({section.items.length})
              </button>
            </div>

            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 min-[2100px]:grid-cols-8 min-[2500px]:grid-cols-9 min-[3000px]:grid-cols-11 min-[3400px]:grid-cols-12">
              {displayItems.map((title, itemIdx) => {
                const cardUrl = resolveMediaImageUrl(title.cardImage);
                const prog = progressByTitleId.get(title.id);
                const pct = prog
                  ? getWatchProgressPercent(prog.currentTimeSeconds, prog.durationSeconds)
                  : 0;

                return (
                  <article key={`${section.id || idx}-${title.id}-${itemIdx}`} className="group flex flex-col select-none">
                    <div className="relative overflow-hidden rounded-2xl bg-[#161616] border border-white/[0.06]">
                      <button
                        type="button"
                        onClick={() => onSelectTitle(title)}
                        aria-label={`Abrir ${title.title}`}
                        className="block aspect-[2/3] w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5192B]"
                      >
                        <img
                          src={cardUrl}
                          alt={title.title}
                          referrerPolicy="no-referrer"
                          loading="lazy"
                          className="h-full w-full object-cover object-center"
                        />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onPlayTitle(title, undefined);
                        }}
                        aria-label={`Assistir ${title.title}`}
                        className="absolute inset-0 bg-black/45 opacity-0 transition-opacity duration-150 group-hover:opacity-100 flex items-center justify-center cursor-pointer"
                      >
                        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[#E5192B] text-white shadow-xl hover:scale-110 transition-transform">
                          <Play className="ml-0.5 h-5 w-5 fill-white" />
                        </span>
                      </button>
                    </div>

                    {pct > 0 && (
                      <div className="mt-2 h-[3px] w-full overflow-hidden rounded-full bg-[#2A2A2A]">
                        <div
                          className="h-full rounded-full bg-[#E5192B]"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    )}

                    <div className="mt-2.5 min-w-0">
                      <button
                        type="button"
                        onClick={() => onSelectTitle(title)}
                        className="block w-full truncate text-left text-[13.5px] font-semibold text-white transition-colors hover:text-[#FF2A3B]"
                      >
                        {title.title}
                      </button>
                      <p className="mt-0.5 truncate text-[11px] text-neutral-400">
                        {title.type} · {title.year} · {title.maturity}
                      </p>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
