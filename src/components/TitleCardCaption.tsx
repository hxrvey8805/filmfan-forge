import { MoreHorizontal } from 'lucide-react';
import type { LibraryTitle } from '@/lib/home-lists';

type Props = {
  title: Pick<LibraryTitle, 'title' | 'type' | 'year' | 'releaseDate'>;
  titleAs?: 'p' | 'h3';
  onOptions?: (anchor: HTMLElement) => void;
  optionsLabel?: string;
  disabled?: boolean;
};

/** Shared caption layout for library posters and recommendation posters. */
export function TitleCardCaption({ title, titleAs: Title = 'p', onOptions, optionsLabel, disabled }: Props) {
  const upcoming = title.releaseDate && title.releaseDate > new Date().toISOString().slice(0,10);
  return <div className="flex items-start gap-1 mt-2">
    <div className="min-w-0 flex-1 pt-1">
      <Title className="title-card-title text-sm font-medium leading-snug line-clamp-2">{title.title}</Title>
      <p className="title-card-meta text-xs text-muted-foreground mt-1">{upcoming ? 'Coming soon · ' : title.year ? `${title.year} · ` : ''}{title.type === 'tv' ? 'Series' : 'Movie'}</p>
    </div>
    {onOptions && <button type="button" aria-label={optionsLabel ?? `Options for ${title.title}`} aria-haspopup="dialog" disabled={disabled}
      onClick={event => onOptions(event.currentTarget)}
      className="-mr-2 -mt-1 flex justify-center items-center text-muted-foreground rounded-full hover:bg-white/5 disabled:opacity-50">
      <MoreHorizontal className="w-4 h-4" aria-hidden="true" />
    </button>}
  </div>;
}
