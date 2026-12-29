// Compile as its own executable. The production responder reads a test
// directory with one bundled recording. No family or network service needed.
#include "../../tools/device-trial/ios/LocalFiles.c"
#include <assert.h>
#include <stdlib.h>

static const char asset[]="/api/pronunciation/example.mp3";
static unsigned char sample[24000];
static int total;

static void verify(const char *method,const char *range,int status,int first,int last){
 int fd[2];
 assert(socketpair(AF_UNIX,SOCK_STREAM,0,fd)==0);
 char req[480],reply[30000],expected[160];
 int n=snprintf(req,sizeof(req),"%s %s HTTP/1.1\r\nHost: 127.0.0.1:39862\r\n%s%s\r\n\r\n",
       method,asset,range?"Range: ":"",range?range:"");
 assert(n>0&&n<(int)sizeof(req)&&sendAll(fd[0],req,n));
 serve(fd[1]);
 close(fd[1]);
 size_t bytes=0;
 for(;;){
   ssize_t got=recv(fd[0],reply+bytes,sizeof(reply)-1-bytes,0);
   if(!got)break;
   assert(got>0);
   bytes+=(size_t)got;
 }
 close(fd[0]);reply[bytes]=0;
 assert(bytes>12);
 assert(atoi(reply+9)==status);
 char *body=strstr(reply,"\r\n\r\n");assert(body);body+=4;
 int count=status==416?0:last-first+1;
 assert(strstr(reply,"Accept-Ranges: bytes\r\n"));
 snprintf(expected,sizeof(expected),"Content-Length: %d\r\n",count);
 assert(strstr(reply,expected));
 if(status==206){
   snprintf(expected,sizeof(expected),"Content-Range: bytes %d-%d/%d\r\n",first,last,total);
   assert(strstr(reply,expected));
 }else if(status==416){
   snprintf(expected,sizeof(expected),"Content-Range: bytes */%d\r\n",total);
   assert(strstr(reply,expected));
 }
 int length=!strcmp(method,"HEAD")?0:count;
 assert(bytes==(size_t)(body-reply)+length);
 assert(memcmp(sample+first,body,length)==0);
 printf("%s %s => %d, %d bytes\n",method,range?range:"whole",status,length);
}

int main(int argc,char **argv){
 assert(argc==2&&strlen(argv[1])<sizeof(rootDir));
 strcpy(rootDir,argv[1]);
 char file[8192];snprintf(file,sizeof(file),"%s%s",rootDir,asset);
 FILE *in=fopen(file,"rb");assert(in);
 total=(int)fread(sample,1,sizeof(sample),in);fclose(in);assert(total>1024&&total<(int)sizeof(sample));
 verify("GET",NULL,200,0,total-1);
 verify("HEAD",NULL,200,0,total-1);
 verify("GET","bytes=0-127",206,0,127);
 verify("GET","Bytes=64-80",206,64,80);
 verify("GET","bytes=409-",206,409,total-1);
 verify("GET","bytes=66-999999",206,66,total-1);
 verify("GET","bytes=-12",206,total-12,total-1);
 verify("GET","bytes=-999999",206,0,total-1);
 verify("HEAD","bytes=-1",206,total-1,total-1);
 const char *bad[]={"bytes=999999-","bytes=123-45","bytes=-0","bytes=-","bytes=1","bytes=5-7,11-12","bytes=99999999999999999999999-"};
 for(unsigned i=0;i<sizeof(bad)/sizeof(*bad);i++)verify("GET",bad[i],416,0,0);

 assert(startFiles("")==QUEST_FILES_MISSING);
 int holder=socket(AF_INET,SOCK_STREAM,0);
 assert(holder>=0);
 struct sockaddr_in address={0};
#ifdef __APPLE__
 address.sin_len=sizeof(address);
#endif
 address.sin_family=AF_INET;address.sin_port=htons(QUEST_PORT);
 address.sin_addr.s_addr=htonl(INADDR_LOOPBACK);
 assert(!bind(holder,(struct sockaddr*)&address,sizeof(address)));
 assert(!listen(holder,1));
 assert(startFiles(argv[1])==QUEST_FILES_BUSY);
 close(holder);
 assert(startFiles(argv[1])==QUEST_FILES_OK);
 assert(startFiles(argv[1])==QUEST_FILES_OK);
 puts("PASS missing resource, occupied port, retry and warm start");
 return 0;
}
