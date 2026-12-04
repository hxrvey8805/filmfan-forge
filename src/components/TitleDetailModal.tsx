import "./screening-room.css";
import { type ViewingPosition } from "../../supabase/functions/_shared/companion";
import { useState, useEffect, useRef, useContext } from "react";
import { GeekViewer } from "@/hooks/use-geek-outfit";
import { startingPosition, saveBookmark } from "@/lib/viewing-bookmark";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { MoreHorizontal, ArrowLeft, Armchair, Clock3, Zap } from "lucide-react";
import { FocusRoom } from "./FocusRoom";
import { FocusRewardInfo } from "./FocusRewardInfo";
import { GeekWardrobe } from "./GeekWardrobe";
import { PosterArtwork } from "./PosterArtwork";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";

interface Title {
  id: number;
  title: string;
  type: "movie" | "tv";
  posterPath: string;
  year?: number;
  progress?: number;
}

interface TitleDetailModalProps {
  title: Title;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAddToFavourites?: (title: Title) => void;
  onAddToWatchList?: (title: Title) => void;
  onAddToCurrentlyWatching?: (title: Title) => void;
  onAddToWatched?: (title: Title) => void;
  onMoveToCurrentlyWatching?: (title: Title) => void;
  onMoveToWatched?: (title: Title) => void;
  sourceList?: "favourite" | "watchlist" | "watching" | "watched";
}

