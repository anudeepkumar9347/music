declare const process: {
  env: { EXPO_PUBLIC_API_TOKEN?: string };
};

export type ApiConfig = { url: string };

export type Track = {
  id: string;
  title: string;
  artist: string;
  album: string;
  albumId?: string;
  duration: number;
  coverArt?: string;
  streamUrl?: string;
  genre?: string;
  language?: string;
  lyrics?: string;
  description?: string;
  track?: number;
  year?: number;
};

export type Album = {
  id: string;
  name: string;
  artist: string;
  coverArt?: string;
  year?: number;
  songCount?: number;
};

export type Playlist = {
  id: string;
  name: string;
  description?: string;
  coverArt?: string;
  updatedAt: string;
  tracks: Track[];
};

type NasMedia = {
  id: number | string;
  kind: string;
  name: string;
  title?: string | null;
  artist?: string | null;
  album?: string | null;
  duration?: number | string | null;
  artwork_url?: string | null;
  artwork_path?: string | null;
  genre?: string | null;
  language?: string | null;
  lyrics?: string | null;
  description?: string | null;
  release_date?: string | null;
  created_at?: string | null;
};

const TOKEN = process.env.EXPO_PUBLIC_API_TOKEN?.trim() || 'orbit-local-dev-token';

export class MusicApi {
  private readonly baseUrl: string;
  private libraryCache: Promise<NasMedia[]> | null = null;

  constructor(config: ApiConfig) {
    this.baseUrl = config.url.trim().replace(/\/+$/, '');
  }

  async request<T>(path: string, init?: RequestInit): Promise<T> {
    const headers = new Headers(init?.headers);
    headers.set('Accept', 'application/json');
    headers.set('Authorization', `Bearer ${TOKEN}`);
    const response = await fetch(`${this.baseUrl}${path}`, { ...init, headers });
    if (!response.ok) {
      let detail = '';
      try {
        const body = (await response.json()) as { detail?: string; error?: string };
        detail = body.detail ?? body.error ?? '';
      } catch {
        // Keep the status code for non-JSON errors.
      }
      throw new Error(detail || `NAS server returned ${response.status}`);
    }
    return (await response.json()) as T;
  }

  async ping(): Promise<void> {
    await this.request<{ status: string }>('/health');
  }

  clearCache(): void {
    this.libraryCache = null;
  }

  async allTracks(forceRefresh = false): Promise<Track[]> {
    if (forceRefresh) this.clearCache();
    const tracks = await this.loadMusicLibrary();
    return tracks.map(track => this.toTrack(track));
  }

  async albums(size = 40): Promise<Album[]> {
    const tracks = await this.loadMusicLibrary();
    const groups = new Map<string, Album>();
    for (const track of tracks) {
      const artist = track.artist || 'Unknown artist';
      const name = track.album || 'Unknown album';
      const id = this.albumKey(artist, name);
      const current = groups.get(id);
      if (current) {
        current.songCount = (current.songCount || 0) + 1;
        const cover = this.coverPath(track);
        if (!current.coverArt && cover) current.coverArt = this.protectedUrl(cover);
      } else {
        groups.set(id, {
          id,
          name,
          artist,
          coverArt: this.coverPath(track) ? this.protectedUrl(this.coverPath(track)!) : undefined,
          songCount: 1,
        });
      }
    }
    return [...groups.values()].slice(0, size);
  }

  async albumTracks(albumId: string): Promise<Track[]> {
    const tracks = await this.loadMusicLibrary();
    return tracks.filter(track => this.albumKey(track.artist || 'Unknown artist', track.album || 'Unknown album') === albumId).map(track => this.toTrack(track));
  }

  async search(query: string): Promise<Track[]> {
    if (!query.trim()) return [];
    const tracks = await this.request<NasMedia[]>(`/api/search?q=${encodeURIComponent(query)}`);
    return tracks.filter(track => track.kind === 'music').map(track => this.toTrack(track));
  }

  async favorites(): Promise<Track[]> {
    const tracks = await this.request<NasMedia[]>('/api/favorites');
    return tracks.filter(track => track.kind === 'music').map(track => this.toTrack(track));
  }

