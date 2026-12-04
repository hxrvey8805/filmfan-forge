// @vitest-environment jsdom
import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {FocusRoom} from '../src/components/FocusRoom';
import type {FocusStatus} from '../src/lib/watch-focus';
const api=vi.hoisted(()=>({start:vi.fn(),end:vi.fn(),native:{getStatus:vi.fn(),startWithApps:vi.fn(),finish:vi.fn(),reset:vi.fn(),addListener:vi.fn()}}));
let nativeState={locked:false,selectiveAvailable:true,authorized:true,paused:0,session:'',saved:2};
let notify:(state:FocusStatus)=>void;
vi.mock('@/lib/focus-rewards',()=>({startFocusReward:api.start,endFocusReward:api.end}));
vi.mock('@/lib/watch-focus',()=>({iosWatchFocus:api.native,watchFocusReady:Promise.resolve(true)}));
vi.mock('@/components/FocusRoomScene',()=>({FocusRoomScene:({time,onToggleFocus}:any)=><><span>{time}</span><button onClick={onToggleFocus}>Pull lamp</button></>}));
let now=0;
const target={mediaType:'movie' as const,titleId:98,season:0,episode:0};
const view=(active=true)=><FocusRoom title="Film" episodeLabel="Movie" target={target} runtimeMinutes={90} active={active} validPosition/>;
const click=async(name:string)=>{await act(async()=>{});await act(async()=>{fireEvent.click(screen.getByRole('button',{name}));});};
beforeEach(()=>{
 vi.resetAllMocks();now=0;
 nativeState={locked:false,selectiveAvailable:true,authorized:true,paused:0,session:'',saved:2};
 api.native.getStatus.mockImplementation(async()=>({...nativeState}));
 api.native.startWithApps.mockImplementation(async({session})=>{nativeState={...nativeState,session,paused:2};return {started:true,paused:2,saved:2};});
 api.native.finish.mockImplementation(async()=>{nativeState={...nativeState,session:'',paused:0};});
 api.native.addListener.mockImplementation(async(_,callback)=>{notify=callback;return {remove:vi.fn()};});
 api.native.reset.mockResolvedValue(undefined);
vi.spyOn(performance,'now').mockImplementation(()=>now);
 vi.useFakeTimers({toFake:['setInterval','clearInterval']});
 api.start.mockImplementation(async(_:unknown,id:string)=>({id,runtime_minutes:90,eligible:true,status:'active',awarded:0}));
 api.end.mockImplementation(async(id:string,cancel:boolean)=>({id,runtime_minutes:90,eligible:true,status:cancel?'cancelled':'completed',awarded:cancel?0:90}));
});
afterEach(()=>{cleanup();vi.useRealTimers();vi.restoreAllMocks();});
it('shows Starting while the reward session is prepared and starts the clock only after confirmation',async()=>{
 let confirm!:()=>void;
 api.start.mockImplementationOnce((_:unknown,id:string)=>new Promise(resolve=>{
  confirm=()=>resolve({id,runtime_minutes:90,eligible:true,status:'active',awarded:0});
 }));
 render(view());await click('Start focus');
 expect(screen.getByRole('region',{name:'Your screening room'}).getAttribute('data-session')).toBe('starting');
 const starting=screen.getByRole('button',{name:'Starting…'}) as HTMLButtonElement;
 expect(starting.disabled).toBe(true);expect(starting.getAttribute('aria-busy')).toBe('true');
 expect(screen.queryByRole('button',{name:'Start again'})).toBeNull();
 expect(screen.queryByRole('button',{name:'End focus'})).toBeNull();
 now=5000;await act(async()=>vi.advanceTimersByTime(5000));
 expect(screen.getByText('00:00')).toBeTruthy();
 await click('Starting…');await click('Pull lamp');expect(api.start).toHaveBeenCalledTimes(1);
 await act(async()=>confirm());expect(screen.getByRole('button',{name:'End focus'})).toBeTruthy();
 expect(screen.getByRole('region',{name:'Your screening room'}).getAttribute('data-session')).toBe('active');
 now=6000;await act(async()=>vi.advanceTimersByTime(1000));expect(screen.getByText('00:01')).toBeTruthy();
});
it('hides the previous result during a delayed restart and recovers the button after a failed start',async()=>{
 render(view());await click('Start focus');now=60000;await click('End focus');
 expect(screen.getByText('Session ended')).toBeTruthy();
 let fail!:(error:Error)=>void;
 api.start.mockImplementationOnce(()=>new Promise((_,reject)=>{fail=reject;}));
 await click('Start again');
 expect(screen.getByRole('region',{name:'Your screening room'}).getAttribute('data-session')).toBe('starting');
 expect((screen.getByRole('button',{name:'Starting…'}) as HTMLButtonElement).disabled).toBe(true);
 expect(screen.queryByText('Session ended')).toBeNull();expect(screen.queryByText('No XP earned')).toBeNull();
 expect(screen.getByText('00:00')).toBeTruthy();
 await act(async()=>fail(Error('Offline')));
 expect(screen.getByRole('region',{name:'Your screening room'}).getAttribute('data-session')).toBe('idle');
 expect(screen.getByRole('alert').textContent).toContain('Offline');
 expect((screen.getByRole('button',{name:'Start again'}) as HTMLButtonElement).disabled).toBe(false);
 expect(screen.queryByRole('button',{name:'Starting…'})).toBeNull();
 await click('Start again');expect(screen.getByRole('button',{name:'End focus'})).toBeTruthy();
});
it('never awards at the threshold automatically, keeps timing overtime, then ends for the fixed reward',async()=>{
 render(view());await click('Start focus');now=90*60000;
 await act(async()=>vi.advanceTimersByTime(1000));expect(screen.getByText(/90 XP ready/)).toBeTruthy();expect(api.end).not.toHaveBeenCalled();
 now=110*60000;await act(async()=>vi.advanceTimersByTime(1000));expect(screen.getByText('110:00')).toBeTruthy();
 await click('End focus');expect(api.end).toHaveBeenCalledWith(api.start.mock.calls[0][1],false);expect(screen.getByText('+90 XP earned')).toBeTruthy();
 expect(screen.queryByRole('button',{name:/pause/i})).toBeNull();
});
it('a phone date change cannot make an early session eligible',async()=>{
 render(view());await click('Start focus');vi.spyOn(Date,'now').mockReturnValue(9999999999999);now=1000;
 await click('End focus');expect(api.end).toHaveBeenCalledWith(api.start.mock.calls[0][1],true);expect(screen.queryByText(/^\+\d+ XP earned$/)).toBeNull();
});
it('an offline early end remains forfeited when retried much later',async()=>{
 api.end.mockRejectedValueOnce(Error('Offline'));render(view());await click('Start focus');now=60000;
 await click('End focus');expect(screen.getByRole('alert').textContent).toContain('Reconnect and tap Retry');
 now=120*60000;await click('Retry saving result');expect(api.end.mock.calls.map(c=>c[1])).toEqual([true,true]);
});
it('leaving the room abandons the reward and resets the clock',async()=>{
 const rendered=render(view());await click('Start focus');now=95*60000;
 await act(async()=>rendered.rerender(view(false)));expect(api.end).toHaveBeenCalledWith(api.start.mock.calls[0][1],true);
 rendered.rerender(view());expect(screen.getByText('00:00')).toBeTruthy();expect(screen.getByRole('button',{name:'Start focus'})).toBeTruthy();
});
it('the lamp can start and end the same reward-earning session',async()=>{
 render(view());await click('Pull lamp');now=90*60000;await click('Pull lamp');
 expect(api.start).toHaveBeenCalledTimes(1);expect(api.end).toHaveBeenCalledTimes(1);expect(screen.getByText('+90 XP earned')).toBeTruthy();
});
it('cancels a late server start again after leaving, even if the first cancellation preceded its insert',async()=>{
 let confirm!:()=>void;
 api.start.mockImplementationOnce((_:unknown,id:string)=>new Promise(resolve=>{confirm=()=>resolve({id,runtime_minutes:90,eligible:true,status:'active',awarded:0});}));
 api.end.mockRejectedValueOnce(Error('Session not inserted yet'));
 const rendered=render(view());await click('Start focus');
 const id=api.start.mock.calls[0][1];
 await act(async()=>rendered.rerender(view(false)));
 expect(api.end).toHaveBeenCalledWith(id,true);
 await act(async()=>confirm());
 expect(api.end.mock.calls).toEqual([[id,true],[id,true]]);
 rendered.rerender(view());
 expect(screen.queryByRole('button',{name:'End focus'})).toBeNull();
 expect(screen.queryByText('+90 XP earned')).toBeNull();
 expect(screen.getByText('00:00')).toBeTruthy();
});
it('failed starts do not run the clock and unknown runtime never promises XP',async()=>{
 api.start.mockRejectedValueOnce(Error('Runtime unavailable'));render(view());await click('Start focus');
 expect(screen.getByRole('button',{name:'Start focus'})).toBeTruthy();expect(screen.getByText('00:00')).toBeTruthy();
 api.start.mockImplementation(async(_:unknown,id:string)=>({id,runtime_minutes:null,eligible:false,status:'active',awarded:0}));
 await click('Start focus');expect(screen.getByText('No XP available')).toBeTruthy();expect(screen.getByText('Runtime unavailable')).toBeTruthy();
});

