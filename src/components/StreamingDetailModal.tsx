import { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  MODAL_BACKDROP_VARIANTS,
  MODAL_PANEL_VARIANTS,
  SPRING_SNAPPY,
  TAP_BUTTON,
} from '../utils/motion';
import {
  Check,
  Download,
  Film,
  HardDrive,
  Loader2,
  Play,
  Plus,
  Star,
  ThumbsUp,
  Trash2,
  X,
} from 'lucide-react';
import type { Episode, StreamingTitle, WatchProgress } from '../types/streaming';
import { getWatchProgressPercent } from '../utils/streamingLogic';
import {
  fetchStreamingDetails,
  isStreamingSeries,
  resolveMediaImageUrl,
  type EnrichedTmdbDetails,
} from '../services/streamingService';
import type { MovieDownloadProgress } from '../utils/offlineMovieStore';

interface StreamingDetailModalProps {
  title: StreamingTitle | null;
  progress?: WatchProgress;
  isInMyList: boolean;
  isLiked: boolean;
  isDownloaded: boolean;
  downloadedSizeBytes?: number;
  movieDownloadProgress?: MovieDownloadProgress | null;
  isMobileOrPwa?: boolean;
  onClose: () => void;
  onPlay: (title: StreamingTitle, episodeId?: string, audioMode?: 'legendado' | 'dublado') => void;
  onToggleMyList: (titleId: string) => void;
  onToggleLike: (titleId: string) => void;
  onStartMovieDownload?: (movie: StreamingTitle) => void;
  onCancelMovieDownload?: () => void;
  onDeleteOfflineMovie?: (movieId: string) => void;
  relatedTitles?: StreamingTitle[];
  onSelectRelatedTitle?: (title: StreamingTitle) => void;
}

