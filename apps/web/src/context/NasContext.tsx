import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_ALERT_THRESHOLDS,
  DEFAULT_DASHBOARD_PANELS,
} from '../data/dashboardDefaults';
import { liveNasApi, formatNasError, readOfflineCache, writeOfflineCache } from '../services/nasApiClient';
import {
  ActiveSessionItem,
  AlertThresholds,
  AppSection,
  AudioEqState,
  AudioPlayerState,
  AuditLogEntry,
  BackupJobRecord,
  ConnectionConfig,
  ConsoleTab,
  DashboardPanelConfig,
  DriveFileVersion,
  DriveNode,
  DriveShareLink,
  EqPresetId,
  FinderTagColor,
  HostSnapshot,
  MediaUploadProgress,
  MediaUploadResult,
  MetricPoint,
  MovieCollection,
  MovieItem,
  MusicPlaylist,
  MusicTrack,
  NasServiceItem,
  NetworkInterfaceStat,
  PanelColSpan,
  PanelId,
  PanelRowHeight,
  PoolScrubState,
  RepeatMode,
  SleepTimerOption,
  SmartDriveHealth,
  SnapshotRecord,
  SnapshotSchedule,
  ThemeMode,
  TimeRange,
  ToastMessage,
  UploadJob,
} from '../types/nas';
import { DEFAULT_EQ_STATE, EQ_PRESETS, demoAudioEngine } from '../utils/demoAudio';
import { inferDriveKind, isDescendantOf, validateServerUrl } from '../utils/format';
import { extractVideoThumbnail } from '../utils/mediaInspect';

const STORAGE_KEYS = {
  theme: 'homevault_theme_v1',
  connection: 'homevault_connection_v1',
  panels: 'homevault_overview_panels_v2',
  thresholds: 'homevault_alert_thresholds_v1',
  eq: 'homevault_audio_eq_v1',
};

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export type JumpTarget =
  | { kind: 'drive'; nodeId: string }
  | { kind: 'music-track'; trackId: string }
  | { kind: 'music-playlist'; playlistId: string }
  | { kind: 'movie'; movieId: string }
  | null;

interface NasContextValue {
  // Shell & Preferences
  activeSection: AppSection;
  setActiveSection: (section: AppSection) => void;
  theme: ThemeMode;
  toggleTheme: () => void;
  setTheme: (theme: ThemeMode) => void;
  connection: ConnectionConfig;
  isConnectionModalOpen: boolean;
  setConnectionModalOpen: (open: boolean) => void;
  saveConnection: (next: { serverUrl: string; accessToken: string }) => Promise<{ ok: boolean; error?: string }>;
  isLoading: boolean;
  globalError: string | null;
  clearGlobalError: () => void;
  refreshLibrary: () => Promise<void>;
  refreshTrash: () => Promise<void>;
  isCommandPaletteOpen: boolean;
  setCommandPaletteOpen: (open: boolean) => void;
  jumpTarget: JumpTarget;
  clearJumpTarget: () => void;
  navigateToJumpTarget: (target: NonNullable<JumpTarget>) => void;

  // Toasts
  toasts: ToastMessage[];
  pushToast: (toast: Omit<ToastMessage, 'id'>) => void;
  dismissToast: (id: string) => void;

  // Overview, Server Ops, Alert Thresholds, Audit & SMART
  host: HostSnapshot;
  timeRange: TimeRange;
  setTimeRange: (range: TimeRange) => void;
  metrics: MetricPoint[];
  panels: DashboardPanelConfig[];
  togglePanelVisibility: (id: PanelId) => void;
  togglePanelCollapse: (id: PanelId) => void;
  resizePanelGrid: (id: PanelId, colSpan: PanelColSpan, rowHeight?: PanelRowHeight) => void;
  movePanel: (id: PanelId, direction: 'up' | 'down') => void;
  reorderPanelById: (sourceId: PanelId, targetId: PanelId) => void;
  restoreDefaultPanels: () => void;
  refreshHostTelemetry: () => void;
  alertThresholds: AlertThresholds;
  updateAlertThresholds: (patch: Partial<AlertThresholds>) => void;
  smartDrives: SmartDriveHealth[];
  auditLog: AuditLogEntry[];
  appendAudit: (entry: Omit<AuditLogEntry, 'id' | 'timestamp'>) => void;
  isAuditDrawerOpen: boolean;
  setAuditDrawerOpen: (open: boolean) => void;
  services: NasServiceItem[];
  controlService: (id: string, action: 'start' | 'stop' | 'restart') => void;
  snapshotSchedules: SnapshotSchedule[];
  toggleSnapshotSchedule: (id: string) => void;
  snapshots: SnapshotRecord[];
  takeSnapshotNow: (dataset: string) => void;
  deleteSnapshot: (id: string) => void;
  backupJobs: BackupJobRecord[];
  runBackupJob: (id: string) => void;
  poolScrub: PoolScrubState;
  triggerPoolScrub: () => void;
  activeSessions: ActiveSessionItem[];
  disconnectSession: (id: string) => void;
  netInterfaces: NetworkInterfaceStat[];

  // Drive
  driveNodes: DriveNode[];
  createDriveFolder: (parentId: string | null, name: string) => DriveNode;
  renameDriveNode: (id: string, newName: string) => void;
  moveDriveNodes: (ids: string[], targetFolderId: string | null) => void;
  toggleFavoriteNodes: (ids: string[], forceValue?: boolean) => void;
  toggleNodeTag: (ids: string[], tag: FinderTagColor) => void;
  trashDriveNodes: (ids: string[]) => void;
  restoreDriveNodes: (ids: string[]) => void;
  permanentlyDeleteNodes: (ids: string[]) => void;
  emptyTrash: () => void;
  saveDriveFileContent: (nodeId: string, newContent: string, note?: string) => void;
  restoreDriveFileVersion: (nodeId: string, versionId: string) => void;
  shareLinks: DriveShareLink[];
  createShareLink: (opts: {
    nodeId: string;
    expiresHours: number | null;
    expiresLabel: string;
    passwordProtected: boolean;
    allowDownload: boolean;
  }) => DriveShareLink | null;
  revokeShareLink: (id: string) => void;

  // Drive Uploads
  uploadJobs: UploadJob[];
  isUploadDrawerOpen: boolean;
  setUploadDrawerOpen: (open: boolean) => void;
  enqueueDriveUploads: (files: Array<{ file: File; relativePath?: string }>, targetFolderId: string | null) => void;
  togglePauseUpload: (id: string) => void;
  retryUpload: (id: string) => void;
  cancelUpload: (id: string) => void;
  clearFinishedUploads: () => void;

  // Music & Playlists + EQ & Studio Controls
  musicTracks: MusicTrack[];
  playlists: MusicPlaylist[];
  addMusicTracks: (
    tracks: Array<
      Omit<MusicTrack, 'id' | 'addedAt' | 'accentSeed'> & {
        file: File;
        playlistIds?: string[];
        metadataProvider?: string;
        externalId?: string;
        checksum?: string;
        allowDuplicate?: boolean;
      }
    >,
    options?: {
      signal?: AbortSignal;
      onProgress?: (progress: MediaUploadProgress) => void;
    }
  ) => Promise<MediaUploadResult>;
  updateMusicTrack: (id: string, patch: Partial<MusicTrack>) => void;
  batchUpdateMusicTracks: (ids: string[], patch: Partial<MusicTrack>) => void;
  toggleLikeTrack: (id: string) => void;
  deleteMusicTrack: (id: string) => void;
  createPlaylist: (name: string, description?: string) => Promise<MusicPlaylist>;
  renamePlaylist: (id: string, name: string) => void;
  deletePlaylist: (id: string) => void;
  addTracksToPlaylist: (playlistId: string, trackIds: string[]) => void;
  removeTrackFromPlaylist: (playlistId: string, trackId: string) => void;
  eqState: AudioEqState;
  updateEqState: (patch: Partial<AudioEqState>) => void;
  applyEqPreset: (preset: Exclude<EqPresetId, 'custom'>) => void;

