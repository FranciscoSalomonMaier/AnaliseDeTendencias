import { Module } from '@nestjs/common';
import { YoutubeService } from './youtube.service';
import { YoutubeController } from './youtube.controller';
import { YouTubeNormalizerService } from './youtube-normalizer/youtube-normalizer.service';

import { DatabaseModule } from '../../database/database.module';
import { YoutubeMetricsRepository } from './youtube-metrics.repository';
import { YoutubeCollector } from './youtube-collector';

@Module({
  imports: [DatabaseModule],
  providers: [
    YoutubeService,
    YouTubeNormalizerService,
    YoutubeMetricsRepository,
    YoutubeCollector,
  ],
  controllers: [YoutubeController],
  exports: [YoutubeService, YouTubeNormalizerService, YoutubeMetricsRepository],
})
export class YoutubeModule {}
