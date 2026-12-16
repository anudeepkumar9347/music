import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Clock,
  Disc,
  Disc3,
  FileText,
  Flame,
  Heart,
  ImagePlus,
  LayoutGrid,
  List,
  ListEnd,
  ListMusic,
  ListPlus,
  LoaderCircle,
  Mic2,
  Music,
  Pause,
  Pencil,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Save,
  Search,
  Shuffle,
  Sliders,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useNas } from '../../context/NasContext';
import { computeFileSha256, DuplicateCheckResult, formatNasError, liveNasApi } from '../../services/nasApiClient';
import { MediaUploadProgress, MusicPlaylist, MusicTrack } from '../../types/nas';
import { formatBytes, formatDuration } from '../../utils/format';
import { inspectAudioFile } from '../../utils/mediaInspect';
import { DuplicateWarningBanner, MediaUploadStatus } from '../shell/MediaUploadStatus';

type SmartPlaylistKey = 'lossless' | 'most_played' | 'this_month';
type MusicNavView = 'tracks' | 'liked' | 'recent' | 'albums' | 'artists' | 'smart' | 'playlist';

interface PendingTrackDraft {
  id: string;
  file: File;
  fileName: string;
  size: number;
  audioUrl?: string;
  duration: number;
  title: string;
  artist: string;
  album: string;
  language: string;
  genre: string;
  releaseDate: string;
  description: string;
  folderPath: string;
  artworkUrl?: string;
  playlistIds: string[];
  extractedFromId3?: boolean;
  metadataProvider?: string;
  externalId?: string;
  checksum?: string;
  duplicateMatch?: DuplicateCheckResult | null;
  allowDuplicate?: boolean;
  lookupStatus?: 'idle' | 'looking_up' | 'matched' | 'not_found' | 'error';
}

interface MusicCatalogMatch {
  title: string;
  artist: string;
  album: string;
  language: string;
  genre: string;
  releaseDate: string;
  description: string;
  artworkUrl?: string;
  metadataProvider?: string;
  externalId?: string;
  duplicateMatch?: DuplicateCheckResult | null;
}

