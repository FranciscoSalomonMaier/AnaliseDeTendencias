import { executionSummary } from './execution-control/execution-policy';
import { diagnosticMode } from './diagnostic/diagnostic-policy';
import { DiagnosticModule } from './diagnostic/diagnostic.module';
import { ShortModule } from './short-creation/short.module';
import { VideoRemixModule } from './video-remix/video-remix.module';
import { ContentProjectModule } from './content-projects/content-project.module';
import { ContentAssetsModule } from './content-assets/content-assets.module';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { YoutubeModule } from './sources/youtube/youtube.module';
import { RedditModule } from './sources/reddit/reddit.module';
import { TrendsModule } from 'trends/trends.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: (env) => {
        diagnosticMode(env);
        executionSummary(env);
        return env;
      },
    }),
    DiagnosticModule,
    YoutubeModule,
    RedditModule,
    TrendsModule,
    ContentProjectModule,
    ContentAssetsModule,
    VideoRemixModule,
    ShortModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
