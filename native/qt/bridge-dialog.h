#pragma once
#include <QtCore/QCryptographicHash>

static std::string warningDigest(const std::string &value) {
    return QCryptographicHash::hash(QByteArray::fromStdString(value), QCryptographicHash::Sha256).toHex().toUpper().toStdString();
}

static bool warningWindowSet(std::uint64_t target, const std::string &title, bool action) {
    const auto inventory = processWindowInventory();
    const auto &windows = inventory.at("windows"), &untitled = inventory.at("untitledWindows");
    if (inventory.at("visibleWindowCount") != windows.size() + untitled.size()
        || inventory.at("productWindowCount") != inventory.at("visibleWindowCount") || windows.size() != (target ? 2u : 1u)) return false;
    for (const auto &w : windows) {
        if (w.at("hung") == true || w.at("minimized") == true || w.at("pid") != GetCurrentProcessId()) return false;
        if (w.at("hwnd") == config.window) continue;
        if (w.at("hwnd") != target || w.at("title") != title || (w.at("class") != "Qt692QWindow" && w.at("class") != "Qt692QWindowIcon")) return false;
    }
    for (const auto &w : untitled) {
        const auto cls = w.at("class").get<std::string>();
        if (w.at("w") > 80 || w.at("h") > 80 || (cls.rfind("UAC ", 0) != 0 && cls.rfind("UAC_", 0) != 0)) return false;
    }
    if (!action) return true;
    const auto main = reinterpret_cast<HWND>(config.window), hwnd = reinterpret_cast<HWND>(target);
    auto top = GetLastActivePopup(main);
    if (top != main && top != hwnd) return false;
    if (GetLastActivePopup(hwnd) != hwnd || (GetWindow(hwnd, GW_OWNER) && GetWindow(hwnd, GW_OWNER) != main)) return false;
    return top == hwnd || GetForegroundWindow() == hwnd || untitled.empty();
}

// Digest the same ordered fields as the caller's validated Qt tree. This
// proof binds controls and layout in addition to the public decision hash.
static bool warningTreeCurrent(QWidget *root, const Json &request, bool action) {
    const auto state = accessibilitySnapshot(root, {{"toolTitle", request.at("title")}, {"withValues", false}, {"maxNodes", 1200}});
    if (!state.value("ok", false) || state.at("hwnd") != request.at("hwnd") || state.at("root").at("name") != request.at("title")
        || state.at("activeModalHwnd") != request.at("hwnd") || state.at("windowEnabled") != true
        || state.at("modalBlocked") != false || state.at("stats").at("truncated") != false) return false;
    Json proof = Json::array();
    unsigned matches = 0, headings = 0;
    for (const auto &n : state.at("nodes")) {
        if (n.at("type") == "Window") return false;
        if (n.at("type") == "TreeItem" && n.at("name") != "") headings++;
        if (action && (n.at("type") == "Button" || n.at("type") == "Pane") && n.at("name") == "Jetzt ignorieren") {
            if (n.at("type") != "Button" || n.at("on") != true || n.at("rid") != request.at("rid") || n.at("aid") != request.at("aid")
                || n.at("w") <= 0 || n.at("h") <= 0) return false;
            matches++;
        }
        proof.push_back(Json::array({n.at("i"), n.at("p"), n.at("d"), n.at("type"), n.at("name"), n.at("on"),
            n.at("aid"), n.at("rid"), n.at("x"), n.at("y"), n.at("w"), n.at("h")}));
    }
    return headings && (!action || matches == 1) && request.at("treeDigest") == warningDigest(proof.dump());
}

