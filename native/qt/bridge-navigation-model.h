#pragma once

// A collapsed branch has no accessible child rectangles. Ask the same
// hierarchical model for an exact, unique label. Never expand, fetch or select
// while resolving it. The caller checks every ancestor before authorizing a go.
static Json navigationModel(QWidget *root, const Json &request, bool activate) {
    const auto refuse = [](const char *why) { return noMutationError("navigation-model-stale", why); };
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
            && accessibleText(QAccessibleBridgeUtils::accessibleId(iface)) == request.at("aid")
            && accessibleRuntimeId(iface, host) == request.at("rid")
            && accessibleText(profiledRowHeading(main)) == request.at("heading");
    };
    if (!matches()) return refuse("The navigation model does not match the observed window");
    const auto name = request.at("name").get<std::string>();
    if (name.empty() || name.size() > 1024) return refuse("Invalid navigation label");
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
    int count = 0, hits = 0;
    QPersistentModelIndex target;
    Json path = Json::array(), candidate = nullptr;
    const auto walk = [&](auto &&self, const QModelIndex &parent, bool enabled) -> bool {
        stable();
        if (path.size() >= 24 || model->canFetchMore(parent)) return false;
        stable();
        const int rows = model->rowCount(parent);
        stable();
        if (rows < 0 || rows > 4096 - count) return false;
        count += rows;
        for (int row = 0; row < rows; ++row) {
            const auto index = model->index(row, 0, parent);
            stable();
            if (!index.isValid() || index.model() != model || index.parent() != parent || index.row() != row) return false;
            const auto text = index.data(Qt::AccessibleTextRole);
            stable();
            const auto label = accessibleText(text.isValid() ? text.toString() : index.data(Qt::DisplayRole).toString(), true);
            stable();
            const auto flags = model->flags(index);
            stable();
            const bool available = enabled && flags.testFlag(Qt::ItemIsEnabled) && !tree->isRowHidden(row, parent);
            stable();
            path.push_back({{"row", row}, {"label", label}});
            if (label == name) {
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
    if (!complete || hits != 1 || !target.isValid()) candidate = nullptr;
    if (!activate) return {{"ok", true}, {"candidate", candidate}, {"visited", count}, {"complete", complete}, {"hits", hits}};
    if (candidate.is_null() || candidate != request.at("candidate") || !main->isEnabled()
        || QApplication::activeModalWidget() || QApplication::activePopupWidget())
        return refuse("The exact navigation path changed before dispatch");
    const QModelIndex index(target);
    if (auto refusal = requireEditMutationPermit(); !refusal.is_null()) return refusal;
    if (!QMetaObject::invokeMethod(tree, "gotoModelIndex", Qt::DirectConnection, Q_ARG(QModelIndex, index))) {
        auto failure = error("navigation-dispatch-failed", "The bound navigation command was not confirmed");
        failure["outcomeUnknown"] = true;
        return failure;
    }
    return {{"ok", true}, {"dispatch", "qt-navigation-model"}, {"physicalInputUsed", false}};
}
