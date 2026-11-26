# 参与 Band 官方插件

本仓是 Band 主仓的单向导出：每次导出只包含过了导出门禁的插件（不含内部信息，只靠 npm 上已发布的公开包就能装、构建、测试）。本仓的 `main` 只由导出写入。

## 报问题

请开 issue，写清楚：

- 哪个插件（目录名，例如 `plugins/viewer-text`）；
- 你怎么跑的（Node 与 npm 版本、执行的命令）；
- 看到了什么、本来以为会看到什么。

## 提改动

欢迎提 PR。本仓不直接合并：团队成员会把评审通过的改动转进主线，下一次导出时带回本仓，PR 里会注明对应的导出提交。

提之前，在改动的插件目录里跑通：

```bash
npm install
npm run build
npm test
```

锁定插件（`locked/` 下）改的是协作状态，只有部署方案能装；这类改动请先开 issue 讨论。

## 拿去写自己的插件

不用提 PR：复制 `plugins/` 下任一插件目录，把 `package.json` 和 `dev/workshop.yaml`（本地夹具工坊）里的包名换成你自己的（`@kanyun-ai-infra/band-` 前缀只留给官方插件），再用 `npx @kanyun-ai-infra/band-cli check .` 校验装配。`locked/` 下的锁定插件和 `plugins/layouts` 往专属插槽贡献，只能当参照读；从零开始用 `npx @kanyun-ai-infra/band-cli new plugin-repo`。每个插件的 `README.md` 写了它值得读的文件。

## 许可

提交的改动按本仓的 [Apache-2.0](LICENSE) 许可。
