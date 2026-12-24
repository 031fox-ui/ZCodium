import { describe, expect, it } from "vitest";
import type { EditorInfo } from "@zcode/shared";
import {
  isFileManagerOpenTarget,
  resolveOpenWithMenuEditors,
  resolveQuickOpenFileManager,
  sortInstalledEditorsForOpenWith,
} from "@/lib/openWithEditors.js";

function makeEditor(id: string): EditorInfo {
  return {
    id,
    name: id,
    iconDataUrl: `data:image/png;base64,${id}`,
  };
}

describe("open-with editor ordering", () => {
  it("通用模式仅保留各平台文件管理器", () => {
    const editors = [
      "vscode",
      "finder",
      "terminal",
      "qspace",
      "qspace-pro",
      "explorer",
      "cursor",
    ].map(makeEditor);
    expect(editors.filter(isFileManagerOpenTarget).map((editor) => editor.id)).toEqual([
      "finder",
      "qspace",
      "qspace-pro",
      "explorer",
    ]);
    expect(editors).toHaveLength(7);
  });
  it("pins file managers before regular editors in a stable shared order", () => {
    const sortedEditors = sortInstalledEditorsForOpenWith([
      makeEditor("cursor"),
      makeEditor("qspace-pro"),
      makeEditor("vscode"),
      makeEditor("explorer"),
      makeEditor("qspace"),
      makeEditor("finder"),
    ]);

    expect(sortedEditors.map((editor) => editor.id)).toEqual([
      "finder",
      "qspace",
      "qspace-pro",
      "explorer",
      "cursor",
      "vscode",
    ]);
  });

  it("并排文件管理器仅在开启、当前不是它且有其他打开方式时返回", () => {
    const explorer = makeEditor("explorer");
    const vscode = makeEditor("vscode");
    const availableEditors = [explorer, vscode];

    // 默认开启：当前编辑器是 VS Code 时，文件管理器作为外部图标按钮返回。
    expect(
      resolveQuickOpenFileManager({
        availableEditors,
        selectedEditorId: "vscode",
        enabled: true,
      })?.id,
    ).toBe("explorer");
    // 开关关闭时不额外显示。
    expect(
      resolveQuickOpenFileManager({
        availableEditors,
        selectedEditorId: "vscode",
        enabled: false,
      }),
    ).toBeNull();
    // 当前默认编辑器本身就是文件管理器，不重复显示第二个图标。
    expect(
      resolveQuickOpenFileManager({
        availableEditors,
        selectedEditorId: "explorer",
        enabled: true,
      }),
    ).toBeNull();
    // 只有文件管理器、没有其他打开方式时，主按钮已经展示它，不再重复。
    expect(
      resolveQuickOpenFileManager({
        availableEditors: [explorer],
        selectedEditorId: "explorer",
        enabled: true,
      }),
    ).toBeNull();
    // 没有文件管理器（如 SSH 工作区）时不显示。
    expect(
      resolveQuickOpenFileManager({
        availableEditors: [vscode],
        selectedEditorId: "vscode",
        enabled: true,
      }),
    ).toBeNull();
  });

  it("文件管理器已并排显示时，下拉菜单不再重复列出它", () => {
    const finder = makeEditor("finder");
    const vscode = makeEditor("vscode");
    const cursor = makeEditor("cursor");
    const availableEditors = [finder, vscode, cursor];

    expect(
      resolveOpenWithMenuEditors(availableEditors, "finder").map((editor) => editor.id),
    ).toEqual(["vscode", "cursor"]);
    // 没有外侧文件管理器按钮时保持完整菜单。
    expect(resolveOpenWithMenuEditors(availableEditors, null).map((editor) => editor.id)).toEqual([
      "finder",
      "vscode",
      "cursor",
    ]);
  });
});
