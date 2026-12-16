import { Controller, Get, Module } from '@nestjs/common';
import { AuthGuard } from './auth';
import { BelegeController } from './belege.controller';
import { BudgetController } from './budget.controller';
import { DbService } from './db.service';
import { FirmenController } from './firmen.controller';
import { MarketingController } from './marketing.controller';
import { ProjekteController } from './projekte.controller';
import { StammController } from './stamm.controller';
import { TagebuchController } from './tagebuch.controller';

@Controller('api')
class GesundheitController {
  @Get('gesundheit')
  ok() {
    return { ok: true };
  }
}

@Module({
  controllers: [GesundheitController, StammController, FirmenController, TagebuchController, ProjekteController, MarketingController, BelegeController,
    BudgetController],
  providers: [DbService, AuthGuard],
})
export class AppModule {}
