import { test, expect } from "@playwright/test";

test.describe("Demo catalog", () => {
  test("List items", async ({ request }) => {
    const url4 = new URL(String("https://demo.invalid/items"));
    const response4 = await request.get(url4.href);
    expect(response4.status()).toBe(200);
  });
  test("Find 1", { tag: ["@lookup","@demo"] }, async ({ request }) => {
    const url11 = new URL(String("https://demo.invalid/items"));
    url11.pathname = url11.pathname.replace(/\/$/, "") + "/" + [encodeURIComponent(String(1))].join("/");
    const response11 = await request.get(url11.href);
    expect(response11.status()).toBe(200);
  });
  test("Find 99", { tag: ["@lookup","@demo"] }, async ({ request }) => {
    const url11 = new URL(String("https://demo.invalid/items"));
    url11.pathname = url11.pathname.replace(/\/$/, "") + "/" + [encodeURIComponent(String(99))].join("/");
    const response11 = await request.get(url11.href);
    expect(response11.status()).toBe(404);
  });
});
