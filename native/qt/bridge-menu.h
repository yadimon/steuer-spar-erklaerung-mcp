#pragma once
#include <QtWidgets/QMenu>
#include <QtWidgets/QMenuBar>

// The ordinary window inventory excludes shadow classes. A menu read instead
// needs the exact visible popup HWND used by the downstream UIA menu reader.
struct MenuPopups {
    std::vector<HWND> real, shadows;
    QString plainClass, shadowClass;
    bool plain = false;
    bool failed = false;
};
static BOOL CALLBACK collectMenuPopup(HWND hwnd, LPARAM raw) {
    auto &list = *reinterpret_cast<MenuPopups *>(raw);
    try {
        if (!IsWindowVisible(hwnd)) return TRUE;
        DWORD pid = 0;
        if (!GetWindowThreadProcessId(hwnd, &pid)) throw std::runtime_error("Missing popup owner");
        if (pid != GetCurrentProcessId()) return TRUE;
        wchar_t name[256]{};
        if (!GetClassNameW(hwnd, name, 256)) throw std::runtime_error("Missing popup class");
        const auto cls = QString::fromWCharArray(name);
        if (cls == list.shadowClass || cls == list.plainClass) {
            list.real.push_back(hwnd);
            list.plain |= cls == list.plainClass;
        } else if (cls == "SysShadow") list.shadows.push_back(hwnd);
        else if (cls.contains("Popup", Qt::CaseInsensitive) || cls.contains("SysShadow", Qt::CaseInsensitive))
            throw std::runtime_error("Unclassified popup window");
        if (list.real.size() + list.shadows.size() > 32) throw std::runtime_error("Popup limit exceeded");
        return TRUE;
    } catch (...) {
        list.failed = true;
        return FALSE;
    }
}

// Windows may place an ownerless SysShadow behind a menu. It is decoration
// only when it shares this popup's GUI thread, origin and narrow DPI-scaled
// border. The shadow itself is never an action or a source of menu entries.
static bool menuShadowMatches(const MenuPopups &inventory, HWND popup, qreal scale) {
    if (inventory.shadows.empty()) return true;
    if (inventory.shadows.size() != 1 || inventory.plain) return false;
    const auto shadow = inventory.shadows.front();
    const auto owner = GetWindow(shadow, GW_OWNER);
    RECT body{}, border{};
    const auto margin = qRound(8 * scale);
    return (!owner || owner == popup) && GetWindowThreadProcessId(shadow, nullptr) == GetCurrentThreadId()
        && !QWidget::find(reinterpret_cast<WId>(shadow)) && GetWindowRect(popup, &body) && GetWindowRect(shadow, &border)
        && body.left == border.left && body.top == border.top && body.right > body.left && body.bottom > body.top
        && border.right > body.right && border.right - body.right <= margin
        && border.bottom > body.bottom && border.bottom - body.bottom <= margin;
}

static bool menuTransmission(QString text) {
    text = text.toLower().replace(QChar(0xe4), 'a').replace(QChar(0xf6), 'o').replace(QChar(0xfc), 'u')
        .replace(QStringLiteral("ß"), QStringLiteral("ss"));
    QString normalized;
    for (const auto c : text) if (c.isLetterOrNumber()) normalized.append(c);
    for (const auto stem : {"elster", "versend", "versand", "ubermittl", "ubermittel", "abschick",
             "nachreich", "abschliess", "datenubertrag", "transfer"})
        if (normalized.contains(stem)) return true;
    return normalized.startsWith("senden");
}

// underModal: the caller addresses a modal dialog of the bound window and proves that dialog itself.
static bool menuContext(QWidget *root, const Json &request, bool underModal = false) {
    const auto hwnd = reinterpret_cast<HWND>(config.window);
    wchar_t title[4096]{};
    const int length = GetWindowTextW(hwnd, title, 4096);
    return root && root == boundRoot && root->isVisible() && (underModal || root->isEnabled()) && !root->isMinimized()
        && request.at("expectedRootHwnd") == config.window && request.at("expectedPid") == GetCurrentProcessId()
        && length > 0 && length < 4095 && request.at("expectedWindowTitle") == utf8(QString::fromWCharArray(title, length))
        && (underModal || !QApplication::activeModalWidget()) && qtFieldInputMatches(request.at("expectedInputTick"));
}

