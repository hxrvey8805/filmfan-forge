import { useEffect, useMemo, useRef, useState } from "react";
import { titleKey, type LibraryTitle, type MetadataField } from "@/lib/home-lists";
import { cachedListMetadata, listMetadata, type ListMetadataResult } from "@/lib/list-metadata";

export function useListMetadata(titles: LibraryTitle[], fields: MetadataField[], refresh: string, priority: "foreground" | "background" = "foreground") {
  // Reordering posters or editing a list name must not restart catalogue requests.
  const key = JSON.stringify({
    fields: [...new Set(fields)].sort(),
    titles: [...new Map(titles.map(t => [titleKey(t), { id: t.id, type: t.type }])).values()]
      .sort((a, b) => titleKey(a).localeCompare(titleKey(b))),
  });
  const query = useMemo(() => {
    const parsed = JSON.parse(key) as { fields: MetadataField[]; titles: Pick<LibraryTitle, "id" | "type">[] };
    return { fields: parsed.fields, titles: parsed.titles.map(t => ({ ...t, title: "", posterPath: "" })) };
  }, [key]);
  const previous = useRef(new Set<string>());
  const [attempt, retry] = useState(0);
  const [state, setState] = useState(() => ({ key, facts: cachedListMetadata(query.titles, query.fields), failed: false, pending: true }));
  useEffect(() => {
    const controller = new AbortController();
    // New additions go first if an older part of the library is still uncached.
    const candidates = [...query.titles].sort((a, b) => Number(previous.current.has(titleKey(a))) - Number(previous.current.has(titleKey(b))));
    previous.current = new Set(query.titles.map(titleKey));
    let timer: ReturnType<typeof setTimeout> | undefined;
    let busy = false, failed = false, retryAt = 0;
    const publish = (value: ListMetadataResult, pending: boolean) => {
      if (!controller.signal.aborted) setState({ key, ...value, pending });
    };
    async function run(automaticRetry: boolean) {
      if (busy || controller.signal.aborted) return;
      clearTimeout(timer);
      busy = true;
      publish({ facts: cachedListMetadata(candidates, query.fields), failed: false }, true);
      try {
        const value = await listMetadata(candidates, controller.signal, query.fields, priority === "foreground" ? progress => publish(progress, true) : undefined, priority);
        failed = value.failed;
        retryAt = value.retryAt ?? 0;
        publish(value, false);
      } catch {
        failed = true;
        publish({ facts: cachedListMetadata(candidates, query.fields), failed: true }, false);
      } finally { busy = false; }
      // One bounded retry for a transient failure; no AI calls or polling loop.
      if (failed && automaticRetry && !controller.signal.aborted) timer = setTimeout(() => void run(false), Math.max(3000, retryAt - Date.now()));
    }
    const resume = () => { if (failed && Date.now() >= retryAt && document.visibilityState === "visible") void run(false); };
    window.addEventListener("online", resume);
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    void run(true);
    return () => { controller.abort(); clearTimeout(timer); window.removeEventListener("online", resume); window.removeEventListener("focus", resume); document.removeEventListener("visibilitychange", resume); };
  }, [key, query, attempt, refresh, priority]);
  return {
    facts: state.key === key ? state.facts : cachedListMetadata(query.titles, query.fields),
    pending: state.key !== key || state.pending,
    failed: state.key === key && state.failed,
    retry: () => retry(n => n + 1),
  };
}