export function StreamingDetailModal({
  title,
  progress,
  isInMyList,
  isLiked,
  isDownloaded,
  downloadedSizeBytes = 0,
  movieDownloadProgress = null,
  isMobileOrPwa = false,
  onClose,
  onPlay,
  onToggleMyList,
  onToggleLike,
  onStartMovieDownload,
  onCancelMovieDownload,
  onDeleteOfflineMovie,
  relatedTitles = [],
  onSelectRelatedTitle,
}: StreamingDetailModalProps) {
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [selectedAudio, setSelectedAudio] = useState<'dublado' | 'legendado'>('legendado');
  const [tmdbDetails, setTmdbDetails] = useState<EnrichedTmdbDetails | null>(null);
  const [isLoadingDetails, setIsLoadingDetails] = useState(false);

  const isSeries = isStreamingSeries(title, tmdbDetails?.isTv);

  // Reset state when title changes
  useEffect(() => {
    setTmdbDetails(null);
    setSelectedSeason(1);
  }, [title?.id]);

  // Enrich metadata, real seasons, and real episodes for the selected season from /api/stream
  useEffect(() => {
    if (!title) return;
    let cancelled = false;
    setIsLoadingDetails(true);

    fetchStreamingDetails({
      title: title.title,
      isTv: isStreamingSeries(title),
      year: title.year,
      tmdbId: title.tmdbId,
      season: selectedSeason,
    })
      .then((details) => {
        if (!cancelled && details) {
          setTmdbDetails(details);
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingDetails(false);
      });

    return () => {
      cancelled = true;
    };
  }, [title?.id, title?.title, title?.isSeries, title?.year, title?.tmdbId, selectedSeason]);

  const seasons = useMemo(() => {
    if (!title || !isSeries) return [];
    if (tmdbDetails?.seasons && tmdbDetails.seasons.length > 0) {
      return tmdbDetails.seasons.map((s) => s.seasonNumber);
    }
    if (title.seasons && title.seasons.length > 0) {
      return title.seasons.map((s) => s.seasonNumber);
    }
    if (title.episodes && title.episodes.length > 0) {
      const set = Array.from(new Set(title.episodes.map((e) => e.season))).sort((a, b) => a - b);
      return set.length > 0 ? set : [1];
    }
    const count = title.seasonsCount && title.seasonsCount > 0 ? title.seasonsCount : 1;
    return Array.from({ length: count }, (_, i) => i + 1);
  }, [title, isSeries, tmdbDetails?.seasons]);

  const activeSeason = seasons.includes(selectedSeason) ? selectedSeason : (seasons[0] ?? 1);

  // ALL HOOKS MUST RUN BEFORE ANY CONDITIONAL RETURN (Rules of Hooks)
  const seasonEpisodes: Episode[] = useMemo(() => {
    if (!title || !isSeries) return [];

    // Prefer real TMDB episodes for the active season
    if (tmdbDetails?.episodes && tmdbDetails.episodes.length > 0) {
      return tmdbDetails.episodes.map((ep) => ({
        id: `${title.id}-s${ep.season}-e${ep.number}`,
        season: ep.season,
        number: ep.number,
        title: ep.title,
        durationSeconds: (ep.durationMinutes || 45) * 60,
        durationLabel: `${ep.durationMinutes || 45}m`,
        synopsis: ep.synopsis,
        thumbnail: ep.thumbnail || title.cardImage,
        subtitles: [],
      }));
    }

    const eps = (title.episodes ?? []).filter((ep) => ep.season === activeSeason);
    if (eps.length > 0) return eps;

    return Array.from({ length: 8 }, (_, i) => ({
      id: `${title.id}-s${activeSeason}-e${i + 1}`,
      season: activeSeason,
      number: i + 1,
      title: `Episodio ${i + 1}`,
      durationSeconds: 2700,
      durationLabel: '45m',
      synopsis: `Episodio ${i + 1} da Temporada ${activeSeason} em transmissao Full HD.`,
      thumbnail: title.cardImage,
      subtitles: [],
    }));
  }, [title, isSeries, activeSeason, tmdbDetails?.episodes]);

  if (!title) return null;

  const enrichedTitle: StreamingTitle = tmdbDetails
    ? {
        ...title,
        tmdbId: tmdbDetails.tmdbId || title.tmdbId,
        isSeries,
        synopsis: tmdbDetails.synopsis || title.synopsis,
        rating: tmdbDetails.rating > 0 ? tmdbDetails.rating : title.rating,
        genres: tmdbDetails.genres.length > 0 ? tmdbDetails.genres : title.genres,
        seasonsCount: tmdbDetails.seasons.length || title.seasonsCount,
        seasons:
          tmdbDetails.seasons.length > 0
            ? tmdbDetails.seasons.map((s) => ({
                title: s.title,
                vodId: title.id,
                seasonNumber: s.seasonNumber,
                isDefault: s.isDefault,
              }))
            : title.seasons,
        episodes: seasonEpisodes.length > 0 ? seasonEpisodes : title.episodes,
      }
    : title;

  const resumeEpisode = progress?.episodeId
    ? seasonEpisodes.find((e) => e.id === progress.episodeId) || seasonEpisodes[0]
    : seasonEpisodes[0];

  const heroBannerUrl =
    tmdbDetails?.backdrop || resolveMediaImageUrl(title.heroImage || title.cardImage);

  return (
    <motion.div
      variants={MODAL_BACKDROP_VARIANTS}
      initial="initial"
      animate="animate"
      exit="exit"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="stream-detail-title"
      onClick={onClose}
    >
      <motion.div
        variants={MODAL_PANEL_VARIANTS}
        initial="initial"
        animate="animate"
        exit="exit"
        className="relative max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-[24px] border border-white/10 bg-[#121212] shadow-2xl store-scroll"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Hero Banner */}
        <div className="relative h-64 sm:h-80 w-full overflow-hidden bg-[#0A0A0A]">
          <img
            src={heroBannerUrl}
            alt={enrichedTitle.title}
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#121212] via-[#121212]/50 to-black/30" />

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar detalhes"
            className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-[#111111]/85 text-white hover:bg-[#242424] transition-colors"
          >
            <X className="h-5 w-5" />
          </button>

          <div className="absolute bottom-5 left-6 right-6">
            <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-300">
              <span className="font-semibold text-[#FF2A3B]">
                {isSeries ? 'Serie' : 'Filme'}
              </span>
              <span aria-hidden="true">·</span>
              <span>{enrichedTitle.year}</span>
              <span aria-hidden="true">·</span>
              <span className="rounded bg-[#242424] px-1.5 py-0.5 text-[10.5px] font-semibold text-white">
                {enrichedTitle.maturity}
              </span>
              <span aria-hidden="true">·</span>
              <span>{enrichedTitle.durationLabel}</span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 font-semibold text-white tabular-nums">
                <Star className="h-3.5 w-3.5 fill-[#FF2A3B] text-[#FF2A3B]" />
                {enrichedTitle.rating.toFixed(1)}
              </span>
              <span aria-hidden="true">·</span>
              <span className="rounded border border-[#FF2A3B]/40 bg-[#FF2A3B]/10 px-1.5 py-0.5 text-[10px] font-bold text-[#FF2A3B]">
                {enrichedTitle.quality}
              </span>
            </div>

            <h2
              id="stream-detail-title"
              className="mt-1.5 text-2xl sm:text-3xl font-bold text-white tracking-tight"
            >
              {enrichedTitle.title}
            </h2>

            {/* Action Row */}
            <div className="mt-4 flex flex-wrap items-center gap-2.5 sm:gap-3">
              <button
                type="button"
                onClick={() => onPlay(enrichedTitle, isSeries ? resumeEpisode?.id : undefined, selectedAudio)}
                className="inline-flex h-10 items-center gap-2 rounded-full bg-[#E5192B] px-5 sm:px-6 text-xs font-bold text-white transition-colors hover:bg-[#FF2436]"
              >
                <Play className="h-4 w-4 fill-white" />
                <span>
                  {isSeries
                    ? resumeEpisode
                      ? `Assistir T${resumeEpisode.season}:E${resumeEpisode.number}`
                      : `Assistir Temporada ${activeSeason}`
                    : isDownloaded && isMobileOrPwa
                      ? 'Assistir Offline'
                      : 'Assistir Filme'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => onToggleMyList(title.id)}
                aria-label={isInMyList ? 'Remover da Minha Lista' : 'Adicionar a Minha Lista'}
                className={`inline-flex h-10 items-center gap-1.5 rounded-full border px-4 text-xs font-semibold transition-colors ${
                  isInMyList
                    ? 'border-[#E5192B] bg-[#E5192B] text-white'
                    : 'border-white/30 bg-[#1A1A1A] text-white hover:border-white'
                }`}
              >
                {isInMyList ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                <span>{isInMyList ? 'Na Minha Lista' : 'Minha Lista'}</span>
              </button>

              <button
                type="button"
                onClick={() => onToggleLike(title.id)}
                aria-label={isLiked ? 'Descurtir titulo' : 'Curtir titulo'}
                className={`flex h-10 w-10 items-center justify-center rounded-full border transition-colors ${
                  isLiked
                    ? 'border-[#E5192B] bg-[#E5192B] text-white'
                    : 'border-white/30 bg-[#1A1A1A] text-white hover:border-white'
                }`}
              >
                <ThumbsUp className="h-4 w-4" />
              </button>

              {/* Offline Movie Download — ONLY for Movies (!isSeries) and ONLY on Mobile / PWA */}
              {!isSeries && isMobileOrPwa && (
                movieDownloadProgress && movieDownloadProgress.movieId === title.id && movieDownloadProgress.percent < 100 ? (
                  <div className="inline-flex h-10 items-center gap-2 rounded-full border border-[#E5192B]/50 bg-[#1A1A1A] px-3.5 text-xs font-semibold text-white">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#FF2A3B]" />
                    <span>
                      Baixando {movieDownloadProgress.percent}% ({(movieDownloadProgress.downloadedBytes / (1024 * 1024)).toFixed(0)} MB)
                    </span>
                    {onCancelMovieDownload && (
                      <button
                        type="button"
                        onClick={onCancelMovieDownload}
                        className="ml-1 rounded-full bg-white/10 px-2 py-0.5 text-[10px] hover:bg-[#E5192B]"
                      >
                        Cancelar
                      </button>
                    )}
                  </div>
                ) : isDownloaded ? (
                  <button
                    type="button"
                    onClick={() => onDeleteOfflineMovie?.(title.id)}
                    aria-label="Remover download offline"
                    className="inline-flex h-10 items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-4 text-xs font-semibold text-emerald-300 hover:bg-red-500/20 hover:border-red-500/40 hover:text-red-300 transition-colors"
                  >
                    <HardDrive className="h-3.5 w-3.5" />
                    <span>
                      Baixado{downloadedSizeBytes > 0 ? ` (${(downloadedSizeBytes / (1024 * 1024)).toFixed(0)} MB)` : ''}
                    </span>
                    <Trash2 className="h-3.5 w-3.5 ml-1 opacity-75" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onStartMovieDownload?.(enrichedTitle)}
                    aria-label="Baixar filme para assistir offline no celular"
                    className="inline-flex h-10 items-center gap-1.5 rounded-full border border-white/30 bg-[#1A1A1A] px-4 text-xs font-semibold text-neutral-100 hover:border-white hover:bg-[#242424] transition-colors"
                  >
                    <Download className="h-3.5 w-3.5 text-[#FF2A3B]" />
                    <span>Baixar Filme (Offline)</span>
                  </button>
                )
              )}
            </div>
          </div>
        </div>

        {/* Content Body */}
        <div className="space-y-6 p-6">
          <div className="grid gap-4 md:grid-cols-[1.7fr_1fr]">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-400">Sinopse</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-neutral-300">
                {enrichedTitle.synopsis}
              </p>
            </div>

            <div className="space-y-2 rounded-2xl bg-[#161616] p-4 border border-white/[0.06] text-xs text-neutral-400">
              <div>
                <span className="text-neutral-500 font-medium">Generos: </span>
                <span className="text-neutral-200">{enrichedTitle.genres.join(', ')}</span>
              </div>
              {tmdbDetails?.director && (
                <div>
                  <span className="text-neutral-500 font-medium">Direcao: </span>
                  <span className="text-neutral-200">{tmdbDetails.director}</span>
                </div>
              )}
              {tmdbDetails?.cast && tmdbDetails.cast.length > 0 && (
                <div>
                  <span className="text-neutral-500 font-medium">Elenco: </span>
                  <span className="text-neutral-200">{tmdbDetails.cast.slice(0, 4).join(', ')}</span>
                </div>
              )}
              <div>
                <span className="text-neutral-500 font-medium">Transmissao: </span>
                <span className="text-neutral-200">HLS Full HD 1080p · Legendas PT-BR</span>
              </div>
            </div>
          </div>

          {/* Audio Preference Bar */}
          <div className="flex items-center gap-3 border-t border-white/[0.08] pt-4">
            <span className="text-xs font-semibold text-neutral-400">Preferencia de Reproducao:</span>
            <div className="inline-flex rounded-xl bg-[#1A1A1A] p-1 border border-white/10">
              <motion.button
                type="button"
                whileTap={TAP_BUTTON}
                onClick={() => setSelectedAudio('legendado')}
                className={`relative rounded-lg px-3.5 py-1.5 text-xs font-bold transition-colors ${
                  selectedAudio === 'legendado' ? 'text-white' : 'text-neutral-300 hover:text-white'
                }`}
              >
                {selectedAudio === 'legendado' && (
                  <motion.span
                    layoutId="detail-audio-pill"
                    transition={SPRING_SNAPPY}
                    className="absolute inset-0 rounded-lg bg-[#E5192B]"
                  />
                )}
                <span className="relative z-10">Original + Legenda PT-BR</span>
              </motion.button>
              <motion.button
                type="button"
                whileTap={TAP_BUTTON}
                onClick={() => setSelectedAudio('dublado')}
                className={`relative rounded-lg px-3.5 py-1.5 text-xs font-bold transition-colors ${
                  selectedAudio === 'dublado' ? 'text-white' : 'text-neutral-300 hover:text-white'
                }`}
              >
                {selectedAudio === 'dublado' && (
                  <motion.span
                    layoutId="detail-audio-pill"
                    transition={SPRING_SNAPPY}
                    className="absolute inset-0 rounded-lg bg-[#E5192B]"
                  />
                )}
                <span className="relative z-10">Dublado PT-BR (Servidor BR)</span>
              </motion.button>
            </div>
          </div>

          {/* Series Season & Episode Selector */}
          {isSeries && (
            <div className="border-t border-white/[0.08] pt-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Film className="h-4 w-4 text-[#FF2A3B]" />
                  <h3 className="text-base font-bold text-white">Temporadas e Episodios</h3>
                  {isLoadingDetails && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-neutral-400" />
                  )}
                </div>

                {seasons.length > 0 && (
                  <div className="flex items-center gap-2 overflow-x-auto pb-1 max-w-full">
                    {seasons.map((s) => (
                      <motion.button
                        key={s}
                        type="button"
                        whileTap={TAP_BUTTON}
                        onClick={() => setSelectedSeason(s)}
                        className={`relative rounded-xl px-4 py-1.5 text-xs font-bold transition-colors whitespace-nowrap ${
                          activeSeason === s
                            ? 'text-white'
                            : 'bg-[#1C1C1C] text-neutral-300 hover:bg-[#282828] hover:text-white'
                        }`}
                      >
                        {activeSeason === s && (
                          <motion.span
                            layoutId="detail-season-pill"
                            transition={SPRING_SNAPPY}
                            className="absolute inset-0 rounded-xl bg-[#E5192B] shadow-md"
                          />
                        )}
                        <span className="relative z-10">Temporada {s}</span>
                      </motion.button>
                    ))}
                  </div>
                )}
              </div>

              <div className="mb-2 text-xs font-semibold text-neutral-400">
                Episodios da Temporada {activeSeason} ({seasonEpisodes.length})
              </div>

              <ol className="space-y-2.5" aria-label={`Episodios da Temporada ${activeSeason}`}>
                {seasonEpisodes.map((ep) => {
                  const isCurrent = progress?.episodeId === ep.id;
                  const epPct =
                    isCurrent && progress
                      ? getWatchProgressPercent(
                          progress.currentTimeSeconds,
                          progress.durationSeconds
                        )
                      : 0;

                  const epThumbnail = resolveMediaImageUrl(ep.thumbnail || title.cardImage);

                  return (
                    <li key={ep.id}>
                      <button
                        type="button"
                        onClick={() => onPlay(enrichedTitle, ep.id, selectedAudio)}
                        aria-label={`Assistir Episodio ${ep.number}: ${ep.title}`}
                        className={`group flex w-full flex-col sm:flex-row sm:items-center gap-4 rounded-2xl p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5192B] ${
                          isCurrent
                            ? 'bg-[#202020] ring-1 ring-[#E5192B]/60'
                            : 'bg-[#181818] hover:bg-[#222222]'
                        }`}
                      >
                        <div className="flex items-center gap-3 shrink-0">
                          <span className="w-6 text-center text-sm font-bold text-neutral-400 tabular-nums">
                            {ep.number}
                          </span>
                          <div className="relative h-20 w-36 overflow-hidden rounded-xl bg-[#0D0D0D]">
                            <img
                              src={epThumbnail}
                              alt=""
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-cover"
                            />
                            <div className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-85 group-hover:opacity-100">
                              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#E5192B] text-white">
                                <Play className="ml-0.5 h-3.5 w-3.5 fill-white" />
                              </span>
                            </div>
                            {epPct > 0 && (
                              <div className="absolute inset-x-0 bottom-0 h-1 bg-[#2E2E2E]">
                                <div
                                  className="h-full bg-[#E5192B]"
                                  style={{ width: `${epPct}%` }}
                                />
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-sm font-semibold text-white group-hover:text-[#FF2A3B]">
                              {ep.title}
                            </span>
                            <span className="shrink-0 text-xs font-medium text-neutral-400 tabular-nums">
                              {ep.durationLabel}
                            </span>
                          </div>
                          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-neutral-400">
                            {ep.synopsis}
                          </p>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}

          {/* Related Titles */}
          {!isSeries && relatedTitles.length > 0 && (
            <div className="border-t border-white/[0.08] pt-5">
              <h3 className="mb-3 text-sm font-bold text-white">Titulos Relacionados</h3>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {relatedTitles.slice(0, 4).map((rel) => (
                  <button
                    key={rel.id}
                    type="button"
                    onClick={() => onSelectRelatedTitle?.(rel)}
                    className="group flex flex-col text-left focus:outline-none"
                  >
                    <div className="relative aspect-[2/3] w-full overflow-hidden rounded-xl bg-[#1A1A1A] border border-white/[0.06]">
                      <img
                        src={resolveMediaImageUrl(rel.cardImage)}
                        alt={rel.title}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                      <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#E5192B] text-white">
                          <Play className="ml-0.5 h-4 w-4 fill-white" />
                        </span>
                      </div>
                    </div>
                    <span className="mt-1.5 truncate text-xs font-semibold text-white group-hover:text-[#FF2A3B]">
                      {rel.title}
                    </span>
                    <span className="text-[11px] text-neutral-400">{rel.year}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}
