import Darwin
import Foundation
import Security

let refreshItem: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "zoho-mail-mcp.public.eu",
    kSecAttrAccount as String: "refresh-token",
]

var accessItem = refreshItem
accessItem[kSecAttrAccount as String] = "access-token"

func read(_ item: [String: Any]) {
    var query = item
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound { exit(44) }
    guard status == errSecSuccess, let data = result as? Data,
          String(data: data, encoding: .utf8) != nil else { exit(1) }
    FileHandle.standardOutput.write(data)
}

func save(_ item: [String: Any], _ input: String, clearAccess: Bool = false) {
    let data = Data(input.utf8)
    guard !data.isEmpty else { exit(1) }
    if clearAccess { remove(accessItem) }
    var entry = item
    entry[kSecValueData as String] = data
    let status = SecItemAdd(entry as CFDictionary, nil)
    if status == errSecDuplicateItem {
        let changes = [kSecValueData as String: data]
        guard SecItemUpdate(item as CFDictionary, changes as CFDictionary) == errSecSuccess
        else { exit(1) }
    } else if status != errSecSuccess {
        exit(1)
    }
}

func remove(_ item: [String: Any]) {
    let status = SecItemDelete(item as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else { exit(1) }
}

struct Mutation: Decodable {
    let operation: String
    let input: String
}

func fail() -> Never { exit(1) }

func mutate(_ request: Mutation) {
    switch request.operation {
    case "save":
        save(refreshItem, request.input, clearAccess: true)
    case "remove":
        remove(accessItem)
        remove(refreshItem)
    case "save-access":
        save(accessItem, request.input)
    case "remove-access":
        remove(accessItem)
    default:
        fail()
    }
}

func runLocked() {
    // Use macOS's private local directory, independent of HOME and TMPDIR.
    var path = [CChar](repeating: 0, count: Int(PATH_MAX))
    let size = confstr(_CS_DARWIN_USER_TEMP_DIR, &path, path.count)
    guard size > 0, size <= path.count else { fail() }
    let directory = open(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
    var info = stat()
    guard directory >= 0, fstat(directory, &info) == 0,
          info.st_uid == geteuid(), info.st_mode & 0o077 == 0 else { fail() }

    // Keep the inode in place across releases so all waiters lock the same file.
    let name = "zoho-mail-mcp.public.eu.cache.lock"
    let fd = openat(directory, name, O_CREAT | O_RDWR | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC, 0o600)
    func validLock() -> Bool {
        var file = stat()
        var entry = stat()
        return fstat(fd, &file) == 0 && file.st_uid == geteuid()
            && file.st_mode == S_IFREG | 0o600 && file.st_nlink == 1 && file.st_size == 0
            && fstatat(directory, name, &entry, AT_SYMLINK_NOFOLLOW) == 0
            && entry.st_dev == file.st_dev && entry.st_ino == file.st_ino
    }
    guard fd >= 0, validLock() else { fail() }

    // Notice parent death even while another process owns the lock.
    var input = pollfd(fd: STDIN_FILENO, events: Int16(POLLIN), revents: 0)
    while flock(fd, LOCK_EX | LOCK_NB) != 0 {
        guard errno == EWOULDBLOCK, poll(&input, 1, 50) == 0 else { fail() }
    }
    guard validLock(), write(STDOUT_FILENO, "ready\n", 6) == 6 else { fail() }

    let decoder = JSONDecoder()
    while let line = readLine(strippingNewline: false) {
        guard line.hasSuffix("\n"),
              let request = try? decoder.decode(Mutation.self, from: Data(line.utf8)) else { fail() }
        mutate(request)
        guard write(STDOUT_FILENO, "ok\n", 3) == 3 else { fail() }
    }
    // Process exit closes fd and releases flock after any in-flight mutation.
}

guard CommandLine.arguments.count == 2 else { exit(1) }

switch CommandLine.arguments[1] {
case "read":
    read(refreshItem)
case "read-access":
    read(accessItem)
case "lock":
    runLocked()
default:
    exit(1)
}
