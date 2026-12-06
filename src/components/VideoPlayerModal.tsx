import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Download,
  Gauge,
  HardDrive,
  Languages,
  ListVideo,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Server,
  SkipForward,
  Subtitles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  DRAWER_RIGHT_VARIANTS,
  MODAL_BACKDROP_VARIANTS,
  POPOVER_VARIANTS,
  SPRING_SNAPPY,
  TAP_BUTTON,
} from '../utils/motion';
import type {
  Episode,
  StreamingSettings,
  StreamingTitle,
  SubtitleLang,
} from '../types/streaming';
import {
  formatMediaTime,
  getActiveSubtitle,
  getNextEpisode,
  shouldShowUpNextPrompt,
} from '../utils/streamingLogic';
import {
  fetchStreamingDetails,
  isStreamingSeries,
  resolveMediaImageUrl,
  resolveStreamingPlayback,
  type StreamEmbedOption,
  type StreamServerOption,
  type StreamSubtitleTrack,
} from '../services/streamingService';
import {
  createOfflineHlsLoader,
  getOfflineMovie,
  type MovieDownloadProgress,
  type OfflineMovieRecord,
} from '../utils/offlineMovieStore';

interface VideoPlayerModalProps {
  title: StreamingTitle | null;
  episodeId?: string;
  initialTimeSeconds?: number;
  preferredAudioMode?: 'legendado' | 'dublado';
  settings: StreamingSettings;
  isMobileOrPwa?: boolean;
  isMovieDownloaded?: boolean;
  movieDownloadProgress?: MovieDownloadProgress | null;
  onStartMovieDownload?: (movie: StreamingTitle) => void;
  onClose: () => void;
  onSelectEpisode: (episodeId: string) => void;
  onProgressUpdate: (
    titleId: string,
    episodeId: string | undefined,
    currentTimeSeconds: number,
    durationSeconds: number
  ) => void;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2] as const;
const UP_NEXT_AUTOPLAY_SECONDS = 8;

function parseSeasonEpisodeFromId(epId?: string): { season: number; episode: number } | null {
  if (!epId) return null;
  const match = epId.match(/-s(\d+)-e(\d+)$/i);
  if (!match) return null;
  return {
    season: parseInt(match[1], 10) || 1,
    episode: parseInt(match[2], 10) || 1,
  };
}

function pickDefaultEmbedUrl(list: StreamEmbedOption[]): string {
  // Prefer an embed that does not require extra verification as automatic fallback
  return (list.find((e) => !e.dubbed) ?? list[0]).url;
}

