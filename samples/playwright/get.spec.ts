import { test, expect } from "@playwright/test";

function readField(value: unknown, keys: string[]): unknown {
  for (const key of keys) {
    if (value === null || typeof value !== "object" || !Object.hasOwn(value, key)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

test.describe("Read demo items", () => {
  test("Read one item", { tag: ["@api","@read","@smoke"] }, async ({ request }) => {
    const url9 = new URL(String("https://demo.invalid"));
    url9.pathname = url9.pathname.replace(/\/$/, "") + "/" + [encodeURIComponent(String("items")), encodeURIComponent(String(1))].join("/");
    const response9 = await request.get(url9.href);
    expect(response9.status()).toBe(200);
    const body9: unknown = await response9.json();
    expect(readField(body9, ["id"])).toEqual(1);
  });
});
