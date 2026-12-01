import { Disclosure, DisclosureSummary } from "../../ui/primitives/Disclosure";
import { ChoiceSelect } from "../../ui/primitives/ChoiceSelect";
import { TextInput, Button } from "../../ui/primitives/controls";
import "./library-search.css";
import { t } from "../../i18n";
import { InfoTip } from "../../ui/feedback/InfoTip";
import {
  useEffect,
  useMemo,
  useRef,
  useState
} from "react";
import {
  createFirmKnowledgeWorkspace,
  getFirmKnowledgeWorkspace,
  searchCaseKnowledge,
  type AuthenticatedUser,
  type CaseKnowledgeHit,
  type CaseListItem,
  type DocumentAttachmentSelection
} from "../../api.js";
import {
  CaseCollaborationPanel
} from "../cases/CaseCollaborationPanel.js";
import {
  DocumentPrivacyPanel
} from "../privacy/DocumentPrivacyPanel.js";

type SearchScope =
  | "FIRM"
  | "CURRENT"
  | "BOTH";

type SearchHitView = {
  source:
    | "FIRM"
    | "CURRENT";
  caseId: string;
  caseName: string;
  caseRole:
    CaseListItem["role"];
  hit: CaseKnowledgeHit;
};

function canAnalyze(
  role:
    CaseListItem["role"]
): boolean {
  return (
    role === "OWNER" ||
    role === "EDITOR" ||
    role === "ANALYST"
  );
}