function AlbumArt({
  track,
  size = 'md',
}: {
  track: { title: string; artist: string; artworkUrl?: string; accentSeed: string };
  size?: 'sm' | 'md' | 'lg' | 'xl';
}) {
  const [failed, setFailed] = useState(false);
  const dim =
    size === 'sm'
      ? 'h-10 w-10 rounded-md'
      : size === 'lg'
        ? 'aspect-square w-full rounded-xl'
        : size === 'xl'
          ? 'h-32 w-32 rounded-xl'
          : 'h-14 w-14 rounded-lg';

  return (
    <div
      className={`relative flex shrink-0 items-center justify-center overflow-hidden border border-black/10 dark:border-white/10 ${dim}`}
      style={{
        background: `linear-gradient(135deg, ${track.accentSeed} 0%, #09090B 100%)`,
      }}
    >
      {track.artworkUrl && !failed ? (
        <img
          src={track.artworkUrl}
          alt={track.title}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex flex-col items-center justify-center p-2 text-center text-white/90">
          <Disc3 className={size === 'lg' || size === 'xl' ? 'h-9 w-9 opacity-75' : 'h-4 w-4 opacity-80'} />
          {(size === 'lg' || size === 'xl') && (
            <span className="mt-1.5 line-clamp-2 font-display text-xs font-semibold leading-tight text-white/90">
              {track.title}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export function MusicApp() {
  const {
    connection,
    musicTracks,
    playlists,
    addMusicTracks,
    updateMusicTrack,
    batchUpdateMusicTracks,
    toggleLikeTrack,
    deleteMusicTrack,
    createPlaylist,
    renamePlaylist,
    deletePlaylist,
    addTracksToPlaylist,
    removeTrackFromPlaylist,
    player,
    playTrack,
    togglePlayPause,
    toggleShuffle,
    playNextInQueue,
    setConsoleOpen,
    refreshLibrary,
    isLoading,
    pushToast,
    jumpTarget,
    clearJumpTarget,
  } = useNas();

  const [navView, setNavView] = useState<MusicNavView>('tracks');
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);
  const [selectedSmartKey, setSelectedSmartKey] = useState<SmartPlaylistKey>('lossless');
  const [selectedAlbumKey, setSelectedAlbumKey] = useState<string | null>(null);
  const [selectedArtistName, setSelectedArtistName] = useState<string | null>(null);

  const [viewLayout, setViewLayout] = useState<'grid' | 'list'>('list');
  const [searchQuery, setSearchQuery] = useState('');
  const [languageFilter, setLanguageFilter] = useState('all');
  const [genreFilter, setGenreFilter] = useState('all');
  const [sortBy, setSortBy] = useState<'recent' | 'name' | 'size' | 'plays'>('recent');

  // Batch multi-selection & bulk metadata editor
  const [selectedTrackIds, setSelectedTrackIds] = useState<string[]>([]);
  const [batchPlDropdownOpen, setBatchPlDropdownOpen] = useState(false);
  const [batchEditModalOpen, setBatchEditModalOpen] = useState(false);
  const [batchPatch, setBatchPatch] = useState({ artist: '', album: '', genre: '', language: '' });

  // Docked right-hand Track Detail & Metadata Editor Drawer
  const [inspectedTrackId, setInspectedTrackId] = useState<string | null>(null);
  const [draftEdit, setDraftEdit] = useState<MusicTrack | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  // Playlist CRUD modals
  const [playlistModal, setPlaylistModal] = useState<{ mode: 'create' | 'rename'; playlist?: MusicPlaylist } | null>(null);
  const [playlistNameInput, setPlaylistNameInput] = useState('');

  // Upload + Real ID3 / Duration + Catalog Lookup Modal
  const [uploadDrafts, setUploadDrafts] = useState<PendingTrackDraft[] | null>(null);
  const [activeDraftIdx, setActiveDraftIdx] = useState(0);
  const [catalogMatches, setCatalogMatches] = useState<MusicCatalogMatch[]>([]);
  const [isLookingUp, setIsLookingUp] = useState(false);
  const [batchLookupProgress, setBatchLookupProgress] = useState<{ current: number; total: number } | null>(null);
  const [autoRemoveUnmatched, setAutoRemoveUnmatched] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<MediaUploadProgress | null>(null);
  const [uploadError, setUploadError] = useState<{ code: string; message: string } | null>(null);
  const [addToPlTrackId, setAddToPlTrackId] = useState<string | null>(null);

  const audioFileInputRef = useRef<HTMLInputElement | null>(null);
  const artworkInputRef = useRef<HTMLInputElement | null>(null);
  const drawerArtworkInputRef = useRef<HTMLInputElement | null>(null);
  const lrcFileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const batchLookupCancelRef = useRef(false);

  // Sync inspectedTrackId to draftEdit
  const liveInspectedTrack = useMemo(
    () => (inspectedTrackId ? musicTracks.find((t) => t.id === inspectedTrackId) || null : null),
    [inspectedTrackId, musicTracks]
  );

  useEffect(() => {
    if (liveInspectedTrack) {
      setDraftEdit({ ...liveInspectedTrack });
      setHasUnsavedChanges(false);
    } else {
      setDraftEdit(null);
      setHasUnsavedChanges(false);
    }
  }, [liveInspectedTrack]);

  // Handle jump target from Command Palette
  useEffect(() => {
    if (!jumpTarget) return;
    if (jumpTarget.kind === 'music-track') {
      const target = musicTracks.find((t) => t.id === jumpTarget.trackId);
      if (target) {
        setNavView('tracks');
        setSelectedPlaylistId(null);
        setSelectedAlbumKey(null);
        setSelectedArtistName(null);
        setInspectedTrackId(target.id);
        playTrack(target.id, musicTracks.map((t) => t.id), null);
      }
      clearJumpTarget();
    } else if (jumpTarget.kind === 'music-playlist') {
      setNavView('playlist');
      setSelectedPlaylistId(jumpTarget.playlistId);
      setSelectedAlbumKey(null);
      setSelectedArtistName(null);
      clearJumpTarget();
    }
  }, [jumpTarget, musicTracks, playTrack, clearJumpTarget]);

  const activePlaylist = useMemo(
    () => (navView === 'playlist' && selectedPlaylistId ? playlists.find((p) => p.id === selectedPlaylistId) || null : null),
    [navView, selectedPlaylistId, playlists]
  );

  const languages = useMemo(
    () => Array.from(new Set(musicTracks.map((t) => t.language).filter(Boolean))).sort(),
    [musicTracks]
  );
  const genres = useMemo(
    () => Array.from(new Set(musicTracks.map((t) => t.genre).filter(Boolean))).sort(),
    [musicTracks]
  );

  // Group Albums
  const albums = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        album: string;
        artist: string;
        year: string;
        artworkUrl?: string;
        accentSeed: string;
        tracks: MusicTrack[];
        totalDuration: number;
      }
    >();
    musicTracks.forEach((t) => {
      const key = `${t.album}::${t.artist}`;
      const existing = map.get(key);
      if (existing) {
        existing.tracks.push(t);
        existing.totalDuration += t.duration;
        if (!existing.artworkUrl && t.artworkUrl) existing.artworkUrl = t.artworkUrl;
      } else {
        map.set(key, {
          key,
          album: t.album || 'Single',
          artist: t.artist,
          year: t.releaseDate.slice(0, 4),
          artworkUrl: t.artworkUrl,
          accentSeed: t.accentSeed,
          tracks: [t],
          totalDuration: t.duration,
        });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.album.localeCompare(b.album));
  }, [musicTracks]);

  // Group Artists
  const artists = useMemo(() => {
    const map = new Map<
      string,
      {
        name: string;
        artworkUrl?: string;
        accentSeed: string;
        albumCount: number;
        albumsSet: Set<string>;
        tracks: MusicTrack[];
        totalDuration: number;
      }
    >();
    musicTracks.forEach((t) => {
      const existing = map.get(t.artist);
      if (existing) {
        existing.tracks.push(t);
        existing.albumsSet.add(t.album);
        existing.albumCount = existing.albumsSet.size;
        existing.totalDuration += t.duration;
        if (!existing.artworkUrl && t.artworkUrl) existing.artworkUrl = t.artworkUrl;
      } else {
        map.set(t.artist, {
          name: t.artist,
          artworkUrl: t.artworkUrl,
          accentSeed: t.accentSeed,
          albumCount: 1,
          albumsSet: new Set([t.album]),
          tracks: [t],
          totalDuration: t.duration,
        });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [musicTracks]);

  const activeAlbum = useMemo(
    () => (selectedAlbumKey ? albums.find((a) => a.key === selectedAlbumKey) || null : null),
    [selectedAlbumKey, albums]
  );

  const activeArtist = useMemo(
    () => (selectedArtistName ? artists.find((a) => a.name === selectedArtistName) || null : null),
    [selectedArtistName, artists]
  );

  const likedCount = useMemo(() => musicTracks.filter((t) => t.isLiked).length, [musicTracks]);
  const recentCount = useMemo(() => musicTracks.filter((t) => Boolean(t.lastPlayedAt)).length, [musicTracks]);
  const smartCounts = useMemo(() => {
    const thirtyDaysAgo = Date.now() - 30 * 86400 * 1000;
    return {
      lossless: musicTracks.filter((t) => t.codec === 'FLAC' || t.codec === 'ALAC' || t.fileName.toLowerCase().endsWith('.flac')).length,
      most_played: musicTracks.filter((t) => (t.playCount || 0) >= 20).length,
      this_month: musicTracks.filter((t) => new Date(t.addedAt).getTime() >= thirtyDaysAgo).length,
    };
  }, [musicTracks]);

  const filteredTracks = useMemo(() => {
    let base: MusicTrack[];
    if (navView === 'playlist' && activePlaylist) {
      base = musicTracks.filter((t) => activePlaylist.trackIds.includes(t.id));
    } else if (navView === 'liked') {
      base = musicTracks.filter((t) => t.isLiked);
    } else if (navView === 'recent') {
      base = musicTracks
        .filter((t) => Boolean(t.lastPlayedAt))
        .sort((a, b) => new Date(b.lastPlayedAt || 0).getTime() - new Date(a.lastPlayedAt || 0).getTime());
    } else if (navView === 'smart') {
      if (selectedSmartKey === 'lossless') {
        base = musicTracks.filter((t) => t.codec === 'FLAC' || t.codec === 'ALAC' || t.fileName.toLowerCase().endsWith('.flac'));
      } else if (selectedSmartKey === 'most_played') {
        base = musicTracks.filter((t) => (t.playCount || 0) >= 20).sort((a, b) => (b.playCount || 0) - (a.playCount || 0));
      } else {
        const thirtyDaysAgo = Date.now() - 30 * 86400 * 1000;
        base = musicTracks.filter((t) => new Date(t.addedAt).getTime() >= thirtyDaysAgo);
      }
    } else if (navView === 'albums' && activeAlbum) {
      base = activeAlbum.tracks;
    } else if (navView === 'artists' && activeArtist) {
      base = activeArtist.tracks;
    } else {
      base = musicTracks;
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      base = base.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.artist.toLowerCase().includes(q) ||
          t.album.toLowerCase().includes(q) ||
          t.fileName.toLowerCase().includes(q) ||
          t.genre.toLowerCase().includes(q) ||
          t.language.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q)
      );
    }

    if (languageFilter !== 'all') base = base.filter((t) => t.language === languageFilter);
    if (genreFilter !== 'all') base = base.filter((t) => t.genre === genreFilter);

    if (navView === 'recent' && sortBy === 'recent') return base;

    return [...base].sort((a, b) => {
      if (sortBy === 'name') return a.title.localeCompare(b.title);
      if (sortBy === 'size') return b.size - a.size;
      if (sortBy === 'plays') return (b.playCount || 0) - (a.playCount || 0);
      return new Date(b.addedAt).getTime() - new Date(a.addedAt).getTime();
    });
  }, [navView, selectedSmartKey, activePlaylist, activeAlbum, activeArtist, musicTracks, searchQuery, languageFilter, genreFilter, sortBy]);

  // Real ID3v2 + HTML5 Audio duration extraction before opening Upload & Catalog Lookup
  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const fileArr = Array.from(files);
    const inspectedList = await Promise.all(fileArr.map((f) => inspectAudioFile(f)));

    const drafts: PendingTrackDraft[] = fileArr.map((file, i) => {
      const meta = inspectedList[i];
      const fallbackTitle = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim() || `Track ${i + 1}`;
      const hasId3 = Boolean(meta.title || meta.artist || meta.album || meta.artworkUrl);
      return {
        id: `draft-${Date.now()}-${i}`,
        file,
        fileName: file.name,
        size: file.size,
        audioUrl: URL.createObjectURL(file),
        duration: meta.duration || 0,
        title: meta.title || fallbackTitle,
        artist: meta.artist || '',
        album: meta.album || '',
        language: '',
        genre: meta.genre || '',
        releaseDate: meta.releaseDate || '',
        description: '',
        folderPath: '',
        artworkUrl: meta.artworkUrl,
        playlistIds: navView === 'playlist' && selectedPlaylistId ? [selectedPlaylistId] : [],
        extractedFromId3: hasId3 || Boolean(meta.duration),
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
            kind: 'music',
            filename: draft.fileName,
            size: draft.size,
            checksum,
            title: draft.title,
            artist: draft.artist,
            album: draft.album,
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

  const verifyDraftDuplicate = async (draftId: string, patch: Partial<PendingTrackDraft>) => {
    const target = uploadDrafts?.find((d) => d.id === draftId);
    if (!target) return;
    const merged = { ...target, ...patch };
    try {
      const duplicateMatch = await liveNasApi.checkDuplicate(connection, {
        kind: 'music',
        filename: merged.fileName,
        size: merged.size,
        checksum: merged.checksum,
        title: merged.title,
        artist: merged.artist,
        album: merged.album,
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
      // Keep server-side enforcement on upload if pre-check fails.
    }
  };

  const revokeDraftUrls = (draft: PendingTrackDraft) => {
    if (draft.audioUrl?.startsWith('blob:')) URL.revokeObjectURL(draft.audioUrl);
    if (draft.artworkUrl?.startsWith('blob:')) URL.revokeObjectURL(draft.artworkUrl);
  };

  const updateDraftById = (draftId: string, patch: Partial<PendingTrackDraft>) => {
    setUploadDrafts((prev) =>
      prev ? prev.map((item) => (item.id === draftId ? { ...item, ...patch } : item)) : null
    );
  };

  const removeDraftsWhere = (predicate: (draft: PendingTrackDraft) => boolean) => {
    setUploadDrafts((prev) => {
      if (!prev) return null;
      const toRemove = prev.filter(predicate);
      toRemove.forEach(revokeDraftUrls);
      const remaining = prev.filter((item) => !predicate(item));
      if (remaining.length === 0) {
        batchLookupCancelRef.current = true;
        setCatalogMatches([]);
        setUploadError(null);
        setActiveDraftIdx(0);
        return null;
      }
      setActiveDraftIdx((idx) => Math.max(0, Math.min(idx, remaining.length - 1)));
      return remaining;
    });
  };

  const closeUploadModal = (draftsToRevoke: PendingTrackDraft[] | null = uploadDrafts) => {
    batchLookupCancelRef.current = true;
    setBatchLookupProgress(null);
    draftsToRevoke?.forEach(revokeDraftUrls);
    setUploadDrafts(null);
    setCatalogMatches([]);
    setUploadError(null);
    setUploadProgress(null);
  };

  const parseCatalogMatch = (metadata: Record<string, unknown>, draft: PendingTrackDraft): MusicCatalogMatch => {
    const dupMatch =
      metadata.duplicate === true && metadata.duplicate_match && typeof metadata.duplicate_match === 'object'
        ? ({ duplicate: true, ...(metadata.duplicate_match as Record<string, unknown>) } as DuplicateCheckResult)
        : null;
    return {
      title: typeof metadata.title === 'string' ? metadata.title : draft.title,
      artist: typeof metadata.artist === 'string' ? metadata.artist : '',
      album: typeof metadata.album === 'string' ? metadata.album : '',
      language: typeof metadata.language === 'string' ? metadata.language : '',
      genre: typeof metadata.genre === 'string' ? metadata.genre : '',
      releaseDate: typeof metadata.release_date === 'string' ? metadata.release_date : '',
      description: typeof metadata.description === 'string' ? metadata.description : '',
      artworkUrl: typeof metadata.artwork_url === 'string' ? metadata.artwork_url : undefined,
      metadataProvider: typeof metadata.metadata_provider === 'string' ? metadata.metadata_provider : undefined,
      externalId: typeof metadata.external_id === 'string' ? metadata.external_id : undefined,
      duplicateMatch: dupMatch,
    };
  };

  const handleLookupCatalog = async (draft: PendingTrackDraft) => {
    setIsLookingUp(true);
    updateDraftById(draft.id, { lookupStatus: 'looking_up' });
    try {
      const metadata = await liveNasApi.lookupMetadata(connection, draft.fileName, 'music', {
        title: draft.title,
        artist: draft.artist,
        size: draft.size,
        checksum: draft.checksum,
      });
      const match = parseCatalogMatch(metadata, draft);
      if (match.duplicateMatch) {
        updateDraftById(draft.id, { duplicateMatch: match.duplicateMatch });
      }
      if (metadata.matched !== true) {
        setCatalogMatches([]);
        updateDraftById(draft.id, { lookupStatus: 'not_found' });
        pushToast({ tone: 'info', title: 'No metadata match found' });
        return;
      }
      updateDraftById(draft.id, { lookupStatus: 'matched' });
      setCatalogMatches([match]);
    } catch (error) {
      updateDraftById(draft.id, { lookupStatus: 'error' });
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

  const handleBatchLookupCatalog = async () => {
    if (!uploadDrafts || uploadDrafts.length === 0 || isUploading) return;
    if (batchLookupProgress) {
      batchLookupCancelRef.current = true;
      return;
    }

    const targets = [...uploadDrafts];
    batchLookupCancelRef.current = false;
    setBatchLookupProgress({ current: 0, total: targets.length });

    let matchedCount = 0;
    let notFoundCount = 0;
    let errorCount = 0;
    const unmatchedIds: string[] = [];

    for (let i = 0; i < targets.length; i++) {
      if (batchLookupCancelRef.current) break;
      const draft = targets[i];
      setBatchLookupProgress({ current: i + 1, total: targets.length });
      updateDraftById(draft.id, { lookupStatus: 'looking_up' });

      try {
        const metadata = await liveNasApi.lookupMetadata(connection, draft.fileName, 'music', {
          title: draft.title,
          artist: draft.artist,
          size: draft.size,
          checksum: draft.checksum,
        });
        if (batchLookupCancelRef.current) break;

        const match = parseCatalogMatch(metadata, draft);
        if (metadata.matched !== true) {
          notFoundCount += 1;
          unmatchedIds.push(draft.id);
          updateDraftById(draft.id, {
            lookupStatus: 'not_found',
            ...(match.duplicateMatch ? { duplicateMatch: match.duplicateMatch } : {}),
          });
          continue;
        }

        matchedCount += 1;
        const patch: Partial<PendingTrackDraft> = {
          title: match.title || draft.title,
          artist: match.artist || draft.artist,
          album: match.album || draft.album,
          language: match.language || draft.language,
          genre: match.genre || draft.genre,
          releaseDate: match.releaseDate || draft.releaseDate,
          description: match.description || draft.description,
          artworkUrl: match.artworkUrl || draft.artworkUrl,
          metadataProvider: match.metadataProvider,
          externalId: match.externalId,
          duplicateMatch: match.duplicateMatch ?? draft.duplicateMatch,
          lookupStatus: 'matched',
        };
        updateDraftById(draft.id, patch);

        if (!match.duplicateMatch) {
          try {
            const dup = await liveNasApi.checkDuplicate(connection, {
              kind: 'music',
              filename: draft.fileName,
              size: draft.size,
              checksum: draft.checksum,
              title: patch.title,
              artist: patch.artist,
              album: patch.album,
              external_id: patch.externalId,
            });
            updateDraftById(draft.id, { duplicateMatch: dup.duplicate ? dup : null });
          } catch {
            // Keep existing duplicate state if check fails.
          }
        }
      } catch {
        errorCount += 1;
        updateDraftById(draft.id, { lookupStatus: 'error' });
      }
    }

    const cancelled = batchLookupCancelRef.current;
    batchLookupCancelRef.current = false;
    setBatchLookupProgress(null);

    if (!cancelled && autoRemoveUnmatched && unmatchedIds.length > 0) {
      const dropSet = new Set(unmatchedIds);
      removeDraftsWhere((item) => dropSet.has(item.id));
    }

    pushToast({
      tone: notFoundCount > 0 || errorCount > 0 ? 'info' : 'success',
      title: cancelled ? 'Batch lookup stopped' : 'Batch lookup complete',
      description: [
        `${matchedCount} matched`,
        notFoundCount > 0
          ? autoRemoveUnmatched
            ? `${notFoundCount} not found & removed`
            : `${notFoundCount} not found`
          : null,
        errorCount > 0 ? `${errorCount} failed` : null,
      ]
        .filter(Boolean)
        .join(' · '),
    });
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
    const result = await addMusicTracks(uploadDrafts, {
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
        if (draft.audioUrl?.startsWith('blob:')) URL.revokeObjectURL(draft.audioUrl);
        if (draft.artworkUrl?.startsWith('blob:')) URL.revokeObjectURL(draft.artworkUrl);
      });
      setUploadDrafts((prev) => (prev ? prev.slice(result.uploadedCount) : null));
      setActiveDraftIdx(0);
    }
    setUploadProgress(null);
    setUploadError(result.error ?? { code: 'ERR_UPLOAD', message: 'Upload could not be completed.' });
  };

  const activeDraft = uploadDrafts ? uploadDrafts[activeDraftIdx] : null;

  const updateActiveDraft = (patch: Partial<PendingTrackDraft>) => {
    if (!uploadDrafts) return;
    setUploadDrafts((prev) =>
      prev ? prev.map((d, idx) => (idx === activeDraftIdx ? { ...d, ...patch } : d)) : null
    );
  };

  const handleArtworkUpload = (file: File | undefined, target: 'draft' | 'drawer') => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : undefined;
      if (!dataUrl) return;
      if (target === 'draft') {
        updateActiveDraft({ artworkUrl: dataUrl });
      } else if (draftEdit) {
        setDraftEdit({ ...draftEdit, artworkUrl: dataUrl });
        setHasUnsavedChanges(true);
      }
    };
    reader.readAsDataURL(file);
  };

  const queueIds = useMemo(() => filteredTracks.map((t) => t.id), [filteredTracks]);

  const showAlbumDirectory = navView === 'albums' && !activeAlbum;
  const showArtistDirectory = navView === 'artists' && !activeArtist;

  const currentHeading = activePlaylist
    ? activePlaylist.name
    : activeAlbum
      ? activeAlbum.album
      : activeArtist
        ? activeArtist.name
        : navView === 'liked'
          ? 'Liked Songs'
          : navView === 'recent'
            ? 'Recently Played'
            : navView === 'smart'
              ? selectedSmartKey === 'lossless'
                ? 'FLAC & Lossless Masters'
                : selectedSmartKey === 'most_played'
                  ? 'Most Played'
                  : 'Added This Month'
              : navView === 'albums'
                ? 'Albums'
                : navView === 'artists'
                  ? 'Artists'
                  : 'All Tracks';

  const toggleSelectTrack = (id: string) => {
    setSelectedTrackIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const allVisibleSelected =
    filteredTracks.length > 0 && filteredTracks.every((t) => selectedTrackIds.includes(t.id));

  return (
    <div className="flex h-full overflow-hidden bg-[#FAFAFA] dark:bg-[#000000]">
      <input
        ref={audioFileInputRef}
        type="file"
        accept="audio/*"
        multiple
        className="hidden"
        onChange={(e) => {
          void handleFilesSelected(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Left Music Library & Playlists Sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-[#E4E4E7] bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#08080A] md:flex">
        <div className="px-4 pt-4 pb-2">
          <p className="font-display text-xs font-semibold text-[#71717A] dark:text-[#A1A1AA]">Library</p>
        </div>

        <nav className="space-y-0.5 px-2.5">
          <button
            type="button"
            onClick={() => {
              setNavView('tracks');
              setSelectedPlaylistId(null);
              setSelectedAlbumKey(null);
              setSelectedArtistName(null);
            }}
            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition-colors ${
              navView === 'tracks'
                ? 'bg-[#E11D48] text-white dark:bg-[#F43F5E]'
                : 'text-[#18181B] hover:bg-[#EAEAEA] dark:text-[#E4E4E7] dark:hover:bg-[#141418]'
            }`}
          >
            <span className="flex items-center gap-2">
              <Music className="h-3.5 w-3.5" />
              All Tracks
            </span>
            <span className={`font-mono-tabular text-[11px] ${navView === 'tracks' ? 'text-white/85' : 'text-[#71717A]'}`}>
              {musicTracks.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setNavView('liked');
              setSelectedPlaylistId(null);
              setSelectedAlbumKey(null);
              setSelectedArtistName(null);
            }}
            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition-colors ${
              navView === 'liked'
                ? 'bg-[#E11D48] text-white dark:bg-[#F43F5E]'
                : 'text-[#18181B] hover:bg-[#EAEAEA] dark:text-[#E4E4E7] dark:hover:bg-[#141418]'
            }`}
          >
            <span className="flex items-center gap-2">
              <Heart className="h-3.5 w-3.5" />
              Liked Songs
            </span>
            <span className={`font-mono-tabular text-[11px] ${navView === 'liked' ? 'text-white/85' : 'text-[#71717A]'}`}>
              {likedCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setNavView('recent');
              setSelectedPlaylistId(null);
              setSelectedAlbumKey(null);
              setSelectedArtistName(null);
            }}
            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition-colors ${
              navView === 'recent'
                ? 'bg-[#E11D48] text-white dark:bg-[#F43F5E]'
                : 'text-[#18181B] hover:bg-[#EAEAEA] dark:text-[#E4E4E7] dark:hover:bg-[#141418]'
            }`}
          >
            <span className="flex items-center gap-2">
              <Clock className="h-3.5 w-3.5" />
              Recently Played
            </span>
            <span className={`font-mono-tabular text-[11px] ${navView === 'recent' ? 'text-white/85' : 'text-[#71717A]'}`}>
              {recentCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setNavView('albums');
              setSelectedPlaylistId(null);
              setSelectedAlbumKey(null);
              setSelectedArtistName(null);
            }}
            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition-colors ${
              navView === 'albums'
                ? 'bg-[#E11D48] text-white dark:bg-[#F43F5E]'
                : 'text-[#18181B] hover:bg-[#EAEAEA] dark:text-[#E4E4E7] dark:hover:bg-[#141418]'
            }`}
          >
            <span className="flex items-center gap-2">
              <Disc className="h-3.5 w-3.5" />
              Albums
            </span>
            <span className={`font-mono-tabular text-[11px] ${navView === 'albums' ? 'text-white/85' : 'text-[#71717A]'}`}>
              {albums.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setNavView('artists');
              setSelectedPlaylistId(null);
              setSelectedAlbumKey(null);
              setSelectedArtistName(null);
            }}
            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition-colors ${
              navView === 'artists'
                ? 'bg-[#E11D48] text-white dark:bg-[#F43F5E]'
                : 'text-[#18181B] hover:bg-[#EAEAEA] dark:text-[#E4E4E7] dark:hover:bg-[#141418]'
            }`}
          >
            <span className="flex items-center gap-2">
              <Mic2 className="h-3.5 w-3.5" />
              Artists
            </span>
            <span className={`font-mono-tabular text-[11px] ${navView === 'artists' ? 'text-white/85' : 'text-[#71717A]'}`}>
              {artists.length}
            </span>
          </button>
        </nav>

        {/* Smart Playlists */}
        <div className="mt-4 px-4 pb-1.5">
          <p className="font-display text-xs font-semibold text-[#71717A] dark:text-[#A1A1AA]">Smart Playlists</p>
        </div>
        <div className="space-y-0.5 px-2.5">
          {(
            [
              { key: 'lossless', label: 'FLAC Lossless', icon: Radio, count: smartCounts.lossless },
              { key: 'most_played', label: 'Most Played', icon: Flame, count: smartCounts.most_played },
              { key: 'this_month', label: 'Added This Month', icon: Sparkles, count: smartCounts.this_month },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = navView === 'smart' && selectedSmartKey === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setNavView('smart');
                  setSelectedSmartKey(item.key);
                  setSelectedPlaylistId(null);
                  setSelectedAlbumKey(null);
                  setSelectedArtistName(null);
                }}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
                  active
                    ? 'bg-[#E11D48] font-medium text-white dark:bg-[#F43F5E]'
                    : 'text-[#18181B] hover:bg-[#EAEAEA] dark:text-[#E4E4E7] dark:hover:bg-[#141418]'
                }`}
              >
                <span className="flex items-center gap-2 truncate">
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                <span className={`font-mono-tabular text-[11px] ${active ? 'text-white/85' : 'text-[#71717A]'}`}>
                  {item.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Playlists Section */}
        <div className="mt-4 flex items-center justify-between px-4 pb-1.5">
          <p className="font-display text-xs font-semibold text-[#71717A] dark:text-[#A1A1AA]">Playlists</p>
          <button
            type="button"
            onClick={() => {
              setPlaylistNameInput('');
              setPlaylistModal({ mode: 'create' });
            }}
            title="Create Playlist"
            className="rounded p-1 text-[#71717A] hover:bg-[#EAEAEA] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:bg-[#141418] dark:hover:text-[#F4F4F5]"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex-1 space-y-0.5 overflow-y-auto px-2.5 pb-4">
          {playlists.map((pl) => {
            const isSelected = navView === 'playlist' && selectedPlaylistId === pl.id;
            return (
              <div
                key={pl.id}
                className={`group flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
                  isSelected
                    ? 'bg-[#E11D48] font-medium text-white dark:bg-[#F43F5E]'
                    : 'text-[#18181B] hover:bg-[#EAEAEA] dark:text-[#E4E4E7] dark:hover:bg-[#141418]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setNavView('playlist');
                    setSelectedPlaylistId(pl.id);
                    setSelectedAlbumKey(null);
                    setSelectedArtistName(null);
                  }}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <ListMusic className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{pl.name}</span>
                </button>
                <div className="flex shrink-0 items-center gap-0.5">
                  <span className={`mr-1 font-mono-tabular text-[11px] ${isSelected ? 'text-white/85' : 'text-[#71717A]'}`}>
                    {pl.trackIds.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setPlaylistNameInput(pl.name);
                      setPlaylistModal({ mode: 'rename', playlist: pl });
                    }}
                    title="Rename playlist"
                    className={`rounded p-0.5 opacity-0 transition-opacity group-hover:opacity-100 ${
                      isSelected ? 'hover:bg-white/20' : 'hover:bg-black/10 dark:hover:bg-white/10'
                    }`}
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      deletePlaylist(pl.id);
                      if (selectedPlaylistId === pl.id) {
                        setSelectedPlaylistId(null);
                        setNavView('tracks');
                      }
                    }}
                    title="Delete playlist"
                    className={`rounded p-0.5 opacity-0 transition-opacity group-hover:opacity-100 ${
                      isSelected ? 'hover:bg-white/20' : 'hover:bg-[#FEE2E2] hover:text-[#DC2626]'
                    }`}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </aside>

      {/* Center Music Library Workspace */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Studio Header */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#E4E4E7] bg-white px-6 py-3.5 dark:border-[#202026] dark:bg-[#08080A]">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              {(activeAlbum || activeArtist) && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedAlbumKey(null);
                    setSelectedArtistName(null);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E4E4E7] px-2 py-1 text-xs font-medium text-[#52525B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:text-[#A1A1AA] dark:hover:bg-[#141418]"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back
                </button>
              )}
              <h1 className="truncate font-display text-base font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                {currentHeading}
              </h1>
              {!showAlbumDirectory && !showArtistDirectory && (
                <span className="font-mono-tabular text-xs text-[#71717A]">
                  {filteredTracks.length} {filteredTracks.length === 1 ? 'track' : 'tracks'}
                </span>
              )}
            </div>
            {activePlaylist?.description && (
              <p className="mt-0.5 text-xs text-[#71717A] dark:text-[#A1A1AA]">{activePlaylist.description}</p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!showAlbumDirectory && !showArtistDirectory && filteredTracks.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => playTrack(filteredTracks[0].id, queueIds, activePlaylist?.name ?? null)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#E11D48] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#BE123C] dark:bg-[#F43F5E] whitespace-nowrap shrink-0"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  Play All
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!player.shuffle) toggleShuffle();
                    const rand = filteredTracks[Math.floor(Math.random() * filteredTracks.length)];
                    playTrack(rand.id, queueIds, activePlaylist?.name ?? null);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5] dark:hover:bg-[#141418] whitespace-nowrap shrink-0"
                >
                  <Shuffle className="h-3.5 w-3.5" />
                  Shuffle
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => {
                if (!player.currentTrackId && filteredTracks.length > 0) {
                  playTrack(filteredTracks[0].id, queueIds, activePlaylist?.name ?? null);
                }
                setConsoleOpen(true, 'eq');
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5] dark:hover:bg-[#141418] whitespace-nowrap shrink-0"
            >
              <Sliders className="h-3.5 w-3.5" />
              EQ &amp; Console
            </button>

            <button
              type="button"
              onClick={() => audioFileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-white px-3 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5] dark:hover:bg-[#141418] whitespace-nowrap shrink-0"
            >
              <Upload className="h-3.5 w-3.5" />
              Upload Audio
            </button>

            <button
              type="button"
              onClick={() => void refreshLibrary()}
              title="Refresh Music Library"
              className="rounded-lg border border-[#E4E4E7] bg-white p-1.5 text-[#71717A] hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#A1A1AA] dark:hover:bg-[#141418]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </header>

        {/* Filter & Search Bar (hidden on Albums/Artists root directory unless searching) */}
        {!showAlbumDirectory && !showArtistDirectory && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-[#E4E4E7] bg-[#FAFAFA] px-6 py-2.5 dark:border-[#202026] dark:bg-[#050506]">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#71717A]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search title, artist, album, file..."
                  className="w-56 rounded-lg border border-[#E4E4E7] bg-white py-1.5 pl-8 pr-3 text-xs text-[#18181B] outline-none focus:border-[#E11D48] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5] dark:focus:border-[#F43F5E]"
                />
              </div>

              <select
                aria-label="Filter by language"
                value={languageFilter}
                onChange={(e) => setLanguageFilter(e.target.value)}
                className="rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 text-xs text-[#18181B] outline-none dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5]"
              >
                <option value="all">All Languages</option>
                {languages.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by genre"
                value={genreFilter}
                onChange={(e) => setGenreFilter(e.target.value)}
                className="rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 text-xs text-[#18181B] outline-none dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5]"
              >
                <option value="all">All Genres</option>
                {genres.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>

              {(searchQuery || languageFilter !== 'all' || genreFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setLanguageFilter('all');
                    setGenreFilter('all');
                  }}
                  className="text-xs font-medium text-[#E11D48] hover:underline dark:text-[#FB7185]"
                >
                  Reset
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <select
                aria-label="Sort music tracks"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as 'recent' | 'name' | 'size' | 'plays')}
                className="rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 text-xs text-[#18181B] outline-none dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5]"
              >
                <option value="recent">Recently Added</option>
                <option value="plays">Most Played</option>
                <option value="name">Title (A–Z)</option>
                <option value="size">File Size</option>
              </select>

              <div className="flex items-center rounded-lg border border-[#E4E4E7] bg-white p-0.5 dark:border-[#202026] dark:bg-[#0D0D10]">
                <button
                  type="button"
                  onClick={() => setViewLayout('list')}
                  aria-label="Tracklist view"
                  className={`rounded p-1 ${viewLayout === 'list' ? 'bg-[#E11D48] text-white' : 'text-[#71717A] dark:text-[#A1A1AA]'}`}
                >
                  <List className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewLayout('grid')}
                  aria-label="Album artwork grid view"
                  className={`rounded p-1 ${viewLayout === 'grid' ? 'bg-[#E11D48] text-white' : 'text-[#71717A] dark:text-[#A1A1AA]'}`}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Scrollable Content */}
        <div className="min-h-0 flex-1 overflow-y-auto bg-white px-6 py-5 dark:bg-[#000000]">
          {/* Albums Directory Grid */}
          {showAlbumDirectory ? (
            <div className="grid grid-cols-2 gap-6 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {albums.map((alb) => (
                <article
                  key={alb.key}
                  onClick={() => setSelectedAlbumKey(alb.key)}
                  className="group cursor-pointer"
                >
                  <div className="relative">
                    <AlbumArt
                      track={{ title: alb.album, artist: alb.artist, artworkUrl: alb.artworkUrl, accentSeed: alb.accentSeed }}
                      size="lg"
                    />
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        playTrack(alb.tracks[0].id, alb.tracks.map((t) => t.id), alb.album);
                      }}
                      aria-label={`Play album ${alb.album}`}
                      className="absolute bottom-2.5 right-2.5 flex h-10 w-10 translate-y-1 items-center justify-center rounded-full bg-[#E11D48] text-white opacity-0 shadow-lg transition-all group-hover:translate-y-0 group-hover:opacity-100"
                    >
                      <Play className="ml-0.5 h-4 w-4 fill-current" />
                    </button>
                  </div>
                  <p className="mt-2.5 truncate font-display text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                    {alb.album}
                  </p>
                  <p className="truncate text-xs text-[#71717A] dark:text-[#A1A1AA]">
                    {alb.artist} · {alb.year}
                  </p>
                  <p className="mt-0.5 font-mono-tabular text-[11px] text-[#71717A]">
                    {alb.tracks.length} {alb.tracks.length === 1 ? 'track' : 'tracks'} · {formatDuration(alb.totalDuration)}
                  </p>
                </article>
              ))}
            </div>
          ) : showArtistDirectory ? (
            /* Artists Directory Grid */
            <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {artists.map((art) => (
                <article
                  key={art.name}
                  onClick={() => setSelectedArtistName(art.name)}
                  className="group flex cursor-pointer flex-col items-center rounded-xl border border-[#E4E4E7] bg-[#FAFAFA] p-5 text-center transition-colors hover:border-[#E11D48]/50 dark:border-[#202026] dark:bg-[#0D0D10] dark:hover:border-[#F43F5E]/50"
                >
                  <div
                    className="relative flex h-24 w-24 items-center justify-center overflow-hidden rounded-full border border-black/10 dark:border-white/10"
                    style={{ background: `linear-gradient(135deg, ${art.accentSeed} 0%, #09090B 100%)` }}
                  >
                    {art.artworkUrl ? (
                      <img
                        src={art.artworkUrl}
                        alt={art.name}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <Mic2 className="h-8 w-8 text-white/80" />
                    )}
                  </div>
                  <h3 className="mt-3 truncate w-full font-display text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                    {art.name}
                  </h3>
                  <p className="mt-0.5 font-mono-tabular text-[11px] text-[#71717A]">
                    {art.albumCount} {art.albumCount === 1 ? 'album' : 'albums'} · {art.tracks.length}{' '}
                    {art.tracks.length === 1 ? 'track' : 'tracks'}
                  </p>
                </article>
              ))}
            </div>
          ) : (
            <>
              {/* Album or Artist Drill-Down Hero Banner */}
              {activeAlbum && (
                <div className="mb-6 flex flex-wrap items-center gap-5 rounded-xl border border-[#E4E4E7] bg-[#FAFAFA] p-5 dark:border-[#202026] dark:bg-[#0D0D10]">
                  <AlbumArt
                    track={{
                      title: activeAlbum.album,
                      artist: activeAlbum.artist,
                      artworkUrl: activeAlbum.artworkUrl,
                      accentSeed: activeAlbum.accentSeed,
                    }}
                    size="xl"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="font-mono-tabular text-xs font-medium text-[#E11D48] dark:text-[#FB7185]">
                      Album · {activeAlbum.year}
                    </p>
                    <h2 className="mt-1 font-display text-2xl font-bold tracking-tight text-[#18181B] dark:text-[#F4F4F5]">
                      {activeAlbum.album}
                    </h2>
                    <button
                      type="button"
                      onClick={() => {
                        setNavView('artists');
                        setSelectedAlbumKey(null);
                        setSelectedArtistName(activeAlbum.artist);
                      }}
                      className="mt-1 text-sm font-medium text-[#52525B] hover:text-[#E11D48] dark:text-[#A1A1AA] dark:hover:text-[#FB7185]"
                    >
                      {activeAlbum.artist}
                    </button>
                    <p className="mt-1 font-mono-tabular text-xs text-[#71717A]">
                      {activeAlbum.tracks.length} {activeAlbum.tracks.length === 1 ? 'track' : 'tracks'} ·{' '}
                      {formatDuration(activeAlbum.totalDuration)}
                    </p>
                  </div>
                </div>
              )}

              {activeArtist && (
                <div className="mb-6 flex flex-wrap items-center gap-5 rounded-xl border border-[#E4E4E7] bg-[#FAFAFA] p-5 dark:border-[#202026] dark:bg-[#0D0D10]">
                  <div
                    className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-full border border-black/10 dark:border-white/10"
                    style={{ background: `linear-gradient(135deg, ${activeArtist.accentSeed} 0%, #09090B 100%)` }}
                  >
                    {activeArtist.artworkUrl ? (
                      <img
                        src={activeArtist.artworkUrl}
                        alt={activeArtist.name}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <Mic2 className="h-8 w-8 text-white/80" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-mono-tabular text-xs font-medium text-[#E11D48] dark:text-[#FB7185]">
                      Artist
                    </p>
                    <h2 className="mt-1 font-display text-2xl font-bold tracking-tight text-[#18181B] dark:text-[#F4F4F5]">
                      {activeArtist.name}
                    </h2>
                    <p className="mt-1 font-mono-tabular text-xs text-[#71717A]">
                      {activeArtist.albumCount} {activeArtist.albumCount === 1 ? 'album' : 'albums'} ·{' '}
                      {activeArtist.tracks.length} tracks · {formatDuration(activeArtist.totalDuration)}
                    </p>
                  </div>
                </div>
              )}

              {filteredTracks.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center py-16 text-center">
                  <Music className="h-9 w-9 text-[#71717A]" />
                  <h3 className="mt-3 font-display text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                    No tracks found
                  </h3>
                  <p className="mt-1 max-w-xs text-xs text-[#71717A] dark:text-[#A1A1AA]">
                    Upload audio files with automatic ID3 tag extraction or adjust your filters.
                  </p>
                  <button
                    type="button"
                    onClick={() => audioFileInputRef.current?.click()}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#E11D48] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#BE123C]"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Upload Audio Files
                  </button>
                </div>
              ) : viewLayout === 'grid' ? (
                <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4">
                  {filteredTracks.map((track) => {
                    const isCurrent = player.currentTrackId === track.id;
                    const isPlayingNow = isCurrent && player.isPlaying;
                    const isInspected = inspectedTrackId === track.id;
                    return (
                      <article
                        key={track.id}
                        onClick={() => setInspectedTrackId(track.id)}
                        className={`group flex cursor-pointer flex-col rounded-xl p-2 transition-colors ${
                          isInspected
                            ? 'bg-[#E11D48]/8 ring-1 ring-[#E11D48]/40 dark:bg-[#F43F5E]/12'
                            : 'hover:bg-[#FAFAFA] dark:hover:bg-[#0D0D10]'
                        }`}
                      >
                        <div className="relative">
                          <AlbumArt track={track} size="lg" />
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (isCurrent) togglePlayPause();
                              else playTrack(track.id, queueIds, activePlaylist?.name ?? null);
                            }}
                            aria-label={isPlayingNow ? `Pause ${track.title}` : `Play ${track.title}`}
                            className={`absolute bottom-2.5 right-2.5 flex h-10 w-10 items-center justify-center rounded-full bg-[#E11D48] text-white shadow-lg transition-all ${
                              isCurrent ? 'opacity-100' : 'translate-y-1 opacity-0 group-hover:translate-y-0 group-hover:opacity-100'
                            }`}
                          >
                            {isPlayingNow ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4 fill-current" />}
                          </button>
                        </div>
                        <div className="mt-2.5 flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p
                              className={`truncate font-display text-sm font-semibold ${
                                isCurrent ? 'text-[#E11D48] dark:text-[#FB7185]' : 'text-[#18181B] dark:text-[#F4F4F5]'
                              }`}
                            >
                              {track.title}
                            </p>
                            <p className="truncate text-xs text-[#71717A] dark:text-[#A1A1AA]">
                              {track.artist} · {track.album}
                            </p>
                            <p className="mt-0.5 font-mono-tabular text-[11px] text-[#71717A]">
                              {track.genre} · {formatDuration(track.duration)}
                            </p>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <div>
                  {/* Batch Selection Toolbar */}
                  {selectedTrackIds.length > 0 && (
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E11D48]/35 bg-[#E11D48]/8 px-3.5 py-2 text-xs dark:border-[#F43F5E]/40 dark:bg-[#F43F5E]/12">
                      <span className="font-mono-tabular font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                        {selectedTrackIds.length} {selectedTrackIds.length === 1 ? 'track' : 'tracks'} selected
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => setBatchPlDropdownOpen((o) => !o)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] dark:border-[#24242C] dark:bg-[#0D0D10] dark:text-[#F4F4F5]"
                          >
                            <ListPlus className="h-3.5 w-3.5" />
                            Add to Playlist
                          </button>
                          {batchPlDropdownOpen && (
                            <div className="absolute right-0 top-9 z-30 w-48 rounded-xl border border-[#E4E4E7] bg-white p-1.5 shadow-xl dark:border-[#24242C] dark:bg-[#0D0D10]">
                              {playlists.map((pl) => (
                                <button
                                  key={pl.id}
                                  type="button"
                                  onClick={() => {
                                    addTracksToPlaylist(pl.id, selectedTrackIds);
                                    setBatchPlDropdownOpen(false);
                                    setSelectedTrackIds([]);
                                  }}
                                  className="block w-full truncate rounded-md px-2.5 py-1.5 text-left text-xs text-[#18181B] hover:bg-[#F4F4F5] dark:text-[#F4F4F5] dark:hover:bg-[#141418]"
                                >
                                  {pl.name}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            setBatchPatch({ artist: '', album: '', genre: '', language: '' });
                            setBatchEditModalOpen(true);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] dark:border-[#24242C] dark:bg-[#0D0D10] dark:text-[#F4F4F5]"
                        >
                          <Tag className="h-3.5 w-3.5" />
                          Batch Edit Tags
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            batchUpdateMusicTracks(selectedTrackIds, { isLiked: true });
                            setSelectedTrackIds([]);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] dark:border-[#24242C] dark:bg-[#0D0D10] dark:text-[#F4F4F5]"
                        >
                          <Heart className="h-3.5 w-3.5 text-[#E11D48]" />
                          Like All
                        </button>

                        <button
                          type="button"
                          onClick={() => setSelectedTrackIds([])}
                          className="rounded-lg px-2 py-1 text-xs text-[#71717A] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:text-white"
                        >
                          Clear
                        </button>
                      </div>
                    </div>
                  )}

                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="border-b border-[#E4E4E7] text-[11px] font-medium text-[#71717A] dark:border-[#202026] dark:text-[#A1A1AA]">
                      <tr>
                        <th className="w-8 py-2 pl-2">
                          <input
                            type="checkbox"
                            checked={allVisibleSelected}
                            onChange={(e) =>
                              setSelectedTrackIds(e.target.checked ? filteredTracks.map((t) => t.id) : [])
                            }
                            aria-label="Select all tracks"
                            className="h-3.5 w-3.5 accent-[#E11D48]"
                          />
                        </th>
                        <th className="w-10 py-2">#</th>
                        <th className="py-2 pr-3">Track &amp; Album</th>
                        <th className="hidden py-2 pr-3 lg:table-cell">Audio Spec</th>
                        <th className="hidden py-2 pr-3 xl:table-cell">Genre &amp; Year</th>
                        <th className="hidden py-2 pr-3 text-right sm:table-cell">Plays</th>
                        <th className="py-2 pr-3 text-right">Time</th>
                        <th className="w-36 py-2 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFEFEF] dark:divide-[#18181E]">
                      {filteredTracks.map((track) => {
                        const isCurrent = player.currentTrackId === track.id;
                        const isPlayingNow = isCurrent && player.isPlaying;
                        const isInspected = inspectedTrackId === track.id;
                        const isChecked = selectedTrackIds.includes(track.id);
                        const specStr = [
                          track.codec || 'FLAC',
                          track.bitDepth && track.sampleRateKhz ? `${track.bitDepth}-bit / ${track.sampleRateKhz} kHz` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ');

                        return (
                          <tr
                            key={track.id}
                            onClick={() => setInspectedTrackId(track.id)}
                            className={`group cursor-pointer transition-colors ${
                              isInspected
                                ? 'bg-[#E11D48]/10 dark:bg-[#F43F5E]/14'
                                : isCurrent
                                  ? 'bg-[#E11D48]/5 dark:bg-[#F43F5E]/8'
                                  : 'hover:bg-[#FAFAFA] dark:hover:bg-[#0D0D10]'
                            }`}
                          >
                            <td className="py-2.5 pl-2" onClick={(e) => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => toggleSelectTrack(track.id)}
                                aria-label={`Select ${track.title}`}
                                className="h-3.5 w-3.5 accent-[#E11D48]"
                              />
                            </td>
                            <td className="py-2.5" onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                onClick={() =>
                                  isCurrent ? togglePlayPause() : playTrack(track.id, queueIds, activePlaylist?.name ?? null)
                                }
                                aria-label={isPlayingNow ? `Pause ${track.title}` : `Play ${track.title}`}
                                className="flex h-7 w-7 items-center justify-center rounded-full text-[#71717A] hover:bg-[#E11D48] hover:text-white dark:text-[#A1A1AA]"
                              >
                                {isPlayingNow ? (
                                  <Pause className="h-3.5 w-3.5 text-[#E11D48] group-hover:text-white" />
                                ) : (
                                  <Play className="ml-0.5 h-3.5 w-3.5" />
                                )}
                              </button>
                            </td>
                            <td className="max-w-[260px] py-2.5 pr-3">
                              <div className="flex items-center gap-3">
                                <AlbumArt track={track} size="sm" />
                                <div className="min-w-0">
                                  <p
                                    className={`truncate font-display text-xs font-semibold ${
                                      isCurrent ? 'text-[#E11D48] dark:text-[#FB7185]' : 'text-[#18181B] dark:text-[#F4F4F5]'
                                    }`}
                                  >
                                    {track.title}
                                  </p>
                                  <p className="truncate text-[11px] text-[#71717A] dark:text-[#A1A1AA]">
                                    {track.artist} · {track.album}
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td className="hidden py-2.5 pr-3 font-mono-tabular text-[11px] text-[#71717A] dark:text-[#A1A1AA] lg:table-cell">
                              <p className="truncate">{specStr}</p>
                              <p className="truncate text-[10px] opacity-70">{formatBytes(track.size)}</p>
                            </td>
                            <td className="hidden py-2.5 pr-3 text-[#71717A] dark:text-[#A1A1AA] xl:table-cell">
                              <span>{track.genre}</span>
                              <span className="mx-1.5 opacity-40">·</span>
                              <span className="font-mono-tabular">{track.releaseDate.slice(0, 4)}</span>
                            </td>
                            <td className="hidden py-2.5 pr-3 text-right font-mono-tabular text-[#71717A] dark:text-[#A1A1AA] sm:table-cell">
                              {track.playCount || 0}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono-tabular text-[#71717A] dark:text-[#A1A1AA]">
                              {formatDuration(track.duration)}
                            </td>
                            <td className="relative py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                              <div className="inline-flex items-center justify-end gap-0.5">
                                <button
                                  type="button"
                                  onClick={() => toggleLikeTrack(track.id)}
                                  title={track.isLiked ? 'Unlike' : 'Like Song'}
                                  className={`rounded p-1.5 transition-colors ${
                                    track.isLiked
                                      ? 'text-[#E11D48] dark:text-[#FB7185]'
                                      : 'text-[#71717A] hover:bg-[#EAEAEA] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:bg-[#1C1C22]'
                                  }`}
                                >
                                  <Heart className={`h-3.5 w-3.5 ${track.isLiked ? 'fill-current' : ''}`} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => playNextInQueue(track.id)}
                                  title="Play Next in Queue"
                                  className="rounded p-1.5 text-[#71717A] hover:bg-[#EAEAEA] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:bg-[#1C1C22] dark:hover:text-[#F4F4F5]"
                                >
                                  <ListEnd className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setAddToPlTrackId(addToPlTrackId === track.id ? null : track.id)}
                                  title="Add to playlist"
                                  className="rounded p-1.5 text-[#71717A] hover:bg-[#EAEAEA] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:bg-[#1C1C22] dark:hover:text-[#F4F4F5]"
                                >
                                  <ListPlus className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setInspectedTrackId(track.id)}
                                  title="Open Track Details & Lyrics Editor"
                                  className={`rounded p-1.5 ${
                                    isInspected
                                      ? 'bg-[#E11D48]/15 text-[#E11D48] dark:text-[#FB7185]'
                                      : 'text-[#71717A] hover:bg-[#EAEAEA] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:bg-[#1C1C22] dark:hover:text-[#F4F4F5]'
                                  }`}
                                >
                                  <SlidersHorizontal className="h-3.5 w-3.5" />
                                </button>
                                {activePlaylist ? (
                                  <button
                                    type="button"
                                    onClick={() => removeTrackFromPlaylist(activePlaylist.id, track.id)}
                                    title="Remove from playlist"
                                    className="rounded p-1.5 text-[#71717A] hover:bg-[#FEE2E2] hover:text-[#DC2626] dark:text-[#A1A1AA]"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      deleteMusicTrack(track.id);
                                      if (inspectedTrackId === track.id) setInspectedTrackId(null);
                                    }}
                                    title="Delete track"
                                    className="rounded p-1.5 text-[#71717A] hover:bg-[#FEE2E2] hover:text-[#DC2626] dark:text-[#A1A1AA]"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>

                              {addToPlTrackId === track.id && (
                                <div className="absolute right-0 top-10 z-20 w-48 rounded-xl border border-[#E4E4E7] bg-white p-1.5 text-left shadow-xl dark:border-[#24242C] dark:bg-[#0D0D10]">
                                  <p className="px-2 py-1 text-[10px] font-semibold text-[#71717A]">Add to Playlist</p>
                                  {playlists.map((pl) => {
                                    const already = pl.trackIds.includes(track.id);
                                    return (
                                      <button
                                        key={pl.id}
                                        type="button"
                                        onClick={() => {
                                          if (already) removeTrackFromPlaylist(pl.id, track.id);
                                          else addTracksToPlaylist(pl.id, [track.id]);
                                          setAddToPlTrackId(null);
                                        }}
                                        className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-xs text-[#18181B] hover:bg-[#F4F4F5] dark:text-[#F4F4F5] dark:hover:bg-[#141418]"
                                      >
                                        <span className="truncate">{pl.name}</span>
                                        {already && <Check className="h-3.5 w-3.5 text-[#E11D48]" />}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Docked Right-Hand Spacious Track Detail & Metadata Editor Drawer (No Cramped Popup!) */}
      {draftEdit && (
        <aside className="flex w-full max-w-sm shrink-0 flex-col border-l border-[#E4E4E7] bg-[#FAFAFA] dark:border-[#202026] dark:bg-[#08080A] lg:w-96">
          <div className="flex items-center justify-between border-b border-[#E4E4E7] px-5 py-3.5 dark:border-[#202026]">
            <div>
              <h2 className="font-display text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                Track Details
              </h2>
              <p className="font-mono-tabular text-[11px] text-[#71717A]">
                {formatDuration(draftEdit.duration)} · {formatBytes(draftEdit.size)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setInspectedTrackId(null)}
              aria-label="Close Track Details"
              className="rounded-lg p-1.5 text-[#71717A] hover:bg-[#EAEAEA] hover:text-[#18181B] dark:hover:bg-[#141418] dark:hover:text-[#F4F4F5]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 space-y-5 overflow-y-auto p-5 text-xs">
            {/* Artwork + Quick Playback Hero */}
            <div className="flex items-start gap-4">
              <AlbumArt track={draftEdit} size="xl" />
              <div className="min-w-0 flex-1 space-y-2">
                <p className="font-display text-sm font-semibold leading-snug text-[#18181B] dark:text-[#F4F4F5]">
                  {draftEdit.title}
                </p>
                <p className="truncate text-xs text-[#71717A] dark:text-[#A1A1AA]">
                  {draftEdit.artist} · {draftEdit.album}
                </p>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      player.currentTrackId === draftEdit.id
                        ? togglePlayPause()
                        : playTrack(draftEdit.id, queueIds, activePlaylist?.name ?? null)
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#E11D48] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#BE123C] dark:bg-[#F43F5E]"
                  >
                    {player.currentTrackId === draftEdit.id && player.isPlaying ? (
                      <>
                        <Pause className="h-3.5 w-3.5" />
                        Pause
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5 fill-current" />
                        Play
                      </>
                    )}
                  </button>
                  <input
                    ref={drawerArtworkInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => handleArtworkUpload(e.target.files?.[0], 'drawer')}
                  />
                  <button
                    type="button"
                    onClick={() => drawerArtworkInputRef.current?.click()}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5]"
                  >
                    <ImagePlus className="h-3.5 w-3.5" />
                    Art
                  </button>
                </div>
              </div>
            </div>

            {/* Direct Playlist Membership Toggles */}
            <div className="border-t border-[#E4E4E7] pt-4 dark:border-[#202026]">
              <p className="mb-2 font-display text-[11px] font-semibold text-[#71717A] dark:text-[#A1A1AA]">
                Playlists
              </p>
              <div className="flex flex-wrap gap-1.5">
                {playlists.map((pl) => {
                  const member = pl.trackIds.includes(draftEdit.id);
                  return (
                    <button
                      key={pl.id}
                      type="button"
                      onClick={() =>
                        member
                          ? removeTrackFromPlaylist(pl.id, draftEdit.id)
                          : addTracksToPlaylist(pl.id, [draftEdit.id])
                      }
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        member
                          ? 'border-[#E11D48] bg-[#E11D48]/12 text-[#E11D48] dark:border-[#F43F5E] dark:text-[#FB7185]'
                          : 'border-[#E4E4E7] bg-white text-[#52525B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#A1A1AA]'
                      }`}
                    >
                      {member && <Check className="h-3 w-3" />}
                      {pl.name}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Inline Editable Metadata & File Location Fields */}
            <div className="space-y-3 border-t border-[#E4E4E7] pt-4 dark:border-[#202026]">
              <p className="font-display text-[11px] font-semibold text-[#71717A] dark:text-[#A1A1AA]">
                Metadata &amp; File Path
              </p>

              <label className="block">
                <span className="mb-1 block text-[11px] text-[#71717A]">Track Title</span>
                <input
                  type="text"
                  value={draftEdit.title}
                  onChange={(e) => {
                    setDraftEdit({ ...draftEdit, title: e.target.value });
                    setHasUnsavedChanges(true);
                  }}
                  className="w-full rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 text-xs text-[#18181B] outline-none focus:border-[#E11D48] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5]"
                />
              </label>

              <div className="grid grid-cols-2 gap-2.5">
                <label className="block">
                  <span className="mb-1 block text-[11px] text-[#71717A]">Artist</span>
                  <input
                    type="text"
                    value={draftEdit.artist}
                    onChange={(e) => {
                      setDraftEdit({ ...draftEdit, artist: e.target.value });
                      setHasUnsavedChanges(true);
                    }}
                    className="w-full rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 text-xs text-[#18181B] outline-none focus:border-[#E11D48] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5]"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11px] text-[#71717A]">Album</span>
                  <input
                    type="text"
                    value={draftEdit.album}
                    onChange={(e) => {
                      setDraftEdit({ ...draftEdit, album: e.target.value });
                      setHasUnsavedChanges(true);
                    }}
                    className="w-full rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 text-xs text-[#18181B] outline-none focus:border-[#E11D48] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5]"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11px] text-[#71717A]">Genre</span>
                  <input
                    type="text"
                    value={draftEdit.genre}
                    onChange={(e) => {
                      setDraftEdit({ ...draftEdit, genre: e.target.value });
                      setHasUnsavedChanges(true);
                    }}
                    className="w-full rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 text-xs text-[#18181B] outline-none focus:border-[#E11D48] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5]"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11px] text-[#71717A]">Language</span>
                  <input
                    type="text"
                    value={draftEdit.language}
                    onChange={(e) => {
                      setDraftEdit({ ...draftEdit, language: e.target.value });
                      setHasUnsavedChanges(true);
                    }}
                    className="w-full rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 text-xs text-[#18181B] outline-none focus:border-[#E11D48] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5]"
                  />
                </label>
              </div>

              <label className="block">
                <span className="mb-1 block text-[11px] text-[#71717A]">Release Date</span>
                <input
                  type="date"
                  value={draftEdit.releaseDate}
                  onChange={(e) => {
                    setDraftEdit({ ...draftEdit, releaseDate: e.target.value });
                    setHasUnsavedChanges(true);
                  }}
                  className="w-full rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 font-mono-tabular text-xs text-[#18181B] outline-none focus:border-[#E11D48] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5]"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-[11px] text-[#71717A]">File Name</span>
                <input
                  type="text"
                  value={draftEdit.fileName}
                  onChange={(e) => {
                    setDraftEdit({ ...draftEdit, fileName: e.target.value });
                    setHasUnsavedChanges(true);
                  }}
                  className="w-full rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 font-mono-tabular text-xs text-[#18181B] outline-none focus:border-[#E11D48] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5]"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-[11px] text-[#71717A]">NAS Folder Path</span>
                <input
                  type="text"
                  value={draftEdit.folderPath}
                  onChange={(e) => {
                    setDraftEdit({ ...draftEdit, folderPath: e.target.value });
                    setHasUnsavedChanges(true);
                  }}
                  className="w-full rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 font-mono-tabular text-xs text-[#18181B] outline-none focus:border-[#E11D48] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5]"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-[11px] text-[#71717A]">Notes / Description</span>
                <textarea
                  rows={2}
                  value={draftEdit.description}
                  onChange={(e) => {
                    setDraftEdit({ ...draftEdit, description: e.target.value });
                    setHasUnsavedChanges(true);
                  }}
                  className="w-full rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 text-xs text-[#18181B] outline-none focus:border-[#E11D48] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5]"
                />
              </label>

              {/* Synchronized Lyrics (.lrc) Editor */}
              <div className="border-t border-[#E4E4E7] pt-3 dark:border-[#202026]">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="font-display text-[11px] font-semibold text-[#71717A] dark:text-[#A1A1AA]">
                    Synchronized Lyrics (.lrc)
                  </span>
                  <input
                    ref={lrcFileInputRef}
                    type="file"
                    accept=".lrc,.txt"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      void f.text().then((txt) => {
                        setDraftEdit((prev) => (prev ? { ...prev, lyrics: txt } : prev));
                        setHasUnsavedChanges(true);
                      });
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => lrcFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1 rounded border border-[#E4E4E7] bg-white px-2 py-0.5 text-[10px] font-medium text-[#52525B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#A1A1AA]"
                  >
                    <FileText className="h-3 w-3" />
                    Import .lrc
                  </button>
                </div>
                <textarea
                  rows={5}
                  value={draftEdit.lyrics || ''}
                  placeholder="[00:12.00] Paste time-synced .lrc lyrics here..."
                  onChange={(e) => {
                    setDraftEdit({ ...draftEdit, lyrics: e.target.value });
                    setHasUnsavedChanges(true);
                  }}
                  className="w-full rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 font-mono-tabular text-[11px] text-[#18181B] outline-none focus:border-[#E11D48] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5]"
                />
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-[#E4E4E7] bg-white px-5 py-3 dark:border-[#202026] dark:bg-[#08080A]">
            <button
              type="button"
              onClick={() => {
                deleteMusicTrack(draftEdit.id);
                setInspectedTrackId(null);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[#DC2626]/30 px-2.5 py-1.5 text-xs font-medium text-[#DC2626] hover:bg-[#FEE2E2]/60 dark:text-[#F87171] dark:hover:bg-[#DC2626]/15"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </button>
            <button
              type="button"
              disabled={!hasUnsavedChanges}
              onClick={() => {
                updateMusicTrack(draftEdit.id, draftEdit);
                setHasUnsavedChanges(false);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#E11D48] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#BE123C] disabled:opacity-40 dark:bg-[#F43F5E]"
            >
              <Save className="h-3.5 w-3.5" />
              Save Changes
            </button>
          </div>
        </aside>
      )}

      {/* Upload Audio + Real ID3 / Duration + Catalog Lookup Modal */}
      {uploadDrafts && activeDraft && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
          onClick={() => {
            if (!isUploading) closeUploadModal();
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#E4E4E7] bg-white shadow-2xl dark:border-[#202026] dark:bg-[#0D0D10]"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E4E7] bg-[#FAFAFA] px-5 py-3.5 dark:border-[#202026] dark:bg-[#08080A]">
              <div>
                <h2 className="font-display text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                  Upload Audio &amp; Review Metadata ({uploadDrafts.length} {uploadDrafts.length === 1 ? 'file' : 'files'})
                </h2>
                <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">
                  Embedded ID3 tags &amp; duration inspected. Use Batch Lookup to auto-match or remove unmatched tracks.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {uploadDrafts.length > 1 && (
                  <>
                    <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1 text-[11px] text-[#52525B] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#A1A1AA]">
                      <input
                        type="checkbox"
                        checked={autoRemoveUnmatched}
                        disabled={Boolean(batchLookupProgress) || isUploading}
                        onChange={(e) => setAutoRemoveUnmatched(e.target.checked)}
                        className="accent-[#E11D48]"
                      />
                      Auto-remove not found
                    </label>
                    <button
                      type="button"
                      disabled={isUploading}
                      onClick={() => void handleBatchLookupCatalog()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#E11D48]/12 px-2.5 py-1.5 text-xs font-medium text-[#E11D48] hover:bg-[#E11D48]/20 disabled:opacity-50 dark:text-[#FB7185]"
                    >
                      {batchLookupProgress ? (
                        <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      {batchLookupProgress
                        ? `Stop (${batchLookupProgress.current}/${batchLookupProgress.total})`
                        : 'Batch Lookup'}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  disabled={isUploading}
                  onClick={() => closeUploadModal()}
                  className="rounded p-1 text-[#71717A] hover:bg-[#EAEAEA] disabled:opacity-40 dark:hover:bg-[#141418]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-5 md:flex-row md:gap-6">
              <div className="mb-4 space-y-4 md:mb-0 md:w-72 md:shrink-0">
                {uploadDrafts.length > 1 && (() => {
                  const notFoundCount = uploadDrafts.filter((d) => d.lookupStatus === 'not_found').length;
                  const dupCount = uploadDrafts.filter((d) => d.duplicateMatch?.duplicate && !d.allowDuplicate).length;
                  return (
                    <div>
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <p className="text-[11px] font-semibold text-[#71717A] dark:text-[#A1A1AA]">
                          Staged Files ({uploadDrafts.length})
                        </p>
                      </div>
                      <div className="max-h-56 space-y-1 overflow-y-auto pr-0.5">
                        {uploadDrafts.map((d, idx) => (
                          <div
                            key={d.id}
                            className={`flex items-center gap-1 rounded-lg px-2 py-1 text-xs ${
                              idx === activeDraftIdx
                                ? 'bg-[#E11D48] font-medium text-white'
                                : 'bg-[#FAFAFA] text-[#18181B] hover:bg-[#F4F4F5] dark:bg-[#000000] dark:text-[#F4F4F5]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setActiveDraftIdx(idx);
                                setCatalogMatches([]);
                              }}
                              className="flex min-w-0 flex-1 items-center justify-between gap-1.5 py-0.5 text-left"
                            >
                              <span className="truncate">{d.title}</span>
                              <span className="flex shrink-0 items-center gap-1">
                                {d.lookupStatus === 'looking_up' && <LoaderCircle className="h-3 w-3 animate-spin" />}
                                {d.lookupStatus === 'matched' && (
                                  <Check className={`h-3 w-3 ${idx === activeDraftIdx ? 'text-white' : 'text-[#16A34A]'}`} />
                                )}
                                {d.lookupStatus === 'not_found' && (
                                  <span
                                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                      idx === activeDraftIdx
                                        ? 'bg-white/25 text-white'
                                        : 'bg-[#F43F5E]/15 text-[#E11D48] dark:text-[#FB7185]'
                                    }`}
                                  >
                                    Not found
                                  </span>
                                )}
                                {d.duplicateMatch?.duplicate && !d.allowDuplicate && (
                                  <span className="rounded bg-[#F59E0B]/25 px-1.5 py-0.5 text-[10px] font-semibold text-[#FBBF24]">
                                    Dup
                                  </span>
                                )}
                              </span>
                            </button>
                            <button
                              type="button"
                              title="Remove from queue"
                              disabled={isUploading || Boolean(batchLookupProgress)}
                              onClick={() => removeDraftsWhere((item) => item.id === d.id)}
                              className={`shrink-0 rounded p-0.5 disabled:opacity-40 ${
                                idx === activeDraftIdx ? 'hover:bg-white/20' : 'text-[#71717A] hover:text-[#E11D48]'
                              }`}
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                      {(notFoundCount > 0 || dupCount > 0) && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {notFoundCount > 0 && (
                            <button
                              type="button"
                              disabled={isUploading || Boolean(batchLookupProgress)}
                              onClick={() => removeDraftsWhere((item) => item.lookupStatus === 'not_found')}
                              className="inline-flex items-center gap-1 rounded-md border border-[#F43F5E]/30 bg-[#F43F5E]/10 px-2 py-1 text-[11px] font-medium text-[#E11D48] hover:bg-[#F43F5E]/20 disabled:opacity-40 dark:text-[#FB7185]"
                            >
                              <Trash2 className="h-3 w-3" />
                              Remove Not Found ({notFoundCount})
                            </button>
                          )}
                          {dupCount > 0 && (
                            <button
                              type="button"
                              disabled={isUploading || Boolean(batchLookupProgress)}
                              onClick={() =>
                                removeDraftsWhere((item) => Boolean(item.duplicateMatch?.duplicate && !item.allowDuplicate))
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-2 py-1 text-[11px] font-medium text-[#B45309] hover:bg-[#F59E0B]/20 disabled:opacity-40 dark:text-[#FBBF24]"
                            >
                              <Trash2 className="h-3 w-3" />
                              Remove Duplicates ({dupCount})
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}

                <div className="rounded-xl border border-[#E4E4E7] bg-[#FAFAFA] p-3 dark:border-[#202026] dark:bg-[#08080A]">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="font-display text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                      Catalog Lookup
                    </span>
                    <button
                      type="button"
                      disabled={isLookingUp || Boolean(batchLookupProgress) || isUploading}
                      onClick={() => void handleLookupCatalog(activeDraft)}
                      className="inline-flex items-center gap-1 rounded-md bg-[#E11D48]/12 px-2 py-1 text-[11px] font-medium text-[#E11D48] hover:bg-[#E11D48]/20 disabled:opacity-50 dark:text-[#FB7185]"
                    >
                      {isLookingUp ? <LoaderCircle className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                      {isLookingUp ? 'Looking up…' : 'Lookup'}
                    </button>
                  </div>
                  <div className="space-y-1.5">
                    {activeDraft.lookupStatus === 'not_found' && catalogMatches.length === 0 && (
                      <div className="rounded-lg border border-[#F43F5E]/30 bg-[#F43F5E]/8 p-2 text-[11px]">
                        <p className="font-medium text-[#E11D48] dark:text-[#FB7185]">
                          Not found in AcoustID, iTunes, Deezer, or MusicBrainz.
                        </p>
                        <button
                          type="button"
                          disabled={isUploading}
                          onClick={() => removeDraftsWhere((item) => item.id === activeDraft.id)}
                          className="mt-1.5 inline-flex items-center gap-1 rounded bg-[#E11D48] px-2 py-1 text-[11px] font-medium text-white hover:bg-[#BE123C]"
                        >
                          <Trash2 className="h-3 w-3" />
                          Delete from queue
                        </button>
                      </div>
                    )}
                    {activeDraft.lookupStatus !== 'not_found' && catalogMatches.length === 0 && (
                      <p className="text-[11px] text-[#71717A]">
                        {activeDraft.metadataProvider
                          ? `Matched via ${activeDraft.metadataProvider}. Click Lookup to re-check.`
                          : 'Search the NAS metadata provider to find a match.'}
                      </p>
                    )}
                    {catalogMatches.map((sug, idx) => (
                      <button
                        key={`${sug.externalId || sug.title}-${idx}`}
                        type="button"
                        disabled={isUploading}
                        onClick={() => {
                          const patch: Partial<PendingTrackDraft> = {
                            title: sug.title,
                            artist: sug.artist,
                            album: sug.album,
                            language: sug.language,
                            genre: sug.genre,
                            releaseDate: sug.releaseDate,
                            description: sug.description,
                            artworkUrl: sug.artworkUrl,
                            metadataProvider: sug.metadataProvider,
                            externalId: sug.externalId,
                            duplicateMatch: sug.duplicateMatch ?? activeDraft.duplicateMatch,
                          };
                          updateActiveDraft(patch);
                          void verifyDraftDuplicate(activeDraft.id, patch);
                        }}
                        className="block w-full rounded-lg border border-[#E4E4E7] bg-white p-2 text-left transition-colors hover:border-[#E11D48] disabled:opacity-50 dark:border-[#202026] dark:bg-[#0D0D10]"
                      >
                        <p className="truncate text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">{sug.title}</p>
                        <p className="truncate text-[11px] text-[#71717A]">
                          {sug.artist} · {sug.genre}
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
                  onRemoveDraft={() => removeDraftsWhere((item) => item.id === activeDraft.id)}
                />
                <div className="flex items-center gap-4">
                  <AlbumArt
                    track={{ title: activeDraft.title, artist: activeDraft.artist, artworkUrl: activeDraft.artworkUrl, accentSeed: '#18181B' }}
                    size="md"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate font-mono-tabular text-xs text-[#71717A] dark:text-[#A1A1AA]">
                        {activeDraft.fileName} · {formatBytes(activeDraft.size)} · {formatDuration(activeDraft.duration)}
                      </p>
                      <button
                        type="button"
                        disabled={isUploading || Boolean(batchLookupProgress)}
                        onClick={() => removeDraftsWhere((item) => item.id === activeDraft.id)}
                        className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-[#71717A] hover:bg-[#F4F4F5] hover:text-[#E11D48] disabled:opacity-40 dark:hover:bg-[#141418]"
                      >
                        <Trash2 className="h-3 w-3" />
                        Remove
                      </button>
                    </div>
                    {activeDraft.extractedFromId3 && (
                      <p className="mt-0.5 text-[11px] font-medium text-[#16A34A] dark:text-[#4ADE80]">
                        ID3 tags &amp; duration inspected from local audio file
                      </p>
                    )}
                    <input
                      ref={artworkInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => handleArtworkUpload(e.target.files?.[0], 'draft')}
                    />
                    <button
                      type="button"
                      onClick={() => artworkInputRef.current?.click()}
                      className="mt-1.5 inline-flex items-center gap-1.5 rounded-md border border-[#E4E4E7] bg-[#FAFAFA] px-2.5 py-1 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#141418] dark:text-[#F4F4F5]"
                    >
                      <ImagePlus className="h-3.5 w-3.5" />
                      Choose Custom Artwork
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1 block text-[#71717A]">Track Title</span>
                    <input
                      type="text"
                      value={activeDraft.title}
                      onChange={(e) => updateActiveDraft({ title: e.target.value })}
                      className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-2.5 py-1.5 text-[#18181B] dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5]"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[#71717A]">Artist</span>
                    <input
                      type="text"
                      value={activeDraft.artist}
                      onChange={(e) => updateActiveDraft({ artist: e.target.value })}
                      className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-2.5 py-1.5 text-[#18181B] dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5]"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[#71717A]">Album</span>
                    <input
                      type="text"
                      value={activeDraft.album}
                      onChange={(e) => updateActiveDraft({ album: e.target.value })}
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
                  <span className="mb-1 block text-[#71717A]">Library Folder</span>
                  <input
                    type="text"
                    value={activeDraft.folderPath}
                    onChange={(e) => updateActiveDraft({ folderPath: e.target.value })}
                    className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-2.5 py-1.5 font-mono-tabular text-[#18181B] dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5]"
                  />
                </label>

                <label className="block">
                  <span className="mb-1 block text-[#71717A]">Description</span>
                  <textarea
                    rows={2}
                    value={activeDraft.description}
                    onChange={(e) => updateActiveDraft({ description: e.target.value })}
                    className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-2.5 py-1.5 text-[#18181B] dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5]"
                  />
                </label>

                <div>
                  <span className="mb-1.5 block text-[#71717A]">Assign to Playlists</span>
                  <div className="flex flex-wrap gap-2">
                    {playlists.map((pl) => {
                      const checked = activeDraft.playlistIds.includes(pl.id);
                      return (
                        <label
                          key={pl.id}
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-2.5 py-1 text-xs dark:border-[#202026] dark:bg-[#000000]"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              updateActiveDraft({
                                playlistIds: checked
                                  ? activeDraft.playlistIds.filter((id) => id !== pl.id)
                                  : [...activeDraft.playlistIds, pl.id],
                              })
                            }
                            className="accent-[#E11D48]"
                          />
                          <span>{pl.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            <MediaUploadStatus
              uploading={isUploading}
              progress={uploadProgress}
              error={uploadError}
              barColorClass="bg-[#E11D48]"
            />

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
                disabled={isUploading || Boolean(batchLookupProgress)}
                onClick={() => void handleSubmitUploads()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#E11D48] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#BE123C] disabled:cursor-not-allowed disabled:opacity-60"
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
                    Save {uploadDrafts.length} {uploadDrafts.length === 1 ? 'Track' : 'Tracks'}
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create / Rename Playlist Modal */}
      {playlistModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
          onClick={() => setPlaylistModal(null)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={async (e) => {
              e.preventDefault();
              if (!playlistNameInput.trim()) return;
              if (playlistModal.mode === 'create') {
                try {
                  const pl = await createPlaylist(playlistNameInput);
                  setNavView('playlist');
                  setSelectedPlaylistId(pl.id);
                } catch (error) {
                  pushToast({
                    tone: 'error',
                    title: 'Create playlist failed',
                    description: error instanceof Error ? error.message : 'The NAS API could not create the playlist.',
                  });
                  return;
                }
              } else if (playlistModal.playlist) {
                renamePlaylist(playlistModal.playlist.id, playlistNameInput);
              }
              setPlaylistModal(null);
            }}
            className="w-full max-w-sm rounded-2xl border border-[#E4E4E7] bg-white p-5 shadow-2xl dark:border-[#202026] dark:bg-[#0D0D10]"
          >
            <h3 className="font-display text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
              {playlistModal.mode === 'create' ? 'Create Playlist' : 'Rename Playlist'}
            </h3>
            <div className="mt-3 space-y-3 text-xs">
              <label className="block">
                <span className="mb-1 block text-[#71717A]">Playlist Name</span>
                <input
                  autoFocus
                  type="text"
                  value={playlistNameInput}
                  onChange={(e) => setPlaylistNameInput(e.target.value)}
                  placeholder="e.g. Late Night Studio"
                  className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-2 text-sm text-[#18181B] outline-none focus:border-[#E11D48] dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5]"
                />
              </label>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPlaylistModal(null)}
                className="rounded-lg border border-[#E4E4E7] px-3 py-1.5 text-xs font-medium text-[#52525B] dark:border-[#202026] dark:text-[#A1A1AA]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#E11D48] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#BE123C]"
              >
                {playlistModal.mode === 'create' ? 'Create Playlist' : 'Save Name'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Batch Edit Tags Modal */}
      {batchEditModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
          onClick={() => setBatchEditModalOpen(false)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              const patch: Partial<MusicTrack> = {};
              if (batchPatch.artist.trim()) patch.artist = batchPatch.artist.trim();
              if (batchPatch.album.trim()) patch.album = batchPatch.album.trim();
              if (batchPatch.genre.trim()) patch.genre = batchPatch.genre.trim();
              if (batchPatch.language.trim()) patch.language = batchPatch.language.trim();
              if (Object.keys(patch).length > 0) {
                batchUpdateMusicTracks(selectedTrackIds, patch);
              }
              setBatchEditModalOpen(false);
              setSelectedTrackIds([]);
            }}
            className="w-full max-w-sm rounded-2xl border border-[#E4E4E7] bg-white p-5 shadow-2xl dark:border-[#202026] dark:bg-[#0D0D10]"
          >
            <h3 className="font-display text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
              Batch Edit {selectedTrackIds.length} Tracks
            </h3>
            <p className="mt-0.5 text-xs text-[#71717A]">Leave fields blank to keep existing values.</p>
            <div className="mt-3 space-y-2.5 text-xs">
              <label className="block">
                <span className="mb-1 block text-[#71717A]">Artist</span>
                <input
                  type="text"
                  value={batchPatch.artist}
                  onChange={(e) => setBatchPatch((p) => ({ ...p, artist: e.target.value }))}
                  placeholder="Keep unchanged"
                  className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-1.5 text-[#18181B] outline-none focus:border-[#E11D48] dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5]"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[#71717A]">Album</span>
                <input
                  type="text"
                  value={batchPatch.album}
                  onChange={(e) => setBatchPatch((p) => ({ ...p, album: e.target.value }))}
                  placeholder="Keep unchanged"
                  className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-1.5 text-[#18181B] outline-none focus:border-[#E11D48] dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5]"
                />
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <label className="block">
                  <span className="mb-1 block text-[#71717A]">Genre</span>
                  <input
                    type="text"
                    value={batchPatch.genre}
                    onChange={(e) => setBatchPatch((p) => ({ ...p, genre: e.target.value }))}
                    placeholder="Keep unchanged"
                    className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-1.5 text-[#18181B] outline-none focus:border-[#E11D48] dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5]"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[#71717A]">Language</span>
                  <input
                    type="text"
                    value={batchPatch.language}
                    onChange={(e) => setBatchPatch((p) => ({ ...p, language: e.target.value }))}
                    placeholder="Keep unchanged"
                    className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-1.5 text-[#18181B] outline-none focus:border-[#E11D48] dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5]"
                  />
                </label>
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBatchEditModalOpen(false)}
                className="rounded-lg border border-[#E4E4E7] px-3 py-1.5 text-xs font-medium text-[#52525B] dark:border-[#202026] dark:text-[#A1A1AA]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#E11D48] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#BE123C]"
              >
                Apply to {selectedTrackIds.length} Tracks
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
