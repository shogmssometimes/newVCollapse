// Each character slot gets its own isolated storage (B2). meter-bridge.js
// runs in the same iframe window as the React Chud.tsx bundle, which reads
// this exact ?slot=N URL param (passed by the outer app's iframe src), so
// self-resolving it here the same way keeps both halves of the HUD reading
// and writing the same slot's data. Defaults to 1 for backward compat.
const _mbSlot = (() => {
  try {
    const n = parseInt(new URLSearchParams(window.location.search).get('slot') ?? '1', 10)
    return Number.isNaN(n) || n < 1 || n > 3 ? 1 : n
  } catch { return 1 }
})()
const _slotKey = (legacyKey, strippedBase) => (_mbSlot === 1 ? legacyKey : `${strippedBase}.slot.${_mbSlot}`)
const STORAGE_KEY = _slotKey('csmatrix.graph', 'csmatrix.graph')
const NOTIFICATIONS_KEY = _slotKey('chud.notifications.v1', 'chud.notifications')
const WALLET_KEY = _slotKey('chud.wallet', 'chud.wallet')
const STATUS_ROLLS_KEY = _slotKey('chud.statusRolls', 'chud.statusRolls')
const UI_KEY = _slotKey('chud.ui.v1', 'chud.ui')
const CHUD_STATE_KEY = _slotKey('chud.state.v1', 'chud.state')
const WARDROBE_STORAGE_KEY = _slotKey('wardrobe.v1', 'wardrobe')
const STATUS_ROLL_MAX = 50
const STATUS_ROLL_MAX_ROWS = 10
// No Dice Mode (per-device, not per-slot — src/utils/noDiceMode.ts is the
// TS mirror of this same key/flag): when on, the app never rolls — it's
// just the character sheet. Read fresh each time rather than cached, since
// it can be flipped from Profile.tsx in another tab at any moment. Default
// is ON: a key that's never been set (every fresh tester) means No Dice
// Mode, not Dice Mode — only an explicit "0" turns it off. Must match
// noDiceMode.ts's default exactly, or a fresh device shows the No Dice
// Mode HUD while this file's widgets (Grit/Collapse bar, Set Rolls) still
// behave as Dice Mode underneath.
const NO_DICE_MODE_KEY = 'collapse.noDiceMode'
function isNoDiceMode() {
  try {
    const raw = localStorage.getItem(NO_DICE_MODE_KEY)
    return raw === null || raw === '1'
  } catch { return true }
}
const STATUS_ROLL_DEFAULT_ROWS = 2
// Handbook's Status Effects table (Phase "Environmental Effects In
// Action"), 27 entries — see /tmp/v10.txt around line 2195 for the source
// table. This replaces an older, pre-handbook list that used retired
// terminology (AP, Mod Engrams, Overdrive) and included statuses that
// don't exist in the handbook (Inspired, Overclocked, Exhausted,
// Pressured). Hacked/Desynced were later removed (never-implemented
// mechanics) and Hidden/Reckless added; Shielded's effect text was
// rewritten to the Set-based rules fix (replaces the old flat xd4
// absorb).
const STATUS_EFFECTS_CATALOG = [
  { name: 'Slowed', effect: 'Any movement costs an Action instead' },
  { name: 'Bound', effect: 'Cannot take movement actions' },
  { name: 'Stunned', effect: 'Can not use Gear' },
  { name: 'Distracted', effect: 'Must use all Actions (Free Actions Included) during your Turn, no holding Actions.' },
  { name: 'Taunted', effect: 'Must target Taunter with Combat Action or lose Combat Action' },
  { name: 'Marked', effect: 'Cannot be Hidden' },
  { name: 'Exposed', effect: 'WT reduced by 1' },
  { name: 'Nullified', effect: 'Cannot use Engrams' },
  { name: 'Overheated', effect: 'Cannot use Grit' },
  { name: 'Irradiated', effect: 'Lose 1 Grit' },
  { name: 'Afflicted (Poison, Burn, Suffocation etc)', effect: 'At the bottom of your turn, roll a die, on evens reduce WT by 1, on odds, nothing happens.' },
  { name: 'Frightened', effect: 'Must remain in an adjacent zone to fear source' },
  { name: 'Crushed', effect: "Roll 1d6, on 1-2, lose your Movement Action, 3-4 lose your Non Movement Action, 5-6 can't use Gear" },
  { name: 'Confused', effect: 'Roll twice, take lower' },
  { name: 'Discombobulated', effect: 'Roll 1d4, on 1, Combat Actions hit a random target' },
  { name: 'Focused', effect: 'On rolls, roll twice, take higher' },
  { name: 'Shielded', effect: "Attacks against you hit the Set first. No Wounds are produced. Subtract the attacker's whole Total from the Set. If the Set holds, the attack does nothing except reduce the Set. If the Total is higher, the Shield breaks, and the leftover becomes the attack's Total against your defense roll." },
  { name: 'Fortified', effect: 'WT increased by 1' },
  { name: 'Hastened', effect: 'Gain an extra Movement Action each round this remains active' },
  { name: 'Energized', effect: 'Gain +1 Non Movement Action' },
  { name: 'Bleeding', effect: 'Lose 1HP at the bottom of your turn' },
  { name: 'Charmed', effect: 'Treat source as friendly' },
  { name: 'Demoralized', effect: 'Cannot Ganbare or receive Ganbare' },
  { name: 'Rattled', effect: 'Cannot use Overload' },
  { name: 'Downed', effect: 'Out of the fight, must be revived' },
  { name: 'Hidden', effect: '+1d6 to Finesse, Logic and Show rolls. Found by a Perception check that meets or beats your Set; if found, lose Hidden and become Exposed.' },
  { name: 'Reckless', effect: '+1d6 to Force, Guts and Tell rolls. Stopped by a Method roll (Roleplay Action) that meets or beats your Set; if stopped, lose Reckless and become Exposed.' },
]
function readUI() {
  try { const r = localStorage.getItem(UI_KEY); return r ? JSON.parse(r) : {} } catch { return {} }
}
function writeUIKey(key, val) {
  try { localStorage.setItem(UI_KEY, JSON.stringify({ ...readUI(), [key]: val })) } catch {}
}
const MAX_VALUE = 6
// Set once buildBrokenScreenOverlay mounts (see initMeters); lets
// writeMeters() nudge it directly for same-window updates.
let brokenScreenRef = null

const clamp = (n) => Math.max(0, Math.min(MAX_VALUE, n))

// Where the Grit/Collapse bar's skull marker sits (1-6) — Narrative Death
// triggers when Collapse reaches this value instead of the bar's hardcoded
// max (Chud.tsx/chudVanillaBridge.ts's CollapseModifiers.collapseLimit is
// the React-side mirror of this same chud.state.v1 field; set in the AAG
// Collapse Modifiers section). Defaults to MAX_VALUE (the end of the bar)
// when unset/invalid, matching the old always-6 behavior.
function readCollapseLimit() {
  try {
    const raw = localStorage.getItem(CHUD_STATE_KEY)
    if (!raw) return MAX_VALUE
    const parsed = JSON.parse(raw)
    const n = parsed?.collapseModifiers?.collapseLimit
    return typeof n === 'number' && n >= 1 && n <= MAX_VALUE ? Math.round(n) : MAX_VALUE
  } catch { return MAX_VALUE }
}

function readGraphState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    return JSON.parse(raw)
  } catch (err) {
    console.warn('chud-meters: failed to read graph state', err)
    return null
  }
}

function readMeters() {
  const graph = readGraphState()
  const meta = graph?.meta?.globalMeters
  if (meta) {
    return {
      collapse: clamp(meta.collapse ?? 0),
      grit: clamp(meta.grit ?? 0),
    }
  }
  // fallback to sample values used by CS Matrix when empty
  return { collapse: 0, grit: 0 }
}

function writeMeters(nextMeters) {
  let json = null
  try {
    const graph = readGraphState() || { nodes: [], edges: [], meta: {} }
    graph.meta = graph.meta || {}
    graph.meta.globalMeters = { ...(graph.meta.globalMeters || {}), ...nextMeters }
    json = JSON.stringify(graph)
    localStorage.setItem(STORAGE_KEY, json)
  } catch (err) {
    console.warn('chud-meters: failed to persist meters', err)
  }
  // Same-window writes don't trigger a 'storage' event, so nudge the
  // broken-screen overlay directly (cross-window copies still pick this up
  // via the real storage event handled in initMeters).
  brokenScreenRef?.update()
  // Also dispatch a synthetic 'storage' event (same pattern used for the
  // notifications queue below) so the React Grit Menu — which only
  // refreshes its local Grit snapshot on 'storage' — picks up a bar tap
  // immediately instead of showing a stale value until the roll popup is
  // reopened. Real cross-tab storage events never fire for same-window
  // writes, so without this the Grit Menu drifts out of sync with the bar
  // whenever both are visible in the same tab (e.g. the bar behind the
  // popup's backdrop).
  if (json !== null) {
    window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEY, newValue: json, storageArea: localStorage }))
  }
}

// ── Shared notifications queue (mirrors src/domain/notifications.ts) ──────
// meter-bridge.js is a plain-JS script sharing the same localStorage + the
// same window as the React CHUD app, so it pushes onto the exact same
// "chud.notifications.v1" record and dispatches a synthetic 'storage' event
// (same-window writes don't trigger a real one) so Chud.tsx's existing
// notifications listener picks it up immediately.
function readNotifications() {
  try {
    const raw = localStorage.getItem(NOTIFICATIONS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed.items) ? parsed.items : []
  } catch {
    return []
  }
}
function writeNotifications(items) {
  try {
    const json = JSON.stringify({ items })
    localStorage.setItem(NOTIFICATIONS_KEY, json)
    window.dispatchEvent(new StorageEvent('storage', { key: NOTIFICATIONS_KEY, newValue: json }))
  } catch (err) {
    console.warn('chud-meters: failed to persist notification', err)
  }
}
function hasPendingNotification(kind) {
  return readNotifications().some((n) => n.kind === kind)
}
function pushNotification(kind, label, detail, effect, options) {
  const items = readNotifications()
  if (items.some((n) => n.kind === kind)) return null
  const item = {
    id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    kind,
    label,
    detail,
    effect,
    createdAt: Date.now(),
    ...(options && options.choices ? { choices: options.choices } : {}),
    ...(options && options.roll ? { roll: options.roll } : {}),
  }
  writeNotifications([item, ...items])
  return item
}

