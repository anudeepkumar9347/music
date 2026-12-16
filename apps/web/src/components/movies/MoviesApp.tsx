import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Clock,
  Film,
  FolderInput,
  ImagePlus,
  Layers,
  LoaderCircle,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Tv,
  Upload,
  X,
} from 'lucide-react';
import { useNas } from '../../context/NasContext';
import { computeFileSha256, DuplicateCheckResult, formatNasError, liveNasApi } from '../../services/nasApiClient';
import { MediaUploadProgress, MovieItem, MovieMediaType, TvEpisode } from '../../types/nas';
import { formatBytes, formatDuration } from '../../utils/format';
import { extractVideoThumbnail } from '../../utils/mediaInspect';
import { DuplicateWarningBanner, MediaUploadStatus } from '../shell/MediaUploadStatus';
import { CinemaPlayerModal } from './CinemaPlayerModal';

interface PendingMovieDraft {
  id: string;
  file: File;
  fileName: string;
  size: number;
  videoUrl?: string;
  duration: number;
  title: string;
  mediaType: MovieMediaType;
  language: string;
  genre: string;
  releaseDate: string;
  synopsis: string;
  folderPath: string;
  posterUrl?: string;
  resolution: string;
  seasons?: number;
  metadataProvider?: string;
  externalId?: string;
  checksum?: string;
  duplicateMatch?: DuplicateCheckResult | null;
  allowDuplicate?: boolean;
}

interface MovieCatalogMatch {
  title: string;
  mediaType: MovieMediaType;
  language: string;
  genre: string;
  releaseDate: string;
  synopsis: string;
  posterUrl?: string;
  resolution?: string;
  seasons?: number;
  metadataProvider?: string;
  externalId?: string;
  duplicateMatch?: DuplicateCheckResult | null;
}

