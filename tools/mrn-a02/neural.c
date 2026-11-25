#include <stdio.h>
#include <stdlib.h>
#include <math.h>
static const double xy[9][2]={{6,10},{6,4},{2,10},{2.5,9},{9.5,10},{9,6},{2,3},{3,3},{7.5,1}};
static const int edges[25][2]={{6,0},{0,5},{5,0},{0,1},{2,0},{0,4},{4,5},{5,0},{5,1},{2,6},{3,1},{6,0},{0,1},{6,1},{7,1},{1,8},{8,6},{1,0},{0,3},{3,6},{6,7},{7,0},{1,5},{8,1},{2,1}};
static void readv(FILE*f,double*v,int n){for(int i=0;i<n;i++)if(fscanf(f,"%lf",v+i)!=1||!isfinite(v[i]))exit(2);}
static void dense(double*x,double*w,double*b,double*y,int n,int k,int act){for(int j=0;j<k;j++){double s=b[j];for(int i=0;i<n;i++)s+=x[i]*w[j*n+i];y[j]=act?tanh(s):s;}}
int main(int argc,char**argv){if(argc!=2)return 2;FILE*f=fopen(argv[1],"r");int n,k;if(!f||fscanf(f,"%d%d",&n,&k)!=2||n<1||n>120||k<2||k>24)return 2;double w[1089],b[9],g[25],w1[96],b1[16],w2[384],b2[24],x[121],h[9],m[6]={0},z[16],out[24];readv(f,w,9*(n+1));readv(f,b,9);readv(f,g,25);readv(f,w1,96);readv(f,b1,16);readv(f,w2,k*16);readv(f,b2,k);fclose(f);readv(stdin,x,n+1);for(int i=0;i<=n;i++)if(x[i]<0||x[i]>1)return 2;dense(x,w,b,h,n+1,9,1);for(int i=0;i<25;i++){int o=edges[i][0],d=edges[i][1];double dx=(xy[d][0]-xy[o][0])/12,dy=(xy[d][1]-xy[o][1])/12,l=hypot(dx,dy),flow=h[o]*g[i];h[d]=tanh(h[d]+flow*(i<4?1:l));if(i>=4&&d<2){m[d*3]+=flow*dx;m[d*3+1]+=flow*dy;m[d*3+2]+=flow*l;}}dense(m,w1,b1,z,6,16,1);dense(z,w2,b2,out,16,k,0);for(int i=0;i<k;i++)printf("%.12g\n",out[i]);return 0;}
