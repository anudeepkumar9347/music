import {
  AuditLogEntry,
  ConnectionConfig,
  DriveNode,
  HostSnapshot,
  MetricPoint,
  MovieItem,
  MusicPlaylist,
  MusicTrack,
  TimeRange,
} from '../types/nas';
import { inferDriveKind } from '../utils/format';

const OFFLINE_CACHE_KEY = 'homevault_live_offline_cache_v2';
const COVER_COLORS = ['#18181B', '#3F3F46', '#27272A', '#3B2F2F', '#4C1D24'];

export interface LiveCacheSnapshot {
  cachedAt: string;
  serverUrl: string;
  host?: Partial<HostSnapshot>;
  driveNodes?: DriveNode[];
  musicTracks?: MusicTrack[];
  playlists?: MusicPlaylist[];
  movies?: MovieItem[];
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  retries?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

interface MediaRecord {
  id: number;
  kind: string;
  name: string;
  path?: string | null;
  mime?: string | null;
  size?: number | null;
  folder_id?: number | null;
  created_at?: string | null;
  updated_at?: string | null;
  deleted_at?: string | null;
  title?: string | null;
  artist?: string | null;
  album?: string | null;
  language?: string | null;
  genre?: string | null;
  description?: string | null;
  release_date?: string | null;
  media_type?: string | null;
  duration?: number | null;
  resolution?: string | null;
  artwork_path?: string | null;
  artwork_url?: string | null;
  [key: string]: unknown;
}

interface FolderRecord {
  id: number;
  name: string;
  parent_id: number | null;
  created_at?: string | null;
  updated_at?: string | null;
  deleted_at?: string | null;
  type?: string;
}

interface MetricsRecord {
  timestamp: string;
  epoch: number;
  cpu_percent: number;
  cpu_cores: number;
  cpu_temperature_c: number | null;
  memory_total_bytes: number;
  memory_used_bytes: number;
  memory_available_bytes: number;
  uptime_seconds: number;
  load_1m: number;
  load_5m: number;
  load_15m: number;
  network_rx_bytes_per_sec: number;
  network_tx_bytes_per_sec: number;
  disk_read_bytes_per_sec: number;
  disk_write_bytes_per_sec: number;
}

interface MetricsResponse {
  current: MetricsRecord | null;
  history: MetricsRecord[];
}

interface StatsRecord {
  items: number;
  bytes: number;
  free_bytes: number;
  total_bytes: number;
}

export interface UploadMetadata {
  title?: string;
  artist?: string;
  album?: string;
  language?: string;
  genre?: string;
  description?: string;
  release_date?: string;
  media_type?: 'movie' | 'show';
  external_id?: string;
  metadata_provider?: string;
  edited_fields?: string[];
  artwork_url?: string;
}

export interface ChunkedUploadProgress {
  percent: number;
  bytesUploaded: number;
  totalBytes: number;
  phase: 'preparing' | 'uploading' | 'finalizing';
  chunkIndex: number;
  totalChunks: number;
  speedBytesPerSec: number;
}

export interface DuplicateCheckResult {
  duplicate: boolean;
  match_type: 'checksum' | 'file' | 'external_id' | 'metadata' | null;
  reason: string | null;
  existing?: {
    id: number;
    name: string;
    path?: string;
    title?: string | null;
    artist?: string | null;
    album?: string | null;
    size?: number;
  } | null;
}

export async function computeFileSha256(file: File, maxBytes = 256 * 1024 * 1024): Promise<string | undefined> {
  if (file.size > maxBytes || !window.crypto?.subtle) return undefined;
  try {
    const buffer = await file.arrayBuffer();
    const digest = await window.crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  } catch {
    return undefined;
  }
}

function errorCodeForStatus(status: number): string {
  switch (status) {
    case 400:
      return 'ERR_BAD_REQUEST';
    case 401:
      return 'ERR_UNAUTHORIZED';
    case 403:
      return 'ERR_FORBIDDEN';
    case 404:
      return 'ERR_NOT_FOUND';
    case 409:
      return 'ERR_CONFLICT';
    case 413:
      return 'ERR_TOO_LARGE';
    case 429:
      return 'ERR_RATE_LIMITED';
    default:
      return status >= 500 ? `HTTP_${status}` : `ERR_HTTP_${status}`;
  }
}

export class ApiResponseError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string = status > 0 ? errorCodeForStatus(status) : 'ERR_NETWORK',
    readonly detail: string = message
  ) {
    super(message);
    this.name = 'ApiResponseError';
  }
}

export function formatNasError(error: unknown): { code: string; message: string } {
  if (error instanceof ApiResponseError) {
    return { code: error.code, message: error.detail || error.message };
  }
  if (error instanceof Error) {
    if (error.name === 'AbortError') {
      return { code: 'ERR_TIMEOUT', message: 'Request timed out while waiting for the NAS.' };
    }
    return { code: 'ERR_CLIENT', message: error.message };
  }
  return { code: 'ERR_UNKNOWN', message: 'An unexpected error occurred.' };
}

