#pragma once

// Restrict the projection to the two button roles and their actual Qt hosts.
// Other roles have different value, toggle or selection contracts.
static const char *probeControlName(int type) {
    switch (type) {
    case UIA_ButtonControlTypeId: return "Button";
    case UIA_MenuItemControlTypeId: return "MenuItem";
    case UIA_MenuControlTypeId: return "Menu";
    case UIA_MenuBarControlTypeId: return "MenuBar";
    case UIA_ToolBarControlTypeId: return "ToolBar";
    case UIA_WindowControlTypeId: return "Window";
    default:
        if (const auto name = scrollContainerType(type)) return name;
        throw DiscoveryError("probe-unsupported", "Unprofiled accessibility ancestor");
    }
}

static void checkProbeOwner(StopAutomation &client, IUIAutomationElement *element) {
    client.checkTime();
    int pid = 0;
    stopChecked(element->get_CurrentProcessId(&pid), "probe ownership");
    if (static_cast<DWORD>(pid) != client.pid) throw DiscoveryError("ownership", "The accessibility probe crossed a process boundary");
}

// GetSupportedPatterns in the Windows PowerShell UIAutomationClient tests
// these identifiers in this order. Framework clients do not expose the COM
// LegacyIAccessible pattern. Never infer support from the role alone.
static void inspectProbePatterns(StopAutomation &client, IUIAutomationElement *element, Json &record) {
    for (const int id : {10000, 10001, 10002, 10003, 10004, 10005, 10006, 10007, 10008, 10009, 10010,
        10011, 10012, 10013, 10014, 10015, 10016, 10017, 10021, 10020, 10019}) {
        client.checkTime();
        ComPtr<IUnknown> pattern;
        const auto hr = element->GetCurrentPattern(id, &pattern);
        if (hr == static_cast<HRESULT>(UIA_E_NOTSUPPORTED) && !pattern) continue;
        stopChecked(hr, "accessible pattern query");
        if (!pattern) continue;
        record["patternIds"].push_back(id);
        if (id == UIA_ValuePatternId) {
            ComPtr<IUIAutomationValuePattern> value; StopBstr text;
            stopChecked(pattern.As(&value), "value pattern identity");
            stopChecked(value->get_CurrentValue(&text.value), "value pattern text");
            record["valueText"] = narrow(text.text());
        } else if (id == UIA_TextPatternId) {
            ComPtr<IUIAutomationTextPattern> text; ComPtr<IUIAutomationTextRange> range;
            stopChecked(pattern.As(&text), "text pattern identity");
            stopChecked(text->get_DocumentRange(&range), "text range");
            if (!range) throw DiscoveryError("state-unknown", "Document range unavailable");
            StopBstr contents;
            stopChecked(range->GetText(4097, &contents.value), "document text");
            record["documentText"] = narrow(contents.text());
        }
    }
}

// Ask the provider for the actual ancestry, including the root HWND. Do not
// construct it from Qt paths or return names and values for ancestor nodes.
static Json inspectProbeAncestry(StopAutomation &client, ComPtr<IUIAutomationElement> element, const BridgeConfig &config) {
    const auto limit = std::min(client.deadline, StopClock::now() + std::chrono::seconds(2));
    ComPtr<IUIAutomationCacheRequest> identity;
    stopChecked(client.automation->CreateCacheRequest(&identity), "parent identity cache");
    stopChecked(identity->put_TreeScope(TreeScope_Element), "parent scope");
    stopChecked(identity->AddProperty(UIA_RuntimeIdPropertyId), "parent identity");
    Json nodes = Json::array(), context = Json::object();
    std::set<std::string> seen;
    for (int depth = 0; depth < 32 && element; ++depth) {
        if (StopClock::now() >= limit) throw DiscoveryError("state-unknown", "Parent deadline exceeded");
        checkProbeOwner(client, element.Get());
        StopBstr aid;
        UIA_HWND handle = nullptr;
        int type = 0;
        stopChecked(element->get_CurrentAutomationId(&aid.value), "parent automation ID");
        stopChecked(element->get_CurrentControlType(&type), "parent role");
        stopChecked(element->get_CurrentNativeWindowHandle(&handle), "parent window");
        const auto rid = scrollRuntimeId(element.Get(), context);
        if (!seen.insert(rid).second || aid.text().empty() || aid.text().size() > 2048)
            throw DiscoveryError("probe-unsupported", "Incomplete parent identity");
        const auto nativeHandle = static_cast<std::int32_t>(reinterpret_cast<std::uintptr_t>(handle));
        nodes.push_back({{"depth", depth}, {"rid", rid}, {"aid", narrow(aid.text())}, {"type", probeControlName(type)},
            {"processId", client.pid}, {"nativeWindowHandle", nativeHandle}});
        if (type == UIA_WindowControlTypeId) {
            if (reinterpret_cast<std::uintptr_t>(handle) != config.window || StopClock::now() >= limit)
                throw DiscoveryError("ownership", "The accessible parent window is not the bound root");
            return nodes;
        }
        ComPtr<IUIAutomationElement> parent;
        stopChecked(client.walker->GetParentElementBuildCache(element.Get(), identity.Get(), &parent), "accessible parent");
        element = parent;
    }
    throw DiscoveryError("probe-unsupported", "The control-view ancestry did not reach the bound main window");
}