// Only the visible menu's direct, real QAccessible items have actionable IDs.
// Inactive submenus and shortcuts embedded in QAction::text() are not entries.
static const char *const kCsvExportLabel = "Export für das Finanzamt (CSV-Dateien)";
static const char *const kSaveAsLabel = "Speichern unter... Strg+Alt+S";
static bool profiledLabel(const std::string &label) {
    return label == "Werte-Info Strg+F8" || label == "Steuerprüfer" || label == "BelegManager" || label == kCsvExportLabel
        || label == kSaveAsLabel;
}
// The CSV export and Save As are the only profiled commands outside Extras.
static QString profiledHeader(const std::string &label) {
    return label == kCsvExportLabel || label == kSaveAsLabel ? QStringLiteral("Datei") : QStringLiteral("Extras");
}
static bool profiledExtra(QAction *command, const std::string &label) {
    if (!command || command->thread() != QThread::currentThread() || command->isSeparator() || command->menu()
        || !command->isVisible() || !command->isEnabled() || menuTransmission(command->objectName())
        || menuTransmission(command->text())) return false;
    const auto text = command->text().remove('&').section('\t', 0, 0).trimmed();
    return (label == "Werte-Info Strg+F8" && text == QStringLiteral("Werte-Info"))
        || (label == "Steuerprüfer" && text == QStringLiteral("Steuerprüfer"))
        || (label == "BelegManager" && text == QStringLiteral("BelegManager"))
        || (label == kCsvExportLabel && text == QString::fromUtf8(kCsvExportLabel))
        || (label == kSaveAsLabel && text == QStringLiteral("Speichern unter..."));
}
static Json menuEntries(QPointer<QMenu> menu, std::uint64_t hwnd, int limit, QPointer<QAction> *chosen = nullptr,
                        const std::string &targetRid = {}) {
    auto *popup = QAccessible::queryAccessibleInterface(menu);
    if (!popup || !popup->isValid() || popup->role() != QAccessible::PopupMenu
        || popup->state().invisible || accessibleHost(popup) != hwnd)
        throw std::runtime_error("No accessible menu on the verified popup");
    const auto count = popup->childCount();
    if (count < 1 || count >= limit) throw std::runtime_error("The popup is empty or exceeds its entry limit");
    Json items = Json::array();
    std::unordered_set<std::string> seen;
    std::size_t bytes = 0;
    QElapsedTimer timer; timer.start();
    for (int i = 0; i < count; ++i) {
        if (!menu || timer.elapsed() > 300) throw std::runtime_error("Menu entry read interrupted");
        auto *item = popup->child(i);
        if (!item || !item->isValid()) throw std::runtime_error("Invalid menu entry");
        const auto state = item->state();
        if (state.invisible || item->role() == QAccessible::Separator) continue;
        if (item->role() != QAccessible::MenuItem)
            throw std::runtime_error("Unclassified accessible popup content");
        const auto name = accessibleText(item->text(QAccessible::Name), true);
        if (name.empty()) continue;
        const auto rid = accessibleRuntimeId(item, hwnd);
        bytes += name.size() + rid.size();
        if (!seen.insert(rid).second || bytes > 512 * 1024) throw std::runtime_error("Invalid popup item identity or size");
        Json entry = {{"name", name}, {"on", !state.disabled}, {"rid", rid}};
        if (!state.disabled && profiledLabel(name)) {
            const auto rect = item->rect();
            auto *action = rect.isEmpty() ? nullptr : menu->actionAt(menu->mapFromGlobal(rect.center()));
            if (profiledExtra(action, name) && menu->actions().count(action) == 1) {
                entry["commandId"] = objectId(action);
                if (chosen && rid == targetRid) *chosen = action;
            }
        }
        items.push_back(std::move(entry));
    }
    if (!menu || !menu->isVisible() || menu.data() != QApplication::activePopupWidget() || popup->childCount() != count)
        throw std::runtime_error("Popup changed during its read");
    return items;
}

