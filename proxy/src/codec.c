#include "proxy.h"
#include <limits.h>
#include <openssl/evp.h>
#include <stdlib.h>
#include <string.h>

char *proxy_base64_encode(const unsigned char *data, size_t length) {
    if (length > INT_MAX || length > (SIZE_MAX - 4) / 4 * 3) return NULL;
    size_t cap = 4 * ((length + 2) / 3) + 1;
    char *out = malloc(cap);
    if (!out) return NULL;
    int n = EVP_EncodeBlock((unsigned char *)out, data, (int)length);
    if (n < 0) { free(out); return NULL; }
    out[n] = '\0';
    return out;
}

unsigned char *proxy_base64_decode(const char *text, size_t *length) {
    size_t input_len = strlen(text);
    if (input_len > INT_MAX || input_len % 4 != 0) return NULL;
    size_t cap = (input_len / 4) * 3 + 1;
    unsigned char *out = malloc(cap);
    if (!out) return NULL;
    int n = EVP_DecodeBlock(out, (const unsigned char *)text, (int)input_len);
    if (n < 0) { free(out); return NULL; }
    while (input_len && text[input_len - 1] == '=') { n--; input_len--; }
    *length = (size_t)n;
    return out;
}
