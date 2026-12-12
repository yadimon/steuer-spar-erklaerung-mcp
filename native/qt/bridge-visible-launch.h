// Start exactly one visible, profile-pinned GUI. Never take ownership of SSE
// after CreateProcessW succeeds: a timeout or lost receipt must preserve it.
static void checkVisibleLaunchHost() {
    BOOL inside = FALSE;
    JOBOBJECT_BASIC_LIMIT_INFORMATION job{};
    if (!IsProcessInJob(GetCurrentProcess(), nullptr, &inside)
        || (inside && !QueryInformationJobObject(nullptr, JobObjectBasicLimitInformation, &job, sizeof(job), nullptr))
        || ((job.LimitFlags & JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE) && !(job.LimitFlags & JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK)))
        throw DiscoveryError("launch-error", "Visible GUI lifetime is not proven");
    wchar_t station[64]{}, desktop[64]{};
    DWORD needed = 0;
    if (!GetUserObjectInformationW(GetProcessWindowStation(), UOI_NAME, station, sizeof(station), &needed)
        || !GetUserObjectInformationW(GetThreadDesktop(GetCurrentThreadId()), UOI_NAME, desktop, sizeof(desktop), &needed)
        || _wcsicmp(station, L"WinSta0") != 0 || _wcsicmp(desktop, L"Default") != 0)
        throw DiscoveryError("launch-error", "Visible GUI requires the normal interactive desktop");
}

static Json nativeVisibleLaunch(const Json &request) {
    DWORD launchedPid = 0;
    const auto identity = SSE_BRIDGE_BUILD_PREFIX SSE_BRIDGE_SOURCE_DIGEST;
    const auto failed = [&](const char *kind) -> Json {
        return {{"ok", false}, {"nativeLaunchProtocol", 1}, {"loaderBuildIdentity", identity},
            {"kind", kind}, {"mutationStarted", launchedPid != 0}, {"pid", launchedPid}};
    };
    try {
        StatusControllerLease lease;
        const auto withCase = request.contains("casePath");
        if (request.size() != (withCase ? 7u : 6u) || request.at("expectedBuildIdentity") != identity)
            throw DiscoveryError("native-binding", "Invalid visible start request");
        verifyRequestedProfile(request, false);
        const auto profile = Json::parse(SSE_NATIVE_START_PROFILE_JSON);
        const auto mode = request.at("startMode").get<std::string>();
        if (mode.empty() || mode.find_first_not_of("abcdefghijklmnopqrstuvwxyz") != std::string::npos
            || !profile.at("startModes").contains(mode)) throw DiscoveryError("bad-args", "Unsupported launch mode");
        const auto marker = launchPath(request, "markerPath"), image = launchPath(request, "expectedImage");
        const auto folder = image.substr(0, image.find_last_of(L"\\"));
        const auto &exe = profile.at("executable");
        if (_wcsicmp(image.substr(image.find_last_of(L"\\") + 1).c_str(), wide(exe.at("name").get<std::string>()).c_str())
            || _wcsicmp(folder.substr(folder.find_last_of(L"\\") + 1).c_str(), wide(exe.at("installationFolderName").get<std::string>()).c_str()))
            throw DiscoveryError("unsupported-version", "Unexpected SSE executable path");
        const auto raw = CreateFileW(image.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
        if (raw == INVALID_HANDLE_VALUE) throw DiscoveryError("unsupported-version", "SSE image unavailable");
        Handle executable(raw);
        auto product = statusVersion(image, true);
        if (product.at("fileMajor") != profile.at("engineFileMajor") || sha256(image) != SSE_NATIVE_EXE_SHA256)
            throw DiscoveryError("unsupported-version", "Executable differs from the native profile");
        product["image"] = narrow(image);
        const auto file = withCase ? launchPath(request, "casePath") : std::wstring();
        verifyLaunchCase(file, mode, profile);
        Json arguments = Json::array({"-m" + mode});
        if (withCase) arguments.push_back("\"" + narrow(file) + "\"");
        auto command = L"\"" + image + L"\" -m" + wide(mode) + (withCase ? L" \"" + file + L"\"" : L"");
        if (command.size() >= 32767) throw DiscoveryError("bad-args", "Visible command exceeds the Windows bound");

        const auto parent = parentProcessId();
        Handle owner(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, FALSE, parent));
        checkVisibleLaunchHost();
        if (!readNativeMarker(marker).value.is_null()) throw DiscoveryError("native-binding", "Desktop ownership changed");
        if (withCase) {
            const auto attributes = GetFileAttributesW(file.c_str());
            if (attributes == INVALID_FILE_ATTRIBUTES || (attributes & FILE_ATTRIBUTE_DIRECTORY))
                throw DiscoveryError("not-found", "Case file unavailable");
        }
        if (!parent || parentProcessId() != parent || WaitForSingleObject(owner.value, 0) != WAIT_TIMEOUT)
            throw DiscoveryError("aborted", "Launch owner changed");
        STARTUPINFOW startup{};
        startup.cb = sizeof(startup);
        startup.dwFlags = STARTF_USESHOWWINDOW;
        startup.wShowWindow = SW_SHOWNORMAL;
        PROCESS_INFORMATION info{};
        if (!CreateProcessW(image.c_str(), command.data(), nullptr, nullptr, FALSE, 0, nullptr, folder.c_str(), &startup, &info))
            throw DiscoveryError("launch-error", "Could not start SSE");
        launchedPid = info.dwProcessId;
        Handle process(info.hProcess), thread(info.hThread);
        FILETIME created{}, exited{}, kernel{}, user{};
        wchar_t actual[32768]{}; DWORD size = 32768;
        if (GetProcessId(process.value) != launchedPid || WaitForSingleObject(process.value, 0) != WAIT_TIMEOUT
            || !QueryFullProcessImageNameW(process.value, 0, actual, &size) || _wcsicmp(actual, image.c_str())
            || !GetProcessTimes(process.value, &created, &exited, &kernel, &user)
            || !readNativeMarker(marker).value.is_null()) return failed("native-binding");
        const auto ticks = (std::uint64_t(created.dwHighDateTime) << 32) | created.dwLowDateTime;
        return {{"ok", true}, {"nativeLaunchProtocol", 1}, {"loaderBuildIdentity", identity}, {"pid", launchedPid},
            {"creationTime", std::to_string(ticks)}, {"product", product}, {"args", arguments}};
    } catch (const DiscoveryError &error) { return failed(error.kind.c_str()); }
    catch (...) { return failed("launch-error"); }
}
