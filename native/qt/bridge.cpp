#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <psapi.h>
#include <sddl.h>
#include <shellapi.h>
#include <QtWidgets/QApplication>
#include <QtWidgets/QWidget>
#include <QtWidgets/QAbstractItemView>
#include <QtWidgets/QTreeView>
#include <QtWidgets/QTableView>
#include <QtWidgets/QListView>
#include <QtWidgets/QLineEdit>
#include <QtWidgets/QLabel>
#include <QtWidgets/QAbstractButton>
#include <QtWidgets/QComboBox>
#include <QtWidgets/QAbstractSpinBox>
#include <QtWidgets/QPlainTextEdit>
#include <QtGui/QAction>
#include <QtCore/QPointer>
#include <QtCore/QAbstractItemModel>
#include <QtCore/QElapsedTimer>
#include <QtCore/QThread>
#include <QtCore/QVariant>
#include <QtCore/QMetaMethod>
#include <QtCore/QCryptographicHash>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <mutex>
#include <memory>
#include <stdexcept>
#include <unordered_map>
#include <vector>
#include "bridge-protocol.h"
#include "bridge-identity.h"
#include <nlohmann/json.hpp>

extern "C" __declspec(dllexport) const char BridgeBuildIdentity[] = SSE_BRIDGE_BUILD_PREFIX SSE_BRIDGE_SOURCE_DIGEST;
static_assert(sizeof(BridgeBuildIdentity) == BRIDGE_BUILD_ID_SIZE);

