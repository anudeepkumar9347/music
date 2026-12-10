import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownAZ,
  ArrowUpDown,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Columns3,
  Download,
  Eye,
  Filter,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderUp,
  HardDrive,
  LayoutGrid,
  Link2,
  List,
  PanelRight,
  Pencil,
  PieChart,
  RefreshCw,
  RotateCcw,
  Search,
  Star,
  Tag,
  Trash2,
  Upload,
  UploadCloud,
  X,
} from 'lucide-react';
import { useNas } from '../../context/NasContext';
import {
  DriveDateFilter,
  DriveFilterState,
  DriveKind,
  DriveNode,
  DriveScope,
  DriveSizeFilter,
  DriveSortBy,
  DriveViewMode,
  FinderTagColor,
  SortDirection,
} from '../../types/nas';
import {
  downloadNodesAsZip,
  downloadSingleNode,
  formatBytes,
  formatDateShort,
  formatDateTime,
  formatDuration,
  getKindLabel,
  getNodePath,
  isDescendantOf,
} from '../../utils/format';
import { FinderThumbnail } from './FinderThumbnail';
import { QuickLookModal } from './QuickLookModal';
import { ShareLinkModal } from './ShareLinkModal';
import { StorageAnalyzerView } from './StorageAnalyzerView';
import { UploadQueueDrawer } from './UploadQueueDrawer';

const FINDER_TAGS: Array<{ id: FinderTagColor; label: string; dot: string }> = [
  { id: 'red', label: 'Red', dot: '#EF4444' },
  { id: 'orange', label: 'Orange', dot: '#F97316' },
  { id: 'blue', label: 'Blue', dot: '#0A84FF' },
  { id: 'green', label: 'Green', dot: '#22C55E' },
  { id: 'purple', label: 'Purple', dot: '#A855F7' },
];

const TAG_DOT_MAP: Record<FinderTagColor, string> = {
  red: '#EF4444',
  orange: '#F97316',
  blue: '#0A84FF',
  green: '#22C55E',
  purple: '#A855F7',
};

async function extractDroppedFiles(
  dataTransfer: DataTransfer
): Promise<Array<{ file: File; relativePath: string }>> {
  const results: Array<{ file: File; relativePath: string }> = [];
  const items = Array.from(dataTransfer.items || []);

  const readEntry = async (entry: FileSystemEntry, prefix: string): Promise<void> => {
    if (entry.isFile) {
      const fileEntry = entry as FileSystemFileEntry;
      await new Promise<void>((resolve) => {
        fileEntry.file(
          (file) => {
            results.push({ file, relativePath: prefix ? `${prefix}/${file.name}` : file.name });
            resolve();
          },
          () => resolve()
        );
      });
    } else if (entry.isDirectory) {
      const dirEntry = entry as FileSystemDirectoryEntry;
      const reader = dirEntry.createReader();
      const readBatch = async (): Promise<void> => {
        const entries = await new Promise<FileSystemEntry[]>((resolve) => {
          reader.readEntries(
            (batch) => resolve(batch),
            () => resolve([])
          );
        });
        if (entries.length === 0) return;
        for (const child of entries) {
          await readEntry(child, prefix ? `${prefix}/${entry.name}` : entry.name);
        }
        await readBatch();
      };
      await readBatch();
    }
  };

  let usedEntries = false;
  for (const item of items) {
    const webkitEntry = (item as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null }).webkitGetAsEntry?.();
    if (webkitEntry) {
      usedEntries = true;
      await readEntry(webkitEntry, '');
    }
  }

  if (!usedEntries) {
    Array.from(dataTransfer.files || []).forEach((file) => {
      results.push({ file, relativePath: file.webkitRelativePath || file.name });
    });
  }

  return results;
}

const KIND_FILTER_OPTIONS: Array<{ value: DriveKind | 'all'; label: string }> = [
  { value: 'all', label: 'All types' },
  { value: 'folder', label: 'Folders' },
  { value: 'image', label: 'Images' },
  { value: 'video', label: 'Videos' },
  { value: 'audio', label: 'Audio' },
  { value: 'pdf', label: 'PDF' },
  { value: 'document', label: 'Documents' },
  { value: 'spreadsheet', label: 'Spreadsheets' },
  { value: 'code', label: 'Code' },
  { value: 'archive', label: 'Archives' },
];

interface ContextMenuState {
  x: number;
  y: number;
  node: DriveNode;
}

function TagDots({ tags }: { tags?: FinderTagColor[] }) {
  if (!tags || tags.length === 0) return null;
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5">
      {tags.map((tag) => (
        <span
          key={tag}
          className="h-2 w-2 rounded-full"
          style={{ backgroundColor: TAG_DOT_MAP[tag] }}
          title={`${tag.charAt(0).toUpperCase() + tag.slice(1)} tag`}
        />
      ))}
    </span>
  );
}