function createStyles() {
  const style = document.createElement('style')
  style.textContent = `
    .chud-wallet { display: flex; flex-direction: column; gap: 10px; padding-bottom: 10px; margin-bottom: 4px; border-bottom: 1px solid rgba(255,255,255,0.08); }
    .chud-meter-row { position: relative; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; border-radius: 12px; overflow: hidden; background: linear-gradient(120deg, rgba(255,255,255,0.05), rgba(255,255,255,0.02)); border: 1px solid rgba(255,255,255,0.08); cursor: pointer; }
    .chud-meter-row::after { content: ''; position: absolute; inset: 0; pointer-events: none; box-shadow: inset 0 0 0 1px rgba(255,255,255,0.02); }
    .chud-meter-fill { position: absolute; inset: 0; width: 0%; background: var(--meter-accent, rgba(99,255,177,0.18)); opacity: 0.4; transition: width 180ms ease, opacity 120ms ease; }
    .chud-meter-label { position: relative; font-weight: 700; color: #f5fbff; }
    .chud-meter-value { position: relative; font-weight: 800; color: #f5fbff; font-size: 18px; letter-spacing: 0.08em; }
    .chud-meter-row:active .chud-meter-fill { opacity: 0.6; }

    /* ── Grit / Collapse combined meter ─────────────────────────────── */
    .gcm { border-radius: 12px; overflow: hidden; border: 1px solid rgba(255,255,255,0.08); background: linear-gradient(120deg, rgba(255,255,255,0.05), rgba(255,255,255,0.02)); }
    .gcm-header { display: flex; justify-content: space-between; align-items: center; padding: 10px 12px 6px; }
    .gcm-label { display: flex; align-items: center; gap: 6px; }
    .gcm-name { font-weight: 700; font-size: 13px; color: #f5fbff; letter-spacing: 0.04em; }
    .gcm-val { font-weight: 800; font-size: 18px; letter-spacing: 0.08em; font-variant-numeric: tabular-nums; }
    .gcm-val-grit { color: #f2d06b; }
    .gcm-val-collapse { color: #ff6b9a; }
    .gcm-track { position: relative; height: 28px; margin: 0 12px 12px; border-radius: 8px; background: rgba(6,10,18,0.7); overflow: hidden; box-shadow: inset 0 0 0 1px rgba(255,255,255,0.06); cursor: pointer; }
    .gcm-fill-grit { position: absolute; top: 0; left: 0; height: 100%; background: linear-gradient(90deg, #a07a10, #f2d06b); border-radius: 8px 0 0 8px; transition: width 180ms ease, opacity 180ms ease, box-shadow 300ms ease; box-shadow: 2px 0 12px rgba(242,208,107,0.3); }
    .gcm-fill-collapse { position: absolute; top: 0; right: 0; height: 100%; background: linear-gradient(270deg, #9b1b4a, #ff6b9a); border-radius: 0 8px 8px 0; transition: width 180ms ease, box-shadow 300ms ease; box-shadow: -2px 0 12px rgba(255,107,154,0.3); }
    .gcm-skull { position: absolute; top: 50%; z-index: 2; transform: translate(-50%, -50%); font-size: 13px; line-height: 1; pointer-events: none; filter: drop-shadow(0 1px 2px rgba(0,0,0,0.85)); }
    .gcm-tap { position: absolute; top: 0; height: 100%; width: 50%; z-index: 1; cursor: pointer; }
    .gcm-tap-left { left: 0; }
    .gcm-tap-right { right: 0; }
    /* Grit tap zone is locked out while a "grit reached 0" notification is
       pending — mirrors the HP panel's full-screen lock while hp-zero is
       pending, scoped to just the Grit half of this widget. */
    .gcm-tap-left.gcm-locked { pointer-events: none; cursor: not-allowed; }
    .gcm-tap-left.gcm-locked::after {
      content: '🔒'; position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
      font-size: 13px; opacity: 0.55; background: rgba(0,0,0,0.25);
    }
    .gcm[data-grit-severity="low"] .gcm-fill-grit { opacity: 0.6; box-shadow: 2px 0 8px rgba(242,208,107,0.15); }
    .gcm[data-grit-severity="zero"] .gcm-fill-grit { opacity: 0.25; }
    .gcm[data-grit-severity="zero"] .gcm-val-grit { animation: gcm-grit-warn 2s ease-in-out infinite; }
    @keyframes gcm-grit-warn { 0%,100% { opacity: 1; } 50% { opacity: 0.35; } }
    .gcm[data-collapse-severity="elevated"] .gcm-fill-collapse { box-shadow: -2px 0 16px rgba(255,107,154,0.45); }
    /* high (5): whole widget border alarm, brighter fill, pulsing value */
    .gcm[data-collapse-severity="high"] { border-color: rgba(255,61,122,0.6); animation: gcm-border-alarm 1.2s ease-in-out infinite; }
    .gcm[data-collapse-severity="high"] .gcm-fill-collapse { background: linear-gradient(270deg, #b91c4a, #ff3d7a); box-shadow: -2px 0 28px rgba(255,61,122,0.8); animation: gcm-pulse 1.1s ease-in-out infinite; }
    .gcm[data-collapse-severity="high"] .gcm-val-collapse { color: #ff3d7a; animation: gcm-pulse 1.1s ease-in-out infinite; }
    /* critical (6): full terror — trembling widget, blazing outer glow, rapid flicker */
    .gcm[data-collapse-severity="critical"] { border-color: rgba(220,15,55,0.92); box-shadow: 0 0 22px rgba(220,15,55,0.45), 0 0 55px rgba(140,0,30,0.28); animation: gcm-crt-stutter 3s steps(1, end) infinite; }
    .gcm[data-collapse-severity="critical"] .gcm-fill-collapse { background: linear-gradient(270deg, #3a0012, #ff1040); box-shadow: -2px 0 42px rgba(255,10,50,1); animation: gcm-flicker 0.65s ease-in-out infinite; }
    .gcm[data-collapse-severity="critical"] .gcm-val-collapse { color: #ff1040; font-size: 22px; animation: gcm-flicker 0.65s ease-in-out infinite; }
    .gcm[data-collapse-severity="critical"] .gcm-name-collapse { animation: gcm-flicker 1.1s ease-in-out infinite; }
    @keyframes gcm-pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.4; } }
    @keyframes gcm-flicker { 0%,100% { opacity:1; } 28% { opacity:0.7; } 52% { opacity:0.12; } 74% { opacity:0.88; } }
    @keyframes gcm-border-alarm { 0%,100% { box-shadow: 0 0 14px rgba(255,61,122,0.18); } 50% { box-shadow: 0 0 28px rgba(255,61,122,0.48), 0 0 48px rgba(180,0,60,0.22); } }
    @keyframes gcm-crt-stutter {
      0%   { transform: translate(0,0); filter: none; opacity: 1; }
      4%   { transform: translate(-6px, 0); filter: brightness(1.6) hue-rotate(10deg); opacity: 1; }
      5%   { transform: translate(4px, 0); filter: brightness(0.4); opacity: 1; }
      6%   { transform: translate(0, 0); filter: none; opacity: 1; }
      18%  { transform: translate(0, 0); filter: none; opacity: 1; }
      19%  { transform: translate(0, -4px); filter: brightness(0); opacity: 0; }
      20%  { transform: translate(0, 0); filter: none; opacity: 1; }
      35%  { transform: translate(0, 0); filter: none; opacity: 1; }
      36%  { transform: translate(8px, 0); filter: brightness(2) saturate(3); opacity: 1; }
      37%  { transform: translate(0, 0); filter: brightness(0.2); opacity: 1; }
      38%  { transform: translate(-4px, 0); filter: none; opacity: 1; }
      39%  { transform: translate(0, 0); filter: none; opacity: 1; }
      55%  { transform: translate(0, 0); filter: none; opacity: 1; }
      56%  { transform: translate(0, 0); filter: brightness(0); opacity: 0; }
      57%  { transform: translate(0, 0); filter: brightness(0); opacity: 0; }
      58%  { transform: translate(0, 0); filter: none; opacity: 1; }
      72%  { transform: translate(0, 0); filter: none; opacity: 1; }
      73%  { transform: translate(-10px, 0); filter: brightness(1.8) hue-rotate(-15deg); opacity: 1; }
      74%  { transform: translate(6px, 0); filter: brightness(0.3); opacity: 1; }
      75%  { transform: translate(0, 0); filter: none; opacity: 1; }
      88%  { transform: translate(0, 0); filter: none; opacity: 1; }
      89%  { transform: translate(0, 3px); filter: brightness(0); opacity: 0; }
      90%  { transform: translate(0, 0); filter: none; opacity: 1; }
      100% { transform: translate(0,0); filter: none; opacity: 1; }
    }

    /* ── Broken-screen overlay (Collapse == 6) ──────────────────────── */
    /* Full-viewport, click-through (pointer-events: none) so the page
       stays usable — it just LOOKS like the device is failing. */
    .broken-screen-overlay { position: fixed; inset: 0; z-index: 9400; pointer-events: none; opacity: 0; transition: opacity 260ms ease; overflow: hidden; }
    .broken-screen-overlay.active { opacity: 1; }
    /* Ambient red danger glow — no crack/shatter imagery, just a signal
       that the device is failing, layered under the glitch/band/scan
       effects (which are the parts that read well on their own). */
    .broken-screen-glow {
      position: absolute; inset: -4px;
      background-image:
        radial-gradient(ellipse at 28% 18%, rgba(255,10,50,0.28), transparent 55%),
        radial-gradient(ellipse at 78% 82%, rgba(255,10,50,0.2), transparent 60%);
      mix-blend-mode: screen;
      animation: broken-glow-pulse 2.6s ease-in-out infinite;
    }
    @keyframes broken-glow-pulse {
      0%, 100% { opacity: 0.85; }
      50% { opacity: 1; }
    }
    /* RGB-split "signal tear" glitch — flashes briefly and infrequently
       rather than sitting on screen continuously. */
    .broken-screen-glitch {
      position: absolute; inset: 0;
      background-image:
        repeating-linear-gradient(0deg, rgba(255,20,60,0.22) 0px, rgba(255,20,60,0.22) 2px, transparent 2px, transparent 6px),
        repeating-linear-gradient(0deg, rgba(0,220,255,0.16) 0px, rgba(0,220,255,0.16) 2px, transparent 2px, transparent 8px);
      background-position: 0 0, 4px 0;
      mix-blend-mode: screen;
      opacity: 0;
      animation: broken-glitch-flicker 3.1s steps(1, end) infinite;
    }
    @keyframes broken-glitch-flicker {
      0%, 74%, 100% { opacity: 0; transform: translateX(0); }
      75% { opacity: 0.55; transform: translateX(-10px); }
      77% { opacity: 0; transform: translateX(0); }
      81% { opacity: 0.4; transform: translateX(7px); }
      83% { opacity: 0; transform: translateX(0); }
    }
    .broken-screen-band { position: absolute; left: 0; right: 0; background: #000; opacity: 0; animation-name: broken-band-flicker; animation-timing-function: steps(1, end); animation-iteration-count: infinite; }
    @keyframes broken-band-flicker {
      0%, 82%, 100% { opacity: 0; transform: translateX(0); }
      84% { opacity: 0.88; transform: translateX(-6px); }
      86% { opacity: 0; }
      90% { opacity: 0.55; transform: translateX(8px); }
      92% { opacity: 0; transform: translateX(0); }
    }
    .broken-screen-scan { position: absolute; inset: 0; background: repeating-linear-gradient(0deg, rgba(0,0,0,0.18) 0px, rgba(0,0,0,0.18) 1px, transparent 1px, transparent 3px); mix-blend-mode: multiply; opacity: 0.5; }

    /* ── Wallet ────────────────────────────────────────────────────── */
    .chud-wallet-balance { font-size: 26px; font-weight: 800; letter-spacing: 0.06em; color: #3de8c0; font-variant-numeric: tabular-nums; }
    .chud-wallet-balance-unit { font-size: 14px; font-weight: 600; color: rgba(61,232,192,0.55); margin-left: 4px; letter-spacing: 0.1em; }
    .chud-wallet-controls { display: flex; gap: 8px; align-items: center; }
    .chud-wallet-input { flex: 1; min-width: 0; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.12); border-radius: 10px; padding: 10px 12px; font-size: 22px; font-weight: 700; color: #e9f0ff; text-align: center; outline: none; font-variant-numeric: tabular-nums; -moz-appearance: textfield; }
    .chud-wallet-input::-webkit-outer-spin-button, .chud-wallet-input::-webkit-inner-spin-button { -webkit-appearance: none; }
    .chud-wallet-input:focus { border-color: rgba(61,232,192,0.4); box-shadow: 0 0 0 2px rgba(61,232,192,0.1); }
    .chud-wallet-btn { flex-shrink: 0; width: 52px; height: 52px; border: none; border-radius: 10px; font-size: 28px; font-weight: 700; cursor: pointer; transition: opacity 120ms, transform 80ms; display: flex; align-items: center; justify-content: center; }
    .chud-wallet-btn:active { transform: scale(0.95); opacity: 0.85; }
    .chud-wallet-btn.debit  { background: linear-gradient(135deg, #0fa878, #3de8c0); color: #051a14; }
    .chud-wallet-btn.credit { background: linear-gradient(135deg, #9b1b4a, #ff6b9a); color: #fff; }

    /* ── Status Rolls Panel ───────────────────────────────────────────── */
    .chud-status-rolls { margin-top: 4px; display: flex; flex-direction: column; gap: 8px; }
    .status-roll-header { display: flex; flex-direction: column; gap: 2px; padding: 0 2px; }
    .status-roll-header-top { display: flex; gap: 6px; }
    .status-roll-header span { font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: rgba(248,250,252,0.4); font-weight: 600; }
    .status-roll-header span.col-dir { flex: 13 1 0; text-align: center; }
    .status-roll-header span.col-name { flex: 26 1 0; }
    .status-roll-header span.col-value { flex: 22 1 0; text-align: center; }
    .status-roll-rows { display: flex; flex-direction: column; gap: 6px; }
    .status-roll-row { display: flex; flex-direction: column; gap: 4px; position: relative; }
    /* Marks a freshly-sent roll as "new" until the player names it, instead
       of pre-filling the Name field with placeholder text that had to be
       deleted every time. (Previously an animated pulsing glow — dropped
       the animation per UX feedback that it was distracting, especially
       now each row spans two lines; keep only the quiet Name-field border
       tint as the "needs a name" cue.) */
    .status-roll-row-new .status-roll-name-input { border-color: rgba(255,212,59,0.7); }
    .status-roll-row-main { display: flex; gap: 6px; align-items: stretch; }
    .status-roll-row-bottom { display: flex; gap: 6px; align-items: stretch; margin-top: 2px; }
    .status-roll-name-wrap { position: relative; flex: 26 1 0; min-width: 0; }
    .status-roll-name-input { width: 100%; box-sizing: border-box; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.14); border-radius: 8px; padding: 7px 8px; font-size: 16px; color: #e9f0ff; outline: none; }
    .status-roll-name-input:focus { border-color: rgba(61,232,192,0.45); }
    .status-roll-suggestions { position: absolute; top: 100%; left: 0; right: 0; margin-top: 3px; background: #0d1117; border: 1px solid rgba(255,255,255,0.18); border-radius: 8px; max-height: 170px; overflow-y: auto; z-index: 30; box-shadow: 0 10px 28px rgba(0,0,0,0.55); }
    .status-roll-suggestion { padding: 8px 10px; font-size: 11px; color: #e9f0ff; cursor: pointer; border-bottom: 1px solid rgba(255,255,255,0.06); }
    .status-roll-suggestion:last-child { border-bottom: none; }
    .status-roll-suggestion:hover { background: rgba(61,232,192,0.16); }
    .status-roll-effect { flex: 1 1 0; min-width: 0; box-sizing: border-box; background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.08); border-radius: 8px; padding: 7px 8px; font-size: 16px; font-family: inherit; color: rgba(248,250,252,0.8); outline: none; line-height: 1.25; min-height: 2.6em; resize: none; overflow: hidden; }
    .status-roll-effect[data-readonly="1"] { color: rgba(248,250,252,0.55); font-style: italic; }
    .status-roll-effect:focus { border-color: rgba(61,232,192,0.3); }
    .status-roll-value-wrap { flex: 22 1 0; display: flex; align-items: center; justify-content: center; gap: 4px; position: relative; }
    .status-roll-value-btn { width: 32px; height: 32px; flex-shrink: 0; border-radius: 6px; border: 1px solid rgba(255,255,255,0.18); background: rgba(255,255,255,0.07); color: #fff; font-size: 16px; font-weight: 700; cursor: pointer; display: flex; align-items: center; justify-content: center; }
    .status-roll-value-btn:active { transform: scale(0.94); }
    .status-roll-value { min-width: 20px; text-align: center; font-variant-numeric: tabular-nums; font-weight: 800; color: #6ac7ff; font-size: 12px; cursor: pointer; }
    .status-roll-value-input { width: 3.2em; min-width: 28px; text-align: center; font-variant-numeric: tabular-nums; font-weight: 800; color: #6ac7ff; font-size: 16px; background: rgba(0,0,0,0.3); border: 1px solid rgba(106,199,255,0.5); border-radius: 4px; -moz-appearance: textfield; }
    .status-roll-value-input::-webkit-outer-spin-button, .status-roll-value-input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
    .status-roll-clear { flex: 0 0 56px; min-width: 56px; border-radius: 8px; border: 1px solid rgba(239,68,68,0.4); background: rgba(239,68,68,0.1); color: #f87171; font-size: 11px; cursor: pointer; display: flex; align-items: center; justify-content: center; position: relative; overflow: hidden; }
    .status-roll-clear-progress { position: absolute; inset: 0; background: rgba(239,68,68,0.4); width: 0%; pointer-events: none; }
    .status-roll-clear-icon { position: relative; z-index: 1; }
    .status-roll-add { align-self: flex-start; margin-top: 2px; padding: 7px 14px; border-radius: 8px; border: 1px dashed rgba(255,255,255,0.26); background: transparent; color: rgba(248,250,252,0.65); font-size: 10px; cursor: pointer; letter-spacing: 0.08em; text-transform: uppercase; }
    .status-roll-add:disabled { opacity: 0.35; cursor: not-allowed; }

    /* ── Set Roll direction (applied by you vs applied to you) ───────── */
    .status-roll-direction { position: relative; overflow: hidden; isolation: isolate; flex: 13 1 0; min-width: 40px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.16); background: rgba(255,255,255,0.05); color: rgba(248,250,252,0.75); font-size: 11px; font-weight: 700; letter-spacing: 0.02em; cursor: pointer; display: flex; align-items: center; justify-content: center; padding: 2px; text-align: center; }
    .status-roll-direction-label { position: relative; z-index: 1; }
    .status-roll-direction[data-dir="in"] { border-color: rgba(111,165,255,0.45); color: #8fb4ff; background: rgba(111,165,255,0.1); }
    .status-roll-direction[data-dir="out"] { border-color: rgba(242,208,107,0.45); color: #f2d06b; background: rgba(242,208,107,0.1); }
    .status-roll-direction[data-holding="1"] { outline: 2px solid rgba(111,165,255,0.6); outline-offset: 1px; }
    /* Generic long-press progress fill (mirrors the React .hold-progress-fill
       pattern): sweeps left-to-right over the hold duration, then snaps back
       to 0 instantly on release. */
    .hold-progress-fill { position: absolute; inset: 0; width: 0%; background: linear-gradient(90deg, rgba(15,246,255,0.32), rgba(15,246,255,0.08)); z-index: 0; pointer-events: none; }
    .hold-progress-fill.active { width: 100%; transition: width var(--hold-progress-ms, 550ms) linear; }

    /* ── Save/Decay modal (opened via long-press on the Dir button) ──── */
    .status-roll-save-overlay { position: fixed; inset: 0; z-index: 4000; background: rgba(0,0,0,0.55); display: flex; align-items: center; justify-content: center; padding: 16px; }
    .status-roll-save-modal { width: 100%; max-width: 280px; background: #15181f; border: 1px solid rgba(255,255,255,0.14); border-radius: 14px; padding: 16px; position: relative; box-shadow: 0 12px 40px rgba(0,0,0,0.5); }
    .status-roll-save-modal-close { position: absolute; top: 8px; right: 8px; width: 26px; height: 26px; border-radius: 7px; border: 1px solid rgba(239,68,68,0.4); background: rgba(239,68,68,0.1); color: #f87171; font-size: 12px; font-weight: 700; cursor: pointer; display: flex; align-items: center; justify-content: center; }
    .status-roll-save-modal-title { font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: rgba(248,250,252,0.7); margin-bottom: 4px; }
    .status-roll-save-modal-name { font-size: 14px; font-weight: 700; color: #e9f0ff; margin-bottom: 2px; }
    .status-roll-save-modal-target { font-size: 10px; color: rgba(248,250,252,0.55); margin-bottom: 12px; }
    .status-roll-save-modal-controls { display: flex; gap: 8px; align-items: center; margin-bottom: 10px; }
    .status-roll-save-modal-select { flex: 1; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.18); border-radius: 7px; color: #e9f0ff; font-size: 11px; padding: 7px 6px; }
    .status-roll-save-btn { padding: 7px 14px; border-radius: 7px; border: 1px solid rgba(111,165,255,0.4); background: rgba(111,165,255,0.1); color: #8fb4ff; font-size: 10px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; cursor: pointer; }
    .status-roll-save-result { margin-top: 4px; font-size: 11px; font-weight: 700; letter-spacing: 0.04em; padding: 8px 10px; border-radius: 8px; }
    .status-roll-save-result[data-outcome="pass"] { color: #4ade80; background: rgba(74,222,128,0.1); border: 1px solid rgba(74,222,128,0.35); }
    .status-roll-save-result[data-outcome="fail"] { color: #ff9f6b; background: rgba(255,159,107,0.1); border: 1px solid rgba(255,159,107,0.35); }
    .status-roll-save-modal-body { display: flex; flex-direction: column; gap: 8px; }
    .status-roll-save-approach-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px; }
    .status-roll-save-approach-btn { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 8px 4px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.16); background: rgba(255,255,255,0.05); color: #e9f0ff; cursor: pointer; }
    .status-roll-save-approach-btn .label { font-size: 9px; letter-spacing: 0.08em; text-transform: uppercase; color: rgba(248,250,252,0.6); }
    .status-roll-save-approach-btn .rating { font-size: 18px; font-weight: 800; }
    .status-roll-save-approach-btn:active { background: rgba(255,255,255,0.1); }
    .status-roll-save-back { align-self: flex-start; background: none; border: none; color: rgba(248,250,252,0.6); font-size: 10px; letter-spacing: 0.06em; text-transform: uppercase; cursor: pointer; padding: 0; }
    .status-roll-save-pips { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 5px; min-height: 12px; cursor: pointer; }
    .status-roll-save-pips.error-flash { animation: status-roll-save-pips-error 420ms ease; }
    @keyframes status-roll-save-pips-error { 0%, 100% { transform: translateX(0); } 25% { transform: translateX(-3px); } 75% { transform: translateX(3px); } }
    .status-roll-save-pip { width: 16px; height: 16px; border-radius: 50%; background: rgba(255,255,255,0.16); border: 1px solid rgba(255,255,255,0.22); display: inline-flex; align-items: center; justify-content: center; font-size: 8px; font-weight: 700; color: rgba(248,250,252,0.65); line-height: 1; }
    .status-roll-save-pip.armed { background: #0ff6ff; border-color: #0ff6ff; color: #04282b; }
    .status-roll-save-pip.spent { background: rgba(255,159,107,0.18); border-color: rgba(255,159,107,0.35); opacity: 0.6; }
    .status-roll-save-pip.locked { background: transparent; border-style: dashed; border-color: rgba(255,255,255,0.14); color: rgba(248,250,252,0.3); }
    .status-roll-save-wardrobe-pip { display: inline-flex; align-items: center; gap: 2px; font-size: 9px; font-weight: 700; color: #ffd43b; background: rgba(255,212,59,0.14); border: 1px solid rgba(255,212,59,0.5); border-radius: 999px; padding: 1px 6px; }
    .status-roll-save-armed-hint { text-align: center; font-size: 10px; letter-spacing: 0.06em; text-transform: uppercase; color: rgba(248,250,252,0.55); }
    .status-roll-save-dice { display: flex; flex-wrap: wrap; gap: 6px; justify-content: center; }
    .status-roll-save-chip { padding: 5px 8px; border-radius: 7px; border: 1px solid rgba(255,255,255,0.18); background: rgba(255,255,255,0.06); color: #e9f0ff; font-size: 10px; cursor: pointer; display: flex; align-items: center; gap: 4px; }
    .status-roll-save-chip:disabled { cursor: default; opacity: 0.7; }
    .status-roll-save-chip.overloaded { border-color: #ffd43b; background: rgba(255,212,59,0.14); color: #ffd43b; }
    .status-roll-save-chip.top { border-color: #0ff6ff; }
    .status-roll-save-chip-tag { font-size: 8px; font-weight: 800; letter-spacing: 0.05em; }
    .status-roll-save-chip-tag.doubled { color: #ffd43b; }
    .status-roll-save-total { width: 100%; text-align: center; font-size: 16px; font-weight: 800; color: #e9f0ff; margin-top: 2px; }
    .status-roll-save-pool-hint { text-align: center; font-size: 9px; color: rgba(248,250,252,0.5); }
    .status-roll-save-btn.apply { align-self: stretch; width: 100%; box-sizing: border-box; padding: 13px 14px; font-size: 12px; margin-top: 2px; }
    .status-roll-save-pip.fading { opacity: 0.3; transition: opacity 0.9s ease; }

    /* ── Cleared Set overlay (shown after a Save passes, spans the full row) ── */
    .status-roll-cleared-overlay { position: absolute; inset: -2px; display: flex; align-items: center; justify-content: center; gap: 6px; font-size: 10px; font-weight: 800; letter-spacing: 0.08em; color: #4ade80; background: rgba(10,16,12,0.92); border: 1px solid rgba(74,222,128,0.45); border-radius: 9px; cursor: pointer; z-index: 5; animation: status-roll-cleared-flash 1.6s ease-in-out infinite; }
    .status-roll-cleared-hint { font-size: 9px; font-weight: 700; opacity: 0.85; min-width: 16px; }
    @keyframes status-roll-cleared-flash { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }

    /* ── Combat Panel ──────────────────────────────────────────────── */
    .chud-combat { margin-top: 4px; }
    .chud-combat-toggle { width: 100%; display: flex; justify-content: space-between; align-items: center; background: none; border: none; border-bottom: 1px solid rgba(255,255,255,0.12); padding: 6px 0 8px; cursor: pointer; color: rgba(248,250,252,0.65); font-size: 13px; font-family: var(--font-display, inherit); font-weight: 500; letter-spacing: 0.18em; text-transform: uppercase; }
    .chud-combat.open .chud-combat-toggle { color: rgba(248,250,252,0.9); border-bottom-color: rgba(255,255,255,0.18); }
    .chud-combat-chevron { font-size: 9px; opacity: 0.7; }
    .chud-combat-body { display: none; padding: 8px 0 0; }
    .chud-combat-body.open { display: flex; flex-direction: column; gap: 8px; align-items: stretch; }
    .combat-body-row { display: flex; gap: 8px; align-items: stretch; }

    /* ── Range / Durability / Damage read-only row ── */
    .combat-info-row { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; align-items: stretch; }
    .combat-info-cell { display: flex; flex-direction: row; align-items: center; justify-content: center; gap: 6px; padding: 8px 6px; border-radius: 10px; background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.07); }
    .combat-info-cell-label { font-size: 9px; letter-spacing: 0.14em; text-transform: uppercase; color: rgba(248,250,252,0.45); font-family: var(--font-display, inherit); font-weight: 500; }
    .combat-info-range { display: flex; align-items: center; gap: 6px; }
    .combat-info-range-item { display: flex; flex-direction: column; align-items: center; gap: 1px; }
    .combat-info-range-sublabel { font-size: 10px; letter-spacing: 0.1em; text-transform: uppercase; color: rgba(248,250,252,0.35); font-family: var(--font-display, inherit); }
    .combat-info-range-val { font-size: 22px; font-weight: 800; color: #0ff6ff; letter-spacing: 0.04em; font-family: var(--font-display, inherit); }
    .combat-info-range-arrow { font-size: 11px; color: rgba(248,250,252,0.3); margin-top: 8px; }
    .combat-info-die { display: flex; align-items: center; justify-content: center; width: 36px; height: 36px; border-radius: 8px; border: 2px solid rgba(15,246,255,0.55); background: rgba(15,246,255,0.06); color: #0ff6ff; font-size: 11px; font-weight: 800; letter-spacing: 0.04em; font-family: var(--font-display, inherit); }
  `
  document.head.appendChild(style)
}

