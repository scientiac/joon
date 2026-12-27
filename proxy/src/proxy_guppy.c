#include "proxy.h"
#include <netdb.h>
#include <poll.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <time.h>
#include <unistd.h>

typedef struct { int seq; unsigned char *data; size_t len; } Packet;
void proxy_handle_guppy(int fd,const char *body){
 char host[1024],url[12288],line[65536];int port=6775,timeout=15000,tmp;proxy_json_int(body,"port",&port);if(proxy_json_int(body,"timeoutMs",&tmp))timeout=tmp;if(timeout<1000)timeout=1000;
 if(!proxy_json_string(body,"host",host,sizeof(host))||!proxy_json_string(body,"url",url,sizeof(url))){proxy_http_error(fd,400,"host and url are required");return;}
 char request[12300];int rn=snprintf(request,sizeof(request),"%s\r\n",url);if(rn<0||(size_t)rn>=sizeof(request)||(size_t)rn>2048){proxy_http_error(fd,400,"Guppy request is too long");return;}
 struct addrinfo hints={0},*list=NULL;hints.ai_socktype=SOCK_DGRAM;hints.ai_family=AF_UNSPEC;char service[16];snprintf(service,sizeof(service),"%d",port);if(getaddrinfo(host,service,&hints,&list)){proxy_http_error(fd,502,"cannot resolve Guppy host");return;}
 int sock=-1;for(struct addrinfo *it=list;it;it=it->ai_next){sock=socket(it->ai_family,it->ai_socktype,it->ai_protocol);if(sock>=0&&connect(sock,it->ai_addr,it->ai_addrlen)==0)break;if(sock>=0)close(sock);sock=-1;}freeaddrinfo(list);if(sock<0){proxy_http_error(fd,502,"cannot connect to Guppy host");return;}
 Packet packets[128]={0};size_t count=0,total=0;int expected=-1,first=-1,last_ack=-1,retries=0;char header[1024]="";unsigned char *data=malloc(PROXY_MAX_RESPONSE);if(!data){close(sock);proxy_http_error(fd,500,"out of memory");return;}
 struct timespec start,last;clock_gettime(CLOCK_MONOTONIC,&start);last=start;if(send(sock,request,(size_t)rn,0)<0){free(data);close(sock);proxy_http_error(fd,502,"could not send Guppy request");return;}
 int done=0;while(!done){struct timespec now;clock_gettime(CLOCK_MONOTONIC,&now);long elapsed=(now.tv_sec-start.tv_sec)*1000+(now.tv_nsec-start.tv_nsec)/1000000;if(elapsed>=timeout||retries>8)break;long since=(now.tv_sec-last.tv_sec)*1000+(now.tv_nsec-last.tv_nsec)/1000000;int wait=(int)(800-since);if(wait<0)wait=0;struct pollfd p={sock,POLLIN,0};int ready=poll(&p,1,wait);if(ready<0)continue;if(ready==0){if(header[0]){char ack[32];int n=snprintf(ack,sizeof(ack),"%d\r\n",last_ack);send(sock,ack,(size_t)n,0);}else send(sock,request,(size_t)rn,0);retries++;clock_gettime(CLOCK_MONOTONIC,&last);continue;}
  unsigned char packet[65536];ssize_t z=recv(sock,packet,sizeof(packet),0);if(z<=0)continue;retries=0;clock_gettime(CLOCK_MONOTONIC,&last);unsigned char *crlf=NULL;for(ssize_t i=0;i+1<z;i++)if(packet[i]=='\r'&&packet[i+1]=='\n'){crlf=packet+i;break;}if(!crlf)continue;size_t ll=(size_t)(crlf-packet);if(ll>=sizeof(line))continue;memcpy(line,packet,ll);line[ll]=0;size_t dl=(size_t)(z-(crlf-packet)-2);unsigned char *chunk=crlf+2;
  if(!header[0]&&(line[0]=='1'||line[0]=='3'||line[0]=='4')&&line[1]==' '){size_t copy=ll<sizeof(header)-1?ll:sizeof(header)-1;memcpy(header,line,copy);header[copy]=0;done=1;break;}
  char *end=NULL;long seq=strtol(line,&end,10);if(end==line||seq<6||seq>2147483647)continue;if(!header[0]){if(!strchr(line,' '))continue;size_t copy=ll<sizeof(header)-1?ll:sizeof(header)-1;memcpy(header,line,copy);header[copy]=0;first=(int)seq;expected=first;}
  char ack[32];int an=snprintf(ack,sizeof(ack),"%ld\r\n",seq);send(sock,ack,(size_t)an,0);last_ack=(int)seq;
  int exists=0;for(size_t i=0;i<count;i++)if(packets[i].seq==(int)seq)exists=1;if(seq>=expected&&!exists&&count<128){packets[count].seq=(int)seq;packets[count].data=malloc(dl?dl:1);if(packets[count].data){if(dl)memcpy(packets[count].data,chunk,dl);packets[count].len=dl;count++;}}
  for(;;){size_t at=count;for(size_t i=0;i<count;i++)if(packets[i].seq==expected){at=i;break;}if(at==count)break;int eof=expected!=first&&packets[at].len==0;if(!eof){if(total+packets[at].len>PROXY_MAX_RESPONSE){done=1;break;}memcpy(data+total,packets[at].data,packets[at].len);total+=packets[at].len;}free(packets[at].data);packets[at]=packets[--count];expected++;if(eof){done=1;break;}}
 }
 close(sock);for(size_t i=0;i<count;i++)free(packets[i].data);if(!header[0]){free(data);proxy_http_error(fd,502,"Guppy request timed out");return;}
 char *b64=proxy_base64_encode(data,total),*h=proxy_json_escape((unsigned char*)header,strlen(header));free(data);if(!b64||!h){free(b64);free(h);proxy_http_error(fd,500,"out of memory");return;}size_t cap=strlen(b64)+strlen(h)+80;char *json=malloc(cap);if(json)snprintf(json,cap,"{\"header\":\"%s\",\"body\":\"\",\"bodyBase64\":\"%s\"}",h,b64);free(b64);free(h);if(!json){proxy_http_error(fd,500,"out of memory");return;}proxy_http_json(fd,200,json);free(json);
}
