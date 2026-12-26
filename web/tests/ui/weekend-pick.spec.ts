import { expect, type Page, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.continue()
      : route.abort(),
  );
  await page.goto("/tests/ui/weekend-pick.html");
});

const turn = (page: Page) => page.getByTestId("turn");
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const noteField = (page: Page) => page.getByLabel("Why not? (optional)");

async function calls(page: Page) {
  return JSON.parse(
    (await page.getByLabel("Calls").textContent()) ?? "[]",
  ) as Array<{ name: string; args: Record<string, unknown> }>;
}

test("an offered pick shows the experiment, its reasons and the other recipes", async ({
  page,
}) => {
  const card = turn(page);
  await expect(
    card.getByRole("link", { name: "Two tunings of one drone" }),
  ).toHaveAttribute("href", "/recipes/recipe-one");
  for (const text of [
    "30 minutes",
    "Scale file ready",
    "Play version B in just intonation. Keep all else the same.",
    "Does version B sound calmer than version A?",
  ])
    await expect(card.getByText(text, { exact: true })).toBeVisible();

  const reasons = card.getByRole("listitem").filter({ hasText: "Claim:" });
  await expect(reasons).toHaveCount(2);
  const supports = reasons.nth(0);
  await expect(supports).toContainText(
    "Listeners heard pure intervals as smoother.",
  );
  await expect(supports).toContainText(
    "Simple frequency ratios reduce audible beating.",
  );
  await expect(supports.getByText("Speaks against it")).toHaveCount(0);
  const source = supports.getByRole("link", {
    name: "Consonance and critical bandwidth",
  });
  await expect(source).toHaveAttribute(
    "href",
    "https://example.com/consonance",
  );
  await expect(source).toHaveAttribute("target", "_blank");
  await expect(source).toHaveAttribute("rel", "noopener noreferrer");

  const contradicts = reasons.nth(1);
  await expect(contradicts.getByText("Speaks against it")).toBeVisible();
  await expect(contradicts).toContainText("Short tones and tuning");
  await expect(contradicts.getByRole("link")).toHaveCount(0);

  await expect(
    card.getByRole("link", { name: "Slow pulse under speech" }),
  ).toHaveAttribute("href", "/recipes/recipe-two");
  await expect(
    card.getByText("Its change is too small to hear in 30 minutes."),
  ).toBeVisible();
  await expect(card.getByText("Golden ratio delays")).toBeVisible();
  await expect(card.getByText("Note: No time this weekend.")).toBeVisible();
});

for (const control of [
  "Empty the source titles",
  "Use only spaces as source titles",
])
  test(`a blank source title counts as missing: ${control}`, async ({
    page,
  }) => {
    await button(page, control).click();
    const reasons = turn(page)
      .getByRole("listitem")
      .filter({ hasText: "Claim:" });
    await expect(reasons).toHaveCount(2);
    await expect(
      reasons.nth(0).getByRole("link", { name: "Untitled source" }),
    ).toHaveAttribute("href", "https://example.com/consonance");
    // The second source has no public address, so nothing is left to show.
    await expect(reasons.nth(1)).not.toContainText("Source:");
  });

test("two fast presses take the pick once", async ({ page }) => {
  await button(page, "Hold answers").click();
  const take = button(page, "I will make this");
  await take.dblclick();
  await expect(take).toHaveAttribute("aria-disabled", "true");
  await expect(button(page, "Not this one")).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  // `force`: Playwright itself waits for an aria-disabled button.
  await button(page, "Not this one").click({ force: true });
  await expect(noteField(page)).toHaveCount(0);
  await button(page, "Finish answer").click();
  await expect(
    turn(page).getByText("You said you will make this."),
  ).toBeVisible();
  await expect(take).toHaveCount(0);
  await expect(button(page, "Not this one")).toBeVisible();
  expect(await calls(page)).toEqual([
    {
      name: "weekendPicks:answer",
      args: { pickId: "pick-one", answer: "take" },
    },
  ]);
});

test("a pass sends the trimmed note", async ({ page }) => {
  await button(page, "Not this one").click();
  await noteField(page).fill("  Not in the mood for drones.  ");
  await button(page, "Pass on this pick").click();
  const card = turn(page);
  await expect(card.getByText("You passed on this one.").first()).toBeVisible();
  await expect(
    card.getByText("Note: Not in the mood for drones."),
  ).toBeVisible();
  await expect(noteField(page)).toHaveCount(0);
  expect(await calls(page)).toEqual([
    {
      name: "weekendPicks:answer",
      args: {
        pickId: "pick-one",
        answer: "pass",
        noteMd: "Not in the mood for drones.",
      },
    },
  ]);
});

test("a pass with an empty note sends no note", async ({ page }) => {
  await button(page, "Not this one").click();
  await noteField(page).fill("   ");
  await button(page, "Pass on this pick").click();
  await expect(noteField(page)).toHaveCount(0);
  const [call] = await calls(page);
  expect(call!.args).toEqual({ pickId: "pick-one", answer: "pass" });
});

