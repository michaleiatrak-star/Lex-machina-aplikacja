// State of the translations, element by element and language by language: written to
// src/locales/status.json (shown in the app, Settings > Appearance > translation status).
// Interface components are measured from the code: texts already passed through t() (translatable),
// Polish texts not yet passed (not translatable yet), and how many of the translatable ones each
// language's catalog has. Areas outside the web interface (installers, the model's answers) are
// described in src/locales/areas.json and checked here only for their languages' list.
//   node scripts/i18n-status.mjs          write status.json
//   node scripts/i18n-status.mjs --check  fail when status.json is out of date
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const scriptFile = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(scriptFile), "..");
const src = path.join(root, "src");
const POLISH = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]|\b(?:i|w|z|na|do|nie|się|jest|oraz|lub|dla|przez|od|po)\b/u;
// Attributes whose text the user reads.
const SHOWN_ATTRIBUTES = new Set(["title", "placeholder", "aria-label", "alt", "label", "aria-description"]);

// Names, codes and units that stay as they are in every language (Lex Machina, ELI, DOCX, ms).
const CODE_LIKE = (text) => /^[A-Z0-9 .·\-/_:+()]+$/u.test(text) || /^(Lex Machina|ms|Aa|KSeF|NIP:?|MB ·)$/u.test(text);

function literalText(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return null;
}

function isTCall(node) {
  return ts.isCallExpression(node) && ts.isIdentifier(node.expression) && (node.expression.text === "t" || node.expression.text === "N_");
}

/** Texts of one component: passed through t(), and Polish texts shown to the user without it. */
export function measure(file, code) {
  const sourceFile = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const keys = new Set();
  const untranslated = [];
  const visit = (node) => {
    // Kept in Polish on purpose (messages the runtime matches, statutory invoice markings).
    if (ts.getLeadingCommentRanges(code, node.getFullStart())?.some((range) => code.slice(range.pos, range.end).includes("Kept in Polish"))) return;
    if (isTCall(node)) {
      const text = node.arguments[0] && literalText(node.arguments[0]);
      if (text) keys.add(text);
      return;
    }
    if (ts.isJsxText(node)) {
      const text = node.text.replace(/\s+/gu, " ").trim();
      if (/\p{L}{2,}/u.test(text) && !CODE_LIKE(text)) untranslated.push(text);
    } else if (ts.isJsxAttribute(node) && node.initializer) {
      const name = node.name.getText(sourceFile);
      const value = ts.isStringLiteral(node.initializer) ? node.initializer.text : null;
      if (value && SHOWN_ATTRIBUTES.has(name) && /\p{L}{2,}/u.test(value)) untranslated.push(value);
    } else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      // Other Polish strings shown in the interface (messages, labels in objects): a sentence
      // with Polish words; identifiers, class names and keys have none.
      const parent = node.parent;
      const shownAttribute = ts.isJsxAttribute(parent);
      const importPath = ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent);
      if (!shownAttribute && !importPath && POLISH.test(node.text) && /\s/u.test(node.text)) untranslated.push(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return { keys: [...keys], untranslated };
}

function componentPaths(directory) {
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...componentPaths(file));
    } else if (entry.isFile() && entry.name.endsWith(".tsx") && !entry.name.includes(".test.")) {
      files.push(file);
    }
  }
  return files;
}

function compareNames(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function buildStatus(sourceDir = src) {
  const localesDir = path.join(sourceDir, "locales");
  const catalogs = Object.fromEntries(
    fs
      .readdirSync(localesDir)
      .filter((name) => /^[a-z]{2,3}\.json$/u.test(name))
      .sort()
      .map((name) => [name.replace(/\.json$/u, ""), JSON.parse(fs.readFileSync(path.join(localesDir, name), "utf8"))])
  );
  // Every interface language (i18n.ts LOCALES), also those without a catalog yet.
  const declared = [...fs.readFileSync(path.join(sourceDir, "i18n.ts"), "utf8").matchAll(/\{ code: "([a-z]{2,3})", native:/gu)].map((match) => match[1]);
  const languages = ["pl", ...declared.filter((code) => code !== "pl")];
  const files = componentPaths(sourceDir).map((file) => {
    const name = path.basename(file, ".tsx");
    const qualifiedName = path.relative(sourceDir, file).split(path.sep).join("/").replace(/\.tsx$/u, "");
    return { file, name, qualifiedName };
  });
  const nameCounts = new Map();
  for (const { name } of files) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);

  // Keep the UI label stable when a component moves. Qualify names only when they collide.
  const components = files
    .map(({ file, name, qualifiedName }) => ({ file, component: nameCounts.get(name) > 1 ? qualifiedName : name }))
    .sort((left, right) => compareNames(left.component, right.component))
    .map(({ file, component }) => {
      const { keys, untranslated } = measure(file, fs.readFileSync(file, "utf8"));
      const translated = Object.fromEntries(
        Object.entries(catalogs).map(([code, catalog]) => [code, keys.filter((key) => typeof catalog[key] === "string" && catalog[key].trim()).length])
      );
      const state = Object.fromEntries(
        languages.map((code) => {
          if (code === "pl") return [code, "całość"];
          const done = translated[code] ?? 0;
          if (keys.length === 0) return [code, untranslated.length === 0 ? "całość" : "wcale"];
          if (untranslated.length === 0 && done === keys.length) return [code, "całość"];
          return [code, done === 0 ? "wcale" : "częściowo"];
        })
      );
      return { component, translatable: keys.length, notYetTranslatable: untranslated.length, translated, state };
    });
  const areas = JSON.parse(fs.readFileSync(path.join(localesDir, "areas.json"), "utf8"));
  const totals = Object.fromEntries(
    languages.map((code) => [code, Object.fromEntries(["całość", "częściowo", "wcale"].map((state) => [state, components.filter((item) => item.state[code] === state).length]))])
  );
  return { languages, totals, components, areas };
}

const outFile = path.join(src, "locales", "status.json");
if (process.argv[1] && path.resolve(process.argv[1]) === scriptFile) {
  const text = `${JSON.stringify(buildStatus(), null, 1)}\n`;
  if (process.argv.includes("--check")) {
    const saved = fs.existsSync(outFile) ? fs.readFileSync(outFile, "utf8") : "";
    if (saved !== text) {
      console.error("I18N_STATUS_OUT_OF_DATE: node scripts/i18n-status.mjs");
      process.exit(1);
    }
    console.log("I18N_STATUS_PASS");
  } else {
    fs.writeFileSync(outFile, text);
    console.log(`written ${path.relative(root, outFile)}`);
  }
}
