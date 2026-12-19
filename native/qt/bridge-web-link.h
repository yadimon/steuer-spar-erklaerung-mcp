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
    if (found == webLinkOutcomes.end()) return noMutationError("not-found", "Unknown web link ticket");
    Json result = {{"ok", true}, {"webLinkProtocol", 1}, {"done", found->second.done}};
    if (!found->second.done) return result;
    const auto outcome = Json::parse(found->second.value, nullptr, false);
    webLinkOutcomes.erase(found);
    if (!outcome.is_object() || !outcome.value("clicked", Json()).is_boolean())
        return error("native-contract", "The page returned no click outcome");
    result["outcome"] = outcome;
    return result;
}

static Json webLinkActivate(QWidget *root, const Json &request) {
    const auto text = request.at("text").get<std::string>();
    if (text.empty() || text.size() > 400 || !menuContext(root, request) || QApplication::activePopupWidget())
        return noMutationError("interference", "The guide window or input epoch changed");
    QList<QWidget *> views;
    for (auto *view : root->findChildren<QWidget *>(QStringLiteral("GuideViewer")))
        if (view->inherits("QWebEngineView") && view->isVisible() && view->isEnabled() && view->window() == root) views.push_back(view);
    QObject *page = nullptr; int pages = 0;
    if (views.size() == 1) for (auto *child : views.front()->children()) if (child->inherits("QWebEnginePage")) { page = child; ++pages; }
    if (pages != 1) return noMutationError("UNSUPPORTED_OPERATION", "The visible guide and its page are not unique");
    const auto module = GetModuleHandleW(L"Qt6WebEngineCore.dll");
    const auto run = module ? reinterpret_cast<WebRunJavaScript>(GetProcAddress(module,
        "?runJavaScript@QWebEnginePage@@QEAAXAEBVQString@@IAEBV?$function@$$A6AXAEBVQVariant@@@Z@std@@@Z")) : nullptr;
    if (!run) return noMutationError("UNSUPPORTED_OPERATION", "The web engine does not export its script entry");
    if (const auto denial = requireEditMutationPermit(); !denial.is_null()) return denial;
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
