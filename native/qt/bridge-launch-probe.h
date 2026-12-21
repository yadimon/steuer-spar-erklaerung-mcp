#include "bridge-visible-launch.h"

// Read-only handoff from the launch receipt. This probe never starts,
// injects into, activates, answers or terminates the application.
static bool launchProbeOverlay(const Json &window) {
    const auto cls = window.at("cls").get<std::string>();
    return window.at("title") == "" && (cls.rfind("UAC ", 0) == 0 || cls.rfind("UAC_", 0) == 0)
        && window.at("w").get<int>() <= 80 && window.at("h").get<int>() <= 80;
}

static bool launchProbeFrame(const std::string &cls) {
    static const std::string suffix = "QWindowIcon";
    return cls.rfind("Qt", 0) == 0 && cls.size() > 2 + suffix.size()
        && cls.find_first_not_of("0123456789", 2) == cls.size() - suffix.size()
        && cls.compare(cls.size() - suffix.size(), suffix.size(), suffix) == 0;
}

static Json nativeLaunchProbe(const Json &request) {
    const auto begin = std::chrono::steady_clock::now();
    const auto elapsed = [&]() { return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - begin).count(); };
    StatusControllerLease lease;
    const auto &plan = request.at("plan");
    const auto profile = Json::parse(SSE_NATIVE_START_PROFILE_JSON);
    const bool nativeStart = plan.contains("expectedCreationTime");
    if (request.size() != 7 || request.at("profile") != profile || plan.size() != (nativeStart ? 8u : 7u) || plan.at("schemaVersion") != 1
        || plan.at("planKind") != "launch-readiness" || !plan.at("hasCase").is_boolean()
        || !plan.at("pid").is_number_unsigned() || plan.at("pid") == 0 || plan.at("pid") > INT_MAX
        || !plan.at("budgetMs").is_number_unsigned() || plan.at("budgetMs") < 1000 || plan.at("budgetMs") > 300000
        || !plan.at("startedAfterMs").is_number_unsigned() || !plan.at("startedBeforeMs").is_number_unsigned()
        || plan.at("startedAfterMs") > plan.at("startedBeforeMs"))
        throw DiscoveryError("bad-args", "Invalid native readiness request");
    const auto pid = plan.at("pid").get<DWORD>();
    const auto hasCase = plan.at("hasCase").get<bool>();
    const auto budget = plan.at("budgetMs").get<int>();
    const auto executable = launchPath(request, "executable"), markerPath = launchPath(request, "markerPath");
    const auto marker = readNativeMarker(markerPath);
    if (marker.value != request.at("marker") || (!marker.value.is_null() && (nativeStart || marker.value.at("owner") != "sse")))
        throw DiscoveryError("native-binding", "Launch desktop changed before readiness check");
    std::unique_ptr<StopDesktop> desktop;
    if (!marker.value.is_null()) desktop = std::make_unique<StopDesktop>(marker.value.at("name").get<std::string>());
    const auto caller = parentProcessId();
    Handle owner(OpenProcess(SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION, FALSE, caller));
    if (!caller || caller != parentProcessId()) throw DiscoveryError("aborted", "Launch probe owner changed");
    ProductWindows scope;
    scope.processes.emplace(pid, std::make_unique<Handle>(OpenProcess(SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid)));
    const auto process = scope.processes.at(pid)->value;
    const auto ensureLive = [&]() {
        if (WaitForSingleObject(owner.value, 0) != WAIT_TIMEOUT) throw DiscoveryError("aborted", "Launch probe owner exited");
        const auto status = WaitForSingleObject(process, 0);
        if (status == WAIT_OBJECT_0) throw DiscoveryError("startup-exited", "Launched process exited before readiness");
        if (status != WAIT_TIMEOUT) throw DiscoveryError("native-binding", "Cannot confirm launch process state");
    };
    ensureLive();
    wchar_t image[32768]{}; DWORD size = 32768;
    FILETIME created{}, exited{}, kernel{}, user{};
    if (!QueryFullProcessImageNameW(process, 0, image, &size) || _wcsicmp(image, executable.c_str())
        || !GetProcessTimes(process, &created, &exited, &kernel, &user))
        throw DiscoveryError("native-binding", "Launched image could not be bound");
    const auto createdTicks = (std::uint64_t(created.dwHighDateTime) << 32) | created.dwLowDateTime;
    if (nativeStart && plan.at("expectedCreationTime") != std::to_string(createdTicks))
        throw DiscoveryError("native-binding", "Launch process creation time changed");
    const auto createdMs = createdTicks / 10000ULL - 11644473600000ULL;
    const auto folder = executable.substr(0, executable.find_last_of(L"\\"));
    const auto version = statusVersion(executable);
    if (createdMs < plan.at("startedAfterMs").get<std::uint64_t>() || createdMs > plan.at("startedBeforeMs").get<std::uint64_t>()
        || _wcsicmp(executable.substr(executable.find_last_of(L"\\") + 1).c_str(), wide(profile.at("executable").at("name").get<std::string>()).c_str())
        || _wcsicmp(folder.substr(folder.find_last_of(L"\\") + 1).c_str(), wide(profile.at("executable").at("installationFolderName").get<std::string>()).c_str())
        || version.at("fileMajor") != profile.at("engineFileMajor") || version.at("fileVersion") != request.at("fileVersion"))
        throw DiscoveryError("native-binding", "Readiness target differs from the launch receipt");

    LaunchMainWindowStability stability;
    bool unstable = false;
    const auto finish = [&](const char *outcome, const Json &windows) -> Json {
        if (readNativeMarker(markerPath).value != marker.value) throw DiscoveryError("native-binding", "Launch desktop changed during readiness check");
        ensureLive();
        return {{"ok", true}, {"launchProbeProtocol", 1}, {"loaderBuildIdentity", SSE_BRIDGE_BUILD_PREFIX SSE_BRIDGE_SOURCE_DIGEST},
            {"plan", plan}, {"createdMs", createdMs}, {"marker", marker.value}, {"outcome", outcome},
            {"mainWindowUnstable", unstable}, {"consecutive", stability.consecutive}, {"windows", windows}};
    };
    const auto inventory = [&]() {
        ensureLive();
        scope.owned.windows.clear();
        scope.visited = 0;
        scope.mainTitle = nullptr;
        readProductWindows(scope);
        ensureLive();
        return scope.owned.windows;
    };
    const auto inspect = [&](const char *reason) {
        auto result = finish("inspect", Json::array());
        result["inspectReason"] = reason;
        return result;
    };
    double transitionSince = -1;
    double unexpectedSince = -1;
    while (elapsed() + 1000 < budget) {
        const auto windows = inventory();
        Json mains = Json::array();
        const char *transition = nullptr;
        for (const auto &window : windows) {
            const auto cls = window.at("cls").get<std::string>(), title = window.at("title").get<std::string>();
            const bool plainTips = cls == "Qt692QWindow" && !window.at("hung").get<bool>() && !window.at("minimiert").get<bool>()
                && window.at("w") > 0 && window.at("h") > 0 && window.at("w") <= 850 && window.at("h") <= 650;
            if (launchProbeOverlay(window) || ((launchProbeFrame(cls) || plainTips) && title == "Steuer-Spar-Tipps")) continue;
            const auto width = window.at("w").get<int>();
            const auto titled = title.find("SteuerSparErklärung") != std::string::npos;
            const auto large = width >= 900 || window.at("minimiert").get<bool>();
            if (cls == "#32770") return inspect("dialog");
            if (launchProbeFrame(cls) && large && (titled || title == "Steuerprogramm")) {
                if (!GetWindow(stopHwnd(window), GW_OWNER) && IsWindowEnabled(stopHwnd(window))) {
                    if (titled || !hasCase) mains.push_back(window);
                    else transition = "transient-window";
                } else transition = "disabled-or-owned";
                continue;
            }
            if (cls.rfind("Qt", 0) == 0 && !window.at("hung").get<bool>() &&
                (title.empty() || titled || title == "Steuerprogramm")) {
                transition = "transient-window";
                continue;
            }
            // A short-lived Qt surface can appear alongside the splash.
            // Never count a frame containing it towards readiness.
            if (cls.rfind("Qt", 0) != 0 || window.at("hung").get<bool>()) return inspect("unknown-window");
            transition = "unknown-window";
            break;
        }
        if (mains.size() > 1) return inspect("multiple-main");
        if (transition && std::string(transition) == "unknown-window") {
            if (unexpectedSince < 0) unexpectedSince = elapsed();
            if (elapsed() - unexpectedSince >= 750) return inspect(transition);
        } else unexpectedSince = -1;
        // The splash, generic frame and first real window can overlap. A
        // disabled root can equally mean a modal question. Count no sample
        // toward readiness until the entire ambiguous set has disappeared.
        if (transition) {
            stability.reset();
            if (transitionSince < 0) transitionSince = elapsed();
            if (elapsed() - transitionSince >= 3000 || elapsed() + 5000 >= budget) return inspect(transition);
        } else transitionSince = -1;
        if (!transition && stability.observe(mains, Json::array())) {
            const auto checkpoint = inventory();
            const auto main = stopHwnd(mains[0]);
            if (sameLaunchWindowSet(windows, checkpoint) && IsWindowEnabled(main) && !GetWindow(main, GW_OWNER) && elapsed() < budget)
                return finish("observed", checkpoint);
            stability.reset();
        }
        unstable = unstable || !mains.empty();
        HANDLE waits[] = {process, owner.value};
        // Look for the first candidate promptly. Keep the stability samples
        // spaced apart even when a window appears immediately.
        const DWORD interval = transition || mains.empty() ? 75 : 250;
        if (WaitForMultipleObjects(2, waits, FALSE, interval) == WAIT_FAILED) throw DiscoveryError("native-binding", "Readiness wait failed");
    }
    return finish("deadline", Json::array());
}
