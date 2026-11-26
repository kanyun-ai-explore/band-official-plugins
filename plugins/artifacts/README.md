# 产物

> 产物列表：列出项目的产物，点一个在中间打开，意见栏跟着筛选

| | |
|---|---|
| 类别 | 面板 |
| 激活范围 | 项目页（随贡献挂载） |
| 包名 | `@kanyun-ai-infra/band-artifacts` |
| 插件协议 | `@kanyun-ai-infra/band-plugin-sdk`，版本见 [`package.json`](package.json) 的 `peerDependencies` |

## 它做什么

列出项目的产物，点一个切换主区；意见栏等面板跟着按这份产物筛。

## 怎么用

```yaml
# workshop.yaml
views:
  panels: { right: [artifacts] }
```

## 配置项

无。

## 它提供与消费的接口

| 方向 | 插槽 / 服务 | 说明 |
|---|---|---|
| 提供插槽 | `artifacts/item.badges` | 列表，贡献者挂界面 |
| 提供插槽 | `artifacts/item.columns` | 列表，贡献者挂界面 |
| 贡献到 | `project/panels` | `artifacts`（产物） |

插槽全名带 `@kanyun-ai-infra/band-` 前缀。完整声明见 [`plugin.yaml`](plugin.yaml)。

## 想借鉴它的哪里

写类似插件时，值得读的文件：

| 想学 | 看 |
|---|---|
| 面板怎么注册 | [`src/index.tsx`](src/index.tsx) |
| 面板的组件测试 | [`src/artifacts.test.tsx`](src/artifacts.test.tsx) |

## 单独拷出来跑

这个目录导出到 [band-official-plugins](https://github.com/kanyun-ai-explore/band-official-plugins) 以后，只靠 npm 上的公开包就能装、构建、测试，不用 Band 主仓。要 Node 22.19+。

```bash
git clone --depth 1 https://github.com/kanyun-ai-explore/band-official-plugins.git
cp -r band-official-plugins/plugins/artifacts my-plugin && cd my-plugin
npm install
npm run build
npm test
```

拿它改成自己的插件：把 `package.json` 和 `dev/workshop.yaml`（导出时补上的本地夹具工坊）里的 `@kanyun-ai-infra/band-artifacts` 换成你自己的包名（`@kanyun-ai-infra/band-` 前缀只留给官方插件），再用 `npx @kanyun-ai-infra/band-cli check .` 校验装配。

## 文档

- [写一个面板](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/docs/plugins/panel.md)
- [插槽与贡献](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/docs/protocol/slots.md)
- [插件开发起步](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/docs/plugins/index.md)

## 许可

[Apache-2.0](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/LICENSE)
