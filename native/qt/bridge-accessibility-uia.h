#pragma once
#include "bridge-accessibility-descriptor.h"

static Json readAccessibilityProvider(const BridgeConfig &config, const Json &request) {
    Json context = Json::object(), descriptor;
    auto result = readBoundControlView(config, request, context, 5000, 0,
        [&](StopAutomation &client, ComPtr<IUIAutomationElement> element, int type, const std::string &rid) {
            if (request.at("targetRid") != rid) return;
            if (type != UIA_ButtonControlTypeId && type != UIA_MenuItemControlTypeId)
                throw DiscoveryError("stale", "The requested accessibility role changed");
            descriptor = inspectProbeControl(client, element, config, request);
        });
    if (descriptor.is_null()) throw DiscoveryError("stale", "The requested accessibility identity disappeared");
    result["control"] = std::move(descriptor);
    return result;
}

static void completeAccessibilityProbe(std::vector<BYTE> &response, const BridgeConfig &config) {
    if (response.size() > 1024) return;
    const std::string_view wire(reinterpret_cast<const char*>(response.data()), response.size());
    if (wire.find("\"accessibilityProbeProtocol\":1,") == std::string_view::npos) return;
    auto result = Json::parse(wire);
    if (!result.value("ok", false) || !result.value("controllerBound", false) || result.value("mutationAttempted", true)
        || result.at("pid") != config.processId || result.at("hwnd") != config.window) return;
    // The provider exposes physical pixel rectangles. An unaware Win32
    // broker would return scaled coordinates even for the very same RID.
    const auto previous = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    try {
        if (!previous) throw DiscoveryError("probe-unsupported", "The physical accessibility coordinate space is unavailable");
        result["provider"] = readAccessibilityProvider(config, result);
    }
    catch (const DiscoveryError &error) {
        result["ok"] = false;
        result["code"] = error.kind == "scroll-unsupported" ? "probe-unsupported" : error.kind;
        result["error"] = error.what();
    } catch (const std::exception &) {
        result["ok"] = false;
        result["code"] = "probe-incomplete";
        result["error"] = "The bound accessibility evidence is incomplete";
    }
    if (previous && !SetThreadDpiAwarenessContext(previous)) throw std::runtime_error("Accessibility DPI context was not restored");
    const auto encoded = result.dump();
    response.assign(encoded.begin(), encoded.end());
}
