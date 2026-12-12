// This external helper can only change the state of a minimized, exactly
// bound main window on an isolated desktop. It never switches input desktops.
static std::string restoreTitleFingerprint(const wchar_t *title) {
    auto text = narrow(title);
    BCRYPT_ALG_HANDLE algorithm = nullptr;
    if (BCryptOpenAlgorithmProvider(&algorithm, BCRYPT_SHA256_ALGORITHM, nullptr, 0) < 0)
        throw DiscoveryError("native-contract", "Cannot bind restore title");
    BYTE digest[32]{};
    const auto status = BCryptHash(algorithm, nullptr, 0, reinterpret_cast<PUCHAR>(text.data()),
        static_cast<ULONG>(text.size()), digest, sizeof(digest));
    BCryptCloseAlgorithmProvider(algorithm, 0);
    if (status < 0) throw DiscoveryError("native-contract", "Cannot verify restore title");
    std::string result;
    constexpr char digits[] = "0123456789ABCDEF";
    for (const auto byte : digest) { result += digits[byte >> 4]; result += digits[byte & 15]; }
    return result;
}

struct RestoreInventory {
    DWORD pid;
    Json windows = Json::array();
};

static BOOL CALLBACK collectRestoreWindow(HWND hwnd, LPARAM raw) {
    auto &inventory = *reinterpret_cast<RestoreInventory *>(raw);
    try {
        DWORD pid = 0;
        if (!GetWindowThreadProcessId(hwnd, &pid)) return FALSE;
        if (pid != inventory.pid) return TRUE;
        if (inventory.windows.size() >= 256 || GetWindowTextLengthW(hwnd) >= 511) return FALSE;
        wchar_t title[512]{}, cls[256]{};
        RECT rect{};
        if (GetWindowTextW(hwnd, title, 512) >= 511 || !GetClassNameW(hwnd, cls, 256) || !GetWindowRect(hwnd, &rect))
            return FALSE;
        WINDOWPLACEMENT placement{};
        placement.length = sizeof(placement);
        const auto known = GetWindowPlacement(hwnd, &placement) != FALSE;
        const auto &normal = placement.rcNormalPosition;
        const auto owner = GetWindow(hwnd, GW_OWNER), root = GetAncestor(hwnd, GA_ROOTOWNER);
        if (!root || !GetWindowThreadProcessId(hwnd, &pid) || pid != inventory.pid) return FALSE;
        inventory.windows.push_back({
            {"hwnd", reinterpret_cast<std::uint64_t>(hwnd)}, {"pid", pid}, {"cls", narrow(cls)},
            {"mainTitle", launchContains(title, L"SteuerSparErklärung")}, {"titleFingerprint", restoreTitleFingerprint(title)},
            {"minimiert", IsIconic(hwnd) != FALSE}, {"visible", IsWindowVisible(hwnd) != FALSE},
            {"enabled", IsWindowEnabled(hwnd) != FALSE}, {"hung", IsHungAppWindow(hwnd) != FALSE},
            {"ownerHwnd", reinterpret_cast<std::uint64_t>(owner)}, {"rootOwnerHwnd", reinterpret_cast<std::uint64_t>(root)},
            {"placementKnown", known}, {"normalX", normal.left}, {"normalY", normal.top},
            {"normalW", normal.right - normal.left}, {"normalH", normal.bottom - normal.top},
            {"x", rect.left}, {"y", rect.top}, {"w", rect.right - rect.left}, {"h", rect.bottom - rect.top},
        });
        return TRUE;
    } catch (...) { return FALSE; }
}

static Json restoreWindows(DWORD pid) {
    RestoreInventory inventory{pid};
    if (!EnumWindows(collectRestoreWindow, reinterpret_cast<LPARAM>(&inventory)))
        throw DiscoveryError("native-contract", "Restore inventory did not complete");
    auto &windows = inventory.windows;
    std::sort(windows.begin(), windows.end(), [](const Json &a, const Json &b) { return a.at("hwnd") < b.at("hwnd"); });
    for (size_t i = 1; i < windows.size(); ++i)
        if (windows[i - 1].at("hwnd") == windows[i].at("hwnd")) throw DiscoveryError("native-contract", "Repeated restore window");
    return windows;
}

static bool restoreDesktopInactive(const std::wstring &name) {
    wchar_t current[256]{}, active[256]{};
    DWORD required = 0;
    if (!_wcsicmp(name.c_str(), L"Default")
        || !GetUserObjectInformationW(GetThreadDesktop(GetCurrentThreadId()), UOI_NAME, current, sizeof(current), &required)
        || _wcsicmp(name.c_str(), current)) return false;
    const auto input = OpenInputDesktop(0, FALSE, DESKTOP_READOBJECTS);
    if (!input) return false;
    const bool separate = GetUserObjectInformationW(input, UOI_NAME, active, sizeof(active), &required)
        && active[0] && _wcsicmp(current, active);
    CloseDesktop(input);
    return separate;
}

