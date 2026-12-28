import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";

/** Lesson ids come from the frontend content (same shape as XP source ids). */
export const LESSON_ID = /^[a-z0-9][a-z0-9:._-]{0,119}$/i;

export class CompleteLessonDto {
  @IsString() @MinLength(1) @MaxLength(64) course!: string;
  /** Idempotency key: a retried request is not counted twice. */
  @IsString() @MinLength(1) @MaxLength(100) eventId!: string;
  /** Lesson score in percent; absent for lessons without exercises. */
  @IsOptional() @IsInt() @Min(0) @Max(100) score?: number;
}

export class MergeLessonsDto {
  @IsString() @MinLength(1) @MaxLength(64) course!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @IsString({ each: true })
  @Matches(LESSON_ID, { each: true })
  lessonIds!: string[];
}

export class LessonStateDto {
  /** Fingerprint of the lesson structure at the time of saving. */
  @IsString() @MinLength(1) @MaxLength(64) signature!: string;
  @IsString() @MinLength(1) @MaxLength(120) stepId!: string;
  /** stepId → { correct, total, fixed? }; checked in the service. */
  @IsObject() results!: Record<string, unknown>;
}

export class SaveResumeDto {
  @IsString() @MinLength(1) @MaxLength(64) course!: string;
  /** Client time (ms) of the learner's last action in the lesson. */
  @IsInt() @Min(0) @Max(8.64e15) savedAt!: number;
  /** Absent / null = the lesson was finished or restarted. */
  @IsOptional()
  @ValidateNested()
  @Type(() => LessonStateDto)
  state?: LessonStateDto | null;
}
