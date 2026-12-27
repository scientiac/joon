#include "proxy.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

char *proxy_response_json(const char *header, const unsigned char *body,
                          size_t body_length, const Connection *conn, int include_body) {
    char *h = proxy_json_escape((const unsigned char *)(header ? header : ""),
                                strlen(header ? header : ""));
    char *b = proxy_base64_encode(body, include_body ? body_length : 0);
    char *fp = conn && conn->fingerprint[0] ? proxy_json_escape((const unsigned char *)conn->fingerprint, strlen(conn->fingerprint)) : NULL;
    if (!h || !b || (conn && conn->fingerprint[0] && !fp)) { free(h); free(b); free(fp); return NULL; }
    size_t cap = strlen(h) + strlen(b) + (fp ? strlen(fp) : 0) + 256;
    char *out = malloc(cap);
    char fp_json[256] = "null", expiry[40] = "null";
    if (fp) snprintf(fp_json, sizeof(fp_json), "\"%s\"", fp);
    if (conn && conn->expires_ms) snprintf(expiry, sizeof(expiry), "%lld", (long long)conn->expires_ms);
    if (out) snprintf(out, cap,
        "{\"header\":\"%s\",\"body\":\"\",\"bodyBase64\":\"%s\",\"bodyLen\":%zu,\"certFingerprint\":%s,\"certExpires\":%s}",
        h, b, include_body ? body_length : 0, fp_json, expiry);
    free(h); free(b); free(fp); return out;
}

char *proxy_raw_json(const unsigned char *data, size_t length, const Connection *conn, int include_cert) {
    char *text = proxy_json_escape(data, length), *b64 = proxy_base64_encode(data, length);
    char *fp = include_cert && conn && conn->fingerprint[0] ? proxy_json_escape((const unsigned char *)conn->fingerprint, strlen(conn->fingerprint)) : NULL;
    if (!text || !b64 || (include_cert && conn && conn->fingerprint[0] && !fp)) { free(text); free(b64); free(fp); return NULL; }
    size_t cap = strlen(text) + strlen(b64) + (fp ? strlen(fp) : 0) + 192; char *out = malloc(cap);
    if (out) {
        if (fp) snprintf(out, cap, "{\"text\":\"%s\",\"base64\":\"%s\",\"certFingerprint\":\"%s\",\"certExpires\":%lld}", text,b64,fp,(long long)conn->expires_ms);
        else snprintf(out, cap, "{\"text\":\"%s\",\"base64\":\"%s\"}", text,b64);
    }
    free(text); free(b64); free(fp); return out;
}
