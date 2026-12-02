import React from 'react';
import { BALL_COLORS } from '../../shared/types.ts';

interface BallIconProps {
  ballId: number;
  size?: number;
  pocketed?: boolean;
  className?: string;
}

export const BallIcon: React.FC<BallIconProps> = ({
  ballId,
  size = 24,
  pocketed = false,
  className = '',
}) => {
  const info = BALL_COLORS[ballId] ?? { base: '#FFFFFF', stripe: false, name: 'Ball' };
  const clipId = `ball-clip-${ballId}-${size}`;
  const shadeId = `ball-shade-${ballId}-${size}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      className={`shrink-0 transition-opacity duration-200 ${pocketed ? 'opacity-20 grayscale' : 'opacity-100'} ${className}`}
      aria-label={info.name}
    >
      <defs>
        <clipPath id={clipId}>
          <circle cx="16" cy="16" r="14.5" />
        </clipPath>
        <radialGradient id={shadeId} cx="35%" cy="32%" r="68%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.32" />
          <stop offset="55%" stopColor="#000000" stopOpacity="0" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0.48" />
        </radialGradient>
      </defs>

      <g clipPath={`url(#${clipId})`}>
        <rect x="0" y="0" width="32" height="32" fill={info.stripe ? '#F8F6F0' : info.base} />
        {info.stripe && <rect x="0" y="7.5" width="32" height="17" fill={info.base} />}
        {ballId !== 0 && (
          <>
            <circle cx="16" cy="16" r="6.8" fill="#FAFAF9" />
            <text
              x="16"
              y="16.8"
              textAnchor="middle"
              dominantBaseline="central"
              fill="#0F172A"
              fontSize="9.5"
              fontWeight="800"
              fontFamily="Outfit, sans-serif"
            >
              {ballId}
            </text>
          </>
        )}
        <rect x="0" y="0" width="32" height="32" fill={`url(#${shadeId})`} />
        <ellipse
          cx="11.2"
          cy="10.4"
          rx="4"
          ry="2.3"
          transform="rotate(-38 11.2 10.4)"
          fill="#FFFFFF"
          fillOpacity="0.65"
        />
      </g>
      <circle
        cx="16"
        cy="16"
        r="14.5"
        fill="none"
        stroke="rgba(255,255,255,0.18)"
        strokeWidth="1"
      />
    </svg>
  );
};
