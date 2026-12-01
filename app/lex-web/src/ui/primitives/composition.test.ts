import { expect, it } from "vitest";

// Preserve a single styling/interaction entry point as new screens are introduced.
const screens = import.meta.glob<string>([
  "../../features/**/*.tsx", "../../app/**/*.tsx", "!../../**/*.test.tsx",
], { eager: true, query: "?raw", import: "default" });

it("screens compose the library controls and disclosures", () => {
  expect(Object.keys(screens).length).toBeGreaterThan(100);
  const rawControl = /<(?:button|input|textarea|select|details|summary)(?=[\s/>])/u;
  const exceptions = Object.keys(screens).filter(path => rawControl.test(screens[path]!));
  expect(exceptions).toEqual([]);
});

it("screens use button variants for standard actions", () => {
  const legacyAction = /(?:chat-primary-action|chat-secondary-action|primary-button|secondary-button)/u;
  expect(Object.keys(screens).filter(path => legacyAction.test(screens[path]!))).toEqual([]);
});
