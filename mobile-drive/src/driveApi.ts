declare const process: {
  env: {
    EXPO_PUBLIC_API_URL?: string;
    EXPO_PUBLIC_API_TOKEN?: string;
  };
};

export type DriveMedia = {
  id: number;
  name: string;
  kind: 'music' | 'movie' | 'file';
  title?: string | null;
  artist?: string | null;
  album?: string | null;
  folder_id?: number | null;
  size: number;
  mime?: string | null;
  created_at?: string | null;
};

export type DriveFolder = {
  id: number;
  name: string;
  parent_id: number | null;
};

export type DriveStats = {
  items: number;
  bytes: number;
  free_bytes: number;
  total_bytes: number;
};

export type DriveTrashItem =
  | (DriveMedia & { type: 'file'; deleted_at: string })
  | (DriveFolder & { type: 'folder'; deleted_at: string });

export type DriveItemRef = { type: 'file' | 'folder'; id: number };

const API_URL = process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/+$/, '') || 'http://127.0.0.1:8000';
const API_TOKEN = process.env.EXPO_PUBLIC_API_TOKEN?.trim() || 'orbit-local-dev-token';

export class DriveApi {
  async request<T>(path: string, options: RequestInit = {}): Promise<T> {
    const headers = new Headers(options.headers);
    headers.set('Accept', 'application/json');
    headers.set('Authorization', `Bearer ${API_TOKEN}`);
    const response = await fetch(`${API_URL}${path}`, { ...options, headers });
    if (!response.ok) {
      let detail = '';
      try {
        const body = await response.json() as { detail?: string; error?: string };
        detail = body.detail || body.error || '';
      } catch {
        // Use the status when the server did not return JSON.
      }
      throw new Error(detail || `NAS server returned ${response.status}`);
    }
    if (response.status === 204) return undefined as T;
    return response.json() as Promise<T>;
  }

  library() { return this.request<DriveMedia[]>('/api/library?kind=file'); }
  folders() { return this.request<DriveFolder[]>('/api/folders'); }
  trash() { return this.request<DriveTrashItem[]>('/api/trash'); }
  async favorites() { return (await this.request<DriveMedia[]>('/api/favorites')).filter((item) => item.kind === 'file'); }
  stats() { return this.request<DriveStats>('/api/stats'); }
  async search(query: string) { return (await this.request<DriveMedia[]>(`/api/search?q=${encodeURIComponent(query)}`)).filter((item) => item.kind === 'file'); }
  streamUrl(item: DriveMedia) { return `${API_URL}/api/media/${item.id}?token=${encodeURIComponent(API_TOKEN)}`; }
  thumbnailUrl(item: DriveMedia) { return `${API_URL}/api/thumbnails/${item.id}?token=${encodeURIComponent(API_TOKEN)}`; }

  createFolder(name: string, parentId: number | null) {
    return this.request<DriveFolder>('/api/folders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, parent_id: parentId }),
    });
  }

  rename(target: DriveMedia | DriveFolder, name: string) {
    const path = 'kind' in target ? `/api/media/${target.id}` : `/api/folders/${target.id}`;
    return this.request(path, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
  }

  move(target: DriveMedia | DriveFolder, folderId: number | null) {
    const isFile = 'kind' in target;
    const path = isFile ? `/api/media/${target.id}` : `/api/folders/${target.id}`;
    const body = isFile ? { folder_id: folderId } : { parent_id: folderId };
    return this.request(path, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  remove(target: DriveMedia | DriveFolder) {
    const path = 'kind' in target ? `/api/media/${target.id}` : `/api/folders/${target.id}`;
    return this.request(path, { method: 'DELETE' });
  }

  restore(items: DriveItemRef[]) {
    return this.request<{ restored: number }>('/api/trash/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items }),
    });
  }

  permanentlyDelete(items: DriveItemRef[]) {
    return this.request<{ files: number; folders: number }>('/api/trash/permanent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items }),
    });
  }

  emptyTrash() { return this.request<{ files: number; folders: number }>('/api/trash', { method: 'DELETE' }); }

  downloadFolderUrl(folderId: number) {
    return `${API_URL}/api/folders/${folderId}/download?token=${encodeURIComponent(API_TOKEN)}`;
  }

  setFavorite(item: DriveMedia, favorite: boolean) {
    return this.request(`/api/favorites/${item.id}`, { method: favorite ? 'POST' : 'DELETE' });
  }

  upload(form: FormData, folderId: number | null) {
    const query = folderId == null ? '' : `?folder_id=${folderId}`;
    return this.request<{ status: string; name: string }>(`/api/upload${query}`, { method: 'POST', body: form });
  }

  createUploadSession(name: string, total: number, folderId: number | null) {
    const params = new URLSearchParams({ name, total: String(total) });
    if (folderId != null) params.set('folder_id', String(folderId));
    params.set('drive_upload', 'true');
    return this.request<{ id: string; received: number; total: number }>(`/api/uploads?${params}`, { method: 'POST' });
  }

  uploadStatus(uploadId: string) {
    return this.request<{ id: string; name: string; total: number; received: number }>(`/api/uploads/${encodeURIComponent(uploadId)}`);
  }

  appendUploadChunk(uploadId: string, offset: number, chunk: Blob) {
    const form = new FormData();
    form.append('chunk', chunk, 'chunk.bin');
    return this.request<{ id: string; received: number; total: number; complete: boolean }>(
      `/api/uploads/${encodeURIComponent(uploadId)}?offset=${offset}`,
      { method: 'PATCH', body: form },
    );
  }

  completeUpload(uploadId: string) {
    return this.request<{ status: string; name: string }>(`/api/uploads/${encodeURIComponent(uploadId)}/complete?drive_upload=true`, { method: 'POST' });
  }

  cancelUpload(uploadId: string) {
    return this.request<{ status: string }>(`/api/uploads/${encodeURIComponent(uploadId)}`, { method: 'DELETE' });
  }
}

export const driveApi = new DriveApi();

export function mediaCategory(item: DriveMedia): string {
  return item.kind === 'music' ? 'Audio' : item.kind === 'movie' ? 'Video' : 'File';
}

export function formatDriveBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const amount = bytes / 1024 ** index;
  return `${amount >= 100 || index === 0 ? amount.toFixed(0) : amount.toFixed(1)} ${units[index]}`;
}
