#pragma once
#include "bridge-navigation-status.h"

// A path may be below a collapsed parent. Keep selection proof independent
// of scrollbar range, which can change when QTreeView reveals the ancestors.
static Json navigationViewport(QTreeView *tree, QAbstractItemModel *model, const QModelIndex &target) {
    auto *selection = tree->selectionModel();
    auto *view = tree->viewport();
    if (!view || !view->isVisible() || view->size().isEmpty() || !selection || selection->model() != model)
        throw std::runtime_error("No bound navigation viewport");
    const auto ranges = selection->selection();
    if (ranges.size() > 128) throw std::runtime_error("Navigation selection exceeds the bound");
    Json selected = Json::array({treeScrollPath(selection->currentIndex(), model)});
    for (const auto &range : ranges) {
        if (!range.isValid()) throw std::runtime_error("Invalid selection range");
        selected.push_back({treeScrollPath(range.topLeft(), model), treeScrollPath(range.bottomRight(), model)});
    }
    const auto rect = tree->visualRect(target);
    const bool visible = !rect.isEmpty() && rect.intersects(view->rect()) && rect.top() >= 0 && rect.bottom() < view->height();
    return {{"visible", visible}, {"selection", cellsFingerprint(selected)}, {"viewId", objectId(view)},
        {"selectionId", objectId(selection)}};
}

