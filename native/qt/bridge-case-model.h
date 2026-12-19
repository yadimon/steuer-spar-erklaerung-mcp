#pragma once
#include <cstring>
#include <new>

// The case as the vendor model describes it: the whole navigation outline and
// the content of named pages, read without opening any of them. The loader
// pins Dm; every call is an exported const accessor. Never keep a node or
// expose a pointer. A page that the program does not offer is not found.
namespace casemodel {
using ByValue = void *(*)(const void *, void *);
using Find = const void *(*)(const void *, const void *, const std::string *);

// Vendor C++ exceptions keep their normal path. A hardware fault inside the
// vendor code is turned into a refusal instead of ending the tax program.
static int faultOnly(unsigned long code) {
    return code == 0xE06D7363ul ? EXCEPTION_CONTINUE_SEARCH : EXCEPTION_EXECUTE_HANDLER;
}
static bool guarded(ByValue call, const void *self, void *storage) {
    __try { return call(self, storage) == storage; }
    __except (faultOnly(GetExceptionCode())) { return false; }
}
static bool guarded(Find call, const void *model, const void *root, const std::string *path, const void **node) {
    __try { *node = call(model, root, path); return true; }
    __except (faultOnly(GetExceptionCode())) { return false; }
}
// Model paths are schema identifiers and record numbers, never free text.
// A page that belongs to one of two persons carries the prefix @(0) or @(1).
static bool validPath(const std::string &path) {
    const std::size_t start = path.size() > 4 && path[0] == '@' && path[1] == '(' && (path[2] == '0' || path[2] == '1') && path[3] == ')' ? 4 : 0;
    if (path.size() < start + 3 || path.size() > 512 || path[start] != '/' || path[start + 1] != '.') return false;
    for (const unsigned char c : path) if (c < 0x21 || c > 0x7E) return false;
    return true;
}
struct Fault : std::runtime_error { using std::runtime_error::runtime_error; };
}  // namespace casemodel

class CaseModel {
    using Getter = const void *(*)(const void *);
    const HMODULE dm = GetModuleHandleW(L"Dm.dll");

    template <class T> T method(const char *symbol) const {
        const auto address = dm ? GetProcAddress(dm, symbol) : nullptr;
        if (!address) throw std::runtime_error("The case model is unavailable");
        return reinterpret_cast<T>(address);
    }

    const Getter model = method<Getter>("?getModel@DMNavigationModelElement@DMNavigation@@QEBAAEBVDMNavigationModel@2@XZ");
    const Getter root = method<Getter>("?getRootElement@DMNavigationModel@DMNavigation@@QEBAPEAVDMNavigationModelElement@2@XZ");
    const casemodel::ByValue outline = method<casemodel::ByValue>(
        "?asJsonString@DMNavigationModel@DMNavigation@@QEBA?AV?$basic_string@DU?$char_traits@D@std@@V?$allocator@D@2@@std@@XZ");
    const casemodel::Find find = method<casemodel::Find>("?findNodeByPath@DMNavigationModel@DMNavigation@@QEBAPEAVDMNavigationModelElement@2@PEAV32@"
        "AEBV?$basic_string@DU?$char_traits@D@std@@V?$allocator@D@2@@std@@@Z");
    // Dialog pages and guide pages alike; the vendor picks by the page's own content type.
    const casemodel::ByValue content = method<casemodel::ByValue>("?getPureContentAsJson@DMNavigationModelElement@DMNavigation@@QEBA?AV?$basic_json@"
        "Vmap@std@@Vvector@2@V?$basic_string@DU?$char_traits@D@std@@V?$allocator@D@2@@2@_N_J_KNVallocator@2@Uadl_serializer@json_abi_v3_11_2@nlohmann@@"
        "V?$vector@EV?$allocator@E@std@@@2@X@json_abi_v3_11_2@nlohmann@@XZ");

    static const void *element(const QModelIndex &index) {
        const auto value = index.data(Qt::UserRole + 1);
        const auto *name = value.metaType().name();
        const void *node = nullptr;
        if (!value.isValid() || !name || std::strcmp(name, "DMNavigation::DMNavigationModelElement*") != 0
            || !value.metaType().flags().testFlag(QMetaType::IsPointer) || value.metaType().sizeOf() != sizeof(node))
            throw std::runtime_error("Unexpected navigation element type");
        std::memcpy(&node, value.constData(), sizeof(node));
        if (!node) throw std::runtime_error("Navigation element is missing");
        return node;
    }

