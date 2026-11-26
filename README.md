<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/hero-dark.svg">
    <img alt="Band 官方插件" src=".github/assets/hero-light.svg" width="100%">
  </picture>
</p>

<h1 align="center">Band 官方插件</h1>

<p align="center">
  Band 项目页上每一块界面——评论框、批准、版本切换、各类查看器——都是一个插件。<br>
  这里是官方插件的源码，也是写你自己的插件时最好的参照。
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@kanyun-ai-infra/band-plugin-sdk"><img alt="plugin-sdk" src="https://img.shields.io/npm/v/@kanyun-ai-infra/band-plugin-sdk?label=plugin-sdk"></a>
  <a href="https://www.npmjs.com/package/@kanyun-ai-infra/band-cli"><img alt="cli" src="https://img.shields.io/npm/v/@kanyun-ai-infra/band-cli?label=band-cli"></a>
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/license-Apache--2.0-blue"></a>
  <a href="https://github.com/kanyun-ai-explore/band-official-plugins/tree/main/docs"><img alt="docs" src="https://img.shields.io/badge/docs-插件开发-3462e6"></a>
</p>

<p align="center">
  <a href="https://github.com/kanyun-ai-explore/band-official-plugins/tree/main/docs">文档</a> ·
  <a href="#插件索引">插件索引</a> ·
  <a href="#想做什么看哪个">想做什么看哪个</a> ·
  <a href="https://github.com/kanyun-ai-explore/band-official-workshops">示例工坊</a> ·
  <a href="https://github.com/kanyun-ai-explore/band-design">Band Design</a> ·
  <a href="https://kanyun-ai-explore.github.io/band/">了解 Band</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/shot-hero-dark.png">
  <img alt="用官方插件拼成的 Band 项目页：流程、候选图、意见" src=".github/assets/shot-hero-light.png" width="100%">
</picture>

<sub>上图整页由本仓的插件拼成：左侧阶段列表（<code>stages</code>）、中间图片查看器（<code>viewer-image</code>）、右侧意见与对话（<code>threads</code>、<code>chat</code>）。</sub>

## 这是什么

Band 是在 AI 产出的交付物上做团队协作的平台。平台只提供产物、版本、锚点和线程这套协作骨架，**界面全部由插件长出来**：官方插件是同一套公开接口的第一批使用者，没有后门——你写的插件能做到的，它们都在用同样的方式做。

- **面板插件**：项目页里的一块区域，比如意见栏、阶段列表、成员。
- **查看器插件**：把某一类产物打开，并让人在上面提意见——文本、图片、网页、音视频、镜头表。
- **锁定插件**：评论、批准、排队、回合栏、版本切换。它们改协作状态，由部署方案指定。
- **页面插件**：整页的外框，如首页、设置、工坊目录。

## 30 秒跑起来

只需要 Node 22.19+ 和 npm 上的包，不用克隆本仓。

```bash
npm install -g @kanyun-ai-infra/band-cli

# 新建一个面板插件（独立仓库骨架，含本地调试夹具）
band new plugin-repo @your-team/hello-panel --template panel --react

# 起本地宿主，浏览器里直接看到它
band dev @your-team/hello-panel
```

`band dev` 会带一个模拟的项目，官方查看器与面板都在里面，改了源码页面即刷新。校验用 `band check`。

## 插件索引

| 类别 | 插件 | 做什么 |
|---|---|---|
| 查看器 | [`viewer-entity`](plugins/viewer-entity) | 结构化条目集合，新版本里同一条目接住意见 |
| 查看器 | [`viewer-external`](plugins/viewer-external) | 外部文档快照，按文档块提意见，原文改了会标出来 |
| 协作 | [`queue`](locked/queue) | 排着等交给 Agent 的修改请求（锁定插件） |
| 协作 | [`turn-bar`](locked/turn-bar) | Agent 这一回合的状态与重试（锁定插件） |
| 协作 | [`comment-matrix`](plugins/comment-matrix) | 意见 × 版本矩阵 |
| 流程 | [`params-form`](plugins/params-form) | 阶段开始前的参数表单，可改参数重跑 |
| 流程 | [`turn-trace`](plugins/turn-trace) | 回合轨迹：一个回合是怎么一步步做出来的 |
| 项目 | [`artifacts`](plugins/artifacts) | 产物列表 |
| 项目 | [`activity`](plugins/activity) | 动态 |
| 项目 | [`memory`](plugins/memory) | 项目设置里的记忆分页 |
| 项目 | [`layouts`](plugins/layouts) | 项目页的四种布局 |

锁定插件在 `locked/` 下，其余在 `plugins/` 下。这张表只列这次导出了的插件；还没过导出门禁的不在这里。

## 想做什么，看哪个

| 我想做 | 先看 |
|---|---|
| 做一块和项目联动的面板 | [`activity`](plugins/activity)（纯面板，最短） |
| 给某个阶段做自己的界面 | [`params-form`](plugins/params-form) |

## 一个插件长什么样

```text
plugins/<名>/
├── plugin.yaml      # 声明：激活范围、插槽、贡献、配置项
├── package.json     # 包名、依赖（只引公开包）
├── src/             # 入口与实现，测试就近放
└── README.md        # 它做什么、怎么配（见 docs/plugin-readme-template.md）
```

拿某个插件改成自己的：先把 `package.json` 里的包名换成你自己的 scope。`@kanyun-ai-infra/band-` 前缀只留给官方插件，`band check` 会拦下用这个前缀的非官方插件。

## 参与

欢迎读、借、改。发现问题请开 issue；想改代码，请先看 [CONTRIBUTING.md](CONTRIBUTING.md)。本仓由 Band 团队同步维护，外部提交会由团队成员转入主线评审。

## 许可

[Apache-2.0](LICENSE)
