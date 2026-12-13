import React, { useEffect, useState } from 'react';
import {
  BRAND_LOGO_URL,
  BRAND_NAME,
  TELEGRAM_HANDLE,
} from '../services/portalApi';

interface SplashScreenProps {
  onDone: () => void;
}

export const SplashScreen: React.FC<SplashScreenProps> = ({ onDone }) => {
  const [progress, setProgress] = useState(12);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    const start = performance.now();
    const duration = 950;
    let rafId = 0;
    let leaveTimer: number | null = null;

    const tick = (now: number) => {
      const elapsed = now - start;
      const pct = Math.min(100, Math.round(12 + (elapsed / duration) * 88));
      setProgress(pct);

      if (elapsed < duration) {
        rafId = requestAnimationFrame(tick);
      } else {
        setLeaving(true);
        leaveTimer = window.setTimeout(() => {
          onDone();
        }, 340);
      }
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      if (leaveTimer !== null) {
        window.clearTimeout(leaveTimer);
      }
    };
  }, [onDone]);

  return (
    <div
      className={`hd-splash ${leaving ? 'hd-leave' : ''}`}
      aria-label={`Loading ${BRAND_NAME}`}
    >
      <div className="hd-splash-mid">
        <div className="hd-splash-logo">
          <div className="hd-ring" aria-hidden="true" />
          <div className="hd-ring hd-ring2" aria-hidden="true" />
          <img
            src={BRAND_LOGO_URL}
            alt={BRAND_NAME}
            referrerPolicy="no-referrer"
          />
        </div>

        <h1>{BRAND_NAME}</h1>
        <p>LEARN · PRACTICE · SUCCEED</p>

        <div className="hd-splash-bar" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
          <div style={{ width: `${progress}%` }} />
        </div>
        <small className="tabular-nums">{progress}%</small>
      </div>

      <div className="hd-splash-foot">Powered by {TELEGRAM_HANDLE}</div>
    </div>
  );
};
