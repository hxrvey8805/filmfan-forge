/** A picker survives navigation/restarts, scoped to one account and UTC day.
 * Game eligibility and rewards remain authoritative on the server. */
export type RoundActor = { id: number; name: string; profilePath: string };
export type RoundPathStep = { type: 'actor' | 'movie' | 'tv'; id: number; name: string; image: string };
export type RoundProgress = {
  expiresAt: string;
  path: RoundPathStep[];
  view: 'filmography' | 'cast';
  phase: 'playing' | 'checking' | 'won' | 'rejected';
};
export type ActorRound = {
  day: string;
  choicesUsed: number;
  actors: [RoundActor, RoundActor];
  gameId: string | null;
  spent: boolean;
  progress?: RoundProgress;
};
const key = (userId: string) => `cinegeek:actor-connect:v1:${userId}`;
export const actorRoundDay = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);
const isActor = (value: unknown): value is RoundActor => {
  if (!value || typeof value !== 'object') return false;
  const actor = value as RoundActor;
  return Number.isSafeInteger(actor.id) && actor.id > 0 && typeof actor.name === 'string' && typeof actor.profilePath === 'string';
};
export function readActorRound(userId: string, storage: Pick<Storage, 'getItem'> = localStorage, now = Date.now(), keepPreviousDay = false): ActorRound | null {
  try {
    const value: ActorRound = JSON.parse(storage.getItem(key(userId)) ?? 'null');
    if (!value || typeof value.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.day) ||
      !Number.isFinite(Date.parse(value.day)) || (!keepPreviousDay && value.day !== actorRoundDay(now)) ||
      !Number.isInteger(value.choicesUsed) || value.choicesUsed < 1 || value.choicesUsed > 3 ||
      !Array.isArray(value.actors) || value.actors.length !== 2 || !value.actors.every(isActor) || value.actors[0].id === value.actors[1].id ||
      !(value.gameId === null || typeof value.gameId === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value.gameId)) ||
      typeof value.spent !== 'boolean' || value.spent && !value.gameId) return null;
    // A damaged progress snapshot must not replenish the valid pair allowance.
    const progress=value.progress;
    if(progress && (!Number.isFinite(Date.parse(progress.expiresAt)) ||
      !['playing','checking','won','rejected'].includes(progress.phase) || !['filmography','cast'].includes(progress.view) ||
      !Array.isArray(progress.path) || progress.path.length===0 || progress.path[0]?.type!=='actor' || progress.path[0]?.id!==value.actors[0].id ||
      !progress.path.every((step,index)=>step && ['actor','movie','tv'].includes(step.type) &&
        (index%2===0 ? step.type==='actor' : step.type!=='actor') && Number.isSafeInteger(step.id) && step.id>0 &&
        typeof step.name==='string' && typeof step.image==='string'))){delete value.progress;}
    return value;
  } catch { return null; }
}
export function saveActorRound(userId: string, round: ActorRound, storage: Pick<Storage, 'setItem'> = localStorage): void {
  // Do not start a game if its consumption cannot be saved. The caller can show
  // a retry instead of silently resetting the picker on the next launch.
  storage.setItem(key(userId), JSON.stringify(round));
}
