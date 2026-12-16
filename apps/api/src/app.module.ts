import { Controller, Get, Module } from '@nestjs/common';
import { AuthGuard } from './auth';
import { DbService } from './db.service';
import { FirmenController } from './firmen.controller';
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
  controllers: [GesundheitController, StammController, FirmenController, TagebuchController],
  providers: [DbService, AuthGuard],
})
export class AppModule {}