// Collapse Credits are a whole-number currency with no handbook-specified
// upper bound; capped here purely so a huge/garbled input (e.g. "1e20")
// can't blow out the header's fixed width (B4).
const WALLET_AMOUNT_MAX = 999999999

function readWallet() {
  try {
    const raw = localStorage.getItem(WALLET_KEY)
    return raw !== null ? parseInt(raw, 10) || 0 : 0
  } catch { return 0 }
}

function writeWallet(balance) {
  try { localStorage.setItem(WALLET_KEY, String(balance)) } catch {}
}

// `parseInt` alone stops at the first non-digit, so e.g. "1e9" silently
// became 1 instead of being treated as invalid (B4). `Number()` catches
// scientific notation and non-numeric input alike.
function sanitizeWalletAmount(raw) {
  if (raw === '') return ''
  const n = Number(raw)
  if (!Number.isFinite(n)) return ''
  return String(Math.min(WALLET_AMOUNT_MAX, Math.floor(Math.abs(n))))
}

function buildWalletWidget() {
  const container = document.createElement('div')
  container.className = 'chud-wallet'

  const header = document.createElement('div')
  header.className = 'chud-wallet-header'
  const balanceWrap = document.createElement('div')
  const balanceEl = document.createElement('span')
  balanceEl.className = 'chud-wallet-balance'
  const unitEl = document.createElement('span')
  unitEl.className = 'chud-wallet-balance-unit'
  unitEl.textContent = 'CC'
  balanceWrap.appendChild(balanceEl)
  balanceWrap.appendChild(unitEl)
  header.appendChild(balanceWrap)
  container.appendChild(header)

  const controls = document.createElement('div')
  controls.className = 'chud-wallet-controls'
  const input = document.createElement('input')
  input.type = 'number'
  input.className = 'chud-wallet-input'
  input.placeholder = '0'
  input.min = '0'
  input.setAttribute('inputmode', 'numeric')
  input.setAttribute('autocomplete', 'off')
  input.setAttribute('data-touch-blocker-ignore', '')
  const debitBtn = document.createElement('button')
  debitBtn.className = 'chud-wallet-btn debit'
  debitBtn.textContent = '+'
  debitBtn.setAttribute('data-touch-blocker-ignore', '')
  const creditBtn = document.createElement('button')
  creditBtn.className = 'chud-wallet-btn credit'
  creditBtn.textContent = '−'
  creditBtn.setAttribute('data-touch-blocker-ignore', '')
  controls.appendChild(input)
  controls.appendChild(debitBtn)
  controls.appendChild(creditBtn)
  container.appendChild(controls)

  const refresh = () => { balanceEl.textContent = readWallet() }
  refresh()

  const getAmount = () => { const n = Number(input.value); return Number.isFinite(n) ? Math.min(WALLET_AMOUNT_MAX, Math.floor(Math.abs(n))) : 0 }
  debitBtn.addEventListener('click', () => {
    const amt = getAmount(); if (!amt) return
    writeWallet(readWallet() + amt)
    input.value = ''; refresh()
  })
  creditBtn.addEventListener('click', () => {
    const amt = getAmount(); if (!amt) return
    // Balance isn't floored at 0 here — debt (a negative balance) is
    // intentional (B4); only the typed amount is bounded above.
    writeWallet(readWallet() - amt)
    input.value = ''; refresh()
  })
  input.addEventListener('input', () => { input.value = sanitizeWalletAmount(input.value) })
  input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') debitBtn.click() })

  window.addEventListener('storage', (ev) => { if (ev.key === WALLET_KEY) refresh() })

  return container
}

