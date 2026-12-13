import { useEffect, useState } from 'react';

export function useWatermarkIntegrity(
  containerRef: React.RefObject<HTMLDivElement | null>,
  enabled = true
): number {
  const [restoreVersion, setRestoreVersion] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const el = containerRef.current;
    if (!el || typeof MutationObserver === 'undefined') return;

    const enforceStyles = () => {
      if (!el.isConnected) {
        setRestoreVersion((v) => v + 1);
        return;
      }
      const computed = window.getComputedStyle(el);
      if (
        computed.display === 'none' ||
        computed.visibility === 'hidden' ||
        Number(computed.opacity) === 0
      ) {
        el.style.setProperty('display', 'block', 'important');
        el.style.setProperty('visibility', 'visible', 'important');
        el.style.setProperty('opacity', '1', 'important');
      }
    };

    const observer = new MutationObserver(() => {
      enforceStyles();
    });

    observer.observe(el, {
      attributes: true,
      attributeFilter: ['style', 'class', 'hidden'],
      childList: true,
      subtree: true,
    });

    const parentObserver = el.parentElement
      ? new MutationObserver((mutations) => {
          for (const m of mutations) {
            if (Array.from(m.removedNodes).includes(el)) {
              setRestoreVersion((v) => v + 1);
            }
          }
        })
      : null;

    if (parentObserver && el.parentElement) {
      parentObserver.observe(el.parentElement, { childList: true });
    }

    return () => {
      observer.disconnect();
      parentObserver?.disconnect();
    };
  }, [containerRef, enabled, restoreVersion]);

  return restoreVersion;
}
