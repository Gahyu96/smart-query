// Map Unicode addresses to numeric XPath steps: native Windows xmllint may transcode argv.
export default {
  id: "xml",
  shell: String.raw`
agy_xml_head() {
  dd if="$1" bs=512 count=1 2>/dev/null | LC_ALL=C awk '{b=b (NR>1?"\n":"")$0}END{sub(/^\357\273\277/,"",b);sub(/^[ \t\r\n]+/,"",b);print tolower(substr(b,1,64))}'
}
agy_xml_detect() {
  local a=member t=
  command -v xmllint >/dev/null 2>&1 || a=line
  case "$2" in ""|text|xml);; *) return 1;; esac
  case "$3" in
    text/html*|application/json*) return 1;;
    image/svg+xml) t=svg;;
    text/xml|application/xml|text/*+xml|application/*+xml)
      case "$1" in *.[pP][lL][iI][sS][tT]) t=plist;; *.[sS][vV][gG]) t=svg;; *) t=xml;; esac;;
  esac
  if [ -z "$t" ]; then
    case "$2:$1" in
      xml:*|*:*.[xX][mM][lL]) t=xml;;
      *:*.[sS][vV][gG]|*:*.xhtml|*:*.xsd|*:*.xsl|*:*.xslt|*:*.rss|*:*.atom|*:*.wsdl|*:*.kml|*:*.gpx)
        if [ -f "$1" ] && [ -r "$1" ]; then case "$(agy_xml_head "$1")" in '<'*);; *) return 1;; esac; fi
        case "$1" in *.[sS][vV][gG]) t=svg;; *) t=xml;; esac;;
      *:*.[pP][lL][iI][sS][tT])
        [ -f "$1" ] && [ -r "$1" ] || return 1
        case "$(agy_xml_head "$1")" in '<?xml'[[:space:]]*|'<?xml?>'*|'<?xml'|'<!doctype'[[:space:]]*plist*|'<plist'[[:space:]]*|'<plist>'*) t=plist;; *) return 1;; esac;;
      *)
        [ -f "$1" ] && [ -r "$1" ] || return 1
        case "$(agy_xml_head "$1")" in '<?xml'[[:space:]]*|'<?xml?>'*|'<?xml') t=xml;; *) return 1;; esac;;
    esac
  fi
  printf '%s\t%s\txmllint\n' "$t" "$a"
}
agy_xml_scan() {
  local m="$1" p="$2" a3="$3" r="\${4:-0}" ic="\${5:-0}" cx="\${6:-0}" mm="\${7:--1}"
  [ -f "$p" ] && [ -r "$p" ] || return 1
  [ -s "$p" ] || return 0
  [ "$m" = s ] && [ "$mm" = 0 ] && return 0
  local h='
function ut(s,m, c){if(length(s)<=m)return s;c=m;while(c>0&&substr(s,c+1,1)~/^[\200-\277]/)c--;return substr(s,1,c)"..."}
function hm(s,p,r,ci){return r==1?(ci==1?tolower(s)~tolower(p):s~p):(ci==1?index(tolower(s),tolower(p))>0:index(s,p)>0)}
function mk(ht,em,n,cx,mm, i,j,mc,lo,hi){mc=0;for(i=1;i<=n;i++){if(mm>0&&mc>=mm)break;if(ht[i]){mc++;lo=(i>cx?i-cx:1);hi=(i+cx<n?i+cx:n);for(j=lo;j<=hi;j++)em[j]=1}}}
'
  if ! command -v xmllint >/dev/null 2>&1; then
    [ "$m" = o ] && [ -n "$a3" ] && return 0
    LC_ALL=C AGY_P="$a3" awk -v m="$m" -v r="$r" -v ic="$ic" -v cx="$cx" -v mm="$mm" "$h"'
BEGIN{pat=ENVIRON["AGY_P"]}
{sub(/\r$/,"");if(m=="o"){t=$0;gsub(/[ \t]+/," ",t);sub(/^ +/,"",t);sub(/ +$/,"",t);if(t!="")printf "%d\t%d\t%s\n",NR,length($0),ut(t,80);else printf "%d\t%d\n",NR,length($0);next}ln[NR]=$0;by[NR]=length($0);ht[NR]=hm($0,pat,r,ic)}
END{if(m=="o")exit;mk(ht,em,NR,cx,mm);for(i=1;i<=NR;i++)if(em[i]){s=ln[i];gsub(/\t/," ",s);printf "%d\t%d\t%s\n",i,by[i],ut(s,160)}}' < "$p"
    return $?
  fi
  (
    set -o pipefail
    xmllint --nonet --nowarning --encode UTF-8 - < "$p" 2>/dev/null | \
    LC_ALL=C AGY_P="$a3" awk -v m="$m" -v r="$r" -v ic="$ic" -v cx="$cx" -v mm="$mm" "$h"'
function ux(s){if(index(s,"&")){gsub(/&lt;/,"<",s);gsub(/&gt;/,">",s);gsub(/&quot;/,"\"",s);gsub(/&apos;/,"\047",s);gsub(/&amp;/,"\\&",s)}return s}
function cw(s){gsub(/[ \t\r\n]+/," ",s);sub(/^ /,"",s);sub(/ $/,"",s);return s}
function pt(b,s,e, v,sf,tg,raw,id,pr){
v=substr(b,2,length(b)-2);if(substr(v,1,1)=="/"){if(dp>0){ne[sk[dp]]=e;dp--}return}
sf=0;if(substr(v,length(v),1)=="/"){sf=1;v=substr(v,1,length(v)-1)}
sub(/[ \t\r\n]+$/,"",v);if(!match(v,/^[^ \t\r\n]+/))return
tg=substr(v,1,RLENGTH);raw=cw(substr(v,RLENGTH+1));id=++nc;pr=(dp>0?sk[dp]:0)
np[id]=pr;nt[id]=tg;no[id]=++sc[pr,tg];na[id]=ux(raw);ns[id]=s;cc[pr]++;ch[pr,cc[pr]]=id
if(sf)ne[id]=e;else sk[++dp]=id}
function ra(ad, cr,n,sg,k,g,st_,ix,f,c,cnt,id){
sub(/\/+$/,"",ad);if(ad==""||ad=="/")return 0;sub(/^\/+/,"",ad);n=split(ad,sg,"/");cr=0
for(k=1;k<=n;k++){g=sg[k];if(match(g,/\[[0-9]+\]$/)){st_=substr(g,1,RSTART-1);ix=substr(g,RSTART+1,RLENGTH-2)+0}else{st_=g;ix=1}
f=0;cnt=cc[cr]+0;for(c=1;c<=cnt;c++){id=ch[cr,c];if(nt[id]==st_&&no[id]==ix){pos=pos "/*[" c "]";cr=id;f=1;break}}if(!f)return -1}return cr}
BEGIN{st=0;dp=0;nc=0;lb=0;pat=ENVIRON["AGY_P"]}
{sub(/\r$/,"");ln=$0"\n";L=length(ln);i=1
while(i<=L){z=substr(ln,i)
if(st==0){lt=index(z,"<");if(!lt){if(dp>0)nx[sk[dp]]=nx[sk[dp]] ux(z);i=L+1}else{if(lt>1&&dp>0)nx[sk[dp]]=nx[sk[dp]] ux(substr(z,1,lt-1));i+=lt-1;q=substr(ln,i)
if(substr(q,1,4)=="<!--"){st=1;i+=4}else if(substr(q,1,9)=="<![CDATA["){st=2;i+=9}else if(substr(q,1,2)=="<?"){st=3;i+=2}else if(substr(q,1,2)=="<!"){st=4;dq="";db=0;i+=2}else{st=5;ts=lb+i-1;tb="<";tq="";i++}}}
else if(st==1){k=index(z,"-->");if(!k)i=L+1;else{i+=k+2;st=0}}
else if(st==2){k=index(z,"]]>");if(!k){if(dp>0)nx[sk[dp]]=nx[sk[dp]] z;i=L+1}else{if(k>1&&dp>0)nx[sk[dp]]=nx[sk[dp]] substr(z,1,k-1);i+=k+2;st=0}}
else if(st==3){k=index(z,"?>");if(!k)i=L+1;else{i+=k+1;st=0}}
else if(st==4){if(dq!=""){k=index(z,dq);if(!k)i=L+1;else{i+=k;dq=""}}else if(match(z,/[]"\047[>]/)){c=substr(z,RSTART,1);i+=RSTART;if(c=="\""||c=="\047")dq=c;else if(c=="[")db++;else if(c=="]"){if(db>0)db--}else if(c==">"&&db==0)st=0}else i=L+1}
else{if(tq!=""){k=index(z,tq);if(!k){tb=tb z;i=L+1}else{tb=tb substr(z,1,k);i+=k;tq=""}}else if(match(z,/["\047>]/)){c=substr(z,RSTART,1);tb=tb substr(z,1,RSTART);i+=RSTART;if(c=="\""||c=="\047")tq=c;else{pt(tb,ts,lb+i-2);tb="";st=0}}else{tb=tb z;i=L+1}}}
lb+=L}
END{if(m=="p"){if(ra(pat)<=0)exit 1;print pos;exit}if(!nc)exit;nad[0]=""
for(i=1;i<=nc;i++){pr=np[i];tg=nt[i];nad[i]=nad[pr]"/"(sc[pr,tg]>1?tg"["no[i]"]":tg)}
if(m=="o"){tgt=(pat==""?(cc[ch[0,1]]+0>0?ch[0,1]:0):(pat=="/"?0:ra(pat)));if(tgt<0)exit;cnt=cc[tgt]+0
for(k=1;k<=cnt;k++){id=ch[tgt,k];b=ne[id]-ns[id]+1;tx=cw(nx[id]);tl=(na[id]!=""&&tx!=""?na[id]" "tx:(tx!=""?tx:(na[id]!=""?na[id]:(cc[id]+0>0?"("cc[id]" children)":""))))
if(tl!="")printf "%s\t%d\t%s\n",nad[id],b,ut(tl,80);else printf "%s\t%d\n",nad[id],b}exit}
for(i=1;i<=nc;i++){ts_=(na[i]!=""?"<"nt[i]" "na[i]">":"<"nt[i]">");tx=cw(nx[i]);hy=(tx!=""?ts_" "tx:ts_);ht[i]=hm(hy,pat,r,ic);sn[i]=ut((na[i]!=""&&tx!="")?na[i]" "tx:(tx!=""?tx:ts_),160)}
mk(ht,em,nc,cx,mm);for(i=1;i<=nc;i++)if(em[i])printf "%s\t%d\t%s\n",nad[i],ne[i]-ns[i]+1,sn[i]}'
  )
}
agy_xml_outline() { agy_xml_scan o "$1" "$2"; }
agy_xml_search() { agy_xml_scan s "$1" "$2" "$3" "$4" "$5" "$6"; }
_agy_xl() { MSYS2_ARG_CONV_EXCL='*' xmllint --nonet --nowarning --xpath "$1" - < "$2" 2>/dev/null; }
agy_xml_read() {
  local p="$1" ad="$2" LC_ALL=C
  case "$ad" in
    *[!0-9:]*) ;;
    "") return 1;;
    *)
      local f="$ad" l="$ad"
      case "$ad" in *:*) f="\${ad%%:*}"; l="\${ad#*:}";; esac
      case "$f" in ""|*[!0-9]*) return 1;; esac
      case "$l" in ""|*[!0-9]*) return 1;; esac
      awk -v s="$f" -v e="$l" 'NR>e{exit} NR>=s' < "$p"
      return $?;;
  esac
  command -v xmllint >/dev/null 2>&1 || return 2
  case "$ad" in /*) ;; *) return 1;; esac
  while [[ $ad = */ && $ad != / ]]; do ad="\${ad%/}"; done
  local r="\${ad#/}" sg xp="" ia=0 tg ix
  if [ -z "$r" ]; then xp="/*[1]"
  else
    while [ -n "$r" ]; do
      case "$r" in */*) sg="\${r%%/*}"; r="\${r#*/}";; *) sg="$r"; r="";; esac
      case "$sg" in
        @*) [ -z "$r" ] && [ -n "$xp" ] || return 1; tg="\${sg#@}"; ia=1;;
        *'['*']') tg="\${sg%%\[*}"; ix="\${sg#*\[}"; ix="\${ix%\]}"
          case "$ix" in ""|0|*[!0-9]*) return 1;; esac;;
        *) tg="$sg"; ix=1;;
      esac
      case "$tg" in ""|*[[:space:]]*|*"'"*|*'"'*|*"("*|*")"*|*[*=!|$@[]*|*']'*) return 1;; esac
      [ "$ia" = 1 ] && xp="$xp/@*[name()='$tg']" || xp="$xp/*[name()='$tg'][$ix]"
    done
  fi
  if [[ $ad = *[!\ -~]* ]]; then
    local i name
    [ "$ia" = 0 ] || ad="\${ad%/*}"
    xp=$(agy_xml_scan p "$p" "$ad") || return 1
    if [ "$ia" = 1 ]; then
      for ((i=1;;i++)); do
        name=$(_agy_xl "name($xp/@*[$i])" "$p" | tr -d '\r')
        [ -n "$name" ] || return 1
        [ "$name" != "$tg" ] || break
      done
      xp="$xp/@*[$i]"
    fi
  fi
  local mt cn ch dt sl
  mt=$(_agy_xl "concat(count($xp),' ',count($xp/*),' ',count($xp/text()[normalize-space(.)!='']),' ',string-length(string($xp)))" "$p" | tr -d '\r') || return 1
  IFS=' ' read -r cn ch dt sl <<< "$mt"
  case "$cn" in ""|0|*[!0-9]*) return 1;; esac
  if [ "$ia" = 0 ] && { { [ "$ch" -gt 0 ] && [ "$dt" -eq 0 ]; } || { [ "$ch" -eq 0 ] && [ "$sl" -eq 0 ]; }; }; then
    _agy_xl "$xp" "$p"
  else
    _agy_xl "string($xp)" "$p"
  fi
}
`.trim().replaceAll('\\${', '${'),
}
