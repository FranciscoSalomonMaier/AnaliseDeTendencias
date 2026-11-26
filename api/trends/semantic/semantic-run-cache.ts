import { TopicEntitiesService } from './topic-entities.service';
import type { YouTubeVideo } from '../../src/sources/youtube/interfaces/youtube-video.interface';
// Inputs are immutable for this run; these caches never survive collection updates.
export function entitiesForRun(
  source: TopicEntitiesService,
): TopicEntitiesService {
  const scoped = Object.create(source) as TopicEntitiesService;
  const extractions = new WeakMap<
    YouTubeVideo,
    ReturnType<TopicEntitiesService['extract']>
  >();
  const primaries = new WeakMap<
    YouTubeVideo,
    ReturnType<TopicEntitiesService['primary']>
  >();
  const keys = new Map<string, string>();
  scoped.extract = (video) => {
    if (!extractions.has(video))
      extractions.set(video, source.extract.call(scoped, video));
    return extractions.get(video)!;
  };
  scoped.primary = (video) => {
    if (!primaries.has(video))
      primaries.set(video, source.primary.call(scoped, video));
    return primaries.get(video)!;
  };
  scoped.key = (value) => {
    if (!keys.has(value)) keys.set(value, source.key.call(scoped, value));
    return keys.get(value)!;
  };
  return scoped;
}
