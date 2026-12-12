#pragma once

// Only authorize a passive provider probe on this exact session. The broker
// waits for this callback to return before asking Windows for UIA patterns.
static Json qtScrollProbe(QWidget *root, const Json &request) {
    const auto hwnd = reinterpret_cast<HWND>(config.window);
    wchar_t title[4096]{};
    DWORD pid = 0;
    if (!root || root != boundRoot || !root->isEnabled() || !root->isVisible() || root->isMinimized()
        || QApplication::activeModalWidget() || QApplication::activePopupWidget()
        || !GetWindowThreadProcessId(hwnd, &pid) || pid != GetCurrentProcessId()
        || !GetWindowTextW(hwnd, title, 4096) || GetWindowTextLengthW(hwnd) >= 4095
        || request.at("expectedWindowTitle") != utf8(QString::fromWCharArray(title))
        || request.at("expectedRootHwnd") != config.window || request.at("expectedPid") != pid)
        return noMutationError("stale-window", "The scroll probe lost its bound window");
    const auto target = request.at("targetRid").get<std::string>();
    const auto timeout = request.at("timeoutMs").get<int>();
    if (target.size() > 128 || timeout < 1 || timeout > 5000)
        return noMutationError("bad-args", "Invalid scroll probe bounds");
    return {{"ok", true}, {"scrollProbeProtocol", 1}, {"pid", pid}, {"hwnd", config.window},
        {"targetRid", target}, {"timeoutMs", timeout}};
}
