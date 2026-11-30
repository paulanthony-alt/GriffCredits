import { describe, expect, it } from "vitest";
import { byName, findSameName, nameCounts, nameKey } from "../src/names";

const sorted = (...names: string[]) => names.map((name) => ({ name })).sort(byName).map((n) => n.name);

describe("byName", () => {
  it("slots a new name into A–Z order", () => {
    expect(sorted("Jill", "Brian", "Dave", "Cameron")).toEqual(["Brian", "Cameron", "Dave", "Jill"]);
  });

  it("ignores capitals", () => {
    expect(sorted("Jill", "Brian", "Dave", "cameron", "adam")).toEqual(["adam", "Brian", "cameron", "Dave", "Jill"]);
  });

  it("ignores accents and stray spaces, and orders numbers naturally", () => {
    expect(sorted("Zoe", " Émile", "Eddie")).toEqual(["Eddie", " Émile", "Zoe"]);
    expect(sorted("Table 10", "Table 2")).toEqual(["Table 2", "Table 10"]);
  });
});

describe("duplicate names", () => {
  const people = [
    { id: "1", name: "Dave Smith" },
    { id: "2", name: "  dave   SMITH " },
    { id: "3", name: "Émile Laurent" },
    { id: "4", name: "Dave Smithson" },
  ];

  it("matches names regardless of capitals, accents and spacing", () => {
    expect(nameKey("  Davé   SMITH ")).toBe("dave smith");
    expect(findSameName(people, "DAVE smith").map((p) => p.id)).toEqual(["1", "2"]);
    expect(findSameName(people, "emile laurent").map((p) => p.id)).toEqual(["3"]);
  });

  it("doesn't match similar-but-different names, blanks, or the person being renamed", () => {
    expect(findSameName(people, "Dave Smit")).toEqual([]);
    expect(findSameName(people, "   ")).toEqual([]);
    expect(findSameName(people, "Dave Smith", "1").map((p) => p.id)).toEqual(["2"]);
  });

  it("counts how many share each name", () => {
    const counts = nameCounts(people);
    expect(counts.get("dave smith")).toBe(2);
    expect(counts.get("dave smithson")).toBe(1);
  });
});
