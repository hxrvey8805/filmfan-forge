// @vitest-environment jsdom
import {act,cleanup,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {ProAccessProvider,useProAccess} from '../src/hooks/use-pro-access';
import {GeekViewer} from '../src/hooks/use-geek-outfit';
import {FocusRoom} from '../src/components/FocusRoom';
import {WatchingSpotlight} from '../src/components/WatchingSpotlight';
import {planFixture} from './pro-access-fixture';
import {accountChanged,type ProAccess} from '../src/lib/pro-access';

const api=vi.hoisted(()=>({getUser:vi.fn(),rpc:vi.fn(),onAuthStateChange:vi.fn()}));
vi.mock('@/integrations/supabase/client',()=>({supabase:{auth:{getUser:api.getUser,onAuthStateChange:api.onAuthStateChange},rpc:api.rpc}}));
vi.mock('@/lib/watch-focus',()=>({iosWatchFocus:null,watchFocusReady:undefined}));
let authChange:(event:string,session:{user:{id:string}}|null)=>void;
const reply=(data:ProAccess|null)=>({data,error:null});
function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(done=>{resolve=done;});return {promise,resolve};}
function Probe(){const access=useProAccess();return <span data-testid="plan">{access?`${access.userId}:${access.plan}`:'unconfirmed'}</span>;}
function app(viewer='viewer-a'){
 return <ProAccessProvider><GeekViewer.Provider value={viewer}>
  <Probe/>
  <WatchingSpotlight titles={[]} onOpen={()=>{}} onFindTitle={()=>{}}/>
  <FocusRoom title="Film" episodeLabel="Movie" active validPosition/>
 </GeekViewer.Provider></ProAccessProvider>;
}
function expectOutfit(container:HTMLElement,outfit:string){
 expect([...container.querySelectorAll('.geek-avatar')].map(el=>el.getAttribute('data-outfit'))).toEqual([outfit,outfit]);
}
beforeEach(()=>{
 vi.resetAllMocks();
 localStorage.setItem('cinegeek.geek.v1.viewer-a','jedi');
 api.getUser.mockResolvedValue({data:{user:{id:'viewer-a'}}});
 api.rpc.mockResolvedValue(reply(planFixture('annual')));
 api.onAuthStateChange.mockImplementation(callback=>{authChange=callback;return {data:{subscription:{unsubscribe:vi.fn()}}};});
});
afterEach(()=>{cleanup();localStorage.clear();});

it.each(['TOKEN_REFRESHED','SIGNED_IN','USER_UPDATED'])('keeps the chosen skin and room animation intact during a same-account %s',async event=>{
 const view=render(app());await waitFor(()=>expectOutfit(view.container,'jedi'));
 const scene=view.container.querySelector('.focus-room-scene');
 const pending=deferred<ReturnType<typeof reply>>();api.rpc.mockReturnValueOnce(pending.promise);
 act(()=>authChange(event,{user:{id:'viewer-a'}}));
 expectOutfit(view.container,'jedi');
 await waitFor(()=>expect(api.rpc).toHaveBeenCalledTimes(2));
 expectOutfit(view.container,'jedi');
 expect(view.container.querySelector('.focus-room-scene')).toBe(scene);
 await act(async()=>pending.resolve(reply(planFixture('annual'))));
 expectOutfit(view.container,'jedi');
 expect(view.container.querySelector('.focus-room-scene')).toBe(scene);
});

it('preserves an owned Monthly skin while account totals refresh',async()=>{
 const monthly={...planFixture('monthly'),unlockedSkins:['jedi']};
 api.rpc.mockResolvedValue(reply(monthly));const view=render(app());await waitFor(()=>expectOutfit(view.container,'jedi'));
 const pending=deferred<ReturnType<typeof reply>>();api.rpc.mockReturnValueOnce(pending.promise);
 act(()=>{accountChanged();});await waitFor(()=>expect(api.rpc).toHaveBeenCalledTimes(2));
 expectOutfit(view.container,'jedi');
 await act(async()=>pending.resolve(reply({...monthly,xp:2100})));
 expectOutfit(view.container,'jedi');
});

