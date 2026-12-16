#pragma once
#include <QtCore/QHash>
#include <QtCore/QRegularExpression>
#include <QtCore/QSet>
#include <QtWidgets/QCheckBox>
#include <QtWidgets/QRadioButton>
#include <QtWidgets/QTextEdit>

// Only established SSE dynamic properties on the current form are read.
// In particular, a missing flag is not a successful validation.
namespace FormRead {
static Json validity(QWidget *widget) {
    if (!widget->dynamicPropertyNames().contains("contentIsValid")) return nullptr;
    const auto value = widget->property("contentIsValid");
    if (value.metaType().id() != QMetaType::Bool || value.isNull()) return nullptr;
    return value.toBool();
}

static bool structural(const QString &path) {
    static const QRegularExpression allowed(QStringLiteral(
        "\\A[A-Za-z_][A-Za-z0-9_+-]*(?:\\.(?:[A-Za-z_][A-Za-z0-9_+-]*|\\([0-9]{1,6}\\)))*\\z"));
    static const QRegularExpression digits(QStringLiteral("[0-9]{7}"));
    return path.size() <= 1024 && allowed.match(path).hasMatch() && !digits.match(path).hasMatch();
}

static QString nodeName(QWidget *widget) {
    if (!widget->dynamicPropertyNames().contains("nodename")) return {};
    const auto node = widget->property("nodename");
    if (node.metaType().id() != QMetaType::QString || !structural(node.toString())) return {};
    return node.toString();
}

static Json optionalText(const QString &text) {
    if (text.isEmpty()) return nullptr;
    return accessibleText(text);
}

// Read only static caption widgets or the text printed on a switch. Never
// derive captions from a neighboring value, tooltip, help text or document.
static QString caption(QString text) {
    if (text.size() > 2048 || text.contains('<') || text.contains('\\') || text.contains("://")) return {};
    return text.replace(QStringLiteral("&#8203;"), QString()).remove(QChar(0x200b))
        .replace(QStringLiteral("&nbsp;"), QStringLiteral(" ")).replace(QStringLiteral("&amp;"), QStringLiteral("&"))
        .simplified();
}

static bool protectedInput(QWidget *widget) {
    if (widget->inputMethodHints().testFlag(Qt::ImhHiddenText)
        || widget->inputMethodHints().testFlag(Qt::ImhSensitiveData)) return true;
    if (const auto *line = qobject_cast<QLineEdit *>(widget); line && line->echoMode() != QLineEdit::Normal) return true;
    const auto *iface = QAccessible::queryAccessibleInterface(widget);
    return !iface || !iface->isValid() || iface->state().passwordEdit;
}

static Json tableInfo(QTableView *table, Json item) {
    if (!table->model() || table->model()->thread() != QThread::currentThread()
        || std::strcmp(table->metaObject()->className(), "DialogUITable") != 0
        || std::strcmp(table->model()->metaObject()->className(), "DialogUITableModel") != 0)
        throw std::runtime_error("Unbound form table");
    TableModelReadScope scope(table);
    const auto rootIndex = scope.rootIndex();
    const int rows = scope.read([&](auto *model) { return model->rowCount(rootIndex); });
    const int columns = scope.read([&](auto *model) { return model->columnCount(rootIndex); });
    if (rows < 0 || rows > 100000 || columns < 0 || columns > 256
        || scope.read([&](auto *model) { return model->canFetchMore(rootIndex); }))
        throw std::runtime_error("The form table cannot be inventoried completely");
    Json headers = Json::array();
    for (int c = 0; c < columns; ++c) {
        const auto text = scope.read([&](auto *model) { return model->headerData(c, Qt::Horizontal, Qt::DisplayRole); });
        headers.push_back(accessibleText(caption(text.toString()), true));
    }
    item["modelRows"] = rows;
    item["modelColumns"] = columns;
    item["headers"] = std::move(headers);
    // No business-row count is inferred from a raw SSE model size.
    item["rowsMayIncludePlaceholders"] = true;
    return item;
}

static Json fieldInfo(QWidget *widget, Json item, const QHash<QString, QString> &captions, bool values) {
    const QPointer<QWidget> target(widget);
    if (protectedInput(widget)) return nullptr;
    if (!target) throw std::runtime_error("The form control was destroyed");
    QPointer<QLineEdit> line = qobject_cast<QLineEdit *>(widget);
    const auto *combo = qobject_cast<QComboBox *>(widget);
    const auto *spin = qobject_cast<QAbstractSpinBox *>(widget);
    const auto *check = qobject_cast<QCheckBox *>(widget);
    const auto *radio = qobject_cast<QRadioButton *>(widget);
    const bool editable = combo && combo->isEditable();
    const auto verifyEditor = [&] {
        if (!target || ((editable || spin) && (!line || !widget->isAncestorOf(line)))
            || (combo && (editable != combo->isEditable() || line.data() != combo->lineEdit())))
            throw std::runtime_error("The form editor changed");
    };
    QString text, label, group;
    bool readOnly = false;
    Json checked = nullptr, currentIndex = nullptr, optionCount = nullptr;
    if (combo) {
        item["type"] = "ComboBox";
        line = combo->lineEdit();
        if (editable && (!line || protectedInput(line))) return nullptr;
        verifyEditor();
        const int count = combo->count();
        verifyEditor();
        const int index = combo->currentIndex();
        if (count < 0 || count > 100000 || index < -1 || index >= count)
            throw std::runtime_error("Invalid form dropdown state");
        optionCount = count;
        currentIndex = index;
        readOnly = line && line->isReadOnly();
        if (values) text = combo->currentText();
    } else if (spin) {
        item["type"] = "SpinBox";
        line = spin->findChild<QLineEdit *>(QString(), Qt::FindDirectChildrenOnly);
        if (!line || protectedInput(line)) return nullptr;
        verifyEditor();
        readOnly = spin->isReadOnly();
        if (values) text = spin->text();
    } else if (line) {
        item["type"] = "Edit";
        readOnly = line->isReadOnly();
        if (values) text = line->text();
    } else if (check || radio) {
        item["type"] = check ? "CheckBox" : "RadioButton";
        const auto *button = qobject_cast<QAbstractButton *>(widget);
        label = caption(button->text());
        if (values) {
            if (check && check->checkState() == Qt::PartiallyChecked) checked = "mixed";
            else checked = button->isChecked();
        }
    } else if (const auto *rich = qobject_cast<QTextEdit *>(widget)) {
        item["type"] = "TextEdit";
        readOnly = rich->isReadOnly();
        if (values) text = rich->toPlainText();
    } else if (const auto *plain = qobject_cast<QPlainTextEdit *>(widget)) {
        item["type"] = "TextEdit";
        readOnly = plain->isReadOnly();
        if (values) text = plain->toPlainText();
    } else return nullptr;
    verifyEditor();
    QString path = widget->objectName().section('.', 0, -2);
    // Multiple amount fields may share one caption. Keep the exact structural
    // names so that a row's base and tax amount are still distinguishable.
    for (bool immediate = true; path.size() > 1; immediate = false) {
        const auto match = captions.value(path);
        if (!match.isEmpty()) {
            if (immediate && label.isEmpty()) label = match;
            else if (match != label) { group = match; break; }
        }
        path.truncate(path.lastIndexOf('.'));
    }
    item["label"] = optionalText(label);
    item["group"] = optionalText(group);
    item["readOnly"] = readOnly;
    item["hasValidator"] = line && line->validator();
    item["hasInputMask"] = line && !line->inputMask().isEmpty();
    item["maxLength"] = line ? Json(line->maxLength()) : Json(nullptr);
    item["acceptableInput"] = spin ? Json(spin->hasAcceptableInput()) : line ? Json(line->hasAcceptableInput()) : Json(nullptr);
    verifyEditor();
    item["optionCount"] = optionCount;
    if (values) {
        item["value"] = checked.is_null() ? Json(accessibleText(text)) : Json(nullptr);
        item["empty"] = checked.is_null() ? Json(text.isEmpty()) : Json(nullptr);
        item["checked"] = checked;
        item["currentIndex"] = currentIndex;
    }
    return item;
}

static Json read(QWidget *root, const Json &request, bool values) {
    const QPointer<QWidget> main(root);
    const auto context = [&] {
        return main && menuContext(main, request) && !QApplication::activePopupWidget()
            && main->thread() == QThread::currentThread();
    };
    if (!context()) return noMutationError("interference", "The form window or user input changed");
    const auto heading = profiledRowHeading(root);
    if (heading.isEmpty() || (request.contains("expectedPage") && request.at("expectedPage") != accessibleText(heading, true)))
        return noMutationError("stale", "The form heading is missing or changed");
    QPointer<QWidget> dialog;
    for (auto *candidate : root->findChildren<QWidget *>(QStringLiteral("/"))) {
        if (!candidate->isVisible() || candidate->window() != root
            || std::strcmp(candidate->metaObject()->className(), "DialogUIDialog") != 0) continue;
        if (dialog) return noMutationError("ambiguous", "Multiple visible input forms");
        dialog = candidate;
    }
    if (!dialog) return noMutationError("form-unavailable", "No active SSE input form");
    QPointer<QScrollBar> bar;
    QPointer<QWidget> body;
    const auto state = pageScrollState(main, bar, &body);
    if (!body || !dialog || std::strcmp(body->metaObject()->className(), "DialogUI") != 0 || !body->isAncestorOf(dialog))
        return noMutationError("stale", "The dialog is outside the bound form");
    const QPointer<QWidget> view = body->parentWidget();
    const auto dialogNode = nodeName(dialog);
    const auto valid = validity(dialog);
    QElapsedTimer timer;
    timer.start();
    const auto stable = [&] {
        if (!main || !dialog || !body || !view || !bar || !body->isAncestorOf(dialog)
            || body->parentWidget() != view || !dialog->isVisible() || timer.elapsed() > 750)
            throw std::runtime_error("The form changed or exceeded its read budget");
    };
    // Capture identities before any model or validator can refresh another
    // control. Recheck even the fields already visited before publishing.
    struct Control {
        QPointer<QWidget> widget;
        QString name, node;
        Json valid;
        bool enabled, inViewport;
    };
    const auto inViewport = [&](QWidget *widget) {
        return QRect(widget->mapTo(view, QPoint()), widget->size()).intersects(view->rect());
    };
    const auto verify = [&](const Control &field) {
        stable();
        auto *widget = field.widget.data();
        if (!widget || !widget->isVisible() || widget->window() != root || !dialog->isAncestorOf(widget)
            || widget->objectName() != field.name || nodeName(widget) != field.node || validity(widget) != field.valid
            || widget->isEnabled() != field.enabled || inViewport(widget) != field.inViewport)
            throw std::runtime_error("A bound form control changed");
    };
    QHash<QString, QString> captions;
    std::vector<Control> fields;
    std::vector<QPointer<QWidget>> stack{dialog};
    int visited = 0, uncovered = 0;
    while (!stack.empty()) {
        stable();
        auto *widget = stack.back().data();
        stack.pop_back();
        if (!widget || widget->thread() != QThread::currentThread() || ++visited > 50000)
            throw std::runtime_error("Incomplete form widget inventory");
        if (!widget->isVisibleTo(body) || widget->window() != root) continue;
        const auto name = widget->objectName();
        const auto klass = QByteArray(widget->metaObject()->className());
        if (klass == "DialogUILabel" && name.endsWith(".Caption")) {
            const auto key = name.chopped(8);
            if (const auto *label = qobject_cast<QLabel *>(widget); label && key.startsWith("/.") && structural(key.mid(2)))
                captions.insert(key, captions.contains(key) ? QString() : caption(label->text()));
            continue;
        }
        // A table owns its delegate editors. A dropdown or spin control owns
        // its proxy editor. Emit only the single logical parent in each case.
        if (qobject_cast<QLineEdit *>(widget) || qobject_cast<QAbstractSpinBox *>(widget)
            || qobject_cast<QComboBox *>(widget) || qobject_cast<QPlainTextEdit *>(widget)
            || qobject_cast<QTextEdit *>(widget) || qobject_cast<QCheckBox *>(widget)
            || qobject_cast<QRadioButton *>(widget) || qobject_cast<QAbstractItemView *>(widget)
            || (qobject_cast<QAbstractButton *>(widget) && static_cast<QAbstractButton *>(widget)->isCheckable())) {
            if (!klass.startsWith("DialogUI") || !name.startsWith("/.") || name.size() > 1024
                || !structural(name.mid(2)) || name.contains("kommentar", Qt::CaseInsensitive)
                || name.contains("notiz", Qt::CaseInsensitive) || name.contains("bemerkung", Qt::CaseInsensitive)
                || (qobject_cast<QAbstractItemView *>(widget) && klass != "DialogUITable")) {
                ++uncovered;
            } else {
                if (fields.size() >= 576) throw std::runtime_error("Too many form fields");
                fields.push_back({widget, name, nodeName(widget), validity(widget), widget->isEnabled(), inViewport(widget)});
            }
            continue;
        }
        for (auto *child : widget->children()) {
            if (!child->isWidgetType()) continue;
            if (stack.size() + visited >= 50000) throw std::runtime_error("Too many widgets in form");
            stack.emplace_back(static_cast<QWidget *>(child));
        }
    }

    Json controls = Json::array(), tables = Json::array();
    QSet<QString> seen;
    std::size_t bytes = 0;
    for (auto it = fields.crbegin(); it != fields.crend(); ++it) {
        verify(*it);
        auto *widget = it->widget.data();
        const auto &name = it->name;
        if (seen.contains(name)) return noMutationError("ambiguous", "Duplicate form control name");
        seen.insert(name);
        const auto &node = it->node;
        const bool matched = !dialogNode.isEmpty() && node == dialogNode + name.mid(1);
        Json item = {{"objectName", utf8(name)}, {"nodeName", matched ? Json(utf8(node)) : Json(nullptr)},
            {"enabled", it->enabled}, {"inViewport", it->inViewport}, {"contentIsValid", it->valid}};
        auto *table = qobject_cast<QTableView *>(widget);
        item = table ? tableInfo(table, std::move(item)) : fieldInfo(widget, std::move(item), captions, values);
        verify(*it);
        if (item.is_null()) { ++uncovered; continue; }
        bytes += item.dump().size();
        if (bytes > 2 * 1024 * 1024) throw std::runtime_error("The form response exceeds the byte limit");
        if (table) tables.push_back(std::move(item));
        else controls.push_back(std::move(item));
        if (tables.size() > 64 || controls.size() > 512) throw std::runtime_error("Too many form fields or tables");
    }
    stable();
    QPointer<QScrollBar> afterBar;
    QPointer<QWidget> afterBody;
    if (!context() || pageScrollState(main, afterBar, &afterBody) != state || afterBody != body || afterBar != bar
        || !dialog || nodeName(dialog) != dialogNode || validity(dialog) != valid || profiledRowHeading(main) != heading)
        return noMutationError("stale", "The form identity or content changed while reading");
    for (const auto &field : fields) verify(field);
    stable();
    return {{"ok", true}, {"formProtocol", 1}, {"pid", GetCurrentProcessId()}, {"hwnd", config.window},
        {"heading", accessibleText(heading, true)}, {"complete", true}, {"includeValues", values},
        {"dialogNodeName", optionalText(dialogNode)}, {"dialogContentValid", valid}, {"uncovered", uncovered},
        {"fields", std::move(controls)}, {"tables", std::move(tables)}};
}
} // namespace FormRead

