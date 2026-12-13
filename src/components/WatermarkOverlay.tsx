import React, { useRef } from 'react';
import { useWatermarkIntegrity } from '../security/watermarkGuard';

export const WATERMARK_TEXT = 'HRRY RWA';
export const WATERMARK_PDF_TEXT = 'HRRY RWA';

interface WatermarkOverlayProps {
  variant: 'site' | 'video' | 'pdf';
  tone?: 'light' | 'dark';
}

export const WatermarkOverlay: React.FC<WatermarkOverlayProps> = ({
  variant,
  tone = 'light',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const restoreVersion = useWatermarkIntegrity(containerRef, true);

  if (variant === 'site') {
    const colorClass =
      tone === 'dark' ? 'text-white/[0.06]' : 'text-[#3338c9]/[0.055]';

    return (
      <div
        key={`site-${restoreVersion}`}
        ref={containerRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[45] overflow-hidden select-none"
      >
        <span
          className={`absolute top-[15%] left-[6%] -rotate-[22deg] font-display text-lg font-extrabold tracking-[0.14em] whitespace-nowrap sm:text-2xl md:text-3xl ${colorClass}`}
        >
          {WATERMARK_TEXT}
        </span>
        <span
          className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 -rotate-[22deg] font-display text-xl font-extrabold tracking-[0.14em] whitespace-nowrap sm:text-3xl md:text-4xl ${colorClass}`}
        >
          {WATERMARK_TEXT}
        </span>
        <span
          className={`absolute right-[6%] bottom-[15%] -rotate-[22deg] font-display text-lg font-extrabold tracking-[0.14em] whitespace-nowrap sm:text-2xl md:text-3xl ${colorClass}`}
        >
          {WATERMARK_TEXT}
        </span>
      </div>
    );
  }

  if (variant === 'video') {
    return (
      <div
        key={`video-${restoreVersion}`}
        ref={containerRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-20 overflow-hidden select-none"
      >
        <span className="absolute top-[16%] left-[7%] -rotate-[18deg] font-display text-xs font-extrabold tracking-[0.14em] text-white/25 whitespace-nowrap drop-shadow-[0_1px_3px_rgba(0,0,0,0.75)] sm:text-base md:text-lg">
          {WATERMARK_TEXT}
        </span>
        <span className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 -rotate-[18deg] font-display text-sm font-extrabold tracking-[0.14em] text-white/20 whitespace-nowrap drop-shadow-[0_1px_3px_rgba(0,0,0,0.75)] sm:text-lg md:text-2xl">
          {WATERMARK_TEXT}
        </span>
        <span className="absolute right-[7%] bottom-[18%] -rotate-[18deg] font-display text-xs font-extrabold tracking-[0.14em] text-white/25 whitespace-nowrap drop-shadow-[0_1px_3px_rgba(0,0,0,0.75)] sm:text-base md:text-lg">
          {WATERMARK_TEXT}
        </span>
      </div>
    );
  }

  return (
    <div
      key={`pdf-${restoreVersion}`}
      ref={containerRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-10 overflow-hidden select-none"
    >
      <span className="absolute top-[18%] left-[10%] -rotate-[24deg] font-display text-base font-extrabold tracking-[0.14em] text-[#3338c9]/[0.16] whitespace-nowrap sm:text-xl md:text-2xl">
        {WATERMARK_TEXT}
      </span>
      <span className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 -rotate-[24deg] font-display text-lg font-extrabold tracking-[0.14em] text-[#3338c9]/[0.16] whitespace-nowrap sm:text-2xl md:text-3xl">
        {WATERMARK_TEXT}
      </span>
      <span className="absolute right-[10%] bottom-[18%] -rotate-[24deg] font-display text-base font-extrabold tracking-[0.14em] text-[#3338c9]/[0.16] whitespace-nowrap sm:text-xl md:text-2xl">
        {WATERMARK_TEXT}
      </span>
    </div>
  );
};
