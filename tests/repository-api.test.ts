import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEMO_USER,
  SESSION_COOKIE_NAME,
  getSessionUser,
  isAuthConfigured,
  signSessionToken,
  verifySessionToken,
} from "@/lib/auth";
import { getPrismaClient, isDatabaseConfigured } from "@/lib/prisma";
import { getQuestRepository, MemoryQuestRepository } from "@/lib/server/world-repository";
import {
  ApiClientError,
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
  createOptimisticStore,
  executeOptimisticStep,
} from "@/lib/client/questline-api";
import type { QuestStatePayload } from "@/lib/questline/types";
import { GET as getQuestline } from "@/app/api/questline/route";
import { POST as resetQuestline } from "@/app/api/questline/reset/route";
import { PATCH as patchPreferences } from "@/app/api/preferences/route";
import { GET as getWorlds, POST as postWorlds } from "@/app/api/worlds/route";
import { PATCH as patchWorld, DELETE as deleteWorld } from "@/app/api/worlds/[worldId]/route";
import { POST as postWorldLevels } from "@/app/api/worlds/[worldId]/levels/route";
import { PATCH as patchLevel, DELETE as deleteLevel } from "@/app/api/levels/[levelId]/route";
import { POST as postLevelTasks } from "@/app/api/levels/[levelId]/tasks/route";
import { PATCH as patchTask, DELETE as deleteTask } from "@/app/api/tasks/[taskId]/route";
import { GET as getActivity } from "@/app/api/activity/route";

function jsonRequest(
  path: string,
  method: string,
  body?: unknown,
  headers?: Record<string, string>,
): Request {
  const init: RequestInit = {
    method,
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
  };
  if (body !== undefined) {
    init.body = typeof body === "string" ? body : JSON.stringify(body);
  }
  return new Request(`http://localhost:3000${path}`, init);
}

async function readJson<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

