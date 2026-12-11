#!/usr/bin/env python3
"""把 scene.shuzhan.one 从 Cloudflare 隧道 CNAME 切到 Oracle 实例的 A 记录（橙云代理）。

用法：
    python deploy/cutover-dns.py <公网IP>

前置：本机 site-ops/config/credentials.json 里要有 cloudflare.token / cloudflare.zoneId。
动作：
    1. 查现有 scene.shuzhan.one 记录；
    2. 有记录就 PATCH 成 A → IP（proxied=true），没有就 POST 新建；
    3. 再 GET 一次验证。
注意：脚本从不打印 token；DNS 生效后立即用 curl 验证 https://scene.shuzhan.one/api/health。
回滚：python deploy/cutover-dns.py --rollback 3f1b99ba-...cfargotunnel.com
"""

import json
import os
import sys
import urllib.request
import urllib.error
from pathlib import Path

API = "https://api.cloudflare.com/client/v4"
HOST = "scene.shuzhan.one"
# 从工程内定位凭据文件，不依赖 cwd
HERE = Path(__file__).resolve().parent
CRED = HERE.parent.parent / "site-ops" / "config" / "credentials.json"


def load_creds():
    with CRED.open(encoding="utf-8") as f:
        cf = json.load(f).get("cloudflare", {})
    token, zone = cf.get("token", "").strip(), cf.get("zoneId", "").strip()
    if not token or not zone:
        sys.exit(f"凭据不全：{CRED} 需要 cloudflare.token 和 cloudflare.zoneId")
    return token, zone


def api(method, path, token, payload=None):
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(
        API + path, data=data, method=method,
        headers={"Authorization": f"Bearer {token}",
                 "Content-Type": "application/json",
                 "User-Agent": "scene-forge-cutover/1.0"},
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            return json.loads(res.read().decode())
    except urllib.error.HTTPError as e:
        body = e.read().decode(errors="replace")[:300]
        sys.exit(f"Cloudflare {method} {path} 失败 HTTP {e.code}: {body}")


def main():
    args = sys.argv[1:]
    if not args:
        sys.exit(__doc__)
    rollback = args[0] == "--rollback"
    target = args[1] if rollback else args[0]
    if not rollback:
        import ipaddress
        try:
            ipaddress.ip_address(target)  # 确保是合法 IP，不是域名
        except ValueError:
            sys.exit(f"'{target}' 不是合法 IPv4/IPv6 地址")

    token, zone = load_creds()
    path = f"/zones/{zone}/dns_records?name={HOST}&per_page=10"
    existing = api("GET", path, token)
    records = [r for r in (existing.get("result") or []) if r.get("name") == HOST]

    if rollback:
        rec_type, content, proxied = "CNAME", target, False
        verb = f"回滚 {HOST} → 隧道 {target}（灰云 CNAME）"
    else:
        rec_type, content, proxied = "A", target, True
        verb = f"切换 {HOST} → {target}（A 记录，橙云代理）"

    if records:
        rid = records[0]["id"]
        old = f"{records[0]['type']} → {records[0]['content']} proxied={records[0]['proxied']}"
        api("PATCH", f"/zones/{zone}/dns_records/{rid}", token,
            {"type": rec_type, "name": HOST, "content": content, "proxied": proxied})
        print(f"已 PATCH 既有记录（原 {old}）")
    else:
        api("POST", f"/zones/{zone}/dns_records", token,
            {"type": rec_type, "name": HOST, "content": content,
             "proxied": proxied, "ttl": 1})
        print(f"已新增 {rec_type} 记录")

    check = api("GET", path, token)
    for r in check.get("result") or []:
        if r.get("name") == HOST:
            print(f"验证：{r['type']} {r['name']} → {r['content']} proxied={r['proxied']}")
    print(f"✅ {verb} 完成。接着验证：curl -fsS https://{HOST}/api/health")


if __name__ == "__main__":
    main()
