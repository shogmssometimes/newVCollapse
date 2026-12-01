import React, { useEffect, useState } from 'react';
import { useUndoToast } from '../components/UndoToast';

const NOTES_STORAGE_KEY = 'collapse.notes.v1';

type NoteModule = {
  id: string;
  title: string;
  content: string;
  collapsed: boolean;
};

const createModule = (overrides?: Partial<NoteModule>): NoteModule => ({
  id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  title: '',
  content: '',
  collapsed: true,
  ...overrides,
});

// Show/hide icon for a note module — plain eye when visible, eye-slash when
// hidden. Replaces the old 🚫/👁 emoji pair, which read as "blocked/delete"
// rather than "show/hide".
function EyeIcon({ crossedOut }: { crossedOut: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="2" />
      {crossedOut && (
        <line x1="2" y1="21" x2="22" y2="3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      )}
    </svg>
  );
}

function loadSavedNotes(key: string = NOTES_STORAGE_KEY): NoteModule[] {
  if (typeof window === 'undefined') return [createModule({ title: 'Notes' })];
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [createModule({ title: 'Notes' })];
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.every((item) => item && typeof item === 'object')) {
        return parsed.map((item) => ({
          id: typeof item.id === 'string' ? item.id : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          title: typeof item.title === 'string' ? item.title : 'Untitled',
          content: typeof item.content === 'string' ? item.content : '',
          collapsed: typeof item.collapsed === 'boolean' ? item.collapsed : true,
        }));
      }
    } catch {
      // not JSON, fall through to legacy string content
    }
    return [createModule({ title: 'Notes', content: raw })];
  } catch {
    return [createModule({ title: 'Notes' })];
  }
}

