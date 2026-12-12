// Read-only preflight, including the case where SSE has not been started.
// The helper never attaches the Qt bridge and never exports a full command line.
#include <map>
#include <cstring>

static void productUnsupported() {
    throw DiscoveryError("unsupported-product-state", "This product inventory needs the full worker");
}

static Json productImage(const std::wstring &path) {
    const auto attributes = GetFileAttributesW(path.c_str());
    if (attributes == INVALID_FILE_ATTRIBUTES && GetLastError() != ERROR_FILE_NOT_FOUND && GetLastError() != ERROR_PATH_NOT_FOUND)
        productUnsupported();
    const auto exists = attributes != INVALID_FILE_ATTRIBUTES && !(attributes & FILE_ATTRIBUTE_DIRECTORY);
    auto file = exists ? statusVersion(path, true) : Json::object();
    file["path"] = narrow(path);
    file["exists"] = exists;
    return file;
}

// Match Get-CasePathFromCommandLineText: the last quoted, profile-valid
// absolute case path. All other arguments remain private to this process.
static Json productCaseArgument(HANDLE process, const Json &profile) {
    using Query = LONG(NTAPI *)(HANDLE, ULONG, void *, ULONG, ULONG *);
    const auto entry = GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "NtQueryInformationProcess");
    if (!entry) productUnsupported();
    Query query = nullptr;
    static_assert(sizeof(query) == sizeof(entry));
    std::memcpy(&query, &entry, sizeof(query));
    struct Command { USHORT length, maximum; const wchar_t *text; };
    constexpr ULONG commandInformation = 60;
    ULONG required = 0, used = 0;
    if (query(process, commandInformation, nullptr, 0, &required) != static_cast<LONG>(0xc0000004u)
        || required < sizeof(Command) || required > 128 * 1024) productUnsupported();
    std::vector<BYTE> bytes(required);
    if (query(process, commandInformation, bytes.data(), required, &used) != 0
        || used < sizeof(Command) || used > required) productUnsupported();
    Command header{};
    std::memcpy(&header, bytes.data(), sizeof(header));
    const auto base = reinterpret_cast<std::uintptr_t>(bytes.data()), text = reinterpret_cast<std::uintptr_t>(header.text);
    if (!header.length || (header.length & 1) || (header.maximum & 1) || header.maximum < header.length
        || (text & 1) || text < base + sizeof(header) || text > base + used || header.maximum > base + used - text)
        productUnsupported();
    const std::wstring command(header.text, header.length / sizeof(wchar_t));
    if (command.find(L'\0') != std::wstring::npos) productUnsupported();
    Json result = nullptr;
    for (auto index = command.find(L'"'); index != std::wstring::npos; index = command.find(L'"', index + 1)) {
        const auto start = index + 1;
        if (start + 3 >= command.size() || command[start + 1] != L':' || command[start + 2] != L'\\'
            || !((command[start] >= L'a' && command[start] <= L'z') || (command[start] >= L'A' && command[start] <= L'Z'))) continue;
        const auto end = command.find(L'"', start);
        if (end == std::wstring::npos) break;
        const auto path = command.substr(start, end - start);
        const auto dot = path.rfind(L'.');
        if (dot == std::wstring::npos) continue;
        const auto extension = path.substr(dot + 1);
        for (const auto &mode : profile.at("startModes").items()) {
            const auto type = wide(mode.value().get<std::string>());
            const auto matches = [&](int year) {
                const auto expected = type + std::to_wstring(year);
                return !_wcsicmp(extension.c_str(), expected.c_str()) || !_wcsicmp(extension.c_str(), (expected + L"_Backup").c_str());
            };
            if (matches(profile.at("taxYear").get<int>())) result = narrow(path);
            if (profile.at("additionalCaseYears").contains(mode.key()))
                for (const auto &year : profile.at("additionalCaseYears").at(mode.key())) if (matches(year.get<int>())) result = narrow(path);
        }
    }
    return result;
}

struct ProductWindows {
    std::map<DWORD, std::unique_ptr<Handle>> processes;
    StatusWindows owned{0};
    Json mainTitle = nullptr;
    unsigned visited = 0;
};

