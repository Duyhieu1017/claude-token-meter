import AppKit
import ApplicationServices

// Mỗi tài khoản là một hồ sơ Claude Desktop: thư mục `Claude` hoặc `Claude-…` trong Application Support,
// mở bằng `--user-data-dir=<thư mục đó>`. Script này mở / đưa lên / gửi phiên tới đúng hồ sơ được chọn.
//
// Cách gọi:
//   focus <hồ sơ>                       đưa cửa sổ của hồ sơ lên trước (mở nếu chưa chạy)
//   <id> <đường dẫn jsonl> here         mở phiên trong cửa sổ đang dùng
//   <id> <đường dẫn jsonl> to <hồ sơ>   mở phiên ở cửa sổ của hồ sơ (mở app nếu chưa chạy)
//   add                                 tạo hồ sơ mới Claude-<n> và mở để đăng nhập tài khoản mới
//   <id> <đường dẫn jsonl>              (cũ) gửi sang hồ sơ còn lại khi đúng hai hồ sơ đang chạy

let bundleId = "com.anthropic.claudefordesktop"
let base = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support")

func isProfileName(_ name: String) -> Bool { name == "Claude" || name.hasPrefix("Claude-") }

// Hồ sơ Claude Desktop thật: có danh sách phiên Code, hoặc đã từng được app mở (có Local Storage —
// hồ sơ vừa thêm, chưa đăng nhập / chưa dùng tab Code). Bỏ qua các thư mục Claude-… khác của app.
func knownProfiles() -> [String] {
    let names = (try? FileManager.default.contentsOfDirectory(atPath: base.path)) ?? []
    return names.filter { name in
        guard isProfileName(name) else { return false }
        let dir = base.appendingPathComponent(name)
        return ["claude-code-sessions", "Local Storage"].contains { sub in
            var isDir: ObjCBool = false
            return FileManager.default.fileExists(atPath: dir.appendingPathComponent(sub).path, isDirectory: &isDir)
                && isDir.boolValue
        }
    }.sorted()
}

// Tiến trình nào đang giữ hồ sơ nào: dựa vào file khoá Local Storage của hồ sơ.
func profileOwners(_ apps: [NSRunningApplication]) throws -> [String: pid_t] {
    guard !apps.isEmpty else { return [:] }
    let command = Process()
    command.executableURL = URL(fileURLWithPath: "/usr/sbin/lsof")
    command.arguments = ["-nP", "-Fpn", "-p", apps.map { String($0.processIdentifier) }.joined(separator: ",")]
    let output = Pipe()
    command.standardOutput = output
    command.standardError = FileHandle.nullDevice
    try command.run()
    let records = String(decoding: output.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
    command.waitUntilExit()
    var owners = [String: pid_t]()
    var pid: pid_t?
    for line in records.split(separator: "\n") {
        if line.first == "p" { pid = pid_t(line.dropFirst()) }
        if let pid, line.hasPrefix("n" + base.path + "/"), line.hasSuffix("/Local Storage/leveldb/LOCK") {
            let profile = URL(fileURLWithPath: String(line.dropFirst())).deletingLastPathComponent()
                .deletingLastPathComponent().deletingLastPathComponent().lastPathComponent
            if isProfileName(profile) { owners[profile] = pid }
        }
    }
    return owners
}

func runningApps() -> [NSRunningApplication] {
    NSRunningApplication.runningApplications(withBundleIdentifier: bundleId)
}

// Cửa sổ nguồn: tiến trình Claude đang chạy phiên Code đã gọi script này.
func originatingApp(_ apps: [NSRunningApplication]) -> NSRunningApplication? {
    var pid = getppid()
    while pid > 1 {
        if let owner = apps.first(where: { $0.processIdentifier == pid }) { return owner }
        var info = proc_bsdinfo()
        let size = Int32(MemoryLayout<proc_bsdinfo>.size)
        guard proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size,
              info.pbi_ppid != pid else { break }
        pid = pid_t(info.pbi_ppid)
    }
    return apps.first(where: { $0.isActive })
}

// macOS chỉ cho một chương trình chạy nền kéo cửa sổ app khác lên trên khi có quyền Trợ năng; không có thì
// lệnh activate bị bỏ qua (cửa sổ vẫn mở nhưng nằm sau). Trả về false khi chưa có quyền.
@discardableResult
func bringFront(_ app: NSRunningApplication) -> Bool {
    app.unhide()
    app.activate(options: [.activateAllWindows])
    guard AXIsProcessTrusted() else { return false }
    let element = AXUIElementCreateApplication(app.processIdentifier)
    AXUIElementSetAttributeValue(element, kAXFrontmostAttribute as CFString, kCFBooleanTrue)
    var windows: CFTypeRef?
    if AXUIElementCopyAttributeValue(element, kAXWindowsAttribute as CFString, &windows) == .success,
       let list = windows as? [AXUIElement] {
        for window in list { AXUIElementPerformAction(window, kAXRaiseAction as CFString) }
    }
    return true
}

func launch(profile: String) {
    guard let appURL = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleId) else { return }
    let config = NSWorkspace.OpenConfiguration()
    config.createsNewApplicationInstance = true
    config.activates = true
    config.arguments = ["--user-data-dir=" + base.appendingPathComponent(profile).path]
    let done = DispatchSemaphore(value: 0)
    NSWorkspace.shared.openApplication(at: appURL, configuration: config) { _, _ in done.signal() }
    _ = done.wait(timeout: .now() + 20)
}

