import { expect, test } from "@playwright/test";

type SearchRequests = { subscriptions: unknown[]; oneShots: unknown[] };

test("site search sends no Convex requests for empty or one-character terms", async ({
  page,
}) => {
  await page.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.continue()
      : route.abort(),
  );
  await page.clock.install();
  await page.goto("/tests/ui/search.html");
  await page.getByRole("button", { name: "Search Frequency" }).click();
  const input = page.getByRole("combobox", { name: "Search Frequency" });
  const requests = () =>
    page.evaluate(
      () =>
        (window as unknown as { searchFixture: SearchRequests }).searchFixture,
    );
  await expect(
    page.getByText(
      "Type at least two characters to search research and essays.",
    ),
  ).toBeVisible();
  await page.clock.runFor(250);
  expect(await requests()).toEqual({ subscriptions: [], oneShots: [] });

  await input.fill(" A ");
  await page.clock.runFor(250);
  expect(await requests()).toEqual({ subscriptions: [], oneShots: [] });

  await input.fill(" AB ");
  await page.clock.runFor(250);
  await expect(
    page.getByText("No matches. Try a different name or title."),
  ).toBeVisible();
  const expected = [
    { name: "dashboard:pipelineItems", args: {} },
    { name: "compositions:list", args: { limit: 100 } },
    { name: "graph:searchConcepts", args: { query: "ab", limit: 20 } },
  ];
  const { subscriptions, oneShots } = await requests();
  for (const calls of [subscriptions, oneShots]) {
    expect(calls).toHaveLength(expected.length);
    expect(calls).toEqual(expect.arrayContaining(expected));
  }
});
