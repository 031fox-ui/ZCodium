import type { AgentScope, Locale, SkillScope } from "@zcode/shared";
import type { IntlInstance } from "@/i18n/IntlProvider.js";

interface SkillDisplayCandidate {
  name: string;
  description: string;
  path: string;
  scope: SkillScope;
  pluginName?: string;
}

const OFFICIAL_BUILTIN_PLUGIN_NAMES = new Set([
  "android-emulator",
  "browser",
  "browser-use",
  "document-skills",
  "documents",
  "design",
  "pdf",
  "presentations",
  "spreadsheets",
  "ios-simulator",
  "skill-creator",
  "plugin-creator",
  "superpowers",
  "zcode-cua",
  "zcode-guide",
]);

const OFFICIAL_PLUGIN_PATH_MARKERS = [
  "/zcode-plugins-official/",
  "\\zcode-plugins-official\\",
  "/android-emulator-plugin/",
  "/browser-use-plugin/",
  "/document-skills-plugin/",
  "/documents-plugin/",
  "/design-plugin/",
  "/pdf-plugin/",
  "/presentations-plugin/",
  "/spreadsheets-plugin/",
  "/ios-simulator-plugin/",
  "/skill-creator-plugin/",
  "/plugin-creator-plugin/",
  "/superpowers-plugin/",
  "/zcode-cua-plugin/",
  "/zcode-guide-plugin/",
];

/**
 * 内建技能名称 → i18n 键。
 * 这是内建技能本地化描述的唯一来源：设置「技能」分区、插件详情页与 `$`/`/` 面板
 * 都通过它解析，避免多处维护同一映射产生分叉。覆盖官方插件随产品分发的全部内建技能
 * （办公、浏览器/电脑控制、可视化、开发工作流、诊断指南等）。
 *
 * AGENTS.md i18n 约束：不再维护波斯语（fa-IR）翻译。新增技能只需同步 en-US.ts 与
 * zh-CN.ts 两份 locale；fa-IR 下缺失的键由 resolveSkillDisplayDescription 回退到
 * skill.description（英文原文）。
 */
export const BUILT_IN_SKILL_DESCRIPTION_KEYS: Record<string, string> = {
  "android-dev": "settings.skills.builtIn.androidDev.description",
  brainstorming: "settings.skills.builtIn.brainstorming.description",
  "control-browser": "settings.skills.builtIn.controlBrowser.description",
  "computer-use": "settings.skills.builtIn.computerUse.description",
  "dispatching-parallel-agents":
    "settings.skills.builtIn.dispatchingParallelAgents.description",
  "diagnosing-commands": "settings.skills.builtIn.diagnosingCommands.description",
  "diagnosing-hooks": "settings.skills.builtIn.diagnosingHooks.description",
  "diagnosing-mcp": "settings.skills.builtIn.diagnosingMcp.description",
  "diagnosing-plugins": "settings.skills.builtIn.diagnosingPlugins.description",
  "diagnosing-skills": "settings.skills.builtIn.diagnosingSkills.description",
  "dynamic-workflows": "settings.skills.builtIn.dynamicWorkflows.description",
  docx: "settings.skills.builtIn.docx.description",
  "docx-viewer": "settings.skills.builtIn.docxViewer.description",
  design: "settings.skills.builtIn.design.description",
  "executing-plans": "settings.skills.builtIn.executingPlans.description",
  "finishing-a-development-branch":
    "settings.skills.builtIn.finishingADevelopmentBranch.description",
  "ios-dev": "settings.skills.builtIn.iosDev.description",
  pdf: "settings.skills.builtIn.pdf.description",
  "pdf-viewer": "settings.skills.builtIn.pdfViewer.description",
  pptx: "settings.skills.builtIn.pptx.description",
  "pptx-viewer": "settings.skills.builtIn.pptxViewer.description",
  "receiving-code-review": "settings.skills.builtIn.receivingCodeReview.description",
  "requesting-code-review": "settings.skills.builtIn.requestingCodeReview.description",
  "plugin-creator": "settings.skills.builtIn.pluginCreator.description",
  "restore-legacy-sessions": "settings.skills.builtIn.restoreLegacySessions.description",
  "skill-creator": "settings.skills.builtIn.skillCreator.description",
  "subagent-driven-development":
    "settings.skills.builtIn.subagentDrivenDevelopment.description",
  "systematic-debugging": "settings.skills.builtIn.systematicDebugging.description",
  "test-driven-development": "settings.skills.builtIn.testDrivenDevelopment.description",
  "using-git-worktrees": "settings.skills.builtIn.usingGitWorktrees.description",
  "using-superpowers": "settings.skills.builtIn.usingSuperpowers.description",
  "verification-before-completion":
    "settings.skills.builtIn.verificationBeforeCompletion.description",
  visualize: "settings.skills.builtIn.visualize.description",
  "web-gui-tester": "settings.skills.builtIn.webGuiTester.description",
  "writing-plans": "settings.skills.builtIn.writingPlans.description",
  "writing-skills": "settings.skills.builtIn.writingSkills.description",
  "zcode-configuration-guide":
    "settings.skills.builtIn.zcodeConfigurationGuide.description",
  xlsx: "settings.skills.builtIn.xlsx.description",
  "xlsx-viewer": "settings.skills.builtIn.xlsxViewer.description",
};

