#define _GNU_SOURCE
#include "proxy.h"
#include <arpa/inet.h>
#include <errno.h>
#include <netdb.h>
#include <openssl/pem.h>
#include <openssl/x509.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <time.h>
#include <unistd.h>

static void set_timeout(int fd, int timeout_ms) {
    struct timeval tv = { .tv_sec = timeout_ms / 1000, .tv_usec = (timeout_ms % 1000) * 1000 };
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
    setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof(tv));
}

static int default_port(const char *scheme) {
    if (!strcasecmp(scheme, "gemini") || !strcasecmp(scheme, "titan")) return 1965;
    if (!strcasecmp(scheme, "gopher") || !strcasecmp(scheme, "gopher+") || !strcasecmp(scheme, "gophers")) return 70;
    if (!strcasecmp(scheme, "spartan")) return 300;
    if (!strcasecmp(scheme, "finger")) return 79;
    if (!strcasecmp(scheme, "nex")) return 1900;
    if (!strcasecmp(scheme, "guppy")) return 6775;
    if (!strcasecmp(scheme, "scroll")) return 5699;
    if (!strcasecmp(scheme, "misfin")) return 1958;
    return 0;
}

int proxy_parse_url(const char *input, ProxyUrl *out, char *error, size_t error_cap) {
    memset(out, 0, sizeof(*out));
    const char *sep = strstr(input, "://");
    if (!sep || sep == input || (size_t)(sep - input) >= sizeof(out->scheme)) {
        snprintf(error, error_cap, "URL must contain scheme://host");
        return -1;
    }
    memcpy(out->scheme, input, (size_t)(sep - input));
    const char *authority = sep + 3;
    const char *end_auth = authority + strcspn(authority, "/?#");
    const char *host_start = authority;
    const char *at = memchr(authority, '@', (size_t)(end_auth - authority));
    if (at) host_start = at + 1;
    if (host_start == end_auth) {
        snprintf(error, error_cap, "URL has no host");
        return -1;
    }

    const char *host_end = end_auth;
    const char *port_start = NULL;
    if (*host_start == '[') {
        const char *close = memchr(host_start, ']', (size_t)(end_auth - host_start));
        if (!close) {
            snprintf(error, error_cap, "Malformed IPv6 host");
            return -1;
        }
        host_start++;
        host_end = close;
        if (close + 1 < end_auth) {
            if (close[1] != ':') {
                snprintf(error, error_cap, "Malformed host port");
                return -1;
            }
            port_start = close + 2;
        }
    } else {
        const char *colon = memchr(host_start, ':', (size_t)(end_auth - host_start));
        if (colon) {
            if (memchr(colon + 1, ':', (size_t)(end_auth - colon - 1))) {
                snprintf(error, error_cap, "IPv6 hosts must use brackets");
                return -1;
            }
            host_end = colon;
            port_start = colon + 1;
        }
    }
    size_t host_len = (size_t)(host_end - host_start);
    if (host_len == 0 || host_len >= sizeof(out->host)) {
        snprintf(error, error_cap, "Invalid host length");
        return -1;
    }
    memcpy(out->host, host_start, host_len);
    out->host[host_len] = '\0';
    out->port = default_port(out->scheme);
    if (port_start) {
        char *port_end = NULL;
        long port = strtol(port_start, &port_end, 10);
        if (port_end != end_auth || port < 1 || port > 65535) {
            snprintf(error, error_cap, "Invalid port");
            return -1;
        }
        out->port = (int)port;
    }
    if (out->port == 0) {
        snprintf(error, error_cap, "Unsupported protocol: %s", out->scheme);
        return -1;
    }

    const char *fragment = strchr(end_auth, '#');
    size_t rest_len = fragment ? (size_t)(fragment - end_auth) : strlen(end_auth);
    if (rest_len == 0 || *end_auth == '?') {
        if (rest_len + 2 >= sizeof(out->path)) return -1;
        out->path[0] = '/';
        if (rest_len) memcpy(out->path + 1, end_auth, rest_len);
        out->path[rest_len + 1] = '\0';
    } else if (*end_auth == '/') {
        if (rest_len >= sizeof(out->path)) {
            snprintf(error, error_cap, "URL path is too long");
            return -1;
        }
        memcpy(out->path, end_auth, rest_len);
        out->path[rest_len] = '\0';
    } else {
        if (rest_len + 2 >= sizeof(out->path)) return -1;
        out->path[0] = '/';
        memcpy(out->path + 1, end_auth, rest_len);
        out->path[rest_len + 1] = '\0';
    }

    int n = snprintf(out->request_url, sizeof(out->request_url), "%s://%s%s%s%s",
                     out->scheme, *host_start == '[' ? "[" : "", out->host,
                     *host_start == '[' ? "]" : "", out->path);
    if (n < 0 || (size_t)n >= sizeof(out->request_url)) {
        snprintf(error, error_cap, "URL is too long");
        return -1;
    }
    if (port_start && out->port != default_port(out->scheme)) {
        char with_port[sizeof(out->request_url)];
        int m = snprintf(with_port, sizeof(with_port), "%s://%s%s:%d%s%s%s",
                         out->scheme, *host_start == '[' ? "[" : "", out->host, out->port,
                         *host_start == '[' ? "]" : "", out->path, "");
        if (m < 0 || (size_t)m >= sizeof(with_port)) return -1;
        memcpy(out->request_url, with_port, (size_t)m + 1);
    }
    return 0;
}

