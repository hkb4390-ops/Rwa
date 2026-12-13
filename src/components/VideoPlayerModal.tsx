import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import Hls from 'hls.js';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  FileText,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Settings,
} from 'lucide-react';
import {
  BRAND_LOGO_URL,
  BRAND_NAME,
  PdfAttachment,
  StreamQualityOption,
  StreamResponse,
  fetchStreamDetails,
} from '../services/portalApi';
import { ResilientThumbnail } from './ResilientThumbnail';

export interface PlaylistLessonItem {
  id: string;
  title: string;
  thumbnail: string;
  duration?: string;
  isLive: boolean;
  pdfs: PdfAttachment[];
}

export interface ActiveVideoRequest {
  batchId: string;
  lessonId: string;
  title: string;
  isLive: boolean;
  initialPdfs?: PdfAttachment[];
  thumbnail?: string;
  folderLabel?: string;
  playlist?: PlaylistLessonItem[];
}

interface VideoPlayerModalProps {
  request: ActiveVideoRequest;
  onClose: () => void;
  onSelectLesson?: (nextReq: ActiveVideoRequest) => void;
  onOpenPdf?: (pdf: PdfAttachment) => void;
}

interface HlsLevelOption {
  index: number;
  label: string;
}

type SettingsTab = 'quality' | 'speed';

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const AUTO_HIDE_MS = 2200;

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export const VideoPlayerModal: React.FC<VideoPlayerModalProps> = ({
  request,
  onClose,
  onSelectLesson,
  onOpenPdf,
}) => {
  const [streamData, setStreamData] = useState<StreamResponse | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [playbackError, setPlaybackError] = useState<string | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);

  const [isLandscapeFullscreen, setIsLandscapeFullscreen] = useState(false);

  const [controlsVisible, setControlsVisible] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('quality');
  const [seekFeedback, setSeekFeedback] = useState<'back' | 'forward' | null>(null);

  const [hlsLevels, setHlsLevels] = useState<HlsLevelOption[]>([]);
  const [activeHlsLevel, setActiveHlsLevel] = useState<number>(-1);
  const [isSeeking, setIsSeeking] = useState(false);
  const [dragTime, setDragTime] = useState<number | null>(null);

  const stageOuterRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const seekBarRef = useRef<HTMLDivElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const seekFeedbackTimerRef = useRef<number | null>(null);
  const tapTimerRef = useRef<number | null>(null);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'center' | 'right' }>({
    time: 0,
    side: 'center',
  });
  const resumeTimeRef = useRef<number>(0);
  const playbackRateRef = useRef<number>(1);
  const networkRetryCountRef = useRef<number>(0);

  useEffect(() => {
    playbackRateRef.current = playbackRate;
  }, [playbackRate]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
      if (tapTimerRef.current !== null) window.clearTimeout(tapTimerRef.current);
      if (seekFeedbackTimerRef.current !== null)
        window.clearTimeout(seekFeedbackTimerRef.current);
      if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
    };
  }, []);

  const loadStream = useCallback(async () => {
    setLoading(true);
    setError(null);
    setPlaybackError(null);
    try {
      const res = await fetchStreamDetails(
        request.batchId,
        request.lessonId,
        request.isLive
      );
      setStreamData(res);
      setSelectedIndex(0);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to load this video stream right now.'
      );
    } finally {
      setLoading(false);
    }
  }, [request.batchId, request.lessonId, request.isLive]);

  useEffect(() => {
    loadStream();
  }, [loadStream]);

  const activeQuality: StreamQualityOption | undefined = useMemo(() => {
    if (!streamData?.qualities.length) return undefined;
    return streamData.qualities[selectedIndex] || streamData.qualities[0];
  }, [streamData, selectedIndex]);

  const mergedPdfs = useMemo(() => {
    const map = new Map<string, PdfAttachment>();
    (request.initialPdfs || []).forEach((p) => {
      if (p.url) map.set(p.url, p);
    });
    (streamData?.pdfs || []).forEach((p) => {
      if (p.url) map.set(p.url, p);
    });
    return Array.from(map.values());
  }, [request.initialPdfs, streamData?.pdfs]);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleHideControls = useCallback(() => {
    clearHideTimer();
    if (isPlaying && !isBuffering && !isSeeking && !settingsOpen) {
      hideTimerRef.current = window.setTimeout(() => {
        setControlsVisible(false);
      }, AUTO_HIDE_MS);
    }
  }, [clearHideTimer, isPlaying, isBuffering, isSeeking, settingsOpen]);

  const revealControls = useCallback(() => {
    setControlsVisible(true);
    scheduleHideControls();
  }, [scheduleHideControls]);

  useEffect(() => {
    if (isPlaying && !isBuffering && !isSeeking && !settingsOpen) {
      scheduleHideControls();
    } else {
      clearHideTimer();
      setControlsVisible(true);
    }
    return clearHideTimer;
  }, [isPlaying, isBuffering, isSeeking, settingsOpen, scheduleHideControls, clearHideTimer]);

  useEffect(() => {
    const onFsChange = () => {
      const fsActive = Boolean(document.fullscreenElement);
      setIsLandscapeFullscreen(fsActive);
      if (!fsActive) {
        try {
          (screen.orientation as any)?.unlock?.();
        } catch {
          // Ignore unsupported orientation unlock
        }
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
      try {
        (screen.orientation as any)?.unlock?.();
      } catch {
        // Ignore
      }
    };
  }, []);

  const handleExitPlayer = useCallback(async () => {
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // Ignore
      }
    }
    try {
      (screen.orientation as any)?.unlock?.();
    } catch {
      // Ignore
    }
    onClose();
  }, [onClose]);

  const toggleLandscapeFullscreen = useCallback(async () => {
    const el = stageOuterRef.current as any;
    const videoEl = videoRef.current as any;
    const entering = !isLandscapeFullscreen && !document.fullscreenElement;
    revealControls();

    if (entering) {
      setIsLandscapeFullscreen(true);
      let enteredNativeFs = false;
      try {
        if (el && !document.fullscreenElement) {
          if (el.requestFullscreen) {
            await el.requestFullscreen({ navigationUI: 'hide' } as any);
            enteredNativeFs = true;
          } else if (el.webkitRequestFullscreen) {
            el.webkitRequestFullscreen();
            enteredNativeFs = true;
          }
        }
      } catch {
        // Ignore fullscreen rejection if embedded
      }

      if (!enteredNativeFs && videoEl?.webkitEnterFullscreen) {
        try {
          videoEl.webkitEnterFullscreen();
        } catch {
          // Ignore iOS fallback errors
        }
      }

      try {
        await (screen.orientation as any)?.lock?.('landscape');
      } catch {
        try {
          await (screen.orientation as any)?.lock?.('landscape-primary');
        } catch {
          // Ignore unsupported orientation lock
        }
      }
    } else {
      setIsLandscapeFullscreen(false);
      try {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
        }
      } catch {
        // Ignore
      }
      try {
        (screen.orientation as any)?.unlock?.();
      } catch {
        // Ignore
      }
    }
  }, [isLandscapeFullscreen, revealControls]);

  const togglePlayPause = useCallback(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    if (videoEl.paused || videoEl.ended) {
      videoEl.play().catch(() => {});
    } else {
      videoEl.pause();
    }
    revealControls();
  }, [revealControls]);

  const seekBy = useCallback(
    (deltaSeconds: number) => {
      const videoEl = videoRef.current;
      if (!videoEl || !Number.isFinite(videoEl.duration || 0)) return;
      const maxTime = Number.isFinite(videoEl.duration) ? videoEl.duration : 0;
      const next = Math.max(
        0,
        Math.min(maxTime || Infinity, videoEl.currentTime + deltaSeconds)
      );
      videoEl.currentTime = next;
      setCurrentTime(next);

      setSeekFeedback(deltaSeconds < 0 ? 'back' : 'forward');
      if (seekFeedbackTimerRef.current !== null) {
        window.clearTimeout(seekFeedbackTimerRef.current);
      }
      seekFeedbackTimerRef.current = window.setTimeout(() => {
        setSeekFeedback(null);
      }, 650);
      revealControls();
    },
    [revealControls]
  );

  const handleSpeedSelect = (rate: number) => {
    const videoEl = videoRef.current;
    if (videoEl) {
      videoEl.playbackRate = rate;
    }
    setPlaybackRate(rate);
    setSettingsOpen(false);
    revealControls();
  };

  const handleQualitySelect = (idx: number) => {
    if (idx === selectedIndex && activeHlsLevel === -1) {
      setSettingsOpen(false);
      return;
    }
    const videoEl = videoRef.current;
    if (videoEl && Number.isFinite(videoEl.currentTime) && videoEl.currentTime > 1) {
      resumeTimeRef.current = videoEl.currentTime;
    }
    setSelectedIndex(idx);
    setActiveHlsLevel(-1);
    setSettingsOpen(false);
    revealControls();
  };

  const handleHlsLevelSelect = (levelIdx: number) => {
    if (hlsRef.current) {
      hlsRef.current.currentLevel = levelIdx;
      setActiveHlsLevel(levelIdx);
    }
    setSettingsOpen(false);
    revealControls();
  };

  const handleTogglePiP = async () => {
    const videoEl = videoRef.current as any;
    if (!videoEl) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (videoEl.requestPictureInPicture) {
        await videoEl.requestPictureInPicture();
      }
    } catch {
      // Ignore PiP restrictions
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (settingsOpen) {
          setSettingsOpen(false);
        } else if (isLandscapeFullscreen) {
          toggleLandscapeFullscreen();
        } else {
          handleExitPlayer();
        }
        return;
      }

      if (activeQuality?.type === 'youtube') return;

      switch (e.key.toLowerCase()) {
        case ' ':
        case 'k':
          e.preventDefault();
          togglePlayPause();
          break;
        case 'arrowleft':
        case 'j':
          e.preventDefault();
          seekBy(-10);
          break;
        case 'arrowright':
        case 'l':
          e.preventDefault();
          seekBy(10);
          break;
        case 'f':
          e.preventDefault();
          toggleLandscapeFullscreen();
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeQuality?.type,
    handleExitPlayer,
    isLandscapeFullscreen,
    seekBy,
    settingsOpen,
    toggleLandscapeFullscreen,
    togglePlayPause,
  ]);

  useEffect(() => {
    const destroyMedia = () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };

    destroyMedia();
    setPlaybackError(null);
    setHlsLevels([]);
    setActiveHlsLevel(-1);
    setIsPlaying(false);
    setIsBuffering(false);
    setCurrentTime(0);
    setDuration(0);
    setBufferedEnd(0);
    networkRetryCountRef.current = 0;

    if (!activeQuality || activeQuality.type !== 'stream' || !activeQuality.url) {
      return destroyMedia;
    }

    const videoEl = videoRef.current;
    if (!videoEl) return destroyMedia;

    const streamUrl = activeQuality.url;
    const lowerUrl = streamUrl.toLowerCase();
    const isDirectVideoFile =
      lowerUrl.includes('.mp4') ||
      lowerUrl.includes('.webm') ||
      lowerUrl.includes('.mov');
    const shouldTryHls = !isDirectVideoFile && Hls.isSupported();

    let fellBackToDirect = false;

    const startDirectPlayback = () => {
      if (fellBackToDirect) return;
      fellBackToDirect = true;
      destroyMedia();
      videoEl.src = streamUrl;
      videoEl.load();
      videoEl.playbackRate = playbackRateRef.current;
      videoEl.play().catch(() => {});
    };

    const onPlay = () => {
      setIsPlaying(true);
      setIsBuffering(false);
    };
    const onPause = () => setIsPlaying(false);
    const onWaiting = () => setIsBuffering(true);
    const onPlaying = () => {
      setIsPlaying(true);
      setIsBuffering(false);
      setPlaybackError(null);
    };
    const onCanPlay = () => setIsBuffering(false);
    const onLoadedMetadata = () => {
      if (Number.isFinite(videoEl.duration)) {
        setDuration(videoEl.duration);
      }
      if (resumeTimeRef.current > 0 && Number.isFinite(videoEl.duration)) {
        const target = Math.min(resumeTimeRef.current, Math.max(0, videoEl.duration - 1));
        videoEl.currentTime = target;
        resumeTimeRef.current = 0;
      }
      videoEl.playbackRate = playbackRateRef.current;
    };
    const onTimeUpdate = () => {
      setCurrentTime(videoEl.currentTime || 0);
      if (Number.isFinite(videoEl.duration)) {
        setDuration(videoEl.duration);
      }
      try {
        if (videoEl.buffered.length > 0) {
          setBufferedEnd(videoEl.buffered.end(videoEl.buffered.length - 1));
        }
      } catch {
        // Ignore buffered read errors
      }
    };
    const onVideoError = () => {
      if (!hlsRef.current) {
        setIsBuffering(false);
        setPlaybackError(
          'Unable to play this video format. Try switching quality or reloading.'
        );
      }
    };

    videoEl.addEventListener('play', onPlay);
    videoEl.addEventListener('pause', onPause);
    videoEl.addEventListener('waiting', onWaiting);
    videoEl.addEventListener('playing', onPlaying);
    videoEl.addEventListener('canplay', onCanPlay);
    videoEl.addEventListener('loadedmetadata', onLoadedMetadata);
    videoEl.addEventListener('timeupdate', onTimeUpdate);
    videoEl.addEventListener('progress', onTimeUpdate);
    videoEl.addEventListener('error', onVideoError);

    setIsBuffering(true);

    if (shouldTryHls) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: Boolean(streamData?.isLive),
        manifestLoadingMaxRetry: 3,
        levelLoadingMaxRetry: 3,
        fragLoadingMaxRetry: 4,
        xhrSetup: (xhr) => {
          xhr.withCredentials = true;
        },
      });
      hlsRef.current = hls;
      hls.loadSource(streamUrl);
      hls.attachMedia(videoEl);

      hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
        setIsBuffering(false);
        const uniqueHeights = new Map<number, number>();
        (data.levels || []).forEach((lvl: any, idx: number) => {
          if (lvl?.height && !uniqueHeights.has(lvl.height)) {
            uniqueHeights.set(lvl.height, idx);
          }
        });
        const parsedLevels: HlsLevelOption[] = Array.from(uniqueHeights.entries())
          .sort((a, b) => b[0] - a[0])
          .map(([height, index]) => ({ index, label: `${height}p` }));
        setHlsLevels(parsedLevels);
        setActiveHlsLevel(-1);

        videoEl.playbackRate = playbackRateRef.current;
        videoEl.play().catch(() => {
          setIsPlaying(false);
        });
      });

      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return;

        if (data.response?.code === 401 || data.response?.code === 403) {
          setIsBuffering(false);
          setPlaybackError(
            'Stream access expired or restricted. Please reload and try again.'
          );
          return;
        }

        if (
          data.details === Hls.ErrorDetails.MANIFEST_PARSING_ERROR ||
          data.details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR
        ) {
          startDirectPlayback();
          return;
        }

        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRetryCountRef.current < 3) {
          networkRetryCountRef.current += 1;
          hls.startLoad();
          return;
        }

        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
          return;
        }

        setIsBuffering(false);
        setPlaybackError(
          'Stream playback was interrupted. Try switching quality or reloading.'
        );
      });
    } else {
      startDirectPlayback();
    }

    return () => {
      videoEl.removeEventListener('play', onPlay);
      videoEl.removeEventListener('pause', onPause);
      videoEl.removeEventListener('waiting', onWaiting);
      videoEl.removeEventListener('playing', onPlaying);
      videoEl.removeEventListener('canplay', onCanPlay);
      videoEl.removeEventListener('loadedmetadata', onLoadedMetadata);
      videoEl.removeEventListener('timeupdate', onTimeUpdate);
      videoEl.removeEventListener('progress', onTimeUpdate);
      videoEl.removeEventListener('error', onVideoError);
      videoEl.removeAttribute('src');
      destroyMedia();
    };
  }, [activeQuality, streamData?.isLive]);

  const getTimeFromPointer = (clientX: number): number => {
    const bar = seekBarRef.current;
    if (!bar || !duration) return 0;
    const rect = bar.getBoundingClientRect();
    const ratio = (clientX - rect.left) / Math.max(1, rect.width);
    return Math.max(0, Math.min(1, ratio)) * duration;
  };

  const handleSeekPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!duration || isLive) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsSeeking(true);
    setDragTime(getTimeFromPointer(e.clientX));
  };

  const handleSeekPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isSeeking) return;
    setDragTime(getTimeFromPointer(e.clientX));
  };

  const handleSeekPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isSeeking) return;
    const finalTime = getTimeFromPointer(e.clientX);
    if (videoRef.current) {
      videoRef.current.currentTime = finalTime;
    }
    setCurrentTime(finalTime);
    setDragTime(null);
    setIsSeeking(false);
    revealControls();
  };

  const handleStageTap = (e: React.MouseEvent<HTMLDivElement>) => {
    if (settingsOpen) {
      setSettingsOpen(false);
      revealControls();
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const relAlongWidth = (e.clientX - rect.left) / Math.max(1, rect.width);
    const side: 'left' | 'center' | 'right' =
      relAlongWidth < 0.32 ? 'left' : relAlongWidth > 0.68 ? 'right' : 'center';

    const now = Date.now();
    const isDoubleTap =
      now - lastTapRef.current.time < 260 &&
      lastTapRef.current.side === side &&
      side !== 'center';

    if (isDoubleTap) {
      if (tapTimerRef.current !== null) {
        window.clearTimeout(tapTimerRef.current);
        tapTimerRef.current = null;
      }
      lastTapRef.current = { time: 0, side: 'center' };
      if (!isLive) {
        seekBy(side === 'left' ? -10 : 10);
      }
      return;
    }

    lastTapRef.current = { time: now, side };

    if (!controlsVisible) {
      revealControls();
      return;
    }

    if (tapTimerRef.current !== null) {
      window.clearTimeout(tapTimerRef.current);
    }
    tapTimerRef.current = window.setTimeout(() => {
      tapTimerRef.current = null;
      if (isPlaying) {
        clearHideTimer();
        setControlsVisible(false);
      }
    }, 180);
  };

  const title = streamData?.title || request.title;
  const isLive = streamData?.isLive ?? request.isLive;
  const displayTime = dragTime !== null ? dragTime : currentTime;
  const progressPct = duration > 0 ? Math.min(100, (displayTime / duration) * 100) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0;
  const canPiP =
    typeof document !== 'undefined' &&
    Boolean((document as any).pictureInPictureEnabled) &&
    activeQuality?.type === 'stream';

  const hasQualityOptions =
    Boolean(streamData?.qualities.length) || hlsLevels.length > 1;

  const uiControlsVisible =
    controlsVisible || !isPlaying || isBuffering || settingsOpen;

  const playlist = request.playlist || [];

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      className="hd-pl fixed inset-0 z-50 select-none"
    >
      <div className={isLandscapeFullscreen ? 'w-full' : 'hd-pl-inner'}>
        {/* Sticky Video Player Stage */}
        <div
          ref={stageOuterRef}
          onMouseMove={revealControls}
          className={`hd-pl-stick ${isLandscapeFullscreen ? 'fixed inset-0 z-50' : ''}`}
        >
          <div className={`hd-pl-wrap ${isLandscapeFullscreen ? 'is-fs' : ''}`}>
            {/* Top Bar Inside Player */}
            <header
              className={`absolute inset-x-0 top-0 z-30 flex items-center justify-between gap-2 bg-gradient-to-b from-black/85 via-black/45 to-transparent px-3 pt-2.5 pb-6 transition-opacity duration-200 ${
                uiControlsVisible || loading || Boolean(error) || activeQuality?.type === 'youtube'
                  ? 'pointer-events-auto opacity-100'
                  : 'pointer-events-none opacity-0'
              }`}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleExitPlayer}
                  aria-label="Exit video player"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-md transition-colors hover:bg-white/20"
                >
                  <ArrowLeft className="h-5 w-5" />
                </button>

                <div className="flex min-w-0 items-center gap-2">
                  {isLive && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white">
                      <Radio className="h-3 w-3" />
                      LIVE
                    </span>
                  )}
                  <h2 className="truncate font-display text-sm font-bold text-white">
                    {title}
                  </h2>
                </div>
              </div>
            </header>

            {/* Branded Watermarks */}
            <div className="hd-pl-wm" aria-hidden="true">
              <img src={BRAND_LOGO_URL} alt="" />
              <span>{BRAND_NAME}</span>
            </div>
            <div className="hd-pl-wm2" aria-hidden="true">
              {BRAND_NAME}
            </div>

            {loading ? (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#05060f]">
                {request.thumbnail && (
                  <img
                    src={request.thumbnail}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="absolute inset-0 h-full w-full object-cover opacity-35"
                  />
                )}
                <div className="relative flex flex-col items-center gap-3">
                  <div className="hd-pl-poster-mid">
                    <div className="hd-pl-ring" />
                    <img src={BRAND_LOGO_URL} alt={BRAND_NAME} />
                  </div>
                  <p className="text-xs font-semibold tracking-wider text-white/85">
                    Loading video...
                  </p>
                </div>
              </div>
            ) : error ? (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-[#05060f] px-6 text-center">
                <AlertCircle className="h-10 w-10 text-rose-500" />
                <div className="max-w-sm space-y-1">
                  <p className="font-display text-sm font-bold text-white sm:text-base">
                    Unable to Load Video
                  </p>
                  <p className="text-xs text-slate-300">{error}</p>
                </div>
                <div className="flex items-center gap-2.5">
                  <button type="button" onClick={loadStream} className="hd-btn min-h-[40px] py-2 text-xs">
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Retry</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExitPlayer}
                    className="inline-flex min-h-[40px] items-center rounded-xl border border-white/20 bg-white/10 px-4 py-2 text-xs font-bold text-white hover:bg-white/20"
                  >
                    Go Back
                  </button>
                </div>
              </div>
            ) : !activeQuality ? (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-[#05060f] px-6 text-center">
                <Play className="h-10 w-10 text-slate-400" />
                <p className="text-sm font-medium text-slate-300">
                  Video stream is not available for this session yet.
                </p>
              </div>
            ) : activeQuality.type === 'youtube' && activeQuality.youtubeId ? (
              <iframe
                src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(
                  activeQuality.youtubeId
                )}?autoplay=1&playsinline=1&rel=0&modestbranding=1`}
                title={title}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
                allowFullScreen
                className="h-full w-full border-0 pt-12"
              />
            ) : (
              <>
                <video
                  ref={videoRef}
                  playsInline
                  preload="auto"
                  className="h-full w-full bg-black object-contain"
                />

                {/* Tap / Double-Tap Gesture Surface */}
                <div
                  onClick={handleStageTap}
                  className="absolute inset-0 z-10 flex items-center justify-center"
                >
                  {seekFeedback && (
                    <div
                      className={`hd-pl-fx ${seekFeedback === 'back' ? 'l' : 'r'}`}
                    >
                      {seekFeedback === 'back' ? (
                        <>
                          <RotateCcw className="h-6 w-6" />
                          <span>-10s</span>
                        </>
                      ) : (
                        <>
                          <RotateCw className="h-6 w-6" />
                          <span>+10s</span>
                        </>
                      )}
                    </div>
                  )}

                  {!seekFeedback && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className={`flex items-center gap-7 transition-opacity duration-200 sm:gap-10 ${
                        uiControlsVisible
                          ? 'pointer-events-auto opacity-100'
                          : 'pointer-events-none opacity-0'
                      }`}
                    >
                      {!isLive && (
                        <button
                          type="button"
                          onClick={() => seekBy(-10)}
                          aria-label="Rewind 10 seconds"
                          className="flex h-12 w-12 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-md transition-transform hover:scale-105 hover:bg-black/75"
                        >
                          <RotateCcw className="h-5 w-5" />
                        </button>
                      )}

                      {isBuffering ? (
                        <div className="flex h-[68px] w-[68px] items-center justify-center rounded-full bg-black/60 backdrop-blur-md">
                          <Loader2 className="h-8 w-8 animate-spin text-[#8b90ff]" />
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={togglePlayPause}
                          aria-label={isPlaying ? 'Pause video' : 'Play video'}
                          className="hd-pl-play"
                        >
                          {isPlaying ? (
                            <Pause className="h-7 w-7 fill-white" />
                          ) : (
                            <Play className="ml-0.5 h-7 w-7 fill-white" />
                          )}
                        </button>
                      )}

                      {!isLive && (
                        <button
                          type="button"
                          onClick={() => seekBy(10)}
                          aria-label="Forward 10 seconds"
                          className="flex h-12 w-12 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-md transition-transform hover:scale-105 hover:bg-black/75"
                        >
                          <RotateCw className="h-5 w-5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {playbackError && (
                  <div className="absolute top-14 left-1/2 z-30 flex w-[92%] max-w-md -translate-x-1/2 items-center justify-between gap-3 rounded-xl border border-amber-400/30 bg-slate-900/95 px-4 py-3 text-xs text-amber-200 shadow-2xl backdrop-blur-md">
                    <div className="flex items-center gap-2">
                      <AlertCircle className="h-4 w-4 shrink-0 text-amber-400" />
                      <span>{playbackError}</span>
                    </div>
                    <button
                      type="button"
                      onClick={loadStream}
                      className="shrink-0 rounded-md bg-[#3338c9] px-2.5 py-1 text-xs font-semibold text-white"
                    >
                      Retry
                    </button>
                  </div>
                )}

                {/* Bottom Player Bar */}
                <div
                  onClick={(e) => e.stopPropagation()}
                  className={`absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black/95 via-black/70 to-transparent px-3 pt-8 pb-2.5 transition-opacity duration-200 sm:px-4 ${
                    uiControlsVisible
                      ? 'pointer-events-auto opacity-100'
                      : 'pointer-events-none opacity-0'
                  }`}
                >
                  {!isLive && (
                    <div
                      ref={seekBarRef}
                      onPointerDown={handleSeekPointerDown}
                      onPointerMove={handleSeekPointerMove}
                      onPointerUp={handleSeekPointerUp}
                      onPointerCancel={handleSeekPointerUp}
                      role="slider"
                      aria-label="Seek video timeline"
                      aria-valuemin={0}
                      aria-valuemax={Math.floor(duration || 0)}
                      aria-valuenow={Math.floor(displayTime)}
                      className="group relative mb-1.5 flex h-6 cursor-pointer touch-none items-center"
                    >
                      <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-white/25 transition-all group-hover:h-2">
                        <div
                          className="absolute inset-y-0 left-0 bg-white/35"
                          style={{ width: `${bufferedPct}%` }}
                        />
                        <div
                          className="absolute inset-y-0 left-0 bg-[#7b82ff]"
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                      <div
                        className="pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-md ring-2 ring-[#7b82ff] transition-transform group-hover:scale-110"
                        style={{ left: `${progressPct}%` }}
                      />
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 sm:gap-2">
                      <button
                        type="button"
                        onClick={togglePlayPause}
                        aria-label={isPlaying ? 'Pause' : 'Play'}
                        className="flex h-10 w-10 items-center justify-center rounded-lg text-white hover:bg-white/10"
                      >
                        {isPlaying ? (
                          <Pause className="h-5 w-5 fill-white" />
                        ) : (
                          <Play className="h-5 w-5 fill-white" />
                        )}
                      </button>

                      {isLive ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-400">
                          <Radio className="h-3.5 w-3.5" />
                          LIVE
                        </span>
                      ) : (
                        <span className="font-mono text-xs font-semibold text-white/90 tabular-nums">
                          {formatDuration(displayTime)} / {formatDuration(duration)}
                        </span>
                      )}
                    </div>

                    <div className="relative flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setSettingsTab('speed');
                          setSettingsOpen((prev) => !prev);
                        }}
                        className="rounded-full border border-white/20 bg-white/15 px-2.5 py-1 font-mono text-xs font-bold text-white hover:bg-white/25"
                      >
                        {playbackRate}x
                      </button>

                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => setSettingsOpen((prev) => !prev)}
                          aria-label="Video settings"
                          className={`flex h-10 w-10 items-center justify-center rounded-lg transition-colors ${
                            settingsOpen
                              ? 'bg-[#5b63ff] text-white'
                              : 'text-white hover:bg-white/10'
                          }`}
                        >
                          <Settings className="h-5 w-5" />
                        </button>

                        {settingsOpen && (
                          <div className="absolute right-0 bottom-full mb-2 w-60 overflow-hidden rounded-2xl border border-[#8288ff]/30 bg-[#0e1026]/95 p-2 shadow-2xl backdrop-blur-xl">
                            <div className="grid grid-cols-2 gap-1 border-b border-white/10 pb-2">
                              {hasQualityOptions && (
                                <button
                                  type="button"
                                  onClick={() => setSettingsTab('quality')}
                                  className={`rounded-lg py-1.5 text-xs font-bold transition-colors ${
                                    settingsTab === 'quality'
                                      ? 'bg-gradient-to-r from-[#5b63ff] to-[#7c3aed] text-white'
                                      : 'text-slate-300 hover:bg-white/10'
                                  }`}
                                >
                                  Quality
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setSettingsTab('speed')}
                                className={`rounded-lg py-1.5 text-xs font-bold transition-colors ${
                                  settingsTab === 'speed' || !hasQualityOptions
                                    ? 'bg-gradient-to-r from-[#5b63ff] to-[#7c3aed] text-white'
                                    : 'text-slate-300 hover:bg-white/10'
                                } ${!hasQualityOptions ? 'col-span-2' : ''}`}
                              >
                                Speed ({playbackRate}x)
                              </button>
                            </div>

                            <div className="mt-1.5 max-h-48 overflow-y-auto">
                              {settingsTab === 'quality' && hasQualityOptions ? (
                                <div className="space-y-1">
                                  {streamData?.qualities.map((q, idx) => (
                                    <button
                                      key={`${q.quality}-${idx}`}
                                      type="button"
                                      onClick={() => handleQualitySelect(idx)}
                                      className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs font-semibold text-white hover:bg-white/10"
                                    >
                                      <span>{q.quality}</span>
                                      {idx === selectedIndex && activeHlsLevel === -1 && (
                                        <Check className="h-3.5 w-3.5 text-[#a5abff]" />
                                      )}
                                    </button>
                                  ))}

                                  {hlsLevels.length > 1 && (
                                    <div className="mt-1 border-t border-white/10 pt-1">
                                      <button
                                        type="button"
                                        onClick={() => handleHlsLevelSelect(-1)}
                                        className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs font-semibold text-white hover:bg-white/10"
                                      >
                                        <span>Auto</span>
                                        {activeHlsLevel === -1 && (
                                          <Check className="h-3.5 w-3.5 text-[#a5abff]" />
                                        )}
                                      </button>
                                      {hlsLevels.map((lvl) => (
                                        <button
                                          key={lvl.index}
                                          type="button"
                                          onClick={() => handleHlsLevelSelect(lvl.index)}
                                          className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs font-semibold text-white hover:bg-white/10"
                                        >
                                          <span>{lvl.label}</span>
                                          {activeHlsLevel === lvl.index && (
                                            <Check className="h-3.5 w-3.5 text-[#a5abff]" />
                                          )}
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <div className="grid grid-cols-3 gap-1.5 p-1">
                                  {SPEED_OPTIONS.map((rate) => (
                                    <button
                                      key={rate}
                                      type="button"
                                      onClick={() => handleSpeedSelect(rate)}
                                      className={`rounded-lg py-2 font-mono text-xs font-bold transition-colors ${
                                        playbackRate === rate
                                          ? 'bg-gradient-to-r from-[#5b63ff] to-[#7c3aed] text-white'
                                          : 'bg-white/10 text-slate-200 hover:bg-white/20'
                                      }`}
                                    >
                                      {rate}x
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>

                      {canPiP && (
                        <button
                          type="button"
                          onClick={handleTogglePiP}
                          aria-label="Picture in picture"
                          className="hidden h-10 w-10 items-center justify-center rounded-lg text-white hover:bg-white/10 sm:flex"
                        >
                          <PictureInPicture2 className="h-5 w-5" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={toggleLandscapeFullscreen}
                        aria-label={
                          isLandscapeFullscreen
                            ? 'Exit fullscreen'
                            : 'Fullscreen'
                        }
                        className="flex h-10 w-10 items-center justify-center rounded-lg text-white hover:bg-white/10"
                      >
                        {isLandscapeFullscreen ? (
                          <Minimize className="h-5 w-5" />
                        ) : (
                          <Maximize className="h-5 w-5" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Info + PDF Class Notes + Up Next Playlist (visible when not native fullscreen) */}
        {!isLandscapeFullscreen && (
          <>
            <div className="hd-pl-info">
              <div className="hd-pl-crumb">
                <img src={BRAND_LOGO_URL} alt={BRAND_NAME} />
                <span>
                  {BRAND_NAME}
                  {request.folderLabel ? ` · ${request.folderLabel}` : ''}
                </span>
              </div>

              <h1 className="font-display text-lg font-extrabold leading-snug text-white sm:text-xl">
                {title}
              </h1>

              {mergedPdfs.length > 0 && (
                <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
                  {mergedPdfs.map((pdf) => (
                    <button
                      key={pdf.url}
                      type="button"
                      onClick={() => onOpenPdf?.(pdf)}
                      className="hd-pl-pdf sm:w-auto sm:flex-1"
                    >
                      <FileText className="h-4.5 w-4.5 shrink-0" />
                      <span className="truncate">{pdf.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {playlist.length > 1 && (
              <div className="hd-pl-more">
                <div className="mb-3 flex items-baseline justify-between px-1">
                  <h3 className="font-display text-base font-extrabold text-white">
                    More Lectures
                  </h3>
                  <span className="font-mono text-xs font-semibold text-[#8a8fc4] tabular-nums">
                    {playlist.length} videos
                  </span>
                </div>

                <div className="flex flex-col gap-2">
                  {playlist.map((item) => {
                    const isCurrent = item.id === request.lessonId;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          if (!isCurrent && onSelectLesson) {
                            onSelectLesson({
                              batchId: request.batchId,
                              lessonId: item.id,
                              title: item.title,
                              isLive: item.isLive,
                              initialPdfs: item.pdfs,
                              thumbnail: item.thumbnail,
                              folderLabel: request.folderLabel,
                              playlist,
                            });
                          }
                        }}
                        className={`hd-pl-item ${isCurrent ? 'on' : ''}`}
                      >
                        <div className="relative aspect-video w-32 shrink-0 overflow-hidden rounded-lg bg-[#1b2050] sm:w-36">
                          <ResilientThumbnail
                            src={item.thumbnail}
                            alt={item.title}
                            variant={item.isLive ? 'live' : 'video'}
                            compact
                            className="h-full w-full"
                          />
                          <div className="absolute inset-0 grid place-items-center bg-black/30">
                            {isCurrent ? (
                              <div className="hd-eq" aria-hidden="true">
                                <i />
                                <i />
                                <i />
                              </div>
                            ) : (
                              <span className="grid h-8 w-8 place-items-center rounded-full border border-white/40 bg-black/55 text-white">
                                <Play className="ml-0.5 h-3.5 w-3.5 fill-white" />
                              </span>
                            )}
                          </div>
                          {item.duration && (
                            <em className="absolute right-1 bottom-1 rounded bg-black/80 px-1.5 py-0.5 font-mono text-[10px] font-bold not-italic text-white">
                              {item.duration}
                            </em>
                          )}
                        </div>

                        <div className="min-w-0 flex-1 pt-0.5">
                          <p className="line-clamp-2 text-sm font-semibold leading-snug text-[#f1f2ff]">
                            {item.title}
                          </p>
                          <p
                            className={`mt-1 text-[11px] font-bold tracking-wide uppercase ${
                              isCurrent ? 'text-[#a5abff]' : 'text-[#8a8fc4]'
                            }`}
                          >
                            {isCurrent ? 'Now Playing' : item.isLive ? 'Live / Recorded' : 'Watch Lecture'}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </motion.div>
  );
};