static Json nativeProductRestore(const Json &request) {
    Json result = {{"ok", false}, {"restoreProtocol", 1}, {"loaderBuildIdentity", SSE_BRIDGE_BUILD_PREFIX SSE_BRIDGE_SOURCE_DIGEST},
        {"pid", request.at("pid")}, {"hwnd", request.at("hwnd")}, {"titleFingerprint", request.at("titleFingerprint")},
        {"marker", request.at("marker")}, {"attempted", false}, {"acknowledged", false},
        {"before", Json::array()}, {"after", Json::array()}};
    try {
        const auto pid = request.at("pid").get<DWORD>();
        const auto hwnd = stopHwnd(request);
        const auto waitMs = request.at("waitMs").get<int>();
        const auto cutoff = request.at("deadlineUnixMs").get<std::int64_t>();
        const auto remaining = [&] {
            return cutoff - std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
        };
        if (!pid || !hwnd || waitMs < 300 || waitMs > 10000 || remaining() <= 0 || remaining() > 60000)
            throw DiscoveryError("bad-args", "Invalid restore target or deadline");
        verifyRequestedProfile(request, false);
        const auto marker = readNativeMarker(launchPath(request, "markerPath"));
        if (marker.value != request.at("marker") || (!marker.value.is_null() && (marker.value.at("owner") != "sse" || marker.value.at("pid") != pid)))
            throw DiscoveryError("ownership", "Wrong restore desktop");
        Handle process(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, FALSE, pid));
        stopLiveHandle(process.value);
        DWORD targetSession = 0, ownSession = 0;
        wchar_t image[32768]{}; DWORD size = 32768;
        if (!ProcessIdToSessionId(pid, &targetSession) || !ProcessIdToSessionId(GetCurrentProcessId(), &ownSession) || targetSession != ownSession
            || !QueryFullProcessImageNameW(process.value, 0, image, &size) || _wcsicmp(image, launchPath(request, "executable").c_str()))
            throw DiscoveryError("ownership", "Unexpected restore process");
        Handle executable(CreateFileW(image, GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr));
        if (sha256(image) != SSE_NATIVE_EXE_SHA256) throw DiscoveryError("unsupported-version", "Unexpected restore product build");
        std::unique_ptr<StopDesktop> desktop;
        if (!marker.value.is_null()) desktop = std::make_unique<StopDesktop>(marker.value.at("name").get<std::string>());
        if (!SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_SYSTEM_AWARE))
            throw DiscoveryError("native-binding", "Restore DPI context unavailable");
        const auto before = restoreWindows(pid);
        const auto target = std::find_if(before.begin(), before.end(), [hwnd](const Json &window) { return stopHwnd(window) == hwnd; });
        if (target == before.end()) throw DiscoveryError("stale-window", "Restore target missing");
        if (target->at("titleFingerprint") != request.at("titleFingerprint"))
            throw DiscoveryError("precondition-failed", "Restore title changed");
        if (target->at("mainTitle") != true || target->at("cls") != "Qt692QWindowIcon"
            || (target->at("w") < 900 && target->at("minimiert") != true) || target->at("ownerHwnd") != 0
            || target->at("rootOwnerHwnd") != request.at("hwnd") || target->at("visible") != true)
            throw DiscoveryError("unsupported-product-state", "Not a profiled main window");
        if (target->at("enabled") != true || target->at("hung") != false)
            throw DiscoveryError("precondition-failed", "Restore target is blocked");
        stopLiveHandle(process.value);
        result["before"] = before;
        if (target->at("minimiert") == false) { result["ok"] = true; return result; }
        if (!desktop) throw DiscoveryError("unsupported-product-state", "Interactive restore stays with the worker");
        const auto name = wide(marker.value.at("name").get<std::string>());
        const auto parent = parentProcessId();
        Handle owner(OpenProcess(SYNCHRONIZE, FALSE, parent));
        if (!parent || parentProcessId() != parent || restoreWindows(pid) != before)
            throw DiscoveryError("interference", "Restore inventory changed");
        stopLiveHandle(process.value);
        stopLiveHandle(owner.value);
        DWORD currentPid = 0;
        if (!restoreDesktopInactive(name) || !GetWindowThreadProcessId(hwnd, &currentPid) || currentPid != pid
            || !IsWindowEnabled(hwnd) || !IsIconic(hwnd) || remaining() <= waitMs + 100)
            throw DiscoveryError("precondition-failed", "Restore eligibility changed");
        result["attempted"] = true;
        ShowWindow(hwnd, SW_RESTORE); // Return value is previous visibility. Only a fresh inventory proves success.
        result["acknowledged"] = true;
        const auto start = StopClock::now();
        for (;;) {
            Sleep(25);
            const auto elapsed = std::chrono::duration_cast<std::chrono::milliseconds>(StopClock::now() - start).count();
            if (elapsed >= waitMs || (elapsed >= 300 && !IsIconic(hwnd))) break;
        }
        stopLiveHandle(process.value);
        if (!restoreDesktopInactive(name)) throw DiscoveryError("interference", "Restore desktop changed");
        result["after"] = restoreWindows(pid);
        stopLiveHandle(process.value);
        result["ok"] = true;
    } catch (const DiscoveryError &error) { result["kind"] = error.kind; }
      catch (...) { result["kind"] = "native-contract"; }
    return result;
}
