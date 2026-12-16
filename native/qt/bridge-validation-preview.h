#pragma once
#include <QtWidgets/QTreeWidget>

// The local checker is a different tree from the global SteuerPruefer.
// Collapsing its panel gives it a zero-height viewport. Its model still
// contains the preview, including the explicit no-hints row.
static Json validationPreviewRows(QTreeView *widget, bool &changed, QObject &guard) {
    const QPointer<QTreeView> tree(widget);
    const QPointer<QAbstractItemModel> model(tree->model());
    if (!model || model->thread() != QThread::currentThread() || tree->rootIndex().isValid()
        || std::strcmp(model->metaObject()->className(), "QTreeModel") || model->signalsBlocked())
        throw std::runtime_error("Unsupported validation preview model");
    const auto invalidate = [&changed] { changed = true; };
    QObject::connect(model, &QAbstractItemModel::dataChanged, &guard, invalidate);
    QObject::connect(model, &QAbstractItemModel::layoutAboutToBeChanged, &guard, invalidate);
    QObject::connect(model, &QAbstractItemModel::modelAboutToBeReset, &guard, invalidate);
    QObject::connect(model, &QAbstractItemModel::rowsAboutToBeInserted, &guard, invalidate);
    QObject::connect(model, &QAbstractItemModel::rowsAboutToBeRemoved, &guard, invalidate);
    QObject::connect(model, &QAbstractItemModel::rowsAboutToBeMoved, &guard, invalidate);
    QObject::connect(model, &QAbstractItemModel::columnsAboutToBeInserted, &guard, invalidate);
    QObject::connect(model, &QAbstractItemModel::columnsAboutToBeRemoved, &guard, invalidate);
    QObject::connect(model, &QAbstractItemModel::columnsAboutToBeMoved, &guard, invalidate);
    QElapsedTimer clock;
    clock.start();
    const auto stable = [&] {
        if (changed || !tree || !model || tree->model() != model || clock.elapsed() > 400)
            throw std::runtime_error("Validation preview changed or exceeded its read bound");
    };
    Json items = Json::array();
    std::size_t bytes = 0;
    const auto visit = [&](auto &&self, const QModelIndex &parent, int depth) -> void {
        stable();
        if (model->canFetchMore(parent)) throw std::runtime_error("Validation preview is incomplete");
        stable();
        const int rows = model->rowCount(parent);
        stable();
        if (rows < 0 || rows > 256 - static_cast<int>(items.size()) || (rows && depth > 8)
            || ((!parent.isValid() || rows) && model->columnCount(parent) != 1))
            throw std::runtime_error("Unexpected validation preview size");
        stable();
        for (int row = 0; row < rows; ++row) {
            if (items.size() >= 256) throw std::runtime_error("Too many validation preview rows");
            const auto index = model->index(row, 0, parent);
            stable();
            if (!index.isValid() || index.model() != model || index.parent() != parent
                || index.row() != row || index.column() != 0 || tree->isRowHidden(row, parent))
                throw std::runtime_error("Unbound or hidden validation preview row");
            stable();
            const auto value = index.data(Qt::DisplayRole);
            stable();
            if (value.metaType().id() != QMetaType::QString)
                throw std::runtime_error("Validation preview row has no display text");
            const auto display = value.toString();
            if (display.trimmed().isEmpty() || display.contains(QChar::Null) || !display.isValidUtf16())
                throw std::runtime_error("Empty validation preview row");
            const auto text = accessibleText(display);
            bytes += text.size();
            if (bytes > 64 * 1024) throw std::runtime_error("Validation preview text exceeds its bound");
            items.push_back({{"depth", depth}, {"text", text}});
            self(self, index, depth + 1);
        }
    };
    visit(visit, QModelIndex(), 0);
    stable();
    return items;
}

static Json qtValidationPreview(QWidget *root, const Json &request) {
    const QPointer<QWidget> main(root);
    if (!main || !menuContext(main, request) || QApplication::activePopupWidget())
        return noMutationError("interference", "The form window or user input changed");
    const auto heading = accessibleText(profiledRowHeading(main), true);
    if (heading.empty() || (request.contains("expectedPage") && request.at("expectedPage") != heading))
        return noMutationError("stale", "The validation page does not match");
    const auto bound = [&] {
        return main && menuContext(main, request) && !QApplication::activePopupWidget()
            && heading == accessibleText(profiledRowHeading(main), true);
    };
    if (!bound()) return noMutationError("interference", "The validation page or window has changed");
    const auto views = main->findChildren<QTreeView *>(QStringLiteral("ValidationPreview"));
    if (views.size() > 1) return noMutationError("ambiguous", "Multiple validation preview trees");
    const QPointer<QTreeView> tree(views.isEmpty() ? nullptr : views.front());
    const QPointer<QAbstractItemModel> model(tree ? tree->model() : nullptr);
    // Keep signal monitoring alive through the form read. A synchronous
    // model refresh would otherwise pair old messages with new field flags.
    bool changed = false;
    QObject guard;
    Json preview = {{"reason", "missing"}, {"rows", Json::array()}};
    Json fields;
    try {
        if (tree) {
            if (tree->window() != main || !tree->parentWidget()
                || std::strcmp(tree->parentWidget()->metaObject()->className(), "ExpandingButton")
                || std::strcmp(tree->metaObject()->className(), "ValidationPreview")
                || !QString::fromStdString(tableSummaryAccessibleId(tree)).endsWith(
                    QStringLiteral(".LibraryFrameSSE.LibrarySplitterSSE.LibraryGroupWidgetSSE.QWidget.ExpandingButton.ValidationPreview")))
                return noMutationError("native-incomplete", "Unrecognized validation preview");
            if (!tree) return noMutationError("interference", "The validation preview was destroyed");
            if (!tree->isVisible()) preview["reason"] = "hidden";
            else if (!tree->isEnabled()) preview["reason"] = "disabled";
            else {
                preview["rows"] = validationPreviewRows(tree, changed, guard);
                preview["reason"] = preview.at("rows").empty() ? Json("empty") : Json(nullptr);
            }
        }
        if (!bound()) return noMutationError("interference", "The validation page changed");
        fields = qtFormValidation(main, request);
    } catch (const std::exception &) {
        return noMutationError("native-incomplete", "Incomplete validation preview or form state");
    }
    if (!bound() || changed || main->findChildren<QTreeView *>(QStringLiteral("ValidationPreview")) != views
        || (!views.isEmpty() && (!tree || tree->window() != main || tree->model() != model))
        || (!preview.at("rows").empty() && (!model || !tree || !tree->isVisible() || !tree->isEnabled())))
        return noMutationError("interference", "The validation page changed during the read");
    if (fields.dump().size() > 128 * 1024)
        return noMutationError("native-incomplete", "Validation field summary exceeds its bound");
    return {{"ok", true}, {"validationProtocol", 1}, {"complete", true}, {"hwnd", config.window},
        {"pid", GetCurrentProcessId()}, {"heading", heading},
        {"preview", std::move(preview)}, {"fields", std::move(fields)}};
}
