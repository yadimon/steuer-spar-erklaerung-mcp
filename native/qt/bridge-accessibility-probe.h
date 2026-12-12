#pragma once
#include "bridge-scroll-probe.h"

// Keep COM in the external broker. The Qt thread only authorizes the
// passive read for the same live main window, title and application PID.
static Json qtAccessibilityProbe(QWidget *root, const Json &request) {
    auto result = qtScrollProbe(root, request);
    if (!result.value("ok", false)) return result;
    const auto target = request.at("targetRid").get<std::string>();
    if (target.rfind("42.", 0) != 0 || target.find_first_not_of("0123456789.-") != std::string::npos
        || !request.at("includePatterns").is_boolean() || !request.at("includeRaw").is_boolean()
        || request.value("includeMsaa", false))
        return noMutationError("bad-args", "Invalid accessibility probe controls");
    result.erase("scrollProbeProtocol");
    result["accessibilityProbeProtocol"] = 1;
    result["includePatterns"] = request.at("includePatterns");
    result["includeRaw"] = request.at("includeRaw");
    return result;
}
