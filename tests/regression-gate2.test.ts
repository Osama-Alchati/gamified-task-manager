import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  DEMO_USER,
  SESSION_COOKIE_NAME,
  getSessionUser,
  isAuthConfigured,
  signSessionToken,
  verifySessionToken,
} from "@/lib/auth";
import { getPrismaClient, isDatabaseConfigured } from "@/lib/prisma";
import { MemoryQuestRepository, getQuestRepository } from "@/lib/server/world-repository";
import {
  applyToggle,
  createSeed,
  levelStatus,
  toDateKey,
  totalXp,
  type QuestData,
} from "@/lib/questline/engine";
import {
  checklistStats,
  parseInlineTokens,
  parseMarkdownBlocks,
  sanitizeMarkdownUrl,
  toggleChecklistLine,
} from "@/lib/markdown";
import {
  ApiClientError,
  applyOptimisticAddTask,
  createOptimisticStore,
  executeOptimisticStep,
} from "@/lib/client/questline-api";
import { GET as getSessionInfo } from "@/app/api/auth/session-info/route";
import type { AuthSessionInfo, QuestStatePayload } from "@/lib/questline/types";
import { GET as getQuestline } from "@/app/api/questline/route";
import { POST as resetQuestline } from "@/app/api/questline/reset/route";
import { PATCH as patchPreferences } from "@/app/api/preferences/route";
import { PATCH as patchWorld } from "@/app/api/worlds/[worldId]/route";
import { POST as postWorldLevels } from "@/app/api/worlds/[worldId]/levels/route";
import { DELETE as deleteLevel, PATCH as patchLevel } from "@/app/api/levels/[levelId]/route";
import { POST as postLevelTasks } from "@/app/api/levels/[levelId]/tasks/route";
import { PATCH as patchTask } from "@/app/api/tasks/[taskId]/route";

