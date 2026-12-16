import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { FehlerFilter } from './fehler';

export async function erstelleApp() {
  const app = await NestFactory.create(AppModule, { logger: ['error', 'warn'] });
  app.useGlobalFilters(new FehlerFilter());
  app.enableShutdownHooks();
  return app;
}

if (require.main === module) {
  erstelleApp().then(async (app) => {
    const port = Number(process.env.PORT ?? 3000);
    await app.listen(port);
    console.log(`Uplift CRM API läuft auf http://localhost:${port}/api`);
  });
}
