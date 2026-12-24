import React from 'react';

const SITE_LOGO_SRC = '/assets/aistudio/801785721_18101259452065191_4563604225218471792_n_ea8b0f8f.jpg';

interface BalixaLogoProps {
  size?: number;
  animated?: boolean;
  className?: string;
}

/**
 * Bright Future Computer Training Centre official emblem.
 */
export const InstituteLogo: React.FC<BalixaLogoProps> = ({
  size = 40,
  className = '',
}) => {
  return (
    <span
      style={{ width: size, height: size }}
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#DDE1EA] bg-white p-0.5 shadow-[0_4px_12px_rgba(20,43,80,0.12)] ${className}`}
    >
      <img
        src={SITE_LOGO_SRC}
        alt="Bright Future Computer Training Centre logo"
        width={size}
        height={size}
        className="w-full h-full object-contain select-none"
        draggable={false}
      />
    </span>
  );
};

// Backwards-compatible named export
export const BalixaLogo = InstituteLogo;

export const BalixaLoadingScreen: React.FC<{ label?: string }> = ({
  label = 'BRIGHT FUTURE',
}) => {
  return (
    <div className="min-h-screen bx-ambient-canvas text-[#252A32] flex flex-col items-center justify-center p-6">
      <div className="neu-card-static bx-modal-enter rounded-3xl px-9 py-10 flex flex-col items-center gap-5 max-w-sm w-full">
        <div className="neu-inset rounded-2xl p-2.5 flex items-center justify-center">
          <InstituteLogo size={68} />
        </div>
        <div className="text-center space-y-1">
          <p className="font-display text-base sm:text-lg font-bold tracking-[0.14em] text-[#142B50] uppercase">
            {label}
          </p>
          <p className="text-xs font-medium text-[#747B86]">
            Computer Training Centre · Contact 9992369151
          </p>
        </div>
        <div className="w-48 h-1.5 rounded-full neu-progress-track overflow-hidden">
          <div className="h-full w-2/3 rounded-full neu-progress-fill" />
        </div>
      </div>
    </div>
  );
};
