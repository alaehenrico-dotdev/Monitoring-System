import { beforeEach, describe, expect, it } from "vitest";
import { moveStagedEdits } from "./useCarryEditsToDate";

const FROM = "ala-eh-pending:online:2026-12-01:NIGHT";
const TO = "ala-eh-pending:online:2026-12-02:NIGHT";
const EXTRA_FROM = "ala-eh-extracols:online:2026-12-01:NIGHT";
const EXTRA_TO = "ala-eh-extracols:online:2026-12-02:NIGHT";
const put = (key: string, value: unknown) => sessionStorage.setItem(key, JSON.stringify(value));
const get = (key: string) => JSON.parse(sessionStorage.getItem(key) ?? "null") as unknown;

beforeEach(() => sessionStorage.clear());

describe("moving staged edits to another date", () => {
  it("takes the added columns along with the amounts typed into them", () => {
    put(FROM, { 1: { productionIn__x1: 4, productionIn__x2: 5, productionIn: 9 } });
    put(EXTRA_FROM, { productionIn: [1, 2], rts: [1] });
    put(EXTRA_TO, { productionIn: [3] });
    moveStagedEdits(FROM, TO);
    expect(get(TO)).toEqual({ 1: { productionIn__x1: 4, productionIn__x2: 5, productionIn: 9 } });
    expect(get(EXTRA_TO)).toEqual({ productionIn: [1, 2, 3] });
    expect(get(FROM)).toBeNull();
    expect(get(EXTRA_FROM)).toBeNull();
  });

  it("moves only the total where the amounts do not add up to it", () => {
    // Product 1: +1 (3) is saved on the old date and was not edited, so only +2 is staged. Product 2:
    // its saved figure was put in the new column, but nothing about it changed.
    put(FROM, { 1: { rts__x2: 6, rts: 9 }, 2: { rts__x1: 6 } });
    put(EXTRA_FROM, { rts: [1, 2] });
    moveStagedEdits(FROM, TO);
    expect(get(TO)).toEqual({ 1: { rts: 9 } });
    expect(get(EXTRA_TO)).toBeNull();
  });

  it("keeps what was already staged on the new date", () => {
    put(FROM, { 1: { rts: 2 } });
    put(TO, { 1: { rts: 1, productionIn: 3 }, 5: { rts: 7 } });
    moveStagedEdits(FROM, TO);
    expect(get(TO)).toEqual({ 1: { rts: 2, productionIn: 3 }, 5: { rts: 7 } });
  });
});
