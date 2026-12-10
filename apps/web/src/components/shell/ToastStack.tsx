import React from 'react';
import { AlertCircle, CheckCircle2, Info, RotateCcw, X } from 'lucide-react';
import { useNas } from '../../context/NasContext';

export function ToastStack() {
  const { toasts, dismissToast } = useNas();
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-20 left-1/2 z-50 flex w-full max-w-md -translate-x-1/2 flex-col gap-2 px-4"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className="pointer-events-auto flex items-center justify-between gap-3 rounded-xl border border-[#E4E4E7] bg-white px-4 py-2.5 text-xs shadow-2xl dark:border-[#24242C] dark:bg-[#0D0D10]"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            {toast.tone === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#16A34A]" />
            ) : toast.tone === 'error' || toast.tone === 'warning' ? (
              <AlertCircle
                className={`h-4 w-4 shrink-0 ${toast.tone === 'error' ? 'text-[#DC2626]' : 'text-[#F97316]'}`}
              />
            ) : (
              <Info className="h-4 w-4 shrink-0 text-[#007AFF] dark:text-[#0A84FF]" />
            )}
            <div className="min-w-0">
              <p className="truncate font-medium text-[#18181B] dark:text-[#F4F4F5]">{toast.title}</p>
              {toast.description && (
                <p className="truncate text-[11px] text-[#71717A] dark:text-[#A1A1AA]">{toast.description}</p>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {toast.onUndo && (
              <button
                type="button"
                onClick={() => {
                  toast.onUndo?.();
                  dismissToast(toast.id);
                }}
                className="inline-flex items-center gap-1 rounded-md bg-[#18181B] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#27272A] dark:bg-[#F4F4F5] dark:text-black dark:hover:bg-[#E4E4E7]"
              >
                <RotateCcw className="h-3 w-3" />
                {toast.undoLabel || 'Undo'}
              </button>
            )}
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Dismiss notification"
              className="rounded p-1 text-[#71717A] hover:bg-[#F4F4F5] dark:hover:bg-[#18181E]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