static Json inspectProbeControl(StopAutomation &client, ComPtr<IUIAutomationElement> target,
    const BridgeConfig &config, const Json &request) {
    auto *element = target.Get();
    checkProbeOwner(client, element);
    BOOL password = TRUE;
    stopChecked(element->get_CurrentIsPassword(&password), "protected control");
    if (password) throw DiscoveryError("blocked", "Protected controls cannot be inspected");
    Json record = {{"patternIds", Json::array()}, {"rawLeaf", nullptr}};
    if (request.at("includeRaw") == true) {
        ComPtr<IUIAutomationTreeWalker> raw;
        ComPtr<IUIAutomationElement> child;
        stopChecked(client.automation->get_RawViewWalker(&raw), "raw view");
        stopChecked(raw->GetFirstChildElement(element, &child), "raw child");
        if (child) throw DiscoveryError("probe-unsupported", "Raw descendants require the full worker view");
        record["rawLeaf"] = true;
    }
    const auto cached = client.describe(target);
    if (request.at("includePatterns") == true) inspectProbePatterns(client, element, record);
    StopBstr name, help, status, localized;
    BOOL enabled = FALSE, offscreen = FALSE, focusable = FALSE, focused = FALSE;
    RECT rect{};
    checkProbeOwner(client, element);
    stopChecked(element->get_CurrentName(&name.value), "probe name");
    stopChecked(element->get_CurrentHelpText(&help.value), "probe help");
    stopChecked(element->get_CurrentItemStatus(&status.value), "probe item status");
    stopChecked(element->get_CurrentLocalizedControlType(&localized.value), "probe localized role");
    stopChecked(element->get_CurrentBoundingRectangle(&rect), "probe rectangle");
    stopChecked(element->get_CurrentIsOffscreen(&offscreen), "probe visibility");
    stopChecked(element->get_CurrentIsKeyboardFocusable(&focusable), "probe keyboard focusability");
    stopChecked(element->get_CurrentHasKeyboardFocus(&focused), "probe keyboard focus");
    stopChecked(element->get_CurrentIsEnabled(&enabled), "probe enabled state");
    if (rect.right <= rect.left || rect.bottom <= rect.top) throw DiscoveryError("probe-unsupported", "No visible target rectangle");
    auto ancestors = inspectProbeAncestry(client, target, config);
    if (ancestors.front().at("rid") != request.at("targetRid") || cached.name != name.text()
        || ancestors.front().at("aid") != narrow(cached.aid) || ancestors.front().at("type") != probeControlName(cached.type))
        throw DiscoveryError("stale", "Accessible target changed during inspection");
    record["ancestors"] = std::move(ancestors);
    record["name"] = narrow(name.text()); record["helpText"] = narrow(help.text());
    record["itemStatus"] = narrow(status.text()); record["localizedType"] = narrow(localized.text());
    record["enabled"] = enabled != FALSE; record["offscreen"] = offscreen != FALSE;
    record["keyboardFocusable"] = focusable != FALSE; record["hasKeyboardFocus"] = focused != FALSE;
    record["rect"] = {{"x", rect.left}, {"y", rect.top}, {"w", std::int64_t(rect.right) - rect.left}, {"h", std::int64_t(rect.bottom) - rect.top}};
    return record;
}
