import { ReviewsModule } from './reviews/reviews.module';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';

import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { LanguagesModule } from './languages/languages.module';
import { CoursesModule } from './courses/courses.module';
import { ProgressModule } from './progress/progress.module';
import { LearningModule } from './learning/learning.module';
import { FlashcardsModule } from './flashcards/flashcards.module';
import { StatisticsModule } from './statistics/statistics.module';
import { HealthModule } from './health/health.module';
import { StoriesModule } from './stories/stories.module';
import { CurriculumModule } from './curriculum/curriculum.module';
import { XpModule } from './xp/xp.module';
import { validateEnvironment } from './config/environment';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnvironment }),
    ThrottlerModule.forRoot([
      { name: 'default', ttl: 60_000, limit: 120 },
    ]),
    PrismaModule,
    AuthModule,
    UsersModule,
    LanguagesModule,
    CoursesModule,
    ProgressModule,
    LearningModule,
    FlashcardsModule,
    StatisticsModule,
    HealthModule,
    ReviewsModule,
    StoriesModule,
    XpModule,
    CurriculumModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
