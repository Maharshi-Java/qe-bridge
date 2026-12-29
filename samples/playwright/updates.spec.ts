import { test, expect } from "@playwright/test";

function readField(value: unknown, keys: string[]): unknown {
  for (const key of keys) {
    if (value === null || typeof value !== "object" || !Object.hasOwn(value, key)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

test.describe("Change demo items", () => {
  test("Replace, modify and delete", async ({ request }) => {
    const v3_base = "https://demo.invalid/api/";
    const v7_id = 7;
    const v8_payload = {"name":"demo","active":true};
    const url13 = new URL(String(v3_base));
    url13.pathname = url13.pathname.replace(/\/$/, "") + "/" + [encodeURIComponent(String("items")), encodeURIComponent(String(v7_id))].join("/");
    url13.searchParams.set("expand", String("details"));
    const response13 = await request.put(url13.href, { headers: { ["X-Demo"]: String("sample") }, data: v8_payload });
    expect(response13.status()).toBe(200);
    const body13: unknown = await response13.json();
    expect(readField(body13, ["id"])).toEqual(v7_id);
    expect(typeof readField(body13, ["name"])).toBe("string");
    expect(typeof readField(body13, ["id"])).toBe("number");
    expect(typeof readField(body13, ["active"])).toBe("boolean");
    const v19_saved = readField(body13, ["id"]);
    const url22 = new URL(String(v3_base));
    url22.pathname = url22.pathname.replace(/\/$/, "") + "/" + [encodeURIComponent(String("items")), encodeURIComponent(String(v19_saved))].join("/");
    const response22 = await request.patch(url22.href, { data: {"active":false} });
    expect(response22.status()).toBe(200);
    const body22: unknown = await response22.json();
    expect(readField(body22, ["active"])).toEqual(false);
    const url26 = new URL(String(v3_base));
    url26.pathname = url26.pathname.replace(/\/$/, "") + "/" + [encodeURIComponent(String("items")), encodeURIComponent(String(v19_saved))].join("/");
    const response26 = await request.delete(url26.href);
    expect(response26.status()).toBe(204);
  });
  test("Check collection", async ({ request }) => {
    const v3_base = "https://demo.invalid/api/";
    const url31 = new URL(String(v3_base));
    url31.pathname = url31.pathname.replace(/\/$/, "") + "/" + [encodeURIComponent(String("items"))].join("/");
    const response31 = await request.get(url31.href);
    expect(response31.status()).toBe(200);
    const body31: unknown = await response31.json();
    expect(Array.isArray(body31)).toBe(true);
    expect(Object.prototype.toString.call(readField(body31, ["0"]))).toBe("[object Object]");
    expect(readField(body31, ["0","note"])).toBeNull();
  });
});
