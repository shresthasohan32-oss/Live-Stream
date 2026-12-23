import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw, Loader2 } from 'lucide-react';

interface OtpCodeInputProps {
  value: string;
  onChange: (val: string) => void;
  disabled?: boolean;
  onSubmit?: () => void;
  resendCooldownSec: number;
  onResend?: () => Promise<void>;
  resending?: boolean;
}

export const OtpCodeInput: React.FC<OtpCodeInputProps> = ({
  value,
  onChange,
  disabled = false,
  onSubmit,
  resendCooldownSec,
  onResend,
  resending = false,
}) => {
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const [countdown, setCountdown] = useState(resendCooldownSec);

  useEffect(() => {
    setCountdown(resendCooldownSec);
  }, [resendCooldownSec]);

  useEffect(() => {
    if (countdown <= 0) return;
    const t = window.setInterval(() => {
      setCountdown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(t);
  }, [countdown]);

  const digits = Array.from({ length: 6 }, (_, i) => value[i] || '');

  const setDigitAt = (index: number, char: string) => {
    const clean = char.replace(/\D/g, '');
    if (!clean) {
      const next = [...digits];
      next[index] = '';
      onChange(next.join(''));
      return;
    }
    const next = [...digits];
    let cursor = index;
    for (const ch of clean) {
      if (cursor > 5) break;
      next[cursor] = ch;
      cursor += 1;
    }
    const joined = next.join('');
    onChange(joined);
    const focusIdx = Math.min(5, cursor);
    refs.current[focusIdx]?.focus();
    if (joined.length === 6 && onSubmit) {
      // Allow state update to flush before manual/enter submit
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      refs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      refs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 5) {
      refs.current[index + 1]?.focus();
    } else if (e.key === 'Enter' && value.length === 6 && onSubmit) {
      onSubmit();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    onChange(pasted);
    refs.current[Math.min(5, pasted.length - 1)]?.focus();
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-6 gap-2">
        {digits.map((digit, i) => (
          <input
            key={i}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="text"
            inputMode="numeric"
            autoComplete={i === 0 ? 'one-time-code' : 'off'}
            maxLength={1}
            disabled={disabled}
            value={digit}
            onChange={(e) => setDigitAt(i, e.target.value)}
            onKeyDown={(e) => handleKeyDown(i, e)}
            onPaste={handlePaste}
            aria-label={`Verification digit ${i + 1}`}
            className="h-12 w-full rounded-xl border border-white/[0.12] bg-[#07090D] text-center font-mono text-xl font-semibold tabular-nums text-white focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/25 disabled:opacity-50 transition"
          />
        ))}
      </div>
      {onResend && (
        <div className="flex items-center justify-between text-xs text-slate-400">
          <span>Code expires in 5 minutes</span>
          {countdown > 0 ? (
            <span className="font-mono tabular-nums text-slate-500">
              Resend in {countdown}s
            </span>
          ) : (
            <button
              type="button"
              disabled={resending || disabled}
              onClick={async () => {
                await onResend();
                setCountdown(60);
              }}
              className="inline-flex items-center gap-1.5 text-blue-400 hover:text-blue-300 disabled:opacity-50 cursor-pointer"
            >
              {resending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Resend Code
            </button>
          )}
        </div>
      )}
    </div>
  );
};
