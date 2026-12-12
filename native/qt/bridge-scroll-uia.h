#pragma once
#include <UIAutomationCoreApi.h>

// Match the worker's control-view walk and ScrollTypes exactly. A visible
// QScrollBar alone does not establish a UIA ScrollPattern on its container.
static const char *scrollContainerType(int type) {
    switch (type) {
    case UIA_PaneControlTypeId: return "Pane";
    case UIA_CustomControlTypeId: return "Custom";
    case UIA_GroupControlTypeId: return "Group";
    case UIA_TableControlTypeId: return "Table";
    case UIA_ListControlTypeId: return "List";
    case UIA_TreeControlTypeId: return "Tree";
    case UIA_DocumentControlTypeId: return "Document";
    default: return nullptr;
    }
}

struct ScrollProperty {
    VARIANT value{};
    ~ScrollProperty() { VariantClear(&value); }
};
static std::string scrollRuntimeId(IUIAutomationElement *element, Json &context) {
    // Match the worker's element-scoped cache and dedicated method. A
    // missing runtime ID cannot prove identity with a Qt snapshot.
    struct RuntimeId {
        SAFEARRAY *value = nullptr;
        ~RuntimeId() { if (value) SafeArrayDestroy(value); }
    } rid;
    ScrollProperty cache;
    stopChecked(element->GetCachedPropertyValue(UIA_RuntimeIdPropertyId, &cache.value), "cached runtime ID");
    context["cachedType"] = cache.value.vt;
    auto *parts = cache.value.vt == (VT_ARRAY | VT_I4) ? cache.value.parray : nullptr;
    if (!parts || parts->rgsabound[0].cElements == 0) {
        stopChecked(element->GetRuntimeId(&rid.value), "scroll runtime ID");
        parts = rid.value;
    }
    if (!parts || SafeArrayGetDim(parts) != 1 || SafeArrayGetElemsize(parts) != sizeof(LONG))
        throw DiscoveryError("state-unknown", "Invalid scroll runtime ID");
    LONG first = 0, last = 0;
    stopChecked(SafeArrayGetLBound(parts, 1, &first), "runtime ID start");
    stopChecked(SafeArrayGetUBound(parts, 1, &last), "runtime ID end");
    const auto length = static_cast<std::int64_t>(last) - first + 1;
    context["length"] = length; context["base"] = first;
    if (length < 2 || length > 16) throw DiscoveryError("scroll-unsupported", "Unexpected runtime ID length");
    std::string text;
    for (LONG offset = 0; offset < length; ++offset) {
        LONG i = first + offset, value = 0;
        stopChecked(SafeArrayGetElement(parts, &i, &value), "runtime ID part");
        if (offset) text += '.';
        text += std::to_string(value);
    }
    return text;
}

static ComPtr<IUnknown> scrollPattern(IUIAutomationElement *element, bool item) {
    ScrollProperty available;
    const auto property = item ? UIA_IsScrollItemPatternAvailablePropertyId : UIA_IsScrollPatternAvailablePropertyId;
    stopChecked(element->GetCachedPropertyValue(property, &available.value), "scroll pattern availability");
    ComPtr<IUnknown> pattern;
    const auto status = element->GetCurrentPattern(item ? UIA_ScrollItemPatternId : UIA_ScrollPatternId, &pattern);
    if (FAILED(status) && status != static_cast<HRESULT>(UIA_E_NOTSUPPORTED))
        throw DiscoveryError("state-unknown", ("Scroll pattern read failed (" + std::to_string(status) + ")").c_str());
    if (available.value.vt != VT_BOOL || (available.value.boolVal != VARIANT_FALSE) != (pattern.Get() != nullptr))
        throw DiscoveryError("state-unknown", ("Inconsistent UIA scroll support (type=" + std::to_string(available.value.vt)
            + ", pattern=" + std::to_string(pattern.Get() != nullptr) + ")").c_str());
    return pattern;
}