static Json qtMenu(QWidget *root, const Json &request, const std::string &op) {
    const bool reading = op == "menu_state", opening = op == "menu_open";
    QPointer<QWidget> main(root);
    if (!menuContext(main, request)) return noMutationError("interference", "The menu window or input epoch changed");
    activateAccessibilityClient();
    QPointer<QMenuBar> bar;
    for (auto *candidate : root->findChildren<QMenuBar *>()) {
        if (!candidate->isVisible() || candidate->window() != root) continue;
        if (bar) return noMutationError("menu-unsupported", "The visible menu bar is not unique");
        bar = candidate;
    }
    if (!bar || !bar->isEnabled()) return noMutationError("menu-unsupported", "No enabled Qt menu bar");
    auto *accessible = QAccessible::queryAccessibleInterface(bar);
    if (!accessible || !accessible->isValid() || accessible->role() != QAccessible::MenuBar)
        return noMutationError("menu-unsupported", "No accessible menu bar");
    const int count = accessible->childCount();
    if (count < 1 || count > 64) return noMutationError("menu-unsupported", "Unexpected menu bar size");
    Json menus = Json::array();
    const auto target = request.value("rid", std::string());
    QPointer<QMenu> selected, visible;
    QPointer<QAction> action;
    std::string visibleRid;
    std::unordered_set<QAction *> seen;
    for (int i = 0; i < count; ++i) {
        auto *item = accessible->child(i);
        if (!item || !item->isValid()) throw std::runtime_error("Invalid accessible menu bar item");
        const auto state = item->state();
        if (state.invisible || item->role() != QAccessible::MenuItem) continue;
        const auto name = accessibleText(item->text(QAccessible::Name), true);
        const auto rect = item->rect();
        auto *command = bar->actionAt(bar->mapFromGlobal(rect.center()));
        auto *menu = command ? command->menu() : nullptr;
        if (name.empty() || rect.isEmpty() || !menu || !belongsTo(menu, main) || !command->isVisible()
            || menu->menuAction() != command || !seen.insert(command).second
            || command->thread() != QThread::currentThread() || menu->thread() != QThread::currentThread())
            return noMutationError("menu-unsupported", "No unique accessible item for a main menu");
        const auto rid = accessibleRuntimeId(item, config.window);
        menus.push_back({{"name", name}, {"rid", rid}, {"x", rect.x()}, {"on", !state.disabled && command->isEnabled()},
            {"barId", objectId(bar)}, {"actionId", objectId(command)}, {"menuId", objectId(menu)}});
        if (rid == target) { selected = menu; action = command; }
        if (menu->isVisible()) {
            if (visible) return noMutationError("precondition-failed", "Multiple open main menus");
            visible = menu;
            visibleRid = rid;
        }
    }
    for (auto *command : bar->actions()) {
        if (command->isVisible() && !command->isSeparator() && !seen.count(command))
            return noMutationError("menu-unsupported", "The menu bar is not fully accessible");
    }
    if (menus.empty()) return noMutationError("menu-unsupported", "No visible main menus");
    if (request.contains("expectedMenus") && request.at("expectedMenus") != menus)
        return noMutationError("stale", "The main menu identities changed");
    MenuPopups inventory;
    const auto prefix = QStringLiteral("Qt") + QString::fromLatin1(qVersion()).remove('.') + QStringLiteral("QWindowPopup");
    inventory.shadowClass = prefix + QStringLiteral("DropShadowSaveBits");
    inventory.plainClass = prefix + QStringLiteral("SaveBits");
    if (!EnumDesktopWindows(GetThreadDesktop(GetCurrentThreadId()), collectMenuPopup,
        reinterpret_cast<LPARAM>(&inventory)) || inventory.failed)
        throw std::runtime_error("Popup window inventory did not complete");
    const auto popupCount = inventory.real.size() + inventory.shadows.size();
    // On the interactive desktop the worker's subsequent point binding requires
    // a DropShadow popup. An isolated desktop can display a plain native QMenu.
    if (inventory.plain && !request.at("expectedInputTick").is_null())
        return noMutationError("precondition-failed", "An interactive menu needs the profiled native popup class");
    const auto hwnd = visible ? reinterpret_cast<HWND>(visible->internalWinId()) : nullptr;
    if (reading && request.contains("expectedMenus") && !visible && !QApplication::activePopupWidget()
        && inventory.real.empty() && inventory.shadows.size() == 1)
        return noMutationError("menu-transition", "The menu shadow is still visible");
    if (!visible && (popupCount || QApplication::activePopupWidget()))
        return noMutationError("precondition-failed", "An unrelated popup is open");
    if (visible && (!hwnd || inventory.real.empty()))
        return noMutationError("menu-transition", "The Qt menu has no visible native popup yet");
    if (visible) {
        if (QApplication::activePopupWidget() != visible.data() || inventory.real.size() != 1 || inventory.real.front() != hwnd
            || QWidget::find(visible->internalWinId()) != visible.data() || GetWindowThreadProcessId(hwnd, nullptr) != GetCurrentThreadId())
            return noMutationError("precondition-failed", "The active Qt menu is not the unique native popup on its GUI thread");
        if (!menuShadowMatches(inventory, hwnd, visible->devicePixelRatioF()))
            return noMutationError("precondition-failed", "The shadow is not bound to the exact Qt popup");
    }
    const auto popup = reinterpret_cast<std::uint64_t>(hwnd);
    const auto active = [&] {
        return request.at("expectedInputTick").is_null() || GetForegroundWindow() == reinterpret_cast<HWND>(config.window);
    };
    if (reading) {
        Json result = {{"ok", true}, {"menuProtocol", 1}, {"menus", std::move(menus)}, {"foregroundReady", active()},
            {"popupCount", popupCount}, {"popupHwnd", popup}, {"activeRid", visibleRid}};
        if (!target.empty() && visible && visible == selected)
            result["entries"] = menuEntries(visible, popup, request.value("all", false) ? 400 : 600);
        if (!menuContext(main, request)) return noMutationError("interference", "Input or menu window changed during read");
        return result;
    }
    if (!request.contains("expectedMenus") || !selected || !action || !bar || !selected->isEnabled()
        || action->menu() != selected || !bar->actions().contains(action) || !action->isEnabled()
        || request.at("expectedPopupHwnd") != popup || (opening ? bool(visible) : selected != visible))
        return noMutationError("stale", "The exact open or closed menu was not found");
    if (opening && (menuTransmission(action->text()) || menuTransmission(selected->title())))
        return noMutationError("blocked", "Transmission menus must remain closed");
    // Only the profiled tools, the CSV export and Save As can be activated. The QAction must
    // be the exact same object under the accessible row in this live popup.
    QPointer<QAction> command;
    std::string label;
    const bool trigger = op == "menu_trigger";
    const auto dirtyMatches = [&] {
        const auto buttons = main->findChildren<QAbstractButton *>(QStringLiteral("tb_sichern"));
        return buttons.size() == 1 && buttons.front()->isVisible()
            && QString::fromStdString(tableSummaryAccessibleId(buttons.front())).endsWith(QStringLiteral(".MainToolBar.tb_sichern"))
            && buttons.front()->isEnabled() == request.at("expectedDirty");
    };
    if (trigger) {
        const auto &expected = request.at("entry");
        const auto entries = menuEntries(selected, popup, 600, &command, expected.at("rid").get<std::string>());
        label = expected.at("name").get<std::string>();
        const auto header = selected->title().remove('&');
        if (header != profiledHeader(label) || !command || !profiledExtra(command, label)
            || std::count(entries.begin(), entries.end(), expected) != 1
            || std::count_if(entries.begin(), entries.end(), [&](const Json &entry) { return entry.at("name") == label; }) != 1
            || !main || !bar || !action || !dirtyMatches())
            return noMutationError("stale", "The command or toolbar state is no longer uniquely bound");
    }
    const auto anchor = bar->mapToGlobal(bar->actionGeometry(action).bottomLeft());
    if (!active() || !menuContext(main, request))
        return noMutationError("interference", "Menu foreground or input changed");
    if (auto refusal = requireEditMutationPermit(); !refusal.is_null()) return refusal;
    // popup() populates dynamic actions via aboutToShow, without invoking an
    // action, sending a key or entering a nested event loop.
    if (opening) selected->popup(anchor);
    else if (!selected->close()) throw std::runtime_error("The bound menu refused to close");
    if (!selected || !action || !bar || !main || action->menu() != selected)
        throw std::runtime_error("Menu identity lost during dispatch");
    Json result = {{"ok", true}, {"menuProtocol", 1}, {"rid", target}, {"action", op}, {"menuId", objectId(selected)}};
    if (trigger) {
        // Closing the popup can synchronously delete/repopulate its actions.
        // Only the receipt-manager trigger below is queued, and it re-checks itself.
        if (selected->isVisible() || QApplication::activePopupWidget() || !menuContext(main, request)
            || !active() || !profiledExtra(command, label) || !selected->actions().contains(command)
            || !dirtyMatches() || objectId(command) != request.at("entry").at("commandId"))
            throw std::runtime_error("Menu command changed while closing the popup");
        result["entry"] = request.at("entry");
        if (label == "BelegManager" || label == kCsvExportLabel || label == kSaveAsLabel) {
            // SSE builds the receipt manager, the modal CSV export dialog and
            // the native Save As dialog inside the triggered slot and can stay
            // there beyond the GUI request bound. Post the trigger so this
            // receipt returns first. The posted event outlives this lease by
            // design, so it re-checks the action and that no modal or popup
            // appeared meanwhile; otherwise it does nothing. The caller proves
            // the outcome from the window inventory either way.
            const QPointer<QAction> queued(command);
            if (!QMetaObject::invokeMethod(command, [queued, label] {
                    if (queued && profiledExtra(queued, label) && queued->isEnabled()
                        && !QApplication::activeModalWidget() && !QApplication::activePopupWidget()) queued->trigger();
                }, Qt::QueuedConnection))
                throw std::runtime_error("The receipt-manager command could not be posted");
            result["deferred"] = true;
        } else command->trigger();
    }
    return result;
}
