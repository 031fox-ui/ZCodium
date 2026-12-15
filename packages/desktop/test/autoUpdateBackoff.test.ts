import { describe, expect, it } from "vitest";
import { resolveAutoUpdateBackoffDelayMs } from "../src/main/autoUpdateBackoff.js";

const FIFTEEN_MIN = 15 * 60 * 1000;
const SIXTY_MIN = 60 * 60 * 1000;

describe("resolveAutoUpdateBackoffDelayMs", () => {
  it("无失败时不退避", () => {
    expect(resolveAutoUpdateBackoffDelayMs(0)).toBe(0);
    expect(resolveAutoUpdateBackoffDelayMs(-1)).toBe(0);
  });

  it("首次失败退避到 30 分钟，第二次 60 分钟", () => {
    expect(resolveAutoUpdateBackoffDelayMs(1)).toBe(FIFTEEN_MIN * 2);
    expect(resolveAutoUpdateBackoffDelayMs(2)).toBe(FIFTEEN_MIN * 4);
  });

  it("超过两次失败封顶在 60 分钟，不再继续拉长", () => {
    expect(resolveAutoUpdateBackoffDelayMs(3)).toBe(SIXTY_MIN);
    expect(resolveAutoUpdateBackoffDelayMs(10)).toBe(SIXTY_MIN);
  });
});