static Json scrollValues(ComPtr<IUnknown> &pattern) {
    ComPtr<IUIAutomationScrollPattern> scroll;
    stopChecked(pattern.As(&scroll), "scroll pattern identity");
    BOOL vertical = FALSE, horizontal = FALSE;
    double percent = 0, view = 0;
    stopChecked(scroll->get_CurrentVerticallyScrollable(&vertical), "vertical scrolling");
    stopChecked(scroll->get_CurrentHorizontallyScrollable(&horizontal), "horizontal scrolling");
    stopChecked(scroll->get_CurrentVerticalScrollPercent(&percent), "vertical position");
    stopChecked(scroll->get_CurrentVerticalViewSize(&view), "vertical viewport");
    return {{"vScrollable", vertical != FALSE}, {"hScrollable", horizontal != FALSE}, {"vPercent", percent}, {"vView", view}};
}

template<class Observe>
static Json readBoundControlView(const BridgeConfig &config, const Json &request, Json &context,
    std::size_t limit, PROPERTYID extra, Observe observe) {
    const auto handle = reinterpret_cast<HWND>(config.window);
    const auto deadline = StopClock::now() + std::chrono::milliseconds(request.at("timeoutMs").get<int>());
    StopAutomation client(config.processId, deadline);
    ComPtr<IUIAutomationCondition> controlView;
    stopChecked(client.automation->get_ControlViewCondition(&controlView), "control view");
    stopChecked(client.cache->put_TreeFilter(controlView.Get()), "control filter");
    stopChecked(client.cache->put_AutomationElementMode(AutomationElementMode_Full), "full element mode");
    stopChecked(client.cache->AddProperty(UIA_RuntimeIdPropertyId), "scroll runtime ID cache");
    if (extra) stopChecked(client.cache->AddProperty(extra), "pattern cache");
    ComPtr<IUIAutomationElement> root;
    stopChecked(client.automation->ElementFromHandleBuildCache(handle, client.cache.Get(), &root), "scroll root");
    if (!root) throw DiscoveryError("state-unknown", "Missing scroll root");
    const auto rootItem = client.describe(root);
    context["root"] = rootItem.type; context["children"] = Json::array();
    bool skippedCaption = false;
    std::set<std::string> seen;
    Json order = Json::array();
    const auto walk = [&](auto &&self, IUIAutomationElement *parent, int depth) -> void {
        client.checkTime();
        ComPtr<IUIAutomationElement> child;
        stopChecked(client.walker->GetFirstChildElementBuildCache(parent, client.cache.Get(), &child), "scroll child");
        while (child) {
            client.checkTime();
            if (depth > 16) throw DiscoveryError("scroll-unsupported", "Scroll depth bound exceeded");
            if (seen.size() >= limit) throw DiscoveryError("scroll-unsupported", "Control view node bound exceeded");
            int process = 0, control = 0;
            stopChecked(child->get_CachedProcessId(&process), "scroll owner");
            stopChecked(child->get_CachedControlType(&control), "scroll type");
            if (static_cast<DWORD>(process) != config.processId)
                throw DiscoveryError("ownership", "The scroll tree crossed a process boundary");
            if (!depth && context["children"].size() < 24) context["children"].push_back(control);
            context["index"] = seen.size(); context["depth"] = depth; context["control"] = control;
            // Only native UIA prepends a non-client caption. Skip just that
            // first root child and require a complete one-to-one Qt RID walk.
            if (!depth && order.empty() && control == UIA_TitleBarControlTypeId) {
                if (skippedCaption || rootItem.type != UIA_WindowControlTypeId || rootItem.aid.empty()
                    || (GetWindowLongPtrW(handle, GWL_STYLE) & WS_CAPTION) != WS_CAPTION
                    || client.describe(child).aid.rfind(rootItem.aid + L".", 0) == 0)
                    throw DiscoveryError("scroll-unsupported", "Unverified caption proxy");
                skippedCaption = true;
                ComPtr<IUIAutomationElement> content;
                stopChecked(client.walker->GetNextSiblingElementBuildCache(child.Get(), client.cache.Get(), &content), "caption sibling");
                child = content;
                continue;
            }
            const auto rid = scrollRuntimeId(child.Get(), context);
            if (!seen.insert(rid).second) throw DiscoveryError("scroll-unsupported", "Duplicate scroll runtime identity");
            order.push_back(rid);
            observe(client, child, control, rid);
            self(self, child.Get(), depth + 1);
            client.checkTime();
            ComPtr<IUIAutomationElement> sibling;
            stopChecked(client.walker->GetNextSiblingElementBuildCache(child.Get(), client.cache.Get(), &sibling), "scroll sibling");
            child = sibling;
        }
    };
    walk(walk, root.Get(), 0);
    client.checkTime();
    DWORD pid = 0; StopBstr title;
    stopChecked(root->get_CurrentName(&title.value), "scroll root title");
    if (rootItem.name != title.text() || !GetWindowThreadProcessId(handle, &pid) || pid != config.processId || seen.empty())
        throw DiscoveryError("state-unknown", "The scroll root changed");
    return {{"order", std::move(order)}, {"title", narrow(title.text())}};
}

