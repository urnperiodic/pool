import React, { useRef } from 'react';
import { RotateCcw } from 'lucide-react';
import type { SpinVector } from '../../shared/types.ts';

interface SpinControlProps {
  spin: SpinVector;
  onChange: (spin: SpinVector) => void;
  disabled?: boolean;
  spectating?: boolean;
}

export const SpinControl: React.FC<SpinControlProps> = ({
  spin,
  onChange,
  disabled = false,
  spectating = false,
}) => {
  const padRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const locked = disabled || spectating;

  const updateFromPointer = (clientX: number, clientY: number) => {
    if (locked || !padRef.current) return;
    const rect = padRef.current.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = rect.width * 0.38;

    let dx = (clientX - cx) / maxR;
    let dy = -(clientY - cy) / maxR;
    const mag = Math.hypot(dx, dy);
    if (mag > 1) {
      dx /= mag;
      dy /= mag;
    }

    if (Math.hypot(dx, dy) < 0.08) {
      dx = 0;
      dy = 0;
    }

    onChange({
      x: Math.round(dx * 100) / 100,
      y: Math.round(dy * 100) / 100,
    });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (locked) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingRef.current = true;
    updateFromPointer(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || locked) return;
    updateFromPointer(e.clientX, e.clientY);
  };

  const handlePointerUp = () => {
    draggingRef.current = false;
  };

  const hasSpin = Math.abs(spin.x) > 0.05 || Math.abs(spin.y) > 0.05;

  const spinLabel = (() => {
    if (!hasSpin) return 'Center';
    const parts: string[] = [];
    if (spin.y > 0.15) parts.push('Follow');
    else if (spin.y < -0.15) parts.push('Draw');
    if (spin.x < -0.15) parts.push('Left');
    else if (spin.x > 0.15) parts.push('Right');
    return parts.join(' · ') || 'Center';
  })();

  const dotLeftPct = 50 + spin.x * 36;
  const dotTopPct = 50 - spin.y * 36;

  return (
    <div className="flex flex-col items-center gap-2 select-none">
      <div className="flex items-center justify-between w-full gap-2">
        <span className="text-[11px] font-semibold text-amber-100/75 whitespace-nowrap">Spin</span>
        {hasSpin && !locked && (
          <button
            type="button"
            onClick={() => onChange({ x: 0, y: 0 })}
            className="text-slate-400 hover:text-amber-400 transition-colors p-0.5 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
            title="Reset spin to center"
            aria-label="Reset spin to center"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Recessed machined bezel ring around ivory cue ball */}
      <div
        className={`p-1.5 rounded-full bg-[#060A10] border shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] transition-colors ${
          spectating && hasSpin ? 'border-amber-400/55' : 'border-amber-200/15'
        }`}
      >
        <div
          ref={padRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          role="slider"
          aria-label={
            spectating
              ? 'Opponent live cue ball spin point'
              : 'Cue ball strike point for topspin, backspin, and English'
          }
          aria-valuetext={spinLabel}
          className={`relative w-14 h-14 rounded-full shadow-[0_3px_10px_rgba(0,0,0,0.65)] touch-none ${
            spectating
              ? 'cursor-default'
              : disabled
              ? 'opacity-50 cursor-not-allowed'
              : 'cursor-crosshair'
          }`}
          style={{
            background:
              'radial-gradient(circle at 32% 28%, #FFFFFF 0%, #F1F5F9 52%, #CBD5E1 82%, #94A3B8 100%)',
          }}
        >
          {/* Subtle crosshair & inner target ring */}
          <div className="absolute inset-x-2 top-1/2 h-px bg-slate-900/15 pointer-events-none" />
          <div className="absolute inset-y-2 left-1/2 w-px bg-slate-900/15 pointer-events-none" />
          <div className="absolute inset-2.5 rounded-full border border-slate-900/10 pointer-events-none" />

          {/* Specular gloss highlight */}
          <div className="absolute top-1.5 left-2 w-3.5 h-2 -rotate-35 rounded-full bg-white/75 pointer-events-none" />

          {/* Red strike point indicator */}
          <div
            className="absolute w-2.5 h-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-red-600 border-[1.5px] border-white shadow-[0_1px_4px_rgba(0,0,0,0.45)] pointer-events-none transition-[left,top] duration-75"
            style={{
              left: `${dotLeftPct}%`,
              top: `${dotTopPct}%`,
            }}
          />
        </div>
      </div>

      <span
        className={`text-[11px] font-medium whitespace-nowrap tabular-nums ${
          hasSpin ? 'text-amber-300' : 'text-slate-300'
        }`}
      >
        {spinLabel}
      </span>
    </div>
  );
};