describe("R2 fallback, auth, repository, and HTTP route handlers", () => {
  beforeEach(async () => {
    delete process.env.AUTH_SECRET;
    delete process.env.DATABASE_URL;
    delete process.env.QUESTLINE_STORAGE;
    const res = await resetQuestline(jsonRequest("/api/questline/reset", "POST"));
    assert.equal(res.status, 200);
  });

  it("uses zero-config R2 fallback when DATABASE_URL and AUTH_SECRET are unset", async () => {
    assert.equal(isAuthConfigured(), false);
    assert.equal(isDatabaseConfigured(), false);
    assert.equal(getPrismaClient(), null);

    const user = await getSessionUser();
    assert.deepEqual(user, DEMO_USER);

    const repo = await getQuestRepository();
    assert.ok(repo instanceof MemoryQuestRepository);
  });

  it("enforces HMAC auth and returns 401 when AUTH_SECRET is set without a valid token", async () => {
    const prevSecret = process.env.AUTH_SECRET;
    process.env.AUTH_SECRET = "test-hmac-secret-for-suite";

    try {
      assert.equal(isAuthConfigured(), true);
      assert.equal(await getSessionUser(), null);
      assert.equal(
        await getSessionUser(new Request("http://localhost:3000/api/questline")),
        null,
      );

      // Unauthenticated Route Handler requests return 401
      const unauthGet = await getQuestline(new Request("http://localhost:3000/api/questline"));
      assert.equal(unauthGet.status, 401);
      const unauthBody = await readJson<{ error: string; code: string }>(unauthGet);
      assert.equal(unauthBody.code, "UNAUTHORIZED");

      const unauthPost = await postWorlds(
        jsonRequest("/api/worlds", "POST", { name: "Blocked", theme: "forest" }),
      );
      assert.equal(unauthPost.status, 401);

      const unauthActivity = await getActivity(new Request("http://localhost:3000/api/activity"));
      assert.equal(unauthActivity.status, 401);

      // Tampered token is rejected
      const token = signSessionToken({
        id: "alice-1",
        email: "alice@example.com",
        name: "Alice",
      });
      const verified = verifySessionToken(token);
      assert.deepEqual(verified, {
        id: "alice-1",
        email: "alice@example.com",
        name: "Alice",
        mode: "hmac",
      });
      assert.equal(verifySessionToken(`${token}tampered`), null);

      const badBearerRes = await getQuestline(
        new Request("http://localhost:3000/api/questline", {
          headers: { Authorization: `Bearer ${token}x` },
        }),
      );
      assert.equal(badBearerRes.status, 401);

      // Valid Bearer token works and isolates user state
      const bearerRes = await getQuestline(
        new Request("http://localhost:3000/api/questline", {
          headers: { Authorization: `Bearer ${token}` },
        }),
      );
      assert.equal(bearerRes.status, 200);
      const bearerState = await readJson<QuestStatePayload>(bearerRes);
      assert.equal(bearerState.user?.id, "alice-1");
      assert.equal(bearerState.user?.mode, "hmac");

      // Valid Cookie token also works
      const cookieRes = await getWorlds(
        new Request("http://localhost:3000/api/worlds", {
          headers: { Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}` },
        }),
      );
      assert.equal(cookieRes.status, 200);
    } finally {
      if (prevSecret === undefined) {
        delete process.env.AUTH_SECRET;
      } else {
        process.env.AUTH_SECRET = prevSecret;
      }
    }
  });

  it("handles world CRUD, preferences, templates, and last-world deletion guard", async () => {
    const initRes = await getQuestline(
      new Request("http://localhost:3000/api/questline?tzOffsetMin=300"),
    );
    assert.equal(initRes.status, 200);
    const initState = await readJson<QuestStatePayload>(initRes);
    assert.equal(initState.storage, "memory");
    assert.equal(initState.worlds.length, 3);
    assert.equal(initState.cur, "world-fs");

    // Create world from template
    const createRes = await postWorlds(
      jsonRequest("/api/worlds", "POST", {
        name: "  Backend Quest  ",
        theme: "space",
        templateId: "learning",
      }),
    );
    assert.equal(createRes.status, 201);
    const created = await readJson<{
      world: { id: string; name: string; theme: string; levels: unknown[] };
      state: QuestStatePayload;
    }>(createRes);
    assert.equal(created.world.name, "Backend Quest");
    assert.equal(created.world.theme, "space");
    assert.equal(created.world.levels.length, 5);
    assert.equal(created.state.cur, created.world.id);
    assert.equal(created.state.worlds.length, 4);

    // Rename & update preferences
    const patchWorldRes = await patchWorld(
      jsonRequest(`/api/worlds/${created.world.id}`, "PATCH", {
        name: "Systems Mastery",
        theme: "desert",
      }),
      { params: Promise.resolve({ worldId: created.world.id }) },
    );
    assert.equal(patchWorldRes.status, 200);
    const patchedWorld = await readJson<{ world: { name: string; theme: string } }>(patchWorldRes);
    assert.equal(patchedWorld.world.name, "Systems Mastery");
    assert.equal(patchedWorld.world.theme, "desert");

    const prefRes = await patchPreferences(
      jsonRequest("/api/preferences", "PATCH", { cur: "world-fs", sound: false }),
    );
    assert.equal(prefRes.status, 200);
    assert.deepEqual(await readJson(prefRes), { cur: "world-fs", sound: false });

    // Delete worlds until only one remains, then expect 400 LAST_ENTITY
    const worldsListRes = await getWorlds(new Request("http://localhost:3000/api/worlds"));
    const { worlds } = await readJson<{ worlds: { id: string }[] }>(worldsListRes);
    for (let i = 0; i < worlds.length - 1; i++) {
      const delRes = await deleteWorld(
        jsonRequest(`/api/worlds/${worlds[i].id}`, "DELETE"),
        { params: Promise.resolve({ worldId: worlds[i].id }) },
      );
      assert.equal(delRes.status, 200);
    }

    const lastWorldId = worlds[worlds.length - 1].id;
    const lastDelRes = await deleteWorld(
      jsonRequest(`/api/worlds/${lastWorldId}`, "DELETE"),
      { params: Promise.resolve({ worldId: lastWorldId }) },
    );
    assert.equal(lastDelRes.status, 400);
    const lastDelErr = await readJson<{ code: string }>(lastDelRes);
    assert.equal(lastDelErr.code, "LAST_ENTITY");

    // Reset restores seeded worlds
    const resetRes = await resetQuestline(jsonRequest("/api/questline/reset", "POST"));
    assert.equal(resetRes.status, 200);
    const resetState = await readJson<QuestStatePayload>(resetRes);
    assert.equal(resetState.worlds.length, 3);
    assert.equal(resetState.cur, "world-fs");
  });

  it("enforces DAG cycle rejection, cross-world dependency rejection, and parent rewiring on level deletion", async () => {
    // fs-L0 -> fs-L1 -> fs-L2
    // Attempting to make fs-L2 a prerequisite of fs-L0 creates a cycle
    const cycleRes = await patchLevel(
      jsonRequest("/api/levels/fs-L0", "PATCH", { toggleDepId: "fs-L2" }),
      { params: Promise.resolve({ levelId: "fs-L0" }) },
    );
    assert.equal(cycleRes.status, 400);
    const cycleErr = await readJson<{ code: string }>(cycleRes);
    assert.equal(cycleErr.code, "CYCLE_DETECTED");

    // Cross-world dependency is rejected with 400
    const crossWorldRes = await patchLevel(
      jsonRequest("/api/levels/fs-L0", "PATCH", { toggleDepId: "lang-L0" }),
      { params: Promise.resolve({ levelId: "fs-L0" }) },
    );
    assert.equal(crossWorldRes.status, 400);
    const crossErr = await readJson<{ code: string }>(crossWorldRes);
    assert.equal(crossErr.code, "CROSS_WORLD_DEPENDENCY");

    // Unknown dependency returns 404
    const missingDepRes = await patchLevel(
      jsonRequest("/api/levels/fs-L0", "PATCH", { toggleDepId: "no-such-level" }),
      { params: Promise.resolve({ levelId: "fs-L0" }) },
    );
    assert.equal(missingDepRes.status, 404);

    // Create a branched level from fs-L0 and verify
    const createLevelRes = await postWorldLevels(
      jsonRequest("/api/worlds/world-fs/levels", "POST", {
        parentId: "fs-L0",
        title: "Side Quest",
        icon: "🧭",
      }),
      { params: Promise.resolve({ worldId: "world-fs" }) },
    );
    assert.equal(createLevelRes.status, 201);
    const createdLevel = await readJson<{ level: { id: string; deps: string[] } }>(createLevelRes);
    assert.deepEqual(createdLevel.level.deps, ["fs-L0"]);

    // Delete fs-L1: fs-L2 and fs-L3 should be rewired to depend on fs-L0
    const delLevelRes = await deleteLevel(
      jsonRequest("/api/levels/fs-L1", "DELETE"),
      { params: Promise.resolve({ levelId: "fs-L1" }) },
    );
    assert.equal(delLevelRes.status, 200);
    const afterDelete = await readJson<{ deletedId: string; state: QuestStatePayload }>(delLevelRes);
    assert.equal(afterDelete.deletedId, "fs-L1");
    const fsWorld = afterDelete.state.worlds.find((w) => w.id === "world-fs");
    assert.ok(fsWorld);
    const l2 = fsWorld.levels.find((l) => l.id === "fs-L2");
    const l3 = fsWorld.levels.find((l) => l.id === "fs-L3");
    assert.deepEqual(l2?.deps, ["fs-L0"]);
    assert.deepEqual(l3?.deps, ["fs-L0"]);
  });

  it("enforces task creation, locked-level 409, toggle unlock, validation 400, and activity feed", async () => {
    // Locked level rejects task creation with 409 LEVEL_LOCKED
    const lockedCreateRes = await postLevelTasks(
      jsonRequest("/api/levels/fs-L1/tasks", "POST", { title: "Should fail" }),
      { params: Promise.resolve({ levelId: "fs-L1" }) },
    );
    assert.equal(lockedCreateRes.status, 409);

    // Locked level rejects task toggle with 409 LEVEL_LOCKED
    const lockedToggleRes = await patchTask(
      jsonRequest("/api/tasks/fs-L1-T0", "PATCH", { toggle: true }),
      { params: Promise.resolve({ taskId: "fs-L1-T0" }) },
    );
    assert.equal(lockedToggleRes.status, 409);
    const lockedErr = await readJson<{ code: string }>(lockedToggleRes);
    assert.equal(lockedErr.code, "LEVEL_LOCKED");

    // Invalid JSON body -> 400 INVALID_JSON
    const badJsonRes = await patchTask(
      jsonRequest("/api/tasks/fs-L0-T0", "PATCH", "{broken-json"),
      { params: Promise.resolve({ taskId: "fs-L0-T0" }) },
    );
    assert.equal(badJsonRes.status, 400);
    const badJsonErr = await readJson<{ code: string }>(badJsonRes);
    assert.equal(badJsonErr.code, "INVALID_JSON");

    // Invalid fields -> 400 VALIDATION_ERROR
    const badFieldRes = await patchTask(
      jsonRequest("/api/tasks/fs-L0-T0", "PATCH", { t: "   " }),
      { params: Promise.resolve({ taskId: "fs-L0-T0" }) },
    );
    assert.equal(badFieldRes.status, 400);

    const badDueRes = await postLevelTasks(
      jsonRequest("/api/levels/fs-L0/tasks", "POST", {
        title: "Valid title",
        due: "2026-02-30",
      }),
      { params: Promise.resolve({ levelId: "fs-L0" }) },
    );
    assert.equal(badDueRes.status, 400);

    // Create and update task on unlocked level fs-L0
    const addTaskRes = await postLevelTasks(
      jsonRequest("/api/levels/fs-L0/tasks", "POST", {
        title: "Write API tests",
        type: "code",
        p: "High",
        due: "2026-05-01",
        est: 25,
        note: "- [ ] verify 409",
      }),
      { params: Promise.resolve({ levelId: "fs-L0" }) },
    );
    assert.equal(addTaskRes.status, 201);
    const added = await readJson<{ task: { id: string; t: string } }>(addTaskRes);
    assert.equal(added.task.t, "Write API tests");

    const editTaskRes = await patchTask(
      jsonRequest(`/api/tasks/${added.task.id}`, "PATCH", {
        t: "Write integration tests",
        note: "- [x] verify 409",
      }),
      { params: Promise.resolve({ taskId: added.task.id }) },
    );
    assert.equal(editTaskRes.status, 200);

    // Delete added task so fs-L0 has its original 3 tasks, then toggle all 3 to unlock fs-L1
    const delTaskRes = await deleteTask(
      jsonRequest(`/api/tasks/${added.task.id}`, "DELETE"),
      { params: Promise.resolve({ taskId: added.task.id }) },
    );
    assert.equal(delTaskRes.status, 200);

    for (const taskId of ["fs-L0-T0", "fs-L0-T1"]) {
      const res = await patchTask(
        jsonRequest(`/api/tasks/${taskId}`, "PATCH", { toggle: true, tzOffsetMin: 0 }),
        { params: Promise.resolve({ taskId }) },
      );
      assert.equal(res.status, 200);
    }

    const finalToggleRes = await patchTask(
      jsonRequest("/api/tasks/fs-L0-T2", "PATCH", { toggle: true, tzOffsetMin: 0 }),
      { params: Promise.resolve({ taskId: "fs-L0-T2" }) },
    );
    assert.equal(finalToggleRes.status, 200);
    const finalToggle = await readJson<{
      result: {
        taskDone: boolean;
        cleared: { id: string }[];
        unlocked: { id: string }[];
      };
      state: QuestStatePayload;
    }>(finalToggleRes);

    assert.equal(finalToggle.result.taskDone, true);
    assert.deepEqual(
      finalToggle.result.cleared.map((c) => c.id),
      ["fs-L0"],
    );
    assert.deepEqual(
      finalToggle.result.unlocked.map((u) => u.id),
      ["fs-L1"],
    );

    // Now fs-L1 is unlocked and accepts task toggles
    const unlockedToggleRes = await patchTask(
      jsonRequest("/api/tasks/fs-L1-T0", "PATCH", { toggle: true, tzOffsetMin: 0 }),
      { params: Promise.resolve({ taskId: "fs-L1-T0" }) },
    );
    assert.equal(unlockedToggleRes.status, 200);

    // Activity endpoint records structured history
    const activityRes = await getActivity(new Request("http://localhost:3000/api/activity"));
    assert.equal(activityRes.status, 200);
    const activityBody = await readJson<{
      activity: { actionType: string }[];
      log: string[];
    }>(activityRes);
    assert.ok(activityBody.activity.some((a) => a.actionType === "TASK_COMPLETED"));
    assert.ok(activityBody.activity.some((a) => a.actionType === "LEVEL_CLEARED"));
    assert.ok(activityBody.activity.some((a) => a.actionType === "LEVEL_UNLOCKED"));
  });
});

describe("lib/client/questline-api.ts headless optimistic updates & rollback", () => {
  async function getInitialPayload(): Promise<QuestStatePayload> {
    delete process.env.AUTH_SECRET;
    delete process.env.DATABASE_URL;
    const res = await resetQuestline(jsonRequest("/api/questline/reset", "POST"));
    return readJson<QuestStatePayload>(res);
  }

  it("applies optimistic toggle immediately and commits server state on success", async () => {
    const initial = await getInitialPayload();
    const store = createOptimisticStore(initial);
    let sawOptimisticDone = false;

    const outcome = await executeOptimisticStep({
      store,
      applyOptimistic: (current) => {
        const toggled = applyOptimisticToggle(
          current,
          "fs-L0",
          "fs-L0-T0",
          new Date("2026-06-01T12:00:00Z"),
          0,
        );
        return toggled ? toggled.nextState : null;
      },
      commitRemote: async () => {
        // Store must already reflect the 0ms optimistic flip before network resolves
        const inFlightTask = store
          .getState()
          .worlds[0].levels[0].tasks.find((t) => t.id === "fs-L0-T0");
        sawOptimisticDone = Boolean(inFlightTask?.done);
        return { ok: true };
      },
    });

    assert.equal(sawOptimisticDone, true);
    assert.equal(outcome.status, "committed");
    assert.equal(store.getState().worlds[0].levels[0].tasks[0].done, true);
    assert.equal(store.getState().days["2026-06-01"], 1);
  });

  it("rolls back optimistic cache cleanly when remote call rejects with 400, 409, or 500", async () => {
    const initial = await getInitialPayload();

    for (const status of [400, 409, 500]) {
      const store = createOptimisticStore(structuredClone(initial));
      let rollbackCalled = false;
      let sawOptimisticInFlight = false;

      const outcome = await executeOptimisticStep({
        store,
        applyOptimistic: (current) =>
          applyOptimisticAddTask(current, "fs-L0", {
            id: `temp-${status}`,
            title: `Optimistic task ${status}`,
          }),
        commitRemote: async () => {
          sawOptimisticInFlight = store
            .getState()
            .worlds[0].levels[0].tasks.some((t) => t.id === `temp-${status}`);
          throw new ApiClientError(status, `Server rejected (${status})`, "ERR_TEST");
        },
        onRollback: (_err, previous) => {
          rollbackCalled = true;
          assert.deepEqual(previous, initial);
        },
      });

      assert.equal(sawOptimisticInFlight, true);
      assert.equal(rollbackCalled, true);
      assert.equal(outcome.status, "rolled_back");
      assert.ok(outcome.error instanceof ApiClientError);
      assert.equal(outcome.error.status, status);
      assert.deepEqual(store.getState(), initial);
    }
  });

  it("skips locked toggles and supports pure optimistic task/level/world helpers", async () => {
    const initial = await getInitialPayload();
    const store = createOptimisticStore(initial);

    // Toggling a locked level skips without firing commitRemote
    let remoteCalled = false;
    const skipped = await executeOptimisticStep({
      store,
      applyOptimistic: (current) => {
        const res = applyOptimisticToggle(current, "fs-L1", "fs-L1-T0");
        return res ? res.nextState : null;
      },
      commitRemote: async () => {
        remoteCalled = true;
        return null;
      },
    });
    assert.equal(skipped.status, "skipped");
    assert.equal(remoteCalled, false);
    assert.deepEqual(store.getState(), initial);

    // Pure helpers preserve immutability and enforce invariants
    const withTask = applyOptimisticAddTask(initial, "fs-L0", { id: "t-new", title: "Draft spec" });
    assert.ok(withTask);
    assert.equal(withTask.worlds[0].levels[0].tasks.some((t) => t.id === "t-new"), true);
    assert.equal(initial.worlds[0].levels[0].tasks.some((t) => t.id === "t-new"), false);

    const updatedTask = applyOptimisticUpdateTask(withTask, "fs-L0", "t-new", {
      t: "Final spec",
      open: true,
    });
    assert.equal(updatedTask.worlds[0].levels[0].tasks.find((t) => t.id === "t-new")?.t, "Final spec");

    const removedTask = applyOptimisticRemoveTask(updatedTask, "fs-L0", "t-new");
    assert.equal(removedTask.worlds[0].levels[0].tasks.some((t) => t.id === "t-new"), false);

    // Cycle check in optimistic dep helper
    assert.equal(applyOptimisticToggleDep(initial, "fs-L0", "fs-L2"), null);
    const addedDep = applyOptimisticToggleDep(initial, "fs-L2", "fs-L0");
    assert.ok(addedDep);
    assert.deepEqual(
      addedDep.worlds[0].levels.find((l) => l.id === "fs-L2")?.deps,
      ["fs-L1", "fs-L0"],
    );

    // Level add, update, move, and remove with parent rewiring
    const addedLevel = applyOptimisticAddLevel(initial, "world-fs", {
      id: "fs-extra",
      parentId: "fs-L0",
      title: "Bonus",
    });
    assert.ok(addedLevel);
    const moved = applyOptimisticMoveLevel(addedLevel.nextState, "fs-extra", 220, 340);
    const updatedLevel = applyOptimisticUpdateLevel(moved, "fs-extra", { xp: 75, boss: true });
    const extraLevel = updatedLevel.worlds[0].levels.find((l) => l.id === "fs-extra");
    assert.equal(extraLevel?.x, 220);
    assert.equal(extraLevel?.y, 340);
    assert.equal(extraLevel?.xp, 75);
    assert.equal(extraLevel?.boss, true);

    const rewired = applyOptimisticRemoveLevel(updatedLevel, "fs-L1");
    assert.ok(rewired);
    assert.deepEqual(
      rewired.worlds[0].levels.find((l) => l.id === "fs-L2")?.deps,
      ["fs-L0"],
    );

    // World helpers
    const switched = applyOptimisticSetWorld(initial, "world-lang");
    assert.equal(switched.cur, "world-lang");
    const muted = applyOptimisticToggleSound(switched);
    assert.equal(muted.sound, false);
    const renamed = applyOptimisticUpdateWorld(muted, "world-lang", {
      name: "Spanish",
      theme: "space",
    });
    assert.equal(renamed.worlds[1].name, "Spanish");
    assert.equal(renamed.worlds[1].theme, "space");
  });
});
