#include "proxy.h"
#include <openssl/rand.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <unistd.h>
#include <sys/socket.h>
#include <sys/time.h>

ProxyStream proxy_streams[PROXY_MAX_STREAMS];
pthread_mutex_t proxy_streams_mutex = PTHREAD_MUTEX_INITIALIZER;

static void ring_write(ProxyStream *s, const unsigned char *data, size_t length) {
    size_t at = s->length % s->capacity;
    size_t first = s->capacity - at;
    if (first > length) first = length;
    memcpy(s->data + at, data, first);
    if (length > first) memcpy(s->data, data + first, length - first);
}

static void ring_read(const ProxyStream *s, size_t cursor, unsigned char *data, size_t length) {
    size_t at = cursor % s->capacity;
    size_t first = s->capacity - at;
    if (first > length) first = length;
    memcpy(data, s->data + at, first);
    if (length > first) memcpy(data + first, s->data, length - first);
}

static void release_stream(ProxyStream *s) {
    free(s->data);
    s->data = NULL;
    s->capacity = 0;
    s->in_use = 0;
}

static void *reader(void *arg) {
    ProxyStream *s = arg;
    Connection c = { .fd = s->fd, .ssl = s->ssl };
    struct timeval infinite = { 0, 0 };
    setsockopt(c.fd, SOL_SOCKET, SO_RCVTIMEO, &infinite, sizeof(infinite));
    setsockopt(c.fd, SOL_SOCKET, SO_SNDTIMEO, &infinite, sizeof(infinite));
    unsigned char block[8192];

    for (;;) {
        ssize_t n = proxy_read(&c, block, sizeof(block));
        pthread_mutex_lock(&proxy_streams_mutex);
        if (n <= 0 || s->cancelled || (size_t)n > SIZE_MAX - s->length) {
            pthread_mutex_unlock(&proxy_streams_mutex);
            break;
        }

        size_t next_length = s->length + (size_t)n;
        size_t next_base = next_length > s->capacity ? next_length - s->capacity : 0;
        // Keep a bounded replay window while waiting for adoption. Once adopted,
        // close a slow consumer cleanly instead of silently corrupting its bytes.
        if (s->adopted && next_base > s->cursor) {
            pthread_mutex_unlock(&proxy_streams_mutex);
            break;
        }
        ring_write(s, block, (size_t)n);
        s->length = next_length;
        s->base = next_base;
        pthread_cond_broadcast(&s->changed);
        pthread_mutex_unlock(&proxy_streams_mutex);
    }

    proxy_connection_close(&c);
    pthread_mutex_lock(&proxy_streams_mutex);
    s->fd = -1;
    s->ssl = NULL;
    s->closed = 1;
    if (s->cancelled) release_stream(s);
    pthread_cond_broadcast(&s->changed);
    pthread_mutex_unlock(&proxy_streams_mutex);
    return NULL;
}

void proxy_streams_init(void) {
    for (int i = 0; i < PROXY_MAX_STREAMS; i++) {
        proxy_streams[i].fd = -1;
        pthread_cond_init(&proxy_streams[i].changed, NULL);
    }
}

char *proxy_stream_promote(Connection *c, const unsigned char *initial, size_t len) {
    if (len > PROXY_MAX_RESPONSE) return NULL;
    size_t capacity = len > PROXY_STREAM_BUFFER ? len : PROXY_STREAM_BUFFER;
    unsigned char *buffer = malloc(capacity);
    unsigned char random_id[16];
    if (!buffer || RAND_bytes(random_id, sizeof(random_id)) != 1) {
        free(buffer);
        return NULL;
    }
    if (len) memcpy(buffer, initial, len);

    char id[sizeof(((ProxyStream *)0)->id)];
    static const char hex[] = "0123456789abcdef";
    for (size_t i = 0; i < sizeof(random_id); i++) {
        id[i * 2] = hex[random_id[i] >> 4];
        id[i * 2 + 1] = hex[random_id[i] & 15];
    }
    id[sizeof(random_id) * 2] = '\0';
    char *result = strdup(id);
    if (!result) { free(buffer); return NULL; }

    pthread_mutex_lock(&proxy_streams_mutex);
    ProxyStream *s = NULL;
    for (int i = 0; i < PROXY_MAX_STREAMS; i++) {
        if (!proxy_streams[i].in_use) { s = &proxy_streams[i]; break; }
    }
    if (!s) {
        pthread_mutex_unlock(&proxy_streams_mutex);
        free(result);
        free(buffer);
        return NULL;
    }

    s->in_use = 1;
    s->adopted = 0;
    s->closed = 0;
    s->cancelled = 0;
    s->fd = c->fd;
    s->ssl = c->ssl;
    snprintf(s->id, sizeof(s->id), "%s", id);
    s->data = buffer;
    s->base = 0;
    s->length = len;
    s->capacity = capacity;
    s->cursor = 0;
    c->fd = -1;
    c->ssl = NULL;

    pthread_t thread;
    if (pthread_create(&thread, NULL, reader, s) != 0) {
        proxy_connection_close(&(Connection){ .fd = s->fd, .ssl = s->ssl });
        release_stream(s);
        pthread_mutex_unlock(&proxy_streams_mutex);
        free(result);
        return NULL;
    }
    pthread_detach(thread);
    pthread_mutex_unlock(&proxy_streams_mutex);
    return result;
}

