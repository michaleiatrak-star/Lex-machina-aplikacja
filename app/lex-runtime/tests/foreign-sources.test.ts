import { describe, expect, it } from "vitest";
import { LegalFederationToolRuntime } from "../src/legal-federation-tool-runtime.js";

describe("auxiliary sources under another country's law", () => {
  it("offer the web and the country's legislation, never the Polish registers and courts", () => {
    const runtime = Object.create(LegalFederationToolRuntime.prototype) as LegalFederationToolRuntime;
    const names = runtime.foreignSchemas().map((schema) => schema.function.name);
    expect(names).toEqual(expect.arrayContaining(["web_search", "fetch_auxiliary_legal_source", "read_national_legislation"]));
    for (const polish of ["list_federated_legal_sources", "search_federated_legal_sources", "get_federated_legal_document", "call_federated_legal_source", "federated_legal_coverage"]) expect(names).not.toContain(polish);
    expect(runtime.foreignPromptAppendix()).not.toMatch(/ISAP|SAOS|cbosa|EUREKA|KRS|verify_legal_reference/u);
  });
});
