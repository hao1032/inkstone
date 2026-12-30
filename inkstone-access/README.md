# 通过 Cloudflare Access 自动登录 Inkstone

本目录是这个 fork 的可选部署工具。仅新增文件不会启用自动登录。启用时，[构建脚本](prepare.cjs) 在临时目录 `.tmp-access-build/` 里修改源码副本，原有源码和构建配置保持不变。只需要一个 Worker，无需配置 Inkstone 登录变量。

## 先保护自定义域名

**仅适合单人使用。所有能通过 Access 的人都可以获得站长权限，自动登录不会再询问 Inkstone 密码或 TOTP。** Worker 只检查 Access 上下文或断言请求头是否存在，不校验 JWT。请求头可以伪造，未受保护的入口可能直接暴露站长权限。

1. 在 Cloudflare Zero Trust 中创建域名级 Access 应用，覆盖整个自定义域名的所有路径。只允许本人登录，建议启用多因素认证。不要设置 Bypass 或公开例外。
2. 检查绑定到同一 Worker 的所有域名和路由，移除无用入口，其余入口也要受相同策略保护。用无痕窗口访问首页和 `/api/auth/session`，确认都会先要求 Access 登录或拒绝访问。
3. 脚本会在部署配置中关闭 `workers.dev` 和预览地址。部署后再次核对这两个入口以及自定义域名的绑定。整站保护也会限制公开分享和外部 MCP 客户端。

## 配置 Workers Builds

确认部署分支已经包含本目录。在原 Worker 的 **Settings → Builds** 中记录旧命令，保留仓库根目录作为构建目录，并使用项目要求的 Node.js 版本。按当前附件存储方式选择一条 **Build command**。

**R2**

```sh
node inkstone-access/prepare.cjs && npm --prefix .tmp-access-build run build
```

**KV**

```sh
node inkstone-access/prepare.cjs && npm --prefix .tmp-access-build run build:kv
```

两种模式使用相同的 **Deploy command**。这里必须部署临时目录中的产物。原仓库的 `npm run deploy` 会重新构建原版。

```sh
npx wrangler deploy --config .tmp-access-build/dist/inkstone/wrangler.json
```

保存并触发生产构建。空数据库首次访问时需要手动注册站长，妥善保存密码，部分敏感操作仍会要求输入密码。已有唯一站长的实例无需重新注册。用新的浏览器会话通过 Access 后应直接进入工作区。已有有效会话保持原身份，已初始化但站长数量异常时自动登录返回 403。退出时会清除应用会话并跳转至 Access 退出地址。

## 同步上游与回滚

正常使用 GitHub 的 **Sync fork → Update branch** 即可保留本目录的提交。若出现冲突，通过合并解决并保留本目录，避免选择丢弃自有提交的选项。

同步成功后仍要检查构建日志。上游若改动登录接口、Worker 入口或构建路径，补丁可能需要适配。脚本找不到唯一的替换位置时会中止构建并提示文件名。此时对照上游更新 [prepare.cjs](prepare.cjs)，重新测试后再部署。

如需回滚，保持 Access 防护，恢复原构建和部署命令并重新部署。重新核对默认域名和预览地址，原版配置未显式禁用这两个入口。回滚不会自动撤销已有的 Inkstone 会话。

## 本地验证

在已安装依赖的干净检出目录中执行所选构建命令，再从仓库根目录运行以下命令。若已存在 `.tmp-access-build/`，请先移走上次的临时目录，脚本不会覆盖它。

```sh
node inkstone-access/test.mjs
npx wrangler deploy --dry-run --config .tmp-access-build/dist/inkstone/wrangler.json
```

[集成测试](test.mjs) 使用 Miniflare、本地 D1 和模拟的 Access 请求头。实际域名的保护策略需要在线上单独确认。