void proxy_handle_stream(int fd, const char *body) {
    char input[12288], cert[32768], key[32768], error[256];
    ProxyUrl url;
    Connection c = { .fd = -1 };
    if (!proxy_json_string(body, "url", input, sizeof(input)) ||
        proxy_parse_url(input, &url, error, sizeof(error)) < 0 ||
        strcasecmp(url.scheme, "gemini")) {
        proxy_http_error(fd, 400, "stream requires a Gemini URL");
        return;
    }
    proxy_json_string(body, "cert", cert, sizeof(cert));
    proxy_json_string(body, "key", key, sizeof(key));
    if (proxy_connect(url.host, url.port, 1, cert, key, &c, error, sizeof(error)) < 0) {
        proxy_http_error(fd, 502, error);
        return;
    }
    if (proxy_send_protocol_request(&c, &url, error, sizeof(error)) < 0) {
        proxy_connection_close(&c);
        proxy_http_error(fd, 502, "could not send Gemini request");
        return;
    }

    unsigned char header[1026];
    size_t used = 0;
    while (used < 1024) {
        ssize_t n = proxy_read(&c, header + used, 1);
        if (n <= 0) {
            proxy_connection_close(&c);
            proxy_http_error(fd, 502, "Gemini header timed out");
            return;
        }
        used++;
        if (used >= 2 && header[used - 2] == '\r' && header[used - 1] == '\n') break;
    }
    if (used < 2 || header[used - 2] != '\r') {
        proxy_connection_close(&c);
        proxy_http_error(fd, 502, "invalid Gemini header");
        return;
    }

    header[used - 2] = '\0';
    char *escaped = proxy_json_escape(header, used - 2);
    if (!escaped) {
        proxy_connection_close(&c);
        proxy_http_error(fd, 500, "out of memory");
        return;
    }
    char metadata[1300];
    snprintf(metadata, sizeof(metadata),
             "{\"header\":\"%s\",\"certFingerprint\":\"%s\",\"certExpires\":%lld}\n",
             escaped, c.fingerprint, (long long)c.expires_ms);
    free(escaped);

    struct timeval infinite = { 0, 0 };
    setsockopt(c.fd, SOL_SOCKET, SO_RCVTIMEO, &infinite, sizeof(infinite));
    proxy_http_stream_headers(fd);
    if (proxy_http_chunk(fd, metadata, strlen(metadata)) < 0) {
        proxy_connection_close(&c);
        return;
    }
    unsigned char chunk[8192];
    for (;;) {
        ssize_t n = proxy_read(&c, chunk, sizeof(chunk));
        if (n <= 0 || proxy_http_chunk(fd, chunk, (size_t)n) < 0) break;
    }
    proxy_http_stream_end(fd);
    proxy_connection_close(&c);
}

void proxy_handle_adopt(int fd, const char *body) {
    char id[64];
    if (!proxy_json_string(body, "id", id, sizeof(id))) {
        proxy_http_error(fd, 400, "stream id is required");
        return;
    }
    pthread_mutex_lock(&proxy_streams_mutex);
    ProxyStream *s = NULL;
    for (int i = 0; i < PROXY_MAX_STREAMS; i++) {
        if (proxy_streams[i].in_use && !strcmp(proxy_streams[i].id, id)) {
            s = &proxy_streams[i];
            break;
        }
    }
    if (!s || s->adopted) {
        pthread_mutex_unlock(&proxy_streams_mutex);
        proxy_http_error(fd, 404, "stream not found");
        return;
    }
    s->adopted = 1;
    s->cursor = s->base;
    pthread_mutex_unlock(&proxy_streams_mutex);

    proxy_http_stream_headers(fd);
    int disconnected = 0;
    for (;;) {
        unsigned char data[8192];
        pthread_mutex_lock(&proxy_streams_mutex);
        while (s->cursor >= s->length && !s->closed)
            pthread_cond_wait(&s->changed, &proxy_streams_mutex);
        size_t count = s->length - s->cursor;
        if (count > sizeof(data)) count = sizeof(data);
        if (count) {
            ring_read(s, s->cursor, data, count);
            s->cursor += count;
        }
        int done = s->closed && s->cursor >= s->length;
        pthread_mutex_unlock(&proxy_streams_mutex);

        if (count && proxy_http_chunk(fd, data, count) < 0) {
            disconnected = 1;
            break;
        }
        if (done) break;
    }
    if (!disconnected) proxy_http_stream_end(fd);

    pthread_mutex_lock(&proxy_streams_mutex);
    if (disconnected && !s->closed) {
        s->cancelled = 1;
        if (s->fd >= 0) shutdown(s->fd, SHUT_RDWR);
    } else if (s->closed) {
        release_stream(s);
    }
    pthread_mutex_unlock(&proxy_streams_mutex);
}

void proxy_handle_cancel(int fd, const char *body) {
    char id[64];
    if (!proxy_json_string(body, "id", id, sizeof(id))) {
        proxy_http_error(fd, 400, "stream id is required");
        return;
    }
    pthread_mutex_lock(&proxy_streams_mutex);
    for (int i = 0; i < PROXY_MAX_STREAMS; i++) {
        ProxyStream *s = &proxy_streams[i];
        if (s->in_use && !strcmp(s->id, id)) {
            s->cancelled = 1;
            if (s->fd >= 0) shutdown(s->fd, SHUT_RDWR);
            if (s->closed && !s->adopted) release_stream(s);
            pthread_cond_broadcast(&s->changed);
            break;
        }
    }
    pthread_mutex_unlock(&proxy_streams_mutex);
    proxy_http_json(fd, 200, "{\"ok\":true}");
}
