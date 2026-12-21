import { describe, expect, it } from "vitest";
import { createSessionId } from "@zcode/contracts";
import { createTestAgentRuntime } from "./test-agent-runtime.js";
import { createTestSessionEventStore } from "./test-event-store.js";
import { createTestRuntimeModel } from "./test-runtime-model.js";
import {
  isMainConversationRuntime,
  isWebToolExposedInRuntime,
} from "../src/runtime/helpers/tool-allowlist.js";

const searchCapableModel = createTestRuntimeModel({
  propertyOverrides: { supportsNativeWebSearch: true },
  generateText: async () => {
    throw new Error("tool listing must not call the model");
  },
});

describe("自定义修改 WebSearch/WebFetch 主会话开关", () => {
  it("主会话按开关裁剪真实工具面，无 Model 的枚举保持完整", () => {
    const runtime = createTestAgentRuntime(
      createSessionId("web-tools-main-off"),
      {
        mode: "build",
        taskType: "interactive",
        webTools: { search: false, fetch: false },
        workingDirectory: "/workspace/project",
      },
      { eventStore: createTestSessionEventStore() },
    );

    // 无 Model：持久化元数据、UI 列表与子代理 allowlist 的枚举面，必须保留完整注册表。
    const enumerated = runtime.getTools().map((tool) => tool.name);
    expect(enumerated).toEqual(expect.arrayContaining(["WebSearch", "WebFetch"]));

    const executed = runtime.getTools(searchCapableModel).map((tool) => tool.name);
    expect(executed).not.toContain("WebSearch");
    expect(executed).not.toContain("WebFetch");
  });

  it("子代理与工作流会话不受开关影响", () => {
    const taskTypes = [
      "subagent_child",
      "workflow_child",
      "nested_workflow_child",
      "workflow_parent",
    ] as const;
    for (const taskType of taskTypes) {
      const runtime = createTestAgentRuntime(
        createSessionId(`web-tools-${taskType}`),
        {
          mode: "build",
          taskType,
          webTools: { search: false, fetch: false },
          workingDirectory: "/workspace/project",
        },
        { eventStore: createTestSessionEventStore() },
      );
      const names = runtime.getTools(searchCapableModel).map((tool) => tool.name);
      expect(names).toEqual(expect.arrayContaining(["WebSearch", "WebFetch"]));
    }
  });

  it("存在 parentSessionId 的会话不算主会话", () => {
    const runtime = createTestAgentRuntime(
      createSessionId("web-tools-parent-bound"),
      {
        mode: "build",
        taskType: "interactive",
        parentSessionId: createSessionId("web-tools-parent"),
        webTools: { search: false, fetch: false },
        workingDirectory: "/workspace/project",
      },
      { eventStore: createTestSessionEventStore() },
    );
    const names = runtime.getTools(searchCapableModel).map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(["WebSearch", "WebFetch"]));
  });

  it("策略判定只认主会话任务类型", () => {
    const base = {} as Record<string, unknown>;
    expect(isMainConversationRuntime(base as never)).toBe(true);
    for (const taskType of ["interactive", "fork", "selection_side_chat"] as const) {
      expect(isMainConversationRuntime({ taskType } as never)).toBe(true);
      expect(
        isWebToolExposedInRuntime({ taskType, webTools: { search: false, fetch: false } } as never, "WebFetch"),
      ).toBe(false);
    }
    for (const taskType of [
      "workflow_parent",
      "workflow_child",
      "subagent_child",
      "nested_workflow_child",
    ] as const) {
      expect(isMainConversationRuntime({ taskType } as never)).toBe(false);
      expect(
        isWebToolExposedInRuntime({ taskType, webTools: { search: false, fetch: false } } as never, "WebSearch"),
      ).toBe(true);
    }
  });
});
