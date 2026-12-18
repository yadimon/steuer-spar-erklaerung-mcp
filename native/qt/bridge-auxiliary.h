#pragma once

// A close event is a mutation even when a widget elects to ignore it.
// Never close a main window, an editing tool, a modal or an arbitrary HWND.
static Json qtAuxiliary(QWidget *root, const Json &request, bool close) {
    const auto id = request.at("targetHwnd").get<std::uint64_t>();
    auto *handle = reinterpret_cast<HWND>(id);
    Json state = {{"ok", true}, {"auxiliaryProtocol", 1}, {"targetHwnd", id},
        {"exists", IsWindow(handle) != FALSE}, {"eligible", false}};
    if (!close && request.value("probeOnly", false)) return state;
    const auto pid = GetCurrentProcessId();
    const auto inventory = processWindowInventory();
    const auto title = request.at("title").get<std::string>();
    const bool tips = title == "Steuer-Spar-Tipps";
    const bool comparison = title == "Werte-Info: Werte vergleichen - Was wäre wenn";
    // SSE runs the receipt manager as the application-modal window; it may be
    // the active modal only when it is the exact target.
    const bool manager = title == "BelegManager";
    auto *modal = QApplication::activeModalWidget();
    const auto refused = [&]() {
        return close ? noMutationError("precondition-failed", "The exact owned auxiliary window or its peers changed") : state;
    };
    if ((!tips && !comparison && !manager) || !id || id == config.window || request.at("pid") != pid
        || request.at("mainHwnd") != config.window || !root->isVisible() || root->isMinimized() || !root->isEnabled()
        || (modal && !(manager && static_cast<std::uint64_t>(modal->winId()) == id)) || QApplication::activePopupWidget()
        || inventory.at("windows") != request.at("windows") || inventory.at("untitledWindows") != request.at("untitledWindows")
        || inventory.at("visibleWindowCount") != inventory.at("windows").size() + inventory.at("untitledWindows").size())
        return refused();
    const auto overlay = [](const Json &window) {
        const auto cls = window.at("class").get<std::string>();
        return (cls.rfind("UAC ", 0) == 0 || cls.rfind("UAC_", 0) == 0) && window.at("w") <= 80 && window.at("h") <= 80;
    };
    for (const auto &other : inventory.at("untitledWindows")) if (!overlay(other)) return refused();
    // SSE keeps its passive tips window open beside a case. Closing another
    // tool leaves it untouched; the caller proves it unchanged afterwards.
    const auto passiveTips = [&](const Json &window) {
        const auto peer = reinterpret_cast<HWND>(window.at("hwnd").get<std::uint64_t>());
        return !tips && window.at("title") == "Steuer-Spar-Tipps" && window.at("class").get<std::string>().rfind("Qt", 0) == 0
            && window.at("w") > 0 && window.at("h") > 0 && window.at("w") <= 850 && window.at("h") <= 650
            && GetWindow(peer, GW_OWNER) == reinterpret_cast<HWND>(config.window)
            && GetWindowThreadProcessId(peer, nullptr) == GetCurrentThreadId();
    };
    bool foundMain = false, foundTarget = false, foundTips = false;
    for (const auto &window : inventory.at("windows")) {
        if (window.at("hwnd") == config.window) foundMain = true;
        else if (window.at("hwnd") == id) {
            if (window.at("title") != title || window.at("class").get<std::string>().rfind("Qt", 0) != 0
                || window.at("w") <= 0 || window.at("h") <= 0 || window.at("w") > (tips ? 850 : manager ? 16384 : 900)
                || window.at("h") > (tips ? 650 : manager ? 16384 : 700)) return refused();
            foundTarget = true;
        } else if (passiveTips(window) && !foundTips) foundTips = true;
        else if (!overlay(window)) return refused();
    }
    if (!close) state["mainOwner"] = GetWindow(handle, GW_OWNER) == reinterpret_cast<HWND>(config.window);
    if (!foundMain || !foundTarget || GetWindow(handle, GW_OWNER) != reinterpret_cast<HWND>(config.window)
        || GetWindowThreadProcessId(handle, nullptr) != GetCurrentThreadId()) return refused();
    QPointer<QWidget> target = QWidget::find(static_cast<WId>(id));
    if (!target || target == root || !target->isWindow() || (target->isModal() != (manager && modal == target)) || !target->isVisible()
        || !target->isEnabled() || target->isMinimized() || target->signalsBlocked() || !target->parentWidget()
        || target->parentWidget()->window() != root || utf8(target->windowTitle()) != title) return refused();
    // WA_DeleteOnClose is not required: a close handler can also schedule
    // destruction. The caller verifies IsWindow after the event loop resumes.
    state["eligible"] = true;
    if (!close) return state;
    if (const auto denial = requireEditMutationPermit(); !denial.is_null()) return denial;
    if (!target->close()) return error("postcondition-failed", "The Qt auxiliary window rejected the close event");
    state["accepted"] = true;
    return state;
}
