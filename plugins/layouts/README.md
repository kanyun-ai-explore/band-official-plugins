# 布局

> 项目页的四种布局：流程、对话、看板、自定义

| | |
|---|---|
| 类别 | 布局 |
| 激活范围 | 项目页（随贡献挂载） |
| 包名 | `@kanyun-ai-infra/band-layouts` |
| 插件协议 | `@kanyun-ai-infra/band-plugin-sdk`，版本见 [`package.json`](package.json) 的 `peerDependencies` |

## 它做什么

项目页的四种布局。

| 布局 | 预设的面板 |
|---|---|
| `flow`（缺省） | 左栏流程、产物，右栏意见、动态、轨迹 |
| `chat` | 顶部流程条，左栏对话；批准与版本切换在项目头 |
| `board` | 顶部流程条，右栏意见、动态、轨迹 |
| `custom` | 没有预设，全按 `views.panels` 摆 |

工坊在 `views.panels` 里写的面板加在预设上；每个布局都有整份产物的发送框。

## 怎么用

```yaml
# workshop.yaml
views:
  layout: chat
```

## 配置项

无。

## 它提供与消费的接口

| 方向 | 插槽 / 服务 | 说明 |
|---|---|---|
| 贡献到 | `project/layout` | `flow`（流程） |
| 贡献到 | `project/layout` | `chat`（对话） |
| 贡献到 | `project/layout` | `board`（看板） |
| 贡献到 | `project/layout` | `custom`（自定义） |

插槽全名带 `@kanyun-ai-infra/band-` 前缀。完整声明见 [`plugin.yaml`](plugin.yaml)。

## 想借鉴它的哪里

写类似插件时，值得读的文件：

| 想学 | 看 |
|---|---|
| 布局怎么贡献 | [`src/index.tsx`](src/index.tsx) |
| 侧栏 | [`src/rail.tsx`](src/rail.tsx) |
| 渲染测试 | [`src/rail.render.test.tsx`](src/rail.render.test.tsx) |

## 单独拷出来跑

这个目录导出到 [band-official-plugins](https://github.com/kanyun-ai-explore/band-official-plugins) 以后，只靠 npm 上的公开包就能装、构建、测试，不用 Band 主仓。要 Node 22.19+。

```bash
git clone --depth 1 https://github.com/kanyun-ai-explore/band-official-plugins.git
cp -r band-official-plugins/plugins/layouts my-plugin && cd my-plugin
npm install
npm run build
npm test
```

它往官方层专属的插槽（`project/layout`）贡献，换了包名就成了工坊插件，装配会拒，所以拷出来只能当参照读、跑它自己的测试。写你自己的插件，从 `npx @kanyun-ai-infra/band-cli new plugin-repo @你的团队/名字 --template panel` 起步。

锁定/布局插件只作参考，外部不能改名发布。目录里的 `dev/workshop.yaml` 是 Band 导出门禁按官方身份跑 `band check` 用的夹具，不是给你改名后用的。

## 文档

- [工坊怎么摆界面](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/docs/plugins/views.md)
- [插槽与贡献](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/docs/protocol/slots.md)

## 许可

[Apache-2.0](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/LICENSE)
