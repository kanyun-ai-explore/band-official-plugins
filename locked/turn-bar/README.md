# 回合栏

> 回合栏与过程记录：看 Agent 这一回合在做什么

| | |
|---|---|
| 类别 | 锁定插件 |
| 激活范围 | 项目 |
| 包名 | `@kanyun-ai-infra/band-turn-bar` |
| 插件协议 | `@kanyun-ai-infra/band-plugin-sdk`，版本见 [`package.json`](package.json) 的 `peerDependencies` |

## 它做什么

Agent 这一回合在做什么：状态、过程记录，失败了写原因与重试情况。

## 怎么用

锁定插件由部署方案装，每个项目页都有；工坊不在 `views` 里写它，也不能用 `views.replace` 换掉。只有锁定插件能改协作状态（评论、批准、队列、回合、版本）。

它担任 `turn-bar` 角色。

## 配置项

无。

## 它提供与消费的接口

| 方向 | 插槽 / 服务 | 说明 |
|---|---|---|
| 贡献到 | `project/collab.turn` | `turn-bar` |

插槽全名带 `@kanyun-ai-infra/band-` 前缀。完整声明见 [`plugin.yaml`](plugin.yaml)。

## 想借鉴它的哪里

写类似插件时，值得读的文件：

| 想学 | 看 |
|---|---|
| 锁定插件怎么接协作插槽 | [`src/index.tsx`](src/index.tsx) |
| 停止的测试 | [`src/stop.test.tsx`](src/stop.test.tsx) |
| 重试的接线 | [`src/retry-wiring.test.tsx`](src/retry-wiring.test.tsx) |

## 单独拷出来跑

这个目录导出到 [band-official-plugins](https://github.com/kanyun-ai-explore/band-official-plugins) 以后，只靠 npm 上的公开包就能装、构建、测试，不用 Band 主仓。要 Node 22.19+。

```bash
git clone --depth 1 https://github.com/kanyun-ai-explore/band-official-plugins.git
cp -r band-official-plugins/locked/turn-bar my-plugin && cd my-plugin
npm install
npm run build
npm test
```

它往锁定层专属的插槽（`project/collab.*`）贡献，换了包名就成了工坊插件，装配会拒，所以拷出来只能当参照读、跑它自己的测试。写你自己的插件，从 `npx @kanyun-ai-infra/band-cli new plugin-repo @你的团队/名字 --template panel` 起步。

锁定/布局插件只作参考，外部不能改名发布。目录里的 `dev/workshop.yaml` 是 Band 导出门禁按官方身份跑 `band check` 用的夹具，不是给你改名后用的。

## 文档

- [协作状态与锁定插件](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/docs/plugins/collaboration.md)
- [插槽与贡献](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/docs/protocol/slots.md)
- [插件开发起步](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/docs/plugins/index.md)

## 许可

[Apache-2.0](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/LICENSE)
