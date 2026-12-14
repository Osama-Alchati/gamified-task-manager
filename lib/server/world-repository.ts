import type { PrismaClient } from '@prisma/client';
import {
  computeStatuses,
  isLevelComplete,
  newlyUnlocked,
  wouldCreateCycle,
  type Edge,
  type LevelStatus as DagLevelStatus,
} from '@/lib/dag';
import { snakeLayout } from '@/lib/graph-layout';
import { getPrismaClient, isDatabaseConfigured } from '@/lib/prisma';
import {
  TASK_XP,
  applyToggle,
  bounty,
  createSeed,
  makeTask,
  pushLog,
  shiftDays,
  toDateKey,
  totalXp,
  uid,
  type Level,
  type Priority,
  type QuestData,
  type Task,
  type TaskType,
  type Theme,
  type ToggleResult,
  type World,
} from '@/lib/questline/engine';
import type {
  ActivityActionType,
  ActivityEntry,
  QuestStatePayload,
  SessionUser,
  TemplateId,
} from '@/lib/questline/types';
import { buildWorldFromTemplate, isTemplateId } from '@/lib/world-templates';

export class RepositoryError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'RepositoryError';
    this.status = status;
    this.code = code;
  }
}

export interface CreateWorldInput {
  name: string;
  theme: Theme;
  templateId?: TemplateId;
}

export interface UpdateWorldInput {
  name?: string;
  theme?: Theme;
  isArchived?: boolean;
}

export interface CreateLevelInput {
  parentId?: string;
  title?: string;
  icon?: string;
  isBoss?: boolean;
}

export interface UpdateLevelInput {
  title?: string;
  icon?: string;
  xp?: number | null;
  boss?: boolean;
  x?: number;
  y?: number;
  toggleDepId?: string;
}

export interface CreateTaskInput {
  title: string;
  type?: TaskType;
  p?: Priority;
  due?: string;
  est?: number | null;
  note?: string;
}

export interface UpdateTaskInput {
  t?: string;
  type?: TaskType;
  p?: Priority;
  due?: string;
  est?: number | null;
  note?: string;
  open?: boolean;
}

export interface QuestRepository {
  getState(user: SessionUser, tzOffsetMin?: number): Promise<QuestStatePayload>;
  resetState(user: SessionUser, tzOffsetMin?: number): Promise<QuestStatePayload>;
  updatePreferences(
    user: SessionUser,
    input: { cur?: string; sound?: boolean },
  ): Promise<{ cur: string; sound: boolean }>;
  listWorlds(user: SessionUser): Promise<World[]>;
  createWorld(
    user: SessionUser,
    input: CreateWorldInput,
    tzOffsetMin?: number,
  ): Promise<{ world: World; state: QuestStatePayload }>;
  updateWorld(
    user: SessionUser,
    worldId: string,
    input: UpdateWorldInput,
    tzOffsetMin?: number,
  ): Promise<{ world: World; state: QuestStatePayload }>;
  deleteWorld(
    user: SessionUser,
    worldId: string,
    tzOffsetMin?: number,
  ): Promise<{ deletedId: string; nextWorldId: string; state: QuestStatePayload }>;
  createLevel(
    user: SessionUser,
    worldId: string,
    input: CreateLevelInput,
    tzOffsetMin?: number,
  ): Promise<{ level: Level; state: QuestStatePayload }>;
  updateLevel(
    user: SessionUser,
    levelId: string,
    input: UpdateLevelInput,
    tzOffsetMin?: number,
  ): Promise<{ level: Level; state: QuestStatePayload }>;
  deleteLevel(
    user: SessionUser,
    levelId: string,
    tzOffsetMin?: number,
  ): Promise<{ deletedId: string; state: QuestStatePayload }>;
  createTask(
    user: SessionUser,
    levelId: string,
    input: CreateTaskInput,
    tzOffsetMin?: number,
  ): Promise<{ task: Task; state: QuestStatePayload }>;
  toggleTask(
    user: SessionUser,
    taskId: string,
    tzOffsetMin?: number,
  ): Promise<{ result: ToggleResult; state: QuestStatePayload }>;
  updateTask(
    user: SessionUser,
    taskId: string,
    input: UpdateTaskInput,
    tzOffsetMin?: number,
  ): Promise<{ task: Task; state: QuestStatePayload }>;
  deleteTask(
    user: SessionUser,
    taskId: string,
    tzOffsetMin?: number,
  ): Promise<{ deletedId: string; state: QuestStatePayload }>;
  getActivity(user: SessionUser): Promise<{ activity: ActivityEntry[]; log: string[] }>;
}

/* ---------- shared validation & DAG helpers ---------- */

const VALID_THEMES: Theme[] = ['forest', 'desert', 'space'];
const VALID_TASK_TYPES: TaskType[] = ['code', 'design', 'study', 'habit'];
const VALID_PRIORITIES: Priority[] = ['Low', 'Medium', 'High', 'Critical'];
const MAX_ACTIVITY_ENTRIES = 200;

function isValidDueDate(due: string): boolean {
  if (due === '') return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return false;
  const [y, m, d] = due.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function validateTheme(theme: unknown): Theme {
  if (typeof theme !== 'string' || !VALID_THEMES.includes(theme as Theme)) {
    throw new RepositoryError(400, 'VALIDATION_ERROR', 'Theme must be forest, desert, or space');
  }
  return theme as Theme;
}

function validateTitle(value: unknown, min: number, max: number, label: string): string {
  if (typeof value !== 'string') {
    throw new RepositoryError(400, 'VALIDATION_ERROR', `${label} must be a string`);
  }
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) {
    throw new RepositoryError(
      400,
      'VALIDATION_ERROR',
      `${label} must be between ${min} and ${max} characters`,
    );
  }
  return trimmed;
}

function validateTaskType(value: unknown): TaskType {
  if (typeof value !== 'string' || !VALID_TASK_TYPES.includes(value as TaskType)) {
    throw new RepositoryError(400, 'VALIDATION_ERROR', 'Invalid task type');
  }
  return value as TaskType;
}

function validatePriority(value: unknown): Priority {
  if (typeof value !== 'string' || !VALID_PRIORITIES.includes(value as Priority)) {
    throw new RepositoryError(400, 'VALIDATION_ERROR', 'Invalid task priority');
  }
  return value as Priority;
}

function validateEstimate(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
    throw new RepositoryError(400, 'VALIDATION_ERROR', 'Estimate must be null or a non-negative integer');
  }
  return value;
}

function validateXpBounty(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
    throw new RepositoryError(400, 'VALIDATION_ERROR', 'XP bounty must be null or a non-negative integer');
  }
  return value;
}

function edgesOfLevels(levels: Level[]): Edge[] {
  return levels.flatMap((l) => l.deps.map((depId) => ({ sourceLevelId: depId, targetLevelId: l.id })));
}

function computeWorldStatuses(levels: Level[]): Record<string, DagLevelStatus> {
  const complete = new Set(
    levels
      .filter((l) => isLevelComplete(l.tasks.map((t) => ({ isCompleted: t.done }))))
      .map((l) => l.id),
  );
  return computeStatuses(
    levels.map((l) => l.id),
    complete,
    edgesOfLevels(levels),
  );
}

function prevDateKey(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const prev = new Date(Date.UTC(y, m - 1, d) - 86_400_000);
  return `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}-${String(prev.getUTCDate()).padStart(2, '0')}`;
}

function computeStreakTransition(
  days: Record<string, number>,
  currentStreak: number,
  currentLast: string | null,
  taskDone: boolean,
  now: Date,
  tzOffsetMin?: number,
): { days: Record<string, number>; streak: number; last: string | null; today: string } {
  const nextDays = { ...days };
  const today = toDateKey(now, tzOffsetMin);
  const yesterday =
    tzOffsetMin !== undefined && Number.isFinite(tzOffsetMin)
      ? toDateKey(new Date(now.getTime() - 86_400_000), tzOffsetMin)
      : toDateKey(shiftDays(now, -1));

  let streak = currentStreak;
  let last = currentLast;

  if (taskDone) {
    if (last !== today) {
      streak = last === yesterday ? streak + 1 : 1;
      last = today;
    }
    nextDays[today] = (nextDays[today] || 0) + 1;
  } else {
    if (nextDays[today] != null) {
      nextDays[today] = Math.max(0, nextDays[today] - 1);
      if (nextDays[today] === 0) delete nextDays[today];
    }
    if ((nextDays[today] ?? 0) === 0 && last === today) {
      if ((nextDays[yesterday] ?? 0) > 0) {
        last = yesterday;
        streak = Math.max(1, streak - 1);
      } else {
        const activeKeys = Object.keys(nextDays)
          .filter((k) => (nextDays[k] ?? 0) > 0)
          .sort((a, b) => b.localeCompare(a));
        if (activeKeys.length === 0) {
          last = null;
          streak = 0;
        } else {
          const mostRecentKey = activeKeys[0];
          let counted = 0;
          let cursor = mostRecentKey;
          while ((nextDays[cursor] ?? 0) > 0) {
            counted++;
            cursor = prevDateKey(cursor);
          }
          last = mostRecentKey;
          streak = counted;
        }
      }
    }
  }

  return { days: nextDays, streak, last, today };
}

/* ---------- In-Memory Repository ---------- */

interface MemoryUserRecord {
  data: QuestData;
  activity: ActivityEntry[];
}

const globalForRepo = globalThis as unknown as {
  __questlineMemoryStore?: Map<string, MemoryUserRecord>;
  __questlineDbWarned?: boolean;
};

function getMemoryStoreMap(): Map<string, MemoryUserRecord> {
  if (!globalForRepo.__questlineMemoryStore) {
    globalForRepo.__questlineMemoryStore = new Map<string, MemoryUserRecord>();
  }
  return globalForRepo.__questlineMemoryStore;
}