using Json = nlohmann::json;
using Clock = std::chrono::steady_clock;
#include "bridge-edit-trace.h"
#include "bridge-dispatch-fence.h"
static std::atomic<bool> started{false};
static std::mutex startMutex;
static std::atomic<int> activeGuiRequests{0};
static std::atomic<std::uint64_t> generation{0};
static std::uint64_t guiGeneration = 0;
static std::atomic<bool> recoveryRequired{false};
static std::atomic<std::uint64_t> nextMutationReceipt{1};
static BridgeConfig config;
static std::unordered_map<std::uint64_t, QPointer<QObject>> objects;
static std::unordered_map<QObject*, std::uint64_t> ids;
static std::uint64_t nextId = 1;
static QPointer<QWidget> boundRoot;
static bool rootResolved = false;
static constexpr DWORD MAX_FRAME = 16 * 1024 * 1024;
#include "bridge-window-context.h"
#include "bridge-exit-wait.h"
static std::atomic<bool> exitWaitRequested{false};
static std::atomic<bool> exitWaitArmed{false};
static const std::uint8_t *exitWaitFlag() {
    const auto *base = reinterpret_cast<const std::uint8_t*>(GetModuleHandleW(nullptr));
    const auto *nt = reinterpret_cast<const IMAGE_NT_HEADERS64*>(base + reinterpret_cast<const IMAGE_DOS_HEADER*>(base)->e_lfanew);
    exitWait::Span code, data;
    int codeSections = 0, dataSections = 0;
    const auto *section = IMAGE_FIRST_SECTION(nt);
    for (WORD i = 0; i < nt->FileHeader.NumberOfSections; ++i, ++section) {
        const exitWait::Span span{base + section->VirtualAddress, section->Misc.VirtualSize};
        if (section->Characteristics & IMAGE_SCN_MEM_EXECUTE) { code = span; ++codeSections; }
        else if (!std::memcmp(section->Name, ".data\0\0\0", 8) && (section->Characteristics & IMAGE_SCN_MEM_WRITE)) { data = span; ++dataSections; }
    }
    return codeSections == 1 && dataSections == 1 ? exitWait::locate(code, data) : nullptr;
}
// Only the end of the event loop sets the flag: from then on the exit can no longer be cancelled.
static void armExitWaitAbort() {
    auto *app = QCoreApplication::instance();
    if (!app || exitWaitRequested.exchange(true)) return;
    auto *flag = const_cast<std::uint8_t*>(exitWaitFlag());
    if (!flag) return;
    QMetaObject::invokeMethod(app, [app, flag] {
        if (QObject::connect(app, &QCoreApplication::aboutToQuit, app, [flag] { *static_cast<volatile std::uint8_t*>(flag) = 1; }))
            exitWaitArmed = true;
    }, Qt::QueuedConnection);
}
struct NativeSession {
    HANDLE pipe = INVALID_HANDLE_VALUE;
    HANDLE owner = nullptr;
    BridgeConfig binding;
    std::atomic<bool> released{false};
    std::atomic<bool> uncertainMutation{false};
    std::atomic<std::uint64_t> pendingReceipt{0};
    ~NativeSession() {
        if (pipe != INVALID_HANDLE_VALUE) CloseHandle(pipe);
        if (owner) CloseHandle(owner);
    }
};
static bool ownerAlive(const std::shared_ptr<NativeSession> &session) {
    return !session->released && WaitForSingleObject(session->owner, 0) == WAIT_TIMEOUT;
}
// Share the always-fenced set between classification and GUI dispatch. The
// accessibility operation selects its fence by the validated action below.
static bool alwaysFenced(const std::string &op) {
    return op == "profiled_row_mutation" || op == "menu_trigger" || op == "warning_dismiss"
        || op == "page_scroll" || op == "tree_scroll" || op == "combo_select" || op == "navigation_go" || op == "navigation_reveal"
        || op == "menu_open" || op == "menu_close" || op == "auxiliary_close" || op == "file_dialog_open"
        || op == "checker_expand" || op == "checker_collapse" || op == "web_link_activate" || op == "case_goto" || op == "case_note";
}
static bool isMutation(const std::string &op) {
    return alwaysFenced(op) || op == "table_set_cell" || op == "field_set_value" || op == "select_navigation" || op == "save_disposable"
        || op == "accessibility_action" || op == "table_focus_only" || op == "table_position_number";
}
static thread_local const NativeSession *guiSession = nullptr;
static thread_local bool mutationStarted = false;
static thread_local NativeDispatchFence *currentNativeDispatchFence = nullptr;
static std::string utf8(const QString &s) { return s.toUtf8().toStdString(); }
static double elapsed(Clock::time_point t) {
    return std::chrono::duration<double, std::milli>(Clock::now() - t).count();
}
static Json error(const char* code, const std::string &message) {
    return {{"ok", false}, {"code", code}, {"error", message}};
}
static Json noMutationError(const char* code, const std::string &message) {
    auto result = error(code, message);
    result["mutationAttempted"] = false; result["outcomeUnknown"] = false;
    return result;
}
static Json dispatchCancellationResult(NativeDispatchFence::Cancellation cancellation, bool protocol) {
    if (cancellation == NativeDispatchFence::Cancellation::None)
        return noMutationError("ACTION_DISPATCH_FAILED", "No atomic pre-mutation cancellation was proven");
    const bool preparing = cancellation == NativeDispatchFence::Cancellation::Preparing;
    auto result = noMutationError(preparing ? "GUI_PREPARATION_CANCELLED" : "GUI_QUEUE_TIMEOUT",
        preparing ? "Read-only edit preparation was cancelled before its mutation permit"
                  : "Operation cancelled before GUI dispatch");
    if (protocol) {
        result["preMutationCancellationProtocol"] = 1;
        result["dispatchCancellation"] = preparing ? "preparing" : "queued";
    }
    return result;
}
static Json requireEditMutationPermit() {
    if (claimNativeEditMutation(currentNativeDispatchFence, mutationStarted)) {
        markNativeEdit(NativeEditPhase::PermitClaimed);
        return nullptr;
    }
    markNativeEdit(NativeEditPhase::PermitRefused);
    if (currentNativeDispatchFence
        && currentNativeDispatchFence->provenCancellation() == NativeDispatchFence::Cancellation::Preparing)
        return dispatchCancellationResult(NativeDispatchFence::Cancellation::Preparing, true);
    return noMutationError("ACTION_DISPATCH_FAILED", "The exact edit has no available pre-mutation permit");
}
static std::uint64_t objectId(QObject *object) {
    auto found = ids.find(object);
    if (found != ids.end()) {
        auto live = objects.find(found->second);
        if (live != objects.end() && live->second.data() == object) return found->second;
        ids.erase(found);
    }
    auto id = nextId++;
    ids[object] = id;
    objects[id] = object;
    return id;
}
static QWidget* rootWidget() {
    const auto currentGeneration = generation.load();
    if (guiGeneration != currentGeneration) {
        // A retired session's numeric QObject references must never become live again.
        objects.clear(); ids.clear(); boundRoot.clear(); rootResolved = false;
        guiGeneration = currentGeneration;
    }
    DWORD owner = 0;
    const auto hwnd = reinterpret_cast<HWND>(config.window);
    if (!IsWindow(hwnd) || !GetWindowThreadProcessId(hwnd, &owner) || owner != GetCurrentProcessId())
        throw std::runtime_error("Bound window no longer belongs to this process");
    auto *root = QWidget::find(static_cast<WId>(config.window));
    if (!root || root->thread() != QThread::currentThread())
        throw std::runtime_error("Bound HWND has no Qt widget on the GUI thread");
    if (rootResolved && boundRoot != root)
        throw std::runtime_error("The once-bound Qt root was destroyed or replaced; attach a new verified session");
    if (!rootResolved) { boundRoot = root; rootResolved = true; }
    return root;
}
static bool belongsTo(QObject *object, QObject *root) {
    for (auto *p = object; p; p = p->parent()) if (p == root) return true;
    return false;
}
static QObject* resolve(const Json &request, QWidget *root) {
    const auto id = request.at("objectId").get<std::uint64_t>();
    auto found = objects.find(id);
    if (found == objects.end() || found->second.isNull() || !belongsTo(found->second, root))
        throw std::runtime_error("Object reference is stale or outside the bound window");
    return found->second.data();
}
#include "bridge-table-model-read.h"
static Json nativeWidgetScreenRect(QWidget *widget);
static Json describe(QObject *object, std::uint64_t parent, bool withNativeGeometry = true) {
    Json item = {{"id", objectId(object)}, {"parentId", parent},
        {"class", object->metaObject()->className()}, {"name", utf8(object->objectName())}};
    if (auto *widget = qobject_cast<QWidget*>(object)) {
        item["visible"] = widget->isVisible();
        item["enabled"] = widget->isEnabled();
        auto r = widget->geometry();
        item["rect"] = {r.x(), r.y(), r.width(), r.height()};
        if (boundRoot) {
            const auto point = widget->mapTo(boundRoot, QPoint(0, 0));
            item["rootRect"] = {point.x(), point.y(), widget->width(), widget->height()};
            // Only the table and its genuine viewport need a native pixel
            // proof. Windows DPI is not necessarily Qt's effective scale.
            if (withNativeGeometry && (qobject_cast<QTableView*>(widget) || (widget->objectName() == QStringLiteral("qt_scrollarea_viewport")
                && qobject_cast<QTableView*>(widget->parentWidget()))))
                item["nativeScreenRect"] = nativeWidgetScreenRect(widget);
        }
    }
    if (auto *edit = qobject_cast<QLineEdit*>(object)) {
        // Do not expose password controls in a generic page dump.
        item["kind"] = "lineEdit";
        item["readOnly"] = edit->isReadOnly();
        item["sensitive"] = edit->echoMode() != QLineEdit::Normal;
        if (edit->echoMode() == QLineEdit::Normal) item["value"] = utf8(edit->text());
    } else if (auto *label = qobject_cast<QLabel*>(object)) {
        item["kind"] = "label"; item["value"] = utf8(label->text());
    } else if (auto *button = qobject_cast<QAbstractButton*>(object)) {
        item["kind"] = "button"; item["value"] = utf8(button->text());
        item["checkable"] = button->isCheckable(); item["checked"] = button->isChecked();
    } else if (auto *combo = qobject_cast<QComboBox*>(object)) {
        item["kind"] = "comboBox"; item["value"] = utf8(combo->currentText());
        item["index"] = combo->currentIndex(); item["count"] = combo->count();
    } else if (auto *spin = qobject_cast<QAbstractSpinBox*>(object)) {
        item["kind"] = "spinBox"; item["value"] = utf8(spin->text());
        item["readOnly"] = spin->isReadOnly();
    } else if (auto *plainEdit = qobject_cast<QPlainTextEdit*>(object)) {
        item["kind"] = "plainTextEdit"; item["value"] = utf8(plainEdit->toPlainText());
        item["readOnly"] = plainEdit->isReadOnly();
    } else if (auto *action = qobject_cast<QAction*>(object)) {
        item["kind"] = "action"; item["value"] = utf8(action->text());
        item["enabled"] = action->isEnabled(); item["visible"] = action->isVisible();
        item["checkable"] = action->isCheckable(); item["checked"] = action->isChecked();
        item["shortcut"] = utf8(action->shortcut().toString());
    }
    if (auto *view = qobject_cast<QAbstractItemView*>(object)) {
        item["kind"] = "itemView";
        item["viewType"] = qobject_cast<QTreeView*>(view) ? "tree" : qobject_cast<QTableView*>(view) ? "table" : qobject_cast<QListView*>(view) ? "list" : "other";
        if (view->model()) {
            item["rows"] = view->model()->rowCount(view->rootIndex());
            item["columns"] = view->model()->columnCount(view->rootIndex());
            item["modelClass"] = view->model()->metaObject()->className();
        }
    }
    return item;
}
static Json execute(const Json &request);
static Json tableCursorFocusBinding(QTableView *view, const Json &model);
#include "bridge-field-context.h"
#include "bridge-accessibility.h"
#include "bridge-table-snapshot.h"
#include "bridge-table-focus.h"
#include "bridge-table-position.h"
#include "bridge-profiled-row.h"
#include "bridge-field-options.h"
#include "bridge-page-scroll.h"
#include "bridge-tree-scroll.h"
#include "bridge-navigation-model.h"
#include "bridge-menu.h"
#include "bridge-command-catalog.h"
#include "bridge-form-state.h"
#include "bridge-validation-preview.h"
#include "bridge-checker.h"
#include "bridge-screenshot.h"
#include "bridge-dialog.h"
#include "bridge-scroll-probe.h"
#include "bridge-accessibility-probe.h"
#include "bridge-auxiliary.h"
#include "bridge-file-dialog.h"
#include "bridge-web-link.h"
#include "bridge-case-model.h"
#include "bridge-case-note.h"

