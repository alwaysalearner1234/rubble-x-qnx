# Host build: make test        QNX 8.0 build: source ~/qnx800/qnxsdp-env.sh && make QNX=1
CXXFLAGS ?= -std=c++17 -O2 -Wall -Wextra -Werror
ifeq ($(QNX),1)
  CXX := q++
  CXXFLAGS += -Vgcc_ntox86_64_cxx
else
  CXX ?= g++
endif
INC := -Iinclude
LIB := src/controller.cpp

all: build/rubblex_ctrl build/test_controller

build:
mkdir -p build

build/rubblex_ctrl: build $(LIB) src/main.cpp
$(CXX) $(CXXFLAGS) $(INC) $(LIB) src/main.cpp -o $@

build/test_controller: build $(LIB) tests/test_controller.cpp
$(CXX) $(CXXFLAGS) $(INC) $(LIB) tests/test_controller.cpp -o $@

test: build/test_controller
./build/test_controller

clean:
rm -rf build

.PHONY: all test clean
