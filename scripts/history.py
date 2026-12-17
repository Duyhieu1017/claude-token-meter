"""List local Code sessions for the two profiles linked by a successful handoff."""
import json
from pathlib import Path
import sys
from uuid import UUID


def read_indexes(root):
    indexes = {}
    for file in root.glob("*/*/local_*.json"):
        try:
            if file.is_symlink() or not file.resolve().is_relative_to(root.resolve()):
                continue
            data = json.loads(file.read_bytes())
            sid = str(UUID(data["cliSessionId"]))
            if data.get("isArchived") or data.get("sshHost") or data.get("isRemote"):
                continue
            row = (int(data.get("lastActivityAt") or 0), str(data.get("title") or "")[:180])
            entries = indexes.setdefault(file.parent, {})
            if sid not in entries or entries[sid] < row:
                entries[sid] = row
        except (OSError, ValueError, KeyError, AttributeError, TypeError):
            continue
    return indexes


def history(base, projects, current):
    a, b = [read_indexes(base / name / "claude-code-sessions") for name in ("Claude", "Claude-Second")]
    # A matching transcript ID links the two account directories. Never guess by mtime.
    pairs = [(left, right) for left in a.values() for right in b.values()
             if (current in left or current in right) and left.keys() & right.keys()]
    if len(pairs) != 1:
        return {"error": "Mở một phiên đã chuyển thành công giữa A và B để xác định cặp hồ sơ."}
    left, right = pairs[0]
    rows = []
    for path in projects.glob("*/*.jsonl"):
        sid = path.stem
        if sid not in left and sid not in right:
            continue
        if path.is_symlink() or path.parent.is_symlink() or not path.is_file():
            continue
        last, title = max(left.get(sid, (0, "")), right.get(sid, (0, "")))
        profile = "A+B" if sid in left and sid in right else "A" if sid in left else "B"
        rows.append(dict(id=sid, path=str(path), last=last, title=title, profile=profile))
    return {"rows": sorted(rows, key=lambda row: row["last"], reverse=True)}


def profiles(base):
    """Mọi hồ sơ Claude Desktop trên máy: thư mục `Claude` hoặc `Claude-…` có danh sách phiên Code."""
    found = []
    try:
        entries = sorted(base.iterdir(), key=lambda p: (p.name != "Claude", p.name))
    except OSError:
        return found
    for path in entries:
        if not (path.name == "Claude" or path.name.startswith("Claude-")):
            continue
        if path.is_symlink() or not (path / "claude-code-sessions").is_dir():
            continue
        found.append(path.name)
    return found


def latest(entries):
    return max((row[0] for row in entries.values()), default=0)


def load_labels(projects):
    """Tên hiển thị của từng tài khoản: mỗi hồ sơ tự ghi email của mình vào accounts.json."""
    try:
        data = json.loads((projects.parent / "token-meter" / "accounts.json").read_text(encoding="utf-8"))
        return {str(k): str(v) for k, v in data.items()} if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def plan_usage(base, app, org):
    """Số hạn mức app đã lưu (thẻ hạn mức của app) cho tổ chức `org`: mẫu mới nhất, % 5 giờ / tuần."""
    try:
        data = json.loads((base / app / "plan-usage-history.json").read_text(encoding="utf-8"))
        samples = [s for s in data.get("samples", []) if s.get("org") == org and isinstance(s.get("u"), dict)]
    except (OSError, ValueError, AttributeError):
        return None
    if not samples:
        return None
    last = max(samples, key=lambda s: int(s.get("t") or 0))
    usage = last["u"]
    plan = {"t": int(last.get("t") or 0)}
    if isinstance(usage.get("fh"), (int, float)):
        plan["fh"] = usage["fh"]
    if isinstance(usage.get("sd"), (int, float)):
        plan["sd"] = usage["sd"]
    return plan


def history_by_account(base, projects, current, account):
    """Danh sách phiên của mọi tài khoản trên máy, nhìn từ tài khoản `account` của phiên đang chạy.

    Mỗi hồ sơ app (`Claude`, `Claude-Second`, `Claude-3`…) đang đăng nhập một tài khoản: lấy thư mục
    `<hồ sơ>/claude-code-sessions/<tài khoản>/<tổ chức>` hoạt động gần nhất của hồ sơ đó. Riêng tài khoản
    đang chạy: thư mục của nó có phiên hiện tại (không có thì thư mục hoạt động gần nhất của nó).
    """
    names = profiles(base)
    indexes = {name: read_indexes(base / name / "claude-code-sessions") for name in names}
    mine = [
        (name, folder, entries)
        for name in names
        for folder, entries in indexes[name].items()
        if entries and folder.parent.name == account
    ]
    if not mine:
        return None
    here_name, here_dir, here = next(
        ((name, folder, entries) for name, folder, entries in mine if current in entries),
        max(mine, key=lambda item: latest(item[2])),
    )
    labels = load_labels(projects)
    sides = [(here_name, here_dir, here)]
    for name in names:
        if name == here_name:
            continue
        folders = [(folder, entries) for folder, entries in indexes[name].items() if entries]
        if folders:
            folder, entries = max(folders, key=lambda item: latest(item[1]))
            sides.append((name, folder, entries))
    accounts = [
        {
            "profile": name,
            "account": folder.parent.name,
            "org": folder.name,
            "label": labels.get(folder.parent.name, ""),
            "plan": plan_usage(base, name, folder.name),
            "here": index == 0,
        }
        for index, (name, folder, _) in enumerate(sides)
    ]
    rows = []
    for path in projects.glob("*/*.jsonl"):
        sid = path.stem
        owners = [acc["account"] for acc, (_, _, entries) in zip(accounts, sides) if sid in entries]
        if not owners:
            continue
        if path.is_symlink() or path.parent.is_symlink() or not path.is_file():
            continue
        last, title = max(entries.get(sid, (0, "")) for _, _, entries in sides)
        in_here = sid in here
        side = "both" if in_here and len(owners) > 1 else "here" if in_here else "there"
        rows.append(dict(id=sid, path=str(path), last=last, title=title, profile=side, accounts=owners))
    others = [acc for acc in accounts if not acc["here"]]
    return {
        "rows": sorted(rows, key=lambda row: row["last"], reverse=True),
        "accounts": accounts,
        "here": accounts[0],
        "there": others[0] if others else {"account": "", "label": ""},
    }


if __name__ == "__main__":
    base = Path.home() / "Library/Application Support"
    result = None
    if len(sys.argv) >= 4 and sys.argv[3]:
        result = history_by_account(base, Path(sys.argv[1]), sys.argv[2], sys.argv[3])
    if result is None:
        result = history(base, Path(sys.argv[1]), sys.argv[2])
    sys.stdout.buffer.write(json.dumps(result, ensure_ascii=False).encode("utf-8"))
