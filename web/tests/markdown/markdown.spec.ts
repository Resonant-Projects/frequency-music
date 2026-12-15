import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { essayBody } from "../../src/lib/essay-parse";
import { bodyWithoutTitle } from "../../src/lib/markdown-utils";
import type {} from "./fixture";

const essaysDirectory = new URL("../../../docs/essays/", import.meta.url);

function readEssay(file: string) {
  return essayBody(readFileSync(new URL(file, essaysDirectory), "utf8"));
}

test.beforeEach(async ({ page, baseURL }) => {
  await page.route("**/*", (route) =>
    route.request().url().startsWith(`${baseURL}/`)
      ? route.continue()
      : route.abort(),
  );
  await page.goto("/tests/markdown/index.html");
  await page.waitForFunction(() => typeof window.setMarkdown === "function");
});

test("renders the checked-in essay bodies with their internal links and citations", async ({
  page,
}) => {
  const files = readdirSync(essaysDirectory).filter((file) =>
    file.endsWith(".md"),
  );
  expect(files.length).toBeGreaterThanOrEqual(413);
  const bodies = files.map(readEssay);
  const results = await page.evaluate((essays) => {
    const prose = document.querySelector("main > div");
    if (!prose) throw new Error("Missing Markdown");
    return essays.map((body) => {
      window.setMarkdown(body);
      return {
        text: prose.textContent?.trim() ?? "",
        links: Array.from(prose.querySelectorAll("a"), (link) => ({
          href: link.getAttribute("href"),
          target: link.getAttribute("target"),
        })),
        tables: prose.querySelectorAll(
          "table:has(thead th[scope=col]):has(tbody td)",
        ).length,
      };
    });
  }, bodies);

  let tableCount = 0;
  let internalLinkCount = 0;
  let citedEssays = 0;
  for (const [index, result] of results.entries()) {
    const file = files[index];
    expect(result.text, file).not.toBe("");

    const expectedLinks = Array.from(
      bodies[index].matchAll(/\]\(([^ )]+\.md)\)/g),
      ([, href]) => ({ href, target: "_self" }),
    );
    const internalLinks = result.links.filter(({ href }) =>
      /\.md$/.test(href ?? ""),
    );
    expect(internalLinks, file).toEqual(expectedLinks);
    internalLinkCount += internalLinks.length;

    const citations = bodies[index].match(/\[S\d+\]/g) ?? [];
    expect(result.text.match(/\[S\d+\]/g) ?? [], file).toEqual(citations);
    citedEssays += Number(citations.length > 0);
    tableCount += result.tables;
  }
  expect(tableCount).toBeGreaterThanOrEqual(32);
  expect(internalLinkCount).toBeGreaterThanOrEqual(404);
  expect(citedEssays).toBeGreaterThanOrEqual(40);
});

test("preserves Weekly Turn markup and keeps raw HTML inert", async ({
  page,
}) => {
  const body = [
    "# Weekly Turn",
    "",
    "## Listening result",
    "",
    'Parent <span title="greater > lesser">*inline note*</span> stays.',
    "Second line <kbd>kept</kbd> after the soft break.",
    "",
    "First hard break  ",
    "Second hard break\\",
    "Last line and [S4].",
    "",
    "<div>",
    "Omit this block.",
    "</div>",
    "",
    "<script>document.body.dataset.markdownExecuted = 'yes'</script>",
    "Visible without a blank line after the closing tag.",
    "",
    "Compare <x_1> across takes.",
    "",
    "<tel:5550100>",
    "Ordinary  spacing after the phone link.",
    "",
    "- [ ] Listen",
    "- [x] Compare",
    "- [X] Write",
    "",
    "> An **observation**.",
    "",
    "3. First numbered action",
    "   - A nested action",
    "4. Second numbered action",
    "",
    "```text",
    "# Set the tempo",
    "",
    "- beat  ",
    "* accent",
    "```",
    "",
    "An `inline &amp; ~ code` example and &copy; &#65; &lt;em&gt;. The unknown &notit; stays literal.",
    "",
    "[Read the essay][essay] or <https://example.test/a>.",
    "",
    "![Rhythm diagram][figure]",
    "",
    "[Mix notes](</mix notes?mark=&notit;>)",
    "",
    "Appendix",
    "--------",
    "",
    "    literal line",
    "",
    '[essay]: /essays/the-symmetry-tax "Background"',
    '[figure]: /rhythm.png "Diagram"',
  ].join("\n");
  await page.evaluate(
    (content) => window.setMarkdown(content),
    bodyWithoutTitle(body),
  );

  const prose = page.locator("main");
  await expect(
    prose.getByRole("heading", { name: "Listening result", level: 2 }),
  ).toBeVisible();
  await expect(prose.locator("p").first()).toHaveText(
    "Parent inline note stays. Second line kept after the soft break.",
  );
  await expect(prose.locator("em")).toHaveText("inline note");
  await expect(prose.locator("p").first().locator("br")).toHaveCount(0);
  await expect(prose.locator("br")).toHaveCount(2);
  await expect(prose).toContainText("Last line and [S4].");
  await expect(prose).not.toContainText("Omit this block.");
  await expect(prose).toContainText(
    "Visible without a blank line after the closing tag.",
    "",
    "Compare <x_1> across takes.",
    "",
    "<tel:5550100>",
    "Ordinary  spacing after the phone link.",
  );
  await expect(prose.getByText("Compare <x_1> across takes.")).toBeVisible();
  await expect(
    prose.getByRole("link", { name: "tel:5550100" }),
  ).toHaveAttribute("href", "tel:5550100");
  expect(
    await prose
      .locator("p")
      .filter({ hasText: "Ordinary spacing" })
      .textContent(),
  ).toContain("Ordinary  spacing");
  await expect(prose.locator("script, kbd, span, del, input")).toHaveCount(0);
  await expect(page.locator("body")).not.toHaveAttribute(
    "data-markdown-executed",
  );
  await expect(
    prose.locator("li").filter({ hasText: /^\[[ xX]\]/ }),
  ).toHaveText(["[ ] Listen", "[x] Compare", "[X] Write"]);
  await expect(prose.locator("blockquote strong")).toHaveText("observation");
  await expect(prose.locator("ol")).toHaveAttribute("start", "3");
  await expect(prose.locator("ol li ul li")).toHaveText("A nested action");
  expect(await prose.locator("pre code").first().textContent()).toBe(
    "# Set the tempo\n\n- beat  \n* accent\n",
  );
  await expect(prose.locator("pre code").first()).toHaveClass(/language-text/);
  expect(await prose.locator("pre code").last().textContent()).toBe(
    "literal line\n",
  );
  await expect(
    prose.getByRole("heading", { name: "Appendix", level: 2 }),
  ).toBeVisible();
  await expect(prose.locator("p code")).toHaveText("inline &amp; ~ code");
  await expect(prose).toContainText(
    "© A <em>. The unknown &notit; stays literal.",
  );
  const essay = prose.getByRole("link", { name: "Read the essay" });
  await expect(essay).toHaveAttribute("href", "/essays/the-symmetry-tax");
  await expect(essay).toHaveAttribute("title", "Background");
  await expect(essay).toHaveAttribute("target", "_self");
  await expect(
    prose.getByRole("link", { name: "https://example.test/a" }),
  ).toHaveAttribute("href", "https://example.test/a");
  const image = prose.getByRole("img", { name: "Rhythm diagram" });
  await expect(image).toHaveAttribute("src", "/rhythm.png");
  await expect(image).toHaveAttribute("title", "Diagram");
  await expect(prose.getByRole("link", { name: "Mix notes" })).toHaveAttribute(
    "href",
    "/mix%20notes?mark=&notit;",
  );
});

