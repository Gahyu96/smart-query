export default{id:"csv",shell:String.raw`
agy_csv_detect(){
local p="\${1:-}" h="\${2:-}" m="\${3:-}" k=""
[ "\${4:-}" = "-" ]||[ "\${5:-}" = "-" ]&&return 1
case "$h" in
csv|tsv)k="$h";;
text|"")case "$m" in
text/csv|application/csv|application/x-csv|text/x-csv|text/comma-separated-values)k=csv;;
text/tab-separated-values|application/tab-separated-values)k=tsv;;
*)case "$p" in *.[cC][sS][vV])k=csv;;*.[tT][sS][vV])k=tsv;;esac;;
esac;;
esac
[ -n "$k" ]&&printf '%s\tcol\tawk\n' "$k"
}
agy_csv_run(){
local p="$1" d="" l='
function sc(s){sub(/\015$/,"",s);return s}
function sn(s){gsub(/[\011\012\015]/," ",s);return s}
function qn(s){if(index(s,",")||index(s,"\"")){gsub(/"/,"\"\"",s);return "\""s"\""}return s}
function pc(s,dl,r,v, n,i,L,c,q,b,u,a){
L=length(s);if(!L)return 0
if(!index(s,"\"")){n=split(s,r,dl);for(i=1;i<=n;i++)v[i]=r[i];return n}
q=0;a=1;b=1;u="";n=0
for(i=1;i<=L;i++){
c=substr(s,i,1)
if(q){if(c=="\""){if(i<L&&substr(s,i+1,1)=="\""){u=u"\"";i++}else q=0}else u=u c}
else if(a&&c=="\""){q=1;a=0}
else if(c==dl){n++;r[n]=substr(s,b,i-b);v[n]=u;u="";b=i+1;a=1}
else{u=u c;a=0}
}
n++;r[n]=substr(s,b,L-b+1);v[n]=u;return n
}
function hd(s, t,k,z){
s=sc(s);sub(/^\357\273\277/,"",s)
if(d==""){z=s;t=gsub(/\011/,"",z);k=gsub(/,/,"",z);d=(t>0&&t>=k)?"\t":","}
nh=pc(s,d,hr,hv);return s
}
BEGIN{d=ENVIRON["AGY_D"]}
'
case "$p" in *.[tT][sS][vV])d=$'\t';;*.[cC][sS][vV])d=,;;esac
AGY_D="$d" LC_ALL=C awk "$l
$2" < "$p"
}
agy_csv_outline(){
[ -n "\${2:-}" ]&&return 0
agy_csv_run "$1" '
NR==1{hb=length($0);hd($0);next}
{if(!cs)cs=NR;cb+=length($0)+1;if(++cr==100){nb++;bs[nb]=cs;be[nb]=NR;bb[nb]=cb;cs=0;cb=0;cr=0}}
END{
if(!NR)exit
if(cr){nb++;bs[nb]=cs;be[nb]=NR;bb[nb]=cb}
o="";m=(nh>20?20:nh)
for(i=1;i<=m;i++){w=sn(hv[i]);if(w=="")w="col"i;w=qn(w);o=(i==1?w:o","w)}
if(nh>20)o=o",... (+"(nh-20)" more)"
printf "header\t%d\trows=%d lines=%d cols=%d: %s\n",hb,NR-1,NR,nh,o
for(i=1;i<=nb;i++){cr=be[i]-bs[i]+1;printf "row %d:%d\t%d\trows %d:%d (%d row%s)\n",bs[i],be[i],bb[i],bs[i],be[i],cr,(cr==1?"":"s")}
}
'
}
agy_csv_search(){
AGY_P="\${2:-}" AGY_R="\${3:-0}" AGY_I="\${4:-0}" AGY_C="\${5:-0}" AGY_M="\${6:-100}" agy_csv_run "$1" '
function mt(s){if(P=="")return 1;if(R)return I?(tolower(s)~LP):(s~P);return I?(index(tolower(s),LP)>0):(index(s,P)>0)}
function ec(j){if(!pr[j]){pr[j]=1;printf "row %d\t%d\t%s\n",j,hb[j],hs[j]}}
BEGIN{P=ENVIRON["AGY_P"];LP=tolower(P);R=ENVIRON["AGY_R"]+0;I=ENVIRON["AGY_I"]+0;C=ENVIRON["AGY_C"]+0;M=ENVIRON["AGY_M"]+0;if(C<0)C=0}
{
s=(NR==1?hd($0):sc($0))
sb=length(s);hb[NR]=sb;hs[NR]=s
if(NR-C-1>=1){delete hb[NR-C-1];delete hs[NR-C-1];delete pr[NR-C-1]}
if(M<=0)exit
if(mc<M){
ok=0;cs=""
if(R||index(s,"\"")||mt(s)){
nf=pc(s,d,rr,rv)
for(k=1;k<=nf;k++)if(mt(rv[k])||(rr[k]!=rv[k]&&mt(rr[k]))){
ok=1;w=(k<=nh?sn(hv[k]):"");if(w=="")w="col"k;w=qn(w)
cs=(cs==""?w:cs","w)
}
if(!ok&&mt(s))ok=1
}
if(ok){
mc++
for(j=(NR-C>1?NR-C:1);j<NR;j++)ec(j)
pr[NR]=1
printf "%s\t%d\t%s\n",(cs!=""?"row "NR" col "cs:"row "NR),sb,s
ar=C;if(mc>=M&&!ar)exit;next
}
}
if(ar>0){ec(NR);ar--;if(mc>=M&&!ar)exit}
}
'
}
agy_csv_read(){
AGY_A="\${2:-}" agy_csv_run "$1" '
function prr(sp, t,s,e){
if(sp!~/^row[ \011]+[0-9]/)return 0
t=sp;sub(/^row[ \011]+/,"",t)
if(!match(t,/^[0-9]+/))return 0
s=substr(t,RSTART,RLENGTH)+0;t=substr(t,RLENGTH+1)
if(match(t,/^:[0-9]+/)){e=substr(t,2,RLENGTH-1)+0;t=substr(t,RLENGTH+1)}else e=s
if(t==""){rs=s;re=e;he=1;cs="";return 1}
if(t~/^[ \011]+col[ \011]+.+$/){sub(/^[ \011]+col[ \011]+/,"",t);rs=s;re=e;he=1;cs=t;return 1}
return 0
}
function mc(nm, i,x,f){
f=0
for(i=1;i<=nh;i++)if(hv[i]==nm||hr[i]==nm){sl[++ns]=i;f=1}
if(f)return 1
if(nm~/^col[0-9]+$/){x=substr(nm,4)+0;if(x>=1&&x<=nh&&hv[x]==""){sl[++ns]=x;return 1}}
return 0
}
function rc(sp, n,k,pr,pv){
ns=0;if(mc(sp))return ns
n=pc(sp,",",pr,pv)
for(k=1;k<=n;k++)mc(pv[k])
return ns
}
function fs(ra,nf, k,x,o,v){
o=""
for(k=1;k<=ns;k++){x=sl[k];v=(x<=nf?ra[x]:"");o=(k==1?v:o d v)}
return o
}
BEGIN{A=ENVIRON["AGY_A"];rs=1}
NR==1{
s=hd($0)
if(A==""){rs=1;he=0;cs=""}
else if(mc(A)){rs=1;he=0}
else if(A=="header"){rs=1;re=1;he=1;cs=""}
else if(prr(A))he=1
else if(A~/^[0-9]+(:[0-9]+)?$/){if(index(A,":")){split(A,ab,":");rs=ab[1]+0;re=ab[2]+0}else{rs=A+0;re=rs};he=1;cs=""}
else{cs=A;if(cs~/^col([ \011]+|:).+$/)sub(/^col([ \011]+|:)/,"",cs)}
if(!ns&&cs!="")if(!rc(cs))exit
if(rs<1)rs=1
if(he&&re<rs)exit
ho=(ns?fs(hr,nh):s)
if(rs==1){print ho;hp=1;if(he&&re==1)exit}
next
}
he&&NR>re{exit}
NR>=rs{
if(!hp){print ho;hp=1}
if(ns){nf=pc(sc($0),d,rr,rv);print fs(rr,nf)}
else print sc($0)
}
'
}
`.trim().replaceAll("\\${","${")}
