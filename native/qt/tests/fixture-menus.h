#pragma once
#include <QtWidgets/QMainWindow>
#include <QtWidgets/QMenu>
#include <QtWidgets/QMenuBar>
#include <memory>

// Installed only for menu checks so neither the snapshot oracle nor later
// model/geometry tests see additional widgets. Counts are read through a real
// popup, independently of any receipt returned by the bridge.
static void installFixtureMenus(QMainWindow &window) {
    struct Counters { int opened = 0, forbidden = 0, triggered = 0; };
    const auto counts = std::make_shared<Counters>();
    auto *bar = new QMenuBar(&window);
    auto *file = bar->addMenu(QStringLiteral("&Datei"));
    auto *status = file->addAction(QStringLiteral("Before opening"));
    file->addSeparator();
    file->addAction(QStringLiteral("Löschen"))->setEnabled(false);
    file->addAction(QStringLiteral("Senden"));
    QObject::connect(file, &QMenu::aboutToShow, file, [counts, status] {
        status->setText(QStringLiteral("Opening %1").arg(++counts->opened));
    });
    auto *blocked = bar->addMenu(QStringLiteral("ELSTER"));
    blocked->addAction(QStringLiteral("Forbidden"));
    QObject::connect(blocked, &QMenu::aboutToShow, blocked, [counts] { ++counts->forbidden; });
    auto *check = bar->addMenu(QStringLiteral("Kontrolle"));
    auto *proof = check->addAction(QStringLiteral("Before opening"));
    QObject::connect(check, &QMenu::aboutToShow, check, [counts, proof] {
        proof->setText(QStringLiteral("Forbidden %1 triggered %2").arg(counts->forbidden).arg(counts->triggered));
    });
    QObject::connect(bar, &QMenuBar::triggered, bar, [counts](QAction *) { ++counts->triggered; });
    window.setMenuBar(bar);
    bar->show();
}

static void removeFixtureMenus(QMainWindow &window) {
    delete window.menuWidget();
}
