import { useProAccess } from "@/hooks/use-pro-access";
import { accountChanged, type ProAccess } from "@/lib/pro-access";
import { actorRoundDay, readActorRound, saveActorRound, type ActorRound, type RoundProgress } from '@/lib/actor-connect-round';
import { useState, useEffect, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { tierRpc } from '@/lib/tier-rpc';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { RotateCcw, Timer, ArrowRight, Loader2, Tv, Search } from 'lucide-react';
import { GlassesWithLenses } from "@/components/GlassesWithLenses";
import { ActorCastPicker, CastArt } from "@/components/ActorCastPicker";
import { orderedGameCast } from "@/lib/game-cast";
import type { GameCastMember as CastMember } from "../../supabase/functions/_shared/actor-cast";
import { ShufflePortrait } from "@/components/ShufflePortrait";
import { useToast } from '@/hooks/use-toast';
import { DailyReward } from '@/components/DailyReward';

interface Actor {
  id: number;
  name: string;
  profilePath: string;
}

interface Credit {
  id: number;
  title: string;
  type: string;
  year?: string;
  posterPath: string;
  character?: string;
}

type PathStep = {
  type: 'actor' | 'movie' | 'tv';
  id: number;
  name: string;
  image: string;
};

type GameState = 'loading' | 'unavailable' | 'ready' | 'playing' | 'checking' | 'won' | 'rejected' | 'exhausted';
type ViewMode = 'filmography' | 'cast';
type FilmographyFilter = 'movies' | 'tv';

const DailyPuzzle = () => {
  const access=useProAccess();
  return access ? <ActorConnectGame key={access.userId} access={access}/> : <div className="flex items-center justify-center min-h-[400px]"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;
};

const ActorConnectGame = ({access}:{access:ProAccess}) => {
  const pairRef = useRef<HTMLDivElement>(null);
  const [gameState, setGameState] = useState<GameState>('loading');
  const [startActor, setStartActor] = useState<Actor | null>(null);
  const [targetActor, setTargetActor] = useState<Actor | null>(null);
  const [currentActor, setCurrentActor] = useState<Actor | null>(null);
  const [filmography, setFilmography] = useState<Credit[]>([]);
  const [cast, setCast] = useState<CastMember[]>([]);
  const [path, setPath] = useState<PathStep[]>([]);
  const [viewMode, setViewMode] = useState<ViewMode>('filmography');
  const [filmographyFilter, setFilmographyFilter] = useState<FilmographyFilter>('movies');
  const [timeLeft, setTimeLeft] = useState<number>(120);
  const [gameStartTime, setGameStartTime] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [randomizeCount, setRandomizeCount] = useState<number>(0);
  const [isRandomizing, setIsRandomizing] = useState(false);
  const [filmographySearch, setFilmographySearch] = useState("");
  const [castError, setCastError] = useState(false);
  const loadId = useRef(0);
  const backCredit = useRef<string | null>(null);
  const { toast } = useToast();
  const savedRound=useRef<ActorRound|null>(null);
  const pairRequest=useRef(0);
  const pairBusy=useRef(false);
  const startBusy=useRef(false);
  const mounted=useRef(true);
  const gameId=useRef<string|null>(null);
  const [starting,setStarting]=useState(false);
  const [resumeError,setResumeError]=useState('');
  const [roundUnavailable,setRoundUnavailable]=useState(false);
  const [resultError,setResultError]=useState('');
  const [reward,setReward]=useState(0);
  const frozenPath=useRef<PathStep[]|null>(null);
  const expiry=useRef<number|null>(null);
  const actionBusy=useRef(false);
  const submitting=useRef(false);

  useEffect(() => {
    if (viewMode !== 'filmography' || !backCredit.current) return;
    document.querySelector<HTMLButtonElement>(`[data-game-credit="${backCredit.current}"]`)?.focus();
    backCredit.current = null;
  }, [viewMode]);

  useEffect(() => {
    mounted.current=true;
    const saved=readActorRound(access.userId,localStorage,Date.now(),access.plan!=='free');
    savedRound.current=saved;
    if(saved){
      setStartActor(saved.actors[0]);setTargetActor(saved.actors[1]);setRandomizeCount(saved.choicesUsed);
      gameId.current=saved.gameId;
    }
    if(access.plan==='free'&&(access.gamesRemaining===0||saved?.spent))setGameState('exhausted');
    else if(saved?.spent){setGameState('ready');void restoreProRound(saved);}
    else if(saved&&!saved.spent)setGameState('ready');
    else void loadRandomActors(true);
    return()=>{mounted.current=false;++pairRequest.current;pairBusy.current=false;startBusy.current=false;++loadId.current;};
  }, []);

  useEffect(()=>{
    if(gameState==='ready'&&access.plan==='free'&&access.gamesRemaining===0)setGameState('exhausted');
    // The access provider refreshes on foregrounding and each minute. A new
    // server-confirmed UTC day unlocks the picker without restarting the app.
    if(gameState==='exhausted'&&(access.plan!=='free'||access.gamesRemaining===1)&&
      (access.plan!=='free'||savedRound.current?.day!==actorRoundDay()))void loadRandomActors(true);
  },[access.plan,access.gamesRemaining,gameState]);

  // The display follows the server deadline, including time spent backgrounded.
  useEffect(()=>{
    if(gameState!=='playing'&&!(gameState==='ready'&&savedRound.current?.spent&&expiry.current))return;
    const tick=()=>{const seconds=Math.max(0,Math.ceil(((expiry.current??Date.now())-Date.now())/1000));setTimeLeft(seconds);
      if(seconds===0&&!startBusy.current){resetGame(true);accountChanged();toast({title:"Time’s up",description:"This round has ended."});}};
    const timer=window.setInterval(tick,500);tick();return()=>clearInterval(timer);
  },[gameState,starting]);

  // Persist the route as well as its pair. Restoring never creates a fresh game
  // ID or a fresh deadline; the existing start RPC returns the server's round.
  useEffect(()=>{
    if(!savedRound.current?.spent||!expiry.current||path.length===0||
      !['playing','checking','won','rejected'].includes(gameState))return;
    const progress:RoundProgress={expiresAt:new Date(expiry.current).toISOString(),path,view:viewMode,
      phase:gameState as RoundProgress['phase']};
    const next={...savedRound.current,progress};
    try{saveActorRound(access.userId,next);savedRound.current=next;}
    catch{setResumeError('Your progress could not be saved on this device.');}
  },[gameState,path,viewMode,access.userId]);

  const restoreProRound = async (saved:ActorRound) => {
    if(!saved.gameId)return;
    const request=++pairRequest.current;
    startBusy.current=true;setStarting(true);setResumeError('');
    try{
      const {data,error}=await tierRpc('start_cinegeek_game',{p_game:saved.gameId,p_start:saved.actors[0].id,p_target:saved.actors[1].id});
      if(error)throw new Error('Couldn’t resume your round. Try again.');
      if(!mounted.current||request!==pairRequest.current)return;
      const game=data as {status:string;expires_at:string};
      const deadline=Date.parse(game?.expires_at);
      if(!Number.isFinite(deadline)||!['playing','verifying','won','lost'].includes(game?.status))throw new Error('Couldn’t resume your round. Try again.');
      expiry.current=deadline;
      setTimeLeft(Math.max(0,Math.ceil((deadline-Date.now())/1000)));
      if(game.status==='won'||deadline<=Date.now()){
        startBusy.current=false;setStarting(false);setGameState('loading');
        void loadRandomActors(true,true);accountChanged();return;
      }
      setRoundUnavailable(game.status!=='playing');
      if(game.status==='verifying'&&saved.progress?.phase==='checking'){
        frozenPath.current=saved.progress.path;setPath(saved.progress.path);setGameState('checking');
        setResultError('Your connection is saved. Continue checking the result.');
      }else{
        setGameState('ready');
        if(game.status!=='playing')setResumeError('This round has ended. Fresh choices unlock when its timer finishes.');
      }
    }catch(error){if(mounted.current&&request===pairRequest.current)setResumeError(error instanceof Error?error.message:'Couldn’t resume your round. Try again.');}
    finally{if(mounted.current&&request===pairRequest.current){startBusy.current=false;setStarting(false);}}
  };

  const loadRandomActors = async (newRound=false,completed=false) => {
    const previous=access.plan!=='free'||savedRound.current?.day===actorRoundDay()?savedRound.current:null;
    if(access.plan==='free'&&(access.gamesRemaining===0||previous?.spent)){setGameState('exhausted');return;}
    if(previous?.spent&&!completed){void restoreProRound(previous);return;}
    const count=newRound||previous?.spent?0:previous?.choicesUsed??0;
    if(count>=3||pairBusy.current||startBusy.current)return;
    const request=++pairRequest.current;
    pairBusy.current=true;
    setIsRandomizing(true);
    try {
      const { data, error } = await supabase.functions.invoke('actor-connect', {
        body: { action: 'getRandomActors' }
      });

      if (error || data?.actors?.length !== 2) throw error ?? new Error('No playable actor pair');
      
      if(!mounted.current||request!==pairRequest.current)return;
      const next:ActorRound={day:actorRoundDay(),choicesUsed:count+1,actors:[data.actors[0],data.actors[1]],gameId:null,spent:false};
      saveActorRound(access.userId,next);savedRound.current=next;
      gameId.current=null;expiry.current=null;setResumeError('');setRoundUnavailable(false);
      setStartActor(data.actors[0]);
      setTargetActor(data.actors[1]);
      setGameState('ready');
      setRandomizeCount(next.choicesUsed);
    } catch (error) {
      if(!mounted.current||request!==pairRequest.current)return;
      console.error('Error loading actors:', error);
      setGameState(!newRound&&!previous?.spent&&startActor&&targetActor?'ready':'unavailable');
      toast({
        title: "Error",
        description: "Failed to load actors. Please try again.",
        variant: "destructive"
      });
    }finally{if(mounted.current&&request===pairRequest.current){pairBusy.current=false;setIsRandomizing(false);}}
  };

  const shufflePair = () => {
    const pair = pairRef.current;
    if (pair) {
      const { top, bottom } = pair.getBoundingClientRect();
      const headerBottom = document.querySelector(".app-header")?.getBoundingClientRect().bottom ?? 0;
      const navTop = document.querySelector(".app-bottom-nav")?.getBoundingClientRect().top ?? window.innerHeight;
      if (top < headerBottom || bottom > navTop) {
        pair.scrollIntoView({ block: "start", behavior: "instant" });
      }
    }
    void loadRandomActors();
  };

  const startGame = async () => {
    if(!startActor||!targetActor||startBusy.current||pairBusy.current||gameState!=='ready')return;
    if(access.plan==='free'&&(access.gamesRemaining===0||savedRound.current?.spent)){setGameState('exhausted');return;}
    startBusy.current=true;
    setStarting(true);
    const id=gameId.current??crypto.randomUUID();gameId.current=id;
    try{
      const previous=savedRound.current;
      const pending:ActorRound={...previous,day:actorRoundDay(),choicesUsed:access.plan!=='free'||previous?.day===actorRoundDay()?randomizeCount:1,
        actors:[startActor,targetActor],gameId:id,spent:previous?.spent??false};
      saveActorRound(access.userId,pending);savedRound.current=pending;
      const {data,error}=await tierRpc('start_cinegeek_game',{p_game:id,p_start:startActor.id,p_target:targetActor.id});
      if(error){
        if(error.message.includes('free game is used')){if(mounted.current)setGameState('exhausted');accountChanged();return;}
        throw new Error(error.message);
      }
      const game=data as {expires_at:string;status:string};
      if(!Number.isFinite(Date.parse(game?.expires_at))||!['playing','verifying','won','lost'].includes(game?.status))throw new Error('Couldn’t confirm this round. Try again.');
      const spent={...pending,spent:true};saveActorRound(access.userId,spent);savedRound.current=spent;
      if(!mounted.current)return;
      if(game.status!=='playing'||Date.parse(game.expires_at)<=Date.now()){
        expiry.current=Date.parse(game.expires_at);
        if(game.status==='won'||expiry.current<=Date.now())resetGame(true,true);
        else{startBusy.current=false;await restoreProRound(spent);}
        accountChanged();return;
      }
      expiry.current=Date.parse(game.expires_at);setTimeLeft(Math.max(0,Math.ceil((expiry.current-Date.now())/1000)));
      setGameStartTime(Date.now());setResultError('');setReward(0);frozenPath.current=null;
      setGameState('playing');window.dispatchEvent(new CustomEvent('gameStateChange',{detail:'playing'}));accountChanged();
      const restored=pending.spent?pending.progress:undefined;
      const restoredPath=restored?.path??[{type:'actor' as const,id:startActor.id,name:startActor.name,image:startActor.profilePath}];
      const lastActor=[...restoredPath].reverse().find(step=>step.type==='actor')!;
      setCurrentActor({id:lastActor.id,name:lastActor.name,profilePath:lastActor.image});setPath(restoredPath);
      await loadFilmography(lastActor.id);
      if(!mounted.current)return;
      if(restoredPath.at(-1)?.type!=='actor'){
        const credit=restoredPath.at(-1)!;
        await loadCast(credit.id,credit.type,credit.name,credit.image,true);
      }
    }catch(e){if(mounted.current)toast({variant:'destructive',title:'Couldn’t start this game',description:e instanceof Error?e.message:'Try again to check this same round.'});}
    finally{startBusy.current=false;if(mounted.current)setStarting(false);}
  };

  const loadFilmography = async (actorId: number) => {
    const request = ++loadId.current;
    setFilmography([]);
    setIsLoading(true);
    setViewMode('filmography');
    setFilmographySearch("");
    try {
      const { data, error } = await supabase.functions.invoke('actor-connect', {
        body: { action: 'getActorFilmography', actorId, gameId:gameId.current }
      });

      if (request !== loadId.current) return;
      if (error || !Array.isArray(data?.credits)) throw error ?? new Error('Invalid credits');
      const credits: Credit[] = data.credits;
      setFilmography(credits);
      setFilmographyFilter(previous => {
        const movies = credits.some(credit => credit.type === 'movie');
        const tv = credits.some(credit => credit.type === 'tv');
        return movies && tv ? previous : tv ? 'tv' : 'movies';
      });
    } catch (error) {
      if (request !== loadId.current) return;
      console.error('Error loading filmography:', error);
      toast({
        title: "Error",
        description: "Failed to load filmography",
        variant: "destructive"
      });
    } finally {
      if (request === loadId.current) setIsLoading(false);
    }
  };

  const loadCast = async (contentId: number, type: string, title: string, posterPath: string,restoring=false) => {
    if(!restoring&&(actionBusy.current||isLoading||gameState!=='playing'))return;
    actionBusy.current=true;
    setIsLoading(true);
    setViewMode('cast');
    const request = ++loadId.current;
    setCastError(false);
    setCast([]);
    
    if(!restoring)setPath(prev => [...prev, {
      type: type as 'movie' | 'tv',
      id: contentId,
      name: title,
      image: posterPath
    }]);

    try {
      const action = type === 'movie' ? 'getMovieCast' : 'getTVCast';
      const idKey = type === 'movie' ? 'movieId' : 'tvId';
      
      const { data, error } = await supabase.functions.invoke('actor-connect', {
        body: { action, [idKey]: contentId, gameId:gameId.current }
      });

      if (request !== loadId.current) return;
      if (error || !Array.isArray(data?.cast)) throw error ?? new Error('Invalid cast');
      setCast(orderedGameCast(data.cast, type, data.castVersion));
    } catch (error) {
      if (request !== loadId.current) return;
      console.error('Error loading cast:', error);
      setCastError(true);
    } finally {
      actionBusy.current=false;
      if (request === loadId.current) setIsLoading(false);
    }
  };

  const backToCredits = () => {
    const title = path[path.length - 1];
    backCredit.current = `${title.type}-${title.id}`;
    setPath(previous => previous.slice(0, -1));
    setViewMode('filmography');
  };

  const submitWin=async()=>{
    if(!frozenPath.current||!gameId.current||submitting.current)return;
    submitting.current=true;
    setResultError('');setIsLoading(true);
    try{
      const {data,error}=await supabase.functions.invoke('game-result',{body:{gameId:gameId.current,path:frozenPath.current.map(({type,id})=>({type,id}))}});
      const failure=error?.context instanceof Response?await error.context.clone().json().catch(()=>null):data;
      if(failure?.code==='game_expired'){
        setResultError('This connection reached the server after the two-minute limit. No XP was awarded.');
        setGameState('rejected');accountChanged();window.dispatchEvent(new CustomEvent('gameStateChange',{detail:'rejected'}));return;
      }
      if(error||data?.error)throw new Error(data?.error??'Your result is saved. Retry verification shortly.');
      if(data?.won===false){
        setResultError('The cast records couldn’t confirm every link in this path. No XP was awarded.');
        setGameState('rejected');accountChanged();window.dispatchEvent(new CustomEvent('gameStateChange',{detail:'rejected'}));return;
      }
      if(data?.won!==true||!Number.isInteger(data.xp)||data.xp<0||data.xp>75)throw new Error('Your result hasn’t been confirmed yet. Please retry.');
      setReward(data.xp);setGameState('won');accountChanged();window.dispatchEvent(new CustomEvent('gameStateChange',{detail:'won'}));
      toast({variant:'success',title:`${data.xp} XP earned`,description:data.xp===0?'You have reached today’s XP cap.':'Connection verified!'});
    }catch(e){setResultError(e instanceof Error?e.message:'Please retry verification.');}
    finally{setIsLoading(false);submitting.current=false;}
  };
  const selectActor = async (actor: CastMember) => {
    if(gameState!=='playing'||isLoading||actionBusy.current)return;
    if(path.some(p=>p.type==='actor'&&p.id===actor.id)){toast({title:'Try a new connection',description:'An actor can only appear once in a path.'});return;}
    actionBusy.current=true;
    try{
    if(actor.id===targetActor?.id){
      const finished=[...path,{type:'actor' as const,id:actor.id,name:actor.name,image:actor.profilePath}];
      frozenPath.current=finished;setPath(finished);setGameState('checking');await submitWin();return;
    }

    // Add actor to path and load their filmography
    setPath(prev => [...prev, {
      type: 'actor',
      id: actor.id,
      name: actor.name,
      image: actor.profilePath
    }]);
    
    setCurrentActor({
      id: actor.id,
      name: actor.name,
      profilePath: actor.profilePath
    });
    
    await loadFilmography(actor.id);
    }finally{actionBusy.current=false;}
  };

  const resetGame = (newPair=false,serverCompleted=false) => {
    if(access.plan!=='free'&&gameState!=='won'&&!serverCompleted&&(expiry.current??Infinity)>Date.now()){
      setGameState('ready');window.dispatchEvent(new CustomEvent('gameStateChange',{detail:'ready'}));
      if(savedRound.current)void restoreProRound(savedRound.current);return;
    }
    startBusy.current=false;setStarting(false);
    if(gameId.current)void tierRpc('end_cinegeek_game',{p_game:gameId.current});
    gameId.current=null;frozenPath.current=null;setResultError('');
    const exhausted=access.plan==='free';
    setGameState(exhausted?'exhausted':'ready');
    // Dispatch game state change event
    window.dispatchEvent(new CustomEvent('gameStateChange', { detail: 'ready' }));
    
    setCurrentActor(null);
    setFilmography([]);
    setCast([]);
    setPath([]);
    setViewMode('filmography');
    setTimeLeft(120);
    setGameStartTime(null);
    if(!exhausted){
      if(newPair){setGameState('loading');void loadRandomActors(true,true);}
      else if(startActor&&targetActor){
        const next:ActorRound={day:actorRoundDay(),choicesUsed:1,actors:[startActor,targetActor],gameId:null,spent:false};
        saveActorRound(access.userId,next);savedRound.current=next;setRandomizeCount(1);expiry.current=null;setResumeError('');setRoundUnavailable(false);
      }
    }
  };

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  if (gameState === 'loading' && !startActor && !targetActor) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }
  if (gameState === 'unavailable') {
    return <Card className="p-6 space-y-4"><h1 className="text-xl font-semibold">Actor Connect</h1>
      <p>We couldn’t load a pair of actors for this round.</p>
      <Button disabled={isRandomizing} onClick={()=>void loadRandomActors()}>Try again</Button>
    </Card>;
  }
  if(gameState==='exhausted')return <div className="max-w-4xl mx-auto space-y-5 animate-fade-in pb-4">
    <header className="play-subhead"><p className="arcade-kicker"><i /> CineGeek Arcade</p><h1>Actor Connect</h1></header>
    <div className="play-panel space-y-3" role="status"><h2 className="play-section-title">Today’s game is played</h2>
      <p className="play-muted">Come back tomorrow for a new connection. Your free game resets at midnight UTC.</p>
    </div>
  </div>;

  // Strengthen filtering on client as well to ensure only movies/TV and exclude talk/news/etc.
  const TALK_TITLE_RE = /(Tonight|Talk|Late|Kimmel|Norton|Clarkson|Ellen|View|Awards|Wetten|Parkinson|Skavlan|Golden\s?Globes?|Oscars?|Graham Norton|Kelly Clarkson|Jimmy Kimmel|The Tonight Show|The View|Live!|Variety|Actors on Actors)/i;
  const BTS_TITLE_RE = /(Behind the Scenes|Making[- ]?of|Featurette|Interview|Press|Promo|Teaser|Clip|Bloopers|Outtakes|Red Carpet|Special)/i;
  
  // Deduplicate by ID and filter
  const seenIds = new Set<string>();
  const filteredFilmography = filmography.filter((c) => {
    const key = `${c.type}-${c.id}`;
    if (seenIds.has(key)) return false;
    seenIds.add(key);
    return (c.type === 'movie' || c.type === 'tv') && !TALK_TITLE_RE.test(c.title) && !BTS_TITLE_RE.test(c.title) && !/\bself\b|himself|herself/i.test(c.character || '');
  });

  // Split into movies and TV shows
  const searchLower = filmographySearch.toLowerCase();
  const movies = filteredFilmography.filter((c) => c.type === 'movie' && (!filmographySearch || c.title.toLowerCase().includes(searchLower)));
  const tvShows = filteredFilmography.filter((c) => c.type === 'tv' && (!filmographySearch || c.title.toLowerCase().includes(searchLower)));

  return (
    <div className="max-w-4xl mx-auto space-y-5 animate-fade-in pb-4">
      <header className="play-subhead"><p className="arcade-kicker"><i /> CineGeek Arcade</p>
        <h1>Actor Connect</h1>
        {gameState === 'ready' && <p className="play-muted">Pick a credit, then a cast member. Reach the target in two minutes to earn up to 75 XP.</p>}
      </header>

      {gameState !== 'playing' && startActor && targetActor && <>
        {gameState === 'won' && <div role="status" className="play-panel"><strong>Connection complete!</strong><p className="play-muted">{path.map(step => step.name).join(' → ')}</p></div>}
        <div className="game-pair" ref={pairRef} aria-busy={isRandomizing}>
          {[startActor, targetActor].map((actor, i) => (
            <div className="game-person" key={i}>
              <small>{i === 0 ? 'Start with' : 'Reach'}</small>
              <ShufflePortrait key={actor.profilePath || actor.id} path={actor.profilePath} name={actor.name} />
              <strong>{actor.name}</strong>
            </div>
          ))}
        </div>
      </>}

      {gameState === 'playing' && targetActor && <>
        <div className="play-panel live-round">
          <CastArt path={targetActor.profilePath} name={targetActor.name} size="w92" className="w-11 h-11 rounded-full object-cover"/>
          <div><small className="play-muted">Your target</small><strong>{targetActor.name}</strong></div>
          <span role="timer" aria-label="Time remaining" className={`flex items-center gap-1 font-mono font-semibold ${timeLeft <= 30 ? 'text-destructive' : 'text-primary'}`}><Timer size={16}/>{formatTime(timeLeft)}</span>
        </div>
        <div><p className="arcade-kicker">Your path · {path.length} {path.length === 1 ? 'step' : 'steps'}</p>
          <ol className="round-path">{path.map((step, idx) => <li key={idx}>{step.name}</li>)}</ol>
        </div>
      </>}

      {/* Current View */}
      {gameState === 'playing' && (
        <Card className="p-3 sm:p-5 bg-card border-border">
          {isLoading ? (
            <div className="flex items-center justify-center py-16">
              <Loader2 className="h-10 w-10 animate-spin text-primary" />
            </div>
          ) : viewMode === 'filmography' ? (
             <div className="space-y-4">
              <h2 className="play-section-title">Choose a credit{currentActor ? ` for ${currentActor.name}` : ""}</h2>
              {/* Search */}
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  aria-label="Search credits" placeholder="Search credits…"
                  value={filmographySearch}
                  onChange={(e) => setFilmographySearch(e.target.value)}
                  className="pl-9 bg-secondary"
                />
              </div>

              {/* Filter Toggle Buttons */}
              <div className="flex gap-2">
                <Button
                  variant={filmographyFilter === 'movies' ? 'default' : 'outline'}
                  onClick={() => setFilmographyFilter('movies')}
                  className="flex-1"
                >
                  <GlassesWithLenses className="h-4 w-4 mr-2" />
                  Movies ({movies.length})
                </Button>
                <Button
                  variant={filmographyFilter === 'tv' ? 'default' : 'outline'}
                  onClick={() => setFilmographyFilter('tv')}
                  className="flex-1"
                >
                  <Tv className="h-4 w-4 mr-2" />
                  TV Shows ({tvShows.length})
                </Button>
              </div>

              {(filmographyFilter === 'movies' ? movies : tvShows).length === 0 && <p className="cast-empty" role="status">
                {filmographySearch.trim() ? "No matching credits. Try another title." : "No credits in this category."}
              </p>}
              <div className="grid grid-cols-2 min-[400px]:grid-cols-3 sm:grid-cols-4 gap-3">
                {(filmographyFilter === 'movies' ? movies : tvShows).map((credit) => (
                  <button
                    key={`${credit.type}-${credit.id}`}
                    data-game-credit={`${credit.type}-${credit.id}`}
                    onClick={() => loadCast(credit.id, credit.type, credit.title, credit.posterPath)}
                    className="text-left active:scale-95 transition-transform focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 focus:ring-offset-background rounded-lg"
                  >
                    <CastArt
                      path={credit.posterPath} name={credit.title} size="w342"
                      className="w-full aspect-[2/3] object-cover rounded-lg shadow-lg mb-2"
                    />
                    <p className="text-sm font-medium line-clamp-2 leading-snug">{credit.title}</p>
                    {credit.year && (
                      <p className="text-xs text-muted-foreground mt-0.5">{credit.year}</p>
                    )}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <ActorCastPicker cast={cast} title={path[path.length - 1].name} currentId={currentActor?.id}
              targetId={targetActor?.id} error={castError} onSelect={selectActor} onBack={backToCredits} />
          )}
        </Card>
      )}

      {gameState==='checking'&&<div className="play-panel" role="status"><strong>{isLoading?'Checking your connection…':'Couldn’t finish checking'}</strong>{resultError&&<p className="text-sm mt-2">{resultError}</p>}<Button className="mt-3" disabled={isLoading} onClick={()=>void submitWin()}>Retry verification</Button><Button variant="ghost" disabled={isLoading} onClick={()=>resetGame()}>Leave result</Button></div>}
      {gameState==='rejected'&&<div className="play-panel" role="status"><strong>Connection not confirmed</strong><p className="text-sm text-muted-foreground mt-2">{resultError}</p><Button className="mt-4" onClick={()=>resetGame()}>Back to game</Button></div>}
      {gameState==='won'&&<p className="text-primary">{reward} XP earned</p>}
      {gameState==='won'&&<DailyReward/>}
      {gameState==='ready'&&<p className="text-sm text-muted-foreground">{access?.plan==='free'?`${access.gamesRemaining??0} free game remaining today · resets at midnight UTC`:'Pro · unlimited games, up to 225 XP earned daily'}</p>}
      {gameState==='ready'&&savedRound.current?.spent&&expiry.current&&<p className="play-muted" role="status">Round in progress · {formatTime(timeLeft)} left</p>}
      {gameState==='ready'&&resumeError&&<p className="play-muted" role="alert">{resumeError}</p>}
      {/* Start/Reset Buttons */}
      {gameState === 'ready' && <div className="game-actions">
        <button className="play-action primary" onClick={startGame} disabled={starting||isRandomizing||roundUnavailable||!access||access.gamesRemaining===0}>{savedRound.current?.spent?'Resume game':'Start game'} <ArrowRight /></button>
        <button className="play-action" onClick={shufflePair} disabled={starting||isRandomizing || randomizeCount >= 3||savedRound.current?.spent}>
          <RotateCcw />{isRandomizing ? 'Finding actors…' : `Shuffle pair · ${Math.max(0,3 - randomizeCount)} left`}
        </button>
      </div>}

      {gameState === 'won' && (
        <div className="flex gap-3 px-1">
          <Button 
            onClick={()=>resetGame()}
            variant="outline"
            size="lg"
            className="flex-1 min-h-[52px]"
          >
            <RotateCcw className="mr-2 h-5 w-5" />
            {access.plan==='free'?'Done':'Retry'}
          </Button>
          {access.plan!=='free'&&<Button
            onClick={()=>resetGame(true)}
            size="lg"
            className="flex-1 bg-gradient-to-r from-primary to-accent hover:opacity-90 min-h-[52px]"
          >
            New Game
          </Button>}
        </div>
      )}

      {/* Removed Pack Opening Modal - go to Packs page to open earned packs */}
    </div>
  );
};

export default DailyPuzzle;
