import React, { useEffect, useState } from 'react';
import { Delete, Lock, X } from 'lucide-react';

// Salted SHA-256 and FNV-1a digests for the operator settings passcode
const EXPECTED_SHA256 = '80747d945b5d33afcb0ee3c18b88ed6c8358d4dd12da35840728c7486fef46da';
const EXPECTED_FNV1A = '4343c9b8';
const PASSCODE_SALT = 'silverroom:';

async function verifyOperatorPasscode(pin: string): Promise<boolean> {
  const payload = `${PASSCODE_SALT}${pin.trim()}`;
  if (typeof window !== 'undefined' && window.crypto?.subtle) {
    try {
      const encoded = new TextEncoder().encode(payload);
      const buffer = await window.crypto.subtle.digest('SHA-256', encoded);
      const hex = Array.from(new Uint8Array(buffer))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      return hex === EXPECTED_SHA256;
    } catch {
      // Fallback below if subtle digest fails
    }
  }

  let hash = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16) === EXPECTED_FNV1A;
}

interface PasscodeModalProps {
  onSuccess: () => void;
  onCancel: () => void;
}

export const PasscodeModal: React.FC<PasscodeModalProps> = ({ onSuccess, onCancel }) => {
  const [pin, setPin] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [isChecking, setIsChecking] = useState<boolean>(false);

  const submitPin = async (candidate: string) => {
    if (!candidate || isChecking) return;
    setIsChecking(true);
    setError('');
    try {
      const ok = await verifyOperatorPasscode(candidate);
      if (ok) {
        onSuccess();
      } else {
        setError('Incorrect passcode. Please try again.');
        setPin('');
      }
    } finally {
      setIsChecking(false);
    }
  };

  useEffect(() => {
    if (pin.length === 4) {
      submitPin(pin);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin]);

  const handleDigit = (digit: string) => {
    if (isChecking || pin.length >= 8) return;
    setError('');
    setPin((prev) => prev + digit);
  };

  const handleBackspace = () => {
    setError('');
    setPin((prev) => prev.slice(0, -1));
  };

  return (
    <div className="no-print fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div className="w-full max-w-sm overflow-hidden rounded-2xl border border-zinc-800 bg-[#111114] shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-400">
              <Lock className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-display text-base font-semibold text-zinc-100">
                Settings Locked
              </h2>
              <p className="text-[11px] text-zinc-400">
                Enter operator passcode to continue
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onCancel}
            aria-label="Close passcode prompt"
            className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitPin(pin);
          }}
          className="space-y-4 p-5"
        >
          <div>
            <input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              autoFocus
              value={pin}
              onChange={(e) => {
                setError('');
                setPin(e.target.value.replace(/\D/g, '').slice(0, 8));
              }}
              placeholder="••••"
              aria-label="Operator passcode"
              className="w-full rounded-xl border border-zinc-700 bg-[#09090B] px-4 py-3 text-center font-mono text-2xl tracking-[0.5em] text-zinc-100 placeholder:text-zinc-600 focus:border-rose-500 focus:outline-none"
            />
            {error && (
              <p className="mt-2 text-center text-xs font-medium text-rose-400">
                {error}
              </p>
            )}
          </div>

          {/* Touch-friendly numeric keypad */}
          <div className="grid grid-cols-3 gap-2">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
              <button
                key={digit}
                type="button"
                onClick={() => handleDigit(digit)}
                className="rounded-xl border border-zinc-800 bg-[#09090B] py-3 font-mono text-base font-semibold text-zinc-100 transition-colors hover:border-zinc-700 hover:bg-zinc-800 active:bg-zinc-700"
              >
                {digit}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setError('');
                setPin('');
              }}
              className="rounded-xl border border-zinc-800 bg-[#09090B] py-3 text-xs font-medium text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-200"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => handleDigit('0')}
              className="rounded-xl border border-zinc-800 bg-[#09090B] py-3 font-mono text-base font-semibold text-zinc-100 transition-colors hover:border-zinc-700 hover:bg-zinc-800 active:bg-zinc-700"
            >
              0
            </button>
            <button
              type="button"
              onClick={handleBackspace}
              aria-label="Backspace"
              className="flex items-center justify-center rounded-xl border border-zinc-800 bg-[#09090B] py-3 text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
            >
              <Delete className="h-4 w-4" />
            </button>
          </div>

          <button
            type="submit"
            disabled={!pin || isChecking}
            className="w-full rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {isChecking ? 'Verifying...' : 'Unlock Settings'}
          </button>
        </form>
      </div>
    </div>
  );
};
