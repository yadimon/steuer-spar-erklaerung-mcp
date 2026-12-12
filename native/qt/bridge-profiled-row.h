#pragma once
#include <QtCore/QRegularExpression>
#include <QtCore/QDate>

// Bind the business table and its own page header and save button. None of
// these checks depends on whichever application currently owns OS input.
static QString profiledRowHeading(QWidget *root) {
    QStringList headings;
    for (auto *label : root->findChildren<QLabel *>()) {
        auto *parent = label->parentWidget();
        if (parent && parent->objectName() == QStringLiteral("ClientHeader") && label->isVisible()
            && !label->text().trimmed().isEmpty()) headings.append(label->text().trimmed());
    }
    return headings.size() == 1 ? headings.front() : QString();
}

static bool profiledRowEditorFree(QTableView *view, const Json &binding, bool permitUnchangedNumber = false) {
    if (!view || !view->viewport() || !view->isVisible() || !view->isEnabled()
        || QApplication::activeModalWidget() || QApplication::activePopupWidget()) return false;
    for (auto *widget : view->viewport()->findChildren<QWidget *>()) {
        if (!widget->isVisible()) continue;
        const auto current = view->currentIndex();
        auto *editor = qobject_cast<QLineEdit *>(widget);
        if (!permitUnchangedNumber || !editor || editor->isModified() || !tablePositionNumberDelegate(view, current, editor)
            || !tableNumberEditorIdentity(editor, view, current, binding)) return false;
    }
    return true;
}

static std::string profiledRowCellRid(QTableView *view, int row, int column) {
    auto *iface = QAccessible::queryAccessibleInterface(view);
    auto *grid = iface && iface->isValid() ? iface->tableInterface() : nullptr;
    auto *cell = grid ? grid->cellAt(row, column) : nullptr;
    auto *position = cell && cell->isValid() ? cell->tableCellInterface() : nullptr;
    if (!position || position->table() != iface || position->rowIndex() != row || position->columnIndex() != column
        || position->rowExtent() != 1 || position->columnExtent() != 1 || cell->state().disabled)
        throw std::runtime_error("The exact accessible model cell is unavailable");
    std::uint64_t host = 0;
    for (auto *parent = cell; parent && !host; parent = parent->parent()) host = accessibleHost(parent);
    if (!host || (host != config.window && !IsChild(reinterpret_cast<HWND>(config.window), reinterpret_cast<HWND>(host))))
        throw std::runtime_error("The accessible cell belongs to another window");
    return accessibleRuntimeId(cell, host);
}

// Resolve a public UIA RuntimeId against complete Qt model coordinates,
// including offscreen cells. This is read-only and never positions the view.
static Json tableTargetIdentity(QWidget *root, const Json &request) {
    const auto reject = [](const char *why) { return noMutationError("stale", why); };
    if (request.at("expectedRootHwnd") != config.window || request.at("expectedPid") != GetCurrentProcessId()
        || !root->isEnabled() || QApplication::activeModalWidget()) return reject("The bound window changed");
    const QPointer<QTableView> view = qobject_cast<QTableView *>(resolve(request, root));
    if (!view || !view->isVisible() || !view->isEnabled() || !view->model() || view->rootIndex().isValid()
        || std::strcmp(view->metaObject()->className(), "DialogUITable") != 0) return reject("The bound input table changed");
    const auto raw = tableModelRead(view, {{"maxRows", 1000}});
    const auto binding = tableCursorFocusBinding(view, raw);
    if (!binding.is_object() || binding.at("modelId") != request.at("modelId") || binding.at("tableAid") != request.at("tableAid")
        || binding.at("modelFingerprint") != request.at("modelFingerprint")) return reject("The complete target model changed");
    TableModelReadScope scope(view);
    Json hit = nullptr;
    for (int row = 0; row < raw.at("rows").get<int>(); ++row) {
        if (view->isRowHidden(row)) continue;
        const auto &cells = raw.at("values").at(row);
        for (int column = 0; column < static_cast<int>(cells.size()); ++column) {
            const auto &cell = cells.at(column);
            const int flags = cell.at("flags").get<int>();
            if (view->isColumnHidden(column) || (flags & 33) != 33 || (flags & 16) != 0 || !cell.at("checkState").is_null()
                || !cell.at("display").is_string() || cell.at("display") != request.at("text")) continue;
            const auto rid = profiledRowCellRid(view, row, column);
            scope.check();
            if (request.contains("targetRid") && request.at("targetRid") != rid) continue;
            if (!hit.is_null()) return reject("The requested cell is ambiguous");
            hit = {{"ok", true}, {"row", row}, {"column", column}, {"targetRid", rid}};
        }
    }
    return hit.is_null() ? reject("The requested cell is absent") : hit;
}

