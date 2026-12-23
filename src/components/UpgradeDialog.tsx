import React from 'react';
import { Crown, Lock, X, ArrowRight } from 'lucide-react';
import type { PlanId } from '../types';

export interface UpgradePromptState {
  feature: string;
  requiredPlan: PlanId;
  requiredPlanName: string;
  requiredPriceNpr: number;
  message: string;
}

interface UpgradeDialogProps {
  prompt: UpgradePromptState | null;
  onClose: () => void;
  onGoToPlans: (targetPlan: PlanId) => void;
}

export const UpgradeDialog: React.FC<UpgradeDialogProps> = ({
  prompt,
  onClose,
  onGoToPlans,
}) => {
  if (!prompt) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-white/[0.1] bg-[#0D1017] p-6 shadow-2xl space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-violet-600/20 border border-violet-500/30 flex items-center justify-center text-violet-300 shrink-0">
              <Crown className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                Upgrade Required
              </h2>
              <p className="text-xs text-slate-400">{prompt.feature}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close upgrade dialog"
            className="rounded-lg p-1.5 text-slate-400 hover:text-white hover:bg-white/5 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#07090D] p-4 space-y-2 text-xs">
          <div className="flex items-center gap-2 text-slate-200 font-medium">
            <Lock className="h-3.5 w-3.5 text-amber-400 shrink-0" />
            <span>{prompt.message}</span>
          </div>
          <p className="text-slate-400 pt-1">
            Required membership:{' '}
            <span className="font-semibold text-white">{prompt.requiredPlanName}</span>{' '}
            <span className="font-mono tabular-nums text-blue-300">
              (NPR {prompt.requiredPriceNpr.toLocaleString()}/month)
            </span>
          </p>
        </div>

        <div className="flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-white/[0.1] bg-white/[0.03] hover:bg-white/[0.08] px-4 py-2 text-xs font-medium text-slate-200 cursor-pointer"
          >
            Maybe Later
          </button>
          <button
            type="button"
            onClick={() => {
              const target = prompt.requiredPlan;
              onClose();
              onGoToPlans(target);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 px-4 py-2 text-xs font-medium text-white cursor-pointer"
          >
            View Plans
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
