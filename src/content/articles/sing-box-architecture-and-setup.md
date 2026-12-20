---
title: "sing-box 架构解析与多平台配置教程：通用代理平台的核心设计逻辑"
description: "全面讲解 sing-box 的模块化 JSON 架构、Inbound/Outbound/Route/DNS 数据流向、二进制 Rule-Set 编译与全平台部署实践，并提供可直接校验运行的完整配置骨架与排错指南。"
category: "clients"
categoryLabel: "客户端教程"
primaryKeyword: "sing-box教程"
publishDate: "2026-12-19"
updatedDate: "2026-12-19"
verifiedDate: "2026-12-19"
sourceNote: "基于 sing-box 官方架构文档、Rule-Set 规范与多平台部署经验整理"
featured: false
relatedBrands: ["kuaili", "edgenova"]
faq:
  - q: "sing-box 适合完全没有配置经验的新手吗？"
    a: "如果服务商原生提供 sing-box 格式的订阅链接，或者搭配支持自动订阅转换的图形客户端（如 Hiddify、GUI.for.SingBox、Nekoray），新手也能快速导入运行；但若需要手写或深度定制 JSON 配置，则更适合具备基础网络与路由概念的进阶用户。"
  - q: "sing-box 为什么弃用了传统的 GeoIP/GeoSite 数据库转而推崇 Rule-Set？"
    a: "传统全量 GeoSite 和 GeoIP 数据库体积庞大，加载到内存后在 iOS Network Extension 等内存受限环境中极易触发系统闪退；sing-box 引入二进制格式的 SRS Rule-Set 后，只需按需加载特定分类规则集，内存占用更低、匹配更高效且支持独立缓存更新。"
  - q: "sing-box 内核升级后旧配置文件报错无法启动怎么办？"
    a: "sing-box 迭代节奏较快，跨次版本时常会清理早期废弃字段（例如旧版 inbound 内的 sniff 开关迁移为路由动作 action: sniff，以及旧版 dns/block 出站替换为对应路由动作）。升级前务必执行 sing-box check -c config.json 校验语法，并查阅官方迁移说明。"
  - q: "为什么 sing-box 配置中需要给 dns 规则里加上 outbound: any 指向本地 DNS？"
    a: "代理节点本身的服务器地址通常是域名。如果解析节点域名时也试图走需要代理的远端 DNS，就会陷入「必须先连上代理才能解析代理服务器地址」的鸡生蛋死循环。将该类出站解析固定指向本地直连 DNS 即可彻底避免。"
  - q: "sing-box 里的 cache_file 有什么作用？不配置会怎样？"
    a: "experimental.cache_file 用于在本地持久化保存两类关键状态：一是用户手动在 selector 分组里选中的节点，二是远程下载的 .srs 二进制规则集缓存与 Fake-IP 映射表。若不开启，每次重启内核都需要重新下载规则集并重置所选节点。"
---

**核心结论：** **sing-box** 并非传统意义上的单一桌面代理客户端，而是一套面向全平台的通用代理内核平台。它以高度严谨、模块化的 **JSON 架构** 贯穿服务端、桌面端、移动端（iOS/Android）以及 Linux 软路由网关，核心竞争力在于极低的内存开销、对现代传输协议（VLESS、Hysteria2、TUIC、ShadowTLS、WireGuard 等）的原生支持，以及基于二进制 **Rule-Set（`.srs`）** 与路由动作引擎（Route Actions）的高性能分流体系。

如果你计划在多台不同系统的设备上统一采用 sing-box 架构，建议优先挑选原生支持现代协议与多格式订阅的服务商，例如[排行榜](/ranking/)中列出的[快狸](/brands/kuaili/)或[Edgenova](/brands/edgenova/)，先核对订阅输出类型再决定直接导入还是通过图形前端自动生成配置。

## 一、sing-box 与 Mihomo 的核心架构差异与选型边界

