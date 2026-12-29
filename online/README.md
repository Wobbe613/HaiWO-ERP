# 海沃 ERP 在线查询版

这是一个独立的只读查询站点。原 ERP 仍负责编辑、店铺同步和生成数据。网页展示管理员最近一次发布的快照，支持 WB、Ozon 的部分订单和商品字段、共享库存、采购单摘要和管理员财务流水。没有导入 Yandex、原始订单明细、店铺授权或全部历史字段。不要删除原数据库。

## 首次部署

1. 在 [Cloudflare](https://dash.cloudflare.com/sign-up) 使用免费计划，不添加付款方式。仅使用 Workers Free、D1 Free 和免费 workers.dev 地址。如出现升级或付费要求请停止。先核对 [Workers 限额](https://developers.cloudflare.com/workers/platform/limits/) 和 [D1 额度](https://developers.cloudflare.com/d1/platform/pricing/)。超限会中断服务。仅适合小规模验证。
2. 在 Workers & Pages 创建 Worker，选择从 GitHub 导入，只授权 Wobbe613/HaiWO-ERP。生产分支 main，项目根目录 online，名称 haiwo-online。使用 Node 24，构建命令 npm test，部署命令 npx wrangler deploy。只为生产分支开启自动部署。Wrangler 配置声明了 D1 数据库 haiwo-online（绑定 DB），首次部署需确认创建。检查绑定并将该库的 database_id 填入 wrangler.jsonc 中对应项固定下来。请勿每次发布新建数据库。站点配置完成前请求返回 503。
3. 复制 Worker 的 HTTPS 地址，在 [GitHub OAuth Apps](https://github.com/settings/developers) 新建专用应用。主页填此地址，回调地址为同一地址加 /callback。无需提供仓库权限。
4. 在 Worker 设置的运行时变量及机密中添加以下值，建议全部选 Secret，避免发布时被配置文件替换。不要将机密发到聊天或写入代码。设置后重新部署。
   - ORIGIN 为完整 HTTPS 地址，无尾部斜线。
   - ADMIN_ID 为管理员 GitHub 数字 ID，Wobbe613 对应 289115425。必须核对本人身份。
   - MEMBER_IDS 可选，多个 GitHub 数字 ID 用英文逗号隔开。成员可查看库存、订单价格、商品和采购摘要。仅管理员能查看财务页或上传数据。移除 ID 后重新部署生效。
   - CLIENT_ID 和 CLIENT_SECRET 来自对应 GitHub OAuth 应用。
   - SESSION_SECRET 用密码管理器生成至少 32 字节随机值，轮换可注销全部登录。会话最长八小时。
5. 在无痕窗口确认未授权账号无法访问，授权人员直接收藏同一网址，不要共享 GitHub 密码。上线后 main 推送触发 Workers Builds，构建成功后刷新网页获取新版。若改了应用权限或密钥，重新验证登录和 D1 绑定。

## 数据发布

在原电脑暂停 ERP 写入，保留备份。把本目录的 export.mjs 和 Export-View.cmd 放到原 start.bat 旁，双击 Export-View.cmd（Node 24）。也可从仓库根目录运行 node online/export.mjs。核对数量，再由管理员在网页底部选择 HaiWO-view.json 发布。每次全量替换显示内容，不会写回原电脑。导出文件未加密，含经营信息，不要提交、分享或上传至其他网站，操作后安全保管或移除。再次导出前先移走旧文件。

单次限制 30 MB、共 30000 行。行数不等同于 D1 写入量，索引也消耗写入额度。旧快照和中断的草稿会占用存储，当前没有自动清理。不要高频导入或用作唯一备份。更新程序不会更新快照。完整迁移前请保留原 ERP。

## 验证

在 online 下使用 Node 24 执行 npm ci、npm test 和 npx wrangler deploy --dry-run。测试使用本地 D1 和模拟 GitHub 返回值，不会调用真实店铺。
