export type AppSection = 'overview' | 'drive' | 'music' | 'movies';
export type ThemeMode = 'light' | 'dark';
export type ConnectionMode = 'demo' | 'live';

export interface ConnectionConfig {
  mode: ConnectionMode;
  serverUrl: string;
  accessToken: string;
  hostname: string;
  lastSyncedAt: string;
}

export type TimeRange = '1h' | '3h' | '6h' | '24h';

export type PanelId =
  | 'cpu_temp'
  | 'network_io'
  | 'disk_io'
  | 'cpu_util'
  | 'load_avg'
  | 'memory_usage'
  | 'filesystem_capacity'
  | 'library_distribution';

export type PanelColSpan = 4 | 6 | 8 | 12;
export type PanelRowHeight = 'sm' | 'md' | 'lg';

export interface DashboardPanelConfig {
  id: PanelId;
  title: string;
  subtitle: string;
  visible: boolean;
  colSpan: PanelColSpan;
  rowHeight: PanelRowHeight;
  collapsed: boolean;
}

export interface AlertThresholds {
  cpuTempC: number;
  memoryPct: number;
  storagePct: number;
}

export interface SmartDriveHealth {
  bay: string;
  device: string;
  model: string;
  serial: string;
  capacity: string;
  role: 'RAID-Z2 Data' | 'NVMe L2ARC' | 'SLOG Mirror';
  tempC: number;
  powerOnHours: number;
  reallocatedSectors: number;
  status: 'PASSED' | 'WARN';
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  category: 'system' | 'drive' | 'music' | 'movies' | 'connection';
  action: string;
  detail: string;
  status: 'ok' | 'warn' | 'error';
}

export type ServiceKind = 'daemon' | 'container';
export type ServiceStatus = 'running' | 'stopped' | 'restarting';

export interface NasServiceItem {
  id: string;
  name: string;
  kind: ServiceKind;
  imageOrUnit: string;
  status: ServiceStatus;
  ports: string;
  uptimeSeconds: number;
  cpuPct: number;
  memoryMB: number;
  description: string;
}

export interface SnapshotSchedule {
  id: string;
  dataset: string;
  cadence: string;
  retention: string;
  nextRunAt: string;
  enabled: boolean;
}

export interface SnapshotRecord {
  id: string;
  name: string;
  dataset: string;
  createdAt: string;
  usedBytes: number;
  referencedBytes: number;
  type: 'scheduled' | 'manual';
}

export interface BackupJobRecord {
  id: string;
  name: string;
  target: string;
  lastRunAt: string;
  durationSec: number;
  transferredBytes: number;
  status: 'success' | 'warning' | 'running';
}

export interface PoolScrubState {
  running: boolean;
  progressPct: number;
  lastCompletedAt: string;
  errorsFound: number;
  scannedTB: number;
  totalTB: number;
}

export interface ActiveSessionItem {
  id: string;
  clientName: string;
  user: string;
  ipAddress: string;
  protocol: 'SMB3' | 'NFSv4' | 'HTTPS' | 'SSH' | 'DLNA';
  activity: string;
  throughputMbps: number;
  connectedSince: string;
}

export interface NetworkInterfaceStat {
  id: string;
  name: string;
  label: string;
  linkSpeed: string;
  ipAddress: string;
  status: 'up' | 'down';
  rxMbps: number;
  txMbps: number;
  totalRxGB: number;
  totalTxGB: number;
}

export interface HostSnapshot {
  status: 'online' | 'degraded' | 'offline';
  hostname: string;
  osVersion: string;
  ipAddress: string;
  cpuUtilization: number;
  cpuCores: number;
  cpuTempC: number | null;
  sensorAvailable: boolean;
  memoryUsedBytes: number;
  memoryTotalBytes: number;
  storageUsedBytes: number;
  storageTotalBytes: number;
  uptimeSeconds: number;
  activeStreams: number;
  networkRxMbps: number;
  networkTxMbps: number;
  diskReadMBs: number;
  diskWriteMBs: number;
  loadAvg: [number, number, number];
}

export interface MetricPoint {
  label: string;
  timestamp: number;
  cpuTemp: number | null;
  netRx: number;
  netTx: number;
  diskRead: number;
  diskWrite: number;
  cpuUtil: number;
  load1: number;
  load5: number;
  load15: number;
  memUsedGB: number;
  memAvailGB: number;
  fsUsedTB: number;
  fsAvailTB: number;
}

export type DriveKind =
  | 'folder'
  | 'image'
  | 'video'
  | 'audio'
  | 'pdf'
  | 'document'
  | 'spreadsheet'
  | 'code'
  | 'archive'
  | 'other';

export type FinderTagColor = 'red' | 'orange' | 'blue' | 'green' | 'purple';

export interface DriveFileVersion {
  id: string;
  savedAt: string;
  size: number;
  content: string;
  note: string;
}

export interface DriveShareLink {
  id: string;
  nodeId: string;
  nodeName: string;
  token: string;
  url: string;
  expiresAt: string | null;
  expiresLabel: string;
  passwordProtected: boolean;
  allowDownload: boolean;
  createdAt: string;
  views: number;
}

