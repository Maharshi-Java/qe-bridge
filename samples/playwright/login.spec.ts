import { test, expect } from "@playwright/test";

function readField(value: unknown, keys: string[]): unknown {
  for (const key of keys) {
    if (value === null || typeof value !== "object" || !Object.hasOwn(value, key)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

test.describe("Demo login", () => {
  test("Start a guest session", async ({ request }) => {
    const url5 = new URL(String("https://demo.invalid/login"));
    const response5 = await request.post(url5.href, { data: {"mode":"guest"} });
    expect(response5.status()).toBe(200);
    const body5: unknown = await response5.json();
    expect(readField(body5, ["role"])).toEqual("guest");
  });
});
