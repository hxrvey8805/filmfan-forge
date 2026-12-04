// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {MemoryRouter,Route,Routes} from 'react-router-dom';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const mock=vi.hoisted(()=>({viewer:{id:'guest',is_anonymous:true,user_metadata:{}},getUser:vi.fn(),getSession:vi.fn(),updateUser:vi.fn(),refreshSession:vi.fn()}));
vi.mock('@/hooks/use-viewer-session',()=>({useViewerSession:()=>mock.viewer}));
vi.mock('@/integrations/supabase/client',()=>({supabase:{auth:mock}}));
import SaveProgress from '../src/pages/SaveProgress';
beforeEach(()=>{vi.resetAllMocks();mock.getUser.mockResolvedValue({data:{user:mock.viewer}});mock.getSession.mockResolvedValue({data:{session:{user:mock.viewer}}});});
afterEach(cleanup);
function show(){render(<MemoryRouter initialEntries={['/save-progress']}><Routes><Route path="/save-progress" element={<SaveProgress/>}/><Route path="/dashboard" element={<p>Saved library</p>}/></Routes></MemoryRouter>);}
function save(){fireEvent.change(screen.getByLabelText('Email'),{target:{value:'fixture@example.invalid'}});fireEvent.change(screen.getByLabelText('Choose a password'),{target:{value:'fixture-only-password'}});fireEvent.click(screen.getByRole('button',{name:'Save my progress'}));}
it('attaches credentials to the existing guest without creating a new identity',async()=>{
 mock.updateUser.mockResolvedValue({data:{user:{...mock.viewer,is_anonymous:false}}});show();save();
 await screen.findByText('Saved library');
 expect(mock.updateUser).toHaveBeenNthCalledWith(1,{email:'fixture@example.invalid',data:{cinegeek_guest_conversion:true}});
 expect(mock.updateUser).toHaveBeenNthCalledWith(2,{password:'fixture-only-password',data:{cinegeek_guest_conversion:false}});
});
it('keeps account creation optional and preserves existing-account sign-in',()=>{
 show();expect(screen.getByRole('link',{name:'Keep using CineGeek as a guest'}).getAttribute('href')).toBe('/dashboard?tab=profile');
 expect(screen.getByRole('link',{name:'Sign in to an existing account'}).getAttribute('href')).toBe('/auth');
});
it('waits for verified email before setting a password',async()=>{
 mock.updateUser.mockResolvedValue({data:{user:mock.viewer}});mock.refreshSession.mockResolvedValue({data:{user:mock.viewer}});show();save();
 await screen.findByRole('alert');expect(mock.updateUser).toHaveBeenCalledTimes(1);
});
it('does not set a password after the active account changes',async()=>{
 mock.updateUser.mockResolvedValue({data:{user:{...mock.viewer,is_anonymous:false}}});mock.getSession.mockResolvedValue({data:{session:{user:{id:'different'}}}});show();save();
 await screen.findByText('Your session changed. Reopen this page.');expect(mock.updateUser).toHaveBeenCalledTimes(1);
});
it('leaves the guest intact when an existing email cannot be linked',async()=>{
 mock.updateUser.mockResolvedValue({error:{code:'email_exists'}});show();save();await screen.findByRole('alert');
 await waitFor(()=>expect((screen.getByRole('button',{name:'Save my progress'}) as HTMLButtonElement).disabled).toBe(false));
 expect(mock.updateUser).toHaveBeenCalledTimes(1);expect(mock.refreshSession).not.toHaveBeenCalled();
});
