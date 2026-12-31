import { describe, expect, it } from "vitest";
import { prefetchingFetch } from "../src/eli/prefetch.js";

const base = "https://api.sejm.gov.pl/eli/acts/";
const wait = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("reading acts ahead of the copy", () => {
  it("asks each address once, a few acts at a time, and gives the same answer", async () => {
    const asked: string[] = [];
    const fetcher = async (url: string) => {
      asked.push(url);
      return url.endsWith(".pdf") ? new Response(`plik ${url}`) : Response.json({ url, textPDF: true });
    };
    const elis = ["DU/2001/1", "DU/2001/2", "DU/2001/3", "DU/2001/4"];
    const read = prefetchingFetch(fetcher, elis, 2);
    expect(await (await read(`${base}DU/2001/1`)).json()).toMatchObject({ textPDF: true });
    await wait();
    expect(asked.filter((url) => url.includes("DU/2001/4"))).toEqual([]);
    for (const eli of elis.slice(1)) {
      await (await read(`${base}${eli}`)).json();
      expect(await (await read(`${base}${eli}/text.pdf`)).text()).toBe(`plik ${base}${eli}/text.pdf`);
    }
    expect(asked.length).toBe(new Set(asked).size);
    // An act not on the list is asked as it always was.
    await read(`${base}DU/1997/483`);
    expect(asked.at(-1)).toBe(`${base}DU/1997/483`);
  });

  it("a failed read ahead is asked again", async () => {
    let failures = 1;
    const read = prefetchingFetch(async (url) => {
      if (url.endsWith("DU/2001/2") && failures-- > 0) throw new Error("fetch failed");
      return Response.json({ url });
    }, ["DU/2001/1", "DU/2001/2"]);
    await read(`${base}DU/2001/1`);
    await wait();
    expect(await (await read(`${base}DU/2001/2`)).json()).toEqual({ url: `${base}DU/2001/2` });
  });
});