test("updates a mounted Markdown component and preserves the quotient notation", async ({
  page,
}) => {
  const mount = page.locator("main > div");
  await mount.evaluate((element) =>
    element.setAttribute("data-original-mount", ""),
  );
  await page.evaluate(
    (body) => window.setMarkdown(body),
    readEssay("the-symmetry-tax.md"),
  );
  await expect(mount.getByRole("table")).toHaveCount(1);

  await page.evaluate(
    (body) => window.setMarkdown(body),
    readEssay("the-topology-of-time.md"),
  );
  await expect(mount).toHaveAttribute("data-original-mount", "");
  await expect(
    mount.getByRole("columnheader", { name: "Fundamental group" }),
  ).toBeVisible();
  await expect(
    mount.getByRole("columnheader", { name: "Tax Rate" }),
  ).toHaveCount(0);
  await expect(mount.locator("del, s")).toHaveCount(0);
  await expect(mount).toContainText(
    "equivalence relation ~, the quotient X/~ identifies equivalent points.",
  );

  await page.evaluate(
    (body) => window.setMarkdown(body),
    readEssay("the-constraint-that-calms.md"),
  );
  await expect(mount.locator("em em")).toHaveText(
    "La musique, véritable baume",
  );

  const unmatchedEmphasis = "*note ".repeat(12000).trimEnd();
  await page.evaluate(
    (content) => window.setMarkdown(content),
    unmatchedEmphasis,
  );
  expect(await mount.textContent()).toBe(unmatchedEmphasis);

  await page.evaluate(() => window.setMarkdown(""));
  await expect(mount).toBeEmpty();
});

test("aligns numbers and scrolls only the semantic table at mobile width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(
    (body) => window.setMarkdown(body),
    readEssay("the-symmetry-tax.md"),
  );
  const scroller = page.getByRole("region", { name: "Scrollable table" });
  const table = scroller.getByRole("table");
  await expect(table.getByRole("columnheader")).toHaveText([
    "Symmetry",
    "Group",
    "Perceptual Salience",
    "Tax Rate",
  ]);
  await expect(table.getByRole("row")).toHaveCount(8);
  await expect(table.getByRole("columnheader").first()).toHaveCSS(
    "border-bottom-width",
    "1px",
  );
  expect(
    await scroller.evaluate(
      (element) => element.scrollWidth > element.clientWidth,
    ),
  ).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await scroller.focus();
  await expect(scroller).toBeFocused();

  await page.evaluate(() =>
    window.setMarkdown(
      "| Name | Ratio | Rank |\n| --- | --- | :---: |\n| First | 2.5 | 3 |",
    ),
  );
  await expect(table.getByRole("cell", { name: "2.5" })).toHaveCSS(
    "text-align",
    "right",
  );
  await expect(table.getByRole("cell", { name: "3" })).toHaveCSS(
    "text-align",
    "center",
  );
});
