// FIXTURE behavior proof: real routes, synthetic Convex adapter, no backend.
import { expect, type Page, test } from "@playwright/test";

async function open(page: Page, path: string) {
  await page.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.continue()
      : route.abort(),
  );
  await page.goto(path);
  await page.waitForFunction(() => "feedbackFixture" in window);
}
const fixture = (page: Page, fn: string, value?: string) =>
  page.evaluate(
    ([f, v]) => (window as any).feedbackFixture[f!](v),
    [fn, value],
  );
const calls = (page: Page) =>
  page.evaluate(() => (window as any).feedbackFixture.calls);
const committed = (page: Page) =>
  page.evaluate(() => (window as any).feedbackFixture.committed);
const render = (page: Page) =>
  page.getByRole("listitem").filter({
    has: page.getByRole("heading", { name: /7-limit triad drift/ }),
  });

test("kind-specific optional scores keep zero and omit blanks", async ({
  page,
}) => {
  await open(page, "/listen");
  await expect(page.getByRole("heading", { name: "Rate audio" })).toBeVisible();
  const item = render(page);
  await expect(item.getByLabel("Goosebumps")).toBeVisible();
  await expect(item.getByLabel("Pacing")).toHaveCount(0);
  const episode = page.getByRole("listitem").filter({
    has: page.getByRole("heading", { name: /Weekly Turn episode/ }),
  });
  await expect(episode.getByLabel("Pacing")).toBeVisible();
  await expect(episode.getByLabel("Goosebumps")).toHaveCount(0);
  await item.getByLabel("Overall").fill("0");
  await item.getByLabel("Listened on").selectOption("headphones");
  await item.getByLabel("Time of day").fill("evening");
  await item.getByRole("button", { name: "Save rating" }).click();
  await expect(
    page.getByText(
      "Saved your rating of “Litmus render: 7-limit triad drift”.",
    ),
  ).toBeVisible();
  await expect(render(page)).toHaveCount(0);
  const [call] = await calls(page);
  expect(call).toMatchObject({
    name: "audioFeedback:submit",
    args: {
      artifactId: "render-one",
      contentHash: "render-hash",
      payload: {
        scores: { overall: 0 },
        conditions: { listeningMethod: "headphones", timeOfDay: "evening" },
      },
    },
  });
  expect(Object.keys(call.args.payload.scores)).toEqual(["overall"]);
});

