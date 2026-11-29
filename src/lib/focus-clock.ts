import {iosWatchFocus} from './watch-focus';
// Native continuous time advances while iOS sleeps and is unaffected by Date changes.
export async function focusNow():Promise<number> {
  const value=iosWatchFocus?.readClock ? (await iosWatchFocus.readClock()).milliseconds : performance.now();
  if(!Number.isFinite(value)||value<0)throw Error('Couldn’t read the Focus timer. Please try again.');
  return value;
}