export function DriveApp() {
  const {
    driveNodes,
    createDriveFolder,
    renameDriveNode,
    moveDriveNodes,
    toggleFavoriteNodes,
    toggleNodeTag,
    trashDriveNodes,
    restoreDriveNodes,
    permanentlyDeleteNodes,
    emptyTrash,
    shareLinks,
    uploadJobs,
    isUploadDrawerOpen,
    setUploadDrawerOpen,
    enqueueDriveUploads,
    refreshLibrary,
    refreshTrash,
    isLoading,
    pushToast,
    jumpTarget,
    clearJumpTarget,
  } = useNas();

  const [scope, setScope] = useState<DriveScope>('all');
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [history, setHistory] = useState<Array<string | null>>([null]);
  const [historyIdx, setHistoryIdx] = useState(0);

  const [viewMode, setViewMode] = useState<DriveViewMode>('icon');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<DriveSortBy>('recent');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [filters, setFilters] = useState<DriveFilterState>({
    kind: 'all',
    sizeRange: 'any',
    dateAdded: 'any',
  });
  const [filterOpen, setFilterOpen] = useState(false);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [quickLookNode, setQuickLookNode] = useState<DriveNode | null>(null);
  const [shareTargetNode, setShareTargetNode] = useState<DriveNode | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  // Miller column state
  const [columnFolderPath, setColumnFolderPath] = useState<string[]>([]);

  // Drag state
  const [isExternalDragging, setIsExternalDragging] = useState(false);
  const [dropTargetFolderId, setDropTargetFolderId] = useState<string | null>(null);
  const [draggingNodeIds, setDraggingNodeIds] = useState<string[]>([]);

  // Modals
  const [newFolderModalOpen, setNewFolderModalOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renameTarget, setRenameTarget] = useState<DriveNode | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [moveTargetIds, setMoveTargetIds] = useState<string[] | null>(null);
  const [moveDestinationId, setMoveDestinationId] = useState<string | null>(null);
  const [confirmEmptyTrash, setConfirmEmptyTrash] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (folderInputRef.current) {
      folderInputRef.current.setAttribute('webkitdirectory', '');
      folderInputRef.current.setAttribute('directory', '');
    }
  }, []);

  useEffect(() => {
    if (scope === 'trash') void refreshTrash();
  }, [scope, refreshTrash]);

  // Dismiss context menu on outside click / Escape
  useEffect(() => {
    if (!contextMenu) return;
    const onDown = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('click', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu]);

  // Handle jump target from Global Command Palette
  useEffect(() => {
    if (jumpTarget?.kind !== 'drive') return;
    const targetNode = driveNodes.find((n) => n.id === jumpTarget.nodeId);
    if (targetNode) {
      if (targetNode.isTrashed) {
        setScope('trash');
      } else {
        setScope('all');
        setCurrentFolderId(targetNode.parentId);
        setColumnFolderPath(getNodePath(targetNode.parentId, driveNodes).map((n) => n.id));
      }
      setFocusedId(targetNode.id);
      setSelectedIds([targetNode.id]);
      if (targetNode.kind !== 'folder') {
        setQuickLookNode(targetNode);
      }
    }
    clearJumpTarget();
  }, [jumpTarget, driveNodes, clearJumpTarget]);

  // Derived lists
  const activeNodes = useMemo(() => driveNodes.filter((n) => !n.isTrashed), [driveNodes]);
  const trashedNodes = useMemo(() => {
    const trashedIds = new Set(driveNodes.filter((n) => n.isTrashed).map((n) => n.id));
    return driveNodes.filter((n) => n.isTrashed && (!n.parentId || !trashedIds.has(n.parentId)));
  }, [driveNodes]);
  const favoriteNodes = useMemo(() => activeNodes.filter((n) => n.isFavorite), [activeNodes]);
  const recentFiles = useMemo(
    () =>
      activeNodes
        .filter((n) => n.kind !== 'folder')
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()),
    [activeNodes]
  );

  const tagCounts = useMemo(() => {
    const counts: Record<FinderTagColor, number> = { red: 0, orange: 0, blue: 0, green: 0, purple: 0 };
    activeNodes.forEach((n) => {
      (n.tags || []).forEach((t) => {
        counts[t] += 1;
      });
    });
    return counts;
  }, [activeNodes]);

  const totalDriveBytes = useMemo(
    () => activeNodes.reduce((sum, n) => sum + (n.kind === 'folder' ? 0 : n.size), 0),
    [activeNodes]
  );

  const activeUploadCount = useMemo(
    () => uploadJobs.filter((j) => j.status === 'uploading' || j.status === 'queued').length,
    [uploadJobs]
  );

  const activeFilterCount =
    (filters.kind !== 'all' ? 1 : 0) +
    (filters.sizeRange !== 'any' ? 1 : 0) +
    (filters.dateAdded !== 'any' ? 1 : 0);

  const navigateToFolder = (folderId: string | null) => {
    setScope('all');
    setCurrentFolderId(folderId);
    setSelectedIds([]);
    setFocusedId(null);
    const nextHist = history.slice(0, historyIdx + 1);
    nextHist.push(folderId);
    setHistory(nextHist);
    setHistoryIdx(nextHist.length - 1);
    setColumnFolderPath(getNodePath(folderId, driveNodes).map((n) => n.id));
  };

  const goBack = () => {
    if (historyIdx <= 0) return;
    const nextIdx = historyIdx - 1;
    const target = history[nextIdx];
    setHistoryIdx(nextIdx);
    setScope('all');
    setCurrentFolderId(target);
    setSelectedIds([]);
    setColumnFolderPath(getNodePath(target, driveNodes).map((n) => n.id));
  };

  const goForward = () => {
    if (historyIdx >= history.length - 1) return;
    const nextIdx = historyIdx + 1;
    const target = history[nextIdx];
    setHistoryIdx(nextIdx);
    setScope('all');
    setCurrentFolderId(target);
    setSelectedIds([]);
    setColumnFolderPath(getNodePath(target, driveNodes).map((n) => n.id));
  };

  const breadcrumbs = useMemo(
    () => (scope === 'all' ? getNodePath(currentFolderId, driveNodes) : []),
    [scope, currentFolderId, driveNodes]
  );

  const visibleItems = useMemo(() => {
    let base: DriveNode[];
    const trimmedSearch = searchQuery.trim().toLowerCase();

    if (scope === 'trash') {
      base = trashedNodes;
    } else if (scope === 'favorites') {
      base = favoriteNodes;
    } else if (scope === 'recents') {
      base = recentFiles;
    } else if (scope.startsWith('tag:')) {
      const tagColor = scope.slice(4) as FinderTagColor;
      base = activeNodes.filter((n) => (n.tags || []).includes(tagColor));
    } else if (trimmedSearch || activeFilterCount > 0) {
      base = activeNodes;
    } else {
      base = activeNodes.filter((n) => n.parentId === currentFolderId);
    }

    if (trimmedSearch) {
      base = base.filter(
        (n) =>
          n.name.toLowerCase().includes(trimmedSearch) ||
          getKindLabel(n.kind, n.extension).toLowerCase().includes(trimmedSearch)
      );
    }

    if (filters.kind !== 'all') {
      base = base.filter((n) => n.kind === filters.kind);
    }

    if (filters.sizeRange !== 'any') {
      base = base.filter((n) => {
        if (n.kind === 'folder') return false;
        if (filters.sizeRange === 'small') return n.size < 1024 * 1024;
        if (filters.sizeRange === 'medium') return n.size >= 1024 * 1024 && n.size <= 50 * 1024 * 1024;
        return n.size > 50 * 1024 * 1024;
      });
    }

    if (filters.dateAdded !== 'any') {
      const now = Date.now();
      const cutoffs: Record<Exclude<DriveDateFilter, 'any'>, number> = {
        today: 24 * 3600 * 1000,
        week: 7 * 24 * 3600 * 1000,
        month: 30 * 24 * 3600 * 1000,
      };
      const limit = cutoffs[filters.dateAdded];
      base = base.filter((n) => now - new Date(n.createdAt).getTime() <= limit);
    }

    if (scope === 'recents' && sortBy === 'recent' && sortDir === 'desc') {
      return [...base].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    }

    return [...base].sort((a, b) => {
      if (scope !== 'recents') {
        if (a.kind === 'folder' && b.kind !== 'folder') return -1;
        if (a.kind !== 'folder' && b.kind === 'folder') return 1;
      }
      let cmp = 0;
      if (sortBy === 'name') {
        cmp = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      } else if (sortBy === 'size') {
        cmp = a.size - b.size;
      } else {
        cmp = new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime();
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [
    scope,
    trashedNodes,
    favoriteNodes,
    recentFiles,
    activeNodes,
    currentFolderId,
    searchQuery,
    filters,
    activeFilterCount,
    sortBy,
    sortDir,
  ]);

  const focusedNode = useMemo(() => {
    if (focusedId) {
      const found = driveNodes.find((n) => n.id === focusedId);
      if (found) return found;
    }
    if (selectedIds.length > 0) {
      return driveNodes.find((n) => n.id === selectedIds[selectedIds.length - 1]) || null;
    }
    return null;
  }, [focusedId, selectedIds, driveNodes]);

  const syncedQuickLookNode = useMemo(
    () => (quickLookNode ? driveNodes.find((n) => n.id === quickLookNode.id) || null : null),
    [quickLookNode, driveNodes]
  );

  // Full macOS Finder Keyboard Shortcuts (Space, Enter, Delete/Backspace, Cmd+A, Arrow keys)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (newFolderModalOpen || renameTarget || moveTargetIds || confirmEmptyTrash || syncedQuickLookNode || shareTargetNode) {
        return;
      }

      // Cmd/Ctrl + A: Select all visible items
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSelectedIds(visibleItems.map((i) => i.id));
        if (visibleItems.length > 0) setFocusedId(visibleItems[0].id);
        return;
      }

      // Space: Quick Look preview on focused file
      if (e.code === 'Space' && focusedNode && focusedNode.kind !== 'folder') {
        e.preventDefault();
        setQuickLookNode(focusedNode);
        return;
      }

      // Enter: Rename focused item (macOS Finder style)
      if (e.key === 'Enter' && focusedNode && !focusedNode.isTrashed) {
        e.preventDefault();
        setRenameTarget(focusedNode);
        setRenameValue(focusedNode.name);
        return;
      }

      // Delete / Backspace: Move selected items to Trash
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedIds.length > 0 && scope !== 'trash') {
        e.preventDefault();
        trashDriveNodes(selectedIds);
        setSelectedIds([]);
        setFocusedId(null);
        return;
      }

      // Arrow keys: Step through selection in Icon, List, and Column views
      if (['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft'].includes(e.key)) {
        if (viewMode === 'column' && scope === 'all' && !searchQuery && activeFilterCount === 0) {
          const activeParentId = focusedNode ? focusedNode.parentId : currentFolderId;
          const colItems = activeNodes
            .filter((n) => n.parentId === activeParentId)
            .sort((a, b) => {
              if (a.kind === 'folder' && b.kind !== 'folder') return -1;
              if (a.kind !== 'folder' && b.kind === 'folder') return 1;
              return a.name.localeCompare(b.name);
            });
          if (colItems.length === 0) return;
          e.preventDefault();
          const curIdx = focusedNode ? colItems.findIndex((i) => i.id === focusedNode.id) : -1;

          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            const delta = e.key === 'ArrowDown' ? 1 : -1;
            const nextIdx = curIdx === -1 ? 0 : Math.max(0, Math.min(colItems.length - 1, curIdx + delta));
            const nextItem = colItems[nextIdx];
            setFocusedId(nextItem.id);
            setSelectedIds([nextItem.id]);
            const colDepth = getNodePath(nextItem.parentId, driveNodes).length;
            if (nextItem.kind === 'folder') {
              setColumnFolderPath([...columnFolderPath.slice(0, colDepth), nextItem.id]);
              setCurrentFolderId(nextItem.id);
            } else {
              setColumnFolderPath(columnFolderPath.slice(0, colDepth));
            }
          } else if (e.key === 'ArrowRight' && focusedNode?.kind === 'folder') {
            const firstChild = activeNodes
              .filter((n) => n.parentId === focusedNode.id)
              .sort((a, b) => a.name.localeCompare(b.name))[0];
            if (firstChild) {
              setFocusedId(firstChild.id);
              setSelectedIds([firstChild.id]);
              if (firstChild.kind === 'folder') {
                setColumnFolderPath([...getNodePath(firstChild.id, driveNodes).map((n) => n.id)]);
                setCurrentFolderId(firstChild.id);
              }
            }
          } else if (e.key === 'ArrowLeft' && focusedNode?.parentId) {
            const parentFolder = activeNodes.find((n) => n.id === focusedNode.parentId);
            if (parentFolder) {
              setFocusedId(parentFolder.id);
              setSelectedIds([parentFolder.id]);
              setColumnFolderPath(getNodePath(parentFolder.id, driveNodes).map((n) => n.id));
              setCurrentFolderId(parentFolder.id);
            }
          }
          return;
        }

        if (visibleItems.length === 0) return;
        e.preventDefault();
        const curIdx = focusedNode ? visibleItems.findIndex((i) => i.id === focusedNode.id) : -1;
        const step =
          viewMode === 'icon'
            ? e.key === 'ArrowDown'
              ? 4
              : e.key === 'ArrowUp'
                ? -4
                : e.key === 'ArrowRight'
                  ? 1
                  : -1
            : e.key === 'ArrowDown' || e.key === 'ArrowRight'
              ? 1
              : -1;
        const nextIdx = curIdx === -1 ? 0 : Math.max(0, Math.min(visibleItems.length - 1, curIdx + step));
        const nextItem = visibleItems[nextIdx];
        if (nextItem) {
          setFocusedId(nextItem.id);
          setSelectedIds([nextItem.id]);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    focusedNode,
    selectedIds,
    visibleItems,
    viewMode,
    scope,
    searchQuery,
    activeFilterCount,
    activeNodes,
    driveNodes,
    currentFolderId,
    columnFolderPath,
    newFolderModalOpen,
    renameTarget,
    moveTargetIds,
    confirmEmptyTrash,
    syncedQuickLookNode,
    shareTargetNode,
    trashDriveNodes,
  ]);

  const handleItemSelect = (node: DriveNode, e: React.MouseEvent) => {
    e.stopPropagation();
    setContextMenu(null);
    setFocusedId(node.id);

    if (e.metaKey || e.ctrlKey) {
      setSelectedIds((prev) => (prev.includes(node.id) ? prev.filter((id) => id !== node.id) : [...prev, node.id]));
      return;
    }

    if (e.shiftKey && selectedIds.length > 0) {
      const lastId = selectedIds[selectedIds.length - 1];
      const idxA = visibleItems.findIndex((i) => i.id === lastId);
      const idxB = visibleItems.findIndex((i) => i.id === node.id);
      if (idxA !== -1 && idxB !== -1) {
        const [start, end] = idxA < idxB ? [idxA, idxB] : [idxB, idxA];
        const rangeIds = visibleItems.slice(start, end + 1).map((i) => i.id);
        setSelectedIds(Array.from(new Set([...selectedIds, ...rangeIds])));
        return;
      }
    }

    setSelectedIds([node.id]);
  };

  const handleContextMenu = (node: DriveNode, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setFocusedId(node.id);
    if (!selectedIds.includes(node.id)) {
      setSelectedIds([node.id]);
    }
    const clampedX = Math.min(e.clientX, window.innerWidth - 230);
    const clampedY = Math.min(e.clientY, window.innerHeight - 330);
    setContextMenu({ x: Math.max(8, clampedX), y: Math.max(8, clampedY), node });
  };

  const handleItemDoubleClick = (node: DriveNode) => {
    if (node.isTrashed) {
      setQuickLookNode(node.kind !== 'folder' ? node : null);
      return;
    }
    if (node.kind === 'folder') {
      navigateToFolder(node.id);
    } else {
      setQuickLookNode(node);
    }
  };

  const handleDownloadNodes = async (nodes: DriveNode[]) => {
    if (nodes.length === 0) return;
    if (nodes.length === 1 && nodes[0].kind !== 'folder') {
      await downloadSingleNode(nodes[0]);
      pushToast({ tone: 'info', title: `Downloading "${nodes[0].name}"` });
      return;
    }
    const zipLabel = nodes.length === 1 ? `${nodes[0].name}.zip` : `HomeVault-Drive-${nodes.length}-items.zip`;
    await downloadNodesAsZip(nodes, driveNodes, zipLabel);
    pushToast({ tone: 'success', title: `Exported ZIP archive "${zipLabel}"` });
  };

  const handleDropOnCanvas = async (e: React.DragEvent, targetFolder: string | null) => {
    e.preventDefault();
    e.stopPropagation();
    setIsExternalDragging(false);
    setDropTargetFolderId(null);

    if (draggingNodeIds.length > 0) {
      if (scope === 'all') {
        moveDriveNodes(draggingNodeIds, targetFolder);
        setSelectedIds([]);
      }
      setDraggingNodeIds([]);
      return;
    }

    if (e.dataTransfer.files?.length > 0 || e.dataTransfer.items?.length > 0) {
      const extracted = await extractDroppedFiles(e.dataTransfer);
      if (extracted.length > 0) {
        enqueueDriveUploads(extracted, targetFolder);
      }
    }
  };

  const getChildCount = (folderId: string) => activeNodes.filter((n) => n.parentId === folderId).length;

  const selectedNodes = useMemo(
    () => driveNodes.filter((n) => selectedIds.includes(n.id)),
    [driveNodes, selectedIds]
  );

  const scopeHeading = useMemo(() => {
    if (scope === 'favorites') return 'Favorites';
    if (scope === 'recents') return 'Recents';
    if (scope === 'storage') return 'Storage Analyzer';
    if (scope === 'trash') return 'Trash';
    if (scope.startsWith('tag:')) {
      const color = scope.slice(4);
      return `${color.charAt(0).toUpperCase() + color.slice(1)} Tag`;
    }
    return 'Drive';
  }, [scope]);

  const renderFolderTree = (parentId: string | null, depth = 0) => {
    const folders = activeNodes
      .filter((n) => n.kind === 'folder' && n.parentId === parentId)
      .sort((a, b) => a.name.localeCompare(b.name));

    return folders.map((folder) => {
      const isCurrent = scope === 'all' && currentFolderId === folder.id;
      const isDropHover = dropTargetFolderId === folder.id;
      return (
        <div key={folder.id}>
          <button
            type="button"
            onClick={() => navigateToFolder(folder.id)}
            onDragOver={(e) => {
              e.preventDefault();
              setDropTargetFolderId(folder.id);
            }}
            onDragLeave={() => setDropTargetFolderId((prev) => (prev === folder.id ? null : prev))}
            onDrop={(e) => void handleDropOnCanvas(e, folder.id)}
            className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
              isDropHover
                ? 'bg-[#007AFF]/15 text-[#007AFF] ring-1 ring-[#007AFF] dark:bg-[#0A84FF]/20 dark:text-[#66B2FF]'
                : isCurrent
                  ? 'bg-[#007AFF] font-medium text-white dark:bg-[#0A84FF]'
                  : 'text-[#3F3F46] hover:bg-[#EAEAEA] dark:text-[#A1A1AA] dark:hover:bg-[#141418] dark:hover:text-[#F4F4F5]'
            }`}
            style={{ paddingLeft: `${10 + depth * 14}px` }}
          >
            <FinderThumbnail node={folder} size="sm" />
            <span className="truncate">{folder.name}</span>
          </button>
          {renderFolderTree(folder.id, depth + 1)}
        </div>
      );
    });
  };

  const renderMillerColumns = () => {
    const columns: Array<{ parentId: string | null; title: string }> = [{ parentId: null, title: 'Drive' }];

    columnFolderPath.forEach((folderId) => {
      const folder = activeNodes.find((n) => n.id === folderId);
      if (folder) {
        columns.push({ parentId: folder.id, title: folder.name });
      }
    });

    return (
      <div className="flex h-full overflow-x-auto divide-x divide-[#E4E4E7] bg-white dark:divide-[#202026] dark:bg-[#000000]">
        {columns.map((col, colIdx) => {
          const colItems = activeNodes
            .filter((n) => n.parentId === col.parentId)
            .sort((a, b) => {
              if (a.kind === 'folder' && b.kind !== 'folder') return -1;
              if (a.kind !== 'folder' && b.kind === 'folder') return 1;
              return a.name.localeCompare(b.name);
            });

          return (
            <div key={col.parentId ?? 'root'} className="flex h-full w-64 shrink-0 flex-col">
              <div className="border-b border-[#EFEFEF] bg-[#FAFAFA] px-3 py-1.5 text-[11px] font-medium text-[#71717A] dark:border-[#1B1B20] dark:bg-[#08080A] dark:text-[#71717A]">
                {col.title} · {colItems.length}
              </div>
              <div className="flex-1 overflow-y-auto p-1.5">
                {colItems.length === 0 ? (
                  <p className="px-2 py-6 text-center text-xs text-[#71717A]">Empty folder</p>
                ) : (
                  colItems.map((item) => {
                    const isActiveInCol =
                      item.kind === 'folder'
                        ? columnFolderPath[colIdx] === item.id
                        : focusedNode?.id === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setFocusedId(item.id);
                          setSelectedIds([item.id]);
                          if (item.kind === 'folder') {
                            const nextPath = [...columnFolderPath.slice(0, colIdx), item.id];
                            setColumnFolderPath(nextPath);
                            setCurrentFolderId(item.id);
                          } else {
                            setColumnFolderPath(columnFolderPath.slice(0, colIdx));
                          }
                        }}
                        onContextMenu={(e) => handleContextMenu(item, e)}
                        onDoubleClick={() => {
                          if (item.kind !== 'folder') setQuickLookNode(item);
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors ${
                          isActiveInCol
                            ? 'bg-[#007AFF] font-medium text-white dark:bg-[#0A84FF]'
                            : 'text-[#18181B] hover:bg-[#F4F4F5] dark:text-[#F4F4F5] dark:hover:bg-[#141418]'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <FinderThumbnail node={item} size="sm" />
                          <span className="truncate">{item.name}</span>
                          <TagDots tags={item.tags} />
                        </span>
                        {item.kind === 'folder' ? (
                          <ChevronRight className={`h-3.5 w-3.5 shrink-0 ${isActiveInCol ? 'text-white/80' : 'text-[#71717A]'}`} />
                        ) : (
                          <span className={`font-mono-tabular text-[10px] shrink-0 ${isActiveInCol ? 'text-white/80' : 'text-[#71717A]'}`}>
                            {formatBytes(item.size, 0)}
                          </span>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}

        {focusedNode && focusedNode.kind !== 'folder' && (
          <div className="flex h-full w-72 shrink-0 flex-col items-center justify-start overflow-y-auto bg-[#FAFAFA] p-5 text-center dark:bg-[#08080A]">
            <FinderThumbnail node={focusedNode} size="xl" />
            <h3 className="mt-4 break-all font-display text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
              {focusedNode.name}
            </h3>
            <p className="mt-1 font-mono-tabular text-xs text-[#71717A]">
              {getKindLabel(focusedNode.kind, focusedNode.extension)} · {formatBytes(focusedNode.size)}
            </p>
            <div className="mt-4 flex w-full flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => setQuickLookNode(focusedNode)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#007AFF] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0066D6] dark:bg-[#0A84FF]"
              >
                <Eye className="h-3.5 w-3.5" />
                Quick Look
              </button>
              <button
                type="button"
                onClick={() => void handleDownloadNodes([focusedNode])}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-white px-3 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5] dark:hover:bg-[#141418]"
              >
                <Download className="h-3.5 w-3.5" />
                Download
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex h-full overflow-hidden bg-[#FAFAFA] dark:bg-[#000000]">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files || []).map((file) => ({ file, relativePath: file.name }));
          enqueueDriveUploads(files, scope === 'all' ? currentFolderId : null);
          e.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files || []).map((file) => ({
            file,
            relativePath: file.webkitRelativePath || file.name,
          }));
          enqueueDriveUploads(files, scope === 'all' ? currentFolderId : null);
          e.target.value = '';
        }}
      />

      {/* Finder Left Places + Tags + Folders Sidebar */}
      <aside className="hidden w-56 shrink-0 flex-col border-r border-[#E4E4E7] bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#08080A] md:flex">
        <div className="px-3.5 pt-4 pb-2">
          <p className="font-display text-xs font-semibold text-[#71717A] dark:text-[#A1A1AA]">Places</p>
        </div>

        <nav className="space-y-0.5 px-2">
          <button
            type="button"
            onClick={() => {
              setScope('all');
              setCurrentFolderId(null);
              setColumnFolderPath([]);
              setSelectedIds([]);
            }}
            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
              scope === 'all' && currentFolderId === null
                ? 'bg-[#007AFF] text-white dark:bg-[#0A84FF]'
                : 'text-[#18181B] hover:bg-[#EAEAEA] dark:text-[#E4E4E7] dark:hover:bg-[#141418]'
            }`}
          >
            <span className="flex items-center gap-2">
              <HardDrive className="h-3.5 w-3.5" />
              All Files
            </span>
            <span className={`font-mono-tabular text-[11px] ${scope === 'all' && currentFolderId === null ? 'text-white/80' : 'text-[#71717A]'}`}>
              {activeNodes.filter((n) => n.kind !== 'folder').length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setScope('recents');
              setSelectedIds([]);
              setFocusedId(null);
            }}
            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
              scope === 'recents'
                ? 'bg-[#007AFF] text-white dark:bg-[#0A84FF]'
                : 'text-[#18181B] hover:bg-[#EAEAEA] dark:text-[#E4E4E7] dark:hover:bg-[#141418]'
            }`}
          >
            <span className="flex items-center gap-2">
              <Clock className="h-3.5 w-3.5" />
              Recents
            </span>
            <span className={`font-mono-tabular text-[11px] ${scope === 'recents' ? 'text-white/80' : 'text-[#71717A]'}`}>
              {recentFiles.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setScope('favorites');
              setSelectedIds([]);
              setFocusedId(null);
            }}
            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
              scope === 'favorites'
                ? 'bg-[#007AFF] text-white dark:bg-[#0A84FF]'
                : 'text-[#18181B] hover:bg-[#EAEAEA] dark:text-[#E4E4E7] dark:hover:bg-[#141418]'
            }`}
          >
            <span className="flex items-center gap-2">
              <Star className={`h-3.5 w-3.5 ${scope === 'favorites' ? 'text-white' : 'text-[#007AFF] dark:text-[#0A84FF]'}`} />
              Favorites
            </span>
            <span className={`font-mono-tabular text-[11px] ${scope === 'favorites' ? 'text-white/80' : 'text-[#71717A]'}`}>
              {favoriteNodes.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setScope('storage');
              setSelectedIds([]);
              setFocusedId(null);
            }}
            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
              scope === 'storage'
                ? 'bg-[#007AFF] text-white dark:bg-[#0A84FF]'
                : 'text-[#18181B] hover:bg-[#EAEAEA] dark:text-[#E4E4E7] dark:hover:bg-[#141418]'
            }`}
          >
            <span className="flex items-center gap-2">
              <PieChart className="h-3.5 w-3.5" />
              Storage Analyzer
            </span>
            <span className={`font-mono-tabular text-[11px] ${scope === 'storage' ? 'text-white/80' : 'text-[#71717A]'}`}>
              {formatBytes(totalDriveBytes, 0)}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setScope('trash');
              setSelectedIds([]);
              setFocusedId(null);
            }}
            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
              scope === 'trash'
                ? 'bg-[#007AFF] text-white dark:bg-[#0A84FF]'
                : 'text-[#18181B] hover:bg-[#EAEAEA] dark:text-[#E4E4E7] dark:hover:bg-[#141418]'
            }`}
          >
            <span className="flex items-center gap-2">
              <Trash2 className="h-3.5 w-3.5" />
              Trash
            </span>
            <span className={`font-mono-tabular text-[11px] ${scope === 'trash' ? 'text-white/80' : 'text-[#71717A]'}`}>
              {trashedNodes.length}
            </span>
          </button>
        </nav>

        {/* Finder Color Tags */}
        <div className="mt-4 px-3.5 pb-1">
          <p className="font-display text-xs font-semibold text-[#71717A] dark:text-[#A1A1AA]">Tags</p>
        </div>
        <div className="space-y-0.5 px-2">
          {FINDER_TAGS.map((tag) => {
            const tagScope: DriveScope = `tag:${tag.id}`;
            const isActive = scope === tagScope;
            return (
              <button
                key={tag.id}
                type="button"
                onClick={() => {
                  setScope(tagScope);
                  setSelectedIds([]);
                  setFocusedId(null);
                }}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                  isActive
                    ? 'bg-[#18181B] text-white dark:bg-[#1C1C22] dark:text-[#F4F4F5]'
                    : 'text-[#3F3F46] hover:bg-[#EAEAEA] dark:text-[#A1A1AA] dark:hover:bg-[#141418]'
                }`}
              >
                <span className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: tag.dot }} />
                  {tag.label}
                </span>
                <span className={`font-mono-tabular text-[11px] ${isActive ? 'text-white/80' : 'text-[#71717A]'}`}>
                  {tagCounts[tag.id]}
                </span>
              </button>
            );
          })}
        </div>

        {/* Nested Folders Tree */}
        <div className="mt-4 px-3.5 pb-1.5">
          <p className="font-display text-xs font-semibold text-[#71717A] dark:text-[#A1A1AA]">Folders</p>
        </div>
        <div className="flex-1 overflow-y-auto px-2 pb-4">{renderFolderTree(null, 0)}</div>

        {/* Bottom Storage Summary */}
        <div className="border-t border-[#E4E4E7] p-3.5 dark:border-[#202026]">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[#71717A] dark:text-[#A1A1AA]">Drive Volume</span>
            <span className="font-mono-tabular font-medium text-[#18181B] dark:text-[#F4F4F5]">
              {formatBytes(totalDriveBytes)}
            </span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E4E4E7] dark:bg-[#1C1C22]">
            <div className="h-full w-2/5 rounded-full bg-[#007AFF] dark:bg-[#0A84FF]" />
          </div>
        </div>
      </aside>

      {/* Center Finder Workspace */}
      <div
        className="relative flex min-w-0 flex-1 flex-col overflow-hidden"
        onDragOver={(e) => {
          e.preventDefault();
          if (draggingNodeIds.length === 0) setIsExternalDragging(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setIsExternalDragging(false);
        }}
        onDrop={(e) => void handleDropOnCanvas(e, scope === 'all' ? currentFolderId : null)}
      >
        {/* Top Finder Chrome Bar */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-[#E4E4E7] bg-white px-4 py-2.5 dark:border-[#202026] dark:bg-[#08080A]">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex items-center rounded-lg border border-[#E4E4E7] bg-[#F4F4F5] p-0.5 dark:border-[#202026] dark:bg-[#000000]">
              <button
                type="button"
                disabled={historyIdx <= 0}
                onClick={goBack}
                aria-label="Back"
                className="rounded p-1 text-[#52525B] hover:bg-white disabled:opacity-35 dark:text-[#A1A1AA] dark:hover:bg-[#141418]"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={historyIdx >= history.length - 1}
                onClick={goForward}
                aria-label="Forward"
                className="rounded p-1 text-[#52525B] hover:bg-white disabled:opacity-35 dark:text-[#A1A1AA] dark:hover:bg-[#141418]"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            <nav aria-label="Folder path" className="flex min-w-0 items-center gap-1 text-sm">
              {scope !== 'all' ? (
                <span className="font-display font-semibold text-[#18181B] dark:text-[#F4F4F5]">{scopeHeading}</span>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => navigateToFolder(null)}
                    className={`truncate font-display font-semibold transition-colors ${
                      breadcrumbs.length === 0
                        ? 'text-[#18181B] dark:text-[#F4F4F5]'
                        : 'text-[#71717A] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]'
                    }`}
                  >
                    Drive
                  </button>
                  {breadcrumbs.map((crumb, idx) => (
                    <React.Fragment key={crumb.id}>
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#71717A]" />
                      <button
                        type="button"
                        onClick={() => navigateToFolder(crumb.id)}
                        className={`truncate font-display transition-colors ${
                          idx === breadcrumbs.length - 1
                            ? 'font-semibold text-[#18181B] dark:text-[#F4F4F5]'
                            : 'text-[#71717A] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]'
                        }`}
                      >
                        {crumb.name}
                      </button>
                    </React.Fragment>
                  ))}
                </>
              )}
            </nav>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* View Mode Segmented Switcher */}
            <div
              role="group"
              aria-label="Finder view mode"
              className="flex items-center rounded-lg border border-[#E4E4E7] bg-[#F4F4F5] p-0.5 dark:border-[#202026] dark:bg-[#000000]"
            >
              {[
                { id: 'icon' as const, icon: LayoutGrid, label: 'Icon view' },
                { id: 'list' as const, icon: List, label: 'List view' },
                { id: 'column' as const, icon: Columns3, label: 'Column view' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setViewMode(opt.id);
                    if (opt.id === 'column') {
                      setScope('all');
                      setColumnFolderPath(getNodePath(currentFolderId, driveNodes).map((n) => n.id));
                    }
                  }}
                  title={opt.label}
                  aria-label={opt.label}
                  className={`rounded-md p-1.5 transition-colors ${
                    viewMode === opt.id
                      ? 'bg-white text-[#18181B] shadow-xs dark:bg-[#1C1C22] dark:text-[#F4F4F5]'
                      : 'text-[#71717A] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]'
                  }`}
                >
                  <opt.icon className="h-3.5 w-3.5" />
                </button>
              ))}
            </div>

            {/* Search Input */}
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#71717A]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search Drive..."
                className="w-40 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] py-1.5 pl-8 pr-7 text-xs text-[#18181B] placeholder-[#71717A] outline-none focus:border-[#007AFF] focus:bg-white dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5] dark:focus:border-[#0A84FF] dark:focus:bg-[#0D0D10] sm:w-48"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#71717A] hover:text-[#18181B] dark:hover:text-[#F4F4F5]"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            {/* Filter Popover */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setFilterOpen((o) => !o)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  activeFilterCount > 0 || filterOpen
                    ? 'border-[#007AFF] bg-[#007AFF]/10 text-[#007AFF] dark:border-[#0A84FF] dark:text-[#66B2FF]'
                    : 'border-[#E4E4E7] bg-white text-[#18181B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5] dark:hover:bg-[#141418]'
                }`}
              >
                <Filter className="h-3.5 w-3.5" />
                Filter{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
              </button>

              {filterOpen && (
                <div className="absolute right-0 top-10 z-30 w-64 rounded-xl border border-[#E4E4E7] bg-white p-3.5 shadow-xl dark:border-[#202026] dark:bg-[#0D0D10]">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="font-display text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                      Filter Drive Items
                    </span>
                    {activeFilterCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setFilters({ kind: 'all', sizeRange: 'any', dateAdded: 'any' })}
                        className="text-[11px] font-medium text-[#007AFF] hover:underline dark:text-[#66B2FF]"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                  <div className="space-y-2.5 text-xs">
                    <label className="block">
                      <span className="mb-1 block text-[11px] text-[#71717A] dark:text-[#A1A1AA]">File Type</span>
                      <select
                        value={filters.kind}
                        onChange={(e) => setFilters((f) => ({ ...f, kind: e.target.value as DriveKind | 'all' }))}
                        className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-2.5 py-1.5 text-xs text-[#18181B] dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5]"
                      >
                        {KIND_FILTER_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="block">
                      <span className="mb-1 block text-[11px] text-[#71717A] dark:text-[#A1A1AA]">Size Range</span>
                      <select
                        value={filters.sizeRange}
                        onChange={(e) => setFilters((f) => ({ ...f, sizeRange: e.target.value as DriveSizeFilter }))}
                        className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-2.5 py-1.5 text-xs text-[#18181B] dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5]"
                      >
                        <option value="any">Any size</option>
                        <option value="small">Under 1 MB</option>
                        <option value="medium">1 MB – 50 MB</option>
                        <option value="large">Over 50 MB</option>
                      </select>
                    </label>

                    <label className="block">
                      <span className="mb-1 block text-[11px] text-[#71717A] dark:text-[#A1A1AA]">Date Added</span>
                      <select
                        value={filters.dateAdded}
                        onChange={(e) => setFilters((f) => ({ ...f, dateAdded: e.target.value as DriveDateFilter }))}
                        className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-2.5 py-1.5 text-xs text-[#18181B] dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5]"
                      >
                        <option value="any">Any time</option>
                        <option value="today">Last 24 hours</option>
                        <option value="week">Last 7 days</option>
                        <option value="month">Last 30 days</option>
                      </select>
                    </label>
                  </div>
                </div>
              )}
            </div>

            {/* Sort Selector */}
            <div className="flex items-center rounded-lg border border-[#E4E4E7] bg-white dark:border-[#202026] dark:bg-[#0D0D10]">
              <select
                aria-label="Sort Drive items"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as DriveSortBy)}
                className="bg-transparent py-1.5 pl-2.5 pr-1 text-xs font-medium text-[#18181B] outline-none dark:text-[#F4F4F5]"
              >
                <option value="recent" className="dark:bg-[#0D0D10]">Recently Modified</option>
                <option value="name" className="dark:bg-[#0D0D10]">Name</option>
                <option value="size" className="dark:bg-[#0D0D10]">File Size</option>
              </select>
              <button
                type="button"
                onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                title={`Sort direction: ${sortDir === 'asc' ? 'Ascending' : 'Descending'}`}
                className="border-l border-[#E4E4E7] px-2 py-1.5 text-[#71717A] hover:text-[#18181B] dark:border-[#202026] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]"
              >
                {sortDir === 'asc' ? <ArrowDownAZ className="h-3.5 w-3.5" /> : <ArrowUpDown className="h-3.5 w-3.5" />}
              </button>
            </div>

            {scope !== 'trash' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setNewFolderName('');
                    setNewFolderModalOpen(true);
                  }}
                  title="New Folder"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5] dark:hover:bg-[#141418] whitespace-nowrap shrink-0"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  New Folder
                </button>
                <button
                  type="button"
                  onClick={() => folderInputRef.current?.click()}
                  title="Upload Folder (preserves structure)"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5] dark:hover:bg-[#141418] whitespace-nowrap shrink-0"
                >
                  <FolderUp className="h-3.5 w-3.5" />
                  Folder
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#007AFF] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0066D6] dark:bg-[#0A84FF] dark:hover:bg-[#0071E3] whitespace-nowrap shrink-0"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Upload
                </button>
              </>
            )}

            {scope === 'trash' && trashedNodes.length > 0 && (
              <button
                type="button"
                onClick={() => setConfirmEmptyTrash(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#DC2626] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#B91C1C] whitespace-nowrap shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Empty Trash
              </button>
            )}

            {uploadJobs.length > 0 && (
              <button
                type="button"
                onClick={() => setUploadDrawerOpen(!isUploadDrawerOpen)}
                title="Toggle Upload Queue"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#007AFF]/40 bg-[#007AFF]/10 px-2.5 py-1.5 font-mono-tabular text-xs font-medium text-[#007AFF] dark:border-[#0A84FF]/40 dark:text-[#66B2FF]"
              >
                <UploadCloud className="h-3.5 w-3.5" />
                {activeUploadCount > 0 ? activeUploadCount : uploadJobs.length}
              </button>
            )}

            <button
              type="button"
              onClick={() => void refreshLibrary()}
              title="Refresh Drive"
              className="rounded-lg border border-[#E4E4E7] bg-white p-1.5 text-[#71717A] hover:bg-[#F4F4F5] hover:text-[#18181B] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#A1A1AA] dark:hover:bg-[#141418]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => setInspectorOpen((o) => !o)}
              title={inspectorOpen ? 'Hide Inspector' : 'Show Inspector'}
              className={`rounded-lg border p-1.5 transition-colors ${
                inspectorOpen
                  ? 'border-[#007AFF] bg-[#007AFF]/10 text-[#007AFF] dark:border-[#0A84FF] dark:text-[#66B2FF]'
                  : 'border-[#E4E4E7] bg-white text-[#71717A] hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#A1A1AA]'
              }`}
            >
              <PanelRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </header>

        {/* Mobile Scope Switcher */}
        <div className="flex items-center gap-1 overflow-x-auto border-b border-[#E4E4E7] bg-[#F4F4F5] px-3 py-1.5 dark:border-[#202026] dark:bg-[#08080A] md:hidden">
          {(['all', 'recents', 'favorites', 'storage', 'trash'] as DriveScope[]).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                setScope(s);
                setSelectedIds([]);
              }}
              className={`shrink-0 rounded-md px-2.5 py-1 text-xs font-medium capitalize ${
                scope === s
                  ? 'bg-[#007AFF] text-white dark:bg-[#0A84FF]'
                  : 'text-[#71717A] dark:text-[#A1A1AA]'
              }`}
            >
              {s === 'all' ? 'All Files' : s === 'storage' ? 'Storage' : s}
            </button>
          ))}
        </div>

        {/* Multi-Select Contextual Batch Action Bar */}
        {selectedIds.length > 0 && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#007AFF]/25 bg-[#007AFF]/8 px-4 py-2 dark:border-[#0A84FF]/30 dark:bg-[#0A84FF]/12">
            <div className="flex items-center gap-3 text-xs">
              <span className="font-mono-tabular font-semibold text-[#007AFF] dark:text-[#66B2FF]">
                {selectedIds.length} selected
              </span>
              <button
                type="button"
                onClick={() => setSelectedIds(visibleItems.map((i) => i.id))}
                className="font-medium text-[#52525B] hover:text-[#18181B] dark:text-[#D4D4D8] dark:hover:text-[#F4F4F5]"
              >
                Select All ({visibleItems.length})
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="text-[#71717A] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]"
              >
                Clear
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {scope === 'trash' ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      restoreDriveNodes(selectedIds);
                      setSelectedIds([]);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#007AFF] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#0066D6]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Restore
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      permanentlyDeleteNodes(selectedIds);
                      setSelectedIds([]);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#DC2626] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#B91C1C]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete Permanently
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setMoveTargetIds(selectedIds);
                      setMoveDestinationId(null);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E4E7] bg-white px-2.5 py-1 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5]"
                  >
                    <FolderInput className="h-3.5 w-3.5" />
                    Move
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDownloadNodes(selectedNodes)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E4E7] bg-white px-2.5 py-1 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {selectedNodes.length > 1 || selectedNodes[0]?.kind === 'folder' ? 'Download ZIP' : 'Download'}
                  </button>
                  {selectedNodes.length === 1 && (
                    <button
                      type="button"
                      onClick={() => setShareTargetNode(selectedNodes[0])}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E4E7] bg-white px-2.5 py-1 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5]"
                    >
                      <Link2 className="h-3.5 w-3.5 text-[#007AFF] dark:text-[#0A84FF]" />
                      Share Link
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const allFav = selectedNodes.every((n) => n.isFavorite);
                      toggleFavoriteNodes(selectedIds, !allFav);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E4E7] bg-white px-2.5 py-1 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5]"
                  >
                    <Star className="h-3.5 w-3.5 text-[#007AFF] dark:text-[#0A84FF]" />
                    {selectedNodes.every((n) => n.isFavorite) ? 'Unfavorite' : 'Favorite'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      trashDriveNodes(selectedIds);
                      setSelectedIds([]);
                      setFocusedId(null);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#DC2626]/30 bg-[#FEE2E2]/70 px-2.5 py-1 text-xs font-medium text-[#DC2626] hover:bg-[#FEE2E2] dark:border-[#DC2626]/40 dark:bg-[#DC2626]/15 dark:text-[#F87171]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Move to Trash
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {/* Main Finder Viewport */}
        <div
          className="relative min-h-0 flex-1 overflow-auto bg-white dark:bg-[#000000]"
          onClick={() => {
            setSelectedIds([]);
            setContextMenu(null);
          }}
        >
          {isExternalDragging && (
            <div className="pointer-events-none absolute inset-3 z-30 flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-[#007AFF] bg-[#007AFF]/10 backdrop-blur-[2px] dark:border-[#0A84FF] dark:bg-[#0A84FF]/15">
              <UploadCloud className="h-10 w-10 text-[#007AFF] dark:text-[#66B2FF]" />
              <p className="mt-2 font-display text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                Drop files or folders to upload to {breadcrumbs[breadcrumbs.length - 1]?.name || 'Drive Root'}
              </p>
              <p className="mt-0.5 text-xs text-[#71717A] dark:text-[#A1A1AA]">
                Nested folder structure is preserved automatically
              </p>
            </div>
          )}

          {scope === 'storage' ? (
            <StorageAnalyzerView
              driveNodes={driveNodes}
              onOpenFolder={(folderId) => navigateToFolder(folderId)}
              onQuickLook={(node) => setQuickLookNode(node)}
              onShareNode={(node) => setShareTargetNode(node)}
              onTrashNode={(id) => trashDriveNodes([id])}
            />
          ) : viewMode === 'column' && scope === 'all' && !searchQuery && activeFilterCount === 0 ? (
            renderMillerColumns()
          ) : visibleItems.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center p-10 text-center">
              <HardDrive className="h-9 w-9 text-[#71717A]" />
              <h3 className="mt-3 font-display text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                {scope === 'trash'
                  ? 'Trash is empty'
                  : scope === 'favorites'
                    ? 'No favorite items yet'
                    : scope.startsWith('tag:')
                      ? `No items with ${scopeHeading}`
                      : searchQuery || activeFilterCount > 0
                        ? 'No matching files or folders'
                        : 'This folder is empty'}
              </h3>
              <p className="mt-1 max-w-xs text-xs text-[#71717A] dark:text-[#A1A1AA]">
                {scope === 'trash'
                  ? 'Deleted files and folders are held here so you can restore or permanently erase them.'
                  : scope === 'favorites'
                    ? 'Click the star icon or right-click any file to pin it to Favorites.'
                    : scope.startsWith('tag:')
                      ? 'Right-click any file or use the Inspector to apply color tags.'
                      : 'Drag and drop files or folders here, or use the Upload button above.'}
              </p>
              {scope === 'all' && !searchQuery && activeFilterCount === 0 && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#007AFF] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0066D6]"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Upload Files
                </button>
              )}
            </div>
          ) : viewMode === 'icon' ? (
            <div className="grid grid-cols-2 gap-3 p-5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
              {visibleItems.map((node) => {
                const isSelected = selectedIds.includes(node.id);
                const isDropOver = dropTargetFolderId === node.id;
                return (
                  <div
                    key={node.id}
                    draggable={!node.isTrashed}
                    onDragStart={() => {
                      const idsToDrag = isSelected ? selectedIds : [node.id];
                      setDraggingNodeIds(idsToDrag);
                    }}
                    onDragEnd={() => {
                      setDraggingNodeIds([]);
                      setDropTargetFolderId(null);
                    }}
                    onDragOver={(e) => {
                      if (node.kind === 'folder' && !node.isTrashed) {
                        e.preventDefault();
                        e.stopPropagation();
                        setDropTargetFolderId(node.id);
                      }
                    }}
                    onDragLeave={() => setDropTargetFolderId((prev) => (prev === node.id ? null : prev))}
                    onDrop={(e) => {
                      if (node.kind === 'folder' && !node.isTrashed) {
                        void handleDropOnCanvas(e, node.id);
                      }
                    }}
                    onClick={(e) => handleItemSelect(node, e)}
                    onContextMenu={(e) => handleContextMenu(node, e)}
                    onDoubleClick={() => handleItemDoubleClick(node)}
                    className={`group relative flex cursor-pointer flex-col items-center rounded-xl p-3 text-center transition-colors select-none ${
                      isDropOver
                        ? 'bg-[#007AFF]/15 ring-2 ring-[#007AFF]'
                        : isSelected
                          ? 'bg-[#007AFF]/12 ring-1 ring-[#007AFF]/50 dark:bg-[#0A84FF]/18 dark:ring-[#0A84FF]/60'
                          : 'hover:bg-[#F4F4F5] dark:hover:bg-[#0D0D10]'
                    }`}
                  >
                    <button
                      type="button"
                      aria-label={`Select ${node.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setFocusedId(node.id);
                        setSelectedIds((prev) =>
                          prev.includes(node.id) ? prev.filter((id) => id !== node.id) : [...prev, node.id]
                        );
                      }}
                      className={`absolute left-2 top-2 flex h-4 w-4 items-center justify-center rounded border transition-opacity ${
                        isSelected
                          ? 'border-[#007AFF] bg-[#007AFF] text-white opacity-100'
                          : 'border-[#D4D4D8] bg-white/90 text-transparent opacity-0 group-hover:opacity-100 dark:border-[#2C2C34] dark:bg-[#0D0D10]'
                      }`}
                    >
                      <Check className="h-3 w-3" />
                    </button>

                    {!node.isTrashed && (
                      <button
                        type="button"
                        aria-label={node.isFavorite ? 'Remove favorite' : 'Favorite'}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleFavoriteNodes([node.id]);
                        }}
                        className={`absolute right-2 top-2 rounded p-0.5 transition-opacity ${
                          node.isFavorite
                            ? 'text-[#007AFF] opacity-100 dark:text-[#0A84FF]'
                            : 'text-[#A1A1AA] opacity-0 hover:text-[#007AFF] group-hover:opacity-100 dark:hover:text-[#0A84FF]'
                        }`}
                      >
                        <Star className={`h-3.5 w-3.5 ${node.isFavorite ? 'fill-[#007AFF] dark:fill-[#0A84FF]' : ''}`} />
                      </button>
                    )}

                    <div className="my-2 flex h-18 items-center justify-center">
                      <FinderThumbnail
                        node={node}
                        size="lg"
                        childCount={node.kind === 'folder' ? getChildCount(node.id) : undefined}
                      />
                    </div>

                    <div
                      className={`mt-1 flex max-w-full items-center justify-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium leading-snug ${
                        isSelected
                          ? 'bg-[#007AFF] text-white dark:bg-[#0A84FF]'
                          : 'text-[#18181B] dark:text-[#F4F4F5]'
                      }`}
                    >
                      <TagDots tags={node.tags} />
                      <span className="line-clamp-2 break-words">{node.name}</span>
                    </div>
                    <p className="mt-0.5 font-mono-tabular text-[11px] text-[#71717A]">
                      {node.kind === 'folder' ? `${getChildCount(node.id)} items` : formatBytes(node.size)}
                    </p>
                  </div>
                );
              })}
            </div>
          ) : (
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-[#E4E4E7] bg-[#FAFAFA] text-[11px] font-medium text-[#71717A] dark:border-[#202026] dark:bg-[#08080A] dark:text-[#A1A1AA]">
                <tr>
                  <th className="w-8 px-3 py-2">
                    <input
                      type="checkbox"
                      aria-label="Select all items"
                      checked={visibleItems.length > 0 && selectedIds.length === visibleItems.length}
                      onChange={(e) => setSelectedIds(e.target.checked ? visibleItems.map((i) => i.id) : [])}
                      className="h-3.5 w-3.5 rounded accent-[#007AFF]"
                    />
                  </th>
                  <th className="px-2 py-2">Name</th>
                  <th className="hidden px-3 py-2 sm:table-cell">Date Modified</th>
                  <th className="px-3 py-2 text-right">Size</th>
                  <th className="hidden px-3 py-2 md:table-cell">Kind</th>
                  <th className="w-36 px-3 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFEFEF] dark:divide-[#18181C]">
                {visibleItems.map((node) => {
                  const isSelected = selectedIds.includes(node.id);
                  const isDropOver = dropTargetFolderId === node.id;
                  return (
                    <tr
                      key={node.id}
                      draggable={!node.isTrashed}
                      onDragStart={() => setDraggingNodeIds(isSelected ? selectedIds : [node.id])}
                      onDragEnd={() => {
                        setDraggingNodeIds([]);
                        setDropTargetFolderId(null);
                      }}
                      onDragOver={(e) => {
                        if (node.kind === 'folder' && !node.isTrashed) {
                          e.preventDefault();
                          e.stopPropagation();
                          setDropTargetFolderId(node.id);
                        }
                      }}
                      onDragLeave={() => setDropTargetFolderId((prev) => (prev === node.id ? null : prev))}
                      onDrop={(e) => {
                        if (node.kind === 'folder' && !node.isTrashed) {
                          void handleDropOnCanvas(e, node.id);
                        }
                      }}
                      onClick={(e) => handleItemSelect(node, e)}
                      onContextMenu={(e) => handleContextMenu(node, e)}
                      onDoubleClick={() => handleItemDoubleClick(node)}
                      className={`group h-10 cursor-pointer transition-colors ${
                        isDropOver
                          ? 'bg-[#007AFF]/18 ring-1 ring-inset ring-[#007AFF]'
                          : isSelected
                            ? 'bg-[#007AFF]/12 dark:bg-[#0A84FF]/18'
                            : 'hover:bg-[#FAFAFA] dark:hover:bg-[#0D0D10]'
                      }`}
                    >
                      <td className="px-3" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => {
                            setFocusedId(node.id);
                            setSelectedIds((prev) =>
                              prev.includes(node.id) ? prev.filter((id) => id !== node.id) : [...prev, node.id]
                            );
                          }}
                          className="h-3.5 w-3.5 rounded accent-[#007AFF]"
                        />
                      </td>
                      <td className="max-w-[300px] px-2">
                        <div className="flex items-center gap-2.5">
                          <FinderThumbnail node={node} size="sm" />
                          <span className="truncate font-medium text-[#18181B] dark:text-[#F4F4F5]">{node.name}</span>
                          <TagDots tags={node.tags} />
                          {node.isFavorite && !node.isTrashed && (
                            <Star className="h-3 w-3 shrink-0 fill-[#007AFF] text-[#007AFF] dark:fill-[#0A84FF] dark:text-[#0A84FF]" />
                          )}
                        </div>
                      </td>
                      <td className="hidden px-3 font-mono-tabular text-[#71717A] dark:text-[#A1A1AA] sm:table-cell">
                        {formatDateShort(node.updatedAt)}
                      </td>
                      <td className="px-3 text-right font-mono-tabular text-[#71717A] dark:text-[#A1A1AA]">
                        {node.kind === 'folder' ? `${getChildCount(node.id)} items` : formatBytes(node.size)}
                      </td>
                      <td className="hidden px-3 text-[#71717A] md:table-cell">
                        {getKindLabel(node.kind, node.extension)}
                      </td>
                      <td className="px-3 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center justify-end gap-0.5">
                          {node.isTrashed ? (
                            <>
                              <button
                                type="button"
                                onClick={() => restoreDriveNodes([node.id])}
                                title="Restore"
                                className="rounded p-1.5 text-[#007AFF] hover:bg-[#007AFF]/10 dark:text-[#66B2FF]"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => permanentlyDeleteNodes([node.id])}
                                title="Delete permanently"
                                className="rounded p-1.5 text-[#DC2626] hover:bg-[#FEE2E2] dark:text-[#F87171] dark:hover:bg-[#DC2626]/20"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          ) : (
                            <>
                              {node.kind !== 'folder' && (
                                <button
                                  type="button"
                                  onClick={() => setQuickLookNode(node)}
                                  title="Quick Look Preview"
                                  className="rounded p-1.5 text-[#71717A] hover:bg-[#EAEAEA] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:bg-[#1C1C22] dark:hover:text-[#F4F4F5]"
                                >
                                  <Eye className="h-3.5 w-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setRenameTarget(node);
                                  setRenameValue(node.name);
                                }}
                                title="Rename"
                                className="rounded p-1.5 text-[#71717A] hover:bg-[#EAEAEA] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:bg-[#1C1C22] dark:hover:text-[#F4F4F5]"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDownloadNodes([node])}
                                title={node.kind === 'folder' ? 'Download folder as ZIP' : 'Download'}
                                className="rounded p-1.5 text-[#71717A] hover:bg-[#EAEAEA] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:bg-[#1C1C22] dark:hover:text-[#F4F4F5]"
                              >
                                <Download className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => trashDriveNodes([node.id])}
                                title="Move to Trash"
                                className="rounded p-1.5 text-[#71717A] hover:bg-[#FEE2E2] hover:text-[#DC2626] dark:text-[#A1A1AA] dark:hover:bg-[#DC2626]/20 dark:hover:text-[#F87171]"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Bottom Finder Status Bar */}
        <footer className="flex shrink-0 items-center justify-between border-t border-[#E4E4E7] bg-[#FAFAFA] px-4 py-1.5 text-[11px] text-[#71717A] dark:border-[#202026] dark:bg-[#08080A] dark:text-[#A1A1AA]">
          <span className="font-mono-tabular">
            {visibleItems.length} {visibleItems.length === 1 ? 'item' : 'items'}
            {selectedIds.length > 0 ? ` · ${selectedIds.length} selected` : ''}
          </span>
        </footer>
      </div>

      {/* Right-Hand Finder Inspector */}
      {inspectorOpen && (
        <aside className="hidden w-72 shrink-0 flex-col border-l border-[#E4E4E7] bg-[#FAFAFA] dark:border-[#202026] dark:bg-[#08080A] xl:flex">
          <div className="flex items-center justify-between border-b border-[#E4E4E7] px-4 py-3 dark:border-[#202026]">
            <span className="font-display text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">Inspector</span>
            <button
              type="button"
              onClick={() => setInspectorOpen(false)}
              aria-label="Close Inspector"
              className="rounded p-1 text-[#71717A] hover:bg-[#EAEAEA] hover:text-[#18181B] dark:hover:bg-[#141418] dark:hover:text-[#F4F4F5]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {focusedNode ? (
            <div className="flex-1 overflow-y-auto p-4">
              <div className="flex flex-col items-center rounded-xl border border-[#E4E4E7] bg-white p-5 text-center dark:border-[#202026] dark:bg-[#0D0D10]">
                <FinderThumbnail
                  node={focusedNode}
                  size="xl"
                  childCount={focusedNode.kind === 'folder' ? getChildCount(focusedNode.id) : undefined}
                />
                <h3 className="mt-3 break-all font-display text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                  {focusedNode.name}
                </h3>
                <p className="mt-0.5 font-mono-tabular text-[11px] text-[#71717A]">
                  {getKindLabel(focusedNode.kind, focusedNode.extension)}
                </p>

                <div className="mt-4 flex w-full flex-wrap justify-center gap-1.5">
                  {!focusedNode.isTrashed && focusedNode.kind !== 'folder' && (
                    <button
                      type="button"
                      onClick={() => setQuickLookNode(focusedNode)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#007AFF] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#0066D6] dark:bg-[#0A84FF]"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Preview
                    </button>
                  )}
                  {!focusedNode.isTrashed && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleDownloadNodes([focusedNode])}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-2.5 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#141418] dark:text-[#F4F4F5]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        {focusedNode.kind === 'folder' ? 'ZIP' : 'Download'}
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleFavoriteNodes([focusedNode.id])}
                        title={focusedNode.isFavorite ? 'Remove favorite' : 'Favorite'}
                        className="rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-1.5 text-[#71717A] hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#141418]"
                      >
                        <Star className={`h-3.5 w-3.5 ${focusedNode.isFavorite ? 'fill-[#007AFF] text-[#007AFF] dark:fill-[#0A84FF] dark:text-[#0A84FF]' : ''}`} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setShareTargetNode(focusedNode)}
                        title="Create expiring share link"
                        className="rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-1.5 text-[#71717A] hover:bg-[#F4F4F5] hover:text-[#007AFF] dark:border-[#202026] dark:bg-[#141418] dark:hover:text-[#66B2FF]"
                      >
                        <Link2 className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Finder Color Tags Editor */}
              {!focusedNode.isTrashed && (
                <div className="mt-4 border-t border-[#E4E4E7] pt-4 dark:border-[#202026]">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="flex items-center gap-1.5 font-display text-[11px] font-semibold text-[#71717A] dark:text-[#A1A1AA]">
                      <Tag className="h-3 w-3" />
                      Finder Tags
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {FINDER_TAGS.map((tag) => {
                      const active = (focusedNode.tags || []).includes(tag.id);
                      return (
                        <button
                          key={tag.id}
                          type="button"
                          onClick={() => toggleNodeTag([focusedNode.id], tag.id)}
                          title={`${active ? 'Remove' : 'Add'} ${tag.label} tag`}
                          className={`flex h-7 w-7 items-center justify-center rounded-full border transition-transform hover:scale-105 ${
                            active
                              ? 'border-[#18181B] bg-[#F4F4F5] dark:border-white dark:bg-[#1C1C22]'
                              : 'border-[#E4E4E7] bg-white dark:border-[#202026] dark:bg-[#0D0D10]'
                          }`}
                        >
                          <span
                            className={`h-3.5 w-3.5 rounded-full ${active ? 'ring-2 ring-white/30' : 'opacity-65'}`}
                            style={{ backgroundColor: tag.dot }}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Information Table */}
              <div className="mt-4 space-y-2 border-t border-[#E4E4E7] pt-4 text-xs dark:border-[#202026]">
                <p className="font-display text-[11px] font-semibold text-[#71717A] dark:text-[#A1A1AA]">Information</p>
                <dl className="space-y-2">
                  <div className="flex justify-between gap-3">
                    <dt className="text-[#71717A]">Kind</dt>
                    <dd className="text-right font-medium text-[#18181B] dark:text-[#F4F4F5]">
                      {getKindLabel(focusedNode.kind, focusedNode.extension)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-[#71717A]">Size</dt>
                    <dd className="text-right font-mono-tabular font-medium text-[#18181B] dark:text-[#F4F4F5]">
                      {focusedNode.kind === 'folder'
                        ? `${getChildCount(focusedNode.id)} items`
                        : formatBytes(focusedNode.size)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-[#71717A]">Where</dt>
                    <dd className="truncate text-right font-mono-tabular text-[#18181B] dark:text-[#F4F4F5]">
                      /{getNodePath(focusedNode.parentId, driveNodes).map((p) => p.name).join('/') || 'Drive'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-[#71717A]">Created</dt>
                    <dd className="text-right font-mono-tabular text-[#18181B] dark:text-[#F4F4F5]">
                      {formatDateShort(focusedNode.createdAt)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-[#71717A]">Modified</dt>
                    <dd className="text-right font-mono-tabular text-[#18181B] dark:text-[#F4F4F5]">
                      {formatDateTime(focusedNode.updatedAt)}
                    </dd>
                  </div>
                  {focusedNode.dimensions && (
                    <div className="flex justify-between gap-3">
                      <dt className="text-[#71717A]">Details</dt>
                      <dd className="text-right font-mono-tabular text-[#18181B] dark:text-[#F4F4F5]">
                        {focusedNode.dimensions}
                      </dd>
                    </div>
                  )}
                  {focusedNode.duration && (
                    <div className="flex justify-between gap-3">
                      <dt className="text-[#71717A]">Duration</dt>
                      <dd className="text-right font-mono-tabular text-[#18181B] dark:text-[#F4F4F5]">
                        {formatDuration(focusedNode.duration)}
                      </dd>
                    </div>
                  )}
                </dl>
              </div>

              {/* Inspector Quick File Management */}
              <div className="mt-5 space-y-1.5 border-t border-[#E4E4E7] pt-4 dark:border-[#202026]">
                {focusedNode.isTrashed ? (
                  <>
                    <button
                      type="button"
                      onClick={() => restoreDriveNodes([focusedNode.id])}
                      className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#007AFF] px-3 py-2 text-xs font-medium text-white hover:bg-[#0066D6]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Restore Item
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        permanentlyDeleteNodes([focusedNode.id]);
                        setFocusedId(null);
                      }}
                      className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#DC2626]/30 bg-[#FEE2E2]/60 px-3 py-2 text-xs font-medium text-[#DC2626] hover:bg-[#FEE2E2] dark:bg-[#DC2626]/15 dark:text-[#F87171]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete Permanently
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setRenameTarget(focusedNode);
                        setRenameValue(focusedNode.name);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg border border-[#E4E4E7] bg-white px-3 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5] dark:hover:bg-[#141418]"
                    >
                      <Pencil className="h-3.5 w-3.5 text-[#71717A]" />
                      Rename Item
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMoveTargetIds([focusedNode.id]);
                        setMoveDestinationId(focusedNode.parentId);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg border border-[#E4E4E7] bg-white px-3 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5] dark:hover:bg-[#141418]"
                    >
                      <FolderInput className="h-3.5 w-3.5 text-[#71717A]" />
                      Move to Folder
                    </button>
                    <button
                      type="button"
                      onClick={() => setShareTargetNode(focusedNode)}
                      className="flex w-full items-center justify-between gap-2 rounded-lg border border-[#E4E4E7] bg-white px-3 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:bg-[#0D0D10] dark:text-[#F4F4F5] dark:hover:bg-[#141418]"
                    >
                      <span className="flex items-center gap-2">
                        <Link2 className="h-3.5 w-3.5 text-[#007AFF] dark:text-[#0A84FF]" />
                        Share Link…
                      </span>
                      {shareLinks.filter((l) => l.nodeId === focusedNode.id).length > 0 && (
                        <span className="font-mono-tabular text-[10px] text-[#007AFF] dark:text-[#66B2FF]">
                          {shareLinks.filter((l) => l.nodeId === focusedNode.id).length} active
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        trashDriveNodes([focusedNode.id]);
                        setFocusedId(null);
                        setSelectedIds([]);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg border border-[#DC2626]/25 bg-white px-3 py-1.5 text-xs font-medium text-[#DC2626] hover:bg-[#FEE2E2]/60 dark:border-[#DC2626]/35 dark:bg-[#0D0D10] dark:text-[#F87171] dark:hover:bg-[#DC2626]/15"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Move to Trash
                    </button>
                  </>
                )}
              </div>
            </div>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
              <Eye className="h-6 w-6 text-[#71717A]" />
              <p className="mt-2 font-display text-xs font-medium text-[#71717A]">
                Select an item to inspect
              </p>
            </div>
          )}
        </aside>
      )}

      {/* Native macOS-style Right-Click Context Menu */}
      {contextMenu && (
        <div
          onClick={(e) => e.stopPropagation()}
          style={{ left: contextMenu.x, top: contextMenu.y }}
          className="fixed z-50 w-52 rounded-xl border border-[#E4E4E7] bg-white/95 p-1.5 text-xs shadow-2xl backdrop-blur-md dark:border-[#282830] dark:bg-[#0D0D10]/95"
        >
          {contextMenu.node.isTrashed ? (
            <>
              <button
                type="button"
                onClick={() => {
                  restoreDriveNodes([contextMenu.node.id]);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[#18181B] hover:bg-[#007AFF] hover:text-white dark:text-[#F4F4F5]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Put Back (Restore)
              </button>
              <button
                type="button"
                onClick={() => {
                  permanentlyDeleteNodes([contextMenu.node.id]);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[#DC2626] hover:bg-[#DC2626] hover:text-white dark:text-[#F87171]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete Permanently
              </button>
            </>
          ) : (
            <>
              {contextMenu.node.kind === 'folder' ? (
                <button
                  type="button"
                  onClick={() => {
                    navigateToFolder(contextMenu.node.id);
                    setContextMenu(null);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-[#18181B] hover:bg-[#007AFF] hover:text-white dark:text-[#F4F4F5]"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  Open Folder
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setQuickLookNode(contextMenu.node);
                    setContextMenu(null);
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left font-medium text-[#18181B] hover:bg-[#007AFF] hover:text-white dark:text-[#F4F4F5]"
                >
                  <span className="flex items-center gap-2">
                    <Eye className="h-3.5 w-3.5" />
                    Quick Look
                  </span>
                  <span className="font-mono-tabular text-[10px] opacity-60">Space</span>
                </button>
              )}

              <div className="my-1 border-t border-[#E4E4E7] dark:border-[#202026]" />

              <button
                type="button"
                onClick={() => {
                  setRenameTarget(contextMenu.node);
                  setRenameValue(contextMenu.node.name);
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[#18181B] hover:bg-[#007AFF] hover:text-white dark:text-[#F4F4F5]"
              >
                <span className="flex items-center gap-2">
                  <Pencil className="h-3.5 w-3.5" />
                  Rename
                </span>
                <span className="font-mono-tabular text-[10px] opacity-60">↵</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const targets = selectedIds.includes(contextMenu.node.id) ? selectedIds : [contextMenu.node.id];
                  setMoveTargetIds(targets);
                  setMoveDestinationId(contextMenu.node.parentId);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[#18181B] hover:bg-[#007AFF] hover:text-white dark:text-[#F4F4F5]"
              >
                <FolderInput className="h-3.5 w-3.5" />
                Move to Folder…
              </button>

              <button
                type="button"
                onClick={() => {
                  const targets = selectedIds.includes(contextMenu.node.id) ? selectedNodes : [contextMenu.node];
                  void handleDownloadNodes(targets);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[#18181B] hover:bg-[#007AFF] hover:text-white dark:text-[#F4F4F5]"
              >
                <Download className="h-3.5 w-3.5" />
                {contextMenu.node.kind === 'folder' || selectedIds.length > 1 ? 'Download as ZIP' : 'Download File'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setShareTargetNode(contextMenu.node);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[#18181B] hover:bg-[#007AFF] hover:text-white dark:text-[#F4F4F5]"
              >
                <Link2 className="h-3.5 w-3.5" />
                Share Link…
              </button>

              <button
                type="button"
                onClick={() => {
                  toggleFavoriteNodes([contextMenu.node.id]);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[#18181B] hover:bg-[#007AFF] hover:text-white dark:text-[#F4F4F5]"
              >
                <Star className={`h-3.5 w-3.5 ${contextMenu.node.isFavorite ? 'fill-[#007AFF] text-[#007AFF] dark:fill-[#0A84FF] dark:text-[#0A84FF]' : ''}`} />
                {contextMenu.node.isFavorite ? 'Remove from Favorites' : 'Add to Favorites'}
              </button>

              <div className="my-1 border-t border-[#E4E4E7] dark:border-[#202026]" />

              <div className="px-2.5 py-1.5">
                <p className="mb-1.5 text-[10px] font-medium text-[#71717A]">Tags</p>
                <div className="flex items-center gap-2">
                  {FINDER_TAGS.map((tag) => {
                    const has = (contextMenu.node.tags || []).includes(tag.id);
                    return (
                      <button
                        key={tag.id}
                        type="button"
                        onClick={() => {
                          const targets = selectedIds.includes(contextMenu.node.id) ? selectedIds : [contextMenu.node.id];
                          toggleNodeTag(targets, tag.id);
                          setContextMenu(null);
                        }}
                        title={tag.label}
                        className={`flex h-5 w-5 items-center justify-center rounded-full transition-transform hover:scale-110 ${
                          has ? 'ring-2 ring-[#18181B] dark:ring-white' : ''
                        }`}
                        style={{ backgroundColor: tag.dot }}
                      />
                    );
                  })}
                </div>
              </div>

              <div className="my-1 border-t border-[#E4E4E7] dark:border-[#202026]" />

              <button
                type="button"
                onClick={() => {
                  const targets = selectedIds.includes(contextMenu.node.id) ? selectedIds : [contextMenu.node.id];
                  trashDriveNodes(targets);
                  setSelectedIds([]);
                  setFocusedId(null);
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[#DC2626] hover:bg-[#DC2626] hover:text-white dark:text-[#F87171]"
              >
                <span className="flex items-center gap-2">
                  <Trash2 className="h-3.5 w-3.5" />
                  Move to Trash
                </span>
                <span className="font-mono-tabular text-[10px] opacity-60">⌫</span>
              </button>
            </>
          )}
        </div>
      )}

      {/* Quick Look Overlay */}
      {syncedQuickLookNode && (
        <QuickLookModal
          node={syncedQuickLookNode}
          siblings={visibleItems}
          onNavigate={(next) => {
            setQuickLookNode(next);
            setFocusedId(next.id);
            setSelectedIds([next.id]);
          }}
          onToggleFavorite={(id) => toggleFavoriteNodes([id])}
          onShare={(n) => setShareTargetNode(n)}
          onClose={() => setQuickLookNode(null)}
        />
      )}

      {/* Expiring Share Links Modal */}
      {shareTargetNode && (
        <ShareLinkModal node={shareTargetNode} onClose={() => setShareTargetNode(null)} />
      )}

      <UploadQueueDrawer />

      {/* New Folder Modal */}
      {newFolderModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={() => setNewFolderModalOpen(false)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              if (!newFolderName.trim()) return;
              createDriveFolder(scope === 'all' ? currentFolderId : null, newFolderName);
              setNewFolderModalOpen(false);
            }}
            className="w-full max-w-sm rounded-2xl border border-[#E4E4E7] bg-white p-5 shadow-2xl dark:border-[#202026] dark:bg-[#0D0D10]"
          >
            <h3 className="font-display text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">New Folder</h3>
            <p className="mt-1 text-xs text-[#71717A] dark:text-[#A1A1AA]">
              Create inside {breadcrumbs[breadcrumbs.length - 1]?.name || 'Drive Root'}.
            </p>
            <input
              autoFocus
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Folder name"
              className="mt-3 w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-2 text-sm text-[#18181B] outline-none focus:border-[#007AFF] focus:bg-white dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5]"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewFolderModalOpen(false)}
                className="rounded-lg border border-[#E4E4E7] px-3 py-1.5 text-xs font-medium text-[#52525B] hover:bg-[#F4F4F5] dark:border-[#202026] dark:text-[#A1A1AA] dark:hover:bg-[#141418]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#007AFF] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0066D6]"
              >
                Create Folder
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Rename Modal */}
      {renameTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={() => setRenameTarget(null)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              if (!renameValue.trim()) return;
              renameDriveNode(renameTarget.id, renameValue);
              setRenameTarget(null);
            }}
            className="w-full max-w-sm rounded-2xl border border-[#E4E4E7] bg-white p-5 shadow-2xl dark:border-[#202026] dark:bg-[#0D0D10]"
          >
            <h3 className="font-display text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">Rename Item</h3>
            <input
              autoFocus
              type="text"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              className="mt-3 w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-2 text-sm text-[#18181B] outline-none focus:border-[#007AFF] focus:bg-white dark:border-[#202026] dark:bg-[#000000] dark:text-[#F4F4F5]"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="rounded-lg border border-[#E4E4E7] px-3 py-1.5 text-xs font-medium text-[#52525B] dark:border-[#202026] dark:text-[#A1A1AA]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#007AFF] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0066D6]"
              >
                Save Name
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Move to Folder Modal */}
      {moveTargetIds && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={() => setMoveTargetIds(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-[#E4E4E7] bg-white p-5 shadow-2xl dark:border-[#202026] dark:bg-[#0D0D10]"
          >
            <h3 className="font-display text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
              Move {moveTargetIds.length} {moveTargetIds.length === 1 ? 'Item' : 'Items'}
            </h3>
            <p className="mt-1 text-xs text-[#71717A] dark:text-[#A1A1AA]">Choose a destination folder in Drive.</p>

            <div className="mt-3 max-h-60 space-y-1 overflow-y-auto rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-2 dark:border-[#202026] dark:bg-[#000000]">
              <button
                type="button"
                onClick={() => setMoveDestinationId(null)}
                className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium ${
                  moveDestinationId === null
                    ? 'bg-[#007AFF] text-white'
                    : 'text-[#18181B] hover:bg-white dark:text-[#F4F4F5] dark:hover:bg-[#141418]'
                }`}
              >
                <HardDrive className="h-3.5 w-3.5" />
                Drive Root
              </button>
              {activeNodes
                .filter(
                  (n) =>
                    n.kind === 'folder' &&
                    !moveTargetIds.includes(n.id) &&
                    !moveTargetIds.some((srcId) => isDescendantOf(n.id, srcId, driveNodes))
                )
                .map((folder) => {
                  const fullPath = getNodePath(folder.id, driveNodes)
                    .map((p) => p.name)
                    .join(' / ');
                  return (
                    <button
                      key={folder.id}
                      type="button"
                      onClick={() => setMoveDestinationId(folder.id)}
                      className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium ${
                        moveDestinationId === folder.id
                          ? 'bg-[#007AFF] text-white'
                          : 'text-[#18181B] hover:bg-white dark:text-[#F4F4F5] dark:hover:bg-[#141418]'
                      }`}
                    >
                      <FinderThumbnail node={folder} size="sm" />
                      <span className="truncate">{fullPath}</span>
                    </button>
                  );
                })}
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setMoveTargetIds(null)}
                className="rounded-lg border border-[#E4E4E7] px-3 py-1.5 text-xs font-medium text-[#52525B] dark:border-[#202026] dark:text-[#A1A1AA]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  moveDriveNodes(moveTargetIds, moveDestinationId);
                  setMoveTargetIds(null);
                  setSelectedIds([]);
                }}
                className="rounded-lg bg-[#007AFF] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0066D6]"
              >
                Move Here
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Empty Trash Confirmation Modal */}
      {confirmEmptyTrash && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={() => setConfirmEmptyTrash(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-[#E4E4E7] bg-white p-5 shadow-2xl dark:border-[#202026] dark:bg-[#0D0D10]"
          >
            <h3 className="font-display text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
              Empty Trash Permanently?
            </h3>
            <p className="mt-1.5 text-xs text-[#71717A] dark:text-[#A1A1AA]">
              All {trashedNodes.length} items in Trash and their nested contents will be permanently erased. This action cannot be undone.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmEmptyTrash(false)}
                className="rounded-lg border border-[#E4E4E7] px-3 py-1.5 text-xs font-medium text-[#52525B] dark:border-[#202026] dark:text-[#A1A1AA]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  emptyTrash();
                  setConfirmEmptyTrash(false);
                  setSelectedIds([]);
                  setFocusedId(null);
                }}
                className="rounded-lg bg-[#DC2626] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#B91C1C]"
              >
                Empty Trash
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