export class MemoryQuestRepository implements QuestRepository {
  private getOrInitRecord(user: SessionUser): MemoryUserRecord {
    const store = getMemoryStoreMap();
    let record = store.get(user.id);
    if (!record) {
      record = {
        data: createSeed(),
        activity: [],
      };
      store.set(user.id, record);
    }
    return record;
  }

  private recordActivity(
    record: MemoryUserRecord,
    actionType: ActivityActionType,
    entityId: string | null,
    message: string,
    xpDelta = 0,
    pushToLog = true,
  ): void {
    const entry: ActivityEntry = {
      id: uid(),
      actionType,
      entityId,
      message,
      xpDelta,
      createdAt: new Date().toISOString(),
    };
    record.activity = [entry, ...record.activity].slice(0, MAX_ACTIVITY_ENTRIES);
    if (pushToLog) {
      record.data.log = pushLog(record.data.log, message);
    }
  }

  private buildPayload(record: MemoryUserRecord, user: SessionUser): QuestStatePayload {
    const cloned = structuredClone(record.data);
    return {
      ...cloned,
      activity: structuredClone(record.activity),
      user,
      storage: 'memory',
    };
  }

  private findLevelLocation(
    data: QuestData,
    levelId: string,
  ): { world: World; level: Level; levelIndex: number } {
    for (const world of data.worlds) {
      const levelIndex = world.levels.findIndex((l) => l.id === levelId);
      if (levelIndex !== -1) {
        return { world, level: world.levels[levelIndex], levelIndex };
      }
    }
    throw new RepositoryError(404, 'NOT_FOUND', 'Level not found');
  }

  private findTaskLocation(
    data: QuestData,
    taskId: string,
  ): { world: World; level: Level; task: Task; taskIndex: number } {
    for (const world of data.worlds) {
      for (const level of world.levels) {
        const taskIndex = level.tasks.findIndex((t) => t.id === taskId);
        if (taskIndex !== -1) {
          return { world, level, task: level.tasks[taskIndex], taskIndex };
        }
      }
    }
    throw new RepositoryError(404, 'NOT_FOUND', 'Task not found');
  }

  private emitStatusTransitions(
    record: MemoryUserRecord,
    world: World,
    before: Record<string, DagLevelStatus>,
    after: Record<string, DagLevelStatus>,
    logCleared: boolean,
  ): void {
    if (logCleared) {
      for (const l of world.levels) {
        if (before[l.id] !== 'COMPLETED' && after[l.id] === 'COMPLETED') {
          const xp = bounty(l);
          this.recordActivity(record, 'LEVEL_CLEARED', l.id, `${l.title} complete (+${xp} XP)`, xp);
        }
      }
    }
    for (const id of newlyUnlocked(before, after)) {
      const lvl = world.levels.find((l) => l.id === id);
      if (lvl) {
        this.recordActivity(record, 'LEVEL_UNLOCKED', lvl.id, `${lvl.title} unlocked`, 0);
      }
    }
  }

  async getState(user: SessionUser): Promise<QuestStatePayload> {
    const record = this.getOrInitRecord(user);
    return this.buildPayload(record, user);
  }

  async resetState(user: SessionUser): Promise<QuestStatePayload> {
    const store = getMemoryStoreMap();
    const record: MemoryUserRecord = {
      data: createSeed(),
      activity: [],
    };
    store.set(user.id, record);
    return this.buildPayload(record, user);
  }

  async updatePreferences(
    user: SessionUser,
    input: { cur?: string; sound?: boolean },
  ): Promise<{ cur: string; sound: boolean }> {
    const record = this.getOrInitRecord(user);
    const draft = structuredClone(record.data);
    if (input.cur !== undefined) {
      const cur = validateTitle(input.cur, 1, 128, 'Active world ID');
      const exists = draft.worlds.some((w) => w.id === cur);
      if (!exists) {
        throw new RepositoryError(404, 'NOT_FOUND', 'World not found');
      }
      draft.cur = cur;
    }
    if (input.sound !== undefined) {
      if (typeof input.sound !== 'boolean') {
        throw new RepositoryError(400, 'VALIDATION_ERROR', 'sound must be a boolean');
      }
      draft.sound = input.sound;
    }
    record.data = draft;
    return { cur: record.data.cur, sound: record.data.sound };
  }

  async listWorlds(user: SessionUser): Promise<World[]> {
    const record = this.getOrInitRecord(user);
    return structuredClone(record.data.worlds);
  }

  async createWorld(
    user: SessionUser,
    input: CreateWorldInput,
  ): Promise<{ world: World; state: QuestStatePayload }> {
    const record = this.getOrInitRecord(user);
    const name = validateTitle(input.name, 1, 40, 'World name');
    const theme = validateTheme(input.theme);
    const templateId: TemplateId = input.templateId ?? 'blank';
    if (!isTemplateId(templateId)) {
      throw new RepositoryError(400, 'VALIDATION_ERROR', 'Invalid templateId');
    }

    const draft = structuredClone(record.data);
    const world = buildWorldFromTemplate(templateId, name, theme);
    draft.worlds.push(world);
    draft.cur = world.id;
    record.data = draft;
    this.recordActivity(record, 'WORLD_CREATED', world.id, `Created world "${world.name}"`, 0);

    return {
      world: structuredClone(world),
      state: this.buildPayload(record, user),
    };
  }

  async updateWorld(
    user: SessionUser,
    worldId: string,
    input: UpdateWorldInput,
  ): Promise<{ world: World; state: QuestStatePayload }> {
    const record = this.getOrInitRecord(user);
    const draft = structuredClone(record.data);
    const worldIdx = draft.worlds.findIndex((w) => w.id === worldId);
    if (worldIdx === -1) {
      throw new RepositoryError(404, 'NOT_FOUND', 'World not found');
    }
    const world = draft.worlds[worldIdx];

    if (input.name !== undefined) {
      world.name = validateTitle(input.name, 1, 40, 'World name');
    }
    if (input.theme !== undefined) {
      world.theme = validateTheme(input.theme);
    }
    if (input.isArchived !== undefined) {
      if (typeof input.isArchived !== 'boolean') {
        throw new RepositoryError(400, 'VALIDATION_ERROR', 'isArchived must be a boolean');
      }
      if (input.isArchived) {
        if (draft.worlds.length <= 1) {
          throw new RepositoryError(400, 'LAST_ENTITY', 'Cannot archive the last remaining world');
        }
        draft.worlds.splice(worldIdx, 1);
        if (draft.cur === world.id) {
          draft.cur = draft.worlds[0].id;
        }
      }
    }

    record.data = draft;
    this.recordActivity(record, 'WORLD_UPDATED', world.id, `Updated world "${world.name}"`, 0);
    return {
      world: structuredClone(world),
      state: this.buildPayload(record, user),
    };
  }

  async deleteWorld(
    user: SessionUser,
    worldId: string,
  ): Promise<{ deletedId: string; nextWorldId: string; state: QuestStatePayload }> {
    const record = this.getOrInitRecord(user);
    const draft = structuredClone(record.data);
    const idx = draft.worlds.findIndex((w) => w.id === worldId);
    if (idx === -1) {
      throw new RepositoryError(404, 'NOT_FOUND', 'World not found');
    }
    if (draft.worlds.length <= 1) {
      throw new RepositoryError(400, 'LAST_ENTITY', 'Cannot delete the last remaining world');
    }

    const [removed] = draft.worlds.splice(idx, 1);
    const nextWorldId =
      draft.cur === worldId
        ? draft.worlds[0].id
        : draft.worlds.some((w) => w.id === draft.cur)
          ? draft.cur
          : draft.worlds[0].id;
    draft.cur = nextWorldId;
    record.data = draft;
    this.recordActivity(record, 'WORLD_DELETED', removed.id, `Deleted world "${removed.name}"`, 0);

    return {
      deletedId: worldId,
      nextWorldId,
      state: this.buildPayload(record, user),
    };
  }

  async createLevel(
    user: SessionUser,
    worldId: string,
    input: CreateLevelInput,
  ): Promise<{ level: Level; state: QuestStatePayload }> {
    const record = this.getOrInitRecord(user);
    const draft = structuredClone(record.data);
    const world = draft.worlds.find((w) => w.id === worldId);
    if (!world) {
      throw new RepositoryError(404, 'NOT_FOUND', 'World not found');
    }

    if (input.title !== undefined && typeof input.title !== 'string') {
      throw new RepositoryError(400, 'VALIDATION_ERROR', 'Level title must be a string');
    }
    const trimmedTitle = input.title?.trim() ?? '';
    if (trimmedTitle.length > 80) {
      throw new RepositoryError(400, 'VALIDATION_ERROR', 'Level title must be at most 80 characters');
    }
    const title = trimmedTitle || 'New level';

    const boss = Boolean(input.isBoss);
    const icon = boss ? '🏆' : (typeof input.icon === 'string' && input.icon.trim() ? input.icon.trim() : '⚔️');

    let x: number;
    let y: number;
    let deps: string[];

    if (input.parentId !== undefined) {
      const parent = world.levels.find((l) => l.id === input.parentId);
      if (!parent) {
        throw new RepositoryError(404, 'NOT_FOUND', 'Parent level not found in this world');
      }
      const k = world.levels.filter((l) => l.deps.includes(parent.id)).length;
      x = parent.x + (k ? (k % 2 ? 1 : -1) * 150 * Math.ceil(k / 2) : 0);
      y = parent.y + 120;
      deps = [parent.id];
    } else {
      const pos = snakeLayout(world.levels.length);
      x = pos.x;
      y = pos.y;
      deps = [];
    }

    const level: Level = {
      id: uid(),
      title,
      deps,
      boss,
      icon,
      xp: null,
      x,
      y,
      tasks: [makeTask('First task')],
    };

    world.levels.push(level);
    record.data = draft;
    this.recordActivity(record, 'LEVEL_CREATED', level.id, `Created level "${level.title}"`, 0);

    return {
      level: structuredClone(level),
      state: this.buildPayload(record, user),
    };
  }

