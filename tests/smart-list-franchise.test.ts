import { expect, it } from "vitest";
import { catalogueChoices, ruleForChoice } from "../src/lib/list-catalogue";
import { interpretListName, matchesRule, type LibraryTitle, type ListRule } from "../src/lib/home-lists";
import { factsFromBindings, metadataQuery } from "../src/lib/list-metadata";
import { resolveList } from "../src/lib/list-sources";

// Public Wikidata records checked 2026-12-01 via wbgetentities. Each film has
// P179 -> Q2484680; that series has P8345 -> Q59130. No account data is stored.
// https://www.wikidata.org/wiki/Q2484680
const films: LibraryTitle[] = [
  [668, "On Her Majesty's Secret Service", 1969], // Q107894
  [253, "Live and Let Die", 1973], // Q27204: no direct character statement
  [708, "The Living Daylights", 1987], // Q272064: no direct character statement
  [658, "Goldfinger", 1964], // Q106440
  [709, "Licence to Kill", 1989], // Q309086
  [710, "GoldenEye", 1995], // Q19089
  [714, "Tomorrow Never Dies", 1997], // Q207916
].map(([id, title, year]) => ({ id: Number(id), title: String(title), year: Number(year), type: "movie", posterPath: "" }));
const other: LibraryTitle = { id: 4836, title: "Layer Cake", year: 2004, type: "movie", posterPath: "" }; // Q969059: no series/franchise
const row = (id: number, entity: string, value: string, field = "topic") => ({ id: { value: String(id) }, field: { value: field }, entity: { value: "http://www.wikidata.org/entity/" + entity }, value: { value } });
const facts = factsFromBindings("movie", [...films, other].map(t => t.id), [
  ...films.flatMap(t => [row(t.id, "Q2484680", "James Bond"), row(t.id, "Q59130", "James Bond")]),
  row(other.id, "Q959790", "crime film"), row(other.id, "Q4547", "Daniel Craig", "actor"),
]);

it("requests explicit series, franchise and direct-character connections without inferring from cast", () => {
  const query = metadataQuery("movie", films.map(t => t.id), ["topic"])!;
  expect(query).toContain("wdt:P179+");
  expect(query).toContain("wdt:P179*/wdt:P8345");
  expect(query).toContain("|wdt:P674)");
  expect(query).not.toMatch(/wdt:P161|wdt:P361|wdt:P155|wdt:P179\*\/wdt:P674/);
  expect(query).not.toMatch(/Q2484680|Q59130|James Bond/); // Same relationships work for other series.
  expect(metadataQuery("movie", [1], ["actor"])).not.toContain("wdt:P179");
});

it.each([undefined, "Q2484680", "Q59130"])("matches all seven recorded Bond series entries for a label or pinned series/franchise: %s", entityId => {
  const rule: ListRule = { kind: "topic", value: "James Bond", scope: "movie", ...(entityId ? { entityId } : {}) };
  expect(films.filter(t => matchesRule(t, facts.get("movie:" + t.id), rule))).toEqual(films);
  expect(matchesRule(other, facts.get("movie:" + other.id), rule)).toBe(false);
  expect(matchesRule({ ...films[0], type: "tv" }, facts.get("movie:" + films[0].id), rule)).toBe(false);
  // A user-selected book series remains distinct; labels do not override IDs.
  expect(matchesRule(films[0], facts.get("movie:" + films[0].id), { ...rule, entityId: "Q844" })).toBe(false);
});

it("keeps the film-series meaning visible despite broad name-search results", () => {
  // Order returned by wbsearchentities for 'james bond', 2026-12-01.
  const options = catalogueChoices({ search: [
    { id: "Q844", label: "James Bond", description: "series of books about a British spy" },
    { id: "Q2009573", label: "James Bond", description: "secret agent, invented by novellist Ian Fleming" },
    { id: "Q241031", label: "James Bond", description: "American ornithologist" },
    { id: "Q2635372", label: "James Bond", description: "video game franchise" },
    { id: "Q108657299", label: "James Bond", description: "radiology researcher at Yale" },
    { id: "Q18377890", label: "James Bond", description: "Canadian football player" },
    { id: "Q116475782", label: "James Bond", description: "rugby league footballer" },
    { id: "Q2484680", label: "James Bond", description: "film series" },
  ] });
  expect(options).toHaveLength(6);
  expect(options[0]).toMatchObject({ id: "Q2484680", roles: ["topic"] });
  const lookup = interpretListName("James Bond").lookup!;
  const rule = ruleForChoice(options[0], "topic", lookup);
  const resolved = interpretListName("James Bond", { term: lookup.term, field: lookup.field, rule }).rule!;
  expect(resolved).toMatchObject({ entityId: "Q2484680" });
  expect(films.every(t => matchesRule(t, facts.get("movie:" + t.id), resolved))).toBe(true);
});

it("still respects the selected source and a year restriction for franchise matches", () => {
  const chosen = [films[5], other];
  const list = { id: "bond", name: "Bond", mode: "smart" as const, sources: ["watch"], rule: { kind: "all" as const, rules: [
    { kind: "topic" as const, value: "James Bond", scope: "movie" as const },
    { kind: "year" as const, from: 1990, to: 1999, scope: "movie" as const },
  ], scope: "movie" as const } };
  const result = resolveList(list, new Map([["watch", { id: "watch", name: "Watch list", mode: "shelf", titles: chosen }]]), [...films, other], facts);
  expect(result.candidates.filter(c => c.verified).map(c => c.title)).toEqual([films[5]]);
});
