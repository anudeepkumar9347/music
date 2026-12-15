import React from 'react';
import { AlertCircle, LoaderCircle } from 'lucide-react';
import { MediaUploadProgress } from '../../types/nas';
import { formatBytes } from '../../utils/format';

interface MediaUploadStatusProps {
  uploading: boolean;
  progress: MediaUploadProgress | null;
  error: { code: string; message: string } | null;
  barColorClass?: string;
}

export function MediaUploadStatus({
  uploading,
  progress,
  error,
  barColorClass = 'bg-[#18181B] dark:bg-[#F4F4F5]',
}: MediaUploadStatusProps) {
  if (!uploading && !error) return null;

  return (
    <div className="space-y-2 border-t border-[#E4E4E7] bg-[#FAFAFA] px-5 py-3 text-xs dark:border-[#202026] dark:bg-[#08080A]">
      {uploading && (
        <div role="status" className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <LoaderCircle className="h-3.5 w-3.5 shrink-0 animate-spin text-[#18181B] dark:text-[#F4F4F5]" />
              <span className="truncate font-medium text-[#18181B] dark:text-[#F4F4F5]">
                {progress
                  ? `Uploading ${progress.fileIndex + 1} of ${progress.totalFiles}: ${progress.fileName}`
                  : 'Preparing upload…'}
              </span>
            </div>
            <span className="shrink-0 font-mono-tabular text-[11px] text-[#71717A] dark:text-[#A1A1AA]">
              {progress?.phase === 'finalizing'
                ? 'Finalizing & indexing on NAS…'
                : progress?.phase === 'preparing'
                  ? 'Creating upload session…'
                  : progress?.totalChunks
                    ? `Chunk ${progress.chunkIndex ?? 0}/${progress.totalChunks}`
                    : 'Uploading…'}
            </span>
          </div>

          <div
            className="h-2 w-full overflow-hidden rounded-full bg-[#E4E4E7] dark:bg-[#202026]"
            role="progressbar"
            aria-label="Upload progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.floor(progress?.percent ?? 0)}
          >
            <div
              className={`h-full rounded-full transition-all duration-200 ${barColorClass}`}
              style={{ width: `${Math.min(100, Math.max(0, progress?.percent ?? 0))}%` }}
            />
          </div>

          {progress && (
            <div className="flex items-center justify-between font-mono-tabular text-[11px] text-[#71717A] dark:text-[#A1A1AA]">
              <span>
                {formatBytes(progress.bytesUploaded)} / {formatBytes(progress.totalBytes)}
                {progress.speedBytesPerSec && progress.speedBytesPerSec > 0 && progress.phase === 'uploading'
                  ? ` · ${formatBytes(progress.speedBytesPerSec)}/s`
                  : ''}
              </span>
              <span>{Math.floor(progress.percent)}%</span>
            </div>
          )}
        </div>
      )}

      {error && !uploading && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-[#DC2626]/35 bg-[#FEE2E2]/80 px-3 py-2 text-[#991B1B] dark:border-[#DC2626]/40 dark:bg-[#220B0D] dark:text-[#FCA5A5]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626] dark:text-[#F87171]" />
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded bg-[#991B1B]/15 px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold text-[#991B1B] dark:bg-[#DC2626]/25 dark:text-[#FECACA]">
                {error.code}
              </span>
              <span className="font-semibold">Upload could not be completed</span>
            </div>
            <p className="break-words text-[11px] leading-relaxed">{error.message}</p>
          </div>
        </div>
      )}
    </div>
  );
}
