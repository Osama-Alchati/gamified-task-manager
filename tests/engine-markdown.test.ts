import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  BOSS_BOUNTY,
  LEVEL_BOUNTY,
  TASK_XP,
  applyToggle,
  bounty,
  charLevel,
  createSeed,
  isLevelDone,
  isoDay,
  levelStatus,
  makeTask,
  threshold,
  toDateKey,
  totalXp,
  wouldCreateCycleForLevels,
  type QuestData,
} from "@/lib/questline/engine";
import {
  checklistStats,
  parseInlineTokens,
  parseMarkdownBlocks,
  sanitizeMarkdownUrl,
  toggleChecklistLine,
} from "@/lib/markdown";

describe("lib/questline/engine.ts", () => {
  describe("createSeed determinism", () => {
    it("produces deterministic world, level, and task IDs without implicit randomness", () => {
      const a = createSeed();
      const b = createSeed();

      assert.deepEqual(a, b);
      assert.deepEqual(
        a.worlds.map((w) => w.id),
        ["world-fs", "world-lang", "world-fit"],
      );
      assert.equal(a.cur, "world-fs");
      assert.equal(a.streak, 0);
      assert.equal(a.last, null);
      assert.deepEqual(a.days, {});
      assert.deepEqual(a.log, []);
      assert.equal(a.sound, true);
      assert.equal(a.worlds[0].levels[0].id, "fs-L0");
      assert.equal(a.worlds[0].levels[0].tasks[0].id, "fs-L0-T0");
      assert.equal(a.worlds[0].levels[0].tasks[0].due, "");
    });
  });

  describe("DAG status, cycles, and XP totals", () => {
    it("computes level statuses, cycle checks, bounties, and totalXp accurately", () => {
      const data = createSeed();
      const world = data.worlds[0];
      const [l0, l1] = world.levels;

      assert.equal(isLevelDone(l0), false);
      assert.equal(levelStatus(l0, world.levels), "active");
      assert.equal(levelStatus(l1, world.levels), "locked");
      assert.equal(totalXp(data.worlds), 0);

      assert.equal(wouldCreateCycleForLevels(world.levels, l0.id, l0.id), true);
      assert.equal(wouldCreateCycleForLevels(world.levels, l0.id, l1.id), true);
      assert.equal(wouldCreateCycleForLevels(world.levels, l1.id, l0.id), false);

      assert.equal(bounty(l0), LEVEL_BOUNTY);
      const bossLevel = world.levels[world.levels.length - 1];
      assert.equal(bossLevel.boss, true);
      assert.equal(bounty(bossLevel), BOSS_BOUNTY);
      assert.equal(charLevel(0), 1);
      assert.equal(charLevel(threshold(2)), 2);
    });
  });

  describe("applyToggle level clearing, unlocking, and locked rejection", () => {
    it("rejects toggling tasks on locked levels without mutating state", () => {
      const data = createSeed();
      const snapshot = structuredClone(data);
      const lockedLevel = data.worlds[0].levels[1];

      const res = applyToggle(
        data,
        lockedLevel.id,
        lockedLevel.tasks[0].id,
        new Date("2026-04-01T12:00:00Z"),
        0,
      );

      assert.equal(res, null);
      assert.deepEqual(data, snapshot);
    });

    it("clears a level on final task completion, unlocks dependents, and grants XP", () => {
      const data = createSeed();
      const world = data.worlds[0];
      const l0 = world.levels[0];
      const l1 = world.levels[1];
      const now = new Date("2026-04-01T12:00:00Z");

      for (let i = 0; i < l0.tasks.length - 1; i++) {
        const step = applyToggle(data, l0.id, l0.tasks[i].id, now, 0);
        assert.ok(step);
        assert.equal(step.taskDone, true);
        assert.deepEqual(step.cleared, []);
        assert.deepEqual(step.unlocked, []);
      }

      const finalStep = applyToggle(data, l0.id, l0.tasks[l0.tasks.length - 1].id, now, 0);
      assert.ok(finalStep);
      assert.equal(finalStep.taskDone, true);
      assert.deepEqual(finalStep.cleared, [
        { id: l0.id, title: l0.title, boss: false, bounty: LEVEL_BOUNTY },
      ]);
      assert.deepEqual(finalStep.unlocked, [{ id: l1.id, title: l1.title }]);
      assert.equal(levelStatus(l0, world.levels), "done");
      assert.equal(levelStatus(l1, world.levels), "active");
      assert.equal(totalXp(data.worlds), l0.tasks.length * TASK_XP + LEVEL_BOUNTY);
      assert.equal(data.streak, 1);
      assert.equal(data.last, "2026-04-01");
      assert.equal(data.days["2026-04-01"], l0.tasks.length);
    });
  });

  describe("timezone-aware date keys and streak reversal on uncheck", () => {
    it("formats toDateKey and isoDay consistently across positive and negative tzOffsetMin", () => {
      const instant = new Date("2026-03-11T01:30:00Z");

      assert.equal(toDateKey(instant, 0), "2026-03-11");
      // UTC-5 (getTimezoneOffset() = +300) is 2026-03-10 20:30
      assert.equal(toDateKey(instant, 300), "2026-03-10");
      // UTC+3 (getTimezoneOffset() = -180) is 2026-03-11 04:30
      assert.equal(toDateKey(instant, -180), "2026-03-11");
      assert.equal(isoDay(-1, instant, 300), "2026-03-09");
      assert.equal(isoDay(1, instant, 300), "2026-03-11");
    });

    it("records and reverses streaks using the supplied tzOffsetMin", () => {
      const data = createSeed();
      const l0 = data.worlds[0].levels[0];
      const day1LateUtc = new Date("2026-03-10T22:30:00Z"); // 2026-03-10 17:30 in UTC-5
      const day1AfterUtcMidnight = new Date("2026-03-11T01:30:00Z"); // 2026-03-10 20:30 in UTC-5

      const r1 = applyToggle(data, l0.id, l0.tasks[0].id, day1LateUtc, 300);
      assert.ok(r1);
      assert.equal(data.last, "2026-03-10");
      assert.equal(data.streak, 1);
      assert.equal(data.days["2026-03-10"], 1);

      // Same local calendar day in UTC-5 even though UTC date rolled over
      const r2 = applyToggle(data, l0.id, l0.tasks[1].id, day1AfterUtcMidnight, 300);
      assert.ok(r2);
      assert.equal(data.last, "2026-03-10");
      assert.equal(data.streak, 1);
      assert.equal(data.days["2026-03-10"], 2);
    });

    it("keeps streak intact when unchecking one of multiple tasks done today", () => {
      const data: QuestData = {
        worlds: [
          {
            id: "w1",
            name: "World",
            theme: "forest",
            levels: [
              {
                id: "L0",
                title: "Start",
                deps: [],
                boss: false,
                icon: "⚔️",
                xp: null,
                x: 0,
                y: 0,
                tasks: [makeTask("T1", "code", "Medium", "", null, "t1"), makeTask("T2", "code", "Medium", "", null, "t2")],
              },
            ],
          },
        ],
        cur: "w1",
        streak: 0,
        last: null,
        days: {},
        log: [],
        sound: true,
      };
      const now = new Date("2026-05-10T10:00:00Z");

      applyToggle(data, "L0", "t1", now, 0);
      applyToggle(data, "L0", "t2", now, 0);
      assert.equal(data.days["2026-05-10"], 2);
      assert.equal(data.streak, 1);

      const uncheck = applyToggle(data, "L0", "t2", now, 0);
      assert.ok(uncheck);
      assert.equal(uncheck.taskDone, false);
      assert.equal(data.days["2026-05-10"], 1);
      assert.equal(data.streak, 1);
      assert.equal(data.last, "2026-05-10");
    });

    it("reverses streak and last to yesterday when unchecking the only task done today with yesterday activity", () => {
      const data: QuestData = {
        worlds: [
          {
            id: "w1",
            name: "World",
            theme: "forest",
            levels: [
              {
                id: "L0",
                title: "Start",
                deps: [],
                boss: false,
                icon: "⚔️",
                xp: null,
                x: 0,
                y: 0,
                tasks: [makeTask("T1", "code", "Medium", "", null, "t1")],
              },
            ],
          },
        ],
        cur: "w1",
        streak: 3,
        last: "2026-05-09",
        days: { "2026-05-07": 1, "2026-05-08": 2, "2026-05-09": 1 },
        log: [],
        sound: true,
      };
      const today = new Date("2026-05-10T10:00:00Z");

      applyToggle(data, "L0", "t1", today, 0);
      assert.equal(data.streak, 4);
      assert.equal(data.last, "2026-05-10");
      assert.equal(data.days["2026-05-10"], 1);

      applyToggle(data, "L0", "t1", today, 0);
      assert.equal(data.days["2026-05-10"], undefined);
      assert.equal(data.last, "2026-05-09");
      assert.equal(data.streak, 3);
    });

    it("resets streak to 0 and last to null when unchecking the only active task with no prior days", () => {
      const data = createSeed();
      const l0 = data.worlds[0].levels[0];
      const today = new Date("2026-05-10T10:00:00Z");

      applyToggle(data, l0.id, l0.tasks[0].id, today, 0);
      assert.equal(data.streak, 1);
      assert.equal(data.last, "2026-05-10");

      applyToggle(data, l0.id, l0.tasks[0].id, today, 0);
      assert.equal(data.days["2026-05-10"], undefined);
      assert.equal(data.streak, 0);
      assert.equal(data.last, null);
    });

    it("recalculates prior consecutive streak when unchecking today after a multi-day gap", () => {
      const data: QuestData = {
        worlds: [
          {
            id: "w1",
            name: "World",
            theme: "forest",
            levels: [
              {
                id: "L0",
                title: "Start",
                deps: [],
                boss: false,
                icon: "⚔️",
                xp: null,
                x: 0,
                y: 0,
                tasks: [makeTask("T1", "code", "Medium", "", null, "t1")],
              },
            ],
          },
        ],
        cur: "w1",
        streak: 2,
        last: "2026-05-06",
        days: { "2026-05-05": 1, "2026-05-06": 2 },
        log: [],
        sound: true,
      };
      const today = new Date("2026-05-10T10:00:00Z");

      applyToggle(data, "L0", "t1", today, 0);
      assert.equal(data.streak, 1);
      assert.equal(data.last, "2026-05-10");

      applyToggle(data, "L0", "t1", today, 0);
      assert.equal(data.days["2026-05-10"], undefined);
      assert.equal(data.last, "2026-05-06");
      assert.equal(data.streak, 2);
    });
  });
});

