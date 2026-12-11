# Oracle 免费 ARM 实例创建指南（scene-forge 迁移用）

> 这份文档是给**你本人**在浏览器里操作的。我无法登录 Oracle 控制台替你创建实例
> （注册要你的个人信息 + 信用卡做身份验证，而且我手头没有能操作控制台的浏览器工具）。
> 你按下面走，卡在哪一步把报错贴给我即可。

## 你的 SSH 公钥（创建实例时选「Paste public key」粘贴这一整条）

```
ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMwThB52TuGBgH3GnyEe+YDpOsvLS2mc/DjAiELMjxyI vps
```

本机对应的私钥：`C:\Users\Lin\.ssh\id_ed25519`（部署时我从这里读，不用你导出）。

---

## 阶段一：注册 / 登录（你本人）

1. 打开 https://www.oracle.com/cloud/free/ → **Start for free**。
2. 邮箱注册，填真实个人信息，**绑定信用卡**：仅做身份验证，免费层级不扣费；
   会有一笔约 $1 的预授权，随后自动取消。
3. 选 **Home Region**。推荐 `日本东部 (Tokyo)` / `新加坡` / `韩国中部` —— 免费 ARM
   在这几个区通常有容量。**Home Region 创建后不可更改**，选好再继续。

## 阶段二：创建实例

1. 控制台左上角 ☰ → **Compute** → **Instances** → **Create Instance**。
2. 名称填 `scene-forge`。
3. **Image（镜像）**：选 `Ubuntu 22.04`（Canonical，aarch64 版会自动匹配 ARM）。
   部署脚本是按 Ubuntu 写的，**请务必选 Ubuntu 22.04**，别用默认的 Oracle Linux。
4. **Shape（规格）**：点 **Change Shape** →
   - Shape family: `VM.Standard.A1.Flex`
   - OCPU = `4`，内存 = `24 GB`（正好吃满免费额度，Blender 渲染最稳）
   - 见下方「容量不足怎么办」再决定要不要降规格。
5. **SSH 密钥**：选 **Paste public key**，把上面那条 `ssh-ed25519 ...` 整条粘进去。
6. **网络**：默认 VCN/子网即可。创建完成后在实例详情页记下
   **Public IPv4 address**。
7. 点 **Create**，等状态变成 `Running`。

## 阶段三：放行端口

实例详情页 → **Subnet** → 默认子网 → **Security List** → **Ingress Rules** →
**Add Ingress Rule**。加两条（部署脚本会装 nginx 把 80 反代到 8787，两条都放行）：

| 字段 | 规则 1 | 规则 2 |
|---|---|---|
| Source CIDR | `0.0.0.0/0` | `0.0.0.0/0` |
| IP Protocol | TCP | TCP |
| Destination Port Range | `22` | `80` |

- `22`：SSH（其实 Oracle 默认安全组已放行，确认一下即可，别把自己锁在外面）。
- `80`：nginx 回源端口（Cloudflare 橙云 A 记录默认回源 80）。
- `8787`：验收时可以只在本机 `curl 127.0.0.1:8787` 测，**不必**对公网开放；
  我连上 SSH 后在实例内部测，不用开这条。

HTTPS 由 Cloudflare 边缘终止，源站只需 80，不用在实例上装证书。

## 阶段四：把信息给我

创建好后告诉我：**公网 IP + SSH 用户（ubuntu）+ 端口（22）**。
我立刻连上去跑 `deploy/deploy-arm.sh`，完成 `/api/health` 和生成冒烟验收，然后切 DNS。

---

## 容量不足（Out of capacity）怎么办

免费 ARM 经常被抢光，常见解法（按推荐顺序）：

1. **降规格创建**：先按 OCPU=1、内存=8GB 创建成功（免费额度内），之后在控制台
   **Change Shape** 改回 4 OCPU / 24GB。A1 Flex 的约束是：1 OCPU 必须配 1–64GB
   内存且内存/OCPU ≤ 8，所以 `1 OCPU + 8GB` 是最小可行组合。
2. **换区域**：东京 / 新加坡 / 首尔 / 凤凰城 / 阿什本轮流试（Home Region 不变，
   但可以在其它区创建实例；注意跨区流量与后续管理）。
3. **定时重试**：控制台反复点创建，或凌晨时段成功率更高；也可用 OCI CLI 循环重试。

---

## 公网访问与 DNS（实例跑起来之后我做，先记在这里）

现状（2026-12-11 实测 CF API）：`scene.shuzhan.one` 是**橙云代理的 CNAME**
→ `3f1b99ba-0c70-4bee-9407-9284a23d8e69.cfargotunnel.com`，本机隧道关掉就 502。
目标：改成**橙云 A 记录 → Oracle 公网 IP**，仍由 Cloudflare 终止 TLS，彻底消除关机即 502。

DNS 切换我用 `deploy/cutover-dns.py <公网IP>` 一条命令完成（读本机
`site-ops/config/credentials.json` 的 CF token，已实测有效；会 PATCH 现有记录并回读验证）。
回滚：`python deploy/cutover-dns.py --rollback 3f1b99ba-0c70-4bee-9407-9284a23d8e69.cfargotunnel.com`。

两种方案，验收通过后二选一：

- **方案 A（推荐，复用现有 Cloudflare，免费 TLS）**：
  把 `scene.shuzhan.one` 改成 **A 记录 → Oracle 公网 IP，橙云代理（proxied）**，
  Cloudflare 自动签发证书。橙云 A 记录默认回源 80 端口。
  **部署脚本已经自动装好 nginx 把 80 反代到 8787**，你只需在安全组放行 80
  （见阶段三）。HTTPS 由 Cloudflare 边缘终止，回源走 HTTP，实例上不用装证书。

- **方案 B（不用 Cloudflare 代理）**：
  灰云 A 记录 → Oracle 公网 IP，实例上装 certbot 签 Let's Encrypt 证书 + nginx 反代 443。
  多一步证书维护，但完全自主。

我会在本地验收（`/api/health` + 冒烟生成）通过后再动 DNS，先保证实例本身没问题。
