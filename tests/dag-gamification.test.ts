import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeStatuses,
  isLevelComplete,
  newlyUnlocked,
  wouldCreateCycle,
  type Edge,
  type LevelStatus,
} from "@/lib/dag";
import {
  BOSS_BOUNTY,
  LEVEL_BOUNTY,
  TASK_XP,
  levelBounty,
  levelFromXp,
  levelProgress,
  nextStreak,
  streakMultiplier,
  xpForLevel,
} from "@/lib/gamification";
import { snakeLayout } from "@/lib/graph-layout";
import {
  TEMPLATE_IDS,
  WORLD_TEMPLATES,
  buildWorldFromTemplate,
  isTemplateId,
} from "@/lib/world-templates";

describe("lib/dag.ts", () => {
  describe("wouldCreateCycle", () => {
    it("detects self-edges as cycles", () => {
      assert.equal(
        wouldCreateCycle([], { sourceLevelId: "L0", targetLevelId: "L0" }),
        true,
      );
    });

    it("detects direct 2-node cycles and multi-hop cycles", () => {
      const edges: Edge[] = [
        { sourceLevelId: "A", targetLevelId: "B" },
        { sourceLevelId: "B", targetLevelId: "C" },
        { sourceLevelId: "C", targetLevelId: "D" },
      ];

      assert.equal(
        wouldCreateCycle(edges, { sourceLevelId: "B", targetLevelId: "A" }),
        true,
      );
      assert.equal(
        wouldCreateCycle(edges, { sourceLevelId: "D", targetLevelId: "A" }),
        true,
      );
      assert.equal(
        wouldCreateCycle(edges, { sourceLevelId: "D", targetLevelId: "B" }),
        true,
      );
    });

    it("allows valid forward, diamond, and cross-branch DAG edges", () => {
      const edges: Edge[] = [
        { sourceLevelId: "L0", targetLevelId: "L1" },
        { sourceLevelId: "L0", targetLevelId: "L2" },
        { sourceLevelId: "L1", targetLevelId: "L3" },
        { sourceLevelId: "X0", targetLevelId: "X1" },
      ];

      assert.equal(
        wouldCreateCycle(edges, { sourceLevelId: "L2", targetLevelId: "L3" }),
        false,
      );
      assert.equal(
        wouldCreateCycle(edges, { sourceLevelId: "L0", targetLevelId: "L3" }),
        false,
      );
      assert.equal(
        wouldCreateCycle(edges, { sourceLevelId: "L1", targetLevelId: "X0" }),
        false,
      );
    });
  });

  describe("isLevelComplete", () => {
    it("returns false for empty task lists", () => {
      assert.equal(isLevelComplete([]), false);
    });

    it("returns false when any task is incomplete and true when all are complete", () => {
      assert.equal(
        isLevelComplete([{ isCompleted: true }, { isCompleted: false }]),
        false,
      );
      assert.equal(
        isLevelComplete([{ isCompleted: true }, { isCompleted: true }]),
        true,
      );
    });
  });

  describe("computeStatuses", () => {
    it("derives diamond DAG statuses and requires all parents to be completed", () => {
      const levelIds = ["L0", "L1", "L2", "L3"];
      const edges: Edge[] = [
        { sourceLevelId: "L0", targetLevelId: "L1" },
        { sourceLevelId: "L0", targetLevelId: "L2" },
        { sourceLevelId: "L1", targetLevelId: "L3" },
        { sourceLevelId: "L2", targetLevelId: "L3" },
      ];

      assert.deepEqual(computeStatuses(levelIds, new Set(), edges), {
        L0: "ACTIVE",
        L1: "LOCKED",
        L2: "LOCKED",
        L3: "LOCKED",
      });

      assert.deepEqual(computeStatuses(levelIds, new Set(["L0"]), edges), {
        L0: "COMPLETED",
        L1: "ACTIVE",
        L2: "ACTIVE",
        L3: "LOCKED",
      });

      assert.deepEqual(computeStatuses(levelIds, new Set(["L0", "L1"]), edges), {
        L0: "COMPLETED",
        L1: "COMPLETED",
        L2: "ACTIVE",
        L3: "LOCKED",
      });

      assert.deepEqual(
        computeStatuses(levelIds, new Set(["L0", "L1", "L2"]), edges),
        {
          L0: "COMPLETED",
          L1: "COMPLETED",
          L2: "COMPLETED",
          L3: "ACTIVE",
        },
      );

      assert.deepEqual(
        computeStatuses(levelIds, new Set(["L0", "L1", "L2", "L3"]), edges),
        {
          L0: "COMPLETED",
          L1: "COMPLETED",
          L2: "COMPLETED",
          L3: "COMPLETED",
        },
      );
    });

    it("enforces transitive locking even if a locked descendant has completed tasks", () => {
      const levelIds = ["L0", "L1", "L2"];
      const edges: Edge[] = [
        { sourceLevelId: "L0", targetLevelId: "L1" },
        { sourceLevelId: "L1", targetLevelId: "L2" },
      ];

      assert.deepEqual(computeStatuses(levelIds, new Set(["L1", "L2"]), edges), {
        L0: "ACTIVE",
        L1: "LOCKED",
        L2: "LOCKED",
      });
    });

    it("terminates safely and locks cyclic nodes if malformed cycles exist", () => {
      const levelIds = ["A", "B", "C"];
      const edges: Edge[] = [
        { sourceLevelId: "A", targetLevelId: "B" },
        { sourceLevelId: "B", targetLevelId: "A" },
        { sourceLevelId: "B", targetLevelId: "C" },
      ];

      const statuses = computeStatuses(levelIds, new Set(["A", "B"]), edges);
      assert.equal(statuses.A, "LOCKED");
      assert.equal(statuses.B, "LOCKED");
      assert.equal(statuses.C, "LOCKED");
    });
  });

  describe("newlyUnlocked", () => {
    it("returns only level IDs transitioning from LOCKED to ACTIVE", () => {
      const before: Record<string, LevelStatus> = {
        L0: "ACTIVE",
        L1: "LOCKED",
        L2: "LOCKED",
        L3: "LOCKED",
      };
      const after: Record<string, LevelStatus> = {
        L0: "COMPLETED",
        L1: "ACTIVE",
        L2: "ACTIVE",
        L3: "LOCKED",
      };

      assert.deepEqual(newlyUnlocked(before, after), ["L1", "L2"]);
    });
  });
});

