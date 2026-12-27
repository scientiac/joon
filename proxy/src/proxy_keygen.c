#include "proxy.h"
#include <openssl/evp.h>
#include <openssl/pem.h>
#include <stdio.h>
#include <stdlib.h>

void proxy_handle_keygen(int fd){
 EVP_PKEY_CTX *ctx=EVP_PKEY_CTX_new_id(EVP_PKEY_RSA,NULL);EVP_PKEY *key=NULL;BIO *bio=BIO_new(BIO_s_mem());
 if(!ctx||!bio||EVP_PKEY_keygen_init(ctx)<=0||EVP_PKEY_CTX_set_rsa_keygen_bits(ctx,2048)<=0||EVP_PKEY_keygen(ctx,&key)<=0||PEM_write_bio_PrivateKey(bio,key,NULL,NULL,0,NULL,NULL)<=0){EVP_PKEY_CTX_free(ctx);EVP_PKEY_free(key);BIO_free(bio);proxy_http_error(fd,500,"RSA key generation failed");return;}
 char *pem=NULL;long n=BIO_get_mem_data(bio,&pem);char *escaped=proxy_json_escape((unsigned char*)pem,(size_t)n);BIO_free(bio);EVP_PKEY_free(key);EVP_PKEY_CTX_free(ctx);if(!escaped){proxy_http_error(fd,500,"out of memory");return;}size_t cap=strlen(escaped)+16;char *json=malloc(cap);if(!json){free(escaped);proxy_http_error(fd,500,"out of memory");return;}snprintf(json,cap,"{\"key\":\"%s\"}",escaped);free(escaped);proxy_http_json(fd,200,json);free(json);
}
