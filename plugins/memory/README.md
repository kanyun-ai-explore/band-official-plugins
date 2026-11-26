# 记忆

> 项目记忆页：Agent 记下的约定、习惯和术语，人可以改；历史里看每一版、撤回或恢复

| | |
|---|---|
| 类别 | 设置分页 |
| 激活范围 | 设置页（随贡献挂载） |
| 包名 | `@kanyun-ai-infra/band-memory` |
| 插件协议 | `@kanyun-ai-infra/band-plugin-sdk`，版本见 [`package.json`](package.json) 的 `peerDependencies` |

## 它做什么

项目设置里的「记忆」分页。Agent 记下的约定、习惯和术语都在这里，人可以改；历史里看每一版，撤回或恢复。

## 怎么用

它由部署方案装，工坊不在 `views` 里写它。

## 配置项

无。

## 它提供与消费的接口

| 方向 | 插槽 / 服务 | 说明 |
|---|---|---|
| 贡献到 | `settings/tabs` | `tab`（记忆） |

插槽全名带 `@kanyun-ai-infra/band-` 前缀。完整声明见 [`plugin.yaml`](plugin.yaml)。

## 想借鉴它的哪里

写类似插件时，值得读的文件：

| 想学 | 看 |
|---|---|
| 设置分页怎么贡献 | [`src/index.tsx`](src/index.tsx) |
| 记忆的数据模型 | [`src/model.ts`](src/model.ts) |
| 组件测试 | [`src/index.test.tsx`](src/index.test.tsx) |

## 单独拷出来跑

这个目录导出到 [band-official-plugins](https://github.com/kanyun-ai-explore/band-official-plugins) 以后，只靠 npm 上的公开包就能装、构建、测试，不用 Band 主仓。要 Node 22.19+。

```bash
git clone --depth 1 https://github.com/kanyun-ai-explore/band-official-plugins.git
cp -r band-official-plugins/plugins/memory my-plugin && cd my-plugin
npm install
npm run build
npm test
```

拿它改成自己的插件：把 `package.json` 和 `dev/workshop.yaml`（导出时补上的本地夹具工坊）里的 `@kanyun-ai-infra/band-memory` 换成你自己的包名（`@kanyun-ai-infra/band-` 前缀只留给官方插件），再用 `npx @kanyun-ai-infra/band-cli check .` 校验装配。

## 文档

- [插槽与贡献](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/docs/protocol/slots.md)
- [插件开发起步](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/docs/plugins/index.md)

## 许可

[Apache-2.0](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/LICENSE)