function buildGritCollapseMeter(getMeters, setMeters) {
  const container = document.createElement('div')
  container.className = 'gcm'

  const header = document.createElement('div')
  header.className = 'gcm-header'

  const leftLabel = document.createElement('div')
  leftLabel.className = 'gcm-label'
  const gritName = document.createElement('span')
  gritName.className = 'gcm-name'
  gritName.textContent = 'Grit'
  const gritVal = document.createElement('span')
  gritVal.className = 'gcm-val gcm-val-grit'
  leftLabel.appendChild(gritName)
  leftLabel.appendChild(gritVal)

  const rightLabel = document.createElement('div')
  rightLabel.className = 'gcm-label'
  const collapseVal = document.createElement('span')
  collapseVal.className = 'gcm-val gcm-val-collapse'
  const collapseName = document.createElement('span')
  collapseName.className = 'gcm-name gcm-name-collapse'
  collapseName.textContent = 'Collapse'
  rightLabel.appendChild(collapseVal)
  rightLabel.appendChild(collapseName)

  header.appendChild(leftLabel)
  header.appendChild(rightLabel)
  container.appendChild(header)

  const track = document.createElement('div')
  track.className = 'gcm-track'
  const gritFill = document.createElement('div')
  gritFill.className = 'gcm-fill-grit'
  const collapseFill = document.createElement('div')
  collapseFill.className = 'gcm-fill-collapse'
  const skull = document.createElement('div')
  skull.className = 'gcm-skull'
  skull.textContent = '💀'
  skull.setAttribute('aria-hidden', 'true')
  skull.title = 'Narrative Death threshold'
  const tapLeft = document.createElement('div')
  tapLeft.className = 'gcm-tap gcm-tap-left'
  const tapRight = document.createElement('div')
  tapRight.className = 'gcm-tap gcm-tap-right'
  track.appendChild(gritFill)
  track.appendChild(collapseFill)
  track.appendChild(skull)
  track.appendChild(tapLeft)
  track.appendChild(tapRight)
  container.appendChild(track)

  const update = () => {
    const meters = getMeters()
    const collapse = clamp(meters.collapse ?? 0)
    const maxGrit = Math.max(0, MAX_VALUE - collapse)
    const grit = Math.min(clamp(meters.grit ?? 0), maxGrit)
    gritFill.style.width = `${(grit / MAX_VALUE) * 100}%`
    collapseFill.style.width = `${(collapse / MAX_VALUE) * 100}%`
    gritVal.textContent = grit
    collapseVal.textContent = collapse
    // Collapse fills from the track's right edge growing leftward, so the
    // skull's left-edge offset is the complement of the limit's own
    // right-edge offset — this is where the leftmost edge of the Collapse
    // fill sits once Collapse reaches the limit.
    const limit = readCollapseLimit()
    skull.style.left = `${(1 - limit / MAX_VALUE) * 100}%`
    container.dataset.gritSeverity = grit === 0 ? 'zero' : grit === 1 ? 'low' : 'ok'
    container.dataset.collapseSeverity = collapse >= limit ? 'critical' : collapse >= limit - 1 ? 'high' : collapse >= limit - 2 ? 'elevated' : 'ok'
    // Grit is locked out (tap/hold ignored) while its own "grit reached 0"
    // notification is unresolved — mirrors the HP panel's full-screen lock
    // while an hp-zero notification is pending.
    tapLeft.classList.toggle('gcm-locked', hasPendingNotification('grit-zero'))
  }

  const makeTapHandler = (isLeft) => {
    const el = isLeft ? tapLeft : tapRight
    let timer = null
    let longPress = false
    const clearTimer = () => { if (timer) { clearTimeout(timer); timer = null } }
    const change = (delta) => {
      // Grit is locked out while its own "grit reached 0" notification is
      // still pending — taps/holds are ignored until it's resolved.
      if (isLeft && hasPendingNotification('grit-zero')) return
      const meters = getMeters()
      const collapse = clamp(meters.collapse ?? 0)
      const maxGrit = Math.max(0, MAX_VALUE - collapse)
      if (isLeft) {
        const prevGrit = clamp(meters.grit ?? 0)
        const next = Math.min(maxGrit, Math.max(0, prevGrit + delta))
        if (next === prevGrit) return
        setMeters({ ...meters, grit: next })
        if (prevGrit > 0 && next === 0 && !hasPendingNotification('grit-zero')) {
          if (isNoDiceMode()) {
            // No Dice Mode (C4): Grit stays at 0 until the player raises it
            // themselves — accepting only applies +1 Collapse, no rolled
            // Grit value attached.
            pushNotification(
              'grit-zero',
              'Grit reached 0',
              '+1 Collapse. Reroll Grit at the table and set it on the bar.',
              { collapse: 1 }
            )
          } else {
            const rolled = 1 + Math.floor(Math.random() * 6)
            pushNotification(
              'grit-zero',
              'Grit reached 0',
              `Accept to apply +1 Collapse and recover Grit, or cancel to leave Grit at 0.`,
              { collapse: 1, gritSetRaw: rolled },
              { roll: { die: 6, value: rolled } }
            )
          }
        }
      } else {
        const next = clamp((meters.collapse ?? 0) + delta)
        if (next === collapse) return
        const trimmedGrit = Math.min(meters.grit ?? 0, Math.max(0, MAX_VALUE - next))
        setMeters({ ...meters, collapse: next, grit: trimmedGrit })
      }
      update()
    }
    // Grit (left) is inverted to match the HP card's convention: a long
    // press adds, a single tap reduces. Collapse (right) keeps the
    // original tap-adds/hold-reduces behavior.
    const tapDelta = isLeft ? -1 : +1
    const holdDelta = isLeft ? +1 : -1
    el.addEventListener('pointerdown', (ev) => {
      if (ev.button === 2) return
      longPress = false; clearTimer()
      timer = setTimeout(() => { longPress = true; change(holdDelta) }, 520)
    })
    el.addEventListener('pointerup', (ev) => {
      if (ev.button === 2) return
      clearTimer()
      if (!longPress) change(tapDelta)
      longPress = false
    })
    ;['pointerleave', 'pointercancel'].forEach((evt) => {
      el.addEventListener(evt, () => { clearTimer(); longPress = false })
    })
    el.addEventListener('contextmenu', (ev) => {
      ev.preventDefault(); clearTimer(); longPress = false; change(holdDelta)
    })
  }

  makeTapHandler(true)
  makeTapHandler(false)
  update()

  return { container, update }
}