    // Both results are returned by value into caller storage and are released
    // here: the vendor and this bridge share one runtime library and heap.
    std::string text(const void *navigation) const {
        alignas(std::string) unsigned char raw[sizeof(std::string)];
        if (!casemodel::guarded(outline, navigation, raw)) throw casemodel::Fault("The vendor model faulted while writing the outline");
        auto *made = std::launder(reinterpret_cast<std::string *>(raw));
        std::string copy;
        try { copy = *made; } catch (...) { made->~basic_string(); throw; }
        made->~basic_string();
        return copy;
    }
    // The vendor returns the JSON value type this bridge is built with; the
    // loader's pin of Dm is what keeps that true. A node without a page of
    // its own yields no object; the reply then carries null for it.
    Json page(const void *node) const {
        alignas(Json) unsigned char raw[sizeof(Json)];
        std::memset(raw, 0, sizeof raw);
        if (!casemodel::guarded(content, node, raw)) throw casemodel::Fault("The vendor model faulted while writing a page");
        auto *made = std::launder(reinterpret_cast<Json *>(raw));
        Json value = std::move(*made);
        made->~basic_json();
        return value.is_object() ? value : Json(nullptr);
    }

public:
    Json read(const QModelIndex &first, const Json &request) const {
        const void *navigation = model(element(first));
        if (!navigation) throw std::runtime_error("The navigation model is missing");
        Json out = {{"ok", true}, {"caseModelProtocol", 1}, {"pid", GetCurrentProcessId()}, {"hwnd", config.window}};
        if (request.at("outline").get<bool>()) out["outline"] = Json::parse(text(navigation));
        const void *top = root(navigation);
        if (!top) throw std::runtime_error("The navigation model has no root");
        Json pages = Json::array();
        std::size_t bytes = 0;
        for (const auto &entry : request.at("paths")) {
            const auto path = entry.get<std::string>();
            const void *node = nullptr;
            if (!casemodel::guarded(find, navigation, top, &path, &node)) throw casemodel::Fault("The vendor model faulted while resolving a path");
            if (!node) { pages.push_back({{"path", path}, {"found", false}}); continue; }
            auto value = page(node);
            // A strict dump proves UTF-8 before the reply is framed and bounds its size.
            bytes += value.dump().size();
            if (bytes > 8u * 1024 * 1024) throw std::runtime_error("The requested pages exceed the response bound");
            pages.push_back({{"path", path}, {"found", true}, {"content", std::move(value)}});
        }
        out["pages"] = std::move(pages);
        return out;
    }
};

static Json caseModel(QWidget *root, const Json &request) {
    static bool faulted = false;
    const auto refuse = [](const char *code, const char *why) { return noMutationError(code, why); };
    if (faulted) return refuse("case-model-fault", "The vendor model faulted earlier in this session; restart the program before reading it again");
    const auto &paths = request.at("paths");
    if (!request.at("outline").is_boolean() || !paths.is_array() || paths.size() > 64) return refuse("bad-args", "Invalid case model request");
    for (const auto &path : paths)
        if (!path.is_string() || !casemodel::validPath(path.get<std::string>())) return refuse("bad-args", "Invalid page path");
    const auto views = root->findChildren<QTreeView *>(QStringLiteral("NavWidgetSSE"));
    auto *model = views.size() == 1 ? views.front()->model() : nullptr;
    auto *window = QAccessible::queryAccessibleInterface(root);
    if (!model || request.at("expectedRootHwnd") != config.window || request.at("expectedPid") != GetCurrentProcessId()
        || model->thread() != QThread::currentThread() || std::strcmp(model->metaObject()->className(), "NavigationViewModel") != 0
        || model->rowCount() < 1 || !window || !window->isValid()
        || accessibleText(window->text(QAccessible::Name)) != request.at("title"))
        return refuse("case-model-stale", "The case window or its navigation model changed");
    const auto began = Clock::now();
    try {
        auto result = CaseModel().read(model->index(0, 0), request);
        result["modelMs"] = elapsed(began);
        return result;
    } catch (const casemodel::Fault &fault) {
        faulted = true;
        return refuse("case-model-fault", fault.what());
    } catch (const std::exception &failure) {
        return refuse("case-model-unavailable", failure.what());
    } catch (...) {
        // Vendor code may throw its own types; none of them is a result.
        return refuse("case-model-unavailable", "The vendor model raised an error");
    }
}
