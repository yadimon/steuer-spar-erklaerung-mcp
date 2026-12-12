#pragma once
#include <QtCore/QItemSelectionModel>
#include <QtGui/QStyleHints>
#include <QtWidgets/QScrollBar>

// Model paths remain meaningful when a scroll takes the current selection
// outside the visible accessibility tree. A flat visual row number does not.
static Json treeScrollPath(QModelIndex index, QAbstractItemModel *model) {
    Json path = Json::array();
    while (index.isValid()) {
        if (index.model() != model || index.column() != 0 || path.size() >= 24)
            throw std::runtime_error("Invalid navigation selection");
        path.push_back({index.row(), accessibleText(index.data(Qt::DisplayRole).toString(), true)});
        index = index.parent();
    }
    return path;
}

static Json treeScrollState(QWidget *root, const Json &request, QPointer<QTreeView> &tree, QPointer<QScrollBar> &bar) {
    if (!root || root != boundRoot || !root->isVisible() || !root->isEnabled() || root->isMinimized()
        || request.at("expectedRootHwnd") != config.window || request.at("expectedPid") != GetCurrentProcessId()
        || QApplication::activeModalWidget() || QApplication::activePopupWidget())
        throw std::runtime_error("The navigation window is unavailable or obstructed");
    activateAccessibilityClient();
    const auto trees = root->findChildren<QTreeView *>(QStringLiteral("NavWidgetSSE"));
    if (trees.size() != 1) throw std::runtime_error("The navigation tree is not unique");
    tree = trees.front();
    bar = tree->verticalScrollBar();
    const QPointer<QWidget> main(root), view(tree->viewport());
    const QPointer<QAbstractItemModel> model(tree->model());
    const QPointer<QItemSelectionModel> selection(tree->selectionModel());
    if (!model || !selection || selection->model() != model || model->thread() != QThread::currentThread()
        || std::strcmp(tree->metaObject()->className(), "NavigationWidgetSSE") != 0
        || std::strcmp(model->metaObject()->className(), "NavigationViewModel") != 0
        || tree->rootIndex().isValid() || tree->window() != root || !tree->isVisible() || !tree->isEnabled()
        || !view || !view->isVisible() || view->size().isEmpty() || view->parentWidget() != tree
        || !bar || !bar->parentWidget() || bar->parentWidget()->parentWidget() != tree
        || bar->orientation() != Qt::Vertical || bar->minimum() != 0 || bar->isSliderDown()
        || bar->value() != bar->sliderPosition() || bar->signalsBlocked()
        || (bar->maximum() > 0 && (!bar->isEnabled() || !bar->isVisible() || bar->size().isEmpty())))
        throw std::runtime_error("The navigation model or scrollbar is unavailable");
    auto *iface = QAccessible::queryAccessibleInterface(tree);
    auto *window = QAccessible::queryAccessibleInterface(root);
    std::uint64_t host = 0;
    auto *parent = iface;
    for (int depth = 0; parent && !host && depth < 128; ++depth) {
        host = accessibleHost(parent);
        if (!host) parent = parent->parent();
    }
    if (!iface || !iface->isValid() || !window || !window->isValid() || !host
        || (host != config.window && !IsChild(reinterpret_cast<HWND>(config.window), reinterpret_cast<HWND>(host)))
        || accessibleText(window->text(QAccessible::Name)) != request.at("title")
        || accessibleText(QAccessibleBridgeUtils::accessibleId(iface)) != request.at("aid")
        || accessibleRuntimeId(iface, host) != request.at("rid"))
        throw std::runtime_error("The observed navigation tree has changed");

    QElapsedTimer timer; timer.start();
    const int value = bar->value(), maximum = bar->maximum();
    bool changed = false;
    QObject guard;
    const auto invalidate = [&] { changed = true; };
    QObject::connect(model, &QAbstractItemModel::layoutAboutToBeChanged, &guard, invalidate);
    QObject::connect(model, &QAbstractItemModel::modelAboutToBeReset, &guard, invalidate);
    QObject::connect(model, &QAbstractItemModel::rowsAboutToBeInserted, &guard, invalidate);
    QObject::connect(model, &QAbstractItemModel::rowsAboutToBeRemoved, &guard, invalidate);
    QObject::connect(model, &QAbstractItemModel::rowsAboutToBeMoved, &guard, invalidate);
    QObject::connect(selection, &QItemSelectionModel::selectionChanged, &guard, invalidate);
    QObject::connect(selection, &QItemSelectionModel::currentChanged, &guard, invalidate);
    const auto check = [&] {
        if (changed || !main || !tree || !model || !view || !selection || !bar || timer.elapsed() > 500
            || tree->model() != model || tree->selectionModel() != selection || tree->viewport() != view
            || tree->verticalScrollBar() != bar || bar->value() != value || bar->maximum() != maximum)
            throw std::runtime_error("The navigation tree changed during its read");
    };
    Json selected = Json::array({treeScrollPath(selection->currentIndex(), model)});
    check();
    const auto ranges = selection->selection();
    if (ranges.size() > 128) throw std::runtime_error("The navigation selection exceeds its bound");
    for (const auto &range : ranges) {
        if (!range.isValid()) throw std::runtime_error("Invalid navigation selection range");
        selected.push_back({treeScrollPath(range.topLeft(), model), treeScrollPath(range.bottomRight(), model)});
        check();
    }
    // Walk only the rows intersecting the viewport. Never expand, select,
    // fetch or activate an item to produce a readback.
    auto index = tree->indexAt(QPoint(view->width() / 2, 0)); check();
    Json visible = Json::array(), first;
    int rows = 0, lastTop = 0;
    std::size_t bytes = 0;
    while (index.isValid()) {
        const auto rect = tree->visualRect(index); check();
        if (rect.top() >= view->height()) break;
        if (index.model() != model || index.column() != 0 || !rect.intersects(view->rect())
            || (rows && rect.top() <= lastTop) || ++rows > 512)
            throw std::runtime_error("Inconsistent navigation viewport");
        lastTop = rect.top();
        if (rows == 1) first = Json::array({treeScrollPath(index, model), lastTop});
        check();
        const auto flags = model->flags(index); check();
        if (flags.testFlag(Qt::ItemIsEnabled)) {
            const auto text = index.data(Qt::AccessibleTextRole); check();
            auto label = accessibleText(text.isValid() ? text.toString() : index.data(Qt::DisplayRole).toString(), true);
            check();
            bytes += label.size();
            if (bytes > 256 * 1024) throw std::runtime_error("Navigation labels exceed their bound");
            visible.push_back(std::move(label));
        }
        index = tree->indexBelow(index); check();
    }
    if (visible.empty()) throw std::runtime_error("No enabled navigation row is visible");
    const auto lines = QGuiApplication::styleHints()->wheelScrollLines();
    const auto step = std::min<qint64>(bar->pageStep(), qint64(bar->singleStep()) * lines);
    if (maximum > 0 && step <= 0) throw std::runtime_error("No positive navigation scroll increment");
    const Json binding = {{"treeId", objectId(tree)}, {"modelId", objectId(model)}, {"barId", objectId(bar)},
        {"viewId", objectId(view)}, {"selectionId", objectId(selection)}, {"selection", cellsFingerprint(selected)},
        {"page", accessibleText(profiledRowHeading(main))}, {"width", view->width()}, {"height", view->height()},
        {"horizontal", tree->horizontalScrollBar()->value()}, {"maximum", maximum}, {"step", step}};
    check();
    return {{"binding", cellsFingerprint(binding)}, {"value", value}, {"maximum", maximum}, {"step", step},
        {"anchor", cellsFingerprint(first)}, {"visible", std::move(visible)}};
}

