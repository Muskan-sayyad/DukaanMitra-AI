import React from 'react';
import type { AiHealthStatus, LangCode } from '../types/domain';
import { getConnectivityState } from '../utils/connectivity';

interface AiStatusBadgeProps {
  isOnline: boolean;
  health: AiHealthStatus | null;
  checking: boolean;
  lang: LangCode;
  compact?: boolean;
}

export const AiStatusBadge: React.FC<AiStatusBadgeProps> = ({
  isOnline,
  health,
  checking,
  compact = false,
}) => {
  const state = getConnectivityState({ isOnline, checking, aiHealth: health });

  if (state === 'checking') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#eef0ee] px-2.5 py-1 text-[11px] font-semibold text-[#5a6761]">
        <span className="h-2 w-2 animate-pulse rounded-full bg-[#8a9690]" />
        {compact ? 'Checking' : 'Checking AI…'}
      </span>
    );
  }

  if (state === 'online') {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-full bg-[#e6f2ef] px-2.5 py-1 text-[11px] font-semibold text-[#0b4a3f]"
        title={`ONLINE — Gemini AI (${health?.model ?? 'gemini'}) available`}
      >
        <span className="h-2 w-2 rounded-full bg-emerald-600" />
        {compact ? 'ONLINE' : 'ONLINE — AI Available'}
      </span>
    );
  }

  if (state === 'offline') {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-full bg-[#fef3c7] px-2.5 py-1 text-[11px] font-semibold text-[#92400e]"
        title="OFFLINE — Local shop features available; AI temporarily unavailable."
      >
        <span className="h-2 w-2 rounded-full bg-amber-500" />
        {compact ? 'OFFLINE' : 'OFFLINE — Local Only'}
      </span>
    );
  }

  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700"
      title={
        health?.statusMessage ||
        'AI SERVICE UNAVAILABLE — Internet exists, but Gemini/backend is unreachable.'
      }
    >
      <span className="h-2 w-2 rounded-full bg-rose-500" />
      {compact ? 'AI Down' : 'AI Service Unavailable'}
    </span>
  );
};
