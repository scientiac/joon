#ifndef JOON_PROXY_H
#define JOON_PROXY_H

#include <pthread.h>
#include <stddef.h>
#include <stdint.h>
#include <sys/types.h>
#include <openssl/ssl.h>

#define PROXY_MAX_BODY (48u * 1024u * 1024u)
#define PROXY_MAX_RESPONSE (32u * 1024u * 1024u)
#define PROXY_MAX_STREAMS 64
#define PROXY_STREAM_BUFFER (2u * 1024u * 1024u)
#define PROXY_IO_TIMEOUT_MS 15000

typedef struct {
    int fd;
    SSL *ssl;
    char fingerprint[96];
    int64_t expires_ms;
} Connection;

typedef struct {
    char scheme[32];
    char host[1024];
    int port;
    char path[8192];
    char request_url[12288];
} ProxyUrl;

typedef struct {
    int in_use;
    int adopted;
    int closed;
    int cancelled;
    int fd;
    SSL *ssl;
    char id[64];
    unsigned char *data;
    size_t base;
    size_t length;
    size_t capacity;
    size_t cursor;
    pthread_cond_t changed;
} ProxyStream;

extern SSL_CTX *proxy_ssl_context;
extern ProxyStream proxy_streams[PROXY_MAX_STREAMS];
extern pthread_mutex_t proxy_streams_mutex;

void proxy_init(void);
void proxy_dispatch(int client_fd, const char *method, const char *path,
                    const char *body, const char *authorization);
void proxy_close_client(int fd);

int proxy_json_string(const char *json, const char *key, char *out, size_t cap);
int proxy_json_int(const char *json, const char *key, int *out);
char *proxy_json_escape(const unsigned char *data, size_t length);
char *proxy_base64_encode(const unsigned char *data, size_t length);
unsigned char *proxy_base64_decode(const char *text, size_t *length);

void proxy_http_json(int fd, int status, const char *json);
void proxy_http_error(int fd, int status, const char *message);
void proxy_http_stream_headers(int fd);
int proxy_http_chunk(int fd, const void *data, size_t length);
int proxy_http_stream_end(int fd);
int proxy_write_all(int fd, const void *data, size_t length);
int proxy_write_origin(Connection *conn, const void *data, size_t length);
int proxy_read_http_request(int fd, char *method, size_t method_cap,
                            char *path, size_t path_cap, char **body,
                            size_t *body_length, char *authorization,
                            size_t authorization_cap);

int proxy_parse_url(const char *input, ProxyUrl *out, char *error, size_t error_cap);
int proxy_connect(const char *host, int port, int use_tls, const char *cert_pem,
                  const char *key_pem, Connection *out, char *error,
                  size_t error_cap);
void proxy_connection_close(Connection *conn);
ssize_t proxy_read(Connection *conn, void *buffer, size_t length);
int proxy_response_read(Connection *conn, unsigned char **data, size_t *length,
                        int timeout_ms, char *error, size_t error_cap);
int proxy_send_protocol_request(Connection *conn, const ProxyUrl *url,
                                char *error, size_t error_cap);

void proxy_handle_fetch(int fd, const char *body);
void proxy_handle_titan(int fd, const char *body);
void proxy_handle_tcp(int fd, const char *body, int tls);
void proxy_handle_guppy(int fd, const char *body);
void proxy_handle_stream(int fd, const char *body);
void proxy_handle_adopt(int fd, const char *body);
void proxy_handle_cancel(int fd, const char *body);
void proxy_handle_keygen(int fd);
void proxy_streams_init(void);
char *proxy_stream_promote(Connection *conn, const unsigned char *initial, size_t length);

char *proxy_response_json(const char *header, const unsigned char *body,
                          size_t body_length, const Connection *conn,
                          int include_body);
char *proxy_raw_json(const unsigned char *data, size_t length,
                     const Connection *conn, int include_cert);

#endif