export function resolveSkillSourceLabel(scope: SkillScope, locale?: Locale): string {
  if (locale === "zh-CN") {
    if (scope === "workspace") return "工作区";
    if (scope === "plugin") return "插件";
    return "用户";
  }
  if (locale === "fa-IR") {
    if (scope === "workspace") return "فضای کاری";
    if (scope === "plugin") return "افزونه";
    return "کاربر";
  }
  if (scope === "workspace") return "Workspace";
  if (scope === "plugin") return "Plugin";
  return "User";
}

/**
 * 子智能体来源标签的本地化。
 * 与技能来源标签相比多一个 built-in（服务层硬编码的内建子智能体）。
 */
export function resolveSubagentSourceLabel(
  scope: AgentScope,
  source: "built-in" | "plugin" | "user" | undefined,
  locale?: Locale,
): string {
  if (locale === "zh-CN") {
    if (scope === "workspace") return "工作区";
    if (source === "plugin") return "插件";
    if (source === "built-in") return "内建";
    return "用户";
  }
  if (locale === "fa-IR") {
    if (scope === "workspace") return "فضای کاری";
    if (source === "plugin") return "افزونه";
    if (source === "built-in") return "ساخته‌شده";
    return "کاربر";
  }
  if (scope === "workspace") return "Workspace";
  if (source === "plugin") return "Plugin";
  if (source === "built-in") return "Built-in";
  return "User";
}

/**
 * 内建「设计」插件 design-resources 技能的中文描述。
 *
 * 这些技能的 SKILL.md description 是英文（部分双语），设置页插件详情与技能列表
 * 需要中文展示。en-US 直接显示原文，因此这里只维护 zh 文案；按技能 frontmatter
 * name 索引。根 `design` 技能已由 BUILT_IN_SKILL_DESCRIPTION_KEYS 覆盖，不在此重复。
 */
