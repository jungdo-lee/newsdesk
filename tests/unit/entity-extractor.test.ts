import { describe, it, expect } from "vitest";
import { extractEntities } from "../../src/processor/entity-extractor.js";

describe("entity-extractor", () => {
  it("should extract organizations", () => {
    const entities = extractEntities("The Federal Reserve and ECB discussed policy coordination");
    expect(entities.organizations).toContain("Federal Reserve");
    expect(entities.organizations).toContain("ECB");
  });

  it("should extract economic indicators", () => {
    const entities = extractEntities("GDP growth and CPI data were released showing inflation rate changes");
    expect(entities.indicators).toContain("GDP");
    expect(entities.indicators).toContain("CPI");
    expect(entities.indicators).toContain("inflation rate");
  });

  it("should extract persons", () => {
    const entities = extractEntities("Chair Powell and President Lagarde held a joint press conference");
    expect(entities.persons).toContain("Powell");
    expect(entities.persons).toContain("Lagarde");
  });

  it("should extract percentages", () => {
    const entities = extractEntities("Rates rose by 0.25% while inflation was at 3.5%");
    expect(entities.percentages).toContain("0.25%");
    expect(entities.percentages).toContain("3.5%");
  });

  it("should extract dollar amounts", () => {
    const entities = extractEntities("The package is worth $2 billion and includes $500 million in grants");
    expect(entities.amounts).toContain("$2 billion");
    expect(entities.amounts).toContain("$500 million");
  });

  it("should extract quarter references", () => {
    const entities = extractEntities("Performance improved in Q1 2024 compared to Q4 2023");
    expect(entities.quarters).toContain("Q1 2024");
    expect(entities.quarters).toContain("Q4 2023");
  });

  it("should return empty arrays for no matches", () => {
    const entities = extractEntities("The weather is nice today");
    expect(entities.organizations).toHaveLength(0);
    expect(entities.indicators).toHaveLength(0);
    expect(entities.persons).toHaveLength(0);
  });
});
