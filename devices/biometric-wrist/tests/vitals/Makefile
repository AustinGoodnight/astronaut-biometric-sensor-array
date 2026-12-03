# Host tests for the wrist's respiration and core-temperature algorithms.
# Needs a C compiler and node. See README.md.
#
#   make test               unit tests + synthetic recording through C and JS, compared
#   make compare CSV=rec.csv   the C/JS comparison on a real recording

SRC_DIR := ../../../../tools/bringup/zephyr-poc-app/src/vitals
BUILD   := build
CC      ?= cc
CFLAGS  ?= -std=c99 -O2 -Wall -Wextra -Werror -I$(SRC_DIR)
LDLIBS  := -lm
ALGO    := $(SRC_DIR)/resp.c $(SRC_DIR)/ectemp.c
HDRS    := $(SRC_DIR)/resp.h $(SRC_DIR)/ectemp.h

.PHONY: test compare clean

test: $(BUILD)/test_ectemp $(BUILD)/replay $(BUILD)/synthetic.csv
	$(BUILD)/test_ectemp
	$(MAKE) --no-print-directory compare CSV=$(BUILD)/synthetic.csv

compare: $(BUILD)/replay
	@test -n "$(CSV)" || (echo "usage: make compare CSV=rec.csv" && false)
	node replay.js $(CSV) > $(BUILD)/js.txt
	$(BUILD)/replay $(CSV) > $(BUILD)/c.txt
	node compare.js $(CSV) $(BUILD)/js.txt $(BUILD)/c.txt

$(BUILD)/test_ectemp: test_ectemp.c $(SRC_DIR)/ectemp.c $(SRC_DIR)/ectemp.h | $(BUILD)
	$(CC) $(CFLAGS) -o $@ test_ectemp.c $(SRC_DIR)/ectemp.c $(LDLIBS)

$(BUILD)/replay: replay.c $(ALGO) $(HDRS) | $(BUILD)
	$(CC) $(CFLAGS) -o $@ replay.c $(ALGO) $(LDLIBS)

$(BUILD)/synthetic.csv: gen_synthetic.js | $(BUILD)
	node gen_synthetic.js $@

$(BUILD):
	mkdir -p $@

clean:
	rm -rf $(BUILD)
