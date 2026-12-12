#pragma once
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Globalization.h>
#include <winrt/Windows.Graphics.Imaging.h>
#include <winrt/Windows.Media.Ocr.h>
#include <winrt/Windows.Security.Cryptography.h>
#include <winrt/Windows.Storage.Streams.h>

// Use the very same Windows decoder, user languages and result.Text as
// ocr-image.ps1. The modal PNG stays in memory in the verified broker.
static Json warningWindowsOcr(const std::string &png, unsigned width, unsigned height) {
    using namespace winrt::Windows;
    struct Apartment {
        Apartment() { winrt::init_apartment(winrt::apartment_type::multi_threaded); }
        ~Apartment() { winrt::uninit_apartment(); }
    } apartment;
    const auto bytes = Security::Cryptography::CryptographicBuffer::DecodeFromBase64String(winrt::to_hstring(png));
    Storage::Streams::InMemoryRandomAccessStream stream;
    if (!bytes.Length() || stream.WriteAsync(bytes).get() != bytes.Length()) throw std::runtime_error("Incomplete warning image");
    stream.Seek(0);
    auto decoder = Graphics::Imaging::BitmapDecoder::CreateAsync(stream).get();
    if (decoder.PixelWidth() != width || decoder.PixelHeight() != height) throw std::runtime_error("Warning image size changed");
    auto bitmap = decoder.GetSoftwareBitmapAsync().get();
    auto engine = Media::Ocr::OcrEngine::TryCreateFromUserProfileLanguages();
    if (!engine) throw std::runtime_error("Language model unavailable");
    const auto result = engine.RecognizeAsync(bitmap).get();
    const auto content = winrt::to_string(result.Text()), language = winrt::to_string(engine.RecognizerLanguage().LanguageTag());
    const auto lines = result.Lines().Size();
    if (content.empty() || content.size() > 262144 || !lines || language.empty()) throw std::runtime_error("Empty or excessive warning text");
    return {{"text", content}, {"language", language}, {"lineCount", lines}};
}

static Json warningProviderNodes(StopAutomation &client, HWND hwnd, const Json &title) {
    stopChecked(client.cache->AddProperty(UIA_RuntimeIdPropertyId), "warning runtime ID");
    const auto tree = client.tree(hwnd);
    if (tree.elements.empty() || narrow(tree.elements.front().name) != title) throw std::runtime_error("Warning UIA root changed");
    Json items = Json::array();
    for (std::size_t i = 1; i < tree.elements.size(); i++) {
        const auto &element = tree.elements[i];
        const char *type = nullptr;
        switch (element.type) {
        case UIA_ButtonControlTypeId: type = "Button"; break;
        case UIA_PaneControlTypeId: type = "Pane"; break;
        case UIA_TreeItemControlTypeId: type = "TreeItem"; break;
        case UIA_TextControlTypeId: type = "Text"; break;
        case UIA_WindowControlTypeId: throw std::runtime_error("Nested warning window");
        default: continue;
        }
        if (element.name.empty()) continue;
        Json idContext = Json::object();
        BOOL enabled = FALSE;
        stopChecked(element.element->get_CachedIsEnabled(&enabled), "warning enabled state");
        items.push_back({{"type", type}, {"name", narrow(element.name)}, {"on", enabled != FALSE},
            {"rid", scrollRuntimeId(element.element.Get(), idContext)}, {"aid", narrow(element.aid)}});
    }
    client.checkTime();
    return items;
}

// The DLL must leave the GUI thread before its UIA provider can answer.
static void completeWarningOcr(std::vector<BYTE> &response, const BridgeConfig &config) {
    const std::string_view wire(reinterpret_cast<const char*>(response.data()), response.size());
    if (wire.find("\"warningCaptureProtocol\":1") == std::string_view::npos) return;
    auto result = Json::parse(wire);
    if (!result.value("ok", false) || !result.value("controllerBound", false) || result.value("mutationAttempted", true)
        || result.at("pid") != config.processId || result.at("mainHwnd") != config.window) return;
    try {
        const auto target = reinterpret_cast<HWND>(result.at("hwnd").get<std::uint64_t>());
        const auto main = reinterpret_cast<HWND>(config.window);
        const auto closed = result.at("closed").get<bool>();
        const auto live = [&]() {
            DWORD pid = 0;
            return GetWindowThreadProcessId(main, &pid) && pid == config.processId
                && (closed ? !IsWindow(target) : GetWindowThreadProcessId(target, &pid) && pid == config.processId && IsWindowVisible(target));
        };
        if (!live()) throw std::runtime_error("Changed warning identity");
        {
            StopAutomation client(config.processId, StopClock::now() + std::chrono::milliseconds(4000));
            if (!closed) result["provider"] = warningProviderNodes(client, target, result.at("title"));
            if (result.at("readDirty") == true) result["dirty"] = client.dirty(main);
            client.checkTime();
        }
        if (!closed && result.at("ocr") == true) {
            result["recognition"] = warningWindowsOcr(result.at("image").get_ref<const std::string &>(),
                result.at("w").get<unsigned>(), result.at("h").get<unsigned>());
            if (result.at("includeImage") != true) result.erase("image");
        }
        ProductWindows scope;
        scope.processes.emplace(config.processId, std::make_unique<Handle>(
            OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, FALSE, config.processId)));
        const auto previousDpi = GetThreadDpiAwarenessContext();
        if (!previousDpi) throw std::runtime_error("Previous DPI context unavailable");
        try { readProductWindows(scope); }
        catch (...) { SetThreadDpiAwarenessContext(previousDpi); throw; }
        if (!SetThreadDpiAwarenessContext(previousDpi)) throw std::runtime_error("DPI context was not restored");
        if (!live()) throw std::runtime_error("Warning identity changed during read");
        result["windows"] = std::move(scope.owned.windows);
        result["providerComplete"] = true;
        auto encoded = result.dump();
        if (encoded.size() > 16 * 1024 * 1024) throw std::runtime_error("Oversized warning result");
        response.assign(encoded.begin(), encoded.end());
    } catch (...) {
        const auto encoded = Json({{"ok", false}, {"id", result.at("id")}, {"code", "dialog-unreadable"},
            {"error", "The bound dialog, UI Automation tree or Windows OCR was incomplete"}, {"controllerBound", true},
            {"mutationAttempted", false}, {"outcomeUnknown", false}}).dump();
        response.assign(encoded.begin(), encoded.end());
    }
}