function readStatusRolls() {
  try {
    const raw = localStorage.getItem(STATUS_ROLLS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    // New format
    if (Array.isArray(parsed?.rows)) return parsed.rows
    // Back-compat: array at root
    if (Array.isArray(parsed)) return parsed
    // Back-compat: old key/value map { marked: 1, ... }
    if (parsed && typeof parsed === 'object') {
      return Object.entries(parsed).map(([name, roll], idx) => ({
        id: `legacy-${idx}`,
        name,
        effect: '',
        roll: Number.isFinite(roll) ? roll : 0,
      }))
    }
    return []
  } catch { return [] }
}

function writeStatusRolls(next) {
  try {
    const json = JSON.stringify({ rows: next })
    localStorage.setItem(STATUS_ROLLS_KEY, json)
  } catch {}
}

// Grows the Effect textarea to fit its content instead of clipping at a
// fixed row count — called on creation and whenever its value changes
// (typed or set programmatically from a catalog match/suggestion).
function autoGrowStatusRollEffect(textarea) {
  textarea.style.height = 'auto'
  textarea.style.height = `${textarea.scrollHeight}px`
}

function buildStatusRollsPanel() {
  const normalizeName = (s) => String(s || '').trim().toLowerCase()
  const byName = new Map(STATUS_EFFECTS_CATALOG.map((it) => [normalizeName(it.name), it]))
  const clampStatusRoll = (n) => Math.max(0, Math.min(STATUS_ROLL_MAX, Number.isFinite(n) ? n : 0))
  const newRow = () => ({ id: `sr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name: '', effect: '', roll: 0, direction: 'in', firstRollDone: false })
  const APPROACH_LABELS = [
    ['force', 'Force'], ['finesse', 'Finesse'], ['guts', 'Guts'],
    ['logic', 'Logic'], ['show', 'Show'], ['tell', 'Tell'],
  ]
  // Method dice are always d10 — see domain/approachDice.ts's METHOD_DIE.
  const METHOD_DIE = 10
  // "Stats and Methods all max out at 6." — see domain/coreApproachMap.ts's
  // STAT_AND_METHOD_MAX. Duplicated here since this file isn't bundled by
  // Vite and can't import from the React domain layer.
  const STAT_AND_METHOD_MAX = 6
  const readApproachState = () => {
    try {
      const s = JSON.parse(localStorage.getItem(CHUD_STATE_KEY) || '{}')
      const approach = s?.approach && typeof s.approach === 'object' ? s.approach : {}
      return { approach }
    } catch { return { approach: {} } }
  }
  // Mirrors domain/chudStats.ts's DEFAULT_COLLAPSE_MODIFIERS/withCollapseModifiers.
  // Duplicated here for the same reason as STAT_AND_METHOD_MAX above — this
  // file isn't bundled by Vite and can't import the TS domain layer.
  const readCollapseModifiers = () => {
    try {
      const s = JSON.parse(localStorage.getItem(CHUD_STATE_KEY) || '{}')
      const m = s?.collapseModifiers && typeof s.collapseModifiers === 'object' ? s.collapseModifiers : {}
      const methodDice = m.methodDice && typeof m.methodDice === 'object' ? m.methodDice : {}
      return {
        totalAll: Number(m.totalAll) || 0,
        totalAttackDefense: Number(m.totalAttackDefense) || 0,
        methodDice,
      }
    } catch { return { totalAll: 0, totalAttackDefense: 0, methodDice: {} } }
  }
  // Mirrors domain/wardrobeBonus.ts: sum each Wardrobe row's "+N" Quality
  // onto the Approach it's assigned to. A Save is an Approach Roll, so these
  // bonus dice count toward it the same as a normal roll.
  const readWardrobeBonus = (field) => {
    try {
      const raw = JSON.parse(localStorage.getItem(WARDROBE_STORAGE_KEY) || '[]')
      const entries = Array.isArray(raw) ? raw : []
      let bonus = 0
      const items = []
      entries.forEach((row) => {
        const rowField = String(row?.approach || '').trim().toLowerCase()
        if (rowField !== field) return
        const match = /^\+(\d+)$/.exec(String(row?.quality || '').trim())
        if (!match) return
        const amount = Number(match[1])
        if (!Number.isFinite(amount) || amount <= 0) return
        bonus += amount
        items.push(`${String(row?.name || '').trim() || 'Unnamed item'} (+${amount})`)
      })
      return { bonus, items }
    } catch { return { bonus: 0, items: [] } }
  }
  // Mirrors domain/approachDice.ts: Method dice are always d10 and never
  // Explode. `total` is the single highest face rolled, not a sum.
  const rollMethodDice = (count) => {
    const dice = []
    for (let i = 0; i < Math.max(0, count); i++) {
      dice.push(1 + Math.floor(Math.random() * METHOD_DIE))
    }
    return dice
  }
  // Mirrors domain/approachDice.ts's Overload pool: reads/writes the same
  // approachOverloadSpent map the AAG/HUD Approach cards use, so Overloading
  // a die during a Save spends from the very same pool.
  const readOverloadSpent = (field) => {
    try {
      const s = JSON.parse(localStorage.getItem(CHUD_STATE_KEY) || '{}')
      const spent = s?.approachOverloadSpent
      const n = spent && typeof spent === 'object' ? Number(spent[field]) : 0
      return Number.isFinite(n) && n > 0 ? n : 0
    } catch { return 0 }
  }
  const writeOverloadSpent = (field, next) => {
    try {
      const raw = localStorage.getItem(CHUD_STATE_KEY)
      const parsed = raw ? JSON.parse(raw) : {}
      const spentMap = parsed.approachOverloadSpent && typeof parsed.approachOverloadSpent === 'object'
        ? { ...parsed.approachOverloadSpent } : {}
      spentMap[field] = next
      const json = JSON.stringify({ ...parsed, approachOverloadSpent: spentMap })
      localStorage.setItem(CHUD_STATE_KEY, json)
      // Same-tab writes don't fire a native "storage" event — dispatch a
      // synthetic one so the React HUD's own Overload pool display updates
      // immediately instead of only on next load/cross-tab event.
      window.dispatchEvent(new StorageEvent('storage', { key: CHUD_STATE_KEY, newValue: json, storageArea: localStorage }))
    } catch {}
  }
  // Wardrobe dice overloaded during a Save spend from their own separate
  // pool (approachWardrobeOverloadSpent), same as a normal Method roll's
  // Overload — see chudVanillaBridge.ts's resetApproachOverload, which
  // resets both pools together.
  const readWardrobeOverloadSpent = (field) => {
    try {
      const s = JSON.parse(localStorage.getItem(CHUD_STATE_KEY) || '{}')
      const spent = s?.approachWardrobeOverloadSpent
      const n = spent && typeof spent === 'object' ? Number(spent[field]) : 0
      return Number.isFinite(n) && n > 0 ? n : 0
    } catch { return 0 }
  }
  const writeWardrobeOverloadSpent = (field, next) => {
    try {
      const raw = localStorage.getItem(CHUD_STATE_KEY)
      const parsed = raw ? JSON.parse(raw) : {}
      const spentMap = parsed.approachWardrobeOverloadSpent && typeof parsed.approachWardrobeOverloadSpent === 'object'
        ? { ...parsed.approachWardrobeOverloadSpent } : {}
      spentMap[field] = next
      const json = JSON.stringify({ ...parsed, approachWardrobeOverloadSpent: spentMap })
      localStorage.setItem(CHUD_STATE_KEY, json)
      window.dispatchEvent(new StorageEvent('storage', { key: CHUD_STATE_KEY, newValue: json, storageArea: localStorage }))
    } catch {}
  }
  const hydrateRows = (rows) => {
    const safe = (Array.isArray(rows) ? rows : []).slice(0, STATUS_ROLL_MAX_ROWS).map((row, idx) => {
      const name = String(row?.name || '')
      const exact = byName.get(normalizeName(name))
      const effect = exact ? exact.effect : String(row?.effect || '')
      return {
        id: String(row?.id || `sr-${idx}`),
        name,
        effect,
        roll: clampStatusRoll(Number(row?.roll ?? 0)),
        direction: row?.direction === 'out' ? 'out' : 'in',
        firstRollDone: row?.firstRollDone === true,
        openValueEntry: row?.openValueEntry === true,
      }
    })
    while (safe.length < STATUS_ROLL_DEFAULT_ROWS) safe.push(newRow())
    return safe
  }
  const getSuggestions = (query) => {
    const q = normalizeName(query)
    if (!q) return []
    return STATUS_EFFECTS_CATALOG
      .filter((it) => normalizeName(it.name).includes(q))
      .sort((a, b) => {
        const aStarts = normalizeName(a.name).startsWith(q) ? 0 : 1
        const bStarts = normalizeName(b.name).startsWith(q) ? 0 : 1
        if (aStarts !== bStarts) return aStarts - bStarts
        return a.name.localeCompare(b.name)
      })
      .slice(0, 6)
  }

  let rows = hydrateRows(readStatusRolls())
  // A passed Save shows a flashing "CLEARED" overlay on the Set Roll value
  // instead of silently zeroing it, so the player notices and confirms the
  // clear themselves (triple-tap) rather than it vanishing on its own.
  const clearedRowIds = new Set()
  const markCleared = (row) => clearedRowIds.add(row.id)
  const container = document.createElement('div')
  container.className = 'chud-status-rolls'

  const header = document.createElement('div')
  header.className = 'status-roll-header'
  // Single row (was two: DIR/NAME/SET ROLL on top, EFFECT/CLEAR below) —
  // the body's Effect box and Clear button are self-explanatory without
  // their own header labels, so only the top row's 3 columns need one.
  header.innerHTML = '<div class="status-roll-header-top"><span class="col-dir">Dir</span><span class="col-name">Name</span><span class="col-value">Set Roll</span></div>'
  container.appendChild(header)

  const rowsWrap = document.createElement('div')
  rowsWrap.className = 'status-roll-rows'
  container.appendChild(rowsWrap)

  const addBtn = document.createElement('button')
  addBtn.className = 'status-roll-add'
  addBtn.textContent = 'Add Row'
  addBtn.setAttribute('data-touch-blocker-ignore', '')
  container.appendChild(addBtn)

  const persist = () => writeStatusRolls(rows)

  // Opens a Save/Decay modal for the given row. The modal stays open until
  // the user dismisses it via the X button — it never auto-closes. A Save is
  // an Approach Roll (p36), so it starts by having the player choose which
  // Approach to roll, then presents a mini version of the same Approach die
  // (pips to arm, Overload-able dice chips once rolled) so Wardrobe dice and
  // Overload both work exactly like a normal Approach roll.
  const openSaveModal = (row, persist, renderRows, markCleared) => {
    const overlay = document.createElement('div')
    overlay.className = 'status-roll-save-overlay'

    const modal = document.createElement('div')
    modal.className = 'status-roll-save-modal'

    const closeBtn = document.createElement('button')
    closeBtn.className = 'status-roll-save-modal-close'
    closeBtn.textContent = 'X'
    closeBtn.setAttribute('data-touch-blocker-ignore', '')
    closeBtn.addEventListener('click', () => overlay.remove())

    const title = document.createElement('div')
    title.className = 'status-roll-save-modal-title'

    const name = document.createElement('div')
    name.className = 'status-roll-save-modal-name'
    name.textContent = row.name || 'Unnamed Effect'

    const target = document.createElement('div')
    target.className = 'status-roll-save-modal-target'
    target.textContent = `Set Roll: ${row.roll}`

    const body = document.createElement('div')
    body.className = 'status-roll-save-modal-body'

    modal.appendChild(closeBtn)
    modal.appendChild(title)
    modal.appendChild(name)
    modal.appendChild(target)
    modal.appendChild(body)
    overlay.appendChild(modal)
    document.body.appendChild(overlay)

    // ── Step 1: Choose Approach ──────────────────────────────────────
    const renderApproachPicker = () => {
      title.textContent = 'Choose Method'
      body.innerHTML = ''
      const grid = document.createElement('div')
      grid.className = 'status-roll-save-approach-grid'
      const { approach } = readApproachState()
      const { methodDice } = readCollapseModifiers()
      APPROACH_LABELS.forEach(([key, label]) => {
        const base = Math.max(0, (Number(approach?.[key]) || 0) + (Number(methodDice?.[key]) || 0))
        const { bonus } = readWardrobeBonus(key)
        // Picker shows the base (Core-distributed + Collapse-modified)
        // rating only — the Overload-spendable pool size. Wardrobe is a
        // separate add-on that always rolls but never appears as part of
        // this number, mirroring ApproachDie.tsx/ApproachPanel.tsx's
        // base-only pool.
        const rating = Math.min(STAT_AND_METHOD_MAX, base)
        const btn = document.createElement('button')
        btn.className = 'status-roll-save-approach-btn'
        btn.setAttribute('data-touch-blocker-ignore', '')
        btn.innerHTML = `<span class="label">${label}</span><span class="rating">${rating}</span>${bonus > 0 ? `<span class="status-roll-save-wardrobe-pip">+${bonus} 👕</span>` : ''}`
        btn.addEventListener('click', () => renderDiceStep(key))
        grid.appendChild(btn)
      })
      body.appendChild(grid)
    }

    // ── Step 2: Arm/Roll/Overload the chosen Approach's dice ─────────
    const renderDiceStep = (field) => {
      const label = APPROACH_LABELS.find(([key]) => key === field)?.[1] ?? field
      title.textContent = `${label} Save`
      body.innerHTML = ''

      const { approach } = readApproachState()
      const { methodDice, totalAll } = readCollapseModifiers()
      const base = Math.max(0, (Number(approach?.[field]) || 0) + (Number(methodDice?.[field]) || 0))
      const { bonus: wardrobeBonus, items: wardrobeItems } = readWardrobeBonus(field)
      const rating = Math.min(STAT_AND_METHOD_MAX, base)
      let baseSpent = readOverloadSpent(field)
      let baseAvailable = Math.max(0, rating - baseSpent)
      let wardrobeSpent = readWardrobeOverloadSpent(field)
      let wardrobeAvailable = Math.max(0, wardrobeBonus - wardrobeSpent)
      // The handbook always rolls the entire available pool — there's no
      // manual "arm fewer dice than you have" step. Total dice this roll
      // (base + Wardrobe) is capped at STAT_AND_METHOD_MAX (6), same as a
      // normal Method roll; any excess is truncated from the Wardrobe side
      // only, since the base pool is already assumed to be ≤ the cap.
      const rolledBaseCount = baseAvailable
      const rolledWardrobeCount = Math.max(0, Math.min(wardrobeAvailable, STAT_AND_METHOD_MAX - rolledBaseCount))
      const rollCount = rolledBaseCount + rolledWardrobeCount
      let dice = null
      const overloadedSet = new Set()

      const backBtn = document.createElement('button')
      backBtn.className = 'status-roll-save-back'
      backBtn.setAttribute('data-touch-blocker-ignore', '')
      backBtn.textContent = '← Choose Method'
      backBtn.addEventListener('click', () => renderApproachPicker())

      const pips = document.createElement('div')
      pips.className = 'status-roll-save-pips'
      pips.setAttribute('data-touch-blocker-ignore', '')

      const armedHint = document.createElement('div')
      armedHint.className = 'status-roll-save-armed-hint'

      const rollBtn = document.createElement('button')
      rollBtn.className = 'status-roll-save-btn'
      rollBtn.textContent = 'Roll'
      rollBtn.setAttribute('data-touch-blocker-ignore', '')

      const diceWrap = document.createElement('div')
      diceWrap.className = 'status-roll-save-dice'

      const poolHint = document.createElement('div')
      poolHint.className = 'status-roll-save-pool-hint'

      const applyBtn = document.createElement('button')
      applyBtn.className = 'status-roll-save-btn apply'
      applyBtn.textContent = 'Apply vs Set'
      applyBtn.style.display = 'none'
      applyBtn.setAttribute('data-touch-blocker-ignore', '')

      const result = document.createElement('div')
      result.className = 'status-roll-save-result'
      result.style.display = 'none'

      // Static display of the printed 1-6 track and how many of those dice
      // (plus Wardrobe) are about to roll — no arming click, the pool
      // always rolls in full.
      const renderPips = () => {
        pips.innerHTML = ''
        if (wardrobeBonus > 0) {
          const badge = document.createElement('span')
          badge.className = 'status-roll-save-wardrobe-pip'
          badge.title = `Includes +${wardrobeBonus} from Wardrobe${wardrobeItems.length ? ` (${wardrobeItems.join(', ')})` : ''}`
          badge.textContent = `+${wardrobeBonus} 👕`
          pips.appendChild(badge)
        }
        for (let i = 0; i < 6; i++) {
          const slotNumber = i + 1
          const isUnlocked = slotNumber <= rating
          const isAvailable = isUnlocked && i < baseAvailable
          const isArmed = isAvailable && i < rolledBaseCount
          const pip = document.createElement('span')
          pip.className = `status-roll-save-pip${isUnlocked ? '' : ' locked'}${isArmed ? ' armed' : ''}${isUnlocked && !isAvailable ? ' spent' : ''}`
          pip.textContent = String(slotNumber)
          pips.appendChild(pip)
        }
        armedHint.textContent = rollCount <= 0
          ? (rating > 0 || wardrobeBonus > 0 ? 'Exhausted' : 'No dice')
          : `Rolling ${rollCount} ${rollCount === 1 ? 'die' : 'dice'}${rolledWardrobeCount > 0 ? ` (${rolledBaseCount} base + ${rolledWardrobeCount} Wardrobe)` : ''}`
        rollBtn.disabled = rollCount <= 0
      }

      rollBtn.addEventListener('click', () => {
        if (rollCount <= 0) return
        dice = rollMethodDice(rollCount)
        overloadedSet.clear()
        pips.style.display = 'none'
        armedHint.style.display = 'none'
        rollBtn.style.display = 'none'
        renderDiceChips()
        applyBtn.style.display = 'inline-flex'
        result.style.display = 'none'
      })

      // Overload doubles a die's face. No die Explodes, so this is the
      // only modifier a die's effective value ever gets.
      const effectiveValue = (value, index) => (overloadedSet.has(index) ? value * 2 : value)

      // Total is the single highest effective die, never a sum — see
      // domain/approachDice.ts. The Collapse "every roll" modifier (if any)
      // is added automatically, same as the React Method roller.
      const rawDieTotal = () => {
        if (!dice || dice.length === 0) return 0
        return Math.max(...dice.map((value, index) => effectiveValue(value, index)))
      }
      const currentTotal = () => rawDieTotal() + totalAll

      const renderDiceChips = () => {
        diceWrap.innerHTML = ''
        const values = (dice ?? []).map((value, index) => effectiveValue(value, index))
        const topValue = values.length ? Math.max(...values) : null
        ;(dice ?? []).forEach((value, index) => {
          const isTop = values[index] === topValue
          const isWardrobeDie = index >= rolledBaseCount
          // Only one die may be Overloaded per roll, same as the React
          // Approach die — and each pool (base vs Wardrobe) is only
          // spendable if that pool still has dice available.
          const poolAvailable = isWardrobeDie ? wardrobeAvailable : baseAvailable
          const canOverload = overloadedSet.size === 0 && poolAvailable > 0
          const chip = document.createElement('button')
          chip.className = `status-roll-save-chip${overloadedSet.has(index) ? ' overloaded' : ''}${isTop ? ' top' : ''}`
          chip.setAttribute('data-touch-blocker-ignore', '')
          chip.disabled = overloadedSet.has(index) || !canOverload
          chip.title = overloadedSet.has(index)
            ? 'Already Overloaded'
            : (overloadedSet.size > 0
              ? 'Only one die can be Overloaded per roll'
              : `Tap to Overload: double this die, spend 1 from the ${isWardrobeDie ? 'Wardrobe' : 'Method'} pool`)
          chip.textContent = `D${METHOD_DIE}: ${value}`
          if (overloadedSet.has(index)) {
            const tag = document.createElement('span')
            tag.className = 'status-roll-save-chip-tag doubled'
            tag.textContent = 'DOUBLED'
            chip.appendChild(tag)
          }
          chip.addEventListener('click', () => {
            if (overloadedSet.has(index) || overloadedSet.size > 0) return
            if (isWardrobeDie) {
              if (wardrobeAvailable < 1) return
              wardrobeSpent += 1
              writeWardrobeOverloadSpent(field, wardrobeSpent)
              wardrobeAvailable = Math.max(0, wardrobeBonus - wardrobeSpent)
            } else {
              if (baseAvailable < 1) return
              baseSpent += 1
              writeOverloadSpent(field, baseSpent)
              baseAvailable = Math.max(0, rating - baseSpent)
            }
            overloadedSet.add(index)
            renderDiceChips()
          })
          diceWrap.appendChild(chip)
        })
        const total = document.createElement('div')
        total.className = 'status-roll-save-total'
        total.textContent = totalAll !== 0
          ? `Total: ${currentTotal()} (${rawDieTotal()} die ${totalAll > 0 ? '+' : '−'} ${Math.abs(totalAll)} Collapse)`
          : `Total: ${currentTotal()}`
        diceWrap.appendChild(total)
        poolHint.textContent = `Overload pool remaining: ${baseAvailable}/${rating} base${wardrobeBonus > 0 ? `, ${wardrobeAvailable}/${wardrobeBonus} Wardrobe` : ''}`
      }

      applyBtn.addEventListener('click', () => {
        const total = currentTotal()
        const atRollTime = row.roll
        result.style.display = 'block'
        // The very first Save roll on a row just establishes/confirms the
        // Set — it never Decays it, pass or fail. Decay only kicks in from
        // the second roll onward.
        if (!row.firstRollDone) {
          row.firstRollDone = true
          persist()
          if (total >= atRollTime) {
            result.setAttribute('data-outcome', 'pass')
            result.textContent = `SAVED — rolled ${total} vs ${atRollTime}`
            markCleared(row)
          } else {
            result.setAttribute('data-outcome', 'fail')
            result.textContent = `First Save — rolled ${total} vs ${atRollTime}, no Decay yet`
          }
          renderRows()
          applyBtn.style.display = 'none'
          return
        }
        if (total >= atRollTime) {
          result.setAttribute('data-outcome', 'pass')
          result.textContent = `SAVED — rolled ${total} vs ${atRollTime}`
          markCleared(row)
        } else {
          // The Set drops to the amount the roll missed by (p36). The
          // amount the Set actually decreases by is algebraically equal to
          // the roll's own total (atRollTime - margin === total), so the
          // label shows `total`, not the margin.
          const margin = atRollTime - total
          row.roll = margin
          persist()
          target.textContent = `Set Roll: ${row.roll}`
          result.setAttribute('data-outcome', 'fail')
          result.textContent = `DECAYED -${total} — rolled ${total} vs ${atRollTime}, now ${row.roll}`
        }
        renderRows()
        applyBtn.style.display = 'none'
      })

      body.appendChild(backBtn)
      body.appendChild(pips)
      body.appendChild(armedHint)
      body.appendChild(rollBtn)
      body.appendChild(diceWrap)
      body.appendChild(poolHint)
      body.appendChild(applyBtn)
      body.appendChild(result)
      renderPips()
    }

    renderApproachPicker()
  }

  const renderRows = () => {
    rowsWrap.innerHTML = ''
    rows.forEach((row, idx) => {
      const rowEl = document.createElement('div')
      rowEl.className = 'status-roll-row'
      // Glow a row "new" (persists until the player gives it a name)
      // rather than pre-filling the Name field with placeholder text that
      // had to be deleted every time (see addSetRollRow in
      // chudVanillaBridge.ts, which now leaves row.name blank).
      const syncNewGlow = () => rowEl.classList.toggle('status-roll-row-new', !row.name.trim())
      syncNewGlow()

      const dirBtn = document.createElement('button')
      dirBtn.className = 'status-roll-direction'
      dirBtn.setAttribute('data-touch-blocker-ignore', '')
      dirBtn.style.setProperty('--hold-progress-ms', '500ms')
      const dirFill = document.createElement('span')
      dirFill.className = 'hold-progress-fill'
      dirFill.setAttribute('aria-hidden', 'true')
      const dirLabel = document.createElement('span')
      dirLabel.className = 'status-roll-direction-label'
      dirBtn.appendChild(dirFill)
      dirBtn.appendChild(dirLabel)
      const renderDir = () => {
        dirBtn.setAttribute('data-dir', row.direction)
        dirLabel.textContent = row.direction === 'out' ? 'TRGT' : 'YOU'
        dirBtn.title = row.direction === 'out' ? 'Applied by you to a Target' : 'Applied to You (long-press for Save/Decay)'
      }
      renderDir()
      // Quick tap toggles YOU/TRGT; a long press (on a YOU row) opens the
      // Save/Decay modal instead, so the page never jumps/reflows inline.
      let dirHoldTimer = null
      let dirLongPressed = false
      const DIR_HOLD_MS = 500
      const clearDirHold = () => {
        if (dirHoldTimer) { clearTimeout(dirHoldTimer); dirHoldTimer = null }
        dirBtn.removeAttribute('data-holding')
        dirFill.classList.remove('active')
      }
      dirBtn.addEventListener('pointerdown', (ev) => {
        if (ev.button === 2) return
        dirLongPressed = false
        clearDirHold()
        dirHoldTimer = setTimeout(() => {
          dirLongPressed = true
          clearDirHold()
          // No Dice Mode: the Save button/gesture is hidden — players
          // type their own Set Roll value and decide outcomes at the
          // table instead.
          if (row.direction === 'in' && !isNoDiceMode()) {
            openSaveModal(row, persist, renderRows, markCleared)
          }
        }, DIR_HOLD_MS)
        dirBtn.setAttribute('data-holding', '1')
        dirFill.classList.add('active')
      })
      dirBtn.addEventListener('pointerup', () => {
        clearDirHold()
        if (!dirLongPressed) {
          row.direction = row.direction === 'out' ? 'in' : 'out'
          renderDir()
          persist()
          renderRows()
        }
        dirLongPressed = false
      })
      ;['pointerleave', 'pointercancel'].forEach((evt) => {
        dirBtn.addEventListener(evt, () => { clearDirHold(); dirLongPressed = false })
      })

      const nameWrap = document.createElement('div')
      nameWrap.className = 'status-roll-name-wrap'

      const nameInput = document.createElement('input')
      nameInput.type = 'text'
      nameInput.className = 'status-roll-name-input'
      nameInput.placeholder = 'Effect…'
      nameInput.value = row.name
      nameInput.autocomplete = 'off'
      nameInput.setAttribute('data-touch-blocker-ignore', '')

      const suggestionsEl = document.createElement('div')
      suggestionsEl.className = 'status-roll-suggestions'
      suggestionsEl.style.display = 'none'

      const renderSuggestions = () => {
        const list = getSuggestions(nameInput.value)
        suggestionsEl.innerHTML = ''
        if (!nameInput.value.trim() || list.length === 0) {
          suggestionsEl.style.display = 'none'
          return
        }
        list.forEach((item) => {
          const option = document.createElement('div')
          option.className = 'status-roll-suggestion'
          option.textContent = item.name
          option.addEventListener('pointerdown', (ev) => {
            ev.preventDefault()
            row.name = item.name
            row.effect = item.effect
            nameInput.value = item.name
            effectInput.value = item.effect
            effectInput.readOnly = true
            effectInput.dataset.readonly = '1'
            autoGrowStatusRollEffect(effectInput)
            suggestionsEl.style.display = 'none'
            syncNewGlow()
            persist()
          })
          suggestionsEl.appendChild(option)
        })
        suggestionsEl.style.display = 'block'
      }

      const effectInput = document.createElement('textarea')
      effectInput.className = 'status-roll-effect'
      effectInput.rows = 1
      effectInput.setAttribute('data-touch-blocker-ignore', '')
      const exact = byName.get(normalizeName(row.name))
      if (exact) {
        row.effect = exact.effect
        effectInput.value = exact.effect
        effectInput.readOnly = true
        effectInput.dataset.readonly = '1'
      } else {
        effectInput.value = row.effect
        effectInput.readOnly = false
        effectInput.dataset.readonly = '0'
      }
      // Deferred so the textarea has its real rendered width/font before
      // measuring scrollHeight.
      setTimeout(() => autoGrowStatusRollEffect(effectInput), 0)

      nameInput.addEventListener('input', () => {
        row.name = nameInput.value
        syncNewGlow()
        const match = byName.get(normalizeName(row.name))
        if (match) {
          row.effect = match.effect
          effectInput.value = match.effect
          effectInput.readOnly = true
          effectInput.dataset.readonly = '1'
        } else {
          if (effectInput.readOnly) {
            row.effect = ''
            effectInput.value = ''
          }
          effectInput.readOnly = false
          effectInput.dataset.readonly = '0'
        }
        autoGrowStatusRollEffect(effectInput)
        renderSuggestions()
        persist()
      })

      nameInput.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          const first = getSuggestions(nameInput.value)[0]
          if (first) {
            ev.preventDefault()
            row.name = first.name
            row.effect = first.effect
            nameInput.value = first.name
            effectInput.value = first.effect
            effectInput.readOnly = true
            effectInput.dataset.readonly = '1'
            autoGrowStatusRollEffect(effectInput)
            suggestionsEl.style.display = 'none'
            syncNewGlow()
            persist()
          }
        }
      })

      nameInput.addEventListener('focus', () => renderSuggestions())
      nameInput.addEventListener('blur', () => {
        setTimeout(() => { suggestionsEl.style.display = 'none' }, 120)
      })

      effectInput.addEventListener('input', () => {
        if (effectInput.readOnly) return
        row.effect = effectInput.value
        autoGrowStatusRollEffect(effectInput)
        persist()
      })

      nameWrap.appendChild(nameInput)
      nameWrap.appendChild(suggestionsEl)

      const valueWrap = document.createElement('div')
      valueWrap.className = 'status-roll-value-wrap'
      const minus = document.createElement('button')
      minus.className = 'status-roll-value-btn'
      minus.textContent = '-'
      minus.setAttribute('data-touch-blocker-ignore', '')
      // Always-visible typeable field (handbook v12 p51-adjacent UX request):
      // the player can type the Set value directly instead of only
      // stepping it one at a time with -/+, same as the body-level Save
      // modal and the HUD HP card's direct-entry pattern.
      const val = document.createElement('input')
      val.type = 'number'
      val.inputMode = 'numeric'
      val.className = 'status-roll-value-input'
      val.min = '0'
      val.max = String(STATUS_ROLL_MAX)
      val.value = String(row.roll)
      val.setAttribute('data-touch-blocker-ignore', '')
      val.title = 'Type the Set value directly'
      const commitVal = () => {
        row.roll = clampStatusRoll(Math.round(Number(val.value)))
        val.value = String(row.roll)
        persist()
      }
      val.addEventListener('blur', commitVal)
      val.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') val.blur()
      })
      const plus = document.createElement('button')
      plus.className = 'status-roll-value-btn'
      plus.textContent = '+'
      plus.setAttribute('data-touch-blocker-ignore', '')

      minus.addEventListener('click', () => {
        row.roll = clampStatusRoll(row.roll - 1)
        val.value = String(row.roll)
        persist()
      })
      plus.addEventListener('click', () => {
        row.roll = clampStatusRoll(row.roll + 1)
        val.value = String(row.roll)
        persist()
      })

      valueWrap.appendChild(minus)
      valueWrap.appendChild(val)
      valueWrap.appendChild(plus)

      if (row.openValueEntry) {
        row.openValueEntry = false
        persist()
        // Deferred so the row is actually in the DOM first.
        setTimeout(() => { val.focus(); val.select() }, 0)
      }

      if (clearedRowIds.has(row.id)) {
        const clearedOverlay = document.createElement('div')
        clearedOverlay.className = 'status-roll-cleared-overlay'
        const clearedLabel = document.createElement('span')
        clearedLabel.className = 'status-roll-cleared-label'
        clearedLabel.textContent = 'CLEARED'
        const clearedHint = document.createElement('span')
        clearedHint.className = 'status-roll-cleared-hint'
        clearedOverlay.appendChild(clearedLabel)
        clearedOverlay.appendChild(clearedHint)
        clearedOverlay.title = 'Triple-tap to clear the Set'
        clearedOverlay.setAttribute('data-touch-blocker-ignore', '')
        let tapCount = 0
        let tapTimer = null
        const resetTaps = () => {
          tapCount = 0
          clearedHint.textContent = ''
          if (tapTimer) { clearTimeout(tapTimer); tapTimer = null }
        }
        clearedOverlay.addEventListener('click', () => {
          tapCount += 1
          if (tapTimer) clearTimeout(tapTimer)
          if (tapCount >= 3) {
            resetTaps()
            clearedRowIds.delete(row.id)
            row.roll = 0
            persist()
            renderRows()
            return
          }
          clearedHint.textContent = `${tapCount}/3`
          // Mirrors the Approach-dice pip auto-revert window: an
          // unfinished triple-tap resets after 30s of inactivity.
          tapTimer = setTimeout(resetTaps, 30000)
        })
        // Covers the whole row (not just the value) so it's unmissable.
        rowEl.appendChild(clearedOverlay)
      }

      const clearBtn = document.createElement('button')
      clearBtn.className = 'status-roll-clear'
      clearBtn.setAttribute('data-touch-blocker-ignore', '')
      const clearProgress = document.createElement('span')
      clearProgress.className = 'status-roll-clear-progress'
      const clearIcon = document.createElement('span')
      clearIcon.className = 'status-roll-clear-icon'
      clearIcon.textContent = 'X'
      clearBtn.appendChild(clearProgress)
      clearBtn.appendChild(clearIcon)

      let holdTimer = null
      let holdTick = null
      const HOLD_MS = 700
      const clearHold = () => {
        if (holdTimer) { clearTimeout(holdTimer); holdTimer = null }
        if (holdTick) { clearInterval(holdTick); holdTick = null }
        clearProgress.style.width = '0%'
      }
      clearBtn.addEventListener('pointerdown', (ev) => {
        ev.preventDefault()
        const started = Date.now()
        holdTick = setInterval(() => {
          const pct = Math.min(100, ((Date.now() - started) / HOLD_MS) * 100)
          clearProgress.style.width = `${pct}%`
        }, 30)
        holdTimer = setTimeout(() => {
          clearHold()
          rows.splice(idx, 1)
          renderRows()
          persist()
        }, HOLD_MS)
      })
      ;['pointerup', 'pointerleave', 'pointercancel'].forEach((evt) => {
        clearBtn.addEventListener(evt, clearHold)
      })

      // Two rows (less cramped than one, handbook UX request): DIR, Name
      // and Set on top; Effect and Clear below.
      const mainRow = document.createElement('div')
      mainRow.className = 'status-roll-row-main'
      mainRow.appendChild(dirBtn)
      mainRow.appendChild(nameWrap)
      mainRow.appendChild(valueWrap)

      const bottomRow = document.createElement('div')
      bottomRow.className = 'status-roll-row-bottom'
      bottomRow.appendChild(effectInput)
      bottomRow.appendChild(clearBtn)

      rowEl.appendChild(mainRow)
      rowEl.appendChild(bottomRow)
      rowsWrap.appendChild(rowEl)
    })
    addBtn.disabled = rows.length >= STATUS_ROLL_MAX_ROWS
  }

  addBtn.addEventListener('click', () => {
    if (rows.length >= STATUS_ROLL_MAX_ROWS) return
    rows.push(newRow())
    renderRows()
    persist()
  })

  renderRows()

  window.addEventListener('storage', (ev) => {
    if (ev.key !== STATUS_ROLLS_KEY) return
    rows = hydrateRows(readStatusRolls())
    renderRows()
  })

  return container
}

function buildMeterRow(def, getMeters, setMeters) {
  const row = document.createElement('div')
  row.className = 'chud-meter-row'
  row.dataset.meter = def.key
  row.style.setProperty('--meter-accent', def.accent)

  const fill = document.createElement('div')
  fill.className = 'chud-meter-fill'
  const label = document.createElement('span')
  label.className = 'chud-meter-label'
  label.textContent = def.label
  const value = document.createElement('span')
  value.className = 'chud-meter-value'

  row.appendChild(fill)
  row.appendChild(label)
  row.appendChild(value)

  const update = () => {
    const meters = getMeters()
    const v = clamp(meters[def.key] ?? 0)
    value.textContent = v
    fill.style.width = `${(v / MAX_VALUE) * 100}%`
  }

  const change = (delta) => {
    const meters = getMeters()
    const next = { ...meters, [def.key]: clamp((meters[def.key] ?? 0) + delta) }
    if (next[def.key] === meters[def.key]) return
    setMeters(next)
    update()
  }

  let timer = null
  let longPress = false
  const clearTimer = () => { if (timer) { clearTimeout(timer); timer = null } }

  row.addEventListener('pointerdown', (ev) => {
    if (ev.button === 2) return
    longPress = false
    clearTimer()
    timer = setTimeout(() => { longPress = true; change(-1) }, 520)
  })
  row.addEventListener('pointerup', (ev) => {
    if (ev.button === 2) return
    if (timer) clearTimer()
    if (!longPress) change(+1)
    longPress = false
  })
  ;['pointerleave','pointercancel'].forEach((eventName) => {
    row.addEventListener(eventName, () => { clearTimer(); longPress = false })
  })
  row.addEventListener('contextmenu', (ev) => {
    ev.preventDefault()
    change(-1)
  })

  return { row, update }
}

function buildBrokenScreenOverlay(getMeters) {
  const overlay = document.createElement('div')
  overlay.className = 'broken-screen-overlay'
  overlay.setAttribute('aria-hidden', 'true')

  const glow = document.createElement('div')
  glow.className = 'broken-screen-glow'
  overlay.appendChild(glow)

  const glitch = document.createElement('div')
  glitch.className = 'broken-screen-glitch'
  overlay.appendChild(glitch)

  const scan = document.createElement('div')
  scan.className = 'broken-screen-scan'
  overlay.appendChild(scan)

  // A handful of horizontal bands that intermittently black out / shift,
  // simulating a glitching, physically-cracked display.
  const bandCount = 7
  for (let i = 0; i < bandCount; i++) {
    const band = document.createElement('div')
    band.className = 'broken-screen-band'
    band.style.top = `${(i / bandCount) * 100}%`
    band.style.height = `${100 / bandCount}%`
    band.style.animationDelay = `${(Math.random() * 4).toFixed(2)}s`
    band.style.animationDuration = `${(3 + Math.random() * 2.5).toFixed(2)}s`
    overlay.appendChild(band)
  }

  document.body.appendChild(overlay)

  let active = false
  const update = () => {
    const collapse = clamp(getMeters().collapse ?? 0)
    const next = collapse >= readCollapseLimit()
    if (next === active) return
    active = next
    overlay.classList.toggle('active', active)
  }

  return { update }
}

function mountMeters() {
  const root = document.getElementById('root')
  if (!root) return false
  const panel = root.querySelector('.panel')
  if (!panel) return false
  if (panel.querySelector('.gcm')) return true

  const getMeters = () => readMeters()
  const setMeters = (next) => writeMeters(next)

  // Grit/Collapse meter is extracted from Global Meters and mounted at its
  // own anchor below Gear Mgmt (see chud-gcm-anchor below). Global Meters
  // (Record/Influence) box has been removed entirely.
  const gcm = buildGritCollapseMeter(getMeters, setMeters)

  // Set Rolls (Status Effects) mounts inside the HP box, directly below the
  // HP bar. Combat box (CR/FR) has been removed entirely; CR/FR now render
  // read-only on the standalone AAG page, outside this iframe. Page 2
  // (including Damage die) also lives on the AAG page. Wallet + Reps now
  // live on the standalone MGR page. Reaction Tokens, the action/reaction
  // Queue, and the Chip Sync toggle have all been removed (player side).
  const statusRollsPanel = buildStatusRollsPanel()
  const setRollsAnchor = panel.querySelector('#chud-setrolls-anchor')
  if (setRollsAnchor) {
    setRollsAnchor.insertAdjacentElement('afterend', statusRollsPanel)
  } else {
    panel.appendChild(statusRollsPanel)
  }
  const gcmAnchor = panel.querySelector('#chud-gcm-anchor')
  if (gcmAnchor) {
    gcmAnchor.insertAdjacentElement('afterend', gcm.container)
  } else {
    panel.appendChild(gcm.container)
  }

  const refreshAll = () => { gcm.update() }
  refreshAll()

  window.addEventListener('storage', (ev) => {
    if (ev.key === STORAGE_KEY) refreshAll()
    // Resolving the "grit reached 0" notification from the outer app's
    // header bell (a different window) needs to unlock the Grit control here.
    if (ev.key === NOTIFICATIONS_KEY) gcm.update()
    // The Collapse Limit stepper (AAG Modifiers page) can change the skull
    // marker's position/severity tiers from a different tab/window.
    if (ev.key === CHUD_STATE_KEY) gcm.update()
  })

  return true
}

function initMeters() {
  createStyles()
  const brokenScreen = buildBrokenScreenOverlay(readMeters)
  brokenScreenRef = brokenScreen
  brokenScreen.update()
  window.addEventListener('storage', (ev) => {
    if (ev.key === STORAGE_KEY) brokenScreen.update()
    if (ev.key === CHUD_STATE_KEY) brokenScreen.update()
  })
  const tryMount = () => {
    if (mountMeters()) return true
    return false
  }
  if (tryMount()) return
  const observer = new MutationObserver(() => { if (tryMount()) observer.disconnect() })
  observer.observe(document.body, { childList: true, subtree: true })
}

document.addEventListener('DOMContentLoaded', () => {
  try {
    initMeters()
  } catch (err) {
    console.warn('chud-meters: init failed', err)
  }
})