static int dial_host(const char *host, int port) {
    struct addrinfo hints, *list = NULL;
    memset(&hints, 0, sizeof(hints));
    hints.ai_family = AF_UNSPEC;
    hints.ai_socktype = SOCK_STREAM;
    char service[16];
    snprintf(service, sizeof(service), "%d", port);
    if (getaddrinfo(host, service, &hints, &list) != 0) return -1;
    int fd = -1;
    for (struct addrinfo *it = list; it; it = it->ai_next) {
        fd = socket(it->ai_family, it->ai_socktype, it->ai_protocol);
        if (fd < 0) continue;
        set_timeout(fd, PROXY_IO_TIMEOUT_MS);
        if (connect(fd, it->ai_addr, it->ai_addrlen) == 0) break;
        close(fd);
        fd = -1;
    }
    freeaddrinfo(list);
    return fd;
}

static int attach_client_identity(SSL *ssl, const char *cert_pem, const char *key_pem) {
    if ((!cert_pem || !*cert_pem) && (!key_pem || !*key_pem)) return 0;
    if (!cert_pem || !*cert_pem || !key_pem || !*key_pem) return -1;
    BIO *cbio = BIO_new_mem_buf(cert_pem, -1);
    BIO *kbio = BIO_new_mem_buf(key_pem, -1);
    if (!cbio || !kbio) { BIO_free(cbio); BIO_free(kbio); return -1; }
    X509 *cert = PEM_read_bio_X509(cbio, NULL, NULL, NULL);
    EVP_PKEY *key = PEM_read_bio_PrivateKey(kbio, NULL, NULL, NULL);
    BIO_free(cbio);
    BIO_free(kbio);
    if (!cert || !key) { X509_free(cert); EVP_PKEY_free(key); return -1; }
    int ok = SSL_use_certificate(ssl, cert) == 1 && SSL_use_PrivateKey(ssl, key) == 1 &&
             SSL_check_private_key(ssl) == 1;
    X509_free(cert);
    EVP_PKEY_free(key);
    return ok ? 0 : -1;
}

static void set_peer_info(SSL *ssl, Connection *out) {
    X509 *cert = SSL_get1_peer_certificate(ssl);
    if (!cert) return;
    unsigned char digest[EVP_MAX_MD_SIZE];
    unsigned int length = 0;
    if (X509_digest(cert, EVP_sha256(), digest, &length) == 1) {
        size_t at = 0;
        for (unsigned int i = 0; i < length && at + 3 < sizeof(out->fingerprint); i++)
            at += (size_t)snprintf(out->fingerprint + at, sizeof(out->fingerprint) - at,
                                   i ? ":%02X" : "%02X", digest[i]);
    }
    struct tm tm;
    if (ASN1_TIME_to_tm(X509_get0_notAfter(cert), &tm) == 1)
        out->expires_ms = (int64_t)timegm(&tm) * 1000;
    X509_free(cert);
}

