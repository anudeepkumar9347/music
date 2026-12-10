import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Code2,
  Download,
  Eye,
  FileText,
  History,
  Link2,
  Maximize2,
  Pencil,
  RotateCcw,
  Save,
  Star,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useNas } from '../../context/NasContext';
import { DriveNode } from '../../types/nas';
import { downloadSingleNode, formatBytes, formatDateTime, getKindLabel } from '../../utils/format';
import { FinderThumbnail } from './FinderThumbnail';

interface QuickLookModalProps {
  node: DriveNode;
  siblings: DriveNode[];
  onNavigate: (node: DriveNode) => void;
  onToggleFavorite: (id: string) => void;
  onShare?: (node: DriveNode) => void;
  onClose: () => void;
}

const EDITABLE_EXTENSIONS = new Set([
  'md',
  'markdown',
  'txt',
  'json',
  'yaml',
  'yml',
  'csv',
  'ts',
  'tsx',
  'js',
  'jsx',
  'sh',
  'conf',
  'env',
  'toml',
  'ini',
  'sql',
  'xml',
  'html',
  'css',
]);

function isEditableTextNode(node: DriveNode): boolean {
  if (node.kind === 'folder' || node.isTrashed) return false;
  if (node.kind === 'code' || node.kind === 'spreadsheet') return true;
  if (node.kind === 'document' && typeof node.textContent === 'string') return true;
  const ext = (node.extension || '').toLowerCase().replace(/^\./, '');
  return EDITABLE_EXTENSIONS.has(ext) && typeof node.textContent === 'string';
}

function isMarkdownNode(node: DriveNode): boolean {
  const ext = (node.extension || '').toLowerCase().replace(/^\./, '');
  return ext === 'md' || ext === 'markdown';
}