// A collapsed branch has no accessible child rectangles. Ask the same
// hierarchical model for an exact, unique label. Never expand, fetch or select
// while resolving it. The caller checks every ancestor before authorizing a go.
static Json navigationModel(QWidget *root, const Json &request, bool activate) {
    const auto refuse = [](const char *why) { return noMutationError("navigation-model-stale", why); };
    const bool catalog = !activate && request.value("op", std::string()) == "navigation_catalog";
    const bool currentOnly = catalog && request.value("currentOnly", false);
    const QPointer<QWidget> main(root);
    const auto views = root->findChildren<QTreeView *>(QStringLiteral("NavWidgetSSE"));
    if (views.size() != 1 || request.at("expectedRootHwnd") != config.window
        || request.at("expectedPid") != GetCurrentProcessId() || !root->isEnabled()
        || QApplication::activeModalWidget() || QApplication::activePopupWidget())
        return refuse("The navigation tree or case window changed");
    const QPointer<QTreeView> tree = views.front();
    const QPointer<QAbstractItemModel> model = tree->model();
    const auto matches = [&] {
        if (!main || !tree || !model || tree->model() != model || !tree->isVisible() || !tree->isEnabled()
            || tree->window() != main || tree->rootIndex().isValid() || model->thread() != QThread::currentThread()
            || std::strcmp(tree->metaObject()->className(), "NavigationWidgetSSE") != 0
            || std::strcmp(model->metaObject()->className(), "NavigationViewModel") != 0
            || tree->metaObject()->indexOfSignal("gotoModelIndex(QModelIndex)") < 0) return false;
        auto *iface = QAccessible::queryAccessibleInterface(tree);
        auto *window = QAccessible::queryAccessibleInterface(main);
        auto *parent = iface;
        std::uint64_t host = 0;
        for (int depth = 0; parent && !host && depth < 128; ++depth) {
            host = accessibleHost(parent);
            if (!host) parent = parent->parent();
        }
        return iface && iface->isValid() && window && window->isValid() && host
            && (host == config.window || IsChild(reinterpret_cast<HWND>(config.window), reinterpret_cast<HWND>(host)))
            && accessibleText(window->text(QAccessible::Name)) == request.at("title")
            && (catalog || (accessibleText(QAccessibleBridgeUtils::accessibleId(iface)) == request.at("aid")
            && accessibleRuntimeId(iface, host) == request.at("rid")
            && accessibleText(profiledRowHeading(main)) == request.at("heading")));
    };
    if (!matches()) return refuse("The navigation model does not match the observed window");
    const auto name = catalog ? std::string() : request.at("name").get<std::string>();
    if (!catalog && (name.empty() || name.size() > 1024)) return refuse("Invalid navigation label");
    const bool exactPath = !catalog && request.contains("navigationPath");
    const auto pathMatches = [&](const Json &rows) {
        if (!exactPath) return true;
        const auto &labels = request.at("navigationPath");
        if (!labels.is_array() || labels.size() != rows.size()) return false;
        for (std::size_t i = 0; i < rows.size(); ++i)
            if (labels.at(i) != rows.at(i).at("label")) return false;
        return true;
    };
    bool invalid = false;
    QObject lifetime;
    const auto changed = [&] { invalid = true; };
    QObject::connect(model, &QAbstractItemModel::dataChanged, &lifetime, changed);
    QObject::connect(model, &QAbstractItemModel::layoutAboutToBeChanged, &lifetime, changed);
    QObject::connect(model, &QAbstractItemModel::modelAboutToBeReset, &lifetime, changed);
    QObject::connect(model, &QAbstractItemModel::rowsAboutToBeInserted, &lifetime, changed);
    QObject::connect(model, &QAbstractItemModel::rowsAboutToBeRemoved, &lifetime, changed);
    QObject::connect(model, &QAbstractItemModel::rowsAboutToBeMoved, &lifetime, changed);
    QElapsedTimer timer;
    timer.start();
    const auto stable = [&] {
        if (invalid || !main || !tree || !model || tree->model() != model || timer.elapsed() > 600)
            throw std::runtime_error("Navigation tree changed or read exceeded its bound");
    };
    // Resolve only the ancestor chain for the current item. Unrelated lazy
    // siblings neither need to be fetched nor certify a selection.
    std::vector<QModelIndex> branch;
    if (currentOnly) {
        for (auto index = tree->currentIndex(); index.isValid(); index = index.parent()) {
            stable();
            if (index.model() != model || index.column() != 0 || branch.size() >= 24)
                return refuse("Invalid current navigation path");
            branch.push_back(index);
        }
        stable();
    }
    std::optional<NavigationStatus> status;
    if (catalog && request.value("includeStatus", false)) status.emplace();
    int count = 0, hits = 0;
    Json rowsRead = Json::array();
    std::size_t labelBytes = 0;
    QPersistentModelIndex target;
    Json path = Json::array(), candidate = nullptr;
    const auto walk = [&](auto &&self, const QModelIndex &parent, bool enabled) -> bool {
        stable();
        if (currentOnly && path.size() == branch.size()) return true;
        if (!currentOnly && model->canFetchMore(parent)) return false;
        stable();
        const int rows = model->rowCount(parent);
        stable();
        if (rows < 0 || (rows && path.size() >= 24)) return false;
        const int first = currentOnly ? branch[branch.size() - path.size() - 1].row() : 0;
        const int size = currentOnly ? 1 : rows;
        if (first < 0 || first > rows - size || size > 4096 - count) return false;
        count += size;
        for (int row = first; row < first + size; ++row) {
            const auto index = model->index(row, 0, parent);
            stable();
            if (!index.isValid() || index.model() != model || index.parent() != parent || index.row() != row) return false;
            if (currentOnly && index != branch[branch.size() - path.size() - 1]) return false;
            const auto text = index.data(Qt::AccessibleTextRole);
            stable();
            const auto label = accessibleText(text.isValid() ? text.toString() : index.data(Qt::DisplayRole).toString(), true);
            stable();
            const auto flags = model->flags(index);
            stable();
            const bool available = enabled && flags.testFlag(Qt::ItemIsEnabled) && !tree->isRowHidden(row, parent);
            stable();
            path.push_back({{"row", row}, {"label", label}});
            if (catalog) {
                labelBytes += label.size();
                if (label.size() > 4096 || labelBytes > 256 * 1024) return false;
                const bool expanded = tree->isExpanded(index);
                stable();
                rowsRead.push_back({{"name", label}, {"depth", path.size()}, {"expanded", expanded},
                    {"selected", tree->currentIndex() == index}, {"on", available && flags.testFlag(Qt::ItemIsSelectable)}});
                if (status) rowsRead.back()["status"] = status->read(index, stable);
            } else if (label == name && pathMatches(path)) {
                ++hits;
                if (available && flags.testFlag(Qt::ItemIsSelectable)) {
                    target = index;
                    candidate = {{"path", path}, {"modelId", objectId(model)}, {"treeId", objectId(tree)}};
                }
            }
            if (!self(self, index, available)) return false;
            path.erase(path.size() - 1);
        }
        return true;
    };
    const bool complete = walk(walk, QModelIndex(), true);
    stable();
    if (!matches()) return refuse("The tree changed during model lookup");
    stable();
    if (catalog) {
        if (!complete || rowsRead.size() != static_cast<std::size_t>(count) || QApplication::activeModalWidget()
            || QApplication::activePopupWidget() || !main->isEnabled())
            return noMutationError("native-incomplete", "The navigation inventory is incomplete");
        Json result = {{"ok", true}, {"catalogProtocol", 1}, {"scope", currentOnly ? "current" : "navigation"},
            {"items", std::move(rowsRead)}, {"pid", GetCurrentProcessId()}, {"hwnd", config.window},
            {"complete", true}, {"count", count}};
        if (status) result["statusProtocol"] = 1;
        if (currentOnly) {
            if (!branch.empty()) result["visible"] = navigationViewport(tree, model, branch.front()).at("visible");
            stable();
            if (tree->currentIndex() != (branch.empty() ? QModelIndex() : branch.front()))
                return refuse("The current navigation row changed");
        }
        return result;
    }
    if (!complete || hits != 1 || !target.isValid()) candidate = nullptr;
    const bool reveal = request.value("op", std::string()) == "navigation_reveal";
    const bool inspectView = request.value("inspectView", false);
    Json viewState = nullptr;
    if (reveal && (!inspectView || !exactPath)) return refuse("A reveal requires an exact model path");
    if (inspectView && !candidate.is_null()) {
        const auto state = navigationViewport(tree, model, target);
        stable();
        if (!matches() || !qtFieldInputMatches(request.at("expectedInputTick")))
            return refuse("Input or the bound viewport changed");
        stable();
        viewState = state;
    }
    if (!activate) {
        Json lookup = {{"ok", true}, {"candidate", candidate}, {"visited", count}, {"complete", complete}, {"hits", hits}};
        if (exactPath) {
            lookup["pathProtocol"] = 1;
            lookup["selected"] = !candidate.is_null() && tree->currentIndex() == target;
        }
        if (inspectView) lookup["view"] = std::move(viewState);
        return lookup;
    }
    if (candidate.is_null() || candidate != request.at("candidate") || !main->isEnabled()
        || QApplication::activeModalWidget() || QApplication::activePopupWidget())
        return refuse("The exact navigation path changed before dispatch");
    const QModelIndex index(target);
    if (reveal) {
        if (viewState != request.at("view") || viewState.at("visible") != false)
            return refuse("The view changed before the row could be revealed");
        if (!tree->selectionModel() || (tree->currentIndex() == target) != request.at("selected").get<bool>())
            return refuse("The selection changed before the row could be revealed");
        const QPointer<QItemSelectionModel> selection(tree->selectionModel());
        bool moved = false;
        QObject guard;
        QObject::connect(selection, &QItemSelectionModel::selectionChanged, &guard, [&] { moved = true; });
        QObject::connect(selection, &QItemSelectionModel::currentChanged, &guard, [&] { moved = true; });
        if (auto refusal = requireEditMutationPermit(); !refusal.is_null()) return refusal;
        tree->scrollTo(index, QAbstractItemView::EnsureVisible);
        if (!tree || !main || !selection || !model || moved || tree->selectionModel() != selection
            || tree->model() != model || !target.isValid() || !qtFieldInputMatches(request.at("expectedInputTick")))
            throw std::runtime_error("Selection or input changed while revealing navigation");
        return {{"ok", true}, {"dispatch", "qt-navigation-reveal"}, {"physicalInputUsed", false}};
    }
    if (exactPath && tree->currentIndex() == target) return refuse("The target is already current");
    if (auto refusal = requireEditMutationPermit(); !refusal.is_null()) return refusal;
    if (!QMetaObject::invokeMethod(tree, "gotoModelIndex", Qt::DirectConnection, Q_ARG(QModelIndex, index))) {
        auto failure = error("navigation-dispatch-failed", "The bound navigation command was not confirmed");
        failure["outcomeUnknown"] = true;
        return failure;
    }
    return {{"ok", true}, {"dispatch", "qt-navigation-model"}, {"physicalInputUsed", false}};
}
