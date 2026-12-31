'use client';

// components/questline/QuestlineApp.tsx
// The shell: wires TanStack Query sync + engine results to the map, HUD, drawers, modals, toast and effects.

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useAuthSession } from '@/lib/client/useAuthSession';
import { useQuestlineSync } from '@/lib/client/useQuestlineSync';
import { totalXp } from '@/lib/questline/engine';
import { chime, confetti, fanfare, floatXp } from '@/lib/questline/fx';
import type { QuestlineAppProps } from '@/lib/questline/types';
import ActivityDrawer from './ActivityDrawer';
import AuthModal from './AuthModal';
import Drawer from './Drawer';
import Hud from './Hud';
import MapCanvas from './MapCanvas';
import WorldModal from './WorldModal';
import { useViewport } from './useViewport';
import './questline.css';

const noop = () => () => {};
/** false on the server and during hydration, true afterwards. */
const useIsClient = () => useSyncExternalStore(noop, () => true, () => false);

export default function QuestlineApp({ fontClass = '', initialWorldId }: QuestlineAppProps) {
  const ready = useIsClient();
  const router = useRouter();
  const vp = useViewport();

  const [sel, setSel] = useState<string | null>(null);
  const [builder, setBuilder] = useState(false);
  const [worldModalOpen, setWorldModalOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [toast, setToast] = useState('');
  const [trackedInitialWorldId, setTrackedInitialWorldId] = useState(initialWorldId);
  const [deletedActiveWorld, setDeletedActiveWorld] = useState(false);
  const toastTimer = useRef<number>(0);
  const appliedInitialWorldRef = useRef<string | undefined>(undefined);

  if (initialWorldId !== trackedInitialWorldId) {
    setTrackedInitialWorldId(initialWorldId);
    setDeletedActiveWorld(false);
    setSel(null);
    setWorldModalOpen(false);
    setActivityOpen(false);
  }

  const say = useCallback((msg: string) => {
    setToast(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 2200);
  }, []);

  const onLevelIdResolved = useCallback((tempId: string, serverId: string) => {
    setSel((prev) => (prev === tempId ? serverId : prev));
  }, []);

  const authQuery = useAuthSession();
  const syncMode = authQuery.data?.mode === 'guest' ? 'guest' : 'server';

  const sync = useQuestlineSync({
    mode: syncMode,
    enabled: !authQuery.isPending,
    onErrorToast: say,
    onLevelIdResolved,
  });

  const {
    state,
    isLoading,
    isFetching,
    setWorld,
    toggleSound,
    toggleTask,
    addTask,
    updateTask,
    removeTask,
    updateLevel,
    toggleDep,
    moveLevel,
    addChild,
    removeLevel,
    createNewWorld,
    updateWorldInfo,
    removeWorld,
    resetAll,
  } = sync;

  const worlds = useMemo(() => state?.worlds ?? [], [state?.worlds]);
  const requestedWorld = initialWorldId
    ? worlds.find((w) => w.id === initialWorldId)
    : undefined;
  const world = worlds.find((w) => w.id === state?.cur) ?? requestedWorld ?? worlds[0];
  const worldMissing = Boolean(
    initialWorldId && !deletedActiveWorld && !isLoading && !isFetching && !requestedWorld,
  );

  const xp = useMemo(() => totalXp(worlds), [worlds]);
  const selected = world?.levels.find((l) => l.id === sel) ?? null;
  const streak = state?.streak ?? 0;
  const days = state?.days ?? {};
  const log = state?.log ?? [];
  const activity = state?.activity ?? [];
  const sound = state?.sound ?? true;

  /* Apply initialWorldId at most once per visit on /worlds/[worldId] */
  useEffect(() => {
    if (!ready || !initialWorldId || !state) return;
    if (appliedInitialWorldRef.current === initialWorldId) return;
    if (!requestedWorld) return;
    appliedInitialWorldRef.current = initialWorldId;
    if (state.cur !== requestedWorld.id) {
      setWorld(requestedWorld.id);
    }
  }, [ready, initialWorldId, requestedWorld, state, setWorld]);

  /* Reset transient UI state when Next.js <Activity> hides the route */
  const centeredVisitRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    return () => {
      centeredVisitRef.current = null;
      appliedInitialWorldRef.current = undefined;
      setSel(null);
      setWorldModalOpen(false);
      setActivityOpen(false);
    };
  }, []);

  /* Initial centering once per active world/route visit */
  useEffect(() => {
    if (!ready || isLoading || !world) return;
    if (
      initialWorldId &&
      centeredVisitRef.current === null &&
      requestedWorld &&
      world.id !== requestedWorld.id
    ) {
      return;
    }
    const visitKey = initialWorldId ?? '__root__';
    if (centeredVisitRef.current === visitKey) return;
    centeredVisitRef.current = visitKey;
    const raf = requestAnimationFrame(() => vp.centerActive(world.levels));
    return () => cancelAnimationFrame(raf);
  }, [ready, isLoading, world, initialWorldId, requestedWorld, vp]);

  /* Keep active level centred on resize / rotation (debounced) */
  const levelsRef = useRef(world?.levels ?? []);
  const selRef = useRef(sel);
  const worldModalRef = useRef(worldModalOpen);
  const activityOpenRef = useRef(activityOpen);
  useEffect(() => {
    levelsRef.current = world?.levels ?? [];
    selRef.current = sel;
    worldModalRef.current = worldModalOpen;
    activityOpenRef.current = activityOpen;
  });

  useEffect(() => {
    let t = 0;
    const onResize = () => {
      window.clearTimeout(t);
      t = window.setTimeout(() => {
        const active = document.activeElement;
        if (selRef.current != null || worldModalRef.current || activityOpenRef.current) return;
        if (active && /INPUT|TEXTAREA|SELECT/.test(active.tagName)) return;
        vp.centerActive(levelsRef.current);
      }, 150);
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.clearTimeout(t);
    };
  }, [vp]);

  /* Keyboard shortcuts: Esc precedence (WorldModal -> ActivityDrawer -> Drawer) & F recenter */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = !!target && /INPUT|TEXTAREA|SELECT/.test(target.tagName);

      if (e.key === 'Escape') {
        if (worldModalRef.current) {
          e.preventDefault();
          setWorldModalOpen(false);
          return;
        }
        if (activityOpenRef.current) {
          e.preventDefault();
          setActivityOpen(false);
          return;
        }
        if (!typing && selRef.current !== null) {
          setSel(null);
        }
        return;
      }

      if (typing) return;
      if (worldModalRef.current || activityOpenRef.current || selRef.current !== null) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'f' || e.key === 'F') {
        vp.centerActive(levelsRef.current);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [vp]);

  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  /* ---------- handlers ---------- */

  const onOpenLevel = (id: string) => {
    setActivityOpen(false);
    setSel(id);
  };

  const onOpenActivity = () => {
    setSel(null);
    setActivityOpen(true);
  };

  const onToggle = (levelId: string, taskId: string, checkbox: HTMLInputElement) => {
    if (!world) return;
    const from = checkbox.getBoundingClientRect();
    const res = toggleTask(levelId, taskId);
    if (!res) return;

    if (res.taskDone) {
      chime(sound);
      floatXp('+10 XP', from);
    }
    for (const c of res.cleared) {
      const lvl = world.levels.find((l) => l.id === c.id);
      if (lvl) {
        const p = vp.screenOf(lvl);
        confetti(p.x, p.y, c.boss ? 90 : 45);
      }
      fanfare(sound);
      window.setTimeout(() => floatXp(`+${c.bounty} XP`, from), 350);
    }
    if (res.cleared.length) {
      say(res.cleared.some((c) => c.boss) ? 'Boss defeated!' : 'Level cleared!');
    } else if (res.unlocked.length) {
      say('Unlocked: ' + res.unlocked.map((u) => u.title).join(', '));
    } else if (!res.taskDone) {
      const level = world.levels.find((l) => l.id === levelId);
      if (level && level.tasks.some((t) => !t.done)) {
        say('Level reopened — task unchecked');
      }
    }
  };

  const onWorld = (id: string) => {
    setWorld(id);
    setSel(null);
    if (initialWorldId && id !== initialWorldId) {
      router.push(`/worlds/${encodeURIComponent(id)}`);
    }
    const next = worlds.find((w) => w.id === id);
    if (next) requestAnimationFrame(() => vp.fit(next.levels));
  };

  const onAddChild = (parentId: string) => {
    if (!world) return;
    const id = addChild(parentId, world.id);
    if (id) {
      setActivityOpen(false);
      setSel(id);
    }
  };

  const onRemove = (id: string) => {
    removeLevel(id);
    setSel(null);
  };

  const onReset = async () => {
    if (!window.confirm('Reset all worlds, XP and streak? This cannot be undone.')) return;
    const next = await resetAll();
    setSel(null);
    if (next) {
      const nextWorld = next.worlds.find((w) => w.id === next.cur) ?? next.worlds[0];
      if (initialWorldId && !next.worlds.some((w) => w.id === initialWorldId)) {
        setDeletedActiveWorld(true);
        router.push(nextWorld ? `/worlds/${encodeURIComponent(nextWorld.id)}` : '/');
      }
      if (nextWorld) {
        requestAnimationFrame(() => vp.centerActive(nextWorld.levels));
      }
      say('Workspace reset');
    }
  };

  const toggleBuilder = () => {
    const next = !builder;
    setBuilder(next);
    say(next ? 'Builder: drag nodes, tap + to branch' : 'Builder off');
  };

  if (!ready) {
    return <div className={`ql ${fontClass}`} data-w="forest" />;
  }

  if (worldMissing) {
    return (
      <div className={`ql ${fontClass}`} data-w="forest">
        <div className="ql-notfound" role="alert">
          <h1>🗺️ World not found</h1>
          <p>
            The world <code>{initialWorldId}</code> does not exist or may have been deleted.
          </p>
          <Link href="/" className="ql-link-btn on">
            Back to Questline
          </Link>
        </div>
      </div>
    );
  }

  if (!world) {
    return (
      <div className={`ql ${fontClass}`} data-w="forest">
        <div className="ql-notfound">
          <p>Loading Questline overworld...</p>
        </div>
      </div>
    );
  }

  return (
    <div className={`ql ${fontClass}${builder ? ' bld' : ''}`} data-w={world.theme}>
      <MapCanvas
        world={world}
        builder={builder}
        vp={vp}
        sel={sel}
        onOpen={onOpenLevel}
        onAddChild={onAddChild}
        onMove={moveLevel}
        onRemove={onRemove}
      />

      <Hud
        worlds={worlds}
        cur={world.id}
        xp={xp}
        streak={streak}
        days={days}
        activityCount={activity.length}
        session={authQuery.data}
        onWorld={onWorld}
        onOpenWorlds={() => setWorldModalOpen(true)}
        onOpenActivity={onOpenActivity}
        onOpenAuth={() => setAuthModalOpen(true)}
      />

      <div className="tools">
        <button type="button" onClick={() => vp.centerActive(world.levels)}>
          Center active level
        </button>
        <button type="button" onClick={() => vp.fit(world.levels)}>
          Zoom to fit
        </button>
        <button type="button" className={builder ? 'on' : ''} aria-pressed={builder} onClick={toggleBuilder}>
          Builder mode
        </button>
        <button
          type="button"
          onClick={() => {
            toggleSound();
            chime(!sound);
          }}
        >
          {sound ? '🔊 Sound on' : '🔇 Muted'}
        </button>
        <button type="button" onClick={() => void onReset()}>
          Reset
        </button>
      </div>

      <button
        type="button"
        className="log"
        aria-live="polite"
        aria-label="Recent activity — click to open full log"
        onClick={onOpenActivity}
      >
        {log.length ? (
          log.slice(0, 3).map((m, i) => <div key={i + m}>{m}</div>)
        ) : (
          <div>No activity yet. Open the glowing level.</div>
        )}
      </button>

      <Drawer
        key={sel}
        level={selected}
        levels={world.levels}
        builder={builder}
        onClose={() => setSel(null)}
        onToggle={onToggle}
        onAddTask={addTask}
        onUpdateTask={updateTask}
        onRemoveTask={removeTask}
        onUpdateLevel={updateLevel}
        onToggleDep={toggleDep}
      />

      <ActivityDrawer
        open={activityOpen}
        activity={activity}
        xp={xp}
        streak={streak}
        onClose={() => setActivityOpen(false)}
      />

      <WorldModal
        open={worldModalOpen}
        worlds={worlds}
        currentWorld={world}
        onClose={() => setWorldModalOpen(false)}
        onCreateWorld={async (input) => {
          const created = await createNewWorld(input);
          if (created) {
            if (initialWorldId) {
              router.push(`/worlds/${encodeURIComponent(created.id)}`);
            }
            requestAnimationFrame(() => vp.centerActive(created.levels));
          }
          return created;
        }}
        onUpdateWorld={updateWorldInfo}
        onDeleteWorld={async (worldId) => {
          const res = await removeWorld(worldId);
          if (res) {
            if (initialWorldId && res.deletedId === initialWorldId) {
              setDeletedActiveWorld(true);
              router.push(res.nextWorldId ? `/worlds/${encodeURIComponent(res.nextWorldId)}` : '/');
            }
            const nextWorld = worlds.find((w) => w.id === res.nextWorldId);
            if (nextWorld) {
              requestAnimationFrame(() => vp.centerActive(nextWorld.levels));
            }
          }
          return res;
        }}
        onNotify={say}
      />

      <AuthModal
        open={authModalOpen}
        session={authQuery.data}
        onClose={() => setAuthModalOpen(false)}
      />

      <div className="toast" role="status" data-on={toast ? '' : undefined}>
        {toast}
      </div>
    </div>
  );
}