static Json readScrollPatterns(const BridgeConfig &config, const Json &request, Json &context) {
    const auto target = request.at("targetRid").get<std::string>();
    const auto property = target.empty() ? UIA_IsScrollPatternAvailablePropertyId : UIA_IsScrollItemPatternAvailablePropertyId;
    Json tested = Json::array();
    auto result = readBoundControlView(config, request, context, 4000, property,
        [&](StopAutomation &client, ComPtr<IUIAutomationElement> child, int control, const std::string &rid) {
        const auto *type = scrollContainerType(control);
        if (target.empty() ? type == nullptr : rid != target) return;
        auto pattern = scrollPattern(child.Get(), !target.empty());
        Json item = {{"rid", rid}, {"present", pattern.Get() != nullptr}};
        if (target.empty()) item["type"] = type;
        if (pattern || !target.empty()) {
            const auto element = client.describe(child);
            item["name"] = narrow(element.name); item["aid"] = narrow(element.aid);
        }
        if (pattern && target.empty()) item["values"] = scrollValues(pattern);
        if (pattern && !target.empty()) {
            ComPtr<IUIAutomationScrollItemPattern> scroll;
            stopChecked(pattern.As(&scroll), "scroll item identity");
        }
        tested.push_back(std::move(item));
    });
    result["tested"] = std::move(tested); return result;
}
static void completeScrollProbe(std::vector<BYTE> &response, const BridgeConfig &config) {
    if (response.size() > 1024) return;
    const std::string_view wire(reinterpret_cast<const char*>(response.data()), response.size());
    if (wire.find("\"scrollProbeProtocol\":1,") == std::string_view::npos) return;
    auto result = Json::parse(wire);
    if (!result.value("ok", false) || !result.value("controllerBound", false) || result.value("mutationAttempted", true)
        || result.at("pid") != config.processId || result.at("hwnd") != config.window) return;
    Json context = Json::object();
    try { result["provider"] = readScrollPatterns(config, result, context); }
    catch (const DiscoveryError &error) {
        result["ok"] = false;
        result["code"] = error.kind == "scroll-unsupported" ? error.kind : "scroll-incomplete";
        result["error"] = std::string("Incomplete UI Automation scroll inventory: ") + error.what() + " " + context.dump();
    } catch (const std::exception &) {
        result["ok"] = false; result["code"] = "scroll-incomplete";
        result["error"] = "The bound UI Automation scroll inventory is incomplete";
    }
    auto encoded = result.dump();
    if (encoded.size() > 8 * 1024 * 1024) {
        result.erase("provider");
        result["ok"] = false; result["code"] = "scroll-incomplete";
        result["error"] = "The scroll inventory exceeds the frame bound";
        encoded = result.dump();
    }
    response.assign(encoded.begin(), encoded.end());
}
