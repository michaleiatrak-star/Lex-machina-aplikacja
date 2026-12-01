// Run against an authenticated Polish desktop session with disposable data.
// playwright-cli -s=<session> run-code --filename scripts/workspace-preview-isolation-check.js
async page => {
  const button = name => page.getByRole("button", { name, exact: true });
  const heading = name => page.getByRole("heading", { name, exact: true });
  const fileTable = page.getByRole("region", { name: "Dokumenty i foldery" });
  const preview = page.getByRole("region", { name: "Podgląd pliku" });
  const suffix = Date.now();
  const nameA = "Izolacja podglądu A " + suffix;
  const nameB = "Izolacja podglądu B " + suffix;
  const fileA = "qa-podglad-a.txt";
  const fileB = "qa-podglad-b.txt";

  const openRecords = async () => {
    await button("Akta i dokumenty").first().click();
    await heading("Dokumenty sprawy").waitFor();
  };
  const createCase = async (name, filename) => {
    await button("+ Nowa sprawa").first().click();
    await button("Zmień nazwę sprawy Nowa sprawa").click();
    const rename = page.locator("input:visible").first();
    await rename.fill(name);
    await rename.press("Enter");
    await heading(name).waitFor();
    await openRecords();
    const records = page.getByRole("article").filter({ has: heading("Dokumenty sprawy") });
    await records.locator("input[type=file]").setInputFiles({
      name: filename,
      mimeType: "text/plain",
      buffer: Buffer.from("Fikcyjna treść pliku " + filename),
    });
    await fileTable.getByText(filename, { exact: true }).waitFor();
  };
  const openCase = async (name, filename) => {
    await button("Lista spraw").click();
    await page.getByRole("table").getByRole("button", { name, exact: true }).click();
    await openRecords();
    await fileTable.getByText(filename, { exact: true }).waitFor();
  };
  const openPreview = filename => fileTable.getByRole("row")
    .filter({ hasText: filename }).getByRole("button", { name: "Podgląd", exact: true }).click();
  const verifyPreview = filename => preview.getByText(filename, { exact: true }).waitFor();
  const verifyClosed = async () => {
    if (await preview.count()) throw Error("Po zmianie sprawy pozostał otwarty podgląd.");
  };

  await createCase(nameA, fileA);
  await createCase(nameB, fileB);
  await openPreview(fileB);
  await verifyPreview(fileB);
  await openCase(nameA, fileA);
  await verifyClosed();

  const previewUrl = "**/api/cases/*/workspace/items/*/preview";
  for (const fail of [false, true]) {
    let started, release, completed;
    const waiting = new Promise(resolve => { started = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    const finished = new Promise(resolve => { completed = resolve; });
    const intercept = async route => {
      // Only hold A's request. B has to be independently usable.
      if (route.request().url() !== requestA) return route.fallback();
      started();
      await gate;
      try {
        if (fail) await route.fulfill({ status: 500, json: { error: "QA_OLD_PREVIEW" } });
        else await route.continue();
      } finally {
        completed();
      }
    };
    let requestA;
    // Only the first preview request in this phase belongs to A.
    const capture = async route => {
      requestA ??= route.request().url();
      return intercept(route);
    };
    await page.route(previewUrl, capture);
    try {
      await openPreview(fileA);
      await waiting;
      await openCase(nameB, fileB);
      await verifyClosed();
      await openPreview(fileB);
      await verifyPreview(fileB);
      // Re-enter A while its old request is still outstanding.
      await openCase(nameA, fileA);
      await verifyClosed();
      const oldResponse = page.waitForResponse(response => response.url() === requestA);
      release();
      await finished;
      await (await oldResponse).finished();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await verifyClosed();
      if (await page.getByRole("alert").count()) throw Error("Spóźniony błąd podglądu");
    } finally {
      release();
      await page.unroute(previewUrl, capture);
    }
  }
  return "Zmiana sprawy zamyka podgląd, także po spóźnionym sukcesie i błędzie (A → B → A).";
}