static Json nativeWidgetScreenRect(QWidget *widget) {
    if (!widget || !boundRoot || !belongsTo(widget, boundRoot) || !widget->isVisible()) return nullptr;
    activateAccessibilityClient();
    auto *iface = QAccessible::queryAccessibleInterface(widget);
    if (!iface || !iface->isValid()) return nullptr;
    auto *window = accessibleWindow(iface);
    // Existing handles only. This read must never create a native window.
    if (!window || !window->handle()) return nullptr;
    DWORD pid = 0;
    const auto hwnd = reinterpret_cast<HWND>(window->winId());
    if (!IsWindow(hwnd) || !GetWindowThreadProcessId(hwnd, &pid) || pid != GetCurrentProcessId()) return nullptr;
    const auto global = widget->mapToGlobal(QPoint(0, 0));
    const auto native = QHighDpi::toNativePixels(QRectF(QPointF(global), QSizeF(widget->size())), window);
    if (native.isEmpty()) return nullptr;
    return {native.x(), native.y(), native.width(), native.height()};
}

static Json execute(const Json &request) {
    const auto before = Clock::now();
    markNativeEdit(NativeEditPhase::RootBefore);
    auto *root = rootWidget();
    markNativeEdit(NativeEditPhase::RootAfter);
    const auto op = request.at("op").get<std::string>();
    if (isMutation(op) && recoveryRequired) {
        return {{"ok", false}, {"code", "RECOVERY_REQUIRED"}, {"mutationAttempted", false},
            {"error", "A previous session lost confirmation of a mutation; inspect the current state before further writes"}};
    }
    // auxiliary_close admits only the exact modal receipt manager as its own target;
    // file_dialog_open addresses only the native dialog that is itself the modal,
    // and a web link inside a dialog proves that dialog to be the active modal.
    const bool ownModalTarget = op == "warning_dismiss" || op == "auxiliary_close" || op == "file_dialog_open"
        || (op == "web_link_activate" && request.contains("dialogTitle"));
    if (isMutation(op) && !ownModalTarget && (op == "accessibility_action" ? accessibilityActionObstructed(root, request)
        : (!root->isEnabled() || QApplication::activeModalWidget()))) {
        return noMutationError("window-obstructed", "The bound window is disabled or blocked by a modal dialog");
    }
    Json result;
    if (op == "ping") {
        result = {{"ok", true}, {"pid", GetCurrentProcessId()}, {"hwnd", config.window},
            {"qtVersion", qVersion()}, {"guiThread", true}, {"rootClass", root->metaObject()->className()},
            {"bridgeProtocol", 1}, {"creationTime", std::to_string(config.creationTime)}, {"exitWaitAbort", exitWaitArmed.load()},
            {"capabilities", {{"checkerCardProtocol", 1}, {"menuTriggerProtocol", 1}, {"csvExportTriggerProtocol", 1}, {"exportFolderProtocol", 1},
                {"saveAsProtocol", 1}, {"webLinkProtocol", 1}, {"exportLinkProtocol", 1}, {"caseModelProtocol", 1}, {"caseGotoProtocol", 1},
                {"caseInsightProtocol", 1}, {"caseTextProtocol", 2}, {"caseSummaryProtocol", 1}, {"caseNoteProtocol", 1},
                {"casePageStatusProtocol", 1}, {"caseExplanationsProtocol", 1},
                {"casePageTopicsProtocol", 1}, {"casePageActivationProtocol", 1},
                {"caseFilterDetailsProtocol", 1},
                {"caseFileStatusProtocol", 1}, {"caseContentVersionsProtocol", 1},
                {"caseFileVersionProtocol", 1},
                {"caseNavigationSettingsProtocol", 1},
                {"casePageNotesProtocol", 1},
                {"tableFocusOnlyProtocol", 1}, {"tablePositionNumberProtocol", 1},
                {"profiledRowMutationProtocol", 1}, {"profiledRowAddProtocol", 1}, {"tableTargetIdentityProtocol", 1}}},
            {"sessionGeneration", generation.load()}, {"ownerPid", config.ownerProcessId},
            {"ownerCreationTime", std::to_string(config.ownerCreationTime)}, {"recoveryRequired", recoveryRequired.load()},
            {"mutationAcknowledgmentRequired", guiSession && guiSession->pendingReceipt != 0}};
    } else if (op == "window_context") {
        result = windowContext(request);
    } else if (op == "scroll_probe") {
        result = qtScrollProbe(root, request);
    } else if (op == "accessibility_probe") {
        result = qtAccessibilityProbe(root, request);
    } else if (op == "window_png") {
        result = windowPng(root, request);
    } else if (op == "collect_guard") {
        LASTINPUTINFO input{sizeof(LASTINPUTINFO), 0};
        PROCESS_MEMORY_COUNTERS_EX memory{};
        memory.cb = sizeof(memory);
        if (request.at("expectedRootHwnd") != config.window || request.at("expectedPid") != GetCurrentProcessId()
            || !request.at("probe").is_boolean() || !GetLastInputInfo(&input)
            || !GetProcessMemoryInfo(GetCurrentProcess(), reinterpret_cast<PROCESS_MEMORY_COUNTERS*>(&memory), sizeof(memory))
            || !memory.PrivateUsage) return error("collect-guard", "Process or input evidence is unavailable");
        // The broker performs UIA after this callback has left the GUI thread.
        result = {{"ok", true}, {"collectProtocol", 1}, {"pid", GetCurrentProcessId()}, {"hwnd", config.window},
            {"privateBytes", memory.PrivateUsage}, {"inputTick", input.dwTime}, {"probe", request.at("probe")}};
    } else if (op == "checker_card" || op == "checker_expand" || op == "checker_collapse") {
        result = qtCheckerCard(root, request, op);
    } else if (op == "menu_state" || op == "menu_open" || op == "menu_close" || op == "menu_trigger") {
        result = qtMenu(root, request, op);
    } else if (op == "auxiliary_state" || op == "auxiliary_close") {
        result = qtAuxiliary(root, request, op == "auxiliary_close");
    } else if (op == "web_link_activate") {
        result = webLinkActivate(root, request);
    } else if (op == "web_link_result") {
        result = webLinkResult(request);
    } else if (op == "file_dialog_open") {
        result = qtFileDialogOpen(root, request);
    } else if (op == "form_state") {
        result = qtFormState(root, request);
    } else if (op == "validation_preview") {
        result = qtValidationPreview(root, request);
    } else if (op == "command_catalog") {
        result = qtCommandCatalog(root, request);
    } else if (op == "navigation_catalog" || op == "navigation_lookup" || op == "navigation_go" || op == "navigation_reveal") {
        result = navigationModel(root, request, op == "navigation_go" || op == "navigation_reveal");
    } else if (op == "case_model" || op == "case_goto" || op == "case_insight") {
        result = caseModel(root, request, op == "case_goto" ? CaseModelRequest::Open
            : op == "case_insight" ? CaseModelRequest::Insight : CaseModelRequest::Read);
    } else if (op == "case_note_state" || op == "case_note") {
        result = caseNote(root, request, op == "case_note");
    } else if (op == "page_scroll" || op == "page_scroll_state") {
        result = pageScroll(root, request, op == "page_scroll");
    } else if (op == "tree_scroll" || op == "tree_scroll_state") {
        result = treeScroll(root, request, op == "tree_scroll");
    } else if (op == "combo_options") {
        result = qtComboOptions(root, request);
    } else if (op == "combo_select") {
        result = qtComboSelect(root, request);
    } else if (op == "window_inventory") {
        result = processWindowInventory();
        if (result.value("ok", false)) result["warningProtocol"] = 1;
    } else if (op == "warning_capture" || op == "warning_check" || op == "warning_dismiss") {
        result = qtWarningDialog(root, request, op);
    } else if (op == "accessibility_snapshot") {
        result = accessibilitySnapshot(root, request);
    } else if (op == "accessibility_table_options") {
        result = accessibleTableOptions(root, request);
    } else if (op == "accessibility_action") {
        result = accessibilityAction(root, request);
    } else if (op == "objects") {
        for (auto it = ids.begin(); it != ids.end();) {
            const auto object = objects.find(it->second);
            if (object == objects.end() || object->second.isNull() || !belongsTo(object->second, root)) {
                if (object != objects.end()) objects.erase(object);
                it = ids.erase(it);
            } else ++it;
        }
        const int limit = request.value("maxObjects", 20000);
        if (limit < 1 || limit > 50000) throw std::runtime_error("maxObjects must be 1..50000");
        const auto projection = request.value("projection", std::string("full"));
        if (projection != "full" && projection != "values" && projection != "table-context") throw std::runtime_error("Unknown object projection");
        const bool visibleOnly = request.value("visibleOnly", true);
        const bool withNativeGeometry = request.value("withNativeGeometry", true);
        int visited = 0;
        Json items = Json::array();
        std::vector<std::pair<QObject*, std::uint64_t>> pending{{root, 0}};
        while (!pending.empty()) {
            if (++visited > limit) throw std::runtime_error("Object count exceeds explicit bound");
            const auto [object, parent] = pending.back(); pending.pop_back();
            const auto id = objectId(object);
            auto *widget = qobject_cast<QWidget*>(object);
            const bool valueControl = widget && (qobject_cast<QLineEdit*>(object) || qobject_cast<QLabel*>(object)
                || qobject_cast<QAbstractButton*>(object) || qobject_cast<QComboBox*>(object)
                || qobject_cast<QAbstractSpinBox*>(object) || qobject_cast<QPlainTextEdit*>(object));
            const bool included = valueControl || (projection == "table-context" && qobject_cast<QTableView*>(object));
            if (projection == "full" || (included && (!visibleOnly || widget->isVisible())))
                items.push_back(describe(object, parent, withNativeGeometry));
            const auto children = object->children();
            for (auto it = children.crbegin(); it != children.crend(); ++it) pending.emplace_back(*it, id);
        }
        result = {{"ok", true}, {"objects", std::move(items)}, {"complete", true},
            {"projection", projection}, {"visibleOnly", visibleOnly}, {"visitedObjects", visited},
            {"windowEnabled", root->isEnabled()}, {"modalBlocked", QApplication::activeModalWidget() != nullptr}};
    } else if (op == "inspect") {
        auto *object = resolve(request, root);
        result = {{"ok", true}, {"object", describe(object, object->parent() ? objectId(object->parent()) : 0)}, {"methods", Json::array()}};
        const auto *meta = object->metaObject();
        result["classes"] = Json::array();
        for (auto *type = meta; type; type = type->superClass()) result["classes"].push_back(type->className());
        for (int i = 0; i < meta->methodCount(); ++i) {
            const auto method = meta->method(i);
            result["methods"].push_back({{"index", i}, {"signature", method.methodSignature().toStdString()},
                {"type", static_cast<int>(method.methodType())}, {"access", static_cast<int>(method.access())}});
        }
    } else if (op == "tree_read") {
        auto *view = qobject_cast<QTreeView*>(resolve(request, root));
        if (!view || !view->model()) throw std::runtime_error("Object has no QTreeView model");
        auto *model = view->model();
        const int maxItems = request.value("maxItems", 5000);
        if (maxItems < 1 || maxItems > 20000) throw std::runtime_error("maxItems must be 1..20000");
        Json nodes = Json::array(); bool complete = true;
        std::function<void(const QModelIndex&, const std::vector<int>&)> visit;
        visit = [&](const QModelIndex &parent, const std::vector<int> &parentPath) {
            if (parentPath.size() > 32) throw std::runtime_error("Tree depth exceeds 32");
            if (model->canFetchMore(parent)) complete = false;
            const int count = model->rowCount(parent);
            for (int row = 0; row < count; ++row) {
                if (nodes.size() >= static_cast<std::size_t>(maxItems)) throw std::runtime_error("Tree node count exceeds explicit bound");
                auto path = parentPath; path.push_back(row);
                const auto index = model->index(row, 0, parent);
                if (!index.isValid()) throw std::runtime_error("Tree model returned an invalid index");
                nodes.push_back({{"path", path}, {"text", variant(model->data(index, Qt::DisplayRole))},
                    {"flags", static_cast<int>(model->flags(index))}, {"selected", view->currentIndex() == index},
                    {"expanded", view->isExpanded(index)}, {"children", model->rowCount(index)}});
                visit(index, path);
            }
        };
        visit(view->rootIndex(), {});
        result = {{"ok", true}, {"nodes", std::move(nodes)}, {"complete", complete}};
    } else if (op == "table_snapshot") {
        result = tableSnapshot(request, root);
    } else if (op == "table_focus_only") {
        result = tableFocusOnly(root, request);
    } else if (op == "table_position_number") {
        result = tablePositionNumber(root, request);
    } else if (op == "profiled_row_mutation") {
        result = profiledRowMutation(root, request);
    } else if (op == "table_target_identity") {
        result = tableTargetIdentity(root, request);
    } else if (op == "table_read") {
        auto *view = qobject_cast<QTableView*>(resolve(request, root));
        result = tableModelRead(view, request);
    } else {
        return error("UNSUPPORTED_OPERATION", "Operation is not supported by this native read bridge");
    }
    result["modelMs"] = elapsed(before);
    return result;
}

