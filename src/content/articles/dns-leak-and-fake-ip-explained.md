---
title: "DNS 泄漏与 Fake-IP 原理详解：从分流解析机制到全平台排查修复"
description: "系统解析代理环境下的 DNS 泄漏成因、Redir-Host 与 Fake-IP 两种工作模式的底层数据包流转差异，并提供 Mihomo/sing-box 防泄漏配置模板、命令行验证流程与全平台冲突修复清单。"
category: "technology"
categoryLabel: "网络技术"
primaryKeyword: "DNS泄漏排查"
publishDate: "2026-12-19"
updatedDate: "2026-12-19"
verifiedDate: "2026-12-19"
sourceNote: "基于 RFC DNS 规范、Mihomo 与 sing-box DNS 分流实现原理及日常排错实务整理"
featured: false
relatedBrands: ["kuaili"]
faq:
  - q: "什么是 DNS 泄漏？它对日常使用有什么实际影响？"
    a: "DNS 泄漏是指本应通过代理链路访问的海外域名，其域名解析请求却直接发给了本地运营商或境内公共 DNS。这不仅会暴露你的访问域名记录，还会因返回错误或被污染的 IP、以及跨区错位的 CDN 节点，导致网页打不开、流媒体解锁失败或 AI 平台触发风控。"
  - q: "Fake-IP 模式下 ping 域名显示 198.18.x.x 是中病毒了吗？"
    a: "不是。198.18.0.0/15 是 RFC 2544 保留的基准测试专用网段，不会与公网或常规局域网地址冲突。Mihomo 和 sing-box 在 Fake-IP 模式下会向操作系统临时返回一个该网段的虚拟 IP，等应用真正发起连接时再取出原始域名交由代理出口在远端解析。"
  - q: "开启了代理但浏览器依然触发 DNS 泄漏，最常见的原因是什么？"
    a: "最常见的原因是浏览器独立开启了「安全 DNS（DoH）」且指向了运营商或国内加密 DNS，直接通过 HTTPS 绕过了客户端的系统代理或 TUN 53 端口劫持；其次是宽带开启了 IPv6 而代理配置未接管或未拦截 IPv6 DNS 请求。"
  - q: "为什么开启 Fake-IP 后，部分局域网设备打不开或 Windows 网络图标出现小地球？"
    a: "因为系统联网连通性探测域名（如 msftconnecttest.com）以及局域网本地域名（如 *.lan、*.local）也被分配了虚拟 IP，导致系统误判无法联网或无法直连内网。只需将这些域名加入 fake-ip-filter 白名单即可彻底恢复。"
  - q: "配置分流 DNS 时，为什么必须单独设置 default-nameserver 和 proxy-server-nameserver？"
    a: "default-nameserver 必须使用纯 IP 格式的 DNS，用于解析 DoH 上游服务器自身的域名；proxy-server-nameserver 则专门负责解析订阅中各个代理节点服务器的域名。拆分开后可以避免「解析代理服务器域名却要先连上代理」的启动死循环。"
---

**核心结论：** 在代理网络环境中，**「业务数据走了代理隧道，但域名解析（DNS）却走了本地直连」** 是引发海外网站间歇性打不开、CDN 加载异常、流媒体地区识别失效以及 AI 工具频繁触发风控的最隐蔽根因。彻底根治 DNS 泄漏的核心只有两条工程原则：**一是在代理内核中构建「国内直连加密解析 + 海外 Fake-IP 远端解析 + 必要域名白名单」的分流 DNS 架构；二是管住浏览器独立 DoH、系统私人 DNS 以及未受控的 IPv6 旁路解析通道**。

如果你希望搭配协议完整、原生支持现代分流规则与多端客户端的服务进行验证部署，可先查阅[排行榜总览](/ranking/)或了解支持多端标准配置的[快狸](/brands/kuaili/)页面，再对照本文完成本地 DNS 架构自检。

## 一、代理环境下为什么容易发生 DNS 泄漏？

在每一次网页浏览或应用联网之前，操作系统都必须先完成「域名到 IP 地址」的翻译工作（DNS 查询），随后才能建立 TCP 或 UDP 数据连接。如果代理客户端仅接管了第二阶段的 IP 数据流，而放任第一阶段的 DNS 查询继续通过本机物理网卡发往运营商默认 DNS，就会直接引发三类连锁故障：

