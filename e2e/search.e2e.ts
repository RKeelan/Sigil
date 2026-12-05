import { expect, test } from "./demo.ts";

test("Ctrl+F finds text as it is typed, and Enter goes to each match", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.setText("one two one\n\nthree one\n", 0);
  await demo.page.keyboard.press("Control+f");
  const find = demo.page.locator(".sg-find [name=search]");
  await expect(find).toBeFocused();
  await find.pressSequentially("one");
  // Every match has a background in the layer below the selection.
  await expect(demo.page.locator(".sg-bg-match")).toHaveCount(3);
  const from = () =>
    demo.page.evaluate(
      () => window.sigil.editor.view.state.selection.main.from,
    );
  // Typing goes to the first match, and Enter to the next.
  expect(await from()).toBe(0);
  await find.press("Enter");
  expect(await from()).toBe(8);
  await find.press("Enter");
  expect(await from()).toBe(19);
  await find.press("Shift+Enter");
  expect(await from()).toBe(8);
});

test("going to a match in hidden syntax shows the syntax", async ({ demo }) => {
  await demo.open("basics");
  await demo.setText("A [link](https://example.com/target) here.\n\nEnd\n");
  const line = demo.page.locator(".cm-line").first();
  await expect(line).toHaveText("A link here.");
  await demo.page.keyboard.press("Control+f");
  const find = demo.page.locator(".sg-find [name=search]");
  // Filling the field, as a paste does, finds as typing does.
  await find.fill("target");
  await expect(line).toContainText("example.com/target");
});

test("Escape closes the panel and puts the cursor back in the text", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.setText("one two\n", 0);
  await demo.page.keyboard.press("Control+h");
  await expect(demo.page.locator(".sg-find input[name=replace]")).toBeFocused();
  await demo.page.keyboard.press("Escape");
  await expect(demo.page.locator(".sg-find")).toHaveCount(0);
  await expect(demo.page.locator(".cm-content")).toBeFocused();
});

test("the panel counts the matches and floats clear of the text it finds", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.setText(`${"filler\n\n".repeat(3)}one two one\n`, 0);
  await demo.page.keyboard.press("Control+f");
  const find = demo.page.locator(".sg-find [name=search]");
  const count = demo.page.locator(".sg-find-count");
  await expect(count).toHaveText("No results");
  await find.pressSequentially("one");
  await expect(count).toHaveText("1 of 2");
  await find.press("Enter");
  await expect(count).toHaveText("2 of 2");
  // The panel floats over the text rather than pushing it down.
  const panel = await demo.page.locator(".sg-find").boundingBox();
  const scroller = await demo.page.locator(".cm-scroller").boundingBox();
  expect(panel && scroller && panel.y <= scroller.y + 1).toBe(true);
});
