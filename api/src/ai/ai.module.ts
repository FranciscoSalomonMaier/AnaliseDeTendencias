import { Module } from '@nestjs/common';
import { AiAnalysisService } from './ai-analysis.service';
import { AiAnalysisCacheService } from './cache/ai-analysis-cache.service';
import { AiAnalysisFingerprintService } from './ai-analysis-fingerprint.service';
import { DatabaseModule } from '../database/database.module';
import { LlmProvider } from './llm.provider';
import { OpenAiLlmProvider } from './openai-llm.provider';

@Module({
  imports: [DatabaseModule],
  providers: [
    AiAnalysisService,
    AiAnalysisCacheService,
    AiAnalysisFingerprintService,
    { provide: LlmProvider, useClass: OpenAiLlmProvider },
  ],
  exports: [
    AiAnalysisService,
    AiAnalysisCacheService,
    AiAnalysisFingerprintService,
    LlmProvider,
    DatabaseModule,
  ],
})
export class AiModule {}
