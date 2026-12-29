import net from "node:net";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { lenientGet, malformedHeader } from "./lenient-fetch.js";

describe("an answer with a character HTTP does not allow in a header", () => {
  it("is refused by fetch and read by the lenient parser", async () => {
    const server = net.createServer((socket) => {
      socket.once("data", () => socket.end("HTTP/1.1 200 OK\r\nX-Nota: a\u0001b\r\nSet-Cookie: s=1\r\nContent-Type: text/html; charset=UTF-8\r\nConnection: close\r\n\r\nTreść orzeczenia"));
      socket.on("error", () => undefined);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    try {
      const refused = await fetch(url).then(() => null, (error: unknown) => error);
      expect(malformedHeader(refused)).toBe(true);
      const reply = await lenientGet(url, { accept: "*/*" }, AbortSignal.timeout(5_000));
      expect(reply.status).toBe(200);
      expect(reply.headers.get("x-nota")).toBe("ab");
      expect(reply.headers.getSetCookie()).toEqual(["s=1"]);
      expect(await reply.text()).toBe("Treść orzeczenia");
      expect(malformedHeader(new TypeError("fetch failed", { cause: { code: "ECONNRESET" } }))).toBe(false);
    } finally {
      server.close();
    }
  });
});