const TitleDetailModalContent = ({ title, viewer, open, onOpenChange, onAddToFavourites, onAddToWatchList, onMoveToCurrentlyWatching, onMoveToWatched, sourceList }: TitleDetailModalProps & { viewer: string | null }) => {
  const panel = useRef<HTMLDivElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [inRoom, setInRoom] = useState(false);
  const roomToggle = useRef<HTMLButtonElement>(null);
  function enterRoom() {
    setInRoom(true);
    backButton.current?.focus();
  }
  function leaveRoom() {
    setInRoom(false);
    requestAnimationFrame(() => roomToggle.current?.focus());
  }
  // iOS can shrink only the visual viewport while the software keyboard is open.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport || !inRoom) return;
    const el = panel.current;
    const resize = () => {
      el?.style.setProperty("--room-viewport-height", `${viewport.height}px`);
      el?.style.setProperty("--room-viewport-top", `${viewport.offsetTop}px`);
    };
    resize();
    viewport.addEventListener("resize", resize);
    viewport.addEventListener("scroll", resize);
    return () => {
      viewport.removeEventListener("resize", resize);
      viewport.removeEventListener("scroll", resize);
      el?.style.removeProperty("--room-viewport-height");
      el?.style.removeProperty("--room-viewport-top");
    };
  }, [inRoom]);
  
  const [point, setPoint] = useState(() => startingPosition(viewer, title));
  const selectedSeason = String(point.seasonNumber ?? "");
  const selectedEpisode = String(point.episodeNumber ?? "");
  const [seasons, setSeasons] = useState<{ seasonNumber: number; name: string; episodeCount: number }[]>([]);
  const [episodes, setEpisodes] = useState<{ episodeNumber: number; name: string; runtime: number }[]>([]);
  const [catalogueAttempt, setCatalogueAttempt] = useState(0);
  const [seasonState, setSeasonState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [episodeState, setEpisodeState] = useState<'loading' | 'ready' | 'error'>('loading');
  const catalogueError = seasonState === 'error' || episodeState === 'error';

  // Only an explicit viewing edit moves the bookmark. The Focus clock is independent.
  function changePosition(next: ViewingPosition) {
    setPoint(next);
    saveBookmark(viewer, next);
  }
  const [maxRuntime, setMaxRuntime] = useState<number | null>(null);
  const position = title.type === "movie" || point.episodeNumber !== undefined ? point : null;

  // Fetch seasons for TV shows
  useEffect(() => {
    if (title.type !== 'tv') return;
    let active = true;
    setSeasons([]);
    setSeasonState('loading');
    const timeout = window.setTimeout(() => {
      if (active) { active = false; setSeasonState('error'); }
    }, 15000);
    const fetchSeasons = async () => {
      if (title.type !== 'tv') return;

      try {
        const { data, error } = await supabase.functions.invoke('search-content', {
          body: { tvId: title.id }
        });

        if (!active) return;
        if (error) throw error;
        if (!Array.isArray(data?.seasons) || !data.seasons.length ||
          !data.seasons.every((item: { seasonNumber: number }) => Number.isInteger(item?.seasonNumber) && item.seasonNumber >= 0)) throw new Error('Missing seasons');
        setSeasons(data.seasons);
        setSeasonState('ready');
      } catch (error) {
        if (active) setSeasonState('error');
      } finally {
        window.clearTimeout(timeout);
      }
    };

    fetchSeasons();
    return () => { active = false; window.clearTimeout(timeout); };
  }, [title.id, title.type, catalogueAttempt]);

  // Fetch episodes when season changes
  useEffect(() => {
    let active = true;
    setEpisodes([]);
    setEpisodeState('loading');
    if (title.type !== 'tv' || !selectedSeason) return;
    const timeout = window.setTimeout(() => {
      if (active) { active = false; setEpisodeState('error'); }
    }, 15000);
    const fetchEpisodes = async () => {
      if (title.type !== 'tv' || !selectedSeason) return;

      try {
        const { data, error } = await supabase.functions.invoke('search-content', {
          body: { tvId: title.id, season: parseInt(selectedSeason) }
        });

        if (!active) return;
        if (error) throw error;
        if (!Array.isArray(data?.episodes) || !data.episodes.length ||
          !data.episodes.every((item: { episodeNumber: number }) => Number.isInteger(item?.episodeNumber) && item.episodeNumber > 0)) throw new Error('Missing episodes');
        setEpisodes(data.episodes);
        setEpisodeState('ready');
      } catch (error) {
        if (active) setEpisodeState('error');
      } finally {
        window.clearTimeout(timeout);
      }
    };

    fetchEpisodes();
    return () => { active = false; window.clearTimeout(timeout); };
  }, [title.id, title.type, selectedSeason, catalogueAttempt]);

  // Fetch runtime
  useEffect(() => {
    let active = true;
    setMaxRuntime(null);
    const fetchRuntime = async () => {
      try {
        if (title.type === 'movie') {
          const { data, error } = await supabase.functions.invoke('search-content', {
            body: { movieId: title.id }
          });

          if (!active) return;
          if (error) throw error;
          const runtime = data?.runtime || null;
          setMaxRuntime(runtime);
        } else if (selectedSeason && selectedEpisode) {
          const { data, error } = await supabase.functions.invoke('search-content', {
            body: { 
              tvId: title.id, 
              season: parseInt(selectedSeason),
              episodeNumber: parseInt(selectedEpisode)
            }
          });

          if (!active) return;
          if (error) throw error;
          const runtime = data?.runtime || null;
          setMaxRuntime(runtime);
        }
      } catch (error) {
        console.error('Error fetching runtime:', error);
      }
    };

    fetchRuntime();
    return () => { active = false; };
  }, [title.id, title.type, selectedSeason, selectedEpisode, catalogueAttempt]);

  const episodeLabel = title.type === "tv" ? `S${selectedSeason} · E${selectedEpisode}` : "Movie";
  const listAction = sourceList === "watching" && onMoveToWatched
    ? { label: "Mark as watched", run: () => { onMoveToWatched(title); onOpenChange(false); } }
    : sourceList === "watchlist" && onMoveToCurrentlyWatching
    ? { label: "Start watching", run: () => { onMoveToCurrentlyWatching(title); onOpenChange(false); } }
    : sourceList === "watched" && onAddToFavourites
    ? { label: "Add to favourites", run: () => onAddToFavourites(title) }
    : !sourceList && onAddToWatchList ? { label: "Add to watch list", run: () => onAddToWatchList(title) } : null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent ref={panel} hideClose className="title-companion p-0 gap-0 flex flex-col overflow-hidden"
        onEscapeKeyDown={event => {
          if (!inRoom) return;
          event.preventDefault();
          leaveRoom();
        }}
        onOpenAutoFocus={event => {
          event.preventDefault();
          opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          backButton.current?.focus();
        }}
        onCloseAutoFocus={event => {
          if (opener.current?.isConnected) {
            event.preventDefault();
            opener.current.focus({ preventScroll: true });
          }
        }}>
        <div className="companion-topbar shrink-0 border-b border-white/10 px-3 flex items-center gap-2 bg-background/95">
          <button ref={backButton} onClick={inRoom ? leaveRoom : () => onOpenChange(false)} aria-label={inRoom ? "Back to viewing setup" : "Back to your titles"} className="flex items-center justify-center rounded-full hover:bg-white/5"><ArrowLeft className="w-5 h-5" /></button>
          <div className="w-8 h-11 shrink-0 rounded overflow-hidden"><PosterArtwork src={title.posterPath} type={title.type} /></div>
          <div className="min-w-0 flex-1 pl-1">
            <DialogTitle className="text-sm truncate">{title.title}</DialogTitle>
            <DialogDescription className="sr-only">Choose your episode and enjoy a Focus session with your Geek.</DialogDescription>
            <p className="text-sm text-muted-foreground mt-1 truncate">{inRoom ? `Screening room · ${episodeLabel}` : "Your Focus room"}</p>
          </div>
          {listAction && <DropdownMenu><DropdownMenuTrigger asChild>
            <button aria-label="Title options" className="grid place-items-center rounded-full text-muted-foreground hover:bg-white/5"><MoreHorizontal size={20} /></button>
          </DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem className="min-h-11" onSelect={listAction.run}>{listAction.label}</DropdownMenuItem></DropdownMenuContent></DropdownMenu>}
        </div>
        <FocusRoom key={`${selectedSeason}:${selectedEpisode}`} title={title.title} active={inRoom}
          episodeLabel={episodeLabel} validPosition={Boolean(position)} runtimeMinutes={maxRuntime}
          target={{mediaType:title.type,titleId:title.id,season:Number(selectedSeason)||0,episode:Number(selectedEpisode)||0}}
          setup={(options, preparing) => <div className="screening-setup companion-scroll">
          <Card className="room-entry">
            <GeekWardrobe compact />
            <div className="room-entry-fields">
              {/* Season & Episode for TV */}
              {title.type === "tv" && (
                <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <label htmlFor="companion-season" className="text-sm text-muted-foreground">Season</label>
                    <Select value={selectedSeason} disabled={seasonState !== 'ready'} onValueChange={value => {
                      changePosition({ ...point, seasonNumber: Number(value), episodeNumber: undefined, seconds: 0 });
                    }}>
                      <SelectTrigger id="companion-season" className="bg-background/50 min-w-0 [&>span]:truncate">
                        <SelectValue placeholder="Select season">{selectedSeason ? seasons.find(item => String(item.seasonNumber) === selectedSeason)?.name || `Season ${selectedSeason}` : undefined}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {seasons.map((season) => (
                          <SelectItem key={season.seasonNumber} value={season.seasonNumber.toString()}>
                            {season.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <label htmlFor="companion-episode" className="text-sm text-muted-foreground">Episode</label>
                    <Select value={selectedEpisode} disabled={!selectedSeason || episodeState !== 'ready'} onValueChange={value => {
                      changePosition({ ...point, episodeNumber: Number(value), seconds: 0 });
                    }}>
                      <SelectTrigger id="companion-episode" className="bg-background/50 min-w-0 [&>span]:truncate">
                        <SelectValue placeholder="Select episode">{selectedEpisode ? `Episode ${selectedEpisode}` : undefined}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {episodes.map((episode) => (
                          <SelectItem key={episode.episodeNumber} value={episode.episodeNumber.toString()}>
                            Episode {episode.episodeNumber}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              )}
              {title.type === 'tv' && (catalogueError
                ? <div role="status" className="text-sm text-muted-foreground"><p>Episode choices couldn’t load. Your selection is unchanged.</p><Button variant="outline" onClick={() => setCatalogueAttempt(value => value + 1)}>Retry</Button></div>
                : (seasonState === 'loading' || (selectedSeason && episodeState === 'loading')) && <p role="status" className="text-sm text-muted-foreground">Loading episode choices…</p>)}

              <div className="room-entry-reward">
                <span className="room-entry-runtime"><Clock3 size={16} aria-hidden="true" />{maxRuntime ? `${maxRuntime} min` : 'Runtime unavailable'}</span>
                {maxRuntime && <span className="room-entry-xp"><Zap size={15} aria-hidden="true" />{maxRuntime} XP</span>}
                <FocusRewardInfo />
              </div>
              {options}
              <Button ref={roomToggle} disabled={!position || preparing} onClick={enterRoom} className="room-enter">
                <Armchair size={18} /> Enter room
              </Button>
            </div>
          </Card>
        </div>} />
      </DialogContent>
    </Dialog>
  );
};

// Resolve the bookmark before rendering history for this account and title.
export default function TitleDetailModal(props: TitleDetailModalProps) {
  const viewer = useContext(GeekViewer);
  return <TitleDetailModalContent key={`${viewer}:${props.title.type}:${props.title.id}`} viewer={viewer} {...props} />;
}
