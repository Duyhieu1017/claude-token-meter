#!/usr/bin/env python3
"""Đọc tăng dần log phiên Claude Code (~/.claude/projects/**/*.jsonl) và in bảng tổng hợp token.

Cách dùng: scan.py <thư mục projects> <file cache> [số ngày giữ] [mốc đầu cửa sổ 5h ms] [mốc đầu tuần ms]

- Chỉ đọc phần mới của mỗi file kể từ lần chạy trước (offset lưu trong cache).
- Mỗi câu trả lời của model có thể ghi nhiều dòng cùng message.id ⇒ khử trùng theo id.
- Log của subagent nằm trong <phiên>/subagents/ và mang sessionId của phiên cha,
  nên được cộng vào task cha.
- In ra stdout một JSON: theo model (5 giờ / hôm nay / 7 ngày) và theo task.
"""
import json
import os
import sys
import tempfile
import time
from datetime import datetime

FIVE_HOURS_MS = 5 * 3600 * 1000

# Giá API theo 1 triệu token (input, output, cache đọc, cache ghi 1 giờ = 2× input),
# chỉ dùng làm TRỌNG SỐ để chia % gói thật cho từng model / task, không phải hoá đơn.
PRICES = {
    "opus": (4.0, 20.0, 0.20, 8.0),
    "sonnet": (2.0, 10.0, 0.10, 4.0),
    "haiku": (0.10, 0.50, 0.01, 0.20),
    "fable": (8.0, 40.0, 0.20, 16.0),
    "mythos": (8.0, 40.0, 0.20, 16.0),
}


def cost(ev):
    family = ev[2].replace("claude-", "").split("-")[0]
    p_in, p_out, p_cr, p_cw = PRICES.get(family, PRICES["opus"])
    return (ev[3] * p_in + ev[4] * p_out + ev[5] * p_cr + ev[6] * p_cw) / 1e6
EFFORT_ORDER = ["low", "medium", "high", "xhigh", "max"]
CACHE_VERSION = 3  # 3: thêm effort vào mỗi sự kiện


def parse_ts(value):
    try:
        return int(datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp() * 1000)
    except Exception:
        return None


def load_cache(path):
    try:
        with open(path, encoding="utf-8") as fh:
            data = json.load(fh)
        if data.get("version") == CACHE_VERSION:
            return data
    except Exception:
        pass
    return {"version": CACHE_VERSION, "files": {}, "events": [], "seen": {}, "titles": {}, "projects": {}}


def save_cache(path, cache):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    # Mỗi lần ghi một file tạm riêng: nhiều phiên quét cùng lúc từng dùng chung `cache.json.tmp`,
    # phiên đổi tên trước làm mất file của phiên sau (FileNotFoundError). Ghi xong mới đổi tên
    # (nguyên tử) — phiên nào ghi sau thì thắng, cache không bao giờ dở dang.
    fd, tmp = tempfile.mkstemp(prefix=".cache-", suffix=".tmp", dir=os.path.dirname(path))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(cache, fh, separators=(",", ":"))
        # Windows không cho thay file mà tiến trình khác đang mở: thử lại vài lần, vẫn kẹt thì
        # bỏ lần ghi này (lần quét sau ghi bù, cache chỉ là bản tăng dần).
        for attempt in range(5):
            try:
                os.replace(tmp, path)
                break
            except PermissionError:
                if attempt == 4:
                    os.unlink(tmp)
                    break
                time.sleep(0.2)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def scan_file(path, start, cache):
    """Đọc từ byte `start` tới dòng trọn cuối cùng; trả offset mới."""
    with open(path, "rb") as fh:
        fh.seek(start)
        data = fh.read()
    end = data.rfind(b"\n")
    if end < 0:
        return start
    chunk = data[: end + 1]
    events, seen, titles, projects = cache["events"], cache["seen"], cache["titles"], cache["projects"]
    for line in chunk.split(b"\n"):
        if not line:
            continue
        if b'"type":"assistant"' in line and b'"usage"' in line:
            try:
                d = json.loads(line)
            except Exception:
                continue
            if d.get("type") != "assistant":
                continue
            msg = d.get("message") or {}
            usage = msg.get("usage") or {}
            model = msg.get("model") or "?"
            if model.startswith("<"):
                continue  # <synthetic>: dòng do client tự tạo, không gọi API
            mid = msg.get("id") or d.get("requestId") or d.get("uuid")
            ts = parse_ts(d.get("timestamp") or "")
            if not mid or ts is None or mid in seen:
                continue
            seen[mid] = ts
            sid = d.get("sessionId") or os.path.basename(path)[:-6]
            if sid not in projects and d.get("cwd"):
                projects[sid] = os.path.basename(d["cwd"].rstrip("/")) or d["cwd"]
            events.append([
                ts,
                sid,
                model,
                int(usage.get("input_tokens") or 0),
                int(usage.get("output_tokens") or 0),
                int(usage.get("cache_read_input_tokens") or 0),
                int(usage.get("cache_creation_input_tokens") or 0),
                # perTurnEffort: mức đổi giữa phiên; không có thì mức của phiên.
                d.get("perTurnEffort") or d.get("effort") or "?",
            ])
        elif b'"custom-title"' in line or b'"ai-title"' in line:
            try:
                d = json.loads(line)
            except Exception:
                continue
            sid = d.get("sessionId")
            if d.get("type") == "custom-title" and sid and d.get("customTitle"):
                titles[sid] = d["customTitle"]
            elif d.get("type") == "ai-title" and sid and d.get("aiTitle") and sid not in titles:
                titles[sid] = d["aiTitle"]
    return start + end + 1