在现代代理生态中，进阶用户最常在 **sing-box** 与 **Mihomo（Clash.Meta）** 之间做技术选型。二者都能胜任日常多协议分流，但在底层设计哲学与运维习惯上有显著差别：

| 对比维度 | sing-box | Mihomo (Clash.Meta) |
| :--- | :--- | :--- |
| **配置文件格式** | 严格结构化 JSON（对字段类型与版本校验极严） | 面向人类阅读的 YAML（容错与覆写生态成熟） |
| **架构定位** | 客户端与服务端一体化通用平台，全端原生统一 | 专注客户端与网关透明代理转发 |
| **规则数据机制** | 全面转向二进制 Rule-Set（`.srs`）与 JSON 源码规则 | 同时支持 GeoSite/GeoIP 与 Rule-Provider（`.mrs`/YAML） |
| **路由与 DNS 耦合度** | DNS 路由、协议嗅探、DNS 劫持均作为显式规则独立编排 | 封装度高，开箱即用的默认策略更省心 |
| **移动端内存表现** | 在 iOS Network Extension 等严苛内存上限下尤为轻巧 | 功能全面，规则集极大时内存开销相对偏高 |
| **订阅与前端生态** | 官方 SFI/SFM/SFA 与 Hiddify 等快速成熟 | Clash Verge Rev、Mihomo Party、CMFA 生态最庞大 |

简言之：如果你追求 **导入即用、YAML 易读以及丰富的现成社区覆写脚本**，Mihomo 依然是桌面端最省心的方案；如果你看重 **苹果全生态（iOS/iPadOS/macOS）原生轻量驻留、软路由低内存消耗，或希望像编写程序一样精确掌控每一个入站、DNS 查询与路由动作**，sing-box 则是更面向未来的选择。更多客户端对比可参考[客户端教程专区](/clients/)。

## 二、深入理解 sing-box 数据包生命周期与五大核心模块

许多初学者初次打开 sing-box 的 JSON 配置时，会觉得字段繁多无从下手。实际上，只要顺着一个数据包从进入内核到离开内核的完整生命周期，就能把所有模块串成一条清晰的流水线：

1. **Inbounds（入站接管）**：流量进入 sing-box 的入口。常见形态包括桌面端使用的 `mixed`（单端口同时兼容 HTTP 与 SOCKS5）、全局接管系统流量的 `tun` 虚拟网卡，以及 Linux 软路由网关上的 `tproxy` 或 `redirect`。
2. **Route Actions（路由预处理动作）**：在现代 sing-box 架构中，协议嗅探（`sniff`）、DNS 劫持（`hijack-dns`）、显式域名解析（`resolve`）和流量拦截（`reject`）不再散落在各个入站开关或虚拟出站里，而是统一收口为路由表中的标准前置动作。这种架构演进带来的最大好处是逻辑完全线性透明：数据包进入路由引擎后，先经过 `sniff` 从 TLS ClientHello 的 SNI 字段或 HTTP Host 头中还原出真实域名，再将发往 53 端口的 DNS 查询通过 `hijack-dns` 截获并移交内置 DNS 引擎；如果某类广告或追踪域名需要彻底阻断，直接用 `action: "reject"` 终结，无需再维护一个无实际转发意义的 `block` 出站对象。
3. **DNS（独立分流解析引擎）**：sing-box 的 DNS 模块是一个高度自治的子系统。它严格按照 `dns.rules` 从上到下匹配，为国内域名指派直连加密上游，为海外域名指派经由代理出站转发的远端 DoH 上游。同时，sing-box 支持通过 `independent_cache: true` 为不同上游服务器维护独立的 DNS 缓存池，彻底避免不同策略组切换或直连/代理规则调整时发生缓存串味；对于国内直连解析，还可以结合 `client_subnet` 参数优化运营商 CDN 就近调度，避免解析结果漂移到跨省节点。
4. **Route Matching（规则分流匹配）**：依据嗅探或 DNS 阶段得到的域名、IP CIDR、端口、进程名（`process_name`）、安卓包名（`package_name`）或远程 `rule_set`，自上而下匹配最终目标出站标签（`outbound`）。需要留意的是，只有当流量未命中前面的任何域名或私有 IP 规则、走到依赖 IP 归属地的规则（如 `geoip-cn`）时，路由引擎才会触发对应的 IP 解析判定，因此将域名规则排在 IP 规则之前同样是 sing-box 提速防泄漏的核心法则。
5. **Outbounds（出站执行、链式代理）与 Experimental（状态持久化）**：`outbounds` 涵盖 `direct`（直连）、`selector`（手动选择组）、`urltest`（自动测速组）以及各类现代加密代理节点（VLESS Reality、Hysteria2、TUIC、ShadowTLS、WireGuard 等）。此外，sing-box 原生支持通过出站对象中的 `detour` 字段轻松实现「链式代理（前置中转 + 落地住宅/纯净出口）」，只需在落地节点中将 `detour` 指向前置节点标签，即可完成双跳转发而无需额外脚本。而 `experimental` 中的 `cache_file` 则负责将远程 `.srs` 规则集、用户手动选中的策略组节点以及 Fake-IP 映射表持久化落盘，避免每次重启进程后重新全量下载规则集或重置所选出口。

