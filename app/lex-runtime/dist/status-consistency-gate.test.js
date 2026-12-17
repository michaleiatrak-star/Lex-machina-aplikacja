import { describe, expect, it } from "vitest";
import { FinalizationGate, markUnverifiedReferences } from "./finalization-gate.js";
import { applyAutomaticVerificationMarkers } from "./gate-i-auto-verification.js";
import { evaluateStatusConsistency, reconcileStatusMarkers, stripUnbackedVerificationMarkers } from "./status-consistency-gate.js";
import { publicEvidenceBundle } from "./session-executor.js";
import { VerificationLedger } from "./verification-ledger.js";
const KK = "https://api.sejm.gov.pl/eli/acts/DU/2025/383/text.pdf";
const VER_233 = `✅ [VER: ${KK}#page=97, 2026-10-02]`;
const VER_234 = `✅ [VER: ${KK}#page=98, 2026-10-02]`;
function ledgerWithKk() {
    const ledger = new VerificationLedger();
    for (const [claim, page] of [
        ["art. 233 KK", 97],
        ["art. 234 KK", 98]
    ]) {
        ledger.add({
            claim,
            kind: "statute",
            status: "VERIFIED",
            sourceUrl: KK,
            sourceAnchorUrl: `${KK}#page=${page}`,
            sourceTier: "R1",
            fetchedAt: "2026-10-02T10:00:00.000Z",
            verificationMethod: "web_fetch_pdf",
            sourceFormat: "PDF",
            temporalMode: "CURRENT",
            temporalFreshnessStatus: "CURRENT"
        });
    }
    return ledger;
}
// Odpowiedź z błędu zgłoszonego 2026-10-02: najpierw ✅, w podsumowaniu ⚠️ i „potencjalnie”.
const CONTRADICTORY_ANSWER = [
    `Fałszywe zeznania: art. 233 KK ${VER_233}`,
    `Fałszywe oskarżenie: art. 234 KK ${VER_234}`,
    "",
    "Podsumowanie: potencjalnie art. 233 i 234 KK ⚠️ [NIEWERYFIKOWANE]"
].join("\n");
describe("G39I status consistency gate", () => {
    it("detects a provision marked VERIFIED and later NIEWERYFIKOWANE", () => {
        const report = evaluateStatusConsistency(CONTRADICTORY_ANSWER, new VerificationLedger());
        expect(report.result).toBe("BLOCKED");
        expect(report.findings).toEqual(expect.arrayContaining([
            expect.objectContaining({ key: "art. 233 kk", code: "CONFLICTING_STATUS", lines: [1, 4] }),
            expect.objectContaining({ key: "art. 234 kk", code: "CONFLICTING_STATUS", lines: [2, 4] })
        ]));
    });
    it("names the contradiction with the ledger and the mixing with application assessment", () => {
        const report = evaluateStatusConsistency(CONTRADICTORY_ANSWER, ledgerWithKk());
        const codes = report.findings.map((finding) => `${finding.key}:${finding.code}`);
        expect(codes).toEqual(expect.arrayContaining([
            "art. 233 kk:STATUS_CONTRADICTS_LEDGER",
            "art. 233 kk:STATUS_MIXED_WITH_APPLICATION",
            "art. 234 kk:STATUS_CONTRADICTS_LEDGER"
        ]));
    });
    it("repairs the summary from the ledger so each provision has one status", () => {
        const ledger = ledgerWithKk();
        const repaired = reconcileStatusMarkers(CONTRADICTORY_ANSWER, ledger);
        expect(repaired.repaired).toBe(1);
        expect(repaired.text).not.toContain("NIEWERYFIKOWANE");
        expect(repaired.text.split("\n")[3]).toBe(`Podsumowanie: potencjalnie art. 233 i 234 KK ${VER_233} ${VER_234}`);
        expect(evaluateStatusConsistency(repaired.text, ledger).result).toBe("PASS");
        expect(new FinalizationGate().evaluate(repaired.text, ledger).result).toBe("PASS");
    });
    it("flags two contradictory markers on one line", () => {
        const text = `Art. 233 KK ${VER_233} – ocena: ⚠️ [NIEWERYFIKOWANE]`;
        const report = evaluateStatusConsistency(text, new VerificationLedger());
        expect(report.findings[0]).toMatchObject({
            key: "art. 233 kk",
            code: "CONFLICTING_STATUS",
            statuses: ["CONFLICT"]
        });
        const repaired = reconcileStatusMarkers(text, ledgerWithKk());
        expect(repaired.text).toBe(`Art. 233 KK ${VER_233} – ocena:`);
    });
    it("keeps NIEWERYFIKOWANE for the unverified provision in a mixed group", () => {
        const text = "Zob. art. 233 KK i art. 999 KK ⚠️ [NIEWERYFIKOWANE]";
        const ledger = ledgerWithKk();
        const repaired = reconcileStatusMarkers(text, ledger);
        expect(repaired.text).toBe(`Zob. art. 233 KK ${VER_233} i art. 999 KK ⚠️ [NIEWERYFIKOWANE]`);
        expect(evaluateStatusConsistency(repaired.text, ledger).result).toBe("PASS");
    });
    it("drops an invented VER marker and keeps the unverified status", () => {
        const text = "Znaczenie ma art. 5 KC ⚠️ [NIEWERYFIKOWANE]. ✅ [VER: https://eli.gov.pl/fake, 2026-09-15]";
        const repaired = reconcileStatusMarkers(text, ledgerWithKk());
        expect(repaired.text).toBe("Znaczenie ma art. 5 KC ⚠️ [NIEWERYFIKOWANE].");
        expect(evaluateStatusConsistency(repaired.text, ledgerWithKk()).result).toBe("PASS");
    });
    it("does not invent VERIFIED without a ledger record", () => {
        const text = [
            `Art. 233 KK ${VER_233}`,
            "Podsumowanie: art. 233 KK ⚠️ [NIEWERYFIKOWANE]"
        ].join("\n");
        const repaired = reconcileStatusMarkers(text, new VerificationLedger());
        expect(repaired).toEqual({ text, repaired: 0 });
        expect(evaluateStatusConsistency(text, new VerificationLedger()).result).toBe("BLOCKED");
    });
    it("resolves a bare article to the only act it is cited with", () => {
        const text = [
            `Art. 233 KK ${VER_233}`,
            "Wniosek: art. 233 ⚠️ [NIEWERYFIKOWANE]"
        ].join("\n");
        const report = evaluateStatusConsistency(text, new VerificationLedger());
        expect(report.findings[0]).toMatchObject({ key: "art. 233 kk", code: "CONFLICTING_STATUS" });
    });
    it("passes a consistent answer and reports an unattributable marker without blocking", () => {
        const text = [
            `Art. 233 KK ${VER_233}`,
            `Podsumowanie: art. 233 KK ${VER_233}`,
            "Pozycje oznaczone ⚠️ [NIEWERYFIKOWANE] wymagają sprawdzenia."
        ].join("\n");
        const report = evaluateStatusConsistency(text, ledgerWithKk());
        expect(report.result).toBe("PASS");
        expect(report.provisions).toEqual([
            { key: "art. 233 kk", status: "VERIFIED", lines: [1, 2] }
        ]);
        expect(report.orphanUnverifiedLines).toEqual([3]);
    });
    it("treats a hyphenated range as one citation, not separate provisions", () => {
        const report = evaluateStatusConsistency("Art. 233–234 KK ⚠️ [NIEWERYFIKOWANE]", new VerificationLedger());
        expect(report.provisions.map((item) => item.key)).toEqual(["art. 233 kk"]);
    });
    // Kolejność jak w SafeSessionExecutor po szkicu modelu.
    function finalize(text, ledger) {
        const stripped = stripUnbackedVerificationMarkers(text, ledger);
        const auto = applyAutomaticVerificationMarkers(stripped.text, ledger);
        const pre = new FinalizationGate().evaluate(auto.text, ledger);
        const marked = pre.result === "BLOCKED" ? markUnverifiedReferences(auto.text, pre) : auto.text;
        const reconciled = reconcileStatusMarkers(marked, ledger).text;
        return {
            text: reconciled,
            removed: stripped.removed,
            finalization: new FinalizationGate().evaluate(reconciled, ledger).result,
            status: evaluateStatusConsistency(reconciled, ledger).result
        };
    }
    // Błąd zgłoszony 2026-10-03: model sam dopisał ✅ z linkiem do aktu bez kotwicy.
    it("replaces a model-written VER marker with the ledger marker instead of blocking", () => {
        const result = finalize(`Art. 233 KK ✅ [VER: ${KK}, 2026-10-03] chroni wymiar sprawiedliwości.`, ledgerWithKk());
        expect(result.removed).toBe(1);
        expect(result.finalization).toBe("PASS");
        expect(result.status).toBe("PASS");
        expect(result.text).toBe(`Art. 233 KK chroni wymiar sprawiedliwości. ${VER_233}`);
    });
    // Bielik 2026-11-06: "VERIFIED (tekst jednolity) ✅ ✅ [VER: …]" and "✅ ✅ [VER: …]" after a bare ✅.
    it("one ✅ per marker: the model's own ✅ before the ledger marker goes", () => {
        expect(finalize(`Art. 234 KK: VERIFIED ✅ ${VER_234}`, ledgerWithKk()).text).toBe(`Art. 234 KK: VERIFIED ${VER_234}`);
        const bare = finalize(`Art. 233 KK chroni wymiar sprawiedliwości. ✅`, ledgerWithKk()).text;
        expect(bare).toBe(`Art. 233 KK chroni wymiar sprawiedliwości. ${VER_233}`);
    });
    it("keeps a ledger marker the model copied exactly", () => {
        const text = `Art. 234 KK ${VER_234} dotyczy fałszywego oskarżenia.`;
        expect(stripUnbackedVerificationMarkers(text, ledgerWithKk())).toEqual({ text, removed: 0 });
    });
    it("never turns a model-written VER marker into verification", () => {
        const result = finalize(`Art. 238 KK ✅ [VER: ${KK}, 2026-10-03] dotyczy fałszywego zawiadomienia.`, ledgerWithKk());
        expect(result.text).not.toContain("✅");
        expect(result.text).toContain("Art. 238 KK ⚠️ [NIEWERYFIKOWANE]");
        expect(result.finalization).toBe("DEGRADED");
    });
    it("marks a verified paragraph next to an unverified one in the same enumeration", () => {
        const ledger = ledgerWithKk();
        ledger.add({
            claim: "art. 233 § 1 KK",
            kind: "statute",
            status: "VERIFIED",
            sourceUrl: KK,
            sourceAnchorUrl: `${KK}#page=97`,
            sourceTier: "R1",
            fetchedAt: "2026-10-02T10:00:00.000Z",
            verificationMethod: "web_fetch_pdf",
            sourceFormat: "PDF",
            temporalMode: "CURRENT",
            temporalFreshnessStatus: "CURRENT"
        });
        const result = finalize("Art. 233 § 1 KK i art. 233 § 6 KK oraz art. 234 KK.", ledger);
        expect(result.status).toBe("PASS");
        expect(result.finalization).toBe("DEGRADED");
        expect(result.text).toContain(`Art. 233 § 1 KK ${VER_233} i art. 233 § 6 KK ⚠️ [NIEWERYFIKOWANE]`);
    });
    it("splits a group with both markers after a verified and an unverified provision (Gemini, 2026-10-05)", () => {
        const answer = [
            `Art. 233 KK i art. 232a KK ${VER_233} ⚠️ [NIEWERYFIKOWANE]`,
            `Fałszywe zeznania: art. 233 KK ${VER_233}`
        ].join("\n");
        const ledger = ledgerWithKk();
        expect(evaluateStatusConsistency(answer, ledger).result).toBe("BLOCKED");
        const repaired = reconcileStatusMarkers(answer, ledger);
        expect(repaired.text.split("\n")[0]).toBe(`Art. 233 KK ${VER_233} i art. 232a KK ⚠️ [NIEWERYFIKOWANE]`);
        expect(evaluateStatusConsistency(repaired.text, ledger).result).toBe("PASS");
    });
});
describe("ChatGPT answer 233/234/238 KK (2026-10-05)", () => {
    function ledger() {
        const result = new VerificationLedger();
        for (const [claim, page] of [["art. 233 KK", 54], ["art. 234 KK", 55], ["art. 238 KK", 55], ["art. 232 KK", 54], ["art. 237 KK", 55]]) {
            result.add({
                claim,
                kind: "statute",
                status: "VERIFIED",
                sourceUrl: KK,
                sourceAnchorUrl: `${KK}#page=${page}`,
                sourceTier: "R1",
                fetchedAt: "2026-10-05T10:00:00.000Z",
                verificationMethod: "web_fetch_pdf",
                sourceFormat: "PDF",
                temporalMode: "CURRENT",
                temporalFreshnessStatus: "CURRENT"
            });
        }
        return result;
    }
    const P55 = `✅ [VER: ${KK}#page=55, 2026-10-05]`;
    it("appends one marker for two provisions from the same page", () => {
        const line = "Wtedy trzeba ustalić, czy zachowanie obejmuje wyłącznie art. 238 KK, czy także znamiona art. 234 KK.";
        expect(applyAutomaticVerificationMarkers(line, ledger()).text).toBe(`${line} ${P55}`);
    });
    it("marks provisions cited only in gate blocks as auxiliary sources", () => {
        const answer = [
            "Art. 233 KK – kłamstwo w zeznaniach.",
            "Art. 238 KK – fałszywe zawiadomienie.",
            "WYJ-GATE",
            "",
            "Art. 233 KK: S1 — sąsiednie art. 232 i 234; S2 — przepisy rozdziału.",
            "Art. 238 KK: S1 — sąsiednie art. 237 i 239; S2 — brak."
        ].join("\n");
        const roles = publicEvidenceBundle(ledger().all(), answer).map((item) => `${item.claim}:${item.role ?? "-"}`);
        expect(roles).toEqual([
            "art. 233 KK:-", "art. 234 KK:-", "art. 238 KK:-", "art. 232 KK:gate", "art. 237 KK:gate"
        ]);
    });
});
describe("a ⚠️ shared with a Dz.U. reference", () => {
    it("stays with the unverified journal when the verified article in the line drops it", () => {
        const text = `Fałszywe zeznania: art. 233 KK (t.j. Dz.U. 2025 poz. 9999) ${VER_233} ⚠️ [NIEWERYFIKOWANE]`;
        const ledger = ledgerWithKk();
        // The journal was checked and not found (as gate-i auto-verification records it).
        ledger.add({
            claim: "Dz.U. 2025 poz. 9999",
            kind: "journal",
            status: "UNVERIFIED",
            sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2025/9999/text.html",
            sourceTier: "R1",
            fetchedAt: "2026-10-02T10:00:00.000Z",
            verificationMethod: "web_fetch",
            evidence: "Official source was fetched, but the requested reference was not found in the fetched text."
        });
        expect(new FinalizationGate().evaluate(text, ledger).result).not.toBe("BLOCKED");
        const repaired = reconcileStatusMarkers(text, ledger).text;
        expect(repaired).toBe(`Fałszywe zeznania: art. 233 KK (t.j. Dz.U. 2025 poz. 9999 ⚠️ [NIEWERYFIKOWANE]) ${VER_233}`);
        expect(new FinalizationGate().evaluate(repaired, ledger).result).not.toBe("BLOCKED");
    });
});
describe("a claim that everything was verified", () => {
    it("is qualified when the answer shows ⚠️, left alone otherwise (live C12-008)", async () => {
        const { qualifyCompleteVerificationClaims } = await import("./status-consistency-gate.js");
        const marked = "art. 480² § 2 pkt 1 KPC ✅\nZweryfikowano 14/14 pozycji.\nart. 458⁵ KPC ⚠️ [NIEWERYFIKOWANE]";
        expect(qualifyCompleteVerificationClaims(marked)).toContain("Zweryfikowano 14/14 pozycji (z wyjątkiem pozycji oznaczonych ⚠️).");
        expect(qualifyCompleteVerificationClaims("Sprawdziłem wszystkie przepisy.\nart. 6 KC ⚠️ [NIEWERYFIKOWANE]")).toContain("Sprawdziłem wszystkie przepisy (z wyjątkiem pozycji oznaczonych ⚠️).");
        expect(qualifyCompleteVerificationClaims("Zweryfikowano 3/3 pozycji.\nart. 6 KC ✅")).toBe("Zweryfikowano 3/3 pozycji.\nart. 6 KC ✅");
        expect(qualifyCompleteVerificationClaims("Zweryfikowano 2/3 pozycji.\nart. 6 KC ⚠️ [NIEWERYFIKOWANE]")).not.toContain("z wyjątkiem");
        const already = "Zweryfikowano 5/5 pozycji (poza art. 7 ⚠️ [NIEWERYFIKOWANE]).";
        expect(qualifyCompleteVerificationClaims(already)).toBe(already);
    });
    it("🟨 [KOTWICA-URZĘDOWA] przy sygnaturze orzeczenia albo bez kotwicy w rejestrze → ⚠️ [NIEWERYFIKOWANE]", () => {
        const ledger = new VerificationLedger();
        const { text } = stripUnbackedVerificationMarkers("Orzeczenie SN o sygn. SDI 8/12 🟨 [KOTWICA-URZĘDOWA] nie zostało odczytane.\nArt. 80 Prawa o adwokaturze 🟨 [KOTWICA-URZĘDOWA: arslege.pl, lexlege.pl]", ledger);
        expect(text).not.toContain("KOTWICA");
        expect(text.match(/⚠️ \[NIEWERYFIKOWANE\]/gu)).toHaveLength(2);
    });
    it("⚠️ [NIEWERYFIKOWANE — powód] (myślnik) to ten sam znacznik co z dwukropkiem", () => {
        const { text } = stripUnbackedVerificationMarkers("SN, sygn. SDI 8/12 ⚠️ [NIEWERYFIKOWANE — sn.pl HTTP 403, 2026-11-15].", new VerificationLedger());
        expect(text).toBe("SN, sygn. SDI 8/12 ⚠️ [NIEWERYFIKOWANE: sn.pl HTTP 403, 2026-11-15].");
    });
    it("a Dz.U. address's own ⚠️ on an article's line is not the article's status (live CLI test 2026-12-17)", () => {
        const text = "Art. 415 KC brzmi: „Kto z winy swej…”. Po t.j. jedyna zmiana (Dz.U. 2026 poz. 507 ⚠️ [NIEWERYFIKOWANE], od 1.11.2028) dotyczy innego przepisu. ✅ [VER: https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.pdf#page=42, 2026-11-19]";
        const report = evaluateStatusConsistency(text, new VerificationLedger());
        expect(report.findings.filter((finding) => finding.code === "CONFLICTING_STATUS")).toEqual([]);
        expect(report.provisions.find((provision) => provision.key === "art. 415 kc")?.status).toBe("VERIFIED");
    });
});