function jsonReq(
  path: string,
  method: string,
  body?: unknown,
  headers?: Record<string, string>,
): Request {
  return new Request(`http://localhost:3000${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body !== undefined ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
  });
}

describe("Gate 2 boundary, fallback, DAG, and markdown regression checks", () => {
  beforeEach(async () => {
    process.env.AUTH_SECRET = "";
    process.env.DATABASE_URL = "";
    delete process.env.QUESTLINE_STORAGE;
    delete process.env.QUESTLINE_ALLOW_DB_FALLBACK;
    const res = await resetQuestline(jsonReq("/api/questline/reset", "POST"));
    assert.equal(res.status, 200);
  });

  it("falls back cleanly on unreachable DATABASE_URL and respects QUESTLINE_ALLOW_DB_FALLBACK=false", async () => {
    process.env.DATABASE_URL = "postgresql://invalid:invalid@127.0.0.1:59999/nope";

    assert.equal(isDatabaseConfigured(), true);
    const repo = await getQuestRepository();
    assert.ok(repo instanceof MemoryQuestRepository);

    const res = await getQuestline(new Request("http://localhost:3000/api/questline"));
    assert.equal(res.status, 200);
    const state = (await res.json()) as QuestStatePayload;
    assert.equal(state.storage, "memory");

    process.env.QUESTLINE_ALLOW_DB_FALLBACK = "false";
    await assert.rejects(() => getQuestRepository());
    const errRes = await getQuestline(new Request("http://localhost:3000/api/questline"));
    assert.equal(errRes.status, 500);

    delete process.env.QUESTLINE_ALLOW_DB_FALLBACK;
    process.env.DATABASE_URL = "   \t  ";
    assert.equal(isDatabaseConfigured(), false);
    assert.equal(getPrismaClient(), null);
  });

  it("handles auth whitespace secrets, malformed tokens, oversized cookies, and Bearer precedence", async () => {
    process.env.AUTH_SECRET = "   \t  ";
    assert.equal(isAuthConfigured(), false);
    assert.deepEqual(await getSessionUser(), DEMO_USER);

    process.env.AUTH_SECRET = "gate2-auth-secret";
    const u1 = signSessionToken({ id: "u1", email: "u1@test.local", name: "U1" });
    const u2 = signSessionToken({ id: "u2", email: "u2@test.local", name: "U2" });

    for (const bad of ["", "abc", "a.b.c", ".sig", "payload.", `${u1}x`]) {
      assert.equal(verifySessionToken(bad), null);
    }

    const badJsonB64 = Buffer.from("{bad", "utf8").toString("base64url");
    const badJsonSig = createHmac("sha256", process.env.AUTH_SECRET)
      .update(badJsonB64)
      .digest("base64url");
    assert.equal(verifySessionToken(`${badJsonB64}.${badJsonSig}`), null);

    const hugeCookie = `pad=${"a".repeat(65000)}; ${SESSION_COOKIE_NAME}=${encodeURIComponent(u1)}`;
    const cookieUser = await getSessionUser(
      new Request("http://localhost:3000/api/questline", { headers: { Cookie: hugeCookie } }),
    );
    assert.equal(cookieUser?.id, "u1");

    const bearerWins = await getSessionUser(
      new Request("http://localhost:3000/api/questline", {
        headers: {
          Authorization: `Bearer ${u2}`,
          Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(u1)}`,
        },
      }),
    );
    assert.equal(bearerWins?.id, "u2");

    const invalidBearerBlocksCookie = await getSessionUser(
      new Request("http://localhost:3000/api/questline", {
        headers: {
          Authorization: `Bearer ${u2}tampered`,
          Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(u1)}`,
        },
      }),
    );
    assert.equal(invalidBearerBlocksCookie, null);
  });

  it("re-locks diamond DAG descendants when an earlier level task is unchecked", async () => {
    for (const tid of [
      "fs-L0-T0",
      "fs-L0-T1",
      "fs-L0-T2",
      "fs-L1-T0",
      "fs-L1-T1",
      "fs-L2-T0",
      "fs-L2-T1",
      "fs-L3-T0",
      "fs-L3-T1",
      "fs-L4-T0",
    ]) {
      const r = await patchTask(jsonReq(`/api/tasks/${tid}`, "PATCH", { toggle: true, tzOffsetMin: 0 }), {
        params: Promise.resolve({ taskId: tid }),
      });
      assert.equal(r.status, 200);
    }

    const uncheck = await patchTask(
      jsonReq("/api/tasks/fs-L1-T0", "PATCH", { toggle: true, tzOffsetMin: 0 }),
      { params: Promise.resolve({ taskId: "fs-L1-T0" }) },
    );
    assert.equal(uncheck.status, 200);
    const { state } = (await uncheck.json()) as { state: QuestStatePayload };
    const levels = state.worlds[0].levels;

    assert.equal(levelStatus(levels.find((l) => l.id === "fs-L1")!, levels), "active");
    assert.equal(levelStatus(levels.find((l) => l.id === "fs-L2")!, levels), "locked");
    assert.equal(levelStatus(levels.find((l) => l.id === "fs-L3")!, levels), "locked");
    assert.equal(levelStatus(levels.find((l) => l.id === "fs-L4")!, levels), "locked");
    assert.equal(totalXp(state.worlds), 140);

    const lockedL4 = await patchTask(jsonReq("/api/tasks/fs-L4-T1", "PATCH", { toggle: true }), {
      params: Promise.resolve({ taskId: "fs-L4-T1" }),
    });
    assert.equal(lockedL4.status, 409);
  });

  it("handles UTC+14 (-840) and UTC-12 (+840) midnight streak reversals and leap-year due dates", async () => {
    const plus14 = createSeed();
    const d1 = new Date("2026-02-28T11:00:00Z"); // 2026-03-01 01:00 in UTC+14
    const d2 = new Date("2026-03-01T11:00:00Z"); // 2026-03-02 01:00 in UTC+14
    assert.equal(toDateKey(d1, -840), "2026-03-01");
    assert.equal(toDateKey(d2, -840), "2026-03-02");

    applyToggle(plus14, "fs-L0", "fs-L0-T0", d1, -840);
    applyToggle(plus14, "fs-L0", "fs-L0-T1", d2, -840);
    assert.equal(plus14.streak, 2);
    applyToggle(plus14, "fs-L0", "fs-L0-T1", d2, -840);
    assert.equal(plus14.streak, 1);
    assert.equal(plus14.last, "2026-03-01");

    const minus12 = createSeed();
    const w1 = new Date("2026-03-01T11:00:00Z"); // 2026-02-28 23:00 in UTC-12
    const w2 = new Date("2026-03-02T11:00:00Z"); // 2026-03-01 23:00 in UTC-12
    assert.equal(toDateKey(w1, 840), "2026-02-28");
    assert.equal(toDateKey(w2, 840), "2026-03-01");
    applyToggle(minus12, "fs-L0", "fs-L0-T0", w1, 840);
    applyToggle(minus12, "fs-L0", "fs-L0-T1", w2, 840);
    assert.equal(minus12.streak, 2);
    applyToggle(minus12, "fs-L0", "fs-L0-T1", w2, 840);
    assert.equal(minus12.streak, 1);
    assert.equal(minus12.last, "2026-02-28");

    const leapOk = await postLevelTasks(
      jsonReq("/api/levels/fs-L0/tasks", "POST", { title: "Leap", due: "2024-02-29" }),
      { params: Promise.resolve({ levelId: "fs-L0" }) },
    );
    assert.equal(leapOk.status, 201);

    const nonLeapBad = await postLevelTasks(
      jsonReq("/api/levels/fs-L0/tasks", "POST", { title: "Non-leap", due: "2025-02-29" }),
      { params: Promise.resolve({ levelId: "fs-L0" }) },
    );
    assert.equal(nonLeapBad.status, 400);
  });

  it("rewires multi-parent, multi-child mid-chain deletion and preserves DAG acyclicity", async () => {
    const p2Res = await postWorldLevels(
      jsonReq("/api/worlds/world-fs/levels", "POST", { title: "Parent 2" }),
      { params: Promise.resolve({ worldId: "world-fs" }) },
    );
    const p2Id = ((await p2Res.json()) as { level: { id: string } }).level.id;

    const depRes = await patchLevel(
      jsonReq("/api/levels/fs-L1", "PATCH", { toggleDepId: p2Id }),
      { params: Promise.resolve({ levelId: "fs-L1" }) },
    );
    assert.equal(depRes.status, 200);

    const delRes = await deleteLevel(jsonReq("/api/levels/fs-L1", "DELETE"), {
      params: Promise.resolve({ levelId: "fs-L1" }),
    });
    assert.equal(delRes.status, 200);
    const { state } = (await delRes.json()) as { state: QuestData };
    const levels = state.worlds[0].levels;

    assert.deepEqual(new Set(levels.find((l) => l.id === "fs-L2")?.deps), new Set(["fs-L0", p2Id]));
    assert.deepEqual(new Set(levels.find((l) => l.id === "fs-L3")?.deps), new Set(["fs-L0", p2Id]));
  });

  it("rejects XSS markdown links, preserves CRLF on out-of-bounds checklist toggles, and parses 10KB fast", () => {
    assert.equal(sanitizeMarkdownUrl("//evil.com"), null);
    assert.equal(sanitizeMarkdownUrl("javascript:alert(1)"), null);
    assert.equal(sanitizeMarkdownUrl("JAVASCRIPT:alert(1)"), null);
    assert.equal(sanitizeMarkdownUrl("data:text/html,<script>alert(1)</script>"), null);
    assert.equal(parseInlineTokens("[x](//evil.com)").some((t) => t.type === "link"), false);
    assert.equal(parseInlineTokens("[x](JAVASCRIPT:alert(1))").some((t) => t.type === "link"), false);

    const crlf = "Heading\r\n- [ ] Item 1\r\nPlain\r\n- [x] Item 2\r\n";
    assert.equal(toggleChecklistLine(crlf, 0), crlf);
    assert.equal(toggleChecklistLine(crlf, 2), crlf);
    assert.equal(toggleChecklistLine(crlf, 99), crlf);
    assert.equal(toggleChecklistLine(crlf, -1), crlf);
    assert.deepEqual(checklistStats(crlf), { total: 2, done: 1 });

    const note10k = "- [ ] Task with **bold** and [safe](https://example.com)\n".repeat(170);
    const t0 = performance.now();
    const blocks = parseMarkdownBlocks(note10k);
    assert.equal(blocks.length, 170);
    assert.ok(performance.now() - t0 < 200);
  });

  it("BUG: MemoryQuestRepository must not persist partial field mutations when validation fails with 400", async () => {
    // 1. updateTask: valid `t` + invalid `due` returns 400 -> `t` must remain unchanged
    const badTaskRes = await patchTask(
      jsonReq("/api/tasks/fs-L0-T0", "PATCH", { t: "Corrupted Task", due: "2025-02-29" }),
      { params: Promise.resolve({ taskId: "fs-L0-T0" }) },
    );
    assert.equal(badTaskRes.status, 400);

    // 2. updateWorld: valid `name` + invalid `theme` returns 400 -> `name` must remain unchanged
    const badWorldRes = await patchWorld(
      jsonReq("/api/worlds/world-fs", "PATCH", { name: "Corrupted World", theme: "volcano" }),
      { params: Promise.resolve({ worldId: "world-fs" }) },
    );
    assert.equal(badWorldRes.status, 400);

    // 3. updateLevel: valid `title`/`x` + cyclic `toggleDepId` returns 400 -> `title` and `x` must remain unchanged
    const badLevelRes = await patchLevel(
      jsonReq("/api/levels/fs-L0", "PATCH", {
        title: "Corrupted Level",
        x: 9999,
        toggleDepId: "fs-L2",
      }),
      { params: Promise.resolve({ levelId: "fs-L0" }) },
    );
    assert.equal(badLevelRes.status, 400);

    // 4. updatePreferences: valid `cur` + invalid `sound` returns 400 -> `cur` must remain unchanged
    const badPrefRes = await patchPreferences(
      jsonReq("/api/preferences", "PATCH", { cur: "world-lang", sound: "nope" }),
    );
    assert.equal(badPrefRes.status, 400);

    const stateRes = await getQuestline(new Request("http://localhost:3000/api/questline"));
    const state = (await stateRes.json()) as QuestStatePayload;

    assert.equal(state.worlds[0].levels[0].tasks[0].t, "Run create-next-app");
    assert.equal(state.worlds[0].name, "Full-Stack Project");
    assert.equal(state.worlds[0].levels[0].title, "Boot camp");
    assert.equal(state.worlds[0].levels[0].x, 0);
    assert.equal(state.cur, "world-fs");
  });

  it("BUG: concurrent executeOptimisticStep preserves step #2 when step #1 fails after #2 starts", async () => {
    const initial: QuestStatePayload = {
      ...createSeed(),
      activity: [],
      user: DEMO_USER,
      storage: "memory",
    };
    const store = createOptimisticStore(structuredClone(initial));

    let reject1!: (err: Error) => void;
    let resolve2!: (val: { ok: boolean }) => void;

    const p1 = executeOptimisticStep({
      store,
      applyOptimistic: (cur) => applyOptimisticAddTask(cur, "fs-L0", { id: "t-fail", title: "Fail 1" }),
      commitRemote: () =>
        new Promise<{ ok: boolean }>((_, rej) => {
          reject1 = rej;
        }),
    });

    const p2 = executeOptimisticStep({
      store,
      applyOptimistic: (cur) => applyOptimisticAddTask(cur, "fs-L0", { id: "t-pass", title: "Pass 2" }),
      commitRemote: () =>
        new Promise<{ ok: boolean }>((res) => {
          resolve2 = res;
        }),
    });

    reject1(new ApiClientError(500, "Step 1 failed"));
    await p1;
    resolve2({ ok: true });
    await p2;

    const ids = store.getState().worlds[0].levels[0].tasks.map((t) => t.id);
    assert.equal(ids.includes("t-fail"), false);
    assert.equal(ids.includes("t-pass"), true);
  });

  it("reports demo, guest, and authenticated modes cleanly from /api/auth/session-info", async () => {
    process.env.AUTH_SECRET = "";
    const demoRes = await getSessionInfo(new Request("http://localhost:3000/api/auth/session-info"));
    assert.equal(demoRes.status, 200);
    const demoBody = (await demoRes.json()) as AuthSessionInfo;
    assert.equal(demoBody.mode, "demo");
    assert.equal(demoBody.authenticated, false);
    assert.equal(demoBody.authConfigured, false);

    process.env.AUTH_SECRET = "test-auth-secret-123";
    const guestRes = await getSessionInfo(new Request("http://localhost:3000/api/auth/session-info"));
    assert.equal(guestRes.status, 200);
    const guestBody = (await guestRes.json()) as AuthSessionInfo;
    assert.equal(guestBody.mode, "guest");
    assert.equal(guestBody.authenticated, false);
    assert.equal(guestBody.authConfigured, true);
    assert.equal(guestBody.user, null);

    const token = signSessionToken({ id: "u-1", email: "hero@example.com", name: "Hero" });
    const authedRes = await getSessionInfo(
      new Request("http://localhost:3000/api/auth/session-info", {
        headers: { authorization: `Bearer ${token}` },
      }),
    );
    assert.equal(authedRes.status, 200);
    const authedBody = (await authedRes.json()) as AuthSessionInfo;
    assert.equal(authedBody.mode, "hmac");
    assert.equal(authedBody.authenticated, true);
    assert.equal(authedBody.user?.id, "u-1");
  });
});
