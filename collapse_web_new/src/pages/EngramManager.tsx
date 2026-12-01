import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { computeDerived, withCollapseModifiers } from "../domain/chudStats";
import { loadState } from "../utils/chudPersistence";
import { engramCatalog } from "../data/handbook/engramCatalog";
import {
  readEngramState,
  setEngramCopies,
  type EngramManagerState,
} from "../utils/engramState";
import { EngramBriefWidget } from "../chud/components/EngramBriefWidget";
import { STANDARD_LONG_PRESS_MS } from "../utils/gestureConstants";
import { isNoDiceMode, subscribeNoDiceMode } from "../utils/noDiceMode";

// Player-facing Engram Manager: spell-slot style — equip copies of an
// Engram (capped by Capacity), one row per Engram, spread however many
// copies across however many different Engrams the player wants. Equipping
// a copy locks it straight into the HUD's Engram queue — there's no
// separate "select" step here; spending/recovering a charge day-to-day
// happens from the queue widget (swipe to cycle, tap to top up a charge,
// long-press to spend one), mirrored here at the top of the page as a live
// preview of that same queue.
// Matches Chud.tsx's real pre-save default (an unset character has no Core
// points yet) — falling back to DEFAULT_CORE's 3/2/2 here disagreed with
// what a brand-new HUD actually starts at.
const ZERO_CORE = { vigor: 0, inference: 0, personality: 0 };

export default function EngramManager({
  storageKey,
  chudStateStorageKey,
}: {
  storageKey: string;
  chudStateStorageKey: string;
}) {
  const [state, setState] = useState<EngramManagerState>(() => readEngramState(storageKey));
  const [noDiceMode, setNoDiceModeState] = useState(() => isNoDiceMode());
  useEffect(() => subscribeNoDiceMode(() => setNoDiceModeState(isNoDiceMode())), []);
  const [core, setCore] = useState(() => loadState(chudStateStorageKey)?.core ?? ZERO_CORE);
  const [collapseModifiers, setCollapseModifiers] = useState(() =>
    withCollapseModifiers(loadState(chudStateStorageKey)?.collapseModifiers)
  );
  // Prevents accidental add/remove taps once a player is happy with their
  // loadout. Tap to lock; long-press to unlock — same asymmetric gesture
  // the handbook UX elsewhere uses for "easy to engage, hard to undo by
  // accident" (e.g. Grit's spend vs. its Full Rest-only refund).
  const lockedStorageKey = `${storageKey}.locked`;
  const [locked, setLocked] = useState(() => {
    try { return window.localStorage.getItem(lockedStorageKey) === "1"; } catch { return false; }
  });
  const unlockHoldTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelUnlockHold = () => {
    if (unlockHoldTimer.current) { clearTimeout(unlockHoldTimer.current); unlockHoldTimer.current = null; }
  };
  const persistLocked = (next: boolean) => {
    setLocked(next);
    try { window.localStorage.setItem(lockedStorageKey, next ? "1" : "0"); } catch { /* ignore */ }
  };

  useEffect(() => {
    const handler = (e: StorageEvent) => {
      if (e.key === storageKey) setState(readEngramState(storageKey));
      if (e.key === chudStateStorageKey) {
        const saved = loadState(chudStateStorageKey);
        if (saved?.core) setCore(saved.core);
        if (saved?.collapseModifiers) setCollapseModifiers(withCollapseModifiers(saved.collapseModifiers));
      }
    };
    window.addEventListener("storage", handler);
    return () => window.removeEventListener("storage", handler);
  }, [storageKey, chudStateStorageKey]);

  const refresh = useCallback(() => setState(readEngramState(storageKey)), [storageKey]);

  const capacity = computeDerived(core, collapseModifiers).capacity;
  const capacityUsed = useMemo(
    () =>
      Object.entries(state.equipped).reduce((sum, [id, e]) => {
        const def = engramCatalog.find((entry) => entry.id === id);
        return sum + (def ? def.level * e.copies : 0);
      }, 0),
    [state.equipped]
  );
  const capacityRemaining = Math.max(0, capacity - capacityUsed);
  // Lowering Inference/Personality (via the AAG page) after Engrams are
  // already equipped can leave capacityUsed above the new, lower capacity —
  // the book only allows Engram edits at a Full Rest, so there's no way to
  // silently re-clamp this; surface it instead (B6).
  const isOverCapacity = capacityUsed > capacity;

  const changeCopies = useCallback(
    (id: string, level: number, delta: number) => {
      if (locked) return;
      const current = state.equipped[id]?.copies ?? 0;
      const next = current + delta;
      if (next < 0) return;
      if (delta > 0 && level * delta > capacityRemaining) return; // not enough Capacity left
      setEngramCopies(storageKey, id, next);
      refresh();
    },
    [state.equipped, capacityRemaining, storageKey, refresh, locked]
  );

  return (
    <div className="page engram-manager">
      <div className="engram-manager-header">
        <h2>Engrams</h2>
        <button
          type="button"
          className={`engram-lock-btn${locked ? " locked" : ""}`}
          aria-pressed={locked}
          title={locked ? "Long-press to unlock" : "Tap to lock (long-press to unlock once locked)"}
          onClick={() => { if (!locked) persistLocked(true); }}
          onPointerDown={() => {
            if (!locked) return;
            cancelUnlockHold();
            unlockHoldTimer.current = setTimeout(() => { persistLocked(false); }, STANDARD_LONG_PRESS_MS);
          }}
          onPointerUp={cancelUnlockHold}
          onPointerLeave={cancelUnlockHold}
          onPointerCancel={cancelUnlockHold}
        >
          {locked ? "🔒 Locked" : "🔓 Unlocked"}
        </button>
        <div className={`engram-capacity-readout${isOverCapacity ? " over-capacity" : ""}`}>
          Capacity: <strong>{capacityUsed}</strong> / {capacity}
        </div>
        {isOverCapacity && (
          <div className="engram-over-capacity-banner" role="alert">
            <span className="engram-over-capacity-icon">⚠</span>
            <div>
              <div className="engram-over-capacity-title">Over Capacity</div>
              <div className="engram-over-capacity-detail">
                Equipped Engrams exceed Capacity by {capacityUsed - capacity} — unequip copies to fix this. Engrams
                can only be changed at a Full Rest.
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="engram-manager-queue-preview">
        <EngramBriefWidget state={state} storageKey={storageKey} noDiceMode={noDiceMode} />
      </div>

      <div className="engram-catalog-list">
        {engramCatalog.map((def) => {
          const equipped = state.equipped[def.id];
          const copies = equipped?.copies ?? 0;
          const canAddCopy = def.level <= capacityRemaining;
          return (
            <div key={def.id} className="engram-row">
              <div className="engram-row-main">
                <div className="engram-row-title">
                  <span className="engram-name">{def.name}</span>
                  <span className="engram-level-badge">LVL {def.level}</span>
                </div>
                {def.effect && <div className="engram-effect">{def.effect}</div>}
                {def.note && <div className="engram-note muted">{def.note}</div>}
              </div>
              <div className="engram-row-controls">
                <div className="engram-copies-stepper" role="group" aria-label={`${def.name} copies owned`}>
                  <button type="button" onClick={() => changeCopies(def.id, def.level, -1)} disabled={locked || copies <= 0}>
                    −
                  </button>
                  <span className="engram-copies-count">{copies}</span>
                  <button type="button" onClick={() => changeCopies(def.id, def.level, 1)} disabled={locked || !canAddCopy}>
                    +
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

