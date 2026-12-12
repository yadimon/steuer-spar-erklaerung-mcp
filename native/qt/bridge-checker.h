#pragma once
#include <QtWidgets/QTreeWidget>
#include <QtGui/QTextDocument>
#include <QtGui/QTextDocumentFragment>

// Only the detail index can supply prose. A row caption, tooltip from a
// neighbouring item or the page's general help must never pass for a card.
static std::string checkerProse(QLabel *label) {
    const auto text = label->text();
    if (text.size() > 65536) throw std::runtime_error("Checker text exceeds its bound");
    // The label's own document contains both paragraphs and link captions.
    // Extract plain text without loading resources, navigating or following links.
    if (auto *document = label->findChild<QTextDocument *>())
        return accessibleText(document->toPlainText().trimmed());
    const auto rich = label->textFormat() == Qt::RichText
        || (label->textFormat() == Qt::AutoText && Qt::mightBeRichText(text));
    return accessibleText((rich ? QTextDocumentFragment::fromHtml(text).toPlainText() : text).trimmed());
}

// Never emit clicked/activated or invoke the item. Only change the expansion
// bit of the exact parent of a single, same-caption detail row in the global
// checker. Both the public accessible ID and the model position must agree.
static Json qtCheckerCard(QWidget *root, const Json &request, const std::string &op) {
    const bool reading = op == "checker_card", opening = op == "checker_expand";
    const auto stale = [](const char *why) { return noMutationError("stale", why); };
    const auto unsupported = [&](const char *why) { return noMutationError(reading ? "checker-unsupported" : "stale", why); };
    const QPointer<QWidget> main(root);
    const auto context = [&] {
        if (!main || !qtFieldContextMatches(main, request)) return false;
        const auto buttons = main->findChildren<QAbstractButton *>(QStringLiteral("tb_sichern"));
        return buttons.size() == 1 && buttons.front()->isVisible()
            && QString::fromStdString(tableSummaryAccessibleId(buttons.front())).endsWith(QStringLiteral(".MainToolBar.tb_sichern"))
            && buttons.front()->isEnabled() == request.at("expectedDirty");
    };
    if (!context()) return noMutationError("interference", "The checker window, input or page changed");
    activateAccessibilityClient();
    const auto trees = main->findChildren<QTreeWidget *>(QStringLiteral("SteuerPruefer"));
    if (trees.size() != 1) return unsupported("No unique checker tree");
    const QPointer<QTreeView> tree(trees.front());
    const QPointer<QAbstractItemModel> model(tree->model());
    if (!model || tree->rootIndex().isValid() || tree->window() != main || !tree->isVisible() || !tree->isEnabled()
        || std::strcmp(tree->metaObject()->className(), "SteuerPruefer") || !tree->parentWidget()
        || std::strcmp(tree->parentWidget()->metaObject()->className(), "PrueferWidgetSSE")
        || std::strcmp(model->metaObject()->className(), "QTreeModel") || model->columnCount() != 1
        || model->thread() != QThread::currentThread() || tree->signalsBlocked() || model->signalsBlocked())
        return unsupported("Unsupported checker tree model");
    auto *iface = QAccessible::queryAccessibleInterface(tree);
    if (!iface || !iface->isValid() || iface->role() != QAccessible::Tree) return stale("Missing checker accessibility tree");
    std::uint64_t host = 0;
    auto *ancestor = iface;
    for (int i = 0; i < 128 && !host && ancestor; ++i) {
        host = accessibleHost(ancestor);
        if (!host) ancestor = ancestor->parent();
    }
    const auto aid = QAccessibleBridgeUtils::accessibleId(iface);
    if (!host || (host != config.window && !IsChild(reinterpret_cast<HWND>(config.window), reinterpret_cast<HWND>(host)))
        || !aid.endsWith(QStringLiteral(".PrueferWidgetSSE.SteuerPruefer")) || request.at("treeAid") != accessibleText(aid)
        || request.at("treeRid") != accessibleRuntimeId(iface, host)) return stale("The checker tree identity changed");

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
        if (invalid || !main || !tree || !model || model != tree->model() || timer.elapsed() > 500)
            throw std::runtime_error("Checker model changed or exceeded its read bound");
    };
    const auto name = request.at("expectedName").get<std::string>();
    const auto label = [&](const QModelIndex &index) {
        const auto value = index.data(Qt::AccessibleTextRole);
        stable();
        const auto text = value.isValid() ? value.toString() : index.data(Qt::DisplayRole).toString();
        stable();
        return accessibleText(text, true);
    };
    const int rows = model->rowCount();
    if (name.empty() || rows < 1 || rows > 1500 || model->canFetchMore(QModelIndex()))
        return unsupported("Incomplete checker list");
    QPersistentModelIndex target;
    for (int row = 0; row < rows; ++row) {
        stable();
        const auto index = model->index(row, 0);
        stable();
        if (!index.isValid() || index.row() != row || index.parent().isValid()) return stale("Invalid checker index");
        if (label(index) != name) continue;
        if (target.isValid()) return noMutationError("ambiguous", "Multiple checker messages match");
        target = index;
    }
    if (!target.isValid() || tree->isRowHidden(target.row(), {}) || !(target.flags() & Qt::ItemIsEnabled))
        return unsupported("No available top-level checker row");
    if (model->rowCount(target) != 1 || model->canFetchMore(target)) return unsupported("No unique checker child");
    stable();
    const QPersistentModelIndex detail(model->index(0, 0, target));
    stable();
    if (!detail.isValid() || detail.parent() != target || label(detail) != name || tree->isRowHidden(0, target))
        return unsupported("No matching checker detail row");
    const QPointer<QLabel> widget = qobject_cast<QLabel *>(tree->indexWidget(detail));
    if (!widget || widget->objectName() != QStringLiteral("SteuerPrueferDetailItemTextBrowser")
        || widget->parentWidget() != tree->viewport()) return unsupported("No exact checker detail widget");
    const bool expanded = tree->isExpanded(target);
    if (expanded != request.at("expectedExpanded") || (!reading && opening == expanded))
        return stale("The checker expansion state changed");
    const auto matches = [&](const QModelIndex &index, const Json &rid) {
        const auto rect = tree->visualRect(index);
        if (rect.isEmpty()) return false;
        const auto center = tree->viewport()->mapToGlobal(rect.center());
        const int children = iface->childCount();
        if (children < 1 || children > 5000) return false;
        for (int i = 0; i < children; ++i) {
            stable();
            auto *item = iface->child(i);
            if (!item || !item->isValid()) return false;
            if (item->role() != QAccessible::TreeItem || accessibleRuntimeId(item, host) != rid) continue;
            return item->rect().contains(center) && accessibleText(item->text(QAccessible::Name), true) == name;
        }
        return false;
    };
    if (!matches(target, request.at("rid")) || (expanded && !matches(detail, request.at("detailRid"))))
        return stale("The accessible checker row is no longer bound to the exact model index");
    stable();
    if (expanded && (!widget->isVisible() || !widget->geometry().intersects(tree->visualRect(detail))))
        return stale("The checker detail widget is not shown on its row");
    const Json card = {{"treeId", objectId(tree)}, {"modelId", objectId(model)}, {"row", target.row()},
        {"rows", rows}, {"labelId", objectId(widget)}};
    Json result = {{"ok", true}, {"checkerProtocol", 1}, {"card", card}, {"name", name}, {"expanded", expanded},
        {"action", op}, {"rid", request.at("rid")}};
    if (reading && request.value("readText", false)) result["text"] = checkerProse(widget);
    stable();
    if (!context() || !target.isValid() || !detail.isValid() || !tree || !tree->isEnabled() || !tree->isVisible()
        || !widget || tree->indexWidget(detail) != widget
        || tree->isExpanded(target) != expanded) return stale("Checker context changed during binding");
    stable();
    if (reading) return result;
    if (request.at("card") != card) return stale("Checker model identity changed");
    if (auto denial = requireEditMutationPermit(); !denial.is_null()) return denial;
    tree->setExpanded(target, opening);
    if (!tree || !target.isValid() || tree->model() != model || tree->isExpanded(target) != opening)
        throw std::runtime_error("The checker expansion change was not confirmed");
    result["expanded"] = opening;
    return result;
}