// Tiến trình của hồ sơ: đang chạy thì trả luôn; chưa chạy thì mở rồi đợi nó khoá hồ sơ (tối đa 40 giây).
func appFor(profile: String) -> (NSRunningApplication, Bool)? {
    func find() -> NSRunningApplication? {
        let apps = runningApps()
        guard let owners = try? profileOwners(apps), let pid = owners[profile] else { return nil }
        return apps.first(where: { $0.processIdentifier == pid })
    }
    if let app = find() { return (app, false) }
    guard knownProfiles().contains(profile) else { return nil }
    launch(profile: profile)
    for _ in 0..<80 {
        if let app = find() { return (app, true) }
        Thread.sleep(forTimeInterval: 0.5)
    }
    return nil
}

func sendResume(_ id: String, to pid: pid_t) throws {
    let event = NSAppleEventDescriptor(
        eventClass: AEEventClass(kInternetEventClass), eventID: AEEventID(kAEGetURL),
        targetDescriptor: NSAppleEventDescriptor(processIdentifier: pid),
        returnID: AEReturnID(kAutoGenerateReturnID), transactionID: AETransactionID(kAnyTransactionID))
    let url = NSAppleEventDescriptor(string: "claude://resume?session=" + id)
    event.setParam(url, forKeyword: AEKeyword(keyDirectObject))
    let reply = try event.sendEvent(options: [.waitForReply], timeout: 8)
    if let code = reply.paramDescriptor(forKeyword: AEKeyword(keyErrorNumber))?.int32Value, code != 0 {
        throw NSError(domain: NSOSStatusErrorDomain, code: Int(code))
    }
}

func validSession(_ id: String, _ path: String) -> Bool {
    UUID(uuidString: id) != nil
        && URL(fileURLWithPath: path).lastPathComponent == id + ".jsonl"
        && FileManager.default.isReadableFile(atPath: path)
}

// Gửi lệnh mở phiên; app vừa mở có thể chưa nhận ngay nên thử lại vài lần.
func deliver(_ id: String, to target: NSRunningApplication, launched: Bool) -> String {
    var lastError: NSError?
    let tries = launched ? 10 : 1
    for attempt in 0..<tries {
        do {
            try sendResume(id, to: target.processIdentifier)
            bringFront(target)
            return launched ? "LAUNCHED_SENT" : "SENT"
        } catch {
            lastError = error as NSError
            if attempt < tries - 1 { Thread.sleep(forTimeInterval: 1.5) }
        }
    }
    return "ERROR " + String(lastError?.code ?? -1)
}

func resumeHere(_ id: String, path: String) -> String {
    guard validSession(id, path) else { return "MISSING" }
    let apps = runningApps()
    guard let owners = try? profileOwners(apps) else { return "COUNT" }
    let mine = apps.filter { owners.values.contains($0.processIdentifier) }
    guard let source = originatingApp(mine) else { return "FOCUS" }
    return deliver(id, to: source, launched: false)
}

func resumeTo(_ id: String, path: String, profile: String) -> String {
    guard validSession(id, path) else { return "MISSING" }
    guard let (target, launched) = appFor(profile: profile) else { return "PROFILE" }
    return deliver(id, to: target, launched: launched)
}

