import type { EditorInfo } from "@zcode/shared";

const PINNED_OPEN_WITH_EDITOR_IDS = ["finder", "qspace", "qspace-pro", "explorer"] as const;

export function isFileManagerOpenTarget(editor: EditorInfo): boolean {
  return (PINNED_OPEN_WITH_EDITOR_IDS as readonly string[]).includes(editor.id);
}

export function sortInstalledEditorsForOpenWith(editors: EditorInfo[]): EditorInfo[] {
  const editorById = new Map(editors.map((editor) => [editor.id, editor]));
  const pinnedEditors = PINNED_OPEN_WITH_EDITOR_IDS.map(
    (editorId) => editorById.get(editorId) ?? null,
  ).filter((editor): editor is EditorInfo => editor !== null);
  const pinnedEditorIds = new Set<string>(PINNED_OPEN_WITH_EDITOR_IDS);
  const regularEditors = editors.filter((editor) => !pinnedEditorIds.has(editor.id));

  return [...pinnedEditors, ...regularEditors];
}

/**
 * 右上角打开方式按钮组外并排显示的文件管理器：仅在开关开启、存在文件管理器、
 * 当前默认编辑器不是它，且列表里还有其它打开方式时返回该条目，避免重复图标。
 */
export function resolveQuickOpenFileManager(params: {
  availableEditors: readonly EditorInfo[];
  selectedEditorId?: string;
  enabled: boolean;
}): EditorInfo | null {
  if (!params.enabled) return null;
  const fileManager = params.availableEditors.find(isFileManagerOpenTarget) ?? null;
  if (!fileManager) return null;
  if (fileManager.id === params.selectedEditorId) return null;
  if (!params.availableEditors.some((editor) => editor.id !== fileManager.id)) return null;
  return fileManager;
}

/** 下拉菜单里去掉已在外侧并排显示的文件管理器，避免同一入口出现两次。 */
export function resolveOpenWithMenuEditors(
  availableEditors: readonly EditorInfo[],
  quickOpenFileManagerId: string | null | undefined,
): EditorInfo[] {
  if (!quickOpenFileManagerId) return [...availableEditors];
  return availableEditors.filter((editor) => editor.id !== quickOpenFileManagerId);
}
