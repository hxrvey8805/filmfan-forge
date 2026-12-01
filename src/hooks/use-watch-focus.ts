import { useEffect, useRef, useState } from "react";
import { iosWatchFocus, watchFocusReady, type FocusStatus } from "@/lib/watch-focus";
import { FocusReleases } from "@/lib/focus-release";

import {focusNow} from '@/lib/focus-clock';
import {startFocusReward,endFocusReward,type FocusTarget,type FocusRewardSession} from '@/lib/focus-rewards';
import {accountChanged} from '@/lib/pro-access';

const releases = iosWatchFocus ? new FocusReleases(iosWatchFocus, watchFocusReady) : null;
const releaseError = "Couldn’t confirm your apps are available again. Restore app access to retry.";

export function useWatchFocus(viewer: string, active: boolean, validPosition: boolean, target?:FocusTarget) {
  const rewardId=useRef<string|null>(null);
  const [reward,setReward]=useState<FocusRewardSession|null>(null);
  const [pendingEnd,setPendingEnd]=useState<{id:string;cancel:boolean}|null>(null);
  const activeRef=useRef(active);activeRef.current=active;
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [seconds, setSeconds] = useState<number | null>(null);
  const [protection, setProtection] = useState<FocusStatus | null>(null);
  const [checking, setChecking] = useState(Boolean(iosWatchFocus));
  const [busy, setBusy] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const [recovery, setRecovery] = useState(false);
  const generation = useRef(0);
  const mounted = useRef(false);
  const requesting = useRef(false);
  const session = useRef<string | null>(null);
  const protectedSession = useRef<string | null>(null);
  const protectionLost = useRef(false);
  const startTime = useRef<number | null>(null);
  const refreshRef = useRef<() => Promise<void>>(async () => {});
  const canStart = Boolean(iosWatchFocus && protection?.selectiveAvailable && !protection.locked);
  const useApps = Boolean(protection?.selectiveAvailable && protection.authorized === true && !protection.locked && (protection.saved ?? 0) > 0);

  function isProtected(state: FocusStatus, id: string) {
    return state.session === id && state.paused > 0 && state.authorized === true && !state.releaseIssue;
  }

  function stopTimer(elapsed?:number) {
    if(elapsed!==undefined)setSeconds(elapsed);
    startTime.current=null;setStartedAt(null);
  }
  function abandonReward(){
    const id=rewardId.current;rewardId.current=null;
    if(mounted.current)setReward(value=>value?.status==='active'?{...value,status:'cancelled',awarded:0}:value);
    if(id)void endFocusReward(id,true).catch(()=>undefined);
  }
  async function startTimer(protectionId: string) {
    const id=crypto.randomUUID();
    const cancelPreparedReward=()=>{
      if(rewardId.current===id)rewardId.current=null;
      // Leaving can race the server's insert. Cancel this exact ID again after
      // its response, even when unmount already cleared the current ref.
      if(target)void endFocusReward(id,true).catch(()=>undefined);
    };
    try {
      setReward(null);setPendingEnd(null);
      if(target){
        rewardId.current=id;
        const result=await startFocusReward(target,id);
        if(!mounted.current||!activeRef.current){cancelPreparedReward();return false;}
        setReward(result);
      }
      // Permission may change while the server prepares the reward. Never fall
      // back to an unprotected timer if that happens.
      const state = await iosWatchFocus!.getStatus({ viewer });
      if (protectionLost.current || !isProtected(state, protectionId)) {
        throw Error('App blocking has ended. Choose your apps before starting Focus again.');
      }
      const now=await focusNow();
      if(!mounted.current||!activeRef.current){cancelPreparedReward();return false;}
      if(protectionLost.current)throw Error('App blocking has ended. Choose your apps before starting Focus again.');
      startTime.current=now;setSeconds(0);setStartedAt(now);setError('');return true;
    }catch(cause){cancelPreparedReward();throw cause;}
  }
  async function saveResult(pending:{id:string;cancel:boolean}){
    try {
      const result=await endFocusReward(pending.id,pending.cancel);rewardId.current=null;accountChanged();
      if(mounted.current){setReward(result);setPendingEnd(null);setError('');}
    }catch{if(mounted.current)setError('Couldn’t save your Focus result. Reconnect and tap Retry.');}
  }
  async function retryResult(){
    if(!pendingEnd||requesting.current)return;requesting.current=true;setBusy(true);
    try{await saveResult(pendingEnd);}finally{requesting.current=false;if(mounted.current)setBusy(false);}
  }
  async function ready() {
    await releases?.ready();
  }

  useEffect(() => {
    if (!active || startedAt === null) return;
    let live=true;
    const update=async()=>{try{const now=await focusNow();if(live)setSeconds(Math.max(0,Math.floor((now-startedAt)/1000)));}catch{/* End retries the clock before deciding eligibility. */}};
    void update();const interval=window.setInterval(()=>void update(),1000);
    document.addEventListener('visibilitychange',update);
    return()=>{live=false;window.clearInterval(interval);document.removeEventListener('visibilitychange',update);};
  }, [active, startedAt]);

  useEffect(() => {
    mounted.current = true;
    const current = ++generation.current;
    const live = () => mounted.current && generation.current === current;
    const native = iosWatchFocus;
    let updates = 0;
    let reads = 0;
    const accept = (state: FocusStatus) => {
      if (!live()) return;
      if (protectedSession.current && !isProtected(state, protectedSession.current)) protectionLost.current = true;
      setProtection(previous => ({ ...state, saved: state.authorized === false ? -1 : state.saved ?? previous?.saved ?? -1,
        paused: state.session === session.current ? state.paused : 0 }));
      if (state.releaseIssue) {
        // End has already frozen eligibility before intentionally releasing
        // apps. Preserve that result if releasing needs a retry.
        if(protectedSession.current){stopTimer();abandonReward();}
        setError(releaseError);setRecovery(true);return;
      }
      if (session.current && startTime.current !== null && !requesting.current
          && !isProtected(state, session.current)) {
        // Never leave the watching animation/timer claiming protection after iOS removes it.
        const ended = session.current; session.current = null;protectedSession.current=null;
        stopTimer();abandonReward();
        setError("App blocking has ended. Check your apps in viewing setup before starting Focus again.");
        void releases?.release(ended).catch(() => { if (live()) { setRecovery(true); setError(releaseError); } });
      }
    };
    const listener = native?.addListener("statusChanged", state => { updates++; accept(state); }).catch(() => null);
    const refresh = async () => {
      if (!native) return;
      const read = ++reads;
      try {
        await ready();
        if (!live()) return;
        const previous = updates;
        const state = await native.getStatus({ viewer });
        if (!live() || read !== reads) return;
        if (updates === previous) accept(state);
      } catch {
        if (live() && read === reads) { setError(releaseError); setRecovery(true); }
      } finally { if (live()) setChecking(false); }
    };
    refreshRef.current = refresh;
    void refresh();
    const foreground = () => { if (!document.hidden) void refresh(); };
    document.addEventListener("visibilitychange", foreground);
    return () => {
      mounted.current = false; generation.current = current + 1;
      protectedSession.current=null;
      document.removeEventListener("visibilitychange", foreground);
      void listener?.then(handle => handle?.remove());
      abandonReward();
      const ended = session.current; session.current = null;
      if (ended) void releases?.release(ended).catch(() => undefined); // retried before the next start
    };
    // The owner component is keyed by viewer/title/episode; timer state is deliberately independent of timestamp.
  }, [viewer]);

  async function startWithApps(editOnly = false) {
    const native = iosWatchFocus;
    if (!native || !canStart || (!editOnly && !validPosition) || startTime.current !== null || requesting.current || recovery) return;
    const current = generation.current;
    const live = () => mounted.current && generation.current === current;
    const id = crypto.randomUUID(); // new for every operation; late End can never stop a newer run
    session.current = id;
    protectedSession.current=null;protectionLost.current=false;
    requesting.current = true; setBusy(true); setStarting(!editOnly); setError("");
    try {
      await ready();
      if (!live()) return;
      const result = await native.startWithApps({ session: id, viewer, editOnly });
      if (!live() || (!editOnly && !activeRef.current)) {
        await releases?.release(id);
        if(session.current===id)session.current=null;
        return;
      }
      if (result.saved !== undefined) setProtection(state => state && { ...state, saved: result.saved, authorized: true });
      if (!editOnly && result.started && (result.paused ?? 0) > 0) {
        protectedSession.current=id;
        setProtection(state => state && { ...state, session: id, paused: result.paused!, authorized: true });
        if(!await startTimer(id)){protectedSession.current=null;await releases?.release(id);session.current=null;}
      } else {
        await releases?.release(id);
        if (!live()) return;
        session.current = null;
        if (!editOnly) setError("Choose at least one app to block before starting Focus.");
      }
    } catch (cause) {
      protectedSession.current=null;
      try { await releases?.release(id); if (live()) session.current = null; }
      catch { if (live()) { setRecovery(true); setError(releaseError); } return; }
      if (live()) setError(cause instanceof Error ? cause.message : "Couldn’t start app blocking. Choose your apps and try again.");
    } finally { if (live()) { requesting.current = false; setBusy(false); setStarting(false); } }
  }

  async function restoreAccess() {
    if (!iosWatchFocus || requesting.current) return;
    requesting.current = true; setBusy(true);
    const current = generation.current;
    const live = () => mounted.current && generation.current === current;
    try {
      protectedSession.current=null;
      // An owned session uses a scoped release. Reset is reserved for an unknown/reloaded runtime.
      if (session.current) await releases?.release(session.current);
      else { await releases?.reset(() => iosWatchFocus.reset()); }
      if (!live()) return;
      session.current = null; stopTimer();setRecovery(false);setError("");
      if(pendingEnd)await saveResult(pendingEnd);else abandonReward();
      await refreshRef.current();
    } catch { if (live()) { setRecovery(true); setError(releaseError); } }
    finally { if (live()) { requesting.current = false; setBusy(false); } }
  }

  useEffect(()=>{
    if(active)return;
    protectedSession.current=null;
    abandonReward();stopTimer();setSeconds(null);setReward(null);setPendingEnd(null);
    const ended=session.current;session.current=null;
    if(ended)void releases?.release(ended).catch(()=>{if(mounted.current){setRecovery(true);setError(releaseError);}});
    setProtection(state=>state&&{...state,paused:0,session:''});
  },[active]);

  async function toggleSession() {
    if(requesting.current||checking)return;
    if(recovery){await restoreAccess();return;}
    if(pendingEnd)return;
    if(startTime.current===null){
      if(!validPosition||!activeRef.current)return;
      if(!canStart){setError('Focus requires app blocking in CineGeek for iPhone or iPad.');return;}
      await startWithApps();
      return;
    }
    requesting.current=true;setBusy(true);const current=generation.current;
    try {
      const elapsed=Math.max(0,Math.floor(((await focusNow())-startTime.current)/1000));
      const owned=session.current;
      let protectedAtEnd=false;
      try {
        const state=owned && await iosWatchFocus?.getStatus({viewer});
        protectedAtEnd=Boolean(owned && state && isProtected(state,owned) && !protectionLost.current);
      } catch { /* No verified protection means no XP, but apps must still be released. */ }
      // Freeze eligibility at the explicit End tap, including an offline retry.
      const result=rewardId.current?{id:rewardId.current,cancel:!protectedAtEnd||reward?.runtime_minutes==null||elapsed<reward.runtime_minutes*60}:null;
      protectedSession.current=null;
      if(session.current){
        try{await releases?.release(session.current);}
        catch{if(mounted.current){setPendingEnd(result);setRecovery(true);setError(releaseError);}return;}
        if(!mounted.current||generation.current!==current)return;
        session.current=null;setProtection(state=>state&&{...state,paused:0,session:''});
      }
      if(!mounted.current||generation.current!==current)return;
      setError('');stopTimer(elapsed);
      if(result){setPendingEnd(result);await saveResult(result);}
      if(!protectedAtEnd && mounted.current)setError('App blocking could not be confirmed. No XP earned.');
    }catch{if(mounted.current)setError('Couldn’t read the Focus timer. Tap End focus to retry.');}
    finally{requesting.current=false;if(mounted.current)setBusy(false);}
  }

  return {seconds,running:startedAt!==null,protection,checking,busy,starting,error,recovery,useApps,canStart,reward,pendingEnd,retryResult,
    toggleSession,restoreAccess,editApps:()=>void startWithApps(true)};
}