export function readOfflineCache(): LiveCacheSnapshot | null {
  try {
    const raw = window.localStorage.getItem(OFFLINE_CACHE_KEY);
    return raw ? (JSON.parse(raw) as LiveCacheSnapshot) : null;
  } catch {
    return null;
  }
}

export function writeOfflineCache(snapshot: LiveCacheSnapshot) {
  try {
    window.localStorage.setItem(OFFLINE_CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    // Keep the live session usable when browser storage is unavailable or full.
  }
}

function apiUrl(config: Pick<ConnectionConfig, 'serverUrl'>, path: string): string {
  const baseUrl = config.serverUrl.replace(/\/+$/, '');
  return `${baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
}

function withToken(config: Pick<ConnectionConfig, 'serverUrl' | 'accessToken'>, path: string): string {
  const url = new URL(apiUrl(config, path), window.location.origin);
  url.searchParams.set('token', config.accessToken);
  return url.toString();
}

export async function nasFetch<T>(
  config: Pick<ConnectionConfig, 'serverUrl' | 'accessToken'>,
  path: string,
  options: RequestOptions = {}
): Promise<T> {
  const { method = 'GET', body, timeoutMs = 4500, signal } = options;
  const retries = options.retries ?? (method === 'GET' ? 2 : 0);
  let lastError: Error = new Error('Unknown NAS request failure');

  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    let timedOut = false;
    const timer = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const abortFromCaller = () => controller.abort();
    signal?.addEventListener('abort', abortFromCaller, { once: true });

    try {
      if (signal?.aborted) {
        throw new ApiResponseError('Request was cancelled.', 0, 'ERR_CANCELLED', 'Request was cancelled.');
      }
      const headers: Record<string, string> = {
        Authorization: `Bearer ${config.accessToken}`,
        Accept: 'application/json',
      };
      let payload: BodyInit | undefined;
      if (body instanceof FormData) {
        payload = body;
      } else if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
        payload = JSON.stringify(body);
      }

      const response = await fetch(apiUrl(config, path), {
        method,
        headers,
        body: payload,
        signal: controller.signal,
      });

      if (!response.ok) {
        let detail = `HTTP ${response.status}`;
        const contentType = response.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          try {
            const errorBody = (await response.json()) as { detail?: unknown };
            if (typeof errorBody.detail === 'string') detail = errorBody.detail;
          } catch {
            detail = `HTTP ${response.status} (invalid JSON error body)`;
          }
        } else {
          try {
            const text = (await response.text()).trim();
            if (text && !text.startsWith('<')) detail = text.slice(0, 200);
            else if (response.status >= 500) detail = `Proxy/server returned HTTP ${response.status}`;
          } catch {
            // Keep HTTP status fallback.
          }
        }
        const code = errorCodeForStatus(response.status);
        throw new ApiResponseError(`[${code}] ${method} ${path} failed (${response.status}): ${detail}`, response.status, code, detail);
      }

      if (response.status === 204) return undefined as T;
      try {
        return (await response.json()) as T;
      } catch {
        throw new ApiResponseError(
          `NAS API ${method} ${path} returned an invalid non-JSON response.`,
          response.status,
          'ERR_INVALID_RESPONSE',
          'Server returned an invalid non-JSON response.'
        );
      }
    } catch (error) {
      if (signal?.aborted) {
        lastError = new ApiResponseError('Request was cancelled.', 0, 'ERR_CANCELLED', 'Upload or request was cancelled.');
        throw lastError;
      }
      if (timedOut || (error instanceof Error && error.name === 'AbortError')) {
        lastError = new ApiResponseError(
          `Request timed out after ${Math.round(timeoutMs / 1000)}s.`,
          0,
          'ERR_TIMEOUT',
          `Connection timed out after ${Math.round(timeoutMs / 1000)}s waiting for NAS response.`
        );
      } else if (error instanceof ApiResponseError) {
        lastError = error;
        if (error.status > 0 && error.status < 500) throw error;
      } else {
        const rawMsg = error instanceof Error ? error.message : 'Network error';
        lastError = new ApiResponseError(
          `Network error reaching NAS (${rawMsg}).`,
          0,
          'ERR_NETWORK',
          `Network connection failed (${rawMsg}). Check NAS URL, Tailscale/VPN, or proxy limits.`
        );
      }
      if (attempt < retries) {
        await new Promise((resolve) => window.setTimeout(resolve, 350 * 2 ** attempt));
      }
    } finally {
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', abortFromCaller);
    }
  }

  throw lastError;
}

function numericId(value: string, prefix: 'folder' | 'media' | 'playlist' = 'media'): number {
  const raw = value.startsWith(`${prefix}-`) ? value.slice(prefix.length + 1) : value;
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id < 1) throw new Error(`Invalid ${prefix} ID: ${value}`);
  return id;
}

function mediaStreamUrl(config: ConnectionConfig, id: number): string {
  return withToken(config, `/api/media/${id}`);
}

function mapFolder(folder: FolderRecord, trashed = false): DriveNode {
  return {
    id: `folder-${folder.id}`,
    parentId: folder.parent_id === null ? null : `folder-${folder.parent_id}`,
    name: folder.name,
    kind: 'folder',
    extension: '',
    mimeType: 'inode/directory',
    size: 0,
    createdAt: folder.created_at || '',
    updatedAt: folder.updated_at || folder.created_at || '',
    isFavorite: false,
    isTrashed: trashed || Boolean(folder.deleted_at),
    trashedAt: folder.deleted_at,
  };
}

function mapMediaToDrive(
  config: ConnectionConfig,
  media: MediaRecord,
  favoriteIds: Set<number>,
  trashed = false
): DriveNode {
  const inferred = inferDriveKind(media.name, media.mime || '');
  const streamUrl = mediaStreamUrl(config, media.id);
  const artworkUrl = media.artwork_path ? withToken(config, `/api/artwork/${media.id}`) : undefined;
  return {
    id: `media-${media.id}`,
    parentId: media.folder_id === null || media.folder_id === undefined ? null : `folder-${media.folder_id}`,
    name: media.name,
    kind: inferred.kind,
    extension: inferred.extension,
    mimeType: media.mime || 'application/octet-stream',
    size: media.size || 0,
    createdAt: media.created_at || '',
    updatedAt: media.updated_at || media.created_at || '',
    isFavorite: favoriteIds.has(media.id),
    isTrashed: trashed || Boolean(media.deleted_at),
    trashedAt: media.deleted_at,
    thumbnailUrl: inferred.kind === 'image' || inferred.kind === 'pdf'
      ? withToken(config, `/api/thumbnails/${media.id}`)
      : artworkUrl,
    previewUrl: streamUrl,
    duration: media.duration || undefined,
  };
}

function mapMusicTrack(config: ConnectionConfig, media: MediaRecord, favoriteIds: Set<number>): MusicTrack {
  const folderPath = media.path?.split('/').slice(0, -1).join('/') || '';
  return {
    id: String(media.id),
    fileName: media.name,
    folderPath,
    size: media.size || 0,
    addedAt: media.created_at || '',
    title: media.title || media.name.replace(/\.[^.]+$/, ''),
    artist: media.artist || '',
    album: media.album || '',
    language: media.language || '',
    genre: media.genre || '',
    releaseDate: media.release_date || '',
    description: media.description || '',
    artworkUrl: media.artwork_path ? withToken(config, `/api/artwork/${media.id}`) : undefined,
    accentSeed: COVER_COLORS[media.id % COVER_COLORS.length],
    audioUrl: mediaStreamUrl(config, media.id),
    duration: media.duration || 0,
    isLiked: favoriteIds.has(media.id),
    lyrics: typeof media.lyrics === 'string' ? media.lyrics : undefined,
  };
}

function mapMovie(config: ConnectionConfig, media: MediaRecord, favoriteIds: Set<number>): MovieItem {
  const folderPath = media.path?.split('/').slice(0, -1).join('/') || '';
  return {
    id: String(media.id),
    fileName: media.name,
    folderPath,
    size: media.size || 0,
    addedAt: media.created_at || '',
    title: media.title || media.name.replace(/\.[^.]+$/, ''),
    mediaType: media.media_type === 'show' ? 'tv' : 'movie',
    language: media.language || '',
    genre: media.genre || '',
    releaseDate: media.release_date || '',
    synopsis: media.description || '',
    posterUrl: media.artwork_path ? withToken(config, `/api/artwork/${media.id}`) : undefined,
    accentSeed: COVER_COLORS[media.id % COVER_COLORS.length],
    videoUrl: mediaStreamUrl(config, media.id),
    duration: media.duration || 0,
    resolution: media.resolution || '',
    watchedSeconds: 0,
    watched: false,
    inWatchlist: favoriteIds.has(media.id),
  };
}

function metricsToPoints(history: MetricsRecord[], stats: StatsRecord): MetricPoint[] {
  const usedBytes = Math.max(0, stats.total_bytes - stats.free_bytes);
  return history.map((point) => {
    const timestamp = point.epoch * 1000;
    return {
      label: new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestamp,
      cpuTemp: point.cpu_temperature_c,
      netRx: (point.network_rx_bytes_per_sec * 8) / 1_000_000,
      netTx: (point.network_tx_bytes_per_sec * 8) / 1_000_000,
      diskRead: point.disk_read_bytes_per_sec / 1024 ** 2,
      diskWrite: point.disk_write_bytes_per_sec / 1024 ** 2,
      cpuUtil: point.cpu_percent,
      load1: point.load_1m,
      load5: point.load_5m,
      load15: point.load_15m,
      memUsedGB: point.memory_used_bytes / 1024 ** 3,
      memAvailGB: point.memory_available_bytes / 1024 ** 3,
      fsUsedTB: usedBytes / 1024 ** 4,
      fsAvailTB: stats.free_bytes / 1024 ** 4,
    };
  });
}

function rangeHours(range: TimeRange): number {
  return Number.parseInt(range, 10);
}

async function appendArtwork(form: FormData, artworkUrl: string | undefined) {
  if (!artworkUrl) return;
  if (artworkUrl.startsWith('data:')) {
    const match = artworkUrl.match(/^data:([^;,]+);base64,(.+)$/);
    if (!match) {
      throw new ApiResponseError('Artwork data is not a valid base64 image.', 0, 'ERR_BAD_ARTWORK', 'Artwork data is not a valid base64 image.');
    }
    const bytes = Uint8Array.from(atob(match[2]), (char) => char.charCodeAt(0));
    form.append('artwork', new Blob([bytes], { type: match[1] }), 'artwork');
  } else if (artworkUrl.startsWith('blob:')) {
    try {
      const response = await fetch(artworkUrl);
      const blob = await response.blob();
      if (blob.size > 0) form.append('artwork', blob, 'artwork');
    } catch {
      // Skip local blob artwork if it was already revoked.
    }
  } else if (/^https?:\/\//i.test(artworkUrl)) {
    form.append('artwork_url', artworkUrl);
  }
}

const UPLOAD_CHUNK_SIZE = 4 * 1024 * 1024;
const UPLOAD_CHUNK_TIMEOUT_MS = 60_000;
const UPLOAD_COMPLETE_TIMEOUT_MS = 300_000;

async function uploadChunked(
  config: ConnectionConfig,
  file: File,
  folderId: string | null,
  onProgress: (percent: number, info?: ChunkedUploadProgress) => void,
  options: {
    driveUpload: boolean;
    uploadId?: string;
    signal?: AbortSignal;
    onUploadId?: (uploadId: string) => void;
    metadata?: UploadMetadata;
    checksum?: string;
    force?: boolean;
  }
): Promise<{ status: string; name: string; uploadId: string }> {
  const totalChunks = Math.max(1, Math.ceil(file.size / UPLOAD_CHUNK_SIZE));
  const startedAt = performance.now();
  let uploadId = options.uploadId;
  let offset = 0;

  onProgress(0, {
    percent: 0,
    bytesUploaded: 0,
    totalBytes: file.size,
    phase: 'preparing',
    chunkIndex: 0,
    totalChunks,
    speedBytesPerSec: 0,
  });

  if (uploadId) {
    const state = await nasFetch<{ received: number }>(config, `/api/uploads/${encodeURIComponent(uploadId)}`, {
      signal: options.signal,
      timeoutMs: 15_000,
    });
    offset = state.received;
  } else {
    const query = new URLSearchParams({ name: file.name, total: String(file.size) });
    if (folderId) query.set('folder_id', String(numericId(folderId, 'folder')));
    query.set('drive_upload', options.driveUpload ? 'true' : 'false');
    if (options.checksum) query.set('checksum', options.checksum);
    if (options.force) query.set('force', 'true');
    const session = await nasFetch<{ id: string; received: number }>(
      config,
      `/api/uploads?${query.toString()}`,
      { method: 'POST', signal: options.signal, timeoutMs: 15_000 }
    );
    uploadId = session.id;
    offset = session.received;
    options.onUploadId?.(uploadId);
  }

  const initialOffset = offset;
  let chunkIndex = Math.floor(offset / UPLOAD_CHUNK_SIZE);

  try {
    while (offset < file.size) {
      if (options.signal?.aborted) {
        throw new ApiResponseError('Upload was cancelled.', 0, 'ERR_CANCELLED', 'Upload was cancelled.');
      }
      chunkIndex += 1;
      const end = Math.min(file.size, offset + UPLOAD_CHUNK_SIZE);
      let chunkSent = false;

      for (let attempt = 0; attempt < 3 && !chunkSent; attempt++) {
        try {
          if (attempt > 0) {
            const state = await nasFetch<{ received: number }>(config, `/api/uploads/${encodeURIComponent(uploadId)}`, {
              signal: options.signal,
              timeoutMs: 15_000,
            });
            offset = state.received;
            if (offset >= end) {
              chunkSent = true;
              break;
            }
          }
          const sliceEnd = Math.min(file.size, offset + UPLOAD_CHUNK_SIZE);
          const form = new FormData();
          form.append('chunk', file.slice(offset, sliceEnd, file.name), file.name);
          const result = await nasFetch<{ received: number }>(
            config,
            `/api/uploads/${encodeURIComponent(uploadId)}?offset=${offset}`,
            { method: 'PATCH', body: form, signal: options.signal, timeoutMs: UPLOAD_CHUNK_TIMEOUT_MS }
          );
          offset = result.received;
          chunkSent = true;
        } catch (error) {
          if (options.signal?.aborted) {
            throw new ApiResponseError('Upload was cancelled.', 0, 'ERR_CANCELLED', 'Upload was cancelled.');
          }
          const isRetryable =
            error instanceof ApiResponseError
              ? error.status === 0 || error.status >= 500 || error.status === 429
              : true;
          if (!isRetryable || attempt === 2) {
            if (error instanceof ApiResponseError) {
              throw new ApiResponseError(
                `${error.message} (chunk ${chunkIndex}/${totalChunks})`,
                error.status,
                error.code,
                `${error.detail} (failed at chunk ${chunkIndex} of ${totalChunks})`
              );
            }
            throw error;
          }
          await new Promise((resolve) => window.setTimeout(resolve, 600 * (attempt + 1)));
        }
      }

      const elapsedSec = Math.max(0.05, (performance.now() - startedAt) / 1000);
      const speedBytesPerSec = Math.max(0, (offset - initialOffset) / elapsedSec);
      const percent = file.size > 0 ? Math.min(100, (offset / file.size) * 100) : 100;
      onProgress(percent, {
        percent,
        bytesUploaded: offset,
        totalBytes: file.size,
        phase: 'uploading',
        chunkIndex: Math.min(chunkIndex, totalChunks),
        totalChunks,
        speedBytesPerSec,
      });
    }

    onProgress(100, {
      percent: 100,
      bytesUploaded: file.size,
      totalBytes: file.size,
      phase: 'finalizing',
      chunkIndex: totalChunks,
      totalChunks,
      speedBytesPerSec: 0,
    });

    let completeBody: FormData | undefined;
    if (!options.driveUpload && options.metadata) {
      const metadata = options.metadata;
      const form = new FormData();
      const editedFields =
        metadata.edited_fields ??
        Object.keys(metadata).filter(
          (key) => !['artwork_url', 'external_id', 'metadata_provider', 'edited_fields'].includes(key)
        );
      form.append('metadata_confirmed', 'true');
      form.append('metadata_provider', metadata.metadata_provider?.trim() || 'manual');
      form.append('edited_fields', JSON.stringify(editedFields));
      for (const [key, value] of Object.entries(metadata)) {
        if (key !== 'artwork_url' && key !== 'edited_fields' && key !== 'metadata_provider' && typeof value === 'string') {
          form.append(key, value);
        }
      }
      await appendArtwork(form, metadata.artwork_url);
      if (options.force) form.append('force', 'true');
      completeBody = form;
    } else if (options.force) {
      const form = new FormData();
      form.append('force', 'true');
      completeBody = form;
    }

    const completed = await nasFetch<{ status: string; name: string }>(
      config,
      `/api/uploads/${encodeURIComponent(uploadId)}/complete?drive_upload=${options.driveUpload ? 'true' : 'false'}`,
      {
        method: 'POST',
        body: completeBody,
        signal: options.signal,
        timeoutMs: UPLOAD_COMPLETE_TIMEOUT_MS,
      }
    );
    return { ...completed, uploadId };
  } catch (error) {
    if (options.signal?.aborted && uploadId) {
      void nasFetch(config, `/api/uploads/${encodeURIComponent(uploadId)}`, { method: 'DELETE', timeoutMs: 5000 }).catch(
        () => {}
      );
    }
    throw error;
  }
}

async function getSystemData(config: ConnectionConfig, range: TimeRange) {
  const [snapshot, stats] = await Promise.all([
    nasFetch<MetricsResponse>(config, `/api/system/metrics?range_hours=${rangeHours(range)}`),
    nasFetch<StatsRecord>(config, '/api/stats'),
  ]);
  const current = snapshot.current;
  const hostName = new URL(config.serverUrl).hostname;
  const usedBytes = Math.max(0, stats.total_bytes - stats.free_bytes);
  const temperature = current?.cpu_temperature_c ?? null;
  const host: HostSnapshot = {
    status: 'online',
    hostname: hostName,
    osVersion: 'Unknown',
    ipAddress: hostName,
    cpuUtilization: current?.cpu_percent || 0,
    cpuCores: current?.cpu_cores || 0,
    cpuTempC: temperature,
    sensorAvailable: temperature !== null,
    memoryUsedBytes: current?.memory_used_bytes || 0,
    memoryTotalBytes: current?.memory_total_bytes || 0,
    storageUsedBytes: usedBytes,
    storageTotalBytes: stats.total_bytes,
    uptimeSeconds: current?.uptime_seconds || 0,
    activeStreams: 0,
    networkRxMbps: current ? (current.network_rx_bytes_per_sec * 8) / 1_000_000 : 0,
    networkTxMbps: current ? (current.network_tx_bytes_per_sec * 8) / 1_000_000 : 0,
    diskReadMBs: current ? current.disk_read_bytes_per_sec / 1024 ** 2 : 0,
    diskWriteMBs: current ? current.disk_write_bytes_per_sec / 1024 ** 2 : 0,
    loadAvg: current ? [current.load_1m, current.load_5m, current.load_15m] : [0, 0, 0],
  };
  return { host, metrics: metricsToPoints(snapshot.history, stats) };
}

function auditCategory(action: string): AuditLogEntry['category'] {
  if (action.startsWith('media.') || action.startsWith('folder.') || action.startsWith('trash.')) return 'drive';
  if (action.startsWith('playlist.')) return 'music';
  if (action.startsWith('database.')) return 'system';
  return 'system';
}

export const liveNasApi = {
  getSystemStatus: async (config: ConnectionConfig) => (await getSystemData(config, '6h')).host,
  getMetrics: async (config: ConnectionConfig, range: TimeRange) => (await getSystemData(config, range)).metrics,
  getSystemData,

  getAuditLog: async (config: ConnectionConfig): Promise<AuditLogEntry[]> => {
    const rows = await nasFetch<Array<{ id: number; action: string; subject: string; created_at: string }>>(
      config,
      '/api/audit?limit=50'
    );
    return rows.map((row) => ({
      id: String(row.id),
      timestamp: row.created_at,
      category: auditCategory(row.action),
      action: row.action,
      detail: row.subject,
      status: 'ok',
    }));
  },

  getDriveNodes: async (config: ConnectionConfig): Promise<DriveNode[]> => {
    const [media, folders, favorites] = await Promise.all([
      nasFetch<MediaRecord[]>(config, '/api/library'),
      nasFetch<FolderRecord[]>(config, '/api/folders'),
      nasFetch<MediaRecord[]>(config, '/api/favorites'),
    ]);
    const favoriteIds = new Set(favorites.map((row) => row.id));
    const foldersById = new Map(folders.map((folder) => [folder.id, folder]));
    const mediaKindsByFolder = new Map<number, Set<string>>();
    for (const row of media) {
      let folderId = row.folder_id;
      const visited = new Set<number>();
      while (folderId !== null && folderId !== undefined && !visited.has(folderId)) {
        visited.add(folderId);
        const kinds = mediaKindsByFolder.get(folderId) ?? new Set<string>();
        kinds.add(row.kind);
        mediaKindsByFolder.set(folderId, kinds);
        folderId = foldersById.get(folderId)?.parent_id ?? null;
      }
    }
    const driveFolders = folders.filter((folder) => {
      const kinds = mediaKindsByFolder.get(folder.id);
      if (kinds?.has('file')) return true;
      if (kinds && kinds.size > 0) return false;
      let parentId = folder.parent_id;
      const visited = new Set<number>();
      while (parentId !== null && !visited.has(parentId)) {
        visited.add(parentId);
        const parentKinds = mediaKindsByFolder.get(parentId);
        if (parentKinds?.has('music') || parentKinds?.has('movie')) return false;
        parentId = foldersById.get(parentId)?.parent_id ?? null;
      }
      return true;
    });
    return [
      ...driveFolders.map((folder) => mapFolder(folder)),
      ...media.filter((row) => row.kind === 'file').map((row) => mapMediaToDrive(config, row, favoriteIds)),
    ];
  },

  getTrashNodes: async (config: ConnectionConfig): Promise<DriveNode[]> => {
    const [trash, favorites] = await Promise.all([
      nasFetch<Array<MediaRecord | FolderRecord>>(config, '/api/trash'),
      nasFetch<MediaRecord[]>(config, '/api/favorites'),
    ]);
    const favoriteIds = new Set(favorites.map((row) => row.id));
    const driveTrash = trash.filter((row) =>
      ('type' in row && row.type === 'folder') || ('kind' in row && row.kind === 'file')
    );
    const trashedNodes = driveTrash.map((row) =>
      'type' in row && row.type === 'folder'
        ? mapFolder(row as FolderRecord, true)
        : mapMediaToDrive(config, row as MediaRecord, favoriteIds, true)
    );
    return trashedNodes;
  },

  createFolder: async (config: ConnectionConfig, parentId: string | null, name: string) => {
    const folder = await nasFetch<FolderRecord>(config, '/api/folders', {
      method: 'POST',
      body: { parent_id: parentId ? numericId(parentId, 'folder') : null, name },
    });
    return mapFolder(folder);
  },

  createUploadFolder: async (config: ConnectionConfig, parentId: string | null, name: string) => {
    const parentNumericId = parentId ? numericId(parentId, 'folder') : null;
    try {
      const folder = await nasFetch<FolderRecord>(config, '/api/folders', {
        method: 'POST',
        body: { parent_id: parentNumericId, name },
      });
      return mapFolder(folder);
    } catch (error) {
      if (!(error instanceof ApiResponseError) || error.status !== 409) throw error;
      const folders = await nasFetch<FolderRecord[]>(config, '/api/folders');
      const existing = folders.find((folder) => folder.parent_id === parentNumericId && folder.name === name);
      if (!existing) throw error;
      return mapFolder(existing);
    }
  },

  renameNode: (config: ConnectionConfig, id: string, name: string) => {
    if (id.startsWith('folder-')) {
      return nasFetch<FolderRecord>(config, `/api/folders/${numericId(id, 'folder')}`, {
        method: 'PATCH',
        body: { name },
      });
    }
    return nasFetch<MediaRecord>(config, `/api/media/${numericId(id)}`, {
      method: 'PATCH',
      body: { name },
    });
  },

  moveNodes: async (config: ConnectionConfig, ids: string[], targetFolderId: string | null) => {
    const folderId = targetFolderId ? numericId(targetFolderId, 'folder') : null;
    await Promise.all(
      ids.map((id) =>
        id.startsWith('folder-')
          ? nasFetch(config, `/api/folders/${numericId(id, 'folder')}`, {
              method: 'PATCH',
              body: { parent_id: folderId },
            })
          : nasFetch(config, `/api/media/${numericId(id)}`, {
              method: 'PATCH',
              body: { folder_id: folderId },
            })
      )
    );
  },

  trashNodes: async (config: ConnectionConfig, ids: string[]) => {
    await Promise.all(
      ids.map((id) =>
        id.startsWith('folder-')
          ? nasFetch(config, `/api/folders/${numericId(id, 'folder')}`, { method: 'DELETE' })
          : nasFetch(config, `/api/media/${numericId(id)}`, { method: 'DELETE' })
      )
    );
  },

  restoreNodes: (config: ConnectionConfig, ids: string[]) =>
    nasFetch(config, '/api/trash/restore', {
      method: 'POST',
      body: {
        items: ids.map((id) => ({
          id: numericId(id, id.startsWith('folder-') ? 'folder' : 'media'),
          type: id.startsWith('folder-') ? 'folder' : 'file',
        })),
      },
    }),

  permanentlyDeleteNodes: (config: ConnectionConfig, ids: string[]) =>
    nasFetch(config, '/api/trash/permanent', {
      method: 'POST',
      body: {
        items: ids.map((id) => ({
          id: numericId(id, id.startsWith('folder-') ? 'folder' : 'media'),
          type: id.startsWith('folder-') ? 'folder' : 'file',
        })),
      },
    }),

  emptyTrash: (config: ConnectionConfig) => nasFetch(config, '/api/trash', { method: 'DELETE' }),

  setFavorite: (config: ConnectionConfig, id: string, enabled: boolean) => {
    const mediaId = numericId(id, id.startsWith('media-') ? 'media' : 'media');
    return nasFetch(config, `/api/favorites/${mediaId}`, { method: enabled ? 'POST' : 'DELETE' });
  },

  getMusicTracks: async (config: ConnectionConfig): Promise<MusicTrack[]> => {
    const [rows, favorites] = await Promise.all([
      nasFetch<MediaRecord[]>(config, '/api/library?kind=music'),
      nasFetch<MediaRecord[]>(config, '/api/favorites'),
    ]);
    const favoriteIds = new Set(favorites.map((row) => row.id));
    return rows.map((row) => mapMusicTrack(config, row, favoriteIds));
  },

  getPlaylists: async (config: ConnectionConfig): Promise<MusicPlaylist[]> => {
    const rows = await nasFetch<Array<{ id: number; name: string; created_at?: string }>>(config, '/api/playlists');
    return Promise.all(
      rows.map(async (row) => {
        const detail = await nasFetch<{ id: number; name: string; items: MediaRecord[] }>(
          config,
          `/api/playlists/${row.id}`
        );
        return {
          id: String(row.id),
          name: row.name,
          createdAt: row.created_at || '',
          trackIds: detail.items.map((item) => String(item.id)),
        };
      })
    );
  },

  createPlaylist: async (config: ConnectionConfig, name: string): Promise<MusicPlaylist> => {
    const row = await nasFetch<{ id: number; name: string }>(config, '/api/playlists', {
      method: 'POST',
      body: { name },
    });
    return { id: String(row.id), name: row.name, createdAt: new Date().toISOString(), trackIds: [] };
  },

  renamePlaylist: (config: ConnectionConfig, id: string, name: string) =>
    nasFetch(config, `/api/playlists/${numericId(id, 'playlist')}`, { method: 'PATCH', body: { name } }),

  deletePlaylist: (config: ConnectionConfig, id: string) =>
    nasFetch(config, `/api/playlists/${numericId(id, 'playlist')}`, { method: 'DELETE' }),

  setPlaylistItems: (config: ConnectionConfig, id: string, trackIds: string[]) =>
    nasFetch(config, `/api/playlists/${numericId(id, 'playlist')}/items`, {
      method: 'PUT',
      body: { media_ids: trackIds.map((trackId) => numericId(trackId)) },
    }),

  getMovies: async (config: ConnectionConfig): Promise<MovieItem[]> => {
    const [movies, shows, favorites] = await Promise.all([
      nasFetch<MediaRecord[]>(config, '/api/library?kind=movie'),
      nasFetch<MediaRecord[]>(config, '/api/library?kind=show'),
      nasFetch<MediaRecord[]>(config, '/api/favorites'),
    ]);
    const favoriteIds = new Set(favorites.map((row) => row.id));
    const records = [...movies, ...shows];
    const movieItems = records.map((row) => mapMovie(config, row, favoriteIds));
    let progressRows: Array<{ media_id: number; position: number }>;
    try {
      progressRows = await nasFetch<Array<{ media_id: number; position: number }>>(config, '/api/progress');
    } catch (error) {
      if (!(error instanceof ApiResponseError) || error.status !== 404) throw error;
      progressRows = [];
      for (let index = 0; index < records.length; index += 8) {
        const batch = await Promise.all(
          records.slice(index, index + 8).map(async (record) => ({
            media_id: record.id,
            ...(await nasFetch<{ position: number }>(config, `/api/progress/${record.id}`)),
          }))
        );
        progressRows.push(...batch);
      }
    }
    const progressById = new Map(progressRows.map((row) => [row.media_id, row.position]));
    return movieItems.map((movie, index) => {
      const watchedSeconds = progressById.get(records[index].id) || 0;
      return {
        ...movie,
        watchedSeconds,
        watched: movie.duration > 0 && watchedSeconds >= movie.duration * 0.94,
      };
    });
  },

  updateMedia: (config: ConnectionConfig, id: string, changes: Record<string, unknown>) =>
    nasFetch(config, `/api/media/${numericId(id)}`, { method: 'PATCH', body: changes }),

  deleteMedia: (config: ConnectionConfig, id: string) =>
    nasFetch(config, `/api/media/${numericId(id)}`, { method: 'DELETE' }),

  saveMovieProgress: (config: ConnectionConfig, id: string, position: number) =>
    nasFetch(config, `/api/progress/${numericId(id)}`, {
      method: 'PUT',
      body: { position },
    }),

  getMovieProgress: (config: ConnectionConfig, id: string) =>
    nasFetch<{ position: number }>(config, `/api/progress/${numericId(id)}`),

  lookupMetadata: (
    config: ConnectionConfig,
    fileName: string,
    kind: 'music' | 'movie',
    extra?: { title?: string; artist?: string; size?: number; checksum?: string }
  ) => {
    const query = new URLSearchParams({ filename: fileName, kind });
    if (extra?.title) query.set('title', extra.title);
    if (extra?.artist) query.set('artist', extra.artist);
    if (extra?.size !== undefined) query.set('size', String(extra.size));
    if (extra?.checksum) query.set('checksum', extra.checksum);
    return nasFetch<Record<string, unknown>>(config, `/api/metadata/lookup?${query.toString()}`, {
      timeoutMs: 12000,
    });
  },

  checkDuplicate: (
    config: ConnectionConfig,
    payload: {
      kind: 'music' | 'movie' | 'file';
      filename?: string;
      size?: number;
      checksum?: string;
      title?: string;
      artist?: string;
      album?: string;
      external_id?: string;
      release_date?: string;
    }
  ) =>
    nasFetch<DuplicateCheckResult>(config, '/api/uploads/check-duplicate', {
      method: 'POST',
      body: payload,
      timeoutMs: 8000,
    }),

  uploadFile: (
    config: ConnectionConfig,
    file: File,
    folderId: string | null,
    onProgress: (percent: number, info?: ChunkedUploadProgress) => void,
    options: {
      uploadId?: string;
      signal?: AbortSignal;
      onUploadId?: (uploadId: string) => void;
    } = {}
  ): Promise<{ status: string; name: string; uploadId: string }> =>
    uploadChunked(config, file, folderId, onProgress, {
      driveUpload: true,
      uploadId: options.uploadId,
      signal: options.signal,
      onUploadId: options.onUploadId,
    }),

  uploadMedia: (
    config: ConnectionConfig,
    file: File,
    metadata: UploadMetadata,
    onProgress: (percent: number, info?: ChunkedUploadProgress) => void,
    options: {
      folderId?: string | null;
      signal?: AbortSignal;
      checksum?: string;
      force?: boolean;
    } = {}
  ): Promise<{ status: string; name: string; uploadId: string }> =>
    uploadChunked(config, file, options.folderId ?? null, onProgress, {
      driveUpload: false,
      metadata,
      signal: options.signal,
      checksum: options.checksum,
      force: options.force,
    }),

  cancelUpload: (config: ConnectionConfig, uploadId: string) =>
    nasFetch(config, `/api/uploads/${encodeURIComponent(uploadId)}`, { method: 'DELETE' }),
};
