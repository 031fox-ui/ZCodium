import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Collapsible as CollapsiblePrimitive } from "radix-ui";
import { cn } from "../lib/utils.js";

function Collapsible({ ...props }: React.ComponentProps<typeof CollapsiblePrimitive.Root>) {
  return <CollapsiblePrimitive.Root data-slot="collapsible" {...props} />;
}

function CollapsibleTrigger({
  ...props
}: React.ComponentProps<typeof CollapsiblePrimitive.CollapsibleTrigger>) {
  return <CollapsiblePrimitive.CollapsibleTrigger data-slot="collapsible-trigger" {...props} />;
}

function CollapsibleContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof CollapsiblePrimitive.CollapsibleContent>) {
  return (
    <CollapsiblePrimitive.CollapsibleContent
      data-slot="collapsible-content"
      className={cn(
        "group/collapsible-content overflow-hidden",
        "data-[state=open]:animate-collapsible-down data-[state=closed]:animate-collapsible-up data-[state=closed]:[animation-fill-mode:forwards] transition-none duration-300 ease-in-out",
        className,
      )}
      {...props}
    >
      <div
        className={cn(
          "transition-none duration-300 ease-in-out",
          "group-data-[state=open]/collapsible-content:animate-in group-data-[state=open]/collapsible-content:fade-in-0",
          "group-data-[state=closed]/collapsible-content:animate-out group-data-[state=closed]/collapsible-content:fade-out-0 group-data-[state=closed]/collapsible-content:[animation-fill-mode:forwards]",
        )}
      >
        {/* 大会话 resize trace 显示 collapsible 动画层只设置 duration/ease 时，
            浏览器会用默认 transition-property: all 动画 scrollbar-color，拖拽窗口时触发非合成动画。
            这里显式禁用 CSS transition，只保留 animate-in/out 的关键帧动画。 */}
        {/* tw-animate-css 并没有 animate-fade-in / animate-fade-out 这类工具类，
            必须用 animate-in/out 搭配 fade-in-0 / fade-out-0。
            同时子层 div 本身没有 data-state，所以这里继续读取父层 content 的 state，
            让透明度动画和高度动画稳定分层。
            打开时再补一个轻微 delay，避免内容还被 0 高度裁切时就把淡入过程提前消耗掉。 */}
        {children}
      </div>
    </CollapsiblePrimitive.CollapsibleContent>
  );
}

// ── 「展开时头部吸顶」引擎（spec：docs/specs/settings-custom-modifications-sticky-tokps.md）──
// V4 时间线用虚拟列表 + transform 定位每轮，transform 祖先会让原生 position: sticky 失效，
// 因此用 JS 跟随 scroll 计算 translateY 补偿（复用 markdown-table.tsx 的既有做法）。
// 为满足架构「未受管模块不得新增文件」，与 Collapsible 原语同处一个叶子文件，避免循环依赖。

type StickyHeaderKind = "taskProcess" | "block";

interface StickyExpandedHeaderContextValue {
  scrollRef: RefObject<HTMLElement | null>;
  taskProcessEnabled: boolean;
  blockEnabled: boolean;
}

const StickyExpandedHeaderContext = createContext<StickyExpandedHeaderContextValue | null>(null);

/**
 * 计算头部需要向下补偿（translateY）的像素：把头部贴到视口顶部，同时夹在所属块的上下边界内。
 * 纯函数，便于单测。坐标均为视口坐标（getBoundingClientRect 空间）。
 */
export function computeStickyTranslateOffset(params: {
  viewportTop: number;
  blockBottom: number;
  headerNaturalTop: number;
  headerHeight: number;
}): number {
  const rawOffset = params.viewportTop - params.headerNaturalTop;
  const maxOffset = params.blockBottom - params.headerHeight - params.headerNaturalTop;
  return Math.max(0, Math.min(rawOffset, maxOffset));
}

export function StickyExpandedHeaderProvider({
  scrollRef,
  taskProcessEnabled,
  blockEnabled,
  children,
}: {
  scrollRef: RefObject<HTMLElement | null>;
  taskProcessEnabled: boolean;
  blockEnabled: boolean;
  children: ReactNode;
}) {
  const value = useMemo<StickyExpandedHeaderContextValue>(
    () => ({ scrollRef, taskProcessEnabled, blockEnabled }),
    [scrollRef, taskProcessEnabled, blockEnabled],
  );
  return (
    <StickyExpandedHeaderContext.Provider value={value}>
      {children}
    </StickyExpandedHeaderContext.Provider>
  );
}

/**
 * 展开且对应开关开启时，让头部在所属 `[data-sticky-block]` 内吸顶。
 * 返回 `setHeaderRef`（回调 ref，挂到头部元素）与 `stickyActive`（是否已吸顶，用于加背景）。
 * 无 Provider / 未展开 / 关闭时优雅 no-op。
 */
export function useStickyExpandedHeader({
  kind,
  expanded,
}: {
  kind: StickyHeaderKind;
  expanded: boolean;
}): { setHeaderRef: (node: HTMLElement | null) => void; stickyActive: boolean } {
  const ctx = useContext(StickyExpandedHeaderContext);
  const [headerEl, setHeaderEl] = useState<HTMLElement | null>(null);
  const [active, setActive] = useState(false);
  const setHeaderRef = useCallback((node: HTMLElement | null) => {
    setHeaderEl(node);
  }, []);
  const enabled = ctx
    ? kind === "taskProcess"
      ? ctx.taskProcessEnabled
      : ctx.blockEnabled
    : false;

  useLayoutEffect(() => {
    if (typeof window === "undefined" || !ctx || !headerEl || !enabled || !expanded) {
      if (headerEl) headerEl.style.transform = "";
      setActive(false);
      return;
    }
    const viewport = ctx.scrollRef.current;
    const block = headerEl.closest<HTMLElement>("[data-sticky-block]");
    if (!viewport || !block) return;

    let appliedOffset = 0;
    let stickyNow = false;
    let raf = 0;
    const apply = () => {
      raf = 0;
      const viewportTop = viewport.getBoundingClientRect().top;
      const blockRect = block.getBoundingClientRect();
      const headerRect = headerEl.getBoundingClientRect();
      const headerHeight = headerEl.offsetHeight;
      // getBoundingClientRect 已含我们施加的 transform，减回去得到头部自然位置，避免自激。
      const naturalTop = headerRect.top - appliedOffset;
      const offset = computeStickyTranslateOffset({
        viewportTop,
        blockBottom: blockRect.bottom,
        headerNaturalTop: naturalTop,
        headerHeight,
      });
      appliedOffset = offset;
      const nextSticky = offset > 0.5;
      headerEl.style.transform = nextSticky ? `translateY(${Math.round(offset)}px)` : "";
      if (nextSticky !== stickyNow) {
        stickyNow = nextSticky;
        setActive(nextSticky);
      }
    };
    const schedule = () => {
      if (raf) return;
      raf = requestAnimationFrame(apply);
    };

    apply();
    viewport.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(block);
    observer?.observe(headerEl);

    return () => {
      viewport.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      observer?.disconnect();
      if (raf) cancelAnimationFrame(raf);
      headerEl.style.transform = "";
    };
  }, [ctx, headerEl, enabled, expanded]);

  return { setHeaderRef, stickyActive: active };
}

export { Collapsible, CollapsibleTrigger, CollapsibleContent };
