// @vitest-environment jsdom
// 官方 4.2 设置「打开方式」：开启后文件树单击本地 .html 进内置浏览器；
// 关闭、远端 workspace、非 .html 与右键「打开」始终走源码预览。
import { createElement, type ReactNode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TID_WORKSPACE_FILE_TREE_ROW, testId } from "@zcode/shared";
import type { WorkspaceFileTreeRow } from "@/workspace-file-tree/model.js";
import { createWorkspaceFileTreeHtmlBrowserUrl } from "@/workspace-file-tree/helpers.js";
import { WorkspaceFileTreeRowView } from "@/workspace-file-tree/WorkspaceFileTreeRowView.js";

vi.mock("@/hooks/usePlatform.js", () => ({
  usePlatform: () => ({
    openInEditor: vi.fn(async () => ({ success: true })),
    revealInFileManager: vi.fn(async () => ({ success: true })),
  }),
}));
vi.mock("@/hooks/useFileContextActions.js", () => ({
  useFileContextActions: () => ({
    canRevealInFileManager: () => false,
    copyAbsolutePath: vi.fn(async () => {}),
    copyRelativePath: vi.fn(async () => {}),
    revealInFileManager: vi.fn(async () => {}),
  }),
}));
vi.mock("@/components/ui/toast.js", () => ({ toast: vi.fn() }));
vi.mock("@/components/ui/context-menu.js", () => {
  const Pass = ({ children }: { children?: ReactNode }) => createElement("div", null, children);
  const Item = ({
    children,
    onSelect,
    disabled,
  }: {
    children?: ReactNode;
    onSelect?: () => void;
    disabled?: boolean;
  }) => createElement("button", { type: "button", disabled, onClick: onSelect }, children);
  return {
    ContextMenu: Pass,
    ContextMenuTrigger: Pass,
    ContextMenuContent: Pass,
    ContextMenuItem: Item,
    ContextMenuSeparator: () => null,
    ContextMenuSub: Pass,
    ContextMenuSubContent: Pass,
    ContextMenuSubTrigger: Pass,
  };
});
vi.mock("@/ControlHintTooltip.js", () => ({
  ControlHintTooltip: ({ children }: { children?: ReactNode }) =>
    createElement("span", null, children),
}));

function fileRow(path: string): WorkspaceFileTreeRow {
  return {
    path,
    name: path.split("/").pop() ?? path,
    type: "file",
    depth: 0,
    expanded: false,
    loaded: true,
    loading: false,
    error: null,
  };
}

function rowProps(
  overrides: Partial<Parameters<typeof WorkspaceFileTreeRowView>[0]> = {},
): Parameters<typeof WorkspaceFileTreeRowView>[0] {
  return {
    row: fileRow("/workspace/index.html"),
    selected: false,
    gitStatus: null,
    directoryGitStatuses: [],
    gitStatusLabelByStatus: {
      modified: "modified",
      added: "added",
      deleted: "deleted",
      renamed: "renamed",
      untracked: "untracked",
      ignored: "ignored",
    },
    contextMenuLabels: {
      addToChat: "addToChat",
      copyAbsolutePath: "copyAbsolutePath",
      copyRelativePath: "copyRelativePath",
      open: "open",
      openInBrowser: "openInBrowser",
      openFailed: "openFailed",
      openWith: "openWith",
      reveal: "reveal",
    },
    canOpenLocalFileManager: false,
    installedEditors: [],
    isRemoteWorkspaceFileTree: false,
    workspacePath: "/workspace",
    style: {},
    onSelect: vi.fn(),
    onToggleDirectory: vi.fn(),
    onOpenPreview: vi.fn(),
    onOpenBrowserUrl: vi.fn(),
    onKeyDown: vi.fn(),
    ...overrides,
  };
}

afterEach(cleanup);

describe("文件树单击 HTML 打开方式", () => {
  it("关闭时单击 .html 打开源码预览", () => {
    const props = rowProps({ htmlClickOpensBrowser: false });
    render(createElement(WorkspaceFileTreeRowView, props));

    fireEvent.click(
      screen.getByTestId(testId(TID_WORKSPACE_FILE_TREE_ROW, "/workspace/index.html")),
    );

    expect(props.onOpenPreview).toHaveBeenCalledWith(props.row);
    expect(props.onOpenBrowserUrl).not.toHaveBeenCalled();
  });

  it("开启时单击本地 .html 进内置浏览器而不是源码预览", () => {
    const props = rowProps({ htmlClickOpensBrowser: true });
    render(createElement(WorkspaceFileTreeRowView, props));

    fireEvent.click(
      screen.getByTestId(testId(TID_WORKSPACE_FILE_TREE_ROW, "/workspace/index.html")),
    );

    const url = createWorkspaceFileTreeHtmlBrowserUrl(props.row);
    expect(url).toBeTruthy();
    expect(props.onOpenBrowserUrl).toHaveBeenCalledWith(url);
    expect(props.onOpenPreview).not.toHaveBeenCalled();
    expect(props.onSelect).toHaveBeenCalledWith("/workspace/index.html");
  });

  it("开启时远端 workspace 的 .html 仍走源码预览", () => {
    const props = rowProps({ htmlClickOpensBrowser: true, isRemoteWorkspaceFileTree: true });
    render(createElement(WorkspaceFileTreeRowView, props));

    fireEvent.click(
      screen.getByTestId(testId(TID_WORKSPACE_FILE_TREE_ROW, "/workspace/index.html")),
    );

    expect(props.onOpenPreview).toHaveBeenCalledWith(props.row);
    expect(props.onOpenBrowserUrl).not.toHaveBeenCalled();
  });

  it("开启时非 .html 文件仍走源码预览", () => {
    const row = fileRow("/workspace/index.ts");
    const props = rowProps({ row, htmlClickOpensBrowser: true });
    render(createElement(WorkspaceFileTreeRowView, props));

    fireEvent.click(screen.getByTestId(testId(TID_WORKSPACE_FILE_TREE_ROW, "/workspace/index.ts")));

    expect(props.onOpenPreview).toHaveBeenCalledWith(row);
    expect(props.onOpenBrowserUrl).not.toHaveBeenCalled();
  });

  it("开启时右键「打开」仍只打开源码预览", () => {
    const props = rowProps({ htmlClickOpensBrowser: true });
    render(createElement(WorkspaceFileTreeRowView, props));

    fireEvent.click(screen.getByText("open"));

    expect(props.onOpenPreview).toHaveBeenCalledWith(props.row);
    expect(props.onOpenBrowserUrl).not.toHaveBeenCalled();
  });

  it("开启时右键「在浏览器中打开」仍可用且不受开关关闭影响", () => {
    const props = rowProps({ htmlClickOpensBrowser: false });
    render(createElement(WorkspaceFileTreeRowView, props));

    fireEvent.click(screen.getByText("openInBrowser"));

    expect(props.onOpenBrowserUrl).toHaveBeenCalledWith(
      createWorkspaceFileTreeHtmlBrowserUrl(props.row),
    );
  });
});
