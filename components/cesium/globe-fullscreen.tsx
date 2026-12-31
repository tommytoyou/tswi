'use client';

import { useCallback, useEffect, useState, RefObject } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';

/**
 * Globe only mode: one click fills the whole screen with the globe and hides
 * every panel on it; the same button brings everything back. Uses the
 * browser's full screen mode where it exists and a fixed full window view
 * where it doesn't (for example iPhone Safari). Esc also exits.
 */
export function useGlobeFullscreen(shellRef: RefObject<HTMLDivElement | null>) {
  const [mode, setMode] = useState<'off' | 'native' | 'window'>('off');

  const exit = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    setMode('off');
  }, []);

  const enter = useCallback(async () => {
    const el = shellRef.current as any;
    if (el?.requestFullscreen) {
      try {
        await el.requestFullscreen({ navigationUI: 'hide' });
        setMode('native');
        return;
      } catch {
        /* fall back to a full window view */
      }
    }
    setMode('window');
  }, [shellRef]);

  const toggle = useCallback(() => (mode === 'off' ? enter() : exit()), [mode, enter, exit]);

  useEffect(() => {
    const onChange = () => {
      if (!document.fullscreenElement) setMode((m) => (m === 'native' ? 'off' : m));
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMode((m) => (m === 'window' ? 'off' : m));
    };
    document.addEventListener('fullscreenchange', onChange);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const shellClass = mode === 'off' ? '' : mode === 'native' ? 'globe-clean' : 'globe-clean globe-window';
  return { isFull: mode !== 'off', toggle, shellClass };
}

export function GlobeFullscreenButton({
  isFull,
  onToggle,
  positionClass = 'top-4 left-1/2 -translate-x-1/2',
}: {
  isFull: boolean;
  onToggle: () => void;
  positionClass?: string;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      title={isFull ? 'Exit full screen and show panels (Esc)' : 'Full screen globe, hide panels'}
      aria-label={isFull ? 'Exit full screen' : 'Full screen globe'}
      className={`globe-fullscreen-btn absolute ${positionClass} z-30 flex items-center gap-1.5 rounded-md border border-slate-600 bg-slate-900/80 px-3 py-1.5 text-xs font-medium text-slate-200 backdrop-blur-sm hover:bg-slate-800`}
    >
      {isFull ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
      {isFull ? 'Show panels' : 'Full screen'}
    </button>
  );
}