test("invalid, half-recorded and empty submissions never reach the server", async ({
  page,
}) => {
  await open(page, "/listen");
  const item = render(page);
  const save = item.getByRole("button", { name: "Save rating" });
  await save.click();
  await expect(
    item.getByText("Give at least one score or a note."),
  ).toBeVisible();
  await item.getByLabel("Musicality").fill("7");
  await save.click();
  await expect(
    item.getByText("Musicality needs a whole number from 0 to 5."),
  ).toBeVisible();
  await expect(item.getByLabel("Musicality")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await item.getByLabel("Musicality").fill("3");
  await item.getByLabel("Listened on").selectOption("car");
  await save.click();
  await expect(
    item.getByText("Record both how and when you listened, or neither."),
  ).toBeVisible();
  expect(await calls(page)).toEqual([]);
});

test("transport retry reuses the request ID; a stale answer spends it", async ({
  page,
}) => {
  await open(page, "/listen");
  const item = render(page);
  await item.getByLabel("Notes").fill("Beating is audible");
  await fixture(page, "setMode", "network");
  await item.getByRole("button", { name: "Save rating" }).click();
  await expect(item.getByText(/network|connection/i)).toBeVisible();
  await fixture(page, "setMode", "stale");
  await item.getByRole("button", { name: "Save rating" }).click();
  await expect(
    item.getByText(
      "This audio changed since you opened it. Reload and listen again.",
    ),
  ).toBeVisible();
  await fixture(page, "setMode", "ok");
  await item.getByRole("button", { name: "Save rating" }).click();
  await expect(render(page)).toHaveCount(0);
  const ids = (await calls(page)).map((c: any) => c.args.clientRequestId);
  expect(ids[0]).toBe(ids[1]);
  expect(ids[2]).not.toBe(ids[1]);
  expect((await calls(page))[0].args.payload).toEqual({
    scores: {},
    notes: "Beating is audible",
  });
});

test("a pending save blocks a second click", async ({ page }) => {
  await open(page, "/listen");
  const item = render(page);
  await item.getByLabel("Overall").fill("4");
  await fixture(page, "setMode", "hold");
  const save = item.getByRole("button", { name: "Save rating" });
  await save.click();
  await expect(save).toHaveAttribute("aria-busy", "true");
  await save.click();
  await fixture(page, "releaseHeld");
  await expect(render(page)).toHaveCount(0);
  expect(await calls(page)).toHaveLength(1);
});

test("Listen deferral signs the matching docket card version", async ({
  page,
}) => {
  await open(page, "/listen");
  await render(page).getByRole("button", { name: "Defer two weeks" }).click();
  await expect(
    page.getByText(
      "Deferred “Litmus render: 7-limit triad drift” for two weeks.",
    ),
  ).toBeVisible();
  const [call] = await calls(page);
  expect(call).toMatchObject({
    name: "decisionIntents:deferWeb",
    args: { targetId: "render-one", contentHash: "c".repeat(64) },
  });
});

test("Listen loading, empty and error states", async ({ page }) => {
  await open(page, "/listen");
  await fixture(page, "setState", "loading");
  await expect(page.getByText("Loading audio to rate...")).toBeVisible();
  await fixture(page, "setState", "empty");
  await expect(page.getByText("Nothing is waiting to be rated.")).toBeVisible();
  await fixture(page, "setState", "error");
  await expect(
    page.getByText("Unable to load audio to rate: Authentication required"),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Save rating" })).toHaveCount(
    0,
  );
});

test("docket lists cards, links their pages and defers with a stable event", async ({
  page,
}) => {
  await open(page, "/docket");
  await expect(
    page.getByRole("heading", { name: "Docket", level: 1 }),
  ).toBeVisible();
  const recipe = page.getByRole("article", {
    name: "Recipe: slow beating study",
  });
  await expect(
    recipe.getByRole("link", { name: "Open recipe" }),
  ).toHaveAttribute("href", "/recipes/recipe-one");
  await expect(
    page
      .getByRole("article", { name: /7-limit triad drift/ })
      .getByRole("link", { name: "Rate on Listen" }),
  ).toHaveAttribute("href", "/listen?audio=render-one");
  await fixture(page, "setMode", "network");
  await recipe.getByRole("button", { name: "Defer two weeks" }).click();
  await expect(recipe.getByText(/network|connection/i)).toBeVisible();
  await fixture(page, "setMode", "ok");
  await recipe.getByRole("button", { name: "Defer two weeks" }).click();
  await expect(
    page.getByText("Deferred “Recipe: slow beating study” for two weeks."),
  ).toBeVisible();
  await expect(recipe).toHaveCount(0);
  const [first, second] = await calls(page);
  expect(first.args).toEqual(second.args);
  expect(first.args).toMatchObject({
    targetId: "recipe-one",
    contentHash: "b".repeat(64),
  });
});

test("docket stale card, loading, empty and error states", async ({ page }) => {
  await open(page, "/docket");
  await fixture(page, "setMode", "stale");
  const draft = page.getByRole("article", { name: /just-intonation fatigue/ });
  await draft.getByRole("button", { name: "Defer two weeks" }).click();
  await expect(
    draft.getByText("Docket card changed or is no longer eligible"),
  ).toBeVisible();
  await fixture(page, "setState", "loading");
  await expect(page.getByText("Loading the docket...")).toBeVisible();
  await fixture(page, "setState", "empty");
  await expect(page.getByText("Nothing is waiting on you.")).toBeVisible();
  await fixture(page, "setState", "error");
  await expect(
    page.getByText("Unable to load the docket: Authentication required"),
  ).toBeVisible();
});

test("a new content version discards the draft written for the old one", async ({
  page,
}) => {
  await open(page, "/listen");
  await render(page).getByLabel("Notes").fill("Heard the old mix");
  await fixture(page, "setRenderHash", "render-hash-2");
  await expect(render(page).getByLabel("Notes")).toHaveValue("");
  await render(page).getByLabel("Overall").fill("2");
  await render(page).getByRole("button", { name: "Save rating" }).click();
  const [call] = await calls(page);
  expect(call.args).toMatchObject({
    contentHash: "render-hash-2",
    payload: { scores: { overall: 2 } },
  });
  expect(call.args.payload.notes).toBeUndefined();
});

test("a docket link rates audio outside the queue window", async ({ page }) => {
  await open(page, "/listen?audio=old-episode");
  const linked = page.getByRole("listitem").filter({
    has: page.getByRole("heading", { name: /Older episode outside the queue/ }),
  });
  await linked.getByLabel("Clarity").fill("4");
  await linked.getByRole("button", { name: "Save rating" }).click();
  await expect(
    page.getByText("Saved your rating of “Older episode outside the queue”."),
  ).toBeVisible();
  await expect(linked).toHaveCount(0);
  expect((await calls(page))[0].args).toMatchObject({
    artifactId: "old-episode",
    contentHash: "old-hash",
  });
  await open(page, "/listen?audio=hidden-artifact");
  await expect(
    page.getByText("The linked audio is not available for rating."),
  ).toBeVisible();
});

test("a committed save whose answer was lost: an unchanged retry replays it once", async ({
  page,
}) => {
  await open(page, "/listen");
  const item = render(page);
  await item.getByLabel("Overall").fill("3");
  await fixture(page, "setMode", "lost");
  await item.getByRole("button", { name: "Save rating" }).click();
  await expect(item.getByText(/may have been saved/)).toBeVisible();
  await fixture(page, "setMode", "ok");
  await item.getByRole("button", { name: "Save rating" }).click();
  await expect(
    page.getByText(
      "Your rating of “Litmus render: 7-limit triad drift” was already saved.",
    ),
  ).toBeVisible();
  const ids = (await calls(page)).map((c: any) => c.args.clientRequestId);
  expect(ids).toHaveLength(2);
  expect(ids[1]).toBe(ids[0]);
  expect(await committed(page)).toHaveLength(1);
});

test("an edit after a lost answer is saved as itself, never as the old rating", async ({
  page,
}) => {
  await open(page, "/listen");
  const item = render(page);
  await item.getByLabel("Overall").fill("3");
  await fixture(page, "setMode", "lost");
  await item.getByRole("button", { name: "Save rating" }).click();
  await expect(item.getByText(/may have been saved/)).toBeVisible();
  await item.getByLabel("Overall").fill("5");
  await fixture(page, "setMode", "ok");
  await item.getByRole("button", { name: "Save rating" }).click();
  await expect(
    page.getByText(
      "Saved your edited rating of “Litmus render: 7-limit triad drift”. The earlier unconfirmed save may also be recorded.",
    ),
  ).toBeVisible();
  const sent = (await calls(page)).map((c: any) => c.args);
  expect(sent).toHaveLength(2);
  expect(sent[1].clientRequestId).not.toBe(sent[0].clientRequestId);
  expect(sent[1].payload.scores).toEqual({ overall: 5 });
  // Both the lost first save and the edit are on record; neither was dropped.
  expect(await committed(page)).toHaveLength(2);
});

test("a docket link to audio already rated offers no deferral", async ({
  page,
}) => {
  await open(page, "/listen?audio=rated-episode");
  const linked = page.getByRole("listitem").filter({
    has: page.getByRole("heading", { name: /Episode you already rated/ }),
  });
  await expect(
    linked.getByRole("button", { name: "Save rating" }),
  ).toBeVisible();
  await expect(
    linked.getByRole("button", { name: "Defer two weeks" }),
  ).toHaveCount(0);
  await open(page, "/listen?audio=old-episode");
  await expect(
    page
      .getByRole("listitem")
      .filter({ has: page.getByRole("heading", { name: /Older episode/ }) })
      .getByRole("button", { name: "Defer two weeks" }),
  ).toBeVisible();
});

const feedPath = "/podcast/fixture/feed.xml";
const audioPath = "/podcast/fixture/episode.wav";

function makeWave() {
  const sampleRate = 8000;
  const samples = sampleRate * 30;
  const audio = Buffer.alloc(44 + samples * 2);
  audio.write("RIFF", 0);
  audio.writeUInt32LE(audio.length - 8, 4);
  audio.write("WAVEfmt ", 8);
  audio.writeUInt32LE(16, 16);
  audio.writeUInt16LE(1, 20);
  audio.writeUInt16LE(1, 22);
  audio.writeUInt32LE(sampleRate, 24);
  audio.writeUInt32LE(sampleRate * 2, 28);
  audio.writeUInt16LE(2, 32);
  audio.writeUInt16LE(16, 34);
  audio.write("data", 36);
  audio.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < samples; index++) {
    const sample = Math.sin((index * 2 * Math.PI * 220) / sampleRate);
    audio.writeInt16LE(Math.round(sample * 1000), 44 + index * 2);
  }
  return audio;
}

