import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Gauge,
  ListVideo,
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
  resolveMediaImageUrl,
  resolveStreamingPlayback,
  type StreamEmbedOption,
  type StreamServerOption,
  type StreamSubtitleTrack,
} from '../services/streamingService';

interface VideoPlayerModalProps {
  title: StreamingTitle | null;
  episodeId?: string;
  initialTimeSeconds?: number;
  settings: StreamingSettings;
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
  settings,
  onClose,
  onSelectEpisode,
  onProgressUpdate,
}: VideoPlayerModalProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);

  const isSeries = Boolean(title?.isSeries);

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

  // Resolve real 1080p HLS stream + subtitles via /api/stream
  useEffect(() => {
    if (!title) return;

    let isCancelled = false;
    setIsLoadingStream(true);
    setStreamError(null);
    setActiveEmbedUrl(null);
    setActiveStreamUrl('');
    setServers([]);
    setEmbedUrls([]);
    setRemoteSubtitles([]);
    setHasPtAudioTrack(false);
    setActiveServerIdx(0);
    setLoadingMessage('Conectando servidor de streaming Full HD...');

    async function loadStream() {
      const seasonNum = activeEpisode?.season ?? parsedEp?.season ?? 1;
      const episodeNum = activeEpisode?.number ?? parsedEp?.episode ?? 1;

      try {
        const result = await resolveStreamingPlayback({
          title: title!.title,
          isTv: Boolean(title!.isSeries || (title!.episodes && title!.episodes.length > 1)),
          year: title!.year,
          tmdbId: title!.tmdbId,
          season: seasonNum,
          episode: episodeNum,
        });

        if (isCancelled) return;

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

        if (result?.servers && result.servers.length > 0) {
          setServers(result.servers);
          setActiveServerIdx(0);
          setActiveStreamUrl(result.servers[0].url);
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
    };
  }, [title?.id, title?.title, activeEpisode?.season, activeEpisode?.number, reloadNonce]);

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
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        maxBufferLength: 30,
        fragLoadingTimeOut: 12000,
        manifestLoadingTimeOut: 8000,
        levelLoadingTimeOut: 8000,
      });
      hlsRef.current = hls;

      hls.loadSource(activeStreamUrl);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (isDisposed) return;
        setIsLoadingStream(false);
        setStreamError(null);
        if (initialTimeSeconds > 0 && video) {
          video.currentTime = initialTimeSeconds;
        }
        attemptPlay();
      });

      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_, data) => {
        if (isDisposed) return;
        // Automatically prefer Portuguese (PT-BR) audio track whenever the stream provides one
        const tracks = data?.audioTracks || [];
        const ptIdx = tracks.findIndex((t: { lang?: string; name?: string }) =>
          /^(pt|por|pob)/i.test(String(t.lang || '')) || /portug|dublado|brasil/i.test(String(t.name || ''))
        );
        if (ptIdx >= 0 && hls.audioTrack !== ptIdx) {
          hls.audioTrack = ptIdx;
          setHasPtAudioTrack(true);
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
  }, [activeStreamUrl, activeEmbedUrl, initialTimeSeconds, servers, activeServerIdx, embedUrls]);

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
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    onClose();
  }, [syncProgress, onClose]);

  const toggleFullscreen = useCallback(() => {
    if (!containerRef.current) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      containerRef.current.requestFullscreen?.().catch(() => {});
    }
  }, []);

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
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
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
  const activeServerName = activeEmbedUrl
    ? 'Player Alternativo'
    : servers[activeServerIdx]?.name || 'HLS 1080p';

  return (
    <div
      ref={containerRef}
      data-testid="video-player-modal"
      role="dialog"
      aria-modal="true"
      aria-label={`Assistindo ${title.title}`}
      onMouseMove={resetControlsTimer}
      className="fixed inset-0 z-50 flex flex-col bg-black text-white select-none overflow-hidden"
    >
      {/* Top Cinema Bar */}
      <header
        className={`relative z-20 flex items-center justify-between gap-4 border-b border-white/[0.08] bg-[#0B0B0B]/95 px-5 py-3.5 transition-opacity duration-300 ${
          isControlsVisible || activeEmbedUrl ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <div className="flex min-w-0 items-center gap-3.5">
          <button
            type="button"
            onClick={handleClosePlayer}
            aria-label="Voltar para o catalogo"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#181818] text-white transition-colors hover:bg-[#E5192B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5192B]"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h2 className="truncate text-sm sm:text-base font-bold text-white">
                {title.title}
              </h2>
              <span className="hidden sm:inline-block rounded bg-[#222222] px-2 py-0.5 text-[10px] font-bold tracking-wider text-[#FF2A3B]">
                1080p HLS
              </span>
              {remoteSubtitles.length > 0 && !activeEmbedUrl && (
                <span className="hidden md:inline-block rounded bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-semibold text-emerald-400">
                  Legendas PT-BR
                </span>
              )}
            </div>
            {activeEpisode ? (
              <p data-testid="player-episode-label" className="truncate text-xs text-neutral-400">
                <span className="font-semibold text-[#FF2A3B]">
                  T{activeEpisode.season}:E{activeEpisode.number}
                </span>{' '}
                · {activeEpisode.title}
              </p>
            ) : (
              <p className="truncate text-xs text-neutral-400">Filme Completo · {title.year}</p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Portuguese Dubbed shortcut when current HLS audio is not Portuguese */}
          {dubbedEmbed && !hasPtAudioTrack && activeEmbedUrl !== dubbedEmbed.url && (
            <button
              type="button"
              onClick={() => {
                setActiveEmbedUrl(dubbedEmbed.url);
                setIsLoadingStream(false);
                setStreamError(null);
                setServerMenuOpen(false);
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#E5192B] px-3.5 text-xs font-bold text-white transition-colors hover:bg-[#FF2436]"
              title="Trocar para a versao com audio em portugues"
            >
              <span>Assistir Dublado PT-BR</span>
            </button>
          )}

          {/* Server Switcher Menu */}
          {(servers.length > 0 || embedUrls.length > 0) && (
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setServerMenuOpen(!serverMenuOpen);
                  setSpeedMenuOpen(false);
                  setSubMenuOpen(false);
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#1C1C1C] px-3.5 text-xs font-semibold text-neutral-200 transition-colors hover:bg-[#2A2A2A] hover:text-white"
              >
                <Server className="h-3.5 w-3.5 text-[#FF2A3B]" />
                <span>Servidor: {activeServerName}</span>
              </button>

              {serverMenuOpen && (
                <div className="absolute right-0 top-11 z-40 w-56 rounded-xl border border-white/10 bg-[#161616] p-1.5 shadow-2xl">
                  <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-neutral-500">
                    Servidores HLS Direto
                  </div>
                  {servers.map((srv, idx) => {
                    const isCurrent = !activeEmbedUrl && activeServerIdx === idx;
                    return (
                      <button
                        key={`${srv.name}-${idx}`}
                        type="button"
                        onClick={() => {
                          setActiveEmbedUrl(null);
                          setActiveServerIdx(idx);
                          setActiveStreamUrl(srv.url);
                          setIsLoadingStream(true);
                          setServerMenuOpen(false);
                        }}
                        className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs font-semibold ${
                          isCurrent
                            ? 'bg-[#E5192B] text-white'
                            : 'text-neutral-300 hover:bg-[#222222]'
                        }`}
                      >
                        <span>
                          {srv.name} ({srv.language})
                        </span>
                        {isCurrent && <Check className="h-3.5 w-3.5" />}
                      </button>
                    );
                  })}

                  {embedUrls.length > 0 && (
                    <>
                      <div className="mt-1.5 border-t border-white/10 px-2.5 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-neutral-500">
                        Player Alternativo
                      </div>
                      {embedUrls.map((emb) => {
                        const isCurrent = activeEmbedUrl === emb.url;
                        return (
                          <button
                            key={emb.url}
                            type="button"
                            onClick={() => {
                              setActiveEmbedUrl(emb.url);
                              setIsLoadingStream(false);
                              setStreamError(null);
                              setServerMenuOpen(false);
                            }}
                            className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs font-semibold ${
                              isCurrent
                                ? 'bg-[#E5192B] text-white'
                                : 'text-neutral-300 hover:bg-[#222222]'
                            }`}
                          >
                            <span>{emb.name}</span>
                            {isCurrent && <Check className="h-3.5 w-3.5" />}
                          </button>
                        );
                      })}
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {nextEpisode && (
            <button
              type="button"
              onClick={handlePlayNextEpisode}
              className="hidden sm:inline-flex h-9 items-center gap-1.5 rounded-full bg-[#1C1C1C] px-3.5 text-xs font-semibold text-neutral-200 transition-colors hover:bg-[#E5192B] hover:text-white"
            >
              <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                Proximo: T{nextEpisode.season}:E{nextEpisode.number}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={handleClosePlayer}
            aria-label="Fechar player"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-[#181818] text-neutral-300 transition-colors hover:bg-[#262626] hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Main Video Stage */}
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
            onClick={handleTogglePlay}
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

        {/* Center Play Button Overlay when Paused */}
        {!activeEmbedUrl && !isPlaying && !isLoadingStream && !streamError && (
          <button
            type="button"
            onClick={handleTogglePlay}
            aria-label="Iniciar reproducao"
            className="group absolute z-20 flex h-20 w-20 items-center justify-center rounded-full bg-[#E5192B]/90 text-white shadow-2xl backdrop-blur-md transition-all duration-200 hover:scale-110 hover:bg-[#FF2436] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#E5192B]/50"
          >
            <Play className="ml-1 h-9 w-9 fill-white" />
          </button>
        )}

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

      {/* Bottom Controls Bar (for native HLS video player) */}
      {!activeEmbedUrl && (
        <footer
          className={`relative z-20 flex flex-col gap-2 border-t border-white/[0.08] bg-[#0B0B0B]/95 px-5 py-3 transition-opacity duration-300 ${
            isControlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          {/* Scrubber / Progress Bar */}
          <div className="flex items-center gap-3">
            <span className="text-[11px] font-medium text-neutral-400 tabular-nums">
              {formatMediaTime(currentTime)}
            </span>
            <div
              className="relative h-2 flex-1 cursor-pointer rounded-full bg-[#222222]"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const pct = (e.clientX - rect.left) / rect.width;
                handleSeek(pct * totalDuration);
              }}
            >
              <div
                className="h-full rounded-full bg-[#E5192B]"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <span className="text-[11px] font-medium text-neutral-400 tabular-nums">
              {formatMediaTime(totalDuration)}
            </span>
          </div>

          {/* Primary Controls Row */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleTogglePlay}
                aria-label={isPlaying ? 'Pausar' : 'Reproduzir'}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[#E5192B] text-white hover:bg-[#FF2436]"
              >
                {isPlaying ? (
                  <Pause className="h-4 w-4 fill-white" />
                ) : (
                  <Play className="ml-0.5 h-4 w-4 fill-white" />
                )}
              </button>

              <button
                type="button"
                onClick={() => handleSeek(currentTime - 10)}
                aria-label="Voltar 10 segundos"
                className="flex h-8 w-8 items-center justify-center rounded-full text-neutral-300 hover:bg-[#202020] hover:text-white"
              >
                <RotateCcw className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => handleSeek(currentTime + 10)}
                aria-label="Avancar 10 segundos"
                className="flex h-8 w-8 items-center justify-center rounded-full text-neutral-300 hover:bg-[#202020] hover:text-white"
              >
                <RotateCw className="h-4 w-4" />
              </button>

              {/* Volume Control */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsMuted(!isMuted)}
                  aria-label={isMuted ? 'Desmutar' : 'Mutar'}
                  className="flex h-8 w-8 items-center justify-center rounded-full text-neutral-300 hover:bg-[#202020] hover:text-white"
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
                  className="h-1.5 w-18 accent-[#E5192B] cursor-pointer"
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              {/* Speed menu */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setSpeedMenuOpen(!speedMenuOpen);
                    setSubMenuOpen(false);
                    setServerMenuOpen(false);
                  }}
                  aria-label="Velocidade de reproducao"
                  className="flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-semibold text-neutral-300 hover:bg-[#202020] hover:text-white"
                >
                  <Gauge className="h-3.5 w-3.5" />
                  <span>{playbackRate}x</span>
                </button>
                {speedMenuOpen && (
                  <div className="absolute right-0 bottom-10 z-30 w-24 rounded-xl border border-white/10 bg-[#161616] p-1.5 shadow-xl">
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
                  </div>
                )}
              </div>

              {/* Subtitles menu */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setSubMenuOpen(!subMenuOpen);
                    setSpeedMenuOpen(false);
                    setServerMenuOpen(false);
                  }}
                  aria-label="Legendas"
                  className={`flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-semibold transition-colors ${
                    subtitleLang !== 'off'
                      ? 'bg-[#E5192B]/20 text-[#FF2A3B]'
                      : 'text-neutral-300 hover:bg-[#202020] hover:text-white'
                  }`}
                >
                  <Subtitles className="h-3.5 w-3.5" />
                  <span className="uppercase">{subtitleLang}</span>
                </button>
                {subMenuOpen && (
                  <div className="absolute right-0 bottom-10 z-30 w-36 rounded-xl border border-white/10 bg-[#161616] p-1.5 shadow-xl">
                    {(['pt', 'en', 'off'] as const).map((lang) => (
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
                          {lang === 'pt' ? 'Portugues (BR)' : lang === 'en' ? 'English' : 'Desativado'}
                        </span>
                        {subtitleLang === lang && <Check className="h-3 w-3" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Picture-in-Picture */}
              <button
                type="button"
                onClick={togglePictureInPicture}
                aria-label="Mini player flutuante"
                title="Picture-in-Picture"
                className="hidden sm:flex h-8 w-8 items-center justify-center rounded-full text-neutral-300 hover:bg-[#202020] hover:text-white"
              >
                <PictureInPicture2 className="h-4 w-4" />
              </button>

              {/* Episodes Drawer Toggle for Series */}
              {isSeries && (
                <button
                  type="button"
                  onClick={() => setEpisodesOpen(!episodesOpen)}
                  aria-label="Lista de episodios"
                  className={`flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors ${
                    episodesOpen
                      ? 'bg-[#E5192B] text-white'
                      : 'bg-[#1C1C1C] text-neutral-300 hover:bg-[#252525] hover:text-white'
                  }`}
                >
                  <ListVideo className="h-3.5 w-3.5" />
                  <span>Episodios</span>
                </button>
              )}

              {/* Fullscreen Toggle */}
              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
                className="flex h-8 w-8 items-center justify-center rounded-full text-neutral-300 hover:bg-[#202020] hover:text-white"
              >
                {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </footer>
      )}

      {/* Side Episodes Drawer */}
      {episodesOpen && isSeries && (
        <aside
          role="dialog"
          aria-label="Episodios da serie"
          className="absolute right-0 top-14 bottom-14 z-30 w-80 sm:w-96 border-l border-white/10 bg-[#101010]/98 p-4 shadow-2xl overflow-y-auto store-scroll"
        >
          <div className="flex items-center justify-between pb-3 border-b border-white/10">
            <h3 className="text-sm font-bold text-white">Episodios disponiveis</h3>
            <button
              type="button"
              onClick={() => setEpisodesOpen(false)}
              className="h-7 w-7 flex items-center justify-center rounded-full text-neutral-400 hover:bg-[#222222] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {seasons.length > 1 && (
            <div className="flex gap-2 py-3 overflow-x-auto">
              {seasons.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setDrawerSeason(s)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-bold shrink-0 transition-colors ${
                    drawerSeason === s
                      ? 'bg-[#E5192B] text-white'
                      : 'bg-[#1C1C1C] text-neutral-400 hover:bg-[#282828] hover:text-white'
                  }`}
                >
                  Temporada {s}
                </button>
              ))}
            </div>
          )}

          <div className="mt-2 space-y-2">
            {drawerEpisodes.map((ep) => {
              const isSelected = activeEpisode?.id === ep.id;
              return (
                <button
                  key={ep.id}
                  type="button"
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
                </button>
              );
            })}
          </div>
        </aside>
      )}
    </div>
  );
}
