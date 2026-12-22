import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { MenuBar } from '../workspace/MenuBar';
import { Toolbar } from '../workspace/Toolbar';
import { LibraryPanel } from '../workspace/LibraryPanel';
import { PropertiesPanel } from '../workspace/PropertiesPanel';
import { BottomPanel } from '../workspace/BottomPanel';
import { StatusBar } from '../workspace/StatusBar';
import { Dialogs } from '../workspace/Dialogs';
import { Viewport2D } from '../viewport-2d/Viewport2D';
import { store, useStore, setView, resolveTheme, saveThemePref, log } from '../state/store';
import { dispatchCommand, keyCombo, loadShortcuts } from '../input-system/input';
import { autosave, readAutosave } from './file-ops';
import { isDirty } from '../history/history';
import { Icon } from '../components/Icon';
import { ErrorBoundary } from '../components/ErrorBoundary';

// Three.js and the 3D scene load on first use, so the 2D workspace starts faster.
const Viewport3D = lazy(() => import('../viewport-3d/Viewport3D').then((m) => ({ default: m.Viewport3D })));

const StartScreen = lazy(() => import('../education/StartScreen').then((m) => ({ default: m.StartScreen })));

function Splitter({ dir, onDrag }: { dir: 'x' | 'y'; onDrag: (delta: number) => void }) {
  const last = useRef<number | null>(null);
  return (
    <div
      className={`splitter splitter-${dir}`}
      role="separator"
      aria-orientation={dir === 'x' ? 'vertical' : 'horizontal'}
      onPointerDown={(e) => {
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        last.current = dir === 'x' ? e.clientX : e.clientY;
      }}
      onPointerMove={(e) => {
        if (last.current === null) return;
        const v = dir === 'x' ? e.clientX : e.clientY;
        onDrag(v - last.current);
        last.current = v;
      }}
      onPointerUp={() => (last.current = null)}
    />
  );
}

/** Hint on an empty drawing once the start screen has been left. */
function EmptyHint() {
  const empty = useStore((s) => Object.keys(s.project.components).length === 0 && Object.keys(s.project.rooms).length === 0 && Object.keys(s.project.annotations).length === 0);
  const tool = useStore((s) => s.tool);
  const type = useStore((s) => s.project.type);
  if (!empty || tool === 'place') return null;
  return (
    <div className="welcome" role="note">
      <h2>Empty drawing</h2>
      <p>{type === 'installation' ? 'Draw rooms (O), place a distribution board and devices from the library, then create circuits (C).' : 'Pick a part from the library, click to place it, then draw wires (W) between pins. With a source and a ground connected, the circuit runs by itself.'}</p>
      <div className="btn-row">
        <button className="btn" onClick={() => store.set({ start: true })}>
          <Icon name="home" /> Start screen
        </button>
      </div>
    </div>
  );
}

