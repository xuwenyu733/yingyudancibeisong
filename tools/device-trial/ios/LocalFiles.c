// Read-only static assets on the device loopback. No profile, score or upload APIs.
#include "LocalFiles.h"
#if __has_include(<sys/socket.h>) && !defined(QUEST_PORTABLE)
#include <sys/types.h>
#include <sys/socket.h>
#include <arpa/inet.h>
#include <sys/time.h>
#include <unistd.h>
#include <string.h>
#include <stdint.h>
#include <ctype.h>
#include <stdio.h>
#include <pthread.h>
#else
#include "Platform.h"
#endif
#define TOTAL_WORKERS 5
static char rootDir[4096];
static int listener=-1;
static int sendAll(int fd,const void *b,long n){
 const char *p=b;
 while(n>0){
  long sent=send(fd,p,(unsigned long)n,0);
  if(sent<=0)return 0;
  n-=sent;p+=sent;
 }
 return 1;
}
static const char *mime(const char *path) {
 const char *ext=strrchr(path,'.');
 if(!ext)return "application/octet-stream";
 if(!strcmp(ext,".html"))return "text/html; charset=utf-8";
 if(!strcmp(ext,".mjs")||!strcmp(ext,".js"))return "text/javascript; charset=utf-8";
 if(!strcmp(ext,".css"))return "text/css; charset=utf-8";
 if(!strcmp(ext,".json")||!strcmp(ext,".webmanifest"))return "application/json";
 if(!strcmp(ext,".png"))return "image/png";
 if(!strcmp(ext,".jpeg")||!strcmp(ext,".jpg"))return "image/jpeg";
 if(!strcmp(ext,".svg"))return "image/svg+xml";
 if(!strcmp(ext,".webp"))return "image/webp";
 if(!strcmp(ext,".webm"))return "video/webm";
 if(!strcmp(ext,".mp3"))return "audio/mpeg";
 if(!strcmp(ext,".wav"))return "audio/wav";
 if(!strcmp(ext,".woff2"))return "font/woff2";
 if(!strcmp(ext,".glb"))return "model/gltf-binary";
 if(!strcmp(ext,".wasm"))return "application/wasm";
 return "application/octet-stream";
}
static int digitval(int c){
 if(c>='0'&&c<='9')return c-'0';
 if(c>='A'&&c<='F')return c-'A'+10;
 if(c>='a'&&c<='f')return c-'a'+10;
 return -1;
}
static int parsePath(char *p) {
 char *d=p;
 if(!p||p[0]!='/')return 0;
 for(char *c=p;*c&&*c!='?'&&*c!='#';c++){
   unsigned char ch=(unsigned char)*c;
   if(ch=='%'){
      if(!c[1]||!c[2])return 0;
      int a=digitval(c[1]),b=digitval(c[2]);if(a<0||b<0)return 0;
      ch=(unsigned char)((a<<4)+b);c+=2;
   }
   if(ch<32||ch==127||ch=='\\'||ch==':')return 0;
   *d++=(char)ch;
 }
 *d=0;
 if(strstr(p,"..")||strstr(p,"//")||strstr(p,"/."))return 0;
 return !strcmp(p,"/")||!strcmp(p,"/index.html")||!strcmp(p,"/offline-study.js")
   ||!strcmp(p,"/phone-install.js")||!strcmp(p,"/app.webmanifest")
   ||!strncmp(p,"/room/",6)||!strncmp(p,"/static/",8)||!strncmp(p,"/assets/",8)
   ||!strncmp(p,"/api/pronunciation/",19);
}
static void failure(int client){
 const char miss[]="HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n";
 sendAll(client,miss,sizeof(miss)-1);
}
static void serve(int fd) {
 char request[12288];long used=0;
 request[0]=0;
 while(!strstr(request,"\r\n\r\n")){
   if(used>=sizeof(request)-1)return;
   long size=recv(fd,request+used,sizeof(request)-used-1,0);if(size<=0)return;
   used+=size;request[used]=0;
 }
 int head=!strncmp(request,"HEAD ",5);
 if(!head&&strncmp(request,"GET ",4)){failure(fd);return;}
 char *target=request+(head?5:4), *end=strchr(target,' ');
 if(!end||end-target>=3072){failure(fd);return;}
 *end=0;
 char *line=strstr(end+1,"\r\n");int host=0;long start=0,stop=-1;int partial=0;
 while(line){
  line+=2;char *last=strstr(line,"\r\n");if(!last||last==line)break;
  *last=0;
  if(!strncasecmp(line,"Host:",5)){
    char *x=line+5;while(*x==' ')x++;host=!strcmp(x,"127.0.0.1:39862");
  }
  if(!strncasecmp(line,"Range:",6)){
    char *v=line+6;while(*v==' ')v++;
    if(!strncmp(v,"bytes=-",7)){
     long suffix;
     if(sscanf(v+7,"%ld",&suffix)==1 && suffix>0){start=-suffix;partial=1;}
   } else if(sscanf(v,"bytes=%ld-%ld",&start,&stop)>=1)partial=1;
  }
  line=last;
 }
 if(!host||!parsePath(target)){failure(fd);return;}
 char path[8192];
 if(!strcmp(target,"/"))target="/index.html";
 int length=snprintf(path,sizeof(path),"%s%s",rootDir,target);
 if(length<=0||length>=(int)sizeof(path)){failure(fd);return;}
 FILE *f=fopen(path,"rb");
 if(!f){failure(fd);return;}
 fseek(f,0,2);long size=ftell(f);
 if(start<0)start=(-start >= size)?0:size+start;
 if(stop<0||stop>=size)stop=size-1;
 if(start<0||start>stop||size>32000000||fseek(f,start,0)!=0){fclose(f);failure(fd);return;}
 long count=stop-start+1;
 char header[1536],range[150]="";
 if(partial)snprintf(range,sizeof(range),"Content-Range: bytes %ld-%ld/%ld\r\n",start,stop,size);
 int n=snprintf(header,sizeof(header),"HTTP/1.1 %s\r\nContent-Type: %s\r\nContent-Length: %ld\r\nAccept-Ranges: bytes\r\n%sConnection: close\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nCache-Control: no-store\r\nContent-Security-Policy: default-src 'self'; base-uri 'none'; object-src 'none'; frame-src 'self'; form-action 'none'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; connect-src 'self' blob: data:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; media-src 'self' data: blob:\r\n\r\n",partial?"206 Partial Content":"200 OK",mime(path),count,range);
 if(n>0&&n<(int)sizeof(header)&&sendAll(fd,header,n)&&!head) {
   char b[16384];while(count>0){
     size_t read=fread(b,1,count>(long)sizeof(b)?sizeof(b):(size_t)count,f);
     if(!read||!sendAll(fd,b,(long)read))break;
     count-=read;
   }
 }
 fclose(f);
}
static void *worker(void *unused){
 (void)unused;
 for(;;){
   int fd=accept(listener,0,0);
   if(fd<0){usleep(50000);continue;}
   struct timeval tv={4,0};int yes=1;
   setsockopt(fd,SOL_SOCKET,SO_RCVTIMEO,&tv,sizeof(tv));
   setsockopt(fd,SOL_SOCKET,SO_SNDTIMEO,&tv,sizeof(tv));
   setsockopt(fd,SOL_SOCKET,SO_NOSIGPIPE,&yes,sizeof(yes));
   serve(fd);close(fd);
 }
 return 0;
}
int startFiles(const char *path) {
 if(listener>=0)return 1;
 if(!path||strlen(path)>sizeof(rootDir)-2)return 0;
 strcpy(rootDir,path);
 int fd=socket(AF_INET,SOCK_STREAM,0),yes=1;
 if(fd<0)return 0;
 setsockopt(fd,SOL_SOCKET,SO_REUSEADDR,&yes,sizeof(yes));
 struct sockaddr_in addr={0};
 addr.sin_len=sizeof(addr);
 addr.sin_family=AF_INET;addr.sin_port=(unsigned short)(((QUEST_PORT&255)<<8)|(QUEST_PORT>>8));
 addr.sin_addr.s_addr=0x0100007f;
 if(bind(fd,(struct sockaddr *)&addr,sizeof(addr))<0||listen(fd,48)<0){close(fd);return 0;}
 listener=fd;
 int n=0;
 for(int i=0;i<TOTAL_WORKERS;i++){
  pthread_t thread;
  if(pthread_create(&thread,0,worker,0)==0){pthread_detach(thread);n++;}
 }
 if(!n){listener=-1;close(fd);}
 return n>0;
}