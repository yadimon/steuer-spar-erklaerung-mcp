#pragma once

static QString profiledRowHeading(QWidget *root);

// Hold the current file against writers and replacement while checking the
// preimage on the GUI thread. Release immediately before SSE's own save,
// which must be free to rename a temporary file over the original.
class SaveFileGuard {
    HANDLE file = INVALID_HANDLE_VALUE;
public:
    SaveFileGuard() = default;
    SaveFileGuard(const SaveFileGuard &) = delete;
    SaveFileGuard &operator=(const SaveFileGuard &) = delete;
    ~SaveFileGuard() { close(); }
    void close() {
        if (file != INVALID_HANDLE_VALUE) { CloseHandle(file); file = INVALID_HANDLE_VALUE; }
    }
    bool matches(const QString &path, const Json &expected) {
        if (!expected.is_string() || path.contains(QChar::Null)
            || GetDriveTypeW(path.left(3).toStdWString().c_str()) != DRIVE_FIXED) return false;
        QElapsedTimer clock; clock.start();
        file = CreateFileW(path.toStdWString().c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING,
            FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_SEQUENTIAL_SCAN, nullptr);
        BY_HANDLE_FILE_INFORMATION info{};
        if (file == INVALID_HANDLE_VALUE || GetFileType(file) != FILE_TYPE_DISK || !GetFileInformationByHandle(file, &info)
            || (info.dwFileAttributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT))
            || info.nFileSizeHigh || !info.nFileSizeLow || info.nFileSizeLow > 64 * 1024 * 1024) return false;
        QCryptographicHash hash(QCryptographicHash::Sha256);
        QByteArray buffer(65536, Qt::Uninitialized);
        DWORD total = 0;
        while (total < info.nFileSizeLow) {
            DWORD count = 0;
            if (clock.elapsed() > 500 || !ReadFile(file, buffer.data(), 65536, &count, nullptr) || !count) return false;
            total += count;
            hash.addData(QByteArrayView(buffer.constData(), count));
        }
        return clock.elapsed() <= 500 && total == info.nFileSizeLow && hash.result().toHex().toUpper().toStdString() == expected;
    }
};

// Only an independently verified, non-input desktop may omit the input epoch.
// The GUI thread never changes its desktop or the foreground window.
static bool qtFieldInputMatches(const Json &tick) {
    if (tick.is_number_unsigned()) {
        LASTINPUTINFO input{sizeof(LASTINPUTINFO), 0};
        return GetLastInputInfo(&input) && tick == input.dwTime;
    }
    if (!tick.is_null()) return false;
    wchar_t current[256]{}, active[256]{};
    DWORD needed = 0;
    if (!GetUserObjectInformationW(GetThreadDesktop(GetCurrentThreadId()), UOI_NAME, current, sizeof(current), &needed)
        || !current[0] || _wcsicmp(current, L"Default") == 0) return false;
    const auto input = OpenInputDesktop(0, FALSE, DESKTOP_READOBJECTS);
    if (!input) return false;
    const bool separate = GetUserObjectInformationW(input, UOI_NAME, active, sizeof(active), &needed)
        && active[0] && _wcsicmp(current, active) != 0;
    CloseDesktop(input);
    return separate;
}

// Recheck the exact case window on the GUI thread after resolving the field.
static bool qtFieldContextMatches(QWidget *root, const Json &request, QWidget *expectedPopup = nullptr) {
    const auto hwnd = reinterpret_cast<HWND>(config.window);
    DWORD pid = 0;
    wchar_t title[4096]{};
    QPointer<QWidget> live(root);
    if (!live || live != boundRoot || request.at("expectedRootHwnd") != config.window
        || !GetWindowThreadProcessId(hwnd, &pid) || pid != GetCurrentProcessId()
        || request.at("expectedPid") != pid || !IsWindowVisible(hwnd) || IsIconic(hwnd)
        || !GetWindowTextW(hwnd, title, 4096) || GetWindowTextLengthW(hwnd) >= 4095
        || request.at("expectedWindowTitle") != utf8(QString::fromWCharArray(title))
        || !live || !live->isEnabled() || windowCaseMatch(live, request) == false
        || QApplication::activeModalWidget() || QApplication::activePopupWidget() != expectedPopup)
        return false;
    const auto heading = profiledRowHeading(live);
    return !heading.isEmpty() && request.at("expectedPage") == utf8(heading)
        && live && live == boundRoot && qtFieldInputMatches(request.at("expectedInputTick"));
}