## 三、生产级可复用 sing-box JSON 完整配置骨架

下面提供一份遵循现代 sing-box 路由动作规范的完整 JSON 配置骨架，涵盖缓存持久化、国内外分流 DNS、TUN 与 Mixed 双入站、策略组以及二进制 Rule-Set 引用（实际落地时，请将 `outbounds` 中的节点占位项替换为你的真实节点配置）：

```json
{
  "log": {
    "level": "warn",
    "timestamp": true
  },
  "experimental": {
    "cache_file": {
      "enabled": true,
      "path": "cache.db",
      "store_fakeip": true
    }
  },
  "dns": {
    "servers": [
      {
        "tag": "dns_remote",
        "address": "https://1.1.1.1/dns-query",
        "detour": "proxy"
      },
      {
        "tag": "dns_local",
        "address": "https://223.5.5.5/dns-query",
        "address_resolver": "dns_resolver",
        "detour": "direct"
      },
      {
        "tag": "dns_resolver",
        "address": "223.5.5.5",
        "detour": "direct"
      }
    ],
    "rules": [
      {
        "outbound": "any",
        "server": "dns_local"
      },
      {
        "rule_set": "geosite-cn",
        "server": "dns_local"
      }
    ],
    "final": "dns_remote",
    "strategy": "ipv4_only"
  },
  "inbounds": [
    {
      "type": "mixed",
      "tag": "mixed-in",
      "listen": "127.0.0.1",
      "listen_port": 7897
    },
    {
      "type": "tun",
      "tag": "tun-in",
      "address": ["172.19.0.1/30"],
      "auto_route": true,
      "strict_route": true,
      "stack": "mixed"
    }
  ],
  "outbounds": [
    {
      "type": "selector",
      "tag": "proxy",
      "outbounds": ["auto-select", "node-example", "direct"]
    },
    {
      "type": "urltest",
      "tag": "auto-select",
      "outbounds": ["node-example"],
      "url": "https://www.gstatic.com/generate_204",
      "interval": "5m"
    },
    {
      "type": "direct",
      "tag": "direct"
    }
  ],
  "route": {
    "auto_detect_interface": true,
    "final": "proxy",
    "rules": [
      {
        "action": "sniff"
      },
      {
        "protocol": "dns",
        "action": "hijack-dns"
      },
      {
        "ip_is_private": true,
        "outbound": "direct"
      },
      {
        "rule_set": ["geosite-cn", "geoip-cn"],
        "outbound": "direct"
      }
    ],
    "rule_set": [
      {
        "tag": "geosite-cn",
        "type": "remote",
        "format": "binary",
        "url": "https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/geosite-cn.srs",
        "download_detour": "proxy",
        "update_interval": "24h"
      },
      {
        "tag": "geoip-cn",
        "type": "remote",
        "format": "binary",
        "url": "https://raw.githubusercontent.com/SagerNet/sing-geoip/rule-set/geoip-cn.srs",
        "download_detour": "proxy",
        "update_interval": "24h"
      }
    ]
  }
}
```

