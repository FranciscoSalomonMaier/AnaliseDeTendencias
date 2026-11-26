import { diagnosticMode } from './diagnostic/diagnostic-policy';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { corsConfig } from './config/cors.config';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  if (diagnosticMode()) {
    Logger.warn(
      'API_DIAGNOSTIC_MODE ativo: somente leitura; tarefas automáticas e serviços externos bloqueados.',
      'Diagnostic',
    );
  }
  app.enableShutdownHooks();
  app.enableCors(corsConfig);
  if (diagnosticMode()) await app.listen(process.env.PORT ?? 3000, '127.0.0.1');
  else await app.listen(process.env.PORT ?? 3000);
}
void bootstrap();
