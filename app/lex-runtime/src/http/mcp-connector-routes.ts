import { enableSemanticSearch, resetSemanticIndex, semanticStatus, setSemanticScope } from "../case-law-semantic.js";
import { bielikRoutingModel, setSkillRouter, skillRouter, skillRouterModel, SKILL_ROUTERS, validBielikRouterModel, type SkillRouter } from "../skill-routing-settings.js";
import express from "express";
import { MAX_LETTER_LOGO_BYTES, readLetterSender, saveLetterLogo, saveLetterSender, saveLetterSignature } from "../letter-sender.js";
import { buildCaseLawSource, caseLawServerDocuments, caseLawSyncStatus, resetCaseLawSource, runCaseLawSourceNow, stopCaseLawBuild } from "../case-law-sync.js";
import { importNationalLine, publishedBases } from "../case-law-published.js";
import { jsonLines, packageLine } from "../json-lines.js";
import { CASE_LAW_PACKAGE_FORMAT, CASE_LAW_SOURCES, CaseLawDatabase, caseLawPackageManifest, defaultCaseLawDbDir, hasCaseLawDatabase, setSharedCaseLawDatabase, sharedCaseLawDatabase, type CaseLawImportResult, type CaseLawSource } from "../case-law-db.js";
import { createGunzip, createGzip } from "node:zlib";
import { createWriteStream } from "node:fs";
import { rename, stat, unlink } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { lawHistory } from "../law-history.js";
import { validateSaveAsPath } from "../download-save.js";
import type { Express, Request, Response } from "express";
import { localBrowserAnswers, setupLocalSearxng } from "../searxng-local.js";
import { attemptServerBrowserSession, passCheckInServerBrowser } from "../eli/server-browser-session.js";
import { probeWokandaSession, wokandaRegister } from "../courts/wokanda.js";
import { CaseLawPreviewService } from "../case-law-preview.js";
import { caseLawRepository, packageSource, type StoredCaseLaw } from "../case-law-store.js";
import { localOfflineMode, setLocalOfflineMode } from "../local-offline-mode.js";
import { PublicWebSearch, resetSearxngEngineReport, searxngEngineReport } from "../web-search.js";
import { runWebSearchBenchmark } from "../web-search-benchmark.js";
import {
  SEARCH_ENGINES,
  effectiveSearchOrder,
  saveWebSearchTest,
  firecrawlKeyForced,
  searxngUrlForced,
  setFirecrawlApiKey,
  setSearxngUrl,
  setStartpageSession,
  setStartpageSessionKeep,
  STARTPAGE_HOST,
  webSearchDataDirectory,
  webSearchSettings,
  setAccountModelWebSearch,
  setModelBrowser
} from "../web-search-settings.js";
import { clearLawSourceSession, keepLawSourceSession, lawSourceSessionHeaders } from "../eli/law-source-sessions.js";
import { resolveWindowPage, windowPageRequests } from "../eli/law-source-window-pages.js";
import { DOMAIN_FALLBACK_CHOICES, domainFallbackChoice, setDomainFallbackChoice, type DomainFallbackChoice } from "../domain-fallback.js";
import { SupremeCourtCaseVerifier, supremeCourtCardId } from "../case-law-verifier.js";
import { caseLinkProblem, courtOfSignature } from "../court-of-signature.js";
import {
  AuthError,
  type AuthService
} from "../auth/service.js";
import type {
  LegalFederationToolRuntime
} from "../legal-federation-tool-runtime.js";
import {
  isLexMcpServerId,
  type LexMcpConnectorStore
} from "../lex-mcp-connectors.js";
import {
  fetchSourcePreview,
  type PreviewFetch
} from "../source-preview.js";
import {
  CaseAccessError,
  type LocalCaseAccessService
} from "../case-access.js";
import { buildLegiIndex, defaultLegiIndexDir, latestLegiDump } from "../eli/fr-legi.js";
import { existsSync, promises as legiFs } from "node:fs";
import legiPath from "node:path";
import { nationalLawStore } from "../national-rag/index.js";
import { activeCountry, activeJurisdictionPack, COMPONENT_LABELS, jurisdictionStatus, listJurisdictions, setActiveCountry, setActiveJurisdictionPack } from "../jurisdiction.js";
import { ELI_COUNTRIES, LEGAL_FAMILY_LABELS } from "../eli/eli-countries.js";

export function requireAdmin(
  req: Request,
  res: Response,
  authService: AuthService
): boolean {
  return authorize(req, res, authService, true);
}

/** The signed-in user's id (after requireUser). */
function responseUserId(req: Request, authService: AuthService): string {
  return authService.authenticateAuthorization(req.get("authorization")).user.userId;
}

function requireUser(
  req: Request,
  res: Response,
  authService: AuthService
): boolean {
  return authorize(req, res, authService, false);
}

function authorize(
  req: Request,
  res: Response,
  authService: AuthService,
  adminOnly: boolean
): boolean {
  try {
    const actor = authService.authenticateAuthorization(
      req.get("authorization")
    );
    if (adminOnly && actor.user.appRole !== "ADMIN") {
      res.status(403).json({
        error: "AUTHORIZATION_DENIED"
      });
      return false;
    }
    return true;
  } catch (error) {
    if (error instanceof AuthError) {
      res.status(error.httpStatus).json({
        error: error.code,
        ...(error.retryAfter
          ? { retryAfter: error.retryAfter }
          : {})
      });
      return false;
    }
    throw error;
  }
}

function sendConnectorError(
  res: Response,
  error: unknown
): void {
  const code = error instanceof Error
    ? error.message.split(":", 1)[0]!
    : "LEX_MCP_FAILED";
  const status =
    code === "CEIDG_KEY_NOT_JWT" ||
    code === "CEIDG_KEY_REQUIRED" ||
    code === "SN_SESSION_EMPTY"
      ? 400
      : code === "CEIDG_KEY_REJECTED"
        ? 422
        : code === "CLAUDE_DESKTOP_NOT_INSTALLED" ||
            code === "CLAUDE_DESKTOP_CONFIG_INVALID"
          ? 409
          : code.startsWith("LEX_MCP_")
            ? 503
            : 500;
  res.status(status).json({ error: code });
}

/** The repealed law in a package of the bases, beside the sources of rulings. */
const REPEALED_LAW = "PRAWO_UCHYLONE";
const DATABASE_FILE = "SQLite format 3\0";

