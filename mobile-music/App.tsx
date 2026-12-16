import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text as NativeText,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Slider from '@react-native-community/slider';
import { useAudioPlayer, useAudioPlayerStatus, setAudioModeAsync } from 'expo-audio';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';

import { Album, ApiConfig, MusicApi, Playlist, Track } from './src/musicApi';
import { MUSIC_API_URL } from './src/config';
import { getColors, AppColors } from './src/theme';
import { Artwork, getStartingLetter } from './src/components/Artwork';
import {
  buildListenNowMixes,
  buildSmartQueue,
  formatTotalDuration,
  formatTrackDuration,
  getDistinctGenres,
  getDistinctLanguages,
  getSuggestedNextTracks,
  parseLrcLyrics,
  shuffleRemainingQueue,
  trackMatchesFilters,
} from './src/recommendations';
import {
  clearOfflineCache,
  downloadTrackForOffline,
  formatOfflineBytes,
  isOfflineSupported,
  loadOfflineManifest,
  OfflineTrackEntry,
  removeOfflineTrack,
} from './src/offlineCache';

type Tab = 'ListenNow' | 'Library' | 'Search';
type LibrarySubScreen =
  | 'LibraryHome'
  | 'Playlists'
  | 'PlaylistDetail'
  | 'Artists'
  | 'ArtistDetail'
  | 'Songs'
  | 'Favorites'
  | 'Downloaded'
  | 'AlbumDetail';

type SortOption = 'Title' | 'Recently Added' | 'Newest First' | 'Oldest First';
type RepeatMode = 'off' | 'all' | 'one';
type QueueTab = 'upnext' | 'history';
type SleepTimerOption = 0 | 5 | 15 | 30 | 45 | 'end_of_track';

type LibraryCategoryItem = {
  id: 'playlists' | 'artists' | 'albums' | 'songs' | 'favorites' | 'downloaded';
  title: string;
  icon: 'list' | 'mic' | 'albums' | 'musical-note' | 'heart' | 'cloud-download';
  checked: boolean;
};

const DEFAULT_LIBRARY_CATEGORIES: LibraryCategoryItem[] = [
  { id: 'playlists', title: 'Playlists', icon: 'list', checked: true },
  { id: 'artists', title: 'Artists', icon: 'mic', checked: true },
  { id: 'albums', title: 'Albums', icon: 'albums', checked: true },
  { id: 'songs', title: 'Songs', icon: 'musical-note', checked: true },
  { id: 'favorites', title: 'Favorites', icon: 'heart', checked: true },
  { id: 'downloaded', title: 'Downloaded', icon: 'cloud-download', checked: true },
];

type SavedSession = {
  trackId: string;
  queueIds: string[];
  positionSec: number;
  shuffle?: boolean;
  repeatMode?: RepeatMode;
  autoPlay?: boolean;
};

const TRACK_ROW_HEIGHT = 60;

const ALPHABET_SCRUBBER = [
  '.', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M',
  'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z', '#', '?',
];

const STORAGE_KEYS = {
  config: 'sonora.api.config',
  playlists: 'sonora.playlists',
  favorites: 'sonora.favorites',
  recent: 'sonora.recent',
  theme: 'sonora.theme',
  session: 'sonora.session',
  libraryCategories: 'sonora.libraryCategories',
  recentSearches: 'sonora.recentSearches',
};

const SYSTEM_FONT_FAMILY = Platform.select({
  ios: 'System',
  android: 'sans-serif',
  web: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
});

function Text(props: React.ComponentProps<typeof NativeText>) {
  return <NativeText {...props} style={[{ fontFamily: SYSTEM_FONT_FAMILY }, props.style]} />;
}

export default function App() {
  return (
    <SafeAreaProvider>
      <MainApp />
    </SafeAreaProvider>
  );
}

