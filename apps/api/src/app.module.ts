import { Controller, Get, Module } from '@nestjs/common';
import { AuthGuard } from './auth';
import { BelegeController } from './belege.controller';
import { BudgetController } from './budget.controller';
import { DbService } from './db.service';
import { ExternController } from './extern.controller';
import { FirmenController } from './firmen.controller';
import { PortalController, PortalGuard, PortalOeffentlichController } from './portal.controller';
import { PortalSeiteController } from './portal-seite';
import { MarketingController } from './marketing.controller';
import { ProjekteController } from './projekte.controller';
import { SchnittstelleController, ApiSchluesselGuard } from './schnittstelle.controller';
import { StammController } from './stamm.controller';
import { StudioController } from './studio.controller';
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
    BudgetController, StudioController, SchnittstelleController, ExternController, PortalOeffentlichController, PortalController, PortalSeiteController],
  providers: [DbService, AuthGuard, ApiSchluesselGuard, PortalGuard],
})
export class AppModule {}
