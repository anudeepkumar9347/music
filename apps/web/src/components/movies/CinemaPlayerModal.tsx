import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FastForward,
  Gauge,
  ListVideo,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  SkipForward,
  Subtitles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useNas } from '../../context/NasContext';
import { MovieItem, TvEpisode } from '../../types/nas';
import { formatDuration } from '../../utils/format';
import { parseSubtitleText, SubtitleCue } from '../../utils/mediaInspect';

interface SubtitleTrackEntry {
  id: string;
  label: string;
  cues: SubtitleCue[];
}

const PLAYBACK_SPEEDS = [0.75, 1, 1.25, 1.5, 2];

export function CinemaPlayerModal({
  movie,
  episode,
  onSelectEpisode,
  onSaveProgress,
  onClose,
}: {
  movie: MovieItem;
  episode?: TvEpisode;
  onSelectEpisode?: (ep: TvEpisode) => void;
  onSaveProgress: (sec: number) => void;
  onClose: () => void;
}) {
  const { videoPauseSignal, notifyExternalMediaPlay, pushToast } = useNas();
  const totalDuration = episode ? episode.duration : movie.duration;
  const initialSec = episode ? episode.watchedSeconds : movie.watchedSeconds || 0;
  const streamUrl = episode ? episode.videoUrl : movie.videoUrl;


  const [playing, setPlaying] = useState(Boolean(streamUrl));
  const [currentSec, setCurrentSec] = useState(initialSec < totalDuration - 10 ? initialSec : 0);
  const [volume, setVolume] = useState(0.85);
  const [muted, setMuted] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Audio & Subtitles state
  const [subtitleTracks, setSubtitleTracks] = useState<SubtitleTrackEntry[]>([]);
  const [activeSubTrackId, setActiveSubTrackId] = useState<string | null>(null);
  const [captionSize, setCaptionSize] = useState<'sm' | 'md' | 'lg'>('md');
  const [captionOffsetSec, setCaptionOffsetSec] = useState(0);

  // Overlays: Tracks popover, Episode Queue drawer, HUD badge, Up Next countdown
  const [tracksPanelOpen, setTracksPanelOpen] = useState(false);
  const [episodeQueueOpen, setEpisodeQueueOpen] = useState(false);
  const [hudText, setHudText] = useState<string | null>(null);
  const [upNextDismissed, setUpNextDismissed] = useState(false);
  const [upNextCountdown, setUpNextCountdown] = useState<number | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const subtitleInputRef = useRef<HTMLInputElement | null>(null);
  const hudTimerRef = useRef<number | null>(null);
  const latestSecRef = useRef(currentSec);
  latestSecRef.current = currentSec;
  const lastPauseSignalRef = useRef(videoPauseSignal);

  // Determine next episode for TV series
  const orderedEpisodes = useMemo(() => {
    if (!movie.episodes) return [];
    return [...movie.episodes].sort((a, b) =>
      a.season !== b.season ? a.season - b.season : a.episodeNumber - b.episodeNumber
    );
  }, [movie.episodes]);

  const nextEpisode = useMemo(() => {
    if (!episode || orderedEpisodes.length === 0) return null;
    const idx = orderedEpisodes.findIndex((e) => e.id === episode.id);
    if (idx === -1 || idx >= orderedEpisodes.length - 1) return null;
    return orderedEpisodes[idx + 1];
  }, [episode, orderedEpisodes]);

  // Reset state when switching episode inside player
  useEffect(() => {
    const start = episode ? episode.watchedSeconds : movie.watchedSeconds || 0;
    const dur = episode ? episode.duration : movie.duration;
    setCurrentSec(start < dur - 10 ? start : 0);
    setPlaying(Boolean(streamUrl));
    setUpNextDismissed(false);
    setUpNextCountdown(null);
  }, [episode?.id, movie.id, streamUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  const flashHud = useCallback((label: string) => {
    setHudText(label);
    if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
    hudTimerRef.current = window.setTimeout(() => setHudText(null), 950);
  }, []);

  // Immediately pause Music when Cinema Player launches
  useEffect(() => {
    notifyExternalMediaPlay();
  }, [notifyExternalMediaPlay]);

  // Pause Cinema Player if Music starts
  useEffect(() => {
    if (videoPauseSignal === lastPauseSignalRef.current) return;
    lastPauseSignalRef.current = videoPauseSignal;
    videoRef.current?.pause();
    setPlaying(false);
  }, [videoPauseSignal]);

  const seekTo = useCallback(
    (nextSec: number, hudLabel?: string) => {
      if (!streamUrl) return;
      const clamped = Math.max(0, Math.min(totalDuration, Math.round(nextSec)));
      setCurrentSec(clamped);
      if (videoRef.current) videoRef.current.currentTime = clamped;
      if (hudLabel) flashHud(hudLabel);
    },
    [streamUrl, totalDuration, flashHud]
  );

  const togglePlay = useCallback(() => {
    if (streamUrl && videoRef.current) {
      if (videoRef.current.paused) {
        notifyExternalMediaPlay();
        void videoRef.current.play().catch((error: unknown) => {
          setPlaying(false);
          pushToast({
            tone: 'error',
            title: 'Playback failed',
            description: error instanceof Error ? error.message : 'The browser could not play this video.',
          });
        });
        setPlaying(true);
        flashHud('Play');
      } else {
        videoRef.current.pause();
        setPlaying(false);
        flashHud('Paused');
      }
      return;
    }
    pushToast({ tone: 'warning', title: 'This video has no playable media URL.' });
  }, [streamUrl, notifyExternalMediaPlay, flashHud, pushToast]);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement && containerRef.current) {
        await containerRef.current.requestFullscreen();
        setIsFullscreen(true);
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch {
      // Ignore fullscreen restrictions
    }
  }, []);

  const togglePiP = useCallback(async () => {
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        flashHud('Exited PiP');
      } else if (videoRef.current && document.pictureInPictureEnabled) {
        await videoRef.current.requestPictureInPicture();
        flashHud('Picture-in-Picture');
      } else {
        pushToast({
          tone: 'info',
          title: 'PiP requires a loaded video stream',
          description: 'Upload a local .mp4/.webm video to pop out native Picture-in-Picture.',
        });
      }
    } catch {
      pushToast({ tone: 'warning', title: 'Picture-in-Picture unavailable in this browser frame' });
    }
  }, [flashHud, pushToast]);

  const handleClose = useCallback(() => {
    onSaveProgress(latestSecRef.current);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    onClose();
  }, [onSaveProgress, onClose]);

  // VLC & OTT Keyboard Shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;

      const key = e.key.toLowerCase();
      if (e.key === 'Escape') {
        handleClose();
      } else if (e.code === 'Space' || key === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (key === 'j') {
        e.preventDefault();
        seekTo(latestSecRef.current - 10, '-10s');
      } else if (key === 'l') {
        e.preventDefault();
        seekTo(latestSecRef.current + 10, '+10s');
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        seekTo(latestSecRef.current - 5, '-5s');
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        seekTo(latestSecRef.current + 5, '+5s');
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setVolume((v) => {
          const nv = Math.min(1, Number((v + 0.1).toFixed(2)));
          if (videoRef.current) videoRef.current.volume = nv;
          setMuted(false);
          flashHud(`Volume ${Math.round(nv * 100)}%`);
          return nv;
        });
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setVolume((v) => {
          const nv = Math.max(0, Number((v - 0.1).toFixed(2)));
          if (videoRef.current) videoRef.current.volume = nv;
          flashHud(`Volume ${Math.round(nv * 100)}%`);
          return nv;
        });
      } else if (key === 'm') {
        setMuted((m) => {
          const nextM = !m;
          if (videoRef.current) videoRef.current.muted = nextM;
          flashHud(nextM ? 'Muted' : 'Unmuted');
          return nextM;
        });
      } else if (key === 'f') {
        e.preventDefault();
        void toggleFullscreen();
      } else if (key === 'c') {
        setActiveSubTrackId((cur) => {
          const next = cur ? null : subtitleTracks[0]?.id || null;
          flashHud(next ? 'Captions On' : 'Captions Off');
          return next;
        });
      } else if (key === 'p') {
        void togglePiP();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleClose, togglePlay, seekTo, flashHud, toggleFullscreen, togglePiP, subtitleTracks]);

  // Sync playbackRate & volume to <video>
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackSpeed;
      videoRef.current.volume = muted ? 0 : volume;
      videoRef.current.muted = muted;
    }
  }, [playbackSpeed, volume, muted]);

  // Periodic watch progress save
  useEffect(() => {
    if (!streamUrl) return;
    const saveTimer = window.setInterval(() => {
      onSaveProgress(latestSecRef.current);
    }, 5000);
    return () => window.clearInterval(saveTimer);
  }, [onSaveProgress, streamUrl]);

  // Auto-Play Next Episode "Up Next" 10-second overlay trigger
  const remainingSec = Math.max(0, totalDuration - currentSec);
  const shouldShowUpNext = Boolean(streamUrl && playing && nextEpisode && onSelectEpisode && !upNextDismissed && remainingSec <= 15);

  useEffect(() => {
    if (!shouldShowUpNext) {
      setUpNextCountdown(null);
      return;
    }
    setUpNextCountdown((prev) => (prev === null ? 10 : prev));
  }, [shouldShowUpNext]);

  useEffect(() => {
    if (upNextCountdown === null || !nextEpisode || !onSelectEpisode) return;
    if (upNextCountdown <= 0) {
      onSaveProgress(totalDuration);
      onSelectEpisode(nextEpisode);
      return;
    }
    const t = window.setTimeout(() => setUpNextCountdown((c) => (c !== null ? c - 1 : null)), 1000);
    return () => window.clearTimeout(t);
  }, [upNextCountdown, nextEpisode, onSelectEpisode, onSaveProgress, totalDuration]);

  const handleSubtitleFile = async (file: File | undefined) => {
    if (!file) return;
    const raw = await file.text();
    const parsed = parseSubtitleText(raw);
    if (parsed.length > 0) {
      const id = `sub-${Date.now()}`;
      setSubtitleTracks((prev) => [...prev, { id, label: file.name, cues: parsed }]);
      setActiveSubTrackId(id);
      flashHud(`Loaded ${file.name}`);
    }
  };

  const activeSubTrack = useMemo(
    () => (activeSubTrackId ? subtitleTracks.find((s) => s.id === activeSubTrackId) || null : null),
    [activeSubTrackId, subtitleTracks]
  );

  const activeCueText = useMemo(() => {
    if (!activeSubTrack || activeSubTrack.cues.length === 0) return null;
    const shifted = Math.max(0, currentSec + captionOffsetSec);
    const cue = activeSubTrack.cues.find((c) => shifted >= c.start && shifted <= c.end);
    return cue?.text || null;
  }, [activeSubTrack, currentSec, captionOffsetSec]);

  const introStartSec = movie.introStartSec;
  const introEndSec = movie.introEndSec;
  const showSkipIntro = introStartSec !== undefined && introEndSec !== undefined &&
    currentSec >= introStartSec && currentSec < introEndSec;
  const captionFontClass =
    captionSize === 'sm' ? 'text-xs' : captionSize === 'lg' ? 'text-lg' : 'text-sm';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/92 p-3 backdrop-blur-sm sm:p-4"
      onClick={handleClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Streaming ${movie.title}`}
    >
      <input
        ref={subtitleInputRef}
        type="file"
        accept=".srt,.vtt,text/vtt"
        className="hidden"
        onChange={(e) => {
          void handleSubtitleFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      <div
        ref={containerRef}
        onClick={(e) => e.stopPropagation()}
        className="relative flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-[#24242C] bg-[#050506] text-white shadow-2xl"
      >
        {/* Top Player Header */}
        <div className="flex items-center justify-between border-b border-[#202026] px-5 py-3">
          <div className="min-w-0">
            <h2 className="truncate font-display text-sm font-semibold">
              {movie.title}
              {episode ? ` · S${episode.season} E${String(episode.episodeNumber).padStart(2, '0')} — ${episode.title}` : ''}
            </h2>
            <p className="truncate font-mono-tabular text-[11px] text-[#A1A1AA]">
              {movie.resolution || 'Resolution unavailable'} · {episode ? episode.fileName : movie.fileName}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {orderedEpisodes.length > 0 && onSelectEpisode && (
              <button
                type="button"
                onClick={() => setEpisodeQueueOpen((o) => !o)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                  episodeQueueOpen
                    ? 'border-white bg-white text-black'
                    : 'border-[#24242C] bg-[#0D0D10] text-[#D4D4D8] hover:text-white'
                }`}
              >
                <ListVideo className="h-3.5 w-3.5" />
                Episodes
              </button>
            )}
            <button
              type="button"
              onClick={handleClose}
              aria-label="Close cinema player"
              className="rounded-lg p-1.5 text-[#A1A1AA] hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Video Viewport + Slide-out Episode Drawer */}
        <div className="relative flex aspect-video w-full overflow-hidden bg-black">
          <div className="relative flex-1">
            {streamUrl ? (
              <video
                ref={videoRef}
                src={streamUrl}
                autoPlay
                onClick={togglePlay}
                onPlay={() => {
                  setPlaying(true);
                  notifyExternalMediaPlay();
                }}
                onPause={() => setPlaying(false)}
                onTimeUpdate={(e) => setCurrentSec(Math.round(e.currentTarget.currentTime))}
                onError={() => {
                  setPlaying(false);
                  pushToast({ tone: 'error', title: 'Unable to load video stream' });
                }}
                className="h-full w-full cursor-pointer object-contain"
              />
            ) : (
              <div className="relative flex h-full w-full items-center justify-center overflow-hidden bg-[#08080A]">
                {movie.posterUrl && <img src={movie.posterUrl} alt={movie.title} className="h-full w-full object-cover opacity-25" />}
                <p className="absolute rounded-lg bg-black/75 px-4 py-2 text-sm text-white">Video stream unavailable</p>
              </div>
            )}

            {/* Transient VLC-style HUD Feedback */}
            {hudText && (
              <div className="pointer-events-none absolute left-1/2 top-6 z-30 -translate-x-1/2 rounded-lg border border-white/15 bg-black/80 px-3.5 py-1.5 font-mono-tabular text-xs font-semibold text-white shadow-xl backdrop-blur-md">
                {hudText}
              </div>
            )}

            {/* Skip Intro Floating Action */}
            {showSkipIntro && (
              <button
                type="button"
                onClick={() => introEndSec !== undefined && seekTo(introEndSec, 'Skipped Intro')}
                className="absolute bottom-24 right-6 z-20 inline-flex items-center gap-1.5 rounded-lg border border-white/40 bg-black/80 px-3.5 py-2 text-xs font-semibold text-white shadow-xl backdrop-blur-md transition-colors hover:bg-white hover:text-black"
              >
                <FastForward className="h-3.5 w-3.5" />
                Skip Intro
              </button>
            )}

            {/* Up Next 10-Second Auto-Play Countdown Overlay */}
            {shouldShowUpNext && nextEpisode && onSelectEpisode && (
              <div className="absolute bottom-24 right-6 z-30 w-80 rounded-xl border border-white/20 bg-[#0D0D10]/95 p-4 shadow-2xl backdrop-blur-md">
                <p className="font-mono-tabular text-xs font-medium text-[#A1A1AA]">
                  Up Next in {upNextCountdown ?? 10}s
                </p>
                <p className="mt-1 truncate font-display text-sm font-semibold text-white">
                  S{nextEpisode.season} E{String(nextEpisode.episodeNumber).padStart(2, '0')} · {nextEpisode.title}
                </p>
                <p className="mt-0.5 line-clamp-2 text-xs text-[#A1A1AA]">{nextEpisode.synopsis}</p>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onSaveProgress(totalDuration);
                      onSelectEpisode(nextEpisode);
                    }}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-black hover:bg-[#E4E4E7]"
                  >
                    <SkipForward className="h-3.5 w-3.5" />
                    Play Now
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUpNextDismissed(true);
                      setUpNextCountdown(null);
                    }}
                    className="rounded-lg border border-white/20 px-3 py-1.5 text-xs font-medium text-[#D4D4D8] hover:bg-white/10"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {/* Synchronized Subtitle Overlay */}
            {activeCueText && (
              <div className="pointer-events-none absolute inset-x-6 bottom-20 z-20 flex justify-center">
                <p
                  className={`max-w-2xl whitespace-pre-line rounded-md bg-black/80 px-3.5 py-1.5 text-center font-medium leading-snug text-white shadow-lg ${captionFontClass}`}
                >
                  {activeCueText}
                </p>
              </div>
            )}

            {/* Unified Bottom Scrubber Overlay */}
            <div className="absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/70 to-transparent px-5 pb-4 pt-8">
              <div className="flex items-center gap-3">
                <span className="w-11 font-mono-tabular text-xs text-white/85">{formatDuration(currentSec)}</span>
                <input
                  type="range"
                  min={0}
                  max={Math.max(1, totalDuration)}
                  value={currentSec}
                  onChange={(e) => seekTo(Number(e.target.value))}
                  disabled={!streamUrl}
                  aria-label="Seek timeline"
                  className="h-1 flex-1 cursor-pointer accent-white disabled:cursor-not-allowed disabled:opacity-40"
                />
                <span className="w-11 text-right font-mono-tabular text-xs text-white/85">
                  {formatDuration(totalDuration)}
                </span>
              </div>

              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#D4D4D8]">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={togglePlay}
                    disabled={!streamUrl}
                    className="rounded p-1 text-white hover:bg-white/10"
                    aria-label={playing ? 'Pause' : 'Play'}
                  >
                    {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 fill-current" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => seekTo(currentSec - 10, '-10s')}
                    disabled={!streamUrl}
                    title="Rewind 10s (J)"
                    className="rounded px-1.5 py-0.5 font-mono-tabular text-[11px] hover:bg-white/10"
                  >
                    -10s
                  </button>
                  <button
                    type="button"
                    onClick={() => seekTo(currentSec + 10, '+10s')}
                    disabled={!streamUrl}
                    title="Forward 10s (L)"
                    className="rounded px-1.5 py-0.5 font-mono-tabular text-[11px] hover:bg-white/10"
                  >
                    +10s
                  </button>
                  <button
                    type="button"
                    onClick={() => setMuted((m) => !m)}
                    className="rounded p-1 hover:bg-white/10"
                    aria-label={muted ? 'Unmute' : 'Mute'}
                  >
                    {muted || volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={muted ? 0 : volume}
                    onChange={(e) => {
                      const nv = Number(e.target.value);
                      setVolume(nv);
                      setMuted(nv === 0);
                    }}
                    aria-label="Player volume"
                    className="hidden h-1 w-20 cursor-pointer accent-white sm:block"
                  />
                </div>

                <div className="flex items-center gap-2">
                  {nextEpisode && onSelectEpisode && (
                    <button
                      type="button"
                      onClick={() => {
                        onSaveProgress(totalDuration);
                        onSelectEpisode(nextEpisode);
                      }}
                      title={`Next: S${nextEpisode.season} E${String(nextEpisode.episodeNumber).padStart(2, '0')}`}
                      className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-white hover:bg-white/10"
                    >
                      <SkipForward className="h-3.5 w-3.5" />
                      Next Ep
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void togglePiP()}
                    title="Picture-in-Picture (P)"
                    className="rounded p-1 hover:bg-white/10"
                  >
                    <PictureInPicture2 className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void toggleFullscreen()}
                    title="Toggle Fullscreen (F)"
                    className="rounded p-1 hover:bg-white/10"
                  >
                    {isFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Slide-Out Episode Queue Drawer inside Player */}
          {episodeQueueOpen && orderedEpisodes.length > 0 && onSelectEpisode && (
            <aside className="flex w-72 shrink-0 flex-col border-l border-[#202026] bg-[#08080A]">
              <div className="flex items-center justify-between border-b border-[#202026] px-4 py-2.5">
                <span className="font-display text-xs font-semibold">Episode Queue</span>
                <span className="font-mono-tabular text-[11px] text-[#71717A]">{orderedEpisodes.length} eps</span>
              </div>
              <div className="flex-1 divide-y divide-[#18181E] overflow-y-auto">
                {orderedEpisodes.map((ep) => {
                  const isActive = episode?.id === ep.id;
                  return (
                    <button
                      key={ep.id}
                      type="button"
                      onClick={() => {
                        onSaveProgress(latestSecRef.current);
                        onSelectEpisode(ep);
                      }}
                      className={`block w-full px-4 py-2.5 text-left transition-colors ${
                        isActive ? 'bg-white/12' : 'hover:bg-[#141418]'
                      }`}
                    >
                      <div className="flex items-center justify-between font-mono-tabular text-[10px] text-[#A1A1AA]">
                        <span>
                          S{ep.season} E{String(ep.episodeNumber).padStart(2, '0')}
                        </span>
                        <span>{formatDuration(ep.duration)}</span>
                      </div>
                      <p className={`mt-0.5 truncate text-xs font-semibold ${isActive ? 'text-white' : 'text-[#D4D4D8]'}`}>
                        {ep.title}
                      </p>
                    </button>
                  );
                })}
              </div>
            </aside>
          )}
        </div>

        {/* Bottom Studio Deck: Speed, Audio & Subtitles Popover, Shortcut Hints */}
        <div className="relative flex flex-wrap items-center justify-between gap-3 border-t border-[#202026] bg-[#08080A] px-5 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 text-[#A1A1AA]">
              <Gauge className="h-3.5 w-3.5 text-[#D4D4D8]" />
              Speed:
            </span>
            <div className="flex items-center rounded-lg border border-[#24242C] bg-[#000000] p-0.5">
              {PLAYBACK_SPEEDS.map((spd) => (
                <button
                  key={spd}
                  type="button"
                  onClick={() => {
                    setPlaybackSpeed(spd);
                    flashHud(`Speed ${spd}×`);
                  }}
                  className={`rounded px-2 py-0.5 font-mono-tabular text-[11px] font-medium transition-colors ${
                    playbackSpeed === spd ? 'bg-white text-black' : 'text-[#A1A1AA] hover:text-white'
                  }`}
                >
                  {spd}×
                </button>
              ))}
            </div>
            <span className="ml-2 hidden font-mono-tabular text-[10px] text-[#71717A] lg:inline">
              J/L ±10s · K Play · F Fullscreen · C Captions · P PiP
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setTracksPanelOpen((o) => !o)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                tracksPanelOpen
                  ? 'border-white bg-white text-black'
                  : 'border-[#24242C] bg-[#0D0D10] text-[#D4D4D8] hover:border-white/50 hover:text-white'
              }`}
            >
              <Subtitles className="h-3.5 w-3.5" />
              Subtitles
            </button>

            <button
              type="button"
              onClick={() =>
                setActiveSubTrackId((cur) => (cur ? null : subtitleTracks[0]?.id || null))
              }
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                activeSubTrack
                  ? 'border-white/70 bg-white/15 text-white'
                  : 'border-[#24242C] bg-[#0D0D10] text-[#A1A1AA] hover:text-white'
              }`}
            >
              <Subtitles className="h-3.5 w-3.5" />
              {activeSubTrack ? activeSubTrack.label : 'CC Off'}
            </button>

            <button
              type="button"
              onClick={() => subtitleInputRef.current?.click()}
              className="rounded-lg border border-[#24242C] bg-[#0D0D10] px-2.5 py-1 text-xs font-medium text-[#D4D4D8] hover:border-white/50 hover:text-white"
            >
              + Load .SRT/.VTT
            </button>
          </div>

          {/* Subtitle Track + Styling Popover */}
          {tracksPanelOpen && (
            <div className="absolute bottom-full right-5 z-30 mb-2 w-80 rounded-xl border border-[#24242C] bg-[#0D0D10] p-4 shadow-2xl">
              <div className="space-y-3">
                <div>
                  <p className="mb-2 font-display text-xs font-medium text-[#A1A1AA]">
                    Subtitles
                  </p>
                  <div className="space-y-1">
                    <button
                      type="button"
                      onClick={() => setActiveSubTrackId(null)}
                      className={`block w-full rounded-lg px-2.5 py-1.5 text-left text-xs ${
                        activeSubTrackId === null
                          ? 'bg-white font-semibold text-black'
                          : 'text-[#D4D4D8] hover:bg-[#18181E]'
                      }`}
                    >
                      Off
                    </button>
                    {subtitleTracks.map((sub) => (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => setActiveSubTrackId(sub.id)}
                        className={`block w-full truncate rounded-lg px-2.5 py-1.5 text-left text-xs ${
                          activeSubTrackId === sub.id
                            ? 'bg-white font-semibold text-black'
                            : 'text-[#D4D4D8] hover:bg-[#18181E]'
                        }`}
                      >
                        {sub.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="border-t border-[#202026] pt-2.5">
                  <div className="flex items-center justify-between text-[11px] text-[#A1A1AA]">
                    <span>Caption Size</span>
                    <div className="flex items-center gap-1">
                      {(
                        [
                          { id: 'sm', label: 'S' },
                          { id: 'md', label: 'M' },
                          { id: 'lg', label: 'L' },
                        ] as const
                      ).map((sz) => (
                        <button
                          key={sz.id}
                          type="button"
                          onClick={() => setCaptionSize(sz.id)}
                          className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                            captionSize === sz.id ? 'bg-white font-semibold text-black' : 'bg-[#18181E] text-[#D4D4D8]'
                          }`}
                        >
                          {sz.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="mt-2 flex items-center justify-between text-[11px] text-[#A1A1AA]">
                    <span>Sync Offset</span>
                    <div className="flex items-center gap-1 font-mono-tabular">
                      <button
                        type="button"
                        onClick={() => setCaptionOffsetSec((o) => Number(Math.max(-5, o - 0.5).toFixed(1)))}
                        className="rounded bg-[#18181E] px-1.5 py-0.5 text-white hover:bg-[#272730]"
                      >
                        -0.5s
                      </button>
                      <span className="w-11 text-center text-white">
                        {captionOffsetSec > 0 ? `+${captionOffsetSec}s` : `${captionOffsetSec}s`}
                      </span>
                      <button
                        type="button"
                        onClick={() => setCaptionOffsetSec((o) => Number(Math.min(5, o + 0.5).toFixed(1)))}
                        className="rounded bg-[#18181E] px-1.5 py-0.5 text-white hover:bg-[#272730]"
                      >
                        +0.5s
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
