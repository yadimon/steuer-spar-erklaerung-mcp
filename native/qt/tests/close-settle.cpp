#include <iostream>
#include <stdexcept>
#include <string>
#include "../bridge-close-settle.h"

static void require(bool condition, const char *message) {
    if (!condition) throw std::runtime_error(message);
}

int main() {
    try {
        CloseSettle<std::string> settle;
        require(!settle.admit("question, owner still enabled"), "A first look must not be judged");
        require(!settle.admit("question, owner disabled"), "A changed picture starts over");
        require(settle.admit("question, owner disabled"), "The same picture seen twice in a row is judged");
        require(settle.admit("question, owner disabled"), "A settled picture stays settled while unchanged");
        require(!settle.admit("second question"), "Any change needs its own second look");
        settle.reset();
        require(!settle.admit("second question"), "After a reset even the last picture is new");
        require(settle.admit("second question"), "A picture repeated after the reset is judged");

        CloseSettle<int> initial;
        require(!initial.admit(0), "The initial value is no earlier observation");
    } catch (const std::exception &error) {
        std::cerr << error.what() << "\n";
        return 1;
    }
    return 0;
}
