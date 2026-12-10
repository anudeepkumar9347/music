import React, { useMemo } from 'react';
import {
  ChevronRight,
  Eye,
  Folder,
  HardDrive,
  Link2,
  PieChart,
  Trash2,
} from 'lucide-react';
import { DriveKind, DriveNode } from '../../types/nas';
import { formatBytes, formatDateShort, getKindLabel, getNodePath } from '../../utils/format';
import { FinderThumbnail } from './FinderThumbnail';

interface StorageAnalyzerViewProps {
  driveNodes: DriveNode[];
  onOpenFolder: (folderId: string | null) => void;
  onQuickLook: (node: DriveNode) => void;
  onShareNode: (node: DriveNode) => void;
  onTrashNode: (id: string) => void;
}

interface CategoryBucket {
  id: string;
  label: string;
  color: string;
  bytes: number;
  count: number;
}

function mapKindToCategory(kind: DriveKind): string {
  if (kind === 'video') return 'video';
  if (kind === 'archive') return 'archive';
  if (kind === 'image') return 'image';
  if (kind === 'audio') return 'audio';
  if (kind === 'pdf' || kind === 'document' || kind === 'spreadsheet') return 'docs';
  return 'code';
}

export function StorageAnalyzerView({
  driveNodes,
  onOpenFolder,
  onQuickLook,
  onShareNode,
  onTrashNode,
}: StorageAnalyzerViewProps) {
  const activeNodes = useMemo(() => driveNodes.filter((n) => !n.isTrashed), [driveNodes]);
  const trashedBytes = useMemo(
    () => driveNodes.filter((n) => n.isTrashed && n.kind !== 'folder').reduce((s, n) => s + n.size, 0),
    [driveNodes]
  );

  const filesOnly = useMemo(() => activeNodes.filter((n) => n.kind !== 'folder'), [activeNodes]);
  const foldersOnly = useMemo(() => activeNodes.filter((n) => n.kind === 'folder'), [activeNodes]);

  const totalBytes = useMemo(() => filesOnly.reduce((sum, f) => sum + f.size, 0), [filesOnly]);

  const categories = useMemo<CategoryBucket[]>(() => {
    const defs: Array<{ id: string; label: string; color: string }> = [
      { id: 'video', label: 'Videos', color: '#0A84FF' },
      { id: 'archive', label: 'Archives & Disk Images', color: '#8B5CF6' },
      { id: 'image', label: 'Images & RAW', color: '#10B981' },
      { id: 'audio', label: 'Audio & Stems', color: '#F43F5E' },
      { id: 'docs', label: 'Documents & PDFs', color: '#06B6D4' },
      { id: 'code', label: 'Code & Config', color: '#71717A' },
    ];
    const map = new Map<string, CategoryBucket>(
      defs.map((d) => [d.id, { ...d, bytes: 0, count: 0 }])
    );
    filesOnly.forEach((file) => {
      const key = mapKindToCategory(file.kind);
      const bucket = map.get(key);
      if (bucket) {
        bucket.bytes += file.size;
        bucket.count += 1;
      }
    });
    return Array.from(map.values())
      .filter((b) => b.bytes > 0)
      .sort((a, b) => b.bytes - a.bytes);
  }, [filesOnly]);

  // Compute recursive size for each top-level folder + root files
  const folderBreakdown = useMemo(() => {
    const childrenMap = new Map<string | null, DriveNode[]>();
    activeNodes.forEach((n) => {
      const list = childrenMap.get(n.parentId) || [];
      list.push(n);
      childrenMap.set(n.parentId, list);
    });

    const computeSubtree = (folderId: string): { bytes: number; fileCount: number } => {
      const children = childrenMap.get(folderId) || [];
      let bytes = 0;
      let fileCount = 0;
      children.forEach((child) => {
        if (child.kind === 'folder') {
          const sub = computeSubtree(child.id);
          bytes += sub.bytes;
          fileCount += sub.fileCount;
        } else {
          bytes += child.size;
          fileCount += 1;
        }
      });
      return { bytes, fileCount };
    };

    const topFolders = (childrenMap.get(null) || []).filter((n) => n.kind === 'folder');
    const rootFiles = (childrenMap.get(null) || []).filter((n) => n.kind !== 'folder');

    const rows: Array<{
      id: string | null;
      name: string;
      bytes: number;
      fileCount: number;
      isRoot: boolean;
    }> = topFolders.map((folder) => {
      const stats = computeSubtree(folder.id);
      return {
        id: folder.id,
        name: folder.name,
        bytes: stats.bytes,
        fileCount: stats.fileCount,
        isRoot: false,
      };
    });

    if (rootFiles.length > 0) {
      rows.push({
        id: null,
        name: 'Drive Root (Top-Level Files)',
        bytes: rootFiles.reduce((s, f) => s + f.size, 0),
        fileCount: rootFiles.length,
        isRoot: true,
      });
    }

    return rows.sort((a, b) => b.bytes - a.bytes);
  }, [activeNodes]);

  const largestFiles = useMemo(
    () => [...filesOnly].sort((a, b) => b.size - a.size).slice(0, 12),
    [filesOnly]
  );

  const maxFolderBytes = folderBreakdown[0]?.bytes || 1;

  return (
    <div className="h-full overflow-y-auto bg-[#FAFAFA] p-5 dark:bg-[#000000]">
      <div className="mx-auto max-w-5xl space-y-5">
        {/* Header Summary */}
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E4E4E7] pb-4 dark:border-[#1E1E24]">
          <div className="flex items-center gap-2">
            <PieChart className="h-4 w-4 text-[#007AFF] dark:text-[#0A84FF]" />
            <h2 className="font-display text-base font-semibold text-[#18181B] dark:text-[#F4F4F5]">
              Storage Breakdown
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-6">
            <div>
              <p className="text-[11px] text-[#71717A]">Active Drive Size</p>
              <p className="font-mono-tabular text-lg font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                {formatBytes(totalBytes)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#71717A]">Items Indexed</p>
              <p className="font-mono-tabular text-lg font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                {filesOnly.length} files · {foldersOnly.length} folders
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#71717A]">Reclaimable Trash</p>
              <p className="font-mono-tabular text-lg font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                {formatBytes(trashedBytes)}
              </p>
            </div>
          </div>
        </div>

        {/* Category Composition Bar */}
        <section className="rounded-xl border border-[#E4E4E7] bg-white p-4 dark:border-[#202026] dark:bg-[#0A0A0C]">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
              Composition by File Type
            </h3>
            <span className="font-mono-tabular text-[11px] text-[#71717A]">
              {categories.length} active categories
            </span>
          </div>

          <div className="mt-3 flex h-3.5 w-full overflow-hidden rounded-full bg-[#F4F4F5] dark:bg-[#16161B]">
            {categories.map((cat) => {
              const pct = totalBytes > 0 ? (cat.bytes / totalBytes) * 100 : 0;
              return (
                <div
                  key={cat.id}
                  title={`${cat.label}: ${formatBytes(cat.bytes)} (${pct.toFixed(1)}%)`}
                  style={{ width: `${Math.max(pct, 1.5)}%`, backgroundColor: cat.color }}
                  className="h-full border-r border-white/25 last:border-r-0 dark:border-black/40"
                />
              );
            })}
          </div>

          <div className="mt-3.5 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
            {categories.map((cat) => {
              const pct = totalBytes > 0 ? (cat.bytes / totalBytes) * 100 : 0;
              return (
                <div
                  key={cat.id}
                  className="rounded-lg border border-[#EFEFEF] bg-[#FAFAFA] px-2.5 py-2 dark:border-[#1B1B22] dark:bg-[#0D0D10]"
                >
                  <div className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-xs" style={{ backgroundColor: cat.color }} />
                    <span className="truncate text-[11px] font-medium text-[#18181B] dark:text-[#F4F4F5]">
                      {cat.label}
                    </span>
                  </div>
                  <p className="mt-1 font-mono-tabular text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                    {formatBytes(cat.bytes)}
                  </p>
                  <p className="font-mono-tabular text-[10px] text-[#71717A]">
                    {pct.toFixed(1)}% · {cat.count} {cat.count === 1 ? 'file' : 'files'}
                  </p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Folder Size Breakdown */}
        <section className="rounded-xl border border-[#E4E4E7] bg-white p-4 dark:border-[#202026] dark:bg-[#0A0A0C]">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="font-display text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
              Folders
            </h3>
          </div>

          <div className="space-y-2">
            {folderBreakdown.map((row) => {
              const pctOfTotal = totalBytes > 0 ? (row.bytes / totalBytes) * 100 : 0;
              const barPct = maxFolderBytes > 0 ? (row.bytes / maxFolderBytes) * 100 : 0;
              return (
                <button
                  key={row.id ?? 'root'}
                  type="button"
                  onClick={() => onOpenFolder(row.id)}
                  className="group flex w-full items-center gap-3 rounded-lg border border-transparent px-2.5 py-2 text-left transition-colors hover:border-[#E4E4E7] hover:bg-[#FAFAFA] dark:hover:border-[#202026] dark:hover:bg-[#111116]"
                >
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#007AFF]/10 text-[#007AFF] dark:bg-[#0A84FF]/15 dark:text-[#66B2FF]">
                    {row.isRoot ? <HardDrive className="h-4 w-4" /> : <Folder className="h-4 w-4" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                        {row.name}
                      </span>
                      <span className="shrink-0 font-mono-tabular text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                        {formatBytes(row.bytes)}
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center gap-2.5">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#EFEFEF] dark:bg-[#1A1A20]">
                        <div
                          className="h-full rounded-full bg-[#007AFF] dark:bg-[#0A84FF]"
                          style={{ width: `${Math.max(barPct, 2)}%` }}
                        />
                      </div>
                      <span className="w-24 shrink-0 text-right font-mono-tabular text-[10px] text-[#71717A]">
                        {pctOfTotal.toFixed(1)}% · {row.fileCount} files
                      </span>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-[#A1A1AA] transition-transform group-hover:translate-x-0.5 group-hover:text-[#18181B] dark:group-hover:text-[#F4F4F5]" />
                </button>
              );
            })}
          </div>
        </section>

        {/* Largest Files Table */}
        <section className="overflow-hidden rounded-xl border border-[#E4E4E7] bg-white dark:border-[#202026] dark:bg-[#0A0A0C]">
          <div className="flex items-center justify-between border-b border-[#E4E4E7] px-4 py-3 dark:border-[#1E1E24]">
            <h3 className="font-display text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
              Largest Files ({largestFiles.length})
            </h3>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="border-b border-[#EFEFEF] bg-[#FAFAFA] text-[11px] text-[#71717A] dark:border-[#1B1B22] dark:bg-[#08080A]">
                <tr>
                  <th className="px-4 py-2 font-medium">File</th>
                  <th className="hidden px-3 py-2 font-medium md:table-cell">Location</th>
                  <th className="hidden px-3 py-2 font-medium sm:table-cell">Modified</th>
                  <th className="px-3 py-2 text-right font-medium">Share</th>
                  <th className="px-3 py-2 text-right font-medium">Size</th>
                  <th className="px-4 py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFEFEF] dark:divide-[#18181E]">
                {largestFiles.map((file) => {
                  const pct = totalBytes > 0 ? (file.size / totalBytes) * 100 : 0;
                  const pathStr =
                    '/' +
                    getNodePath(file.parentId, driveNodes)
                      .map((p) => p.name)
                      .join('/');
                  return (
                    <tr
                      key={file.id}
                      className="hover:bg-[#FAFAFA] dark:hover:bg-[#111116]"
                    >
                      <td className="max-w-[260px] px-4 py-2.5">
                        <div className="flex items-center gap-2.5">
                          <FinderThumbnail node={file} size="sm" />
                          <div className="min-w-0">
                            <p className="truncate font-medium text-[#18181B] dark:text-[#F4F4F5]">
                              {file.name}
                            </p>
                            <p className="text-[10px] text-[#71717A]">
                              {getKindLabel(file.kind, file.extension)}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="hidden max-w-[180px] truncate px-3 font-mono-tabular text-[11px] text-[#71717A] md:table-cell">
                        <button
                          type="button"
                          onClick={() => onOpenFolder(file.parentId)}
                          className="hover:text-[#007AFF] hover:underline dark:hover:text-[#66B2FF]"
                        >
                          {pathStr === '/' ? '/Drive' : pathStr}
                        </button>
                      </td>
                      <td className="hidden px-3 font-mono-tabular text-[11px] text-[#71717A] sm:table-cell">
                        {formatDateShort(file.updatedAt)}
                      </td>
                      <td className="px-3 text-right font-mono-tabular text-[11px] text-[#71717A]">
                        {pct.toFixed(1)}%
                      </td>
                      <td className="px-3 text-right font-mono-tabular font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                        {formatBytes(file.size)}
                      </td>
                      <td className="px-4 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onQuickLook(file)}
                            title="Quick Look"
                            className="rounded p-1.5 text-[#71717A] hover:bg-[#EAEAEA] hover:text-[#18181B] dark:hover:bg-[#1C1C22] dark:hover:text-[#F4F4F5]"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onShareNode(file)}
                            title="Create Share Link"
                            className="rounded p-1.5 text-[#71717A] hover:bg-[#EAEAEA] hover:text-[#007AFF] dark:hover:bg-[#1C1C22] dark:hover:text-[#66B2FF]"
                          >
                            <Link2 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onTrashNode(file.id)}
                            title="Move to Trash"
                            className="rounded p-1.5 text-[#71717A] hover:bg-[#FEE2E2] hover:text-[#DC2626] dark:hover:bg-[#DC2626]/20 dark:hover:text-[#F87171]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