export default function NotesPage({ storageKey = NOTES_STORAGE_KEY }: { storageKey?: string } = {}) {
  const [modules, setModules] = useState<NoteModule[]>(() => loadSavedNotes(storageKey));

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(modules));
    } catch {
      // ignore write failures
    }
  }, [modules, storageKey]);

  const updateModule = (id: string, updates: Partial<NoteModule>) => {
    setModules((prev) => prev.map((module) => (module.id === id ? { ...module, ...updates } : module)));
  };

  const moveModule = (index: number, direction: 'up' | 'down') => {
    setModules((prev) => {
      const next = [...prev];
      const target = direction === 'up' ? index - 1 : index + 1;
      if (target < 0 || target >= next.length) return next;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const { toast, showUndo } = useUndoToast();

  const deleteModule = (id: string) => {
    setModules((prev) => {
      if (prev.length <= 1) return prev;
      const idx = prev.findIndex((module) => module.id === id);
      if (idx === -1) return prev;
      const removed = prev[idx];
      const next = prev.filter((module) => module.id !== id);
      showUndo(`Deleted "${removed.title || 'Untitled'}"`, () => {
        setModules((cur) => {
          const restored = [...cur];
          restored.splice(Math.min(idx, restored.length), 0, removed);
          return restored;
        });
      });
      return next;
    });
  };

  const toggleCollapsed = (id: string) => {
    setModules((prev) => prev.map((module) => (module.id === id ? { ...module, collapsed: !module.collapsed } : module)));
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 style={{ margin: '0', fontSize: '3rem', letterSpacing: '0.06em' }}>NOTES</h1>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', padding: '0 0 2rem 0' }}>
        {modules.map((module, index) => (
          <div
            key={module.id}
            style={{
              borderRadius: 16,
              border: '1px solid rgba(255,255,255,0.12)',
              background: 'rgba(255,255,255,0.04)',
              padding: '14px 14px 12px',
              display: 'grid',
              gap: '10px',
            }}
          >
            <div style={{ display: 'grid', gap: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => toggleCollapsed(module.id)}
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 12,
                    border: '1px solid rgba(255,255,255,0.18)',
                    background: 'rgba(255,255,255,0.06)',
                    display: 'grid',
                    placeItems: 'center',
                    color: module.collapsed ? '#ff8a80' : '#63ffb1',
                    cursor: 'pointer',
                    userSelect: 'none',
                    flexShrink: 0,
                  }}
                  aria-pressed={!module.collapsed}
                  aria-label={module.collapsed ? 'Show note' : 'Hide note'}
                  title={module.collapsed ? 'Show note' : 'Hide note'}
                >
                  <EyeIcon crossedOut={module.collapsed} />
                </button>
                <input
                  value={module.title}
                  onChange={(event) => updateModule(module.id, { title: event.target.value })}
                  placeholder="Module Title"
                  style={{
                    flex: 1,
                    minWidth: 160,
                    borderRadius: 10,
                    border: '1px solid rgba(255,255,255,0.16)',
                    background: 'rgba(255,255,255,0.06)',
                    color: 'inherit',
                    padding: '10px 12px',
                    // 16px minimum keeps iOS Safari from auto-zooming on focus.
                    fontSize: '16px',
                    outline: 'none',
                  }}
                />
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => moveModule(index, 'up')}
                    disabled={index === 0}
                    style={{
                      borderRadius: 10,
                      border: '1px solid rgba(255,255,255,0.12)',
                      background: 'rgba(255,255,255,0.06)',
                      color: 'inherit',
                      padding: '8px 10px',
                      cursor: index === 0 ? 'not-allowed' : 'pointer',
                    }}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    onClick={() => moveModule(index, 'down')}
                    disabled={index === modules.length - 1}
                    style={{
                      borderRadius: 10,
                      border: '1px solid rgba(255,255,255,0.12)',
                      background: 'rgba(255,255,255,0.06)',
                      color: 'inherit',
                      padding: '8px 10px',
                      cursor: index === modules.length - 1 ? 'not-allowed' : 'pointer',
                    }}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteModule(module.id)}
                    disabled={modules.length <= 1}
                    style={{
                      borderRadius: 10,
                      border: '1px solid rgba(255,80,80,0.4)',
                      background: 'rgba(255,80,80,0.08)',
                      color: modules.length <= 1 ? 'rgba(255,255,255,0.35)' : '#ff8a80',
                      padding: '8px 12px',
                      cursor: modules.length <= 1 ? 'not-allowed' : 'pointer',
                    }}
                  >
                    Delete
                  </button>
                </div>
              </div>
              {!module.collapsed && (
                <textarea
                  value={module.content}
                  onChange={(event) => updateModule(module.id, { content: event.target.value })}
                  placeholder="Write notes for this module..."
                  style={{
                    width: '100%',
                    minHeight: 180,
                    resize: 'vertical',
                    borderRadius: 14,
                    border: '1px solid rgba(255,255,255,0.12)',
                    background: 'rgba(255,255,255,0.04)',
                    color: 'inherit',
                    padding: '12px',
                    // 16px minimum keeps iOS Safari from auto-zooming on focus.
                    fontSize: '16px',
                    fontFamily: 'inherit',
                    lineHeight: 1.5,
                    outline: 'none',
                  }}
                />
              )}
              {module.collapsed && (
                <div style={{ color: 'rgba(255,255,255,0.55)', fontSize: '0.88rem', padding: '8px 12px', borderRadius: 12, background: 'rgba(255,255,255,0.02)', border: '1px dashed rgba(255,255,255,0.08)' }}>
                  Tap the icon above to show this note.
                </div>
              )}
            </div>
          </div>
        ))}

        <button
          type="button"
          onClick={() => setModules((prev) => [...prev, createModule()])}
          style={{
            borderRadius: 14,
            border: '1px solid rgba(99,255,177,0.4)',
            background: 'rgba(99,255,177,0.08)',
            color: '#63ffb1',
            padding: '12px 16px',
            alignSelf: 'flex-start',
            cursor: 'pointer',
          }}
        >
          Add new module
        </button>
      </div>
      {toast}
    </div>
  );
}
