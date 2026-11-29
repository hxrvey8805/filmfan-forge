import {expect,it,vi} from 'vitest';
const native=vi.hoisted(()=>({readClock:vi.fn()}));
vi.mock('../src/lib/watch-focus',()=>({iosWatchFocus:native}));
import {focusNow} from '../src/lib/focus-clock';
it('uses continuous native time after sleep, ignoring stalled browser and edited wall clocks',async()=>{
 vi.spyOn(performance,'now').mockReturnValue(100);vi.spyOn(Date,'now').mockReturnValue(9999999999);
 native.readClock.mockResolvedValueOnce({milliseconds:1000}).mockResolvedValueOnce({milliseconds:5401000});
 const start=await focusNow();expect((await focusNow())-start).toBe(5400000);vi.restoreAllMocks();
});
it('fails closed if the native clock is unavailable or invalid',async()=>{
 native.readClock.mockRejectedValueOnce(Error('bridge unavailable'));
 await expect(focusNow()).rejects.toThrow('bridge unavailable');
 native.readClock.mockResolvedValueOnce({milliseconds:NaN});await expect(focusNow()).rejects.toThrow('timer');
});
