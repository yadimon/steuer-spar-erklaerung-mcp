#pragma once
#include <cstring>
#include <functional>
#include <new>

// The case as the vendor model describes it: the whole navigation outline and
// the content of named pages, read without opening any of them, the pages
// that contain a text according to the program's own search, the counters
// behind the program's progress display, the notes the user left on pages, the one
// page change the program's own interface performs, and what the session's
// checker and undo stack currently hold. The loader pins Dm; every read is an
// exported accessor. Only the counters make the program compute: it counts
// its checker messages again, as for its own display. Never keep a node or
// expose a pointer. A page that the program does not offer is not found.
namespace casemodel {
using ByValue = void *(*)(const void *, void *);
using Find = const void *(*)(const void *, const void *, const std::string *);
using ByValueAs = void *(*)(const void *, void *, int);
using Flag = bool (*)(const void *);
using Getter = const void *(*)(const void *);
using VersionPart = std::uint16_t (*)(const void *);
using Has = bool (*)(const void *, const std::string *);
using Trigger = bool (*)(void *, const void *, bool);
using Release = void (*)(void *);
static bool faulted = false;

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
static bool guarded(ByValueAs call, const void *self, void *storage, int format) {
    __try { return call(self, storage, format) == storage; }
    __except (faultOnly(GetExceptionCode())) { return false; }
}
static bool guarded(Getter call, const void *self, const void **value) {
    __try { *value = call(self); return true; }
    __except (faultOnly(GetExceptionCode())) { return false; }
}
static bool guarded(VersionPart call, const void *self, std::uint16_t *value) {
    __try { *value = call(self); return true; }
    __except (faultOnly(GetExceptionCode())) { return false; }
}
static bool guarded(Flag call, const void *self, bool *value) {
    __try { *value = call(self); return true; }
    __except (faultOnly(GetExceptionCode())) { return false; }
}
static bool guarded(Has call, const void *self, const std::string *text, bool *value) {
    __try { *value = call(self, text); return true; }
    __except (faultOnly(GetExceptionCode())) { return false; }
}
// The vendor model keeps its texts in Windows-1252. A text with a character
// outside that set cannot occur in the model and is not searched for; neither
// is one with a control character. A note may be empty and may have lines and
// tabs; the program itself turns every other line end into a line feed.
static bool vendorText(const std::string &utf8, std::string *out, bool note = false) {
    const auto wide = QString::fromUtf8(utf8.data(), static_cast<qsizetype>(utf8.size()));
    if (wide.toUtf8().toStdString() != utf8 || (wide.isEmpty() && !note)) return false;
    for (const QChar unit : wide)
        if (unit.category() == QChar::Other_Control && !(note && (unit == u'\n' || unit == u'\t'))) return false;
    out->clear();
    if (wide.isEmpty()) return true;
    BOOL replaced = FALSE;
    const auto *units = reinterpret_cast<const wchar_t *>(wide.utf16());
    const int size = WideCharToMultiByte(1252, WC_NO_BEST_FIT_CHARS, units, static_cast<int>(wide.size()), nullptr, 0, nullptr, &replaced);
    if (size <= 0 || replaced) return false;
    out->resize(static_cast<std::size_t>(size));
    return WideCharToMultiByte(1252, WC_NO_BEST_FIT_CHARS, units, static_cast<int>(wide.size()), out->data(), size, nullptr, &replaced) == size
        && !replaced;
}
// A model text as UTF-8.
static std::string readableText(const std::string &vendor) {
    if (vendor.empty()) return {};
    const int size = MultiByteToWideChar(1252, 0, vendor.data(), static_cast<int>(vendor.size()), nullptr, 0);
    std::wstring wide(static_cast<std::size_t>(size > 0 ? size : 0), L'\0');
    if (size <= 0 || MultiByteToWideChar(1252, 0, vendor.data(), static_cast<int>(vendor.size()), wide.data(), size) != size)
        throw std::runtime_error("A model text is not readable");
    return QString::fromWCharArray(wide.data(), size).toUtf8().toStdString();
}
// The first word of a vendor object names its class.
static bool classOf(const void *object, const void **table) {
    __try { std::memcpy(table, object, sizeof *table); return true; }
    __except (EXCEPTION_EXECUTE_HANDLER) { return false; }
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
// A vendor value returned into caller storage and released by its own destructor:
// the goto path, which the program keeps in a far smaller stack slot than this
// storage, and the nine-byte variant the undo stack describes itself with.
struct Target {
    alignas(16) unsigned char raw[512] = {};
    Release release = nullptr;
    ~Target() { if (release) release(raw); }
};
}  // namespace casemodel

class CaseModel {
    using Getter = casemodel::Getter;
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
        return owned(outline, navigation, "The vendor model faulted while writing the outline");
    }
    static std::string owned(casemodel::ByValue call, const void *self, const char *fault) {
        alignas(std::string) unsigned char raw[sizeof(std::string)];
        if (!casemodel::guarded(call, self, raw)) throw casemodel::Fault(fault);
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

    static Json adopt(unsigned char *raw) {
        auto *made = std::launder(reinterpret_cast<Json *>(raw));
        Json value = std::move(*made);
        made->~basic_json();
        return value;
    }

    // A vendor object that describes itself as the vendor's variant type, written out as JSON.
    Json variant(casemodel::ByValue describe, const void *object, const char *fault) const {
        const auto written = method<casemodel::ByValueAs>("?asJson@DataType@@QEBA?AV?$basic_json@"
            "Vmap@std@@Vvector@2@V?$basic_string@DU?$char_traits@D@std@@V?$allocator@D@2@@2@_N_J_KNVallocator@2@Uadl_serializer@json_abi_v3_11_2@nlohmann@@"
            "V?$vector@EV?$allocator@E@std@@@2@X@json_abi_v3_11_2@nlohmann@@W4JsonFormat@1@@Z");
        const auto release = method<casemodel::Release>("??1DataType@@QEAA@XZ");
        casemodel::Target value;
        if (!casemodel::guarded(describe, object, value.raw)) throw casemodel::Fault(fault);
        value.release = release;
        alignas(Json) unsigned char raw[sizeof(Json)] = {};
        if (!casemodel::guarded(written, value.raw, raw, 0)) throw casemodel::Fault(fault);
        return adopt(raw);
    }

    // The counters the program's own progress display reads: sections and
    // visited sections, checker messages by kind, notes and marks. They are
    // plain numbers in a small value without a destructor.
    Json summary(const void *navigation) const {
        const auto contextOf = method<Getter>("?getSchemaContext@DMNavigationModel@DMNavigation@@QEBAAEAVDMSchemaContext@@XZ");
        const auto sessionOf = method<Getter>("?getSession@DMSchemaContext@@QEBAAEAVDMSession@@XZ");
        const auto aggregate = method<casemodel::ByValue>("?getAggregatedSessionData@DMSession@@QEAA?AUAggregatedSessionData@1@XZ");
        const auto described = method<casemodel::ByValue>("?asStruct@AggregatedSessionData@DMSession@@QEBA?AVDataType@@XZ");
        const void *context = contextOf(navigation);
        const void *session = context ? sessionOf(context) : nullptr;
        if (!session) throw std::runtime_error("The session is missing");
        alignas(16) unsigned char counters[64] = {};
        if (!casemodel::guarded(aggregate, session, counters)) throw casemodel::Fault("The vendor model faulted while counting the case");
        return variant(described, counters, "The vendor model faulted while describing the case counters");
    }

    // The program's own text search, asked page by page in the order of the
    // outline: it looks at captions and at values, and changes nothing. A whole
    // case takes about as long as the GUI thread may be held at once, so the
    // search stops at `until` and says at which entry the next call continues.
    Json matches(const void *navigation, const void *top, const Json &tree, const std::string &text, std::size_t from,
                 Clock::time_point until, std::size_t *next) const {
        const auto contains = method<casemodel::Has>("?findText@DMNavigationModelElement@DMNavigation@@QEBA_N"
            "AEBV?$basic_string@DU?$char_traits@D@std@@V?$allocator@D@2@@std@@@Z");
        std::string needle;
        if (!casemodel::vendorText(text, &needle)) throw std::runtime_error("The search text is not in the model's character set");
        return pagesWhere(navigation, top, tree, [&](const void *node) {
            bool hit = false;
            if (!casemodel::guarded(contains, node, &needle, &hit)) throw casemodel::Fault("The vendor model faulted while searching a page");
            return hit;
        }, from, &until, next);
    }
    // The pages of the outline, in its order, for which the model answers yes.
    // Entries are counted as the outline lists them; `from` skips those a former
    // call has asked, and past `until` the count of asked entries is left in `next`.
    template <class Asked> Json pagesWhere(const void *navigation, const void *top, const Json &tree, Asked asked, std::size_t from = 0,
                                           const Clock::time_point *until = nullptr, std::size_t *next = nullptr) const {
        Json found = Json::array();
        std::vector<const Json *> open{&tree};
        std::size_t seen = 0;
        while (!open.empty()) {
            const Json &entry = *open.back();
            open.pop_back();
            if (const auto children = entry.find("children"); children != entry.end())
                for (auto child = children->rbegin(); child != children->rend(); ++child) open.push_back(&*child);
            if (seen++ < from) continue;
            // At least one entry is asked per call, so every call moves on.
            if (until && seen > from + 1 && Clock::now() >= *until) { *next = seen - 1; return found; }
            const auto path = entry.at("path").get<std::string>();
            const void *node = nullptr;
            if (!casemodel::validPath(path)) continue;
            if (!casemodel::guarded(find, navigation, top, &path, &node)) throw casemodel::Fault("The vendor model faulted while resolving a path");
            if (node && asked(node)) found.push_back(path);
        }
        return found;
    }

    static const void *required(Getter getter, const void *object) {
        const void *value = nullptr;
        if (!casemodel::guarded(getter, object, &value)) throw casemodel::Fault("The vendor model faulted while reading a reference");
        if (!value) throw std::runtime_error("A case model reference is missing");
        return value;
    }

    const void *dataFile(const void *context) const {
        return required(method<Getter>("?getDataFile@DMSchemaContext@@QEBAAEBVDataFile@@XZ"), context);
    }

    static bool flag(casemodel::Flag getter, const void *object) {
        bool value = false;
        if (!casemodel::guarded(getter, object, &value)) throw casemodel::Fault("The vendor model faulted while reading a flag");
        return value;
    }

    using PageInfo = std::function<Json(const void *)>;

    static std::string pageText(casemodel::ByValue getter, const void *node) {
        const auto value = owned(getter, node, "The vendor model faulted while reading a page text");
        if (value.size() > 512u * 1024) throw std::runtime_error("The page text exceeds the response bound");
        return casemodel::readableText(value);
    }

    // Resolve only the requested getters, once per batch. A reader never outlives the request.
    PageInfo pageInfo(const std::string &info, Json &out) const {
        if (info == "status") {
            out["casePageStatusProtocol"] = 1;
            const auto visited = method<casemodel::Flag>("?getSectionVisited@DMNavigationModelElement@DMNavigation@@QEBA_NXZ");
            const auto ready = method<casemodel::Flag>("?isMarkedAsReady@DMNavigationModelElement@DMNavigation@@QEBA_NXZ");
            const auto unready = method<casemodel::Flag>("?isMarkedAsUnready@DMNavigationModelElement@DMNavigation@@QEBA_NXZ");
            return [=](const void *node) {
                return Json{{"visited", flag(visited, node)}, {"markedReady", flag(ready, node)}, {"markedUnready", flag(unready, node)}};
            };
        }
        if (info == "explanations") {
            out["caseExplanationsProtocol"] = 1;
            const auto possible = method<casemodel::Flag>("?isExplanationPossible@DMNavigationModelElement@DMNavigation@@QEBA_NXZ");
            const auto has = method<casemodel::Flag>("?hasExplanation@DMNavigationModelElement@DMNavigation@@QEBA_NXZ");
            const auto written = method<casemodel::ByValue>("?getExplanation@DMNavigationModelElement@DMNavigation@@QEBA"
                "?AV?$basic_string@DU?$char_traits@D@std@@V?$allocator@D@2@@std@@XZ");
            return [=](const void *node) {
                const bool present = flag(has, node);
                Json item = {{"explanationPossible", flag(possible, node)}, {"hasExplanation", present}};
                if (present) item["explanation"] = pageText(written, node);
                return item;
            };
        }
        if (info == "topics") {
            out["casePageTopicsProtocol"] = 1;
            const auto help = method<casemodel::ByValue>("?getHelpTopicName@DMNavigationModelElement@DMNavigation@@QEBA"
                "?AV?$basic_string@DU?$char_traits@D@std@@V?$allocator@D@2@@std@@XZ");
            const auto guide = method<casemodel::ByValue>("?getRedThreadTopicName@DMNavigationModelElement@DMNavigation@@QEBA"
                "?AV?$basic_string@DU?$char_traits@D@std@@V?$allocator@D@2@@std@@XZ");
            const auto section = method<casemodel::ByValue>("?getSectionName@DMNavigationModelElement@DMNavigation@@QEBA"
                "?AV?$basic_string@DU?$char_traits@D@std@@V?$allocator@D@2@@std@@XZ");
            return [=](const void *node) {
                return Json{{"helpTopic", pageText(help, node)}, {"guideTopic", pageText(guide, node)},
                    {"sectionName", pageText(section, node)}};
            };
        }
        if (info == "activation") {
            out["casePageActivationProtocol"] = 1;
            const auto active = method<casemodel::Flag>("?isActive@DMNavigationModelElement@DMNavigation@@QEBA_NXZ");
            const auto pathActive = method<casemodel::Flag>("?isPathActive@DMNavigationModelElement@DMNavigation@@QEBA_NXZ");
            const auto explicitFilterItem = method<casemodel::Flag>("?isExplicitlySetFilterItem@DMNavigationModelElement@DMNavigation@@QEBA_NXZ");
            const auto deactivatable = method<casemodel::Flag>("?isDeactivatable@DMNavigationModelElement@DMNavigation@@QEBA_NXZ");
            return [=](const void *node) {
                return Json{{"active", flag(active, node)}, {"pathActive", flag(pathActive, node)},
                    {"explicitFilterItem", flag(explicitFilterItem, node)},
                    {"deactivatable", flag(deactivatable, node)}};
            };
        }
        if (info == "filterDetails") {
            out["caseFilterDetailsProtocol"] = 1;
            const auto caption = method<casemodel::ByValue>("?getFilterItemCaption@DMNavigationModelElement@DMNavigation@@QEBA"
                "?AV?$basic_string@DU?$char_traits@D@std@@V?$allocator@D@2@@std@@XZ");
            const auto description = method<casemodel::ByValue>("?getFilterItemDescription@DMNavigationModelElement@DMNavigation@@QEBA"
                "?AV?$basic_string@DU?$char_traits@D@std@@V?$allocator@D@2@@std@@XZ");
            const auto question = method<casemodel::ByValue>("?getFilterItemInterviewQuestion@DMNavigationModelElement@DMNavigation@@QEBA"
                "?AV?$basic_string@DU?$char_traits@D@std@@V?$allocator@D@2@@std@@XZ");
            return [=](const void *node) {
                return Json{{"filterCaption", pageText(caption, node)}, {"filterDescription", pageText(description, node)},
                    {"interviewQuestion", pageText(question, node)}};
            };
        }
        if (info == "pageNotes") {
            out["casePageNotesProtocol"] = 1;
            return [getters = noteAccess()](const void *node) {
                const auto note = noteOf(node, getters);
                Json item = {{"notePossible", note.possible}, {"hasNote", note.present}};
                if (note.present) item["note"] = note.text;
                return item;
            };
        }
        throw std::runtime_error("Unknown page information request");
    }

    // The note the user left on a page. Not every node can carry one.
    struct Note { bool possible = false, present = false; std::string text; };
    struct NoteAccess {
        casemodel::Flag possible, present;
        casemodel::ByValue written;
    };
    NoteAccess noteAccess() const {
        return {method<casemodel::Flag>("?isNotePossible@DMNavigationModelElement@DMNavigation@@QEBA_NXZ"),
                method<casemodel::Flag>("?hasNote@DMNavigationModelElement@DMNavigation@@QEBA_NXZ"),
                method<casemodel::ByValue>("?getNote@DMNavigationModelElement@DMNavigation@@QEBA"
                    "?AV?$basic_string@DU?$char_traits@D@std@@V?$allocator@D@2@@std@@XZ")};
    }
    static Note noteOf(const void *node, const NoteAccess &getters) {
        Note note{flag(getters.possible, node), flag(getters.present, node), {}};
        if (note.present) note.text = casemodel::readableText(owned(getters.written, node, "The vendor model faulted while reading a note"));
        return note;
    }

public:
    // The open page and the note of one page, for the operation on the note window.
    Json noteState(const QModelIndex &first, const std::string &path) const {
        const void *navigation = model(element(first));
        const void *top = navigation ? root(navigation) : nullptr;
        if (!top) throw std::runtime_error("The navigation model is missing");
        Json out = {{"current", Json::parse(text(navigation)).at("selected")}, {"found", false}};
        const void *node = nullptr;
        if (!casemodel::guarded(find, navigation, top, &path, &node)) throw casemodel::Fault("The vendor model faulted while resolving a path");
        if (!node) return out;
        const auto note = noteOf(node, noteAccess());
        out.update({{"found", true}, {"possible", note.possible}, {"present", note.present}, {"text", note.text}});
        return out;
    }

    // The messages the program's checker holds for this case and the steps its
    // undo stack lists. The checker is read the way the program's own window
    // reads it: as it stands, without asking it to check again.
    Json insight(const QModelIndex &first, const Json &request) const {
        const auto contextOf = method<Getter>("?getSchemaContext@DMNavigationModel@DMNavigation@@QEBAAEAVDMSchemaContext@@XZ");
        const void *navigation = required(model, element(first));
        Json out = {{"ok", true}, {"caseInsightProtocol", 1}, {"pid", GetCurrentProcessId()}, {"hwnd", config.window}};
        const auto metadata = request.value("metadata", std::string{});
        if (metadata == "navigationSettings") {
            out["caseNavigationSettingsProtocol"] = 1;
            out["autoActivateOnGoto"] = flag(method<casemodel::Flag>(
                "?getAutoActivateFilterItemsOnGoto@DMNavigationModel@DMNavigation@@QEBA_NXZ"), navigation);
            out["filterItemActiveByDefault"] = flag(method<casemodel::Flag>(
                "?isFilterItemActiveByDefault@DMNavigationModel@DMNavigation@@QEBA_NXZ"), navigation);
            out["availableFilterSet"] = flag(method<casemodel::Flag>(
                "?isAvailableFilterSet@DMNavigationModel@DMNavigation@@QEBA_NXZ"), navigation);
            out["storeCurrentNode"] = flag(method<casemodel::Flag>(
                "?isStoreCurrentNodeToFileActive@DMNavigationModel@DMNavigation@@QEBA_NXZ"), navigation);
            return out;
        }
        const void *context = required(contextOf, navigation);
        if (metadata == "fileStatus") {
            const void *file = dataFile(context);
            out["caseFileStatusProtocol"] = 1;
            out["newFile"] = flag(method<casemodel::Flag>("?isNewFile@DataFile@@QEBA_NXZ"), file);
            out["importedFile"] = flag(method<casemodel::Flag>("?isImportedFile@DataFile@@QEBA_NXZ"), file);
            out["readOnly"] = flag(method<casemodel::Flag>("?isReadOnly@DataFile@@QEBA_NXZ"), file);
        }
        if (metadata == "fileVersion") {
            const auto headerOf = method<Getter>("?getFileHeader@DataFile@@QEBAAEBVDataFileHeader@@XZ");
            const void *header = required(headerOf, dataFile(context));
            const auto part = [&](const char *symbol) {
                std::uint16_t value = 0;
                if (!casemodel::guarded(method<casemodel::VersionPart>(symbol), header, &value))
                    throw casemodel::Fault("The vendor model faulted while reading the file version");
                return value;
            };
            out["caseFileVersionProtocol"] = 1;
            out["majorVersion"] = part("?getMajorVersion@DataFileHeader@@QEBAGXZ");
            out["minorVersion"] = part("?getMinorVersion@DataFileHeader@@QEBAGXZ");
            out["techVersion"] = part("?getTechVersion@DataFileHeader@@QEBAGXZ");
        }
        if (metadata == "contentVersions") {
            const auto sharedOf = method<Getter>("?getSharedSessionData@DMSchemaContext@@QEBAAEBVDMSharedSessionData@@XZ");
            const void *shared = required(sharedOf, context);
            const auto version = [&](const char *symbol) {
                const auto value = owned(method<casemodel::ByValue>(symbol), shared, "The vendor model faulted while reading a version");
                if (value.size() > 64) throw std::runtime_error("A version exceeds the response bound");
                return casemodel::readableText(value);
            };
            out["caseContentVersionsProtocol"] = 1;
            out["contentVersion"] = version("?getContentVersion@DMSharedSessionData@@QEBA"
                "?AV?$basic_string@DU?$char_traits@D@std@@V?$allocator@D@2@@std@@XZ");
            out["ericVersion"] = version("?getElsterEricVersion@DMSharedSessionData@@QEBA"
                "?AV?$basic_string@DU?$char_traits@D@std@@V?$allocator@D@2@@std@@XZ");
        }
        if (request.at("checker").get<bool>()) {
            const auto sessionOf = method<Getter>("?getSession@DMSchemaContext@@QEBAAEAVDMSession@@XZ");
            const auto checkerOf = method<Getter>("?getTaxChecker@DMSession@@QEBAPEBVTaxCheckerModelInterface@TaxChecker@@XZ");
            const auto messages = method<casemodel::ByValue>("?asJson@TaxCheckerModel@TaxChecker@@UEBA?AV?$basic_json@"
                "Vmap@std@@Vvector@2@V?$basic_string@DU?$char_traits@D@std@@V?$allocator@D@2@@2@_N_J_KNVallocator@2@Uadl_serializer@json_abi_v3_11_2@nlohmann@@"
                "V?$vector@EV?$allocator@E@std@@@2@X@json_abi_v3_11_2@nlohmann@@XZ");
            const void *session = sessionOf(context);
            const void *checker = session ? checkerOf(session) : nullptr;
            const void *table = nullptr;
            // The exported implementation is called directly, so the object must be exactly that class.
            if (!checker || !casemodel::classOf(checker, &table)
                || table != static_cast<const void *>(GetProcAddress(dm, "??_7TaxCheckerModel@TaxChecker@@6B@")))
                throw std::runtime_error("The checker model is unavailable");
            alignas(Json) unsigned char raw[sizeof(Json)] = {};
            if (!casemodel::guarded(messages, checker, raw)) throw casemodel::Fault("The vendor model faulted while writing the checker messages");
            out["checker"] = adopt(raw);
        }
        if (request.at("changes").get<bool>()) {
            const auto stackOf = method<Getter>("?getUndoStack@DMSchemaContext@@QEAAAEAVDMUndoStack@@XZ");
            const auto described = method<casemodel::ByValue>("?asStruct@DMUndoStack@@QEBA?AVDataType@@XZ");
            const auto canUndo = method<casemodel::Flag>("?canUndo@DMUndoStack@@QEBA_NXZ");
            const auto canRedo = method<casemodel::Flag>("?canRedo@DMUndoStack@@QEBA_NXZ");
            const void *stack = stackOf(context);
            if (!stack) throw std::runtime_error("The undo stack is missing");
            bool undo = false, redo = false;
            out["changes"] = variant(described, stack, "The vendor model faulted while describing the undo stack");
            if (!casemodel::guarded(canUndo, stack, &undo) || !casemodel::guarded(canRedo, stack, &redo))
                throw casemodel::Fault("The vendor model faulted while reading the undo state");
            out["canUndo"] = undo;
            out["canRedo"] = redo;
        }
        // A strict dump proves UTF-8 before the reply is framed and bounds its size.
        if (out.dump().size() > 8u * 1024 * 1024) throw std::runtime_error("The case insight exceeds the response bound");
        return out;
    }

    Json read(const QModelIndex &first, const Json &request) const {
        // What one call may spend searching: well inside the time the GUI thread is waited for.
        const auto searchUntil = Clock::now() + std::chrono::milliseconds(600);
        const void *navigation = model(element(first));
        if (!navigation) throw std::runtime_error("The navigation model is missing");
        Json out = {{"ok", true}, {"caseModelProtocol", 1}, {"pid", GetCurrentProcessId()}, {"hwnd", config.window}};
        if (request.at("outline").get<bool>()) out["outline"] = Json::parse(text(navigation));
        // Counting makes the program look at its checker again, as its own display does; only on request.
        if (request.value("summary", false)) out["summary"] = summary(navigation);
        const void *top = root(navigation);
        if (!top) throw std::runtime_error("The navigation model has no root");
        const bool notes = request.value("notes", false);
        const auto noteGetters = notes ? noteAccess() : NoteAccess{};
        const auto info = request.contains("pageInfo") ? pageInfo(request.at("pageInfo").get<std::string>(), out) : PageInfo{};
        Json pages = Json::array();
        std::size_t bytes = 0;
        for (const auto &entry : request.at("paths")) {
            const auto path = entry.get<std::string>();
            const void *node = nullptr;
            if (!casemodel::guarded(find, navigation, top, &path, &node)) throw casemodel::Fault("The vendor model faulted while resolving a path");
            if (!node) { pages.push_back({{"path", path}, {"found", false}}); continue; }
            if (info) {
                auto item = info(node);
                item.update({{"path", path}, {"found", true}});
                bytes += item.dump().size();
                if (bytes > 8u * 1024 * 1024) throw std::runtime_error("The requested pages exceed the response bound");
                pages.push_back(std::move(item));
                continue;
            }
            auto value = page(node);
            // A strict dump proves UTF-8 before the reply is framed and bounds its size.
            bytes += value.dump().size();
            if (bytes > 8u * 1024 * 1024) throw std::runtime_error("The requested pages exceed the response bound");
            pages.push_back({{"path", path}, {"found", true}, {"content", std::move(value)}});
            if (!notes) continue;
            const auto note = noteOf(node, noteGetters);
            bytes += note.text.size();
            if (bytes > 8u * 1024 * 1024) throw std::runtime_error("The requested pages exceed the response bound");
            if (note.present) pages.back()["note"] = note.text;
        }
        out["pages"] = std::move(pages);
        if (notes && request.at("outline").get<bool>())
            out["notes"] = pagesWhere(navigation, top, out.at("outline"), [&](const void *node) { return flag(noteGetters.present, node); });
        if (request.contains("text")) {
            const auto from = request.value("searchFrom", std::size_t{0});
            auto next = from;
            out["matches"] = matches(navigation, top, out.at("outline"), request.at("text").get<std::string>(), from, searchUntil, &next);
            if (next != from) out["searchNext"] = next;
        }
        return out;
    }

    // Every page change of the program's own interface is this call: the
    // node's own goto path, handed to the model with the flag cleared.
    Json open(const QModelIndex &first, const Json &request) const {
        // Resolved here, so that reading the model never depends on them.
        const auto gotoPath = method<casemodel::ByValue>("?getGotoPath@DMNavigationModelElement@DMNavigation@@QEBA?AVGotoPath@2@XZ");
        const auto trigger = method<casemodel::Trigger>("?triggerGoto@DMNavigationModel@DMNavigation@@QEAA_NAEBVGotoPath@2@_N@Z");
        const auto release = method<casemodel::Release>("??1GotoPath@DMNavigation@@QEAA@XZ");
        const void *navigation = model(element(first));
        const void *top = navigation ? root(navigation) : nullptr;
        if (!top) throw std::runtime_error("The navigation model is missing");
        const auto current = Json::parse(text(navigation)).at("selected").get<std::string>();
        if (current != request.at("expectedCurrent").get<std::string>())
            return noMutationError("case-model-stale", "Another page is open than the caller observed");
        const auto path = request.at("path").get<std::string>();
        const void *node = nullptr;
        if (!casemodel::guarded(find, navigation, top, &path, &node)) throw casemodel::Fault("The vendor model faulted while resolving a path");
        if (!node) return noMutationError("case-model-not-found", "The program does not offer this page");
        if (path == current) return noMutationError("case-model-current", "The page is already open");
        casemodel::Target target;
        if (!casemodel::guarded(gotoPath, node, target.raw)) throw casemodel::Fault("The vendor model faulted while naming the page");
        target.release = release;
        if (auto refusal = requireEditMutationPermit(); !refusal.is_null()) return refusal;
        const bool accepted = trigger(const_cast<void *>(navigation), target.raw, false);
        return {{"ok", true}, {"dispatch", "case-model-goto"}, {"accepted", accepted}, {"physicalInputUsed", false}};
    }
};

enum class CaseModelRequest { Read, Open, Insight };

// The navigation view's model, as long as the request still names this window and its case.
static QAbstractItemModel *boundCaseModel(QWidget *root, const Json &request) {
    const auto views = root->findChildren<QTreeView *>(QStringLiteral("NavWidgetSSE"));
    auto *model = views.size() == 1 ? views.front()->model() : nullptr;
    auto *window = QAccessible::queryAccessibleInterface(root);
    if (!model || request.at("expectedRootHwnd") != config.window || request.at("expectedPid") != GetCurrentProcessId()
        || model->thread() != QThread::currentThread() || std::strcmp(model->metaObject()->className(), "NavigationViewModel") != 0
        || model->rowCount() < 1 || !window || !window->isValid()
        || accessibleText(window->text(QAccessible::Name)) != request.at("title")) return nullptr;
    return model;
}

static Json caseModel(QWidget *root, const Json &request, CaseModelRequest kind) {
    const bool open = kind == CaseModelRequest::Open;
    using casemodel::faulted;
    const auto refuse = [](const char *code, const char *why) { return noMutationError(code, why); };
    if (faulted) return refuse("case-model-fault", "The vendor model faulted earlier in this session; restart the program before using it again");
    if (open) {
        const auto &path = request.at("path"), &current = request.at("expectedCurrent");
        // The caller names the page it saw as open; the model may also have none.
        if (!path.is_string() || !casemodel::validPath(path.get<std::string>()) || !current.is_string()
            || !(current == "" || casemodel::validPath(current.get<std::string>()))) return refuse("bad-args", "Invalid page path");
        if (!root->isEnabled() || QApplication::activeModalWidget() || QApplication::activePopupWidget())
            return refuse("window-obstructed", "The bound window is disabled or blocked");
    } else if (kind == CaseModelRequest::Insight) {
        if (!request.at("checker").is_boolean() || !request.at("changes").is_boolean()) return refuse("bad-args", "Invalid case insight request");
        if (request.contains("metadata") && ((request.at("metadata") != "fileStatus" && request.at("metadata") != "contentVersions"
            && request.at("metadata") != "fileVersion" && request.at("metadata") != "navigationSettings")
            || request.at("checker") == true || request.at("changes") == true))
            return refuse("bad-args", "Invalid case metadata request");
    } else {
        const auto &paths = request.at("paths");
        if (!request.at("outline").is_boolean() || !paths.is_array() || paths.size() > 64) return refuse("bad-args", "Invalid case model request");
        if (request.contains("pageInfo") && ((request.at("pageInfo") != "status" && request.at("pageInfo") != "explanations"
            && request.at("pageInfo") != "topics" && request.at("pageInfo") != "activation"
            && request.at("pageInfo") != "filterDetails" && request.at("pageInfo") != "pageNotes")
            || request.at("outline") != true
            || paths.empty() || paths.size() > 20 || request.contains("summary") || request.contains("notes") || request.contains("text")))
            return refuse("bad-args", "Invalid page information request");
        for (const auto &path : paths)
            if (!path.is_string() || !casemodel::validPath(path.get<std::string>())) return refuse("bad-args", "Invalid page path");
        for (const char *flag : {"summary", "notes"})
            if (const auto given = request.find(flag); given != request.end() && !given->is_boolean())
                return refuse("bad-args", "Invalid case model request");
        if (const auto text = request.find("text"); text != request.end()) {
            std::string needle;
            if (!text->is_string() || text->get<std::string>().size() > 300 || !request.at("outline").get<bool>()
                || !casemodel::vendorText(text->get<std::string>(), &needle)) return refuse("bad-args", "Invalid search text");
        }
        if (const auto from = request.find("searchFrom"); from != request.end()
            && (!request.contains("text") || !from->is_number_unsigned() || from->get<std::uint64_t>() > 100000))
            return refuse("bad-args", "Invalid search position");
    }
    auto *model = boundCaseModel(root, request);
    if (!model) return refuse("case-model-stale", "The case window or its navigation model changed");
    // Once the page change was dispatched, an error no longer says where the program stands.
    const auto failed = [&](const char *code, const char *why) {
        auto failure = refuse(code, why);
        failure["outcomeUnknown"] = mutationStarted;
        return failure;
    };
    const auto began = Clock::now();
    try {
        const auto first = model->index(0, 0);
        auto result = open ? CaseModel().open(first, request)
            : kind == CaseModelRequest::Insight ? CaseModel().insight(first, request) : CaseModel().read(first, request);
        result["modelMs"] = elapsed(began);
        return result;
    } catch (const casemodel::Fault &fault) {
        faulted = true;
        return refuse("case-model-fault", fault.what());
    } catch (const std::exception &failure) {
        return failed("case-model-unavailable", failure.what());
    } catch (...) {
        // Vendor code may throw its own types; none of them is a result.
        return failed("case-model-unavailable", "The vendor model raised an error");
    }
}