export function VideoPlayerModal({
  title,
  episodeId,
  initialTimeSeconds = 0,
  preferredAudioMode = 'legendado',
  settings,
  isMobileOrPwa = false,
  isMovieDownloaded = false,
  movieDownloadProgress = null,
  onStartMovieDownload,
  onClose,
  onSelectEpisode,
  onProgressUpdate,
}: VideoPlayerModalProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);

  const [apiIsTv, setApiIsTv] = useState<boolean | undefined>(undefined);
  const isSeries = isStreamingSeries(title, apiIsTv);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(85);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [subtitleLang, setSubtitleLang] = useState<SubtitleLang>(
    settings.defaultSubtitles === 'off' ? 'pt' : settings.defaultSubtitles
  );
  const [episodesOpen, setEpisodesOpen] = useState(false);
  const [speedMenuOpen, setSpeedMenuOpen] = useState(false);
  const [subMenuOpen, setSubMenuOpen] = useState(false);
  const [serverMenuOpen, setServerMenuOpen] = useState(false);
  const [hasPtAudioTrack, setHasPtAudioTrack] = useState(false);
  const [hlsAudioTracks, setHlsAudioTracks] = useState<Array<{ id: number; name: string; lang: string }>>([]);
  const [activeHlsAudioTrack, setActiveHlsAudioTrack] = useState<number>(-1);
  const [hlsQualityLevels, setHlsQualityLevels] = useState<Array<{ index: number; height: number }>>([]);
  const [activeHlsLevel, setActiveHlsLevel] = useState<number>(-1);
  const [offlineRecord, setOfflineRecord] = useState<OfflineMovieRecord | null>(null);
  const [isOfflineMode, setIsOfflineMode] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isControlsVisible, setIsControlsVisible] = useState(true);
  const [dismissedUpNextFor, setDismissedUpNextFor] = useState<string | null>(null);
  const [upNextCountdown, setUpNextCountdown] = useState<number>(UP_NEXT_AUTOPLAY_SECONDS);

  const [isLoadingStream, setIsLoadingStream] = useState(true);
  const [loadingMessage, setLoadingMessage] = useState('Localizando transmissao em alta definicao...');
  const [streamError, setStreamError] = useState<string | null>(null);
  const [activeStreamUrl, setActiveStreamUrl] = useState<string>('');
  const [servers, setServers] = useState<StreamServerOption[]>([]);
  const [activeServerIdx, setActiveServerIdx] = useState(0);
  const [embedUrls, setEmbedUrls] = useState<StreamEmbedOption[]>([]);
  const [activeEmbedUrl, setActiveEmbedUrl] = useState<string | null>(null);
  const [remoteSubtitles, setRemoteSubtitles] = useState<StreamSubtitleTrack[]>([]);
  const [dynamicSeasons, setDynamicSeasons] = useState<number[]>([]);
  const [dynamicEpisodes, setDynamicEpisodes] = useState<Episode[]>([]);
  const [reloadNonce, setReloadNonce] = useState(0);
  // Remembers the server the user picked so it stays selected when switching season/episode
  const preferredServerRef = useRef<{ kind: 'hls' | 'embed'; name: string } | null>(null);

  // Reset per-title metadata and server preference whenever switching to a different title
  useEffect(() => {
    setApiIsTv(undefined);
    setDynamicSeasons([]);
    setDynamicEpisodes([]);
    setOfflineRecord(null);
    setIsOfflineMode(false);
    preferredServerRef.current =
      preferredAudioMode === 'dublado'
        ? { kind: 'embed', name: 'Servidor BR - Dublado PT-BR' }
        : null;
  }, [title?.id, preferredAudioMode]);

  const parsedEp = parseSeasonEpisodeFromId(episodeId);
  const [drawerSeason, setDrawerSeason] = useState<number>(parsedEp?.season ?? 1);

  const currentTimeRef = useRef(currentTime);
  currentTimeRef.current = currentTime;
  const hideControlsTimerRef = useRef<number | null>(null);

  const seasons = useMemo(() => {
    if (!title || !isSeries) return [];
    if (dynamicSeasons.length > 0) return dynamicSeasons;
    if (title.seasons && title.seasons.length > 0) {
      return title.seasons.map((s) => s.seasonNumber);
    }
    if (title.episodes && title.episodes.length > 0) {
      const unique = Array.from(new Set(title.episodes.map((e) => e.season))).sort((a, b) => a - b);
      return unique.length > 0 ? unique : [1];
    }
    return Array.from({ length: title.seasonsCount ?? 1 }, (_, i) => i + 1);
  }, [title, isSeries, dynamicSeasons]);

  const effectiveEpisodes = useMemo(() => {
    if (dynamicEpisodes.length > 0) return dynamicEpisodes;
    return title?.episodes ?? [];
  }, [dynamicEpisodes, title?.episodes]);

  const activeEpisode = useMemo(() => {
    if (!title || !isSeries) return undefined;
    if (episodeId) {
      const found = effectiveEpisodes.find((e) => e.id === episodeId);
      if (found) return found;
      if (parsedEp) {
        return {
          id: episodeId,
          season: parsedEp.season,
          number: parsedEp.episode,
          title: `Episodio ${parsedEp.episode}`,
          durationSeconds: 2700,
          durationLabel: '45m',
          synopsis: `Temporada ${parsedEp.season}, Episodio ${parsedEp.episode}.`,
          thumbnail: title.cardImage,
          subtitles: [],
        } as Episode;
      }
    }
    return effectiveEpisodes[0];
  }, [title, isSeries, episodeId, effectiveEpisodes, parsedEp]);

  const nextEpisode = useMemo(() => {
    if (!title || !isSeries || !activeEpisode) return undefined;
    const fromList = getNextEpisode(
      { ...title, episodes: effectiveEpisodes },
      activeEpisode.id
    );
    return fromList;
  }, [title, isSeries, activeEpisode, effectiveEpisodes]);

  const drawerEpisodes = useMemo(() => {
    if (!title || !isSeries) return [];
    const eps = effectiveEpisodes.filter((e) => e.season === drawerSeason);
    if (eps.length > 0) return eps;
    return Array.from({ length: 8 }, (_, i) => ({
      id: `${title.id}-s${drawerSeason}-e${i + 1}`,
      season: drawerSeason,
      number: i + 1,
      title: `Episodio ${i + 1}`,
      durationSeconds: 2700,
      durationLabel: '45m',
      synopsis: `Episodio ${i + 1} da Temporada ${drawerSeason}.`,
      thumbnail: title.cardImage,
      subtitles: [],
    }));
  }, [title, isSeries, drawerSeason, effectiveEpisodes]);

  // Sync drawer season with active episode
  useEffect(() => {
    if (activeEpisode?.season) {
      setDrawerSeason(activeEpisode.season);
    }
  }, [activeEpisode?.season]);

  // Load season episodes when user switches season inside the drawer
  useEffect(() => {
    if (!title || !isSeries || !episodesOpen) return;
    let cancelled = false;
    fetchStreamingDetails({
      title: title.title,
      isTv: true,
      year: title.year,
      tmdbId: title.tmdbId,
      season: drawerSeason,
    }).then((det) => {
      if (cancelled || !det) return;
      if (det.seasons.length > 0) {
        setDynamicSeasons(det.seasons.map((s) => s.seasonNumber));
      }
      if (det.episodes.length > 0) {
        setDynamicEpisodes(
          det.episodes.map((ep) => ({
            id: `${title.id}-s${ep.season}-e${ep.number}`,
            season: ep.season,
            number: ep.number,
            title: ep.title,
            durationSeconds: (ep.durationMinutes || 45) * 60,
            durationLabel: `${ep.durationMinutes || 45}m`,
            synopsis: ep.synopsis,
            thumbnail: ep.thumbnail || title.cardImage,
            subtitles: [],
          }))
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [title?.id, title?.title, title?.year, title?.tmdbId, isSeries, episodesOpen, drawerSeason]);

  const syncProgress = useCallback(
    (timeSec: number) => {
      if (!title) return;
      const totalDur =
        duration > 0 ? duration : (activeEpisode?.durationSeconds ?? title.durationSeconds ?? 7200);
      onProgressUpdate(title.id, activeEpisode?.id, timeSec, totalDur);
    },
    [title, activeEpisode, duration, onProgressUpdate]
  );

  // Resolve offline movie (if downloaded on mobile PWA) OR live 1080p HLS stream + subtitles via /api/stream
  useEffect(() => {
    if (!title) return;

    let isCancelled = false;
    const createdSubBlobUrls: string[] = [];
    setIsLoadingStream(true);
    setStreamError(null);
    setActiveEmbedUrl(null);
    setActiveStreamUrl('');
    setOfflineRecord(null);
    setIsOfflineMode(false);
    setServers([]);
    setEmbedUrls([]);
    setRemoteSubtitles([]);
    setHlsAudioTracks([]);
    setActiveHlsAudioTrack(-1);
    setHlsQualityLevels([]);
    setActiveHlsLevel(-1);
    setHasPtAudioTrack(false);
    setActiveServerIdx(0);
    setLoadingMessage('Conectando servidor de streaming Full HD...');

    async function loadStream() {
      const seasonNum = activeEpisode?.season ?? parsedEp?.season;
      const episodeNum = activeEpisode?.number ?? parsedEp?.episode ?? 1;
      const titleLooksSeries = isStreamingSeries(title);

      // 1. If this is a Movie downloaded offline in the mobile PWA, play 100% locally from IndexedDB!
      if (!titleLooksSeries) {
        const offline = await getOfflineMovie(title!.id);
        if (!isCancelled && offline && offline.segments.length > 0) {
          const offlineSubs: StreamSubtitleTrack[] = [];
          if (offline.subtitleVttPt) {
            const url = URL.createObjectURL(new Blob([offline.subtitleVttPt], { type: 'text/vtt' }));
            createdSubBlobUrls.push(url);
            offlineSubs.push({ lang: 'pt', label: 'Portugues (BR)', url });
          }
          if (offline.subtitleVttEn) {
            const url = URL.createObjectURL(new Blob([offline.subtitleVttEn], { type: 'text/vtt' }));
            createdSubBlobUrls.push(url);
            offlineSubs.push({ lang: 'en', label: 'English', url });
          }
          if (offline.subtitleVttEs) {
            const url = URL.createObjectURL(new Blob([offline.subtitleVttEs], { type: 'text/vtt' }));
            createdSubBlobUrls.push(url);
            offlineSubs.push({ lang: 'es', label: 'Espanol', url });
          }
          setOfflineRecord(offline);
          setIsOfflineMode(true);
          setRemoteSubtitles(offlineSubs);
          if (offlineSubs.some((s) => s.lang === 'pt')) setSubtitleLang('pt');
          setActiveStreamUrl('https://offline.play.local/index.m3u8');
          setLoadingMessage('Abrindo filme salvo offline...');
          return;
        }
      }

      try {
        const result = await resolveStreamingPlayback({
          title: title!.title,
          isTv: titleLooksSeries,
          year: title!.year,
          tmdbId: title!.tmdbId,
          season: seasonNum,
          episode: episodeNum,
          pwaFilmbrEndpoint:
            isMobileOrPwa && settings.pwaFilmbrEnabled ? settings.pwaFilmbrEndpoint : undefined,
        });

        if (isCancelled) return;

        if (typeof result?.isTv === 'boolean') {
          setApiIsTv(result.isTv);
        }

        if (result?.details) {
          if (result.details.seasons.length > 0) {
            setDynamicSeasons(result.details.seasons.map((s) => s.seasonNumber));
          }
          if (result.details.episodes.length > 0) {
            setDynamicEpisodes(
              result.details.episodes.map((ep) => ({
                id: `${title!.id}-s${ep.season}-e${ep.number}`,
                season: ep.season,
                number: ep.number,
                title: ep.title,
                durationSeconds: (ep.durationMinutes || 45) * 60,
                durationLabel: `${ep.durationMinutes || 45}m`,
                synopsis: ep.synopsis,
                thumbnail: ep.thumbnail || title!.cardImage,
                subtitles: [],
              }))
            );
          }
        }

        if (result?.hasPortugueseAudio) {
          setHasPtAudioTrack(true);
        }

        if (result?.subtitles && result.subtitles.length > 0) {
          setRemoteSubtitles(result.subtitles);
          // Original-language audio: automatically show Portuguese subtitles
          if (!result.hasPortugueseAudio && result.subtitles.some((s) => s.lang === 'pt')) {
            setSubtitleLang('pt');
          }
        }

        if (result?.embedUrls && result.embedUrls.length > 0) {
          setEmbedUrls(result.embedUrls);
        }

        // Keep the server the user chose (embed or HLS) when changing season/episode
        const pref = preferredServerRef.current;
        if (pref?.kind === 'embed' && result?.embedUrls) {
          const match = result.embedUrls.find((e) => e.name === pref.name);
          if (match) {
            if (result.servers) setServers(result.servers);
            setActiveEmbedUrl(match.url);
            setIsLoadingStream(false);
            return;
          }
        }

        if (result?.servers && result.servers.length > 0) {
          setServers(result.servers);
          const prefIdx =
            pref?.kind === 'hls' ? result.servers.findIndex((s) => s.name === pref.name) : -1;
          const startIdx = prefIdx >= 0 ? prefIdx : 0;
          setActiveServerIdx(startIdx);
          setActiveStreamUrl(result.servers[startIdx].url);
          setLoadingMessage('Carregando buffer de video 1080p...');
          return;
        }

        if (result?.streamUrl) {
          setActiveStreamUrl(result.streamUrl);
          setLoadingMessage('Carregando buffer de video 1080p...');
          return;
        }

        // If direct HLS isn't indexed for a regional title, seamlessly use the embed player
        if (result?.embedUrls && result.embedUrls.length > 0) {
          setActiveEmbedUrl(pickDefaultEmbedUrl(result.embedUrls));
          setIsLoadingStream(false);
          return;
        }

        setStreamError(
          'Nenhuma transmissao ativa encontrada para este titulo no momento. Tente novamente ou escolha outro titulo.'
        );
        setIsLoadingStream(false);
      } catch (err) {
        if (!isCancelled) {
          console.error('Stream load error:', err);
          setStreamError('Falha ao conectar ao servidor de streaming. Clique em Reconectar.');
          setIsLoadingStream(false);
        }
      }
    }

    loadStream();

    return () => {
      isCancelled = true;
      createdSubBlobUrls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [
    title?.id,
    title?.title,
    activeEpisode?.season,
    activeEpisode?.number,
    reloadNonce,
    isMobileOrPwa,
    settings.pwaFilmbrEnabled,
    settings.pwaFilmbrEndpoint,
  ]);

  // Attach activeStreamUrl to <video> via Hls.js with automatic failover to next active server or embed
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeStreamUrl || activeEmbedUrl) return;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    let isDisposed = false;
    let networkRetryCount = 0;

    const tryNextServer = () => {
      if (isDisposed) return;
      const nextIdx = activeServerIdx + 1;
      if (nextIdx < servers.length) {
        setActiveServerIdx(nextIdx);
        setActiveStreamUrl(servers[nextIdx].url);
        return;
      }
      if (embedUrls.length > 0) {
        setActiveEmbedUrl(pickDefaultEmbedUrl(embedUrls));
        setIsLoadingStream(false);
        setStreamError(null);
        return;
      }
      setIsLoadingStream(false);
      setStreamError('O servidor atual nao respondeu. Tente reconectar ou trocar de servidor.');
    };

    const attemptPlay = () => {
      if (!video || isDisposed) return;
      video
        .play()
        .then(() => {
          if (!isDisposed) {
            setIsPlaying(true);
            setIsLoadingStream(false);
            setStreamError(null);
          }
        })
        .catch(() => {
          // Browser autoplay policy blocked unmuted playback -> retry muted and show 1-click unmute pill
          video.muted = true;
          setIsMuted(true);
          video
            .play()
            .then(() => {
              if (!isDisposed) {
                setIsPlaying(true);
                setIsLoadingStream(false);
                setStreamError(null);
              }
            })
            .catch(() => {
              if (!isDisposed) {
                setIsPlaying(false);
                setIsLoadingStream(false);
              }
            });
        });
    };

    const watchdog = window.setTimeout(() => {
      if (!isDisposed && video.readyState < 2) {
        tryNextServer();
      }
    }, 9000);

    const isHls =
      activeStreamUrl.includes('.m3u8') || activeStreamUrl.startsWith('/api/hls');

    if (isHls && Hls.isSupported()) {
      const hlsConfig: Partial<ConstructorParameters<typeof Hls>[0]> = {
        enableWorker: true,
        lowLatencyMode: false,
        maxBufferLength: 30,
        fragLoadingTimeOut: 12000,
        manifestLoadingTimeOut: 8000,
        levelLoadingTimeOut: 8000,
      };
      if (isOfflineMode && offlineRecord) {
        (hlsConfig as any).loader = createOfflineHlsLoader(offlineRecord);
      }
      const hls = new Hls(hlsConfig);
      hlsRef.current = hls;

      hls.loadSource(activeStreamUrl);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, (_, data) => {
        if (isDisposed) return;
        setIsLoadingStream(false);
        setStreamError(null);
        const levels = (data?.levels || [])
          .map((lvl: any, idx: number) => ({ index: idx, height: Number(lvl?.height || 0) }))
          .filter((l: { height: number }) => l.height > 0);
        setHlsQualityLevels(levels);
        setActiveHlsLevel(-1);
        if (initialTimeSeconds > 0 && video) {
          video.currentTime = initialTimeSeconds;
        }
        attemptPlay();
      });

      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_, data) => {
        if (isDisposed) return;
        // Automatically prefer Portuguese (PT-BR) audio track whenever the stream provides one
        const tracks = (data?.audioTracks || []).map((t: any, idx: number) => ({
          id: idx,
          name: String(t?.name || t?.lang || `Faixa ${idx + 1}`),
          lang: String(t?.lang || ''),
        }));
        setHlsAudioTracks(tracks);
        const ptIdx = tracks.findIndex((t: { lang: string; name: string }) =>
          /^(pt|por|pob)/i.test(t.lang) || /portug|dublado|brasil/i.test(t.name)
        );
        if (ptIdx >= 0) {
          if (hls.audioTrack !== ptIdx) hls.audioTrack = ptIdx;
          setActiveHlsAudioTrack(ptIdx);
          setHasPtAudioTrack(true);
        } else {
          setActiveHlsAudioTrack(hls.audioTrack >= 0 ? hls.audioTrack : 0);
        }
      });

      hls.on(Hls.Events.ERROR, (_, data) => {
        if (!data.fatal || isDisposed) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          networkRetryCount += 1;
          if (networkRetryCount <= 2) {
            hls.startLoad();
          } else {
            tryNextServer();
          }
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
        } else {
          tryNextServer();
        }
      });
    } else {
      video.src = activeStreamUrl;
      video.load();
      if (initialTimeSeconds > 0) {
        video.currentTime = initialTimeSeconds;
      }
      const onCanPlay = () => {
        attemptPlay();
        video.removeEventListener('canplay', onCanPlay);
      };
      video.addEventListener('canplay', onCanPlay);
      attemptPlay();
    }

    const handleVideoError = () => {
      if (!isDisposed) tryNextServer();
    };
    video.addEventListener('error', handleVideoError);

    return () => {
      isDisposed = true;
      window.clearTimeout(watchdog);
      video.removeEventListener('error', handleVideoError);
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [
    activeStreamUrl,
    activeEmbedUrl,
    initialTimeSeconds,
    servers,
    activeServerIdx,
    embedUrls,
    isOfflineMode,
    offlineRecord,
  ]);

  // Sync HTML5 native WebVTT textTracks with subtitleLang
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !video.textTracks) return;
    for (let i = 0; i < video.textTracks.length; i++) {
      const track = video.textTracks[i];
      if (subtitleLang === 'off') {
        track.mode = 'disabled';
      } else if (track.language === subtitleLang) {
        track.mode = 'showing';
      } else {
        track.mode = 'hidden';
      }
    }
  }, [subtitleLang, remoteSubtitles, activeStreamUrl]);

  const handlePlayNextEpisode = useCallback(() => {
    if (!nextEpisode) return;
    syncProgress(duration);
    setEpisodesOpen(false);
    setDismissedUpNextFor(null);
    setUpNextCountdown(UP_NEXT_AUTOPLAY_SECONDS);
    onSelectEpisode(nextEpisode.id);
  }, [nextEpisode, duration, syncProgress, onSelectEpisode]);

  const upNextVisible = Boolean(
    title &&
      nextEpisode &&
      duration > 0 &&
      shouldShowUpNextPrompt(currentTime, duration, true) &&
      dismissedUpNextFor !== activeEpisode?.id
  );

  // Video HTML5 event listeners
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const onTimeUpdate = () => setCurrentTime(video.currentTime);
    const onDurationChange = () => setDuration(video.duration || 0);
    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);
    const onEnded = () => {
      setIsPlaying(false);
      if (nextEpisode && settings.autoplayNextEpisode) {
        handlePlayNextEpisode();
      }
    };

    video.addEventListener('timeupdate', onTimeUpdate);
    video.addEventListener('durationchange', onDurationChange);
    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
    video.addEventListener('ended', onEnded);

    return () => {
      video.removeEventListener('timeupdate', onTimeUpdate);
      video.removeEventListener('durationchange', onDurationChange);
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('ended', onEnded);
    };
  }, [nextEpisode, settings.autoplayNextEpisode, handlePlayNextEpisode]);

  // Keep volume & playback rate synced to video
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.volume = isMuted ? 0 : volume / 100;
      videoRef.current.muted = isMuted;
      videoRef.current.playbackRate = playbackRate;
    }
  }, [volume, isMuted, playbackRate]);

  // Periodic watch progress persistence
  useEffect(() => {
    if (!title || !isPlaying) return;
    const saver = window.setInterval(() => {
      syncProgress(currentTimeRef.current);
    }, 3000);
    return () => window.clearInterval(saver);
  }, [title, isPlaying, syncProgress]);

  useEffect(() => {
    if (!upNextVisible || !settings.autoplayNextEpisode) {
      setUpNextCountdown(UP_NEXT_AUTOPLAY_SECONDS);
      return;
    }
    const timer = window.setInterval(() => {
      setUpNextCountdown((prev) => {
        if (prev <= 1) {
          handlePlayNextEpisode();
          return UP_NEXT_AUTOPLAY_SECONDS;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [upNextVisible, settings.autoplayNextEpisode, handlePlayNextEpisode]);

  const handleSeek = useCallback(
    (targetSeconds: number) => {
      const video = videoRef.current;
      if (!video) return;
      const total = duration > 0 ? duration : 7200;
      const clamped = Math.max(0, Math.min(total, targetSeconds));
      video.currentTime = clamped;
      setCurrentTime(clamped);
      syncProgress(clamped);
    },
    [duration, syncProgress]
  );

  const handleTogglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (isPlaying) {
      video.pause();
    } else {
      video
        .play()
        .then(() => setIsPlaying(true))
        .catch(() => {
          video.muted = true;
          setIsMuted(true);
          video
            .play()
            .then(() => setIsPlaying(true))
            .catch(() => {});
        });
    }
  }, [isPlaying]);

  const handleClosePlayer = useCallback(() => {
    syncProgress(currentTimeRef.current);
    try {
      (screen.orientation as any)?.unlock?.();
    } catch {}
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    setIsFullscreen(false);
    onClose();
  }, [syncProgress, onClose]);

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

    // Standardize 100% fullscreen across EVERY server (HLS + Embed) and Mobile (Android/iOS)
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
      // Immersive CSS fullscreen remains active (essential for iOS Safari)
    }
  }, [isFullscreen, isMobileOrPwa]);

  const togglePictureInPicture = useCallback(async () => {
    const video = videoRef.current;
    if (!video) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (document.pictureInPictureEnabled) {
        await video.requestPictureInPicture();
      }
    } catch {}
  }, []);

  const resetControlsTimer = useCallback(() => {
    setIsControlsVisible(true);
    if (hideControlsTimerRef.current) {
      window.clearTimeout(hideControlsTimerRef.current);
    }
    if (isPlaying && !activeEmbedUrl) {
      hideControlsTimerRef.current = window.setTimeout(() => {
        setIsControlsVisible(false);
      }, 3500);
    }
  }, [isPlaying, activeEmbedUrl]);

  // Keyboard shortcuts
  useEffect(() => {
    if (!title) return;
    const onKeyDown = (e: KeyboardEvent) => {
      resetControlsTimer();
      if (e.key === 'Escape') {
        if (episodesOpen || speedMenuOpen || subMenuOpen || serverMenuOpen) {
          setEpisodesOpen(false);
          setSpeedMenuOpen(false);
          setSubMenuOpen(false);
          setServerMenuOpen(false);
        } else {
          handleClosePlayer();
        }
      } else if (e.key === ' ' || e.key.toLowerCase() === 'k') {
        if (!activeEmbedUrl) {
          e.preventDefault();
          handleTogglePlay();
        }
      } else if (e.key === 'ArrowRight') {
        if (!activeEmbedUrl) {
          e.preventDefault();
          handleSeek(currentTimeRef.current + 10);
        }
      } else if (e.key === 'ArrowLeft') {
        if (!activeEmbedUrl) {
          e.preventDefault();
          handleSeek(currentTimeRef.current - 10);
        }
      } else if (e.key.toLowerCase() === 'm') {
        setIsMuted((prev) => !prev);
      } else if (e.key.toLowerCase() === 'f') {
        toggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    title,
    episodesOpen,
    speedMenuOpen,
    subMenuOpen,
    serverMenuOpen,
    activeEmbedUrl,
    handleClosePlayer,
    handleTogglePlay,
    handleSeek,
    resetControlsTimer,
    toggleFullscreen,
  ]);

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

  if (!title) return null;

  const totalDuration =
    duration > 0 ? duration : (activeEpisode?.durationSeconds ?? title.durationSeconds ?? 7200);
  const progressPct = totalDuration > 0 ? Math.min(100, (currentTime / totalDuration) * 100) : 0;
  const activeCues = activeEpisode ? activeEpisode.subtitles : title.movieSubtitles;
  const fallbackSubtitle = getActiveSubtitle(activeCues, currentTime, subtitleLang);
  const showSkipIntro = Boolean(!activeEmbedUrl && activeEpisode && currentTime >= 4 && currentTime <= 24);
  const isCompletedNoNext = Boolean(!activeEmbedUrl && duration > 0 && currentTime >= totalDuration - 1 && !nextEpisode);
  const dubbedEmbed = embedUrls.find((e) => e.dubbed) ?? null;
  const activeEmbedMeta = activeEmbedUrl
    ? embedUrls.find((e) => e.url === activeEmbedUrl) ?? null
    : null;

  // Dynamic server display name that updates automatically as you switch language or server
  const activeServerName = isOfflineMode
    ? 'Offline'
    : activeEmbedMeta
      ? activeEmbedMeta.dubbed
        ? 'BR'
        : activeEmbedMeta.name.replace(/^Servidor Alternativo \d+\s*/, '').replace(/[()]/g, '').trim() || 'Alt'
      : servers[activeServerIdx]?.name || 'Nova';

  // Active Idioma label synced directly inside the unified "Servidor | Idioma" button
  type IdiomaPreset = 'dublado' | 'pt' | 'en' | 'es' | 'original';
  const activeIdiomaPreset: IdiomaPreset =
    activeEmbedMeta?.dubbed || (!activeEmbedUrl && hasPtAudioTrack)
      ? 'dublado'
      : subtitleLang === 'pt'
        ? 'pt'
        : subtitleLang === 'en'
          ? 'en'
          : subtitleLang === 'es'
            ? 'es'
            : 'original';

  const activeIdiomaLabel =
    activeIdiomaPreset === 'dublado'
      ? 'Dublado PT-BR'
      : activeIdiomaPreset === 'pt'
        ? 'PT-BR (Leg)'
        : activeIdiomaPreset === 'en'
          ? 'English'
          : activeIdiomaPreset === 'es'
            ? 'Espanol'
            : 'Original';

  const activeIdiomaShort =
    activeIdiomaPreset === 'dublado'
      ? 'Dub PT'
      : activeIdiomaPreset === 'pt'
        ? 'PT-BR'
        : activeIdiomaPreset === 'en'
          ? 'EN'
          : activeIdiomaPreset === 'es'
            ? 'ES'
            : 'Orig';

  const handleSelectIdioma = (preset: IdiomaPreset) => {
    if (preset === 'dublado') {
      // Prefer a native PT-BR HLS track if available, otherwise switch cleanly to Servidor BR (Dublado)
      const ptServerIdx = servers.findIndex((s) => /portug|pt-br|dublado/i.test(String(s.language || '')));
      if (ptServerIdx >= 0) {
        preferredServerRef.current = { kind: 'hls', name: servers[ptServerIdx].name };
        setIsOfflineMode(false);
        setActiveEmbedUrl(null);
        setActiveServerIdx(ptServerIdx);
        setActiveStreamUrl(servers[ptServerIdx].url);
        setIsLoadingStream(true);
      } else if (dubbedEmbed) {
        preferredServerRef.current = { kind: 'embed', name: dubbedEmbed.name };
        setIsOfflineMode(false);
        setActiveEmbedUrl(dubbedEmbed.url);
        setIsLoadingStream(false);
        setStreamError(null);
      }
      setServerMenuOpen(false);
      return;
    }

    // Legendado PT-BR / English / Espanol / Original -> automatically use best 1080p Native HLS server
    const nextSub: SubtitleLang =
      preset === 'pt' ? 'pt' : preset === 'en' ? 'en' : preset === 'es' ? 'es' : 'off';
    setSubtitleLang(nextSub);

    if (servers.length > 0 && (activeEmbedUrl || isOfflineMode)) {
      preferredServerRef.current = { kind: 'hls', name: servers[0].name };
      setIsOfflineMode(false);
      setActiveEmbedUrl(null);
      setActiveServerIdx(0);
      setActiveStreamUrl(servers[0].url);
      setIsLoadingStream(true);
    }
    setServerMenuOpen(false);
  };

  // Unused imports cleaned up — remove SkipBack if no longer needed
  const remainingTime = Math.max(0, totalDuration - currentTime);
  const showCinemaHud = Boolean(
    isControlsVisible || !isPlaying || serverMenuOpen || speedMenuOpen || subMenuOpen || episodesOpen || isLoadingStream || Boolean(streamError)
  );
  const canDownloadThisMovie = Boolean(!isSeries && isMobileOrPwa && onStartMovieDownload);
  const isDownloadingThisMovie = Boolean(
    movieDownloadProgress && movieDownloadProgress.movieId === title.id && movieDownloadProgress.percent < 100
  );

  const handleStageTap = () => {
    if (serverMenuOpen || speedMenuOpen || subMenuOpen) {
      setServerMenuOpen(false);
      setSpeedMenuOpen(false);
      setSubMenuOpen(false);
      return;
    }
    if (isMobileOrPwa) {
      // Netflix / Prime Mobile behavior: tapping video toggles HUD visibility cleanly
      if (isControlsVisible && isPlaying) {
        setIsControlsVisible(false);
      } else {
        resetControlsTimer();
      }
    } else {
      handleTogglePlay();
      resetControlsTimer();
    }
  };

  return (
    <motion.div
      ref={containerRef}
      data-testid="video-player-modal"
      role="dialog"
      aria-modal="true"
      aria-label={`Assistindo ${title.title}`}
      variants={MODAL_BACKDROP_VARIANTS}
      initial="initial"
      animate="animate"
      exit="exit"
      onMouseMove={resetControlsTimer}
      className="fixed inset-0 z-50 flex h-[100dvh] w-screen flex-col bg-black text-white select-none overflow-hidden"
    >
      {/* Top Cinema Bar — Floating gradient overlay on Native HLS (Netflix/Max style), slim solid bar on Embed so it never blocks iframe controls */}
      <header
        className={`${
          activeEmbedUrl
            ? 'relative z-20 shrink-0 bg-[#0A0A0A]/95 border-b border-white/[0.06]'
            : `absolute inset-x-0 top-0 z-20 bg-gradient-to-b from-black/85 via-black/45 to-transparent transition-opacity duration-200 ${
                showCinemaHud ? 'opacity-100' : 'opacity-0 pointer-events-none'
              }`
        } flex items-center justify-between gap-2 sm:gap-4 px-3 sm:px-6 py-2.5 sm:py-4`}
        style={{ paddingTop: 'max(0.625rem, env(safe-area-inset-top))' }}
      >
        {/* Left: Single Back Button + Clean Title & Episode Subtitle (Zero clutter badges) */}
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-3.5">
          <motion.button
            type="button"
            whileTap={TAP_BUTTON}
            onClick={handleClosePlayer}
            aria-label="Voltar"
            className="flex h-9 w-9 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition-colors hover:bg-white/20"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </motion.button>

          <div className="min-w-0">
            <h2 className="truncate text-sm sm:text-base font-bold text-white leading-tight drop-shadow">
              {title.title}
            </h2>
            {activeEpisode ? (
              <p data-testid="player-episode-label" className="truncate text-[11px] sm:text-xs text-neutral-300/90">
                <span className="font-semibold text-[#FF2A3B]">
                  T{activeEpisode.season}:E{activeEpisode.number}
                </span>{' '}
                · {activeEpisode.title}
              </p>
            ) : isOfflineMode ? (
              <p className="truncate text-[11px] text-emerald-400 font-medium">Offline</p>
            ) : null}
          </div>
        </div>

        {/* Right: Minimal Netflix-grade Action Cluster (ZERO duplicates, ZERO mobile fullscreen button) */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Episodes button appears HERE ONLY when Embed is active (on Native HLS it lives ONLY in the bottom cinema bar — ZERO duplication!) */}
          {isSeries && activeEmbedUrl && (
            <motion.button
              type="button"
              whileTap={TAP_BUTTON}
              onClick={() => {
                setEpisodesOpen(!episodesOpen);
                setServerMenuOpen(false);
              }}
              aria-label="Temporadas e episodios"
              className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-semibold backdrop-blur-md transition-colors ${
                episodesOpen
                  ? 'bg-[#E5192B] text-white'
                  : 'bg-black/50 border border-white/15 text-white hover:bg-white/15'
              }`}
            >
              <ListVideo className="h-4 w-4" />
              <span className="hidden sm:inline">Episodios</span>
            </motion.button>
          )}

          {/* Mobile/PWA-only Movie Download icon (ONLY Movies, never Series, never Desktop) */}
          {canDownloadThisMovie && (
            <motion.button
              type="button"
              whileTap={TAP_BUTTON}
              disabled={isDownloadingThisMovie || isMovieDownloaded}
              onClick={() => onStartMovieDownload?.(title)}
              aria-label={isMovieDownloaded ? 'Filme salvo offline' : 'Baixar filme offline'}
              className={`inline-flex h-9 items-center justify-center gap-1 rounded-full px-2.5 text-xs font-semibold backdrop-blur-md transition-colors ${
                isMovieDownloaded
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                  : isDownloadingThisMovie
                    ? 'bg-[#E5192B]/25 text-[#FF2A3B]'
                    : 'bg-black/50 border border-white/15 text-white hover:bg-white/15'
              }`}
            >
              {isDownloadingThisMovie ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>{movieDownloadProgress?.percent ?? 0}%</span>
                </>
              ) : isMovieDownloaded ? (
                <HardDrive className="h-4 w-4" />
              ) : (
                <Download className="h-4 w-4" />
              )}
            </motion.button>
          )}

          {/* Unified "Servidor | Idioma" Pill — Server name updates dynamically with selected Idioma */}
          {(servers.length > 0 || embedUrls.length > 0 || hlsAudioTracks.length > 1 || hlsQualityLevels.length > 1) && (
            <div className="relative">
              <motion.button
                type="button"
                whileTap={TAP_BUTTON}
                data-testid="player-server-lang-btn"
                onClick={() => {
                  setServerMenuOpen(!serverMenuOpen);
                  setSpeedMenuOpen(false);
                  setSubMenuOpen(false);
                  setEpisodesOpen(false);
                }}
                aria-label={`Servidor ${activeServerName} e Idioma ${activeIdiomaLabel}`}
                className={`inline-flex h-9 items-center gap-2 rounded-full border px-3 text-xs font-semibold backdrop-blur-md transition-colors ${
                  serverMenuOpen
                    ? 'border-[#E5192B]/70 bg-[#1F1214]/95 text-white'
                    : 'border-white/15 bg-black/55 text-neutral-100 hover:bg-black/80'
                }`}
              >
                <span className="inline-flex items-center gap-1">
                  <Server className="h-3.5 w-3.5 text-[#FF2A3B] shrink-0" />
                  <span className="hidden md:inline text-neutral-400 font-medium">Servidor:</span>
                  <motion.span
                    key={activeServerName}
                    initial={{ opacity: 0, y: -3 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.16 }}
                    className="font-bold text-white max-w-[68px] truncate"
                  >
                    {activeServerName}
                  </motion.span>
                </span>

                <span className="h-3.5 w-px bg-white/20 shrink-0" aria-hidden="true" />

                <span className="inline-flex items-center gap-1">
                  <Languages className="h-3.5 w-3.5 text-[#FF2A3B] shrink-0" />
                  <span className="hidden md:inline text-neutral-400 font-medium">Idioma:</span>
                  <motion.span
                    key={activeIdiomaLabel}
                    initial={{ opacity: 0, y: -3 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.16 }}
                    className="font-bold text-[#FF2A3B] whitespace-nowrap"
                  >
                    <span className="hidden sm:inline">{activeIdiomaLabel}</span>
                    <span className="sm:hidden">{activeIdiomaShort}</span>
                  </motion.span>
                </span>
              </motion.button>

              <AnimatePresence>
                {serverMenuOpen && (
                  <motion.div
                    variants={POPOVER_VARIANTS}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                    className="absolute right-0 top-11 z-40 w-80 max-w-[92vw] max-h-[75vh] overflow-y-auto rounded-2xl border border-white/10 bg-[#141414]/98 p-2.5 shadow-2xl backdrop-blur-xl store-scroll"
                  >
                    <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-neutral-500">
                      Idioma (Ajusta o Servidor Automaticamente)
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 pb-2.5">
                      {(
                        [
                          { id: 'dublado' as const, label: 'Dublado PT-BR', sub: 'Servidor BR', disabled: !dubbedEmbed && !hasPtAudioTrack },
                          { id: 'pt' as const, label: 'Portugues (Leg)', sub: `Servidor ${servers[0]?.name || 'Nova'}`, disabled: servers.length === 0 },
                          { id: 'en' as const, label: 'English', sub: `Servidor ${servers[0]?.name || 'Nova'}`, disabled: servers.length === 0 },
                          { id: 'es' as const, label: 'Espanol', sub: `Servidor ${servers[0]?.name || 'Nova'}`, disabled: servers.length === 0 },
                        ]
                      ).map((opt) => {
                        const isActive = activeIdiomaPreset === opt.id;
                        return (
                          <motion.button
                            key={opt.id}
                            type="button"
                            whileTap={TAP_BUTTON}
                            disabled={opt.disabled}
                            onClick={() => handleSelectIdioma(opt.id)}
                            className={`relative rounded-xl px-2.5 py-2 text-left transition-colors ${
                              isActive
                                ? 'text-white'
                                : 'bg-[#1E1E1E] text-neutral-300 hover:bg-[#282828] disabled:opacity-40'
                            }`}
                          >
                            {isActive && (
                              <motion.span
                                layoutId="player-idioma-pill"
                                transition={SPRING_SNAPPY}
                                className="absolute inset-0 rounded-xl bg-[#E5192B]"
                              />
                            )}
                            <div className="relative z-10 text-[11.5px] font-bold leading-tight">{opt.label}</div>
                            <div className={`relative z-10 mt-0.5 text-[10px] ${isActive ? 'text-white/80' : 'text-neutral-500'}`}>
                              {opt.sub}
                            </div>
                          </motion.button>
                        );
                      })}
                    </div>

                    {!activeEmbedUrl && hlsAudioTracks.length > 1 && (
                      <>
                        <div className="mt-1 border-t border-white/10 px-2 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-neutral-500">
                          Faixas de Audio
                        </div>
                        {hlsAudioTracks.map((tr) => (
                          <motion.button
                            key={tr.id}
                            type="button"
                            whileTap={TAP_BUTTON}
                            onClick={() => {
                              if (hlsRef.current) hlsRef.current.audioTrack = tr.id;
                              setActiveHlsAudioTrack(tr.id);
                              setServerMenuOpen(false);
                            }}
                            className={`flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-xs font-semibold ${
                              activeHlsAudioTrack === tr.id
                                ? 'bg-[#E5192B] text-white'
                                : 'text-neutral-300 hover:bg-[#222222]'
                            }`}
                          >
                            <span>{tr.name}</span>
                            {activeHlsAudioTrack === tr.id && <Check className="h-3.5 w-3.5" />}
                          </motion.button>
                        ))}
                      </>
                    )}

                    {!activeEmbedUrl && hlsQualityLevels.length > 1 && (
                      <>
                        <div className="mt-1 border-t border-white/10 px-2 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-neutral-500">
                          Qualidade
                        </div>
                        <div className="flex flex-wrap gap-1 px-1 pb-1.5">
                          <motion.button
                            type="button"
                            whileTap={TAP_BUTTON}
                            onClick={() => {
                              if (hlsRef.current) hlsRef.current.currentLevel = -1;
                              setActiveHlsLevel(-1);
                              setServerMenuOpen(false);
                            }}
                            className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                              activeHlsLevel === -1
                                ? 'bg-[#E5192B] text-white'
                                : 'bg-[#1F1F1F] text-neutral-300 hover:bg-[#2A2A2A]'
                            }`}
                          >
                            Auto
                          </motion.button>
                          {hlsQualityLevels.map((lvl) => (
                            <motion.button
                              key={lvl.index}
                              type="button"
                              whileTap={TAP_BUTTON}
                              onClick={() => {
                                if (hlsRef.current) hlsRef.current.currentLevel = lvl.index;
                                setActiveHlsLevel(lvl.index);
                                setServerMenuOpen(false);
                              }}
                              className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                                activeHlsLevel === lvl.index
                                  ? 'bg-[#E5192B] text-white'
                                  : 'bg-[#1F1F1F] text-neutral-300 hover:bg-[#2A2A2A]'
                              }`}
                            >
                              {lvl.height}p
                            </motion.button>
                          ))}
                        </div>
                      </>
                    )}

                    {servers.length > 0 && (
                      <>
                        <div className="mt-1 border-t border-white/10 px-2 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-neutral-500">
                          Servidores Nativos Full HD
                        </div>
                        {servers.map((srv, idx) => {
                          const isCurrent = !isOfflineMode && !activeEmbedUrl && activeServerIdx === idx;
                          return (
                            <motion.button
                              key={`${srv.name}-${idx}`}
                              type="button"
                              whileTap={TAP_BUTTON}
                              onClick={() => {
                                preferredServerRef.current = { kind: 'hls', name: srv.name };
                                setIsOfflineMode(false);
                                setActiveEmbedUrl(null);
                                setActiveServerIdx(idx);
                                setActiveStreamUrl(srv.url);
                                setIsLoadingStream(true);
                                setServerMenuOpen(false);
                              }}
                              className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs font-semibold ${
                                isCurrent
                                  ? 'bg-[#E5192B] text-white'
                                  : 'text-neutral-300 hover:bg-[#222222]'
                              }`}
                            >
                              <div className="min-w-0">
                                <div>Servidor {srv.name}</div>
                                <div className={`text-[10px] ${isCurrent ? 'text-white/80' : 'text-neutral-500'}`}>
                                  {srv.language} · Legenda PT-BR / EN / ES
                                </div>
                              </div>
                              {isCurrent && <Check className="h-3.5 w-3.5 shrink-0" />}
                            </motion.button>
                          );
                        })}
                      </>
                    )}

                    {embedUrls.length > 0 && (
                      <>
                        <div className="mt-1.5 border-t border-white/10 px-2 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-neutral-500">
                          Servidores Alternativos / Dublado
                        </div>
                        {embedUrls.map((emb) => {
                          const isCurrent = activeEmbedUrl === emb.url;
                          return (
                            <motion.button
                              key={emb.url}
                              type="button"
                              whileTap={TAP_BUTTON}
                              onClick={() => {
                                preferredServerRef.current = { kind: 'embed', name: emb.name };
                                setIsOfflineMode(false);
                                setActiveEmbedUrl(emb.url);
                                setIsLoadingStream(false);
                                setStreamError(null);
                                setServerMenuOpen(false);
                              }}
                              className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs font-semibold ${
                                isCurrent
                                  ? 'bg-[#E5192B] text-white'
                                  : 'text-neutral-300 hover:bg-[#222222]'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="truncate">{emb.name}</div>
                                {emb.audioLabel && (
                                  <div className={`text-[10px] ${isCurrent ? 'text-white/80' : 'text-neutral-500'}`}>
                                    {emb.audioLabel}
                                  </div>
                                )}
                              </div>
                              {isCurrent && <Check className="h-3.5 w-3.5 shrink-0" />}
                            </motion.button>
                          );
                        })}
                      </>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          {/* Desktop-only Fullscreen toggle when Embed is active (NEVER shown on mobile movies) */}
          {activeEmbedUrl && (
            <motion.button
              type="button"
              whileTap={TAP_BUTTON}
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
              className="hidden md:flex h-9 w-9 items-center justify-center rounded-full bg-black/50 border border-white/15 text-neutral-200 hover:bg-white/15 hover:text-white"
            >
              {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </motion.button>
          )}
        </div>
      </header>

      {/* Main Full-Bleed Cinema Video Stage */}
      <div className="relative flex flex-1 min-h-0 items-center justify-center overflow-hidden bg-black">
        {activeEmbedUrl ? (
          <iframe
            src={activeEmbedUrl}
            title={title.title}
            className="h-full w-full border-0"
            allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
            allowFullScreen
          />
        ) : (
          <video
            ref={videoRef}
            playsInline
            crossOrigin="anonymous"
            onCanPlay={() => setIsLoadingStream(false)}
            onPlaying={() => setIsLoadingStream(false)}
            onLoadedData={() => setIsLoadingStream(false)}
            className="h-full w-full object-contain"
            onClick={handleStageTap}
          >
            {remoteSubtitles.map((track) => (
              <track
                key={`${track.lang}-${track.url}`}
                kind="subtitles"
                src={track.url}
                srcLang={track.lang}
                label={track.label}
                default={track.lang === subtitleLang}
              />
            ))}
          </video>
        )}

        {/* Netflix / Prime / Max Center Transport Controls (-10s · Play/Pause · +10s) for Native HLS & Offline */}
        <AnimatePresence>
          {!activeEmbedUrl && !isLoadingStream && !streamError && showCinemaHud && (
            <motion.div
              initial={{ opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.94 }}
              transition={{ duration: 0.16 }}
              className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-8 sm:gap-12"
            >
              <motion.button
                type="button"
                whileTap={TAP_BUTTON}
                onClick={(e) => {
                  e.stopPropagation();
                  handleSeek(currentTime - 10);
                  resetControlsTimer();
                }}
                aria-label="Voltar 10 segundos"
                className="pointer-events-auto flex h-12 w-12 sm:h-14 sm:w-14 flex-col items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md ring-1 ring-white/15 transition-colors hover:bg-black/75"
              >
                <RotateCcw className="h-5 w-5 sm:h-6 sm:w-6" />
                <span className="text-[9px] font-bold leading-none mt-0.5">10</span>
              </motion.button>

              <motion.button
                type="button"
                whileTap={TAP_BUTTON}
                onClick={(e) => {
                  e.stopPropagation();
                  handleTogglePlay();
                  resetControlsTimer();
                }}
                aria-label={isPlaying ? 'Pausar' : 'Reproduzir'}
                className="pointer-events-auto flex h-16 w-16 sm:h-20 sm:w-20 items-center justify-center rounded-full bg-[#E5192B]/90 text-white shadow-2xl backdrop-blur-md ring-2 ring-white/25 transition-colors hover:bg-[#FF2436]"
              >
                {isPlaying ? (
                  <Pause className="h-7 w-7 sm:h-9 sm:w-9 fill-white" />
                ) : (
                  <Play className="ml-1 h-7 w-7 sm:h-9 sm:w-9 fill-white" />
                )}
              </motion.button>

              <motion.button
                type="button"
                whileTap={TAP_BUTTON}
                onClick={(e) => {
                  e.stopPropagation();
                  handleSeek(currentTime + 10);
                  resetControlsTimer();
                }}
                aria-label="Avancar 10 segundos"
                className="pointer-events-auto flex h-12 w-12 sm:h-14 sm:w-14 flex-col items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md ring-1 ring-white/15 transition-colors hover:bg-black/75"
              >
                <RotateCw className="h-5 w-5 sm:h-6 sm:w-6" />
                <span className="text-[9px] font-bold leading-none mt-0.5">10</span>
              </motion.button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Audio Muted Recovery Pill */}
        {!activeEmbedUrl && isMuted && isPlaying && (
          <button
            type="button"
            onClick={() => {
              if (videoRef.current) {
                videoRef.current.muted = false;
                setIsMuted(false);
              }
            }}
            className="absolute top-5 right-5 z-20 flex items-center gap-2 rounded-full bg-black/80 px-4 py-2 text-xs font-semibold text-white backdrop-blur-md ring-1 ring-white/20 transition-all hover:bg-[#E5192B]"
          >
            <VolumeX className="h-4 w-4 text-[#FF2A3B]" />
            <span>Audio desativado · Clique para ativar</span>
          </button>
        )}

        {/* Loading Spinner */}
        {isLoadingStream && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-black/80 gap-3 z-10">
            {title.heroImage && (
              <img
                src={resolveMediaImageUrl(title.heroImage)}
                alt=""
                referrerPolicy="no-referrer"
                className="absolute inset-0 h-full w-full object-cover opacity-20 filter blur-xs"
              />
            )}
            <div className="relative z-20 flex flex-col items-center gap-3">
              <div className="h-10 w-10 animate-spin rounded-full border-3 border-[#E5192B] border-t-transparent" />
              <span className="text-xs font-semibold text-neutral-200">{loadingMessage}</span>
            </div>
          </div>
        )}

        {/* Stream Error Notice */}
        {streamError && !isLoadingStream && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/85 p-6 z-10">
            <div className="max-w-md rounded-2xl border border-white/10 bg-[#161616] p-6 text-center">
              <AlertCircle className="mx-auto h-10 w-10 text-[#FF2A3B]" />
              <h3 className="mt-3 text-base font-bold text-white">Transmissao de Video</h3>
              <p className="mt-1.5 text-xs text-neutral-400">{streamError}</p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setReloadNonce((n) => n + 1)}
                  className="rounded-full bg-[#E5192B] px-5 py-2 text-xs font-bold text-white hover:bg-[#FF2436]"
                >
                  Reconectar Servidor
                </button>
                {embedUrls.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveEmbedUrl(pickDefaultEmbedUrl(embedUrls));
                      setStreamError(null);
                    }}
                    className="rounded-full bg-[#242424] px-5 py-2 text-xs font-semibold text-white hover:bg-[#323232]"
                  >
                    Usar Player Alternativo
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Fallback Subtitles Overlay (when no WebVTT track loaded) */}
        {!activeEmbedUrl && remoteSubtitles.length === 0 && fallbackSubtitle && (
          <div
            data-testid="player-subtitle"
            aria-live="polite"
            className="pointer-events-none absolute inset-x-4 bottom-14 z-20 flex justify-center"
          >
            <span className="max-w-2xl rounded-lg bg-black/85 px-4 py-2 text-center text-sm sm:text-base font-medium leading-snug text-white ring-1 ring-white/10">
              {fallbackSubtitle}
            </span>
          </div>
        )}

        {/* Skip Intro Button */}
        {showSkipIntro && !upNextVisible && (
          <button
            type="button"
            onClick={() => handleSeek(24)}
            className="absolute right-6 bottom-16 z-20 rounded-xl border border-white/40 bg-[#141414]/90 px-4 py-2 text-xs font-bold tracking-wide text-white transition-colors hover:border-[#E5192B] hover:bg-[#E5192B]"
          >
            Pular Abertura
          </button>
        )}

        {/* Up Next Prompt */}
        {upNextVisible && nextEpisode && (
          <div className="absolute right-6 bottom-16 z-20 w-72 rounded-2xl border border-white/15 bg-[#121212]/95 p-4 shadow-2xl">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#FF2A3B]">
              Proximo episodio em {upNextCountdown}s
            </div>
            <p className="mt-1 truncate text-sm font-bold text-white">
              T{nextEpisode.season}:E{nextEpisode.number} · {nextEpisode.title}
            </p>
            <div className="mt-3 flex items-center gap-2">
              <button
                type="button"
                onClick={handlePlayNextEpisode}
                className="flex-1 rounded-full bg-[#E5192B] py-1.5 text-xs font-bold text-white hover:bg-[#FF2436]"
              >
                Assistir Agora
              </button>
              <button
                type="button"
                onClick={() => setDismissedUpNextFor(activeEpisode?.id ?? null)}
                className="rounded-full bg-[#242424] px-3 py-1.5 text-xs font-semibold text-neutral-300 hover:text-white"
              >
                Cancelar
              </button>
            </div>
          </div>
        )}

        {/* Completed Finale Card */}
        {isCompletedNoNext && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="z-20 mx-4 max-w-md rounded-2xl border border-white/15 bg-[#121212]/95 p-6 text-center"
          >
            <div className="text-[11px] font-bold tracking-[0.12em] text-[#FF2A3B]">FINALIZADO</div>
            <h3 className="mt-1.5 text-xl font-bold text-white">{title.title}</h3>
            {activeEpisode && (
              <p className="mt-1 text-xs text-neutral-400">
                T{activeEpisode.season}:E{activeEpisode.number} · {activeEpisode.title}
              </p>
            )}
            <div className="mt-5 flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => {
                  handleSeek(0);
                  if (videoRef.current) videoRef.current.play().catch(() => {});
                }}
                className="inline-flex h-10 items-center gap-2 rounded-full bg-[#E5192B] px-5 text-xs font-bold text-white hover:bg-[#FF2436]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Assistir Novamente</span>
              </button>
              <button
                type="button"
                onClick={handleClosePlayer}
                className="inline-flex h-10 items-center rounded-full bg-[#242424] px-5 text-xs font-semibold text-white hover:bg-[#303030]"
              >
                Voltar
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Netflix / Prime / Max Floating Bottom Cinema Bar — ONLY on Native HLS & Offline (ZERO duplicate footer on Embed!) */}
      {!activeEmbedUrl && (
        <footer
          className={`absolute inset-x-0 bottom-0 z-20 flex flex-col gap-2.5 bg-gradient-to-t from-black/95 via-black/65 to-transparent px-4 sm:px-6 pt-10 pb-3 sm:pb-5 transition-opacity duration-200 ${
            showCinemaHud ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
          style={{ paddingBottom: 'max(0.85rem, env(safe-area-inset-bottom))' }}
        >
          {/* Sleek Netflix-Style Red Scrubber + Remaining Time */}
          <div className="flex items-center gap-3">
            <span className="text-[11px] font-medium text-neutral-300 tabular-nums">
              {formatMediaTime(currentTime)}
            </span>
            <div
              className="group relative h-1.5 hover:h-2 flex-1 cursor-pointer rounded-full bg-white/25 transition-all"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const pct = (e.clientX - rect.left) / rect.width;
                handleSeek(pct * totalDuration);
                resetControlsTimer();
              }}
            >
              <div
                className="relative h-full rounded-full bg-[#E5192B]"
                style={{ width: `${progressPct}%` }}
              >
                <span className="absolute right-0 top-1/2 h-3.5 w-3.5 -translate-y-1/2 translate-x-1/2 rounded-full bg-[#FF2A3B] shadow-md ring-2 ring-white/80" />
              </div>
            </div>
            <span className="text-[11px] font-medium text-neutral-300 tabular-nums">
              -{formatMediaTime(remainingTime)}
            </span>
          </div>

          {/* Clean Single Action Row — Centered evenly on Mobile like Netflix/Max, Left/Right on Desktop */}
          <div className="flex items-center justify-between gap-2">
            {/* Desktop Transport + Volume (Mobile uses the sleek center -10s / Play / +10s cluster!) */}
            <div className="hidden md:flex items-center gap-2.5">
              <motion.button
                type="button"
                whileTap={TAP_BUTTON}
                onClick={handleTogglePlay}
                aria-label={isPlaying ? 'Pausar' : 'Reproduzir'}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-[#E5192B] transition-colors"
              >
                {isPlaying ? (
                  <Pause className="h-4 w-4 fill-white" />
                ) : (
                  <Play className="ml-0.5 h-4 w-4 fill-white" />
                )}
              </motion.button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsMuted(!isMuted)}
                  aria-label={isMuted ? 'Desmutar' : 'Mutar'}
                  className="flex h-8 w-8 items-center justify-center rounded-full text-neutral-200 hover:bg-white/15 hover:text-white"
                >
                  {isMuted || volume === 0 ? (
                    <VolumeX className="h-4 w-4" />
                  ) : (
                    <Volume2 className="h-4 w-4" />
                  )}
                </button>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={isMuted ? 0 : volume}
                  onChange={(e) => {
                    setVolume(Number(e.target.value));
                    setIsMuted(false);
                  }}
                  className="h-1 w-20 accent-[#E5192B] cursor-pointer"
                />
              </div>
            </div>

            {/* Clean Netflix Bottom Actions: Velocidade · Episodios (ONCE!) · Proximo · Legenda · PiP (Desktop) · Fullscreen (Desktop ONLY!) */}
            <div className="flex w-full md:w-auto items-center justify-around md:justify-end gap-1 sm:gap-2">
              {/* Speed */}
              <div className="relative">
                <motion.button
                  type="button"
                  whileTap={TAP_BUTTON}
                  onClick={() => {
                    setSpeedMenuOpen(!speedMenuOpen);
                    setSubMenuOpen(false);
                    setServerMenuOpen(false);
                  }}
                  aria-label="Velocidade de reproducao"
                  className="flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-neutral-200 hover:bg-white/15 hover:text-white"
                >
                  <Gauge className="h-4 w-4" />
                  <span>{playbackRate}x</span>
                </motion.button>
                <AnimatePresence>
                  {speedMenuOpen && (
                    <motion.div
                      variants={POPOVER_VARIANTS}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                      className="absolute left-0 md:left-auto md:right-0 bottom-11 z-30 w-24 rounded-xl border border-white/10 bg-[#161616]/95 p-1.5 shadow-xl backdrop-blur-xl"
                    >
                      {SPEED_OPTIONS.map((rate) => (
                        <button
                          key={rate}
                          type="button"
                          onClick={() => {
                            setPlaybackRate(rate);
                            setSpeedMenuOpen(false);
                          }}
                          className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                            playbackRate === rate
                              ? 'bg-[#E5192B] text-white'
                              : 'text-neutral-300 hover:bg-[#222222]'
                          }`}
                        >
                          <span>{rate}x</span>
                          {playbackRate === rate && <Check className="h-3 w-3" />}
                        </button>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Episodes — ONLY place on Native HLS (ZERO duplication!) */}
              {isSeries && (
                <motion.button
                  type="button"
                  whileTap={TAP_BUTTON}
                  onClick={() => {
                    setEpisodesOpen(!episodesOpen);
                    setServerMenuOpen(false);
                    setSpeedMenuOpen(false);
                    setSubMenuOpen(false);
                  }}
                  aria-label="Temporadas e episodios"
                  className={`flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors ${
                    episodesOpen
                      ? 'bg-[#E5192B] text-white'
                      : 'text-neutral-200 hover:bg-white/15 hover:text-white'
                  }`}
                >
                  <ListVideo className="h-4 w-4" />
                  <span>Episodios</span>
                </motion.button>
              )}

              {/* Next Episode shortcut (when series has next episode) */}
              {isSeries && nextEpisode && (
                <motion.button
                  type="button"
                  whileTap={TAP_BUTTON}
                  onClick={handlePlayNextEpisode}
                  aria-label="Proximo episodio"
                  className="flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-neutral-200 hover:bg-white/15 hover:text-white"
                >
                  <SkipForward className="h-4 w-4" />
                  <span className="hidden sm:inline">Proximo</span>
                </motion.button>
              )}

              {/* Subtitles */}
              <div className="relative">
                <motion.button
                  type="button"
                  whileTap={TAP_BUTTON}
                  onClick={() => {
                    setSubMenuOpen(!subMenuOpen);
                    setSpeedMenuOpen(false);
                    setServerMenuOpen(false);
                  }}
                  aria-label="Legendas"
                  className={`flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors ${
                    subtitleLang !== 'off'
                      ? 'text-white'
                      : 'text-neutral-400 hover:bg-white/15 hover:text-white'
                  }`}
                >
                  <Subtitles className={`h-4 w-4 ${subtitleLang !== 'off' ? 'text-[#FF2A3B]' : ''}`} />
                  <span>{subtitleLang === 'off' ? 'Legenda' : `Legenda: ${subtitleLang.toUpperCase()}`}</span>
                </motion.button>
                <AnimatePresence>
                  {subMenuOpen && (
                    <motion.div
                      variants={POPOVER_VARIANTS}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                      className="absolute right-0 bottom-11 z-30 w-40 rounded-xl border border-white/10 bg-[#161616]/95 p-1.5 shadow-xl backdrop-blur-xl"
                    >
                      {(['pt', 'en', 'es', 'off'] as const).map((lang) => (
                        <button
                          key={lang}
                          type="button"
                          onClick={() => {
                            setSubtitleLang(lang);
                            setSubMenuOpen(false);
                          }}
                          className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                            subtitleLang === lang
                              ? 'bg-[#E5192B] text-white'
                              : 'text-neutral-300 hover:bg-[#222222]'
                          }`}
                        >
                          <span>
                            {lang === 'pt'
                              ? 'Portugues (BR)'
                              : lang === 'en'
                                ? 'English'
                                : lang === 'es'
                                  ? 'Espanol'
                                  : 'Desativado'}
                          </span>
                          {subtitleLang === lang && <Check className="h-3 w-3" />}
                        </button>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Desktop-only Picture-in-Picture */}
              <motion.button
                type="button"
                whileTap={TAP_BUTTON}
                onClick={togglePictureInPicture}
                aria-label="Mini player flutuante"
                title="Picture-in-Picture"
                className="hidden md:flex h-9 w-9 items-center justify-center rounded-full text-neutral-200 hover:bg-white/15 hover:text-white"
              >
                <PictureInPicture2 className="h-4 w-4" />
              </motion.button>

              {/* Desktop-only Fullscreen Toggle (NEVER shown on mobile movies — mobile is already 100% full-viewport cinema!) */}
              <motion.button
                type="button"
                whileTap={TAP_BUTTON}
                onClick={toggleFullscreen}
                aria-label={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
                className="hidden md:flex h-9 w-9 items-center justify-center rounded-full text-neutral-200 hover:bg-white/15 hover:text-white"
              >
                {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </motion.button>
            </div>
          </div>
        </footer>
      )}

      {/* Episodes Sheet — Full-height clean drawer on Desktop & Mobile on EVERY server */}
      <AnimatePresence>
        {episodesOpen && isSeries && (
          <motion.aside
            role="dialog"
            aria-label="Episodios da serie"
            variants={DRAWER_RIGHT_VARIANTS}
            initial="initial"
            animate="animate"
            exit="exit"
            className="absolute inset-y-0 right-0 z-40 w-full sm:w-96 border-l border-white/10 bg-[#0E0E0E]/98 p-4 shadow-2xl backdrop-blur-xl overflow-y-auto store-scroll"
            style={{
              paddingTop: 'max(1rem, env(safe-area-inset-top))',
              paddingBottom: 'max(1rem, env(safe-area-inset-bottom))',
            }}
          >
            <div className="flex items-center justify-between pb-3 border-b border-white/10">
              <h3 className="text-sm font-bold text-white">Episodios disponiveis</h3>
              <motion.button
                type="button"
                whileTap={TAP_BUTTON}
                onClick={() => setEpisodesOpen(false)}
                className="h-7 w-7 flex items-center justify-center rounded-full text-neutral-400 hover:bg-[#222222] hover:text-white"
              >
                <X className="h-4 w-4" />
              </motion.button>
            </div>

            {seasons.length > 0 && (
              <div className="flex gap-2 py-3 overflow-x-auto">
                {seasons.map((s) => {
                  const active = drawerSeason === s;
                  return (
                    <motion.button
                      key={s}
                      type="button"
                      whileTap={TAP_BUTTON}
                      onClick={() => setDrawerSeason(s)}
                      className={`relative rounded-lg px-3 py-1.5 text-xs font-bold shrink-0 transition-colors ${
                        active ? 'text-white' : 'bg-[#1C1C1C] text-neutral-400 hover:bg-[#282828] hover:text-white'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="drawer-season-pill"
                          transition={SPRING_SNAPPY}
                          className="absolute inset-0 rounded-lg bg-[#E5192B]"
                        />
                      )}
                      <span className="relative z-10">Temporada {s}</span>
                    </motion.button>
                  );
                })}
              </div>
            )}

            <div className="mt-2 space-y-2">
              {drawerEpisodes.map((ep) => {
                const isSelected = activeEpisode?.id === ep.id;
                return (
                  <motion.button
                    key={ep.id}
                    type="button"
                    whileHover={{ x: 2 }}
                    whileTap={{ scale: 0.98 }}
                    onClick={() => {
                      onSelectEpisode(ep.id);
                      setEpisodesOpen(false);
                    }}
                    className={`flex w-full items-center gap-3 rounded-xl p-2.5 text-left transition-colors ${
                      isSelected
                        ? 'bg-[#E5192B]/20 border border-[#E5192B]/60 text-white'
                        : 'bg-[#181818] hover:bg-[#222222] text-neutral-200'
                    }`}
                  >
                    <span className="w-5 text-center text-xs font-bold text-neutral-400">
                      {ep.number}
                    </span>
                    <div className="relative h-12 w-20 shrink-0 overflow-hidden rounded-lg bg-black">
                      <img
                        src={resolveMediaImageUrl(ep.thumbnail || title.cardImage)}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                      <div className="absolute inset-0 flex items-center justify-center bg-black/40">
                        <Play className="h-3.5 w-3.5 fill-white" />
                      </div>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-bold text-white">{ep.title}</p>
                      <span className="text-[11px] text-neutral-400">{ep.durationLabel}</span>
                    </div>
                  </motion.button>
                );
              })}
            </div>
          </motion.aside>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
