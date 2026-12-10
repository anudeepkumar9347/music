import React, { useMemo, useState } from 'react';
import {
  Activity,
  Box,
  Camera,
  Clock,
  Cpu,
  Network,
  Play,
  RefreshCw,
  RotateCw,
  Server,
  ShieldCheck,
  Square,
  Trash2,
  Unplug,
  Users,
} from 'lucide-react';
import { useNas } from '../../context/NasContext';
import { ServiceKind } from '../../types/nas';
import { formatBytes, formatDateTime, formatUptime } from '../../utils/format';

export function ServicesContainersView() {
  const { services, controlService } = useNas();
  const [filter, setFilter] = useState<'all' | ServiceKind>('all');

  const filtered = useMemo(
    () => (filter === 'all' ? services : services.filter((s) => s.kind === filter)),
    [services, filter]
  );

  const runningDaemons = services.filter((s) => s.kind === 'daemon' && s.status === 'running').length;
  const totalDaemons = services.filter((s) => s.kind === 'daemon').length;
  const runningContainers = services.filter((s) => s.kind === 'container' && s.status === 'running').length;
  const totalContainers = services.filter((s) => s.kind === 'container').length;
  const totalMemMB = services.reduce((acc, s) => acc + (s.status === 'running' ? s.memoryMB : 0), 0);
  const totalCpu = services.reduce((acc, s) => acc + (s.status === 'running' ? s.cpuPct : 0), 0);
  const inventoryAvailable = services.length > 0;

  return (
    <div className="space-y-3">
      {/* Compact KPI Row */}
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <div className="rounded-xl border border-[#E4E4E7] bg-white p-3.5 dark:border-[#202026] dark:bg-[#0D0D10]">
          <div className="flex items-center justify-between text-xs text-[#71717A]">
            <span>Core Daemons</span>
            <Server className="h-3.5 w-3.5" />
          </div>
          <p className="mt-1.5 font-mono-tabular text-xl font-semibold text-[#09090B] dark:text-[#F4F4F5]">
            {inventoryAvailable ? `${runningDaemons} / ${totalDaemons}` : 'Unavailable'}
          </p>
        </div>

        <div className="rounded-xl border border-[#E4E4E7] bg-white p-3.5 dark:border-[#202026] dark:bg-[#0D0D10]">
          <div className="flex items-center justify-between text-xs text-[#71717A]">
            <span>Containers</span>
            <Box className="h-3.5 w-3.5" />
          </div>
          <p className="mt-1.5 font-mono-tabular text-xl font-semibold text-[#09090B] dark:text-[#F4F4F5]">
            {inventoryAvailable ? `${runningContainers} / ${totalContainers}` : 'Unavailable'}
          </p>
        </div>

        <div className="rounded-xl border border-[#E4E4E7] bg-white p-3.5 dark:border-[#202026] dark:bg-[#0D0D10]">
          <div className="flex items-center justify-between text-xs text-[#71717A]">
            <span>Service Memory</span>
            <Activity className="h-3.5 w-3.5" />
          </div>
          <p className="mt-1.5 font-mono-tabular text-xl font-semibold text-[#09090B] dark:text-[#F4F4F5]">
            {inventoryAvailable ? `${(totalMemMB / 1024).toFixed(2)} GB` : 'Unavailable'}
          </p>
        </div>

        <div className="rounded-xl border border-[#E4E4E7] bg-white p-3.5 dark:border-[#202026] dark:bg-[#0D0D10]">
          <div className="flex items-center justify-between text-xs text-[#71717A]">
            <span>Combined CPU</span>
            <Cpu className="h-3.5 w-3.5" />
          </div>
          <p className="mt-1.5 font-mono-tabular text-xl font-semibold text-[#09090B] dark:text-[#F4F4F5]">
            {inventoryAvailable ? `${totalCpu.toFixed(1)}%` : 'Unavailable'}
          </p>
        </div>
      </div>

      {/* Services Table Card */}
      <section className="overflow-hidden rounded-xl border border-[#E4E4E7] bg-white dark:border-[#202026] dark:bg-[#0D0D10]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E4E7] px-4 py-3 dark:border-[#1B1B20]">
          <h2 className="font-display text-sm font-semibold text-[#09090B] dark:text-[#F4F4F5]">
            Services &amp; Containers
          </h2>
          <div className="flex items-center rounded-lg border border-[#E4E4E7] bg-[#F4F4F5] p-0.5 text-xs dark:border-[#222228] dark:bg-[#000000]">
            {[
              { id: 'all' as const, label: 'All' },
              { id: 'daemon' as const, label: 'Daemons' },
              { id: 'container' as const, label: 'Containers' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  filter === tab.id
                    ? 'bg-[#18181B] text-white dark:bg-[#F4F4F5] dark:text-[#000000]'
                    : 'text-[#52525B] hover:text-[#09090B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="border-b border-[#EFEFEF] bg-[#FAFAFA] text-[11px] text-[#71717A] dark:border-[#1B1B20] dark:bg-[#08080A]">
              <tr>
                <th className="px-4 py-2.5 font-medium">Service / Container</th>
                <th className="hidden px-3 py-2.5 font-medium md:table-cell">Ports</th>
                <th className="px-3 py-2.5 font-medium">Status</th>
                <th className="hidden px-3 py-2.5 text-right font-medium sm:table-cell">Uptime</th>
                <th className="px-3 py-2.5 text-right font-medium">CPU</th>
                <th className="px-3 py-2.5 text-right font-medium">RAM</th>
                <th className="px-4 py-2.5 text-right font-medium">Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFEFEF] dark:divide-[#1A1A20]">
              {services.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center">
                    <p className="text-sm font-medium text-[#09090B] dark:text-[#F4F4F5]">Service inventory unavailable</p>
                    <p className="mt-1 text-xs text-[#71717A]">The NAS API does not expose a services or container inventory.</p>
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-xs text-[#71717A]">No services match this filter.</td>
                </tr>
              ) : filtered.map((svc) => {
                const isRunning = svc.status === 'running';
                const isRestarting = svc.status === 'restarting';
                return (
                  <tr key={svc.id} className="hover:bg-[#FAFAFA] dark:hover:bg-[#111115]">
                    <td className="px-4 py-3">
                      <div className="flex items-start gap-2.5">
                        <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] text-[#52525B] dark:border-[#24242B] dark:bg-[#141418] dark:text-[#D4D4D8]">
                          {svc.kind === 'daemon' ? <Server className="h-3.5 w-3.5" /> : <Box className="h-3.5 w-3.5" />}
                        </div>
                        <div className="min-w-0">
                          <p className="font-semibold text-[#09090B] dark:text-[#F4F4F5]">{svc.name}</p>
                          <p className="truncate font-mono-tabular text-[10px] text-[#71717A]">{svc.imageOrUnit}</p>
                        </div>
                      </div>
                    </td>
                    <td className="hidden px-3 py-3 font-mono-tabular text-[11px] text-[#52525B] dark:text-[#A1A1AA] md:table-cell">
                      {svc.ports}
                    </td>
                    <td className="px-3 py-3">
                      <span
                        className={`text-xs font-medium capitalize ${
                          isRunning
                            ? 'text-[#16A34A] dark:text-[#4ADE80]'
                            : isRestarting
                              ? 'text-[#0EA5E9]'
                              : 'text-[#DC2626] dark:text-[#F87171]'
                        }`}
                      >
                        {svc.status}
                      </span>
                    </td>
                    <td className="hidden px-3 py-3 text-right font-mono-tabular text-[#52525B] dark:text-[#A1A1AA] sm:table-cell">
                      {isRunning ? formatUptime(svc.uptimeSeconds) : '—'}
                    </td>
                    <td className="px-3 py-3 text-right font-mono-tabular text-[#09090B] dark:text-[#F4F4F5]">
                      {isRunning ? `${svc.cpuPct.toFixed(1)}%` : '0.0%'}
                    </td>
                    <td className="px-3 py-3 text-right font-mono-tabular text-[#09090B] dark:text-[#F4F4F5]">
                      {isRunning ? `${svc.memoryMB} MB` : '0 MB'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        {isRunning ? (
                          <button
                            type="button"
                            onClick={() => controlService(svc.id, 'stop')}
                            disabled={isRestarting}
                            title={`Stop ${svc.name}`}
                            className="inline-flex items-center gap-1 rounded-md border border-[#E4E4E7] bg-white px-2 py-1 text-[11px] font-medium text-[#52525B] hover:border-[#DC2626]/40 hover:text-[#DC2626] disabled:opacity-40 dark:border-[#24242B] dark:bg-[#141418] dark:text-[#A1A1AA] dark:hover:text-[#F87171]"
                          >
                            <Square className="h-3 w-3" />
                            Stop
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => controlService(svc.id, 'start')}
                            disabled={isRestarting}
                            title={`Start ${svc.name}`}
                            className="inline-flex items-center gap-1 rounded-md bg-[#18181B] px-2 py-1 text-[11px] font-medium text-white hover:opacity-90 disabled:opacity-40 dark:bg-[#F4F4F5] dark:text-[#000000]"
                          >
                            <Play className="h-3 w-3" />
                            Start
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => controlService(svc.id, 'restart')}
                          disabled={isRestarting}
                          title={`Restart ${svc.name}`}
                          className="inline-flex items-center gap-1 rounded-md border border-[#E4E4E7] bg-white px-2 py-1 text-[11px] font-medium text-[#09090B] hover:bg-[#F3F3F5] disabled:opacity-40 dark:border-[#24242B] dark:bg-[#141418] dark:text-[#F4F4F5] dark:hover:bg-[#1C1C22]"
                        >
                          <RotateCw className={`h-3 w-3 ${isRestarting ? 'animate-spin' : ''}`} />
                          Restart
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
  );
}

export function SnapshotsTasksView() {
  const {
    snapshotSchedules,
    toggleSnapshotSchedule,
    snapshots,
    deleteSnapshot,
    backupJobs,
    runBackupJob,
  } = useNas();

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-dashed border-[#D4D4D8] bg-white px-4 py-3 text-xs text-[#52525B] dark:border-[#2C2C36] dark:bg-[#0D0D10] dark:text-[#A1A1AA]">
        Snapshot, pool-scrub, and service backup-job inventory are not exposed by the current NAS API. These sections remain visible, but do not have live data or controls.
      </div>
      {/* Top Row: ZFS Pool Scrub + Quick Manual Snapshot */}
      <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-12">
        <section className="rounded-xl border border-[#E4E4E7] bg-white p-4 dark:border-[#202026] dark:bg-[#0D0D10] lg:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] text-[#16A34A] dark:border-[#24242B] dark:bg-[#141418] dark:text-[#4ADE80]">
                <ShieldCheck className="h-4 w-4" />
              </div>
              <div>
                <h2 className="font-display text-sm font-semibold text-[#09090B] dark:text-[#F4F4F5]">
                  Pool Scrub
                </h2>
                <p className="mt-0.5 text-[11px] text-[#71717A]">Pool status and scrub history are unavailable.</p>
              </div>
            </div>
            <button
              type="button"
              disabled
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#18181B] px-3 py-1.5 text-xs font-medium text-white opacity-50 dark:bg-[#F4F4F5] dark:text-[#000000]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Unavailable
            </button>
          </div>
          <p className="mt-4 rounded-lg border border-dashed border-[#E4E4E7] px-3 py-4 text-center text-xs text-[#71717A] dark:border-[#24242B]">
            Connect an API with pool-management support to view scrub status.
          </p>
        </section>

        <section className="rounded-xl border border-[#E4E4E7] bg-white p-4 dark:border-[#202026] dark:bg-[#0D0D10] lg:col-span-5">
          <div className="flex items-center gap-2">
            <Camera className="h-4 w-4 text-[#09090B] dark:text-[#F4F4F5]" />
            <h2 className="font-display text-sm font-semibold text-[#09090B] dark:text-[#F4F4F5]">
              Manual Snapshot
            </h2>
          </div>
          <p className="mt-4 text-xs text-[#71717A]">Snapshot creation is not supported by the current NAS API.</p>
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              disabled
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#18181B] px-3.5 py-2 text-xs font-medium text-white opacity-50 dark:bg-[#F4F4F5] dark:text-[#000000]"
            >
              <Camera className="h-3.5 w-3.5" />
              Unavailable
            </button>
          </div>
        </section>
      </div>

      {/* Middle Row: Snapshot Schedules + Backup Jobs */}
      <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-12">
        <section className="rounded-xl border border-[#E4E4E7] bg-white p-4 dark:border-[#202026] dark:bg-[#0D0D10] lg:col-span-6">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-[#09090B] dark:text-[#F4F4F5]">
              Snapshot Schedules
            </h3>
            <span className="font-mono-tabular text-[11px] text-[#71717A]">
              {snapshotSchedules.length > 0
                ? `${snapshotSchedules.filter((s) => s.enabled).length} of ${snapshotSchedules.length} active`
                : 'Unavailable'}
            </span>
          </div>
          <div className="space-y-2">
            {snapshotSchedules.map((sch) => (
              <div
                key={sch.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-[#EFEFEF] bg-[#FAFAFA] px-3 py-2.5 dark:border-[#1B1B22] dark:bg-[#08080A]"
              >
                <div className="min-w-0">
                  <p className="font-mono-tabular text-xs font-semibold text-[#09090B] dark:text-[#F4F4F5]">
                    {sch.dataset}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#71717A]">
                    {sch.cadence} · Retain {sch.retention} · Next: {sch.nextRunAt}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={sch.enabled}
                  onClick={() => toggleSnapshotSchedule(sch.id)}
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    sch.enabled ? 'bg-[#16A34A]' : 'bg-[#D4D4D8] dark:bg-[#27272A]'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                      sch.enabled ? 'translate-x-4.5' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            ))}
            {snapshotSchedules.length === 0 && (
              <p className="rounded-lg border border-dashed border-[#E4E4E7] px-3 py-4 text-center text-xs text-[#71717A] dark:border-[#24242B]">
                Snapshot schedules are not provided by the NAS API.
              </p>
            )}
          </div>
        </section>

        <section className="rounded-xl border border-[#E4E4E7] bg-white p-4 dark:border-[#202026] dark:bg-[#0D0D10] lg:col-span-6">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-[#09090B] dark:text-[#F4F4F5]">
              Replication &amp; Backup Jobs
            </h3>
            <span className="font-mono-tabular text-[11px] text-[#71717A]">
              {backupJobs.length > 0 ? `${backupJobs.length} configured` : 'Unavailable'}
            </span>
          </div>
          <div className="space-y-2">
            {backupJobs.map((job) => {
              const isRunning = job.status === 'running';
              return (
                <div
                  key={job.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-[#EFEFEF] bg-[#FAFAFA] px-3 py-2.5 dark:border-[#1B1B22] dark:bg-[#08080A]"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-xs font-semibold text-[#09090B] dark:text-[#F4F4F5]">{job.name}</p>
                      <span
                        className={`text-[11px] font-medium capitalize ${
                          job.status === 'success'
                            ? 'text-[#16A34A] dark:text-[#4ADE80]'
                            : job.status === 'running'
                              ? 'text-[#0EA5E9]'
                              : 'text-[#F97316]'
                        }`}
                      >
                        {job.status}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate font-mono-tabular text-[11px] text-[#71717A]">
                      {job.target} · {formatBytes(job.transferredBytes)} · {formatDateTime(job.lastRunAt)}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => runBackupJob(job.id)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#E4E4E7] bg-white px-2.5 py-1 text-[11px] font-medium text-[#09090B] hover:bg-[#F3F3F5] disabled:opacity-45 dark:border-[#24242B] dark:bg-[#141418] dark:text-[#F4F4F5]"
                  >
                    <Play className="h-3 w-3" />
                    {isRunning ? 'Running…' : 'Run'}
                  </button>
                </div>
              );
            })}
            {backupJobs.length === 0 && (
              <p className="rounded-lg border border-dashed border-[#E4E4E7] px-3 py-4 text-center text-xs text-[#71717A] dark:border-[#24242B]">
                Backup-job inventory is not provided by the NAS API.
              </p>
            )}
          </div>
        </section>
      </div>

      {/* Snapshot Inventory Table */}
      <section className="overflow-hidden rounded-xl border border-[#E4E4E7] bg-white dark:border-[#202026] dark:bg-[#0D0D10]">
        <div className="flex items-center justify-between border-b border-[#E4E4E7] px-4 py-3 dark:border-[#1B1B20]">
          <h3 className="font-display text-sm font-semibold text-[#09090B] dark:text-[#F4F4F5]">
            Snapshots ({snapshots.length})
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="border-b border-[#EFEFEF] bg-[#FAFAFA] text-[11px] text-[#71717A] dark:border-[#1B1B20] dark:bg-[#08080A]">
              <tr>
                <th className="px-4 py-2 font-medium">Snapshot Name</th>
                <th className="px-3 py-2 font-medium">Dataset</th>
                <th className="px-3 py-2 font-medium">Origin</th>
                <th className="px-3 py-2 text-right font-medium">Delta Used</th>
                <th className="hidden px-3 py-2 text-right font-medium sm:table-cell">Referenced</th>
                <th className="hidden px-3 py-2 font-medium md:table-cell">Created</th>
                <th className="px-4 py-2 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFEFEF] dark:divide-[#1A1A20]">
              {snapshots.map((snap) => (
                <tr key={snap.id} className="hover:bg-[#FAFAFA] dark:hover:bg-[#111115]">
                  <td className="px-4 py-2.5 font-mono-tabular font-medium text-[#09090B] dark:text-[#F4F4F5]">
                    {snap.name}
                  </td>
                  <td className="px-3 py-2.5 font-mono-tabular text-[#52525B] dark:text-[#A1A1AA]">{snap.dataset}</td>
                  <td className="px-3 py-2.5 capitalize text-[#71717A]">{snap.type}</td>
                  <td className="px-3 py-2.5 text-right font-mono-tabular text-[#09090B] dark:text-[#F4F4F5]">
                    {formatBytes(snap.usedBytes)}
                  </td>
                  <td className="hidden px-3 py-2.5 text-right font-mono-tabular text-[#71717A] sm:table-cell">
                    {formatBytes(snap.referencedBytes)}
                  </td>
                  <td className="hidden px-3 py-2.5 font-mono-tabular text-[11px] text-[#71717A] md:table-cell">
                    {formatDateTime(snap.createdAt)}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => deleteSnapshot(snap.id)}
                      title={`Destroy ${snap.name}`}
                      className="inline-flex items-center gap-1 rounded-md border border-[#E4E4E7] px-2 py-1 text-[11px] text-[#71717A] hover:border-[#DC2626]/40 hover:text-[#DC2626] dark:border-[#24242B] dark:hover:text-[#F87171]"
                    >
                      <Trash2 className="h-3 w-3" />
                      Destroy
                    </button>
                  </td>
                </tr>
              ))}
              {snapshots.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-xs text-[#71717A]">
                    Snapshot inventory is not provided by the NAS API.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export function ActiveSessionsView() {
  const { activeSessions, disconnectSession, netInterfaces } = useNas();

  const totalThroughput = activeSessions.reduce((acc, s) => acc + s.throughputMbps, 0);

  return (
    <div className="space-y-3">
      {/* Per-Interface Network Bandwidth Breakdown */}
      <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-3">
        {netInterfaces.map((nic) => {
          const maxScale = nic.linkSpeed.includes('10') ? 1000 : nic.linkSpeed.includes('2.5') ? 400 : 250;
          const rxPct = Math.min(100, Math.round((nic.rxMbps / maxScale) * 100));
          const txPct = Math.min(100, Math.round((nic.txMbps / maxScale) * 100));
          return (
            <section
              key={nic.id}
              className="rounded-xl border border-[#E4E4E7] bg-white p-4 dark:border-[#202026] dark:bg-[#0D0D10]"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Network className="h-4 w-4 text-[#0EA5E9]" />
                  <div>
                    <h3 className="font-mono-tabular text-xs font-semibold text-[#09090B] dark:text-[#F4F4F5]">
                      {nic.name} · {nic.label}
                    </h3>
                    <p className="font-mono-tabular text-[11px] text-[#71717A]">
                      {nic.ipAddress} · {nic.linkSpeed}
                    </p>
                  </div>
                </div>
                <span className="text-[11px] font-medium capitalize text-[#16A34A] dark:text-[#4ADE80]">
                  {nic.status}
                </span>
              </div>

              <div className="mt-3.5 space-y-2">
                <div>
                  <div className="flex justify-between font-mono-tabular text-[11px]">
                    <span className="text-[#71717A]">Receive</span>
                    <span className="font-semibold text-[#09090B] dark:text-[#F4F4F5]">
                      {nic.rxMbps.toFixed(1)} Mbps
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#EFEFEF] dark:bg-[#1A1A20]">
                    <div className="h-full rounded-full bg-[#0EA5E9]" style={{ width: `${Math.max(rxPct, 3)}%` }} />
                  </div>
                </div>

                <div>
                  <div className="flex justify-between font-mono-tabular text-[11px]">
                    <span className="text-[#71717A]">Transmit</span>
                    <span className="font-semibold text-[#09090B] dark:text-[#F4F4F5]">
                      {nic.txMbps.toFixed(1)} Mbps
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#EFEFEF] dark:bg-[#1A1A20]">
                    <div className="h-full rounded-full bg-[#10B981]" style={{ width: `${Math.max(txPct, 3)}%` }} />
                  </div>
                </div>
              </div>

              <div className="mt-3 flex items-center justify-between border-t border-[#EFEFEF] pt-2.5 font-mono-tabular text-[11px] text-[#71717A] dark:border-[#1B1B20]">
                <span>Rx {nic.totalRxGB.toFixed(1)} GB</span>
                <span>Tx {nic.totalTxGB.toFixed(1)} GB</span>
              </div>
            </section>
          );
        })}
      </div>

      {/* Connected Clients & Active Streams Table */}
      <section className="overflow-hidden rounded-xl border border-[#E4E4E7] bg-white dark:border-[#202026] dark:bg-[#0D0D10]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E4E7] px-4 py-3 dark:border-[#1B1B20]">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[#09090B] dark:text-[#F4F4F5]" />
            <h2 className="font-display text-sm font-semibold text-[#09090B] dark:text-[#F4F4F5]">
              Active Sessions ({activeSessions.length})
            </h2>
          </div>
          <span className="font-mono-tabular text-xs font-medium text-[#71717A]">
            {totalThroughput.toFixed(1)} Mbps total
          </span>
        </div>

        {activeSessions.length === 0 ? (
          <div className="px-6 py-12 text-center text-xs text-[#71717A]">
            No active LAN or remote client sessions right now.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="border-b border-[#EFEFEF] bg-[#FAFAFA] text-[11px] text-[#71717A] dark:border-[#1B1B20] dark:bg-[#08080A]">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Client / Host</th>
                  <th className="px-3 py-2.5 font-medium">User &amp; IP</th>
                  <th className="px-3 py-2.5 font-medium">Protocol</th>
                  <th className="px-3 py-2.5 font-medium">Current Activity</th>
                  <th className="px-3 py-2.5 text-right font-medium">Bandwidth</th>
                  <th className="hidden px-3 py-2.5 font-medium md:table-cell">Connected</th>
                  <th className="px-4 py-2.5 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFEFEF] dark:divide-[#1A1A20]">
                {activeSessions.map((session) => (
                  <tr key={session.id} className="hover:bg-[#FAFAFA] dark:hover:bg-[#111115]">
                    <td className="px-4 py-3 font-semibold text-[#09090B] dark:text-[#F4F4F5]">
                      {session.clientName}
                    </td>
                    <td className="px-3 py-3 font-mono-tabular text-[11px] text-[#52525B] dark:text-[#A1A1AA]">
                      <span className="block font-medium text-[#09090B] dark:text-[#F4F4F5]">{session.user}</span>
                      <span>{session.ipAddress}</span>
                    </td>
                    <td className="px-3 py-3 font-mono-tabular text-[11px] font-semibold text-[#0EA5E9]">
                      {session.protocol}
                    </td>
                    <td className="max-w-[260px] truncate px-3 py-3 text-[#3F3F46] dark:text-[#D4D4D8]">
                      {session.activity}
                    </td>
                    <td className="px-3 py-3 text-right font-mono-tabular font-semibold text-[#09090B] dark:text-[#F4F4F5]">
                      {session.throughputMbps.toFixed(1)} Mbps
                    </td>
                    <td className="hidden px-3 py-3 font-mono-tabular text-[11px] text-[#71717A] md:table-cell">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {session.connectedSince}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => disconnectSession(session.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-[#E4E4E7] px-2.5 py-1 text-[11px] font-medium text-[#71717A] hover:border-[#DC2626]/40 hover:text-[#DC2626] dark:border-[#24242B] dark:hover:text-[#F87171]"
                      >
                        <Unplug className="h-3 w-3" />
                        Disconnect
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
