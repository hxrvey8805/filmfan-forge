// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import PosterRow from '../src/components/PosterRow';
import { toast } from 'sonner';

vi.mock('@/components/ui/carousel', () => ({
  Carousel: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  CarouselContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  CarouselItem: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
afterEach(cleanup);
const item = { id: 1, title: 'A film', type: 'movie' as const, posterPath: '' };
it('opens a title directly, without an invisible remove action over its poster', () => {
  const open = vi.fn(); const remove = vi.fn();
  render(<PosterRow title="Watch List" items={[item]} onPosterClick={open} onDeleteClick={remove} />);
  fireEvent.click(screen.getByRole('button', { name: 'Open A film' }));
  expect(open).toHaveBeenCalledWith(item);
  expect(remove).not.toHaveBeenCalled();
  expect(screen.queryByText('Remove from Watch List')).toBeNull();
  expect(screen.getByRole('button', { name: 'Options for A film' })).toBeTruthy();
});
it('does not display a percentage for unknown or malformed progress', () => {
  const { container, rerender } = render(<PosterRow title="Watching" items={[{ ...item, progress: null as unknown as number }]} onPosterClick={() => {}} />);
  expect(container.textContent).not.toContain('%');
  rerender(<PosterRow title="Watching" items={[{ ...item, progress: Number.NaN }]} onPosterClick={() => {}} />);
  expect(container.textContent).not.toContain('%');
  rerender(<PosterRow title="Watching" items={[{ ...item, progress: 0 }]} onPosterClick={() => {}} />);
  expect(container.textContent).toContain('0%');
});

it('keeps cards visible and prevents duplicate manual refreshes until the list finishes loading', async () => {
  let finish!: () => void;
  const refresh = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  render(<PosterRow title="Watch List" items={[item]} onPosterClick={() => {}} onRefresh={refresh} onAddClick={() => {}} filterValue="movie" onFilterChange={() => {}} />);
  const button = screen.getByRole('button', { name: 'Refresh Watch List' });
  fireEvent.click(button); fireEvent.click(button);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect((button as HTMLButtonElement).disabled).toBe(true);
  expect(button.getAttribute('aria-busy')).toBe('true');
  expect(screen.getByRole('button', { name: 'Open A film' })).toBeTruthy();
  await act(async () => finish());
  expect((button as HTMLButtonElement).disabled).toBe(false);
  expect(button.getAttribute('aria-busy')).toBe('false');
});
it('retains the list and allows retry after a refresh fails', async () => {
  const error = vi.spyOn(toast, 'error').mockImplementation(() => 1);
  const refresh = vi.fn().mockRejectedValueOnce(Error('Offline')).mockResolvedValue(undefined);
  render(<PosterRow title="Watch List" items={[item]} onPosterClick={() => {}} onRefresh={refresh} />);
  const button = screen.getByRole('button', { name: 'Refresh Watch List' });
  await act(async () => fireEvent.click(button));
  expect(error).toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Open A film' })).toBeTruthy();
  expect((button as HTMLButtonElement).disabled).toBe(false);
  await act(async () => fireEvent.click(button));
  expect(refresh).toHaveBeenCalledTimes(2);
  error.mockRestore();
});