describe("lib/gamification.ts", () => {
  it("exposes expected base XP constants and monotonic level thresholds", () => {
    assert.equal(TASK_XP, 10);
    assert.equal(LEVEL_BOUNTY, 50);
    assert.equal(BOSS_BOUNTY, 150);
    assert.equal(xpForLevel(1), 0);

    let prev = xpForLevel(1);
    for (let level = 2; level <= 20; level++) {
      const current = xpForLevel(level);
      assert.ok(current > prev, `Expected xpForLevel(${level}) > xpForLevel(${level - 1})`);
      assert.equal(current, Math.round(40 * Math.pow(level - 1, 1.6)));
      prev = current;
    }
  });

  it("computes levelFromXp and levelProgress accurately across boundaries", () => {
    assert.equal(levelFromXp(0), 1);
    const lvl2Xp = xpForLevel(2);
    const lvl3Xp = xpForLevel(3);

    assert.equal(levelFromXp(lvl2Xp - 1), 1);
    assert.equal(levelFromXp(lvl2Xp), 2);
    assert.equal(levelFromXp(lvl3Xp - 1), 2);
    assert.equal(levelFromXp(lvl3Xp), 3);

    const prog = levelProgress(lvl2Xp + 15);
    assert.equal(prog.level, 2);
    assert.equal(prog.current, 15);
    assert.equal(prog.needed, lvl3Xp - lvl2Xp);
    assert.ok(prog.ratio > 0 && prog.ratio < 1);
    assert.equal(prog.ratio, 15 / (lvl3Xp - lvl2Xp));
  });

  it("computes levelBounty with boss defaults and explicit overrides", () => {
    assert.equal(levelBounty({ isBoss: false, xpBounty: null }), LEVEL_BOUNTY);
    assert.equal(levelBounty({ isBoss: true, xpBounty: null }), BOSS_BOUNTY);
    assert.equal(levelBounty({ isBoss: false, xpBounty: 85 }), 85);
    assert.equal(levelBounty({ isBoss: true, xpBounty: 0 }), 0);
  });

  it("applies tiered streakMultiplier thresholds", () => {
    assert.equal(streakMultiplier(0), 1);
    assert.equal(streakMultiplier(2), 1);
    assert.equal(streakMultiplier(3), 1.1);
    assert.equal(streakMultiplier(6), 1.1);
    assert.equal(streakMultiplier(7), 1.25);
    assert.equal(streakMultiplier(13), 1.25);
    assert.equal(streakMultiplier(14), 1.5);
    assert.equal(streakMultiplier(30), 1.5);
  });

  describe("nextStreak", () => {
    it("starts streak at 1 when lastActiveAt is null", () => {
      assert.deepEqual(
        nextStreak(0, null, new Date("2026-03-10T12:00:00Z"), 0),
        { streak: 1, incremented: true },
      );
    });

    it("keeps streak unchanged on same day and increments on next day", () => {
      const last = new Date("2026-03-10T09:00:00Z");
      const sameDay = new Date("2026-03-10T22:00:00Z");
      const nextDay = new Date("2026-03-11T08:00:00Z");

      assert.deepEqual(nextStreak(4, last, sameDay, 0), {
        streak: 4,
        incremented: false,
      });
      assert.deepEqual(nextStreak(0, last, sameDay, 0), {
        streak: 1,
        incremented: false,
      });
      assert.deepEqual(nextStreak(4, last, nextDay, 0), {
        streak: 5,
        incremented: true,
      });
    });

    it("resets streak to 1 after multi-day gap", () => {
      const last = new Date("2026-03-10T12:00:00Z");
      const twoDaysLater = new Date("2026-03-12T08:00:00Z");
      assert.deepEqual(nextStreak(9, last, twoDaysLater, 0), {
        streak: 1,
        incremented: true,
      });
    });

    it("respects midnight boundaries across positive and negative timezone offsets", () => {
      // 2026-03-10 22:30 UTC -> 2026-03-10 17:30 in UTC-5 (offset +300)
      // 2026-03-11 01:30 UTC -> 2026-03-10 20:30 in UTC-5 (still same local day!)
      const t1 = new Date("2026-03-10T22:30:00Z");
      const t2 = new Date("2026-03-11T01:30:00Z");

      // In UTC (offset 0), t1 -> t2 crosses midnight (next day)
      assert.deepEqual(nextStreak(3, t1, t2, 0), {
        streak: 4,
        incremented: true,
      });

      // In UTC-5 (tzOffsetMin = 300), both are on 2026-03-10
      assert.deepEqual(nextStreak(3, t1, t2, 300), {
        streak: 3,
        incremented: false,
      });

      // In UTC+3 (tzOffsetMin = -180):
      // 2026-03-10T20:30Z is 23:30 on Mar 10; 2026-03-10T21:30Z is 00:30 on Mar 11
      const u1 = new Date("2026-03-10T20:30:00Z");
      const u2 = new Date("2026-03-10T21:30:00Z");
      assert.deepEqual(nextStreak(2, u1, u2, -180), {
        streak: 3,
        incremented: true,
      });
    });
  });
});

