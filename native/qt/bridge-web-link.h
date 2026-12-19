#pragma once

// The guide beside a page is Chromium content. Its links offer no accessible
// press action, so the page itself is asked to click the one link whose text
// the caller named. Qt reports the script's result only later on this thread;
// a ticket carries it to the next request.
using WebRunJavaScript = void (*)(QObject *, const QString &, quint32, const std::function<void(const QVariant &)> &);
struct WebLinkOutcome { bool done = false; std::string value; };
static std::map<std::uint64_t, WebLinkOutcome> webLinkOutcomes;
static std::uint64_t webLinkTicket = 0;

// The script runs in Qt's application world: page scripts can neither see nor replace it.
// A link is named like its accessible node: by its text, an icon-only link by its title.
static QString webLinkScript(const std::string &text) {
    const auto wanted = Json(text).dump();
    return QStringLiteral("(() => {"
        "const norm = s => (s || '').replace(/\\s+/g, ' ').trim();"
        "if (document.readyState !== 'complete') return JSON.stringify({clicked: false, ready: false});"
        "const label = e => norm(e.innerText) || norm(e.getAttribute('title'));"
        "const links = [...document.querySelectorAll('a[href]')].filter(e => label(e) === norm(%1));"
        "if (links.length !== 1) return JSON.stringify({clicked: false, ready: true, matches: links.length});"
        "const e = links[0], r = e.getBoundingClientRect(), s = getComputedStyle(e);"
        "if (!(r.width > 0 && r.height > 0) || s.visibility !== 'visible' || s.display === 'none' || s.pointerEvents === 'none')"
        " return JSON.stringify({clicked: false, ready: true, matches: 1, shown: false});"
        "e.click();"
        "return JSON.stringify({clicked: true, ready: true, matches: 1, shown: true});"
        "})()").arg(QString::fromUtf8(wanted.data(), static_cast<qsizetype>(wanted.size())));
}

static Json webLinkResult(const Json &request) {
    const auto found = webLinkOutcomes.find(request.at("ticket").get<std::uint64_t>());
    // A ticket that is gone says nothing about its click.
    if (found == webLinkOutcomes.end()) return error("not-found", "Unknown web link ticket");
    Json result = {{"ok", true}, {"webLinkProtocol", 1}, {"done", found->second.done}};
    if (!found->second.done) return result;
    const auto outcome = Json::parse(found->second.value, nullptr, false);
    webLinkOutcomes.erase(found);
    if (!outcome.is_object() || !outcome.value("clicked", Json()).is_boolean())
        return error("native-contract", "The page returned no click outcome");
    result["outcome"] = outcome;
    return result;
}

// The export link lives in the modal CSV export dialog, not in the guide of the main window.
// Only that exact dialog, addressed by title and window, may stand in for the guide.
static QWidget *webLinkExportDialog(QWidget *root, const Json &request) {
    const auto title = QString::fromUtf8(request.at("dialogTitle").get<std::string>().c_str());
    QList<QWidget *> dialogs;
    for (auto *widget : QApplication::topLevelWidgets())
        if (widget != root && widget->isVisible() && widget->windowTitle() == title) dialogs.push_back(widget);
    auto *dialog = dialogs.size() == 1 ? dialogs.front() : nullptr;
    return dialog && title.startsWith(QStringLiteral("Export für das Finanzamt (*.csv)")) && dialog->isEnabled()
        && QApplication::activeModalWidget() == dialog && request.at("expectedDialogHwnd") == static_cast<std::uint64_t>(dialog->winId())
        ? dialog : nullptr;
}

static Json webLinkActivate(QWidget *root, const Json &request) {
    const auto text = request.at("text").get<std::string>();
    const bool inDialog = request.contains("dialogTitle");
    if (text.empty() || text.size() > 400 || QApplication::activePopupWidget()
        || !(inDialog ? menuContext(root, request, true) : menuContext(root, request)))
        return noMutationError("interference", "The guide window or input epoch changed");
    auto *host = inDialog ? webLinkExportDialog(root, request) : root;
    if (!host) return noMutationError("stale-window", "The export dialog is not the exact active modal window");
    QList<QWidget *> views;
    for (auto *view : host->findChildren<QWidget *>(inDialog ? QString() : QStringLiteral("GuideViewer")))
        if (view->inherits("QWebEngineView") && view->isVisible() && view->isEnabled() && view->window() == host) views.push_back(view);
    QObject *page = nullptr; int pages = 0;
    if (views.size() == 1) for (auto *child : views.front()->children()) if (child->inherits("QWebEnginePage")) { page = child; ++pages; }
    if (pages != 1) return noMutationError("UNSUPPORTED_OPERATION", "The visible web view and its page are not unique");
    const auto module = GetModuleHandleW(L"Qt6WebEngineCore.dll");
    const auto run = module ? reinterpret_cast<WebRunJavaScript>(GetProcAddress(module,
        "?runJavaScript@QWebEnginePage@@QEAAXAEBVQString@@IAEBV?$function@$$A6AXAEBVQVariant@@@Z@std@@@Z")) : nullptr;
    if (!run) return noMutationError("UNSUPPORTED_OPERATION", "The web engine does not export its script entry");
    if (const auto denial = requireEditMutationPermit(); !denial.is_null()) return denial;
    // The bindings above hold when the script is queued; the page runs it afterwards, and the
    // caller proves the effect by reading the state back.
    // Abandoned tickets must not accumulate; the newest eight are enough for one caller.
    while (webLinkOutcomes.size() >= 8) webLinkOutcomes.erase(webLinkOutcomes.begin());
    const auto ticket = ++webLinkTicket;
    webLinkOutcomes[ticket] = {};
    run(page, webLinkScript(text), 1, [ticket](const QVariant &value) {
        const auto found = webLinkOutcomes.find(ticket);
        if (found == webLinkOutcomes.end()) return;
        found->second.done = true;
        found->second.value = value.toString().toStdString();
    });
    return {{"ok", true}, {"webLinkProtocol", 1}, {"ticket", ticket}, {"text", text}};
}
