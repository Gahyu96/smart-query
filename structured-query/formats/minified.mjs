export default {
  id: "minified",
  shell: String.raw`
agy_minified_detect() {
  local h="\${2-}" m="\${3-}" l="\${5-}" x="\${6-}" u="\${7-}" c="\${8-}"
  [ "$l" = 1 ] || return 1
  case "$h" in text|source|markdown|csv|tsv|log|xml|html) ;; *) return 1;; esac
  case "$m" in application/json|application/x-ndjson|application/jsonl|application/octet-stream) return 1;; esac
  case "$u" in yes|no) ;; *) return 1;; esac
  case "$x" in ''|*[!0-9]*) return 1;; esac
  case "$c" in ''|-) c=\${BYTE_LIMIT:-9888};; *[!0-9]*) return 1;; esac
  [ "$x" -gt "$c" ] && printf 'minified-text\tcol\tawk\n'
}
_agy_m() {
  local m="$1" p="$2" a="\${3:-0}" b="\${4:-0}" c="\${5:-0}" d="\${6:-0}" pat="\${7-}" fb
  case "$p" in -*) p="./$p";; esac
  [ -f "$p" ] && [ -r "$p" ] || return 1
  if [ "$m" = o ] && [ -n "\${3-}" ]; then
    [[ "\${3-}" =~ ^([1-9][0-9]*):([1-9][0-9]*)$ ]] && [ "\${BASH_REMATCH[1]}" -le "\${BASH_REMATCH[2]}" ] || return 0
    a="\${BASH_REMATCH[1]}"; b="\${BASH_REMATCH[2]}"
  fi
  [ "$m" = s ] && [ "$d" -le 0 ] && return 0
  local buf
  IFS= read -r -d '' buf < "$p" && return 2
  unset buf
  fb=$(wc -c < "$p") || return 1
  LC_ALL=C AGY_MP="$pat" awk -v m="$m" -v a="$a" -v b="$b" -v c="$c" -v d="$d" -v fb="$((fb+0))" '
BEGIN{
  C="[\200-\277]";U2="[\302-\337]"C;U3="(\340[\240-\277]|[\341-\354\356-\357]"C"|\355[\200-\237])"C;U4="(\360[\220-\277]|[\361-\363]"C"|\364[\200-\217])"C C
  U="^([\001-\177]|"U2"|"U3"|"U4")*$";P2="^"U2;P3="^"U3;P4="^"U4
}
function uw(s,p,n, ch){
  ch=substr(s,p,1);if(ch!~/[\302-\364]/)return 1
  if(p+1<=n&&substr(s,p,2)~P2)return 2
  if(p+2<=n&&substr(s,p,3)~P3)return 3
  if(p+3<=n&&substr(s,p,4)~P4)return 4
  return 1
}
function cs(s,p,n, k){
  if(p<1)return 1;if(p>n)return n+1;if(substr(s,p,1)!~/[\200-\277]/)return p
  for(k=1;k<=3&&p-k>=1;k++)if(p-k+uw(s,p-k,n)-1>=p)return p-k
  return p
}
function uc(t, z){z=length(t);return z-gsub(/[\200-\277]/,"",t)}
function adv(s,p,tgt,n, r,sp,blk,k){
  r=tgt
  while(r>0&&p<=n){
    sp=r;if(sp>65536)sp=65536;if(p+sp-1>n)sp=n-p+1;blk=substr(s,p,sp)
    if(blk!~/[\200-\377]/){p+=sp;r-=sp;continue}
    if(sp>64){
      for(k=0;k<4&&sp>0&&p+sp<=n;k++){if(substr(s,p+sp,1)!~/[\200-\277]/)break;sp--}
      if(sp>0){blk=substr(s,p,sp);if(blk~U){p+=sp;r-=uc(blk);continue}}
    }
    while(r>0&&p<=n){p+=uw(s,p,n);r--;if(r%64==0&&r>64)break}
  }
  _ac=tgt-r;return p
}
function ret(s,p,cnt, asc,q,k){
  if(cnt<=0||p<=1){_rc=0;return p}
  asc=p-cnt;if(asc<1)asc=1
  if(substr(s,asc,p-asc)!~/[\200-\377]/){_rc=p-asc;return asc}
  q=p;k=0;while(k<cnt&&q>1){q=cs(s,q-1,q-1);k++}
  _rc=k;return q
}
function cc(s,p1,p2, sub_s,p,cnt){
  if(p2<p1)return 0;sub_s=substr(s,p1,p2-p1+1)
  if(sub_s!~/[\200-\377]/)return length(sub_s)
  if(sub_s~U)return uc(sub_s)
  p=p1;cnt=0;while(p<=p2){p+=uw(s,p,p2);cnt++};return cnt
}
function tle(pat, i,ch,out,esc){
  for(i=1;i<=length(pat);i++){
    ch=substr(pat,i,1)
    if(esc){out=out ch;esc=0}else if(ch=="\\"){out=out ch;esc=1}else out=out tolower(ch)
  }
  return out
}
function stc(pat, i,ch,out,esc,inc,ccs){
  for(i=1;i<=length(pat);i++){
    ch=substr(pat,i,1)
    if(esc){out=out ch;esc=0;ccs=0;continue}
    if(ch=="\\"&&!inc){out=out ch;esc=1;continue}
    if(inc){if(ccs==1&&ch=="^"){out=out ch;ccs=2;continue}if(ch=="]"&&!ccs)inc=0;ccs=0;out=out ch;continue}
    if(ch=="["){inc=1;ccs=1;out=out ch;continue}
    out=out (ch=="^"?"\001":ch)
  }
  return out
}
function psnip(wc1,wc2,snip){
  gsub(/[\001-\037\177]/," ",snip);printf"%d:%d\t%d\t%s\n",wc1,wc2,length(snip),snip
}
{_tot+=length($0)+1;_buf=(NR%256==1?$0:_buf"\n"$0);if(NR%256==0){_s=(NR==256?_buf:_s"\n"_buf);_buf=""}}
END{
  if(NR==0)exit 0
  if(NR%256!=0)_s=(NR<256?_buf:_s"\n"_buf)
  if(_tot<fb+0)exit 2
  n=length(_s);if(n==0)exit 0
  a+=0;b+=0;c+=0;d+=0
  if(m=="o"){
    ck=2000
    if(a>0){rm=b-a+1;if(rm<=ck)exit 0;p=adv(_s,1,a-1,n);if(p>n)exit 0;col=a}
    else{p=1;col=1;rm=n}
    while(rm>0&&p<=n){
      st=(rm<ck?rm:ck);p2=adv(_s,p,st,n);if(_ac<=0)break
      if(a>0&&col==a&&(_ac<ck||p2>n))break
      printf"%d:%d\t%d\n",col,col+_ac-1,p2-p;col+=_ac;p=p2;rm-=_ac
    }
  }else if(m=="r"){
    p1=adv(_s,1,a-1,n);if(p1>n)exit 0;p2=adv(_s,p1,b-a+1,n)
    out=substr(_s,p1,p2-p1);gsub(/[\001-\010\013\016-\032\034-\037\177]/,"\357\277\275",out);printf"%s",out
  }else{
    pat=ENVIRON["AGY_MP"];if(c>20)c=20;rad=60+c*60
    if(pat==""){wb2=adv(_s,1,1+rad,n);psnip(1,_ac,substr(_s,1,wb2-1));exit 0}
    hay=(b?tolower(_s):_s)
    if(a){pu=(b?tle(pat):pat);pa=(index(pu,"^")>0?stc(pu):pu)}else ndl=(b?tolower(pat):pat)
    pos=1;cp=1;curc=1;hits=0
    while(hits<d&&pos<=n){
      if(a){if(!match(substr(hay,pos),pos==1?pu:pa))break;rs=pos+RSTART-1;ml=RLENGTH}
      else{idx=index(substr(hay,pos),ndl);if(!idx)break;rs=pos+idx-1;ml=length(ndl)}
      bs=cs(_s,rs,n)
      if(ml>0){re=rs+ml-1;if(re>n)re=n;es=cs(_s,re,n);be=es+uw(_s,es,n)-1;if(be>n)be=n}else be=bs-1
      curc+=cc(_s,cp,bs-1);mcs=curc;mcl=(ml>0?cc(_s,bs,be):0);mce=mcs+mcl-1
      wb1=ret(_s,bs,rad);wc1=mcs-_rc
      if(mcl>240){wb2=adv(_s,bs,120+rad,n);wc2=mcs+_ac-1}
      else{wb2=adv(_s,be+1,rad,n);wc2=mce+_ac}
      if(wc2<wc1)wc2=wc1
      psnip(wc1,wc2,substr(_s,wb1,wb2-wb1));hits++
      if(ml>0){pos=be+1;curc=mce+1}else{pos=bs+uw(_s,bs,n);curc=mcs+1}
      cp=pos
    }
  }
}' < "$p"
}
agy_minified_outline() { _agy_m o "$1" "\${2-}"; }
agy_minified_search() {
  local rx="\${3:-0}" ic="\${4:-0}" ctx="\${5:-0}" max="\${6:-20}"
  case "$rx:$ic" in 0:0|0:1|1:0|1:1) ;; *) return 1;; esac
  case "$ctx" in ''|*[!0-9]*) ctx=0;; esac
  case "$max" in ''|*[!0-9]*) return 1;; esac
  _agy_m s "$1" "$rx" "$ic" "$ctx" "$max" "\${2-}"
}
agy_minified_read() {
  local a="\${2-}" rs re
  [[ "$a" =~ ^([1-9][0-9]*)(:([1-9][0-9]*))?$ ]] || return 1
  rs="\${BASH_REMATCH[1]}"; re="\${BASH_REMATCH[3]:-$rs}"
  [ "$rs" -le "$re" ] || return 1
  _agy_m r "$1" "$rs" "$re"
}
`.trim().replaceAll('\\${', '${'),
}
