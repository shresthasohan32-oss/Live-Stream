import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  KeyRound,
  Loader2,
  Radio,
  ShieldAlert,
  WifiOff,
  XCircle,
} from 'lucide-react';
import type { EligibilityStatus, LivePlatformId } from '../../types';

export const PlatformLogo: React.FC<{ platform: LivePlatformId; className?: string }> = ({
  platform,
  className = 'h-7 w-7',
}) => {
  switch (platform) {
    case 'google':
      return (
        <div
          className={`${className} rounded-lg bg-white/8 border border-white/15 flex items-center justify-center shrink-0`}
          aria-hidden="true"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4">
            <path
              fill="#EA4335"
              d="M12 5.04c1.64 0 3.11.56 4.27 1.67l3.2-3.2C17.53 1.71 14.96.67 12 .67 7.39.67 3.41 3.31 1.48 7.16l3.73 2.9C6.1 7.16 8.81 5.04 12 5.04Z"
            />
            <path
              fill="#4285F4"
              d="M23.16 12.27c0-.78-.07-1.53-.2-2.27H12v4.55h6.27a5.36 5.36 0 0 1-2.32 3.52l3.59 2.79c2.1-1.94 3.62-4.79 3.62-8.59Z"
            />
            <path
              fill="#FBBC05"
              d="M5.21 14.06a7.17 7.17 0 0 1 0-4.12l-3.73-2.9a11.33 11.33 0 0 0 0 9.92l3.73-2.9Z"
            />
            <path
              fill="#34A853"
              d="M12 23.33c3.06 0 5.63-1.01 7.51-2.74l-3.59-2.79c-1 .67-2.28 1.07-3.92 1.07-3.19 0-5.9-2.12-6.79-4.81l-3.73 2.9c1.93 3.85 5.91 6.37 10.52 6.37Z"
            />
          </svg>
        </div>
      );
    case 'youtube':
      return (
        <div
          className={`${className} rounded-lg bg-[#DC2626]/15 border border-[#DC2626]/30 flex items-center justify-center shrink-0`}
          aria-hidden="true"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4 text-[#EF4444]" fill="currentColor">
            <path d="M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.6 12 3.6 12 3.6s-7.5 0-9.4.5A3 3 0 0 0 .5 6.2 31.3 31.3 0 0 0 0 12a31.3 31.3 0 0 0 .5 5.8 3 3 0 0 0 2.1 2.1c1.9.5 9.4.5 9.4.5s7.5 0 9.4-.5a3 3 0 0 0 2.1-2.1A31.3 31.3 0 0 0 24 12a31.3 31.3 0 0 0-.5-5.8ZM9.6 15.6V8.4l6.3 3.6-6.3 3.6Z" />
          </svg>
        </div>
      );
    case 'twitch':
      return (
        <div
          className={`${className} rounded-lg bg-[#8B5CF6]/15 border border-[#8B5CF6]/30 flex items-center justify-center shrink-0`}
          aria-hidden="true"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4 text-[#A78BFA]" fill="currentColor">
            <path d="M4.3 2 2 5.4v14.8h5.3V23l2.9-2.8h4.2L22 12.6V2H4.3Zm15.4 9.7-3.4 3.4h-5.3l-2.9 2.9v-2.9H4.8V4.2h14.9v7.5ZM15.9 7h-2v5.3h2V7Zm-5.1 0H8.9v5.3h1.9V7Z" />
          </svg>
        </div>
      );
    case 'facebook':
      return (
        <div
          className={`${className} rounded-lg bg-[#3B82F6]/15 border border-[#3B82F6]/30 flex items-center justify-center shrink-0`}
          aria-hidden="true"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4 text-[#60A5FA]" fill="currentColor">
            <path d="M24 12a12 12 0 1 0-13.9 11.9v-8.4H7.1V12h3V9.3c0-3 1.8-4.7 4.5-4.7 1.3 0 2.7.2 2.7.2v3h-1.5c-1.5 0-2 .9-2 1.9V12h3.4l-.5 3.5h-2.9v8.4A12 12 0 0 0 24 12Z" />
          </svg>
        </div>
      );
    case 'tiktok':
      return (
        <div
          className={`${className} rounded-lg bg-slate-500/15 border border-slate-400/25 flex items-center justify-center shrink-0`}
          aria-hidden="true"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4 text-[#F8FAFC]" fill="currentColor">
            <path d="M19.6 6.6a4.8 4.8 0 0 1-3.4-4.1h-3.4v13.2a2.9 2.9 0 1 1-2-2.7V9.5a6.4 6.4 0 1 0 5.4 6.3V9.1a8.2 8.2 0 0 0 4.8 1.5V7.2c-.5 0-1-.2-1.4-.6Z" />
          </svg>
        </div>
      );
    case 'kick':
      return (
        <div
          className={`${className} rounded-lg bg-[#22C55E]/15 border border-[#22C55E]/30 flex items-center justify-center shrink-0`}
          aria-hidden="true"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4 text-[#4ADE80]" fill="currentColor">
            <path d="M4 3h5v6.2L15.1 3H20l-6.4 7.3L20.4 21H15l-4.5-6.9L9 15.8V21H4V3Z" />
          </svg>
        </div>
      );
    case 'instagram':
      return (
        <div
          className={`${className} rounded-lg bg-[#EC4899]/15 border border-[#EC4899]/30 flex items-center justify-center shrink-0`}
          aria-hidden="true"
        >
          <svg
            viewBox="0 0 24 24"
            className="h-4 w-4 text-[#F472B6]"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
            <circle cx="12" cy="12" r="4" />
            <circle cx="17.5" cy="6.5" r="1" fill="currentColor" />
          </svg>
        </div>
      );
    default:
      return (
        <div
          className={`${className} rounded-lg bg-[#3B82F6]/15 border border-[#3B82F6]/30 flex items-center justify-center shrink-0`}
          aria-hidden="true"
        >
          <Radio className="h-4 w-4 text-[#60A5FA]" />
        </div>
      );
  }
};

export const ELIGIBILITY_META: Record<
  EligibilityStatus,
  {
    label: string;
    textClass: string;
    surfaceClass: string;
    icon: React.ReactNode;
  }
> = {
  checking: {
    label: 'Checking eligibility',
    textClass: 'text-[#60A5FA]',
    surfaceClass: 'bg-[#3B82F6]/10 border-[#3B82F6]/30',
    icon: <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />,
  },
  eligible: {
    label: 'Eligible to stream',
    textClass: 'text-[#4ADE80]',
    surfaceClass: 'bg-[#16A34A]/12 border-[#16A34A]/30',
    icon: <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />,
  },
  not_eligible: {
    label: 'Not eligible',
    textClass: 'text-[#F87171]',
    surfaceClass: 'bg-[#DC2626]/12 border-[#DC2626]/30',
    icon: <XCircle className="h-3.5 w-3.5 shrink-0" />,
  },
  permission_required: {
    label: 'Permission required',
    textClass: 'text-[#FBBF24]',
    surfaceClass: 'bg-[#D97706]/12 border-[#D97706]/30',
    icon: <KeyRound className="h-3.5 w-3.5 shrink-0" />,
  },
  manual_verification: {
    label: 'Manual verification required',
    textClass: 'text-[#FBBF24]',
    surfaceClass: 'bg-[#D97706]/12 border-[#D97706]/30',
    icon: <ShieldAlert className="h-3.5 w-3.5 shrink-0" />,
  },
  api_unavailable: {
    label: 'Platform API unavailable',
    textClass: 'text-[#94A3B8]',
    surfaceClass: 'bg-white/5 border-white/15',
    icon: <WifiOff className="h-3.5 w-3.5 shrink-0" />,
  },
  expired: {
    label: 'Connection expired',
    textClass: 'text-[#FB7185]',
    surfaceClass: 'bg-[#DC2626]/12 border-[#DC2626]/30',
    icon: <Clock className="h-3.5 w-3.5 shrink-0" />,
  },
};

export const EligibilityStatusTag: React.FC<{ status: EligibilityStatus }> = ({ status }) => {
  const meta = ELIGIBILITY_META[status] || ELIGIBILITY_META.manual_verification;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap ${meta.textClass} ${meta.surfaceClass}`}
    >
      {meta.icon}
      <span>{meta.label}</span>
    </span>
  );
};

export const DestinationHealthTag: React.FC<{
  status?: 'unknown' | 'healthy' | 'warning' | 'error';
}> = ({ status = 'unknown' }) => {
  if (status === 'healthy') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-[#4ADE80]">
        <CheckCircle2 className="h-3.5 w-3.5" />
        Ingest Ready
      </span>
    );
  }
  if (status === 'warning') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-[#FBBF24]">
        <AlertTriangle className="h-3.5 w-3.5" />
        Verify Host
      </span>
    );
  }
  if (status === 'error') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-[#F87171]">
        <XCircle className="h-3.5 w-3.5" />
        Check Credentials
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-[#94A3B8]">
      <Clock className="h-3.5 w-3.5" />
      Unchecked
    </span>
  );
};