  async updateLevel(
    user: SessionUser,
    levelId: string,
    input: UpdateLevelInput,
  ): Promise<{ level: Level; state: QuestStatePayload }> {
    const record = this.getOrInitRecord(user);
    const draft = structuredClone(record.data);
    const { world, level } = this.findLevelLocation(draft, levelId);
    const before = computeWorldStatuses(world.levels);

    let metadataChanged = false;
    let depToggled: 'added' | 'removed' | null = null;

    if (input.title !== undefined) {
      level.title = validateTitle(input.title, 1, 80, 'Level title');
      metadataChanged = true;
    }
    if (input.icon !== undefined) {
      if (typeof input.icon !== 'string' || !input.icon.trim()) {
        throw new RepositoryError(400, 'VALIDATION_ERROR', 'Level icon must be a non-empty string');
      }
      level.icon = input.icon.trim();
      metadataChanged = true;
    }
    if (input.xp !== undefined) {
      level.xp = validateXpBounty(input.xp);
      metadataChanged = true;
    }
    if (input.boss !== undefined) {
      if (typeof input.boss !== 'boolean') {
        throw new RepositoryError(400, 'VALIDATION_ERROR', 'boss must be a boolean');
      }
      level.boss = input.boss;
      metadataChanged = true;
    }
    if (input.x !== undefined) {
      if (typeof input.x !== 'number' || !Number.isFinite(input.x)) {
        throw new RepositoryError(400, 'VALIDATION_ERROR', 'x must be a finite number');
      }
      level.x = input.x;
    }
    if (input.y !== undefined) {
      if (typeof input.y !== 'number' || !Number.isFinite(input.y)) {
        throw new RepositoryError(400, 'VALIDATION_ERROR', 'y must be a finite number');
      }
      level.y = input.y;
    }

    if (input.toggleDepId !== undefined) {
      if (typeof input.toggleDepId !== 'string' || !input.toggleDepId.trim()) {
        throw new RepositoryError(400, 'VALIDATION_ERROR', 'toggleDepId must be a non-empty string');
      }
      const depId = input.toggleDepId;
      const inSameWorld = world.levels.some((l) => l.id === depId);
      if (!inSameWorld) {
        const inOtherWorld = draft.worlds.some(
          (w) => w.id !== world.id && w.levels.some((l) => l.id === depId),
        );
        if (inOtherWorld) {
          throw new RepositoryError(
            400,
            'CROSS_WORLD_DEPENDENCY',
            'Prerequisite must belong to the same world',
          );
        }
        throw new RepositoryError(404, 'NOT_FOUND', 'Prerequisite level not found');
      }

      if (level.deps.includes(depId)) {
        level.deps = level.deps.filter((d) => d !== depId);
        depToggled = 'removed';
      } else {
        if (wouldCreateCycle(edgesOfLevels(world.levels), { sourceLevelId: depId, targetLevelId: levelId })) {
          throw new RepositoryError(
            400,
            'CYCLE_DETECTED',
            'Cannot add prerequisite: would create a dependency cycle',
          );
        }
        level.deps = [...level.deps, depId];
        depToggled = 'added';
      }
    }

    const after = computeWorldStatuses(world.levels);
    record.data = draft;

    if (depToggled === 'added') {
      this.recordActivity(record, 'DEPENDENCY_UPDATED', level.id, 'Added prerequisite', 0);
    } else if (depToggled === 'removed') {
      this.recordActivity(record, 'DEPENDENCY_UPDATED', level.id, 'Removed prerequisite', 0);
    } else if (metadataChanged) {
      this.recordActivity(record, 'LEVEL_UPDATED', level.id, `Updated level "${level.title}"`, 0, false);
    }

    this.emitStatusTransitions(record, world, before, after, true);

    return {
      level: structuredClone(level),
      state: this.buildPayload(record, user),
    };
  }

  async deleteLevel(
    user: SessionUser,
    levelId: string,
  ): Promise<{ deletedId: string; state: QuestStatePayload }> {
    const record = this.getOrInitRecord(user);
    const draft = structuredClone(record.data);
    const { world, level: gone, levelIndex } = this.findLevelLocation(draft, levelId);
    if (world.levels.length <= 1) {
      throw new RepositoryError(400, 'LAST_ENTITY', 'Cannot delete the last remaining level');
    }

    const before = computeWorldStatuses(world.levels);
    world.levels.splice(levelIndex, 1);
    for (const l of world.levels) {
      if (l.deps.includes(levelId)) {
        l.deps = [...new Set([...l.deps.filter((d) => d !== levelId), ...gone.deps])];
      }
    }

    const after = computeWorldStatuses(world.levels);
    record.data = draft;
    this.recordActivity(record, 'LEVEL_DELETED', gone.id, `Removed ${gone.title}`, 0);
    this.emitStatusTransitions(record, world, before, after, true);

    return {
      deletedId: levelId,
      state: this.buildPayload(record, user),
    };
  }

  async createTask(
    user: SessionUser,
    levelId: string,
    input: CreateTaskInput,
  ): Promise<{ task: Task; state: QuestStatePayload }> {
    const record = this.getOrInitRecord(user);
    const draft = structuredClone(record.data);
    const { world, level } = this.findLevelLocation(draft, levelId);
    const before = computeWorldStatuses(world.levels);
    if (before[level.id] === 'LOCKED') {
      throw new RepositoryError(
        409,
        'LEVEL_LOCKED',
        'Complete prerequisite levels before modifying tasks',
      );
    }

    const title = validateTitle(input.title, 1, 80, 'Task title');
    const type = input.type !== undefined ? validateTaskType(input.type) : 'code';
    const p = input.p !== undefined ? validatePriority(input.p) : 'Medium';
    const due = input.due ?? '';
    if (typeof due !== 'string' || !isValidDueDate(due)) {
      throw new RepositoryError(400, 'VALIDATION_ERROR', 'due must be empty or YYYY-MM-DD');
    }
    const est = input.est !== undefined ? validateEstimate(input.est) : null;
    const note = input.note ?? '';
    if (typeof note !== 'string' || note.length > 10000) {
      throw new RepositoryError(400, 'VALIDATION_ERROR', 'note must be at most 10000 characters');
    }

    const task: Task = {
      ...makeTask(title, type, p, due, est),
      note,
    };
    level.tasks.push(task);

    const after = computeWorldStatuses(world.levels);
    record.data = draft;
    this.recordActivity(record, 'TASK_CREATED', task.id, `Added "${task.t}"`, 0);
    this.emitStatusTransitions(record, world, before, after, false);

    return {
      task: structuredClone(task),
      state: this.buildPayload(record, user),
    };
  }

  async toggleTask(
    user: SessionUser,
    taskId: string,
    tzOffsetMin?: number,
  ): Promise<{ result: ToggleResult; state: QuestStatePayload }> {
    const record = this.getOrInitRecord(user);
    const { world, level, task } = this.findTaskLocation(record.data, taskId);
    const statuses = computeWorldStatuses(world.levels);
    if (statuses[level.id] === 'LOCKED') {
      throw new RepositoryError(
        409,
        'LEVEL_LOCKED',
        'Complete prerequisite levels before modifying tasks',
      );
    }

    const prevCur = record.data.cur;
    const draft = structuredClone(record.data);
    draft.cur = world.id;
    const now = new Date();
    const result = applyToggle(draft, level.id, task.id, now, tzOffsetMin);
    if (!result) {
      throw new RepositoryError(
        409,
        'LEVEL_LOCKED',
        'Complete prerequisite levels before modifying tasks',
      );
    }
    draft.cur = prevCur;
    record.data = draft;

    if (result.taskDone) {
      this.recordActivity(
        record,
        'TASK_COMPLETED',
        task.id,
        `Cleared "${task.t}" (+${TASK_XP} XP)`,
        TASK_XP,
        false,
      );
    } else {
      this.recordActivity(
        record,
        'TASK_UNCHECKED',
        task.id,
        `Unchecked "${task.t}"`,
        -TASK_XP,
        false,
      );
    }
    for (const c of result.cleared) {
      this.recordActivity(
        record,
        'LEVEL_CLEARED',
        c.id,
        `${c.title} complete (+${c.bounty} XP)`,
        c.bounty,
        false,
      );
    }
    for (const u of result.unlocked) {
      this.recordActivity(record, 'LEVEL_UNLOCKED', u.id, `${u.title} unlocked`, 0, false);
    }

    return {
      result,
      state: this.buildPayload(record, user),
    };
  }

  async updateTask(
    user: SessionUser,
    taskId: string,
    input: UpdateTaskInput,
  ): Promise<{ task: Task; state: QuestStatePayload }> {
    const record = this.getOrInitRecord(user);
    const draft = structuredClone(record.data);
    const { task } = this.findTaskLocation(draft, taskId);

    let substantiveChange = false;

    if (input.t !== undefined) {
      task.t = validateTitle(input.t, 1, 80, 'Task title');
      substantiveChange = true;
    }
    if (input.type !== undefined) {
      task.type = validateTaskType(input.type);
      substantiveChange = true;
    }
    if (input.p !== undefined) {
      task.p = validatePriority(input.p);
      substantiveChange = true;
    }
    if (input.due !== undefined) {
      if (typeof input.due !== 'string' || !isValidDueDate(input.due)) {
        throw new RepositoryError(400, 'VALIDATION_ERROR', 'due must be empty or YYYY-MM-DD');
      }
      task.due = input.due;
      substantiveChange = true;
    }
    if (input.est !== undefined) {
      task.est = validateEstimate(input.est);
      substantiveChange = true;
    }
    if (input.note !== undefined) {
      if (typeof input.note !== 'string' || input.note.length > 10000) {
        throw new RepositoryError(400, 'VALIDATION_ERROR', 'note must be at most 10000 characters');
      }
      task.note = input.note;
      substantiveChange = true;
    }
    if (input.open !== undefined) {
      if (typeof input.open !== 'boolean') {
        throw new RepositoryError(400, 'VALIDATION_ERROR', 'open must be a boolean');
      }
      task.open = input.open;
    }

    record.data = draft;
    if (substantiveChange) {
      this.recordActivity(record, 'TASK_UPDATED', task.id, `Updated "${task.t}"`, 0, false);
    }

    return {
      task: structuredClone(task),
      state: this.buildPayload(record, user),
    };
  }

