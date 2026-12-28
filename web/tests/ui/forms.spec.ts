import { expect, type Page, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.continue()
      : route.abort(),
  );
  await page.goto("/tests/ui/forms.html");
});

async function calls(page: Page) {
  return JSON.parse(
    (await page.getByLabel("Calls").textContent()) ?? "[]",
  ) as Array<{ name: string; args: Record<string, unknown> }>;
}

test("recovery retry sends the version the reviewer just looked at", async ({
  page,
}) => {
  await page
    .getByRole("button", { name: /access/i })
    .first()
    .click();
  await page
    .getByLabel("What access changed?")
    .fill("Signed in and can read it");
  await page.getByRole("button", { name: "Change source elsewhere" }).click();
  await page.getByRole("button", { name: "Request recovery" }).click();
  await page
    .getByRole("button", { name: "Review current version and retry" })
    .click();
  await expect(page.getByText(/Access update saved/)).toBeVisible();
  expect(
    (await calls(page)).map((call) => call.args.expectedUpdatedAt),
  ).toEqual([1, 2]);
});

test("saving a title does not reactivate a campaign paused elsewhere", async ({
  page,
}) => {
  await page.getByLabel("Title", { exact: true }).fill("New title");
  await page.getByRole("button", { name: "Pause campaign elsewhere" }).click();
  await expect(page.getByLabel("Status")).toHaveValue("paused");
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByText("Campaign updated.")).toBeVisible();
  const [save] = await calls(page);
  expect(save!.args.title).toBe("New title");
  expect(save!.args.status).toBeUndefined();
});

test("a saved status is not sent again with a later title edit", async ({
  page,
}) => {
  await page.getByLabel("Status").selectOption("completed");
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByText("Campaign updated.")).toBeVisible();
  await page.getByLabel("Title", { exact: true }).fill("New title");
  await page.getByRole("button", { name: "Pause campaign elsewhere" }).click();
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect
    .poll(async () => (await calls(page)).map((call) => call.args.status))
    .toEqual(["completed", undefined]);
});

test("an edit made while a save runs is still unsaved", async ({ page }) => {
  await page.getByRole("button", { name: "Hold campaign saves" }).click();
  await page.getByLabel("Title", { exact: true }).fill("Saved title");
  await page.getByRole("button", { name: /^Save/ }).click();
  await page.getByLabel("Title", { exact: true }).fill("Newer title");
  await page.getByLabel("Status").selectOption("completed");
  await page.getByRole("button", { name: "Finish campaign save" }).click();
  await expect(page.getByText("Campaign updated.")).toBeVisible();
  await page.getByRole("button", { name: "Push campaign update" }).click();
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue(
    "Newer title",
  );
  await expect(page.getByLabel("Status")).toHaveValue("completed");
});

test("a status picked while a title save runs does not hold back a rename", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Hold campaign saves" }).click();
  await page.getByLabel("Title", { exact: true }).fill("Saved title");
  await page.getByRole("button", { name: /^Save/ }).click();
  await page.getByLabel("Status").selectOption("completed");
  await page.getByRole("button", { name: "Finish campaign save" }).click();
  await expect(page.getByText("Campaign updated.")).toBeVisible();
  await page.getByRole("button", { name: "Rename campaign elsewhere" }).click();
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue(
    "Renamed elsewhere",
  );
  await expect(page.getByLabel("Status")).toHaveValue("completed");
});

test("a status picked while an activation runs is still unsaved", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Pause campaign elsewhere" }).click();
  await page.getByRole("button", { name: "Hold campaign saves" }).click();
  await page.getByRole("button", { name: "Set Active" }).click();
  await page.getByLabel("Status").selectOption("completed");
  await page.getByRole("button", { name: "Finish campaign save" }).click();
  await expect(page.getByText("Active campaign updated.")).toBeVisible();
  await expect(page.getByLabel("Status")).toHaveValue("completed");
});

test("a save without an edit leaves the form live", async ({ page }) => {
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByText("Campaign updated.")).toBeVisible();
  await page.getByRole("button", { name: "Rename campaign elsewhere" }).click();
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue(
    "Renamed elsewhere",
  );
});

test("activating a campaign keeps an unsaved title edit", async ({ page }) => {
  await page.getByRole("button", { name: "Pause campaign elsewhere" }).click();
  await page.getByLabel("Title", { exact: true }).fill("New title");
  await page.getByRole("button", { name: "Set Active" }).click();
  await expect(page.getByText("Active campaign updated.")).toBeVisible();
  await page.getByRole("button", { name: "Push campaign update" }).click();
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue(
    "New title",
  );
});

test("activating after a status-only edit leaves the form live", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Pause campaign elsewhere" }).click();
  await page.getByLabel("Status").selectOption("completed");
  await page.getByRole("button", { name: "Set Active" }).click();
  await expect(page.getByText("Active campaign updated.")).toBeVisible();
  await page.getByRole("button", { name: "Rename campaign elsewhere" }).click();
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue(
    "Renamed elsewhere",
  );
});

test("a picked status does not hold back a rename made elsewhere", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Pause campaign elsewhere" }).click();
  await page.getByLabel("Status").selectOption("completed");
  await page.getByRole("button", { name: "Rename campaign elsewhere" }).click();
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue(
    "Renamed elsewhere",
  );
  await expect(page.getByLabel("Status")).toHaveValue("completed");
  await page.getByRole("button", { name: "Set Active" }).click();
  await expect(page.getByText("Active campaign updated.")).toBeVisible();
  await expect(page.getByLabel("Status")).toHaveValue("active");
});

test("a recap saves a picked status first", async ({ page }) => {
  await page.getByRole("button", { name: "Hold campaign saves" }).click();
  await page.getByLabel("Status").selectOption("completed");
  await page.getByRole("button", { name: /recap|summary/i }).click();
  await expect
    .poll(async () => (await calls(page)).map((call) => call.args.status))
    .toEqual(["completed"]);
  const names = async () => (await calls(page)).map((call) => call.name);
  expect(await names()).toEqual(["campaigns:update"]);
  await page.getByRole("button", { name: "Finish campaign save" }).click();
  await expect.poll(names).toEqual(["campaigns:update", "campaigns:recap"]);
});
