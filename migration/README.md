# 从原 Windows 电脑迁入已有 Codespace

这是一份整库快照。切换后以 Windows 数据为准，不会把云端新增的记录合并进去。如果两边都录入过，请先取消，在核对差异后再决定。请保留原电脑和独立加密备份。

1. 登录原 Windows 账号，重启电脑后先不要打开 ERP。需要 Node.js 22.13 或以上，推荐 24 LTS。将迁移工具解压到原 start.bat 所在目录，确认旁边有 server/data 和原配置。双击 Export-HaiWO.cmd，核对输出并单独保管迁移码。迁移码不可找回，切勿截图或贴进聊天。
2. 在同一个 Codespace 的左侧文件区，把 transfer.haiwo 拖到项目根目录，与 README.md 同级。不要上传原 ZIP 或 .env，不要提交迁移文件。请保持端口私有。
3. 在网页终端运行 `git pull --ff-only origin main && bash migration/import.sh`。按提示粘贴迁移码，回车。输入不显示。核对数据量，确认后输入 YES。若显示错误，请不要继续切换。
4. 保存工作，在 GitHub Codespaces 列表停止原实例再打开它。不要删除或重建。启动器会在独占锁内把旧 data 和 shop.key 留在 /workspaces/.haiwo-erp/before-import.*，再启用新数据。切换前后请勿在另一个 ERP 中操作。查看 3100 私有端口，检查店铺、库存、成本、采购、历史订单和财务记录。迁移不会恢复平台已撤销的授权。验证无误后从工作区移走 transfer.haiwo。
5. 如需恢复切换前的内容，请先停止写入，保留新数据的副本。仅在原 shop.key 未变、没有 pending 时，把对应 before-import 目录里的 data 完整复制为 /workspaces/.haiwo-erp/pending，然后停止并重新打开同一实例。不要直接覆盖运行中的数据库。

范围包括 erp.db、local-inventory.db、shops/*/erp.db、可选的 wb-thumbnails.sqlite，以及系统支持的 WB、Ozon 默认凭证和各店铺授权。导出读取 Windows 当前账号的 DPAPI，导入用当前 Codespace 的 shop.key 重新加密。不会迁移本机办公网络证书、日志、浏览器本地存储、其他环境变量和历史备份。缺失的文件和已损坏的数据无法凭空恢复。

维护者可在仓库根目录执行 `python3 migration/package.py HaiWO-Migrate.zip` 打包 Windows 工具。测试命令为 `node --test migration/move.test.mjs`。