### 关键设计细节拆解
- **`address_resolver` 解析链条**：`dns_local` 使用了域名形式的 DoH（或若使用 `dns.alidns.com` 这类域名上游），绑定纯 IP 的 `dns_resolver` 负责先解出 DoH 服务器自身 IP，彻底避免启动瞬间因无法解析上游域名而卡死。
- **`strategy: "ipv4_only"`**：在不需要 IPv6 代理的常规宽带环境中显式限定仅返回 IPv4 记录，可有效避免操作系统尝试通过本地直连网卡走 IPv6 旁路引发的 DNS 泄漏或半开超时。
- **`download_detour` 与 `update_interval`**：远程 `.srs` 规则集托管在海外代码托管平台，指定 `download_detour: "proxy"` 可确保日常更新稳定走代理通道；同时配合 `cache_file` 落盘，即使重启后也能先从本地缓存秒级加载规则，再在后台静默更新。

## 四、二进制 Rule-Set（`.srs`）与自定义规则集编译实战

除了直接引用社区维护的 `geosite-cn.srs` 和 `geoip-cn.srs` 之外，sing-box 允许用户把自己的高频自定义域名（例如公司内网、特定 AI 平台或私有开发服务）编写为轻量 JSON 源码规则，再用官方命令行工具编译为二进制 `.srs` 文件在多端复用。

例如，新建一份名为 `custom-direct.json` 的源码规则集：

```json
{
  "version": 2,
  "rules": [
    {
      "domain_suffix": [
        "internal.company.local",
        "nas.home.arpa"
      ],
      "ip_cidr": [
        "10.10.0.0/16",
        "192.168.50.0/24"
      ]
    }
  ]
}
```

随后在终端执行内置编译命令，即可将其打包为体积极小、加载几乎零解析开销的二进制规则文件，并在主配置的 `route.rule_set` 中以 `"type": "local"` 引用：

```powershell
# 将 JSON 源码规则编译为高性能二进制 .srs 规则集
sing-box rule-set compile --output custom-direct.srs custom-direct.json

# 验证编译产物与主配置文件是否完全合法
sing-box check -c config.json
```

这种「源码维护 + 二进制分发」的模式，让个人规则集既容易用 Git 进行版本管理，又能在内存吃紧的手机与路由器上保持极佳性能。在组织个人规则集时，建议按业务职责拆分为两至三个小文件（例如「内网与直连白名单」「AI 与开发定向代理」「屏蔽与拦截列表」），而不是把成千上万条无关域名塞进单个巨型文件。这样在需要临时调整某一条业务规则时，只需重新编译对应的单个 `.srs` 文件并热重载内核，既快又不容易引入误伤。

### 现代协议出站参数要点与 Clash API 观测配置

