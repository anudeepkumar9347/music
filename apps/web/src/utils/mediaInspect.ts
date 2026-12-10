// Native browser media metadata extraction:
// 1. Real ID3v2 binary parser (Title, Artist, Album, Genre, Year, Embedded APIC Cover Art) + HTML5 Audio duration
// 2. Real HTML5 Video thumbnail frame capture + duration & resolution
// 3. SRT & WebVTT subtitle parser for Cinema Player

export interface ExtractedAudioMetadata {
  title?: string;
  artist?: string;
  album?: string;
  genre?: string;
  releaseDate?: string;
  artworkUrl?: string;
  duration?: number;
}

export interface ExtractedVideoMetadata {
  thumbnailUrl?: string;
  duration?: number;
  dimensions?: string;
}

export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
}

function decodeId3Text(bytes: Uint8Array, encoding: number): string {
  try {
    if (encoding === 1 || encoding === 2) {
      const decoder = new TextDecoder(encoding === 1 ? 'utf-16' : 'utf-16be');
      return decoder.decode(bytes).replace(/\0/g, '').trim();
    }
    if (encoding === 3) {
      return new TextDecoder('utf-8').decode(bytes).replace(/\0/g, '').trim();
    }
    return new TextDecoder('iso-8859-1').decode(bytes).replace(/\0/g, '').trim();
  } catch {
    return '';
  }
}

async function parseId3v2(file: File): Promise<Partial<ExtractedAudioMetadata>> {
  const result: Partial<ExtractedAudioMetadata> = {};
  try {
    const headerBuf = await file.slice(0, 10).arrayBuffer();
    const header = new Uint8Array(headerBuf);
    if (header[0] !== 0x49 || header[1] !== 0x44 || header[2] !== 0x33) {
      return result; // Not ID3v2
    }
    const versionMajor = header[3];
    const tagSize =
      ((header[6] & 0x7f) << 21) |
      ((header[7] & 0x7f) << 14) |
      ((header[8] & 0x7f) << 7) |
      (header[9] & 0x7f);

    const readLimit = Math.min(tagSize + 10, 2 * 1024 * 1024);
    const fullBuf = await file.slice(0, readLimit).arrayBuffer();
    const data = new Uint8Array(fullBuf);
    let offset = 10;

    // Skip extended header if flag bit 6 is set
    if ((header[5] & 0x40) !== 0 && offset + 4 < data.length) {
      const extSize =
        versionMajor === 4
          ? ((data[offset] & 0x7f) << 21) |
            ((data[offset + 1] & 0x7f) << 14) |
            ((data[offset + 2] & 0x7f) << 7) |
            (data[offset + 3] & 0x7f)
          : (data[offset] << 24) | (data[offset + 1] << 16) | (data[offset + 2] << 8) | data[offset + 3];
      offset += extSize;
    }

    while (offset + 10 < data.length) {
      if (data[offset] === 0) break;
      const frameId = String.fromCharCode(data[offset], data[offset + 1], data[offset + 2], data[offset + 3]);
      const frameSize =
        versionMajor === 4
          ? ((data[offset + 4] & 0x7f) << 21) |
            ((data[offset + 5] & 0x7f) << 14) |
            ((data[offset + 6] & 0x7f) << 7) |
            (data[offset + 7] & 0x7f)
          : (data[offset + 4] << 24) | (data[offset + 5] << 16) | (data[offset + 6] << 8) | data[offset + 7];

      if (frameSize <= 0 || offset + 10 + frameSize > data.length) break;

      const payload = data.subarray(offset + 10, offset + 10 + frameSize);
      offset += 10 + frameSize;

      if (frameId === 'TIT2' && payload.length > 1) {
        result.title = decodeId3Text(payload.subarray(1), payload[0]);
      } else if (frameId === 'TPE1' && payload.length > 1) {
        result.artist = decodeId3Text(payload.subarray(1), payload[0]);
      } else if (frameId === 'TALB' && payload.length > 1) {
        result.album = decodeId3Text(payload.subarray(1), payload[0]);
      } else if (frameId === 'TCON' && payload.length > 1) {
        result.genre = decodeId3Text(payload.subarray(1), payload[0]).replace(/^\(\d+\)/, '').trim();
      } else if ((frameId === 'TYER' || frameId === 'TDRC') && payload.length > 1) {
        const yr = decodeId3Text(payload.subarray(1), payload[0]).slice(0, 10);
        if (/^\d{4}$/.test(yr)) result.releaseDate = `${yr}-01-01`;
        else if (/^\d{4}-\d{2}-\d{2}/.test(yr)) result.releaseDate = yr.slice(0, 10);
      } else if (frameId === 'APIC' && payload.length > 16 && !result.artworkUrl) {
        const encoding = payload[0];
        let ptr = 1;
        while (ptr < payload.length && payload[ptr] !== 0) ptr++;
        const mime = new TextDecoder('iso-8859-1').decode(payload.subarray(1, ptr)) || 'image/jpeg';
        ptr += 2; // null byte + picture type
        if (encoding === 1 || encoding === 2) {
          while (ptr + 1 < payload.length && !(payload[ptr] === 0 && payload[ptr + 1] === 0)) ptr += 2;
          ptr += 2;
        } else {
          while (ptr < payload.length && payload[ptr] !== 0) ptr++;
          ptr += 1;
        }
        if (ptr < payload.length) {
          const imgBytes = payload.subarray(ptr);
          const blob = new Blob([imgBytes], { type: mime });
          result.artworkUrl = URL.createObjectURL(blob);
        }
      }
    }
  } catch {
    // Graceful fallback when tag headers are absent or non-standard
  }
  return result;
}

