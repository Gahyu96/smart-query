export default {
  id: "html",
  shell: String.raw`
agy_html_detect(){
local ok=0
case "$2" in
html) ok=1;;
text|''|xml)
case "$3" in text/html|text/html\;*|application/xhtml+xml|application/xhtml+xml\;*) ok=1;; esac
[ "$ok" = 0 ]&&[ "$2" != xml ]&&case "$1" in *.[hH][tT][mM][lL]|*.[hH][tT][mM]|*.[xX][hH][tT][mM][lL]|*.[sS][hH][tT][mM][lL]) ok=1;; esac;;
esac
[ "$ok" = 1 ]&&printf 'html\tline\tawk\n'
}
_agy_html_awk(){
[ -r "$1" ]||return 1
LC_ALL=C M="$2" A="\${3:-}" P="\${4:-}" R="\${5:-0}" I="\${6:-0}" C="\${7:-0}" X="\${8:-0}" awk '
function u8(c){
if(c<=0||c>1114111||(c>=55296&&c<=57343)||c==127)return ""
if(c<32&&c!=9&&c!=10)return " "
if(c<128)return sprintf("%c",c)
if(c<2048)return sprintf("%c%c",192+int(c/64),128+c%64)
if(c<65536)return sprintf("%c%c%c",224+int(c/4096),128+int(c/64)%64,128+c%64)
return sprintf("%c%c%c%c",240+int(c/262144),128+int(c/4096)%64,128+int(c/64)%64,128+c%64)
}
function de(s, o,i,l,c,r,k){
o=""
while((i=index(s,"&"))>0){
o=o substr(s,1,i-1);s=substr(s,i)
if(match(s,/^&(#x[0-9A-Fa-f]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);/)&&RLENGTH<=16){
l=tolower(substr(s,2,RLENGTH-2));r=""
if(l in E)r=E[l]
else if(substr(l,1,2)=="#x"){c=0;for(k=3;k<=length(l);k++)c=c*16+index("0123456789abcdef",substr(l,k,1))-1;if(c>0)r=u8(c)}
else if(substr(l,1,1)=="#"){c=int(substr(l,2)+0);if(c>0)r=u8(c)}
o=o (r!=""?r:substr(s,1,RLENGTH));s=substr(s,RLENGTH+1)
}else{o=o "&";s=substr(s,2)}
}
return o s
}
function cl(s,w){
s=de(s);gsub(/[\001-\010\013\014\016-\037\177]/," ",s)
if(w){if(w>1)gsub(/[ \t\015\n]+/," ",s);else gsub(/ +/," ",s);sub(/^ /,"",s);sub(/ $/,"",s)}
return s
}
function u8t(s,m, c){if(length(s)<=m)return s;c=substr(s,1,m);if(substr(s,m+1,1)~/[\200-\277]/){sub(/[\200-\277]+$/,"",c);sub(/[\300-\377]$/,"",c)}return c}
function esc(s){gsub(/\\/,"\\\\",s);gsub(/\//,"\\/",s);return s}
function unesc(s){gsub(/\\\//,"/",s);gsub(/\\\\/,"\\",s);return s}
function pseg(a,t){printf "%s\t%d\t%s\n",a,length(t),t}
function eseg(a,t, m,sl,k,sk){
if(mode!="search"||ds||t=="")return
si++;m=(ir?(ic?tolower(t):t)~pc:index((ic?tolower(t):t),pc)>0)
if(m&&mc<mx){
mc++
if(ctx>0){sk=si-ctx;if(sk<=lp)sk=lp+1;if(sk<1)sk=1;for(k=sk;k<si;k++){sl=((k-1)%ctx)+1;pseg(ra[sl],rt[sl]);lp=k}}
pseg(a,t);lp=si;ar=ctx
}else if(ar>0){pseg(a,t);lp=si;ar--}
if(mc>=mx&&ar==0){ds=1;exit}
if(ctx>0){sl=((si-1)%ctx)+1;ra[sl]=a;rt[sl]=t}
}
function fseg( t){if(sb=="")return;t=cl(sb,2);sb="";if(t!="")eseg(ht>0?hp[ht]:NR,t)}
function epb(sl,sc,sb0){if(sc>1){pel=sl;pec=sc-1;peb=sb0-1}else if(sl>1){pel=sl-1;pec=ll[pel];peb=sb0-2}else{pel=1;pec=0;peb=-1}}
function ch(ml,el,ec,eb, id){while(ht>0&&hl[ht]>=ml){id=hn[ht];nel[id]=el;nec[id]=ec;neb[id]=eb;ht--}}
function cah(el,ec,eb, t,e,ba,bb,c,fa,fb,id){
if(!inh)return;inh=0
t=cl(hb,2);if(t=="")t="h" chl "@" chs
e=esc(u8t(t,80))
ba=(ht>0?hp[ht] "/":"")"h" chl ":" e;bb=(ht>0?hbp[ht] "/":"")e
seen[ba]++;c=seen[ba]
fa=(c>1?ba "[" c "]":ba);fb=(c>1?bb "[" c "]":bb)
nc++;id=nc;np[id]=(ht>0?hn[ht]:0)
ht++;hl[ht]=chl;hp[ht]=fa;hbp[ht]=fb;hn[ht]=id
na[id]=fa;nb[id]=fb;nt[id]=t;nsl[id]=chs;nsc[id]=chc;nsb[id]=chb;nel[id]=el;nec[id]=ec;neb[id]=eb
hb="";eseg(fa,t)
}
function ptag(raw, inn){
inn=substr(raw,2,length(raw)-2);sub(/^[ \t\015\n]+/,"",inn)
if(inn==""||inn~/^[!?]/)return 0
ptc=sub(/^\//,"",inn);if(ptc)sub(/^[ \t\015\n]+/,"",inn)
pts=sub(/[ \t\015\n]*\/[ \t\015\n]*$/,"",inn)
if(!match(inn,/^[A-Za-z][A-Za-z0-9:-]*/))return 0
ptt=tolower(substr(inn,1,RLENGTH));return 1
}
function pnode(raw,sl,sc,sb0,el,ec,eb, t){
if(!ptag(raw))return;t=ptt
if(!ptc&&!pts&&(t=="script"||t=="style")){fseg();st="RAW";rtg=t;return}
if(inh){
if(ptc&&t=="h" chl){cah(el,ec,eb);return}
if((!ptc&&t~/^h[1-6]$/)||t~MB){epb(sl,sc,sb0);cah(pel,pec,peb)}
else{if(t=="br")hb=hb " ";return}
}
if(t~BRK)fseg();else if(ptc&&(t=="td"||t=="th"))sb=sb " "
if(t~/^h[1-6]$/&&!ptc&&!pts){epb(sl,sc,sb0);ch(int(substr(t,2,1)),pel,pec,peb);inh=1;chl=int(substr(t,2,1));chs=sl;chc=sc;chb=sb0;hb=""}
}
function sflush( t){
t=cl(stl,!inpre)
if(t==""&&(!inpre||pskip)){pskip=0;stl="";snt=0;return}
pskip=0;if(spr)printf "\n";printf "%s",t;spr=1;stl="";snt=0
}
function stag(raw,ef, t){
if(!ptag(raw))return;t=ptt
if(!ptc&&!pts&&(t=="script"||t=="style")){st="RAW";rtg=t;return}
if(t=="pre"){if(!ptc){if(ef)sflush();inpre=1;pskip=1}else{if(ef&&stl!="")sflush();inpre=0;pskip=0}return}
if(t=="td"||t=="th"){if(!ptc){if(snt&&ef){stl=stl "\t";snt=0}}else if(ef)snt=1;return}
if(t~BRK){if(t=="tr"&&!ptc)snt=0;if(ef)sflush()}
}
function ap(x){if(ms_g){if(ef_g)stl=stl x}else if(inh)hb=hb x;else if(mode=="search")sb=sb x}
function scan(s,ms,ef, n,p,i,rl,j,c){
ms_g=ms;ef_g=ef;sub(/\015$/,"",s);n=length(s);p=1
while(p<=n){
if(st=="CMT"){i=index(substr(s,p),"-->");if(!i)break;p+=i+2;st="TXT";continue}
if(st=="RAW"){rl=tolower(substr(s,p));if(match(rl,"</" rtg "[ \t\015]*>")){p+=RSTART+RLENGTH-1;st="TXT";continue}break}
if(st=="TAG"){
for(j=p;j<=n;j++){
c=substr(s,j,1)
if(tq!=""){if(c==tq)tq=""}
else if(c=="\""||c==sq)tq=c
else if(c==">"){tb=tb substr(s,p,j-p+1);st="TXT";if(ms)stag(tb,ef);else pnode(tb,tsl,tsc,tsb,NR,j,cb+j-1);tb="";p=j+1;break}
}
if(st=="TAG"){tb=tb substr(s,p) " ";p=n+1}
continue
}
i=index(substr(s,p),"<")
if(!i){ap(substr(s,p));break}
if(i>1){ap(substr(s,p,i-1));p+=i-1}
if(substr(s,p,4)=="<!--"){st="CMT";p+=4;continue}
if(substr(s,p,2)~/^<[A-Za-z\/!?]/){st="TAG";tsl=NR;tsc=p;tsb=cb+p-1;tb="<";tq="";p++;continue}
ap("<");p++
}
if(ms){if(ef)sflush()}else{if(inh&&st=="TXT")hb=hb " ";if(mode=="search")fseg()}
}
function prng(a, p){if(a~/^[0-9]+$/){rs=int(a+0);re=rs;return 1}if(a~/^[0-9]+:[0-9]+$/){p=index(a,":");rs=int(substr(a,1,p-1)+0);re=int(substr(a,p+1)+0);return 1}return 0}
function lkup(a, i,b2,b3,b4){
for(i=1;i<=nc;i++){
if(na[i]==a)return i
if(!b2&&nb[i]==a)b2=i
if(!b3&&(unesc(na[i])==a||unesc(nb[i])==a))b3=i
if(!b4&&!index(a,"/")&&!index(a,":")&&nt[i]==a)b4=i
}
return b2?b2:(b3?b3:b4+0)
}
BEGIN{
sq=sprintf("%c",39);E["amp"]="&";E["lt"]="<";E["gt"]=">";E["quot"]="\"";E["apos"]=sq;E["nbsp"]=" "
MB="^(header|nav|main|article|section|aside|footer|table|form)$"
BRK="^(p|div|li|tr|br|hr|blockquote|pre|dt|dd|figcaption|title|header|nav|main|article|section|aside|footer|table|form|h[1-6])$"
mode=ENVIRON["M"];arg=ENVIRON["A"];pat=ENVIRON["P"]
ir=ENVIRON["R"]+0;ic=ENVIRON["I"]+0;ctx=ENVIRON["C"]+0;mx=ENVIRON["X"]+0
if(mode=="search"){pc=(ic?tolower(pat):pat);if(ir&&ic)gsub(/\[\[:upper:\]\]/,"[[:alpha:]]",pc)}
st="TXT"
if(mode=="read"&&prng(arg)){fr=1;if(re<1||re<rs)exit;sla=(rs<1?1:rs);ela=re}
}
{
if(fr){if(NR>ela)exit;scan($0,1,NR>=sla);next}
rl0=length($0);ll[NR]=rl0;if(mode=="read")rlines[NR]=$0;scan($0,0,0);cb+=rl0+1
}
END{
if(fr){if(spr)printf "\n";exit}
if(mode=="search"||NR==0)exit
el=NR;ec=ll[NR];eb=cb-2
if(inh)cah(el,ec,eb);ch(0,el,ec,eb)
if(mode=="outline"){
m=(arg==""?0:(prng(arg)?1:2))
if(m==2){tg=lkup(arg);if(!tg)exit}
for(i=1;i<=nc;i++)if(m==0||(m==1&&nsl[i]>=rs&&nsl[i]<=re)||(m==2&&np[i]==tg)){b=neb[i]-nsb[i]+1;printf "%s\t%d\t%s\n",na[i],(b<0?0:b),nt[i]}
exit
}
if(mode=="read"){
tg=lkup(arg);if(!tg)exit
st="TXT";rtg=tb=tq=stl="";inpre=pskip=snt=spr=0
r1=nsl[tg];c1=nsc[tg];r2=nel[tg];c2=nec[tg]
for(ln=r1;ln<=r2;ln++){
ck=rlines[ln]
if(ln==r1&&ln==r2)ck=(c2>=c1?substr(ck,c1,c2-c1+1):"")
else if(ln==r1)ck=substr(ck,c1)
else if(ln==r2)ck=(c2>=1?substr(ck,1,c2):"")
scan(ck,1,1)
}
if(spr)printf "\n"
}
}
' < "$1"
}
agy_html_outline(){ _agy_html_awk "$1" outline "\${2:-}"; }
agy_html_search(){
[ -r "$1" ]||return 1
local c="\${5:-0}" x="\${6:-50}"
case "$c" in ''|*[!0-9]*) c=0;; esac
case "$x" in ''|*[!0-9]*) x=50;; esac
[ "$x" -eq 0 ]&&return 0
_agy_html_awk "$1" search "" "$2" "\${3:-0}" "\${4:-0}" "$c" "$x"
}
agy_html_read(){
[ -r "$1" ]||return 1;[ -z "\${2:-}" ]&&return 0
_agy_html_awk "$1" read "$2"
}
`.trim().replaceAll('\\${', '${'),
}
