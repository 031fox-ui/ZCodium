import { describe, expect, it } from "vitest";
import { SessionEventType, createSessionId } from "@zcode/contracts";
import { AgentRuntime } from "../src/runtime.js";
import { createTestSessionEventStore } from "./test-event-store.js";
import { createTestModelFactory } from "./test-runtime-model.js";

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

function createRuntime(sessionKey: string, generateText: (input: unknown) => Promise<unknown>) {
  return new AgentRuntime(
    createSessionId(sessionKey),
    {
      mode: "build",
      modelSelection: { providerId: "test-provider", modelId: "test-model" },
    },
    {
      eventStore: createTestSessionEventStore(),
      modelFactory: createTestModelFactory({ generateText: generateText as never }),
    },
  );
}

function admissionOptions(inputId: string) {
  return {
    inputId,
    queryId: inputId,
    traceContext: {
      queryId: inputId,
      sessionId: createSessionId("prompt-admission-test"),
      traceId: `trace-${inputId}`,
    },
  } as never;
}

describe("AgentRuntime prompt admission", () => {
  it("keeps requireQueue input queued even when the runtime is idle", async () => {
    let modelCalls = 0;
    const runtime = createRuntime("prompt-admission-require-queue", async () => {
      modelCalls += 1;
      return {
        finishReason: "stop",
        text: "done",
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      };
    });

    const admission = await runtime.admitPrompt("future turn", undefined, {
      ...admissionOptions("require-queue"),
      requireQueue: true,
    });

    expect(admission.kind).toBe("queued");
    expect(modelCalls).toBe(0);
  });

  it("reserves before the first turn reaches TurnStarted, so the second prompt is queued", async () => {
    const modelGate = deferred<unknown>();
    let modelCalls = 0;
    const runtime = createRuntime("prompt-admission-reservation", async () => {
      modelCalls += 1;
      await modelGate.promise;
      return {
        finishReason: "stop",
        text: "done",
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      };
    });

    const first = await runtime.admitPrompt("first", undefined, admissionOptions("first"));
    const second = await runtime.admitPrompt("second", undefined, admissionOptions("second"));

    if (first.kind !== "started") throw new Error("first prompt was not admitted");
    if (second.kind !== "queued") throw new Error("second prompt was not queued");
    expect(modelCalls).toBeLessThanOrEqual(1);

    modelGate.resolve(undefined);
    await first.completion;
  });

  it("queues against activeTurn after the reservation is promoted", async () => {
    const modelGate = deferred<unknown>();
    const runtime = createRuntime("prompt-admission-active", async () => {
      await modelGate.promise;
      return {
        finishReason: "stop",
        text: "done",
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      };
    });

    const first = await runtime.admitPrompt("first", undefined, admissionOptions("active-first"));
    for (let attempt = 0; attempt < 100 && !runtime.getActiveTurnInfo(); attempt += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(runtime.getActiveTurnInfo()).toBeDefined();

    const second = await runtime.admitPrompt(
      "second",
      undefined,
      admissionOptions("active-second"),
    );
    expect(second.kind).toBe("queued");

    modelGate.resolve(undefined);
    if (first.kind === "started") await first.completion;
  });

  it("keeps the queued Submission Selection after the Session Selection changes", async () => {
    const firstRequestGate = deferred<unknown>();
    const requests: Array<{ providerId: string; reasoningLevel: unknown; context: string }> = [];
    const runtime = new AgentRuntime(
      createSessionId("prompt-admission-frozen-submission-selection"),
      {
        mode: "build",
        modelSelection: { providerId: "provider-a", modelId: "model-a" },
      },
      {
        eventStore: createTestSessionEventStore(),
        modelFactory: createTestModelFactory({
          async generateText(request, observation) {
            requests.push({
              providerId: String(observation.model.providerId),
              reasoningLevel: observation.model.options.reasoningLevel,
              context: JSON.stringify(request.messages),
            });
            await firstRequestGate.promise;
            return {
              finishReason: "stop",
              text: "done",
              usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
            };
          },
        }),
      },
    );

    const first = await runtime.admitPrompt("first", undefined, admissionOptions("frozen-first"));
    const second = await runtime.admitPrompt("second", undefined, {
      ...admissionOptions("frozen-second"),
      intent: {
        kind: "sendText",
        modelSelection: {
          providerId: "provider-b",
          modelId: "model-b",
          options: { reasoningLevel: "low" },
        },
        requestedDelivery: "queue",
        sourceCommandId: "frozen-second",
      },
    });
    expect(second.kind).toBe("queued");

    runtime.setSessionModelSelection({
      providerId: "provider-c",
      modelId: "model-c",
      options: { reasoningLevel: "high" },
    });

    const queuedInput = (await runtime.getProjection()).pendingSteerInputs.find(
      (input) => input.pendingInputId === second.pendingInputId,
    );
    expect(queuedInput?.intent?.modelSelection).toEqual({
      providerId: "provider-b",
      modelId: "model-b",
      options: { reasoningLevel: "low" },
    });
    expect(runtime.getSessionModelSelection()).toMatchObject({
      providerId: "provider-c",
      modelId: "model-c",
    });

    firstRequestGate.resolve(undefined);
    if (first.kind === "started") await first.completion;
    // 不只断言队列里的 DTO：按消费者接到的冻结 intent 开新 Turn，验证正式 Model 和 Context。
    await runtime.executeTurn("second", undefined, { intent: queuedInput?.intent });
    expect(requests.at(-1)).toMatchObject({ providerId: "provider-b", reasoningLevel: "low" });
    expect(requests.at(-1)?.context).toContain("provider-b/model-b");
    expect(requests.at(-1)?.context).not.toContain("provider-c/model-c");
  });

  it("falls back an explicit guide with attachments to ordinary queue when active turn is not steerable", async () => {
    const sessionId = createSessionId("prompt-admission-guide-non-steerable");
    const eventStore = createTestSessionEventStore();
    const modelGate = deferred<unknown>();
    let modelCalls = 0;
    const runtime = new AgentRuntime(
      sessionId,
      {
        mode: "build",
        modelSelection: { providerId: "test-provider", modelId: "test-model" },
      },
      {
        eventStore,
        modelFactory: createTestModelFactory({
          async generateText() {
            modelCalls += 1;
            await modelGate.promise;
            return {
              finishReason: "stop",
              text: "done",
              usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
            };
          },
        } as never),
      },
    );

    const first = await runtime.admitPrompt("first", undefined, admissionOptions("first"));
    for (let attempt = 0; attempt < 100 && !runtime.getActiveTurnInfo(); attempt += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    const activeTurn = (runtime as unknown as { activeTurn?: { steerable: boolean } })
      .activeTurn;
    expect(activeTurn).toBeDefined();
    activeTurn!.steerable = false;

    const attachmentRefs = [
      { ref: "artifact://guide-fallback", fileName: "notes.txt", mime: "text/plain", bytes: 9 },
    ];
    const guide = await runtime.admitPrompt(
      "guide while not steerable",
      [
        {
          type: "file",
          content: "note body",
          path: "notes.txt",
          filename: "notes.txt",
          mimeType: "text/plain",
          sizeBytes: 9,
        },
      ],
      {
        ...admissionOptions("guide-fallback"),
        queueDelivery: "guide",
        intent: {
          sourceCommandId: "guide-fallback",
          queueItemId: "guide-fallback",
          clientId: "desktop",
          kind: "sendText",
          text: "guide while not steerable",
          admissionSeq: 1,
          admittedAt: 1,
          requestedDelivery: "guide",
          admittedDelivery: "guide",
          attachmentRefs,
        },
      },
    );
    expect(guide.kind).toBe("queued");

    const events = await eventStore.getEvents(sessionId);
    expect(
      events.find((event) => event.type === SessionEventType.TurnSteerQueued)?.payload,
    ).toMatchObject({
      delivery: "queue",
      pendingInputId: "guide-fallback",
      intent: {
        requestedDelivery: "guide",
        admittedDelivery: "queue",
        fallbackReasonCode: "guide.turnNotSteerable",
        attachmentRefs,
      },
    });
    expect(activeTurn).toMatchObject({ steerable: false });
    expect(
      (runtime as unknown as { activeTurn?: { pendingInputs: unknown[] } }).activeTurn
        ?.pendingInputs,
    ).toEqual([]);
    expect((await runtime.getProjection()).pendingSteerInputs).toMatchObject([
      {
        pendingInputId: "guide-fallback",
        input: "guide while not steerable",
        intent: {
          requestedDelivery: "guide",
          admittedDelivery: "queue",
          fallbackReasonCode: "guide.turnNotSteerable",
          attachmentRefs,
        },
      },
    ]);

    modelGate.resolve(undefined);
    if (first.kind === "started") await first.completion;
    expect(modelCalls).toBe(1);
  });

  it.each([
    { label: "text+attachment", input: "check attachment" },
    { label: "attachment-only", input: "" },
  ])(
    "admits $label guide inline and drains the attachment into the next request",
    async ({ label, input }) => {
      const sessionId = createSessionId(`prompt-admission-guide-attachment-${label}`);
      const eventStore = createTestSessionEventStore();
      const modelGate = deferred<unknown>();
      const requests: unknown[] = [];
      const runtime = new AgentRuntime(
        sessionId,
        {
          mode: "build",
          modelSelection: { providerId: "test-provider", modelId: "test-model" },
        },
        {
          eventStore,
          modelFactory: createTestModelFactory({
            async generateText(request) {
              requests.push(request);
              if (requests.length === 1) await modelGate.promise;
              return {
                finishReason: "stop",
                text: requests.length === 1 ? "working" : "continued",
                usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
              };
            },
          } as never),
        },
      );

      const first = await runtime.admitPrompt(
        "first",
        undefined,
        admissionOptions(`first-${label}`),
      );
      for (let attempt = 0; attempt < 100 && !runtime.getActiveTurnInfo(); attempt += 1) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      expect(runtime.getActiveTurnInfo()).toBeDefined();

      const pendingInputId = `guide-${label}`;
      const attachmentRefs = [
        { ref: "artifact://notes", fileName: "notes.txt", mime: "text/plain", bytes: 13 },
      ];
      const guide = await runtime.admitPrompt(
        input,
        [
          {
            type: "file",
            content: "attachment body",
            path: "notes.txt",
            filename: "notes.txt",
            mimeType: "text/plain",
            sizeBytes: 15,
          },
        ],
        {
          ...admissionOptions(pendingInputId),
          queueDelivery: "guide",
          intent: {
            sourceCommandId: pendingInputId,
            queueItemId: pendingInputId,
            clientId: "desktop",
            kind: "sendText",
            text: input,
            admissionSeq: 1,
            admittedAt: 1,
            requestedDelivery: "guide",
            admittedDelivery: "guide",
            attachmentRefs,
          },
        },
      );
      expect(guide.kind).toBe("queued");

      const queued = (await eventStore.getEvents(sessionId)).find(
        (event) => event.type === SessionEventType.TurnSteerQueued,
      );
      expect(queued?.payload).toMatchObject({
        delivery: "guide",
        pendingInputId,
        intent: {
          requestedDelivery: "guide",
          admittedDelivery: "guide",
          attachmentRefs,
        },
      });
      expect(
        (queued?.payload as { intent?: Record<string, unknown> }).intent,
      ).not.toHaveProperty("fallbackReasonCode");
      expect(
        (
          runtime as unknown as {
            activeTurn?: { pendingInputs: Array<{ id: string; attachments?: unknown[] }> };
          }
        ).activeTurn?.pendingInputs.find((item) => item.id === pendingInputId)?.attachments,
      ).toHaveLength(1);

      modelGate.resolve(undefined);
      if (first.kind === "started") await first.completion;
      expect(requests).toHaveLength(2);
      expect(JSON.stringify(requests[1])).toContain("attachment body");
    },
  );

  it("treats a runtime command drain as busy even without an active turn", async () => {
    const runtime = createRuntime("prompt-admission-drain", async () => ({
      finishReason: "stop",
      text: "done",
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    }));
    const internal = runtime as unknown as { runtimeCommandDrainActive: boolean };
    internal.runtimeCommandDrainActive = true;

    const admission = await runtime.admitPrompt(
      "during drain",
      undefined,
      admissionOptions("during-drain"),
    );

    expect(admission.kind).toBe("queued");
    internal.runtimeCommandDrainActive = false;
  });

  it("keeps two session runtimes independent while both foreground turns are running", async () => {
    const modelGates = [deferred<unknown>(), deferred<unknown>()];
    let modelCalls = 0;
    const createGatedRuntime = (key: string, gate: ReturnType<typeof deferred<unknown>>) =>
      createRuntime(key, async () => {
        modelCalls += 1;
        await gate.promise;
        return {
          finishReason: "stop",
          text: key,
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        };
      });
    const firstRuntime = createGatedRuntime("prompt-admission-a", modelGates[0]!);
    const secondRuntime = createGatedRuntime("prompt-admission-b", modelGates[1]!);

    const first = await firstRuntime.admitPrompt("a", undefined, admissionOptions("a"));
    const second = await secondRuntime.admitPrompt("b", undefined, admissionOptions("b"));

    if (first.kind !== "started" || second.kind !== "started") {
      throw new Error("both sessions must be admitted independently");
    }
    for (let attempt = 0; attempt < 100 && modelCalls < 2; attempt += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(modelCalls).toBe(2);

    modelGates[0]!.resolve(undefined);
    modelGates[1]!.resolve(undefined);
    await Promise.all([first.completion, second.completion]);
  });
});

it("renders a human guide through real admission and keeps the ongoing turn", async () => {
  const entered = deferred<void>();
  const release = deferred<void>();
  const requests: unknown[] = [];
  const runtime = createRuntime("human-guide-presentation", async (request) => {
    requests.push(request);
    if (requests.length === 1) {
      entered.resolve();
      await release.promise;
    }
    return {
      finishReason: "stop",
      text: requests.length === 1 ? "working on A" : "continued A",
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    };
  });
  const first = await runtime.admitPrompt("task A");
  await entered.promise;
  const guide = await runtime.admitPrompt("short B", undefined, { queueDelivery: "guide" });
  expect(guide.kind).toBe("queued");
  release.resolve();
  if (first.kind !== "started") throw new Error("first not started");
  await first.completion;
  expect(requests).toHaveLength(2);
  const messages = (requests[1] as { messages: Array<{ role: string; content: unknown }> })
    .messages;
  const incoming = messages.find(
    (message) =>
      typeof message.content === "string" &&
      message.content.includes("The user sent a new message while you were working:"),
  );
  expect(incoming).toMatchObject({
    role: "user",
    content:
      "<system-reminder>\nThe user sent a new message while you were working:\nshort B\n\nThis is how ZCode surfaces messages the user sends mid-turn — within the running turn, often alongside the next tool result, rather than as a separate conversation turn. Address the message above as you continue this turn.\n</system-reminder>",
  });
});

it("continues a failed request with the current history instead of replaying user input", async () => {
  const requests: Array<{ messages: Array<{ role: string; content: unknown }> }> = [];
  const runtime = createRuntime("retry-interrupted-request", async (request) => {
    requests.push(request as { messages: Array<{ role: string; content: unknown }> });
    if (requests.length === 1) throw new Error("network down");
    return {
      finishReason: "stop",
      text: "resumed",
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    };
  });

  await expect(runtime.executeTurn("original task")).rejects.toThrow();
  const result = await runtime.executeTurn("continue from where it stopped", undefined, {
    inputSource: "model_retry",
    inputVisibility: "model-only",
    skipUserPromptSubmitHooks: true,
  });

  expect(result.response).toBe("resumed");
  expect(requests).toHaveLength(2);
  const userTexts = requests[1]!.messages
    .filter((message) => message.role === "user")
    .map((message) =>
      typeof message.content === "string"
        ? message.content
        : JSON.stringify(message.content),
    )
    .filter((text) => text.includes("original task"));
  expect(userTexts).toHaveLength(1);
});
