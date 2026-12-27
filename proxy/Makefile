CC ?= cc
OUT ?= proxy
CPPFLAGS ?=
CFLAGS ?= -O2 -Wall -Wextra -Wpedantic -std=c11 -D_POSIX_C_SOURCE=200809L
LDFLAGS ?=
LDLIBS ?= -pthread -lssl -lcrypto
SOURCES := src/main.c src/http.c src/json.c src/codec.c src/response.c src/net.c \
	src/dispatch.c src/proxy_fetch.c src/proxy_titan.c src/proxy_tcp.c \
	src/proxy_guppy.c src/proxy_stream.c src/proxy_keygen.c
OBJECTS := $(SOURCES:.c=.o)

.PHONY: all clean run
all: $(OUT)

$(OUT): $(SOURCES) src/proxy.h
	$(CC) $(CPPFLAGS) $(CFLAGS) $(LDFLAGS) -o $@ $(SOURCES) $(LDLIBS)

run: $(OUT)
	./$(OUT)

clean:
	rm -f $(OBJECTS) $(OUT)