static Json executeWithController(const Json &request) {
    // The same session-wide controller lease as the existing PowerShell worker.
    // It is acquired on the GUI thread that executes and releases the operation.
    static HANDLE controller = CreateMutexW(nullptr, FALSE, L"Local\\SteuerSparErklaerungApi.SseWorkerController");
    static bool executing = false;
    if (!controller) return noMutationError("worker-isolation-lost", "Session controller mutex is unavailable");
    if (executing) return noMutationError("busy", "A previous native operation is still executing");
    const auto wait = WaitForSingleObject(controller, 0);
    if (wait == WAIT_TIMEOUT) {
        auto result = error("busy", "Another API controller owns this Windows session");
        result["mutationAttempted"] = false;
        return result;
    }
    if (wait == WAIT_ABANDONED) {
        // Even a read can consume this one-shot indication of another
        // controller's uncertain mutation. Preserve it for later writers.
        recoveryRequired = true;
        ReleaseMutex(controller);
        auto result = error("worker-isolation-lost", "The previous controller ended without releasing its lease");
        result["mutationAttempted"] = false;
        result["outcomeUnknown"] = true;
        return result;
    }
    if (wait != WAIT_OBJECT_0) return noMutationError("worker-isolation-lost", "Session controller lease could not be acquired");
    executing = true;
    mutationStarted = false;
    markNativeEdit(NativeEditPhase::ControllerAcquired);
    Json result;
    try { result = execute(request); }
    catch (const std::exception &e) {
        result = error("NATIVE_OPERATION_FAILED", e.what());
        result["outcomeUnknown"] = mutationStarted;
    }
    result["mutationAttempted"] = mutationStarted;
    executing = false;
    if (!ReleaseMutex(controller)) {
        auto failure = error("worker-isolation-lost", "Session controller lease could not be released");
        failure["outcomeUnknown"] = true;
        failure["mutationAttempted"] = mutationStarted;
        recoveryRequired = true;
        return failure;
    }
    result["controllerBound"] = true;
    return result;
}

