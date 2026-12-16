import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import type { Track } from './musicApi';

const OFFLINE_STORAGE_KEY = 'sonora.offline.tracks';

export type OfflineTrackEntry = {
  trackId: string;
  localUri: string;
  sizeBytes: number;
  downloadedAt: string;
};

export function isOfflineSupported(): boolean {
  return Platform.OS !== 'web';
}

function getOfflineDir(): Directory {
  const dir = new Directory(Paths.document, 'sonora-offline');
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

export async function loadOfflineManifest(): Promise<Record<string, OfflineTrackEntry>> {
  if (!isOfflineSupported()) return {};
  try {
    const raw = await AsyncStorage.getItem(OFFLINE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, OfflineTrackEntry>;
    const verified: Record<string, OfflineTrackEntry> = {};
    for (const [id, entry] of Object.entries(parsed)) {
      if (!entry?.localUri) continue;
      try {
        const file = new File(entry.localUri);
        if (file.exists) {
          verified[id] = entry;
        }
      } catch {
        // Ignore stale entries
      }
    }
    return verified;
  } catch {
    return {};
  }
}

async function saveOfflineManifest(manifest: Record<string, OfflineTrackEntry>): Promise<void> {
  await AsyncStorage.setItem(OFFLINE_STORAGE_KEY, JSON.stringify(manifest));
}

export async function downloadTrackForOffline(
  track: Track,
  streamUrl: string,
  currentManifest: Record<string, OfflineTrackEntry>
): Promise<Record<string, OfflineTrackEntry>> {
  if (!isOfflineSupported()) {
    throw new Error('Offline downloads are only supported on iOS and Android.');
  }
  const dir = getOfflineDir();
  const safeId = track.id.replace(/[^a-zA-Z0-9_-]/g, '_');
  const destination = new File(dir, `track-${safeId}.audio`);
  const downloaded = await File.downloadFileAsync(streamUrl, destination, { idempotent: true });
  const sizeBytes = downloaded.size || 0;
  const next: Record<string, OfflineTrackEntry> = {
    ...currentManifest,
    [track.id]: {
      trackId: track.id,
      localUri: downloaded.uri,
      sizeBytes,
      downloadedAt: new Date().toISOString(),
    },
  };
  await saveOfflineManifest(next);
  return next;
}

export async function removeOfflineTrack(
  trackId: string,
  currentManifest: Record<string, OfflineTrackEntry>
): Promise<Record<string, OfflineTrackEntry>> {
  const entry = currentManifest[trackId];
  if (entry?.localUri && isOfflineSupported()) {
    try {
      const file = new File(entry.localUri);
      if (file.exists) file.delete();
    } catch {}
  }
  const next = { ...currentManifest };
  delete next[trackId];
  await saveOfflineManifest(next);
  return next;
}

export async function clearOfflineCache(): Promise<Record<string, OfflineTrackEntry>> {
  if (isOfflineSupported()) {
    try {
      const dir = new Directory(Paths.document, 'sonora-offline');
      if (dir.exists) dir.delete();
    } catch {}
  }
  await AsyncStorage.removeItem(OFFLINE_STORAGE_KEY);
  return {};
}

export function formatOfflineBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${Math.max(0.1, bytes / (1024 * 1024)).toFixed(1)} MB`;
}
