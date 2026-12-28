import { Module } from "@nestjs/common";
import { CurriculumController } from "./curriculum.controller";
import { CurriculumService } from "./curriculum.service";

@Module({
  providers: [CurriculumService],
  controllers: [CurriculumController],
})
export class CurriculumModule {}
