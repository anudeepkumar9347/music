import type { Track } from './musicApi';

export type LanguageMix = {
  language: string;
  tracks: Track[];
  coverArt?: string;
};

export type ListenNowMixes = {
  quickPicks: Track[];
  forgottenFavorites: Track[];
  languageMixes: LanguageMix[];
};

export type LrcLine = {
  timeSec: number;
  text: string;
};

export function parseLrcLyrics(raw?: string): LrcLine[] {
  if (!raw || !raw.trim()) return [];
  const lines = raw.split(/\r?\n/);
  const parsed: LrcLine[] = [];
  const tagPattern = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;

  for (const line of lines) {
    tagPattern.lastIndex = 0;
    const timestamps: number[] = [];
    let match: RegExpExecArray | null;
    while ((match = tagPattern.exec(line)) !== null) {
      const mins = Number(match[1]);
      const secs = Number(match[2]);
      const fracRaw = match[3] ?? '0';
      const frac = Number(fracRaw.padEnd(3, '0')) / 1000;
      timestamps.push(mins * 60 + secs + frac);
    }
    const text = line.replace(tagPattern, '').trim();
    if (timestamps.length === 0 || !text) continue;
    for (const timeSec of timestamps) {
      parsed.push({ timeSec, text });
    }
  }

  return parsed.sort((a, b) => a.timeSec - b.timeSec);
}

