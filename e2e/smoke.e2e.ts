import { expect, test } from "./demo.ts";

const samples = [
  "basics",
  "lists",
  "tables",
  "code",
  "diagrams",
  "front-matter",
  "long-lines",
  "long-code",
  "changes",
  "new-file",
  "manuscript",
];

for (const sample of samples) {
  test(`loads ${sample} without errors`, async ({ demo }) => {
    await demo.open(sample);
    await expect(demo.page.locator(".cm-line").first()).toBeVisible();
    expect((await demo.text()).length).toBeGreaterThan(100);
  });
}