1. **本地解析污染与连接重置**：海外域名经由传统明文 UDP 53 端口向本地上游查询时，极易返回错误或不可达的 IP 地址。此时即便客户端后续把数据包塞进代理隧道，目标 IP 本身已经是错的，最终只会表现为页面超时或 TLS 握手被重置。
2. **CDN 调度错位（EDNS Client Subnet 偏差）**：大型跨国服务与内容分发网络（CDN）会根据发起 DNS 查询的服务器所在地，返回离该地区最近的边缘节点 IP。如果身处国内的本地 DNS 为你解析出了面向东亚或本地优化的边缘 IP，而你的代理出口却在美国或欧洲，流量就会绕远路跨洲回源，甚至直接被目标边缘节点拒绝服务。
3. **出口地理特征割裂触发风控**：许多对账号环境一致性要求极高的海外平台（例如 AI 对话服务、跨境支付、流媒体版权校验）会同时比对你的 HTTP 出口 IP 与 DNS 解析出口归属。一旦出现「业务出口在海外，DNS 出口却在境内运营商」的割裂状态，极易被风控模型判定为异常代理环境。

## 二、Redir-Host 与 Fake-IP：两种核心工作模式的底层差异

在 Mihomo、sing-box 以及 OpenWrt 软路由透明代理配置中，最核心的架构选择就是 **Redir-Host（真实 IP 模式）** 与 **Fake-IP（虚拟 IP 模式）**。理解它们的数据包流转机制，就能明白为何现代客户端普遍默认推荐 Fake-IP：

| 对比维度 | Redir-Host（真实 IP 模式） | Fake-IP（虚拟 IP 模式） |
| :--- | :--- | :--- |
| **底层工作流程** | 应用查询域名 -> 内核先向真实 DNS 查出目标 IP 并返回 -> 应用用真实 IP 建连 -> 内核根据域名映射或 IP 规则分流 | 应用查询域名 -> 内核不发真实查询，立刻分配 `198.18.x.x` 虚拟 IP 并记下映射表 -> 应用向虚拟 IP 建连 -> 内核取出原始域名送往代理出口远端解析 |
| **DNS 泄漏风险** | 较高，一旦分流策略配置疏漏或命中 `GEOIP` 规则，极易把海外域名发往本地上游 | 极低，海外域名压根不在本地触发真实 DNS 解析，从机制上杜绝本地污染 |
| **建连响应逻辑** | 必须先等待本地真实 DNS 往返完成后，才开始建立业务连接 | 省去本地等待海外域名解析的往返环节，应用层发起连接更果断 |
| **兼容性与副作用** | 对局域网工具、传统 `ping`/`nslookup` 排错与游戏联机最直观 | 若未维护 `fake-ip-filter`，可能影响局域网设备访问、STUN 穿透或系统联网状态探测 |

需要特别澄清一个常见误解：在 Fake-IP 模式下，你在终端里执行 `ping` 或查看连接目标时看到 `198.18.0.x` 地址，完全属于正常现象。`198.18.0.0/15` 是互联网标准 RFC 2544 保留用于网络设备基准测试的专用私有网段，不会与任何公网服务器或常规家庭局域网（`192.168.x.x`、`10.x.x.x`）发生冲突。客户端用它充当「域名占位符」，从而把真正的域名解析动作安全推迟到海外代理节点出口执行。

同时，理解 Fake-IP 映射表的生命周期也有助于避免一个极易被忽视的重启坑点：由于 `198.18.x.x` 虚拟地址与真实域名的对应关系保存在代理内核内存中，如果你没有开启持久化缓存（例如 Mihomo 的 `profile.store-fake-ip: true` 或 sing-box 的 `experimental.cache_file.store_fakeip: true`），每次重启客户端后内存映射表都会被清空。此时浏览器或后台应用缓存里依然记着重启前拿到的旧 `198.18.x.x` 地址，继续向该虚拟 IP 发包时，新启动的内核已经查不到对应的原始域名，就会出现「刚重启客户端的前几分钟部分网页打不开，刷新多次才恢复」的现象。开启 Fake-IP 持久化存储即可彻底消除这种重启断层。

## 三、现代加密 DNS 协议选型与四步泄漏排查法

在动手排查与配置前，先明确一个核心原则：**尽量不要在代理配置中使用明文 UDP 53 作为日常解析上游**（仅将其用于 `default-nameserver` / `dns_bootstrap` 解析 DoH 域名自身）。现代代理内核普遍支持加密 DNS 传输协议，其中最常用的有三种：
- **DoH（DNS over HTTPS）**：将 DNS 查询封装在标准 443 端口的 HTTPS 流量中，穿透公司内网与校园网防火墙的能力最强，与普通网页流量特征一致，是国内直连解析（如阿里 DNS、腾讯 DNSPod）与海外代理出口解析（如 Cloudflare、Google）最通用的首选。
- **DoT（DNS over TLS）**：运行在独立 853 端口，协议开销略小于 DoH，但在部分仅放行 80/443 端口的严苛企业网络下可能遭到端口阻断。
- **DoQ / DoH3（基于 QUIC/HTTP3）**：在弱网丢包环境下握手机制更先进，但同样依赖 UDP 传输，如果当前宽带或校园网存在 UDP 限流，应优先回退到基于 TCP 的标准 DoH。

