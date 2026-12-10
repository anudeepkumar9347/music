import React, { useState } from 'react';
import {
  Clock,
  Disc3,
  GripVertical,
  Heart,
  ListMusic,
  Maximize2,
  Mic,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useNas } from '../../context/NasContext';
import { formatDuration } from '../../utils/format';
import { NowPlayingConsole } from './NowPlayingConsole';

export function AudioPlayerBar() {
  const {
    player,
    eqState,
    musicTracks,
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
    toggleLikeTrack,
    setConsoleOpen,
    stopPlayer,
  } = useNas();

  const [imgErr, setImgErr] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

  const track = musicTracks.find((t) => t.id === player.currentTrackId);
  if (!track) return null;

  const queuedTracks = player.queueIds
    .map((id) => musicTracks.find((t) => t.id === id))
    .filter((t): t is NonNullable<typeof t> => Boolean(t));

  const qualityLabel = [
    track.codec || 'FLAC',
    track.bitDepth && track.sampleRateKhz ? `${track.bitDepth}b/${track.sampleRateKhz}k` : null,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <>
      <NowPlayingConsole />

      <div className="relative shrink-0 border-t border-[#E4E4E7] bg-white/95 px-4 py-2.5 backdrop-blur-md dark:border-[#202026] dark:bg-[#08080A]/95">
        {/* Compact Up Next Queue Popover */}
        {queueOpen && (
          <div className="absolute bottom-full right-4 mb-2 flex max-h-[60vh] w-80 flex-col overflow-hidden rounded-xl border border-[#E4E4E7] bg-white shadow-2xl dark:border-[#24242C] dark:bg-[#0D0D10] sm:w-96">
            <div className="flex items-center justify-between border-b border-[#E4E4E7] bg-[#FAFAFA] px-4 py-2.5 dark:border-[#202026] dark:bg-[#08080A]">
              <div>
                <p className="font-display text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                  Up Next Queue
                </p>
                <p className="font-mono-tabular text-[11px] text-[#71717A]">
                  {queuedTracks.length} {queuedTracks.length === 1 ? 'track' : 'tracks'}
                </p>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setQueueOpen(false);
                    setConsoleOpen(true, 'queue');
                  }}
                  title="Expand Full Console"
                  className="rounded p-1 text-[#71717A] hover:bg-[#EAEAEA] hover:text-[#18181B] dark:hover:bg-[#18181E] dark:hover:text-[#F4F4F5]"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setQueueOpen(false)}
                  aria-label="Close queue"
                  className="rounded p-1 text-[#71717A] hover:bg-[#EAEAEA] hover:text-[#18181B] dark:hover:bg-[#18181E] dark:hover:text-[#F4F4F5]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="flex-1 divide-y divide-[#EFEFEF] overflow-y-auto dark:divide-[#18181E]">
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
                    className={`group flex items-center gap-2.5 px-3 py-2 text-xs transition-colors ${
                      isOver
                        ? 'bg-[#E11D48]/12 ring-1 ring-inset ring-[#E11D48]'
                        : isCurrent
                          ? 'bg-[#E11D48]/8 dark:bg-[#F43F5E]/12'
                          : 'hover:bg-[#FAFAFA] dark:hover:bg-[#141418]'
                    }`}
                  >
                    <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-[#A1A1AA] active:cursor-grabbing dark:text-[#52525B]" />
                    <button
                      type="button"
                      onClick={() => playTrack(qTrack.id, player.queueIds, player.activePlaylistName)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <div
                        className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded border border-black/10 dark:border-white/10"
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
                          <Disc3 className="h-3.5 w-3.5 text-white/80" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p
                          className={`truncate font-medium ${
                            isCurrent ? 'text-[#E11D48] dark:text-[#FB7185]' : 'text-[#18181B] dark:text-[#F4F4F5]'
                          }`}
                        >
                          {qTrack.title}
                        </p>
                        <p className="truncate text-[11px] text-[#71717A]">{qTrack.artist}</p>
                      </div>
                    </button>
                    <span className="font-mono-tabular text-[10px] text-[#71717A]">
                      {formatDuration(qTrack.duration)}
                    </span>
                    {!isCurrent && (
                      <button
                        type="button"
                        onClick={() => removeFromQueue(qTrack.id)}
                        title="Remove from queue"
                        className="rounded p-1 text-[#A1A1AA] opacity-0 hover:bg-[#FEE2E2] hover:text-[#DC2626] group-hover:opacity-100 dark:hover:bg-[#DC2626]/20"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4">
          {/* Left: Track Artwork & Info (opens Full Now Playing Console) + Heart */}
          <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:max-w-xs">
            <button
              type="button"
              onClick={() => setConsoleOpen(true, 'lyrics')}
              title="Open Full-Screen Now Playing Console"
              className="group flex min-w-0 flex-1 items-center gap-3 text-left"
            >
              <div
                className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[#E4E4E7] dark:border-[#202026]"
                style={{ backgroundColor: track.accentSeed }}
              >
                {track.artworkUrl && !imgErr ? (
                  <img
                    src={track.artworkUrl}
                    alt={track.album}
                    referrerPolicy="no-referrer"
                    onError={() => setImgErr(true)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <Disc3 className="h-5 w-5 text-white/80" />
                )}
                <div className="absolute inset-0 flex items-center justify-center bg-black/50 opacity-0 transition-opacity group-hover:opacity-100">
                  <Maximize2 className="h-3.5 w-3.5 text-white" />
                </div>
              </div>
              <div className="min-w-0">
                <p className="truncate font-display text-xs font-semibold text-[#18181B] group-hover:text-[#E11D48] dark:text-[#F4F4F5] dark:group-hover:text-[#FB7185]">
                  {track.title}
                </p>
                <p className="truncate text-[11px] text-[#71717A] dark:text-[#A1A1AA]">
                  {track.artist} · {qualityLabel}
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => toggleLikeTrack(track.id)}
              aria-label={track.isLiked ? 'Unlike track' : 'Like track'}
              className={`shrink-0 rounded-full p-1.5 transition-colors ${
                track.isLiked
                  ? 'text-[#E11D48] dark:text-[#FB7185]'
                  : 'text-[#71717A] hover:bg-[#F4F4F5] hover:text-[#18181B] dark:hover:bg-[#141418] dark:hover:text-[#F4F4F5]'
              }`}
            >
              <Heart className={`h-4 w-4 ${track.isLiked ? 'fill-current' : ''}`} />
            </button>
          </div>

          {/* Center Transport + Shuffle / Repeat + Scrubber */}
          <div className="flex w-full flex-col items-center gap-1 sm:w-auto sm:flex-1 sm:max-w-md">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={toggleShuffle}
                title={player.shuffle ? 'Shuffle On' : 'Shuffle Off'}
                aria-label="Toggle shuffle"
                className={`rounded-full p-1.5 transition-colors ${
                  player.shuffle
                    ? 'bg-[#E11D48]/12 text-[#E11D48] dark:bg-[#F43F5E]/15 dark:text-[#FB7185]'
                    : 'text-[#71717A] hover:bg-[#F4F4F5] hover:text-[#18181B] dark:hover:bg-[#141418] dark:hover:text-[#F4F4F5]'
                }`}
              >
                <Shuffle className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                onClick={prevTrack}
                aria-label="Previous track"
                className="rounded-full p-1.5 text-[#52525B] hover:bg-[#F4F4F5] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:bg-[#141418] dark:hover:text-[#F4F4F5]"
              >
                <SkipBack className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={togglePlayPause}
                aria-label={player.isPlaying ? 'Pause' : 'Play'}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[#E11D48] text-white transition-transform hover:scale-105 hover:bg-[#BE123C] dark:bg-[#F43F5E]"
              >
                {player.isPlaying ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
              </button>

              <button
                type="button"
                onClick={nextTrack}
                aria-label="Next track"
                className="rounded-full p-1.5 text-[#52525B] hover:bg-[#F4F4F5] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:bg-[#141418] dark:hover:text-[#F4F4F5]"
              >
                <SkipForward className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={cycleRepeat}
                title={`Repeat: ${player.repeat}`}
                aria-label={`Repeat mode ${player.repeat}`}
                className={`rounded-full p-1.5 transition-colors ${
                  player.repeat !== 'off'
                    ? 'bg-[#E11D48]/12 text-[#E11D48] dark:bg-[#F43F5E]/15 dark:text-[#FB7185]'
                    : 'text-[#71717A] hover:bg-[#F4F4F5] hover:text-[#18181B] dark:hover:bg-[#141418] dark:hover:text-[#F4F4F5]'
                }`}
              >
                {player.repeat === 'one' ? <Repeat1 className="h-3.5 w-3.5" /> : <Repeat className="h-3.5 w-3.5" />}
              </button>
            </div>

            <div className="flex w-full items-center gap-2">
              <span className="w-9 text-right font-mono-tabular text-[10px] text-[#71717A]">
                {formatDuration(player.currentTime)}
              </span>
              <input
                type="range"
                min={0}
                max={Math.max(1, player.duration)}
                value={player.currentTime}
                onChange={(e) => seekAudio(Number(e.target.value))}
                aria-label="Seek audio position"
                className="h-1 flex-1 cursor-pointer accent-[#E11D48] dark:accent-[#F43F5E]"
              />
              <span className="w-9 font-mono-tabular text-[10px] text-[#71717A]">
                {formatDuration(player.duration)}
              </span>
            </div>
          </div>

          {/* Right: Lyrics, 10-Band EQ, Sleep Indicator, Queue, Volume, Expand & Dismiss */}
          <div className="hidden items-center gap-1.5 sm:flex">
            {player.sleepTimerMinutes !== 0 && (
              <button
                type="button"
                onClick={() => setConsoleOpen(true, 'queue')}
                title="Sleep Timer Active"
                className="inline-flex items-center gap-1 rounded-lg border border-[#E11D48]/40 bg-[#E11D48]/10 px-2 py-1 font-mono-tabular text-[11px] font-medium text-[#E11D48] dark:text-[#FB7185]"
              >
                <Clock className="h-3 w-3" />
                {player.sleepTimerMinutes === -1 ? 'Track' : `${player.sleepTimerMinutes}m`}
              </button>
            )}

            <button
              type="button"
              onClick={() => setConsoleOpen(true, 'lyrics')}
              title="Synchronized Lyrics"
              className="rounded-lg border border-[#E4E4E7] p-1.5 text-[#52525B] hover:bg-[#F4F4F5] hover:text-[#18181B] dark:border-[#202026] dark:text-[#A1A1AA] dark:hover:bg-[#141418] dark:hover:text-[#F4F4F5]"
            >
              <Mic className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setConsoleOpen(true, 'eq')}
              title="10-Band Equalizer & Crossfade"
              className={`rounded-lg border p-1.5 transition-colors ${
                eqState.enabled && eqState.preset !== 'flat'
                  ? 'border-[#E11D48] bg-[#E11D48]/12 text-[#E11D48] dark:border-[#F43F5E] dark:text-[#FB7185]'
                  : 'border-[#E4E4E7] text-[#52525B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:text-[#A1A1AA] dark:hover:bg-[#141418]'
              }`}
            >
              <Sliders className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setQueueOpen((o) => !o)}
              title="Up Next Queue"
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-mono-tabular text-[11px] font-medium transition-colors ${
                queueOpen
                  ? 'border-[#E11D48] bg-[#E11D48]/12 text-[#E11D48] dark:border-[#F43F5E] dark:text-[#FB7185]'
                  : 'border-[#E4E4E7] text-[#52525B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:text-[#A1A1AA] dark:hover:bg-[#141418]'
              }`}
            >
              <ListMusic className="h-3.5 w-3.5" />
              {queuedTracks.length}
            </button>

            <button
              type="button"
              onClick={toggleMute}
              aria-label={player.isMuted ? 'Unmute' : 'Mute'}
              className="rounded p-1 text-[#71717A] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]"
            >
              {player.isMuted || player.volume === 0 ? (
                <VolumeX className="h-4 w-4" />
              ) : (
                <Volume2 className="h-4 w-4" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={player.isMuted ? 0 : player.volume}
              onChange={(e) => setVolume(Number(e.target.value))}
              aria-label="Volume"
              className="h-1 w-20 cursor-pointer accent-[#E11D48] dark:accent-[#F43F5E]"
            />

            <button
              type="button"
              onClick={() => setConsoleOpen(true, 'queue')}
              title="Full-Screen Now Playing Console"
              className="rounded p-1 text-[#71717A] hover:bg-[#F4F4F5] hover:text-[#18181B] dark:hover:bg-[#141418] dark:hover:text-[#F4F4F5]"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={stopPlayer}
              aria-label="Close player"
              className="rounded p-1 text-[#71717A] hover:bg-[#F4F4F5] hover:text-[#18181B] dark:hover:bg-[#141418] dark:hover:text-[#F4F4F5]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
