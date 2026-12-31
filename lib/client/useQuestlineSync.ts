'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import {
  createSeed,
  type Level,
  type Priority,
  type Task,
  type TaskType,
  type Theme,
  type ToggleResult,
  type World,
} from '@/lib/questline/engine';
import type { QuestStatePayload, TemplateId } from '@/lib/questline/types';
import { buildWorldFromTemplate } from '@/lib/world-templates';
import {
  applyOptimisticAddLevel,
  applyOptimisticAddTask,
  applyOptimisticMoveLevel,
  applyOptimisticRemoveLevel,
  applyOptimisticRemoveTask,
  applyOptimisticSetWorld,
  applyOptimisticToggle,
  applyOptimisticToggleDep,
  applyOptimisticToggleSound,
  applyOptimisticUpdateLevel,
  applyOptimisticUpdateTask,
  applyOptimisticUpdateWorld,
  createLevel,
  createTask,
  createWorld,
  deleteLevel,
  deleteTaskApi,
  deleteWorld,
  fetchQuestline,
  patchPreferences,
  resetQuestline,
  toggleTaskApi,
  updateLevel as updateLevelApi,
  updateTaskApi,
  updateWorld as updateWorldApi,
} from './questline-api';

export const QUESTLINE_QUERY_KEY = ['questline'] as const;
const CACHE_STORAGE_KEY = 'questline-cache-v1';
const GUEST_STORAGE_KEY = 'questline-guest-v1';

let lastRawGuest: string | null = null;
let lastParsedGuest: QuestStatePayload | undefined;
const guestListeners = new Set<() => void>();

function createGuestSeedPayload(): QuestStatePayload {
  return {
    ...createSeed(),
    activity: [],
    storage: 'memory',
    user: {
      id: 'guest-local',
      email: 'guest@local',
      name: 'Guest',
      mode: 'guest',
    },
  };
}

function readGuestSnapshot(): QuestStatePayload | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const raw = window.localStorage.getItem(GUEST_STORAGE_KEY);
    if (raw === lastRawGuest && lastParsedGuest) return lastParsedGuest;
    lastRawGuest = raw;
    if (!raw) {
      const seeded = createGuestSeedPayload();
      lastParsedGuest = seeded;
      return seeded;
    }
    const parsed = JSON.parse(raw) as QuestStatePayload;
    if (!parsed || !Array.isArray(parsed.worlds) || parsed.worlds.length === 0) {
      const seeded = createGuestSeedPayload();
      lastParsedGuest = seeded;
      return seeded;
    }
    lastParsedGuest = parsed;
    return parsed;
  } catch {
    return createGuestSeedPayload();
  }
}

function subscribeGuest(listener: () => void): () => void {
  guestListeners.add(listener);
  if (typeof window === 'undefined') {
    return () => guestListeners.delete(listener);
  }
  const onStorage = (e: StorageEvent) => {
    if (e.key === GUEST_STORAGE_KEY || e.key === null) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    guestListeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

function writeGuestSnapshot(payload: QuestStatePayload): void {
  if (typeof window === 'undefined') return;
  try {
    const serialized = JSON.stringify(payload);
    if (serialized === lastRawGuest) return;
    window.localStorage.setItem(GUEST_STORAGE_KEY, serialized);
    lastRawGuest = serialized;
    lastParsedGuest = payload;
    for (const listener of guestListeners) {
      listener();
    }
  } catch {
    /* ignore storage quota / privacy mode errors */
  }
}

let lastRawCache: string | null = null;
let lastParsedCache: QuestStatePayload | undefined;
const cacheListeners = new Set<() => void>();

function readCachedSnapshot(): QuestStatePayload | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const raw = window.localStorage.getItem(CACHE_STORAGE_KEY);
    if (raw === lastRawCache) return lastParsedCache;
    lastRawCache = raw;
    if (!raw) {
      lastParsedCache = undefined;
      return undefined;
    }
    const parsed = JSON.parse(raw) as QuestStatePayload;
    if (!parsed || !Array.isArray(parsed.worlds) || parsed.worlds.length === 0) {
      lastParsedCache = undefined;
      return undefined;
    }
    lastParsedCache = parsed;
    return parsed;
  } catch {
    return undefined;
  }
}