static Json qtWarningDialog(QWidget *root, const Json &request, const std::string &op) {
    const auto title = request.at("title").get<std::string>();
    const auto target = request.at("hwnd").get<std::uint64_t>();
    const auto hwnd = reinterpret_cast<HWND>(target);
    const auto dismiss = op == "warning_dismiss";
    if ((op != "warning_capture" && op != "warning_check" && !dismiss) || !target || target == config.window
        || request.at("expectedPid") != GetCurrentProcessId() || request.at("expectedRootHwnd") != config.window
        || title.rfind("Die Prüfung hat ergeben", 0) != 0 || title.size() > 256 || title.find('\0') != std::string::npos
        || !root || root != boundRoot || root->internalWinId() != config.window)
        return noMutationError("stale-window", "The requested warning is not bound to this session");
    Json result = {{"ok", true}, {"pid", GetCurrentProcessId()}, {"mainHwnd", config.window}, {"hwnd", target}, {"title", title}};
    if (op == "warning_check" && request.value("expectClosed", false)) {
        // IsWindow, not visibility: a hidden dialog has not proved closure.
        result["closed"] = IsWindow(hwnd) == FALSE;
        result["warningCheckProtocol"] = 1;
        if (result.at("closed") == true && request.value("readAfter", false)) {
            if (!root->isEnabled() || QApplication::activeModalWidget() || QApplication::activePopupWidget() || !warningWindowSet(0, "", false))
                return error("postcondition-failed", "A follow-up window blocks the case after the warning");
            result["warningCaptureProtocol"] = 1;
            result["readDirty"] = true;
        }
        return result;
    }
    const QPointer<QWidget> dialog = QApplication::activeModalWidget();
    const auto current = [&]() {
        DWORD pid = 0;
        return boundRoot && boundRoot == root && dialog && dialog != root && dialog->isVisible() && dialog->isEnabled()
            && dialog->internalWinId() == target && utf8(dialog->windowTitle()) == title && dialog->thread() == QThread::currentThread()
            && dialog == QApplication::activeModalWidget() && !QApplication::activePopupWidget()
            && !IsIconic(hwnd) && IsWindowEnabled(hwnd) && IsWindowVisible(hwnd)
            && GetWindowThreadProcessId(hwnd, &pid) == GetCurrentThreadId() && pid == GetCurrentProcessId();
    };
    LASTINPUTINFO input{sizeof(LASTINPUTINFO), 0};
    if (!current() || !GetLastInputInfo(&input) || !warningWindowSet(target, title, dismiss))
        return noMutationError("non-topmost-dialog", "The exact Qt warning is not the sole active modal");
    const bool ocr = request.at("ocr").get<bool>();
    std::string imageDigest;
    if (ocr) {
        auto capture = captureWindowPng(hwnd, current);
        if (!capture.value("ok", false)) return capture;
        imageDigest = warningDigest(capture.at("image").get_ref<const std::string &>());
        if (op != "warning_capture" && request.at("imageDigest") != imageDigest)
            return noMutationError("body-fingerprint-mismatch", "The rendered warning changed during verification");
        if (op == "warning_capture") {
            result["image"] = std::move(capture.at("image"));
            result["w"] = capture.at("w"); result["h"] = capture.at("h");
        }
    }
    if (!current() || !warningTreeCurrent(root, request, dismiss) || !current())
        return noMutationError("fingerprint-mismatch", "The warning controls changed during verification");
    result["closed"] = false;
    result["imageDigest"] = imageDigest;
    result["treeDigest"] = request.at("treeDigest");
    result["inputTick"] = input.dwTime;
    if (op == "warning_capture") {
        result["warningCaptureProtocol"] = 1;
        result["readDirty"] = request.at("readDirty").get<bool>();
        result["includeImage"] = request.at("includeImage").get<bool>();
        result["ocr"] = ocr;
        return result;
    }
    if (!dismiss) {
        result["warningCheckProtocol"] = 1;
        return result;
    }
    if (!ocr || request.at("expectedInputTick") != input.dwTime || request.at("button") != "Jetzt ignorieren"
        || (title != "Die Prüfung hat ergeben ..." && title != "Die Prüfung hat ergeben..." && title != "Die Prüfung hat ergeben …"))
        return noMutationError("blocked", "Only the exact passive warning dismissal is supported");
    QPointer<QAbstractButton> button;
    for (auto *candidate : dialog->findChildren<QAbstractButton *>()) {
        if (!candidate->isVisible() || candidate->window() != dialog) continue;
        auto *iface = QAccessible::queryAccessibleInterface(candidate);
        if (!iface || !iface->isValid() || accessibleText(iface->text(QAccessible::Name), true) != "Jetzt ignorieren") continue;
        if (button || request.at("aid") != accessibleText(QAccessibleBridgeUtils::accessibleId(iface))
            || request.at("rid") != accessibleRuntimeId(iface, target))
            return noMutationError("ambiguous", "The passive warning button is not unique");
        button = candidate;
    }
    if (!warningWindowSet(target, title, true) || !current() || !button || !button->isVisible() || !button->isEnabled()
        || button->isDown() || button->isCheckable() || button->signalsBlocked() || button->window() != dialog
        || button->text().remove('&').trimmed() != QStringLiteral("Jetzt ignorieren")
        || !GetLastInputInfo(&input) || request.at("expectedInputTick") != input.dwTime)
        return noMutationError("stale", "The warning or user input changed before dismissal");
    result["warningDismissProtocol"] = 1;
    result["rid"] = request.at("rid");
    result["aid"] = request.at("aid");
    result["button"] = "Jetzt ignorieren";
    if (auto refusal = requireEditMutationPermit(); !refusal.is_null()) return refusal;
    button->click();
    return result;
}
