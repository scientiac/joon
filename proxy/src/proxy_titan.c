#include "proxy.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>

void proxy_handle_titan(int fd,const char *body){
 char input[12288],cert[32768],key[32768],error[256];ProxyUrl url;Connection c={.fd=-1};size_t plen=0;
 if(!proxy_json_string(body,"url",input,sizeof(input))||proxy_parse_url(input,&url,error,sizeof(error))<0||strcasecmp(url.scheme,"titan")){proxy_http_error(fd,400,"titan requires a Titan URL");return;}
 proxy_json_string(body,"cert",cert,sizeof(cert));proxy_json_string(body,"key",key,sizeof(key));
 // Titan bodies can be tens of megabytes; keep the base64 scratch buffer on the
 // heap because client workers use the platform's much smaller default thread stack.
 char *encoded=malloc((size_t)PROXY_MAX_BODY+1);
 if(!encoded){proxy_http_error(fd,500,"out of memory");return;}
 if(!proxy_json_string(body,"payloadBase64",encoded,(size_t)PROXY_MAX_BODY+1)){free(encoded);proxy_http_error(fd,400,"missing or oversized Titan payload");return;}
 unsigned char *payload=proxy_base64_decode(encoded,&plen);free(encoded);if(!payload||plen>PROXY_MAX_BODY){free(payload);proxy_http_error(fd,413,"invalid or oversized Titan payload");return;}
 if(proxy_connect(url.host,url.port,1,cert,key,&c,error,sizeof(error))<0){free(payload);proxy_http_error(fd,502,error);return;}
 char request[12300];int n=snprintf(request,sizeof(request),"%s\r\n",url.request_url);
 if(n<0||(size_t)n>=sizeof(request)||proxy_write_origin(&c,request,(size_t)n)<0||proxy_write_origin(&c,payload,plen)<0){free(payload);proxy_connection_close(&c);proxy_http_error(fd,502,"could not send Titan upload");return;}free(payload);
 unsigned char *all=NULL;size_t len=0;int r=proxy_response_read(&c,&all,&len,PROXY_IO_TIMEOUT_MS,error,sizeof(error));if(r<0){proxy_connection_close(&c);proxy_http_error(fd,502,error);return;}
 unsigned char *sep=NULL;for(size_t i=0;i+1<len;i++)if(all[i]=='\r'&&all[i+1]=='\n'){sep=all+i;break;}if(!sep){free(all);proxy_connection_close(&c);proxy_http_error(fd,502,"invalid Titan response header");return;}
 size_t hn=(size_t)(sep-all);char h[1025];if(hn>1024){free(all);proxy_connection_close(&c);proxy_http_error(fd,502,"Titan response header too long");return;}memcpy(h,all,hn);h[hn]=0;size_t bl=len-hn-2;char *json=proxy_response_json(h,sep+2,bl,&c,1);free(all);proxy_connection_close(&c);if(!json){proxy_http_error(fd,500,"out of memory");return;}proxy_http_json(fd,200,json);free(json);
}
