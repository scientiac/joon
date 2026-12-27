#include "proxy.h"
#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static const char *skip_space(const char *p) {
    while (*p && isspace((unsigned char)*p)) p++;
    return p;
}

static int append_utf8(char *out, size_t cap, size_t *used, unsigned int code) {
    unsigned char bytes[4];
    size_t count;
    if (code <= 0x7f) { bytes[0] = (unsigned char)code; count = 1; }
    else if (code <= 0x7ff) {
        bytes[0] = (unsigned char)(0xc0 | (code >> 6));
        bytes[1] = (unsigned char)(0x80 | (code & 0x3f)); count = 2;
    } else if (code <= 0xffff) {
        bytes[0] = (unsigned char)(0xe0 | (code >> 12));
        bytes[1] = (unsigned char)(0x80 | ((code >> 6) & 0x3f));
        bytes[2] = (unsigned char)(0x80 | (code & 0x3f)); count = 3;
    } else {
        bytes[0] = (unsigned char)(0xf0 | (code >> 18));
        bytes[1] = (unsigned char)(0x80 | ((code >> 12) & 0x3f));
        bytes[2] = (unsigned char)(0x80 | ((code >> 6) & 0x3f));
        bytes[3] = (unsigned char)(0x80 | (code & 0x3f)); count = 4;
    }
    if (*used + count >= cap) return -1;
    memcpy(out + *used, bytes, count);
    *used += count;
    return 0;
}

static int read_hex4(const char *p, unsigned int *value) {
    unsigned int result = 0;
    for (int i = 0; i < 4; i++) {
        unsigned char c = (unsigned char)p[i];
        int d = c >= '0' && c <= '9' ? c - '0' :
                c >= 'a' && c <= 'f' ? c - 'a' + 10 :
                c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1;
        if (d < 0) return -1;
        result = (result << 4) | (unsigned int)d;
    }
    *value = result;
    return 0;
}

int proxy_json_string(const char *json, const char *key, char *out, size_t cap) {
    if (!json || !key || !out || cap == 0) return 0;
    out[0] = '\0';
    const char *p = json;
    size_t key_len = strlen(key);
    while ((p = strchr(p, '"')) != NULL) {
        p++;
        const char *start = p;
        while (*p && *p != '"') {
            if (*p == '\\' && p[1]) p++;
            p++;
        }
        if (!*p) return 0;
        size_t len = (size_t)(p - start);
        const char *after = skip_space(p + 1);
        if (len == key_len && memcmp(start, key, key_len) == 0 && *after == ':') {
            p = skip_space(after + 1);
            if (*p != '"') return 0;
            p++;
            size_t used = 0;
            while (*p && *p != '"') {
                unsigned char raw = (unsigned char)*p++;
                unsigned int code = raw;
                if (raw == '\\') {
                    char esc = *p++;
                    switch (esc) {
                        case '"': code = '"'; break;
                        case '\\': code = '\\'; break;
                        case '/': code = '/'; break;
                        case 'b': code = '\b'; break;
                        case 'f': code = '\f'; break;
                        case 'n': code = '\n'; break;
                        case 'r': code = '\r'; break;
                        case 't': code = '\t'; break;
                        case 'u': {
                            unsigned int first;
                            if (read_hex4(p, &first) < 0) return 0;
                            p += 4;
                            code = first;
                            if (first >= 0xd800 && first <= 0xdbff && p[0] == '\\' && p[1] == 'u') {
                                unsigned int second;
                                if (read_hex4(p + 2, &second) == 0 && second >= 0xdc00 && second <= 0xdfff) {
                                    code = 0x10000 + ((first - 0xd800) << 10) + (second - 0xdc00);
                                    p += 6;
                                }
                            }
                            break;
                        }
                        default: return 0;
                    }
                }
                if (raw != '\\') {
                    if (used + 1 >= cap) return 0;
                    out[used++] = (char)raw;
                } else if (append_utf8(out, cap, &used, code) < 0) return 0;
            }
            if (*p != '"') return 0;
            out[used] = '\0';
            return 1;
        }
        p++;
    }
    return 0;
}

int proxy_json_int(const char *json, const char *key, int *out) {
    if (!json || !key || !out) return 0;
    char needle[128];
    if (snprintf(needle, sizeof(needle), "\"%s\"", key) >= (int)sizeof(needle)) return 0;
    const char *p = strstr(json, needle);
    if (!p) return 0;
    p = strchr(p + strlen(needle), ':');
    if (!p) return 0;
    p = skip_space(p + 1);
    char *end = NULL;
    long value = strtol(p, &end, 10);
    if (end == p || value < 1 || value > 65535) return 0;
    *out = (int)value;
    return 1;
}

char *proxy_json_escape(const unsigned char *data, size_t length) {
    if (length > (SIZE_MAX - 1) / 6) return NULL;
    size_t cap = length * 6 + 1;
    char *out = malloc(cap);
    if (!out) return NULL;
    size_t j = 0;
    for (size_t i = 0; i < length; i++) {
        unsigned char c = data[i];
        switch (c) {
            case '"': out[j++] = '\\'; out[j++] = '"'; break;
            case '\\': out[j++] = '\\'; out[j++] = '\\'; break;
            case '\n': out[j++] = '\\'; out[j++] = 'n'; break;
            case '\r': out[j++] = '\\'; out[j++] = 'r'; break;
            case '\t': out[j++] = '\\'; out[j++] = 't'; break;
            case '\b': out[j++] = '\\'; out[j++] = 'b'; break;
            case '\f': out[j++] = '\\'; out[j++] = 'f'; break;
            default:
                if (c < 0x20) j += (size_t)snprintf(out + j, cap - j, "\\u%04x", c);
                else out[j++] = (char)c;
        }
    }
    out[j] = '\0';
    return out;
}
