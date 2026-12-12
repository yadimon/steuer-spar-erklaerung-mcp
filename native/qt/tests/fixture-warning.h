#pragma once
#include <QtGui/QPainter>
#include <QtWidgets/QTreeWidget>

// The body is deliberately painted and absent from the accessibility tree.
// Only the real Windows OCR engine can supply this part of the proof.
class FixtureWarningBody : public QWidget {
public:
    using QWidget::QWidget;
    bool changed = false;
protected:
    void paintEvent(QPaintEvent *) override {
        QPainter painter(this);
        painter.fillRect(rect(), Qt::white);
        painter.setPen(Qt::black);
        QFont font(QStringLiteral("Arial")); font.setPixelSize(32);
        painter.setFont(font);
        painter.drawText(rect(), Qt::AlignCenter, changed ? QStringLiteral("Kontrolle 98765") : QStringLiteral("Kontrolle 12345"));
    }
};

struct FixtureWarning {
    QPointer<QWidget> toolbar;
    QPointer<QDialog> dialog;
    QPointer<FixtureWarningBody> body;
    unsigned answers = 0;
    void open(QMainWindow &window) {
        if (toolbar || dialog || window.menuWidget()) std::terminate();
        toolbar = new QWidget(&window);
        toolbar->setObjectName("MainToolBar");
        auto *bar = new QHBoxLayout(toolbar);
        auto *save = new QPushButton(QStringLiteral("Speichern"), toolbar);
        save->setObjectName("tb_sichern"); save->setEnabled(false);
        bar->addWidget(save); window.setMenuWidget(toolbar); toolbar->show();
        dialog = new QDialog(&window);
        dialog->setObjectName("syntheticWarning");
        dialog->setWindowTitle(QStringLiteral("Die Prüfung hat ergeben ..."));
        dialog->setAttribute(Qt::WA_DeleteOnClose);
        dialog->setModal(true);
        auto *layout = new QVBoxLayout(dialog);
        auto *tree = new QTreeWidget(dialog); tree->setObjectName("warningTree");
        tree->setHeaderHidden(true); tree->setRootIsDecorated(false);
        tree->addTopLevelItem(new QTreeWidgetItem(QStringList{QStringLiteral("Angaben prüfen")}));
        layout->addWidget(tree);
        body = new FixtureWarningBody(dialog); body->setObjectName("warningBody");
        body->setMinimumSize(480, 100); layout->addWidget(body);
        auto *ignore = new QPushButton(QStringLiteral("Jetzt ignorieren"), dialog);
        ignore->setObjectName("ignoreWarning"); layout->addWidget(ignore);
        QObject::connect(ignore, &QPushButton::clicked, dialog, [this] { ++answers; dialog->accept(); });
        dialog->resize(580, 360); dialog->show();
    }
    void remove() {
        delete dialog.data();
        delete toolbar.data();
    }
};
