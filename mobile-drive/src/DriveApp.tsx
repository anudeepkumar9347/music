import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Linking,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { FileIcon } from './components/FileIcon';
import { DriveFolder, DriveItemRef, DriveMedia, DriveStats, DriveTrashItem, driveApi, formatDriveBytes } from './driveApi';
import { colors } from './theme';

type Tab = 'Home' | 'Files' | 'Favorites' | 'Search' | 'Trash';
type Breadcrumb = { id: number | null; name: string };
type RenameTarget = DriveFolder | DriveMedia;
type TransferEntry = {
  id: string;
  name: string;
  uri: string;
  size: number;
  folderId: number | null;
  status: 'queued' | 'uploading' | 'failed' | 'complete' | 'cancelled';
  progress: number;
  error: string;
  uploadId: string;
};

function isTransferEntry(value: unknown): value is TransferEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Record<string, unknown>;
  return typeof entry.id === 'string'
    && typeof entry.name === 'string'
    && typeof entry.uri === 'string'
    && typeof entry.size === 'number'
    && (entry.folderId === null || typeof entry.folderId === 'number')
    && typeof entry.uploadId === 'string'
    && typeof entry.progress === 'number'
    && typeof entry.error === 'string'
    && ['queued', 'uploading', 'failed', 'complete', 'cancelled'].includes(String(entry.status));
}

const RECENTS_KEY = 'mobile-drive.recent-ids';
const TRANSFERS_KEY = 'mobile-drive.resumable-transfers';

function mimeTypeFor(item: DriveMedia): string {
  if (item.mime && item.mime !== 'application/octet-stream') return item.mime;
  const extension = item.name.split('.').pop()?.toLowerCase() || '';
  const mimeByExtension: Record<string, string> = {
    bmp: 'image/bmp',
    csv: 'text/csv',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    gif: 'image/gif',
    heic: 'image/heic',
    jpeg: 'image/jpeg',
    jpg: 'image/jpeg',
    pdf: 'application/pdf',
    png: 'image/png',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    rtf: 'application/rtf',
    svg: 'image/svg+xml',
    txt: 'text/plain',
    webp: 'image/webp',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  };
  return mimeByExtension[extension] || 'application/octet-stream';
}

function isImageFile(item: DriveMedia): boolean {
  return (item.mime?.startsWith('image/') === true && item.mime !== 'image/svg+xml')
    || /^(bmp|gif|heic|jpe?g|png|webp)$/i.test(item.name.split('.').pop() || '');
}

function driveFileType(item: DriveMedia): string {
  const extension = item.name.split('.').pop()?.toLowerCase() || '';
  if (item.mime?.startsWith('image/') || /^(bmp|gif|heic|jpe?g|png|svg|tiff?|webp)$/.test(extension)) return 'image';
  if (/^(aep|ai|css|csv|doc|docx|eps|gltf|html|js|json|obj|pdf|ppt|pptx|prproj|psd|sql|txt|xls|xlsx)$/.test(extension)) return 'document';
  if (item.mime?.startsWith('video/') || /^(mov|mp4)$/.test(extension)) return 'video';
  if (item.mime?.startsWith('audio/') || /^(mp3|wav)$/.test(extension)) return 'audio';
  if (/^(zip|rar|7z|tar|gz)$/.test(extension)) return 'archive';
  return 'other';
}

export default function DriveApp() {
  return <SafeAreaProvider><FileManager /></SafeAreaProvider>;
}

