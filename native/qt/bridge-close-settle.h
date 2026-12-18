#pragma once

// A modal question is visible for a moment before its owner is disabled, and after its answer
// the owner is enabled again before the question is gone. One look at such a moment proves
// nothing: a picture is judged only once two consecutive observations show it unchanged.
template <typename Observation> class CloseSettle {
    Observation last{};
    bool held = false;
public:
    bool admit(const Observation &now) {
        if (held && last == now) return true;
        last = now; held = true;
        return false;
    }
    void reset() { held = false; }
};
