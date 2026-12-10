import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Box,
  Camera,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Eye,
  EyeOff,
  Film,
  FolderOpen,
  GripVertical,
  Music,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Thermometer,
  Users,
  X,
} from 'lucide-react';
import { useNas } from '../../context/NasContext';
import {
  DashboardPanelConfig,
  PanelColSpan,
  PanelId,
  PanelRowHeight,
  TimeRange,
} from '../../types/nas';
import { formatBytes, formatDateTime, formatUptime } from '../../utils/format';
import { ActiveSessionsView, ServicesContainersView, SnapshotsTasksView } from './ServerOpsViews';
import { LibraryDistributionChart, TimeSeriesChart } from './TelemetryCharts';

type OverviewTab = 'telemetry' | 'services' | 'snapshots' | 'sessions';

const TIME_RANGES: Array<{ value: TimeRange; label: string }> = [
  { value: '1h', label: '1h' },
  { value: '3h', label: '3h' },
  { value: '6h', label: '6h' },
  { value: '24h', label: '24h' },
];

const COL_SPAN_CLASSES: Record<PanelColSpan, string> = {
  4: 'col-span-12 lg:col-span-4',
  6: 'col-span-12 lg:col-span-6',
  8: 'col-span-12 lg:col-span-8',
  12: 'col-span-12',
};

const ROW_HEIGHT_PX: Record<PanelRowHeight, number> = {
  sm: 132,
  md: 174,
  lg: 244,
};

const ROW_HEIGHT_LABELS: Record<PanelRowHeight, string> = {
  sm: 'Compact',
  md: 'Standard',
  lg: 'Tall',
};

const COL_SNAP_STEPS: PanelColSpan[] = [4, 6, 8, 12];
const HEIGHT_SNAP_STEPS: PanelRowHeight[] = ['sm', 'md', 'lg'];

function snapColSpan(rawCols: number): PanelColSpan {
  let closest: PanelColSpan = 6;
  let minDiff = Infinity;
  for (const step of COL_SNAP_STEPS) {
    const diff = Math.abs(rawCols - step);
    if (diff < minDiff) {
      minDiff = diff;
      closest = step;
    }
  }
  return closest;
}

