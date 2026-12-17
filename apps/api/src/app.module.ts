import { Controller, Get, Module } from '@nestjs/common';
import { AuthGuard } from './auth';
import { BelegeController } from './belege.controller';
import { BriefbogenController } from './briefbogen.controller';
import { BereichGuard, MenueController } from './bereich';
import { BudgetController } from './budget.controller';
import { DbService } from './db.service';
import { ExportController } from './export.controller';
import { ExternController } from './extern.controller';
import { FirmenController } from './firmen.controller';
import { PortalController, PortalGuard, PortalOeffentlichController } from './portal.controller';
import { PortalSeiteController } from './portal-seite';
import { MarketingController } from './marketing.controller';
import { AktivitaetDateienController } from './aktivitaet-dateien.controller';
import { VerkaeufeController } from './verkaeufe.controller';
import { AnfragenController } from './anfragen.controller';
import { ProjekteController } from './projekte.controller';
import { ApiSchluesselGuard, SchnittstelleController, SchnittstelleDokuController } from './schnittstelle.controller';
import { StammController } from './stamm.controller';
import { StudioController } from './studio.controller';
import { TagebuchController } from './tagebuch.controller';
import { WebsiteController, WebsiteOeffentlichController } from './website.controller';
import { MarkenController } from './marken.controller';
import { ZusammenarbeitController } from './zusammenarbeit.controller';
import { BuchungOeffentlichController, BuchungSeiteController, MeineBuchungController } from './terminbuchung.controller';

@Controller('api')
class GesundheitController {
  @Get('gesundheit')
  ok() {
    return { ok: true };
  }
}

@Module({
  controllers: [BriefbogenController, GesundheitController, StammController, FirmenController, TagebuchController, ProjekteController, AktivitaetDateienController, AnfragenController, VerkaeufeController, MarketingController, BelegeController,
    BudgetController, StudioController, MenueController, ExportController, SchnittstelleDokuController, SchnittstelleController, ExternController, PortalOeffentlichController, PortalController, PortalSeiteController,
    WebsiteOeffentlichController, WebsiteController, MarkenController, ZusammenarbeitController,
    BuchungOeffentlichController, BuchungSeiteController, MeineBuchungController],
  providers: [DbService, AuthGuard, BereichGuard, ApiSchluesselGuard, PortalGuard],
})
export class AppModule {}