function FileManager() {
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<Tab>('Home');
  const [media, setMedia] = useState<DriveMedia[]>([]);
  const [folders, setFolders] = useState<DriveFolder[]>([]);
  const [favorites, setFavorites] = useState<DriveMedia[]>([]);
  const [trashItems, setTrashItems] = useState<DriveTrashItem[]>([]);
  const [stats, setStats] = useState<DriveStats | null>(null);
  const [path, setPath] = useState<Breadcrumb[]>([{ id: null, name: 'My Drive' }]);
  const [query, setQuery] = useState('');
  const [serverResults, setServerResults] = useState<DriveMedia[]>([]);
  const [useGrid, setUseGrid] = useState(true);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [nameDialog, setNameDialog] = useState<'folder' | 'rename' | null>(null);
  const [nameValue, setNameValue] = useState('');
  const [renameTarget, setRenameTarget] = useState<RenameTarget | null>(null);
  const [preview, setPreview] = useState<DriveMedia | null>(null);
  const [recentIds, setRecentIds] = useState<number[]>([]);
  const [moveTarget, setMoveTarget] = useState<RenameTarget | null>(null);
  const [moveFolderId, setMoveFolderId] = useState<number | null>(null);
  const [actionTarget, setActionTarget] = useState<RenameTarget | null>(null);
  const [selection, setSelection] = useState<string[]>([]);
  const [typeFilter, setTypeFilter] = useState('all');
  const [sizeFilter, setSizeFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('all');
  const [bulkMoveOpen, setBulkMoveOpen] = useState(false);
  const [bulkMoveFolderId, setBulkMoveFolderId] = useState<number | null>(null);
  const [emptyTrashPrompt, setEmptyTrashPrompt] = useState(false);
  const [emptyTrashValue, setEmptyTrashValue] = useState('');
  const [transfers, setTransfers] = useState<TransferEntry[]>([]);
  const [transferBusy, setTransferBusy] = useState(false);
  const [transfersLoaded, setTransfersLoaded] = useState(false);
  const transferActive = useRef(false);
  const transferController = useRef<AbortController | null>(null);

  const currentFolderId = path[path.length - 1]?.id ?? null;
  const currentFolderName = path[path.length - 1]?.name ?? 'My Drive';
  const childFolders = useMemo(() => folders.filter((folder) => folder.parent_id === currentFolderId), [folders, currentFolderId]);
  const childMedia = useMemo(() => media.filter((item) => (item.folder_id ?? null) === currentFolderId), [media, currentFolderId]);
  const folderCount = (folderId: number) => folders.filter((folder) => folder.parent_id === folderId).length + media.filter((item) => item.folder_id === folderId).length;
  const recentItems = useMemo(() => recentIds.map((id) => media.find((item) => item.id === id)).filter((item): item is DriveMedia => !!item), [media, recentIds]);
  const storagePercent = stats && stats.total_bytes > 0 ? Math.min(100, stats.bytes / stats.total_bytes * 100) : 0;
  const visibleItems = useMemo(() => {
    let source = query.trim() && (tab === 'Files' || tab === 'Search') ? serverResults : tab === 'Favorites' ? favorites : childMedia;
    if (typeFilter !== 'all') source = source.filter((item) => driveFileType(item) === typeFilter);
    if (sizeFilter !== 'all') source = source.filter((item) => sizeFilter === 'small' ? item.size < 10 * 1024 ** 2 : sizeFilter === 'medium' ? item.size >= 10 * 1024 ** 2 && item.size < 100 * 1024 ** 2 : item.size >= 100 * 1024 ** 2);
    if (dateFilter !== 'all') {
      const days = dateFilter === 'today' ? 1 : dateFilter === 'week' ? 7 : 30;
      const cutoff = Date.now() - days * 86400 * 1000;
      source = source.filter((item) => new Date(item.created_at || 0).getTime() >= cutoff);
    }
    return source;
  }, [childMedia, dateFilter, favorites, query, serverResults, sizeFilter, tab, typeFilter]);
  const visibleTrashItems = useMemo(() => trashItems.filter((item) => !query.trim() || item.name.toLowerCase().includes(query.trim().toLowerCase())), [query, trashItems]);

  const refresh = useCallback(async (showSpinner = true) => {
    if (showSpinner) setBusy(true);
    setError('');
    try {
      const [nextMedia, nextFolders, nextFavorites, nextStats, nextTrash] = await Promise.all([
        driveApi.library(), driveApi.folders(), driveApi.favorites(), driveApi.stats(), driveApi.trash(),
      ]);
      setMedia(nextMedia);
      setFolders(nextFolders);
      setFavorites(nextFavorites);
      setStats(nextStats);
      setTrashItems(nextTrash);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not connect to the NAS.');
    } finally {
      setBusy(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void Promise.all([refresh(), AsyncStorage.getItem(RECENTS_KEY)]).then(([, saved]) => {
      if (saved) setRecentIds(JSON.parse(saved) as number[]);
    });
  }, [refresh]);

  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem(TRANSFERS_KEY).then((saved) => {
      if (!active || !saved) return;
      const parsed: unknown = JSON.parse(saved);
      if (!Array.isArray(parsed) || !parsed.every(isTransferEntry)) throw new Error('Saved upload queue is invalid.');
      const restored = parsed.filter((entry) => entry.status !== 'complete' && entry.status !== 'cancelled')
        .map((entry) => ({ ...entry, status: 'queued' as const, error: '' }));
      setTransfers(restored);
    }).catch((cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : 'Could not restore the resumable upload queue.');
    }).finally(() => {
      if (active) setTransfersLoaded(true);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!transfersLoaded) return;
    const pending = transfers.filter((entry) => entry.status !== 'complete' && entry.status !== 'cancelled');
    void AsyncStorage.setItem(TRANSFERS_KEY, JSON.stringify(pending)).catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : 'Could not save upload progress.');
    });
  }, [transfers, transfersLoaded]);

  useEffect(() => {
    const cleanQuery = query.trim();
    if (!cleanQuery) {
      setServerResults([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void driveApi.search(cleanQuery).then((result) => {
        if (!cancelled) setServerResults(result);
      }).catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : 'Search failed.');
      });
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query]);

  async function markRecent(item: DriveMedia) {
    const next = [item.id, ...recentIds.filter((id) => id !== item.id)].slice(0, 40);
    setRecentIds(next);
    await AsyncStorage.setItem(RECENTS_KEY, JSON.stringify(next));
  }

  async function openMedia(item: DriveMedia) {
    void markRecent(item);
    if (isImageFile(item)) {
      setPreview(item);
      return;
    }
    await downloadItem(item);
  }

  async function uploadFiles() {
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: '*/*', multiple: true, copyToCacheDirectory: true });
      if (result.canceled) return;
      const entries: TransferEntry[] = result.assets.map((asset, index) => {
        const file = new File(asset.uri);
        return {
          id: `${Date.now()}-${index}-${asset.name}`,
          name: asset.name,
          uri: asset.uri,
          size: asset.size ?? file.size,
          folderId: currentFolderId,
          status: 'queued',
          progress: 0,
          error: '',
          uploadId: '',
        };
      });
      setTransfers((previous) => [...previous, ...entries]);
      void processTransfers(entries);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Upload failed.');
    }
  }

  async function uploadTransfer(entry: TransferEntry, onProgress: (progress: number) => void, onSession: (id: string) => void, signal: AbortSignal) {
    const file = new File(entry.uri);
    let sessionId = entry.uploadId;
    let offset = 0;
    if (sessionId) {
      const session = await driveApi.uploadStatus(sessionId);
      if (session.name !== entry.name || session.total !== entry.size) throw new Error('The saved upload session does not match this file.');
      offset = session.received;
    } else {
      const session = await driveApi.createUploadSession(entry.name, entry.size, entry.folderId);
      sessionId = session.id;
      offset = session.received;
    }
    onSession(sessionId);
    const chunkSize = 4 * 1024 * 1024;
    while (offset < entry.size) {
      if (signal.aborted) throw new Error('Upload cancelled.');
      const end = Math.min(entry.size, offset + chunkSize);
      const result = await driveApi.appendUploadChunk(sessionId, offset, file.slice(offset, end));
      offset = result.received;
      onProgress(Math.min(100, offset / entry.size * 100));
    }
    if (signal.aborted) throw new Error('Upload cancelled.');
    await driveApi.completeUpload(sessionId);
  }

  async function processTransfers(entries: TransferEntry[]) {
    if (transferActive.current) return;
    transferActive.current = true;
    setTransferBusy(true);
    let completed = 0;
    try {
      for (const entry of entries) {
        const controller = new AbortController();
        transferController.current = controller;
        let sessionId = entry.uploadId;
        const update = (changes: Partial<TransferEntry>) => setTransfers((previous) => previous.map((item) => item.id === entry.id ? { ...item, ...changes } : item));
        update({ status: 'uploading', progress: 0, error: '' });
        try {
          await uploadTransfer(entry, (progress) => update({ progress }), (id) => { sessionId = id; update({ uploadId: id }); }, controller.signal);
          update({ status: 'complete', progress: 100, uploadId: '' });
          completed += 1;
        } catch (cause) {
          if (controller.signal.aborted) {
            if (sessionId) {
              try { await driveApi.cancelUpload(sessionId); }
              catch (cancelError) { setError(cancelError instanceof Error ? cancelError.message : 'Could not discard the cancelled upload.'); }
            }
            update({ status: 'cancelled', error: '' });
            break;
          }
          update({ status: 'failed', error: cause instanceof Error ? cause.message : 'Upload failed.' });
        }
      }
    } finally {
      transferController.current = null;
      transferActive.current = false;
      setTransferBusy(false);
      if (completed) {
        setMessage(`${completed} file${completed === 1 ? '' : 's'} uploaded to your NAS.`);
        await refresh(false);
      }
    }
  }

  function retryTransfers() {
    const retry = transfers.filter((entry) => entry.status === 'failed' || entry.status === 'queued');
    if (retry.length) void processTransfers(retry);
  }

  async function downloadFolder(folder: DriveFolder) {
    try {
      const destination = new File(Paths.cache, `${folder.name}.zip`);
      const downloaded = await File.downloadFileAsync(driveApi.downloadFolderUrl(folder.id), destination, { idempotent: true });
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(downloaded.uri, { dialogTitle: `${folder.name}.zip` });
      else await Linking.openURL(downloaded.uri);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Could not download ${folder.name}.`);
    }
  }

  function startCreateFolder() {
    setNameValue('');
    setNameDialog('folder');
  }

  function startRename(target: RenameTarget) {
    setRenameTarget(target);
    setNameValue(target.name);
    setNameDialog('rename');
  }

  function startMove(target: RenameTarget) {
    const isFile = 'kind' in target;
    setMoveTarget(target);
    setMoveFolderId(isFile ? (target as DriveMedia).folder_id ?? null : (target as DriveFolder).parent_id);
  }

  async function saveMove() {
    if (!moveTarget) return;
    try {
      await driveApi.move(moveTarget, moveFolderId);
      setMoveTarget(null);
      await refresh(false);
      setMessage(`Moved ${moveTarget.name}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not move this item.');
    }
  }

  async function saveName() {
    const name = nameValue.trim();
    if (!name || name.includes('/') || name.includes('\\')) {
      setError('Enter a valid name without a slash.');
      return;
    }
    try {
      if (nameDialog === 'folder') await driveApi.createFolder(name, currentFolderId);
      else if (renameTarget) await driveApi.rename(renameTarget, name);
      setNameDialog(null);
      setRenameTarget(null);
      await refresh(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the name.');
    }
  }

  function showActions(target: RenameTarget) {
    setActionTarget(target);
  }

  async function toggleFavorite(item: DriveMedia) {
    const exists = favorites.some((favorite) => favorite.id === item.id);
    setFavorites((previous) => exists ? previous.filter((favorite) => favorite.id !== item.id) : [item, ...previous]);
    try {
      await driveApi.setFavorite(item, !exists);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update favorite.');
      await refresh(false);
    }
  }

  function confirmDelete(target: RenameTarget) {
    const ref: DriveItemRef = { type: 'kind' in target ? 'file' : 'folder', id: target.id };
    Alert.alert(`Move ${ref.type} to Trash?`, target.name, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Move to Trash', style: 'destructive', onPress: () => void (async () => {
        try {
          await driveApi.remove(target);
          await refresh(false);
          Alert.alert('Moved to Trash', target.name, [
            { text: 'Undo', onPress: () => void driveApi.restore([ref]).then(() => refresh(false)).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Could not restore item.')) },
            { text: 'OK' },
          ]);
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : 'Could not move this item to Trash.');
        }
      })() },
    ]);
  }

  function toggleSelection(key: string) {
    setSelection((previous) => previous.includes(key) ? previous.filter((item) => item !== key) : [...previous, key]);
  }

  function selectedRefs(): DriveItemRef[] {
    return selection.flatMap((key) => {
      const [type, id] = key.split(':');
      const numericId = Number(id);
      if ((type !== 'file' && type !== 'folder') || !Number.isInteger(numericId) || numericId < 1) return [];
      return [{ type, id: numericId }];
    });
  }

  async function runBulkAction(action: 'move' | 'download' | 'favorite' | 'trash' | 'restore' | 'purge') {
    const refs = selectedRefs();
    if (!refs.length) return;
    if (tab === 'Trash') {
      if (action === 'restore') {
        try { await driveApi.restore(refs); setSelection([]); await refresh(false); setMessage(`${refs.length} items restored.`); }
        catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not restore selected items.'); }
      } else if (action === 'purge') {
        Alert.alert('Delete permanently?', `Permanently delete ${refs.length} selected items? This cannot be undone.`, [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Delete permanently', style: 'destructive', onPress: () => void driveApi.permanentlyDelete(refs).then(() => { setSelection([]); return refresh(false); }).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Could not permanently delete items.')) },
        ]);
      }
      return;
    }
    if (action === 'move') {
      setBulkMoveFolderId(currentFolderId);
      setBulkMoveOpen(true);
      return;
    }
    if (action === 'download') {
      for (const ref of refs) {
        if (ref.type === 'folder') {
          const folder = folders.find((item) => item.id === ref.id);
          if (folder) await downloadFolder(folder);
        } else {
          const item = media.find((value) => value.id === ref.id);
          if (item) await downloadItem(item);
        }
      }
      return;
    }
    if (action === 'favorite') {
      const files = refs.filter((ref) => ref.type === 'file').map((ref) => media.find((item) => item.id === ref.id)).filter((item): item is DriveMedia => !!item);
      try {
        await Promise.all(files.map((item) => driveApi.setFavorite(item, true)));
        setSelection([]);
        await refresh(false);
        setMessage(`${files.length} files added to Favorites.`);
      } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not favorite the selected files.'); }
      return;
    }
    if (action === 'trash') {
      Alert.alert('Move selected items to Trash?', `${refs.length} items can be restored later.`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Move to Trash', style: 'destructive', onPress: () => void (async () => {
          const results = await Promise.allSettled(refs.map((ref) => {
            const target = ref.type === 'folder' ? folders.find((item) => item.id === ref.id) : media.find((item) => item.id === ref.id);
            return target ? driveApi.remove(target) : Promise.resolve();
          }));
          const moved = results.filter((result) => result.status === 'fulfilled').length;
          const failed = results.length - moved;
          setSelection([]);
          await refresh(false);
          Alert.alert(failed ? `${moved} moved; ${failed} failed` : 'Moved to Trash', 'You can restore these items from the Trash tab.', [
            { text: 'Undo', onPress: () => void driveApi.restore(refs).then(() => refresh(false)).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Could not restore items.')) },
            { text: 'OK' },
          ]);
        })() },
      ]);
    }
  }

  async function saveBulkMove() {
    const refs = selectedRefs();
    const results = await Promise.allSettled(refs.map((ref) => {
      const target = ref.type === 'folder' ? folders.find((item) => item.id === ref.id) : media.find((item) => item.id === ref.id);
      return target ? driveApi.move(target, bulkMoveFolderId) : Promise.resolve();
    }));
    const moved = results.filter((result) => result.status === 'fulfilled').length;
    setBulkMoveOpen(false);
    setSelection([]);
    await refresh(false);
    if (moved !== refs.length) setError(`${moved} moved; ${refs.length - moved} could not be moved.`);
    else setMessage(`${moved} items moved.`);
  }

  function runBulkActionForItem(ref: DriveItemRef) {
    Alert.alert('Delete permanently?', `Permanently delete ${ref.type}? This cannot be undone.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete permanently', style: 'destructive', onPress: () => void driveApi.permanentlyDelete([ref]).then(() => refresh(false)).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Could not permanently delete item.')) },
    ]);
  }

  async function shareItem(item: DriveMedia) {
    try {
      const destination = new File(Paths.cache, item.name);
      const downloaded = await File.downloadFileAsync(driveApi.streamUrl(item), destination, { idempotent: true });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(downloaded.uri, { dialogTitle: `Open ${item.name} with`, mimeType: mimeTypeFor(item) });
      } else {
        await Linking.openURL(downloaded.uri);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Could not share ${item.name}.`);
    }
  }

  async function downloadItem(item: DriveMedia) {
    try {
      const destination = new File(Paths.cache, item.name);
      const downloaded = await File.downloadFileAsync(driveApi.streamUrl(item), destination, { idempotent: true });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(downloaded.uri, { dialogTitle: `Open ${item.name} with`, mimeType: mimeTypeFor(item) });
      }
      else await Linking.openURL(downloaded.uri);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Could not download ${item.name}.`);
    }
  }

  const galleryImages = visibleItems.filter(isImageFile);
  const previewIndex = preview ? galleryImages.findIndex((item) => item.id === preview.id) : -1;

  const moveFolders = useMemo(() => {
    if (!moveTarget || 'kind' in moveTarget) return folders;
    const excluded = new Set<number>([moveTarget.id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const folder of folders) {
        if (folder.parent_id != null && excluded.has(folder.parent_id) && !excluded.has(folder.id)) {
          excluded.add(folder.id);
          changed = true;
        }
      }
    }
    return folders.filter((folder) => !excluded.has(folder.id));
  }, [folders, moveTarget]);

  function goToFolder(folder: DriveFolder) {
    setPath((previous) => [...previous, { id: folder.id, name: folder.name }]);
    setTab('Files');
    setQuery('');
    setSelection([]);
  }

  function openBreadcrumb(index: number) {
    setPath((previous) => previous.slice(0, index + 1));
    setTab('Files');
    setSelection([]);
  }

  function renderHeader(title: string, action?: React.ReactNode) {
    return <View style={styles.header}><Text numberOfLines={1} style={styles.headerTitle}>{title}</Text>{action}</View>;
  }

  function renderSearch() {
    return <View style={styles.searchBox}>
      <Ionicons name="search" size={19} color={colors.textMuted} />
      <TextInput value={query} onChangeText={setQuery} placeholder="Search files across your NAS" placeholderTextColor={colors.textMuted} style={styles.searchInput} returnKeyType="search" />
      {query ? <Pressable onPress={() => setQuery('')}><Ionicons name="close-circle" size={18} color={colors.textMuted} /></Pressable> : null}
    </View>;
  }

  function renderTransfers() {
    if (!transfers.length) return null;
    return <View style={styles.transferTray}>
      <View style={styles.transferHeading}><Text style={styles.sectionTitle}>{transferBusy ? 'Uploading' : 'Upload queue'}</Text><Text style={styles.sectionCount}>{transfers.filter((item) => item.status === 'complete').length} complete</Text></View>
      {transfers.map((item) => <View key={item.id} style={styles.transferItem}>
        <Text numberOfLines={1} style={styles.transferName}>{item.name}</Text>
        <Text style={styles.transferStatus}>{item.status === 'uploading' ? `${Math.floor(item.progress)}%` : item.status}</Text>
        {item.status === 'uploading' ? <View style={styles.transferTrack}><View style={[styles.transferFill, { width: `${item.progress}%` }]} /></View> : null}
        {item.error ? <Text style={styles.transferError}>{item.error}</Text> : null}
      </View>)}
      <View style={styles.transferActions}>
        {transferBusy ? <Pressable onPress={() => transferController.current?.abort()}><Text style={styles.bulkDanger}>Cancel current</Text></Pressable> : null}
        {!transferBusy && transfers.some((item) => item.status === 'failed' || item.status === 'queued') ? <Pressable onPress={retryTransfers}><Text style={styles.bulkLink}>Retry queued / failed</Text></Pressable> : null}
        {!transferBusy ? <Pressable onPress={() => setTransfers((previous) => previous.filter((item) => item.status !== 'complete' && item.status !== 'cancelled'))}><Text style={styles.bulkLink}>Clear completed</Text></Pressable> : null}
      </View>
    </View>;
  }

  function renderFolder(folder: DriveFolder, grid = useGrid) {
    const count = folderCount(folder.id);
    const key = `folder:${folder.id}`;
    const selected = selection.includes(key);
    return <Pressable key={key} onPress={() => selection.length ? toggleSelection(key) : goToFolder(folder)} onLongPress={() => toggleSelection(key)} style={[styles.entryCard, grid ? styles.gridCard : styles.listCard, selected && styles.entrySelected]}>
      {selection.length > 0 ? <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: selected }} onPress={() => toggleSelection(key)} style={styles.selectMark}><Ionicons name={selected ? 'checkbox' : 'square-outline'} size={21} color={colors.accent} /></Pressable> : null}
      <FileIcon item={folder} folderHasItems={count > 0} size={grid ? 80 : 62} />
      <View style={[styles.entryCopy, grid && styles.gridCopy]}>
        <Text numberOfLines={grid ? 2 : 1} ellipsizeMode="tail" style={[styles.entryName, grid && styles.gridName]}>{folder.name}</Text>
        <Text style={styles.entryMeta}>{count} {count === 1 ? 'item' : 'items'}</Text>
      </View>
      {selection.length === 0 ? <Pressable accessibilityRole="button" accessibilityLabel={`Actions for ${folder.name}`} onPress={(event) => { event.stopPropagation(); showActions(folder); }} style={grid ? styles.gridMore : styles.moreButton}><Ionicons name="ellipsis-vertical" size={18} color={colors.textSecondary} /></Pressable> : null}
    </Pressable>;
  }

  function renderMedia(item: DriveMedia, grid = useGrid) {
    const isFavorite = favorites.some((favorite) => favorite.id === item.id);
    const key = `file:${item.id}`;
    const selected = selection.includes(key);
    return <Pressable key={key} onPress={() => selection.length ? toggleSelection(key) : openMedia(item)} onLongPress={() => toggleSelection(key)} style={[styles.entryCard, grid ? styles.gridCard : styles.listCard, selected && styles.entrySelected]}>
      {selection.length > 0 ? <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: selected }} onPress={() => toggleSelection(key)} style={styles.selectMark}><Ionicons name={selected ? 'checkbox' : 'square-outline'} size={21} color={colors.accent} /></Pressable> : null}
      <View style={styles.fileThumbnail}>
        <FileIcon item={item} size={grid ? 80 : 62} />
        {isFavorite ? <Ionicons name="heart" size={14} color="#F04452" style={styles.favoriteBadge} /> : null}
      </View>
      <View style={[styles.entryCopy, grid && styles.gridCopy]}>
        <Text numberOfLines={grid ? 2 : 1} ellipsizeMode="tail" style={[styles.entryName, grid && styles.gridName]}>{item.name}</Text>
        <Text numberOfLines={1} style={styles.entryMeta}>{formatDriveBytes(item.size)} · {item.kind}</Text>
      </View>
      {selection.length === 0 ? <Pressable accessibilityRole="button" accessibilityLabel={`Actions for ${item.name}`} onPress={(event) => { event.stopPropagation(); showActions(item); }} style={grid ? styles.gridMore : styles.moreButton}><Ionicons name="ellipsis-vertical" size={18} color={colors.textSecondary} /></Pressable> : null}
    </Pressable>;
  }

  function renderEntries(fileItems: DriveMedia[], folderItems: DriveFolder[] = [], grid = useGrid) {
    const count = fileItems.length + folderItems.length;
    if (count === 0) return <View style={styles.emptyState}><Image source={require('../thumbnials/empty folder.png')} style={{ width: 104, height: 83, marginBottom: 4 }} resizeMode="contain" /><Text style={styles.emptyTitle}>Nothing here yet</Text><Text style={styles.emptyText}>Upload files or create a folder to keep everything synced with your NAS.</Text></View>;
    return <View style={grid ? styles.grid : styles.list}>{folderItems.map((folder) => renderFolder(folder, grid))}{fileItems.map((item) => renderMedia(item, grid))}</View>;
  }

  function renderHome() {
    const storageUsedPercent = Math.round(storagePercent);
    return <>
      {renderHeader('My Drive', <Pressable accessibilityRole="button" accessibilityLabel="Refresh NAS files" onPress={() => void refresh()} style={styles.headerAction}><Ionicons name="refresh" size={21} color={colors.accent} /></Pressable>)}
      <View style={styles.pageContent}>
        {renderSearch()}
        <View style={styles.storageCard}>
          <View style={styles.storageIcon}><Ionicons name="cloud" size={23} color={colors.accent} /></View>
          <View style={styles.storageCopy}><Text style={styles.storageTitle}>NAS storage</Text><Text style={styles.storageMeta}>{stats ? `${formatDriveBytes(stats.bytes)} used · ${formatDriveBytes(stats.free_bytes)} free` : 'Loading storage...'}</Text></View>
          <Text style={styles.storagePercent}>{stats ? `${storageUsedPercent}%` : '—'}</Text>
        </View>
        <View style={styles.quickActions}>
          <Pressable onPress={() => void uploadFiles()} style={styles.quickAction}><Ionicons name="cloud-upload-outline" size={21} color={colors.accent} /><Text style={styles.quickActionText}>Upload</Text></Pressable>
          <Pressable onPress={startCreateFolder} style={styles.quickAction}><Ionicons name="folder-outline" size={21} color={colors.accent} /><Text style={styles.quickActionText}>New folder</Text></Pressable>
          <Pressable onPress={() => setUseGrid((value) => !value)} style={styles.quickAction}><Ionicons name={useGrid ? 'list-outline' : 'grid-outline'} size={21} color={colors.accent} /><Text style={styles.quickActionText}>{useGrid ? 'List view' : 'Grid view'}</Text></Pressable>
        </View>
        <View style={styles.sectionHeading}><Text style={styles.sectionTitle}>Recent files</Text><Pressable onPress={() => { setPath([{ id: null, name: 'My Drive' }]); setTab('Files'); }}><Text style={styles.linkText}>Browse all</Text></Pressable></View>
        {renderEntries(recentItems.slice(0, 6), [], true)}
        <View style={styles.sectionHeading}><Text style={styles.sectionTitle}>Folders</Text><Text style={styles.sectionCount}>{folders.length}</Text></View>
        {renderEntries([], folders.filter((folder) => folder.parent_id == null).slice(0, 6), true)}
      </View>
    </>;
  }

  function renderFiles() {
    const showingSearch = (tab === 'Search' || tab === 'Files') && !!query.trim();
    const visibleFolders = !showingSearch && tab === 'Files' ? childFolders : [];
    const selectAllRefs = tab === 'Trash'
      ? visibleTrashItems.map((item) => `${item.type}:${item.id}`)
      : [...visibleFolders.map((folder) => `folder:${folder.id}`), ...visibleItems.map((item) => `file:${item.id}`)];
    return <>
      {renderHeader(tab === 'Favorites' ? 'Favorites' : tab === 'Search' ? 'Search' : tab === 'Trash' ? 'Trash' : currentFolderName, <View style={styles.headerActions}>
        {tab === 'Files' ? <Pressable accessibilityRole="button" accessibilityLabel="Create a folder" onPress={startCreateFolder} style={styles.headerAction}><Ionicons name="folder-open-outline" size={21} color={colors.accent} /></Pressable> : null}
        {tab !== 'Trash' ? <Pressable accessibilityRole="button" accessibilityLabel="Upload to NAS" onPress={() => void uploadFiles()} style={styles.headerAction}><Ionicons name="cloud-upload-outline" size={22} color={colors.accent} /></Pressable> : null}
        {tab !== 'Trash' ? <Pressable accessibilityRole="button" accessibilityLabel={useGrid ? 'Switch to list' : 'Switch to grid'} onPress={() => setUseGrid((value) => !value)} style={styles.headerAction}><Ionicons name={useGrid ? 'list-outline' : 'grid-outline'} size={22} color={colors.accent} /></Pressable> : null}
      </View>)}
      <View style={styles.pageContent}>
        {renderSearch()}
        {tab === 'Files' ? <View style={styles.breadcrumbs}>{path.map((crumb, index) => <Pressable key={`${crumb.id}-${index}`} onPress={() => openBreadcrumb(index)} style={styles.breadcrumb}><Text numberOfLines={1} style={[styles.breadcrumbText, index === path.length - 1 && styles.breadcrumbSelected]}>{crumb.name}</Text>{index < path.length - 1 ? <Ionicons name="chevron-forward" size={14} color={colors.textMuted} /> : null}</Pressable>)}</View> : null}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterChips}>
          {[['all', 'All'], ['image', 'Images'], ['document', 'Documents'], ['audio', 'Audio'], ['video', 'Video'], ['archive', 'Archives'], ['other', 'Other']].map(([value, label]) => <Pressable key={value} onPress={() => setTypeFilter(value)} style={[styles.filterChip, typeFilter === value && styles.filterChipSelected]}><Text style={[styles.filterChipText, typeFilter === value && styles.filterChipTextSelected]}>{label}</Text></Pressable>)}
          <Pressable onPress={() => setSizeFilter((value) => value === 'all' ? 'small' : value === 'small' ? 'medium' : value === 'medium' ? 'large' : 'all')} style={[styles.filterChip, sizeFilter !== 'all' && styles.filterChipSelected]}><Text style={[styles.filterChipText, sizeFilter !== 'all' && styles.filterChipTextSelected]}>{sizeFilter === 'all' ? 'Any size' : sizeFilter === 'small' ? '< 10 MB' : sizeFilter === 'medium' ? '10–100 MB' : '> 100 MB'}</Text></Pressable>
          <Pressable onPress={() => setDateFilter((value) => value === 'all' ? 'today' : value === 'today' ? 'week' : value === 'week' ? 'month' : 'all')} style={[styles.filterChip, dateFilter !== 'all' && styles.filterChipSelected]}><Text style={[styles.filterChipText, dateFilter !== 'all' && styles.filterChipTextSelected]}>{dateFilter === 'all' ? 'Any date' : dateFilter === 'today' ? 'Today' : dateFilter === 'week' ? '7 days' : '30 days'}</Text></Pressable>
        </ScrollView>
        {selection.length > 0 ? <View style={styles.bulkBar}>
          <Text style={styles.bulkCount}>{selection.length} selected</Text>
          <Pressable onPress={() => setSelection(selectAllRefs)}><Text style={styles.bulkLink}>Select all</Text></Pressable>
          {tab === 'Trash' ? <>
            <Pressable onPress={() => void runBulkAction('restore')}><Text style={styles.bulkLink}>Restore</Text></Pressable>
            <Pressable onPress={() => void runBulkAction('purge')}><Text style={styles.bulkDanger}>Delete forever</Text></Pressable>
          </> : <>
            <Pressable onPress={() => void runBulkAction('move')}><Text style={styles.bulkLink}>Move</Text></Pressable>
            <Pressable onPress={() => void runBulkAction('download')}><Text style={styles.bulkLink}>Download</Text></Pressable>
            <Pressable onPress={() => void runBulkAction('favorite')}><Text style={styles.bulkLink}>Favorite</Text></Pressable>
            <Pressable onPress={() => void runBulkAction('trash')}><Text style={styles.bulkDanger}>Trash</Text></Pressable>
          </>}
          <Pressable onPress={() => setSelection([])}><Ionicons name="close" size={18} color={colors.textMuted}/></Pressable>
        </View> : null}
        {tab === 'Trash' ? <>
          <View style={styles.listHeading}><Text style={styles.sectionTitle}>Trash</Text><Text style={styles.sectionCount}>{visibleTrashItems.length}</Text></View>
          {visibleTrashItems.length ? <View style={styles.list}>{visibleTrashItems.map((item) => {
            const key = `${item.type}:${item.id}`;
            const selected = selection.includes(key);
            return <View key={key} style={[styles.trashRow, selected && styles.entrySelected]}>
              <Pressable onPress={() => toggleSelection(key)} style={styles.trashSelect}><Ionicons name={selected ? 'checkbox' : 'square-outline'} size={21} color={colors.accent}/></Pressable>
              <FileIcon item={item} size={46}/>
              <View style={styles.entryCopy}><Text numberOfLines={1} style={styles.entryName}>{item.name}</Text><Text style={styles.entryMeta}>{item.type === 'file' ? `${formatDriveBytes(item.size)} · ` : ''}Deleted {item.deleted_at ? new Date(item.deleted_at).toLocaleDateString() : ''}</Text></View>
              <Pressable onPress={() => void driveApi.restore([{ type: item.type, id: item.id }]).then(() => refresh(false)).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Could not restore item.'))} style={styles.trashAction}><Ionicons name="refresh-outline" size={19} color={colors.accent}/></Pressable>
              <Pressable onPress={() => void runBulkActionForItem({ type: item.type, id: item.id })} style={styles.trashAction}><Ionicons name="trash-outline" size={19} color={colors.danger}/></Pressable>
            </View>;
          })}</View> : <View style={styles.emptyState}><Text style={styles.emptyTitle}>Trash is empty</Text><Text style={styles.emptyText}>Deleted files and folders will be available here to restore.</Text></View>}
          {trashItems.length > 0 ? <Pressable onPress={() => { setEmptyTrashValue(''); setEmptyTrashPrompt(true); }} style={styles.emptyTrashButton}><Text style={styles.bulkDanger}>Empty Trash</Text></Pressable> : null}
        </> : <>
          <View style={styles.listHeading}><Text style={styles.sectionTitle}>{showingSearch ? 'Search results' : tab === 'Favorites' ? 'Starred on your NAS' : 'Files and folders'}</Text><Text style={styles.sectionCount}>{visibleItems.length + visibleFolders.length}</Text></View>
          {renderEntries(visibleItems, visibleFolders)}
        </>}
      </View>
    </>;
  }

  const page = tab === 'Home' ? renderHome() : renderFiles();

  return <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
    <View style={styles.screen}>
      {(busy || refreshing) ? <View style={styles.loadingOverlay}><ActivityIndicator size="large" color={colors.accent} /></View> : null}
      <ScrollView showsVerticalScrollIndicator={false} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void refresh(false); }} tintColor={colors.accent} />} contentContainerStyle={[styles.scrollContent, { paddingBottom: Math.max(insets.bottom, 18) + 72 }]}>
        {page}
        {renderTransfers()}
        {error ? <Text style={styles.errorMessage}>{error}</Text> : null}
        {message ? <Text style={styles.statusMessage}>{message}</Text> : null}
      </ScrollView>
      <View style={[styles.tabBar, { paddingBottom: Math.max(insets.bottom, 10) }]}>
        {(['Home', 'Files', 'Favorites', 'Search', 'Trash'] as Tab[]).map((item) => {
          const selected = tab === item;
          const icon = item === 'Home' ? 'home' : item === 'Files' ? 'folder' : item === 'Favorites' ? 'heart' : item === 'Trash' ? 'trash' : 'search';
          return <Pressable key={item} accessibilityRole="tab" accessibilityState={{ selected }} onPress={() => { setTab(item); setSelection([]); if (item !== 'Search') setQuery(''); if (item === 'Files') setPath([{ id: null, name: 'My Drive' }]); }} style={styles.tabButton}>
            <Ionicons name={`${icon}${selected ? '' : '-outline'}` as React.ComponentProps<typeof Ionicons>['name']} size={21} color={selected ? colors.accent : colors.textMuted} />
            <Text style={[styles.tabLabel, selected && styles.tabLabelSelected]}>{item}</Text>
          </Pressable>;
        })}
      </View>
    </View>

    <Modal visible={!!nameDialog} transparent animationType="fade" onRequestClose={() => setNameDialog(null)}>
      <View style={styles.modalBackdrop}><View style={styles.dialog}>
        <Text style={styles.dialogTitle}>{nameDialog === 'folder' ? 'New folder' : 'Rename'}</Text>
        <TextInput autoFocus value={nameValue} onChangeText={setNameValue} placeholder="Name" placeholderTextColor={colors.textMuted} style={styles.nameInput} onSubmitEditing={() => void saveName()} />
        <View style={styles.dialogActions}><Pressable onPress={() => setNameDialog(null)} style={styles.dialogButton}><Text style={styles.dialogCancel}>Cancel</Text></Pressable><Pressable onPress={() => void saveName()} style={styles.dialogButton}><Text style={styles.dialogConfirm}>{nameDialog === 'folder' ? 'Create' : 'Save'}</Text></Pressable></View>
      </View></View>
    </Modal>

    <Modal visible={!!moveTarget} transparent animationType="fade" onRequestClose={() => setMoveTarget(null)}>
      <View style={styles.modalBackdrop}><View style={styles.dialog}>
        <Text style={styles.dialogTitle}>Move {moveTarget?.name}</Text>
        <ScrollView style={styles.destinationList}>
          <Pressable onPress={() => setMoveFolderId(null)} style={styles.destinationRow}>
            <Ionicons name={moveFolderId == null ? 'radio-button-on' : 'radio-button-off'} size={19} color={colors.accent} />
            <Text style={styles.destinationName}>My Drive</Text>
          </Pressable>
          {moveFolders.map((folder) => <Pressable key={folder.id} onPress={() => setMoveFolderId(folder.id)} style={styles.destinationRow}>
            <Ionicons name={moveFolderId === folder.id ? 'radio-button-on' : 'radio-button-off'} size={19} color={colors.accent} />
            <Text numberOfLines={1} style={styles.destinationName}>{folder.name}</Text>
          </Pressable>)}
        </ScrollView>
        <View style={styles.dialogActions}><Pressable onPress={() => setMoveTarget(null)} style={styles.dialogButton}><Text style={styles.dialogCancel}>Cancel</Text></Pressable><Pressable onPress={() => void saveMove()} style={styles.dialogButton}><Text style={styles.dialogConfirm}>Move</Text></Pressable></View>
      </View></View>
    </Modal>

    <Modal visible={bulkMoveOpen} transparent animationType="fade" onRequestClose={() => setBulkMoveOpen(false)}>
      <View style={styles.modalBackdrop}><View style={styles.dialog}>
        <Text style={styles.dialogTitle}>Move {selection.length} items</Text>
        <ScrollView style={styles.destinationList}>
          <Pressable onPress={() => setBulkMoveFolderId(null)} style={styles.destinationRow}>
            <Ionicons name={bulkMoveFolderId == null ? 'radio-button-on' : 'radio-button-off'} size={19} color={colors.accent} />
            <Text style={styles.destinationName}>My Drive</Text>
          </Pressable>
          {folders.map((folder) => <Pressable key={folder.id} onPress={() => setBulkMoveFolderId(folder.id)} style={styles.destinationRow}>
            <Ionicons name={bulkMoveFolderId === folder.id ? 'radio-button-on' : 'radio-button-off'} size={19} color={colors.accent} />
            <Text numberOfLines={1} style={styles.destinationName}>{folder.name}</Text>
          </Pressable>)}
        </ScrollView>
        <View style={styles.dialogActions}><Pressable onPress={() => setBulkMoveOpen(false)} style={styles.dialogButton}><Text style={styles.dialogCancel}>Cancel</Text></Pressable><Pressable onPress={() => void saveBulkMove()} style={styles.dialogButton}><Text style={styles.dialogConfirm}>Move</Text></Pressable></View>
      </View></View>
    </Modal>

    <Modal visible={emptyTrashPrompt} transparent animationType="fade" onRequestClose={() => setEmptyTrashPrompt(false)}>
      <View style={styles.modalBackdrop}><View style={styles.dialog}>
        <Text style={styles.dialogTitle}>Empty Trash permanently?</Text>
        <Text style={styles.emptyTrashHint}>Type EMPTY to permanently delete all trashed items.</Text>
        <TextInput autoCapitalize="characters" value={emptyTrashValue} onChangeText={setEmptyTrashValue} placeholder="Type EMPTY" placeholderTextColor={colors.textMuted} style={styles.nameInput}/>
        <View style={styles.dialogActions}>
          <Pressable onPress={() => setEmptyTrashPrompt(false)} style={styles.dialogButton}><Text style={styles.dialogCancel}>Cancel</Text></Pressable>
          <Pressable disabled={emptyTrashValue.trim() !== 'EMPTY'} onPress={() => void driveApi.emptyTrash().then(() => { setEmptyTrashPrompt(false); setSelection([]); return refresh(false); }).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Could not empty Trash.'))} style={styles.dialogButton}><Text style={[styles.dialogConfirm, emptyTrashValue.trim() !== 'EMPTY' && styles.disabledConfirm]}>Empty Trash</Text></Pressable>
        </View>
      </View></View>
    </Modal>

    <Modal visible={!!actionTarget} transparent animationType="fade" onRequestClose={() => setActionTarget(null)}>
      <Pressable style={styles.modalBackdrop} onPress={() => setActionTarget(null)}>
        <Pressable style={styles.dialog} onPress={(event) => event.stopPropagation()}>
          <Text numberOfLines={1} style={styles.dialogTitle}>{actionTarget?.name}</Text>
          {actionTarget && 'kind' in actionTarget ? <>
            <ActionRow icon={favorites.some((item) => item.id === actionTarget.id) ? 'heart-dislike-outline' : 'heart-outline'} label={favorites.some((item) => item.id === actionTarget.id) ? 'Remove from favorites' : 'Add to favorites'} onPress={() => { setActionTarget(null); void toggleFavorite(actionTarget); }} />
            <ActionRow icon="download-outline" label="Download / share" onPress={() => { setActionTarget(null); void downloadItem(actionTarget); }} />
          </> : null}
          {actionTarget && !('kind' in actionTarget) ? <ActionRow icon="download-outline" label="Download folder as ZIP" onPress={() => { const target = actionTarget; setActionTarget(null); void downloadFolder(target); }} /> : null}
          {actionTarget ? <>
            <ActionRow icon="folder-open-outline" label="Move to folder" onPress={() => { const target = actionTarget; setActionTarget(null); startMove(target); }} />
            <ActionRow icon="pencil-outline" label="Rename" onPress={() => { const target = actionTarget; setActionTarget(null); startRename(target); }} />
            <ActionRow icon="trash-outline" label={'kind' in actionTarget ? 'Move file to Trash' : 'Move folder to Trash'} destructive onPress={() => { const target = actionTarget; setActionTarget(null); confirmDelete(target); }} />
          </> : null}
          <Pressable onPress={() => setActionTarget(null)} style={styles.actionCancel}><Text style={styles.dialogCancel}>Cancel</Text></Pressable>
        </Pressable>
      </Pressable>
    </Modal>

    <Modal visible={!!preview} transparent animationType="fade" onRequestClose={() => setPreview(null)}>
      <View style={styles.previewScreen}><View style={styles.previewHeader}>
        <Pressable onPress={() => setPreview(null)} style={styles.previewAction}><Ionicons name="close" size={23} color="#fff" /></Pressable>
        <Text numberOfLines={1} style={styles.previewTitle}>{preview?.name}</Text>
        {preview ? <Pressable onPress={() => void shareItem(preview)} style={styles.previewAction}><Ionicons name="share-outline" size={21} color="#fff" /></Pressable> : null}
      </View>
      {preview ? <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        {galleryImages.length > 1 ? <Pressable accessibilityLabel="Previous image" onPress={() => setPreview(galleryImages[(previewIndex - 1 + galleryImages.length) % galleryImages.length])} style={styles.previewAction}><Ionicons name="chevron-back" size={30} color="#fff" /></Pressable> : null}
        <Image source={{ uri: driveApi.streamUrl(preview) }} style={{ flex: 1, height: '80%' }} resizeMode="contain" />
        {galleryImages.length > 1 ? <Pressable accessibilityLabel="Next image" onPress={() => setPreview(galleryImages[(previewIndex + 1) % galleryImages.length])} style={styles.previewAction}><Ionicons name="chevron-forward" size={30} color="#fff" /></Pressable> : null}
      </View> : null}
      </View>
    </Modal>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background }, screen: { flex: 1, backgroundColor: colors.background }, scrollContent: { flexGrow: 1 },
  header: { minHeight: 65, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 19 }, headerTitle: { flex: 1, color: colors.text, fontSize: 25, fontWeight: '700' }, headerActions: { flexDirection: 'row', alignItems: 'center' }, headerAction: { width: 42, height: 44, alignItems: 'center', justifyContent: 'center' },
  pageContent: { paddingHorizontal: 17, paddingBottom: 22 }, searchBox: { height: 45, flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 12, borderRadius: 12, backgroundColor: colors.surfaceSubtle, marginBottom: 16 }, searchInput: { flex: 1, height: '100%', color: colors.text, fontSize: 14 },
  storageCard: { minHeight: 83, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 13, borderRadius: 13, borderWidth: 1, borderColor: colors.border, marginBottom: 13 }, storageIcon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22, backgroundColor: colors.accentPale, marginRight: 12 }, storageCopy: { flex: 1 }, storageTitle: { color: colors.text, fontSize: 15, fontWeight: '600' }, storageMeta: { color: colors.textSecondary, fontSize: 12, marginTop: 4 }, storagePercent: { color: colors.accentDark, fontSize: 15, fontWeight: '700' }, quickActions: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, marginBottom: 10 }, quickAction: { minHeight: 47, flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 10, backgroundColor: colors.accentPale }, quickActionText: { color: colors.accentDark, fontSize: 11, fontWeight: '600' },
  sectionHeading: { minHeight: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 7 }, sectionTitle: { color: colors.text, fontSize: 16, fontWeight: '600' }, sectionCount: { color: colors.textMuted, fontSize: 12 }, linkText: { color: colors.accent, fontSize: 12, fontWeight: '600' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' }, list: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }, entryCard: { position: 'relative' }, gridCard: { width: '32%', minHeight: 142, alignItems: 'center', padding: 7, marginBottom: 8, borderWidth: 1, borderColor: colors.border, borderRadius: 10, backgroundColor: colors.surface }, listCard: { minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border, paddingVertical: 5 }, entrySelected: { borderColor: colors.accent, backgroundColor: colors.accentPale }, selectMark: { position: 'absolute', zIndex: 2, top: 4, left: 4, padding: 2, backgroundColor: colors.surface, borderRadius: 12 }, fileThumbnail: { position: 'relative', width: 80, height: 80, alignItems: 'center', justifyContent: 'center' }, entryCopy: { flex: 1, minWidth: 0 }, gridCopy: { width: '100%', flexGrow: 0, flexShrink: 1, alignItems: 'center' }, entryName: { color: colors.text, fontSize: 13, fontWeight: '500' }, gridName: { width: '100%', textAlign: 'center', marginTop: 5 }, entryMeta: { color: colors.textMuted, fontSize: 10, marginTop: 4 }, moreButton: { width: 36, height: 44, alignItems: 'center', justifyContent: 'center' }, gridMore: { position: 'absolute', top: 2, right: 2, zIndex: 1, width: 27, height: 29, alignItems: 'center', justifyContent: 'center' }, favoriteBadge: { position: 'absolute', top: 3, right: 1, backgroundColor: '#fff', borderRadius: 8, overflow: 'hidden' },
  listHeading: { minHeight: 43, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, breadcrumbs: { minHeight: 39, flexDirection: 'row', alignItems: 'center', gap: 5, overflow: 'hidden' }, breadcrumb: { maxWidth: 150, flexDirection: 'row', alignItems: 'center', gap: 4 }, breadcrumbText: { color: colors.textMuted, fontSize: 12 }, breadcrumbSelected: { color: colors.text, fontWeight: '600' },
  emptyState: { alignItems: 'center', paddingHorizontal: 22, paddingTop: 28, paddingBottom: 34 }, emptyFolderImage: { width: 104, height: 83, marginBottom: 4 }, emptyTitle: { color: colors.text, fontSize: 15, fontWeight: '600', textAlign: 'center' }, emptyText: { maxWidth: 270, color: colors.textMuted, fontSize: 12, lineHeight: 18, textAlign: 'center', marginTop: 6 },
  errorMessage: { color: '#B42318', backgroundColor: '#FEF3F2', padding: 12, borderRadius: 9, marginHorizontal: 17, marginBottom: 12, fontSize: 12 }, statusMessage: { color: colors.textSecondary, fontSize: 12, marginHorizontal: 17, marginBottom: 12 }, loadingOverlay: { ...StyleSheet.absoluteFill, zIndex: 2, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.6)' },
  tabBar: { position: 'absolute', bottom: 0, left: 0, right: 0, minHeight: 62, flexDirection: 'row', justifyContent: 'space-around', paddingTop: 7, paddingHorizontal: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, backgroundColor: colors.surface }, tabButton: { minWidth: 63, minHeight: 47, alignItems: 'center', justifyContent: 'center', gap: 2 }, tabLabel: { color: colors.textMuted, fontSize: 10 }, tabLabelSelected: { color: colors.accent, fontWeight: '600' },
  modalBackdrop: { flex: 1, justifyContent: 'center', paddingHorizontal: 24, backgroundColor: 'rgba(20,30,45,0.3)' }, dialog: { padding: 20, borderRadius: 13, backgroundColor: colors.surface }, dialogTitle: { color: colors.text, fontSize: 18, fontWeight: '600', marginBottom: 15 }, emptyTrashHint: { marginBottom: 12, color: colors.textSecondary, fontSize: 13, lineHeight: 19 }, nameInput: { height: 45, paddingHorizontal: 11, borderWidth: 1, borderColor: colors.border, borderRadius: 8, color: colors.text, fontSize: 14 }, dialogActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 18, marginTop: 18 }, dialogButton: { minWidth: 55, minHeight: 35, alignItems: 'center', justifyContent: 'center' }, dialogCancel: { color: colors.textSecondary, fontSize: 14 }, dialogConfirm: { color: colors.accent, fontSize: 14, fontWeight: '600' }, disabledConfirm: { color: colors.textMuted },
  destinationList: { maxHeight: 330 }, destinationRow: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }, destinationName: { flex: 1, color: colors.text, fontSize: 14 },
  filterChips: { alignItems: 'center', gap: 7, paddingBottom: 9 }, filterChip: { minHeight: 31, justifyContent: 'center', paddingHorizontal: 10, borderWidth: 1, borderColor: colors.border, borderRadius: 16, backgroundColor: colors.surface }, filterChipSelected: { borderColor: colors.accent, backgroundColor: colors.accentPale }, filterChipText: { color: colors.textSecondary, fontSize: 10 }, filterChipTextSelected: { color: colors.accentDark, fontWeight: '600' },
  bulkBar: { minHeight: 43, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', paddingHorizontal: 9, marginBottom: 8, borderRadius: 9, backgroundColor: colors.accentPale }, bulkCount: { color: colors.text, fontSize: 11, fontWeight: '600' }, bulkLink: { color: colors.accentDark, fontSize: 11, fontWeight: '600' }, bulkDanger: { color: colors.danger, fontSize: 11, fontWeight: '600' },
  trashRow: { minHeight: 65, flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }, trashSelect: { width: 29, height: 40, alignItems: 'center', justifyContent: 'center' }, trashAction: { width: 32, height: 40, alignItems: 'center', justifyContent: 'center' }, emptyTrashButton: { alignSelf: 'flex-end', paddingVertical: 13, paddingHorizontal: 7 },
  transferTray: { gap: 8, marginHorizontal: 17, marginBottom: 13, padding: 11, borderWidth: 1, borderColor: colors.border, borderRadius: 10, backgroundColor: colors.surface }, transferHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, transferItem: { minHeight: 25, flexDirection: 'row', alignItems: 'center', gap: 7 }, transferName: { flex: 1, color: colors.textSecondary, fontSize: 10 }, transferStatus: { color: colors.textMuted, fontSize: 9 }, transferTrack: { width: 55, height: 4, overflow: 'hidden', borderRadius: 3, backgroundColor: colors.track }, transferFill: { height: '100%', borderRadius: 3, backgroundColor: colors.accent }, transferError: { flex: 1, color: colors.danger, fontSize: 9 }, transferActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 13, paddingTop: 4 },
  actionRow: { minHeight: 47, flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }, actionText: { color: colors.text, fontSize: 14 }, actionDanger: { color: '#B42318' }, actionCancel: { minHeight: 44, alignItems: 'center', justifyContent: 'center', marginTop: 6 },
  previewScreen: { flex: 1, justifyContent: 'center', backgroundColor: '#101318' }, previewHeader: { position: 'absolute', zIndex: 1, top: 16, left: 8, right: 8, flexDirection: 'row', alignItems: 'center' }, previewAction: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }, previewTitle: { flex: 1, color: '#fff', fontSize: 14, textAlign: 'center' }, previewImage: { width: '100%', height: '80%' },
});

function ActionRow({ icon, label, onPress, destructive = false }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; onPress: () => void; destructive?: boolean }) {
  return <Pressable onPress={onPress} style={styles.actionRow}><Ionicons name={icon} size={19} color={destructive ? '#B42318' : colors.accent} /><Text style={[styles.actionText, destructive && styles.actionDanger]}>{label}</Text></Pressable>;
}