function renderInlineCode(text: string): React.ReactNode {
  const parts = text.split(/(`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-[#F4F4F5] px-1.5 py-0.5 font-mono-tabular text-[12px] text-[#09090B] dark:bg-[#1C1C22] dark:text-[#F4F4F5]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function SafeMarkdownView({ content }: { content: string }) {
  const lines = content.split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim().startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      blocks.push(
        <pre
          key={`code-${i}`}
          className="my-3 overflow-x-auto rounded-lg border border-[#E4E4E7] bg-[#F4F4F6] p-3.5 font-code text-xs leading-relaxed text-[#09090B] dark:border-[#222228] dark:bg-[#050507] dark:text-[#E4E4E7]"
        >
          {codeLines.join('\n')}
        </pre>
      );
      i += 1;
      continue;
    }

    if (line.startsWith('# ')) {
      blocks.push(
        <h1 key={`h1-${i}`} className="mt-4 mb-2 font-display text-xl font-bold text-[#09090B] first:mt-0 dark:text-[#F4F4F5]">
          {renderInlineCode(line.slice(2))}
        </h1>
      );
    } else if (line.startsWith('## ')) {
      blocks.push(
        <h2 key={`h2-${i}`} className="mt-4 mb-1.5 border-b border-[#EFEFEF] pb-1 font-display text-base font-semibold text-[#09090B] dark:border-[#1E1E24] dark:text-[#F4F4F5]">
          {renderInlineCode(line.slice(3))}
        </h2>
      );
    } else if (line.startsWith('### ')) {
      blocks.push(
        <h3 key={`h3-${i}`} className="mt-3 mb-1 font-display text-sm font-semibold text-[#18181B] dark:text-[#E4E4E7]">
          {renderInlineCode(line.slice(4))}
        </h3>
      );
    } else if (/^[-*]\s+/.test(line.trim())) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="my-2 list-disc space-y-1 pl-5 text-sm text-[#27272A] dark:text-[#D4D4D8]">
          {items.map((item, idx) => (
            <li key={idx}>{renderInlineCode(item)}</li>
          ))}
        </ul>
      );
      continue;
    } else if (line.trim() === '') {
      blocks.push(<div key={`sp-${i}`} className="h-2" />);
    } else {
      blocks.push(
        <p key={`p-${i}`} className="text-sm leading-relaxed text-[#27272A] dark:text-[#D4D4D8]">
          {renderInlineCode(line)}
        </p>
      );
    }
    i += 1;
  }

  return <div className="space-y-1">{blocks}</div>;
}

export function QuickLookModal({
  node,
  siblings,
  onNavigate,
  onToggleFavorite,
  onShare,
  onClose,
}: QuickLookModalProps) {
  const {
    videoPauseSignal,
    notifyExternalMediaPlay,
    saveDriveFileContent,
    restoreDriveFileVersion,
  } = useNas();

  const [zoom, setZoom] = useState(1);

  // Inline Editor + Version History State
  const editable = isEditableTextNode(node);
  const isMarkdown = isMarkdownNode(node);
  const [isEditing, setIsEditing] = useState(false);
  const [markdownRendered, setMarkdownRendered] = useState(true);
  const [draftText, setDraftText] = useState(node.textContent || '');
  const [revisionNote, setRevisionNote] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);

  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const lastPauseSignalRef = useRef(videoPauseSignal);

  const previewableSiblings = siblings.filter((s) => s.kind !== 'folder');
  const currentIdx = previewableSiblings.findIndex((s) => s.id === node.id);

  useEffect(() => {
    setZoom(1);
    setIsEditing(false);
    setDraftText(node.textContent || '');
    setRevisionNote('');
    setSelectedVersionId(null);
  }, [node.id]);

  // Keep draft synchronized when a revision is restored externally
  useEffect(() => {
    if (!isEditing) {
      setDraftText(node.textContent || '');
    }
  }, [node.textContent, isEditing]);

  // Pause Quick Look media automatically if Music playback starts or resumes
  useEffect(() => {
    if (videoPauseSignal === lastPauseSignalRef.current) return;
    lastPauseSignalRef.current = videoPauseSignal;
    videoElRef.current?.pause();
    audioElRef.current?.pause();
  }, [videoPauseSignal]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT');

      if (e.key === 'Escape') {
        e.preventDefault();
        if (isEditing) {
          setIsEditing(false);
          setDraftText(node.textContent || '');
        } else {
          onClose();
        }
        return;
      }

      if (inInput) {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && isEditing) {
          e.preventDefault();
          saveDriveFileContent(node.id, draftText, revisionNote || 'Edited in Quick Look');
          setRevisionNote('');
          setIsEditing(false);
        }
        return;
      }

      if (e.key === ' ') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowRight' && currentIdx >= 0 && previewableSiblings.length > 1) {
        onNavigate(previewableSiblings[(currentIdx + 1) % previewableSiblings.length]);
      } else if (e.key === 'ArrowLeft' && currentIdx >= 0 && previewableSiblings.length > 1) {
        onNavigate(previewableSiblings[(currentIdx - 1 + previewableSiblings.length) % previewableSiblings.length]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    currentIdx,
    previewableSiblings,
    onNavigate,
    onClose,
    isEditing,
    draftText,
    revisionNote,
    node.id,
    node.textContent,
    saveDriveFileContent,
  ]);

  const versions = node.versions || [];
  const hasUnsavedChanges = isEditing && draftText !== (node.textContent || '');

  const previewingVersion = useMemo(
    () => (selectedVersionId ? versions.find((v) => v.id === selectedVersionId) || null : null),
    [selectedVersionId, versions]
  );

  const handleSaveRevision = () => {
    saveDriveFileContent(node.id, draftText, revisionNote.trim() || 'Edited in Quick Look');
    setRevisionNote('');
    setIsEditing(false);
    setSelectedVersionId(null);
  };

  const renderPreviewBody = () => {
    if (node.kind === 'image' && (node.previewUrl || node.thumbnailUrl)) {
      return (
        <div className="relative flex h-full w-full items-center justify-center overflow-auto bg-[#000000] p-6">
          <img
            src={node.previewUrl || node.thumbnailUrl}
            alt={node.name}
            referrerPolicy="no-referrer"
            className="max-h-full max-w-full rounded-md object-contain shadow-2xl transition-transform duration-150"
            style={{ transform: `scale(${zoom})` }}
          />
          <div className="absolute bottom-4 right-4 flex items-center gap-1 rounded-lg border border-white/15 bg-black/80 p-1 text-white backdrop-blur-md">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
              aria-label="Zoom out"
              className="rounded p-1.5 hover:bg-white/15"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="min-w-[44px] text-center font-mono-tabular text-xs">{Math.round(zoom * 100)}%</span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
              aria-label="Zoom in"
              className="rounded p-1.5 hover:bg-white/15"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              aria-label="Reset zoom"
              className="rounded p-1.5 hover:bg-white/15"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      );
    }

    if (node.kind === 'pdf' && node.previewUrl) {
      return (
        <div className="h-full w-full bg-[#18181B]">
          <iframe src={node.previewUrl} title={node.name} className="h-full w-full border-0" />
        </div>
      );
    }

    if (node.kind === 'video') {
      if (node.previewUrl) {
        return (
          <div className="flex h-full w-full items-center justify-center bg-black p-4">
            <video
              ref={videoElRef}
              src={node.previewUrl}
              controls
              autoPlay
              onPlay={() => notifyExternalMediaPlay()}
              className="max-h-full max-w-full rounded-md"
            />
          </div>
        );
      }
      return (
        <div className="flex h-full w-full flex-col items-center justify-center bg-[#000000] p-8 text-white">
          <div className="relative flex aspect-video w-full max-w-2xl flex-col items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-[#0A0A0C]">
            <p className="font-display text-sm font-medium text-white/90">Preview unavailable</p>
            <p className="mt-4 font-display text-sm font-medium text-white/90">{node.name}</p>
          </div>
        </div>
      );
    }

    if (node.kind === 'audio') {
      if (node.previewUrl) {
        return (
          <div className="flex h-full w-full flex-col items-center justify-center gap-5 bg-[#FAFAFA] p-8 dark:bg-[#000000]">
            <FinderThumbnail node={node} size="xl" />
            <audio
              ref={audioElRef}
              src={node.previewUrl}
              controls
              onPlay={() => notifyExternalMediaPlay()}
              className="w-full max-w-md"
            />
          </div>
        );
      }
      return (
        <div className="flex h-full w-full flex-col items-center justify-center gap-5 bg-[#FAFAFA] p-8 dark:bg-[#000000]">
          <FinderThumbnail node={node} size="xl" />
          <div className="w-full max-w-md rounded-xl border border-[#E4E4E7] bg-white p-4 dark:border-[#222228] dark:bg-[#0D0D10]">
            <p className="text-center text-xs text-[#71717A]">Preview unavailable</p>
          </div>
        </div>
      );
    }

    // Inline Text / Code / Markdown / CSV Editor Mode
    if (editable && isEditing) {
      return (
        <div className="flex h-full flex-col bg-[#FAFAFA] dark:bg-[#000000]">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#E4E4E7] bg-white px-4 py-2 dark:border-[#1E1E24] dark:bg-[#08080A]">
            <div className="flex items-center gap-2 text-xs text-[#71717A]">
              <Code2 className="h-3.5 w-3.5 text-[#007AFF] dark:text-[#0A84FF]" />
              <span className="font-mono-tabular">
                {draftText.split('\n').length} lines · {formatBytes(new Blob([draftText]).size)}
              </span>
              {hasUnsavedChanges && (
                <span className="font-medium text-[#007AFF] dark:text-[#66B2FF]">Unsaved changes</span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={revisionNote}
                onChange={(e) => setRevisionNote(e.target.value)}
                placeholder="Revision note (optional)"
                className="w-44 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-2.5 py-1 text-xs text-[#18181B] outline-none focus:border-[#007AFF] dark:border-[#24242B] dark:bg-[#000000] dark:text-[#F4F4F5]"
              />
              <button
                type="button"
                onClick={() => {
                  setIsEditing(false);
                  setDraftText(node.textContent || '');
                }}
                className="rounded-lg border border-[#E4E4E7] px-2.5 py-1 text-xs font-medium text-[#52525B] hover:bg-[#F4F4F5] dark:border-[#24242B] dark:text-[#A1A1AA] dark:hover:bg-[#141418]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveRevision}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#007AFF] px-3 py-1 text-xs font-semibold text-white hover:bg-[#0066D6] dark:bg-[#0A84FF]"
              >
                <Save className="h-3.5 w-3.5" />
                Save Revision
              </button>
            </div>
          </div>

          <div className={`grid min-h-0 flex-1 ${isMarkdown ? 'grid-cols-1 lg:grid-cols-2 lg:divide-x lg:divide-[#E4E4E7] dark:lg:divide-[#1E1E24]' : 'grid-cols-1'}`}>
            <textarea
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              spellCheck={false}
              className="h-full w-full resize-none bg-white p-5 font-code text-xs leading-relaxed text-[#09090B] outline-none dark:bg-[#050507] dark:text-[#F4F4F5]"
            />
            {isMarkdown && (
              <div className="hidden h-full overflow-y-auto bg-[#FAFAFA] p-6 dark:bg-[#08080A] lg:block">
                <p className="mb-3 text-xs font-medium text-[#71717A]">Preview</p>
                <SafeMarkdownView content={draftText} />
              </div>
            )}
          </div>
        </div>
      );
    }

    // Viewing a Historical Revision Snapshot
    const activeText = previewingVersion ? previewingVersion.content : node.textContent || '';

    if (node.kind === 'spreadsheet' && activeText) {
      const rows = activeText
        .trim()
        .split('\n')
        .map((line) => line.split(','));
      return (
        <div className="h-full w-full overflow-auto bg-white p-6 dark:bg-[#050507]">
          {previewingVersion && (
            <div className="mb-4 flex items-center justify-between rounded-lg border border-[#007AFF]/30 bg-[#007AFF]/10 px-3.5 py-2 text-xs text-[#007AFF] dark:text-[#66B2FF]">
              <span>Viewing revision from {formatDateTime(previewingVersion.savedAt)} — {previewingVersion.note}</span>
              <button
                type="button"
                onClick={() => setSelectedVersionId(null)}
                className="font-semibold hover:underline"
              >
                Return to current
              </button>
            </div>
          )}
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E4E4E7] bg-[#F4F4F6] dark:border-[#222228] dark:bg-[#0D0D10]">
                {(rows[0] || []).map((cell, idx) => (
                  <th key={idx} className="px-3 py-2 font-semibold text-[#09090B] dark:text-[#F4F4F5]">
                    {cell}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#1C1C22]">
              {rows.slice(1).map((row, rIdx) => (
                <tr key={rIdx}>
                  {row.map((cell, cIdx) => (
                    <td
                      key={cIdx}
                      className={`px-3 py-2 text-[#3F3F46] dark:text-[#D4D4D8] ${cIdx > 0 ? 'font-mono-tabular' : 'font-medium'}`}
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }

    if ((node.kind === 'code' || node.kind === 'document' || node.kind === 'pdf') && activeText) {
      const isCode = node.kind === 'code';
      return (
        <div className="h-full w-full overflow-auto bg-[#FAFAFA] p-6 dark:bg-[#000000]">
          {previewingVersion && (
            <div className="mx-auto mb-4 flex max-w-3xl items-center justify-between rounded-lg border border-[#007AFF]/30 bg-[#007AFF]/10 px-3.5 py-2 text-xs text-[#007AFF] dark:text-[#66B2FF]">
              <span>
                Previewing archived revision ({formatDateTime(previewingVersion.savedAt)}) — {previewingVersion.note}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    restoreDriveFileVersion(node.id, previewingVersion.id);
                    setSelectedVersionId(null);
                  }}
                  className="rounded bg-[#007AFF] px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-[#0066D6]"
                >
                  Restore
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedVersionId(null)}
                  className="font-medium hover:underline"
                >
                  Current
                </button>
              </div>
            </div>
          )}

          {isMarkdown && (
            <div className="mx-auto mb-3 flex max-w-3xl justify-end">
              <div className="inline-flex rounded-lg border border-[#E4E4E7] bg-white p-0.5 text-[11px] dark:border-[#222228] dark:bg-[#0D0D10]">
                <button
                  type="button"
                  onClick={() => setMarkdownRendered(true)}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium ${
                    markdownRendered
                      ? 'bg-[#18181B] text-white dark:bg-[#22222A]'
                      : 'text-[#71717A]'
                  }`}
                >
                  <FileText className="h-3 w-3" />
                  Rendered
                </button>
                <button
                  type="button"
                  onClick={() => setMarkdownRendered(false)}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium ${
                    !markdownRendered
                      ? 'bg-[#18181B] text-white dark:bg-[#22222A]'
                      : 'text-[#71717A]'
                  }`}
                >
                  <Code2 className="h-3 w-3" />
                  Source
                </button>
              </div>
            </div>
          )}

          <div
            className={`mx-auto max-w-3xl rounded-xl border border-[#E4E4E7] bg-white p-6 dark:border-[#222228] dark:bg-[#0D0D10] ${
              isCode || (isMarkdown && !markdownRendered)
                ? 'font-code text-xs leading-relaxed'
                : 'text-sm leading-relaxed'
            }`}
          >
            {isMarkdown && markdownRendered ? (
              <SafeMarkdownView content={activeText} />
            ) : (
              <pre className="whitespace-pre-wrap break-words text-[#09090B] dark:text-[#E4E4E7]">
                {activeText}
              </pre>
            )}
          </div>
        </div>
      );
    }

    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-4 bg-[#FAFAFA] p-8 text-center dark:bg-[#000000]">
        <FinderThumbnail node={node} size="xl" />
        <div>
          <p className="font-display text-base font-semibold text-[#09090B] dark:text-[#F4F4F5]">{node.name}</p>
          <p className="mt-1 font-mono-tabular text-xs text-[#71717A]">
            {getKindLabel(node.kind, node.extension)} · {formatBytes(node.size)} · Modified {formatDateTime(node.updatedAt)}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void downloadSingleNode(node)}
          className="inline-flex items-center gap-2 rounded-lg bg-[#007AFF] px-4 py-2 text-xs font-medium text-white hover:bg-[#0066D6] dark:bg-[#0A84FF]"
        >
          <Download className="h-3.5 w-3.5" />
          Download File
        </button>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Quick Look preview for ${node.name}`}
    >
      <div
        className="flex h-[86vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[#E4E4E7] bg-white shadow-2xl dark:border-[#26262E] dark:bg-[#0A0A0C]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Toolbar */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#E4E4E7] bg-[#F4F4F6] px-4 py-2.5 dark:border-[#1E1E24] dark:bg-[#08080A]">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Quick Look"
              className="rounded-md p-1 text-[#71717A] hover:bg-[#E4E4E7] hover:text-[#09090B] dark:hover:bg-[#1C1C22] dark:hover:text-[#F4F4F5]"
            >
              <X className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <p className="truncate font-display text-sm font-semibold text-[#09090B] dark:text-[#F4F4F5]">
                {node.name}
              </p>
              <p className="truncate font-mono-tabular text-[11px] text-[#71717A]">
                {getKindLabel(node.kind, node.extension)} · {formatBytes(node.size)}
                {node.dimensions ? ` · ${node.dimensions}` : ''}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {editable && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (isEditing) {
                      setIsEditing(false);
                      setDraftText(node.textContent || '');
                    } else {
                      setSelectedVersionId(null);
                      setDraftText(node.textContent || '');
                      setIsEditing(true);
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    isEditing
                      ? 'border-[#007AFF] bg-[#007AFF]/12 text-[#007AFF] dark:border-[#0A84FF] dark:text-[#66B2FF]'
                      : 'border-[#E4E4E7] bg-white text-[#18181B] hover:bg-[#F3F3F5] dark:border-[#24242B] dark:bg-[#121216] dark:text-[#F4F4F5]'
                  }`}
                >
                  {isEditing ? <Eye className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
                  {isEditing ? 'Preview' : 'Edit'}
                </button>

                <button
                  type="button"
                  onClick={() => setHistoryOpen((o) => !o)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    historyOpen
                      ? 'border-[#007AFF] bg-[#007AFF]/12 text-[#007AFF] dark:border-[#0A84FF] dark:text-[#66B2FF]'
                      : 'border-[#E4E4E7] bg-white text-[#18181B] hover:bg-[#F3F3F5] dark:border-[#24242B] dark:bg-[#121216] dark:text-[#F4F4F5]'
                  }`}
                >
                  <History className="h-3.5 w-3.5" />
                  Versions
                  {versions.length > 0 && (
                    <span className="font-mono-tabular text-[10px] opacity-75">({versions.length})</span>
                  )}
                </button>
              </>
            )}

            {previewableSiblings.length > 1 && currentIdx >= 0 && !isEditing && (
              <div className="flex items-center gap-0.5 rounded-md border border-[#E4E4E7] bg-white p-0.5 dark:border-[#24242B] dark:bg-[#121216]">
                <button
                  type="button"
                  onClick={() =>
                    onNavigate(previewableSiblings[(currentIdx - 1 + previewableSiblings.length) % previewableSiblings.length])
                  }
                  aria-label="Previous file"
                  className="rounded p-1 text-[#71717A] hover:bg-[#F3F3F5] hover:text-[#09090B] dark:hover:bg-[#1E1E24] dark:hover:text-[#F4F4F5]"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="px-1.5 font-mono-tabular text-[11px] text-[#71717A]">
                  {currentIdx + 1}/{previewableSiblings.length}
                </span>
                <button
                  type="button"
                  onClick={() => onNavigate(previewableSiblings[(currentIdx + 1) % previewableSiblings.length])}
                  aria-label="Next file"
                  className="rounded p-1 text-[#71717A] hover:bg-[#F3F3F5] hover:text-[#09090B] dark:hover:bg-[#1E1E24] dark:hover:text-[#F4F4F5]"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {onShare && !node.isTrashed && (
              <button
                type="button"
                onClick={() => onShare(node)}
                title="Create expiring share link"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#F3F3F5] dark:border-[#24242B] dark:bg-[#121216] dark:text-[#F4F4F5]"
              >
                <Link2 className="h-3.5 w-3.5" />
                Share
              </button>
            )}

            <button
              type="button"
              onClick={() => onToggleFavorite(node.id)}
              aria-label={node.isFavorite ? 'Remove from favorites' : 'Mark as favorite'}
              className="rounded-lg border border-[#E4E4E7] bg-white p-1.5 text-[#71717A] hover:bg-[#F3F3F5] dark:border-[#24242B] dark:bg-[#121216]"
            >
              <Star className={`h-3.5 w-3.5 ${node.isFavorite ? 'fill-[#007AFF] text-[#007AFF] dark:fill-[#0A84FF] dark:text-[#0A84FF]' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => void downloadSingleNode(node)}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#007AFF] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0066D6] dark:bg-[#0A84FF]"
            >
              <Download className="h-3.5 w-3.5" />
              Download
            </button>
          </div>
        </div>

        {/* Body + Optional Version History Drawer */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div className="min-h-0 flex-1 overflow-hidden">{renderPreviewBody()}</div>

          {historyOpen && editable && (
            <aside className="flex w-72 shrink-0 flex-col border-l border-[#E4E4E7] bg-[#FAFAFA] dark:border-[#1E1E24] dark:bg-[#08080A]">
              <div className="flex items-center justify-between border-b border-[#E4E4E7] px-4 py-3 dark:border-[#1E1E24]">
                <span className="font-display text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                  Version History
                </span>
                <button
                  type="button"
                  onClick={() => setHistoryOpen(false)}
                  className="rounded p-1 text-[#71717A] hover:bg-[#EAEAEA] dark:hover:bg-[#18181E]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex-1 space-y-2 overflow-y-auto p-3">
                {/* Current Version Card */}
                <button
                  type="button"
                  onClick={() => setSelectedVersionId(null)}
                  className={`w-full rounded-xl border p-3 text-left transition-colors ${
                    selectedVersionId === null
                      ? 'border-[#007AFF] bg-[#007AFF]/8 dark:border-[#0A84FF] dark:bg-[#0A84FF]/12'
                      : 'border-[#E4E4E7] bg-white hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#0D0D10]'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#18181B] dark:text-[#F4F4F5]">Current Version</span>
                    <span className="font-mono-tabular text-[10px] text-[#007AFF] dark:text-[#66B2FF]">HEAD</span>
                  </div>
                  <p className="mt-1 font-mono-tabular text-[11px] text-[#71717A]">
                    {formatDateTime(node.updatedAt)} · {formatBytes(node.size)}
                  </p>
                </button>

                {versions.length === 0 ? (
                  <p className="px-2 py-6 text-center text-xs text-[#71717A]">
                    No prior revisions saved yet. Edit and save this file to record version snapshots automatically.
                  </p>
                ) : (
                  versions.map((ver, idx) => {
                    const isSelected = selectedVersionId === ver.id;
                    return (
                      <div
                        key={ver.id}
                        className={`rounded-xl border p-3 transition-colors ${
                          isSelected
                            ? 'border-[#007AFF] bg-[#007AFF]/8 dark:border-[#0A84FF] dark:bg-[#0A84FF]/12'
                            : 'border-[#E4E4E7] bg-white dark:border-[#202026] dark:bg-[#0D0D10]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setIsEditing(false);
                            setSelectedVersionId(ver.id);
                          }}
                          className="w-full text-left"
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                              Rev {versions.length - idx}
                            </span>
                            <span className="font-mono-tabular text-[10px] text-[#71717A]">
                              {formatBytes(ver.size)}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-[#52525B] dark:text-[#A1A1AA]">
                            {ver.note}
                          </p>
                          <p className="mt-1 font-mono-tabular text-[10px] text-[#71717A]">
                            {formatDateTime(ver.savedAt)}
                          </p>
                          <p className="mt-1.5 line-clamp-2 rounded bg-[#FAFAFA] px-2 py-1 font-mono-tabular text-[10px] text-[#71717A] dark:bg-[#050507]">
                            {ver.content.slice(0, 100)}
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            restoreDriveFileVersion(node.id, ver.id);
                            setSelectedVersionId(null);
                          }}
                          className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-2.5 py-1 text-[11px] font-medium text-[#18181B] hover:border-[#007AFF] hover:text-[#007AFF] dark:border-[#24242B] dark:bg-[#141418] dark:text-[#F4F4F5] dark:hover:border-[#0A84FF] dark:hover:text-[#66B2FF]"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Restore This Revision
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}