def empty():
    return {"in": 0, "out": 0, "cr": 0, "cw": 0, "n": 0, "c": 0.0}


def add(bucket, ev):
    bucket["in"] += ev[3]
    bucket["out"] += ev[4]
    bucket["cr"] += ev[5]
    bucket["cw"] += ev[6]
    bucket["n"] += 1
    bucket["c"] += cost(ev)


def total(b):
    return b["in"] + b["out"] + b["cr"] + b["cw"]


def load_owners(path):
    """Ghi chép "phiên X thuộc tài khoản Y từ lúc t" mà mod ghi mỗi khi người dùng gửi câu lệnh."""
    owners = {}
    try:
        with open(path, encoding="utf-8") as fh:
            for line in fh:
                try:
                    rec = json.loads(line)
                    owners.setdefault(str(rec["s"]), []).append((int(rec["t"]), str(rec["a"])))
                except (ValueError, KeyError, TypeError):
                    continue
    except OSError:
        return {}
    for marks in owners.values():
        marks.sort()
    return owners


def owner_at(marks, ts):
    """Tài khoản giữ phiên tại thời điểm ts: ghi chép gần nhất không muộn hơn ts."""
    if not marks:
        return None
    owner = None
    for t, account in marks:
        if t > ts:
            break
        owner = account
    return owner


def account_sessions(projects_dir, account):
    """Mã phiên thuộc tài khoản `account` (danh sách phiên của app), hoặc None nếu không xác định được."""
    import importlib.util
    from pathlib import Path

    try:
        spec = importlib.util.spec_from_file_location("tm_history", os.path.join(os.path.dirname(__file__), "history.py"))
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        base = Path.home() / "Library/Application Support"
        result = module.history_by_account(base, Path(projects_dir), "", account)
    except Exception:
        return None
    if not result:
        return None
    return {row["id"] for row in result["rows"] if row["profile"] in ("here", "both")}


