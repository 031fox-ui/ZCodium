import { createRoot } from "react-dom/client";
import { WorkspaceSidebarFooter } from "@/WorkspaceSidebarFooter.js";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider.js";
import { TooltipProvider } from "@/components/ui/tooltip.js";
import "@/styles.css";

const params = new URLSearchParams(location.search);
const theme = params.get("theme") === "dark" ? "dark" : "light";
// 波斯语已隐藏：locale 参数只接受 en-US，其余（含历史 fa-IR）回退 zh-CN。
const locale = params.get("locale") === "en-US" ? "en-US" : "zh-CN";
document.documentElement.className = `theme-zai-${theme}`;
createRoot(document.getElementById("root")!).render(
  <ZCodeIntlProvider initialLocale={locale}>
    <TooltipProvider>
      <div className="flex h-screen w-64 max-w-full flex-col justify-end bg-sidebar">
        <WorkspaceSidebarFooter
          theme={theme}
          localeMenuValue={locale}
          onLocaleChange={(value) => {
            window.dispatchEvent(new CustomEvent("zcode-locale-change", { detail: value }));
          }}
          onThemeChange={() => {}}
          onLogout={() => {}}
          isDesktop={params.get("mobile") !== "1"}
          user={
            params.get("guest") === "1"
              ? null
              : {
                  id: params.get("id") ?? "12345678901234567890",
                  username: "Alex",
                  displayName: "Alex",
                }
          }
        />
      </div>
    </TooltipProvider>
  </ZCodeIntlProvider>,
);