static BOOL CALLBACK collectProductWindow(HWND hwnd, LPARAM raw) {
    auto &scope = *reinterpret_cast<ProductWindows *>(raw);
    ++scope.visited;
    DWORD pid = 0;
    GetWindowThreadProcessId(hwnd, &pid);
    if (!scope.processes.count(pid) || !IsWindowVisible(hwnd)) return TRUE;
    try {
        // Never represent a cut-off title as a complete case or a missing file.
        if (GetWindowTextLengthW(hwnd) >= 511) return FALSE;
        scope.owned.pid = pid;
        const auto count = scope.owned.windows.size();
        if (!collectStatusWindow(hwnd, reinterpret_cast<LPARAM>(&scope.owned)) || scope.owned.windows.size() != count + 1
            || !scope.owned.peers.empty()) return FALSE;
        const auto &title = scope.owned.windows.back().at("title");
        if (!title.get_ref<const std::string &>().empty() && wide(title.get<std::string>()).size() >= 511) return FALSE;
        if (scope.mainTitle.is_null() && !GetWindow(hwnd, GW_OWNER)) scope.mainTitle = title;
        return TRUE;
    } catch (...) { return FALSE; }
}

static void readProductWindows(ProductWindows &scope) {
    if (!SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_SYSTEM_AWARE)) productUnsupported();
    SetLastError(ERROR_SUCCESS);
    if (!EnumWindows(collectProductWindow, reinterpret_cast<LPARAM>(&scope)) && (GetLastError() != ERROR_SUCCESS || scope.visited))
        productUnsupported();
    auto &windows = scope.owned.windows;
    std::stable_sort(windows.begin(), windows.end(), [](const Json &a, const Json &b) {
        return a.at("w").get<std::int64_t>() * a.at("h").get<std::int64_t>()
            > b.at("w").get<std::int64_t>() * b.at("h").get<std::int64_t>();
    });
}

// Same UIA test as Test-Canary: acquire the root and read its current name.
// Never report a successful canary from Win32 responsiveness or cached text.
static Json productCanary(const Json &window) {
    const auto begin = StopClock::now();
    bool read = false;
    try {
        StopApartment apartment;
        ComPtr<IUIAutomation2> automation;
        stopChecked(CoCreateInstance(CLSID_CUIAutomation8, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&automation)), "client creation");
        stopChecked(automation->put_ConnectionTimeout(1500), "connection timeout");
        stopChecked(automation->put_TransactionTimeout(1500), "transaction timeout");
        ComPtr<IUIAutomationElement> root;
        stopChecked(automation->ElementFromHandle(stopHwnd(window), &root), "root");
        StopBstr name;
        read = root && SUCCEEDED(root->get_CurrentName(&name.value));
    } catch (const DiscoveryError &) { read = false; }
    const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(StopClock::now() - begin).count();
    DWORD pid = 0;
    if (!GetWindowThreadProcessId(stopHwnd(window), &pid) || window.at("pid") != pid) productUnsupported();
    return {{"ok", read && ms <= 1500}, {"ms", ms}, {"hwnd", window.at("hwnd")}};
}

#include "bridge-product-restore.h"

