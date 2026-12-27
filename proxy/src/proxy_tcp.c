#include "proxy.h"
#include <stdio.h>
#include <stdlib.h>

void proxy_handle_tcp(int fd,const char *body,int tls){
 char host[1024],cert[32768],key[32768],error[256];int port;Connection c={.fd=-1};
 char *payload=malloc(PROXY_MAX_BODY);if(!payload){proxy_http_error(fd,500,"out of memory");return;}
 if(!proxy_json_string(body,"host",host,sizeof(host))||!proxy_json_int(body,"port",&port)||!proxy_json_string(body,"payload",payload,PROXY_MAX_BODY)){free(payload);proxy_http_error(fd,400,"host, port and payload are required");return;}
 proxy_json_string(body,"cert",cert,sizeof(cert));proxy_json_string(body,"key",key,sizeof(key));
 if(proxy_connect(host,port,tls,cert,key,&c,error,sizeof(error))<0){proxy_http_error(fd,502,error);return;}
 size_t plen=strlen(payload);if(proxy_write_origin(&c,payload,plen)<0){free(payload);proxy_connection_close(&c);proxy_http_error(fd,502,"could not send protocol request");return;}free(payload);
 unsigned char *data=NULL;size_t len=0;int r=proxy_response_read(&c,&data,&len,PROXY_IO_TIMEOUT_MS,error,sizeof(error));if(r<0){proxy_connection_close(&c);proxy_http_error(fd,502,error);return;}
 char *json=proxy_raw_json(data,len,&c,tls);free(data);proxy_connection_close(&c);if(!json){proxy_http_error(fd,500,"out of memory");return;}proxy_http_json(fd,200,json);free(json);
}