export function OverviewApp() {
  const {
    host,
    connection,
    setConnectionModalOpen,
    refreshLibrary,
    isLoading,
    timeRange,
    setTimeRange,
    metrics,
    panels,
    togglePanelVisibility,
    togglePanelCollapse,
    resizePanelGrid,
    movePanel,
    reorderPanelById,
    restoreDefaultPanels,
    refreshHostTelemetry,
    alertThresholds,
    updateAlertThresholds,
    smartDrives,
    auditLog,
    isAuditDrawerOpen,
    setAuditDrawerOpen,
    activeSessions,
    driveNodes,
    musicTracks,
    movies,
    setActiveSection,
  } = useNas();

  const [activeTab, setActiveTab] = useState<OverviewTab>('telemetry');
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [auditTab, setAuditTab] = useState<'audit' | 'smart'>('audit');
  const [draggingPanelId, setDraggingPanelId] = useState<PanelId | null>(null);
  const [dragOverPanelId, setDragOverPanelId] = useState<PanelId | null>(null);

  // Corner-drag resize state
  const gridRef = useRef<HTMLElement | null>(null);
  const [resizingState, setResizingState] = useState<{
    id: PanelId;
    colSpan: PanelColSpan;
    rowHeight: PanelRowHeight;
  } | null>(null);

  const resizeSessionRef = useRef<{
    id: PanelId;
    startX: number;
    startY: number;
    startColSpan: PanelColSpan;
    startHeightIdx: number;
    colWidthPx: number;
  } | null>(null);

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const session = resizeSessionRef.current;
      if (!session) return;

      const deltaX = e.clientX - session.startX;
      const deltaY = e.clientY - session.startY;

      const deltaCols = deltaX / Math.max(48, session.colWidthPx);
      const nextColSpan = snapColSpan(session.startColSpan + deltaCols);

      const heightStepShift = Math.round(deltaY / 52);
      const nextHeightIdx = Math.max(
        0,
        Math.min(HEIGHT_SNAP_STEPS.length - 1, session.startHeightIdx + heightStepShift)
      );
      const nextRowHeight = HEIGHT_SNAP_STEPS[nextHeightIdx];

      resizePanelGrid(session.id, nextColSpan, nextRowHeight);
      setResizingState({ id: session.id, colSpan: nextColSpan, rowHeight: nextRowHeight });
    };

    const onPointerUp = () => {
      if (!resizeSessionRef.current) return;
      resizeSessionRef.current = null;
      setResizingState(null);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [resizePanelGrid]);

  const startCornerResize = (panel: DashboardPanelConfig, e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const gridRect = gridRef.current?.getBoundingClientRect();
    const colWidthPx = gridRect ? gridRect.width / 12 : 96;
    const startHeightIdx = Math.max(0, HEIGHT_SNAP_STEPS.indexOf(panel.rowHeight));

    resizeSessionRef.current = {
      id: panel.id,
      startX: e.clientX,
      startY: e.clientY,
      startColSpan: panel.colSpan,
      startHeightIdx,
      colWidthPx,
    };
    setResizingState({ id: panel.id, colSpan: panel.colSpan, rowHeight: panel.rowHeight });
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'nwse-resize';
  };

  const driveFileCount = useMemo(
    () => driveNodes.filter((n) => !n.isTrashed && n.kind !== 'folder').length,
    [driveNodes]
  );
  const driveFolderCount = useMemo(
    () => driveNodes.filter((n) => !n.isTrashed && n.kind === 'folder').length,
    [driveNodes]
  );

  const memPct = host.memoryTotalBytes > 0
    ? Math.round((host.memoryUsedBytes / host.memoryTotalBytes) * 100)
    : null;
  const storagePct = host.storageTotalBytes > 0
    ? Math.round((host.storageUsedBytes / host.storageTotalBytes) * 100)
    : null;

  const activeAlerts = useMemo(() => {
    const list: string[] = [];
    if (host.sensorAvailable && host.cpuTempC !== null && host.cpuTempC >= alertThresholds.cpuTempC) {
      list.push(`CPU temp ${host.cpuTempC}°C exceeds ${alertThresholds.cpuTempC}°C threshold`);
    }
    if (memPct !== null && memPct >= alertThresholds.memoryPct) {
      list.push(`Memory usage ${memPct}% exceeds ${alertThresholds.memoryPct}% threshold`);
    }
    if (storagePct !== null && storagePct >= alertThresholds.storagePct) {
      list.push(`Pool capacity ${storagePct}% exceeds ${alertThresholds.storagePct}% threshold`);
    }
    return list;
  }, [host.sensorAvailable, host.cpuTempC, memPct, storagePct, alertThresholds]);

  const visiblePanels = useMemo(() => panels.filter((p) => p.visible), [panels]);

  const distributionItems = useMemo(
    () => [
      { id: 'drive' as const, label: 'Drive Files', count: driveFileCount, color: '#0A84FF' },
      { id: 'music' as const, label: 'Music Tracks', count: musicTracks.length, color: '#E11D48' },
      { id: 'movies' as const, label: 'Movies & TV', count: movies.length, color: '#71717A' },
    ],
    [driveFileCount, musicTracks.length, movies.length]
  );

  const renderPanelBody = (panel: DashboardPanelConfig) => {
    const chartHeight = ROW_HEIGHT_PX[panel.rowHeight] || 174;
    switch (panel.id) {
      case 'cpu_util':
        return (
          <TimeSeriesChart
            data={metrics}
            unit="%"
            yMax={100}
            height={chartHeight}
            series={[{ key: 'cpuUtil', label: 'CPU Load', color: '#10B981', unit: '%', fillOpacity: 0.14 }]}
          />
        );
      case 'cpu_temp':
        if (!host.sensorAvailable) {
          return (
            <div className="flex flex-col items-start justify-between gap-3 rounded-lg border border-dashed border-[#E4E4E7] bg-[#FAFAFA] p-4 dark:border-[#222228] dark:bg-[#050507]">
              <div className="flex items-start gap-2.5">
                <Thermometer className="mt-0.5 h-4 w-4 shrink-0 text-[#71717A]" />
                <div>
                  <p className="text-sm font-medium text-[#09090B] dark:text-[#F4F4F5]">
                    Thermal sensor unavailable on host
                  </p>
                  <p className="mt-0.5 text-xs text-[#52525B] dark:text-[#A1A1AA]">
                    This host kernel does not expose a readable lm-sensors package temperature node.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={refreshHostTelemetry}
                className="rounded-md border border-[#E4E4E7] bg-white px-3 py-1.5 text-xs font-medium text-[#09090B] transition-colors hover:bg-[#F3F3F5] dark:border-[#24242B] dark:bg-[#141418] dark:text-[#F4F4F5] dark:hover:bg-[#1C1C22]"
              >
                Refresh host telemetry
              </button>
            </div>
          );
        }
        return (
          <TimeSeriesChart
            data={metrics}
            unit="°"
            yMax={85}
            height={chartHeight}
            thresholdValue={alertThresholds.cpuTempC}
            thresholdLabel={`Alert ${alertThresholds.cpuTempC}°C`}
            series={[{ key: 'cpuTemp', label: 'Package Temp', color: '#F97316', unit: '°C', fillOpacity: 0.14 }]}
          />
        );
      case 'network_io':
        return (
          <TimeSeriesChart
            data={metrics}
            unit=""
            height={chartHeight}
            series={[
              { key: 'netRx', label: 'Receive (Rx)', color: '#0EA5E9', unit: ' Mbps', fillOpacity: 0.14 },
              { key: 'netTx', label: 'Transmit (Tx)', color: '#10B981', unit: ' Mbps', fillOpacity: 0.08 },
            ]}
          />
        );
      case 'disk_io':
        return (
          <TimeSeriesChart
            data={metrics}
            unit=""
            height={chartHeight}
            series={[
              { key: 'diskRead', label: 'Read', color: '#10B981', unit: ' MB/s', fillOpacity: 0.14 },
              { key: 'diskWrite', label: 'Write', color: '#F97316', unit: ' MB/s', fillOpacity: 0.08 },
            ]}
          />
        );
      case 'load_avg':
        return (
          <TimeSeriesChart
            data={metrics}
            unit=""
            height={chartHeight}
            series={[
              { key: 'load1', label: '1m', color: '#0EA5E9', unit: '' },
              { key: 'load5', label: '5m', color: '#10B981', unit: '' },
              { key: 'load15', label: '15m', color: '#71717A', unit: '' },
            ]}
          />
        );
      case 'memory_usage':
        if (host.memoryTotalBytes <= 0 || metrics.length === 0) {
          return <p className="rounded-lg border border-dashed border-[#E4E4E7] p-4 text-xs text-[#71717A] dark:border-[#222228]">Memory telemetry is unavailable from the NAS API.</p>;
        }
        const memoryTotalGB = host.memoryTotalBytes / 1024 ** 3;
        return (
          <TimeSeriesChart
            data={metrics}
            unit="G"
            yMax={memoryTotalGB}
            height={chartHeight}
            thresholdValue={Number(((alertThresholds.memoryPct / 100) * memoryTotalGB).toFixed(1))}
            thresholdLabel={`Alert ${alertThresholds.memoryPct}%`}
            series={[
              { key: 'memUsedGB', label: 'Used RAM', color: '#0EA5E9', unit: ' GB', fillOpacity: 0.14 },
              { key: 'memAvailGB', label: 'Available RAM', color: '#71717A', unit: ' GB' },
            ]}
          />
        );
      case 'filesystem_capacity': {
        if (host.storageTotalBytes <= 0 || metrics.length === 0) {
          return <p className="rounded-lg border border-dashed border-[#E4E4E7] p-4 text-xs text-[#71717A] dark:border-[#222228]">Storage telemetry is unavailable from the NAS API.</p>;
        }
        const storageTotalTB = host.storageTotalBytes / 1024 ** 4;
        const storageAlert = storagePct !== null && storagePct >= alertThresholds.storagePct;
        return (
          <div className="space-y-3">
            <TimeSeriesChart
              data={metrics}
              unit="T"
              yMax={storageTotalTB}
              height={Math.max(118, chartHeight - 36)}
              thresholdValue={Number(((alertThresholds.storagePct / 100) * storageTotalTB).toFixed(1))}
              thresholdLabel={`Alert ${alertThresholds.storagePct}%`}
              series={[
                { key: 'fsUsedTB', label: 'Used', color: storageAlert ? '#DC2626' : '#10B981', unit: ' TB', fillOpacity: 0.14 },
                { key: 'fsAvailTB', label: 'Available', color: '#71717A', unit: ' TB' },
              ]}
            />
            <div className="space-y-1.5 border-t border-[#E4E4E7] pt-2.5 dark:border-[#202026]">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#52525B] dark:text-[#A1A1AA]">Storage Pool</span>
                <span className="font-mono-tabular font-medium text-[#09090B] dark:text-[#F4F4F5]">
                  {formatBytes(host.storageUsedBytes)} / {formatBytes(host.storageTotalBytes)} ({storagePct}%)
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E4E4E7] dark:bg-[#1C1C22]">
                <div
                  className={`h-full rounded-full ${storageAlert ? 'bg-[#DC2626]' : 'bg-[#18181B] dark:bg-[#F4F4F5]'}`}
                  style={{ width: `${storagePct}%` }}
                />
              </div>
            </div>
          </div>
        );
      }
      case 'library_distribution':
        return (
          <div
            className="flex items-center"
            style={{ minHeight: `${Math.max(120, chartHeight - 16)}px` }}
          >
            <div className="w-full">
              <LibraryDistributionChart items={distributionItems} onSelect={(section) => setActiveSection(section)} />
            </div>
          </div>
        );
    }
  };

  return (
    <div className="relative flex h-full flex-col overflow-hidden bg-[#FAFAFA] dark:bg-[#000000]">
      {/* Server Ops Top Toolbar */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#E4E4E7] bg-white px-5 py-3 dark:border-[#1E1E24] dark:bg-[#08080A]">
        <div className="flex flex-wrap items-center gap-4 min-w-0">
          <div className="flex items-baseline gap-2.5 min-w-0">
            <h1 className="font-display text-base font-semibold text-[#09090B] dark:text-[#F4F4F5]">
              Overview
            </h1>
            <span className="truncate font-mono-tabular text-xs text-[#71717A]">
              {connection.hostname} · {host.ipAddress}
            </span>
          </div>

          {/* Sub-section Navigation */}
          <nav
            aria-label="Server Ops sections"
            className="flex items-center rounded-lg border border-[#E4E4E7] bg-[#F3F3F5] p-0.5 text-xs dark:border-[#222228] dark:bg-[#000000]"
          >
            {[
              { id: 'telemetry' as const, label: 'Telemetry', icon: Activity },
              { id: 'services' as const, label: 'Services & Containers', icon: Box },
              { id: 'snapshots' as const, label: 'Snapshots', icon: Camera },
              { id: 'sessions' as const, label: `Sessions (${activeSessions.length})`, icon: Users },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[#18181B] text-white dark:bg-[#F4F4F5] dark:text-[#000000]'
                      : 'text-[#52525B] hover:text-[#09090B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {activeTab === 'telemetry' && (
            <div
              role="group"
              aria-label="Historical telemetry time range"
              className="flex items-center rounded-lg border border-[#E4E4E7] bg-[#F3F3F5] p-0.5 dark:border-[#222228] dark:bg-[#000000]"
            >
              {TIME_RANGES.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setTimeRange(opt.value)}
                  className={`rounded-md px-2 py-1 font-mono-tabular text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    timeRange === opt.value
                      ? 'bg-[#18181B] text-white dark:bg-[#F4F4F5] dark:text-[#000000]'
                      : 'text-[#52525B] hover:text-[#09090B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => setAuditDrawerOpen(!isAuditDrawerOpen)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              isAuditDrawerOpen
                ? 'border-[#18181B] bg-[#18181B] text-white dark:border-[#F4F4F5] dark:bg-[#F4F4F5] dark:text-[#000000]'
                : 'border-[#E4E4E7] bg-white text-[#09090B] hover:bg-[#F3F3F5] dark:border-[#222228] dark:bg-[#0D0D10] dark:text-[#F4F4F5] dark:hover:bg-[#16161B]'
            }`}
          >
            <ClipboardList className="h-3.5 w-3.5" />
            Audit &amp; SMART
          </button>

          {activeTab === 'telemetry' && (
            <button
              type="button"
              onClick={() => setCustomizeOpen((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                customizeOpen
                  ? 'border-[#18181B] bg-[#18181B] text-white dark:border-[#F4F4F5] dark:bg-[#F4F4F5] dark:text-[#000000]'
                  : 'border-[#E4E4E7] bg-white text-[#09090B] hover:bg-[#F3F3F5] dark:border-[#222228] dark:bg-[#0D0D10] dark:text-[#F4F4F5] dark:hover:bg-[#16161B]'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Panels &amp; Alerts
            </button>
          )}

          <button
            type="button"
            onClick={() => void refreshLibrary()}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 text-xs font-medium text-[#09090B] transition-colors hover:bg-[#F3F3F5] disabled:opacity-60 dark:border-[#222228] dark:bg-[#0D0D10] dark:text-[#F4F4F5] dark:hover:bg-[#16161B] whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </header>

      {/* Main Scrollable Workspace */}
      <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-5">
        <div className="mx-auto max-w-[1480px] space-y-3">
          {/* Active Alert Threshold Banner */}
          {activeAlerts.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#DC2626]/40 bg-[#FEE2E2]/80 px-4 py-2.5 text-xs text-[#991B1B] dark:border-[#DC2626]/45 dark:bg-[#1C0B0D] dark:text-[#FCA5A5]">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="h-4 w-4 shrink-0 text-[#DC2626] dark:text-[#F87171]" />
                <span className="font-medium">Threshold Alert: {activeAlerts.join(' · ')}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('telemetry');
                  setCustomizeOpen(true);
                }}
                className="font-medium underline hover:opacity-80"
              >
                Adjust Thresholds
              </button>
            </div>
          )}

          {activeTab === 'services' ? (
            <ServicesContainersView />
          ) : activeTab === 'snapshots' ? (
            <SnapshotsTasksView />
          ) : activeTab === 'sessions' ? (
            <ActiveSessionsView />
          ) : (
            <>
              {/* Panel Customizer & Alert Thresholds Drawer */}
              {customizeOpen && (
                <section className="rounded-xl border border-[#E4E4E7] bg-white p-4 dark:border-[#222228] dark:bg-[#0D0D10]">
                  <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E4E7] pb-3 dark:border-[#202026]">
                    <div>
                      <h2 className="font-display text-sm font-semibold text-[#09090B] dark:text-[#F4F4F5]">
                        Monitoring Layout &amp; Alert Thresholds
                      </h2>
                      <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                        Drag cards to reorder or grab any card&apos;s bottom-right corner handle to resize width &amp; height.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={refreshHostTelemetry}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-[#F3F3F5] px-3 py-1.5 text-xs font-medium text-[#09090B] hover:bg-[#E4E4E7] dark:border-[#24242B] dark:bg-[#141418] dark:text-[#F4F4F5]"
                      >
                        <Thermometer className="h-3.5 w-3.5" />
                        Sensor: {host.sensorAvailable ? 'Readable' : 'Unavailable'}
                      </button>
                      <button
                        type="button"
                        onClick={restoreDefaultPanels}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-white px-3 py-1.5 text-xs font-medium text-[#09090B] hover:bg-[#F3F3F5] dark:border-[#24242B] dark:bg-[#08080A] dark:text-[#F4F4F5]"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Restore Defaults
                      </button>
                    </div>
                  </div>

                  {/* Alert Threshold Sliders */}
                  <div className="mb-3.5 grid grid-cols-1 gap-2.5 border-b border-[#E4E4E7] pb-3.5 dark:border-[#202026] md:grid-cols-3">
                    <label className="rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-3 text-xs dark:border-[#222228] dark:bg-[#060608]">
                      <div className="flex justify-between">
                        <span className="font-medium text-[#09090B] dark:text-[#F4F4F5]">CPU Temp Alert</span>
                        <span className="font-mono-tabular font-semibold text-[#09090B] dark:text-[#F4F4F5]">
                          {alertThresholds.cpuTempC}°C
                        </span>
                      </div>
                      <input
                        type="range"
                        min={40}
                        max={85}
                        value={alertThresholds.cpuTempC}
                        onChange={(e) => updateAlertThresholds({ cpuTempC: Number(e.target.value) })}
                        className="mt-2 h-1.5 w-full accent-[#18181B] dark:accent-[#F4F4F5]"
                      />
                    </label>

                    <label className="rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-3 text-xs dark:border-[#222228] dark:bg-[#060608]">
                      <div className="flex justify-between">
                        <span className="font-medium text-[#09090B] dark:text-[#F4F4F5]">Memory Alert</span>
                        <span className="font-mono-tabular font-semibold text-[#09090B] dark:text-[#F4F4F5]">
                          {alertThresholds.memoryPct}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={35}
                        max={95}
                        value={alertThresholds.memoryPct}
                        onChange={(e) => updateAlertThresholds({ memoryPct: Number(e.target.value) })}
                        className="mt-2 h-1.5 w-full accent-[#18181B] dark:accent-[#F4F4F5]"
                      />
                    </label>

                    <label className="rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-3 text-xs dark:border-[#222228] dark:bg-[#060608]">
                      <div className="flex justify-between">
                        <span className="font-medium text-[#09090B] dark:text-[#F4F4F5]">Storage Pool Alert</span>
                        <span className="font-mono-tabular font-semibold text-[#09090B] dark:text-[#F4F4F5]">
                          {alertThresholds.storagePct}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={50}
                        max={95}
                        value={alertThresholds.storagePct}
                        onChange={(e) => updateAlertThresholds({ storagePct: Number(e.target.value) })}
                        className="mt-2 h-1.5 w-full accent-[#18181B] dark:accent-[#F4F4F5]"
                      />
                    </label>
                  </div>

                  {/* Panel Visibility & Order Controls (no numeric resize buttons) */}
                  <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-4">
                    {panels.map((panel, index) => (
                      <div
                        key={panel.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-2 dark:border-[#222228] dark:bg-[#060608]"
                      >
                        <button
                          type="button"
                          onClick={() => togglePanelVisibility(panel.id)}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          {panel.visible ? (
                            <Eye className="h-3.5 w-3.5 shrink-0 text-[#09090B] dark:text-[#F4F4F5]" />
                          ) : (
                            <EyeOff className="h-3.5 w-3.5 shrink-0 text-[#71717A]" />
                          )}
                          <span
                            className={`truncate text-xs font-medium ${
                              panel.visible ? 'text-[#09090B] dark:text-[#F4F4F5]' : 'text-[#71717A] line-through'
                            }`}
                          >
                            {panel.title}
                          </span>
                        </button>

                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            disabled={index === 0}
                            onClick={() => movePanel(panel.id, 'up')}
                            aria-label={`Move ${panel.title} up`}
                            className="rounded p-1 text-[#71717A] hover:bg-white disabled:opacity-30 dark:hover:bg-[#141418]"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={index === panels.length - 1}
                            onClick={() => movePanel(panel.id, 'down')}
                            aria-label={`Move ${panel.title} down`}
                            className="rounded p-1 text-[#71717A] hover:bg-white disabled:opacity-30 dark:hover:bg-[#141418]"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Row 1: Host Telemetry KPI Strip + Content Library Counters (tight gap-2.5) */}
              <section className="grid grid-cols-1 gap-2.5 xl:grid-cols-12">
                <div className="rounded-xl border border-[#E4E4E7] bg-white p-4 dark:border-[#202026] dark:bg-[#0D0D10] xl:col-span-8">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Server className="h-4 w-4 text-[#18181B] dark:text-[#F4F4F5]" />
                      <h2 className="font-display text-sm font-semibold text-[#09090B] dark:text-[#F4F4F5]">
                        Host Health
                      </h2>
                    </div>
                    <div className="flex items-center gap-2.5 text-xs">
                      <span className="font-medium text-[#16A34A] dark:text-[#4ADE80]">
                        {host.status === 'online' ? 'Online' : host.status === 'offline' ? 'Offline' : 'Degraded'}
                      </span>
                      <span className="text-[#D4D4D8] dark:text-[#27272A]">·</span>
                      <button
                        type="button"
                        onClick={() => setConnectionModalOpen(true)}
                        className="font-medium text-[#52525B] transition-colors hover:text-[#09090B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]"
                      >
                        {connection.mode === 'demo' ? 'Demo · Connect' : 'Live NAS'}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div>
                      <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">CPU Utilization</p>
                      <p className="mt-1 font-mono-tabular text-2xl font-semibold text-[#09090B] dark:text-[#F4F4F5]">
                        {host.status === 'online' ? `${host.cpuUtilization.toFixed(1)}%` : '—'}
                      </p>
                      <p
                        className={`mt-0.5 font-mono-tabular text-xs ${
                          host.sensorAvailable && host.cpuTempC !== null && host.cpuTempC >= alertThresholds.cpuTempC
                            ? 'font-medium text-[#DC2626] dark:text-[#F87171]'
                            : 'text-[#71717A]'
                        }`}
                      >
                        {host.status !== 'online'
                          ? 'Telemetry unavailable'
                          : `${host.cpuCores} threads · ${host.sensorAvailable && host.cpuTempC !== null ? `${host.cpuTempC}°C` : 'No sensor'}`}
                      </p>
                    </div>

                    <div>
                      <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">Memory Usage</p>
                      <p
                        className={`mt-1 font-mono-tabular text-2xl font-semibold ${
                          memPct !== null && memPct >= alertThresholds.memoryPct
                            ? 'text-[#DC2626] dark:text-[#F87171]'
                            : 'text-[#09090B] dark:text-[#F4F4F5]'
                        }`}
                      >
                        {memPct === null ? '—' : `${memPct}%`}
                      </p>
                      <p className="mt-0.5 font-mono-tabular text-xs text-[#71717A]">
                        {host.memoryTotalBytes > 0
                          ? `${formatBytes(host.memoryUsedBytes)} / ${formatBytes(host.memoryTotalBytes, 0)}`
                          : 'Unavailable'}
                      </p>
                    </div>

                    <div>
                      <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">Host Uptime</p>
                      <p className="mt-1 font-mono-tabular text-2xl font-semibold text-[#09090B] dark:text-[#F4F4F5]">
                        {host.status === 'online' ? formatUptime(host.uptimeSeconds) : '—'}
                      </p>
                      <p className="mt-0.5 font-mono-tabular text-xs text-[#71717A]">
                        {host.status === 'online' ? `Load ${host.loadAvg.join(' / ')}` : 'Telemetry unavailable'}
                      </p>
                    </div>

                    <div>
                      <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">Filesystem Storage</p>
                      <p
                        className={`mt-1 font-mono-tabular text-2xl font-semibold ${
                          storagePct !== null && storagePct >= alertThresholds.storagePct
                            ? 'text-[#DC2626] dark:text-[#F87171]'
                            : 'text-[#09090B] dark:text-[#F4F4F5]'
                        }`}
                      >
                        {storagePct === null ? '—' : `${storagePct}%`}
                      </p>
                      <p className="mt-0.5 font-mono-tabular text-xs text-[#71717A]">
                        {host.storageTotalBytes > 0
                          ? `${formatBytes(host.storageUsedBytes)} of ${formatBytes(host.storageTotalBytes, 0)}`
                          : 'Unavailable'}
                      </p>
                    </div>
                  </div>

                  <div className="mt-3.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E4E4E7] dark:bg-[#1C1C22]">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        storagePct !== null && storagePct >= alertThresholds.storagePct ? 'bg-[#DC2626]' : 'bg-[#18181B] dark:bg-[#F4F4F5]'
                      }`}
                      style={{ width: `${storagePct ?? 0}%` }}
                    />
                  </div>
                </div>

                <div className="rounded-xl border border-[#E4E4E7] bg-white p-4 dark:border-[#202026] dark:bg-[#0D0D10] xl:col-span-4">
                  <div className="mb-2.5 flex items-center justify-between">
                    <h2 className="font-display text-sm font-semibold text-[#09090B] dark:text-[#F4F4F5]">
                      Content Libraries
                    </h2>
                    <span className="font-mono-tabular text-xs text-[#71717A]">
                      {driveFileCount + musicTracks.length + movies.length} indexed
                    </span>
                  </div>

                  <div className="divide-y divide-[#E4E4E7] dark:divide-[#1C1C22]">
                    <button
                      type="button"
                      onClick={() => setActiveSection('drive')}
                      className="flex w-full items-center justify-between py-2.5 text-left transition-colors hover:opacity-80"
                    >
                      <span className="flex items-center gap-2.5">
                        <FolderOpen className="h-4 w-4 text-[#007AFF] dark:text-[#0A84FF]" />
                        <span className="text-xs font-medium text-[#09090B] dark:text-[#F4F4F5]">Drive</span>
                        <span className="text-[11px] text-[#71717A]">{driveFolderCount} folders</span>
                      </span>
                      <span className="font-mono-tabular text-sm font-semibold text-[#09090B] dark:text-[#F4F4F5]">
                        {driveFileCount}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveSection('music')}
                      className="flex w-full items-center justify-between py-2.5 text-left transition-colors hover:opacity-80"
                    >
                      <span className="flex items-center gap-2.5">
                        <Music className="h-4 w-4 text-[#E11D48] dark:text-[#FB3758]" />
                        <span className="text-xs font-medium text-[#09090B] dark:text-[#F4F4F5]">Music</span>
                      </span>
                      <span className="font-mono-tabular text-sm font-semibold text-[#09090B] dark:text-[#F4F4F5]">
                        {musicTracks.length}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveSection('movies')}
                      className="flex w-full items-center justify-between pt-2.5 text-left transition-colors hover:opacity-80"
                    >
                      <span className="flex items-center gap-2.5">
                        <Film className="h-4 w-4 text-[#52525B] dark:text-[#D4D4D8]" />
                        <span className="text-xs font-medium text-[#09090B] dark:text-[#F4F4F5]">Movies &amp; TV</span>
                      </span>
                      <span className="font-mono-tabular text-sm font-semibold text-[#09090B] dark:text-[#F4F4F5]">
                        {movies.length}
                      </span>
                    </button>
                  </div>
                </div>
              </section>

              {/* Row 2: Corner-Resizable & Drag-Reorderable Monitoring Panels (tight gap-2.5) */}
              {visiblePanels.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#E4E4E7] bg-white px-6 py-14 text-center dark:border-[#222228] dark:bg-[#0D0D10]">
                  <Activity className="h-8 w-8 text-[#71717A]" />
                  <h3 className="mt-3 font-display text-base font-semibold text-[#09090B] dark:text-[#F4F4F5]">
                    All monitoring panels are hidden
                  </h3>
                  <button
                    type="button"
                    onClick={restoreDefaultPanels}
                    className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#18181B] px-4 py-2 text-xs font-medium text-white hover:opacity-90 dark:bg-[#F4F4F5] dark:text-[#000000]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Restore Default Panels
                  </button>
                </div>
              ) : (
                <section ref={gridRef} className="grid grid-cols-12 gap-2.5">
                  {visiblePanels.map((panel) => {
                    const fullIdx = panels.findIndex((p) => p.id === panel.id);
                    const isDragOver = dragOverPanelId === panel.id && draggingPanelId !== panel.id;
                    const isResizing = resizingState?.id === panel.id;

                    return (
                      <article
                        key={panel.id}
                        draggable={!resizingState}
                        onDragStart={() => setDraggingPanelId(panel.id)}
                        onDragEnd={() => {
                          setDraggingPanelId(null);
                          setDragOverPanelId(null);
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDragOverPanelId(panel.id);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (draggingPanelId) reorderPanelById(draggingPanelId, panel.id);
                          setDraggingPanelId(null);
                          setDragOverPanelId(null);
                        }}
                        className={`${COL_SPAN_CLASSES[panel.colSpan]} group relative rounded-xl border bg-white transition-shadow dark:bg-[#0D0D10] ${
                          isResizing
                            ? 'border-[#0EA5E9] ring-1 ring-[#0EA5E9]'
                            : isDragOver
                              ? 'border-[#18181B] ring-1 ring-[#18181B] dark:border-[#F4F4F5] dark:ring-[#F4F4F5]'
                              : 'border-[#E4E4E7] dark:border-[#202026]'
                        } ${draggingPanelId === panel.id ? 'opacity-50' : ''}`}
                      >
                        <div className="flex items-center justify-between gap-2 border-b border-[#E4E4E7] px-3.5 py-2.5 dark:border-[#1B1B20]">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span
                              title="Drag to reorder panel"
                              className="cursor-grab text-[#A1A1AA] hover:text-[#09090B] active:cursor-grabbing dark:text-[#52525B] dark:hover:text-[#F4F4F5]"
                            >
                              <GripVertical className="h-3.5 w-3.5" />
                            </span>
                            <button
                              type="button"
                              onClick={() => togglePanelCollapse(panel.id)}
                              aria-label={panel.collapsed ? `Expand ${panel.title}` : `Collapse ${panel.title}`}
                              className="rounded p-0.5 text-[#71717A] hover:bg-[#F3F3F5] hover:text-[#09090B] dark:hover:bg-[#16161B] dark:hover:text-[#F4F4F5]"
                            >
                              {panel.collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                            </button>
                            <div className="min-w-0">
                              <h3 className="truncate font-display text-xs font-semibold text-[#09090B] dark:text-[#F4F4F5]">
                                {panel.title}
                              </h3>
                              <p className="truncate text-[11px] text-[#71717A]">{panel.subtitle}</p>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-0.5">
                            <button
                              type="button"
                              disabled={fullIdx <= 0}
                              onClick={() => movePanel(panel.id, 'up')}
                              title="Move earlier"
                              className="rounded p-1 text-[#71717A] hover:bg-[#F3F3F5] disabled:opacity-30 dark:hover:bg-[#16161B]"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={fullIdx >= panels.length - 1}
                              onClick={() => movePanel(panel.id, 'down')}
                              title="Move later"
                              className="rounded p-1 text-[#71717A] hover:bg-[#F3F3F5] disabled:opacity-30 dark:hover:bg-[#16161B]"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => togglePanelVisibility(panel.id)}
                              title="Hide panel"
                              className="rounded p-1 text-[#71717A] hover:bg-[#F3F3F5] dark:hover:bg-[#16161B]"
                            >
                              <EyeOff className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {!panel.collapsed && (
                          <div className="p-3.5">{renderPanelBody(panel)}</div>
                        )}

                        {/* Live Resize Dimension Hint (only visible during active drag) */}
                        {isResizing && (
                          <div className="pointer-events-none absolute bottom-2 right-7 rounded bg-[#18181B]/90 px-2 py-0.5 font-mono-tabular text-[10px] font-medium text-white dark:bg-[#F4F4F5] dark:text-[#000000]">
                            {resizingState.colSpan}/12 cols · {ROW_HEIGHT_LABELS[resizingState.rowHeight]}
                          </div>
                        )}

                        {/* Tactile Bottom-Right Corner Drag Resize Grip */}
                        {!panel.collapsed && (
                          <button
                            type="button"
                            onPointerDown={(e) => startCornerResize(panel, e)}
                            title="Drag corner to resize panel"
                            aria-label={`Resize ${panel.title} panel`}
                            className="absolute right-0 bottom-0 flex h-5 w-5 cursor-nwse-resize items-end justify-end rounded-br-xl p-1 text-[#A1A1AA] opacity-35 transition-opacity hover:opacity-100 group-hover:opacity-80 dark:text-[#71717A]"
                          >
                            <svg width="10" height="10" viewBox="0 0 10 10" className="pointer-events-none">
                              <path
                                d="M9 1L1 9M9 5L5 9M9 8.5L8.5 9"
                                stroke="currentColor"
                                strokeWidth="1.25"
                                strokeLinecap="round"
                              />
                            </svg>
                          </button>
                        )}
                      </article>
                    );
                  })}
                </section>
              )}
            </>
          )}
        </div>
      </div>

      {/* Server Ops Slide-Over Drawer: Audit Log & SMART Disk Health */}
      {isAuditDrawerOpen && (
        <div
          className="fixed inset-0 z-40 flex justify-end bg-black/55 backdrop-blur-xs"
          onClick={() => setAuditDrawerOpen(false)}
        >
          <aside
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-full max-w-xl flex-col border-l border-[#E4E4E7] bg-white shadow-2xl dark:border-[#222228] dark:bg-[#08080A]"
          >
            <div className="flex items-center justify-between border-b border-[#E4E4E7] px-5 py-3.5 dark:border-[#1E1E24]">
              <div className="flex items-center gap-3">
                <h2 className="font-display text-sm font-semibold text-[#09090B] dark:text-[#F4F4F5]">
                  Server Operations Console
                </h2>
                <div className="flex items-center rounded-lg border border-[#E4E4E7] bg-[#F3F3F5] p-0.5 text-xs dark:border-[#222228] dark:bg-[#000000]">
                  <button
                    type="button"
                    onClick={() => setAuditTab('audit')}
                    className={`rounded-md px-2.5 py-1 font-medium ${
                      auditTab === 'audit'
                        ? 'bg-[#18181B] text-white dark:bg-[#F4F4F5] dark:text-[#000000]'
                        : 'text-[#52525B] dark:text-[#A1A1AA]'
                    }`}
                  >
                    Audit Log ({auditLog.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuditTab('smart')}
                    className={`rounded-md px-2.5 py-1 font-medium ${
                      auditTab === 'smart'
                        ? 'bg-[#18181B] text-white dark:bg-[#F4F4F5] dark:text-[#000000]'
                        : 'text-[#52525B] dark:text-[#A1A1AA]'
                    }`}
                  >
                    SMART Health ({smartDrives.length})
                  </button>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAuditDrawerOpen(false)}
                aria-label="Close Server Operations drawer"
                className="rounded p-1 text-[#71717A] hover:bg-[#F3F3F5] dark:hover:bg-[#16161B]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-5">
              {auditTab === 'audit' ? (
                <div className="divide-y divide-[#E4E4E7] dark:divide-[#1C1C22]">
                  {auditLog.map((entry) => (
                    <div key={entry.id} className="py-3 first:pt-0">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-[#09090B] dark:text-[#F4F4F5]">{entry.action}</span>
                        <span className="font-mono-tabular text-[11px] text-[#71717A]">
                          {formatDateTime(entry.timestamp)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-[#52525B] dark:text-[#A1A1AA]">{entry.detail}</p>
                      <p className="mt-1 text-[11px] capitalize text-[#71717A]">
                        {entry.category} ·{' '}
                        <span
                          className={
                            entry.status === 'error'
                              ? 'text-[#DC2626]'
                              : entry.status === 'warn'
                                ? 'text-[#0EA5E9]'
                                : 'text-[#16A34A]'
                          }
                        >
                          {entry.status === 'ok' ? 'Success' : entry.status === 'warn' ? 'Notice' : 'Failed'}
                        </span>
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex items-center justify-between rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-3.5 py-2.5 text-xs dark:border-[#202026] dark:bg-[#0D0D10]">
                    <span className="flex items-center gap-2 font-medium text-[#09090B] dark:text-[#F4F4F5]">
                      <ShieldCheck className="h-4 w-4 text-[#16A34A]" />
                      All {smartDrives.length} drives passed SMART diagnostics
                    </span>
                    <span className="font-mono-tabular text-[#71717A]">0 reallocated sectors</span>
                  </div>

                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="border-b border-[#E4E4E7] text-[11px] text-[#71717A] dark:border-[#202026]">
                      <tr>
                        <th className="py-2 pr-2">Bay / Dev</th>
                        <th className="py-2 pr-2">Drive Model</th>
                        <th className="py-2 pr-2 text-right">Temp</th>
                        <th className="py-2 pr-2 text-right">Hours</th>
                        <th className="py-2 text-right">SMART</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#1A1A20]">
                      {smartDrives.map((d) => (
                        <tr key={d.serial}>
                          <td className="py-2.5 pr-2 font-mono-tabular">
                            <span className="block font-medium text-[#09090B] dark:text-[#F4F4F5]">{d.bay}</span>
                            <span className="text-[10px] text-[#71717A]">{d.device}</span>
                          </td>
                          <td className="py-2.5 pr-2">
                            <span className="block font-medium text-[#09090B] dark:text-[#F4F4F5]">{d.model}</span>
                            <span className="font-mono-tabular text-[10px] text-[#71717A]">
                              {d.role} · {d.capacity}
                            </span>
                          </td>
                          <td className="py-2.5 pr-2 text-right font-mono-tabular text-[#09090B] dark:text-[#F4F4F5]">
                            {d.tempC}°C
                          </td>
                          <td className="py-2.5 pr-2 text-right font-mono-tabular text-[#71717A]">
                            {d.powerOnHours.toLocaleString()}h
                          </td>
                          <td className="py-2.5 text-right font-mono-tabular font-medium text-[#16A34A] dark:text-[#4ADE80]">
                            {d.status}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