  async deleteTask(
    user: SessionUser,
    taskId: string,
  ): Promise<{ deletedId: string; state: QuestStatePayload }> {
    const record = this.getOrInitRecord(user);
    const draft = structuredClone(record.data);
    const { world, level, task, taskIndex } = this.findTaskLocation(draft, taskId);
    const before = computeWorldStatuses(world.levels);

    level.tasks.splice(taskIndex, 1);
    const after = computeWorldStatuses(world.levels);

    record.data = draft;
    this.recordActivity(record, 'TASK_DELETED', task.id, `Removed "${task.t}"`, 0);
    this.emitStatusTransitions(record, world, before, after, true);

    return {
      deletedId: taskId,
      state: this.buildPayload(record, user),
    };
  }

  async getActivity(user: SessionUser): Promise<{ activity: ActivityEntry[]; log: string[] }> {
    const record = this.getOrInitRecord(user);
    return {
      activity: structuredClone(record.activity),
      log: [...record.data.log],
    };
  }
}

/* ---------- Prisma / PostgreSQL Repository ---------- */

type PrismaLevelStatus = 'LOCKED' | 'ACTIVE' | 'COMPLETED';
type PrismaTaskType = 'STANDARD' | 'DAILY_HABIT' | 'RESEARCH_SPIKE' | 'CREATIVE_DELIVERABLE';
type PrismaPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

type DbJsonPrimitive = string | number | boolean | null;
type DbJsonValue = DbJsonPrimitive | DbJsonValue[] | { [key: string]: DbJsonValue };

interface DbUserRow {
  id: string;
  email: string;
  name: string | null;
  totalXp: number;
  currentStreak: number;
  lastActiveAt: Date | null;
}

interface DbTaskRow {
  id: string;
  levelId: string;
  title: string;
  description: string | null;
  taskType: PrismaTaskType;
  priority: PrismaPriority;
  isCompleted: boolean;
  completedAt: Date | null;
  dueDate: Date | null;
  estimateMin: number | null;
  sortOrder: number;
}

interface DbEdgeRow {
  id: string;
  sourceLevelId: string;
  targetLevelId: string;
}

interface DbLevelRow {
  id: string;
  worldId: string;
  title: string;
  icon: string | null;
  posX: number;
  posY: number;
  status: PrismaLevelStatus;
  levelOrder: number;
  isBoss: boolean;
  xpBounty: number | null;
  tasks: DbTaskRow[];
  prerequisiteEdges: DbEdgeRow[];
}

interface DbWorldRow {
  id: string;
  userId: string;
  title: string;
  themeKey: string;
  isArchived: boolean;
  createdAt: Date;
  levels: DbLevelRow[];
}

interface DbActivityLogRow {
  id: string;
  userId: string;
  actionType: string;
  entityId: string | null;
  metadata: DbJsonValue | null;
  createdAt: Date;
}

interface DbWorldUpdateData {
  title?: string;
  themeKey?: string;
  isArchived?: boolean;
}

interface DbLevelUpdateData {
  title?: string;
  icon?: string | null;
  xpBounty?: number | null;
  isBoss?: boolean;
  posX?: number;
  posY?: number;
  status?: PrismaLevelStatus;
}

interface DbTaskUpdateData {
  title?: string;
  description?: string | null;
  taskType?: PrismaTaskType;
  priority?: PrismaPriority;
  isCompleted?: boolean;
  completedAt?: Date | null;
  dueDate?: Date | null;
  estimateMin?: number | null;
}

interface TxClient {
  user: {
    upsert(args: {
      where: { id: string };
      update: Record<string, unknown>;
      create: Record<string, unknown>;
    }): Promise<DbUserRow>;
    findUniqueOrThrow(args: { where: { id: string } }): Promise<DbUserRow>;
    update(args: { where: { id: string }; data: Record<string, unknown> }): Promise<DbUserRow>;
  };
  world: {
    count(args: { where: Record<string, unknown> }): Promise<number>;
    findUnique(args: { where: { id: string }; select: { id: boolean } }): Promise<{ id: string } | null>;
    findMany(args: Record<string, unknown>): Promise<DbWorldRow[]>;
    create(args: { data: Record<string, unknown> }): Promise<{ id: string }>;
    update(args: { where: { id: string }; data: DbWorldUpdateData }): Promise<{ id: string; title: string; themeKey: string }>;
    delete(args: { where: { id: string } }): Promise<{ id: string }>;
    deleteMany(args: { where: { userId: string } }): Promise<{ count: number }>;
  };
  level: {
    create(args: { data: Record<string, unknown> }): Promise<{ id: string }>;
    update(args: { where: { id: string }; data: DbLevelUpdateData }): Promise<{ id: string }>;
    delete(args: { where: { id: string } }): Promise<{ id: string }>;
  };
  levelDependency: {
    create(args: { data: { sourceLevelId: string; targetLevelId: string } }): Promise<{ id: string }>;
    createMany(args: { data: { sourceLevelId: string; targetLevelId: string }[]; skipDuplicates?: boolean }): Promise<{ count: number }>;
    deleteMany(args: { where: { sourceLevelId: string; targetLevelId: string } }): Promise<{ count: number }>;
  };
  task: {
    create(args: { data: Record<string, unknown> }): Promise<{ id: string }>;
    update(args: { where: { id: string }; data: DbTaskUpdateData }): Promise<{ id: string }>;
    delete(args: { where: { id: string } }): Promise<{ id: string }>;
  };
  activityLog: {
    findMany(args: { where: { userId: string }; orderBy: { createdAt: 'asc' | 'desc' } }): Promise<DbActivityLogRow[]>;
    create(args: {
      data: {
        userId: string;
        actionType: string;
        entityId: string | null;
        metadata: DbJsonValue;
      };
    }): Promise<DbActivityLogRow>;
    deleteMany(args: { where: { userId: string } }): Promise<{ count: number }>;
  };
}

const TO_PRISMA_TASK_TYPE: Record<TaskType, PrismaTaskType> = {
  code: 'STANDARD',
  design: 'CREATIVE_DELIVERABLE',
  study: 'RESEARCH_SPIKE',
  habit: 'DAILY_HABIT',
};

const FROM_PRISMA_TASK_TYPE: Record<PrismaTaskType, TaskType> = {
  STANDARD: 'code',
  CREATIVE_DELIVERABLE: 'design',
  RESEARCH_SPIKE: 'study',
  DAILY_HABIT: 'habit',
};

const TO_PRISMA_PRIORITY: Record<Priority, PrismaPriority> = {
  Low: 'LOW',
  Medium: 'MEDIUM',
  High: 'HIGH',
  Critical: 'CRITICAL',
};

const FROM_PRISMA_PRIORITY: Record<PrismaPriority, Priority> = {
  LOW: 'Low',
  MEDIUM: 'Medium',
  HIGH: 'High',
  CRITICAL: 'Critical',
};

function toUtcDateOnly(due: string): Date | null {
  return due ? new Date(`${due}T00:00:00.000Z`) : null;
}

function fromUtcDateOnly(date: Date | null): string {
  return date ? date.toISOString().slice(0, 10) : '';
}

interface ParsedMetadata {
  dateKey?: string;
  message?: string;
  xpDelta?: number;
  cur?: string;
  sound?: boolean;
}

function parseMeta(meta: DbJsonValue | null): ParsedMetadata {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return {};
  return meta as unknown as ParsedMetadata;
}

export class PrismaQuestRepository implements QuestRepository {
  constructor(private readonly prisma: PrismaClient) {}

  private async ensureUserAndSeed(user: SessionUser, tx: TxClient): Promise<void> {
    await tx.user.upsert({
      where: { id: user.id },
      update: { email: user.email, name: user.name },
      create: {
        id: user.id,
        email: user.email,
        name: user.name,
        totalXp: 0,
        currentStreak: 0,
      },
    });

    const existingWorldsCount = await tx.world.count({ where: { userId: user.id } });
    if (existingWorldsCount > 0) return;

    await this.seedUserWorlds(user.id, tx);
  }

  private async seedUserWorlds(userId: string, tx: TxClient): Promise<string> {
    const seed = createSeed();
    const existingCount = await tx.world.count({
      where: { id: { in: seed.worlds.map((w) => w.id) } },
    });
    const remapIds = existingCount > 0;
    const idMap = new Map<string, string>();
    const mapId = (rawId: string): string => {
      if (!remapIds) return rawId;
      let next = idMap.get(rawId);
      if (!next) {
        next = uid();
        idMap.set(rawId, next);
      }
      return next;
    };

    for (const world of seed.worlds) {
      const worldId = mapId(world.id);
      await tx.world.create({
        data: {
          id: worldId,
          userId,
          title: world.name,
          themeKey: world.theme,
          isArchived: false,
        },
      });

      const statuses = computeWorldStatuses(world.levels);
      for (let i = 0; i < world.levels.length; i++) {
        const lvl = world.levels[i];
        const levelId = mapId(lvl.id);
        await tx.level.create({
          data: {
            id: levelId,
            worldId,
            title: lvl.title,
            icon: lvl.icon,
            posX: lvl.x,
            posY: lvl.y,
            status: statuses[lvl.id] as PrismaLevelStatus,
            levelOrder: i,
            isBoss: lvl.boss,
            xpBounty: lvl.xp,
          },
        });

        for (let j = 0; j < lvl.tasks.length; j++) {
          const t = lvl.tasks[j];
          await tx.task.create({
            data: {
              id: mapId(t.id),
              levelId,
              title: t.t,
              description: t.note,
              taskType: TO_PRISMA_TASK_TYPE[t.type],
              priority: TO_PRISMA_PRIORITY[t.p],
              isCompleted: t.done,
              dueDate: toUtcDateOnly(t.due),
              estimateMin: t.est,
              sortOrder: j,
            },
          });
        }
      }

      for (const lvl of world.levels) {
        const targetLevelId = mapId(lvl.id);
        for (const dep of lvl.deps) {
          await tx.levelDependency.create({
            data: {
              sourceLevelId: mapId(dep),
              targetLevelId,
            },
          });
        }
      }
    }

    return mapId(seed.cur);
  }