怀疑本地环境存在 DNS 泄漏时，不需要盲目乱改系统网卡参数，按以下四个步骤即可在几分钟内精确定位泄漏源头：

### 1. 观察客户端 Connections 面板中的目标形态
打开 Mihomo（Clash Verge Rev / CMFA）或 sing-box 前端的 **连接（Connections）** 实时监控面板，清空记录后在浏览器访问几个海外网站。如果连接列表中显示的目标是完整的 **域名**（例如 `example.com:443`），说明代理内核成功拿到了域名并按域名规则分流；如果本该走域名的网页请求几乎全部显示为 **纯 IP 地址**，则说明浏览器或系统在进入代理之前就已经自行完成了本地 DNS 解析，存在高度泄漏风险。

### 2. 核查浏览器独立安全 DNS（DoH）、WebRTC 与扩展冲突
现代浏览器（Chrome、Edge、Firefox）内置了「安全 DNS（DNS over HTTPS）」功能。如果该开关被设为「使用自定义国内 DoH」或由系统自动启用了运营商 DoH，浏览器的域名解析会直接封装在 443 端口的 HTTPS 流量中发往国内解析器，完全绕过客户端 TUN 模式对 UDP/TCP 53 端口的劫持。在代理常驻环境下，建议进入浏览器 `设置 -> 隐私和安全 -> 安全 -> 使用安全 DNS` 将其关闭，把加密解析权统一收口给代理客户端内核；同时检查是否启用了其他代理类浏览器扩展，避免多重接管冲突。

此外，在排查海外平台账号风控与隐私暴露时，除了 DNS 之外还应顺带核查浏览器的 **WebRTC** 行为。WebRTC 原本用于网页端音视频实时通话，但在默认策略下可能通过 STUN 探测直接向网页脚本暴露本机真实局域网或公网出口 IP，即便你的 DNS 已经彻底防泄漏，仍可能因为 WebRTC 旁路暴露真实网络位置。对隐私一致性要求高的场景，建议在浏览器隐私设置中限制 WebRTC 仅使用代理路由或非默认接口策略，并搭配无痕窗口隔离历史 Cookie。

### 3. 排查 IPv6 旁路解析通道（AAAA 记录泄漏）
如今绝大多数家庭宽带与手机 5G 网络均已默认下发公网 IPv6 地址。在双栈操作系统中，应用发起联网请求时往往会同时查询域名的 IPv4（A 记录）与 IPv6（AAAA 记录），并且遵循「Happy Eyeballs」优先策略——只要本地物理网卡先拿到了 IPv6 响应，连接就会直接绕开仅支持 IPv4 的代理隧道。如果你的代理节点或客户端配置仅接管了 IPv4 流量，却放任操作系统继续通过物理网卡向运营商 IPv6 DNS 发送 AAAA 查询，就会形成极其隐蔽的「IPv4 走代理、IPv6 走本地直连」旁路泄漏。在日常不需要 IPv6 代理的场景下，务必在代理内核中显式关闭 IPv6 DNS（如 Mihomo 的 `ipv6: false` 或 sing-box 的 `strategy: "ipv4_only"`），并确认 TUN 配置没有漏掉 IPv6 路由拦截，从源头切断双栈旁路。

### 4. 使用命令行验证解析路径是否符合预期
在 Windows PowerShell 或 macOS/Linux 终端中，可以用三条诊断命令直接验证当前系统的实际 DNS 响应来源与 Fake-IP 接管状态：

```powershell
# 1. 查看当前系统所有活跃网卡配置的真实 DNS 服务器地址（排查是否混入异常 IPv6 DNS）
Get-DnsClientServerAddress | Where-Object { $_.ServerAddresses.Count -gt 0 }

# 2. 解析一个海外测试域名，在 Fake-IP + TUN 正常接管时应返回 198.18.x.x 虚拟网段
Resolve-DnsName -Name "www.google.com" -Type A

# 3. 解析一个国内常用域名（已加入直连或国内分流策略），验证是否返回正常国内 IP
Resolve-DnsName -Name "www.baidu.com" -Type A
```

