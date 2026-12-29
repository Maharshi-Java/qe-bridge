// INCOMPLETE: review conversion warnings. Affected tests are skipped.
import { test, expect } from "@playwright/test";

async function checkContainedObject(
  actual: unknown, check: (candidate: unknown, exact: boolean) => Promise<void>,
) {
  if (!Array.isArray(actual)) return check(actual, false);
  // An array must contain a whole matching element, not a subset of its keys.
  let failure: unknown = new Error("Expected a matching array element");
  for (const item of actual) {
    try {
      await check(item, true);
      return;
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}

function readField(value: unknown, keys: string[]): unknown {
  for (const key of keys) {
    if (value === null || typeof value !== "object" || !Object.hasOwn(value, key)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

test.describe("Review", () => {
  test.skip("Mixed checks", async ({ request }) => {
    const url4 = new URL(String("https://demo.invalid"));
    const response4 = await request.get(url4.href);
    const body4: unknown = await response4.json();
    await checkContainedObject(body4, async (candidate, exact) => {
      expect(Object.prototype.toString.call(candidate)).toBe("[object Object]");
      if (exact) { expect(Object.keys(Object(candidate)).filter(key => !new Set<string>(["name","age"]).has(key))).toEqual([]); }
      expect(typeof readField(candidate, ["name"])).toBe("string");
    });
    // Unsupported step at line 5
    // Unsupported step at line 6
    // Unsupported step at line 7
    expect(response4.status()).toBe(200);
  });
  test.skip("Dynamic", async ({ request }) => {
    const url12 = new URL(String("https://demo.invalid"));
    await request.get(url12.href);
    // Unsupported step at line 13
  });
});
