# 意见 × 版本

> 意见 × 版本：一行一条意见、一列是某个产物的一版，格子从线程上的回执与确认记录算出来

| | |
|---|---|
| 类别 | 面板 |
| 激活范围 | 项目页（随贡献挂载） |
| 包名 | `@kanyun-ai-infra/band-comment-matrix` |
| 插件协议 | `@kanyun-ai-infra/band-plugin-sdk`，版本见 [`package.json`](package.json) 的 `peerDependencies` |

## 它做什么

一条意见在一版接一版里的状态。一行一条意见，一列是某个产物的一版；格子从意见上的回执、
确认、打回、关闭、重开的记录算出来，不另存一份状态，Agent 也不维护它。

- 「新出现」：这条意见是在这一版提的。
- 「待处理」：这一版上有这条意见，还没人动。
- 「周航 说处理了 · 待确认」：交这一版时周航（或 Rondo）说处理了，等确认人确认。
- 「确认 · 陈一（代王敏）」：陈一确认了；括号里是提意见的人，他本人点时不写。
- 「还没好 · 陈一」：这一版没解决，打回了；鼠标停在上面看理由。
- 「—」：这一版比这条意见早，或这条意见在更早的版本就解决了。

点一行回到原意见，确认、打回、关闭都在那里做。版本多时默认只看最近 8 版，面板上的「全部 N 版」展开；
版本叫法跟工坊走（走查是「第 2 轮」）。

按哪个产物的版本分列、行怎么归组写在工坊 `views` 的面板项里：

## 怎么用

```yaml
# workshop.yaml
views:
  panels:
    right:
      - threads
      - { comment-matrix: { artifact: app, groupBy: openedOn } }
```

- `artifact`：产物类型（`artifactTypes` 的键），它的每一版是一列；同一阶段扇出几份时看主键那份。
- `groupBy`：`none`（缺省）一行一条意见；`openedOn` 按意见提出时的那一版分组，新的版本在前。

## 配置项

| 配置 | 类型 | 说明 |
|---|---|---|
| `artifact` | string | 按哪个产物的版本分列：写工坊 artifactTypes 的键（如 app） |
| `groupBy` | `none` / `openedOn` | openedOn：意见按它提出时的那一版分组 |

## 它提供与消费的接口

| 方向 | 插槽 / 服务 | 说明 |
|---|---|---|
| 贡献到 | `project/panels` | `comment-matrix`（意见 × 版本） |

插槽全名带 `@kanyun-ai-infra/band-` 前缀。完整声明见 [`plugin.yaml`](plugin.yaml)。

## 想借鉴它的哪里

写类似插件时，值得读的文件：

| 想学 | 看 |
|---|---|
| 从记录算出每一格（不另存状态） | [`src/matrix.ts`](src/matrix.ts) |
| 格子算法的测试 | [`src/matrix.test.ts`](src/matrix.test.ts) |
| 面板与配置项 | [`src/index.tsx`](src/index.tsx) |

## 单独拷出来跑

这个目录导出到 [band-official-plugins](https://github.com/kanyun-ai-explore/band-official-plugins) 以后，只靠 npm 上的公开包就能装、构建、测试，不用 Band 主仓。要 Node 22.19+。

```bash
git clone --depth 1 https://github.com/kanyun-ai-explore/band-official-plugins.git
cp -r band-official-plugins/plugins/comment-matrix my-plugin && cd my-plugin
npm install
npm run build
npm test
```

拿它改成自己的插件：把 `package.json` 和 `dev/workshop.yaml`（导出时补上的本地夹具工坊）里的 `@kanyun-ai-infra/band-comment-matrix` 换成你自己的包名（`@kanyun-ai-infra/band-` 前缀只留给官方插件），再用 `npx @kanyun-ai-infra/band-cli check .` 校验装配。

## 文档

- [写一个面板](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/docs/plugins/panel.md)
- [插槽与贡献](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/docs/protocol/slots.md)
- [插件开发起步](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/docs/plugins/index.md)

## 许可

[Apache-2.0](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/LICENSE)