it('applies a confirmed downgrade without deleting the chosen skin preference',async()=>{
 const view=render(app());await waitFor(()=>expectOutfit(view.container,'jedi'));
 const pending=deferred<ReturnType<typeof reply>>();api.rpc.mockReturnValueOnce(pending.promise);
 act(()=>authChange('TOKEN_REFRESHED',{user:{id:'viewer-a'}}));
 await waitFor(()=>expect(api.rpc).toHaveBeenCalledTimes(2));
 await act(async()=>pending.resolve(reply(planFixture('free'))));
 expectOutfit(view.container,'classic');
 expect(localStorage.getItem('cinegeek.geek.v1.viewer-a')).toBe('jedi');
});

it('clears access on sign-out and ignores a late refresh from that account',async()=>{
 const view=render(app());await waitFor(()=>expectOutfit(view.container,'jedi'));
 const pending=deferred<ReturnType<typeof reply>>();api.rpc.mockReturnValueOnce(pending.promise);
 act(()=>accountChanged());await waitFor(()=>expect(api.rpc).toHaveBeenCalledTimes(2));
 api.getUser.mockResolvedValue({data:{user:null}});
 act(()=>authChange('SIGNED_OUT',null));expectOutfit(view.container,'classic');
 await act(async()=>pending.resolve(reply(planFixture('annual'))));
 expectOutfit(view.container,'classic');expect(screen.getByTestId('plan').textContent).toBe('unconfirmed');
});

it('does not carry the old account’s skin access into a different account',async()=>{
 const view=render(app());await waitFor(()=>expectOutfit(view.container,'jedi'));
 localStorage.setItem('cinegeek.geek.v1.viewer-b','jedi');
 const pending=deferred<ReturnType<typeof reply>>();api.rpc.mockReturnValueOnce(pending.promise);
 api.getUser.mockResolvedValue({data:{user:{id:'viewer-b'}}});
 act(()=>{authChange('SIGNED_IN',{user:{id:'viewer-b'}});view.rerender(app('viewer-b'));});
 expectOutfit(view.container,'classic');
 await waitFor(()=>expect(api.rpc).toHaveBeenCalledTimes(2));
 await act(async()=>pending.resolve(reply(planFixture('free','viewer-b'))));
 expectOutfit(view.container,'classic');expect(screen.getByTestId('plan').textContent).toBe('viewer-b:free');
});

it('drops a queued token refresh when sign-out happens before it starts',async()=>{
 const view=render(app());await waitFor(()=>expectOutfit(view.container,'jedi'));
 const reads=api.getUser.mock.calls.length;
 await act(async()=>{authChange('TOKEN_REFRESHED',{user:{id:'viewer-a'}});authChange('SIGNED_OUT',null);});
 expectOutfit(view.container,'classic');
 expect(api.getUser).toHaveBeenCalledTimes(reads);
 expect(screen.getByTestId('plan').textContent).toBe('unconfirmed');
});

it('clears previous access if the verified user changes before an auth notification arrives',async()=>{
 const view=render(app());await waitFor(()=>expectOutfit(view.container,'jedi'));
 const pending=deferred<ReturnType<typeof reply>>();api.rpc.mockReturnValueOnce(pending.promise);
 api.getUser.mockResolvedValue({data:{user:{id:'viewer-b'}}});
 act(()=>accountChanged());await waitFor(()=>expect(api.rpc).toHaveBeenCalledTimes(2));
 expectOutfit(view.container,'classic');expect(screen.getByTestId('plan').textContent).toBe('unconfirmed');
 await act(async()=>pending.resolve(reply(planFixture('free','viewer-b'))));
 expectOutfit(view.container,'classic');
});

it.each(['error','invalid','other-account'])('still clears access after an unverified %s response',async kind=>{
 const view=render(app());await waitFor(()=>expectOutfit(view.container,'jedi'));
 api.rpc.mockResolvedValueOnce(kind==='error'?{data:null,error:Error('Offline')}:kind==='invalid'?reply(null):reply(planFixture('annual','viewer-b')));
 act(()=>accountChanged());await waitFor(()=>expect(screen.getByTestId('plan').textContent).toBe('unconfirmed'));
 expectOutfit(view.container,'classic');
});
