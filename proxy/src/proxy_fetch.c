#include "proxy.h"
#include <stdio.h>
#include <errno.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>

static void fail(int fd, const char *s) { proxy_http_error(fd, 502, s); }
void proxy_handle_fetch(int fd, const char *body) {
    char input[12288], cert[32768], key[32768], error[256]; ProxyUrl url; Connection c = {.fd=-1};
    if (!proxy_json_string(body,"url",input,sizeof(input)) || proxy_parse_url(input,&url,error,sizeof(error))<0 || strcasecmp(url.scheme,"gemini")) { proxy_http_error(fd,400,"fetch requires a Gemini URL"); return; }
    proxy_json_string(body,"cert",cert,sizeof(cert)); proxy_json_string(body,"key",key,sizeof(key));
    if (proxy_connect(url.host,url.port,1,cert,key,&c,error,sizeof(error))<0) { fail(fd,error); return; }
    if (proxy_send_protocol_request(&c,&url,error,sizeof(error))<0) { proxy_connection_close(&c); fail(fd,"could not send Gemini request"); return; }
    char header[1025]; size_t hn=0;
    while(hn<1024){unsigned char ch;ssize_t n=proxy_read(&c,&ch,1);if(n<=0){proxy_connection_close(&c);fail(fd,"Gemini response timed out before its header");return;}header[hn++]=(char)ch;if(hn>=2&&header[hn-2]=='\r'&&header[hn-1]=='\n')break;}
    if(hn<2||header[hn-2]!='\r'){proxy_connection_close(&c);fail(fd,"invalid Gemini response header");return;}hn-=2;header[hn]=0;
    size_t cap=8192,len=0;unsigned char *payload=malloc(cap);if(!payload){proxy_connection_close(&c);fail(fd,"out of memory");return;}
    for(;;){if(len==cap){if(cap>=PROXY_MAX_RESPONSE){free(payload);proxy_connection_close(&c);fail(fd,"Gemini response is larger than 32 MB");return;}size_t nc=cap*2;if(nc>PROXY_MAX_RESPONSE)nc=PROXY_MAX_RESPONSE;unsigned char *p=realloc(payload,nc);if(!p){free(payload);proxy_connection_close(&c);fail(fd,"out of memory");return;}payload=p;cap=nc;}
        ssize_t n=proxy_read(&c,payload+len,cap-len);if(n>0){len+=(size_t)n;continue;}if(n==0)break;
        if((errno==EAGAIN||errno==EWOULDBLOCK||errno==EINTR)&&header[0]=='2'&&strstr(header,"text/")){
            char *id=proxy_stream_promote(&c,payload,len);free(payload);if(!id){proxy_connection_close(&c);fail(fd,"could not promote Gemini stream");return;}
            char *hj=proxy_json_escape((unsigned char*)header,hn);if(!hj){free(id);fail(fd,"out of memory");return;}size_t jc=strlen(hj)+strlen(id)+220;char *json=malloc(jc);if(json)snprintf(json,jc,"{\"header\":\"%s\",\"body\":\"\",\"bodyBase64\":\"\",\"bodyLen\":0,\"streamId\":\"%s\",\"certFingerprint\":\"%s\",\"certExpires\":%lld}",hj,id,c.fingerprint,(long long)c.expires_ms);free(hj);free(id);if(!json){fail(fd,"out of memory");return;}proxy_http_json(fd,200,json);free(json);return;
        }
        free(payload);proxy_connection_close(&c);fail(fd,"Gemini response read failed");return;
    }
    char *json=proxy_response_json(header,payload,len,&c,1); free(payload);proxy_connection_close(&c);
    if(!json){fail(fd,"out of memory");return;} proxy_http_json(fd,200,json);free(json);
}