static Json profiledRowMutation(QWidget *root, const Json &request) {
    const auto reject = [](const char *why) { return noMutationError("precondition-failed", why); };
    const auto uncertain = [](const char *why) {
        auto failure = error("row-outcome-unknown", why); failure["outcomeUnknown"] = true; return failure;
    };
    const bool remove = request.at("kind") == "delete";
    const bool description = request.at("kind") == "description";
    const bool add = request.at("kind") == "add";
    if ((!remove && !description && !add && request.at("kind") != "amount") || request.at("expectedRootHwnd") != config.window
        || request.at("expectedPid") != GetCurrentProcessId()
        || profiledRowHeading(root) != QStringLiteral("Beiträge, Gebühren und Abgaben"))
        return reject("The bound window or profiled row operation does not match");
    const auto windowMatches = [&](bool checkDirty = true) {
        auto *iface = QAccessible::queryAccessibleInterface(root);
        const auto buttons = root->findChildren<QAbstractButton *>(QStringLiteral("tb_sichern"));
        return (!request.value("requireBackground", false) || GetForegroundWindow() != reinterpret_cast<HWND>(config.window))
            && iface && iface->isValid() && accessibleText(iface->text(QAccessible::Name)) == request.at("windowTitle")
            && buttons.size() == 1 && buttons.front()->isVisible()
            && QString::fromStdString(tableSummaryAccessibleId(buttons.front())).endsWith(QStringLiteral(".MainToolBar.tb_sichern"))
            && (!checkDirty || buttons.front()->isEnabled() == request.at("dirty"));
    };
    if (!windowMatches()) return reject("The case window or its save state changed");
    const QPointer<QTableView> view = qobject_cast<QTableView *>(resolve(request, root));
    if (!view || !view->selectionModel() || !view->model() || view->rootIndex().isValid()) return reject("The table model is unbound");
    TableModelReadScope preparation(view);
    const auto capture = [&] { return tableSnapshot({{"maxRows", 1000}, {"sumLabel", "Summe"}, {"sumOccurrence", 1},
        {"withCursorFocusBinding", true}}, root); };
    const auto before = capture();
    if (!before.value("ok", false) || !before.at("cursorFocusBinding").is_object()) return reject("No complete bound table");
    const auto &binding = before.at("cursorFocusBinding");
    if (binding.at("tableId") != request.at("objectId") || binding.at("modelId") != request.at("modelId")
        || binding.at("modelFingerprint") != request.at("modelFingerprint")
        || binding.at("tableName") != "/.Bankgebuehren.Tab" || binding.at("tableAid") != request.at("tableAid")
        || !QString::fromStdString(binding.at("tableAid")).contains(QStringLiteral(".RedThreadContent."))
        || before.at("table").at("class") != "DialogUITable" || before.at("table").at("modelClass") != "DialogUITableModel"
        || before.at("headers") != Json::array({"Nr.", "Datum", "Bezeichnung", "Betrag", "N", "%", "Netto"})
        || !before.at("hiddenColumns").empty() || before.at("summary") != request.at("summary"))
        return reject("The page table, summary or complete model changed");
    preparation.check();
    if (!profiledRowEditorFree(view, binding, true))
        return noMutationError("editor-open", "The table has an open editor with unproven content");
    const QPointer<QAbstractItemModel> model = view->model();
    const int row = request.at("row").get<int>(), column = request.at("column").get<int>();
    const int rows = before.at("rows").get<int>();
    if (add) {
        if (row < 0 || row != rows - 1 || rows >= 1000 || column != 3 || !before.at("hiddenRows").empty())
            return reject("Expected one visible, trailing input row");
        const auto &slot = before.at("values").at(row);
        const Json empty = Json::array({"", "", "", "0,00", nullptr, "0", "0,00"});
        const int flags[] = {35, 35, 35, 35, 49, 35, 1};
        for (int i = 0; i < 7; ++i) {
            const auto &cell = slot.at(i);
            if (cell.at("flags") != flags[i] || cell.at("display") != empty.at(i) || cell.at("edit") != empty.at(i)
                || (i == 4 ? cell.at("checkState") != 0 : !cell.at("checkState").is_null()))
                return reject("The input row has unexpected defaults or permissions");
        }
        const auto date = QString::fromStdString(request.at("date"));
        const auto name = QString::fromStdString(request.at("description"));
        const auto amount = QString::fromStdString(request.at("value"));
        static const QRegularExpression currency(QStringLiteral("\\A-?(?:0|[1-9][0-9]{0,9}),[0-9]{2}\\z"));
        static const QRegularExpression text(QStringLiteral("\\A[^\\x00-\\x1f\\x7f]{0,160}\\z"));
        if (!currency.match(amount).hasMatch() || amount == QStringLiteral("0,00") || amount == QStringLiteral("-0,00")
            || !text.match(name).hasMatch() || (!date.isEmpty() && !QDate::fromString(date + QStringLiteral(".2025"),
                QStringLiteral("dd.MM.yyyy")).isValid())) return reject("Invalid untaxed row");
        const QPointer<QWidget> owner(root);
        const auto bound = [&] { return owner && view && model && view->model() == model && owner->isEnabled()
            && !QApplication::activeModalWidget() && !QApplication::activePopupWidget()
            && profiledRowHeading(owner) == QStringLiteral("Beiträge, Gebühren und Abgaben"); };
        const auto wasForeground = GetForegroundWindow() == reinterpret_cast<HWND>(config.window);
        const QPersistentModelIndex first = model->index(row, 3);
        if (!first.isValid() || !bound() || !windowMatches()) return reject("The page changed before appending");
        preparation.check();
        if (auto refusal = requireEditMutationPermit(); !refusal.is_null()) return refusal;
        Json rids = Json::object();
        for (int field : {3, 1, 2}) {
            const auto &value = field == 3 ? amount : field == 1 ? date : name;
            if (value.isEmpty()) continue;
            if (!bound() || !first.isValid() || first.row() != row || model->rowCount() != (field == 3 ? rows : rows + 1))
                return uncertain("The table changed while adding a row");
            const QPersistentModelIndex index = model->index(row, field);
            const auto prior = QString::fromStdString(empty.at(field));
            if (!index.isValid() || index.data(Qt::EditRole).toString() != prior || index.data(Qt::DisplayRole).toString() != prior
                || !index.flags().testFlag(Qt::ItemIsEditable) || !bound() || !windowMatches(field == 3)
                || !model || !index.isValid() || index.model() != model.data() || index.row() != row || index.column() != field
                || !first.isValid() || first.model() != model.data() || first.row() != row || first.column() != 3
                || !model->setData(index, value, Qt::EditRole) || !bound() || !first.isValid() || first.row() != row)
                return uncertain("The model did not accept the requested field");
        }
        if (model->rowCount() != rows + 1) return uncertain("The input row was not materialized exactly once");
        TableModelReadScope resultScope(view);
        for (int field : {1, 2, 3}) {
            if ((field == 1 && date.isEmpty()) || (field == 2 && name.isEmpty())) continue;
            rids[std::to_string(field)] = profiledRowCellRid(view, row, field);
            resultScope.check();
        }
        return {{"ok", true}, {"row", row}, {"cellRids", rids}, {"targetForegroundBefore", wasForeground},
            {"targetForegroundAfter", GetForegroundWindow() == reinterpret_cast<HWND>(config.window)}, {"physicalInputUsed", false}};
    }
    if (row < 0 || row >= rows - 1 || column < 0 || column >= 7 || view->isRowHidden(row))
        return reject("The target is not an existing visible data row");
    const auto &cells = before.at("values").at(row);
    const auto &source = cells.at(column);
    const auto flags = source.at("flags").get<int>();
    if ((flags & 33) != 33 || (flags & 16) != 0 || !source.at("checkState").is_null()
        || source.at("display") != request.at("text") || !cells.at(0).at("display").is_string()
        || cells.at(0).at("display") != cells.at(0).at("edit"))
        return reject("The target cell identity changed");
    // The model keeps Nr. blank on new entries. Only a populated, non-slot
    // row with an exact public cell identity can be targeted in this state.
    if (cells.at(0).at("display") == "" && (!request.contains("targetRid") || request.at("text") == ""
        || (cells.at(2).at("display") == "" && cells.at(3).at("display") == "0,00")))
        return reject("The unnumbered row needs a populated cell and its exact runtime ID");
    const auto rid = profiledRowCellRid(view, row, column);
    if (request.contains("targetRid") && request.at("targetRid") != rid)
        return noMutationError("stale", "The target cell runtime ID changed");
    if (!view || !model || view->model() != model) return reject("The target model was replaced");
    const QPersistentModelIndex target = model->index(row, column);
    const QPersistentModelIndex field = model->index(row, description ? 2 : 3);
    if (!target.isValid() || !field.isValid() || !model->flags(field).testFlag(Qt::ItemIsEditable))
        return reject("No profiled editable field");
    const auto fieldRid = profiledRowCellRid(view, row, field.column());
    const auto wasForeground = GetForegroundWindow() == reinterpret_cast<HWND>(config.window);
    const auto checkpoint = [&] { return view && model && target.isValid() && target.row() == row
        && field.isValid() && field.row() == row && view->model() == model && view->selectionModel()
        && root->isEnabled() && !QApplication::activeModalWidget() && !QApplication::activePopupWidget()
        && profiledRowHeading(root) == QStringLiteral("Beiträge, Gebühren und Abgaben") && windowMatches(); };
    if (!checkpoint()) return reject("The page changed while binding the exact target");
    if (remove) {
        const auto *meta = view->metaObject();
        const int slot = meta->indexOfSlot("onTableDeleteLine()");
        if (slot < meta->methodOffset() || meta->method(slot).parameterCount() != 0)
            return reject("The profiled table has no own zero-argument delete command");
        const auto command = meta->method(slot);
        // Selecting an editable cell opens a delegate in the product. The
        // profiled checkbox can hold the current row without editing it.
        const QPersistentModelIndex anchor = model->index(row, 4);
        const auto anchorFlags = model->flags(anchor);
        if (!anchor.isValid() || !anchorFlags.testFlag(Qt::ItemIsSelectable) || !anchorFlags.testFlag(Qt::ItemIsEnabled)
            || !anchorFlags.testFlag(Qt::ItemIsUserCheckable) || anchorFlags.testFlag(Qt::ItemIsEditable))
            return reject("The bound row has no non-editing selection anchor");
        preparation.check();
        if (auto refusal = requireEditMutationPermit(); !refusal.is_null()) return refusal;
        view->selectionModel()->setCurrentIndex(anchor, QItemSelectionModel::ClearAndSelect);
        if (!checkpoint()) return uncertain("The table changed while selecting the row");
        TableModelReadScope selectedModel(view);
        const auto selected = capture();
        if (!checkpoint() || !selected.value("ok", false) || selected.at("summary") != before.at("summary")
            || selected.at("cursorFocusBinding").at("modelFingerprint") != binding.at("modelFingerprint")
            || selected.at("cursorFocusBinding").at("modelId") != binding.at("modelId")
            || !profiledRowEditorFree(view, binding) || profiledRowCellRid(view, row, column) != rid)
            return uncertain("Selection changed the bound model or opened an editor");
        if (!checkpoint() || !anchor.isValid() || view->currentIndex() != anchor || !view->selectionModel()->isSelected(anchor))
            return uncertain("The table did not retain the row anchor");
        const auto selection = view->selectionModel()->selectedIndexes();
        if (selection.isEmpty() || std::any_of(selection.cbegin(), selection.cend(), [&](const QModelIndex &index) {
            return !index.isValid() || index.model() != model || index.parent().isValid() || index.row() != row;
        })) return uncertain("The table selected another row");
        selectedModel.check();
        if (!command.invoke(view, Qt::DirectConnection)) return uncertain("The bound table delete command did not complete");
    } else {
        const auto value = QString::fromStdString(request.at("value"));
        static const QRegularExpression currency(QStringLiteral("^-?[0-9]{1,10},[0-9]{2}$"));
        static const QRegularExpression descriptionText(QStringLiteral("^[^\\x00-\\x1f\\x7f]{1,160}$"));
        if (!(description ? descriptionText : currency).match(value).hasMatch()) return reject("Invalid profiled field value");
        const bool changed = field.data(Qt::EditRole).toString() != value || field.data(Qt::DisplayRole).toString() != value;
        preparation.check();
        // A numerically identical amount can have thousands separators in the
        // product. The caller verifies both roles and the full model again.
        if (changed && !request.value("verifyOnly", false)) {
            if (auto refusal = requireEditMutationPermit(); !refusal.is_null()) return refusal;
            if (!model->setData(field, value, Qt::EditRole)) return uncertain("The product model did not accept the field value");
        }
    }
    return {{"ok", true}, {"row", row}, {"column", column}, {"targetRid", rid}, {"fieldRid", fieldRid},
        {"targetForegroundBefore", wasForeground}, {"targetForegroundAfter", GetForegroundWindow() == reinterpret_cast<HWND>(config.window)},
        {"physicalInputUsed", false}};
}
