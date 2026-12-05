import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

type LibraryRow = Database["public"]["Tables"]["user_titles"]["Row"];

/** Read beyond the API's per-response limit. A stable ID cursor also avoids
 * skipping a later page if an earlier title is removed while loading. */
export async function readLibraryTitles(owner: string, current: () => boolean = () => true): Promise<LibraryRow[] | null> {
  const rows: LibraryRow[] = [];
  let after: string | undefined;
  let total: number | null = null;
  while (current()) {
    let query = supabase.from("user_titles").select("*", after ? undefined : { count: "exact" })
      .eq("user_id", owner).order("id", { ascending: true }).limit(500);
    if (after) query = query.gt("id", after);
    const { data, error, count } = await query;
    if (!current()) return null;
    if (error) throw error;
    if (!after) total = count;
    if (!data?.length) break;
    rows.push(...data);
    const next = data[data.length - 1].id;
    if (after && next <= after) throw Error("Library pagination did not advance");
    after = next;
    if (total !== null ? rows.length >= total : data.length < 500) break;
  }
  return current() ? rows : null;
}