static Json treeScroll(QWidget *root, const Json &request, bool move) {
    QPointer<QTreeView> tree;
    QPointer<QScrollBar> bar;
    Json state;
    try { state = treeScrollState(root, request, tree, bar); }
    catch (const std::exception &e) { return noMutationError("scroll-state-unknown", e.what()); }
    if (!move) return {{"ok", true}, {"state", std::move(state)}};
    if (!tree || !bar || request.at("before") != state)
        return noMutationError("stale", "The navigation range, viewport or selection changed");
    const auto &target = request.at("target");
    if (!target.is_number_integer() || target < 0 || target > bar->maximum() || target == bar->value())
        return noMutationError("bad-args", "A different in-range navigation position is required");
    QPointer<QWidget> main(root);
    bool selectionChanged = false;
    QObject guard;
    const auto changed = [&] { selectionChanged = true; };
    QObject::connect(tree->selectionModel(), &QItemSelectionModel::selectionChanged, &guard, changed);
    QObject::connect(tree->selectionModel(), &QItemSelectionModel::currentChanged, &guard, changed);
    if (auto refusal = requireEditMutationPermit(); !refusal.is_null()) return refusal;
    bar->setValue(target.get<int>());
    QPointer<QTreeView> current;
    QPointer<QScrollBar> slider;
    auto after = treeScrollState(main, request, current, slider);
    if (!tree || !bar || selectionChanged || tree != current || bar != slider || after.at("binding") != state.at("binding")
        || after.at("value") != target || after.at("anchor") == state.at("anchor")) {
        auto failure = error("postcondition-failed", "The navigation position or unchanged selection is not confirmed");
        failure["outcomeUnknown"] = true;
        return failure;
    }
    return {{"ok", true}, {"state", std::move(after)}, {"physicalInputUsed", false}};
}
