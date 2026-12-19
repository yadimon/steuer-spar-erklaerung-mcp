#pragma once

// Qt does not expose off-screen dropdown entries in the visible accessibility
// tree. Resolve the real ComboBox by its observed UIA identity, then inspect
// its complete list model in one GUI-thread lease without opening the popup.
static bool qtComboMatches(QComboBox *combo, QWidget *root, const Json &request) {
    if (!combo || !root || !belongsTo(combo, root) || combo->window() != root || !combo->isVisible()
        || combo->thread() != QThread::currentThread()) return false;
    auto *iface = QAccessible::queryAccessibleInterface(combo);
    if (!iface || !iface->isValid() || iface->role() != QAccessible::ComboBox || iface->state().invisible
        || iface->state().passwordEdit || iface->state().expanded
        || accessibleText(QAccessibleBridgeUtils::accessibleId(iface)) != request.at("aid")) return false;
    auto *parent = iface;
    std::uint64_t host = 0;
    for (int depth = 0; parent && depth < 128 && !host; ++depth) {
        host = accessibleHost(parent);
        if (!host) parent = parent->parent();
    }
    return host && (host == config.window || IsChild(reinterpret_cast<HWND>(config.window), reinterpret_cast<HWND>(host)))
        && accessibleRuntimeId(iface, host) == request.at("rid")
        && accessibleText(iface->text(QAccessible::Name), true) == request.at("expectedName")
        && accessibleText(iface->text(QAccessible::Value)) == request.at("expectedCurrent")
        && (!combo->lineEdit() || combo->lineEdit()->echoMode() == QLineEdit::Normal)
        && utf8(combo->currentText()) == request.at("expectedCurrent");
}

static Json qtReadCombo(QWidget *root, const Json &request, QPointer<QComboBox> &combo) {
    activateAccessibilityClient();
    if (request.at("expectedRootHwnd") != config.window || request.at("expectedPid") != GetCurrentProcessId()
        || !root->isVisible() || !root->isEnabled() || QApplication::activeModalWidget() || QApplication::activePopupWidget())
        return noMutationError("window-obstructed", "The bound window is unavailable or has an open dialog or popup");
    if (!request.at("aid").is_string() || request.at("aid") == "" || !request.at("rid").is_string()
        || !request.at("expectedCurrent").is_string() || !request.at("expectedName").is_string())
        return noMutationError("bad-args", "The dropdown requires an exact observed selector and current value");
    QElapsedTimer timer; timer.start();
    QPointer<QWidget> main(root);
    std::vector<QObject *> pending{root};
    int visited = 0;
    while (!pending.empty()) {
        if (++visited > 50000 || timer.elapsed() > 750)
            return noMutationError("native-incomplete", "Dropdown lookup exceeded the bounded tree walk");
        auto *object = pending.back(); pending.pop_back();
        if (auto *candidate = qobject_cast<QComboBox *>(object); candidate && qtComboMatches(candidate, main, request)) {
            if (combo) return noMutationError("ambiguous", "The exact dropdown is not unique");
            combo = candidate;
        }
        for (auto *child : object->children()) pending.push_back(child);
    }
    if (!main || !combo) return noMutationError("stale", "The exact dropdown or its displayed value changed");
    // A row index alone does not identify an option in a grouped or nested view.
    const QPointer<QListView> view(qobject_cast<QListView *>(combo->view()));
    const QPointer<QAbstractItemModel> model(combo->model());
    if (!view || !model || model->thread() != QThread::currentThread() || view->isVisible()
        || view->model() != model || combo->rootModelIndex().isValid() || view->rootIndex().isValid())
        return noMutationError("model-incomplete", "A closed flat dropdown with its own list model is required");
    const int column = combo->modelColumn(), current = combo->currentIndex();
    bool changed = false;
    QObject guard;
    const auto invalidate = [&] { changed = true; };
    QObject::connect(model, &QAbstractItemModel::dataChanged, &guard, invalidate);
    QObject::connect(model, &QAbstractItemModel::layoutAboutToBeChanged, &guard, invalidate);
    QObject::connect(model, &QAbstractItemModel::modelAboutToBeReset, &guard, invalidate);
    QObject::connect(model, &QAbstractItemModel::rowsAboutToBeInserted, &guard, invalidate);
    QObject::connect(model, &QAbstractItemModel::rowsAboutToBeRemoved, &guard, invalidate);
    QObject::connect(model, &QAbstractItemModel::rowsAboutToBeMoved, &guard, invalidate);
    QObject::connect(model, &QAbstractItemModel::columnsAboutToBeInserted, &guard, invalidate);
    QObject::connect(model, &QAbstractItemModel::columnsAboutToBeRemoved, &guard, invalidate);
    QObject::connect(model, &QAbstractItemModel::columnsAboutToBeMoved, &guard, invalidate);
    const auto check = [&] {
        if (changed || !main || !model || !combo || !view || view->isVisible() || view->model() != model
            || combo->model() != model || combo->modelColumn() != column || combo->currentIndex() != current
            || combo->rootModelIndex().isValid() || view->rootIndex().isValid())
            throw std::runtime_error("The dropdown model changed during its read");
    };
    const int rows = model->rowCount(); check();
    const int columns = model->columnCount(); check();
    if (rows == 0) return noMutationError("not-found", "The dropdown contains no options");
    if (rows < 0 || rows > 5000 || current < -1 || current >= rows || column < 0 || column >= columns
        || view->modelColumn() != column || model->canFetchMore({}))
        return noMutationError("model-incomplete", "The dropdown model is incomplete or exceeds its bounds");
    check();
    Json options = Json::array(); std::size_t bytes = 0;
    for (int row = 0; row < rows; ++row) {
        if (timer.elapsed() > 1000) return noMutationError("native-incomplete", "Dropdown read exceeded its deadline");
        const auto index = model->index(row, column); check();
        if (!index.isValid() || index.row() != row || index.column() != column || index.model() != model)
            return noMutationError("model-incomplete", "The dropdown returned a different model position");
        const auto name = accessibleText(combo->itemText(row)); check();
        bytes += name.size();
        if (bytes > 1024 * 1024) return noMutationError("native-incomplete", "Dropdown option text exceeds its bound");
        const auto flags = model->flags(index); check();
        options.push_back({{"index", row}, {"name", name}, {"enabled", !view->isRowHidden(row)
            && flags.testFlag(Qt::ItemIsEnabled) && flags.testFlag(Qt::ItemIsSelectable)}});
    }
    const bool complete = !model->canFetchMore({}); check();
    if (!complete || !qtComboMatches(combo, main, request) || QApplication::activeModalWidget() || QApplication::activePopupWidget())
        return noMutationError("stale", "The exact dropdown changed during the complete model read");
    check();
    return {{"ok", true}, {"hwnd", config.window}, {"rid", request.at("rid")}, {"aid", request.at("aid")},
        {"current", request.at("expectedCurrent")}, {"currentIndex", current}, {"rowCount", rows},
        {"modelId", objectId(model)}, {"modelFingerprint", cellsFingerprint(options)},
        {"complete", true}, {"collapsedAfterRead", true}, {"options", std::move(options)}};
}

