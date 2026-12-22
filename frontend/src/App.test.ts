import { describe, expect, it } from "vitest";
import { trainedSpells } from "./App";

describe("built-in spell choices", () => {
  it("lists incendio and specialis_revelio with no duplicate entries", () => {
    expect(trainedSpells).toContain("incendio");
    expect(trainedSpells).toContain("specialis_revelio");
    expect(new Set(trainedSpells).size).toBe(trainedSpells.length);
  });
});

