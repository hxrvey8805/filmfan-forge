import "./screening-room.css";
import { type ViewingPosition } from "../../supabase/functions/_shared/companion";
import { useState, useEffect, useRef, useContext } from "react";
import { GeekViewer } from "@/hooks/use-geek-outfit";
import { startingPosition, saveBookmark } from "@/lib/viewing-bookmark";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { MoreHorizontal, ArrowLeft, Armchair } from "lucide-react";
import { FocusRoom } from "./FocusRoom";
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

  // Only an explicit viewing edit moves the bookmark. The Focus clock is independent.
  function changePosition(next: ViewingPosition) {
    setPoint(next);
    saveBookmark(viewer, next);
  }
  const [maxRuntime, setMaxRuntime] = useState<number | null>(null);
  const position = title.type === "movie" || point.episodeNumber !== undefined ? point : null;

  // Fetch seasons for TV shows
  useEffect(() => {
    let active = true;
    const fetchSeasons = async () => {
      if (title.type !== 'tv') return;

      try {
        const { data, error } = await supabase.functions.invoke('search-content', {
          body: { tvId: title.id }
        });

        if (!active) return;
        if (error) throw error;
        setSeasons(data.seasons || []);
      } catch (error) {
        console.error('Error fetching seasons:', error);
      }
    };

    fetchSeasons();
    return () => { active = false; };
  }, [title.id, title.type]);

  // Fetch episodes when season changes
  useEffect(() => {
    let active = true;
    setEpisodes([]);
    const fetchEpisodes = async () => {
      if (title.type !== 'tv' || !selectedSeason) return;

      try {
        const { data, error } = await supabase.functions.invoke('search-content', {
          body: { tvId: title.id, season: parseInt(selectedSeason) }
        });

        if (!active) return;
        if (error) throw error;
        setEpisodes(data.episodes || []);
      } catch (error) {
        console.error('Error fetching episodes:', error);
      }
    };

    fetchEpisodes();
    return () => { active = false; };
  }, [title.id, title.type, selectedSeason]);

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
          const runtime = data.runtime || null;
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
          const runtime = data.runtime || null;
          setMaxRuntime(runtime);
        }
      } catch (error) {
        console.error('Error fetching runtime:', error);
      }
    };

    fetchRuntime();
    return () => { active = false; };
  }, [title.id, title.type, selectedSeason, selectedEpisode]);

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
            <p className="text-xs text-muted-foreground mt-1 truncate">{inRoom ? `Screening room · ${episodeLabel}` : "Your Focus room"}</p>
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
                    <label htmlFor="companion-season" className="text-xs text-muted-foreground">Season</label>
                    <Select value={selectedSeason} onValueChange={value => {
                      changePosition({ ...point, seasonNumber: Number(value), episodeNumber: undefined, seconds: 0 });
                    }}>
                      <SelectTrigger id="companion-season" className="bg-background/50 min-w-0 [&>span]:truncate">
                        <SelectValue placeholder="Select season" />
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
                    <label htmlFor="companion-episode" className="text-xs text-muted-foreground">Episode</label>
                    <Select value={selectedEpisode} onValueChange={value => {
                      changePosition({ ...point, episodeNumber: Number(value), seconds: 0 });
                    }}>
                      <SelectTrigger id="companion-episode" className="bg-background/50 min-w-0 [&>span]:truncate">
                        <SelectValue placeholder="Select episode" />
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

              <p className="text-sm text-muted-foreground">{maxRuntime ? `${maxRuntime} minutes · ${maxRuntime} XP for a completed Focus session` : 'No verified runtime yet. If unavailable, you can focus without XP.'}</p>
              <p className="text-xs text-muted-foreground">One reward per movie or episode every 24 hours. Your timer keeps running until you end it. Focus time does not verify video playback.</p>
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
