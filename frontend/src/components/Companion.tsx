import { useEffect, useRef } from 'react';
import type { Speaker } from '../audio/Speaker';

export type CompanionState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'breathing';

interface CompanionProps {
  state?: CompanionState;
  /** The user's likely emotion. The companion answers it with its face, gently. */
  emotion?: string | null;
  /** Makes the glow follow the voice. */
  speaker?: Speaker;
}

const FACES: Record<string, 'bright' | 'caring'> = { happy: 'bright', sad: 'caring', fearful: 'caring', angry: 'caring' };

/** Serenity, drawn flat. She breathes, blinks, nods and glows, and never mouths words. */
export function Companion({ state = 'idle', emotion, speaker }: CompanionProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const face = (emotion && FACES[emotion]) || 'soft';

  useEffect(() => {
    const root = rootRef.current;
    if (!root || !speaker || state !== 'speaking') {
      return;
    }
    let frame = 0;
    let shown = 0;
    const follow = () => {
      shown += (speaker.level() - shown) * 0.25;
      root.style.setProperty('--level', shown.toFixed(3));
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => {
      cancelAnimationFrame(frame);
      root.style.setProperty('--level', '0');
    };
  }, [speaker, state]);

  return (
    <div ref={rootRef} className={`companion companion-${state} companion-${face}`} aria-hidden="true">
      <span className="companion-glow" />
      <span className="companion-ring" />
      <span className="companion-ring companion-ring-late" />
      <svg viewBox="0 0 400 430" className="companion-figure">
        <g className="c-body">
          {/* Hair behind */}
          <path d="M200 52c-66 0-98 47-98 108 0 58-20 92-12 132 5 27 34 36 62 34h96c28 2 57-7 62-34 8-40-12-74-12-132 0-61-32-108-98-108z" fill="#3b2a28" />
          {/* Cream kurta */}
          <path d="M52 430c4-74 44-108 102-122l46-8 46 8c58 14 98 48 102 122z" fill="#f6ecdc" />
          <path d="M172 250h56v68c0 16-12 30-28 40-16-10-28-24-28-40z" fill="#c98d6b" />
          <path d="M172 270h56v30c-8 12-18 18-28 18s-20-6-28-18z" fill="#b67a5a" opacity=".55" />
          <path d="M162 304c6 26 20 44 38 56 18-12 32-30 38-56" fill="none" stroke="#d9b98a" strokeWidth="5" strokeLinecap="round" />
          <path d="M200 360v70" stroke="#e3d2b4" strokeWidth="3" />
          <g fill="#c79a5b">
            <circle cx="200" cy="380" r="3.5" />
            <circle cx="200" cy="402" r="3.5" />
          </g>
          {/* Soft sage shawl */}
          <path d="M160 303c-64 12-106 46-112 127h108c-8-48-8-88 4-127z" fill="#7fa48f" />
          <path d="M240 303c64 12 106 46 112 127H244c8-48 8-88-4-127z" fill="#8bb09b" />
          <path d="M160 303c-12 39-12 79-4 127M240 303c12 39 12 79 4 127" fill="none" stroke="#638873" strokeWidth="3" />
          <g fill="none" stroke="#a9c7b6" strokeWidth="3" strokeLinecap="round" opacity=".8">
            <path d="M120 326c-22 20-34 52-36 92M138 330c-10 26-14 56-12 92" />
            <path d="M280 326c22 20 34 52 36 92M262 330c10 26 14 56 12 92" />
          </g>

          <g className="c-head">
            <ellipse cx="136" cy="190" rx="11" ry="17" fill="#c98d6b" />
            <ellipse cx="264" cy="190" rx="11" ry="17" fill="#c98d6b" />
            <g fill="#d9a44e">
              <circle cx="134" cy="212" r="5" />
              <circle cx="266" cy="212" r="5" />
            </g>
            <path d="M200 92c-44 0-67 32-67 82 0 56 31 100 67 100s67-44 67-100c0-50-23-82-67-82z" fill="#dba27f" />
            <g className="c-blush" fill="#e58a72">
              <ellipse cx="158" cy="216" rx="14" ry="8" />
              <ellipse cx="242" cy="216" rx="14" ry="8" />
            </g>
            <g className="c-brows" fill="none" stroke="#3b2a28" strokeWidth="5" strokeLinecap="round">
              <path className="c-brow-left" d="M152 166c8-7 19-8 29-4" />
              <path className="c-brow-right" d="M248 166c-8-7-19-8-29-4" />
            </g>
            <g className="c-eyes">
              <g className="c-open">
                <path d="M152 190c6-11 24-12 31 0-7 9-25 9-31 0z" fill="#fffaf3" />
                <path d="M217 190c7-12 25-11 31 0-6 9-24 9-31 0z" fill="#fffaf3" />
                <g className="c-pupils">
                  <circle cx="168" cy="189" r="7.5" fill="#33221e" />
                  <circle cx="232" cy="189" r="7.5" fill="#33221e" />
                  <circle cx="171" cy="186" r="2.4" fill="#fff" />
                  <circle cx="235" cy="186" r="2.4" fill="#fff" />
                </g>
                <g fill="none" stroke="#33221e" strokeWidth="4" strokeLinecap="round">
                  <path d="M150 190c7-13 26-14 34-1" />
                  <path d="M250 190c-7-13-26-14-34-1" />
                </g>
              </g>
              <g className="c-closed" fill="none" stroke="#33221e" strokeWidth="4" strokeLinecap="round">
                <path d="M151 190c8 9 24 9 32 0" />
                <path d="M217 190c8 9 24 9 32 0" />
              </g>
            </g>
            <path d="M199 196c-2 10-6 17-5 21 2 4 8 4 12 2" fill="none" stroke="#b67a5a" strokeWidth="3.5" strokeLinecap="round" />
            <g fill="none" stroke="#a3483f" strokeWidth="4.5" strokeLinecap="round">
              <path className="c-mouth c-mouth-soft" d="M179 237c10 10 32 10 42 0" />
              <path className="c-mouth c-mouth-caring" d="M184 240c9 5 23 5 32 0" />
            </g>
            <path className="c-mouth c-mouth-bright" d="M174 233c6 22 46 22 52 0-14 5-38 5-52 0z" fill="#fffaf3" stroke="#a3483f" strokeWidth="4" strokeLinejoin="round" />
            {/* Hair in front, parted in the middle */}
            <path d="M200 84c-52-2-78 34-76 92 1 18 4 30 8 40 2-50 22-84 68-112z" fill="#4a3531" />
            <path d="M200 84c52-2 78 34 76 92-1 18-4 30-8 40-2-50-22-84-68-112z" fill="#4a3531" />
            <path d="M190 96c-34 14-52 40-57 78M210 96c34 14 52 40 57 78" fill="none" stroke="#6a4d46" strokeWidth="3" strokeLinecap="round" opacity=".7" />
          </g>
        </g>
      </svg>
    </div>
  );
}
