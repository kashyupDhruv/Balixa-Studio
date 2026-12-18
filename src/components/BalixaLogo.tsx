import React from 'react';
import balixaLogoImg from '../assets/images/balixa_b_monogram_1797586409712.jpg';

interface BalixaLogoProps {
  size?: number;
  animated?: boolean;
  className?: string;
}

/**
 * BALIXA STUDIO official obsidian liquid-chrome B monogram emblem.
 */
export const BalixaLogo: React.FC<BalixaLogoProps> = ({
  size = 36,
  className = '',
}) => {
  return (
    <span
      style={{ width: size, height: size }}
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[26%] border border-white/15 bg-black shadow-[0_6px_18px_rgba(0,0,0,0.65)] ${className}`}
    >
      <img
        src={balixaLogoImg}
        alt="BALIXA STUDIO monogram"
        width={size}
        height={size}
        className="w-full h-full object-cover select-none"
        draggable={false}
      />
    </span>
  );
};

export const BalixaLoadingScreen: React.FC<{ label?: string }> = ({ label = 'BALIXA STUDIO' }) => {
  return (
    <div className="min-h-screen bx-ambient-canvas text-[#F5F5F5] flex flex-col items-center justify-center p-6">
      <div className="liquid-glass-floating bx-modal-enter rounded-3xl px-10 py-10 flex flex-col items-center gap-5 max-w-xs w-full">
        <div className="neu-inset rounded-2xl p-3 flex items-center justify-center">
          <BalixaLogo size={64} />
        </div>
        <div className="text-center space-y-1.5">
          <p className="font-display text-lg font-semibold tracking-[0.26em] text-white">{label}</p>
          <p className="text-[11px] tracking-[0.3em] text-[#BFC3C9]">CREATE • LEARN • INNOVATE</p>
        </div>
        <div className="w-44 h-1.5 rounded-full neu-progress-track overflow-hidden">
          <div className="h-full w-2/3 rounded-full neu-progress-fill" />
        </div>
      </div>
    </div>
  );
};
