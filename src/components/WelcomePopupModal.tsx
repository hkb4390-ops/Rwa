import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, ChevronRight, Send, X } from 'lucide-react';
import {
  BRAND_LOGO_URL,
  BRAND_NAME,
  TELEGRAM_CHANNEL_URL,
  TELEGRAM_HANDLE,
  YOUTUBE_CHANNEL_URL,
  YOUTUBE_HANDLE,
} from '../services/portalApi';

interface WelcomePopupModalProps {
  onClose: () => void;
}

export const WelcomePopupModal: React.FC<WelcomePopupModalProps> = ({ onClose }) => {
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const dismiss = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    closeTimerRef.current = window.setTimeout(() => {
      onCloseRef.current();
    }, 300);
  }, []);

  useEffect(() => {
    const autoTimer = window.setTimeout(() => {
      dismiss();
    }, 5000);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismiss();
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.clearTimeout(autoTimer);
      window.removeEventListener('keydown', onKeyDown);
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, [dismiss]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Join ${BRAND_NAME}`}
      onClick={dismiss}
      className={`hd-sub-wrap ${closing ? 'out' : ''}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="hd-sub-card"
      >
        <div className="hd-sub-grab" aria-hidden="true" />

        <button
          type="button"
          onClick={dismiss}
          aria-label="Close popup"
          className="hd-sub-x"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="hd-sub-hero">
          <div className="hd-sub-pulse" aria-hidden="true" />
          <div className="hd-sub-pulse p2" aria-hidden="true" />
          <img
            src={BRAND_LOGO_URL}
            alt={BRAND_NAME}
            referrerPolicy="no-referrer"
          />
        </div>

        <h3>Join {BRAND_NAME}</h3>
        <p>
          Get free batch updates, live class alerts, and PDF class notes directly on our official channels.
        </p>

        <a
          href={YOUTUBE_CHANNEL_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="hd-sub-btn yt"
        >
          <div className="hd-sub-ic bell">
            <Bell className="h-5 w-5" />
          </div>
          <div className="hd-sub-tx">
            <b>Subscribe on YouTube</b>
            <small>{YOUTUBE_HANDLE} · Video Updates &amp; Guides</small>
          </div>
          <ChevronRight className="hd-sub-go h-5 w-5 shrink-0" />
        </a>

        <a
          href={TELEGRAM_CHANNEL_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="hd-sub-btn tg"
        >
          <div className="hd-sub-ic">
            <Send className="h-5 w-5" />
          </div>
          <div className="hd-sub-tx">
            <b>Join Telegram Channel</b>
            <small>{TELEGRAM_HANDLE} · Batches &amp; PDF Notes</small>
          </div>
          <ChevronRight className="hd-sub-go h-5 w-5 shrink-0" />
        </a>

        <div className="hd-sub-bar" aria-hidden="true">
          <i />
        </div>

        <button
          type="button"
          onClick={dismiss}
          className="hd-sub-hint"
        >
          <span>Continue to {BRAND_NAME}</span>
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
};
