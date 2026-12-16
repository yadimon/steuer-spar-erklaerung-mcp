#pragma once
#include <QtWidgets/QScrollArea>
#include <QtWidgets/QScrollBar>

// Work in the widget's logical coordinates. A QScrollArea moves its child by
// exactly one logical pixel per range unit, independent of the monitor's DPI.
// The exposed IDs also tie the range to the form in the accessibility tree.
static Json pageScrollState(QWidget *root, QPointer<QScrollBar> &selected, QPointer<QWidget> *boundBody = nullptr) {
    if (!root || !root->isVisible() || !root->isEnabled() || root->isMinimized()
        || QApplication::activeModalWidget() || QApplication::activePopupWidget())
        throw std::runtime_error("The main window is unavailable or obstructed");
    activateAccessibilityClient();
    auto *main = QAccessible::queryAccessibleInterface(root);
    if (!main || !main->isValid() || accessibleHost(main) != config.window)
        throw std::runtime_error("The main window binding changed");
    const auto rootAid = accessibleText(QAccessibleBridgeUtils::accessibleId(main));
    if (rootAid.empty()) throw std::runtime_error("Missing main window identity");
    const auto contentAid = rootAid + ".centralWidget.SearchSplitter.TopLevelHSplitter.RedThreadContent.ClientFrameSSE";
    const auto areaAid = contentAid + ".DialogWidget.DialogScrollArea";
    QScrollArea *area = nullptr;
    for (auto *candidate : root->findChildren<QScrollArea *>()) {
        if (!candidate->isVisible() || candidate->window() != root) continue;
        auto *iface = QAccessible::queryAccessibleInterface(candidate);
        if (!iface || !iface->isValid()) throw std::runtime_error("Invalid form area interface");
        if (accessibleText(QAccessibleBridgeUtils::accessibleId(iface)) != areaAid) continue;
        if (area) throw std::runtime_error("The main scroll area is ambiguous");
        area = candidate;
    }
    if (!area || !area->parentWidget() || !area->isEnabled() || !area->viewport() || !area->widget())
        throw std::runtime_error("Missing enabled form scroll area");
    auto *content = area->parentWidget()->parentWidget();
    auto *view = area->viewport();
    auto *body = area->widget();
    auto *bar = area->verticalScrollBar();
    if (!content || !bar || !bar->parentWidget() || bar->parentWidget()->parentWidget() != area
        || view->parentWidget() != area || body->parentWidget() != view || !view->isVisible() || !body->isVisible()
        || !area->rect().contains(view->geometry()) || view->size().isEmpty() || body->size().isEmpty()
        || bar->orientation() != Qt::Vertical || bar->minimum() != 0 || bar->isSliderDown()
        || bar->value() != bar->sliderPosition() || bar->value() < 0 || bar->value() > bar->maximum()
        || bar->maximum() != std::max(0, body->height() - view->height())
        || (bar->maximum() > 0 && (body->y() != -bar->value() || !bar->isEnabled() || !bar->isVisible()
            || bar->size().isEmpty() || !area->rect().contains(QRect(bar->mapTo(area, QPoint()), bar->size()))))
        || (bar->maximum() == 0 && !view->rect().contains(QRect(0, body->y(), 1, body->height()))))
        throw std::runtime_error("The form range, hierarchy or movement does not agree with the viewport");
    const auto rid = [&](QWidget *widget, const std::string &aid) {
        auto *iface = QAccessible::queryAccessibleInterface(widget);
        if (!iface || !iface->isValid() || widget->window() != root || widget->thread() != QThread::currentThread()
            || accessibleText(QAccessibleBridgeUtils::accessibleId(iface)) != aid)
            throw std::runtime_error("The form area is outside the expected widget hierarchy");
        // A visible client widget can be a native fragment root below the
        // main HWND. Match the snapshot walker, which uses the nearest host.
        std::uint64_t host = 0;
        auto *parent = iface;
        for (int depth = 0; parent && !host && depth < 64; ++depth, parent = parent->parent())
            host = accessibleHost(parent);
        if (!host) throw std::runtime_error("Missing native host for the bound form widget");
        return accessibleRuntimeId(iface, host);
    };
    const auto rect = [](QWidget *widget) {
        const auto origin = widget->mapToGlobal(QPoint());
        return Json::array({origin.x(), origin.y(), widget->width(), widget->height()});
    };
    selected = bar;
    if (boundBody) *boundBody = body;
    return {{"rootAid", rootAid}, {"contentRid", rid(content, contentAid)}, {"areaRid", rid(area, areaAid)},
        {"viewRid", rid(view, areaAid + ".qt_scrollarea_viewport")},
        {"bodyRid", rid(body, areaAid + ".qt_scrollarea_viewport.DialogUI")},
        {"barRid", rid(bar, areaAid + ".qt_scrollarea_vcontainer.QScrollBar")},
        {"content", rect(content)}, {"area", rect(area)}, {"view", rect(view)}, {"bar", rect(bar)},
        {"bodyX", body->x()}, {"bodyWidth", body->width()}, {"bodyHeight", body->height()},
        {"maximum", bar->maximum()}, {"value", bar->value()}, {"bodyY", body->y()}};
}

static Json pageScroll(QWidget *root, const Json &request, bool move) {
    if (request.at("expectedRootHwnd") != config.window || request.at("expectedPid") != GetCurrentProcessId())
        return noMutationError("stale-window", "The page range belongs to another window");
    QPointer<QScrollBar> bar;
    Json state;
    try { state = pageScrollState(root, bar); }
    catch (const std::exception &e) { return noMutationError("scroll-state-unknown", e.what()); }
    if (!move) return {{"ok", true}, {"state", std::move(state)}};
    if (!bar || request.at("before") != state)
        return noMutationError("stale", "The page, position or geometry changed before the request");
    const auto &target = request.at("target");
    if (!target.is_number_integer() || target < 0 || target > bar->maximum() || target == bar->value())
        return noMutationError("bad-args", "A different in-range integral position is required");
    const int value = target.get<int>();
    state["value"] = value;
    state["bodyY"] = -value;
    QPointer<QWidget> main(root);
    if (auto refusal = requireEditMutationPermit(); !refusal.is_null()) return refusal;
    bar->setValue(value);
    // A synchronous application slot can replace or destroy the entire form.
    // Resolve the complete hierarchy again before reporting any movement.
    QPointer<QScrollBar> current;
    if (!main || !bar || pageScrollState(main, current) != state || current != bar) {
        auto failure = error("postcondition-failed", "The page area or its movement changed during the request");
        failure["outcomeUnknown"] = true;
        return failure;
    }
    return {{"ok", true}, {"state", std::move(state)}};
}