function MainApp() {
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();

  // Responsive artwork size for the Now Playing full screen modal
  const NOW_PLAYING_ARTWORK_SIZE = Math.min(
    windowWidth - 52,
    windowHeight * 0.42,
    340
  );

  // ============================================================
  // THEME STATE
  // ============================================================
  const [isDarkTheme, setIsDarkTheme] = useState(true);
  const C: AppColors = useMemo(() => getColors(isDarkTheme), [isDarkTheme]);

  function toggleTheme() {
    const next = !isDarkTheme;
    setIsDarkTheme(next);
    void AsyncStorage.setItem(STORAGE_KEYS.theme, next ? 'dark' : 'light');
  }

  // ============================================================
  // NAVIGATION STATE
  // ============================================================
  const [activeTab, setActiveTab] = useState<Tab>('ListenNow');
  const [libraryScreen, setLibraryScreen] = useState<LibrarySubScreen>('LibraryHome');
  const [selectedPlaylist, setSelectedPlaylist] = useState<Playlist | null>(null);
  const [selectedArtist, setSelectedArtist] = useState<string | null>(null);
  const [selectedAlbum, setSelectedAlbum] = useState<Album | null>(null);
  const [isLibraryEditing, setIsLibraryEditing] = useState(false);

  // ============================================================
  // MODALS & POPUPS
  // ============================================================
  const [isNowPlayingOpen, setIsNowPlayingOpen] = useState(false);
  const [isServerSettingsOpen, setIsServerSettingsOpen] = useState(false);
  const [isNewPlaylistOpen, setIsNewPlaylistOpen] = useState(false);
  const [isAddToPlaylistOpen, setIsAddToPlaylistOpen] = useState(false);
  const [isRenamePlaylistOpen, setIsRenamePlaylistOpen] = useState(false);
  const [isSortOpen, setIsSortOpen] = useState(false);
  const [isContextMenuOpen, setIsContextMenuOpen] = useState(false);
  const [contextMenuTrack, setContextMenuTrack] = useState<Track | null>(null);
  const [showQueue, setShowQueue] = useState(false);

  // ============================================================
  // FORM STATES
  // ============================================================
  const [newPlaylistTitle, setNewPlaylistTitle] = useState('');
  const [newPlaylistDescription, setNewPlaylistDescription] = useState('');
  const [renamePlaylistTitle, setRenamePlaylistTitle] = useState('');
  const [sortOption, setSortOption] = useState<SortOption>('Title');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedLanguage, setSelectedLanguage] = useState('All');
  const [selectedGenre, setSelectedGenre] = useState('All');
  const [playlistSearchQuery, setPlaylistSearchQuery] = useState('');
  const [serverUrl, setServerUrl] = useState(MUSIC_API_URL);
  const [serverStatusMessage, setServerStatusMessage] = useState('');
  const [isConnectingServer, setIsConnectingServer] = useState(false);
  const [isLibraryLoading, setIsLibraryLoading] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showBrandSplash, setShowBrandSplash] = useState(true);
  const [saveQueueToNewPlaylist, setSaveQueueToNewPlaylist] = useState(false);

  // ============================================================
  // REAL MUSIC & PLAYBACK STATE (No mock data)
  // ============================================================
  const [tracks, setTracks] = useState<Track[]>([]);
  const [albums, setAlbums] = useState<Album[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [favorites, setFavorites] = useState<Track[]>([]);
  const [recentTracks, setRecentTracks] = useState<Track[]>([]);
  const [queue, setQueue] = useState<Track[]>([]);
  const [unshuffledQueue, setUnshuffledQueue] = useState<Track[]>([]);
  const [currentTrack, setCurrentTrack] = useState<Track | null>(null);
  const [hasStartedPlayback, setHasStartedPlayback] = useState(false);
  const [savedResumePositionSec, setSavedResumePositionSec] = useState(0);
  const [shuffle, setShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('off');
  const [autoPlay, setAutoPlay] = useState(true);
  const [queueTab, setQueueTab] = useState<QueueTab>('upnext');
  const [suggestionSeed, setSuggestionSeed] = useState(0);
  const [activeScrubLetter, setActiveScrubLetter] = useState<string | null>(null);
  const [skippedIds, setSkippedIds] = useState<string[]>([]);
  const [isSeeking, setIsSeeking] = useState(false);
  const [seekPreviewSec, setSeekPreviewSec] = useState(0);
  const [playbackSourceLabel, setPlaybackSourceLabel] = useState('Smart Mix');
  const [nowPlayingTab, setNowPlayingTab] = useState<'artwork' | 'lyrics'>('artwork');
  const [sleepTimerOption, setSleepTimerOption] = useState<SleepTimerOption>(0);
  const [sleepEndsAt, setSleepEndsAt] = useState<number | null>(null);
  const [sleepRemainingLabel, setSleepRemainingLabel] = useState<string | null>(null);
  const [isSleepTimerOpen, setIsSleepTimerOpen] = useState(false);
  const [offlineMap, setOfflineMap] = useState<Record<string, OfflineTrackEntry>>({});
  const [downloadingIds, setDownloadingIds] = useState<string[]>([]);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [volume, setVolume] = useState(0.85);
  const [client, setClient] = useState<MusicApi | null>(null);
  const [isConnected, setIsConnected] = useState(false);

  const songsFlatListRef = useRef<FlatList<Track> | null>(null);
  const scrubberLayoutRef = useRef<{ height: number }>({ height: 0 });
  const savedSessionRef = useRef<SavedSession | null>(null);
  const lastSessionSaveAtRef = useRef(0);
  const lockScreenActiveRef = useRef(false);
  const miniSwipeX = useRef(new Animated.Value(0)).current;
  const nowPlayingDragY = useRef(new Animated.Value(0)).current;
  const lyricsScrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const playNextRef = useRef<(fromAutoFinish?: boolean) => Promise<void>>(async () => {});
  const playPrevRef = useRef<() => Promise<void>>(async () => {});

  // Editable Library Categories
  const [libraryCategories, setLibraryCategories] = useState<LibraryCategoryItem[]>(DEFAULT_LIBRARY_CATEGORIES);

  // Audio Player Hook
  const player = useAudioPlayer(null, { updateInterval: 500 });
  const playback = useAudioPlayerStatus(player);

  // Configure audio session on mount
  useEffect(() => {
    const splashTimer = setTimeout(() => setShowBrandSplash(false), 2000);
    void setAudioModeAsync({
      playsInSilentMode: true,
      shouldPlayInBackground: true,
      interruptionMode: 'doNotMix',
    });
    void initializeAppAndLoadServer();
    return () => clearTimeout(splashTimer);
  }, []);

  // Activate lock screen controls once and update metadata on track change
  useEffect(() => {
    if (!currentTrack || !hasStartedPlayback) {
      if (lockScreenActiveRef.current) {
        try { player.clearLockScreenControls(); } catch {}
        lockScreenActiveRef.current = false;
      }
      return;
    }
    const metadata = {
      title: currentTrack.title,
      artist: currentTrack.artist,
      albumTitle: currentTrack.album,
      artworkUrl: currentTrack.coverArt,
    };
    try {
      if (!lockScreenActiveRef.current) {
        player.setActiveForLockScreen(true, metadata, {
          showNextTrack: true,
          showPreviousTrack: true,
          showSeekForward: true,
          showSeekBackward: true,
        });
        lockScreenActiveRef.current = true;
      } else {
        player.updateLockScreenMetadata(metadata);
      }
    } catch {}
  }, [currentTrack, hasStartedPlayback, player]);

  // Auto-advance track or stop on Sleep Timer (end_of_track)
  useEffect(() => {
    if (playback.didJustFinish) {
      if (sleepTimerOption === 'end_of_track') {
        player.pause();
        setSleepTimerOption(0);
        setSleepEndsAt(null);
        setSleepRemainingLabel(null);
        return;
      }
      void playNextTrack(true);
    }
  }, [playback.didJustFinish]);

  // Live countdown for Sleep Timer
  useEffect(() => {
    if (sleepTimerOption === 'end_of_track') {
      setSleepRemainingLabel('End');
      return;
    }
    if (!sleepEndsAt) {
      setSleepRemainingLabel(null);
      return;
    }
    const updateTick = () => {
      const remainingMs = sleepEndsAt - Date.now();
      if (remainingMs <= 0) {
        player.pause();
        setSleepTimerOption(0);
        setSleepEndsAt(null);
        setSleepRemainingLabel(null);
        return;
      }
      const totalSec = Math.ceil(remainingMs / 1000);
      const mins = Math.floor(totalSec / 60);
      const secs = totalSec % 60;
      setSleepRemainingLabel(`${mins}:${String(secs).padStart(2, '0')}`);
    };
    updateTick();
    const timerId = setInterval(updateTick, 1000);
    return () => clearInterval(timerId);
  }, [sleepEndsAt, sleepTimerOption]);

  const parsedLrc = useMemo(
    () => parseLrcLyrics(currentTrack?.lyrics),
    [currentTrack?.lyrics]
  );

  const activeLyricIndex = useMemo(() => {
    if (parsedLrc.length === 0) return -1;
    const t = isSeeking ? seekPreviewSec : playback.currentTime;
    let active = -1;
    for (let i = 0; i < parsedLrc.length; i++) {
      if (parsedLrc[i].timeSec <= t + 0.25) active = i;
      else break;
    }
    return active;
  }, [parsedLrc, playback.currentTime, isSeeking, seekPreviewSec]);

  useEffect(() => {
    if (!isNowPlayingOpen || nowPlayingTab !== 'lyrics' || activeLyricIndex < 0) return;
    lyricsScrollRef.current?.scrollTo({ y: Math.max(0, activeLyricIndex * 40 - 80), animated: true });
  }, [activeLyricIndex, isNowPlayingOpen, nowPlayingTab]);

  useEffect(() => {
    if (playback.error) {
      Alert.alert('Playback Error', playback.error);
    }
  }, [playback.error]);

  function persistSession(positionOverride?: number) {
    if (!currentTrack) return;
    const payload: SavedSession = {
      trackId: currentTrack.id,
      queueIds: queue.map((t) => t.id),
      positionSec: Math.max(0, Math.floor(positionOverride ?? playback.currentTime ?? savedResumePositionSec)),
      shuffle,
      repeatMode,
      autoPlay,
    };
    void AsyncStorage.setItem(STORAGE_KEYS.session, JSON.stringify(payload));
  }

  useEffect(() => {
    if (!currentTrack || !hasStartedPlayback) return;
    const now = Date.now();
    if (!playback.playing || now - lastSessionSaveAtRef.current >= 4000) {
      lastSessionSaveAtRef.current = now;
      persistSession(playback.currentTime);
    }
  }, [currentTrack?.id, playback.playing, playback.currentTime, queue, shuffle, repeatMode, autoPlay, hasStartedPlayback]);

  // ============================================================
  // INITIALIZATION
  // ============================================================
  async function initializeAppAndLoadServer() {
    setIsLibraryLoading(true);
    try {
      // 1. Restore local data & session
      const [
        savedPlaylists,
        savedFavorites,
        savedRecents,
        savedTheme,
        savedSessionRaw,
        savedCategoriesRaw,
        savedSearchesRaw,
        loadedOffline,
      ] = await Promise.all([
        AsyncStorage.getItem(STORAGE_KEYS.playlists),
        AsyncStorage.getItem(STORAGE_KEYS.favorites),
        AsyncStorage.getItem(STORAGE_KEYS.recent),
        AsyncStorage.getItem(STORAGE_KEYS.theme),
        AsyncStorage.getItem(STORAGE_KEYS.session),
        AsyncStorage.getItem(STORAGE_KEYS.libraryCategories),
        AsyncStorage.getItem(STORAGE_KEYS.recentSearches),
        loadOfflineManifest(),
      ]);

      setOfflineMap(loadedOffline);
      if (savedPlaylists) setPlaylists(JSON.parse(savedPlaylists) as Playlist[]);
      if (savedFavorites) setFavorites(JSON.parse(savedFavorites) as Track[]);
      if (savedRecents) setRecentTracks(JSON.parse(savedRecents) as Track[]);
      if (savedTheme) setIsDarkTheme(savedTheme !== 'light');
      if (savedSearchesRaw) {
        try { setRecentSearches(JSON.parse(savedSearchesRaw) as string[]); } catch {}
      }
      if (savedCategoriesRaw) {
        try {
          const parsedCats = JSON.parse(savedCategoriesRaw) as LibraryCategoryItem[];
          const knownIds = new Set(DEFAULT_LIBRARY_CATEGORIES.map((c) => c.id));
          const sanitized = parsedCats
            .filter((c) => knownIds.has(c.id))
            .map((c) => {
              const def = DEFAULT_LIBRARY_CATEGORIES.find((d) => d.id === c.id)!;
              return { ...def, checked: Boolean(c.checked) };
            });
          for (const def of DEFAULT_LIBRARY_CATEGORIES) {
            if (!sanitized.some((c) => c.id === def.id)) sanitized.push(def);
          }
          if (sanitized.length > 0) setLibraryCategories(sanitized);
        } catch {}
      }
      if (savedSessionRaw) {
        try {
          const parsedSession = JSON.parse(savedSessionRaw) as SavedSession;
          savedSessionRef.current = parsedSession;
          if (typeof parsedSession.shuffle === 'boolean') setShuffle(parsedSession.shuffle);
          if (parsedSession.repeatMode === 'off' || parsedSession.repeatMode === 'all' || parsedSession.repeatMode === 'one') {
            setRepeatMode(parsedSession.repeatMode);
          }
          if (typeof parsedSession.autoPlay === 'boolean') setAutoPlay(parsedSession.autoPlay);
        } catch {}
      }

      // 2. Read saved API URL
      let targetUrl = MUSIC_API_URL;
      const savedConfig = await AsyncStorage.getItem(STORAGE_KEYS.config);
      if (savedConfig) {
        try {
          const parsed = JSON.parse(savedConfig) as ApiConfig;
          if (parsed.url && parsed.url.trim()) {
            targetUrl = parsed.url.trim();
          }
        } catch {}
      }
      setServerUrl(targetUrl);

      // 3. Auto-pull from NAS
      if (targetUrl) {
        await connectServer(targetUrl, false);
      }
    } catch {
      // Offline – handled gracefully
    } finally {
      setIsLibraryLoading(false);
    }
  }

  // ============================================================
  // SERVER CONNECTION & REFRESH
  // ============================================================
  async function connectServer(url: string, showFeedback = true): Promise<boolean> {
    const trimmed = url.trim().replace(/\/+$/, '');
    if (!trimmed) {
      setClient(null);
      setIsConnected(false);
      if (showFeedback) setServerStatusMessage('Please enter a server address.');
      return false;
    }
    setIsConnectingServer(true);
    const nextClient = new MusicApi({ url: trimmed });
    try {
      await nextClient.ping();
      const [serverTracks, serverAlbums] = await Promise.all([
        nextClient.allTracks(true),
        nextClient.albums(100),
      ]);
      const serverFavs = await nextClient.favorites().then((items) => items, () => null);
      let playlistSyncError: string | null = null;
      const serverPlaylists = await nextClient.playlists().then(
        (items) => items,
        (error: unknown) => {
          playlistSyncError = error instanceof Error ? error.message : 'Playlist sync failed.';
          return null;
        },
      );

      setClient(nextClient);
      setIsConnected(true);
      setAlbums(serverAlbums);
      setTracks(serverTracks);

      if (serverPlaylists) {
        const savedPlaylists = await AsyncStorage.getItem(STORAGE_KEYS.playlists);
        const localPlaylists = savedPlaylists ? (JSON.parse(savedPlaylists) as Playlist[]).filter(
          (playlist) => !/^\d+$/.test(playlist.id),
        ) : [];
        const mergedPlaylists = [...serverPlaylists, ...localPlaylists];
        setPlaylists(mergedPlaylists);
        await AsyncStorage.setItem(STORAGE_KEYS.playlists, JSON.stringify(mergedPlaylists));
        if (selectedPlaylist) {
          setSelectedPlaylist(mergedPlaylists.find((playlist) => playlist.id === selectedPlaylist.id) ?? null);
        }
      }

      if (serverFavs) {
        setFavorites(serverFavs);
        await AsyncStorage.setItem(STORAGE_KEYS.favorites, JSON.stringify(serverFavs));
      }

      if (!currentTrack && serverTracks.length > 0) {
        const trackMap = new Map(serverTracks.map((t) => [t.id, t]));
        const saved = savedSessionRef.current;
        const restoredTrack = saved?.trackId ? trackMap.get(saved.trackId) : undefined;
        const favIds = new Set((serverFavs ?? favorites).map((t) => t.id));
        if (restoredTrack) {
          const restoredQueue = (saved?.queueIds ?? [])
            .map((id) => trackMap.get(id))
            .filter((t): t is Track => Boolean(t));
          const finalQueue = restoredQueue.length > 0
            ? restoredQueue
            : buildSmartQueue(restoredTrack, serverTracks, recentTracks, favIds, 18);
          setCurrentTrack(restoredTrack);
          setQueue(finalQueue);
          setUnshuffledQueue(finalQueue);
          setSavedResumePositionSec(Math.max(0, saved?.positionSec ?? 0));
        } else {
          const seed = recentTracks.find((t) => trackMap.has(t.id))
            ? trackMap.get(recentTracks.find((t) => trackMap.has(t.id))!.id)!
            : serverTracks[0];
          const smartQueue = buildSmartQueue(seed, serverTracks, recentTracks, favIds, 18);
          setCurrentTrack(seed);
          setQueue(smartQueue);
          setUnshuffledQueue(smartQueue);
          setSavedResumePositionSec(0);
        }
      }

      await AsyncStorage.setItem(
        STORAGE_KEYS.config,
        JSON.stringify({ url: trimmed })
      );

      if (showFeedback || playlistSyncError) {
        setServerStatusMessage(
          `Connected! ${serverTracks.length} tracks, ${serverAlbums.length} albums${serverPlaylists ? `, ${serverPlaylists.length} playlists` : ''}.${playlistSyncError ? ` Playlist sync failed: ${playlistSyncError}` : ''}`
        );
      }
      return true;
    } catch (err) {
      setClient(null);
      setIsConnected(false);
      if (showFeedback) {
        setServerStatusMessage(
          err instanceof Error
            ? `Connection failed: ${err.message}`
            : 'Could not connect to the server.'
        );
      }
      return false;
    } finally {
      setIsConnectingServer(false);
    }
  }

  async function handleRefreshLibrary() {
    if (!serverUrl.trim()) return;
    setIsRefreshing(true);
    client?.clearCache();
    await connectServer(serverUrl, false);
    setIsRefreshing(false);
  }

  // ============================================================
  // PLAYBACK & SMART QUEUE
  // ============================================================
  const favoriteIds = useMemo(() => new Set(favorites.map((t) => t.id)), [favorites]);
  const skippedIdSet = useMemo(() => new Set(skippedIds), [skippedIds]);

  function saveLibraryCategories(next: LibraryCategoryItem[]) {
    setLibraryCategories(next);
    void AsyncStorage.setItem(STORAGE_KEYS.libraryCategories, JSON.stringify(next));
  }

  function moveLibraryCategory(index: number, delta: -1 | 1) {
    const targetIndex = index + delta;
    if (targetIndex < 0 || targetIndex >= libraryCategories.length) return;
    const next = [...libraryCategories];
    const [item] = next.splice(index, 1);
    next.splice(targetIndex, 0, item);
    saveLibraryCategories(next);
  }

  function saveRecentSearch(rawQuery: string) {
    const clean = rawQuery.trim();
    if (!clean) return;
    setRecentSearches((prev) => {
      const next = [clean, ...prev.filter((item) => item.toLowerCase() !== clean.toLowerCase())].slice(0, 10);
      void AsyncStorage.setItem(STORAGE_KEYS.recentSearches, JSON.stringify(next));
      return next;
    });
  }

  function selectSleepTimer(option: SleepTimerOption) {
    setSleepTimerOption(option);
    if (option === 0 || option === 'end_of_track') {
      setSleepEndsAt(null);
    } else {
      setSleepEndsAt(Date.now() + option * 60 * 1000);
    }
    setIsSleepTimerOpen(false);
  }

  async function toggleTrackOffline(track: Track) {
    if (offlineMap[track.id]) {
      const updated = await removeOfflineTrack(track.id, offlineMap);
      setOfflineMap(updated);
      return;
    }
    if (!isOfflineSupported()) {
      Alert.alert('Mobile Only', 'Offline downloads are supported on iOS and Android devices.');
      return;
    }
    const stream = client ? client.streamUrl(track) : track.streamUrl;
    if (!stream) {
      Alert.alert('Download Failed', 'No audio stream available for this track.');
      return;
    }
    setDownloadingIds((prev) => [...prev, track.id]);
    try {
      const updated = await downloadTrackForOffline(track, stream, offlineMap);
      setOfflineMap(updated);
    } catch (error) {
      Alert.alert('Download Failed', error instanceof Error ? error.message : 'Could not download audio file.');
    } finally {
      setDownloadingIds((prev) => prev.filter((id) => id !== track.id));
    }
  }

  async function downloadTracksBatch(batch: Track[]) {
    if (!isOfflineSupported()) {
      Alert.alert('Mobile Only', 'Offline downloads are supported on iOS and Android devices.');
      return;
    }
    const pending = batch.filter((t) => !offlineMap[t.id]);
    if (pending.length === 0) return;
    let latestManifest = offlineMap;
    for (const track of pending) {
      const stream = client ? client.streamUrl(track) : track.streamUrl;
      if (!stream) continue;
      setDownloadingIds((prev) => (prev.includes(track.id) ? prev : [...prev, track.id]));
      try {
        latestManifest = await downloadTrackForOffline(track, stream, latestManifest);
        setOfflineMap(latestManifest);
      } catch {
        // Continue downloading remaining tracks
      } finally {
        setDownloadingIds((prev) => prev.filter((id) => id !== track.id));
      }
    }
  }

  async function handleClearOfflineCache() {
    const empty = await clearOfflineCache();
    setOfflineMap(empty);
  }

  async function playTrack(
    track: Track,
    newQueue?: Track[],
    options?: {
      useSmartQueue?: boolean;
      startAtSec?: number;
      preserveOrder?: boolean;
      forceSequential?: boolean;
      sourceLabel?: string;
    }
  ) {
    try {
      const offlineEntry = offlineMap[track.id];
      const remoteStream = client ? client.streamUrl(track) : track.streamUrl;
      const stream = offlineEntry?.localUri || remoteStream;
      if (!stream) {
        Alert.alert('Cannot Play Track', 'No audio stream available.');
        return;
      }
      if (options?.forceSequential) {
        setShuffle(false);
      }
      if (options?.sourceLabel) {
        setPlaybackSourceLabel(options.sourceLabel);
      } else if (options?.useSmartQueue) {
        setPlaybackSourceLabel('Smart Radio');
      }

      // Stop the old web audio element first. Expo's web player otherwise
      // resumes automatically during replace() when the previous track was playing.
      player.pause();
      player.replace({ uri: stream, name: track.title });
      if (options?.startAtSec && options.startAtSec > 1) {
        try {
          await player.seekTo(options.startAtSec);
        } catch {}
      }
      player.play();
      setHasStartedPlayback(true);
      setSavedResumePositionSec(0);
      setCurrentTrack(track);

      const effectiveShuffle = options?.forceSequential ? false : shuffle;
      let nextUnshuffled: Track[];
      let nextQueue: Track[];
      if (options?.useSmartQueue) {
        const smart = buildSmartQueue(track, tracks.length > 0 ? tracks : [track], recentTracks, favoriteIds, 18, skippedIdSet);
        nextUnshuffled = smart;
        nextQueue = effectiveShuffle && !options?.preserveOrder ? shuffleRemainingQueue(smart, track.id) : smart;
      } else if (newQueue && newQueue.length > 0) {
        nextUnshuffled = newQueue;
        nextQueue = effectiveShuffle && !options?.preserveOrder ? shuffleRemainingQueue(newQueue, track.id) : newQueue;
      } else if (queue.length > 0) {
        const exists = queue.some((item) => item.id === track.id);
        nextQueue = exists ? queue : [track, ...queue];
        nextUnshuffled = unshuffledQueue.length > 0 ? unshuffledQueue : nextQueue;
      } else {
        nextUnshuffled = [track];
        nextQueue = [track];
      }

      setUnshuffledQueue(nextUnshuffled);
      setQueue(nextQueue);

      const nextRecent = [
        track,
        ...recentTracks.filter((t) => t.id !== track.id),
      ].slice(0, 30);
      setRecentTracks(nextRecent);
      void AsyncStorage.setItem(STORAGE_KEYS.recent, JSON.stringify(nextRecent));
    } catch (err) {
      Alert.alert(
        'Playback Error',
        err instanceof Error ? err.message : 'Could not play audio track.'
      );
    }
  }

  function togglePlayback() {
    if (playback.playing) {
      player.pause();
      persistSession(playback.currentTime);
    } else if (currentTrack && !playback.isLoaded) {
      void playTrack(currentTrack, queue, {
        preserveOrder: true,
        startAtSec: savedResumePositionSec > 1 ? savedResumePositionSec : undefined,
      });
    } else {
      player.play();
    }
  }

  function toggleShuffle() {
    const next = !shuffle;
    setShuffle(next);
    if (next) {
      setUnshuffledQueue(queue);
      setQueue(shuffleRemainingQueue(queue, currentTrack?.id));
    } else if (unshuffledQueue.length > 0) {
      const inQueueIds = new Set(queue.map((t) => t.id));
      const restored = unshuffledQueue.filter((t) => inQueueIds.has(t.id));
      const extras = queue.filter((t) => !restored.some((r) => r.id === t.id));
      setQueue([...restored, ...extras]);
    }
  }

  function cycleRepeatMode() {
    setRepeatMode((prev) => (prev === 'off' ? 'all' : prev === 'all' ? 'one' : 'off'));
  }

  function moveQueueItem(fromIndex: number, toIndex: number) {
    if (toIndex < 0 || toIndex >= queue.length || fromIndex === toIndex) return;
    const next = [...queue];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    setQueue(next);
    setUnshuffledQueue(next);
  }

  function removeFromQueue(index: number) {
    const target = queue[index];
    if (!target || target.id === currentTrack?.id) return;
    const next = queue.filter((_, idx) => idx !== index);
    setQueue(next);
    setUnshuffledQueue((prev) => prev.filter((item) => item.id !== target.id));
  }

  function clearUpNextQueue() {
    if (!currentTrack) {
      setQueue([]);
      setUnshuffledQueue([]);
      return;
    }
    setQueue([currentTrack]);
    setUnshuffledQueue([currentTrack]);
  }

  function addTrackToQueueEnd(track: Track) {
    if (queue.some((item) => item.id === track.id)) return;
    const next = [...queue, track];
    setQueue(next);
    setUnshuffledQueue((prev) => (prev.some((item) => item.id === track.id) ? prev : [...prev, track]));
  }

  async function playNextTrack(fromAutoFinish = false) {
    if (!fromAutoFinish && currentTrack && playback.currentTime > 0 && playback.currentTime < 10) {
      const skippedTrackId = currentTrack.id;
      setSkippedIds((prev) => [skippedTrackId, ...prev.filter((id) => id !== skippedTrackId)].slice(0, 30));
    }
    if (repeatMode === 'one' && currentTrack) {
      await player.seekTo(0);
      player.play();
      return;
    }
    if (!queue.length) return;
    const currentIndex = queue.findIndex((t) => t.id === currentTrack?.id);
    if (currentIndex >= 0 && currentIndex + 1 < queue.length) {
      await playTrack(queue[currentIndex + 1], queue, { preserveOrder: true, sourceLabel: playbackSourceLabel });
      return;
    }
    if (repeatMode === 'all' && queue[0]) {
      await playTrack(queue[0], queue, { preserveOrder: true, sourceLabel: playbackSourceLabel });
      return;
    }
    if (autoPlay && tracks.length > 0) {
      const radioPicks = getSuggestedNextTracks(currentTrack, tracks, queue, recentTracks, favoriteIds, 1, skippedIdSet);
      if (radioPicks[0]) {
        const expanded = [...queue, radioPicks[0]];
        await playTrack(radioPicks[0], expanded, { preserveOrder: true, sourceLabel: 'Autoplay Radio' });
        return;
      }
    }
    player.pause();
  }

  async function playPreviousTrack() {
    if (playback.currentTime > 3) {
      await player.seekTo(0);
      return;
    }
    if (!queue.length) return;
    const currentIndex = queue.findIndex((t) => t.id === currentTrack?.id);
    const prevIndex = currentIndex > 0 ? currentIndex - 1 : repeatMode === 'all' ? queue.length - 1 : 0;
    if (queue[prevIndex]) await playTrack(queue[prevIndex], queue, { preserveOrder: true, sourceLabel: playbackSourceLabel });
  }

  playNextRef.current = playNextTrack;
  playPrevRef.current = playPreviousTrack;

  const miniPlayerPanResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) =>
          Math.abs(gesture.dx) > 14 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.4,
        onPanResponderMove: (_, gesture) => {
          miniSwipeX.setValue(Math.max(-90, Math.min(90, gesture.dx * 0.6)));
        },
        onPanResponderRelease: (_, gesture) => {
          Animated.spring(miniSwipeX, { toValue: 0, useNativeDriver: true, friction: 7 }).start();
          if (gesture.dx < -45) {
            void playNextRef.current(false);
          } else if (gesture.dx > 45) {
            void playPrevRef.current();
          }
        },
        onPanResponderTerminate: () => {
          Animated.spring(miniSwipeX, { toValue: 0, useNativeDriver: true }).start();
        },
      }),
    [miniSwipeX]
  );

  const nowPlayingDismissPan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) =>
          gesture.dy > 12 && Math.abs(gesture.dy) > Math.abs(gesture.dx) * 1.3,
        onPanResponderMove: (_, gesture) => {
          if (gesture.dy > 0) {
            nowPlayingDragY.setValue(Math.min(240, gesture.dy));
          }
        },
        onPanResponderRelease: (_, gesture) => {
          if (gesture.dy > 65) {
            nowPlayingDragY.setValue(0);
            setIsNowPlayingOpen(false);
          } else {
            Animated.spring(nowPlayingDragY, { toValue: 0, useNativeDriver: true, friction: 7 }).start();
          }
        },
        onPanResponderTerminate: () => {
          Animated.spring(nowPlayingDragY, { toValue: 0, useNativeDriver: true }).start();
        },
      }),
    [nowPlayingDragY]
  );

  // ============================================================
  // FAVORITES
  // ============================================================
  function toggleFavorite(track: Track) {
    const isFav = favorites.some((t) => t.id === track.id);
    const updated = isFav
      ? favorites.filter((t) => t.id !== track.id)
      : [track, ...favorites];
    setFavorites(updated);
    void AsyncStorage.setItem(STORAGE_KEYS.favorites, JSON.stringify(updated));
    if (client) void client.setFavorite(track.id, !isFav).catch(() => {});
  }

  // ============================================================
  // PLAYLIST CRUD
  // ============================================================
  function savePlaylists(updated: Playlist[]) {
    setPlaylists(updated);
    void AsyncStorage.setItem(STORAGE_KEYS.playlists, JSON.stringify(updated));
  }

  async function handleCreatePlaylist() {
    if (!newPlaylistTitle.trim()) {
      Alert.alert('Name Required', 'Please enter a name for your playlist.');
      return;
    }
    const tracksToSeed = saveQueueToNewPlaylist ? [...queue] : [];
    try {
      let newPlaylist: Playlist = client
        ? { ...await client.createPlaylist(newPlaylistTitle.trim()), description: newPlaylistDescription.trim() }
        : {
          id: `playlist-${Date.now()}`,
          name: newPlaylistTitle.trim(),
          description: newPlaylistDescription.trim(),
          updatedAt: new Date().toLocaleDateString(),
          coverArt: undefined,
          tracks: [],
        };
      if (tracksToSeed.length > 0) {
        if (client && /^\d+$/.test(newPlaylist.id)) {
          await client.setPlaylistTracks(newPlaylist.id, tracksToSeed);
          newPlaylist = await client.playlist(newPlaylist.id);
        } else {
          newPlaylist = { ...newPlaylist, tracks: tracksToSeed };
        }
      }
      const updated = [newPlaylist, ...playlists];
      savePlaylists(updated);
      setNewPlaylistTitle('');
      setNewPlaylistDescription('');
      setSaveQueueToNewPlaylist(false);
      setIsNewPlaylistOpen(false);
      setSelectedPlaylist(newPlaylist);
      setLibraryScreen('PlaylistDetail');
    } catch (error) {
      Alert.alert('Could Not Create Playlist', error instanceof Error ? error.message : 'Playlist creation failed.');
    }
  }

  // Add a track to an existing playlist
  async function addTrackToPlaylist(track: Track, playlist: Playlist) {
    const alreadyIn = playlist.tracks.some((t) => t.id === track.id);
    if (alreadyIn) {
      Alert.alert('Already Added', `"${track.title}" is already in "${playlist.name}".`);
      return;
    }
    if (/^\d+$/.test(playlist.id) && !client) {
      Alert.alert('NAS Required', 'Connect to your NAS to update this shared playlist.');
      return;
    }
    const updatedPlaylist: Playlist = {
      ...playlist,
      tracks: [...playlist.tracks, track],
      updatedAt: new Date().toLocaleDateString(),
    };
    try {
      let savedPlaylist = updatedPlaylist;
      if (client && /^\d+$/.test(playlist.id)) {
        await client.setPlaylistTracks(playlist.id, updatedPlaylist.tracks);
        savedPlaylist = await client.playlist(playlist.id);
      }
      const updated = playlists.map((p) => (p.id === playlist.id ? savedPlaylist : p));
      savePlaylists(updated);
      if (selectedPlaylist?.id === playlist.id) setSelectedPlaylist(savedPlaylist);
    } catch (error) {
      Alert.alert('Could Not Add Track', error instanceof Error ? error.message : 'Playlist update failed.');
    }
  }

  // Remove a track from the current playlist
  async function removeTrackFromPlaylist(track: Track) {
    if (!selectedPlaylist) return;
    if (/^\d+$/.test(selectedPlaylist.id) && !client) {
      Alert.alert('NAS Required', 'Connect to your NAS to update this shared playlist.');
      return;
    }
    const updatedPlaylist: Playlist = {
      ...selectedPlaylist,
      tracks: selectedPlaylist.tracks.filter((t) => t.id !== track.id),
      updatedAt: new Date().toLocaleDateString(),
    };
    try {
      let savedPlaylist = updatedPlaylist;
      if (client && /^\d+$/.test(selectedPlaylist.id)) {
        await client.setPlaylistTracks(selectedPlaylist.id, updatedPlaylist.tracks);
        savedPlaylist = await client.playlist(selectedPlaylist.id);
      }
      const updated = playlists.map((p) => p.id === selectedPlaylist.id ? savedPlaylist : p);
      savePlaylists(updated);
      setSelectedPlaylist(savedPlaylist);
    } catch (error) {
      Alert.alert('Could Not Remove Track', error instanceof Error ? error.message : 'Playlist update failed.');
    }
  }

  // Delete a playlist entirely
  function deletePlaylist(playlist: Playlist) {
    Alert.alert(
      'Delete Playlist',
      `Are you sure you want to delete "${playlist.name}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => void (async () => {
            try {
              if (/^\d+$/.test(playlist.id)) {
                if (!client) throw new Error('Connect to your NAS to delete this shared playlist.');
                await client.deletePlaylist(playlist.id);
              }
              const updated = playlists.filter((p) => p.id !== playlist.id);
              savePlaylists(updated);
              setLibraryScreen('Playlists');
              setSelectedPlaylist(null);
            } catch (error) {
              Alert.alert('Could Not Delete Playlist', error instanceof Error ? error.message : 'Playlist deletion failed.');
            }
          })(),
        },
      ]
    );
  }

  // Rename a playlist
  async function handleRenamePlaylist() {
    if (!selectedPlaylist || !renamePlaylistTitle.trim()) return;
    if (/^\d+$/.test(selectedPlaylist.id) && !client) {
      Alert.alert('NAS Required', 'Connect to your NAS to rename this shared playlist.');
      return;
    }
    try {
      if (client && /^\d+$/.test(selectedPlaylist.id)) {
        await client.renamePlaylist(selectedPlaylist.id, renamePlaylistTitle.trim());
      }
      const updatedPlaylist: Playlist = {
        ...selectedPlaylist,
        name: renamePlaylistTitle.trim(),
        updatedAt: new Date().toLocaleDateString(),
      };
      const updated = playlists.map((p) => p.id === selectedPlaylist.id ? updatedPlaylist : p);
      savePlaylists(updated);
      setSelectedPlaylist(updatedPlaylist);
      setRenamePlaylistTitle('');
      setIsRenamePlaylistOpen(false);
    } catch (error) {
      Alert.alert('Could Not Rename Playlist', error instanceof Error ? error.message : 'Playlist rename failed.');
    }
  }

  // ============================================================
  // DERIVED DATA
  // ============================================================
  const distinctLanguages = useMemo(() => getDistinctLanguages(tracks), [tracks]);
  const distinctGenres = useMemo(() => getDistinctGenres(tracks), [tracks]);

  const filteredTracksByTag = useMemo(
    () => tracks.filter((t) => trackMatchesFilters(t, selectedLanguage, selectedGenre)),
    [tracks, selectedLanguage, selectedGenre]
  );

  const listenNowMixes = useMemo(
    () => buildListenNowMixes(tracks, recentTracks, favorites, skippedIdSet),
    [tracks, recentTracks, favorites, skippedIdSet]
  );

  const suggestedNextTracks = useMemo(
    () => getSuggestedNextTracks(currentTrack, tracks, queue, recentTracks, favoriteIds, 8, skippedIdSet),
    [currentTrack, tracks, queue, recentTracks, favoriteIds, suggestionSeed, skippedIdSet]
  );

  const artistsList = useMemo(() => {
    const map = new Map<string, Track[]>();
    for (const track of tracks) {
      const art = track.artist || 'Unknown Artist';
      if (!map.has(art)) map.set(art, []);
      map.get(art)!.push(track);
    }
    return Array.from(map.entries())
      .map(([artist, artistTracks]) => ({
        name: artist,
        tracks: artistTracks,
        coverArt: artistTracks[0]?.coverArt,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [tracks]);

  const sortTrackList = (items: Track[]): Track[] => {
    const list = [...items];
    if (sortOption === 'Title') return list.sort((a, b) => a.title.localeCompare(b.title));
    // NAS API returns newest tracks first (created_at DESC), so Oldest First reverses.
    if (sortOption === 'Oldest First') return list.reverse();
    return list;
  };

  const sortedTracks = useMemo(
    () => sortTrackList(filteredTracksByTag),
    [filteredTracksByTag, sortOption]
  );

  const downloadedTracks = useMemo(
    () => tracks.filter((t) => Boolean(offlineMap[t.id])),
    [tracks, offlineMap]
  );

  const offlineTotalBytes = useMemo(
    () => Object.values(offlineMap).reduce((sum, entry) => sum + (entry.sizeBytes || 0), 0),
    [offlineMap]
  );

  const letterIndexMap = useMemo(() => {
    const map: Record<string, number> = {};
    sortedTracks.forEach((track, index) => {
      const letter = getStartingLetter(track.title);
      const bucket = /[A-Z]/.test(letter) ? letter : '#';
      if (map[bucket] === undefined) map[bucket] = index;
    });
    return map;
  }, [sortedTracks]);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const hasTagFilter = selectedLanguage !== 'All' || selectedGenre !== 'All';
    if (!q && !hasTagFilter) return [];
    return filteredTracksByTag.filter(
      (t) =>
        !q ||
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.album.toLowerCase().includes(q) ||
        (t.genre || '').toLowerCase().includes(q) ||
        (t.language || '').toLowerCase().includes(q)
    );
  }, [filteredTracksByTag, searchQuery, selectedLanguage, selectedGenre]);

  const searchGrouped = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      return {
        artists: [] as { name: string; tracks: Track[]; coverArt?: string }[],
        albums: [] as Album[],
        playlists: [] as Playlist[],
        songs: searchResults,
      };
    }
    return {
      artists: artistsList.filter((a) => a.name.toLowerCase().includes(q)).slice(0, 6),
      albums: albums.filter((a) => a.name.toLowerCase().includes(q) || a.artist.toLowerCase().includes(q)).slice(0, 6),
      playlists: playlists.filter((p) => p.name.toLowerCase().includes(q)).slice(0, 6),
      songs: searchResults,
    };
  }, [searchQuery, artistsList, albums, playlists, searchResults]);

  const filteredPlaylists = useMemo(() => {
    const q = playlistSearchQuery.trim().toLowerCase();
    const matched = q ? playlists.filter((p) => p.name.toLowerCase().includes(q)) : [...playlists];
    if (sortOption === 'Title') return [...matched].sort((a, b) => a.name.localeCompare(b.name));
    if (sortOption === 'Oldest First') return [...matched].reverse();
    return matched;
  }, [playlists, playlistSearchQuery, sortOption]);

  function formatTime(seconds: number) {
    if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  // ============================================================
  // RENDERERS
  // ============================================================

  const renderFilterChips = () => {
    if (distinctLanguages.length === 0 && distinctGenres.length === 0) return null;
    const hasActive = selectedLanguage !== 'All' || selectedGenre !== 'All';
    return (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filterChipsRow}
      >
        <TouchableOpacity
          activeOpacity={0.75}
          onPress={() => {
            setSelectedLanguage('All');
            setSelectedGenre('All');
          }}
          style={[
            styles.filterChip,
            {
              backgroundColor: !hasActive ? C.red : C.cardSecondary,
              borderColor: !hasActive ? C.red : C.divider,
            },
          ]}
        >
          <Text style={[styles.filterChipText, { color: !hasActive ? '#FFFFFF' : C.text }]}>All</Text>
        </TouchableOpacity>
        {distinctLanguages.map((lang) => {
          const active = selectedLanguage === lang;
          return (
            <TouchableOpacity
              key={`lang-${lang}`}
              activeOpacity={0.75}
              onPress={() => setSelectedLanguage(active ? 'All' : lang)}
              style={[
                styles.filterChip,
                {
                  backgroundColor: active ? C.red : C.cardSecondary,
                  borderColor: active ? C.red : C.divider,
                },
              ]}
            >
              <Text style={[styles.filterChipText, { color: active ? '#FFFFFF' : C.text }]}>{lang}</Text>
            </TouchableOpacity>
          );
        })}
        {distinctGenres.map((genre) => {
          const active = selectedGenre === genre;
          return (
            <TouchableOpacity
              key={`genre-${genre}`}
              activeOpacity={0.75}
              onPress={() => setSelectedGenre(active ? 'All' : genre)}
              style={[
                styles.filterChip,
                {
                  backgroundColor: active ? C.red : C.card,
                  borderColor: active ? C.red : C.divider,
                },
              ]}
            >
              <Text style={[styles.filterChipText, { color: active ? '#FFFFFF' : C.b100 }]}>{genre}</Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    );
  };

  // ---- MINI PLAYER (BlurView frosted glass + swipe left/right + progress bar) ----
  const renderMiniPlayer = () => {
    if (!currentTrack) return null;
    const isResuming = !hasStartedPlayback && savedResumePositionSec > 1;
    const displayedPos = isResuming ? savedResumePositionSec : playback.currentTime;
    const totalDur = playback.duration || currentTrack.duration || 0;
    const progressPct = totalDur > 0 ? Math.min(100, Math.max(0, (displayedPos / totalDur) * 100)) : 0;

    return (
      <Animated.View
        {...miniPlayerPanResponder.panHandlers}
        style={[
          styles.miniPlayer,
          {
            bottom: 58 + insets.bottom,
            borderColor: isDarkTheme ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)',
            transform: [{ translateX: miniSwipeX }],
          },
        ]}
      >
        <BlurView
          intensity={isDarkTheme ? 80 : 70}
          tint={isDarkTheme ? 'dark' : 'light'}
          style={StyleSheet.absoluteFill}
        />
        <TouchableOpacity
          activeOpacity={0.92}
          style={styles.miniPlayerContent}
          onPress={() => setIsNowPlayingOpen(true)}
        >
          <Artwork uri={currentTrack.coverArt} title={currentTrack.title} size={42} radius={6} />
          <View style={styles.miniTextWrapper}>
            <Text numberOfLines={1} style={[styles.miniTitle, { color: C.text }]}>
              {currentTrack.title}
            </Text>
            <Text numberOfLines={1} style={[styles.miniArtist, { color: C.b200 }]}>
              {isResuming ? `Resume · ${formatTime(savedResumePositionSec)} · ` : ''}
              {currentTrack.artist}
            </Text>
          </View>
          <TouchableOpacity
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            style={styles.miniButton}
            onPress={togglePlayback}
          >
            <Ionicons name={playback.playing ? 'pause' : 'play'} size={22} color={C.text} />
          </TouchableOpacity>
          <TouchableOpacity
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            style={styles.miniButton}
            onPress={() => void playNextTrack(false)}
          >
            <Ionicons name="play-skip-forward" size={22} color={C.text} />
          </TouchableOpacity>
        </TouchableOpacity>
        <View style={[styles.miniProgressTrack, { backgroundColor: isDarkTheme ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)' }]}>
          <View style={[styles.miniProgressFill, { width: `${progressPct}%`, backgroundColor: C.red }]} />
        </View>
      </Animated.View>
    );
  };

  // ---- TAB BAR (BlurView frosted glass) ----
  const renderTabBar = () => (
    <View
      style={[
        styles.tabBar,
        {
          height: 54 + insets.bottom,
          paddingBottom: insets.bottom > 0 ? insets.bottom - 4 : 4,
          borderTopColor: isDarkTheme ? C.tabBarBorder : 'rgba(0,0,0,0.12)',
        },
      ]}
    >
      <BlurView
        intensity={isDarkTheme ? 90 : 80}
        tint={isDarkTheme ? 'dark' : 'light'}
        style={StyleSheet.absoluteFill}
      />
      <View style={styles.tabBarInner}>
        <TouchableOpacity
          activeOpacity={0.7}
          style={styles.tabItem}
          onPress={() => setActiveTab('ListenNow')}
        >
          <Ionicons
            name={activeTab === 'ListenNow' ? 'play-circle' : 'play-circle-outline'}
            size={25}
            color={activeTab === 'ListenNow' ? C.red : C.b200}
          />
          <Text style={[styles.tabLabel, { color: activeTab === 'ListenNow' ? C.red : C.b200 }]}>
            Listen Now
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          activeOpacity={0.7}
          style={styles.tabItem}
          onPress={() => { setActiveTab('Library'); setLibraryScreen('LibraryHome'); }}
        >
          <Ionicons
            name="library"
            size={24}
            color={activeTab === 'Library' ? C.red : C.b200}
          />
          <Text style={[styles.tabLabel, { color: activeTab === 'Library' ? C.red : C.b200 }]}>
            Library
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          activeOpacity={0.7}
          style={styles.tabItem}
          onPress={() => setActiveTab('Search')}
        >
          <Ionicons
            name="search-outline"
            size={24}
            color={activeTab === 'Search' ? C.red : C.b200}
          />
          <Text style={[styles.tabLabel, { color: activeTab === 'Search' ? C.red : C.b200 }]}>
            Search
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  // ============================================================
  // TAB 1: LISTEN NOW
  // ============================================================
  const renderListenNow = () => (
    <ScrollView
      style={[styles.screenScroll, { backgroundColor: C.background }]}
      contentContainerStyle={[styles.scrollContent, { paddingBottom: 130 + insets.bottom }]}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl
          refreshing={isRefreshing}
          onRefresh={() => void handleRefreshLibrary()}
          tintColor={C.red}
          colors={[C.red]}
        />
      }
    >
      {/* Header with server icon + theme toggle */}
      <View style={[styles.largeHeader, { paddingTop: Math.max(insets.top, 14) }]}>
        <View>
          <Text style={[styles.largeTitle, { color: C.text }]}>Listen Now</Text>
          <Text style={[styles.headerSubtitle, { color: C.b200 }]}>
            {isConnected ? '● Connected to NAS' : '● Offline · Check Server'}
          </Text>
        </View>
        <View style={styles.headerIconsRow}>
          {/* Light/Dark Theme Toggle */}
          <TouchableOpacity onPress={toggleTheme} style={[styles.serverIconButton, { backgroundColor: C.cardSecondary, marginRight: 10 }]}>
            <Ionicons
              name={isDarkTheme ? 'sunny-outline' : 'moon-outline'}
              size={20}
              color={C.text}
            />
          </TouchableOpacity>
          {/* Server Settings */}
          <TouchableOpacity
            onPress={() => setIsServerSettingsOpen(true)}
            style={[styles.serverIconButton, { backgroundColor: C.cardSecondary }]}
          >
            <Ionicons
              name="server-outline"
              size={22}
              color={isConnected ? '#34C759' : C.red}
            />
          </TouchableOpacity>
        </View>
      </View>

      {isLibraryLoading && tracks.length === 0 && (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={C.red} />
          <Text style={[styles.loadingText, { color: C.b200 }]}>Connecting to NAS & loading library...</Text>
        </View>
      )}

      {tracks.length > 0 ? (
        <View style={[styles.personalHeroCard, { backgroundColor: C.cardSecondary }]}>
          <View style={styles.personalHeroLeft}>
            <Text style={[styles.heroKicker, { color: C.red }]}>MUSIC ON YOUR NAS</Text>
            <Text style={[styles.heroTitle, { color: C.text }]}>Your Personal Mix</Text>
            <Text style={[styles.heroDetail, { color: C.b100 }]}>
              {tracks.length} songs · {albums.length} albums · Smart radio ready
            </Text>
          </View>
          <TouchableOpacity
            activeOpacity={0.8}
            style={[styles.heroPlayCircle, { backgroundColor: C.red }]}
            onPress={() => {
              const seed = listenNowMixes.quickPicks[0] ?? tracks[Math.floor(Math.random() * tracks.length)];
              if (seed) {
                setShuffle(true);
                void playTrack(seed, undefined, { useSmartQueue: true });
              }
            }}
          >
            <Ionicons name="shuffle" size={24} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      ) : !isLibraryLoading ? (
        <View style={[styles.emptyServerCard, { backgroundColor: C.card, borderColor: C.divider }]}>
          <Ionicons name="server-outline" size={44} color={C.red} />
          <Text style={[styles.emptyServerTitle, { color: C.text }]}>Connect to Your NAS</Text>
          <Text style={[styles.emptyServerSubtitle, { color: C.b200 }]}>
            Set your server address in settings to stream music from your home server.
          </Text>
          <TouchableOpacity
            style={[styles.emptyServerButton, { backgroundColor: C.red }]}
            onPress={() => setIsServerSettingsOpen(true)}
          >
            <Text style={styles.emptyServerButtonText}>Open Server Settings</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Quick Picks (Smart Mix based on listening) */}
      {listenNowMixes.quickPicks.length > 0 && (
        <View style={styles.sectionContainer}>
          <View style={styles.sectionHeaderRow}>
            <Text style={[styles.sectionHeaderTitle, { color: C.text, marginBottom: 0, paddingHorizontal: 0 }]}>Quick Picks</Text>
            <TouchableOpacity
              onPress={() => void playTrack(listenNowMixes.quickPicks[0], listenNowMixes.quickPicks, { forceSequential: true, sourceLabel: 'Quick Picks' })}
            >
              <Text style={[styles.sectionActionText, { color: C.red }]}>Play Mix</Text>
            </TouchableOpacity>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.horizontalScroll}>
            {listenNowMixes.quickPicks.map((track) => (
              <TouchableOpacity
                key={`qp-${track.id}`}
                activeOpacity={0.8}
                style={styles.cardItem}
                onPress={() => void playTrack(track, undefined, { useSmartQueue: true })}
              >
                <Artwork uri={track.coverArt} title={track.title} size={148} radius={8} />
                <Text numberOfLines={1} style={[styles.cardTitle, { color: C.text }]}>{track.title}</Text>
                <Text numberOfLines={1} style={[styles.cardSubtitle, { color: C.b200 }]}>{track.artist}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      )}

      {/* By Language Mixes */}
      {listenNowMixes.languageMixes.length > 0 && (
        <View style={styles.sectionContainer}>
          <Text style={[styles.sectionHeaderTitle, { color: C.text }]}>By Language</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.horizontalScroll}>
            {listenNowMixes.languageMixes.map((mix) => (
              <TouchableOpacity
                key={`langmix-${mix.language}`}
                activeOpacity={0.82}
                style={[styles.languageMixCard, { backgroundColor: C.card, borderColor: C.divider }]}
                onPress={() => {
                  const first = mix.tracks[0];
                  if (first) void playTrack(first, mix.tracks, { forceSequential: true, sourceLabel: `${mix.language} Mix` });
                }}
              >
                <Artwork uri={mix.coverArt} title={mix.language} size={56} radius={8} />
                <View style={{ flex: 1, marginLeft: 12 }}>
                  <Text numberOfLines={1} style={[styles.cardTitle, { color: C.text, marginTop: 0 }]}>
                    {mix.language} Mix
                  </Text>
                  <Text numberOfLines={1} style={[styles.cardSubtitle, { color: C.b200 }]}>
                    {mix.tracks.length} songs · {formatTotalDuration(mix.tracks)}
                  </Text>
                </View>
                <Ionicons name="play-circle" size={26} color={C.red} />
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      )}

      {/* Forgotten Favorites */}
      {listenNowMixes.forgottenFavorites.length > 0 && (
        <View style={styles.sectionContainer}>
          <View style={styles.sectionHeaderRow}>
            <Text style={[styles.sectionHeaderTitle, { color: C.text, marginBottom: 0, paddingHorizontal: 0 }]}>
              Forgotten Favorites
            </Text>
            <TouchableOpacity
              onPress={() => void playTrack(listenNowMixes.forgottenFavorites[0], listenNowMixes.forgottenFavorites)}
            >
              <Text style={[styles.sectionActionText, { color: C.red }]}>Play All</Text>
            </TouchableOpacity>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.horizontalScroll}>
            {listenNowMixes.forgottenFavorites.map((track) => (
              <TouchableOpacity
                key={`ff-${track.id}`}
                activeOpacity={0.8}
                style={styles.cardItem}
                onPress={() => void playTrack(track, listenNowMixes.forgottenFavorites)}
              >
                <Artwork uri={track.coverArt} title={track.title} size={148} radius={8} />
                <Text numberOfLines={1} style={[styles.cardTitle, { color: C.text }]}>{track.title}</Text>
                <Text numberOfLines={1} style={[styles.cardSubtitle, { color: C.b200 }]}>{track.artist}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      )}

      {/* Recently Added Albums */}
      {albums.length > 0 && (
        <View style={styles.sectionContainer}>
          <Text style={[styles.sectionHeaderTitle, { color: C.text }]}>Recent Albums</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.horizontalScroll}>
            {albums.slice(0, 12).map((album) => (
              <TouchableOpacity
                key={album.id}
                activeOpacity={0.8}
                style={styles.cardItem}
                onPress={() => {
                  setSelectedAlbum(album);
                  setLibraryScreen('AlbumDetail');
                  setActiveTab('Library');
                }}
              >
                <Artwork uri={album.coverArt} title={album.name} size={148} radius={8} />
                <Text numberOfLines={1} style={[styles.cardTitle, { color: C.text }]}>{album.name}</Text>
                <Text numberOfLines={1} style={[styles.cardSubtitle, { color: C.b200 }]}>{album.artist}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      )}

      {/* Recently Played */}
      {recentTracks.length > 0 && (
        <View style={styles.sectionContainer}>
          <Text style={[styles.sectionHeaderTitle, { color: C.text }]}>Recently Played</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.horizontalScroll}>
            {recentTracks.slice(0, 10).map((track) => (
              <TouchableOpacity
                key={track.id}
                activeOpacity={0.8}
                style={styles.cardItem}
                onPress={() => void playTrack(track, undefined, { useSmartQueue: true })}
              >
                <Artwork uri={track.coverArt} title={track.title} size={148} radius={8} />
                <Text numberOfLines={1} style={[styles.cardTitle, { color: C.text }]}>{track.title}</Text>
                <Text numberOfLines={1} style={[styles.cardSubtitle, { color: C.b200 }]}>{track.artist}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      )}

      {/* All Albums Grid */}
      {albums.length > 0 && (
        <View style={styles.recentlyAddedSection}>
          <Text style={[styles.recentlyAddedTitle, { color: C.text }]}>All Albums</Text>
          <View style={styles.twoColumnGrid}>
            {albums.map((album) => (
              <TouchableOpacity
                key={album.id}
                activeOpacity={0.8}
                style={styles.gridAlbumCard}
                onPress={() => {
                  setSelectedAlbum(album);
                  setLibraryScreen('AlbumDetail');
                  setActiveTab('Library');
                }}
              >
                <Artwork uri={album.coverArt} title={album.name} size="100%" radius={10} />
                <Text numberOfLines={1} style={[styles.gridAlbumTitle, { color: C.text }]}>{album.name}</Text>
                <Text numberOfLines={1} style={[styles.gridAlbumSubtitle, { color: C.b200 }]}>{album.artist}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      )}
    </ScrollView>
  );

  // ============================================================
  // TAB 2: LIBRARY
  // ============================================================
  const renderLibraryHome = () => {
    const hasTagFilter = selectedLanguage !== 'All' || selectedGenre !== 'All';
    return (
      <ScrollView
        style={[styles.screenScroll, { backgroundColor: C.background }]}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: 130 + insets.bottom }]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => void handleRefreshLibrary()}
            tintColor={C.red}
            colors={[C.red]}
          />
        }
      >
        <View style={[styles.largeHeader, { paddingTop: Math.max(insets.top, 14) }]}>
          <Text style={[styles.largeTitle, { color: C.text }]}>Library</Text>
          <TouchableOpacity onPress={() => setIsLibraryEditing(!isLibraryEditing)} style={styles.headerButton}>
            <Text style={[styles.headerActionRed, { color: C.red }]}>{isLibraryEditing ? 'Done' : 'Edit'}</Text>
          </TouchableOpacity>
        </View>
        <View style={[styles.titleDivider, { backgroundColor: C.divider }]} />

        {!isLibraryEditing && renderFilterChips()}

        {hasTagFilter && !isLibraryEditing ? (
          <View style={{ marginTop: 12 }}>
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionHeaderTitle, { color: C.text, marginBottom: 0, paddingHorizontal: 0, fontSize: 18 }]}>
                Filtered ({filteredTracksByTag.length})
              </Text>
              {filteredTracksByTag.length > 0 && (
                <TouchableOpacity onPress={() => void playTrack(filteredTracksByTag[0], filteredTracksByTag, { forceSequential: true, sourceLabel: 'Filtered Songs' })}>
                  <Text style={[styles.sectionActionText, { color: C.red }]}>Play Filtered</Text>
                </TouchableOpacity>
              )}
            </View>
            {filteredTracksByTag.map((t) => (
              <View key={`lib-filt-${t.id}`} style={[styles.trackRow, { borderBottomColor: C.divider }]}>
                <TouchableOpacity
                  activeOpacity={0.7}
                  style={styles.trackHitArea}
                  onPress={() => void playTrack(t, filteredTracksByTag, { forceSequential: true, sourceLabel: 'Filtered Songs' })}
                >
                  <Artwork uri={t.coverArt} title={t.title} size={44} radius={6} />
                  <View style={styles.trackInfo}>
                    <Text numberOfLines={1} style={[styles.trackTitle, { color: C.text }]}>{t.title}</Text>
                    <Text numberOfLines={1} style={[styles.trackArtist, { color: C.b200 }]}>
                      {t.artist}{t.language ? ` · ${t.language}` : ''}
                    </Text>
                  </View>
                </TouchableOpacity>
                <Text style={[styles.trackDurationText, { color: C.b200 }]}>{formatTrackDuration(t.duration)}</Text>
                <TouchableOpacity
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  onPress={() => { setContextMenuTrack(t); setIsContextMenuOpen(true); }}
                >
                  <Ionicons name="ellipsis-horizontal" size={20} color={C.b300} />
                </TouchableOpacity>
              </View>
            ))}
          </View>
        ) : isLibraryEditing ? (
        <View style={styles.editList}>
          {libraryCategories.map((item, idx) => (
            <View key={item.id} style={[styles.editRow, { borderBottomColor: C.divider }]}>
              <TouchableOpacity
                onPress={() => {
                  const next = libraryCategories.map((c) => c.id === item.id ? { ...c, checked: !c.checked } : c);
                  saveLibraryCategories(next);
                }}
                style={styles.checkCircle}
              >
                {item.checked ? (
                  <Ionicons name="checkmark-circle" size={24} color={C.red} />
                ) : (
                  <View style={[styles.uncheckedCircle, { borderColor: C.b300 }]} />
                )}
              </TouchableOpacity>
              <Ionicons name={item.icon} size={22} color={C.red} style={{ marginLeft: 14 }} />
              <Text style={[styles.menuRowTitle, { color: C.text }]}>{item.title}</Text>
              <View style={{ marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <TouchableOpacity
                  disabled={idx === 0}
                  onPress={() => moveLibraryCategory(idx, -1)}
                  style={{ padding: 6, opacity: idx === 0 ? 0.3 : 1 }}
                >
                  <Ionicons name="chevron-up" size={20} color={C.b200} />
                </TouchableOpacity>
                <TouchableOpacity
                  disabled={idx === libraryCategories.length - 1}
                  onPress={() => moveLibraryCategory(idx, 1)}
                  style={{ padding: 6, opacity: idx === libraryCategories.length - 1 ? 0.3 : 1 }}
                >
                  <Ionicons name="chevron-down" size={20} color={C.b200} />
                </TouchableOpacity>
              </View>
            </View>
          ))}
        </View>
      ) : (
        <View style={styles.libraryMenu}>
          {libraryCategories
            .filter((cat) => cat.checked)
            .map((cat) => {
              const targetScreen: LibrarySubScreen | null =
                cat.id === 'playlists' ? 'Playlists'
                : cat.id === 'artists' ? 'Artists'
                : cat.id === 'songs' ? 'Songs'
                : cat.id === 'favorites' ? 'Favorites'
                : cat.id === 'downloaded' ? 'Downloaded'
                : null;
              const countLabel =
                cat.id === 'playlists' ? playlists.length
                : cat.id === 'artists' ? artistsList.length
                : cat.id === 'albums' ? albums.length
                : cat.id === 'songs' ? tracks.length
                : cat.id === 'favorites' ? favorites.length
                : downloadedTracks.length;

              return (
                <React.Fragment key={cat.id}>
                  <TouchableOpacity
                    style={styles.menuRow}
                    activeOpacity={0.7}
                    onPress={() => {
                      if (targetScreen) {
                        setLibraryScreen(targetScreen);
                      } else if (cat.id === 'albums' && albums[0]) {
                        setSelectedAlbum(albums[0]);
                        setLibraryScreen('AlbumDetail');
                      }
                    }}
                  >
                    <Ionicons name={cat.icon} size={22} color={C.red} />
                    <Text style={[styles.menuRowTitle, { color: C.text }]}>{cat.title}</Text>
                    <Text style={[styles.rowCountText, { color: C.b200 }]}>{countLabel}</Text>
                    <Ionicons name="chevron-forward" size={18} color={C.b400} style={{ marginLeft: 6 }} />
                  </TouchableOpacity>
                  <View style={[styles.rowDivider, { backgroundColor: C.divider }]} />
                </React.Fragment>
              );
            })}
        </View>
      )}

      {/* Albums Grid */}
      <View style={styles.recentlyAddedSection}>
        <Text style={[styles.recentlyAddedTitle, { color: C.text }]}>Recently Added</Text>
        {albums.length === 0 ? (
          <Text style={[styles.emptySectionText, { color: C.b200 }]}>No albums found on server</Text>
        ) : (
          <View style={styles.twoColumnGrid}>
            {albums.map((album) => (
              <TouchableOpacity
                key={album.id}
                activeOpacity={0.8}
                style={styles.gridAlbumCard}
                onPress={() => { setSelectedAlbum(album); setLibraryScreen('AlbumDetail'); }}
              >
                <Artwork uri={album.coverArt} title={album.name} size="100%" radius={10} />
                <Text numberOfLines={1} style={[styles.gridAlbumTitle, { color: C.text }]}>{album.name}</Text>
                <Text numberOfLines={1} style={[styles.gridAlbumSubtitle, { color: C.b200 }]}>{album.artist}</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}
      </View>
      </ScrollView>
    );
  };

  // ---- SUB-SCREEN: PLAYLISTS ----
  const renderPlaylistsScreen = () => (
    <ScrollView
      style={[styles.screenScroll, { backgroundColor: C.background }]}
      contentContainerStyle={[styles.scrollContent, { paddingBottom: 130 + insets.bottom }]}
      refreshControl={
        <RefreshControl
          refreshing={isRefreshing}
          onRefresh={() => void handleRefreshLibrary()}
          tintColor={C.red}
          colors={[C.red]}
        />
      }
    >
      <View style={[styles.subHeader, { paddingTop: Math.max(insets.top, 14) }]}>
        <TouchableOpacity style={styles.backButton} onPress={() => setLibraryScreen('LibraryHome')}>
          <Ionicons name="chevron-back" size={24} color={C.red} />
          <Text style={[styles.backButtonText, { color: C.red }]}>Library</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => setIsSortOpen(true)}>
          <Text style={[styles.headerActionRed, { color: C.red }]}>Sort</Text>
        </TouchableOpacity>
      </View>

      <Text style={[styles.subScreenTitle, { color: C.text }]}>Playlists</Text>

      <View style={[styles.subSearchBar, { backgroundColor: C.inputBg }]}>
        <Ionicons name="search" size={18} color={C.b200} />
        <TextInput
          placeholder="Find in Playlists"
          placeholderTextColor={C.b200}
          value={playlistSearchQuery}
          onChangeText={setPlaylistSearchQuery}
          style={[styles.subSearchInput, { color: C.text }]}
        />
      </View>

      <TouchableOpacity activeOpacity={0.7} style={styles.playlistRow} onPress={() => setIsNewPlaylistOpen(true)}>
        <View style={[styles.playlistThumbPlaceholder, { backgroundColor: C.card }]}>
          <Ionicons name="add" size={28} color={C.b200} />
        </View>
        <Text style={[styles.newPlaylistText, { color: C.red }]}>New Playlist....</Text>
      </TouchableOpacity>
      <View style={[styles.rowDividerInset, { backgroundColor: C.divider }]} />

      {filteredPlaylists.map((pl) => (
        <React.Fragment key={pl.id}>
          <View style={styles.playlistRowWithActions}>
            <TouchableOpacity
              activeOpacity={0.7}
              style={[styles.playlistRow, { flex: 1 }]}
              onPress={() => { setSelectedPlaylist(pl); setLibraryScreen('PlaylistDetail'); }}
            >
              <Artwork uri={pl.coverArt} title={pl.name} size={48} radius={6} />
              <View style={{ flex: 1, marginLeft: 16 }}>
                <Text numberOfLines={1} style={[styles.playlistTitleText, { color: C.text }]}>{pl.name}</Text>
                <Text style={{ fontSize: 13, color: C.b200, marginTop: 2 }}>{pl.tracks.length} songs</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={C.b400} style={{ marginLeft: 'auto' }} />
            </TouchableOpacity>
          </View>
          <View style={[styles.rowDividerInset, { backgroundColor: C.divider }]} />
        </React.Fragment>
      ))}
    </ScrollView>
  );

  // ---- SUB-SCREEN: PLAYLIST / ALBUM DETAIL ----
  const renderDetailScreen = () => {
    const isAlbum = libraryScreen === 'AlbumDetail';
    const isPlaylist = libraryScreen === 'PlaylistDetail';
    const detailTitle = isAlbum ? selectedAlbum?.name ?? 'Album' : selectedPlaylist?.name ?? 'Playlist';
    const detailSubtitle = isAlbum
      ? selectedAlbum?.artist?.toUpperCase() ?? 'ALBUM'
      : selectedPlaylist?.updatedAt ?? 'PLAYLIST';
    const detailArtwork = isAlbum ? selectedAlbum?.coverArt : selectedPlaylist?.coverArt;
    const detailTracks = isAlbum
      ? tracks.filter((t) => t.albumId === selectedAlbum?.id || t.album === selectedAlbum?.name)
      : selectedPlaylist?.tracks ?? [];

    return (
      <ScrollView
        style={[styles.screenScroll, { backgroundColor: C.background }]}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: 130 + insets.bottom }]}
      >
        <View style={[styles.subHeader, { paddingTop: Math.max(insets.top, 14) }]}>
          <TouchableOpacity
            style={styles.backButton}
            onPress={() => setLibraryScreen(isAlbum ? 'LibraryHome' : 'Playlists')}
          >
            <Ionicons name="chevron-back" size={26} color={C.red} />
          </TouchableOpacity>
          {/* Playlist actions: rename + delete */}
          {isPlaylist && selectedPlaylist && (
            <View style={{ flexDirection: 'row', gap: 16, alignItems: 'center' }}>
              <TouchableOpacity
                onPress={() => {
                  setRenamePlaylistTitle(selectedPlaylist.name);
                  setIsRenamePlaylistOpen(true);
                }}
              >
                <Ionicons name="pencil-outline" size={22} color={C.red} />
              </TouchableOpacity>
              <TouchableOpacity onPress={() => deletePlaylist(selectedPlaylist)}>
                <Ionicons name="trash-outline" size={22} color={C.red} />
              </TouchableOpacity>
            </View>
          )}
        </View>

        <View style={styles.detailHeroWrapper}>
          <Artwork uri={detailArtwork} title={detailTitle} size={250} radius={14} />
          <Text style={[styles.detailTitleText, { color: C.text }]}>{detailTitle}</Text>
          <Text style={[styles.detailSubtitleText, { color: C.b200 }]}>{detailSubtitle}</Text>
        </View>

        <View style={styles.pillRow}>
          <TouchableOpacity
            activeOpacity={0.8}
            style={[styles.pillButton, { backgroundColor: C.pill }]}
            onPress={() => { if (detailTracks[0]) void playTrack(detailTracks[0], detailTracks, { forceSequential: true, sourceLabel: detailTitle }); }}
          >
            <Ionicons name="play" size={20} color={C.red} />
            <Text style={[styles.pillButtonText, { color: C.red }]}>Play</Text>
          </TouchableOpacity>
          <TouchableOpacity
            activeOpacity={0.8}
            style={[styles.pillButton, { backgroundColor: C.pill }]}
            onPress={() => {
              setShuffle(true);
              if (detailTracks.length) {
                const randIndex = Math.floor(Math.random() * detailTracks.length);
                void playTrack(detailTracks[randIndex], detailTracks, { sourceLabel: detailTitle });
              }
            }}
          >
            <Ionicons name="shuffle" size={20} color={C.red} />
            <Text style={[styles.pillButtonText, { color: C.red }]}>Shuffle</Text>
          </TouchableOpacity>
        </View>

        {detailTracks.length > 0 && (() => {
          const allDownloaded = detailTracks.every((t) => Boolean(offlineMap[t.id]));
          const anyDownloading = detailTracks.some((t) => downloadingIds.includes(t.id));
          return (
            <TouchableOpacity
              activeOpacity={0.8}
              disabled={anyDownloading}
              style={[styles.downloadCollectionPill, { backgroundColor: C.card, borderColor: C.divider }]}
              onPress={() => {
                if (allDownloaded) {
                  void Promise.all(detailTracks.map((t) => offlineMap[t.id] ? toggleTrackOffline(t) : Promise.resolve()));
                } else {
                  void downloadTracksBatch(detailTracks);
                }
              }}
            >
              {anyDownloading ? (
                <ActivityIndicator size="small" color={C.red} />
              ) : (
                <Ionicons
                  name={allDownloaded ? 'checkmark-circle' : 'cloud-download-outline'}
                  size={18}
                  color={allDownloaded ? '#34C759' : C.red}
                />
              )}
              <Text style={{ color: C.text, fontSize: 13, fontWeight: '600' }}>
                {anyDownloading
                  ? 'Downloading...'
                  : allDownloaded
                  ? 'Downloaded Offline (Tap to Remove)'
                  : `Download ${isAlbum ? 'Album' : 'Playlist'} (${detailTracks.length})`}
              </Text>
            </TouchableOpacity>
          );
        })()}

        <View style={[styles.titleDivider, { backgroundColor: C.divider }]} />

        {detailTracks.map((t) => (
          <View key={t.id} style={[styles.trackRow, { borderBottomColor: C.divider }]}>
            <TouchableOpacity
              activeOpacity={0.7}
              style={styles.trackHitArea}
              onPress={() => void playTrack(t, detailTracks, { sourceLabel: detailTitle })}
            >
              <Artwork uri={t.coverArt} title={t.title} size={44} radius={6} />
              <View style={styles.trackInfo}>
                <Text numberOfLines={1} style={[styles.trackTitle, { color: C.text }]}>{t.title}</Text>
                <Text numberOfLines={1} style={[styles.trackArtist, { color: C.b200 }]}>
                  {t.artist}{offlineMap[t.id] ? ' · Offline' : ''}
                </Text>
              </View>
            </TouchableOpacity>

            <Text style={[styles.trackDurationText, { color: C.b200 }]}>{formatTrackDuration(t.duration)}</Text>

            <TouchableOpacity
              onPress={() => {
                setContextMenuTrack(t);
                setIsContextMenuOpen(true);
              }}
            >
              <Ionicons name="ellipsis-horizontal" size={22} color={C.b300} />
            </TouchableOpacity>

            {/* Remove from playlist button */}
            {isPlaylist && (
              <TouchableOpacity
                style={{ marginLeft: 8 }}
                onPress={() => removeTrackFromPlaylist(t)}
              >
                <Ionicons name="remove-circle-outline" size={22} color={C.red} />
              </TouchableOpacity>
            )}
          </View>
        ))}

        <Text style={[styles.summaryFooter, { color: C.b200 }]}>
          {detailTracks.length} song{detailTracks.length !== 1 ? 's' : ''} · {formatTotalDuration(detailTracks)}
        </Text>
      </ScrollView>
    );
  };

  // ---- SUB-SCREEN: ARTISTS ----
  const renderArtistsScreen = () => (
    <ScrollView
      style={[styles.screenScroll, { backgroundColor: C.background }]}
      contentContainerStyle={[styles.scrollContent, { paddingBottom: 130 + insets.bottom }]}
    >
      <View style={[styles.subHeader, { paddingTop: Math.max(insets.top, 14) }]}>
        <TouchableOpacity style={styles.backButton} onPress={() => setLibraryScreen('LibraryHome')}>
          <Ionicons name="chevron-back" size={24} color={C.red} />
          <Text style={[styles.backButtonText, { color: C.red }]}>Library</Text>
        </TouchableOpacity>
      </View>
      <Text style={[styles.subScreenTitle, { color: C.text }]}>Artists</Text>
      <View style={[styles.titleDivider, { backgroundColor: C.divider }]} />

      {artistsList.map((artist) => (
        <React.Fragment key={artist.name}>
          <TouchableOpacity
            activeOpacity={0.7}
            style={styles.artistRow}
            onPress={() => { setSelectedArtist(artist.name); setLibraryScreen('ArtistDetail'); }}
          >
            <Artwork uri={artist.coverArt} title={artist.name} size={46} radius={23} />
            <View style={{ flex: 1, marginLeft: 16 }}>
              <Text style={[styles.artistNameText, { color: C.text }]}>{artist.name}</Text>
              <Text style={{ fontSize: 13, color: C.b200, marginTop: 2 }}>{artist.tracks.length} songs</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={C.b400} style={{ marginLeft: 'auto' }} />
          </TouchableOpacity>
          <View style={[styles.rowDividerInset, { backgroundColor: C.divider }]} />
        </React.Fragment>
      ))}
    </ScrollView>
  );

  // ---- SUB-SCREEN: ARTIST DETAIL ----
  const renderArtistDetailScreen = () => {
    const artistTracks = sortTrackList(tracks.filter((t) => t.artist === selectedArtist));
    const artistAlbums = albums.filter((a) => a.artist === selectedArtist);
    return (
      <ScrollView
        style={[styles.screenScroll, { backgroundColor: C.background }]}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: 130 + insets.bottom }]}
      >
        <View style={[styles.subHeader, { paddingTop: Math.max(insets.top, 14) }]}>
          <TouchableOpacity style={styles.backButton} onPress={() => setLibraryScreen('Artists')}>
            <Ionicons name="chevron-back" size={24} color={C.red} />
            <Text style={[styles.backButtonText, { color: C.red }]}>Artists</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setIsSortOpen(true)}>
            <Text style={[styles.headerActionRed, { color: C.red }]}>Sort</Text>
          </TouchableOpacity>
        </View>

        <Text style={[styles.subScreenTitle, { color: C.text }]}>{selectedArtist}</Text>

        <View style={styles.pillRow}>
          <TouchableOpacity
            activeOpacity={0.8}
            style={[styles.pillButton, { backgroundColor: C.pill }]}
            onPress={() => { if (artistTracks[0]) void playTrack(artistTracks[0], artistTracks, { forceSequential: true, sourceLabel: selectedArtist ?? 'Artist' }); }}
          >
            <Ionicons name="play" size={20} color={C.red} />
            <Text style={[styles.pillButtonText, { color: C.red }]}>Play</Text>
          </TouchableOpacity>
          <TouchableOpacity
            activeOpacity={0.8}
            style={[styles.pillButton, { backgroundColor: C.pill }]}
            onPress={() => { setShuffle(true); if (artistTracks[0]) void playTrack(artistTracks[0], artistTracks, { sourceLabel: selectedArtist ?? 'Artist' }); }}
          >
            <Ionicons name="shuffle" size={20} color={C.red} />
            <Text style={[styles.pillButtonText, { color: C.red }]}>Shuffle</Text>
          </TouchableOpacity>
        </View>
        <View style={[styles.titleDivider, { backgroundColor: C.divider }]} />

        {artistAlbums.length > 0 && (
          <View style={styles.twoColumnGrid}>
            {artistAlbums.map((album) => (
              <TouchableOpacity
                key={album.id}
                activeOpacity={0.8}
                style={styles.gridAlbumCard}
                onPress={() => { setSelectedAlbum(album); setLibraryScreen('AlbumDetail'); }}
              >
                <Artwork uri={album.coverArt} title={album.name} size="100%" radius={10} />
                <Text numberOfLines={1} style={[styles.gridAlbumTitle, { color: C.text }]}>{album.name}</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}

        {artistTracks.length > 0 && (
          <View style={{ marginTop: 18 }}>
            <Text style={[styles.sectionHeaderTitle, { color: C.text }]}>Songs ({artistTracks.length})</Text>
            {artistTracks.map((t) => (
              <View key={`art-tr-${t.id}`} style={[styles.trackRow, { borderBottomColor: C.divider }]}>
                <TouchableOpacity
                  activeOpacity={0.7}
                  style={styles.trackHitArea}
                  onPress={() => void playTrack(t, artistTracks, { sourceLabel: selectedArtist ?? 'Artist' })}
                >
                  <Artwork uri={t.coverArt} title={t.title} size={44} radius={6} />
                  <View style={styles.trackInfo}>
                    <Text numberOfLines={1} style={[styles.trackTitle, { color: C.text }]}>{t.title}</Text>
                    <Text numberOfLines={1} style={[styles.trackArtist, { color: C.b200 }]}>
                      {t.album}{offlineMap[t.id] ? ' · Offline' : ''}
                    </Text>
                  </View>
                </TouchableOpacity>
                <Text style={[styles.trackDurationText, { color: C.b200 }]}>{formatTrackDuration(t.duration)}</Text>
                <TouchableOpacity
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  onPress={() => { setContextMenuTrack(t); setIsContextMenuOpen(true); }}
                >
                  <Ionicons name="ellipsis-horizontal" size={20} color={C.b300} />
                </TouchableOpacity>
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    );
  };

  // ---- SUB-SCREEN: SONGS (FlatList + Working A-Z Scrubber + Filter Chips) ----
  const scrubToOffsetY = (locationY: number) => {
    const totalHeight = scrubberLayoutRef.current.height;
    if (!totalHeight || sortedTracks.length === 0) return;
    const clamped = Math.max(0, Math.min(totalHeight - 1, locationY));
    const letterIdx = Math.min(
      ALPHABET_SCRUBBER.length - 1,
      Math.floor((clamped / totalHeight) * ALPHABET_SCRUBBER.length)
    );
    const letter = ALPHABET_SCRUBBER[letterIdx];
    setActiveScrubLetter(letter);
    let targetIndex: number | undefined;
    if (letter === '.') {
      targetIndex = 0;
    } else if (letter === '?') {
      targetIndex = sortedTracks.length - 1;
    } else {
      targetIndex = letterIndexMap[letter];
      if (targetIndex === undefined) {
        for (let i = letterIdx + 1; i < ALPHABET_SCRUBBER.length; i++) {
          const nextIdx = letterIndexMap[ALPHABET_SCRUBBER[i]];
          if (nextIdx !== undefined) {
            targetIndex = nextIdx;
            break;
          }
        }
      }
    }
    if (targetIndex !== undefined) {
      songsFlatListRef.current?.scrollToIndex({
        index: Math.min(sortedTracks.length - 1, Math.max(0, targetIndex)),
        animated: false,
        viewPosition: 0,
      });
    }
  };

  const renderSongsScreen = () => (
    <View style={[styles.screenScroll, { backgroundColor: C.background }]}>
      <View style={[styles.subHeader, { paddingTop: Math.max(insets.top, 14) }]}>
        <TouchableOpacity style={styles.backButton} onPress={() => setLibraryScreen('LibraryHome')}>
          <Ionicons name="chevron-back" size={24} color={C.red} />
          <Text style={[styles.backButtonText, { color: C.red }]}>Library</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => setIsSortOpen(true)}>
          <Text style={[styles.headerActionRed, { color: C.red }]}>Sort</Text>
        </TouchableOpacity>
      </View>

      <Text style={[styles.subScreenTitle, { color: C.text }]}>Songs</Text>

      <View style={styles.pillRow}>
        <TouchableOpacity
          activeOpacity={0.8}
          style={[styles.pillButton, { backgroundColor: C.pill }]}
          onPress={() => { if (sortedTracks[0]) void playTrack(sortedTracks[0], sortedTracks, { forceSequential: true, sourceLabel: 'Songs' }); }}
        >
          <Ionicons name="play" size={20} color={C.red} />
          <Text style={[styles.pillButtonText, { color: C.red }]}>Play</Text>
        </TouchableOpacity>
        <TouchableOpacity
          activeOpacity={0.8}
          style={[styles.pillButton, { backgroundColor: C.pill }]}
          onPress={() => {
            if (sortedTracks.length) {
              setShuffle(true);
              const rand = Math.floor(Math.random() * sortedTracks.length);
              void playTrack(sortedTracks[rand], undefined, { useSmartQueue: true });
            }
          }}
        >
          <Ionicons name="shuffle" size={20} color={C.red} />
          <Text style={[styles.pillButtonText, { color: C.red }]}>Shuffle</Text>
        </TouchableOpacity>
      </View>

      {renderFilterChips()}
      <View style={[styles.titleDivider, { backgroundColor: C.divider }]} />

      <View style={styles.songsContainer}>
        <FlatList
          ref={songsFlatListRef}
          data={sortedTracks}
          keyExtractor={(item) => item.id}
          getItemLayout={(_, index) => ({
            length: TRACK_ROW_HEIGHT,
            offset: TRACK_ROW_HEIGHT * index,
            index,
          })}
          onScrollToIndexFailed={({ index }) => {
            songsFlatListRef.current?.scrollToOffset({
              offset: index * TRACK_ROW_HEIGHT,
              animated: false,
            });
          }}
          contentContainerStyle={{ paddingBottom: 130 + insets.bottom }}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={() => void handleRefreshLibrary()}
              tintColor={C.red}
              colors={[C.red]}
            />
          }
          ListFooterComponent={
            sortedTracks.length > 0 ? (
              <Text style={[styles.summaryFooter, { color: C.b200 }]}>
                {sortedTracks.length} song{sortedTracks.length !== 1 ? 's' : ''} · {formatTotalDuration(sortedTracks)}
              </Text>
            ) : undefined
          }
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <Ionicons name="musical-notes-outline" size={42} color={C.b300} />
              <Text style={[styles.emptyTitle, { color: C.text }]}>No Songs Match</Text>
              <Text style={[styles.emptySubtitle, { color: C.b200 }]}>
                Try clearing a language/genre filter or pull down to refresh.
              </Text>
            </View>
          }
          renderItem={({ item: t }) => (
            <View style={[styles.trackRow, { borderBottomColor: C.divider }]}>
              <TouchableOpacity
                activeOpacity={0.7}
                style={styles.trackHitArea}
                onPress={() => void playTrack(t, undefined, { useSmartQueue: true })}
              >
                <Artwork uri={t.coverArt} title={t.title} size={44} radius={6} />
                <View style={styles.trackInfo}>
                  <Text numberOfLines={1} style={[styles.trackTitle, { color: C.text }]}>{t.title}</Text>
                  <Text numberOfLines={1} style={[styles.trackArtist, { color: C.b200 }]}>
                    {t.artist}{t.language ? ` · ${t.language}` : ''}
                  </Text>
                </View>
              </TouchableOpacity>

              <Text style={[styles.trackDurationText, { color: C.b200 }]}>{formatTrackDuration(t.duration)}</Text>

              <TouchableOpacity
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                onPress={() => { setContextMenuTrack(t); setIsContextMenuOpen(true); }}
                style={{ marginRight: 8 }}
              >
                <Ionicons name="ellipsis-horizontal" size={20} color={C.b300} />
              </TouchableOpacity>

              <TouchableOpacity
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                onPress={() => toggleFavorite(t)}
                style={{ marginRight: 8 }}
              >
                <Ionicons
                  name={favorites.some((f) => f.id === t.id) ? 'heart' : 'heart-outline'}
                  size={20}
                  color={favorites.some((f) => f.id === t.id) ? C.red : C.b300}
                />
              </TouchableOpacity>
            </View>
          )}
        />

        {/* Interactive Alphabet Scrubber */}
        <View
          onLayout={(e) => {
            scrubberLayoutRef.current.height = e.nativeEvent.layout.height;
          }}
          onStartShouldSetResponder={() => true}
          onMoveShouldSetResponder={() => true}
          onResponderGrant={(e) => scrubToOffsetY(e.nativeEvent.locationY)}
          onResponderMove={(e) => scrubToOffsetY(e.nativeEvent.locationY)}
          onResponderRelease={() => setActiveScrubLetter(null)}
          onResponderTerminate={() => setActiveScrubLetter(null)}
          style={styles.alphabetScrubber}
        >
          {ALPHABET_SCRUBBER.map((letter) => (
            <Text
              key={letter}
              style={[
                styles.scrubberLetter,
                { color: activeScrubLetter === letter ? C.text : C.red },
              ]}
            >
              {letter}
            </Text>
          ))}
        </View>

        {activeScrubLetter && (
          <View pointerEvents="none" style={[styles.scrubPreviewBadge, { backgroundColor: C.cardElevated, borderColor: C.divider }]}>
            <Text style={[styles.scrubPreviewText, { color: C.text }]}>{activeScrubLetter}</Text>
          </View>
        )}
      </View>
    </View>
  );

  // ---- SUB-SCREEN: FAVORITES ----
  const renderFavoritesScreen = () => (
    <ScrollView
      style={[styles.screenScroll, { backgroundColor: C.background }]}
      contentContainerStyle={[styles.scrollContent, { paddingBottom: 130 + insets.bottom }]}
      refreshControl={
        <RefreshControl
          refreshing={isRefreshing}
          onRefresh={() => void handleRefreshLibrary()}
          tintColor={C.red}
          colors={[C.red]}
        />
      }
    >
      <View style={[styles.subHeader, { paddingTop: Math.max(insets.top, 14) }]}>
        <TouchableOpacity style={styles.backButton} onPress={() => setLibraryScreen('LibraryHome')}>
          <Ionicons name="chevron-back" size={24} color={C.red} />
          <Text style={[styles.backButtonText, { color: C.red }]}>Library</Text>
        </TouchableOpacity>
      </View>
      <Text style={[styles.subScreenTitle, { color: C.text }]}>Favorites</Text>
      <View style={[styles.titleDivider, { backgroundColor: C.divider }]} />

      {favorites.length === 0 ? (
        <View style={styles.emptyContainer}>
          <Ionicons name="heart-outline" size={48} color={C.b300} />
          <Text style={[styles.emptyTitle, { color: C.text }]}>No Favorite Songs Yet</Text>
          <Text style={[styles.emptySubtitle, { color: C.b200 }]}>
            Tap the heart icon on any song to add it to your favorites.
          </Text>
        </View>
      ) : (
        favorites.map((t) => (
          <View key={t.id} style={[styles.trackRow, { borderBottomColor: C.divider }]}>
            <TouchableOpacity
              activeOpacity={0.7}
              style={styles.trackHitArea}
              onPress={() => void playTrack(t, favorites)}
            >
              <Artwork uri={t.coverArt} title={t.title} size={44} radius={6} />
              <View style={styles.trackInfo}>
                <Text numberOfLines={1} style={[styles.trackTitle, { color: C.text }]}>{t.title}</Text>
                <Text numberOfLines={1} style={[styles.trackArtist, { color: C.b200 }]}>{t.artist}</Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => toggleFavorite(t)}>
              <Ionicons name="heart" size={20} color={C.red} />
            </TouchableOpacity>
          </View>
        ))
      )}
    </ScrollView>
  );

  const renderDownloadedScreen = () => (
    <ScrollView
      style={[styles.screenScroll, { backgroundColor: C.background }]}
      contentContainerStyle={[styles.scrollContent, { paddingBottom: 130 + insets.bottom }]}
    >
      <View style={[styles.subHeader, { paddingTop: Math.max(insets.top, 14) }]}>
        <TouchableOpacity style={styles.backButton} onPress={() => setLibraryScreen('LibraryHome')}>
          <Ionicons name="chevron-back" size={24} color={C.red} />
          <Text style={[styles.backButtonText, { color: C.red }]}>Library</Text>
        </TouchableOpacity>
        {downloadedTracks.length > 0 && (
          <TouchableOpacity onPress={() => void handleClearOfflineCache()}>
            <Text style={[styles.headerActionRed, { color: C.red }]}>Clear</Text>
          </TouchableOpacity>
        )}
      </View>
      <Text style={[styles.subScreenTitle, { color: C.text }]}>Downloaded</Text>
      {downloadedTracks.length > 0 && (
        <Text style={{ paddingHorizontal: 20, marginBottom: 10, fontSize: 13, color: C.b200 }}>
          {downloadedTracks.length} song{downloadedTracks.length !== 1 ? 's' : ''} · {formatOfflineBytes(offlineTotalBytes)} cached offline
        </Text>
      )}
      <View style={[styles.titleDivider, { backgroundColor: C.divider }]} />

      {downloadedTracks.length === 0 ? (
        <View style={styles.emptyContainer}>
          <Ionicons name="cloud-download-outline" size={48} color={C.b300} />
          <Text style={[styles.emptyTitle, { color: C.text }]}>No Offline Downloads</Text>
          <Text style={[styles.emptySubtitle, { color: C.b200 }]}>
            {isOfflineSupported()
              ? 'Open any song menu or album to save tracks for offline playback.'
              : 'Offline audio downloads are available on the iOS and Android apps.'}
          </Text>
        </View>
      ) : (
        downloadedTracks.map((t) => (
          <View key={`dl-${t.id}`} style={[styles.trackRow, { borderBottomColor: C.divider }]}>
            <TouchableOpacity
              activeOpacity={0.7}
              style={styles.trackHitArea}
              onPress={() => void playTrack(t, downloadedTracks, { sourceLabel: 'Downloaded' })}
            >
              <Artwork uri={t.coverArt} title={t.title} size={44} radius={6} />
              <View style={styles.trackInfo}>
                <Text numberOfLines={1} style={[styles.trackTitle, { color: C.text }]}>{t.title}</Text>
                <Text numberOfLines={1} style={[styles.trackArtist, { color: C.b200 }]}>
                  {t.artist} · {formatOfflineBytes(offlineMap[t.id]?.sizeBytes ?? 0)}
                </Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => void toggleTrackOffline(t)}>
              <Ionicons name="trash-outline" size={20} color={C.b200} />
            </TouchableOpacity>
          </View>
        ))
      )}
    </ScrollView>
  );

  // ============================================================
  // TAB 3: SEARCH
  // ============================================================
  const renderSearch = () => {
    const showFilteredResults = searchQuery.trim().length > 0 || selectedLanguage !== 'All' || selectedGenre !== 'All';
    const hasAnyGroupMatch =
      searchGrouped.artists.length > 0 ||
      searchGrouped.albums.length > 0 ||
      searchGrouped.playlists.length > 0 ||
      searchGrouped.songs.length > 0;

    return (
      <ScrollView
        style={[styles.screenScroll, { backgroundColor: C.background }]}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: 130 + insets.bottom }]}
        showsVerticalScrollIndicator={false}
      >
        <Text style={[styles.largeTitle, { paddingHorizontal: 20, paddingTop: Math.max(insets.top, 14), color: C.text }]}>
          Search
        </Text>

        <View style={[styles.searchBarContainer, { backgroundColor: C.searchBarBg }]}>
          <Ionicons name="search" size={20} color={C.b200} />
          <TextInput
            placeholder="Artists, Songs, Albums, Genres, Languages..."
            placeholderTextColor={C.b200}
            value={searchQuery}
            onChangeText={setSearchQuery}
            onSubmitEditing={() => saveRecentSearch(searchQuery)}
            style={[styles.searchInput, { color: C.text }]}
            returnKeyType="search"
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => setSearchQuery('')}>
              <Ionicons name="close-circle" size={18} color={C.b200} />
            </TouchableOpacity>
          )}
        </View>

        {renderFilterChips()}

        {showFilteredResults ? (
          <View style={{ paddingHorizontal: 20, marginTop: 14 }}>
            {!hasAnyGroupMatch ? (
              <Text style={[styles.emptySearchText, { color: C.b200 }]}>No matching results found</Text>
            ) : (
              <>
                {searchGrouped.artists.length > 0 && (
                  <View style={{ marginBottom: 18 }}>
                    <Text style={[styles.sectionHeaderTitle, { color: C.text, paddingHorizontal: 0, marginBottom: 10 }]}>
                      Artists
                    </Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                      {searchGrouped.artists.map((artist) => (
                        <TouchableOpacity
                          key={`sr-art-${artist.name}`}
                          style={styles.searchGroupCard}
                          onPress={() => {
                            saveRecentSearch(searchQuery);
                            setSelectedArtist(artist.name);
                            setLibraryScreen('ArtistDetail');
                            setActiveTab('Library');
                          }}
                        >
                          <Artwork uri={artist.coverArt} title={artist.name} size={96} radius={48} />
                          <Text numberOfLines={1} style={[styles.cardTitle, { color: C.text, textAlign: 'center' }]}>
                            {artist.name}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </ScrollView>
                  </View>
                )}

                {searchGrouped.albums.length > 0 && (
                  <View style={{ marginBottom: 18 }}>
                    <Text style={[styles.sectionHeaderTitle, { color: C.text, paddingHorizontal: 0, marginBottom: 10 }]}>
                      Albums
                    </Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                      {searchGrouped.albums.map((alb) => (
                        <TouchableOpacity
                          key={`sr-alb-${alb.id}`}
                          style={styles.searchGroupCard}
                          onPress={() => {
                            saveRecentSearch(searchQuery);
                            setSelectedAlbum(alb);
                            setLibraryScreen('AlbumDetail');
                            setActiveTab('Library');
                          }}
                        >
                          <Artwork uri={alb.coverArt} title={alb.name} size={110} radius={10} />
                          <Text numberOfLines={1} style={[styles.cardTitle, { color: C.text }]}>{alb.name}</Text>
                          <Text numberOfLines={1} style={[styles.cardSubtitle, { color: C.b200 }]}>{alb.artist}</Text>
                        </TouchableOpacity>
                      ))}
                    </ScrollView>
                  </View>
                )}

                {searchGrouped.playlists.length > 0 && (
                  <View style={{ marginBottom: 18 }}>
                    <Text style={[styles.sectionHeaderTitle, { color: C.text, paddingHorizontal: 0, marginBottom: 10 }]}>
                      Playlists
                    </Text>
                    {searchGrouped.playlists.map((pl) => (
                      <TouchableOpacity
                        key={`sr-pl-${pl.id}`}
                        style={[styles.trackRow, { borderBottomColor: C.divider, paddingHorizontal: 0 }]}
                        onPress={() => {
                          saveRecentSearch(searchQuery);
                          setSelectedPlaylist(pl);
                          setLibraryScreen('PlaylistDetail');
                          setActiveTab('Library');
                        }}
                      >
                        <Artwork uri={pl.coverArt} title={pl.name} size={44} radius={6} />
                        <View style={styles.trackInfo}>
                          <Text numberOfLines={1} style={[styles.trackTitle, { color: C.text }]}>{pl.name}</Text>
                          <Text numberOfLines={1} style={[styles.trackArtist, { color: C.b200 }]}>{pl.tracks.length} songs</Text>
                        </View>
                        <Ionicons name="chevron-forward" size={18} color={C.b400} />
                      </TouchableOpacity>
                    ))}
                  </View>
                )}

                {searchGrouped.songs.length > 0 && (
                  <View>
                    <View style={styles.sectionHeaderRowNoPad}>
                      <Text style={[styles.sectionHeaderTitle, { color: C.text, paddingHorizontal: 0, marginBottom: 0 }]}>
                        Songs ({searchGrouped.songs.length})
                      </Text>
                      <TouchableOpacity onPress={() => void playTrack(searchGrouped.songs[0], searchGrouped.songs, { forceSequential: true, sourceLabel: 'Search Results' })}>
                        <Text style={[styles.sectionActionText, { color: C.red }]}>Play All</Text>
                      </TouchableOpacity>
                    </View>
                    {searchGrouped.songs.map((t) => (
                      <View key={t.id} style={[styles.trackRow, { borderBottomColor: C.divider, paddingHorizontal: 0 }]}>
                        <TouchableOpacity
                          activeOpacity={0.7}
                          style={styles.trackHitArea}
                          onPress={() => {
                            saveRecentSearch(searchQuery);
                            void playTrack(t, undefined, { useSmartQueue: true, sourceLabel: 'Search Radio' });
                          }}
                        >
                          <Artwork uri={t.coverArt} title={t.title} size={44} radius={6} />
                          <View style={styles.trackInfo}>
                            <Text numberOfLines={1} style={[styles.trackTitle, { color: C.text }]}>{t.title}</Text>
                            <Text numberOfLines={1} style={[styles.trackArtist, { color: C.b200 }]}>
                              {t.artist} · {t.album}
                            </Text>
                          </View>
                        </TouchableOpacity>
                        <Text style={[styles.trackDurationText, { color: C.b200 }]}>{formatTrackDuration(t.duration)}</Text>
                        <TouchableOpacity
                          onPress={() => { setContextMenuTrack(t); setIsContextMenuOpen(true); }}
                          style={{ marginRight: 10 }}
                        >
                          <Ionicons name="ellipsis-horizontal" size={20} color={C.b300} />
                        </TouchableOpacity>
                        <TouchableOpacity onPress={() => toggleFavorite(t)}>
                          <Ionicons
                            name={favorites.some((f) => f.id === t.id) ? 'heart' : 'heart-outline'}
                            size={22}
                            color={favorites.some((f) => f.id === t.id) ? C.red : C.b200}
                          />
                        </TouchableOpacity>
                      </View>
                    ))}
                  </View>
                )}
              </>
            )}
          </View>
        ) : (
          <View style={{ marginTop: 20, paddingHorizontal: 20 }}>
            {recentSearches.length > 0 && (
              <View style={{ marginBottom: 22 }}>
                <View style={styles.sectionHeaderRowNoPad}>
                  <Text style={[styles.sectionHeaderTitle, { color: C.text, paddingHorizontal: 0, marginBottom: 0 }]}>
                    Recent Searches
                  </Text>
                  <TouchableOpacity
                    onPress={() => {
                      setRecentSearches([]);
                      void AsyncStorage.removeItem(STORAGE_KEYS.recentSearches);
                    }}
                  >
                    <Text style={[styles.sectionActionText, { color: C.red }]}>Clear</Text>
                  </TouchableOpacity>
                </View>
                <View style={styles.recentSearchChipsWrap}>
                  {recentSearches.map((term) => (
                    <TouchableOpacity
                      key={`rs-${term}`}
                      style={[styles.filterChip, { backgroundColor: C.card, borderColor: C.divider }]}
                      onPress={() => setSearchQuery(term)}
                    >
                      <Text style={[styles.filterChipText, { color: C.text }]}>{term}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            )}

            <Text style={[styles.sectionHeaderTitle, { color: C.text, paddingHorizontal: 0 }]}>Recently Played</Text>
            {recentTracks.length === 0 ? (
              <Text style={[styles.emptySearchText, { color: C.b200 }]}>
                Play any song from your library to see it here.
              </Text>
            ) : (
              recentTracks.slice(0, 8).map((t) => (
                <View key={t.id} style={[styles.trackRow, { borderBottomColor: C.divider, paddingHorizontal: 0 }]}>
                  <TouchableOpacity
                    activeOpacity={0.7}
                    style={styles.trackHitArea}
                    onPress={() => void playTrack(t, undefined, { useSmartQueue: true })}
                  >
                    <Artwork uri={t.coverArt} title={t.title} size={44} radius={6} />
                    <View style={styles.trackInfo}>
                      <Text numberOfLines={1} style={[styles.trackTitle, { color: C.text }]}>{t.title}</Text>
                      <Text numberOfLines={1} style={[styles.trackArtist, { color: C.b200 }]}>{t.artist}</Text>
                    </View>
                  </TouchableOpacity>
                  <Text style={[styles.trackDurationText, { color: C.b200 }]}>{formatTrackDuration(t.duration)}</Text>
                </View>
              ))
            )}
          </View>
        )}
      </ScrollView>
    );
  };

  // ============================================================
  // MODAL 1: FULL NOW PLAYING (Blurred Artwork Backdrop + Swipe Down + Lyrics + Sleep Timer)
  // ============================================================
  const renderNowPlayingModal = () => {
    const baseTime = !hasStartedPlayback && savedResumePositionSec > 1
      ? savedResumePositionSec
      : playback.currentTime;
    const displayedCurrentTime = isSeeking ? seekPreviewSec : baseTime;
    const totalDuration = playback.duration || currentTrack?.duration || 0;
    const rawLyrics = currentTrack?.lyrics?.trim() || '';

    return (
      <Modal
        visible={isNowPlayingOpen}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => setIsNowPlayingOpen(false)}
      >
        <Animated.View
          style={[
            styles.nowPlayingModalContainer,
            {
              backgroundColor: C.background,
              paddingTop: Math.max(insets.top, 14),
              paddingBottom: Math.max(insets.bottom, 20),
              transform: [{ translateY: nowPlayingDragY }],
            },
          ]}
        >
          {currentTrack?.coverArt && (
            <>
              <Image
                source={{ uri: currentTrack.coverArt }}
                style={StyleSheet.absoluteFill}
                blurRadius={45}
                resizeMode="cover"
              />
              <BlurView
                intensity={isDarkTheme ? 80 : 75}
                tint={isDarkTheme ? 'dark' : 'light'}
                style={StyleSheet.absoluteFill}
              />
              <View
                pointerEvents="none"
                style={[
                  StyleSheet.absoluteFill,
                  {
                    backgroundColor: isDarkTheme ? 'rgba(0,0,0,0.52)' : 'rgba(245,245,247,0.72)',
                  },
                ]}
              />
            </>
          )}

          <StatusBar barStyle={isDarkTheme ? 'light-content' : 'dark-content'} />

          {/* Dismiss Handle (Tap or Swipe Down) + Playing Source */}
          <View {...nowPlayingDismissPan.panHandlers} style={styles.modalDismissHeader}>
            <TouchableOpacity
              hitSlop={{ top: 16, bottom: 16, left: 40, right: 40 }}
              onPress={() => setIsNowPlayingOpen(false)}
              style={[styles.modalHandleBar, { backgroundColor: C.b400 }]}
            />
            <Text numberOfLines={1} style={[styles.nowPlayingSourceLabel, { color: C.b200 }]}>
              Playing from: {playbackSourceLabel}
            </Text>
          </View>

          {currentTrack && (
            <ScrollView contentContainerStyle={styles.nowPlayingScroll} showsVerticalScrollIndicator={false}>
              {/* Artwork or Lyrics */}
              {nowPlayingTab === 'artwork' ? (
                <View style={[styles.nowPlayingArtworkWrapper, { width: NOW_PLAYING_ARTWORK_SIZE, height: NOW_PLAYING_ARTWORK_SIZE }]}>
                  <Artwork uri={currentTrack.coverArt} title={currentTrack.title} size={NOW_PLAYING_ARTWORK_SIZE} radius={16} />
                </View>
              ) : (
                <View
                  style={[
                    styles.lyricsContainer,
                    {
                      width: NOW_PLAYING_ARTWORK_SIZE,
                      height: NOW_PLAYING_ARTWORK_SIZE,
                      backgroundColor: isDarkTheme ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)',
                    },
                  ]}
                >
                  {parsedLrc.length > 0 ? (
                    <ScrollView ref={lyricsScrollRef} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingVertical: 18, paddingHorizontal: 14 }}>
                      {parsedLrc.map((line, idx) => {
                        const isActive = idx === activeLyricIndex;
                        return (
                          <TouchableOpacity
                            key={`${line.timeSec}-${idx}`}
                            onPress={() => {
                              if (!hasStartedPlayback) {
                                void playTrack(currentTrack, queue, { preserveOrder: true, startAtSec: line.timeSec });
                              } else {
                                void player.seekTo(line.timeSec);
                              }
                            }}
                            style={{ paddingVertical: 6 }}
                          >
                            <Text
                              style={[
                                styles.lyricLineText,
                                {
                                  color: isActive ? C.text : C.b300,
                                  fontWeight: isActive ? '700' : '500',
                                  fontSize: isActive ? 18 : 15,
                                },
                              ]}
                            >
                              {line.text}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </ScrollView>
                  ) : rawLyrics ? (
                    <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 16 }}>
                      <Text style={{ color: C.text, fontSize: 15, lineHeight: 24 }}>{rawLyrics}</Text>
                    </ScrollView>
                  ) : (
                    <View style={styles.emptyLyricsCenter}>
                      <Ionicons name="musical-notes-outline" size={34} color={C.b300} />
                      <Text style={{ color: C.b200, fontSize: 14, marginTop: 10, textAlign: 'center' }}>
                        No synced or embedded lyrics available for this track.
                      </Text>
                    </View>
                  )}
                </View>
              )}

              {/* Meta Row */}
              <View style={styles.nowPlayingMetaRow}>
                <View style={{ flex: 1, marginRight: 12 }}>
                  <Text numberOfLines={1} style={[styles.nowPlayingTitle, { color: C.text }]}>{currentTrack.title}</Text>
                  <Text numberOfLines={1} style={[styles.nowPlayingArtist, { color: C.b100 }]}>
                    {currentTrack.artist} — {currentTrack.album}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => toggleFavorite(currentTrack)}
                  style={[styles.nowPlayingDotsCircle, { backgroundColor: C.card }]}
                >
                  <Ionicons
                    name={favorites.some((f) => f.id === currentTrack.id) ? 'heart' : 'heart-outline'}
                    size={24}
                    color={favorites.some((f) => f.id === currentTrack.id) ? C.red : C.text}
                  />
                </TouchableOpacity>
              </View>

              {/* Scrubber (smooth without drag jitter) */}
              <Slider
                style={styles.scrubberSlider}
                minimumValue={0}
                maximumValue={Math.max(totalDuration, 1)}
                value={displayedCurrentTime}
                minimumTrackTintColor={C.text}
                maximumTrackTintColor={C.b400}
                thumbTintColor={C.text}
                onValueChange={(val) => {
                  setIsSeeking(true);
                  setSeekPreviewSec(val);
                }}
                onSlidingComplete={(val) => {
                  if (!hasStartedPlayback) {
                    void playTrack(currentTrack, queue, { preserveOrder: true, startAtSec: val });
                  } else {
                    void player.seekTo(val);
                  }
                  setIsSeeking(false);
                }}
              />
              <View style={styles.scrubberTimeRow}>
                <Text style={[styles.scrubberTimeText, { color: C.b200 }]}>{formatTime(displayedCurrentTime)}</Text>
                <Text style={[styles.scrubberTimeText, { color: C.b200 }]}>{formatTime(totalDuration)}</Text>
              </View>

              {/* Controls */}
              <View style={styles.nowPlayingControls}>
                <TouchableOpacity activeOpacity={0.7} onPress={() => void playPreviousTrack()}>
                  <Ionicons name="play-back" size={42} color={C.text} />
                </TouchableOpacity>
                <TouchableOpacity
                  activeOpacity={0.8}
                  style={styles.nowPlayingPlayButton}
                  onPress={togglePlayback}
                >
                  <Ionicons name={playback.playing ? 'pause' : 'play'} size={50} color={C.text} />
                </TouchableOpacity>
                <TouchableOpacity activeOpacity={0.7} onPress={() => void playNextTrack(false)}>
                  <Ionicons name="play-forward" size={42} color={C.text} />
                </TouchableOpacity>
              </View>

              {/* Volume */}
              <View style={styles.volumeRow}>
                <Ionicons name="volume-low" size={20} color={C.b200} />
                <Slider
                  style={styles.volumeSlider}
                  minimumValue={0}
                  maximumValue={1}
                  value={volume}
                  minimumTrackTintColor={C.text}
                  maximumTrackTintColor={C.b400}
                  thumbTintColor={C.text}
                  onValueChange={(val) => {
                    setVolume(val);
                    try { player.volume = val; } catch {}
                  }}
                />
                <Ionicons name="volume-high" size={20} color={C.b200} />
              </View>

              {/* Secondary Controls (Shuffle, Repeat, Autoplay Radio, Lyrics, Sleep Timer, Queue) */}
              <View style={styles.nowPlayingBottomBar}>
                <TouchableOpacity onPress={toggleShuffle}>
                  <Ionicons name="shuffle" size={23} color={shuffle ? C.red : C.b200} />
                </TouchableOpacity>
                <TouchableOpacity onPress={cycleRepeatMode} style={styles.repeatButton}>
                  <Ionicons name="repeat" size={23} color={repeatMode !== 'off' ? C.red : C.b200} />
                  {repeatMode === 'one' && (
                    <View style={[styles.repeatOneBadge, { backgroundColor: C.red }]}>
                      <Text style={styles.repeatOneBadgeText}>1</Text>
                    </View>
                  )}
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setAutoPlay((prev) => !prev)}>
                  <Ionicons name="infinite" size={25} color={autoPlay ? C.red : C.b200} />
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setNowPlayingTab((t) => (t === 'artwork' ? 'lyrics' : 'artwork'))}>
                  <Ionicons name="chatbox-ellipses-outline" size={22} color={nowPlayingTab === 'lyrics' ? C.red : C.b200} />
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setIsSleepTimerOpen(true)} style={styles.repeatButton}>
                  <Ionicons name={sleepTimerOption ? 'moon' : 'moon-outline'} size={22} color={sleepTimerOption ? C.red : C.b200} />
                  {!!sleepRemainingLabel && (
                    <View style={[styles.sleepBadge, { backgroundColor: C.red }]}>
                      <Text style={styles.repeatOneBadgeText}>{sleepRemainingLabel}</Text>
                    </View>
                  )}
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setShowQueue(!showQueue)}>
                  <Ionicons name="list" size={25} color={showQueue ? C.red : C.b200} />
                </TouchableOpacity>
              </View>

              {isSleepTimerOpen && (
                <View style={[styles.queueContainer, { backgroundColor: C.card, marginTop: 14 }]}>
                  <View style={styles.queueHeaderRow}>
                    <Text style={[styles.queueHeaderTitle, { color: C.text }]}>Sleep Timer</Text>
                    <TouchableOpacity onPress={() => setIsSleepTimerOpen(false)}>
                      <Ionicons name="close" size={20} color={C.b200} />
                    </TouchableOpacity>
                  </View>
                  {[
                    { label: 'Off', value: 0 as SleepTimerOption },
                    { label: '5 minutes', value: 5 as SleepTimerOption },
                    { label: '15 minutes', value: 15 as SleepTimerOption },
                    { label: '30 minutes', value: 30 as SleepTimerOption },
                    { label: '45 minutes', value: 45 as SleepTimerOption },
                    { label: 'End of current track', value: 'end_of_track' as SleepTimerOption },
                  ].map((opt) => (
                    <TouchableOpacity
                      key={String(opt.value)}
                      style={[styles.sleepModalOption, { borderBottomColor: C.divider }]}
                      onPress={() => selectSleepTimer(opt.value)}
                    >
                      <Text style={{ fontSize: 15, color: sleepTimerOption === opt.value ? C.red : C.text, fontWeight: sleepTimerOption === opt.value ? '700' : '400' }}>
                        {opt.label}
                      </Text>
                      {sleepTimerOption === opt.value && <Ionicons name="checkmark" size={18} color={C.red} />}
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              {/* Up Next / History + Suggested Next Drawer */}
              {showQueue && (
                <View style={[styles.queueContainer, { backgroundColor: C.card }]}>
                  <View style={styles.queueTabRow}>
                    <TouchableOpacity
                      onPress={() => setQueueTab('upnext')}
                      style={[
                        styles.queueTabButton,
                        queueTab === 'upnext' && { backgroundColor: C.pill },
                      ]}
                    >
                      <Text style={[styles.queueTabText, { color: queueTab === 'upnext' ? C.text : C.b200 }]}>
                        Up Next ({queue.length})
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => setQueueTab('history')}
                      style={[
                        styles.queueTabButton,
                        queueTab === 'history' && { backgroundColor: C.pill },
                      ]}
                    >
                      <Text style={[styles.queueTabText, { color: queueTab === 'history' ? C.text : C.b200 }]}>
                        History ({recentTracks.length})
                      </Text>
                    </TouchableOpacity>
                  </View>

                  {queueTab === 'upnext' ? (
                    <>
                      <View style={styles.queueActionsRow}>
                        <TouchableOpacity
                          onPress={() => setAutoPlay((prev) => !prev)}
                          style={[styles.queueActionPill, { borderColor: autoPlay ? C.red : C.divider }]}
                        >
                          <Ionicons name="infinite" size={14} color={autoPlay ? C.red : C.b200} />
                          <Text style={{ fontSize: 12, color: autoPlay ? C.red : C.b200, fontWeight: '600' }}>
                            Autoplay {autoPlay ? 'On' : 'Off'}
                          </Text>
                        </TouchableOpacity>

                        <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
                          {queue.length > 0 && (
                            <TouchableOpacity
                              onPress={() => {
                                const stamp = new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
                                setNewPlaylistTitle(`Queue Mix · ${stamp}`);
                                setNewPlaylistDescription('Saved from Up Next queue');
                                setSaveQueueToNewPlaylist(true);
                                setIsNowPlayingOpen(false);
                                setIsNewPlaylistOpen(true);
                              }}
                            >
                              <Text style={{ fontSize: 12, color: C.red, fontWeight: '600' }}>Save Playlist</Text>
                            </TouchableOpacity>
                          )}
                          {queue.length > 1 && (
                            <TouchableOpacity onPress={clearUpNextQueue}>
                              <Text style={{ fontSize: 12, color: C.b200, fontWeight: '600' }}>Clear</Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      </View>

                      {queue.map((item, index) => {
                        const isCurrent = item.id === currentTrack.id;
                        return (
                          <View
                            key={`${item.id}-${index}`}
                            style={[styles.queueRow, { borderBottomColor: C.divider }]}
                          >
                            <TouchableOpacity
                              activeOpacity={0.7}
                              style={styles.queueItemHit}
                              onPress={() => void playTrack(item, queue, { preserveOrder: true })}
                            >
                              <Artwork uri={item.coverArt} title={item.title} size={40} radius={6} />
                              <View style={{ flex: 1, marginLeft: 12 }}>
                                <Text
                                  numberOfLines={1}
                                  style={[styles.queueItemTitle, { color: isCurrent ? C.red : C.text }]}
                                >
                                  {item.title}
                                </Text>
                                <Text numberOfLines={1} style={[styles.queueItemArtist, { color: C.b200 }]}>
                                  {item.artist} · {formatTrackDuration(item.duration)}
                                </Text>
                              </View>
                            </TouchableOpacity>
                            {isCurrent ? (
                              <Ionicons name="volume-high" size={18} color={C.red} />
                            ) : (
                              <View style={styles.queueItemControls}>
                                <TouchableOpacity
                                  disabled={index === 0}
                                  onPress={() => moveQueueItem(index, index - 1)}
                                  style={{ padding: 4, opacity: index === 0 ? 0.3 : 1 }}
                                >
                                  <Ionicons name="chevron-up" size={18} color={C.b200} />
                                </TouchableOpacity>
                                <TouchableOpacity
                                  disabled={index === queue.length - 1}
                                  onPress={() => moveQueueItem(index, index + 1)}
                                  style={{ padding: 4, opacity: index === queue.length - 1 ? 0.3 : 1 }}
                                >
                                  <Ionicons name="chevron-down" size={18} color={C.b200} />
                                </TouchableOpacity>
                                <TouchableOpacity
                                  onPress={() => removeFromQueue(index)}
                                  style={{ padding: 4 }}
                                >
                                  <Ionicons name="close-circle-outline" size={18} color={C.b200} />
                                </TouchableOpacity>
                              </View>
                            )}
                          </View>
                        );
                      })}

                      {/* Suggested Next based on current listening */}
                      {suggestedNextTracks.length > 0 && (
                        <View style={styles.suggestedSection}>
                          <View style={styles.queueHeaderRow}>
                            <View>
                              <Text style={[styles.queueHeaderTitle, { color: C.text, fontSize: 15 }]}>
                                Suggested Next
                              </Text>
                              <Text style={{ color: C.b200, fontSize: 11 }}>
                                Based on {currentTrack.artist} &amp; listening history
                              </Text>
                            </View>
                            <TouchableOpacity onPress={() => setSuggestionSeed((s) => s + 1)}>
                              <Ionicons name="refresh" size={18} color={C.red} />
                            </TouchableOpacity>
                          </View>

                          {suggestedNextTracks.map((sug) => (
                            <View key={`sug-${sug.id}`} style={[styles.queueRow, { borderBottomColor: C.divider }]}>
                              <TouchableOpacity
                                activeOpacity={0.7}
                                style={styles.queueItemHit}
                                onPress={() => void playTrack(sug, undefined, { useSmartQueue: true })}
                              >
                                <Artwork uri={sug.coverArt} title={sug.title} size={38} radius={6} />
                                <View style={{ flex: 1, marginLeft: 10 }}>
                                  <Text numberOfLines={1} style={[styles.queueItemTitle, { color: C.text }]}>
                                    {sug.title}
                                  </Text>
                                  <Text numberOfLines={1} style={[styles.queueItemArtist, { color: C.b200 }]}>
                                    {sug.artist}{sug.language ? ` · ${sug.language}` : ''}
                                  </Text>
                                </View>
                              </TouchableOpacity>
                              <TouchableOpacity
                                onPress={() => addTrackToQueueEnd(sug)}
                                style={{ padding: 6 }}
                              >
                                <Ionicons name="add-circle-outline" size={20} color={C.red} />
                              </TouchableOpacity>
                            </View>
                          ))}
                        </View>
                      )}
                    </>
                  ) : recentTracks.length === 0 ? (
                    <Text style={{ color: C.b200, fontSize: 13, paddingVertical: 14 }}>
                      No listening history yet.
                    </Text>
                  ) : (
                    recentTracks.map((item, idx) => (
                      <TouchableOpacity
                        key={`hist-${item.id}-${idx}`}
                        activeOpacity={0.7}
                        style={[styles.queueRow, { borderBottomColor: C.divider }]}
                        onPress={() => void playTrack(item, undefined, { useSmartQueue: true })}
                      >
                        <Artwork uri={item.coverArt} title={item.title} size={40} radius={6} />
                        <View style={{ flex: 1, marginLeft: 12 }}>
                          <Text numberOfLines={1} style={[styles.queueItemTitle, { color: C.text }]}>
                            {item.title}
                          </Text>
                          <Text numberOfLines={1} style={[styles.queueItemArtist, { color: C.b200 }]}>
                            {item.artist} · {formatTrackDuration(item.duration)}
                          </Text>
                        </View>
                        <Ionicons name="play-outline" size={18} color={C.b200} />
                      </TouchableOpacity>
                    ))
                  )}
                </View>
              )}
            </ScrollView>
          )}
        </Animated.View>
      </Modal>
    );
  };

  // ============================================================
  // MODAL 2: SERVER SETTINGS
  // ============================================================
  const renderServerSettingsModal = () => (
    <Modal
      visible={isServerSettingsOpen}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={() => setIsServerSettingsOpen(false)}
    >
      <View
        style={[
          styles.accountModalContainer,
          {
            backgroundColor: C.card,
            paddingTop: Math.max(insets.top, 14),
            paddingBottom: Math.max(insets.bottom, 20),
          },
        ]}
      >
        <View style={[styles.accountHeader, { borderBottomColor: C.divider }]}>
          <Text style={[styles.accountTitle, { color: C.text }]}>Server & Settings</Text>
          <TouchableOpacity style={styles.accountDoneButton} onPress={() => setIsServerSettingsOpen(false)}>
            <Text style={[styles.accountDoneRed, { color: C.red }]}>Done</Text>
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={{ paddingBottom: 40, paddingHorizontal: 20 }}>
          <View style={[styles.serverCard, { backgroundColor: C.background, borderColor: C.divider }]}>
            <View style={styles.serverCardHeader}>
              <Ionicons name="server" size={22} color={isConnected ? '#34C759' : C.red} />
              <Text style={[styles.serverCardTitle, { color: C.text }]}>NAS Music Server</Text>
              <View style={[styles.statusBadge, { backgroundColor: isConnected ? '#1A3824' : '#3A1E22' }]}>
                <Text style={{ color: isConnected ? '#34C759' : C.red, fontSize: 12, fontWeight: '700' }}>
                  {isConnected ? 'ONLINE' : 'OFFLINE'}
                </Text>
              </View>
            </View>

            <Text style={[styles.serverLabel, { color: C.b200 }]}>API ADDRESS / BASE URL</Text>
            <TextInput
              value={serverUrl}
              onChangeText={setServerUrl}
              placeholder="http://192.168.1.20:8000"
              placeholderTextColor={C.b300}
              autoCapitalize="none"
              keyboardType="url"
              style={[styles.serverInput, { color: C.text, backgroundColor: C.card, borderColor: C.divider }]}
            />

            {!!serverStatusMessage && (
              <Text style={{ color: isConnected ? '#34C759' : C.red, fontSize: 13, marginTop: 10 }}>
                {serverStatusMessage}
              </Text>
            )}

            <TouchableOpacity
              activeOpacity={0.8}
              disabled={isConnectingServer}
              style={[styles.serverConnectButton, { backgroundColor: C.red }, isConnectingServer && { opacity: 0.6 }]}
              onPress={() => void connectServer(serverUrl)}
            >
              {isConnectingServer ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.serverConnectButtonText}>
                  {isConnected ? 'Sync & Re-pull from NAS' : 'Connect & Save'}
                </Text>
              )}
            </TouchableOpacity>
          </View>

          {/* Stats */}
          <View style={[styles.statsCard, { backgroundColor: C.background, borderColor: C.divider }]}>
            <Text style={[styles.statsHeaderTitle, { color: C.text }]}>Catalog Statistics</Text>
            {[
              { label: 'Total Songs', value: tracks.length },
              { label: 'Albums', value: albums.length },
              { label: 'Artists', value: artistsList.length },
              { label: 'Favorites', value: favorites.length },
              { label: 'Offline Downloads', value: `${downloadedTracks.length} (${formatOfflineBytes(offlineTotalBytes)})` },
            ].map((row) => (
              <View key={row.label} style={[styles.statsRow, { borderBottomColor: C.divider }]}>
                <Text style={[styles.statsLabel, { color: C.b100 }]}>{row.label}</Text>
                <Text style={[styles.statsValue, { color: C.text }]}>{row.value}</Text>
              </View>
            ))}
            {downloadedTracks.length > 0 && (
              <TouchableOpacity
                style={[styles.disconnectButton, { marginTop: 10, paddingVertical: 8 }]}
                onPress={() => void handleClearOfflineCache()}
              >
                <Text style={[styles.disconnectButtonText, { color: C.red }]}>Clear Offline Downloads</Text>
              </TouchableOpacity>
            )}
          </View>

          {isConnected && (
            <TouchableOpacity
              style={styles.disconnectButton}
              onPress={async () => {
                await AsyncStorage.removeItem(STORAGE_KEYS.config);
                setClient(null);
                setIsConnected(false);
                setTracks([]);
                setAlbums([]);
                setCurrentTrack(null);
                setHasStartedPlayback(false);
                setServerStatusMessage('Server disconnected.');
              }}
            >
              <Text style={[styles.disconnectButtonText, { color: C.red }]}>Disconnect Server</Text>
            </TouchableOpacity>
          )}
        </ScrollView>
      </View>
    </Modal>
  );

  // ============================================================
  // MODAL 3: NEW PLAYLIST
  // ============================================================
  const renderNewPlaylistModal = () => (
    <Modal
      visible={isNewPlaylistOpen}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={() => {
        setSaveQueueToNewPlaylist(false);
        setIsNewPlaylistOpen(false);
      }}
    >
      <View
        style={[
          styles.accountModalContainer,
          {
            backgroundColor: C.card,
            paddingTop: Math.max(insets.top, 14),
            paddingBottom: Math.max(insets.bottom, 20),
          },
        ]}
      >
        <View style={[styles.newPlaylistHeader, { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.divider }]}>
          <TouchableOpacity
            onPress={() => {
              setSaveQueueToNewPlaylist(false);
              setIsNewPlaylistOpen(false);
            }}
          >
            <Text style={[styles.headerActionRed, { color: C.red }]}>Cancel</Text>
          </TouchableOpacity>
          <Text style={[styles.newPlaylistModalTitle, { color: C.text }]}>New Playlist</Text>
          <TouchableOpacity onPress={handleCreatePlaylist}>
            <Text style={[styles.headerActionRed, { color: C.red }]}>Done</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.newPlaylistContent}>
          <View style={[styles.newPlaylistCoverBox, { backgroundColor: C.pill }]}>
            <Text style={{ fontSize: 64, fontWeight: '500', color: C.text }}>
              {newPlaylistTitle.trim() ? newPlaylistTitle.trim().charAt(0).toUpperCase() : '♪'}
            </Text>
          </View>

          <TextInput
            placeholder="Playlist Name"
            placeholderTextColor={C.b200}
            value={newPlaylistTitle}
            onChangeText={setNewPlaylistTitle}
            style={[styles.playlistInput, { color: C.text }]}
          />
          <View style={[styles.accountDivider, { backgroundColor: C.divider }]} />

          <TextInput
            placeholder="Description (Optional)"
            placeholderTextColor={C.b200}
            value={newPlaylistDescription}
            onChangeText={setNewPlaylistDescription}
            style={[styles.playlistInput, { color: C.text }]}
          />
          <View style={[styles.accountDivider, { backgroundColor: C.divider }]} />
        </View>
      </View>
    </Modal>
  );

  // ============================================================
  // MODAL 4: ADD TO PLAYLIST (pick existing playlist)
  // ============================================================
  const renderAddToPlaylistModal = () => (
    <Modal
      visible={isAddToPlaylistOpen}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={() => setIsAddToPlaylistOpen(false)}
    >
      <View
        style={[
          styles.accountModalContainer,
          {
            backgroundColor: C.card,
            paddingTop: Math.max(insets.top, 14),
            paddingBottom: Math.max(insets.bottom, 20),
          },
        ]}
      >
        <View style={[styles.accountHeader, { borderBottomColor: C.divider }]}>
          <Text style={[styles.accountTitle, { color: C.text }]}>Add to Playlist</Text>
          <TouchableOpacity style={styles.accountDoneButton} onPress={() => setIsAddToPlaylistOpen(false)}>
            <Text style={[styles.accountDoneRed, { color: C.red }]}>Cancel</Text>
          </TouchableOpacity>
        </View>

        {contextMenuTrack && (
          <View style={[styles.addToPlaylistTrackRow, { borderBottomColor: C.divider }]}>
            <Artwork uri={contextMenuTrack.coverArt} title={contextMenuTrack.title} size={40} radius={6} />
            <View style={{ marginLeft: 12 }}>
              <Text numberOfLines={1} style={[styles.trackTitle, { color: C.text, fontSize: 14 }]}>{contextMenuTrack.title}</Text>
              <Text numberOfLines={1} style={[styles.trackArtist, { color: C.b200 }]}>{contextMenuTrack.artist}</Text>
            </View>
          </View>
        )}

        {/* New Playlist option */}
        <TouchableOpacity
          style={[styles.playlistPickRow, { borderBottomColor: C.divider }]}
          onPress={() => {
            setIsAddToPlaylistOpen(false);
            setIsNewPlaylistOpen(true);
          }}
        >
          <View style={[styles.playlistPickIcon, { backgroundColor: C.pill }]}>
            <Ionicons name="add" size={24} color={C.red} />
          </View>
          <Text style={[styles.playlistPickText, { color: C.red }]}>New Playlist...</Text>
        </TouchableOpacity>

        <FlatList
          data={playlists}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={[styles.playlistPickRow, { borderBottomColor: C.divider }]}
              onPress={() => {
                if (contextMenuTrack) addTrackToPlaylist(contextMenuTrack, item);
                setIsAddToPlaylistOpen(false);
              }}
            >
              <Artwork uri={item.coverArt} title={item.name} size={44} radius={6} />
              <View style={{ flex: 1, marginLeft: 14 }}>
                <Text numberOfLines={1} style={[styles.playlistPickText, { color: C.text }]}>{item.name}</Text>
                <Text style={{ color: C.b200, fontSize: 13, marginTop: 2 }}>{item.tracks.length} songs</Text>
              </View>
              {contextMenuTrack && item.tracks.some((t) => t.id === contextMenuTrack.id) && (
                <Ionicons name="checkmark-circle" size={22} color={C.red} />
              )}
            </TouchableOpacity>
          )}
          ListEmptyComponent={
            <Text style={[styles.emptySearchText, { color: C.b200, textAlign: 'center', marginTop: 32 }]}>
              No playlists yet. Create one above.
            </Text>
          }
        />
      </View>
    </Modal>
  );

  // ============================================================
  // MODAL 5: RENAME PLAYLIST
  // ============================================================
  const renderRenamePlaylistModal = () => (
    <Modal
      visible={isRenamePlaylistOpen}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={() => setIsRenamePlaylistOpen(false)}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1 }}
      >
        <View
          style={[
            styles.accountModalContainer,
            {
              backgroundColor: C.card,
              paddingTop: Math.max(insets.top, 14),
              paddingBottom: Math.max(insets.bottom, 20),
            },
          ]}
        >
          <View style={[styles.newPlaylistHeader, { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.divider }]}>
            <TouchableOpacity onPress={() => { setIsRenamePlaylistOpen(false); setRenamePlaylistTitle(''); }}>
              <Text style={[styles.headerActionRed, { color: C.red }]}>Cancel</Text>
            </TouchableOpacity>
            <Text style={[styles.newPlaylistModalTitle, { color: C.text }]}>Rename</Text>
            <TouchableOpacity onPress={handleRenamePlaylist}>
              <Text style={[styles.headerActionRed, { color: C.red }]}>Done</Text>
            </TouchableOpacity>
          </View>

          <View style={[styles.newPlaylistContent, { paddingTop: 32 }]}>
            <TextInput
              placeholder="Playlist Name"
              placeholderTextColor={C.b200}
              value={renamePlaylistTitle}
              onChangeText={setRenamePlaylistTitle}
              style={[styles.playlistInput, { color: C.text, fontSize: 20, fontWeight: '500' }]}
              autoFocus
            />
            <View style={[styles.accountDivider, { backgroundColor: C.divider }]} />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );

  // ============================================================
  // POPUP: SORT MENU
  // ============================================================
  const renderSortMenu = () => (
    <Modal
      visible={isSortOpen}
      transparent
      animationType="fade"
      onRequestClose={() => setIsSortOpen(false)}
    >
      <Pressable style={styles.popupOverlay} onPress={() => setIsSortOpen(false)}>
        <View style={[styles.sortMenuCard, { backgroundColor: C.cardSecondary, borderColor: C.divider }]}>
          {(['Title', 'Recently Added', 'Newest First', 'Oldest First'] as SortOption[]).map((opt) => (
            <TouchableOpacity
              key={opt}
              style={[styles.sortOptionRow, { borderBottomColor: C.divider }]}
              onPress={() => { setSortOption(opt); setIsSortOpen(false); }}
            >
              {sortOption === opt ? (
                <Ionicons name="checkmark" size={19} color={C.text} style={{ marginRight: 8 }} />
              ) : (
                <View style={{ width: 27 }} />
              )}
              <Text style={[styles.sortOptionText, { color: C.text }]}>{opt}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </Pressable>
    </Modal>
  );

  // ============================================================
  // POPUP: CONTEXT MENU
  // ============================================================
  const renderContextMenu = () => (
    <Modal
      visible={isContextMenuOpen}
      transparent
      animationType="fade"
      onRequestClose={() => setIsContextMenuOpen(false)}
    >
      <Pressable style={styles.popupOverlay} onPress={() => setIsContextMenuOpen(false)}>
        <View style={[styles.contextMenuCard, { backgroundColor: C.cardSecondary, borderColor: C.divider }]}>
          <TouchableOpacity
            style={styles.contextRow}
            onPress={() => {
              setIsContextMenuOpen(false);
              if (contextMenuTrack) {
                const curIdx = queue.findIndex((item) => item.id === currentTrack?.id);
                const without = queue.filter((item) => item.id !== contextMenuTrack.id);
                const insertAt = curIdx >= 0 ? Math.min(without.length, curIdx + 1) : 0;
                const next = [...without];
                next.splice(insertAt, 0, contextMenuTrack);
                setQueue(next);
                setUnshuffledQueue(next);
              }
            }}
          >
            <Text style={[styles.contextWhiteText, { color: C.text }]}>Play Next</Text>
            <Ionicons name="play-skip-forward" size={20} color={C.text} />
          </TouchableOpacity>
          <View style={[styles.accountDivider, { backgroundColor: C.divider }]} />

          <TouchableOpacity
            style={styles.contextRow}
            onPress={() => {
              setIsContextMenuOpen(false);
              if (contextMenuTrack) addTrackToQueueEnd(contextMenuTrack);
            }}
          >
            <Text style={[styles.contextWhiteText, { color: C.text }]}>Add to Queue</Text>
            <Ionicons name="list" size={20} color={C.text} />
          </TouchableOpacity>
          <View style={[styles.accountDivider, { backgroundColor: C.divider }]} />

          <TouchableOpacity
            style={styles.contextRow}
            onPress={() => {
              setIsContextMenuOpen(false);
              if (contextMenuTrack?.albumId) {
                const alb = albums.find((a) => a.id === contextMenuTrack.albumId);
                if (alb) { setSelectedAlbum(alb); setLibraryScreen('AlbumDetail'); setActiveTab('Library'); }
              }
            }}
          >
            <Text style={[styles.contextWhiteText, { color: C.text }]}>Go to Album</Text>
            <Ionicons name="albums" size={20} color={C.text} />
          </TouchableOpacity>
          <View style={[styles.accountDivider, { backgroundColor: C.divider }]} />

          <TouchableOpacity
            style={styles.contextRow}
            onPress={() => {
              setIsContextMenuOpen(false);
              if (contextMenuTrack) toggleFavorite(contextMenuTrack);
            }}
          >
            <Text style={[styles.contextWhiteText, { color: C.text }]}>
              {contextMenuTrack && favorites.some((f) => f.id === contextMenuTrack.id)
                ? 'Remove from Favorites'
                : 'Love / Favorite'}
            </Text>
            <Ionicons
              name={contextMenuTrack && favorites.some((f) => f.id === contextMenuTrack.id) ? 'heart' : 'heart-outline'}
              size={20}
              color={C.red}
            />
          </TouchableOpacity>
          <View style={[styles.accountDivider, { backgroundColor: C.divider }]} />

          {/* ADD TO PLAYLIST — now opens picker */}
          <TouchableOpacity
            style={styles.contextRow}
            onPress={() => {
              setIsContextMenuOpen(false);
              setIsAddToPlaylistOpen(true);
            }}
          >
            <Text style={[styles.contextWhiteText, { color: C.text }]}>Add to Playlist...</Text>
            <Ionicons name="add-circle-outline" size={20} color={C.text} />
          </TouchableOpacity>
          <View style={[styles.accountDivider, { backgroundColor: C.divider }]} />

          <TouchableOpacity
            style={styles.contextRow}
            onPress={() => {
              setIsContextMenuOpen(false);
              if (contextMenuTrack) void toggleTrackOffline(contextMenuTrack);
            }}
          >
            <Text style={[styles.contextWhiteText, { color: C.text }]}>
              {contextMenuTrack && offlineMap[contextMenuTrack.id]
                ? 'Remove Offline Download'
                : 'Download for Offline'}
            </Text>
            <Ionicons
              name={contextMenuTrack && offlineMap[contextMenuTrack.id] ? 'checkmark-circle' : 'cloud-download-outline'}
              size={20}
              color={contextMenuTrack && offlineMap[contextMenuTrack.id] ? '#34C759' : C.text}
            />
          </TouchableOpacity>
        </View>
      </Pressable>
    </Modal>
  );

  // ============================================================
  // LIBRARY SCREEN ROUTER
  // ============================================================
  const renderLibraryContent = () => {
    switch (libraryScreen) {
      case 'Playlists': return renderPlaylistsScreen();
      case 'PlaylistDetail':
      case 'AlbumDetail': return renderDetailScreen();
      case 'Artists': return renderArtistsScreen();
      case 'ArtistDetail': return renderArtistDetailScreen();
      case 'Songs': return renderSongsScreen();
      case 'Favorites': return renderFavoritesScreen();
      case 'Downloaded': return renderDownloadedScreen();
      case 'LibraryHome':
      default: return renderLibraryHome();
    }
  };

  const renderCurrentTab = () => {
    switch (activeTab) {
      case 'ListenNow': return renderListenNow();
      case 'Library': return renderLibraryContent();
      case 'Search': return renderSearch();
    }
  };

  // ============================================================
  // ROOT RENDER
  // ============================================================
  return (
    <View style={[styles.appContainer, { backgroundColor: C.background }]}>
      <StatusBar
        barStyle={isDarkTheme ? 'light-content' : 'dark-content'}
      />
      {showBrandSplash && (
        <View style={styles.brandSplash}>
          <View style={styles.brandLogoGlow}>
            <Image
              source={require('./assets/apple_music_icon.png')}
              style={styles.brandLogo}
              resizeMode="contain"
            />
          </View>
          <Text style={styles.brandName}>Sonora</Text>
          <Text style={styles.brandTagline}>MUSIC, MADE PERSONAL</Text>
          <View style={styles.brandAccent} />
        </View>
      )}
      <View style={[styles.screenWrapper, { backgroundColor: C.background }]}>
        {renderCurrentTab()}
        {renderMiniPlayer()}
        {renderTabBar()}
      </View>

      {/* Modals */}
      {renderNowPlayingModal()}
      {renderServerSettingsModal()}
      {renderNewPlaylistModal()}
      {renderAddToPlaylistModal()}
      {renderRenamePlaylistModal()}
      {renderSortMenu()}
      {renderContextMenu()}
    </View>
  );
}

// ============================================================
// STATIC STYLES (theme-dynamic values passed inline)
// ============================================================
const styles = StyleSheet.create({
  appContainer: { flex: 1 },
  screenWrapper: { flex: 1 },
  brandSplash: {
    ...StyleSheet.absoluteFill,
    pointerEvents: 'none',
    zIndex: 10,
    backgroundColor: '#08080B',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandLogoGlow: {
    width: 142,
    height: 142,
    borderRadius: 42,
    backgroundColor: '#151013',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#FB0808',
    shadowOpacity: 0.35,
    shadowRadius: 34,
    shadowOffset: { width: 0, height: 0 },
    elevation: 12,
  },
  brandLogo: { width: 112, height: 112, borderRadius: 28 },
  brandName: { color: '#FFFFFF', fontSize: 25, fontWeight: '600', marginTop: 25 },
  brandTagline: { color: '#969197', fontSize: 11, fontWeight: '500', marginTop: 7 },
  brandAccent: { width: 32, height: 3, borderRadius: 2, backgroundColor: '#FB0808', marginTop: 18 },
  screenScroll: { flex: 1 },
  scrollContent: { paddingBottom: 130 },

  // Headers
  largeHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingBottom: 4,
  },
  largeTitle: {
    fontSize: 34,
    fontWeight: '600',
    letterSpacing: 0,
  },
  headerSubtitle: {
    fontSize: 12,
    fontWeight: '500',
    marginTop: 2,
    letterSpacing: 0,
  },
  headerButton: { paddingVertical: 6, paddingHorizontal: 4 },
  headerActionRed: { fontSize: 17, fontWeight: '500' },
  headerIconsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  serverIconButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleDivider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: 20,
    marginTop: 8,
    marginBottom: 8,
  },

  subHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 4,
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: -4,
  },
  backButtonText: {
    fontSize: 17,
    fontWeight: '500',
    marginLeft: 2,
  },
  subScreenTitle: {
    fontSize: 34,
    fontWeight: '600',
    paddingHorizontal: 20,
    marginTop: 8,
    letterSpacing: 0,
  },

  loadingContainer: { padding: 30, alignItems: 'center' },
  loadingText: { fontSize: 14, marginTop: 12 },

  // Hero Card
  personalHeroCard: {
    marginHorizontal: 20,
    marginTop: 14,
    borderRadius: 14,
    padding: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.06)',
  },
  personalHeroLeft: { flex: 1, marginRight: 12 },
  heroKicker: { fontSize: 11, fontWeight: '600', letterSpacing: 0 },
  heroTitle: { fontSize: 20, fontWeight: '600', marginTop: 4 },
  heroDetail: { fontSize: 13, marginTop: 4 },
  heroPlayCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },

  emptyServerCard: {
    marginHorizontal: 20,
    marginTop: 20,
    borderRadius: 14,
    padding: 24,
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
  emptyServerTitle: { fontSize: 20, fontWeight: '600', marginTop: 14 },
  emptyServerSubtitle: { fontSize: 14, textAlign: 'center', marginTop: 6, lineHeight: 20 },
  emptyServerButton: { paddingHorizontal: 24, paddingVertical: 12, borderRadius: 10, marginTop: 18 },
  emptyServerButtonText: { color: '#FFFFFF', fontSize: 15, fontWeight: '600' },

  // Sections
  sectionContainer: { marginTop: 26 },
  sectionHeaderTitle: { fontSize: 22, fontWeight: '600', paddingHorizontal: 20, marginBottom: 14 },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    marginBottom: 14,
  },
  sectionHeaderRowNoPad: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  sectionActionText: { fontSize: 14, fontWeight: '600' },
  horizontalScroll: { paddingHorizontal: 20, gap: 16 },
  cardItem: { width: 148 },
  cardTitle: { fontSize: 14, fontWeight: '500', marginTop: 8 },
  cardSubtitle: { fontSize: 12, marginTop: 2 },
  languageMixCard: {
    width: 240,
    borderRadius: 12,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
  filterChipsRow: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 4,
    gap: 8,
    alignItems: 'center',
  },
  filterChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
  },
  filterChipText: { fontSize: 13, fontWeight: '500' },

  // Library
  libraryMenu: { paddingHorizontal: 20, marginTop: 6 },
  menuRow: { flexDirection: 'row', alignItems: 'center', height: 52 },
  menuRowTitle: { fontSize: 20, fontWeight: '500', marginLeft: 16 },
  rowCountText: { fontSize: 16, marginLeft: 'auto' },
  rowChevron: { marginLeft: 'auto' },
  rowDivider: { height: StyleSheet.hairlineWidth, marginLeft: 39 },
  rowDividerInset: { height: StyleSheet.hairlineWidth, marginHorizontal: 20 },

  editList: { paddingHorizontal: 20, marginTop: 6 },
  editRow: { flexDirection: 'row', alignItems: 'center', height: 52, borderBottomWidth: StyleSheet.hairlineWidth },
  checkCircle: { padding: 4 },
  uncheckedCircle: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5 },

  recentlyAddedSection: { marginTop: 32, paddingHorizontal: 20 },
  recentlyAddedTitle: { fontSize: 22, fontWeight: '600', marginBottom: 14 },
  emptySectionText: { fontSize: 14, marginTop: 4 },
  twoColumnGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  gridAlbumCard: { width: '47.5%', marginBottom: 20 },
  gridAlbumTitle: { fontSize: 14, fontWeight: '500', marginTop: 8 },
  gridAlbumSubtitle: { fontSize: 12, marginTop: 2 },

  // Playlists
  subSearchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 42,
    marginHorizontal: 20,
    marginTop: 12,
    marginBottom: 16,
  },
  subSearchInput: { flex: 1, fontSize: 16, marginLeft: 8 },
  playlistRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, height: 64 },
  playlistRowWithActions: { flexDirection: 'row', alignItems: 'center' },
  playlistThumbPlaceholder: {
    width: 48,
    height: 48,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  newPlaylistText: { fontSize: 17, fontWeight: '500', marginLeft: 16 },
  playlistTitleText: { fontSize: 17, fontWeight: '500' },
  emptyContainer: { alignItems: 'center', marginTop: 60, paddingHorizontal: 30 },
  emptyTitle: { fontSize: 20, fontWeight: '600', textAlign: 'center', marginTop: 12 },
  emptySubtitle: { fontSize: 15, marginTop: 8, textAlign: 'center' },

  // Detail
  detailHeroWrapper: { alignItems: 'center', marginTop: 8, paddingHorizontal: 20 },
  detailTitleText: { fontSize: 22, fontWeight: '600', marginTop: 18, textAlign: 'center' },
  detailSubtitleText: { fontSize: 12, fontWeight: '500', letterSpacing: 0, marginTop: 4, textAlign: 'center' },

  pillRow: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 20, marginTop: 18, gap: 14 },
  pillButton: {
    flex: 1,
    height: 46,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  pillButtonText: { fontSize: 17, fontWeight: '600' },

  // Track Rows
  trackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    height: 60,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  trackHitArea: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  trackInfo: { flex: 1, marginLeft: 14, paddingRight: 10 },
  trackTitle: { fontSize: 16, fontWeight: '500' },
  trackArtist: { fontSize: 13, marginTop: 3 },
  trackDurationText: { fontSize: 12, fontVariant: ['tabular-nums'], marginRight: 10 },
  summaryFooter: { textAlign: 'center', fontSize: 13, marginTop: 20, marginBottom: 30 },

  artistRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, height: 62 },
  artistNameText: { fontSize: 18, fontWeight: '500' },

  songsContainer: { flex: 1, flexDirection: 'row', position: 'relative' },
  alphabetScrubber: { width: 22, justifyContent: 'center', alignItems: 'center', paddingRight: 4 },
  scrubberLetter: { fontSize: 9, fontWeight: '600', lineHeight: 14 },
  scrubPreviewBadge: {
    position: 'absolute',
    right: 34,
    top: '42%',
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrubPreviewText: { fontSize: 22, fontWeight: '700' },

  // Search
  searchBarContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    paddingHorizontal: 14,
    height: 46,
    marginHorizontal: 20,
    marginTop: 14,
  },
  searchInput: { flex: 1, fontSize: 16, marginLeft: 10 },
  emptySearchText: { fontSize: 15, marginTop: 20 },

  // Mini Player (BlurView)
  miniPlayer: {
    position: 'absolute',
    left: 12,
    right: 12,
    height: 56,
    borderRadius: 10,
    overflow: 'hidden',
    borderWidth: 1,
    shadowColor: '#000',
    shadowOpacity: 0.45,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  miniPlayerContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
  },
  miniTextWrapper: { flex: 1, marginLeft: 12, marginRight: 8 },
  miniTitle: { fontSize: 14, fontWeight: '500' },
  miniArtist: { fontSize: 11, marginTop: 2 },
  miniButton: { padding: 8 },

  // Tab Bar (BlurView)
  tabBar: {
    borderTopWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  tabBarInner: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
  },
  tabItem: { alignItems: 'center', justifyContent: 'center', flex: 1, gap: 3 },
  tabLabel: { fontSize: 10, fontWeight: '400' },

  // Now Playing Modal
  nowPlayingModalContainer: { flex: 1 },
  modalDismissHeader: { alignItems: 'center', paddingTop: 8, paddingBottom: 4 },
  modalHandleBar: { width: 40, height: 5, borderRadius: 2.5 },
  nowPlayingScroll: { paddingHorizontal: 26, paddingBottom: 40 },
  nowPlayingArtworkWrapper: {
    alignSelf: 'center',
    marginTop: 14,
    shadowColor: '#000',
    shadowOpacity: 0.65,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 12 },
    borderRadius: 16,
  },
  nowPlayingMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 28,
  },
  nowPlayingTitle: { fontSize: 22, fontWeight: '600' },
  nowPlayingArtist: { fontSize: 16, marginTop: 4 },
  nowPlayingDotsCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrubberSlider: { width: '100%', height: 32, marginTop: 22 },
  scrubberTimeRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -4 },
  scrubberTimeText: { fontSize: 11, fontVariant: ['tabular-nums'] },
  nowPlayingControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    marginTop: 26,
    paddingHorizontal: 20,
  },
  nowPlayingPlayButton: { padding: 6 },
  volumeRow: { flexDirection: 'row', alignItems: 'center', marginTop: 34, paddingHorizontal: 6 },
  volumeSlider: { flex: 1, marginHorizontal: 12 },
  nowPlayingBottomBar: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    marginTop: 32,
    paddingHorizontal: 16,
  },
  repeatButton: { position: 'relative', padding: 4 },
  repeatOneBadge: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 14,
    height: 14,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  repeatOneBadgeText: { color: '#FFFFFF', fontSize: 9, fontWeight: '700' },
  queueContainer: { marginTop: 28, borderRadius: 14, padding: 16 },
  queueTabRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  queueTabButton: { flex: 1, borderRadius: 10, paddingVertical: 8, alignItems: 'center' },
  queueTabText: { fontSize: 13, fontWeight: '600' },
  queueActionsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  queueActionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  queueHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  queueHeaderTitle: { fontSize: 18, fontWeight: '600' },
  queueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  queueItemHit: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  queueItemControls: { flexDirection: 'row', alignItems: 'center', marginLeft: 6 },
  queueItemTitle: { fontSize: 14, fontWeight: '500' },
  queueItemArtist: { fontSize: 12, marginTop: 2 },
  suggestedSection: { marginTop: 18, paddingTop: 12 },

  // Server Settings Modal
  accountModalContainer: { flex: 1 },
  accountHeader: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    height: 54,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 20,
  },
  accountTitle: { fontSize: 18, fontWeight: '600' },
  accountDoneButton: {
    position: 'absolute',
    top: 0,
    right: 20,
    bottom: 0,
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  accountDoneRed: {
    fontSize: 17,
    fontWeight: '500',
  },
  serverCard: { borderRadius: 14, padding: 18, marginTop: 20, borderWidth: StyleSheet.hairlineWidth },
  serverCardHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 14, gap: 8 },
  serverCardTitle: { fontSize: 17, fontWeight: '600', flex: 1 },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  serverLabel: { fontSize: 11, fontWeight: '600', letterSpacing: 0, marginBottom: 8 },
  serverInput: {
    height: 48,
    borderRadius: 8,
    paddingHorizontal: 12,
    fontSize: 15,
    borderWidth: 1,
  },
  serverConnectButton: { height: 46, borderRadius: 8, alignItems: 'center', justifyContent: 'center', marginTop: 16 },
  serverConnectButtonText: { color: '#FFFFFF', fontSize: 15, fontWeight: '600' },
  statsCard: { borderRadius: 14, padding: 18, marginTop: 18, borderWidth: StyleSheet.hairlineWidth },
  statsHeaderTitle: { fontSize: 16, fontWeight: '600', marginBottom: 12 },
  statsRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  statsLabel: { fontSize: 15 },
  statsValue: { fontSize: 15, fontWeight: '500' },
  disconnectButton: { marginTop: 24, padding: 14, alignItems: 'center' },
  disconnectButtonText: { fontSize: 15, fontWeight: '500' },

  // New Playlist Modal
  newPlaylistHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    height: 54,
  },
  newPlaylistModalTitle: { fontSize: 18, fontWeight: '600' },
  newPlaylistContent: { paddingHorizontal: 20, paddingTop: 16 },
  newPlaylistCoverBox: {
    width: 180,
    height: 180,
    borderRadius: 14,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 28,
  },
  playlistInput: { height: 48, fontSize: 16 },
  accountDivider: { height: StyleSheet.hairlineWidth },

  // Add to Playlist Modal
  addToPlaylistTrackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  playlistPickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    height: 62,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  playlistPickIcon: {
    width: 44,
    height: 44,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playlistPickText: { fontSize: 17, fontWeight: '500', marginLeft: 14 },

  // Popups
  popupOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center' },
  sortMenuCard: { width: 240, borderRadius: 14, paddingVertical: 8, borderWidth: StyleSheet.hairlineWidth },
  sortOptionRow: { flexDirection: 'row', alignItems: 'center', height: 44, paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth },
  sortOptionText: { fontSize: 16 },
  contextMenuCard: { width: 260, borderRadius: 14, paddingVertical: 8, borderWidth: StyleSheet.hairlineWidth },
  contextRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', height: 46, paddingHorizontal: 16 },
  contextWhiteText: { fontSize: 15 },
  miniProgressTrack: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 2 },
  miniProgressFill: { height: 2 },
  downloadCollectionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginHorizontal: 20,
    marginTop: 12,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  searchGroupCard: { width: 112, marginRight: 12 },
  recentSearchChipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  nowPlayingSourceLabel: { fontSize: 12, fontWeight: '500', marginTop: 6, maxWidth: '80%' },
  lyricsContainer: {
    borderRadius: 16,
    marginVertical: 16,
    overflow: 'hidden',
  },
  lyricLineText: { textAlign: 'center', lineHeight: 26 },
  emptyLyricsCenter: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
  sleepBadge: {
    position: 'absolute',
    top: -6,
    right: -14,
    paddingHorizontal: 4,
    minWidth: 16,
    height: 15,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sleepModalOption: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});
