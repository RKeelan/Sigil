import { expect, test } from "./demo.ts";

// The minimap is shown only when the view has room for the column, its gutters and the minimap's
// width on both sides, which a narrow view doesn't.
test.describe("in a wide view", () => {
  test.use({ viewport: { width: 1400, height: 800 } });

  test("shows the minimap by default and lets the control toggle it", async ({
    demo,
  }) => {
    await demo.open("basics");
    const rail = demo.page.locator(".sg-minimap");
    await expect(rail).toBeVisible();
    await demo.page.getByRole("checkbox", { name: "Minimap" }).uncheck();
    await expect(rail).toHaveCount(0);
    await demo.page.getByRole("checkbox", { name: "Minimap" }).check();
    await expect(rail).toBeVisible();
  });

  test("is a narrow strip that marks the cursor's line but draws no sketch of the lines", async ({
    demo,
  }) => {
    await demo.open("manuscript");
    const rail = demo.page.locator(".sg-minimap");
    await expect(rail).toBeVisible();
    const box = await rail.boundingBox();
    if (!box) throw new Error("Minimap has no bounding box.");
    expect(box.width).toBe(40);

    // With no changes, only the cursor's line is drawn: a band a pixel or two high.
    await expect
      .poll(() =>
        demo.page.evaluate(() => {
          const el = document.querySelector(
            ".sg-minimap-canvas",
          ) as HTMLCanvasElement;
          const ctx = el.getContext("2d");
          if (!ctx || el.width === 0 || el.height === 0) return false;
          const { data } = ctx.getImageData(0, 0, el.width, el.height);
          let rows = 0;
          for (let y = 0; y < el.height; y++) {
            for (let x = 0; x < el.width; x++) {
              if ((data[(y * el.width + x) * 4 + 3] as number) > 0) {
                rows++;
                break;
              }
            }
          }
          return rows > 0 && rows <= 3;
        }),
      )
      .toBe(true);
  });

  test("draws full-width diff highlights across the minimap for added and removed lines", async ({
    demo,
  }) => {
    await demo.open("changes");
    const canvas = demo.page.locator(".sg-minimap-canvas");
    await expect(canvas).toBeVisible();

    await expect
      .poll(() =>
        demo.page.evaluate(() => {
          const el = document.querySelector(
            ".sg-minimap-canvas",
          ) as HTMLCanvasElement;
          const ctx = el.getContext("2d");
          if (!ctx || el.width === 0 || el.height === 0)
            return { hasGreen: false, hasRed: false };
          const centerX = Math.floor(el.width / 2);
          const { data } = ctx.getImageData(centerX, 0, 1, el.height);
          let hasGreen = false;
          let hasRed = false;
          for (let i = 0; i < data.length; i += 4) {
            const r = data[i] as number;
            const g = data[i + 1] as number;
            const b = data[i + 2] as number;
            const a = data[i + 3] as number;
            if (a < 80) continue;
            if (g > r + 40 && g > b + 40) hasGreen = true;
            if (r > g + 60 && r > b + 60) hasRed = true;
          }
          return { hasGreen, hasRed };
        }),
      )
      .toEqual({ hasGreen: true, hasRed: true });
  });

  test("clicking the minimap scrolls a long document and moves the slider", async ({
    demo,
  }) => {
    await demo.open("manuscript");
    const rail = demo.page.locator(".sg-minimap");
    await expect(rail).toBeVisible();

    const before = await demo.page.evaluate(() => ({
      scrollTop: document.querySelector(".cm-scroller")?.scrollTop ?? 0,
      sliderTop: Number.parseFloat(
        (document.querySelector(".sg-minimap-slider") as HTMLElement).style
          .top || "0",
      ),
    }));
    expect(before.scrollTop).toBe(0);

    const box = await rail.boundingBox();
    if (!box) throw new Error("Minimap has no bounding box.");
    await demo.page.mouse.click(
      box.x + box.width / 2,
      box.y + box.height * 0.8,
    );

    await expect
      .poll(() =>
        demo.page.evaluate(
          () => document.querySelector(".cm-scroller")?.scrollTop ?? 0,
        ),
      )
      .toBeGreaterThan(1000);

    const afterSliderTop = await demo.page.evaluate(() =>
      Number.parseFloat(
        (document.querySelector(".sg-minimap-slider") as HTMLElement).style
          .top || "0",
      ),
    );
    expect(afterSliderTop).toBeGreaterThan(before.sliderTop + 100);
  });
});

test("hides the minimap when the view is too narrow for it, leaving the Stage buttons clickable", async ({
  demo,
}) => {
  await demo.page.setViewportSize({ width: 1000, height: 800 });
  await demo.open("changes");
  await expect(demo.page.locator(".sg-minimap")).toBeHidden();
  const stage = demo.page.locator(".sg-action");
  await expect(stage).toHaveCount(4);
  await stage.first().click();
  await expect(stage).toHaveCount(3);
});

test("keeps the Stage buttons clear of the minimap when it is shown", async ({
  demo,
}) => {
  await demo.page.setViewportSize({ width: 1400, height: 800 });
  await demo.open("changes");
  const rail = demo.page.locator(".sg-minimap");
  await expect(rail).toBeVisible();
  const stage = demo.page.locator(".sg-action");
  await expect(stage).toHaveCount(4);
  const railBox = await rail.boundingBox();
  const stageBox = await stage.first().boundingBox();
  if (!railBox || !stageBox) throw new Error("Missing bounding box.");
  expect(stageBox.x + stageBox.width).toBeLessThanOrEqual(railBox.x);
  await stage.first().click();
  await expect(stage).toHaveCount(3);
});

test("shows the minimap in a narrow view when the text fills the view", async ({
  demo,
}) => {
  await demo.page.setViewportSize({ width: 900, height: 800 });
  await demo.open("long-lines");
  const rail = demo.page.locator(".sg-minimap");
  await expect(rail).toBeHidden();
  await demo.page
    .getByRole("combobox", { name: "Line length" })
    .selectOption("Full width");
  await expect(rail).toBeVisible();
  const railBox = await rail.boundingBox();
  const content = await demo.page.locator(".cm-content").boundingBox();
  if (!railBox || !content) throw new Error("Missing bounding box.");
  expect(content.x + content.width).toBeLessThanOrEqual(railBox.x);
});
