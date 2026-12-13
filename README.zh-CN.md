# MCP Mesh Lite

面向个人开发者、团队及分布式 VPS 的自托管 MCP 调度网关。使用 Node.js 22.13+ 内置 SQLite，无需独立数据库服务。

## 使用场景

- 已经安装多个 MCP：用一个入口统一接入，自动发现工具，并通过命名空间消除重名。
- 工具越来越多：开启精简模式，向客户端提供搜索、单次调用和批量调用三个工具（启用持久化时也提供任务工具），按需获取实际工具定义；搜索支持相关性排序、中英文常用意图词和英文拼写容错。
- 批量查询：将互不依赖的只读请求一次提交、并行执行，保留原始顺序，独立返回各项失败信息。
- 同一工具需要多份工作进程：在一台机器上部署多个等价副本，或者接入远程服务器，按当前负载选择副本，异常副本短暂冷却。
- 写入或未明确允许的工具固定走主副本，不会因超时自动重放请求。

## 快速运行

在项目根目录执行：

```sh
npm test
node src/mesh.mjs --config examples/mesh.json --http
```

示例会按需启动两个本地 MCP 子进程。端点为 `http://127.0.0.1:8765/mcp`，运行状态为 `http://127.0.0.1:8765/status`，可视化面板为 `http://127.0.0.1:8765/dashboard`。

实际使用时将示例配置替换为自己的 MCP 服务。`stdio` 接入本地进程，`http` 接入远程 Streamable HTTP MCP。各不相同的服务放在不同的 `groups` 中，只有真正等价的副本放在同一个组中。`batchAllow` 必须由管理员明确填写安全的只读工具名；缓存默认关闭。

桌面客户端也可直接以 stdio 模式启动网关：`node src/mesh.mjs --config mesh.json`。具体客户端配置示例见英文 README。云端客户端连接个人电脑需要额外的安全 HTTPS 网络入口，不需要为了单机运行购买服务器。

## VPS 部署

支持单台 VPS 多进程和多台 VPS 分布式调度。提供 Docker Compose + Caddy 自动 HTTPS、独立令牌、中心节点与工作节点配置、systemd 服务模板及上线验证脚本。详见 [VPS 部署指南](docs/vps.md)。

## 版本范围

v0.2.2 在原有分布式调度基础上增加租户独立工具目录、缓存与任务数据库，SQLite 持久化只读任务，Resources 列表/读取、Prompts 列表/获取，外部 OAuth 令牌内省与元数据，以及可选 Docker 约束执行器。详见[高阶部署](docs/advanced.md)。标准 Tasks、MCP Apps、资源模板和交互式请求仍未覆盖。

已完成 Linux 云主机上的 Docker、HTTPS、SQLite 重启恢复、真实 Keycloak OAuth 及官方 MCP SDK 互操作验证。详见[运行验证报告](docs/verification.md)。安全部署方式详见 [SECURITY.md](SECURITY.md)，配置详见 [configuration.md](docs/configuration.md)。

许可证：MIT。
