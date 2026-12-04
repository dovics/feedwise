# FeedWise 2026-12 路线图：长期自用

- 日期：2026-12-04
- 定位：**自己长期用着舒服**，不做对外产品
- 基线：`main @ dbac0eb`，190 个单元测试 / 集成测试全绿
- 状态：待评审

## 1. 定位与取舍

这版路线图的前提是「自用」而不是「对外发布」。由此推出的取舍：

- 优先级顺序：稳定性 > 阅读体验 > 移动端 > 成本控制
- 明确不做：多租户与权限治理、对外 SaaS、镜像发布流水线（ghcr + 版本 tag）、WebSub 推送
- 备份暂不做：可接受数据丢失风险（2026-12-04 决策）
- 成本控制只做「AI 用量记账」，不做预算闸门、不做模型单价说明、不做缓存命中率面板

## 2. 现状盘点（均已核对代码或生产库）

**已成型**

- 同步链路：条件 GET（ETag / Last-Modified）+ 指数退避（5min → 6h）+ `(feedId, guid)` 去重
- worker：单 leader advisory lock、心跳、SIGTERM 优雅退出、supervisord 托管
- 评分：embedding 队列 + AI 重要性队列 + 用户偏好重算，按 `contentHash` 跨用户缓存
- 界面：首页列表 / 推荐页 / 阅读页 / 日报（SSE 流式）/ OPML / 主题与阅读设置
- CI：`.github/workflows/ci.yml`，typecheck + unit（29 files / 190 tests）+ integration（postgres service）全绿

**关键缺口**

| 缺口 | 证据 |
|---|---|
| 首屏触发全量同步 | `src/components/Sidebar.tsx:71` 首次拿到订阅源列表后 `POST /api/feeds/refresh-all`，该接口同步跑完用户所有源；worker 已在做同一件事 |
| 没有健康检查 | 无 `/healthz`；`docker-compose.yml` 无 healthcheck，且把 `5432:5432` 直接对外暴露 |
| worker 心跳不可见 | 心跳只写进 `SystemConfig`，仅 admin 卡片能看，需登录后翻页 |
| 订阅源失败不可见 | `consecutiveFailures` / `lastError` 有落库，但 `GET /api/feeds` 返回前端后 `FeedList` 不显示 |
| 摘要生成无互斥 | `POST /api/summaries/generate` 只做「当天已存在就早退」，多标签页并发会同时打 LLM |
| 分页可能丢条 | `src/app/api/items/route.ts:105` 用 `take: limit * 2` 取回后在内存过滤标题正则，翻页可能返回空页 |
| 阅读正文被剥成纯文本 | `src/components/ReaderContent.tsx:17` 直接 `replace(/<[^>]*>/g, "")`，图片 / 列表 / 代码块全丢 |
| 阅读页文案硬编码 | 「来自 / 发布时间 / 在原网站查看」写死中文，不走 i18n |
| 无收藏 | 全仓无 bookmark 实现；README 仍把 Bookmark 列为未完成 |
| 无未读数 | `FeedList` / `TagFilter` 均无计数 |
| 搜索只到 title + description | `items/route.ts` 用 `contains`，无索引；description 常是截断的 snippet |
| 日报无历史入口 | `DailySummary` 按 `(userId, date)` 已持久化，但没有浏览页 |
| 移动端覆盖薄 | 32 个 `.tsx` 中仅 9 个有响应式断点；无 manifest、无 safe-area |
| AI 无用量记账 | 全仓无 token / usage 统计，只有 `max_tokens` 参数 |
| 每源文章无上限 | `max_items_per_feed` 在 `src/lib/initialize.ts:33` 定义，**全仓无任何代码读取** |
| lint 基线失真 | `npx eslint` 报 1266 errors，其中 1150 来自被 gitignore 的 `src/generated/prisma`（eslint 未 ignore 生成物），源码仅约 40 个 |

## 3. R7 正文抓取的实测依据

在本地生产库（`feedwise` 容器，整库 45 MB / 13,839 条）与 60 篇真实文章上实测：

**抓取质量**（少数派 / 小众软件 / 美团 / HelloGithub）

| 指标 | 实测 |
|---|---|
| 成功率 | 57 / 60 提取成功，3 篇正文 < 200 字符，0 篇网络失败 |
| 每篇纯文本 | 平均 8.94 KB，中位 7.2 KB，P95 24.8 KB，最大 33.2 KB |
| 每篇清洗后 HTML | 平均 13.85 KB（纯文本的 1.55 倍），平均 9.8 张图 |
| 原页面下载量 | 平均 118 KB（读完即丢） |
| 耗时 | 抓取 816 ms + 提取 53 ms ≈ 0.87 s / 篇 |

**Postgres 3,648 行放大实测**

| 列 | 每行代价 |
|---|---|
| 纯文本 `content`（TOAST 压缩后） | 6.3 KB |
| `content` 的 `tsvector` | 10.7 KB — **比正文本身还大** |
| `tsvector` 的 GIN 索引 | 1.76 KB |

**结论**

- 正文不撑库。按当前订阅结构（值得抓正文的源每天约 29.7 篇），只存纯文本约 **+5.6 MB / 月**，存清洗后 HTML 约 **+8.7 MB / 月**。
- 全文索引才是大头，且**中文根本用不了**：`to_tsvector('simple', ...)` 把整串汉字当作单个 token（实测 `'这款开源免费的电脑控制安卓工具支持':1`）；`pg_trgm` 索引约 7 MB / 千行，且中文 2 字查询退化为全表扫描。
- 因此：**R7 只存正文，不建任何全文索引**，搜索维持 title + description。

## 4. 阶段规划

