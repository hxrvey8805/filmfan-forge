// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("@/integrations/supabase/client", async () => import("../src/preview/client"));
import { supabase } from "../src/preview/client";
import { readLibraryTitles } from "../src/lib/library-read";
let owner: string;
beforeEach(async () => {
  owner = (await supabase.auth.signInWithPassword()).data.user.id;
  await supabase.from("user_titles").delete().eq("user_id", owner);
});
afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });
it("loads all 1,205 titles with stable pages and excludes another account's rows", async () => {
  await supabase.from("user_titles").insert(Array.from({ length: 1205 }, (_, i) => ({
    id: String(i).padStart(5, "0"), user_id: owner, title_id: i + 1, type: "movie", title: "Film " + i, list_type: "watchlist",
  })));
  await supabase.from("user_titles").insert({ id: "other", user_id: "another", title_id: 9000, type: "movie", list_type: "watchlist" });
  const query = vi.spyOn(supabase, "from");
  const rows = await readLibraryTitles(owner);
  expect(rows).toHaveLength(1205); expect(new Set(rows?.map(row => row.id)).size).toBe(1205);
  expect(rows?.every(row => row.user_id === owner)).toBe(true);
  expect(query).toHaveBeenCalledTimes(3);
});
it("abandons a superseded read without returning a partial library", async () => {
  await supabase.from("user_titles").insert({ id: "first", user_id: owner, title_id: 1, type: "movie", list_type: "watchlist" });
  let checks = 0;
  expect(await readLibraryTitles(owner, () => ++checks < 2)).toBeNull();
});