export function splitTags(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(/[,;/|]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export function getDistinctLanguages(tracks: Track[]): string[] {
  const counts = new Map<string, number>();
  for (const track of tracks) {
    for (const lang of splitTags(track.language)) {
      counts.set(lang, (counts.get(lang) ?? 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([lang]) => lang);
}

export function getDistinctGenres(tracks: Track[]): string[] {
  const counts = new Map<string, number>();
  for (const track of tracks) {
    for (const genre of splitTags(track.genre)) {
      counts.set(genre, (counts.get(genre) ?? 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([genre]) => genre);
}

export function trackMatchesFilters(track: Track, language: string, genre: string): boolean {
  if (language !== 'All') {
    const langs = splitTags(track.language).map((item) => item.toLowerCase());
    if (!langs.includes(language.toLowerCase())) return false;
  }
  if (genre !== 'All') {
    const genres = splitTags(track.genre).map((item) => item.toLowerCase());
    if (!genres.includes(genre.toLowerCase())) return false;
  }
  return true;
}

export function shuffleArray<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function shuffleRemainingQueue(queue: Track[], currentTrackId?: string | null): Track[] {
  if (queue.length <= 1) return [...queue];
  const current = currentTrackId ? queue.find((t) => t.id === currentTrackId) : undefined;
  if (!current) return shuffleArray(queue);
  const rest = queue.filter((t) => t.id !== current.id);
  return [current, ...shuffleArray(rest)];
}

function buildListeningProfile(recentTracks: Track[], favoriteIds: Set<string>) {
  const artistAffinity = new Map<string, number>();
  const genreAffinity = new Map<string, number>();
  const langAffinity = new Map<string, number>();
  const recentIds = new Set<string>();
  const topWeights = [14, 11, 9];

  recentTracks.forEach((track, idx) => {
    if (idx < 6) recentIds.add(track.id);
    // Emphasize the most recent 3 plays so queue drift follows current mood quickly.
    const weight = idx < topWeights.length ? topWeights[idx] : Math.max(1, 8 - idx);
    const artist = track.artist.trim().toLowerCase();
    if (artist && artist !== 'unknown artist') {
      artistAffinity.set(artist, (artistAffinity.get(artist) ?? 0) + weight);
    }
    for (const genre of splitTags(track.genre)) {
      const key = genre.toLowerCase();
      genreAffinity.set(key, (genreAffinity.get(key) ?? 0) + weight);
    }
    for (const lang of splitTags(track.language)) {
      const key = lang.toLowerCase();
      langAffinity.set(key, (langAffinity.get(key) ?? 0) + weight);
    }
  });

  return { artistAffinity, genreAffinity, langAffinity, recentIds, favoriteIds };
}

export function scoreSimilarity(
  candidate: Track,
  anchor: Track | null,
  recentTracks: Track[],
  favoriteIds: Set<string>,
  skippedIds: Set<string> = new Set()
): number {
  const profile = buildListeningProfile(recentTracks, favoriteIds);
  let score = 0;

  if (anchor) {
    const candArtist = candidate.artist.trim().toLowerCase();
    const anchorArtist = anchor.artist.trim().toLowerCase();
    if (candArtist && candArtist !== 'unknown artist' && candArtist === anchorArtist) {
      score += 45;
    }
    if (candidate.album && anchor.album && candidate.album !== 'Unknown album' && candidate.album === anchor.album) {
      score += 18;
    }
    const anchorLangs = new Set(splitTags(anchor.language).map((l) => l.toLowerCase()));
    for (const lang of splitTags(candidate.language)) {
      if (anchorLangs.has(lang.toLowerCase())) score += 30;
    }
    const anchorGenres = new Set(splitTags(anchor.genre).map((g) => g.toLowerCase()));
    for (const genre of splitTags(candidate.genre)) {
      if (anchorGenres.has(genre.toLowerCase())) score += 25;
    }
    if (typeof anchor.year === 'number' && typeof candidate.year === 'number' && anchor.year > 1900 && candidate.year > 1900) {
      const diff = Math.abs(anchor.year - candidate.year);
      if (diff <= 4) score += 10;
      else if (diff <= 8) score += 5;
    }
  }

  const candArtistKey = candidate.artist.trim().toLowerCase();
  if (candArtistKey) score += Math.min(24, (profile.artistAffinity.get(candArtistKey) ?? 0) * 2);

  for (const genre of splitTags(candidate.genre)) {
    score += Math.min(18, (profile.genreAffinity.get(genre.toLowerCase()) ?? 0) * 1.5);
  }
  for (const lang of splitTags(candidate.language)) {
    score += Math.min(20, (profile.langAffinity.get(lang.toLowerCase()) ?? 0) * 1.5);
  }

  if (profile.favoriteIds.has(candidate.id)) score += 10;
  if (profile.recentIds.has(candidate.id)) score -= 35;
  if (skippedIds.has(candidate.id)) score -= 20;

  // Small jitter keeps repeated refreshes & smart queues varied rather than rigid.
  return score + Math.random() * 8;
}

export function buildSmartQueue(
  seed: Track,
  allTracks: Track[],
  recentTracks: Track[],
  favoriteIds: Set<string>,
  limit = 18,
  skippedIds: Set<string> = new Set()
): Track[] {
  const candidates = allTracks
    .filter((track) => track.id !== seed.id)
    .map((track) => ({
      track,
      score: scoreSimilarity(track, seed, recentTracks, favoriteIds, skippedIds),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(0, limit - 1))
    .map((entry) => entry.track);

  return [seed, ...candidates];
}

export function getSuggestedNextTracks(
  anchor: Track | null,
  allTracks: Track[],
  currentQueue: Track[],
  recentTracks: Track[],
  favoriteIds: Set<string>,
  limit = 8,
  skippedIds: Set<string> = new Set()
): Track[] {
  const inQueue = new Set(currentQueue.map((t) => t.id));
  if (anchor) inQueue.add(anchor.id);

  let pool = allTracks.filter((track) => !inQueue.has(track.id));
  if (pool.length === 0) {
    pool = allTracks.filter((track) => !anchor || track.id !== anchor.id);
  }

  return pool
    .map((track) => ({
      track,
      score: scoreSimilarity(track, anchor, recentTracks, favoriteIds, skippedIds),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.track);
}

export function buildListenNowMixes(
  allTracks: Track[],
  recentTracks: Track[],
  favoriteTracks: Track[],
  skippedIds: Set<string> = new Set()
): ListenNowMixes {
  const favoriteIds = new Set(favoriteTracks.map((t) => t.id));
  const anchor = recentTracks[0] ?? favoriteTracks[0] ?? null;

  const quickPicks = [...allTracks]
    .map((track) => ({
      track,
      score: scoreSimilarity(track, anchor, recentTracks, favoriteIds, skippedIds),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 12)
    .map((entry) => entry.track);

  const recentSet = new Set(recentTracks.slice(0, 10).map((t) => t.id));
  const unplayedFavs = favoriteTracks.filter((t) => !recentSet.has(t.id));
  const forgottenFavorites = (unplayedFavs.length > 0 ? unplayedFavs : favoriteTracks).slice(0, 12);

  const byLang = new Map<string, Track[]>();
  for (const track of allTracks) {
    for (const lang of splitTags(track.language)) {
      const list = byLang.get(lang) ?? [];
      list.push(track);
      byLang.set(lang, list);
    }
  }
  const languageMixes: LanguageMix[] = Array.from(byLang.entries())
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .slice(0, 10)
    .map(([language, langTracks]) => ({
      language,
      tracks: langTracks,
      coverArt: langTracks.find((t) => Boolean(t.coverArt))?.coverArt,
    }));

  return { quickPicks, forgottenFavorites, languageMixes };
}

export function formatTrackDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const total = Math.round(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatTotalDuration(tracks: Track[]): string {
  const totalSeconds = tracks.reduce((sum, track) => sum + (Number.isFinite(track.duration) && track.duration > 0 ? track.duration : 0), 0);
  if (totalSeconds <= 0) return `${tracks.length} song${tracks.length !== 1 ? 's' : ''}`;
  const totalMinutes = Math.max(1, Math.round(totalSeconds / 60));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) {
    return minutes > 0 ? `${hours} hr ${minutes} min` : `${hours} hr`;
  }
  return `${totalMinutes} min`;
}