function subscribeCache(listener: () => void): () => void {
  cacheListeners.add(listener);
  if (typeof window === 'undefined') {
    return () => cacheListeners.delete(listener);
  }
  const onStorage = (e: StorageEvent) => {
    if (e.key === CACHE_STORAGE_KEY || e.key === null) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    cacheListeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

function getServerCachedSnapshot(): QuestStatePayload | undefined {
  return undefined;
}

function writeCachedSnapshot(payload: QuestStatePayload): void {
  if (typeof window === 'undefined') return;
  try {
    const serialized = JSON.stringify(payload);
    if (serialized === lastRawCache) return;
    window.localStorage.setItem(CACHE_STORAGE_KEY, serialized);
    lastRawCache = serialized;
    lastParsedCache = payload;
    for (const listener of cacheListeners) {
      listener();
    }
  } catch {
    /* ignore storage quota / privacy mode errors */
  }
}

interface QueuedMutationOp<TResponse = unknown> {
  id: number;
  createdTempId?: string;
  dependsOnIds: string[];
  applyOptimistic: (state: QuestStatePayload) => QuestStatePayload | null;
  request: () => Promise<TResponse>;
  resolveConfirmed: (response: TResponse, prevConfirmed: QuestStatePayload) => QuestStatePayload;
  onAppliedConfirmed?: (response: TResponse) => void;
}

type QueuedMutationResult<TResponse = unknown> =
  | { skippedAborted: true }
  | { skippedAborted: false; response: TResponse };

export interface UseQuestlineSyncOptions {
  mode?: 'guest' | 'server';
  enabled?: boolean;
  onErrorToast?: (message: string) => void;
  onLevelIdResolved?: (tempId: string, serverId: string) => void;
}

export function useQuestlineSync(options: UseQuestlineSyncOptions = {}) {
  const isGuestMode = options.mode === 'guest';
  const isEnabled = options.enabled ?? true;
  const queryClient = useQueryClient();
  const cachedFallback = useSyncExternalStore(
    subscribeCache,
    readCachedSnapshot,
    getServerCachedSnapshot,
  );
  const guestSnapshot = useSyncExternalStore(
    subscribeGuest,
    readGuestSnapshot,
    getServerCachedSnapshot,
  );

  const onErrorToastRef = useRef(options.onErrorToast);
  const onLevelIdResolvedRef = useRef(options.onLevelIdResolved);
  useEffect(() => {
    onErrorToastRef.current = options.onErrorToast;
    onLevelIdResolvedRef.current = options.onLevelIdResolved;
  });

  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const inFlightCountRef = useRef(0);
  const nextOpIdRef = useRef(1);
  const pendingOpsRef = useRef<QueuedMutationOp<unknown>[]>([]);
  const abortedOpIdsRef = useRef<Set<number>>(new Set());
  const lastConfirmedStateRef = useRef<QuestStatePayload | undefined>(undefined);
  const levelAliasRef = useRef(new Map<string, string>());
  const taskAliasRef = useRef(new Map<string, string>());
  const openTaskIdsRef = useRef<Set<string> | null>(null);

  if (openTaskIdsRef.current === null) {
    const initialOpen = new Set<string>();
    const seedSource =
      queryClient.getQueryData<QuestStatePayload>(QUESTLINE_QUERY_KEY) ?? readCachedSnapshot();
    if (seedSource) {
      for (const w of seedSource.worlds) {
        for (const l of w.levels) {
          for (const t of l.tasks) {
            if (t.open) initialOpen.add(t.id);
          }
        }
      }
    }
    openTaskIdsRef.current = initialOpen;
  }

  const applyOpenTaskIds = useCallback((payload: QuestStatePayload): QuestStatePayload => {
    const openIds = openTaskIdsRef.current;
    if (!openIds) return payload;
    let changed = false;
    const worlds = payload.worlds.map((w) => {
      let wChanged = false;
      const levels = w.levels.map((l) => {
        let lChanged = false;
        const tasks = l.tasks.map((t) => {
          const shouldBeOpen = openIds.has(t.id);
          if (t.open !== shouldBeOpen) {
            lChanged = true;
            return { ...t, open: shouldBeOpen };
          }
          return t;
        });
        if (lChanged) {
          wChanged = true;
          return { ...l, tasks };
        }
        return l;
      });
      if (wChanged) {
        changed = true;
        return { ...w, levels };
      }
      return w;
    });
    return changed ? { ...payload, worlds } : payload;
  }, []);

  const replayPendingOps = useCallback(
    (base: QuestStatePayload, ops: QueuedMutationOp<unknown>[]): QuestStatePayload => {
      let current = applyOpenTaskIds(base);
      for (const op of ops) {
        if (abortedOpIdsRef.current.has(op.id)) continue;
        const next = op.applyOptimistic(current);
        if (next !== null) {
          current = next;
        }
      }
      return applyOpenTaskIds(current);
    },
    [applyOpenTaskIds],
  );

  const resolveLevelId = (id: string) => levelAliasRef.current.get(id) ?? id;
  const resolveTaskId = (id: string) => taskAliasRef.current.get(id) ?? id;

  const query = useQuery<QuestStatePayload>({
    queryKey: QUESTLINE_QUERY_KEY,
    enabled: isEnabled && !isGuestMode,
    queryFn: async () => {
      const tzOffsetMin = typeof window !== 'undefined' ? new Date().getTimezoneOffset() : 0;
      const fresh = await fetchQuestline(tzOffsetMin);
      const confirmed = applyOpenTaskIds(fresh);
      lastConfirmedStateRef.current = confirmed;
      writeCachedSnapshot(confirmed);
      if (pendingOpsRef.current.length > 0) {
        return replayPendingOps(confirmed, pendingOpsRef.current);
      }
      return confirmed;
    },
  });

  useEffect(() => {
    if (query.data && !lastConfirmedStateRef.current && pendingOpsRef.current.length === 0) {
      lastConfirmedStateRef.current = query.data;
      writeCachedSnapshot(query.data);
    }
  }, [query.data]);

  const mutation = useMutation<QueuedMutationResult<unknown>, Error, QueuedMutationOp<unknown>>({
    mutationFn: async (op) => {
      const run = async (): Promise<QueuedMutationResult<unknown>> => {
        if (abortedOpIdsRef.current.has(op.id)) {
          abortedOpIdsRef.current.delete(op.id);
          return { skippedAborted: true };
        }
        const response = await op.request();
        return { skippedAborted: false, response };
      };
      const next = queueRef.current.then(run, run);
      queueRef.current = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    },
    onSuccess: (result, op) => {
      const idx = pendingOpsRef.current.indexOf(op);
      if (idx !== -1) {
        pendingOpsRef.current.splice(idx, 1);
      }
      if (result.skippedAborted) {
        return;
      }

      const fallbackBase =
        lastConfirmedStateRef.current ??
        queryClient.getQueryData<QuestStatePayload>(QUESTLINE_QUERY_KEY) ??
        readCachedSnapshot();
      if (!fallbackBase) return;

      const confirmed = applyOpenTaskIds(op.resolveConfirmed(result.response, fallbackBase));
      lastConfirmedStateRef.current = confirmed;
      writeCachedSnapshot(confirmed);

      const displayed =
        pendingOpsRef.current.length > 0
          ? replayPendingOps(confirmed, pendingOpsRef.current)
          : confirmed;
      queryClient.setQueryData<QuestStatePayload>(QUESTLINE_QUERY_KEY, displayed);
      op.onAppliedConfirmed?.(result.response);
    },
    onError: (err, op) => {
      const idx = pendingOpsRef.current.indexOf(op);
      if (idx !== -1) {
        pendingOpsRef.current.splice(idx, 1);
      }

      if (op.createdTempId) {
        openTaskIdsRef.current?.delete(op.createdTempId);
        const failedIds = new Set<string>([op.createdTempId]);
        for (const remaining of pendingOpsRef.current) {
          if (remaining.dependsOnIds.some((dep) => failedIds.has(dep))) {
            abortedOpIdsRef.current.add(remaining.id);
            if (remaining.createdTempId) {
              failedIds.add(remaining.createdTempId);
              openTaskIdsRef.current?.delete(remaining.createdTempId);
            }
          }
        }
        pendingOpsRef.current = pendingOpsRef.current.filter(
          (remaining) => !abortedOpIdsRef.current.has(remaining.id),
        );
      }

      const base =
        lastConfirmedStateRef.current ??
        queryClient.getQueryData<QuestStatePayload>(QUESTLINE_QUERY_KEY) ??
        readCachedSnapshot();
      if (base) {
        const restored = replayPendingOps(base, pendingOpsRef.current);
        queryClient.setQueryData<QuestStatePayload>(QUESTLINE_QUERY_KEY, restored);
      }

      onErrorToastRef.current?.(err.message || 'Action failed');
    },
    onSettled: () => {
      inFlightCountRef.current = Math.max(0, inFlightCountRef.current - 1);
      if (inFlightCountRef.current === 0) {
        void queryClient.invalidateQueries({ queryKey: QUESTLINE_QUERY_KEY });
      }
    },
  });

  const getCurrentState = useCallback((): QuestStatePayload | undefined => {
    if (isGuestMode) {
      return guestSnapshot ?? readGuestSnapshot();
    }
    return queryClient.getQueryData<QuestStatePayload>(QUESTLINE_QUERY_KEY) ?? cachedFallback;
  }, [isGuestMode, guestSnapshot, queryClient, cachedFallback]);

  const dispatchOptimistic = useCallback(
    <TResponse,>(params: {
      createdTempId?: string;
      dependsOnIds?: string[];
      applyOptimistic: (state: QuestStatePayload) => QuestStatePayload | null;
      request: () => Promise<TResponse>;
      resolveConfirmed: (res: TResponse, prevConfirmed: QuestStatePayload) => QuestStatePayload;
      onAppliedConfirmed?: (res: TResponse) => void;
    }): boolean => {
      const current = getCurrentState();
      if (!current) return false;

      if (isGuestMode) {
        const next = params.applyOptimistic(current);
        if (next === null) return false;
        writeGuestSnapshot(applyOpenTaskIds(next));
        return true;
      }

      if (!lastConfirmedStateRef.current) {
        lastConfirmedStateRef.current = applyOpenTaskIds(current);
      }

      const optimistic = params.applyOptimistic(current);
      if (optimistic === null) return false;

      void queryClient.cancelQueries({ queryKey: QUESTLINE_QUERY_KEY });
      inFlightCountRef.current += 1;

      const op: QueuedMutationOp<TResponse> = {
        id: nextOpIdRef.current++,
        createdTempId: params.createdTempId,
        dependsOnIds: params.dependsOnIds ?? [],
        applyOptimistic: params.applyOptimistic,
        request: params.request,
        resolveConfirmed: params.resolveConfirmed,
        onAppliedConfirmed: params.onAppliedConfirmed,
      };
      pendingOpsRef.current.push(op as QueuedMutationOp<unknown>);

      queryClient.setQueryData<QuestStatePayload>(
        QUESTLINE_QUERY_KEY,
        applyOpenTaskIds(optimistic),
      );
      mutation.mutate(op as QueuedMutationOp<unknown>);
      return true;
    },
    [isGuestMode, getCurrentState, applyOpenTaskIds, queryClient, mutation],
  );

  const setWorld = useCallback(
    (worldId: string) => {
      const current = getCurrentState();
      if (!current || current.cur === worldId) return;
      if (!current.worlds.some((w) => w.id === worldId)) return;
      dispatchOptimistic({
        dependsOnIds: [worldId],
        applyOptimistic: (state) => applyOptimisticSetWorld(state, worldId),
        request: () => patchPreferences({ cur: worldId }),
        resolveConfirmed: (prefs, prevConfirmed) => ({
          ...prevConfirmed,
          cur: prefs.cur,
          sound: prefs.sound,
        }),
      });
    },
    [getCurrentState, dispatchOptimistic],
  );

  const toggleSound = useCallback(() => {
    const current = getCurrentState();
    if (!current) return;
    const nextSound = !current.sound;
    dispatchOptimistic({
      applyOptimistic: (state) => applyOptimisticToggleSound(state),
      request: () => patchPreferences({ sound: nextSound }),
      resolveConfirmed: (prefs, prevConfirmed) => ({
        ...prevConfirmed,
        cur: prefs.cur,
        sound: prefs.sound,
      }),
    });
  }, [getCurrentState, dispatchOptimistic]);

  const toggleTask = useCallback(
    (levelId: string, taskId: string): ToggleResult | null => {
      const current = getCurrentState();
      if (!current) return null;

      const now = new Date();
      const tzOffsetMin = now.getTimezoneOffset();
      const preview = applyOptimisticToggle(
        current,
        resolveLevelId(levelId),
        resolveTaskId(taskId),
        now,
        tzOffsetMin,
      );
      if (!preview) return null;

      dispatchOptimistic({
        dependsOnIds: [levelId, taskId],
        applyOptimistic: (state) =>
          applyOptimisticToggle(
            state,
            resolveLevelId(levelId),
            resolveTaskId(taskId),
            now,
            tzOffsetMin,
          )?.nextState ?? null,
        request: () => toggleTaskApi(resolveTaskId(taskId), tzOffsetMin),
        resolveConfirmed: (res) => res.state,
      });
      return preview.result;
    },
    [getCurrentState, dispatchOptimistic],
  );

  const addTask = useCallback(
    (levelId: string, title: string, type: TaskType, p: Priority) => {
      const current = getCurrentState();
      if (!current) return;
      const tempId = crypto.randomUUID();
      dispatchOptimistic({
        createdTempId: tempId,
        dependsOnIds: [levelId],
        applyOptimistic: (state) =>
          applyOptimisticAddTask(state, resolveLevelId(levelId), {
            id: tempId,
            title,
            type,
            p,
          }),
        request: async () => {
          const res = await createTask(resolveLevelId(levelId), { title: title.trim(), type, p });
          taskAliasRef.current.set(tempId, res.task.id);
          if (openTaskIdsRef.current?.has(tempId)) {
            openTaskIdsRef.current.delete(tempId);
            openTaskIdsRef.current.add(res.task.id);
          }
          return res;
        },
        resolveConfirmed: (res) => res.state,
      });
    },
    [getCurrentState, dispatchOptimistic],
  );

  const updateTask = useCallback(
    (levelId: string, taskId: string, patch: Partial<Task>) => {
      const current = getCurrentState();
      if (!current) return;

      const resolvedTaskId = resolveTaskId(taskId);
      if (patch.open !== undefined) {
        if (patch.open) {
          openTaskIdsRef.current?.add(taskId);
          openTaskIdsRef.current?.add(resolvedTaskId);
        } else {
          openTaskIdsRef.current?.delete(taskId);
          openTaskIdsRef.current?.delete(resolvedTaskId);
        }
      }

      // Pure UI expand/collapse state stays client-side without a server round-trip
      const keys = Object.keys(patch);
      if (keys.length === 1 && keys[0] === 'open') {
        const optimistic = applyOptimisticUpdateTask(
          current,
          resolveLevelId(levelId),
          resolvedTaskId,
          patch,
        );
        queryClient.setQueryData<QuestStatePayload>(QUESTLINE_QUERY_KEY, optimistic);
        if (lastConfirmedStateRef.current) {
          lastConfirmedStateRef.current = applyOpenTaskIds(lastConfirmedStateRef.current);
          writeCachedSnapshot(lastConfirmedStateRef.current);
        } else {
          writeCachedSnapshot(optimistic);
        }
        return;
      }

      const apiPatch: Parameters<typeof updateTaskApi>[1] = {};
      if (patch.t !== undefined) apiPatch.t = patch.t;
      if (patch.type !== undefined) apiPatch.type = patch.type;
      if (patch.p !== undefined) apiPatch.p = patch.p;
      if (patch.due !== undefined) apiPatch.due = patch.due;
      if (patch.est !== undefined) apiPatch.est = patch.est;
      if (patch.note !== undefined) apiPatch.note = patch.note;
      if (patch.open !== undefined) apiPatch.open = patch.open;

      dispatchOptimistic({
        dependsOnIds: [levelId, taskId],
        applyOptimistic: (state) =>
          applyOptimisticUpdateTask(state, resolveLevelId(levelId), resolveTaskId(taskId), patch),
        request: () => updateTaskApi(resolveTaskId(taskId), apiPatch),
        resolveConfirmed: (res) => res.state,
      });
    },
    [getCurrentState, queryClient, applyOpenTaskIds, dispatchOptimistic],
  );

  const removeTask = useCallback(
    (levelId: string, taskId: string) => {
      const current = getCurrentState();
      if (!current) return;
      openTaskIdsRef.current?.delete(taskId);
      openTaskIdsRef.current?.delete(resolveTaskId(taskId));
      dispatchOptimistic({
        dependsOnIds: [levelId, taskId],
        applyOptimistic: (state) =>
          applyOptimisticRemoveTask(state, resolveLevelId(levelId), resolveTaskId(taskId)),
        request: () => deleteTaskApi(resolveTaskId(taskId)),
        resolveConfirmed: (res) => res.state,
      });
    },
    [getCurrentState, dispatchOptimistic],
  );

  const updateLevel = useCallback(
    (levelId: string, patch: Partial<Pick<Level, 'title' | 'icon' | 'xp' | 'boss'>>) => {
      const current = getCurrentState();
      if (!current) return;
      dispatchOptimistic({
        dependsOnIds: [levelId],
        applyOptimistic: (state) => applyOptimisticUpdateLevel(state, resolveLevelId(levelId), patch),
        request: () => updateLevelApi(resolveLevelId(levelId), patch),
        resolveConfirmed: (res) => res.state,
      });
    },
    [getCurrentState, dispatchOptimistic],
  );

  const toggleDep = useCallback(
    (levelId: string, depId: string) => {
      const current = getCurrentState();
      if (!current) return;
      const preview = applyOptimisticToggleDep(
        current,
        resolveLevelId(levelId),
        resolveLevelId(depId),
      );
      if (!preview) {
        onErrorToastRef.current?.('Cannot add prerequisite: would create a dependency cycle');
        return;
      }
      dispatchOptimistic({
        dependsOnIds: [levelId, depId],
        applyOptimistic: (state) =>
          applyOptimisticToggleDep(state, resolveLevelId(levelId), resolveLevelId(depId)),
        request: () =>
          updateLevelApi(resolveLevelId(levelId), { toggleDepId: resolveLevelId(depId) }),
        resolveConfirmed: (res) => res.state,
      });
    },
    [getCurrentState, dispatchOptimistic],
  );

  const moveLevel = useCallback(
    (levelId: string, x: number, y: number) => {
      const current = getCurrentState();
      if (!current) return;
      dispatchOptimistic({
        dependsOnIds: [levelId],
        applyOptimistic: (state) => applyOptimisticMoveLevel(state, resolveLevelId(levelId), x, y),
        request: () => updateLevelApi(resolveLevelId(levelId), { x, y }),
        resolveConfirmed: (res) => res.state,
      });
    },
    [getCurrentState, dispatchOptimistic],
  );

  const addChild = useCallback(
    (parentId: string, worldId?: string): string | null => {
      const current = getCurrentState();
      if (!current) return null;
      const targetWorldId =
        worldId ??
        current.worlds.find((w) => w.levels.some((l) => l.id === resolveLevelId(parentId)))?.id ??
        current.cur;
      const tempId = crypto.randomUUID();
      const dispatched = dispatchOptimistic({
        createdTempId: tempId,
        dependsOnIds: [parentId, targetWorldId],
        applyOptimistic: (state) =>
          applyOptimisticAddLevel(state, targetWorldId, {
            id: tempId,
            parentId: resolveLevelId(parentId),
          })?.nextState ?? null,
        request: async () => {
          const res = await createLevel(targetWorldId, { parentId: resolveLevelId(parentId) });
          levelAliasRef.current.set(tempId, res.level.id);
          return res;
        },
        resolveConfirmed: (res) => res.state,
        onAppliedConfirmed: (res) => {
          onLevelIdResolvedRef.current?.(tempId, res.level.id);
        },
      });
      return dispatched ? tempId : null;
    },
    [getCurrentState, dispatchOptimistic],
  );

  const removeLevel = useCallback(
    (levelId: string) => {
      const current = getCurrentState();
      if (!current) return;
      const preview = applyOptimisticRemoveLevel(current, resolveLevelId(levelId));
      if (!preview) {
        onErrorToastRef.current?.('Cannot delete the last remaining level');
        return;
      }
      dispatchOptimistic({
        dependsOnIds: [levelId],
        applyOptimistic: (state) => applyOptimisticRemoveLevel(state, resolveLevelId(levelId)),
        request: () => deleteLevel(resolveLevelId(levelId)),
        resolveConfirmed: (res) => res.state,
      });
    },
    [getCurrentState, dispatchOptimistic],
  );

  const createNewWorld = useCallback(
    async (input: { name: string; theme: Theme; templateId?: TemplateId }): Promise<World | null> => {
      const current = getCurrentState();
      if (!current) return null;
      if (isGuestMode) {
        const world = buildWorldFromTemplate(
          input.templateId ?? 'blank',
          input.name.trim() || 'New World',
          input.theme,
        );
        const next: QuestStatePayload = {
          ...current,
          cur: world.id,
          worlds: [...current.worlds, world],
        };
        writeGuestSnapshot(applyOpenTaskIds(next));
        return world;
      }
      if (!lastConfirmedStateRef.current) {
        lastConfirmedStateRef.current = applyOpenTaskIds(current);
      }
      void queryClient.cancelQueries({ queryKey: QUESTLINE_QUERY_KEY });
      inFlightCountRef.current += 1;
      const op: QueuedMutationOp<{ world: World; state: QuestStatePayload }> = {
        id: nextOpIdRef.current++,
        dependsOnIds: [],
        applyOptimistic: (state) => state,
        request: () => createWorld(input),
        resolveConfirmed: (r) => r.state,
      };
      pendingOpsRef.current.push(op as QueuedMutationOp<unknown>);
      try {
        const res = await mutation.mutateAsync(op as QueuedMutationOp<unknown>);
        if (res.skippedAborted) return null;
        return (res.response as { world: World; state: QuestStatePayload }).world;
      } catch {
        return null;
      }
    },
    [isGuestMode, getCurrentState, applyOpenTaskIds, queryClient, mutation],
  );

  const updateWorldInfo = useCallback(
    (worldId: string, patch: { name?: string; theme?: Theme }) => {
      const current = getCurrentState();
      if (!current) return;
      dispatchOptimistic({
        dependsOnIds: [worldId],
        applyOptimistic: (state) => applyOptimisticUpdateWorld(state, worldId, patch),
        request: () => updateWorldApi(worldId, patch),
        resolveConfirmed: (res) => res.state,
      });
    },
    [getCurrentState, dispatchOptimistic],
  );

  const removeWorld = useCallback(
    async (worldId: string): Promise<{ deletedId: string; nextWorldId: string } | null> => {
      const current = getCurrentState();
      if (!current) return null;
      if (isGuestMode) {
        if (current.worlds.length <= 1) {
          onErrorToastRef.current?.('Cannot delete the last remaining world');
          return null;
        }
        const remaining = current.worlds.filter((w) => w.id !== worldId);
        if (remaining.length === current.worlds.length) return null;
        const nextWorldId = current.cur === worldId ? remaining[0].id : current.cur;
        writeGuestSnapshot(
          applyOpenTaskIds({
            ...current,
            cur: nextWorldId,
            worlds: remaining,
          }),
        );
        return { deletedId: worldId, nextWorldId };
      }
      if (!lastConfirmedStateRef.current) {
        lastConfirmedStateRef.current = applyOpenTaskIds(current);
      }
      void queryClient.cancelQueries({ queryKey: QUESTLINE_QUERY_KEY });
      inFlightCountRef.current += 1;
      const op: QueuedMutationOp<{
        deletedId: string;
        nextWorldId: string;
        state: QuestStatePayload;
      }> = {
        id: nextOpIdRef.current++,
        dependsOnIds: [worldId],
        applyOptimistic: (state) => state,
        request: () => deleteWorld(worldId),
        resolveConfirmed: (r) => r.state,
      };
      pendingOpsRef.current.push(op as QueuedMutationOp<unknown>);
      try {
        const res = await mutation.mutateAsync(op as QueuedMutationOp<unknown>);
        if (res.skippedAborted) return null;
        const typed = res.response as { deletedId: string; nextWorldId: string };
        return { deletedId: typed.deletedId, nextWorldId: typed.nextWorldId };
      } catch {
        return null;
      }
    },
    [isGuestMode, getCurrentState, applyOpenTaskIds, queryClient, mutation],
  );

  const resetAll = useCallback(async (): Promise<QuestStatePayload | null> => {
    const current = getCurrentState();
    if (!current) return null;
    if (isGuestMode) {
      openTaskIdsRef.current?.clear();
      levelAliasRef.current.clear();
      taskAliasRef.current.clear();
      const fresh = createGuestSeedPayload();
      writeGuestSnapshot(fresh);
      return fresh;
    }
    if (!lastConfirmedStateRef.current) {
      lastConfirmedStateRef.current = applyOpenTaskIds(current);
    }
    void queryClient.cancelQueries({ queryKey: QUESTLINE_QUERY_KEY });
    inFlightCountRef.current += 1;
    const op: QueuedMutationOp<QuestStatePayload> = {
      id: nextOpIdRef.current++,
      dependsOnIds: [],
      applyOptimistic: (state) => state,
      request: async () => {
        const nextState = await resetQuestline();
        openTaskIdsRef.current?.clear();
        levelAliasRef.current.clear();
        taskAliasRef.current.clear();
        return nextState;
      },
      resolveConfirmed: (r) => r,
    };
    pendingOpsRef.current.push(op as QueuedMutationOp<unknown>);
    try {
      const res = await mutation.mutateAsync(op as QueuedMutationOp<unknown>);
      if (res.skippedAborted) return null;
      return res.response as QuestStatePayload;
    } catch {
      return null;
    }
  }, [isGuestMode, getCurrentState, applyOpenTaskIds, queryClient, mutation]);

  const state = isGuestMode ? guestSnapshot : (query.data ?? cachedFallback);

  return useMemo(
    () => ({
      state,
      isLoading: isGuestMode ? !state : (query.isPending && !state),
      isFetching: isGuestMode ? false : query.isFetching,
      isError: isGuestMode ? false : query.isError,
      error: isGuestMode ? null : query.error,
      isMutating: isGuestMode ? false : mutation.isPending,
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
    }),
    [
      isGuestMode,
      state,
      query.isPending,
      query.isFetching,
      query.isError,
      query.error,
      mutation.isPending,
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
    ],
  );
}
