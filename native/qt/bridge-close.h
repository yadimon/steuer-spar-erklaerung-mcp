#pragma once
#include "bridge-close-settle.h"

// Visible close never removes a marker or escalates WM_CLOSE to termination.
static Json visibleCloseWindows(HDESK desktop, DWORD pid) {
    StatusWindows state{pid};
    const auto collect = [](HWND window, LPARAM raw) -> BOOL {
        DWORD owner = 0;
        if (!GetWindowThreadProcessId(window, &owner) || owner != reinterpret_cast<StatusWindows *>(raw)->pid) return TRUE;
        return collectStatusWindow(window, raw);
    };
    if (!EnumDesktopWindows(desktop, collect, reinterpret_cast<LPARAM>(&state)) || !state.failure.empty()) throw WindowInventoryError();
    Json peers = Json::array();
    for (auto &window : state.windows) {
        const auto cls = window.at("cls").get<std::string>();
        if (cls == "SysShadow" || ((cls.rfind("UAC ", 0) == 0 || cls.rfind("UAC_", 0) == 0)
            && window.at("w") <= 80 && window.at("h") <= 80)) continue;
        window["owner"] = reinterpret_cast<std::uint64_t>(GetWindow(stopHwnd(window), GW_OWNER));
        peers.push_back(window);
    }
    return peers;
}

// One level per step excludes unrelated or cyclic provider subtrees.
static ComPtr<IUIAutomationElement> visibleCloseChild(StopAutomation &client, IUIAutomationElement *parent,
    const std::wstring &wanted, int type) {
    client.checkTime();
    VARIANT value{}; value.vt = VT_BSTR;
    value.bstrVal = SysAllocStringLen(wanted.data(), static_cast<UINT>(wanted.size()));
    if (!value.bstrVal) throw DiscoveryError("state-unknown", "Save selector unavailable");
    ComPtr<IUIAutomationCondition> match;
    const auto created = client.automation->CreatePropertyCondition(UIA_AutomationIdPropertyId, value, &match);
    VariantClear(&value); stopChecked(created, "save selector");
    ComPtr<IUIAutomationElementArray> matches;
    stopChecked(parent->FindAllBuildCache(TreeScope_Children, match.Get(), client.cache.Get(), &matches), "close save lookup");
    int count = 0;
    if (!matches || FAILED(matches->get_Length(&count)) || count != 1)
        throw DiscoveryError("state-unknown", "Save toolbar or button identity is ambiguous");
    ComPtr<IUIAutomationElement> child;
    stopChecked(matches->GetElement(0, &child), "close save control");
    if (!child) throw DiscoveryError("state-unknown", "Missing save control");
    const auto current = client.describe(child);
    if (current.aid != wanted || current.type != type) throw DiscoveryError("state-unknown", "Save identity changed");
    return child;
}
static bool visibleCloseDirty(StopAutomation &client, HWND hwnd) {
    ComPtr<IUIAutomationElement> root;
    stopChecked(client.automation->ElementFromHandleBuildCache(hwnd, client.cache.Get(), &root), "close root");
    if (!root) throw DiscoveryError("state-unknown", "No close root");
    const auto window = client.describe(root);
    if (window.aid.empty() || window.type != UIA_WindowControlTypeId) throw DiscoveryError("state-unknown", "Unknown close root");
    const auto toolbar = visibleCloseChild(client, root.Get(), window.aid + L".MainToolBar", UIA_ToolBarControlTypeId);
    const auto button = visibleCloseChild(client, toolbar.Get(), window.aid + L".MainToolBar.tb_sichern", UIA_ButtonControlTypeId);
    BOOL enabled = FALSE;
    stopChecked(button->get_CurrentIsEnabled(&enabled), "save state");
    return enabled != FALSE;
}

static std::size_t visibleDiscardChoice(const StopTree &tree, const Json &dialog) {
    if (stopBlockedTree(tree, dialog)) throw DiscoveryError("blocked", "A transmission prompt cannot be answered");
    bool question = false, affirmative = false; int choices = 0;
    for (const auto &item : tree.elements) {
        if (item.type == UIA_TextControlTypeId && item.name.find(L'?') != std::wstring::npos) {
            const auto text = stopNormalized(item.name);
            if (text.find(L"speichern") != std::wstring::npos || text.find(L"gespeichert") != std::wstring::npos) question = true;
        }
        if (item.type != UIA_ButtonControlTypeId || !item.enabled) continue;
        if (stopEqual(item.name, L"Nein") || stopEqual(item.name, L"Nicht speichern") || stopEqual(item.name, L"Verwerfen")) ++choices;
        if (stopEqual(item.name, L"Ja") || stopEqual(item.name, L"Speichern")) affirmative = true;
    }
    const auto button = stopDiscardButton(tree);
    if (!question || !affirmative || choices != 1 || !button || tree.elements[*button].type != UIA_ButtonControlTypeId)
        throw DiscoveryError("dialog-open", "No exact save question with a unique discard choice");
    return *button;
}