struct Pending {
    NativeDispatchFence fence;
    std::mutex mutex;
    std::condition_variable changed;
    Json result;
    std::unique_ptr<NativeEditTrace> editTrace;
    explicit Pending(bool fencedEdit) noexcept : fence(fencedEdit) {}
};
static Json dispatch(const Json &request, const std::shared_ptr<NativeSession> &session) {
    auto *app = QCoreApplication::instance();
    if (!app || QCoreApplication::closingDown()) return noMutationError("NO_QT_APPLICATION", "Qt application is unavailable");
    if (!ownerAlive(session)) return {{"ok", false}, {"code", "SESSION_OWNER_GONE"}, {"mutationAttempted", false}};
    const bool textEdit = request.value("op", std::string()) == "accessibility_action" && request.contains("action")
        && request.at("action").is_string() && request.at("action").get<std::string>() == "replace-edit-text";
    const auto operation = request.value("op", std::string());
    const bool boundAction = operation == "accessibility_action" && request.contains("expectedWindowTitle")
        && (request.value("action", std::string()) == "toggle-check-box" || request.value("action", std::string()) == "press");
    auto pending = std::make_shared<Pending>(textEdit || boundAction || alwaysFenced(operation));
    if (textEdit)
        pending->editTrace = std::make_unique<NativeEditTrace>();
    const auto begin = Clock::now();
    ++activeGuiRequests;
    const bool queued = QMetaObject::invokeMethod(app, [pending, request, session] {
        struct Finished { ~Finished() { --activeGuiRequests; } } finished;
        if (!pending->fence.beginDispatch()) return;
        Json result;
        {
            NativeGuiContextScope context(guiSession, mutationStarted, currentNativeDispatchFence,
                session.get(), pending->fence.requiresPermit() ? &pending->fence : nullptr);
            NativeEditTraceScope trace(pending->editTrace.get());
            try {
                if (!ownerAlive(session)) result = {{"ok", false}, {"code", "SESSION_OWNER_GONE"}, {"mutationAttempted", false}};
                else result = executeWithController(request);
            }
            catch (const std::exception &e) {
                result = error("NATIVE_OPERATION_FAILED", e.what());
                result["mutationAttempted"] = isMutation(request.value("op", std::string()));
                result["outcomeUnknown"] = true;
                if (result["mutationAttempted"] == true) recoveryRequired = true;
            }
        }
        { std::lock_guard<std::mutex> lock(pending->mutex); pending->result = std::move(result); pending->fence.complete(); }
        pending->changed.notify_one();
    }, Qt::QueuedConnection);
    if (!queued) { --activeGuiRequests; return noMutationError("GUI_DISPATCH_FAILED", "Could not queue the Qt operation"); }
    std::unique_lock<std::mutex> lock(pending->mutex);
    // Keep a transport margin inside the 2500 ms pipe-frame bound. Lookup
    // budgets leave room for typed application commit slots on the GUI thread.
    const auto deadlineMs = 2000;
    if (!pending->changed.wait_for(lock, std::chrono::milliseconds(deadlineMs), [&] { return pending->fence.state() == NativeDispatchFence::State::Done; })) {
        const auto cancellation = pending->fence.cancelBeforeMutation();
        Json result;
        if (cancellation != NativeDispatchFence::Cancellation::None)
            result = dispatchCancellationResult(cancellation, pending->fence.requiresPermit());
        else {
            result = error("GUI_OPERATION_TIMEOUT", "Operation is still executing on the GUI thread; verify its outcome before retry");
            result["outcomeUnknown"] = true;
            result["mutationAttempted"] = isMutation(operation);
        }
        if (pending->editTrace) result["nativeEditTrace"] = pending->editTrace->snapshot();
        return result;
    }
    pending->result["dispatchMs"] = elapsed(begin);
    if (pending->editTrace) pending->result["nativeEditTrace"] = pending->editTrace->snapshot();
    return std::move(pending->result);
}

