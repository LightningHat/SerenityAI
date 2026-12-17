import { useEffect, useState } from 'react';
import { api } from '../services/api';
import type { FaceWatcher } from './FaceWatcher';

const EVERY_MS = 1000;
/** How much each new reading counts. Roughly a five-second memory, so the display does not flicker. */
const NEW_SHARE = 0.4;

export type LiveStatus = 'starting' | 'reading' | 'no-face' | 'unavailable';

export interface LiveExpression {
  scores: Record<string, number> | null;
  status: LiveStatus;
}

const IDLE: LiveExpression = { scores: null, status: 'starting' };

/** Reads the face about once a second while `watcher` is set. */
export function useLiveExpression(watcher: FaceWatcher | null): LiveExpression {
  const [live, setLive] = useState<LiveExpression>(IDLE);

  useEffect(() => {
    setLive(IDLE);
    if (!watcher) {
      return;
    }
    let running = true;
    let timer = 0;
    let smooth: Record<string, number> | null = null;
    let missed = 0;
    let failed = 0;

    const read = async () => {
      const began = performance.now();
      try {
        const face = document.hidden ? null : await watcher.snapshot();
        if (face) {
          const next = await api.readExpression(face);
          const before = smooth;
          smooth = before
            ? Object.fromEntries(Object.entries(next).map(([key, value]) => [key, before[key] + (value - before[key]) * NEW_SHARE]))
            : next;
          missed = 0;
          failed = 0;
          if (running) {
            setLive({ scores: smooth, status: 'reading' });
          }
        } else if (!document.hidden) {
          missed += 1;
          if (missed === 3 && running) {
            smooth = null;
            setLive({ scores: null, status: 'no-face' });
          }
        }
      } catch {
        failed += 1;
        if (failed === 3 && running) {
          smooth = null;
          setLive({ scores: null, status: 'unavailable' });
        }
      }
      if (running) {
        // Back off when something is wrong instead of asking every second.
        const pause = failed >= 3 ? 5000 : EVERY_MS - (performance.now() - began);
        timer = window.setTimeout(() => void read(), Math.max(200, pause));
      }
    };
    void read();
    return () => {
      running = false;
      window.clearTimeout(timer);
    };
  }, [watcher]);

  return live;
}
