import { titleKey, type LibraryTitle, type TitleFacts, type MetadataField, type FactField } from "./home-lists";
import { catalogueReleaseDate } from "./list-release";
import { readStoredListFacts, writeStoredListFacts, type StoredListFacts } from "./list-metadata-store";

const cache = new Map<string, StoredListFacts>();
const restoring = new Map<string, Promise<void>>();
const cacheKey = (title: Pick<LibraryTitle, "type" | "id">, field: MetadataField) => titleKey(title) + ":" + field;
function fresh(key: string) {
  const row = cache.get(key);
  if (row && row.until > Date.now()) return row;
  cache.delete(key);
}
async function restoreFacts(titles: LibraryTitle[], fields: MetadataField[]) {
  const keys = [...new Set(titles.flatMap(t => fields.map(field => cacheKey(t, field))))].filter(key => !fresh(key));
  const waiting = new Set(keys.flatMap(key => restoring.get(key) ?? []));
  const missing = keys.filter(key => !restoring.has(key));
  if (missing.length) {
    const work = readStoredListFacts(missing).then(rows => {
      for (const row of rows) if (!fresh(row.key)) cache.set(row.key, row);
    }).catch(() => { /* Storage failure must not prevent a catalogue lookup. */ }).finally(() => {
      for (const key of missing) restoring.delete(key);
    });
    for (const key of missing) restoring.set(key, work);
    waiting.add(work);
  }
  await Promise.all(waiting);
}
type Priority = "foreground" | "background";
type Job = { promise: Promise<void>; promote: () => void };
const pending = new Map<string, Job>();
const queue: { run: () => void; priority: Priority }[] = [];
let running = 0;
let retryAfter = 0;
// Bound catalogue traffic across open lists and background checks together.
function schedule(work: () => Promise<void>, priority: Priority): Job {
  let entry: typeof queue[number];
  const promise = new Promise<void>((resolve, reject) => {
    entry = { priority, run: () => {
      running++;
      void work().then(resolve, reject).finally(() => { running--; drain(); });
    } };
    queue.push(entry);
    drain();
  });
  return { promise, promote: () => { entry.priority = "foreground"; } };
}
function drain() {
  while (running < 2 && queue.length) {
    const foreground = queue.findIndex(job => job.priority === "foreground");
    queue.splice(foreground < 0 ? 0 : foreground, 1)[0].run();
  }
}
const fieldSet = (fields: MetadataField[]) => [...new Set(fields)].sort();

export function cachedListMetadata(titles: LibraryTitle[], requested: MetadataField[]) {
  const fields = fieldSet(requested);
  const facts = new Map<string, TitleFacts>();
  for (const title of titles) {
    const result: TitleFacts = { directors: [], genres: [], minutes: [], entities: {} };
    let found = false;
    for (const field of fields) {
      const item = fresh(cacheKey(title, field));
      if (!item) continue;
      found = true;
      if (field === "runtime") result.minutes = item.facts.minutes;
      else if (field === "release") result.releaseDates = item.facts.releaseDates;
      else {
        result[fieldKeys[field]] = item.facts[fieldKeys[field]] ?? [];
        result.entities![field] = item.facts.entities?.[field] ?? [];
      }
    }
    if (found) facts.set(titleKey(title), result);
  }
  return facts;
}
export type ListMetadataResult = { facts: Map<string, TitleFacts>; failed: boolean; retryAt?: number };
interface Cell { value: string }
type Binding = Partial<Record<"id" | "field" | "value" | "entity" | "amount" | "unit" | "date" | "precision", Cell>>;
const paths: Record<FactField, string> = {
  director: "wdt:P57", actor: "wdt:P161", country: "wdt:P495", language: "wdt:P364", studio: "wdt:P272",
  // Anime can be a class, not a genre. Follow subclasses for narrow categories as well.
  genre: "(wdt:P136|wdt:P31)/wdt:P279*",
  // A named story can be recorded as a series, franchise or character instead
  // of a main subject. Read explicit relationships, never infer them from cast.
  // Characters are direct: a series' entire cast need not appear in each film.
  topic: "((wdt:P921|wdt:P136)/wdt:P279*|wdt:P179+|wdt:P179*/wdt:P8345|wdt:P674)",
};
const fieldKeys = { director: "directors", genre: "genres", actor: "actors", country: "countries", language: "languages", studio: "studios", topic: "topics" } as const;
function fieldFacts(facts: TitleFacts, field: MetadataField): TitleFacts {
  const result: TitleFacts = { directors: [], genres: [], minutes: [], entities: {} };
  if (field === "runtime") result.minutes = facts.minutes;
  else if (field === "release") result.releaseDates = facts.releaseDates;
  else { result[fieldKeys[field]] = facts[fieldKeys[field]] ?? []; result.entities![field] = facts.entities?.[field] ?? []; }
  return result;
}
export function metadataQuery(type: LibraryTitle["type"], ids: number[], fields: MetadataField[]) {
  const safeIds = [...new Set(ids.filter(id => Number.isSafeInteger(id) && id > 0))];
  const branches = [...new Set(fields)].flatMap(field => {
    if (field === "runtime") return type === "movie" ? [`{ BIND("runtime" AS ?field) ?work p:P2047 ?statement . ?statement a wikibase:BestRank ; psv:P2047 ?duration . ?duration wikibase:quantityAmount ?amount ; wikibase:quantityUnit ?unit . }`] : [];
    if (field === "release") {
      const properties = type === "tv" ? ["P577", "P580"] : ["P577"];
      return properties.map(property => `{ BIND("release" AS ?field) ?work p:${property} ?statement . ?statement wikibase:rank ?rank ; psv:${property} ?release . FILTER(?rank != wikibase:DeprecatedRank) ?release wikibase:timeValue ?date ; wikibase:timePrecision ?precision ; wikibase:timeCalendarModel wd:Q1985727 . }`);
    }
    if (!(field in paths)) return [];
    return [`{ BIND("${field}" AS ?field) ?work ${paths[field]} ?entity . OPTIONAL { ?entity rdfs:label ?value . FILTER(LANG(?value)="en") } }`];
  });
  if (!safeIds.length || !branches.length) return null;
  // UNION avoids multiplying every cast member by every genre and runtime.
  return `SELECT DISTINCT ?id ?field ?value ?entity ?amount ?unit ?date ?precision WHERE {
    VALUES ?id { ${safeIds.map(id => '"' + id + '"').join(" ")} }
    ?work wdt:${type === "movie" ? "P4947" : "P4983"} ?id .
    ${branches.join(" UNION ")}
  }`;
}