  private async loadSnapshot(
    user: SessionUser,
    tx: TxClient,
    tzOffsetMin?: number,
  ): Promise<{
    state: QuestStatePayload;
    worlds: World[];
    streak: number;
    last: string | null;
    days: Record<string, number>;
  }> {
    const dbUser = await tx.user.findUniqueOrThrow({ where: { id: user.id } });
    const dbWorlds = await tx.world.findMany({
      where: { userId: user.id, isArchived: false },
      orderBy: { createdAt: 'asc' },
      include: {
        levels: {
          orderBy: { levelOrder: 'asc' },
          include: {
            tasks: { orderBy: { sortOrder: 'asc' } },
            prerequisiteEdges: true,
          },
        },
      },
    });

    const worlds: World[] = dbWorlds.map((w) => ({
      id: w.id,
      name: w.title,
      theme: (VALID_THEMES.includes(w.themeKey as Theme) ? w.themeKey : 'forest') as Theme,
      levels: w.levels.map((l) => ({
        id: l.id,
        title: l.title,
        deps: l.prerequisiteEdges.map((e) => e.sourceLevelId),
        boss: l.isBoss,
        icon: l.icon ?? (l.isBoss ? '🏆' : '⚔️'),
        xp: l.xpBounty,
        x: l.posX,
        y: l.posY,
        tasks: l.tasks.map((t) => ({
          id: t.id,
          t: t.title,
          type: FROM_PRISMA_TASK_TYPE[t.taskType],
          p: FROM_PRISMA_PRIORITY[t.priority],
          due: fromUtcDateOnly(t.dueDate),
          est: t.estimateMin,
          note: t.description ?? '',
          done: t.isCompleted,
          open: false,
        })),
      })),
    }));

    const logs = await tx.activityLog.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: 'asc' },
    });

    let cur = worlds[0]?.id ?? '';
    let sound = true;
    const days: Record<string, number> = {};
    let hasTaskLogEvents = false;
    const activityChronological: ActivityEntry[] = [];

    for (const row of logs) {
      const meta = parseMeta(row.metadata);
      if (row.actionType === 'PREFERENCES_UPDATED') {
        if (typeof meta.cur === 'string' && worlds.some((w) => w.id === meta.cur)) {
          cur = meta.cur;
        }
        if (typeof meta.sound === 'boolean') {
          sound = meta.sound;
        }
        continue;
      }

      if (row.actionType === 'TASK_COMPLETED' && typeof meta.dateKey === 'string') {
        hasTaskLogEvents = true;
        days[meta.dateKey] = (days[meta.dateKey] || 0) + 1;
      } else if (row.actionType === 'TASK_UNCHECKED' && typeof meta.dateKey === 'string') {
        hasTaskLogEvents = true;
        if (days[meta.dateKey] != null) {
          days[meta.dateKey] = Math.max(0, days[meta.dateKey] - 1);
          if (days[meta.dateKey] === 0) delete days[meta.dateKey];
        }
      }

      activityChronological.push({
        id: row.id,
        actionType: row.actionType as ActivityActionType,
        entityId: row.entityId,
        message: typeof meta.message === 'string' ? meta.message : row.actionType,
        xpDelta: typeof meta.xpDelta === 'number' ? meta.xpDelta : 0,
        createdAt: row.createdAt.toISOString(),
      });
    }

    if (!hasTaskLogEvents) {
      for (const w of dbWorlds) {
        for (const l of w.levels) {
          for (const t of l.tasks) {
            if (t.isCompleted && t.completedAt) {
              const key = toDateKey(t.completedAt, tzOffsetMin);
              days[key] = (days[key] || 0) + 1;
            }
          }
        }
      }
    }

    const activity = activityChronological.reverse().slice(0, MAX_ACTIVITY_ENTRIES);
    const log = activity.slice(0, 20).map((entry) => entry.message);
    const last = dbUser.lastActiveAt ? fromUtcDateOnly(dbUser.lastActiveAt) : null;

    return {
      state: {
        worlds,
        cur,
        streak: dbUser.currentStreak,
        last,
        days,
        log,
        sound,
        activity,
        user,
        storage: 'prisma',
      },
      worlds,
      streak: dbUser.currentStreak,
      last,
      days,
    };
  }

  private async logAction(
    tx: TxClient,
    userId: string,
    actionType: ActivityActionType,
    entityId: string | null,
    metadata: ParsedMetadata,
  ): Promise<void> {
    await tx.activityLog.create({
      data: {
        userId,
        actionType,
        entityId,
        metadata: metadata as unknown as DbJsonValue,
      },
    });
  }

  private async syncWorldStatusesAndUserStats(
    tx: TxClient,
    userId: string,
    world: World,
    before: Record<string, DagLevelStatus>,
    options: { logCleared: boolean; streak?: number; last?: string | null },
  ): Promise<void> {
    const after = computeWorldStatuses(world.levels);

    for (const lvl of world.levels) {
      if (after[lvl.id] !== before[lvl.id]) {
        await tx.level.update({
          where: { id: lvl.id },
          data: { status: after[lvl.id] as PrismaLevelStatus },
        });
      }
      if (options.logCleared && before[lvl.id] !== 'COMPLETED' && after[lvl.id] === 'COMPLETED') {
        const xp = bounty(lvl);
        await this.logAction(tx, userId, 'LEVEL_CLEARED', lvl.id, {
          message: `${lvl.title} complete (+${xp} XP)`,
          xpDelta: xp,
        });
      }
    }

    for (const unlockedId of newlyUnlocked(before, after)) {
      const unlocked = world.levels.find((l) => l.id === unlockedId);
      if (unlocked) {
        await this.logAction(tx, userId, 'LEVEL_UNLOCKED', unlocked.id, {
          message: `${unlocked.title} unlocked`,
          xpDelta: 0,
        });
      }
    }

    const dbWorlds = await tx.world.findMany({
      where: { userId, isArchived: false },
      include: {
        levels: {
          include: {
            tasks: true,
            prerequisiteEdges: true,
          },
        },
      },
    });
    const allWorlds: World[] = dbWorlds.map((w) => ({
      id: w.id,
      name: w.title,
      theme: (VALID_THEMES.includes(w.themeKey as Theme) ? w.themeKey : 'forest') as Theme,
      levels: w.levels.map((l) => ({
        id: l.id,
        title: l.title,
        deps: l.prerequisiteEdges.map((e) => e.sourceLevelId),
        boss: l.isBoss,
        icon: l.icon ?? '⚔️',
        xp: l.xpBounty,
        x: l.posX,
        y: l.posY,
        tasks: l.tasks.map((t) => ({
          id: t.id,
          t: t.title,
          type: FROM_PRISMA_TASK_TYPE[t.taskType],
          p: FROM_PRISMA_PRIORITY[t.priority],
          due: fromUtcDateOnly(t.dueDate),
          est: t.estimateMin,
          note: t.description ?? '',
          done: t.isCompleted,
          open: false,
        })),
      })),
    }));

    const nextTotalXp = totalXp(allWorlds);
    await tx.user.update({
      where: { id: userId },
      data: {
        totalXp: nextTotalXp,
        ...(options.streak !== undefined ? { currentStreak: options.streak } : {}),
        ...(options.last !== undefined
          ? { lastActiveAt: options.last ? toUtcDateOnly(options.last) : null }
          : {}),
      },
    });
  }

  async getState(user: SessionUser, tzOffsetMin?: number): Promise<QuestStatePayload> {
    return this.prisma.$transaction(async (tx: TxClient) => {
      await this.ensureUserAndSeed(user, tx);
      const { state } = await this.loadSnapshot(user, tx, tzOffsetMin);
      return state;
    });
  }

  async resetState(user: SessionUser, tzOffsetMin?: number): Promise<QuestStatePayload> {
    return this.prisma.$transaction(async (tx: TxClient) => {
      await tx.user.upsert({
        where: { id: user.id },
        update: { email: user.email, name: user.name, totalXp: 0, currentStreak: 0, lastActiveAt: null },
        create: { id: user.id, email: user.email, name: user.name, totalXp: 0, currentStreak: 0 },
      });
      await tx.activityLog.deleteMany({ where: { userId: user.id } });
      await tx.world.deleteMany({ where: { userId: user.id } });
      await this.seedUserWorlds(user.id, tx);
      const { state } = await this.loadSnapshot(user, tx, tzOffsetMin);
      return state;
    });
  }

  async updatePreferences(
    user: SessionUser,
    input: { cur?: string; sound?: boolean },
  ): Promise<{ cur: string; sound: boolean }> {
    return this.prisma.$transaction(async (tx: TxClient) => {
      await this.ensureUserAndSeed(user, tx);
      const { state } = await this.loadSnapshot(user, tx);
      let nextCur = state.cur;
      let nextSound = state.sound;

      if (input.cur !== undefined) {
        const cur = validateTitle(input.cur, 1, 128, 'Active world ID');
        if (!state.worlds.some((w) => w.id === cur)) {
          throw new RepositoryError(404, 'NOT_FOUND', 'World not found');
        }
        nextCur = cur;
      }
      if (input.sound !== undefined) {
        if (typeof input.sound !== 'boolean') {
          throw new RepositoryError(400, 'VALIDATION_ERROR', 'sound must be a boolean');
        }
        nextSound = input.sound;
      }

      await this.logAction(tx, user.id, 'PREFERENCES_UPDATED', null, {
        cur: nextCur,
        sound: nextSound,
      });

      return { cur: nextCur, sound: nextSound };
    });
  }

  async listWorlds(user: SessionUser): Promise<World[]> {
    const state = await this.getState(user);
    return state.worlds;
  }

  async createWorld(
    user: SessionUser,
    input: CreateWorldInput,
    tzOffsetMin?: number,
  ): Promise<{ world: World; state: QuestStatePayload }> {
    const name = validateTitle(input.name, 1, 40, 'World name');
    const theme = validateTheme(input.theme);
    const templateId: TemplateId = input.templateId ?? 'blank';
    if (!isTemplateId(templateId)) {
      throw new RepositoryError(400, 'VALIDATION_ERROR', 'Invalid templateId');
    }

    const built = buildWorldFromTemplate(templateId, name, theme);

    return this.prisma.$transaction(async (tx: TxClient) => {
      await this.ensureUserAndSeed(user, tx);
      const prev = await this.loadSnapshot(user, tx, tzOffsetMin);

      await tx.world.create({
        data: {
          id: built.id,
          userId: user.id,
          title: built.name,
          themeKey: built.theme,
          isArchived: false,
        },
      });

      const statuses = computeWorldStatuses(built.levels);
      for (let i = 0; i < built.levels.length; i++) {
        const lvl = built.levels[i];
        await tx.level.create({
          data: {
            id: lvl.id,
            worldId: built.id,
            title: lvl.title,
            icon: lvl.icon,
            posX: lvl.x,
            posY: lvl.y,
            status: statuses[lvl.id] as PrismaLevelStatus,
            levelOrder: i,
            isBoss: lvl.boss,
            xpBounty: lvl.xp,
          },
        });
        for (let j = 0; j < lvl.tasks.length; j++) {
          const t = lvl.tasks[j];
          await tx.task.create({
            data: {
              id: t.id,
              levelId: lvl.id,
              title: t.t,
              description: t.note,
              taskType: TO_PRISMA_TASK_TYPE[t.type],
              priority: TO_PRISMA_PRIORITY[t.p],
              isCompleted: t.done,
              dueDate: toUtcDateOnly(t.due),
              estimateMin: t.est,
              sortOrder: j,
            },
          });
        }
      }

      for (const lvl of built.levels) {
        for (const dep of lvl.deps) {
          await tx.levelDependency.create({
            data: { sourceLevelId: dep, targetLevelId: lvl.id },
          });
        }
      }

      await this.logAction(tx, user.id, 'PREFERENCES_UPDATED', null, {
        cur: built.id,
        sound: prev.state.sound,
      });
      await this.logAction(tx, user.id, 'WORLD_CREATED', built.id, {
        message: `Created world "${built.name}"`,
        xpDelta: 0,
      });

      const { state } = await this.loadSnapshot(user, tx, tzOffsetMin);
      const created = state.worlds.find((w) => w.id === built.id) ?? built;
      return { world: created, state };
    });
  }

  async updateWorld(
    user: SessionUser,
    worldId: string,
    input: UpdateWorldInput,
    tzOffsetMin?: number,
  ): Promise<{ world: World; state: QuestStatePayload }> {
    return this.prisma.$transaction(async (tx: TxClient) => {
      await this.ensureUserAndSeed(user, tx);
      const { state: prevState, worlds } = await this.loadSnapshot(user, tx, tzOffsetMin);
      const existing = worlds.find((w) => w.id === worldId);
      if (!existing) {
        throw new RepositoryError(404, 'NOT_FOUND', 'World not found');
      }

      const data: DbWorldUpdateData = {};
      if (input.name !== undefined) {
        data.title = validateTitle(input.name, 1, 40, 'World name');
      }
      if (input.theme !== undefined) {
        data.themeKey = validateTheme(input.theme);
      }
      if (input.isArchived !== undefined) {
        if (typeof input.isArchived !== 'boolean') {
          throw new RepositoryError(400, 'VALIDATION_ERROR', 'isArchived must be a boolean');
        }
        if (input.isArchived && worlds.length <= 1) {
          throw new RepositoryError(400, 'LAST_ENTITY', 'Cannot archive the last remaining world');
        }
        data.isArchived = input.isArchived;
      }

      const updated = await tx.world.update({ where: { id: worldId }, data });

      if (input.isArchived && prevState.cur === worldId) {
        const nextWorld = worlds.find((w) => w.id !== worldId);
        if (nextWorld) {
          await this.logAction(tx, user.id, 'PREFERENCES_UPDATED', null, {
            cur: nextWorld.id,
            sound: prevState.sound,
          });
        }
      }

      await this.logAction(tx, user.id, 'WORLD_UPDATED', worldId, {
        message: `Updated world "${updated.title}"`,
        xpDelta: 0,
      });

      if (input.isArchived !== undefined) {
        const syncTarget = worlds.find((w) => w.id !== worldId) ?? existing;
        await this.syncWorldStatusesAndUserStats(
          tx,
          user.id,
          syncTarget,
          computeWorldStatuses(syncTarget.levels),
          { logCleared: false },
        );
      }

      const { state } = await this.loadSnapshot(user, tx, tzOffsetMin);
      const worldOut: World =
        state.worlds.find((w) => w.id === worldId) ?? {
          ...existing,
          name: updated.title,
          theme: updated.themeKey as Theme,
        };
      return { world: worldOut, state };
    });
  }

  async deleteWorld(
    user: SessionUser,
    worldId: string,
    tzOffsetMin?: number,
  ): Promise<{ deletedId: string; nextWorldId: string; state: QuestStatePayload }> {
    return this.prisma.$transaction(async (tx: TxClient) => {
      await this.ensureUserAndSeed(user, tx);
      const { state: prevState, worlds } = await this.loadSnapshot(user, tx, tzOffsetMin);
      const existing = worlds.find((w) => w.id === worldId);
      if (!existing) {
        throw new RepositoryError(404, 'NOT_FOUND', 'World not found');
      }
      if (worlds.length <= 1) {
        throw new RepositoryError(400, 'LAST_ENTITY', 'Cannot delete the last remaining world');
      }

      await tx.world.delete({ where: { id: worldId } });
      const remaining = worlds.filter((w) => w.id !== worldId);
      const nextWorldId =
        prevState.cur === worldId
          ? remaining[0].id
          : remaining.some((w) => w.id === prevState.cur)
            ? prevState.cur
            : remaining[0].id;

      await this.logAction(tx, user.id, 'PREFERENCES_UPDATED', null, {
        cur: nextWorldId,
        sound: prevState.sound,
      });
      await this.logAction(tx, user.id, 'WORLD_DELETED', worldId, {
        message: `Deleted world "${existing.name}"`,
        xpDelta: 0,
      });

      const dummyWorld: World = remaining[0];
      await this.syncWorldStatusesAndUserStats(tx, user.id, dummyWorld, computeWorldStatuses(dummyWorld.levels), {
        logCleared: false,
      });

      const { state } = await this.loadSnapshot(user, tx, tzOffsetMin);
      return { deletedId: worldId, nextWorldId, state };
    });
  }

  async createLevel(
    user: SessionUser,
    worldId: string,
    input: CreateLevelInput,
    tzOffsetMin?: number,
  ): Promise<{ level: Level; state: QuestStatePayload }> {
    if (input.title !== undefined && typeof input.title !== 'string') {
      throw new RepositoryError(400, 'VALIDATION_ERROR', 'Level title must be a string');
    }
    const trimmedTitle = input.title?.trim() ?? '';
    if (trimmedTitle.length > 80) {
      throw new RepositoryError(400, 'VALIDATION_ERROR', 'Level title must be at most 80 characters');
    }
    const title = trimmedTitle || 'New level';
    const boss = Boolean(input.isBoss);
    const icon = boss ? '🏆' : (typeof input.icon === 'string' && input.icon.trim() ? input.icon.trim() : '⚔️');

    return this.prisma.$transaction(async (tx: TxClient) => {
      await this.ensureUserAndSeed(user, tx);
      const { worlds } = await this.loadSnapshot(user, tx, tzOffsetMin);
      const world = worlds.find((w) => w.id === worldId);
      if (!world) {
        throw new RepositoryError(404, 'NOT_FOUND', 'World not found');
      }

      let x: number;
      let y: number;
      let deps: string[];

      if (input.parentId !== undefined) {
        const parent = world.levels.find((l) => l.id === input.parentId);
        if (!parent) {
          throw new RepositoryError(404, 'NOT_FOUND', 'Parent level not found in this world');
        }
        const k = world.levels.filter((l) => l.deps.includes(parent.id)).length;
        x = parent.x + (k ? (k % 2 ? 1 : -1) * 150 * Math.ceil(k / 2) : 0);
        y = parent.y + 120;
        deps = [parent.id];
      } else {
        const pos = snakeLayout(world.levels.length);
        x = pos.x;
        y = pos.y;
        deps = [];
      }

      const newLevel: Level = {
        id: uid(),
        title,
        deps,
        boss,
        icon,
        xp: null,
        x,
        y,
        tasks: [makeTask('First task')],
      };

      const nextLevels = [...world.levels, newLevel];
      const nextStatuses = computeWorldStatuses(nextLevels);

      await tx.level.create({
        data: {
          id: newLevel.id,
          worldId: world.id,
          title: newLevel.title,
          icon: newLevel.icon,
          posX: newLevel.x,
          posY: newLevel.y,
          status: nextStatuses[newLevel.id] as PrismaLevelStatus,
          levelOrder: world.levels.length,
          isBoss: newLevel.boss,
          xpBounty: newLevel.xp,
        },
      });

      for (const depId of deps) {
        await tx.levelDependency.create({
          data: { sourceLevelId: depId, targetLevelId: newLevel.id },
        });
      }

      const starter = newLevel.tasks[0];
      await tx.task.create({
        data: {
          id: starter.id,
          levelId: newLevel.id,
          title: starter.t,
          description: starter.note,
          taskType: TO_PRISMA_TASK_TYPE[starter.type],
          priority: TO_PRISMA_PRIORITY[starter.p],
          isCompleted: false,
          dueDate: null,
          estimateMin: starter.est,
          sortOrder: 0,
        },
      });

      await this.logAction(tx, user.id, 'LEVEL_CREATED', newLevel.id, {
        message: `Created level "${newLevel.title}"`,
        xpDelta: 0,
      });

      const { state } = await this.loadSnapshot(user, tx, tzOffsetMin);
      const created = state.worlds.find((w) => w.id === worldId)?.levels.find((l) => l.id === newLevel.id) ?? newLevel;
      return { level: created, state };
    });
  }

  async updateLevel(
    user: SessionUser,
    levelId: string,
    input: UpdateLevelInput,
    tzOffsetMin?: number,
  ): Promise<{ level: Level; state: QuestStatePayload }> {
    return this.prisma.$transaction(async (tx: TxClient) => {
      await this.ensureUserAndSeed(user, tx);
      const { worlds } = await this.loadSnapshot(user, tx, tzOffsetMin);

      let world: World | undefined;
      let level: Level | undefined;
      for (const w of worlds) {
        const found = w.levels.find((l) => l.id === levelId);
        if (found) {
          world = w;
          level = found;
          break;
        }
      }
      if (!world || !level) {
        throw new RepositoryError(404, 'NOT_FOUND', 'Level not found');
      }

      const before = computeWorldStatuses(world.levels);
      const patch: DbLevelUpdateData = {};
      let metadataChanged = false;
      let depToggled: 'added' | 'removed' | null = null;

      if (input.title !== undefined) {
        const title = validateTitle(input.title, 1, 80, 'Level title');
        level.title = title;
        patch.title = title;
        metadataChanged = true;
      }
      if (input.icon !== undefined) {
        if (typeof input.icon !== 'string' || !input.icon.trim()) {
          throw new RepositoryError(400, 'VALIDATION_ERROR', 'Level icon must be a non-empty string');
        }
        level.icon = input.icon.trim();
        patch.icon = level.icon;
        metadataChanged = true;
      }
      if (input.xp !== undefined) {
        level.xp = validateXpBounty(input.xp);
        patch.xpBounty = level.xp;
        metadataChanged = true;
      }
      if (input.boss !== undefined) {
        if (typeof input.boss !== 'boolean') {
          throw new RepositoryError(400, 'VALIDATION_ERROR', 'boss must be a boolean');
        }
        level.boss = input.boss;
        patch.isBoss = input.boss;
        metadataChanged = true;
      }
      if (input.x !== undefined) {
        if (typeof input.x !== 'number' || !Number.isFinite(input.x)) {
          throw new RepositoryError(400, 'VALIDATION_ERROR', 'x must be a finite number');
        }
        level.x = input.x;
        patch.posX = input.x;
      }
      if (input.y !== undefined) {
        if (typeof input.y !== 'number' || !Number.isFinite(input.y)) {
          throw new RepositoryError(400, 'VALIDATION_ERROR', 'y must be a finite number');
        }
        level.y = input.y;
        patch.posY = input.y;
      }

      if (input.toggleDepId !== undefined) {
        if (typeof input.toggleDepId !== 'string' || !input.toggleDepId.trim()) {
          throw new RepositoryError(400, 'VALIDATION_ERROR', 'toggleDepId must be a non-empty string');
        }
        const depId = input.toggleDepId;
        const inSameWorld = world.levels.some((l) => l.id === depId);
        if (!inSameWorld) {
          const inOtherWorld = worlds.some(
            (w) => w.id !== world.id && w.levels.some((l) => l.id === depId),
          );
          if (inOtherWorld) {
            throw new RepositoryError(
              400,
              'CROSS_WORLD_DEPENDENCY',
              'Prerequisite must belong to the same world',
            );
          }
          throw new RepositoryError(404, 'NOT_FOUND', 'Prerequisite level not found');
        }

        if (level.deps.includes(depId)) {
          level.deps = level.deps.filter((d) => d !== depId);
          await tx.levelDependency.deleteMany({
            where: { sourceLevelId: depId, targetLevelId: levelId },
          });
          depToggled = 'removed';
        } else {
          if (wouldCreateCycle(edgesOfLevels(world.levels), { sourceLevelId: depId, targetLevelId: levelId })) {
            throw new RepositoryError(
              400,
              'CYCLE_DETECTED',
              'Cannot add prerequisite: would create a dependency cycle',
            );
          }
          level.deps = [...level.deps, depId];
          await tx.levelDependency.create({
            data: { sourceLevelId: depId, targetLevelId: levelId },
          });
          depToggled = 'added';
        }
      }

      if (Object.keys(patch).length > 0) {
        await tx.level.update({ where: { id: levelId }, data: patch });
      }

      if (depToggled === 'added') {
        await this.logAction(tx, user.id, 'DEPENDENCY_UPDATED', levelId, {
          message: 'Added prerequisite',
          xpDelta: 0,
        });
      } else if (depToggled === 'removed') {
        await this.logAction(tx, user.id, 'DEPENDENCY_UPDATED', levelId, {
          message: 'Removed prerequisite',
          xpDelta: 0,
        });
      } else if (metadataChanged) {
        await this.logAction(tx, user.id, 'LEVEL_UPDATED', levelId, {
          message: `Updated level "${level.title}"`,
          xpDelta: 0,
        });
      }

      await this.syncWorldStatusesAndUserStats(tx, user.id, world, before, { logCleared: true });

      const { state } = await this.loadSnapshot(user, tx, tzOffsetMin);
      const updated = state.worlds.find((w) => w.id === world.id)?.levels.find((l) => l.id === levelId) ?? level;
      return { level: updated, state };
    });
  }

  async deleteLevel(
    user: SessionUser,
    levelId: string,
    tzOffsetMin?: number,
  ): Promise<{ deletedId: string; state: QuestStatePayload }> {
    return this.prisma.$transaction(async (tx: TxClient) => {
      await this.ensureUserAndSeed(user, tx);
      const { worlds } = await this.loadSnapshot(user, tx, tzOffsetMin);

      let world: World | undefined;
      let gone: Level | undefined;
      for (const w of worlds) {
        const found = w.levels.find((l) => l.id === levelId);
        if (found) {
          world = w;
          gone = found;
          break;
        }
      }
      if (!world || !gone) {
        throw new RepositoryError(404, 'NOT_FOUND', 'Level not found');
      }
      if (world.levels.length <= 1) {
        throw new RepositoryError(400, 'LAST_ENTITY', 'Cannot delete the last remaining level');
      }

      const before = computeWorldStatuses(world.levels);

      const children = world.levels.filter((l) => l.deps.includes(levelId));
      for (const child of children) {
        const newDeps = [...new Set([...child.deps.filter((d) => d !== levelId), ...gone.deps])];
        const addedDeps = newDeps.filter((d) => !child.deps.includes(d));
        child.deps = newDeps;
        for (const depId of addedDeps) {
          await tx.levelDependency.createMany({
            data: [{ sourceLevelId: depId, targetLevelId: child.id }],
            skipDuplicates: true,
          });
        }
      }

      world.levels = world.levels.filter((l) => l.id !== levelId);
      await tx.level.delete({ where: { id: levelId } });

      await this.logAction(tx, user.id, 'LEVEL_DELETED', levelId, {
        message: `Removed ${gone.title}`,
        xpDelta: 0,
      });

      await this.syncWorldStatusesAndUserStats(tx, user.id, world, before, { logCleared: true });

      const { state } = await this.loadSnapshot(user, tx, tzOffsetMin);
      return { deletedId: levelId, state };
    });
  }

  async createTask(
    user: SessionUser,
    levelId: string,
    input: CreateTaskInput,
    tzOffsetMin?: number,
  ): Promise<{ task: Task; state: QuestStatePayload }> {
    const title = validateTitle(input.title, 1, 80, 'Task title');
    const type = input.type !== undefined ? validateTaskType(input.type) : 'code';
    const p = input.p !== undefined ? validatePriority(input.p) : 'Medium';
    const due = input.due ?? '';
    if (typeof due !== 'string' || !isValidDueDate(due)) {
      throw new RepositoryError(400, 'VALIDATION_ERROR', 'due must be empty or YYYY-MM-DD');
    }
    const est = input.est !== undefined ? validateEstimate(input.est) : null;
    const note = input.note ?? '';
    if (typeof note !== 'string' || note.length > 10000) {
      throw new RepositoryError(400, 'VALIDATION_ERROR', 'note must be at most 10000 characters');
    }

    return this.prisma.$transaction(async (tx: TxClient) => {
      await this.ensureUserAndSeed(user, tx);
      const { worlds } = await this.loadSnapshot(user, tx, tzOffsetMin);

      let world: World | undefined;
      let level: Level | undefined;
      for (const w of worlds) {
        const found = w.levels.find((l) => l.id === levelId);
        if (found) {
          world = w;
          level = found;
          break;
        }
      }
      if (!world || !level) {
        throw new RepositoryError(404, 'NOT_FOUND', 'Level not found');
      }

      const before = computeWorldStatuses(world.levels);
      if (before[level.id] === 'LOCKED') {
        throw new RepositoryError(
          409,
          'LEVEL_LOCKED',
          'Complete prerequisite levels before modifying tasks',
        );
      }

      const task: Task = {
        ...makeTask(title, type, p, due, est),
        note,
      };
      level.tasks.push(task);

      await tx.task.create({
        data: {
          id: task.id,
          levelId: level.id,
          title: task.t,
          description: task.note,
          taskType: TO_PRISMA_TASK_TYPE[task.type],
          priority: TO_PRISMA_PRIORITY[task.p],
          isCompleted: false,
          dueDate: toUtcDateOnly(task.due),
          estimateMin: task.est,
          sortOrder: level.tasks.length - 1,
        },
      });

      await this.logAction(tx, user.id, 'TASK_CREATED', task.id, {
        message: `Added "${task.t}"`,
        xpDelta: 0,
      });

      await this.syncWorldStatusesAndUserStats(tx, user.id, world, before, { logCleared: false });

      const { state } = await this.loadSnapshot(user, tx, tzOffsetMin);
      const created =
        state.worlds
          .find((w) => w.id === world.id)
          ?.levels.find((l) => l.id === level.id)
          ?.tasks.find((t) => t.id === task.id) ?? task;
      return { task: created, state };
    });
  }

  async toggleTask(
    user: SessionUser,
    taskId: string,
    tzOffsetMin?: number,
  ): Promise<{ result: ToggleResult; state: QuestStatePayload }> {
    return this.prisma.$transaction(async (tx: TxClient) => {
      await this.ensureUserAndSeed(user, tx);
      const snapshot = await this.loadSnapshot(user, tx, tzOffsetMin);

      let world: World | undefined;
      let level: Level | undefined;
      let task: Task | undefined;
      for (const w of snapshot.worlds) {
        for (const l of w.levels) {
          const found = l.tasks.find((t) => t.id === taskId);
          if (found) {
            world = w;
            level = l;
            task = found;
            break;
          }
        }
        if (task) break;
      }

      if (!world || !level || !task) {
        throw new RepositoryError(404, 'NOT_FOUND', 'Task not found');
      }

      const before = computeWorldStatuses(world.levels);
      if (before[level.id] === 'LOCKED') {
        throw new RepositoryError(
          409,
          'LEVEL_LOCKED',
          'Complete prerequisite levels before modifying tasks',
        );
      }

      const now = new Date();
      task.done = !task.done;

      await tx.task.update({
        where: { id: task.id },
        data: {
          isCompleted: task.done,
          completedAt: task.done ? now : null,
        },
      });

      const transition = computeStreakTransition(
        snapshot.days,
        snapshot.streak,
        snapshot.last,
        task.done,
        now,
        tzOffsetMin,
      );

      if (task.done) {
        await this.logAction(tx, user.id, 'TASK_COMPLETED', task.id, {
          dateKey: transition.today,
          message: `Cleared "${task.t}" (+${TASK_XP} XP)`,
          xpDelta: TASK_XP,
        });
      } else {
        await this.logAction(tx, user.id, 'TASK_UNCHECKED', task.id, {
          dateKey: transition.today,
          message: `Unchecked "${task.t}"`,
          xpDelta: -TASK_XP,
        });
      }

      const after = computeWorldStatuses(world.levels);
      const cleared: ToggleResult['cleared'] = [];
      const unlocked: ToggleResult['unlocked'] = [];
      for (const l of world.levels) {
        if (before[l.id] !== 'COMPLETED' && after[l.id] === 'COMPLETED') {
          cleared.push({ id: l.id, title: l.title, boss: l.boss, bounty: bounty(l) });
        }
      }
      for (const id of newlyUnlocked(before, after)) {
        const l = world.levels.find((x) => x.id === id);
        if (l) unlocked.push({ id: l.id, title: l.title });
      }

      await this.syncWorldStatusesAndUserStats(tx, user.id, world, before, {
        logCleared: true,
        streak: transition.streak,
        last: transition.last,
      });

      const { state } = await this.loadSnapshot(user, tx, tzOffsetMin);
      return {
        result: { taskDone: task.done, cleared, unlocked },
        state,
      };
    });
  }

  async updateTask(
    user: SessionUser,
    taskId: string,
    input: UpdateTaskInput,
    tzOffsetMin?: number,
  ): Promise<{ task: Task; state: QuestStatePayload }> {
    return this.prisma.$transaction(async (tx: TxClient) => {
      await this.ensureUserAndSeed(user, tx);
      const { worlds } = await this.loadSnapshot(user, tx, tzOffsetMin);

      let world: World | undefined;
      let level: Level | undefined;
      let task: Task | undefined;
      for (const w of worlds) {
        for (const l of w.levels) {
          const found = l.tasks.find((t) => t.id === taskId);
          if (found) {
            world = w;
            level = l;
            task = found;
            break;
          }
        }
        if (task) break;
      }

      if (!world || !level || !task) {
        throw new RepositoryError(404, 'NOT_FOUND', 'Task not found');
      }

      const patch: DbTaskUpdateData = {};
      let substantiveChange = false;

      if (input.t !== undefined) {
        task.t = validateTitle(input.t, 1, 80, 'Task title');
        patch.title = task.t;
        substantiveChange = true;
      }
      if (input.type !== undefined) {
        task.type = validateTaskType(input.type);
        patch.taskType = TO_PRISMA_TASK_TYPE[task.type];
        substantiveChange = true;
      }
      if (input.p !== undefined) {
        task.p = validatePriority(input.p);
        patch.priority = TO_PRISMA_PRIORITY[task.p];
        substantiveChange = true;
      }
      if (input.due !== undefined) {
        if (typeof input.due !== 'string' || !isValidDueDate(input.due)) {
          throw new RepositoryError(400, 'VALIDATION_ERROR', 'due must be empty or YYYY-MM-DD');
        }
        task.due = input.due;
        patch.dueDate = toUtcDateOnly(input.due);
        substantiveChange = true;
      }
      if (input.est !== undefined) {
        task.est = validateEstimate(input.est);
        patch.estimateMin = task.est;
        substantiveChange = true;
      }
      if (input.note !== undefined) {
        if (typeof input.note !== 'string' || input.note.length > 10000) {
          throw new RepositoryError(400, 'VALIDATION_ERROR', 'note must be at most 10000 characters');
        }
        task.note = input.note;
        patch.description = task.note;
        substantiveChange = true;
      }
      if (input.open !== undefined) {
        if (typeof input.open !== 'boolean') {
          throw new RepositoryError(400, 'VALIDATION_ERROR', 'open must be a boolean');
        }
        task.open = input.open;
      }

      if (Object.keys(patch).length > 0) {
        await tx.task.update({ where: { id: task.id }, data: patch });
      }
      if (substantiveChange) {
        await this.logAction(tx, user.id, 'TASK_UPDATED', task.id, {
          message: `Updated "${task.t}"`,
          xpDelta: 0,
        });
      }

      const { state } = await this.loadSnapshot(user, tx, tzOffsetMin);
      const updated =
        state.worlds
          .find((w) => w.id === world.id)
          ?.levels.find((l) => l.id === level.id)
          ?.tasks.find((t) => t.id === task.id) ?? task;
      if (input.open !== undefined) {
        updated.open = input.open;
      }
      return { task: updated, state };
    });
  }

  async deleteTask(
    user: SessionUser,
    taskId: string,
    tzOffsetMin?: number,
  ): Promise<{ deletedId: string; state: QuestStatePayload }> {
    return this.prisma.$transaction(async (tx: TxClient) => {
      await this.ensureUserAndSeed(user, tx);
      const { worlds } = await this.loadSnapshot(user, tx, tzOffsetMin);

      let world: World | undefined;
      let level: Level | undefined;
      let task: Task | undefined;
      for (const w of worlds) {
        for (const l of w.levels) {
          const found = l.tasks.find((t) => t.id === taskId);
          if (found) {
            world = w;
            level = l;
            task = found;
            break;
          }
        }
        if (task) break;
      }
      if (!world || !level || !task) {
        throw new RepositoryError(404, 'NOT_FOUND', 'Task not found');
      }

      const before = computeWorldStatuses(world.levels);
      level.tasks = level.tasks.filter((t) => t.id !== taskId);
      await tx.task.delete({ where: { id: taskId } });

      await this.logAction(tx, user.id, 'TASK_DELETED', taskId, {
        message: `Removed "${task.t}"`,
        xpDelta: 0,
      });

      await this.syncWorldStatusesAndUserStats(tx, user.id, world, before, { logCleared: true });

      const { state } = await this.loadSnapshot(user, tx, tzOffsetMin);
      return { deletedId: taskId, state };
    });
  }

  async getActivity(user: SessionUser): Promise<{ activity: ActivityEntry[]; log: string[] }> {
    const state = await this.getState(user);
    return { activity: state.activity, log: state.log };
  }
}

/* ---------- Repository Factory with R2 Fallback ---------- */

export function getMemoryQuestRepository(): MemoryQuestRepository {
  return new MemoryQuestRepository();
}

export async function getQuestRepository(): Promise<QuestRepository> {
  if (process.env.QUESTLINE_STORAGE === 'memory' || !isDatabaseConfigured()) {
    return new MemoryQuestRepository();
  }

  try {
    const prisma = getPrismaClient();
    if (!prisma) {
      return new MemoryQuestRepository();
    }
    await prisma.$queryRaw`SELECT 1`;
    return new PrismaQuestRepository(prisma);
  } catch (err) {
    if (process.env.QUESTLINE_ALLOW_DB_FALLBACK === 'false') {
      throw err;
    }
    if (!globalForRepo.__questlineDbWarned) {
      globalForRepo.__questlineDbWarned = true;
      console.warn(
        '[questline] PostgreSQL unreachable; falling back to in-memory repository:',
        err instanceof Error ? err.message : String(err),
      );
    }
    return new MemoryQuestRepository();
  }
}