describe("lib/graph-layout.ts", () => {
  it("computes deterministic snakeLayout positions with default and custom options", () => {
    assert.deepEqual(snakeLayout(0), { x: 0, y: 0 });

    for (let i = 0; i < 8; i++) {
      const pos = snakeLayout(i);
      assert.equal(pos.y, i * 120);
      assert.ok(pos.x >= -160 && pos.x <= 160);
      assert.equal(pos.x, Math.round(Math.sin(i * 0.8) * 160));
    }

    const custom = snakeLayout(3, {
      centerX: 400,
      startY: 50,
      amplitude: 100,
      stepY: 90,
      frequency: 0.5,
    });
    assert.deepEqual(custom, {
      x: Math.round(Math.sin(3 * 0.5) * 100 + 400),
      y: 3 * 90 + 50,
    });
  });
});

describe("lib/world-templates.ts", () => {
  it("validates template IDs and exposes consistent template metadata", () => {
    assert.deepEqual(TEMPLATE_IDS, ["blank", "fullstack", "learning", "fitness"]);
    assert.equal(WORLD_TEMPLATES.length, TEMPLATE_IDS.length);

    for (const id of TEMPLATE_IDS) {
      assert.equal(isTemplateId(id), true);
      assert.ok(WORLD_TEMPLATES.some((meta) => meta.id === id));
    }

    assert.equal(isTemplateId("unknown"), false);
    assert.equal(isTemplateId(""), false);
    assert.equal(isTemplateId(null), false);
    assert.equal(isTemplateId(42), false);
  });

  it("builds acyclic DAG worlds with snakeLayout positions for every template", () => {
    for (const meta of WORLD_TEMPLATES) {
      const world = buildWorldFromTemplate(meta.id, `  My ${meta.name}  `, meta.defaultTheme);

      assert.ok(world.id.length > 0);
      assert.equal(world.name, `My ${meta.name}`);
      assert.equal(world.theme, meta.defaultTheme);
      assert.equal(world.levels.length, meta.levelCount);

      const levelIds = world.levels.map((l) => l.id);
      assert.equal(new Set(levelIds).size, world.levels.length);

      const accumulatedEdges: Edge[] = [];
      world.levels.forEach((level, idx) => {
        const expectedPos = snakeLayout(idx);
        assert.equal(level.x, expectedPos.x);
        assert.equal(level.y, expectedPos.y);
        assert.ok(level.tasks.length > 0);
        if (level.boss) {
          assert.equal(level.icon, "🏆");
        }

        for (const depId of level.deps) {
          assert.ok(levelIds.includes(depId), `Unknown dep ${depId} in ${meta.id}`);
          const nextEdge: Edge = { sourceLevelId: depId, targetLevelId: level.id };
          assert.equal(
            wouldCreateCycle(accumulatedEdges, nextEdge),
            false,
            `Template ${meta.id} should be acyclic`,
          );
          accumulatedEdges.push(nextEdge);
        }
      });

      // Verify DAG progression: initial state has at least one ACTIVE root, and completing
      // levels in template order unlocks/completes the entire graph.
      const completed = new Set<string>();
      const initialStatuses = computeStatuses(levelIds, completed, accumulatedEdges);
      assert.ok(
        Object.values(initialStatuses).some((status) => status === "ACTIVE"),
        `Template ${meta.id} must have an ACTIVE starting level`,
      );
      if (meta.levelCount > 1) {
        assert.ok(
          Object.values(initialStatuses).some((status) => status === "LOCKED"),
          `Multi-level template ${meta.id} must have LOCKED downstream levels`,
        );
      }

      for (const id of levelIds) {
        completed.add(id);
      }
      const finalStatuses = computeStatuses(levelIds, completed, accumulatedEdges);
      for (const id of levelIds) {
        assert.equal(finalStatuses[id], "COMPLETED");
      }
    }
  });
});
