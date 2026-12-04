// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { FocusRoom } from '../src/components/FocusRoom';

const rewards=vi.hoisted(()=>({start:vi.fn(),end:vi.fn()}));
vi.mock('@/lib/watch-focus',()=>({iosWatchFocus:null,watchFocusReady:undefined}));
vi.mock('@/lib/focus-rewards',()=>({startFocusReward:rewards.start,endFocusReward:rewards.end}));
afterEach(()=>{cleanup();localStorage.clear();vi.clearAllMocks();});

it('does not offer Timer only or create an XP session when native blocking is unavailable',async()=>{
 const target={mediaType:'movie' as const,titleId:98,season:0,episode:0};
 const view=render(<FocusRoom title="Film" episodeLabel="Movie" active={false} validPosition target={target} runtimeMinutes={90}/>);
 expect(screen.queryByRole('button',{name:'Timer only'})).toBeNull();
 expect(screen.getByText(/Use CineGeek on iPhone or iPad/)).toBeTruthy();
 view.rerender(<FocusRoom title="Film" episodeLabel="Movie" active validPosition target={target} runtimeMinutes={90}/>);
 const start=screen.getByRole('button',{name:'Start focus'}) as HTMLButtonElement;
 const lamp=screen.getByRole('button',{name:'Start focus with lamp cord'}) as HTMLButtonElement;
 expect(start.disabled).toBe(true);expect(lamp.disabled).toBe(true);
 await act(async()=>{fireEvent.click(start);fireEvent.click(lamp);});
 expect(rewards.start).not.toHaveBeenCalled();expect(rewards.end).not.toHaveBeenCalled();
 expect(screen.queryByRole('button',{name:'End focus'})).toBeNull();
});
