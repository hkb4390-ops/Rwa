const MIRROR_HTML_MARKERS = [
  'mirrored from',
  'web2zip',
  'httrack',
  'cyotek',
  'sitesucker',
  'teleport pro',
  'offline explorer',
];

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return (
    tag === 'input' ||
    tag === 'textarea' ||
    tag === 'select' ||
    target.isContentEditable
  );
}

export function detectClonedEnvironment(): boolean {
  if (typeof window === 'undefined') return false;

  const proto = window.location.protocol.toLowerCase();
  if (proto !== 'http:' && proto !== 'https:') {
    return true;
  }

  const hrefLower = window.location.href.toLowerCase();
  if (
    hrefLower.startsWith('file://') ||
    hrefLower.startsWith('content://') ||
    hrefLower.includes('.mhtml')
  ) {
    return true;
  }

  try {
    const winAny = window as unknown as Record<string, unknown>;
    if (winAny.__WEB2ZIP__ || winAny.__HTTRACK__) {
      return true;
    }

    const headCommentMatch = document.documentElement?.innerHTML
      ?.slice(0, 1200)
      .toLowerCase();
    if (
      headCommentMatch &&
      MIRROR_HTML_MARKERS.some((marker) => headCommentMatch.includes(marker))
    ) {
      return true;
    }
  } catch {
    // Ignore cross-origin inspection restrictions
  }

  return false;
}

export function lockClonedEnvironment(): void {
  if (typeof document === 'undefined') return;
  try {
    document.body.innerHTML = '';
    const wrapper = document.createElement('div');
    wrapper.style.cssText =
      'min-height:100vh;display:flex;align-items:center;justify-content:center;background:#090d1e;color:#e2e8f0;font-family:system-ui,sans-serif;padding:24px;text-align:center;';
    const card = document.createElement('div');
    card.style.cssText =
      'max-width:420px;border:1px solid rgba(99,102,241,0.35);background:#0f172a;border-radius:16px;padding:24px;';
    const title = document.createElement('h1');
    title.style.cssText = 'font-size:18px;font-weight:800;margin:0 0 8px;color:#fff;';
    title.textContent = 'Access Protected';
    const desc = document.createElement('p');
    desc.style.cssText = 'font-size:13px;line-height:1.5;margin:0;color:#94a3b8;';
    desc.textContent =
      'Offline mirrors, cloned bundles, and unauthorized copies of this portal are disabled.';
    card.appendChild(title);
    card.appendChild(desc);
    wrapper.appendChild(card);
    document.body.appendChild(wrapper);
  } catch {
    // Ignore lock DOM failure
  }
}

export function installAntiCloneShield(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  if (detectClonedEnvironment()) {
    lockClonedEnvironment();
    return () => {};
  }

  const onKeyDown = (e: KeyboardEvent) => {
    const key = e.key.toLowerCase();
    const ctrlOrMeta = e.ctrlKey || e.metaKey;

    // Block Save Page (Ctrl+S), View Source (Ctrl+U), Print/PDF dump (Ctrl+P)
    if (ctrlOrMeta && (key === 's' || key === 'u' || key === 'p')) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }

    // Block DevTools inspection shortcuts
    if (
      key === 'f12' ||
      (ctrlOrMeta && e.shiftKey && (key === 'i' || key === 'j' || key === 'c')) ||
      (e.metaKey && e.altKey && (key === 'i' || key === 'j' || key === 'c'))
    ) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const onContextMenu = (e: MouseEvent) => {
    if (!isEditableElement(e.target)) {
      e.preventDefault();
    }
  };

  const onDragStart = (e: DragEvent) => {
    if (!isEditableElement(e.target)) {
      e.preventDefault();
    }
  };

  const onCopyOrCut = (e: ClipboardEvent) => {
    if (!isEditableElement(e.target)) {
      e.preventDefault();
    }
  };

  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('contextmenu', onContextMenu, true);
  document.addEventListener('dragstart', onDragStart, true);
  document.addEventListener('copy', onCopyOrCut, true);
  document.addEventListener('cut', onCopyOrCut, true);

  return () => {
    document.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('contextmenu', onContextMenu, true);
    document.removeEventListener('dragstart', onDragStart, true);
    document.removeEventListener('copy', onCopyOrCut, true);
    document.removeEventListener('cut', onCopyOrCut, true);
  };
}