export async function inspectAudioFile(file: File): Promise<ExtractedAudioMetadata> {
  const [id3, duration] = await Promise.all([
    parseId3v2(file),
    new Promise<number | undefined>((resolve) => {
      const url = URL.createObjectURL(file);
      const audio = new Audio();
      const cleanup = () => URL.revokeObjectURL(url);
      audio.preload = 'metadata';
      audio.onloadedmetadata = () => {
        const d = Number.isFinite(audio.duration) ? Math.round(audio.duration) : undefined;
        cleanup();
        resolve(d);
      };
      audio.onerror = () => {
        cleanup();
        resolve(undefined);
      };
      audio.src = url;
    }),
  ]);

  return { ...id3, duration };
}

export async function extractVideoThumbnail(file: File): Promise<ExtractedVideoMetadata> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    let done = false;
    const finish = (meta: ExtractedVideoMetadata) => {
      if (done) return;
      done = true;
      URL.revokeObjectURL(url);
      resolve(meta);
    };

    const timeout = window.setTimeout(() => finish({}), 4000);

    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) ? Math.round(video.duration) : undefined;
      const dimensions = video.videoWidth && video.videoHeight ? `${video.videoWidth} × ${video.videoHeight}` : undefined;
      try {
        video.currentTime = Math.min(1.5, Math.max(0.1, (video.duration || 2) * 0.1));
      } catch {
        window.clearTimeout(timeout);
        finish({ duration, dimensions });
      }
    };

    video.onseeked = () => {
      window.clearTimeout(timeout);
      try {
        const canvas = document.createElement('canvas');
        const targetW = 480;
        const ratio = video.videoWidth > 0 ? video.videoHeight / video.videoWidth : 9 / 16;
        canvas.width = targetW;
        canvas.height = Math.round(targetW * ratio);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const thumbnailUrl = canvas.toDataURL('image/jpeg', 0.82);
          finish({
            thumbnailUrl,
            duration: Number.isFinite(video.duration) ? Math.round(video.duration) : undefined,
            dimensions: video.videoWidth ? `${video.videoWidth} × ${video.videoHeight}` : undefined,
          });
          return;
        }
      } catch {
        // ignore canvas security errors
      }
      finish({
        duration: Number.isFinite(video.duration) ? Math.round(video.duration) : undefined,
        dimensions: video.videoWidth ? `${video.videoWidth} × ${video.videoHeight}` : undefined,
      });
    };

    video.onerror = () => {
      window.clearTimeout(timeout);
      finish({});
    };

    video.src = url;
  });
}

function parseTimestamp(ts: string): number {
  const clean = ts.trim().replace(',', '.');
  const parts = clean.split(':').map(Number);
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  return 0;
}

export function parseSubtitleText(raw: string): SubtitleCue[] {
  const normalized = raw.replace(/\r\n/g, '\n').replace(/^WEBVTT[^\n]*\n?/i, '').trim();
  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx === -1) continue;
    const [startStr, endPart] = lines[timeIdx].split('-->');
    if (!startStr || !endPart) continue;
    const endStr = endPart.trim().split(' ')[0];
    const text = lines
      .slice(timeIdx + 1)
      .join('\n')
      .replace(/<[^>]+>/g, '');
    if (text) {
      cues.push({
        start: parseTimestamp(startStr),
        end: parseTimestamp(endStr),
        text,
      });
    }
  }

  return cues;
}
