import React from 'react';
import {
  Activity,
  AlertTriangle,
  Film,
  FolderOpen,
  HardDrive,
  Moon,
  Music,
  RefreshCw,
  Search,
  ServerCog,
  Sun,
  X,
} from 'lucide-react';
import { DriveApp } from './components/drive/DriveApp';
import { MoviesApp } from './components/movies/MoviesApp';
import { AudioPlayerBar } from './components/music/AudioPlayerBar';
import { MusicApp } from './components/music/MusicApp';
import { OverviewApp } from './components/overview/OverviewApp';
import { CommandPalette } from './components/shell/CommandPalette';
import { ConnectionModal } from './components/shell/ConnectionModal';
import { ToastStack } from './components/shell/ToastStack';
import { NasProvider, useNas } from './context/NasContext';
import { AppSection } from './types/nas';

const SUPER_APPS: Array<{
  id: AppSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  activeBg: string;
}> = [
  {
    id: 'overview',
    label: 'Overview',
    icon: Activity,
    activeBg: 'bg-[#18181B] text-white dark:bg-[#F4F4F5] dark:text-[#000000]',
  },
  {
    id: 'drive',
    label: 'Drive',
    icon: FolderOpen,
    activeBg: 'bg-[#007AFF] text-white dark:bg-[#0A84FF] dark:text-white',
  },
  {
    id: 'music',
    label: 'Music',
    icon: Music,
    activeBg: 'bg-[#E11D48] text-white dark:bg-[#F43F5E] dark:text-white',
  },
  {
    id: 'movies',
    label: 'Movies',
    icon: Film,
    activeBg: 'bg-[#27272A] text-white dark:bg-[#1C1C22] dark:text-white dark:ring-1 dark:ring-white/25',
  },
];

function RailTooltip({ text }: { text: string }) {
  return (
    <span className="pointer-events-none absolute left-full top-1/2 z-50 ml-2.5 -translate-y-1/2 whitespace-nowrap rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1 text-[11px] font-medium text-[#09090B] opacity-0 shadow-lg transition-opacity duration-150 group-hover:opacity-100 dark:border-[#26262E] dark:bg-[#111115] dark:text-[#F4F4F5]">
      {text}
    </span>
  );
}

function HomeVaultShell() {
  const {
    activeSection,
    setActiveSection,
    theme,
    toggleTheme,
    connection,
    setConnectionModalOpen,
    setCommandPaletteOpen,
    globalError,
    clearGlobalError,
    refreshLibrary,
  } = useNas();

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#FAFAFA] text-[#18181B] dark:bg-[#000000] dark:text-[#F4F4F5]">
      {/* Razor-Slim Icon-Only 4-Super-App Dock Rail */}
      <aside
        aria-label="Primary applications"
        className="flex w-[56px] shrink-0 flex-col items-center justify-between border-r border-[#E4E4E7] bg-[#F4F4F5] py-3.5 dark:border-[#1E1E24] dark:bg-[#050506]"
      >
        <div className="flex flex-col items-center gap-4">
          <button
            type="button"
            onClick={() => setActiveSection('overview')}
            aria-label="HomeVault NAS"
            className="group relative flex h-9 w-9 items-center justify-center rounded-xl border border-[#27272A] bg-[#18181B] text-white shadow-xs transition-transform hover:scale-105 dark:border-white/15 dark:bg-[#0D0D10] dark:text-[#F4F4F5]"
          >
            <HardDrive className="h-[18px] w-[18px]" />
            <RailTooltip text="HomeVault" />
          </button>

          <nav className="flex flex-col items-center gap-1.5">
            {SUPER_APPS.map((app) => {
              const Icon = app.icon;
              const isActive = activeSection === app.id;
              return (
                <button
                  key={app.id}
                  type="button"
                  onClick={() => setActiveSection(app.id)}
                  aria-current={isActive ? 'page' : undefined}
                  aria-label={app.label}
                  className={`group relative flex h-10 w-10 items-center justify-center rounded-xl transition-colors ${
                    isActive
                      ? app.activeBg
                      : 'text-[#52525B] hover:bg-black/6 hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:bg-white/8 dark:hover:text-[#F4F4F5]'
                  }`}
                >
                  <Icon className="h-[18px] w-[18px]" />
                  <RailTooltip text={app.label} />
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Icon Controls */}
        <div className="flex flex-col items-center gap-1.5">
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            aria-label="Search (⌘K)"
            className="group relative flex h-9 w-9 items-center justify-center rounded-xl text-[#52525B] transition-colors hover:bg-black/6 hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:bg-white/8 dark:hover:text-[#F4F4F5]"
          >
            <Search className="h-[17px] w-[17px]" />
            <RailTooltip text="Search · ⌘K" />
          </button>

          <button
            type="button"
            onClick={() => setConnectionModalOpen(true)}
            aria-label="Server Connection"
            className="group relative flex h-9 w-9 items-center justify-center rounded-xl text-[#52525B] transition-colors hover:bg-black/6 hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:bg-white/8 dark:hover:text-[#F4F4F5]"
          >
            <ServerCog className="h-[17px] w-[17px]" />
            <RailTooltip text={connection.hostname} />
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            className="group relative flex h-9 w-9 items-center justify-center rounded-xl text-[#52525B] transition-colors hover:bg-black/6 hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:bg-white/8 dark:hover:text-[#F4F4F5]"
          >
            {theme === 'dark' ? <Sun className="h-[17px] w-[17px]" /> : <Moon className="h-[17px] w-[17px]" />}
            <RailTooltip text={theme === 'dark' ? 'Light Mode' : 'Dark Mode'} />
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {globalError && (
          <div
            role="alert"
            className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#DC2626]/30 bg-[#FEE2E2] px-4 py-2 text-xs text-[#991B1B] dark:border-[#DC2626]/40 dark:bg-[#220B0D] dark:text-[#FCA5A5]"
          >
            <div className="flex min-w-0 items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span className="truncate font-medium">{globalError}</span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => void refreshLibrary()}
                className="inline-flex items-center gap-1 rounded-md bg-[#991B1B] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#7F1D1D] dark:bg-[#DC2626]"
              >
                <RefreshCw className="h-3 w-3" />
                Retry
              </button>
              <button
                type="button"
                onClick={clearGlobalError}
                aria-label="Dismiss error"
                className="rounded p-1 hover:bg-black/10"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        <main className="min-h-0 flex-1 overflow-hidden">
          {activeSection === 'overview' && <OverviewApp />}
          {activeSection === 'drive' && <DriveApp />}
          {activeSection === 'music' && <MusicApp />}
          {activeSection === 'movies' && <MoviesApp />}
        </main>

        <AudioPlayerBar />
      </div>

      <CommandPalette />
      <ConnectionModal />
      <ToastStack />
    </div>
  );
}

export default function App() {
  return (
    <NasProvider>
      <HomeVaultShell />
    </NasProvider>
  );
}