static Json nativeVisibleClose(const Json &request) {
    Json result = {{"ok", false}, {"closeProtocol", 1}, {"loaderBuildIdentity", SSE_BRIDGE_BUILD_PREFIX SSE_BRIDGE_SOURCE_DIGEST},
        {"mutationAttempted", false}, {"closeRequested", false}, {"killed", false}, {"wasHung", false},
        {"stillRunning", nullptr}, {"speichernAntwort", nullptr}, {"sollteSpeichern", false}, {"hwnd", request.at("hwnd")}};
    try {
        const auto hwnd = stopHwnd(request);
        const bool discard = request.at("discardChanges").get<bool>(), force = request.at("force").get<bool>();
        result["discardChanges"] = discard;
        if (!hwnd || request.value("save", false) || (force && !discard) || request.contains("desktop"))
            throw DiscoveryError("bad-args", "Invalid visible close arguments");
        const auto now = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
        const auto ms = request.at("deadlineUnixMs").get<std::int64_t>() - now;
        if (ms < 1 || ms > 120000) throw DiscoveryError("native-deadline", "Invalid close deadline");
        const auto deadline = StopClock::now() + std::chrono::milliseconds(ms);
        StatusControllerLease lease;
        const auto marker = launchPath(request, "markerPath");
        const auto desktop = GetThreadDesktop(GetCurrentThreadId());
        wchar_t current[256]{};
        DWORD size = 0, pid = 0;
        if (!GetUserObjectInformationW(desktop, UOI_NAME, current, sizeof(current), &size)
            || _wcsicmp(current, L"Default") || !readNativeMarker(marker).value.is_null())
            throw DiscoveryError("ownership", "The visible desktop is not available");
        if (!GetWindowThreadProcessId(hwnd, &pid) || !pid) throw DiscoveryError("stale-window", "Main window no longer exists");
        if (request.contains("pid") && request.at("pid") != pid) throw DiscoveryError("ownership", "Window and PID differ");
        verifyRequestedProfile(request, false);
        Handle process(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, FALSE, pid));
        auto bound = request; bound["pid"] = pid;
        const auto identity = discoverBinding(bound);
        const auto image = launchPath(request, "expectedImage");
        Handle executable(CreateFileW(image.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr));
        if (sha256(image) != SSE_NATIVE_EXE_SHA256) throw DiscoveryError("unsupported-version", "Unsupported close product build");
        const auto parent = parentProcessId(); Handle controller(OpenProcess(SYNCHRONIZE, FALSE, parent));
        if (!parent || parentProcessId() != parent) throw DiscoveryError("ownership", "Close controller changed");
        const auto guard = [&](int reserve) {
            stopLiveHandle(process.value); stopLiveHandle(controller.value);
            if (StopClock::now() + std::chrono::milliseconds(reserve) >= deadline)
                throw DiscoveryError("native-deadline", "Not enough time for a verified close");
            DWORD live = 0;
            if (!readNativeMarker(marker).value.is_null() || !GetWindowThreadProcessId(hwnd, &live) || live != pid)
                throw DiscoveryError("ownership", "Close target changed");
            if (!request.contains("pid")) {
                const auto mains = nativeMainWindows(image, L"Qt692QWindowIcon");
                if (mains.size() != 1 || stopHwnd(mains.front()) != hwnd || mains.front().at("pid") != pid)
                    throw DiscoveryError("ambiguous", "Closing one of several SSE instances requires an explicit PID");
            }
        };
        guard(6000);
        const auto windows = visibleCloseWindows(desktop, pid);
        const auto main = std::find_if(windows.begin(), windows.end(), [hwnd](const auto &w) { return stopHwnd(w) == hwnd; });
        if (main == windows.end() || !stopMain(*main) || main->at("cls") != "Qt692QWindowIcon" || GetWindow(hwnd, GW_OWNER)
            || GetWindowTextLengthW(hwnd) >= 511 || IsIconic(hwnd)) throw DiscoveryError("ownership", "No exact visible SSE main window");
        result["pid"] = pid; result["creationTime"] = identity.at("creationTime"); result["stillRunning"] = true;
        const bool hung = main->at("hung") == true; result["wasHung"] = hung;
        // The worker's nonmodal 'tips' never gets a separate close or answer.
        if (windows.size() != 1) {
            const auto &tips = windows.front() == *main ? windows.back() : windows.front();
            if (windows.size() != 2 || force || hung || tips.at("hung") == true || tips.at("minimiert") == true
                || (tips.at("cls") != "Qt692QWindowIcon" && tips.at("cls") != "Qt692QWindow")
                || tips.at("title") != "Steuer-Spar-Tipps" || tips.at("owner") != request.at("hwnd")
                || tips.at("w") <= 0 || tips.at("h") <= 0 || tips.at("w") > 850 || tips.at("h") > 650)
                throw DiscoveryError("close-unsupported", "Additional windows require the full worker inventory");
            result["tipsVerified"] = true;
        }
        if (force || hung) {
            if (!discard) throw DiscoveryError("confirmation-required", "A hung process requires discardChanges=true");
            Handle terminate(OpenProcess(PROCESS_TERMINATE, FALSE, pid));
            if (visibleCloseWindows(desktop, pid) != windows) throw DiscoveryError("state-unknown", "Close inventory changed");
            guard(5500);
            result["mutationAttempted"] = true;
            if (!TerminateProcess(terminate.value, 1)) throw DiscoveryError("postcondition-failed", "Explicit termination was refused");
            if (!stopExited(process.value, 5000)) throw DiscoveryError("postcondition-failed", "Termination was not confirmed");
            result["killed"] = true;
        } else {
            if (!IsWindowEnabled(hwnd)) throw DiscoveryError("dialog-open", "A dialog is blocking the main window");
            StopAutomation uia(pid, std::min(deadline, StopClock::now() + std::chrono::seconds(6)));
            const auto dirty = visibleCloseDirty(uia, hwnd);
            result["unsavedChanges"] = dirty;
            if (dirty && !discard) throw DiscoveryError("confirmation-required", "Unsaved changes require sse_save or discardChanges=true");
            if (visibleCloseDirty(uia, hwnd) != dirty || visibleCloseWindows(desktop, pid) != windows || !IsWindowEnabled(hwnd))
                throw DiscoveryError("state-unknown", "Close window or save state changed");
            guard(6000);
            result["mutationAttempted"] = true;
            if (!PostMessageW(hwnd, WM_CLOSE, 0, 0)) throw DiscoveryError("state-unknown", "Close submission failed");
            result["closeRequested"] = true;
            const auto limit = std::min(deadline, StopClock::now() + std::chrono::seconds(20));
            std::set<HWND> answered;
            CloseSettle<Json> settle;
            DWORD pause = 100;
            while (!stopExited(process.value, pause)) {
                pause = 100;
                if (StopClock::now() > limit) throw DiscoveryError("postcondition-failed", "The process did not exit after WM_CLOSE");
                Json open; try { open = visibleCloseWindows(desktop, pid); }
                catch (const WindowInventoryError &) { continue; }
                // The passive tips window stays beside a save question and is never itself a question.
                const auto added = [&](const auto &w) {
                    return stopHwnd(w) != hwnd && std::find(windows.begin(), windows.end(), w) == windows.end();
                };
                if (std::none_of(open.begin(), open.end(), added)) { settle.reset(); continue; }
                if (stopExited(process.value)) break;
                const auto dialog = std::find_if(open.begin(), open.end(), added);
                // An answered question may stay visible for a moment beside its re-enabled main window.
                if (dialog != open.end() && answered.count(stopHwnd(*dialog))) { settle.reset(); continue; }
                const bool blocked = !IsWindowEnabled(hwnd), ready = dialog != open.end() && IsWindowEnabled(stopHwnd(*dialog));
                if (!settle.admit({{"windows", open}, {"mainBlocked", blocked}, {"dialogReady", ready}})) { pause = 30; continue; }
                // The product also asks to save changed settings while its save button is off; discard covers both questions.
                if (dialog == open.end() || !discard || std::count_if(open.begin(), open.end(), added) != 1
                    || std::find(open.begin(), open.end(), *main) == open.end()
                    || IsWindowEnabled(hwnd) || GetWindow(stopHwnd(*dialog), GW_OWNER) != hwnd || !IsWindowEnabled(stopHwnd(*dialog)))
                    throw DiscoveryError("dialog-open", "A new window requires a fresh sse_dialog_list reading");
                if (answered.size() >= 3) throw DiscoveryError("dialog-open", "Save question limit reached");
                uia.deadline = std::min(limit, StopClock::now() + std::chrono::seconds(4));
                const auto initial = uia.tree(stopHwnd(*dialog));
                const auto choice = visibleDiscardChoice(initial, *dialog);
                const auto fresh = uia.tree(stopHwnd(*dialog));
                if (initial.state != fresh.state || visibleDiscardChoice(fresh, *dialog) != choice)
                    throw DiscoveryError("state-unknown", "The save question changed");
                const auto pattern = uia.invokePattern(fresh.elements[choice]);
                if (visibleCloseWindows(desktop, pid) != open || IsWindowEnabled(hwnd) || GetWindow(stopHwnd(*dialog), GW_OWNER) != hwnd)
                    throw DiscoveryError("state-unknown", "Close dialog identity changed");
                guard(2000); answered.insert(stopHwnd(*dialog));
                stopChecked(pattern->Invoke(), "discard invocation");
                settle.reset();
                result["speichernAntwort"] = narrow(fresh.elements[choice].name);
            }
        }
        result["ok"] = true; result["stillRunning"] = false;
    } catch (const DiscoveryError &error) {
        result["kind"] = error.kind; result["error"] = error.what();
    } catch (const std::exception &) {
        result["kind"] = "state-unknown"; result["error"] = "Visible close identity or state could not be established";
    }
    result["outcomeUnknown"] = result.at("mutationAttempted") == true && result.at("ok") != true;
    if (result.at("outcomeUnknown") == true && result.at("kind") != "dialog-open") result["stillRunning"] = nullptr;
    return result;
}
