import React, { useMemo, useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  Download,
  Eye,
  Link2,
  Lock,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useNas } from '../../context/NasContext';
import { DriveNode } from '../../types/nas';
import { formatBytes, formatDateShort, getKindLabel } from '../../utils/format';
import { FinderThumbnail } from './FinderThumbnail';

interface ShareLinkModalProps {
  node: DriveNode;
  onClose: () => void;
}

const EXPIRY_OPTIONS: Array<{ label: string; hours: number | null }> = [
  { label: '1 hour', hours: 1 },
  { label: '24 hours', hours: 24 },
  { label: '7 days', hours: 24 * 7 },
  { label: '30 days', hours: 24 * 30 },
  { label: 'Never', hours: null },
];

export function ShareLinkModal({ node, onClose }: ShareLinkModalProps) {
  const { shareLinks, createShareLink, revokeShareLink, pushToast } = useNas();
  const [selectedExpiryIdx, setSelectedExpiryIdx] = useState(2); // 7 days default
  const [passwordProtected, setPasswordProtected] = useState(false);
  const [passcodeHint, setPasscodeHint] = useState(() =>
    Math.random().toString(36).slice(2, 6).toUpperCase() + '-' + Math.floor(1000 + Math.random() * 9000)
  );
  const [allowDownload, setAllowDownload] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showAllLinks, setShowAllLinks] = useState(false);

  const nodeLinks = useMemo(
    () => shareLinks.filter((link) => link.nodeId === node.id),
    [shareLinks, node.id]
  );

  const displayedLinks = showAllLinks ? shareLinks : nodeLinks;

  const handleCopy = async (id: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // Clipboard API may be blocked in sandboxed iframes; still surface confirmation
    }
    setCopiedId(id);
    pushToast({ tone: 'info', title: 'Share link copied to clipboard' });
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === id ? null : prev));
    }, 2000);
  };

  const handleCreate = () => {
    const expiry = EXPIRY_OPTIONS[selectedExpiryIdx] || EXPIRY_OPTIONS[2];
    const created = createShareLink({
      nodeId: node.id,
      expiresHours: expiry.hours,
      expiresLabel: expiry.label,
      passwordProtected,
      allowDownload,
    });
    if (created) {
      void handleCopy(created.id, created.url);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Share ${node.name}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[#E4E4E7] bg-white shadow-2xl dark:border-[#24242B] dark:bg-[#0A0A0C]"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#E4E4E7] bg-[#FAFAFA] px-5 py-3.5 dark:border-[#1E1E24] dark:bg-[#08080A]">
          <div className="flex min-w-0 items-center gap-3">
            <FinderThumbnail node={node} size="sm" />
            <div className="min-w-0">
              <h2 className="truncate font-display text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                Share Link — {node.name}
              </h2>
              <p className="font-mono-tabular text-[11px] text-[#71717A]">
                {getKindLabel(node.kind, node.extension)}
                {node.kind !== 'folder' ? ` · ${formatBytes(node.size)}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="rounded-lg p-1.5 text-[#71717A] hover:bg-[#EAEAEA] hover:text-[#18181B] dark:hover:bg-[#1C1C22] dark:hover:text-[#F4F4F5]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Link Generator Form */}
        <div className="space-y-4 overflow-y-auto p-5">
          <div>
            <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-[#3F3F46] dark:text-[#D4D4D8]">
              <Clock className="h-3.5 w-3.5 text-[#71717A]" />
              Link Expiration
            </label>
            <div className="grid grid-cols-5 gap-1.5">
              {EXPIRY_OPTIONS.map((opt, idx) => {
                const active = selectedExpiryIdx === idx;
                return (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => setSelectedExpiryIdx(idx)}
                    className={`rounded-lg border px-2 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? 'border-[#007AFF] bg-[#007AFF] text-white dark:border-[#0A84FF] dark:bg-[#0A84FF]'
                        : 'border-[#E4E4E7] bg-[#FAFAFA] text-[#3F3F46] hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#A1A1AA] dark:hover:bg-[#141418]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[#E4E4E7] bg-[#FAFAFA] p-3 dark:border-[#202026] dark:bg-[#0D0D10]">
              <input
                type="checkbox"
                checked={passwordProtected}
                onChange={(e) => setPasswordProtected(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 rounded accent-[#007AFF]"
              />
              <div className="min-w-0">
                <span className="flex items-center gap-1.5 text-xs font-medium text-[#18181B] dark:text-[#F4F4F5]">
                  <Lock className="h-3.5 w-3.5 text-[#71717A]" />
                  Require Passcode
                </span>
                <p className="mt-0.5 text-[11px] text-[#71717A]">
                  Gate access behind an access key
                </p>
              </div>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[#E4E4E7] bg-[#FAFAFA] p-3 dark:border-[#202026] dark:bg-[#0D0D10]">
              <input
                type="checkbox"
                checked={allowDownload}
                onChange={(e) => setAllowDownload(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 rounded accent-[#007AFF]"
              />
              <div className="min-w-0">
                <span className="flex items-center gap-1.5 text-xs font-medium text-[#18181B] dark:text-[#F4F4F5]">
                  <Download className="h-3.5 w-3.5 text-[#71717A]" />
                  Allow Download
                </span>
                <p className="mt-0.5 text-[11px] text-[#71717A]">
                  {allowDownload ? 'Recipients can download files' : 'View-only in browser'}
                </p>
              </div>
            </label>
          </div>

          {passwordProtected && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[#E4E4E7] bg-[#FAFAFA] px-3.5 py-2.5 dark:border-[#202026] dark:bg-[#0D0D10]">
              <div className="flex items-center gap-2 text-xs">
                <ShieldCheck className="h-4 w-4 text-[#007AFF] dark:text-[#0A84FF]" />
                <span className="text-[#71717A]">Passcode:</span>
                <input
                  type="text"
                  value={passcodeHint}
                  onChange={(e) => setPasscodeHint(e.target.value)}
                  className="w-32 rounded border border-[#E4E4E7] bg-white px-2 py-0.5 font-mono-tabular text-xs font-semibold text-[#18181B] outline-none focus:border-[#007AFF] dark:border-[#26262E] dark:bg-[#000000] dark:text-[#F4F4F5]"
                />
              </div>
              <button
                type="button"
                onClick={() =>
                  setPasscodeHint(
                    Math.random().toString(36).slice(2, 6).toUpperCase() +
                      '-' +
                      Math.floor(1000 + Math.random() * 9000)
                  )
                }
                className="text-[11px] font-medium text-[#007AFF] hover:underline dark:text-[#66B2FF]"
              >
                Regenerate
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={handleCreate}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#007AFF] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#0066D6] dark:bg-[#0A84FF] dark:hover:bg-[#0071E3]"
          >
            <Link2 className="h-4 w-4" />
            Generate & Copy Share Link
          </button>

          {/* Active Share Links List */}
          <div className="border-t border-[#E4E4E7] pt-4 dark:border-[#202026]">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="font-display text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                {showAllLinks
                  ? `All Active Drive Links (${shareLinks.length})`
                  : `Active Links for This Item (${nodeLinks.length})`}
              </span>
              {shareLinks.length > nodeLinks.length && (
                <button
                  type="button"
                  onClick={() => setShowAllLinks((v) => !v)}
                  className="text-[11px] font-medium text-[#007AFF] hover:underline dark:text-[#66B2FF]"
                >
                  {showAllLinks ? 'This item only' : `Show all (${shareLinks.length})`}
                </button>
              )}
            </div>

            {displayedLinks.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#E4E4E7] px-4 py-6 text-center text-xs text-[#71717A] dark:border-[#202026]">
                No active share links yet. Generate a time-limited link above.
              </div>
            ) : (
              <div className="space-y-2">
                {displayedLinks.map((link) => {
                  const isCopied = copiedId === link.id;
                  return (
                    <div
                      key={link.id}
                      className="rounded-xl border border-[#E4E4E7] bg-[#FAFAFA] p-3 dark:border-[#202026] dark:bg-[#0D0D10]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          {showAllLinks && (
                            <p className="truncate text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                              {link.nodeName}
                            </p>
                          )}
                          <p className="truncate font-mono-tabular text-[11px] text-[#007AFF] dark:text-[#66B2FF]">
                            {link.url}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleCopy(link.id, link.url)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1 text-[11px] font-medium text-[#18181B] hover:bg-[#F4F4F5] dark:border-[#24242B] dark:bg-[#141418] dark:text-[#F4F4F5]"
                          >
                            {isCopied ? (
                              <>
                                <Check className="h-3 w-3 text-[#22C55E]" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                Copy
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => revokeShareLink(link.id)}
                            title="Revoke share link"
                            className="rounded-lg border border-[#DC2626]/25 bg-white p-1.5 text-[#DC2626] hover:bg-[#FEE2E2] dark:border-[#DC2626]/35 dark:bg-[#141418] dark:text-[#F87171] dark:hover:bg-[#DC2626]/20"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>

                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono-tabular text-[11px] text-[#71717A]">
                        <span>Expires: {link.expiresLabel}</span>
                        <span>{link.passwordProtected ? 'Passcode locked' : 'Open URL'}</span>
                        <span>{link.allowDownload ? 'Download enabled' : 'View only'}</span>
                        <span className="inline-flex items-center gap-1">
                          <Eye className="h-3 w-3" />
                          {link.views} {link.views === 1 ? 'view' : 'views'}
                        </span>
                        <span>Created {formatDateShort(link.createdAt)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
