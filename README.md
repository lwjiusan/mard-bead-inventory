# MARD拼豆图纸生成器（云库存测试版）

这是一个可部署到 Cloudflare Workers 的完整项目。游客可以直接生成拼豆图纸；注册并登录后，可以跨手机和电脑保存个人MARD拼豆库存。

## 已完成的功能

- MARD 221色匹配，52×52、78×78、104×104及自定义尺寸。
- 邮箱＋密码注册、邮箱验证、登录、退出和忘记密码。
- 密码使用 PBKDF2-SHA256 加盐哈希，数据库不保存明文密码。
- D1云库存：批量入库、搜索、盘点修正。
- 图纸生成后自动比较“需要、现有、缺少、拼完剩余”。
- 库存不足时禁止扣除。
- 确认制作后扣除库存，保存纯文字作品记录，不保存图片。
- 可撤销作品扣除并恢复库存。
- 游客可以正常生成、编辑和导出图纸，但不能保存云库存。

## 测试版邮箱验证方式

当前 `APP_ENV` 为 `test`。如果没有配置Cloudflare邮件发送绑定，注册后页面会直接显示“测试验证链接”，点击即可完成验证；忘记密码同样会显示测试重置链接。

这便于先验证完整流程，但不适合正式公开运营。正式开放前需要：

1. 在Cloudflare配置 Email Sending 和发件域名。
2. 给Worker添加名为 `EMAIL` 的邮件发送绑定。
3. 添加变量 `EMAIL_FROM`，例如 `no-reply@你的域名`。
4. 将 `wrangler.jsonc` 中的 `APP_ENV` 改为 `production`。

## 本地检查

```bash
npm install
npm test
npm run validate
```

## 数据库

数据库迁移文件位于 `migrations/0001_initial.sql`。部署时先创建D1数据库，将真实 `database_id` 替换 `wrangler.jsonc` 中的全零测试ID，然后执行：

```bash
npm run db:remote
npm run deploy
```

详细的一键上传和部署要求见 [DEPLOY_WITH_CODEX.md](./DEPLOY_WITH_CODEX.md)。
