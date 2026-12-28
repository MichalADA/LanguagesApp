import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { LessonCompletion, LessonResume, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import {
  CompleteLessonDto,
  LESSON_ID,
  LessonStateDto,
  MergeLessonsDto,
  SaveResumeDto,
} from "./curriculum.dto";

const MAX_RESULTS = 300;

/**
 * Course progress of an account: completed lessons and the unfinished lesson state.
 * Lesson content and grading are frontend data; the backend guarantees durability and
 * idempotent retries. XP is never granted here — only by /me/xp (once per lesson).
 */
@Injectable()
export class CurriculumService {
  constructor(private readonly prisma: PrismaService) {}

  private async courseId(key: string) {
    const course = await this.prisma.course.findFirst({
      where: { OR: [{ id: key }, { slug: key }] },
    });
    if (!course) throw new NotFoundException("Course not found");
    return course.id;
  }

  private checkLesson(lessonId: string) {
    if (!LESSON_ID.test(lessonId))
      throw new BadRequestException("Invalid lessonId");
  }

  private view(row: LessonCompletion) {
    return {
      lessonId: row.lessonId,
      firstCompletedAt: row.firstCompletedAt.toISOString(),
      bestScore: row.bestScore,
      attempts: row.attempts,
    };
  }

  private async list(userId: string, courseId: string) {
    const rows = await this.prisma.lessonCompletion.findMany({
      where: { userId, courseId },
      orderBy: [{ firstCompletedAt: "asc" }, { lessonId: "asc" }],
    });
    return { lessons: rows.map((row) => this.view(row)) };
  }

  async progress(userId: string, courseKey: string) {
    return this.list(userId, await this.courseId(courseKey));
  }

  /** Records a passed lesson. The same eventId twice (network retry) is a no-op. */
  async complete(userId: string, lessonId: string, dto: CompleteLessonDto) {
    this.checkLesson(lessonId);
    const courseId = await this.courseId(dto.course);
    return this.prisma.$transaction(async (tx) => {
      // Serializes completions of one user (two tabs, retries) — same pattern as XP and stories.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`curriculum:${userId}`}, 0))`;
      const where = {
        userId_courseId_lessonId: { userId, courseId, lessonId },
      };
      const { count } = await tx.lessonCompletionEvent.createMany({
        data: [{ userId, eventId: dto.eventId }],
        skipDuplicates: true,
      });
      const existing = await tx.lessonCompletion.findUnique({ where });
      if (!count)
        return {
          duplicate: true,
          firstCompletion: false,
          lesson: existing && this.view(existing),
        };
      const score = dto.score ?? null;
      const best = existing?.bestScore ?? null;
      const bestScore =
        score === null ? best : Math.max(score, best ?? score);
      const lesson = await tx.lessonCompletion.upsert({
        where,
        create: { userId, courseId, lessonId, bestScore, attempts: 1 },
        update: { bestScore, attempts: { increment: 1 } },
      });
      return {
        duplicate: false,
        firstCompletion: !existing,
        lesson: this.view(lesson),
      };
    });
  }

  /** Adds missing lessons only; existing rows (date, score, attempts) stay untouched. */
  async merge(userId: string, dto: MergeLessonsDto) {
    const courseId = await this.courseId(dto.course);
    const { count } = await this.prisma.lessonCompletion.createMany({
      data: [...new Set(dto.lessonIds)].map((lessonId) => ({
        userId,
        courseId,
        lessonId,
      })),
      skipDuplicates: true,
    });
    return { added: count, ...(await this.list(userId, courseId)) };
  }

  private session(row: LessonResume | null) {
    return row && { savedAt: row.savedAt.getTime(), state: row.state };
  }

  async resume(userId: string, courseKey: string, lessonId: string) {
    this.checkLesson(lessonId);
    const courseId = await this.courseId(courseKey);
    const row = await this.prisma.lessonResume.findUnique({
      where: { userId_courseId_lessonId: { userId, courseId, lessonId } },
    });
    return { session: this.session(row) };
  }

  async saveResume(userId: string, lessonId: string, dto: SaveResumeDto) {
    this.checkLesson(lessonId);
    const state = dto.state ? this.cleanState(dto.state) : Prisma.DbNull;
    const courseId = await this.courseId(dto.course);
    // A device clock running ahead must not block later writes from other devices.
    const savedAt = new Date(Math.min(dto.savedAt, Date.now()));
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`curriculum:${userId}`}, 0))`;
      const where = {
        userId_courseId_lessonId: { userId, courseId, lessonId },
      };
      const existing = await tx.lessonResume.findUnique({ where });
      // Equal time = a retry of the same write.
      if (existing && existing.savedAt > savedAt)
        return { applied: false, session: this.session(existing) };
      const row = await tx.lessonResume.upsert({
        where,
        create: { userId, courseId, lessonId, state, savedAt },
        update: { state, savedAt },
      });
      return { applied: true, session: this.session(row) };
    });
  }

  private cleanState(dto: LessonStateDto): Prisma.InputJsonObject {
    const entries = Object.entries(dto.results);
    const int = (n: unknown): n is number =>
      Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 1000;
    if (entries.length > MAX_RESULTS)
      throw new BadRequestException("Too many results");
    const results = entries.map(([stepId, value]) => {
      const { correct, total, fixed } = (value ?? {}) as Record<
        string,
        unknown
      >;
      if (
        stepId.length > 120 ||
        !int(correct) ||
        !int(total) ||
        (fixed !== undefined && !int(fixed))
      )
        throw new BadRequestException("Invalid results");
      return [
        stepId,
        { correct, total, ...(fixed === undefined ? {} : { fixed }) },
      ] as const;
    });
    return {
      signature: dto.signature,
      stepId: dto.stepId,
      results: Object.fromEntries(results),
    };
  }
}
