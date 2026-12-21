import { describe, expect, it, vi } from "vitest";
import {
  createSessionId,
  type ModelEvent,
  type ModelRequest,
  type ModelResult,
  type ModelSelection,
} from "@zcode/contracts";
import type { AgentRuntimeInternal } from "../src/runtime/internal.js";
import { resolveAuxiliaryModel } from "../src/runtime/methods/runtime-model.js";
import { createTestAgentRuntime } from "./test-agent-runtime.js";
import { createTestSessionEventStore } from "./test-event-store.js";
import {
  createTestModelFactory,
  createTestRuntimeModel,
  type TestModelExecutionObservation,
} from "./test-runtime-model.js";

const mainSelection: ModelSelection = {
  providerId: "main-provider" as never,
  modelId: "main-model" as never,
};
const auxiliarySelection: ModelSelection = {
  providerId: "aux-provider" as never,
  modelId: "aux-model" as never,
};

function createPrimaryModel(text: string, onCall: () => void = () => {}) {
  return createTestRuntimeModel({
    providerId: "main-provider",
    modelId: "main-model",
    generateText: async () => {
      onCall();
      return { text, finishReason: "stop" };
    },
  });
}

function createAuxiliaryRuntime(input: {
  auxiliaryModel?: { modelSelection?: ModelSelection; fallbackToMain?: boolean };
  generateText?: (
    request: ModelRequest,
    observation: TestModelExecutionObservation,
  ) => Promise<ModelResult>;
  streamText?: (
    request: ModelRequest,
    observation: TestModelExecutionObservation,
  ) => AsyncIterable<ModelEvent>;
}) {
  const factory = createTestModelFactory({
    generateText: input.generateText,
    ...(input.streamText ? { streamText: input.streamText } : {}),
  });
  return createTestAgentRuntime(
    createSessionId("auxiliary-model-runtime"),
    {
      mode: "build",
      modelSelection: mainSelection,
      workingDirectory: "/workspace/project",
      ...(input.auxiliaryModel ? { auxiliaryModel: input.auxiliaryModel } : {}),
    },
    { eventStore: createTestSessionEventStore(), modelFactory: factory },
  );
}

function resolve(
  runtime: ReturnType<typeof createAuxiliaryRuntime>,
  primary: ReturnType<typeof createPrimaryModel>,
) {
  return resolveAuxiliaryModel.call(runtime as unknown as AgentRuntimeInternal, primary);
}