export function FirmKnowledgePanel({
  user,
  currentCase,
  onUseHit,
  onWorkspaceChange
}: {
  user: AuthenticatedUser;
  currentCase:
    | CaseListItem
    | undefined;
  onUseHit: (
    selection:
      DocumentAttachmentSelection
  ) => void;
  onWorkspaceChange?: (
    workspace:
      | CaseListItem
      | null
  ) => void;
}) {
  const [
    workspace,
    setWorkspace
  ] = useState<
    CaseListItem | null
  >(null);
  const [loading, setLoading] =
    useState(true);
  const [creating, setCreating] =
    useState(false);
  const [error, setError] =
    useState("");
  const [query, setQuery] =
    useState("");
  const [scope, setScope] =
    useState<SearchScope>(
      "BOTH"
    );
  const [
    searching,
    setSearching
  ] = useState(false);
  const searchGeneration = useRef(0);
  const [hasSearched, setHasSearched] = useState(false);
  const [hits, setHits] =
    useState<
      SearchHitView[]
    >([]);
  const [
    refreshToken,
    setRefreshToken
  ] = useState(0);

  async function refreshWorkspace():
    Promise<void> {
    const result =
      await getFirmKnowledgeWorkspace();
    setWorkspace(
      result.workspace
    );
    onWorkspaceChange?.(
      result.workspace
    );
    onWorkspaceChange?.(
      result.workspace
    );
  }

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    void getFirmKnowledgeWorkspace()
      .then((result) => {
        if (!cancelled) {
          setWorkspace(
            result.workspace
          );
          onWorkspaceChange?.(
            result.workspace
          );
          onWorkspaceChange?.(
            result.workspace
          );
        }
      })
      .catch((failure) => {
        if (!cancelled) {
          setError(
            failure instanceof Error
              ? failure.message
              : String(failure)
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const searchableTargets =
    useMemo(() => {
      const result:
        Array<{
          source:
            | "FIRM"
            | "CURRENT";
          item: CaseListItem;
        }> = [];
      if (
        workspace?.canReidentify &&
        (
          scope === "FIRM" ||
          scope === "BOTH"
        )
      ) {
        result.push({
          source: "FIRM",
          item: workspace
        });
      }
      if (
        currentCase?.canReidentify &&
        currentCase.caseKind ===
          "MATTER" &&
        (
          scope === "CURRENT" ||
          scope === "BOTH"
        )
      ) {
        result.push({
          source:
            "CURRENT",
          item:
            currentCase
        });
      }
      return result;
    }, [
      workspace,
      currentCase,
      scope
    ]);

  const visibleHits = hits.filter((hit) =>
    searchableTargets.some((target) => target.item.caseId === hit.caseId)
  );

  async function createWorkspace():
    Promise<void> {
    setCreating(true);
    setError("");
    try {
      const result =
        await createFirmKnowledgeWorkspace();
      setWorkspace(
        result.workspace
      );
      onWorkspaceChange?.(
        result.workspace
      );
      onWorkspaceChange?.(
        result.workspace
      );
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : String(failure)
      );
      await refreshWorkspace()
        .catch(() => {});
    } finally {
      setCreating(false);
    }
  }

  // A changed query, scope or workspace invalidates pending responses and old results.
  useEffect(() => {
    searchGeneration.current += 1;
    setHasSearched(false);
    setHits([]);
    setSearching(false);
    return () => { searchGeneration.current += 1; };
  }, [query, scope, searchableTargets]);

  async function search():
    Promise<void> {
    const clean =
      query.trim();
    if (
      clean.length < 2 ||
      searchableTargets
        .length === 0
    ) {
      return;
    }
    const generation = ++searchGeneration.current;
    setSearching(true);
    setHasSearched(false);
    setHits([]);
    setError("");
    try {
      const result =
        await Promise.all(
          searchableTargets.map(
            async ({
              source,
              item
            }) => ({
              source,
              item,
              result:
                await searchCaseKnowledge(
                  item.caseId,
                  clean,
                  12
                )
            })
          )
        );
      const merged =
        result.flatMap(
          ({
            source,
            item,
            result:
              searchResult
          }) =>
            searchResult.hits.map(
              (hit) => ({
                source,
                caseId:
                  item.caseId,
                caseName:
                  item.displayName ??
                  (
                    source ===
                      "FIRM"
                      ? t("Wiedza kancelarii")
                      : item.caseId
                  ),
                caseRole:
                  item.role,
                hit
              })
            )
        )
        .sort(
          (a, b) =>
            b.hit.score -
              a.hit.score ||
            a.caseId.localeCompare(
              b.caseId
            ) ||
            a.hit.chunkIndex -
              b.hit.chunkIndex
        )
        .slice(0, 16);
      if (generation !== searchGeneration.current) return;
      setHits(merged);
      setHasSearched(true);
    } catch (failure) {
      if (generation !== searchGeneration.current) return;
      setHits([]);
      setError(
        failure instanceof Error
          ? failure.message
          : String(failure)
      );
    } finally {
      if (generation === searchGeneration.current) setSearching(false);
    }
  }

  return (
    <section className="firm-knowledge-panel library-workspace" aria-busy={loading || creating || searching}>
      <div className="firm-knowledge-head">
        <div>
          <p className="eyebrow">
            {t("Know-how kancelarii")}
          </p>
          <h3>
            {t("Prywatna baza wiedzy")}
            <InfoTip>{t("Dokumenty są chronione jak akta sprawy: szyfrowanie, uprawnienia i rotacja klucza. Wyszukiwanie działa lokalnie.")}</InfoTip>
          </h3>
        </div>
        <span className="security-pill">
          {t("Szyfrowane · dostęp według uprawnień")}
        </span>
      </div>

      {loading ? (
        <p className="workspace-empty">
          {t("Sprawdzanie bazy wiedzy…")}
        </p>
      ) : !workspace ? (
        <div className="firm-knowledge-empty">
          <p>
            {t("Nie masz dostępu do bazy wiedzy kancelarii albo nie została jeszcze utworzona.")}
          </p>
          {user.appRole ===
            "ADMIN" && (
            <Button variant="primary"
              type="button"
              disabled={creating}
              onClick={() => {
                void createWorkspace();
              }}
            >
              {creating
                ? t("Tworzę…")
                : t("Utwórz szyfrowaną bazę wiedzy")}
            </Button>
          )}
        </div>
      ) : (
        <>
          <div className="firm-knowledge-meta">
            <strong>
              {workspace.displayName ??
                t("Wiedza kancelarii")}
            </strong>
            <span>
              {t("Rola:")} {workspace.role} {t("· klucz v")}{workspace.keyVersion}
            </span>
          </div>

          {workspace.canReidentify && !workspace.archivedAt &&
            (
              workspace.role ===
                "OWNER" ||
              workspace.role ===
                "EDITOR"
            ) && (
            <Disclosure className="firm-knowledge-ingest">
              <DisclosureSummary>
                {t("Dodaj wiedzę / dokument")}
              </DisclosureSummary>
              <DocumentPrivacyPanel
                caseId={
                  workspace.caseId
                }
                onCaseFilesChange={() =>
                  setRefreshToken(
                    (value) =>
                      value + 1
                  )
                }
              />
            </Disclosure>
          )}

          <CaseCollaborationPanel
            caseId={
              workspace.caseId
            }
            caseRole={
              workspace.role
            }
            onOwnershipTransferred={
              async () => {
                await refreshWorkspace();
              }
            }
          />
        </>
      )}

      <div className="knowledge-search-box">
        <div>
          <p className="eyebrow">
            {t("Wyszukiwanie na tym komputerze")}
          </p>
          <h4>
            {t("Przeszukaj wiedzę i akta")}
          </h4>
        </div>

        <form className="knowledge-search-controls" onSubmit={(event) => { event.preventDefault(); if (!searching && query.trim().length >= 2 && searchableTargets.length) void search(); }}>
          <TextInput
            aria-label={t("Przeszukaj wiedzę i akta")}
            type="search"
            value={query}
            maxLength={500}
            placeholder={t("np. kara umowna, cesja, przedawnienie, stanowisko klienta…")}
            onChange={(event) =>
              setQuery(
                event.target.value
              )
            }
          />
          <ChoiceSelect
            label={t("Zakres")}
            hideLabel
            value={scope}
            onValueChange={(value) => setScope(value as SearchScope)}
            options={[
              { value: "BOTH", label: t("Sprawa + wiedza kancelarii") },
              { value: "CURRENT", label: t("Tylko bieżąca sprawa") },
              { value: "FIRM", label: t("Tylko wiedza kancelarii") }
            ]}
          />
          <Button variant="primary"
            type="submit"
            disabled={
              searching ||
              query.trim()
                .length < 2 ||
              searchableTargets
                .length === 0
            }
          >
            {searching
              ? t("Szukam…")
              : t("Szukaj")}
          </Button>
        </form>
        {!searchableTargets.length ? <p>{t("Przeszukiwanie treści wymaga dostępu do danych oryginalnych w wybranym zakresie.")}</p> : null}

        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}

        {hasSearched && !searching && !error && visibleHits.length === 0 ? (
          <p className="workspace-empty" role="status">
            {t("Nie znaleziono pasujących dokumentów")}
          </p>
        ) : null}

        {visibleHits.length > 0 && (
          <div className="knowledge-search-results">
            {visibleHits.map(
              (item) => (
                <article
                  key={
                    item.caseId +
                    ":" +
                    item.hit
                      .documentId +
                    ":" +
                    item.hit
                      .chunkIndex
                  }
                  className="knowledge-hit"
                >
                  <div className="knowledge-hit-head">
                    <strong>
                      {item.source ===
                      "FIRM"
                        ? t("KNOW-HOW")
                        : t("AKTA SPRAWY")}
                    </strong>
                    <span>
                      {item.caseName} · s. {item.hit.pageStart}
                      {item.hit.pageEnd !==
                      item.hit.pageStart
                        ? "–" + item.hit.pageEnd
                        : ""}
                    </span>
                  </div>
                  <p>
                    {item.hit.text}
                  </p>
                  <div className="knowledge-hit-actions">
                    <small>
                      {t("trafność")} {item.hit.score.toFixed(2)} {t("· fragment")} {item.hit.chunkIndex}
                    </small>
                    <Button
                      type="button"
                      disabled={
                        !canAnalyze(
                          item.caseRole
                        )
                      }
                      onClick={() =>
                        onUseHit({
                          caseId:
                            item.caseId,
                          documentId:
                            item.hit
                              .documentId,
                          chunkIndices: [
                            item.hit
                              .chunkIndex
                          ]
                        })
                      }
                    >
                      {canAnalyze(
                        item.caseRole
                      )
                        ? t("Dodaj do analizy")
                        : t("Tylko odczyt")}
                    </Button>
                  </div>
                </article>
              )
            )}
          </div>
        )}

        {refreshToken > 0 && (
          <p className="field-help">
            {t("Baza wiedzy została zmieniona; nowe dokumenty są już w wyszukiwaniu.")}
          </p>
        )}
      </div>
    </section>
  );
}
