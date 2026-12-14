import { TID_V4_COMPOSER_INPUT } from "@zcode/shared/test-ids";
import {
  clearAppData,
  setInputValueByTestIdDom,
  setReplyLanguageInSettings,
} from "../../helpers/desktop-app.js";
import {
  countUpstreamTitleRequestsContaining,
  getUpstreamRequestEvidence,
} from "../../helpers/conversation-session-network.js";
import {
  ensureUpstreamProviderForE2E,
  selectUpstreamModel,
} from "../../helpers/upstream-provider.js";
import {
  clickV4Send,
  getV4ConversationState,
  prepareV4ConversationE2E,
  selectV4TaskById,
  sendV4Prompt,
  waitForV4AssistantMessageContaining,
  waitForV4CompactMarker,
  waitForV4ConversationState,
  type V4ConversationStateSnapshot,
} from "../../helpers/v4-conversation.js";

// 聚焦版 Agent 回复语言会话 E2E（docs/i18n/agent-reply-language.md）：
// 默认不公告 → 设置后公告 → 同值不重复 → 改值追加 → compact 重述 → 清除一次 → 标题跟随公告语言。
// 断言读取上游请求体；比较前去掉 cache_control（断点随请求尾部移动，不属于历史内容）。

const CLEARED = "The language preference was cleared. Match the user's language.";
const DEFAULT_TITLE_RULE = "Use the user's primary language.";

const TURNS = {
  default: { marker: "E2E_RL_DEFAULT", reply: "RL_A_DEFAULT" },
  set: { marker: "E2E_RL_SET", reply: "RL_A_SET" },
  same: { marker: "E2E_RL_SAME", reply: "RL_A_SAME" },
  changed: { marker: "E2E_RL_CHANGED", reply: "RL_A_CHANGED" },
  compacted: { marker: "E2E_RL_COMPACTED", reply: "RL_A_COMPACTED" },
  cleared: { marker: "E2E_RL_CLEARED", reply: "RL_A_CLEARED" },
} as const;

type TurnName = keyof typeof TURNS;

function stripCacheControl(text: string): string {
  return text.replace(/"cache_control"\s*:\s*{[^}]*}/g, "");
}

/** 统计一条上游请求里的语言公告条数（公告正文以 "# Language" 开头）。 */
function announcementCount(requestJson: unknown): number {
  return JSON.stringify(requestJson).split("# Language").length - 1;
}

function containsCleared(requestJson: unknown): boolean {
  return JSON.stringify(requestJson).includes(CLEARED);
}

describe("RL Agent 回复语言（聚焦）", () => {
  before(async () => {
    await prepareV4ConversationE2E({ skipProvider: true });
    await ensureUpstreamProviderForE2E({ skipToolbarSelection: true });
    await selectUpstreamModel();
  });

  after(async () => {
    await browser.electron.restoreAllMocks();
    await clearAppData();
  });

  it("设置变化才公告，compact 后重述，清除一次，标题跟随公告语言", async function () {
    this.timeout(600_000);

    // RL01：默认留空，不公告。
    await sendTurn("default");
    await waitForV4ConversationState(
      (snapshot: V4ConversationStateSnapshot) =>
        snapshot.state === "idle" && snapshot.queueCount === 0,
      "默认轮没有回到 idle",
      90_000,
    );
    const sessionId = await currentSessionId("RL01 首轮没有完成");
    const r1 = await latestRequest("default");
    expect(announcementCount(r1)).toBe(0);
    expect(JSON.stringify(r1)).not.toContain("# Language");

    // RL02：设置语言后，下一轮恰好一条公告，正文直接用原文。
    await setReplyLanguageInSettings("简体中文");
    await selectV4TaskById(sessionId, 30_000);
    await sendTurn("set");
    const r2 = await latestRequest("set");
    expect(announcementCount(r2)).toBe(1);
    expect(JSON.stringify(r2)).toContain("简体中文");

    // RL03：值没变，不再公告。
    await sendTurn("same");
    const r3 = await latestRequest("same");
    expect(announcementCount(r3)).toBe(1);

    // RL04：改值；只追加一条，旧公告不改写。
    await setReplyLanguageInSettings("日本語");
    await selectV4TaskById(sessionId, 30_000);
    await sendTurn("changed");
    const r4 = await latestRequest("changed");
    expect(announcementCount(r4)).toBe(2);
    expect(JSON.stringify(r4)).toContain("简体中文");
    expect(JSON.stringify(r4)).toContain("日本語");

    // RL05：手动 compact 后，首个请求恰好一条重述的公告。
    await setInputValueByTestIdDom(TID_V4_COMPOSER_INPUT, "/compact", {
      timeout: 15_000,
      timeoutMsg: "composer 输入框没有出现",
    });
    await clickV4Send();
    await waitForV4CompactMarker({ origin: "manual", status: "success" }, 90_000);
    await waitForV4ConversationState(
      (snapshot: V4ConversationStateSnapshot) =>
        snapshot.state === "idle" && snapshot.queueCount === 0,
      "compact 后没有回到空闲态",
      90_000,
    );
    await sendTurn("compacted");
    const r5 = await latestRequest("compacted");
    expect(announcementCount(r5)).toBe(1);
    expect(JSON.stringify(r5)).toContain("日本語");
    // system 前缀不变：去掉 cache_control 后与 RL01 的 system 部分一致。
    expect(stripCacheControl(JSON.stringify(r5))).toContain("Generate a concise title");

    // 标题跟随最近一次公告的语言。
    await browser.waitUntil(
      async () => (await countUpstreamTitleRequestsContaining("Write the title in 日本語")) >= 1,
      {
        timeout: 30_000,
        timeoutMsg: "标题请求没有使用最近一次公告的语言",
      },
    );
    expect(await countUpstreamTitleRequestsContaining(DEFAULT_TITLE_RULE)).toBeGreaterThanOrEqual(
      1,
    );

    // RL08：清空设置；只发一次清除公告。
    await setReplyLanguageInSettings("");
    await selectV4TaskById(sessionId, 30_000);
    await sendTurn("cleared");
    const r8 = await latestRequest("cleared");
    expect(containsCleared(r8)).toBe(true);
    expect(announcementCount(r8)).toBe(1);
  });

  async function sendTurn(name: TurnName) {
    const turn = TURNS[name];
    const prompt = `${turn.marker}: Reply with exactly "${turn.reply}" and no other text.`;
    await sendV4Prompt(prompt);
    await waitForV4AssistantMessageContaining(turn.reply);
  }

  async function latestRequest(name: TurnName) {
    const turn = TURNS[name];
    const evidence = await getUpstreamRequestEvidence({
      includes: [turn.marker],
      lastUserMessageIncludes: [turn.marker],
    });
    const latest = evidence.at(-1);
    if (!latest) {
      throw new Error(`没有找到 ${name} 轮的上游请求证据`);
    }
    return latest.requestJson;
  }

  async function currentSessionId(timeoutMsg: string): Promise<string> {
    let sessionId: string | null = null;
    await browser.waitUntil(
      async () => {
        const snapshot = await getV4ConversationState();
        sessionId = snapshot.sessionId;
        return Boolean(sessionId);
      },
      { timeout: 30_000, timeoutMsg },
    );
    return sessionId!;
  }
});