int proxy_connect(const char *host, int port, int use_tls, const char *cert_pem,
                  const char *key_pem, Connection *out, char *error,
                  size_t error_cap) {
    memset(out, 0, sizeof(*out));
    out->fd = -1;
    int fd = dial_host(host, port);
    if (fd < 0) {
        snprintf(error, error_cap, "cannot connect to %s:%d", host, port);
        return -1;
    }
    out->fd = fd;
    if (!use_tls) return 0;
    if (!proxy_ssl_context) {
        snprintf(error, error_cap, "TLS context is unavailable");
        proxy_connection_close(out);
        return -1;
    }
    SSL *ssl = SSL_new(proxy_ssl_context);
    if (!ssl) {
        snprintf(error, error_cap, "could not create TLS session");
        proxy_connection_close(out);
        return -1;
    }
    SSL_set_fd(ssl, fd);
    SSL_set_tlsext_host_name(ssl, host);
    if (attach_client_identity(ssl, cert_pem, key_pem) < 0) {
        snprintf(error, error_cap, "could not load client identity");
        SSL_free(ssl);
        proxy_connection_close(out);
        return -1;
    }
    if (SSL_connect(ssl) <= 0) {
        SSL_free(ssl);
        close(fd);
        fd = dial_host(host, port);
        if (fd < 0) {
            out->fd = -1;
            snprintf(error, error_cap, "TLS handshake failed and TLS 1.2 retry could not connect");
            return -1;
        }
        out->fd = fd;
        ssl = SSL_new(proxy_ssl_context);
        if (!ssl) {
            snprintf(error, error_cap, "could not create TLS 1.2 session");
            proxy_connection_close(out);
            return -1;
        }
        SSL_set_fd(ssl, fd);
        SSL_set_tlsext_host_name(ssl, host);
        SSL_set_max_proto_version(ssl, TLS1_2_VERSION);
        if (attach_client_identity(ssl, cert_pem, key_pem) < 0 || SSL_connect(ssl) <= 0) {
            snprintf(error, error_cap, "TLS handshake failed for %s:%d", host, port);
            SSL_free(ssl);
            proxy_connection_close(out);
            return -1;
        }
    }
    out->ssl = ssl;
    set_peer_info(ssl, out);
    return 0;
}

void proxy_connection_close(Connection *conn) {
    if (!conn) return;
    if (conn->ssl) {
        // A live Gemini response may never read our close_notify. Waiting for
        // the reciprocal alert here can strand a worker after the browser leaves.
        SSL_set_quiet_shutdown(conn->ssl, 1);
        SSL_free(conn->ssl);
        conn->ssl = NULL;
    }
    if (conn->fd >= 0) {
        close(conn->fd);
        conn->fd = -1;
    }
}

ssize_t proxy_read(Connection *conn, void *buffer, size_t length) {
    if (conn->ssl) return SSL_read(conn->ssl, buffer, (int)(length > 0x7fffffff ? 0x7fffffff : length));
    return read(conn->fd, buffer, length);
}

static int timed_out(Connection *conn, int result) {
    if (result >= 0) return 0;
    int err = errno;
    if (conn->ssl && err == 0) {
        int ssl_err = SSL_get_error(conn->ssl, result);
        if (ssl_err == SSL_ERROR_WANT_READ || ssl_err == SSL_ERROR_WANT_WRITE) return 1;
    }
    return err == EAGAIN || err == EWOULDBLOCK || err == EINTR;
}