def main():
    projects_dir, cache_path = sys.argv[1], sys.argv[2]
    days = int(sys.argv[3]) if len(sys.argv) > 3 else 7
    now_ms = int(time.time() * 1000)
    h5_arg = int(sys.argv[4]) if len(sys.argv) > 4 and sys.argv[4] != "0" else 0
    wk_arg = int(sys.argv[5]) if len(sys.argv) > 5 and sys.argv[5] != "0" else 0
    account = sys.argv[6] if len(sys.argv) > 6 else ""
    cutoff_ms = now_ms - days * 86400 * 1000
    started = time.time()

    cache = load_cache(cache_path)
    files = cache["files"]
    live = set()
    for root, _dirs, names in os.walk(projects_dir):
        for name in names:
            if not name.endswith(".jsonl"):
                continue
            path = os.path.join(root, name)
            try:
                st = os.stat(path)
            except OSError:
                continue
            if st.st_mtime * 1000 < cutoff_ms:
                continue
            live.add(path)
            prev = files.get(path)
            offset = prev["o"] if prev else 0
            if prev and st.st_size < offset:
                offset = 0  # file bị ghi lại từ đầu
            if prev and st.st_size == prev["o"]:
                continue
            files[path] = {"o": scan_file(path, offset, cache)}
    for path in list(files):
        if path not in live:
            del files[path]

    cache["events"] = [ev for ev in cache["events"] if ev[0] >= cutoff_ms]
    cache["seen"] = {k: v for k, v in cache["seen"].items() if v >= cutoff_ms}
    alive = {ev[1] for ev in cache["events"]}
    cache["titles"] = {k: v for k, v in cache["titles"].items() if k in alive}
    cache["projects"] = {k: v for k, v in cache["projects"].items() if k in alive}
    save_cache(cache_path, cache)

    # Mốc đầu cửa sổ thật (resetsAt - độ dài) nếu mod truyền vào, không thì cửa sổ trượt.
    h5_from = h5_arg or now_ms - FIVE_HOURS_MS
    wk_from = max(wk_arg or cutoff_ms, cutoff_ms)
    today = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)
    today_from = int(today.timestamp() * 1000)

    # Hai tài khoản trên một máy: chỉ tính các phiên nằm trong danh sách phiên của tài khoản đang xem
    # (log phiên không ghi tài khoản của từng câu trả lời). Phiên mở ở cả hai tài khoản tính cho cả hai.
    allowed = account_sessions(projects_dir, account) if account else None
    owners = load_owners(os.path.join(os.path.dirname(cache_path), "owners.jsonl")) if account else {}

    models, tasks, efforts, combos = {}, {}, {}, {}
    for ev in cache["events"]:
        if allowed is not None and ev[1] not in allowed:
            continue
        # Phiên dùng chung hai tài khoản: câu trả lời thuộc tài khoản đã gửi câu lệnh gần nhất trước nó.
        # Chưa có ghi chép (phần cũ) thì tính cho cả hai như trước.
        owner = owner_at(owners.get(ev[1]), ev[0])
        if owner and owner != account:
            continue
        m = models.setdefault(ev[2], {"model": ev[2], "h5": empty(), "today": empty(), "d7": empty(), "wk": empty()})
        add(m["d7"], ev)
        t = tasks.setdefault(ev[1], {
            "id": ev[1],
            "title": cache["titles"].get(ev[1]) or "",
            "project": cache["projects"].get(ev[1]) or "",
            "first": ev[0],
            "last": ev[0],
            "d7": empty(),
            "h5": empty(),
            "wk": empty(),
            "models": {},
            "efforts": {},
            "combos": {},
        })
        t["first"] = min(t["first"], ev[0])
        t["last"] = max(t["last"], ev[0])
        add(t["d7"], ev)
        add(t["models"].setdefault(ev[2], empty()), ev)
        eff = ev[7] if len(ev) > 7 else "?"
        add(t["efforts"].setdefault(eff, empty()), ev)
        # Tổ hợp model · effort: biết model nào chạy ở mức nào ăn bao nhiêu.
        add(t["combos"].setdefault(ev[2] + "|" + eff, empty()), ev)
        cb = combos.setdefault(ev[2] + "|" + eff, {
            "model": ev[2], "effort": eff, "h5": empty(), "today": empty(), "d7": empty(), "wk": empty(),
        })
        add(cb["d7"], ev)
        if ev[0] >= wk_from:
            add(cb["wk"], ev)
        if ev[0] >= today_from:
            add(cb["today"], ev)
        if ev[0] >= h5_from:
            add(cb["h5"], ev)
        er = efforts.setdefault(eff, {"effort": eff, "h5": empty(), "today": empty(), "d7": empty(), "wk": empty()})
        add(er["d7"], ev)
        if ev[0] >= wk_from:
            add(er["wk"], ev)
        if ev[0] >= today_from:
            add(er["today"], ev)
        if ev[0] >= h5_from:
            add(er["h5"], ev)
        if ev[0] >= wk_from:
            add(m["wk"], ev)
            add(t["wk"], ev)
        if ev[0] >= today_from:
            add(m["today"], ev)
        if ev[0] >= h5_from:
            add(m["h5"], ev)
            add(t["h5"], ev)

    task_list = sorted(tasks.values(), key=lambda t: t["last"], reverse=True)
    for t in task_list:
        t["models"] = sorted(
            ({"model": k, **v} for k, v in t["models"].items()), key=lambda r: total(r), reverse=True
        )
        t["efforts"] = sorted(
            ({"effort": k, **v} for k, v in t["efforts"].items()), key=lambda r: r["c"], reverse=True
        )
        t["combos"] = sorted(
            ({"model": k.split("|")[0], "effort": k.split("|")[1], **v} for k, v in t["combos"].items()),
            key=lambda r: r["c"],
            reverse=True,
        )
    out = {
        "generatedAt": now_ms,
        "days": days,
        "scanMs": int((time.time() - started) * 1000),
        "h5From": h5_from,
        "wkFrom": wk_from,
        "taskCount": len(task_list),
        "models": sorted(models.values(), key=lambda m: total(m["d7"]), reverse=True),
        "efforts": [efforts[k] for k in EFFORT_ORDER if k in efforts]
        + [v for k, v in efforts.items() if k not in EFFORT_ORDER],
        "combos": sorted(combos.values(), key=lambda r: (r["wk"]["c"], r["d7"]["c"]), reverse=True),
        "tasks": task_list[:40],
    }
    # Ghi bytes UTF-8 thẳng ra stdout: trên Windows stdout mặc định là cp1252, tên task tiếng Việt
    # sẽ ném UnicodeEncodeError. `-I` bỏ qua PYTHONUTF8 nên phải tự mã hoá ở đây.
    sys.stdout.buffer.write(json.dumps(out, separators=(",", ":"), ensure_ascii=False).encode("utf-8"))
    sys.stdout.flush()


if __name__ == "__main__":
    main()
