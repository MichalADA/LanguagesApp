import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { JwtService } from "@nestjs/jwt";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";

/** Course progress on real Postgres: retries, isolation, merging local progress, lesson resume. */
describe("Curriculum progress (Postgres e2e)", () => {
  let app: INestApplication;
  let db: PrismaService;
  let users: { id: string; token: string }[] = [];
  let alice: string, bob: string;

  const call = (
    method: "get" | "post" | "put",
    path: string,
    token: string,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())
      [method](`/me/curriculum${path}`)
      .set("Authorization", `Bearer ${token}`);
    return body ? req.send(body) : req;
  };
  const complete = (
    lessonId: string,
    body: Record<string, unknown> = {},
    token = alice,
  ) =>
    call("post", `/lessons/${lessonId}/complete`, token, {
      course: "pl-hr",
      eventId: randomUUID(),
      ...body,
    });
  const merge = (lessonIds: unknown[], token = alice) =>
    call("post", "/merge", token, { course: "pl-hr", lessonIds });
  const progress = async (token = alice) =>
    (await call("get", "?course=pl-hr", token).expect(200)).body.lessons;
  const save = (
    lessonId: string,
    savedAt: number,
    state: object | null,
    token = alice,
  ) =>
    call("put", `/lessons/${lessonId}/session`, token, {
      course: "pl-hr",
      savedAt,
      state,
    });
  const session = async (lessonId: string, token = alice) =>
    (
      await call(
        "get",
        `/lessons/${lessonId}/session?course=pl-hr`,
        token,
      ).expect(200)
    ).body.session;
  const state = (stepId: string) => ({
    signature: "12-abc",
    stepId,
    results: { c1: { correct: 1, total: 2, fixed: 1 } },
  });

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    // Same options as src/main.ts.
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();
    db = app.get(PrismaService);
  });
  beforeEach(async () => {
    users = await Promise.all(
      ["alice", "bob"].map(async (name) => {
        const user = await db.user.create({
          data: {
            email: `curriculum-${name}-${randomUUID()}@example.com`,
            passwordHash: "unused",
            displayName: name,
          },
        });
        const token = app
          .get(JwtService)
          .sign(
            { sub: user.id, email: user.email },
            { secret: process.env.JWT_SECRET },
          );
        return { id: user.id, token };
      }),
    );
    [alice, bob] = users.map((u) => u.token);
  });
  afterEach(async () => {
    await db.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
  });
  afterAll(async () => {
    if (app) await app.close();
  });

  it("records attempts and the best score; a retried eventId changes nothing", async () => {
    expect(await progress()).toEqual([]);
    const eventId = randomUUID();
    const first = await complete("a1-01-01", { eventId, score: 75 }).expect(201);
    expect(first.body).toMatchObject({
      duplicate: false,
      firstCompletion: true,
      lesson: { lessonId: "a1-01-01", bestScore: 75, attempts: 1 },
    });
    const second = await complete("a1-01-01", { score: 90 }).expect(201);
    expect(second.body).toMatchObject({
      firstCompletion: false,
      lesson: { bestScore: 90, attempts: 2 },
    });
    // A late retry of the FIRST event, after another attempt was recorded.
    const retry = await complete("a1-01-01", { eventId, score: 100 }).expect(201);
    expect(retry.body).toMatchObject({
      duplicate: true,
      lesson: { bestScore: 90, attempts: 2 },
    });
    await complete("a1-01-01", { score: 70 }).expect(201);
    await complete("a1-01-01").expect(201);
    expect(await progress()).toEqual([
      {
        lessonId: "a1-01-01",
        firstCompletedAt: first.body.lesson.firstCompletedAt,
        bestScore: 90,
        attempts: 4,
      },
    ]);
  });

  it("counts concurrent duplicates of one event once", async () => {
    const eventId = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        complete("a1-01-02", { eventId, score: 80 }).expect(201),
      ),
    );
    expect(results.filter((r) => !r.body.duplicate)).toHaveLength(1);
    expect(await progress()).toMatchObject([{ attempts: 1, bestScore: 80 }]);
  });

  it("isolates users, also when they share an eventId", async () => {
    const eventId = randomUUID();
    await complete("a1-01-01", { eventId, score: 80 }).expect(201);
    await merge(["a1-01-02"]).expect(200);
    await save("a1-01-03", 1000, state("s2")).expect(200);
    expect(await progress(bob)).toEqual([]);
    expect(await session("a1-01-03", bob)).toBeNull();
    expect(
      (await complete("a1-01-01", { eventId, score: 60 }, bob).expect(201)).body,
    ).toMatchObject({ duplicate: false, lesson: { bestScore: 60 } });
    await save("a1-01-03", 2000, state("s9"), bob).expect(200);
    expect(await progress()).toHaveLength(2);
    expect((await session("a1-01-03")).state.stepId).toBe("s2");
    await request(app.getHttpServer())
      .get("/me/curriculum?course=pl-hr")
      .expect(401);
  });

  it("merges local progress: a union, existing rows untouched, no XP", async () => {
    await complete("a1-01-02", { score: 90 }).expect(201);
    const before = (await progress())[0];
    const local = ["a1-01-01", "a1-01-02", "a1-01-03", "a1-01-01"];
    const merged = await merge(local).expect(200);
    expect(merged.body.added).toBe(2);
    expect((await merge(local).expect(200)).body.added).toBe(0);
    // Another device with different local progress.
    await merge(["a1-01-04"]).expect(200);
    const after = await progress();
    expect(after.map((l: { lessonId: string }) => l.lessonId).sort()).toEqual([
      "a1-01-01",
      "a1-01-02",
      "a1-01-03",
      "a1-01-04",
    ]);
    expect(
      after.find((l: { lessonId: string }) => l.lessonId === "a1-01-02"),
    ).toEqual(before);
    expect(
      after.find((l: { lessonId: string }) => l.lessonId === "a1-01-01"),
    ).toMatchObject({ attempts: 0, bestScore: null });
    expect(await db.xpEvent.count({ where: { userId: users[0].id } })).toBe(0);
    // A real attempt after the merge fills in the score.
    expect(
      (await complete("a1-01-01", { score: 85 }).expect(201)).body.lesson,
    ).toMatchObject({ attempts: 1, bestScore: 85 });
  });

  it("keeps the newest lesson state; an older write cannot replace or revive it", async () => {
    const at = Date.now() - 60_000;
    expect(await session("a1-01-05")).toBeNull();
    expect(
      (await save("a1-01-05", at, state("s5")).expect(200)).body.applied,
    ).toBe(true);
    const older = await save("a1-01-05", at - 1, state("s2")).expect(200);
    expect(older.body).toMatchObject({
      applied: false,
      session: { savedAt: at, state: { stepId: "s5" } },
    });
    // Retry of the same write.
    expect(
      (await save("a1-01-05", at, state("s5")).expect(200)).body.applied,
    ).toBe(true);
    expect(await session("a1-01-05")).toEqual({
      savedAt: at,
      state: state("s5"),
    });
    // Finished on one device: a late write from another one does not bring it back.
    await save("a1-01-05", at + 10, null).expect(200);
    expect(
      (await save("a1-01-05", at + 5, state("s9")).expect(200)).body.applied,
    ).toBe(false);
    expect(await session("a1-01-05")).toEqual({ savedAt: at + 10, state: null });
    // A clock running ahead is clamped, so it does not block other devices.
    await save("a1-01-05", Date.now() + 3_600_000, state("s1")).expect(200);
    expect((await session("a1-01-05")).savedAt).toBeLessThanOrEqual(Date.now());
  });

  it("rejects invalid input", async () => {
    await complete("a1-01-01", { score: 101 }).expect(400);
    await complete("a1-01-01", { eventId: "" }).expect(400);
    await complete("a1-01-01", { extra: 1 }).expect(400);
    await complete("bad%20id").expect(400);
    await complete("a1-01-01", { course: "nope" }).expect(404);
    await merge([]).expect(400);
    await merge(["bad id"]).expect(400);
    await save("a1-01-01", 1, {
      ...state("s"),
      results: { c1: { correct: "x", total: 1 } },
    }).expect(400);
    await call("get", "", alice).expect(400);
    await call("get", "?course=nope", alice).expect(404);
    expect(await progress()).toEqual([]);
  });
});
