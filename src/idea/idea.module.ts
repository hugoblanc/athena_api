import { Module } from '@nestjs/common';
import { PrismaService } from '../law-proposal/infrastructure/prisma.service';
import { IpRateLimitGuard } from '../analytics/ip-rate-limit.guard';
import { IdeaController } from './idea.controller';
import { IdeaService } from './idea.service';

@Module({
  controllers: [IdeaController],
  providers: [PrismaService, IdeaService, IpRateLimitGuard],
  exports: [IdeaService],
})
export class IdeaModule {}