test("a refused answer shows its message and keeps the note", async ({
  page,
}) => {
  await button(page, "Refuse answers").click();
  await button(page, "Not this one").click();
  await noteField(page).fill("Not in the mood for drones.");
  await button(page, "Pass on this pick").click();
  await expect(turn(page).getByRole("alert")).toHaveText(
    "This Weekend Pick accepts no new answer",
  );
  await expect(noteField(page)).toHaveValue("Not in the mood for drones.");
  await expect(button(page, "Pass on this pick")).toBeFocused();
  await expect(button(page, "Pass on this pick")).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
});

test("a live update keeps the note and the focus", async ({ page }) => {
  await button(page, "Not this one").click();
  await noteField(page).pressSequentially("Not in the ");
  // A click on the control would move the focus by itself.
  await button(page, "Push update").dispatchEvent("click");
  await expect(
    turn(page).getByRole("link", { name: "Renamed elsewhere" }),
  ).toBeVisible();
  await expect(noteField(page)).toBeFocused();
  await page.keyboard.type("mood");
  await expect(noteField(page)).toHaveValue("Not in the mood");
});

test("the pick of another Turn starts without the old note", async ({
  page,
}) => {
  await button(page, "Not this one").click();
  await noteField(page).fill("Only for the first pick");
  await button(page, "Open another Turn").click();
  await expect(
    turn(page).getByRole("link", { name: "Pick of another Turn" }),
  ).toBeVisible();
  await expect(noteField(page)).toHaveCount(0);
  await button(page, "Not this one").click();
  await expect(noteField(page)).toHaveValue("");
});

test("a pick with an outcome offers no answer", async ({ page }) => {
  const card = turn(page);
  const composition = card.getByRole("link", { name: "Open the composition" });
  const noAnswer = async () => {
    await expect(button(page, "I will make this")).toHaveCount(0);
    await expect(button(page, "Not this one")).toHaveCount(0);
  };

  await button(page, "Make it elsewhere").click();
  await expect(card.getByText("You made it.")).toBeVisible();
  await expect(composition).toHaveAttribute(
    "href",
    "/compositions/composition-one",
  );
  await noAnswer();

  await button(page, "Hear it elsewhere").click();
  await expect(card.getByText("You made it.")).toBeVisible();
  await expect(card.getByText("Verdict: maybe")).toBeVisible();
  await expect(composition).toBeVisible();
  await noAnswer();

  await page.reload();
  await button(page, "Pass elsewhere").click();
  await expect(card.getByText("Note: Too long for one evening.")).toBeVisible();
  await expect(composition).toHaveCount(0);
  await noAnswer();

  await page.reload();
  await button(page, "Make it elsewhere").click();
  await composition.click();
  await expect(page.getByText("Composition page")).toBeVisible();
});

test("the card adds no text without a pick", async ({ page }) => {
  await button(page, "Remove the pick").click();
  await expect(turn(page)).toHaveText(
    "Last pickGolden ratio delaysYou passed on this one.Note: No time this weekend.",
  );
  await button(page, "Remove both picks").click();
  await expect(turn(page)).toBeEmpty();
  await page.reload();
  await button(page, "Forget the result").click();
  await expect(turn(page)).toBeEmpty();
});

test("the keyboard alone opens, fills and cancels the form", async ({
  page,
}) => {
  const refuse = button(page, "Not this one");
  // The pick's link, the safe source link, the two answers.
  for (let press = 0; press < 4; press++) await page.keyboard.press("Tab");
  await expect(refuse).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(refuse).toHaveAttribute("aria-expanded", "true");
  await expect(noteField(page)).toBeFocused();
  await expect(noteField(page)).toHaveAccessibleDescription(
    "Your note goes to the next choice.",
  );
  await page.keyboard.type("Too long");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(button(page, "Cancel")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(noteField(page)).toHaveCount(0);
  await expect(refuse).toBeFocused();
  expect(await calls(page)).toEqual([]);
});

test("the focus stays in the card when the pressed button goes away", async ({
  page,
}) => {
  const answer = page.getByRole("group", { name: "Your answer" });
  await button(page, "I will make this").press("Enter");
  await expect(answer).toBeFocused();
  await expect(answer).toContainText("You said you will make this.");
  await page.keyboard.press("Tab");
  await expect(button(page, "Not this one")).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(answer).toBeFocused();
  await expect(answer).toContainText("You passed on this one.");
});

test("unbroken text does not widen a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // The body clips sideways overflow, so the card is measured as well.
  const overflow = () =>
    turn(page).evaluate((card) => ({
      page: document.documentElement.scrollWidth - window.innerWidth,
      card: card.scrollWidth - card.clientWidth,
    }));
  await button(page, "Not this one").click();
  await expect(noteField(page)).toBeVisible();
  expect(await overflow()).toEqual({ page: 0, card: 0 });
  await button(page, "Use unbroken text").click();
  await expect(
    turn(page)
      .getByText(/^Claim: x{600}$/)
      .first(),
  ).toBeVisible();
  expect(await overflow()).toEqual({ page: 0, card: 0 });
});