在手动维护或核查 sing-box 的 `outbounds` 节点配置时，不同现代协议各有几项决定握手成败的核心字段，排查连接失败时应优先核对：
1. **VLESS Reality 节点**：核心在于 `tls.enabled: true`、`tls.utls.enabled: true`（并指定 `fingerprint` 如 `chrome`）以及 `tls.reality` 区块下的 `public_key` 与 `short_id`。只要公钥、短 ID 或伪装目标域名（`server_name`）存在单字符差异，握手便会直接被服务端静默拒绝或重置。
2. **Hysteria2 与 TUIC 节点**：二者均基于 UDP/QUIC 传输，对网络环境的 UDP 穿透能力敏感。配置 Hysteria2 时需确认上下行带宽声明参数格式合法，若所在公司内网或校园网存在严厉的 UDP 丢包或阻断，应提前在 `selector` 分组中准备基于 TCP/TLS 的备用节点以便随时切换。
3. **链式落地转发（`detour` 字段）**：当你需要用一条线路作为稳定前置入口、再经由另一条纯净住宅出口访问对风控极敏感的业务时，sing-box 的原生 `detour` 机制非常优雅——只需在落地出站对象中填入 `"detour": "前置节点标签"`，并将业务路由指向该落地出站，内核便会自动完成嵌套隧道封装，同时避免把前置节点的域名解析卷入死循环。
4. **启用 `experimental.clash_api` 进行可视化观测**：即使你通过命令行或 `systemd` 运行纯内核版 sing-box，也可以在 `experimental` 区块中开启 `clash_api`，将 `external_controller` 绑定到 `127.0.0.1:9090` 并配置独立 `secret` 密钥。这样就能直接用开源前端面板实时查看 sing-box 的活跃连接、规则命中标签、出站切换与内存占用，而无需每次都翻看原始文本日志。在公共网络环境中切记不要把控制端口暴露给 `0.0.0.0`，防止本地代理配置遭未授权访问。

## 五、全平台部署落地、软路由透明代理与多设备同步实践

虽然可以在任意终端中通过 `sing-box run -c config.json` 直接启动，但日常在不同硬件平台上，结合对应的原生封装应用或系统守护服务能获得更顺手的管理体验：

1. **Apple 生态（iOS / iPadOS / macOS）**：官方提供 **sing-box VT（SFI / SFM）** 原生客户端，支持通过 iCloud 直接同步本地与远程配置档案。得益于二进制 Rule-Set 的低内存优势，它在 iOS 严苛的 Network Extension 内存上限下极少发生因内存超标被系统强杀的闪退现象。在 macOS 上使用 SFM 时，同样支持开启系统级 TUN 接管，让终端、Docker 与桌面开发工具无缝走规则分流。
2. **Android 端**：官方 **sing-box for Android（SFA）** 支持直接导入本地 JSON 或远程配置 URL，并可在 `tun` 入站中结合 `exclude_package` 精细排除国内银行、支付与本地生活 App，减少后台耗电与定位偏移。
3. **Windows / Linux 桌面端**：如果不习惯纯命令行，可以使用 **GUI.for.SingBox**、**Hiddify** 等开源图形前端，既能导入通用订阅自动转换为 sing-box JSON，也能直观查看实时流量连接、延迟状态与切换策略组。在 Linux 桌面或服务器上直接运行内核时，建议将其注册为 `systemd` 守护服务并开启开机自启与异常自动拉起，配合 `WorkingDirectory` 指向具备读写权限的独立配置目录，确保 `cache.db` 与远程 `.srs` 规则集能够正常落盘更新。
4. **软路由与 Linux 旁路由网关**：在 OpenWrt 或自建 Linux 旁路由上部署 sing-box，通常面临 `tun` 与 `tproxy` 两种透明代理模式的选择。`tun` 模式配置最直观，开启 `auto_route` 与 `auto_redirect` 后内核即可自动托管大部分路由规则，适合快速上手；而 `tproxy` 模式直接基于 Linux 内核 Netfilter（nftables/iptables）完成 TCP 与 UDP 透明转发，不经过虚拟网卡二次封装，在老旧弱性能路由器硬件上往往具备更低的 CPU 占用，适合熟悉防火墙规则编写的进阶玩家。部署网关透明代理时，务必同步检查局域网主路由 DHCP 下发的默认网关与 DNS 是否一致指向旁路由，并避免与其他透明代理插件同时启用。

在多设备同步维护时，建议牢记三条核心运维经验：第一，**将「节点出站列表」与「路由/DNS 骨架」解耦**，借助图形客户端的模板合成能力或托管远程配置，当你需要更换服务商或增减节点时，无需重新编写整套 `dns` 与 `route` 逻辑；第二，**区分平台特有字段**，例如移动端独有的 `exclude_package` 或桌面端特定的 `process_name` 规则不要生搬硬套到无对应能力的软路由配置中，避免触发静态校验失败；第三，**合理控制日志级别与磁盘写入**，日常稳定运行时将 `log.level` 设为 `warn`，仅在排查某站点分流异常时临时切至 `info` 或 `debug`，定位完毕后立刻还原，避免在路由器闪存或手机存储中持续产生大量无用日志。

