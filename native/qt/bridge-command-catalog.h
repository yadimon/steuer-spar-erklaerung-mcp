#pragma once

// Read only initialized controls. Never open a popup or ask a lazy menu to
// populate itself. The public catalog contains neither file history nor
// arbitrary QObject names, shortcuts, action handles or developer commands.
static Json qtCommandCatalog(QWidget *root, const Json &request) {
    const QPointer<QWidget> main(root);
    const auto current = [&] {
        return main && menuContext(main, request) && !QApplication::activePopupWidget();
    };
    if (!current()) return noMutationError("interference", "The command window or input epoch changed");
    const auto toolbars = main->findChildren<QWidget *>(QStringLiteral("MainToolBar"));
    if (toolbars.size() != 1 || toolbars.front()->window() != main
        || std::strcmp(toolbars.front()->metaObject()->className(), "MainToolBarSSE") != 0)
        return noMutationError("native-incomplete", "The main toolbar is not uniquely bound");
    const QPointer<QWidget> bar(toolbars.front());
    const QStringList tools = {"tb_sichern", "tb_drucken", "tb_anlage", "tb_formular", "tb_ergebnis",
        "tb_pruefer", "tb_faden", "tb_berater", "tb_kompass"};
    const QStringList labels = {"Sichern", "Drucken", "Anlage", "Formular", "Ergebnis", "Prüfer",
        "Roter Faden", "Steuerwissen", "SteuerKompass"};
    Json items = Json::array();
    const auto buttons = bar->findChildren<QAbstractButton *>();
    if (buttons.size() > 128) return noMutationError("native-incomplete", "Unexpected toolbar size");
    for (auto *button : buttons) {
        if (!button->isVisible() || button->window() != main || !tools.contains(button->objectName())) continue;
        const auto text = button->text().remove('&').trimmed();
        if (!labels.contains(text)) continue;
        items.push_back({{"type", "Button"}, {"name", utf8(text)}, {"on", button->isEnabled()},
            {"checkable", button->isCheckable()}, {"checked", button->isChecked()}});
    }
    const QStringList treeCommands = {"Dialog als fertig markieren", "Dialog als unfertig markieren",
        "Zweig als fertig markieren", "Zweig als unfertig markieren", "Markierung entfernen",
        "Markierung im Zweig entfernen", "Baum komplett aufklappen", "Baum komplett zuklappen"};
    for (auto *menu : main->findChildren<QMenu *>()) {
        if (std::strcmp(menu->metaObject()->className(), "NavigationContextMenu") != 0) continue;
        const auto actions = menu->actions();
        if (actions.size() > 128) return noMutationError("native-incomplete", "Unexpected context menu size");
        for (auto *action : actions) {
            if (!action || action->isSeparator() || action->menu() || !action->isVisible()
                || action->thread() != QThread::currentThread() || menuTransmission(action->objectName())) continue;
            const auto text = action->text().remove('&').trimmed();
            if (!treeCommands.contains(text)) continue;
            items.push_back({{"type", "MenuItem"}, {"name", utf8(text)}, {"on", action->isEnabled()},
                {"checkable", action->isCheckable()}, {"checked", action->isChecked()}});
        }
    }
    if (!current() || !bar || items.size() > 64)
        return noMutationError("native-incomplete", "The bound command catalog changed");
    const auto count = items.size();
    return {{"ok", true}, {"catalogProtocol", 1}, {"scope", "commands"}, {"items", std::move(items)},
        {"pid", GetCurrentProcessId()}, {"hwnd", config.window}, {"complete", true}, {"count", count}};
}
