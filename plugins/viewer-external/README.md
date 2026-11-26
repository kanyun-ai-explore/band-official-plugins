# 外部文档

> 外部文档的快照，按文档块提意见，原文改了会标出来

| | |
|---|---|
| 类别 | 查看器 |
| 激活范围 | 项目页（随贡献挂载） |
| 包名 | `@kanyun-ai-infra/band-viewer-external` |
| 插件协议 | `@kanyun-ai-infra/band-plugin-sdk`，版本见 [`package.json`](package.json) 的 `peerDependencies` |

## 它做什么

外部平台文档的快照，按文档块提意见；原文后来改了会标出来。

版本里只有链接卡（`.bandlink`，只引用外部链接）时显示卡片：标题、站点、类型、大小、检查时刻，「打开链接」；视频、图片在对方允许时直接内嵌，视频可以按时间点提意见。内容在外部，可能已变。没绑查看器的产物类型，版本里有链接卡就自动用它。

## 怎么用

```yaml
# workshop.yaml
views:
  artifactTypes:
    spec: { viewer: external }
```

## 配置项

无。

## 它提供与消费的接口

| 方向 | 插槽 / 服务 | 说明 |
|---|---|---|
| 贡献到 | `project/viewers` | `external`（外部文档） |

插槽全名带 `@kanyun-ai-infra/band-` 前缀。完整声明见 [`plugin.yaml`](plugin.yaml)。

## 想借鉴它的哪里

写类似插件时，值得读的文件：

| 想学 | 看 |
|---|---|
| 查看器怎么注册 | [`index.ts`](index.ts) |
| 链接卡（.bandlink） | [`link.ts`](link.ts) |
| 查看器测试 | [`src/viewer.test.ts`](src/viewer.test.ts) |

## 单独拷出来跑

这个目录导出到 [band-official-plugins](https://github.com/kanyun-ai-explore/band-official-plugins) 以后，只靠 npm 上的公开包就能装、构建、测试，不用 Band 主仓。要 Node 22.19+。

```bash
git clone --depth 1 https://github.com/kanyun-ai-explore/band-official-plugins.git
cp -r band-official-plugins/plugins/viewer-external my-plugin && cd my-plugin
npm install
npm run build
npm test
```

拿它改成自己的插件：把 `package.json` 和 `dev/workshop.yaml`（导出时补上的本地夹具工坊）里的 `@kanyun-ai-infra/band-viewer-external` 换成你自己的包名（`@kanyun-ai-infra/band-` 前缀只留给官方插件），再用 `npx @kanyun-ai-infra/band-cli check .` 校验装配。

## 文档

- [写一个查看器](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/docs/plugins/viewer.md)
- [查看器上的意见](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/docs/plugins/viewer-comments.md)
- [锚点](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/docs/plugins/anchors.md)
- [插槽与贡献](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/docs/protocol/slots.md)

## 许可

[Apache-2.0](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/LICENSE)