  // Persistent Audio Player + Queue + Cross-Media Coordination
  player: AudioPlayerState;
  playTrack: (trackId: string, queueIds?: string[], playlistName?: string | null) => void;
  togglePlayPause: () => void;
  pauseAudio: () => void;
  videoPauseSignal: number;
  notifyExternalMediaPlay: () => void;
  seekAudio: (timeSec: number) => void;
  nextTrack: () => void;
  prevTrack: () => void;
  setVolume: (vol: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  reorderQueue: (fromIdx: number, toIdx: number) => void;
  removeFromQueue: (trackId: string) => void;
  playNextInQueue: (trackId: string) => void;
  clearUpNextQueue: () => void;
  setConsoleOpen: (open: boolean, tab?: ConsoleTab) => void;
  setSleepTimer: (option: SleepTimerOption) => void;
  stopPlayer: () => void;

  // Movies & TV Shows + Watchlist & Collections
  movies: MovieItem[];
  addMovies: (
    items: Array<
      Omit<MovieItem, 'id' | 'addedAt' | 'accentSeed'> & {
        file: File;
        metadataProvider?: string;
        externalId?: string;
        checksum?: string;
        allowDuplicate?: boolean;
      }
    >,
    options?: {
      signal?: AbortSignal;
      onProgress?: (progress: MediaUploadProgress) => void;
    }
  ) => Promise<MediaUploadResult>;
  updateMovie: (id: string, patch: Partial<MovieItem>) => void;
  deleteMovie: (id: string) => void;
  updateWatchProgress: (movieId: string, seconds: number, episodeId?: string) => void;
  toggleWatched: (movieId: string, episodeId?: string) => void;
  toggleWatchlist: (movieId: string) => void;
  movieCollections: MovieCollection[];
  createMovieCollection: (name: string, description?: string) => MovieCollection;
  deleteMovieCollection: (id: string) => void;
  toggleMovieInCollection: (collectionId: string, movieId: string) => void;
}

const NasContext = createContext<NasContextValue | null>(null);

export function NasProvider({ children }: { children: React.ReactNode }) {
  const [activeSection, setActiveSection] = useState<AppSection>('overview');

  const [theme, setThemeState] = useState<ThemeMode>(() => {
    const saved = readStorage<ThemeMode | null>(STORAGE_KEYS.theme, null);
    if (saved === 'light' || saved === 'dark') return saved;
    return 'dark';
  });

  const [connection, setConnection] = useState<ConnectionConfig>(() => {
    const saved = readStorage<ConnectionConfig | null>(STORAGE_KEYS.connection, null);
    const serverUrl = saved?.mode === 'live' && saved.serverUrl ? saved.serverUrl : window.location.origin;
    let accessToken = import.meta.env.VITE_API_TOKEN || 'orbit-local-dev-token';
    try {
      accessToken = import.meta.env.VITE_API_TOKEN || window.localStorage.getItem('orbit-api-token') || accessToken;
    } catch {
      // The configured deployment token remains available when browser storage is blocked.
    }
    return {
      mode: 'live',
      serverUrl,
      accessToken: saved?.mode === 'live' && saved.accessToken ? saved.accessToken : accessToken,
      hostname: new URL(serverUrl, window.location.origin).hostname,
      lastSyncedAt: saved?.mode === 'live' ? saved.lastSyncedAt : '',
    };
  });

  const [isConnectionModalOpen, setConnectionModalOpen] = useState(false);
  const [isCommandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [isAuditDrawerOpen, setAuditDrawerOpen] = useState(false);
  const [jumpTarget, setJumpTarget] = useState<JumpTarget>(null);

  const [isLoading, setIsLoading] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // Overview state
  const [host, setHost] = useState<HostSnapshot>({
    status: 'offline',
    hostname: connection.hostname,
    osVersion: 'Unknown',
    ipAddress: '',
    cpuUtilization: 0,
    cpuCores: 0,
    cpuTempC: null,
    sensorAvailable: false,
    memoryUsedBytes: 0,
    memoryTotalBytes: 0,
    storageUsedBytes: 0,
    storageTotalBytes: 0,
    uptimeSeconds: 0,
    activeStreams: 0,
    networkRxMbps: 0,
    networkTxMbps: 0,
    diskReadMBs: 0,
    diskWriteMBs: 0,
    loadAvg: [0, 0, 0],
  });
  const [timeRange, setTimeRange] = useState<TimeRange>('6h');
  const [metrics, setMetrics] = useState<MetricPoint[]>([]);
  const [panels, setPanels] = useState<DashboardPanelConfig[]>(() => {
    const saved = readStorage<DashboardPanelConfig[] | null>(STORAGE_KEYS.panels, null);
    if (
      Array.isArray(saved) &&
      saved.length === DEFAULT_DASHBOARD_PANELS.length &&
      saved.every((p) => typeof p.colSpan === 'number' && typeof p.rowHeight === 'string')
    ) {
      return saved;
    }
    return DEFAULT_DASHBOARD_PANELS;
  });
  const [alertThresholds, setAlertThresholds] = useState<AlertThresholds>(() =>
    readStorage<AlertThresholds>(STORAGE_KEYS.thresholds, DEFAULT_ALERT_THRESHOLDS)
  );
  const [smartDrives] = useState<SmartDriveHealth[]>([]);
  const [auditLog, setAuditLog] = useState<AuditLogEntry[]>([]);
  const [services, setServices] = useState<NasServiceItem[]>([]);
  const [snapshotSchedules, setSnapshotSchedules] = useState<SnapshotSchedule[]>([]);
  const [snapshots, setSnapshots] = useState<SnapshotRecord[]>([]);
  const [backupJobs, setBackupJobs] = useState<BackupJobRecord[]>([]);
  const [poolScrub, setPoolScrub] = useState<PoolScrubState>({
    running: false,
    progressPct: 0,
    lastCompletedAt: '',
    errorsFound: 0,
    scannedTB: 0,
    totalTB: 0,
  });
  const [activeSessions, setActiveSessions] = useState<ActiveSessionItem[]>([]);
  const [netInterfaces, setNetInterfaces] = useState<NetworkInterfaceStat[]>([]);

  // Drive state
  const [driveNodes, setDriveNodes] = useState<DriveNode[]>([]);
  const [shareLinks, setShareLinks] = useState<DriveShareLink[]>([]);
  const [uploadJobs, setUploadJobs] = useState<UploadJob[]>([]);
  const [isUploadDrawerOpen, setUploadDrawerOpen] = useState(false);

  // Music state
  const [musicTracks, setMusicTracks] = useState<MusicTrack[]>([]);
  const [playlists, setPlaylists] = useState<MusicPlaylist[]>([]);
  const [eqState, setEqState] = useState<AudioEqState>(() =>
    readStorage<AudioEqState>(STORAGE_KEYS.eq, DEFAULT_EQ_STATE)
  );
  const [player, setPlayer] = useState<AudioPlayerState>({
    currentTrackId: null,
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    volume: 0.75,
    isMuted: false,
    shuffle: false,
    repeat: 'off',
    queueIds: [],
    activePlaylistName: null,
    isConsoleOpen: false,
    consoleTab: 'queue',
    sleepTimerMinutes: 0,
    sleepTimerEndsAt: null,
  });

  // Movies state & cross-media playback signal
  const [movies, setMovies] = useState<MovieItem[]>([]);
  const [movieCollections, setMovieCollections] = useState<MovieCollection[]>([]);
  const [videoPauseSignal, setVideoPauseSignal] = useState(0);

  const htmlAudioRef = useRef<HTMLAudioElement | null>(null);
  const driveNodesRef = useRef(driveNodes);
  driveNodesRef.current = driveNodes;
  const playerRef = useRef(player);
  playerRef.current = player;
  const eqStateRef = useRef(eqState);
  eqStateRef.current = eqState;
  const uploadJobsRef = useRef(uploadJobs);
  uploadJobsRef.current = uploadJobs;
  const uploadAbortControllersRef = useRef(new Map<string, AbortController>());
  const activeUploadIdRef = useRef<string | null>(null);
  const movieProgressTimersRef = useRef(new Map<string, number>());

  // Global Cmd/Ctrl+K shortcut for Command Palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Sync theme to <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      window.localStorage.setItem(STORAGE_KEYS.theme, JSON.stringify(theme));
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.connection, JSON.stringify(connection));
    } catch {
      // ignore
    }
  }, [connection]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.panels, JSON.stringify(panels));
    } catch {
      // ignore
    }
  }, [panels]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.thresholds, JSON.stringify(alertThresholds));
    } catch {
      // ignore
    }
  }, [alertThresholds]);

  useEffect(() => {
    demoAudioEngine.setEqState(eqState);
    try {
      window.localStorage.setItem(STORAGE_KEYS.eq, JSON.stringify(eqState));
    } catch {
      // ignore
    }
  }, [eqState]);

  const appendAudit = useCallback((entry: Omit<AuditLogEntry, 'id' | 'timestamp'>) => {
    setAuditLog((prev) => [
      { ...entry, id: makeId('aud'), timestamp: new Date().toISOString() },
      ...prev.slice(0, 49),
    ]);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback((toast: Omit<ToastMessage, 'id'>) => {
    const id = makeId('toast');
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    const ttl = toast.onUndo ? 7500 : 4000;
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, ttl);
  }, []);

  const toggleTheme = useCallback(() => setThemeState((p) => (p === 'light' ? 'dark' : 'light')), []);
  const setTheme = useCallback((next: ThemeMode) => setThemeState(next), []);
  const clearGlobalError = useCallback(() => setGlobalError(null), []);
  const clearJumpTarget = useCallback(() => setJumpTarget(null), []);

  const navigateToJumpTarget = useCallback((target: NonNullable<JumpTarget>) => {
    if (target.kind === 'drive') setActiveSection('drive');
    else if (target.kind === 'music-track' || target.kind === 'music-playlist') setActiveSection('music');
    else if (target.kind === 'movie') setActiveSection('movies');
    setJumpTarget(target);
  }, []);

  const refreshLibrary = useCallback(async () => {
    setIsLoading(true);
    setGlobalError(null);

    try {
      const [systemData, nextDriveNodes, nextMusicTracks, nextPlaylists, nextMovies, nextAuditLog] = await Promise.all([
        liveNasApi.getSystemData(connection, timeRange),
        liveNasApi.getDriveNodes(connection),
        liveNasApi.getMusicTracks(connection),
        liveNasApi.getPlaylists(connection),
        liveNasApi.getMovies(connection),
        liveNasApi.getAuditLog(connection),
      ]);
      setHost(systemData.host);
      setMetrics(systemData.metrics);
      setDriveNodes(nextDriveNodes);
      setMusicTracks(nextMusicTracks);
      setPlaylists(nextPlaylists);
      setMovies(nextMovies);
      setAuditLog(nextAuditLog);

      writeOfflineCache({
        cachedAt: new Date().toISOString(),
        serverUrl: connection.serverUrl,
        host: systemData.host,
        driveNodes: nextDriveNodes,
        musicTracks: nextMusicTracks,
        playlists: nextPlaylists,
        movies: nextMovies,
      });

      setConnection((prev) => ({ ...prev, lastSyncedAt: new Date().toISOString() }));
      appendAudit({
        category: 'connection',
        action: 'Live NAS Synced',
        detail: `Synced telemetry and libraries from ${connection.serverUrl}`,
        status: 'ok',
      });
      pushToast({ tone: 'success', title: 'Synced with live NAS server', description: connection.serverUrl });
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Unable to reach NAS server.';
      const cached = readOfflineCache();
      if (cached && cached.serverUrl === connection.serverUrl) {
        if (cached.host) setHost((prev) => ({ ...prev, ...cached.host, status: 'offline' }));
        if (cached.driveNodes) setDriveNodes(cached.driveNodes);
        if (cached.musicTracks) setMusicTracks(cached.musicTracks);
        if (cached.playlists) setPlaylists(cached.playlists);
        if (cached.movies) setMovies(cached.movies);
      }
      setGlobalError(
        `Connection failed (${connection.serverUrl}): ${reason}.${cached ? ' Serving cached offline snapshot.' : ''}`
      );
      appendAudit({
        category: 'connection',
        action: 'Live Sync Failed',
        detail: reason,
        status: 'error',
      });
      pushToast({
        tone: 'error',
        title: 'NAS refresh failed',
        description: 'Check the API address and token, then retry.',
      });
    } finally {
      setIsLoading(false);
    }
  }, [connection, timeRange, appendAudit, pushToast]);

  const refreshTrash = useCallback(async () => {
    try {
      const trashedNodes = await liveNasApi.getTrashNodes(connection);
      setDriveNodes((prev) => [...prev.filter((node) => !node.isTrashed), ...trashedNodes]);
    } catch (err) {
      pushToast({
        tone: 'warning',
        title: 'Trash is unavailable',
        description: err instanceof Error ? err.message : 'The NAS API could not load Trash.',
      });
    }
  }, [connection, pushToast]);

  const reportActionError = useCallback((action: string, error: unknown) => {
    const { code, message } = formatNasError(error);
    setGlobalError(`${action} failed [${code}]: ${message}`);
    pushToast({ tone: 'error', title: `${action} failed (${code})`, description: message });
  }, [pushToast]);

  const resolveUploadFolderId = useCallback(
    async (folderPath: string | undefined): Promise<string | null> => {
      const parts = (folderPath || '')
        .replace(/\\/g, '/')
        .split('/')
        .map((segment) => segment.trim())
        .filter((segment) => Boolean(segment) && segment !== '.');
      let parentId: string | null = null;
      for (const folderName of parts) {
        const created = await liveNasApi.createUploadFolder(connection, parentId, folderName);
        parentId = created.id;
      }
      return parentId;
    },
    [connection]
  );

  useEffect(() => {
    void refreshLibrary();
  }, [connection.serverUrl, connection.accessToken]);

  useEffect(() => {
    let active = true;
    const refreshMetrics = async () => {
      try {
        const nextMetrics = await liveNasApi.getMetrics(connection, timeRange);
        if (active) setMetrics(nextMetrics);
      } catch (err) {
        if (active) {
          setGlobalError(err instanceof Error ? err.message : 'Unable to refresh NAS telemetry.');
        }
      }
    };
    void refreshMetrics();
    const timer = window.setInterval(() => void refreshMetrics(), 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [connection.serverUrl, connection.accessToken, timeRange]);

  const saveConnection = useCallback(
    async (next: { serverUrl: string; accessToken: string }): Promise<{ ok: boolean; error?: string }> => {
      const urlCheck = validateServerUrl(next.serverUrl);
      if (!urlCheck.valid) return { ok: false, error: urlCheck.error };
      if (!next.accessToken.trim()) return { ok: false, error: 'A non-empty access token is required to connect.' };

      const parsedHost = new URL(urlCheck.normalized).host;
      const nextCfg: ConnectionConfig = {
        mode: 'live',
        serverUrl: urlCheck.normalized,
        accessToken: next.accessToken.trim(),
        hostname: parsedHost,
        lastSyncedAt: new Date().toISOString(),
      };
      try {
        const systemData = await liveNasApi.getSystemData(nextCfg, timeRange);
        setConnection(nextCfg);
        setHost(systemData.host);
        setMetrics(systemData.metrics);
        setGlobalError(null);
        appendAudit({ category: 'connection', action: 'Live NAS Connected', detail: `Authenticated with ${parsedHost}`, status: 'ok' });
        pushToast({ tone: 'success', title: 'Connected to live NAS', description: parsedHost });
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Network unreachable';
        return { ok: false, error: `Unable to connect to ${parsedHost}: ${msg}` };
      }
    },
    [appendAudit, pushToast, timeRange]
  );

  // Overview customization + drag-drop panel reorder + thresholds
  const togglePanelVisibility = useCallback((id: PanelId) => {
    setPanels((prev) => prev.map((p) => (p.id === id ? { ...p, visible: !p.visible } : p)));
  }, []);

  const togglePanelCollapse = useCallback((id: PanelId) => {
    setPanels((prev) => prev.map((p) => (p.id === id ? { ...p, collapsed: !p.collapsed } : p)));
  }, []);

  const resizePanelGrid = useCallback((id: PanelId, colSpan: PanelColSpan, rowHeight?: PanelRowHeight) => {
    setPanels((prev) =>
      prev.map((p) => (p.id === id ? { ...p, colSpan, ...(rowHeight ? { rowHeight } : {}) } : p))
    );
  }, []);

  const movePanel = useCallback((id: PanelId, direction: 'up' | 'down') => {
    setPanels((prev) => {
      const idx = prev.findIndex((p) => p.id === id);
      if (idx === -1) return prev;
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.splice(targetIdx, 0, item);
      return next;
    });
  }, []);

  const reorderPanelById = useCallback((sourceId: PanelId, targetId: PanelId) => {
    if (sourceId === targetId) return;
    setPanels((prev) => {
      const srcIdx = prev.findIndex((p) => p.id === sourceId);
      const tgtIdx = prev.findIndex((p) => p.id === targetId);
      if (srcIdx === -1 || tgtIdx === -1) return prev;
      const next = [...prev];
      const [moved] = next.splice(srcIdx, 1);
      next.splice(tgtIdx, 0, moved);
      return next;
    });
  }, []);

  const restoreDefaultPanels = useCallback(() => {
    setPanels(DEFAULT_DASHBOARD_PANELS);
    setAlertThresholds(DEFAULT_ALERT_THRESHOLDS);
    pushToast({ tone: 'info', title: 'Dashboard panels & thresholds restored' });
  }, [pushToast]);

  const refreshHostTelemetry = useCallback(async () => {
    try {
      const data = await liveNasApi.getSystemData(connection, timeRange);
      setHost(data.host);
      setMetrics(data.metrics);
      pushToast({ tone: 'success', title: 'Host telemetry refreshed' });
    } catch (error) {
      reportActionError('Refresh host telemetry', error);
    }
  }, [connection, timeRange, pushToast, reportActionError]);

  const updateAlertThresholds = useCallback((patch: Partial<AlertThresholds>) => {
    setAlertThresholds((prev) => ({ ...prev, ...patch }));
  }, []);

  // Server Ops: Services, Snapshots, Scrub, Backups, Active Sessions
  const controlService = useCallback(
    (_id: string, _action: 'start' | 'stop' | 'restart') => {
      pushToast({ tone: 'warning', title: 'Service control is not supported by the NAS API.' });
    },
    [pushToast]
  );

  const toggleSnapshotSchedule = useCallback(() => {
    pushToast({ tone: 'warning', title: 'Snapshot schedules are not supported by the NAS API.' });
  }, [pushToast]);

  const takeSnapshotNow = useCallback(() => {
    pushToast({ tone: 'warning', title: 'Snapshots are not supported by the NAS API.' });
  }, [pushToast]);

  const deleteSnapshot = useCallback(() => {
    pushToast({ tone: 'warning', title: 'Snapshots are not supported by the NAS API.' });
  }, [pushToast]);

  const runBackupJob = useCallback(() => {
    pushToast({ tone: 'warning', title: 'Configured backup jobs are not available from the NAS API.' });
  }, [pushToast]);

  const triggerPoolScrub = useCallback(() => {
    pushToast({ tone: 'warning', title: 'Pool scrubbing is not supported by the NAS API.' });
  }, [pushToast]);

  const disconnectSession = useCallback(() => {
    pushToast({ tone: 'warning', title: 'Session control is not supported by the NAS API.' });
  }, [pushToast]);

  // Drive CRUD + Tags + Live API sync
  const createDriveFolder = useCallback(
    (parentId: string | null, rawName: string): DriveNode => {
      const name = rawName.trim();
      if (!name) throw new Error('Folder name is required.');
      const now = new Date().toISOString();
      const folder: DriveNode = {
        id: makeId('drv-f'),
        parentId,
        name,
        kind: 'folder',
        extension: '',
        mimeType: 'inode/directory',
        size: 0,
        createdAt: now,
        updatedAt: now,
        isFavorite: false,
        tags: [],
        isTrashed: false,
      };
      void liveNasApi.createFolder(connection, parentId, name)
        .then((created) => {
          setDriveNodes((prev) => [created, ...prev]);
          appendAudit({ category: 'drive', action: 'Folder Created', detail: `Created "${name}"`, status: 'ok' });
          pushToast({ tone: 'success', title: `Folder "${name}" created` });
        })
        .catch((error) => reportActionError('Create folder', error));
      return folder;
    },
    [connection, appendAudit, pushToast, reportActionError]
  );

  const renameDriveNode = useCallback(
    (id: string, newName: string) => {
      const trimmed = newName.trim();
      if (!trimmed) return;
      void liveNasApi.renameNode(connection, id, trimmed)
        .then(async () => {
          await refreshLibrary();
          appendAudit({ category: 'drive', action: 'Item Renamed', detail: `Renamed item to "${trimmed}"`, status: 'ok' });
          pushToast({ tone: 'success', title: `Renamed to "${trimmed}"` });
        })
        .catch((error) => reportActionError('Rename item', error));
    },
    [connection, appendAudit, pushToast, refreshLibrary, reportActionError]
  );

  const moveDriveNodes = useCallback(
    (ids: string[], targetFolderId: string | null) => {
      const targetName = targetFolderId
        ? driveNodesRef.current.find((n) => n.id === targetFolderId)?.name || 'Folder'
        : 'Drive Root';
      void liveNasApi.moveNodes(connection, ids, targetFolderId)
        .then(async () => {
          await refreshLibrary();
          appendAudit({ category: 'drive', action: 'Items Moved', detail: `Moved ${ids.length} item(s) into ${targetName}`, status: 'ok' });
          pushToast({ tone: 'success', title: `Moved ${ids.length} ${ids.length === 1 ? 'item' : 'items'} to ${targetName}` });
        })
        .catch((error) => reportActionError('Move items', error));
    },
    [connection, appendAudit, pushToast, refreshLibrary, reportActionError]
  );

  const toggleFavoriteNodes = useCallback((ids: string[], forceValue?: boolean) => {
    const selected = driveNodesRef.current.filter((node) => ids.includes(node.id) && node.kind !== 'folder');
    const skippedFolders = ids.length !== selected.length;
    void Promise.all(
      selected.map((node) =>
        liveNasApi.setFavorite(connection, node.id, forceValue !== undefined ? forceValue : !node.isFavorite)
      )
    )
      .then(async () => {
        await refreshLibrary();
        if (skippedFolders) {
          pushToast({ tone: 'warning', title: 'Folder favorites are not supported by this NAS API.' });
        }
      })
      .catch((error) => reportActionError('Update favorites', error));
  }, [connection, pushToast, refreshLibrary, reportActionError]);

  const toggleNodeTag = useCallback((ids: string[], tag: FinderTagColor) => {
    pushToast({
      tone: 'warning',
      title: 'Tags are unavailable',
      description: 'The current NAS API does not store Drive tags.',
    });
  }, [pushToast]);

  const trashDriveNodes = useCallback(
    (ids: string[]) => {
      const currentNodes = driveNodesRef.current;
      const affectedCount = ids.reduce((count, id) => {
        const node = currentNodes.find((item) => item.id === id);
        if (!node) return count;
        const children = currentNodes.filter((item) => item.parentId === id && !item.isTrashed);
        return count + 1 + children.length;
      }, 0);
      void liveNasApi.trashNodes(connection, ids)
        .then(async () => {
          await refreshLibrary();
          await refreshTrash();
          appendAudit({ category: 'drive', action: 'Moved to Trash', detail: `Trashed ${affectedCount} item(s).`, status: 'warn' });
          pushToast({
            tone: 'info',
            title: `Moved ${ids.length} ${ids.length === 1 ? 'item' : 'items'} to Trash`,
            description: affectedCount > ids.length ? `Includes ${affectedCount - ids.length} nested items.` : undefined,
            undoLabel: 'Undo',
            onUndo: () => {
              void liveNasApi.restoreNodes(connection, ids)
                .then(async () => {
                  await refreshLibrary();
                  await refreshTrash();
                })
                .catch((error) => reportActionError('Restore items', error));
            },
          });
        })
        .catch((error) => reportActionError('Move to Trash', error));
    },
    [connection, appendAudit, pushToast, refreshLibrary, refreshTrash, reportActionError]
  );

  const restoreDriveNodes = useCallback(
    (ids: string[]) => {
      void liveNasApi.restoreNodes(connection, ids)
        .then(async () => {
          await refreshLibrary();
          await refreshTrash();
          appendAudit({ category: 'drive', action: 'Restored from Trash', detail: `Restored ${ids.length} item(s).`, status: 'ok' });
          pushToast({ tone: 'success', title: `Restored ${ids.length} ${ids.length === 1 ? 'item' : 'items'} from Trash` });
        })
        .catch((error) => reportActionError('Restore items', error));
    },
    [connection, appendAudit, pushToast, refreshLibrary, refreshTrash, reportActionError]
  );

  const permanentlyDeleteNodes = useCallback(
    (ids: string[]) => {
      void liveNasApi.permanentlyDeleteNodes(connection, ids)
        .then(async () => {
          await refreshTrash();
          appendAudit({ category: 'drive', action: 'Permanently Deleted', detail: `Erased ${ids.length} item(s).`, status: 'warn' });
          pushToast({ tone: 'warning', title: `Permanently deleted ${ids.length} ${ids.length === 1 ? 'item' : 'items'}` });
        })
        .catch((error) => reportActionError('Delete permanently', error));
    },
    [connection, appendAudit, pushToast, refreshTrash, reportActionError]
  );

  const emptyTrash = useCallback(() => {
    void liveNasApi.emptyTrash(connection)
      .then(async () => {
        await refreshTrash();
        appendAudit({ category: 'drive', action: 'Trash Emptied', detail: 'Permanently cleared all trashed files and folders.', status: 'warn' });
        pushToast({ tone: 'warning', title: 'Trash emptied permanently' });
      })
      .catch((error) => reportActionError('Empty Trash', error));
  }, [connection, appendAudit, pushToast, refreshTrash, reportActionError]);

  const saveDriveFileContent = useCallback(
    (_nodeId: string, _newContent: string, _note?: string) => {
      pushToast({
        tone: 'warning',
        title: 'File editing is unavailable',
        description: 'The current NAS API does not expose file-content or version-history operations.',
      });
    },
    [pushToast]
  );

  const restoreDriveFileVersion = useCallback(
    (_nodeId: string, _versionId: string) => {
      pushToast({
        tone: 'warning',
        title: 'Version history is unavailable',
        description: 'The current NAS API does not expose file version history.',
      });
    },
    [pushToast]
  );

  const createShareLink = useCallback(
    (opts: {
      nodeId: string;
      expiresHours: number | null;
      expiresLabel: string;
      passwordProtected: boolean;
      allowDownload: boolean;
    }): DriveShareLink | null => {
      pushToast({
        tone: 'warning',
        title: 'Sharing is unavailable',
        description: 'The current NAS API does not provide share-link endpoints.',
      });
      return null;
    },
    [pushToast]
  );

  const revokeShareLink = useCallback(
    (_id: string) => {
      pushToast({
        tone: 'warning',
        title: 'Sharing is unavailable',
        description: 'The current NAS API does not provide share-link endpoints.',
      });
    },
    [pushToast]
  );

  // Process one upload at a time so relative folder creation and server offsets stay ordered.
  useEffect(() => {
    if (activeUploadIdRef.current) return;
    const job = uploadJobs.find((item) => item.status === 'queued');
    if (!job) return;

    activeUploadIdRef.current = job.id;
    const controller = new AbortController();
    uploadAbortControllersRef.current.set(job.id, controller);
    setUploadJobs((prev) =>
      prev.map((item) => (item.id === job.id ? { ...item, status: 'uploading', error: undefined } : item))
    );

    const upload = async () => {
      try {
        if (!job.file) throw new Error('The selected file is no longer available. Select it again to retry.');
        let targetFolderId = job.targetFolderId;
        const pathParts = job.relativePath.replace(/\\/g, '/').split('/').filter(Boolean);
        for (const folderName of pathParts.slice(0, -1)) {
          const existing = driveNodesRef.current.find(
            (node) =>
              node.kind === 'folder' &&
              !node.isTrashed &&
              node.parentId === targetFolderId &&
              node.name === folderName
          );
          if (existing) {
            targetFolderId = existing.id;
          } else {
            const created = await liveNasApi.createUploadFolder(connection, targetFolderId, folderName);
            targetFolderId = created.id;
            if (!driveNodesRef.current.some((node) => node.id === created.id)) {
              const nextNodes = [created, ...driveNodesRef.current];
              driveNodesRef.current = nextNodes;
              setDriveNodes(nextNodes);
            }
          }
        }

        await liveNasApi.uploadFile(connection, job.file, targetFolderId, (progress) => {
          setUploadJobs((prev) =>
            prev.map((item) =>
              item.id === job.id
                ? { ...item, progress, bytesUploaded: Math.round((progress / 100) * item.size) }
                : item
            )
          );
        }, {
          uploadId: job.uploadId,
          signal: controller.signal,
          onUploadId: (uploadId) =>
            setUploadJobs((prev) => prev.map((item) => (item.id === job.id ? { ...item, uploadId } : item))),
        });

        setUploadJobs((prev) =>
          prev.map((item) =>
            item.id === job.id ? { ...item, progress: 100, bytesUploaded: item.size, status: 'completed' } : item
          )
        );
        appendAudit({ category: 'drive', action: 'Upload Completed', detail: `Uploaded ${job.relativePath}`, status: 'ok' });
        pushToast({ tone: 'success', title: `Uploaded ${job.fileName}` });
      } catch (error) {
        const formatted = formatNasError(error);
        const errorText = `[${formatted.code}] ${formatted.message}`;
        setUploadJobs((prev) =>
          prev.map((item) =>
            item.id === job.id && item.status !== 'paused' && item.status !== 'cancelled'
              ? { ...item, status: 'failed', error: errorText }
              : item
          )
        );
        if (!controller.signal.aborted) {
          pushToast({
            tone: 'error',
            title: `Upload failed (${formatted.code}): ${job.fileName}`,
            description: formatted.message,
          });
        }
      } finally {
        uploadAbortControllersRef.current.delete(job.id);
        const hasQueuedJobs = uploadJobsRef.current.some(
          (item) => item.id !== job.id && item.status === 'queued'
        );
        activeUploadIdRef.current = null;
        if (!hasQueuedJobs) void refreshLibrary();
      }
    };
    void upload();
  }, [uploadJobs, connection, appendAudit, pushToast, refreshLibrary]);

  const enqueueDriveUploads = useCallback(
    (files: Array<{ file: File; relativePath?: string }>, targetFolderId: string | null) => {
      if (files.length === 0) return;
      const now = new Date().toISOString();
      const jobs: UploadJob[] = files.map(({ file, relativePath }) => ({
        id: makeId('upl'),
        fileName: file.name,
        relativePath: relativePath || file.webkitRelativePath || file.name,
        targetFolderId,
        size: file.size,
        bytesUploaded: 0,
        progress: 0,
        status: 'queued',
        file,
        createdAt: now,
      }));
      setUploadJobs((prev) => [...jobs, ...prev]);
      setUploadDrawerOpen(true);
      pushToast({ tone: 'info', title: `Queued ${jobs.length} ${jobs.length === 1 ? 'file' : 'files'} for upload` });
    },
    [pushToast]
  );

  const togglePauseUpload = useCallback((id: string) => {
    const job = uploadJobs.find((item) => item.id === id);
    if (job?.status === 'uploading') uploadAbortControllersRef.current.get(id)?.abort();
    setUploadJobs((prev) =>
      prev.map((j) => {
        if (j.id !== id) return j;
        if (j.status === 'uploading' || j.status === 'queued') return { ...j, status: 'paused' };
        if (j.status === 'paused') return { ...j, status: 'queued' };
        return j;
      })
    );
  }, [uploadJobs]);

  const retryUpload = useCallback((id: string) => {
    setUploadJobs((prev) =>
      prev.map((j) =>
        j.id === id ? { ...j, status: 'queued', error: undefined, progress: j.status === 'failed' ? 0 : j.progress } : j
      )
    );
  }, []);

  const cancelUpload = useCallback((id: string) => {
    const job = uploadJobs.find((item) => item.id === id);
    uploadAbortControllersRef.current.get(id)?.abort();
    setUploadJobs((prev) => prev.map((j) => (j.id === id ? { ...j, status: 'cancelled' } : j)));
    if (job?.uploadId) {
      void liveNasApi.cancelUpload(connection, job.uploadId).catch((error) => {
        pushToast({
          tone: 'error',
          title: 'Unable to cancel upload',
          description: error instanceof Error ? error.message : 'The NAS API could not cancel the upload.',
        });
      });
    }
  }, [connection, pushToast, uploadJobs]);

  const clearFinishedUploads = useCallback(() => {
    setUploadJobs((prev) => prev.filter((j) => j.status === 'uploading' || j.status === 'queued' || j.status === 'paused'));
  }, []);

  // Music CRUD & Playlists
  const addMusicTracks = useCallback(
    async (
      incoming: Array<
        Omit<MusicTrack, 'id' | 'addedAt' | 'accentSeed'> & {
          file: File;
          playlistIds?: string[];
          metadataProvider?: string;
          externalId?: string;
          checksum?: string;
          allowDuplicate?: boolean;
        }
      >,
      options: {
        signal?: AbortSignal;
        onProgress?: (progress: MediaUploadProgress) => void;
      } = {}
    ): Promise<MediaUploadResult> => {
      let uploadedCount = 0;
      try {
        for (let index = 0; index < incoming.length; index++) {
          const item = incoming[index];
          const folderId = await resolveUploadFolderId(item.folderPath);
          await liveNasApi.uploadMedia(
            connection,
            item.file,
            {
              title: item.title,
              artist: item.artist,
              album: item.album,
              language: item.language,
              genre: item.genre,
              description: item.description,
              release_date: item.releaseDate,
              external_id: item.externalId,
              metadata_provider: item.metadataProvider,
              artwork_url: item.artworkUrl,
            },
            (percent, info) => {
              options.onProgress?.({
                fileIndex: index,
                totalFiles: incoming.length,
                fileName: item.fileName,
                phase: info?.phase ?? 'uploading',
                bytesUploaded: info?.bytesUploaded ?? Math.round((percent / 100) * item.file.size),
                totalBytes: info?.totalBytes ?? item.file.size,
                percent,
                chunkIndex: info?.chunkIndex,
                totalChunks: info?.totalChunks,
                speedBytesPerSec: info?.speedBytesPerSec,
              });
            },
            { folderId, signal: options.signal, checksum: item.checksum, force: item.allowDuplicate }
          );
          uploadedCount += 1;
        }
        let nextTracks = await liveNasApi.getMusicTracks(connection);
        const playlistUpdates = new Map<string, string[]>();
        for (const item of incoming) {
          const track = nextTracks.find((candidate) => candidate.fileName === item.fileName);
          if (!track) continue;
          for (const playlistId of item.playlistIds || []) {
            const playlist = playlists.find((candidate) => candidate.id === playlistId);
            if (!playlist) continue;
            playlistUpdates.set(playlistId, [...new Set([...(playlistUpdates.get(playlistId) || playlist.trackIds), track.id])]);
          }
        }
        await Promise.all(
          Array.from(playlistUpdates, ([playlistId, trackIds]) =>
            liveNasApi.setPlaylistItems(connection, playlistId, trackIds)
          )
        );
        if (playlistUpdates.size > 0) {
          const updatedPlaylists = await liveNasApi.getPlaylists(connection);
          setPlaylists(updatedPlaylists);
        }
        setMusicTracks(nextTracks);
        setPlayer((prev) => ({ ...prev, queueIds: Array.from(new Set([...prev.queueIds, ...nextTracks.map((track) => track.id)])) }));
        appendAudit({ category: 'music', action: 'Tracks Added', detail: `Added ${incoming.length} track(s) to Music.`, status: 'ok' });
        pushToast({ tone: 'success', title: `Added ${incoming.length} ${incoming.length === 1 ? 'track' : 'tracks'} to Music` });
        return { ok: true, uploadedCount };
      } catch (error) {
        await refreshLibrary();
        const formatted = formatNasError(error);
        if (formatted.code === 'ERR_CANCELLED') {
          pushToast({ tone: 'info', title: 'Music upload cancelled' });
        } else {
          appendAudit({
            category: 'music',
            action: 'Upload Failed',
            detail: `[${formatted.code}] ${formatted.message}`,
            status: 'error',
          });
          reportActionError('Upload music', error);
        }
        return { ok: false, uploadedCount, error: formatted };
      }
    },
    [connection, playlists, setPlayer, appendAudit, pushToast, refreshLibrary, reportActionError, resolveUploadFolderId]
  );

  const updateMusicTrack = useCallback(
    (id: string, patch: Partial<MusicTrack>) => {
      const changes: Record<string, unknown> = {};
      if (patch.title !== undefined) changes.title = patch.title;
      if (patch.artist !== undefined) changes.artist = patch.artist;
      if (patch.album !== undefined) changes.album = patch.album;
      if (patch.language !== undefined) changes.language = patch.language;
      if (patch.genre !== undefined) changes.genre = patch.genre;
      if (patch.description !== undefined) changes.description = patch.description;
      if (patch.releaseDate !== undefined) changes.release_date = patch.releaseDate;
      if (patch.lyrics !== undefined) changes.lyrics = patch.lyrics;
      if (patch.fileName !== undefined) changes.name = patch.fileName;
      void liveNasApi.updateMedia(connection, id, changes)
        .then(async () => {
          await refreshLibrary();
          appendAudit({ category: 'music', action: 'Track Updated', detail: `Updated metadata for "${patch.title || id}"`, status: 'ok' });
          pushToast({ tone: 'success', title: 'Track metadata updated' });
          if (patch.artworkUrl !== undefined) {
            pushToast({ tone: 'warning', title: 'Artwork edits are not supported by this NAS API.' });
          }
        })
        .catch((error) => reportActionError('Update track', error));
    },
    [connection, appendAudit, pushToast, refreshLibrary, reportActionError]
  );

  const batchUpdateMusicTracks = useCallback(
    (ids: string[], patch: Partial<MusicTrack>) => {
      const changes: Record<string, unknown> = {};
      if (patch.artist !== undefined) changes.artist = patch.artist;
      if (patch.album !== undefined) changes.album = patch.album;
      if (patch.genre !== undefined) changes.genre = patch.genre;
      if (patch.language !== undefined) changes.language = patch.language;
      void Promise.all(ids.map((id) => liveNasApi.updateMedia(connection, id, changes)))
        .then(async () => {
          await refreshLibrary();
          appendAudit({ category: 'music', action: 'Batch Track Edit', detail: `Updated ${ids.length} tracks in Music library.`, status: 'ok' });
          pushToast({ tone: 'success', title: `Updated ${ids.length} tracks` });
        })
        .catch((error) => reportActionError('Update tracks', error));
    },
    [connection, appendAudit, pushToast, refreshLibrary, reportActionError]
  );

  const toggleLikeTrack = useCallback((id: string) => {
    const track = musicTracks.find((item) => item.id === id);
    if (!track) return;
    void liveNasApi.setFavorite(connection, id, !track.isLiked)
      .then(() => refreshLibrary())
      .catch((error) => reportActionError('Update liked songs', error));
  }, [connection, musicTracks, refreshLibrary, reportActionError]);

  const deleteMusicTrack = useCallback(
    (id: string) => {
      void liveNasApi.deleteMedia(connection, id)
        .then(async () => {
          setPlayer((prev) => ({
            ...prev,
            queueIds: prev.queueIds.filter((queuedId) => queuedId !== id),
            ...(prev.currentTrackId === id ? { currentTrackId: null, isPlaying: false, currentTime: 0 } : {}),
          }));
          await refreshLibrary();
          appendAudit({ category: 'music', action: 'Track Deleted', detail: `Removed track ${id} from Music library.`, status: 'warn' });
          pushToast({ tone: 'info', title: 'Track moved to Trash' });
        })
        .catch((error) => reportActionError('Remove track', error));
    },
    [connection, appendAudit, pushToast, setPlayer, refreshLibrary, reportActionError]
  );

  const createPlaylist = useCallback(
    async (name: string, _description?: string): Promise<MusicPlaylist> => {
      const playlist = await liveNasApi.createPlaylist(connection, name.trim());
      setPlaylists((prev) => [...prev, playlist]);
      appendAudit({ category: 'music', action: 'Playlist Created', detail: `Created playlist "${playlist.name}"`, status: 'ok' });
      pushToast({ tone: 'success', title: `Playlist "${playlist.name}" created` });
      return playlist;
    },
    [connection, appendAudit, pushToast]
  );

  const renamePlaylist = useCallback(
    (id: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      void liveNasApi.renamePlaylist(connection, id, trimmed)
        .then(async () => {
          await refreshLibrary();
          pushToast({ tone: 'success', title: `Playlist renamed to "${trimmed}"` });
        })
        .catch((error) => reportActionError('Rename playlist', error));
    },
    [connection, pushToast, refreshLibrary, reportActionError]
  );

  const deletePlaylist = useCallback(
    (id: string) => {
      void liveNasApi.deletePlaylist(connection, id)
        .then(async () => {
          await refreshLibrary();
          pushToast({ tone: 'success', title: 'Playlist deleted' });
        })
        .catch((error) => reportActionError('Delete playlist', error));
    },
    [connection, pushToast, refreshLibrary, reportActionError]
  );

  const addTracksToPlaylist = useCallback(
    (playlistId: string, trackIds: string[]) => {
      const playlist = playlists.find((item) => item.id === playlistId);
      if (!playlist) return;
      const nextIds = Array.from(new Set([...playlist.trackIds, ...trackIds]));
      void liveNasApi.setPlaylistItems(connection, playlistId, nextIds)
        .then(async () => {
          await refreshLibrary();
          pushToast({ tone: 'success', title: `Added ${trackIds.length} ${trackIds.length === 1 ? 'track' : 'tracks'} to playlist` });
        })
        .catch((error) => reportActionError('Add tracks to playlist', error));
    },
    [connection, playlists, pushToast, refreshLibrary, reportActionError]
  );

  const removeTrackFromPlaylist = useCallback(
    (playlistId: string, trackId: string) => {
      const playlist = playlists.find((item) => item.id === playlistId);
      if (!playlist) return;
      const nextIds = playlist.trackIds.filter((id) => id !== trackId);
      void liveNasApi.setPlaylistItems(connection, playlistId, nextIds)
        .then(async () => {
          await refreshLibrary();
          pushToast({ tone: 'success', title: 'Removed from playlist' });
        })
        .catch((error) => reportActionError('Remove track from playlist', error));
    },
    [connection, playlists, pushToast, refreshLibrary, reportActionError]
  );

  const updateEqState = useCallback((patch: Partial<AudioEqState>) => {
    setEqState((prev) => ({ ...prev, ...patch }));
  }, []);

  const applyEqPreset = useCallback((preset: Exclude<EqPresetId, 'custom'>) => {
    const cfg = EQ_PRESETS[preset];
    setEqState((prev) => ({
      ...prev,
      enabled: true,
      preset,
      preampDb: cfg.preampDb,
      bands: [...cfg.bands],
    }));
  }, []);

  // Audio playback lifecycle + Shuffle + Repeat + Reorderable Queue
  const stopAllAudio = useCallback(() => {
    demoAudioEngine.stop();
    if (htmlAudioRef.current) htmlAudioRef.current.pause();
  }, []);

  const pauseAudio = useCallback(() => {
    stopAllAudio();
    setPlayer((prev) => (prev.isPlaying ? { ...prev, isPlaying: false } : prev));
  }, [stopAllAudio]);

  const notifyExternalMediaPlay = useCallback(() => {
    if (playerRef.current.isPlaying) {
      stopAllAudio();
      setPlayer((prev) => (prev.isPlaying ? { ...prev, isPlaying: false } : prev));
    }
  }, [stopAllAudio]);

  const playTrack = useCallback(
    (trackId: string, queueIds?: string[], playlistName?: string | null) => {
      const track = musicTracks.find((t) => t.id === trackId);
      if (!track) return;
      if (!track.audioUrl) {
        pushToast({ tone: 'warning', title: 'This track has no playable media URL.' });
        return;
      }

      stopAllAudio();
      setVideoPauseSignal((s) => s + 1);

      const xfade = eqStateRef.current.crossfadeSeconds || 0;
      if (track.audioUrl) {
        if (!htmlAudioRef.current) {
          htmlAudioRef.current = new Audio();
          htmlAudioRef.current.crossOrigin = 'anonymous';
        }
        demoAudioEngine.attachMediaElement(htmlAudioRef.current);
        demoAudioEngine.setEqState(eqStateRef.current);
        demoAudioEngine.setVolume(playerRef.current.volume, playerRef.current.isMuted);
        htmlAudioRef.current.src = track.audioUrl;
        htmlAudioRef.current.volume = 1; // Master gain controlled by Web Audio graph
        if (xfade > 0) demoAudioEngine.triggerCrossfade(xfade);
        void htmlAudioRef.current.play().catch((error: unknown) => {
          setPlayer((prev) => (prev.currentTrackId === trackId ? { ...prev, isPlaying: false } : prev));
          pushToast({
            tone: 'error',
            title: 'Playback failed',
            description: error instanceof Error ? error.message : 'The browser could not play this track.',
          });
        });
      }

      const now = new Date().toISOString();
      setMusicTracks((prev) =>
        prev.map((t) => (t.id === trackId ? { ...t, playCount: (t.playCount || 0) + 1, lastPlayedAt: now } : t))
      );

      setPlayer((prev) => ({
        ...prev,
        currentTrackId: trackId,
        isPlaying: true,
        currentTime: 0,
        duration: track.duration || 0,
        queueIds: queueIds ?? (prev.queueIds.includes(trackId) ? prev.queueIds : musicTracks.map((t) => t.id)),
        activePlaylistName: playlistName !== undefined ? playlistName : prev.activePlaylistName,
      }));
    },
    [musicTracks, stopAllAudio, pushToast]
  );

  const togglePlayPause = useCallback(() => {
    const cur = playerRef.current;
    if (!cur.currentTrackId) return;
    const track = musicTracks.find((t) => t.id === cur.currentTrackId);
    if (!track) return;
    const nextPlaying = !cur.isPlaying;
    if (nextPlaying) {
      if (!track.audioUrl || !htmlAudioRef.current) {
        pushToast({ tone: 'warning', title: 'This track has no playable media URL.' });
        return;
      }
      setVideoPauseSignal((s) => s + 1);
      demoAudioEngine.setVolume(cur.volume, cur.isMuted);
      void htmlAudioRef.current.play().catch((error: unknown) => {
        setPlayer((prev) => ({ ...prev, isPlaying: false }));
        pushToast({
          tone: 'error',
          title: 'Playback failed',
          description: error instanceof Error ? error.message : 'The browser could not play this track.',
        });
      });
    } else {
      stopAllAudio();
    }
    setPlayer((prev) => ({ ...prev, isPlaying: nextPlaying }));
  }, [musicTracks, stopAllAudio, pushToast]);

  const seekAudio = useCallback((timeSec: number) => {
    const clamped = Math.max(0, timeSec);
    if (htmlAudioRef.current && htmlAudioRef.current.src) {
      htmlAudioRef.current.currentTime = clamped;
    }
    setPlayer((prev) => ({ ...prev, currentTime: Math.min(prev.duration || clamped, clamped) }));
  }, []);

  const nextTrack = useCallback(() => {
    const cur = playerRef.current;
    if (!cur.currentTrackId || cur.queueIds.length === 0) return;
    if (cur.sleepTimerMinutes === -1) {
      stopAllAudio();
      setPlayer((p) => ({ ...p, isPlaying: false, sleepTimerMinutes: 0, sleepTimerEndsAt: null }));
      pushToast({ tone: 'info', title: 'Sleep timer ended after track' });
      return;
    }
    if (cur.repeat === 'one') {
      seekAudio(0);
      return;
    }
    if (cur.shuffle && cur.queueIds.length > 1) {
      const candidates = cur.queueIds.filter((id) => id !== cur.currentTrackId);
      const randomId = candidates[Math.floor(Math.random() * candidates.length)];
      if (randomId) playTrack(randomId, cur.queueIds, cur.activePlaylistName);
      return;
    }
    const idx = cur.queueIds.indexOf(cur.currentTrackId);
    const isLast = idx === cur.queueIds.length - 1;
    if (isLast && cur.repeat === 'off') {
      stopAllAudio();
      setPlayer((p) => ({ ...p, isPlaying: false, currentTime: 0 }));
      return;
    }
    const nextId = cur.queueIds[(idx + 1) % cur.queueIds.length];
    if (nextId) playTrack(nextId, cur.queueIds, cur.activePlaylistName);
  }, [playTrack, seekAudio, stopAllAudio, pushToast]);

  const prevTrack = useCallback(() => {
    const cur = playerRef.current;
    if (!cur.currentTrackId || cur.queueIds.length === 0) return;
    if (cur.currentTime > 4) {
      seekAudio(0);
      return;
    }
    const idx = cur.queueIds.indexOf(cur.currentTrackId);
    const prevId = cur.queueIds[(idx - 1 + cur.queueIds.length) % cur.queueIds.length];
    if (prevId) playTrack(prevId, cur.queueIds, cur.activePlaylistName);
  }, [playTrack, seekAudio]);

  const setVolume = useCallback((vol: number) => {
    const clamped = Math.max(0, Math.min(1, vol));
    setPlayer((prev) => {
      demoAudioEngine.setVolume(clamped, false);
      return { ...prev, volume: clamped, isMuted: clamped === 0 };
    });
  }, []);

  const toggleMute = useCallback(() => {
    setPlayer((prev) => {
      const nextMuted = !prev.isMuted;
      demoAudioEngine.setVolume(prev.volume, nextMuted);
      return { ...prev, isMuted: nextMuted };
    });
  }, []);

  const toggleShuffle = useCallback(() => {
    setPlayer((prev) => ({ ...prev, shuffle: !prev.shuffle }));
  }, []);

  const cycleRepeat = useCallback(() => {
    const order: RepeatMode[] = ['off', 'all', 'one'];
    setPlayer((prev) => ({ ...prev, repeat: order[(order.indexOf(prev.repeat) + 1) % order.length] }));
  }, []);

  const reorderQueue = useCallback((fromIdx: number, toIdx: number) => {
    setPlayer((prev) => {
      if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= prev.queueIds.length || toIdx >= prev.queueIds.length) {
        return prev;
      }
      const next = [...prev.queueIds];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return { ...prev, queueIds: next };
    });
  }, []);

  const removeFromQueue = useCallback((trackId: string) => {
    setPlayer((prev) => ({ ...prev, queueIds: prev.queueIds.filter((id) => id !== trackId) }));
  }, []);

  const playNextInQueue = useCallback(
    (trackId: string) => {
      setPlayer((prev) => {
        const filtered = prev.queueIds.filter((id) => id !== trackId);
        const curIdx = prev.currentTrackId ? filtered.indexOf(prev.currentTrackId) : -1;
        const insertAt = curIdx === -1 ? 0 : curIdx + 1;
        filtered.splice(insertAt, 0, trackId);
        return { ...prev, queueIds: filtered };
      });
      pushToast({ tone: 'info', title: 'Queued to play next' });
    },
    [pushToast]
  );

  const clearUpNextQueue = useCallback(() => {
    setPlayer((prev) => ({
      ...prev,
      queueIds: prev.currentTrackId ? [prev.currentTrackId] : [],
    }));
  }, []);

  const setConsoleOpen = useCallback((open: boolean, tab?: ConsoleTab) => {
    setPlayer((prev) => ({
      ...prev,
      isConsoleOpen: open,
      consoleTab: tab ?? prev.consoleTab,
    }));
  }, []);

  const setSleepTimer = useCallback(
    (option: SleepTimerOption) => {
      const endsAt = option > 0 ? Date.now() + option * 60 * 1000 : null;
      setPlayer((prev) => ({ ...prev, sleepTimerMinutes: option, sleepTimerEndsAt: endsAt }));
      if (option === 0) pushToast({ tone: 'info', title: 'Sleep timer cleared' });
      else if (option === -1) pushToast({ tone: 'info', title: 'Sleep timer set: End of current track' });
      else pushToast({ tone: 'info', title: `Sleep timer set for ${option} min` });
    },
    [pushToast]
  );

  const stopPlayer = useCallback(() => {
    stopAllAudio();
    setPlayer((prev) => ({
      ...prev,
      currentTrackId: null,
      isPlaying: false,
      currentTime: 0,
      isConsoleOpen: false,
      sleepTimerMinutes: 0,
      sleepTimerEndsAt: null,
    }));
  }, [stopAllAudio]);

  useEffect(() => {
    if (!player.isPlaying || !player.currentTrackId) return;
    const track = musicTracks.find((t) => t.id === player.currentTrackId);
    const interval = window.setInterval(() => {
      const curState = playerRef.current;
      if (curState.sleepTimerEndsAt && Date.now() >= curState.sleepTimerEndsAt) {
        stopAllAudio();
        setPlayer((p) => ({ ...p, isPlaying: false, sleepTimerMinutes: 0, sleepTimerEndsAt: null }));
        pushToast({ tone: 'info', title: 'Sleep timer paused playback' });
        return;
      }

      if (track?.audioUrl && htmlAudioRef.current) {
        const cur = htmlAudioRef.current.currentTime;
        const dur = htmlAudioRef.current.duration || track.duration;
        if (dur > 0 && cur >= dur - 0.3) nextTrack();
        else setPlayer((p) => ({ ...p, currentTime: cur, duration: dur }));
      } else {
        stopAllAudio();
        setPlayer((p) => ({ ...p, isPlaying: false }));
        pushToast({ tone: 'warning', title: 'This track has no playable media URL.' });
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [player.isPlaying, player.currentTrackId, musicTracks, nextTrack, stopAllAudio, pushToast]);

  useEffect(() => {
    return () => {
      demoAudioEngine.stop();
      if (htmlAudioRef.current) htmlAudioRef.current.pause();
    };
  }, []);

  // Movies CRUD + Watch Progress & Episode Tracking
  const addMovies = useCallback(
    async (
      items: Array<
        Omit<MovieItem, 'id' | 'addedAt' | 'accentSeed'> & {
          file: File;
          metadataProvider?: string;
          externalId?: string;
          checksum?: string;
          allowDuplicate?: boolean;
        }
      >,
      options: {
        signal?: AbortSignal;
        onProgress?: (progress: MediaUploadProgress) => void;
      } = {}
    ): Promise<MediaUploadResult> => {
      let uploadedCount = 0;
      try {
        for (let index = 0; index < items.length; index++) {
          const item = items[index];
          const folderId = await resolveUploadFolderId(item.folderPath);
          await liveNasApi.uploadMedia(
            connection,
            item.file,
            {
              title: item.title,
              language: item.language,
              genre: item.genre,
              description: item.synopsis,
              release_date: item.releaseDate,
              media_type: item.mediaType === 'tv' ? 'show' : 'movie',
              external_id: item.externalId,
              metadata_provider: item.metadataProvider,
              artwork_url: item.posterUrl,
            },
            (percent, info) => {
              options.onProgress?.({
                fileIndex: index,
                totalFiles: items.length,
                fileName: item.fileName,
                phase: info?.phase ?? 'uploading',
                bytesUploaded: info?.bytesUploaded ?? Math.round((percent / 100) * item.file.size),
                totalBytes: info?.totalBytes ?? item.file.size,
                percent,
                chunkIndex: info?.chunkIndex,
                totalChunks: info?.totalChunks,
                speedBytesPerSec: info?.speedBytesPerSec,
              });
            },
            { folderId, signal: options.signal, checksum: item.checksum, force: item.allowDuplicate }
          );
          uploadedCount += 1;
        }
        setMovies(await liveNasApi.getMovies(connection));
        appendAudit({ category: 'movies', action: 'Videos Added', detail: `Added ${items.length} title(s) to Movies.`, status: 'ok' });
        pushToast({ tone: 'success', title: `Added ${items.length} ${items.length === 1 ? 'title' : 'titles'} to Movies` });
        return { ok: true, uploadedCount };
      } catch (error) {
        await refreshLibrary();
        const formatted = formatNasError(error);
        if (formatted.code === 'ERR_CANCELLED') {
          pushToast({ tone: 'info', title: 'Video upload cancelled' });
        } else {
          appendAudit({
            category: 'movies',
            action: 'Upload Failed',
            detail: `[${formatted.code}] ${formatted.message}`,
            status: 'error',
          });
          reportActionError('Upload movies', error);
        }
        return { ok: false, uploadedCount, error: formatted };
      }
    },
    [connection, appendAudit, pushToast, refreshLibrary, reportActionError, resolveUploadFolderId]
  );

  const updateMovie = useCallback(
    (id: string, patch: Partial<MovieItem>) => {
      const changes: Record<string, unknown> = {};
      if (patch.title !== undefined) changes.title = patch.title;
      if (patch.language !== undefined) changes.language = patch.language;
      if (patch.genre !== undefined) changes.genre = patch.genre;
      if (patch.releaseDate !== undefined) changes.release_date = patch.releaseDate;
      if (patch.synopsis !== undefined) changes.description = patch.synopsis;
      if (patch.mediaType !== undefined) changes.media_type = patch.mediaType === 'tv' ? 'show' : 'movie';
      if (patch.fileName !== undefined) changes.name = patch.fileName;
      if (Object.keys(changes).length === 0) {
        pushToast({ tone: 'warning', title: 'No editable metadata was changed.' });
        return;
      }
      void liveNasApi.updateMedia(connection, id, changes)
        .then(async () => {
          await refreshLibrary();
          appendAudit({ category: 'movies', action: 'Video Updated', detail: `Saved metadata for "${patch.title || id}"`, status: 'ok' });
          pushToast({ tone: 'success', title: 'Video metadata updated' });
          if (patch.posterUrl !== undefined || patch.resolution !== undefined) {
            pushToast({ tone: 'warning', title: 'Poster and resolution edits are not supported by this NAS API.' });
          }
        })
        .catch((error) => reportActionError('Update movie', error));
    },
    [connection, appendAudit, pushToast, refreshLibrary, reportActionError]
  );

  const deleteMovie = useCallback(
    (id: string) => {
      void liveNasApi.deleteMedia(connection, id)
        .then(async () => {
          await refreshLibrary();
          appendAudit({ category: 'movies', action: 'Video Removed', detail: `Removed title ${id} from Movies.`, status: 'warn' });
          pushToast({ tone: 'info', title: 'Video moved to Trash' });
        })
        .catch((error) => reportActionError('Remove movie', error));
    },
    [connection, appendAudit, pushToast, refreshLibrary, reportActionError]
  );

  const updateWatchProgress = useCallback((movieId: string, seconds: number, episodeId?: string) => {
    if (episodeId) {
      pushToast({
        tone: 'warning',
        title: 'Episode progress is unavailable',
        description: 'The current NAS API stores watch progress per video file.',
      });
      return;
    }
    const position = Math.max(0, Math.round(seconds));
    setMovies((prev) =>
      prev.map((m) => {
        if (m.id !== movieId) return m;
        return {
          ...m,
          watchedSeconds: Math.min(m.duration, position),
          watched: m.duration > 0 && position >= m.duration * 0.94,
        };
      })
    );
    const previousTimer = movieProgressTimersRef.current.get(movieId);
    if (previousTimer) window.clearTimeout(previousTimer);
    const timer = window.setTimeout(() => {
      void liveNasApi.saveMovieProgress(connection, movieId, position)
        .catch(async (error) => {
          reportActionError('Save watch progress', error);
          await refreshLibrary();
        });
      movieProgressTimersRef.current.delete(movieId);
    }, 1200);
    movieProgressTimersRef.current.set(movieId, timer);
  }, [connection, pushToast, refreshLibrary, reportActionError]);

  const toggleWatched = useCallback((movieId: string, episodeId?: string) => {
    if (episodeId) {
      pushToast({ tone: 'warning', title: 'Episode status is unavailable', description: 'The current NAS API stores progress per video file.' });
      return;
    }
    const movie = movies.find((item) => item.id === movieId);
    if (!movie) return;
    const nextPosition = movie.watched ? 0 : movie.duration;
    setMovies((prev) => prev.map((item) =>
      item.id === movieId
        ? { ...item, watched: !movie.watched, watchedSeconds: nextPosition }
        : item
    ));
    void liveNasApi.saveMovieProgress(connection, movieId, nextPosition)
      .then(() => refreshLibrary())
      .catch(async (error) => {
        reportActionError('Update watched status', error);
        await refreshLibrary();
      });
  }, [connection, movies, pushToast, refreshLibrary, reportActionError]);

  const toggleWatchlist = useCallback((movieId: string) => {
    const movie = movies.find((item) => item.id === movieId);
    if (!movie) return;
    void liveNasApi.setFavorite(connection, movieId, !movie.inWatchlist)
      .then(() => refreshLibrary())
      .catch((error) => reportActionError('Update watchlist', error));
  }, [connection, movies, refreshLibrary, reportActionError]);

  const createMovieCollection = useCallback(
    (name: string, description?: string): MovieCollection => {
      pushToast({
        tone: 'warning',
        title: 'Movie collections are unavailable',
        description: 'The current NAS API does not provide movie collection endpoints.',
      });
      return { id: '', name: name.trim(), description, movieIds: [] };
    },
    [pushToast]
  );

  const deleteMovieCollection = useCallback(
    (_id: string) => {
      pushToast({ tone: 'warning', title: 'Movie collections are unavailable in this NAS API.' });
    },
    [pushToast]
  );

  const toggleMovieInCollection = useCallback((_collectionId: string, _movieId: string) => {
    pushToast({ tone: 'warning', title: 'Movie collections are unavailable in this NAS API.' });
  }, [pushToast]);

  const value = useMemo<NasContextValue>(
    () => ({
      activeSection,
      setActiveSection,
      theme,
      toggleTheme,
      setTheme,
      connection,
      isConnectionModalOpen,
      setConnectionModalOpen,
      saveConnection,
      isLoading,
      globalError,
      clearGlobalError,
      refreshLibrary,
      refreshTrash,
      isCommandPaletteOpen,
      setCommandPaletteOpen,
      jumpTarget,
      clearJumpTarget,
      navigateToJumpTarget,
      toasts,
      pushToast,
      dismissToast,
      host,
      timeRange,
      setTimeRange,
      metrics,
      panels,
      togglePanelVisibility,
      togglePanelCollapse,
      resizePanelGrid,
      movePanel,
      reorderPanelById,
      restoreDefaultPanels,
      refreshHostTelemetry,
      alertThresholds,
      updateAlertThresholds,
      smartDrives,
      auditLog,
      appendAudit,
      isAuditDrawerOpen,
      setAuditDrawerOpen,
      services,
      controlService,
      snapshotSchedules,
      toggleSnapshotSchedule,
      snapshots,
      takeSnapshotNow,
      deleteSnapshot,
      backupJobs,
      runBackupJob,
      poolScrub,
      triggerPoolScrub,
      activeSessions,
      disconnectSession,
      netInterfaces,
      driveNodes,
      createDriveFolder,
      renameDriveNode,
      moveDriveNodes,
      toggleFavoriteNodes,
      toggleNodeTag,
      trashDriveNodes,
      restoreDriveNodes,
      permanentlyDeleteNodes,
      emptyTrash,
      saveDriveFileContent,
      restoreDriveFileVersion,
      shareLinks,
      createShareLink,
      revokeShareLink,
      uploadJobs,
      isUploadDrawerOpen,
      setUploadDrawerOpen,
      enqueueDriveUploads,
      togglePauseUpload,
      retryUpload,
      cancelUpload,
      clearFinishedUploads,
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
      eqState,
      updateEqState,
      applyEqPreset,
      player,
      playTrack,
      togglePlayPause,
      pauseAudio,
      videoPauseSignal,
      notifyExternalMediaPlay,
      seekAudio,
      nextTrack,
      prevTrack,
      setVolume,
      toggleMute,
      toggleShuffle,
      cycleRepeat,
      reorderQueue,
      removeFromQueue,
      playNextInQueue,
      clearUpNextQueue,
      setConsoleOpen,
      setSleepTimer,
      stopPlayer,
      movies,
      addMovies,
      updateMovie,
      deleteMovie,
      updateWatchProgress,
      toggleWatched,
      toggleWatchlist,
      movieCollections,
      createMovieCollection,
      deleteMovieCollection,
      toggleMovieInCollection,
    }),
    [
      activeSection,
      theme,
      toggleTheme,
      setTheme,
      connection,
      isConnectionModalOpen,
      saveConnection,
      isLoading,
      globalError,
      clearGlobalError,
      refreshLibrary,
      refreshTrash,
      isCommandPaletteOpen,
      jumpTarget,
      clearJumpTarget,
      navigateToJumpTarget,
      toasts,
      pushToast,
      dismissToast,
      host,
      timeRange,
      metrics,
      panels,
      togglePanelVisibility,
      togglePanelCollapse,
      resizePanelGrid,
      movePanel,
      reorderPanelById,
      restoreDefaultPanels,
      refreshHostTelemetry,
      alertThresholds,
      updateAlertThresholds,
      smartDrives,
      auditLog,
      appendAudit,
      isAuditDrawerOpen,
      services,
      controlService,
      snapshotSchedules,
      toggleSnapshotSchedule,
      snapshots,
      takeSnapshotNow,
      deleteSnapshot,
      backupJobs,
      runBackupJob,
      poolScrub,
      triggerPoolScrub,
      activeSessions,
      disconnectSession,
      netInterfaces,
      driveNodes,
      createDriveFolder,
      renameDriveNode,
      moveDriveNodes,
      toggleFavoriteNodes,
      toggleNodeTag,
      trashDriveNodes,
      restoreDriveNodes,
      permanentlyDeleteNodes,
      emptyTrash,
      saveDriveFileContent,
      restoreDriveFileVersion,
      shareLinks,
      createShareLink,
      revokeShareLink,
      uploadJobs,
      isUploadDrawerOpen,
      enqueueDriveUploads,
      togglePauseUpload,
      retryUpload,
      cancelUpload,
      clearFinishedUploads,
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
      eqState,
      updateEqState,
      applyEqPreset,
      player,
      playTrack,
      togglePlayPause,
      pauseAudio,
      videoPauseSignal,
      notifyExternalMediaPlay,
      seekAudio,
      nextTrack,
      prevTrack,
      setVolume,
      toggleMute,
      toggleShuffle,
      cycleRepeat,
      reorderQueue,
      removeFromQueue,
      playNextInQueue,
      clearUpNextQueue,
      setConsoleOpen,
      setSleepTimer,
      stopPlayer,
      movies,
      addMovies,
      updateMovie,
      deleteMovie,
      updateWatchProgress,
      toggleWatched,
      toggleWatchlist,
      movieCollections,
      createMovieCollection,
      deleteMovieCollection,
      toggleMovieInCollection,
    ]
  );

  return <NasContext.Provider value={value}>{children}</NasContext.Provider>;
}

export function useNas(): NasContextValue {
  const ctx = useContext(NasContext);
  if (!ctx) throw new Error('useNas must be used within NasProvider');
  return ctx;
}
