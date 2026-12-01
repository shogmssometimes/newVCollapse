import { useCallback, useEffect, useMemo, useState } from "react";
import "./chud.css";
import type { ApproachStats, CollapseModifiers, CollapsePath, CoreStats, GearSlotEntry, SaveState } from "../types/chud";
import {
  DEFAULT_HP_COUNTER,
  DEFAULT_APPROACH,
  computeDerived,
  computeInventorySlots,
  computeGanbareCharges,
  computeMethodRating,
  withCollapseModifiers,
} from "../domain/chudStats";
import {
  isDieSides,
  rollApproachDice,
  spendOverloadDie,
  type DieSides,
} from "../domain/approachDice";
import type { ApproachDieRollResult } from "./components/ApproachDie";
import { clearAllPersistedRolls } from "../utils/approachRollPersistence";
import { clampApproachToCore, clampCore } from "../domain/coreApproachMap";
import { computeWardrobeBonuses } from "../domain/wardrobeBonus";
import { loadState, readGearData, readWardrobeData } from "../utils/chudPersistence";
import { wardrobeKey, deckBuilderKey } from "../utils/slotKeys";
import { adjustGlobalMeters, maxGritForCollapse, readGlobalMeters, resetApproachOverload, resetGanbareCharges, setVanillaBridgeSlot } from "../utils/chudVanillaBridge";
import { fullRestEngrams, readEngramState, refundEngramCharges, type EngramManagerState } from "../utils/engramState";
import { isNoDiceMode, subscribeNoDiceMode } from "../utils/noDiceMode";
import {
  getNotificationsStorageKey,
  listNotifications,
  pushNotification,
  queueHpZeroNotificationsIfNeeded,
  removeNotification,
  setNotificationsSlot,
  type PendingNotification,
} from "../domain/notifications";
import { CollapseOverlay } from "./panels/CollapseOverlay";
import { HPPanel } from "./panels/HPPanel";
import { GearPanel } from "./panels/GearPanel";
import { ApproachPanel } from "./components/ApproachPanel";

// ── Constants ─────────────────────────────────────────────────────────────────

// Each character slot gets its own isolated storage.
// The main app passes ?slot=N in the iframe src; defaults to 1 for backward compat.
const _chudSlot = (() => {
  if (typeof window === 'undefined') return 1;
  const n = parseInt(new URLSearchParams(window.location.search).get('slot') ?? '1', 10);
  return isNaN(n) || n < 1 || n > 3 ? 1 : n;
})();

const STORAGE_KEY = _chudSlot === 1 ? "chud.state.v1" : `chud.state.slot.${_chudSlot}`;
const GEAR_SLOTS_KEY = _chudSlot === 1 ? "gear.slots.v1" : `gear.slots.slot.${_chudSlot}`;
const WARDROBE_KEY = wardrobeKey(_chudSlot);
const DECK_BUILDER_KEY = deckBuilderKey(_chudSlot);

// Point the shared notifications queue and the vanilla-bridge (Set Rolls,
// CS Matrix Grit/Collapse) at this iframe's own slot — see B2 in
// slotKeys.ts for why these can't self-resolve a slot on their own.
setNotificationsSlot(_chudSlot);
setVanillaBridgeSlot(_chudSlot);
const DEFAULT_DAMAGE_DIE_SIZE: DieSides = 6;

// ── RepCard, StatCard, GearBriefWidget ─────────────────────────────────
// (extracted to ./components/*.tsx)


// ── Chud root ─────────────────────────────────────────────────────────────────