## 六、版本迁移避坑与常见报错速查表

sing-box 以严谨著称，任何语法错误、类型不匹配或过时字段都会直接拒绝启动。因此在每次修改配置或升级内核前，务必养成用命令行工具先校验、再格式化的习惯：

```powershell
# 1. 查看当前内核版本，确认与模板适用版本一致
sing-box version

# 2. 格式化 JSON 文件，自动检查括号闭合与缩进规范
sing-box format -c config.json -w

# 3. 静态校验全部模块依赖关系（包括 DNS、路由标签与出站引用）
sing-box check -c config.json
```

下表总结了部署与升级 sing-box 时最高频的报错信息及修复思路：

| 报错关键词 / 现象 | 常见根因 | 推荐解决动作 |
| :--- | :--- | :--- |
| **`unknown field "sniff"` 或废弃字段警告** | 复制了旧版教程模板，新版已将嗅探与拦截统一迁至 `route.rules` 的 `action` 字段 | 删除 `inbounds` 内的旧 `sniff` 字段，改在 `route.rules` 顶部添加 `{"action": "sniff"}` |
| **`outbound not found` / `server not found`** | 路由规则或 DNS 规则中引用的 `tag` 拼写与定义不一致 | 执行 `sing-box check -c config.json` 精准定位拼写错误的标签名 |
| **启动卡住或报 `rule-set download failed`** | 首次启动下载 GitHub 上的 `.srs` 规则集直连超时，且本地无缓存 | 确认 `download_detour` 指向可用代理出站，或先手工下载 `.srs` 放本地以 `local` 模式加载 |
| **开启 TUN 后局域网设备无法访问或断网** | 缺少私有 IP 直连规则，或 `auto_detect_interface` 未开启导致路由环路 | 在 `route.rules` 靠前位置确保存在 `{"ip_is_private": true, "outbound": "direct"}` |
| **规则集明明包含目标域名却未命中** | 应用直接以 IP 建连，且路由顶部未配置 `sniff` 动作还原域名 | 确保 `{"action": "sniff"}` 位于所有域名与 `rule_set` 规则之前 |
| **Windows / Linux 下 TUN 启动报权限不足** | 创建虚拟网卡与修改系统路由表需要管理员或 `CAP_NET_ADMIN` 权限 | Windows 以管理员权限或系统服务运行；Linux 通过 `setcap` 授权或使用 `systemd` 启动 |

配置上线运行后，建议结合[网络技术专区](/technology/)的 DNS 泄漏排查步骤与[实用工具](/tools/)验证内外网分流是否按预期生效，确认国内域名走本地直连解析、海外域名通过远端代理安全出站。

在实际生产与个人长期使用中，给 sing-box 留出一条清晰的升级与回滚通道同样关键。由于 sing-box 严格遵循版本演进规范，每次准备升级核心二进制文件或客户端版本前，先执行 `sing-box version` 记录当前稳定版本号，并将现有可用的 `config.json` 复制为备份文件。升级完成后不要直接覆盖系统服务或立刻断开远程 SSH 连接，而是先在独立终端中运行 `sing-box check -c config.json` 检查是否存在新的废弃字段提示或必填项变动；若配置文件较多，还可顺手运行 `sing-box format` 统一缩进格式，避免因多余逗号或嵌套层级错位引入隐蔽解析故障；确认零报错后，再通过图形面板或命令行验证关键国内站点直连、海外 AI 与开发站点代理以及 DNS 响应路径是否全部正常。养成「先备份、再校验、最后切换上线」的工程化习惯，就能在享受 sing-box 极低内存开销与现代路由能力的同时，把版本迁移带来的停服风险降到最低。
