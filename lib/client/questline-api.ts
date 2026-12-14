import { snakeLayout } from '@/lib/graph-layout';
import {
  applyToggle,
  levelStatus,
  makeTask,
  pushLog,
  uid,
  wouldCreateCycleForLevels,
  type Level,
  type Priority,
  type Task,
  type TaskType,
  type Theme,
  type ToggleResult,
  type World,
} from '@/lib/questline/engine';
import type {
  ActivityEntry,
  QuestStatePayload,
  TemplateId,
} from '@/lib/questline/types';

export class ApiClientError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
  }
}

interface ErrorResponseBody {
  error?: string;
  code?: string;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...init,
    headers,
    cache: 'no-store',
  });

  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!res.ok) {
    const errBody = (parsed && typeof parsed === 'object' ? parsed : {}) as ErrorResponseBody;
    throw new ApiClientError(
      res.status,
      errBody.error || res.statusText || `Request failed (${res.status})`,
      errBody.code,
    );
  }

  return parsed as T;
}

/* ---------- HTTP API Client ---------- */

export function fetchQuestline(tzOffsetMin?: number): Promise<QuestStatePayload> {
  const query =
    tzOffsetMin !== undefined && Number.isFinite(tzOffsetMin)
      ? `?tzOffsetMin=${encodeURIComponent(String(tzOffsetMin))}`
      : '';
  return requestJson<QuestStatePayload>(`/api/questline${query}`, { method: 'GET' });
}

export function resetQuestline(): Promise<QuestStatePayload> {
  return requestJson<QuestStatePayload>('/api/questline/reset', { method: 'POST' });
}