static Json qtComboOptions(QWidget *root, const Json &request) {
    QPointer<QComboBox> combo;
    return qtReadCombo(root, request, combo);
}

static Json qtComboSelect(QWidget *root, const Json &request) {
    QPointer<QComboBox> combo;
    const auto before = qtReadCombo(root, request, combo);
    if (!before.value("ok", false)) return before;
    const auto reject = [](const char *why) { return noMutationError("precondition-failed", why); };
    if (before.at("modelId") != request.at("modelId") || before.at("modelFingerprint") != request.at("modelFingerprint")
        || before.at("currentIndex") != request.at("currentIndex") || !request.at("value").is_string()
        || request.at("value") == "" || !combo || !combo->isEnabled() || combo->signalsBlocked()
        || (combo->lineEdit() && combo->lineEdit()->isModified()))
        return reject("The exact dropdown model or current selection has changed");
    const int current = combo->currentIndex();
    if ((current >= 0 && before.at("options").at(current).at("name") != request.at("expectedCurrent"))
        || (current == -1 && request.at("expectedCurrent") != ""))
        return reject("The editor text does not represent the current dropdown option");
    int target = -1;
    for (const auto &option : before.at("options")) {
        if (option.at("name") != request.at("value")) continue;
        if (target >= 0 || option.at("enabled") != true) return reject("The requested option is disabled or ambiguous");
        target = option.at("index").get<int>();
    }
    if (target < 0 || request.at("index") != target || target == current)
        return reject("A unique different enabled option at the bound model position is required");
    const QPointer<QAbstractItemModel> model(combo->model());
    const QPersistentModelIndex index = model->index(target, combo->modelColumn());
    const PreparedEditBinding binding{root, root, combo.data(), guiSession, currentNativeDispatchFence,
        generation.load(), request.at("expectedName").get<std::string>()};
    const auto live = [&] {
        return preparedEditContextLive(binding) && qtFieldContextMatches(binding.root, request)
            && combo && model && combo->isEnabled() && combo->isVisible() && !combo->signalsBlocked()
            && combo->model() == model && index.isValid() && index.row() == target && index.column() == combo->modelColumn()
            && utf8(combo->itemText(target)) == request.at("value");
    };
    if (!live() || !qtComboMatches(combo, binding.root, request) || combo->currentIndex() != current)
        return reject("The bound dropdown or case changed before option selection");
    if (auto refusal = requireEditMutationPermit(); !refusal.is_null()) return refusal;
    combo->setCurrentIndex(target);
    if (!live() || combo->currentIndex() != target || utf8(combo->currentText()) != request.at("value"))
        return error("stale", "The dropdown changed while setting the selected model position");
    // A person's choice raises both signals, the row and then its text. The program's forms take the choice from the text.
    combo->activated(target);
    if (!live() || combo->currentIndex() != target)
        return error("stale", "The dropdown changed while its choice was announced");
    combo->textActivated(combo->itemText(target));
    return {{"ok", true}, {"rid", request.at("rid")}, {"aid", request.at("aid")}, {"index", target},
        {"value", request.at("value")}, {"physicalInputUsed", false}};
}
