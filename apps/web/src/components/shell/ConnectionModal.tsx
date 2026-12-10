import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Eye, EyeOff, Moon, Server, Sun, X } from 'lucide-react';
import { useNas } from '../../context/NasContext';
import { validateServerUrl } from '../../utils/format';

export function ConnectionModal() {
  const {
    connection,
    isConnectionModalOpen,
    setConnectionModalOpen,
    saveConnection,
    theme,
    setTheme,
  } = useNas();

  const [serverUrl, setServerUrl] = useState(connection.serverUrl);
  const [accessToken, setAccessToken] = useState(connection.accessToken);
  const [showToken, setShowToken] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (isConnectionModalOpen) {
      setServerUrl(connection.serverUrl);
      setAccessToken(connection.accessToken);
      setError(null);
    }
  }, [isConnectionModalOpen, connection]);

  if (!isConnectionModalOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const check = validateServerUrl(serverUrl);
    if (!check.valid) {
      setError(check.error || 'Invalid server URL.');
      return;
    }
    if (!accessToken.trim()) {
      setError('Access token cannot be empty when connecting to a live NAS server.');
      return;
    }

    setSubmitting(true);
    const result = await saveConnection({ serverUrl, accessToken });
    setSubmitting(false);

    if (!result.ok) {
      setError(result.error || 'Unable to save connection settings.');
      return;
    }
    setConnectionModalOpen(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      onClick={() => setConnectionModalOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-label="NAS Connection and Preferences"
    >
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-md overflow-hidden rounded-2xl border border-[#E4E4E7] bg-white shadow-2xl dark:border-[#202026] dark:bg-[#0D0D10]"
      >
        <div className="flex items-center justify-between border-b border-[#E4E4E7] bg-[#FAFAFA] px-5 py-3.5 dark:border-[#202026] dark:bg-[#08080A]">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-[#18181B] dark:text-[#F4F4F5]" />
            <h2 className="font-display text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
              Connection &amp; Preferences
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setConnectionModalOpen(false)}
            aria-label="Close preferences"
            className="rounded p-1 text-[#71717A] hover:bg-[#EAEAEA] dark:hover:bg-[#141418]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5 p-5 text-xs">
          <div className="space-y-3">
            <p className="text-[11px] text-[#71717A] dark:text-[#A1A1AA]">
              Connect to your NAS API. The current website address uses its existing API proxy.
            </p>
            <label className="block">
              <span className="mb-1 block font-medium text-[#52525B] dark:text-[#A1A1AA]">
                NAS API Server Address
              </span>
              <input
                type="url"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                placeholder="https://nas.local:8443"
                className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-2 font-mono-tabular text-xs text-[#18181B] outline-none focus:border-[#18181B] focus:bg-white disabled:cursor-not-allowed dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5] dark:focus:border-[#F4F4F5]"
              />
            </label>

            <label className="block">
              <span className="mb-1 block font-medium text-[#52525B] dark:text-[#A1A1AA]">
                Access Token (Stored in Browser)
              </span>
              <div className="relative">
                <input
                  type={showToken ? 'text' : 'password'}
                  value={accessToken}
                  onChange={(e) => setAccessToken(e.target.value)}
                  placeholder="Enter your NAS Bearer access token"
                  className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] py-2 pl-3 pr-9 font-mono-tabular text-xs text-[#18181B] outline-none focus:border-[#18181B] focus:bg-white disabled:cursor-not-allowed dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5] dark:focus:border-[#F4F4F5]"
                />
                <button
                  type="button"
                  onClick={() => setShowToken((s) => !s)}
                  aria-label={showToken ? 'Hide access token' : 'Show access token'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#71717A] hover:text-[#18181B] dark:hover:text-[#F4F4F5]"
                >
                  {showToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              </div>
            </label>
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-[#DC2626]/30 bg-[#FEE2E2]/70 p-2.5 text-[#B91C1C] dark:border-[#DC2626]/40 dark:bg-[#DC2626]/15 dark:text-[#FCA5A5]">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="border-t border-[#E4E4E7] pt-4 dark:border-[#202026]">
            <p className="mb-2 font-display text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">Appearance</p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setTheme('light')}
                className={`flex items-center justify-center gap-2 rounded-lg border py-2 text-xs font-medium transition-colors ${
                  theme === 'light'
                    ? 'border-[#18181B] bg-[#18181B] text-white'
                    : 'border-[#E4E4E7] bg-[#FAFAFA] text-[#52525B] dark:border-[#202026] dark:bg-[#000000] dark:text-[#A1A1AA]'
                }`}
              >
                <Sun className="h-3.5 w-3.5" />
                Light Chrome
              </button>
              <button
                type="button"
                onClick={() => setTheme('dark')}
                className={`flex items-center justify-center gap-2 rounded-lg border py-2 text-xs font-medium transition-colors ${
                  theme === 'dark'
                    ? 'border-[#F4F4F5] bg-[#F4F4F5] text-[#000000]'
                    : 'border-[#E4E4E7] bg-[#FAFAFA] text-[#52525B] dark:border-[#202026] dark:bg-[#000000] dark:text-[#A1A1AA]'
                }`}
              >
                <Moon className="h-3.5 w-3.5" />
                Pitch Black
              </button>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-[#E4E4E7] bg-[#FAFAFA] px-5 py-3 dark:border-[#202026] dark:bg-[#08080A]">
          <span className="flex items-center gap-1.5 text-[11px] text-[#71717A] dark:text-[#A1A1AA]">
            <CheckCircle2 className="h-3.5 w-3.5 text-[#16A34A]" />
            Saved locally in browser
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConnectionModalOpen(false)}
              className="rounded-lg border border-[#E4E4E7] px-3 py-1.5 text-xs font-medium text-[#52525B] dark:border-[#202026] dark:text-[#A1A1AA]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-[#18181B] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#27272A] disabled:opacity-60 dark:bg-[#F4F4F5] dark:text-black dark:hover:bg-[#E4E4E7]"
            >
              {submitting ? 'Connecting...' : 'Save Settings'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