function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.level}`}>
          {t.text}
        </div>
      ))}
    </div>
  );
}

/** Narrow screens (tablets in portrait, phones): side panels become drawers over the canvas. */
const COMPACT_QUERY = '(max-width: 1099px)';
function useCompact(): boolean {
  const [compact, setCompact] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(COMPACT_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(COMPACT_QUERY);
    if (!mq) return;
    const on = () => setCompact(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return compact;
}

export function App() {
  const view = useStore((s) => s.view);
  const compact = useCompact();
  // account server (optional): who is signed in, and one-time links from e-mails (#verify= / #reset=)
  useEffect(() => {
    const handleLink = async () => {
      if (!/^#(verify|reset)=/.test(location.hash)) return;
      const api = await import('../account/api');
      const { takeLinkToken, openReset } = await import('../account/AccountDialogs');
      const l = takeLinkToken();
      if (!l) return;
      if (l.kind === 'reset') openReset(l.token);
      else
        api.api('POST', '/api/auth/verify', { token: l.token }).then(
          () => { log('info', 'E-mail address confirmed. You can sign in now.', true); store.set({ dialog: 'account' }); },
          (e: Error) => log('error', e.message, true),
        );
    };
    void import('../account/api').then((api) => api.refreshAccount()).then(handleLink);
    // a link opened in a tab where the app is already running only changes the hash
    const onHash = () => void handleLink();
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  // entering compact mode starts with the canvas visible; panels open as drawers on demand
  useEffect(() => {
    if (compact) setView({ left: false, right: false, bottom: window.innerHeight > 700 && store.get().view.bottom });
  }, [compact]);
  const theme = view.theme;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // the theme choice is saved; 'system' follows the operating system while the app is open
  const themePref = view.themePref;
  useEffect(() => {
    saveThemePref(themePref);
    setView({ theme: resolveTheme(themePref) });
    if (themePref !== 'system' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const on = () => setView({ theme: resolveTheme('system') });
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [themePref]);

  // keyboard → shared command system
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (store.get().dialog && e.key !== 'Escape') return;
      const combo = keyCombo(e);
      const cmd = loadShortcuts()[combo];
      if (!cmd) return;
      e.preventDefault();
      dispatchCommand(cmd, 'mouse');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // autosave every 20 s when there are unsaved changes; offer recovery at start-up
  useEffect(() => {
    const a = readAutosave();
    if (a && Object.keys(a.project.components).length) store.set({ dialog: 'recovery' });
    let last = store.get().project;
    const id = setInterval(() => {
      const p = store.get().project;
      if (p !== last && isDirty()) {
        autosave();
        last = p;
      }
    }, 20000);
    const before = (e: BeforeUnloadEvent) => {
      if (isDirty()) {
        autosave();
        e.preventDefault();
      }
    };
    window.addEventListener('beforeunload', before);
    return () => {
      clearInterval(id);
      window.removeEventListener('beforeunload', before);
    };
  }, []);

  const fs = view.fullscreen;
  const start = useStore((s) => s.start && s.tool !== 'place');
  const showLeft = view.left && !fs;
  const showRight = view.right && !fs;
  const showBottom = view.bottom && !fs;
  return (
    <div className={`app ${fs ? 'fullscreen' : ''}${compact ? ' compact' : ''}`}>
      {!fs && <ErrorBoundary area="Menu" compact><MenuBar /></ErrorBoundary>}
      {!fs && <ErrorBoundary area="Toolbar" compact><Toolbar /></ErrorBoundary>}
      <div className="workspace" style={{ gridTemplateColumns: compact ? '1fr' : `${showLeft ? `${view.leftWidth}px 4px` : ''} 1fr ${showRight ? `4px ${view.rightWidth}px` : ''}` }}>
        {compact && (showLeft || showRight) && <div className="drawer-backdrop" onClick={() => setView({ left: false, right: false })} />}
        {showLeft && <div className={compact ? 'drawer drawer-left' : 'contents'}><ErrorBoundary area="Component library"><LibraryPanel /></ErrorBoundary></div>}
        {showLeft && !compact && <Splitter dir="x" onDrag={(d) => setView({ leftWidth: Math.min(480, Math.max(180, store.get().view.leftWidth + d)) })} />}
        <div className="center" style={{ gridTemplateRows: `1fr ${showBottom ? `4px ${view.bottomHeight}px` : ''}` }}>
          <div className={`viewports mode-${view.mode}`}>
            {(view.mode === '2d' || view.mode === 'split') && (
              <div className={`vp-wrap ${view.active === '2d' && view.mode === 'split' ? 'active' : ''}`}>
                <ErrorBoundary area="2D view"><Viewport2D /></ErrorBoundary>
                <EmptyHint />
              </div>
            )}
            {(view.mode === '3d' || view.mode === 'split') && (
              <div className={`vp-wrap ${view.active === '3d' && view.mode === 'split' ? 'active' : ''}`}>
                <Suspense fallback={<div className="viewport loading-3d" role="status">Loading 3D view…</div>}>
                  <ErrorBoundary area="3D view"><Viewport3D /></ErrorBoundary>
                </Suspense>
              </div>
            )}
            {fs && (
              <button className="exit-fs btn btn-sm" onClick={() => setView({ fullscreen: false })}>
                Exit full screen (F11)
              </button>
            )}
          </div>
          {showBottom && <Splitter dir="y" onDrag={(d) => setView({ bottomHeight: Math.min(600, Math.max(120, store.get().view.bottomHeight - d)) })} />}
          {showBottom && <ErrorBoundary area="Output panel"><BottomPanel /></ErrorBoundary>}
          {start && <ErrorBoundary area="Start screen"><Suspense fallback={null}><StartScreen /></Suspense></ErrorBoundary>}
        </div>
        {showRight && !compact && <Splitter dir="x" onDrag={(d) => setView({ rightWidth: Math.min(520, Math.max(220, store.get().view.rightWidth - d)) })} />}
        {showRight && <div className={compact ? 'drawer drawer-right' : 'contents'}><ErrorBoundary area="Properties panel"><PropertiesPanel /></ErrorBoundary></div>}
      </div>
      {!fs && <ErrorBoundary area="Status bar" compact><StatusBar /></ErrorBoundary>}
      <ErrorBoundary area="Dialog"><Dialogs /></ErrorBoundary>
      <Toasts />
    </div>
  );
}