export const DESIGN_SKILL_DESCRIPTION_ZH: Record<string, string> = {
  "ai-assistant-mobile-dashboard":
    "AI 助理、智能管家类手机 App 的 Dashboard 形态骨架，区别于传统聊天机器人，以信息聚合卡片和命令面板入口为主，对话只是底层能力之一，适用于个人助理、AI 秘书、日程管家、信息聚合 App 与 Copilot 风格助手。",
  "blog-post":
    "长文文章或博客帖子页面，包含刊头、题图占位、带插图和引文的正文、作者署名与相关文章，适用于博客、文章、随笔、案例研究等需求。",
  "clinical-case-report":
    "面向临床查房、学术会议与病历记录的结构化医学病例展示，可按 SOAP 格式或叙述式生成病例报告，包含生理上准确的体征、检验数据与循证诊疗方案，适用于病例报告、SOAP 记录、查房、病例小结与患者汇报。",
  "critique":
    "对项目中任一 HTML 作品做五维专家设计评审：理念、视觉层级、细节、功能与创新，每项 0–10 打分，输出一份自包含的 HTML 报告，含雷达图、有据可依的评分以及保留、改进、速赢三份清单。",
  "dashboard":
    "单文件 HTML 的管理／分析型 Dashboard，固定左侧栏、带用户与搜索的顶栏、KPI 卡片网格与一两张图表，适用于后台、分析页或控制台界面。",
  "dcf-valuation":
    "面向上市公司的现金流折现估值与内在价值分析，适用于 DCF、合理价值、内在价值、目标价、低估或高估判断，以及「这家公司值多少钱」等问题。",
  "digital-eguide":
    "双跨页电子指南预览：第一页为封面（大标题、作者、「内容概览」数据、目录预告），第二页为跨页（带引文与步骤清单的正文），偏生活方式与创作者品牌调性，适用于电子指南、lookbook、引流磁铁、手册等需求。",
  "docs-page":
    "文档页面，含行内起点导航、可滚动的正文与行内终点目录，适用于 docs、文档、指南、API 参考或教程类需求。",
  "eng-runbook":
    "工程运维手册，包含服务概览、告警表、Dashboard 链接、带可直接复制命令的常见流程、值班轮换与事故响应清单，适用于 runbook、运维文档、值班指南或 SRE 手册。",
  "finance-report":
    "季度或月度财务报告，含带 KPI 的刊头、营收与消耗曲线、损益汇总表、要点摘要与展望段落，适用于财报、季度报告、MRR 复盘或损益分析。",
  "gamified-app":
    "多屏游戏化手机 App 原型，在深色展台上并排三部手机：第一屏为封面海报，第二屏为带经验值飘带与等级条的今日任务，第三屏为任务详情，配有鲜明任务卡、等级飘带与底部标签栏。",
  "hr-onboarding":
    "单页新员工入职计划，包含第一周日程、搭档与经理介绍、学习路径、设备清单以及「完成即就绪」的目标，适用于入职、新员工、首周计划等需求。",
  "html-ppt-course-module":
    "在线课程或工作坊模块演示稿，暖色纸张背景配 Playfair 衬线字，常驻左侧栏展示学习目标，并含选择题自测页，适用于教学模块、培训材料与工作坊幻灯片。",
  "html-ppt-hermes-cyber-terminal":
    "暗终端风格的诚实测评演示稿：深黑底配赛博网格、CRT 暗角与扫描线、窗口红绿灯、$ 提示符标题、薄荷绿大字配 JetBrains Mono、描边柱状图、闪烁光标与三档标签，适合 CLI、agent 与开发工具测评。",
  "html-ppt-pitch-deck":
    "面向投资人的 10 页 HTML 路演稿，白底配蓝到紫渐变主视觉、醒目数字、增长柱状图与 450 万美元式融资诉求页，适用于募资路演、种子轮或 VC 会议幻灯片。",
  "html-ppt-taste-brutalist":
    "16:9 HTML 演示稿，战术遥测／CRT 终端风格：停用态 CRT 炭灰幻灯片、白磷单色字、警示红点缀、扫描线叠加、ASCII 语法，重密度而非装饰，源自 taste-skill 的 brutalist 模式。",
  "html-ppt-zhangzara-8-bit-orbit":
    "8-Bit Orbit：深海军蓝虚空上的像素霓虹街机风，适合任何需要凌晨两点 CRT 屏感觉的场景，如赛博朋克、游戏、web3、独立开发工具与黑客松演示。",
  "html-ppt-zhangzara-biennale-yellow":
    "Biennale Yellow：暖色羊皮纸上的日光黄，配深靛蓝衬线字与氛围光晕渐变，适合任何需要艺术双年展海报或博物馆年度节目册气质的场景，如展览演示、艺术机构公告、设计会议手册与策展提案。",
  "html-ppt-zhangzara-block-frame":
    "BlockFrame：新粗野主义演示稿，粉彩霓虹色块配粗黑描边，适合追求波普图形与设计感的场景，如独立 SaaS 发布、代理机构介绍、创意评审与品牌重塑。",
  "html-ppt-zhangzara-bold-poster":
    "Bold Poster：编辑海报美学，超大 Shrikhand 展示字配单一消防红点缀，适合任何要像杂志封面一样有力的场景，如品牌宣言、创始人愿景、编辑／文化提案与创意评审。",
  "html-ppt-zhangzara-broadside":
    "Broadside：深色编辑画布，单一烈橙点缀，拉丁文与中文双语字体搭配，适合任何要像大字报式报纸头条一样落地的场景，如品牌宣言、杂志与文化提案、设计演讲与中英双语演示。",
  "html-ppt-zhangzara-capsule":
    "Capsule：暖骨白底上的模块化胶囊卡片，配整套粉彩波普色板，适合任何需要模块化、现代且略带 Y2K 感的场景，如生活方式品牌、创作者作品集、DTC 发布、美妆健康与代理机构介绍。",
  "html-ppt-zhangzara-cartesian":
    "Cartesian：安静暖中性色板配经典 Playfair 衬线字，得体而从容，适合任何需要安静、深思、成熟气质的场景，如投资论点、白皮书、咨询成果、长篇研究与画廊／文化演示。",
  "html-ppt-zhangzara-coral":
    "Coral：近黑底上的奶油与珊瑚色，配超大 Bebas Neue，适合任何需要温暖图形感与编辑感的场景，如时尚、美妆、健身、餐饮、生活方式品牌与代理机构介绍。",
  "html-ppt-zhangzara-creative-mode":
    "Creative Mode：奶油纸张画布，配自信的多色（绿、粉、橙、黄）点缀与 Archivo Black 展示字，适合任何需要设计主导且自信气质的场景，如创意机构提案、设计工作室演示、广告公司介绍与艺术指导评审。",
  "html-ppt-zhangzara-daisy-days":
    "Daisy Days：欢快的粉彩演示稿，配手绘雏菊、星星与彩虹，友好、柔和、温暖，适合任何需要亲切与愉悦气质的场景，如教育内容、亲子家庭、健康项目、社区工作坊与手作／插画创作者作品集。",
  "html-ppt-zhangzara-editorial-tri-tone":
    "Editorial Tri-Tone：三色编辑体系——灰粉、芥末奶油与深勃艮第，配 Bricolage 与 Instrument Serif 字体，适合任何需要时尚杂志跨页气质的场景，如编辑提案、时尚品牌演示、生活方式媒体与艺术指导评审。",
  "html-ppt-zhangzara-grove":
    "Grove：森林绿画布配奶油字，经典 Playfair 衬线字与单一铁锈色点缀，适合任何需要自然、深思、成熟气质的场景，如可持续与健康品牌、户外／自然产品、酒庄餐厅、文学艺术演示、咨询成果与中英双语报告。",
  "html-ppt-zhangzara-mat":
    "Mat：深鼠尾草画布配骨白纸张与焦橙点缀，中世纪现代风带木质底调，适合任何需要中古、触感与讲究气质的场景，如设计工作室介绍、建筑／室内品牌、陶瓷手作家具与咨询演示。",
  "html-ppt-zhangzara-monochrome":
    "Monochrome：象牙账本纸配全黑字体，Lora 衬线标题、Jost 正文，完全不使用色彩，适合任何需要手工排字账本气质的场景，如用户研究综合、白皮书、长篇报告、学术与政策简报、咨询成果与中英双语报告。",
  "html-ppt-zhangzara-neo-grid-bold":
    "Neo-Grid Bold：编辑式新粗野主义，离白纸张上配单一霓虹黄点缀，适合任何需要自信与编辑图形感的场景，如设计主导的提案、品牌作品、创始人演讲与会议主旨演讲。",
  "html-ppt-zhangzara-peoples-platform":
    "People's Platform（Block & Bold）：行动主义海报能量，奶油底上的蓝、橙、红，配 Alfa Slab 与 Caveat Brush，适合任何需要诚实、响亮、图形感的场景，如文化评论、宣言、公共社区演示、设计演讲与活动提案。",
  "html-ppt-zhangzara-pin-and-paper":
    "Pin & Paper：黄纸配别针插画、墨蓝手写 Caveat 与纸张颗粒质感，适合任何需要手作、温暖与文学感的场景，如质性研究发现、创始人随笔、长篇品牌故事与工作坊复盘。",
  "html-ppt-zhangzara-pink-script":
    "Pink Script（After Hours）：黑画布、亮粉点缀、珠光奶油纸配 Instrument Serif 标题，深夜编辑式奢华，适合需要夜色与微奢气质的场景，如时尚品牌演示、创作者个人品牌、夜生活或烈酒发布、奢华产品揭晓与编辑专题。",
  "html-ppt-zhangzara-playful":
    "Playful：日光暖橙背景配 Syne 展示字，友好的独立发布演示稿，适合任何需要温暖、独立与亲切气质的场景，如创作者作品集、独立产品发布、生活方式品牌、小生意提案与通讯／社群演示。",
  "html-ppt-zhangzara-raw-grid":
    "Raw Grid：新粗野主义演示稿，粗描边、偏移阴影，配粉／鼠尾草／墨色板，适合任何需要直接与图形自信的场景，如创始人提案、加速器演示、品牌演示、独立发布与创作者作品集。",
  "html-ppt-zhangzara-retro-windows":
    "Retro Windows：Windows 95 界面风格，灰色标题栏、MS Sans Serif、像素字体，满满怀旧感，适合任何需要刻意怀旧的场景，如复古游戏、Y2K 美学品牌、90 年代风格的创作者作品集、技术史演讲与趣味演示。",
  "html-ppt-zhangzara-retro-zine":
    "Retro Zine：米色纸张配绿色点缀，Bebas Neue 与 Caveat 字体，宛如 HTML 版的孔版印刷小志，适合任何需要印刷、低保真与手作感的场景，如独立小志与出版物、音乐艺术品牌、创作者作品集与小批量手作发布。",
  "html-ppt-zhangzara-sakura-chroma":
    "Sakura Chroma：复古日式磁带包装美学，奶油纸、斜向彩虹飘带、窄体粗字与 JIS 风格规格复选框，适合需要复古日式磁带盒或 TDK／Sony 产品目录气质的场景，如独立硬件品牌演示、唱片发行排期、模拟工作室回顾与杂志提案。",
  "html-ppt-zhangzara-signal":
    "Signal：深海军蓝画布配骨白纸张与单一低饱和金色点缀，机构感而沉稳，适合任何需要厚重、深思与可信机构气质的场景，如投资人演示、董事会汇报、咨询成果、法律／政策简报与咨询提案。",
  "html-ppt-zhangzara-soft-editorial":
    "Soft Editorial：暖色纸张上的 Cormorant Garamond 衬线字，配鼠尾草、腮红与柠檬点缀，适合任何需要文学、优雅与从容气质的场景，如编辑专题、长篇品牌故事、画廊／博物馆演示、咨询成果与婚礼／生活方式媒体。",
  "html-ppt-zhangzara-stencil-tablet":
    "Stencil & Tablet：骨白纸张配漏印镂空标题与六色大地色板，考古感遇上品牌，适合任何需要档案、触感与厚重图形感的场景，如博物馆与文化机构演示、艺术／建筑品牌、长篇研究、传承手作品牌与宣言。",
  "html-ppt-zhangzara-studio":
    "Studio：黑画布配电光黄字体，高压感设计工作室美学，适合任何需要电光与设计主导气质的场景，如工作室介绍、创意机构提案、品牌展示、艺术指导评审与时尚／球鞋品牌作品。",
  "html-ppt-zhangzara-vellum":
    "Vellum：深海军蓝画布配暖黄斜体 Cormorant 衬线字与单一灰青点缀，安静而书卷气，适合任何需要学究、文学与沉静智慧的场景，如研究综合、白皮书、学术与政策简报、咨询成果与长篇编辑文章。",
  "hyperframes":
    "用 HyperFrames HTML 创作视频合成、动画、片头卡、叠加层、字幕、配音、音频可视化与场景转场，适用于构建任意 HTML 视频内容、添加随音频同步的字幕、生成 TTS 旁白、音频驱动动画以及文字高亮动画与场景转场。",
  "ib-pitch-book":
    "面向战略选择的投资银行路演书，含可比公司、先例交易、估值足球场、DCF 敏感性、战略选项矩阵与流程建议，通过改编模板保留投行专用元素、披露条与来源标注，适用于董事会或卖方讨论材料，而非 VC 募资演示。",
  "invoice":
    "可打印的发票页面，含收发件人区块、明细表、税额拆分、合计与付款说明，适用于发票、账单、对账单等需求。",
  "kami-deck":
    "用 kami（紙／纸）设计系统制作印刷级演示稿：暖色羊皮纸背景（封面／章节页可为墨蓝）、单一字重衬线字、每页墨蓝点缀不超过 5%、不使用斜体，横向杂志式翻页，单一自包含 HTML 文件，除 Google Fonts 外零依赖。",
  "kami-landing":
    "用 kami（紙／纸）设计系统制作印刷级单页文档：暖色羊皮纸画布、墨蓝点缀、单一字重衬线字、不用斜体与冷灰，成品读起来像专业白皮书或工作室单页而非 App UI，原生支持多语言（英／简中／日），单一自包含 HTML 文件、零依赖。",
  "kanban-board":
    "看板／任务板，含待办、进行中、待评审、完成等列，看起来可拖拽的卡片、负责人头像、泳道与顶部筛选栏，适用于看板、任务板、冲刺板或 Trello 类需求。",
  "live-artifact":
    "创建可刷新、可审计的 Open Design 作品，由连接器或本地数据驱动，适用于用户需要实时 Dashboard、可刷新报告、同步视图或可复用的数据驱动作品时。",
  "live-dashboard":
    "以实时作品形式呈现的 Notion 风格团队 Dashboard：单页自包含 HTML，含 KPI、7 天迷你走势图、实时活动流与关联数据库任务表，通过 Composio 连接器接入 Notion，按需及打开时刷新，未绑定连接器时回退到预置模拟数据，可离线使用。",
  "magazine-poster":
    "编辑风格海报，新闻纸质感、日期栏、超大衬线标题（含删除线与斜体点缀）、双栏正文块，以及六个带引文图注的编号章节，读起来像周日报整页随笔或深思熟虑的发布海报，适用于杂志海报、编辑海报、散文排版或宣言。",
  "meeting-notes":
    "会议纪要页面，含带参会者的标题栏、议程清单、决议区块、带负责人与日期的行动项表格，以及「下次会议」页脚，适用于会议纪要、会议记录、一对一记录或全员复盘。",
  "mobile-app":
    "以标准手机分辨率（390×844）创作并适配不同设备的移动 App 界面，含圆角但不含设备外框，适用于手机 App、iOS／Android 应用、手机屏幕或 App UI 需求。",
  "motion-frames":
    "单帧动态设计构图，配循环 CSS 动画：旋转字环、动态地球、走字计时器与视差标签，可渲染成一张主视觉视频封面，直接交给 HyperFrames 或任意关键帧导出器，适用于动态设计、动画主视觉、循环、视频封面或片头卡。",
  "open-design-landing-deck":
    "用 Atelier Zero 视觉语言（暖纸背景、斜体衬线强调、珊瑚色收尾圆点、超现实拼贴图版）制作单文件演示稿，即 Open Design 的品牌演示配方，采用横向杂志式翻页、每页品牌标记与页码条、ESC 总览网格与珊瑚色进度条，并继承姊妹技能的样式表与 16 格图库。",
  "orbit-linear":
    "Open Orbit 简报技能：当 Linear 是用户唯一已连接的连接器，或用户明确把每日摘要范围限定为 Linear 时，由 Orbit 流程选用，从用户已认证的 Linear 连接拉取过去 24 小时的问题流动、状态变化、指派与周期进度，并以 Linear 原生的收件箱与周期进度视觉语言呈现，不应手动触发。",
  "orbit-notion":
    "Open Orbit 简报技能：当 Notion 是用户唯一已连接的连接器，或用户明确把每日摘要范围限定为 Notion 时，由 Orbit 流程选用，从用户已认证的 Notion 连接拉取过去 24 小时的文档编辑、评论、提及与数据库行变更，并以原生 Notion 页面元件呈现，不应手动触发。",
  "pm-spec":
    "单页产品规格／PRD，含问题、成功指标、范围、用户故事、设计说明、上线计划与待定问题，适用于 PRD、规格、产品规格、功能简报或需求文档。",
  "pricing-page":
    "独立的定价页面，含页头、套餐分层、功能对比表与常见问题，适用于定价、套餐、订阅分层或套餐对比页需求。",
  "saas-landing":
    "单页 SaaS 落地页骨架，含主视觉、功能、社会证明、定价、页脚 CTA 与页脚六段式，调用时以示例 HTML 为起点并按项目 DESIGN.md 视觉规范替换 token 与文案，适用于 SaaS 落地页、营销页与产品官网。",
  "social-carousel":
    "三卡社交媒体轮播，按 1080×1080 方形排布：三张电影感、符合品牌的画面，大标题在整组间连贯，每卡带品牌标记、序号／总数、图注与循环提示，适用于轮播帖、Instagram 轮播、LinkedIn 系列或推文串卡片。",
  "sprite-animation":
    "像素／精灵风格的动画讲解页：满幅奶油舞台、粗体展示年份、动画像素吉祥物、动态日式展示字与走字时间轴飘带，像教育动画视频的单帧，用循环 CSS 关键帧、无 JS，可直接录屏成竖屏视频，适用于像素动画、8 位讲解与复古动画。",
  "trading-analysis-dashboard-template":
    "专业交易分析 Dashboard 模板（单文件 HTML），支持明暗主题切换、密集行情面板、图表交互、演示／实时回放与命令面板，适用于华尔街风格分析终端、交易驾驶舱或高科技金融 Dashboard 需求。",
  "tweaks":
    "为任意 HTML 作品加上侧边实时参数控件面板：强调色、字号比例、密度、动效与主题，实时改写 CSS 自定义属性并持久化到 localStorage，让用户无需重新提示即可探索设计变体，适用于变体、并排选项、实时调参等需求。",
  "video-shortform":
    "短视频生成技能，产出 3–10 秒用于产品揭晓、动态预告或氛围循环的片段，默认使用 Seedance 2，也可配合 Kling、Veo 3 或 Sora 2，输出一个保存到项目目录的 MP4，若工作区另有交互视频或 hyperframes 技能，宜把若干短镜头拼成单条时间轴。",
  "web-prototype-taste-brutalist":
    "瑞士工业印刷风格 Web 原型：新闻纸画布、巨型黑色怪诞体、出血于视口的数字、细线网格分隔、警示红点缀与 ASCII 语法装饰，源自 taste-skill 的 brutalist 模式。",
  "web-prototype-taste-editorial":
    "编辑极简风格 Web 原型：暖色单色画布、衬线标题配怪诞体正文、1px 细线描边、低饱和粉彩色块、充裕的宏观留白与氛围微动效，源自 taste-skill 的 minimalist 模式。",
  "web-prototype-taste-soft":
    "Apple 级柔和 Web 原型：银／奶油画布、双层边框卡片、按钮套按钮的 CTA、圆润的方圆角、弹簧动效与氛围网格，源自 taste-skill 的 soft 模式及其 4–8 节。",
  "web-prototype":
    "通用响应式 Web 原型：复制种子模板并按布局参考粘贴各区块，生成单一自包含 HTML，适用于没有更具体技能匹配时的落地页、营销页、文档页或 SaaS 页面。",
  "weekly-update":
    "单文件横向滑动演示稿，用于团队周报：已交付、进行中、受阻、指标与诉求，6–8 页，适用于周报演示、团队进度与每周状态更新。",
  "wireframe-sketch":
    "手绘线框探索稿：方格纸背景、马克笔／铅笔笔触、多个变体标签页、便利贴批注、潦草图表占位与斜线填充，像设计师定稿前的白板，适用于线框、手绘、低保真、白板或草稿原型。",
  "x-research":
    "针对近期市场、公司、产品或社区讨论的 X／Twitter 舆情调研，适用于了解人们在 X 上怎么说、Twitter 情绪、加密圈情绪、公众观点、专家帖子，或某只股票、行业、产品、市场事件相关的社交反应。",
  "brand-guidelines":
    "将 Anthropic 官方品牌色与字体应用到任何适合采用其观感的作品上，凡涉及品牌色、风格指南、视觉排版或公司设计标准时适用。",
  "design-consultation":
    "设计咨询：理解你的产品、调研同类环境、提出完整的设计体系（美学、字体、色彩、布局、间距、动效），并生成字体与色彩预览。",
  "design-review":
    "设计师视角的质量检查：发现视觉不一致、间距问题、层级问题、AI 味套路与缓慢的交互，并逐一加以修复。",
  "frontend-design":
    "打造独特、生产级且设计质量高的前端界面，在构建 Web 组件、页面或应用时使用，生成富有创意、精致的代码，避开千篇一律的 AI 审美。",
  "frontend-slides":
    "从零或通过转换 PowerPoint 文件，制作惊艳、动画丰富的 HTML 演示稿，适用于构建演示、把 PPT／PPTX 转为网页，或为演讲／路演做幻灯片，并帮助非设计师通过视觉探索而非抽象选择发现自己的审美。",
  "infinite-canvas-output":
    "将设计产出以「无限画布」HTML 形式交付，采用三层架构：第一层项目介绍、第二层设计系统、第三层设计稿，输出设计、原型、布局或架构相关内容时默认使用无限画布交付。",
  "plan-design-review":
    "设计师视角的方案评审，以交互方式进行，与 CEO 评审、工程评审类似，用于在动手前审视计划中的设计方向与取舍。",
  "taste-skill":
    "面向落地页、作品集与改版的防套路前端技能：agent 读懂需求、推断合适的设计方向，交付不像模板的界面，适用时采用真实设计体系，改版先审计，并做严格的预检。",
};