describe("自定义修改 辅助模型解析与失败退回", () => {
  it("未配置辅助模型时原样返回主模型", () => {
    const runtime = createAuxiliaryRuntime({});
    const primary = createPrimaryModel("main");
    const resolved = resolve(runtime, primary);
    expect(resolved.usedAuxiliary).toBe(false);
    expect(resolved.model).toBe(primary);
  });

  it("配置辅助模型后使用所选模型执行", async () => {
    const runtime = createAuxiliaryRuntime({
      auxiliaryModel: { modelSelection: auxiliarySelection },
      generateText: async (_request, observation) => {
        expect(observation.model.providerId).toBe("aux-provider");
        expect(observation.model.modelId).toBe("aux-model");
        return { text: "aux", finishReason: "stop" };
      },
    });
    const resolved = resolve(runtime, createPrimaryModel("main"));
    expect(resolved.usedAuxiliary).toBe(true);
    expect(resolved.model.providerId).toBe("aux-provider");
    await expect(resolved.model.generateText({ messages: [] })).resolves.toMatchObject({
      text: "aux",
    });
  });

  it("辅助模型请求失败时退回主模型重试一次", async () => {
    const runtime = createAuxiliaryRuntime({
      auxiliaryModel: { modelSelection: auxiliarySelection },
      generateText: async (_request, observation) =>
        observation.model.providerId === "aux-provider"
          ? Promise.reject(new Error("aux down"))
          : { text: "main", finishReason: "stop" },
    });
    const primaryCalls = vi.fn();
    const resolved = resolve(runtime, createPrimaryModel("main", primaryCalls));
    await expect(resolved.model.generateText({ messages: [] })).resolves.toMatchObject({
      text: "main",
    });
    expect(primaryCalls).toHaveBeenCalledTimes(1);
  });

  it("关闭失败退回后不再重试主模型", async () => {
    const runtime = createAuxiliaryRuntime({
      auxiliaryModel: { modelSelection: auxiliarySelection, fallbackToMain: false },
      generateText: async () => Promise.reject(new Error("aux down")),
    });
    const primaryCalls = vi.fn();
    const resolved = resolve(runtime, createPrimaryModel("main", primaryCalls));
    await expect(resolved.model.generateText({ messages: [] })).rejects.toThrow("aux down");
    expect(primaryCalls).not.toHaveBeenCalled();
  });

  it("取消类错误不退回主模型", async () => {
    const runtime = createAuxiliaryRuntime({
      auxiliaryModel: { modelSelection: auxiliarySelection },
      generateText: async () => Promise.reject(new DOMException("aborted", "AbortError")),
    });
    const primaryCalls = vi.fn();
    const resolved = resolve(runtime, createPrimaryModel("main", primaryCalls));
    await expect(
      resolved.model.generateText({ messages: [], abortSignal: AbortSignal.abort() }),
    ).rejects.toThrow("aborted");
    expect(primaryCalls).not.toHaveBeenCalled();
  });

  it("辅助模型创建失败时按开关退回主模型或抛错", () => {
    const failingFactory = createTestModelFactory({
      onCreate: (input) => {
        if (input.selection.providerId === "aux-provider") {
          throw new Error("aux provider missing");
        }
      },
    });
    const createStrictRuntime = (fallbackToMain: boolean) =>
      createTestAgentRuntime(
        createSessionId(`auxiliary-model-creation-failure-${fallbackToMain}`),
        {
          mode: "build",
          modelSelection: mainSelection,
          auxiliaryModel: { modelSelection: auxiliarySelection, fallbackToMain },
          workingDirectory: "/workspace/project",
        },
        { eventStore: createTestSessionEventStore(), modelFactory: failingFactory },
      );

    const primary = createPrimaryModel("main");
    const resolved = resolve(createStrictRuntime(true), primary);
    expect(resolved.usedAuxiliary).toBe(false);
    expect(resolved.model).toBe(primary);

    expect(() => resolve(createStrictRuntime(false), primary)).toThrow("aux provider missing");
  });

  it("退回主模型时按主模型能力收敛思考档与输出上限", async () => {
    const runtime = createAuxiliaryRuntime({
      auxiliaryModel: { modelSelection: auxiliarySelection },
      generateText: async () => Promise.reject(new Error("aux down")),
    });
    const requests: ModelRequest[] = [];
    const primary = createTestRuntimeModel({
      providerId: "main-provider",
      modelId: "main-model",
      maxOutputTokens: 2048,
      generateText: async (request) => {
        requests.push(request);
        return { text: "main", finishReason: "stop" };
      },
    });
    const resolved = resolve(runtime, primary);
    await resolved.model.generateText({
      messages: [],
      options: { reasoningLevel: "high", maxOutputTokens: 4096 },
    });
    expect(requests[0]?.options).toMatchObject({
      reasoningLevel: "disabled",
      maxOutputTokens: 2048,
    });
  });

  it("流式失败发生在首个事件前时退回主模型", async () => {
    const runtime = createAuxiliaryRuntime({
      auxiliaryModel: { modelSelection: auxiliarySelection },
      streamText: () =>
        (async function* (): AsyncGenerator<ModelEvent> {
          throw new Error("aux stream down");
        })(),
    });
    const resolved = resolve(runtime, createPrimaryModel("main"));
    const texts: string[] = [];
    for await (const event of resolved.model.streamText({ messages: [] })) {
      if (event.type === "text_delta") texts.push(event.text);
    }
    expect(texts).toEqual(["main"]);
  });

  it("已产出流式事件后失败不再退回，避免重复文本", async () => {
    const runtime = createAuxiliaryRuntime({
      auxiliaryModel: { modelSelection: auxiliarySelection },
      streamText: () =>
        (async function* (): AsyncGenerator<ModelEvent> {
          yield { id: "aux-text", type: "text_start" };
          yield { id: "aux-text", type: "text_delta", text: "partial" };
          throw new Error("aux stream down");
        })(),
    });
    const primaryCalls = vi.fn();
    const resolved = resolve(runtime, createPrimaryModel("main", primaryCalls));
    const partials: string[] = [];
    await expect(async () => {
      for await (const event of resolved.model.streamText({ messages: [] })) {
        if (event.type === "text_delta") partials.push(event.text);
      }
    }).rejects.toThrow("aux stream down");
    expect(partials).toEqual(["partial"]);
    expect(primaryCalls).not.toHaveBeenCalled();
  });
});