```
Stage 1  止血 + 记账       约 2 人天
Stage 2  P1 稳定性         约 4 人天
Stage 3  阅读体验（上）     约 7 人天
Stage 4  阅读体验（下）+ 收尾 约 6 人天
Stage 5  P3 移动端         约 4.5 人天
```

排期视图：

```
Week 1      Stage 1
Week 2-3    Stage 2
Week 4-5    Stage 3（R1+R7 在前，其余并行）
Week 5-6    Stage 4
Week 7      Stage 5
```

Stage 3 的硬约束：**R1 的白名单清洗器是 R7 的依赖**，R7 存的就是清洗后的 HTML，因此二者合并为一个 issue，先完成清洗再做队列。

## 5. 任务清单

### Stage 1：止血 + 记账

| 编号 | 任务 | 验收 |
|---|---|---|
| P0-1 | 去掉首屏全量同步 | `Sidebar.tsx` 首屏不再 `POST /refresh-all`；保留手动「全部刷新」按钮与单源刷新；首屏加载时间不再随订阅源数量线性增长 |
| P0-2 | CI 校验迁移一致性 | CI 增加 `prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --exit-code`；改 schema 忘写 migration 时 CI 失败 |
| C1 | AI 用量记账 | 新增 `AiUsageDaily(date, kind, model)`，字段 `calls / inputTokens / outputTokens`，upsert + increment；三处调用（`ai-score-queue`、`summary-generator`、`openai-categorizer`）记录 `usage`，embedding 记 `usage.prompt_tokens`；admin 卡片展示「今日 / 近 7 天」 |

### Stage 2：P1 稳定性

| 编号 | 任务 | 验收 |
|---|---|---|
| S1 | worker 心跳陈旧时告警 | 心跳超过 2 × `SYNC_INTERVAL_MINUTES` 时首页顶部出现可关闭 banner；worker 日志同步输出告警 |
| S2 | 健康检查与最小暴露面 | 新增 `GET /healthz`（db 连通 + 心跳时间，不鉴权、不输出敏感信息）；`docker-compose.yml` 加 healthcheck；移除 `5432:5432` 端口映射 |
| S3 | 订阅源失败可见 | `GET /api/feeds` 返回 `consecutiveFailures` / `lastError`；`FeedList` 对 `consecutiveFailures >= 3` 的源显式标红并提示错误摘要 |
| S4 | 摘要生成互斥 | 生成前取 5 分钟锁（DB 行级或 advisory lock），并发请求等待已有结果或复用；不重复打 LLM |
| S5 | 列表分页准确性 | 标题正则过滤下推到 SQL，或返回 `hasMore` 与实际条数；翻页不再出现「有下一页但内容为空」 |

### Stage 3：阅读体验（上）

| 编号 | 任务 | 验收 |
|---|---|---|
| R1+R7 | 正文白名单渲染 + 全文抓取 | 白名单保留 p/h/ul/ol/li/img/a/pre/code/blockquote/table，剔除 `javascript:` 与 `on*`，配恶意样本单测；新增 `Item.content` / `contentStatus` / `contentAttempts` / `contentFetchedAt`；`lib/sync/content-queue.ts` 按 embedding 队列骨架实现；阅读页优先渲染 `content`，为空回落 `description`；每源保留上限（接上 `max_items_per_feed`，默认 300） |
| R2 | 阅读页 i18n + 连续阅读 | 「来自 / 发布时间 / 在原网站查看」进 `messages/*.json`；按当前排序支持 ‹ › 与 j/k，读完自动前进 |
| R3 | 收藏 / 稍后读 | `Item` 增独立 `bookmarked` 字段（不复用 👍 语义，避免污染偏好向量）；列表与阅读页一键切换；侧栏「收藏」入口 |
| R4 | 未读数 | 每源、每标签未读数；标题显示总未读；标记已读后即时更新 |

### Stage 4：阅读体验（下）+ 收尾

| 编号 | 任务 | 验收 |
|---|---|---|
| R5 | 全文搜索（title + description） | `tsvector` 生成列 + GIN 索引覆盖 title + description（**不含 `content`**，见 §3）；配搜索历史。前提：R1+R7 中的每源上限已生效 |
| R6 | 日报历史 | 新增 `/summaries` 列表页，按天回看历史摘要，`articleMap` 链接照常可用 |
| P0-3 | lint 基线归正 | `eslint.config.mjs` 增加 `src/generated/**`、`worker-dist/**` 的 ignore（一步消除约 1225 个 error）；源码残留约 40 个清到 0 后设为 CI 阻断项 |

### Stage 5：P3 移动端

单 issue 承载，内部清单：

| 编号 | 任务 |
|---|---|
| M1 | 列表行内操作收敛：< 640px 只留「原文 + 已读」，评分进更多菜单；可点区域 ≥ 44px |
| M2 | 阅读页小屏适配：`max-w-full sm:max-w-2xl`；底部 `env(safe-area-inset-bottom)`；字号设置真实生效 |
| M3 | 侧栏手势：左缘右滑打开、左滑关闭，保留 Escape |
| M4 | PWA：`manifest.webmanifest` + 图标 + `display: standalone`，验证 iOS 主屏图标 |
| M5 | 真机走查：iOS Safari / Android Chrome 各走一遍登录、列表、阅读、评分、日报 |

## 6. 依赖与顺序

- **R1 → R7**：同一 issue 内顺序执行，清洗器先落地
- **R5 依赖每源上限**：不封顶时历史文章无限增长，索引维护成本会盖过收益
- 其余任务之间无硬依赖，可并行

## 7. 已决定与待定

已决定（2026-12-04）

- 定位长期自用；不做备份；成本控制只做 C1
- R7 只存正文，不建全文索引
- R1 与 R7 合并为单一 issue

待定

- R5 是否在 R7 稳定运行一段时间后扩展到索引 `content`