test("podcast refresh preserves the playing episode and navigation cleans up", async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const feedUrl = new URL(feedPath, origin).href;
  const audioUrl = new URL(audioPath, origin).href;
  const episode = (id: string, title: string, date: string) => `
    <item>
      <guid>${id}</guid>
      <title>${title}</title>
      <pubDate>${date}</pubDate>
      <enclosure url="${audioUrl}" type="audio/wav"/>
    </item>`;
  const firstEpisode = episode(
    "first",
    "First podcast episode",
    "Mon, 05 Oct 2026 12:00:00 GMT",
  );
  const newEpisode = episode(
    "new",
    "New podcast episode",
    "Mon, 12 Oct 2026 12:00:00 GMT",
  );
  let requests = 0;
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort(),
  );
  const wave = makeWave();
  await page.route(audioUrl, (route) =>
    route.fulfill({ body: wave, contentType: "audio/wav" }),
  );
  await page.route(feedUrl, (route) => {
    requests++;
    // Leave the last request pending so navigation must abort it.
    if (requests > 2) return;
    return route.fulfill({
      contentType: "application/rss+xml",
      body: `<rss version="2.0"><channel>${requests > 1 ? newEpisode : ""}${firstEpisode}</channel></rss>`,
    });
  });

  await page.goto("/listen?podcast=1");
  const player = page
    .locator("audio")
    .and(page.getByLabel("First podcast episode", { exact: true }));
  const original = await player.elementHandle();
  await player.evaluate((element: HTMLAudioElement) => element.play());
  await expect
    .poll(() =>
      player.evaluate((element: HTMLAudioElement) => element.currentTime),
    )
    .toBeGreaterThan(0);
  const refresh = page.getByRole("button", { name: "Refresh episodes" });
  const beforeRefresh = await player.evaluate(
    (element: HTMLAudioElement) => element.currentTime,
  );
  await refresh.click();
  await expect(
    page.getByRole("heading", { name: "New podcast episode" }),
  ).toBeVisible();
  expect(
    await player.evaluate(
      (element, previous) => element === previous,
      original,
    ),
  ).toBe(true);
  expect(
    await player.evaluate((element: HTMLAudioElement) => element.paused),
  ).toBe(false);
  await expect
    .poll(() =>
      player.evaluate((element: HTMLAudioElement) => element.currentTime),
    )
    .toBeGreaterThan(beforeRefresh);

  const inFlight = page.waitForRequest(feedUrl);
  await refresh.click();
  const pending = await inFlight;
  const aborted = page.waitForEvent("requestfailed", {
    predicate: (request) => request === pending,
    timeout: 5000,
  });
  await fixture(page, "navigateToDocket");
  await aborted;
  await expect(
    page.getByRole("heading", { name: "Docket", level: 1 }),
  ).toBeVisible();
  await expect(page.locator(`audio[src="${audioUrl}"]`)).toHaveCount(0);
  expect(
    await original.evaluate(
      (element) =>
        element instanceof HTMLAudioElement &&
        element.paused &&
        !element.isConnected,
    ),
  ).toBe(true);
});
