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

function requiredValue<T>(value: T): Exclude<T, undefined> {
  if (value === undefined) throw new Error("Missing embedded JSON value");
  return value as Exclude<T, undefined>;
}

function readField(value: unknown, keys: string[]): unknown {
  for (const key of keys) {
    if (value === null || typeof value !== "object" || !Object.hasOwn(value, key)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

function headerValues(headers: { name: string; value: string }[], name: string) {
  const values = headers.filter(h => h.name.toLowerCase() === name).map(h => h.value);
  return values.length ? values : undefined;
}

function nonEmptyArray(value: unknown): unknown[] {
  if (!Array.isArray(value) || !value.length) throw new Error("match each requires a non-empty array");
  return value;
}

import { isDeepStrictEqual } from "node:util";

function expectContains(actual: unknown, expected: unknown) {
  if (Array.isArray(actual)) {
    const remaining = [...actual];
    for (const value of Array.isArray(expected) ? expected : [expected]) {
      const index = remaining.findIndex(item => isDeepStrictEqual(item, value));
      expect(index).toBeGreaterThanOrEqual(0);
      remaining.splice(index, 1);
    }
  } else if (typeof actual === "string" && typeof expected === "string") {
    expect(actual).toContain(expected);
  } else if (actual && expected && typeof actual === "object" && typeof expected === "object" && !Array.isArray(expected)) {
    for (const [key, value] of Object.entries(expected)) {
      expect(Object.hasOwn(actual, key)).toBe(true);
      expect((actual as Record<string, unknown>)[key]).toStrictEqual(value);
    }
  } else {
    expect(actual).toStrictEqual(expected);
  }
}

test.describe("Demo records", () => {
  test("Create 1", { tag: ["@api","@change","@small"] }, async ({ request }) => {
    const v4_base = "https://demo.invalid";
    const v6_defaults = {"label":"sample"};
    const v10_id = 1;
    const v11_payload = {"id":v10_id,"meta":{"label":requiredValue(readField(v6_defaults, ["label"]))}};
    const url14 = new URL(String(v4_base));
    url14.pathname = url14.pathname.replace(/\/$/, "") + "/" + [encodeURIComponent(String("records"))].join("/");
    const response14 = await request.post(url14.href, { data: v11_payload });
    expect(response14.status()).toBe(201);
    expectContains(headerValues(response14.headersArray(), "content-type")?.[0], "json");
    expect(headerValues(response14.headersArray(), "x-demo")?.[0]).toEqual("ready");
    const body14: unknown = await response14.json();
    await checkContainedObject(body14, async (candidate, exact) => {
      expect(Object.prototype.toString.call(candidate)).toBe("[object Object]");
      if (exact) { expect(Object.keys(Object(candidate)).filter(key => !new Set<string>(["id","note","absent","title"]).has(key))).toEqual([]); }
      expect(readField(candidate, ["id"])).toEqual(v10_id);
      expect(readField(candidate, ["note"])).toBeNull();
      expect(readField(candidate, ["absent"])).toBeUndefined();
      expect(typeof readField(candidate, ["title"])).toBe("string");
    });
    for (const item of nonEmptyArray(readField(body14, ["items"]))) {
      await checkContainedObject(item, async (candidate, exact) => {
        expect(Object.prototype.toString.call(candidate)).toBe("[object Object]");
        if (exact) { expect(Object.keys(Object(candidate)).filter(key => !new Set<string>(["enabled","key"]).has(key))).toEqual([]); }
        expect(typeof readField(candidate, ["enabled"])).toBe("boolean");
        expect(readField(candidate, ["key"]) != null).toBe(true);
      });
    }
    expectContains(readField(body14, ["labels"]), ["demo","sample"]);
    expect(Object.prototype.toString.call(readField(body14, ["meta"]))).toBe("[object Object]");
    expect(Object.keys(Object(readField(body14, ["meta"]))).filter(key => !new Set<string>(["label","extra"]).has(key))).toEqual([]);
    expect(typeof readField(readField(body14, ["meta"]), ["label"])).toBe("string");
    if (readField(readField(body14, ["meta"]), ["extra"]) != null) { expect(typeof readField(readField(body14, ["meta"]), ["extra"])).toBe("number"); }
    const v22_saved = readField(body14, ["meta","label"]);
    const url24 = new URL(String(v4_base));
    url24.pathname = url24.pathname.replace(/\/$/, "") + "/" + [encodeURIComponent(String("records")), encodeURIComponent(String(v22_saved))].join("/");
    const response24 = await request.get(url24.href);
    expect(response24.status()).toBe(200);
  });
  test("Create 2", { tag: ["@api","@change","@small"] }, async ({ request }) => {
    const v4_base = "https://demo.invalid";
    const v6_defaults = {"label":"sample"};
    const v10_id = 2;
    const v11_payload = {"id":v10_id,"meta":{"label":requiredValue(readField(v6_defaults, ["label"]))}};
    const url14 = new URL(String(v4_base));
    url14.pathname = url14.pathname.replace(/\/$/, "") + "/" + [encodeURIComponent(String("records"))].join("/");
    const response14 = await request.post(url14.href, { data: v11_payload });
    expect(response14.status()).toBe(202);
    expectContains(headerValues(response14.headersArray(), "content-type")?.[0], "json");
    expect(headerValues(response14.headersArray(), "x-demo")?.[0]).toEqual("ready");
    const body14: unknown = await response14.json();
    await checkContainedObject(body14, async (candidate, exact) => {
      expect(Object.prototype.toString.call(candidate)).toBe("[object Object]");
      if (exact) { expect(Object.keys(Object(candidate)).filter(key => !new Set<string>(["id","note","absent","title"]).has(key))).toEqual([]); }
      expect(readField(candidate, ["id"])).toEqual(v10_id);
      expect(readField(candidate, ["note"])).toBeNull();
      expect(readField(candidate, ["absent"])).toBeUndefined();
      expect(typeof readField(candidate, ["title"])).toBe("string");
    });
    for (const item of nonEmptyArray(readField(body14, ["items"]))) {
      await checkContainedObject(item, async (candidate, exact) => {
        expect(Object.prototype.toString.call(candidate)).toBe("[object Object]");
        if (exact) { expect(Object.keys(Object(candidate)).filter(key => !new Set<string>(["enabled","key"]).has(key))).toEqual([]); }
        expect(typeof readField(candidate, ["enabled"])).toBe("boolean");
        expect(readField(candidate, ["key"]) != null).toBe(true);
      });
    }
    expectContains(readField(body14, ["labels"]), ["demo","sample"]);
    expect(Object.prototype.toString.call(readField(body14, ["meta"]))).toBe("[object Object]");
    expect(Object.keys(Object(readField(body14, ["meta"]))).filter(key => !new Set<string>(["label","extra"]).has(key))).toEqual([]);
    expect(typeof readField(readField(body14, ["meta"]), ["label"])).toBe("string");
    if (readField(readField(body14, ["meta"]), ["extra"]) != null) { expect(typeof readField(readField(body14, ["meta"]), ["extra"])).toBe("number"); }
    const v22_saved = readField(body14, ["meta","label"]);
    const url24 = new URL(String(v4_base));
    url24.pathname = url24.pathname.replace(/\/$/, "") + "/" + [encodeURIComponent(String("records")), encodeURIComponent(String(v22_saved))].join("/");
    const response24 = await request.get(url24.href);
    expect(response24.status()).toBe(200);
  });
  test("Create 9", { tag: ["@api","@change","@large"] }, async ({ request }) => {
    const v4_base = "https://demo.invalid";
    const v6_defaults = {"label":"sample"};
    const v10_id = 9;
    const v11_payload = {"id":v10_id,"meta":{"label":requiredValue(readField(v6_defaults, ["label"]))}};
    const url14 = new URL(String(v4_base));
    url14.pathname = url14.pathname.replace(/\/$/, "") + "/" + [encodeURIComponent(String("records"))].join("/");
    const response14 = await request.post(url14.href, { data: v11_payload });
    expect(response14.status()).toBe(201);
    expectContains(headerValues(response14.headersArray(), "content-type")?.[0], "json");
    expect(headerValues(response14.headersArray(), "x-demo")?.[0]).toEqual("ready");
    const body14: unknown = await response14.json();
    await checkContainedObject(body14, async (candidate, exact) => {
      expect(Object.prototype.toString.call(candidate)).toBe("[object Object]");
      if (exact) { expect(Object.keys(Object(candidate)).filter(key => !new Set<string>(["id","note","absent","title"]).has(key))).toEqual([]); }
      expect(readField(candidate, ["id"])).toEqual(v10_id);
      expect(readField(candidate, ["note"])).toBeNull();
      expect(readField(candidate, ["absent"])).toBeUndefined();
      expect(typeof readField(candidate, ["title"])).toBe("string");
    });
    for (const item of nonEmptyArray(readField(body14, ["items"]))) {
      await checkContainedObject(item, async (candidate, exact) => {
        expect(Object.prototype.toString.call(candidate)).toBe("[object Object]");
        if (exact) { expect(Object.keys(Object(candidate)).filter(key => !new Set<string>(["enabled","key"]).has(key))).toEqual([]); }
        expect(typeof readField(candidate, ["enabled"])).toBe("boolean");
        expect(readField(candidate, ["key"]) != null).toBe(true);
      });
    }
    expectContains(readField(body14, ["labels"]), ["demo","sample"]);
    expect(Object.prototype.toString.call(readField(body14, ["meta"]))).toBe("[object Object]");
    expect(Object.keys(Object(readField(body14, ["meta"]))).filter(key => !new Set<string>(["label","extra"]).has(key))).toEqual([]);
    expect(typeof readField(readField(body14, ["meta"]), ["label"])).toBe("string");
    if (readField(readField(body14, ["meta"]), ["extra"]) != null) { expect(typeof readField(readField(body14, ["meta"]), ["extra"])).toBe("number"); }
    const v22_saved = readField(body14, ["meta","label"]);
    const url24 = new URL(String(v4_base));
    url24.pathname = url24.pathname.replace(/\/$/, "") + "/" + [encodeURIComponent(String("records")), encodeURIComponent(String(v22_saved))].join("/");
    const response24 = await request.get(url24.href);
    expect(response24.status()).toBe(200);
  });
  test("List", { tag: ["@api"] }, async ({ request }) => {
    const v4_base = "https://demo.invalid";
    const v6_defaults = {"label":"sample"};
    const url41 = new URL(String(v4_base));
    url41.pathname = url41.pathname.replace(/\/$/, "") + "/" + [encodeURIComponent(String("records"))].join("/");
    url41.searchParams.set("label", String(readField(v6_defaults, ["label"])));
    const response41 = await request.get(url41.href);
    expect(response41.status()).toBe(200);
    const body41: unknown = await response41.json();
    for (const item of nonEmptyArray(body41)) {
      expect(typeof item).toBe("number");
    }
  });
});