/** A stream's first bytes, and the whole stream again for its reader. */
async function opening(stream: Readable, length: number): Promise<{ first: string; body: Readable }> {
  const chunks = stream[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
  let head = Buffer.alloc(0);
  while (head.length < length) {
    const next = await chunks.next();
    if (next.done) break;
    head = Buffer.concat([head, next.value]);
  }
  const whole = async function* (): AsyncGenerator<Buffer> {
    if (head.length) yield head;
    for (let next = await chunks.next(); !next.done; next = await chunks.next()) yield next.value;
  };
  return { first: head.subarray(0, length).toString("latin1"), body: Readable.from(whole(), { objectMode: false }) };
}

export function registerMcpConnectorRoutes(
  app: Express,
  dependencies: {
    authService: AuthService;
    connectors: LexMcpConnectorStore;
    // Osobna instancja dla karty „Wyszukiwanie” — nie ta, której audyt czytają sesje.
    search: LegalFederationToolRuntime;
    // Testy: pobieranie stron źródeł bez sieci.
    previewFetch?: PreviewFetch;
    // Orzeczenia zapisywane w sprawie: tylko w sprawie, do której użytkownik ma dostęp.
    caseAccess?: Pick<LocalCaseAccessService, "assertAccess">;
  }
): void {
  const { authService, connectors, search, previewFetch, caseAccess } = dependencies;
  const caseLawPreview = new CaseLawPreviewService(previewFetch);
  // Orzeczenia w katalogu sprawy: podgląd wymaga dostępu do sprawy, zapis kopii prawa zapisu.
  const caseAllowed = (req: Request, res: Response, caseId: string | undefined, capability: "READ" | "WRITE"): boolean => {
    if (!caseId || !caseAccess) return true;
    try {
      caseAccess.assertAccess(authService.authenticateAuthorization(req.get("authorization")), caseId, capability);
      return true;
    } catch (error) {
      if (error instanceof CaseAccessError || error instanceof AuthError) {
        res.status(error.httpStatus).json({ error: error.code });
        return false;
      }
      throw error;
    }
  };

  app.get(
    "/api/admin/mcp-connectors",
    (req, res) => {
      if (!requireAdmin(req, res, authService)) return;
      res.json(connectors.status());
    }
  );

  app.post(
    "/api/admin/mcp-connectors/:server/install",
    async (req, res) => {
      if (!requireAdmin(req, res, authService)) return;
      const server = String(req.params.server ?? "");
      if (!isLexMcpServerId(server)) {
        res.status(404).json({ error: "UNKNOWN_MCP_SERVER" });
        return;
      }
      try {
        const { tools } = await connectors.install(server, {
          desktop: req.body?.desktop === true
        });
        res.json({ server, tools, status: connectors.status() });
      } catch (error) {
        sendConnectorError(res, error);
      }
    }
  );

  app.post(
    "/api/admin/mcp-connectors/:server/check",
    async (req, res) => {
      if (!requireAdmin(req, res, authService)) return;
      const server = String(req.params.server ?? "");
      if (!isLexMcpServerId(server)) {
        res.status(404).json({ error: "UNKNOWN_MCP_SERVER" });
        return;
      }
      const check = await connectors.check(server);
      res.json({ server, check, status: connectors.status() });
    }
  );

  app.post(
    "/api/admin/mcp-connectors/:server/uninstall",
    (req, res) => {
      if (!requireAdmin(req, res, authService)) return;
      const server = String(req.params.server ?? "");
      if (!isLexMcpServerId(server)) {
        res.status(404).json({ error: "UNKNOWN_MCP_SERVER" });
        return;
      }
      try {
        connectors.uninstall(server, {
          desktop: req.body?.desktop === true
        });
        res.json({ server, status: connectors.status() });
      } catch (error) {
        sendConnectorError(res, error);
      }
    }
  );

  app.put(
    "/api/admin/mcp-connectors/ceidg/key",
    async (req, res) => {
      if (!requireAdmin(req, res, authService)) return;
      const key = typeof req.body?.key === "string" ? req.body.key : "";
      try {
        const result = await connectors.setCeidgKey(key);
        res.json({ ...result, status: connectors.status() });
      } catch (error) {
        sendConnectorError(res, error);
      }
    }
  );

  app.delete(
    "/api/admin/mcp-connectors/ceidg/key",
    (req, res) => {
      if (!requireAdmin(req, res, authService)) return;
      try {
        connectors.clearCeidgKey();
        res.json({ status: connectors.status() });
      } catch (error) {
        sendConnectorError(res, error);
      }
    }
  );

  // Sesja sn.pl po weryfikacji (captcha) wykonanej przez zalogowanego użytkownika w oknie sn.pl aplikacji.
  // Ciasteczek nie zwracamy ani nie logujemy.
  app.put(
    "/api/mcp-search/sn-session",
    (req, res) => {
      if (!requireUser(req, res, authService)) return;
      const cookie = typeof req.body?.cookie === "string" ? req.body.cookie : "";
      const userAgent = typeof req.body?.userAgent === "string" ? req.body.userAgent : "";
      try {
        res.json(connectors.setSnSession(cookie, userAgent));
      } catch (error) {
        sendConnectorError(res, error);
      }
    }
  );

  // Auto-„Gotowe”: aplikacja sonduje snproxy z bieżącymi ciasteczkami okna sn.pl. Gdy przeszło
  // (brak captchy albo rozwiązana), zapisujemy sesję i zwracamy ready:true — aplikacja ponawia
  // zapytanie bez ręcznego kliknięcia. Ciasteczek nie zwracamy ani nie logujemy.
  app.post(
    "/api/mcp-search/sn-session/probe",
    async (req, res) => {
      if (!requireUser(req, res, authService)) return;
      const cookie = typeof req.body?.cookie === "string" ? req.body.cookie : "";
      const userAgent = typeof req.body?.userAgent === "string" ? req.body.userAgent : "";
      try {
        const { ready } = await connectors.probeSnSession(cookie, userAgent);
        if (ready) connectors.setSnSession(cookie, userAgent);
        res.json({ ready });
      } catch (error) {
        sendConnectorError(res, error);
      }
    }
  );

  // Weryfikacja sn.pl wykonana przez serwer (tryb serwerowy, przeglądarka bez okna sn.pl aplikacji):
  // narzędzie sn_captcha_auto konektora SN próbuje przejść ochronę bez okna. Gdy sn.pl odrzuca adres
  // serwera, odpowiedź mówi to wprost; orzeczenia SN są wtedy sprawdzane zastępczo w SAOS.
  app.post(
    "/api/mcp-search/sn-session/server-attempt",
    async (req, res) => {
      if (!requireUser(req, res, authService)) return;
      const reply = await search.direct({ source: "sn", tool: "sn_captcha_auto", arguments: { headless: true } });
      const result = (reply.result ?? {}) as { status?: unknown; steps?: unknown; challenge?: { strona?: unknown; kind?: unknown } };
      let ready = reply.ok && result.status === "OK";
      const noPlaywright = reply.ok && Array.isArray(result.steps) && result.steps.some((step) => /Brak playwright/u.test(String(step)));
      // No Playwright with the connectors: the browser for reading pages (Chromium in Docker,
      // Ustawienia > Wyszukiwarka internetowa) tries sn.pl's check; the session is probed first.
      if (!ready && noPlaywright) {
        const attempt = await passCheckInServerBrowser(
          "https://www.sn.pl/orzecznictwo/SitePages/Baza_orzeczen.aspx",
          connectors.serversDirectory,
          async (cookie, userAgent) => {
            const probe = await connectors.probeSnSession(cookie, userAgent);
            if (probe.ready) connectors.setSnSession(cookie, userAgent);
            return probe;
          }
        ).catch(() => ({ ready: false as const, reason: "SERVER_REJECTED" as const }));
        if (attempt.ready) ready = true;
        else if (attempt.reason !== "SERVER_BROWSER_MISSING") {
          res.json({ ready: false, reason: "SN_SERVER_REJECTED" });
          return;
        }
      }
      res.json({
        ready,
        ...(ready
          ? {}
          : {
              reason: !reply.ok
                ? "SN_CONNECTOR_UNAVAILABLE"
                : Array.isArray(result.steps) && result.steps.some((step) => /Brak playwright/u.test(String(step)))
                  ? "SN_SERVER_BROWSER_MISSING"
                  : "SN_SERVER_REJECTED"
            })
      });
    }
  );

  // Server mode: the server tries a source's bot check in its own headless browser (Playwright with
  // the MCP connectors); without success the user pastes the session from a browser in its network.
  app.post(
    "/api/law-sources/session/server-attempt",
    async (req, res) => {
      if (!requireUser(req, res, authService)) return;
      const host = typeof req.body?.host === "string" ? req.body.host : "";
      res.json(await attemptServerBrowserSession(host, connectors.serversDirectory));
    }
  );

  // The same for a court's wokanda behind a browser check (server mode, no court window).
  app.post(
    "/api/courts/wokanda/session/server-attempt",
    async (req, res) => {
      if (!requireUser(req, res, authService)) return;
      const domain = typeof req.body?.domain === "string" ? req.body.domain.toLowerCase().replace(/^www\./u, "") : "";
      const court = wokandaRegister().sady.find((item) => item.domena === domain);
      if (!court) {
        res.json({ ready: false, reason: "LAW_SOURCE_UNKNOWN" });
        return;
      }
      res.json(
        await passCheckInServerBrowser(
          court.url ?? `https://${court.domena}/wokanda`,
          connectors.serversDirectory,
          (cookie, userAgent) => probeWokandaSession(court.domena, cookie, userAgent),
          undefined,
          undefined,
          (html) => /weryfikacja przeglądarki|g-recaptcha|recaptcha_response|mosparo|cf-challenge|cf-chl-|Just a moment/iu.test(html)
        )
      );
    }
  );

  app.delete(
    "/api/mcp-search/sn-session",
    (req, res) => {
      if (!requireUser(req, res, authService)) return;
      try {
        connectors.clearSnSession();
        res.json({ cleared: true });
      } catch (error) {
        sendConnectorError(res, error);
      }
    }
  );

  // Karta „Wyszukiwanie” (każdy zalogowany użytkownik, tylko odczyt).
  app.get(
    "/api/mcp-search/sources",
    (req, res) => {
      if (!requireUser(req, res, authService)) return;
      const status = connectors.status();
      res.json({
        package: status.package,
        sources: status.servers.map((server) => ({
          id: server.id,
          group: server.group,
          label: server.label,
          ready: server.ready,
          ...(server.lastCheck ? { lastCheck: server.lastCheck } : {})
        }))
      });
    }
  );

  app.get(
    "/api/mcp-search/sources/:server/tools",
    async (req, res) => {
      if (!requireUser(req, res, authService)) return;
      const server = String(req.params.server ?? "");
      if (!isLexMcpServerId(server)) {
        res.status(404).json({ error: "UNKNOWN_MCP_SERVER" });
        return;
      }
      const reply = await search.direct({ source: server });
      if (!reply.ok) {
        res.status(503).json({ error: "MCP_SOURCE_UNAVAILABLE", result: reply.result });
        return;
      }
      const tools = (reply.result as { tools?: unknown }).tools;
      res.json({ source: server, tools: Array.isArray(tools) ? tools : [] });
    }
  );

  app.post(
    "/api/mcp-search/query",
    async (req, res) => {
      if (!requireUser(req, res, authService)) return;
      const source = typeof req.body?.source === "string" ? req.body.source : "";
      const tool = typeof req.body?.tool === "string" ? req.body.tool.trim() : "";
      const args = req.body?.arguments;
      if (!isLexMcpServerId(source)) {
        res.status(404).json({ error: "UNKNOWN_MCP_SERVER" });
        return;
      }
      if (!tool) {
        res.status(400).json({ error: "MCP_TOOL_REQUIRED" });
        return;
      }
      if (args !== undefined && (!args || typeof args !== "object" || Array.isArray(args))) {
        res.status(400).json({ error: "MCP_ARGUMENTS_INVALID" });
        return;
      }
      const reply = await search.direct({ source, tool, arguments: args ?? {} });
      res.json({ source, tool, ok: reply.ok, result: reply.result });
    }
  );

  // Pełny tekst orzeczenia / interpretacji (SN, NSA/WSA, SAOS, KIO, EUREKA, UODO, TSUE)
  // z zaznaczonym fragmentem przywołanym w odpowiedzi, do ręcznej weryfikacji kontekstu.
  app.post(
    "/api/case-law/preview",
    async (req, res) => {
      if (!requireUser(req, res, authService)) return;
      const text = (value: unknown, max: number) =>
        typeof value === "string" && value.trim() && value.length <= max ? value.trim() : undefined;
      const sourceUrl = text(req.body?.sourceUrl, 2000);
      const passage = text(req.body?.passage, 8000);
      const signature = text(req.body?.signature, 200);
      const attributed = text(req.body?.attributed, 4000);
      const previewCase = text(req.body?.caseId, 100);
      if (!sourceUrl || (req.body?.passage !== undefined && !passage && req.body.passage !== "")) {
        res.status(400).json({ error: "CASE_PREVIEW_INVALID" });
        return;
      }
      if (!caseAllowed(req, res, previewCase, "READ")) return;
      try {
        res.json(
          await caseLawPreview.preview({
            sourceUrl,
            ...(passage ? { passage } : {}),
            ...(signature ? { signature } : {}),
            ...(attributed ? { attributed } : {}),
            ...(previewCase ? { caseId: previewCase } : {})
          })
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        const code = /^(SOURCE_PREVIEW|CASE_PREVIEW|SN_FULL_TEXT)_[A-Z0-9_]+$/.test(message) ? message : "CASE_PREVIEW_FAILED";
        res.status(/URL_INVALID|HOST_NOT_ALLOWED|REDIRECT_INVALID/.test(code) ? 400 : 502).json({ error: code });
      }
    }
  );

  // Kopia orzeczenia zapisana w aplikacji (do akt sprawy); źródłem jest karta orzeczenia.
  app.post(
    "/api/case-law/copy",
    async (req, res) => {
      if (!requireUser(req, res, authService)) return;
      const sourceUrl = typeof req.body?.sourceUrl === "string" && req.body.sourceUrl.length <= 2000 ? req.body.sourceUrl.trim() : "";
      const signature = typeof req.body?.signature === "string" && req.body.signature.length <= 200 ? req.body.signature.trim() : "";
      if (!sourceUrl) {
        res.status(400).json({ error: "CASE_PREVIEW_INVALID" });
        return;
      }
      try {
        const caseId = typeof req.body?.caseId === "string" && req.body.caseId.length <= 100 ? req.body.caseId.trim() : "";
        if (!caseAllowed(req, res, caseId, "WRITE")) return;
        res.json(await caseLawPreview.copy({ sourceUrl, ...(signature ? { signature } : {}), ...(caseId ? { caseId } : {}) }));
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        const code = /^(SOURCE_PREVIEW|CASE_PREVIEW|SN_FULL_TEXT)_[A-Z0-9_]+$/.test(message) ? message : "CASE_PREVIEW_FAILED";
        res.status(/URL_INVALID|HOST_NOT_ALLOWED|REDIRECT_INVALID/.test(code) ? 400 : 502).json({ error: code });
      }
    }
  );

  // Orzeczenie wskazane przez użytkownika (karta, sygnatura SN, link blob: z sygnaturą):
  // pobierane z oficjalnej bazy i zapisywane w sprawie; źródłem jest karta.
  const caseVerifier = new SupremeCourtCaseVerifier(previewFetch as never);
  app.post(
    "/api/case-law/resolve",
    async (req, res) => {
      if (!requireUser(req, res, authService)) return;
      const field = (value: unknown, max: number) => (typeof value === "string" && value.length <= max ? value.trim() : "");
      const link = field(req.body?.cardUrl, 2000);
      let signature = field(req.body?.signature, 200);
      const caseId = field(req.body?.caseId, 100);
      if (!caseAllowed(req, res, caseId, "WRITE")) return;
      try {
        const problem = link ? caseLinkProblem(link) : null;
        if (problem?.signature && !signature) signature = problem.signature;
        let cardUrl = link && !problem ? link : "";
        const cardId = cardUrl ? supremeCourtCardId(cardUrl) : null;
        if (cardId) cardUrl = `https://sn.pl/pl/wyszukiwarka-orzeczen?orzeczenie=${encodeURIComponent(cardId)}`;
        if (!cardUrl && signature) {
          if (courtOfSignature(signature) !== "SN") {
            res.status(400).json({ error: "CASE_LAW_SIGNATURE_NOT_SN" });
            return;
          }
          const verified = await caseVerifier.verify({ claim: `sygn. ${signature}`, signature, toolCallId: `resolve-${Date.now()}` });
          if (verified.status !== "FOUND" || !verified.record?.sourceUrl) {
            res.status(404).json({ error: `CASE_LAW_${verified.status}`, reason: verified.reason });
            return;
          }
          cardUrl = verified.record.sourceUrl;
          signature = verified.judgment?.signature ?? signature;
        }
        if (!cardUrl) {
          res.status(400).json({ error: problem?.kind === "BLOB" ? "CASE_LAW_BLOB_NEEDS_SIGNATURE" : "CASE_LAW_REFERENCE_MISSING" });
          return;
        }
        res.json(await caseLawPreview.copy({ sourceUrl: cardUrl, ...(signature ? { signature } : {}), ...(caseId ? { caseId } : {}) }));
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        const code = /^(SOURCE_PREVIEW|CASE_PREVIEW|SN_FULL_TEXT|SN)_[A-Z0-9_]+$/.test(message) ? message : "CASE_LAW_RESOLVE_FAILED";
        res.status(/URL_INVALID|HOST_NOT_ALLOWED|REDIRECT_INVALID/.test(code) ? 400 : 502).json({ error: code });
      }
    }
  );

  // Jurysdykcja (Ustawienia, domyślnie prawo polskie): pakiet kraju z JURYSDYKCJA.md — treść krajowa,
  // skille dziedzinowe, konektory MCP i dostawcy komponentów aplikacji. Brak dostawcy = brak nazwany.
  const jurisdictionView = () => {
    const root = connectors.corpusRoot;
    const active = activeJurisdictionPack();
    const providers = listJurisdictions(root);
    return {
      active,
      // The legal system the application applies: one country, the others off (jurisdiction.ts).
      country: activeCountry(),
      lawDatabase: nationalLawStore()?.status() ?? null,
      countries: [...ELI_COUNTRIES]
        .map((entry) => ({
          code: entry.code,
          name: entry.name,
          // Legal family (category in Settings): the method follows from it (jurisdiction.ts familyMethod).
          family: entry.family,
          familyLabel: LEGAL_FAMILY_LABELS[entry.family],
          ...(entry.familyNote ? { familyNote: entry.familyNote } : {}),
          reading: entry.text?.reading ?? "DO-ZBADANIA",
          note: entry.text?.note ?? "",
          portal: entry.portal,
          pack: providers.find((provider) => provider.country === entry.code)?.pack ?? null
        }))
        .sort((a, b) => a.name.localeCompare(b.name, "pl")),
      jurisdictions: providers.map((provider) => {
        const status = jurisdictionStatus(provider);
        return {
          pack: provider.pack,
          country: provider.country,
          name: provider.name,
          language: provider.language,
          currency: provider.currency,
          connectors: provider.connectorServers,
          missing: status.missing.map((item) => COMPONENT_LABELS[item.component])
        };
      })
    };
  };
  app.get("/api/settings/jurisdiction", (req, res) => {
    if (!requireUser(req, res, authService)) return;
    res.json(jurisdictionView());
  });
  app.put("/api/settings/jurisdiction", (req, res) => {
    if (!requireAdmin(req, res, authService)) return;
    const pack = req.body?.pack;
    const country = typeof req.body?.country === "string" ? req.body.country.trim().toUpperCase() : null;
    const knownPack = typeof pack === "string" && listJurisdictions(connectors.corpusRoot).some((provider) => provider.pack === pack);
    if (!knownPack && !(country && ELI_COUNTRIES.some((entry) => entry.code === country))) {
      res.status(400).json({ error: "JURISDICTION_UNKNOWN" });
      return;
    }
    if (process.env.LEX_JURISDICTION_PACK?.trim() || process.env.LEX_JURISDICTION_COUNTRY?.trim()) {
      res.status(409).json({ error: "JURISDICTION_FIXED_BY_DEPLOYMENT" });
      return;
    }
    if (country) setActiveCountry(connectors.corpusRoot, country);
    else setActiveJurisdictionPack(connectors.corpusRoot, pack as string);
    connectors.jurisdictionChanged();
    res.json(jurisdictionView());
  });

  // French codes without a key: the local index of DILA's LEGI dump (about 1.2 GB download,
  // built in the background once; read by read_national_legislation for legifrance.gouv.fr).
  let legiBuild: { state: "BUILDING" | "FAILED"; files: number; error?: string; started: string } | null = null;
  const legiView = async () => {
    const built = await legiFs.readFile(legiPath.join(defaultLegiIndexDir(), "built.json"), "utf8").then((text) => JSON.parse(text) as Record<string, unknown>).catch(() => null);
    return { built, build: legiBuild };
  };
  app.get("/api/settings/legal-sources/legi", async (req, res) => {
    if (!requireUser(req, res, authService)) return;
    res.json(await legiView());
  });
  app.post("/api/settings/legal-sources/legi/build", async (req, res) => {
    if (!requireAdmin(req, res, authService)) return;
    if (legiBuild?.state === "BUILDING") {
      res.status(409).json({ error: "LEGI_BUILD_RUNNING" });
      return;
    }
    const build: NonNullable<typeof legiBuild> = { state: "BUILDING", files: 0, started: new Date().toISOString() };
    legiBuild = build;
    void latestLegiDump()
      .then((archive) => buildLegiIndex(archive, defaultLegiIndexDir(), { onProgress: (files) => (build.files = files) }))
      .then(() => {
        legiBuild = null;
      })
      .catch((failure: unknown) => {
        build.state = "FAILED";
        build.error = failure instanceof Error ? failure.message : String(failure);
      });
    res.status(202).json(await legiView());
  });

  // Model zapasowy routingu dziedzin (Ustawienia, domyślnie wyłączony): gdy reguły nie
  // wskazały dziedziny, krótkie zapytanie do modelu sesji albo lokalnego Bielika/Mistrala.
  app.get("/api/settings/domain-fallback", (req, res) => {
    if (!requireUser(req, res, authService)) return;
    res.json({ choice: domainFallbackChoice(), choices: DOMAIN_FALLBACK_CHOICES });
  });
  app.put("/api/settings/domain-fallback", (req, res) => {
    if (!requireUser(req, res, authService)) return;
    const choice = req.body?.choice;
    if (typeof choice !== "string" || !DOMAIN_FALLBACK_CHOICES.includes(choice as DomainFallbackChoice)) {
      res.status(400).json({ error: "DOMAIN_FALLBACK_INVALID" });
      return;
    }
    setDomainFallbackChoice(choice as DomainFallbackChoice);
    res.json({ choice: domainFallbackChoice() });
  });

  // Routing spraw i dobór skilli w AUTO (Ustawienia): model sesji albo lokalny Bielik.
  app.get("/api/settings/skill-routing", (req, res) => {
    if (!requireUser(req, res, authService)) return;
    res.json({ router: skillRouter(), routers: SKILL_ROUTERS, model: skillRouterModel(), bielikModel: bielikRoutingModel() });
  });
  app.put("/api/settings/skill-routing", (req, res) => {
    if (!requireUser(req, res, authService)) return;
    const router = req.body?.router;
    const model = req.body?.model;
    if (typeof router !== "string" || !SKILL_ROUTERS.includes(router as SkillRouter) || (model !== undefined && model !== null && !validBielikRouterModel(model))) {
      res.status(400).json({ error: "SKILL_ROUTING_INVALID" });
      return;
    }
    setSkillRouter(router as SkillRouter, model === undefined ? skillRouterModel() : (model as string | null));
    res.json({ router: skillRouter(), model: skillRouterModel(), bielikModel: bielikRoutingModel() });
  });

  // Tryb offline modelu lokalnego (Ustawienia, domyślnie wyłączony): bez źródeł zewnętrznych.
  app.get("/api/settings/local-offline", (req, res) => {
    if (!requireUser(req, res, authService)) return;
    res.json({ enabled: localOfflineMode(), forced: process.env.LEX_LOCAL_OFFLINE === "on" || process.env.LEX_LOCAL_OFFLINE === "off" });
  });
  app.put("/api/settings/local-offline", (req, res) => {
    if (!requireAdmin(req, res, authService)) return;
    const enabled = req.body?.enabled;
    if (typeof enabled !== "boolean") {
      res.status(400).json({ error: "LOCAL_OFFLINE_INVALID" });
      return;
    }
    setLocalOfflineMode(enabled);
    res.json({ enabled: localOfflineMode() });
  });

  // Wyszukiwarka internetowa (Ustawienia): adres SearXNG, test porównawczy z tego komputera, kolejność.
  const webSearchView = () => {
    const settings = webSearchSettings();
    const provider = (process.env.LEX_WEB_SEARCH_PROVIDER ?? "auto").trim().toLowerCase();
    return {
      ...settings,
      effectiveOrder: effectiveSearchOrder(settings),
      engines: SEARCH_ENGINES,
      searxngUrlForced: searxngUrlForced(),
      firecrawlKeyForced: firecrawlKeyForced(),
      providerForced: provider !== "auto" ? provider : null,
      // A Startpage session from the window is held now (Settings show it and offer the window).
      startpageSessionActive: lawSourceSessionHeaders(STARTPAGE_HOST) !== null
    };
  };
  app.get("/api/settings/web-search", (req, res) => {
    if (!requireUser(req, res, authService)) return;
    res.json(webSearchView());
  });
  app.put("/api/settings/web-search", (req, res) => {
    if (!requireAdmin(req, res, authService)) return;
    try {
      if (req.body && "searxngUrl" in req.body) setSearxngUrl(req.body.searxngUrl ?? "");
      if (req.body && "firecrawlApiKey" in req.body) setFirecrawlApiKey(req.body.firecrawlApiKey ?? "");
      if (req.body && "startpageSession" in req.body) setStartpageSession(req.body.startpageSession);
      if (req.body && "accountModelWebSearch" in req.body) setAccountModelWebSearch(req.body.accountModelWebSearch);
      if (req.body && "modelBrowser" in req.body) setModelBrowser(req.body.modelBrowser);
      if (req.body && "startpageSessionKeep" in req.body) {
        setStartpageSessionKeep(req.body.startpageSessionKeep);
        if (req.body.startpageSessionKeep === true) keepLawSourceSession(STARTPAGE_HOST);
      }
      // Startpage turned off: its session is dropped now, not after its time runs out.
      if (req.body?.startpageSession === false) clearLawSourceSession(STARTPAGE_HOST);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : "WEB_SEARCH_SETTINGS_INVALID" });
      return;
    }
    res.json(webSearchView());
  });
  // SearXNG on this computer (Docker or Podman): the configuration with the JSON format on, started
  // when a container engine is here, and the address set once it answers.
  app.post("/api/settings/web-search/searxng-local", async (req, res) => {
    if (!requireAdmin(req, res, authService)) return;
    if (searxngUrlForced()) {
      res.status(409).json({ error: "WEB_SEARCH_SEARXNG_URL_FORCED" });
      return;
    }
    const directory = webSearchDataDirectory();
    if (!directory) {
      res.status(500).json({ error: "WEB_SEARCH_SETTINGS_NOT_CONFIGURED" });
      return;
    }
    const result = await setupLocalSearxng({ directory: legiPath.join(directory, "searxng"), start: req.body?.start !== false, install: req.body?.install === true });
    if (result.reachable) setSearxngUrl(result.url);
    res.json({ local: result, settings: webSearchView() });
  });
  // The browser for reading pages built by JavaScript (Chromium in Docker, 127.0.0.1 only): its
  // state, and installing it for a user of any search engine, not only of the local SearXNG.
  app.get("/api/settings/web-search/browser", async (req, res) => {
    if (!requireUser(req, res, authService)) return;
    res.json({ ready: await localBrowserAnswers() });
  });
  app.post("/api/settings/web-search/browser", async (req, res) => {
    if (!requireAdmin(req, res, authService)) return;
    const directory = webSearchDataDirectory();
    if (!directory) {
      res.status(500).json({ error: "WEB_SEARCH_SETTINGS_NOT_CONFIGURED" });
      return;
    }
    const result = await setupLocalSearxng({ directory: legiPath.join(directory, "searxng"), start: true, install: req.body?.install === true, target: "browser" });
    res.json({ local: result, ready: result.reachable });
  });
  app.post("/api/settings/web-search/test", async (req, res) => {
    if (!requireAdmin(req, res, authService)) return;
    const provider = (process.env.LEX_WEB_SEARCH_PROVIDER ?? "auto").trim().toLowerCase();
    if (provider === "off" || provider === "disabled") {
      res.status(409).json({ error: "WEB_SEARCH_DISABLED" });
      return;
    }
    const search = new PublicWebSearch(process.env, fetch, 10_000, 1_500);
    const settings = webSearchSettings();
    try {
      resetSearxngEngineReport();
      const result = await runWebSearchBenchmark(SEARCH_ENGINES, (engine, query, max) => search.searchEngine(engine, query, max, settings));
      const engines = searxngEngineReport();
      if (engines.answered.length || engines.refused.length) {
        result.scores = result.scores.map((score) => (score.engine === "searxng" ? { ...score, engines } : score));
      }
      saveWebSearchTest(result);
      res.json(webSearchView());
    } catch (error) {
      res.status(500).json({ error: "WEB_SEARCH_TEST_FAILED", description: error instanceof Error ? error.message.slice(0, 200) : "" });
    }
  });

  // Baza orzeczeń (Ustawienia, domyślnie wyłączona): katalog pobranych orzeczeń.
  app.get("/api/case-law/library", (req, res) => {
    if (!requireUser(req, res, authService)) return;
    const repository = caseLawRepository();
    const query = typeof req.query.q === "string" ? req.query.q.slice(0, 200) : "";
    // Server: the state of the synchronised database of all rulings (case-law-db.ts) beside the catalogue.
    res.json({
      enabled: repository?.libraryEnabled() ?? false,
      available: Boolean(repository),
      entries: repository?.catalog(query, 1000) ?? [],
      server: caseLawSyncStatus()
    });
  });
  // The server database's rulings of one source (and one chamber), a page of 50 (database window).
  app.get("/api/case-law/server/documents", (req, res) => {
    if (!requireUser(req, res, authService)) return;
    const source = typeof req.query.source === "string" ? req.query.source.slice(0, 20) : "";
    const court = typeof req.query.court === "string" && req.query.court ? req.query.court.slice(0, 300) : null;
    const offset = Math.max(0, Math.min(1_000_000, Number(req.query.offset) || 0));
    res.json(caseLawServerDocuments(source, court, offset, 50));
  });
  // Search by meaning in the database (raport 29.11: hybrid search): status, and switching it on
  // (the administrator: the model is downloaded once and verified, then documents are indexed).
  app.get("/api/case-law/semantic", (req, res) => {
    if (!requireUser(req, res, authService)) return;
    res.json(semanticStatus(sharedCaseLawDatabase()));
  });
  app.post("/api/case-law/semantic/enable", (req, res) => {
    if (!requireAdmin(req, res, authService)) return;
    const database = () => sharedCaseLawDatabase() ?? (hasCaseLawDatabase(defaultCaseLawDbDir()) ? new CaseLawDatabase(defaultCaseLawDbDir()) : null);
    enableSemanticSearch(() => {
      const held = sharedCaseLawDatabase() ?? database();
      if (held && !sharedCaseLawDatabase()) setSharedCaseLawDatabase(held);
      return held;
    }, () => defaultCaseLawDbDir());
    res.status(202).json(semanticStatus(sharedCaseLawDatabase()));
  });
  // Reset of the semantic index (semantic.sqlite removed; search by words stays), optionally built
  // again; and its scope: BASE (SN, TK, NSA by meaning) or FULL (every document).
  const semanticDatabase = () => {
    const held = sharedCaseLawDatabase() ?? (hasCaseLawDatabase(defaultCaseLawDbDir()) ? new CaseLawDatabase(defaultCaseLawDbDir()) : null);
    if (held && !sharedCaseLawDatabase()) setSharedCaseLawDatabase(held);
    return held;
  };
  app.post("/api/case-law/semantic/reset", (req, res) => {
    if (!requireAdmin(req, res, authService)) return;
    try {
      resetSemanticIndex(semanticDatabase, () => defaultCaseLawDbDir(), req.body?.restart === true);
      res.json(semanticStatus(sharedCaseLawDatabase()));
    } catch (error) {
      res.status(500).json({ error: "SEMANTIC_RESET_FAILED", description: error instanceof Error ? error.message.slice(0, 200) : String(error) });
    }
  });
  app.put("/api/case-law/semantic/scope", (req, res) => {
    if (!requireAdmin(req, res, authService)) return;
    const scope = req.body?.scope;
    if (scope !== "BASE" && scope !== "FULL") {
      res.status(400).json({ error: "SEMANTIC_SCOPE_INVALID" });
      return;
    }
    try {
      setSemanticScope(scope, semanticDatabase, () => defaultCaseLawDbDir());
      res.json(semanticStatus(sharedCaseLawDatabase()));
    } catch (error) {
      res.status(500).json({ error: "SEMANTIC_SCOPE_FAILED", description: error instanceof Error ? error.message.slice(0, 200) : String(error) });
    }
  });
  // "Pobierz teraz" in the window: one source's run at once (administrator; server mode).
  app.post("/api/case-law/sync/run", (req, res) => {
    if (!requireAdmin(req, res, authService)) return;
    const source = typeof req.body?.source === "string" ? req.body.source : "";
    res.json({ started: runCaseLawSourceNow(source), server: caseLawSyncStatus() });
  });
  // A package of the local rulings (user, 2026-11-20): built where a source answers only a browser
  // (sn.pl behind its check) and loaded on another installation; every ruling keeps the source it
  // came from. gzip JSON lines: a manifest, the database's documents, then the library's copies.
  // One package's lines (null when there is nothing to export), shared by the download and by the
  // desktop's "Zapisz jako", which writes straight to the chosen file.
  const caseLawPackageLines = (raw: unknown): Iterator<string> | null => {
    const database = sharedCaseLawDatabase();
    const repository = caseLawRepository();
    const sources = typeof raw === "string" && raw
      ? raw.split(",").filter((item) => (CASE_LAW_SOURCES as readonly string[]).includes(item))
      : Array.isArray(raw) && raw.length
        ? raw.filter((item): item is string => (CASE_LAW_SOURCES as readonly string[]).includes(String(item)))
        : null;
    // Repealed law beside the rulings (user, 2027-01-01): a source of its own in the same package.
    const asked = typeof raw === "string" && raw ? raw.split(",") : Array.isArray(raw) && raw.length ? raw.map(String) : null;
    const history = !asked || asked.includes(REPEALED_LAW) ? lawHistory() : null;
    const acts = history?.held() ?? 0;
    const rulings = !asked || sources?.length;
    const library = repository && rulings ? [...repository.exportEntries(sources)] : [];
    const documents: Record<string, number> = { ...(database && rulings ? database.documentCounts(sources as CaseLawSource[] | null) : {}), ...(acts ? { [REPEALED_LAW]: acts } : {}) };
    if (!library.length && !Object.values(documents).some((count) => count > 0)) return null;
    return (function* () {
      yield caseLawPackageManifest(documents, library.length);
      if (database && rulings) yield* database.exportLines(sources as CaseLawSource[] | null, false);
      if (history && acts) yield* history.exportLines();
      for (const entry of library) yield JSON.stringify({ library: entry });
    })();
  };
  const pumpPackage = (lines: Iterator<string>, gzip: ReturnType<typeof createGzip>) => {
    const pump = () => {
      for (;;) {
        const next = lines.next();
        if (next.done) {
          gzip.end();
          return;
        }
        if (!gzip.write(`${packageLine(next.value)}\n`)) {
          gzip.once("drain", pump);
          return;
        }
      }
    };
    pump();
  };
  app.get("/api/case-law/export", (req, res) => {
    if (!requireUser(req, res, authService)) return;
    const lines = caseLawPackageLines(req.query.sources);
    if (!lines) {
      res.status(404).json({ error: "CASE_LAW_DATABASE_EMPTY" });
      return;
    }
    res.setHeader("Content-Type", "application/gzip");
    res.setHeader("Content-Disposition", `attachment; filename="orzeczenia-${new Date().toISOString().slice(0, 10)}.lexcl.gz"`);
    const gzip = createGzip();
    gzip.pipe(res);
    pumpPackage(lines, gzip);
  });
  // Desktop "Zapisz jako" (user, 2026-12-08): the package goes straight into the file chosen in the
  // native dialog, so a base of hundreds of thousands of rulings no longer travels through the window
  // and back. Written to a ".part" file first: a failed export never leaves half a package under the name.
  app.post("/api/case-law/export-to-file", async (req, res) => {
    if (!requireUser(req, res, authService)) return;
    if (!process.env.LEX_DESKTOP_BOOTSTRAP_TOKEN?.trim()) {
      res.status(403).json({ error: "DOWNLOAD_SAVE_AS_DESKTOP_ONLY" });
      return;
    }
    let target: string;
    try {
      target = await validateSaveAsPath(String(req.body?.path ?? ""));
      if (!target.toLowerCase().endsWith(".gz")) throw new Error("DOWNLOAD_FILE_TYPE_NOT_ALLOWED");
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : "DOWNLOAD_TARGET_INVALID" });
      return;
    }
    const lines = caseLawPackageLines(req.body?.sources);
    if (!lines) {
      res.status(404).json({ error: "CASE_LAW_DATABASE_EMPTY" });
      return;
    }
    const partial = `${target}.part`;
    const gzip = createGzip();
    const output = createWriteStream(partial);
    try {
      const done = pipeline(gzip, output);
      pumpPackage(lines, gzip);
      await done;
      await rename(partial, target);
      res.json({ path: target, filename: legiPath.basename(target), bytes: (await stat(target)).size });
    } catch {
      await unlink(partial).catch(() => undefined);
      res.status(500).json({ error: "CASE_LAW_EXPORT_FAILED" });
    }
  });
  // Loading a package (administrator): streamed, so a base of hundreds of thousands of rulings
  // passes without the JSON body limit; the database is created when this installation has none,
  // and the library is switched on when the package brings copies for it.
  app.post("/api/case-law/import", async (req, res) => {
    if (!requireAdmin(req, res, authService)) return;
    const result: CaseLawImportResult = { format: null, imported: 0, skipped: 0, invalid: 0, sources: {} };
    const repository = caseLawRepository();
    let database = sharedCaseLawDatabase();
    const sent: Readable = req.headers["content-type"] === "application/gzip" ? req.pipe(createGunzip()) : req;
    let taken: string | null = null;
    try {
      // The whole base of repealed law, as published for download: a database file, not lines.
      const { first, body } = await opening(sent, DATABASE_FILE.length);
      if (first === DATABASE_FILE) {
        const history = lawHistory();
        if (!history) throw new Error("CASE_LAW_IMPORT_FAILED");
        taken = legiPath.join(history.directory, `law-history.import-${randomUUID()}.sqlite`);
        await pipeline(body, createWriteStream(taken));
        const added = await history.importFile(taken);
        res.json({ ...result, format: CASE_LAW_PACKAGE_FORMAT, ...added, sources: { [REPEALED_LAW]: added.imported }, server: caseLawSyncStatus() });
        return;
      }
      for await (const line of jsonLines(body)) {
        if (!line.trim()) continue;
        if (result.format === null) {
          // The first line must be the manifest of this format.
          let manifest: { format?: unknown } | null = null;
          try {
            manifest = JSON.parse(line) as { format?: unknown };
          } catch {
            manifest = null;
          }
          if (manifest?.format !== CASE_LAW_PACKAGE_FORMAT) throw new Error("CASE_LAW_PACKAGE_FORMAT_UNKNOWN");
          result.format = CASE_LAW_PACKAGE_FORMAT;
          continue;
        }
        if (line.startsWith('{"library":')) {
          const entry = (JSON.parse(line) as { library: StoredCaseLaw }).library;
          const outcome = repository ? repository.importEntry(entry) : "invalid";
          result[outcome] += 1;
          if (outcome === "imported") {
            const source = packageSource(entry.court);
            result.sources[source] = (result.sources[source] ?? 0) + 1;
          }
          continue;
        }
        if (line.startsWith('{"law":')) {
          const outcome = lawHistory()?.importEntry((JSON.parse(line) as { law: unknown }).law) ?? "invalid";
          result[outcome] += 1;
          if (outcome === "imported") result.sources[REPEALED_LAW] = (result.sources[REPEALED_LAW] ?? 0) + 1;
          continue;
        }
        if (line.startsWith('{"national":')) {
          importNationalLine(line, result, nationalLawStore);
          continue;
        }
        if (!database) {
          database = new CaseLawDatabase(defaultCaseLawDbDir());
          setSharedCaseLawDatabase(database);
        }
        database.importLine(line, result);
      }
      if (result.format === null) throw new Error("CASE_LAW_PACKAGE_FORMAT_UNKNOWN");
      if (repository && Object.keys(result.sources).some((source) => source !== REPEALED_LAW) && !repository.libraryEnabled()) repository.setLibraryEnabled(true);
      res.json({ ...result, server: caseLawSyncStatus() });
    } catch (error) {
      const code = error instanceof Error && error.message === "CASE_LAW_PACKAGE_FORMAT_UNKNOWN" ? error.message : "CASE_LAW_IMPORT_FAILED";
      req.unpipe();
      req.resume();
      res.status(400).json({ error: code, ...result });
    } finally {
      if (taken) await unlink(taken).catch(() => undefined);
    }
  });
  // Pages read by the open window of a source behind a check (desktop): the window asks for the pages
  // the download needs and hands each back as raw bytes (law-source-window-pages.ts).
  app.get("/api/case-law/window-pages", (req, res) => {
    if (!requireAdmin(req, res, authService)) return;
    const host = typeof req.query.host === "string" && /^[a-z0-9.-]{3,80}$/u.test(req.query.host) ? req.query.host : null;
    res.json({ requests: windowPageRequests(host) });
  });
  app.post("/api/case-law/window-pages/:id", express.raw({ type: () => true, limit: "60mb" }), (req, res) => {
    if (!requireAdmin(req, res, authService)) return;
    const id = Number(req.params.id);
    const error = typeof req.query.error === "string" ? req.query.error : "";
    const status = Number(req.query.status);
    const contentType = typeof req.query.type === "string" ? req.query.type.slice(0, 200) : "";
    const body = Buffer.isBuffer(req.body) ? new Uint8Array(req.body) : new Uint8Array();
    const known = Number.isInteger(id) && resolveWindowPage(id, error || !Number.isInteger(status) ? { error: error || "NO_STATUS" } : { status, contentType, body });
    res.status(known ? 204 : 404).end();
  });
  // "Buduj bazę" / "Zatrzymaj" (administrator, any installation): the source is downloaded on request only.
  app.post("/api/case-law/build", (req, res) => {
    if (!requireAdmin(req, res, authService)) return;
    const source = typeof req.body?.source === "string" ? req.body.source.slice(0, 40) : "";
    const changed = req.body?.stop === true ? stopCaseLawBuild(source) : buildCaseLawSource(source);
    res.json({ changed, server: caseLawSyncStatus() });
  });
  // The ready bases on GitHub (case-law-published.ts): what is there beside what is held, loading and stopping.
  app.get("/api/case-law/published", async (req, res) => {
    if (!requireUser(req, res, authService)) return;
    const bases = publishedBases();
    if (!bases) return void res.status(503).json({ error: "PUBLISHED_BASES_UNAVAILABLE" });
    try {
      const server = caseLawSyncStatus();
      const counted = new Map(server.sources.map((item) => [item.source as string, item.documents]));
      const packages = req.query.progress === "1" ? [] : (await bases.packages()).map(({ files, ...item }) => ({ ...item, files: files.length, held: counted.get(item.source) ?? bases.held(item.source), taken: bases.taken({ ...item, files }) }));
      res.json({ packages, progress: bases.status(), server });
    } catch {
      res.status(502).json({ error: "PUBLISHED_BASES_UNAVAILABLE" });
    }
  });
  app.post("/api/case-law/published", (req, res) => {
    if (!requireAdmin(req, res, authService)) return;
    const bases = publishedBases();
    if (!bases) return void res.status(503).json({ error: "PUBLISHED_BASES_UNAVAILABLE" });
    if (req.body?.stop === true) bases.stop();
    else bases.take((Array.isArray(req.body?.sources) ? req.body.sources : []).filter((item: unknown): item is string => typeof item === "string").slice(0, 60));
    res.json({ progress: bases.status(), server: caseLawSyncStatus() });
  });
  // "Resetuj źródło" (administrator): the source's documents and place removed, the build starts again.
  app.post("/api/case-law/reset", (req, res) => {
    if (!requireAdmin(req, res, authService)) return;
    const source = typeof req.body?.source === "string" ? req.body.source.slice(0, 40) : "";
    const result = resetCaseLawSource(source);
    if (result.status !== "RESET") {
      res.status(result.status === "UNKNOWN" ? 404 : 409).json({ error: result.status === "UNKNOWN" ? "CASE_LAW_SOURCE_UNKNOWN" : "CASE_LAW_SOURCE_BUSY", server: caseLawSyncStatus() });
      return;
    }
    res.json({ removed: result.removed, server: caseLawSyncStatus() });
  });
  // Papier firmowy: the sender of the user's letters (name or firm, address, contact).
  app.get("/api/letter-sender", (req, res) => {
    if (!requireUser(req, res, authService)) return;
    res.json(readLetterSender(responseUserId(req, authService)));
  });
  app.put("/api/letter-sender", (req, res) => {
    if (!requireUser(req, res, authService)) return;
    res.json(saveLetterSender(responseUserId(req, authService), req.body));
  });
  // The letterhead's logo: PNG or JPEG, up to 1 MB (raw body); DELETE removes it.
  app.put("/api/letter-sender/logo", express.raw({ type: ["image/png", "image/jpeg"], limit: MAX_LETTER_LOGO_BYTES }), (req, res) => {
    if (!requireUser(req, res, authService)) return;
    try {
      saveLetterLogo(responseUserId(req, authService), Buffer.isBuffer(req.body) ? req.body : null);
      res.json(readLetterSender(responseUserId(req, authService)));
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : "LETTER_LOGO_INVALID" });
    }
  });
  app.delete("/api/letter-sender/logo", (req, res) => {
    if (!requireUser(req, res, authService)) return;
    saveLetterLogo(responseUserId(req, authService), null);
    res.json(readLetterSender(responseUserId(req, authService)));
  });
  // The graphic signature or stamp above the signature line of letters: PNG or JPEG, up to 1 MB.
  app.put("/api/letter-sender/signature", express.raw({ type: ["image/png", "image/jpeg"], limit: MAX_LETTER_LOGO_BYTES }), (req, res) => {
    if (!requireUser(req, res, authService)) return;
    try {
      saveLetterSignature(responseUserId(req, authService), Buffer.isBuffer(req.body) ? req.body : null);
      res.json(readLetterSender(responseUserId(req, authService)));
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : "LETTER_LOGO_INVALID" });
    }
  });
  app.delete("/api/letter-sender/signature", (req, res) => {
    if (!requireUser(req, res, authService)) return;
    saveLetterSignature(responseUserId(req, authService), null);
    res.json(readLetterSender(responseUserId(req, authService)));
  });
  // The library is one for the whole installation: switching it and removing from it is the administrator's.
  app.put("/api/case-law/library", (req, res) => {
    if (!requireAdmin(req, res, authService)) return;
    const repository = caseLawRepository();
    if (!repository || typeof req.body?.enabled !== "boolean") {
      res.status(400).json({ error: "CASE_LAW_LIBRARY_INVALID" });
      return;
    }
    repository.setLibraryEnabled(req.body.enabled);
    res.json({ enabled: repository.libraryEnabled() });
  });
  app.post("/api/case-law/library/remove", (req, res) => {
    if (!requireAdmin(req, res, authService)) return;
    const cardUrl = typeof req.body?.cardUrl === "string" ? req.body.cardUrl : "";
    res.json({ removed: Boolean(cardUrl) && (caseLawRepository()?.remove(cardUrl) ?? false) });
  });

  // Podgląd strony źródła w aplikacji: tylko oficjalne domeny, bez skryptów.
  app.post(
    "/api/mcp-search/source-preview",
    async (req, res) => {
      if (!requireUser(req, res, authService)) return;
      const url = typeof req.body?.url === "string" ? req.body.url.trim() : "";
      try {
        const preview = await fetchSourcePreview(url, previewFetch);
        res.json(
          preview.kind === "pdf"
            ? { kind: "pdf", url: preview.url, base64: preview.data.toString("base64") }
            : preview
        );
      } catch (error) {
        const code = error instanceof Error && /^SOURCE_PREVIEW_[A-Z0-9_]+$/.test(error.message)
          ? error.message
          : "SOURCE_PREVIEW_FAILED";
        res.status(/URL_INVALID|HOST_NOT_ALLOWED|REDIRECT_INVALID/.test(code) ? 400 : 502).json({ error: code });
      }
    }
  );
}