it('never creates a reward session when the picker is cancelled or no apps are selected',async()=>{
 api.native.startWithApps.mockResolvedValue({started:false,paused:0,saved:0});
 render(view());await click('Start focus');
 expect(api.start).not.toHaveBeenCalled();expect(api.end).not.toHaveBeenCalled();
 expect(screen.getByText('00:00')).toBeTruthy();
 expect(screen.getByRole('alert').textContent).toContain('Choose at least one app');
});
it('cancels a pending reward start if blocking disappears before the server replies',async()=>{
 let confirm!:()=>void;
 api.start.mockImplementationOnce((_:unknown,id:string)=>new Promise(resolve=>{confirm=()=>resolve({id,runtime_minutes:90,eligible:true,status:'active',awarded:0});}));
 render(view());await click('Start focus');
 const protectedState={...nativeState};
 await act(async()=>notify({...nativeState,authorized:false,paused:0}));
 nativeState=protectedState; // even restored access cannot erase the interruption
 await act(async()=>confirm());
 expect(api.end).toHaveBeenCalledWith(api.start.mock.calls[0][1],true);
 expect(screen.queryByRole('button',{name:'End focus'})).toBeNull();
});
it('forfeits an otherwise complete session if blocking was removed without a notification',async()=>{
 render(view());await click('Start focus');now=90*60000;
 nativeState={...nativeState,paused:0};await click('End focus');
 expect(api.end).toHaveBeenCalledWith(api.start.mock.calls[0][1],true);
 expect(api.native.finish).toHaveBeenCalled();expect(screen.queryByText('+90 XP earned')).toBeNull();
});
it('releases apps but does not award XP when the final blocking check fails',async()=>{
 render(view());await click('Start focus');now=90*60000;
 api.native.getStatus.mockRejectedValueOnce(Error('Native status unavailable'));
 await click('End focus');expect(api.end).toHaveBeenCalledWith(api.start.mock.calls[0][1],true);
 expect(api.native.finish).toHaveBeenCalled();expect(screen.queryByText('+90 XP earned')).toBeNull();
});
it('preserves an earned result when intentional app release needs recovery',async()=>{
 render(view());await click('Start focus');now=90*60000;
 api.native.finish.mockImplementationOnce(async()=>{
  notify({...nativeState,releaseIssue:'Could not release apps'});
  throw Error('Could not release apps');
 });
 await click('End focus');
 expect(api.end).not.toHaveBeenCalled();
 await click('Restore app access');
 expect(api.end).toHaveBeenCalledWith(api.start.mock.calls[0][1],false);
 expect(screen.getByText('+90 XP earned')).toBeTruthy();
});
it('cancels a running reward immediately when Screen Time access is revoked',async()=>{
 render(view());await click('Start focus');now=90*60000;
 await act(async()=>notify({...nativeState,authorized:false,paused:0}));
 expect(api.end).toHaveBeenCalledWith(api.start.mock.calls[0][1],true);
 expect(screen.queryByRole('button',{name:'End focus'})).toBeNull();expect(screen.queryByText('+90 XP earned')).toBeNull();
});