export function factsFromBindings(type: LibraryTitle["type"], ids: number[], rows: Binding[]) {
  const result = new Map<string, TitleFacts>(ids.map(id => [type + ":" + id, { directors: [], genres: [], minutes: [], entities: {} }]));
  for (const row of rows) {
    const facts = result.get(type + ":" + row.id?.value);
    if (!facts) continue;
    const field = row.field?.value;
    if (field && Object.prototype.hasOwnProperty.call(fieldKeys, field)) {
      const kind = field as FactField, key = fieldKeys[kind];
      const values = facts[key] ?? (facts[key] = []);
      if (row.value && !values.includes(row.value.value)) values.push(row.value.value);
      const id = row.entity?.value.split("/").pop();
      if (id && /^Q\d+$/.test(id)) {
        const entities = facts.entities![kind] ?? (facts.entities![kind] = []);
        if (!entities.includes(id)) entities.push(id);
      }
    }
    if (field === "runtime" && row.amount && row.unit) {
      const factor = { Q7727: 1, Q11574: 1 / 60, Q25235: 60 }[row.unit.value.split("/").pop()!];
      const n = Number(row.amount.value) * (factor ?? 0);
      if (Number.isFinite(n) && n > 0 && !facts.minutes.includes(n)) facts.minutes.push(n);
    }
    if (field === "release" && row.date && row.precision) {
      const release = catalogueReleaseDate(row.date.value, Number(row.precision.value));
      const releases = facts.releaseDates ?? (facts.releaseDates = []);
      if (release && !releases.some(r => r.date === release.date && r.precision === release.precision)) releases.push(release);
    }
  }
  return result;
}

// Only public catalogue IDs are sent. No list names, account IDs or watch progress.
class CatalogueTimeoutError extends Error {}
async function loadBatch(type: LibraryTitle["type"], ids: number[], fields: MetadataField[]) {
  const query = metadataQuery(type, ids, fields);
  if (!query) return;
  if (retryAfter > Date.now()) throw Error("Catalogue is temporarily unavailable");
  retryAfter = 0;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 18000);
  try {
    const response = await fetch("https://query.wikidata.org/sparql?" + new URLSearchParams({ query, format: "json" }), {
      signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer",
    });
    if (!response.ok) {
      if (response.status === 429 || response.status === 503 || response.status === 504) {
        const header = response.headers.get("Retry-After");
        const seconds = header && /^\d+$/.test(header.trim()) ? Number(header) : null;
        const until = seconds !== null ? Date.now() + seconds * 1000 : header ? Date.parse(header) : NaN;
        // Honour service backoff across every list, including queued checks.
        const fallback = response.status === 429 ? Date.now() + 60_000 : 0;
        retryAfter = Math.max(retryAfter, Number.isFinite(until) ? until : fallback);
      }
      if (response.status === 504) throw new CatalogueTimeoutError("Catalogue query timed out");
      throw Error("Could not load title details");
    }
    const rows = (await response.json()).results?.bindings;
    if (!Array.isArray(rows)) throw Error("Invalid title details");
    const result = factsFromBindings(type, ids, rows);
    const saved: StoredListFacts[] = [];
    for (const [key, facts] of result) for (const field of fields) {
      const known = field === "runtime" ? facts.minutes.length : field === "release" ? facts.releaseDates?.length
        : (facts[fieldKeys[field]]?.length || facts.entities?.[field]?.length);
      // Release schedules change frequently. Empty catalogue results are unknown,
      // not a confirmed non-match, and get another chance much sooner.
      const ttl = !known ? 300_000 : field === "release" ? 3_600_000 : 86_400_000;
      const row = { key: key + ":" + field, field, facts: fieldFacts(facts, field), until: Date.now() + ttl };
      cache.set(row.key, row); saved.push(row);
    }
    await writeStoredListFacts(saved);
  } finally {
    clearTimeout(timeout);
  }
}

