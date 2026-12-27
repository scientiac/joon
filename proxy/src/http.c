#include "proxy.h"
#include <ctype.h>
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/socket.h>
#include <unistd.h>

static int read_exact(int fd, unsigned char *buffer, size_t length) {
    size_t used = 0;
    while (used < length) {
        ssize_t n = read(fd, buffer + used, length - used);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) return -1;
        used += (size_t)n;
    }
    return 0;
}

int proxy_write_all(int fd, const void *data, size_t length) {
    const unsigned char *p = data;
    while (length) {
        ssize_t n = send(fd, p, length, MSG_NOSIGNAL);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) return -1;
        p += n;
        length -= (size_t)n;
    }
    return 0;
}

static int write_cors(int fd) {
    const char *origin = getenv("JOON_PROXY_ORIGIN");
    if (!origin || !*origin) origin = "*";
    char headers[1024];
    int n = snprintf(headers, sizeof(headers),
        "Access-Control-Allow-Origin: %s\r\n"
        "Vary: Origin\r\n"
        "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n"
        "Access-Control-Allow-Headers: Content-Type, Authorization\r\n",
        origin);
    return n > 0 && (size_t)n < sizeof(headers) ? proxy_write_all(fd, headers, (size_t)n) : -1;
}

static const char *reason(int status) {
    switch (status) {
        case 200: return "OK";
        case 204: return "No Content";
        case 400: return "Bad Request";
        case 401: return "Unauthorized";
        case 404: return "Not Found";
        case 405: return "Method Not Allowed";
        case 408: return "Request Timeout";
        case 409: return "Conflict";
        case 413: return "Payload Too Large";
        case 429: return "Too Many Requests";
        case 500: return "Internal Server Error";
        case 502: return "Bad Gateway";
        case 503: return "Service Unavailable";
        default: return "Error";
    }
}

void proxy_http_json(int fd, int status, const char *json) {
    size_t length = strlen(json);
    char header[256];
    int n = snprintf(header, sizeof(header), "HTTP/1.1 %d %s\r\n", status, reason(status));
    if (n < 0 || (size_t)n >= sizeof(header)) return;
    if (proxy_write_all(fd, header, (size_t)n) < 0 || write_cors(fd) < 0) return;
    n = snprintf(header, sizeof(header),
        "Content-Type: application/json; charset=utf-8\r\n"
        "Cache-Control: no-store\r\n"
        "Content-Length: %zu\r\n"
        "Connection: close\r\n\r\n", length);
    if (n < 0 || (size_t)n >= sizeof(header)) return;
    if (proxy_write_all(fd, header, (size_t)n) == 0) proxy_write_all(fd, json, length);
}

void proxy_http_error(int fd, int status, const char *message) {
    char *escaped = proxy_json_escape((const unsigned char *)message, strlen(message));
    if (!escaped) {
        proxy_http_json(fd, 500, "{\"error\":\"out of memory\"}");
        return;
    }
    size_t cap = strlen(escaped) + 16;
    char *json = malloc(cap);
    if (!json) { free(escaped); proxy_http_json(fd, 500, "{\"error\":\"out of memory\"}"); return; }
    snprintf(json, cap, "{\"error\":\"%s\"}", escaped);
    proxy_http_json(fd, status, json);
    free(escaped);
    free(json);
}

void proxy_http_stream_headers(int fd) {
    const char *header = "HTTP/1.1 200 OK\r\n";
    proxy_write_all(fd, header, strlen(header));
    write_cors(fd);
    const char *rest = "Content-Type: text/plain; charset=utf-8\r\n"
                       "Cache-Control: no-cache, no-store\r\n"
                       "Transfer-Encoding: chunked\r\n"
                       "Connection: close\r\n\r\n";
    proxy_write_all(fd, rest, strlen(rest));
}

int proxy_http_chunk(int fd, const void *data, size_t length) {
    if (length == 0) return 0;
    char size_line[32];
    int n = snprintf(size_line, sizeof(size_line), "%zx\r\n", length);
    if (n < 0 || (size_t)n >= sizeof(size_line)) return -1;
    if (proxy_write_all(fd, size_line, (size_t)n) < 0 ||
        proxy_write_all(fd, data, length) < 0 ||
        proxy_write_all(fd, "\r\n", 2) < 0) return -1;
    return 0;
}

int proxy_http_stream_end(int fd) {
    return proxy_write_all(fd, "0\r\n\r\n", 5);
}

static int header_value(const char *headers, const char *name, char *out, size_t cap) {
    size_t name_len = strlen(name);
    const char *line = headers;
    while (*line) {
        const char *end = strstr(line, "\r\n");
        if (!end) break;
        if ((size_t)(end - line) > name_len && strncasecmp(line, name, name_len) == 0 && line[name_len] == ':') {
            const char *value = line + name_len + 1;
            while (value < end && (*value == ' ' || *value == '\t')) value++;
            size_t length = (size_t)(end - value);
            if (length >= cap) return -1;
            memcpy(out, value, length);
            out[length] = '\0';
            return 1;
        }
        line = end + 2;
    }
    return 0;
}

int proxy_read_http_request(int fd, char *method, size_t method_cap,
                            char *path, size_t path_cap, char **body,
                            size_t *body_length, char *authorization,
                            size_t authorization_cap) {
    char headers[65537];
    size_t used = 0;
    while (used + 1 < sizeof(headers)) {
        ssize_t n = read(fd, headers + used, 1);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) return -1;
        used += (size_t)n;
        headers[used] = '\0';
        if (used >= 4 && memcmp(headers + used - 4, "\r\n\r\n", 4) == 0) break;
    }
    if (used + 1 >= sizeof(headers) || used < 4) return -1;
    char *line_end = strstr(headers, "\r\n");
    if (!line_end) return -1;
    *line_end = '\0';
    char version[16] = {0};
    if (sscanf(headers, "%15s %4095s %15s", method, path, version) != 3 ||
        strlen(method) >= method_cap || strlen(path) >= path_cap) return -1;
    *line_end = '\r';
    char length_s[64] = {0};
    int has_length = header_value(line_end + 2, "Content-Length", length_s, sizeof(length_s));
    if (has_length <= 0) length_s[0] = '0', length_s[1] = '\0';
    char *end = NULL;
    unsigned long long content_length = strtoull(length_s, &end, 10);
    if (!end || *end || content_length > PROXY_MAX_BODY) return -2;
    if (authorization && authorization_cap) {
        int found = header_value(line_end + 2, "Authorization", authorization, authorization_cap);
        if (found < 0) return -1;
        if (!found) authorization[0] = '\0';
    }
    *body = malloc((size_t)content_length + 1);
    if (!*body) return -1;
    if (content_length && read_exact(fd, (unsigned char *)*body, (size_t)content_length) < 0) {
        free(*body); *body = NULL; return -1;
    }
    (*body)[content_length] = '\0';
    *body_length = (size_t)content_length;
    return 0;
}

void proxy_close_client(int fd) {
    if (fd >= 0) close(fd);
}