  async playlists(): Promise<Playlist[]> {
    const records = await this.request<Array<{ id: number | string; name: string }>>('/api/playlists');
    return Promise.all(records.map(record => this.playlist(String(record.id))));
  }

  async playlist(id: string): Promise<Playlist> {
    const record = await this.request<{ id: number | string; name: string; items: NasMedia[] }>(
      `/api/playlists/${encodeURIComponent(id)}`,
    );
    return {
      id: String(record.id),
      name: record.name,
      updatedAt: new Date().toLocaleDateString(),
      tracks: record.items.filter(track => track.kind === 'music').map(track => this.toTrack(track)),
    };
  }

  async createPlaylist(name: string): Promise<Playlist> {
    const record = await this.request<{ id: number | string; name: string }>('/api/playlists', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    return { id: String(record.id), name: record.name, updatedAt: new Date().toLocaleDateString(), tracks: [] };
  }

  async renamePlaylist(id: string, name: string): Promise<void> {
    await this.request(`/api/playlists/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
  }

  async deletePlaylist(id: string): Promise<void> {
    await this.request(`/api/playlists/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  async setPlaylistTracks(id: string, tracks: Track[]): Promise<void> {
    const mediaIds = tracks.map(track => {
      const mediaId = Number(track.id);
      if (!Number.isSafeInteger(mediaId) || mediaId <= 0) {
        throw new Error(`Track "${track.title}" does not have a valid NAS media ID.`);
      }
      return mediaId;
    });
    await this.request(`/api/playlists/${encodeURIComponent(id)}/items`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ media_ids: mediaIds }),
    });
  }

  async setFavorite(id: string, liked: boolean): Promise<void> {
    await this.request(`/api/favorites/${encodeURIComponent(id)}`, { method: liked ? 'POST' : 'DELETE' });
  }

  streamUrl(track: Track): string {
    return this.protectedUrl(`/api/media/${encodeURIComponent(track.id)}`);
  }

  coverUrl(coverArt: string): string {
    return this.protectedUrl(coverArt);
  }

  private toTrack(item: NasMedia): Track {
    const artist = item.artist || 'Unknown artist';
    const album = item.album || 'Unknown album';
    const fileName = item.name.replace(/\\/g, '/').split('/').pop() || item.name;
    const fallbackTitle = fileName.replace(/\.[^.]+$/, '');
    const metadataTitle = item.title?.trim();
    const titleLooksLikePath =
      metadataTitle &&
      (metadataTitle.toLowerCase().includes('siteuploads') ||
        /^https?:\/\//i.test(metadataTitle) ||
        /[\\/].+\.(?:aac|flac|m4a|mp3|ogg|opus|wav|webm|jpg|jpeg|png|webp)$/i.test(metadataTitle));
    return {
      id: String(item.id),
      title: titleLooksLikePath ? fallbackTitle : metadataTitle || fallbackTitle,
      artist,
      album,
      albumId: this.albumKey(artist, album),
      duration: Number(item.duration) || 0,
      coverArt: this.coverPath(item) ? this.protectedUrl(this.coverPath(item)!) : undefined,
      streamUrl: this.protectedUrl(`/api/media/${encodeURIComponent(item.id)}`),
      genre: item.genre || undefined,
      language: item.language || undefined,
      lyrics: item.lyrics || undefined,
      description: item.description || undefined,
      year: item.release_date ? Number(item.release_date.slice(0, 4)) || undefined : undefined,
    };
  }

  private albumKey(artist: string, album: string) {
    return encodeURIComponent(JSON.stringify([artist, album]));
  }

  private loadMusicLibrary() {
    if (!this.libraryCache) {
      this.libraryCache = this.request<NasMedia[]>('/api/library?kind=music').catch(error => {
        this.libraryCache = null;
        throw error;
      });
    }
    return this.libraryCache;
  }

  private coverPath(item: NasMedia) {
    return item.artwork_url || (item.artwork_path ? `/api/artwork/${encodeURIComponent(item.id)}` : undefined);
  }

  private protectedUrl(path: string) {
    const url = /^https?:\/\//i.test(path) ? path : `${this.baseUrl}${path.startsWith('/') ? '' : '/'}${path}`;
    return `${url}${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(TOKEN)}`;
  }
}