export default function Chud() {
  const saved = loadState(STORAGE_KEY);

  const [core, setCore] = useState<CoreStats>(clampCore(saved?.core ?? { vigor: 0, inference: 0, personality: 0 }));
  const [approach, setApproach] = useState<ApproachStats>(() => clampApproachToCore(saved?.approach ?? DEFAULT_APPROACH, clampCore(saved?.core ?? { vigor: 0, inference: 0, personality: 0 })));
  const [damageDieSize, setDamageDieSize] = useState<DieSides>(
    isDieSides(saved?.damageDieSize) ? saved.damageDieSize : DEFAULT_DAMAGE_DIE_SIZE
  );
  const [approachOverloadSpent, setApproachOverloadSpent] = useState<Partial<Record<keyof ApproachStats, number>>>(
    saved?.approachOverloadSpent ?? {}
  );
  const [approachWardrobeOverloadSpent, setApproachWardrobeOverloadSpent] = useState<
    Partial<Record<keyof ApproachStats, number>>
  >(saved?.approachWardrobeOverloadSpent ?? {});
  const [ganbareGlassBrokenAt, setGanbareGlassBrokenAt] = useState<number | null>(
    saved?.ganbareGlassBrokenAt ?? null
  );
  // Ganbare! Charges — the friend-assistance economy (distinct from the
  // per-Method die-restore control above). Owned by the AAG page
  // historically, but rendered here (to the right of HP) now, so this
  // reads/writes the same shared `ganbareSpent` field of SaveState.
  const [ganbareSpent, setGanbareSpent] = useState<number>(saved?.ganbareSpent ?? 0);
  const [hpCounter, setHpCounterRaw] = useState<number>(saved?.hpCounter ?? DEFAULT_HP_COUNTER);
  const [hasBeenDownedBefore, setHasBeenDownedBefore] = useState<boolean>(saved?.hasBeenDownedBefore ?? false);
  const [collapsePath, setCollapsePathState] = useState<CollapsePath | undefined>(saved?.collapsePath);
  const [gearEntries, setGearEntries] = useState<GearSlotEntry[] | null>(() =>
    typeof window !== "undefined" ? (readGearData(GEAR_SLOTS_KEY)?.entries ?? null) : null
  );
  const [gearSlotsUsed, setGearSlotsUsed] = useState<number>(() =>
    typeof window !== "undefined" ? (readGearData(GEAR_SLOTS_KEY)?.slotsUsed ?? 0) : 0
  );
  const [engramState, setEngramState] = useState<EngramManagerState>(() =>
    typeof window !== "undefined" ? readEngramState(DECK_BUILDER_KEY) : { equipped: {} }
  );
  // Staged here (not just inside EngramPanel/EngramBriefWidget state) so
  // every Method's roll popup shares this same staged slot as its standby
  // chip. Staging is NOT spending — spendAllEngramCharges already emptied
  // the Q locally the instant it was staged, so if a popup never activates
  // it, staging a *different* Engram next (or this component unmounting)
  // would otherwise strand those charges; onStageForRoller below refunds
  // whatever was staged-but-unconsumed before replacing it. Declared early
  // (not where it's used below) since the persistence effect further down
  // reads/depends on it.
  const [stagedEngram, setStagedEngram] = useState<{ id: string; name: string; charges: number } | null>(
    saved?.stagedEngram ?? null
  );
  const [wardrobeEntries, setWardrobeEntries] = useState(() =>
    typeof window !== "undefined" ? readWardrobeData(WARDROBE_KEY) : []
  );
  const { bonus: approachWardrobeBonus, items: approachWardrobeItems } = useMemo(
    () => computeWardrobeBonuses(wardrobeEntries),
    [wardrobeEntries]
  );

  const [shortRest, setShortRest] = useState<boolean>(saved?.shortRest ?? false);
  const [noDiceMode, setNoDiceModeState] = useState<boolean>(() => isNoDiceMode());
  useEffect(() => subscribeNoDiceMode(() => setNoDiceModeState(isNoDiceMode())), []);
  // Collapse Modifiers are owned/edited by the AAG page — this is a
  // read-only echo kept in sync via the storage listener below, same
  // pattern as `core`/`approach`, so every derived stat computed in this
  // component reflects the same permanent Collapse Table adjustments.
  const [collapseModifiers, setCollapseModifiers] = useState<CollapseModifiers>(() =>
    withCollapseModifiers(saved?.collapseModifiers)
  );

  const derived = computeDerived(core, collapseModifiers);
  const hpMax = derived.hp;
  const inventorySlots = computeInventorySlots(core, collapseModifiers);

  const [notifications, setNotifications] = useState<PendingNotification[]>(() =>
    typeof window !== "undefined" ? listNotifications() : []
  );

  // Clamp hp counter whenever hp max changes (e.g., vigor changes)
  useEffect(() => {
    setHpCounterRaw((v) => Math.min(Math.max(v, 0), hpMax));
  }, [hpMax]);

  // Cross-realm notification sync (another window/iframe pushed or resolved one).
  useEffect(() => {
    const handler = (e: StorageEvent) => {
      if (e.key !== getNotificationsStorageKey()) return;
      setNotifications(listNotifications());
    };
    window.addEventListener("storage", handler);
    return () => window.removeEventListener("storage", handler);
  }, []);

  const rollApproachDie = useCallback((_field: keyof ApproachStats, count: number): ApproachDieRollResult => {
    return rollApproachDice(count);
  }, []);

  // Overload spends from two independent pools: the base (Core-distributed)
  // Method pool, and each Method's own Wardrobe-bonus pool — Wardrobe dice
  // are always rolled alongside the base pool, but doubling one spends its
  // own charge from its own pool (capped at that Method's current Wardrobe
  // bonus), the same way doubling a base die spends from the base pool
  // (capped at the base rating). Neither pool restores until Full Rest (or
  // a received Ganbare!, base pool only).
  //
  // Takes the full count of doubled dice (split by source) to spend at
  // once (resolved together), rather than being called once per die:
  // reading approachOverloadSpent[field] from the outer closure and calling
  // this N times in the same tick would read the *same* stale "spent" value
  // on every call (React doesn't re-render mid-batch), so N calls only ever
  // advanced the pool by 1 instead of N. Reading prev[field] from inside
  // the setState updater itself (always fresh, even across repeated
  // synchronous updates) fixes that.
  const overloadApproachDie = useCallback((field: keyof ApproachStats, baseCount: number, wardrobeCount: number): boolean => {
    const baseRating = computeMethodRating(approach[field], field, collapseModifiers);
    const wardrobeBonus = approachWardrobeBonus[field] ?? 0;
    let fullySpent = true;
    if (baseCount > 0) {
      setApproachOverloadSpent((prev) => {
        let spent = prev[field] ?? 0;
        for (let i = 0; i < baseCount; i++) {
          const next = spendOverloadDie(baseRating, spent);
          if (next === spent) { fullySpent = false; break; } // pool already exhausted
          spent = next;
        }
        if (spent === (prev[field] ?? 0)) return prev;
        return { ...prev, [field]: spent };
      });
    }
    if (wardrobeCount > 0) {
      setApproachWardrobeOverloadSpent((prev) => {
        let spent = prev[field] ?? 0;
        for (let i = 0; i < wardrobeCount; i++) {
          const next = spendOverloadDie(wardrobeBonus, spent);
          if (next === spent) { fullySpent = false; break; } // pool already exhausted
          spent = next;
        }
        if (spent === (prev[field] ?? 0)) return prev;
        return { ...prev, [field]: spent };
      });
    }
    return fullySpent;
  }, [approach, approachWardrobeBonus, collapseModifiers]);

  // No Dice Mode: tapping an available pip spends it directly via the
  // same overloadApproachDie path a dice-mode Overload gesture uses.
  // Tapping an already-spent pip does nothing — by design, only Full Rest
  // (resetApproachOverload) or a friend's Ganbare! (receiveGanbare) return
  // an Overloaded die in No Dice Mode. A tap-to-restore here would let a
  // player silently undo an Overload with no record/cost at all, unlike
  // Dice Mode's Grit "Ignore Overload" (which still spends Grit).
  const toggleOverloadApproachPip = useCallback(
    (field: keyof ApproachStats, origin: "base" | "wardrobe", wasSpent: boolean): void => {
      if (wasSpent) return;
      overloadApproachDie(field, origin === "base" ? 1 : 0, origin === "wardrobe" ? 1 : 0);
    },
    [overloadApproachDie]
  );


  // "Receive Ganbare!" — a friend spends one of *their* Ganbare! Charges to
  // return one of your Overloaded dice to its Method pool (handbook: "or
  // until a friend gives you Ganbare! for it"). This doesn't touch this
  // character's own Ganbare! Charges (ganbareSpent) — that pool is only for
  // *giving* Ganbare! to someone else. Restores at most 1 die, capped so
  // the pool never exceeds its base rating. Prefers the base (Core-
  // distributed) pool first, same as before, but falls back to restoring a
  // Wardrobe die if the base pool has nothing spent — Wardrobe dice are
  // spent the same way base dice are, so they should be restorable the
  // same way too.
  const receiveGanbare = useCallback((field: keyof ApproachStats): void => {
    const baseSpent = approachOverloadSpent[field] ?? 0;
    if (baseSpent > 0) {
      setApproachOverloadSpent((prev) => ({ ...prev, [field]: (prev[field] ?? 0) - 1 }));
    } else {
      const wardrobeSpent = approachWardrobeOverloadSpent[field] ?? 0;
      if (wardrobeSpent > 0) {
        setApproachWardrobeOverloadSpent((prev) => ({ ...prev, [field]: (prev[field] ?? 0) - 1 }));
      }
    }
    // Shatter the glass cover regardless of whether there was anything to
    // restore — 8 taps breaks it either way, matching a real glass cover.
    setGanbareGlassBrokenAt(Date.now());
  }, [approachOverloadSpent, approachWardrobeOverloadSpent]);

  const ganbareMax = computeGanbareCharges(core, collapseModifiers);
  const ganbareRemaining = Math.max(0, ganbareMax - ganbareSpent);
  // Giving Ganbare! is a Free Action: spend 1 Charge, no roll (see the
  // handbook's Ganbare! section). Clamped so a lowered Personality
  // (fewer max Charges) can't leave ganbareSpent above the new max.
  const spendGanbareCharge = useCallback(() => {
    setGanbareSpent((prev) => Math.min(ganbareMax, prev + 1));
  }, [ganbareMax]);

  // Persist to localStorage. Merge with whatever is currently saved so
  // fields owned by the AAG/MGR pages (wt, secondary) aren't clobbered.
  // `approach` itself (the distributed ratings) is owned by the
  // AAG page too — this is only ever an echo of the synced value, never a
  // write from here — but damageDieSize/approachOverloadSpent are owned
  // here now that the Approach dice live in the HUD.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      const prev = raw ? JSON.parse(raw) : {};
      // Strip legacy fields no longer part of SaveState (ap, draw,
      // approachDieSize — Method dice are always d10 now) so they don't
      // keep getting echoed back into storage forever via the spread.
      delete (prev as Record<string, unknown>).ap;
      delete (prev as Record<string, unknown>).draw;
      delete (prev as Record<string, unknown>).approachDieSize;
      const state: SaveState = {
        ...prev,
        core,
        hpCounter,
        approach,
        damageDieSize,
        approachOverloadSpent,
        approachWardrobeOverloadSpent,
        ganbareGlassBrokenAt,
        ganbareSpent,
        inventorySlots,
        secondary: prev.secondary,
        shortRest,
        hasBeenDownedBefore,
        collapsePath,
        stagedEngram,
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // storage unavailable — ignore
    }
  }, [core, hpCounter, approach, damageDieSize, approachOverloadSpent, approachWardrobeOverloadSpent, ganbareGlassBrokenAt, ganbareSpent, inventorySlots, shortRest, hasBeenDownedBefore, collapsePath, stagedEngram]);

  // Cross-tab sync
  useEffect(() => {
    const handler = (e: StorageEvent) => {
      if (e.key !== STORAGE_KEY || !e.newValue) return;
      try {
        const s = JSON.parse(e.newValue) as Partial<SaveState>;
        if (s.core) setCore(clampCore(s.core));
        if (s.approach) setApproach(clampApproachToCore(s.approach, clampCore(s.core ?? core)));
        if (isDieSides(s.damageDieSize)) setDamageDieSize(s.damageDieSize);
        if (s.approachOverloadSpent) setApproachOverloadSpent(s.approachOverloadSpent);
        if (s.approachWardrobeOverloadSpent) setApproachWardrobeOverloadSpent(s.approachWardrobeOverloadSpent);
        if ("ganbareGlassBrokenAt" in s) setGanbareGlassBrokenAt(s.ganbareGlassBrokenAt ?? null);
        if (typeof s.ganbareSpent === "number") setGanbareSpent(Math.max(0, s.ganbareSpent));
        if (typeof s.hpCounter === "number") setHpCounterRaw(s.hpCounter);
        if (typeof s.shortRest === "boolean") setShortRest(s.shortRest);
        if (typeof s.hasBeenDownedBefore === "boolean") setHasBeenDownedBefore(s.hasBeenDownedBefore);
        if (s.collapsePath) setCollapsePathState(s.collapsePath);
        if (s.collapseModifiers) setCollapseModifiers(withCollapseModifiers(s.collapseModifiers));
        if ("stagedEngram" in s) setStagedEngram(s.stagedEngram ?? null);
      } catch {
        // malformed storage — ignore
      }
    };
    window.addEventListener("storage", handler);
    return () => window.removeEventListener("storage", handler);
  }, []);

  useEffect(() => {
    const gearHandler = (e: StorageEvent) => {
      if (e.key !== GEAR_SLOTS_KEY) return;
      const data = readGearData(GEAR_SLOTS_KEY);
      setGearEntries(data?.entries ?? null);
      setGearSlotsUsed(data?.slotsUsed ?? 0);
    };
    window.addEventListener("storage", gearHandler);
    return () => window.removeEventListener("storage", gearHandler);
  }, []);

  useEffect(() => {
    const engramHandler = (e: StorageEvent) => {
      if (e.key !== DECK_BUILDER_KEY) return;
      setEngramState(readEngramState(DECK_BUILDER_KEY));
    };
    window.addEventListener("storage", engramHandler);
    return () => window.removeEventListener("storage", engramHandler);
  }, []);

  // Method roll popup's Engram standby chip (handbook p25: one Engram
  // Stack per action). The HUD's Engram Q long-press (EngramBriefWidget's
  // onStageForRoller) stages a single Engram id/name/charge-count here —
  // state declared above alongside engramState; see that comment.
  const onStageForRoller = useCallback((id: string, name: string, charges: number) => {
    setStagedEngram((prev) => {
      if (prev && prev.id !== id) refundEngramCharges(DECK_BUILDER_KEY, prev.id, prev.charges);
      return { id, name, charges };
    });
  }, []);
  const onConsumeStagedEngram = useCallback(() => setStagedEngram(null), []);
  const onRefundEngram = useCallback(
    (engramId: string, amount: number) => refundEngramCharges(DECK_BUILDER_KEY, engramId, amount),
    []
  );

  useEffect(() => {
    const wardrobeHandler = (e: StorageEvent) => {
      if (e.key !== WARDROBE_KEY) return;
      setWardrobeEntries(readWardrobeData(WARDROBE_KEY));
    };
    window.addEventListener("storage", wardrobeHandler);
    return () => window.removeEventListener("storage", wardrobeHandler);
  }, []);

  const hpZeroNotification = notifications.find((n) => n.kind === "hp-zero") ?? null;
  const collapseLocked = hpZeroNotification != null;

  // Applies an HP delta (clamped to [0, hpMax]) and, in the same synchronous
  // step, checks for the >0 -> <=0 transition and queues the "hp-zero"/
  // "choose-path" notifications if needed. Doing this here — right where the
  // delta is known — rather than in a React effect watching `hpCounter`
  // means it fires correctly no matter which surface changed HP (the HUD's
  // own HP card, or a Rest/Dig Deep notification accepted right here too).
  const applyHpDelta = useCallback(
    (delta: number) => {
      const prevHp = hpCounter;
      const nextHp = Math.min(Math.max(prevHp + delta, 0), hpMax);
      const { collapse } = readGlobalMeters();
      if (queueHpZeroNotificationsIfNeeded(prevHp, nextHp, hasBeenDownedBefore, collapse + 1 >= collapseModifiers.collapseLimit)) {
        setHasBeenDownedBefore(true);
      }
      setHpCounterRaw(nextHp);
      setNotifications(listNotifications());
    },
    [hpCounter, hpMax, hasBeenDownedBefore, collapseModifiers.collapseLimit]
  );

  const resolveNotification = useCallback(
    (id: string, accept: boolean) => {
      const n = notifications.find((item) => item.id === id);
      if (!n) return;
      if (accept) {
        if (n.effect.hp) applyHpDelta(n.effect.hp);
        // Resolved live, against HP/Grit/Collapse right now — not a delta
        // baked in when the notification was first queued, which could go
        // stale if another notification (e.g. Dig Deep then Full Rest)
        // changed HP/Grit/Collapse while this one still sat pending.
        if (n.effect.setHpToMax) applyHpDelta(hpMax - hpCounter);
        // Revive sets HP to exactly 1 regardless of what HP currently is
        // (e.g. a Full Rest accepted first while this hp-zero sat pending
        // would otherwise leave HP at/near max instead of 1).
        if (n.effect.reviveHp1) applyHpDelta(1 - hpCounter);
        if (n.effect.gritGainRaw != null || n.effect.gritSetRaw != null) {
          const { grit: currentGrit, collapse: currentCollapse } = readGlobalMeters();
          const maxGrit = maxGritForCollapse(currentCollapse);
          const target =
            n.effect.gritSetRaw != null
              ? Math.min(maxGrit, n.effect.gritSetRaw)
              : Math.min(maxGrit, currentGrit + (n.effect.gritGainRaw ?? 0));
          adjustGlobalMeters({ grit: target - currentGrit });
        }
        if (n.effect.grit != null || n.effect.collapse != null) {
          adjustGlobalMeters({ grit: n.effect.grit, collapse: n.effect.collapse });
        }
        if (n.effect.restoreOverload) {
          // Full Rest restores spent Overload dice AND refills Ganbare!
          // Charges (handbook v12 p42: "A Full Rest restores all of
          // them.") — only Full Rest does the latter; spending/receiving
          // Ganbare! during play never touches Overload.
          resetApproachOverload(STORAGE_KEY);
          resetGanbareCharges(STORAGE_KEY);
          // Any roll still sitting unresolved in a Method's popup no
          // longer makes sense once Overload is reset out from under it
          // (and an Engram it used is about to be refilled below) — drop
          // it instead of letting it be reopened/Confirmed for a result
          // that was already paid for twice.
          clearAllPersistedRolls();
          setStagedEngram(null);
        }
        if (n.effect.fullEngramRestore) fullRestEngrams(DECK_BUILDER_KEY);
        // A Narrative Death (Collapse already maxed) has no Collapse Table
        // left to roll on — only queue it for the ordinary revive case.
        if (n.kind === "hp-zero" && !n.effect.narrativeDeath) {
          const pathLabel = collapsePath ? `${collapsePath[0].toUpperCase()}${collapsePath.slice(1)}` : null;
          pushNotification(
            "collapse-table",
            "Roll on Collapse Table",
            pathLabel
              ? `Roll on the "${pathLabel}" Collapse Table in the handbook.`
              : "Roll on the Collapse Table in the handbook.",
            {}
          );
        }
        // Full Rest's setHpToMax above already restored HP to full, so a
        // still-pending "hp-zero" (the "You Have Collapsed" overlay) has
        // nothing left for the player to accept/cancel — without this it
        // stayed on screen showing full HP underneath it until the page
        // reloaded. Dropped silently (no revive/Collapse-Table side
        // effects) since Full Rest's own effects already covered recovery.
        if (n.kind === "full-rest") {
          const pendingHpZero = notifications.find((item) => item.kind === "hp-zero");
          if (pendingHpZero) removeNotification(pendingHpZero.id);
        }
      } else if (n.kind === "hp-zero") {
        // Cancelling "You Have Collapsed" means this drop to 0 HP is being
        // discarded as accidental/undone. A "choose-path" notification only
        // ever gets queued alongside hp-zero the very first time HP hits 0
        // (see queueHpZeroNotificationsIfNeeded) — if one is still pending
        // here, this cancel is undoing that very first down, so drop the
        // dangling choice too and un-flip `hasBeenDownedBefore` so the real
        // first down still offers it.
        const pendingChoosePath = notifications.find((item) => item.kind === "choose-path");
        if (pendingChoosePath) {
          removeNotification(pendingChoosePath.id);
          setHasBeenDownedBefore(false);
        }
      }
      removeNotification(id);
      setNotifications(listNotifications());
    },
    [notifications, applyHpDelta, collapsePath, hpMax, hpCounter]
  );

  return (
    <div className="app">
      <div className="layout">
        <section
          className={`panel derived-panel-wrapper${collapseLocked ? " collapse-locked" : ""}`}
        >
          <CollapseOverlay
            notification={hpZeroNotification}
            onAccept={(id) => resolveNotification(id, true)}
            onCancel={(id) => resolveNotification(id, false)}
          />

          <HPPanel
            hpCounter={hpCounter}
            hpMax={hpMax}
            hpMaxModifier={collapseModifiers.maxHp}
            collapseLocked={collapseLocked}
            onHpIncr={() => applyHpDelta(1)}
            onHpDecr={() => applyHpDelta(-1)}
            onHpSet={(next) => applyHpDelta(next - hpCounter)}
            ganbareRemaining={ganbareRemaining}
            ganbareMax={ganbareMax}
            ganbareMaxModifier={collapseModifiers.ganbareCharges}
            onSpendGanbare={spendGanbareCharge}
            gearEntries={gearEntries}
            gearSlotsUsed={gearSlotsUsed}
            gearSlotsKey={GEAR_SLOTS_KEY}
            inventorySlots={inventorySlots}
            engramState={engramState}
            engramStorageKey={DECK_BUILDER_KEY}
            onStageForRoller={onStageForRoller}
            noDiceMode={noDiceMode}
            methods={
              <ApproachPanel
                core={core}
                approach={approach}
                damageDieSize={damageDieSize}
                onRollApproachDie={rollApproachDie}
                approachOverloadSpent={approachOverloadSpent}
                approachWardrobeOverloadSpent={approachWardrobeOverloadSpent}
                onOverloadApproachDie={overloadApproachDie}
                onReceiveGanbare={receiveGanbare}
                approachWardrobeBonus={approachWardrobeBonus}
                approachWardrobeItems={approachWardrobeItems}
                stagedEngram={stagedEngram}
                onConsumeStagedEngram={onConsumeStagedEngram}
                onRefundEngram={onRefundEngram}
                collapseModifiers={collapseModifiers}
                noDiceMode={noDiceMode}
                onToggleOverloadPip={toggleOverloadApproachPip}
              />
            }
          />
        </section>
      </div>
    </div>
  );
}