/**
 * 解析技能的本地化展示描述。仅官方插件随产品分发的内建技能走 i18n 键；
 * 其余技能（用户/工作区自建、第三方插件）沿用原始描述，由作者维护。
 * 设计插件的 design-resources 技能原文是英文，额外走 DESIGN_SKILL_DESCRIPTION_ZH
 * 的中文映射（en-US 直接显示原文；fa-IR 不维护，缺失时回退原文）。
 * 实际给到模型的 SKILL.md 正文不受影响。
 */
export function resolveSkillDisplayDescription(
  skill: SkillDisplayCandidate,
  intl: IntlInstance,
  locale?: Locale,
): string {
  if (!isOfficialBuiltinSkill(skill)) {
    return skill.description;
  }
  const key = BUILT_IN_SKILL_DESCRIPTION_KEYS[skill.name];
  if (key) {
    return intl.formatMessage({ id: key });
  }
  if (locale === "zh-CN") {
    return DESIGN_SKILL_DESCRIPTION_ZH[skill.name] ?? skill.description;
  }
  return skill.description;
}

/**
 * 个别内建技能的 SKILL.md description 是中英双语（官方设计根技能），直接作为「原文」
 * 会把中文译文重复显示一遍。这里按技能名 + 双语前缀识别，给出纯英文原文；未命中时
 * 原文即 SKILL.md description（同名用户/第三方技能不会被误改）。en-US 的 i18n 文案与
 * 这里的英文保持一致，英文界面下不出现无意义的切换。
 */