async function loadRecoveringBatch(type: LibraryTitle["type"], ids: number[], fields: MetadataField[]) {
  try { await loadBatch(type, ids, fields); }
  catch (error) {
    // Expensive catalogue joins can time out for a large batch. Retry smaller
    // pieces once; don't rerun the same expensive query or bypass rate limits.
    const timeout = error instanceof CatalogueTimeoutError || (error instanceof Error && error.name === "AbortError");
    if (!timeout || ids.length <= 5 || retryAfter > Date.now()) throw error;
    let failure: unknown;
    for (let i = 0; i < ids.length; i += 5) {
      try { await loadBatch(type, ids.slice(i, i + 5), fields); }
      catch (error) { failure = error; if (retryAfter > Date.now()) break; }
    }
    if (failure) throw failure;
  }
}

async function requestBatch(type: LibraryTitle["type"], ids: number[], fields: MetadataField[], priority: Priority, settled: (failed: boolean) => void) {
  const keys = ids.flatMap(id => fields.map(field => cacheKey({type, id}, field)));
  const waiting = new Set(keys.flatMap(key => pending.get(key) ?? []));
  if (priority === "foreground") for (const job of waiting) job.promote();
  const groups = new Map<string, { ids: number[]; fields: MetadataField[] }>();
  for (const id of ids) {
    const missing = fields.filter(field => !pending.has(cacheKey({type, id}, field)) && !fresh(cacheKey({type, id}, field)));
    if (!missing.length) continue;
    const key = missing.join(","), group = groups.get(key) ?? { ids: [], fields: missing };
    group.ids.push(id); groups.set(key, group);
  }
  for (const group of groups.values()) {
    const freshKeys = group.ids.flatMap(id => group.fields.map(field => cacheKey({type, id}, field)));
    const job = schedule(() => loadRecoveringBatch(type, group.ids, group.fields), priority);
    job.promise = job.promise.finally(() => {
      for (const key of freshKeys) if (pending.get(key) === job) pending.delete(key);
    });
    for (const key of freshKeys) pending.set(key, job);
    waiting.add(job);
  }
  // A newly added title can finish before an older shared request. Publish it
  // immediately, and still wait for every request if one of them fails.
  const results = await Promise.allSettled([...waiting].map(job => job.promise.then(
    () => settled(false), error => { settled(true); throw error; },
  )));
  if (results.some(result => result.status === "rejected")) throw Error("Could not load some title details");
}

function untilCancelled<T>(work: Promise<T>, signal: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const cancel = () => reject(new DOMException("List closed", "AbortError"));
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) cancel();
    void work.then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel));
  });
}

export async function listMetadata(titles: LibraryTitle[], signal: AbortSignal, requested: MetadataField[] = ["director", "genre", "runtime"], onProgress?: (result: ListMetadataResult) => void, priority: Priority = "foreground"): Promise<ListMetadataResult> {
  const fields = fieldSet(requested);
  let failed = false;
  const snapshot = (): ListMetadataResult => ({ facts: cachedListMetadata(titles, fields), failed, ...(failed && retryAfter > Date.now() ? { retryAt: retryAfter } : {}) });
  if (signal.aborted) throw new DOMException("List closed", "AbortError");
  onProgress?.(snapshot());
  if (!fields.length) return snapshot();
  await untilCancelled(restoreFacts(titles, fields), signal);
  onProgress?.(snapshot());
  const batches: { type: LibraryTitle["type"]; ids: number[] }[] = [];
  for (const type of ["movie", "tv"] as const) {
    const ids = [...new Set(titles.filter(t => t.type === type && Number.isSafeInteger(t.id) && t.id > 0 && fields.some(field => !fresh(cacheKey(t, field)))).map(t => t.id))];
    for (let i = 0; i < ids.length; i += 20) batches.push({ type, ids: ids.slice(i, i + 20) });
  }
  if (batches.length && retryAfter > Date.now()) { failed = true; return snapshot(); }
  let next = 0;
  async function worker() {
    while (next < batches.length) {
      if (signal.aborted) throw new DOMException("List closed", "AbortError");
      const batch = batches[next++];
      // Public lookups already in flight finish into the shared cache. Closing or
      // refreshing one list must not cancel another list's identical lookup.
      try { await untilCancelled(requestBatch(batch.type, batch.ids, fields, priority, batchFailed => {
        if (signal.aborted) return;
        failed ||= batchFailed;
        onProgress?.(snapshot());
      }), signal); }
      catch (error) { if (signal.aborted) throw error; failed = true; }
      if (signal.aborted) throw new DOMException("List closed", "AbortError");
    }
  }
  await Promise.all([worker(), worker()]);
  return snapshot();
}
