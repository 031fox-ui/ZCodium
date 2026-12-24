import type { HTMLAttributes } from "react";

const INTERACTIVE_SELECTOR =
  "button,a,input,select,textarea,[role=switch],[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox]";

export function settingsResourceRowInteraction(
  onActivate?: () => void,
): HTMLAttributes<HTMLDivElement> {
  if (!onActivate) return {};

  return {
    role: "button",
    tabIndex: 0,
    onClick: (event) => {
      // Bug 根因：行内 Radix 菜单（如模型选择器）经 Portal 渲染到 body，但 React
      // 合成事件仍沿组件树冒泡到行节点；点击 role=menuitemradio 选项时 DOM 上既不在
      // 行内、又没命中交互选择器，行点击会把菜单选择误判成打开卡片详情/编辑。
      // 只处理真实落在行 DOM 内的事件，Portal 里的交互一律交还菜单自身。
      if (!event.currentTarget.contains(event.target as Node)) return;
      if ((event.target as Element).closest(INTERACTIVE_SELECTOR)) return;
      onActivate();
    },
    onKeyDown: (event) => {
      if (event.target !== event.currentTarget) return;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        onActivate();
      }
    },
  };
}
