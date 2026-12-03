import net from "node:net";
import { describe, expect, it } from "vitest";
import { diagnoseConnection } from "../src/case-law-sync.js";

// User 2026-12-03: every source stood on "brak połączenia ze źródłem (ECONNRESET)"; the message now
// says where the connection breaks, so the source can be told apart from the computer.
describe("diagnosis of a failed connection", () => {
  it("names a host without an address as a DNS failure", async () => {
    expect(await diagnoseConnection("zrodlo-ktorego-nie-ma.invalid", 3_000)).toMatch(/^diagnoza zrodlo-ktorego-nie-ma\.invalid: brak adresu \(DNS/u);
  });

  it("names a TLS handshake broken after TCP (a filter inspecting HTTPS, or a block)", async () => {
    const server = net.createServer((socket) => socket.destroy());
    await new Promise<void>((resolve) => server.listen(443, "127.0.0.1", resolve)).catch(() => undefined);
    if (!server.listening) return; // port 443 needs privileges on this machine
    try {
      expect(await diagnoseConnection("localhost", 3_000)).toMatch(/TCP działa, TLS zerwane/u);
    } finally {
      server.close();
    }
  });
});
