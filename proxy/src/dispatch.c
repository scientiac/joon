#include "proxy.h"
#include <openssl/crypto.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>

static int authorized(const char *provided) {
    const char *expected = getenv("JOON_PROXY_TOKEN");
    if (!expected || !*expected) return 1;
    char wanted[1024];
    if (snprintf(wanted, sizeof(wanted), "Bearer %s", expected) >= (int)sizeof(wanted)) return 0;
    size_t a = strlen(wanted), b = strlen(provided);
    return a == b && CRYPTO_memcmp(wanted, provided, a) == 0;
}

static void options(int fd) {
    const char *first = "HTTP/1.1 204 No Content\r\n";
    proxy_write_all(fd, first, strlen(first));
    const char *origin = getenv("JOON_PROXY_ORIGIN");
    if (!origin || !*origin) origin = "*";
    char headers[512];
    int n = snprintf(headers, sizeof(headers),
        "Access-Control-Allow-Origin: %s\r\n"
        "Vary: Origin\r\n"
        "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n"
        "Access-Control-Allow-Headers: Content-Type, Authorization\r\n"
        "Access-Control-Max-Age: 600\r\n"
        "Content-Length: 0\r\nConnection: close\r\n\r\n", origin);
    if (n > 0 && (size_t)n < sizeof(headers)) proxy_write_all(fd, headers, (size_t)n);
}

void proxy_dispatch(int fd, const char *method, const char *path,
                    const char *body, const char *authorization) {
    if (!strcmp(method, "OPTIONS")) { options(fd); return; }
    if (!strcmp(method, "GET") && !strcmp(path, "/health")) {
        proxy_http_json(fd, 200, "{\"ok\":true,\"service\":\"joon-web-proxy\",\"version\":2}");
        return;
    }
    if (strcmp(method, "POST") != 0) {
        proxy_http_error(fd, 405, "use POST for proxy requests");
        return;
    }
    if (!authorized(authorization)) {
        proxy_http_error(fd, 401, "proxy token required");
        return;
    }
    if (!strcmp(path, "/fetch")) { proxy_handle_fetch(fd, body); return; }
    if (!strcmp(path, "/titan")) { proxy_handle_titan(fd, body); return; }
    if (!strcmp(path, "/tcp")) { proxy_handle_tcp(fd, body, 0); return; }
    if (!strcmp(path, "/tls")) { proxy_handle_tcp(fd, body, 1); return; }
    if (!strcmp(path, "/guppy")) { proxy_handle_guppy(fd, body); return; }
    if (!strcmp(path, "/stream")) { proxy_handle_stream(fd, body); return; }
    if (!strcmp(path, "/adopt")) { proxy_handle_adopt(fd, body); return; }
    if (!strcmp(path, "/cancel")) { proxy_handle_cancel(fd, body); return; }
    if (!strcmp(path, "/keygen")) { proxy_handle_keygen(fd); return; }
    proxy_http_error(fd, 404, "unknown proxy endpoint");
}
