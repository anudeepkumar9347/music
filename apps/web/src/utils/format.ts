import JSZip from 'jszip';
import { DriveKind, DriveNode } from '../types/nas';

export function formatBytes(bytes: number, decimals = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  const value = bytes / Math.pow(k, i);
  return `${value.toFixed(i === 0 ? 0 : decimals)} ${sizes[i]}`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

export function formatDateShort(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function inferDriveKind(fileName: string, mimeType = ''): { kind: DriveKind; extension: string } {
  const parts = fileName.split('.');
  const extension = parts.length > 1 ? parts[parts.length - 1].toLowerCase() : '';

  if (mimeType.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'svg', 'raw', 'tiff'].includes(extension)) {
    return { kind: 'image', extension };
  }
  if (mimeType.startsWith('video/') || ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v'].includes(extension)) {
    return { kind: 'video', extension };
  }
  if (mimeType.startsWith('audio/') || ['mp3', 'flac', 'wav', 'm4a', 'aac', 'ogg', 'aiff'].includes(extension)) {
    return { kind: 'audio', extension };
  }
  if (mimeType === 'application/pdf' || extension === 'pdf') {
    return { kind: 'pdf', extension: 'pdf' };
  }
  if (['doc', 'docx', 'pages', 'rtf', 'txt', 'md'].includes(extension)) {
    return { kind: 'document', extension };
  }
  if (['xls', 'xlsx', 'csv', 'numbers'].includes(extension)) {
    return { kind: 'spreadsheet', extension };
  }
  if (['ts', 'tsx', 'js', 'jsx', 'json', 'yaml', 'yml', 'py', 'sh', 'go', 'rs', 'css', 'html', 'sql', 'toml', 'env'].includes(extension)) {
    return { kind: 'code', extension };
  }
  if (['zip', 'tar', 'gz', 'tgz', '7z', 'rar', 'dmg', 'iso'].includes(extension)) {
    return { kind: 'archive', extension };
  }
  return { kind: 'other', extension };
}

export function getKindLabel(kind: DriveKind, extension?: string): string {
  switch (kind) {
    case 'folder':
      return 'Folder';
    case 'image':
      return extension ? `${extension.toUpperCase()} Image` : 'Image';
    case 'video':
      return extension ? `${extension.toUpperCase()} Video` : 'Video';
    case 'audio':
      return extension ? `${extension.toUpperCase()} Audio` : 'Audio';
    case 'pdf':
      return 'PDF Document';
    case 'document':
      return extension === 'md' ? 'Markdown Document' : 'Document';
    case 'spreadsheet':
      return 'Spreadsheet';
    case 'code':
      return extension ? `${extension.toUpperCase()} Source` : 'Source Code';
    case 'archive':
      return 'Archive';
    default:
      return extension ? `${extension.toUpperCase()} File` : 'Document';
  }
}

export function validateServerUrl(raw: string): { valid: boolean; normalized: string; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, normalized: '', error: 'Server address is required.' };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, normalized: '', error: 'URL must begin with http:// or https://.' };
    }
    if (!parsed.hostname) {
      return { valid: false, normalized: '', error: 'Please include a valid hostname or IP address.' };
    }
    return { valid: true, normalized: parsed.toString().replace(/\/+$/, '') };
  } catch {
    return { valid: false, normalized: '', error: 'Enter a valid URL (for example, https://nas.local:8443).' };
  }
}

export function triggerBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function downloadSingleNode(node: DriveNode): Promise<void> {
  if (node.fileBlob) {
    triggerBlobDownload(node.fileBlob, node.name);
    return;
  }
  if (node.previewUrl || node.thumbnailUrl) {
    try {
      const response = await fetch(node.previewUrl || node.thumbnailUrl!);
      if (response.ok) {
        const blob = await response.blob();
        triggerBlobDownload(blob, node.name);
        return;
      }
    } catch {
      // Fall through to metadata file export
    }
  }
  const content =
    node.textContent ||
    `HomeVault NAS File Export\nName: ${node.name}\nKind: ${getKindLabel(node.kind, node.extension)}\nSize: ${formatBytes(node.size)}\nUpdated: ${node.updatedAt}\n`;
  triggerBlobDownload(new Blob([content], { type: node.mimeType || 'text/plain;charset=utf-8' }), node.name);
}

export async function downloadNodesAsZip(
  targetNodes: DriveNode[],
  allNodes: DriveNode[],
  archiveName = 'HomeVault-Archive.zip'
): Promise<void> {
  const zip = new JSZip();

  const addNodeToZip = async (node: DriveNode, zipFolder: JSZip) => {
    if (node.kind === 'folder') {
      const sub = zipFolder.folder(node.name);
      if (!sub) return;
      const children = allNodes.filter((n) => n.parentId === node.id && !n.isTrashed);
      if (children.length === 0) {
        sub.file('.keep', '');
      } else {
        for (const child of children) {
          await addNodeToZip(child, sub);
        }
      }
      return;
    }

    if (node.fileBlob) {
      zipFolder.file(node.name, node.fileBlob);
      return;
    }

    if (node.previewUrl || node.thumbnailUrl) {
      try {
        const res = await fetch(node.previewUrl || node.thumbnailUrl!);
        if (res.ok) {
          const buf = await res.arrayBuffer();
          zipFolder.file(node.name, buf);
          return;
        }
      } catch {
        // Fallback below
      }
    }

    const fallbackText =
      node.textContent ||
      `HomeVault NAS Archive Entry\nFile: ${node.name}\nType: ${node.mimeType}\nSize: ${formatBytes(node.size)}\nModified: ${node.updatedAt}\n`;
    zipFolder.file(node.name, fallbackText);
  };

  for (const node of targetNodes) {
    await addNodeToZip(node, zip);
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  const finalName = archiveName.endsWith('.zip') ? archiveName : `${archiveName}.zip`;
  triggerBlobDownload(blob, finalName);
}

export function getNodePath(nodeId: string | null, allNodes: DriveNode[]): DriveNode[] {
  const chain: DriveNode[] = [];
  let current = nodeId ? allNodes.find((n) => n.id === nodeId) : undefined;
  let guard = 0;
  while (current && guard < 32) {
    chain.unshift(current);
    current = current.parentId ? allNodes.find((n) => n.id === current!.parentId) : undefined;
    guard++;
  }
  return chain;
}

export function isDescendantOf(candidateId: string | null, ancestorId: string, allNodes: DriveNode[]): boolean {
  let currentId = candidateId;
  let guard = 0;
  while (currentId && guard < 32) {
    if (currentId === ancestorId) return true;
    const node = allNodes.find((n) => n.id === currentId);
    currentId = node ? node.parentId : null;
    guard++;
  }
  return false;
}
