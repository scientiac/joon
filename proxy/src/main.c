#define _GNU_SOURCE
#include "proxy.h"
#include <arpa/inet.h>
#include <errno.h>
#include <openssl/ssl.h>
#include <pthread.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <unistd.h>

SSL_CTX *proxy_ssl_context = NULL;

static int listen_fd = -1;

static void stop_proxy(int signal_number) {
    (void)signal_number;
    if (listen_fd >= 0) close(listen_fd);
    if (proxy_ssl_context) SSL_CTX_free(proxy_ssl_context);
    _exit(0);
}

void proxy_init(void) {
    SSL_library_init();
    SSL_load_error_strings();
    OpenSSL_add_all_algorithms();
    proxy_ssl_context = SSL_CTX_new(TLS_client_method());
    if (proxy_ssl_context) {
        SSL_CTX_set_min_proto_version(proxy_ssl_context, TLS1_2_VERSION);
        // Blocking sockets should absorb TLS control records and continue to the
        // next application-data record instead of making a live stream look ended.
        SSL_CTX_set_mode(proxy_ssl_context, SSL_MODE_AUTO_RETRY);
        // Gemini uses TOFU in Joon. The app checks the returned peer fingerprint.
        SSL_CTX_set_verify(proxy_ssl_context, SSL_VERIFY_NONE, NULL);
    }
    proxy_streams_init();
}

static void *client_main(void *argument) {
    int fd = (int)(intptr_t)argument;
    char method[16] = {0};
    char path[4096] = {0};
    char authorization[1024] = {0};
    char *body = NULL;
    size_t body_length = 0;
    int result = proxy_read_http_request(fd, method, sizeof(method), path, sizeof(path),
                                         &body, &body_length, authorization,
                                         sizeof(authorization));
    if (result == -2) proxy_http_error(fd, 413, "request body is too large");
    else if (result < 0) proxy_http_error(fd, 400, "malformed HTTP request");
    else {
        proxy_dispatch(fd, method, path, body, authorization);
    }
    free(body);
    proxy_close_client(fd);
    return NULL;
}

int main(int argc, char **argv) {
    int port = argc > 1 ? atoi(argv[1]) : 8765;
    if (port < 1 || port > 65535) {
        fprintf(stderr, "usage: %s [port 1-65535]\n", argv[0]);
        return 2;
    }
    proxy_init();
    if (!proxy_ssl_context) {
        fprintf(stderr, "could not initialize OpenSSL\n");
        return 1;
    }
    signal(SIGINT, stop_proxy);
    signal(SIGTERM, stop_proxy);
    signal(SIGPIPE, SIG_IGN);

    listen_fd = socket(AF_INET6, SOCK_STREAM, 0);
    if (listen_fd < 0) listen_fd = socket(AF_INET, SOCK_STREAM, 0);
    if (listen_fd < 0) { perror("socket"); return 1; }
    int one = 1;
    setsockopt(listen_fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one));
    int only_v6 = 0;
    setsockopt(listen_fd, IPPROTO_IPV6, IPV6_V6ONLY, &only_v6, sizeof(only_v6));

    struct sockaddr_in6 address;
    memset(&address, 0, sizeof(address));
    address.sin6_family = AF_INET6;
    address.sin6_addr = in6addr_any;
    address.sin6_port = htons((uint16_t)port);
    if (bind(listen_fd, (struct sockaddr *)&address, sizeof(address)) < 0) {
        struct sockaddr_in v4;
        memset(&v4, 0, sizeof(v4));
        v4.sin_family = AF_INET;
        v4.sin_addr.s_addr = htonl(INADDR_ANY);
        v4.sin_port = htons((uint16_t)port);
        close(listen_fd);
        listen_fd = socket(AF_INET, SOCK_STREAM, 0);
        if (listen_fd < 0 || bind(listen_fd, (struct sockaddr *)&v4, sizeof(v4)) < 0) {
            perror("bind"); return 1;
        }
        setsockopt(listen_fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one));
    }
    if (listen(listen_fd, 256) < 0) { perror("listen"); return 1; }
    fprintf(stderr, "joon-web-proxy listening on port %d\n", port);

    for (;;) {
        int client_fd = accept(listen_fd, NULL, NULL);
        if (client_fd < 0) {
            if (errno == EINTR) continue;
            continue;
        }
        struct timeval tv = { .tv_sec = 30, .tv_usec = 0 };
        setsockopt(client_fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
        pthread_t thread;
        if (pthread_create(&thread, NULL, client_main, (void *)(intptr_t)client_fd) != 0) {
            proxy_http_error(client_fd, 503, "proxy is busy");
            close(client_fd);
            continue;
        }
        pthread_detach(thread);
    }
}