func focus(profile: String) -> String {
    guard let (target, launched) = appFor(profile: profile) else { return "PROFILE" }
    let raised = bringFront(target)
    if !raised { return launched ? "LAUNCHED_BEHIND" : "BEHIND" }
    return launched ? "LAUNCHED" : "FOCUSED"
}

// Đóng app của một hồ sơ như Cmd+Q (app vẫn được hỏi lưu / xác nhận nếu cần). Không đóng cửa sổ đang gọi.
func quit(profile: String) -> String {
    guard isProfileName(profile) else { return "PROFILE" }
    let apps = runningApps()
    guard let owners = try? profileOwners(apps), let pid = owners[profile],
          let target = apps.first(where: { $0.processIdentifier == pid }) else { return "NOT_RUNNING" }
    if let source = originatingApp(apps), source.processIdentifier == pid { return "SELF" }
    guard target.terminate() else { return "QUIT_REFUSED" }
    for _ in 0..<40 {
        if target.isTerminated { return "QUIT" }
        Thread.sleep(forTimeInterval: 0.25)
    }
    return "QUIT_PENDING"
}

// Thêm tài khoản: dùng lại hồ sơ Claude-<n> đã thêm mà chưa dùng tab Code (chưa đăng nhập xong), không thì
// tạo hồ sơ mới. Mở / đưa cửa sổ đăng nhập lên trước.
func addProfile() -> String {
    let fm = FileManager.default
    let names = (try? fm.contentsOfDirectory(atPath: base.path)) ?? []
    let unfinished = names.filter { name in
        guard name.hasPrefix("Claude-"), Int(name.dropFirst("Claude-".count)) != nil else { return false }
        let dir = base.appendingPathComponent(name)
        return !fm.fileExists(atPath: dir.appendingPathComponent("claude-code-sessions").path)
    }.sorted { (Int($0.dropFirst(7)) ?? 0) < (Int($1.dropFirst(7)) ?? 0) }
    var name = unfinished.first ?? ""
    if name.isEmpty {
        var n = 3
        while fm.fileExists(atPath: base.appendingPathComponent("Claude-\(n)").path) { n += 1 }
        name = "Claude-\(n)"
    }
    let reused = !unfinished.isEmpty
    // Đang chạy thì đưa lên; chưa chạy thì mở rồi đợi app giữ hồ sơ.
    let apps = runningApps()
    if let owners = try? profileOwners(apps), let pid = owners[name],
       let app = apps.first(where: { $0.processIdentifier == pid }) {
        return (bringFront(app) ? "REUSED " : "REUSED_BEHIND ") + name
    }
    launch(profile: name)
    for _ in 0..<80 {
        let apps = runningApps()
        if let owners = try? profileOwners(apps), let pid = owners[name],
           let app = apps.first(where: { $0.processIdentifier == pid }) {
            let raised = bringFront(app)
            return (reused ? (raised ? "REUSED " : "REUSED_BEHIND ") : (raised ? "ADDED " : "ADDED_BEHIND ")) + name
        }
        Thread.sleep(forTimeInterval: 0.5)
    }
    return (reused ? "REUSED_BEHIND " : "ADDED_BEHIND ") + name
}

// Cách gọi cũ: hai tham số = gửi sang hồ sơ còn lại khi đúng hai hồ sơ đang chạy.
func resumeOther(_ id: String, path: String) -> String {
    guard validSession(id, path) else { return "MISSING" }
    let apps = runningApps()
    guard let owners = try? profileOwners(apps) else { return "COUNT" }
    let mine = apps.filter { owners.values.contains($0.processIdentifier) }
    guard mine.count == 2, let source = originatingApp(mine),
          let other = mine.first(where: { $0.processIdentifier != source.processIdentifier }) else { return "COUNT" }
    return deliver(id, to: other, launched: false)
}

let args = Array(CommandLine.arguments.dropFirst())
switch args.count {
case 1 where args[0] == "add":
    print(addProfile())
case 2 where args[0] == "quit":
    print(quit(profile: args[1]))
case 2 where args[0] == "focus":
    print(focus(profile: args[1]))
case 3 where args[2] == "here":
    print(resumeHere(args[0], path: args[1]))
case 4 where args[2] == "to":
    print(resumeTo(args[0], path: args[1], profile: args[3]))
case 2:
    print(resumeOther(args[0], path: args[1]))
default:
    print("USAGE")
}
