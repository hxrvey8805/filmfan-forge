import { LibraryRecommendations } from '@/components/LibraryRecommendations';
import { livePreviewRecommendations } from './live-recommendations';
import type { ComponentProps } from 'react';
export function PickedForYouPreview(props:Omit<ComponentProps<typeof LibraryRecommendations>,'fetchTitles'>) {
  return <LibraryRecommendations {...props} fetchTitles={livePreviewRecommendations} storagePrefix="cinegeek.preview.picked-dismissed"/>;
}
