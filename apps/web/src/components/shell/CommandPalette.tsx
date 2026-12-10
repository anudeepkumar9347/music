import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  CornerDownLeft,
  Film,
  FolderOpen,
  HardDrive,
  ListMusic,
  Moon,
  Music,
  RefreshCw,
  Search,
  ServerCog,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { useNas } from '../../context/NasContext';
import { formatBytes, getKindLabel } from '../../utils/format';

interface PaletteItem {
  id: string;
  group: 'Actions' | 'Drive' | 'Music' | 'Playlists' | 'Movies & TV';
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  onSelect: () => void;
}

export function CommandPalette() {
  const {
    isCommandPaletteOpen,
    setCommandPaletteOpen,
    driveNodes,
    musicTracks,
    playlists,
    movies,
    setActiveSection,
    navigateToJumpTarget,
    setAuditDrawerOpen,
    setConnectionModalOpen,
    refreshLibrary,
    theme,
    toggleTheme,
  } = useNas();

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isCommandPaletteOpen) {
      setQuery('');
      setActiveIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [isCommandPaletteOpen]);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const list: PaletteItem[] = [];

    const actions: PaletteItem[] = [
      {
        id: 'act-overview',
        group: 'Actions',
        title: 'Go to Overview & Server Ops',
        subtitle: 'Telemetry panels, host load, and thresholds',
        icon: Activity,
        onSelect: () => setActiveSection('overview'),
      },
      {
        id: 'act-drive',
        group: 'Actions',
        title: 'Go to Drive',
        subtitle: 'Apple Finder file manager & Quick Look',
        icon: FolderOpen,
        onSelect: () => setActiveSection('drive'),
      },
      {
        id: 'act-music',
        group: 'Actions',
        title: 'Go to Music Studio',
        subtitle: 'Tracks, Albums, Artists, and Playlists',
        icon: Music,
        onSelect: () => setActiveSection('music'),
      },
      {
        id: 'act-movies',
        group: 'Actions',
        title: 'Go to Movies & TV Vault',
        subtitle: 'Movies, TV seasons, and Cinema Player',
        icon: Film,
        onSelect: () => setActiveSection('movies'),
      },
      {
        id: 'act-audit',
        group: 'Actions',
        title: 'Open Audit Log & SMART Disks',
        subtitle: 'Inspect drive health, temperatures, and NAS operations',
        icon: ShieldCheck,
        onSelect: () => {
          setActiveSection('overview');
          setAuditDrawerOpen(true);
        },
      },
      {
        id: 'act-connection',
        group: 'Actions',
        title: 'NAS Connection & Server Settings',
        subtitle: 'Configure Demo NAS or Live NAS API server URL',
        icon: ServerCog,
        onSelect: () => setConnectionModalOpen(true),
      },
      {
        id: 'act-refresh',
        group: 'Actions',
        title: 'Refresh NAS Libraries & Telemetry',
        subtitle: 'Re-sync files, media catalogs, and host metrics',
        icon: RefreshCw,
        onSelect: () => void refreshLibrary(),
      },
      {
        id: 'act-theme',
        group: 'Actions',
        title: theme === 'dark' ? 'Switch to Light Appearance' : 'Switch to Pitch-Black Dark Mode',
        subtitle: 'Toggle workspace chrome theme',
        icon: theme === 'dark' ? Sun : Moon,
        onSelect: () => toggleTheme(),
      },
    ];

    actions.forEach((a) => {
      if (!q || a.title.toLowerCase().includes(q) || a.subtitle.toLowerCase().includes(q)) {
        list.push(a);
      }
    });

    driveNodes
      .filter((n) => !n.isTrashed)
      .filter((n) => !q || n.name.toLowerCase().includes(q) || getKindLabel(n.kind, n.extension).toLowerCase().includes(q))
      .slice(0, q ? 8 : 4)
      .forEach((n) => {
        list.push({
          id: `drv-${n.id}`,
          group: 'Drive',
          title: n.name,
          subtitle: `${getKindLabel(n.kind, n.extension)}${n.kind === 'folder' ? '' : ` · ${formatBytes(n.size)}`}`,
          icon: n.kind === 'folder' ? FolderOpen : HardDrive,
          onSelect: () => navigateToJumpTarget({ kind: 'drive', nodeId: n.id }),
        });
      });

    musicTracks
      .filter(
        (t) =>
          !q ||
          t.title.toLowerCase().includes(q) ||
          t.artist.toLowerCase().includes(q) ||
          t.album.toLowerCase().includes(q)
      )
      .slice(0, q ? 8 : 4)
      .forEach((t) => {
        list.push({
          id: `trk-${t.id}`,
          group: 'Music',
          title: t.title,
          subtitle: `${t.artist} · ${t.album}`,
          icon: Music,
          onSelect: () => navigateToJumpTarget({ kind: 'music-track', trackId: t.id }),
        });
      });

    playlists
      .filter((p) => !q || p.name.toLowerCase().includes(q))
      .slice(0, 4)
      .forEach((p) => {
        list.push({
          id: `pl-${p.id}`,
          group: 'Playlists',
          title: p.name,
          subtitle: `${p.trackIds.length} tracks`,
          icon: ListMusic,
          onSelect: () => navigateToJumpTarget({ kind: 'music-playlist', playlistId: p.id }),
        });
      });

    movies
      .filter(
        (m) =>
          !q ||
          m.title.toLowerCase().includes(q) ||
          m.genre.toLowerCase().includes(q) ||
          m.synopsis.toLowerCase().includes(q)
      )
      .slice(0, q ? 8 : 4)
      .forEach((m) => {
        list.push({
          id: `mov-${m.id}`,
          group: 'Movies & TV',
          title: m.title,
          subtitle: `${m.mediaType === 'tv' ? 'TV Series' : 'Movie'} · ${m.genre} · ${m.releaseDate.slice(0, 4)}`,
          icon: Film,
          onSelect: () => navigateToJumpTarget({ kind: 'movie', movieId: m.id }),
        });
      });

    return list;
  }, [
    query,
    driveNodes,
    musicTracks,
    playlists,
    movies,
    setActiveSection,
    navigateToJumpTarget,
    setAuditDrawerOpen,
    setConnectionModalOpen,
    refreshLibrary,
    theme,
    toggleTheme,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!isCommandPaletteOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setCommandPaletteOpen(false);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((idx) => (items.length === 0 ? 0 : (idx + 1) % items.length));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((idx) => (items.length === 0 ? 0 : (idx - 1 + items.length) % items.length));
      } else if (e.key === 'Enter' && items[activeIndex]) {
        e.preventDefault();
        items[activeIndex].onSelect();
        setCommandPaletteOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isCommandPaletteOpen, items, activeIndex, setCommandPaletteOpen]);

  if (!isCommandPaletteOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 px-4 pt-[12vh] backdrop-blur-xs"
      onClick={() => setCommandPaletteOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-label="Global NAS Command Palette"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[70vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[#E4E4E7] bg-white shadow-2xl dark:border-[#24242C] dark:bg-[#0A0A0C]"
      >
        <div className="flex items-center gap-3 border-b border-[#E4E4E7] px-4 py-3.5 dark:border-[#202026]">
          <Search className="h-4 w-4 shrink-0 text-[#71717A] dark:text-[#A1A1AA]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to Drive files, Music tracks, Playlists, Movies, or Server Ops..."
            className="w-full bg-transparent text-sm text-[#18181B] placeholder-[#71717A] outline-none dark:text-[#F4F4F5]"
          />
          <kbd className="rounded border border-[#E4E4E7] bg-[#FAFAFA] px-1.5 py-0.5 font-mono-tabular text-[10px] text-[#71717A] dark:border-[#24242C] dark:bg-[#000000]">
            ESC
          </kbd>
        </div>

        <div className="flex-1 overflow-y-auto p-2">
          {items.length === 0 ? (
            <p className="py-10 text-center text-xs text-[#71717A]">
              No matching files, tracks, titles, or NAS actions for &ldquo;{query}&rdquo;.
            </p>
          ) : (
            items.map((item, idx) => {
              const Icon = item.icon;
              const isSelected = idx === activeIndex;
              const prevGroup = idx > 0 ? items[idx - 1].group : null;
              const showGroupHeader = item.group !== prevGroup;

              return (
                <React.Fragment key={item.id}>
                  {showGroupHeader && (
                    <p className="px-2.5 pt-2.5 pb-1 font-display text-[11px] font-medium text-[#71717A]">
                      {item.group}
                    </p>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => {
                      item.onSelect();
                      setCommandPaletteOpen(false);
                    }}
                    className={`flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                      isSelected
                        ? 'bg-[#18181B] text-white dark:bg-[#F4F4F5] dark:text-black'
                        : 'text-[#18181B] hover:bg-[#F4F4F5] dark:text-[#F4F4F5] dark:hover:bg-[#141418]'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Icon className={`h-4 w-4 shrink-0 ${isSelected ? '' : 'text-[#71717A]'}`} />
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{item.title}</span>
                        <span
                          className={`block truncate text-[11px] ${
                            isSelected ? 'opacity-80' : 'text-[#71717A] dark:text-[#A1A1AA]'
                          }`}
                        >
                          {item.subtitle}
                        </span>
                      </span>
                    </span>
                    {isSelected && <CornerDownLeft className="h-3.5 w-3.5 shrink-0 opacity-80" />}
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[#E4E4E7] bg-[#FAFAFA] px-4 py-2 text-[11px] text-[#71717A] dark:border-[#202026] dark:bg-[#050506]">
          <span>↑↓ Navigate · ↵ Open · Esc Dismiss</span>
          <span className="font-mono-tabular">⌘K / Ctrl+K</span>
        </div>
      </div>
    </div>
  );
}
