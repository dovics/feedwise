# FeedWise 设计语言

- 适用范围：列表页、侧栏、日报、摘要历史等应用界面（阅读页正文排版不在此列，见 `ReaderSettings`）
- 落地位置：`src/app/globals.css` 的 `:root` 变量与 `.control*` / `.row-action` / `.tap-target` utility
- 状态：2026-12-08 随 HYPE-78 建立

## 1. 为什么需要这一层

HYPE-78 之前，每个组件各自写 `px-3 text-sm`，桌面端控件高度落在 20–24px 之间：
搜索框没有纵向 padding、没有显式高度，`sm+` 之后 `.tap-target` 的 44px 归零，
输入框塌到 `leading-5` 的 20px 行盒，placeholder 看起来偏上；旁边的范围选择器
又按内容自身高度撑开，同一 flex 行里的两个控件天然不等高。

结论：**高度必须由一层共享 token 决定，组件只声明"这是哪一档控件"**，不写具体数值。
新增控件时先在这里选一档，而不是临时补 `py-*`。

## 2. 字号阶梯

| Token | 用途 | 备注 |
| --- | --- | --- |
| `text-lg`（18px） | 列表行标题、卡片标题 | 带 `line-clamp-2`，行盒不额外压 |
| `text-sm`（14px） | 正文级 UI 文案、按钮、输入框 | 控件内统一用这一级 |
| `text-xs`（12px） | 元信息行、徽标、计数 | **下限**；不再使用 `text-[11px]` |

规则：

- 同一行内的文字不要跨两档以上；标题 `lg` + 元信息 `xs` 是列表行的固定搭配。
- 元信息行用 `text-xs leading-normal`，不要用 `leading-5` 之类固定像素行高，
  中文字符与日期混排时固定行高会比字形本身更矮。
- 数字（未读数、计数）加 `tabular-nums`，避免数字跳动时行宽抖动。

## 3. 控件高度

`src/app/globals.css` 定义三个 CSS 变量：

```css
--control-h-sm: 32px;   /* .control-sm  —— 紧凑图标、分段控件内的按钮 */
--control-h:    36px;   /* .control     —— 默认；输入框、选择器、文字按钮 */
--control-h-lg: 44px;   /* .control-lg  —— 主动作 / 单行独立大按钮 */
```

对应三个 utility：`.control-sm`、`.control`、`.control-lg`。

规则：

1. **同一屏内同级控件必须等高。** 搜索行的输入框与范围选择器都取 `.control`；
   头部三组控件（筛选 tabs、排序分段控件、全部已读）分别取 `.control` / `.control`
   / `.control`；列表行内的图标按钮统一 `.row-action`（等价 `.control-sm`）。
2. **用显式 `height`，不用纵向 `padding`。** 固定高度让浏览器把文字、placeholder、
   图标都排在同一条中心线上；`padding` 会让 UA 的行盒决定位置，placeholder 又会偏。
3. **`< 40rem` 时三档全部塌到 44px。** 触控目标不能因为统一而变小，见 `.control-*`
   的 `@media (width < 40rem)` 块；`.row-action` 同样在窄屏回到 44px。
4. **分段控件（`SortToggle`）用 `.control-group`**：外框是 `box-shadow` 描边而不是
   `border + p-0.5`，分组高度与内部按钮严格相等，不会比旁边的 tabs 高出 2–4px。
5. 只在行悬停时出现的次级操作（列表行的"标记以上已读"）仍用 `.row-action`，
   通过 `opacity-0 group-hover:opacity-100` 控制可见性；命中区域始终存在，不改行高。

### 何时选哪一档

- `.control`：默认。搜索框、select、FilterTabs、TagFilter chip、头部「全部已读」、
  日报与摘要页顶部的文字按钮、菜单项（`ItemRowMenu`）。
- `.control-sm`：列表行内图标（`.row-action`）、侧栏每个 feed 的刷新/删除、
  摘要历史的前后翻页；只在密集列表或分段控件里使用。
- `.control-lg`：整行宽度的独立主操作（表单主按钮）。列表页目前不用。

## 4. 行内间距

只允许 4 / 8 / 12 三个步长（`gap-1` = 4px、`gap-2` = 8px、`gap-3` = 12px）：

| 间距 | 用在哪 |
| --- | --- |
| 4px | 图标按钮之间、标题与未读标记之间 |
| 8px | 同一组控件的间距、分段控件内部、行内主次操作之间的细线两侧 |
| 12px | 不同组之间、标题与右侧操作区之间 |

- 列表行纵向 padding 固定 `py-2.5`（10px）；加控件高度时不要顺手改行 padding。
- 不要用 `space-y-*` 与 `gap-*` 混排同一容器；一个容器只选一种。

