import React, { useState } from 'react';
import { Play } from 'lucide-react';
import { DriveNode } from '../../types/nas';

interface FinderThumbnailProps {
  node: DriveNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  childCount?: number;
}

const SIZE_MAP = {
  sm: { box: 'h-6 w-6', folderW: 24, folderH: 20 },
  md: { box: 'h-10 w-10', folderW: 40, folderH: 34 },
  lg: { box: 'h-16 w-16', folderW: 68, folderH: 56 },
  xl: { box: 'h-32 w-32', folderW: 112, folderH: 92 },
};

export function FinderThumbnail({ node, size = 'lg', childCount }: FinderThumbnailProps) {
  const [imgError, setImgError] = useState(false);
  const cfg = SIZE_MAP[size];

  if (node.kind === 'folder') {
    const isLarge = size === 'lg' || size === 'xl';
    return (
      <div className="relative inline-flex items-center justify-center select-none" style={{ width: cfg.folderW, height: cfg.folderH }}>
        <svg viewBox="0 0 80 66" className="h-full w-full drop-shadow-[0_2px_4px_rgba(0,122,255,0.2)]">
          <defs>
            <linearGradient id={`folder-back-${node.id}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#5EC2FF" />
              <stop offset="100%" stopColor="#2692F6" />
            </linearGradient>
            <linearGradient id={`folder-front-${node.id}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#7CD2FF" />
              <stop offset="12%" stopColor="#58BEFF" />
              <stop offset="100%" stopColor="#2D96FA" />
            </linearGradient>
          </defs>
          <path
            d="M4 11C4 7.7 6.7 5 10 5H28.5C30.8 5 32.9 6.2 34.1 8.1L36.2 11.4C37 12.6 38.4 13.4 39.8 13.4H70C73.3 13.4 76 16.1 76 19.4V55C76 58.3 73.3 61 70 61H10C6.7 61 4 58.3 4 55V11Z"
            fill={`url(#folder-back-${node.id})`}
          />
          <rect x="10" y="15" width="60" height="5" rx="2" fill="rgba(255,255,255,0.45)" />
          <rect x="4" y="18" width="72" height="43" rx="6" fill={`url(#folder-front-${node.id})`} />
          <line x1="9" y1="19.5" x2="71" y2="19.5" stroke="rgba(255,255,255,0.42)" strokeWidth="1.2" strokeLinecap="round" />
        </svg>
        {isLarge && typeof childCount === 'number' && childCount > 0 && (
          <span className="pointer-events-none absolute bottom-1.5 right-1.5 rounded bg-black/35 px-1.5 py-0.5 font-mono-tabular text-[10px] font-medium text-white backdrop-blur-[2px]">
            {childCount}
          </span>
        )}
      </div>
    );
  }

  // Real image or extracted video frame thumbnail framed like macOS Finder
  const imageUrl = node.thumbnailUrl || (node.kind === 'image' ? node.previewUrl : undefined);
  if ((node.kind === 'image' || node.kind === 'video' || node.kind === 'pdf') && imageUrl && !imgError) {
    const isSmall = size === 'sm' || size === 'md';
    return (
      <div
        className={`relative overflow-hidden bg-black ${
          isSmall
            ? `${cfg.box} rounded border border-[#E4E4E7] dark:border-[#2A2A32]`
            : size === 'xl'
              ? 'h-36 w-full max-w-[220px] rounded-lg border-2 border-white shadow-md dark:border-[#26262E]'
              : 'h-16 w-20 rounded-md border-2 border-white shadow-sm dark:border-[#26262E]'
        }`}
      >
        <img
          src={imageUrl}
          alt={node.name}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className={`h-full w-full ${node.kind === 'pdf' ? 'bg-white object-contain p-1' : 'object-cover'}`}
        />
        {node.kind === 'video' && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/25">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur-xs">
              <Play className="ml-0.5 h-3 w-3 fill-current" />
            </span>
          </div>
        )}
      </div>
    );
  }

  const ext = (node.extension || node.kind).toUpperCase().slice(0, 4);
  const styleByKind: Record<string, { band: string; text: string }> = {
    pdf: { band: '#DC2626', text: '#FFFFFF' },
    document: { band: '#2563EB', text: '#FFFFFF' },
    spreadsheet: { band: '#16A34A', text: '#FFFFFF' },
    code: { band: '#18181B', text: '#F4F4F5' },
    video: { band: '#27272A', text: '#FFFFFF' },
    audio: { band: '#E11D48', text: '#FFFFFF' },
    archive: { band: '#7C3AED', text: '#FFFFFF' },
    image: { band: '#0284C7', text: '#FFFFFF' },
    other: { band: '#52525B', text: '#FFFFFF' },
  };
  const palette = styleByKind[node.kind] || styleByKind.other;

  const docW = size === 'sm' ? 22 : size === 'md' ? 34 : size === 'xl' ? 92 : 56;
  const docH = size === 'sm' ? 26 : size === 'md' ? 40 : size === 'xl' ? 110 : 66;

  return (
    <div className="relative inline-flex items-center justify-center select-none" style={{ width: docW, height: docH }}>
      <svg viewBox="0 0 64 78" className="h-full w-full drop-shadow-[0_1px_3px_rgba(0,0,0,0.18)]">
        <path
          d="M6 6C6 3.8 7.8 2 10 2H42L58 18V72C58 74.2 56.2 76 54 76H10C7.8 76 6 74.2 6 72V6Z"
          className="fill-white stroke-[#D4D4D8] dark:fill-[#141418] dark:stroke-[#2C2C34]"
          strokeWidth="1.5"
        />
        <path
          d="M42 2V14C42 16.2 43.8 18 46 18H58L42 2Z"
          className="fill-[#E4E4E7] stroke-[#D4D4D8] dark:fill-[#222228] dark:stroke-[#2C2C34]"
          strokeWidth="1.2"
        />

        {node.kind === 'video' ? (
          <g>
            <rect x="13" y="22" width="38" height="24" rx="3" fill="#09090B" />
            <polygon points="29,28 29,40 39,34" fill="#F4F4F5" />
          </g>
        ) : node.kind === 'audio' ? (
          <g stroke={palette.band} strokeWidth="2.5" strokeLinecap="round">
            <line x1="18" y1="36" x2="18" y2="30" />
            <line x1="24" y1="42" x2="24" y2="24" />
            <line x1="30" y1="39" x2="30" y2="27" />
            <line x1="36" y1="44" x2="36" y2="22" />
            <line x1="42" y1="37" x2="42" y2="29" />
            <line x1="48" y1="35" x2="48" y2="31" />
          </g>
        ) : node.kind === 'archive' ? (
          <g>
            <rect x="29" y="18" width="6" height="28" rx="1.5" className="fill-[#D4D4D8] dark:fill-[#3F3F46]" />
            <rect x="28" y="22" width="8" height="2.5" rx="0.8" fill="#7C3AED" />
            <rect x="28" y="28" width="8" height="2.5" rx="0.8" fill="#7C3AED" />
            <rect x="28" y="34" width="8" height="2.5" rx="0.8" fill="#7C3AED" />
            <rect x="27" y="40" width="10" height="6" rx="2" fill="#6D28D9" />
          </g>
        ) : node.kind === 'spreadsheet' ? (
          <g className="stroke-[#D4D4D8] dark:stroke-[#3F3F46]" strokeWidth="1.2">
            <rect x="14" y="22" width="36" height="24" rx="1.5" fill="none" />
            <line x1="14" y1="30" x2="50" y2="30" />
            <line x1="14" y1="38" x2="50" y2="38" />
            <line x1="26" y1="22" x2="26" y2="46" />
            <line x1="38" y1="22" x2="38" y2="46" />
          </g>
        ) : node.kind === 'code' ? (
          <g>
            <rect x="14" y="23" width="18" height="3" rx="1.5" fill="#0EA5E9" />
            <rect x="18" y="30" width="28" height="3" rx="1.5" className="fill-[#71717A]" />
            <rect x="18" y="37" width="22" height="3" rx="1.5" fill="#22C55E" />
            <rect x="14" y="44" width="14" height="3" rx="1.5" className="fill-[#71717A]" />
          </g>
        ) : (
          <g className="fill-[#D4D4D8] dark:fill-[#3F3F46]">
            <rect x="14" y="24" width="28" height="3" rx="1.5" />
            <rect x="14" y="31" width="36" height="3" rx="1.5" />
            <rect x="14" y="38" width="32" height="3" rx="1.5" />
            <rect x="14" y="45" width="20" height="3" rx="1.5" />
          </g>
        )}

        <rect x="11" y="53" width="42" height="16" rx="3" fill={palette.band} />
        <text
          x="32"
          y="64"
          textAnchor="middle"
          fill={palette.text}
          className="font-mono-tabular font-semibold"
          style={{ fontSize: '10.5px', letterSpacing: '0.04em' }}
        >
          {ext || 'FILE'}
        </text>
      </svg>
    </div>
  );
}
