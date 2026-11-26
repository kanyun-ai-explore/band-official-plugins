# 轨迹

> 回合轨迹：把一回合的步骤、流水、在做什么与用时画成一条竖向轨迹

| | |
|---|---|
| 类别 | 面板 |
| 激活范围 | 项目页（随贡献挂载） |
| 包名 | `@kanyun-ai-infra/band-turn-trace` |
| 插件协议 | `@kanyun-ai-infra/band-plugin-sdk`，版本见 [`package.json`](package.json) 的 `peerDependencies` |

## 它做什么

一个回合是怎么一步步做出来的。做完的步骤、正在做的那一步（在做什么、已用多久、流水）、
交付后还在等哪一道门禁、上一回合没做完时去哪里重试。最上面那一行写这一回合花费记在谁名下
（团队 key / 项目配置 / 某人的哪份模型配置；Band 替他开通的那份直接写成由 Band 为<谁>开通的模型服务）。

停止与重试不在这里：那是底部回合栏（锁定插件）的按钮，轨迹只写状态和去哪里点。

## 怎么用

```yaml
# workshop.yaml
views:
  panels: { right: [threads, activity, turn-trace] }
```

不写 `views.panels` 的工坊按 `flow` 预设摆，右栏默认就是「意见 / 动态 / 轨迹」三个标签。

## 配置项

无。

## 它提供与消费的接口

| 方向 | 插槽 / 服务 | 说明 |
|---|---|---|
| 贡献到 | `project/panels` | `turn-trace`（轨迹） |

插槽全名带 `@kanyun-ai-infra/band-` 前缀。完整声明见 [`plugin.yaml`](plugin.yaml)。

## 想借鉴它的哪里

写类似插件时，值得读的文件：

| 想学 | 看 |
|---|---|
| 面板怎么注册 | [`src/index.tsx`](src/index.tsx) |
| 花费记在谁名下 | [`src/spend.ts`](src/spend.ts) |
| 组件测试 | [`src/turn-trace.test.tsx`](src/turn-trace.test.tsx) |

## 单独拷出来跑

这个目录导出到 [band-official-plugins](https://github.com/kanyun-ai-explore/band-official-plugins) 以后，只靠 npm 上的公开包就能装、构建、测试，不用 Band 主仓。要 Node 22.19+。

```bash
git clone --depth 1 https://github.com/kanyun-ai-explore/band-official-plugins.git
cp -r band-official-plugins/plugins/turn-trace my-plugin && cd my-plugin
npm install
npm run build
npm test
```

拿它改成自己的插件：把 `package.json` 和 `dev/workshop.yaml`（导出时补上的本地夹具工坊）里的 `@kanyun-ai-infra/band-turn-trace` 换成你自己的包名（`@kanyun-ai-infra/band-` 前缀只留给官方插件），再用 `npx @kanyun-ai-infra/band-cli check .` 校验装配。

## 文档

- [写一个面板](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/docs/plugins/panel.md)
- [插槽与贡献](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/docs/protocol/slots.md)
- [插件开发起步](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/docs/plugins/index.md)

## 许可

[Apache-2.0](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/LICENSE)
