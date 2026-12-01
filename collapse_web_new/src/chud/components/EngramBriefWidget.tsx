import { useRef, useState } from "react";
import { engramCatalogById } from "../../data/handbook/engramCatalog";
import { addEngramCharge, spendAllEngramCharges, type EngramManagerState } from "../../utils/engramState";
import { STANDARD_LONG_PRESS_MS } from "../../utils/gestureConstants";
import { lockScroll, unlockScroll } from "../../utils/scrollLock";

// Movement past this, before a long-press is decided, cancels an in-flight
// hold timer — a scroll/drag that happens to start on this widget
// shouldn't also fire a tap-to-charge once the finger lifts.
const MOVE_CANCEL_PX = 10;

type ActivatePopup =
  | { kind: "staged"; name: string; charges: number }
  | { kind: "effect"; name: string; text: string };

// Engram queue widget — mirrors GearBriefWidget's layout. Gestures: the
// dedicated tap-to-cycle zone on the right advances through every
// *equipped* Engram (copies > 0, regardless of current charge); a tap
// anywhere on the main body charges/preps one more stack (+1, wrapping
// back to 0 once at max copies — charges never refund for free, only Full
// Rest or an explicit refund does that); a long-press on the main body
// spends every currently-charged stack at once. For an Engram that rolls
// into a Method (handbook catalog's rollsIntoMethod), this only STAGES it
// — the charge count is handed to the globally-shared `onStageForRoller`
// slot, and the actual dice are rolled later when a Method roll popup
// activates that staged chip (see ApproachDie's engramStack). For an
// Engram that doesn't roll into a Method (heals, etc. — never enters a
// roller), the long-press resolves immediately and shows its effect text.
export function EngramBriefWidget({
  state,
  storageKey,
  onStageForRoller,
  noDiceMode = false,
}: {
  state: EngramManagerState;
  storageKey: string;
  /** Stages a roll-type Engram's charge count as the shared standby chip in every Method roll popup. Omitted on the Engram Manager's equip-screen preview, where there's no roller to stage into. */
  onStageForRoller?: (id: string, name: string, charges: number) => void;
  /** No Dice Mode (C2): the widget becomes a read-only reference carousel
   * (name, effect, LVL, copies) — Engrams are physical stacks now, so
   * there's nothing left in-app to build/spend/stage. Only the cycle
   * zone still works. */
  noDiceMode?: boolean;
}) {
  const [idx, setIdx] = useState(0);
  const [holdProgress, setHoldProgress] = useState(0); // 0–100
  const [flashIn, setFlashIn] = useState(false);
  const [popup, setPopup] = useState<ActivatePopup | null>(null);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdInterval = useRef<ReturnType<typeof setInterval> | null>(null);
  const isHolding = useRef(false);
  const holdFired = useRef(false);

  // Show every equipped Engram (copies > 0), regardless of current charge
  // count — a depleted Engram still needs to appear in the cycle, it just
  // can't be spent again until recharged by a Full Rest.
  const activeEntries = Object.entries(state.equipped)
    .filter(([, e]) => e.copies > 0)
    .map(([id, e]) => ({ id, ...e, name: engramCatalogById[id]?.name ?? id }));
  const activeCount = activeEntries.length;

  const safeIdx = activeCount > 0 ? idx % activeCount : 0;

  const next = () => setIdx(i => (activeCount > 0 ? (i + 1) % activeCount : 0));

  const entry = activeCount > 0 ? (activeEntries[safeIdx] ?? null) : null;
  const nameText = entry?.name.trim() || '—';
  // Gear-style countdown of uses actually remaining before a Rest (like
  // Gear's "×N" qty), not "currently charged / copies owned" — the old
  // "charges/copies" text (e.g. "0/4") never moved when a stack was spent,
  // since spending zeroes `charges` right back to the same number a fresh,
  // never-tapped Engram also shows at — it read as "nothing happened."
  const usesLeftText = entry ? `${entry.usesLeft}` : '0';
  const hasContent = !!entry;

  const cancelHold = () => {
    if (holdTimer.current) { clearTimeout(holdTimer.current); holdTimer.current = null; }
    if (holdInterval.current) { clearInterval(holdInterval.current); holdInterval.current = null; }
    isHolding.current = false;
    setHoldProgress(0);
  };

  const startHold = () => {
    if (!entry) return;
    isHolding.current = true;
    const start = Date.now();
    holdInterval.current = setInterval(() => {
      setHoldProgress(Math.min(((Date.now() - start) / STANDARD_LONG_PRESS_MS) * 100, 100));
    }, 30);
    holdTimer.current = setTimeout(() => {
      holdFired.current = true;
      cancelHold();
      activate();
    }, STANDARD_LONG_PRESS_MS);
  };

  const activate = () => {
    if (!entry || entry.charges <= 0) return;
    const def = engramCatalogById[entry.id];
    const spent = spendAllEngramCharges(storageKey, entry.id);
    if (spent <= 0) return;
    if (def?.rollsIntoMethod) {
      onStageForRoller?.(entry.id, entry.name, spent);
      setPopup({ kind: "staged", name: entry.name, charges: spent });
    } else {
      setPopup({ kind: "effect", name: entry.name, text: def?.effect ?? "" });
    }
  };

  // border/shadow driven by hold progress — same accent as Gear's widget,
  // so the two queues read as a matched pair.
  const holdGlow = holdProgress / 100;
  const accentR = 15; const accentG = 246; const accentB = 255;
  const borderColor = holdProgress > 0
    ? `rgba(${accentR},${accentG},${accentB},${0.15 + 0.85 * holdGlow})`
    : 'rgba(255,255,255,0.1)';
  const boxShadow = holdProgress > 0
    ? `0 0 ${8 + 24 * holdGlow}px rgba(${accentR},${accentG},${accentB},${0.15 + 0.55 * holdGlow})`
    : flashIn
    ? '0 0 28px rgba(120,220,140,0.6)'
    : 'none';

  if (activeCount === 0) {
    return (
      <div
        style={{
          flex: "7 1 0",
          background: "rgba(8,13,23,0.92)",
          border: "1px solid rgba(255,255,255,0.07)",
          borderRadius: 8,
          padding: "8px 10px",
          display: "flex",
          flexDirection: "column",
          gap: 4,
          minWidth: 0,
          userSelect: "none",
          WebkitUserSelect: "none",
        }}
      >
        <span
          style={{
            fontSize: "0.8rem",
            letterSpacing: "0.16em",
            textTransform: "uppercase",
            color: "var(--muted, #9aa0a6)",
            textAlign: "center",
          }}
        >
          Engrams
        </span>
        <span
          style={{
            fontStyle: "italic",
            color: "rgba(248,250,252,0.25)",
            fontSize: "0.78rem",
            textAlign: "center",
          }}
        >
          no engrams
        </span>
      </div>
    );
  }

  // No Dice Mode (C2): Engrams are physical stacks now — the widget is a
  // read-only reference carousel (name, effect, LVL, copies owned/max),
  // not a charge tracker. No tap-to-build, no hold-to-spend, no "×N
  // charged / Play" states; only the cycle zone on the right still works.
  if (noDiceMode) {
    const def = entry ? engramCatalogById[entry.id] : null;
    return (
      <div
        style={{
          flex: '7 1 0',
          background: 'rgba(8,13,23,0.92)',
          border: '1px solid rgba(255,255,255,0.1)',
          borderRadius: 8,
          display: 'flex',
          flexDirection: 'row',
          minWidth: 0,
        }}
      >
        <div
          style={{
            flex: 1,
            padding: '8px 10px',
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            minWidth: 0,
          }}
        >
          <span
            style={{
              fontSize: '0.8rem',
              letterSpacing: '0.16em',
              textTransform: 'uppercase',
              color: 'var(--muted, #9aa0a6)',
              textAlign: 'center',
            }}
          >
            Engrams
          </span>
          <div
            style={{
              display: 'flex',
              alignItems: 'baseline',
              justifyContent: 'center',
              gap: 6,
              minWidth: 0,
              overflow: 'hidden',
            }}
          >
            <span
              style={{
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                fontSize: '0.88rem',
                fontWeight: 600,
                textAlign: 'center',
                color: 'rgba(255,255,255,0.95)',
              }}
            >
              {nameText}
            </span>
            {def != null && (
              <span style={{ fontSize: '0.72rem', color: 'rgba(248,250,252,0.55)', flexShrink: 0 }}>
                LVL {def.level}
              </span>
            )}
            {entry && (
              <span
                style={{
                  fontSize: '0.75rem',
                  color: 'var(--accent, #0ff6ff)',
                  fontVariantNumeric: 'tabular-nums',
                  flexShrink: 0,
                }}
              >
                ×{entry.copies}
              </span>
            )}
          </div>
          {def?.effect && (
            <span
              style={{
                fontSize: '0.68rem',
                color: 'rgba(248,250,252,0.55)',
                textAlign: 'center',
                overflow: 'hidden',
                display: '-webkit-box',
                WebkitLineClamp: 2,
                WebkitBoxOrient: 'vertical',
              }}
              title={def.effect}
            >
              {def.effect}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => next()}
          aria-label={`Next Engram (${safeIdx + 1} of ${activeCount})`}
          style={{
            flexShrink: 0,
            width: 34,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 2,
            background: 'rgba(255,255,255,0.03)',
            border: 'none',
            borderLeft: '1px solid rgba(255,255,255,0.1)',
            borderRadius: '0 7px 7px 0',
            color: 'rgba(255,255,255,0.55)',
            cursor: 'pointer',
            touchAction: 'manipulation',
            padding: 0,
          }}
        >
          <span style={{ fontSize: '1.05rem', lineHeight: 1 }} aria-hidden="true">›</span>
          <span style={{ fontSize: '0.62rem', fontVariantNumeric: 'tabular-nums', opacity: 0.8 }}>
            {safeIdx + 1}/{activeCount}
          </span>
        </button>
      </div>
    );
  }

  return (
    <div
      style={{
        flex: '7 1 0',
        background: 'rgba(8,13,23,0.92)',
        border: `1px solid ${borderColor}`,
        borderRadius: 8,
        display: 'flex',
        flexDirection: 'row',
        minWidth: 0,
        boxShadow,
        transition: holdProgress > 0 ? 'none' : 'background 0.3s, border-color 0.4s, box-shadow 0.4s',
      }}
    >
      <div
        style={{
          flex: 1,
          padding: '8px 10px',
          display: 'flex',
          flexDirection: 'column',
          gap: 4,
          minWidth: 0,
          userSelect: 'none',
          WebkitUserSelect: 'none',
          touchAction: 'none',
          cursor: entry ? 'pointer' : 'default',
        }}
        onPointerDown={e => {
          touchStart.current = { x: e.clientX, y: e.clientY };
          e.currentTarget.setPointerCapture(e.pointerId);
          // Lock page scroll for this gesture — an underlying scroll
          // fighting the same finger movement makes the long-press-to-
          // activate gesture here harder to land.
          lockScroll();
          // Long-press activates in both modes: Dice Mode stages the roll,
          // No Dice Mode plays immediately (same effect as the Play button).
          startHold();
        }}
        onPointerMove={e => {
          if (!touchStart.current || !isHolding.current) return;
          const dx = e.clientX - touchStart.current.x;
          const dy = e.clientY - touchStart.current.y;
          if (Math.abs(dx) > MOVE_CANCEL_PX || Math.abs(dy) > MOVE_CANCEL_PX) {
            cancelHold();
          }
        }}
        onPointerUp={e => {
          const start = touchStart.current;
          // Defensive guard: if a child element (e.g. the No Dice Mode Play
          // button) stopped propagation on pointerdown but this pointerup
          // still bubbles up, touchStart.current never got set for this
          // gesture — bail instead of falling through to the tap-charges branch.
          if (start === null) return;
          const fired = holdFired.current;
          cancelHold();
          holdFired.current = false;
          if (touchStart.current) unlockScroll();
          touchStart.current = null;
          if (fired) return;
          // Cycling now lives entirely in the dedicated zone on the right —
          // every release here that wasn't a long-press is a tap, and a tap
          // always charges/preps one more stack, wrapping back to 0 once at
          // max copies (a tap never spends anything, that's long-press's job).
          if (entry) {
            addEngramCharge(storageKey, entry.id);
            setFlashIn(true);
            setTimeout(() => setFlashIn(false), 300);
          }
        }}
        onPointerLeave={() => { cancelHold(); if (touchStart.current) unlockScroll(); touchStart.current = null; }}
        onPointerCancel={() => { cancelHold(); if (touchStart.current) unlockScroll(); touchStart.current = null; }}
        onContextMenu={e => e.preventDefault()}
      >
      <span
        style={{
          fontSize: '0.8rem',
          letterSpacing: '0.16em',
          textTransform: 'uppercase',
          color: 'var(--muted, #9aa0a6)',
          textAlign: 'center',
        }}
      >
        Engrams
      </span>
      <div
        style={{
          display: 'flex',
          alignItems: 'baseline',
          justifyContent: 'center',
          gap: 6,
          minWidth: 0,
          overflow: 'hidden',
        }}
      >
        <span
          style={{
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            fontSize: '0.88rem',
            fontWeight: 600,
            textAlign: 'center',
            color: hasContent ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.3)',
          }}
        >
          {nameText}
        </span>
        {hasContent && (
          <span
            style={{
              fontSize: '0.75rem',
              color: 'var(--accent, #0ff6ff)',
              fontVariantNumeric: 'tabular-nums',
              flexShrink: 0,
            }}
          >
            ×{usesLeftText}
          </span>
        )}
        {hasContent && entry && entry.charges > 0 && (
          <span
            style={{
              fontSize: '0.68rem',
              color: 'rgba(120,220,140,0.9)',
              flexShrink: 0,
              whiteSpace: 'nowrap',
            }}
          >
            ({entry.charges} charged)
          </span>
        )}
      </div>
      </div>
      {/* Dedicated cycle zone — a plain tap always just advances to the
          next equipped Engram, visually set apart from the charge/use body
          by a divider and dimmer background so it reads as its own control
          rather than part of the tap-to-charge gesture area. */}
      <button
        type="button"
        onClick={() => next()}
        aria-label={`Next Engram (${safeIdx + 1} of ${activeCount})`}
        style={{
          flexShrink: 0,
          width: 34,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 2,
          background: 'rgba(255,255,255,0.03)',
          border: 'none',
          borderLeft: '1px solid rgba(255,255,255,0.1)',
          borderRadius: '0 7px 7px 0',
          color: 'rgba(255,255,255,0.55)',
          cursor: 'pointer',
          touchAction: 'manipulation',
          padding: 0,
        }}
      >
        <span style={{ fontSize: '1.05rem', lineHeight: 1 }} aria-hidden="true">›</span>
        <span style={{ fontSize: '0.62rem', fontVariantNumeric: 'tabular-nums', opacity: 0.8 }}>
          {safeIdx + 1}/{activeCount}
        </span>
      </button>
      {popup && (
        <div
          role="button"
          tabIndex={0}
          aria-label="Close"
          onPointerDown={e => { e.stopPropagation(); setPopup(null); }}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 500,
            background: 'rgba(5,8,14,0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <div
            onPointerDown={e => e.stopPropagation()}
            style={{
              background: 'rgba(10,16,28,0.97)',
              border: '1px solid rgba(15,246,255,0.3)',
              borderRadius: 10,
              padding: '16px 20px',
              minWidth: 220,
              maxWidth: '80vw',
              boxShadow: '0 0 28px rgba(15,246,255,0.2)',
            }}
          >
            <div
              style={{
                fontSize: '0.7rem',
                letterSpacing: '0.1em',
                textTransform: 'uppercase',
                color: 'var(--accent, #0ff6ff)',
                marginBottom: 8,
              }}
            >
              Engrams Charged to Roll
            </div>
            <div
              style={{
                fontSize: '0.8rem',
                color: 'rgba(248,250,252,0.85)',
                marginBottom: popup.kind === "staged" ? 8 : 0,
              }}
            >
              {popup.name}
            </div>
            {popup.kind === "staged" ? (
              <div style={{ fontSize: '0.78rem', color: 'rgba(248,250,252,0.6)' }}>
                Staged × {popup.charges} — tap the standby chip in any Method's roll popup to roll it in.
              </div>
            ) : (
              <div style={{ fontSize: '0.78rem', color: 'rgba(248,250,252,0.6)', fontStyle: 'italic' }}>
                {popup.text}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
