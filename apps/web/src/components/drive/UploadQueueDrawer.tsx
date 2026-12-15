import React from 'react';
import { CheckCircle2, Pause, Play, RotateCw, UploadCloud, X, XCircle } from 'lucide-react';
import { useNas } from '../../context/NasContext';
import { formatBytes } from '../../utils/format';

export function UploadQueueDrawer() {
  const {
    uploadJobs,
    isUploadDrawerOpen,
    setUploadDrawerOpen,
    togglePauseUpload,
    retryUpload,
    cancelUpload,
    clearFinishedUploads,
  } = useNas();

  if (!isUploadDrawerOpen || uploadJobs.length === 0) return null;

  const activeCount = uploadJobs.filter((j) => j.status === 'uploading' || j.status === 'queued').length;
  const finishedCount = uploadJobs.filter(
    (j) => j.status === 'completed' || j.status === 'cancelled' || j.status === 'failed'
  ).length;

  return (
    <div className="fixed bottom-4 right-4 z-40 w-[380px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-[#E4E4E7] bg-white shadow-2xl dark:border-[#24242B] dark:bg-[#0D0D10]">
      <div className="flex items-center justify-between border-b border-[#E4E4E7] bg-[#F4F4F6] px-3.5 py-2.5 dark:border-[#1E1E24] dark:bg-[#08080A]">
        <div className="flex items-center gap-2">
          <UploadCloud className="h-4 w-4 text-[#007AFF] dark:text-[#0A84FF]" />
          <span className="font-display text-xs font-semibold text-[#09090B] dark:text-[#F4F4F5]">
            Upload Queue
          </span>
          <span className="font-mono-tabular text-[11px] text-[#71717A]">
            {activeCount > 0 ? `${activeCount} active` : `${uploadJobs.length} total`}
          </span>
        </div>
        <div className="flex items-center gap-1">
          {finishedCount > 0 && (
            <button
              type="button"
              onClick={clearFinishedUploads}
              className="rounded px-2 py-1 text-[11px] font-medium text-[#52525B] hover:bg-[#E4E4E7] dark:text-[#A1A1AA] dark:hover:bg-[#1C1C22]"
            >
              Clear finished
            </button>
          )}
          <button
            type="button"
            onClick={() => setUploadDrawerOpen(false)}
            aria-label="Hide upload queue"
            className="rounded p-1 text-[#71717A] hover:bg-[#E4E4E7] dark:hover:bg-[#1C1C22]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="max-h-72 divide-y divide-[#E4E4E7] overflow-y-auto dark:divide-[#1C1C22]">
        {uploadJobs.map((job) => (
          <div key={job.id} className="px-3.5 py-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium text-[#09090B] dark:text-[#F4F4F5]">{job.fileName}</p>
                <p className="truncate font-mono-tabular text-[11px] text-[#71717A]">
                  {job.relativePath !== job.fileName ? `${job.relativePath} · ` : ''}
                  {formatBytes(job.bytesUploaded)} / {formatBytes(job.size)}
                </p>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {(job.status === 'uploading' || job.status === 'queued' || job.status === 'paused') && (
                  <>
                    <button
                      type="button"
                      onClick={() => togglePauseUpload(job.id)}
                      title={job.status === 'paused' ? 'Resume transfer' : 'Pause transfer'}
                      className="rounded p-1 text-[#71717A] hover:bg-[#F3F3F5] hover:text-[#09090B] dark:hover:bg-[#1C1C22] dark:hover:text-[#F4F4F5]"
                    >
                      {job.status === 'paused' ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => cancelUpload(job.id)}
                      title="Cancel upload"
                      className="rounded p-1 text-[#71717A] hover:bg-[#FEE2E2] hover:text-[#DC2626] dark:hover:bg-[#DC2626]/20 dark:hover:text-[#F87171]"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}

                {(job.status === 'failed' || job.status === 'cancelled' || job.status === 'queued') && (
                  <button
                    type="button"
                    onClick={() => retryUpload(job.id)}
                    title="Retry upload"
                    className="rounded p-1 text-[#007AFF] hover:bg-[#007AFF]/10 dark:text-[#0A84FF]"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                  </button>
                )}

                {job.status === 'completed' && (
                  <CheckCircle2 className="h-4 w-4 text-[#16A34A] dark:text-[#4ADE80]" />
                )}
              </div>
            </div>

            <div className="mt-2 flex items-center gap-2">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#E4E4E7] dark:bg-[#1C1C22]">
                <div
                  className={`h-full rounded-full transition-all duration-200 ${
                    job.status === 'completed'
                      ? 'bg-[#16A34A]'
                      : job.status === 'failed' || job.status === 'cancelled'
                        ? 'bg-[#DC2626]'
                        : job.status === 'paused'
                          ? 'bg-[#71717A]'
                          : 'bg-[#007AFF] dark:bg-[#0A84FF]'
                  }`}
                  style={{ width: `${job.progress}%` }}
                />
              </div>
              <span className="w-16 text-right font-mono-tabular text-[10px] capitalize text-[#71717A]">
                {job.status === 'uploading' ? `${Math.floor(job.progress)}%` : job.status}
              </span>
            </div>
            {job.status === 'failed' && job.error && (
              <p className="mt-1.5 break-words rounded bg-[#FEE2E2]/80 px-2 py-1 text-[10px] text-[#991B1B] dark:bg-[#220B0D] dark:text-[#FCA5A5]">
                {job.error}
              </p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