如果在开启 TUN 与 Fake-IP 后，第 2 步返回的不是 `198.18.x.x` 而是一个被污染的奇怪公网 IP，说明系统 53 端口流量并未被客户端成功劫持，需立刻检查 TUN 服务模式是否生效以及本机是否存在其他 DNS 监听程序抢占端口。

## 四、防泄漏分流 DNS 配置实战：Mihomo 与 sing-box 双模板

要同时实现「海外域名不泄漏、国内网站 CDN 精准就近调度、局域网与系统探测不报错」，关键在于清晰划分三类解析上游：**引导解析器（纯 IP，解析 DoH 域名自身）**、**国内直连解析器（解析代理节点域名与国内域名）** 以及 **海外加密解析器（经代理出站解析海外域名）**。

### 1. Mihomo（Clash.Meta）防泄漏 YAML 模板

```yaml
dns:
  enable: true
  listen: 127.0.0.1:1053
  ipv6: false
  enhanced-mode: fake-ip
  fake-ip-range: 198.18.0.1/16
  respect-rules: true
  use-hosts: true
  # 纯 IP 引导上游，仅用于解析下方 DoH 服务器自身域名
  default-nameserver:
    - 223.5.5.5
    - 119.29.29.29
  # 专用于解析订阅中各代理节点服务器自身的域名，防止启动死循环
  proxy-server-nameserver:
    - https://dns.alidns.com/dns-query
    - https://doh.pub/dns-query
  # 默认解析上游（用于直连与基础查询）
  nameserver:
    - https://dns.alidns.com/dns-query
    - https://doh.pub/dns-query
  # 按域名集精准分派解析上游，配合 respect-rules 走对应出站
  nameserver-policy:
    "geosite:cn,private":
      - https://dns.alidns.com/dns-query
      - https://doh.pub/dns-query
    "geosite:geolocation-!cn":
      - https://1.1.1.1/dns-query
      - https://dns.google/dns-query
  # 必须跳过 Fake-IP 的局域网、时间同步、STUN 与系统连通性探测域名
  fake-ip-filter:
    - "*.lan"
    - "*.local"
    - "localhost.ptlogin2.qq.com"
    - "time.*.com"
    - "ntp.*.com"
    - "+.stun.*.*"
    - "+.msftconnecttest.com"
    - "+.msftncsi.com"
    - "+.connectivitycheck.gstatic.com"
```

### 2. sing-box 分流防泄漏 JSON 片段

在 sing-box 中，DNS 上游与路由规则完全解耦，通过 `detour` 字段显式声明每条 DNS 查询走直连还是代理出站，逻辑同样非常清晰：

```json
{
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
        "address_resolver": "dns_bootstrap",
        "detour": "direct"
      },
      {
        "tag": "dns_bootstrap",
        "address": "223.5.5.5",
        "detour": "direct"
      }
    ],
    "rules": [
      { "outbound": "any", "server": "dns_local" },
      { "rule_set": "geosite-cn", "server": "dns_local" }
    ],
    "final": "dns_remote",
    "strategy": "ipv4_only"
  }
}
```

这两份配置共同规避了新手最容易踩的「鸡生蛋死循环」——既不让国内 DoH 服务器依赖海外代理，也不让海外解析请求暴露给本地宽带运营商。

## 五、全平台系统级 DNS 接管冲突检查清单

即使代理内核配置完美，操作系统自身的网络高级特性也可能在暗中绕过代理接管。建议逐一核对你的常用设备：

1. **Windows 桌面端**：在网络适配器属性中不要手动写死不可直连的海外公共 IP（如直接填 `8.8.8.8` 导致本地解析超时），保持自动获取或指向本地路由器即可；同时进入系统「网络和 Internet -> 属性 -> DNS 服务器分配」，关闭系统级强制「通过 HTTPS 进行 DNS（DoH）」，避免与 Mihomo/sing-box 的 TUN `dns-hijack` 发生争抢。
2. **macOS 与 iOS 端**：如果开启了苹果的「iCloud 私有中继（Private Relay）」或安装了企业级加密 DNS 描述文件，Safari 浏览器的解析路径会被系统强制接管，容易出现「Chrome 正常分流、Safari 却泄漏或打不开」的分裂现象。日常使用代理客户端时，建议关闭私有中继或移除冲突的外部 DNS 描述文件。
3. **Android 端**：安卓系统的 **「私人 DNS（Private DNS）」** 位于协议栈极高优先级。如果在系统设置里手动填写了第三方国内 DoT 主机名，大量海外请求会直接走系统私人 DNS 解析并绕过客户端内置模块。使用 CMFA 或 sing-box for Android 时，务必将系统私人 DNS 设为 **「关闭」** 或 **「自动」**。
4. **软路由与局域网环境**：使用 OpenWrt 旁路由实现全屋透明代理时，最容易出现「半程泄漏」——主路由 DHCP 下发的默认网关指向了旁路由，但下发的 DNS 却依然指向主路由或光猫。务必检查局域网终端获取到的网关与 DNS 是否统一指向透明代理网关，并确保光猫侧未偷偷下发未受控的 IPv6 DNS 广播（RA/RDNSS）。