int proxy_response_read(Connection *conn, unsigned char **data, size_t *length,
                        int timeout_ms, char *error, size_t error_cap) {
    size_t cap = 8192, used = 0;
    unsigned char *buffer = malloc(cap);
    if (!buffer) { snprintf(error, error_cap, "out of memory"); return -1; }
    set_timeout(conn->fd, timeout_ms);
    for (;;) {
        if (used == cap) {
            if (cap >= PROXY_MAX_RESPONSE) {
                free(buffer);
                snprintf(error, error_cap, "response is larger than 32 MB");
                return -1;
            }
            size_t next = cap * 2;
            if (next > PROXY_MAX_RESPONSE) next = PROXY_MAX_RESPONSE;
            unsigned char *grown = realloc(buffer, next);
            if (!grown) { free(buffer); snprintf(error, error_cap, "out of memory"); return -1; }
            buffer = grown;
            cap = next;
        }
        ssize_t n = proxy_read(conn, buffer + used, cap - used);
        if (n > 0) { used += (size_t)n; continue; }
        if (n == 0) break;
        if (timed_out(conn, (int)n)) {
            free(buffer);
            snprintf(error, error_cap, "origin timed out");
            return -2;
        }
        free(buffer);
        snprintf(error, error_cap, "origin read failed");
        return -1;
    }
    *data = buffer;
    *length = used;
    return 0;
}

int proxy_write_origin(Connection *conn, const void *data, size_t length) {
    const unsigned char *p = data;
    while (length) {
        int n = conn->ssl ? SSL_write(conn->ssl, p, (int)(length > 0x7fffffff ? 0x7fffffff : length)) :
                            (int)write(conn->fd, p, length);
        if (n <= 0) return -1;
        p += n;
        length -= (size_t)n;
    }
    return 0;
}

static int send_text(Connection *conn, const char *request) {
    return proxy_write_origin(conn, request, strlen(request));
}

int proxy_send_protocol_request(Connection *conn, const ProxyUrl *url,
                                char *error, size_t error_cap) {
    char request[16384];
    if (!strcasecmp(url->scheme, "gemini") || !strcasecmp(url->scheme, "titan")) {
        int n = snprintf(request, sizeof(request), "%s\r\n", url->request_url);
        if (n < 0 || (size_t)n >= sizeof(request)) goto too_long;
        return proxy_write_origin(conn, request, (size_t)n);
    }
    if (!strcasecmp(url->scheme, "gopher") || !strcasecmp(url->scheme, "gophers") || !strcasecmp(url->scheme, "gopher+")) {
        int n = snprintf(request, sizeof(request), "%s\r\n", url->path[0] == '/' ? url->path + 1 : url->path);
        if (n < 0 || (size_t)n >= sizeof(request)) goto too_long;
        return proxy_write_origin(conn, request, (size_t)n);
    }
    if (!strcasecmp(url->scheme, "finger")) {
        const char *user = url->path[0] == '/' ? url->path + 1 : url->path;
        int n = snprintf(request, sizeof(request), "%s\r\n", user);
        if (n < 0 || (size_t)n >= sizeof(request)) goto too_long;
        return proxy_write_origin(conn, request, (size_t)n);
    }
    if (!strcasecmp(url->scheme, "spartan")) {
        char path[8192];
        snprintf(path, sizeof(path), "%s", url->path);
        char *query = strchr(path, '?');
        size_t query_len = 0;
        if (query) { *query++ = '\0'; query_len = strlen(query); }
        const char *short_path = path[0] == '/' ? path + 1 : path;
        int n = snprintf(request, sizeof(request), "%s %s %zu\r\n%s", url->host, short_path,
                         query_len, query ? query : "");
        if (n < 0 || (size_t)n >= sizeof(request)) goto too_long;
        return proxy_write_origin(conn, request, (size_t)n);
    }
    if (!strcasecmp(url->scheme, "nex")) {
        int n = snprintf(request, sizeof(request), "%s\r\n", url->path);
        if (n < 0 || (size_t)n >= sizeof(request)) goto too_long;
        return proxy_write_origin(conn, request, (size_t)n);
    }
    int n = snprintf(request, sizeof(request), "%s\r\n", url->request_url);
    if (n < 0 || (size_t)n >= sizeof(request)) goto too_long;
    return send_text(conn, request);

too_long:
    snprintf(error, error_cap, "protocol request is too long");
    return -1;
}