function PosterArt({
  item,
  className = '',
}: {
  item: { title: string; mediaType: MovieMediaType; posterUrl?: string; accentSeed?: string; releaseDate: string };
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  return (
    <div
      className={`relative overflow-hidden border border-black/10 dark:border-white/10 ${className}`}
      style={{
        background: `linear-gradient(160deg, ${item.accentSeed || '#27272A'} 0%, #050506 100%)`,
      }}
    >
      {item.posterUrl && !failed ? (
        <img
          src={item.posterUrl}
          alt={item.title}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full w-full flex-col justify-between p-4 text-white">
          <div className="flex items-center justify-between font-mono-tabular text-[11px] text-white/65">
            <span>{item.mediaType === 'tv' ? 'Series' : 'Film'}</span>
            <span>{item.releaseDate.slice(0, 4)}</span>
          </div>
          <div>
            <Clapperboard className="mb-2 h-6 w-6 text-white/75" />
            <p className="font-display text-base font-semibold leading-snug text-white">{item.title}</p>
          </div>
        </div>
      )}
    </div>
  );
}

export function MoviesApp() {
  const {
    connection,
    movies,
    addMovies,
    updateMovie,
    deleteMovie,
    updateWatchProgress,
    toggleWatched,
    toggleWatchlist,
    movieCollections,
    deleteMovieCollection,
    toggleMovieInCollection,
    refreshLibrary,
    isLoading,
    pushToast,
    jumpTarget,
    clearJumpTarget,
  } = useNas();

  const [typeFilter, setTypeFilter] = useState<'all' | MovieMediaType | 'watchlist'>('all');
  const [activeCollectionId, setActiveCollectionId] = useState<string | null>(null);
  const [languageFilter, setLanguageFilter] = useState('all');
  const [genreFilter, setGenreFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'recent' | 'name' | 'size'>('recent');

  // Full inline Detail View state
  const [detailMovieId, setDetailMovieId] = useState<string | null>(null);
  const [detailDraft, setDetailDraft] = useState<MovieItem | null>(null);
  const [detailDirty, setDetailDirty] = useState(false);
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [seasonExpanded, setSeasonExpanded] = useState(true);

  const [streamTarget, setStreamTarget] = useState<{ movie: MovieItem; episode?: TvEpisode } | null>(null);
  const [uploadDrafts, setUploadDrafts] = useState<PendingMovieDraft[] | null>(null);
  const [activeDraftIdx, setActiveDraftIdx] = useState(0);
  const [catalogMatches, setCatalogMatches] = useState<MovieCatalogMatch[]>([]);
  const [isLookingUp, setIsLookingUp] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<MediaUploadProgress | null>(null);
  const [uploadError, setUploadError] = useState<{ code: string; message: string } | null>(null);

  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const posterInputRef = useRef<HTMLInputElement | null>(null);
  const detailPosterInputRef = useRef<HTMLInputElement | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);

  const liveDetailMovie = useMemo(
    () => (detailMovieId ? movies.find((m) => m.id === detailMovieId) || null : null),
    [detailMovieId, movies]
  );

  useEffect(() => {
    if (liveDetailMovie) {
      setDetailDraft({ ...liveDetailMovie });
      setDetailDirty(false);
      const firstSeason = liveDetailMovie.episodes?.[0]?.season || 1;
      setSelectedSeason(firstSeason);
      setSeasonExpanded(true);
    } else {
      setDetailDraft(null);
      setDetailDirty(false);
    }
  }, [liveDetailMovie]);

  // Command Palette jump target
  useEffect(() => {
    if (jumpTarget?.kind !== 'movie') return;
    const found = movies.find((m) => m.id === jumpTarget.movieId);
    if (found) setDetailMovieId(found.id);
    clearJumpTarget();
  }, [jumpTarget, movies, clearJumpTarget]);

  const languages = useMemo(
    () => Array.from(new Set(movies.map((m) => m.language).filter(Boolean))).sort(),
    [movies]
  );
  const genres = useMemo(
    () => Array.from(new Set(movies.map((m) => m.genre).filter(Boolean))).sort(),
    [movies]
  );

  // Continue Watching shelf items (both Movies and in-progress TV Episodes)
  const continueWatchingItems = useMemo(() => {
    const items: Array<{
      key: string;
      movie: MovieItem;
      episode?: TvEpisode;
      watchedSeconds: number;
      duration: number;
    }> = [];

    movies.forEach((m) => {
      if (m.mediaType === 'tv' && m.episodes && m.episodes.length > 0) {
        const inProgressEp = m.episodes.find((ep) => ep.watchedSeconds > 0 && !ep.watched);
        if (inProgressEp) {
          items.push({
            key: `${m.id}-${inProgressEp.id}`,
            movie: m,
            episode: inProgressEp,
            watchedSeconds: inProgressEp.watchedSeconds,
            duration: inProgressEp.duration,
          });
        }
      } else if ((m.watchedSeconds || 0) > 0 && !m.watched) {
        items.push({
          key: m.id,
          movie: m,
          watchedSeconds: m.watchedSeconds || 0,
          duration: m.duration,
        });
      }
    });

    return items;
  }, [movies]);

  const activeCollection = useMemo(
    () => (activeCollectionId ? movieCollections.find((c) => c.id === activeCollectionId) || null : null),
    [activeCollectionId, movieCollections]
  );

  const filteredMovies = useMemo(() => {
    let base = movies;
    if (activeCollection) {
      base = base.filter((m) => activeCollection.movieIds.includes(m.id));
    } else if (typeFilter === 'watchlist') {
      base = base.filter((m) => Boolean(m.inWatchlist));
    } else if (typeFilter !== 'all') {
      base = base.filter((m) => m.mediaType === typeFilter);
    }
    if (languageFilter !== 'all') base = base.filter((m) => m.language === languageFilter);
    if (genreFilter !== 'all') base = base.filter((m) => m.genre === genreFilter);
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      base = base.filter(
        (m) =>
          m.title.toLowerCase().includes(q) ||
          m.fileName.toLowerCase().includes(q) ||
          m.genre.toLowerCase().includes(q) ||
          m.language.toLowerCase().includes(q) ||
          m.synopsis.toLowerCase().includes(q)
      );
    }

    return [...base].sort((a, b) => {
      if (sortBy === 'name') return a.title.localeCompare(b.title);
      if (sortBy === 'size') return b.size - a.size;
      return new Date(b.addedAt).getTime() - new Date(a.addedAt).getTime();
    });
  }, [movies, activeCollection, typeFilter, languageFilter, genreFilter, searchQuery, sortBy]);

  const featuredMovie = filteredMovies[0] ?? null;

  // Real video frame & duration extraction on upload
  const handleVideoFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const fileArr = Array.from(files);
    const extractedList = await Promise.all(fileArr.map((f) => extractVideoThumbnail(f)));

    const drafts: PendingMovieDraft[] = fileArr.map((file, i) => {
      const meta = extractedList[i];
      const cleanTitle = file.name.replace(/\.[^/.]+$/, '').replace(/[._-]+/g, ' ').trim() || `Video ${i + 1}`;
      const looksLikeTv = /s\d{1,2}e\d{1,2}|season/i.test(file.name);
      return {
        id: `mdraft-${Date.now()}-${i}`,
        file,
        fileName: file.name,
        size: file.size,
        videoUrl: URL.createObjectURL(file),
        duration: meta.duration || 0,
        title: cleanTitle,
        mediaType: looksLikeTv ? 'tv' : 'movie',
        language: '',
        genre: '',
        releaseDate: '',
        synopsis: '',
        folderPath: '',
        posterUrl: meta.thumbnailUrl,
        resolution: meta.dimensions || '',
      };
    });
    setUploadDrafts(drafts);
    setActiveDraftIdx(0);
    setCatalogMatches([]);
    setUploadError(null);
    setUploadProgress(null);

    void Promise.all(
      drafts.map(async (draft) => {
        const checksum = await computeFileSha256(draft.file);
        try {
          const duplicateMatch = await liveNasApi.checkDuplicate(connection, {
            kind: 'movie',
            filename: draft.fileName,
            size: draft.size,
            checksum,
            title: draft.title,
          });
          setUploadDrafts((prev) =>
            prev
              ? prev.map((item) =>
                  item.id === draft.id
                    ? { ...item, checksum, duplicateMatch: duplicateMatch.duplicate ? duplicateMatch : null }
                    : item
                )
              : null
          );
        } catch {
          if (checksum) {
            setUploadDrafts((prev) =>
              prev ? prev.map((item) => (item.id === draft.id ? { ...item, checksum } : item)) : null
            );
          }
        }
      })
    );
  };

  const verifyDraftDuplicate = async (draftId: string, patch: Partial<PendingMovieDraft>) => {
    const target = uploadDrafts?.find((d) => d.id === draftId);
    if (!target) return;
    const merged = { ...target, ...patch };
    try {
      const duplicateMatch = await liveNasApi.checkDuplicate(connection, {
        kind: 'movie',
        filename: merged.fileName,
        size: merged.size,
        checksum: merged.checksum,
        title: merged.title,
        release_date: merged.releaseDate,
        external_id: merged.externalId,
      });
      setUploadDrafts((prev) =>
        prev
          ? prev.map((item) =>
              item.id === draftId
                ? { ...item, duplicateMatch: duplicateMatch.duplicate ? duplicateMatch : null }
                : item
            )
          : null
      );
    } catch {
      // Server enforces duplicate detection during upload.
    }
  };

  const closeUploadModal = (draftsToRevoke: PendingMovieDraft[] | null = uploadDrafts) => {
    draftsToRevoke?.forEach((draft) => {
      if (draft.videoUrl?.startsWith('blob:')) URL.revokeObjectURL(draft.videoUrl);
    });
    setUploadDrafts(null);
    setCatalogMatches([]);
    setUploadError(null);
    setUploadProgress(null);
  };

  const activeDraft = uploadDrafts ? uploadDrafts[activeDraftIdx] : null;

  const updateActiveDraft = (patch: Partial<PendingMovieDraft>) => {
    setUploadDrafts((prev) =>
      prev ? prev.map((d, idx) => (idx === activeDraftIdx ? { ...d, ...patch } : d)) : null
    );
  };

  const handlePosterUpload = (file: File | undefined, target: 'draft' | 'detail') => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : undefined;
      if (!dataUrl) return;
      if (target === 'draft') {
        updateActiveDraft({ posterUrl: dataUrl });
      } else if (detailDraft) {
        setDetailDraft({ ...detailDraft, posterUrl: dataUrl });
        setDetailDirty(true);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleLookupCatalog = async (draft: PendingMovieDraft) => {
    setIsLookingUp(true);
    try {
      const initialTitle = draft.fileName.replace(/\.[^/.]+$/, '').replace(/[._-]+/g, ' ').trim();
      const editedTitle = draft.title.trim();
      const fileYear = draft.fileName.match(/\b(19\d{2}|20\d{2})\b/)?.[1];
      const ext = draft.fileName.match(/(\.[^/.]+)$/)?.[1] || '.mp4';
      const queryName =
        editedTitle && editedTitle !== initialTitle
          ? `${editedTitle}${fileYear && !/\b(19\d{2}|20\d{2})\b/.test(editedTitle) ? ` (${fileYear})` : ''}${ext}`
          : draft.fileName;
      const metadata = await liveNasApi.lookupMetadata(connection, queryName, 'movie', {
        title: editedTitle || undefined,
        size: draft.size,
        checksum: draft.checksum,
      });
      const dupMatch =
        metadata.duplicate === true && metadata.duplicate_match && typeof metadata.duplicate_match === 'object'
          ? ({ duplicate: true, ...(metadata.duplicate_match as Record<string, unknown>) } as DuplicateCheckResult)
          : null;
      if (dupMatch) {
        updateActiveDraft({ duplicateMatch: dupMatch });
      }
      if (metadata.matched !== true) {
        setCatalogMatches([]);
        pushToast({ tone: 'info', title: 'No metadata match found' });
        return;
      }
      setCatalogMatches([{
        title: typeof metadata.title === 'string' ? metadata.title : draft.title,
        mediaType: metadata.media_type === 'show' ? 'tv' : 'movie',
        language: typeof metadata.language === 'string' ? metadata.language : '',
        genre: typeof metadata.genre === 'string' ? metadata.genre : '',
        releaseDate: typeof metadata.release_date === 'string' ? metadata.release_date : '',
        synopsis: typeof metadata.description === 'string' ? metadata.description : '',
        posterUrl: typeof metadata.artwork_url === 'string' ? metadata.artwork_url : undefined,
        metadataProvider: typeof metadata.metadata_provider === 'string' ? metadata.metadata_provider : undefined,
        externalId: typeof metadata.external_id === 'string' ? metadata.external_id : undefined,
        duplicateMatch: dupMatch,
      }]);
    } catch (error) {
      const formatted = formatNasError(error);
      pushToast({
        tone: 'error',
        title: `Metadata lookup failed (${formatted.code})`,
        description: formatted.message,
      });
    } finally {
      setIsLookingUp(false);
    }
  };

  const handleSubmitUploads = async () => {
    if (!uploadDrafts || isUploading) return;
    const blocked = uploadDrafts.find((d) => d.duplicateMatch?.duplicate && !d.allowDuplicate);
    if (blocked) {
      setUploadError({
        code: 'ERR_DUPLICATE',
        message: blocked.duplicateMatch?.reason || `"${blocked.title}" already exists in the NAS library. Remove it or check "Upload anyway".`,
      });
      return;
    }
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    setIsUploading(true);
    setUploadError(null);
    setUploadProgress({
      fileIndex: 0,
      totalFiles: uploadDrafts.length,
      fileName: uploadDrafts[0].fileName,
      phase: 'preparing',
      bytesUploaded: 0,
      totalBytes: uploadDrafts[0].size,
      percent: 0,
    });
    const result = await addMovies(uploadDrafts, {
      signal: controller.signal,
      onProgress: (progress) => setUploadProgress(progress),
    });
    uploadAbortRef.current = null;
    setIsUploading(false);
    if (result.ok) {
      closeUploadModal(uploadDrafts);
      return;
    }
    if (result.uploadedCount > 0) {
      uploadDrafts.slice(0, result.uploadedCount).forEach((draft) => {
        if (draft.videoUrl?.startsWith('blob:')) URL.revokeObjectURL(draft.videoUrl);
      });
      setUploadDrafts((prev) => (prev ? prev.slice(result.uploadedCount) : null));
      setActiveDraftIdx(0);
    }
    setUploadProgress(null);
    setUploadError(result.error ?? { code: 'ERR_UPLOAD', message: 'Upload could not be completed.' });
  };

  // Helper to get distinct seasons for current detail TV show
  const detailSeasons = useMemo(() => {
    if (!liveDetailMovie?.episodes) return [];
    return Array.from(new Set(liveDetailMovie.episodes.map((e) => e.season))).sort((a, b) => a - b);
  }, [liveDetailMovie]);

  const seasonEpisodes = useMemo(() => {
    if (!liveDetailMovie?.episodes) return [];
    return liveDetailMovie.episodes
      .filter((e) => e.season === selectedSeason)
      .sort((a, b) => a.episodeNumber - b.episodeNumber);
  }, [liveDetailMovie, selectedSeason]);

  // =========================================================================
  // FULL INLINE MOVIE / TV SHOW DETAIL VIEW (Replaces cramped edit modal!)
  // =========================================================================
  if (liveDetailMovie && detailDraft) {
    const pctWatched =
      liveDetailMovie.duration > 0
        ? Math.min(100, Math.round(((liveDetailMovie.watchedSeconds || 0) / liveDetailMovie.duration) * 100))
        : 0;

    return (
      <div className="flex h-full flex-col overflow-hidden bg-[#FAFAFA] dark:bg-[#000000]">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[#E4E4E7] bg-white px-6 py-3 dark:border-[#202026] dark:bg-[#08080A]">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setDetailMovieId(null)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5] dark:hover:bg-[#141418]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Library
            </button>
            <span className="truncate font-display text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
              {liveDetailMovie.title}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                deleteMovie(liveDetailMovie.id);
                setDetailMovieId(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#DC2626]/30 px-3 py-1.5 text-xs font-medium text-[#DC2626] hover:bg-[#FEE2E2]/60 dark:text-[#F87171] dark:hover:bg-[#DC2626]/15"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete Title
            </button>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
          <div className="mx-auto max-w-6xl space-y-8">
            {/* Cinematic Detail Hero Backdrop */}
            <section className="relative overflow-hidden rounded-2xl border border-[#E4E4E7] bg-[#08080A] text-white dark:border-[#202026]">
              {detailDraft.posterUrl && (
                <img
                  src={detailDraft.posterUrl}
                  alt={detailDraft.title}
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 h-full w-full object-cover opacity-35 blur-xs"
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-r from-black/95 via-black/80 to-black/45" />

              <div className="relative z-10 flex flex-col gap-6 p-7 md:flex-row md:items-end">
                <PosterArt item={detailDraft} className="h-56 w-40 shrink-0 rounded-xl shadow-2xl" />

                <div className="min-w-0 flex-1 space-y-3">
                  <p className="font-mono-tabular text-xs text-[#D4D4D8]">
                    {liveDetailMovie.mediaType === 'tv' ? 'TV Series' : 'Feature Film'} · {liveDetailMovie.genre} ·{' '}
                    {liveDetailMovie.language} · {liveDetailMovie.releaseDate.slice(0, 4)} · {liveDetailMovie.resolution}
                  </p>
                  <h1 className="font-display text-3xl font-bold tracking-tight text-white [text-wrap:balance]">
                    {liveDetailMovie.title}
                  </h1>
                  <p className="max-w-2xl text-sm leading-relaxed text-[#D4D4D8]">
                    {liveDetailMovie.synopsis || 'No synopsis provided yet.'}
                  </p>

                  {liveDetailMovie.mediaType === 'movie' && pctWatched > 0 && !liveDetailMovie.watched && (
                    <div className="max-w-sm">
                      <div className="mb-1 flex justify-between font-mono-tabular text-[11px] text-[#A1A1AA]">
                        <span>{pctWatched}% watched</span>
                        <span>{formatDuration(Math.max(0, liveDetailMovie.duration - (liveDetailMovie.watchedSeconds || 0)))} left</span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                        <div className="h-full rounded-full bg-white" style={{ width: `${pctWatched}%` }} />
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2.5 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (liveDetailMovie.mediaType === 'tv' && liveDetailMovie.episodes?.length) {
                          const nextEp =
                            liveDetailMovie.episodes.find((e) => !e.watched) || liveDetailMovie.episodes[0];
                          setStreamTarget({ movie: liveDetailMovie, episode: nextEp });
                        } else {
                          setStreamTarget({ movie: liveDetailMovie });
                        }
                      }}
                      className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-xs font-semibold text-black hover:bg-[#E4E4E7]"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      {liveDetailMovie.mediaType === 'tv'
                        ? 'Play Next Episode'
                        : pctWatched > 0 && !liveDetailMovie.watched
                          ? 'Resume Feature'
                          : 'Watch Now'}
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleWatchlist(liveDetailMovie.id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors ${
                        liveDetailMovie.inWatchlist
                          ? 'border-white bg-white/15 text-white'
                          : 'border-white/20 bg-white/10 text-white hover:bg-white/15'
                      }`}
                    >
                      <Bookmark className={`h-3.5 w-3.5 ${liveDetailMovie.inWatchlist ? 'fill-current' : ''}`} />
                      {liveDetailMovie.inWatchlist ? 'In Watchlist' : 'Add to Watchlist'}
                    </button>

                    {liveDetailMovie.mediaType === 'movie' && (
                      <button
                        type="button"
                        onClick={() => toggleWatched(liveDetailMovie.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-3.5 py-2 text-xs font-medium text-white hover:bg-white/15"
                      >
                        <CheckCircle2 className={`h-3.5 w-3.5 ${liveDetailMovie.watched ? 'text-[#4ADE80]' : 'text-white/70'}`} />
                        {liveDetailMovie.watched ? 'Watched' : 'Mark Watched'}
                      </button>
                    )}

                    <span className="ml-1 font-mono-tabular text-xs text-[#A1A1AA]">
                      {formatBytes(liveDetailMovie.size)} · {formatDuration(liveDetailMovie.duration)}
                    </span>
                  </div>

                  {/* Direct Collection Toggles on Detail View */}
                  {movieCollections.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-2">
                      <span className="mr-1 font-mono-tabular text-[11px] text-[#A1A1AA]">Collections:</span>
                      {movieCollections.map((col) => {
                        const member = col.movieIds.includes(liveDetailMovie.id);
                        return (
                          <button
                            key={col.id}
                            type="button"
                            onClick={() => toggleMovieInCollection(col.id, liveDetailMovie.id)}
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                              member
                                ? 'border-white bg-white text-black'
                                : 'border-white/20 bg-white/5 text-[#D4D4D8] hover:bg-white/15'
                            }`}
                          >
                            {member && <Check className="h-3 w-3" />}
                            {col.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </section>

            {/* TV Series Collapsible Season Tabs & Per-Season Completion Progress */}
            {liveDetailMovie.mediaType === 'tv' && detailSeasons.length > 0 && (
              <section className="rounded-xl border border-[#E4E4E7] bg-white dark:border-[#202026] dark:bg-[#0D0D10]">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E4E7] px-5 py-3.5 dark:border-[#202026]">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="mr-2 font-display text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                      Seasons &amp; Episodes
                    </h2>
                    {detailSeasons.map((s) => {
                      const sEps = liveDetailMovie.episodes?.filter((e) => e.season === s) || [];
                      const sWatched = sEps.filter((e) => e.watched).length;
                      const sPct = sEps.length > 0 ? Math.round((sWatched / sEps.length) * 100) : 0;
                      return (
                        <button
                          key={s}
                          type="button"
                          onClick={() => {
                            setSelectedSeason(s);
                            setSeasonExpanded(true);
                          }}
                          className={`rounded-lg px-3 py-1 font-mono-tabular text-xs font-medium transition-colors ${
                            selectedSeason === s
                              ? 'bg-[#18181B] text-white dark:bg-[#F4F4F5] dark:text-black'
                              : 'border border-[#E4E4E7] text-[#52525B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:text-[#A1A1AA] dark:hover:bg-[#141418]'
                          }`}
                        >
                          S{s} · {sPct}%
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-3">
                    {(() => {
                      const watchedCnt = seasonEpisodes.filter((e) => e.watched).length;
                      const completionPct =
                        seasonEpisodes.length > 0 ? Math.round((watchedCnt / seasonEpisodes.length) * 100) : 0;
                      return (
                        <div className="hidden items-center gap-2 sm:flex">
                          <span className="font-mono-tabular text-[11px] text-[#71717A]">
                            Season {selectedSeason}: {watchedCnt}/{seasonEpisodes.length} watched ({completionPct}%)
                          </span>
                          <div className="h-1.5 w-24 overflow-hidden rounded-full bg-[#E4E4E7] dark:bg-[#202026]">
                            <div
                              className="h-full rounded-full bg-[#16A34A] dark:bg-[#4ADE80]"
                              style={{ width: `${completionPct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })()}
                    <button
                      type="button"
                      onClick={() => setSeasonExpanded((e) => !e)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#71717A] hover:text-[#18181B] dark:hover:text-[#F4F4F5]"
                    >
                      {seasonExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                      {seasonExpanded ? 'Collapse' : 'Expand'}
                    </button>
                  </div>
                </div>

                {seasonExpanded && (
                  <div className="divide-y divide-[#EFEFEF] dark:divide-[#18181E]">
                    {seasonEpisodes.map((ep) => {
                      const epPct =
                        ep.duration > 0 ? Math.min(100, Math.round((ep.watchedSeconds / ep.duration) * 100)) : 0;
                      return (
                        <div
                          key={ep.id}
                          className="flex flex-col justify-between gap-4 px-5 py-4 transition-colors hover:bg-[#FAFAFA] dark:hover:bg-[#121216] sm:flex-row sm:items-center"
                        >
                          <div className="flex min-w-0 flex-1 items-start gap-4">
                            <button
                              type="button"
                              onClick={() => setStreamTarget({ movie: liveDetailMovie, episode: ep })}
                              aria-label={`Play Episode ${ep.episodeNumber}`}
                              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#E4E4E7] bg-[#FAFAFA] text-[#18181B] transition-colors hover:border-[#18181B] hover:bg-[#18181B] hover:text-white dark:border-[#24242C] dark:bg-[#08080A] dark:text-[#F4F4F5] dark:hover:border-white dark:hover:bg-white dark:hover:text-black"
                            >
                              <Play className="ml-0.5 h-4 w-4 fill-current" />
                            </button>

                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono-tabular text-xs font-semibold text-[#52525B] dark:text-[#A1A1AA]">
                                  E{String(ep.episodeNumber).padStart(2, '0')}
                                </span>
                                <h3 className="font-display text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                                  {ep.title}
                                </h3>
                                <span className="font-mono-tabular text-[11px] text-[#71717A]">
                                  {formatDuration(ep.duration)} · {formatBytes(ep.size)}
                                </span>
                              </div>
                              <p className="mt-1 text-xs leading-relaxed text-[#71717A] dark:text-[#A1A1AA]">
                                {ep.synopsis}
                              </p>
                              <p className="mt-1 font-mono-tabular text-[11px] text-[#71717A] opacity-75">
                                {ep.fileName}
                              </p>

                              {epPct > 0 && !ep.watched && (
                                <div className="mt-2 max-w-xs">
                                  <div className="h-1 w-full overflow-hidden rounded-full bg-[#E4E4E7] dark:bg-[#202026]">
                                    <div className="h-full rounded-full bg-[#18181B] dark:bg-[#F4F4F5]" style={{ width: `${epPct}%` }} />
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              type="button"
                              onClick={() => toggleWatched(liveDetailMovie.id, ep.id)}
                              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                                ep.watched
                                  ? 'border-[#16A34A]/40 bg-[#16A34A]/10 text-[#16A34A] dark:text-[#4ADE80]'
                                  : 'border-[#E4E4E7] text-[#52525B] hover:bg-[#F4F4F5] dark:border-[#24242C] dark:text-[#A1A1AA] dark:hover:bg-[#18181E]'
                              }`}
                            >
                              <Check className="h-3.5 w-3.5" />
                              {ep.watched ? 'Watched' : 'Unwatched'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setStreamTarget({ movie: liveDetailMovie, episode: ep })}
                              className="rounded-lg bg-[#18181B] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#27272A] dark:bg-[#1C1C22] dark:hover:bg-[#272730]"
                            >
                              {epPct > 0 && !ep.watched ? 'Resume' : 'Stream'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            {/* Spacious Inline Metadata & NAS File Location Editor */}
            <section className="rounded-xl border border-[#E4E4E7] bg-white p-6 dark:border-[#202026] dark:bg-[#0D0D10]">
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E4E7] pb-4 dark:border-[#202026]">
                <div>
                  <h2 className="font-display text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                    Metadata, Poster &amp; NAS Storage Location
                  </h2>
                  <p className="mt-0.5 text-xs text-[#71717A] dark:text-[#A1A1AA]">
                    Edit catalog attributes, rename media file, or move between NAS library directories inline.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    ref={detailPosterInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => handlePosterUpload(e.target.files?.[0], 'detail')}
                  />
                  <button
                    type="button"
                    onClick={() => detailPosterInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#141418] dark:text-[#F4F4F5]"
                  >
                    <ImagePlus className="h-3.5 w-3.5" />
                    Replace Poster
                  </button>
                  <button
                    type="button"
                    disabled={!detailDirty}
                    onClick={() => {
                      updateMovie(detailDraft.id, detailDraft);
                      setDetailDirty(false);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#18181B] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#27272A] disabled:opacity-40 dark:bg-[#F4F4F5] dark:text-black dark:hover:bg-[#E4E4E7]"
                  >
                    <Save className="h-3.5 w-3.5" />
                    Save Changes
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 text-xs md:grid-cols-3">
                <label className="block">
                  <span className="mb-1 block text-[#71717A]">Title</span>
                  <input
                    type="text"
                    value={detailDraft.title}
                    onChange={(e) => {
                      setDetailDraft({ ...detailDraft, title: e.target.value });
                      setDetailDirty(true);
                    }}
                    className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-2 text-[#18181B] outline-none focus:border-[#18181B] dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5] dark:focus:border-[#F4F4F5]"
                  />
                </label>

                <div>
                  <span className="mb-1 block text-[#71717A]">Classification</span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setDetailDraft({ ...detailDraft, mediaType: 'movie' });
                        setDetailDirty(true);
                      }}
                      className={`rounded-lg py-2 text-xs font-medium ${
                        detailDraft.mediaType === 'movie'
                          ? 'bg-[#18181B] text-white dark:bg-[#F4F4F5] dark:text-black'
                          : 'border border-[#E4E4E7] text-[#52525B] dark:border-[#202026] dark:text-[#A1A1AA]'
                      }`}
                    >
                      Movie
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDetailDraft({ ...detailDraft, mediaType: 'tv' });
                        setDetailDirty(true);
                      }}
                      className={`rounded-lg py-2 text-xs font-medium ${
                        detailDraft.mediaType === 'tv'
                          ? 'bg-[#18181B] text-white dark:bg-[#F4F4F5] dark:text-black'
                          : 'border border-[#E4E4E7] text-[#52525B] dark:border-[#202026] dark:text-[#A1A1AA]'
                      }`}
                    >
                      TV Show
                    </button>
                  </div>
                </div>

                <label className="block">
                  <span className="mb-1 block text-[#71717A]">Release Date</span>
                  <input
                    type="date"
                    value={detailDraft.releaseDate}
                    onChange={(e) => {
                      setDetailDraft({ ...detailDraft, releaseDate: e.target.value });
                      setDetailDirty(true);
                    }}
                    className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-2 font-mono-tabular text-[#18181B] outline-none focus:border-[#18181B] dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5] dark:focus:border-[#F4F4F5]"
                  />
                </label>

                <label className="block">
                  <span className="mb-1 block text-[#71717A]">Language</span>
                  <input
                    type="text"
                    value={detailDraft.language}
                    onChange={(e) => {
                      setDetailDraft({ ...detailDraft, language: e.target.value });
                      setDetailDirty(true);
                    }}
                    className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-2 text-[#18181B] outline-none focus:border-[#18181B] dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5] dark:focus:border-[#F4F4F5]"
                  />
                </label>

                <label className="block">
                  <span className="mb-1 block text-[#71717A]">Genre</span>
                  <input
                    type="text"
                    value={detailDraft.genre}
                    onChange={(e) => {
                      setDetailDraft({ ...detailDraft, genre: e.target.value });
                      setDetailDirty(true);
                    }}
                    className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-2 text-[#18181B] outline-none focus:border-[#18181B] dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5] dark:focus:border-[#F4F4F5]"
                  />
                </label>

                <label className="block">
                  <span className="mb-1 block text-[#71717A]">Resolution / Format</span>
                  <input
                    type="text"
                    value={detailDraft.resolution}
                    onChange={(e) => {
                      setDetailDraft({ ...detailDraft, resolution: e.target.value });
                      setDetailDirty(true);
                    }}
                    className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-2 font-mono-tabular text-[#18181B] outline-none focus:border-[#18181B] dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5] dark:focus:border-[#F4F4F5]"
                  />
                </label>

                <label className="block md:col-span-1">
                  <span className="mb-1 block text-[#71717A]">File Name</span>
                  <input
                    type="text"
                    value={detailDraft.fileName}
                    onChange={(e) => {
                      setDetailDraft({ ...detailDraft, fileName: e.target.value });
                      setDetailDirty(true);
                    }}
                    className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-2 font-mono-tabular text-[#18181B] outline-none focus:border-[#18181B] dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5] dark:focus:border-[#F4F4F5]"
                  />
                </label>

                <label className="block md:col-span-2">
                  <span className="mb-1 flex items-center gap-1.5 text-[#71717A]">
                    <FolderInput className="h-3.5 w-3.5" /> NAS Library Folder Path
                  </span>
                  <input
                    type="text"
                    value={detailDraft.folderPath}
                    onChange={(e) => {
                      setDetailDraft({ ...detailDraft, folderPath: e.target.value });
                      setDetailDirty(true);
                    }}
                    className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-2 font-mono-tabular text-[#18181B] outline-none focus:border-[#18181B] dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5] dark:focus:border-[#F4F4F5]"
                  />
                </label>

                <label className="block md:col-span-3">
                  <span className="mb-1 block text-[#71717A]">Synopsis</span>
                  <textarea
                    rows={3}
                    value={detailDraft.synopsis}
                    onChange={(e) => {
                      setDetailDraft({ ...detailDraft, synopsis: e.target.value });
                      setDetailDirty(true);
                    }}
                    className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-2 text-[#18181B] outline-none focus:border-[#18181B] dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5] dark:focus:border-[#F4F4F5]"
                  />
                </label>
              </div>
            </section>
          </div>
        </div>

        {streamTarget && (
          <CinemaPlayerModal
            movie={streamTarget.movie}
            episode={streamTarget.episode}
            onSelectEpisode={(nextEp) => setStreamTarget({ movie: streamTarget.movie, episode: nextEp })}
            onSaveProgress={(sec) => updateWatchProgress(streamTarget.movie.id, sec, streamTarget.episode?.id)}
            onClose={() => setStreamTarget(null)}
          />
        )}
      </div>
    );
  }

  // =========================================================================
  // MAIN MOVIES & TV VAULT LIBRARY VIEW
  // =========================================================================
  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#FAFAFA] dark:bg-[#000000]">
      <input
        ref={videoInputRef}
        type="file"
        accept="video/*"
        multiple
        className="hidden"
        onChange={(e) => {
          void handleVideoFilesSelected(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Widescreen Cinema Vault Top Bar */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#E4E4E7] bg-white px-6 py-3.5 dark:border-[#202026] dark:bg-[#08080A]">
        <div className="flex flex-wrap items-center gap-4">
          <h1 className="font-display text-base font-semibold text-[#18181B] dark:text-[#F4F4F5]">
            Movies &amp; TV
          </h1>

          <div
            role="group"
            aria-label="Filter by Movie, TV Show, or Watchlist"
            className="flex items-center rounded-lg border border-[#E4E4E7] bg-[#F4F4F5] p-0.5 dark:border-[#202026] dark:bg-[#000000]"
          >
            {[
              { id: 'all' as const, label: 'All Titles' },
              { id: 'movie' as const, label: 'Movies' },
              { id: 'tv' as const, label: 'TV Shows' },
              { id: 'watchlist' as const, label: 'Watchlist' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setActiveCollectionId(null);
                  setTypeFilter(opt.id);
                }}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  !activeCollectionId && typeFilter === opt.id
                    ? 'bg-[#18181B] text-white dark:bg-[#F4F4F5] dark:text-black'
                    : 'text-[#71717A] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#71717A]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search titles, synopsis, file..."
              className="w-48 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] py-1.5 pl-8 pr-3 text-xs text-[#18181B] outline-none focus:border-[#18181B] focus:bg-white dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5] dark:focus:border-[#F4F4F5] dark:focus:bg-[#0D0D10]"
            />
          </div>

          <select
            aria-label="Filter by language"
            value={languageFilter}
            onChange={(e) => setLanguageFilter(e.target.value)}
            className="rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 text-xs text-[#18181B] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5]"
          >
            <option value="all">All Languages</option>
            {languages.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by genre"
            value={genreFilter}
            onChange={(e) => setGenreFilter(e.target.value)}
            className="rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 text-xs text-[#18181B] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5]"
          >
            <option value="all">All Genres</option>
            {genres.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>

          <select
            aria-label="Sort video titles"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'recent' | 'name' | 'size')}
            className="rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 text-xs text-[#18181B] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5]"
          >
            <option value="recent">Recently Added</option>
            <option value="name">Title (A–Z)</option>
            <option value="size">File Size</option>
          </select>

          <button
            type="button"
            onClick={() => videoInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#18181B] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#27272A] dark:bg-[#F4F4F5] dark:text-black dark:hover:bg-[#E4E4E7] whitespace-nowrap shrink-0"
          >
            <Upload className="h-3.5 w-3.5" />
            Upload Video
          </button>

          <button
            type="button"
            onClick={() => void refreshLibrary()}
            title="Refresh Movies Library"
            className="rounded-lg border border-[#E4E4E7] bg-white p-1.5 text-[#71717A] hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#A1A1AA] dark:hover:bg-[#141418]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </header>

      {/* Curated Collections Bar */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#E4E4E7] bg-[#FAFAFA] px-6 py-2 dark:border-[#202026] dark:bg-[#050506]">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="mr-1 inline-flex items-center gap-1 font-medium text-[#71717A] dark:text-[#A1A1AA]">
            <Layers className="h-3.5 w-3.5" />
            Collections:
          </span>
          {movieCollections.map((col) => {
            const active = activeCollectionId === col.id;
            return (
              <div key={col.id} className="inline-flex items-center">
                <button
                  type="button"
                  onClick={() => setActiveCollectionId(active ? null : col.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                    active
                      ? 'border-[#18181B] bg-[#18181B] text-white dark:border-[#F4F4F5] dark:bg-[#F4F4F5] dark:text-black'
                      : 'border-[#E4E4E7] bg-white text-[#52525B] hover:border-[#A1A1AA] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#D4D4D8]'
                  }`}
                >
                  <span>{col.name}</span>
                  <span className="font-mono-tabular text-[10px] opacity-70">{col.movieIds.length}</span>
                </button>
                {active && (
                  <button
                    type="button"
                    onClick={() => {
                      deleteMovieCollection(col.id);
                      setActiveCollectionId(null);
                    }}
                    title="Delete collection"
                    className="ml-1 rounded p-1 text-[#71717A] hover:text-[#DC2626]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            );
          })}
          <button
            type="button"
            onClick={() => pushToast({
              tone: 'warning',
              title: 'Movie collections are unavailable',
              description: 'The current NAS API does not provide movie collection endpoints.',
            })}
            className="inline-flex items-center gap-1 rounded-lg border border-dashed border-[#D4D4D8] px-2.5 py-1 text-xs font-medium text-[#71717A] hover:border-[#18181B] hover:text-[#18181B] dark:border-[#2C2C36] dark:text-[#A1A1AA] dark:hover:border-white dark:hover:text-white"
          >
            <Plus className="h-3 w-3" />
            New Collection
          </button>
        </div>
        {activeCollection && (
          <button
            type="button"
            onClick={() => setActiveCollectionId(null)}
            className="text-xs font-medium text-[#71717A] hover:text-[#18181B] dark:hover:text-white"
          >
            Show All
          </button>
        )}
      </div>

      {/* Scrollable Cinema Gallery */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
        <div className="mx-auto max-w-[1440px] space-y-8">
          {filteredMovies.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#E4E4E7] bg-white px-6 py-16 text-center dark:border-[#202026] dark:bg-[#0D0D10]">
              <Film className="h-9 w-9 text-[#71717A]" />
              <h3 className="mt-3 font-display text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                No movies or TV shows match your filters
              </h3>
              <p className="mt-1 max-w-xs text-xs text-[#71717A] dark:text-[#A1A1AA]">
                Upload video files with automatic thumbnail capture or clear active filters.
              </p>
              <button
                type="button"
                onClick={() => videoInputRef.current?.click()}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#18181B] px-4 py-2 text-xs font-semibold text-white dark:bg-[#F4F4F5] dark:text-black"
              >
                <Upload className="h-3.5 w-3.5" />
                Upload Video Files
              </button>
            </div>
          ) : (
            <>
              {/* Featured Cinematic Spotlight */}
              {featuredMovie && !searchQuery && !activeCollection && typeFilter !== 'watchlist' && (
                <section className="relative overflow-hidden rounded-2xl border border-[#E4E4E7] bg-[#08080A] text-white dark:border-[#202026]">
                  {featuredMovie.posterUrl && (
                    <img
                      src={featuredMovie.posterUrl}
                      alt={featuredMovie.title}
                      referrerPolicy="no-referrer"
                      className="absolute inset-0 h-full w-full object-cover object-center opacity-55"
                    />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-r from-black/95 via-black/70 to-black/25" />

                  <div className="relative z-10 flex flex-col justify-end gap-3.5 p-7 md:min-h-[250px] md:max-w-2xl">
                    <p className="font-mono-tabular text-xs text-[#D4D4D8]">
                      {featuredMovie.genre} · {featuredMovie.releaseDate.slice(0, 4)} · {featuredMovie.resolution} · {formatDuration(featuredMovie.duration)}
                    </p>
                    <h2 className="font-display text-3xl font-semibold text-white [text-wrap:balance]">
                      {featuredMovie.title}
                    </h2>
                    <p className="line-clamp-2 text-sm leading-relaxed text-[#D4D4D8]">{featuredMovie.synopsis}</p>
                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          setStreamTarget({
                            movie: featuredMovie,
                            episode:
                              featuredMovie.mediaType === 'tv'
                                ? featuredMovie.episodes?.find((ep) => !ep.watched) || featuredMovie.episodes?.[0]
                                : undefined,
                          })
                        }
                        className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-xs font-semibold text-black transition-colors hover:bg-[#E4E4E7]"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        Play
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleWatchlist(featuredMovie.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-3.5 py-2 text-xs font-medium text-white backdrop-blur-sm hover:bg-white/20"
                      >
                        <Bookmark className={`h-3.5 w-3.5 ${featuredMovie.inWatchlist ? 'fill-current' : ''}`} />
                        {featuredMovie.inWatchlist ? 'Saved' : 'Watchlist'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDetailMovieId(featuredMovie.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-3.5 py-2 text-xs font-medium text-white backdrop-blur-sm hover:bg-white/20"
                      >
                        Details
                      </button>
                    </div>
                  </div>
                </section>
              )}

              {/* Continue Watching Shelf */}
              {continueWatchingItems.length > 0 && !searchQuery && (
                <section>
                  <div className="mb-3 flex items-center gap-2">
                    <Clock className="h-4 w-4 text-[#52525B] dark:text-[#A1A1AA]" />
                    <h2 className="font-display text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                      Continue Watching
                    </h2>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {continueWatchingItems.map((entry) => {
                      const pct = Math.min(100, Math.round((entry.watchedSeconds / Math.max(1, entry.duration)) * 100));
                      const remainingMin = Math.max(1, Math.round((entry.duration - entry.watchedSeconds) / 60));
                      return (
                        <div
                          key={entry.key}
                          className="group flex items-center gap-4 rounded-xl border border-[#E4E4E7] bg-white p-3 transition-colors hover:border-[#A1A1AA] dark:border-[#202026] dark:bg-[#0D0D10] dark:hover:border-[#3F3F46]"
                        >
                          <button
                            type="button"
                            onClick={() => setStreamTarget({ movie: entry.movie, episode: entry.episode })}
                            className="relative h-20 w-14 shrink-0 overflow-hidden rounded-lg"
                          >
                            <PosterArt item={entry.movie} className="h-full w-full rounded-lg" />
                            <div className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 transition-opacity group-hover:opacity-100">
                              <Play className="h-5 w-5 fill-current text-white" />
                            </div>
                          </button>

                          <div className="min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={() => setDetailMovieId(entry.movie.id)}
                              className="block truncate text-left font-display text-sm font-semibold text-[#18181B] hover:underline dark:text-[#F4F4F5]"
                            >
                              {entry.movie.title}
                            </button>
                            <p className="truncate text-xs text-[#71717A] dark:text-[#A1A1AA]">
                              {entry.episode
                                ? `S${entry.episode.season} E${String(entry.episode.episodeNumber).padStart(2, '0')} · ${entry.episode.title}`
                                : `${entry.movie.genre} · ${entry.movie.resolution}`}
                            </p>
                            <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-[#E4E4E7] dark:bg-[#202026]">
                              <div className="h-full rounded-full bg-[#18181B] dark:bg-[#F4F4F5]" style={{ width: `${pct}%` }} />
                            </div>
                            <div className="mt-1.5 flex items-center justify-between text-[11px]">
                              <span className="font-mono-tabular text-[#71717A]">{remainingMin}m left</span>
                              <button
                                type="button"
                                onClick={() => setStreamTarget({ movie: entry.movie, episode: entry.episode })}
                                className="font-medium text-[#18181B] hover:underline dark:text-[#F4F4F5]"
                              >
                                Resume
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* 2:3 Theatrical Poster Grid */}
              <section>
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="font-display text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                    Library Catalog
                  </h2>
                  <span className="font-mono-tabular text-xs text-[#71717A]">
                    {filteredMovies.length} {filteredMovies.length === 1 ? 'title' : 'titles'}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
                  {filteredMovies.map((item) => {
                    const pct =
                      item.mediaType === 'movie' && item.duration > 0
                        ? Math.min(100, Math.round(((item.watchedSeconds || 0) / item.duration) * 100))
                        : 0;
                    return (
                      <article key={item.id} className="group flex flex-col">
                        <div
                          onClick={() => setDetailMovieId(item.id)}
                          className="relative cursor-pointer overflow-hidden rounded-xl"
                        >
                          <PosterArt item={item} className="aspect-[2/3] w-full rounded-xl" />

                          {pct > 0 && !item.watched && (
                            <div className="absolute inset-x-0 bottom-0 h-1 bg-black/50">
                              <div className="h-full bg-white" style={{ width: `${pct}%` }} />
                            </div>
                          )}

                          <div className="absolute inset-0 flex flex-col justify-between bg-gradient-to-t from-black/85 via-black/20 to-transparent p-3 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
                            <div className="flex justify-end gap-1">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleWatchlist(item.id);
                                }}
                                title={item.inWatchlist ? 'Remove from Watchlist' : 'Add to Watchlist'}
                                className={`rounded-md p-1.5 backdrop-blur-xs ${
                                  item.inWatchlist
                                    ? 'bg-white text-black'
                                    : 'bg-black/65 text-white hover:bg-white hover:text-black'
                                }`}
                              >
                                <Bookmark className={`h-3.5 w-3.5 ${item.inWatchlist ? 'fill-current' : ''}`} />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  deleteMovie(item.id);
                                }}
                                title="Remove title"
                                className="rounded-md bg-black/65 p-1.5 text-white backdrop-blur-xs hover:bg-[#DC2626]"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>

                            <div className="space-y-1.5">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setStreamTarget({
                                    movie: item,
                                    episode:
                                      item.mediaType === 'tv'
                                        ? item.episodes?.find((ep) => !ep.watched) || item.episodes?.[0]
                                        : undefined,
                                  });
                                }}
                                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-white py-1.5 text-xs font-semibold text-black hover:bg-[#E4E4E7]"
                              >
                                <Play className="h-3.5 w-3.5 fill-current" />
                                Play
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDetailMovieId(item.id);
                                }}
                                className="flex w-full items-center justify-center rounded-lg border border-white/25 bg-black/60 py-1.5 text-xs font-medium text-white backdrop-blur-xs hover:bg-black/80"
                              >
                                Details
                              </button>
                            </div>
                          </div>
                        </div>

                        <div className="mt-2.5">
                          <button
                            type="button"
                            onClick={() => setDetailMovieId(item.id)}
                            className="block w-full truncate text-left font-display text-sm font-semibold text-[#18181B] hover:underline dark:text-[#F4F4F5]"
                          >
                            {item.title}
                          </button>
                          <p className="mt-0.5 truncate text-xs text-[#71717A] dark:text-[#A1A1AA]">
                            {item.mediaType === 'tv'
                              ? `TV · ${item.seasons || 1}S`
                              : 'Movie'}{' '}
                            · {item.genre} · {item.releaseDate.slice(0, 4)}
                          </p>
                          <p className="mt-0.5 truncate font-mono-tabular text-[11px] text-[#71717A]">
                            {item.language} · {formatBytes(item.size)}
                          </p>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            </>
          )}
        </div>
      </div>

      {/* Cinema Streaming Player Modal */}
      {streamTarget && (
        <CinemaPlayerModal
          movie={streamTarget.movie}
          episode={streamTarget.episode}
          onSelectEpisode={(nextEp) => setStreamTarget({ movie: streamTarget.movie, episode: nextEp })}
          onSaveProgress={(sec) => updateWatchProgress(streamTarget.movie.id, sec, streamTarget.episode?.id)}
          onClose={() => setStreamTarget(null)}
        />
      )}

      {/* Upload Video + Catalog Lookup Review Modal */}
      {uploadDrafts && activeDraft && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
          onClick={() => {
            if (!isUploading) closeUploadModal();
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#E4E4E7] bg-white shadow-2xl dark:border-[#202026] dark:bg-[#0D0D10]"
          >
            <div className="flex items-center justify-between border-b border-[#E4E4E7] bg-[#FAFAFA] px-5 py-3.5 dark:border-[#202026] dark:bg-[#08080A]">
              <div>
                <h2 className="font-display text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                  Upload Video &amp; Catalog Lookup ({uploadDrafts.length} {uploadDrafts.length === 1 ? 'file' : 'files'})
                </h2>
                <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">
                  Real thumbnail frames &amp; duration extracted from video. Match catalog or edit metadata before saving.
                </p>
              </div>
              <button
                type="button"
                disabled={isUploading}
                onClick={() => closeUploadModal()}
                className="rounded p-1 text-[#71717A] hover:bg-[#EAEAEA] disabled:opacity-40 dark:hover:bg-[#141418]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-5 md:flex-row md:gap-6">
              <div className="mb-4 space-y-4 md:mb-0 md:w-64 md:shrink-0">
                {uploadDrafts.length > 1 && (
                  <div className="space-y-1">
                    <p className="text-[11px] font-semibold text-[#71717A]">Staged Videos</p>
                    {uploadDrafts.map((d, idx) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => setActiveDraftIdx(idx)}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs ${
                          idx === activeDraftIdx
                            ? 'bg-[#18181B] font-medium text-white dark:bg-[#F4F4F5] dark:text-black'
                            : 'bg-[#FAFAFA] text-[#18181B] dark:bg-[#000000] dark:text-[#F4F4F5]'
                        }`}
                      >
                        <span className="truncate">{d.title}</span>
                        {d.duplicateMatch?.duplicate && !d.allowDuplicate && (
                          <span className="shrink-0 rounded bg-[#F59E0B]/25 px-1.5 py-0.5 text-[10px] font-semibold text-[#FBBF24]">
                            Dup
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                )}

                <div className="rounded-xl border border-[#E4E4E7] bg-[#FAFAFA] p-3 dark:border-[#202026] dark:bg-[#08080A]">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="font-display text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                      Catalog Lookup
                    </span>
                    <button
                      type="button"
                      disabled={isLookingUp || isUploading}
                      onClick={() => void handleLookupCatalog(activeDraft)}
                      className="inline-flex items-center gap-1 rounded-md border border-[#E4E4E7] bg-white px-2 py-1 text-[11px] font-medium text-[#18181B] hover:bg-[#F4F4F5] disabled:opacity-50 dark:border-[#26262E] dark:bg-[#141418] dark:text-[#F4F4F5]"
                    >
                      {isLookingUp ? <LoaderCircle className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                      {isLookingUp ? 'Looking up…' : 'Lookup'}
                    </button>
                  </div>
                  <div className="space-y-1.5">
                    {catalogMatches.length === 0 && (
                      <p className="text-[11px] text-[#71717A]">
                        Search the NAS metadata provider to find a match.
                      </p>
                    )}
                    {catalogMatches.map((sug, idx) => (
                      <button
                        key={`${sug.externalId || sug.title}-${idx}`}
                        type="button"
                        disabled={isUploading}
                        onClick={() => {
                          const patch: Partial<PendingMovieDraft> = {
                            title: sug.title,
                            mediaType: sug.mediaType,
                            language: sug.language,
                            genre: sug.genre,
                            releaseDate: sug.releaseDate,
                            synopsis: sug.synopsis,
                            posterUrl: sug.posterUrl,
                            resolution: sug.resolution,
                            seasons: sug.seasons,
                            metadataProvider: sug.metadataProvider,
                            externalId: sug.externalId,
                            duplicateMatch: sug.duplicateMatch ?? activeDraft.duplicateMatch,
                          };
                          updateActiveDraft(patch);
                          void verifyDraftDuplicate(activeDraft.id, patch);
                        }}
                        className="block w-full rounded-lg border border-[#E4E4E7] bg-white p-2 text-left hover:border-[#18181B] disabled:opacity-50 dark:border-[#202026] dark:bg-[#0D0D10] dark:hover:border-[#F4F4F5]"
                      >
                        <p className="truncate text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">{sug.title}</p>
                        <p className="truncate text-[11px] text-[#71717A]">
                          {sug.mediaType === 'tv' ? 'TV Show' : 'Movie'} · {sug.genre} · {sug.language}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex-1 space-y-3 text-xs">
                <DuplicateWarningBanner
                  match={activeDraft.duplicateMatch}
                  allowDuplicate={Boolean(activeDraft.allowDuplicate)}
                  disabled={isUploading}
                  onToggleAllow={(allow) => updateActiveDraft({ allowDuplicate: allow })}
                  onRemoveDraft={() => {
                    if (activeDraft.videoUrl?.startsWith('blob:')) URL.revokeObjectURL(activeDraft.videoUrl);
                    const remaining = uploadDrafts.filter((d) => d.id !== activeDraft.id);
                    if (remaining.length === 0) {
                      setUploadDrafts(null);
                      setCatalogMatches([]);
                      setUploadError(null);
                    } else {
                      setUploadDrafts(remaining);
                      setActiveDraftIdx((idx) => Math.min(idx, remaining.length - 1));
                    }
                  }}
                />
                <div className="flex items-start gap-4">
                  <PosterArt item={activeDraft} className="h-24 w-16 shrink-0 rounded-lg" />
                  <div className="min-w-0 flex-1 space-y-2">
                    <p className="truncate font-mono-tabular text-xs text-[#71717A] dark:text-[#A1A1AA]">
                      {activeDraft.fileName} · {formatBytes(activeDraft.size)} · {formatDuration(activeDraft.duration)}
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => updateActiveDraft({ mediaType: 'movie' })}
                        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
                          activeDraft.mediaType === 'movie'
                            ? 'bg-[#18181B] text-white dark:bg-[#F4F4F5] dark:text-black'
                            : 'border border-[#E4E4E7] bg-[#FAFAFA] text-[#52525B] dark:border-[#202026] dark:bg-[#000000] dark:text-[#A1A1AA]'
                        }`}
                      >
                        <Film className="h-3.5 w-3.5" /> Movie
                      </button>
                      <button
                        type="button"
                        onClick={() => updateActiveDraft({ mediaType: 'tv' })}
                        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
                          activeDraft.mediaType === 'tv'
                            ? 'bg-[#18181B] text-white dark:bg-[#F4F4F5] dark:text-black'
                            : 'border border-[#E4E4E7] bg-[#FAFAFA] text-[#52525B] dark:border-[#202026] dark:bg-[#000000] dark:text-[#A1A1AA]'
                        }`}
                      >
                        <Tv className="h-3.5 w-3.5" /> TV Show
                      </button>
                    </div>
                    <input
                      ref={posterInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => handlePosterUpload(e.target.files?.[0], 'draft')}
                    />
                    <button
                      type="button"
                      onClick={() => posterInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E4E7] bg-[#FAFAFA] px-2.5 py-1 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#141418] dark:text-[#F4F4F5]"
                    >
                      <ImagePlus className="h-3.5 w-3.5" />
                      Choose Custom Poster
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1 block text-[#71717A]">Title</span>
                    <input
                      type="text"
                      value={activeDraft.title}
                      onChange={(e) => updateActiveDraft({ title: e.target.value })}
                      className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-2.5 py-1.5 text-[#18181B] dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5]"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[#71717A]">Release Date</span>
                    <input
                      type="date"
                      value={activeDraft.releaseDate}
                      onChange={(e) => updateActiveDraft({ releaseDate: e.target.value })}
                      className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-2.5 py-1.5 font-mono-tabular text-[#18181B] dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5]"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[#71717A]">Language</span>
                    <input
                      type="text"
                      value={activeDraft.language}
                      onChange={(e) => updateActiveDraft({ language: e.target.value })}
                      className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-2.5 py-1.5 text-[#18181B] dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5]"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[#71717A]">Genre</span>
                    <input
                      type="text"
                      value={activeDraft.genre}
                      onChange={(e) => updateActiveDraft({ genre: e.target.value })}
                      className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-2.5 py-1.5 text-[#18181B] dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5]"
                    />
                  </label>
                </div>

                <label className="block">
                  <span className="mb-1 block text-[#71717A]">NAS Library Folder</span>
                  <input
                    type="text"
                    value={activeDraft.folderPath}
                    onChange={(e) => updateActiveDraft({ folderPath: e.target.value })}
                    className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-2.5 py-1.5 font-mono-tabular text-[#18181B] dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5]"
                  />
                </label>

                <label className="block">
                  <span className="mb-1 block text-[#71717A]">Synopsis</span>
                  <textarea
                    rows={3}
                    value={activeDraft.synopsis}
                    onChange={(e) => updateActiveDraft({ synopsis: e.target.value })}
                    className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-2.5 py-1.5 text-[#18181B] dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5]"
                  />
                </label>
              </div>
            </div>

            <MediaUploadStatus uploading={isUploading} progress={uploadProgress} error={uploadError} />

            <div className="flex items-center justify-end gap-2 border-t border-[#E4E4E7] bg-[#FAFAFA] px-5 py-3 dark:border-[#202026] dark:bg-[#08080A]">
              <button
                type="button"
                onClick={() => {
                  if (isUploading) {
                    uploadAbortRef.current?.abort();
                  } else {
                    closeUploadModal();
                  }
                }}
                className="rounded-lg border border-[#E4E4E7] px-3.5 py-1.5 text-xs font-medium text-[#52525B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:text-[#A1A1AA] dark:hover:bg-[#141418]"
              >
                {isUploading ? 'Cancel Upload' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={isUploading}
                onClick={() => void handleSubmitUploads()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#18181B] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#27272A] disabled:cursor-not-allowed disabled:opacity-60 dark:bg-[#F4F4F5] dark:text-black dark:hover:bg-[#E4E4E7]"
              >
                {isUploading ? (
                  <>
                    <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                    {uploadProgress?.phase === 'finalizing'
                      ? 'Finalizing…'
                      : `Uploading ${Math.floor(uploadProgress?.percent ?? 0)}%`}
                  </>
                ) : (
                  <>
                    Save {uploadDrafts.length} {uploadDrafts.length === 1 ? 'Title' : 'Titles'} to NAS
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
