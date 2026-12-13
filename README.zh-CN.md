# MCP Mesh Lite

一个面向个人开发者、小团队和自托管用户的轻量 MCP 工具网关。只需要一台电脑和 Node.js 22+，无需购买 VPS、数据库或云服务。

## 使用场景

- 已经安装多个 MCP：用一个入口统一接入，自动发现工具，并通过命名空间消除重名。
- 工具越来越多：开启精简模式，仅向客户端提供搜索、单次调用和批量调用三个工具，按需获取实际工具定义。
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

v0.1.0 支持 MCP 工具聚合、现代/旧版协议的工具子集、限流、批量只读执行、可选读取缓存、等价副本分流及状态查询。暂不支持完整的 Resources、Prompts、Tasks、OAuth、多用户隔离、持久化任务和交互式 MCP Apps。

当前自动化测试基于本地真实子进程和 HTTP 测试服务。安全部署方式详见 [SECURITY.md](SECURITY.md)，配置详见 [configuration.md](docs/configuration.md)。

许可证：MIT。