static Json qtFormState(QWidget *root, const Json &request) {
    return FormRead::read(root, request, request.value("includeValues", false));
}

// Reuse the same form binding for the passive checker. A widget's validator
// checks presentation constraints. Only the application's own boolean counts.
static Json qtFormValidation(QWidget *root, const Json &request) {
    const auto result = FormRead::read(root, request, false);
    Json invalid = Json::array();
    if (!result.value("ok", false)) {
        if (result.value("code", std::string()) != "form-unavailable")
            throw std::runtime_error("Unable to confirm the bound form for validation");
        return {{"available", false}, {"checked", 0}, {"uncovered", 0}, {"invalid", invalid}, {"dialogContentValid", nullptr}};
    }
    int checked = 0, uncovered = result.at("uncovered").get<int>();
    for (const auto *key : {"fields", "tables"}) {
        for (const auto &field : result.at(key)) {
            const auto &flag = field.at("contentIsValid");
            if (!flag.is_boolean()) { ++uncovered; continue; }
            ++checked;
            if (!flag.get<bool>()) invalid.push_back({{"objectName", field.at("objectName")},
                {"type", field.value("type", "Table")}, {"label", field.contains("label") ? field.at("label") : Json(nullptr)}});
        }
    }
    return {{"available", true}, {"checked", checked}, {"uncovered", uncovered}, {"invalid", std::move(invalid)},
        {"dialogContentValid", result.at("dialogContentValid")}};
}