export function patchPreferences(input: {
  cur?: string;
  sound?: boolean;
}): Promise<{ cur: string; sound: boolean }> {
  return requestJson<{ cur: string; sound: boolean }>('/api/preferences', {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function fetchWorlds(): Promise<{ worlds: World[] }> {
  return requestJson<{ worlds: World[] }>('/api/worlds', { method: 'GET' });
}

export function createWorld(input: {
  name: string;
  theme: Theme;
  templateId?: TemplateId;
}): Promise<{ world: World; state: QuestStatePayload }> {
  return requestJson<{ world: World; state: QuestStatePayload }>('/api/worlds', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateWorld(
  worldId: string,
  input: { name?: string; theme?: Theme; isArchived?: boolean },
): Promise<{ world: World; state: QuestStatePayload }> {
  return requestJson<{ world: World; state: QuestStatePayload }>(
    `/api/worlds/${encodeURIComponent(worldId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    },
  );
}

export function deleteWorld(
  worldId: string,
): Promise<{ deletedId: string; nextWorldId: string; state: QuestStatePayload }> {
  return requestJson<{ deletedId: string; nextWorldId: string; state: QuestStatePayload }>(
    `/api/worlds/${encodeURIComponent(worldId)}`,
    {
      method: 'DELETE',
    },
  );
}

export function createLevel(
  worldId: string,
  input: { parentId?: string; title?: string; icon?: string; isBoss?: boolean },
): Promise<{ level: Level; state: QuestStatePayload }> {
  return requestJson<{ level: Level; state: QuestStatePayload }>(
    `/api/worlds/${encodeURIComponent(worldId)}/levels`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export function updateLevel(
  levelId: string,
  input: {
    title?: string;
    icon?: string;
    xp?: number | null;
    boss?: boolean;
    x?: number;
    y?: number;
    toggleDepId?: string;
  },
): Promise<{ level: Level; state: QuestStatePayload }> {
  return requestJson<{ level: Level; state: QuestStatePayload }>(
    `/api/levels/${encodeURIComponent(levelId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    },
  );
}

export function deleteLevel(
  levelId: string,
): Promise<{ deletedId: string; state: QuestStatePayload }> {
  return requestJson<{ deletedId: string; state: QuestStatePayload }>(
    `/api/levels/${encodeURIComponent(levelId)}`,
    {
      method: 'DELETE',
    },
  );
}

export function createTask(
  levelId: string,
  input: {
    title: string;
    type?: TaskType;
    p?: Priority;
    due?: string;
    est?: number | null;
    note?: string;
  },
): Promise<{ task: Task; state: QuestStatePayload }> {
  return requestJson<{ task: Task; state: QuestStatePayload }>(
    `/api/levels/${encodeURIComponent(levelId)}/tasks`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export function toggleTaskApi(
  taskId: string,
  tzOffsetMin?: number,
): Promise<{ result: ToggleResult; state: QuestStatePayload }> {
  return requestJson<{ result: ToggleResult; state: QuestStatePayload }>(
    `/api/tasks/${encodeURIComponent(taskId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ toggle: true, tzOffsetMin }),
    },
  );
}

export function updateTaskApi(
  taskId: string,
  input: {
    t?: string;
    type?: TaskType;
    p?: Priority;
    due?: string;
    est?: number | null;
    note?: string;
    open?: boolean;
  },
): Promise<{ task: Task; state: QuestStatePayload }> {
  return requestJson<{ task: Task; state: QuestStatePayload }>(
    `/api/tasks/${encodeURIComponent(taskId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    },
  );
}

export function deleteTaskApi(
  taskId: string,
): Promise<{ deletedId: string; state: QuestStatePayload }> {
  return requestJson<{ deletedId: string; state: QuestStatePayload }>(
    `/api/tasks/${encodeURIComponent(taskId)}`,
    {
      method: 'DELETE',
    },
  );
}

export function fetchActivity(): Promise<{ activity: ActivityEntry[]; log: string[] }> {
  return requestJson<{ activity: ActivityEntry[]; log: string[] }>('/api/activity', {
    method: 'GET',
  });
}

/* ---------- Pure DOM-Free Optimistic State Helpers ---------- */

export function applyOptimisticToggle(
  state: QuestStatePayload,
  levelId: string,
  taskId: string,
  now = new Date(),
  tzOffsetMin?: number,
): { nextState: QuestStatePayload; result: ToggleResult } | null {
  const draft = structuredClone(state);
  const targetWorld = draft.worlds.find((w) => w.levels.some((l) => l.id === levelId));
  if (!targetWorld) return null;

  const prevCur = draft.cur;
  draft.cur = targetWorld.id;
  const result = applyToggle(draft, levelId, taskId, now, tzOffsetMin);
  draft.cur = prevCur;

  if (!result) return null;
  return { nextState: draft, result };
}

export function applyOptimisticUpdateTask(
  state: QuestStatePayload,
  levelId: string,
  taskId: string,
  patch: Partial<Task>,
): QuestStatePayload {
  const draft = structuredClone(state);
  for (const world of draft.worlds) {
    const level = world.levels.find((l) => l.id === levelId);
    if (!level) continue;
    const task = level.tasks.find((t) => t.id === taskId);
    if (task) {
      Object.assign(task, patch);
      break;
    }
  }
  return draft;
}

export function applyOptimisticAddTask(
  state: QuestStatePayload,
  levelId: string,
  input: {
    id?: string;
    title: string;
    type?: TaskType;
    p?: Priority;
    due?: string;
    est?: number | null;
    note?: string;
  },
): QuestStatePayload | null {
  const trimmed = input.title.trim();
  if (!trimmed) return null;

  const draft = structuredClone(state);
  for (const world of draft.worlds) {
    const level = world.levels.find((l) => l.id === levelId);
    if (!level) continue;
    if (levelStatus(level, world.levels) === 'locked') return null;

    const task: Task = {
      ...makeTask(
        trimmed,
        input.type ?? 'code',
        input.p ?? 'Medium',
        input.due ?? '',
        input.est ?? null,
        input.id ?? uid(),
      ),
      note: input.note ?? '',
    };
    level.tasks.push(task);
    draft.log = pushLog(draft.log, `Added "${trimmed}"`);
    return draft;
  }
  return null;
}

export function applyOptimisticRemoveTask(
  state: QuestStatePayload,
  levelId: string,
  taskId: string,
): QuestStatePayload {
  const draft = structuredClone(state);
  for (const world of draft.worlds) {
    const level = world.levels.find((l) => l.id === levelId);
    if (!level) continue;
    const idx = level.tasks.findIndex((t) => t.id === taskId);
    if (idx !== -1) {
      level.tasks.splice(idx, 1);
      draft.log = pushLog(draft.log, 'Removed a task');
      break;
    }
  }
  return draft;
}

export function applyOptimisticUpdateLevel(
  state: QuestStatePayload,
  levelId: string,
  patch: Partial<Pick<Level, 'title' | 'icon' | 'xp' | 'boss'>>,
): QuestStatePayload {
  const draft = structuredClone(state);
  for (const world of draft.worlds) {
    const level = world.levels.find((l) => l.id === levelId);
    if (!level) continue;
    Object.assign(level, patch);
    break;
  }
  return draft;
}

export function applyOptimisticToggleDep(
  state: QuestStatePayload,
  levelId: string,
  depId: string,
): QuestStatePayload | null {
  const draft = structuredClone(state);
  const world = draft.worlds.find((w) => w.levels.some((l) => l.id === levelId));
  const level = world?.levels.find((l) => l.id === levelId);
  if (!world || !level) return null;
  if (!world.levels.some((l) => l.id === depId)) return null;

  const hasDep = level.deps.includes(depId);
  if (!hasDep && wouldCreateCycleForLevels(world.levels, levelId, depId)) {
    return null;
  }

  level.deps = hasDep ? level.deps.filter((d) => d !== depId) : [...level.deps, depId];
  draft.log = pushLog(draft.log, hasDep ? 'Removed prerequisite' : 'Added prerequisite');
  return draft;
}

export function applyOptimisticMoveLevel(
  state: QuestStatePayload,
  levelId: string,
  x: number,
  y: number,
): QuestStatePayload {
  const draft = structuredClone(state);
  for (const world of draft.worlds) {
    const level = world.levels.find((l) => l.id === levelId);
    if (!level) continue;
    level.x = x;
    level.y = y;
    break;
  }
  return draft;
}

export function applyOptimisticAddLevel(
  state: QuestStatePayload,
  worldId: string,
  input: {
    id?: string;
    parentId?: string;
    title?: string;
    icon?: string;
    isBoss?: boolean;
  } = {},
): { nextState: QuestStatePayload; levelId: string } | null {
  const draft = structuredClone(state);
  const world = draft.worlds.find((w) => w.id === worldId);
  if (!world) return null;

  let x: number;
  let y: number;
  let deps: string[];

  if (input.parentId !== undefined) {
    const parent = world.levels.find((l) => l.id === input.parentId);
    if (!parent) return null;
    const k = world.levels.filter((l) => l.deps.includes(parent.id)).length;
    x = parent.x + (k ? (k % 2 ? 1 : -1) * 150 * Math.ceil(k / 2) : 0);
    y = parent.y + 120;
    deps = [parent.id];
    draft.log = pushLog(draft.log, `Branched a new level from ${parent.title}`);
  } else {
    const pos = snakeLayout(world.levels.length);
    x = pos.x;
    y = pos.y;
    deps = [];
    draft.log = pushLog(draft.log, `Created level "${input.title?.trim() || 'New level'}"`);
  }

  const levelId = input.id ?? uid();
  const boss = Boolean(input.isBoss);
  const level: Level = {
    id: levelId,
    title: input.title?.trim() || 'New level',
    deps,
    boss,
    icon: boss ? '🏆' : (input.icon?.trim() || '⚔️'),
    xp: null,
    x,
    y,
    tasks: [makeTask('First task')],
  };
  world.levels.push(level);

  return { nextState: draft, levelId };
}

export function applyOptimisticRemoveLevel(
  state: QuestStatePayload,
  levelId: string,
): QuestStatePayload | null {
  const draft = structuredClone(state);
  const world = draft.worlds.find((w) => w.levels.some((l) => l.id === levelId));
  if (!world || world.levels.length <= 1) return null;

  const idx = world.levels.findIndex((l) => l.id === levelId);
  if (idx === -1) return null;
  const [gone] = world.levels.splice(idx, 1);

  for (const level of world.levels) {
    if (level.deps.includes(levelId)) {
      level.deps = [...new Set([...level.deps.filter((d) => d !== levelId), ...gone.deps])];
    }
  }
  draft.log = pushLog(draft.log, `Removed ${gone.title}`);
  return draft;
}

export function applyOptimisticSetWorld(
  state: QuestStatePayload,
  worldId: string,
): QuestStatePayload {
  if (!state.worlds.some((w) => w.id === worldId)) return state;
  const draft = structuredClone(state);
  draft.cur = worldId;
  return draft;
}

export function applyOptimisticToggleSound(state: QuestStatePayload): QuestStatePayload {
  const draft = structuredClone(state);
  draft.sound = !draft.sound;
  return draft;
}

export function applyOptimisticUpdateWorld(
  state: QuestStatePayload,
  worldId: string,
  patch: { name?: string; theme?: Theme },
): QuestStatePayload {
  const draft = structuredClone(state);
  const world = draft.worlds.find((w) => w.id === worldId);
  if (!world) return draft;
  if (patch.name !== undefined && patch.name.trim()) {
    world.name = patch.name.trim();
  }
  if (patch.theme !== undefined) {
    world.theme = patch.theme;
  }
  return draft;
}

export interface OptimisticStoreAdapter<TState> {
  getState: () => TState;
  setState: (next: TState) => void;
}

export interface OptimisticStepOptions<TState, TResponse> {
  store: OptimisticStoreAdapter<TState>;
  applyOptimistic: (current: TState) => TState | null;
  commitRemote: () => Promise<TResponse>;
  resolveState?: (response: TResponse, current: TState) => TState;
  onRollback?: (error: unknown, previous: TState) => void;
}

export interface OptimisticStepOutcome<TState, TResponse> {
  status: 'committed' | 'rolled_back' | 'skipped';
  state: TState;
  response?: TResponse;
  error?: unknown;
}

export function createOptimisticStore<TState>(initialState: TState): OptimisticStoreAdapter<TState> {
  let state = initialState;
  return {
    getState: () => state,
    setState: (next) => {
      state = next;
    },
  };
}

interface PendingOptimisticEntry<TState, TResponse = unknown> {
  id: number;
  applyOptimistic: (current: TState) => TState | null;
  resolveState?: (response: TResponse, current: TState) => TState;
  appliedOn: TState;
  appliedState: TState;
  committed: boolean;
  response?: TResponse;
}

interface StoreTracker<TState> {
  nextId: number;
  confirmedState: TState;
  entries: PendingOptimisticEntry<TState, unknown>[];
}

const optimisticTrackers = new WeakMap<
  OptimisticStoreAdapter<unknown>,
  StoreTracker<unknown>
>();

function getStoreTracker<TState>(store: OptimisticStoreAdapter<TState>): StoreTracker<TState> {
  const key = store as OptimisticStoreAdapter<unknown>;
  let tracker = optimisticTrackers.get(key) as StoreTracker<TState> | undefined;
  if (!tracker) {
    tracker = {
      nextId: 1,
      confirmedState: store.getState(),
      entries: [],
    };
    optimisticTrackers.set(key, tracker as StoreTracker<unknown>);
  } else if (tracker.entries.length === 0) {
    tracker.confirmedState = store.getState();
  }
  return tracker;
}

function applyEntryToBase<TState>(
  entry: PendingOptimisticEntry<TState, unknown>,
  base: TState,
): TState {
  if (entry.appliedOn === base) {
    return entry.appliedState;
  }
  const next = entry.applyOptimistic(base);
  if (next !== null) {
    entry.appliedOn = base;
    entry.appliedState = next;
    return next;
  }
  return base;
}

function advanceConfirmedHead<TState>(tracker: StoreTracker<TState>): void {
  while (tracker.entries.length > 0 && tracker.entries[0].committed) {
    const head = tracker.entries.shift()!;
    const headBase = applyEntryToBase(head, tracker.confirmedState);
    tracker.confirmedState = head.resolveState
      ? head.resolveState(head.response, headBase)
      : headBase;
  }
}

function recomputeStoreState<TState>(tracker: StoreTracker<TState>): TState {
  advanceConfirmedHead(tracker);
  let cur = tracker.confirmedState;
  for (const entry of tracker.entries) {
    const applied = applyEntryToBase(entry, cur);
    cur = entry.committed && entry.resolveState ? entry.resolveState(entry.response, applied) : applied;
  }
  return cur;
}

export async function executeOptimisticStep<TState, TResponse>(
  options: OptimisticStepOptions<TState, TResponse>,
): Promise<OptimisticStepOutcome<TState, TResponse>> {
  const tracker = getStoreTracker(options.store);
  const previous = options.store.getState();
  const optimistic = options.applyOptimistic(previous);
  if (optimistic === null) {
    return { status: 'skipped', state: previous };
  }

  const entry: PendingOptimisticEntry<TState, TResponse> = {
    id: tracker.nextId++,
    applyOptimistic: options.applyOptimistic,
    resolveState: options.resolveState,
    appliedOn: previous,
    appliedState: optimistic,
    committed: false,
  };
  tracker.entries.push(entry as PendingOptimisticEntry<TState, unknown>);
  options.store.setState(optimistic);

  try {
    const response = await options.commitRemote();
    entry.committed = true;
    entry.response = response;
    const nextState = recomputeStoreState(tracker);
    options.store.setState(nextState);
    return { status: 'committed', state: nextState, response };
  } catch (error) {
    const idx = tracker.entries.indexOf(entry as PendingOptimisticEntry<TState, unknown>);
    if (idx !== -1) {
      tracker.entries.splice(idx, 1);
    }
    const restored = recomputeStoreState(tracker);
    options.store.setState(restored);
    options.onRollback?.(error, restored);
    return { status: 'rolled_back', state: restored, error };
  }
}
