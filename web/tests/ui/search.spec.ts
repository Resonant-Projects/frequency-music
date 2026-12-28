import { expect, type Page, test } from "@playwright/test";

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
    { name: "searchTitles:research", args: {} },
    { name: "searchTitles:compositions", args: {} },
    { name: "graph:searchConcepts", args: { query: "ab", limit: 20 } },
  ];
  const { subscriptions, oneShots } = await requests();
  for (const calls of [subscriptions, oneShots]) {
    expect(calls).toHaveLength(expected.length);
    expect(calls).toEqual(expect.arrayContaining(expected));
  }
});

type SearchControls = {
  research: { sources: unknown[] };
  placements: Array<{
    resolve: (names: string[] | null) => void;
    reject: (error: Error) => void;
  }>;
  selected: Array<{ id: string; domain?: string }>;
};
type ControlledWindow = { searchControls: SearchControls };

async function openFixture(page: Page) {
  await page.context().route("**/*", (route) => {
    const { hostname, pathname } = new URL(route.request().url());
    if (hostname !== "127.0.0.1") return route.abort();
    return pathname === "/" ? route.fulfill({ body: "" }) : route.continue();
  });
  await page.clock.install();
  await page.goto("/tests/ui/search.html");
  const input = page.getByRole("combobox", { name: "Search Frequency" });
  return {
    input,
    option: (name: string) => page.getByRole("option", { name }),
    search: async (term: string) => {
      await page.getByRole("button", { name: "Search Frequency" }).click();
      await input.fill(term);
      await page.clock.runFor(250);
    },
    state: () =>
      page.evaluate(() => {
        const { placements, selected } = (window as unknown as ControlledWindow)
          .searchControls;
        return { lookups: placements.length, selected };
      }),
  };
}

test("a domain opens at once when there is no research", async ({ page }) => {
  const { input, option, search, state } = await openFixture(page);
  await search("WAVE PHYSICS");
  await expect(option("Wave Physics")).toHaveAttribute(
    "id",
    `search-result-${encodeURIComponent("node:domain:wave")}`,
  );
  await expect(option("Wave Physics")).toHaveAttribute("href", "/");
  await input.press("Enter");
  await expect(page).toHaveURL(/:4186\/$/);
  expect(await state()).toEqual({
    lookups: 0,
    selected: [
      {
        id: "domain:wave",
        recordId: "wave",
        kind: "domain",
        title: "Wave Physics",
        domain: "wave",
      },
    ],
  });
});

test("opening a source waits for its placement unless the reader moves on", async ({
  context,
  page,
}) => {
  const { input, option, search, state } = await openFixture(page);
  await page.evaluate(() => {
    const { research } = (window as unknown as ControlledWindow).searchControls;
    research.sources = ["one", "two"].map((id) => ({
      _id: id,
      title: `Alpha ${id}`,
      status: "extracted",
    }));
  });
  const answer = (index: number, names: string[] | null | "error") =>
    page.evaluate(
      ([at, value]) => {
        const { placements } = (window as unknown as ControlledWindow)
          .searchControls;
        if (value === "error") placements[at].reject(new Error("offline"));
        else placements[at].resolve(value);
      },
      [index, names] as const,
    );
  const row = (id: string) => ({
    id: `source:${id}`,
    recordId: id,
    kind: "source",
    title: `Alpha ${id}`,
    status: "extracted",
  });

  // A modified click opens a tab from the link itself and needs no lookup.
  await search("alpha");
  await expect(option("Alpha one")).toHaveAttribute("href", "/");
  const tab = context.waitForEvent("page");
  await option("Alpha one").click({ modifiers: ["ControlOrMeta"] });
  await (await tab).close();
  await expect(input).toHaveCount(0);
  const selected = [row("one")];
  expect(await state()).toEqual({ lookups: 0, selected });

  // Repeated Enter makes one lookup. A failed one can be retried.
  await search("alpha");
  await input.press("Enter");
  await input.press("Enter");
  await expect(page.getByText("Opening source…")).toBeVisible();
  expect(await state()).toEqual({ lookups: 1, selected });
  await answer(0, "error");
  await expect(
    page.getByText("That source could not open. Select it again to retry."),
  ).toBeVisible();
  await input.press("Enter");
  await answer(1, null);
  await expect(
    page.getByText("That source is no longer available."),
  ).toBeVisible();

  // Closing the palette or editing the query abandons the lookup.
  await input.press("Enter");
  await input.press("Escape");
  await expect(input).toHaveCount(0);
  await answer(2, ["resonance"]);
  await search("alpha");
  await input.press("Enter");
  await input.fill("alpha o");
  await expect(option("Alpha two")).toHaveCount(0);
  await answer(3, ["resonance"]);
  expect(await state()).toEqual({ lookups: 4, selected });
  await expect(page).toHaveURL(/search\.html$/);

  // A newer selection wins over a lookup that finishes later.
  await input.fill("alpha");
  await page.clock.runFor(250);
  await option("Alpha one").click();
  await option("Alpha two").click();
  await answer(4, ["ratio"]);
  expect(await state()).toEqual({ lookups: 6, selected });
  await answer(5, ["resonance"]);
  await expect(page).toHaveURL(/:4186\/$/);
  expect((await state()).selected).toEqual([
    ...selected,
    { ...row("two"), domain: "wave" },
  ]);
});
