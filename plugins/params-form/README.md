# 阶段参数

> 阶段开始前填参数的表单，改好参数可以重新运行这一阶段

| | |
|---|---|
| 类别 | 面板 |
| 激活范围 | 项目页（随贡献挂载） |
| 包名 | `@kanyun-ai-infra/band-params-form` |
| 插件协议 | `@kanyun-ai-infra/band-plugin-sdk`，版本见 [`package.json`](package.json) 的 `peerDependencies` |

## 它做什么

按阶段参数的 schema 画表单，改了参数重新运行这个阶段。

## 怎么用

```yaml
# workshop.yaml
views:
  panels: { right: [params-form] }
```

- 配置 `{ stage: <阶段 id> }` 指定阶段；不写取第一个带参数的阶段。
- 也是带参数阶段的兜底阶段界面：工坊没给这个阶段指定界面时用它。

## 配置项

贡献 `params-form`：

| 配置 | 类型 | 说明 |
|---|---|---|
| `stage` | string | 只显示这个阶段的参数；不写时取第一个有参数的阶段 |

## 它提供与消费的接口

| 方向 | 插槽 / 服务 | 说明 |
|---|---|---|
| 贡献到 | `project/panels` | `params-form`（阶段参数） |
| 贡献到 | `project/stage-fallback` | `stage-params`（阶段参数） |

插槽全名带 `@kanyun-ai-infra/band-` 前缀。完整声明见 [`plugin.yaml`](plugin.yaml)。

## 想借鉴它的哪里

写类似插件时，值得读的文件：

| 想学 | 看 |
|---|---|
| 既是面板又是阶段兜底界面 | [`src/index.tsx`](src/index.tsx) |
| 表单草稿 | [`src/draft.ts`](src/draft.ts) |
| 提交的测试 | [`src/submit.test.tsx`](src/submit.test.tsx) |

## 单独拷出来跑

这个目录导出到 [band-official-plugins](https://github.com/kanyun-ai-explore/band-official-plugins) 以后，只靠 npm 上的公开包就能装、构建、测试，不用 Band 主仓。要 Node 22.19+。

```bash
git clone --depth 1 https://github.com/kanyun-ai-explore/band-official-plugins.git
cp -r band-official-plugins/plugins/params-form my-plugin && cd my-plugin
npm install
npm run build
npm test
```

拿它改成自己的插件：把 `package.json` 和 `dev/workshop.yaml`（导出时补上的本地夹具工坊）里的 `@kanyun-ai-infra/band-params-form` 换成你自己的包名（`@kanyun-ai-infra/band-` 前缀只留给官方插件），再用 `npx @kanyun-ai-infra/band-cli check .` 校验装配。

## 文档

- [阶段界面](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/docs/plugins/stage-view.md)
- [写一个面板](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/docs/plugins/panel.md)
- [插槽与贡献](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/docs/protocol/slots.md)

## 许可

[Apache-2.0](https://github.com/kanyun-ai-explore/band-official-plugins/blob/main/LICENSE)