struct Handle {
    HANDLE value = INVALID_HANDLE_VALUE;
    explicit Handle(HANDLE h = INVALID_HANDLE_VALUE) : value(h) {}
    ~Handle() { if (value && value != INVALID_HANDLE_VALUE) CloseHandle(value); }
    Handle(const Handle&) = delete;
};
static bool transfer(HANDLE pipe, void *buffer, DWORD size, bool write, DWORD timeout = 2500, HANDLE owner = nullptr) {
    auto *cursor = static_cast<char*>(buffer);
    while (size) {
        if (owner && WaitForSingleObject(owner, 0) != WAIT_TIMEOUT) return false;
        Handle event(CreateEventW(nullptr, TRUE, FALSE, nullptr));
        OVERLAPPED overlapped{}; overlapped.hEvent = event.value;
        DWORD done = 0;
        BOOL ok = write ? WriteFile(pipe, cursor, size, &done, &overlapped) : ReadFile(pipe, cursor, size, &done, &overlapped);
        if (!ok && GetLastError() == ERROR_IO_PENDING) {
            HANDLE waits[]{event.value, owner};
            const auto waited = owner ? WaitForMultipleObjects(2, waits, FALSE, timeout) : WaitForSingleObject(event.value, timeout);
            if (waited != WAIT_OBJECT_0) {
                CancelIoEx(pipe, &overlapped); GetOverlappedResult(pipe, &overlapped, &done, TRUE); return false;
            }
            ok = GetOverlappedResult(pipe, &overlapped, &done, FALSE);
        }
        if (!ok || done == 0) return false;
        cursor += done; size -= done;
    }
    return true;
}
static PSECURITY_DESCRIPTOR privateSecurity() {
    HANDLE tokenRaw = nullptr;
    if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &tokenRaw)) return nullptr;
    Handle token(tokenRaw);
    DWORD bytes = 0; GetTokenInformation(token.value, TokenUser, nullptr, 0, &bytes);
    std::vector<char> buffer(bytes);
    if (!GetTokenInformation(token.value, TokenUser, buffer.data(), bytes, &bytes)) return nullptr;
    LPWSTR sid = nullptr;
    if (!ConvertSidToStringSidW(reinterpret_cast<TOKEN_USER*>(buffer.data())->User.Sid, &sid)) return nullptr;
    const auto descriptor = std::wstring(L"D:P(A;;GA;;;SY)(A;;GA;;;") + sid + L")";
    LocalFree(sid);
    PSECURITY_DESCRIPTOR security = nullptr;
    if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(descriptor.c_str(), SDDL_REVISION_1, &security, nullptr)) return nullptr;
    return security;
}
#include "bridge-session-server.h"
BOOL WINAPI DllMain(HINSTANCE, DWORD, LPVOID) { return TRUE; }
