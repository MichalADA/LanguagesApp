import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import {
  CurrentUser,
  CurrentUserPayload,
} from "../common/decorators/current-user.decorator";
import {
  CompleteLessonDto,
  MergeLessonsDto,
  SaveResumeDto,
} from "./curriculum.dto";
import { CurriculumService } from "./curriculum.service";

@ApiTags("curriculum")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("me/curriculum")
export class CurriculumController {
  constructor(private readonly curriculum: CurriculumService) {}

  @Get()
  progress(
    @CurrentUser() user: CurrentUserPayload,
    @Query("course") course?: string,
  ) {
    if (!course) throw new BadRequestException("Course is required");
    return this.curriculum.progress(user.sub, course);
  }

  /** Safe to retry with the same eventId. */
  @Post("lessons/:lessonId/complete")
  complete(
    @CurrentUser() user: CurrentUserPayload,
    @Param("lessonId") lessonId: string,
    @Body() dto: CompleteLessonDto,
  ) {
    return this.curriculum.complete(user.sub, lessonId, dto);
  }

  /** Union with lessons completed elsewhere (local progress, placement test). Naturally idempotent. */
  @Post("merge")
  @HttpCode(200)
  merge(@CurrentUser() user: CurrentUserPayload, @Body() dto: MergeLessonsDto) {
    return this.curriculum.merge(user.sub, dto);
  }

  @Get("lessons/:lessonId/session")
  resume(
    @CurrentUser() user: CurrentUserPayload,
    @Param("lessonId") lessonId: string,
    @Query("course") course?: string,
  ) {
    if (!course) throw new BadRequestException("Course is required");
    return this.curriculum.resume(user.sub, course, lessonId);
  }

  /** An older state never replaces a newer one: `applied` false + the stored session. */
  @Put("lessons/:lessonId/session")
  saveResume(
    @CurrentUser() user: CurrentUserPayload,
    @Param("lessonId") lessonId: string,
    @Body() dto: SaveResumeDto,
  ) {
    return this.curriculum.saveResume(user.sub, lessonId, dto);
  }
}
