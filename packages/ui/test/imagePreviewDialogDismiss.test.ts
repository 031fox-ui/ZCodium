/** @vitest-environment jsdom */

import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ImagePreviewDialog } from "@/components/ai-elements/image-preview-dialog.js";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider.js";

function renderPreview({
  items = [{ alt: "示例图", src: "data:image/png;base64,AAAA" }],
  onOpenChange = vi.fn(),
}: {
  items?: Array<{ alt: string; mediaType?: string; src: string }>;
  onOpenChange?: (open: boolean) => void;
} = {}) {
  render(
    createElement(
      ZCodeIntlProvider,
      { initialLocale: "zh-CN" },
      createElement(ImagePreviewDialog, {
        dialogTestId: "image-preview-dialog",
        imageTestId: "image-preview-image",
        initialIndex: 0,
        items,
        onOpenChange,
        open: true,
      }),
    ),
  );
  return { onOpenChange };
}

function stubPointerCapture(viewport: HTMLDivElement) {
  viewport.setPointerCapture = vi.fn();
  viewport.hasPointerCapture = vi.fn(() => false);
  viewport.releasePointerCapture = vi.fn();
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ImagePreviewDialog dismiss", () => {
  it("点击图片不退出，点击图片外空白区域直接退出", () => {
    const { onOpenChange } = renderPreview();
    const image = screen.getByTestId("image-preview-image");
    const viewport = image.parentElement as HTMLDivElement;

    fireEvent.click(image);
    expect(onOpenChange).not.toHaveBeenCalled();

    fireEvent.click(viewport);
    expect(onOpenChange).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);

    onOpenChange.mockClear();
    fireEvent.click(screen.getByTestId("image-preview-dialog"));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("点击视频本体不退出，点击视频周围空白区域退出", () => {
    const { onOpenChange } = renderPreview({
      items: [{ alt: "demo.mp4", mediaType: "video/mp4", src: "blob:video" }],
    });
    const video = document.querySelector("video") as HTMLVideoElement;
    const videoViewport = video.parentElement as HTMLDivElement;

    fireEvent.click(video);
    expect(onOpenChange).not.toHaveBeenCalled();

    fireEvent.click(videoViewport);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("点击图片缩放控件、比例文本和操作区留白不退出", () => {
    const { onOpenChange } = renderPreview();
    const topActions = document.querySelector("[data-image-preview-control]") as HTMLDivElement;
    const zoomControl = screen
      .getByRole("button", { name: "放大" })
      .closest("[data-image-preview-control]") as HTMLDivElement;

    fireEvent.click(topActions);
    fireEvent.click(zoomControl);
    fireEvent.click(screen.getByText("100%"));
    fireEvent.click(screen.getByRole("button", { name: "放大" }));
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("拖拽结束后不误退出，再次点击空白仍可退出", () => {
    const { onOpenChange } = renderPreview();
    const image = screen.getByTestId("image-preview-image");
    const viewport = image.parentElement as HTMLDivElement;
    stubPointerCapture(viewport);

    fireEvent.pointerDown(viewport, { clientX: 100, clientY: 100, pointerId: 7 });
    fireEvent.pointerMove(viewport, { clientX: 120, clientY: 120, pointerId: 7 });
    fireEvent.pointerUp(viewport, { clientX: 120, clientY: 120, pointerId: 7 });
    fireEvent.click(viewport);
    expect(onOpenChange).not.toHaveBeenCalled();

    fireEvent.pointerDown(viewport, { clientX: 40, clientY: 40, pointerId: 8 });
    fireEvent.pointerUp(viewport, { clientX: 40, clientY: 40, pointerId: 8 });
    fireEvent.click(viewport);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("pointer capture 把图片点击重定向到视口时仍不退出", () => {
    const { onOpenChange } = renderPreview();
    const image = screen.getByTestId("image-preview-image");
    const viewport = image.parentElement as HTMLDivElement;
    stubPointerCapture(viewport);

    fireEvent.pointerDown(image, { clientX: 100, clientY: 100, pointerId: 9 });
    fireEvent.pointerUp(image, { clientX: 100, clientY: 100, pointerId: 9 });
    fireEvent.click(viewport);
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