static Json nativeProductStatus(const Json &request) {
    StatusControllerLease lease;
    const auto operation = request.at("operation").get<std::string>();
    const auto profile = Json::parse(SSE_NATIVE_START_PROFILE_JSON);
    if (operation == "window_restore" && request.at("profile") == profile) return nativeProductRestore(request);
    const bool inventory = operation == "windows" || operation == "dialog_list";
    if (request.at("profile") != profile || (!inventory && operation != "instances" && operation != "product_info" && operation != "health"))
        throw DiscoveryError("native-binding", "Product inventory profile or operation mismatch");
    const auto executable = launchPath(request, "executable");
    const auto marker = readNativeMarker(launchPath(request, "markerPath"));
    if (marker.value != request.at("marker") || (!marker.value.is_null() && marker.value.at("owner") != "sse"))
        throw DiscoveryError("native-binding", "Product inventory desktop changed");
    if (inventory && !marker.value.is_null()) productUnsupported(); // Owned desktops use desktop-status exclusively.
    std::unique_ptr<StopDesktop> desktop;
    if (!marker.value.is_null()) desktop = std::make_unique<StopDesktop>(marker.value.at("name").get<std::string>());
    auto image = productImage(executable);
    LASTINPUTINFO input{sizeof(LASTINPUTINFO), 0};
    Json result = {{"ok", true}, {"productProtocol", 1}, {"loaderBuildIdentity", SSE_BRIDGE_BUILD_PREFIX SSE_BRIDGE_SOURCE_DIGEST},
        {"operation", operation}, {"marker", marker.value}, {"executable", image}, {"lastInputInfoAvailable", GetLastInputInfo(&input) != FALSE},
        {"processes", Json::array()}, {"windows", Json::array()}, {"foregroundHwnd", 0}, {"title", ""}, {"canary", nullptr}};
    ProductWindows scope;
    Handle snapshot(CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0));
    PROCESSENTRY32W entry{};
    entry.dwSize = sizeof(entry);
    if (!Process32FirstW(snapshot.value, &entry)) productUnsupported();
    do {
        if (_wcsicmp(entry.szExeFile, L"SSE.exe")) continue;
        const auto pid = entry.th32ProcessID;
        const auto handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, FALSE, pid);
        if (!handle || handle == INVALID_HANDLE_VALUE) productUnsupported();
        auto process = std::make_unique<Handle>(handle);
        wchar_t path[32768]{}; DWORD size = 32768;
        FILETIME created{}, exited{}, kernel{}, user{};
        if (!QueryFullProcessImageNameW(handle, 0, path, &size) || !GetProcessTimes(handle, &created, &exited, &kernel, &user)) productUnsupported();
        const auto ticks = [](FILETIME time) { return (std::uint64_t(time.dwHighDateTime) << 32) | time.dwLowDateTime; };
        const auto same = !_wcsicmp(executable.c_str(), path);
        auto processFile = same ? image : productImage(path);
        processFile["path"] = narrow(std::wstring(path, size));
        const auto name = std::wstring(entry.szExeFile);
        const auto eligible = same && image.at("exists").get<bool>() && image.at("fileMajor") == profile.at("engineFileMajor");
        auto &processes = result["processes"];
        if (processes.size() >= 128) productUnsupported();
        processes.push_back({{"pid", pid}, {"name", narrow(name.substr(0, name.size() - 4))}, {"image", processFile},
            {"eligible", eligible}, {"cpuTicks", std::to_string(ticks(kernel) + ticks(user))}, {"commandRead", false}, {"commandCase", nullptr}});
        if (eligible && operation != "product_info") scope.processes.emplace(pid, std::move(process));
    } while (Process32NextW(snapshot.value, &entry));
    if (GetLastError() != ERROR_NO_MORE_FILES) productUnsupported();
    if (operation == "instances") result["foregroundHwnd"] = reinterpret_cast<std::uint64_t>(GetForegroundWindow());
    if (!scope.processes.empty()) {
        readProductWindows(scope);
        const auto &windows = scope.owned.windows;
        const auto mains = launchCandidates(windows, false).first;
        if (inventory) {
            result["windowCoordinates"] = "system-aware";
        } else if (operation == "instances") {
            for (auto &item : result["processes"]) {
                const auto pid = item.at("pid").get<DWORD>();
                if (std::any_of(mains.begin(), mains.end(), [pid](const Json &window) { return window.at("pid") == pid; })) {
                    item["commandCase"] = productCaseArgument(scope.processes.at(pid)->value, profile);
                    item["commandRead"] = true;
                }
            }
        } else if (!windows.empty()) {
            if (scope.processes.size() != 1 || mains.size() != 1 || mains.front() != windows.front()) productUnsupported();
            result["canary"] = productCanary(windows.front());
            if (!scope.mainTitle.is_null()) result["title"] = scope.mainTitle;
            const auto before = windows;
            scope.owned.windows.clear();
            readProductWindows(scope);
            if (windows != before) productUnsupported();
        }
        for (const auto &item : scope.processes) if (WaitForSingleObject(item.second->value, 0) != WAIT_TIMEOUT) productUnsupported();
        result["windows"] = windows;
    }
    return result;
}
