// @vitest-environment jsdom

import { Fragment, createElement, type ReactNode } from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// 三态分派回归：子智能体页传 groups 走「设备分组」版；其余调用方只传 workspaceTabs 走本地旧平铺版。
// 官方 4.2 起作用域菜单统一由 settings-scope 支撑，这里只验证 PluginScopeMenu 的分派不变式，
// 不依赖 Radix 交互（内容常驻渲染）。
vi.mock("@/i18n/IntlProvider.js", () => ({
  useZCodeIntl: () => ({
    intl: { formatMessage: ({ id }: { id: string }) => id },
  }),
}));

vi.mock("@/components/ui/dropdown-menu.js", () => {
  const Passthrough = ({ children }: { children?: ReactNode }) =>
    createElement("div", null, children);
  return {
    DropdownMenu: Passthrough,
    // asChild：直接渲染子元素（真实 Button）。
    DropdownMenuTrigger: ({ children }: { children?: ReactNode }) => children,
    DropdownMenuContent: Passthrough,
    DropdownMenuRadioGroup: Passthrough,
    DropdownMenuRadioItem: Passthrough,
    DropdownMenuLabel: Passthrough,
    DropdownMenuSeparator: () => createElement("div", null),
    DropdownMenuSub: Passthrough,
    DropdownMenuSubTrigger: Passthrough,
    DropdownMenuSubContent: Passthrough,
    Fragment,
  };
});

import { PluginScopeMenu } from "@/settings/PluginScopeMenu.js";

afterEach(() => cleanup());

function trigger(container: HTMLElement): HTMLElement {
  const el = container.querySelector<HTMLElement>(
    "[data-plugin-scope-trigger]",
  );
  if (!el) throw new Error("scope trigger not rendered");
  return el;
}

describe("PluginScopeMenu 三态分派", () => {
  it("无 groups（旧调用方）走本地平铺版：触发器不显示设备分隔符", () => {
    const { container } = render(
      createElement(PluginScopeMenu, {
        selectedScopeKey: "user",
        workspaceTabs: [{ workspacePath: "/p1", label: "P1" }],
        onScopeKeyChange: () => {},
      }),
    );
    const el = trigger(container);
    // 旧平铺版没有「设备 · 作用域」分隔符。
    expect(el.querySelector("[data-scope-trigger-separator]")).toBeNull();
    expect(el.textContent).toContain("settings.plugin.scope.user");
  });

  it("传 groups（子智能体页面级）走设备分组版：触发器显示「设备 · 作用域」", () => {
    const { container } = render(
      createElement(PluginScopeMenu, {
        selectedScopeKey: "user",
        groups: [
          {
            device: { kind: "local" },
            options: [
              { key: "user", kind: "user" },
              {
                key: "/p1",
                kind: "workspace",
                target: { workspacePath: "/p1", label: "P1" },
              },
            ],
          },
        ],
        selectedDevice: { kind: "local" },
        onScopeKeyChange: () => {},
      }),
    );
    const el = trigger(container);
    expect(el.querySelector("[data-scope-trigger-separator]")).not.toBeNull();
    expect(el.textContent).toContain("settings.scope.localDevice");
    expect(el.textContent).toContain("settings.plugin.scope.user");
  });

  it("传 workspaceOptions（记忆页）走官方平铺版", () => {
    const { container } = render(
      createElement(PluginScopeMenu, {
        selectedScopeKey: "/mem",
        workspaceOptions: [{ key: "/mem", label: "Memory" }],
        onScopeKeyChange: () => {},
      }),
    );
    expect(trigger(container).textContent).toContain("Memory");
  });
});
