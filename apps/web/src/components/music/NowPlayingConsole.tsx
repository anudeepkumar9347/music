import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Clock,
  Disc3,
  GripVertical,
  Heart,
  ListMusic,
  Mic,
  Pause,
  Play,
  Repeat,
  Repeat1,
  RotateCcw,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useNas } from '../../context/NasContext';
import { EqPresetId, SleepTimerOption } from '../../types/nas';
import { EQ_FREQ_LABELS, EQ_PRESETS, demoAudioEngine, parseLrcLyrics } from '../../utils/demoAudio';
import { formatDuration } from '../../utils/format';

const SLEEP_OPTIONS: Array<{ value: SleepTimerOption; label: string }> = [
  { value: 0, label: 'Off' },
  { value: 5, label: '5 minutes' },
  { value: 15, label: '15 minutes' },
  { value: 30, label: '30 minutes' },
  { value: 45, label: '45 minutes' },
  { value: -1, label: 'End of current track' },
];

export function NowPlayingConsole() {
  const {
    player,
    musicTracks,
    eqState,
    updateEqState,
    applyEqPreset,
    playTrack,
    togglePlayPause,
    seekAudio,
    nextTrack,
    prevTrack,
    setVolume,
    toggleMute,
    toggleShuffle,
    cycleRepeat,
    reorderQueue,
    removeFromQueue,
    clearUpNextQueue,
    toggleLikeTrack,
    setConsoleOpen,
    setSleepTimer,
  } = useNas();

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeLyricRef = useRef<HTMLButtonElement | null>(null);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const [sleepMenuOpen, setSleepMenuOpen] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const track = useMemo(
    () => musicTracks.find((t) => t.id === player.currentTrackId) || null,
    [musicTracks, player.currentTrackId]
  );

  const queuedTracks = useMemo(
    () =>
      player.queueIds
        .map((id) => musicTracks.find((t) => t.id === id))
        .filter((t): t is NonNullable<typeof t> => Boolean(t)),
    [player.queueIds, musicTracks]
  );

  const parsedLyrics = useMemo(() => parseLrcLyrics(track?.lyrics), [track?.lyrics]);

  const activeLyricIndex = useMemo(() => {
    if (parsedLyrics.length === 0) return -1;
    let idx = -1;
    for (let i = 0; i < parsedLyrics.length; i++) {
      if (player.currentTime >= parsedLyrics[i].time - 0.15) idx = i;
      else break;
    }
    return idx;
  }, [parsedLyrics, player.currentTime]);

  // Escape to close console
  useEffect(() => {
    if (!player.isConsoleOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setConsoleOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [player.isConsoleOpen, setConsoleOpen]);

  // Sleep timer live countdown tick
  useEffect(() => {
    if (!player.isConsoleOpen || !player.sleepTimerEndsAt) return;
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [player.isConsoleOpen, player.sleepTimerEndsAt]);

  // Auto-scroll active lyric line into center view
  useEffect(() => {
    if (player.isConsoleOpen && player.consoleTab === 'lyrics' && activeLyricRef.current) {
      activeLyricRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeLyricIndex, player.isConsoleOpen, player.consoleTab]);

  // Live 60fps Web Audio Spectrum Visualizer
  useEffect(() => {
    if (!player.isConsoleOpen) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    const barCount = 40;
    const buffer = new Uint8Array(new ArrayBuffer(64));
    const smoothed = new Float32Array(barCount);

    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      const hasAudio = player.isPlaying && demoAudioEngine.getFrequencyData(buffer);
      const t = performance.now() * 0.003;
      const gap = 3;
      const barWidth = Math.max(2, (width - gap * (barCount - 1)) / barCount);

      for (let i = 0; i < barCount; i++) {
        let targetVal = 0.05;
        if (player.isPlaying) {
          const binIdx = Math.min(buffer.length - 1, Math.floor((i / barCount) * 44));
          const raw = hasAudio ? buffer[binIdx] / 255 : 0;
          // Blend live FFT with gentle harmonic floor when synth chord decays between bars
          const harmonicFloor = 0.14 + Math.abs(Math.sin(t + i * 0.34)) * 0.22;
          targetVal = Math.max(raw, harmonicFloor * 0.65);
        }
        smoothed[i] = smoothed[i] * 0.78 + targetVal * 0.22;

        const barH = Math.max(3, smoothed[i] * (height - 6));
        const x = i * (barWidth + gap);
        const y = height - barH;

        ctx.fillStyle = i < barCount * 0.65 ? 'rgba(244, 63, 94, 0.85)' : 'rgba(244, 244, 245, 0.55)';
        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barH, 2);
        ctx.fill();
      }
      ctx.restore();

      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(rafId);
  }, [player.isConsoleOpen, player.isPlaying]);

  if (!player.isConsoleOpen || !track) return null;

  const sleepRemainingSec = player.sleepTimerEndsAt
    ? Math.max(0, Math.ceil((player.sleepTimerEndsAt - nowTick) / 1000))
    : null;

  const audioSpecText = [
    track.codec || 'FLAC',
    track.bitDepth && track.sampleRateKhz ? `${track.bitDepth}-bit / ${track.sampleRateKhz} kHz` : null,
    track.bitrateKbps ? `${track.bitrateKbps} kbps` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#000000] text-[#F4F4F5]">
      {/* Subtle monochrome studio radial atmosphere (no gold) */}
      <div
        className="pointer-events-none absolute inset-0 opacity-30"
        style={{
          background:
            'radial-gradient(circle at 22% 28%, rgba(244,63,94,0.22) 0%, rgba(15,15,20,0.4) 45%, rgba(0,0,0,1) 82%)',
        }}
      />

      {/* Top Console Chrome */}
      <header className="relative z-10 flex shrink-0 items-center justify-between border-b border-[#18181E] px-6 py-3.5">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setConsoleOpen(false)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#24242C] bg-[#0D0D10] px-2.5 py-1.5 text-xs font-medium text-[#E4E4E7] hover:bg-[#18181E]"
          >
            <ChevronDown className="h-4 w-4" />
            Minimize
          </button>
          <div className="hidden sm:block">
            <p className="font-mono-tabular text-[11px] text-[#A1A1AA]">
              Now Playing {player.activePlaylistName ? `· ${player.activePlaylistName}` : '· Studio Library'}
            </p>
            <p className="font-mono-tabular text-[11px] text-[#71717A]">{audioSpecText}</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Sleep Timer Trigger */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setSleepMenuOpen((o) => !o)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono-tabular text-xs font-medium transition-colors ${
                player.sleepTimerMinutes !== 0
                  ? 'border-[#F43F5E]/60 bg-[#F43F5E]/15 text-[#FB7185]'
                  : 'border-[#24242C] bg-[#0D0D10] text-[#A1A1AA] hover:text-[#F4F4F5]'
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              {player.sleepTimerMinutes === -1
                ? 'End of Track'
                : sleepRemainingSec !== null
                  ? formatDuration(sleepRemainingSec)
                  : 'Sleep Timer'}
            </button>
            {sleepMenuOpen && (
              <div className="absolute right-0 top-10 z-30 w-48 rounded-xl border border-[#24242C] bg-[#0D0D10] p-1.5 shadow-2xl">
                <p className="px-2.5 py-1 text-[11px] font-medium text-[#71717A]">
                  Sleep timer
                </p>
                {SLEEP_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      setSleepTimer(opt.value);
                      setSleepMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs ${
                      player.sleepTimerMinutes === opt.value
                        ? 'bg-[#F43F5E] font-medium text-white'
                        : 'text-[#E4E4E7] hover:bg-[#18181E]'
                    }`}
                  >
                    <span>{opt.label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setConsoleOpen(false)}
            aria-label="Close Now Playing console"
            className="rounded-lg border border-[#24242C] bg-[#0D0D10] p-1.5 text-[#A1A1AA] hover:bg-[#18181E] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main Split Stage */}
      <div className="relative z-10 mx-auto grid min-h-0 w-full max-w-[1380px] flex-1 grid-cols-1 gap-8 overflow-y-auto px-6 py-6 lg:grid-cols-12 lg:overflow-hidden">
        {/* Left: Artwork + Spectrum Visualizer + Transport */}
        <section className="flex flex-col items-center justify-center lg:col-span-5 lg:pr-4">
          <div
            className="relative aspect-square w-full max-w-[340px] overflow-hidden rounded-2xl border border-white/10 shadow-2xl"
            style={{ background: `linear-gradient(135deg, ${track.accentSeed} 0%, #09090B 100%)` }}
          >
            {track.artworkUrl ? (
              <img
                src={track.artworkUrl}
                alt={track.title}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center p-6 text-center">
                <Disc3 className="h-16 w-16 text-white/60" />
                <p className="mt-3 font-display text-lg font-semibold text-white/90">{track.title}</p>
              </div>
            )}
          </div>

          {/* Track Meta + Heart */}
          <div className="mt-5 flex w-full max-w-[380px] items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="truncate font-display text-xl font-bold tracking-tight text-white">
                {track.title}
              </h1>
              <p className="mt-0.5 truncate text-sm text-[#A1A1AA]">
                {track.artist} · {track.album}
              </p>
              <p className="mt-1 font-mono-tabular text-[11px] text-[#71717A]">{audioSpecText}</p>
            </div>
            <button
              type="button"
              onClick={() => toggleLikeTrack(track.id)}
              aria-label={track.isLiked ? 'Remove from Liked Songs' : 'Add to Liked Songs'}
              className={`mt-1 rounded-full p-2 transition-colors ${
                track.isLiked
                  ? 'bg-[#F43F5E]/15 text-[#FB7185]'
                  : 'text-[#71717A] hover:bg-[#141418] hover:text-white'
              }`}
            >
              <Heart className={`h-5 w-5 ${track.isLiked ? 'fill-current' : ''}`} />
            </button>
          </div>

          {/* Live Web Audio Spectrum Visualizer */}
          <div className="mt-4 w-full max-w-[380px] rounded-xl border border-[#1C1C22] bg-[#08080A] px-3 py-2">
            <canvas ref={canvasRef} className="h-12 w-full" />
          </div>

          {/* Scrubber */}
          <div className="mt-4 w-full max-w-[380px]">
            <input
              type="range"
              min={0}
              max={Math.max(1, player.duration)}
              value={player.currentTime}
              onChange={(e) => seekAudio(Number(e.target.value))}
              aria-label="Seek track"
              className="h-1.5 w-full cursor-pointer accent-[#F43F5E]"
            />
            <div className="mt-1 flex items-center justify-between font-mono-tabular text-[11px] text-[#A1A1AA]">
              <span>{formatDuration(player.currentTime)}</span>
              <span>-{formatDuration(Math.max(0, player.duration - player.currentTime))}</span>
            </div>
          </div>

          {/* Transport Controls */}
          <div className="mt-3 flex items-center gap-4">
            <button
              type="button"
              onClick={toggleShuffle}
              aria-label="Toggle shuffle"
              className={`rounded-full p-2 transition-colors ${
                player.shuffle ? 'bg-[#F43F5E]/15 text-[#FB7185]' : 'text-[#A1A1AA] hover:text-white'
              }`}
            >
              <Shuffle className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={prevTrack}
              aria-label="Previous track"
              className="rounded-full p-2 text-[#E4E4E7] hover:bg-[#141418]"
            >
              <SkipBack className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={togglePlayPause}
              aria-label={player.isPlaying ? 'Pause' : 'Play'}
              className="flex h-12 w-12 items-center justify-center rounded-full bg-[#F43F5E] text-white shadow-lg transition-transform hover:scale-105 hover:bg-[#E11D48]"
            >
              {player.isPlaying ? <Pause className="h-5 w-5" /> : <Play className="ml-0.5 h-5 w-5 fill-current" />}
            </button>
            <button
              type="button"
              onClick={nextTrack}
              aria-label="Next track"
              className="rounded-full p-2 text-[#E4E4E7] hover:bg-[#141418]"
            >
              <SkipForward className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={cycleRepeat}
              aria-label={`Repeat ${player.repeat}`}
              className={`rounded-full p-2 transition-colors ${
                player.repeat !== 'off' ? 'bg-[#F43F5E]/15 text-[#FB7185]' : 'text-[#A1A1AA] hover:text-white'
              }`}
            >
              {player.repeat === 'one' ? <Repeat1 className="h-4 w-4" /> : <Repeat className="h-4 w-4" />}
            </button>
          </div>

          {/* Volume */}
          <div className="mt-4 flex w-full max-w-[260px] items-center gap-2.5">
            <button
              type="button"
              onClick={toggleMute}
              className="text-[#A1A1AA] hover:text-white"
              aria-label={player.isMuted ? 'Unmute' : 'Mute'}
            >
              {player.isMuted || player.volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={player.isMuted ? 0 : player.volume}
              onChange={(e) => setVolume(Number(e.target.value))}
              aria-label="Console volume"
              className="h-1 flex-1 cursor-pointer accent-[#F43F5E]"
            />
            <span className="w-8 text-right font-mono-tabular text-[11px] text-[#71717A]">
              {Math.round((player.isMuted ? 0 : player.volume) * 100)}%
            </span>
          </div>
        </section>

        {/* Right: Switchable Studio Tabs (Up Next, Synced Lyrics, 10-Band EQ) */}
        <section className="flex min-h-[380px] flex-col overflow-hidden rounded-2xl border border-[#1C1C22] bg-[#08080A] lg:col-span-7">
          <div className="flex shrink-0 items-center justify-between border-b border-[#18181E] px-4 py-2.5">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setConsoleOpen(true, 'queue')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  player.consoleTab === 'queue'
                    ? 'bg-[#F43F5E] text-white'
                    : 'text-[#A1A1AA] hover:bg-[#141418] hover:text-white'
                }`}
              >
                <ListMusic className="h-3.5 w-3.5" />
                Up Next ({queuedTracks.length})
              </button>
              <button
                type="button"
                onClick={() => setConsoleOpen(true, 'lyrics')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  player.consoleTab === 'lyrics'
                    ? 'bg-[#F43F5E] text-white'
                    : 'text-[#A1A1AA] hover:bg-[#141418] hover:text-white'
                }`}
              >
                <Mic className="h-3.5 w-3.5" />
                Lyrics
              </button>
              <button
                type="button"
                onClick={() => setConsoleOpen(true, 'eq')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  player.consoleTab === 'eq'
                    ? 'bg-[#F43F5E] text-white'
                    : 'text-[#A1A1AA] hover:bg-[#141418] hover:text-white'
                }`}
              >
                <Sliders className="h-3.5 w-3.5" />
                10-Band EQ
              </button>
            </div>

            {player.consoleTab === 'queue' && queuedTracks.length > 1 && (
              <button
                type="button"
                onClick={clearUpNextQueue}
                className="text-xs text-[#A1A1AA] hover:text-[#FB7185]"
              >
                Clear Up Next
              </button>
            )}
          </div>

          {/* TAB 1: UP NEXT QUEUE */}
          {player.consoleTab === 'queue' && (
            <div className="flex-1 divide-y divide-[#141418] overflow-y-auto">
              {queuedTracks.map((qTrack, idx) => {
                const isCurrent = qTrack.id === player.currentTrackId;
                const isOver = dragOverIdx === idx && dragIdx !== idx;
                return (
                  <div
                    key={`${qTrack.id}-${idx}`}
                    draggable
                    onDragStart={() => setDragIdx(idx)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOverIdx(idx);
                    }}
                    onDragLeave={() => setDragOverIdx((prev) => (prev === idx ? null : prev))}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (dragIdx !== null && dragIdx !== idx) reorderQueue(dragIdx, idx);
                      setDragIdx(null);
                      setDragOverIdx(null);
                    }}
                    onDragEnd={() => {
                      setDragIdx(null);
                      setDragOverIdx(null);
                    }}
                    className={`group flex items-center gap-3 px-4 py-2.5 text-xs transition-colors ${
                      isOver
                        ? 'bg-[#F43F5E]/20 ring-1 ring-inset ring-[#F43F5E]'
                        : isCurrent
                          ? 'bg-[#F43F5E]/12'
                          : 'hover:bg-[#111115]'
                    }`}
                  >
                    <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-[#52525B]" />
                    <button
                      type="button"
                      onClick={() => playTrack(qTrack.id, player.queueIds, player.activePlaylistName)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <div
                        className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/10"
                        style={{ backgroundColor: qTrack.accentSeed }}
                      >
                        {qTrack.artworkUrl ? (
                          <img
                            src={qTrack.artworkUrl}
                            alt={qTrack.title}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <Disc3 className="h-4 w-4 text-white/75" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className={`truncate font-display font-semibold ${isCurrent ? 'text-[#FB7185]' : 'text-white'}`}>
                          {qTrack.title}
                        </p>
                        <p className="truncate text-[11px] text-[#A1A1AA]">
                          {qTrack.artist} · {qTrack.album}
                        </p>
                      </div>
                    </button>
                    <span className="hidden font-mono-tabular text-[10px] text-[#71717A] sm:inline">
                      {qTrack.codec || 'FLAC'}
                    </span>
                    <span className="font-mono-tabular text-[11px] text-[#A1A1AA]">
                      {formatDuration(qTrack.duration)}
                    </span>
                    {!isCurrent && (
                      <button
                        type="button"
                        onClick={() => removeFromQueue(qTrack.id)}
                        aria-label={`Remove ${qTrack.title} from queue`}
                        className="rounded p-1 text-[#71717A] opacity-0 hover:bg-[#24242C] hover:text-white group-hover:opacity-100"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* TAB 2: SYNCHRONIZED LYRICS (.LRC) */}
          {player.consoleTab === 'lyrics' && (
            <div className="flex-1 overflow-y-auto px-6 py-8">
              {parsedLyrics.length > 0 ? (
                <div className="mx-auto max-w-lg space-y-5">
                  <p className="font-mono-tabular text-[11px] text-[#71717A]">
                    Synchronized .LRC · Click any line to seek playback
                  </p>
                  {parsedLyrics.map((line, idx) => {
                    const isActive = idx === activeLyricIndex;
                    const isPast = activeLyricIndex !== -1 && idx < activeLyricIndex;
                    return (
                      <button
                        key={`${line.time}-${idx}`}
                        ref={isActive ? activeLyricRef : undefined}
                        type="button"
                        onClick={() => seekAudio(line.time)}
                        className={`block w-full text-left font-display transition-all ${
                          isActive
                            ? 'scale-[1.01] text-xl font-bold text-white'
                            : isPast
                              ? 'text-base font-medium text-[#71717A] hover:text-[#D4D4D8]'
                              : 'text-base font-medium text-[#A1A1AA] hover:text-white'
                        }`}
                      >
                        <span className="mr-3 font-mono-tabular text-[11px] font-normal text-[#52525B]">
                          {formatDuration(line.time)}
                        </span>
                        {line.text}
                      </button>
                    );
                  })}
                </div>
              ) : track.lyrics?.trim() ? (
                <div className="mx-auto max-w-lg whitespace-pre-wrap font-display text-base leading-relaxed text-[#E4E4E7]">
                  {track.lyrics}
                </div>
              ) : (
                <div className="flex h-full flex-col items-center justify-center py-12 text-center">
                  <Mic className="h-8 w-8 text-[#52525B]" />
                  <p className="mt-3 font-display text-sm font-semibold text-white">No lyrics attached yet</p>
                  <p className="mt-1 max-w-xs text-xs text-[#A1A1AA]">
                    Open this track in Music Studio’s Track Details drawer to paste or import a synchronized .lrc file.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: 10-BAND WEB AUDIO EQUALIZER & CROSSFADE */}
          {player.consoleTab === 'eq' && (
            <div className="flex flex-1 flex-col justify-between gap-5 overflow-y-auto p-5">
              {/* Top Controls: Toggle + Presets */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-white">
                  <input
                    type="checkbox"
                    checked={eqState.enabled}
                    onChange={(e) => updateEqState({ enabled: e.target.checked })}
                    className="h-4 w-4 accent-[#F43F5E]"
                  />
                  Enable 10-Band Web Audio EQ
                </label>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(Object.keys(EQ_PRESETS) as Array<Exclude<EqPresetId, 'custom'>>).map((presetKey) => (
                    <button
                      key={presetKey}
                      type="button"
                      onClick={() => applyEqPreset(presetKey)}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                        eqState.preset === presetKey
                          ? 'border-[#F43F5E] bg-[#F43F5E] text-white'
                          : 'border-[#24242C] bg-[#0D0D10] text-[#A1A1AA] hover:text-white'
                      }`}
                    >
                      {EQ_PRESETS[presetKey].label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => applyEqPreset('flat')}
                    title="Reset EQ to Flat"
                    className="inline-flex items-center gap-1 rounded-lg border border-[#24242C] bg-[#0D0D10] px-2 py-1 text-xs text-[#A1A1AA] hover:text-white"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset
                  </button>
                </div>
              </div>

              {/* Preamp + 10 Frequency Bands */}
              <div className="grid grid-cols-11 gap-2 rounded-xl border border-[#1C1C22] bg-[#040405] px-3 py-4">
                {/* Preamp Column */}
                <div className="flex flex-col items-center justify-between border-r border-[#1C1C22] pr-2">
                  <span className="font-mono-tabular text-[10px] font-semibold text-[#FB7185]">
                    {eqState.preampDb > 0 ? `+${eqState.preampDb}` : eqState.preampDb}
                  </span>
                  <div className="flex h-36 items-center justify-center">
                    <input
                      type="range"
                      min={-12}
                      max={12}
                      step={0.5}
                      value={eqState.preampDb}
                      disabled={!eqState.enabled}
                      onChange={(e) =>
                        updateEqState({ preampDb: Number(e.target.value), preset: 'custom' })
                      }
                      aria-label="Preamp dB"
                      className="h-1.5 w-32 -rotate-90 cursor-pointer accent-[#F43F5E] disabled:opacity-40"
                    />
                  </div>
                  <span className="font-mono-tabular text-[10px] font-semibold text-[#A1A1AA]">PRE</span>
                </div>

                {/* 10 Frequency Sliders */}
                {EQ_FREQ_LABELS.map((label, bandIdx) => {
                  const val = eqState.bands[bandIdx] ?? 0;
                  return (
                    <div key={label} className="flex flex-col items-center justify-between">
                      <span className="font-mono-tabular text-[10px] text-[#A1A1AA]">
                        {val > 0 ? `+${val}` : val}
                      </span>
                      <div className="flex h-36 items-center justify-center">
                        <input
                          type="range"
                          min={-12}
                          max={12}
                          step={0.5}
                          value={val}
                          disabled={!eqState.enabled}
                          onChange={(e) => {
                            const nextBands = [...eqState.bands];
                            nextBands[bandIdx] = Number(e.target.value);
                            updateEqState({ bands: nextBands, preset: 'custom' });
                          }}
                          aria-label={`${label} Hz gain`}
                          className="h-1.5 w-32 -rotate-90 cursor-pointer accent-[#F43F5E] disabled:opacity-40"
                        />
                      </div>
                      <span className="font-mono-tabular text-[10px] text-[#71717A]">{label}</span>
                    </div>
                  );
                })}
              </div>

              {/* Crossfade Control */}
              <div className="rounded-xl border border-[#1C1C22] bg-[#0D0D10] p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="font-display text-xs font-semibold text-white">Smooth Track Crossfade</p>
                    <p className="text-[11px] text-[#71717A]">
                      Ramps Web Audio gain smoothly when transitioning between queued tracks.
                    </p>
                  </div>
                  <span className="font-mono-tabular text-xs font-semibold text-[#FB7185]">
                    {eqState.crossfadeSeconds === 0 ? 'Off' : `${eqState.crossfadeSeconds}s`}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={12}
                  step={1}
                  value={eqState.crossfadeSeconds}
                  onChange={(e) => updateEqState({ crossfadeSeconds: Number(e.target.value) })}
                  aria-label="Crossfade duration seconds"
                  className="mt-3 h-1.5 w-full cursor-pointer accent-[#F43F5E]"
                />
                <div className="mt-1 flex justify-between font-mono-tabular text-[10px] text-[#71717A]">
                  <span>0s (Gapless)</span>
                  <span>6s</span>
                  <span>12s</span>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
