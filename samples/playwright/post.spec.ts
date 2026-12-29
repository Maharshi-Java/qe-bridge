import { test, expect } from "@playwright/test";

test.describe("Create demo items", () => {
  test("Create an item", async ({ request }) => {
    const url8 = new URL(String("https://demo.invalid/items"));
    const response8 = await request.post(url8.href, { data: {"name":"sample"} });
    expect(response8.status()).toBe(201);
  });
});
