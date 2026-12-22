import { readSourceText } from "./readSourceText.js";
import { describe, expect, it } from "vitest";

const timelineSource = readSourceText(
  new URL("../src/v4/ConversationTimeline.tsx", import.meta.url),
  "utf8",
);

describe("conversation timeline bottom mask guard", () => {
  it("keeps the no-dock back-to-bottom button above the transparent click guard", () => {
    expect(timelineSource).toContain('data-v4-message-mask-guard="true"');
    expect(timelineSource).toMatch(
      /className="pointer-events-auto absolute bottom-3 start-1\/2 z-30 -translate-x-1\/2 rtl:translate-x-1\/2 shadow-sm"/,
    );
  });
});
