import { describe, expect, it } from "vitest";
import { computeStickyTranslateOffset } from "@/components/ui/collapsible.js";

describe("computeStickyTranslateOffset", () => {
  it("头部还在视口顶之下时不补偿", () => {
    expect(
      computeStickyTranslateOffset({
        viewportTop: 0,
        blockBottom: 500,
        headerNaturalTop: 100,
        headerHeight: 30,
      }),
    ).toBe(0);
  });

  it("头部自然顶超过视口顶时贴到视口顶", () => {
    expect(
      computeStickyTranslateOffset({
        viewportTop: 0,
        blockBottom: 500,
        headerNaturalTop: -50,
        headerHeight: 30,
      }),
    ).toBe(50);
  });

  it("接近块底部时按块底夹紧，不越过块", () => {
    // raw = 0 - (-400) = 400；max = 10 - 30 - (-400) = 380 → 夹到 380
    expect(
      computeStickyTranslateOffset({
        viewportTop: 0,
        blockBottom: 10,
        headerNaturalTop: -400,
        headerHeight: 30,
      }),
    ).toBe(380);
  });

  it("视口顶有偏移时按偏移量补偿", () => {
    // raw = 10 - (-40) = 50；max = 500 - 30 - (-40) = 510 → 50
    expect(
      computeStickyTranslateOffset({
        viewportTop: 10,
        blockBottom: 500,
        headerNaturalTop: -40,
        headerHeight: 30,
      }),
    ).toBe(50);
  });

  it("块底部剩余空间不足以容纳头部时不吸顶", () => {
    // raw = 10；max = 5 - 30 - (-10) = -15 → 夹到 0
    expect(
      computeStickyTranslateOffset({
        viewportTop: 0,
        blockBottom: 5,
        headerNaturalTop: -10,
        headerHeight: 30,
      }),
    ).toBe(0);
  });
});
