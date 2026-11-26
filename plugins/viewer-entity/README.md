# 实体集合

> 实体集合（角色表这类结构化条目），按条目提意见，新版本里同一条目接住意见

| | |
|---|---|
| 类别 | 查看器 |
| 激活范围 | 项目页（随贡献挂载） |
| 包名 | `@kanyun-ai-infra/band-viewer-entity` |
| 插件协议 | `@kanyun-ai-infra/band-plugin-sdk`，版本见 [`package.json`](package.json) 的 `peerDependencies` |

## 它做什么

角色表、道具表这类结构化条目。按条目提意见；出了新版本，同一个条目上的意见接着挂在它上面。

关闭评论模式后，点角色图、风格图等实体图片可打开大图；也可用 Tab 移到图片，按 Enter 或空格打开。大图支持缩放，按 Esc 返回原图。评论模式下点击图片仍选中实体。

## 怎么用

```yaml
# workshop.yaml
views:
  artifactTypes:
    characters: { viewer: entity }
```

## 配置项

无。

## 它提供与消费的接口

| 方向 | 插槽 / 服务 | 说明 |
|---|---|---|
| 提供插槽 | `viewer-entity/toolbar` | 列表，贡献者只给数据 |
| 提供插槽 | `viewer-entity/appearances` | 每张实体卡字段表下面的一块：贡献挂界面（如角色在哪几个镜头里出场），owner 给这张卡的实体与 hideField |
| 贡献到 | `project/viewers` | `entity`（实体集合） |

插槽全名带 `@kanyun-ai-infra/band-` 前缀。完整声明见 [`plugin.yaml`](plugin.yaml)。

## 想借鉴它的哪里

写类似插件时，值得读的文件：

| 想学 | 看 |
|---|---|
| 查看器怎么注册、怎么产生锚点 | [`index.ts`](index.ts) |
| 条目怎么认同一个 | [`entity.ts`](entity.ts) |
| 查看器测试 | [`src/viewer.test.ts`](src/viewer.test.ts) |

## 单独拷出来跑

这个目录导出到 [band-official-plugins](https://github.com/kanyun-ai-explore/band-official-plugins) 以后，只靠 npm 上的公开包就能装、构建、测试，不用 Band 主仓。要 Node 22.19+。

```bash
git clone --depth 1 https://github.com/kanyun-ai-explore/band-official-plugins.git
cp -r band-official-plugins/plugins/viewer-entity my-plugin && cd my-plugin
npm install
npm run build
npm test
```

拿它改成自己的插件：把 `package.json` 和 `dev/workshop.yaml`（导出时补上的本地夹具工坊）里的 `@kanyun-ai-infra/band-viewer-entity` 换成你自己的包名（`@kanyun-ai-infra/band-` 前缀只留给官方插件），再用 `npx @kanyun-ai-infra/band-cli check .` 校验装配。

## 文档

- [写一个查看器](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/docs/plugins/viewer.md)
- [查看器上的意见](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/docs/plugins/viewer-comments.md)
- [锚点](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/docs/plugins/anchors.md)
- [插槽与贡献](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/docs/protocol/slots.md)

## 许可

[Apache-2.0](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/LICENSE)