### 特殊办公与开发场景的 DNS 精细排错

除了常规家庭与移动上网外，开发者与企业办公用户还经常遇到三类与 DNS 强相关的隐蔽问题，需要针对性微调配置而非简单关闭代理：
1. **企业内网私有域名分裂解析（Split-DNS）**：公司内网往往部署了仅在内网可见的私有域名（如 `*.corp.internal` 或内部 GitLab、Jira 域名），公网 DoH（无论是阿里 DNS 还是 Cloudflare）根本无法解析这些内网记录。正确解法是在 Mihomo 的 `nameserver-policy` 中将公司私有后缀显式指向公司 DHCP 分配的内网 DNS IP，同时把该后缀加入 `fake-ip-filter` 与 `DIRECT` 直连规则，实现「内网域名走内网 DNS 直连、公网域名按常规国内外分流」的精准共存。
2. **本地开发 `hosts` 覆盖失效**：前端或后端开发者常在系统 `/etc/hosts` 中将测试域名绑定到 `127.0.0.1` 或测试机内网 IP。在开启 Fake-IP 模式时，如果代理内核未启用 `use-hosts: true`（或未把该测试域名放入 `fake-ip-filter`），请求可能会直接被内核分配虚拟 IP 而无视系统 `hosts` 文件。开启 `use-hosts` 并将本地域名后缀（如 `*.test`、`*.localhost`）加入白名单，即可保证本地联调完全不受干扰。
3. **局域网设备发现与 mDNS / Bonjour**：AirDrop、局域网无线投屏、智能音箱与 NAS 自动发现依赖组播 DNS（`.local` 域与 UDP 5353 端口）。确保 `*.local` 始终位于 `fake-ip-filter` 中且私有网段在路由规则最顶部直连，就能避免开启代理后找不到局域网共享打印机或投屏设备。

## 六、常见 DNS 与 Fake-IP 异常速查表

| 异常现象 | 典型根因 | 针对性修复方案 |
| :--- | :--- | :--- |
| **Windows 任务栏网络图标显示小地球或「无 Internet」** | 系统联网探测域名被 Fake-IP 劫持返回了 `198.18.x.x` | 将 `+.msftconnecttest.com` 与 `+.msftncsi.com` 加入 `fake-ip-filter` |
| **局域网打印机、NAS 或路由器后台打不开** | 局域网 `.local` / `.lan` 域名或私有网段未绕过代理与 Fake-IP | 将 `*.lan`、`*.local` 加入 `fake-ip-filter`，并在路由顶部放行私有 IP 段 |
| **语音通话、视频会议或 P2P 联机频繁掉线** | STUN 穿透域名返回了虚拟 IP，导致 NAT 探测失败 | 将 `+.stun.*.*` 加入 `fake-ip-filter`，必要时关闭对应应用的代理接管 |
| **流媒体或 AI 服务仍提示所在地区不受支持** | 存在浏览器 DoH 或 IPv6 DNS 旁路泄漏，或缓存了旧地区 Cookie | 关闭浏览器安全 DNS 与系统 IPv6 旁路，切无痕窗口配合目标地区固定节点复测 |
| **切换代理节点后，原网页依然卡在旧 IP 连不上** | 操作系统或浏览器缓存了旧的真实 IP 或旧 Fake-IP 映射 | 在终端执行 `ipconfig /flushdns`（Windows）刷新系统 DNS 缓存并关闭旧连接 |

掌握了「收口给内核、国内直连解析、海外远端解析、管住浏览器 DoH 与 IPv6 旁路」这套完整框架后，绝大多数隐性网络故障都能迎刃而解。最后需要提醒一点：每次你更换新的宽带运营商、重装系统、升级浏览器大版本或接入新的企业办公网络后，操作系统与浏览器都有可能将安全 DNS 或 IPv6 解析选项恢复为默认行为。建议养成周期性复检的习惯，花两分钟核对一下客户端 Connections 面板中的域名命中情况与命令行解析输出，确保整个防泄漏链路长期处于受控状态。关于各平台客户端的具体部署步骤可前往[客户端教程专区](/clients/)，更多综合断网与节点链路故障排查流程可继续查阅[网络技术专区](/technology/)，或结合[实用工具](/tools/)完成日常状态自检。