## 5. 主次操作层级

1. **主操作**：每行只有一组，永远可见。列表行是「打开原文」+「标记已读」，
   用 `.row-action` + hover 填充，不靠文字说明。
2. **次级操作**：收藏、评分、标记以上已读。桌面端放行尾，用 1px 细线
   （`data-row-actions-divider`）与主操作隔开；窄屏收进 `ItemRowMenu`。
   其中"标记以上已读"默认 `opacity-0`，行 hover / `focus-within` 才出现，
   保持静态行密度。
3. **页面级批量操作**：「全部已读」在列表头部和列表尾部各一个，二者共用一个
   pending 状态；它们与行级的"标记以上已读"作用域不同，**不要合并**（见下方注释约定）。

分隔规则：主次之间用 1px `bg-theme-subtle` 细线，长度 `h-4`；分组内部不加线。

## 6. 三个批量已读入口的作用域（写进代码注释，别以后合并）

| 入口 | 作用域 | 实现 |
| --- | --- | --- |
| `PATCH /api/items/[id]/read` | 单行 | `markItemAsRead` |
| `POST /api/items/mark-all-read` | 当前 feed/tag 全量，忽略阅读位置 | `handleMarkAllRead` |
| `POST /api/items/mark-read-above` | 当前列表顺序中光标**之前**、当前筛选内的未读行 | `handleMarkReadAbove` |

前两者与阅读位置无关；第三个由位置定义，三者语义不可互相替代。

## 7. 无障碍与触控

- `< 40rem` 全局兜底：`button` / `select` / `input` 至少 44px，见 `globals.css`
  的 `@media (width < 40rem)` 块。
- 图标按钮必须带 `aria-label`；状态变化的按钮（收藏、评分、排序）带 `aria-pressed`。
- 进行中的异步按钮：`aria-busy` + `disabled`，并给出进行中文案（「标记中…」），
  不要只靠禁用态变灰。
- 仅 hover 可见的元素必须同时支持 `group-focus-within` 与 `focus-visible`，
  否则键盘用户看不到它。

## 8. 新增控件的检查清单

1. 高度：从 `.control-sm` / `.control` / `.control-lg` 里选一档，不写 `py-*` / 固定 px。
2. 字号：`text-sm`（控件内）或 `text-xs`（元信息），不新增字号。
3. 间距：只用 4 / 8 / 12。
4. 触控：窄屏是否由 `.control-*` 或全局 44px 兜底覆盖；图标按钮是否 ≥ 32px。
5. 层级：是主操作（常显）还是次级操作（hover / 菜单）。
6. 文案：`messages/zh.json` 与 `messages/en.json` 同时补齐，数量类文案带占位符。

## 9. 品牌图标

图形是 RSS 双弧 + 上指三角（三角即「赞」的抽象），完整推导与备选方案见
`docs/superpowers/specs/2026-12-10-brand-icon-design.md`（该目录不入库，口径以下面为准）。

- **母版**：`public/icons/mark.svg`（深色，弧线 `#ebdbb2`、三角 `#83a598`）与
  `public/icons/mark-light.svg`（弧线 `#3c3836`、三角 `#076678`）。透明底，`viewBox 0 0 512 512`，
  整体墨迹包围盒 352 × 330、中心 `(255.75, 255.75)`；三角底边 `y = 421.08`
  与内弧圆头下沿 `384.25 + 73.67/2 = 421.085` 共线。三角在构图上偏下，整体仍居中。
- **颜色只用 `palettes.ts` 里已有的 Gruvbox 值**，不新增颜色；两套配色对各自底色的
  对比度均 ≥ 4.5:1。
- **位图一律是不透明的 `#282828` 方底**：透明底在白色标签栏上对比度只有 1.37 / 2.69，
  几乎不可见。透明母版只用于应用内与文档，不进 manifest。
- **内缩比例**：`icon-192` / `icon-512` / `apple-touch-icon` / favicon 四档取 `0.88`；
  maskable 取 `0.82`（安全圆 r = 画布 40% = 204.8，0.86 起开始越界）。
- **生成**：`npm run icons`（`scripts/generate-icons.mjs`）读母版栅格化并合成，
  覆盖四个 png 与 `src/app/favicon.ico`（16/32/48/256）。同一平台、同一 `sharp` 版本
  重跑结果逐字节一致；**不承诺跨平台一致**，所以 CI 只做解码断言
  （尺寸、不透明方底、安全圆、ico 档位，见 `tests/unit/pwa-manifest.test.ts`），
  不比对产物字节。

改图标时：只改母版 SVG，然后 `npm run icons` + `npx vitest run tests/unit/pwa-manifest.test.ts`；
不要手改位图产物。
