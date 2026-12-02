import React, { useRef, useState } from 'react';
import type { CueSkinId } from '../../shared/types.ts';
import { getCueSkin } from '../economy.ts';

interface PowerSliderProps {
  power: number; // 0 to 1
  disabled: boolean;
  spectating?: boolean;
  cueSkin?: CueSkinId;
  onPowerChange: (power: number) => void;
  onShoot: (power: number) => void;
  onCancel: () => void;
}

/**
 * Machined brass-and-obsidian vertical cue pullback power bar.
 * Drag downward to draw back the cue stick; release to strike;
 * return to the top (< 5%) to safely cancel the shot.
 */
export const PowerSlider: React.FC<PowerSliderProps> = ({
  power,
  disabled,
  spectating = false,
  cueSkin,
  onPowerChange,
  onShoot,
  onCancel,
}) => {
  const skin = getCueSkin(cueSkin);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const startYRef = useRef<number>(0);
  const powerRef = useRef<number>(0);
  const [dragging, setDragging] = useState(false);

  const locked = disabled || spectating;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (locked) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    startYRef.current = e.clientY;
    powerRef.current = 0;
    setDragging(true);
    onPowerChange(0);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || locked || !trackRef.current) return;
    const rect = trackRef.current.getBoundingClientRect();
    const usableHeight = Math.max(120, rect.height - 36);
    const deltaY = e.clientY - startYRef.current;
    const nextPower = Math.max(0, Math.min(1, deltaY / usableHeight));
    powerRef.current = nextPower;
    onPowerChange(nextPower);
  };

  const handlePointerUp = () => {
    if (!dragging) return;
    setDragging(false);
    const finalPower = powerRef.current;
    powerRef.current = 0;
    if (finalPower >= 0.06) {
      onShoot(finalPower);
    } else {
      onCancel();
    }
  };

  const pct = Math.round(power * 100);
  const barGradient =
    power < 0.45
      ? 'from-emerald-400/90 via-emerald-500/80 to-emerald-600/75'
      : power < 0.78
      ? 'from-amber-300/95 via-amber-500/85 to-orange-500/80'
      : 'from-amber-300 via-orange-500 to-red-600';

  return (
    <div className="flex flex-col items-center gap-2 select-none">
      <span className="text-[11px] font-semibold text-amber-100/75 whitespace-nowrap">
        Power
      </span>

      <div
        ref={trackRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        role="slider"
        aria-label={
          spectating
            ? 'Opponent live shot power'
            : 'Pull down to set shot power and release to shoot'
        }
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className={`relative w-12 h-64 sm:h-72 rounded-xl bg-[#060A10] border shadow-[inset_0_2px_10px_rgba(0,0,0,0.8)] overflow-hidden touch-none flex flex-col items-center transition-colors ${
          spectating
            ? power > 0.02
              ? 'cursor-default border-amber-400/65 shadow-[0_0_16px_rgba(245,158,11,0.14),inset_0_2px_10px_rgba(0,0,0,0.8)]'
              : 'cursor-default border-white/15'
            : disabled
            ? 'opacity-45 border-white/10 cursor-not-allowed'
            : dragging
            ? 'cursor-grabbing border-amber-400/80 shadow-[0_0_20px_rgba(245,158,11,0.18),inset_0_2px_10px_rgba(0,0,0,0.8)]'
            : 'cursor-grab border-amber-200/15 hover:border-amber-300/40'
        }`}
      >
        {/* Engraved brass-style gauge ruler */}
        <div className="absolute inset-x-1.5 inset-y-3 flex flex-col justify-between pointer-events-none">
          {Array.from({ length: 11 }).map((_, idx) => (
            <div key={idx} className="flex items-center justify-between w-full">
              <div className={`h-px bg-amber-100/20 ${idx % 5 === 0 ? 'w-2.5' : 'w-1.5'}`} />
              <div className={`h-px bg-amber-100/20 ${idx % 5 === 0 ? 'w-2.5' : 'w-1.5'}`} />
            </div>
          ))}
        </div>

        {/* Dynamic charge fill gradient */}
        <div
          className={`absolute top-0 inset-x-0 bg-gradient-to-b ${barGradient} transition-opacity duration-100 pointer-events-none`}
          style={{
            height: `${Math.max(0, power * 100)}%`,
            opacity: power > 0.02 ? 0.85 : 0,
          }}
        />

        {/* Miniature vertical cue stick handle sliding downward */}
        <div
          className="relative z-10 w-3 flex flex-col items-center pointer-events-none drop-shadow-[0_4px_6px_rgba(0,0,0,0.65)]"
          style={{
            transform: `translateY(${10 + power * 175}px)`,
          }}
        >
          <div className="w-2.5 h-2 rounded-t-sm" style={{ backgroundColor: skin.tipColor }} />
          <div className="w-2.5 h-2" style={{ backgroundColor: skin.ferruleColor }} />
          <div
            className="w-3 h-24"
            style={{
              background: `linear-gradient(to right, ${skin.shaftBottom}, ${skin.shaftMid}, ${skin.shaftTop})`,
            }}
          />
          <div className="w-3 h-1.5" style={{ backgroundColor: skin.collarMid }} />
          <div
            className="w-3.5 h-28 rounded-b-sm"
            style={{
              background: `linear-gradient(to right, ${skin.buttBottom}, ${skin.buttMid}, ${skin.buttTop})`,
            }}
          />
        </div>

        {!dragging && !locked && power < 0.02 && (
          <div className="absolute bottom-2.5 inset-x-0 text-center pointer-events-none">
            <span className="text-[10px] font-semibold text-amber-100/55 tracking-wide">
              Pull
            </span>
          </div>
        )}
      </div>

      <span
        className={`text-xs font-mono font-semibold tabular-nums ${
          pct > 75 ? 'text-amber-400' : pct > 0 ? 'text-white' : 'text-slate-400'
        }`}
      >
        {pct}%
      </span>
    </div>
  );
};
