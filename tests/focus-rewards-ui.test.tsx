// @vitest-environment jsdom
import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {FocusRoom} from '../src/components/FocusRoom';
const api=vi.hoisted(()=>({start:vi.fn(),end:vi.fn()}));
vi.mock('@/lib/focus-rewards',()=>({startFocusReward:api.start,endFocusReward:api.end}));
vi.mock('@/lib/watch-focus',()=>({iosWatchFocus:null,watchFocusReady:undefined}));
vi.mock('@/components/FocusRoomScene',()=>({FocusRoomScene:({time,onToggleFocus}:any)=><><span>{time}</span><button onClick={onToggleFocus}>Pull lamp</button></>}));
let now=0;
const target={mediaType:'movie' as const,titleId:98,season:0,episode:0};
const view=(active=true)=><FocusRoom title="Film" episodeLabel="Movie" target={target} runtimeMinutes={90} active={active} validPosition/>;
const click=async(name:string)=>{await act(async()=>{fireEvent.click(screen.getByRole('button',{name}));});};
beforeEach(()=>{
 vi.clearAllMocks();now=0;vi.spyOn(performance,'now').mockImplementation(()=>now);
 vi.useFakeTimers({toFake:['setInterval','clearInterval']});
 api.start.mockImplementation(async(_:unknown,id:string)=>({id,runtime_minutes:90,eligible:true,status:'active',awarded:0}));
 api.end.mockImplementation(async(id:string,cancel:boolean)=>({id,runtime_minutes:90,eligible:true,status:cancel?'cancelled':'completed',awarded:cancel?0:90}));
});
afterEach(()=>{cleanup();vi.useRealTimers();vi.restoreAllMocks();});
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
it('failed starts do not run the clock and unknown runtime never promises XP',async()=>{
 api.start.mockRejectedValueOnce(Error('Runtime unavailable'));render(view());await click('Start focus');
 expect(screen.getByRole('button',{name:'Start focus'})).toBeTruthy();expect(screen.getByText('00:00')).toBeTruthy();
 api.start.mockImplementation(async(_:unknown,id:string)=>({id,runtime_minutes:null,eligible:false,status:'active',awarded:0}));
 await click('Start focus');expect(screen.getByText('Timer only')).toBeTruthy();expect(screen.getByText('Runtime unavailable')).toBeTruthy();
});