describe("lib/markdown.ts", () => {
  describe("sanitizeMarkdownUrl", () => {
    it("allows safe http, https, mailto, hash, and single-slash relative URLs", () => {
      assert.equal(sanitizeMarkdownUrl("https://example.com/docs"), "https://example.com/docs");
      assert.equal(sanitizeMarkdownUrl("  HTTP://localhost:3000  "), "HTTP://localhost:3000");
      assert.equal(sanitizeMarkdownUrl("mailto:team@example.com"), "mailto:team@example.com");
      assert.equal(sanitizeMarkdownUrl("#section-2"), "#section-2");
      assert.equal(sanitizeMarkdownUrl("/worlds/world-fs"), "/worlds/world-fs");
    });

    it("rejects javascript:, data:, vbscript:, control chars, and protocol-relative //evil.com", () => {
      assert.equal(sanitizeMarkdownUrl("javascript:alert(1)"), null);
      assert.equal(sanitizeMarkdownUrl("JaVaScRiPt:alert(1)"), null);
      assert.equal(sanitizeMarkdownUrl("data:text/html,<script>alert(1)</script>"), null);
      assert.equal(sanitizeMarkdownUrl("vbscript:msgbox(1)"), null);
      assert.equal(sanitizeMarkdownUrl("//evil.com/phish"), null);
      assert.equal(sanitizeMarkdownUrl("/\\evil.com"), null);
      assert.equal(sanitizeMarkdownUrl("java\tscript:alert(1)"), null);
      assert.equal(sanitizeMarkdownUrl(""), null);
    });
  });

  describe("parseInlineTokens", () => {
    it("parses bold, italic, inline code, and safe links while keeping snake_case literal", () => {
      const tokens = parseInlineTokens(
        "Use **bold**, *em*, _italics_, `snake_case_id`, and [Docs](https://example.com) plus my_var_name",
      );

      assert.deepEqual(tokens, [
        { type: "text", text: "Use " },
        { type: "bold", text: "bold" },
        { type: "text", text: ", " },
        { type: "italic", text: "em" },
        { type: "text", text: ", " },
        { type: "italic", text: "italics" },
        { type: "text", text: ", " },
        { type: "code", text: "snake_case_id" },
        { type: "text", text: ", and " },
        { type: "link", label: "Docs", url: "https://example.com" },
        { type: "text", text: " plus my_var_name" },
      ]);
    });

    it("downgrades unsafe link protocols to plain text tokens", () => {
      const tokens = parseInlineTokens(
        "Bad [xss](javascript:alert(1)) and [proto](//evil.com) and [data](data:text/plain,hi)",
      );

      assert.equal(tokens.some((t) => t.type === "link"), false);
      assert.deepEqual(tokens, [
        {
          type: "text",
          text: "Bad [xss](javascript:alert(1)) and [proto](//evil.com) and [data](data:text/plain,hi)",
        },
      ]);

      const backslashTokens = parseInlineTokens("[bad](/\\evil.com)");
      assert.equal(backslashTokens.some((t) => t.type === "link"), false);
      assert.deepEqual(backslashTokens, [{ type: "text", text: "[bad](/\\evil.com)" }]);
    });
  });

  describe("parseMarkdownBlocks, checklistStats, and toggleChecklistLine", () => {
    const sample = [
      "# Quest Notes",
      "### Sub-heading",
      "Intro line one",
      "line two.",
      "",
      "- [ ] Draft **schema**",
      "  - [x] Verify [link](https://questline.local)",
      "* [X] Uppercase done",
      "- Plain bullet",
      "",
      "```ts",
      "const x = 1;",
      "```",
    ].join("\n");

    it("parses headings, paragraphs, checklists, bullets, and fenced code blocks", () => {
      const blocks = parseMarkdownBlocks(sample);

      assert.equal(blocks[0].type, "heading");
      if (blocks[0].type === "heading") {
        assert.equal(blocks[0].level, 1);
      }
      assert.equal(blocks[1].type, "heading");
      if (blocks[1].type === "heading") {
        assert.equal(blocks[1].level, 3);
      }
      assert.equal(blocks[2].type, "paragraph");
      assert.equal(blocks[3].type, "checklist");
      if (blocks[3].type === "checklist") {
        assert.equal(blocks[3].lineIndex, 5);
        assert.equal(blocks[3].checked, false);
      }
      assert.equal(blocks[4].type, "checklist");
      if (blocks[4].type === "checklist") {
        assert.equal(blocks[4].lineIndex, 6);
        assert.equal(blocks[4].checked, true);
      }
      assert.equal(blocks[5].type, "checklist");
      if (blocks[5].type === "checklist") {
        assert.equal(blocks[5].lineIndex, 7);
        assert.equal(blocks[5].checked, true);
      }
      assert.equal(blocks[6].type, "bullet");
      assert.equal(blocks[7].type, "codeblock");
      if (blocks[7].type === "codeblock") {
        assert.equal(blocks[7].lang, "ts");
        assert.equal(blocks[7].code, "const x = 1;");
      }
    });

    it("computes checklistStats accurately", () => {
      assert.deepEqual(checklistStats(""), { total: 0, done: 0 });
      assert.deepEqual(checklistStats(sample), { total: 3, done: 2 });
    });

    it("toggles exact checklist line while preserving indentation, CRLF, and surrounding lines", () => {
      const crlfInput = "# Title\r\n  - [ ] First item\r\n  - [x] Second item\r\nTrailing text";

      const afterFirstToggle = toggleChecklistLine(crlfInput, 1);
      assert.equal(
        afterFirstToggle,
        "# Title\r\n  - [x] First item\r\n  - [x] Second item\r\nTrailing text",
      );

      const afterSecondToggle = toggleChecklistLine(afterFirstToggle, 2);
      assert.equal(
        afterSecondToggle,
        "# Title\r\n  - [x] First item\r\n  - [ ] Second item\r\nTrailing text",
      );

      // Non-checklist lines and out-of-range indices leave text unchanged
      assert.equal(toggleChecklistLine(crlfInput, 0), crlfInput);
      assert.equal(toggleChecklistLine(crlfInput, 99), crlfInput);
      assert.equal(toggleChecklistLine(crlfInput, -1), crlfInput);
    });
  });
});