export interface DriveNode {
  id: string;
  parentId: string | null;
  name: string;
  kind: DriveKind;
  extension: string;
  mimeType: string;
  size: number;
  createdAt: string;
  updatedAt: string;
  isFavorite: boolean;
  tags?: FinderTagColor[];
  isTrashed: boolean;
  trashedAt?: string | null;
  originalParentId?: string | null;
  thumbnailUrl?: string;
  previewUrl?: string;
  textContent?: string;
  versions?: DriveFileVersion[];
  dimensions?: string;
  duration?: number;
  fileBlob?: File;
}

export type DriveViewMode = 'icon' | 'list' | 'column';
export type DriveScope = 'all' | 'recents' | 'favorites' | 'storage' | 'trash' | `tag:${FinderTagColor}`;
export type DriveSortBy = 'recent' | 'name' | 'size';
export type SortDirection = 'asc' | 'desc';

export type DriveSizeFilter = 'any' | 'small' | 'medium' | 'large';
export type DriveDateFilter = 'any' | 'today' | 'week' | 'month';

export interface DriveFilterState {
  kind: DriveKind | 'all';
  sizeRange: DriveSizeFilter;
  dateAdded: DriveDateFilter;
}

export type UploadStatus = 'queued' | 'uploading' | 'paused' | 'completed' | 'failed' | 'cancelled';

export interface UploadJob {
  id: string;
  fileName: string;
  relativePath: string;
  targetFolderId: string | null;
  size: number;
  bytesUploaded: number;
  progress: number;
  status: UploadStatus;
  error?: string;
  uploadId?: string;
  file?: File;
  createdAt: string;
}

export interface MusicTrack {
  id: string;
  fileName: string;
  folderPath: string;
  size: number;
  addedAt: string;
  title: string;
  artist: string;
  album: string;
  language: string;
  genre: string;
  releaseDate: string;
  description: string;
  artworkUrl?: string;
  accentSeed: string;
  audioUrl?: string;
  duration: number;
  synthKey?: number;
  isLiked?: boolean;
  playCount?: number;
  lastPlayedAt?: string;
  lyrics?: string;
  codec?: string;
  bitDepth?: number;
  sampleRateKhz?: number;
  bitrateKbps?: number;
}

export interface MusicPlaylist {
  id: string;
  name: string;
  description?: string;
  createdAt: string;
  trackIds: string[];
}

export type RepeatMode = 'off' | 'all' | 'one';
export type EqPresetId = 'flat' | 'bass_boost' | 'studio_vocal' | 'late_night' | 'custom';
export type SleepTimerOption = 0 | 5 | 15 | 30 | 45 | -1;
export type ConsoleTab = 'queue' | 'lyrics' | 'eq';

export interface AudioEqState {
  enabled: boolean;
  preset: EqPresetId;
  preampDb: number;
  bands: number[]; // 10 bands: 32, 64, 125, 250, 500, 1k, 2k, 4k, 8k, 16k Hz (-12 to +12 dB)
  crossfadeSeconds: number;
}

export interface LyricsLine {
  time: number;
  text: string;
}

export interface AudioPlayerState {
  currentTrackId: string | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  isMuted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  queueIds: string[];
  activePlaylistName: string | null;
  isConsoleOpen: boolean;
  consoleTab: ConsoleTab;
  sleepTimerMinutes: SleepTimerOption;
  sleepTimerEndsAt: number | null;
}

export type MovieMediaType = 'movie' | 'tv';

export interface TvEpisode {
  id: string;
  season: number;
  episodeNumber: number;
  title: string;
  synopsis: string;
  duration: number;
  watchedSeconds: number;
  watched: boolean;
  fileName: string;
  size: number;
  videoUrl?: string;
}

export interface MovieCollection {
  id: string;
  name: string;
  description?: string;
  movieIds: string[];
}

export interface MovieItem {
  id: string;
  fileName: string;
  folderPath: string;
  size: number;
  addedAt: string;
  title: string;
  mediaType: MovieMediaType;
  language: string;
  genre: string;
  releaseDate: string;
  synopsis: string;
  posterUrl?: string;
  accentSeed: string;
  videoUrl?: string;
  duration: number;
  resolution: string;
  seasons?: number;
  watchedSeconds?: number;
  watched?: boolean;
  inWatchlist?: boolean;
  introStartSec?: number;
  introEndSec?: number;
  audioTracks?: string[];
  episodes?: TvEpisode[];
}

export interface MediaUploadProgress {
  fileIndex: number;
  totalFiles: number;
  fileName: string;
  phase: 'preparing' | 'uploading' | 'finalizing';
  bytesUploaded: number;
  totalBytes: number;
  percent: number;
  chunkIndex?: number;
  totalChunks?: number;
  speedBytesPerSec?: number;
}

export interface MediaUploadResult {
  ok: boolean;
  uploadedCount: number;
  error?: {
    code: string;
    message: string;
  };
}

export interface ToastMessage {
  id: string;
  tone: 'info' | 'success' | 'warning' | 'error';
  title: string;
  description?: string;
  undoLabel?: string;
  onUndo?: () => void;
}
