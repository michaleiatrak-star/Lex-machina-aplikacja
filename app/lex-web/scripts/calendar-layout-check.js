// Run against an authenticated desktop session with an event inside the currently
// displayed month, with both a preceding and a following cell in the grid.
// playwright-cli -s=<session> run-code --filename scripts/calendar-layout-check.js
async page => {
  const assert = (condition, message) => {
    if (!condition) throw Error(message);
  };
  const main = page.getByRole("main");
  await page.getByRole("navigation", { name: "Sekcje aplikacji" })
    .getByRole("button", { name: "Kalendarz", exact: true }).click();
  const grid = main.locator(".lex-calendar-grid");
  await grid.locator(".lex-calendar-preview").first().waitFor();
  const cells = grid.locator(".lex-calendar-day");
  const eventDayIndex = await cells.evaluateAll(days => days.findIndex((day, index) =>
    index > 0 && index < days.length - 1 &&
    !day.classList.contains("outside") && !days[index + 1].classList.contains("outside") &&
    day.querySelector(".lex-calendar-preview")
  ));
  assert(eventDayIndex >= 0, "Dodaj zdarzenie w dniu widocznym pomiędzy innymi dniami siatki.");
  const eventDay = cells.nth(eventDayIndex);
  const nextDay = cells.nth(eventDayIndex + 1);
  const nextDayLabel = await nextDay.locator(".lex-calendar-day-number").innerText();
  const nextDayTitle = (await nextDay.getAttribute("aria-label")).split(", zdarzeń:")[0];
  const neighbors = [cells.nth(eventDayIndex - 1), eventDay, nextDay];
  const originalViewport = page.viewportSize();
  const result = [];

  const measure = async () => {
    const boxes = await Promise.all(neighbors.map(day => day.boundingBox()));
    assert(boxes.every(Boolean), "Nie udało się zmierzyć komórek.");
    const widths = boxes.map(box => box.width);
    assert(Math.max(...widths) - Math.min(...widths) < 1 && Math.max(...widths) < 180,
      `Komórka zdarzenia rozciągnęła się w WebKit: ${widths.join(", ")} px.`);
    return { widths, nextDayBox: boxes[2] };
  };

  try {
    for (const viewport of [{ width: 1920, height: 1080 }, { width: 1280, height: 900 }]) {
      await page.setViewportSize(viewport);
      await eventDay.click();
      assert(await eventDay.getAttribute("aria-pressed") === "true", "Klik nie zaznaczył dnia zdarzenia.");
      const clicked = await measure();
      // WebKit does not focus buttons on mouse click. Exercise focus separately.
      await eventDay.focus();
      assert(await eventDay.evaluate(button => document.activeElement === button), "Brak fokusu na dniu zdarzenia.");
      const focused = await measure();
      await eventDay.evaluate(button => button.blur());
      const blurred = await measure();
      const next = blurred.nextDayBox;
      await page.mouse.click(next.x + next.width / 2, next.y + next.height / 2);
      assert(await nextDay.getAttribute("aria-pressed") === "true", `Klik w środek nie zaznaczył: ${nextDayLabel}.`);
      assert(await eventDay.getAttribute("aria-pressed") === "false", "Dzień zdarzenia pozostał zaznaczony.");
      await main.locator(".lex-calendar-detail").getByRole("heading", { name: nextDayTitle, exact: true }).waitFor();
      result.push({ viewport: viewport.width, clicked: clicked.widths, focused: focused.widths, blurred: blurred.widths });
    }
    return result;
  } finally {
    if (originalViewport) await page.setViewportSize(originalViewport);
  }
}