const BUILT_IN_SKILL_ORIGINAL_OVERRIDES: Record<
  string,
  { bilingualPrefix: string; original: string }
> = {
  design: {
    bilingualPrefix: "设计工作流：",
    original:
      "Design workflow for workspace deliverables: HTML design files, interactive prototypes and HTML slide decks, including UI/UX, color, brand and design review. Not for in-chat interactive views or mockups (visualize plugin) or .pptx generation (call the presentations plugin when a pptx is needed).",
  },
};

/** 详情弹窗「原文」侧的展示文本：双语原文按技能名收敛为纯英文，其余原样返回。 */
export function resolveSkillOriginalDescription(skill: {
  name: string;
  description?: string;
}): string {
  const override = BUILT_IN_SKILL_ORIGINAL_OVERRIDES[skill.name];
  if (override && skill.description?.startsWith(override.bilingualPrefix)) {
    return override.original;
  }
  return skill.description ?? "";
}

function isOfficialBuiltinSkill(skill: SkillDisplayCandidate): boolean {
  if (skill.scope !== "plugin") {
    return false;
  }
  const pluginName = skill.pluginName?.trim();
  if (pluginName && OFFICIAL_BUILTIN_PLUGIN_NAMES.has(pluginName)) {
    return true;
  }
  const normalizedPath = skill.path.replaceAll("\\", "/");
  return OFFICIAL_PLUGIN_PATH_MARKERS.some((marker) => normalizedPath.includes(marker));
}
